//! The address of the ERP, typed by the person.

use std::net::IpAddr;
use url::{Host, Url};

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum AddressError {
    #[error("this is not an address")]
    Invalid,
    /// The sign-in goes with every request, so it never crosses the internet
    /// in the clear.
    #[error("outside this computer and the local network the address must start with https")]
    NotSecure,
}

/// Where the ERP answers. Always an origin: no path, login or query.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Address(Url);

fn is_local(host: &Host<&str>) -> bool {
    match host {
        Host::Domain(d) => {
            let d = d.trim_end_matches('.').to_ascii_lowercase();
            d == "localhost" || d.ends_with(".localhost") || d.ends_with(".local")
        }
        Host::Ipv4(ip) => near(IpAddr::V4(*ip)),
        Host::Ipv6(ip) => near(ip.to_ipv4_mapped().map_or(IpAddr::V6(*ip), IpAddr::V4)),
    }
}

fn near(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => ip.is_loopback() || ip.is_private() || ip.is_link_local(),
        IpAddr::V6(ip) => ip.is_loopback() || ip.is_unique_local() || ip.is_unicast_link_local(),
    }
}

impl Address {
    /// Takes what people type: `erp.example.com`, `localhost:8080` or a page's
    /// whole address.
    pub fn parse(typed: &str) -> Result<Self, AddressError> {
        let typed = typed.trim();
        let url = if typed.contains("://") {
            Url::parse(typed)
        } else {
            // Without a scheme, secure unless it cannot be.
            Url::parse(&format!("https://{typed}")).and_then(|u| {
                match u.host().is_some_and(|h| is_local(&h)) {
                    true => Url::parse(&format!("http://{typed}")),
                    false => Ok(u),
                }
            })
        }
        .map_err(|_| AddressError::Invalid)?;
        let host = url.host().ok_or(AddressError::Invalid)?;
        match url.scheme() {
            "https" => {}
            "http" if is_local(&host) => {}
            "http" => return Err(AddressError::NotSecure),
            _ => return Err(AddressError::Invalid),
        }
        // `a.com@b.com` looks like one place and goes to another.
        if !url.username().is_empty() || url.password().is_some() {
            return Err(AddressError::Invalid);
        }
        Url::parse(&url.origin().ascii_serialization())
            .map(Self)
            .map_err(|_| AddressError::Invalid)
    }

    /// `path` comes checked: it starts with `/v1/`.
    pub(crate) fn at(&self, path: &str) -> Result<Url, AddressError> {
        let url = self.0.join(path).map_err(|_| AddressError::Invalid)?;
        if url.origin() == self.0.origin() {
            Ok(url)
        } else {
            Err(AddressError::Invalid)
        }
    }

    /// Whether what goes there can be read on the way by others in the network.
    pub fn is_open(&self) -> bool {
        self.0.scheme() == "http"
            && !matches!(self.0.host(), Some(Host::Ipv4(ip)) if ip.is_loopback())
            && !matches!(self.0.host(), Some(Host::Ipv6(ip)) if ip.is_loopback())
            && !self.0.host_str().is_some_and(|h| h.ends_with("localhost"))
    }
}

impl std::fmt::Display for Address {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0.as_str().trim_end_matches('/'))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_what_people_type() {
        for (typed, address) in [
            ("erp.example.com", "https://erp.example.com"),
            (
                " https://erp.example.com/pedidos?x=1 ",
                "https://erp.example.com",
            ),
            ("localhost:8080", "http://localhost:8080"),
            ("http://127.0.0.1:8099/", "http://127.0.0.1:8099"),
            ("192.168.0.7:8080", "http://192.168.0.7:8080"),
            ("shop.local", "http://shop.local"),
            ("http://[::1]:80", "http://[::1]"),
        ] {
            assert_eq!(Address::parse(typed).unwrap().to_string(), address);
        }
    }

    #[test]
    fn the_sign_in_never_crosses_the_internet_in_the_clear() {
        for typed in [
            "http://erp.example.com",
            "http://8.8.8.8",
            "http://localhost.example.com",
            "http://[::ffff:8.8.8.8]",
        ] {
            assert_eq!(Address::parse(typed), Err(AddressError::NotSecure));
        }
    }

    #[test]
    fn refuses_what_is_not_an_address() {
        for typed in [
            "",
            "ftp://a.com",
            "file:///etc",
            "https://a.com@b.com",
            "a b",
        ] {
            assert_eq!(
                Address::parse(typed),
                Err(AddressError::Invalid),
                "{typed:?}"
            );
        }
    }

    #[test]
    fn a_path_cannot_leave_the_server() {
        let a = Address::parse("https://erp.example.com").unwrap();
        assert_eq!(
            a.at("/v1/files/1").unwrap().as_str(),
            "https://erp.example.com/v1/files/1"
        );
        assert!(a.at("https://evil.example/v1/x").is_err());
        assert!(a.at("//evil.example/v1/x").is_err());
    }

    #[test]
    fn says_when_the_network_can_listen() {
        assert!(Address::parse("192.168.0.7").unwrap().is_open());
        for quiet in ["localhost:1", "127.0.0.1", "https://a.com"] {
            assert!(!Address::parse(quiet).unwrap().is_open());
        }
    }
}
