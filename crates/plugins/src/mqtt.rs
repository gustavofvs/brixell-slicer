//! A small MQTT 3.1.1 client: enough to follow a printer and give it orders.

use crate::endpoint::{Endpoint, topic_matches};
use crate::manifest::Protocol;
use crate::{PluginError, Result, tls};
use rustls::pki_types::ServerName;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::mpsc;
use tokio_rustls::TlsConnector;

const KEEP_ALIVE: u16 = 30;
const MAX_PACKET: usize = 4 * 1024 * 1024;

/// What to publish.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Message {
    pub topic: String,
    pub payload: Vec<u8>,
}

/// An open connection. Dropping it hangs up.
pub struct Client {
    send: mpsc::Sender<Message>,
    allowed: Vec<String>,
}

impl Client {
    pub async fn publish(&self, m: Message) -> Result<()> {
        let wild = m.topic.contains(['+', '#']) || m.topic.chars().any(char::is_control);
        if wild || !self.allowed.iter().any(|a| topic_matches(a, &m.topic)) {
            return Err(PluginError::new(
                "pluginDenied",
                format!("topic {}", m.topic),
            ));
        }
        if m.payload.len() > MAX_PACKET / 2 {
            return Err(PluginError::new("pluginRequest", "the message is too big"));
        }
        self.send
            .send(m)
            .await
            .map_err(|_| PluginError::new("pluginOffline", "the connection is down"))
    }
}

fn offline(e: impl std::fmt::Display) -> PluginError {
    PluginError::new("pluginOffline", e)
}

/// Connects and subscribes. `incoming` gets every message; it closes when the
/// connection goes down.
pub async fn connect(
    to: &Endpoint,
    pin: Option<String>,
    incoming: mpsc::Sender<Message>,
) -> Result<(Client, Option<String>)> {
    let tcp = to.connect().await?;
    if to.protocol == Protocol::Mqtt {
        return Ok((start(tcp, to, incoming).await?, None));
    }
    if to.protocol != Protocol::Mqtts {
        return Err(PluginError::new("pluginDenied", "not an mqtt connection"));
    }
    let (config, seen) = tls::settings(to.self_signed, pin)?;
    let name =
        ServerName::try_from(to.host.trim_matches(['[', ']']).to_owned()).map_err(offline)?;
    let stream = tokio::time::timeout(
        Duration::from_secs(10),
        TlsConnector::from(config).connect(name, tcp),
    )
    .await
    .map_err(|_| offline("no answer"))?;
    if seen.changed() {
        return Err(PluginError::new("pluginCertificate", to.address()));
    }
    let client = start(stream.map_err(offline)?, to, incoming).await?;
    Ok((client, seen.seen()))
}

async fn start<S>(mut stream: S, to: &Endpoint, incoming: mpsc::Sender<Message>) -> Result<Client>
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let hello = async {
        stream
            .write_all(&connect_packet(to))
            .await
            .map_err(offline)?;
        let (kind, body) = read_packet(&mut stream).await.map_err(offline)?;
        match (kind >> 4, body.get(1)) {
            (2, Some(0)) => {}
            (2, Some(4 | 5)) => {
                return Err(PluginError::new(
                    "pluginLogin",
                    "the printer refused the login",
                ));
            }
            _ => return Err(offline("the answer is not MQTT")),
        }
        if !to.subscribe.is_empty() {
            let packet = subscribe_packet(&to.subscribe);
            stream.write_all(&packet).await.map_err(offline)?;
        }
        Ok(())
    };
    tokio::time::timeout(Duration::from_secs(10), hello)
        .await
        .map_err(|_| offline("no answer"))??;
    let (send, orders) = mpsc::channel(32);
    tokio::spawn(run(stream, orders, incoming));
    Ok(Client {
        send,
        allowed: to.publish.clone(),
    })
}

async fn run<S>(stream: S, mut orders: mpsc::Receiver<Message>, incoming: mpsc::Sender<Message>)
where
    S: AsyncRead + AsyncWrite + Send + 'static,
{
    let (mut read, mut write) = tokio::io::split(stream);
    // Reading a packet cannot be dropped halfway, so it has its own task.
    let (packets, mut got) = mpsc::channel::<(u8, Vec<u8>)>(64);
    let reader = tokio::spawn(async move {
        while let Ok(p) = read_packet(&mut read).await {
            if packets.send(p).await.is_err() {
                break;
            }
        }
    });
    let mut ping = tokio::time::interval(Duration::from_secs(u64::from(KEEP_ALIVE) / 2));
    let mut quiet = 0;
    loop {
        let out: Vec<u8> = tokio::select! {
            order = orders.recv() => match order {
                Some(m) => publish_packet(&m),
                None => {
                    let _ = write.write_all(&[0xe0, 0]).await;
                    break;
                }
            },
            packet = got.recv() => {
                let Some((kind, body)) = packet else { break };
                quiet = 0;
                if kind >> 4 != 3 {
                    continue;
                }
                let Some((message, ack)) = parse_publish(kind, &body) else { break };
                if incoming.send(message).await.is_err() {
                    break;
                }
                match ack {
                    Some([a, b]) => vec![0x40, 2, a, b],
                    None => continue,
                }
            }
            _ = ping.tick() => {
                quiet += 1;
                // Two pings without a word: nobody is there.
                if quiet > 3 {
                    break;
                }
                vec![0xc0, 0]
            }
        };
        if write.write_all(&out).await.is_err() || write.flush().await.is_err() {
            break;
        }
    }
    reader.abort();
}

fn packet(kind: u8, body: &[u8]) -> Vec<u8> {
    let mut out = vec![kind];
    let mut n = body.len();
    loop {
        let byte = u8::try_from(n % 128).unwrap_or(0);
        n /= 128;
        out.push(if n > 0 { byte | 0x80 } else { byte });
        if n == 0 {
            break;
        }
    }
    out.extend_from_slice(body);
    out
}

fn text(out: &mut Vec<u8>, s: &str) {
    let bytes = &s.as_bytes()[..s.len().min(usize::from(u16::MAX))];
    out.extend_from_slice(&u16::try_from(bytes.len()).unwrap_or(u16::MAX).to_be_bytes());
    out.extend_from_slice(bytes);
}

fn connect_packet(to: &Endpoint) -> Vec<u8> {
    let mut b = Vec::new();
    text(&mut b, "MQTT");
    let user = !to.username.is_empty();
    // Clean session, and the login when there is one.
    b.extend_from_slice(&[4, if user { 0b1100_0010 } else { 0b10 }]);
    b.extend_from_slice(&KEEP_ALIVE.to_be_bytes());
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() % 1_000_000_000);
    text(&mut b, &format!("brixell{stamp}"));
    if user {
        text(&mut b, &to.username);
        text(&mut b, &to.password);
    }
    packet(0x10, &b)
}

fn subscribe_packet(topics: &[String]) -> Vec<u8> {
    let mut b = vec![0, 1];
    for t in topics {
        text(&mut b, t);
        b.push(0);
    }
    packet(0x82, &b)
}

fn publish_packet(m: &Message) -> Vec<u8> {
    let mut b = Vec::new();
    text(&mut b, &m.topic);
    b.extend_from_slice(&m.payload);
    packet(0x30, &b)
}

/// The message, and the number to confirm when the sender wants that.
fn parse_publish(kind: u8, body: &[u8]) -> Option<(Message, Option<[u8; 2]>)> {
    let len = usize::from(u16::from_be_bytes([*body.first()?, *body.get(1)?]));
    let topic = String::from_utf8(body.get(2..2 + len)?.to_vec()).ok()?;
    let mut rest = &body[2 + len..];
    let mut ack = None;
    if kind & 0b110 != 0 {
        ack = Some([*rest.first()?, *rest.get(1)?]);
        rest = &rest[2..];
    }
    let payload = rest.to_vec();
    Some((Message { topic, payload }, ack))
}

async fn read_packet<R: AsyncRead + Unpin>(r: &mut R) -> std::io::Result<(u8, Vec<u8>)> {
    let kind = r.read_u8().await?;
    let (mut len, mut shift) = (0usize, 0);
    loop {
        let b = r.read_u8().await?;
        len |= usize::from(b & 0x7f) << shift;
        if b & 0x80 == 0 {
            break;
        }
        shift += 7;
        if shift > 21 {
            return Err(std::io::ErrorKind::InvalidData.into());
        }
    }
    if len > MAX_PACKET {
        return Err(std::io::ErrorKind::InvalidData.into());
    }
    let mut body = vec![0; len];
    r.read_exact(&mut body).await?;
    Ok((kind, body))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    fn endpoint(protocol: Protocol, port: u16) -> Endpoint {
        Endpoint {
            protocol,
            host: "127.0.0.1".into(),
            port,
            headers: Default::default(),
            username: "bblp".into(),
            password: "code".into(),
            self_signed: true,
            device: true,
            subscribe: vec!["device/A/report".into()],
            publish: vec!["device/A/request".into()],
        }
    }

    /// A broker for one client: takes the login, says one thing and hands
    /// over what it is told.
    async fn broker<S: AsyncRead + AsyncWrite + Unpin>(mut s: S, refuse: bool) -> Option<Message> {
        let (kind, body) = read_packet(&mut s).await.ok()?;
        assert_eq!(kind, 0x10);
        assert!(body.windows(4).any(|w| w == b"code"));
        let answer = if refuse { 5 } else { 0 };
        s.write_all(&[0x20, 2, 0, answer]).await.ok()?;
        if refuse {
            return None;
        }
        let (kind, _) = read_packet(&mut s).await.ok()?;
        assert_eq!(kind, 0x82);
        s.write_all(&[0x90, 3, 0, 1, 0]).await.ok()?;
        // Quality 1: it wants to know the message arrived.
        let mut b = Vec::new();
        text(&mut b, "device/A/report");
        b.extend_from_slice(&[0, 9]);
        b.extend_from_slice(&[b'x'; 300]);
        s.write_all(&packet(0x32, &b)).await.ok()?;
        let mut told = None;
        while let Ok((kind, body)) = read_packet(&mut s).await {
            match kind >> 4 {
                3 => told = parse_publish(kind, &body).map(|p| p.0),
                4 => assert_eq!(body, [0, 9]),
                14 => return told,
                _ => {}
            }
        }
        told
    }

    #[tokio::test]
    async fn talks_to_a_printer_plain_and_encrypted() {
        for tls in [false, true] {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = listener.local_addr().unwrap().port();
            let server = tokio::spawn(async move {
                let (tcp, _) = listener.accept().await.unwrap();
                if tls {
                    let a = crate::tls::tests::acceptor(&[&rustls::version::TLS12]);
                    broker(a.accept(tcp).await.unwrap(), false).await
                } else {
                    broker(tcp, false).await
                }
            });
            let protocol = if tls { Protocol::Mqtts } else { Protocol::Mqtt };
            let (tx, mut rx) = mpsc::channel(4);
            let (client, seen) = connect(&endpoint(protocol, port), None, tx).await.unwrap();
            assert_eq!(seen.is_some(), tls);
            let got = rx.recv().await.unwrap();
            assert_eq!(
                (got.topic.as_str(), got.payload.len()),
                ("device/A/report", 300)
            );
            let order = Message {
                topic: "device/A/request".into(),
                payload: b"{}".to_vec(),
            };
            client.publish(order.clone()).await.unwrap();
            for topic in ["device/B/request", "device/+/request", "#"] {
                let m = Message {
                    topic: topic.into(),
                    payload: Vec::new(),
                };
                assert_eq!(client.publish(m).await.unwrap_err().code, "pluginDenied");
            }
            drop(client);
            assert_eq!(server.await.unwrap(), Some(order));
            assert!(rx.recv().await.is_none(), "closes with the connection");
        }
    }

    #[tokio::test]
    async fn a_refused_login_says_so() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (tcp, _) = listener.accept().await.unwrap();
            broker(tcp, true).await
        });
        let (tx, _rx) = mpsc::channel(4);
        let r = connect(&endpoint(Protocol::Mqtt, port), None, tx).await;
        assert_eq!(r.err().unwrap().code, "pluginLogin");
    }
}
