//! `brixell://open?url=https://…` links: a site offers a 3D file or a project,
//! the browser hands the link to the app, and the window asks before fetching it.
//!
//! macOS sends the link as an event; Windows and Linux start the app with it.
//! The scheme is registered by the installers (`plugins.deep-link` in
//! `tauri.conf.json`, which only the bundler reads, and `apps/setup` on Linux).

use crate::open_files::EXTENSIONS;
use crate::workspace::AppError;
use percent_encoding::percent_decode_str;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::AsyncWriteExt;
use url::Url;

pub const SCHEME: &str = "brixell";
/// No plate comes near this; it only keeps a bad link from filling the disk.
const MAX_BYTES: u64 = 300 * 1024 * 1024;
const MAX_NAME: usize = 120;

/// A file a site wants to open here.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct OpenLink {
    url: String,
    /// The site, to show before anything is fetched. Empty for a link that can't be opened.
    host: String,
}

/// Links waiting for the window to take them.
#[derive(Default)]
pub struct OpenLinks(Mutex<Vec<OpenLink>>);

impl OpenLinks {
    pub fn from_launch() -> Self {
        let args = std::env::args_os()
            .skip(1)
            .map(|a| a.to_string_lossy().into_owned());
        Self(Mutex::new(links(args)))
    }
}

/// The `brixell://` links among some arguments or URLs.
pub fn links(args: impl IntoIterator<Item = String>) -> Vec<OpenLink> {
    args.into_iter()
        .filter_map(|arg| Url::parse(&arg).ok())
        .filter(|url| url.scheme() == SCHEME)
        .map(|url| {
            target(&url).unwrap_or(OpenLink {
                url: String::new(),
                host: String::new(),
            })
        })
        .collect()
}

/// The https address inside a link. Plain http is refused: anyone on the way
/// could swap the file. So are addresses with a sign-in, which hide the site.
fn target(link: &Url) -> Option<OpenLink> {
    if link.host_str() != Some("open") {
        return None;
    }
    let (_, address) = link.query_pairs().find(|(key, _)| key == "url")?;
    let url = Url::parse(&address).ok()?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let host = url.host_str()?.to_owned();
    Some(OpenLink {
        url: url.into(),
        host,
    })
}

/// Hands more links to the window that is already open.
pub fn add(app: &AppHandle, more: Vec<OpenLink>) {
    if more.is_empty() {
        return;
    }
    if let Some(waiting) = app.try_state::<OpenLinks>() {
        waiting
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .extend(more);
        let _ = app.emit("brixell://open-links", ());
    }
}

/// Where the files of links are kept while the app is open.
fn folder() -> PathBuf {
    std::env::temp_dir().join("brixell-links")
}

/// Drops the files fetched the last time. A part may be read again from its
/// file while the app is open, so they are only safe to drop at the start.
pub fn clean() {
    let old = leftovers(&folder());
    std::thread::spawn(move || {
        for dir in old {
            let _ = std::fs::remove_dir_all(dir);
        }
    });
}

/// The folders `download_link` made in `dir`, and nothing else that is there.
fn leftovers(dir: &Path) -> Vec<PathBuf> {
    if !dir.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        return Vec::new();
    }
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter(|e| {
            e.file_name()
                .to_str()
                .is_some_and(|n| uuid::Uuid::parse_str(n).is_ok())
        })
        .map(|e| e.path())
        .collect()
}

/// The window takes the links that wait for it, each only once.
#[tauri::command]
pub fn take_open_links(waiting: State<'_, OpenLinks>) -> Vec<OpenLink> {
    std::mem::take(&mut *waiting.0.lock().unwrap_or_else(|e| e.into_inner()))
}

/// Fetches the file of a link the user agreed to open and returns where it is.
#[tauri::command]
pub async fn download_link(url: String) -> Result<PathBuf, AppError> {
    let client = reqwest::Client::builder()
        // Holds for redirects too.
        .https_only(true)
        .redirect(reqwest::redirect::Policy::limited(5))
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(60))
        .user_agent(concat!("Brixell-Slicer/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(failed)?;
    let dir = folder().join(uuid::Uuid::new_v4().to_string());
    let result = fetch(&client, &url, &dir, MAX_BYTES).await;
    if result.is_err() {
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }
    result
}

/// The address may carry a secret of the site, so it stays out of the message.
fn failed(e: reqwest::Error) -> AppError {
    AppError::new("linkFailed", e.without_url())
}

async fn fetch(
    client: &reqwest::Client,
    url: &str,
    dir: &Path,
    max: u64,
) -> Result<PathBuf, AppError> {
    let mut response = client
        .get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(failed)?;
    let too_big = || AppError::new("linkTooBig", max);
    if response.content_length().is_some_and(|n| n > max) {
        return Err(too_big());
    }
    let offered = response
        .headers()
        .get(reqwest::header::CONTENT_DISPOSITION)
        .and_then(|v| std::str::from_utf8(v.as_bytes()).ok())
        .and_then(offered_name);
    let name = offered
        .or_else(|| last_segment(response.url()))
        .and_then(|n| safe_name(&n))
        .ok_or_else(|| AppError::new("linkNotModel", "no 3D file name"))?;

    let disk = |e: std::io::Error| AppError::new("saveFailed", e);
    tokio::fs::create_dir_all(dir).await.map_err(disk)?;
    let path = dir.join(name);
    let mut file = tokio::fs::File::create(&path).await.map_err(disk)?;
    let mut size = 0u64;
    while let Some(chunk) = response.chunk().await.map_err(failed)? {
        size += chunk.len() as u64;
        if size > max {
            return Err(too_big());
        }
        file.write_all(&chunk).await.map_err(disk)?;
    }
    file.flush().await.map_err(disk)?;
    Ok(path)
}

/// The name in a `Content-Disposition`, the UTF-8 one first.
fn offered_name(header: &str) -> Option<String> {
    let value = |key: &str| {
        header.split(';').find_map(|part| {
            let (k, v) = part.trim().split_once('=')?;
            k.trim().eq_ignore_ascii_case(key).then(|| v.trim())
        })
    };
    if let Some(encoded) = value("filename*") {
        let (_, text) = encoded.rsplit_once('\'')?;
        return Some(percent_decode_str(text).decode_utf8().ok()?.into_owned());
    }
    value("filename").map(|v| v.trim_matches('"').to_owned())
}

fn last_segment(url: &Url) -> Option<String> {
    let last = url.path_segments()?.next_back()?;
    Some(percent_decode_str(last).decode_utf8().ok()?.into_owned())
}

/// A file name that stays inside its folder on every system, or nothing when
/// it isn't a kind of file the app opens.
fn safe_name(name: &str) -> Option<String> {
    let (stem, ext) = name.rsplit_once('.')?;
    let ext = EXTENSIONS.iter().find(|e| ext.eq_ignore_ascii_case(e))?;
    let clean: String = stem
        .chars()
        .map(|c| {
            if c.is_control() || r#"/\:*?"<>|"#.contains(c) {
                '-'
            } else {
                c
            }
        })
        .take(MAX_NAME)
        .collect();
    let clean = clean.trim_matches([' ', '.']);
    let clean = if clean.is_empty() { "model" } else { clean };
    Some(format!("{clean}.{ext}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncReadExt;

    fn one(link: &str) -> OpenLink {
        links([link.to_owned()]).remove(0)
    }

    #[test]
    fn reads_the_address_and_the_site() {
        let link = one("brixell://open?url=https%3A%2F%2Fshop.example%2Fa%2Fcup.3mf%3Fk%3D1%262");
        assert_eq!(link.url, "https://shop.example/a/cup.3mf?k=1&2");
        assert_eq!(link.host, "shop.example");
        // Some browsers put a slash after the host.
        assert_eq!(
            one("brixell://open/?url=https%3A%2F%2Fa.example%2Fx.stl").host,
            "a.example"
        );
    }

    #[test]
    fn refuses_what_is_not_a_plain_https_address() {
        for bad in [
            "brixell://open?url=http%3A%2F%2Fshop.example%2Fcup.3mf",
            "brixell://open?url=file%3A%2F%2F%2Fetc%2Fpasswd",
            "brixell://open?url=https%3A%2F%2Fbank.example%40evil.example%2Fcup.3mf",
            "brixell://open",
            "brixell://print?url=https%3A%2F%2Fshop.example%2Fcup.3mf",
        ] {
            assert_eq!(one(bad).host, "", "{bad}");
        }
        assert!(links(["cup.3mf", "--flag", "https://shop.example"].map(String::from)).is_empty());
    }

    #[test]
    fn names_never_leave_their_folder() {
        assert_eq!(safe_name("../../cup.3mf").unwrap(), "-..-cup.3mf");
        assert_eq!(safe_name(r"C:\x\cup.STL").unwrap(), "C--x-cup.stl");
        assert_eq!(safe_name(" . .3mf").unwrap(), "model.3mf");
        assert_eq!(safe_name("cup.exe"), None);
        assert_eq!(safe_name("cup"), None);
        assert_eq!(
            offered_name("attachment; filename=\"x.3mf\"; filename*=UTF-8''ta%C3%A7a.3mf").unwrap(),
            "taça.3mf"
        );
        assert_eq!(
            offered_name("attachment; filename=\"cup.3mf\"").unwrap(),
            "cup.3mf"
        );
    }

    #[test]
    fn only_drops_the_folders_it_made() {
        let dir = tempfile::tempdir().unwrap();
        let made = dir.path().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&made).unwrap();
        std::fs::write(made.join("cup.3mf"), "x").unwrap();
        std::fs::create_dir(dir.path().join("photos")).unwrap();
        std::fs::write(dir.path().join(uuid::Uuid::new_v4().to_string()), "x").unwrap();
        assert_eq!(leftovers(dir.path()), [made]);
        assert!(leftovers(&dir.path().join("none")).is_empty());
    }

    /// Answers one request with `head` and `body`.
    async fn site(head: &'static str, body: &'static [u8]) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0; 2048];
            let _ = socket.read(&mut request).await;
            let _ = socket.write_all(head.as_bytes()).await;
            let _ = socket.write_all(body).await;
        });
        format!("http://{at}/files/cup.3mf")
    }

    #[tokio::test]
    async fn saves_the_file_with_the_name_the_site_gives() {
        let dir = tempfile::tempdir().unwrap();
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let named = "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Disposition: attachment; filename=\"order 1.3mf\"\r\n\r\n";
        let url = site(named, b"PK12").await;
        let path = fetch(&client, &url, dir.path(), 10).await.unwrap();
        assert_eq!(path, dir.path().join("order 1.3mf"));
        assert_eq!(std::fs::read(path).unwrap(), b"PK12");

        // No length announced: the count while it arrives is what stops it.
        let endless = site(
            "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n",
            b"far too much",
        )
        .await;
        let err = fetch(&client, &endless, dir.path(), 10).await.unwrap_err();
        assert_eq!(err.code, "linkTooBig");

        let gone = site("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n", b"").await;
        let err = fetch(&client, &gone, dir.path(), 10).await.unwrap_err();
        assert_eq!(err.code, "linkFailed");
        assert!(!err.detail.contains("cup.3mf"), "{}", err.detail);
    }

    #[tokio::test]
    async fn plain_http_is_not_fetched() {
        let err = download_link("http://127.0.0.1:9/cup.3mf".into())
            .await
            .unwrap_err();
        assert_eq!(err.code, "linkFailed");
    }

    /// The bundler registers the scheme from the config; the code answers to it.
    #[test]
    fn the_installers_register_this_scheme() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(
            conf["plugins"]["deep-link"]["desktop"]["schemes"],
            serde_json::json!([SCHEME])
        );
    }
}
