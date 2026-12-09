//! Üniversite kataloğu okuma/oy/indirme (Python `tools/universities.py`).
//! Python okuma sırasında KBU tohumlaması/taraması başlatabilir; Rust yalnız tohumlama gerekmediğinde yanıtlar,
//! aksi halde `None` döner ve çağıran isteği Python'a aktarır.
use crate::{db::{Arg, Db, Kind::{I, S}}, users::{fold, AuthError as UErr}};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

pub const KBU_SLUG: &str = "karabuk-universitesi";
const MATERIAL_TYPES: [&str; 3] = ["not", "cikmis", "slayt"];
type R<T> = Result<T, UErr>;

fn e(x: String) -> UErr { UErr(500, x) }
fn now() -> String { chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S+00:00").to_string() }
fn a(s: &str) -> Arg { Arg::S(s.to_string()) }
fn n(v: &Value) -> i64 { v.as_i64().unwrap_or(0) }

/// Python `datetime` JSON'a `...T..Z` verir; SQLite metni olduğu gibi.
fn created(db: &Db) -> String {
    if db.is_pg() { "to_char(created_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')".into() } else { "created_at".into() }
}

fn uni(r: &[Value]) -> Value { json!({"id": r[0], "name": r[1], "slug": r[2], "city": r[3], "logo_url": r[4], "domain": r[5]}) }
const UNI: &str = "id, name, slug, city, logo_url, domain";
const UNI_K: [crate::db::Kind; 6] = [S, S, S, S, S, S];

async fn count(db: &Db, sql: &str, args: Vec<Arg>) -> R<i64> {
    Ok(n(&db.fetch(sql, args, &[I]).await.map_err(e)?[0][0]))
}

async fn counts(db: &Db, id: &str) -> R<Value> {
    let d = count(db, "select count(*) from university_departments where university_id = $1", vec![a(id)]).await?;
    let p = count(db, "select count(*) from university_professors p join university_departments d on d.id = p.department_id where d.university_id = $1", vec![a(id)]).await?;
    let m = count(db, "select count(*) from academic_materials m join university_professors p on p.id = m.professor_id join university_departments d on d.id = p.department_id where d.university_id = $1", vec![a(id)]).await?;
    Ok(json!({"departments": d, "professors": p, "materials": m}))
}

/// KBU satırı var mı (Python `ensure_seed` eklemek zorunda değil)?
pub async fn kbu_id(db: &Db) -> R<Option<String>> {
    let r = db.fetch("select id from universities where slug = $1", vec![a(KBU_SLUG)], &[S]).await.map_err(e)?;
    Ok(r.first().map(|r| r[0].as_str().unwrap_or("").to_string()))
}

/// Python `ensure_kbu_catalog` hiçbir şey başlatmayacak mı?
pub async fn catalog_ready(db: &Db) -> R<bool> {
    let Some(id) = kbu_id(db).await? else { return Ok(false) };
    let c = counts(db, &id).await?;
    let profs = n(&c["professors"]);
    if !(50..1500).contains(&profs) { return Ok(false); }
    let contacts = count(db, "select count(*) from university_professors p join university_departments d on d.id = p.department_id where d.university_id = $1 and (coalesce(p.email,'') <> '' or coalesce(p.phone,'') <> '')", vec![a(&id)]).await?;
    let courses = count(db, "select count(*) from university_courses c join university_professors p on p.id = c.professor_id join university_departments d on d.id = p.department_id where d.university_id = $1", vec![a(&id)]).await?;
    Ok(contacts >= 50 && courses >= 100)
}

pub fn is_kbu_alias(slug: &str) -> bool { matches!(slug, KBU_SLUG | "karabuk" | "kbü" | "kbu") }

pub async fn list(db: &Db) -> R<Value> {
    let rows = db.fetch(&format!("select {UNI} from universities order by name"), vec![], &UNI_K).await.map_err(e)?;
    let mut out = vec![];
    for r in rows {
        let mut u = uni(&r);
        u["counts"] = counts(db, r[0].as_str().unwrap_or("")).await?;
        out.push(u);
    }
    Ok(json!({"universities": out}))
}

pub async fn get(db: &Db, slug: &str) -> R<Value> {
    let slug = slug.trim();
    let r = db.fetch(&format!("select {UNI} from universities where slug = $1"), vec![a(slug)], &UNI_K).await.map_err(e)?;
    let Some(r) = r.first() else { return Err(UErr(404, "Üniversite bulunamadı.".into())) };
    let id = r[0].as_str().unwrap_or("");
    let deps = db.fetch("select id, university_id, faculty_name, department_name, source_url from university_departments where university_id = $1 order by faculty_name, department_name", vec![a(id)], &[S, S, S, S, S]).await.map_err(e)?;
    let mut fac: Vec<(String, Vec<Value>)> = vec![];
    for d in deps {
        let name = d[2].as_str().filter(|s| !s.is_empty()).unwrap_or("Diğer").to_string();
        let item = json!({"id": d[0], "university_id": d[1], "faculty_name": d[2], "department_name": d[3], "source_url": d[4]});
        match fac.iter_mut().find(|(n, _)| *n == name) { Some((_, v)) => v.push(item), None => fac.push((name, vec![item])) }
    }
    Ok(json!({"university": uni(r), "counts": counts(db, id).await?,
        "faculties": fac.into_iter().map(|(name, departments)| json!({"name": name, "departments": departments})).collect::<Vec<_>>()}))
}

pub async fn professors(db: &Db, slug: &str, dept: &str, q: &str, limit: i64, offset: i64) -> R<Value> {
    let slug = if matches!(slug, "karabuk" | "kbü" | "kbu") { KBU_SLUG } else { slug };
    let r = db.fetch("select id from universities where slug = $1", vec![a(slug)], &[S]).await.map_err(e)?;
    let Some(uid) = r.first().map(|r| r[0].as_str().unwrap_or("").to_string()) else { return Err(UErr(404, "Üniversite bulunamadı.".into())) };
    let ur = db.fetch(&format!("select {UNI} from universities where id = $1"), vec![a(&uid)], &UNI_K).await.map_err(e)?;
    let lim = if limit == 0 { 60 } else { limit }.clamp(1, 200);
    let off = offset.max(0);
    let needle = fold(q.trim());
    let dept = dept.trim();
    let mut wh = vec!["d.university_id = $1".to_string()];
    let mut args = vec![a(&uid)];
    if !dept.is_empty() { args.push(a(dept)); wh.push(format!("p.department_id = ${}", args.len())); }
    if !needle.is_empty() {
        let like = format!("%{needle}%");
        let base = args.len();
        for _ in 0..4 { args.push(Arg::S(like.clone())); }
        wh.push(format!("(lower(p.full_name) like ${} or lower(p.title) like ${} or lower(d.department_name) like ${} or lower(d.faculty_name) like ${})", base + 1, base + 2, base + 3, base + 4));
    }
    let wsql = wh.join(" and ");
    let total = count(db, &format!("select count(*) from university_professors p join university_departments d on d.id = p.department_id where {wsql}"),
        args.iter().map(|x| match x { Arg::S(s) => Arg::S(s.clone()), Arg::I(i) => Arg::I(*i) }).collect()).await?;
    let k = args.len();
    args.push(Arg::I(lim)); args.push(Arg::I(off));
    let rows = db.fetch(&format!("select p.id, p.department_id, p.title, p.full_name, p.photo_url, p.email, p.phone, p.profile_url, d.faculty_name, d.department_name from university_professors p join university_departments d on d.id = p.department_id where {wsql} order by p.full_name limit ${} offset ${}", k + 1, k + 2),
        args, &[S, S, S, S, S, S, S, S, S, S]).await.map_err(e)?;
    let mut mats: HashMap<String, Map<String, Value>> = HashMap::new();
    if !rows.is_empty() {
        let ids: Vec<Arg> = rows.iter().map(|r| a(r[0].as_str().unwrap_or(""))).collect();
        let ph = (1..=ids.len()).map(|i| format!("${i}")).collect::<Vec<_>>().join(",");
        for m in db.fetch(&format!("select professor_id, material_type, count(*) from academic_materials where professor_id in ({ph}) group by professor_id, material_type"), ids, &[S, S, I]).await.map_err(e)? {
            let b = mats.entry(m[0].as_str().unwrap_or("").to_string()).or_default();
            let key = m[1].as_str().unwrap_or("").to_string();
            if MATERIAL_TYPES.contains(&key.as_str()) { b.insert(key, m[2].clone()); }
            let t = b.get("total").map(n).unwrap_or(0) + n(&m[2]);
            b.insert("total".into(), json!(t));
        }
    }
    let out: Vec<Value> = rows.iter().map(|r| {
        let b = mats.get(r[0].as_str().unwrap_or(""));
        let g = |k: &str| b.and_then(|b| b.get(k)).cloned().unwrap_or(json!(0));
        json!({"id": r[0], "department_id": r[1], "title": r[2], "full_name": r[3], "photo_url": r[4], "email": r[5], "phone": r[6], "profile_url": r[7],
            "faculty_name": r[8], "department_name": r[9], "material_counts": {"not": g("not"), "cikmis": g("cikmis"), "slayt": g("slayt"), "total": g("total")}})
    }).collect();
    Ok(json!({"professors": out, "total": total, "limit": lim, "offset": off, "university": uni(&ur[0])}))
}

const MAT_K: [crate::db::Kind; 12] = [S, S, S, S, S, S, S, S, S, I, I, S];
fn mat_cols(db: &Db) -> String { format!("id, professor_id, course_name, material_type, exam_term, academic_year, title, file_url, uploader_id, upvotes, downloads, {}", created(db)) }
fn mat(r: &[Value]) -> Value {
    json!({"id": r[0], "professor_id": r[1], "course_name": r[2], "material_type": r[3], "exam_term": r[4], "academic_year": r[5],
        "title": r[6], "file_url": r[7], "uploader_id": r[8], "upvotes": r[9], "downloads": r[10], "created_at": r[11]})
}

pub async fn materials(db: &Db, pid: &str, kind: &str) -> R<Value> {
    let pid = pid.trim();
    let nf = || UErr(404, "Hoca bulunamadı.".into());
    if pid.is_empty() { return Err(nf()); }
    let p = db.fetch("select id, department_id, title, full_name, photo_url, email, phone, profile_url from university_professors where id = $1", vec![a(pid)], &[S; 8]).await.map_err(e)?;
    let Some(p) = p.first() else { return Err(nf()) };
    let kind = kind.trim();
    let cols = mat_cols(db);
    let rows = if MATERIAL_TYPES.contains(&kind) {
        db.fetch(&format!("select {cols} from academic_materials where professor_id = $1 and material_type = $2 order by created_at desc"), vec![a(pid), a(kind)], &MAT_K).await
    } else {
        db.fetch(&format!("select {cols} from academic_materials where professor_id = $1 order by created_at desc"), vec![a(pid)], &MAT_K).await
    }.map_err(e)?;
    let courses = db.fetch("select id, course_name, years from university_courses where professor_id = $1 order by course_name", vec![a(pid)], &[S, S, S]).await.map_err(e)?;
    let blank = |id: Value, name: &Value, years: Value| json!({"id": id, "course_name": name, "years": years,
        "materials": {"not": [], "cikmis": [], "slayt": []}, "counts": {"not": 0, "cikmis": 0, "slayt": 0, "total": 0}});
    let mut by: Vec<(String, Value)> = vec![];
    for c in &courses {
        let name = c[1].as_str().unwrap_or("").to_string();
        let v = blank(c[0].clone(), &c[1], c[2].clone());
        match by.iter_mut().find(|(k, _)| *k == name) { Some(slot) => slot.1 = v, None => by.push((name, v)) }
    }
    let mut list = vec![];
    for r in &rows {
        let item = mat(r);
        list.push(item.clone());
        let cname = { let t = r[2].as_str().unwrap_or("").trim(); if t.is_empty() { "Genel".to_string() } else { t.to_string() } };
        if !by.iter().any(|(k, _)| *k == cname) { by.push((cname.clone(), blank(json!(""), &json!(cname), json!("")))); }
        let slot = &mut by.iter_mut().find(|(k, _)| *k == cname).unwrap().1;
        let mut t = r[3].as_str().unwrap_or("not").to_string();
        if t.is_empty() { t = "not".into(); }
        if !MATERIAL_TYPES.contains(&t.as_str()) { t = "not".into(); }
        slot["materials"][&t].as_array_mut().unwrap().push(item);
        slot["counts"][&t] = json!(n(&slot["counts"][&t]) + 1);
        slot["counts"]["total"] = json!(n(&slot["counts"]["total"]) + 1);
    }
    Ok(json!({"professor": {"id": p[0], "department_id": p[1], "title": p[2], "full_name": p[3], "photo_url": p[4], "email": p[5], "phone": p[6], "profile_url": p[7]},
        "materials": list, "courses": by.into_iter().map(|(_, v)| v).collect::<Vec<_>>()}))
}

async fn one(db: &Db, id: &str) -> R<Option<Value>> {
    let r = db.fetch(&format!("select {} from academic_materials where id = $1", mat_cols(db)), vec![a(id)], &MAT_K).await.map_err(e)?;
    Ok(r.first().map(|r| mat(r)))
}

pub async fn upvote(db: &Db, id: &str, username: &str) -> R<Value> {
    let (id, user) = (id.trim(), fold(username.trim()));
    if id.is_empty() || user.is_empty() { return Err(UErr(400, "Geçersiz istek.".into())); }
    let Some(m) = one(db, id).await? else { return Err(UErr(404, "Materyal bulunamadı.".into())) };
    let seen = db.fetch("select 1 from academic_material_votes where material_id = $1 and username = $2", vec![a(id), a(&user)], &[I]).await.map_err(e)?;
    if !seen.is_empty() { return Ok(json!({"material": m, "voted": true})); }
    db.exec(&format!("insert into academic_material_votes (material_id, username, created_at) values ($1, $2, {})", db.tsin(3)), vec![a(id), a(&user), Arg::S(now())]).await.map_err(e)?;
    db.exec("update academic_materials set upvotes = upvotes + 1 where id = $1", vec![a(id)]).await.map_err(e)?;
    Ok(json!({"material": one(db, id).await?.unwrap_or(m), "voted": true}))
}

pub async fn download(db: &Db, id: &str) -> R<Value> {
    let id = id.trim();
    db.exec("update academic_materials set downloads = downloads + 1 where id = $1", vec![a(id)]).await.map_err(e)?;
    match one(db, id).await? { Some(m) => Ok(json!({"material": m})), None => Err(UErr(404, "Materyal bulunamadı.".into())) }
}
