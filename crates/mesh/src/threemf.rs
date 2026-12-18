//! 3MF reader: core spec plus the production extension's `p:path`, which
//! OrcaSlicer, Bambu Studio and PrusaSlicer use to split objects into files.

use crate::geometry::{Transform, Vec3};
use crate::mesh::Mesh;
use crate::{LoadError, LoadedObject};
use quick_xml::XmlVersion;
use quick_xml::events::{BytesStart, Event};
use quick_xml::reader::Reader;
use std::collections::HashMap;
use std::io::{BufReader, Read, Seek};
use zip::ZipArchive;

const DEFAULT_MODEL_PATH: &str = "3D/3dmodel.model";
/// Guards against component cycles and absurdly deep nesting.
const MAX_DEPTH: usize = 16;
/// Refuses parts that would decompress to more than this (zip bombs).
const MAX_PART_BYTES: u64 = 2 * 1024 * 1024 * 1024;

fn err(msg: impl Into<String>) -> LoadError {
    LoadError::ThreeMf(msg.into())
}

#[derive(Debug, Default)]
struct ObjectDef {
    name: Option<String>,
    mesh: Option<Mesh>,
    components: Vec<Component>,
}

#[derive(Debug, Clone)]
struct Component {
    object_id: u32,
    transform: Transform,
    /// Model file holding the object, when not the current one.
    path: Option<String>,
}

#[derive(Debug, Default)]
struct ModelFile {
    /// Multiplier that converts the file's unit to millimetres.
    unit_to_mm: f32,
    objects: HashMap<u32, ObjectDef>,
    build: Vec<Component>,
}

pub fn parse<R: Read + Seek>(
    reader: R,
    fallback_name: &str,
) -> Result<Vec<LoadedObject>, LoadError> {
    let mut zip = ZipArchive::new(reader).map_err(|e| err(format!("not a 3MF package ({e})")))?;
    let root = root_model_path(&mut zip).unwrap_or_else(|| DEFAULT_MODEL_PATH.to_owned());

    let mut files: HashMap<String, ModelFile> = HashMap::new();
    load_file(&mut zip, &root, &mut files)?;

    let build = files[&root].build.clone();
    if build.is_empty() {
        return Err(err("the build has no items"));
    }

    let mut out = Vec::with_capacity(build.len());
    for (i, item) in build.iter().enumerate() {
        let path = item.path.clone().unwrap_or_else(|| root.clone());
        let mut mesh = Mesh::default();
        let mut name = None;
        collect(
            &mut zip,
            &mut files,
            &path,
            item.object_id,
            &item.transform,
            0,
            &mut mesh,
            &mut name,
        )?;
        let unit = files[&root].unit_to_mm;
        if (unit - 1.0).abs() > f32::EPSILON {
            mesh = mesh.transformed(&Transform::scale(unit));
        }
        let name = name.unwrap_or_else(|| {
            if build.len() == 1 {
                fallback_name.to_owned()
            } else {
                format!("{fallback_name} {}", i + 1)
            }
        });
        out.push(LoadedObject { name, mesh });
    }
    Ok(out)
}

#[allow(clippy::too_many_arguments)]
fn collect<R: Read + Seek>(
    zip: &mut ZipArchive<R>,
    files: &mut HashMap<String, ModelFile>,
    path: &str,
    object_id: u32,
    transform: &Transform,
    depth: usize,
    out: &mut Mesh,
    name: &mut Option<String>,
) -> Result<(), LoadError> {
    if depth > MAX_DEPTH {
        return Err(err("components nested too deep (or in a loop)"));
    }
    load_file(zip, path, files)?;
    let object = files[path]
        .objects
        .get(&object_id)
        .ok_or_else(|| err(format!("object {object_id} not found in {path}")))?;
    if name.is_none() {
        name.clone_from(&object.name);
    }
    if let Some(mesh) = &object.mesh {
        out.append(&mesh.transformed(transform));
    }
    let components = object.components.clone();
    for c in components {
        let child_path = c.path.clone().unwrap_or_else(|| path.to_owned());
        let child_transform = transform.then_after(&c.transform);
        collect(
            zip,
            files,
            &child_path,
            c.object_id,
            &child_transform,
            depth + 1,
            out,
            name,
        )?;
    }
    Ok(())
}

fn load_file<R: Read + Seek>(
    zip: &mut ZipArchive<R>,
    path: &str,
    files: &mut HashMap<String, ModelFile>,
) -> Result<(), LoadError> {
    if files.contains_key(path) {
        return Ok(());
    }
    let entry = zip
        .by_name(path)
        .map_err(|_| err(format!("missing part {path}")))?;
    if entry.size() > MAX_PART_BYTES {
        return Err(err(format!("part {path} is too large")));
    }
    let model = parse_model(BufReader::new(entry.take(MAX_PART_BYTES)))?;
    files.insert(path.to_owned(), model);
    Ok(())
}

/// Finds the main model part through `_rels/.rels`.
fn root_model_path<R: Read + Seek>(zip: &mut ZipArchive<R>) -> Option<String> {
    let entry = zip.by_name("_rels/.rels").ok()?;
    let mut reader = Reader::from_reader(BufReader::new(entry));
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf).ok()? {
            Event::Eof => return None,
            Event::Start(e) | Event::Empty(e) if e.local_name().into_inner() == "Relationship" => {
                let ty = attr(&e, "Type").unwrap_or_default();
                if ty.ends_with("/3dmodel") {
                    return attr(&e, "Target").map(|t| normalize_path(&t));
                }
            }
            _ => {}
        }
        buf.clear();
    }
}

fn normalize_path(p: &str) -> String {
    p.trim_start_matches('/').to_owned()
}

fn attr(e: &BytesStart<'_>, name: &str) -> Option<String> {
    e.attributes().flatten().find_map(|a| {
        (a.key.local_name().into_inner() == name)
            .then(|| {
                a.normalized_value(XmlVersion::Implicit1_0)
                    .ok()
                    .map(|v| v.into_owned())
            })
            .flatten()
    })
}

fn attr_f32(e: &BytesStart<'_>, name: &str) -> Result<f32, LoadError> {
    attr(e, name)
        .and_then(|v| v.trim().parse::<f32>().ok())
        .filter(|v| v.is_finite())
        .ok_or_else(|| err(format!("bad or missing attribute {}", name)))
}

fn attr_u32(e: &BytesStart<'_>, name: &str) -> Result<u32, LoadError> {
    attr(e, name)
        .and_then(|v| v.trim().parse::<u32>().ok())
        .ok_or_else(|| err(format!("bad or missing attribute {}", name)))
}

fn component(e: &BytesStart<'_>) -> Result<Component, LoadError> {
    let transform = match attr(e, "transform") {
        Some(t) => Transform::from_3mf(&t).ok_or_else(|| err("bad transform"))?,
        None => Transform::IDENTITY,
    };
    Ok(Component {
        object_id: attr_u32(e, "objectid")?,
        transform,
        path: attr(e, "path").map(|p| normalize_path(&p)),
    })
}

fn unit_to_mm(unit: Option<&str>) -> Result<f32, LoadError> {
    Ok(match unit.unwrap_or("millimeter") {
        "micron" => 0.001,
        "millimeter" => 1.0,
        "centimeter" => 10.0,
        "inch" => 25.4,
        "foot" => 304.8,
        "meter" => 1000.0,
        other => return Err(err(format!("unknown unit {other}"))),
    })
}

fn parse_model<R: std::io::BufRead>(input: R) -> Result<ModelFile, LoadError> {
    let mut reader = Reader::from_reader(input);
    let mut buf = Vec::new();
    let mut model = ModelFile {
        unit_to_mm: 1.0,
        ..Default::default()
    };

    let mut current: Option<(u32, ObjectDef)> = None;
    let mut vertices: Vec<Vec3> = Vec::new();
    let mut triangles: Vec<[u32; 3]> = Vec::new();
    let mut in_build = false;

    loop {
        let event = reader
            .read_event_into(&mut buf)
            .map_err(|e| err(format!("bad XML: {e}")))?;
        match event {
            Event::Eof => break,
            Event::Start(e) | Event::Empty(e) => match e.local_name().into_inner() {
                "model" => model.unit_to_mm = unit_to_mm(attr(&e, "unit").as_deref())?,
                "object" => {
                    let id = attr_u32(&e, "id")?;
                    let def = ObjectDef {
                        name: attr(&e, "name").filter(|n| !n.trim().is_empty()),
                        ..Default::default()
                    };
                    current = Some((id, def));
                    vertices.clear();
                    triangles.clear();
                }
                "vertex" => vertices.push(Vec3::new(
                    attr_f32(&e, "x")?,
                    attr_f32(&e, "y")?,
                    attr_f32(&e, "z")?,
                )),
                "triangle" => {
                    let t = [
                        attr_u32(&e, "v1")?,
                        attr_u32(&e, "v2")?,
                        attr_u32(&e, "v3")?,
                    ];
                    triangles.push(t);
                }
                "component" => {
                    let (_, def) = current
                        .as_mut()
                        .ok_or_else(|| err("component outside an object"))?;
                    def.components.push(component(&e)?);
                }
                "build" => in_build = true,
                "item" if in_build => model.build.push(component(&e)?),
                _ => {}
            },
            Event::End(e) => match e.local_name().into_inner() {
                "mesh" => {
                    let (_, def) = current
                        .as_mut()
                        .ok_or_else(|| err("mesh outside an object"))?;
                    let n = vertices.len() as u32;
                    if triangles.iter().flatten().any(|&i| i >= n) {
                        return Err(err("triangle points to a vertex that does not exist"));
                    }
                    def.mesh = Some(Mesh {
                        vertices: std::mem::take(&mut vertices),
                        triangles: std::mem::take(&mut triangles),
                    });
                }
                "object" => {
                    if let Some((id, def)) = current.take() {
                        model.objects.insert(id, def);
                    }
                }
                "build" => in_build = false,
                _ => {}
            },
            _ => {}
        }
        buf.clear();
    }
    Ok(model)
}

/// One object to write: its name, its mesh in its own coordinates, and where
/// it sits on the plate.
pub struct WriteItem<'a> {
    pub name: &'a str,
    pub mesh: &'a Mesh,
    pub transform: Transform,
}

const CONTENT_TYPES: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
  <Default Extension="json" ContentType="application/json"/>
</Types>"#;

const ROOT_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>"#;

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Writes a core-spec 3MF that other slicers open with the parts in place,
/// plus `extra` files (such as the Brixell project settings) next to it.
pub fn write<W: std::io::Write + Seek>(
    out: W,
    items: &[WriteItem<'_>],
    extra: &[(&str, &[u8])],
) -> std::io::Result<()> {
    use std::fmt::Write as _;
    use std::io::Write as _;
    use zip::write::SimpleFileOptions;

    let mut model = String::from(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<resources>
"#,
    );
    for (i, item) in items.iter().enumerate() {
        let _ = write!(
            model,
            r#"<object id="{}" type="model" name="{}"><mesh><vertices>"#,
            i + 1,
            xml_escape(item.name)
        );
        for v in &item.mesh.vertices {
            let _ = write!(model, r#"<vertex x="{}" y="{}" z="{}"/>"#, v.x, v.y, v.z);
        }
        model.push_str("</vertices><triangles>");
        for [a, b, c] in &item.mesh.triangles {
            let _ = write!(model, r#"<triangle v1="{a}" v2="{b}" v3="{c}"/>"#);
        }
        model.push_str("</triangles></mesh></object>\n");
    }
    model.push_str("</resources>\n<build>\n");
    for (i, item) in items.iter().enumerate() {
        let _ = writeln!(
            model,
            r#"<item objectid="{}" transform="{}"/>"#,
            i + 1,
            item.transform.to_3mf()
        );
    }
    model.push_str("</build>\n</model>\n");

    let mut zip = zip::ZipWriter::new(out);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let io = |e: zip::result::ZipError| std::io::Error::other(e);
    zip.start_file("[Content_Types].xml", options).map_err(io)?;
    zip.write_all(CONTENT_TYPES.as_bytes())?;
    zip.start_file("_rels/.rels", options).map_err(io)?;
    zip.write_all(ROOT_RELS.as_bytes())?;
    zip.start_file(DEFAULT_MODEL_PATH, options).map_err(io)?;
    zip.write_all(model.as_bytes())?;
    for (name, bytes) in extra {
        zip.start_file(*name, options).map_err(io)?;
        zip.write_all(bytes)?;
    }
    zip.finish().map_err(io)?;
    Ok(())
}

/// Reads one extra file from a 3MF package, if it is there (and not absurdly big).
pub fn read_extra<R: Read + Seek>(reader: R, name: &str) -> Option<Vec<u8>> {
    let mut zip = ZipArchive::new(reader).ok()?;
    let file = zip.by_name(name).ok()?;
    let mut bytes = Vec::new();
    file.take(64 * 1024 * 1024).read_to_end(&mut bytes).ok()?;
    Some(bytes)
}

/// Extracts an embedded plate/model thumbnail from a `.3mf` archive, if present.
pub fn extract_thumbnail(path: &std::path::Path) -> Option<Vec<u8>> {
    const MAX_THUMB_BYTES: u64 = 4 * 1024 * 1024;
    const PRIORITY_NAMES: [&str; 4] = [
        "metadata/plate_1.png",
        "metadata/thumbnail.png",
        "metadata/top_1.png",
        "thumbnails/thumbnail.png",
    ];

    let ext = path.extension()?.to_str()?;
    if !ext.eq_ignore_ascii_case("3mf") {
        return None;
    }

    let file = std::fs::File::open(path).ok()?;
    let mut zip = ZipArchive::new(BufReader::new(file)).ok()?;

    let mut chosen: Option<(usize, usize)> = None;
    for idx in 0..zip.len() {
        let entry = zip.by_index(idx).ok()?;
        let Ok(raw_name) = entry.name() else {
            continue;
        };
        let normalized = raw_name.trim_start_matches('/').to_ascii_lowercase();
        if let Some(rank) = PRIORITY_NAMES.iter().position(|p| *p == normalized) {
            if chosen.is_none_or(|(best_rank, _)| rank < best_rank) {
                chosen = Some((rank, idx));
            }
            continue;
        }
        let in_thumb_dir =
            normalized.starts_with("metadata/") || normalized.starts_with("thumbnails/");
        let is_image = normalized.ends_with(".png")
            || normalized.ends_with(".jpg")
            || normalized.ends_with(".jpeg")
            || normalized.ends_with(".webp");
        if in_thumb_dir && is_image && chosen.is_none() {
            chosen = Some((PRIORITY_NAMES.len(), idx));
        }
    }

    let (_, idx) = chosen?;
    let entry = zip.by_index(idx).ok()?;
    let mut bytes = Vec::new();
    entry
        .take(MAX_THUMB_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.is_empty() || bytes.len() as u64 > MAX_THUMB_BYTES {
        return None;
    }
    Some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::tests::cube;
    use approx::assert_relative_eq;
    use std::io::{Cursor, Write};
    use zip::write::SimpleFileOptions;

    const RELS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>"#;

    fn mesh_xml(m: &Mesh) -> String {
        let mut s = String::from("<mesh><vertices>");
        for v in &m.vertices {
            s.push_str(&format!(r#"<vertex x="{}" y="{}" z="{}"/>"#, v.x, v.y, v.z));
        }
        s.push_str("</vertices><triangles>");
        for t in &m.triangles {
            s.push_str(&format!(
                r#"<triangle v1="{}" v2="{}" v3="{}"/>"#,
                t[0], t[1], t[2]
            ));
        }
        s.push_str("</triangles></mesh>");
        s
    }

    pub fn package(parts: &[(&str, String)]) -> Cursor<Vec<u8>> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let opts = SimpleFileOptions::default();
        zip.start_file("_rels/.rels", opts).unwrap();
        zip.write_all(RELS.as_bytes()).unwrap();
        for (name, body) in parts {
            zip.start_file(*name, opts).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        let mut cur = zip.finish().unwrap();
        cur.set_position(0);
        cur
    }

    #[test]
    fn reads_two_items_with_transforms() {
        let model = format!(
            r#"<?xml version="1.0"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<resources><object id="1" name="Cubo" type="model">{}</object></resources>
<build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 100 50 0"/><item objectid="1"/></build></model>"#,
            mesh_xml(&cube(10.0))
        );
        let objs = parse(package(&[("3D/3dmodel.model", model)]), "file").unwrap();
        assert_eq!(objs.len(), 2);
        assert_eq!(objs[0].name, "Cubo");
        let b = objs[0].mesh.bounds().unwrap();
        assert_eq!(b.min, Vec3::new(100.0, 50.0, 0.0));
        assert!(objs[1].mesh.report().is_watertight);
    }

    #[test]
    fn follows_components_in_other_files_and_converts_units() {
        let part = format!(
            r#"<model unit="centimeter"><resources><object id="7">{}</object></resources><build/></model>"#,
            mesh_xml(&cube(1.0))
        );
        let root = r#"<model unit="centimeter"><resources>
<object id="2"><components><component p:path="/3D/Objects/part.model" objectid="7" transform="1 0 0 0 1 0 0 0 1 2 0 0"/></components></object>
</resources><build><item objectid="2"/></build></model>"#
            .to_owned();
        let objs = parse(
            package(&[("3D/3dmodel.model", root), ("3D/Objects/part.model", part)]),
            "peça",
        )
        .unwrap();
        assert_eq!(objs.len(), 1);
        assert_eq!(objs[0].name, "peça");
        let r = objs[0].mesh.report();
        // 1 cm cube = 10 mm, moved 2 cm = 20 mm.
        assert_relative_eq!(r.volume_mm3, 1000.0, epsilon = 1e-2);
        assert_relative_eq!(r.bounds.min.x, 20.0, epsilon = 1e-4);
    }

    #[test]
    fn rejects_component_loops() {
        let root = r#"<model><resources>
<object id="1"><components><component objectid="2"/></components></object>
<object id="2"><components><component objectid="1"/></components></object>
</resources><build><item objectid="1"/></build></model>"#
            .to_owned();
        let e = parse(package(&[("3D/3dmodel.model", root)]), "x").unwrap_err();
        assert!(e.to_string().contains("nested too deep"));
    }

    #[test]
    fn rejects_out_of_range_indices() {
        let root = r#"<model><resources><object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/></vertices>
<triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="1"/></build></model>"#
            .to_owned();
        assert!(parse(package(&[("3D/3dmodel.model", root)]), "x").is_err());
    }

    #[test]
    fn rejects_non_zip() {
        assert!(parse(Cursor::new(b"not a zip".to_vec()), "x").is_err());
    }

    #[test]
    fn writes_a_package_that_reads_back_in_place() {
        let mesh = cube(10.0);
        let place = Transform {
            m: [
                [1.0, 0.0, 0.0, 100.0],
                [0.0, 1.0, 0.0, 50.0],
                [0.0, 0.0, 1.0, 0.0],
            ],
        };
        let mut buf = Cursor::new(Vec::new());
        write(
            &mut buf,
            &[WriteItem {
                name: "Cubo & cia",
                mesh: &mesh,
                transform: place,
            }],
            &[("Metadata/extra.json", b"{\"a\":1}")],
        )
        .unwrap();
        buf.set_position(0);
        let objects = parse(&mut buf, "x").unwrap();
        assert_eq!(objects.len(), 1);
        assert_eq!(objects[0].name, "Cubo & cia");
        let b = objects[0].mesh.bounds().unwrap();
        assert_relative_eq!(b.min.x, 100.0);
        assert_relative_eq!(b.max.y, 60.0);
        buf.set_position(0);
        assert_eq!(
            read_extra(&mut buf, "Metadata/extra.json").unwrap(),
            b"{\"a\":1}"
        );
        buf.set_position(0);
        assert!(read_extra(&mut buf, "nope").is_none());
    }

    #[test]
    fn extracts_embedded_thumbnail_from_3mf() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sample.3mf");
        let file = std::fs::File::create(&path).unwrap();
        let thumb_bytes = vec![0x89, b'P', b'N', b'G', 1, 2, 3, 4];
        write(
            file,
            &[WriteItem {
                name: "Part",
                mesh: &cube(10.0),
                transform: Transform::IDENTITY,
            }],
            &[("Metadata/plate_1.png", &thumb_bytes)],
        )
        .unwrap();

        assert_eq!(extract_thumbnail(&path), Some(thumb_bytes));
    }

    #[test]
    fn returns_none_when_3mf_has_no_thumbnail() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("plain.3mf");
        let file = std::fs::File::create(&path).unwrap();
        write(
            file,
            &[WriteItem {
                name: "Part",
                mesh: &cube(10.0),
                transform: Transform::IDENTITY,
            }],
            &[],
        )
        .unwrap();

        assert_eq!(extract_thumbnail(&path), None);
    }
}
