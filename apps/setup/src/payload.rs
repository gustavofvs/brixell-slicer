//! What the setup carries: `scripts/pack-setup.mjs` glues the app after the end
//! of this program. Without it the program is the uninstaller.
//!
//! At the very end of the file: the app, its version, then a footer of
//! [size once installed: u64][size of the version: u32][size of the app: u64][MAGIC].

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

const MAGIC: &[u8; 8] = b"BRXSETUP";
const FOOTER: u64 = 8 + 4 + 8 + 8;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Payload {
    file: PathBuf,
    start: u64,
    pub len: u64,
    pub version: String,
    /// Bytes the app takes on disk, to know how far the installation is.
    pub installed: u64,
}

impl Payload {
    /// The app inside this program, if there is one.
    pub fn read(file: &Path) -> io::Result<Option<Self>> {
        let mut f = File::open(file)?;
        let end = f.metadata()?.len();
        if end < FOOTER {
            return Ok(None);
        }
        f.seek(SeekFrom::Start(end - FOOTER))?;
        let mut installed = [0; 8];
        let mut version_len = [0; 4];
        let mut len = [0; 8];
        let mut magic = [0; 8];
        f.read_exact(&mut installed)?;
        f.read_exact(&mut version_len)?;
        f.read_exact(&mut len)?;
        f.read_exact(&mut magic)?;
        if &magic != MAGIC {
            return Ok(None);
        }
        let len = u64::from_le_bytes(len);
        let version_len = u64::from(u32::from_le_bytes(version_len));
        let broken = || io::Error::new(io::ErrorKind::InvalidData, "broken setup file");
        let version_at = (end - FOOTER).checked_sub(version_len).ok_or_else(broken)?;
        let start = version_at.checked_sub(len).ok_or_else(broken)?;
        f.seek(SeekFrom::Start(version_at))?;
        let mut version = String::new();
        f.take(version_len).read_to_string(&mut version)?;
        Ok(Some(Self {
            file: file.to_owned(),
            start,
            len,
            version,
            installed: u64::from_le_bytes(installed),
        }))
    }

    /// Writes the app to a file, telling how much is done (0..1).
    pub fn extract(&self, to: &Path, done: &dyn Fn(f32)) -> io::Result<()> {
        self.copy(self.start, self.len, to, done)
    }

    /// Writes this program without the app: the uninstaller.
    #[cfg_attr(windows, allow(dead_code))]
    pub fn extract_uninstaller(&self, to: &Path) -> io::Result<()> {
        self.copy(0, self.start, to, &|_| {})
    }

    fn copy(&self, from: u64, len: u64, to: &Path, done: &dyn Fn(f32)) -> io::Result<()> {
        let mut source = File::open(&self.file)?;
        source.seek(SeekFrom::Start(from))?;
        let mut source = source.take(len);
        let mut out = File::create(to)?;
        let mut buffer = vec![0; 1 << 20];
        let mut copied = 0;
        loop {
            let n = source.read(&mut buffer)?;
            if n == 0 {
                break;
            }
            out.write_all(&buffer[..n])?;
            copied += n as u64;
            done(copied as f32 / len as f32);
        }
        if copied != len {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        out.sync_all()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn packed(stub: &[u8], app: &[u8], version: &str) -> Vec<u8> {
        let mut out = [stub, app, version.as_bytes()].concat();
        out.extend(1234u64.to_le_bytes());
        out.extend((version.len() as u32).to_le_bytes());
        out.extend((app.len() as u64).to_le_bytes());
        out.extend(MAGIC);
        out
    }

    #[test]
    fn finds_the_app_and_takes_the_program_apart() {
        let dir = tempfile::tempdir().unwrap();
        let setup = dir.path().join("setup");
        std::fs::write(&setup, packed(b"program", b"the app", "0.5.0")).unwrap();
        let payload = Payload::read(&setup).unwrap().unwrap();
        assert_eq!(
            (payload.version.as_str(), payload.installed),
            ("0.5.0", 1234)
        );

        let out = dir.path().join("out");
        payload.extract(&out, &|_| {}).unwrap();
        assert_eq!(std::fs::read(&out).unwrap(), b"the app");
        payload.extract_uninstaller(&out).unwrap();
        assert_eq!(std::fs::read(&out).unwrap(), b"program");
        assert_eq!(Payload::read(&out).unwrap(), None);
    }

    #[test]
    fn a_cut_download_carries_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let setup = dir.path().join("setup");
        let whole = packed(&[7; 64], &[1; 300], "0.5.0");
        std::fs::write(&setup, &whole[..200]).unwrap();
        assert_eq!(Payload::read(&setup).unwrap(), None);
        // The end is there but not the beginning.
        std::fs::write(&setup, &whole[300..]).unwrap();
        assert!(Payload::read(&setup).is_err());
    }
}
