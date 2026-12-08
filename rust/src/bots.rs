//! `tools/bot_system.py` okuma tarafı: katalog, kurulu botlar, komutlar, özel botlar.
//! Resmi/öne çıkan katalog `scripts/gen_bot_catalog.py` ile üretilen JSON'dan gelir.
use crate::{store::Store, users::s};
use serde_json::{json, Value};
use std::sync::OnceLock;

const FOLDER: &str = "custom_bots";

struct Catalog { official: Vec<Value>, featured: Vec<Value>, perms: Value, data_access: Value }

fn cat() -> &'static Catalog {
    static C: OnceLock<Catalog> = OnceLock::new();
    C.get_or_init(|| {
        let v: Value = serde_json::from_str(include_str!("bots_catalog.json")).expect("bots_catalog.json");
        let list = |k: &str| v[k].as_array().cloned().unwrap_or_default();
        Catalog { official: list("official"), featured: list("featured"), perms: v["standard_perms"].clone(), data_access: v["data_access"].clone() }
    })
}

/// `str.casefold` yaklaşımı.
fn fold(t: &str) -> String { t.to_lowercase().replace('ß', "ss") }

/// `str(v or "")`
fn pys(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(t)) => t.clone(),
        Some(Value::Bool(false)) => String::new(),
        Some(Value::Bool(true)) => "True".into(),
        Some(o) => o.to_string(),
    }
}

fn matches(bot: &Value, query: &str, category: &str) -> bool {
    let (q, c) = (fold(query), fold(category));
    if !q.is_empty() {
        let blob = ["name", "short", "description", "category", "filter"].iter().map(|k| pys(bot.get(*k))).collect::<Vec<_>>().join(" ");
        if !fold(&blob).contains(&q) { return false; }
    }
    if !c.is_empty() && !["all", "tümü", "tumu"].contains(&c.as_str()) {
        let wanted: Vec<&str> = match c.as_str() {
            "moderasyon" => vec!["moderasyon"],
            "müzik" | "muzik" => vec!["müzik", "muzik"],
            "seviye & ekonomi" => vec!["seviye", "ekonomi", "xp"],
            "destek & çekiliş" => vec!["destek", "çekiliş", "cekilis", "ticket"],
            "yapay zeka" => vec!["yapay", "ai", "zeka"],
            "oyun" => vec!["oyun", "eğlence", "eglence"],
            "analitik" => vec!["analitik", "istatistik", "git"],
            "yayın & sosyal" => vec!["yayın", "yayin", "sosyal", "stream"],
            _ => vec![c.as_str()],
        };
        let hay = fold(&{ let f = pys(bot.get("filter")); if f.is_empty() { pys(bot.get("category")) } else { f } });
        if !wanted.iter().any(|t| hay.contains(t) || t.contains(hay.as_str())) && !hay.contains(&c) { return false; }
    }
    true
}

fn valid_id(id: &str) -> bool { (4..=40).contains(&id.chars().count()) && id.chars().all(|c| matches!(c, 'a'..='z' | '0'..='9' | '-')) }

/// `_load_custom` (liste içinden).
fn custom_from(docs: &[(String, Value)], id: &str) -> Option<Value> {
    if !valid_id(id) { return None; }
    let mut d = docs.iter().find(|(n, _)| n == id)?.1.clone();
    if !d.is_object() || s(&d, "id").is_empty() { return None; }
    let o = d.as_object_mut().unwrap();
    o.entry("tag").or_insert(json!("Bağımsız geliştirici"));
    o.entry("kind").or_insert(json!("community"));
    o.entry("commands").or_insert(json!([]));
    o.entry("permissions").or_insert(json!([]));
    Some(d)
}

pub async fn get_bot(st: &Store, id: &str) -> Result<Option<Value>, String> {
    let c = cat();
    if let Some(b) = c.official.iter().chain(&c.featured).find(|b| s(b, "id") == id) { return Ok(Some(b.clone())); }
    Ok(custom_from(&st.list(FOLDER).await?, id))
}

pub async fn catalog(st: &Store, q: &str, category: &str) -> Result<Value, String> {
    let c = cat();
    let featured: Vec<Value> = c.featured.iter().filter(|b| matches(b, q, category)).cloned().collect();
    let docs = st.list(FOLDER).await?;
    let mut custom: Vec<Value> = vec![];
    for (name, payload) in &docs {
        if !payload.is_object() || !crate::auth::truthy(payload.get("published").unwrap_or(&Value::Null)) { continue; }
        let id = { let i = pys(payload.get("id")); if i.is_empty() { name.clone() } else { i } };
        let Some(mut bot) = custom_from(&docs, &id) else { continue };
        if !crate::auth::truthy(bot.get("filter").unwrap_or(&Value::Null)) {
            bot["filter"] = if crate::auth::truthy(bot.get("category").unwrap_or(&Value::Null)) { bot["category"].clone() } else { json!("Topluluk") };
        }
        if matches(&bot, q, category) { custom.push(bot); }
    }
    custom.sort_by_key(|b| fold(&pys(b.get("name"))));
    let seen: Vec<String> = featured.iter().map(|b| s(b, "id").to_string()).collect();
    let mut community = featured;
    community.extend(custom.into_iter().filter(|b| !seen.contains(&s(b, "id").to_string())));
    Ok(json!({
        "official": c.official.iter().filter(|b| matches(b, q, category)).collect::<Vec<_>>(),
        "community": community,
        "filters": ["Tümü", "Moderasyon", "Müzik", "Seviye & Ekonomi", "Destek & Çekiliş", "Yapay Zeka", "Oyun", "Analitik", "Yayın & Sosyal"],
    }))
}

/// Yönetilebilir topluluklar: `manage_server` yetkisi olanlar (özet satırlarından).
pub fn manageable(rows: &Value) -> Value {
    json!(rows.as_array().into_iter().flatten().filter(|r| r["permissions"].as_array().map(|p| p.iter().any(|x| x == "manage_server")).unwrap_or(false))
        .map(|r| json!({"id": r["id"], "name": r["name"], "icon": if crate::auth::truthy(r.get("icon").unwrap_or(&Value::Null)) { r["icon"].clone() } else { json!("") }})).collect::<Vec<_>>())
}

/// `_ensure_installed`: kimlikli dict satırları.
pub fn installed_rows(doc: &Value) -> Vec<Value> {
    doc["installed_bots"].as_array().into_iter().flatten().filter(|i| i.is_object() && crate::auth::truthy(i.get("id").unwrap_or(&Value::Null))).cloned().collect()
}

pub async fn installed_view(st: &Store, doc: &Value) -> Result<Vec<Value>, String> {
    let mut out = vec![];
    for item in installed_rows(doc) {
        let Some(bot) = get_bot(st, &pys(item.get("id"))).await? else { continue };
        let mut v = serde_json::Map::new();
        for k in ["id", "name", "tag", "kind", "icon", "color", "short", "banner"] { v.insert(k.into(), bot.get(k).cloned().unwrap_or(Value::Null)); }
        v.insert("installed_at".into(), json!(pys(item.get("installed_at"))));
        out.push(Value::Object(v));
    }
    Ok(out)
}

pub async fn commands_for(st: &Store, doc: &Value) -> Result<Vec<Value>, String> {
    let mut out = vec![];
    for item in installed_rows(doc) {
        let Some(bot) = get_bot(st, &pys(item.get("id"))).await? else { continue };
        let icon = { let i = pys(bot.get("icon")); if i.is_empty() { "🤖".to_string() } else { i } };
        let base = |name: &Value, usage: String, desc: String| json!({"bot_id": bot["id"], "bot_name": bot["name"], "icon": icon, "name": if crate::auth::truthy(name) { name.clone() } else { json!("") }, "usage": usage, "desc": desc});
        for c in bot["commands"].as_array().into_iter().flatten() {
            let usage = { let u = pys(c.get("usage")); if u.is_empty() { pys(c.get("name")) } else { u } };
            out.push(base(c.get("name").unwrap_or(&Value::Null), usage, pys(c.get("desc"))));
        }
        for c in bot["custom_commands"].as_array().into_iter().flatten() {
            let desc = { let d = pys(c.get("desc")); if d.is_empty() { pys(c.get("response")).chars().take(80).collect() } else { d } };
            out.push(base(c.get("name").unwrap_or(&Value::Null), pys(c.get("name")), desc));
        }
    }
    Ok(out)
}

pub async fn my_custom(st: &Store, username: &str) -> Result<Vec<Value>, String> {
    let docs = st.list(FOLDER).await?;
    let mut rows = vec![];
    for (name, payload) in &docs {
        if !payload.is_object() || fold(&pys(payload.get("owner"))) != fold(username) { continue; }
        let id = { let i = pys(payload.get("id")); if i.is_empty() { name.clone() } else { i } };
        let Some(bot) = custom_from(&docs, &id) else { continue };
        let or = |k: &str, d: &str| { let v = pys(bot.get(k)); if v.is_empty() { json!(d) } else { json!(v) } };
        rows.push(json!({"id": bot["id"], "name": bot["name"], "short": or("short", ""), "published": crate::auth::truthy(bot.get("published").unwrap_or(&Value::Null)),
            "token": or("token", ""), "icon": or("icon", "🤖")}));
    }
    Ok(rows)
}

/// `/{bot_id}` ayrıntısı.
pub fn detail(bot: &Value, st_similar: Vec<Value>) -> Value {
    let c = cat();
    let mut safe = bot.clone();
    let o = safe.as_object_mut().unwrap();
    o.remove("token");
    o.entry("permissions").or_insert(c.perms.clone());
    o.entry("data_access").or_insert(c.data_access.clone());
    json!({"bot": safe, "similar": st_similar})
}

pub fn similar(bot: &Value, limit: usize) -> Vec<Value> {
    let c = cat();
    let id = s(bot, "id");
    let key = |b: &Value| { let f = pys(b.get("filter")); fold(&if f.is_empty() { pys(b.get("category")) } else { f }) };
    let cat_ = key(bot);
    let pool: Vec<&Value> = c.official.iter().chain(&c.featured).filter(|b| s(b, "id") != id).collect();
    let (same, rest): (Vec<&Value>, Vec<&Value>) = pool.into_iter().partition(|b| !cat_.is_empty() && key(b).contains(&cat_));
    same.into_iter().chain(rest).take(limit.clamp(1, 6)).map(|b| { let mut b = b.clone(); b.as_object_mut().unwrap().remove("data_access"); b }).collect()
}
