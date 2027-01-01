//! The connection: one WebSocket, kept open and opened again when it falls.

use crate::address::Address;
use crate::journal::{Change, Journal, JournalError};
use crate::protocol::{Command, Envelope, Hello, Message, Printer, Reason, State, Update};
use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use reqwest::{StatusCode, header};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::path::Path;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;
use tokio::sync::{Notify, mpsc};
use tokio_tungstenite::WebSocketStream;
use tokio_tungstenite::tungstenite::handshake::derive_accept_key;
use tokio_tungstenite::tungstenite::protocol::{Role, WebSocketConfig};
use tokio_tungstenite::tungstenite::{Message as Frame, Utf8Bytes};

/// The ERP hangs up after 20 seconds without a word.
const BEAT: Duration = Duration::from_secs(5);
/// Older than this, what is known of a printer is not shown as live.
const FRESH: Duration = Duration::from_secs(90);
const LONGEST_WAIT: Duration = Duration::from_secs(60);
/// The largest message of the contract is far smaller.
const LARGEST_MESSAGE: usize = 1 << 20;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum LinkError {
    #[error("not signed in")]
    SignedOut,
    /// The ERP does not know this account, or the company is not theirs.
    #[error("the ERP refused this account")]
    Refused,
    /// Something answered there, but not an ERP.
    #[error("there is no ERP at this address")]
    NotAnErp,
    #[error("{0}")]
    Network(String),
    #[error("the file is not the one the ERP described")]
    WrongFile,
    #[error("could not save the file: {0}")]
    Disk(String),
}

impl LinkError {
    /// Stable code for the interface to translate.
    pub fn code(&self) -> &'static str {
        match self {
            Self::SignedOut => "erpSignedOut",
            Self::Refused => "erpRefused",
            Self::NotAnErp => "erpNotFound",
            Self::Network(_) => "erpNetwork",
            Self::WrongFile => "erpFile",
            Self::Disk(_) => "erpDisk",
        }
    }
}

fn lost(e: impl std::fmt::Display) -> LinkError {
    LinkError::Network(e.to_string())
}

type Boxed<T> = Pin<Box<dyn Future<Output = T> + Send>>;

/// Gives an access token that is good right now.
pub type TokenSource = Arc<dyn Fn() -> Boxed<Result<String, LinkError>> + Send + Sync>;

/// A company the account works for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Company {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Status {
    Off,
    Connecting,
    Online {
        company: String,
    },
    /// Trying again by itself.
    Waiting {
        code: &'static str,
        detail: String,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    Status(Status),
    /// A job arrived, moved on or was confirmed.
    Jobs,
    Command(Command),
}

/// Who this computer is.
#[derive(Debug, Clone)]
pub struct Device {
    pub id: String,
    pub name: String,
}

/// Requests to one ERP, with the person's sign-in.
#[derive(Clone)]
pub struct Server {
    address: Address,
    http: reqwest::Client,
    token: TokenSource,
}

impl Server {
    pub fn new(address: Address, token: TokenSource) -> Result<Self, LinkError> {
        let http = reqwest::Client::builder()
            .user_agent(format!(
                "{}/{}",
                brixell_core::product::NAME,
                brixell_core::product::VERSION
            ))
            // A WebSocket cannot start on HTTP/2.
            .http1_only()
            .connect_timeout(Duration::from_secs(10))
            // Silence, not length: a large project on a slow line still comes.
            .read_timeout(Duration::from_secs(30))
            // The sign-in goes only where the person said.
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(lost)?;
        Ok(Self {
            address,
            http,
            token,
        })
    }

    async fn get(
        &self,
        path: &str,
        org: &str,
        extra: header::HeaderMap,
    ) -> Result<reqwest::Response, LinkError> {
        let url = self.address.at(path).map_err(lost)?;
        let mut ask = self
            .http
            .get(url)
            .bearer_auth((self.token)().await?)
            .headers(extra);
        if !org.is_empty() {
            ask = ask.header("X-Org-ID", org);
        }
        let answer = ask.send().await.map_err(lost)?;
        match answer.status() {
            s if s.is_success() || s == StatusCode::SWITCHING_PROTOCOLS => Ok(answer),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Err(LinkError::Refused),
            StatusCode::TOO_MANY_REQUESTS => Err(lost(answer.status())),
            s if s.is_server_error() => Err(lost(s)),
            _ => Err(LinkError::NotAnErp),
        }
    }

    /// The companies this account works for.
    pub async fn companies(&self) -> Result<Vec<Company>, LinkError> {
        #[derive(Deserialize)]
        struct Me {
            orgs: Vec<Company>,
        }
        let answer = self.get("/v1/me", "", header::HeaderMap::new()).await?;
        let me: Me = answer.json().await.map_err(|_| LinkError::NotAnErp)?;
        Ok(me.orgs)
    }

    /// Brings a project to `to`, which only exists in the end if the content
    /// is exactly what the ERP described.
    pub async fn download(
        &self,
        org: &str,
        project: &crate::protocol::Project,
        to: &Path,
        mut progress: impl FnMut(u64),
    ) -> Result<(), LinkError> {
        let disk = |e: std::io::Error| LinkError::Disk(e.to_string());
        let answer = self
            .get(&project.path, org, header::HeaderMap::new())
            .await?;
        if answer
            .content_length()
            .is_some_and(|n| n != project.size_bytes)
        {
            return Err(LinkError::WrongFile);
        }
        if let Some(dir) = to.parent() {
            tokio::fs::create_dir_all(dir).await.map_err(disk)?;
        }
        let part = to.with_extension("part");
        let fetch = async {
            let mut file = tokio::fs::File::create(&part).await.map_err(disk)?;
            let mut sum = Sha256::new();
            let mut got = 0u64;
            let mut body = answer.bytes_stream();
            while let Some(piece) = body.next().await {
                let piece = piece.map_err(lost)?;
                got += piece.len() as u64;
                if got > project.size_bytes {
                    return Err(LinkError::WrongFile);
                }
                sum.update(&piece);
                file.write_all(&piece).await.map_err(disk)?;
                progress(got);
            }
            file.flush().await.map_err(disk)?;
            if got < project.size_bytes {
                return Err(lost("the file came cut short"));
            }
            let sum: String = sum.finalize().iter().map(|b| format!("{b:02x}")).collect();
            if sum != project.sha256 {
                return Err(LinkError::WrongFile);
            }
            Ok(())
        };
        let done = fetch.await;
        if done.is_ok() {
            tokio::fs::rename(&part, to).await.map_err(disk)
        } else {
            let _ = tokio::fs::remove_file(&part).await;
            done
        }
    }

    async fn socket(&self, org: &str) -> Result<WebSocketStream<reqwest::Upgraded>, LinkError> {
        // Through the same client as the rest, so proxies and the system's
        // certificates work the same way.
        let key = base64::engine::general_purpose::STANDARD.encode(uuid::Uuid::new_v4().as_bytes());
        let mut extra = header::HeaderMap::new();
        extra.insert(
            header::CONNECTION,
            header::HeaderValue::from_static("Upgrade"),
        );
        extra.insert(
            header::UPGRADE,
            header::HeaderValue::from_static("websocket"),
        );
        extra.insert(
            header::SEC_WEBSOCKET_VERSION,
            header::HeaderValue::from_static("13"),
        );
        extra.insert(header::SEC_WEBSOCKET_KEY, key.parse().map_err(lost)?);
        let answer = self.get("/v1/ws/agent", org, extra).await?;
        let proof = answer.headers().get(header::SEC_WEBSOCKET_ACCEPT);
        if answer.status() != StatusCode::SWITCHING_PROTOCOLS
            || proof.is_none_or(|v| v.as_bytes() != derive_accept_key(key.as_bytes()).as_bytes())
        {
            return Err(LinkError::NotAnErp);
        }
        let io = answer.upgrade().await.map_err(lost)?;
        let limits = WebSocketConfig::default()
            .max_message_size(Some(LARGEST_MESSAGE))
            .max_frame_size(Some(LARGEST_MESSAGE));
        Ok(WebSocketStream::from_raw_socket(io, Role::Client, Some(limits)).await)
    }
}

/// What the connection and the app both touch.
pub struct Shared {
    journal: Mutex<Journal>,
    printers: Mutex<(Option<Instant>, Vec<Printer>)>,
    /// Something to tell the ERP before the next beat.
    news: Notify,
    events: mpsc::UnboundedSender<Event>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Shared {
    pub fn new(journal: Journal) -> (Arc<Self>, mpsc::UnboundedReceiver<Event>) {
        let (events, heard) = mpsc::unbounded_channel();
        let shared = Self {
            journal: Mutex::new(journal),
            printers: Mutex::default(),
            news: Notify::new(),
            events,
        };
        (Arc::new(shared), heard)
    }

    fn tell(&self, event: Event) {
        let _ = self.events.send(event);
    }

    pub fn read<T>(&self, f: impl FnOnce(&Journal) -> T) -> T {
        f(&lock(&self.journal))
    }

    /// Changes the journal and lets both sides know.
    pub fn write<T>(
        &self,
        f: impl FnOnce(&mut Journal) -> Result<T, JournalError>,
    ) -> Result<T, JournalError> {
        let out = f(&mut lock(&self.journal))?;
        self.news.notify_one();
        self.tell(Event::Jobs);
        Ok(out)
    }

    /// The printers as they are now.
    pub fn report(&self, printers: Vec<Printer>) {
        let mut known = lock(&self.printers);
        let same = known.1 == printers;
        *known = (Some(Instant::now()), printers);
        drop(known);
        if !same {
            self.news.notify_one();
        }
    }

    fn printers(&self) -> Vec<Printer> {
        let known = lock(&self.printers);
        let fresh = known.0.is_some_and(|t| t.elapsed() < FRESH);
        known
            .1
            .iter()
            .cloned()
            .map(|p| if fresh { p } else { p.silent() })
            .collect()
    }
}

/// Stays connected until dropped or aborted.
pub async fn run(shared: Arc<Shared>, server: Server, org: Company, device: Device) {
    let mut wait = Duration::ZERO;
    loop {
        shared.tell(Event::Status(Status::Connecting));
        let began = Instant::now();
        let mut welcomed = false;
        let end = talk(&shared, &server, &org, &device, &mut welcomed).await;
        // One that worked for a while starts over soon: the ERP hangs up every
        // half hour to see the sign-in again.
        wait = if welcomed && began.elapsed() > LONGEST_WAIT {
            Duration::from_secs(1)
        } else {
            (wait * 2).clamp(Duration::from_secs(1), LONGEST_WAIT)
        };
        if let Err(e) = end {
            shared.tell(Event::Status(Status::Waiting {
                code: e.code(),
                detail: e.to_string(),
            }));
        }
        // Not all at once when the ERP comes back.
        let spread = u32::from(uuid::Uuid::new_v4().as_bytes()[0]);
        tokio::time::sleep(wait + wait * spread / 1024).await;
    }
}

async fn talk(
    shared: &Shared,
    server: &Server,
    org: &Company,
    device: &Device,
    welcomed: &mut bool,
) -> Result<(), LinkError> {
    let (mut to, mut from) = server.socket(&org.id).await?.split();
    let hello = Envelope::hello(&Hello {
        device_id: device.id.clone(),
        device_name: device.name.clone(),
        os: std::env::consts::OS.to_owned(),
        slicer_version: brixell_core::product::VERSION.to_owned(),
        printers: shared.printers(),
        jobs: shared.read(|j| j.held(&org.id)),
    });
    send(&mut to, &hello).await?;
    let mut beat = tokio::time::interval(BEAT);
    beat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    // Sent on this connection and not confirmed yet.
    let mut sent = HashSet::new();
    let mut heard = Instant::now();
    loop {
        tokio::select! {
            _ = beat.tick() => {
                // A computer that slept finds the line dead without a word.
                if heard.elapsed() > 6 * BEAT {
                    return Err(lost("the ERP went quiet"));
                }
                send_frame(&mut to, Frame::Ping(Default::default())).await?;
                if *welcomed {
                    send(&mut to, &now(shared, &org.id)).await?;
                }
            }
            () = shared.news.notified(), if *welcomed => {
                send(&mut to, &now(shared, &org.id)).await?;
            }
            frame = from.next() => {
                let frame = frame.ok_or_else(|| lost("the ERP hung up"))?.map_err(lost)?;
                heard = Instant::now();
                let text = match frame {
                    Frame::Text(text) => text,
                    Frame::Close(_) => return Err(lost("the ERP hung up")),
                    _ => continue,
                };
                if let Some(answer) = hear(shared, org, &text, welcomed)? {
                    send(&mut to, &answer).await?;
                }
            }
        }
        if *welcomed {
            for (id, update) in shared.read(|j| j.outbox(&org.id)) {
                if sent.insert(id.clone()) {
                    send(&mut to, &Envelope::update(id, &update)).await?;
                }
            }
        }
    }
}

fn now(shared: &Shared, org: &str) -> Envelope {
    Envelope::state(&State {
        printers: shared.printers(),
        jobs: shared.read(|j| j.held(org)),
    })
}

type Out = futures_util::stream::SplitSink<WebSocketStream<reqwest::Upgraded>, Frame>;

async fn send(to: &mut Out, e: &Envelope) -> Result<(), LinkError> {
    let text = serde_json::to_string(e).map_err(lost)?;
    send_frame(to, Frame::Text(Utf8Bytes::from(text))).await
}

async fn send_frame(to: &mut Out, frame: Frame) -> Result<(), LinkError> {
    tokio::time::timeout(Duration::from_secs(10), to.send(frame))
        .await
        .map_err(|_| lost("the ERP is not listening"))?
        .map_err(lost)
}

/// Deals with one message; what it gives back is the answer.
fn hear(
    shared: &Shared,
    org: &Company,
    text: &str,
    welcomed: &mut bool,
) -> Result<Option<Envelope>, LinkError> {
    // A newer ERP may say more than this version knows: that is skipped.
    let Ok(envelope) = Envelope::parse(text) else {
        return Ok(None);
    };
    let message = match envelope.read() {
        Ok(m) => m,
        Err(_) => return Ok(unreadable(&envelope)),
    };
    let disk = |e: JournalError| LinkError::Disk(e.to_string());
    match message {
        Message::Welcome(w) => {
            if w.org_id != org.id {
                return Err(LinkError::Refused);
            }
            *welcomed = true;
            shared.tell(Event::Status(Status::Online {
                company: w.org_name,
            }));
            shared.news.notify_one();
        }
        Message::Error(p) => {
            return Err(lost(format!("{}: {}", p.code, p.message)));
        }
        // Nothing counts before the ERP says which company this is.
        _ if !*welcomed => {}
        Message::Ack(id) => shared.write(|j| j.confirmed(&id)).map_err(disk)?,
        Message::Dispatch(d) => {
            let id = d.job_id.clone();
            if !shared.write(|j| j.accept(&org.id, *d)).map_err(disk)?
                && shared.read(|j| j.find(&id).is_some_and(|j| j.org != org.id))
            {
                return Ok(Some(refusal(&id)));
            }
        }
        Message::Cancel(id) => match shared.write(|j| j.cancel(&id)) {
            Ok(_) | Err(JournalError::Unknown) => {}
            Err(e) => return Err(disk(e)),
        },
        Message::Command(c) => shared.tell(Event::Command(c)),
        // Only this side says these.
        Message::Hello(_) | Message::State(_) | Message::Update(_) => {}
    }
    Ok(None)
}

/// A job that cannot be read would be sent again forever: say no to it.
fn unreadable(envelope: &Envelope) -> Option<Envelope> {
    let id = envelope.payload.get("job_id")?.as_str()?;
    (envelope.kind == "job.dispatch" && !id.is_empty() && id.len() <= 128).then(|| refusal(id))
}

fn refusal(job: &str) -> Envelope {
    Envelope::update(
        uuid::Uuid::new_v4().to_string(),
        &Update {
            job_id: job.to_owned(),
            seq: 1,
            state: Change::refused(Reason::Other).state,
            reason: Some(Reason::Other),
            note: None,
            used_pct: None,
            seconds: None,
            filaments: Vec::new(),
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::journal::tests::order;
    use crate::protocol::{JobState, PrinterState, Project};
    use serde_json::json;
    use tokio::io::AsyncReadExt;
    use tokio::net::{TcpListener, TcpStream};
    use tokio_tungstenite::accept_async;

    type Agent = WebSocketStream<TcpStream>;

    fn token() -> TokenSource {
        Arc::new(|| Box::pin(async { Ok("secret".to_owned()) }))
    }

    fn company() -> Company {
        Company {
            id: "org".into(),
            name: "Shop".into(),
        }
    }

    async fn listen() -> (TcpListener, Server) {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = Address::parse(&l.local_addr().unwrap().to_string()).unwrap();
        (l, Server::new(at, token()).unwrap())
    }

    async fn say(agent: &mut Agent, kind: &str, payload: serde_json::Value) {
        let e = json!({"v": 1, "id": "s", "type": kind, "ts": "2027-01-01T00:00:00Z", "payload": payload});
        agent.send(Frame::text(e.to_string())).await.unwrap();
    }

    /// The next message that `want` takes.
    async fn hear_until<T>(agent: &mut Agent, want: impl Fn(&str, Message) -> Option<T>) -> T {
        let wait = async {
            loop {
                if let Frame::Text(t) = agent.next().await.unwrap().unwrap() {
                    let e = Envelope::parse(&t).unwrap();
                    if let Some(found) = want(&e.id, e.read().unwrap()) {
                        return found;
                    }
                }
            }
        };
        tokio::time::timeout(Duration::from_secs(8), wait)
            .await
            .expect("said nothing")
    }

    async fn greet(l: &TcpListener, org: &str) -> (Agent, Hello) {
        let (io, _) = l.accept().await.unwrap();
        let mut agent = accept_async(io).await.unwrap();
        let hello = hear_until(&mut agent, |_, m| match m {
            Message::Hello(h) => Some(h),
            _ => None,
        })
        .await;
        say(
            &mut agent,
            "server.welcome",
            json!({"org_id": org, "org_name": "Shop"}),
        )
        .await;
        (agent, hello)
    }

    fn update(id: &str, m: Message) -> Option<(String, Update)> {
        match m {
            Message::Update(u) => Some((id.to_owned(), u)),
            _ => None,
        }
    }

    #[tokio::test]
    async fn a_job_survives_a_cut_and_is_taken_once() {
        let dir = tempfile::tempdir().unwrap();
        let (shared, _heard) = Shared::new(Journal::open(dir.path().join("jobs.json")));
        let (l, server) = listen().await;
        let device = Device {
            id: "pc".into(),
            name: "PC".into(),
        };
        let link = tokio::spawn(run(shared.clone(), server, company(), device));

        let (mut agent, hello) = greet(&l, "org").await;
        assert!(hello.jobs.is_empty());
        say(&mut agent, "job.dispatch", json!(order("a"))).await;
        let (first, u) = hear_until(&mut agent, update).await;
        assert_eq!((u.state, u.seq), (JobState::Accepted, 1));
        shared
            .write(|j| j.advance("a", Change::to(JobState::Printing)))
            .unwrap();
        let (_, u) = hear_until(&mut agent, update).await;
        assert_eq!((u.state, u.seq), (JobState::Printing, 2));
        // Falls before confirming anything.
        drop(agent);

        let (mut agent, hello) = greet(&l, "org").await;
        assert_eq!(hello.jobs.len(), 1);
        say(&mut agent, "job.dispatch", json!(order("a"))).await;
        let (again, u) = hear_until(&mut agent, update).await;
        assert_eq!((&again, u.seq), (&first, 1));
        say(&mut agent, "server.ack", json!({"id": again})).await;
        let (second, u) = hear_until(&mut agent, update).await;
        assert_eq!(u.seq, 2);
        say(&mut agent, "server.ack", json!({"id": second})).await;
        tokio::time::timeout(Duration::from_secs(5), async {
            while !shared.read(|j| j.outbox("org").is_empty()) {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap();
        assert_eq!(shared.read(|j| j.jobs().len()), 1);
        link.abort();
    }

    #[tokio::test]
    async fn another_company_hears_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let (shared, mut heard) = Shared::new(Journal::open(dir.path().join("jobs.json")));
        shared.write(|j| j.accept("another", order("x"))).unwrap();
        let (l, server) = listen().await;
        let device = Device {
            id: "pc".into(),
            name: "PC".into(),
        };
        let link = tokio::spawn(run(shared.clone(), server, company(), device));
        let (mut agent, hello) = greet(&l, "wrong").await;
        assert!(hello.jobs.is_empty());
        let _ = agent.send(Frame::text("{}")).await;
        let code = loop {
            if let Event::Status(Status::Waiting { code, .. }) = heard.recv().await.unwrap() {
                break code;
            }
        };
        assert_eq!(code, "erpRefused");
        link.abort();
    }

    #[tokio::test]
    async fn a_job_it_cannot_read_gets_a_no() {
        let dir = tempfile::tempdir().unwrap();
        let (shared, _heard) = Shared::new(Journal::open(dir.path().join("jobs.json")));
        let (l, server) = listen().await;
        let device = Device {
            id: "pc".into(),
            name: "PC".into(),
        };
        let link = tokio::spawn(run(shared.clone(), server, company(), device));
        let (mut agent, _) = greet(&l, "org").await;
        let mut odd = json!(order("a"));
        odd["project"]["path"] = json!("https://evil.example/x");
        say(&mut agent, "job.dispatch", odd).await;
        let (_, u) = hear_until(&mut agent, update).await;
        assert_eq!(
            (u.state, u.reason),
            (JobState::Refused, Some(Reason::Other))
        );
        assert!(shared.read(|j| j.jobs().is_empty()));
        link.abort();
    }

    #[test]
    fn a_printer_without_news_is_offline() {
        let dir = tempfile::tempdir().unwrap();
        let (shared, _heard) = Shared::new(Journal::open(dir.path().join("jobs.json")));
        let raw = include_str!("../contract/examples/valid/state.json");
        let Message::State(s) = Envelope::parse(raw).unwrap().read().unwrap() else {
            panic!("not a state");
        };
        shared.report(s.printers.clone());
        assert_eq!(shared.printers(), s.printers);
        lock(&shared.printers).0 = Instant::now().checked_sub(FRESH);
        let old = &shared.printers()[0];
        assert_eq!((old.state, old.progress_pct), (PrinterState::Offline, None));
    }

    /// Answers one request with `body`.
    async fn serve(l: &TcpListener, body: &[u8]) -> String {
        let (mut io, _) = l.accept().await.unwrap();
        let mut asked = vec![0; 4096];
        let n = io.read(&mut asked).await.unwrap();
        let head = format!(
            "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
            body.len()
        );
        io.write_all(head.as_bytes()).await.unwrap();
        io.write_all(body).await.unwrap();
        String::from_utf8_lossy(&asked[..n]).to_lowercase()
    }

    #[tokio::test]
    async fn only_the_file_that_was_described_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let to = dir.path().join("erp/a.3mf");
        let (l, server) = listen().await;
        let mut project = Project {
            path: "/v1/files/1".into(),
            name: "a.3mf".into(),
            // sha256 of "abc".
            sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".into(),
            size_bytes: 3,
        };
        let (asked, got) = tokio::join!(
            serve(&l, b"abc"),
            server.download("org", &project, &to, |_| ())
        );
        got.unwrap();
        assert_eq!(std::fs::read(&to).unwrap(), b"abc");
        assert!(asked.contains("authorization: bearer secret") && asked.contains("x-org-id: org"));

        std::fs::remove_file(&to).unwrap();
        for (body, size) in [(&b"abd"[..], 3), (b"abcd", 3), (b"ab", 3)] {
            project.size_bytes = size;
            let (_, got) = tokio::join!(
                serve(&l, body),
                server.download("org", &project, &to, |_| ())
            );
            assert_eq!(got, Err(LinkError::WrongFile));
            assert_eq!(
                std::fs::read_dir(dir.path().join("erp")).unwrap().count(),
                0
            );
        }
    }

    #[tokio::test]
    async fn lists_the_companies_of_the_account() {
        let (l, server) = listen().await;
        let body = br#"{"orgs":[{"id":"1","name":"Shop","role":"owner"}],"email":"x"}"#;
        let (_, got) = tokio::join!(serve(&l, body), server.companies());
        assert_eq!(got.unwrap()[0].name, "Shop");
        let (_, got) = tokio::join!(serve(&l, b"<html>"), server.companies());
        assert_eq!(got, Err(LinkError::NotAnErp));
    }
}
