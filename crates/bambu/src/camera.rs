//! The picture of the printer's camera, frame by frame.

use crate::link::{USER, secure};
use crate::models::CameraKind;
use crate::{BambuError, Link, Result, rtsp};
use brixell_plugins::manifest::Protocol;
use brixell_plugins::tls;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc;

/// Bigger than any picture of these cameras.
const MAX_JPEG: usize = 8 * 1024 * 1024;
const QUIET: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Frame {
    Jpeg(Vec<u8>),
    /// How to read the video that follows (an `avcC` box).
    Config(Vec<u8>),
    Video {
        /// Readable without the ones before.
        key: bool,
        microseconds: u64,
        /// H.264 units, each with its size before it.
        data: Vec<u8>,
    },
}

impl Frame {
    /// One byte with the kind, eight with the time, and the picture.
    pub fn into_bytes(self) -> Vec<u8> {
        let (kind, time, data) = match self {
            Self::Jpeg(d) => (0u8, 0, d),
            Self::Config(d) => (1, 0, d),
            Self::Video {
                key,
                microseconds,
                data,
            } => (if key { 2 } else { 3 }, microseconds, data),
        };
        let mut out = Vec::with_capacity(data.len() + 9);
        out.push(kind);
        out.extend_from_slice(&time.to_le_bytes());
        out.extend_from_slice(&data);
        out
    }
}

pub(crate) fn lost(e: impl std::fmt::Display) -> BambuError {
    BambuError::Camera(e.to_string())
}

/// Sends pictures until `to` closes or the camera stops.
pub async fn watch(link: &Link, to: mpsc::Sender<Frame>) -> Result<()> {
    if link.camera_off() {
        return Err(BambuError::CameraOff);
    }
    let a = link.access();
    let kind = a.model.camera;
    let port = match kind {
        CameraKind::Jpeg => a.ports.jpeg,
        CameraKind::Rtsp => a.ports.rtsp,
    };
    let end = a.endpoint(Protocol::Mqtts, port);
    let tcp = end.connect().await.map_err(|e| match kind {
        // The port only opens with the live view on.
        CameraKind::Rtsp if link.online() => BambuError::CameraOff,
        _ => e.into(),
    })?;
    let (config, pin) = tls::device(link.pins().camera);
    let stream = match secure(&a.host, tcp, config).await {
        Ok(s) => s,
        Err(_) if pin.changed() => return Err(BambuError::Certificate),
        Err(e) => return Err(e),
    };
    link.remember(|p| p.camera = pin.seen());
    match kind {
        CameraKind::Jpeg => pictures(stream, &a.code, to).await,
        CameraKind::Rtsp => {
            let url = format!("rtsps://{}:{port}/streaming/live/1", a.host);
            rtsp::play(stream, &url, USER, &a.code, to).await
        }
    }
}

/// The greeting of the picture port: 16 bytes of numbers, then name and code
/// in 32 bytes each.
fn greeting(code: &str) -> [u8; 80] {
    let mut out = [0; 80];
    out[..4].copy_from_slice(&0x40u32.to_le_bytes());
    out[4..8].copy_from_slice(&0x3000u32.to_le_bytes());
    for (at, text) in [(16, USER), (48, code)] {
        let bytes = &text.as_bytes()[..text.len().min(32)];
        out[at..at + bytes.len()].copy_from_slice(bytes);
    }
    out
}

async fn pictures<S>(mut stream: S, code: &str, to: mpsc::Sender<Frame>) -> Result<()>
where
    S: AsyncRead + tokio::io::AsyncWrite + Unpin,
{
    stream.write_all(&greeting(code)).await.map_err(lost)?;
    stream.flush().await.map_err(lost)?;
    let mut first = true;
    loop {
        let read = async {
            let mut head = [0; 16];
            stream.read_exact(&mut head).await?;
            let size = u32::from_le_bytes([head[0], head[1], head[2], head[3]]) as usize;
            if !(4..=MAX_JPEG).contains(&size) {
                return Err(std::io::ErrorKind::InvalidData.into());
            }
            let mut data = vec![0; size];
            stream.read_exact(&mut data).await?;
            Ok::<_, std::io::Error>(data)
        };
        let data = tokio::select! {
            () = to.closed() => return Ok(()),
            r = tokio::time::timeout(QUIET, read) => match r {
                Err(_) => return Err(lost("no picture")),
                // A wrong code makes it hang up without a word.
                Ok(Err(_)) if first => return Err(BambuError::Code),
                Ok(r) => r.map_err(lost)?,
            }
        };
        first = false;
        if !data.starts_with(&[0xff, 0xd8]) {
            continue;
        }
        // A window that cannot keep up skips pictures instead of falling behind.
        if let Err(mpsc::error::TrySendError::Closed(_)) = to.try_send(Frame::Jpeg(data)) {
            return Ok(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn reads_pictures_after_the_greeting() {
        let (near, mut far) = tokio::io::duplex(4096);
        let printer = tokio::spawn(async move {
            let mut hello = [0; 80];
            far.read_exact(&mut hello).await.unwrap();
            assert_eq!(&hello[..8], [0x40, 0, 0, 0, 0, 0x30, 0, 0]);
            assert_eq!(
                (&hello[16..21], &hello[48..57]),
                (&b"bblp\0"[..], &b"12345678\0"[..])
            );
            for size in [5000u32, 7] {
                let mut head = [0; 16];
                head[..4].copy_from_slice(&size.to_le_bytes());
                far.write_all(&head).await.unwrap();
                let mut jpeg = vec![1; size as usize];
                jpeg[..2].copy_from_slice(&[0xff, 0xd8]);
                far.write_all(&jpeg).await.unwrap();
            }
        });
        let (tx, mut rx) = mpsc::channel(4);
        let end = pictures(near, "12345678", tx).await;
        printer.await.unwrap();
        assert!(matches!(end, Err(BambuError::Camera(_))));
        for size in [5000, 7] {
            let Some(Frame::Jpeg(d)) = rx.recv().await else {
                panic!()
            };
            assert_eq!(d.len(), size);
        }
    }

    #[tokio::test]
    async fn a_wrong_code_is_told_as_one() {
        let (near, mut far) = tokio::io::duplex(4096);
        tokio::spawn(async move {
            let _ = far.read_exact(&mut [0; 80]).await;
        });
        let (tx, _rx) = mpsc::channel(4);
        assert_eq!(pictures(near, "x", tx).await, Err(BambuError::Code));
    }

    #[test]
    fn packs_a_frame_for_the_window() {
        let f = Frame::Video {
            key: true,
            microseconds: 258,
            data: vec![9],
        };
        assert_eq!(f.into_bytes(), [2, 2, 1, 0, 0, 0, 0, 0, 0, 9]);
    }
}
