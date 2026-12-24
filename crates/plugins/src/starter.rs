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

    let disk = |e: std::io::Error| PluginError::new("pluginDisk", e);
    let folder = parent.join(&id);
    std::fs::create_dir(&folder).map_err(|e| match e.kind() {
        std::io::ErrorKind::AlreadyExists => PluginError::new("pluginFolderTaken", &id),
        _ => disk(e),
    })?;
    let written = std::fs::write(folder.join("plugin.json"), filled)
        .and_then(|()| std::fs::write(folder.join("main.js"), code))
        .map_err(disk)
        // Read back with the same checks as any other plugin.
        .and_then(|()| Package::load(&folder).map(drop));
    if let Err(e) = written {
        // Only what was just written here.
        let _ = std::fs::remove_file(folder.join("plugin.json"));
        let _ = std::fs::remove_file(folder.join("main.js"));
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
}
