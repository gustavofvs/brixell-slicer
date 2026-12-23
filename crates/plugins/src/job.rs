//! What a printer is told about the file it gets.

use crate::{PluginError, Result};
use md5::{Digest, Md5};
use std::path::Path;

fn failed(e: impl std::fmt::Display) -> PluginError {
    PluginError::new("pluginUpload", e)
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

    #[test]
    fn marks_a_file_with_its_md5() {
        let g = tempfile::NamedTempFile::new().unwrap();
        std::fs::write(g.path(), "abc").unwrap();
        assert_eq!(md5(g.path()).unwrap(), "900150983cd24fb0d6963f7d28e17f72");
    }

    #[test]
    fn names_have_no_surprises() {
        assert_eq!(file_name("Peça de João/..", "gcode"), "Pe_a_de_Jo_o.gcode");
        assert_eq!(file_name("☂", "gcode.3mf"), "print.gcode.3mf");
    }
}
