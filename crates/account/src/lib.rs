//! Brixell account and the community's shared settings, on Supabase.
//!
//! The app holds only the project's address and its publishable key. Both are
//! meant to be public: what a person can read or change is decided by the
//! database, never by this code.

mod client;
mod login;

pub use client::{Client, Creator, Gallery, GalleryItem, Me, Role, Session, Sort};
pub use login::{Login, Pkce};

/// Where the account server is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Server {
    pub url: String,
    pub key: String,
}

/// The production project. The publishable key only names the project, like an
/// app id; the secret key must never appear in this repository.
const URL: &str = "https://kaejkonnbnhciplaakxq.supabase.co";
const PUBLISHABLE_KEY: &str = "sb_publishable_BlyRg11PUoOpgJWiyJPs9w_6E6Cs-7P";

impl Server {
    /// The server this build talks to. Debug builds may point somewhere else.
    pub fn current() -> Option<Self> {
        let var = |name: &str| {
            std::env::var(name)
                .ok()
                .filter(|v| cfg!(debug_assertions) && !v.is_empty())
        };
        let url = var("BRIXELL_ACCOUNT_URL").unwrap_or_else(|| URL.to_owned());
        let key = var("BRIXELL_ACCOUNT_KEY").unwrap_or_else(|| PUBLISHABLE_KEY.to_owned());
        (!url.is_empty() && !key.is_empty()).then(|| Self {
            url: url.trim_end_matches('/').to_owned(),
            key,
        })
    }
}

#[derive(Debug, thiserror::Error)]
pub enum AccountError {
    #[error("accounts are not available in this build")]
    NotConfigured,
    #[error("not signed in")]
    SignedOut,
    #[error("sign-in was cancelled or took too long")]
    LoginCancelled,
    #[error("sign-in failed: {0}")]
    Login(String),
    #[error("no connection to the account server: {0}")]
    Network(String),
    #[error("name already in use")]
    Taken,
    #[error("too many today")]
    Limit,
    #[error("the server refused the data: {0}")]
    Invalid(String),
    #[error("not allowed")]
    Forbidden,
    #[error("unexpected answer from the account server: {0}")]
    Server(String),
}

impl AccountError {
    /// Key the interface turns into its own text.
    pub fn code(&self) -> &'static str {
        match self {
            Self::NotConfigured => "accountNotConfigured",
            Self::SignedOut => "accountSignedOut",
            Self::LoginCancelled => "accountLoginCancelled",
            Self::Login(_) => "accountLogin",
            Self::Network(_) => "accountNetwork",
            Self::Taken => "accountTaken",
            Self::Limit => "accountLimit",
            Self::Invalid(_) => "accountInvalid",
            Self::Forbidden => "accountForbidden",
            Self::Server(_) => "accountServer",
        }
    }
}
