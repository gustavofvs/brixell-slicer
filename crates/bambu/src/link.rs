//! One printer: a task that stays connected, keeps its state and gives it
//! orders. Connecting again after a fall is its own business.

use crate::models::Model;
use crate::orders::{self, Order};
use crate::state::{Report, Tray};
use crate::view::{Control, Detail, Fans, Job, Printer, Slot};
use crate::{BambuError, Result};
use brixell_plugins::endpoint::Endpoint;
use brixell_plugins::manifest::Protocol;
use brixell_plugins::mqtt::{self, Message};
use brixell_plugins::tls;
use rustls::pki_types::ServerName;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::{mpsc, oneshot, watch};
use tokio_rustls::TlsConnector;

pub(crate) const USER: &str = "bblp";
/// How long a printer may take to confirm an order.
const CONFIRM: Duration = Duration::from_secs(5);
/// Silence after a good login means nobody has that serial number.
const FIRST_WORD: Duration = Duration::from_secs(12);
/// What printers answer to an order that is not signed.
const NOT_SIGNED: i64 = 84_033_543;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ports {
    pub mqtt: u16,
    pub ftps: u16,
    pub jpeg: u16,
    pub rtsp: u16,
}

impl Default for Ports {
    fn default() -> Self {
        Self {
            mqtt: 8883,
            ftps: 990,
            jpeg: 6000,
            rtsp: 322,
        }
    }
}

/// The certificates seen, one for each service of the printer.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct Pins {
    pub mqtt: Option<String>,
    pub ftps: Option<String>,
    pub camera: Option<String>,
}

/// Where a printer is and how to get in.
#[derive(Clone)]
pub struct Access {
    pub host: String,
    pub serial: String,
    /// The access code on the printer's screen.
    pub code: String,
    pub model: &'static Model,
    pub ports: Ports,
    pub pins: Pins,
}

impl std::fmt::Debug for Access {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Access({} {})", self.model.code, self.host)
    }
}

impl Access {
    pub(crate) fn endpoint(&self, protocol: Protocol, port: u16) -> Endpoint {
        Endpoint {
            protocol,
            host: self.host.clone(),
            port,
            headers: Default::default(),
            username: USER.into(),
            password: self.code.clone(),
            self_signed: true,
            device: true,
            subscribe: vec![format!("device/{}/report", self.serial)],
            publish: vec![format!("device/{}/request", self.serial)],
        }
    }
}

/// The serial number in the certificate of the printer at an address, and
/// the mark of that certificate. Needs no code.
pub async fn identify(host: &str, port: u16) -> Result<(Option<String>, Option<String>)> {
    let to = Endpoint {
        protocol: Protocol::Mqtts,
        host: host.into(),
        port,
        headers: Default::default(),
        username: String::new(),
        password: String::new(),
        self_signed: true,
        device: true,
        subscribe: Vec::new(),
        publish: Vec::new(),
    };
    let tcp = to.connect().await?;
    let (config, pin) = tls::device(None);
    let _open = secure(host, tcp, config).await?;
    Ok((pin.name().filter(|n| is_serial(n)), pin.seen()))
}

pub(crate) async fn secure(
    host: &str,
    tcp: tokio::net::TcpStream,
    config: Arc<rustls::ClientConfig>,
) -> Result<tokio_rustls::client::TlsStream<tokio::net::TcpStream>> {
    let offline = |e: &dyn std::fmt::Display| BambuError::Offline(e.to_string());
    let name =
        ServerName::try_from(host.trim_matches(['[', ']']).to_owned()).map_err(|e| offline(&e))?;
    tokio::time::timeout(
        Duration::from_secs(10),
        TlsConnector::from(config).connect(name, tcp),
    )
    .await
    .map_err(|_| offline(&"no answer"))?
    .map_err(|e| offline(&e))
}

/// Serial numbers are 15 capital letters and digits. They go in the topic,
/// so nothing else may pass.
pub fn is_serial(s: &str) -> bool {
    (10..=24).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
}

struct Ask {
    order: Order,
    reply: oneshot::Sender<Result<Value>>,
}

#[derive(Default)]
struct Now {
    report: Report,
    online: bool,
    problem: Option<BambuError>,
    /// What the answers to orders showed, on this connection.
    obeys: Option<bool>,
    pins: Pins,
}

struct Shared {
    access: Access,
    now: Mutex<Now>,
    changed: watch::Sender<u64>,
}

impl Shared {
    fn now(&self) -> MutexGuard<'_, Now> {
        self.now.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn tell(&self) {
        self.changed.send_modify(|n| *n += 1);
    }
}

pub struct Link {
    shared: Arc<Shared>,
    asks: mpsc::Sender<Ask>,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Link {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Link {
    /// Starts connecting. Has to be called inside a Tokio runtime.
    pub fn open(access: Access) -> Self {
        let pins = access.pins.clone();
        let shared = Arc::new(Shared {
            access,
            now: Mutex::new(Now {
                pins,
                ..Now::default()
            }),
            changed: watch::Sender::new(0),
        });
        let (asks, orders) = mpsc::channel(16);
        let task = tokio::spawn(keep(Arc::clone(&shared), orders));
        Self { shared, asks, task }
    }

    pub fn access(&self) -> &Access {
        &self.shared.access
    }

    /// Certificates to remember.
    pub fn pins(&self) -> Pins {
        self.shared.now().pins.clone()
    }

    pub(crate) fn remember(&self, change: impl FnOnce(&mut Pins)) {
        change(&mut self.shared.now().pins);
    }

    /// Waits for the first news: the state, or why there is none.
    pub async fn ready(&self, at_most: Duration) -> Result<()> {
        self.until(at_most, |n| {
            (n.online && n.report.known()) || n.problem.is_some()
        })
        .await;
        let n = self.shared.now();
        match &n.problem {
            Some(p) => Err(p.clone()),
            None if n.online && n.report.known() => Ok(()),
            None => Err(BambuError::Offline("no answer".into())),
        }
    }

    async fn until(&self, at_most: Duration, done: impl Fn(&Now) -> bool) {
        let mut news = self.shared.changed.subscribe();
        let wait = async {
            while !done(&self.shared.now()) {
                if news.changed().await.is_err() {
                    break;
                }
            }
        };
        let _ = tokio::time::timeout(at_most, wait).await;
    }

    pub fn online(&self) -> bool {
        self.shared.now().online
    }

    pub fn control(&self) -> Control {
        control(&self.shared.now())
    }

    fn printer(&self, now: &Now, id: i64, name: &str) -> Printer {
        Printer {
            id,
            name: name.to_owned(),
            model: self.shared.access.model.name.to_owned(),
            online: now.online && now.report.known(),
            busy: now.online && now.report.working(),
        }
    }

    pub fn summary(&self, id: i64, name: &str) -> Printer {
        self.printer(&self.shared.now(), id, name)
    }

    pub fn detail(&self, id: i64, name: &str) -> Detail {
        let now = self.shared.now();
        let a = &self.shared.access;
        now.report.detail(
            a.model,
            self.printer(&now, id, name),
            &a.serial,
            control(&now),
            now.problem.as_ref().map(|p| p.code().to_owned()),
        )
    }

    pub fn job(&self, id: i64) -> Option<Job> {
        let seconds = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_secs());
        let seconds = i64::try_from(seconds).unwrap_or(0);
        let now = self.shared.now();
        if !now.online {
            return None;
        }
        now.report.job(self.shared.access.model, id, seconds)
    }

    /// Marks the last print of a printer that is on and free.
    pub fn idle(&self) -> Result<i64> {
        let n = self.shared.now();
        if !n.online || !n.report.known() {
            return Err(n
                .problem
                .clone()
                .unwrap_or(BambuError::Offline("not connected".into())));
        }
        if n.report.working() {
            return Err(BambuError::Busy);
        }
        Ok(n.report.stamp())
    }

    pub fn fans(&self) -> Fans {
        self.shared.now().report.fans(self.shared.access.model)
    }

    /// The slots as the app numbers them, with the nozzle each one feeds.
    pub fn trays(&self) -> Vec<(Tray, Slot, Option<u8>)> {
        self.shared.now().report.trays(self.shared.access.model)
    }

    pub fn active_nozzle(&self) -> u8 {
        self.shared.now().report.active_nozzle()
    }

    pub fn paused(&self) -> bool {
        self.shared.now().report.paused()
    }

    pub fn camera_off(&self) -> bool {
        self.shared
            .now()
            .report
            .camera_off(self.shared.access.model)
    }

    /// Asks for everything again.
    pub async fn refresh(&self) -> Result<()> {
        self.send(orders::push_all()).await.map(drop)
    }

    async fn send(&self, order: Order) -> Result<oneshot::Receiver<Result<Value>>> {
        {
            let n = self.shared.now();
            if !n.online {
                return Err(n
                    .problem
                    .clone()
                    .unwrap_or(BambuError::Offline("not connected".into())));
            }
        }
        let (reply, answer) = oneshot::channel();
        self.asks
            .send(Ask { order, reply })
            .await
            .map_err(|_| BambuError::Offline("not connected".into()))?;
        Ok(answer)
    }

    /// Gives an order and waits for the printer to take it.
    pub async fn order(&self, order: Order) -> Result<()> {
        let printing = order.to == "print";
        let answer = self.send(order).await?;
        let answer = match tokio::time::timeout(CONFIRM, answer).await {
            Ok(Ok(a)) => a,
            Ok(Err(_)) => Err(BambuError::Offline("the connection fell".into())),
            // Some firmwares refuse by saying nothing.
            Err(_) if self.control() == Control::ReadOnly => Err(BambuError::Locked),
            Err(_) => Err(BambuError::Unconfirmed),
        };
        let r = answer.and_then(|a| judge(&a));
        let obeys = match &r {
            Ok(()) if printing => Some(true),
            Err(BambuError::Locked) => Some(false),
            _ => None,
        };
        if obeys.is_some() {
            self.shared.now().obeys = obeys;
            self.shared.tell();
        }
        r
    }

    pub async fn light(&self, on: bool) -> Result<()> {
        self.order(orders::light(on)).await?;
        if self.shared.access.model.flags_as_numbers {
            // A lamp of its own on the big ones; the others do not have it.
            let _ = self.send(orders::second_light(on)).await;
        }
        Ok(())
    }

    /// Closes the error on the printer's screen.
    pub async fn clear_error(&self) -> Result<()> {
        let (code, subtask) = {
            let n = self.shared.now();
            (n.report.print_error().unwrap_or(0), n.report.subtask_id())
        };
        self.order(orders::clear_error(code, &subtask)).await?;
        let _ = self.send(orders::dismiss(code)).await;
        Ok(())
    }
}

fn control(now: &Now) -> Control {
    match (now.obeys, now.report.signed_orders()) {
        (Some(true), _) | (None, Some(false)) => Control::Full,
        (Some(false), _) | (None, Some(true)) => Control::ReadOnly,
        (None, None) => Control::Unknown,
    }
}

/// Reads the answer to an order.
fn judge(answer: &Value) -> Result<()> {
    let result = answer["result"].as_str().unwrap_or("success");
    if result.eq_ignore_ascii_case("success") {
        return Ok(());
    }
    let reason = answer["reason"].as_str().unwrap_or_default();
    if reason.contains("verify failed")
        || crate::state::int(&answer["err_code"]) == Some(NOT_SIGNED)
    {
        return Err(BambuError::Locked);
    }
    // Free text of the printer: short, or a code.
    let detail = if reason.is_empty() || reason.eq_ignore_ascii_case("success") {
        crate::state::int(&answer["err_code"]).map_or(String::new(), |c| c.to_string())
    } else {
        reason.chars().take(200).collect()
    };
    Err(BambuError::Refused(detail))
}

/// Connects, and connects again when it falls.
async fn keep(shared: Arc<Shared>, mut asks: mpsc::Receiver<Ask>) {
    let mut wait = 3;
    loop {
        let lasted = follow(&shared, &mut asks).await;
        {
            let mut n = shared.now();
            n.online = false;
            n.obeys = None;
            n.report.runs += 1;
            let problem = match lasted {
                Ok(()) => BambuError::Offline("the connection fell".into()),
                Err(e) => e,
            };
            wait = match &problem {
                // Trying again soon changes nothing, and some printers block
                // whoever insists with a wrong code.
                BambuError::Code | BambuError::Certificate | BambuError::Serial => 60,
                // It was working until now.
                _ if n.report.known() && n.problem.is_none() => 3,
                _ => (wait * 2).min(30),
            };
            n.problem = Some(problem);
        }
        shared.tell();
        let nap = tokio::time::sleep(Duration::from_secs(wait));
        tokio::pin!(nap);
        // Whoever asks meanwhile hears no at once.
        loop {
            tokio::select! {
                () = &mut nap => break,
                ask = asks.recv() => match ask {
                    Some(a) => drop(a.reply.send(Err(BambuError::Offline("not connected".into())))),
                    None => return,
                }
            }
        }
    }
}

/// One connection, from the login to the fall.
async fn follow(shared: &Shared, asks: &mut mpsc::Receiver<Ask>) -> Result<()> {
    let a = &shared.access;
    let to = a.endpoint(Protocol::Mqtts, a.ports.mqtt);
    let (tx, mut news) = mpsc::channel(64);
    let known = shared.now().pins.mqtt.clone();
    let (client, seen) = mqtt::connect(&to, known, tx).await?;
    {
        let mut n = shared.now();
        n.pins.mqtt = seen;
        n.online = true;
        // `problem` stays until it says something.
    }
    let topic = &to.publish[0];
    // Numbers of our own, far from the ones the printer counts with.
    let start = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() % 1_000_000_000);
    let mut number = 1_000_000_000 + u64::try_from(start).unwrap_or(0);
    let mut waiting: HashMap<String, oneshot::Sender<Result<Value>>> = HashMap::new();
    for o in [orders::push_all(), orders::versions()] {
        number += 1;
        client.publish(envelope(topic, o, number).1).await?;
    }
    let first = tokio::time::sleep(FIRST_WORD);
    tokio::pin!(first);
    let mut spoke = false;
    loop {
        tokio::select! {
            () = &mut first, if !spoke => return Err(BambuError::Serial),
            ask = asks.recv() => {
                let Some(ask) = ask else { return Ok(()) };
                number += 1;
                let (id, m) = envelope(topic, ask.order, number);
                waiting.retain(|_, w| !w.is_closed());
                waiting.insert(id, ask.reply);
                client.publish(m).await?;
            }
            m = news.recv() => {
                let Some(m) = m else { return Ok(()) };
                let Ok(mut v) = serde_json::from_slice::<Value>(&m.payload) else { continue };
                if let Some((id, answer)) = answer_of(&v)
                    && let Some(w) = waiting.remove(&id)
                {
                    let _ = w.send(Ok(answer));
                }
                let mut n = shared.now();
                if n.report.take(&mut v) && n.report.known() {
                    spoke = true;
                    n.problem = None;
                    drop(n);
                    shared.tell();
                }
            }
        }
    }
}

fn envelope(topic: &str, order: Order, number: u64) -> (String, Message) {
    let id = number.to_string();
    let mut body = order.body;
    body["sequence_id"] = id.clone().into();
    let mut whole = serde_json::json!({ order.to: body });
    if order.to == "system" || order.to == "print" {
        whole["user_id"] = "0".into();
    }
    let message = Message {
        topic: topic.to_owned(),
        payload: whole.to_string().into_bytes(),
    };
    (id, message)
}

/// The number and the content of an answer to an order.
fn answer_of(v: &Value) -> Option<(String, Value)> {
    let (_, body) = v
        .as_object()?
        .iter()
        .find(|(_, b)| b.get("sequence_id").is_some())?;
    if body["command"] == "push_status" {
        return None;
    }
    let id = match &body["sequence_id"] {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => return None,
    };
    Some((id, body.clone()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn understands_a_refusal() {
        assert_eq!(judge(&json!({ "result": "SUCCESS" })), Ok(()));
        for locked in [
            json!({ "result": "failed", "reason": "mqtt message verify failed" }),
            json!({ "result": "failed", "err_code": 84_033_543 }),
        ] {
            assert_eq!(judge(&locked), Err(BambuError::Locked));
        }
        let other = json!({ "result": "fail", "reason": "nozzle too cold" });
        assert_eq!(
            judge(&other),
            Err(BambuError::Refused("nozzle too cold".into()))
        );
    }

    #[test]
    fn only_a_serial_number_goes_in_the_topic() {
        assert!(is_serial("01P00A123456789"));
        for bad in ["", "01p00a123456789", "01P00A/#", "01P00A12345+789"] {
            assert!(!is_serial(bad), "{bad}");
        }
    }
}
