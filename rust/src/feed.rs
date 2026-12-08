//! Sosyal akış (`tools/feed.py`): gönderiler, beğeniler, yorumlar, takipler, notlar. Ofis veritabanı (SQLite/Postgres).
use crate::{config::Config, db::{Arg, Db, Kind::{I, S}}, users::{fold, s, AuthError as FErr}};
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use std::collections::HashSet;

pub const TOPICS: [&str; 18] = ["Futbol", "Basketbol", "Voleybol", "CS2", "LoL", "Oyun", "Müzik", "Dizi & Film", "Araba", "Teknoloji", "Mizah", "Hayvanlar", "Valorant", "Yazılım", "3D Ofis", "Tasarım", "Spor", "Bilim"];
pub const MAX_TEXT: usize = 4000;
pub const MAX_COMMENT: usize = 1000;
const PAGE: usize = 30;
type R<T> = Result<T, FErr>;

fn db_err(e: String) -> FErr { FErr(500, e) }
fn now() -> String { chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S+00:00").to_string() }
fn key(u: &str) -> String { fold(u.trim()) }
fn norm(t: &str) -> String { t.split_whitespace().collect::<Vec<_>>().join(" ") }

/// Python'da Postgres satırı `str(datetime)` döner (`YYYY-MM-DD HH:MM:SS+00:00`); SQLite metni olduğu gibi.
fn ts_out(db: &Db, col: &str) -> String {
    if db.is_pg() { format!("to_char({col} at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS') || '+00:00'") } else { col.to_string() }
}

/// Yorumlarda Python `datetime`'ı doğrudan JSON'a verir (FastAPI: `...T..Z`).
fn ts_json(db: &Db, col: &str) -> String {
    if db.is_pg() { format!("to_char({col} at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')") } else { col.to_string() }
}

/// Sıralı dizin (kurucu + devre dışı olmayan çalışanlar) — `auth.list_directory`.
pub fn people(cfg: &Config, store: &Value) -> Vec<Value> {
    let mut out = vec![];
    if let Some((name, _)) = cfg.admin_credentials() {
        let p = crate::auth::founder_profile(store);
        out.push(json!({"username": name, "name": p["name"], "title": p["title"], "role": "founder", "avatar": p["avatar"]}));
    }
    for u in store["users"].as_array().into_iter().flatten() {
        if !u.is_object() || u.get("disabled").map(crate::auth::truthy).unwrap_or(false) { continue; }
        let name = s(u, "username");
        out.push(json!({"username": name, "name": if s(u, "name").is_empty() { name } else { s(u, "name") }, "title": s(u, "title"), "role": "employee", "avatar": crate::auth::clean_avatar(s(u, "avatar"))}));
    }
    out
}

fn find<'a>(people: &'a [Value], username: &str) -> Option<&'a Value> {
    let k = key(username);
    people.iter().rev().find(|p| key(s(p, "username")) == k)
}

fn person(people: &[Value], username: &str, online: &HashSet<String>) -> Value {
    let p = find(people, username);
    let g = |k: &str| p.map(|p| s(p, k)).unwrap_or("");
    json!({"username": if g("username").is_empty() { username } else { g("username") }, "name": if g("name").is_empty() { username } else { g("name") },
        "title": g("title"), "avatar": g("avatar"), "online": online.contains(&key(username))})
}

fn seed_rows() -> Vec<Value> {
    let stamp = now();
    let samples = [
        ("seed-tech-1", "Yeni nesil AI ofis botları ile 3D masaüstü deneyimi hızlanıyor. #Teknoloji", "Teknoloji"),
        ("seed-futbol-1", "Derbi gecesi tribün coşkusu: son dakika golüyle stadyum inledi. #Futbol", "Futbol"),
        ("seed-basket-1", "Son saniye üçlüğüyle maç uzatmaya gitti — basketbol gecesi efsane.", "Basketbol"),
        ("seed-voley-1", "Smaç, blok, liberonun kurtarışı… Voleybol seti nefeste bitti.", "Voleybol"),
        ("seed-cs2-1", "Mirage A execute sonrası clutch. CS2 ranked bugün ateşli.", "CS2"),
        ("seed-lol-1", "Baron steal + elder ile teamfight çevrildi. LoL ranked hikayesi.", "LoL"),
        ("seed-game-1", "101 Okey masasında botlarla oturup oynuyoruz — taşlar artık 3D ıstakada. Kim meydan okur?", "Oyun"),
        ("seed-music-1", "Ofiste lo-fi radyo açıkken kod yazmak başka bir şey. Bugünün çalma listesi: odak + kahve.", "Müzik"),
        ("seed-film-1", "Bu haftanın dizi & film önerisi: kısa ama yoğun bir bilimkurgu dizisi.", "Dizi & Film"),
        ("seed-car-1", "Pist günü notları: lastik sıcaklığı ve çizgi disiplini her şeyi değiştiriyor. #Araba", "Araba"),
        ("seed-fun-1", "Bugünün mizahı: 'sadece küçük bir refactor' diyerek 47 dosya değiştirmek.", "Mizah"),
        ("seed-pets-1", "Ofis masasında uyuyan kedi, stand-up toplantısının gerçek patronu. #Hayvanlar", "Hayvanlar"),
    ];
    samples.iter().map(|(id, text, topic)| {
        let h = u32::from_be_bytes(Sha1::digest(id.as_bytes())[..4].try_into().unwrap()) as i64;
        json!({"id": id, "author": "bcd", "text": text, "topic": topic, "media_url": "", "media_kind": "", "link_url": "", "invite_code": "", "community_id": "bcd",
            "likes": 3 + h % 40, "comments": h % 5, "views": 20 + h % 200, "created_at": stamp, "seed": 1})
    }).collect()
}

const COLS: &str = "id, author, text, topic, media_url, media_kind, link_url, invite_code, community_id, likes, comments, views, created_at, seed";

async fn insert_post(db: &Db, row: &Value, ignore: bool) -> R<()> {
    let ph = format!("$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,{},$14", db.tsin(13));
    let tail = if ignore { " ON CONFLICT (id) DO NOTHING" } else { "" };
    let args: Vec<Arg> = ["id", "author", "text", "topic", "media_url", "media_kind", "link_url", "invite_code", "community_id"].iter().map(|k| Arg::S(s(row, k).to_string()))
        .chain(["likes", "comments", "views"].iter().map(|k| Arg::I(row[*k].as_i64().unwrap_or(0))))
        .chain([Arg::S(s(row, "created_at").to_string()), Arg::I(row["seed"].as_i64().unwrap_or(0))]).collect();
    db.exec(&format!("INSERT INTO social_posts ({COLS}) VALUES ({ph}){tail}"), args).await.map(|_| ()).map_err(db_err)
}

pub async fn ensure_seed(db: &Db) -> R<()> {
    let n = db.fetch("SELECT COUNT(*) FROM social_posts", vec![], &[I]).await.map_err(db_err)?;
    if n[0][0].as_i64().unwrap_or(0) > 0 { return Ok(()); }
    for row in seed_rows() { insert_post(db, &row, true).await?; }
    Ok(())
}

async fn liked_set(db: &Db, me: &str, ids: &[String]) -> R<HashSet<String>> {
    if me.is_empty() || ids.is_empty() { return Ok(HashSet::new()); }
    let ph: Vec<String> = (0..ids.len()).map(|i| format!("${}", i + 2)).collect();
    let mut args: Vec<Arg> = vec![me.into()];
    args.extend(ids.iter().map(|i| Arg::S(i.clone())));
    let r = db.fetch(&format!("SELECT post_id FROM social_post_likes WHERE username = $1 AND post_id IN ({})", ph.join(",")), args, &[S]).await.map_err(db_err)?;
    Ok(r.into_iter().map(|x| x[0].as_str().unwrap_or("").to_string()).collect())
}

async fn following_set(db: &Db, me: &str) -> R<HashSet<String>> {
    if me.is_empty() { return Ok(HashSet::new()); }
    let r = db.fetch("SELECT following FROM user_follows WHERE follower = $1", vec![me.into()], &[S]).await.map_err(db_err)?;
    Ok(r.into_iter().map(|x| x[0].as_str().unwrap_or("").to_string()).collect())
}

fn row_view(row: &Value, people: &[Value], liked: &HashSet<String>, following: &HashSet<String>, online: &HashSet<String>) -> Value {
    let author = s(row, "author");
    let pid = s(row, "id");
    let n = |k: &str| row[k].as_i64().unwrap_or(0);
    json!({"id": pid, "author": person(people, author, online), "text": s(row, "text"), "topic": s(row, "topic"), "media_url": s(row, "media_url"), "media_kind": s(row, "media_kind"),
        "link_url": s(row, "link_url"), "invite_code": s(row, "invite_code"), "community_id": s(row, "community_id"), "likes": n("likes"), "comments": n("comments"), "views": n("views"),
        "created_at": s(row, "created_at"), "liked": liked.contains(pid), "following_author": following.contains(&key(author))})
}

fn to_row(r: &[Value]) -> Value {
    json!({"id": r[0], "author": r[1], "text": r[2], "topic": r[3], "media_url": r[4], "media_kind": r[5], "link_url": r[6], "invite_code": r[7], "community_id": r[8],
        "likes": r[9], "comments": r[10], "views": r[11], "created_at": r[12], "seed": r[13]})
}

pub async fn list_posts(db: &Db, cfg: &Config, store: &Value, username: &str, tab: &str, sort: &str, topic: &str, before: &str, online: &HashSet<String>) -> R<Value> {
    ensure_seed(db).await?;
    let me = key(username);
    let tab = if ["all", "mine", "following", "discover"].contains(&tab) { tab } else { "all" };
    let popular = sort == "popular";
    let topic = topic.trim();
    let topic = if !topic.is_empty() && TOPICS.contains(&topic) { topic } else { "" };
    let online: HashSet<String> = online.iter().map(|n| key(n)).collect();
    let ppl = people(cfg, store);
    let following = following_set(db, &me).await?;
    let mut wh = vec!["1=1".to_string()];
    let mut args: Vec<Arg> = vec![];
    if !topic.is_empty() { args.push(topic.into()); wh.push(format!("topic = ${}", args.len())); }
    if tab == "mine" && !me.is_empty() { args.push(me.clone().into()); wh.push(format!("author = ${}", args.len())); }
    else if tab == "following" && !me.is_empty() && following.is_empty() {
        return Ok(json!({"posts": [], "topics": TOPICS, "has_more": false}));
    }
    if !before.is_empty() { args.push(before.into()); wh.push(format!("created_at < {}", db.tsin(args.len()))); }
    args.push(Arg::I(PAGE as i64 + 1));
    let order = if popular { "likes DESC, created_at DESC" } else { "created_at DESC" };
    let cols = COLS.replace("created_at", &ts_out(db, "created_at"));
    let sql = format!("SELECT {cols} FROM social_posts WHERE {} ORDER BY {order} LIMIT ${}", wh.join(" AND "), args.len());
    let mut rows: Vec<Value> = db.fetch(&sql, args, &[S, S, S, S, S, S, S, S, S, I, I, I, S, I]).await.map_err(db_err)?.iter().map(|r| to_row(r)).collect();
    if tab == "following" && !me.is_empty() { rows.retain(|r| following.contains(&key(s(r, "author")))); }
    let has_more = rows.len() > PAGE;
    rows.truncate(PAGE);
    let ids: Vec<String> = rows.iter().map(|r| s(r, "id").to_string()).collect();
    let liked = liked_set(db, &me, &ids).await?;
    let posts: Vec<Value> = rows.iter().map(|r| row_view(r, &ppl, &liked, &following, &online)).collect();
    Ok(json!({"posts": posts, "topics": TOPICS, "has_more": has_more}))
}

pub struct NewPost { pub text: String, pub topic: String, pub media_url: String, pub media_kind: String, pub link_url: String, pub invite_code: String, pub community_id: String }

pub async fn create_post(db: &Db, cfg: &Config, store: &Value, username: &str, p: NewPost) -> R<Value> {
    let me = key(username);
    if me.is_empty() { return Err(FErr(401, "Giriş yapın.".into())); }
    let body = norm(&p.text);
    if body.is_empty() && p.media_url.is_empty() && p.invite_code.is_empty() { return Err(FErr(422, "Gönderi metni veya medya gerekli.".into())); }
    if body.chars().count() > MAX_TEXT { return Err(FErr(422, "Gönderi çok uzun.".into())); }
    let topic = p.topic.trim().to_string();
    if !topic.is_empty() && !TOPICS.contains(&topic.as_str()) { return Err(FErr(422, "Geçersiz konu.".into())); }
    let mut media_url: String = p.media_url.trim().chars().take(200).collect();
    let mut media_kind: String = p.media_kind.trim().chars().take(20).collect();
    if media_url.starts_with("att-") {
        if media_kind.is_empty() { media_kind = "image".into(); }
        media_url = format!("/api/attachments/{media_url}");
    }
    let link_url: String = p.link_url.trim().chars().take(400).collect();
    let invite_code: String = p.invite_code.trim().chars().take(40).collect();
    let community_id: String = p.community_id.trim().chars().take(24).collect();
    let row = json!({"id": format!("p-{}", hex::encode(rand::random::<[u8; 8]>())), "author": me, "text": body, "topic": topic, "media_url": media_url, "media_kind": media_kind,
        "link_url": link_url, "invite_code": invite_code, "community_id": community_id, "likes": 0, "comments": 0, "views": 0, "created_at": now(), "seed": 0});
    insert_post(db, &row, false).await?;
    let following = following_set(db, &me).await?;
    Ok(row_view(&row, &people(cfg, store), &HashSet::new(), &following, &HashSet::new()))
}

pub async fn toggle_like(db: &Db, username: &str, post_id: &str) -> R<Value> {
    let (me, pid) = (key(username), post_id.trim().to_string());
    if me.is_empty() || pid.is_empty() { return Err(FErr(401, "Giriş yapın.".into())); }
    let exists = db.fetch("SELECT 1 FROM social_posts WHERE id = $1", vec![pid.clone().into()], &[I]).await.map_err(db_err)?;
    if exists.is_empty() { return Err(FErr(404, "Gönderi bulunamadı.".into())); }
    let liked = db.fetch("SELECT 1 FROM social_post_likes WHERE post_id = $1 AND username = $2", vec![pid.clone().into(), me.clone().into()], &[I]).await.map_err(db_err)?;
    let on = if !liked.is_empty() {
        db.exec("DELETE FROM social_post_likes WHERE post_id = $1 AND username = $2", vec![pid.clone().into(), me.into()]).await.map_err(db_err)?;
        db.exec("UPDATE social_posts SET likes = CASE WHEN likes > 0 THEN likes - 1 ELSE 0 END WHERE id = $1", vec![pid.clone().into()]).await.map_err(db_err)?;
        false
    } else {
        db.exec(&format!("INSERT INTO social_post_likes (post_id, username, created_at) VALUES ($1,$2,{}) ON CONFLICT DO NOTHING", db.tsin(3)), vec![pid.clone().into(), me.into(), now().into()]).await.map_err(db_err)?;
        db.exec("UPDATE social_posts SET likes = likes + 1 WHERE id = $1", vec![pid.clone().into()]).await.map_err(db_err)?;
        true
    };
    let likes = db.fetch("SELECT likes FROM social_posts WHERE id = $1", vec![pid.into()], &[I]).await.map_err(db_err)?;
    Ok(json!({"liked": on, "likes": likes[0][0]}))
}

pub async fn list_comments(db: &Db, cfg: &Config, store: &Value, post_id: &str, online: &HashSet<String>) -> R<Value> {
    let online: HashSet<String> = online.iter().map(|n| key(n)).collect();
    let ppl = people(cfg, store);
    let sql = format!("SELECT id, post_id, author, text, {} FROM social_post_comments WHERE post_id = $1 ORDER BY created_at ASC LIMIT 100", ts_json(db, "created_at"));
    let rows = db.fetch(&sql, vec![post_id.trim().into()], &[S, S, S, S, S]).await.map_err(db_err)?;
    Ok(json!({"comments": rows.iter().map(|c| json!({"id": c[0], "author": person(&ppl, c[2].as_str().unwrap_or(""), &online), "text": c[3], "created_at": c[4]})).collect::<Vec<_>>()}))
}

pub async fn add_comment(db: &Db, cfg: &Config, store: &Value, username: &str, post_id: &str, text: &str) -> R<Value> {
    let (me, pid, body) = (key(username), post_id.trim().to_string(), norm(text));
    if me.is_empty() { return Err(FErr(401, "Giriş yapın.".into())); }
    if body.is_empty() || body.chars().count() > MAX_COMMENT { return Err(FErr(422, "Yorum geçersiz.".into())); }
    let exists = db.fetch("SELECT 1 FROM social_posts WHERE id = $1", vec![pid.clone().into()], &[I]).await.map_err(db_err)?;
    if exists.is_empty() { return Err(FErr(404, "Gönderi bulunamadı.".into())); }
    let cid = format!("c-{}", hex::encode(rand::random::<[u8; 6]>()));
    let stamp = now();
    db.exec(&format!("INSERT INTO social_post_comments (id, post_id, author, text, created_at) VALUES ($1,$2,$3,$4,{})", db.tsin(5)), vec![cid.clone().into(), pid.clone().into(), me.clone().into(), body.clone().into(), stamp.clone().into()]).await.map_err(db_err)?;
    db.exec("UPDATE social_posts SET comments = comments + 1 WHERE id = $1", vec![pid.into()]).await.map_err(db_err)?;
    Ok(json!({"id": cid, "author": person(&people(cfg, store), &me, &HashSet::new()), "text": body, "created_at": stamp}))
}

pub async fn bump_views(db: &Db, post_id: &str) -> R<Value> {
    let pid = post_id.trim().to_string();
    db.exec("UPDATE social_posts SET views = views + 1 WHERE id = $1", vec![pid.clone().into()]).await.map_err(db_err)?;
    let r = db.fetch("SELECT views FROM social_posts WHERE id = $1", vec![pid.into()], &[I]).await.map_err(db_err)?;
    Ok(json!({"views": r.first().map(|x| x[0].clone()).unwrap_or(json!(0))}))
}

pub async fn follow(db: &Db, cfg: &Config, store: &Value, username: &str, target: &str) -> R<Value> {
    let (me, other) = (key(username), key(target));
    if me.is_empty() || other.is_empty() || me == other { return Err(FErr(422, "Geçersiz takip.".into())); }
    let ppl = people(cfg, store);
    let found = find(&ppl, &other);
    if found.is_none() && other != "bcd" { return Err(FErr(404, "Kullanıcı bulunamadı.".into())); }
    db.exec(&format!("INSERT INTO user_follows (follower, following, created_at) VALUES ($1,$2,{}) ON CONFLICT DO NOTHING", db.tsin(3)), vec![me.into(), other.into(), now().into()]).await.map_err(db_err)?;
    let name = found.map(|p| s(p, "username")).filter(|n| !n.is_empty()).unwrap_or(target);
    Ok(json!({"following": true, "username": name}))
}

pub async fn unfollow(db: &Db, username: &str, target: &str) -> R<Value> {
    db.exec("DELETE FROM user_follows WHERE follower = $1 AND following = $2", vec![key(username).into(), key(target).into()]).await.map_err(db_err)?;
    Ok(json!({"following": false}))
}

pub async fn suggestions(db: &Db, cfg: &Config, store: &Value, docs: &[Value], username: &str, online: &HashSet<String>) -> R<Value> {
    ensure_seed(db).await?;
    let me = key(username);
    let online: HashSet<String> = online.iter().map(|n| key(n)).collect();
    let ppl = people(cfg, store);
    let following = following_set(db, &me).await?;
    let mut seen = HashSet::new();
    let mut users = vec![];
    for p in ppl.iter().take(24) {
        let k = key(s(p, "username"));
        if k == me || !seen.insert(k.clone()) { continue; }
        let mut u = person(&ppl, s(p, "username"), &online);
        u["following"] = json!(following.contains(&k));
        u["bio"] = json!("İçerik üreticisi");
        u["title"] = json!(if s(p, "title").is_empty() { "İçerik üreticisi" } else { s(p, "title") });
        users.push(u);
        if users.len() >= 6 { break; }
    }
    let account = find(&ppl, &me).cloned();
    let cards = crate::communities::discover(cfg, store, docs, account.as_ref(), &online);
    let mut servers: Vec<Value> = cards["communities"].as_array().into_iter().flatten().take(8).map(|c| json!({
        "id": c["id"], "name": c["name"], "icon": s(c, "icon"), "verified": crate::auth::truthy(&c["verified"]), "members": c["members"].as_i64().unwrap_or(0), "online": c["online"].as_i64().unwrap_or(0),
        "joined": crate::auth::truthy(&c["joined"]), "description": s(c, "description"), "category": s(c, "category")})).collect();
    let demos = [
        json!({"id": "demo-valorant", "name": "Valorant Türkiye", "icon": "", "verified": true, "members": 45160, "online": 1089, "joined": false, "description": "Ranked, VCT ve takım bulma", "category": "Gaming", "example": true}),
        json!({"id": "demo-fb", "name": "Fenerbahçe SK", "icon": "", "verified": true, "members": 89200, "online": 4200, "joined": false, "description": "Maç günü, tribün ve haberler", "category": "Sports", "example": true}),
        json!({"id": "demo-tech", "name": "Teknoloji Merkezi", "icon": "", "verified": true, "members": 1280, "online": 84, "joined": false, "description": "AI, bulut ve ürün sohbetleri", "category": "Technology", "example": true}),
    ];
    let have: HashSet<String> = servers.iter().map(|c| s(c, "id").to_string()).collect();
    for d in demos { if !have.contains(s(&d, "id")) && servers.len() < 6 { servers.push(d); } }
    servers.truncate(6);
    Ok(json!({"users": users, "servers": servers, "topics": &TOPICS[..12]}))
}

pub async fn get_notes(db: &Db, username: &str) -> R<Value> {
    let r = db.fetch(&format!("SELECT text, {} FROM social_notes WHERE username = $1", ts_out(db, "updated_at")), vec![key(username).into()], &[S, S]).await.map_err(db_err)?;
    Ok(match r.first() { Some(x) => json!({"text": x[0], "updated_at": x[1]}), None => json!({"text": "", "updated_at": ""}) })
}

pub async fn save_notes(db: &Db, username: &str, text: &str) -> R<Value> {
    let body: String = text.chars().take(8000).collect();
    let stamp = now();
    db.exec(&format!("INSERT INTO social_notes (username, text, updated_at) VALUES ($1,$2,{}) ON CONFLICT(username) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at", db.tsin(3)), vec![key(username).into(), body.clone().into(), stamp.clone().into()]).await.map_err(db_err)?;
    Ok(json!({"text": body, "updated_at": stamp}))
}
