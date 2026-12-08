//! Kullanıcı kaydı okuyucusu (`api/auth.load_store`). Yazma Python'da kalır; bu yüzden
//! önbellek kısa tutulur (iptal edilen oturum en geç `TTL` sonra Rust'ta da kapanır).
use serde_json::{json, Map, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const TTL: Duration = Duration::from_secs(2);

pub enum Backend {
    File(PathBuf),
    Pg(sqlx::PgPool),
}

pub struct Users {
    backend: Backend,
    cache: Mutex<Option<(Instant, Value)>>,
}

impl Users {
    pub fn new(backend: Backend) -> Self {
        Users { backend, cache: Mutex::new(None) }
    }

    pub async fn load(&self) -> Result<Value, String> {
        if let Some((at, v)) = &*self.cache.lock().unwrap() {
            if at.elapsed() < TTL {
                return Ok(v.clone());
            }
        }
        let v = normalize(self.read().await?);
        *self.cache.lock().unwrap() = Some((Instant::now(), v.clone()));
        Ok(v)
    }

    async fn read(&self) -> Result<Value, String> {
        match &self.backend {
            Backend::File(path) => match tokio::fs::read_to_string(path).await {
                Ok(s) => serde_json::from_str(&s).map_err(|e| e.to_string()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Value::Null),
                Err(e) => Err(e.to_string()),
            },
            Backend::Pg(pool) => {
                let meta: Option<(Value,)> = sqlx::query_as("select value from app_settings where key = 'doc:users'")
                    .fetch_optional(pool).await.map_err(|e| e.to_string())?;
                let mut doc = match meta.map(|m| m.0) {
                    Some(Value::Object(m)) => m,
                    _ => Map::new(),
                };
                doc.remove("__lists__");
                let rows: Vec<(Option<String>, Option<String>, Option<String>, Option<String>, Option<String>, Option<bool>, Option<String>, Value)> =
                    sqlx::query_as(
                        "select username, name, title, password_hash, role, disabled, \
                         to_char(created_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"+00:00\"'), extra \
                         from app_users order by position",
                    )
                    .fetch_all(pool).await.map_err(|e| e.to_string())?;
                let users: Vec<Value> = rows.into_iter().map(|(u, n, t, p, r, d, c, extra)| {
                    let mut item = match extra { Value::Object(m) => m, _ => Map::new() };
                    for (k, v) in [("username", u), ("name", n), ("title", t), ("password_hash", p), ("role", r), ("created_at", c)] {
                        if let Some(v) = v { item.insert(k.into(), Value::String(v)); }
                    }
                    if let Some(d) = d { item.insert("disabled".into(), Value::Bool(d)); }
                    Value::Object(item)
                }).collect();
                doc.insert("users".into(), Value::Array(users));
                Ok(Value::Object(doc))
            }
        }
    }
}

fn normalize(v: Value) -> Value {
    let mut m = match v { Value::Object(m) => m, _ => Map::new() };
    m.entry("invite_code").or_insert_with(|| json!(""));
    if !m.get("founder").map(Value::is_object).unwrap_or(false) {
        m.insert("founder".into(), json!({"name": "Barış Can Daşcı", "title": "Kurucu (Admin)"}));
    }
    if !m.get("users").map(Value::is_array).unwrap_or(false) {
        m.insert("users".into(), json!([]));
    }
    Value::Object(m)
}

pub fn fold(s: &str) -> String {
    s.to_lowercase()
}

pub fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

pub fn find_user<'a>(store: &'a Value, username: &str) -> Option<&'a Value> {
    let wanted = fold(username.trim());
    if wanted.is_empty() { return None; }
    store["users"].as_array()?.iter().find(|u| u.is_object() && fold(s(u, "username")) == wanted)
}
