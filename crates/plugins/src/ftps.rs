//! Sends one file over implicit FTPS, the way Bambu Lab printers take it.

use crate::endpoint::Endpoint;
use crate::manifest::Protocol;
use crate::{PluginError, Result, tls};
use rustls::pki_types::ServerName;
use std::path::Path;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio_rustls::TlsConnector;

fn failed(e: impl std::fmt::Display) -> PluginError {
    PluginError::new("pluginUpload", e)
}

/// Uploads `file` as `path`; `progress` hears the share sent, 0 to 1.
pub async fn upload(
    to: &Endpoint,
    file: &Path,
    path: &str,
    pin: Option<String>,
    progress: impl Fn(f64),
) -> Result<Option<String>> {
    if to.protocol != Protocol::Ftps {
        return Err(PluginError::new("pluginDenied", "not an ftps connection"));
    }
    if path.is_empty()
        || path.len() > 200
        || path.chars().any(char::is_control)
        || path.contains("..")
    {
        return Err(failed("the file name has characters it cannot"));
    }
    let name = ServerName::try_from(to.host.trim_matches(['[', ']']).to_owned()).map_err(failed)?;
    // One configuration for both connections: servers may ask the second one
    // to resume the first one's session.
    let (config, seen) = tls::settings(to.self_signed, pin)?;
    let connector = TlsConnector::from(config);
    let slow = |_| PluginError::new("pluginOffline", "no answer");
    let tcp = to.connect().await?;
    let secure = tokio::time::timeout(
        Duration::from_secs(10),
        connector.connect(name.clone(), tcp),
    )
    .await
    .map_err(slow)?;
    if seen.changed() {
        return Err(PluginError::new("pluginCertificate", to.address()));
    }
    let mut control = BufReader::new(secure.map_err(failed)?);
    expect(&mut control, &[220]).await?;
    let code = order(&mut control, &format!("USER {}", to.username), &[230, 331]).await?;
    if code.0 == 331 {
        order(&mut control, &format!("PASS {}", to.password), &[230])
            .await
            .map_err(|_| PluginError::new("pluginLogin", "the printer refused the login"))?;
    }
    order(&mut control, "PBSZ 0", &[200]).await?;
    order(&mut control, "PROT P", &[200]).await?;
    order(&mut control, "TYPE I", &[200]).await?;
    let port = passive_port(&order(&mut control, "PASV", &[227]).await?.1)
        .ok_or_else(|| failed("no port to send to"))?;
    // Same device, whatever address it answered: that field is often wrong,
    // and following it would let it point somewhere else.
    let data = Endpoint { port, ..to.clone() }.connect().await?;
    order(&mut control, &format!("STOR {path}"), &[125, 150]).await?;
    let mut data = tokio::time::timeout(Duration::from_secs(10), connector.connect(name, data))
        .await
        .map_err(slow)?
        .map_err(failed)?;
    let mut source = tokio::fs::File::open(file).await.map_err(failed)?;
    let total = source.metadata().await.map_err(failed)?.len().max(1);
    let mut buf = vec![0; 64 * 1024];
    let mut sent = 0u64;
    loop {
        let n = tokio::io::AsyncReadExt::read(&mut source, &mut buf)
            .await
            .map_err(failed)?;
        if n == 0 {
            break;
        }
        tokio::time::timeout(Duration::from_secs(30), data.write_all(&buf[..n]))
            .await
            .map_err(slow)?
            .map_err(failed)?;
        sent += n as u64;
        progress(sent as f64 / total as f64);
    }
    data.flush().await.map_err(failed)?;
    // Some printers drop the line instead of saying goodbye.
    let _ = tokio::time::timeout(Duration::from_secs(5), data.shutdown()).await;
    drop(data);
    expect(&mut control, &[226, 250]).await?;
    let _ = control.get_mut().write_all(b"QUIT\r\n").await;
    Ok(seen.seen())
}

async fn order<S>(c: &mut BufReader<S>, line: &str, good: &[u16]) -> Result<(u16, String)>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    if line.chars().any(char::is_control) {
        return Err(failed("a line break in an order"));
    }
    let stream = c.get_mut();
    stream
        .write_all(format!("{line}\r\n").as_bytes())
        .await
        .map_err(failed)?;
    stream.flush().await.map_err(failed)?;
    expect(c, good).await
}

/// Reads one answer, over several lines when it says `123-`.
async fn expect<S>(c: &mut BufReader<S>, good: &[u16]) -> Result<(u16, String)>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let read = async {
        let mut all = String::new();
        loop {
            let start = all.len();
            let n = c.read_line(&mut all).await.map_err(failed)?;
            if n == 0 || all.len() > 16 * 1024 {
                return Err(failed("the printer hung up"));
            }
            let line = all[start..].trim_end();
            let code = line.get(..3).and_then(|d| d.parse::<u16>().ok());
            // The last line has the code followed by a space (or nothing).
            if let Some(code) = code.filter(|_| line.as_bytes().get(3) != Some(&b'-')) {
                return if good.contains(&code) {
                    Ok((code, line.to_owned()))
                } else {
                    Err(failed(line))
                };
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(60), read)
        .await
        .map_err(|_| PluginError::new("pluginOffline", "no answer"))?
}

fn passive_port(line: &str) -> Option<u16> {
    let inside = line.split_once('(')?.1.split_once(')')?.0;
    let n: Vec<u16> = inside
        .split(',')
        .map(|p| p.trim().parse::<u8>().map(u16::from))
        .collect::<std::result::Result<_, _>>()
        .ok()?;
    let [_, _, _, _, high, low] = n[..] else {
        return None;
    };
    Some(high * 256 + low)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncReadExt;
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn uploads_a_file_encrypted_on_both_lines() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let acceptor = crate::tls::tests::acceptor(&[&rustls::version::TLS12]);
            let (tcp, _) = listener.accept().await.unwrap();
            let mut c = BufReader::new(acceptor.accept(tcp).await.unwrap());
            c.get_mut()
                .write_all(b"220-hello\r\n220 ready\r\n")
                .await
                .unwrap();
            let data = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let p = data.local_addr().unwrap().port();
            let mut orders = Vec::new();
            loop {
                let mut line = String::new();
                if c.read_line(&mut line).await.unwrap_or(0) == 0 {
                    break;
                }
                let line = line.trim_end().to_owned();
                let answer = match &line[..4] {
                    "USER" => "331 code?".into(),
                    "PASS" => "230 in".into(),
                    // A lie about the address, as behind a router.
                    "PASV" => format!("227 ok (10,9,8,7,{},{})", p / 256, p % 256),
                    "STOR" => "150 go".into(),
                    "QUIT" => break,
                    _ => "200 ok".into(),
                };
                orders.push(line.clone());
                c.get_mut()
                    .write_all(format!("{answer}\r\n").as_bytes())
                    .await
                    .unwrap();
                if line.starts_with("STOR") {
                    let (tcp, _) = data.accept().await.unwrap();
                    let mut s = acceptor.accept(tcp).await.unwrap();
                    let resumed =
                        s.get_ref().1.handshake_kind() == Some(rustls::HandshakeKind::Resumed);
                    let mut got = Vec::new();
                    s.read_to_end(&mut got).await.unwrap();
                    orders.push(format!("{} bytes, resumed {resumed}", got.len()));
                    c.get_mut().write_all(b"226 done\r\n").await.unwrap();
                }
            }
            orders
        });
        let to = Endpoint {
            protocol: Protocol::Ftps,
            host: "127.0.0.1".into(),
            port,
            headers: Default::default(),
            username: "bblp".into(),
            password: "code".into(),
            self_signed: true,
            device: true,
            subscribe: Vec::new(),
            publish: Vec::new(),
        };
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.3mf");
        std::fs::write(&file, vec![7u8; 200_000]).unwrap();
        for bad in ["a\r\nDELE b", "../x", ""] {
            assert!(upload(&to, &file, bad, None, |_| {}).await.is_err());
        }
        let last = std::cell::Cell::new(0.0);
        let seen = upload(&to, &file, "/boat.gcode.3mf", None, |p| last.set(p))
            .await
            .unwrap();
        assert!(seen.is_some());
        assert!((last.get() - 1.0).abs() < 1e-9);
        let orders = server.await.unwrap();
        assert_eq!(orders[..2], ["USER bblp", "PASS code"]);
        assert_eq!(
            orders[orders.len() - 2..],
            ["STOR /boat.gcode.3mf", "200000 bytes, resumed true"]
        );
    }

    #[test]
    fn reads_the_passive_port() {
        assert_eq!(passive_port("227 ok (1,2,3,4,1,2)"), Some(258));
        for bad in ["227 ok", "227 (1,2,3)", "227 (1,2,3,4,999,1)"] {
            assert_eq!(passive_port(bad), None);
        }
    }
}
