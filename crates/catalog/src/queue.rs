use crate::provider::{CatalogError, CatalogFile};
use crate::thingiverse::ThingiverseClient;
use brixell_core::engine::CancelToken;
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::Semaphore;

const MAX_CONCURRENT_DOWNLOADS: usize = 4;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DownloadStatus {
    Queued,
    Downloading,
    Completed,
    Cancelled,
    Failed,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub task_id: String,
    pub thing_id: u64,
    pub file_id: u64,
    pub file_name: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub status: DownloadStatus,
    pub cached_path: Option<String>,
    pub error_code: Option<String>,
    pub error_detail: Option<String>,
}

#[derive(Debug)]
pub struct DownloadQueue {
    permits: Arc<Semaphore>,
    tokens: Arc<Mutex<HashMap<String, CancelToken>>>,
}

impl Default for DownloadQueue {
    fn default() -> Self {
        Self::new(MAX_CONCURRENT_DOWNLOADS)
    }
}

impl DownloadQueue {
    pub fn new(max_concurrent: usize) -> Self {
        Self {
            permits: Arc::new(Semaphore::new(max_concurrent.max(1))),
            tokens: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn make_task_id(thing_id: u64, file_id: u64) -> String {
        format!("{thing_id}:{file_id}")
    }

    pub async fn download<F>(
        &self,
        client: ThingiverseClient,
        thing_id: u64,
        file: CatalogFile,
        mut emit: F,
    ) -> Result<PathBuf, CatalogError>
    where
        F: FnMut(DownloadProgress) + Send,
    {
        let task_id = Self::make_task_id(thing_id, file.id);
        let cancel = CancelToken::default();
        {
            let mut map = self
                .tokens
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if let Some(prev) = map.insert(task_id.clone(), cancel.clone()) {
                prev.cancel();
            }
        }

        emit(DownloadProgress {
            task_id: task_id.clone(),
            thing_id,
            file_id: file.id,
            file_name: file.name.clone(),
            downloaded_bytes: 0,
            total_bytes: (file.size_bytes > 0).then_some(file.size_bytes),
            status: DownloadStatus::Queued,
            cached_path: None,
            error_code: None,
            error_detail: None,
        });

        let permit = self
            .permits
            .acquire()
            .await
            .map_err(|_| CatalogError::Cancelled)?;

        if cancel.is_cancelled() {
            drop(permit);
            self.remove_token(&task_id);
            emit(DownloadProgress {
                task_id,
                thing_id,
                file_id: file.id,
                file_name: file.name,
                downloaded_bytes: 0,
                total_bytes: None,
                status: DownloadStatus::Cancelled,
                cached_path: None,
                error_code: Some(CatalogError::Cancelled.code().to_owned()),
                error_detail: Some(CatalogError::Cancelled.to_string()),
            });
            return Err(CatalogError::Cancelled);
        }

        let mut last_emit = Instant::now() - Duration::from_millis(200);
        let result = client
            .download_file_streaming(thing_id, &file, &cancel, |downloaded, total| {
                if last_emit.elapsed() >= Duration::from_millis(150) || total == Some(downloaded) {
                    last_emit = Instant::now();
                    emit(DownloadProgress {
                        task_id: task_id.clone(),
                        thing_id,
                        file_id: file.id,
                        file_name: file.name.clone(),
                        downloaded_bytes: downloaded,
                        total_bytes: total,
                        status: DownloadStatus::Downloading,
                        cached_path: None,
                        error_code: None,
                        error_detail: None,
                    });
                }
            })
            .await;

        drop(permit);
        self.remove_token(&task_id);

        match result {
            Ok(path) => {
                let bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                emit(DownloadProgress {
                    task_id,
                    thing_id,
                    file_id: file.id,
                    file_name: file.name,
                    downloaded_bytes: bytes,
                    total_bytes: Some(bytes),
                    status: DownloadStatus::Completed,
                    cached_path: Some(path.to_string_lossy().into_owned()),
                    error_code: None,
                    error_detail: None,
                });
                Ok(path)
            }
            Err(err) => {
                let status = if matches!(err, CatalogError::Cancelled) {
                    DownloadStatus::Cancelled
                } else {
                    DownloadStatus::Failed
                };
                emit(DownloadProgress {
                    task_id,
                    thing_id,
                    file_id: file.id,
                    file_name: file.name,
                    downloaded_bytes: 0,
                    total_bytes: None,
                    status,
                    cached_path: None,
                    error_code: Some(err.code().to_owned()),
                    error_detail: Some(err.to_string()),
                });
                Err(err)
            }
        }
    }

    pub fn cancel(&self, task_id: &str) -> bool {
        let map = self
            .tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(tok) = map.get(task_id) {
            tok.cancel();
            true
        } else {
            false
        }
    }

    pub fn cancel_all(&self) {
        let map = self
            .tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        for tok in map.values() {
            tok.cancel();
        }
    }

    fn remove_token(&self, task_id: &str) {
        let mut map = self
            .tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        map.remove(task_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cache::DiskCache;
    use crate::provider::SecretToken;

    #[tokio::test]
    async fn reuses_cached_file_and_emits_completed() {
        let dir = tempfile::tempdir().unwrap();
        let cache = Arc::new(DiskCache::with_default_limits(dir.path().to_path_buf()).unwrap());
        let cached = cache.file_path(99, 1, "benchy.stl");
        std::fs::create_dir_all(cached.parent().unwrap()).unwrap();
        std::fs::write(&cached, b"solid benchy\nendsolid benchy\n").unwrap();

        let client =
            ThingiverseClient::with_base_url("http://127.0.0.1:9", SecretToken::new("tok"), cache)
                .unwrap();
        let queue = DownloadQueue::default();
        let mut events = Vec::new();

        let out = queue
            .download(
                client,
                99,
                CatalogFile {
                    id: 1,
                    name: "benchy.stl".into(),
                    size_bytes: 28,
                    format: "stl".into(),
                    download_url: "http://127.0.0.1:9/unused".into(),
                    thumbnail_url: None,
                    cached_path: None,
                },
                |p| events.push(p),
            )
            .await
            .unwrap();

        assert_eq!(out, cached);
        assert_eq!(events.first().unwrap().status, DownloadStatus::Queued);
        assert_eq!(events.last().unwrap().status, DownloadStatus::Completed);
    }
}
