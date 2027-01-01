//! Tauri commands for the ERP that sends print jobs to this computer.
//!
//! The connection and the journal of jobs live here and go on while the window
//! is busy. The window does what it already knows: slices, checks the bed and
//! talks to the printers, writing every step down here first.

use crate::account_commands::AccountState;
use crate::commands::{AppState, lock as lock_workspace};
use crate::workspace::{AppError, ProjectObject, Workspace};
use brixell_erp_bridge::protocol::{Dispatch, Driver, JobState, Printer, Reason};
use brixell_erp_bridge::{
    Address, AddressError, Change, Company, Device, Event, Journal, JournalError, LinkError, Plan,
    Quote, Server, Shared, Status, TokenSource, run,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Manager, State};

const STATUS_EVENT: &str = "erp-status";
const JOBS_EVENT: &str = "erp-jobs";
const COMMAND_EVENT: &str = "erp-command";

/// A printer the person lets the ERP see and use.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedPrinter {
    /// Its number in this app.
    id: i64,
    /// Its name for the ERP, the same on every computer that reaches it.
    key: String,
    name: String,
    model: String,
    driver: Driver,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Settings {
    on: bool,
    address: Option<String>,
    company: Option<Company>,
    /// Made up here, once: it says nothing about the computer.
    device_id: String,
    printers: Vec<SharedPrinter>,
}

pub struct ErpState {
    file: PathBuf,
    /// Projects that came from the ERP, until their print is over.
    projects: PathBuf,
    settings: Mutex<Settings>,
    shared: Arc<Shared>,
    status: Mutex<Status>,
    link: Mutex<Option<JoinHandle<()>>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn link_err(e: LinkError) -> AppError {
    AppError::new(e.code(), e)
}

fn journal_err(e: JournalError) -> AppError {
    let code = match e {
        JournalError::Unknown => "erpUnknownJob",
        JournalError::NotWaiting => "erpNotWaiting",
        JournalError::Disk(_) => "erpDisk",
    };
    AppError::new(code, e)
}

fn address(typed: &str) -> Result<Address, AppError> {
    Address::parse(typed).map_err(|e| {
        let code = match e {
            AddressError::Invalid => "erpAddress",
            AddressError::NotSecure => "erpNotSecure",
        };
        AppError::new(code, e)
    })
}

/// The name people gave this computer, as the ERP shows it.
fn computer_name() -> String {
    #[cfg(target_os = "windows")]
    let name = std::env::var("COMPUTERNAME").ok();
    #[cfg(not(target_os = "windows"))]
    let name = {
        let (tool, args): (&str, &[&str]) = if cfg!(target_os = "macos") {
            ("/usr/sbin/scutil", &["--get", "ComputerName"])
        } else {
            ("hostname", &[])
        };
        std::process::Command::new(tool)
            .args(args)
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
    };
    let name: String = name.unwrap_or_default().trim().chars().take(120).collect();
    if name.is_empty() {
        brixell_core::product::NAME.to_owned()
    } else {
        name
    }
}

/// The person's sign-in, renewed when needed.
fn sign_in(app: &AppHandle) -> TokenSource {
    let app = app.clone();
    Arc::new(move || {
        let app = app.clone();
        Box::pin(async move {
            // To try it against an ERP with sign-ins of its own. Not in what
            // people install.
            #[cfg(debug_assertions)]
            if let Ok(token) = std::env::var("BRIXELL_ERP_TOKEN") {
                return Ok(token);
            }
            let failed = |e: AppError| match e.code {
                "accountSignedOut" | "accountNotConfigured" => LinkError::SignedOut,
                _ => LinkError::Network(e.detail),
            };
            let client = AccountState::client().map_err(failed)?;
            let session = app.state::<AccountState>().signed_in(&client).await;
            Ok(session.map_err(failed)?.access().to_owned())
        })
    })
}

impl ErpState {
    fn open(data: &Path, projects: PathBuf) -> (Self, tokio::sync::mpsc::UnboundedReceiver<Event>) {
        let file = data.join("erp.json");
        let mut settings: Settings = std::fs::read(&file)
            .ok()
            .and_then(|raw| serde_json::from_slice(&raw).ok())
            .unwrap_or_default();
        if settings.device_id.is_empty() {
            settings.device_id = uuid::Uuid::new_v4().to_string();
        }
        let (shared, heard) = Shared::new(Journal::open(data.join("erp-jobs.json")));
        let state = Self {
            file,
            projects,
            settings: Mutex::new(settings),
            shared,
            status: Mutex::new(Status::Off),
            link: Mutex::default(),
        };
        state.tidy();
        (state, heard)
    }

    /// Changes the settings, on disk first.
    fn change(&self, f: impl FnOnce(&mut Settings)) -> Result<(), AppError> {
        let failed = |e: std::io::Error| AppError::new("erpDisk", e);
        let mut now = lock(&self.settings);
        let mut next = now.clone();
        f(&mut next);
        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir).map_err(failed)?;
        }
        let raw = serde_json::to_vec_pretty(&next).map_err(|e| AppError::new("erpDisk", e))?;
        let part = self.file.with_extension("part");
        std::fs::write(&part, raw).map_err(failed)?;
        std::fs::rename(&part, &self.file).map_err(failed)?;
        *now = next;
        Ok(())
    }

    /// The name is the content's sum, already checked to be only digits.
    fn project_file(&self, job: &Dispatch) -> PathBuf {
        self.projects.join(format!("{}.3mf", job.project.sha256))
    }

    /// Erases the projects nobody is waiting for.
    fn tidy(&self) {
        let wanted: Vec<_> = self.shared.read(|j| {
            j.jobs()
                .iter()
                .filter(|j| !j.state.is_over())
                .map(|j| self.project_file(&j.dispatch))
                .collect()
        });
        for file in std::fs::read_dir(&self.projects).into_iter().flatten() {
            let Ok(path) = file.map(|f| f.path()) else {
                continue;
            };
            // One still arriving ends in `.part`.
            if path.extension().is_some_and(|e| e == "3mf") && !wanted.contains(&path) {
                let _ = std::fs::remove_file(path);
            }
        }
    }
}

/// Opens the journal and connects, if the person had it on.
pub fn start(app: &AppHandle) {
    let temp = || std::env::temp_dir().join("brixell-data");
    let data = app.path().app_data_dir().unwrap_or_else(|_| temp());
    let cache = app.path().app_cache_dir().unwrap_or_else(|_| temp());
    let (state, mut heard) = ErpState::open(&data, cache.join("erp"));
    app.manage(state);
    let listener = app.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(event) = heard.recv().await {
            let _ = match event {
                Event::Status(s) => {
                    // A last word of a connection that was just turned off.
                    let state = listener.state::<ErpState>();
                    if !lock(&state.settings).on {
                        continue;
                    }
                    *lock(&state.status) = s.clone();
                    listener.emit(STATUS_EVENT, s)
                }
                Event::Jobs => listener.emit(JOBS_EVENT, ()),
                Event::Command(c) => listener.emit(COMMAND_EVENT, c),
            };
        }
    });
    reconnect(app);
}

/// Starts the connection over with what is set now, or ends it.
pub fn reconnect(app: &AppHandle) {
    let state = app.state::<ErpState>();
    if let Some(old) = lock(&state.link).take() {
        old.abort();
    }
    let settings = lock(&state.settings).clone();
    let server = settings
        .address
        .as_deref()
        .and_then(|a| Address::parse(a).ok())
        .and_then(|a| Server::new(a, sign_in(app)).ok());
    let (Some(server), Some(company), true) = (server, settings.company, settings.on) else {
        *lock(&state.status) = Status::Off;
        let _ = app.emit(STATUS_EVENT, Status::Off);
        return;
    };
    let device = Device {
        id: settings.device_id,
        name: computer_name(),
    };
    let link = tauri::async_runtime::spawn(run(Arc::clone(&state.shared), server, company, device));
    *lock(&state.link) = Some(link);
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErpView {
    on: bool,
    address: Option<String>,
    company: Option<Company>,
    printers: Vec<SharedPrinter>,
    status: Status,
}

#[tauri::command]
pub fn erp_status(state: State<'_, ErpState>) -> ErpView {
    let s = lock(&state.settings).clone();
    ErpView {
        on: s.on,
        address: s.address,
        company: s.company,
        printers: s.printers,
        status: lock(&state.status).clone(),
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    /// The address as it will be used.
    address: String,
    /// Others in the same network could read what goes there.
    open: bool,
    companies: Vec<Company>,
}

/// Looks for an ERP at an address and lists the companies of this account.
#[tauri::command]
pub async fn erp_companies(app: AppHandle, typed: String) -> Result<Found, AppError> {
    let at = address(&typed)?;
    let server = Server::new(at.clone(), sign_in(&app)).map_err(link_err)?;
    Ok(Found {
        address: at.to_string(),
        open: at.is_open(),
        companies: server.companies().await.map_err(link_err)?,
    })
}

#[tauri::command(async)]
pub fn erp_connect(
    app: AppHandle,
    state: State<'_, ErpState>,
    typed: String,
    company: Company,
) -> Result<(), AppError> {
    let at = address(&typed)?.to_string();
    state.change(|s| {
        s.address = Some(at);
        s.company = Some(company);
        s.on = true;
    })?;
    reconnect(&app);
    Ok(())
}

/// Jobs that arrived stay here; nothing new comes.
#[tauri::command(async)]
pub fn erp_disconnect(app: AppHandle, state: State<'_, ErpState>) -> Result<(), AppError> {
    state.change(|s| s.on = false)?;
    reconnect(&app);
    Ok(())
}

#[tauri::command(async)]
pub fn erp_set_printers(
    state: State<'_, ErpState>,
    printers: Vec<SharedPrinter>,
) -> Result<(), AppError> {
    state.change(|s| s.printers = printers)
}

/// How each printer is right now. Only the ones the person shared go on.
#[tauri::command]
pub fn erp_report(state: State<'_, ErpState>, printers: Vec<Printer>) {
    let allowed = lock(&state.settings).printers.clone();
    let known = |p: &Printer| allowed.iter().any(|a| a.key == p.printer_id);
    state
        .shared
        .report(printers.into_iter().filter(known).collect());
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobView {
    dispatch: Dispatch,
    state: JobState,
    received_at: u64,
    changed_at: u64,
    reason: Option<Reason>,
    note: Option<String>,
    starting: bool,
    job_before: Option<i64>,
    printer_job: Option<i64>,
    plan: Option<Plan>,
}

/// The jobs of the company that is connected, oldest first.
#[tauri::command]
pub fn erp_jobs(state: State<'_, ErpState>) -> Vec<JobView> {
    let company = lock(&state.settings).company.clone();
    let org = company.map(|c| c.id).unwrap_or_default();
    state.shared.read(|j| {
        j.jobs()
            .iter()
            .filter(|j| j.org == org)
            .cloned()
            .map(|j| JobView {
                dispatch: j.dispatch,
                state: j.state,
                received_at: j.received_at,
                changed_at: j.changed_at,
                reason: j.reason,
                note: j.note,
                starting: j.starting,
                job_before: j.job_before,
                printer_job: j.printer_job,
                plan: j.plan,
            })
            .collect()
    })
}

/// Moves a job on; false when it was already there, or over.
#[tauri::command(async)]
pub fn erp_advance(
    state: State<'_, ErpState>,
    id: String,
    change: Change,
) -> Result<bool, AppError> {
    let over = change.state.is_over();
    let moved = state
        .shared
        .write(|j| j.advance(&id, change))
        .map_err(journal_err)?;
    if over {
        state.tidy();
    }
    Ok(moved)
}

/// Right before the print is ordered. If this fails, the order must not go.
#[tauri::command(async)]
pub fn erp_starting(
    state: State<'_, ErpState>,
    id: String,
    job_before: Option<i64>,
    plan: Plan,
) -> Result<(), AppError> {
    state
        .shared
        .write(|j| j.starting(&id, job_before, plan))
        .map_err(journal_err)
}

/// The printer refused the order, for certain.
#[tauri::command(async)]
pub fn erp_not_started(state: State<'_, ErpState>, id: String) -> Result<(), AppError> {
    state
        .shared
        .write(|j| j.not_started(&id))
        .map_err(journal_err)
}

/// The print showed up on the printer, as its job number `printer_job`.
#[tauri::command(async)]
pub fn erp_seen(state: State<'_, ErpState>, id: String, printer_job: i64) -> Result<(), AppError> {
    state
        .shared
        .write(|j| j.seen(&id, printer_job))
        .map_err(journal_err)
}

/// Brings the project of a job and says where it is.
#[tauri::command]
pub async fn erp_download(
    app: AppHandle,
    state: State<'_, ErpState>,
    id: String,
) -> Result<String, AppError> {
    let job = state
        .shared
        .read(|j| j.find(&id).cloned())
        .ok_or_else(|| journal_err(JournalError::Unknown))?;
    let to = state.project_file(&job.dispatch);
    let whole = tokio::fs::metadata(&to)
        .await
        .is_ok_and(|m| m.len() == job.dispatch.project.size_bytes);
    if !whole {
        let (at, company) = {
            let s = lock(&state.settings);
            (s.address.clone().unwrap_or_default(), s.company.clone())
        };
        // Another company's sign-in does not open this file.
        if company.is_none_or(|c| c.id != job.org) {
            return Err(journal_err(JournalError::Unknown));
        }
        Server::new(address(&at)?, sign_in(&app))
            .map_err(link_err)?
            .download(&job.org, &job.dispatch.project, &to)
            .await
            .map_err(link_err)?;
    }
    Ok(to.to_string_lossy().into_owned())
}

/// The plate to print one piece of the quote, as `save_project` takes it.
#[derive(Debug, Deserialize)]
pub struct QuoteProject {
    name: String,
    objects: Vec<ProjectObject>,
    app: serde_json::Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuoteOrder {
    number: String,
    /// Why the project stayed here; the order is made all the same.
    project_error: Option<AppError>,
}

/// Makes an order in the ERP. The same `id` never makes two.
#[tauri::command]
pub async fn erp_order_quote(
    app: AppHandle,
    state: State<'_, ErpState>,
    plates: State<'_, AppState>,
    id: uuid::Uuid,
    quote: Quote,
    project: Option<QuoteProject>,
) -> Result<QuoteOrder, AppError> {
    let settings = lock(&state.settings).clone();
    let (Some(at), Some(company), true) = (settings.address, settings.company, settings.on) else {
        return Err(AppError::new("erpNotFound", "no ERP connected"));
    };
    let server = Server::new(address(&at)?, sign_in(&app)).map_err(link_err)?;
    // Written first: it is the plate as it was quoted.
    let file = match project {
        Some(p) => {
            let ws = Arc::clone(&plates.workspace);
            let name = p.name.clone();
            let saved = tauri::async_runtime::spawn_blocking(move || {
                let parts = lock_workspace(&ws).placed(&p.objects)?;
                let dir = tempfile::tempdir().map_err(|e| AppError::new("erpDisk", e))?;
                Workspace::save_project(&dir.path().join("quote.3mf"), &parts, p.app)?;
                Ok::<_, AppError>(dir)
            })
            .await
            .map_err(|e| AppError::new("saveFailed", e))?;
            Some((name, saved))
        }
        None => None,
    };
    let made = server
        .order(&company.id, id, &quote)
        .await
        .map_err(link_err)?;
    let project_error = match file {
        Some((name, Ok(dir))) => server
            .send_project(&company.id, id, &name, &dir.path().join("quote.3mf"))
            .await
            .map_err(link_err)
            .err(),
        Some((_, Err(e))) => Some(e),
        None => None,
    };
    Ok(QuoteOrder {
        number: made.number,
        project_error,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dispatch() -> Dispatch {
        let raw =
            include_str!("../../../../crates/erp-bridge/contract/examples/valid/dispatch.json");
        let raw: serde_json::Value = serde_json::from_str(raw).unwrap();
        serde_json::from_value(raw["payload"].clone()).unwrap()
    }

    #[test]
    fn settings_come_back_and_keep_the_computer_id() {
        let dir = tempfile::tempdir().unwrap();
        let (s, _) = ErpState::open(dir.path(), dir.path().join("erp"));
        let company = Company {
            id: "1".into(),
            name: "Shop".into(),
        };
        s.change(|s| {
            s.on = true;
            s.company = Some(company.clone());
        })
        .unwrap();
        let id = lock(&s.settings).device_id.clone();
        let (again, _) = ErpState::open(dir.path(), dir.path().join("erp"));
        let now = lock(&again.settings).clone();
        assert_eq!(
            (now.on, now.company, now.device_id),
            (true, Some(company), id)
        );
    }

    #[test]
    fn a_project_is_erased_when_its_print_is_over() {
        let dir = tempfile::tempdir().unwrap();
        let (s, _) = ErpState::open(dir.path(), dir.path().join("erp"));
        let job = dispatch();
        let id = job.job_id.clone();
        let file = s.project_file(&job);
        std::fs::create_dir_all(&s.projects).unwrap();
        std::fs::write(&file, "x").unwrap();
        s.shared.write(|j| j.accept("1", job)).unwrap();
        s.tidy();
        assert!(file.exists());
        s.shared
            .write(|j| j.advance(&id, Change::refused(Reason::Person)))
            .unwrap();
        s.tidy();
        assert!(!file.exists());
    }

    #[test]
    fn this_computer_has_a_name() {
        let name = computer_name();
        assert!(!name.is_empty() && name.chars().count() <= 120);
    }
}
