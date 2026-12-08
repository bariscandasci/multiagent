//! `/api/social/*` (api/social.py). Veri Rust'ta; gerçek zamanlı bildirimler Python hub köprüsünden.
use crate::{
    auth, social as sx,
    routes::auth::{auth_err, field, json_err, read_body},
    users::AuthError,
    AppState,
};
use axum::{
    extract::{Path, Query, Request, State},
    http::HeaderMap,
    response::Response,
    routing::{delete, get, patch, post},
    Json, Router,
};
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    use crate::proxy::forward as fb;
    Router::new()
        .route("/api/social", get(overview).fallback(fb))
        .route("/api/social/requests", post(send_request).fallback(fb))
        .route("/api/social/requests/{u}/accept", post(accept).fallback(fb))
        .route("/api/social/requests/{u}", delete(decline).fallback(fb))
        .route("/api/social/friends/{u}", delete(decline).fallback(fb))
        .route("/api/social/dm/{u}", get(history).post(send).fallback(fb))
        .route("/api/social/blocks", post(block).fallback(fb))
        .route("/api/social/blocks/{u}", delete(unblock).fallback(fb))
        .route("/api/social/dm/{u}/typing", post(typing).fallback(fb))
        .route("/api/social/dm/{u}/call", post(call).fallback(fb))
        .route("/api/social/dm/{u}/{mid}", patch(edit).delete(delete_dm).fallback(fb))
        .route("/api/social/dm/{u}/{mid}/reactions", post(react).fallback(fb))
}

type Res = Result<Json<Value>, Response>;

fn fail(e: AuthError) -> Response { auth_err(e) }

/// (kullanıcı adı, kullanıcı deposu); `_user`.
async fn user(st: &AppState, h: &HeaderMap) -> Result<(String, Value), Response> {
    let store = st.users.load().await.map_err(|e| json_err(500, json!(e)))?;
    let name = auth::effective_account(&st.cfg, &store, h)
        .and_then(|a| a["username"].as_str().map(str::to_string)).unwrap_or_default();
    if name.is_empty() || name == auth::LOCAL_USERNAME {
        return Err(json_err(401, json!("Arkadaşlar ve özel mesajlar için giriş yapın.")));
    }
    Ok((name, store))
}

fn db(st: &AppState) -> &crate::db::Db { st.db.as_ref().expect("social için db gerekli") }
fn hub(st: &AppState) -> &crate::hub::Hub { st.hub.as_ref().expect("social için hub gerekli") }

async fn overview(State(st): State<AppState>, h: HeaderMap) -> Res {
    let (me, store) = user(&st, &h).await?;
    let pres = hub(&st).presence().await;
    sx::overview(db(&st), &st.cfg, &store, &me, &pres).await.map(Json).map_err(fail)
}

async fn json_body(req: Request) -> Result<(HeaderMap, Value), Response> {
    read_body(req).await.map(|(h, _, b)| (h, b))
}

async fn username_body(b: &Value) -> Result<String, Response> {
    field(b, "username", 1, 64, None).map_err(|e| json_err(422, json!([e])))
}

async fn send_request(State(st): State<AppState>, req: Request) -> Res {
    let (h, b) = json_body(req).await?;
    let (me, store) = user(&st, &h).await?;
    let target = username_body(&b).await?;
    let status = sx::request(db(&st), &st.cfg, &store, &me, &target).await.map_err(fail)?;
    hub(&st).notify(&[&target, &me], json!({"type": "social", "event": "request"})).await;
    Ok(Json(json!({"status": status})))
}

async fn accept(State(st): State<AppState>, Path(u): Path<String>, h: HeaderMap) -> Res {
    let (me, _) = user(&st, &h).await?;
    sx::accept(db(&st), &me, &u).await.map_err(fail)?;
    hub(&st).notify(&[&u, &me], json!({"type": "social", "event": "accepted"})).await;
    Ok(Json(json!({"status": "accepted"})))
}

async fn decline(State(st): State<AppState>, Path(u): Path<String>, h: HeaderMap) -> Res {
    let (me, _) = user(&st, &h).await?;
    sx::remove(db(&st), &me, &u).await.map_err(fail)?;
    hub(&st).notify(&[&u, &me], json!({"type": "social", "event": "removed"})).await;
    Ok(Json(json!({"ok": true})))
}

async fn history(State(st): State<AppState>, Path(u): Path<String>, Query(q): Query<HashMap<String, String>>, h: HeaderMap) -> Res {
    let (me, _) = user(&st, &h).await?;
    let before = match q.get("before") {
        None => 0,
        Some(v) => v.parse::<i64>().map_err(|_| json_err(422, json!([{"type": "int_parsing", "loc": ["query", "before"], "msg": "Input should be a valid integer, unable to parse string as an integer", "input": v}])))?,
    };
    sx::messages(db(&st), &me, &u, before.max(0)).await.map(|m| Json(json!({"messages": m}))).map_err(fail)
}

async fn send(State(st): State<AppState>, Path(u): Path<String>, req: Request) -> Res {
    let (h, b) = json_body(req).await?;
    let (me, store) = user(&st, &h).await?;
    let mut errs = vec![];
    let mut get = |n: &str, mn, mx, d| field(&b, n, mn, mx, d).map_err(|e| errs.push(e)).unwrap_or_default();
    let (text, nonce, reply) = (get("text", 1, sx::MAX_TEXT, None), get("nonce", 0, 32, Some("")), get("reply_to", 0, 32, Some("")));
    if !errs.is_empty() { return Err(json_err(422, Value::Array(errs))); }
    let item = sx::send(db(&st), &st.cfg, &store, &me, &u, &text, &nonce, &reply).await.map_err(fail)?;
    hub(&st).notify(&[&u, &me], json!({"type": "dm", "message": item})).await;
    Ok(Json(item))
}

async fn block(State(st): State<AppState>, req: Request) -> Res {
    let (h, b) = json_body(req).await?;
    let (me, store) = user(&st, &h).await?;
    let target = username_body(&b).await?;
    sx::block(db(&st), &st.cfg, &store, &me, &target).await.map_err(fail)?;
    hub(&st).notify(&[&target, &me], json!({"type": "social", "event": "removed"})).await;
    Ok(Json(json!({"status": "blocked"})))
}

async fn unblock(State(st): State<AppState>, Path(u): Path<String>, h: HeaderMap) -> Res {
    let (me, _) = user(&st, &h).await?;
    sx::unblock(db(&st), &me, &u).await.map_err(fail)?;
    Ok(Json(json!({"status": "none"})))
}

async fn edit(State(st): State<AppState>, Path((u, mid)): Path<(String, String)>, req: Request) -> Res {
    let (h, b) = json_body(req).await?;
    let (me, _) = user(&st, &h).await?;
    let text = field(&b, "text", 1, sx::MAX_TEXT, None).map_err(|e| json_err(422, json!([e])))?;
    let item = sx::edit(db(&st), &me, &u, &mid, &text).await.map_err(fail)?;
    hub(&st).notify(&[&u, &me], json!({"type": "dm_update", "message": item})).await;
    Ok(Json(item))
}

async fn react(State(st): State<AppState>, Path((u, mid)): Path<(String, String)>, req: Request) -> Res {
    let (h, b) = json_body(req).await?;
    let (me, _) = user(&st, &h).await?;
    let emoji = field(&b, "emoji", 1, 16, None).map_err(|e| json_err(422, json!([e])))?;
    let item = sx::react(db(&st), &me, &u, &mid, &emoji).await.map_err(fail)?;
    hub(&st).notify(&[&u, &me], json!({"type": "dm_update", "message": item})).await;
    Ok(Json(item))
}

async fn delete_dm(State(st): State<AppState>, Path((u, mid)): Path<(String, String)>, h: HeaderMap) -> Res {
    let (me, _) = user(&st, &h).await?;
    let item = sx::delete(db(&st), &me, &u, &mid).await.map_err(fail)?;
    hub(&st).notify(&[&u, &me], json!({"type": "dm_delete", "message": item})).await;
    Ok(Json(json!({"ok": true})))
}

/// "Yazıyor..." göstergesi: yalnız karşı tarafa, kayıt tutulmaz.
async fn typing(State(st): State<AppState>, Path(u): Path<String>, h: HeaderMap) -> Res {
    let (me, _) = user(&st, &h).await?;
    if sx::are_friends(db(&st), &me, &u).await.map_err(fail)? {
        hub(&st).notify(&[&u], json!({"type": "dm_typing", "from": sx::key(&me)})).await;
    }
    Ok(Json(json!({"ok": true})))
}

async fn call(State(st): State<AppState>, Path(u): Path<String>, req: Request) -> Res {
    let (h, b) = match read_body_opt(req).await { Ok(x) => x, Err(r) => return Err(r) };
    let (me, _) = user(&st, &h).await?;
    let video = match b.get("video") {
        None | Some(Value::Null) => false,
        Some(Value::Bool(v)) => *v,
        Some(v) => return Err(json_err(422, json!([{"type": "bool_parsing", "loc": ["body", "video"], "msg": "Input should be a valid boolean", "input": v}]))),
    };
    if !sx::are_friends(db(&st), &me, &u).await.map_err(fail)? {
        return Err(json_err(403, json!("Yalnız arkadaşlarınızı arayabilirsiniz.")));
    }
    hub(&st).notify(&[&u], json!({"type": "dm_call", "from": sx::key(&me), "video": video})).await;
    let (a, b2) = { let (x, y) = (sx::key(&me), sx::key(&u)); if x <= y { (x, y) } else { (y, x) } };
    Ok(Json(json!({"channel": format!("dm:{a}|{b2}")})))
}

/// Gövde zorunlu ama tüm alanları isteğe bağlı model (`CallBody`).
async fn read_body_opt(req: Request) -> Result<(HeaderMap, Value), Response> {
    json_body(req).await
}

