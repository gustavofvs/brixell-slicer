//! `.gcode.3mf`: the file Bambu Lab's printers, Bambu Connect and Bambu
//! Studio take. It is a 3MF package with no model in it, only the plate's
//! G-code, its MD5, pictures and what the printer's screen shows about it.

use crate::engine::SliceJob;
use crate::gcode::GcodeSummary;
use crate::vendor;
use md5::{Digest, Md5};
use serde_json::{Map, Value, json};
use std::fmt::Write as _;
use std::io::{Seek, Write};

/// How a picture of the plate looks at it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlateView {
    /// From the front and a little above, close to the parts.
    Angled,
    /// The whole plate, straight from above.
    Top,
    /// The same, each part in the flat colour that is its number: the red byte
    /// is the lowest. The printer finds in it the part a finger touched.
    Pick,
}

/// Parts a printer can tell apart when it leaves one out.
const SKIP_MOST: usize = 64;

/// What one sliced plate needs besides its G-code.
#[derive(Debug, Clone)]
pub struct PrintFile {
    model_id: String,
    nozzle: String,
    /// How each nozzle is fed, in Bambu Studio's numbers: 0 straight from the
    /// head, 1 from afar. One entry per nozzle.
    feeds: Vec<&'static str>,
    layer_height: f64,
    support: bool,
    by_object: bool,
    textured: bool,
    filaments: Vec<Filament>,
    objects: Vec<Footprint>,
    settings: String,
    /// The plate as PNG, 512 and 128 pixels wide.
    pictures: [Vec<u8>; 2],
    /// From above and with the parts' numbers, when there are parts to choose
    /// one to leave out.
    skip_pictures: Option<[Vec<u8>; 2]>,
}

#[derive(Debug, Clone)]
struct Filament {
    id: String,
    kind: String,
    colour: String,
    /// The nozzle it prints with, 0 the left one.
    nozzle: usize,
}

#[derive(Debug, Clone)]
struct Footprint {
    /// The same number the marks in the G-code have.
    id: usize,
    name: String,
    /// x0, y0, x1, y1 on the plate, mm.
    bbox: [f32; 4],
}

fn first<'a>(values: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    match values.get(key)? {
        Value::Array(items) => items.first()?.as_str(),
        v => v.as_str(),
    }
}

fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            // Not allowed in XML at all.
            c if c.is_control() => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

/// Every setting of the print in one object; a filament's have one value per
/// slot.
fn settings(job: &SliceJob) -> String {
    let mut all = Map::new();
    for values in [&job.machine, &job.process] {
        all.extend(values.iter().map(|(k, v)| (k.clone(), v.clone())));
    }
    for key in job.filaments.first().into_iter().flat_map(Map::keys) {
        let each = job
            .filaments
            .iter()
            .map(|f| Value::from(first(f, key).unwrap_or_default()))
            .collect();
        all.insert(key.clone(), Value::Array(each));
    }
    all.retain(|k, _| !vendor::is_ours(k));
    if vendor::nozzles(&job.machine) > 1 {
        let each = job
            .filaments
            .iter()
            .map(|f| Value::from((vendor::nozzle_of(&job.machine, f) + 1).to_string()));
        all.insert("filament_map".into(), Value::Array(each.collect()));
    }
    for (key, value) in [("name", "project_settings"), ("from", "project")] {
        all.insert(key.into(), value.into());
    }
    serde_json::to_string_pretty(&all).unwrap_or_default()
}

impl PrintFile {
    /// `None` for a printer that takes plain G-code. `picture` draws the plate
    /// as a square PNG so many pixels wide.
    pub fn new(job: &SliceJob, picture: impl Fn(PlateView, u32) -> Vec<u8>) -> Option<Self> {
        let model_id = first(&job.machine, vendor::MODEL_ID_KEY)?.to_owned();
        let on = |key: &str| first(&job.process, key) == Some("1");
        let filaments = job
            .filaments
            .iter()
            .map(|f| Filament {
                id: first(f, "filament_id").unwrap_or_default().to_owned(),
                kind: first(f, "filament_type").unwrap_or("PLA").to_owned(),
                colour: first(f, "filament_colour")
                    .or(first(f, "default_filament_colour"))
                    .filter(|c| c.starts_with('#'))
                    .unwrap_or("#FFFFFF")
                    .to_owned(),
                nozzle: vendor::nozzle_of(&job.machine, f),
            })
            .collect();
        let objects = job
            .objects
            .iter()
            .enumerate()
            .filter_map(|(i, o)| {
                let b = o.mesh.bounds()?;
                Some(Footprint {
                    id: i + 1,
                    name: o.name.clone(),
                    bbox: [b.min.x, b.min.y, b.max.x, b.max.y],
                })
            })
            .collect();
        Some(Self {
            model_id,
            nozzle: first(&job.machine, "nozzle_diameter")
                .unwrap_or("0.4")
                .to_owned(),
            feeds: (0..vendor::nozzles(&job.machine))
                .map(|n| match job.machine.get("extruder_type") {
                    Some(Value::Array(t)) if t.get(n) == Some(&"Bowden".into()) => "1",
                    _ => "0",
                })
                .collect(),
            layer_height: first(&job.process, "layer_height")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0.2),
            support: on("enable_support"),
            by_object: first(&job.process, "print_sequence") == Some("by object"),
            textured: first(&job.machine, "default_bed_type")
                .is_some_and(|t| t.contains("Textured")),
            filaments,
            objects,
            settings: settings(job),
            pictures: [512, 128].map(|size| picture(PlateView::Angled, size)),
            skip_pictures: (2..=SKIP_MOST)
                .contains(&job.objects.len())
                .then(|| [PlateView::Top, PlateView::Pick].map(|view| picture(view, 512))),
        })
    }

    /// The printer it was sliced for, by its own code.
    pub fn model_id(&self) -> &str {
        &self.model_id
    }

    /// Filaments the plate was sliced with, the unused ones too.
    pub fn filaments(&self) -> usize {
        self.filaments.len()
    }

    /// The nozzle of each filament as the printer counts them: 0 the right
    /// one, 1 the left one. Empty on a printer with one nozzle.
    pub fn nozzles(&self) -> Vec<u8> {
        if self.feeds.len() < 2 {
            return Vec::new();
        }
        self.filaments
            .iter()
            .map(|f| u8::from(f.nozzle == 0))
            .collect()
    }

    /// Bambu Studio's `filament_maps`: the nozzle of each filament, from 1.
    fn maps(&self) -> String {
        let each: Vec<String> = self
            .filaments
            .iter()
            .map(|f| (f.nozzle + 1).to_string())
            .collect();
        each.join(" ")
    }

    /// Slots, from 0, the printer has to find: those that print something, with
    /// their grams and millimetres. Swapped by hand it never changes filament by
    /// itself, so it only knows the first one, which stands for all.
    fn used(&self, summary: &GcodeSummary) -> Vec<(usize, f64, f64)> {
        let mm = |i: usize| summary.mm_per_filament.get(i).copied().unwrap_or(0.0);
        if let Some(swap) = summary.swaps.first() {
            let first = usize::from(swap.from).saturating_sub(1);
            if first < self.filaments.len() {
                let all = summary.mm_per_filament.iter().sum();
                return vec![(first, summary.total_grams(), all)];
            }
        }
        (0..self.filaments.len())
            .filter_map(|i| {
                let grams = *summary.grams_per_filament.get(i)?;
                (grams > 0.0).then(|| (i, grams, mm(i)))
            })
            .collect()
    }

    fn slice_info(&self, s: &GcodeSummary, pauses: usize, marked: bool) -> String {
        let mut out = String::from(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<config>\n  <header>\n    \
             <header_item key=\"X-BBL-Client-Type\" value=\"slicer\"/>\n  </header>\n  <plate>\n",
        );
        let zeros = vec!["0"; self.feeds.len()].join(" ");
        let nozzles = vec![self.nozzle.as_str(); self.feeds.len()].join(",");
        // The nozzles that print, in order: the group of a filament is the
        // place of its nozzle here.
        let mut groups: Vec<usize> = self
            .used(s)
            .iter()
            .map(|u| self.filaments[u.0].nozzle)
            .collect();
        groups.sort_unstable();
        groups.dedup();
        for (key, value) in [
            ("index", "1".to_owned()),
            ("extruder_type", self.feeds.join(" ")),
            ("nozzle_volume_type", zeros),
            ("printer_model_id", self.model_id.clone()),
            ("nozzle_diameters", nozzles),
            ("timelapse_type", "0".to_owned()),
            ("prediction", s.print_seconds.to_string()),
            ("weight", format!("{:.2}", s.total_grams())),
            ("pause_count", pauses.to_string()),
            ("outside", "false".to_owned()),
            ("support_used", self.support.to_string()),
            ("label_object_enabled", marked.to_string()),
            ("filament_maps", self.maps()),
        ] {
            let _ = writeln!(
                out,
                "    <metadata key=\"{key}\" value=\"{}\"/>",
                escape(&value)
            );
        }
        for o in &self.objects {
            let _ = writeln!(
                out,
                "    <object identify_id=\"{}\" name=\"{}\" skipped=\"false\" />",
                o.id,
                escape(&o.name)
            );
        }
        for (i, grams, mm) in self.used(s) {
            let f = &self.filaments[i];
            let metres = mm / 1000.0;
            let _ = writeln!(
                out,
                "    <filament id=\"{}\" tray_info_idx=\"{}\" type=\"{}\" color=\"{}\" \
                 used_m=\"{metres:.2}\" used_g=\"{:.2}\" group_id=\"{}\" nozzle_diameter=\"{}\" \
                 volume_type=\"Standard\"/>",
                i + 1,
                escape(&f.id),
                escape(&f.kind),
                escape(&f.colour),
                grams,
                groups.iter().position(|n| *n == f.nozzle).unwrap_or(0),
                escape(&self.nozzle),
            );
        }
        out.push_str("  </plate>\n</config>\n");
        out
    }

    fn model_settings(&self, marked: bool) -> String {
        let maps = self.maps();
        let mut out =
            String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<config>\n  <plate>\n");
        for (key, value) in [
            ("plater_id", "1"),
            ("plater_name", ""),
            ("locked", "false"),
            ("filament_map_mode", "Auto For Flush"),
            ("filament_maps", maps.as_str()),
            ("gcode_file", GCODE),
            ("thumbnail_file", PICTURE),
            ("pattern_bbox_file", PLATE_JSON),
        ] {
            let _ = writeln!(out, "    <metadata key=\"{key}\" value=\"{value}\"/>");
        }
        if marked && self.skip_pictures.is_some() {
            for (key, value) in [("top_file", TOP_PICTURE), ("pick_file", PICK_PICTURE)] {
                let _ = writeln!(out, "    <metadata key=\"{key}\" value=\"{value}\"/>");
            }
        }
        out.push_str("  </plate>\n</config>\n");
        out
    }

    /// Where everything sits, which the printers with a lidar or a camera use
    /// to look at the first layer.
    fn plate(&self, s: &GcodeSummary) -> String {
        let used: Vec<usize> = self.used(s).iter().map(|u| u.0).collect();
        let around = |boxes: &mut dyn Iterator<Item = [f32; 4]>| {
            boxes
                .reduce(|a, b| {
                    [
                        a[0].min(b[0]),
                        a[1].min(b[1]),
                        a[2].max(b[2]),
                        a[3].max(b[3]),
                    ]
                })
                .unwrap_or_default()
        };
        json!({
            "bbox_all": around(&mut self.objects.iter().map(|o| o.bbox)),
            "bbox_objects": self.objects.iter().map(|o| {
                let [x0, y0, x1, y1] = o.bbox;
                json!({
                    "area": (x1 - x0) * (y1 - y0),
                    "bbox": o.bbox,
                    "id": o.id,
                    "layer_height": self.layer_height,
                    "name": o.name,
                })
            }).collect::<Vec<_>>(),
            "bed_type": if self.textured { "textured_plate" } else { "hot_plate" },
            "filament_colors": used.iter().map(|&i| &self.filaments[i].colour).collect::<Vec<_>>(),
            "filament_ids": used,
            "first_extruder": used.first().copied().unwrap_or(0),
            "is_seq_print": self.by_object,
            "nozzle_diameter": self.nozzle.parse::<f64>().unwrap_or(0.4),
            "version": 2,
        })
        .to_string()
    }

    /// Writes the package around `gcode`, whose summary is `s`.
    pub fn write<W: Write + Seek>(
        &self,
        out: W,
        gcode: &str,
        s: &GcodeSummary,
        pauses: usize,
    ) -> std::io::Result<()> {
        use zip::write::SimpleFileOptions;
        let packed =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let plain = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        let md5: String = Md5::digest(gcode.as_bytes())
            .iter()
            .map(|b| format!("{b:02X}"))
            .collect();
        let model = MODEL.replace("{version}", env!("CARGO_PKG_VERSION"));
        let marked = gcode.contains("\n; model label id: ");
        let (info, setup, plate) = (
            self.slice_info(s, pauses, marked),
            self.model_settings(marked),
            self.plate(s),
        );
        let mut files: Vec<(&str, &[u8], SimpleFileOptions)> = vec![
            ("[Content_Types].xml", CONTENT_TYPES.as_bytes(), packed),
            ("_rels/.rels", RELS.as_bytes(), packed),
            ("3D/3dmodel.model", model.as_bytes(), packed),
            (PICTURE, &self.pictures[0], plain),
            ("Metadata/plate_1_small.png", &self.pictures[1], plain),
            (PLATE_JSON, plate.as_bytes(), packed),
            (
                "Metadata/project_settings.config",
                self.settings.as_bytes(),
                packed,
            ),
            ("Metadata/model_settings.config", setup.as_bytes(), packed),
            (
                "Metadata/_rels/model_settings.config.rels",
                GCODE_RELS.as_bytes(),
                packed,
            ),
            ("Metadata/slice_info.config", info.as_bytes(), packed),
            ("Metadata/plate_1.gcode.md5", md5.as_bytes(), packed),
            (GCODE, gcode.as_bytes(), packed),
        ];
        if let Some([top, pick]) = self.skip_pictures.as_ref().filter(|_| marked) {
            // Near the start, with the other pictures.
            files.splice(
                5..5,
                [(TOP_PICTURE, &top[..], plain), (PICK_PICTURE, pick, plain)],
            );
        }
        let mut zip = zip::ZipWriter::new(out);
        for (name, bytes, options) in files {
            zip.start_file(name, options)
                .map_err(std::io::Error::other)?;
            zip.write_all(bytes)?;
        }
        zip.finish().map_err(std::io::Error::other)?;
        Ok(())
    }
}

const GCODE: &str = "Metadata/plate_1.gcode";
const PICTURE: &str = "Metadata/plate_1.png";
const TOP_PICTURE: &str = "Metadata/top_1.png";
const PICK_PICTURE: &str = "Metadata/pick_1.png";
const PLATE_JSON: &str = "Metadata/plate_1.json";

const CONTENT_TYPES: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
 <Default Extension="png" ContentType="image/png"/>
 <Default Extension="gcode" ContentType="text/x.gcode"/>
</Types>
"#;

const RELS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
 <Relationship Target="/Metadata/plate_1.png" Id="rel-2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/>
 <Relationship Target="/Metadata/plate_1.png" Id="rel-4" Type="http://schemas.bambulab.com/package/2021/cover-thumbnail-middle"/>
 <Relationship Target="/Metadata/plate_1_small.png" Id="rel-5" Type="http://schemas.bambulab.com/package/2021/cover-thumbnail-small"/>
</Relationships>
"#;

const GCODE_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/Metadata/plate_1.gcode" Id="rel-1" Type="http://schemas.bambulab.com/package/2021/gcode"/>
</Relationships>
"#;

const MODEL: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
 <metadata name="Application">BrixellSlicer-{version}</metadata>
 <resources>
 </resources>
 <build/>
</model>
"#;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::PlacedObject;
    use brixell_mesh::{Mesh, Vec3, read_3mf_extra};
    use std::io::Cursor;

    fn map(v: Value) -> Map<String, Value> {
        v.as_object().expect("an object").clone()
    }

    fn job(model: Option<&str>) -> SliceJob {
        let mut machine = map(json!({
            "nozzle_diameter": ["0.4"], "default_bed_type": "Textured PEI Plate",
            "machine_start_gcode": "G28\nM400",
        }));
        if let Some(id) = model {
            machine.insert(vendor::MODEL_ID_KEY.into(), id.into());
        }
        let filament = |colour: &str| {
            map(json!({
                "filament_id": "GFA00", "filament_type": ["PLA"], "filament_colour": [colour],
            }))
        };
        SliceJob {
            objects: vec![PlacedObject {
                name: "A \"lid\" & <box>".into(),
                mesh: Mesh {
                    vertices: vec![
                        Vec3::new(10.0, 20.0, 0.0),
                        Vec3::new(30.0, 20.0, 0.0),
                        Vec3::new(30.0, 50.0, 5.0),
                    ],
                    triangles: vec![[0, 1, 2]],
                },
                filament: 1,
                extras: Default::default(),
            }],
            machine,
            process: map(json!({ "layer_height": "0.2" })),
            filaments: vec![filament("#FF0000"), filament("#00FF00")],
            work_dir: Default::default(),
            plate: Default::default(),
        }
    }

    #[test]
    fn packs_what_the_printer_reads() {
        let file = PrintFile::new(&job(Some("N2S")), |_, w| vec![w as u8]).expect("a Bambu Lab");
        let summary = GcodeSummary {
            print_seconds: 90,
            grams_per_filament: vec![0.0, 2.5],
            mm_per_filament: vec![0.0, 830.0],
            ..Default::default()
        };
        let mut out = Cursor::new(Vec::new());
        file.write(&mut out, "abc", &summary, 1).unwrap();
        let bytes = out.into_inner();
        let read = |name: &str| {
            let b = read_3mf_extra(Cursor::new(&bytes), name).unwrap_or_else(|| panic!("{name}"));
            String::from_utf8(b).unwrap()
        };
        assert_eq!(read(GCODE), "abc");
        assert_eq!(
            read("Metadata/plate_1.gcode.md5"),
            "900150983CD24FB0D6963F7D28E17F72"
        );
        let info = read("Metadata/slice_info.config");
        assert!(info.contains("key=\"printer_model_id\" value=\"N2S\""));
        assert!(info.contains("key=\"prediction\" value=\"90\""));
        assert!(info.contains("name=\"A &quot;lid&quot; &amp; &lt;box&gt;\""));
        // Only the filament that prints, by its slot.
        assert!(info.contains("<filament id=\"2\" tray_info_idx=\"GFA00\" type=\"PLA\" color=\"#00FF00\" used_m=\"0.83\" used_g=\"2.50\""));
        assert!(!info.contains("<filament id=\"1\""));
        let plate: Value = serde_json::from_str(&read(PLATE_JSON)).unwrap();
        assert_eq!(plate["bbox_all"], json!([10.0, 20.0, 30.0, 50.0]));
        assert_eq!(plate["filament_ids"], json!([1]));
        let set: Value = serde_json::from_str(&read("Metadata/project_settings.config")).unwrap();
        assert_eq!(set["filament_colour"], json!(["#FF0000", "#00FF00"]));
        assert_eq!(set["machine_start_gcode"], "G28\nM400");
        assert!(set.get(vendor::MODEL_ID_KEY).is_none());
    }

    #[test]
    fn says_which_part_is_where_when_one_can_be_left_out() {
        let mut two = job(Some("N2S"));
        // A part with nothing in it takes a number all the same.
        two.objects.insert(0, two.objects[0].clone());
        two.objects[0].mesh = Mesh::default();
        let file = PrintFile::new(&two, |view, _| format!("{view:?}").into_bytes()).unwrap();
        let packed = |gcode: &str| {
            let mut out = Cursor::new(Vec::new());
            file.write(&mut out, gcode, &GcodeSummary::default(), 0)
                .unwrap();
            out.into_inner()
        };
        let read = |bytes: &[u8], name: &str| {
            read_3mf_extra(Cursor::new(bytes), name).map(|b| String::from_utf8(b).unwrap())
        };
        let marked = packed("\n; model label id: 1,2\n");
        assert_eq!(read(&marked, TOP_PICTURE).as_deref(), Some("Top"));
        assert_eq!(read(&marked, PICK_PICTURE).as_deref(), Some("Pick"));
        let setup = read(&marked, "Metadata/model_settings.config").unwrap();
        assert!(setup.contains("key=\"pick_file\" value=\"Metadata/pick_1.png\""));
        let info = read(&marked, "Metadata/slice_info.config").unwrap();
        assert!(info.contains("identify_id=\"2\"") && !info.contains("identify_id=\"1\""));
        let plain = packed("\n");
        assert_eq!(read(&plain, PICK_PICTURE), None);
    }

    #[test]
    fn swapped_by_hand_asks_for_one_filament() {
        let file = PrintFile::new(&job(Some("N2S")), |_, _| Vec::new()).expect("a Bambu Lab");
        let summary = GcodeSummary {
            grams_per_filament: vec![1.0, 2.5],
            mm_per_filament: vec![300.0, 830.0],
            swaps: vec![crate::gcode::FilamentSwap {
                from: 2,
                to: 1,
                ..Default::default()
            }],
            ..Default::default()
        };
        let info = file.slice_info(&summary, 1, true);
        assert_eq!(info.matches("<filament ").count(), 1);
        assert!(info.contains("<filament id=\"2\""));
        assert!(info.contains("used_m=\"1.13\" used_g=\"3.50\""));
    }

    #[test]
    fn other_printers_take_plain_gcode() {
        assert!(PrintFile::new(&job(None), |_, _| Vec::new()).is_none());
    }
}
