//! `/api/communities` (liste) ve `/api/communities/discover`. Diğer uçlar Python'a gider.
use crate::{auth, communities as cx, proxy::forward as fb, routes::auth::json_err, AppState};
use axum::{extract::State, http::HeaderMap, response::Response, routing::get, Json, Router};
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/communities", get(list).fallback(fb))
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
