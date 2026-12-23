//! Sign-in tokens and plugin passwords, kept by the operating system:
//! Keychain on macOS, Credential Manager on Windows. Never in a plain file.

/// Reads a secret; `None` when there is none.
pub fn get(name: &str) -> Result<Option<String>, String> {
    system::get(name)
}

pub fn set(name: &str, value: &str) -> Result<(), String> {
    system::set(name, value)
}

/// Forgets a secret. Fine if there was none.
pub fn delete(name: &str) -> Result<(), String> {
    system::delete(name)
}

/// macOS ties "Always Allow" to the signature of the program that asks. Ours
/// is ad-hoc (no Apple account), so it changes with every build, and each new
/// version of the app would ask for the Keychain password again. The system's
/// own `security` tool always has the same signature, so it does the reading
/// and writing. The price: other programs of the same person can read these
/// items through that tool too.
#[cfg(target_os = "macos")]
mod system {
    use brixell_core::product::IDENTIFIER;
    use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};
    use std::io::Write;
    use std::process::{Command, Output, Stdio};

    const TOOL: &str = "/usr/bin/security";
    /// `errSecItemNotFound`, as the tool's exit code.
    const NOT_FOUND: i32 = 44;
    /// The tool reads its commands in lines of 4096 bytes.
    const LONGEST_LINE: usize = 4000;
    /// Only these stay as they are, so a value never needs quotes and the tool
    /// never prints it in hexadecimal.
    const PLAIN: &AsciiSet = &NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'_')
        .remove(b'.')
        .remove(b'~');

    /// Not `IDENTIFIER`: versions up to 0.2 saved there as the app itself, and
    /// just reading those items brings the password window back.
    fn service() -> String {
        format!("{IDENTIFIER}.secrets")
    }

    fn encode(s: &str) -> String {
        utf8_percent_encode(s, PLAIN).to_string()
    }

    fn run(args: &[&str]) -> Result<Output, String> {
        Command::new(TOOL)
            .args(args)
            .stdin(Stdio::null())
            .output()
            .map_err(|e| e.to_string())
    }

    fn problem(out: &Output) -> String {
        format!(
            "{}: {}",
            out.status,
            String::from_utf8_lossy(&out.stderr).trim()
        )
    }

    fn remove(service: &str, account: &str) -> Result<(), String> {
        let out = run(&["delete-generic-password", "-s", service, "-a", account])?;
        if out.status.success() || out.status.code() == Some(NOT_FOUND) {
            Ok(())
        } else {
            Err(problem(&out))
        }
    }

    pub fn get(name: &str) -> Result<Option<String>, String> {
        let out = run(&[
            "find-generic-password",
            "-s",
            &service(),
            "-a",
            &encode(name),
            "-w",
        ])?;
        if out.status.code() == Some(NOT_FOUND) {
            return Ok(None);
        }
        if !out.status.success() {
            return Err(problem(&out));
        }
        let text = String::from_utf8(out.stdout).map_err(|e| e.to_string())?;
        percent_decode_str(text.trim_end())
            .decode_utf8()
            .map(|s| Some(s.into_owned()))
            .map_err(|e| e.to_string())
    }

    pub fn set(name: &str, value: &str) -> Result<(), String> {
        // Through stdin: arguments show up in the list of running programs.
        let line = format!(
            "add-generic-password -U -s {} -a {} -w {}\n",
            service(),
            encode(name),
            encode(value)
        );
        if line.len() > LONGEST_LINE {
            return Err("the secret is too long for the Keychain tool".to_owned());
        }
        let mut child = Command::new(TOOL)
            .arg("-i")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        let written = child
            .stdin
            .take()
            .ok_or("no stdin")?
            .write_all(line.as_bytes());
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        written.map_err(|e| e.to_string())?;
        // In this mode the exit code does not always tell, so look.
        if get(name)?.as_deref() == Some(value) {
            // Drops what an older version left behind; it is not needed now.
            let _ = remove(IDENTIFIER, name);
            Ok(())
        } else {
            Err(problem(&out))
        }
    }

    pub fn delete(name: &str) -> Result<(), String> {
        let _ = remove(IDENTIFIER, name);
        remove(&service(), &encode(name))
    }
}

#[cfg(not(target_os = "macos"))]
mod system {
    use brixell_core::product::IDENTIFIER;
    use keyring::{Entry, Error};

    fn entry(name: &str) -> Result<Entry, String> {
        Entry::new(IDENTIFIER, name).map_err(|e| e.to_string())
    }

    pub fn get(name: &str) -> Result<Option<String>, String> {
        match entry(name)?.get_password() {
            Ok(s) => Ok(Some(s)),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    pub fn set(name: &str, value: &str) -> Result<(), String> {
        entry(name)?.set_password(value).map_err(|e| e.to_string())
    }

    pub fn delete(name: &str) -> Result<(), String> {
        match entry(name)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

/// Uses the real Keychain, so only where there is one.
#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn keeps_changes_and_forgets_a_secret() {
        let name = format!("test:{}", uuid::Uuid::new_v4());
        assert_eq!(get(&name), Ok(None));
        for value in [
            "abc",
            "spaces \"quotes\" \\ % ção\n$HOME",
            &"x".repeat(3000),
        ] {
            set(&name, value).unwrap();
            assert_eq!(get(&name).unwrap().as_deref(), Some(value));
        }
        assert!(set(&name, &"x".repeat(5000)).is_err());
        delete(&name).unwrap();
        assert_eq!(get(&name), Ok(None));
        delete(&name).unwrap();
    }

    /// An item saved by an older version of the app is never read, which would
    /// open the password window, and is gone after the next sign-in.
    #[test]
    fn leaves_nothing_of_an_older_version() {
        let name = format!("test-old:{}", uuid::Uuid::new_v4());
        let old = keyring::Entry::new(brixell_core::product::IDENTIFIER, &name).unwrap();
        old.set_password("old").unwrap();
        assert_eq!(get(&name), Ok(None));
        set(&name, "new").unwrap();
        assert!(matches!(old.get_password(), Err(keyring::Error::NoEntry)));
        assert_eq!(get(&name).unwrap().as_deref(), Some("new"));
        delete(&name).unwrap();
    }
}
