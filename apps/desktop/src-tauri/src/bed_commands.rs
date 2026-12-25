//! Tauri commands that check the build plate before a print.
//!
//! The window has the video and moves the bed; this side keeps the pictures,
//! decides, and remembers the decision. A print sent on the camera's word is
//! only started with a fresh "clear" given here, used once: the window can't
//! make one up.

use crate::bambu_commands::BambuState;
use crate::cloud_commands::CloudState;
use crate::workspace::AppError;
use brixell_bed_check::{
    Calibration, CalibrationError, Frame, PlateSetup, Reason, Report, Shot, Status, judge,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

/// How long a "clear" is worth. The upload happens inside this time.
const CLEAR_FOR: Duration = Duration::from_secs(10 * 60);
/// Pictures of one check: two rounds of at most 8 positions.
const MAX_SHOTS: usize = 16;

/// Who says the plate is empty.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BedApproval {
    /// The person looked at it and pressed the button.
    Person,
    /// The camera check, with the person at the computer.
    Camera,
    /// The camera check alone, nobody around. Also needs a calibration that
    /// has already found a real part.
    Unattended,
}

struct Session {
    id: Uuid,
    printer_id: i64,
    /// Newest job when the check began: another one means someone printed.
    last_job: Option<i64>,
    first: Vec<Shot>,
    second: Vec<Shot>,
}

#[derive(Debug, Clone, Copy)]
struct Clearance {
    at: Instant,
    last_job: Option<i64>,
}

/// Checks and answers of every printer.
#[derive(Default)]
struct Guard {
    session: Option<Session>,
    clear: HashMap<i64, Clearance>,
}

impl Guard {
    /// Whether this printer may start now without a person's word.
    fn holds(&self, printer_id: i64, last_job: Option<i64>, now: Instant) -> bool {
        self.clear.get(&printer_id).is_some_and(|c| {
            c.last_job == last_job && now.saturating_duration_since(c.at) < CLEAR_FOR
        })
    }

    fn session(&mut self, id: Uuid) -> Result<&mut Session, AppError> {
        self.session
            .as_mut()
            .filter(|s| s.id == id)
            .ok_or_else(|| AppError::new("bedSession", "the check was replaced"))
    }

    fn take(&mut self, id: Uuid) -> Result<Session, AppError> {
        self.session(id)?;
        self.session
            .take()
            .ok_or_else(|| AppError::new("bedSession", "the check was replaced"))
    }
}

pub struct BedState {
    dir: PathBuf,
    guard: Mutex<Guard>,
    calibrations: Mutex<HashMap<i64, Arc<Calibration>>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn not_checked(reason: &'static str) -> AppError {
    AppError::new("bedNotConfirmed", reason)
}

impl BedState {
    pub fn load(app: &AppHandle) -> Self {
        let dir = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| std::env::temp_dir().join("brixell-data"))
            .join("bed-check");
        Self::at(dir)
    }

    fn at(dir: PathBuf) -> Self {
        Self {
            dir,
            guard: Mutex::default(),
            calibrations: Mutex::default(),
        }
    }

    fn file(&self, printer_id: i64) -> PathBuf {
        self.dir.join(format!("{printer_id}.bed"))
    }

    /// Exists once the calibration has found a real part.
    fn proof_file(&self, printer_id: i64) -> PathBuf {
        self.dir.join(format!("{printer_id}.proven"))
    }

    fn proven(&self, printer_id: i64) -> bool {
        self.proof_file(printer_id).exists()
    }

    fn calibration(&self, printer_id: i64) -> Option<Arc<Calibration>> {
        let mut cache = lock(&self.calibrations);
        if let Some(c) = cache.get(&printer_id) {
            return Some(Arc::clone(c));
        }
        let bytes = std::fs::read(self.file(printer_id)).ok()?;
        let read = Arc::new(Calibration::from_bytes(&bytes).ok()?);
        cache.insert(printer_id, Arc::clone(&read));
        Some(read)
    }

    fn save(&self, printer_id: i64, calibration: Calibration) -> Result<(), AppError> {
        let failed = |e: std::io::Error| AppError::new("bedSave", e);
        std::fs::create_dir_all(&self.dir).map_err(failed)?;
        // A new calibration has to prove itself again.
        self.forget(printer_id)?;
        let file = self.file(printer_id);
        let part = file.with_extension("bed.part");
        std::fs::write(&part, calibration.to_bytes()).map_err(failed)?;
        std::fs::rename(&part, &file).map_err(failed)?;
        lock(&self.calibrations).insert(printer_id, Arc::new(calibration));
        Ok(())
    }

    fn forget(&self, printer_id: i64) -> Result<(), AppError> {
        lock(&self.guard).clear.remove(&printer_id);
        lock(&self.calibrations).remove(&printer_id);
        for file in [self.proof_file(printer_id), self.file(printer_id)] {
            match std::fs::remove_file(file) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                    return Err(AppError::new("bedSave", e));
                }
                _ => {}
            }
        }
        Ok(())
    }

    /// Refuses a print whose plate nobody vouches for.
    pub fn allow(
        &self,
        printer_id: i64,
        approval: BedApproval,
        last_job: Option<i64>,
    ) -> Result<(), AppError> {
        match approval {
            BedApproval::Person => return Ok(()),
            BedApproval::Unattended if !self.proven(printer_id) => {
                return Err(not_checked("notProven"));
            }
            BedApproval::Camera | BedApproval::Unattended => {}
        }
        if lock(&self.guard).holds(printer_id, last_job, Instant::now()) {
            Ok(())
        } else {
            Err(not_checked("expired"))
        }
    }

    /// Forgets the "clear" of a printer: the plate is about to be used.
    pub fn spend(&self, printer_id: i64) {
        lock(&self.guard).clear.remove(&printer_id);
    }

    fn finish(&self, session: Uuid, expect_part: bool) -> Result<Report, AppError> {
        let session = lock(&self.guard).take(session)?;
        let printer_id = session.printer_id;
        let calibration = self
            .calibration(printer_id)
            .ok_or_else(|| AppError::new("bedNotCalibrated", printer_id))?;
        let report = judge(&calibration, &session.first);
        if expect_part {
            if report.status == Status::Occupied {
                std::fs::write(self.proof_file(printer_id), b"")
                    .map_err(|e| AppError::new("bedSave", e))?;
            }
        } else if report.status == Status::Clear {
            lock(&self.guard).clear.insert(
                printer_id,
                Clearance {
                    at: Instant::now(),
                    last_job: session.last_job,
                },
            );
        }
        Ok(report)
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BedCalibrationInfo {
    /// Bed positions to photograph, in mm.
    positions: Vec<f64>,
    setup: PlateSetup,
    frame: [usize; 2],
    /// It has already found a real part on the plate.
    proven: bool,
    /// Seconds since 1970.
    saved_at: Option<u64>,
}

#[tauri::command(async)]
pub fn bed_calibration(state: State<'_, BedState>, printer_id: i64) -> Option<BedCalibrationInfo> {
    let calibration = state.calibration(printer_id)?;
    let (width, height) = calibration.frame_size();
    Some(BedCalibrationInfo {
        positions: calibration.positions(),
        setup: calibration.setup().clone(),
        frame: [width, height],
        proven: state.proven(printer_id),
        saved_at: std::fs::metadata(state.file(printer_id))
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs()),
    })
}

#[tauri::command(async)]
pub fn bed_forget_calibration(state: State<'_, BedState>, printer_id: i64) -> Result<(), AppError> {
    state.forget(printer_id)
}

/// Outline of the plate, as fractions of the picture, at each position.
#[tauri::command]
pub fn bed_outlines(setup: PlateSetup, positions: Vec<f64>) -> Vec<Option<[[f64; 2]; 4]>> {
    positions.iter().map(|y| setup.corners_at(*y)).collect()
}

/// Begins a check, dropping any other. Refused while the printer works.
#[tauri::command]
pub async fn bed_start(
    state: State<'_, BedState>,
    cloud: State<'_, CloudState>,
    bambu: State<'_, BambuState>,
    printer_id: i64,
) -> Result<Uuid, AppError> {
    state.spend(printer_id);
    // Printers of this network have negative numbers.
    let last_job = if printer_id < 0 {
        bambu.idle(printer_id).await?
    } else {
        cloud.idle_printer(printer_id).await?
    };
    let id = Uuid::new_v4();
    lock(&state.guard).session = Some(Session {
        id,
        printer_id,
        last_job,
        first: vec![],
        second: vec![],
    });
    Ok(id)
}

fn header<T: std::str::FromStr>(request: &Request<'_>, name: &str) -> Result<T, AppError> {
    request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .ok_or_else(|| AppError::new("bedPicture", name))
}

/// Pictures taken with the bed at one position: RGBA, one after the other, in
/// the body. The headers say the check, position, round and size.
#[tauri::command(async)]
pub fn bed_add_pictures(state: State<'_, BedState>, request: Request<'_>) -> Result<(), AppError> {
    let InvokeBody::Raw(pixels) = request.body() else {
        return Err(AppError::new("bedPicture", "body"));
    };
    let id: Uuid = header(&request, "x-session")?;
    let y_mm: f64 = header(&request, "x-position")?;
    let round: u8 = header(&request, "x-round")?;
    let (width, height) = (header(&request, "x-width")?, header(&request, "x-height")?);
    let frame = Frame::from_rgba_burst(width, height, pixels)
        .map_err(|e| AppError::new("bedPicture", e))?;
    let mut guard = lock(&state.guard);
    let session = guard.session(id)?;
    if session.first.len() + session.second.len() >= MAX_SHOTS || !y_mm.is_finite() {
        return Err(AppError::new("bedPicture", "position"));
    }
    let shots = if round == 0 {
        &mut session.first
    } else {
        &mut session.second
    };
    shots.push(Shot { y_mm, frame });
    Ok(())
}

/// Judges the pictures. With `expect_part` the person has put something on
/// the plate to see whether it is found; that never clears the plate.
#[tauri::command(async)]
pub fn bed_finish(
    state: State<'_, BedState>,
    session: Uuid,
    expect_part: bool,
) -> Result<Report, AppError> {
    state.finish(session, expect_part)
}

/// Why a calibration was refused, for the screen to explain.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind", content = "reasons")]
pub enum CalibrationResult {
    Saved,
    BedNotMoved,
    BadCorners,
    BadPictures,
    NotRepeatable(Vec<Reason>),
}

/// Learns the empty plate. The pictures stay with the check when it fails, so
/// the corners can be corrected without moving the bed again.
#[tauri::command(async)]
pub fn bed_save_calibration(
    state: State<'_, BedState>,
    session: Uuid,
    setup: PlateSetup,
) -> Result<CalibrationResult, AppError> {
    let (printer_id, first, second) = {
        let mut guard = lock(&state.guard);
        let s = guard.session(session)?;
        (s.printer_id, s.first.clone(), s.second.clone())
    };
    match Calibration::new(setup, first, &second) {
        Ok(calibration) => {
            state.save(printer_id, calibration)?;
            let _ = lock(&state.guard).take(session);
            Ok(CalibrationResult::Saved)
        }
        Err(CalibrationError::NoMotion) => Ok(CalibrationResult::BedNotMoved),
        Err(CalibrationError::Corners) => Ok(CalibrationResult::BadCorners),
        Err(CalibrationError::NotRepeatable(reasons)) => {
            Ok(CalibrationResult::NotRepeatable(reasons))
        }
        Err(CalibrationError::Poses | CalibrationError::Damaged) => {
            Ok(CalibrationResult::BadPictures)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state() -> (tempfile::TempDir, BedState) {
        let dir = tempfile::tempdir().unwrap();
        let state = BedState::at(dir.path().join("bed-check"));
        (dir, state)
    }

    fn clear(state: &BedState, at: Instant, last_job: Option<i64>) {
        lock(&state.guard)
            .clear
            .insert(42, Clearance { at, last_job });
    }

    #[test]
    fn the_camera_only_vouches_after_a_clear_check() {
        let (_dir, state) = state();
        assert!(state.allow(42, BedApproval::Person, None).is_ok());
        let refused = state.allow(42, BedApproval::Camera, None).unwrap_err();
        assert_eq!(refused.code, "bedNotConfirmed");

        clear(&state, Instant::now(), Some(7));
        assert!(state.allow(42, BedApproval::Camera, Some(7)).is_ok());
        assert!(state.allow(43, BedApproval::Camera, Some(7)).is_err());
        // Someone printed after the check.
        assert!(state.allow(42, BedApproval::Camera, Some(8)).is_err());
        state.spend(42);
        assert!(state.allow(42, BedApproval::Camera, Some(7)).is_err());
    }

    #[test]
    fn a_clear_grows_old() {
        let mut guard = Guard::default();
        let at = Instant::now();
        guard.clear.insert(42, Clearance { at, last_job: None });
        assert!(guard.holds(42, None, at + CLEAR_FOR - Duration::from_secs(1)));
        assert!(!guard.holds(42, None, at + CLEAR_FOR));
    }

    #[test]
    fn nobody_around_needs_a_proven_calibration() {
        let (_dir, state) = state();
        clear(&state, Instant::now(), None);
        assert!(state.allow(42, BedApproval::Unattended, None).is_err());
        std::fs::create_dir_all(&state.dir).unwrap();
        std::fs::write(state.proof_file(42), b"").unwrap();
        assert!(state.allow(42, BedApproval::Unattended, None).is_ok());
        // Forgetting the calibration takes the proof and the clear with it.
        state.forget(42).unwrap();
        assert!(state.allow(42, BedApproval::Unattended, None).is_err());
        assert!(state.allow(42, BedApproval::Camera, None).is_err());
    }

    #[test]
    fn an_old_check_cant_answer_for_a_new_one() {
        let (_dir, state) = state();
        let id = Uuid::new_v4();
        lock(&state.guard).session = Some(Session {
            id,
            printer_id: 42,
            last_job: None,
            first: vec![],
            second: vec![],
        });
        assert_eq!(
            state.finish(Uuid::new_v4(), false).unwrap_err().code,
            "bedSession"
        );
        assert_eq!(
            state.finish(id, false).unwrap_err().code,
            "bedNotCalibrated"
        );
    }

    #[test]
    fn a_damaged_calibration_is_no_calibration() {
        let (_dir, state) = state();
        std::fs::create_dir_all(&state.dir).unwrap();
        std::fs::write(state.file(42), b"BRXBED01broken").unwrap();
        assert!(state.calibration(42).is_none());
    }
}
