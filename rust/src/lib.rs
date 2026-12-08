pub mod auth;
pub mod config;
pub mod proxy;
pub mod routes;
pub mod session;
pub mod store;
pub mod users;

use axum::{routing::get, Json, Router};
use std::sync::Arc;

#[derive(Clone)]
pub struct AppState {
    pub cfg: Arc<config::Config>,
    pub store: Arc<store::Store>,
    pub users: Arc<users::Users>,
    pub http: reqwest::Client,
}

/// Önce Rust'a taşınmış rotalar, geri kalan her şey Python'a (fallback).
pub fn app(state: AppState) -> Router {
    Router::new()
        .route("/rust/health", get(|| async { Json(serde_json::json!({"status": "ok", "backend": "rust"})) }))
        .merge(routes::account::router(state.users.writable()))
        .merge(routes::auth::router(state.users.writable()))
        .merge(routes::support::router())
        .fallback(proxy::forward)
        .with_state(state)
}
