//! A plugin as files: a folder, or the same folder zipped.

use crate::manifest::{Manifest, is_inner_path};
use crate::{PluginError, Result};
use std::io::Read;
use std::path::{Path, PathBuf};

/// What a package may weigh once open.
pub const MAX_BYTES: u64 = 20 * 1024 * 1024;
const MAX_FILES: usize = 400;
const MAX_CODE: u64 = 4 * 1024 * 1024;
pub const EXTENSION: &str = "brixell-plugin";

/// A checked plugin on disk.
#[derive(Debug, Clone, PartialEq)]
pub struct Package {
    pub manifest: Manifest,
    pub root: PathBuf,
}

fn broken(e: impl std::fmt::Display) -> PluginError {
    PluginError::new("pluginPackage", e)
}

impl Package {
    /// Reads the manifest of a folder and checks its files are there.
    pub fn load(root: &Path) -> Result<Self> {
        let path = root.join("plugin.json");
        let size = std::fs::metadata(&path)
            .map_err(|_| broken("there is no plugin.json"))?
            .len();
        if size > 256 * 1024 {
            return Err(broken("plugin.json is too big"));
        }
        let manifest = Manifest::read(&std::fs::read(&path).map_err(broken)?)?;
        let package = Self {
            manifest,
            root: root.to_owned(),
        };
        package.code()?;
        if let Some(icon) = &package.manifest.icon {
            package.file(icon)?;
        }
        Ok(package)
    }

    /// The plugin's code.
    pub fn code(&self) -> Result<String> {
        let path = self.inner(&self.manifest.main)?;
        if std::fs::metadata(&path).map_err(broken)?.len() > MAX_CODE {
            return Err(broken("the code is bigger than 4 MB"));
        }
        std::fs::read_to_string(path).map_err(broken)
    }

    /// Any file of the package.
    pub fn file(&self, name: &str) -> Result<Vec<u8>> {
        let path = self.inner(name)?;
        if std::fs::metadata(&path).map_err(broken)?.len() > MAX_BYTES {
            return Err(broken(format!("{name} is too big")));
        }
        std::fs::read(path).map_err(broken)
    }

    /// Where a file of the package is, never outside it (a folder being
    /// developed may hold links).
    fn inner(&self, name: &str) -> Result<PathBuf> {
        let missing = || broken(format!("{name} is not in the package"));
        if !is_inner_path(name) {
            return Err(missing());
        }
        let root = self.root.canonicalize().map_err(broken)?;
        let path = root.join(name).canonicalize().map_err(|_| missing())?;
        (path.starts_with(&root) && path.is_file())
            .then_some(path)
            .ok_or_else(missing)
    }

    /// A mark that changes with the code, for remembering what was sliced.
    pub fn fingerprint(&self) -> Result<String> {
        Ok(crate::hex(&<sha2::Sha256 as sha2::Digest>::digest(
            self.code()?,
        )))
    }
}

/// Opens a zip in `dest` (an empty folder). The plugin may sit at the top,
/// or inside `sub` of the zip's only folder, as GitHub packs it.
pub fn unpack(bytes: Vec<u8>, sub: Option<&str>, dest: &Path) -> Result<Package> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(broken)?;
    let names: Vec<String> = zip
        .file_names()
        .map(|n| n.map(std::borrow::Cow::into_owned))
        .collect::<std::result::Result<_, _>>()
        .map_err(broken)?;
    let top = if names.iter().any(|n| n == "plugin.json") {
        String::new()
    } else {
        let first = names
            .first()
            .and_then(|n| n.split_once('/'))
            .map(|(f, _)| format!("{f}/"))
            .filter(|f| names.iter().all(|n| n.starts_with(f)))
            .ok_or_else(|| broken("there is no plugin.json"))?;
        match sub.map(|s| s.trim_matches('/')).filter(|s| !s.is_empty()) {
            Some(s) if is_inner_path(s) => format!("{first}{s}/"),
            Some(_) => return Err(broken("the folder's name has characters it cannot")),
            None => first,
        }
    };
    let (mut total, mut count) = (0u64, 0usize);
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(broken)?;
        let name = entry.name().map_err(broken)?.into_owned();
        let Some(name) = name.strip_prefix(&top).map(str::to_owned) else {
            continue;
        };
        // Folders come with their files; dot files are the author's tools.
        if entry.is_dir() || name.split('/').any(|p| p.starts_with('.')) {
            continue;
        }
        if entry.is_symlink() || !is_inner_path(&name) {
            return Err(broken(format!("{name} cannot be in a package")));
        }
        count += 1;
        if count > MAX_FILES {
            return Err(broken("too many files"));
        }
        // Counted while reading: the size written in a zip can lie.
        let mut data = Vec::new();
        entry
            .by_ref()
            .take(MAX_BYTES - total + 1)
            .read_to_end(&mut data)
            .map_err(broken)?;
        total += data.len() as u64;
        if total > MAX_BYTES {
            return Err(broken("the package is bigger than 20 MB"));
        }
        let path = dest.join(&name);
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(broken)?;
        }
        std::fs::write(path, data).map_err(broken)?;
    }
    Package::load(dest)
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::io::Write;

    pub const MANIFEST: &str = r#"{"manifestVersion":1,"id":"hello","name":"Hello","version":"1.0.0",
        "description":"Says hello to you.","author":{"name":"Ana"},"license":"MIT"}"#;

    pub fn zipped(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for (name, data) in files {
            zip.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    #[test]
    fn opens_a_zip_from_the_top_or_from_a_folder() {
        let m = MANIFEST.as_bytes();
        for (files, sub) in [
            (vec![("plugin.json", m), ("main.js", &b"1"[..])], None),
            (
                vec![
                    ("repo-abc/plugin.json", m),
                    ("repo-abc/main.js", b"1"),
                    ("repo-abc/.github/x.yml", b"-"),
                ],
                None,
            ),
            (
                vec![
                    ("repo-abc/README.md", &b"x"[..]),
                    ("repo-abc/tools/a/plugin.json", m),
                    ("repo-abc/tools/a/main.js", b"1"),
                ],
                Some("tools/a"),
            ),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let p = unpack(zipped(&files), sub, dir.path()).unwrap();
            assert_eq!(p.manifest.id, "hello");
            assert_eq!(p.code().unwrap(), "1");
            assert!(!dir.path().join(".github").exists());
        }
    }

    #[test]
    fn nothing_leaves_the_folder() {
        let m = MANIFEST.as_bytes();
        for bad in [
            "../out.js",
            "a/../../out.js",
            "/abs.js",
            "a\\b.js",
            "x y.js",
        ] {
            let dir = tempfile::tempdir().unwrap();
            let inside = dir.path().join("in");
            std::fs::create_dir(&inside).unwrap();
            let zip = zipped(&[("plugin.json", m), ("main.js", b"1"), (bad, b"evil")]);
            // `..` counts as a dot name: skipped, never written.
            let _ = unpack(zip, None, &inside);
            assert!(!dir.path().join("out.js").exists(), "{bad}");
            assert!(std::fs::read_dir(dir.path()).unwrap().count() == 1, "{bad}");
        }
        let dir = tempfile::tempdir().unwrap();
        let p = unpack(
            zipped(&[("plugin.json", m), ("main.js", b"1")]),
            None,
            dir.path(),
        )
        .unwrap();
        for bad in ["../x", "/etc/passwd", ".git/config", "nope.txt"] {
            assert_eq!(p.file(bad).unwrap_err().code, "pluginPackage", "{bad}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_a_folder_does_not_read_outside_it() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("secret.txt"), "s").unwrap();
        let root = dir.path().join("p");
        std::fs::create_dir(&root).unwrap();
        std::fs::write(root.join("plugin.json"), MANIFEST).unwrap();
        std::fs::write(root.join("main.js"), "1").unwrap();
        std::os::unix::fs::symlink(dir.path().join("secret.txt"), root.join("data.txt")).unwrap();
        assert!(Package::load(&root).unwrap().file("data.txt").is_err());
    }

    #[test]
    fn a_zip_that_grows_too_much_is_refused() {
        let big = vec![0u8; usize::try_from(MAX_BYTES).unwrap() + 1];
        let dir = tempfile::tempdir().unwrap();
        let zip = zipped(&[
            ("plugin.json", MANIFEST.as_bytes()),
            ("main.js", b"1"),
            ("big.bin", &big),
        ]);
        let err = unpack(zip, None, dir.path()).unwrap_err();
        assert!(err.detail.contains("20 MB"), "{err}");
    }
}
