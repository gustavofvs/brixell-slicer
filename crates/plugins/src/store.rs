//! Which plugins are installed, what the person allowed and how they set
//! each one up. Files live in `plugins/<id>/`; the rest in `plugins.json`.

use crate::manifest::{Manifest, SettingKind, version};
use crate::package::Package;
use crate::{PluginError, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

/// Where a plugin came from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Source {
    /// Comes with the app.
    Official,
    /// A `.brixell-plugin` file.
    File,
    /// A folder the author is working on, read where it is.
    Folder { path: PathBuf },
    /// One commit of a GitHub repository.
    #[serde(rename_all = "camelCase")]
    Github {
        repository: String,
        path: Option<String>,
        commit: String,
    },
}

/// What is remembered about one plugin.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Entry {
    enabled: bool,
    granted: BTreeSet<String>,
    /// Print modes turned on.
    modes: BTreeSet<String>,
    settings: Map<String, Value>,
    source: Option<Source>,
    /// Why the app turned it off by itself.
    problem: Option<String>,
    /// Names of the secrets any version of it had, to forget them all when it
    /// goes, even if by then it can't be read.
    secrets: BTreeSet<String>,
    /// Certificates of its devices, by address.
    certificates: BTreeMap<String, String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Saved {
    plugins: BTreeMap<String, Entry>,
}

/// A plugin as the interface shows it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub manifest: Manifest,
    pub official: bool,
    /// One of ours that is there to learn from; off until someone wants it.
    pub example: bool,
    pub enabled: bool,
    pub source: Source,
    /// Everything it asks for.
    pub grants: BTreeSet<String>,
    /// What it asks for that was not accepted yet; it stays off until then.
    pub missing: BTreeSet<String>,
    pub modes: BTreeSet<String>,
    pub settings: Map<String, Value>,
    pub problem: Option<String>,
    /// Works with this version of the app.
    pub compatible: bool,
}

/// A plugin that could not be read, still listed so it can be removed.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Broken {
    pub id: String,
    pub code: &'static str,
    pub detail: String,
}

pub struct Store {
    dir: PathBuf,
    official: BTreeMap<String, Package>,
    /// Which of the official ones are examples.
    examples: BTreeSet<String>,
    installed: BTreeMap<String, Package>,
    broken: Vec<Broken>,
    saved: Saved,
    app_version: String,
}

fn disk(e: impl std::fmt::Display) -> PluginError {
    PluginError::new("pluginDisk", e)
}

/// Most a plugin may keep in its own storage.
const MAX_STORAGE: usize = 1024 * 1024;

impl Store {
    /// Reads what is installed in `dir`, and the official ones in `bundled`,
    /// with the examples in a folder of their own there.
    pub fn open(dir: PathBuf, bundled: &Path, app_version: &str) -> Self {
        let saved = std::fs::read(dir.join("plugins.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        let mut store = Self {
            dir,
            official: BTreeMap::new(),
            examples: BTreeSet::new(),
            installed: BTreeMap::new(),
            broken: Vec::new(),
            saved,
            app_version: app_version.to_owned(),
        };
        for entry in std::fs::read_dir(bundled).into_iter().flatten().flatten() {
            if let Ok(p) = Package::load(&entry.path()) {
                store.official.insert(p.manifest.id.clone(), p);
            }
        }
        let examples = bundled.join("examples");
        for entry in std::fs::read_dir(examples).into_iter().flatten().flatten() {
            if let Ok(p) = Package::load(&entry.path()) {
                store.examples.insert(p.manifest.id.clone());
                store.official.insert(p.manifest.id.clone(), p);
            }
        }
        store.reload();
        store
    }

    /// Reads the installed plugins again (a folder may have changed).
    pub fn reload(&mut self) {
        self.installed.clear();
        self.broken.clear();
        let mut learned = false;
        for (id, entry) in &mut self.saved.plugins {
            // Installed from the site's examples before they came with the app.
            if self.official.contains_key(id) {
                continue;
            }
            let root = match &entry.source {
                Some(Source::Folder { path }) => path.clone(),
                Some(Source::File | Source::Github { .. }) => self.dir.join("plugins").join(id),
                _ => continue,
            };
            let loaded = Package::load(&root);
            let keys = match &loaded {
                Ok(p) => p.manifest.secret_keys(),
                Err(_) => secrets_in(&root),
            };
            for key in keys {
                learned |= entry.secrets.insert(key);
            }
            match loaded {
                Ok(p) if p.manifest.id == *id => {
                    self.installed.insert(id.clone(), p);
                }
                Ok(p) => self.broken.push(Broken {
                    id: id.clone(),
                    code: "pluginPackage",
                    detail: format!("its id is now {}", p.manifest.id),
                }),
                Err(e) => self.broken.push(Broken {
                    id: id.clone(),
                    code: e.code,
                    detail: e.detail,
                }),
            }
        }
        if learned {
            // Not saved now is fine: it is learned again at the next start.
            let _ = self.save();
        }
    }

    /// Every secret a plugin may have saved.
    pub fn secret_keys(&self, id: &str) -> BTreeSet<String> {
        let mut keys = self
            .saved
            .plugins
            .get(id)
            .map(|e| e.secrets.clone())
            .unwrap_or_default();
        if let Ok(p) = self.package(id) {
            keys.extend(p.manifest.secret_keys());
        }
        keys
    }

    pub fn list(&self) -> (Vec<Installed>, Vec<Broken>) {
        let all = self.official.keys().chain(self.installed.keys());
        (
            all.filter_map(|id| self.get(id).ok()).collect(),
            self.broken.clone(),
        )
    }

    pub fn package(&self, id: &str) -> Result<&Package> {
        self.official
            .get(id)
            .or_else(|| self.installed.get(id))
            .ok_or_else(|| PluginError::new("pluginMissing", id))
    }

    pub fn get(&self, id: &str) -> Result<Installed> {
        let package = self.package(id)?;
        let official = self.official.contains_key(id);
        let blank = Entry::default();
        let entry = self.saved.plugins.get(id);
        let known = entry.unwrap_or(&blank);
        let grants = package.manifest.grants();
        // What ships with the app is part of the app.
        let missing: BTreeSet<String> = if official {
            BTreeSet::new()
        } else {
            grants.difference(&known.granted).cloned().collect()
        };
        let compatible = package.manifest.works_with(&self.app_version);
        let example = self.examples.contains(id);
        let wanted = entry.map_or(official && !example, |e| e.enabled);
        let modes = known
            .modes
            .iter()
            .filter(|m| {
                let modes = &package.manifest.contributes.print_modes;
                modes.iter().any(|p| p.id == **m)
            })
            .cloned()
            .collect();
        Ok(Installed {
            official,
            example,
            enabled: wanted && missing.is_empty() && compatible,
            source: if official {
                Source::Official
            } else {
                known.source.clone().unwrap_or(Source::File)
            },
            grants,
            missing,
            modes,
            settings: package.manifest.values(&known.settings),
            problem: known.problem.clone(),
            compatible,
            manifest: package.manifest.clone(),
        })
    }

    /// The plugin, when it is on and everything it asks for was accepted.
    pub fn active(&self, id: &str) -> Result<(Installed, &Package)> {
        let i = self.get(id)?;
        if !i.enabled {
            return Err(PluginError::new("pluginOff", id));
        }
        Ok((i, self.package(id)?))
    }

    /// The active plugin, when the person accepted `grant`.
    pub fn allowed(&self, id: &str, grant: &str) -> Result<(Installed, &Package)> {
        let found = self.active(id)?;
        if !found.0.grants.contains(grant) {
            return Err(PluginError::new(
                "pluginDenied",
                format!("{id} did not ask for \"{grant}\""),
            ));
        }
        Ok(found)
    }

    /// A folder for a package being unpacked, on the same disk as the rest.
    pub fn staging(&self) -> Result<PathBuf> {
        let dir = self.dir.join("staging");
        if dir.exists() {
            std::fs::remove_dir_all(&dir).map_err(disk)?;
        }
        std::fs::create_dir_all(&dir).map_err(disk)?;
        Ok(dir)
    }

    /// Whether the package may be installed over what is here.
    pub fn check_new(&self, manifest: &Manifest) -> Result<()> {
        if self.official.contains_key(&manifest.id) {
            return Err(PluginError::new("pluginTaken", &manifest.id));
        }
        if !manifest.works_with(&self.app_version) {
            return Err(PluginError::new(
                "pluginNewer",
                manifest.min_app_version.clone().unwrap_or_default(),
            ));
        }
        Ok(())
    }

    /// Installs a package the person looked at and accepted, over an older
    /// one with the same id. Its settings stay.
    pub fn install(
        &mut self,
        package: &Package,
        source: Source,
        accepted: BTreeSet<String>,
    ) -> Result<Installed> {
        let id = package.manifest.id.clone();
        self.check_new(&package.manifest)?;
        if !matches!(source, Source::Folder { .. }) {
            let home = self.dir.join("plugins").join(&id);
            if home.exists() {
                std::fs::remove_dir_all(&home).map_err(disk)?;
            }
            std::fs::create_dir_all(self.dir.join("plugins")).map_err(disk)?;
            std::fs::rename(&package.root, &home).map_err(disk)?;
        }
        let entry = self.saved.plugins.entry(id.clone()).or_default();
        entry.enabled = true;
        entry.granted = accepted;
        entry.source = Some(source);
        entry.problem = None;
        self.save()?;
        self.reload();
        self.get(&id)
    }

    pub fn remove(&mut self, id: &str) -> Result<()> {
        if self.official.contains_key(id) {
            return Err(PluginError::new("pluginOfficial", id));
        }
        let Some(entry) = self.saved.plugins.remove(id) else {
            return Err(PluginError::new("pluginMissing", id));
        };
        self.save()?;
        // An author's own folder stays where it is.
        if !matches!(entry.source, Some(Source::Folder { .. })) {
            let home = self.dir.join("plugins").join(id);
            if home.exists() {
                std::fs::remove_dir_all(home).map_err(disk)?;
            }
        }
        let _ = std::fs::remove_file(self.storage_path(id));
        self.reload();
        Ok(())
    }

    /// Turns a plugin on or off. Turning on accepts nothing by itself.
    pub fn set_enabled(&mut self, id: &str, on: bool) -> Result<Installed> {
        self.package(id)?;
        self.change(id, |e| {
            e.enabled = on;
            if on {
                e.problem = None;
            }
        })
    }

    /// The person accepted what the plugin asks for now.
    pub fn accept(&mut self, id: &str, accepted: BTreeSet<String>) -> Result<Installed> {
        self.package(id)?;
        self.change(id, |e| {
            e.granted = accepted;
            e.enabled = true;
            e.problem = None;
        })
    }

    /// The app turns it off by itself, and keeps why.
    pub fn stop(&mut self, id: &str, why: &str) -> Result<Installed> {
        self.package(id)?;
        self.change(id, |e| {
            e.enabled = false;
            e.problem = Some(why.chars().take(300).collect());
        })
    }

    pub fn set_mode(&mut self, id: &str, mode: &str, on: bool) -> Result<Installed> {
        let modes = &self.package(id)?.manifest.contributes.print_modes;
        if !modes.iter().any(|m| m.id == mode) {
            return Err(PluginError::new("pluginMissing", format!("{id}/{mode}")));
        }
        self.change(id, |e| {
            if on {
                e.modes.insert(mode.to_owned());
            } else {
                e.modes.remove(mode);
            }
        })
    }

    /// Saves settings that pass their own rules. Secrets do not belong here.
    pub fn set_settings(&mut self, id: &str, values: Map<String, Value>) -> Result<Installed> {
        let manifest = &self.package(id)?.manifest;
        for (key, value) in &values {
            let bad = |e: String| PluginError::new("pluginSetting", format!("{key}: {e}"));
            let setting = manifest
                .setting(key)
                .filter(|s| s.kind != SettingKind::Secret)
                .ok_or_else(|| bad("there is no such setting".into()))?;
            setting.check(value).map_err(bad)?;
        }
        self.change(id, |e| {
            // Another address is another device, with its own certificate.
            for (key, value) in values {
                if e.settings.get(&key) != Some(&value) {
                    e.certificates.clear();
                }
                e.settings.insert(key, value);
            }
        })
    }

    pub fn certificate(&self, id: &str, address: &str) -> Option<String> {
        self.saved
            .plugins
            .get(id)?
            .certificates
            .get(address)
            .cloned()
    }

    pub fn remember_certificate(&mut self, id: &str, address: &str, print: String) -> Result<()> {
        self.change(id, |e| {
            e.certificates.insert(address.to_owned(), print);
        })
        .map(|_| ())
    }

    /// Forgets the devices' certificates, for one that was reset or replaced.
    pub fn forget_certificates(&mut self, id: &str) -> Result<()> {
        self.change(id, |e| e.certificates.clear()).map(|_| ())
    }

    fn change(&mut self, id: &str, f: impl FnOnce(&mut Entry)) -> Result<Installed> {
        let enabled = self.official.contains_key(id) && !self.examples.contains(id);
        let entry = self
            .saved
            .plugins
            .entry(id.to_owned())
            .or_insert_with(|| Entry {
                enabled,
                ..Entry::default()
            });
        f(entry);
        self.save()?;
        self.get(id)
    }

    fn save(&self) -> Result<()> {
        std::fs::create_dir_all(&self.dir).map_err(disk)?;
        let text = serde_json::to_vec_pretty(&self.saved).map_err(disk)?;
        write_whole(&self.dir.join("plugins.json"), &text)
    }

    fn storage_path(&self, id: &str) -> PathBuf {
        self.dir.join("storage").join(format!("{id}.json"))
    }

    /// What the plugin keeps for itself between sessions.
    pub fn storage(&self, id: &str) -> Result<Map<String, Value>> {
        self.package(id)?;
        Ok(std::fs::read(self.storage_path(id))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default())
    }

    /// Keeps `value` under `key`; `null` forgets it.
    pub fn set_storage(&self, id: &str, key: &str, value: Value) -> Result<()> {
        let mut all = self.storage(id)?;
        if value.is_null() {
            all.remove(key);
        } else {
            all.insert(key.to_owned(), value);
        }
        let text = serde_json::to_vec(&all).map_err(disk)?;
        if text.len() > MAX_STORAGE {
            return Err(PluginError::new("pluginStorage", "more than 1 MB"));
        }
        let path = self.storage_path(id);
        std::fs::create_dir_all(self.dir.join("storage")).map_err(disk)?;
        write_whole(&path, &text)
    }

    /// Whether `offered` is newer than what is installed.
    pub fn is_update(&self, id: &str, offered: &str) -> bool {
        self.installed
            .get(id)
            .is_some_and(|p| version(offered) > version(&p.manifest.version))
    }
}

/// The secrets a plugin that can't be loaded still names, when its manifest is
/// at least JSON.
fn secrets_in(root: &Path) -> Vec<String> {
    let path = root.join("plugin.json");
    if !std::fs::metadata(&path).is_ok_and(|m| m.len() <= 256 * 1024) {
        return Vec::new();
    }
    let manifest: Value = std::fs::read(&path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    let settings = manifest["settings"].as_array().into_iter().flatten();
    settings
        .filter(|s| s["type"] == "secret")
        .filter_map(|s| s["key"].as_str())
        .filter(|k| k.len() <= 64)
        .take(100)
        .map(str::to_owned)
        .collect()
}

/// Never leaves half a file behind.
fn write_whole(path: &Path, bytes: &[u8]) -> Result<()> {
    let part = path.with_extension("part");
    std::fs::write(&part, bytes).map_err(disk)?;
    std::fs::rename(&part, path).map_err(disk)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::package::{tests::zipped, unpack};
    use serde_json::json;

    fn manifest(id: &str, version: &str, permissions: &Value) -> Vec<u8> {
        json!({
            "manifestVersion": 1, "id": id, "name": "Hello", "version": version,
            "description": "Says hello to you.", "author": { "name": "Ana" }, "license": "MIT",
            "permissions": permissions,
            "contributes": { "printModes": [{ "id": "calm", "name": "Calm", "description": "Prints calmly." }] },
            "settings": [
                { "key": "size", "type": "number", "label": "Size", "max": 5 },
                { "key": "token", "type": "secret", "label": "Key" }
            ]
        })
        .to_string()
        .into_bytes()
    }

    fn put(
        store: &mut Store,
        version: &str,
        permissions: &Value,
        accept: &[&str],
    ) -> Result<Installed> {
        let dir = store.staging()?;
        let m = manifest("hello", version, permissions);
        let p = unpack(
            zipped(&[("plugin.json", &m), ("main.js", b"1")]),
            None,
            &dir,
        )?;
        let accept = accept.iter().map(|s| (*s).to_owned()).collect();
        store.install(&p, Source::File, accept)
    }

    fn open(dir: &Path) -> Store {
        let bundled = dir.join("bundled");
        let own = bundled.join("official-one");
        std::fs::create_dir_all(&own).unwrap();
        std::fs::write(
            own.join("plugin.json"),
            manifest("official-one", "1.0.0", &json!(["toolpaths"])),
        )
        .unwrap();
        std::fs::write(own.join("main.js"), "1").unwrap();
        Store::open(dir.join("data"), &bundled, "0.3.0")
    }

    #[test]
    fn a_plugin_only_runs_with_everything_accepted() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = open(dir.path());
        let i = put(&mut s, "1.0.0", &json!(["gcode"]), &["gcode"]).unwrap();
        assert!(i.enabled && !i.official);
        assert!(s.allowed("hello", "gcode").is_ok());
        assert_eq!(
            s.allowed("hello", "plate.read").unwrap_err().code,
            "pluginDenied"
        );
        // An update that asks for more waits for a new yes.
        let i = put(&mut s, "1.1.0", &json!(["gcode", "files"]), &["gcode"]).unwrap();
        assert!(!i.enabled);
        assert_eq!(i.missing.iter().collect::<Vec<_>>(), ["files"]);
        assert_eq!(s.active("hello").unwrap_err().code, "pluginOff");
        assert!(!s.set_enabled("hello", true).unwrap().enabled);
        let i = s.accept("hello", i.grants).unwrap();
        assert!(i.enabled);
    }

    #[test]
    fn everything_is_still_there_after_opening_again() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = open(dir.path());
        put(&mut s, "1.0.0", &json!([]), &[]).unwrap();
        s.set_mode("hello", "calm", true).unwrap();
        s.set_settings("hello", json!({ "size": 3 }).as_object().unwrap().clone())
            .unwrap();
        s.set_storage("hello", "seen", json!([1, 2])).unwrap();
        let s = open(dir.path());
        let i = s.get("hello").unwrap();
        assert!(i.enabled && i.modes.contains("calm"));
        assert_eq!(i.settings["size"], json!(3));
        assert_eq!(s.storage("hello").unwrap()["seen"], json!([1, 2]));
    }

    #[test]
    fn examples_are_ours_but_wait_to_be_turned_on() {
        let dir = tempfile::tempdir().unwrap();
        // Someone had it before it came with the app.
        let mut s = open(dir.path());
        put(&mut s, "1.0.0", &json!([]), &[]).unwrap();
        s.set_enabled("hello", false).unwrap();
        for id in ["shown", "hello"] {
            let own = dir.path().join("bundled/examples").join(id);
            std::fs::create_dir_all(&own).unwrap();
            let m = manifest(id, "1.0.0", &json!(["gcode"]));
            std::fs::write(own.join("plugin.json"), m).unwrap();
            std::fs::write(own.join("main.js"), "2").unwrap();
        }
        let mut s = open(dir.path());
        let ids: Vec<_> = s.list().0.into_iter().map(|p| p.manifest.id).collect();
        assert_eq!(ids, ["hello", "official-one", "shown"]);
        assert!(!s.get("official-one").unwrap().example);
        let i = s.get("shown").unwrap();
        assert!(i.example && i.official && !i.enabled && i.missing.is_empty());
        // Changing a setting is not asking for it to run.
        assert!(!s.set_mode("shown", "calm", false).unwrap().enabled);
        assert!(s.set_enabled("shown", true).unwrap().enabled);
    }

    #[test]
    fn official_plugins_are_on_and_cannot_be_replaced_or_removed() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = open(dir.path());
        let i = s.get("official-one").unwrap();
        assert!(i.official && i.enabled && i.missing.is_empty() && i.modes.is_empty());
        let staged = s.staging().unwrap();
        let m = manifest("official-one", "9.0.0", &json!([]));
        let p = unpack(
            zipped(&[("plugin.json", &m), ("main.js", b"2")]),
            None,
            &staged,
        )
        .unwrap();
        assert_eq!(
            s.install(&p, Source::File, BTreeSet::new())
                .unwrap_err()
                .code,
            "pluginTaken"
        );
        assert_eq!(s.remove("official-one").unwrap_err().code, "pluginOfficial");
        assert!(!s.set_enabled("official-one", false).unwrap().enabled);
    }

    #[test]
    fn settings_follow_their_rules_and_secrets_stay_out() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = open(dir.path());
        put(&mut s, "1.0.0", &json!([]), &[]).unwrap();
        for bad in [
            json!({ "size": 9 }),
            json!({ "nope": 1 }),
            json!({ "token": "x" }),
        ] {
            let err = s.set_settings("hello", bad.as_object().unwrap().clone());
            assert_eq!(err.unwrap_err().code, "pluginSetting", "{bad}");
        }
        let big = "x".repeat(MAX_STORAGE + 1);
        assert!(s.set_storage("hello", "k", json!(big)).is_err());
    }

    #[test]
    fn a_stopped_plugin_says_why_and_removing_leaves_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = open(dir.path());
        put(&mut s, "1.0.0", &json!([]), &[]).unwrap();
        let i = s.stop("hello", "took too long").unwrap();
        assert_eq!(
            (i.enabled, i.problem.as_deref()),
            (false, Some("took too long"))
        );
        assert_eq!(s.set_enabled("hello", true).unwrap().problem, None);
        s.set_storage("hello", "k", json!(1)).unwrap();
        s.remove("hello").unwrap();
        assert!(!dir.path().join("data/plugins/hello").exists());
        assert!(!dir.path().join("data/storage/hello.json").exists());
        assert_eq!(s.get("hello").unwrap_err().code, "pluginMissing");
    }

    #[test]
    fn a_broken_folder_is_listed_and_can_be_removed() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = open(dir.path());
        let own = dir.path().join("mine");
        std::fs::create_dir(&own).unwrap();
        std::fs::write(
            own.join("plugin.json"),
            manifest("hello", "1.0.0", &json!([])),
        )
        .unwrap();
        std::fs::write(own.join("main.js"), "1").unwrap();
        let p = Package::load(&own).unwrap();
        s.install(&p, Source::Folder { path: own.clone() }, BTreeSet::new())
            .unwrap();
        std::fs::write(own.join("plugin.json"), "{").unwrap();
        s.reload();
        assert_eq!(s.list().1[0].id, "hello");
        assert!(s.secret_keys("hello").contains("token"));
        // One that was already broken before the app kept the names.
        let left = json!({ "settings": [{ "key": "old", "type": "secret" }, { "key": "size", "type": "number" }] });
        std::fs::write(own.join("plugin.json"), left.to_string()).unwrap();
        let mut s = open(dir.path());
        assert_eq!(s.list().1[0].id, "hello");
        assert_eq!(
            s.secret_keys("hello").iter().collect::<Vec<_>>(),
            ["old", "token"]
        );
        s.remove("hello").unwrap();
        assert!(own.join("main.js").exists(), "the author's folder stays");
        assert!(s.list().1.is_empty());
    }
}
