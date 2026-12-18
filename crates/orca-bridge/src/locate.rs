//! Finds an installed OrcaSlicer or Anycubic Slicer Next on macOS and Windows.

use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Flavor {
    OrcaSlicer,
    AnycubicSlicerNext,
}

impl Flavor {
    pub fn id(self) -> &'static str {
        match self {
            Self::OrcaSlicer => "orca",
            Self::AnycubicSlicerNext => "anycubic-slicer-next",
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Self::OrcaSlicer => "OrcaSlicer",
            Self::AnycubicSlicerNext => "Anycubic Slicer Next",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Installation {
    pub flavor: Flavor,
    pub exe: PathBuf,
    pub version: Option<String>,
}

/// Where each program installs itself, per system.
fn candidates() -> Vec<(Flavor, PathBuf)> {
    let mut out = Vec::new();
    if cfg!(target_os = "macos") {
        let mut roots = vec![PathBuf::from("/Applications")];
        if let Some(home) = std::env::var_os("HOME") {
            roots.push(Path::new(&home).join("Applications"));
        }
        for root in roots {
            out.push((
                Flavor::OrcaSlicer,
                root.join("OrcaSlicer.app/Contents/MacOS/OrcaSlicer"),
            ));
            out.push((
                Flavor::AnycubicSlicerNext,
                root.join("AnycubicSlicerNext.app/Contents/MacOS/AnycubicSlicerNext"),
            ));
        }
    } else if cfg!(windows) {
        for var in ["ProgramFiles", "LOCALAPPDATA"] {
            if let Some(base) = std::env::var_os(var) {
                let base = PathBuf::from(base);
                let base = if var == "LOCALAPPDATA" {
                    base.join("Programs")
                } else {
                    base
                };
                out.push((
                    Flavor::OrcaSlicer,
                    base.join("OrcaSlicer").join("orca-slicer.exe"),
                ));
                out.push((
                    Flavor::AnycubicSlicerNext,
                    base.join("AnycubicSlicerNext")
                        .join("AnycubicSlicerNext.exe"),
                ));
            }
        }
    } else {
        for dir in ["/usr/bin", "/usr/local/bin", "/opt/OrcaSlicer"] {
            out.push((Flavor::OrcaSlicer, Path::new(dir).join("orca-slicer")));
        }
    }
    out
}

/// Every installation found, OrcaSlicer first. `custom` is a path the user
/// picked in Settings; it comes first when it exists.
pub fn find_installations(custom: Option<&Path>) -> Vec<Installation> {
    let mut found = Vec::new();
    if let Some(path) = custom.filter(|p| p.is_file()) {
        let name = path.to_string_lossy().to_ascii_lowercase();
        let flavor = if name.contains("anycubic") {
            Flavor::AnycubicSlicerNext
        } else {
            Flavor::OrcaSlicer
        };
        found.push(Installation {
            flavor,
            exe: path.to_owned(),
            version: version_of(path),
        });
    }
    for (flavor, exe) in candidates() {
        if exe.is_file() && !found.iter().any(|i: &Installation| i.exe == exe) {
            let version = version_of(&exe);
            found.push(Installation {
                flavor,
                exe,
                version,
            });
        }
    }
    found
}

/// On macOS, reads CFBundleShortVersionString from the app's Info.plist.
fn version_of(exe: &Path) -> Option<String> {
    let plist = exe.parent()?.parent()?.join("Info.plist");
    let text = std::fs::read_to_string(plist).ok()?;
    plist_string(&text, "CFBundleShortVersionString")
}

fn plist_string(text: &str, key: &str) -> Option<String> {
    let after = &text[text.find(&format!("<key>{key}</key>"))?..];
    let start = after.find("<string>")? + "<string>".len();
    let end = after[start..].find("</string>")?;
    Some(after[start..start + end].trim().to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_version_from_plist() {
        let plist = "<dict>\n<key>CFBundleName</key><string>X</string>\n<key>CFBundleShortVersionString</key>\n\t<string>2.0.0.7</string>\n</dict>";
        assert_eq!(
            plist_string(plist, "CFBundleShortVersionString").as_deref(),
            Some("2.0.0.7")
        );
        assert_eq!(plist_string(plist, "Missing"), None);
    }

    #[test]
    fn custom_path_comes_first_and_guesses_flavor() {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("AnycubicSlicerNext");
        std::fs::write(&exe, b"").unwrap();
        let found = find_installations(Some(&exe));
        assert_eq!(found[0].exe, exe);
        assert_eq!(found[0].flavor, Flavor::AnycubicSlicerNext);
    }

    #[test]
    fn ignores_custom_path_that_does_not_exist() {
        let found = find_installations(Some(Path::new("/nope/orca")));
        assert!(found.iter().all(|i| i.exe != Path::new("/nope/orca")));
    }
}
