"""Üniversite kataloğu: üniversite / bölüm / hoca / akademik materyal.

DATABASE_URL doluysa storage/schema.sql tabloları; değilse ofis SQLite (api.db.connect).
Karabük Üniversitesi ilk kurulumda seed + scraper ile doldurulur.
"""

from __future__ import annotations

import json
import re
import secrets
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

MATERIAL_TYPES = ("not", "cikmis", "slayt")
EXAM_TERMS = ("Vize", "Final", "Büt", "Genel")
KBU_SLUG = "karabuk-universitesi"

_SQLITE_SCHEMA = """
CREATE TABLE IF NOT EXISTS universities (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    city TEXT NOT NULL DEFAULT '',
    logo_url TEXT NOT NULL DEFAULT '',
    domain TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS university_departments (
    id TEXT PRIMARY KEY,
    university_id TEXT NOT NULL,
    faculty_name TEXT NOT NULL DEFAULT '',
    department_name TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS uni_dept_uni ON university_departments (university_id);
CREATE TABLE IF NOT EXISTS university_professors (
    id TEXT PRIMARY KEY,
    department_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    full_name TEXT NOT NULL DEFAULT '',
    photo_url TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    profile_url TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS uni_prof_dept ON university_professors (department_id);
CREATE TABLE IF NOT EXISTS university_courses (
    id TEXT PRIMARY KEY,
    professor_id TEXT NOT NULL,
    course_name TEXT NOT NULL DEFAULT '',
    years TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS uni_course_prof ON university_courses (professor_id, course_name);
CREATE TABLE IF NOT EXISTS academic_materials (
    id TEXT PRIMARY KEY,
    professor_id TEXT NOT NULL,
    course_name TEXT NOT NULL DEFAULT '',
    material_type TEXT NOT NULL DEFAULT 'not',
    exam_term TEXT NOT NULL DEFAULT 'Genel',
    academic_year TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    file_url TEXT NOT NULL DEFAULT '',
    uploader_id TEXT NOT NULL DEFAULT '',
    upvotes INTEGER NOT NULL DEFAULT 0,
    downloads INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS uni_mat_prof ON academic_materials (professor_id, created_at DESC);
CREATE TABLE IF NOT EXISTS academic_material_votes (
    material_id TEXT NOT NULL,
    username TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (material_id, username)
);
"""


class UniversityError(ValueError):
    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _id(prefix: str) -> str:
    return f"{prefix}-{secrets.token_hex(8)}"


_PG_CACHE: Any = Ellipsis  # Ellipsis = henüz denenmedi


def _sqlite():
    import sqlite3

    from config import ROOT

    path = ROOT / "data" / "bcd_ofis.db"
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=5)
    conn.row_factory = sqlite3.Row
    conn.executescript(_SQLITE_SCHEMA)
    # Eski DB'lerde phone kolonu yoksa ekle.
    cols = {str(r[1]) for r in conn.execute("PRAGMA table_info(university_professors)").fetchall()}
    if "phone" not in cols:
        conn.execute("ALTER TABLE university_professors ADD COLUMN phone TEXT NOT NULL DEFAULT ''")
        conn.commit()
    return conn


def _slugify(value: str) -> str:
    folds = str.maketrans(
        {
            "ı": "i", "İ": "i", "ş": "s", "Ş": "s", "ğ": "g", "Ğ": "g",
            "ü": "u", "Ü": "u", "ö": "o", "Ö": "o", "ç": "c", "Ç": "c",
        }
    )
    text = " ".join(str(value or "").split()).translate(folds).casefold()
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    return text[:64] or "item"


def _use_pg() -> Any:
    """Postgres havuzu; bağlantı kurulamazsa None (SQLite'a düş). Sonuç önbelleğe alınır."""
    global _PG_CACHE
    if _PG_CACHE is not Ellipsis:
        return _PG_CACHE
    from tools.json_store import database_url

    url = database_url()
    if not url:
        _PG_CACHE = None
        return None
    try:
        import psycopg

        # Kısa probe — bozuk DATABASE_URL istekleri 10 sn kilitlemesin.
        with psycopg.connect(url, connect_timeout=2) as probe:
            row = probe.execute(
                "select 1 from information_schema.tables "
                "where table_schema = 'public' and table_name = 'universities' limit 1"
            ).fetchone()
            if not row:
                raise RuntimeError("universities tablosu yok")
        from storage.postgres import get_pool

        _PG_CACHE = get_pool(url)
        return _PG_CACHE
    except Exception:
        _PG_CACHE = None
        return None


_SEEDED: Any = None  # tohum kontrolü başarıyla bitince veritabanı kimliği


def _seed_identity() -> tuple:
    """Postgres için havuz kimliği; SQLite için dosya yolu + inode."""
    pool = _use_pg()
    if pool is not None:
        return ("pg", id(pool))
    from config import ROOT

    path = ROOT / "data" / "bcd_ofis.db"
    try:
        inode = path.stat().st_ino
    except OSError:
        inode = 0
    return ("sqlite", str(path), inode)


def ensure_seed() -> None:
    """Karabük Üniversitesi kaydını yoksa ekler. Sonuç önbelleğe alınır: her istekte slug sorgusu çalışmaz."""
    global _SEEDED
    identity = _seed_identity()
    if _SEEDED == identity:
        return
    _seed_university()
    _SEEDED = _seed_identity()


def _seed_university() -> None:
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            row = conn.execute(
                "select id from universities where slug = %s", (KBU_SLUG,)
            ).fetchone()
            if row:
                return
            conn.execute(
                "insert into universities (id, name, slug, city, logo_url, domain) "
                "values (%s,%s,%s,%s,%s,%s) on conflict (slug) do nothing",
                (_id("uni"), "Karabük Üniversitesi", KBU_SLUG, "Karabük", "", "karabuk.edu.tr"),
            )
        return
    with _sqlite() as conn:
        row = conn.execute("SELECT id FROM universities WHERE slug = ?", (KBU_SLUG,)).fetchone()
        if row:
            return
        conn.execute(
            "INSERT OR IGNORE INTO universities (id, name, slug, city, logo_url, domain) VALUES (?,?,?,?,?,?)",
            (_id("uni"), "Karabük Üniversitesi", KBU_SLUG, "Karabük", "", "karabuk.edu.tr"),
        )


def _professor_names_sample(uni_id: str, limit: int = 40) -> list[str]:
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = conn.execute(
                "select p.full_name from university_professors p "
                "join university_departments d on d.id = p.department_id "
                "where d.university_id = %s order by p.full_name limit %s",
                (uni_id, limit),
            ).fetchall()
            return [str(r["full_name"] or "") for r in rows]
    with _sqlite() as conn:
        rows = conn.execute(
            "SELECT p.full_name FROM university_professors p "
            "JOIN university_departments d ON d.id = p.department_id "
            "WHERE d.university_id = ? ORDER BY p.full_name LIMIT ?",
            (uni_id, limit),
        ).fetchall()
        return [str(r["full_name"] or "") for r in rows]


def is_placeholder_catalog(uni_id: str | None = None) -> bool:
    """Eski 10 bölüm / 25 örnek hoca seti hâlâ duruyor mu?"""
    ensure_seed()
    uid = uni_id or university_id_for_slug(KBU_SLUG)
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            counts = _counts_for(conn, uid, True)
    else:
        with _sqlite() as conn:
            counts = _counts_for(conn, uid, False)
    profs = int(counts.get("professors") or 0)
    deps = int(counts.get("departments") or 0)
    if profs == 0:
        return False
    # Klasik fallback izi veya çok küçük sahte kadro.
    if deps <= 12 and profs <= 30:
        try:
            from scripts.scrape_kbu import PLACEHOLDER_NAMES
        except Exception:
            PLACEHOLDER_NAMES = set()
        names = _professor_names_sample(uid, 40)
        hits = sum(1 for n in names if n in PLACEHOLDER_NAMES)
        if hits >= 5 or (profs <= 25 and deps <= 10 and hits >= 1):
            return True
    return False


def clear_kbu_catalog() -> dict:
    """KBÜ bölüm/hoca kayıtlarını siler (materyalli hocalar korunur)."""
    ensure_seed()
    uni_id = university_id_for_slug(KBU_SLUG)
    removed_prof = 0
    removed_dep = 0
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            deps = conn.execute(
                "select id from university_departments where university_id = %s",
                (uni_id,),
            ).fetchall()
            dep_ids = [d["id"] for d in deps]
            for did in dep_ids:
                rows = conn.execute(
                    "select id from university_professors where department_id = %s",
                    (did,),
                ).fetchall()
                for row in rows:
                    mats = conn.execute(
                        "select 1 from academic_materials where professor_id = %s limit 1",
                        (row["id"],),
                    ).fetchone()
                    if mats:
                        continue
                    conn.execute("delete from university_professors where id = %s", (row["id"],))
                    removed_prof += 1
                left = conn.execute(
                    "select 1 from university_professors where department_id = %s limit 1",
                    (did,),
                ).fetchone()
                if not left:
                    conn.execute("delete from university_departments where id = %s", (did,))
                    removed_dep += 1
        return {"removed_professors": removed_prof, "removed_departments": removed_dep}
    with _sqlite() as conn:
        deps = conn.execute(
            "SELECT id FROM university_departments WHERE university_id = ?",
            (uni_id,),
        ).fetchall()
        for dep in deps:
            did = dep["id"]
            rows = conn.execute(
                "SELECT id FROM university_professors WHERE department_id = ?",
                (did,),
            ).fetchall()
            for row in rows:
                mats = conn.execute(
                    "SELECT 1 FROM academic_materials WHERE professor_id = ? LIMIT 1",
                    (row["id"],),
                ).fetchone()
                if mats:
                    continue
                conn.execute("DELETE FROM university_professors WHERE id = ?", (row["id"],))
                removed_prof += 1
            left = conn.execute(
                "SELECT 1 FROM university_professors WHERE department_id = ? LIMIT 1",
                (did,),
            ).fetchone()
            if not left:
                conn.execute("DELETE FROM university_departments WHERE id = ?", (did,))
                removed_dep += 1
        conn.commit()
    return {"removed_professors": removed_prof, "removed_departments": removed_dep}


_EXTRA_SEED_LOCK = threading.Lock()
_EXTRA_SEED_STARTED = False


def _contact_fill_count(uni_id: str) -> int:
    """Kaç hocanın e-posta veya telefonu dolu."""
    try:
        pool = _use_pg()
        if pool is not None:
            with pool.connection() as conn:
                row = conn.execute(
                    "select count(*) as c from university_professors p "
                    "join university_departments d on d.id = p.department_id "
                    "where d.university_id = %s and ("
                    "coalesce(p.email,'') <> '' or coalesce(p.phone,'') <> '')",
                    (uni_id,),
                ).fetchone()
                return int(row["c"] if row else 0)
        with _sqlite() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS c FROM university_professors p "
                "JOIN university_departments d ON d.id = p.department_id "
                "WHERE d.university_id = ? AND ("
                "COALESCE(p.email,'') <> '' OR COALESCE(p.phone,'') <> '')",
                (uni_id,),
            ).fetchone()
            return int(row["c"] if row else 0)
    except Exception:
        return 0


def _course_fill_count(uni_id: str) -> int:
    try:
        pool = _use_pg()
        if pool is not None:
            with pool.connection() as conn:
                row = conn.execute(
                    "select count(*) as c from university_courses c "
                    "join university_professors p on p.id = c.professor_id "
                    "join university_departments d on d.id = p.department_id "
                    "where d.university_id = %s",
                    (uni_id,),
                ).fetchone()
                return int(row["c"] if row else 0)
        with _sqlite() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS c FROM university_courses c "
                "JOIN university_professors p ON p.id = c.professor_id "
                "JOIN university_departments d ON d.id = p.department_id "
                "WHERE d.university_id = ?",
                (uni_id,),
            ).fetchone()
            return int(row["c"] if row else 0)
    except Exception:
        return 0


def professor_name_map(uni_id: str | None = None) -> dict[str, str]:
    """Hoca adı (casefold) -> id; materyal sayımı yok, hafif sorgu."""
    ensure_seed()
    uid = uni_id or university_id_for_slug(KBU_SLUG)
    out: dict[str, str] = {}
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = conn.execute(
                "select p.id, p.full_name from university_professors p "
                "join university_departments d on d.id = p.department_id "
                "where d.university_id = %s",
                (uid,),
            ).fetchall()
            for row in rows:
                key = " ".join(str(row["full_name"] or "").split()).casefold()
                if key and key not in out:
                    out[key] = str(row["id"])
            return out
    with _sqlite() as conn:
        rows = conn.execute(
            "SELECT p.id, p.full_name FROM university_professors p "
            "JOIN university_departments d ON d.id = p.department_id "
            "WHERE d.university_id = ?",
            (uid,),
        ).fetchall()
        for row in rows:
            key = " ".join(str(row["full_name"] or "").split()).casefold()
            if key and key not in out:
                out[key] = str(row["id"])
    return out


def _start_extra_seeds_once(*, want_courses: bool, want_contacts: bool) -> None:
    """Ders/iletişim seed'ini istek yolunu kilitlemeden arka planda uygular."""
    global _EXTRA_SEED_STARTED
    if not want_courses and not want_contacts:
        return
    with _EXTRA_SEED_LOCK:
        if _EXTRA_SEED_STARTED:
            return
        _EXTRA_SEED_STARTED = True

    def run() -> None:
        global _EXTRA_SEED_STARTED
        try:
            from scripts.scrape_kbu import apply_contacts_seed, apply_courses_seed

            if want_courses:
                apply_courses_seed()
            if want_contacts:
                apply_contacts_seed()
        except Exception:
            with _EXTRA_SEED_LOCK:
                _EXTRA_SEED_STARTED = False

    threading.Thread(target=run, name="kbu-extra-seeds", daemon=True).start()


MATERIALS_SEED = Path(__file__).resolve().parents[1] / "storage" / "kbu_materials_seed.json"
ARCHIVE_UPLOADER = "arsiv"
_MATERIALS_SEED_LOCK = threading.Lock()
_MATERIALS_SEED_STARTED = False


def _material_exists(professor_id: str, file_url: str) -> bool:
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            return bool(conn.execute(
                "select 1 from academic_materials where professor_id = %s and file_url = %s limit 1",
                (professor_id, file_url),
            ).fetchone())
    with _sqlite() as conn:
        return bool(conn.execute(
            "SELECT 1 FROM academic_materials WHERE professor_id = ? AND file_url = ? LIMIT 1",
            (professor_id, file_url),
        ).fetchone())


def apply_materials_seed() -> dict:
    """Depodaki ortak arşiv kayıtlarını (çıkmış sorular vb.) hoca adına göre eşleyip ekler.

    Tekrar çalıştırılabilir: aynı hoca + aynı dosya bağlantısı ikinci kez eklenmez. Ağ yok.
    """
    try:
        data = json.loads(MATERIALS_SEED.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"ok": False, "added": 0, "matched": 0}
    names = professor_name_map()
    added = matched = 0
    for row in data.get("materials") or []:
        key = " ".join(str(row.get("professor_name") or "").split()).casefold()
        pid = names.get(key)
        if not pid:
            continue
        matched += 1
        url = str(row.get("file_url") or "").strip()
        if not url or _material_exists(pid, url):
            continue
        if row.get("course_years") and row.get("course_name"):
            upsert_course(pid, str(row["course_name"]), years=str(row["course_years"]))
        create_material(
            pid,
            uploader_id=ARCHIVE_UPLOADER,
            course_name=str(row.get("course_name") or ""),
            material_type=str(row.get("material_type") or "cikmis"),
            exam_term=str(row.get("exam_term") or "Genel"),
            academic_year=str(row.get("academic_year") or ""),
            title=str(row.get("title") or ""),
            file_url=url,
        )
        added += 1
    return {"ok": True, "added": added, "matched": matched}


def _start_materials_seed_once() -> None:
    """Arşiv materyallerini istek yolunu kilitlemeden, süreç başına bir kez arka planda ekler."""
    global _MATERIALS_SEED_STARTED
    with _MATERIALS_SEED_LOCK:
        if _MATERIALS_SEED_STARTED:
            return
        _MATERIALS_SEED_STARTED = True

    def run() -> None:
        global _MATERIALS_SEED_STARTED
        try:
            apply_materials_seed()
        except Exception:
            with _MATERIALS_SEED_LOCK:
                _MATERIALS_SEED_STARTED = False

    threading.Thread(target=run, name="kbu-materials-seed", daemon=True).start()


def ensure_kbu_catalog() -> dict | None:
    """Boş/örnek/şişmiş kadroyu yerel seed ile doldurur. Canlı tarama YOK.

    Ağır ders/iletişim seed'leri istek içinde çalışmaz; arka plana alınır.
    """
    ensure_seed()
    uni_id = university_id_for_slug(KBU_SLUG)
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            profs = int(_counts_for(conn, uni_id, True).get("professors") or 0)
    else:
        with _sqlite() as conn:
            profs = int(_counts_for(conn, uni_id, False).get("professors") or 0)

    placeholder = is_placeholder_catalog(uni_id)
    inflated = profs >= 1500
    result = None
    if placeholder or profs < 50 or inflated:
        from scripts.scrape_kbu import scrape_and_apply

        if inflated or placeholder:
            try:
                clear_kbu_catalog()
            except Exception:
                pass
        # Yalnız kadro — ders/iletişim sayfayı kilitlemesin.
        result = scrape_and_apply(fallback_only=True, with_courses=False, with_contacts=False)
        if pool is not None:
            with pool.connection() as conn:
                profs = int(_counts_for(conn, uni_id, True).get("professors") or 0)
        else:
            with _sqlite() as conn:
                profs = int(_counts_for(conn, uni_id, False).get("professors") or 0)

    if profs >= 50:
        want_contacts = _contact_fill_count(uni_id) < 50
        want_courses = _course_fill_count(uni_id) < 100
        if want_contacts or want_courses:
            _start_extra_seeds_once(want_courses=want_courses, want_contacts=want_contacts)
        _start_materials_seed_once()
    return result


def _uni_by_slug(conn, slug: str, pg: bool) -> dict | None:
    if pg:
        row = conn.execute("select * from universities where slug = %s", (slug,)).fetchone()
        return dict(row) if row else None
    row = conn.execute("SELECT * FROM universities WHERE slug = ?", (slug,)).fetchone()
    return dict(row) if row else None


def _counts_for(conn, uni_id: str, pg: bool) -> dict:
    if pg:
        deps = conn.execute(
            "select count(*) as c from university_departments where university_id = %s", (uni_id,)
        ).fetchone()["c"]
        profs = conn.execute(
            "select count(*) as c from university_professors p "
            "join university_departments d on d.id = p.department_id where d.university_id = %s",
            (uni_id,),
        ).fetchone()["c"]
        mats = conn.execute(
            "select count(*) as c from academic_materials m "
            "join university_professors p on p.id = m.professor_id "
            "join university_departments d on d.id = p.department_id where d.university_id = %s",
            (uni_id,),
        ).fetchone()["c"]
    else:
        deps = conn.execute(
            "SELECT COUNT(*) FROM university_departments WHERE university_id = ?", (uni_id,)
        ).fetchone()[0]
        profs = conn.execute(
            "SELECT COUNT(*) FROM university_professors p "
            "JOIN university_departments d ON d.id = p.department_id WHERE d.university_id = ?",
            (uni_id,),
        ).fetchone()[0]
        mats = conn.execute(
            "SELECT COUNT(*) FROM academic_materials m "
            "JOIN university_professors p ON p.id = m.professor_id "
            "JOIN university_departments d ON d.id = p.department_id WHERE d.university_id = ?",
            (uni_id,),
        ).fetchone()[0]
    return {"departments": int(deps or 0), "professors": int(profs or 0), "materials": int(mats or 0)}


def list_universities() -> dict:
    ensure_seed()
    ensure_kbu_catalog()
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = [dict(r) for r in conn.execute("select * from universities order by name").fetchall()]
            out = []
            for row in rows:
                item = dict(row)
                item["counts"] = _counts_for(conn, item["id"], True)
                out.append(item)
            return {"universities": out}
    with _sqlite() as conn:
        rows = [dict(r) for r in conn.execute("SELECT * FROM universities ORDER BY name").fetchall()]
        out = []
        for row in rows:
            item = dict(row)
            item["counts"] = _counts_for(conn, item["id"], False)
            out.append(item)
        return {"universities": out}


def get_university(slug: str) -> dict:
    ensure_seed()
    slug = str(slug or "").strip()
    if slug in (KBU_SLUG, "karabuk", "kbü", "kbu"):
        ensure_kbu_catalog()
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            uni = _uni_by_slug(conn, slug, True)
            if not uni:
                raise UniversityError(404, "Üniversite bulunamadı.")
            deps = [dict(r) for r in conn.execute(
                "select * from university_departments where university_id = %s "
                "order by faculty_name, department_name",
                (uni["id"],),
            ).fetchall()]
            faculties: dict[str, list] = {}
            for dep in deps:
                faculties.setdefault(dep["faculty_name"] or "Diğer", []).append(dep)
            return {
                "university": uni,
                "counts": _counts_for(conn, uni["id"], True),
                "faculties": [
                    {"name": name, "departments": items} for name, items in faculties.items()
                ],
            }
    with _sqlite() as conn:
        uni = _uni_by_slug(conn, slug, False)
        if not uni:
            raise UniversityError(404, "Üniversite bulunamadı.")
        deps = [dict(r) for r in conn.execute(
            "SELECT * FROM university_departments WHERE university_id = ? "
            "ORDER BY faculty_name, department_name",
            (uni["id"],),
        ).fetchall()]
        faculties: dict[str, list] = {}
        for dep in deps:
            faculties.setdefault(dep["faculty_name"] or "Diğer", []).append(dep)
        return {
            "university": uni,
            "counts": _counts_for(conn, uni["id"], False),
            "faculties": [
                {"name": name, "departments": items} for name, items in faculties.items()
            ],
        }


def list_professors(
    slug: str,
    department_id: str = "",
    q: str = "",
    limit: int = 60,
    offset: int = 0,
) -> dict:
    ensure_seed()
    uni_id = university_id_for_slug(slug if slug not in ("karabuk", "kbü", "kbu") else KBU_SLUG)
    needle = str(q or "").strip().casefold()
    dept = str(department_id or "").strip()
    try:
        lim = max(1, min(200, int(limit or 60)))
    except (TypeError, ValueError):
        lim = 60
    try:
        off = max(0, int(offset or 0))
    except (TypeError, ValueError):
        off = 0

    def _attach_mats(conn, rows: list[dict], pg: bool) -> list[dict]:
        ids = [r["id"] for r in rows]
        mat_map: dict[str, dict[str, int]] = {pid: {"not": 0, "cikmis": 0, "slayt": 0, "total": 0} for pid in ids}
        if ids:
            if pg:
                mats = conn.execute(
                    "select professor_id, material_type, count(*) as c from academic_materials "
                    "where professor_id = any(%s) group by professor_id, material_type",
                    (ids,),
                ).fetchall()
            else:
                placeholders = ",".join("?" * len(ids))
                mats = conn.execute(
                    f"SELECT professor_id, material_type, COUNT(*) AS c FROM academic_materials "
                    f"WHERE professor_id IN ({placeholders}) GROUP BY professor_id, material_type",
                    ids,
                ).fetchall()
            for m in mats:
                pid = str(m["professor_id"] if pg or isinstance(m, dict) else m[0])
                key = str(m["material_type"] if pg or isinstance(m, dict) else m[1])
                val = int(m["c"] if pg or isinstance(m, dict) else m[2])
                bucket = mat_map.setdefault(pid, {"not": 0, "cikmis": 0, "slayt": 0, "total": 0})
                if key in bucket:
                    bucket[key] = val
                bucket["total"] += val
        out = []
        for row in rows:
            item = dict(row)
            item["material_counts"] = mat_map.get(item["id"], {"not": 0, "cikmis": 0, "slayt": 0, "total": 0})
            out.append(item)
        return out

    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            uni = conn.execute("select * from universities where id = %s", (uni_id,)).fetchone()
            if not uni:
                raise UniversityError(404, "Üniversite bulunamadı.")
            where = ["d.university_id = %s"]
            args: list[Any] = [uni_id]
            if dept:
                where.append("p.department_id = %s")
                args.append(dept)
            if needle:
                where.append(
                    "(lower(p.full_name) like %s or lower(p.title) like %s "
                    "or lower(d.department_name) like %s or lower(d.faculty_name) like %s)"
                )
                like = f"%{needle}%"
                args.extend([like, like, like, like])
            where_sql = " and ".join(where)
            total = int(conn.execute(
                f"select count(*) as c from university_professors p "
                f"join university_departments d on d.id = p.department_id where {where_sql}",
                tuple(args),
            ).fetchone()["c"] or 0)
            rows = [dict(r) for r in conn.execute(
                f"select p.*, d.faculty_name, d.department_name from university_professors p "
                f"join university_departments d on d.id = p.department_id "
                f"where {where_sql} order by p.full_name limit %s offset %s",
                tuple(args + [lim, off]),
            ).fetchall()]
            return {
                "professors": _attach_mats(conn, rows, True),
                "total": total,
                "limit": lim,
                "offset": off,
                "university": dict(uni),
            }
    with _sqlite() as conn:
        uni = conn.execute("SELECT * FROM universities WHERE id = ?", (uni_id,)).fetchone()
        if not uni:
            raise UniversityError(404, "Üniversite bulunamadı.")
        where = ["d.university_id = ?"]
        args = [uni_id]
        if dept:
            where.append("p.department_id = ?")
            args.append(dept)
        if needle:
            where.append(
                "(lower(p.full_name) LIKE ? OR lower(p.title) LIKE ? "
                "OR lower(d.department_name) LIKE ? OR lower(d.faculty_name) LIKE ?)"
            )
            like = f"%{needle}%"
            args.extend([like, like, like, like])
        where_sql = " AND ".join(where)
        total = int(conn.execute(
            f"SELECT COUNT(*) AS c FROM university_professors p "
            f"JOIN university_departments d ON d.id = p.department_id WHERE {where_sql}",
            args,
        ).fetchone()["c"] or 0)
        rows = [dict(r) for r in conn.execute(
            f"SELECT p.*, d.faculty_name, d.department_name FROM university_professors p "
            f"JOIN university_departments d ON d.id = p.department_id "
            f"WHERE {where_sql} ORDER BY p.full_name LIMIT ? OFFSET ?",
            args + [lim, off],
        ).fetchall()]
        return {
            "professors": _attach_mats(conn, rows, False),
            "total": total,
            "limit": lim,
            "offset": off,
            "university": dict(uni),
        }


def upsert_course(professor_id: str, course_name: str, years: str = "", source_url: str = "") -> str:
    pid = str(professor_id or "").strip()
    name = " ".join(str(course_name or "").split())[:200]
    if not pid or not name:
        raise UniversityError(400, "Ders adı gerekli.")
    years_s = " ".join(str(years or "").split())[:40]
    source = str(source_url or "").strip()[:400]
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            if not conn.execute("select id from university_professors where id = %s", (pid,)).fetchone():
                raise UniversityError(404, "Hoca bulunamadı.")
            row = conn.execute(
                "select id from university_courses where professor_id = %s and course_name = %s",
                (pid, name),
            ).fetchone()
            if row:
                cid = row["id"]
                conn.execute(
                    "update university_courses set years = coalesce(nullif(%s,''), years), "
                    "source_url = coalesce(nullif(%s,''), source_url) where id = %s",
                    (years_s, source, cid),
                )
                return cid
            cid = _id("crs")
            conn.execute(
                "insert into university_courses (id, professor_id, course_name, years, source_url) "
                "values (%s,%s,%s,%s,%s)",
                (cid, pid, name, years_s, source),
            )
            return cid
    with _sqlite() as conn:
        if not conn.execute("SELECT id FROM university_professors WHERE id = ?", (pid,)).fetchone():
            raise UniversityError(404, "Hoca bulunamadı.")
        row = conn.execute(
            "SELECT id FROM university_courses WHERE professor_id = ? AND course_name = ?",
            (pid, name),
        ).fetchone()
        if row:
            cid = row["id"]
            conn.execute(
                "UPDATE university_courses SET "
                "years = CASE WHEN ? != '' THEN ? ELSE years END, "
                "source_url = CASE WHEN ? != '' THEN ? ELSE source_url END WHERE id = ?",
                (years_s, years_s, source, source, cid),
            )
            return cid
        cid = _id("crs")
        conn.execute(
            "INSERT INTO university_courses (id, professor_id, course_name, years, source_url) "
            "VALUES (?,?,?,?,?)",
            (cid, pid, name, years_s, source),
        )
        return cid


def list_materials(professor_id: str, material_type: str = "") -> dict:
    pid = str(professor_id or "").strip()
    if not pid:
        raise UniversityError(404, "Hoca bulunamadı.")
    kind = str(material_type or "").strip()
    pool = _use_pg()

    def _pack(conn, prof, mats, courses, pg: bool) -> dict:
        by_course: dict[str, dict] = {}
        for course in courses:
            cname = course["course_name"]
            by_course[cname] = {
                "id": course["id"],
                "course_name": cname,
                "years": course.get("years") or "",
                "materials": {"not": [], "cikmis": [], "slayt": []},
                "counts": {"not": 0, "cikmis": 0, "slayt": 0, "total": 0},
            }
        for mat in mats:
            item = dict(mat)
            cname = str(item.get("course_name") or "").strip() or "Genel"
            if cname not in by_course:
                by_course[cname] = {
                    "id": "",
                    "course_name": cname,
                    "years": "",
                    "materials": {"not": [], "cikmis": [], "slayt": []},
                    "counts": {"not": 0, "cikmis": 0, "slayt": 0, "total": 0},
                }
            mtype = str(item.get("material_type") or "not")
            if mtype not in by_course[cname]["materials"]:
                mtype = "not"
            by_course[cname]["materials"][mtype].append(item)
            by_course[cname]["counts"][mtype] = by_course[cname]["counts"].get(mtype, 0) + 1
            by_course[cname]["counts"]["total"] += 1
        return {
            "professor": dict(prof),
            "materials": [dict(r) for r in mats],
            "courses": list(by_course.values()),
        }

    if pool is not None:
        with pool.connection() as conn:
            prof = conn.execute("select * from university_professors where id = %s", (pid,)).fetchone()
            if not prof:
                raise UniversityError(404, "Hoca bulunamadı.")
            if kind in MATERIAL_TYPES:
                rows = conn.execute(
                    "select * from academic_materials where professor_id = %s and material_type = %s "
                    "order by created_at desc",
                    (pid, kind),
                ).fetchall()
            else:
                rows = conn.execute(
                    "select * from academic_materials where professor_id = %s order by created_at desc",
                    (pid,),
                ).fetchall()
            courses = [dict(r) for r in conn.execute(
                "select * from university_courses where professor_id = %s order by course_name",
                (pid,),
            ).fetchall()]
            return _pack(conn, prof, rows, courses, True)
    with _sqlite() as conn:
        # SQLite şemasında courses tablosu yoksa oluştur.
        conn.executescript(_SQLITE_SCHEMA)
        prof = conn.execute("SELECT * FROM university_professors WHERE id = ?", (pid,)).fetchone()
        if not prof:
            raise UniversityError(404, "Hoca bulunamadı.")
        if kind in MATERIAL_TYPES:
            rows = conn.execute(
                "SELECT * FROM academic_materials WHERE professor_id = ? AND material_type = ? "
                "ORDER BY created_at DESC",
                (pid, kind),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM academic_materials WHERE professor_id = ? ORDER BY created_at DESC",
                (pid,),
            ).fetchall()
        courses = [dict(r) for r in conn.execute(
            "SELECT * FROM university_courses WHERE professor_id = ? ORDER BY course_name",
            (pid,),
        ).fetchall()]
        return _pack(conn, prof, rows, courses, False)


def create_material(
    professor_id: str,
    *,
    uploader_id: str,
    course_name: str,
    material_type: str,
    exam_term: str,
    academic_year: str,
    title: str,
    file_url: str,
) -> dict:
    pid = str(professor_id or "").strip()
    mtype = str(material_type or "not").strip()
    term = str(exam_term or "Genel").strip()
    if mtype not in MATERIAL_TYPES:
        raise UniversityError(400, "Geçersiz materyal türü.")
    if term not in EXAM_TERMS:
        raise UniversityError(400, "Geçersiz dönem.")
    if not str(file_url or "").strip():
        raise UniversityError(400, "Dosya gerekli.")
    mid = _id("mat")
    row = {
        "id": mid,
        "professor_id": pid,
        "course_name": str(course_name or "").strip()[:120],
        "material_type": mtype,
        "exam_term": term,
        "academic_year": str(academic_year or "").strip()[:20],
        "title": str(title or course_name or "Materyal").strip()[:200],
        "file_url": str(file_url).strip()[:400],
        "uploader_id": str(uploader_id or "").strip()[:64],
        "upvotes": 0,
        "downloads": 0,
        "created_at": _now(),
    }
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            if not conn.execute("select id from university_professors where id = %s", (pid,)).fetchone():
                raise UniversityError(404, "Hoca bulunamadı.")
            conn.execute(
                "insert into academic_materials "
                "(id, professor_id, course_name, material_type, exam_term, academic_year, title, "
                "file_url, uploader_id, upvotes, downloads, created_at) "
                "values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (
                    row["id"], row["professor_id"], row["course_name"], row["material_type"],
                    row["exam_term"], row["academic_year"], row["title"], row["file_url"],
                    row["uploader_id"], row["upvotes"], row["downloads"], row["created_at"],
                ),
            )
        return {"material": row}
    with _sqlite() as conn:
        if not conn.execute("SELECT id FROM university_professors WHERE id = ?", (pid,)).fetchone():
            raise UniversityError(404, "Hoca bulunamadı.")
        conn.execute(
            "INSERT INTO academic_materials "
            "(id, professor_id, course_name, material_type, exam_term, academic_year, title, "
            "file_url, uploader_id, upvotes, downloads, created_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                row["id"], row["professor_id"], row["course_name"], row["material_type"],
                row["exam_term"], row["academic_year"], row["title"], row["file_url"],
                row["uploader_id"], row["upvotes"], row["downloads"], row["created_at"],
            ),
        )
    return {"material": row}


def upvote_material(material_id: str, username: str) -> dict:
    mid = str(material_id or "").strip()
    user = str(username or "").strip().casefold()
    if not mid or not user:
        raise UniversityError(400, "Geçersiz istek.")
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            mat = conn.execute("select * from academic_materials where id = %s", (mid,)).fetchone()
            if not mat:
                raise UniversityError(404, "Materyal bulunamadı.")
            exists = conn.execute(
                "select 1 from academic_material_votes where material_id = %s and username = %s",
                (mid, user),
            ).fetchone()
            if exists:
                return {"material": dict(mat), "voted": True}
            conn.execute(
                "insert into academic_material_votes (material_id, username, created_at) values (%s,%s,%s)",
                (mid, user, _now()),
            )
            conn.execute(
                "update academic_materials set upvotes = upvotes + 1 where id = %s", (mid,)
            )
            mat = conn.execute("select * from academic_materials where id = %s", (mid,)).fetchone()
            return {"material": dict(mat), "voted": True}
    with _sqlite() as conn:
        mat = conn.execute("SELECT * FROM academic_materials WHERE id = ?", (mid,)).fetchone()
        if not mat:
            raise UniversityError(404, "Materyal bulunamadı.")
        exists = conn.execute(
            "SELECT 1 FROM academic_material_votes WHERE material_id = ? AND username = ?",
            (mid, user),
        ).fetchone()
        if exists:
            return {"material": dict(mat), "voted": True}
        conn.execute(
            "INSERT INTO academic_material_votes (material_id, username, created_at) VALUES (?,?,?)",
            (mid, user, _now()),
        )
        conn.execute("UPDATE academic_materials SET upvotes = upvotes + 1 WHERE id = ?", (mid,))
        mat = conn.execute("SELECT * FROM academic_materials WHERE id = ?", (mid,)).fetchone()
        return {"material": dict(mat), "voted": True}


def bump_download(material_id: str) -> dict:
    mid = str(material_id or "").strip()
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            conn.execute(
                "update academic_materials set downloads = downloads + 1 where id = %s", (mid,)
            )
            mat = conn.execute("select * from academic_materials where id = %s", (mid,)).fetchone()
            if not mat:
                raise UniversityError(404, "Materyal bulunamadı.")
            return {"material": dict(mat)}
    with _sqlite() as conn:
        conn.execute("UPDATE academic_materials SET downloads = downloads + 1 WHERE id = ?", (mid,))
        mat = conn.execute("SELECT * FROM academic_materials WHERE id = ?", (mid,)).fetchone()
        if not mat:
            raise UniversityError(404, "Materyal bulunamadı.")
        return {"material": dict(mat)}


def upsert_department(university_id: str, faculty: str, department: str, source_url: str = "") -> str:
    """Bölümü upsert eder; department id döner."""
    fac = str(faculty or "").strip()[:120] or "Diğer"
    dep = str(department or "").strip()[:120]
    if not dep:
        raise UniversityError(400, "Bölüm adı gerekli.")
    source = str(source_url or "").strip()[:400]
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            row = conn.execute(
                "select id from university_departments where university_id = %s "
                "and faculty_name = %s and department_name = %s",
                (university_id, fac, dep),
            ).fetchone()
            if row:
                did = row["id"]
                if source:
                    conn.execute(
                        "update university_departments set source_url = %s where id = %s",
                        (source, did),
                    )
                return did
            did = _id("dep")
            conn.execute(
                "insert into university_departments (id, university_id, faculty_name, department_name, source_url) "
                "values (%s,%s,%s,%s,%s)",
                (did, university_id, fac, dep, source),
            )
            return did
    with _sqlite() as conn:
        row = conn.execute(
            "SELECT id FROM university_departments WHERE university_id = ? "
            "AND faculty_name = ? AND department_name = ?",
            (university_id, fac, dep),
        ).fetchone()
        if row:
            did = row["id"]
            if source:
                conn.execute(
                    "UPDATE university_departments SET source_url = ? WHERE id = ?",
                    (source, did),
                )
            return did
        did = _id("dep")
        conn.execute(
            "INSERT INTO university_departments (id, university_id, faculty_name, department_name, source_url) "
            "VALUES (?,?,?,?,?)",
            (did, university_id, fac, dep, source),
        )
        return did


def upsert_professor(
    department_id: str,
    *,
    title: str,
    full_name: str,
    photo_url: str = "",
    email: str = "",
    phone: str = "",
    profile_url: str = "",
) -> str:
    name = str(full_name or "").strip()[:120]
    if not name:
        raise UniversityError(400, "Hoca adı gerekli.")
    title_s = str(title or "").strip()[:80]
    photo = str(photo_url or "").strip()[:400]
    mail = str(email or "").strip()[:120]
    phone_s = str(phone or "").strip()[:40]
    profile = str(profile_url or "").strip()[:400]
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            row = conn.execute(
                "select id from university_professors where department_id = %s and full_name = %s",
                (department_id, name),
            ).fetchone()
            if row:
                pid = row["id"]
                conn.execute(
                    "update university_professors set title = %s, photo_url = coalesce(nullif(%s,''), photo_url), "
                    "email = coalesce(nullif(%s,''), email), phone = coalesce(nullif(%s,''), phone), "
                    "profile_url = coalesce(nullif(%s,''), profile_url) "
                    "where id = %s",
                    (title_s, photo, mail, phone_s, profile, pid),
                )
                return pid
            pid = _id("prof")
            conn.execute(
                "insert into university_professors "
                "(id, department_id, title, full_name, photo_url, email, phone, profile_url) "
                "values (%s,%s,%s,%s,%s,%s,%s,%s)",
                (pid, department_id, title_s, name, photo, mail, phone_s, profile),
            )
            return pid
    with _sqlite() as conn:
        row = conn.execute(
            "SELECT id FROM university_professors WHERE department_id = ? AND full_name = ?",
            (department_id, name),
        ).fetchone()
        if row:
            pid = row["id"]
            conn.execute(
                "UPDATE university_professors SET title = ?, "
                "photo_url = CASE WHEN ? != '' THEN ? ELSE photo_url END, "
                "email = CASE WHEN ? != '' THEN ? ELSE email END, "
                "phone = CASE WHEN ? != '' THEN ? ELSE phone END, "
                "profile_url = CASE WHEN ? != '' THEN ? ELSE profile_url END "
                "WHERE id = ?",
                (title_s, photo, photo, mail, mail, phone_s, phone_s, profile, profile, pid),
            )
            return pid
        pid = _id("prof")
        conn.execute(
            "INSERT INTO university_professors "
            "(id, department_id, title, full_name, photo_url, email, phone, profile_url) "
            "VALUES (?,?,?,?,?,?,?,?)",
            (pid, department_id, title_s, name, photo, mail, phone_s, profile),
        )
        return pid


def update_professor_contact(professor_id: str, *, email: str = "", phone: str = "") -> None:
    pid = str(professor_id or "").strip()
    if not pid:
        return
    mail = str(email or "").strip()[:120]
    phone_s = str(phone or "").strip()[:40]
    if not mail and not phone_s:
        return
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            conn.execute(
                "update university_professors set "
                "email = coalesce(nullif(%s,''), email), "
                "phone = coalesce(nullif(%s,''), phone) where id = %s",
                (mail, phone_s, pid),
            )
        return
    with _sqlite() as conn:
        conn.execute(
            "UPDATE university_professors SET "
            "email = CASE WHEN ? != '' THEN ? ELSE email END, "
            "phone = CASE WHEN ? != '' THEN ? ELSE phone END "
            "WHERE id = ?",
            (mail, mail, phone_s, phone_s, pid),
        )


def dedupe_professors_by_name(university_id: str) -> int:
    """Aynı ad-soyadı birden fazla bölümde tutma; 'Akademik Personel' kopyalarını sil."""
    from scripts.scrape_kbu import is_junk_department

    removed = 0
    pool = _use_pg()

    def _score(dept_name: str, photo: str, email: str) -> int:
        return (0 if is_junk_department(dept_name) else 4) + (1 if photo else 0) + (1 if email else 0)

    if pool is not None:
        with pool.connection() as conn:
            rows = [dict(r) for r in conn.execute(
                "select p.id, p.full_name, p.photo_url, p.email, p.department_id, d.department_name "
                "from university_professors p "
                "join university_departments d on d.id = p.department_id "
                "where d.university_id = %s",
                (university_id,),
            ).fetchall()]
            groups: dict[str, list[dict]] = {}
            for row in rows:
                key = " ".join(str(row.get("full_name") or "").split()).casefold()
                if not key:
                    continue
                groups.setdefault(key, []).append(row)
            for items in groups.values():
                if len(items) < 2:
                    # Tek kayıt junk bölümdeyse yine de junk dept temizliği sonra halleder.
                    continue
                ranked = sorted(
                    items,
                    key=lambda r: _score(r.get("department_name") or "", r.get("photo_url") or "", r.get("email") or ""),
                    reverse=True,
                )
                keep = ranked[0]
                for loser in ranked[1:]:
                    mats = conn.execute(
                        "select 1 from academic_materials where professor_id = %s limit 1",
                        (loser["id"],),
                    ).fetchone()
                    if mats:
                        # Materyali keep'e taşı.
                        conn.execute(
                            "update academic_materials set professor_id = %s where professor_id = %s",
                            (keep["id"], loser["id"]),
                        )
                    conn.execute("delete from university_professors where id = %s", (loser["id"],))
                    removed += 1
        return removed

    with _sqlite() as conn:
        rows = [dict(r) for r in conn.execute(
            "SELECT p.id, p.full_name, p.photo_url, p.email, p.department_id, d.department_name "
            "FROM university_professors p "
            "JOIN university_departments d ON d.id = p.department_id "
            "WHERE d.university_id = ?",
            (university_id,),
        ).fetchall()]
        groups = {}
        for row in rows:
            key = " ".join(str(row.get("full_name") or "").split()).casefold()
            if not key:
                continue
            groups.setdefault(key, []).append(row)
        for items in groups.values():
            if len(items) < 2:
                continue
            ranked = sorted(
                items,
                key=lambda r: _score(r.get("department_name") or "", r.get("photo_url") or "", r.get("email") or ""),
                reverse=True,
            )
            keep = ranked[0]
            for loser in ranked[1:]:
                mats = conn.execute(
                    "SELECT 1 FROM academic_materials WHERE professor_id = ? LIMIT 1",
                    (loser["id"],),
                ).fetchone()
                if mats:
                    conn.execute(
                        "UPDATE academic_materials SET professor_id = ? WHERE professor_id = ?",
                        (keep["id"], loser["id"]),
                    )
                conn.execute("DELETE FROM university_professors WHERE id = ?", (loser["id"],))
                removed += 1
        conn.commit()
    return removed


def purge_junk_departments(university_id: str) -> int:
    """Akademik Personel vb. sahte bölümleri (boşsa) siler."""
    from scripts.scrape_kbu import is_junk_department

    removed = 0
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            deps = conn.execute(
                "select id, department_name from university_departments where university_id = %s",
                (university_id,),
            ).fetchall()
            for dep in deps:
                if not is_junk_department(dep["department_name"] or ""):
                    continue
                # Junk bölümdeki hocaları sil (materyalli değilse).
                rows = conn.execute(
                    "select id from university_professors where department_id = %s",
                    (dep["id"],),
                ).fetchall()
                for row in rows:
                    mats = conn.execute(
                        "select 1 from academic_materials where professor_id = %s limit 1",
                        (row["id"],),
                    ).fetchone()
                    if mats:
                        continue
                    conn.execute("delete from university_professors where id = %s", (row["id"],))
                left = conn.execute(
                    "select 1 from university_professors where department_id = %s limit 1",
                    (dep["id"],),
                ).fetchone()
                if not left:
                    conn.execute("delete from university_departments where id = %s", (dep["id"],))
                    removed += 1
        return removed
    with _sqlite() as conn:
        deps = conn.execute(
            "SELECT id, department_name FROM university_departments WHERE university_id = ?",
            (university_id,),
        ).fetchall()
        for dep in deps:
            if not is_junk_department(dep["department_name"] or ""):
                continue
            rows = conn.execute(
                "SELECT id FROM university_professors WHERE department_id = ?",
                (dep["id"],),
            ).fetchall()
            for row in rows:
                mats = conn.execute(
                    "SELECT 1 FROM academic_materials WHERE professor_id = ? LIMIT 1",
                    (row["id"],),
                ).fetchone()
                if mats:
                    continue
                conn.execute("DELETE FROM university_professors WHERE id = ?", (row["id"],))
            left = conn.execute(
                "SELECT 1 FROM university_professors WHERE department_id = ? LIMIT 1",
                (dep["id"],),
            ).fetchone()
            if not left:
                conn.execute("DELETE FROM university_departments WHERE id = ?", (dep["id"],))
                removed += 1
        conn.commit()
    return removed


def purge_placeholder_professors(university_id: str, names: set[str] | list[str]) -> int:
    """Örnek/fallback hoca adlarını siler (materyali olanlar korunur)."""
    name_list = [str(n).strip() for n in names if str(n).strip()]
    if not name_list:
        return 0
    removed = 0
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = conn.execute(
                "select p.id, p.full_name from university_professors p "
                "join university_departments d on d.id = p.department_id "
                "where d.university_id = %s",
                (university_id,),
            ).fetchall()
            for row in rows:
                if str(row["full_name"] or "").strip() not in name_list:
                    continue
                mats = conn.execute(
                    "select 1 from academic_materials where professor_id = %s limit 1",
                    (row["id"],),
                ).fetchone()
                if mats:
                    continue
                conn.execute("delete from university_professors where id = %s", (row["id"],))
                removed += 1
        return removed
    with _sqlite() as conn:
        rows = conn.execute(
            "SELECT p.id, p.full_name FROM university_professors p "
            "JOIN university_departments d ON d.id = p.department_id "
            "WHERE d.university_id = ?",
            (university_id,),
        ).fetchall()
        for row in rows:
            if str(row["full_name"] or "").strip() not in name_list:
                continue
            mats = conn.execute(
                "SELECT 1 FROM academic_materials WHERE professor_id = ? LIMIT 1",
                (row["id"],),
            ).fetchone()
            if mats:
                continue
            conn.execute("DELETE FROM university_professors WHERE id = ?", (row["id"],))
            removed += 1
        conn.commit()
    return removed


def purge_professors_not_in(university_id: str, keep_ids: set[str]) -> int:
    """Bu sync'te görülmeyen (ve materyali olmayan) hocaları temizler."""
    keep = {str(x) for x in keep_ids if x}
    if not keep:
        return 0
    removed = 0
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = conn.execute(
                "select p.id from university_professors p "
                "join university_departments d on d.id = p.department_id "
                "where d.university_id = %s",
                (university_id,),
            ).fetchall()
            for row in rows:
                pid = row["id"]
                if pid in keep:
                    continue
                mats = conn.execute(
                    "select 1 from academic_materials where professor_id = %s limit 1",
                    (pid,),
                ).fetchone()
                if mats:
                    continue
                conn.execute("delete from university_professors where id = %s", (pid,))
                removed += 1
        return removed
    with _sqlite() as conn:
        rows = conn.execute(
            "SELECT p.id FROM university_professors p "
            "JOIN university_departments d ON d.id = p.department_id "
            "WHERE d.university_id = ?",
            (university_id,),
        ).fetchall()
        for row in rows:
            pid = row["id"]
            if pid in keep:
                continue
            mats = conn.execute(
                "SELECT 1 FROM academic_materials WHERE professor_id = ? LIMIT 1",
                (pid,),
            ).fetchone()
            if mats:
                continue
            conn.execute("DELETE FROM university_professors WHERE id = ?", (pid,))
            removed += 1
        conn.commit()
    return removed


def sync_status() -> dict:
    from scripts.scrape_kbu import get_sync_status

    return get_sync_status()


def start_kbu_sync() -> dict:
    """Tarama zaten çalışmıyorsa arka plan thread ile başlatır."""
    import threading
    import time

    from scripts.scrape_kbu import _set_sync, get_sync_status, run_kbu_sync

    # get_sync_status takılı running'i düşürür; 20 sn sonra zorla aç.
    status = get_sync_status()
    if status.get("status") == "running":
        started = status.get("started_at")
        age = (time.time() - float(started)) if isinstance(started, (int, float)) else 999
        if age < 20:
            return {"status": "running", "message": status.get("message") or "Tarama sürüyor…", **status}
        _set_sync(status="idle", message="", error="", finished_at=time.time())
    ensure_seed()
    thread = threading.Thread(target=run_kbu_sync, name="kbu-sync", daemon=True)
    thread.start()
    return {"status": "running", "message": "KBÜ kadrosu arka planda çekiliyor…"}


def sync_kbu(*, fallback_only: bool = False) -> dict:
    """Karabük Üniversitesi kadrosunu scraper ile günceller (senkron; CLI için)."""
    ensure_seed()
    from scripts.scrape_kbu import scrape_and_apply

    return scrape_and_apply(fallback_only=fallback_only)


def run_kbu_sync() -> dict:
    from scripts.scrape_kbu import run_kbu_sync as _run

    return _run()


def university_id_for_slug(slug: str) -> str:
    ensure_seed()
    pool = _use_pg()
    if pool is not None:
        with pool.connection() as conn:
            row = conn.execute("select id from universities where slug = %s", (slug,)).fetchone()
            if not row:
                raise UniversityError(404, "Üniversite bulunamadı.")
            return row["id"]
    with _sqlite() as conn:
        row = conn.execute("SELECT id FROM universities WHERE slug = ?", (slug,)).fetchone()
        if not row:
            raise UniversityError(404, "Üniversite bulunamadı.")
        return row["id"]
