//! `tools/communities.py` okuma tarafı: belge yükleme, yetki, özet ve keşfet vitrini.
//! Yazma uçları ve detay (kanallar ofis DB'sinden, kurulu botlar `bot_system`'den gelir) Python'dadır.
use crate::{config::Config, db::{Db, Kind::{I, S}}, users::{fold, s}};
use serde_json::{json, Map, Value};
use sha1::{Digest, Sha1};
use std::collections::HashSet;
use std::path::Path;

pub const DEFAULT_ID: &str = "bcd";
const DEFAULT_NAME: &str = "BCD TECHNOLOGIES";
const BOOST_GOALS: [i64; 3] = [2, 7, 14];
const MAX_BOOST_LEVEL: i64 = 3;
const SHOWCASE_MIN: usize = 8;
const PERMISSIONS: [&str; 7] = ["manage_server", "manage_channels", "manage_roles", "kick_members", "delete_messages", "view_members", "pin_channels"];
const CATEGORIES: [&str; 11] = ["Education", "Technology", "Gaming", "Community", "Music", "Entertainment", "Science & Technology", "Content Creator", "Anime & Manga", "Movies & TV", "Other"];
/// (slug, ad, kategori, açıklama, banner, üye, çevrimiçi)
const FEATURED: [(&str, &str, &str, &str, &str, i64, i64); 8] = [
    ("yazilim-ai", "Yazılım & AI Geliştiricileri", "Science & Technology", "Python, JavaScript ve yapay zeka projeleri üzerine kod incelemesi, mimari tartışmaları ve haftalık hackathon'lar.", "linear-gradient(135deg, #5865f2, #00a8fc)", 1284, 213),
    ("okey-kulubu", "Oyun & Okey Kulübü", "Gaming", "Akşam Okey masaları, turnuvalar ve masa oyunu sohbetleri. Yeni başlayanlara kurallar kanalında yardım edilir.", "linear-gradient(135deg, #248046, #57f287)", 842, 97),
    ("espor-fps", "E-Spor & FPS Topluluğu", "Gaming", "Valorant, CS2 ve diğer FPS oyunlarında takım arkadaşı bulun, maç analizleri yapın, haftalık lig maçlarına katılın.", "linear-gradient(135deg, #ed4245, #faa61a)", 2310, 388),
    ("muzik-ureticileri", "Müzik Üreticileri", "Music", "Beat yapımı, miks ve mastering ipuçları; parçanızı paylaşın, geri bildirim alın, ortak projeler başlatın.", "linear-gradient(135deg, #eb459e, #9b84ee)", 615, 54),
    ("anime-manga", "Anime & Manga Kulübü", "Anime & Manga", "Sezonun animeleri, manga önerileri ve izleme partileri. Spoiler kanalları ayrı tutulur.", "linear-gradient(135deg, #9b84ee, #f47fff)", 978, 121),
    ("film-dizi", "Film & Dizi Sohbeti", "Movies & TV", "Vizyondaki filmler, dizi teorileri ve haftalık ortak izleme geceleri.", "linear-gradient(135deg, #faa61a, #ed4245)", 433, 38),
    ("ogrenme-alani", "Birlikte Öğrenme Alanı", "Education", "Sınav hazırlığı, dil öğrenme ve pomodoro odaları. Sesli kanallarda sessiz çalışma seansları.", "linear-gradient(135deg, #00a8fc, #23a55a)", 721, 66),
    ("icerik-ureticileri", "İçerik Üreticileri", "Content Creator", "YouTube, Twitch ve podcast üreticileri için kurgu, küçük resim ve büyüme taktikleri.", "linear-gradient(135deg, #f0b232, #eb459e)", 356, 29),
];

fn builtin_roles() -> Vec<Value> {
    let all: Vec<&str> = PERMISSIONS.to_vec();
    vec![
        json!({"id": "owner", "name": "Kurucu", "color": "#e8c99a", "rank": 100, "permissions": all, "builtin": true}),
        json!({"id": "admin", "name": "Yönetici", "color": "#f04747", "rank": 80, "permissions": all, "builtin": true}),
        json!({"id": "moderator", "name": "Moderatör", "color": "#3ba55d", "rank": 50, "permissions": ["kick_members", "delete_messages", "view_members"], "builtin": true}),
        json!({"id": "member", "name": "Üye", "color": "#b5bac1", "rank": 10, "permissions": [], "builtin": true}),
    ]
}

fn int(v: Option<&Value>) -> i64 {
    match v {
        Some(Value::Number(n)) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)).unwrap_or(0),
        Some(Value::String(t)) => t.trim().parse().unwrap_or(0),
        Some(Value::Bool(b)) => *b as i64,
        _ => 0,
    }
}

fn truthy(v: Option<&Value>) -> bool { v.map(crate::auth::truthy).unwrap_or(false) }

pub fn boost_level_for(count: i64) -> i64 {
    BOOST_GOALS.iter().enumerate().filter(|(_, g)| count >= **g).map(|(i, _)| i as i64 + 1).last().unwrap_or(0).min(MAX_BOOST_LEVEL)
}

fn boost_view(doc: &Value) -> Value {
    let count = int(doc.get("boost_count")).max(0);
    let level = boost_level_for(count);
    let next = if level < MAX_BOOST_LEVEL { BOOST_GOALS[level as usize] } else { BOOST_GOALS[2] };
    let prev = if level > 0 { BOOST_GOALS[level as usize - 1] } else { 0 };
    let span = (next - prev).max(1);
    let progress = if level >= MAX_BOOST_LEVEL { 1.0 } else { ((count - prev) as f64 / span as f64).clamp(0.0, 1.0) };
    let boosters = doc["boosters"].as_array().cloned().unwrap_or_default();
    let tail = boosters.len().saturating_sub(40);
    json!({
        "boost_count": count, "boost_level": level, "boost_goals": BOOST_GOALS,
        "boost_next": if level < MAX_BOOST_LEVEL { json!(next) } else { Value::Null },
        "boost_progress": (progress * 10000.0).round() / 10000.0,
        "boosters": boosters[tail..].to_vec(),
    })
}

/// `_normalize` — okuma için gereken alanlar (roller, üyeler, takviye).
pub fn normalize(mut doc: Value) -> Value {
    let o = doc.as_object_mut().unwrap();
    for k in ["roles", "members"] { if !o.get(k).map(Value::is_array).unwrap_or(false) { o.insert(k.into(), json!([])); } }
    let count = int(o.get("boost_count")).max(0);
    o.insert("boost_count".into(), json!(count));
    o.insert("boost_level".into(), json!(boost_level_for(count)));
    let boosters: Vec<Value> = o.get("boosters").and_then(Value::as_array).cloned().unwrap_or_default();
    let tail = boosters.len().saturating_sub(80);
    let cleaned: Vec<Value> = boosters[tail..].iter().filter(|r| r.is_object()).filter_map(|r| {
        let user: String = s(r, "username").trim().chars().take(40).collect();
        if user.is_empty() { return None; }
        let name: String = if s(r, "name").is_empty() { user.clone() } else { s(r, "name").trim().chars().take(60).collect() };
        let amount = int(r.get("amount"));
        Some(json!({"username": user, "name": name, "at": s(r, "at").chars().take(40).collect::<String>(), "amount": if amount == 0 { 1 } else { amount.max(1) }}))
    }).collect();
    o.insert("boosters".into(), Value::Array(cleaned));
    let builtin = builtin_roles();
    let ids: HashSet<&str> = ["owner", "admin", "moderator", "member"].into_iter().collect();
    let mut roles = builtin;
    for r in o["roles"].as_array().unwrap() {
        if r.is_object() && !ids.contains(s(r, "id")) { roles.push(r.clone()); }
    }
    o.insert("roles".into(), Value::Array(roles));
    let members: Vec<Value> = o["members"].as_array().unwrap().iter().filter(|m| m.is_object() && !s(m, "username").is_empty()).cloned().collect();
    o.insert("members".into(), Value::Array(members));
    doc
}

fn default_doc(cfg: &Config) -> Value {
    normalize(json!({"id": DEFAULT_ID, "name": DEFAULT_NAME, "icon": "", "invite_code": "", "owner": cfg.admin_credentials().map(|c| c.0).unwrap_or(""),
        "agents_enabled": true, "created_at": "", "members": [], "channels": []}))
}

fn finish(cfg: &Config, mut doc: Value) -> Value {
    doc = normalize(doc);
    if s(&doc, "id") == DEFAULT_ID {
        doc["owner"] = json!(cfg.admin_credentials().map(|c| c.0.to_string()).unwrap_or_else(|| s(&doc, "owner").to_string()));
    }
    doc
}

fn id_ok(id: &str) -> bool {
    id == DEFAULT_ID || (id.len() == 12 && id.starts_with("c-") && id[2..].chars().all(|c| matches!(c, '0'..='9' | 'a'..='f')))
}

/// Tüm topluluklar: varsayılan önde, kalanı kimliğe göre.
pub async fn all(cfg: &Config, db: Option<&Db>) -> Result<Vec<Value>, String> {
    let mut docs: Vec<Value> = match db {
        Some(db @ Db::Pg(_)) => from_pg(db).await?,
        _ => from_files(&cfg.root.join("data").join("topluluklar")),
    };
    if !docs.iter().any(|d| s(d, "id") == DEFAULT_ID) { docs.push(default_doc(cfg)); }
    let mut docs: Vec<Value> = docs.into_iter().map(|d| finish(cfg, d)).collect();
    docs.sort_by_key(|d| (s(d, "id") != DEFAULT_ID, s(d, "id").to_string()));
    Ok(docs)
}

fn from_files(dir: &Path) -> Vec<Value> {
    let Ok(rd) = std::fs::read_dir(dir) else { return vec![] };
    rd.filter_map(|e| e.ok()).filter_map(|e| {
        let p = e.path();
        if p.extension().and_then(|x| x.to_str()) != Some("json") { return None; }
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&p).ok()?).ok()?;
        let name = p.file_stem()?.to_string_lossy().to_string();
        let id = if s(&v, "id").is_empty() { name } else { s(&v, "id").to_string() };
        (v.is_object() && id_ok(&id)).then(|| { let mut v = v; v["id"] = json!(id); v })
    }).collect()
}

async fn from_pg(db: &Db) -> Result<Vec<Value>, String> {
    let heads = db.fetch(
        &format!("select id, name, icon, invite_code, owner, agents_enabled::int, {}, extra::text, is_public::int, category, banner_url, description, coalesce(boost_count, 0), coalesce(boost_level, 0) from communities", db.ts("created_at")),
        vec![], &[S, S, S, S, S, I, S, S, I, S, S, S, I, I]).await?;
    let roles = db.fetch("select community_id, id, name, color, rank, permissions::text from community_roles order by rank desc, id", vec![], &[S, S, S, S, I, S]).await?;
    let members = db.fetch(&format!("select community_id, username, role_id, {} from community_members order by joined_at nulls first, username", db.ts("joined_at")), vec![], &[S, S, S, S]).await?;
    let channels = db.fetch("select community_id, name, label, kind from community_channels order by position", vec![], &[S, S, S, S]).await?;
    let mut out = vec![];
    for h in heads {
        let id = h[0].as_str().unwrap().to_string();
        let mut doc: Map<String, Value> = serde_json::from_str::<Value>(h[7].as_str().unwrap_or("{}")).ok().and_then(|v| v.as_object().cloned()).unwrap_or_default();
        let st = |i: usize, d: &str| { let t = h[i].as_str().unwrap_or(""); json!(if t.is_empty() { d } else { t }) };
        for (k, v) in [("id", json!(id)), ("name", h[1].clone()), ("icon", h[2].clone()), ("invite_code", h[3].clone()), ("owner", h[4].clone()),
            ("agents_enabled", json!(h[5].as_i64() == Some(1))), ("created_at", h[6].clone()), ("is_public", json!(h[8].as_i64() == Some(1))),
            ("category", st(9, "Other")), ("banner_url", h[10].clone()), ("description", h[11].clone()), ("boost_count", h[12].clone()), ("boost_level", h[13].clone())] {
            doc.insert(k.into(), v);
        }
        doc.insert("roles".into(), Value::Array(roles.iter().filter(|r| r[0] == json!(id)).map(|r| json!({
            "id": r[1], "name": r[2], "color": r[3], "rank": r[4],
            "permissions": serde_json::from_str::<Value>(r[5].as_str().unwrap_or("[]")).unwrap_or(json!([])), "builtin": false})).collect()));
        doc.insert("members".into(), Value::Array(members.iter().filter(|m| m[0] == json!(id)).map(|m| json!({"username": m[1], "role": m[2], "joined_at": m[3]})).collect()));
        doc.insert("channels".into(), Value::Array(channels.iter().filter(|c| c[0] == json!(id)).map(|c| json!({"name": c[1], "label": c[2], "kind": c[3]})).collect()));
        out.push(Value::Object(doc));
    }
    Ok(out)
}

fn role_of<'a>(doc: &'a Value, id: &str) -> &'a Value {
    let roles = doc["roles"].as_array().unwrap();
    roles.iter().find(|r| s(r, "id") == id).unwrap_or_else(|| roles.iter().find(|r| s(r, "id") == "member").unwrap())
}

pub fn member_role<'a>(doc: &'a Value, account: Option<&Value>) -> Option<&'a Value> {
    let account = account?;
    let username = s(account, "username");
    if username.is_empty() { return None; }
    if fold(username) == fold(s(doc, "owner")) || (s(doc, "id") == DEFAULT_ID && s(account, "role") == "founder") { return Some(role_of(doc, "owner")); }
    if let Some(m) = doc["members"].as_array().unwrap().iter().find(|m| fold(s(m, "username")) == fold(username)) {
        let r = if s(m, "role").is_empty() { "member" } else { s(m, "role") };
        return Some(role_of(doc, r));
    }
    (s(doc, "id") == DEFAULT_ID).then(|| role_of(doc, "member"))
}

pub fn can(doc: &Value, account: Option<&Value>, perm: &str) -> bool {
    member_role(doc, account).map(|r| s(r, "id") == "owner" || r["permissions"].as_array().map(|p| p.iter().any(|x| x.as_str() == Some(perm))).unwrap_or(false)).unwrap_or(false)
}

fn role_view(r: &Value) -> Value {
    let mut m = Map::new();
    for k in ["id", "name", "color", "rank", "permissions", "builtin"] { m.insert(k.into(), r.get(k).cloned().unwrap_or(Value::Null)); }
    Value::Object(m)
}

/// `_people` yalnızca üye sayısı için: varsayılan toplulukta hesap sayısı.
fn people_count(cfg: &Config, store: &Value, doc: &Value) -> usize {
    let mut names: HashSet<String> = HashSet::new();
    if let Some((n, _)) = cfg.admin_credentials() { names.insert(fold(n)); }
    for u in store["users"].as_array().into_iter().flatten() {
        if u.is_object() && !s(u, "username").is_empty() && !truthy(u.get("disabled")) { names.insert(fold(s(u, "username"))); }
    }
    let _ = doc;
    names.len()
}

fn member_count(cfg: &Config, store: &Value, doc: &Value) -> usize {
    if s(doc, "id") == DEFAULT_ID { return people_count(cfg, store, doc).max(1); }
    let mut names: HashSet<String> = HashSet::new();
    names.insert(fold(s(doc, "owner")));
    for m in doc["members"].as_array().unwrap() { names.insert(fold(s(m, "username"))); }
    names.remove("");
    names.len()
}

fn online_count(cfg: &Config, store: &Value, doc: &Value, online: &HashSet<String>) -> usize {
    let mut names: HashSet<String> = HashSet::new();
    if s(doc, "id") == DEFAULT_ID {
        if let Some((n, _)) = cfg.admin_credentials() { names.insert(fold(n)); }
        for u in store["users"].as_array().into_iter().flatten() {
            if u.is_object() && !s(u, "username").is_empty() && !truthy(u.get("disabled")) { names.insert(fold(s(u, "username"))); }
        }
    } else {
        names.insert(fold(s(doc, "owner")));
        for m in doc["members"].as_array().unwrap() { names.insert(fold(s(m, "username"))); }
    }
    names.intersection(online).count()
}

pub fn summary(cfg: &Config, store: &Value, doc: &Value, account: Option<&Value>) -> Value {
    let role = member_role(doc, account);
    let mut v = json!({
        "id": doc["id"], "name": doc["name"], "icon": s(doc, "icon"), "default": s(doc, "id") == DEFAULT_ID,
        "agents_enabled": truthy(doc.get("agents_enabled")), "is_public": truthy(doc.get("is_public")),
        "category": if s(doc, "category").is_empty() { "Other" } else { s(doc, "category") },
        "description": s(doc, "description"), "banner_url": s(doc, "banner_url"),
        "member_count": member_count(cfg, store, doc),
        "role": role.map(role_view).unwrap_or(Value::Null),
        "permissions": PERMISSIONS.iter().filter(|p| can(doc, account, p)).collect::<Vec<_>>(),
    });
    if let (Some(o), Value::Object(b)) = (v.as_object_mut(), boost_view(doc)) { o.extend(b); }
    v
}

pub fn list_for(cfg: &Config, store: &Value, docs: &[Value], account: Option<&Value>) -> Value {
    json!(docs.iter().filter(|d| member_role(d, account).is_some()).map(|d| summary(cfg, store, d, account)).collect::<Vec<_>>())
}

fn featured_id(slug: &str) -> String {
    let h = Sha1::digest(format!("featured:{slug}").as_bytes());
    format!("c-{}", &hex::encode(h)[..10])
}

pub fn discover(cfg: &Config, store: &Value, docs: &[Value], account: Option<&Value>, online: &HashSet<String>) -> Value {
    let online: HashSet<String> = online.iter().map(|n| fold(n)).collect();
    let mut cards: Vec<Value> = docs.iter().filter(|d| truthy(d.get("is_public")) || s(d, "id") == DEFAULT_ID).map(|d| json!({
        "id": d["id"], "name": d["name"], "icon": s(d, "icon"), "banner_url": s(d, "banner_url"), "banner": "",
        "description": s(d, "description"), "category": if s(d, "category").is_empty() { "Other" } else { s(d, "category") },
        "verified": s(d, "id") == DEFAULT_ID || truthy(d.get("featured")),
        "members": member_count(cfg, store, d), "online": online_count(cfg, store, d, &online),
        "joined": member_role(d, account).is_some(), "example": false,
    })).collect();
    if let Some(o) = cards.iter_mut().find(|c| s(c, "id") == DEFAULT_ID) {
        o["name"] = json!("BCD Technologies Resmi");
        o["category"] = json!("Science & Technology");
        if s(o, "description").is_empty() {
            o["description"] = json!("BCD TECHNOLOGIES resmi topluluğu: duyurular, AI ajanlarıyla çalışma, sesli toplantılar ve 3D ofis.");
        }
        o["banner"] = json!("linear-gradient(135deg, #1e1f22, #5865f2)");
    }
    if cards.len() < SHOWCASE_MIN {
        let present: HashSet<String> = cards.iter().map(|c| s(c, "id").to_string()).collect();
        for (slug, name, cat, desc, banner, members, on) in FEATURED {
            if cards.len() >= SHOWCASE_MIN { break; }
            let id = featured_id(slug);
            if present.contains(&id) { continue; }
            cards.push(json!({"id": id, "name": name, "icon": "", "banner_url": "", "banner": banner, "description": desc, "category": cat,
                "verified": true, "members": members, "online": on, "joined": false, "example": true}));
        }
    }
    cards.sort_by_key(|c| (s(c, "id") != DEFAULT_ID, c["example"].as_bool().unwrap_or(false), -c["online"].as_i64().unwrap_or(0), -c["members"].as_i64().unwrap_or(0), fold(s(c, "name"))));
    json!({"categories": CATEGORIES, "communities": cards})
}

/// `split_channel_key`: `<topluluk>:<kanal>` ya da varsayılan topluluk.
pub fn split_channel_key(key: &str) -> (String, String) {
    match key.split_once(':') { Some((c, n)) => (c.to_string(), n.to_string()), None => (DEFAULT_ID.to_string(), key.to_string()) }
}

// ---------------------------------------------------------------------------
// Yazma çekirdeği: dosyada Python ile ortak `flock` (`.<id>.json.lock`), Postgres'te
// advisory kilidi + tek işlem. Yazım sonrası Python süreci önbelleğini damgadan yeniler.
// ---------------------------------------------------------------------------
use crate::users::AuthError as CErr;

pub fn now_iso() -> String { chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S+00:00").to_string() }

/// Kayıt biçimi: yerleşik roller yazılmaz.
fn stored(doc: &Value) -> Value {
    let mut d = doc.clone();
    let roles: Vec<Value> = doc["roles"].as_array().into_iter().flatten().filter(|r| !truthy(r.get("builtin"))).cloned().collect();
    d["roles"] = Value::Array(roles);
    d
}

pub async fn edit<T: Send + 'static>(cfg: &Config, db: Option<&Db>, id: &str, f: impl FnOnce(&mut Value) -> Result<T, CErr> + Send + 'static) -> Result<T, CErr> {
    edit_seeded(cfg, db, id, None, f).await
}

/// Belge yoksa `seed` ile başlayan düzenleme (Keşfet örnek toplulukları).
pub async fn edit_with_seed<T: Send + 'static>(cfg: &Config, db: Option<&Db>, id: &str, seed: Value, f: impl FnOnce(&mut Value) -> Result<T, CErr> + Send + 'static) -> Result<T, CErr> {
    edit_seeded(cfg, db, id, Some(seed), f).await
}

/// Yeni topluluk: belge yoksa `seed` ile başlar.
pub async fn create_doc(cfg: &Config, db: Option<&Db>, seed: Value) -> Result<Value, CErr> {
    let id = s(&seed, "id").to_string();
    edit_seeded(cfg, db, &id, Some(seed), |d| Ok(d.clone())).await
}

async fn edit_seeded<T: Send + 'static>(cfg: &Config, db: Option<&Db>, id: &str, seed: Option<Value>, f: impl FnOnce(&mut Value) -> Result<T, CErr> + Send + 'static) -> Result<T, CErr> {
    if !id_ok(id) { return Err(CErr(404, "Topluluk bulunamadı.".into())); }
    match db {
        Some(Db::Pg(pool)) => pg_edit(cfg, pool, id, seed, f).await,
        _ => {
            let (cfg, id) = (cfg.clone(), id.to_string());
            tokio::task::spawn_blocking(move || file_edit(&cfg, &id, seed, f)).await.map_err(|e| CErr(500, e.to_string()))?
        }
    }
}

fn file_edit<T>(cfg: &Config, id: &str, seed: Option<Value>, f: impl FnOnce(&mut Value) -> Result<T, CErr>) -> Result<T, CErr> {
    use std::io::Write;
    let io = |e: std::io::Error| CErr(500, format!("Topluluk kaydı yazılamadı: {e}"));
    let dir = cfg.root.join("data").join("topluluklar");
    std::fs::create_dir_all(&dir).map_err(io)?;
    let lock = std::fs::OpenOptions::new().create(true).append(true).read(true).open(dir.join(format!(".{id}.json.lock"))).map_err(io)?;
    lock.lock().map_err(io)?;
    let path = dir.join(format!("{id}.json"));
    let raw: Option<Value> = match std::fs::read_to_string(&path) {
        Ok(t) => serde_json::from_str(&t).ok().filter(Value::is_object),
        Err(_) => None,
    };
    let mut doc = match raw {
        Some(mut v) => { v["id"] = json!(id); finish(cfg, v) }
        None if id == DEFAULT_ID => default_doc(cfg),
        None => match seed { Some(v) => finish(cfg, v), None => return Err(CErr(404, "Topluluk bulunamadı.".into())) },
    };
    let out = f(&mut doc)?;
    if doc.get(DELETE_MARK).is_some() {
        std::fs::remove_file(&path).or_else(|e| if e.kind() == std::io::ErrorKind::NotFound { Ok(()) } else { Err(e) }).map_err(io)?;
        return Ok(out);
    }
    let tmp = dir.join(format!(".{id}.json.rs.tmp"));
    let mut file = std::fs::File::create(&tmp).map_err(io)?;
    file.write_all((serde_json::to_string_pretty(&stored(&doc)).unwrap() + "\n").as_bytes()).map_err(io)?;
    file.sync_all().map_err(io)?;
    std::fs::rename(&tmp, &path).map_err(io)?;
    Ok(out)
}

type HeadRow = (String, String, String, String, String, i32, String, String, i32, String, String, String, i32, i32);

async fn pg_edit<T>(cfg: &Config, pool: &sqlx::PgPool, id: &str, seed: Option<Value>, f: impl FnOnce(&mut Value) -> Result<T, CErr>) -> Result<T, CErr> {
    let e = |e: sqlx::Error| CErr(500, e.to_string());
    let mut tx = pool.begin().await.map_err(e)?;
    sqlx::query("select pg_advisory_xact_lock(hashtext($1))").bind(format!("community:{id}")).execute(&mut *tx).await.map_err(e)?;
    let head: Option<HeadRow> = sqlx::query_as(
        "select id, name, coalesce(icon,''), coalesce(invite_code,''), coalesce(owner,''), agents_enabled::int, \
         coalesce(to_char(created_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"+00:00\"'),''), extra::text, is_public::int, \
         coalesce(category,'Other'), coalesce(banner_url,''), coalesce(description,''), coalesce(boost_count,0)::int, coalesce(boost_level,0)::int \
         from communities where id = $1").bind(id).fetch_optional(&mut *tx).await.map_err(e)?;
    let mut doc = match head {
        Some(h) => {
            let mut doc: Map<String, Value> = serde_json::from_str::<Value>(&h.7).ok().and_then(|v| v.as_object().cloned()).unwrap_or_default();
            for (k, v) in [("id", json!(h.0)), ("name", json!(h.1)), ("icon", json!(h.2)), ("invite_code", json!(h.3)), ("owner", json!(h.4)),
                ("agents_enabled", json!(h.5 == 1)), ("created_at", json!(h.6)), ("is_public", json!(h.8 == 1)), ("category", json!(h.9)),
                ("banner_url", json!(h.10)), ("description", json!(h.11)), ("boost_count", json!(h.12)), ("boost_level", json!(h.13))] { doc.insert(k.into(), v); }
            let roles: Vec<(String, String, String, i32, String)> = sqlx::query_as(
                "select id, name, color, rank::int, permissions::text from community_roles where community_id = $1 order by rank desc, id")
                .bind(id).fetch_all(&mut *tx).await.map_err(e)?;
            doc.insert("roles".into(), Value::Array(roles.into_iter().map(|r| json!({"id": r.0, "name": r.1, "color": r.2, "rank": r.3,
                "permissions": serde_json::from_str::<Value>(&r.4).unwrap_or(json!([])), "builtin": false})).collect()));
            let members: Vec<(String, String, String)> = sqlx::query_as(
                "select username, role_id, coalesce(to_char(joined_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"+00:00\"'),'') \
                 from community_members where community_id = $1 order by joined_at nulls first, username").bind(id).fetch_all(&mut *tx).await.map_err(e)?;
            doc.insert("members".into(), Value::Array(members.into_iter().map(|m| json!({"username": m.0, "role": m.1, "joined_at": m.2})).collect()));
            let channels: Vec<(String, String, String)> = sqlx::query_as(
                "select name, label, kind from community_channels where community_id = $1 order by position").bind(id).fetch_all(&mut *tx).await.map_err(e)?;
            doc.insert("channels".into(), Value::Array(channels.into_iter().map(|c| json!({"name": c.0, "label": c.1, "kind": c.2})).collect()));
            finish(cfg, Value::Object(doc))
        }
        None if id == DEFAULT_ID => default_doc(cfg),
        None => match seed { Some(v) => finish(cfg, v), None => return Err(CErr(404, "Topluluk bulunamadı.".into())) },
    };
    let out = f(&mut doc)?;
    if doc.get(DELETE_MARK).is_some() {
        sqlx::query("delete from communities where id = $1").bind(id).execute(&mut *tx).await.map_err(e)?;
        sqlx::query("insert into app_settings (key, value, updated_at) values ('communities:stamp', '{}'::jsonb, clock_timestamp()) on conflict (key) do update set updated_at = clock_timestamp()")
            .execute(&mut *tx).await.map_err(e)?;
        tx.commit().await.map_err(e)?;
        return Ok(out);
    }
    pg_save(&mut tx, id, &stored(&doc)).await.map_err(e)?;
    tx.commit().await.map_err(e)?;
    Ok(out)
}

async fn pg_save(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, id: &str, doc: &Value) -> Result<(), sqlx::Error> {
    const KNOWN: [&str; 16] = ["id", "name", "icon", "invite_code", "owner", "agents_enabled", "created_at", "roles", "members", "channels", "is_public", "category", "banner_url", "description", "boost_count", "boost_level"];
    let extra: Map<String, Value> = doc.as_object().unwrap().iter().filter(|(k, _)| !KNOWN.contains(&k.as_str())).map(|(k, v)| (k.clone(), v.clone())).collect();
    let text = |k: &str, d: &str| { let t = s(doc, k); if t.is_empty() { d.to_string() } else { t.to_string() } };
    sqlx::query("insert into communities (id, name, icon, invite_code, owner, agents_enabled, created_at, extra, is_public, category, banner_url, description, boost_count, boost_level) \
        values ($1, $2, $3, nullif($4, ''), $5, $6, nullif($7, '')::timestamptz, $8::text::jsonb, $9, $10, $11, $12, $13, $14) \
        on conflict (id) do update set name = excluded.name, icon = excluded.icon, invite_code = excluded.invite_code, owner = excluded.owner, \
        agents_enabled = excluded.agents_enabled, created_at = excluded.created_at, extra = excluded.extra, is_public = excluded.is_public, \
        category = excluded.category, banner_url = excluded.banner_url, description = excluded.description, boost_count = excluded.boost_count, boost_level = excluded.boost_level")
        .bind(id).bind(text("name", "")).bind(text("icon", "")).bind(text("invite_code", "")).bind(text("owner", ""))
        .bind(truthy(doc.get("agents_enabled"))).bind(text("created_at", "")).bind(Value::Object(extra).to_string())
        .bind(truthy(doc.get("is_public"))).bind(text("category", "Other")).bind(text("banner_url", "")).bind(text("description", ""))
        .bind(int(doc.get("boost_count")).max(0) as i32).bind(int(doc.get("boost_level")).max(0) as i32)
        .execute(&mut **tx).await?;
    for t in ["community_roles", "community_members", "community_channels"] {
        sqlx::query(&format!("delete from {t} where community_id = $1")).bind(id).execute(&mut **tx).await?;
    }
    for r in doc["roles"].as_array().into_iter().flatten().filter(|r| r.is_object() && !s(r, "id").is_empty() && !truthy(r.get("builtin"))) {
        sqlx::query("insert into community_roles (community_id, id, name, color, rank, permissions) values ($1, $2, $3, $4, $5, $6::text::jsonb)")
            .bind(id).bind(s(r, "id")).bind(s(r, "name")).bind(s(r, "color")).bind(int(r.get("rank")) as i32).bind(r["permissions"].to_string())
            .execute(&mut **tx).await?;
    }
    for m in doc["members"].as_array().into_iter().flatten().filter(|m| m.is_object() && !s(m, "username").is_empty()) {
        let role = if s(m, "role").is_empty() { "member" } else { s(m, "role") };
        sqlx::query("insert into community_members (community_id, username, role_id, joined_at) values ($1, $2, $3, nullif($4, '')::timestamptz)")
            .bind(id).bind(s(m, "username")).bind(role).bind(s(m, "joined_at")).execute(&mut **tx).await?;
    }
    for (pos, c) in doc["channels"].as_array().into_iter().flatten().enumerate().filter(|(_, c)| c.is_object() && !s(c, "name").is_empty()) {
        let label = if s(c, "label").is_empty() { s(c, "name") } else { s(c, "label") };
        let kind = if s(c, "kind").is_empty() { "text" } else { s(c, "kind") };
        sqlx::query("insert into community_channels (community_id, name, label, kind, position) values ($1, $2, $3, $4, $5)")
            .bind(id).bind(s(c, "name")).bind(label).bind(kind).bind(pos as i32).execute(&mut **tx).await?;
    }
    sqlx::query("insert into app_settings (key, value, updated_at) values ('communities:stamp', '{}'::jsonb, clock_timestamp()) on conflict (key) do update set updated_at = clock_timestamp()")
        .execute(&mut **tx).await?;
    Ok(())
}

// ---- Yazma mantığı (tools/communities.py ile birebir) ----

fn cfold(t: &str) -> String { fold(t.trim()) }

/// `_require`: (rol sırası, rol kimliği, rol izinleri).
pub fn require(doc: &Value, account: &Value, perm: Option<&str>) -> Result<Value, CErr> {
    let role = member_role(doc, Some(account)).ok_or_else(|| CErr(403, "Bu topluluğun üyesi değilsiniz.".into()))?.clone();
    if let Some(p) = perm {
        if !can(doc, Some(account), p) { return Err(CErr(403, "Bu işlem için yetkiniz yok.".into())); }
    }
    Ok(role)
}

fn label(v: &str, field: &str, low: usize, high: usize) -> Result<String, CErr> {
    let text = v.split_whitespace().collect::<Vec<_>>().join(" ");
    let n = text.chars().count();
    if n < low || n > high || text.chars().any(|c| (c as u32) < 32) { return Err(CErr(422, format!("{field} {low} ile {high} karakter arasında olmalı."))); }
    Ok(text)
}

fn clean_permissions(v: &[Value]) -> Vec<Value> { PERMISSIONS.iter().filter(|p| v.iter().any(|x| x.as_str() == Some(p))).map(|p| json!(p)).collect() }
fn valid_color(c: &str) -> bool { c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|x| x.is_ascii_hexdigit()) }
fn perms_subset(actor: &Value, perms: &[Value]) -> bool {
    s(actor, "id") == "owner" || perms.iter().all(|p| actor["permissions"].as_array().map(|a| a.contains(p)).unwrap_or(false))
}
fn role_view_pub(r: &Value) -> Value { let mut m = Map::new(); for k in ["id", "name", "color", "rank", "permissions", "builtin"] { m.insert(k.into(), r.get(k).cloned().unwrap_or(Value::Null)); } Value::Object(m) }

pub fn add_role(doc: &mut Value, account: &Value, name: &str, color: &str, permissions: &[Value], rank: Option<i64>) -> Result<Value, CErr> {
    let actor = require(doc, account, Some("manage_roles"))?;
    let lab = label(name, "Rol adı", 2, 24)?;
    let wanted = rank.unwrap_or(30);
    if wanted < 11 || wanted >= int(actor.get("rank")) { return Err(CErr(403, "Kendi rolünüzden yüksek ya da ona eşit bir rol oluşturamazsınız.".into())); }
    let perms = clean_permissions(permissions);
    if !perms_subset(&actor, &perms) { return Err(CErr(403, "Sahip olmadığınız bir yetkiyi veremezsiniz.".into())); }
    let col = if valid_color(color.trim()) { color.trim().to_string() } else { "#9b84ee".to_string() };
    if doc["roles"].as_array().unwrap().iter().filter(|r| !truthy(r.get("builtin"))).count() >= 20 { return Err(CErr(403, "Rol sınırına ulaşıldı.".into())); }
    let role = json!({"id": format!("r-{}", hex::encode(rand::random::<[u8; 4]>())), "name": lab, "color": col, "rank": wanted, "permissions": perms, "builtin": false});
    doc["roles"].as_array_mut().unwrap().push(role.clone());
    Ok(role_view_pub(&role))
}

pub fn remove_role(doc: &mut Value, account: &Value, role_id: &str) -> Result<(), CErr> {
    let actor = require(doc, account, Some("manage_roles"))?;
    let role = doc["roles"].as_array().unwrap().iter().find(|r| s(r, "id") == role_id).cloned().ok_or_else(|| CErr(404, "Rol bulunamadı.".into()))?;
    if truthy(role.get("builtin")) { return Err(CErr(422, "Hazır roller silinemez.".into())); }
    if int(role.get("rank")) >= int(actor.get("rank")) { return Err(CErr(403, "Kendi rolünüzden yüksek ya da ona eşit bir rolü silemezsiniz.".into())); }
    doc["roles"].as_array_mut().unwrap().retain(|r| s(r, "id") != role_id);
    for m in doc["members"].as_array_mut().unwrap() { if s(m, "role") == role_id { m["role"] = json!("member"); } }
    Ok(())
}

pub fn update_role(doc: &mut Value, account: &Value, role_id: &str, name: Option<&str>, color: Option<&str>, permissions: Option<&[Value]>, rank: Option<i64>) -> Result<Value, CErr> {
    if s(account, "username").is_empty() { return Err(CErr(401, "Topluluklar için giriş yapın.".into())); }
    let actor = require(doc, account, Some("manage_roles"))?;
    let idx = doc["roles"].as_array().unwrap().iter().position(|r| s(r, "id") == role_id).ok_or_else(|| CErr(404, "Rol bulunamadı.".into()))?;
    if role_id == "owner" { return Err(CErr(403, "Kurucu rolü düzenlenemez.".into())); }
    let role = doc["roles"][idx].clone();
    if int(role.get("rank")) >= int(actor.get("rank")) { return Err(CErr(403, "Kendi rütbenizden yüksek veya eşit rolleri düzenleyemezsiniz.".into())); }
    let mut role = role;
    if let Some(n) = name { role["name"] = json!(label(n, "Rol adı", 2, 24)?); }
    if let Some(c) = color { if valid_color(c.trim()) { role["color"] = json!(c.trim()); } }
    if let Some(p) = permissions {
        let perms = clean_permissions(p);
        if !perms_subset(&actor, &perms) { return Err(CErr(403, "Sahip olmadığınız bir yetkiyi veremezsiniz.".into())); }
        role["permissions"] = Value::Array(perms);
    }
    if let Some(r) = rank {
        if !truthy(role.get("builtin")) {
            if r < 11 || r >= int(actor.get("rank")) { return Err(CErr(403, "Geçersiz rol sırası.".into())); }
            role["rank"] = json!(r);
        }
    }
    doc["roles"][idx] = role.clone();
    Ok(role_view_pub(&role))
}

fn target(doc: &Value, username: &str) -> Result<(Value, Option<usize>), CErr> {
    let entry = doc["members"].as_array().unwrap().iter().position(|m| cfold(s(m, "username")) == cfold(username));
    let role = member_role(doc, Some(&json!({"username": username}))).ok_or_else(|| CErr(404, "Üye bulunamadı.".into()))?.clone();
    Ok((role, entry))
}

pub fn set_member_role(doc: &mut Value, account: &Value, username: &str, role_id: &str) -> Result<Value, CErr> {
    let actor = require(doc, account, Some("manage_roles"))?;
    let (current, entry) = target(doc, username)?;
    let wanted = doc["roles"].as_array().unwrap().iter().find(|r| s(r, "id") == role_id).cloned();
    let wanted = match wanted { Some(w) if s(&w, "id") != "owner" => w, _ => return Err(CErr(422, "Bu rol atanamaz.".into())) };
    if cfold(username) == cfold(s(account, "username")) { return Err(CErr(403, "Kendi rolünüzü değiştiremezsiniz.".into())); }
    if int(current.get("rank")) >= int(actor.get("rank")) || int(wanted.get("rank")) >= int(actor.get("rank")) {
        return Err(CErr(403, "Kendi rolünüze eşit ya da üstündeki rollere dokunamazsınız.".into()));
    }
    let members = doc["members"].as_array_mut().unwrap();
    let i = match entry { Some(i) => i, None => { members.push(json!({"username": username, "role": "member", "joined_at": now_iso()})); members.len() - 1 } };
    members[i]["role"] = wanted["id"].clone();
    Ok(json!({"username": username, "role": wanted["id"]}))
}

pub fn kick(doc: &mut Value, account: &Value, username: &str) -> Result<(), CErr> {
    let actor = require(doc, account, Some("kick_members"))?;
    if s(doc, "id") == DEFAULT_ID { return Err(CErr(422, "Ana topluluktan çıkarma Ekip ayarlarından hesabı kapatarak yapılır.".into())); }
    let (current, _) = target(doc, username)?;
    if int(current.get("rank")) >= int(actor.get("rank")) { return Err(CErr(403, "Kendi rolünüze eşit ya da üstündeki birini atamazsınız.".into())); }
    doc["members"].as_array_mut().unwrap().retain(|m| cfold(s(m, "username")) != cfold(username));
    Ok(())
}

pub fn leave(doc: &mut Value, account: &Value) -> Result<(), CErr> {
    if s(account, "username").is_empty() { return Err(CErr(401, "Topluluklar için giriş yapın.".into())); }
    let role = require(doc, account, None)?;
    if s(doc, "id") == DEFAULT_ID { return Err(CErr(422, "Ana topluluktan ayrılamazsınız.".into())); }
    if s(&role, "id") == "owner" { return Err(CErr(422, "Kurucu topluluktan ayrılamaz.".into())); }
    let me = cfold(s(account, "username"));
    doc["members"].as_array_mut().unwrap().retain(|m| cfold(s(m, "username")) != me);
    Ok(())
}

// ---- Yazma mantığı: ayarlar, davet, kategori, kişisel ayar, oluşturma ----

pub const MAX_PER_USER: usize = 10;

pub fn new_doc(account: &Value, name: &str) -> Result<Value, CErr> {
    let lab = label(name, "Topluluk adı", 2, 40)?;
    let user = s(account, "username");
    Ok(json!({
        "id": format!("c-{}", hex::encode(rand::random::<[u8; 5]>())), "name": lab, "icon": "",
        "invite_code": format!("BCD-{}", hex::encode(rand::random::<[u8; 4]>()).to_uppercase()), "owner": user,
        "agents_enabled": false, "created_at": now_iso(),
        "members": [{"username": user, "role": "owner", "joined_at": now_iso()}],
        "channels": [{"name": "genel", "label": "genel", "kind": "text"}, {"name": "sohbet", "label": "Sohbet", "kind": "voice"}],
    }))
}

pub fn owned_count(docs: &[Value], account: &Value) -> usize {
    docs.iter().filter(|d| s(d, "id") != DEFAULT_ID && cfold(s(d, "owner")) == cfold(s(account, "username"))).count()
}

pub struct Patch<'a> {
    pub name: Option<&'a str>, pub icon: Option<&'a str>, pub is_public: Option<bool>,
    pub category: Option<&'a str>, pub description: Option<&'a str>, pub banner_url: Option<&'a str>,
    /// Görsel olduğu doğrulanmış ek kimlikleri (`_icon`: ek kaydı `kind == "image"`).
    pub images: &'a HashSet<String>,
}

/// Python `_icon`: boş ya da görsel ek kimliği.
pub fn clean_icon(v: &str, images: &HashSet<String>) -> Result<String, CErr> {
    let t = v.trim();
    if t.is_empty() { return Ok(String::new()); }
    if images.contains(t) { Ok(t.to_string()) } else { Err(CErr(422, "İkon bir görsel olmalı.".into())) }
}

/// Verilen değerlerden görsel olanların kimlikleri (ek meta belgesine bakar).
pub async fn image_ids(store: &crate::store::Store, vals: &[&str]) -> Result<HashSet<String>, CErr> {
    let mut out = HashSet::new();
    for v in vals {
        let t = v.trim();
        if t.is_empty() || out.contains(t) { continue; }
        if let Some(rec) = store.attachment(t).await.map_err(|e| CErr(500, e))? {
            if rec.get("kind").and_then(Value::as_str) == Some("image") { out.insert(t.to_string()); }
        }
    }
    Ok(out)
}

pub fn update(doc: &mut Value, account: &Value, p: &Patch) -> Result<(), CErr> {
    require(doc, account, Some("manage_server"))?;
    if let Some(n) = p.name {
        if s(doc, "id") == DEFAULT_ID { return Err(CErr(403, "Ana topluluğun adı değiştirilemez.".into())); }
        doc["name"] = json!(label(n, "Topluluk adı", 2, 40)?);
    }
    if let Some(i) = p.icon { doc["icon"] = json!(clean_icon(i, p.images)?); }
    if let Some(c) = p.category {
        if !CATEGORIES.contains(&c) { return Err(CErr(422, "Geçersiz kategori.".into())); }
        doc["category"] = json!(c);
    }
    if let Some(d) = p.description { doc["description"] = json!(d.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect::<String>()); }
    if let Some(b) = p.banner_url { doc["banner_url"] = json!(clean_icon(b, p.images)?); }
    if let Some(pub_) = p.is_public {
        if pub_ && s(doc, "description").chars().count() < 10 { return Err(CErr(422, "Keşfet'te yayınlamak için en az 10 karakterlik bir açıklama yazın.".into())); }
        doc["is_public"] = json!(pub_);
    }
    Ok(())
}

pub fn regenerate_invite(doc: &mut Value, account: &Value) -> Result<String, CErr> {
    require(doc, account, Some("manage_server"))?;
    if s(doc, "id") == DEFAULT_ID { return Err(CErr(422, "Ana topluluğa katılım ekip davet koduyla yapılır.".into())); }
    let code = format!("BCD-{}", hex::encode(rand::random::<[u8; 4]>()).to_uppercase());
    doc["invite_code"] = json!(code);
    Ok(code)
}

pub fn set_agents(doc: &mut Value, enabled: bool) {
    doc["agents_enabled"] = json!(enabled || s(doc, "id") == DEFAULT_ID);
}

fn categories(doc: &mut Value) -> &mut Vec<Value> {
    if !doc.get("categories").map(Value::is_array).unwrap_or(false) { doc["categories"] = json!([]); }
    doc["categories"].as_array_mut().unwrap()
}

pub fn add_category(doc: &mut Value, account: &Value, name: &str) -> Result<Value, CErr> {
    require(doc, account, Some("manage_channels"))?;
    if s(doc, "id") == DEFAULT_ID { return Err(CErr(403, "Ana toplulukta kategori yönetilmez.".into())); }
    let lab = label(name, "Kategori adı", 2, 40)?;
    let cats = categories(doc);
    if cats.len() >= 20 { return Err(CErr(403, "Kategori sınırına ulaşıldı.".into())); }
    let row = json!({"id": format!("cat-{}", hex::encode(rand::random::<[u8; 4]>())), "name": lab, "collapsed": false});
    cats.push(row.clone());
    Ok(row)
}

pub fn patch_category(doc: &mut Value, account: &Value, cid: &str, name: Option<&str>, collapsed: Option<bool>) -> Result<Value, CErr> {
    require(doc, account, Some("manage_channels"))?;
    let cats = categories(doc);
    let row = cats.iter_mut().find(|c| s(c, "id") == cid).ok_or_else(|| CErr(404, "Kategori bulunamadı.".into()))?;
    if let Some(n) = name { row["name"] = json!(label(n, "Kategori adı", 2, 40)?); }
    if let Some(c) = collapsed { row["collapsed"] = json!(c); }
    Ok(row.clone())
}

pub fn remove_category(doc: &mut Value, account: &Value, cid: &str) -> Result<(), CErr> {
    require(doc, account, Some("manage_channels"))?;
    let cats = categories(doc);
    let before = cats.len();
    cats.retain(|c| s(c, "id") != cid);
    if cats.len() == before { return Err(CErr(404, "Kategori bulunamadı.".into())); }
    if let Some(chs) = doc.get_mut("channels").and_then(Value::as_array_mut) {
        for c in chs { if s(c, "category_id") == cid { c["category_id"] = json!(""); } }
    }
    Ok(())
}

pub fn update_my_settings(doc: &mut Value, account: &Value, notify: Option<&str>, allow_dm: Option<bool>, show_activity: Option<bool>) -> Result<Value, CErr> {
    require(doc, account, None)?;
    let key = cfold(s(account, "username"));
    let mut cur = doc.get("member_settings").and_then(|m| m.get(&key)).filter(|v| crate::auth::truthy(v)).cloned()
        .unwrap_or_else(|| json!({"notify": "all", "allow_dm": true, "show_activity": true}));
    if let Some(n) = notify {
        let v = n.trim().to_lowercase();
        if !["all", "mentions", "mute"].contains(&v.as_str()) { return Err(CErr(422, "Bildirim ayarı geçersiz.".into())); }
        cur["notify"] = json!(v);
    }
    if let Some(a) = allow_dm { cur["allow_dm"] = json!(a); }
    if let Some(a) = show_activity { cur["show_activity"] = json!(a); }
    if !doc.get("member_settings").map(Value::is_object).unwrap_or(false) { doc["member_settings"] = json!({}); }
    doc["member_settings"][&key] = cur.clone();
    Ok(cur)
}

// ---- Katılım, takviye, botlar ----

const BOT_COLORS: [&str; 8] = ["#7dd3fc", "#c4b5fd", "#86efac", "#fca5a5", "#fcd34d", "#f9a8d4", "#a5b4fc", "#5eead4"];
const MAX_BOTS: usize = 8;

/// Davet koduyla eşleşen topluluk kimliği (`join` döngüsü).
pub fn find_by_invite(docs: &[Value], code: &str) -> Result<String, CErr> {
    let wanted = code.trim().to_uppercase();
    if wanted.chars().count() < 4 { return Err(CErr(422, "Davet kodu geçersiz.".into())); }
    use subtle::ConstantTimeEq;
    docs.iter().find(|d| s(d, "id") != DEFAULT_ID && !s(d, "invite_code").is_empty()
        && bool::from(s(d, "invite_code").to_uppercase().as_bytes().ct_eq(wanted.as_bytes())))
        .map(|d| s(d, "id").to_string())
        .ok_or_else(|| CErr(404, "Bu davet koduyla bir topluluk bulunamadı.".into()))
}

fn apply_join_role(doc: &mut Value, username: &str) {
    let role_id = doc.get("role_rules").and_then(|r| r.get("join_role")).and_then(Value::as_str).unwrap_or("").trim().to_string();
    if role_id.is_empty() || role_id == "owner" || role_id == "member" { return; }
    if !doc["roles"].as_array().unwrap().iter().any(|r| s(r, "id") == role_id) { return; }
    for m in doc["members"].as_array_mut().unwrap() {
        if cfold(s(m, "username")) == cfold(username) && s(m, "role") != "owner" { m["role"] = json!(role_id); return; }
    }
}

/// Üye değilse ekler (join_role uygulanır); eklendiyse true.
pub fn join_member(doc: &mut Value, account: &Value) -> bool {
    if member_role(doc, Some(account)).is_some() { return false; }
    let u = s(account, "username").to_string();
    doc["members"].as_array_mut().unwrap().push(json!({"username": u, "role": "member", "joined_at": now_iso()}));
    apply_join_role(doc, &u);
    true
}

/// `FEATURED` şablonundan kurulan, herkese açık örnek topluluk (ilk katılımda).
pub fn featured_seed(cfg: &Config, account: &Value, id: &str) -> Option<Value> {
    let t = FEATURED.iter().find(|t| featured_id(t.0) == id)?;
    let owner = cfg.admin_credentials().map(|c| c.0.to_string()).unwrap_or_else(|| s(account, "username").to_string());
    Some(json!({"id": id, "name": t.1, "icon": "", "invite_code": format!("BCD-{}", hex::encode(rand::random::<[u8; 4]>()).to_uppercase()),
        "owner": owner, "agents_enabled": false, "created_at": now_iso(), "members": [], "is_public": true, "featured": true,
        "category": t.2, "description": t.3, "banner_url": "",
        "channels": [{"name": "genel", "label": "genel", "kind": "text"}, {"name": "sohbet", "label": "Sohbet", "kind": "voice"}]}))
}

/// Boost: (önceki seviye) döner; doc güncellenir.
pub fn apply_boost(doc: &mut Value, account: &Value, amount: i64) -> Result<i64, CErr> {
    require(doc, account, None)?;
    let add = amount.clamp(1, 14);
    let before = int(doc.get("boost_level"));
    let count = int(doc.get("boost_count")).max(0) + add;
    doc["boost_count"] = json!(count);
    doc["boost_level"] = json!(boost_level_for(count));
    let name = if s(account, "name").is_empty() { s(account, "username") } else { s(account, "name") };
    let mut boosters = doc.get("boosters").and_then(Value::as_array).cloned().unwrap_or_default();
    boosters.push(json!({"username": s(account, "username"), "name": name, "at": chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.6f+00:00").to_string(), "amount": add}));
    let tail = boosters.len().saturating_sub(80);
    doc["boosters"] = Value::Array(boosters.split_off(tail));
    Ok(before)
}

fn bots_of(doc: &mut Value) -> &mut Vec<Value> {
    let clean: Vec<Value> = doc.get("bots").and_then(Value::as_array).into_iter().flatten().filter(|b| b.is_object() && !s(b, "id").is_empty()).cloned().collect();
    doc["bots"] = Value::Array(clean);
    doc["bots"].as_array_mut().unwrap()
}

fn bot_view(b: &Value, prompt: bool) -> Value {
    let mut v = json!({"id": s(b, "id"), "name": s(b, "name"), "role": s(b, "role"), "color": s(b, "color")});
    if prompt { v["prompt"] = json!(s(b, "prompt")); }
    v
}

pub fn add_bot(doc: &mut Value, account: &Value, name: &str, role: &str, prompt: &str) -> Result<Value, CErr> {
    if s(account, "username").is_empty() { return Err(CErr(401, "Topluluklar için giriş yapın.".into())); }
    require(doc, account, Some("manage_server"))?;
    let lab = label(name, "Bot adı", 2, 32)?;
    let job: String = role.trim().chars().take(48).collect();
    let directive: String = prompt.trim().chars().take(2000).collect();
    let bots = bots_of(doc);
    if bots.len() >= MAX_BOTS { return Err(CErr(422, format!("Bir toplulukta en fazla {MAX_BOTS} bot olabilir."))); }
    if bots.iter().any(|b| cfold(s(b, "name")) == cfold(&lab)) { return Err(CErr(409, "Bu adla bir bot zaten var.".into())); }
    let color = BOT_COLORS.iter().find(|c| !bots.iter().any(|b| s(b, "color") == **c)).copied().unwrap_or(BOT_COLORS[bots.len() % BOT_COLORS.len()]);
    let bot = json!({"id": format!("bot-{}", hex::encode(rand::random::<[u8; 5]>())), "name": lab, "role": job, "prompt": directive, "color": color, "created_at": now_iso()});
    bots.push(bot.clone());
    Ok(bot_view(&bot, true))
}

pub fn remove_bot(doc: &mut Value, account: &Value, bot_id: &str) -> Result<(), CErr> {
    if s(account, "username").is_empty() { return Err(CErr(401, "Topluluklar için giriş yapın.".into())); }
    require(doc, account, Some("manage_server"))?;
    let bots = bots_of(doc);
    let before = bots.len();
    bots.retain(|b| s(b, "id") != bot_id);
    if bots.len() == before { return Err(CErr(404, "Bot bulunamadı.".into())); }
    Ok(())
}

const DELETE_MARK: &str = "__delete";

/// Yalnız kurucu; ana topluluk silinemez. Belge, `edit` bitişinde silinir.
pub fn delete(doc: &mut Value, account: &Value) -> Result<(), CErr> {
    if s(account, "username").is_empty() { return Err(CErr(401, "Topluluklar için giriş yapın.".into())); }
    let role = require(doc, account, None)?;
    if s(doc, "id") == DEFAULT_ID { return Err(CErr(403, "Ana topluluk silinemez.".into())); }
    if s(&role, "id") != "owner" { return Err(CErr(403, "Topluluğu yalnız kurucu silebilir.".into())); }
    doc[DELETE_MARK] = json!(true);
    Ok(())
}

// ---- Ayrıntı görünümü (GET /{id}) ----

const PERMISSION_LABELS: [(&str, &str); 7] = [
    ("manage_server", "Sunucu ayarları"), ("manage_channels", "Kanal oluşturma / silme"), ("manage_roles", "Rol atama ve rol yönetimi"),
    ("kick_members", "Üye atma"), ("delete_messages", "Mesaj silme"), ("view_members", "Üye listesini görüntüleme"),
    ("pin_channels", "Kanal sabitleme (herkese görünür)"),
];

fn pyint(v: Option<&Value>) -> i64 {
    match v {
        Some(Value::Number(n)) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)).unwrap_or(0),
        Some(Value::String(t)) => t.trim().parse().unwrap_or(0),
        Some(Value::Bool(b)) => *b as i64,
        _ => 0,
    }
}

fn pystr(v: Option<&Value>) -> String {
    match v { None | Some(Value::Null) => String::new(), Some(Value::String(t)) => t.clone(), Some(Value::Bool(b)) => if *b { "True".into() } else { "False".into() }, Some(o) => o.to_string() }
}

/// `_access_view`: kilit / roller / limit / ses meta alanları.
pub fn access_view(row: &Value) -> Value {
    let roles: Vec<Value> = match row.get("allowed_roles") {
        Some(Value::Array(a)) => a.clone(),
        Some(Value::String(t)) => serde_json::from_str::<Value>(if t.is_empty() { "[]" } else { t }).ok().and_then(|v| v.as_array().cloned()).unwrap_or_default(),
        _ => vec![],
    };
    let roles: Vec<Value> = roles.iter().map(|r| pystr(Some(r))).filter(|t| !t.trim().is_empty()).map(Value::String).collect();
    let limit = match row.get("max_users") { Some(v) if !v.is_null() => pyint(Some(v)), _ => pyint(row.get("user_limit")) };
    let mut bitrate = match pyint(row.get("bitrate")) { 0 => 64, b => b };
    if ![64, 128, 256, 384].contains(&bitrate) { bitrate = 64; }
    let locked = truthy(row.get("is_locked")) || truthy(row.get("is_private"));
    let mut out = row.clone();
    let o = out.as_object_mut().unwrap();
    let limit = limit.clamp(0, 99);
    o.insert("is_locked".into(), json!(locked));
    o.insert("is_private".into(), json!(locked));
    o.insert("allowed_roles".into(), Value::Array(roles));
    o.insert("max_users".into(), json!(limit));
    o.insert("user_limit".into(), json!(limit));
    o.insert("bitrate".into(), json!(bitrate));
    for k in ["is_stage", "is_temp_generator", "is_temporary"] { let b = truthy(row.get(k)); o.insert(k.into(), json!(b)); }
    o.insert("owner_id".into(), json!(pystr(row.get("owner_id")).chars().take(64).collect::<String>()));
    let chat = match row.get("chat_enabled") { None | Some(Value::Null) => true, v => truthy(v) };
    o.insert("chat_enabled".into(), json!(chat));
    o.insert("category_id".into(), json!(pystr(row.get("category_id")).trim().chars().take(24).collect::<String>()));
    out
}

/// Ana topluluğun kanalları: ofis veritabanı (`channels` / `office_channels`).
pub async fn office_channels(db: &Db) -> Result<Vec<Value>, String> {
    use crate::db::Kind;
    let cols = format!("name, label, kind, is_locked, {}, max_users, bitrate, is_stage, is_temp_generator, is_temporary, owner_id, chat_enabled", db.jsonout("allowed_roles"));
    let table = if db.is_pg() { "office_channels" } else { "channels" };
    let cast = |c: &str| if db.is_pg() { format!("{c}::int") } else { c.to_string() };
    let cols = cols.replace("is_locked,", &format!("{},", cast("is_locked"))).replace("is_stage,", &format!("{},", cast("is_stage")))
        .replace("is_temp_generator,", &format!("{},", cast("is_temp_generator"))).replace("is_temporary,", &format!("{},", cast("is_temporary")))
        .replace("chat_enabled", &cast("chat_enabled")).replace("max_users,", &format!("{},", cast("max_users"))).replace("bitrate,", &format!("{},", cast("bitrate")));
    let rows = db.fetch(&format!("select {cols} from {table} order by name"), vec![], &[Kind::S, Kind::S, Kind::S, Kind::I, Kind::S, Kind::I, Kind::I, Kind::I, Kind::I, Kind::I, Kind::S, Kind::I]).await?;
    Ok(rows.into_iter().map(|r| {
        let mut row = json!({"name": r[0], "label": r[1], "kind": r[2], "is_locked": r[3] != json!(0), "allowed_roles": r[4].as_str().unwrap_or("[]"),
            "max_users": r[5], "bitrate": r[6], "is_stage": r[7] != json!(0), "is_temp_generator": r[8] != json!(0), "is_temporary": r[9] != json!(0),
            "owner_id": r[10], "chat_enabled": r[11] != json!(0)});
        row = access_view(&row);
        row["key"] = row["name"].clone();
        row
    }).collect())
}

fn clean_categories(doc: &Value) -> Vec<Value> {
    doc.get("categories").and_then(Value::as_array).into_iter().flatten().filter(|c| c.is_object() && truthy(c.get("id")) && truthy(c.get("name")))
        .map(|c| json!({"id": pystr(c.get("id")).chars().take(24).collect::<String>(), "name": pystr(c.get("name")).trim().chars().take(40).collect::<String>(), "collapsed": truthy(c.get("collapsed"))})).collect()
}

fn clean_role_rules(doc: &Value) -> Value {
    let rules = doc.get("role_rules").filter(|r| r.is_object()).cloned().unwrap_or(json!({}));
    let reactions: Vec<Value> = rules.get("reactions").and_then(Value::as_array).into_iter().flatten()
        .filter(|r| r.is_object() && truthy(r.get("emoji")) && truthy(r.get("role_id")))
        .map(|r| json!({"mid": pystr(r.get("mid")).chars().take(40).collect::<String>(), "emoji": pystr(r.get("emoji")).chars().take(16).collect::<String>(),
            "role_id": pystr(r.get("role_id")).chars().take(20).collect::<String>(), "channel": pystr(r.get("channel")).chars().take(80).collect::<String>()})).take(40).collect();
    json!({"join_role": pystr(rules.get("join_role")).trim().chars().take(20).collect::<String>(), "reactions": reactions})
}

fn my_settings_of(doc: &Value, key: &str) -> Value {
    match doc.get("member_settings").and_then(|m| m.get(key)).filter(|v| v.is_object()) {
        Some(v) => {
            let n = pystr(v.get("notify")); let n = if n.is_empty() { "all".to_string() } else { n };
            json!({"notify": if ["all", "mentions", "mute"].contains(&n.as_str()) { n } else { "all".into() },
                   "allow_dm": v.get("allow_dm").map(|x| truthy(Some(x))).unwrap_or(true), "show_activity": v.get("show_activity").map(|x| truthy(Some(x))).unwrap_or(true)})
        }
        None => json!({"notify": "all", "allow_dm": true, "show_activity": true}),
    }
}

/// `_people`: hesap kaydından üye listesi.
fn people(cfg: &Config, store: &Value, doc: &Value) -> Vec<Value> {
    let mut accounts: Vec<(String, Value)> = vec![];
    let mut put = |k: String, v: Value| match accounts.iter_mut().find(|(n, _)| *n == k) { Some(slot) => slot.1 = v, None => accounts.push((k, v)) };
    if let Some((n, _)) = cfg.admin_credentials() {
        let p = crate::auth::founder_profile(store);
        put(cfold(n), json!({"username": n, "name": p["name"], "title": p["title"], "role": "founder", "avatar": crate::auth::clean_avatar(s(&p, "avatar"))}));
    }
    for u in store["users"].as_array().into_iter().flatten() {
        if u.is_object() && !s(u, "username").is_empty() && !truthy(u.get("disabled")) {
            let name = if s(u, "name").is_empty() { s(u, "username") } else { s(u, "name") };
            put(cfold(s(u, "username")), json!({"username": s(u, "username"), "name": name, "title": s(u, "title"), "role": "employee", "avatar": crate::auth::clean_avatar(s(u, "avatar"))}));
        }
    }
    let candidates: Vec<Value> = if s(doc, "id") == DEFAULT_ID { accounts.iter().map(|(_, v)| v.clone()).collect() } else {
        let mut names = vec![s(doc, "owner").to_string()];
        names.extend(doc["members"].as_array().unwrap().iter().map(|m| s(m, "username").to_string()));
        names.iter().filter_map(|n| accounts.iter().find(|(k, _)| *k == cfold(n)).map(|(_, v)| v.clone())).collect()
    };
    let mut seen = HashSet::new();
    let mut out = vec![];
    for a in candidates {
        if !seen.insert(cfold(s(&a, "username"))) { continue; }
        if let Some(role) = member_role(doc, Some(&a)) {
            out.push(json!({"username": a["username"], "name": a["name"], "title": a["title"], "avatar": a["avatar"], "role": role["id"], "rank": role["rank"]}));
        }
    }
    out.sort_by(|x, y| (-int(x.get("rank"))).cmp(&(-int(y.get("rank")))).then_with(|| fold(s(x, "name")).cmp(&fold(s(y, "name")))));
    out
}

pub fn detail(cfg: &Config, store: &Value, doc: &Value, account: &Value, office: Vec<Value>, installed: Vec<Value>) -> Result<Value, CErr> {
    if s(doc, "id") != DEFAULT_ID && s(account, "username").is_empty() { return Err(CErr(401, "Topluluklar için giriş yapın.".into())); }
    require(doc, account, None)?;
    let mut view = summary(cfg, store, doc, Some(account));
    let ppl = people(cfg, store, doc);
    let can_view = ["view_members", "manage_roles", "kick_members"].iter().any(|p| can(doc, Some(account), p));
    let members: Vec<Value> = if can_view { ppl } else {
        let me = cfold(s(account, "username"));
        if me.is_empty() { vec![] } else { ppl.into_iter().filter(|r| cfold(s(r, "username")) == me).collect() }
    };
    let channels: Vec<Value> = if s(doc, "id") == DEFAULT_ID { office } else {
        doc["channels"].as_array().unwrap().iter().filter(|c| c.is_object() && !s(c, "name").is_empty())
            .map(|c| { let mut v = access_view(c); v["key"] = json!(format!("{}:{}", s(doc, "id"), s(c, "name"))); v }).collect()
    };
    let mut roles = doc["roles"].as_array().unwrap().clone();
    roles.sort_by_key(|r| -int(r.get("rank")));
    let managing = can(doc, Some(account), "manage_server");
    let bots: Vec<Value> = doc.get("bots").and_then(Value::as_array).into_iter().flatten().filter(|b| b.is_object() && !s(b, "id").is_empty()).map(|b| bot_view(b, managing)).collect();
    let labels: Map<String, Value> = PERMISSION_LABELS.iter().map(|(k, v)| (k.to_string(), json!(v))).collect();
    let o = view.as_object_mut().unwrap();
    o.insert("channels".into(), Value::Array(channels));
    o.insert("categories".into(), Value::Array(clean_categories(doc)));
    o.insert("roles".into(), Value::Array(roles.iter().map(role_view).collect()));
    o.insert("members".into(), Value::Array(members));
    o.insert("members_hidden".into(), json!(!can_view));
    o.insert("permission_labels".into(), Value::Object(labels));
    o.insert("my_settings".into(), my_settings_of(doc, &cfold(s(account, "username"))));
    o.insert("role_rules".into(), clean_role_rules(doc));
    o.insert("bots".into(), Value::Array(bots));
    o.insert("installed_bots".into(), Value::Array(installed));
    if managing { o.insert("invite_code".into(), json!(s(doc, "invite_code"))); }
    Ok(view)
}

// ---- Topluluk kanalları (ana topluluk ofis veritabanında kalır; Python'a aktarılır) ----

pub const MAX_CHANNELS: usize = 40;
pub const PUBLIC_KEYS: [&str; 16] = ["key", "name", "label", "kind", "is_locked", "is_private", "allowed_roles", "max_users", "user_limit", "bitrate", "is_stage", "is_temp_generator", "is_temporary", "owner_id", "chat_enabled", "category_id"];

pub fn channel_key(cid: &str, name: &str) -> String { if cid == DEFAULT_ID { name.to_string() } else { format!("{cid}:{name}") } }

/// `channel_public(row)` + `key`.
pub fn channel_public(row: &Value, key: &str) -> Value {
    let view = access_view(row);
    let mut out = Map::new();
    for k in PUBLIC_KEYS {
        if k == "key" { out.insert("key".into(), json!(key)); }
        else if let Some(v) = view.get(k) { out.insert(k.into(), v.clone()); }
        else if ["name", "label", "kind"].contains(&k) { out.insert(k.into(), Value::Null); }
    }
    Value::Object(out)
}

pub fn slug(v: &str) -> String {
    let words = v.split_whitespace().collect::<Vec<_>>().join(" ");
    let mapped: String = words.chars().map(|c| match c { 'ı' | 'İ' => 'i', 'ş' | 'Ş' => 's', 'ğ' | 'Ğ' => 'g', 'ü' | 'Ü' => 'u', 'ö' | 'Ö' => 'o', 'ç' | 'Ç' => 'c', c => c }).collect();
    let mut out = String::new();
    let mut dash = false;
    for c in fold(&mapped).chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() { if dash && !out.is_empty() { out.push('-'); } dash = false; out.push(c); } else { dash = true; }
    }
    out.chars().take(32).collect()
}

fn channel_re(slug: &str) -> bool {
    let mut it = slug.chars();
    matches!(it.next(), Some(c) if c.is_ascii_lowercase() || c.is_ascii_digit()) && slug.len() <= 32 && it.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn category_id(doc: &Value, wanted: Option<&str>) -> Result<String, CErr> {
    let w = wanted.unwrap_or("").trim();
    if w.is_empty() { return Ok(String::new()); }
    if doc["categories"].as_array().map(|a| a.iter().any(|c| s(c, "id") == w)).unwrap_or(false) { Ok(w.to_string()) } else { Err(CErr(422, "Kategori bulunamadı.".into())) }
}

fn parse_kind(kind: &str) -> Result<(&'static str, bool, bool, bool), CErr> {
    // (kind, locked, temp_generator, stage)
    let f = fold(&kind.split_whitespace().collect::<Vec<_>>().join(" "));
    Ok(match f.as_str() {
        "text" | "metin" | "metin kanalı" => ("text", false, false, false),
        "locked-voice" | "kilitli sesli" | "kilitli sesli oda" => ("voice", true, false, false),
        "generator" | "temp-generator" | "özel oda oluşturucu" | "ozel oda olusturucu" => ("voice", false, true, false),
        "stage" | "sahne" | "yayın" | "yayin" => ("voice", false, false, true),
        "voice" | "sesli" | "sesli kanal" | "sesli oda" => ("voice", false, false, false),
        _ => return Err(CErr(422, "Kanal türü metin veya sesli olmalı.".into())),
    })
}

#[derive(Default, Clone)]
pub struct NewChannel {
    pub name: String, pub kind: String, pub category_id: Option<String>, pub max_users: Option<i64>,
    pub is_locked: Option<bool>, pub allowed_roles: Option<Vec<Value>>, pub bitrate: Option<i64>,
    pub is_stage: Option<bool>, pub is_temp_generator: Option<bool>, pub chat_enabled: Option<bool>,
    pub is_temporary: bool, pub owner_id: String,
}

fn push_channel(doc: &mut Value, a: &NewChannel) -> Result<Value, CErr> {
    let (stored_kind, k_locked, k_gen, k_stage) = parse_kind(&a.kind)?;
    let lab = label(&a.name, "Kanal adı", 2, 40)?;
    let sl = slug(&lab);
    if !channel_re(&sl) { return Err(CErr(422, "Kanal adı en az 2 harf veya rakam içermeli.".into())); }
    let cat = category_id(doc, a.category_id.as_deref())?;
    let limit = a.max_users.unwrap_or(0).clamp(0, 99);
    let bitrate = match a.bitrate { Some(b) if b != 0 => b, _ => 64 };
    let bitrate = if [64, 128, 256, 384].contains(&bitrate) { bitrate } else { 64 };
    let locked = a.is_locked.unwrap_or(k_locked) || k_locked;
    let roles: Vec<Value> = a.allowed_roles.iter().flatten().filter_map(Value::as_str).filter(|t| !t.trim().is_empty()).map(|t| json!(t)).collect();
    let chs = doc.get_mut("channels").and_then(Value::as_array_mut).ok_or_else(|| CErr(404, "Topluluk bulunamadı.".into()))?;
    if chs.iter().any(|c| s(c, "name") == sl) { return Err(CErr(409, "Bu kanal zaten var.".into())); }
    if chs.len() >= MAX_CHANNELS { return Err(CErr(403, "Kanal sınırına ulaşıldı.".into())); }
    let row = json!({"name": sl, "label": lab, "kind": stored_kind, "is_locked": locked, "allowed_roles": roles, "max_users": limit, "bitrate": bitrate,
        "is_stage": a.is_stage.unwrap_or(k_stage), "is_temp_generator": a.is_temp_generator.unwrap_or(k_gen),
        "is_temporary": a.is_temporary, "owner_id": a.owner_id.chars().take(64).collect::<String>(),
        "chat_enabled": a.chat_enabled.unwrap_or(true), "category_id": cat});
    chs.push(row.clone());
    Ok(row)
}

pub fn add_channel(doc: &mut Value, account: &Value, a: &NewChannel) -> Result<Value, CErr> {
    require(doc, account, Some("manage_channels"))?;
    let row = push_channel(doc, a)?;
    Ok(channel_public(&row, &channel_key(s(doc, "id"), s(&row, "name"))))
}

pub fn spawn_temp(doc: &mut Value, account: &Value, generator: &str) -> Result<Value, CErr> {
    if member_role(doc, Some(account)).is_none() && s(account, "role") != "founder" { return Err(CErr(403, "Bu sunucuya üye değilsiniz.".into())); }
    let username = s(account, "username").trim().to_string();
    if username.is_empty() { return Err(CErr(401, "Oturum gerekli.".into())); }
    let cid = s(doc, "id").to_string();
    let gen = doc["channels"].as_array().and_then(|a| a.iter().find(|c| s(c, "name") == generator)).map(access_view);
    let Some(gen) = gen.filter(|g| truthy(g.get("is_temp_generator"))) else { return Err(CErr(404, "Özel oda oluşturucu bulunamadı.".into())) };
    if let Some(item) = doc["channels"].as_array().into_iter().flatten().find(|c| { let v = access_view(c); truthy(v.get("is_temporary")) && fold(s(&v, "owner_id")) == fold(&username) }) {
        return Ok(channel_public(item, &channel_key(&cid, s(item, "name"))));
    }
    let display = { let n = s(account, "name").trim(); if n.is_empty() { username.clone() } else { n.to_string() } };
    let base: String = format!("{display}'nın Odası").chars().take(40).collect();
    let cat = Some(s(&gen, "category_id").to_string()).filter(|c| !c.is_empty());
    let chat = gen.get("chat_enabled").map(crate::auth::truthy).unwrap_or(true);
    for attempt in 1..48 {
        let lab: String = if attempt == 1 { base.clone() } else { format!("Özel Oda #{attempt}").chars().take(40).collect() };
        let a = NewChannel { name: lab, kind: "voice".into(), category_id: cat.clone(), max_users: Some(gen["max_users"].as_i64().unwrap_or(0)), bitrate: gen["bitrate"].as_i64(),
            chat_enabled: Some(chat), is_temporary: true, owner_id: username.clone(), ..Default::default() };
        match push_channel(doc, &a) {
            Ok(row) => return Ok(channel_public(&row, &channel_key(&cid, s(&row, "name")))),
            Err(CErr(409, _)) => continue,
            Err(e) => return Err(e),
        }
    }
    Err(CErr(403, "Geçici oda oluşturulamadı.".into()))
}

fn may_patch(doc: &Value, account: &Value, row: &Value) -> bool {
    if can(doc, Some(account), "manage_channels") { return true; }
    let owner = fold(s(row, "owner_id"));
    truthy(row.get("is_temporary")) && !owner.is_empty() && owner == fold(s(account, "username"))
}

#[derive(Default, Clone)]
pub struct ChPatch {
    pub label: Option<String>, pub is_locked: Option<bool>, pub allowed_roles: Option<Vec<Value>>, pub max_users: Option<i64>,
    pub category_id: Option<String>, pub bitrate: Option<i64>, pub is_stage: Option<bool>, pub is_temp_generator: Option<bool>, pub chat_enabled: Option<bool>,
}

pub fn patch_channel(doc: &mut Value, account: &Value, name: &str, p: &ChPatch) -> Result<Value, CErr> {
    let existing = doc["channels"].as_array().and_then(|a| a.iter().find(|c| s(c, "name") == name)).cloned().ok_or_else(|| CErr(404, "Kanal bulunamadı.".into()))?;
    if !may_patch(doc, account, &existing) { return Err(CErr(403, "Bu kanalı düzenleme yetkiniz yok.".into())); }
    let text = match &p.label { None => None, Some(l) => Some(label(l.trim().trim_start_matches('#').trim(), "Kanal adı", 2, 40)?) };
    let roles = match &p.allowed_roles {
        None => None,
        Some(list) => {
            let known: Vec<&str> = doc["roles"].as_array().into_iter().flatten().map(|r| s(r, "id")).collect();
            let mut out: Vec<Value> = vec![];
            for item in list {
                let id = item.as_str().unwrap_or("").trim();
                if id.is_empty() { continue; }
                if !known.contains(&id) { return Err(CErr(422, format!("Bilinmeyen rol: {id}"))); }
                if !out.iter().any(|x| x.as_str() == Some(id)) { out.push(json!(id)); }
            }
            Some(out)
        }
    };
    let cat = match &p.category_id { None => None, Some(c) => Some(category_id(doc, Some(c))?) };
    if let Some(l) = p.max_users { if !(0..=99).contains(&l) { return Err(CErr(422, "Kullanıcı limiti 0–99 arasında olmalı (0 = sınırsız).".into())); } }
    if let Some(r) = p.bitrate { if ![64, 128, 256, 384].contains(&r) { return Err(CErr(422, "Bitrate 64, 128, 256 veya 384 olmalı.".into())); } }
    let touch = p.is_locked.is_some() || roles.is_some() || p.max_users.is_some() || p.bitrate.is_some() || p.is_stage.is_some() || p.is_temp_generator.is_some() || p.chat_enabled.is_some();
    if text.is_none() && !touch && cat.is_none() { return Err(CErr(422, "Güncellenecek alan yok.".into())); }
    let cid = s(doc, "id").to_string();
    let row = doc["channels"].as_array_mut().and_then(|a| a.iter_mut().find(|c| s(c, "name") == name)).ok_or_else(|| CErr(404, "Kanal bulunamadı.".into()))?;
    if let Some(t) = text { row["label"] = json!(t); }
    if let Some(v) = p.is_locked { row["is_locked"] = json!(v); }
    if let Some(r) = roles { row["allowed_roles"] = Value::Array(r); }
    if let Some(v) = p.max_users { row["max_users"] = json!(v); }
    if let Some(v) = p.bitrate { row["bitrate"] = json!(v); }
    if let Some(v) = p.is_stage { row["is_stage"] = json!(v); }
    if let Some(v) = p.is_temp_generator { row["is_temp_generator"] = json!(v); }
    if let Some(v) = p.chat_enabled { row["chat_enabled"] = json!(v); }
    if let Some(c) = cat { row["category_id"] = json!(c); }
    let row = row.clone();
    Ok(channel_public(&row, &channel_key(&cid, name)))
}

/// Silinen satır (anahtarlı) döner; mesaj geçmişini çağıran siler.
pub fn remove_channel(doc: &mut Value, account: &Value, name: &str) -> Result<Value, CErr> {
    let existing = doc["channels"].as_array().and_then(|a| a.iter().find(|c| s(c, "name") == name)).cloned().ok_or_else(|| CErr(404, "Kanal bulunamadı.".into()))?;
    if !may_patch(doc, account, &existing) && !can(doc, Some(account), "manage_channels") { return Err(CErr(403, "Bu kanalı silme yetkiniz yok.".into())); }
    let chs = doc["channels"].as_array_mut().unwrap();
    if !chs.iter().any(|c| s(c, "kind") == "text" && s(c, "name") != name) { return Err(CErr(422, "En az bir metin kanalı kalmalı.".into())); }
    chs.retain(|c| s(c, "name") != name);
    let key = channel_key(s(doc, "id"), name);
    let mut row = existing;
    row["key"] = json!(key);
    Ok(row)
}

// ---- Ana topluluk kanalları: ofis veritabanı (`channels` / `office_channels`); Python `api/db.py` ----

fn office_table(db: &Db) -> &'static str { if db.is_pg() { "office_channels" } else { "channels" } }
fn pgb(db: &Db, n: usize) -> String { if db.is_pg() { format!("(${n}::bigint <> 0)") } else { format!("${n}") } }
fn pgi(db: &Db, n: usize) -> String { if db.is_pg() { format!("${n}::bigint::int") } else { format!("${n}") } }
fn dberr(e: String) -> CErr { CErr(500, e) }

/// Python `list_channels` (önbelleksiz) + Python tarafı `load("bcd")` belgesi.
pub async fn office_ctx(cfg: &Config, db: &Db) -> Result<(Value, Vec<Value>), CErr> {
    let docs = all(cfg, Some(db)).await.map_err(dberr)?;
    let doc = docs.into_iter().find(|d| d["id"].as_str() == Some(DEFAULT_ID)).ok_or_else(|| CErr(404, "Topluluk bulunamadı.".into()))?;
    Ok((doc, office_channels(db).await.map_err(dberr)?))
}

fn office_public(row: &Value, key: &str) -> Value {
    let mut r = row.clone();
    r["category_id"] = json!("");
    channel_public(&r, key)
}

/// `api.db.create_channel`: satır eklenir, Python ile aynı hata sırası.
async fn office_insert(db: &Db, a: &NewChannel) -> Result<Value, CErr> {
    use crate::db::Arg;
    let (stored, k_locked, k_gen, k_stage) = parse_kind(&a.kind)?;
    let lab: String = a.name.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(40).collect();
    let sl = slug(&lab);
    if sl.chars().count() < 2 { return Err(CErr(422, "Kanal adı en az 2 karakter olmalı.".into())); }
    let limit = a.max_users.unwrap_or(0).clamp(0, 99);
    let bitrate = match a.bitrate { Some(b) if b != 0 => b, _ => 64 };
    let bitrate = if [64, 128, 256, 384].contains(&bitrate) { bitrate } else { 64 };
    let locked = a.is_locked.unwrap_or(k_locked) || k_locked;
    let (stage, gen, chat) = (a.is_stage.unwrap_or(k_stage), a.is_temp_generator.unwrap_or(k_gen), a.chat_enabled.unwrap_or(true));
    let roles = Value::Array(a.allowed_roles.clone().unwrap_or_default());
    let owner: String = a.owner_id.chars().take(64).collect();
    let b = |v: bool| Arg::I(v as i64);
    let sql = format!("insert into {} (name, label, kind, is_locked, allowed_roles, max_users, bitrate, is_stage, is_temp_generator, is_temporary, owner_id, chat_enabled) values ($1, $2, $3, {}, {}, {}, {}, {}, {}, {}, $11, {}) on conflict (name) do nothing",
        office_table(db), pgb(db, 4), db.jsonin(5), pgi(db, 6), pgi(db, 7), pgb(db, 8), pgb(db, 9), pgb(db, 10), pgb(db, 12));
    let n = db.exec(&sql, vec![Arg::S(sl.clone()), Arg::S(lab.clone()), Arg::S(stored.into()), b(locked), Arg::S(roles.to_string()), Arg::I(limit), Arg::I(bitrate),
        b(stage), b(gen), b(a.is_temporary), Arg::S(owner.clone()), b(chat)]).await.map_err(dberr)?;
    if n == 0 { return Err(CErr(409, "Bu kanal zaten var.".into())); }
    let row = json!({"name": sl, "label": lab, "kind": stored, "is_locked": locked, "allowed_roles": roles, "max_users": limit, "bitrate": bitrate,
        "is_stage": stage, "is_temp_generator": gen, "is_temporary": a.is_temporary, "owner_id": owner, "chat_enabled": chat});
    Ok(office_public(&row, &sl))
}

pub async fn office_add(cfg: &Config, db: &Db, account: &Value, a: &NewChannel) -> Result<Value, CErr> {
    let (doc, _) = office_ctx(cfg, db).await?;
    require(&doc, account, Some("manage_channels"))?;
    office_insert(db, a).await
}

pub async fn office_spawn(cfg: &Config, db: &Db, account: &Value, generator: &str) -> Result<Value, CErr> {
    let (doc, rows) = office_ctx(cfg, db).await?;
    if member_role(&doc, Some(account)).is_none() && s(account, "role") != "founder" { return Err(CErr(403, "Bu sunucuya üye değilsiniz.".into())); }
    let username = s(account, "username").trim().to_string();
    if username.is_empty() { return Err(CErr(401, "Oturum gerekli.".into())); }
    let gen = rows.iter().find(|c| s(c, "name") == generator).cloned();
    let Some(gen) = gen.filter(|g| truthy(g.get("is_temp_generator"))) else { return Err(CErr(404, "Özel oda oluşturucu bulunamadı.".into())) };
    if let Some(item) = rows.iter().find(|c| truthy(c.get("is_temporary")) && fold(s(c, "owner_id")) == fold(&username)) {
        return Ok(office_public(item, s(item, "name")));
    }
    let display = { let n = s(account, "name").trim(); if n.is_empty() { username.clone() } else { n.to_string() } };
    let base: String = format!("{display}'nın Odası").chars().take(40).collect();
    let actor = if can(&doc, Some(account), "manage_channels") { account.clone() } else { json!({"username": s(&doc, "owner"), "role": "founder"}) };
    require(&doc, &actor, Some("manage_channels"))?;
    let chat = gen.get("chat_enabled").map(crate::auth::truthy).unwrap_or(true);
    for attempt in 1..48 {
        let lab: String = if attempt == 1 { base.clone() } else { format!("Özel Oda #{attempt}").chars().take(40).collect() };
        let a = NewChannel { name: lab, kind: "voice".into(), max_users: Some(gen["max_users"].as_i64().unwrap_or(0)), bitrate: gen["bitrate"].as_i64(),
            chat_enabled: Some(chat), is_temporary: true, owner_id: username.clone(), ..Default::default() };
        match office_insert(db, &a).await {
            Ok(row) => return Ok(row),
            Err(CErr(409, _)) => continue,
            Err(e) => return Err(e),
        }
    }
    Err(CErr(403, "Geçici oda oluşturulamadı.".into()))
}

/// Ana topluluk: `patch_channel` kuralları aynı; satır ofis tablosuna yazılır. Kategori doğrulanır ama saklanmaz.
pub async fn office_patch(cfg: &Config, db: &Db, account: &Value, name: &str, p: &ChPatch) -> Result<Value, CErr> {
    use crate::db::Arg;
    let (mut doc, rows) = office_ctx(cfg, db).await?;
    if !rows.iter().any(|c| s(c, "name") == name) { return Err(CErr(404, "Kanal bulunamadı.".into())); }
    // Türetilmiş alanlar (`is_private`, `user_limit`, `key`) tabloda yok; kalırsa `access_view` eski kilidi geri getirir.
    doc["channels"] = Value::Array(rows.into_iter().map(|mut r| { if let Some(o) = r.as_object_mut() { for k in ["is_private", "user_limit", "key", "category_id"] { o.remove(k); } } r }).collect());
    let public = patch_channel(&mut doc, account, name, p)?;
    let row = doc["channels"].as_array().and_then(|a| a.iter().find(|c| s(c, "name") == name)).cloned().ok_or_else(|| CErr(404, "Kanal bulunamadı.".into()))?;
    let roles = Value::Array(row["allowed_roles"].as_array().cloned().unwrap_or_default());
    let b = |k: &str| Arg::I(truthy(row.get(k)) as i64);
    let sql = format!("update {} set label = $1, is_locked = {}, allowed_roles = {}, max_users = {}, bitrate = {}, is_stage = {}, is_temp_generator = {}, chat_enabled = {} where name = $9",
        office_table(db), pgb(db, 2), db.jsonin(3), pgi(db, 4), pgi(db, 5), pgb(db, 6), pgb(db, 7), pgb(db, 8));
    let n = db.exec(&sql, vec![Arg::S(s(&row, "label").to_string()), b("is_locked"), Arg::S(roles.to_string()), Arg::I(row["max_users"].as_i64().unwrap_or(0)),
        Arg::I(row["bitrate"].as_i64().unwrap_or(64)), b("is_stage"), b("is_temp_generator"), b("chat_enabled"), Arg::S(name.to_string())]).await.map_err(dberr)?;
    if n == 0 { return Err(CErr(404, "Kanal bulunamadı.".into())); }
    let mut out = public;
    out["category_id"] = json!("");
    Ok(out)
}

pub async fn office_remove(cfg: &Config, db: &Db, account: &Value, name: &str) -> Result<Value, CErr> {
    use crate::db::Arg;
    let (doc, rows) = office_ctx(cfg, db).await?;
    let existing = rows.iter().find(|c| s(c, "name") == name).cloned().ok_or_else(|| CErr(404, "Kanal bulunamadı.".into()))?;
    if !may_patch(&doc, account, &existing) && !can(&doc, Some(account), "manage_channels") { return Err(CErr(403, "Bu kanalı silme yetkiniz yok.".into())); }
    if name == "room" { return Err(CErr(422, "Varsayılan sesli kanal silinemez; adını değiştirebilirsiniz.".into())); }
    if s(&existing, "kind") == "text" && !rows.iter().any(|c| s(c, "kind") == "text" && s(c, "name") != name) { return Err(CErr(422, "En az bir metin kanalı kalmalı.".into())); }
    let msgs = if db.is_pg() { "office_messages" } else { "messages" };
    db.exec(&format!("delete from {msgs} where channel = $1"), vec![Arg::S(name.to_string())]).await.map_err(dberr)?;
    db.exec(&format!("delete from {} where name = $1", office_table(db)), vec![Arg::S(name.to_string())]).await.map_err(dberr)?;
    let mut row = existing;
    row["key"] = json!(name);
    Ok(row)
}

pub async fn delete_channel_messages(db: Option<&Db>, key: &str) {
    let Some(db) = db else { return };
    let table = if db.is_pg() { "office_messages" } else { "messages" };
    let ph = if db.is_pg() { "$1" } else { "?" };
    let _ = db.exec(&format!("delete from {table} where channel = {ph}"), vec![crate::db::Arg::S(key.to_string())]).await;
}

/// Kullanıcı adı değişince sahiplik ve üyelik kayıtları yeni ada geçer (`tools.communities.rename_member`).
pub async fn rename_member(cfg: &Config, db: Option<&Db>, old: &str, new: &str) -> Result<(), String> {
    let (was, now) = (fold(old.trim()), new.to_string());
    for doc in all(cfg, db).await? {
        let id = s(&doc, "id").to_string();
        if id == DEFAULT_ID { continue; }
        let hit = fold(s(&doc, "owner").trim()) == was || doc["members"].as_array().map(|m| m.iter().any(|i| fold(s(i, "username").trim()) == was)).unwrap_or(false);
        if !hit { continue; }
        let (w, n) = (was.clone(), now.clone());
        let _ = edit(cfg, db, &id, move |d| {
            if fold(s(d, "owner").trim()) == w { d["owner"] = json!(n); }
            if let Some(m) = d.get_mut("members").and_then(Value::as_array_mut) {
                for i in m.iter_mut() { if fold(s(i, "username").trim()) == w { i["username"] = json!(n); } }
            }
            Ok(())
        }).await;
    }
    Ok(())
}

/// Ofis mesajlarının sahibi (silme yetkisi) yeni ada geçer (`api.db.rename_author`).
pub async fn rename_author(db: Option<&Db>, old: &str, new: &str) {
    let Some(db) = db else { return };
    let table = if db.is_pg() { "office_messages" } else { "messages" };
    let _ = db.exec(&format!("UPDATE {table} SET author_user = $1 WHERE lower(author_user) = lower($2)"), vec![new.into(), old.into()]).await;
}
