pub mod auth;
pub mod config;
pub mod proxy;
pub mod routes;
pub mod store;

use axum::{routing::get, Json, Router};
use std::sync::Arc;

#[derive(Clone)]
pub struct AppState {
    pub cfg: Arc<config::Config>,
    pub store: Arc<store::Store>,
    pub http: reqwest::Client,
}

/// Önce Rust'a taşınmış rotalar, geri kalan her şey Python'a (fallback).
pub fn app(state: AppState) -> Router {
    Router::new()
        .route("/rust/health", get(|| async { Json(serde_json::json!({"status": "ok", "backend": "rust"})) }))
        .merge(routes::support::router())
        .fallback(proxy::forward)
        .with_state(state)
}
