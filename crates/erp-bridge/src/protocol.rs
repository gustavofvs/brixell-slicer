//! The messages of `contract/erp-bridge-v1.schema.json`, version 1.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

pub const VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Envelope {
    pub v: u32,
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub ts: String,
    pub payload: Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JobState {
    Accepted,
    Downloading,
    BedChecking,
    Slicing,
    Printing,
    Paused,
    Done,
    Failed,
    Refused,
    /// Nobody can tell from here whether the print began: a person has to look.
    Unsure,
}

impl JobState {
    pub fn is_over(self) -> bool {
        matches!(self, Self::Done | Self::Failed | Self::Refused)
    }

    /// Jobs only go forward; states with the same number may follow each other
    /// in any order.
    pub(crate) fn step(self) -> u8 {
        match self {
            Self::Accepted => 0,
            Self::Downloading => 1,
            Self::BedChecking | Self::Slicing => 2,
            Self::Unsure => 3,
            Self::Printing | Self::Paused => 4,
            Self::Done | Self::Failed | Self::Refused => 5,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    Person,
    Cancelled,
    NoFilament,
    NotEnough,
    BedOccupied,
    BedUncertain,
    PrinterBusy,
    PrinterOffline,
    FileBroken,
    PrinterError,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Driver {
    AnycubicCloud,
    AnycubicLan,
    BambuLan,
    Moonraker,
    Plugin,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PrinterState {
    Idle,
    Printing,
    Paused,
    Error,
    Offline,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Slot {
    pub slot: u32,
    pub loaded: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color_hex: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Printer {
    pub printer_id: String,
    pub name: String,
    pub model: String,
    pub driver: Driver,
    pub state: PrinterState,
    #[serde(default)]
    pub camera_ready: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub job_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub progress_pct: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total_layers: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nozzle_c: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bed_c: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub eta_seconds: Option<u64>,
    #[serde(default)]
    pub slots: Vec<Slot>,
}

impl Printer {
    /// Nothing is known about it right now: an old "printing 42%" would mislead.
    pub(crate) fn silent(mut self) -> Self {
        self.state = PrinterState::Offline;
        self.camera_ready = false;
        self.progress_pct = None;
        self.layer = None;
        self.total_layers = None;
        self.nozzle_c = None;
        self.bed_c = None;
        self.eta_seconds = None;
        self
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Held {
    pub job_id: String,
    pub state: JobState,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Hello {
    pub device_id: String,
    pub device_name: String,
    pub os: String,
    pub slicer_version: String,
    pub printers: Vec<Printer>,
    pub jobs: Vec<Held>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct State {
    pub printers: Vec<Printer>,
    pub jobs: Vec<Held>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UsedFilament {
    pub filament_id: String,
    pub grams: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Update {
    pub job_id: String,
    pub seq: u32,
    pub state: JobState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<Reason>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub used_pct: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seconds: Option<u64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub filaments: Vec<UsedFilament>,
}

/// How the empty bed is assured.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Approval {
    /// A person presses print here.
    Ask,
    /// Someone already said the bed is empty.
    Person,
    /// Only if the camera says it is clear. Not sure is no.
    Camera,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Detail {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Project {
    pub path: String,
    pub name: String,
    pub sha256: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Filament {
    pub filament_id: String,
    pub material: String,
    pub color_name: String,
    pub color_hex: String,
    pub grams: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Dispatch {
    pub job_id: String,
    pub printer_id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub order: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub due_at: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub details: Vec<Detail>,
    pub approval: Approval,
    pub project: Project,
    pub filaments: Vec<Filament>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seconds: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Welcome {
    pub org_id: String,
    pub org_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Problem {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Pause,
    Resume,
    Stop,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Command {
    pub printer_id: String,
    pub action: Action,
    /// Do nothing if the printer is on another job.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub job_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Message {
    Hello(Hello),
    State(State),
    Update(Update),
    Welcome(Welcome),
    Ack(String),
    Error(Problem),
    Dispatch(Box<Dispatch>),
    Cancel(String),
    Command(Command),
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("message does not follow the contract: {0}")]
pub struct BadMessage(pub String);

fn bad(what: impl ToString) -> BadMessage {
    BadMessage(what.to_string())
}

fn text(what: &str, s: &str, least: usize, most: usize) -> Result<(), BadMessage> {
    if (least..=most).contains(&s.chars().count()) {
        Ok(())
    } else {
        Err(bad(format!("{what} has the wrong length")))
    }
}

fn hex(s: &str, digits: usize) -> bool {
    s.len() == digits && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn color(s: &str) -> Result<(), BadMessage> {
    match s.strip_prefix('#') {
        Some(d) if hex(d, 6) => Ok(()),
        _ => Err(bad("color_hex")),
    }
}

fn amount(what: &str, n: f64, most: f64) -> Result<(), BadMessage> {
    if (0.0..=most).contains(&n) {
        Ok(())
    } else {
        Err(bad(format!("{what} is out of range")))
    }
}

fn few<T>(what: &str, list: &[T], most: usize) -> Result<(), BadMessage> {
    if list.len() <= most {
        Ok(())
    } else {
        Err(bad(format!("too many {what}")))
    }
}

const ID: usize = 128;

fn printers(list: &[Printer]) -> Result<(), BadMessage> {
    few("printers", list, 200)?;
    for p in list {
        text("printer_id", &p.printer_id, 1, ID)?;
        text("printer name", &p.name, 1, 120)?;
        text("model", &p.model, 0, 120)?;
        amount("progress_pct", p.progress_pct.unwrap_or(0.0), 100.0)?;
        few("slots", &p.slots, 64)?;
        for c in p.slots.iter().filter_map(|s| s.color_hex.as_deref()) {
            color(c)?;
        }
    }
    Ok(())
}

impl Dispatch {
    fn check(&self) -> Result<(), BadMessage> {
        text("job_id", &self.job_id, 1, ID)?;
        text("printer_id", &self.printer_id, 1, ID)?;
        text("title", &self.title, 0, 300)?;
        text("label", self.label.as_deref().unwrap_or(""), 0, 200)?;
        few("details", &self.details, 30)?;
        for d in &self.details {
            text("detail label", &d.label, 0, 60)?;
            text("detail value", &d.value, 0, 300)?;
        }
        let p = &self.project;
        text("project path", &p.path, 1, 300)?;
        if !p.path.starts_with("/v1/") {
            return Err(bad("the project is not on this server"));
        }
        text("project name", &p.name, 0, 200)?;
        if !hex(&p.sha256, 64) || p.size_bytes == 0 {
            return Err(bad("project"));
        }
        few("filaments", &self.filaments, 64)?;
        for f in &self.filaments {
            text("filament_id", &f.filament_id, 1, ID)?;
            text("material", &f.material, 0, 64)?;
            text("color_name", &f.color_name, 0, 64)?;
            color(&f.color_hex)?;
            amount("grams", f.grams, f64::MAX)?;
        }
        Ok(())
    }
}

impl Update {
    fn check(&self) -> Result<(), BadMessage> {
        text("job_id", &self.job_id, 1, ID)?;
        if self.seq == 0 {
            return Err(bad("seq"));
        }
        text("note", self.note.as_deref().unwrap_or(""), 0, 300)?;
        amount("used_pct", self.used_pct.unwrap_or(0.0), 100.0)?;
        few("filaments", &self.filaments, 64)?;
        for f in &self.filaments {
            text("filament_id", &f.filament_id, 1, ID)?;
            amount("grams", f.grams, 100_000.0)?;
        }
        Ok(())
    }
}

impl Envelope {
    fn wrap(kind: &str, payload: impl Serialize) -> Self {
        Self::with_id(uuid::Uuid::new_v4().to_string(), kind, payload)
    }

    fn with_id(id: String, kind: &str, payload: impl Serialize) -> Self {
        Self {
            v: VERSION,
            id,
            kind: kind.to_owned(),
            ts: OffsetDateTime::now_utc()
                .format(&Rfc3339)
                .unwrap_or_default(),
            payload: serde_json::to_value(payload).unwrap_or_else(|_| json!({})),
        }
    }

    pub fn hello(hello: &Hello) -> Self {
        Self::wrap("agent.hello", hello)
    }

    pub fn state(state: &State) -> Self {
        Self::wrap("agent.state", state)
    }

    /// The same `id` every time it is sent: the answer names it.
    pub fn update(id: String, update: &Update) -> Self {
        Self::with_id(id, "job.update", update)
    }

    pub fn parse(raw: &str) -> Result<Self, BadMessage> {
        serde_json::from_str(raw).map_err(bad)
    }

    /// Reads and checks the content. What comes from the other side ends up in
    /// file names, colors and texts on screen, so nothing outside the contract
    /// gets past here.
    pub fn read(&self) -> Result<Message, BadMessage> {
        fn take<T: serde::de::DeserializeOwned>(v: &Value) -> Result<T, BadMessage> {
            T::deserialize(v).map_err(bad)
        }
        #[derive(Deserialize)]
        struct AckBody {
            id: String,
        }
        #[derive(Deserialize)]
        struct CancelBody {
            job_id: String,
        }
        if self.v != VERSION {
            return Err(bad(format!("version {}", self.v)));
        }
        text("id", &self.id, 1, ID)?;
        let p = &self.payload;
        Ok(match self.kind.as_str() {
            "agent.hello" => {
                let m: Hello = take(p)?;
                text("device_id", &m.device_id, 1, ID)?;
                text("device_name", &m.device_name, 1, 120)?;
                printers(&m.printers)?;
                Message::Hello(m)
            }
            "agent.state" => {
                let m: State = take(p)?;
                printers(&m.printers)?;
                Message::State(m)
            }
            "job.update" => {
                let m: Update = take(p)?;
                m.check()?;
                Message::Update(m)
            }
            "server.welcome" => {
                let m: Welcome = take(p)?;
                text("org_id", &m.org_id, 1, ID)?;
                text("org_name", &m.org_name, 0, 120)?;
                Message::Welcome(m)
            }
            "server.ack" => Message::Ack(take::<AckBody>(p)?.id),
            "server.error" => {
                let m: Problem = take(p)?;
                text("code", &m.code, 1, 64)?;
                text("message", &m.message, 0, 500)?;
                Message::Error(m)
            }
            "job.dispatch" => {
                let m: Box<Dispatch> = Box::new(take(p)?);
                m.check()?;
                Message::Dispatch(m)
            }
            "job.cancel" => {
                let id = take::<CancelBody>(p)?.job_id;
                text("job_id", &id, 1, ID)?;
                Message::Cancel(id)
            }
            "printer.command" => {
                let m: Command = take(p)?;
                text("printer_id", &m.printer_id, 1, ID)?;
                Message::Command(m)
            }
            other => return Err(bad(format!("unknown type {other}"))),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn examples(kind: &str) -> Vec<(String, String)> {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("contract/examples")
            .join(kind);
        let list: Vec<_> = std::fs::read_dir(dir)
            .unwrap()
            .map(|f| f.unwrap().path())
            .map(|p| {
                (
                    p.display().to_string(),
                    std::fs::read_to_string(&p).unwrap(),
                )
            })
            .collect();
        assert!(!list.is_empty());
        list
    }

    /// The server's tests read the same files: both sides agree, or one fails.
    #[test]
    fn reads_every_valid_example() {
        for (file, raw) in examples("valid") {
            let e = Envelope::parse(&raw).unwrap_or_else(|e| panic!("{file}: {e}"));
            e.read().unwrap_or_else(|e| panic!("{file}: {e}"));
        }
    }

    #[test]
    fn refuses_every_invalid_example() {
        for (file, raw) in examples("invalid") {
            let read = Envelope::parse(&raw).and_then(|e| e.read());
            assert!(read.is_err(), "{file} was taken");
        }
    }

    /// What this app writes comes out as the examples have it.
    #[test]
    fn writes_what_it_reads() {
        for (file, raw) in examples("valid") {
            let e = Envelope::parse(&raw).unwrap();
            let back = match e.read().unwrap() {
                Message::Hello(m) => Envelope::hello(&m),
                Message::State(m) => Envelope::state(&m),
                Message::Update(m) => Envelope::update(e.id.clone(), &m),
                _ => continue,
            };
            assert_eq!(back.kind, e.kind, "{file}");
            assert_eq!(back.read().unwrap(), e.read().unwrap(), "{file}");
        }
    }

    #[test]
    fn a_color_with_anything_else_in_it_is_refused() {
        assert!(color("#12ab9F").is_ok());
        for bad in ["12ab9f", "#12ab9", "#12ab9f;", "#12ab9é", "red"] {
            assert!(color(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_time_is_in_the_format_of_the_contract() {
        let ts = Envelope::state(&State {
            printers: vec![],
            jobs: vec![],
        })
        .ts;
        assert!(ts.ends_with('Z') && ts.contains('T'), "{ts}");
    }
}
