//! Plugins published as a GitHub repository, and the list of the ones people
//! sent in. What is installed is always one exact commit: what was looked at
//! is what runs, whatever the repository says tomorrow.

use crate::manifest::is_id;
use crate::package::MAX_BYTES;
use crate::{PluginError, Result};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::time::Duration;

/// Reviewed plugins, one entry each, kept in the app's own repository.
pub const CATALOG_URL: &str =
    "https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/community.json";
const MAX_CATALOG: usize = 2 * 1024 * 1024;

/// A repository, maybe a folder in it, maybe one version of it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Link {
    /// `owner/name`.
    pub repository: String,
    pub reference: Option<String>,
    pub path: Option<String>,
}

fn is_name(s: &str) -> bool {
    (1..=100).contains(&s.len())
        && !s.starts_with('.')
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

pub fn is_commit(s: &str) -> bool {
    s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

impl Link {
    /// Reads `https://github.com/owner/name[/tree/version[/folder]]` or
    /// `owner/name`.
    pub fn parse(text: &str) -> Result<Self> {
        let bad = || PluginError::new("pluginLink", text);
        let text = text.trim().trim_end_matches('/');
        let rest = text
            .strip_prefix("https://")
            .or_else(|| text.strip_prefix("http://"))
            .unwrap_or(text);
        let rest = rest.strip_prefix("www.").unwrap_or(rest);
        let rest = match rest.strip_prefix("github.com/") {
            Some(r) => r,
            // Without the site, only the short form.
            None if rest == text && text.split('/').count() == 2 => rest,
            None => return Err(bad()),
        };
        let parts: Vec<&str> = rest.split('/').collect();
        let [owner, name, more @ ..] = &parts[..] else {
            return Err(bad());
        };
        let name = name.strip_suffix(".git").unwrap_or(name);
        let (reference, folder) = match more {
            [] => (None, &[][..]),
            ["tree" | "commit", r, folder @ ..] => (Some((*r).to_owned()), folder),
            _ => return Err(bad()),
        };
        let good = is_name(owner)
            && is_name(name)
            && reference.as_deref().is_none_or(is_name)
            && folder.iter().all(|f| is_name(f));
        if !good {
            return Err(bad());
        }
        Ok(Self {
            repository: format!("{owner}/{name}"),
            reference,
            path: (!folder.is_empty()).then(|| folder.join("/")),
        })
    }
}

fn client() -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent("brixell-slicer")
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .https_only(true)
        .build()
        .map_err(offline)
}

fn offline(e: reqwest::Error) -> PluginError {
    PluginError::new("pluginOffline", e)
}

async fn get(url: &str, accept: &str, max: usize) -> Result<Vec<u8>> {
    let answer = client()?
        .get(url)
        .header(reqwest::header::ACCEPT, accept)
        .send()
        .await
        .map_err(offline)?;
    match answer.status().as_u16() {
        200 => {}
        404 | 422 => return Err(PluginError::new("pluginNotFound", url)),
        403 | 429 => return Err(PluginError::new("pluginBusy", "GitHub asked to wait")),
        s => return Err(PluginError::new("pluginOffline", format!("status {s}"))),
    }
    let mut data = Vec::new();
    let mut stream = answer.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(offline)?;
        if data.len() + chunk.len() > max {
            return Err(PluginError::new("pluginPackage", "the download is too big"));
        }
        data.extend_from_slice(&chunk);
    }
    Ok(data)
}

/// The commit a link points to now.
pub async fn commit(link: &Link) -> Result<String> {
    if let Some(c) = link.reference.as_ref().filter(|r| is_commit(r)) {
        return Ok(c.clone());
    }
    let url = format!(
        "https://api.github.com/repos/{}/commits/{}",
        link.repository,
        link.reference.as_deref().unwrap_or("HEAD")
    );
    let sha =
        String::from_utf8(get(&url, "application/vnd.github.sha", 200).await?).unwrap_or_default();
    is_commit(sha.trim())
        .then(|| sha.trim().to_owned())
        .ok_or_else(|| PluginError::new("pluginNotFound", &link.repository))
}

/// The zip of one commit.
pub async fn download(repository: &str, commit: &str) -> Result<Vec<u8>> {
    // Read again here: both also come from the catalog and the saved file.
    let link = Link::parse(repository)?;
    if !is_commit(commit) {
        return Err(PluginError::new("pluginLink", commit));
    }
    let url = format!(
        "https://codeload.github.com/{}/zip/{commit}",
        link.repository
    );
    get(&url, "application/zip", 3 * MAX_BYTES as usize).await
}

/// One reviewed plugin of the community.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Listed {
    pub id: String,
    pub name: String,
    pub description: String,
    pub author: String,
    /// The author's public name in the community, when they have one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub creator: Option<String>,
    pub version: String,
    /// `owner/name` on GitHub.
    pub repository: String,
    #[serde(default)]
    pub path: Option<String>,
    /// The reviewed commit.
    pub commit: String,
    /// What it brings, for the filters: `printMode`, `command`, `printer`…
    #[serde(default)]
    pub adds: Vec<String>,
    /// As in its `plugin.json`.
    #[serde(default)]
    pub beta: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Catalog {
    pub plugins: Vec<Listed>,
    /// Plugins found to do harm: id to reason. The app turns them off.
    pub blocked: std::collections::BTreeMap<String, String>,
}

impl Catalog {
    /// Entries this app cannot trust to be well formed are left out.
    pub fn read(bytes: &[u8]) -> Result<Self> {
        let mut c: Self =
            serde_json::from_slice(bytes).map_err(|e| PluginError::new("pluginCatalog", e))?;
        c.plugins.retain(|p| {
            is_id(&p.id)
                && is_commit(&p.commit)
                && Link::parse(&p.repository).is_ok_and(|l| l.repository == p.repository)
                && crate::manifest::version(&p.version).is_some()
        });
        Ok(c)
    }
}

pub async fn catalog() -> Result<Catalog> {
    Catalog::read(&get(CATALOG_URL, "application/json", MAX_CATALOG).await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_links_people_paste() {
        let link = |s: &str| Link::parse(s).map(|l| (l.repository, l.reference, l.path));
        let some = |s: &str| Some(s.to_owned());
        let plain = Ok(("ana/lamp".to_owned(), None, None));
        for s in [
            "ana/lamp",
            "https://github.com/ana/lamp",
            "https://github.com/ana/lamp.git",
            " github.com/ana/lamp/ ",
        ] {
            assert_eq!(link(s), plain, "{s}");
        }
        assert_eq!(
            link("https://github.com/ana/lamp/tree/v2/tools/a"),
            Ok(("ana/lamp".into(), some("v2"), some("tools/a")))
        );
        for bad in [
            "",
            "lamp",
            "https://evil.com/ana/lamp",
            "https://github.com.evil.com/a/b",
            "https://github.com/ana/lamp/issues",
            "ana/..",
            "ana/la mp",
            "https://github.com/ana/lamp/tree/v2/../..",
            "ana/lamp?x=1",
        ] {
            assert!(link(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_catalog_leaves_out_what_is_not_pinned() {
        let entry = |id: &str, commit: &str| {
            serde_json::json!({
                "id": id, "name": "A", "description": "d", "author": "x", "version": "1.0.0",
                "repository": "ana/lamp", "commit": commit
            })
        };
        let c = Catalog::read(
            serde_json::json!({
                "plugins": [entry("good", &"a".repeat(40)), entry("moving", "main"), entry("../x", &"a".repeat(40))],
                "blocked": { "bad-one": "steals files" }
            })
            .to_string()
            .as_bytes(),
        )
        .unwrap();
        assert_eq!(c.plugins.len(), 1);
        assert_eq!(c.blocked["bad-one"], "steals files");
    }

    #[test]
    fn the_catalog_in_this_repository_is_whole() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../docs/plugins/community.json");
        let bytes = std::fs::read(path).unwrap();
        let raw: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        let read = Catalog::read(&bytes).unwrap();
        assert_eq!(read.plugins.len(), raw["plugins"].as_array().unwrap().len());
    }
}
