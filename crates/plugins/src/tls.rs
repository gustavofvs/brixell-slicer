//! TLS for devices that make their own certificate. Printers do: nobody
//! signed for them, so the first certificate seen is remembered and any other
//! is refused, the way SSH does it.
//!
//! The handshake is still checked against the key in the certificate, so
//! showing a copy of it is not enough. Some printers send an X.509 version 1
//! certificate, which `webpki` does not read, so the key is taken out by hand.

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{CryptoProvider, verify_tls13_signature_with_raw_key};
use rustls::pki_types::{CertificateDer, ServerName, SubjectPublicKeyInfoDer, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, Error, SignatureScheme};
use sha2::{Digest, Sha256};
use std::sync::{Arc, Mutex};

/// The certificate a connection expects, and the one it saw.
#[derive(Debug)]
pub struct Pin {
    expected: Option<String>,
    seen: Mutex<Option<String>>,
    name: Mutex<Option<String>>,
    provider: Arc<CryptoProvider>,
}

impl Pin {
    /// The mark of the certificate the device showed.
    pub fn seen(&self) -> Option<String> {
        self.seen
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    /// The name in the certificate the device showed. Bambu Lab printers put
    /// their serial number there.
    pub fn name(&self) -> Option<String> {
        self.name
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    /// Whether the device showed another certificate than the known one.
    pub fn changed(&self) -> bool {
        self.expected.is_some() && self.seen().is_some_and(|s| Some(s) != self.expected)
    }
}

/// Settings for a device whose certificate is `expected`, or any the first time.
pub fn device(expected: Option<String>) -> (Arc<ClientConfig>, Arc<Pin>) {
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let pin = Arc::new(Pin {
        expected,
        seen: Mutex::new(None),
        name: Mutex::new(None),
        provider: Arc::clone(&provider),
    });
    let config = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .expect("it has every default version")
        .dangerous()
        .with_custom_certificate_verifier(Arc::clone(&pin) as Arc<dyn ServerCertVerifier>)
        .with_no_client_auth();
    (Arc::new(config), pin)
}

/// Settings for a connection: a certificate the system trusts, unless the
/// device makes its own.
pub fn settings(
    self_signed: bool,
    expected: Option<String>,
) -> crate::Result<(Arc<ClientConfig>, Arc<Pin>)> {
    if self_signed {
        return Ok(device(expected));
    }
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let config = ClientConfig::builder_with_provider(Arc::clone(&provider))
        .with_safe_default_protocol_versions()
        .and_then(rustls_platform_verifier::BuilderVerifierExt::with_platform_verifier)
        .map_err(|e| crate::PluginError::new("pluginOffline", e))?
        .with_no_client_auth();
    let pin = Pin {
        expected: None,
        seen: Mutex::new(None),
        name: Mutex::new(None),
        provider,
    };
    Ok((Arc::new(config), Arc::new(pin)))
}

fn unreadable() -> Error {
    Error::General("the certificate cannot be read".into())
}

impl ServerCertVerifier for Pin {
    fn verify_server_cert(
        &self,
        cert: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, Error> {
        let mark = crate::hex(&Sha256::digest(cert));
        *self
            .seen
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(mark.clone());
        *self
            .name
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = common_name(cert);
        if self.expected.as_ref().is_some_and(|e| *e != mark) {
            return Err(Error::General("another certificate".into()));
        }
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        let key = PublicKey::of(cert).ok_or_else(unreadable)?;
        let known = self.provider.signature_verification_algorithms.mapping;
        let (_, algorithms) = known
            .iter()
            .find(|(s, _)| *s == dss.scheme)
            .ok_or_else(unreadable)?;
        algorithms
            .iter()
            .filter(|a| a.public_key_alg_id().as_ref() == key.algorithm)
            .any(|a| {
                a.verify_signature(key.bits, message, dss.signature())
                    .is_ok()
            })
            .then(HandshakeSignatureValid::assertion)
            .ok_or_else(|| Error::General("the device does not hold its certificate's key".into()))
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        let key = PublicKey::of(cert).ok_or_else(unreadable)?;
        verify_tls13_signature_with_raw_key(
            message,
            &SubjectPublicKeyInfoDer::from(key.whole),
            dss,
            &self.provider.signature_verification_algorithms,
        )
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider
            .signature_verification_algorithms
            .supported_schemes()
    }
}

/// The public key of a certificate of any X.509 version.
struct PublicKey<'a> {
    /// The whole `SubjectPublicKeyInfo`.
    whole: &'a [u8],
    /// What is inside its `AlgorithmIdentifier`.
    algorithm: &'a [u8],
    bits: &'a [u8],
}

const SEQUENCE: u8 = 0x30;
const INTEGER: u8 = 0x02;
const BIT_STRING: u8 = 0x03;
const VERSION: u8 = 0xa0;

impl<'a> PublicKey<'a> {
    fn of(cert: &'a [u8]) -> Option<Self> {
        let (_, cert, _) = take(cert, SEQUENCE)?;
        let (_, mut rest, _) = take(cert, SEQUENCE)?;
        // Version 1 leaves the version out.
        if rest.first() == Some(&VERSION) {
            rest = take(rest, VERSION)?.2;
        }
        rest = take(rest, INTEGER)?.2;
        // Signature algorithm, issuer, validity, subject.
        for _ in 0..4 {
            rest = take(rest, SEQUENCE)?.2;
        }
        let (whole, inside, _) = take(rest, SEQUENCE)?;
        let (_, algorithm, rest) = take(inside, SEQUENCE)?;
        let (_, bits, _) = take(rest, BIT_STRING)?;
        // The first byte counts unused bits; keys have none.
        let (&0, bits) = bits.split_first()? else {
            return None;
        };
        Some(Self {
            whole,
            algorithm,
            bits,
        })
    }
}

/// The common name (`CN`) of who the certificate is for.
fn common_name(cert: &[u8]) -> Option<String> {
    /// 2.5.4.3, with its own tag and length.
    const COMMON_NAME: [u8; 5] = [0x06, 0x03, 0x55, 0x04, 0x03];
    let (_, cert, _) = take(cert, SEQUENCE)?;
    let (_, mut rest, _) = take(cert, SEQUENCE)?;
    if rest.first() == Some(&VERSION) {
        rest = take(rest, VERSION)?.2;
    }
    rest = take(rest, INTEGER)?.2;
    // Signature algorithm, issuer, validity.
    for _ in 0..3 {
        rest = take(rest, SEQUENCE)?.2;
    }
    let (_, subject, _) = take(rest, SEQUENCE)?;
    let at = subject
        .windows(COMMON_NAME.len())
        .position(|w| w == COMMON_NAME)?;
    let value = &subject[at + COMMON_NAME.len()..];
    let (_, text, _) = take(value, *value.first()?)?;
    String::from_utf8(text.to_vec()).ok()
}

/// One DER item with this tag: all of it, what is inside, and what follows.
fn take(data: &[u8], tag: u8) -> Option<(&[u8], &[u8], &[u8])> {
    if *data.first()? != tag {
        return None;
    }
    let first = usize::from(*data.get(1)?);
    let (len, head) = if first < 0x80 {
        (first, 2)
    } else {
        let n = first & 0x7f;
        if !(1..=4).contains(&n) {
            return None;
        }
        let bytes = data.get(2..2 + n)?;
        let len = bytes.iter().fold(0usize, |l, &b| (l << 8) | usize::from(b));
        (len, 2 + n)
    };
    let end = head.checked_add(len)?;
    Some((data.get(..end)?, data.get(head..end)?, &data[end..]))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use rustls::ServerConfig;
    use rustls::pki_types::PrivatePkcs8KeyDer;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio_rustls::{TlsAcceptor, TlsConnector};

    pub fn acceptor(versions: &[&'static rustls::SupportedProtocolVersion]) -> TlsAcceptor {
        let made = rcgen::generate_simple_self_signed(vec!["printer".to_owned()]).unwrap();
        let key = PrivatePkcs8KeyDer::from(made.signing_key.serialize_der());
        serve(made.cert.der().clone(), key, versions)
    }

    fn serve(
        cert: CertificateDer<'static>,
        key: PrivatePkcs8KeyDer<'static>,
        versions: &[&'static rustls::SupportedProtocolVersion],
    ) -> TlsAcceptor {
        let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
        let config = ServerConfig::builder_with_provider(provider)
            .with_protocol_versions(versions)
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(vec![cert], key.into())
            .unwrap();
        TlsAcceptor::from(Arc::new(config))
    }

    async fn greet(acceptor: TlsAcceptor, expected: Option<String>) -> (bool, Arc<Pin>) {
        greet_with(acceptor, device(expected)).await
    }

    async fn greet_with(
        acceptor: TlsAcceptor,
        (config, pin): (Arc<ClientConfig>, Arc<Pin>),
    ) -> (bool, Arc<Pin>) {
        let (near, far) = tokio::io::duplex(64 * 1024);
        tokio::spawn(async move {
            if let Ok(mut s) = acceptor.accept(far).await {
                let _ = s.write_all(b"hi").await;
                let _ = s.shutdown().await;
            }
        });
        let name = ServerName::try_from("192.168.0.9").unwrap();
        let ok = match TlsConnector::from(config).connect(name, near).await {
            Ok(mut s) => {
                let mut b = [0; 2];
                s.read_exact(&mut b).await.is_ok()
            }
            Err(_) => false,
        };
        (ok, pin)
    }

    #[tokio::test]
    async fn remembers_the_first_certificate_and_refuses_another() {
        for version in [&rustls::version::TLS12, &rustls::version::TLS13] {
            let server = acceptor(&[version]);
            let (ok, pin) = greet(server.clone(), None).await;
            assert!(ok, "{version:?}");
            let known = pin.seen();
            assert!(greet(server, known.clone()).await.0);
            let (ok, pin) = greet(acceptor(&[version]), known).await;
            assert!(!ok && pin.changed(), "{version:?}");
        }
    }

    #[tokio::test]
    async fn a_site_needs_a_certificate_the_system_trusts() {
        let server = acceptor(&[&rustls::version::TLS13]);
        let (ok, pin) = greet_with(server, settings(false, None).unwrap()).await;
        assert!(!ok && pin.seen().is_none());
    }

    #[test]
    fn reads_the_name_in_a_certificate() {
        let mut asked = rcgen::CertificateParams::new(Vec::new()).unwrap();
        asked
            .distinguished_name
            .push(rcgen::DnType::CommonName, "00M00A000000001");
        let key = rcgen::KeyPair::generate().unwrap();
        let der = asked.self_signed(&key).unwrap().der().to_vec();
        assert_eq!(common_name(&der).as_deref(), Some("00M00A000000001"));
        for cut in 0..der.len() {
            let _ = common_name(&der[..cut]);
        }
    }

    #[test]
    fn reads_the_key_of_a_version_1_certificate() {
        let made = rcgen::generate_simple_self_signed(vec!["x".to_owned()]).unwrap();
        let v3 = made.cert.der().to_vec();
        let key = PublicKey::of(&v3).unwrap();
        // The same certificate without the version, as version 1 writes it.
        let (_, cert, _) = take(&v3, SEQUENCE).unwrap();
        let (_, tbs, after) = take(cert, SEQUENCE).unwrap();
        let tbs = take(tbs, VERSION).unwrap().2;
        let wrap = |inside: &[u8]| {
            let n = u16::try_from(inside.len()).unwrap().to_be_bytes();
            [&[SEQUENCE, 0x82, n[0], n[1]], inside].concat()
        };
        let v1 = wrap(&[wrap(tbs).as_slice(), after].concat());
        assert_eq!(PublicKey::of(&v1).unwrap().whole, key.whole);
        for cut in 0..v1.len().min(200) {
            let _ = PublicKey::of(&v1[..cut]);
        }
    }
}
