//! Tauri commands for the community tab: find, install and share setups.

use crate::account_commands::{AccountState, map_err};
use crate::commands::AppState;
use crate::workspace::{AppError, InstalledSetup, SharedView, Workspace};
use brixell_account::{AccountError, Creator, Gallery};
use brixell_core::community::{self, Card, Changes, SharedSetup};
use brixell_core::settings::Overrides;
use brixell_core::tuning::Tuning;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::MutexGuard;
use tauri::State;
use uuid::Uuid;

fn workspace<'a>(state: &'a State<'_, AppState>) -> MutexGuard<'a, Workspace> {
    state
        .workspace
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shared {
    id: Uuid,
    author: String,
    likes: i64,
    liked: bool,
    mine: bool,
    hidden: bool,
    reports: i64,
    created_at: String,
    prints: i64,
    people: i64,
    approval: Option<i64>,
    installed: bool,
    #[serde(flatten)]
    view: SharedView,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryPage {
    items: Vec<Shared>,
    /// Where the next page starts, when there may be one.
    next: Option<u32>,
    /// Left out: made for a newer app or for a printer this one doesn't have.
    skipped: usize,
}

#[tauri::command]
pub async fn community_gallery(
    app: State<'_, AppState>,
    account: State<'_, AccountState>,
    mut gallery: Gallery,
) -> Result<GalleryPage, AppError> {
    if let Some(p) = &mut gallery.printer {
        *p = workspace(&app).bundled_printer(p)?;
    }
    let client = AccountState::client()?;
    // Browsing works signed out, so a session that can't be renewed is no reason to stop.
    let session = account.session(&client).await.unwrap_or(None);
    let rows = client
        .gallery(session.as_ref(), &gallery)
        .await
        .map_err(map_err)?;
    let found = rows.len();
    let w = workspace(&app);
    let installed = w.installed_setups();
    let items: Vec<Shared> = rows
        .into_iter()
        .filter_map(|r| {
            // The server is not trusted with what goes to the printer.
            let view = w.read_shared(r.setup.to_string().as_bytes()).ok()?;
            Some(Shared {
                installed: installed.contains(&r.id.to_string()),
                id: r.id,
                author: r.author,
                likes: r.likes,
                liked: r.liked,
                mine: r.mine,
                hidden: r.hidden,
                reports: r.reports,
                created_at: r.created_at,
                prints: r.prints,
                people: r.people,
                approval: r.approval,
                view,
            })
        })
        .collect();
    Ok(GalleryPage {
        skipped: found - items.len(),
        next: (found == Gallery::PAGE as usize).then_some(gallery.offset + Gallery::PAGE),
        items,
    })
}

/// The settings on screen that a person wants to share.
#[derive(Debug, Deserialize)]
pub struct Source {
    machine: String,
    process: String,
    overrides: Overrides,
    filament: Option<String>,
    /// What this print alone changed in that filament.
    #[serde(default)]
    tuning: Tuning,
}

impl Source {
    fn changes(&self, w: &Workspace) -> Result<Changes, AppError> {
        w.setup_changes(
            &self.machine,
            &self.process,
            &self.overrides,
            self.filament.as_deref(),
            &self.tuning,
        )
    }
}

#[tauri::command(async)]
pub fn community_changes(app: State<'_, AppState>, source: Source) -> Result<Changes, AppError> {
    source.changes(&workspace(&app))
}

/// One of our examples, ready for a printer.
#[derive(Debug, Serialize)]
pub struct ExampleSetup {
    id: String,
    #[serde(flatten)]
    view: SharedView,
}

/// Setups of ours that show how to make one. They ship with the app, so they
/// are there without internet too.
#[tauri::command(async)]
pub fn community_examples(
    app: State<'_, AppState>,
    machine: String,
) -> Result<Vec<ExampleSetup>, AppError> {
    let found = workspace(&app).shared_examples(&machine)?;
    Ok(found
        .into_iter()
        .map(|(id, view)| ExampleSetup { id, view })
        .collect())
}

/// Where the settings of a print came from.
#[derive(Debug, Serialize)]
pub struct Origin {
    changes: Changes,
    /// The shared setup the preset was installed from.
    shared: Option<String>,
    /// Printed as it was shared, with nothing changed on top.
    exact: bool,
}

/// Taken when a print starts, because the preset may change before it ends.
#[tauri::command(async)]
pub fn community_origin(app: State<'_, AppState>, source: Source) -> Result<Origin, AppError> {
    let w = workspace(&app);
    Ok(Origin {
        changes: source.changes(&w)?,
        shared: w.shared_from(&source.process),
        exact: source.overrides.is_empty(),
    })
}

/// Shares the settings under the account's public name. One already shared
/// with the same name is updated only with `replace`; without it the answer
/// is `communityReplace`, for the person to decide.
#[tauri::command]
pub async fn community_publish(
    app: State<'_, AppState>,
    account: State<'_, AccountState>,
    changes: Changes,
    name: String,
    description: String,
    replace: bool,
) -> Result<Uuid, AppError> {
    let client = AccountState::client()?;
    let session = account.signed_in(&client).await?;
    let me = client.me(&session).await.map_err(map_err)?;
    let author = me
        .username
        .ok_or_else(|| AppError::new("communityAuthor", "no public name yet"))?;
    let setup = {
        let w = workspace(&app);
        let card = Card {
            name,
            author,
            description,
        };
        w.share_setup(&card, changes)?
    };
    match client.publish(&session, None, &setup).await {
        Err(AccountError::Taken) if replace => {}
        Err(AccountError::Taken) => return Err(AppError::new("communityReplace", &setup.name)),
        done => return done.map_err(map_err),
    }
    let mine = client
        .gallery(
            Some(&session),
            &Gallery {
                query: setup.name.clone(),
                mine: true,
                ..Default::default()
            },
        )
        .await
        .map_err(map_err)?;
    let wanted = setup.name.to_lowercase();
    let old = mine
        .iter()
        .find(|m| {
            let name = m.setup.get("name").and_then(serde_json::Value::as_str);
            name.is_some_and(|n| n.to_lowercase() == wanted)
        })
        .ok_or_else(|| map_err(AccountError::Taken))?;
    client
        .publish(&session, Some(old.id), &setup)
        .await
        .map_err(map_err)
}

/// Someone's public page; `None` when nobody has that name.
#[tauri::command]
pub async fn community_creator(name: String) -> Result<Option<Creator>, AppError> {
    if !community::is_username(&name) {
        return Ok(None);
    }
    AccountState::client()?
        .creator(&name)
        .await
        .map_err(map_err)
}

/// Counts a print for who shared the setup. The interface calls it only after
/// the person agreed; what leaves is the setup, this print's random id and
/// whether it came out well.
#[tauri::command]
pub async fn community_count_print(
    account: State<'_, AccountState>,
    setting: Uuid,
    print: Uuid,
    good: bool,
) -> Result<bool, AppError> {
    let client = AccountState::client()?;
    let s = account.signed_in(&client).await?;
    client
        .count_print(&s, setting, print, good)
        .await
        .map_err(map_err)
}

/// Same agreement, for a plugin of the community list.
#[tauri::command]
pub async fn community_use_plugin(
    account: State<'_, AccountState>,
    plugin: String,
    on: bool,
) -> Result<(), AppError> {
    let client = AccountState::client()?;
    let s = account.signed_in(&client).await?;
    client.use_plugin(&s, &plugin, on).await.map_err(map_err)
}

#[tauri::command]
pub async fn community_plugin_people(
    plugins: Vec<String>,
) -> Result<BTreeMap<String, i64>, AppError> {
    AccountState::client()?
        .plugin_people(&plugins)
        .await
        .map_err(map_err)
}

/// The person took the agreement back: what was counted is erased too.
#[tauri::command]
pub async fn community_forget_uses(account: State<'_, AccountState>) -> Result<(), AppError> {
    let client = AccountState::client()?;
    let s = account.signed_in(&client).await?;
    client.forget_uses(&s).await.map_err(map_err)
}

#[tauri::command]
pub async fn community_unpublish(
    account: State<'_, AccountState>,
    id: Uuid,
) -> Result<(), AppError> {
    let client = AccountState::client()?;
    let s = account.signed_in(&client).await?;
    client.unpublish(&s, id).await.map_err(map_err)
}

#[tauri::command]
pub async fn community_like(
    account: State<'_, AccountState>,
    id: Uuid,
    on: bool,
) -> Result<(), AppError> {
    let client = AccountState::client()?;
    let s = account.signed_in(&client).await?;
    client.like(&s, id, on).await.map_err(map_err)
}

#[tauri::command]
pub async fn community_report(
    account: State<'_, AccountState>,
    id: Uuid,
    reason: String,
) -> Result<(), AppError> {
    let client = AccountState::client()?;
    let s = account.signed_in(&client).await?;
    client.report(&s, id, reason.trim()).await.map_err(map_err)
}

/// Staff only: the server checks the role again.
#[tauri::command]
pub async fn community_moderate(
    account: State<'_, AccountState>,
    id: Uuid,
    hide: bool,
) -> Result<(), AppError> {
    let client = AccountState::client()?;
    let s = account.signed_in(&client).await?;
    client.moderate(&s, id, hide).await.map_err(map_err)
}

#[tauri::command(async)]
pub fn community_install(
    app: State<'_, AppState>,
    id: Option<Uuid>,
    setup: SharedSetup,
) -> Result<InstalledSetup, AppError> {
    let id = id.map(|id| id.to_string());
    workspace(&app).install_shared(id.as_deref(), &setup)
}

#[tauri::command(async)]
pub fn community_read_file(app: State<'_, AppState>, path: String) -> Result<SharedView, AppError> {
    let read = |e: std::io::Error| AppError::new("readFailed", e);
    // Refused by size before it is read into memory.
    if std::fs::metadata(&path).map_err(read)?.len() > community::MAX_FILE_BYTES as u64 {
        return Err(AppError::new("communityUnreadable", "file too big"));
    }
    let bytes = std::fs::read(&path).map_err(read)?;
    workspace(&app).read_shared(&bytes)
}

/// Saves a shared setup as a file, to send to someone or keep.
#[tauri::command(async)]
pub fn community_save_file(path: String, setup: SharedSetup) -> Result<(), AppError> {
    std::fs::write(&path, community::to_text(&setup)).map_err(|e| AppError::new("writeFailed", e))
}
