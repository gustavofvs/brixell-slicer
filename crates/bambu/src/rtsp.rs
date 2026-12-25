//! Just enough RTSP to watch one H.264 camera, everything over the same
//! connection, and the way from its packets to whole pictures.

use crate::camera::{Frame, lost};
use crate::{BambuError, Result};
use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use md5::{Digest, Md5};
use std::time::{Duration, Instant};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;

const MAX_HEAD: usize = 32 * 1024;
const MAX_FRAME: usize = 8 * 1024 * 1024;
const QUIET: Duration = Duration::from_secs(20);

struct Answer {
    code: u16,
    head: Vec<(String, String)>,
    body: String,
}

impl Answer {
    fn get(&self, name: &str) -> Option<&str> {
        self.head
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
}

/// How the server wants to know who is there.
enum Login {
    None,
    Basic,
    Digest { realm: String, nonce: String },
}

struct Client<S> {
    stream: BufReader<S>,
    number: u32,
    user: String,
    password: String,
    login: Login,
    session: Option<String>,
}

fn md5_hex(text: &str) -> String {
    Md5::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// `name="value"` inside a header.
fn quoted(text: &str, name: &str) -> Option<String> {
    let at = text.find(&format!("{name}=\""))? + name.len() + 2;
    text[at..].split('"').next().map(str::to_owned)
}

impl<S: AsyncRead + AsyncWrite + Unpin> Client<S> {
    async fn ask(&mut self, method: &str, url: &str, extra: &str) -> Result<()> {
        self.number += 1;
        let who = match &self.login {
            Login::None => String::new(),
            Login::Basic => format!(
                "Authorization: Basic {}\r\n",
                BASE64_STANDARD.encode(format!("{}:{}", self.user, self.password))
            ),
            Login::Digest { realm, nonce } => {
                let a = md5_hex(&format!("{}:{realm}:{}", self.user, self.password));
                let b = md5_hex(&format!("{method}:{url}"));
                let r = md5_hex(&format!("{a}:{nonce}:{b}"));
                format!(
                    "Authorization: Digest username=\"{}\", realm=\"{realm}\", nonce=\"{nonce}\", uri=\"{url}\", response=\"{r}\"\r\n",
                    self.user
                )
            }
        };
        let session = self
            .session
            .as_ref()
            .map_or(String::new(), |s| format!("Session: {s}\r\n"));
        let text = format!(
            "{method} {url} RTSP/1.0\r\nCSeq: {}\r\n{who}{session}{extra}\r\n",
            self.number
        );
        let s = self.stream.get_mut();
        s.write_all(text.as_bytes()).await.map_err(lost)?;
        s.flush().await.map_err(lost)
    }

    /// Asks and reads the answer; logs in when the server wants that.
    async fn call(&mut self, method: &str, url: &str, extra: &str) -> Result<Answer> {
        for again in [true, false] {
            self.ask(method, url, extra).await?;
            let a = tokio::time::timeout(Duration::from_secs(10), self.answer())
                .await
                .map_err(|_| lost("no answer"))??;
            match a.code {
                200 => return Ok(a),
                401 if again => {
                    let hows: Vec<&str> = a
                        .head
                        .iter()
                        .filter(|(k, _)| k.eq_ignore_ascii_case("WWW-Authenticate"))
                        .map(|(_, v)| v.as_str())
                        .collect();
                    let digest = hows.iter().find_map(|h| {
                        h.trim_start()
                            .get(..6)
                            .filter(|s| s.eq_ignore_ascii_case("digest"))?;
                        Some(Login::Digest {
                            realm: quoted(h, "realm")?,
                            nonce: quoted(h, "nonce")?,
                        })
                    });
                    self.login = digest.unwrap_or(Login::Basic);
                }
                401 => return Err(BambuError::Code),
                404 | 453 | 503 => return Err(BambuError::CameraOff),
                c => return Err(lost(format!("{method} {c}"))),
            }
        }
        Err(BambuError::Code)
    }

    async fn answer(&mut self) -> Result<Answer> {
        // Pictures may already be coming between the answers.
        let mut first = self.stream.read_u8().await.map_err(lost)?;
        while first == b'$' {
            self.packet().await?;
            first = self.stream.read_u8().await.map_err(lost)?;
        }
        let mut head = vec![first];
        while !head.ends_with(b"\r\n\r\n") {
            if head.len() > MAX_HEAD {
                return Err(lost("a header too long"));
            }
            head.push(self.stream.read_u8().await.map_err(lost)?);
        }
        let text = String::from_utf8_lossy(&head);
        let mut lines = text.lines();
        let code = lines
            .next()
            .and_then(|l| l.split(' ').nth(1))
            .and_then(|c| c.parse().ok())
            .ok_or_else(|| lost("not RTSP"))?;
        let head: Vec<(String, String)> = lines
            .filter_map(|l| l.split_once(':'))
            .map(|(k, v)| (k.trim().to_owned(), v.trim().to_owned()))
            .collect();
        let mut a = Answer {
            code,
            head,
            body: String::new(),
        };
        let size: usize = a
            .get("Content-Length")
            .and_then(|l| l.parse().ok())
            .unwrap_or(0);
        if size > MAX_HEAD {
            return Err(lost("an answer too long"));
        }
        let mut body = vec![0; size];
        self.stream.read_exact(&mut body).await.map_err(lost)?;
        a.body = String::from_utf8_lossy(&body).into_owned();
        Ok(a)
    }

    /// What comes after a `$`: the channel and the packet.
    async fn packet(&mut self) -> Result<(u8, Vec<u8>)> {
        let channel = self.stream.read_u8().await.map_err(lost)?;
        let size = self.stream.read_u16().await.map_err(lost)?;
        let mut data = vec![0; usize::from(size)];
        self.stream.read_exact(&mut data).await.map_err(lost)?;
        Ok((channel, data))
    }
}

/// What the description says about the video.
#[derive(Debug, PartialEq, Eq)]
struct Track {
    control: String,
    clock: u32,
    /// SPS and PPS, when they come here and not in the video.
    sets: Vec<Vec<u8>>,
}

fn track(sdp: &str) -> Option<Track> {
    let video = sdp
        .split("\nm=")
        .find(|m| m.trim_start_matches("m=").starts_with("video") || m.starts_with("m=video"))?;
    if !video.to_ascii_uppercase().contains("H264/") {
        return None;
    }
    let after = |key: &str| {
        video
            .lines()
            .find_map(|l| l.trim().strip_prefix(key))
            .map(str::trim)
    };
    let clock = video
        .lines()
        .find(|l| l.contains("a=rtpmap:"))
        .and_then(|l| l.split('/').nth(1))
        .and_then(|c| c.trim().parse().ok())
        .filter(|&c| c > 0)
        .unwrap_or(90_000);
    let sets = video
        .split("sprop-parameter-sets=")
        .nth(1)
        .and_then(|s| s.split([';', '\r', '\n', ' ']).next())
        .map(|s| {
            s.split(',')
                .filter_map(|p| BASE64_STANDARD.decode(p).ok())
                .filter(|p| !p.is_empty())
                .collect()
        })
        .unwrap_or_default();
    Some(Track {
        control: after("a=control:").unwrap_or_default().to_owned(),
        clock,
        sets,
    })
}

fn join(base: &str, control: &str) -> String {
    if control.is_empty() || control == "*" {
        base.to_owned()
    } else if control.contains("://") {
        control.to_owned()
    } else {
        format!("{}/{control}", base.trim_end_matches('/'))
    }
}

pub(crate) async fn play<S>(
    stream: S,
    url: &str,
    user: &str,
    password: &str,
    to: mpsc::Sender<Frame>,
) -> Result<()>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let mut c = Client {
        stream: BufReader::with_capacity(64 * 1024, stream),
        number: 0,
        user: user.into(),
        password: password.into(),
        login: Login::None,
        session: None,
    };
    let about = c
        .call("DESCRIBE", url, "Accept: application/sdp\r\n")
        .await?;
    let base = about
        .get("Content-Base")
        .unwrap_or(url)
        .trim_end_matches('/')
        .to_owned();
    let track = track(&about.body).ok_or_else(|| lost("no H.264 video"))?;
    let set = c
        .call(
            "SETUP",
            &join(&base, &track.control),
            "Transport: RTP/AVP/TCP;unicast;interleaved=0-1\r\n",
        )
        .await?;
    let session = set.get("Session").unwrap_or_default();
    c.session = session.split(';').next().map(|s| s.trim().to_owned());
    c.call("PLAY", &base, "Range: npt=0.000-\r\n").await?;
    let mut pictures = Pictures::new(track.clock, &track.sets);
    let mut alive = Instant::now();
    loop {
        if alive.elapsed() > Duration::from_secs(25) {
            alive = Instant::now();
            c.ask("GET_PARAMETER", &base, "").await?;
        }
        let read = async {
            match c.stream.read_u8().await.map_err(lost)? {
                b'$' => c.packet().await.map(Some),
                // The answer to staying alive.
                _ => {
                    let mut last = [0; 4];
                    let mut size = 0;
                    while &last != b"\r\n\r\n" {
                        last.rotate_left(1);
                        last[3] = c.stream.read_u8().await.map_err(lost)?;
                        size += 1;
                        if size > MAX_HEAD {
                            return Err(lost("lost the thread"));
                        }
                    }
                    Ok(None)
                }
            }
        };
        let got = tokio::select! {
            () = to.closed() => {
                let _ = c.ask("TEARDOWN", &base, "").await;
                return Ok(());
            }
            r = tokio::time::timeout(QUIET, read) => r.map_err(|_| lost("no picture"))??,
        };
        let Some((0, packet)) = got else { continue };
        for f in pictures.take(&packet) {
            match to.try_send(f) {
                Ok(()) => {}
                // Too slow: start over at the next whole picture.
                Err(mpsc::error::TrySendError::Full(_)) => pictures.lose(),
                Err(mpsc::error::TrySendError::Closed(_)) => return Ok(()),
            }
        }
    }
}

/// Puts packets together into pictures.
struct Pictures {
    clock: u32,
    sps: Vec<u8>,
    pps: Vec<u8>,
    /// The settings changed since they were last sent.
    fresh: bool,
    /// Units of the picture under way.
    units: Vec<Vec<u8>>,
    /// A unit that comes in parts.
    part: Option<Vec<u8>>,
    size: usize,
    time: u32,
    /// Time without the turns of the 32-bit counter.
    total: u64,
    began: bool,
    next: Option<u16>,
    /// Something is missing: nothing can be read until a whole picture.
    broken: bool,
}

const UNIT_KEY: u8 = 5;
const UNIT_SPS: u8 = 7;
const UNIT_PPS: u8 = 8;

impl Pictures {
    fn new(clock: u32, sets: &[Vec<u8>]) -> Self {
        let mut p = Self {
            clock,
            sps: Vec::new(),
            pps: Vec::new(),
            fresh: false,
            units: Vec::new(),
            part: None,
            size: 0,
            time: 0,
            total: 0,
            began: false,
            next: None,
            broken: true,
        };
        for s in sets {
            p.unit(s.clone());
        }
        p
    }

    fn lose(&mut self) {
        self.broken = true;
        self.fresh = true;
    }

    fn unit(&mut self, unit: Vec<u8>) {
        match unit.first().map_or(0, |b| b & 0x1f) {
            0 => {}
            UNIT_SPS if unit.len() >= 4 => {
                if self.sps != unit {
                    self.sps = unit;
                    self.fresh = true;
                }
            }
            UNIT_PPS => {
                if self.pps != unit {
                    self.pps = unit;
                    self.fresh = true;
                }
            }
            1..=5 => {
                self.size += unit.len();
                if self.size > MAX_FRAME {
                    self.units.clear();
                    self.size = 0;
                    self.lose();
                } else {
                    self.units.push(unit);
                }
            }
            // Delimiters and notes: the decoder does without them.
            _ => {}
        }
    }

    /// Closes the picture under way.
    fn close(&mut self, out: &mut Vec<Frame>) {
        self.part = None;
        self.size = 0;
        let units = std::mem::take(&mut self.units);
        if units.is_empty() {
            return;
        }
        let key = units.iter().any(|u| u[0] & 0x1f == UNIT_KEY);
        if key && !self.sps.is_empty() && !self.pps.is_empty() {
            if self.fresh {
                self.fresh = false;
                out.push(Frame::Config(settings(&self.sps, &self.pps)));
            }
            self.broken = false;
        }
        if self.broken {
            return;
        }
        let mut data = Vec::with_capacity(units.iter().map(|u| u.len() + 4).sum());
        for u in units {
            data.extend_from_slice(&u32::try_from(u.len()).unwrap_or(0).to_be_bytes());
            data.extend_from_slice(&u);
        }
        out.push(Frame::Video {
            key,
            microseconds: self.total * 1_000_000 / u64::from(self.clock),
            data,
        });
    }

    fn take(&mut self, packet: &[u8]) -> Vec<Frame> {
        let mut out = Vec::new();
        let Some((mark, number, time, load)) = rtp(packet) else {
            return out;
        };
        if self.next.is_some_and(|n| n != number) {
            self.units.clear();
            self.part = None;
            self.size = 0;
            self.broken = true;
        }
        self.next = Some(number.wrapping_add(1));
        if time != self.time || !self.began {
            // Not every camera marks the last packet of a picture.
            self.close(&mut out);
            if self.began {
                self.total += u64::from(time.wrapping_sub(self.time));
            }
            self.began = true;
            self.time = time;
        }
        let Some(&head) = load.first() else {
            return out;
        };
        match head & 0x1f {
            // Several small units in one packet.
            24 => {
                let mut rest = &load[1..];
                while let [a, b, after @ ..] = rest {
                    let n = usize::from(u16::from_be_bytes([*a, *b]));
                    let Some(unit) = after.get(..n) else { break };
                    self.unit(unit.to_vec());
                    rest = &after[n..];
                }
            }
            // One unit over several packets.
            28 if load.len() > 2 => {
                let info = load[1];
                if info & 0x80 != 0 {
                    self.part = Some(vec![(head & 0xe0) | (info & 0x1f)]);
                }
                if let Some(p) = &mut self.part {
                    p.extend_from_slice(&load[2..]);
                    if p.len() > MAX_FRAME {
                        self.part = None;
                        self.broken = true;
                    }
                }
                if info & 0x40 != 0
                    && let Some(p) = self.part.take()
                {
                    self.unit(p);
                }
            }
            1..=23 => self.unit(load.to_vec()),
            _ => {}
        }
        if mark {
            self.close(&mut out);
        }
        out
    }
}

/// Last-of-picture mark, number, time and content of an RTP packet.
fn rtp(p: &[u8]) -> Option<(bool, u16, u32, &[u8])> {
    if p.len() < 12 || p[0] >> 6 != 2 {
        return None;
    }
    let mut at = 12 + usize::from(p[0] & 0xf) * 4;
    if p[0] & 0x10 != 0 {
        let more = p.get(at..at + 4)?;
        at += 4 + usize::from(u16::from_be_bytes([more[2], more[3]])) * 4;
    }
    let mut end = p.len();
    if p[0] & 0x20 != 0 {
        end = end.checked_sub(usize::from(*p.last()?))?;
    }
    Some((
        p[1] & 0x80 != 0,
        u16::from_be_bytes([p[2], p[3]]),
        u32::from_be_bytes([p[4], p[5], p[6], p[7]]),
        p.get(at..end)?,
    ))
}

/// The `avcC` box a decoder starts from.
fn settings(sps: &[u8], pps: &[u8]) -> Vec<u8> {
    let mut out = vec![1, sps[1], sps[2], sps[3], 0xff, 0xe1];
    for (count, set) in [(None, sps), (Some(1u8), pps)] {
        out.extend(count);
        out.extend_from_slice(&u16::try_from(set.len()).unwrap_or(0).to_be_bytes());
        out.extend_from_slice(set);
    }
    out
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    const SPS: [u8; 5] = [0x67, 0x64, 0x00, 0x1f, 0xac];
    const PPS: [u8; 3] = [0x68, 0xee, 0x3c];

    pub fn wrap(mark: bool, number: u16, time: u32, load: &[u8]) -> Vec<u8> {
        let mut p = vec![0x80, if mark { 0xe0 } else { 0x60 }];
        p.extend_from_slice(&number.to_be_bytes());
        p.extend_from_slice(&time.to_be_bytes());
        p.extend_from_slice(&[0; 4]);
        p.extend_from_slice(load);
        p
    }

    fn sets() -> Vec<u8> {
        let mut p = vec![24];
        for s in [&SPS[..], &PPS[..]] {
            p.extend_from_slice(&u16::try_from(s.len()).unwrap().to_be_bytes());
            p.extend_from_slice(s);
        }
        p
    }

    #[test]
    fn puts_a_picture_together_from_its_parts() {
        let mut p = Pictures::new(90_000, &[]);
        // Before a whole picture there is nothing to see.
        assert!(p.take(&wrap(true, 65_533, 0, &[0x41, 1])).is_empty());
        assert!(p.take(&wrap(false, 65_534, 9000, &sets())).is_empty());
        assert!(
            p.take(&wrap(false, 65_535, 9000, &[0x7c, 0x85, 1, 2]))
                .is_empty()
        );
        let got = p.take(&wrap(true, 0, 9000, &[0x7c, 0x45, 3]));
        let [
            Frame::Config(c),
            Frame::Video {
                key: true,
                microseconds,
                data,
            },
        ] = &got[..]
        else {
            panic!("{got:?}")
        };
        assert_eq!(c[..9], [1, 0x64, 0, 0x1f, 0xff, 0xe1, 0, 5, 0x67]);
        assert_eq!(
            (*microseconds, &data[..]),
            (100_000, &[0, 0, 0, 4, 0x65, 1, 2, 3][..])
        );
        let got = p.take(&wrap(true, 1, 18_000, &[0x41, 7]));
        assert!(matches!(&got[..], [Frame::Video { key: false, .. }]));
        // One got lost: the ones that build on it would come out broken.
        assert!(p.take(&wrap(true, 3, 27_000, &[0x41, 7])).is_empty());
        let got = p.take(&wrap(true, 4, 36_000, &[0x65, 7]));
        assert!(matches!(&got[..], [Frame::Video { key: true, .. }]));
    }

    #[test]
    fn reads_the_description() {
        let sets = format!(
            "{},{}",
            BASE64_STANDARD.encode(SPS),
            BASE64_STANDARD.encode(PPS)
        );
        let sdp = format!(
            "v=0\r\nm=audio 0 RTP/AVP 97\r\na=control:track2\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=fmtp:96 packetization-mode=1;sprop-parameter-sets={sets};profile-level-id=64001F\r\na=control:track1\r\n"
        );
        let t = track(&sdp).unwrap();
        assert_eq!((t.control.as_str(), t.clock), ("track1", 90_000));
        assert_eq!(t.sets, [SPS.to_vec(), PPS.to_vec()]);
        assert!(track("m=video 0 RTP/AVP 96\r\na=rtpmap:96 H265/90000").is_none());
        assert_eq!(join("rtsps://a/b/", "track1"), "rtsps://a/b/track1");
        assert_eq!(join("rtsps://a/b", "*"), "rtsps://a/b");
    }

    #[test]
    fn nothing_the_camera_sends_breaks_it() {
        let whole = wrap(true, 1, 2, &sets());
        for cut in 0..whole.len() {
            let _ = Pictures::new(90_000, &[]).take(&whole[..cut]);
        }
        let _ = rtp(&[0xff; 14]);
    }
}
