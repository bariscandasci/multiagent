//! Ofis veritabanı: `DATABASE_URL` boşsa SQLite (`data/bcd_ofis.db`), doluysa PostgreSQL.
//! SQL tek kez `$1` yer tutucularıyla yazılır; SQLite için `?1`'e çevrilir.
use serde_json::{json, Value};
use sqlx::{sqlite::{SqliteConnectOptions, SqlitePoolOptions}, postgres::{PgConnectOptions, PgPoolOptions}, Row};
use std::{path::Path, str::FromStr, time::Duration};

pub enum Arg {
    S(String),
    I(i64),
}
impl From<&str> for Arg { fn from(v: &str) -> Self { Arg::S(v.into()) } }
impl From<String> for Arg { fn from(v: String) -> Self { Arg::S(v) } }
impl From<i64> for Arg { fn from(v: i64) -> Self { Arg::I(v) } }

#[derive(Clone, Copy)]
pub enum Kind { S, I }

#[derive(Clone)]
pub enum Db {
    Pg(sqlx::PgPool),
    Lite(sqlx::SqlitePool),
}

const SQLITE_SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS friendships (
    user_a TEXT NOT NULL, user_b TEXT NOT NULL, requester TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT '', accepted_at TEXT,
    PRIMARY KEY (user_a, user_b)
);
CREATE TABLE IF NOT EXISTS direct_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, pair TEXT NOT NULL, sender TEXT NOT NULL, recipient TEXT NOT NULL,
    text TEXT NOT NULL, mid TEXT NOT NULL UNIQUE, at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS direct_messages_pair ON direct_messages (pair, id);
CREATE TABLE IF NOT EXISTS channels (
    name TEXT PRIMARY KEY, label TEXT NOT NULL, kind TEXT NOT NULL, is_locked INTEGER NOT NULL DEFAULT 0,
    allowed_roles TEXT NOT NULL DEFAULT '[]', max_users INTEGER NOT NULL DEFAULT 0, bitrate INTEGER NOT NULL DEFAULT 64,
    is_stage INTEGER NOT NULL DEFAULT 0, is_temp_generator INTEGER NOT NULL DEFAULT 0, is_temporary INTEGER NOT NULL DEFAULT 0,
    owner_id TEXT NOT NULL DEFAULT '', chat_enabled INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS social_posts (
    id TEXT PRIMARY KEY, author TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', topic TEXT NOT NULL DEFAULT '',
    media_url TEXT NOT NULL DEFAULT '', media_kind TEXT NOT NULL DEFAULT '', link_url TEXT NOT NULL DEFAULT '',
    invite_code TEXT NOT NULL DEFAULT '', community_id TEXT NOT NULL DEFAULT '', likes INTEGER NOT NULL DEFAULT 0,
    comments INTEGER NOT NULL DEFAULT 0, views INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT '', seed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS social_posts_created ON social_posts (created_at DESC);
CREATE INDEX IF NOT EXISTS social_posts_topic ON social_posts (topic, created_at DESC);
CREATE TABLE IF NOT EXISTS social_post_likes (
    post_id TEXT NOT NULL, username TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT '', PRIMARY KEY (post_id, username)
);
CREATE TABLE IF NOT EXISTS social_post_comments (
    id TEXT PRIMARY KEY, post_id TEXT NOT NULL, author TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS social_post_comments_post ON social_post_comments (post_id, created_at);
CREATE TABLE IF NOT EXISTS user_follows (
    follower TEXT NOT NULL, following TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT '', PRIMARY KEY (follower, following)
);
CREATE INDEX IF NOT EXISTS user_follows_following ON user_follows (following);
CREATE TABLE IF NOT EXISTS social_notes (
    username TEXT PRIMARY KEY, text TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS user_blocks (
    blocker TEXT NOT NULL, blocked TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (blocker, blocked)
);
CREATE TABLE IF NOT EXISTS universities (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, city TEXT NOT NULL DEFAULT '', logo_url TEXT NOT NULL DEFAULT '', domain TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS university_departments (
    id TEXT PRIMARY KEY, university_id TEXT NOT NULL, faculty_name TEXT NOT NULL DEFAULT '', department_name TEXT NOT NULL DEFAULT '', source_url TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS uni_dept_uni ON university_departments (university_id);
CREATE TABLE IF NOT EXISTS university_professors (
    id TEXT PRIMARY KEY, department_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', full_name TEXT NOT NULL DEFAULT '', photo_url TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', profile_url TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS uni_prof_dept ON university_professors (department_id);
CREATE TABLE IF NOT EXISTS university_courses (
    id TEXT PRIMARY KEY, professor_id TEXT NOT NULL, course_name TEXT NOT NULL DEFAULT '', years TEXT NOT NULL DEFAULT '', source_url TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS uni_course_prof ON university_courses (professor_id, course_name);
CREATE TABLE IF NOT EXISTS academic_materials (
    id TEXT PRIMARY KEY, professor_id TEXT NOT NULL, course_name TEXT NOT NULL DEFAULT '', material_type TEXT NOT NULL DEFAULT 'not', exam_term TEXT NOT NULL DEFAULT 'Genel',
    academic_year TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', file_url TEXT NOT NULL DEFAULT '', uploader_id TEXT NOT NULL DEFAULT '',
    upvotes INTEGER NOT NULL DEFAULT 0, downloads INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS uni_mat_prof ON academic_materials (professor_id, created_at DESC);
CREATE TABLE IF NOT EXISTS academic_material_votes (
    material_id TEXT NOT NULL, username TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT '', PRIMARY KEY (material_id, username)
);";

impl Db {
    pub async fn connect(database_url: &str, root: &Path) -> Result<Db, String> {
        let e = |e: sqlx::Error| e.to_string();
        if !database_url.is_empty() {
            // Supabase işlem havuzu (6543) hazırlanmış ifadeyi taşımaz.
            let opts = PgConnectOptions::from_str(database_url).map_err(e)?
                .statement_cache_capacity(0).options([("timezone", "UTC")]);
            let pool = PgPoolOptions::new().max_connections(5).acquire_timeout(Duration::from_secs(10))
                .connect_with(opts).await.map_err(e)?;
            return Ok(Db::Pg(pool));
        }
        let path = root.join("data").join("bcd_ofis.db");
        std::fs::create_dir_all(path.parent().unwrap()).map_err(|x| x.to_string())?;
        let opts = SqliteConnectOptions::new().filename(&path).create_if_missing(true).busy_timeout(Duration::from_secs(5));
        let pool = SqlitePoolOptions::new().max_connections(4).connect_with(opts).await.map_err(e)?;
        for stmt in SQLITE_SCHEMA.split(';').map(str::trim).filter(|s| !s.is_empty()) {
            sqlx::query(stmt).execute(&pool).await.map_err(e)?;
        }
        let cols: Vec<String> = sqlx::query("PRAGMA table_info(direct_messages)").fetch_all(&pool).await.map_err(e)?
            .iter().map(|r| r.get::<String, _>(1)).collect();
        for (name, ddl) in [
            ("reactions", "ALTER TABLE direct_messages ADD COLUMN reactions TEXT NOT NULL DEFAULT '{}'"),
            ("edited_at", "ALTER TABLE direct_messages ADD COLUMN edited_at TEXT NOT NULL DEFAULT ''"),
            ("reply_to", "ALTER TABLE direct_messages ADD COLUMN reply_to TEXT NOT NULL DEFAULT ''"),
        ] {
            if !cols.iter().any(|c| c == name) {
                // Python aynı anda eklediyse "duplicate column" hatası zararsızdır.
                let _ = sqlx::query(ddl).execute(&pool).await;
            }
        }
        Ok(Db::Lite(pool))
    }

    pub fn is_pg(&self) -> bool { matches!(self, Db::Pg(_)) }

    /// `$n` → SQLite için `?n`.
    fn sql(&self, s: &str) -> String {
        if self.is_pg() { return s.to_string(); }
        let mut out = String::with_capacity(s.len());
        let mut it = s.chars().peekable();
        while let Some(c) = it.next() {
            if c == '$' && it.peek().map(|d| d.is_ascii_digit()).unwrap_or(false) { out.push('?'); } else { out.push(c); }
        }
        out
    }

    /// Zaman damgası sütununu ISO metin olarak seç (`...+00:00`).
    pub fn ts(&self, col: &str) -> String {
        if self.is_pg() { format!("to_char({col} at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"+00:00\"')") } else { col.to_string() }
    }
    /// ISO metin parametresini zaman damgası sütununa yaz.
    pub fn tsin(&self, n: usize) -> String {
        if self.is_pg() { format!("${n}::text::timestamptz") } else { format!("${n}") }
    }
    pub fn jsonin(&self, n: usize) -> String {
        if self.is_pg() { format!("${n}::text::jsonb") } else { format!("${n}") }
    }
    pub fn jsonout(&self, col: &str) -> String {
        if self.is_pg() { format!("{col}::text") } else { col.to_string() }
    }

    pub async fn exec(&self, sql: &str, args: Vec<Arg>) -> Result<u64, String> {
        let q = self.sql(sql);
        match self {
            Db::Pg(p) => {
                let mut query = sqlx::query(&q);
                for a in args { query = match a { Arg::S(s) => query.bind(s), Arg::I(i) => query.bind(i) }; }
                query.execute(p).await.map(|r| r.rows_affected()).map_err(|e| e.to_string())
            }
            Db::Lite(p) => {
                let mut query = sqlx::query(&q);
                for a in args { query = match a { Arg::S(s) => query.bind(s), Arg::I(i) => query.bind(i) }; }
                query.execute(p).await.map(|r| r.rows_affected()).map_err(|e| e.to_string())
            }
        }
    }

    pub async fn fetch(&self, sql: &str, args: Vec<Arg>, kinds: &[Kind]) -> Result<Vec<Vec<Value>>, String> {
        let q = self.sql(sql);
        macro_rules! run {
            ($pool:expr) => {{
                let mut query = sqlx::query(&q);
                for a in args { query = match a { Arg::S(s) => query.bind(s), Arg::I(i) => query.bind(i) }; }
                let rows = query.fetch_all($pool).await.map_err(|e| e.to_string())?;
                rows.iter().map(|r| {
                    kinds.iter().enumerate().map(|(i, k)| -> Result<Value, String> {
                        Ok(match k {
                            Kind::S => json!(r.try_get::<Option<String>, _>(i).map_err(|e| format!("sütun {i} (metin) okunamadı: {e}"))?.unwrap_or_default()),
                            Kind::I => json!(r.try_get::<Option<i64>, _>(i)
                                .or_else(|_| r.try_get::<Option<i32>, _>(i).map(|o| o.map(i64::from)))
                                .map_err(|e| format!("sütun {i} (tamsayı) okunamadı: {e}"))?.unwrap_or(0)),
                        })
                    }).collect::<Result<Vec<Value>, String>>()
                }).collect::<Result<Vec<_>, String>>()?
            }};
        }
        Ok(match self { Db::Pg(p) => run!(p), Db::Lite(p) => run!(p) })
    }
}
