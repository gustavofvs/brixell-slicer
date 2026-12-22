//! Tauri commands for the Brixell account.
//!
//! Sign-in happens in the person's own browser. Only the refresh token is
//! kept, in the system keychain; tokens never reach the interface.

use crate::workspace::AppError;
use brixell_account::{AccountError, Client, Login, Me, Role, Server, Session};
use serde::Serialize;
use std::sync::Mutex as SyncMutex;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::{Mutex, oneshot};

const KEYRING_USER: &str = "brixell-account";

pub fn map_err(e: AccountError) -> AppError {
    AppError::new(e.code(), e)
}

#[derive(Default)]
enum Saved {
    /// The keychain was not read yet.
    #[default]
    Unknown,
    SignedOut,
    /// Signed in before; the server has not given an access token yet.
    Stored(String),
    Live(Session),
}

#[derive(Default)]
pub struct AccountState {
    /// Held while renewing: a refresh token works once, so two requests at the
    /// same time must not both use it.
    session: Mutex<Saved>,
    cancel: SyncMutex<Option<oneshot::Sender<()>>>,
}

fn entry() -> Result<keyring::Entry, AppError> {
    keyring::Entry::new(brixell_core::product::IDENTIFIER, KEYRING_USER)
        .map_err(|e| AppError::new("accountKeychain", e))
}

/// Keychain calls may wait for the person (macOS can ask for a password), so
/// they leave the async threads alone.
async fn keychain<T: Send + 'static>(
    f: impl FnOnce(keyring::Entry) -> Result<T, keyring::Error> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        f(entry()?).map_err(|e| AppError::new("accountKeychain", e))
    })
    .await
    .map_err(|e| AppError::new("accountKeychain", e))?
}

async fn remember(refresh: &str) -> Result<(), AppError> {
    let refresh = refresh.to_owned();
    keychain(move |e| e.set_password(&refresh)).await
}

async fn forget() -> Result<(), AppError> {
    keychain(|e| match e.delete_credential() {
        Err(keyring::Error::NoEntry) => Ok(()),
        other => other,
    })
    .await
}

impl AccountState {
    pub fn client() -> Result<Client, AppError> {
        let server = Server::current().ok_or_else(|| map_err(AccountError::NotConfigured))?;
        Client::new(server).map_err(map_err)
    }

    /// A session good for a request, renewed if needed; `None` when signed out.
    pub async fn session(&self, client: &Client) -> Result<Option<Session>, AppError> {
        let mut saved = self.session.lock().await;
        if matches!(*saved, Saved::Unknown) {
            let stored = keychain(|e| match e.get_password() {
                Ok(t) => Ok(Some(t)),
                Err(keyring::Error::NoEntry) => Ok(None),
                Err(e) => Err(e),
            })
            .await?;
            *saved = stored
                .filter(|t| !t.is_empty())
                .map_or(Saved::SignedOut, Saved::Stored);
        }
        let refresh = match &*saved {
            Saved::Unknown | Saved::SignedOut => return Ok(None),
            Saved::Live(s) if s.is_fresh() => return Ok(Some(s.clone())),
            Saved::Live(s) => s.refresh.clone(),
            Saved::Stored(t) => t.clone(),
        };
        match client.renew(&refresh).await {
            Ok(s) => {
                *saved = Saved::Live(s.clone());
                remember(&s.refresh).await?;
                Ok(Some(s))
            }
            Err(AccountError::SignedOut) => {
                *saved = Saved::SignedOut;
                forget().await?;
                Ok(None)
            }
            // Offline: still signed in, just not now.
            Err(e) => Err(map_err(e)),
        }
    }

    pub async fn signed_in(&self, client: &Client) -> Result<Session, AppError> {
        self.session(client)
            .await?
            .ok_or_else(|| map_err(AccountError::SignedOut))
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountStatus {
    /// False in builds without an account server.
    pub available: bool,
    pub signed_in: bool,
    pub username: Option<String>,
    pub role: Role,
}

impl AccountStatus {
    fn out(available: bool) -> Self {
        Self {
            available,
            signed_in: false,
            username: None,
            role: Role::User,
        }
    }

    fn of(me: Me) -> Self {
        Self {
            available: true,
            signed_in: true,
            username: me.username,
            role: me.role,
        }
    }
}

#[tauri::command]
pub async fn account_status(state: State<'_, AccountState>) -> Result<AccountStatus, AppError> {
    if Server::current().is_none() {
        return Ok(AccountStatus::out(false));
    }
    let client = AccountState::client()?;
    match state.session(&client).await? {
        Some(s) => Ok(AccountStatus::of(client.me(&s).await.map_err(map_err)?)),
        None => Ok(AccountStatus::out(true)),
    }
}

fn swap_cancel(state: &AccountState, new: Option<oneshot::Sender<()>>) {
    let old = std::mem::replace(
        &mut *state
            .cancel
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner),
        new,
    );
    if let Some(old) = old {
        let _ = old.send(());
    }
}

/// Opens the browser and waits until the person is in. `done` is the text the
/// browser shows at the end.
#[tauri::command]
pub async fn account_sign_in(
    app: AppHandle,
    state: State<'_, AccountState>,
    done: String,
) -> Result<AccountStatus, AppError> {
    let client = AccountState::client()?;
    let login = Login::start(client.server()).await.map_err(map_err)?;
    let (cancel, cancelled) = oneshot::channel();
    // A second try takes the place of one left open in the browser.
    swap_cancel(&state, Some(cancel));
    app.opener()
        .open_url(&login.page, None::<&str>)
        .map_err(|e| AppError::new("accountLogin", e))?;
    let code = tokio::select! {
        code = login.code(&done) => code.map_err(map_err)?,
        _ = cancelled => return Err(map_err(AccountError::LoginCancelled)),
    };
    let session = client.sign_in(&code, &login.pkce).await.map_err(map_err)?;
    remember(&session.refresh).await?;
    *state.session.lock().await = Saved::Live(session.clone());
    Ok(AccountStatus::of(
        client.me(&session).await.map_err(map_err)?,
    ))
}

#[tauri::command]
pub fn account_cancel_sign_in(state: State<'_, AccountState>) {
    swap_cancel(&state, None);
}

#[tauri::command]
pub async fn account_sign_out(state: State<'_, AccountState>) -> Result<(), AppError> {
    // Told to the server too, so the token is dead even if someone copied it.
    // Without a connection this computer still forgets it.
    if let Ok(client) = AccountState::client()
        && let Ok(Some(s)) = state.session(&client).await
    {
        let _ = client.sign_out(&s).await;
    }
    *state.session.lock().await = Saved::SignedOut;
    forget().await
}

#[tauri::command]
pub async fn account_set_username(
    state: State<'_, AccountState>,
    name: String,
) -> Result<AccountStatus, AppError> {
    if !brixell_core::community::is_username(&name) {
        return Err(AppError::new("communityAuthor", name));
    }
    let client = AccountState::client()?;
    let s = state.signed_in(&client).await?;
    client.set_username(&s, &name).await.map_err(map_err)?;
    Ok(AccountStatus::of(client.me(&s).await.map_err(map_err)?))
}

/// Erases the account and everything it shared, for good.
#[tauri::command]
pub async fn account_delete(state: State<'_, AccountState>) -> Result<(), AppError> {
    let client = AccountState::client()?;
    let s = state.signed_in(&client).await?;
    client.delete_account(&s).await.map_err(map_err)?;
    *state.session.lock().await = Saved::SignedOut;
    forget().await
}
