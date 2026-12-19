//! Request signature of the Anycubic Cloud website.
//!
//! Every API call carries a timestamp, a random nonce and an MD5 signature
//! made from the website's app id, version and app key. These values are not
//! user secrets: the Anycubic Cloud website sends them from every browser. If
//! Anycubic changes them, `BRIXELL_ANYCUBIC_APP_ID`, `BRIXELL_ANYCUBIC_APP_KEY`
//! and `BRIXELL_ANYCUBIC_APP_VERSION` override them without a new build.

use md5::{Digest, Md5};

/// Identity of the Anycubic Cloud website client.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebKeys {
    pub app_id: String,
    pub app_key: String,
    pub version: String,
}

const WEB_APP_ID: &str = "f9b3528877c94d5c9c5af32245db46ef";
const WEB_APP_KEY: &str = "0cf75926606049a3937f56b0373b99fb";
const WEB_VERSION: &str = "1.0.0";

impl Default for WebKeys {
    fn default() -> Self {
        let env = |k: &str, d: &str| {
            std::env::var(k)
                .ok()
                .filter(|v| !v.trim().is_empty())
                .unwrap_or_else(|| d.to_owned())
        };
        Self {
            app_id: env("BRIXELL_ANYCUBIC_APP_ID", WEB_APP_ID),
            app_key: env("BRIXELL_ANYCUBIC_APP_KEY", WEB_APP_KEY),
            version: env("BRIXELL_ANYCUBIC_APP_VERSION", WEB_VERSION),
        }
    }
}

/// `md5(app_id + timestamp + version + app_key + nonce + app_id)`, lowercase hex.
pub fn signature(keys: &WebKeys, timestamp_ms: u64, nonce: &str) -> String {
    let input = format!(
        "{id}{timestamp_ms}{ver}{key}{nonce}{id}",
        id = keys.app_id,
        ver = keys.version,
        key = keys.app_key,
    );
    hex(&Md5::digest(input.as_bytes()))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys() -> WebKeys {
        WebKeys {
            app_id: "a".into(),
            app_key: "k".into(),
            version: "1.0.0".into(),
        }
    }

    #[test]
    fn signature_is_md5_of_the_parts_in_order() {
        // md5("a1700000000000" + "1.0.0" + "k" + "n" + "a")
        let expected = hex(&Md5::digest(b"a17000000000001.0.0kna"));
        assert_eq!(signature(&keys(), 1_700_000_000_000, "n"), expected);
        assert_eq!(expected.len(), 32);
    }

    #[test]
    fn signature_changes_with_nonce_and_time() {
        let k = keys();
        assert_ne!(signature(&k, 1, "x"), signature(&k, 1, "y"));
        assert_ne!(signature(&k, 1, "x"), signature(&k, 2, "x"));
    }

    #[test]
    fn known_md5_vector() {
        assert_eq!(
            hex(&Md5::digest(b"abc")),
            "900150983cd24fb0d6963f7d28e17f72"
        );
    }
}
