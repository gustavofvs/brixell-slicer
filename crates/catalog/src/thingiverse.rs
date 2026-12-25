use crate::cache::{DiskCache, write_atomic};
use crate::provider::{
    CatalogDetail, CatalogError, CatalogFile, CatalogSummary, DetailPart, LicenseInfo,
    PartCountFilter, SearchFilters, SearchPage, SearchQuery, SecretToken, SortOrder,
};
use brixell_core::engine::CancelToken;
use brixell_core::product;
use futures_util::StreamExt;
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use reqwest::StatusCode;
use serde::Deserialize;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use url::Url;

pub const DEFAULT_BASE_URL: &str = "https://api.thingiverse.com";
const SEARCH_CACHE_TTL: Duration = Duration::from_secs(10 * 60);
const DETAIL_CACHE_TTL: Duration = Duration::from_secs(60 * 60);
const MAX_THUMB_BYTES: usize = 15 * 1024 * 1024;
const MAX_RETRIES: usize = 2;

#[derive(Clone)]
pub struct ThingiverseClient {
    base_url: String,
    http: reqwest::Client,
    token: SecretToken,
    cache: Arc<DiskCache>,
}

impl ThingiverseClient {
    pub fn new(token: SecretToken, cache: Arc<DiskCache>) -> Result<Self, CatalogError> {
        Self::with_base_url(DEFAULT_BASE_URL, token, cache)
    }

    pub fn with_base_url(
        base_url: &str,
        token: SecretToken,
        cache: Arc<DiskCache>,
    ) -> Result<Self, CatalogError> {
        if token.is_empty() {
            return Err(CatalogError::NoToken);
        }
        let user_agent = format!("{}/{}", product::NAME, product::VERSION);
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .user_agent(user_agent)
            .build()
            .map_err(|e| CatalogError::Api(format!("http client init failed: {e}")))?;

        Ok(Self {
            base_url: base_url.trim_end_matches('/').to_owned(),
            http,
            token,
            cache,
        })
    }

    pub fn cache(&self) -> &Arc<DiskCache> {
        &self.cache
    }

    pub async fn test_token(&self) -> Result<(), CatalogError> {
        let url = format!("{}/popular?page=1&per_page=1", self.base_url);
        let _ = self.get_json::<serde_json::Value>(&url).await?;
        Ok(())
    }

    pub async fn popular(&self, page: u32, per_page: u32) -> Result<SearchPage, CatalogError> {
        self.search(&SearchQuery {
            term: String::new(),
            page,
            per_page,
            filters: SearchFilters::default(),
        })
        .await
    }

    pub async fn search(&self, query: &SearchQuery) -> Result<SearchPage, CatalogError> {
        let page = query.page.max(1);
        let per_page = query.per_page.clamp(1, 30);
        let cache_key = format!(
            "search:v2:{}:{page}:{per_page}:{}",
            query.term.trim(),
            serde_json::to_string(&query.filters).unwrap_or_default()
        );

        if let Some(mut cached) = self
            .cache
            .read_json::<SearchPage>(&cache_key, SEARCH_CACHE_TTL)
        {
            cached.from_cache = true;
            return Ok(cached);
        }

        let term = query.term.trim();
        let url = if term.is_empty() {
            let endpoint = match query.filters.sort {
                SortOrder::Newest => "newest",
                _ => "popular",
            };
            format!(
                "{}/{endpoint}?page={page}&per_page={per_page}",
                self.base_url
            )
        } else {
            let encoded = utf8_percent_encode(term, NON_ALPHANUMERIC).to_string();
            format!(
                "{}/search/{encoded}?type=things&page={page}&per_page={per_page}&sort={}",
                self.base_url,
                query.filters.sort.thingiverse_param()
            )
        };

        let result = if term.is_empty() {
            self.get_json::<Vec<RawThingSummary>>(&url)
                .await
                .map(|hits| {
                    let raw_count = hits.len() as u32;
                    let has_more = raw_count > 0 && page < 200;
                    let total = if has_more {
                        page * per_page + per_page
                    } else {
                        (page - 1) * per_page + raw_count
                    };
                    (total, has_more, hits)
                })
        } else {
            self.get_json::<RawSearchEnvelope>(&url).await.map(|env| {
                let has_more = !env.hits.is_empty() && (page * per_page) < env.total;
                (env.total, has_more, env.hits)
            })
        };

        match result {
            Ok((total, has_more, hits)) => {
                let mut items: Vec<CatalogSummary> = hits
                    .into_iter()
                    .map(|raw| raw.into_summary(&self.cache))
                    .filter(|s| matches_summary_filters(s, &query.filters))
                    .collect();

                // If `sort == Makes` on popular listing, sort locally as well.
                if term.is_empty() && query.filters.sort == SortOrder::Makes {
                    items.sort_by_key(|a| std::cmp::Reverse(a.make_count));
                }

                let page_result = SearchPage {
                    items,
                    total,
                    page,
                    per_page,
                    has_more,
                    from_cache: false,
                };
                let _ = self.cache.write_json(&cache_key, &page_result);
                Ok(page_result)
            }
            Err(err)
                if matches!(
                    err,
                    CatalogError::RateLimit { .. } | CatalogError::Offline(_)
                ) =>
            {
                if let Some(mut stale) = self.cache.read_json_stale::<SearchPage>(&cache_key) {
                    stale.from_cache = true;
                    return Ok(stale);
                }
                Err(err)
            }
            Err(err) => Err(err),
        }
    }

    pub async fn thing_detail(&self, thing_id: u64) -> Result<CatalogDetail, CatalogError> {
        let cache_key = format!("detail:v2:{thing_id}");
        if let Some(mut cached) = self
            .cache
            .read_json::<CatalogDetail>(&cache_key, DETAIL_CACHE_TTL)
        {
            self.refresh_cached_paths(&mut cached);
            return Ok(cached);
        }

        let detail_url = format!("{}/things/{thing_id}", self.base_url);
        let files_url = format!("{}/things/{thing_id}/files", self.base_url);
        let images_url = format!("{}/things/{thing_id}/images", self.base_url);

        let (detail_res, images_res) = tokio::join!(
            async {
                tokio::try_join!(
                    self.get_json::<RawThingDetail>(&detail_url),
                    self.get_json::<Vec<RawThingFile>>(&files_url)
                )
            },
            self.get_json::<Vec<RawThingImage>>(&images_url),
        );
        let raw_images = images_res.unwrap_or_default();

        match detail_res {
            Ok((raw_detail, raw_files)) => {
                let mut detail = raw_detail.into_detail(raw_files, raw_images, &self.cache);
                self.refresh_cached_paths(&mut detail);
                let _ = self.cache.write_json(&cache_key, &detail);
                Ok(detail)
            }
            Err(err)
                if matches!(
                    err,
                    CatalogError::RateLimit { .. } | CatalogError::Offline(_)
                ) =>
            {
                if let Some(mut stale) = self.cache.read_json_stale::<CatalogDetail>(&cache_key) {
                    self.refresh_cached_paths(&mut stale);
                    return Ok(stale);
                }
                Err(err)
            }
            Err(err) => Err(err),
        }
    }

    pub async fn fetch_thumbnail(&self, thing_id: u64, url: &str) -> Result<Vec<u8>, CatalogError> {
        if let Some(bytes) = self.cache.read_thumb_url(thing_id, url) {
            return Ok(bytes);
        }
        if url.trim().is_empty() {
            return Err(CatalogError::Api("empty thumbnail url".to_owned()));
        }
        let mut req = self.http.get(url).timeout(Duration::from_secs(20));
        if self.is_same_api_host(url) {
            req = req.bearer_auth(self.token.expose());
        }
        let resp = req
            .send()
            .await
            .map_err(|e| CatalogError::Offline(sanitize_reqwest_error(&e)))?;
        if !resp.status().is_success() {
            return Err(map_status(resp.status(), resp.headers()));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| CatalogError::Offline(sanitize_reqwest_error(&e)))?;
        if bytes.is_empty() || bytes.len() > MAX_THUMB_BYTES {
            return Err(CatalogError::Api(
                "invalid thumbnail payload size".to_owned(),
            ));
        }
        let vec = bytes.to_vec();
        let _ = self.cache.write_thumb_url(thing_id, url, &vec);
        Ok(vec)
    }

    pub async fn download_file_streaming<F>(
        &self,
        thing_id: u64,
        file: &CatalogFile,
        cancel: &CancelToken,
        mut on_progress: F,
    ) -> Result<PathBuf, CatalogError>
    where
        F: FnMut(u64, Option<u64>),
    {
        if let Some(existing) = self.cache.existing_file(thing_id, file.id, &file.name) {
            let size = std::fs::metadata(&existing)
                .map(|m| m.len())
                .unwrap_or(file.size_bytes);
            on_progress(size, Some(size));
            return Ok(existing);
        }
        if cancel.is_cancelled() {
            return Err(CatalogError::Cancelled);
        }

        let final_path = self.cache.file_path(thing_id, file.id, &file.name);
        if let Some(parent) = final_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let part_path = DiskCache::part_path(&final_path);

        let url = if file.download_url.trim().is_empty() {
            format!("{}/files/{}/download", self.base_url, file.id)
        } else {
            file.download_url.clone()
        };

        let mut req = self.http.get(&url);
        if self.is_same_api_host(&url) {
            req = req.bearer_auth(self.token.expose());
        }

        let resp = req
            .send()
            .await
            .map_err(|e| CatalogError::Offline(sanitize_reqwest_error(&e)))?;

        if !resp.status().is_success() {
            return Err(map_status(resp.status(), resp.headers()));
        }

        let total = resp.content_length().or(if file.size_bytes > 0 {
            Some(file.size_bytes)
        } else {
            None
        });

        let mut out = tokio::fs::File::create(&part_path).await?;
        let mut stream = resp.bytes_stream();
        let mut downloaded = 0u64;

        loop {
            if cancel.is_cancelled() {
                drop(out);
                let _ = tokio::fs::remove_file(&part_path).await;
                return Err(CatalogError::Cancelled);
            }

            let next_chunk = tokio::time::timeout(Duration::from_secs(30), stream.next()).await;
            let chunk = match next_chunk {
                Ok(Some(Ok(bytes))) => bytes,
                Ok(Some(Err(err))) => {
                    drop(out);
                    let _ = tokio::fs::remove_file(&part_path).await;
                    return Err(CatalogError::Offline(sanitize_reqwest_error(&err)));
                }
                Ok(None) => break,
                Err(_) => {
                    drop(out);
                    let _ = tokio::fs::remove_file(&part_path).await;
                    return Err(CatalogError::Offline(
                        "download stream timed out".to_owned(),
                    ));
                }
            };

            out.write_all(&chunk).await?;
            downloaded = downloaded.saturating_add(chunk.len() as u64);
            on_progress(downloaded, total);
        }

        out.flush().await?;
        drop(out);

        if final_path.exists() {
            let _ = tokio::fs::remove_file(&final_path).await;
        }
        tokio::fs::rename(&part_path, &final_path).await?;
        on_progress(downloaded, total.or(Some(downloaded)));
        Ok(final_path)
    }

    pub fn write_cached_thumb_raw(
        &self,
        thing_id: u64,
        bytes: &[u8],
    ) -> Result<PathBuf, CatalogError> {
        write_atomic(&self.cache.thumb_path(thing_id), bytes)?;
        Ok(self.cache.thumb_path(thing_id))
    }

    fn refresh_cached_paths(&self, detail: &mut CatalogDetail) {
        for file in &mut detail.files {
            file.cached_path = self
                .cache
                .existing_file(detail.summary.id, file.id, &file.name)
                .map(|p| p.to_string_lossy().into_owned());
        }
        detail.summary.is_cached_offline = self.cache.has_cached_files(detail.summary.id);
    }

    fn is_same_api_host(&self, target_url: &str) -> bool {
        let Ok(base) = Url::parse(&self.base_url) else {
            return false;
        };
        let Ok(target) = Url::parse(target_url) else {
            return false;
        };
        base.host_str() == target.host_str()
    }

    async fn get_json<T: for<'de> Deserialize<'de>>(&self, url: &str) -> Result<T, CatalogError> {
        let mut attempt = 0usize;
        loop {
            let resp = self
                .http
                .get(url)
                .bearer_auth(self.token.expose())
                .timeout(Duration::from_secs(30))
                .send()
                .await
                .map_err(|e| CatalogError::Offline(sanitize_reqwest_error(&e)))?;

            let status = resp.status();
            if status.is_success() {
                let mut answer = resp
                    .json::<serde_json::Value>()
                    .await
                    .map_err(|e| CatalogError::Api(format!("invalid JSON from catalog: {e}")))?;
                crate::mojibake::repair(&mut answer);
                return serde_json::from_value(answer)
                    .map_err(|e| CatalogError::Api(format!("invalid JSON from catalog: {e}")));
            }

            let err = map_status(status, resp.headers());
            let should_retry = match &err {
                CatalogError::RateLimit { retry_after_secs } => {
                    attempt < MAX_RETRIES && *retry_after_secs <= 3
                }
                CatalogError::Api(_) if status.is_server_error() => attempt < MAX_RETRIES,
                _ => false,
            };

            if !should_retry {
                return Err(err);
            }

            let wait_ms = match err {
                CatalogError::RateLimit { retry_after_secs } => retry_after_secs.max(1) * 1000,
                _ => 250 * (attempt as u64 + 1),
            };
            tokio::time::sleep(Duration::from_millis(wait_ms)).await;
            attempt += 1;
        }
    }
}

pub fn matches_summary_filters(summary: &CatalogSummary, filters: &SearchFilters) -> bool {
    if filters.has_makes && summary.make_count == 0 {
        return false;
    }
    if let Some(min) = filters.min_makes
        && summary.make_count < min
    {
        return false;
    }
    if filters.commercial_only && !summary.license.commercial_allowed {
        return false;
    }
    if filters.personal_only && summary.license.commercial_allowed {
        return false;
    }
    match filters.part_count {
        PartCountFilter::Any => {}
        PartCountFilter::Single => {
            if summary.file_count > 1 {
                return false;
            }
        }
        PartCountFilter::Multi => {
            if summary.file_count <= 1 {
                return false;
            }
        }
    }
    !filters.no_supports_only
        || crate::parser::has_no_supports_hint(&summary.title, &summary.tags, None)
}

fn map_status(status: StatusCode, headers: &reqwest::header::HeaderMap) -> CatalogError {
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        return CatalogError::Auth;
    }
    if status == StatusCode::TOO_MANY_REQUESTS {
        let retry_after_secs = headers
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(5);
        return CatalogError::RateLimit { retry_after_secs };
    }
    CatalogError::Api(format!("HTTP {status}"))
}

fn sanitize_reqwest_error(err: &reqwest::Error) -> String {
    if err.is_timeout() {
        "request timed out".to_owned()
    } else if err.is_connect() {
        "could not connect to catalog".to_owned()
    } else {
        "network error".to_owned()
    }
}

#[derive(Debug, Deserialize)]
struct RawSearchEnvelope {
    #[serde(default)]
    total: u32,
    #[serde(default)]
    hits: Vec<RawThingSummary>,
}

#[derive(Debug, Deserialize)]
struct RawCreator {
    #[serde(default)]
    name: String,
    #[serde(default)]
    thumbnail: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawThingSummary {
    id: u64,
    #[serde(default)]
    name: String,
    #[serde(default)]
    thumbnail: String,
    #[serde(default)]
    like_count: u32,
    #[serde(default)]
    make_count: u32,
    #[serde(default)]
    file_count: u32,
    #[serde(default)]
    license: String,
    #[serde(default)]
    tags: Vec<RawTag>,
    creator: Option<RawCreator>,
}

impl RawThingSummary {
    fn into_summary(self, cache: &DiskCache) -> CatalogSummary {
        CatalogSummary {
            provider: "thingiverse".to_owned(),
            id: self.id,
            title: self.name,
            creator: self.creator.map(|c| c.name).unwrap_or_default(),
            thumbnail_url: self.thumbnail,
            like_count: self.like_count,
            make_count: self.make_count,
            file_count: self.file_count,
            license: LicenseInfo::from_raw(&self.license),
            tags: self.tags.into_iter().map(|t| t.name).collect(),
            is_cached_offline: cache.has_cached_files(self.id),
            is_favorite: false,
        }
    }
}

#[derive(Debug, Deserialize)]
struct RawDetailPart {
    #[serde(default, rename = "type")]
    kind: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    data: serde_json::Value,
}

#[derive(Debug, Deserialize)]
struct RawTag {
    #[serde(default)]
    name: String,
}

#[derive(Debug, Deserialize)]
struct RawImageSize {
    #[serde(default, rename = "type")]
    kind: String,
    #[serde(default)]
    size: String,
    #[serde(default)]
    url: String,
}

#[derive(Debug, Deserialize)]
struct RawThingImage {
    #[serde(default)]
    sizes: Vec<RawImageSize>,
}

impl RawThingImage {
    fn pick_gallery_url(&self) -> Option<String> {
        let pick = |kind: &str, size: &str| {
            self.sizes
                .iter()
                .find(|s| s.kind == kind && s.size == size && !s.url.trim().is_empty())
                .map(|s| s.url.trim().to_owned())
        };
        pick("display", "large")
            .or_else(|| pick("display", "medium"))
            .or_else(|| pick("preview", "featured"))
            .or_else(|| {
                self.sizes
                    .iter()
                    .find(|s| !s.url.trim().is_empty())
                    .map(|s| s.url.trim().to_owned())
            })
    }
}

#[derive(Debug, Deserialize)]
struct RawThingDetail {
    id: u64,
    #[serde(default)]
    name: String,
    #[serde(default)]
    thumbnail: String,
    #[serde(default)]
    preview_image: String,
    #[serde(default)]
    public_url: String,
    #[serde(default)]
    like_count: u32,
    #[serde(default)]
    make_count: u32,
    #[serde(default)]
    download_count: u32,
    #[serde(default)]
    view_count: u32,
    #[serde(default)]
    collect_count: u32,
    #[serde(default)]
    added: String,
    #[serde(default)]
    file_count: u32,
    #[serde(default)]
    license: String,
    creator: Option<RawCreator>,
    #[serde(default)]
    description: String,
    #[serde(default)]
    instructions: String,
    #[serde(default)]
    tags: Vec<RawTag>,
    #[serde(default)]
    details_parts: Vec<RawDetailPart>,
}

impl RawThingDetail {
    fn into_detail(
        self,
        raw_files: Vec<RawThingFile>,
        raw_images: Vec<RawThingImage>,
        cache: &DiskCache,
    ) -> CatalogDetail {
        let files: Vec<CatalogFile> = raw_files.into_iter().map(RawThingFile::into_file).collect();
        let printable_count = files.iter().filter(|f| f.is_printable()).count() as u32;
        let file_count = if self.file_count > 0 {
            self.file_count
        } else if printable_count > 0 {
            printable_count
        } else {
            files.len() as u32
        };

        let details_parts = self
            .details_parts
            .into_iter()
            .filter_map(|p| {
                let data = extract_detail_part_data(&p.data)?;
                Some(DetailPart {
                    kind: p.kind,
                    name: p.name,
                    data,
                })
            })
            .collect();

        let mut gallery_images: Vec<String> = Vec::new();
        let mut push_unique = |url: String| {
            let trimmed = url.trim();
            if trimmed.is_empty() || gallery_images.len() >= 12 {
                return;
            }
            if !gallery_images.iter().any(|existing| existing == trimmed) {
                gallery_images.push(trimmed.to_owned());
            }
        };
        if !self.preview_image.is_empty() {
            push_unique(self.preview_image.clone());
        }
        for img in raw_images {
            if let Some(url) = img.pick_gallery_url() {
                push_unique(url);
            }
        }
        if gallery_images.is_empty() && !self.thumbnail.trim().is_empty() {
            gallery_images.push(self.thumbnail.trim().to_owned());
        }

        let creator_avatar = self
            .creator
            .as_ref()
            .and_then(|c| c.thumbnail.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);

        let tags: Vec<String> = self.tags.into_iter().map(|t| t.name).collect();
        CatalogDetail {
            summary: CatalogSummary {
                provider: "thingiverse".to_owned(),
                id: self.id,
                title: self.name,
                creator: self.creator.map(|c| c.name).unwrap_or_default(),
                thumbnail_url: if self.thumbnail.is_empty() {
                    self.preview_image.clone()
                } else {
                    self.thumbnail
                },
                like_count: self.like_count,
                make_count: self.make_count,
                file_count,
                license: LicenseInfo::from_raw(&self.license),
                tags: tags.clone(),
                is_cached_offline: cache.has_cached_files(self.id),
                is_favorite: false,
            },
            description: self.description,
            instructions: self.instructions,
            tags,
            details_parts,
            preview_image: self.preview_image,
            public_url: self.public_url,
            files,
            gallery_images,
            download_count: self.download_count,
            view_count: self.view_count,
            collect_count: self.collect_count,
            added_at: self.added,
            creator_avatar,
        }
    }
}

#[derive(Debug, Deserialize)]
struct RawThingFile {
    id: u64,
    #[serde(default)]
    name: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    direct_url: Option<String>,
    #[serde(default)]
    download_url: String,
    #[serde(default)]
    thumbnail: Option<String>,
}

impl RawThingFile {
    fn into_file(self) -> CatalogFile {
        let ext = self
            .name
            .rsplit('.')
            .next()
            .map(str::to_ascii_lowercase)
            .unwrap_or_default();
        let format = match ext.as_str() {
            "stl" => "stl",
            "3mf" => "3mf",
            "obj" => "obj",
            _ => "other",
        }
        .to_owned();

        let download_url = self
            .direct_url
            .filter(|u| !u.trim().is_empty())
            .unwrap_or(self.download_url);

        CatalogFile {
            id: self.id,
            name: self.name,
            size_bytes: self.size,
            format,
            download_url,
            thumbnail_url: self.thumbnail.filter(|u| !u.trim().is_empty()),
            cached_path: None,
        }
    }
}

fn is_empty_detail_value(value: &serde_json::Value) -> bool {
    match value {
        serde_json::Value::Null => true,
        serde_json::Value::String(s) => {
            let trimmed = s.trim();
            trimmed.is_empty() || trimmed.eq_ignore_ascii_case("null")
        }
        serde_json::Value::Array(items) => items.iter().all(is_empty_detail_value),
        serde_json::Value::Object(map) => map.values().all(is_empty_detail_value),
        _ => false,
    }
}

fn extract_detail_part_data(value: &serde_json::Value) -> Option<String> {
    if is_empty_detail_value(value) {
        return None;
    }
    match value {
        serde_json::Value::String(s) => {
            let trimmed = s.trim();
            (!trimmed.is_empty() && !trimmed.eq_ignore_ascii_case("null"))
                .then(|| trimmed.to_owned())
        }
        serde_json::Value::Array(_) | serde_json::Value::Object(_) => {
            serde_json::to_string(value).ok()
        }
        other => Some(other.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::extract_detail_part_data;
    use serde_json::json;

    #[test]
    fn omits_null_and_empty_detail_parts() {
        assert_eq!(extract_detail_part_data(&json!(null)), None);
        assert_eq!(extract_detail_part_data(&json!("")), None);
        assert_eq!(extract_detail_part_data(&json!("  null  ")), None);
        assert_eq!(extract_detail_part_data(&json!([])), None);
        assert_eq!(extract_detail_part_data(&json!([{"video": ""}])), None);
        assert_eq!(
            extract_detail_part_data(&json!([{"video": ""}, {"notes": "   "}])),
            None
        );
    }

    #[test]
    fn preserves_plain_strings_and_non_empty_structured_parts() {
        assert_eq!(
            extract_detail_part_data(&json!("  0.16 mm  ")),
            Some("0.16 mm".to_owned())
        );
        let structured = json!([{"printer": "Kobra 4", "supports": "No"}]);
        assert_eq!(
            extract_detail_part_data(&structured),
            Some(r#"[{"printer":"Kobra 4","supports":"No"}]"#.to_owned())
        );
    }
}
