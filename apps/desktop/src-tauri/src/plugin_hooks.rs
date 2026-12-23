//! Asks plugins for their part of a slice. The engine runs here and the
//! plugin's code in the window's sandbox, so each question waits in a box the
//! window empties: an event says there is one, the window takes the bytes and
//! brings the answer back.

use crate::workspace::AppError;
use brixell_core::engine::{CancelToken, SliceJob};
use brixell_core::layer_hook::{ChangedLayer, Hook, LayerHook, PlannedLayer, PrintInfo};
use brixell_plugins::guard::{self, Limits};
use brixell_plugins::manifest::HookKind;
use brixell_plugins::store::Store;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::sync::mpsc::{Receiver, RecvTimeoutError, SyncSender, sync_channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// A plugin that does not answer in this time is stuck.
const PATIENCE: Duration = Duration::from_secs(60);
const ASK_EVENT: &str = "brixell://plugin-ask";

type Answer = Result<Vec<u8>, String>;

struct Waiting {
    question: Option<Vec<u8>>,
    answer: SyncSender<Answer>,
}

/// Questions waiting for the window.
#[derive(Default)]
pub struct Asks {
    next: u64,
    waiting: HashMap<u64, Waiting>,
}

impl Asks {
    fn put(&mut self, question: Vec<u8>) -> (u64, Receiver<Answer>) {
        let (tx, rx) = sync_channel(1);
        self.next += 1;
        self.waiting.insert(
            self.next,
            Waiting {
                question: Some(question),
                answer: tx,
            },
        );
        (self.next, rx)
    }

    pub fn take(&mut self, call: u64) -> Option<Vec<u8>> {
        self.waiting.get_mut(&call)?.question.take()
    }

    pub fn answer(&mut self, call: u64, answer: Answer) {
        if let Some(w) = self.waiting.remove(&call) {
            // Nobody is waiting any more after a cancel.
            let _ = w.answer.try_send(answer);
        }
    }
}

pub type SharedAsks = Arc<Mutex<Asks>>;

pub fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// What the window is told about a question.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Ask<'a> {
    call: u64,
    plugin: &'a str,
    kind: &'a str,
    mode: Option<&'a str>,
}

/// How a question reaches the window; tests answer without one.
pub trait Window: Send + Sync {
    fn tell(&self, call: u64, plugin: &str, kind: &str, mode: Option<&str>) -> Result<(), String>;
}

impl Window for AppHandle {
    fn tell(&self, call: u64, plugin: &str, kind: &str, mode: Option<&str>) -> Result<(), String> {
        let ask = Ask {
            call,
            plugin,
            kind,
            mode,
        };
        self.emit(ASK_EVENT, ask).map_err(|e| e.to_string())
    }
}

/// The way to one plugin's code.
#[derive(Clone)]
struct Line {
    window: Arc<dyn Window>,
    asks: SharedAsks,
    plugin: String,
    name: String,
}

impl Line {
    fn ask(
        &self,
        kind: &str,
        mode: Option<&str>,
        question: Vec<u8>,
        cancel: &CancelToken,
    ) -> Result<Vec<u8>, String> {
        let (call, answer) = lock(&self.asks).put(question);
        self.window.tell(call, &self.plugin, kind, mode)?;
        let since = Instant::now();
        let said = loop {
            match answer.recv_timeout(Duration::from_millis(50)) {
                Ok(a) => break a,
                Err(RecvTimeoutError::Disconnected) => break Err("it closed".into()),
                Err(RecvTimeoutError::Timeout) if cancel.is_cancelled() => {
                    break Err("cancelled".into());
                }
                Err(RecvTimeoutError::Timeout) if since.elapsed() > PATIENCE => {
                    break Err("it took more than 60 seconds".into());
                }
                Err(RecvTimeoutError::Timeout) => {}
            }
        };
        lock(&self.asks).waiting.remove(&call);
        said.map_err(|e| format!("{}: {e}", self.name))
    }
}

/// A print mode that changes the planned lines.
struct Mode {
    line: Line,
    mode: String,
    key: String,
}

#[derive(Serialize)]
struct Question<'a> {
    print: &'a PrintInfo,
    layers: Vec<PlannedLayer>,
}

impl LayerHook for Mode {
    fn key(&self) -> String {
        self.key.clone()
    }

    fn change(
        &self,
        info: &PrintInfo,
        layers: Vec<PlannedLayer>,
        cancel: &CancelToken,
    ) -> Result<Vec<ChangedLayer>, String> {
        let question = serde_json::to_vec(&Question {
            print: info,
            layers,
        })
        .map_err(|e| e.to_string())?;
        let answer = self
            .line
            .ask("layers", Some(&self.mode), question, cancel)?;
        serde_json::from_slice(&answer).map_err(|e| format!("{}: {e}", self.line.name))
    }
}

/// A plugin that changes the finished G-code.
pub struct GcodeStep {
    line: Line,
    key: String,
}

/// What the active plugins do to a slice.
#[derive(Default)]
pub struct Steps {
    pub layers: Vec<Hook>,
    pub gcode: Vec<GcodeStep>,
}

impl Steps {
    /// Tells two slices apart: which plugins change the G-code, and how.
    pub fn key(&self) -> Vec<&str> {
        self.gcode.iter().map(|g| g.key.as_str()).collect()
    }
}

/// The steps of every active plugin: official ones first, then by name.
pub fn steps(store: &Store, window: &Arc<dyn Window>, asks: &SharedAsks) -> Steps {
    let mut out = Steps::default();
    let mut plugins = store.list().0;
    plugins.sort_by(|a, b| (!a.official, &a.manifest.id).cmp(&(!b.official, &b.manifest.id)));
    for p in plugins.iter().filter(|p| p.enabled) {
        let m = &p.manifest;
        let Ok(print) = store.package(&m.id).and_then(|pack| pack.fingerprint()) else {
            continue;
        };
        let line = Line {
            window: Arc::clone(window),
            asks: Arc::clone(asks),
            plugin: m.id.clone(),
            name: m.name.clone(),
        };
        let how = format!("{}@{print} {}", m.id, Value::Object(p.settings.clone()));
        for mode in &m.contributes.print_modes {
            if mode.layers && p.modes.contains(&mode.id) {
                out.layers.push(Hook(Arc::new(Mode {
                    line: line.clone(),
                    mode: mode.id.clone(),
                    key: format!("{how} {}", mode.id),
                })));
            }
        }
        if m.contributes.hooks.contains(&HookKind::Gcode) {
            out.gcode.push(GcodeStep { line, key: how });
        }
    }
    out
}

/// What the plate's printer and filaments allow in new G-code.
pub fn limits(job: &SliceJob) -> Limits {
    fn numbers(v: Option<&Value>) -> Vec<f64> {
        let one = |v: &Value| match v {
            Value::Number(n) => n.as_f64(),
            Value::String(s) => s.trim().parse().ok(),
            _ => None,
        };
        match v {
            Some(Value::Array(a)) => a.iter().filter_map(one).collect(),
            Some(v) => one(v).into_iter().collect(),
            None => Vec::new(),
        }
    }
    let highest = |matches: &dyn Fn(&str) -> bool| {
        job.filaments
            .iter()
            .flatten()
            .filter(|(k, _)| matches(k))
            .flat_map(|(_, v)| numbers(Some(v)))
            .fold(0.0f64, f64::max)
    };
    let nozzle = highest(&|k| k.starts_with("nozzle_temperature") && !k.ends_with("_low"));
    let bed = highest(&|k| k.contains("plate_temp"));
    let chamber = highest(&|k| k == "chamber_temperature");
    let corners: Vec<(f64, f64)> = job
        .machine
        .get("printable_area")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|p| {
            let (x, y) = p.as_str()?.split_once('x')?;
            Some((x.trim().parse().ok()?, y.trim().parse().ok()?))
        })
        .collect();
    let side = |f: fn(f64, f64) -> f64, start: f64, y: bool| {
        corners
            .iter()
            .map(|c| if y { c.1 } else { c.0 })
            .fold(start, f)
    };
    let area = if corners.is_empty() {
        [0.0, 0.0, 0.0, 0.0]
    } else {
        [
            side(f64::min, f64::INFINITY, false),
            side(f64::min, f64::INFINITY, true),
            side(f64::max, f64::NEG_INFINITY, false),
            side(f64::max, f64::NEG_INFINITY, true),
        ]
    };
    Limits {
        nozzle,
        bed,
        chamber,
        area,
        height: numbers(job.machine.get("printable_height"))
            .first()
            .copied()
            .unwrap_or(0.0),
    }
}

/// Runs the G-code of a slice through every plugin that changes it.
pub fn change_gcode(
    steps: &[GcodeStep],
    path: &Path,
    limits: &Limits,
    cancel: &CancelToken,
) -> Result<(), AppError> {
    let failed = |e: &dyn std::fmt::Display| AppError::new("sliceFailed", e.to_string());
    let mut text = std::fs::read_to_string(path).map_err(|e| failed(&e))?;
    for step in steps {
        let answer = step
            .line
            .ask("gcode", None, text.clone().into_bytes(), cancel)
            .map_err(|e| {
                if cancel.is_cancelled() {
                    AppError::new("cancelled", "cancelled")
                } else {
                    AppError::new("pluginHook", e)
                }
            })?;
        // Nothing back means nothing to change.
        if answer.is_empty() {
            continue;
        }
        let changed = String::from_utf8(answer).map_err(|e| failed(&e))?;
        guard::check(&text, &changed, limits)
            .map_err(|e| AppError::new("pluginGcode", format!("{}: {e}", step.line.name)))?;
        text = changed;
    }
    std::fs::write(path, text).map_err(|e| failed(&e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use brixell_core::engine::{PlacedObject, SliceError};
    use brixell_engine::BrixellEngine;
    use serde_json::json;

    /// Plays the window: answers each question with a function.
    struct Fake<F> {
        asks: SharedAsks,
        reply: F,
    }

    impl<F> Window for Fake<F>
    where
        F: Fn(&str, Vec<u8>) -> Option<Answer> + Send + Sync + Clone + 'static,
    {
        fn tell(&self, call: u64, _: &str, kind: &str, _: Option<&str>) -> Result<(), String> {
            let (asks, reply, kind) = (Arc::clone(&self.asks), self.reply.clone(), kind.to_owned());
            std::thread::spawn(move || {
                let question = lock(&asks).take(call).expect("the question is there");
                if let Some(a) = reply(&kind, question) {
                    lock(&asks).answer(call, a);
                }
            });
            Ok(())
        }
    }

    fn store(dir: &Path) -> Store {
        let p = dir.join("bundled/wavy");
        std::fs::create_dir_all(&p).unwrap();
        let manifest = json!({
            "manifestVersion": 1, "id": "wavy", "name": "Wavy", "version": "1.0.0",
            "description": "Prints with waves.", "author": { "name": "Ana" }, "license": "MIT",
            "permissions": ["toolpaths", "gcode"],
            "contributes": {
                "printModes": [{ "id": "waves", "name": "Waves", "description": "Walls with waves.", "layers": true }],
                "hooks": ["gcode"]
            },
            "settings": [{ "key": "size", "type": "number", "label": "Size", "default": 1 }]
        });
        std::fs::write(p.join("plugin.json"), manifest.to_string()).unwrap();
        std::fs::write(p.join("main.js"), "1").unwrap();
        Store::open(dir.join("data"), &dir.join("bundled"), "0.3.0")
    }

    fn steps_with<F>(store: &Store, reply: F) -> Steps
    where
        F: Fn(&str, Vec<u8>) -> Option<Answer> + Send + Sync + Clone + 'static,
    {
        let asks = SharedAsks::default();
        let window: Arc<dyn Window> = Arc::new(Fake {
            asks: Arc::clone(&asks),
            reply,
        });
        steps(store, &window, &asks)
    }

    fn job(dir: &Path) -> SliceJob {
        let read = |kind: &str, name: &str| {
            let path = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../../resources/profiles/anycubic-kobra-4")
                .join(kind)
                .join(format!("{name}.json"));
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
        };
        let mesh = brixell_mesh::Primitive::Cube.mesh(10.0);
        let mut t = brixell_mesh::Transform::IDENTITY;
        (t.m[0][3], t.m[1][3]) = (120.0, 120.0);
        t.m[2][3] = -mesh.bounds().unwrap().min.z;
        SliceJob {
            objects: vec![PlacedObject {
                name: "cube".into(),
                mesh: mesh.transformed(&t),
                filament: 1,
                extras: Default::default(),
            }],
            machine: read("machine", "Anycubic Kobra 4 0.4 nozzle"),
            process: read("process", "0.20mm Standard @Anycubic Kobra 4 0.4 nozzle"),
            filaments: vec![read(
                "filament",
                "Anycubic PLA @Anycubic Kobra 4 0.4 nozzle",
            )],
            work_dir: dir.to_owned(),
            plate: Default::default(),
        }
    }

    #[test]
    fn a_mode_changes_the_print_only_when_it_is_on() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = store(dir.path());
        let reply = |_: &str, q: Vec<u8>| {
            let q: Value = serde_json::from_slice(&q).unwrap();
            let changed: Vec<Value> = q["layers"]
                .as_array()
                .unwrap()
                .iter()
                .map(|l| {
                    let paths: Vec<&Value> = l["paths"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .filter(|p| p["feature"] != "sparseInfill")
                        .collect();
                    json!({ "index": l["index"], "paths": paths })
                })
                .collect();
            Some(Ok(json!(changed).to_string().into_bytes()))
        };
        assert!(steps_with(&store, reply).layers.is_empty());
        store.set_mode("wavy", "waves", true).unwrap();
        let mut job = job(dir.path());
        job.plate.hooks = steps_with(&store, reply).layers;
        let (text, _) = BrixellEngine::new()
            .slice_to_string(&job, &CancelToken::default())
            .unwrap();
        assert!(!text.contains(";TYPE:Sparse infill"));
        // Another setting is another print.
        let key = |s: &Store| format!("{:?}", steps_with(s, reply).layers);
        let before = key(&store);
        store
            .set_settings("wavy", json!({ "size": 2 }).as_object().unwrap().clone())
            .unwrap();
        assert_ne!(before, key(&store));
    }

    #[test]
    fn a_plugin_that_fails_or_hangs_never_blocks_the_slice() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = store(dir.path());
        store.set_mode("wavy", "waves", true).unwrap();
        let mut job = job(dir.path());
        job.plate.hooks =
            steps_with(&store, |_: &str, _| Some(Err("x is not defined".into()))).layers;
        let err = BrixellEngine::new().slice_to_string(&job, &CancelToken::default());
        assert!(
            matches!(&err, Err(SliceError::Hook(e)) if e == "Wavy: x is not defined"),
            "{:?}",
            err.err()
        );
        job.plate.hooks = steps_with(&store, |_: &str, _| None).layers;
        let cancel = CancelToken::default();
        let stop = cancel.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(200));
            stop.cancel();
        });
        let err = BrixellEngine::new().slice_to_string(&job, &cancel);
        assert!(matches!(err, Err(SliceError::Cancelled)));
    }

    #[test]
    fn changed_gcode_goes_through_the_guard() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(dir.path());
        let job = job(dir.path());
        let limits = limits(&job);
        assert_eq!((limits.nozzle, limits.bed), (230.0, 60.0));
        assert!(
            limits.area[2] >= 200.0 && limits.height >= 200.0,
            "{limits:?}"
        );
        let (text, _) = BrixellEngine::new()
            .slice_to_string(&job, &CancelToken::default())
            .unwrap();
        let path = dir.path().join("a.gcode");
        let run = |add: &'static str| {
            std::fs::write(&path, &text).unwrap();
            let steps = steps_with(&store, move |_: &str, q| {
                let text = String::from_utf8(q).unwrap();
                Some(Ok(if add.is_empty() {
                    Vec::new()
                } else {
                    format!("{text}{add}\n").into_bytes()
                }))
            });
            let r = change_gcode(&steps.gcode, &path, &limits, &CancelToken::default());
            (r, std::fs::read_to_string(&path).unwrap())
        };
        assert_eq!(run(""), (Ok(()), text.clone()));
        assert_eq!(run("M117 Done"), (Ok(()), format!("{text}M117 Done\n")));
        let (r, left) = run("M104 S400");
        assert_eq!(r.unwrap_err().code, "pluginGcode");
        assert_eq!(left, text, "the good G-code stays");
    }
}
