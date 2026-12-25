//! A folder with a small plugin that already works, for someone to change
//! into their own idea.

use crate::manifest::is_id;
use crate::package::Package;
use crate::{PluginError, Result};
use serde::Deserialize;
use std::path::{Path, PathBuf};

/// What the starter shows how to do.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    PrintMode,
    Command,
    Panel,
    Importer,
    Hook,
}

/// `(plugin.json, main.js)`
macro_rules! files {
    ($folder:literal) => {
        (
            include_str!(concat!(
                "../../../resources/plugin-starters/",
                $folder,
                "/plugin.json"
            )),
            include_str!(concat!(
                "../../../resources/plugin-starters/",
                $folder,
                "/main.js"
            )),
        )
    };
}

impl Kind {
    fn files(self) -> (&'static str, &'static str) {
        match self {
            Self::PrintMode => files!("print-mode"),
            Self::Command => files!("command"),
            Self::Panel => files!("panel"),
            Self::Importer => files!("importer"),
            Self::Hook => files!("hook"),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct Starter {
    pub kind: Kind,
    pub name: String,
    /// What it should do, in the person's words. It becomes the description.
    pub idea: String,
    pub author: String,
}

/// "Régua de Filamento 2" as `regua-de-filamento-2`.
fn id_of(name: &str) -> Option<String> {
    let mut id = String::new();
    for c in name.to_lowercase().chars() {
        let c = match c {
            'á' | 'à' | 'â' | 'ã' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            'ñ' => 'n',
            c => c,
        };
        if c.is_ascii_alphanumeric() {
            id.push(c);
        } else if !id.is_empty() && !id.ends_with('-') {
            id.push('-');
        }
    }
    id.truncate(50);
    let id = id.trim_end_matches('-').to_owned();
    is_id(&id).then_some(id)
}

/// Text inside the quotes of a JSON string, on one line.
fn quoted(text: &str) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let json = serde_json::Value::String(line).to_string();
    json[1..json.len() - 1].to_owned()
}

/// Writes the plugin in a new folder inside `parent` and gives its path.
/// Never touches a folder that is already there.
pub fn create(parent: &Path, s: &Starter) -> Result<PathBuf> {
    let id = id_of(&s.name).ok_or_else(|| PluginError::new("pluginName", &s.name))?;
    let (manifest, code) = s.kind.files();
    let fields = [
        ("{{id}}", id.clone()),
        ("{{name}}", quoted(&s.name)),
        ("{{description}}", quoted(&s.idea)),
        ("{{author}}", quoted(&s.author)),
    ];
    // Pieces between marks, so that a mark typed by the person stays text.
    let mut filled = String::new();
    let mut rest = manifest;
    while let Some(at) = rest.find("{{") {
        filled.push_str(&rest[..at]);
        rest = &rest[at..];
        let Some((mark, value)) = fields.iter().find(|(m, _)| rest.starts_with(m)) else {
            break;
        };
        filled.push_str(value);
        rest = &rest[mark.len()..];
    }
    filled.push_str(rest);

    write(
        parent,
        &id,
        &[
            ("plugin.json", filled.as_bytes()),
            ("main.js", code.as_bytes()),
        ],
    )
}

/// Files of a package someone may want when starting from it.
const MAX_COPIED: usize = 50;

/// Copies a plugin into a new folder inside `parent`, for someone to change
/// into their own. `manifest` is the text of its `plugin.json`, already with
/// their name for it; `{{id}}` in it becomes the id that goes with `name`.
pub fn copy(package: &Package, parent: &Path, name: &str, manifest: &str) -> Result<PathBuf> {
    let id = id_of(name).ok_or_else(|| PluginError::new("pluginName", name))?;
    let manifest = manifest.replace("{{id}}", &id);
    let disk = |e: std::io::Error| PluginError::new("pluginDisk", e);
    let mut files = Vec::new();
    for entry in std::fs::read_dir(&package.root).map_err(disk)? {
        let entry = entry.map_err(disk)?;
        let file = entry.file_name().to_string_lossy().into_owned();
        if file == "plugin.json" || file.starts_with('.') || !entry.path().is_file() {
            continue;
        }
        let data = package.file(&file)?;
        files.push((file, data));
        if files.len() > MAX_COPIED {
            return Err(PluginError::new("pluginPackage", "too many files"));
        }
    }
    let mut all: Vec<(&str, &[u8])> = vec![("plugin.json", manifest.as_bytes())];
    all.extend(files.iter().map(|(n, d)| (n.as_str(), d.as_slice())));
    write(parent, &id, &all)
}

/// Writes the files in a new folder called `id`, checks them like any other
/// plugin and leaves nothing behind when they do not pass.
fn write(parent: &Path, id: &str, files: &[(&str, &[u8])]) -> Result<PathBuf> {
    let disk = |e: std::io::Error| PluginError::new("pluginDisk", e);
    let folder = parent.join(id);
    std::fs::create_dir(&folder).map_err(|e| match e.kind() {
        std::io::ErrorKind::AlreadyExists => PluginError::new("pluginFolderTaken", id),
        _ => disk(e),
    })?;
    let written = files
        .iter()
        .try_for_each(|(name, data)| std::fs::write(folder.join(name), data))
        .map_err(disk)
        .and_then(|()| Package::load(&folder))
        .and_then(|p| match p.manifest.id == id {
            true => Ok(()),
            false => Err(PluginError::new("pluginPackage", "the id was not changed")),
        });
    if let Err(e) = written {
        // Only what was just written here.
        for (name, _) in files {
            let _ = std::fs::remove_file(folder.join(name));
        }
        let _ = std::fs::remove_dir(&folder);
        return Err(e);
    }
    Ok(folder)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn starter(kind: Kind, name: &str, idea: &str) -> Starter {
        Starter {
            kind,
            name: name.into(),
            idea: idea.into(),
            author: "Ana".into(),
        }
    }

    #[test]
    fn every_starter_is_a_plugin_the_app_accepts() {
        let dir = tempfile::tempdir().unwrap();
        for (i, kind) in [
            Kind::PrintMode,
            Kind::Command,
            Kind::Panel,
            Kind::Importer,
            Kind::Hook,
        ]
        .into_iter()
        .enumerate()
        {
            let s = starter(
                kind,
                &format!("Régua nº {i}"),
                "Mede \"tudo\"\ncom {{name}} \\ {{id}}.",
            );
            let folder = create(dir.path(), &s).unwrap();
            assert!(folder.ends_with(format!("regua-n-{i}")));
            let m = Package::load(&folder).unwrap().manifest;
            assert_eq!(m.name, s.name);
            assert_eq!(m.description, "Mede \"tudo\" com {{name}} \\ {{id}}.");
            assert_eq!(m.author.name, "Ana");
        }
    }

    #[test]
    fn a_folder_already_there_is_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let s = starter(Kind::Panel, "Meu painel", "Mostra o preço da peça.");
        let folder = create(dir.path(), &s).unwrap();
        std::fs::write(folder.join("main.js"), "// mine").unwrap();
        assert_eq!(
            create(dir.path(), &s).unwrap_err().code,
            "pluginFolderTaken"
        );
        let kept = std::fs::read_to_string(folder.join("main.js")).unwrap();
        assert_eq!(kept, "// mine");
    }

    #[test]
    fn what_the_app_would_refuse_leaves_nothing_behind() {
        let dir = tempfile::tempdir().unwrap();
        let long = "x".repeat(5000);
        assert!(create(dir.path(), &starter(Kind::Hook, "Longo", &long)).is_err());
        assert_eq!(
            create(dir.path(), &starter(Kind::Hook, "日本", "ok ok ok"))
                .unwrap_err()
                .code,
            "pluginName"
        );
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn a_copy_is_someone_elses_plugin_with_the_same_files() {
        let dir = tempfile::tempdir().unwrap();
        let root =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/plugins/examples/box-with-lid");
        let original = Package::load(&root).unwrap();
        let text = std::fs::read_to_string(root.join("plugin.json")).unwrap();
        let own = text.replace("box-with-lid", "{{id}}");
        let folder = copy(&original, dir.path(), "Porta-joias da Ana", &own).unwrap();
        assert!(folder.ends_with("porta-joias-da-ana"));
        let mine = Package::load(&folder).unwrap();
        assert_eq!(mine.manifest.id, "porta-joias-da-ana");
        assert_eq!(mine.code().unwrap(), original.code().unwrap());
        assert_eq!(
            mine.file("words.json").unwrap(),
            original.file("words.json").unwrap()
        );
        // The id of the original would clash with it, so it is refused.
        let kept = copy(&original, dir.path(), "Outra", &text).unwrap_err();
        assert_eq!(kept.code, "pluginPackage");
        assert!(!dir.path().join("outra").exists());
    }
}
