//! Requests to the account server.

use crate::{AccountError, Pkce, Server};
use brixell_core::community::SharedSetup;
use reqwest::{Method, StatusCode};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

/// Someone signed in. The access token lasts about an hour; the refresh token
/// (the only part worth keeping) gets a new pair and is replaced each time.
#[derive(Clone)]
pub struct Session {
    access: String,
    pub refresh: String,
    until: Instant,
}

impl Session {
    /// Goes with requests to other services that take this account, such as an
    /// ERP the person connected. Never to the interface.
    pub fn access(&self) -> &str {
        &self.access
    }

    /// False a minute before the end, so a request never leaves with a token
    /// that dies on the way.
    pub fn is_fresh(&self) -> bool {
        self.until > Instant::now() + Duration::from_secs(60)
    }
}

#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    refresh_token: String,
    expires_in: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    Admin,
    Support,
    User,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Me {
    /// Public name; `None` until the person picks one.
    pub username: Option<String>,
    pub role: Role,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Sort {
    #[default]
    Top,
    New,
    /// Staff only; everyone else gets an empty list.
    Reported,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Gallery {
    pub printer: Option<String>,
    pub query: String,
    pub sort: Sort,
    pub mine: bool,
    /// Only what this creator shared.
    pub author: Option<String>,
    pub offset: u32,
}

impl Gallery {
    pub const PAGE: u32 = 40;
}

/// One shared setup as the server lists it. `setup` is still unchecked.
#[derive(Debug, Clone, Deserialize)]
pub struct GalleryItem {
    pub id: uuid::Uuid,
    pub author: String,
    pub setup: Value,
    pub likes: i64,
    pub hidden: bool,
    pub mine: bool,
    pub liked: bool,
    pub reports: i64,
    pub created_at: String,
    /// Prints other people made with it and said how they came out.
    #[serde(default)]
    pub prints: i64,
    #[serde(default)]
    pub people: i64,
    /// Percent that came out well, where each person weighs the same.
    #[serde(default)]
    pub approval: Option<i64>,
}

/// The public page of someone who shares.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Creator {
    pub username: String,
    /// Day the public name was picked, as `2026-12-24`.
    pub since: String,
    pub settings: i64,
    pub prints: i64,
    pub people: i64,
    pub approval: Option<i64>,
}

pub struct Client {
    server: Server,
    http: reqwest::Client,
}

impl Client {
    pub fn new(server: Server) -> Result<Self, AccountError> {
        let http = reqwest::Client::builder()
            .user_agent(format!(
                "{}/{}",
                brixell_core::product::NAME,
                brixell_core::product::VERSION
            ))
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(25))
            .build()
            .map_err(|e| AccountError::Network(e.to_string()))?;
        Ok(Self { server, http })
    }

    pub fn server(&self) -> &Server {
        &self.server
    }

    // ------------------------------------------------------------ session

    pub async fn sign_in(&self, code: &str, pkce: &Pkce) -> Result<Session, AccountError> {
        let body = json!({"auth_code": code, "code_verifier": pkce.verifier});
        self.tokens("pkce", &body).await.map_err(|e| match e {
            AccountError::Network(m) => AccountError::Network(m),
            other => AccountError::Login(other.to_string()),
        })
    }

    /// `SignedOut` means the session is over; any other error is worth retrying.
    pub async fn renew(&self, refresh: &str) -> Result<Session, AccountError> {
        self.tokens("refresh_token", &json!({"refresh_token": refresh}))
            .await
    }

    async fn tokens(&self, grant: &str, body: &Value) -> Result<Session, AccountError> {
        let r = self
            .http
            .post(format!(
                "{}/auth/v1/token?grant_type={grant}",
                self.server.url
            ))
            .header("apikey", &self.server.key)
            .json(body)
            .send()
            .await
            .map_err(offline)?;
        let status = r.status();
        // 429 and 5xx pass; every other refusal means these credentials are dead.
        if status == StatusCode::TOO_MANY_REQUESTS || status.is_server_error() {
            return Err(AccountError::Server(status.to_string()));
        }
        if !status.is_success() {
            return Err(AccountError::SignedOut);
        }
        let t: Tokens = r
            .json()
            .await
            .map_err(|e| AccountError::Server(e.to_string()))?;
        Ok(Session {
            access: t.access_token,
            refresh: t.refresh_token,
            until: Instant::now() + Duration::from_secs(t.expires_in),
        })
    }

    /// Ends this session on the server (other computers stay signed in).
    pub async fn sign_out(&self, session: &Session) -> Result<(), AccountError> {
        let r = self
            .http
            .post(format!("{}/auth/v1/logout?scope=local", self.server.url))
            .header("apikey", &self.server.key)
            .bearer_auth(&session.access)
            .send()
            .await
            .map_err(offline)?;
        if r.status().is_success() {
            Ok(())
        } else {
            Err(AccountError::Server(r.status().to_string()))
        }
    }

    // ------------------------------------------------------------ account

    pub async fn me(&self, session: &Session) -> Result<Me, AccountError> {
        let rows: Vec<Me> = self
            .rows(Method::POST, "rpc/my_account", Some(session), &json!({}))
            .await?;
        rows.into_iter()
            .next()
            .ok_or_else(|| AccountError::Server("empty account".into()))
    }

    pub async fn set_username(&self, session: &Session, name: &str) -> Result<(), AccountError> {
        let body = json!({ "username": name });
        self.send(Method::POST, "profiles", Some(session), &body)
            .await
            .map(drop)
    }

    pub async fn delete_account(&self, session: &Session) -> Result<(), AccountError> {
        self.send(
            Method::POST,
            "rpc/delete_my_account",
            Some(session),
            &json!({}),
        )
        .await
        .map(drop)
    }

    // ----------------------------------------------------------- settings

    pub async fn gallery(
        &self,
        session: Option<&Session>,
        g: &Gallery,
    ) -> Result<Vec<GalleryItem>, AccountError> {
        let mut body = json!({
            "p_printer": g.printer,
            "p_query": g.query,
            "p_sort": g.sort,
            "p_mine": g.mine,
            "p_limit": Gallery::PAGE,
            "p_offset": g.offset,
        });
        if let Some(author) = &g.author {
            body["p_author"] = json!(author);
        }
        self.rows(Method::POST, "rpc/search_settings", session, &body)
            .await
    }

    /// Publishes a setup, or updates `id` when it is already there.
    pub async fn publish(
        &self,
        session: &Session,
        id: Option<uuid::Uuid>,
        setup: &SharedSetup,
    ) -> Result<uuid::Uuid, AccountError> {
        #[derive(Deserialize)]
        struct Row {
            id: uuid::Uuid,
        }
        let (method, path) = match id {
            None => (Method::POST, "shared_settings?select=id".to_owned()),
            Some(id) => (
                Method::PATCH,
                format!("shared_settings?select=id&id=eq.{id}"),
            ),
        };
        let rows: Vec<Row> = self
            .rows(method, &path, Some(session), &json!({ "setup": setup }))
            .await?;
        rows.first()
            .map(|r| r.id)
            .ok_or_else(|| AccountError::Server("nothing was published".into()))
    }

    pub async fn unpublish(&self, session: &Session, id: uuid::Uuid) -> Result<(), AccountError> {
        self.send(
            Method::DELETE,
            &format!("shared_settings?id=eq.{id}"),
            Some(session),
            &Value::Null,
        )
        .await
        .map(drop)
    }

    pub async fn like(
        &self,
        session: &Session,
        id: uuid::Uuid,
        on: bool,
    ) -> Result<(), AccountError> {
        let done = if on {
            let body = json!({ "setting_id": id });
            self.send(Method::POST, "setting_likes", Some(session), &body)
                .await
        } else {
            // Row level security leaves only the person's own like in reach.
            let path = format!("setting_likes?setting_id=eq.{id}");
            self.send(Method::DELETE, &path, Some(session), &Value::Null)
                .await
        };
        match done {
            // Already liked, from another computer: that is what was asked for.
            Ok(_) | Err(AccountError::Taken) => Ok(()),
            Err(e) => Err(e),
        }
    }

    pub async fn report(
        &self,
        session: &Session,
        id: uuid::Uuid,
        reason: &str,
    ) -> Result<(), AccountError> {
        let body = json!({ "setting_id": id, "reason": reason });
        match self
            .send(Method::POST, "setting_reports", Some(session), &body)
            .await
        {
            Ok(_) | Err(AccountError::Taken) => Ok(()),
            Err(e) => Err(e),
        }
    }

    // ----------------------------------------------------------- creators

    pub async fn creator(&self, name: &str) -> Result<Option<Creator>, AccountError> {
        let body = json!({ "p_username": name });
        let rows: Vec<Creator> = self
            .rows(Method::POST, "rpc/creator_profile", None, &body)
            .await?;
        Ok(rows.into_iter().next())
    }

    /// Tells the server that a print made with `setting` came out well or not.
    /// `print` is made up by the app, so sending it again changes nothing.
    /// False when the server left it out: own setting, or past the daily limit.
    pub async fn count_print(
        &self,
        session: &Session,
        setting: uuid::Uuid,
        print: uuid::Uuid,
        good: bool,
    ) -> Result<bool, AccountError> {
        let body = json!({ "p_setting": setting, "p_print": print, "p_good": good });
        self.rows(Method::POST, "rpc/count_print", Some(session), &body)
            .await
    }

    pub async fn use_plugin(
        &self,
        session: &Session,
        plugin: &str,
        on: bool,
    ) -> Result<(), AccountError> {
        let body = json!({ "p_plugin": plugin, "p_on": on });
        self.send(Method::POST, "rpc/use_plugin", Some(session), &body)
            .await
            .map(drop)
    }

    /// How many people use each plugin; the ones nobody uses are left out.
    pub async fn plugin_people(
        &self,
        plugins: &[String],
    ) -> Result<BTreeMap<String, i64>, AccountError> {
        #[derive(Deserialize)]
        struct Row {
            plugin: String,
            people: i64,
        }
        let body = json!({ "p_plugins": plugins });
        let rows: Vec<Row> = self
            .rows(Method::POST, "rpc/plugin_people", None, &body)
            .await?;
        Ok(rows.into_iter().map(|r| (r.plugin, r.people)).collect())
    }

    /// Erases every use this person let count.
    pub async fn forget_uses(&self, session: &Session) -> Result<(), AccountError> {
        self.send(
            Method::POST,
            "rpc/forget_my_uses",
            Some(session),
            &json!({}),
        )
        .await
        .map(drop)
    }

    pub async fn moderate(
        &self,
        session: &Session,
        id: uuid::Uuid,
        hide: bool,
    ) -> Result<(), AccountError> {
        let body = json!({ "p_id": id, "p_hide": hide });
        self.send(Method::POST, "rpc/moderate_setting", Some(session), &body)
            .await
            .map(drop)
    }

    // ------------------------------------------------------------ plumbing

    async fn rows<T: DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        session: Option<&Session>,
        body: &Value,
    ) -> Result<T, AccountError> {
        let text = self.send(method, path, session, body).await?;
        serde_json::from_str(&text).map_err(|e| AccountError::Server(e.to_string()))
    }

    async fn send(
        &self,
        method: Method,
        path: &str,
        session: Option<&Session>,
        body: &Value,
    ) -> Result<String, AccountError> {
        let mut req = self
            .http
            .request(method, format!("{}/rest/v1/{path}", self.server.url))
            .header("apikey", &self.server.key)
            // Rows come back only when the address says which columns (`select=`).
            .header(
                "prefer",
                if path.contains("select=") {
                    "return=representation"
                } else {
                    "return=minimal"
                },
            );
        if let Some(s) = session {
            req = req.bearer_auth(&s.access);
        }
        if !body.is_null() {
            req = req.json(body);
        }
        let r = req.send().await.map_err(offline)?;
        let status = r.status();
        let text = r.text().await.map_err(offline)?;
        if status.is_success() {
            Ok(text)
        } else {
            Err(refusal(status, &text))
        }
    }
}

fn offline(e: reqwest::Error) -> AccountError {
    // Without the address: it is in the log line already and helps nobody.
    AccountError::Network(e.without_url().to_string())
}

/// Turns the database's refusal into one the interface can explain.
fn refusal(status: StatusCode, text: &str) -> AccountError {
    #[derive(Default, Deserialize)]
    #[serde(default)]
    struct Refusal {
        code: String,
        message: String,
    }
    let r: Refusal = serde_json::from_str(text).unwrap_or_default();
    match (r.code.as_str(), r.message.as_str()) {
        (_, "publish_limit" | "report_limit") => AccountError::Limit,
        ("23505", _) => AccountError::Taken,
        ("23514" | "23502" | "22P02", m) => AccountError::Invalid(m.to_owned()),
        ("42501", _) => AccountError::Forbidden,
        _ if status == StatusCode::UNAUTHORIZED => AccountError::SignedOut,
        (_, m) => AccountError::Server(format!("{status} {m}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refusals_become_reasons() {
        let code = |status: u16, text: &str| {
            refusal(StatusCode::from_u16(status).unwrap(), text)
                .code()
                .to_owned()
        };
        assert_eq!(
            code(400, r#"{"code":"P0001","message":"publish_limit"}"#),
            "accountLimit"
        );
        assert_eq!(
            code(409, r#"{"code":"23505","message":"duplicate key"}"#),
            "accountTaken"
        );
        assert_eq!(
            code(400, r#"{"code":"23514","message":"check"}"#),
            "accountInvalid"
        );
        assert_eq!(
            code(403, r#"{"code":"42501","message":"denied"}"#),
            "accountForbidden"
        );
        assert_eq!(
            code(401, r#"{"code":"PGRST303","message":"JWT expired"}"#),
            "accountSignedOut"
        );
        assert_eq!(code(502, "<html>bad gateway"), "accountServer");
    }

    #[test]
    fn a_session_is_renewed_before_it_ends() {
        let ending = |s| Session {
            access: String::new(),
            refresh: String::new(),
            until: Instant::now() + Duration::from_secs(s),
        };
        assert!(ending(3600).is_fresh());
        assert!(!ending(30).is_fresh());
    }
}
