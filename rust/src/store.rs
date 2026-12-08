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
}
