//! `/api/channel-meta/*` (api/channel_meta.py). Veri `kanal_meta.json`; yayınlar Python hub köprüsünden.
use crate::{
    auth, channel_meta as cm, communities as cx,
    routes::auth::{field, json_err, read_body},
    AppState,
};
use axum::{
    extract::{Path, Request, State},
    http::HeaderMap,
    response::Response,
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    use crate::proxy::forward as fb;
    Router::new()
        .route("/api/channel-meta/{channel}/pins", get(get_pins).post(add_pin).fallback(fb))
        .route("/api/channel-meta/{channel}/pins/{mid}", axum::routing::delete(remove_pin).fallback(fb))
        .route("/api/channel-meta/{channel}/notify", get(get_notify).put(put_notify).fallback(fb))
        .route("/api/channel-meta/order/{cid}", get(get_order).put(put_order).fallback(fb))
        .route("/api/channel-meta/order", post(post_order).fallback(fb))
        .route("/api/channel-meta/layout/{cid}", get(get_layout).put(put_layout).fallback(fb))
        .route("/api/channel-meta/layout", post(post_layout).fallback(fb))
}

type Res = Result<Json<Value>, Response>;

fn e500(e: String) -> Response { json_err(500, json!(e)) }

async fn account(st: &AppState, h: &HeaderMap) -> Result<Value, Response> {
    let store = st.users.load().await.map_err(e500)?;
    let a = auth::effective_account(&st.cfg, &store, h).ok_or_else(|| json_err(401, json!("Giriş gerekli.")))?;
    if a["username"].as_str().unwrap_or("").trim().is_empty() { return Err(json_err(401, json!("Giriş gerekli."))); }
    Ok(a)
}

/// Python ara katmanı: oturumsuz istek 401 (kimlik doğrulama açıkken).
async fn gate(st: &AppState, h: &HeaderMap) -> Result<(), Response> {
    let store = st.users.load().await.map_err(e500)?;
    auth::effective_account(&st.cfg, &store, h).map(|_| ()).ok_or_else(|| json_err(401, json!("Oturum yok.")))
}

async fn username(st: &AppState, h: &HeaderMap) -> Result<String, Response> {
    Ok(account(st, h).await?["username"].as_str().unwrap_or("").trim().to_string())
}

fn pin_payload(channel: &str, pins: Vec<Value>) -> Value {
    let ids: Vec<Value> = pins.iter().filter_map(|r| {
        let m = r.get("mid").map(|v| v.as_str().map(String::from).unwrap_or_else(|| v.to_string())).unwrap_or_default();
        (!m.trim().is_empty()).then(|| json!(m))
    }).collect();
    json!({"type": "message_pins", "channel": channel, "pins": pins, "pinnedMessageIds": ids})
}

async fn broadcast_pins(st: &AppState, channel: &str, pins: Vec<Value>) -> Value {
    let p = pin_payload(channel, pins);
    st.hub.as_ref().expect("hub").broadcast(p.clone()).await;
    p
}

async fn get_pins(State(st): State<AppState>, Path(c): Path<String>, h: HeaderMap) -> Res {
    gate(&st, &h).await?;
    Ok(Json(pin_payload(&c, cm::list_pins(&st.store, &c).await.map_err(e500)?)))
}

async fn add_pin(State(st): State<AppState>, Path(c): Path<String>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let mut errs = vec![];
    let mut get = |n: &str, mn, mx, d| field(&b, n, mn, mx, d).map_err(|e| errs.push(e)).unwrap_or_default();
    let (mid, text, name, at) = (get("mid", 1, 64, None), get("text", 0, 500, Some("")), get("name", 0, 80, Some("")), get("at", 0, 64, Some("")));
    if !errs.is_empty() { return Err(json_err(422, Value::Array(errs))); }
    let me = username(&st, &h).await?;
    let t = mid.trim().to_lowercase();
    if t.is_empty() || ["null", "undefined", "none"].contains(&t.as_str()) {
        return Err(json_err(400, json!("Geçerli mesaj kimliği gerekli.")));
    }
    let msg = json!({"mid": mid, "text": text, "name": name, "at": at});
    let pins = cm::pin_message(&st.store, &c, &msg, &me).await.map_err(|e| if e == "Mesaj kimliği yok." { json_err(400, json!(e)) } else { e500(e) })?;
    Ok(Json(broadcast_pins(&st, &c, pins).await))
}

async fn remove_pin(State(st): State<AppState>, Path((c, mid)): Path<(String, String)>, h: HeaderMap) -> Res {
    username(&st, &h).await?;
    let pins = cm::unpin_message(&st.store, &c, &mid).await.map_err(e500)?;
    Ok(Json(broadcast_pins(&st, &c, pins).await))
}

async fn get_notify(State(st): State<AppState>, Path(c): Path<String>, h: HeaderMap) -> Res {
    let me = username(&st, &h).await?;
    cm::get_notify(&st.store, &me, &c).await.map(Json).map_err(e500)
}

async fn put_notify(State(st): State<AppState>, Path(c): Path<String>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let mode = field(&b, "mode", 0, 24, Some("all")).map_err(|e| json_err(422, json!([e])))?;
    let me = username(&st, &h).await?;
    cm::set_notify(&st.store, &me, &c, &mode).await.map(Json).map_err(e500)
}

/// OrderBody: `order` (name 1-80, category_id ≤40) ve `community_id` ≤40.
fn order_body(b: &Value) -> Result<(Vec<Value>, String), Response> {
    let mut errs = vec![];
    let cid = field(b, "community_id", 0, 40, Some("")).map_err(|e| errs.push(e)).unwrap_or_default();
    let mut rows = vec![];
    match b.get("order") {
        None | Some(Value::Null) => {}
        Some(Value::Array(items)) => for (i, it) in items.iter().enumerate() {
            if !it.is_object() {
                errs.push(json!({"type": "model_attributes_type", "loc": ["body", "order", i], "msg": "Input should be a valid dictionary or object to extract fields from", "input": it}));
                continue;
            }
            let mut sub = |n: &str, mn, mx, d: Option<&str>| match field(it, n, mn, mx, d) {
                Ok(v) => v,
                Err(mut e) => { e["loc"] = json!(["body", "order", i, n]); errs.push(e); String::new() }
            };
            let (name, cat) = (sub("name", 1, 80, None), sub("category_id", 0, 40, Some("")));
            rows.push(json!({"name": name, "category_id": cat}));
        },
        Some(v) => errs.push(json!({"type": "list_type", "loc": ["body", "order"], "msg": "Input should be a valid list", "input": v})),
    }
    if errs.is_empty() { Ok((rows, cid)) } else { Err(json_err(422, Value::Array(errs))) }
}

async fn get_order(State(st): State<AppState>, Path(cid): Path<String>, h: HeaderMap) -> Res {
    gate(&st, &h).await?;
    Ok(Json(json!({"order": cm::get_order(&st.store, &cid).await.map_err(e500)?})))
}

async fn put_order(State(st): State<AppState>, Path(cid): Path<String>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    order_body(&b)?;
    account(&st, &h).await?;
    get_order(State(st), Path(cid), h).await
}

async fn post_order(State(st): State<AppState>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let (_, cid) = order_body(&b)?;
    let cid = cid.trim().to_string();
    if cid.is_empty() { return Err(json_err(400, json!("community_id gerekli."))); }
    account(&st, &h).await?;
    let order = cm::get_order(&st.store, &cid).await.map_err(e500)?;
    Ok(Json(json!({"order": order, "community_id": cid, "ignored": true})))
}

async fn get_layout(State(st): State<AppState>, Path(cid): Path<String>, h: HeaderMap) -> Res {
    gate(&st, &h).await?;
    Ok(Json(json!({
        "community_id": cid,
        "pinned": cm::get_pinned_channels(&st.store, &cid).await.map_err(e500)?,
        "order": cm::get_order(&st.store, &cid).await.map_err(e500)?,
    })))
}

async fn require_pin_layout(st: &AppState, cid: &str, acct: &Value) -> Result<(), Response> {
    let docs = cx::all(&st.cfg, st.db.as_deref()).await.map_err(e500)?;
    let doc = docs.iter().find(|d| d["id"].as_str() == Some(cid)).ok_or_else(|| json_err(404, json!("Topluluk bulunamadı.")))?;
    if cx::member_role(doc, Some(acct)).is_none() { return Err(json_err(403, json!("Bu topluluğun üyesi değilsiniz."))); }
    if ["pin_channels", "manage_channels", "manage_server"].iter().any(|p| cx::can(doc, Some(acct), p)) { Ok(()) }
    else { Err(json_err(403, json!("Kanal sabitleme yetkiniz yok."))) }
}

async fn write_layout(st: AppState, h: HeaderMap, cid: String, rows: Vec<Value>) -> Res {
    let acct = account(&st, &h).await?;
    require_pin_layout(&st, &cid, &acct).await?;
    let pinned = cm::set_pinned_channels(&st.store, &cid, &rows).await.map_err(e500)?;
    let hub = st.hub.as_ref().expect("hub");
    hub.broadcast(json!({"type": "channel_layout", "id": cid, "pinned": pinned})).await;
    hub.community(&cid).await;
    Ok(Json(json!({"community_id": cid, "pinned": pinned})))
}

async fn put_layout(State(st): State<AppState>, Path(cid): Path<String>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let (rows, _) = order_body(&b)?;
    write_layout(st, h, cid, rows).await
}

async fn post_layout(State(st): State<AppState>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let (rows, cid) = order_body(&b)?;
    let cid = cid.trim().to_string();
    if cid.is_empty() { return Err(json_err(400, json!("community_id gerekli."))); }
    write_layout(st, h, cid, rows).await
}
