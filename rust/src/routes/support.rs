//! `api/support.py` + `tools/support.py` karşılığı.
use crate::{auth, AppState};
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::get,
    Json, Router,
};
use rand::RngCore;
use serde::Deserialize;
use serde_json::{json, Value};

const STORE: &str = "destek_talepleri.json";
const KINDS: [&str; 3] = ["bug", "idea", "support"];

pub fn router() -> Router<AppState> {
    Router::new().route("/api/support/tickets", get(list).post(create))
}

type Resp<T> = Result<Json<T>, (StatusCode, Json<Value>)>;

fn err(code: StatusCode, msg: &str) -> (StatusCode, Json<Value>) {
    (code, Json(json!({ "detail": msg })))
}

fn clip(s: &str, max: usize) -> String {
    s.trim().chars().take(max).collect()
}

async fn who(st: &AppState, h: &HeaderMap) -> Result<String, (StatusCode, Json<Value>)> {
    let store = st.users.load().await.map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e))?;
    auth::effective_account(&st.cfg, &store, h)
        .and_then(|a| a["username"].as_str().map(|u| u.trim().to_string()))
        .filter(|u| !u.is_empty())
        .ok_or_else(|| err(StatusCode::UNAUTHORIZED, "Giriş gerekli."))
}

async fn list(State(st): State<AppState>, h: HeaderMap) -> Resp<Value> {
    let user = who(&st, &h).await?;
    let doc = st.store.read(STORE).await.map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e))?;
    let mut rows: Vec<Value> = doc
        .get("tickets")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|r| r.get("author").and_then(Value::as_str) == Some(&user))
        .collect();
    let key = |v: &Value| v.get("created_at").and_then(Value::as_str).unwrap_or("").to_string();
    rows.sort_by(|a, b| key(b).cmp(&key(a)));
    Ok(Json(json!({ "tickets": rows })))
}

#[derive(Deserialize)]
struct TicketBody {
    #[serde(default = "default_kind")]
    kind: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    screenshot: String,
}
fn default_kind() -> String {
    "support".into()
}

async fn create(State(st): State<AppState>, h: HeaderMap, Json(b): Json<TicketBody>) -> Resp<Value> {
    let user = who(&st, &h).await?;
    if b.kind.chars().count() > 20
        || b.title.chars().count() > 120
        || b.body.chars().count() > 4000
        || b.screenshot.chars().count() > 500_000
    {
        return Err(err(StatusCode::UNPROCESSABLE_ENTITY, "Alan çok uzun."));
    }
    let kind = b.kind.trim().to_lowercase();
    let kind = if KINDS.contains(&kind.as_str()) { kind } else { "support".into() };
    let title = clip(&b.title, 120);
    let title = if title.is_empty() { "Destek talebi".into() } else { title };
    let body = clip(&b.body, 4000);
    if body.is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "Açıklama gerekli."));
    }
    let mut id = [0u8; 6];
    rand::thread_rng().fill_bytes(&mut id);
    let now = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S+00:00").to_string();
    let row = json!({
        "id": format!("t-{}", hex::encode(id)),
        "author": user,
        "kind": kind,
        "title": title,
        "body": body,
        "screenshot": b.screenshot,
        "status": "open",
        "created_at": now,
        "updated_at": now,
    });
    let ins = row.clone();
    st.store
        .update(STORE, move |doc| {
            if !doc.is_object() {
                *doc = json!({});
            }
            let list = doc.as_object_mut().unwrap().entry("tickets").or_insert_with(|| json!([]));
            if !list.is_array() {
                *list = json!([]);
            }
            list.as_array_mut().unwrap().insert(0, ins);
        })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e))?;
    Ok(Json(row))
}
