use serde::{Deserialize, Serialize};
use std::fmt;

/// Stable error codes mapped in the desktop UI (`apps/desktop/src/i18n/pt-BR.ts`).
#[derive(Debug, thiserror::Error)]
pub enum CatalogError {
    #[error("Thingiverse app token is not configured")]
    NoToken,
    #[error("Thingiverse rejected the app token")]
    Auth,
    #[error("Thingiverse rate limit reached; retry after {retry_after_secs}s")]
    RateLimit { retry_after_secs: u64 },
    #[error("catalog offline: {0}")]
    Offline(String),
    #[error("download was cancelled")]
    Cancelled,
    #[error("catalog error: {0}")]
    Api(String),
    #[error("catalog disk error: {0}")]
    Io(#[from] std::io::Error),
}

impl CatalogError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::NoToken => "thingiverseNoToken",
            Self::Auth => "thingiverseAuth",
            Self::RateLimit { .. } => "thingiverseRateLimit",
            Self::Offline(_) => "thingiverseOffline",
            Self::Cancelled => "downloadCancelled",
            Self::Api(_) => "catalogFailed",
            Self::Io(_) => "ioFailed",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseInfo {
    pub raw: String,
    pub commercial_allowed: bool,
    pub attribution_required: bool,
}

impl LicenseInfo {
    pub fn from_raw(raw: &str) -> Self {
        let lower = raw.to_ascii_lowercase();
        let trimmed = lower.trim();
        let is_public_domain =
            trimmed.contains("cc0") || trimmed.contains("public domain") || trimmed == "pd";
        let is_permissive_code =
            trimmed.contains("mit") || trimmed.contains("bsd") || trimmed.contains("apache");
        let is_non_commercial = trimmed.contains("-nc")
            || trimmed.contains("non-commercial")
            || trimmed.contains("noncommercial");
        let is_cc = trimmed.contains("creative commons") || trimmed.starts_with("cc ");

        let commercial_allowed = if is_non_commercial || trimmed.is_empty() {
            false
        } else {
            is_public_domain || is_permissive_code || is_cc || trimmed.starts_with("cc-")
        };

        let attribution_required = !(is_public_domain || trimmed == "cc0");

        Self {
            raw: raw.to_owned(),
            commercial_allowed,
            attribution_required,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogSummary {
    pub provider: String,
    pub id: u64,
    pub title: String,
    pub creator: String,
    pub thumbnail_url: String,
    pub like_count: u32,
    pub make_count: u32,
    pub file_count: u32,
    pub license: LicenseInfo,
    #[serde(default)]
    pub tags: Vec<String>,
    pub is_cached_offline: bool,
    pub is_favorite: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetailPart {
    pub kind: String,
    pub name: String,
    pub data: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogFile {
    pub id: u64,
    pub name: String,
    pub size_bytes: u64,
    pub format: String,
    pub download_url: String,
    pub thumbnail_url: Option<String>,
    pub cached_path: Option<String>,
}

impl CatalogFile {
    pub fn is_printable(&self) -> bool {
        matches!(self.format.as_str(), "stl" | "3mf" | "obj")
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogDetail {
    pub summary: CatalogSummary,
    pub description: String,
    pub instructions: String,
    pub tags: Vec<String>,
    pub details_parts: Vec<DetailPart>,
    pub preview_image: String,
    pub public_url: String,
    pub files: Vec<CatalogFile>,
    #[serde(default)]
    pub gallery_images: Vec<String>,
    #[serde(default)]
    pub download_count: u32,
    #[serde(default)]
    pub view_count: u32,
    #[serde(default)]
    pub collect_count: u32,
    #[serde(default)]
    pub added_at: String,
    #[serde(default)]
    pub creator_avatar: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PartCountFilter {
    #[default]
    Any,
    Single,
    Multi,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SortOrder {
    #[default]
    Relevant,
    Popular,
    Makes,
    Newest,
}

impl SortOrder {
    pub fn thingiverse_param(self) -> &'static str {
        match self {
            Self::Relevant => "relevant",
            Self::Popular => "popular",
            Self::Makes => "makes",
            Self::Newest => "newest",
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFilters {
    pub has_makes: bool,
    pub min_makes: Option<u32>,
    pub commercial_only: bool,
    pub personal_only: bool,
    pub part_count: PartCountFilter,
    pub no_supports_only: bool,
    pub sort: SortOrder,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    pub term: String,
    pub page: u32,
    pub per_page: u32,
    #[serde(default)]
    pub filters: SearchFilters,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchPage {
    pub items: Vec<CatalogSummary>,
    pub total: u32,
    pub page: u32,
    pub per_page: u32,
    pub has_more: bool,
    pub from_cache: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TokenSource {
    Builtin,
    Env,
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenStatus {
    pub configured: bool,
    pub source: TokenSource,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheStats {
    pub meta_bytes: u64,
    pub thumb_bytes: u64,
    pub file_bytes: u64,
    pub cached_model_count: usize,
    pub max_thumb_bytes: u64,
}

#[derive(Clone)]
pub struct SecretToken(String);

impl SecretToken {
    pub fn new(token: impl Into<String>) -> Self {
        Self(token.into().trim().to_owned())
    }

    pub fn expose(&self) -> &str {
        &self.0
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl fmt::Debug for SecretToken {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecretToken([REDACTED])")
    }
}
