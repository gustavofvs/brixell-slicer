//! Slice job building, post-processing, calibration helpers, and toolpath packing.

use super::meshes::{check_fits, drop_to_bed, from_three};
use super::profiles::{allow_printer, as_system};
use super::{
    AppError, ExtrasRequest, FlushRequest, SliceRequest, SliceResult, VolumeKindRequest, Workspace,
};
use brixell_core::cost::{self, CostInputs};
use brixell_core::engine::{
    HeightRange, ObjectExtras, Paint, PlacedObject, PlateExtras, SliceJob, SliceOutput, Volume,
    VolumeKind,
};
use brixell_core::gcode::LayerPaths;
use brixell_core::profiles::{MachineInfo, ProfileKind};
use brixell_core::settings::{self, Overrides};
use brixell_mesh::Transform;
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

/// Writes the purge volumes into the process values, in Orca's format
/// (strings), when the matrix is square and matches the filaments sent.
pub(crate) fn apply_flush(values: &mut Map<String, Value>, flush: &FlushRequest, filaments: usize) {
    let n = filaments;
    if n < 2
        || flush.volumes.len() != n * n
        || flush.volumes.iter().any(|v| !v.is_finite() || *v < 0.0)
    {
        return;
    }
    let text = |v: f64| Value::String(format!("{}", v.round()));
    values.insert(
        "flush_volumes_matrix".into(),
        Value::Array(flush.volumes.iter().map(|v| text(*v)).collect()),
    );
    let m = if flush.multiplier.is_finite() {
        flush.multiplier.clamp(0.0, 3.0)
    } else {
        1.0
    };
    values.insert("flush_multiplier".into(), Value::String(format!("{m}")));
}

/// Takes Orca's `post_process` scripts out of the job (printer or process
/// profile), one command per line.
pub fn take_post_process(job: &mut SliceJob) -> Vec<String> {
    let mut out = Vec::new();
    for map in [&mut job.machine, &mut job.process] {
        let lines: Vec<String> = match map.remove("post_process") {
            Some(Value::String(s)) => s.lines().map(str::to_owned).collect(),
            Some(Value::Array(a)) => a
                .iter()
                .filter_map(Value::as_str)
                .flat_map(|s| s.lines().map(str::to_owned).collect::<Vec<_>>())
                .collect(),
            _ => Vec::new(),
        };
        out.extend(
            lines
                .into_iter()
                .map(|l| l.trim().to_owned())
                .filter(|l| !l.is_empty()),
        );
    }
    out
}

/// Runs each script with the G-code path at the end, through the system
/// shell, as Orca does. A script that fails stops the slice with its error.
pub fn run_post_process(scripts: &[String], gcode: &Path) -> Result<(), AppError> {
    let quoted = format!("\"{}\"", gcode.display());
    for script in scripts {
        let line = format!("{script} {quoted}");
        #[cfg(windows)]
        let out = std::process::Command::new("cmd")
            .args(["/C", &line])
            .output();
        #[cfg(not(windows))]
        let out = std::process::Command::new("sh")
            .args(["-c", &line])
            .output();
        let out = out.map_err(|e| AppError::new("postProcessFailed", format!("{script}: {e}")))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(AppError::new(
                "postProcessFailed",
                format!("{script}: {}", err.trim()),
            ));
        }
    }
    Ok(())
}

/// What the calibration pass needs to know about a job: firmware flavor and
/// the retraction length the slicer used.
pub fn calibration_inputs(job: &SliceJob) -> (String, f64) {
    let num = |v: Option<&Value>| -> Option<f64> {
        match v? {
            Value::Number(n) => n.as_f64(),
            Value::String(s) => s.trim().parse().ok(),
            Value::Array(a) => match a.first()? {
                Value::Number(n) => n.as_f64(),
                Value::String(s) => s.trim().parse().ok(),
                _ => None,
            },
            _ => None,
        }
    };
    let flavor = job
        .machine
        .get("gcode_flavor")
        .and_then(Value::as_str)
        .unwrap_or("marlin")
        .to_owned();
    let retraction = num(job
        .filaments
        .first()
        .and_then(|f| f.get("filament_retraction_length")))
    .or_else(|| num(job.machine.get("retraction_length")))
    .unwrap_or(0.8);
    (flavor, retraction)
}

impl Workspace {
    /// Turns the interface's request into a job the engine can run.
    pub fn build_job(&self, req: &SliceRequest, work_dir: PathBuf) -> Result<SliceJob, AppError> {
        let machine_profile = self.library.get(ProfileKind::Machine, &req.machine)?;
        let machine = MachineInfo::from_profile(machine_profile)?;
        let process = self.library.get(ProfileKind::Process, &req.process)?;
        let mut process_values = settings::apply(process, &req.overrides)
            .map_err(|e| AppError::new("invalidSetting", e))?;
        allow_printer(&mut process_values, &req.machine);
        let mut process_values = as_system(process_values);
        if let Some(flush) = &req.flush {
            apply_flush(&mut process_values, flush, req.filaments.len());
        }
        if req.filaments.is_empty() {
            return Err(AppError::new("noFilament", "no filament selected"));
        }
        let mut filaments = req
            .filaments
            .iter()
            .map(|name| {
                let mut values = self
                    .library
                    .get(ProfileKind::Filament, name)?
                    .values
                    .clone();
                allow_printer(&mut values, &req.machine);
                Ok(as_system(values))
            })
            .collect::<Result<Vec<_>, AppError>>()?;
        if let Some(mvs) = req
            .calibration
            .as_ref()
            .and_then(|c| c.max_volumetric_speed)
        {
            for f in &mut filaments {
                f.insert(
                    "filament_max_volumetric_speed".into(),
                    Value::Array(vec![Value::String(format!("{mvs}"))]),
                );
            }
        }

        let mut objects = Vec::with_capacity(req.objects.len());
        for placed in &req.objects {
            let model = self.model(placed.id)?;
            let mesh = model.mesh.transformed(&from_three(&placed.matrix));
            // Its volumes go down with it, so they stay where they were put.
            let drop = mesh.bounds().map_or(0.0, |b| b.min.z);
            let mesh = drop_to_bed(mesh);
            check_fits(&model.name, &mesh, &machine)?;
            let extras = self.object_extras(&placed.extras, drop)?;
            objects.push(PlacedObject {
                name: model.name.clone(),
                mesh,
                filament: placed.filament,
                extras,
            });
        }
        if objects.is_empty() {
            return Err(AppError::new("emptyPlate", "nothing on the plate"));
        }

        let job = SliceJob {
            objects,
            machine: as_system(machine_profile.values.clone()),
            process: process_values,
            filaments,
            work_dir,
            plate: PlateExtras {
                color_changes: req.color_changes.clone(),
            },
        };
        job.validate().map_err(|e| AppError::new("invalidJob", e))?;
        Ok(job)
    }

    /// Adaptive layer heights for a part as it sits on the plate.
    pub fn adaptive_layers(
        &self,
        id: u32,
        matrix: &[f32; 16],
        machine: &str,
        quality: f64,
    ) -> Result<Vec<(f64, f64)>, AppError> {
        let m = MachineInfo::from_profile(self.library.get(ProfileKind::Machine, machine)?)?;
        let model = self.model(id)?;
        let mesh = drop_to_bed(model.mesh.transformed(&from_three(matrix)));
        Ok(brixell_mesh::adaptive_layers(
            &mesh,
            m.min_layer_height,
            m.max_layer_height,
            quality,
        ))
    }

    /// An object's own settings, height ranges and volumes for the engine.
    /// `drop` is how far the object went down to the bed.
    fn object_extras(&self, req: &ExtrasRequest, drop: f32) -> Result<ObjectExtras, AppError> {
        let orca =
            |o: &Overrides| settings::to_orca(o).map_err(|e| AppError::new("invalidSetting", e));
        let lower = Transform {
            m: [
                [1.0, 0.0, 0.0, 0.0],
                [0.0, 1.0, 0.0, 0.0],
                [0.0, 0.0, 1.0, -drop],
            ],
        };
        let mut volumes = Vec::with_capacity(req.volumes.len());
        for v in &req.volumes {
            let model = self.model(v.id)?;
            let mesh = model
                .mesh
                .transformed(&from_three(&v.matrix))
                .transformed(&lower);
            volumes.push(Volume {
                kind: match v.kind {
                    VolumeKindRequest::Part => VolumeKind::Part,
                    VolumeKindRequest::Negative => VolumeKind::Negative,
                    VolumeKindRequest::Modifier => VolumeKind::Modifier,
                    VolumeKindRequest::SupportBlocker => VolumeKind::SupportBlocker,
                    VolumeKindRequest::SupportEnforcer => VolumeKind::SupportEnforcer,
                },
                mesh,
                settings: orca(&v.settings)?,
            });
        }
        let ranges = req
            .ranges
            .iter()
            .map(|r| {
                Ok(HeightRange {
                    from_z: r.from_z,
                    to_z: r.to_z,
                    settings: orca(&r.settings)?,
                })
            })
            .collect::<Result<Vec<_>, AppError>>()?;
        Ok(ObjectExtras {
            settings: orca(&req.settings)?,
            ranges,
            volumes,
            layer_heights: req.layer_heights.clone(),
            paint: Paint {
                support_enforce: req.paint.support_enforce.clone(),
                support_block: req.paint.support_block.clone(),
                seam_enforce: req.paint.seam_enforce.clone(),
                seam_block: req.paint.seam_block.clone(),
                colors: req.paint.colors.clone(),
            },
        })
    }

    /// Prices the slice with the user's numbers and keeps the G-code for the preview.
    pub fn finish_slice(
        &mut self,
        out: SliceOutput,
        inputs: &CostInputs,
    ) -> Result<SliceResult, AppError> {
        let cost = cost::compute(
            &out.summary.grams_per_filament,
            out.summary.print_seconds,
            inputs,
        )
        .map_err(|e| AppError::new("invalidCost", e))?;
        self.last_gcode = Some(out.gcode_path.clone());
        self.sliced.insert(out.gcode_path.clone());
        Ok(SliceResult {
            engine: out.engine,
            summary: out.summary,
            cost,
            gcode_path: out.gcode_path.to_string_lossy().into_owned(),
        })
    }
}

/// Packs tool paths for the preview: layer count (u32), then per layer
/// z (f32), segment count (u32), travel seconds (f32), segments (f32 × 4
/// each), features (u8 each), tools (u8 each), zero-padded to 4 bytes, then
/// G-code lines (u32 each) and seconds (f32 each).
pub fn pack_toolpaths(layers: &[LayerPaths]) -> Vec<u8> {
    let total_bytes: usize = 4 + layers
        .iter()
        .map(|l| {
            let n = l.features.len();
            let head = 12 + n * 16 + n * 2;
            let aligned1 = (head + 3) & !3;
            let tail = n * 4 + n * 4 + n * 12;
            (aligned1 + tail + 3) & !3
        })
        .sum::<usize>();
    let mut out = Vec::with_capacity(total_bytes);
    out.extend_from_slice(&(layers.len() as u32).to_le_bytes());
    for l in layers {
        out.extend_from_slice(&l.z.to_le_bytes());
        out.extend_from_slice(&(l.features.len() as u32).to_le_bytes());
        out.extend_from_slice(&l.travel_seconds.to_le_bytes());
        for f in &l.segments {
            out.extend_from_slice(&f.to_le_bytes());
        }
        out.extend_from_slice(&l.features);
        out.extend_from_slice(&l.tools);
        while out.len() % 4 != 0 {
            out.push(0);
        }
        for n in &l.lines {
            out.extend_from_slice(&n.to_le_bytes());
        }
        for s in &l.seconds {
            out.extend_from_slice(&s.to_le_bytes());
        }
        // Preview colors: speed, width, height, fan, temperature and flow of
        // each segment, as u16 (0.1 mm/s, µm, µm, 0.01 %, 0.1 °C, 0.01 mm³/s).
        let n = l.features.len();
        let quantized: [(&[f32], f32); 6] = [
            (&l.speeds, 10.0),
            (&l.widths, 1000.0),
            (&l.heights, 1000.0),
            (&l.fans, 100.0),
            (&l.temps, 10.0),
            (&l.flows, 100.0),
        ];
        for (values, scale) in quantized {
            for i in 0..n {
                let v = values.get(i).copied().unwrap_or(0.0) * scale;
                out.extend_from_slice(&(v.round().clamp(0.0, 65535.0) as u16).to_le_bytes());
            }
        }
        while out.len() % 4 != 0 {
            out.push(0);
        }
    }
    out
}
