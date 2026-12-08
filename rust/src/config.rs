//! Ortam değişkenleri (`config.py` eşdeğeri).
use std::path::PathBuf;

#[derive(Clone, Debug)]
pub struct Config {
    pub bind: String,
    /// Henüz taşınmamış rotaların gittiği Python (FastAPI) sunucusu.
    pub upstream: String,
    pub root: PathBuf,
    /// Boş ise dosya (JSON) arka ucu, doluysa PostgreSQL.
    pub database_url: String,
}

impl Config {
    pub fn from_env() -> Self {
        let get = |k: &str, d: &str| std::env::var(k).ok().filter(|v| !v.trim().is_empty()).unwrap_or_else(|| d.into());
        let root = PathBuf::from(get("APP_ROOT", ".."));
        Config {
            bind: get("RUST_BIND", "0.0.0.0:8080"),
            upstream: get("PYTHON_UPSTREAM", "http://127.0.0.1:8000").trim_end_matches('/').to_string(),
            root,
            database_url: get("DATABASE_URL", "").trim().to_string(),
        }
    }
}
