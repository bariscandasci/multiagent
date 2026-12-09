//! `/api/communities` (liste) ve `/api/communities/discover`. Diğer uçlar Python'a gider.
use crate::{auth, communities as cx, proxy::forward as fb, routes::auth::json_err, AppState};
use axum::{extract::State, http::HeaderMap, response::Response, routing::get, Json, Router};
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/communities", get(list).post(create).fallback(fb))
        .route("/api/communities/discover", get(discover).fallback(fb))
}

type Res = Result<Json<Value>, Response>;

async fn ctx(st: &AppState, h: &HeaderMap) -> Result<(Value, Option<Value>, Vec<Value>), Response> {
    let store = st.users.load().await.map_err(|e| json_err(500, json!(e)))?;
    // Kimlik doğrulama açıkken oturumsuz istek (Python'da ara katman 401 verir).
    let account = auth::effective_account(&st.cfg, &store, h)
        .ok_or_else(|| json_err(401, json!("Oturum yok.")))?;
    let account = Some(account);
    let docs = cx::all(&st.cfg, st.db.as_deref()).await.map_err(|e| json_err(500, json!(e)))?;
    Ok((store, account, docs))
}

async fn list(State(st): State<AppState>, h: HeaderMap) -> Res {
    let (store, account, docs) = ctx(&st, &h).await?;
    Ok(Json(json!({"communities": cx::list_for(&st.cfg, &store, &docs, account.as_ref())})))
}

async fn discover(State(st): State<AppState>, h: HeaderMap) -> Res {
    let (store, account, docs) = ctx(&st, &h).await?;
    let online = st.hub.as_ref().expect("hub").presence().await.online;
    Ok(Json(cx::discover(&st.cfg, &store, &docs, account.as_ref(), &online)))
}

// ---- Yazma uçları (roller ve üyeler) ----
use crate::{routes::auth::{field, read_body}, users::AuthError};
use axum::{extract::{Path, Request}, routing::{delete, patch, post}};

pub fn write_router() -> Router<AppState> {
    Router::new()
        .route("/api/communities/{cid}", get(read).patch(update).delete(delete_community).fallback(fb))
        .route("/api/communities/{cid}/invite", post(invite).fallback(fb))
        .route("/api/communities/{cid}/agents", patch(agents).fallback(fb))
        .route("/api/communities/{cid}/categories", post(add_cat).fallback(fb))
        .route("/api/communities/{cid}/categories/{kid}", patch(patch_cat).delete(del_cat).fallback(fb))
        .route("/api/communities/{cid}/channels", post(add_ch).fallback(fb))
        .route("/api/communities/{cid}/channels/{name}", delete(del_ch).fallback(fb))
        .route("/api/communities/{cid}/channels/{name}/spawn-temp", post(spawn_ch).fallback(fb))
        .route("/api/channels", post(create_office).fallback(fb))
        .route("/api/channels/{channel}", patch(patch_ch).delete(del_ch_key).fallback(fb))
        .route("/api/channels/{channel}/spawn-temp", post(spawn_ch_key).fallback(fb))
        .route("/api/communities/{cid}/me/settings", patch(my_settings).fallback(fb))
        .route("/api/communities/join", post(join).fallback(fb))
        .route("/api/communities/{cid}/join-public", post(join_public).fallback(fb))
        .route("/api/communities/{cid}/boost", post(boost).fallback(fb))
        .route("/api/communities/{cid}/bots", post(add_bot).fallback(fb))
        .route("/api/communities/{cid}/bots/{bid}", delete(del_bot).fallback(fb))
        .route("/api/communities/{cid}/roles", post(add_role).fallback(fb))
        .route("/api/communities/{cid}/roles/{rid}", patch(patch_role).delete(del_role).fallback(fb))
        .route("/api/communities/{cid}/members/me", delete(leave).fallback(fb))
        .route("/api/communities/{cid}/members/{u}", patch(set_member).delete(kick).fallback(fb))
}

fn ce(e: AuthError) -> Response { json_err(e.0, json!(e.1)) }

async fn me(st: &AppState, h: &HeaderMap) -> Result<Value, Response> {
    let store = st.users.load().await.map_err(|e| json_err(500, json!(e)))?;
    auth::effective_account(&st.cfg, &store, h).ok_or_else(|| json_err(401, json!("Oturum yok.")))
}

fn hub(st: &AppState) -> &crate::hub::Hub { st.hub.as_ref().expect("hub") }

fn opt_int(b: &Value, n: &str) -> Result<Option<i64>, Response> {
    let bad = |t: &str, m: &str, v: &Value| json_err(422, json!([{"type": t, "loc": ["body", n], "msg": m, "input": v}]));
    match b.get(n) {
        None | Some(Value::Null) => Ok(None),
        Some(v) if v.is_i64() || v.is_u64() => Ok(v.as_i64()),
        Some(Value::String(t)) => t.trim().parse::<i64>().map(Some).map_err(|_| bad("int_parsing", "Input should be a valid integer, unable to parse string as an integer", &json!(t))),
        Some(Value::Number(x)) => match x.as_f64() {
            Some(f) if f.fract() == 0.0 => Ok(Some(f as i64)),
            _ => Err(bad("int_from_float", "Input should be a valid integer, got a number with a fractional part", &Value::Number(x.clone()))),
        },
        Some(v) => Err(bad("int_type", "Input should be a valid integer", v)),
    }
}

fn str_list(b: &Value, n: &str) -> Result<Option<Vec<Value>>, Response> {
    match b.get(n) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Array(a)) => {
            for (i, x) in a.iter().enumerate() {
                if !x.is_string() { return Err(json_err(422, json!([{"type": "string_type", "loc": ["body", n, i], "msg": "Input should be a valid string", "input": x}]))); }
            }
            Ok(Some(a.clone()))
        }
        Some(v) => Err(json_err(422, json!([{"type": "list_type", "loc": ["body", n], "msg": "Input should be a valid list", "input": v}]))),
    }
}

async fn add_role(State(st): State<AppState>, Path(cid): Path<String>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let mut errs = vec![];
    let name = field(&b, "name", 1, 24, None).map_err(|e| errs.push(e)).unwrap_or_default();
    let color = field(&b, "color", 0, 7, Some("")).map_err(|e| errs.push(e)).unwrap_or_default();
    if !errs.is_empty() { return Err(json_err(422, Value::Array(errs))); }
    let perms = str_list(&b, "permissions")?.unwrap_or_default();
    let rank = opt_int(&b, "rank")?;
    let a = me(&st, &h).await?;
    let role = cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::add_role(d, &a, &name, &color, &perms, rank)).await.map_err(ce)?;
    hub(&st).community(&cid).await;
    Ok(Json(role))
}

async fn del_role(State(st): State<AppState>, Path((cid, rid)): Path<(String, String)>, h: HeaderMap) -> Res {
    let a = me(&st, &h).await?;
    let r = rid.clone();
    cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::remove_role(d, &a, &r)).await.map_err(ce)?;
    hub(&st).community(&cid).await;
    Ok(Json(json!({"deleted": true})))
}

async fn patch_role(State(st): State<AppState>, Path((cid, rid)): Path<(String, String)>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let mut errs = vec![];
    let mut opt = |n: &str, mx| match b.get(n) {
        None | Some(Value::Null) => None,
        _ => field(&b, n, 0, mx, None).map_err(|e| errs.push(e)).ok(),
    };
    let (name, color) = (opt("name", 24), opt("color", 7));
    if !errs.is_empty() { return Err(json_err(422, Value::Array(errs))); }
    let perms = str_list(&b, "permissions")?;
    let rank = opt_int(&b, "rank")?;
    let a = me(&st, &h).await?;
    let role = cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::update_role(d, &a, &rid, name.as_deref(), color.as_deref(), perms.as_deref(), rank)).await.map_err(ce)?;
    hub(&st).community(&cid).await;
    Ok(Json(role))
}

async fn set_member(State(st): State<AppState>, Path((cid, u)): Path<(String, String)>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let role = field(&b, "role", 1, 20, None).map_err(|e| json_err(422, json!([e])))?;
    let a = me(&st, &h).await?;
    let res = cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::set_member_role(d, &a, &u, &role)).await.map_err(ce)?;
    hub(&st).community(&cid).await;
    Ok(Json(res))
}

async fn kick(State(st): State<AppState>, Path((cid, u)): Path<(String, String)>, h: HeaderMap) -> Res {
    let a = me(&st, &h).await?;
    let target = u.clone();
    cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::kick(d, &a, &target)).await.map_err(ce)?;
    hub(&st).drop_member(&cid, &u).await;
    hub(&st).community(&cid).await;
    Ok(Json(json!({"kicked": true})))
}

async fn leave(State(st): State<AppState>, Path(cid): Path<String>, h: HeaderMap) -> Res {
    let a = me(&st, &h).await?;
    cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::leave(d, &a)).await.map_err(ce)?;
    hub(&st).community(&cid).await;
    Ok(Json(json!({"left": true})))
}

// ---- Ayarlar, davet, kategori, kişisel ayar, oluşturma ----

/// Gövdeyi okur; `keys` alanlarından biri doluysa (ek/ikon kimliği: Python'daki ek deposu gerekir) isteği Python'a aktarır.
async fn body_or_proxy(st: &AppState, req: Request, keys: &[&str]) -> Result<(HeaderMap, Value), Response> {
    let (parts, body) = req.into_parts();
    let bytes = axum::body::to_bytes(body, 1 << 20).await.map_err(|_| json_err(422, json!("Gövde okunamadı.")))?;
    if let Ok(v) = serde_json::from_slice::<Value>(&bytes) {
        if keys.iter().any(|k| v.get(*k).and_then(Value::as_str).map(|t| !t.trim().is_empty()).unwrap_or(false)) {
            let fwd = Request::from_parts(parts, axum::body::Body::from(bytes));
            return Err(crate::proxy::forward(State(st.clone()), fwd).await);
        }
    }
    let rebuilt = Request::from_parts(parts, axum::body::Body::from(bytes));
    read_body(rebuilt).await.map(|(h, _, b)| (h, b))
}

pub fn opt_str(b: &Value, n: &str, max: usize, errs: &mut Vec<Value>) -> Option<String> {
    match b.get(n) { None | Some(Value::Null) => None, _ => field(b, n, 0, max, None).map_err(|e| errs.push(e)).ok() }
}

pub fn opt_bool(b: &Value, n: &str, errs: &mut Vec<Value>) -> Option<bool> {
    let mut bad = |t: &str, m: &str, v: &Value| { errs.push(json!({"type": t, "loc": ["body", n], "msg": m, "input": v})); None };
    match b.get(n) {
        None | Some(Value::Null) => None,
        Some(Value::Bool(x)) => Some(*x),
        Some(v @ Value::Number(x)) => match x.as_i64() { Some(0) => Some(false), Some(1) => Some(true), _ => bad("bool_parsing", "Input should be a valid boolean, unable to interpret input", v) },
        Some(v @ Value::String(t)) => match t.trim().to_lowercase().as_str() {
            "1" | "true" | "t" | "yes" | "y" | "on" => Some(true),
            "0" | "false" | "f" | "no" | "n" | "off" => Some(false),
            _ => bad("bool_parsing", "Input should be a valid boolean, unable to interpret input", v),
        },
        Some(v) => bad("bool_type", "Input should be a valid boolean", v),
    }
}

async fn create(State(st): State<AppState>, req: Request) -> Res {
    let (h, b) = body_or_proxy(&st, req, &[]).await?;
    let mut errs = vec![];
    let name = field(&b, "name", 1, 60, None).map_err(|e| errs.push(e)).unwrap_or_default();
    let icon = field(&b, "icon", 0, 40, Some("")).map_err(|e| errs.push(e)).unwrap_or_default();
    if !errs.is_empty() { return Err(json_err(422, Value::Array(errs))); }
    let store = st.users.load().await.map_err(|e| json_err(500, json!(e)))?;
    let a = auth::effective_account(&st.cfg, &store, &h).ok_or_else(|| json_err(401, json!("Oturum yok.")))?;
    if s_(&a, "username").is_empty() { return Err(json_err(401, json!("Topluluklar için giriş yapın."))); }
    let mut seed = cx::new_doc(&a, &name).map_err(ce)?;
    let docs = cx::all(&st.cfg, st.db.as_deref()).await.map_err(|e| json_err(500, json!(e)))?;
    if cx::owned_count(&docs, &a) >= cx::MAX_PER_USER { return Err(json_err(403, json!("En fazla 10 topluluk oluşturabilirsiniz."))); }
    let images = cx::image_ids(&st.store, &[&icon]).await.map_err(ce)?;
    seed["icon"] = json!(cx::clean_icon(&icon, &images).map_err(ce)?);
    let doc = cx::create_doc(&st.cfg, st.db.as_deref(), seed).await.map_err(ce)?;
    Ok(Json(cx::summary(&st.cfg, &store, &doc, Some(&a))))
}

fn s_<'a>(v: &'a Value, k: &str) -> &'a str { v.get(k).and_then(Value::as_str).unwrap_or("") }

async fn update(State(st): State<AppState>, Path(cid): Path<String>, req: Request) -> Res {
    let (h, b) = body_or_proxy(&st, req, &[]).await?;
    let mut errs = vec![];
    let name = opt_str(&b, "name", 60, &mut errs);
    let icon = opt_str(&b, "icon", 40, &mut errs);
    let category = opt_str(&b, "category", 40, &mut errs);
    let description = opt_str(&b, "description", 400, &mut errs);
    let banner = opt_str(&b, "banner_url", 40, &mut errs);
    let is_public = opt_bool(&b, "is_public", &mut errs);
    if !errs.is_empty() { return Err(json_err(422, Value::Array(errs))); }
    let store = st.users.load().await.map_err(|e| json_err(500, json!(e)))?;
    let a = auth::effective_account(&st.cfg, &store, &h).ok_or_else(|| json_err(401, json!("Oturum yok.")))?;
    let acct = a.clone();
    let images = cx::image_ids(&st.store, &[icon.as_deref().unwrap_or(""), banner.as_deref().unwrap_or("")]).await.map_err(ce)?;
    let doc = cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| {
        cx::update(d, &acct, &cx::Patch { name: name.as_deref(), icon: icon.as_deref(), is_public, category: category.as_deref(), description: description.as_deref(), banner_url: banner.as_deref(), images: &images })?;
        Ok(d.clone())
    }).await.map_err(ce)?;
    hub(&st).community(&cid).await;
    Ok(Json(cx::summary(&st.cfg, &store, &doc, Some(&a))))
}

async fn invite(State(st): State<AppState>, Path(cid): Path<String>, h: HeaderMap) -> Res {
    let a = me(&st, &h).await?;
    let code = cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::regenerate_invite(d, &a)).await.map_err(ce)?;
    Ok(Json(json!({"invite_code": code})))
}

async fn agents(State(st): State<AppState>, Path(cid): Path<String>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let mut errs = vec![];
    if b.get("enabled").is_none() { errs.push(json!({"type": "missing", "loc": ["body", "enabled"], "msg": "Field required", "input": b})); }
    let enabled = opt_bool(&b, "enabled", &mut errs);
    if !errs.is_empty() { return Err(json_err(422, Value::Array(errs))); }
    let enabled = enabled.unwrap_or(false);
    let store = st.users.load().await.map_err(|e| json_err(500, json!(e)))?;
    let a = auth::effective_account(&st.cfg, &store, &h).ok_or_else(|| json_err(401, json!("Oturum yok.")))?;
    if s_(&a, "role") != "founder" { return Err(json_err(403, json!("Ajanları yalnız BCD kurucusu açıp kapatabilir."))); }
    let doc = cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| { cx::set_agents(d, enabled); Ok(d.clone()) }).await.map_err(ce)?;
    hub(&st).community(&cid).await;
    Ok(Json(cx::summary(&st.cfg, &store, &doc, Some(&a))))
}

async fn add_cat(State(st): State<AppState>, Path(cid): Path<String>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let name = field(&b, "name", 2, 40, None).map_err(|e| json_err(422, json!([e])))?;
    let a = me(&st, &h).await?;
    let row = cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::add_category(d, &a, &name)).await.map_err(ce)?;
    hub(&st).community(&cid).await;
    Ok(Json(row))
}

async fn patch_cat(State(st): State<AppState>, Path((cid, kid)): Path<(String, String)>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let mut errs = vec![];
    let name = opt_str(&b, "name", 40, &mut errs);
    let collapsed = opt_bool(&b, "collapsed", &mut errs);
    if !errs.is_empty() { return Err(json_err(422, Value::Array(errs))); }
    let a = me(&st, &h).await?;
    let row = cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::patch_category(d, &a, &kid, name.as_deref(), collapsed)).await.map_err(ce)?;
    hub(&st).community(&cid).await;
    Ok(Json(row))
}

async fn del_cat(State(st): State<AppState>, Path((cid, kid)): Path<(String, String)>, h: HeaderMap) -> Res {
    let a = me(&st, &h).await?;
    cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::remove_category(d, &a, &kid)).await.map_err(ce)?;
    hub(&st).community(&cid).await;
    Ok(Json(json!({"deleted": true})))
}

async fn my_settings(State(st): State<AppState>, Path(cid): Path<String>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let mut errs = vec![];
    let notify = opt_str(&b, "notify", 16, &mut errs);
    let allow_dm = opt_bool(&b, "allow_dm", &mut errs);
    let show = opt_bool(&b, "show_activity", &mut errs);
    if !errs.is_empty() { return Err(json_err(422, Value::Array(errs))); }
    let a = me(&st, &h).await?;
    if s_(&a, "username").is_empty() { return Err(json_err(401, json!("Topluluklar için giriş yapın."))); }
    cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::update_my_settings(d, &a, notify.as_deref(), allow_dm, show)).await.map(Json).map_err(ce)
}

// ---- Katılım, takviye, botlar ----

fn display(a: &Value) -> String {
    let n = s_(a, "name");
    if !n.is_empty() { n.into() } else if !s_(a, "username").is_empty() { s_(a, "username").into() } else { "Üye".into() }
}

async fn need_user(st: &AppState, h: &HeaderMap) -> Result<(Value, Value), Response> {
    let store = st.users.load().await.map_err(|e| json_err(500, json!(e)))?;
    let a = auth::effective_account(&st.cfg, &store, h).ok_or_else(|| json_err(401, json!("Oturum yok.")))?;
    if s_(&a, "username").is_empty() { return Err(json_err(401, json!("Topluluklar için giriş yapın."))); }
    Ok((store, a))
}

async fn join(State(st): State<AppState>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let code = field(&b, "invite_code", 1, 40, None).map_err(|e| json_err(422, json!([e])))?;
    let (store, a) = need_user(&st, &h).await?;
    let docs = cx::all(&st.cfg, st.db.as_deref()).await.map_err(|e| json_err(500, json!(e)))?;
    let id = cx::find_by_invite(&docs, &code).map_err(ce)?;
    let acct = a.clone();
    let (doc, joined) = cx::edit(&st.cfg, st.db.as_deref(), &id, move |d| { let j = cx::join_member(d, &acct); Ok((d.clone(), j)) }).await.map_err(ce)?;
    let _ = joined;
    hub(&st).community(&id).await;
    hub(&st).after_join(&id, &display(&a)).await;
    Ok(Json(cx::summary(&st.cfg, &store, &doc, Some(&a))))
}

async fn join_public(State(st): State<AppState>, Path(cid): Path<String>, h: HeaderMap) -> Res {
    let (store, a) = need_user(&st, &h).await?;
    let docs = cx::all(&st.cfg, st.db.as_deref()).await.map_err(|e| json_err(500, json!(e)))?;
    let existing = docs.iter().find(|d| d["id"].as_str() == Some(&cid));
    let (seed, member) = match existing {
        None => (Some(cx::featured_seed(&st.cfg, &a, &cid).ok_or_else(|| json_err(404, json!("Topluluk bulunamadı.")))?), false),
        Some(d) => {
            let member = cx::member_role(d, Some(&a)).is_some();
            if cid != cx::DEFAULT_ID && !d.get("is_public").map(auth::truthy).unwrap_or(false) && !member {
                return Err(json_err(403, json!("Bu topluluk Keşfet'te yayınlanmıyor; davet koduyla katılın.")));
            }
            (None, member)
        }
    };
    let doc = if cid == cx::DEFAULT_ID || (member && seed.is_none()) {
        existing.cloned().unwrap()
    } else {
        let acct = a.clone();
        let f = move |d: &mut Value| { cx::join_member(d, &acct); Ok(d.clone()) };
        match seed {
            Some(sd) => cx::edit_with_seed(&st.cfg, st.db.as_deref(), &cid, sd, f).await.map_err(ce)?,
            None => cx::edit(&st.cfg, st.db.as_deref(), &cid, f).await.map_err(ce)?,
        }
    };
    hub(&st).community(&cid).await;
    hub(&st).after_join(&cid, &display(&a)).await;
    Ok(Json(cx::summary(&st.cfg, &store, &doc, Some(&a))))
}

async fn boost(State(st): State<AppState>, Path(cid): Path<String>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let amount = match opt_int(&b, "amount")? {
        None => 1,
        Some(n) if n < 1 => return Err(json_err(422, json!([{"type": "greater_than_equal", "loc": ["body", "amount"], "msg": "Input should be greater than or equal to 1", "input": b["amount"], "ctx": {"ge": 1}}]))),
        Some(n) if n > 14 => return Err(json_err(422, json!([{"type": "less_than_equal", "loc": ["body", "amount"], "msg": "Input should be less than or equal to 14", "input": b["amount"], "ctx": {"le": 14}}]))),
        Some(n) => n,
    };
    let (store, a) = need_user(&st, &h).await?;
    let acct = a.clone();
    let (doc, before) = cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| { let bf = cx::apply_boost(d, &acct, amount)?; Ok((d.clone(), bf)) }).await.map_err(ce)?;
    let mut view = cx::summary(&st.cfg, &store, &doc, Some(&a));
    let level = doc["boost_level"].as_i64().unwrap_or(0);
    view["leveled_up"] = json!(level > before);
    view["previous_level"] = json!(before);
    hub(&st).community(&cid).await;
    if level > before {
        hub(&st).boost_say(&cid, doc["name"].as_str().unwrap_or("Topluluk"), level, doc["boost_count"].as_i64().unwrap_or(0)).await;
    }
    Ok(Json(view))
}

async fn add_bot(State(st): State<AppState>, Path(cid): Path<String>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let mut errs = vec![];
    let name = field(&b, "name", 1, 32, None).map_err(|e| errs.push(e)).unwrap_or_default();
    let role = field(&b, "role", 0, 48, Some("")).map_err(|e| errs.push(e)).unwrap_or_default();
    let prompt = field(&b, "prompt", 0, 2000, Some("")).map_err(|e| errs.push(e)).unwrap_or_default();
    if !errs.is_empty() { return Err(json_err(422, Value::Array(errs))); }
    let a = me(&st, &h).await?;
    let bot = cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::add_bot(d, &a, &name, &role, &prompt)).await.map_err(ce)?;
    hub(&st).community(&cid).await;
    Ok(Json(bot))
}

async fn del_bot(State(st): State<AppState>, Path((cid, bid)): Path<(String, String)>, h: HeaderMap) -> Res {
    let a = me(&st, &h).await?;
    cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::remove_bot(d, &a, &bid)).await.map_err(ce)?;
    hub(&st).community(&cid).await;
    Ok(Json(json!({"ok": true})))
}

async fn delete_community(State(st): State<AppState>, Path(cid): Path<String>, h: HeaderMap) -> Res {
    let a = me(&st, &h).await?;
    cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::delete(d, &a)).await.map_err(ce)?;
    hub(&st).community(&cid).await;
    Ok(Json(json!({"deleted": true})))
}

async fn read(State(st): State<AppState>, Path(cid): Path<String>, h: HeaderMap) -> Res {
    let (store, a) = (st.users.load().await.map_err(|e| json_err(500, json!(e)))?, ());
    let _ = a;
    let a = auth::effective_account(&st.cfg, &store, &h).ok_or_else(|| json_err(401, json!("Oturum yok.")))?;
    let docs = cx::all(&st.cfg, st.db.as_deref()).await.map_err(|e| json_err(500, json!(e)))?;
    let doc = docs.iter().find(|d| d["id"].as_str() == Some(&cid)).ok_or_else(|| json_err(404, json!("Topluluk bulunamadı.")))?;
    let office = if cid == cx::DEFAULT_ID { cx::office_channels(st.db.as_deref().expect("db")).await.map_err(|e| json_err(500, json!(e)))? } else { vec![] };
    let installed = crate::bots::installed_view(&st.store, doc).await.unwrap_or_default();
    cx::detail(&st.cfg, &store, doc, &a, office, installed).map(Json).map_err(ce)
}

// ---- Kanallar (yalnız topluluk kanalları; ana topluluk ofis veritabanında → Python) ----

fn ranged(b: &Value, n: &str, lo: i64, hi: i64) -> Result<Option<i64>, Response> {
    let v = opt_int(b, n)?;
    if let Some(x) = v {
        if x < lo { return Err(json_err(422, json!([{"type": "greater_than_equal", "loc": ["body", n], "msg": format!("Input should be greater than or equal to {lo}"), "input": b[n], "ctx": {"ge": lo}}]))); }
        if x > hi { return Err(json_err(422, json!([{"type": "less_than_equal", "loc": ["body", n], "msg": format!("Input should be less than or equal to {hi}"), "input": b[n], "ctx": {"le": hi}}]))); }
    }
    Ok(v)
}

fn flag(b: &Value, n: &str) -> Result<Option<bool>, Response> {
    let mut errs = vec![];
    let v = opt_bool(b, n, &mut errs);
    if errs.is_empty() { Ok(v) } else { Err(json_err(422, Value::Array(errs))) }
}

fn new_channel(b: &Value) -> Result<cx::NewChannel, Response> {
    let mut errs = vec![];
    let name = field(b, "name", 1, 40, None).map_err(|e| errs.push(e)).unwrap_or_default();
    let kind = field(b, "kind", 0, usize::MAX, Some("text")).map_err(|e| errs.push(e)).unwrap_or_default();
    let cat = field(b, "category_id", 0, 24, Some("")).map_err(|e| errs.push(e)).unwrap_or_default();
    if !errs.is_empty() { return Err(json_err(422, Value::Array(errs))); }
    let max_users = ranged(b, "max_users", 0, 99)?;
    let user_limit = ranged(b, "user_limit", 0, 99)?;
    let locked = flag(b, "is_locked")?;
    let private = flag(b, "is_private")?;
    Ok(cx::NewChannel {
        name, kind, category_id: Some(cat).filter(|c| !c.is_empty()), max_users: max_users.or(user_limit), is_locked: locked.or(private),
        allowed_roles: str_list(b, "allowed_roles")?, bitrate: opt_int(b, "bitrate")?, is_stage: flag(b, "is_stage")?,
        is_temp_generator: flag(b, "is_temp_generator")?, chat_enabled: flag(b, "chat_enabled")?, ..Default::default()
    })
}

fn is_default(cid: &str) -> bool { cid == cx::DEFAULT_ID }

async fn emit(st: &AppState, event: &str, cid: &str, row: &Value, renamed: bool, access: bool, office: bool) {
    if office { hub(st).channel_office(event, row, renamed, access).await } else { hub(st).channel(event, cid, row, renamed, access).await }
}

async fn create_office(State(st): State<AppState>, req: Request) -> Res { add_default(st, req, true).await }

async fn add_default(st: AppState, req: Request, office: bool) -> Res {
    let (h, _, b) = read_body(req).await?;
    let a = new_channel(&b)?;
    let acc = me(&st, &h).await?;
    let row = cx::office_add(&st.cfg, st.db.as_deref().expect("db"), &acc, &a).await.map_err(ce)?;
    emit(&st, "created", cx::DEFAULT_ID, &row, false, false, office).await;
    Ok(Json(row))
}

async fn add_ch(State(st): State<AppState>, Path(cid): Path<String>, req: Request) -> Res {
    if is_default(&cid) { return add_default(st, req, false).await; }
    let (h, _, b) = read_body(req).await?;
    let a = new_channel(&b)?;
    let acc = me(&st, &h).await?;
    let row = cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::add_channel(d, &acc, &a)).await.map_err(ce)?;
    hub(&st).channel("created", &cid, &row, false, false).await;
    Ok(Json(row))
}

async fn spawn(st: AppState, cid: String, name: String, h: HeaderMap, office: bool) -> Res {
    let acc = me(&st, &h).await?;
    let row = if is_default(&cid) { cx::office_spawn(&st.cfg, st.db.as_deref().expect("db"), &acc, &name).await.map_err(ce)? }
        else { cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::spawn_temp(d, &acc, &name)).await.map_err(ce)? };
    emit(&st, "spawned", &cid, &row, false, false, office && is_default(&cid)).await;
    Ok(Json(row))
}

async fn spawn_ch(State(st): State<AppState>, Path((cid, name)): Path<(String, String)>, req: Request) -> Res {
    spawn(st, cid, name, req.headers().clone(), false).await
}

async fn spawn_ch_key(State(st): State<AppState>, Path(key): Path<String>, req: Request) -> Res {
    let (cid, name) = cx::split_channel_key(&key);
    spawn(st, cid, name, req.headers().clone(), true).await
}

async fn remove(st: AppState, cid: String, name: String, h: HeaderMap, office: bool) -> Result<Value, Response> {
    let acc = me(&st, &h).await?;
    let row = if is_default(&cid) { cx::office_remove(&st.cfg, st.db.as_deref().expect("db"), &acc, &name).await.map_err(ce)? } else {
        let row = cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::remove_channel(d, &acc, &name)).await.map_err(ce)?;
        cx::delete_channel_messages(st.db.as_deref(), s_(&row, "key")).await;
        row
    };
    emit(&st, "removed", &cid, &row, false, false, office && is_default(&cid)).await;
    Ok(row)
}

async fn del_ch(State(st): State<AppState>, Path((cid, name)): Path<(String, String)>, req: Request) -> Res {
    let h = req.headers().clone();
    remove(st, cid, name, h, false).await?;
    Ok(Json(json!({"deleted": true})))
}

async fn del_ch_key(State(st): State<AppState>, Path(key): Path<String>, req: Request) -> Res {
    let (cid, name) = cx::split_channel_key(&key);
    let h = req.headers().clone();
    let row = remove(st, cid, name, h, true).await?;
    Ok(Json(json!({"deleted": true, "key": row["key"]})))
}

async fn patch_ch(State(st): State<AppState>, Path(key): Path<String>, req: Request) -> Res {
    let (cid, name) = cx::split_channel_key(&key);
    let (h, _, b) = read_body(req).await?;
    let label = match b.get("label") { None | Some(Value::Null) => None, _ => Some(field(&b, "label", 1, 64, None).map_err(|e| json_err(422, json!([e])))?) };
    let max_users = ranged(&b, "max_users", 0, 99)?;
    let user_limit = ranged(&b, "user_limit", 0, 99)?;
    let mut errs = vec![];
    let category = opt_str(&b, "category_id", 24, &mut errs);
    if !errs.is_empty() { return Err(json_err(422, Value::Array(errs))); }
    let p = cx::ChPatch {
        label, is_locked: flag(&b, "is_locked")?, allowed_roles: str_list(&b, "allowed_roles")?, max_users: max_users.or(user_limit), category_id: category,
        bitrate: opt_int(&b, "bitrate")?, is_stage: flag(&b, "is_stage")?, is_temp_generator: flag(&b, "is_temp_generator")?, chat_enabled: flag(&b, "chat_enabled")?,
    };
    let access = p.is_locked.is_some() || p.allowed_roles.is_some() || max_users.is_some() || user_limit.is_some() || p.bitrate.is_some()
        || p.is_stage.is_some() || p.is_temp_generator.is_some() || p.chat_enabled.is_some() || p.category_id.is_some();
    let renamed = p.label.is_some();
    let acc = me(&st, &h).await?;
    let row = if is_default(&cid) { cx::office_patch(&st.cfg, st.db.as_deref().expect("db"), &acc, &name, &p).await.map_err(ce)? }
        else { cx::edit(&st.cfg, st.db.as_deref(), &cid, move |d| cx::patch_channel(d, &acc, &name, &p)).await.map_err(ce)? };
    emit(&st, "patched", &cid, &row, renamed, access, is_default(&cid)).await;
    Ok(Json(row))
}
