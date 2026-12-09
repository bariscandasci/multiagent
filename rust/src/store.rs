//! Belge deposu: `tools/json_store.py` ile aynı sözleşme.
//! Dosya arka ucu `data/<ad>.json`, Postgres arka ucu `documents(key, body)` kullanır
//! (anahtar: `<üst klasör>/<dosya>`, ör. `data/destek_talepleri.json`).
use serde_json::Value;
use std::path::PathBuf;
use tokio::sync::Mutex;

pub enum Store {
    File { dir: PathBuf, lock: Mutex<()> },
    Pg { pool: sqlx::PgPool, lock: Mutex<()> },
}

impl Store {
    pub fn file(data_dir: PathBuf) -> Self {
        Store::File { dir: data_dir, lock: Mutex::new(()) }
    }

    pub async fn pg(url: &str) -> Result<Self, sqlx::Error> {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .max_connections(5)
            .acquire_timeout(std::time::Duration::from_secs(10))
            .connect(url)
            .await?;
        Ok(Store::Pg { pool, lock: Mutex::new(()) })
    }

    /// Okuma-değiştirme-yazma tek kilit altında yapılır (Python'daki json_lock gibi).
    pub async fn update<T>(&self, name: &str, f: impl FnOnce(&mut Value) -> T) -> Result<T, String> {
        match self {
            Store::File { dir, lock } => {
                let _g = lock.lock().await;
                let path = dir.join(name);
                let mut doc = match tokio::fs::read_to_string(&path).await {
                    Ok(s) => serde_json::from_str(&s).map_err(|e| e.to_string())?,
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Value::Null,
                    Err(e) => return Err(e.to_string()),
                };
                let out = f(&mut doc);
                tokio::fs::create_dir_all(dir).await.map_err(|e| e.to_string())?;
                let tmp = dir.join(format!(".{name}.tmp"));
                let blob = serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())? + "\n";
                tokio::fs::write(&tmp, blob).await.map_err(|e| e.to_string())?;
                tokio::fs::rename(&tmp, &path).await.map_err(|e| e.to_string())?;
                Ok(out)
            }
            Store::Pg { pool, lock } => {
                let _g = lock.lock().await;
                let key = format!("data/{name}");
                let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
                let row: Option<(Value,)> = sqlx::query_as("select body from documents where key = $1 for update")
                    .bind(&key)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(|e| e.to_string())?;
                let mut doc = row.map(|r| r.0).unwrap_or(Value::Null);
                let out = f(&mut doc);
                sqlx::query(
                    "insert into documents (key, body, updated_at) values ($1, $2, now()) \
                     on conflict (key) do update set body = excluded.body, updated_at = now()",
                )
                .bind(&key)
                .bind(&doc)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
                tx.commit().await.map_err(|e| e.to_string())?;
                Ok(out)
            }
        }
    }

    pub async fn read(&self, name: &str) -> Result<Value, String> {
        match self {
            Store::File { dir, .. } => match tokio::fs::read_to_string(dir.join(name)).await {
                Ok(s) => serde_json::from_str(&s).map_err(|e| e.to_string()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Value::Null),
                Err(e) => Err(e.to_string()),
            },
            Store::Pg { pool, .. } => {
                let row: Option<(Value,)> = sqlx::query_as("select body from documents where key = $1")
                    .bind(format!("data/{name}"))
                    .fetch_optional(pool)
                    .await
                    .map_err(|e| e.to_string())?;
                Ok(row.map(|r| r.0).unwrap_or(Value::Null))
            }
        }
    }

    /// Ek meta belgesi (`tools/attachments.py`: dosya `data/ekler/<id>.json`, Postgres anahtarı `ekler/<id>.json`).
    pub async fn attachment(&self, id: &str) -> Result<Option<Value>, String> {
        let ok = id.strip_prefix("att-").map(|h| h.len() == 24 && h.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f'))).unwrap_or(false);
        if !ok { return Ok(None); }
        let v = match self {
            Store::File { dir, .. } => match tokio::fs::read_to_string(dir.join("ekler").join(format!("{id}.json"))).await {
                Ok(s) => serde_json::from_str(&s).map_err(|e| e.to_string())?,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Value::Null,
                Err(e) => return Err(e.to_string()),
            },
            Store::Pg { pool, .. } => {
                let row: Option<(Value,)> = sqlx::query_as("select body from documents where key = $1").bind(format!("ekler/{id}.json")).fetch_optional(pool).await.map_err(|e| e.to_string())?;
                row.map(|r| r.0).unwrap_or(Value::Null)
            }
        };
        Ok(v.is_object().then_some(v))
    }

    /// `desktop-app/game_catalog.json` (Python `read_json(CATALOG_PATH)`): dosya `<kök>/desktop-app/…`, Postgres anahtarı `desktop-app/game_catalog.json`.
    pub async fn game_catalog(&self) -> Result<Value, String> {
        let v = match self {
            Store::File { dir, .. } => match tokio::fs::read_to_string(dir.parent().unwrap_or(dir).join("desktop-app").join("game_catalog.json")).await {
                Ok(s) => serde_json::from_str(&s).map_err(|e| e.to_string())?,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Value::Null,
                Err(e) => return Err(e.to_string()),
            },
            Store::Pg { pool, .. } => {
                let row: Option<(Value,)> = sqlx::query_as("select body from documents where key = 'desktop-app/game_catalog.json'").fetch_optional(pool).await.map_err(|e| e.to_string())?;
                row.map(|r| r.0).unwrap_or(Value::Null)
            }
        };
        Ok(if v.get("games").map(Value::is_array).unwrap_or(false) { v } else { serde_json::json!({"version": 1, "games": []}) })
    }

    /// `tools.json_store.list_json`: klasördeki belgeler (ad, içerik), eskiden yeniye.
    /// Dosya: `<data>/<klasör>/*.json` (mtime); Postgres: `documents` anahtarı `<klasör>/<ad>.json`.
    pub async fn list(&self, folder: &str) -> Result<Vec<(String, Value)>, String> {
        match self {
            Store::File { dir, .. } => {
                let Ok(rd) = std::fs::read_dir(dir.join(folder)) else { return Ok(vec![]) };
                let mut found: Vec<(std::time::SystemTime, String, Value)> = rd.filter_map(|e| e.ok()).filter_map(|e| {
                    let p = e.path();
                    if p.extension().and_then(|x| x.to_str()) != Some("json") { return None; }
                    let v: Value = serde_json::from_str(&std::fs::read_to_string(&p).ok()?).ok()?;
                    Some((e.metadata().ok()?.modified().ok()?, p.file_stem()?.to_string_lossy().to_string(), v))
                }).collect();
                found.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));
                Ok(found.into_iter().map(|(_, n, v)| (n, v)).collect())
            }
            Store::Pg { pool, .. } => {
                let like = format!("{}/%", folder.replace('%', "\\%").replace('_', "\\_"));
                let rows: Vec<(String, Value)> = sqlx::query_as("select key, body from documents where key like $1 order by updated_at, key")
                    .bind(like).fetch_all(pool).await.map_err(|e| e.to_string())?;
                Ok(rows.into_iter().map(|(k, v)| (k.split_once('/').map(|x| x.1).unwrap_or(&k).trim_end_matches(".json").to_string(), v)).collect())
            }
        }
    }
}
