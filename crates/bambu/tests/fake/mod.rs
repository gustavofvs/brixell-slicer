//! A pretend Bambu Lab printer: the four services of a real one, with the
//! answers known from its public behaviour. It proves the app speaks the
//! protocol as it is understood, not that a real printer agrees.

use md5::{Digest, Md5};
use rustls::ServerConfig;
use rustls::pki_types::PrivatePkcs8KeyDer;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;
use tokio_rustls::TlsAcceptor;
use tokio_rustls::server::TlsStream;

pub const SERIAL: &str = "00M00A000000001";
pub const CODE: &str = "12345678";

pub struct Printer {
    pub state: Mutex<Value>,
    /// Bumped at each change, for the open connections to tell.
    pub changed: watch::Sender<u64>,
    /// Orders heard, with the part they were for.
    pub orders: Mutex<Vec<(String, Value)>>,
    /// Files that arrived: name and content.
    pub files: Mutex<Vec<(String, Vec<u8>)>>,
    /// Newer firmware, without Developer Mode.
    pub locked: bool,
    /// H.264 in Annex B for the live view, one picture per entry.
    pub video: Vec<Vec<u8>>,
    pub jpeg: Vec<u8>,
    tls: TlsAcceptor,
}

impl Printer {
    pub fn new(state: Value, locked: bool) -> Self {
        let mut asked = rcgen::CertificateParams::new(Vec::new()).unwrap();
        asked
            .distinguished_name
            .push(rcgen::DnType::CommonName, SERIAL);
        let key = rcgen::KeyPair::generate().unwrap();
        let cert = asked.self_signed(&key).unwrap().der().clone();
        let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
        let config = ServerConfig::builder_with_provider(provider)
            .with_protocol_versions(&[&rustls::version::TLS12])
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(
                vec![cert],
                PrivatePkcs8KeyDer::from(key.serialize_der()).into(),
            )
            .unwrap();
        Self {
            state: Mutex::new(state),
            changed: watch::Sender::new(0),
            orders: Mutex::default(),
            files: Mutex::default(),
            locked,
            video: Vec::new(),
            jpeg: vec![0xff, 0xd8, 1, 2, 3],
            tls: TlsAcceptor::from(Arc::new(config)),
        }
    }

    pub fn change(&self, f: impl FnOnce(&mut Value)) {
        f(&mut self.state.lock().unwrap());
        self.changed.send_modify(|n| *n += 1);
    }

    pub fn heard(&self, command: &str) -> Vec<Value> {
        self.orders
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, o)| o["command"] == command)
            .map(|(_, o)| o.clone())
            .collect()
    }

    /// Serves mqtt, ftps, jpeg and rtsp on these ports (0 picks one).
    pub async fn serve(self: &Arc<Self>, at: &str, ports: [u16; 4]) -> [u16; 4] {
        let mut taken = [0; 4];
        for (i, port) in ports.into_iter().enumerate() {
            let l = TcpListener::bind((at, port)).await.unwrap();
            taken[i] = l.local_addr().unwrap().port();
            let me = Arc::clone(self);
            tokio::spawn(async move {
                while let Ok((tcp, _)) = l.accept().await {
                    let me = Arc::clone(&me);
                    tokio::spawn(async move {
                        let Ok(s) = me.tls.accept(tcp).await else {
                            return;
                        };
                        let _ = match i {
                            0 => me.mqtt(s).await,
                            1 => me.ftps(s).await,
                            2 => me.pictures(s).await,
                            _ => me.rtsp(s).await,
                        };
                    });
                }
            });
        }
        taken
    }

    async fn mqtt(&self, s: TlsStream<TcpStream>) -> std::io::Result<()> {
        let (mut read, mut write) = tokio::io::split(s);
        let (kind, body) = packet(&mut read).await?;
        assert_eq!(kind, 0x10);
        let good = body.windows(CODE.len()).any(|w| w == CODE.as_bytes());
        write
            .write_all(&[0x20, 2, 0, if good { 0 } else { 5 }])
            .await?;
        if !good {
            return Ok(());
        }
        let topic = format!("device/{SERIAL}/report");
        let mut mine = false;
        let (tx, mut rx) = tokio::sync::mpsc::channel(16);
        tokio::spawn(async move {
            while let Ok(p) = packet(&mut read).await {
                if tx.send(p).await.is_err() {
                    break;
                }
            }
        });
        let mut news = self.changed.subscribe();
        loop {
            let out: Vec<Value> = tokio::select! {
                Ok(()) = news.changed() => vec![self.push(1)],
                p = rx.recv() => {
                    let Some((kind, body)) = p else { return Ok(()) };
                    match kind >> 4 {
                        8 => {
                            mine = body.windows(topic.len()).any(|w| w == topic.as_bytes());
                            write.write_all(&[0x90, 3, body[0], body[1], 0]).await?;
                            vec![]
                        }
                        12 => { write.write_all(&[0xd0, 0]).await?; vec![] }
                        3 => {
                            let n = usize::from(u16::from_be_bytes([body[0], body[1]]));
                            self.answer(&serde_json::from_slice(&body[2 + n..]).unwrap())
                        }
                        _ => vec![],
                    }
                }
            };
            if !mine {
                continue;
            }
            for v in out {
                let mut b = u16::try_from(topic.len()).unwrap().to_be_bytes().to_vec();
                b.extend_from_slice(topic.as_bytes());
                b.extend_from_slice(v.to_string().as_bytes());
                let mut head = vec![0x30];
                let mut n = b.len();
                loop {
                    let byte = u8::try_from(n % 128).unwrap();
                    n /= 128;
                    head.push(if n > 0 { byte | 0x80 } else { byte });
                    if n == 0 {
                        break;
                    }
                }
                write.write_all(&head).await?;
                write.write_all(&b).await?;
            }
            write.flush().await?;
        }
    }

    fn push(&self, kind: i64) -> Value {
        let mut p = self.state.lock().unwrap().clone();
        p["command"] = "push_status".into();
        p["msg"] = kind.into();
        p["sequence_id"] = "7".into();
        json!({ "print": p })
    }

    fn answer(&self, order: &Value) -> Vec<Value> {
        let (part, body) = order
            .as_object()
            .unwrap()
            .iter()
            .find(|(_, v)| v.is_object())
            .unwrap();
        let command = body["command"].as_str().unwrap().to_owned();
        self.orders
            .lock()
            .unwrap()
            .push((part.clone(), body.clone()));
        match command.as_str() {
            "pushall" => return vec![self.push(0)],
            "get_version" => {
                return vec![json!({ "info": {
                    "command": "get_version", "sequence_id": body["sequence_id"],
                    "module": [{ "name": "ota", "sw_ver": "01.02.03.04" },
                               { "name": "n3f/0", "sw_ver": "03.00.00.01" }]
                } })];
            }
            _ => {}
        }
        let mut reply = body.clone();
        if self.locked && part != "system" {
            reply["result"] = "failed".into();
            reply["reason"] = "mqtt message verify failed".into();
            reply["err_code"] = 84_033_543.into();
            return vec![json!({ part.as_str(): reply })];
        }
        reply["result"] = "success".into();
        let set = |k: &str, v: Value| self.state.lock().unwrap()[k] = v;
        match command.as_str() {
            "pause" => set("gcode_state", "PAUSE".into()),
            "resume" => set("gcode_state", "RUNNING".into()),
            "stop" => set("gcode_state", "FAILED".into()),
            "skip_objects" => {
                let mut s = self.state.lock().unwrap();
                let mut all = s["s_obj"].as_array().cloned().unwrap_or_default();
                all.extend(body["obj_list"].as_array().unwrap().iter().cloned());
                s["s_obj"] = all.into();
            }
            "print_speed" => set("spd_lvl", body["param"].as_str().unwrap().parse().unwrap()),
            "ledctrl" if body["led_node"] == "chamber_light" => set(
                "lights_report",
                json!([{ "node": "chamber_light", "mode": body["led_mode"] }]),
            ),
            "project_file" => {
                set("gcode_state", "RUNNING".into());
                set("subtask_name", body["subtask_name"].clone());
                set("subtask_id", body["subtask_id"].clone());
                set("layer_num", 0.into());
                set("stg_cur", 2.into());
                set("mc_percent", 0.into());
            }
            _ => {}
        }
        vec![json!({ part.as_str(): reply }), self.push(1)]
    }

    async fn ftps(&self, s: TlsStream<TcpStream>) -> std::io::Result<()> {
        let mut c = BufReader::new(s);
        c.get_mut().write_all(b"220 ready\r\n").await?;
        let data = TcpListener::bind("127.0.0.1:0").await?;
        let p = data.local_addr()?.port();
        loop {
            let mut line = String::new();
            if c.read_line(&mut line).await? == 0 {
                return Ok(());
            }
            let line = line.trim_end();
            let answer = match line.split(' ').next().unwrap_or_default() {
                "USER" => "331 code?".into(),
                "PASS" if line == format!("PASS {CODE}") => "230 in".into(),
                "PASS" => "530 no".into(),
                "PASV" => format!("227 ok (127,0,0,1,{},{})", p / 256, p % 256),
                "STOR" => "150 go".into(),
                "QUIT" => return Ok(()),
                _ => "200 ok".to_owned(),
            };
            c.get_mut()
                .write_all(format!("{answer}\r\n").as_bytes())
                .await?;
            if let Some(name) = line.strip_prefix("STOR ") {
                let (tcp, _) = data.accept().await?;
                let mut s = self.tls.accept(tcp).await?;
                let mut got = Vec::new();
                s.read_to_end(&mut got).await?;
                self.files.lock().unwrap().push((name.to_owned(), got));
                c.get_mut().write_all(b"226 done\r\n").await?;
            }
        }
    }

    async fn pictures(&self, mut s: TlsStream<TcpStream>) -> std::io::Result<()> {
        let mut hello = [0; 80];
        s.read_exact(&mut hello).await?;
        if !hello[48..].starts_with(CODE.as_bytes()) {
            return Ok(());
        }
        loop {
            let mut head = [0; 16];
            head[..4].copy_from_slice(&u32::try_from(self.jpeg.len()).unwrap().to_le_bytes());
            s.write_all(&head).await?;
            s.write_all(&self.jpeg).await?;
            s.flush().await?;
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
    }

    async fn rtsp(&self, s: TlsStream<TcpStream>) -> std::io::Result<()> {
        let (read, mut write) = tokio::io::split(s);
        let mut read = BufReader::new(read);
        loop {
            let mut lines = Vec::new();
            loop {
                let mut l = String::new();
                if read.read_line(&mut l).await? == 0 {
                    return Ok(());
                }
                let l = l.trim_end().to_owned();
                if l.is_empty() {
                    break;
                }
                lines.push(l);
            }
            let first: Vec<&str> = lines[0].split(' ').collect();
            let (method, url) = (first[0], first[1]);
            let cseq = lines.iter().find(|l| l.starts_with("CSeq")).unwrap();
            let md5 = |t: String| {
                Md5::digest(t.as_bytes())
                    .iter()
                    .map(|b| format!("{b:02x}"))
                    .collect::<String>()
            };
            let a = md5(format!("bblp:LIVE:{CODE}"));
            let b = md5(format!("{method}:{url}"));
            let right = md5(format!("{a}:n0nce:{b}"));
            if !lines.iter().any(|l| l.contains(&right)) {
                write
                    .write_all(format!("RTSP/1.0 401 Unauthorized\r\n{cseq}\r\nWWW-Authenticate: Digest realm=\"LIVE\", nonce=\"n0nce\"\r\n\r\n").as_bytes())
                    .await?;
                continue;
            }
            let (more, body) = match method {
                "DESCRIBE" => (
                    format!("Content-Base: {url}/\r\nContent-Type: application/sdp\r\n"),
                    "v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=control:track1\r\n",
                ),
                "SETUP" => (
                    "Session: AB12;timeout=60\r\nTransport: RTP/AVP/TCP;interleaved=0-1\r\n".into(),
                    "",
                ),
                _ => (String::new(), ""),
            };
            let text = format!(
                "RTSP/1.0 200 OK\r\n{cseq}\r\n{more}Content-Length: {}\r\n\r\n{body}",
                body.len()
            );
            write.write_all(text.as_bytes()).await?;
            if method == "PLAY" {
                self.film(&mut write).await?;
            }
        }
    }

    /// Plays the video over and over, in packets of at most 1400 bytes.
    async fn film<W: AsyncWrite + Unpin>(&self, w: &mut W) -> std::io::Result<()> {
        if self.video.is_empty() {
            // Nothing to show: hang up, instead of a loop that never rests.
            return Err(std::io::ErrorKind::NotFound.into());
        }
        let (mut number, mut time) = (0u16, 0u32);
        loop {
            for picture in &self.video {
                let units = units(picture);
                for (i, u) in units.iter().enumerate() {
                    let last = i + 1 == units.len();
                    let mut parts: Vec<(bool, Vec<u8>)> = Vec::new();
                    if u.len() <= 1400 {
                        parts.push((last, u.to_vec()));
                    } else {
                        let chunks: Vec<&[u8]> = u[1..].chunks(1400).collect();
                        for (n, c) in chunks.iter().enumerate() {
                            let end = n + 1 == chunks.len();
                            let flags = u8::from(n == 0) << 7 | u8::from(end) << 6;
                            let mut p = vec![(u[0] & 0xe0) | 28, flags | (u[0] & 0x1f)];
                            p.extend_from_slice(c);
                            parts.push((last && end, p));
                        }
                    }
                    for (mark, load) in parts {
                        let size = u16::try_from(load.len() + 12).unwrap().to_be_bytes();
                        let mut p = vec![b'$', 0, size[0], size[1], 0x80];
                        p.push(if mark { 0xe0 } else { 0x60 });
                        p.extend_from_slice(&number.to_be_bytes());
                        p.extend_from_slice(&time.to_be_bytes());
                        p.extend_from_slice(&[0; 4]);
                        p.extend_from_slice(&load);
                        w.write_all(&p).await?;
                        number = number.wrapping_add(1);
                    }
                }
                w.flush().await?;
                time = time.wrapping_add(6000);
                tokio::time::sleep(std::time::Duration::from_millis(66)).await;
            }
        }
    }
}

/// The units of an Annex B picture.
pub fn units(data: &[u8]) -> Vec<&[u8]> {
    let mut starts = Vec::new();
    for i in 0..data.len().saturating_sub(3) {
        if data[i..i + 3] == [0, 0, 1] {
            starts.push(i);
        }
    }
    let mut out = Vec::new();
    for (n, &s) in starts.iter().enumerate() {
        let mut end = starts.get(n + 1).copied().unwrap_or(data.len());
        while end > s + 3 && data[end - 1] == 0 {
            end -= 1;
        }
        out.push(&data[s + 3..end]);
    }
    out
}

async fn packet<R: AsyncRead + Unpin>(r: &mut R) -> std::io::Result<(u8, Vec<u8>)> {
    let kind = r.read_u8().await?;
    let (mut len, mut shift) = (0usize, 0);
    loop {
        let b = r.read_u8().await?;
        len |= usize::from(b & 0x7f) << shift;
        if b & 0x80 == 0 {
            break;
        }
        shift += 7;
    }
    let mut body = vec![0; len];
    r.read_exact(&mut body).await?;
    Ok((kind, body))
}

/// An H2D at rest: an AMS on each nozzle and a spool outside.
pub fn h2d() -> Value {
    serde_json::from_str(include_str!("h2d.json")).unwrap()
}
