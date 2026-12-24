//! Plugins: small JavaScript packages anyone can write to add functions,
//! ways of printing and printers to the app.
//!
//! The code of a plugin never runs here. It runs in a sandbox in the window,
//! which can only ask. This crate decides what a package may contain
//! ([`package`]), what it said it needs ([`manifest`]), what the person
//! allowed ([`store`]), and does on its behalf the things that need care:
//! talking to the network ([`http`], [`mqtt`], [`ftps`]) and changing the
//! finished G-code ([`guard`]).

pub mod endpoint;
pub mod ftps;
pub mod github;
pub mod guard;
pub mod http;
pub mod job;
pub mod manifest;
pub mod mqtt;
pub mod package;
pub mod starter;
pub mod store;
pub mod tls;

/// Why something about a plugin did not work. `code` is a key the interface
/// turns into its own text.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{detail}")]
pub struct PluginError {
    pub code: &'static str,
    pub detail: String,
}

impl PluginError {
    pub fn new(code: &'static str, detail: impl std::fmt::Display) -> Self {
        Self {
            code,
            detail: detail.to_string(),
        }
    }
}

pub type Result<T> = std::result::Result<T, PluginError>;

pub(crate) fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    bytes.iter().fold(String::new(), |mut s, b| {
        let _ = write!(s, "{b:02x}");
        s
    })
}
