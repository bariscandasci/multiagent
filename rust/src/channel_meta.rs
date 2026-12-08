//! `tools/channel_meta.py`: kanal sabitlemeleri, bildirim tercihleri, sıralama (`data/kanal_meta.json`).
use crate::{store::Store, users::s};
use serde_json::{json, Value};

const NAME: &str = "kanal_meta.json";
const BASE_MODES: [&str; 4] = ["all", "mentions", "nothing", "mute"];

fn now() -> chrono::DateTime<chrono::Utc> { chrono::Utc::now() }
fn iso(d: chrono::DateTime<chrono::Utc>) -> String { d.format("%Y-%m-%dT%H:%M:%S+00:00").to_string() }

/// `_load`: eksik üst alanlar tamamlanır.
fn norm(doc: &mut Value) {
    if !doc.is_object() { *doc = json!({}); }
    let o = doc.as_object_mut().unwrap();
    for k in ["pins", "notify", "order", "pinned_channels"] {
        if !o.get(k).map(Value::is_object).unwrap_or(false) { o.insert(k.into(), json!({})); }
    }
}

async fn load(st: &Store) -> Result<Value, String> {
    let mut d = st.read(NAME).await?;
    norm(&mut d);
    Ok(d)
}

fn valid_mid(v: Option<&Value>) -> String {
    let t = match v { Some(Value::String(t)) => t.trim().to_string(), Some(Value::Null) | None => String::new(), Some(o) => py_str(o) };
    if t.is_empty() || ["null", "undefined", "none"].contains(&t.to_lowercase().as_str()) { String::new() } else { t }
}

fn py_str(v: &Value) -> String {
    match v { Value::String(t) => t.clone(), Value::Bool(b) => if *b { "True".into() } else { "False".into() }, Value::Null => "None".into(), o => o.to_string() }
}

fn pick(row: &Value) -> String {
    for k in ["mid", "id", "message_id"] {
        if row.get(k).map(crate::auth::truthy).unwrap_or(false) { return valid_mid(row.get(k)); }
    }
    String::new()
}

fn clean_pin_rows(rows: &[Value]) -> Vec<Value> {
    let mut seen = std::collections::HashSet::new();
    let mut out = vec![];
    for r in rows {
        if !r.is_object() { continue; }
        let mid = pick(r);
        if mid.is_empty() || !seen.insert(mid.clone()) { continue; }
        let mut n = r.clone();
        n["mid"] = json!(mid);
        out.push(n);
    }
    out
}

fn arr(v: Option<&Value>) -> Vec<Value> { v.and_then(Value::as_array).cloned().unwrap_or_default() }

pub async fn list_pins(st: &Store, channel: &str) -> Result<Vec<Value>, String> {
    let d = load(st).await?;
    let raw = arr(d["pins"].get(channel));
    let mut rows = clean_pin_rows(&raw);
    if rows.len() != raw.len() {
        let (c, r) = (channel.to_string(), rows.clone());
        st.update(NAME, move |doc| { norm(doc); doc["pins"][&c] = Value::Array(r); }).await?;
    }
    rows.sort_by(|a, b| s(b, "pinned_at").cmp(s(a, "pinned_at")));
    Ok(rows)
}

pub async fn pin_message(st: &Store, channel: &str, message: &Value, username: &str) -> Result<Vec<Value>, String> {
    let mid = pick(message);
    if mid.is_empty() { return Err("Mesaj kimliği yok.".into()); }
    let take = |keys: &[&str], n: usize| -> String {
        let v = keys.iter().find_map(|k| message.get(*k).filter(|x| crate::auth::truthy(x))).map(py_str).unwrap_or_default();
        v.chars().take(n).collect()
    };
    let row = json!({"mid": mid, "text": take(&["text"], 500), "name": take(&["name", "author"], 80), "at": take(&["at", "created_at"], usize::MAX),
        "pinned_by": username, "pinned_at": iso(now())});
    let (c, m) = (channel.to_string(), mid.clone());
    st.update(NAME, move |doc| {
        norm(doc);
        let mut rows: Vec<Value> = clean_pin_rows(&arr(doc["pins"].get(&c))).into_iter().filter(|r| s(r, "mid") != m).collect();
        rows.insert(0, row);
        rows.truncate(50);
        doc["pins"][&c] = Value::Array(rows.clone());
        rows
    }).await
}

pub async fn unpin_message(st: &Store, channel: &str, mid: &str) -> Result<Vec<Value>, String> {
    let (c, want) = (channel.to_string(), valid_mid(Some(&json!(mid))));
    st.update(NAME, move |doc| {
        norm(doc);
        let rows: Vec<Value> = clean_pin_rows(&arr(doc["pins"].get(&c))).into_iter().filter(|r| s(r, "mid") != want).collect();
        doc["pins"][&c] = Value::Array(rows.clone());
        rows
    }).await
}

fn parse_entry(raw: Option<&Value>) -> (String, String) {
    match raw {
        Some(o) if o.is_object() => {
            let mode = if o.get("mode").map(crate::auth::truthy).unwrap_or(false) { s(o, "mode").trim().to_lowercase() } else { "all".into() };
            (mode, s(o, "until").trim().to_string())
        }
        other => {
            let t = match other { Some(v) if crate::auth::truthy(v) => py_str(v), _ => "all".into() };
            let mode = t.trim().to_lowercase();
            if let Some((b, u)) = mode.split_once('|') {
                (if b.trim().is_empty() { "all".into() } else { b.trim().into() }, u.trim().into())
            } else if mode.is_empty() { ("all".into(), String::new()) } else { (mode, String::new()) }
        }
    }
}

fn effective(mode: &str, until: &str) -> Value {
    let (mut mode, mut until, mut muted) = (mode.to_string(), until.to_string(), mode == "mute");
    if muted && !until.is_empty() {
        let parsed = chrono::DateTime::parse_from_rfc3339(&until.replace('Z', "+00:00")).map(|d| d.with_timezone(&chrono::Utc)).ok()
            .or_else(|| chrono::NaiveDateTime::parse_from_str(&until, "%Y-%m-%dT%H:%M:%S").ok().map(|n| n.and_utc()));
        match parsed {
            Some(end) if end <= now() => { muted = false; mode = "all".into(); until.clear(); }
            Some(_) => {}
            None => until.clear(),
        }
    }
    json!({"mode": if muted { "mute".to_string() } else if BASE_MODES.contains(&mode.as_str()) { mode } else { "all".into() },
           "muted": muted, "mute_until": if muted { until } else { String::new() }})
}

pub async fn get_notify(st: &Store, username: &str, channel: &str) -> Result<Value, String> {
    let d = load(st).await?;
    let raw = d["notify"].get(username).and_then(|b| b.get(channel)).cloned();
    let (mode, until) = parse_entry(raw.as_ref());
    let info = effective(&mode, &until);
    if mode == "mute" && info["muted"] == json!(false) && raw.is_some() {
        let (u, c) = (username.to_string(), channel.to_string());
        st.update(NAME, move |doc| {
            norm(doc);
            if !doc["notify"].get(&u).map(Value::is_object).unwrap_or(false) { doc["notify"][&u] = json!({}); }
            doc["notify"][&u][&c] = json!("all");
        }).await?;
    }
    Ok(info)
}

pub async fn set_notify(st: &Store, username: &str, channel: &str, mode: &str) -> Result<Value, String> {
    let raw = if mode.is_empty() { "all".to_string() } else { mode.trim().to_lowercase() };
    let (stored, until) = match raw.as_str() {
        "mute" | "mute_forever" => ("mute".to_string(), String::new()),
        "mute_1h" => ("mute".into(), iso(now() + chrono::Duration::hours(1))),
        "mute_8h" => ("mute".into(), iso(now() + chrono::Duration::hours(8))),
        m if BASE_MODES.contains(&m) => (m.to_string(), String::new()),
        _ => ("all".to_string(), String::new()),
    };
    let (u, c, sm, un) = (username.to_string(), channel.to_string(), stored.clone(), until.clone());
    st.update(NAME, move |doc| {
        norm(doc);
        if !doc["notify"].get(&u).map(Value::is_object).unwrap_or(false) { doc["notify"][&u] = json!({}); }
        doc["notify"][&u][&c] = if sm == "mute" && !un.is_empty() { json!({"mode": "mute", "until": un}) } else { json!(sm) };
    }).await?;
    Ok(effective(&stored, &until))
}

pub async fn get_order(st: &Store, cid: &str) -> Result<Vec<Value>, String> {
    Ok(arr(load(st).await?["order"].get(cid)))
}

fn channel_rows(order: &[Value]) -> Vec<Value> {
    let mut seen = std::collections::HashSet::new();
    let mut out = vec![];
    for it in order {
        if !it.is_object() { continue; }
        let name = if it.get("name").map(crate::auth::truthy).unwrap_or(false) { s(it, "name").trim().to_string() } else { s(it, "key").trim().to_string() };
        if name.is_empty() || name.starts_with("__cat__:") || !seen.insert(name.clone()) { continue; }
        out.push(json!({"name": name.rsplit(':').next().unwrap_or(&name), "category_id": s(it, "category_id")}));
    }
    out
}

pub async fn get_pinned_channels(st: &Store, cid: &str) -> Result<Vec<Value>, String> {
    Ok(channel_rows(&arr(load(st).await?["pinned_channels"].get(cid))))
}

pub async fn set_pinned_channels(st: &Store, cid: &str, order: &[Value]) -> Result<Vec<Value>, String> {
    let clean = channel_rows(order);
    let (c, cl) = (cid.to_string(), clean.clone());
    st.update(NAME, move |doc| { norm(doc); doc["pinned_channels"][&c] = Value::Array(cl); }).await?;
    Ok(clean)
}

