//! `/api/auth/*`: login, register, logout, me.
use crate::{
    auth, routes::account::public_extras,
    session::{self, RegisterIn, MAX_AGE_SECS},
    users::AuthError,
    AppState,
};
use axum::{
    body::to_bytes,
    extract::{ConnectInfo, Request, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use std::net::SocketAddr;

/// `writable`: dosya arka ucu. Postgres'te giriş/kayıt/çıkış Python'da kalır.
pub fn router(writable: bool) -> Router<AppState> {
    let mut r = Router::new().route("/api/auth/me", get(me).fallback(crate::proxy::forward));
    if writable {
        r = r
            .route("/api/auth/login", post(login))
            .route("/api/auth/register", post(register))
            .route("/api/auth/logout", post(logout));
    }
    r
}

pub fn json_err(code: u16, detail: Value) -> Response {
    (StatusCode::from_u16(code).unwrap(), Json(json!({ "detail": detail }))).into_response()
}

pub fn auth_err(e: AuthError) -> Response {
    json_err(e.0, json!(e.1))
}

pub fn https(h: &HeaderMap) -> bool {
    h.get("x-forwarded-proto").and_then(|v| v.to_str().ok()).map(|v| v.split(',').next().unwrap_or("").trim() == "https").unwrap_or(false)
}

pub fn cookie(token: &str, secure: bool) -> HeaderValue {
    let mut c = format!("{}={token}; HttpOnly; Max-Age={MAX_AGE_SECS}; Path=/; SameSite=lax", auth::COOKIE);
    if secure { c.push_str("; Secure"); }
    HeaderValue::from_str(&c).unwrap()
}

pub fn expired(secure: bool) -> HeaderValue {
    let mut c = format!("{}=\"\"; expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/; SameSite=lax", auth::COOKIE);
    if secure { c.push_str("; Secure"); }
    HeaderValue::from_str(&c).unwrap()
}

fn agent(h: &HeaderMap) -> String {
    h.get(header::USER_AGENT).and_then(|v| v.to_str().ok()).unwrap_or("").to_string()
}

/// FastAPI/pydantic 422 biçimi: alan uzunluğu ve tip denetimi.
pub fn field(body: &Value, name: &str, min: usize, max: usize, default: Option<&str>) -> Result<String, Value> {
    let loc = json!(["body", name]);
    match body.get(name) {
        None | Some(Value::Null) if default.is_some() => Ok(default.unwrap().into()),
        None => Err(json!({"type": "missing", "loc": loc, "msg": "Field required", "input": body})),
        Some(Value::String(t)) => {
            let n = t.chars().count();
            if n < min {
                Err(json!({"type": "string_too_short", "loc": loc, "msg": format!("String should have at least {min} character{}", if min == 1 { "" } else { "s" }), "input": t, "ctx": {"min_length": min}}))
            } else if n > max {
                Err(json!({"type": "string_too_long", "loc": loc, "msg": format!("String should have at most {max} characters"), "input": t, "ctx": {"max_length": max}}))
            } else { Ok(t.clone()) }
        }
        Some(v) => Err(json!({"type": "string_type", "loc": loc, "msg": "Input should be a valid string", "input": v})),
    }
}

pub async fn read_body(req: Request) -> Result<(HeaderMap, String, Value), Response> {
    let (parts, body) = req.into_parts();
    let ip = parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip().to_string()).unwrap_or_default();
    let bytes = to_bytes(body, 1 << 20).await.map_err(|_| json_err(422, json!("Gövde okunamadı.")))?;
    let v: Value = serde_json::from_slice(&bytes).map_err(|e| {
        json_err(422, json!([{"type": "json_invalid", "loc": ["body"], "msg": "JSON decode error", "input": {}, "ctx": {"error": e.to_string()}}]))
    })?;
    if !v.is_object() {
        return Err(json_err(422, json!([{"type": "model_attributes_type", "loc": ["body"], "msg": "Input should be a valid dictionary or object to extract fields from", "input": v}])));
    }
    Ok((parts.headers, ip, v))
}

fn forwarded_ip(h: &HeaderMap, peer: String) -> String {
    h.get("x-forwarded-for").and_then(|v| v.to_str().ok()).and_then(|v| v.split(',').next()).map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).unwrap_or(peer)
}

fn issued(i: session::Issued, h: &HeaderMap) -> Response {
    let mut resp = Json(session::public_account(&i)).into_response();
    resp.headers_mut().append(header::SET_COOKIE, cookie(&i.token, https(h)));
    resp
}

async fn login(State(st): State<AppState>, req: Request) -> Response {
    let (h, peer, b) = match read_body(req).await { Ok(x) => x, Err(r) => return r };
    let fields = (|| -> Result<_, Value> {
        let mut errs = vec![];
        let mut get = |n: &str, mn, mx, d| field(&b, n, mn, mx, d).map_err(|e| errs.push(e)).unwrap_or_default();
        let r = (get("username", 1, 64, None), get("password", 1, 128, None), get("otp", 0, 12, Some("")));
        if errs.is_empty() { Ok(r) } else { Err(Value::Array(errs)) }
    })();
    let (u, p, o) = match fields { Ok(f) => f, Err(e) => return json_err(422, e) };
    let ip = forwarded_ip(&h, peer);
    match session::login(&st.users, &st.cfg, u, p, o, agent(&h), ip).await {
        Ok(i) => issued(i, &h),
        Err(e) => auth_err(e),
    }
}

async fn register(State(st): State<AppState>, req: Request) -> Response {
    let (h, peer, b) = match read_body(req).await { Ok(x) => x, Err(r) => return r };
    let mut errs = vec![];
    let mut get = |n: &str, mn, mx, d| field(&b, n, mn, mx, d).map_err(|e| errs.push(e)).unwrap_or_default();
    let input = RegisterIn {
        invite_code: get("invite_code", 1, 64, None),
        name: get("name", 1, 80, None),
        title: get("title", 1, 80, None),
        username: get("username", 1, 32, None),
        password: get("password", 1, 128, None),
        r#ref: get("ref", 0, 32, Some("")),
    };
    if !errs.is_empty() { return json_err(422, Value::Array(errs)); }
    let ip = forwarded_ip(&h, peer);
    match session::register(&st.users, &st.cfg, input, agent(&h), ip).await {
        Ok(i) => issued(i, &h),
        Err(e) => auth_err(e),
    }
}

async fn logout(State(st): State<AppState>, h: HeaderMap) -> Response {
    let store = match st.users.load().await { Ok(s) => s, Err(e) => return json_err(500, json!(e)) };
    let account = auth::identity(&st.cfg, &store, &h);
    if let Err(e) = session::logout(&st.users, account).await { return auth_err(e); }
    let mut resp = Json(json!({"authenticated": false})).into_response();
    resp.headers_mut().append(header::SET_COOKIE, expired(https(&h)));
    resp
}

async fn me(State(st): State<AppState>, h: HeaderMap) -> Response {
    let store = match st.users.load().await { Ok(s) => s, Err(e) => return json_err(500, json!(e)) };
    match auth::identity(&st.cfg, &store, &h) {
        None => Json(json!({"authenticated": false, "auth_required": st.cfg.admin_credentials().is_some()})).into_response(),
        Some(a) => {
            let mut out = json!({
                "authenticated": true,
                "username": a["username"], "name": a["name"], "title": a["title"], "role": a["role"],
                "avatar": auth::clean_avatar(a["avatar"].as_str().unwrap_or("")),
                "style": auth::clean_style(&a["style"]),
            });
            if let (Some(o), Value::Object(x)) = (out.as_object_mut(), public_extras(&store, &a)) { o.extend(x); }
            Json(out).into_response()
        }
    }
}
