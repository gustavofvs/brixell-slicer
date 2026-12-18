//! 3D Model Hub backend (`brixell-catalog`): Thingiverse REST client, disk cache,
//! settings parser, background download queue and local-first library.

pub mod cache;
pub mod library;
pub mod parser;
pub mod provider;
pub mod queue;
pub mod thingiverse;

pub use cache::{DEFAULT_MAX_THUMB_BYTES, DiskCache, hex_sha256, sha256_file};
pub use library::{
    Collection, JournalSlot, LibrarySnapshot, LibraryStore, LocalVariant, PrintJournalEntry,
    PrintOutcome, SavedThing,
};
pub use parser::{
    Confidence, ParsedRecommendations, SuggestedSetting, has_no_supports_hint,
    parse_recommendations,
};
pub use provider::{
    CacheStats, CatalogDetail, CatalogError, CatalogFile, CatalogSummary, DetailPart, LicenseInfo,
    PartCountFilter, SearchFilters, SearchPage, SearchQuery, SecretToken, SortOrder, TokenSource,
    TokenStatus,
};
pub use queue::{DownloadProgress, DownloadQueue, DownloadStatus};
pub use thingiverse::{ThingiverseClient, matches_summary_filters};

#[cfg(test)]
mod tests {
    use super::*;
    use brixell_core::engine::CancelToken;
    use std::collections::HashSet;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn start_mock_server<F>(handler: F) -> String
    where
        F: Fn(String) -> (u16, Vec<(&'static str, String)>, Vec<u8>) + Send + Sync + 'static,
    {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handler = Arc::new(handler);
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let handler = Arc::clone(&handler);
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 4096];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).into_owned();
                    let first_line = req.lines().next().unwrap_or_default().to_owned();
                    let (status, headers, body) = handler(first_line);
                    let reason = match status {
                        200 => "OK",
                        401 => "Unauthorized",
                        429 => "Too Many Requests",
                        _ => "Error",
                    };
                    let mut head = format!(
                        "HTTP/1.1 {status} {reason}\r\nContent-Length: {}\r\nConnection: close\r\n",
                        body.len()
                    );
                    for (k, v) in headers {
                        head.push_str(&format!("{k}: {v}\r\n"));
                    }
                    head.push_str("\r\n");
                    let _ = socket.write_all(head.as_bytes()).await;
                    let _ = socket.write_all(&body).await;
                });
            }
        });
        format!("http://{addr}")
    }

    #[test]
    fn license_parses_commercial_vs_non_commercial() {
        let cc_by = LicenseInfo::from_raw("Creative Commons - Attribution");
        assert!(cc_by.commercial_allowed);
        assert!(cc_by.attribution_required);

        let cc_nc = LicenseInfo::from_raw("Creative Commons - Attribution - Non-Commercial");
        assert!(!cc_nc.commercial_allowed);

        let cc0 = LicenseInfo::from_raw("cc0");
        assert!(cc0.commercial_allowed);
        assert!(!cc0.attribution_required);
    }

    #[tokio::test]
    async fn search_handles_rate_limit_retry_and_cache() {
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_ref = Arc::clone(&calls);
        let base = start_mock_server(move |req_line| {
            let n = calls_ref.fetch_add(1, Ordering::SeqCst);
            if req_line.contains("/search/") && n == 0 {
                return (
                    429,
                    vec![("Retry-After", "1".to_owned())],
                    br#"{"error":"slow down"}"#.to_vec(),
                );
            }
            let json = serde_json::json!({
                "total": 2,
                "hits": [
                    {
                        "id": 101,
                        "name": "Suporte Kobra",
                        "thumbnail": "",
                        "like_count": 40,
                        "make_count": 5,
                        "file_count": 2,
                        "license": "Creative Commons - Attribution",
                        "creator": { "name": "gustavo" }
                    },
                    {
                        "id": 102,
                        "name": "Sem Makes",
                        "thumbnail": "",
                        "like_count": 10,
                        "make_count": 0,
                        "file_count": 1,
                        "license": "cc-by-nc",
                        "creator": { "name": "ana" }
                    }
                ]
            });
            (
                200,
                vec![("Content-Type", "application/json".to_owned())],
                serde_json::to_vec(&json).unwrap(),
            )
        })
        .await;

        let dir = tempfile::tempdir().unwrap();
        let cache = Arc::new(DiskCache::with_default_limits(dir.path().to_path_buf()).unwrap());
        let client =
            ThingiverseClient::with_base_url(&base, SecretToken::new("tok"), cache).unwrap();

        let query = SearchQuery {
            term: "kobra".into(),
            page: 1,
            per_page: 20,
            filters: SearchFilters {
                has_makes: true,
                commercial_only: true,
                ..Default::default()
            },
        };

        let page1 = client.search(&query).await.unwrap();
        assert!(!page1.from_cache);
        assert_eq!(page1.items.len(), 1);
        assert_eq!(page1.items[0].id, 101);
        assert_eq!(calls.load(Ordering::SeqCst), 2);

        // Second call comes straight from disk cache without hitting mock server.
        let page2 = client.search(&query).await.unwrap();
        assert!(page2.from_cache);
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn streaming_download_writes_atomically_and_cleans_part_on_cancel() {
        let base = start_mock_server(|req_line| {
            if req_line.contains("/files/77/download") {
                return (
                    200,
                    vec![("Content-Type", "application/octet-stream".to_owned())],
                    b"solid cube\nendsolid cube\n".to_vec(),
                );
            }
            (404, vec![], Vec::new())
        })
        .await;

        let dir = tempfile::tempdir().unwrap();
        let cache = Arc::new(DiskCache::with_default_limits(dir.path().to_path_buf()).unwrap());
        let client =
            ThingiverseClient::with_base_url(&base, SecretToken::new("tok"), Arc::clone(&cache))
                .unwrap();

        let file = CatalogFile {
            id: 77,
            name: "../evil/cube.stl".into(),
            size_bytes: 24,
            format: "stl".into(),
            download_url: format!("{base}/files/77/download"),
            thumbnail_url: None,
            cached_path: None,
        };

        let cancelled = CancelToken::default();
        cancelled.cancel();
        let err = client
            .download_file_streaming(500, &file, &cancelled, |_, _| {})
            .await
            .unwrap_err();
        assert_eq!(err.code(), "downloadCancelled");
        assert!(!DiskCache::part_path(&cache.file_path(500, 77, &file.name)).exists());

        let token = CancelToken::default();
        let saved = client
            .download_file_streaming(500, &file, &token, |_, _| {})
            .await
            .unwrap();
        assert!(saved.exists());
        assert!(saved.ends_with("77-cube.stl"));
        assert!(cache.has_cached_files(500));

        // Clearing ephemeral cache keeps pinned models and deletes unpinned ones.
        let mut pinned = HashSet::new();
        pinned.insert(500);
        let stats = cache.clear_ephemeral(&pinned).unwrap();
        assert_eq!(stats.cached_model_count, 1);
        let stats_empty = cache.clear_ephemeral(&HashSet::new()).unwrap();
        assert_eq!(stats_empty.cached_model_count, 0);
    }

    #[tokio::test]
    async fn popular_pagination_signals_has_more_until_empty_page() {
        let base = start_mock_server(|req_line| {
            if req_line.contains("/popular?page=1&per_page=20") {
                let body = serde_json::json!([
                    {
                        "id": 201,
                        "name": "Suporte 1",
                        "creator": { "name": "maker" },
                        "like_count": 5,
                        "make_count": 1,
                        "file_count": 1,
                        "license": "cc-by"
                    }
                ])
                .to_string()
                .into_bytes();
                return (
                    200,
                    vec![("Content-Type", "application/json".to_owned())],
                    body,
                );
            }
            if req_line.contains("/popular?page=2&per_page=20") {
                return (
                    200,
                    vec![("Content-Type", "application/json".to_owned())],
                    b"[]".to_vec(),
                );
            }
            (404, vec![], Vec::new())
        })
        .await;

        let dir = tempfile::tempdir().unwrap();
        let cache = Arc::new(DiskCache::with_default_limits(dir.path().to_path_buf()).unwrap());
        let client =
            ThingiverseClient::with_base_url(&base, SecretToken::new("tok"), cache).unwrap();

        let p1 = client.popular(1, 20).await.unwrap();
        assert!(p1.has_more);
        assert_eq!(p1.items.len(), 1);

        let p2 = client.popular(2, 20).await.unwrap();
        assert!(!p2.has_more);
        assert!(p2.items.is_empty());
    }
}
