use crate::provider::{CacheStats, CatalogError};
use serde::Serialize;
use serde::de::DeserializeOwned;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

pub const DEFAULT_MAX_THUMB_BYTES: u64 = 250 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct DiskCache {
    root: PathBuf,
    max_thumb_bytes: u64,
}

impl DiskCache {
    pub fn new(root: PathBuf, max_thumb_bytes: u64) -> Result<Self, CatalogError> {
        let cache = Self {
            root,
            max_thumb_bytes: max_thumb_bytes.max(1024 * 1024),
        };
        cache.ensure_dirs()?;
        Ok(cache)
    }

    pub fn with_default_limits(root: PathBuf) -> Result<Self, CatalogError> {
        Self::new(root, DEFAULT_MAX_THUMB_BYTES)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn meta_dir(&self) -> PathBuf {
        self.root.join("meta")
    }

    fn thumbs_dir(&self) -> PathBuf {
        self.root.join("thumbs")
    }

    fn files_dir(&self) -> PathBuf {
        self.root.join("files")
    }

    fn ensure_dirs(&self) -> Result<(), CatalogError> {
        fs::create_dir_all(self.meta_dir())?;
        fs::create_dir_all(self.thumbs_dir())?;
        fs::create_dir_all(self.files_dir())?;
        Ok(())
    }

    fn meta_path(&self, key: &str) -> PathBuf {
        let hash = hex_sha256(key.as_bytes());
        self.meta_dir().join(format!("{hash}.json"))
    }

    pub fn read_json<T: DeserializeOwned>(&self, key: &str, max_age: Duration) -> Option<T> {
        let path = self.meta_path(key);
        let meta = fs::metadata(&path).ok()?;
        let modified = meta.modified().ok()?;
        let age = SystemTime::now().duration_since(modified).ok()?;
        if age > max_age {
            return None;
        }
        let bytes = fs::read(&path).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    pub fn read_json_stale<T: DeserializeOwned>(&self, key: &str) -> Option<T> {
        let bytes = fs::read(self.meta_path(key)).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    pub fn write_json<T: Serialize>(&self, key: &str, value: &T) -> Result<(), CatalogError> {
        self.ensure_dirs()?;
        let path = self.meta_path(key);
        let bytes = serde_json::to_vec(value)
            .map_err(|e| CatalogError::Api(format!("failed to serialize cache: {e}")))?;
        write_atomic(&path, &bytes)
    }

    pub fn thumb_path(&self, thing_id: u64) -> PathBuf {
        self.thumbs_dir().join(format!("{thing_id}.bin"))
    }

    pub fn thumb_url_path(&self, thing_id: u64, url: &str) -> PathBuf {
        let hash = hex_sha256(url.as_bytes());
        self.thumbs_dir()
            .join(format!("{thing_id}-{}.bin", &hash[..12]))
    }

    pub fn read_thumb(&self, thing_id: u64) -> Option<Vec<u8>> {
        let path = self.thumb_path(thing_id);
        let bytes = fs::read(&path).ok()?;
        if bytes.is_empty() {
            return None;
        }
        // Touch access time approximation by ignoring errors; eviction reads mtime.
        Some(bytes)
    }

    pub fn read_thumb_url(&self, thing_id: u64, url: &str) -> Option<Vec<u8>> {
        let path = self.thumb_url_path(thing_id, url);
        let bytes = fs::read(&path).ok()?;
        if bytes.is_empty() {
            return None;
        }
        Some(bytes)
    }

    pub fn write_thumb(&self, thing_id: u64, bytes: &[u8]) -> Result<PathBuf, CatalogError> {
        self.ensure_dirs()?;
        let path = self.thumb_path(thing_id);
        write_atomic(&path, bytes)?;
        self.evict_thumbs_if_needed()?;
        Ok(path)
    }

    pub fn write_thumb_url(
        &self,
        thing_id: u64,
        url: &str,
        bytes: &[u8],
    ) -> Result<PathBuf, CatalogError> {
        self.ensure_dirs()?;
        let path = self.thumb_url_path(thing_id, url);
        write_atomic(&path, bytes)?;
        self.evict_thumbs_if_needed()?;
        Ok(path)
    }

    pub fn file_path(&self, thing_id: u64, file_id: u64, file_name: &str) -> PathBuf {
        let clean = sanitize_filename(file_name);
        self.files_dir()
            .join(thing_id.to_string())
            .join(format!("{file_id}-{clean}"))
    }

    pub fn existing_file(&self, thing_id: u64, file_id: u64, file_name: &str) -> Option<PathBuf> {
        let path = self.file_path(thing_id, file_id, file_name);
        let meta = fs::metadata(&path).ok()?;
        if meta.is_file() && meta.len() > 0 {
            Some(path)
        } else {
            None
        }
    }

    pub fn has_cached_files(&self, thing_id: u64) -> bool {
        let dir = self.files_dir().join(thing_id.to_string());
        let Ok(entries) = fs::read_dir(dir) else {
            return false;
        };
        entries.flatten().any(|e| {
            let p = e.path();
            p.is_file() && p.extension().and_then(|s| s.to_str()) != Some("part")
        })
    }

    pub fn part_path(final_path: &Path) -> PathBuf {
        let mut os = final_path.as_os_str().to_os_string();
        os.push(".part");
        PathBuf::from(os)
    }

    pub fn stats(&self) -> CacheStats {
        let meta_bytes = dir_size(&self.meta_dir());
        let thumb_bytes = dir_size(&self.thumbs_dir());
        let file_bytes = dir_size(&self.files_dir());
        let cached_model_count = fs::read_dir(self.files_dir())
            .map(|rd| rd.flatten().filter(|e| e.path().is_dir()).count())
            .unwrap_or(0);
        CacheStats {
            meta_bytes,
            thumb_bytes,
            file_bytes,
            cached_model_count,
            max_thumb_bytes: self.max_thumb_bytes,
        }
    }

    pub fn clear_ephemeral(
        &self,
        pinned_thing_ids: &HashSet<u64>,
    ) -> Result<CacheStats, CatalogError> {
        clear_dir_entries(&self.meta_dir())?;
        if let Ok(entries) = fs::read_dir(self.thumbs_dir()) {
            for entry in entries.flatten() {
                let path = entry.path();
                let keep = path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .and_then(|s| s.split('-').next())
                    .and_then(|s| s.parse::<u64>().ok())
                    .is_some_and(|id| pinned_thing_ids.contains(&id));
                if !keep {
                    let _ = fs::remove_file(path);
                }
            }
        }
        if let Ok(entries) = fs::read_dir(self.files_dir()) {
            for entry in entries.flatten() {
                let path = entry.path();
                let keep = path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .and_then(|s| s.parse::<u64>().ok())
                    .is_some_and(|id| pinned_thing_ids.contains(&id));
                if !keep {
                    if path.is_dir() {
                        let _ = fs::remove_dir_all(path);
                    } else {
                        let _ = fs::remove_file(path);
                    }
                }
            }
        }
        Ok(self.stats())
    }

    fn evict_thumbs_if_needed(&self) -> Result<(), CatalogError> {
        let Ok(entries) = fs::read_dir(self.thumbs_dir()) else {
            return Ok(());
        };
        let mut files: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
        let mut total = 0u64;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) == Some("part") {
                continue;
            }
            if let Ok(meta) = entry.metadata()
                && meta.is_file()
            {
                let len = meta.len();
                let mtime = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
                total = total.saturating_add(len);
                files.push((path, len, mtime));
            }
        }
        if total <= self.max_thumb_bytes {
            return Ok(());
        }
        files.sort_by_key(|(_, _, mtime)| *mtime);
        for (path, len, _) in files {
            if total <= self.max_thumb_bytes {
                break;
            }
            if fs::remove_file(path).is_ok() {
                total = total.saturating_sub(len);
            }
        }
        Ok(())
    }
}

pub fn sha256_file(path: &Path) -> Result<String, CatalogError> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buf)?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
    }
    Ok(hex_encode(&hasher.finalize()))
}

pub fn hex_sha256(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex_encode(&hasher.finalize())
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(out, "{b:02x}");
    }
    out
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), CatalogError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let part = DiskCache::part_path(path);
    fs::write(&part, bytes)?;
    // `rename` replaces the old file on every system, so there is always one whole copy.
    fs::rename(&part, path)?;
    Ok(())
}

pub fn sanitize_filename(name: &str) -> String {
    let leaf = name.rsplit(['/', '\\']).next().unwrap_or("model.stl");
    let cleaned: String = leaf
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "model.stl".to_owned()
    } else {
        trimmed.to_owned()
    }
}

fn dir_size(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            total = total.saturating_add(dir_size(&path));
        } else if let Ok(meta) = entry.metadata() {
            total = total.saturating_add(meta.len());
        }
    }
    total
}

fn clear_dir_entries(dir: &Path) -> Result<(), CatalogError> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Ok(());
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            fs::remove_dir_all(path)?;
        } else {
            fs::remove_file(path)?;
        }
    }
    Ok(())
}
