//! A connection of the manifest with the person's settings filled in.

use crate::manifest::{Connection, Manifest, Protocol, placeholders};
use crate::{PluginError, Result};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::net::IpAddr;

/// Where to connect and with what. Holds secrets: never given to a plugin.
#[derive(Clone)]
pub struct Endpoint {
    pub protocol: Protocol,
    pub host: String,
    pub port: u16,
    pub headers: BTreeMap<String, String>,
    pub username: String,
    pub password: String,
    pub self_signed: bool,
    /// The person typed the address, so it may be in their own network.
    pub device: bool,
    pub subscribe: Vec<String>,
    pub publish: Vec<String>,
}

impl std::fmt::Debug for Endpoint {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Endpoint({:?} {})", self.protocol, self.address())
    }
}

impl Endpoint {
    /// `values` has the plain settings; `secret` reads one from the keychain.
    pub fn resolve(
        manifest: &Manifest,
        connection: &str,
        values: &Map<String, Value>,
        secret: &dyn Fn(&str) -> Option<String>,
    ) -> Result<Self> {
        let c: &Connection = manifest
            .connection(connection)
            .ok_or_else(|| PluginError::new("pluginDenied", format!("connection {connection}")))?;
        let fill = |text: &str| -> Result<String> {
            let mut out = text.to_owned();
            for key in placeholders(text).unwrap_or_default() {
                let value = match values.get(key) {
                    Some(Value::String(s)) => Some(s.clone()),
                    Some(Value::Null) | None => secret(key),
                    Some(other) => Some(other.to_string()),
                };
                let value = value.filter(|v| !v.is_empty());
                let optional = manifest.setting(key).is_some_and(|s| !s.required);
                let value = match value {
                    Some(v) => v,
                    None if optional && !c.host.contains(text) => String::new(),
                    None => {
                        let label = manifest.setting(key).map_or(key, |s| &s.label);
                        return Err(PluginError::new("pluginNotSet", label));
                    }
                };
                out = out.replace(&format!("{{{key}}}"), &value);
            }
            // A line break here would write a line of its own on the wire.
            if out.chars().any(char::is_control) {
                return Err(PluginError::new("pluginSetting", "has line breaks"));
            }
            Ok(out)
        };
        let typed = fill(&c.host)?;
        let url = url::Url::parse(&format!("http://{typed}/"))
            .map_err(|e| PluginError::new("pluginSetting", e))?;
        let host = url
            .host_str()
            .ok_or_else(|| PluginError::new("pluginSetting", "no address"))?
            .to_owned();
        // `Url` hides :80, http's own port, even when it was typed.
        let port = url
            .port()
            .or_else(|| typed.ends_with(":80").then_some(80))
            .or(c.port)
            .unwrap_or(c.protocol.default_port());
        Ok(Self {
            protocol: c.protocol,
            host,
            port,
            headers: c
                .headers
                .iter()
                .map(|(k, v)| Ok((k.clone(), fill(v)?)))
                .collect::<Result<_>>()?,
            username: fill(c.username.as_deref().unwrap_or_default())?,
            password: fill(c.password.as_deref().unwrap_or_default())?,
            self_signed: c.self_signed,
            device: c.host.starts_with('{'),
            subscribe: c.subscribe.iter().map(|t| fill(t)).collect::<Result<_>>()?,
            publish: c.publish.iter().map(|t| fill(t)).collect::<Result<_>>()?,
        })
    }

    pub fn address(&self) -> String {
        format!("{}:{}", self.host, self.port)
    }

    /// The addresses to connect to. A site on the internet must not turn out
    /// to be something inside the person's network.
    pub async fn addresses(&self) -> Result<Vec<std::net::SocketAddr>> {
        let host = self.host.trim_matches(['[', ']']);
        let found: Vec<_> = tokio::net::lookup_host((host, self.port))
            .await
            .map_err(|e| PluginError::new("pluginOffline", e))?
            .collect();
        if found.is_empty() {
            return Err(PluginError::new("pluginOffline", &self.host));
        }
        if !self.device && !found.iter().all(|a| is_public(a.ip())) {
            return Err(PluginError::new(
                "pluginDenied",
                format!("{} points inside this network", self.host),
            ));
        }
        Ok(found)
    }

    pub async fn connect(&self) -> Result<tokio::net::TcpStream> {
        let addresses = self.addresses().await?;
        let tcp = tokio::time::timeout(
            std::time::Duration::from_secs(10),
            tokio::net::TcpStream::connect(&addresses[..]),
        )
        .await
        .map_err(|_| PluginError::new("pluginOffline", "no answer"))?
        .map_err(|e| PluginError::new("pluginOffline", e))?;
        let _ = tcp.set_nodelay(true);
        Ok(tcp)
    }
}

fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let [a, b, ..] = v.octets();
            !(v.is_private()
                || v.is_loopback()
                || v.is_link_local()
                || v.is_unspecified()
                || v.is_broadcast()
                || v.is_multicast()
                || v.is_documentation()
                || a == 0
                || a >= 240
                || (a == 100 && (64..128).contains(&b))
                || (a == 192 && b == 0)
                || (a == 198 && (b == 18 || b == 19)))
        }
        IpAddr::V6(v) => match v.to_ipv4_mapped() {
            Some(v4) => is_public(IpAddr::V4(v4)),
            None => (v.segments()[0] & 0xe000) == 0x2000 && v.segments()[0] != 0x2002,
        },
    }
}

/// Whether an MQTT topic is one of the allowed ones (`+` one level, `#` the rest).
pub fn topic_matches(allowed: &str, topic: &str) -> bool {
    let (mut a, mut t) = (allowed.split('/'), topic.split('/'));
    loop {
        match (a.next(), t.next()) {
            (Some("#"), _) => return true,
            (Some("+"), Some(_)) => {}
            (Some(x), Some(y)) if x == y => {}
            (None, None) => return true,
            _ => return false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn manifest() -> Manifest {
        Manifest::read(
            json!({
                "manifestVersion": 1, "id": "p1", "name": "P1", "version": "1.0.0",
                "description": "A printer driver.", "author": { "name": "Ana" }, "license": "MIT",
                "settings": [
                    { "key": "host", "type": "host", "label": "Address", "required": true },
                    { "key": "serial", "type": "text", "label": "Serial", "required": true },
                    { "key": "code", "type": "secret", "label": "Code", "required": true },
                    { "key": "extra", "type": "secret", "label": "Extra" }
                ],
                "connections": [
                    { "id": "bus", "protocol": "mqtts", "host": "{host}", "username": "u", "password": "{code}",
                      "selfSigned": true, "subscribe": ["device/{serial}/report"], "publish": ["device/{serial}/request"] },
                    { "id": "web", "protocol": "http", "host": "{host}", "port": 7125, "headers": { "X-Key": "{extra}" } }
                ]
            })
            .to_string()
            .as_bytes(),
        )
        .unwrap()
    }

    fn values(host: &str, serial: &str) -> Map<String, Value> {
        json!({ "host": host, "serial": serial })
            .as_object()
            .unwrap()
            .clone()
    }

    fn code(key: &str) -> Option<String> {
        (key == "code").then(|| "1234".into())
    }

    #[test]
    fn fills_in_settings_and_secrets() {
        let e = Endpoint::resolve(&manifest(), "bus", &values("10.0.0.7", "ABC"), &code).unwrap();
        assert_eq!(e.address(), "10.0.0.7:8883");
        assert_eq!((e.username.as_str(), e.password.as_str()), ("u", "1234"));
        assert_eq!(e.subscribe, ["device/ABC/report"]);
        assert!(!format!("{e:?}").contains("1234"));
        for (typed, port) in [("10.0.0.7", 7125), ("10.0.0.7:81", 81), ("10.0.0.7:80", 80)] {
            let e = Endpoint::resolve(&manifest(), "web", &values(typed, "A"), &code).unwrap();
            assert_eq!(e.port, port, "{typed}");
        }
    }

    #[test]
    fn says_what_is_missing_and_refuses_line_breaks() {
        let err = Endpoint::resolve(&manifest(), "bus", &values("", "A"), &code).unwrap_err();
        assert_eq!((err.code, err.detail.as_str()), ("pluginNotSet", "Address"));
        let err = Endpoint::resolve(&manifest(), "bus", &values("h", "A"), &|_| None).unwrap_err();
        assert_eq!(err.detail, "Code");
        let bad = |_: &str| Some("a\r\nDELE x".to_owned());
        assert!(Endpoint::resolve(&manifest(), "bus", &values("h", "A"), &bad).is_err());
        assert!(Endpoint::resolve(&manifest(), "nope", &values("h", "A"), &code).is_err());
    }

    #[test]
    fn tells_the_internet_from_the_house() {
        for inside in [
            "10.1.1.1",
            "192.168.0.1",
            "172.16.0.1",
            "127.0.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "fe80::1",
            "fd00::1",
            "::ffff:10.0.0.1",
        ] {
            assert!(!is_public(inside.parse().unwrap()), "{inside}");
        }
        assert!(is_public("1.1.1.1".parse().unwrap()));
        assert!(is_public("2606:4700::1111".parse().unwrap()));
    }

    #[test]
    fn topics_match_as_mqtt_does() {
        assert!(topic_matches("a/+/c", "a/b/c"));
        assert!(topic_matches("a/#", "a/b/c"));
        assert!(!topic_matches("a/b", "a/b/c"));
        assert!(!topic_matches("a/b/c", "a/b"));
    }
}
