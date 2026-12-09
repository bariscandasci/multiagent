pub mod feed;
pub mod auth;
pub mod communities;
pub mod bots;
pub mod channel_meta;
pub mod config;
pub mod db;
pub mod hub;
pub mod link;
pub mod proxy;
pub mod routes;
pub mod session;
pub mod social;
pub mod store;
pub mod metrics;
pub mod universities;
pub mod users;
pub mod ws;

use axum::{routing::get, Json, Router};
use std::sync::Arc;

#[derive(Clone)]
pub struct AppState {
    pub cfg: Arc<config::Config>,
    pub store: Arc<store::Store>,
    pub users: Arc<users::Users>,
    pub http: reqwest::Client,
    /// social için gerekli: ofis veritabanı ve Python hub köprüsü (INTERNAL_TOKEN doluyken).
    pub db: Option<Arc<db::Db>>,
    pub hub: Option<Arc<hub::Hub>>,
}

/// Önce Rust'a taşınmış rotalar, geri kalan her şey Python'a (fallback).
pub fn app(state: AppState) -> Router {
    let social = state.db.is_some() && state.hub.is_some();
    let writable = state.users.writable();
    let mut app = Router::new()
        .route("/rust/health", get(move || async move { Json(serde_json::json!({"status": "ok", "backend": "rust", "social": social, "account_write": writable, "hub_link": link::get().is_some()})) }))
        .route("/rust/metrics", get(|| async { Json(metrics::snapshot()) }))
        .merge(routes::account::router(state.users.writable()))
        .merge(routes::connections::read_router())
        .merge(if state.users.writable() { routes::connections::write_router() } else { axum::Router::new() })
        .route("/ws/office", get(ws::office))
        .merge(routes::auth::router(state.users.writable()))
        .merge(if state.users.writable() && state.hub.is_some() { routes::account_write::profile_router() } else { axum::Router::new() })
        .merge(routes::support::router());
    if social {
        app = app.merge(routes::social::router()).merge(routes::communities::router()).merge(routes::communities::write_router()).merge(routes::channel_meta::router()).merge(routes::bots::router()).merge(routes::card::router()).merge(routes::feed::router()).merge(routes::universities::router());
    }
    app.route_layer(axum::middleware::from_fn_with_state(state.clone(), gate)).fallback(proxy::forward).with_state(state)
}

/// Python `AdminAuthMiddleware` eşleniği: oturumsuz istek yanıtı (giriş sayfası / düz metin 401) Python'dan gelsin diye ona aktarılır.
const PUBLIC: [&str; 6] = ["/api/auth/login", "/api/auth/register", "/api/auth/me", "/rust/health", "/rust/metrics", "/ws/office"];

async fn gate(axum::extract::State(st): axum::extract::State<AppState>, req: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    if PUBLIC.contains(&req.uri().path()) || st.cfg.admin_credentials().is_none() { return next.run(req).await; }
    let known = match st.users.load().await {
        Ok(store) => auth::identity(&st.cfg, &store, req.headers()).is_some(),
        Err(_) => true, // depo okunamadı: asıl uç kendi hatasını döner
    };
    if known { next.run(req).await } else { proxy::forward(axum::extract::State(st), req).await }
}
