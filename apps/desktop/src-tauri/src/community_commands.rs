//! Tauri commands for the community tab: find, install and share setups.

use crate::account_commands::{AccountState, map_err};
use crate::commands::AppState;
use crate::workspace::{AppError, InstalledSetup, SharedView, Workspace};
use brixell_account::{AccountError, Gallery};
use brixell_core::community::{self, Card, Changes, SharedSetup};
use brixell_core::settings::Overrides;
use serde::{Deserialize, Serialize};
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
}

impl Source {
    fn changes(&self, w: &Workspace) -> Result<Changes, AppError> {
        w.setup_changes(
            &self.machine,
            &self.process,
            &self.overrides,
            self.filament.as_deref(),
        )
    }
}

#[tauri::command(async)]
pub fn community_changes(app: State<'_, AppState>, source: Source) -> Result<Changes, AppError> {
    source.changes(&workspace(&app))
}

/// Shares the settings under the account's public name. One already shared
/// with the same name is updated.
#[tauri::command]
pub async fn community_publish(
    app: State<'_, AppState>,
    account: State<'_, AccountState>,
    source: Source,
    name: String,
    description: String,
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
        w.share_setup(&card, source.changes(&w)?)?
    };
    match client.publish(&session, None, &setup).await {
        Err(AccountError::Taken) => {}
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
