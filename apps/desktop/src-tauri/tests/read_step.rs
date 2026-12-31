//! The app starts a copy of itself to read a STEP file: that copy answers and
//! leaves, without opening a window.

use std::io::Write;
use std::process::{Command, Stdio};

#[test]
fn a_copy_of_the_app_reads_a_step_file() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_brixell-desktop"))
        .arg("--read-step")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let step = include_bytes!("../../../../crates/mesh/tests/data/cylinder.step");
    child.stdin.take().unwrap().write_all(step).unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(out.status.success(), "{:?}", out.status);
    assert!(out.stdout.starts_with(b"\0brixell-step\0\x01"));
    assert!(out.stdout.len() > 10_000);
}
