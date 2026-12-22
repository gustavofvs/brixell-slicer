//! Sign-in in the person's own browser (OAuth with PKCE).
//!
//! The app never sees a password. It listens on this computer only, opens the
//! browser, and gets back a one-time code that is worthless without the secret
//! this process keeps.

use crate::{AccountError, Server};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use sha2::{Digest, Sha256};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use url::Url;

const TIMEOUT: Duration = Duration::from_secs(5 * 60);

/// The secret of one sign-in and the hash of it that goes to the browser.
#[derive(Clone)]
pub struct Pkce {
    pub verifier: String,
    pub challenge: String,
}

impl Pkce {
    pub fn new() -> Self {
        // Two random UUIDs: 244 random bits in 64 characters.
        let verifier = format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        Self::from_verifier(verifier)
    }

    fn from_verifier(verifier: String) -> Self {
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        Self {
            verifier,
            challenge,
        }
    }
}

impl Default for Pkce {
    fn default() -> Self {
        Self::new()
    }
}

/// A sign-in waiting for the browser.
pub struct Login {
    listener: TcpListener,
    pub pkce: Pkce,
    /// Page to open in the browser.
    pub page: String,
}

impl Login {
    pub async fn start(server: &Server) -> Result<Self, AccountError> {
        let failed = |e: &dyn std::fmt::Display| AccountError::Login(e.to_string());
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .await
            .map_err(|e| failed(&e))?;
        let port = listener.local_addr().map_err(|e| failed(&e))?.port();
        let pkce = Pkce::new();
        let page = Url::parse_with_params(
            &format!("{}/auth/v1/authorize", server.url),
            [
                ("provider", "google"),
                ("redirect_to", &format!("http://127.0.0.1:{port}/callback")),
                ("code_challenge", &pkce.challenge),
                ("code_challenge_method", "s256"),
            ],
        )
        .map_err(|e| failed(&e))?;
        Ok(Self {
            listener,
            pkce,
            page: page.into(),
        })
    }

    /// Waits for the browser to come back with the code. `done` is the text
    /// the browser's page shows, since that is where the person is looking.
    pub async fn code(&self, done: &str) -> Result<String, AccountError> {
        let wait = async {
            loop {
                let Ok((mut stream, _)) = self.listener.accept().await else {
                    continue;
                };
                // A browser may open a connection and send nothing on it.
                let read = tokio::time::timeout(Duration::from_secs(5), target(&mut stream));
                let Ok(Some(target)) = read.await else {
                    continue;
                };
                match answer(&target) {
                    Some(result) => {
                        respond(&mut stream, "200 OK", done).await;
                        return result;
                    }
                    None => respond(&mut stream, "404 Not Found", "").await,
                }
            }
        };
        tokio::time::timeout(TIMEOUT, wait)
            .await
            .unwrap_or(Err(AccountError::LoginCancelled))
    }
}

/// The address a request asks for: `GET <this> HTTP/1.1`.
async fn target(stream: &mut TcpStream) -> Option<String> {
    let mut data = Vec::new();
    let mut chunk = [0; 2048];
    while !data.windows(4).any(|w| w == b"\r\n\r\n") {
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 || data.len() > 16 * 1024 {
            return None;
        }
        data.extend_from_slice(&chunk[..n]);
    }
    let text = String::from_utf8_lossy(&data);
    let mut line = text.lines().next()?.split(' ');
    (line.next()? == "GET").then_some(())?;
    line.next().map(str::to_owned)
}

/// What the browser brought back; `None` for any other page it asks for.
fn answer(target: &str) -> Option<Result<String, AccountError>> {
    let url = Url::parse("http://127.0.0.1").ok()?.join(target).ok()?;
    if url.path() != "/callback" {
        return None;
    }
    let get = |key: &str| {
        url.query_pairs()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.into_owned())
    };
    if let Some(code) = get("code").filter(|c| !c.is_empty()) {
        return Some(Ok(code));
    }
    Some(Err(match get("error").as_deref() {
        Some("access_denied") => AccountError::LoginCancelled,
        _ => AccountError::Login(get("error_description").unwrap_or_default()),
    }))
}

async fn respond(stream: &mut TcpStream, status: &str, text: &str) {
    let text = text.replace('&', "&amp;").replace('<', "&lt;");
    let body = format!(
        "<!doctype html><meta charset=utf-8><meta name=color-scheme content=\"light dark\"><title>{name}</title>\
         <body style=\"font:18px system-ui;display:grid;place-items:center;height:90vh;text-align:center\"><p>{text}",
        name = brixell_core::product::NAME
    );
    let head = format!(
        "HTTP/1.1 {status}\r\ncontent-type: text/html; charset=utf-8\r\ncontent-length: {}\r\n\
         referrer-policy: no-referrer\r\ncache-control: no-store\r\nconnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes()).await;
    let _ = stream.write_all(body.as_bytes()).await;
    let _ = stream.shutdown().await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_challenge_follows_the_standard() {
        // Example from RFC 7636, appendix B.
        let p = Pkce::from_verifier("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk".into());
        assert_eq!(p.challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        let (a, b) = (Pkce::new(), Pkce::new());
        assert_ne!(a.verifier, b.verifier);
        assert_eq!(a.verifier.len(), 64);
    }

    #[test]
    fn reads_what_the_browser_brings() {
        assert_eq!(answer("/callback?code=abc").unwrap().unwrap(), "abc");
        assert!(answer("/favicon.ico").is_none());
        assert!(matches!(
            answer("/callback?error=access_denied"),
            Some(Err(AccountError::LoginCancelled))
        ));
        assert!(matches!(
            answer("/callback?error=server_error&error_description=x"),
            Some(Err(AccountError::Login(m))) if m == "x"
        ));
    }

    #[tokio::test]
    async fn waits_through_other_requests_for_the_code() {
        let server = Server {
            url: "https://example.invalid".into(),
            key: "k".into(),
        };
        let login = Login::start(&server).await.unwrap();
        assert!(login.page.contains("provider=google"));
        let port = login.listener.local_addr().unwrap().port();
        let browser = async {
            for path in ["/favicon.ico", "/callback?code=xyz"] {
                let mut s = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
                s.write_all(format!("GET {path} HTTP/1.1\r\nhost: x\r\n\r\n").as_bytes())
                    .await
                    .unwrap();
                let mut out = String::new();
                s.read_to_string(&mut out).await.unwrap();
                assert_eq!(out.contains("200 OK"), path.starts_with("/callback"));
            }
        };
        let (code, ()) = tokio::join!(login.code("Pronto"), browser);
        assert_eq!(code.unwrap(), "xyz");
    }
}
