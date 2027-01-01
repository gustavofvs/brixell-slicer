//! AMF (Additive Manufacturing File, ISO/ASTM 52915): XML, sometimes zipped,
//! with `<object>`s holding `<vertices>` and `<volume>`s of triangles.
//! Colors, materials and curved triangles are ignored; constellations are
//! not placed (each object comes in on its own).

use crate::geometry::Vec3;
use crate::mesh::Mesh;
use crate::{LoadError, LoadedObject};
use quick_xml::XmlVersion;
use quick_xml::events::{BytesStart, Event};
use quick_xml::reader::Reader;
use std::io::Read;

/// Refuses a zip that would unpack to more than this.
const MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;

fn bad(what: impl std::fmt::Display) -> LoadError {
    LoadError::Amf(what.to_string())
}

/// Reads an AMF file's bytes (plain XML or a zip holding it).
pub fn parse(bytes: &[u8], fallback_name: &str) -> Result<Vec<LoadedObject>, LoadError> {
    let text = if bytes.starts_with(b"PK") {
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(bad)?;
        let mut text = String::new();
        let mut entry = zip.by_index(0).map_err(bad)?;
        if entry.size() > MAX_BYTES {
            return Err(bad("the file inside is too large"));
        }
        entry.by_ref().take(MAX_BYTES).read_to_string(&mut text)?;
        text
    } else {
        String::from_utf8_lossy(bytes).into_owned()
    };
    parse_xml(&text, fallback_name)
}

fn unit_scale(unit: &str) -> f32 {
    match unit.to_ascii_lowercase().as_str() {
        "inch" => 25.4,
        "feet" => 304.8,
        "meter" => 1000.0,
        "micron" => 0.001,
        _ => 1.0,
    }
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

fn parse_xml(text: &str, fallback_name: &str) -> Result<Vec<LoadedObject>, LoadError> {
    let mut reader = Reader::from_str(text);
    let mut scale = 1.0f32;
    let mut objects = Vec::new();
    let mut mesh = Mesh::default();
    let mut name: Option<String> = None;
    let mut base = 0u32;
    let mut vertex = [0f32; 3];
    let mut tri = [0u32; 3];
    // Element whose text is being read, and whether we are inside <coordinates>/<triangle>.
    let mut field: Option<&'static str> = None;
    let mut in_metadata_name = false;
    let mut count = 0usize;

    loop {
        match reader.read_event().map_err(bad)? {
            Event::Start(e) | Event::Empty(e) if e.local_name().into_inner() == "amf" => {
                if let Some(unit) = attr(&e, "unit") {
                    scale = unit_scale(&unit);
                }
            }
            Event::Start(e) => match e.local_name().into_inner() {
                "object" => {
                    mesh = Mesh::default();
                    name = None;
                }
                "vertices" => base = mesh.vertices.len() as u32,
                "metadata" => in_metadata_name = attr(&e, "type").as_deref() == Some("name"),
                "x" => field = Some("x"),
                "y" => field = Some("y"),
                "z" => field = Some("z"),
                "v1" => field = Some("v1"),
                "v2" => field = Some("v2"),
                "v3" => field = Some("v3"),
                _ => {}
            },
            Event::Text(t) => {
                let raw = t.xml_content(XmlVersion::Implicit1_0);
                let value = quick_xml::escape::unescape(raw.trim())
                    .map_err(bad)?
                    .into_owned();
                if in_metadata_name && name.is_none() {
                    name = Some(value);
                } else if let Some(f) = field {
                    let f = f.as_bytes();
                    if f.len() == 1 {
                        let v: f32 = value
                            .parse()
                            .map_err(|_| bad(format!("bad number {value}")))?;
                        let v = v * scale;
                        if !v.is_finite() {
                            return Err(bad(format!("bad number {value}")));
                        }
                        vertex[usize::from(f[0] - b'x')] = v;
                    } else {
                        let v: u32 = value
                            .parse()
                            .map_err(|_| bad(format!("bad index {value}")))?;
                        tri[usize::from(f[1] - b'1')] = v;
                    }
                }
            }
            Event::End(e) => match e.local_name().into_inner() {
                "vertex" => mesh
                    .vertices
                    .push(Vec3::new(vertex[0], vertex[1], vertex[2])),
                "triangle" => {
                    // Past the last vertex either way, so it is refused below.
                    let t = tri.map(|i| base.saturating_add(i));
                    if t.iter().any(|&i| i as usize >= mesh.vertices.len()) {
                        return Err(bad("a triangle points past the vertices"));
                    }
                    mesh.triangles.push(t);
                }
                "metadata" => in_metadata_name = false,
                "object" => {
                    count += 1;
                    if !mesh.triangles.is_empty() {
                        let n = name.take().unwrap_or_else(|| {
                            if count == 1 {
                                fallback_name.to_owned()
                            } else {
                                format!("{fallback_name} {count}")
                            }
                        });
                        objects.push(LoadedObject {
                            name: n,
                            mesh: std::mem::take(&mut mesh),
                            extras: Default::default(),
                        });
                    }
                }
                "x" | "y" | "z" | "v1" | "v2" | "v3" => field = None,
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
    }
    Ok(objects)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TETRA: &str = r#"<?xml version="1.0"?>
<amf unit="inch">
  <object id="0">
    <metadata type="name">Pirâmide</metadata>
    <mesh>
      <vertices>
        <vertex><coordinates><x>0</x><y>0</y><z>0</z></coordinates></vertex>
        <vertex><coordinates><x>1</x><y>0</y><z>0</z></coordinates></vertex>
        <vertex><coordinates><x>0</x><y>1</y><z>0</z></coordinates></vertex>
        <vertex><coordinates><x>0</x><y>0</y><z>1</z></coordinates></vertex>
      </vertices>
      <volume>
        <triangle><v1>0</v1><v2>2</v2><v3>1</v3></triangle>
        <triangle><v1>0</v1><v2>1</v2><v3>3</v3></triangle>
        <triangle><v1>1</v1><v2>2</v2><v3>3</v3></triangle>
        <triangle><v1>0</v1><v2>3</v2><v3>2</v3></triangle>
      </volume>
    </mesh>
  </object>
  <object id="1"><mesh><vertices>
    <vertex><coordinates><x>0</x><y>0</y><z>0</z></coordinates></vertex>
    <vertex><coordinates><x>1</x><y>0</y><z>0</z></coordinates></vertex>
    <vertex><coordinates><x>0</x><y>1</y><z>0</z></coordinates></vertex>
  </vertices><volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object>
</amf>"#;

    #[test]
    fn reads_objects_names_and_units() {
        let objs = parse(TETRA.as_bytes(), "arquivo").unwrap();
        assert_eq!(objs.len(), 2);
        assert_eq!(objs[0].name, "Pirâmide");
        assert_eq!(objs[1].name, "arquivo 2");
        assert_eq!(objs[0].mesh.triangles.len(), 4);
        assert!(
            (objs[0].mesh.vertices[1].x - 25.4).abs() < 1e-4,
            "inches to mm"
        );
        assert!(objs[0].mesh.report().is_watertight);
    }

    #[test]
    fn refuses_numbers_that_do_not_fit() {
        for (from, to) in [
            ("<x>1</x>", "<x>NaN</x>"),
            ("<x>1</x>", "<x>3e38</x>"),
            ("<v1>1</v1>", "<v1>4294967295</v1>"),
        ] {
            assert!(parse(TETRA.replace(from, to).as_bytes(), "x").is_err());
        }
    }

    #[test]
    fn reads_a_zipped_file() {
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut buf);
            zip.start_file("peca.amf", zip::write::SimpleFileOptions::default())
                .unwrap();
            std::io::Write::write_all(&mut zip, TETRA.as_bytes()).unwrap();
            zip.finish().unwrap();
        }
        assert_eq!(parse(buf.get_ref(), "x").unwrap().len(), 2);
    }

    #[test]
    fn rejects_bad_indices() {
        let bad = TETRA.replace("<v3>1</v3>", "<v3>9</v3>");
        assert!(parse(bad.as_bytes(), "x").is_err());
    }
}
