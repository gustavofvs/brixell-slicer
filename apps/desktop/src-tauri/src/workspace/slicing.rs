//! Slice job building, post-processing, calibration helpers, and toolpath packing.

use super::meshes::{check_fits, drop_to_bed, from_three, lowered};
use super::profiles::{allow_printer, as_system};
use super::{
    AppError, ExtrasRequest, FlushRequest, SliceRequest, SliceResult, VolumeKindRequest, Workspace,
};
use brixell_core::cost::{self, CostInputs};
use brixell_core::engine::{
    BrimEar, HeightRange, ObjectExtras, Paint, PaintPiece, PlacedObject, PlateExtras, SliceJob,
    SliceOutput, Volume, VolumeKind,
};
use brixell_core::print_file::PrintFile;
use brixell_core::profiles::{MachineInfo, ProfileKind, use_nozzle_values};
use brixell_core::settings::{self, Overrides};
use brixell_core::tuning::tune;
use brixell_core::vendor::NOZZLE_KEY;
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

/// Takes Orca's `post_process` scripts out of the job, one command per line.
/// Only the printer's run: that is the one place of the app that shows them.
pub fn take_post_process(job: &mut SliceJob) -> Vec<String> {
    job.process.remove("post_process");
    let text = match job.machine.remove("post_process") {
        Some(Value::String(s)) => s,
        Some(Value::Array(a)) => a
            .iter()
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    };
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(str::to_owned)
        .collect()
}

/// Runs each script with the G-code path at the end, through the system
/// shell, as Orca does. A script that fails stops the slice with its error.
pub fn run_post_process(scripts: &[String], gcode: &Path) -> Result<(), AppError> {
    let quoted = format!("\"{}\"", gcode.display());
    for script in scripts {
        let line = format!("{script} {quoted}");
        #[cfg(windows)]
        let out = {
            use std::os::windows::process::CommandExt;
            // As written: `args` would put `\` before the quotes, which cmd
            // keeps as part of the path.
            std::process::Command::new("cmd")
                .args(["/S", "/C"])
                .raw_arg(format!("\"{line}\""))
                .output()
        };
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

/// A line thicker than the nozzle is wide does not stick to the one below.
fn check_layers(
    process: &Map<String, Value>,
    machine: &Map<String, Value>,
) -> Result<(), AppError> {
    let number = |values: &Map<String, Value>, key: &str| -> Option<f64> {
        let v = values.get(key)?;
        let v = v.as_array().and_then(|a| a.first()).unwrap_or(v);
        v.as_f64().or_else(|| v.as_str()?.trim().parse().ok())
    };
    let Some(nozzle) = number(machine, "nozzle_diameter") else {
        return Ok(());
    };
    for key in ["layer_height", "initial_layer_print_height"] {
        if number(process, key).is_some_and(|h| h > nozzle + 1e-6) {
            return Err(AppError::new("layerTooThick", nozzle));
        }
    }
    Ok(())
}

impl Workspace {
    /// Turns the interface's request into a job the engine can run.
    pub fn build_job(&self, req: &SliceRequest, work_dir: PathBuf) -> Result<SliceJob, AppError> {
        let machine_profile = self.library.get(ProfileKind::Machine, &req.machine)?;
        let machine = MachineInfo::from_profile(machine_profile)?;
        let process = self.library.get(ProfileKind::Process, &req.process)?;
        let mut process_values = settings::apply(process, &req.overrides)
            .map_err(|e| AppError::new("invalidSetting", e))?;
        check_layers(&process_values, &machine_profile.values)?;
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
            .enumerate()
            .map(|(slot, name)| {
                let mut values = self
                    .library
                    .get(ProfileKind::Filament, name)?
                    .values
                    .clone();
                allow_printer(&mut values, &req.machine);
                use_nozzle_values(&mut values, &machine_profile.values);
                if let Some(tuning) = req.tuning.get(slot) {
                    tune(&mut values, &machine_profile.values, tuning);
                }
                // Swapped by hand, the spools take turns in a single nozzle.
                let nozzle = if req.manual_changes {
                    let main = u8::try_from(machine.main_nozzle).unwrap_or(0);
                    req.nozzles.first().copied().flatten().or(Some(main))
                } else {
                    req.nozzles.get(slot).copied().flatten()
                };
                if let Some(n) = nozzle.filter(|_| machine.nozzles > 1) {
                    values.insert(NOZZLE_KEY.into(), n.to_string().into());
                }
                if let Some(colour) = req.colors.get(slot) {
                    let colour = Value::String(colour.clone());
                    values.insert("filament_colour".into(), Value::Array(vec![colour]));
                }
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
        if let Some(time) = req.calibration.as_ref().and_then(|c| c.layer_time) {
            for f in &mut filaments {
                f.insert(
                    "slow_down_layer_time".into(),
                    Value::Array(vec![Value::String(format!("{time}"))]),
                );
            }
        }

        let mut objects = Vec::with_capacity(req.objects.len());
        for placed in &req.objects {
            let model = self.model(placed.id)?;
            let mesh = model.mesh.transformed(&from_three(&placed.matrix));
            let mut extras = self.object_extras(&placed.extras)?;
            // What rests on the bed is the lowest of the part and the parts attached
            // to it. They all go down together, so they stay where they were put.
            let attached = |k: VolumeKind| k == VolumeKind::Part;
            let drop = std::iter::once(&mesh)
                .chain(
                    extras
                        .volumes
                        .iter()
                        .filter(|v| attached(v.kind))
                        .map(|v| &v.mesh),
                )
                .filter_map(|m| m.bounds().map(|b| b.min.z))
                .reduce(f32::min)
                .unwrap_or(0.0);
            let mesh = lowered(mesh, drop);
            check_fits(&model.name, &mesh, &machine)?;
            for v in &mut extras.volumes {
                v.mesh = lowered(std::mem::take(&mut v.mesh), drop);
                if attached(v.kind) {
                    check_fits(&model.name, &v.mesh, &machine)?;
                }
            }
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
                manual_changes: req.manual_changes,
                hooks: Vec::new(),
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
    fn object_extras(&self, req: &ExtrasRequest) -> Result<ObjectExtras, AppError> {
        let orca =
            |o: &Overrides| settings::to_orca(o).map_err(|e| AppError::new("invalidSetting", e));
        let mut volumes = Vec::with_capacity(req.volumes.len());
        for v in &req.volumes {
            let model = self.model(v.id)?;
            let mesh = model.mesh.transformed(&from_three(&v.matrix));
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
                filament: v.filament,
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
            brim_ears: req
                .brim_ears
                .iter()
                .map(|&(x, y, radius)| BrimEar { x, y, radius })
                .collect(),
            ranges,
            volumes,
            layer_heights: req.layer_heights.clone(),
            paint: Paint {
                support_enforce: req.paint.support_enforce.clone(),
                support_block: req.paint.support_block.clone(),
                seam_enforce: req.paint.seam_enforce.clone(),
                seam_block: req.paint.seam_block.clone(),
                fuzzy: req.paint.fuzzy.clone(),
                colors: req.paint.colors.clone(),
                pieces: req
                    .paint
                    .pieces
                    .iter()
                    .map(|p| PaintPiece {
                        tri: p[0],
                        kind: u8::try_from(p[1]).unwrap_or(0),
                        corners: [[p[2], p[3]], [p[4], p[5]], [p[6], p[7]]]
                            .map(|c| c.map(|w| u16::try_from(w).unwrap_or(u16::MAX))),
                    })
                    .collect(),
            },
        })
    }

    /// Prices the slice with the user's numbers and keeps the G-code for the
    /// preview, and what else the file of a Bambu Lab printer needs. `shown`:
    /// it is what the window has on screen, not a job sliced behind it.
    pub fn finish_slice(
        &mut self,
        out: SliceOutput,
        file: Option<PrintFile>,
        inputs: &CostInputs,
        shown: bool,
    ) -> Result<SliceResult, AppError> {
        let cost = cost::compute(
            &out.summary.grams_per_filament,
            out.summary.print_seconds,
            inputs,
        )
        .map_err(|e| AppError::new("invalidCost", e))?;
        if shown {
            self.last_gcode = Some(out.gcode_path.clone());
        }
        self.sliced.insert(out.gcode_path.clone());
        if let Some(file) = file {
            self.print_files.insert(out.gcode_path.clone(), file);
        }
        Ok(SliceResult {
            engine: out.engine,
            summary: out.summary,
            cost,
            gcode_path: out.gcode_path.to_string_lossy().into_owned(),
        })
    }
}
