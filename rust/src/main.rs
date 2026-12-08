use bcd_server::{db::Db, hub::Hub, app, config::Config, store::Store, users::{Backend, Users}, AppState};
use std::sync::Arc;

#[tokio::main]
async fn main() {
    let _ = dotenvy::from_path(std::env::var("APP_ROOT").unwrap_or_else(|_| "..".into()) + "/.env");
    tracing_subscriber::fmt::init();
    let cfg = Config::from_env();
    let (store, users) = if cfg.database_url.is_empty() {
        (Store::file(cfg.root.join("data")), Users::new(Backend::File(cfg.root.join("data").join("kullanicilar.json"))))
    } else {
        let s = Store::pg(&cfg.database_url).await.expect("PostgreSQL bağlantısı kurulamadı");
        let pool = match &s { Store::Pg { pool, .. } => pool.clone(), _ => unreachable!() };
        (s, Users::new(Backend::Pg(pool)))
    };
    let http = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap();
    let bind = cfg.bind.clone();
    // Hub köprüsü (INTERNAL_TOKEN) yoksa social Python'da kalır.
    let (db, hub) = if cfg.internal_token.is_empty() {
        (None, None)
    } else {
        let db = Db::connect(&cfg.database_url, &cfg.root).await.expect("ofis veritabanı açılamadı");
        (Some(Arc::new(db)), Some(Arc::new(Hub::new(http.clone(), &cfg.upstream, &cfg.internal_token))))
    };
    // HUB_LINK=1: istemci WebSocket'leri tek çoğullanmış hat üzerinden hub'a taşınır (varsayılan: bağlantı başına aktarım).
    if std::env::var("HUB_LINK").map(|v| v == "1").unwrap_or(false) { bcd_server::link::start(&cfg); }
    let state = AppState { cfg: Arc::new(cfg), store: Arc::new(store), users: Arc::new(users), http, db, hub };
    let listener = tokio::net::TcpListener::bind(&bind).await.expect("bind");
    tracing::info!("dinleniyor: {bind}");
    axum::serve(listener, app(state).into_make_service_with_connect_info::<std::net::SocketAddr>()).await.unwrap();
}
