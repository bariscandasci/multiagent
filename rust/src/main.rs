use bcd_server::{app, config::Config, store::Store, AppState};
use std::sync::Arc;

#[tokio::main]
async fn main() {
    let _ = dotenvy::from_path("../.env");
    tracing_subscriber::fmt::init();
    let cfg = Config::from_env();
    let store = if cfg.database_url.is_empty() {
        Store::file(cfg.root.join("data"))
    } else {
        Store::pg(&cfg.database_url).await.expect("PostgreSQL bağlantısı kurulamadı")
    };
    let http = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap();
    let bind = cfg.bind.clone();
    let state = AppState { cfg: Arc::new(cfg), store: Arc::new(store), http };
    let listener = tokio::net::TcpListener::bind(&bind).await.expect("bind");
    tracing::info!("dinleniyor: {bind}");
    axum::serve(listener, app(state)).await.unwrap();
}
