//! Product identity. The product name lives here and in
//! `apps/desktop/src/config/product.ts` only; never hardcode it elsewhere.

/// Human-readable product name shown to users.
pub const NAME: &str = "Brixell Slicer";

/// Reverse-DNS identifier used by the OS (bundle id, keychain service, app data folder).
pub const IDENTIFIER: &str = "com.brixell.slicer";

/// Version of the running build, taken from the workspace `Cargo.toml`.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifier_is_reverse_dns() {
        assert_eq!(IDENTIFIER.split('.').count(), 3);
        assert!(
            IDENTIFIER
                .chars()
                .all(|c| c.is_ascii_lowercase() || c == '.')
        );
    }

    #[test]
    fn version_is_semver() {
        assert_eq!(VERSION.split('.').count(), 3);
    }
}
