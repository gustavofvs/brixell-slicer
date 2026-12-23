//! HTTP on behalf of a plugin: only to the address of its connection.

use crate::endpoint::Endpoint;
use crate::manifest::Protocol;
use crate::{PluginError, Result, tls};
use base64::Engine;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::Duration;

const MAX_ANSWER: usize = 16 * 1024 * 1024;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Request {
    pub method: String,
    pub path: String,
    pub headers: BTreeMap<String, String>,
    pub body: Option<String>,
    pub multipart: Option<Vec<Part>>,
}

/// A field of a form: text, or the print being sent.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Part {
    pub name: String,
    #[serde(default)]
    pub value: Option<String>,
    /// Always `"job"`.
    #[serde(default)]
    pub file: Option<String>,
    #[serde(default)]
    pub file_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    pub status: u16,
    pub content_type: String,
    /// Text, when it is text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base64: Option<String>,
}

fn bad(e: impl std::fmt::Display) -> PluginError {
    PluginError::new("pluginRequest", e)
}

/// `pin` is the known certificate; the one seen comes back with the answer.
pub async fn send(
    to: &Endpoint,
    request: Request,
    job: Option<PathBuf>,
    pin: Option<String>,
) -> Result<(Answer, Option<String>)> {
    let scheme = match to.protocol {
        Protocol::Http => "http",
        Protocol::Https => "https",
        _ => return Err(PluginError::new("pluginDenied", "not an http connection")),
    };
    let address = to.addresses().await?;
    let base = url::Url::parse(&format!("{scheme}://{}/", to.address())).map_err(bad)?;
    let path = Some(request.path.as_str()).filter(|p| !p.is_empty());
    let path = path.unwrap_or("/");
    let url = base.join(path).map_err(bad)?;
    if !path.starts_with('/') || url.origin() != base.origin() {
        return Err(bad("the path must start with a single /"));
    }
    let method = match request.method.as_str() {
        "" => reqwest::Method::GET,
        m => m.to_ascii_uppercase().parse().map_err(bad)?,
    };
    let mut client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(if job.is_some() { 900 } else { 30 }))
        // What was checked is what gets connected to.
        .resolve_to_addrs(&to.host, &address);
    if to.device {
        client = client.no_proxy();
    }
    let known = to.self_signed.then(|| tls::device(pin));
    if let Some((config, _)) = &known {
        client = client.tls_backend_preconfigured(config.as_ref().clone());
    }
    let client = client.build().map_err(bad)?;
    let mut call = client.request(method, url);
    for (name, value) in &request.headers {
        let own = to.headers.keys().any(|k| k.eq_ignore_ascii_case(name));
        let hop = ["host", "content-length", "transfer-encoding", "connection"]
            .iter()
            .any(|h| h.eq_ignore_ascii_case(name));
        if own || hop {
            return Err(bad(format!("the {name} header is not the plugin's to set")));
        }
        call = call.header(name, value);
    }
    for (name, value) in to.headers.iter().filter(|(_, v)| !v.is_empty()) {
        call = call.header(name, value);
    }
    if !to.username.is_empty() {
        call = call.basic_auth(&to.username, Some(&to.password));
    }
    if let Some(parts) = request.multipart {
        let mut form = reqwest::multipart::Form::new();
        for p in parts {
            form = match (p.value, p.file.as_deref(), &job) {
                (Some(v), None, _) => form.text(p.name, v),
                (None, Some("job"), Some(path)) => {
                    let data = tokio::fs::read(path).await.map_err(bad)?;
                    let name = p.file_name.unwrap_or_else(|| "print.gcode".into());
                    form.part(
                        p.name,
                        reqwest::multipart::Part::bytes(data).file_name(name),
                    )
                }
                _ => return Err(bad(format!("the field {} has nothing to send", p.name))),
            };
        }
        call = call.multipart(form);
    } else if let Some(body) = request.body {
        call = call.body(body);
    }
    let sent = call.send().await;
    if known.as_ref().is_some_and(|(_, pin)| pin.changed()) {
        return Err(PluginError::new("pluginCertificate", to.address()));
    }
    // Only what went wrong: the address could carry something private.
    let answer = sent.map_err(|e| PluginError::new("pluginOffline", e.without_url()))?;
    let status = answer.status().as_u16();
    let content_type = answer
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_owned();
    let mut data = Vec::new();
    let mut stream = answer.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| PluginError::new("pluginOffline", e.without_url()))?;
        if data.len() + chunk.len() > MAX_ANSWER {
            return Err(bad("the answer is bigger than 16 MB"));
        }
        data.extend_from_slice(&chunk);
    }
    let (text, base64) = match String::from_utf8(data) {
        Ok(t) => (Some(t), None),
        Err(e) => (
            None,
            Some(base64::engine::general_purpose::STANDARD.encode(e.into_bytes())),
        ),
    };
    Ok((
        Answer {
            status,
            content_type,
            text,
            base64,
        },
        known.and_then(|(_, pin)| pin.seen()),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn endpoint(port: u16) -> Endpoint {
        Endpoint {
            protocol: Protocol::Http,
            host: "127.0.0.1".into(),
            port,
            headers: [("X-Key".to_owned(), "hidden".to_owned())].into(),
            username: String::new(),
            password: String::new(),
            self_signed: false,
            device: true,
            subscribe: Vec::new(),
            publish: Vec::new(),
        }
    }

    /// Answers every request with `answer` and hands over what it was sent.
    async fn server(answer: &'static str) -> (u16, tokio::sync::mpsc::Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = tokio::sync::mpsc::channel(4);
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut got = Vec::new();
                let mut buf = [0; 4096];
                while let Ok(Ok(n)) =
                    tokio::time::timeout(Duration::from_millis(150), s.read(&mut buf)).await
                {
                    if n == 0 {
                        break;
                    }
                    got.extend_from_slice(&buf[..n]);
                }
                let _ = tx.send(String::from_utf8_lossy(&got).into_owned()).await;
                let _ = s.write_all(answer.as_bytes()).await;
            }
        });
        (port, rx)
    }

    fn get(path: &str) -> Request {
        Request {
            method: "GET".into(),
            path: path.into(),
            ..Request::default()
        }
    }

    #[tokio::test]
    async fn adds_the_key_and_does_not_follow_a_redirect() {
        let (port, mut got) = server(
            "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/\r\nContent-Length: 2\r\n\r\nok",
        )
        .await;
        let (a, _) = send(&endpoint(port), get("/api?x=1"), None, None)
            .await
            .unwrap();
        assert_eq!((a.status, a.text.as_deref()), (302, Some("ok")));
        let sent = got.recv().await.unwrap();
        assert!(sent.starts_with("GET /api?x=1 HTTP/1.1"), "{sent}");
        assert!(sent.to_lowercase().contains("x-key: hidden"));
    }

    #[tokio::test]
    async fn asks_for_the_front_page_by_default() {
        let (port, mut got) = server("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n").await;
        let r = Request::default();
        send(&endpoint(port), r, None, None).await.unwrap();
        assert!(got.recv().await.unwrap().starts_with("GET / HTTP/1.1"));
    }

    #[tokio::test]
    async fn stays_on_its_own_address() {
        let e = endpoint(1);
        for path in [
            "//evil.com/",
            "http://evil.com/",
            "relative",
            "/\\evil.com/",
            "@evil.com",
        ] {
            let r = send(&e, get(path), None, None).await;
            let err = r.unwrap_err();
            assert!(
                err.code == "pluginRequest" || path == "/\\evil.com/",
                "{path}: {err:?}"
            );
        }
        for name in ["Host", "x-key", "Content-Length"] {
            let mut r = get("/");
            r.headers.insert(name.into(), "x".into());
            assert_eq!(
                send(&e, r, None, None).await.unwrap_err().code,
                "pluginRequest"
            );
        }
        let site = Endpoint {
            protocol: Protocol::Https,
            host: "localhost".into(),
            device: false,
            ..e
        };
        let err = send(&site, get("/"), None, None).await.unwrap_err();
        assert_eq!(err.code, "pluginDenied");
    }

    #[tokio::test]
    async fn sends_the_print_in_a_form() {
        let (port, mut got) = server("HTTP/1.1 201 Created\r\nContent-Length: 0\r\n\r\n").await;
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.gcode");
        std::fs::write(&file, "G28 ; the print").unwrap();
        let r = Request {
            method: "POST".into(),
            path: "/upload".into(),
            multipart: Some(vec![
                Part {
                    name: "file".into(),
                    value: None,
                    file: Some("job".into()),
                    file_name: Some("boat.gcode".into()),
                },
                Part {
                    name: "print".into(),
                    value: Some("true".into()),
                    file: None,
                    file_name: None,
                },
            ]),
            ..Request::default()
        };
        // Without a print there is nothing to send.
        assert!(send(&endpoint(port), r.clone(), None, None).await.is_err());
        let (a, _) = send(&endpoint(port), r, Some(file), None).await.unwrap();
        assert_eq!(a.status, 201);
        let sent = got.recv().await.unwrap();
        assert!(sent.contains("filename=\"boat.gcode\"") && sent.contains("G28 ; the print"));
    }
}
