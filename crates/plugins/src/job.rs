//! The file a printer gets: plain G-code, or Bambu Lab's zipped one.

use crate::{PluginError, Result};
use md5::{Digest, Md5};
use std::io::Write;
use std::path::Path;

fn failed(e: impl std::fmt::Display) -> PluginError {
    PluginError::new("pluginUpload", e)
}

const TYPES: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
 <Default Extension="gcode" ContentType="text/x.gcode"/>
</Types>
"#;
const RELS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
"#;
const MODEL: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
 <resources/>
 <build/>
</model>
"#;
const SETTINGS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<config>
  <plate>
    <metadata key="plater_id" value="1"/>
    <metadata key="gcode_file" value="Metadata/plate_1.gcode"/>
  </plate>
</config>
"#;

/// Zips G-code as a sliced 3MF, with its MD5 beside it as printers check.
pub fn gcode_3mf(gcode: &Path, dest: &Path) -> Result<()> {
    let data = std::fs::read(gcode).map_err(failed)?;
    let mark: String = crate::hex(&Md5::digest(&data)).to_uppercase();
    let file = std::fs::File::create(dest).map_err(failed)?;
    let mut zip = zip::ZipWriter::new(std::io::BufWriter::new(file));
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .large_file(false);
    for (name, content) in [
        ("[Content_Types].xml", TYPES.as_bytes()),
        ("_rels/.rels", RELS.as_bytes()),
        ("3D/3dmodel.model", MODEL.as_bytes()),
        ("Metadata/model_settings.config", SETTINGS.as_bytes()),
        ("Metadata/plate_1.gcode", &data),
        ("Metadata/plate_1.gcode.md5", mark.as_bytes()),
    ] {
        zip.start_file(name, options).map_err(failed)?;
        zip.write_all(content).map_err(failed)?;
    }
    zip.finish().map_err(failed)?.flush().map_err(failed)
}

/// MD5 of a file, in lowercase, as printers ask for it with an order.
pub fn md5(path: &Path) -> Result<String> {
    Ok(crate::hex(&Md5::digest(
        std::fs::read(path).map_err(failed)?,
    )))
}

/// A name every printer takes: plain letters, digits, `-` and `_`.
pub fn file_name(name: &str, extension: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .take(60)
        .collect();
    let clean = clean.trim_matches('_');
    let clean = if clean.is_empty() { "print" } else { clean };
    format!("{clean}.{extension}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn packs_the_gcode_with_its_md5() {
        let dir = tempfile::tempdir().unwrap();
        let (g, z) = (dir.path().join("a.gcode"), dir.path().join("a.3mf"));
        std::fs::write(&g, "abc").unwrap();
        gcode_3mf(&g, &z).unwrap();
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&z).unwrap()).unwrap();
        let mut read = |name: &str| {
            let mut s = String::new();
            zip.by_name(name).unwrap().read_to_string(&mut s).unwrap();
            s
        };
        assert_eq!(read("Metadata/plate_1.gcode"), "abc");
        assert_eq!(
            read("Metadata/plate_1.gcode.md5"),
            "900150983CD24FB0D6963F7D28E17F72"
        );
        assert_eq!(md5(&g).unwrap(), "900150983cd24fb0d6963f7d28e17f72");
    }

    #[test]
    fn names_have_no_surprises() {
        assert_eq!(file_name("Peça de João/..", "gcode"), "Pe_a_de_Jo_o.gcode");
        assert_eq!(file_name("☂", "gcode.3mf"), "print.gcode.3mf");
    }
}
