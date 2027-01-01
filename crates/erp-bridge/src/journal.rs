//! What was asked for and how far it got, on disk.
//!
//! Every change is on disk before anyone acts on it, so an app that closes in
//! the middle of anything neither prints a part twice nor forgets one.

use crate::protocol::{Dispatch, Held, JobState, Reason, Update, UsedFilament};
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Jobs kept after they end. A job that arrives again is known by being here.
const KEEP: usize = 500;

/// What the sliced part takes, kept because the app may restart before the
/// print ends.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Plan {
    pub seconds: u64,
    pub filaments: Vec<UsedFilament>,
}

/// An update the ERP has not confirmed yet.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Pending {
    id: String,
    update: Update,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Job {
    /// The company it came from. Another one never hears about it.
    pub org: String,
    pub dispatch: Dispatch,
    pub state: JobState,
    seq: u32,
    /// Milliseconds since 1970, like `changed_at`.
    pub received_at: u64,
    pub changed_at: u64,
    pub reason: Option<Reason>,
    pub note: Option<String>,
    /// The print was ordered and nobody saw it begin yet.
    pub starting: bool,
    /// The printer's last job before this one, to tell the two apart.
    pub job_before: Option<i64>,
    /// This one, as the printer numbers it.
    pub printer_job: Option<i64>,
    pub plan: Option<Plan>,
    outbox: Vec<Pending>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Change {
    pub state: JobState,
    #[serde(default)]
    pub reason: Option<Reason>,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub used_pct: Option<f64>,
    #[serde(default)]
    pub seconds: Option<u64>,
    #[serde(default)]
    pub filaments: Vec<UsedFilament>,
}

impl Change {
    pub fn to(state: JobState) -> Self {
        Self {
            state,
            reason: None,
            note: None,
            used_pct: None,
            seconds: None,
            filaments: Vec::new(),
        }
    }

    pub fn refused(reason: Reason) -> Self {
        Self {
            reason: Some(reason),
            ..Self::to(JobState::Refused)
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum JournalError {
    #[error("unknown job")]
    Unknown,
    /// It ended, was cancelled, or the print was already ordered.
    #[error("the job is not waiting to be printed")]
    NotWaiting,
    #[error("could not write the journal: {0}")]
    Disk(#[from] std::io::Error),
}

pub struct Journal {
    path: PathBuf,
    jobs: Vec<Job>,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

impl Job {
    fn advance(&mut self, change: Change) -> bool {
        // `printing` and `paused` come and go, and doubt can come at any time;
        // the rest only moves on.
        let doubt = change.state == JobState::Unsure;
        let forward =
            change.state != self.state && (doubt || change.state.step() >= self.state.step());
        if self.state.is_over() || !forward {
            return false;
        }
        self.seq += 1;
        self.state = change.state;
        self.changed_at = now();
        self.reason = change.reason;
        self.note = change.note.map(|n| n.chars().take(300).collect());
        if change.state.step() >= JobState::Printing.step() {
            self.starting = false;
        }
        self.outbox.push(Pending {
            id: uuid::Uuid::new_v4().to_string(),
            update: Update {
                job_id: self.dispatch.job_id.clone(),
                seq: self.seq,
                state: change.state,
                reason: change.reason,
                note: self.note.clone(),
                used_pct: change.used_pct.map(|n| n.clamp(0.0, 100.0)),
                seconds: change.seconds,
                filaments: change.filaments,
            },
        });
        true
    }

    fn waits(&self) -> bool {
        !self.starting && self.state.step() < JobState::Unsure.step()
    }
}

impl Journal {
    /// Opens the journal, or starts one. A damaged file is set aside: the ERP
    /// notices the missing jobs and asks a person about them.
    pub fn open(path: PathBuf) -> Self {
        let jobs = match std::fs::read(&path) {
            Ok(raw) => serde_json::from_slice(&raw).unwrap_or_else(|_| {
                let _ = std::fs::rename(&path, path.with_extension("damaged"));
                Vec::new()
            }),
            Err(_) => Vec::new(),
        };
        Self { path, jobs }
    }

    pub fn jobs(&self) -> &[Job] {
        &self.jobs
    }

    pub fn find(&self, id: &str) -> Option<&Job> {
        self.jobs.iter().find(|j| j.dispatch.job_id == id)
    }

    /// Changes one job, on disk first: when that fails nothing changed.
    fn change<T>(
        &mut self,
        id: &str,
        f: impl FnOnce(&mut Job) -> Result<T, JournalError>,
    ) -> Result<T, JournalError> {
        let mut next = self.jobs.clone();
        let job = next
            .iter_mut()
            .find(|j| j.dispatch.job_id == id)
            .ok_or(JournalError::Unknown)?;
        let out = f(job)?;
        self.commit(next)?;
        Ok(out)
    }

    fn commit(&mut self, next: Vec<Job>) -> Result<(), JournalError> {
        if next != self.jobs {
            write(&self.path, &next)?;
            self.jobs = next;
        }
        Ok(())
    }

    /// Takes a new job. False when it was already here: it may arrive many
    /// times and prints once.
    pub fn accept(&mut self, org: &str, dispatch: Dispatch) -> Result<bool, JournalError> {
        if self.find(&dispatch.job_id).is_some() {
            return Ok(false);
        }
        let mut job = Job {
            org: org.to_owned(),
            dispatch,
            state: JobState::Accepted,
            seq: 1,
            received_at: now(),
            changed_at: now(),
            reason: None,
            note: None,
            starting: false,
            job_before: None,
            printer_job: None,
            plan: None,
            outbox: Vec::new(),
        };
        job.outbox.push(Pending {
            id: uuid::Uuid::new_v4().to_string(),
            update: Update {
                job_id: job.dispatch.job_id.clone(),
                seq: 1,
                state: JobState::Accepted,
                reason: None,
                note: None,
                used_pct: None,
                seconds: None,
                filaments: Vec::new(),
            },
        });
        let mut next = self.jobs.clone();
        next.push(job);
        let mut extra = next.len().saturating_sub(KEEP);
        next.retain(|j| {
            let drop = extra > 0 && j.state.is_over() && j.outbox.is_empty();
            extra -= usize::from(drop);
            !drop
        });
        self.commit(next)?;
        Ok(true)
    }

    /// Moves a job on. False when it was already there or further.
    pub fn advance(&mut self, id: &str, change: Change) -> Result<bool, JournalError> {
        self.change(id, |j| Ok(j.advance(change)))
    }

    /// Nobody wants it anymore. A print that began, or may have, goes on.
    pub fn cancel(&mut self, id: &str) -> Result<bool, JournalError> {
        self.change(id, |j| {
            let stays = (j.starting && j.state != JobState::Unsure)
                || matches!(j.state, JobState::Printing | JobState::Paused);
            Ok(!stays && j.advance(Change::refused(Reason::Cancelled)))
        })
    }

    /// Written down right before the print is ordered. Without this on disk the
    /// order must not go out.
    pub fn starting(
        &mut self,
        id: &str,
        job_before: Option<i64>,
        plan: Plan,
    ) -> Result<(), JournalError> {
        self.change(id, |j| {
            if !j.waits() {
                return Err(JournalError::NotWaiting);
            }
            j.starting = true;
            j.changed_at = now();
            j.job_before = job_before;
            j.plan = Some(plan);
            Ok(())
        })
    }

    /// The printer did not take the order, for certain: it can be tried again.
    pub fn not_started(&mut self, id: &str) -> Result<(), JournalError> {
        self.change(id, |j| {
            if j.state.step() < JobState::Unsure.step() {
                j.starting = false;
                j.plan = None;
            }
            Ok(())
        })
    }

    /// The printer shows it: from now on this number tells it from the others.
    pub fn seen(&mut self, id: &str, printer_job: i64) -> Result<(), JournalError> {
        self.change(id, |j| {
            j.printer_job = Some(printer_job);
            j.advance(Change::to(JobState::Printing));
            Ok(())
        })
    }

    /// The ERP has this update for good.
    pub(crate) fn confirmed(&mut self, message: &str) -> Result<(), JournalError> {
        let mut next = self.jobs.clone();
        for j in &mut next {
            j.outbox.retain(|p| p.id != message);
        }
        self.commit(next)
    }

    /// Updates of a company still to be confirmed, in order.
    pub(crate) fn outbox(&self, org: &str) -> Vec<(String, Update)> {
        self.jobs
            .iter()
            .filter(|j| j.org == org)
            .flat_map(|j| j.outbox.iter().map(|p| (p.id.clone(), p.update.clone())))
            .collect()
    }

    /// What this computer still has to do for a company.
    pub(crate) fn held(&self, org: &str) -> Vec<Held> {
        self.jobs
            .iter()
            .filter(|j| j.org == org && (!j.state.is_over() || !j.outbox.is_empty()))
            .map(|j| Held {
                job_id: j.dispatch.job_id.clone(),
                state: j.state,
            })
            .collect()
    }
}

/// Whole or not at all: a new file takes the place of the old one only once
/// it is safely on disk.
fn write(path: &Path, jobs: &[Job]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let fresh = path.with_extension("new");
    let mut f = std::fs::File::create(&fresh)?;
    f.write_all(&serde_json::to_vec(jobs)?)?;
    f.sync_all()?;
    drop(f);
    std::fs::rename(&fresh, path)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::protocol::{Envelope, Message};

    pub(crate) fn order(id: &str) -> Dispatch {
        let raw = include_str!("../contract/examples/valid/dispatch.json");
        let Message::Dispatch(mut d) = Envelope::parse(raw).unwrap().read().unwrap() else {
            panic!("not a dispatch");
        };
        d.job_id = id.to_owned();
        *d
    }

    fn with_one(dir: &tempfile::TempDir) -> Journal {
        let mut j = Journal::open(dir.path().join("jobs.json"));
        assert!(j.accept("org", order("a")).unwrap());
        j
    }

    #[test]
    fn the_same_job_is_taken_once_even_after_it_ended() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = with_one(&dir);
        assert!(!j.accept("org", order("a")).unwrap());
        j.advance("a", Change::to(JobState::Printing)).unwrap();
        j.advance("a", Change::to(JobState::Done)).unwrap();
        let mut j = Journal::open(dir.path().join("jobs.json"));
        assert!(!j.accept("org", order("a")).unwrap());
        assert_eq!(j.find("a").unwrap().state, JobState::Done);
    }

    #[test]
    fn a_job_only_moves_forward() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = with_one(&dir);
        for (to, moved) in [
            (JobState::Slicing, true),
            (JobState::Slicing, false),
            (JobState::Downloading, false),
            (JobState::BedChecking, true),
            (JobState::Printing, true),
            (JobState::Paused, true),
            (JobState::Printing, true),
            (JobState::Accepted, false),
            // The app was closed and another print is there now.
            (JobState::Unsure, true),
            (JobState::Slicing, false),
            (JobState::Failed, true),
            (JobState::Done, false),
        ] {
            assert_eq!(j.advance("a", Change::to(to)).unwrap(), moved, "{to:?}");
        }
        let seqs: Vec<_> = j.outbox("org").iter().map(|(_, u)| u.seq).collect();
        assert_eq!(seqs, (1..=8).collect::<Vec<_>>());
    }

    #[test]
    fn a_print_is_ordered_once() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = with_one(&dir);
        j.starting("a", Some(7), Plan::default()).unwrap();
        let mut j = Journal::open(dir.path().join("jobs.json"));
        assert!(j.find("a").unwrap().starting);
        assert!(matches!(
            j.starting("a", Some(7), Plan::default()),
            Err(JournalError::NotWaiting)
        ));
        j.not_started("a").unwrap();
        j.starting("a", Some(7), Plan::default()).unwrap();
        j.seen("a", 8).unwrap();
        assert!(matches!(
            j.starting("a", Some(7), Plan::default()),
            Err(JournalError::NotWaiting)
        ));
        let job = j.find("a").unwrap();
        assert_eq!(
            (job.state, job.starting, job.printer_job),
            (JobState::Printing, false, Some(8))
        );
    }

    #[test]
    fn cancelling_stops_what_did_not_begin() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = with_one(&dir);
        assert!(j.cancel("a").unwrap());
        assert!(!j.cancel("a").unwrap());
        assert_eq!(j.find("a").unwrap().reason, Some(Reason::Cancelled));
        assert!(j.starting("a", None, Plan::default()).is_err());

        j.accept("org", order("b")).unwrap();
        j.starting("b", None, Plan::default()).unwrap();
        assert!(!j.cancel("b").unwrap());
        j.advance("b", Change::to(JobState::Unsure)).unwrap();
        // A person already answered in the ERP.
        j.not_started("b").unwrap();
        assert!(j.find("b").unwrap().starting);
        assert!(j.cancel("b").unwrap());
    }

    #[test]
    fn an_update_waits_until_it_is_confirmed() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = with_one(&dir);
        j.advance("a", Change::refused(Reason::Person)).unwrap();
        let sent = j.outbox("org");
        assert_eq!(sent.len(), 2);
        assert!(j.outbox("another").is_empty());
        j.confirmed(&sent[0].0).unwrap();
        let j = Journal::open(dir.path().join("jobs.json"));
        assert_eq!(j.outbox("org"), sent[1..]);
        assert_eq!(j.held("org").len(), 1);
    }

    #[test]
    fn without_a_disk_nothing_is_promised() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("file");
        std::fs::write(&file, "").unwrap();
        // Its folder is a file, so it cannot be written.
        let mut j = Journal::open(file.join("jobs.json"));
        assert!(j.accept("org", order("a")).is_err());
        assert!(j.jobs().is_empty());
    }

    #[test]
    fn a_damaged_file_is_set_aside() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("jobs.json");
        std::fs::write(&path, "[{").unwrap();
        assert!(Journal::open(path.clone()).jobs().is_empty());
        assert!(path.with_extension("damaged").exists());
    }

    #[test]
    fn old_jobs_leave_only_when_the_erp_knows_their_end() {
        let dir = tempfile::tempdir().unwrap();
        let mut j = with_one(&dir);
        j.advance("a", Change::refused(Reason::Person)).unwrap();
        j.accept("org", order("open")).unwrap();
        for n in 0..KEEP {
            let id = format!("n{n}");
            j.jobs.push(Job {
                state: JobState::Done,
                outbox: Vec::new(),
                ..j.jobs[0].clone()
            });
            j.jobs.last_mut().unwrap().dispatch.job_id = id;
        }
        j.accept("org", order("last")).unwrap();
        assert_eq!(j.jobs().len(), KEEP);
        for id in ["a", "open", "last"] {
            assert!(j.find(id).is_some(), "{id}");
        }
    }
}
