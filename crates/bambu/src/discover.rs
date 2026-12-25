//! Finds printers. Each one says its name to the whole network every few
//! seconds; this only listens.

use crate::Model;
use crate::models::find;
use serde::Serialize;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::time::Duration;
use tokio::net::UdpSocket;

const PORTS: [u16; 2] = [2021, 1990];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub host: String,
    pub serial: String,
    pub name: String,
    /// `None` for one newer than this app.
    pub model: Option<String>,
    pub model_name: String,
    /// It is only in this network, away from Bambu Lab's cloud.
    pub lan: bool,
}

fn listen(port: u16) -> std::io::Result<UdpSocket> {
    use socket2::{Domain, Protocol, Socket, Type};
    let s = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
    // Bambu Studio may be listening too.
    s.set_reuse_address(true)?;
    #[cfg(unix)]
    s.set_reuse_port(true)?;
    s.set_broadcast(true)?;
    s.set_nonblocking(true)?;
    s.bind(&SocketAddr::from((Ipv4Addr::UNSPECIFIED, port)).into())?;
    UdpSocket::from_std(s.into())
}

/// Printers heard in this time, in the order of their names.
pub async fn discover(during: Duration) -> std::io::Result<Vec<Found>> {
    let mut open = Vec::new();
    let mut failed = None;
    for port in PORTS {
        match listen(port) {
            Ok(s) => open.push(s),
            Err(e) => failed = Some(e),
        }
    }
    if let (true, Some(e)) = (open.is_empty(), failed) {
        return Err(e);
    }
    let mut hear = tokio::task::JoinSet::new();
    for s in open {
        hear.spawn(collect(s, during));
    }
    let mut all: Vec<Found> = Vec::new();
    while let Some(Ok(found)) = hear.join_next().await {
        for f in found {
            if !all.iter().any(|a| a.serial == f.serial) {
                all.push(f);
            }
        }
    }
    all.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(all)
}

async fn collect(socket: UdpSocket, during: Duration) -> Vec<Found> {
    let mut all: Vec<Found> = Vec::new();
    let mut buf = [0; 2048];
    let hear = async {
        while all.len() < 64 {
            let Ok((n, from)) = socket.recv_from(&mut buf).await else {
                continue;
            };
            if let Some(f) = parse(&buf[..n], from.ip())
                && !all.iter().any(|a| a.serial == f.serial)
            {
                all.push(f);
            }
        }
    };
    let _ = tokio::time::timeout(during, hear).await;
    all
}

fn parse(data: &[u8], from: IpAddr) -> Option<Found> {
    let text = std::str::from_utf8(data).ok()?;
    let field = |name: &str| {
        text.lines().find_map(|l| {
            let (k, v) = l.split_once(':')?;
            k.trim()
                .eq_ignore_ascii_case(name)
                .then(|| v.trim())
                .filter(|v| !v.is_empty())
        })
    };
    let code = field("DevModel.bambu.com")?;
    let serial = field("USN").filter(|s| crate::link::is_serial(s))?;
    // Only believes an address that is one; else, where the message came from.
    let host = field("Location")
        .and_then(|l| l.parse::<IpAddr>().ok())
        .unwrap_or(from);
    let model: Option<&Model> = find(code);
    let name: String = field("DevName.bambu.com")
        .unwrap_or(serial)
        .chars()
        .filter(|c| !c.is_control())
        .take(60)
        .collect();
    Some(Found {
        host: host.to_string(),
        serial: serial.to_owned(),
        name,
        model: model.map(|m| m.code.to_owned()),
        model_name: model.map_or(code, |m| m.name).chars().take(40).collect(),
        lan: field("DevConnect.bambu.com") == Some("lan"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const HELLO: &str = "NOTIFY * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nLocation: 192.168.0.12\r\nNT: urn:bambulab-com:device:3dprinter:1\r\nUSN: 01P00A123456789\r\nDevModel.bambu.com: C12\r\nDevName.bambu.com: Oficina\r\nDevConnect.bambu.com: lan\r\n\r\n";

    #[test]
    fn reads_what_a_printer_shouts() {
        let from = IpAddr::from([10, 0, 0, 7]);
        let f = parse(HELLO.as_bytes(), from).unwrap();
        assert_eq!(
            (f.host.as_str(), f.name.as_str()),
            ("192.168.0.12", "Oficina")
        );
        assert_eq!((f.model.as_deref(), f.lan), (Some("C12"), true));
        // An address that is not one is not followed.
        let odd = HELLO.replace("192.168.0.12", "evil.example/x");
        assert_eq!(parse(odd.as_bytes(), from).unwrap().host, "10.0.0.7");
        let new = HELLO.replace("C12", "Z99");
        assert_eq!(parse(new.as_bytes(), from).unwrap().model, None);
        for bad in ["", "NOTIFY", "USN: x\r\nDevModel.bambu.com: C12"] {
            assert!(parse(bad.as_bytes(), from).is_none());
        }
    }

    #[tokio::test]
    async fn hears_a_printer_of_the_network() {
        let search = tokio::spawn(discover(Duration::from_millis(600)));
        tokio::time::sleep(Duration::from_millis(150)).await;
        let voice = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        for _ in 0..2 {
            voice
                .send_to(HELLO.as_bytes(), "127.0.0.1:2021")
                .await
                .unwrap();
        }
        let found = search.await.unwrap().unwrap();
        assert_eq!(
            found
                .iter()
                .filter(|f| f.serial == "01P00A123456789")
                .count(),
            1
        );
    }
}
