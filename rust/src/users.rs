//! Kullanıcı kaydı okuyucusu (`api/auth.load_store`). Yazma Python'da kalır; bu yüzden
//! önbellek damga (`stamp`) ile doğrulanır; TTL yalnız üst sınırdır.
use serde_json::{json, Map, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const TTL: Duration = Duration::from_secs(30);

pub enum Backend {
    File(PathBuf),
    Pg(sqlx::PgPool),
}

pub struct Users {
    backend: Backend,
    cache: Mutex<Option<(Instant, String, Value)>>,
}

/// Yazma hatası: HTTP durumu + ileti (`api.auth.AuthError`).
#[derive(Debug)]
pub struct AuthError(pub u16, pub String);

impl Users {
    pub fn file_path(&self) -> Option<&PathBuf> {
        match &self.backend { Backend::File(p) => Some(p), _ => None }
    }

    /// Yazma yalnız dosya arka ucunda Rust'tadır; Postgres'te Python yazar (bkz. routes::auth).
    pub fn writable(&self) -> bool {
        self.file_path().is_some()
    }

    /// Kilit altında (Python ile ortak `flock`) taze okuma → değiştirme → atomik yazma.
    pub async fn edit<T: Send + 'static>(
        self: &std::sync::Arc<Self>,
        f: impl FnOnce(&mut Value) -> Result<T, AuthError> + Send + 'static,
    ) -> Result<T, AuthError> {
        let me = self.clone();
        tokio::task::spawn_blocking(move || me.edit_blocking(f))
            .await
            .map_err(|e| AuthError(500, e.to_string()))?
    }

    fn edit_blocking<T>(&self, f: impl FnOnce(&mut Value) -> Result<T, AuthError>) -> Result<T, AuthError> {
        use std::io::Write;
        let io = |e: std::io::Error| AuthError(500, format!("Kullanıcı kaydı yazılamadı: {e}"));
        let path = self.file_path().ok_or_else(|| AuthError(500, "Dosya arka ucu yok.".into()))?;
        let dir = path.parent().unwrap_or_else(|| std::path::Path::new("."));
        std::fs::create_dir_all(dir).map_err(io)?;
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let lock = std::fs::OpenOptions::new().create(true).append(true).read(true).open(dir.join(format!(".{name}.lock"))).map_err(io)?;
        lock.lock().map_err(io)?;
        let current = match std::fs::read_to_string(path) {
            Ok(t) => serde_json::from_str(&t).map_err(|_| AuthError(500, "Kullanıcı kaydı okunamadı.".into()))?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Value::Null,
            Err(_) => return Err(AuthError(500, "Kullanıcı kaydı okunamadı.".into())),
        };
        let mut store = normalize(current);
        let out = f(&mut store)?;
        let tmp = dir.join(format!(".{name}.rs.tmp"));
        let mut file = std::fs::File::create(&tmp).map_err(io)?;
        file.write_all((serde_json::to_string_pretty(&store).unwrap() + "\n").as_bytes()).map_err(io)?;
        file.sync_all().map_err(io)?;
        std::fs::rename(&tmp, path).map_err(io)?;
        *self.cache.lock().unwrap() = None;
        Ok(out)
    }

    pub fn new(backend: Backend) -> Self {
        Users { backend, cache: Mutex::new(None) }
    }

    pub async fn load(&self) -> Result<Value, String> {
        let stamp = self.stamp().await;
        if let Some((at, st, v)) = &*self.cache.lock().unwrap() {
            if at.elapsed() < TTL && *st == stamp {
                return Ok(v.clone());
            }
        }
        let v = normalize(self.read().await?);
        *self.cache.lock().unwrap() = Some((Instant::now(), stamp, v.clone()));
        Ok(v)
    }

    /// Başka süreç (Python) yazdıysa önbellek hemen geçersiz olsun: dosyada mtime+boyut,
    /// Postgres'te `app_settings` içindeki `doc:users` satırının `updated_at` değeri (her kayıtta yenilenir).
    async fn stamp(&self) -> String {
        match &self.backend {
            Backend::File(p) => std::fs::metadata(p).ok()
                .and_then(|m| Some(format!("{:?}/{}", m.modified().ok()?, m.len()))).unwrap_or_default(),
            Backend::Pg(pool) => sqlx::query_as::<_, (String,)>(
                "select to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') from app_settings where key = 'doc:users'")
                .fetch_optional(pool).await.ok().flatten().map(|r| r.0).unwrap_or_default(),
        }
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

pub fn normalize(v: Value) -> Value {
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
