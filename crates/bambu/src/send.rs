//! Sends a package to a printer and starts it.

use crate::link::Link;
use crate::orders::Order;
use crate::state::Tray;
use crate::view::{Control, PrintOptions, SlotMapping};
use crate::{BambuError, Result};
use brixell_plugins::ftps;
use brixell_plugins::manifest::Protocol;
use md5::{Digest, Md5};
use serde_json::{Value, json};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone)]
pub struct Print<'a> {
    /// A `.gcode.3mf` package.
    pub file: &'a Path,
    /// Name shown on the printer.
    pub title: &'a str,
    /// Filaments of the print.
    pub filaments: usize,
    pub mapping: &'a [SlotMapping],
    /// Nozzle of each filament (0 right, 1 left), on a printer with two.
    pub nozzles: &'a [u8],
    pub options: PrintOptions,
}

/// MD5 of a file, as the printer checks it.
pub fn md5(file: &Path) -> std::io::Result<String> {
    use std::io::Read;
    let mut from = std::fs::File::open(file)?;
    let mut sum = Md5::new();
    let mut buf = vec![0; 64 * 1024];
    loop {
        let n = from.read(&mut buf)?;
        if n == 0 {
            break;
        }
        sum.update(&buf[..n]);
    }
    Ok(sum.finalize().iter().map(|b| format!("{b:02X}")).collect())
}

/// Name of the file on the printer: plain letters, so every firmware reads it.
pub fn remote_name(title: &str) -> String {
    let clean: String = title
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.' | '(' | ')') {
                c
            } else {
                '_'
            }
        })
        .take(80)
        .collect();
    let mut clean = clean;
    // Two dots mean another folder.
    while clean.contains("..") {
        clean = clean.replace("..", ".");
    }
    let stem = clean.trim_matches([' ', '.']);
    let stem = if stem.chars().any(|c| c.is_ascii_alphanumeric()) {
        stem
    } else {
        "print"
    };
    format!("{stem}.gcode.3mf")
}

fn same_material(slot: &str, wanted: &str) -> bool {
    // "PLA Basic", "PLA-S" and "PLA" print alike; "PLA-CF" does not.
    let kind = |s: &str| {
        let s = s.trim().to_uppercase();
        let first = s.split([' ', '+']).next().unwrap_or_default().to_owned();
        first.strip_suffix("-S").map(str::to_owned).unwrap_or(first)
    };
    kind(slot) == kind(wanted)
}

impl Link {
    /// The slot of each filament, checked against what is loaded right now.
    pub fn resolve(&self, p: &Print<'_>) -> Result<Vec<Option<Tray>>> {
        let trays = self.trays();
        let mut out = vec![None; p.filaments.max(1)];
        for m in p.mapping {
            let (tray, slot, feeds) = trays.get(m.slot as usize).ok_or(BambuError::Slot)?;
            if !slot.loaded {
                return Err(BambuError::Slot);
            }
            // A slot nobody described is up to the person who picked it.
            if !slot.material.is_empty() && !same_material(&slot.material, &m.material) {
                return Err(BambuError::Material);
            }
            let at = m.filament as usize;
            if let (Some(feeds), Some(needs)) = (feeds, p.nozzles.get(at))
                && feeds != needs
            {
                return Err(BambuError::Slot);
            }
            *out.get_mut(at).ok_or(BambuError::Slot)? = Some(*tray);
        }
        Ok(out)
    }

    /// Uploads the package. `progress` hears the share sent, 0 to 1.
    pub async fn upload(&self, file: &Path, name: &str, progress: impl Fn(f64)) -> Result<()> {
        // Before a long upload that would lead nowhere.
        if self.control() == Control::ReadOnly {
            return Err(BambuError::Locked);
        }
        let a = self.access();
        let to = a.endpoint(Protocol::Ftps, a.ports.ftps);
        let seen = ftps::upload(&to, file, &format!("/{name}"), self.pins().ftps, progress).await?;
        self.remember(|p| p.ftps = seen);
        Ok(())
    }

    /// Starts a package that is already there.
    pub async fn start(&self, p: &Print<'_>, name: &str, md5: &str) -> Result<()> {
        self.idle()?;
        let trays = self.resolve(p)?;
        self.order(project(self.access().model, p, name, md5, &trays))
            .await
    }
}

fn project(
    model: &crate::Model,
    p: &Print<'_>,
    name: &str,
    md5: &str,
    trays: &[Option<Tray>],
) -> Order {
    let url = if model.sdcard_url {
        format!("file:///sdcard/{name}")
    } else {
        format!("ftp:///{name}")
    };
    let flag = |on: bool| -> Value {
        if model.flags_as_numbers {
            i32::from(on).into()
        } else {
            on.into()
        }
    };
    // Its own number for each print, so the printer never mistakes one for
    // another.
    let id = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(1, |d| d.as_millis() % 2_000_000_000)
        .to_string();
    let old: Vec<i64> = trays.iter().map(|t| t.map_or(-1, Tray::absolute)).collect();
    let new: Vec<Value> = trays
        .iter()
        .map(|t| match t {
            Some(t) => json!({ "ams_id": t.ams, "slot_id": if t.outside() { 0 } else { t.slot } }),
            None => json!({ "ams_id": 255, "slot_id": 255 }),
        })
        .collect();
    let title: String = p
        .title
        .chars()
        .filter(|c| !c.is_control())
        .take(100)
        .collect();
    Order {
        to: "print",
        body: json!({
            "command": "project_file",
            "param": "Metadata/plate_1.gcode",
            "url": url, "file": name, "md5": md5,
            "subtask_name": title, "bed_type": "auto",
            "project_id": "0", "profile_id": "0", "task_id": id, "subtask_id": id,
            "bed_leveling": flag(p.options.auto_leveling),
            "flow_cali": flag(p.options.flow_calibration),
            "vibration_cali": flag(p.options.vibration_compensation),
            "layer_inspect": flag(false),
            "timelapse": flag(p.options.timelapse),
            "use_ams": trays.iter().flatten().any(|t| !t.outside()),
            "ams_mapping": old, "ams_mapping2": new
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::find;

    fn print(options: PrintOptions) -> Print<'static> {
        Print {
            file: Path::new("a"),
            title: "Vaso ção",
            filaments: 3,
            mapping: &[],
            nozzles: &[],
            options,
        }
    }

    #[test]
    fn writes_the_order_each_model_understands() {
        let trays = [
            Some(Tray { ams: 1, slot: 2 }),
            None,
            Some(Tray { ams: 128, slot: 0 }),
        ];
        let options = PrintOptions {
            auto_leveling: true,
            ..PrintOptions::default()
        };
        let o = project(
            find("C12").unwrap(),
            &print(options),
            "v.gcode.3mf",
            "AB",
            &trays,
        )
        .body;
        assert_eq!(o["url"], "file:///sdcard/v.gcode.3mf");
        assert_eq!(
            (&o["bed_leveling"], &o["timelapse"]),
            (&json!(true), &json!(false))
        );
        assert_eq!(o["ams_mapping"], json!([6, -1, 128]));
        assert_eq!(
            o["ams_mapping2"][1],
            json!({ "ams_id": 255, "slot_id": 255 })
        );
        let outside = [Some(Tray { ams: 254, slot: 0 })];
        let o = project(
            find("O1D").unwrap(),
            &print(options),
            "v.gcode.3mf",
            "AB",
            &outside,
        )
        .body;
        assert_eq!(o["url"], "ftp:///v.gcode.3mf");
        assert_eq!(
            (&o["bed_leveling"], &o["use_ams"]),
            (&json!(1), &json!(false))
        );
        assert_eq!(o["subtask_name"], "Vaso ção");
    }

    #[test]
    fn names_the_file_with_plain_letters() {
        assert_eq!(remote_name("Peça 1"), "Pe_a 1.gcode.3mf");
        assert_eq!(remote_name("../../x/y"), "_._x_y.gcode.3mf");
        assert_eq!(remote_name("花瓶"), "print.gcode.3mf");
    }

    #[test]
    fn only_the_same_material_goes() {
        assert!(same_material("PLA-S", "PLA") && same_material("PLA Basic", "pla"));
        assert!(!same_material("PLA-CF", "PLA") && !same_material("PETG", "PLA"));
    }
}
