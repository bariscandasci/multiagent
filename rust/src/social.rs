//! `tools/social.py`: arkadaşlık, engelleme ve birebir mesajlar (SQLite / PostgreSQL).
use crate::{
    config::Config,
    db::{Db, Kind::{I, S}},
    hub::Presence,
    routes::account::privacy,
    users::{find_user, fold, s, AuthError},
};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

pub const MAX_TEXT: usize = 2000;
const PAGE: i64 = 50;

type R<T> = Result<T, AuthError>;

fn bad<T>(code: u16, msg: &str) -> R<T> { Err(AuthError(code, msg.into())) }
fn dberr(e: String) -> AuthError { AuthError(500, e) }
fn now() -> String { chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S+00:00").to_string() }
pub fn key(u: &str) -> String { fold(u.trim()) }
fn pair(a: &str, b: &str) -> (String, String) {
    let (x, y) = (key(a), key(b));
    if x <= y { (x, y) } else { (y, x) }
}

/// Dizin: kurucu (kimlik doğrulama açıksa) + devre dışı olmayan çalışanlar (`auth.list_directory`).
pub fn directory(cfg: &Config, store: &Value) -> HashMap<String, Value> {
    let mut out = HashMap::new();
    if let Some((name, _)) = cfg.admin_credentials() {
        let p = crate::auth::founder_profile(store);
        out.insert(key(name), json!({"username": name, "name": p["name"], "title": p["title"], "avatar": p["avatar"]}));
    }
    for u in store["users"].as_array().into_iter().flatten() {
        if !u.is_object() || u.get("disabled").map(crate::auth::truthy).unwrap_or(false) { continue; }
        let name = s(u, "username");
        if name.is_empty() { continue; }
        out.insert(key(name), json!({
            "username": name,
            "name": if s(u, "name").is_empty() { name } else { s(u, "name") },
            "title": s(u, "title"),
            "avatar": crate::auth::clean_avatar(s(u, "avatar")),
        }));
    }
    out
}

/// Gizlilik tercihi (`api.account.allows`).
pub fn allows(cfg: &Config, store: &Value, username: &str, permission: &str) -> bool {
    let record = match cfg.admin_credentials() {
        Some((n, _)) if fold(username) == fold(n) => store["founder"].clone(),
        _ => find_user(store, username).cloned().unwrap_or(json!({})),
    };
    privacy(&record).get(permission).and_then(Value::as_bool).unwrap_or(true)
}

fn person(people: &HashMap<String, Value>, username: &str, online: &HashSet<String>, statuses: Option<&HashMap<String, String>>) -> Value {
    let p = people.get(&key(username)).cloned().unwrap_or(json!({}));
    let on = online.contains(&key(username));
    let status = statuses.and_then(|m| m.get(&key(username))).filter(|v| !v.is_empty()).cloned()
        .unwrap_or_else(|| if on { "online".into() } else { "offline".into() });
    let pick = |k: &str| if s(&p, k).is_empty() && k != "avatar" && k != "title" { username.to_string() } else { s(&p, k).to_string() };
    json!({"username": pick("username"), "name": pick("name"), "title": s(&p, "title"), "avatar": s(&p, "avatar"), "online": on, "status": status})
}

pub struct Row { pub a: String, pub b: String, pub requester: String, pub status: String }

fn rows(v: Vec<Vec<Value>>) -> Vec<Row> {
    v.into_iter().map(|r| Row { a: r[0].as_str().unwrap().into(), b: r[1].as_str().unwrap().into(), requester: r[2].as_str().unwrap().into(), status: r[3].as_str().unwrap().into() }).collect()
}

pub async fn rows_for(db: &Db, me: &str) -> R<Vec<Row>> {
    db.fetch("SELECT user_a, user_b, requester, status FROM friendships WHERE user_a = $1 OR user_b = $1", vec![key(me).into()], &[S, S, S, S]).await.map(rows).map_err(dberr)
}

pub async fn row(db: &Db, one: &str, two: &str) -> R<Option<Row>> {
    let (a, b) = pair(one, two);
    Ok(db.fetch("SELECT user_a, user_b, requester, status FROM friendships WHERE user_a = $1 AND user_b = $2", vec![a.into(), b.into()], &[S, S, S, S]).await.map(rows).map_err(dberr)?.into_iter().next())
}

pub async fn are_friends(db: &Db, one: &str, two: &str) -> R<bool> {
    Ok(row(db, one, two).await?.map(|r| r.status == "accepted").unwrap_or(false))
}

pub async fn blocked_by(db: &Db, user: &str) -> R<Vec<String>> {
    let r = db.fetch("SELECT blocked FROM user_blocks WHERE blocker = $1 ORDER BY created_at", vec![key(user).into()], &[S]).await.map_err(dberr)?;
    Ok(r.into_iter().map(|x| x[0].as_str().unwrap().to_string()).collect())
}

/// "blocked": ben engelledim, "blocked_by": o beni engelledi, "": yok.
pub async fn block_state(db: &Db, user: &str, target: &str) -> R<&'static str> {
    let (me, other) = (key(user), key(target));
    let r = db.fetch("SELECT blocker FROM user_blocks WHERE (blocker = $1 AND blocked = $2) OR (blocker = $2 AND blocked = $1)", vec![me.clone().into(), other.clone().into()], &[S]).await.map_err(dberr)?;
    let blockers: HashSet<String> = r.into_iter().map(|x| x[0].as_str().unwrap().to_string()).collect();
    Ok(if blockers.contains(&me) { "blocked" } else if blockers.contains(&other) { "blocked_by" } else { "" })
}

async fn is_blocked(db: &Db, a: &str, b: &str) -> R<bool> { Ok(!block_state(db, a, b).await?.is_empty()) }

/// Profil kartı: self / friend / incoming / outgoing / blocked / blocked_by / none.
pub async fn relation(db: &Db, user: &str, target: &str) -> R<String> {
    let (me, other) = (key(user), key(target));
    if me.is_empty() || me == other { return Ok("self".into()); }
    let state = block_state(db, &me, &other).await?;
    if !state.is_empty() { return Ok(state.into()); }
    Ok(match row(db, &me, &other).await? {
        None => "none".into(),
        Some(r) if r.status == "accepted" => "friend".into(),
        Some(r) => if key(&r.requester) == me { "outgoing".into() } else { "incoming".into() },
    })
}

/// Kullanıcı adı değişince arkadaşlıklar, engeller ve özel mesajlar yeni ada taşınır (`tools.social.rename_user`).
pub async fn rename_user(db: &Db, old: &str, new: &str) -> R<()> {
    let (was, now) = (key(old), key(new));
    if was.is_empty() || now.is_empty() || was == now { return Ok(()); }
    for r in rows_for(db, &was).await? {
        let other = if r.a == was { r.b.clone() } else { r.a.clone() };
        let (a, b) = pair(&now, &other);
        let requester = if r.requester == was { now.clone() } else { r.requester.clone() };
        if row(db, &a, &b).await?.is_some() {
            db.exec("DELETE FROM friendships WHERE user_a = $1 AND user_b = $2", vec![r.a.into(), r.b.into()]).await.map_err(dberr)?;
        } else {
            db.exec("UPDATE friendships SET user_a = $1, user_b = $2, requester = $3 WHERE user_a = $4 AND user_b = $5", vec![a.into(), b.into(), requester.into(), r.a.into(), r.b.into()]).await.map_err(dberr)?;
        }
    }
    db.exec("UPDATE direct_messages SET sender = $1 WHERE sender = $2", vec![now.clone().into(), was.clone().into()]).await.map_err(dberr)?;
    db.exec("UPDATE direct_messages SET recipient = $1 WHERE recipient = $2", vec![now.clone().into(), was.clone().into()]).await.map_err(dberr)?;
    let pairs = db.fetch("SELECT DISTINCT pair FROM direct_messages WHERE sender = $1 OR recipient = $1", vec![now.clone().into()], &[S]).await.map_err(dberr)?;
    for p in pairs {
        let pr = p[0].as_str().unwrap_or("").to_string();
        let (a, b) = pr.split_once('|').unwrap_or((&pr, ""));
        if a != was && b != was { continue; }
        let other = if a == was { b } else { a };
        let (x, y) = pair(&now, other);
        db.exec("UPDATE direct_messages SET pair = $1 WHERE pair = $2", vec![format!("{x}|{y}").into(), pr.clone().into()]).await.map_err(dberr)?;
    }
    let ignore = if db.is_pg() { "" } else { " OR IGNORE" };
    for (col, sql) in [("blocker", "blocker"), ("blocked", "blocked")] {
        let _ = col;
        let _ = db.exec(&format!("UPDATE{ignore} user_blocks SET {sql} = $1 WHERE {sql} = $2"), vec![now.clone().into(), was.clone().into()]).await;
    }
    Ok(())
}

// ---- genel bakış ----

async fn last_messages(db: &Db, me: &str) -> R<HashMap<String, Value>> {
    let r = db.fetch(
        &format!("SELECT pair, id, sender, recipient, text, {} FROM direct_messages WHERE id IN (SELECT MAX(id) FROM direct_messages WHERE sender = $1 OR recipient = $1 GROUP BY pair)", db.ts("at")),
        vec![me.into()], &[S, I, S, S, S, S]).await.map_err(dberr)?;
    Ok(r.into_iter().map(|x| {
        let (sender, recipient) = (x[2].as_str().unwrap(), x[3].as_str().unwrap());
        let other = if sender == me { recipient } else { sender };
        (other.to_string(), json!({"id": x[1], "sender": sender, "text": x[4].as_str().unwrap().chars().take(140).collect::<String>(), "at": x[5]}))
    }).collect())
}

pub async fn overview(db: &Db, cfg: &Config, store: &Value, user: &str, pres: &Presence) -> R<Value> {
    let me = key(user);
    let online: HashSet<String> = pres.online.iter().map(|n| key(n)).collect();
    let statuses: HashMap<String, String> = pres.statuses.iter().map(|(k, v)| (key(k), v.clone())).collect();
    let people = directory(cfg, store);
    let (mut friends, mut incoming, mut outgoing) = (vec![], vec![], vec![]);
    for r in rows_for(db, &me).await? {
        let other = if r.a == me { r.b.clone() } else { r.a.clone() };
        if !people.contains_key(&other) { continue; }
        let view = person(&people, &other, &online, Some(&statuses));
        if r.status == "accepted" { friends.push(view) } else if key(&r.requester) == me { outgoing.push(view) } else { incoming.push(view) }
    }
    let last = last_messages(db, &me).await?;
    for v in friends.iter_mut() {
        v["last"] = last.get(&key(s(v, "username"))).cloned().unwrap_or(Value::Null);
    }
    friends.sort_by_key(|v| (-v["last"]["id"].as_i64().unwrap_or(0), !v["online"].as_bool().unwrap_or(false), fold(s(v, "name"))));
    let mut blocked = vec![];
    for n in blocked_by(db, &me).await? {
        if people.contains_key(&n) { blocked.push(person(&people, &n, &online, None)); }
    }
    Ok(json!({"friends": friends, "incoming": incoming, "outgoing": outgoing, "blocked": blocked}))
}

// ---- arkadaşlık ----

pub async fn request(db: &Db, cfg: &Config, store: &Value, user: &str, target: &str) -> R<&'static str> {
    let (me, other) = (key(user), key(target));
    if other.is_empty() { return bad(422, "Kullanıcı adı yazın."); }
    if other == me { return bad(422, "Kendinizi arkadaş olarak ekleyemezsiniz."); }
    if !directory(cfg, store).contains_key(&other) { return bad(404, "Bu kullanıcı adıyla bir hesap yok."); }
    if is_blocked(db, &me, &other).await? { return bad(403, "Bu kişiyle aranızda engelleme var."); }
    if let Some(r) = row(db, &me, &other).await? {
        if r.status == "accepted" { return bad(409, "Zaten arkadaşsınız."); }
        if key(&r.requester) == me { return bad(409, "İstek zaten gönderildi."); }
        accept(db, &me, &other).await?;
        return Ok("accepted");
    }
    if !allows(cfg, store, &other, "friend_requests") { return bad(403, "Bu kişi arkadaşlık isteklerini kapattı."); }
    let (a, b) = pair(&me, &other);
    db.exec(&format!("INSERT INTO friendships (user_a, user_b, requester, status, created_at) VALUES ($1, $2, $3, 'pending', {}) ON CONFLICT DO NOTHING", db.tsin(4)),
        vec![a.into(), b.into(), me.into(), now().into()]).await.map_err(dberr)?;
    Ok("pending")
}

pub async fn accept(db: &Db, user: &str, target: &str) -> R<()> {
    let me = key(user);
    match row(db, &me, target).await? {
        Some(r) if r.status == "pending" && key(&r.requester) != me => {}
        _ => return bad(404, "Bekleyen istek bulunamadı."),
    }
    let (a, b) = pair(&me, target);
    db.exec(&format!("UPDATE friendships SET status = 'accepted', accepted_at = {} WHERE user_a = $2 AND user_b = $3", db.tsin(1)),
        vec![now().into(), a.into(), b.into()]).await.map_err(dberr)?;
    Ok(())
}

pub async fn remove(db: &Db, user: &str, target: &str) -> R<()> {
    if row(db, user, target).await?.is_none() { return bad(404, "Kayıt bulunamadı."); }
    let (a, b) = pair(user, target);
    db.exec("DELETE FROM friendships WHERE user_a = $1 AND user_b = $2", vec![a.into(), b.into()]).await.map_err(dberr)?;
    Ok(())
}

pub async fn block(db: &Db, cfg: &Config, store: &Value, user: &str, target: &str) -> R<()> {
    let (me, other) = (key(user), key(target));
    if other.is_empty() || other == me { return bad(422, "Kendinizi engelleyemezsiniz."); }
    if !directory(cfg, store).contains_key(&other) { return bad(404, "Bu kullanıcı adıyla bir hesap yok."); }
    db.exec(&format!("INSERT INTO user_blocks (blocker, blocked, created_at) VALUES ($1, $2, {}) ON CONFLICT DO NOTHING", db.tsin(3)),
        vec![me.clone().into(), other.clone().into(), now().into()]).await.map_err(dberr)?;
    let (a, b) = pair(&me, &other);
    db.exec("DELETE FROM friendships WHERE user_a = $1 AND user_b = $2", vec![a.into(), b.into()]).await.map_err(dberr)?;
    Ok(())
}

pub async fn unblock(db: &Db, user: &str, target: &str) -> R<()> {
    if block_state(db, user, target).await? != "blocked" { return bad(404, "Bu kişi engellenmemiş."); }
    db.exec("DELETE FROM user_blocks WHERE blocker = $1 AND blocked = $2", vec![key(user).into(), key(target).into()]).await.map_err(dberr)?;
    Ok(())
}

// ---- mesajlar ----

async fn require_friend(db: &Db, user: &str, target: &str) -> R<String> {
    if !are_friends(db, user, target).await? { return bad(403, "Yalnız arkadaşlarınızla özel mesajlaşabilirsiniz."); }
    let (a, b) = pair(user, target);
    Ok(format!("{a}|{b}"))
}

fn dm(db: &Db) -> String {
    format!("id, sender, recipient, text, mid, {}, {}, edited_at, reply_to", db.ts("at"), db.jsonout("reactions"))
}

fn to_item(r: &[Value]) -> Value {
    let mut m = Map::new();
    for (i, k) in ["id", "sender", "recipient", "text", "mid", "at"].iter().enumerate() { m.insert((*k).into(), r[i].clone()); }
    let reactions: Value = serde_json::from_str(r[6].as_str().unwrap_or("{}")).ok().filter(Value::is_object).unwrap_or(json!({}));
    if reactions.as_object().map(|o| !o.is_empty()).unwrap_or(false) { m.insert("reactions".into(), reactions); }
    if !r[7].as_str().unwrap_or("").is_empty() { m.insert("edited_at".into(), r[7].clone()); }
    if !r[8].as_str().unwrap_or("").is_empty() { m.insert("reply_to".into(), r[8].clone()); }
    Value::Object(m)
}

const KINDS: [crate::db::Kind; 9] = [I, S, S, S, S, S, S, S, S];

pub async fn messages(db: &Db, user: &str, target: &str, before: i64) -> R<Vec<Value>> {
    let p = require_friend(db, user, target).await?;
    let r = db.fetch(&format!("SELECT {} FROM direct_messages WHERE pair = $1 AND (CAST($2 AS BIGINT) = 0 OR id < CAST($2 AS BIGINT)) ORDER BY id DESC LIMIT CAST($3 AS BIGINT)", dm(db)),
        vec![p.into(), before.into(), PAGE.into()], &KINDS).await.map_err(dberr)?;
    let mut v: Vec<Value> = r.iter().map(|x| to_item(x)).collect();
    v.reverse();
    Ok(v)
}

async fn dm_row(db: &Db, pair: &str, mid: &str) -> R<Option<Value>> {
    let r = db.fetch(&format!("SELECT {} FROM direct_messages WHERE pair = $1 AND mid = $2", dm(db)), vec![pair.into(), mid.into()], &KINDS).await.map_err(dberr)?;
    Ok(r.first().map(|x| to_item(x)))
}

async fn own_row(db: &Db, user: &str, target: &str, mid: &str, verb: &str) -> R<(String, Value)> {
    let p = require_friend(db, user, target).await?;
    let Some(row) = dm_row(db, &p, mid).await? else { return bad(404, "Mesaj bulunamadı.") };
    if key(s(&row, "sender")) != key(user) { return bad(403, &format!("Yalnız kendi mesajını {verb}.")); }
    Ok((p, row))
}

fn limit_text(body: &str) -> R<()> {
    if body.chars().count() > MAX_TEXT { return bad(422, &format!("Mesaj en fazla {MAX_TEXT} karakter olabilir.")); }
    Ok(())
}

pub async fn edit(db: &Db, user: &str, target: &str, mid: &str, text: &str) -> R<Value> {
    let (p, mut row) = own_row(db, user, target, mid, "düzenleyebilirsin").await?;
    let body = text.trim().to_string();
    if body.is_empty() { return bad(422, "Mesaj boş olamaz."); }
    limit_text(&body)?;
    let stamp = now();
    db.exec("UPDATE direct_messages SET text = $1, edited_at = $2 WHERE pair = $3 AND mid = $4", vec![body.clone().into(), stamp.clone().into(), p.into(), mid.into()]).await.map_err(dberr)?;
    row["text"] = json!(body);
    row["edited_at"] = json!(stamp);
    Ok(row)
}

pub async fn delete(db: &Db, user: &str, target: &str, mid: &str) -> R<Value> {
    let (p, row) = own_row(db, user, target, mid, "silebilirsin").await?;
    db.exec("DELETE FROM direct_messages WHERE pair = $1 AND mid = $2", vec![p.into(), mid.into()]).await.map_err(dberr)?;
    Ok(row)
}

pub async fn react(db: &Db, user: &str, target: &str, mid: &str, emoji: &str) -> R<Value> {
    let p = require_friend(db, user, target).await?;
    let Some(mut row) = dm_row(db, &p, mid).await? else { return bad(404, "Mesaj bulunamadı.") };
    let mark: String = emoji.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(16).collect();
    if mark.is_empty() || mark.chars().any(|c| c.is_alphanumeric()) { return bad(422, "Geçersiz tepki."); }
    let me = key(user);
    let mut reactions: Map<String, Value> = row.get("reactions").and_then(Value::as_object).cloned().unwrap_or_default();
    let mut people: Vec<Value> = reactions.get(&mark).and_then(Value::as_array).cloned().unwrap_or_default();
    if let Some(i) = people.iter().position(|x| x.as_str() == Some(&me)) { people.remove(i); } else { people.push(json!(me)); }
    if people.is_empty() { reactions.shift_remove(&mark); } else { reactions.insert(mark, Value::Array(people)); }
    let json_text = serde_json::to_string(&Value::Object(reactions.clone())).unwrap();
    db.exec(&format!("UPDATE direct_messages SET reactions = {} WHERE pair = $2 AND mid = $3", db.jsonin(1)), vec![json_text.into(), p.into(), mid.into()]).await.map_err(dberr)?;
    row["reactions"] = Value::Object(reactions);
    Ok(row)
}

pub async fn send(db: &Db, cfg: &Config, store: &Value, user: &str, target: &str, text: &str, nonce: &str, reply_to: &str) -> R<Value> {
    let p = require_friend(db, user, target).await?;
    if is_blocked(db, user, target).await? { return bad(403, "Bu kişiyle aranızda engelleme var."); }
    if !allows(cfg, store, target, "direct_messages") { return bad(403, "Bu kişi doğrudan mesajları kapattı."); }
    let body = if text.contains('\n') { text.trim().to_string() } else { text.split_whitespace().collect::<Vec<_>>().join(" ") };
    if body.is_empty() { return bad(422, "Mesaj boş olamaz."); }
    limit_text(&body)?;
    let reply: String = reply_to.chars().take(32).collect();
    let mut mid = [0u8; 8];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut mid);
    let mid = hex::encode(mid);
    let at = now();
    let mut item = json!({"sender": key(user), "recipient": key(target), "text": body, "mid": mid, "at": at});
    if !reply.is_empty() { item["reply_to"] = json!(reply); }
    let r = db.fetch(&format!("INSERT INTO direct_messages (pair, sender, recipient, text, mid, at, reply_to) VALUES ($1, $2, $3, $4, $5, {}, $7) RETURNING id", db.tsin(6)),
        vec![p.into(), key(user).into(), key(target).into(), body.into(), mid.into(), at.into(), reply.into()], &[I]).await.map_err(dberr)?;
    item["id"] = r[0][0].clone();
    if !nonce.is_empty() { item["nonce"] = json!(nonce.chars().take(32).collect::<String>()); }
    Ok(item)
}
