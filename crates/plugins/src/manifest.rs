//! `plugin.json`: who made the plugin, what it adds and what it asks for.

use crate::{PluginError, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};

/// Goes up only when a manifest written before would mean something else.
pub const MANIFEST_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    #[serde(rename = "$schema", default, skip_serializing)]
    pub schema: Option<String>,
    pub manifest_version: u32,
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    /// Still being tried out: the app marks it and asks before turning it on.
    #[serde(default)]
    pub beta: bool,
    /// What to be careful with, shown before it is turned on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caution: Option<String>,
    pub author: Author,
    pub license: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repository: Option<String>,
    /// First version of the app it works with.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_app_version: Option<String>,
    #[serde(default = "default_main")]
    pub main: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default)]
    pub permissions: BTreeSet<Permission>,
    #[serde(default)]
    pub contributes: Contributes,
    #[serde(default)]
    pub settings: Vec<Setting>,
    #[serde(default)]
    pub connections: Vec<Connection>,
}

fn default_main() -> String {
    "main.js".into()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Author {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

/// What a plugin may touch. The person sees and accepts the list.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Permission {
    /// Parts, their shapes, the printer and the print settings.
    #[serde(rename = "plate.read")]
    PlateRead,
    /// Add, move, change and remove parts.
    #[serde(rename = "plate.edit")]
    PlateEdit,
    /// Change print settings.
    #[serde(rename = "settings.edit")]
    SettingsEdit,
    /// Change the lines the engine planned.
    #[serde(rename = "toolpaths")]
    Toolpaths,
    /// Read and change the finished G-code.
    #[serde(rename = "gcode")]
    Gcode,
    /// Open and save files the person picks.
    #[serde(rename = "files")]
    Files,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Contributes {
    #[serde(default)]
    pub print_modes: Vec<PrintMode>,
    #[serde(default)]
    pub commands: Vec<Command>,
    #[serde(default)]
    pub panels: Vec<Panel>,
    #[serde(default)]
    pub importers: Vec<Importer>,
    #[serde(default)]
    pub hooks: BTreeSet<HookKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub printer: Option<Printer>,
}

/// A way of printing the person turns on and off.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PrintMode {
    pub id: String,
    pub name: String,
    pub description: String,
    /// It changes the planned lines, so the engine has to ask it.
    #[serde(default)]
    pub layers: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Command {
    pub id: String,
    pub title: String,
    /// Where else it shows up besides the search and the Plugins menu.
    #[serde(default, rename = "where")]
    pub places: BTreeSet<Place>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Place {
    /// The right-click menu of a part.
    Part,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Panel {
    pub id: String,
    pub title: String,
}

/// Opens files the app does not know.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Importer {
    pub id: String,
    pub name: String,
    pub extensions: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HookKind {
    BeforeSlice,
    Gcode,
    AfterSlice,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Printer {
    pub name: String,
    /// What the printer takes: plain G-code or Bambu's zipped one.
    pub job_format: JobFormat,
    #[serde(default)]
    pub features: BTreeSet<Feature>,
    /// Yes or no questions asked before each print.
    #[serde(default)]
    pub print_options: Vec<PrintOption>,
    #[serde(default = "poll_seconds")]
    pub poll_seconds: u32,
}

fn poll_seconds() -> u32 {
    5
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum JobFormat {
    #[serde(rename = "gcode")]
    Gcode,
    #[serde(rename = "gcode.3mf")]
    Gcode3mf,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Feature {
    Pause,
    Resume,
    Stop,
    SetTemperature,
    SetLight,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PrintOption {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub default: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Setting {
    pub key: String,
    #[serde(rename = "type")]
    pub kind: SettingKind,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub help: Option<String>,
    #[serde(default)]
    pub required: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<Choice>,
    /// The print mode it belongs to: shown right under its switch.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SettingKind {
    Text,
    Number,
    Toggle,
    Choice,
    /// Address of a device; may fill in a connection's host.
    Host,
    /// Kept in the system's keychain. The plugin never reads it.
    Secret,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Choice {
    pub value: String,
    pub label: String,
}

/// Somewhere the plugin may talk to. Nothing else is reachable.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Connection {
    pub id: String,
    pub protocol: Protocol,
    /// A site's name, or `{key}` of a `host` setting.
    pub host: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    /// Sent with every request; may use `{key}` of any setting.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub headers: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    /// The device makes its own certificate: the app remembers the first one
    /// it sees and refuses another.
    #[serde(default)]
    pub self_signed: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub subscribe: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub publish: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Protocol {
    Http,
    Https,
    Mqtt,
    Mqtts,
    Ftps,
}

impl Protocol {
    pub fn default_port(self) -> u16 {
        match self {
            Self::Http => 80,
            Self::Https => 443,
            Self::Mqtt => 1883,
            Self::Mqtts => 8883,
            Self::Ftps => 990,
        }
    }

    pub fn encrypted(self) -> bool {
        !matches!(self, Self::Http | Self::Mqtt)
    }
}

/// Lowercase words joined by hyphens.
pub fn is_id(s: &str) -> bool {
    (2..=50).contains(&s.len())
        && s.starts_with(|c: char| c.is_ascii_lowercase())
        && !s.ends_with('-')
        && !s.contains("--")
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn is_key(s: &str) -> bool {
    (1..=40).contains(&s.len())
        && s.starts_with(|c: char| c.is_ascii_lowercase())
        && s.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// `1.2.3` as numbers, so 0.10.0 comes after 0.9.0.
pub fn version(s: &str) -> Option<[u32; 3]> {
    let mut parts = s.split('.');
    let mut next = || {
        let p = parts.next()?;
        (p.len() <= 6 && (p == "0" || !p.starts_with('0')) && p.bytes().all(|b| b.is_ascii_digit()))
            .then(|| p.parse().ok())
            .flatten()
    };
    let v = [next()?, next()?, next()?];
    parts.next().is_none().then_some(v)
}

/// A file inside the package: relative, forward slashes, no way out.
pub fn is_inner_path(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 200
        && s.split('/').all(|part| {
            !part.is_empty()
                && !part.starts_with('.')
                && !part.ends_with('.')
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
        })
}

/// A public site name: letters with a dot, not an address.
fn is_domain(s: &str) -> bool {
    s.len() <= 253
        && s.contains('.')
        && s.split('.').all(|l| {
            (1..=63).contains(&l.len())
                && !l.starts_with('-')
                && !l.ends_with('-')
                && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        && s.rsplit('.')
            .next()
            .is_some_and(|tld| tld.bytes().all(|b| b.is_ascii_alphabetic()) && tld != "local")
}

/// One line of text of a sensible size, with nothing that could trick the eye.
fn is_text(s: &str, min: usize, max: usize) -> bool {
    let n = s.chars().count();
    (min..=max).contains(&n)
        && s.trim() == s
        && !s.chars().any(|c| {
            c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
        })
}

/// The `{key}` names used in a template; `None` when a brace is left open.
pub fn placeholders(template: &str) -> Option<Vec<&str>> {
    let mut out = Vec::new();
    let mut rest = template;
    while let Some(i) = rest.find(['{', '}']) {
        let inner = rest[i..].strip_prefix('{')?;
        let end = inner.find('}')?;
        let key = &inner[..end];
        is_key(key).then(|| out.push(key))?;
        rest = &inner[end + 1..];
    }
    Some(out)
}

const MAX_ITEMS: usize = 40;

impl Manifest {
    /// The settings kept in the keychain.
    pub fn secret_keys(&self) -> Vec<String> {
        self.settings
            .iter()
            .filter(|s| s.kind == SettingKind::Secret)
            .map(|s| s.key.clone())
            .collect()
    }

    /// Reads and checks a `plugin.json`.
    pub fn read(bytes: &[u8]) -> Result<Self> {
        let raw: Value =
            serde_json::from_slice(bytes).map_err(|e| PluginError::new("pluginManifest", e))?;
        // Looked at first: a newer format may have fields this app refuses.
        match raw.get("manifestVersion").and_then(Value::as_u64) {
            Some(v) if v > u64::from(MANIFEST_VERSION) => {
                return Err(PluginError::new("pluginNewer", format!("manifest {v}")));
            }
            Some(1) => {}
            _ => {
                return Err(PluginError::new(
                    "pluginManifest",
                    "`manifestVersion` must be 1",
                ));
            }
        }
        let m: Self =
            serde_json::from_value(raw).map_err(|e| PluginError::new("pluginManifest", e))?;
        m.check()
            .map_err(|e| PluginError::new("pluginManifest", e))?;
        Ok(m)
    }

    pub fn setting(&self, key: &str) -> Option<&Setting> {
        self.settings.iter().find(|s| s.key == key)
    }

    pub fn connection(&self, id: &str) -> Option<&Connection> {
        self.connections.iter().find(|c| c.id == id)
    }

    /// Whether this version of the app can run it.
    pub fn works_with(&self, app: &str) -> bool {
        // A pre-release such as 0.3.0-test.1 counts as 0.3.0.
        let app = app.split(['-', '+']).next().unwrap_or(app);
        match (self.min_app_version.as_deref().map(version), version(app)) {
            (Some(Some(min)), Some(app)) => app >= min,
            _ => true,
        }
    }

    /// Everything the person is asked to accept, as stable words: the
    /// permissions, each place it talks to, and the printer.
    pub fn grants(&self) -> BTreeSet<String> {
        let mut out: BTreeSet<String> = self
            .permissions
            .iter()
            .filter_map(|p| serde_json::to_value(p).ok()?.as_str().map(str::to_owned))
            .collect();
        for c in &self.connections {
            // The address comes from the person, so any is the same promise.
            let host = if c.host.starts_with('{') {
                "device"
            } else {
                &c.host
            };
            out.insert(format!("net:{host}"));
        }
        if self.contributes.printer.is_some() {
            out.insert("printer".into());
        }
        out
    }

    fn check(&self) -> std::result::Result<(), String> {
        let ensure = |ok: bool, what: &str| if ok { Ok(()) } else { Err(what.to_owned()) };
        ensure(
            is_id(&self.id),
            "`id` must be lowercase words joined by hyphens",
        )?;
        ensure(
            is_text(&self.name, 2, 50),
            "`name` needs 2 to 50 characters",
        )?;
        ensure(
            is_text(&self.description, 10, 200),
            "`description` needs 10 to 200 characters",
        )?;
        ensure(
            self.caution.as_deref().is_none_or(|c| is_text(c, 10, 300)),
            "`caution` needs 10 to 300 characters",
        )?;
        ensure(
            version(&self.version).is_some(),
            "`version` must look like 1.2.3",
        )?;
        ensure(
            self.min_app_version
                .as_deref()
                .is_none_or(|v| version(v).is_some()),
            "`minAppVersion` must look like 0.3.0",
        )?;
        ensure(
            is_text(&self.author.name, 1, 60),
            "`author.name` needs 1 to 60 characters",
        )?;
        for (what, link) in [
            ("author.url", &self.author.url),
            ("repository", &self.repository),
        ] {
            ensure(
                link.as_deref().is_none_or(|l| {
                    l.len() <= 200
                        && url::Url::parse(l)
                            .is_ok_and(|u| u.scheme() == "https" && u.host().is_some())
                }),
                &format!("`{what}` must be an https address"),
            )?;
        }
        ensure(
            is_text(&self.license, 2, 60),
            "`license` must be an SPDX name such as MIT",
        )?;
        ensure(
            is_inner_path(&self.main) && self.main.ends_with(".js"),
            "`main` must be a .js file of the package",
        )?;
        ensure(
            self.icon.as_deref().is_none_or(|i| {
                is_inner_path(i) && [".svg", ".png", ".webp"].iter().any(|e| i.ends_with(e))
            }),
            "`icon` must be an .svg, .png or .webp file of the package",
        )?;
        self.check_contributes()?;
        self.check_settings()?;
        self.check_connections()
    }

    fn check_contributes(&self) -> std::result::Result<(), String> {
        let c = &self.contributes;
        let needs = |ok: bool, p: Permission, what: &str| {
            if !ok || self.permissions.contains(&p) {
                Ok(())
            } else {
                let p = serde_json::to_string(&p).unwrap_or_default();
                Err(format!("{what} needs the {p} permission"))
            }
        };
        needs(
            c.print_modes.iter().any(|m| m.layers),
            Permission::Toolpaths,
            "a print mode with `layers`",
        )?;
        needs(
            c.hooks.contains(&HookKind::Gcode),
            Permission::Gcode,
            "the gcode hook",
        )?;
        needs(
            !c.importers.is_empty(),
            Permission::PlateEdit,
            "an importer",
        )?;
        let lists: [(&str, Vec<(&str, &str)>); 5] = [
            (
                "printModes",
                c.print_modes.iter().map(|m| (&*m.id, &*m.name)).collect(),
            ),
            (
                "commands",
                c.commands.iter().map(|m| (&*m.id, &*m.title)).collect(),
            ),
            (
                "panels",
                c.panels.iter().map(|m| (&*m.id, &*m.title)).collect(),
            ),
            (
                "importers",
                c.importers.iter().map(|m| (&*m.id, &*m.name)).collect(),
            ),
            (
                "printOptions",
                c.printer
                    .iter()
                    .flat_map(|p| &p.print_options)
                    .map(|o| (&*o.id, &*o.label))
                    .collect(),
            ),
        ];
        for (list, items) in lists {
            if items.len() > MAX_ITEMS {
                return Err(format!("`{list}` has too many entries"));
            }
            let mut seen = BTreeSet::new();
            for (id, name) in items {
                if !is_id(id) || !seen.insert(id) {
                    return Err(format!(
                        "`{list}`: \"{id}\" is not a lowercase id, or is used twice"
                    ));
                }
                if !is_text(name, 1, 60) {
                    return Err(format!(
                        "`{list}`: \"{id}\" needs a name up to 60 characters"
                    ));
                }
            }
        }
        for m in &c.print_modes {
            if !is_text(&m.description, 10, 300) {
                return Err(format!(
                    "print mode \"{}\" needs a description of 10 to 300 characters",
                    m.id
                ));
            }
        }
        for i in &c.importers {
            let good = |e: &String| {
                (1..=10).contains(&e.len())
                    && e.bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
            };
            if i.extensions.is_empty() || !i.extensions.iter().all(good) {
                return Err(format!(
                    "importer \"{}\" needs extensions such as \"amf\"",
                    i.id
                ));
            }
        }
        if let Some(p) = &c.printer {
            if self.connections.is_empty() {
                return Err("a printer needs at least one entry in `connections`".into());
            }
            if !is_text(&p.name, 2, 50) {
                return Err("`printer.name` needs 2 to 50 characters".into());
            }
            if !(2..=300).contains(&p.poll_seconds) {
                return Err("`printer.pollSeconds` must be from 2 to 300".into());
            }
        }
        Ok(())
    }

    fn check_settings(&self) -> std::result::Result<(), String> {
        if self.settings.len() > MAX_ITEMS {
            return Err("`settings` has too many entries".into());
        }
        let mut seen = BTreeSet::new();
        for s in &self.settings {
            let at = |what: &str| Err(format!("setting \"{}\": {what}", s.key));
            if !is_key(&s.key) || !seen.insert(&s.key) {
                return at("the key must be one word such as `layerGap`, used once");
            }
            if !is_text(&s.label, 1, 60) || !s.help.as_deref().is_none_or(|h| is_text(h, 1, 200)) {
                return at("the label goes up to 60 characters and the help up to 200");
            }
            if (s.kind == SettingKind::Choice) == s.options.is_empty() {
                return at("only a `choice` has options, and it needs them");
            }
            if s.mode
                .as_ref()
                .is_some_and(|m| !self.contributes.print_modes.iter().any(|p| p.id == *m))
            {
                return at("`mode` is not one of the print modes");
            }
            match &s.default {
                Some(_) if s.kind == SettingKind::Secret => {
                    return at("a secret cannot have a default");
                }
                Some(v) => {
                    if let Err(e) = s.check(v) {
                        return at(&format!("default: {e}"));
                    }
                }
                None => {}
            }
        }
        Ok(())
    }

    fn check_connections(&self) -> std::result::Result<(), String> {
        if self.connections.len() > 10 {
            return Err("`connections` has too many entries".into());
        }
        let mut seen = BTreeSet::new();
        for c in &self.connections {
            let at = |what: &str| Err(format!("connection \"{}\": {what}", c.id));
            if !is_id(&c.id) || !seen.insert(&c.id) {
                return at("the id must be lowercase and used once");
            }
            let device = match c.host.strip_prefix('{').and_then(|h| h.strip_suffix('}')) {
                Some(key) => {
                    if self.setting(key).map(|s| s.kind) != Some(SettingKind::Host) {
                        return at("the host must name a setting of type `host`");
                    }
                    true
                }
                None => false,
            };
            if !device {
                if !is_domain(&c.host) {
                    return at("the host must be a site such as api.example.com, or {key}");
                }
                if !c.protocol.encrypted() || c.self_signed {
                    return at("a site on the internet needs https with a real certificate");
                }
            }
            if c.self_signed && !c.protocol.encrypted() {
                return at("`selfSigned` only goes with an encrypted protocol");
            }
            let mqtt = matches!(c.protocol, Protocol::Mqtt | Protocol::Mqtts);
            if !mqtt && !(c.subscribe.is_empty() && c.publish.is_empty()) {
                return at("topics only go with mqtt");
            }
            let http = matches!(c.protocol, Protocol::Http | Protocol::Https);
            if !http && !c.headers.is_empty() {
                return at("headers only go with http");
            }
            let texts = c
                .headers
                .values()
                .chain(&c.username)
                .chain(&c.password)
                .chain(&c.subscribe)
                .chain(&c.publish);
            for text in texts {
                match placeholders(text) {
                    Some(keys) if keys.iter().all(|k| self.setting(k).is_some()) => {}
                    _ => return at(&format!("\"{text}\" uses a setting that does not exist")),
                }
            }
            // A secret in a topic would come back to the plugin.
            for topic in c.subscribe.iter().chain(&c.publish) {
                let secret = placeholders(topic).into_iter().flatten().any(|k| {
                    self.setting(k)
                        .is_some_and(|s| s.kind == SettingKind::Secret)
                });
                if secret {
                    return at("a topic cannot hold a secret");
                }
            }
        }
        Ok(())
    }

    /// The values a plugin starts with: what was saved over the defaults,
    /// leaving out what no longer fits.
    pub fn values(&self, saved: &Map<String, Value>) -> Map<String, Value> {
        self.settings
            .iter()
            .filter(|s| s.kind != SettingKind::Secret)
            .map(|s| {
                let value = saved
                    .get(&s.key)
                    .filter(|v| s.check(v).is_ok())
                    .cloned()
                    .unwrap_or_else(|| s.fallback());
                (s.key.clone(), value)
            })
            .collect()
    }
}

impl Setting {
    fn fallback(&self) -> Value {
        self.default.clone().unwrap_or_else(|| match self.kind {
            SettingKind::Number => Value::from(
                self.min
                    .unwrap_or(0.0)
                    .max(0.0)
                    .min(self.max.unwrap_or(f64::MAX)),
            ),
            SettingKind::Toggle => Value::Bool(false),
            SettingKind::Choice => self
                .options
                .first()
                .map_or(Value::Null, |o| Value::String(o.value.clone())),
            _ => Value::String(String::new()),
        })
    }

    /// Whether `value` may be saved in it.
    pub fn check(&self, value: &Value) -> std::result::Result<(), String> {
        match (self.kind, value) {
            (SettingKind::Toggle, Value::Bool(_)) => Ok(()),
            (SettingKind::Number, Value::Number(n)) => {
                let n = n.as_f64().unwrap_or(f64::NAN);
                let ok = n.is_finite()
                    && self.min.is_none_or(|m| n >= m)
                    && self.max.is_none_or(|m| n <= m);
                ok.then_some(()).ok_or_else(|| "out of range".into())
            }
            (SettingKind::Choice, Value::String(s)) => self
                .options
                .iter()
                .any(|o| o.value == *s)
                .then_some(())
                .ok_or_else(|| "not one of the options".into()),
            (SettingKind::Host, Value::String(s)) => (s.is_empty() || is_host(s))
                .then_some(())
                .ok_or_else(|| "not an address".into()),
            (SettingKind::Text | SettingKind::Secret, Value::String(s)) => (s.len() <= 2000
                && !s.chars().any(char::is_control))
            .then_some(())
            .ok_or_else(|| "too long, or has line breaks".into()),
            _ => Err("wrong type".into()),
        }
    }
}

/// An address a person types: a name or an IP, maybe with a port.
pub fn is_host(s: &str) -> bool {
    url::Url::parse(&format!("http://{s}/")).is_ok_and(|u| {
        u.host().is_some()
            && u.username().is_empty()
            && u.password().is_none()
            && u.path() == "/"
            && u.query().is_none()
            && u.fragment().is_none()
    }) && !s.contains(['/', '\\', '@', '?', '#', ' '])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    pub fn sample() -> Value {
        json!({
            "manifestVersion": 1,
            "id": "my-printer",
            "name": "My printer",
            "version": "1.0.0",
            "description": "Sends prints to my printer.",
            "author": { "name": "Ana" },
            "license": "MIT",
            "permissions": ["toolpaths"],
            "contributes": {
                "printModes": [{ "id": "wavy", "name": "Wavy", "description": "Walls with waves.", "layers": true }],
                "printer": { "name": "Mine", "jobFormat": "gcode" }
            },
            "settings": [
                { "key": "host", "type": "host", "label": "Address" },
                { "key": "token", "type": "secret", "label": "Key" },
                { "key": "size", "type": "number", "label": "Size", "min": 1, "max": 5, "default": 2, "mode": "wavy" }
            ],
            "connections": [
                { "id": "api", "protocol": "http", "host": "{host}", "port": 7125, "headers": { "X-Api-Key": "{token}" } }
            ]
        })
    }

    fn read(v: &Value) -> Result<Manifest> {
        Manifest::read(v.to_string().as_bytes())
    }

    #[test]
    fn reads_a_good_manifest_and_lists_what_it_asks_for() {
        let m = read(&sample()).unwrap();
        assert_eq!(m.main, "main.js");
        let asks: Vec<String> = m.grants().into_iter().collect();
        assert_eq!(asks, ["net:device", "printer", "toolpaths"]);
        let values = m.values(
            json!({ "size": 9, "host": "10.0.0.2" })
                .as_object()
                .unwrap(),
        );
        assert_eq!(
            Value::Object(values),
            json!({ "host": "10.0.0.2", "size": 2 })
        );
    }

    #[test]
    fn refuses_what_would_get_around_the_rules() {
        let cases = [
            ("/id", json!("../evil")),
            ("/name", json!("abc\u{202e}gnp")),
            ("/version", json!("1.0")),
            ("/main", json!("../../main.js")),
            ("/main", json!("/etc/x.js")),
            ("/repository", json!("javascript:alert(1)")),
            ("/permissions", json!([])),
            ("/permissions", json!(["toolpaths", "everything"])),
            ("/connections/0/host", json!("{size}")),
            ("/connections/0/host", json!("192.168.0.1")),
            ("/connections/0/host", json!("localhost")),
            ("/connections/0/host", json!("api.example.com")),
            ("/connections/0/headers", json!({ "X": "{nope}" })),
            ("/connections/0/headers", json!({ "X": "{token" })),
            ("/connections", json!([])),
            (
                "/connections/0",
                json!({ "id": "bus", "protocol": "mqtt", "host": "{host}", "publish": ["a/{token}"] }),
            ),
            ("/settings/1/default", json!("secret")),
            ("/settings/2/default", json!(99)),
            ("/settings/2/mode", json!("other")),
            ("/extra", json!(1)),
        ];
        for (at, bad) in cases {
            let mut v = sample();
            let (parent, key) = at.rsplit_once('/').unwrap();
            let parent = v.pointer_mut(parent).unwrap();
            match key.parse::<usize>() {
                Ok(i) if parent.is_array() => parent[i] = bad.clone(),
                _ => parent[key] = bad.clone(),
            }
            let err = read(&v).unwrap_err();
            assert_eq!(err.code, "pluginManifest", "{at} = {bad}");
        }
        let mut newer = sample();
        newer["manifestVersion"] = json!(2);
        assert_eq!(read(&newer).unwrap_err().code, "pluginNewer");
    }

    #[test]
    fn compares_versions_as_numbers() {
        let mut v = sample();
        v["minAppVersion"] = json!("0.3.0");
        let m = read(&v).unwrap();
        assert!(!m.works_with("0.2.9"));
        assert!(m.works_with("0.3.0-test.1"));
        assert!(m.works_with("0.10.0"));
        assert!(version("01.0.0").is_none() && version("1.0.0.0").is_none());
    }

    #[test]
    fn hosts_are_only_hosts() {
        for good in [
            "192.168.0.5",
            "192.168.0.5:7125",
            "printer.local",
            "[fe80::1]:80",
        ] {
            assert!(is_host(good), "{good}");
        }
        for bad in ["a b", "x/y", "u@h", "h?x", "", "h#", "http://h"] {
            assert!(!is_host(bad), "{bad}");
        }
    }
}
