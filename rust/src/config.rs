//! Ortam değişkenleri (`config.py` eşdeğeri).
use std::path::PathBuf;

#[derive(Clone, Debug, Default)]
pub struct Config {
    pub bind: String,
    /// Henüz taşınmamış rotaların gittiği Python (FastAPI) sunucusu.
    pub upstream: String,
    pub root: PathBuf,
    /// Boş ise dosya (JSON) arka ucu, doluysa PostgreSQL.
    pub database_url: String,
    pub admin_username: String,
    pub admin_password: String,
    pub session_secret: String,
    pub team_invite_code: String,
    /// Python hub köprüsü için ortak sır. Boşsa hub'a bağlı uçlar (social) Python'da kalır.
    pub internal_token: String,
}

impl Config {
    pub fn from_env() -> Self {
        let get = |k: &str, d: &str| std::env::var(k).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).unwrap_or_else(|| d.into());
        Config {
            bind: get("RUST_BIND", "0.0.0.0:8080"),
            upstream: get("PYTHON_UPSTREAM", "http://127.0.0.1:8000").trim_end_matches('/').to_string(),
            root: PathBuf::from(get("APP_ROOT", "..")),
            database_url: get("DATABASE_URL", ""),
            admin_username: get("ADMIN_USERNAME", ""),
            admin_password: get("ADMIN_PASSWORD", ""),
            session_secret: get("SESSION_SECRET", ""),
            team_invite_code: get("TEAM_INVITE_CODE", "BCD-2026"),
            internal_token: get("INTERNAL_TOKEN", ""),
        }
    }

    /// İki değer de doluysa kimlik doğrulama açıktır (`config.admin_credentials`).
    pub fn admin_credentials(&self) -> Option<(&str, &str)> {
        (!self.admin_username.is_empty() && !self.admin_password.is_empty())
            .then_some((self.admin_username.as_str(), self.admin_password.as_str()))
    }
}
