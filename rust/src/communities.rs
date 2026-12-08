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
