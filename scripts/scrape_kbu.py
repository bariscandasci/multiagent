#!/usr/bin/env python3
"""Karabük Üniversitesi — gerçek akademik kadro scraper'ı.

asyncio + httpx.AsyncClient ile fakülte / MYO / bölüm sayfalarından
yüzlerce öğretim elemanını çeker; upsert eder; eski placeholder kayıtları temizler.
"""

from __future__ import annotations

import asyncio
import re
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, urljoin, urlparse

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

KBU_SLUG = "karabuk-universitesi"
MAIN_HOME = "https://www.karabuk.edu.tr/"
CONCURRENCY = 12
HTTP_TIMEOUT = 15.0
USER_AGENT = "BCD-Ofis-KBU-Scraper/2.0 (+https://bcd.local)"

# Eski örnek/fallback isimler — gerçek sync sonrası silinir.
PLACEHOLDER_NAMES = {
    "Ahmet Yılmaz", "Ayşe Kara", "Mehmet Demir", "Zeynep Aydın",
    "Caner Öztürk", "Elif Şahin", "Burak Çelik", "Hasan Kılıç",
    "Selin Arslan", "Emre Koç", "İbrahim Aksoy", "Fatma Yıldız",
    "Onur Polat", "Mustafa Erdoğan", "Gülşen Acar", "Serkan Güneş",
    "Derya Uçar", "Tolga Şimşek", "Pınar Özkan", "Nazlı Kurt",
    "Kerem Taş", "Levent Baş", "Seda Yalçın", "Volkan Er", "İpek Demirel",
}

SEED_UNITS: list[tuple[str, str]] = [
    ("Bilgisayar ve Bilişim Bilimleri Fakültesi", "https://bbf.karabuk.edu.tr/"),
    ("Diş Hekimliği Fakültesi", "https://dishek.karabuk.edu.tr/"),
    ("Hasan Doğan Spor Bilimleri Fakültesi", "https://sporbilimleri.karabuk.edu.tr/"),
    ("İktisadi ve İdari Bilimler Fakültesi", "https://iibf.karabuk.edu.tr/"),
    ("İlahiyat Fakültesi", "https://ilahiyat.karabuk.edu.tr/"),
    ("İnsan ve Toplum Bilimleri Fakültesi", "https://edebiyat.karabuk.edu.tr/"),
    ("İşletme Fakültesi", "https://isletme.karabuk.edu.tr/"),
    ("Mühendislik ve Doğa Bilimleri Fakültesi", "https://muh.karabuk.edu.tr/"),
    ("Orman Fakültesi", "https://orman.karabuk.edu.tr/"),
    ("Safranbolu Başak Cengiz Mimarlık Fakültesi", "https://mimarlik.karabuk.edu.tr/"),
    ("Safranbolu Fethi Toker Güzel Sanatlar ve Tasarım Fakültesi", "https://gstf.karabuk.edu.tr/"),
    ("Safranbolu Turizm Fakültesi", "https://stf.karabuk.edu.tr/"),
    ("Safranbolu Türker İnanoğlu İletişim Fakültesi", "https://iletisim.karabuk.edu.tr/"),
    ("Sağlık Bilimleri Fakültesi", "https://sbf.karabuk.edu.tr/"),
    ("Tıp Fakültesi", "https://tip.karabuk.edu.tr/"),
    ("Safranbolu Devlet Konservatuvarı", "https://sdk.karabuk.edu.tr/"),
    ("Sivil Havacılık Yüksekokulu", "https://sivilhavacilik.karabuk.edu.tr/"),
    ("Yabancı Diller Yüksekokulu", "https://sfl.karabuk.edu.tr/"),
    ("Bilişim Teknolojileri Meslek Yüksekokulu", "https://btmyo.karabuk.edu.tr/"),
    ("Eflani Meslek Yüksekokulu", "https://efmyo.karabuk.edu.tr/"),
    ("Eskipazar Meslek Yüksekokulu", "https://emyo.karabuk.edu.tr/"),
    ("Ovacık Spor Meslek Yüksekokulu", "https://ovacik.karabuk.edu.tr/"),
    ("Safranbolu Şefik Yılmaz Dizdar Meslek Yüksekokulu", "https://smyo.karabuk.edu.tr/"),
    ("Sağlık Hizmetleri Meslek Yüksekokulu", "https://shmyo.karabuk.edu.tr/"),
    ("Siber Güvenlik Meslek Yüksekokulu", "https://sgmyo.karabuk.edu.tr/"),
    ("TOBB Teknik Bilimler Meslek Yüksekokulu", "https://myo.karabuk.edu.tr/"),
    ("Yenice Meslek Yüksekokulu", "https://ymyo.karabuk.edu.tr/"),
]

TITLE_RE = re.compile(
    r"^(Prof\.?\s*Dr\.?|Doç\.?\s*Dr\.?|"
    r"Dr\.?\s*Öğr(?:etim)?\.?\s*Üyesi|"
    r"Öğr\.?\s*Gör\.?(?:\s*Dr\.?)?|"
    r"Ar(?:a[sş]|ş)\.?\s*Gör\.?(?:\s*Dr\.?)?|"
    r"Araştırma\s+Görevlisi(?:\s*Dr\.?)?)\s+(.+)$",
    re.IGNORECASE,
)

STAFF_HINTS = (
    "akademik kadro", "akademik personel", "öğretim eleman", "öğretim üyeleri",
    "kadromuz", "personel",
)
SKIP_DEPT_LABELS = (
    "bölümler", "fakültemiz", "anasayfa", "ana sayfa", "duyuru",
    "haber", "iletişim", "öz değerlendirme", "akademik takvim", "personel daire",
    "idari personel", "emekli", "akademik personel", "akademik kadro", "kadromuz",
    "devamı", "danışma kurulu", "daha fazla bilgi", "mevzuat", "formlar",
)

JUNK_DEPARTMENT_EXACT = {
    "akademik personel", "akademik", "personel", "idari personel", "devamı",
    "anasayfa", "ana sayfa", "laboratuvarlar", "fakülte danışma kurulu",
    "daha fazla bilgi", "araştırma merkezleri", "bölümler", "fakültemiz",
}

ProgressCb = Callable[[dict[str, Any]], None]

_SYNC_LOCK = threading.Lock()
_SYNC_STATE: dict[str, Any] = {
    "status": "idle",
    "faculties": 0,
    "departments": 0,
    "professors": 0,
    "message": "",
    "warnings": [],
    "source": "",
    "started_at": None,
    "finished_at": None,
    "error": "",
}


def get_sync_status() -> dict[str, Any]:
    """Takılı 'running' durumunu otomatik düşür (3 dk)."""
    with _SYNC_LOCK:
        state = dict(_SYNC_STATE)
    started = state.get("started_at")
    if state.get("status") == "running" and isinstance(started, (int, float)):
        if time.time() - float(started) > 45:
            return _set_sync(
                status="idle",
                message="",
                error="",
                finished_at=time.time(),
            )
    return state


def _set_sync(**kwargs: Any) -> dict[str, Any]:
    with _SYNC_LOCK:
        _SYNC_STATE.update(kwargs)
        return dict(_SYNC_STATE)


def _soup(html: str):
    try:
        from bs4 import BeautifulSoup

        return BeautifulSoup(html, "html.parser")
    except Exception:
        return None


def _norm_space(value: str) -> str:
    return " ".join(str(value or "").split())


def _host(url: str) -> str:
    return (urlparse(url).hostname or "").casefold()


def _same_site(url: str, base: str) -> bool:
    h1, h2 = _host(url), _host(base)
    if not h1 or not h2:
        return False
    return h1 == h2 or h1.endswith(".karabuk.edu.tr") and h2.endswith(".karabuk.edu.tr") and h1 == h2


def _normalize_title(raw: str) -> str:
    t = _norm_space(raw)
    mapping = (
        (r"(?i)^dr\.?\s*öğretim\s*üyesi$", "Dr. Öğr. Üyesi"),
        (r"(?i)^dr\.?\s*öğr\.?\s*üyesi$", "Dr. Öğr. Üyesi"),
        (r"(?i)^araştırma\s+görevlisi(?:\s*dr\.?)?$", "Arş. Gör."),
        (r"(?i)^ar(?:a[sş]|ş)\.?\s*gör\.?(?:\s*dr\.?)?$", "Arş. Gör."),
        (r"(?i)^öğr\.?\s*gör\.?\s*dr\.?$", "Öğr. Gör. Dr."),
        (r"(?i)^öğr\.?\s*gör\.?$", "Öğr. Gör."),
        (r"(?i)^prof\.?\s*dr\.?$", "Prof. Dr."),
        (r"(?i)^doç\.?\s*dr\.?$", "Doç. Dr."),
    )
    for pattern, label in mapping:
        if re.match(pattern, t):
            return label
    return t or "Öğretim Üyesi"


def _parse_title_name(text: str) -> tuple[str, str]:
    clean = _norm_space(text)
    # Telefon / görev eklerini budar.
    clean = re.split(r"\s+\d+\s*\(|\s+0\s*\(\d{3}\)", clean)[0].strip()
    for noise in ("Bölüm Başkanı", "Dekan Yardımcısı", "Dekan V.", "Dekan", "Rektör", "Müdür"):
        if clean.endswith(noise):
            clean = clean[: -len(noise)].strip()
    match = TITLE_RE.match(clean)
    if match:
        return _normalize_title(match.group(1)), _norm_space(match.group(2))
    return "", clean


class AsyncFetcher:
    def __init__(self, concurrency: int = CONCURRENCY) -> None:
        self._sem = asyncio.Semaphore(concurrency)
        self._client = None

    async def __aenter__(self):
        import httpx

        self._client = httpx.AsyncClient(
            timeout=HTTP_TIMEOUT,
            follow_redirects=True,
            verify=False,
            headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"},
        )
        return self

    async def __aexit__(self, *args):
        if self._client is not None:
            await self._client.aclose()

    async def get_text(self, url: str) -> str | None:
        if not url or not url.startswith("http"):
            return None
        assert self._client is not None
        async with self._sem:
            try:
                response = await self._client.get(url)
                if response.status_code >= 400:
                    return None
                return response.text
            except Exception:
                return None


def _extract_professors(html: str, base_url: str) -> list[dict[str, Any]]:
    soup = _soup(html)
    if not soup:
        return []
    found: list[dict[str, Any]] = []
    seen: set[str] = set()

    for anchor in soup.find_all("a", href=True):
        href = anchor.get("href") or ""
        href_l = href.casefold()
        if "unis.karabuk.edu.tr/akademisyen" not in href_l and "/akademisyen/" not in href_l:
            continue
        text = _norm_space(" ".join(anchor.stripped_strings))
        title, name = _parse_title_name(text)
        if not name or len(name.split()) < 2:
            continue
        if not title:
            # Unvan link dışında olabilir.
            parent = anchor.find_parent(["div", "li", "td", "tr", "article", "section"])
            blob = _norm_space(parent.get_text(" ", strip=True) if parent else text)
            title, name2 = _parse_title_name(blob.split(name)[0] + " " + name if name in blob else blob)
            if name2:
                name = name2
        if not title:
            title = "Öğretim Üyesi"
        key = name.casefold()
        if key in seen:
            continue
        seen.add(key)
        photo = ""
        email = ""
        parent = anchor.find_parent(["div", "li", "td", "tr", "article", "section"])
        if parent:
            img = parent.find("img")
            if img and img.get("src"):
                photo = urljoin(base_url, img.get("src"))
            for mail in parent.find_all("a", href=True):
                mh = mail.get("href") or ""
                if mh.lower().startswith("mailto:"):
                    email = mh.split(":", 1)[1].strip()
                    break
        found.append(
            {
                "title": title,
                "full_name": name,
                "photo_url": photo,
                "email": email,
                "profile_url": urljoin(base_url, href),
            }
        )

    # UNIS linki olmayan yalın kartlar.
    if len(found) < 3:
        for node in soup.select("a, h3, h4, li, td, .card, .person, .akademik, .staff"):
            text = _norm_space(" ".join(node.stripped_strings))
            if len(text) < 8 or len(text) > 140:
                continue
            title, name = _parse_title_name(text)
            if not title or not name or len(name.split()) < 2:
                continue
            key = name.casefold()
            if key in seen:
                continue
            seen.add(key)
            photo = ""
            email = ""
            img = node.find("img") if hasattr(node, "find") else None
            if img and img.get("src"):
                photo = urljoin(base_url, img.get("src"))
            found.append(
                {
                    "title": title,
                    "full_name": name,
                    "photo_url": photo,
                    "email": email,
                    "profile_url": urljoin(base_url, node.get("href")) if node.name == "a" and node.get("href") else "",
                }
            )
    return found


def is_junk_department(name: str) -> bool:
    raw = _norm_space(name)
    t = raw.casefold()
    if not t:
        return True
    if t in JUNK_DEPARTMENT_EXACT:
        return True
    if t.endswith("(genel)"):
        return True
    if any(skip in t for skip in SKIP_DEPT_LABELS):
        # Gerçek bölüm adlarında geçen kelimeleri koru (ör. "Bilgisayar Mühendisliği").
        if any(k in t for k in ("mühendisliği", "mühendisligi", "öğretmenliği", "hemşirelik", "işletme", "iktisat")):
            if "akademik personel" not in t and t not in JUNK_DEPARTMENT_EXACT:
                return False
        return True
    if len(raw) > 80:
        return True
    return False


def _looks_like_unit_label(label: str) -> bool:
    t = label.casefold()
    if not t or len(t) < 4 or len(t) > 90:
        return False
    if is_junk_department(label):
        return False
    keys = (
        "fakülte", "yüksekokul", "meslek", "myo", "enstitü", "konservatuvar",
        "bölüm", "program", "mühendisliği", "mühendisligi", "bilimleri", "bilimler",
        "öğretmenliği", "hemşirelik", "eczacılık", "diyetetik", "fizyoterapi",
        "işletme", "iktisat", "tarih", "edebiyat", "matematik", "fizik", "kimya",
        "bilgisayar", "yazılım", "elektrik", "makine", "inşaat", "orman", "turizm",
        "ilahiyat", "mimarlık", "iletişim", "spor", "havacılık", "diş", "tıp",
    )
    return any(k in t for k in keys)


def _name_key(value: str) -> str:
    return _norm_space(value).casefold()


def dedupe_payload(payload: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Aynı hocayı tek bölüme indirger; 'Akademik Personel' kopyalarını eker."""
    best: dict[str, dict[str, Any]] = {}
    for item in payload:
        faculty = _norm_space(item.get("faculty") or "Diğer")
        department = _norm_space(item.get("department") or "")
        if is_junk_department(department):
            continue
        for person in item.get("professors") or []:
            name = _norm_space(person.get("full_name") or "")
            if not name or name in PLACEHOLDER_NAMES:
                continue
            key = _name_key(name)
            candidate = {
                "faculty": faculty,
                "department": department,
                "source_url": item.get("source_url") or "",
                "person": {
                    "title": person.get("title") or "",
                    "full_name": name,
                    "photo_url": person.get("photo_url") or "",
                    "email": person.get("email") or "",
                    "profile_url": person.get("profile_url") or "",
                },
            }
            prev = best.get(key)
            if not prev:
                best[key] = candidate
                continue
            # Gerçek bölüm > junk; foto/email dolu olanı tercih et.
            prev_junk = is_junk_department(prev["department"])
            cur_junk = is_junk_department(department)
            prev_score = (0 if prev_junk else 2) + (1 if prev["person"].get("photo_url") else 0) + (1 if prev["person"].get("email") else 0)
            cur_score = (0 if cur_junk else 2) + (1 if candidate["person"].get("photo_url") else 0) + (1 if candidate["person"].get("email") else 0)
            if cur_score > prev_score:
                best[key] = candidate
            elif cur_score == prev_score:
                # Alanları birleştir.
                for field in ("photo_url", "email", "profile_url", "title"):
                    if not prev["person"].get(field) and candidate["person"].get(field):
                        prev["person"][field] = candidate["person"][field]

    grouped: dict[tuple[str, str], dict[str, Any]] = {}
    for item in best.values():
        gkey = (item["faculty"], item["department"])
        bucket = grouped.get(gkey)
        if not bucket:
            bucket = {
                "faculty": item["faculty"],
                "department": item["department"],
                "source_url": item["source_url"],
                "professors": [],
            }
            grouped[gkey] = bucket
        bucket["professors"].append(item["person"])
    return list(grouped.values())


async def discover_faculties(fetcher: AsyncFetcher) -> list[dict[str, str]]:
    html = await fetcher.get_text(MAIN_HOME)
    by_host: dict[str, dict[str, str]] = {}
    for name, url in SEED_UNITS:
        host = _host(url)
        by_host[host] = {"name": name, "url": url.rstrip("/") + "/"}
    if html:
        soup = _soup(html)
        if soup:
            for anchor in soup.find_all("a", href=True):
                label = _norm_space(" ".join(anchor.stripped_strings))
                href = urljoin(MAIN_HOME, anchor["href"])
                if "karabuk.edu.tr" not in href.casefold():
                    continue
                if not any(k in label for k in ("Fakülte", "Yüksekokul", "MYO", "Meslek", "Konservatuvar", "Enstitü", "Okulu")):
                    continue
                if "Yaz Okulu" in label or "Koordinatörlük" in label:
                    continue
                host = _host(href)
                if not host or host in {"www.karabuk.edu.tr", "karabuk.edu.tr"}:
                    continue
                by_host[host] = {"name": label, "url": href if href.endswith("/") else href}
    return sorted(by_host.values(), key=lambda item: item["name"])


def _department_candidates(html: str, base_url: str) -> list[tuple[str, str]]:
    soup = _soup(html)
    if not soup:
        return []
    out: list[tuple[str, str]] = []
    seen: set[str] = set()
    base_host = _host(base_url)
    for anchor in soup.find_all("a", href=True):
        label = _norm_space(" ".join(anchor.stripped_strings))
        href = urljoin(base_url, anchor["href"])
        if _host(href) != base_host:
            continue
        if href.rstrip("/").casefold() in {base_url.rstrip("/").casefold(), (base_url.rstrip("/") + "/index.aspx").casefold()}:
            continue
        path = urlparse(href).path.rstrip("/").casefold()
        if path in {"", "/", "/index.aspx"}:
            continue
        if any(x in path for x in ("icerikgoster", "idari", "duyuru", "haber", "yonetim", "mevzuat")):
            continue
        if not _looks_like_unit_label(label) and "akademikpersonel" not in path:
            # Kısa path slug'ları bölüm olabilir ( /makine ).
            slug = path.rsplit("/", 1)[-1]
            if not (slug and slug not in {"index.aspx", "default.aspx"} and "." not in slug and len(slug) >= 3):
                continue
            if not label:
                label = slug.replace("-", " ").title()
        key = label.casefold()
        if key in seen:
            continue
        seen.add(key)
        out.append((label, href))
    return out[:80]


def _staff_page_urls(html: str, page_url: str, dept_label: str = "") -> list[str]:
    soup = _soup(html)
    urls: list[str] = []
    seen: set[str] = set()

    def add(url: str) -> None:
        u = url.split("#", 1)[0]
        key = u.casefold()
        if key in seen:
            return
        seen.add(key)
        urls.append(u)

    # BA= slug ile doğrudan akademik personel.
    parsed = urlparse(page_url)
    path_slug = parsed.path.rstrip("/").rsplit("/", 1)[-1]
    if path_slug and path_slug.casefold() not in {"", "index.aspx", "default.aspx"} and "." not in path_slug:
        add(urljoin(page_url, f"/akademikPersonel.aspx?BA={path_slug}"))
    qs = parse_qs(parsed.query)
    ba = (qs.get("BA") or [""])[0]
    if ba and ba.casefold() not in {"index.aspx", "default.aspx"}:
        add(urljoin(page_url, f"/akademikPersonel.aspx?BA={ba}"))

    if soup:
        for anchor in soup.find_all("a", href=True):
            label = _norm_space(" ".join(anchor.stripped_strings)).casefold()
            href = urljoin(page_url, anchor["href"])
            if _host(href) != _host(page_url):
                continue
            if any(h in label for h in STAFF_HINTS) or "akademikpersonel" in href.casefold():
                if "idari" in label:
                    continue
                add(href)
    # Fakülte geneli.
    add(urljoin(page_url, "/akademikPersonel.aspx?BA=index.aspx"))
    add(urljoin(page_url, "/akademikPersonel.aspx"))
    return urls


async def _enrich_emails(fetcher: AsyncFetcher, professors: list[dict[str, Any]]) -> None:
    targets = [p for p in professors if not p.get("email") and "unis.karabuk.edu.tr" in (p.get("profile_url") or "")]
    if not targets:
        return

    async def one(person: dict[str, Any]) -> None:
        html = await fetcher.get_text(person["profile_url"])
        if not html:
            return
        emails = re.findall(r"[\w.+-]+@karabuk\.edu\.tr", html, flags=re.I)
        for mail in emails:
            if mail.casefold().startswith("unis@"):
                continue
            person["email"] = mail
            return

    await asyncio.gather(*(one(p) for p in targets))


async def scrape_catalog(progress: ProgressCb | None = None) -> tuple[list[dict[str, Any]], list[str]]:
    warnings: list[str] = []
    payload: list[dict[str, Any]] = []
    seen_dept: set[tuple[str, str]] = set()

    def emit(**kwargs: Any) -> None:
        if progress:
            progress(kwargs)

    async with AsyncFetcher() as fetcher:
        faculties = await discover_faculties(fetcher)
        emit(faculties=len(faculties), message=f"{len(faculties)} akademik birim taraniyor…")
        if not faculties:
            warnings.append("Fakülte listesi alınamadı.")
            return payload, warnings

        # Fakülte ana sayfaları.
        home_htmls = await asyncio.gather(*(fetcher.get_text(f["url"]) for f in faculties))
        jobs: list[dict[str, Any]] = []
        for fac, home in zip(faculties, home_htmls):
            fac_name = fac["name"]
            fac_url = fac["url"]
            if not home:
                warnings.append(f"Açılamadı: {fac_url}")
                continue
            depts = _department_candidates(home, fac_url)
            # En azından fakülte geneli kadro.
            jobs.append(
                {
                    "faculty": fac_name,
                    "department": fac_name,
                    "page_url": fac_url,
                    "is_faculty_root": True,
                }
            )
            for label, href in depts:
                key = (fac_name.casefold(), label.casefold())
                if key in seen_dept:
                    continue
                seen_dept.add(key)
                jobs.append(
                    {
                        "faculty": fac_name,
                        "department": label,
                        "page_url": href,
                        "is_faculty_root": False,
                    }
                )

        emit(departments=len([j for j in jobs if not j["is_faculty_root"]]), message="Bölüm kadro sayfaları çekiliyor…")

        async def scrape_job(job: dict[str, Any]) -> dict[str, Any] | None:
            page_url = job["page_url"]
            html = await fetcher.get_text(page_url)
            staff_urls = _staff_page_urls(html or "", page_url, job["department"])
            professors: list[dict[str, Any]] = []
            used_url = page_url
            for staff_url in staff_urls[:6]:
                page = html if staff_url.rstrip("/") == page_url.rstrip("/") else await fetcher.get_text(staff_url)
                if not page:
                    continue
                people = _extract_professors(page, staff_url)
                if len(people) > len(professors):
                    professors = people
                    used_url = staff_url
                if len(professors) >= 5:
                    break
            if not professors and job["is_faculty_root"]:
                return None
            if not professors:
                # Boş bölüm — yine de kaydetme.
                return None
            return {
                "faculty": job["faculty"],
                "department": job["department"] if not job["is_faculty_root"] else f"{job['faculty']} (Genel)",
                "source_url": used_url,
                "professors": professors,
            }

        # Paralel bölüm taraması (fetcher sem zaten 12).
        results = await asyncio.gather(*(scrape_job(job) for job in jobs), return_exceptions=True)
        raw: list[dict[str, Any]] = []
        for item in results:
            if isinstance(item, Exception):
                warnings.append(str(item))
                continue
            if item:
                raw.append(item)
                emit(
                    departments=len(raw),
                    professors=sum(len(x.get("professors") or []) for x in raw),
                    message=f"Taranan birim: {len(raw)}",
                )

        # Fakülte genel kadrosunu, o fakültede bölüm sonuçları varsa düş.
        fac_with_depts = {
            str(item.get("faculty") or "")
            for item in raw
            if not str(item.get("department") or "").endswith("(Genel)")
        }
        payload = [
            item
            for item in raw
            if not (
                str(item.get("department") or "").endswith("(Genel)")
                and str(item.get("faculty") or "") in fac_with_depts
            )
        ]

        # E-posta zenginleştirme (UNIS) — en fazla 400 profil.
        all_people = [p for item in payload for p in (item.get("professors") or [])]
        emit(message=f"E-posta zenginleştiriliyor ({min(len(all_people), 400)} profil)…")
        await _enrich_emails(fetcher, all_people[:400])

    return payload, warnings


def seed_path() -> Path:
    # data/*.json gitignore'da; seed repoda taşınır.
    return ROOT / "storage" / "kbu_catalog_seed.json"


def courses_seed_path() -> Path:
    return ROOT / "storage" / "kbu_courses_seed.json"


def contacts_seed_path() -> Path:
    return ROOT / "storage" / "kbu_contacts_seed.json"


def load_seed_payload() -> list[dict[str, Any]]:
    path = seed_path()
    if not path.exists():
        return []
    try:
        import json

        data = json.loads(path.read_text(encoding="utf-8"))
        payload = data.get("payload") if isinstance(data, dict) else data
        return list(payload or [])
    except Exception:
        return []


def apply_courses_seed() -> dict[str, Any]:
    """Repodaki ders seed'ini hoca adına göre eşleyip yazar (ağ yok)."""
    import json

    from tools import universities as store

    path = courses_seed_path()
    if not path.exists():
        return {"ok": False, "courses": 0, "matched": 0}
    data = json.loads(path.read_text(encoding="utf-8"))
    rows = data.get("courses") if isinstance(data, dict) else data
    # hoca adı -> id
    name_map: dict[str, str] = {}
    offset = 0
    while True:
        page = store.list_professors(KBU_SLUG, limit=200, offset=offset)
        batch = page.get("professors") or []
        if not batch:
            break
        for prof in batch:
            key = _norm_space(prof.get("full_name") or "").casefold()
            if key and key not in name_map:
                name_map[key] = prof["id"]
        offset += len(batch)
        if offset >= int(page.get("total") or 0):
            break
    matched = 0
    written = 0
    for row in rows or []:
        key = _norm_space(row.get("professor_name") or "").casefold()
        pid = name_map.get(key)
        if not pid:
            continue
        matched += 1
        store.upsert_course(
            pid,
            row.get("course_name") or "",
            years=row.get("years") or "",
            source_url=row.get("source_url") or "",
        )
        written += 1
    return {"ok": True, "courses": written, "matched_rows": matched, "professors": len(name_map)}


def _run_asyncio(coro):
    """Çalışan event loop varsa ayrı thread'de asyncio.run."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)

    result: dict[str, Any] = {}
    error: list[BaseException] = []

    def worker() -> None:
        try:
            result["value"] = asyncio.run(coro)
        except BaseException as exc:  # noqa: BLE001 — thread sınırından geçir
            error.append(exc)

    thread = threading.Thread(target=worker, name="kbu-asyncio", daemon=True)
    thread.start()
    thread.join()
    if error:
        raise error[0]
    return result.get("value")


def apply_payload(uni_id: str, payload: list[dict], *, progress: ProgressCb | None = None) -> dict:
    from tools import universities as store

    clean = dedupe_payload(list(payload or []))
    departments = 0
    professors = 0
    kept_ids: set[str] = set()
    for item in clean:
        if is_junk_department(item.get("department") or ""):
            continue
        dep_id = store.upsert_department(
            uni_id,
            item.get("faculty") or "Diğer",
            item.get("department") or "",
            item.get("source_url") or "",
        )
        departments += 1
        for person in item.get("professors") or []:
            name = str(person.get("full_name") or "").strip()
            if name in PLACEHOLDER_NAMES:
                continue
            pid = store.upsert_professor(
                dep_id,
                title=person.get("title") or "",
                full_name=name,
                photo_url=person.get("photo_url") or "",
                email=person.get("email") or "",
                profile_url=person.get("profile_url") or "",
            )
            kept_ids.add(pid)
            professors += 1
        if progress:
            progress({"departments": departments, "professors": professors, "message": "Veritabanına yazılıyor…"})
    removed = store.purge_placeholder_professors(uni_id, PLACEHOLDER_NAMES)
    dupes = store.dedupe_professors_by_name(uni_id)
    stale = store.purge_professors_not_in(uni_id, kept_ids) if kept_ids and professors >= 80 else 0
    junk_deps = store.purge_junk_departments(uni_id)
    return {
        "departments": departments,
        "professors": professors,
        "removed_placeholders": removed,
        "removed_duplicates": dupes,
        "removed_stale": stale,
        "removed_junk_departments": junk_deps,
    }


def scrape_and_apply(*, fallback_only: bool = False, progress: ProgressCb | None = None) -> dict:
    """Kadro yazar. fallback_only artık gerçek taramayı atlar; boş sonuç döner (eski 25'lik set yok)."""
    from tools import universities as store

    def on_progress(update: dict[str, Any]) -> None:
        patch = {k: v for k, v in update.items() if k in _SYNC_STATE or k in {"faculties", "departments", "professors", "message"}}
        if patch:
            _set_sync(**patch)
        if progress:
            progress(update)

    store.ensure_seed()
    uni_id = store.university_id_for_slug(KBU_SLUG)
    _set_sync(
        status="running",
        faculties=0,
        departments=0,
        professors=0,
        message="KBÜ kadrosu taranıyor…",
        warnings=[],
        source="live",
        started_at=time.time(),
        finished_at=None,
        error="",
    )

    if fallback_only:
        payload = load_seed_payload()
        if not payload:
            _set_sync(status="error", message="Seed yok.", error="Seed yok.", finished_at=time.time())
            return {"ok": False, "university": KBU_SLUG, "source": "none", "departments": 0, "professors": 0, "warnings": ["seed yok"]}
        stats = apply_payload(uni_id, payload, progress=on_progress)
        on_progress({"message": "Ders seed yazılıyor…", "departments": stats.get("departments") or 0, "professors": stats.get("professors") or 0})
        course_stats = apply_courses_seed()
        contact_stats = apply_contacts_seed()
        faculties = len({str(item.get("faculty") or "") for item in payload})
        _set_sync(
            status="done",
            faculties=faculties,
            departments=stats["departments"],
            professors=stats["professors"],
            message="Seed kadro + ders + iletişim yüklendi",
            warnings=[],
            source="seed",
            finished_at=time.time(),
            error="",
        )
        return {
            "ok": True,
            "university": KBU_SLUG,
            "source": "seed",
            "warnings": [],
            "faculties": faculties,
            "courses_seed": course_stats,
            "contacts_seed": contact_stats,
            **stats,
        }

    import os

    warnings: list[str] = []
    source = "cleanup"
    seed = load_seed_payload()
    force_live = str(os.environ.get("KBU_FORCE_LIVE", "")).strip().casefold() in {"1", "true", "yes"}
    payload: list[dict[str, Any]] = []
    stats: dict[str, Any] = {
        "departments": 0,
        "professors": 0,
        "removed_placeholders": 0,
        "removed_duplicates": 0,
        "removed_stale": 0,
        "removed_junk_departments": 0,
    }

    from tools import universities as store_mod

    current_profs = 0
    try:
        pool = store_mod._use_pg()
        if pool is not None:
            with pool.connection() as conn:
                current_profs = int(store_mod._counts_for(conn, uni_id, True).get("professors") or 0)
        else:
            with store_mod._sqlite() as conn:
                current_profs = int(store_mod._counts_for(conn, uni_id, False).get("professors") or 0)
    except Exception:
        current_profs = 0

    needs_seed = bool(store_mod.is_placeholder_catalog(uni_id)) or current_profs < 50
    # 3250 gibi şişmiş/tekrarlı kadro: satır satır dedupe yerine temiz seed.
    inflated = current_profs >= 1500

    try:
        if (needs_seed or inflated) and seed:
            on_progress({
                "message": "Temiz KBÜ kadrosu yükleniyor…",
                "departments": 0,
                "professors": 0,
            })
            if inflated or needs_seed:
                try:
                    store_mod.clear_kbu_catalog()
                except Exception as exc:
                    warnings.append(f"Eski kadro temizliği: {exc}")
            payload = seed
            source = "seed"
            stats = apply_payload(uni_id, payload, progress=on_progress)
            warnings.append("Temiz seed kadro uygulandı (tekrarlar yok).")
        elif needs_seed and not seed:
            force_live = True

        if force_live:
            on_progress({"message": "Canlı KBÜ taraması…", "departments": 0, "professors": 0})
            try:
                live_payload, live_warnings = _run_asyncio(scrape_catalog(on_progress))
                warnings.extend(live_warnings or [])
            except Exception as exc:
                warnings.append(f"Canlı tarama hatası: {exc}")
                live_payload = []
            if live_payload:
                payload = live_payload
                source = "live"
                stats = apply_payload(uni_id, payload, progress=on_progress)
            elif needs_seed and not seed:
                err = "Canlı tarama sonuç vermedi ve seed bulunamadı."
                _set_sync(status="error", message=err, error=err, finished_at=time.time(), warnings=warnings)
                raise RuntimeError(err)
        elif not needs_seed and not inflated:
            # Küçük/orta kadro: hızlı temizlik.
            on_progress({"message": "Tekrarlar ayıklanıyor…", "departments": 0, "professors": current_profs})
            removed_dupes = store_mod.dedupe_professors_by_name(uni_id)
            removed_junk = store_mod.purge_junk_departments(uni_id)
            removed_ph = store_mod.purge_placeholder_professors(uni_id, PLACEHOLDER_NAMES)
            stats = {
                "departments": 0,
                "professors": current_profs,
                "removed_placeholders": removed_ph,
                "removed_duplicates": removed_dupes,
                "removed_stale": 0,
                "removed_junk_departments": removed_junk,
            }
            source = "cleanup"
            warnings.append("Mevcut kadroda tekrarlar ayıklandı.")

        try:
            pool = store_mod._use_pg()
            if pool is not None:
                with pool.connection() as conn:
                    counts = store_mod._counts_for(conn, uni_id, True)
            else:
                with store_mod._sqlite() as conn:
                    counts = store_mod._counts_for(conn, uni_id, False)
            stats["departments"] = int(counts.get("departments") or stats.get("departments") or 0)
            stats["professors"] = int(counts.get("professors") or stats.get("professors") or 0)
        except Exception:
            pass

        faculties = len({str(item.get("faculty") or "") for item in (payload or [])}) or 0
        result = {
            "ok": True,
            "university": KBU_SLUG,
            "source": source,
            "warnings": warnings,
            "faculties": faculties,
            **stats,
        }
        _set_sync(
            status="done",
            faculties=faculties,
            departments=stats.get("departments") or 0,
            professors=stats.get("professors") or 0,
            message="Tamamlandı · " + str(stats.get("professors") or 0) + " hoca",
            warnings=warnings,
            source=source,
            finished_at=time.time(),
            error="",
        )
        return result
    except Exception as exc:
        _set_sync(status="error", message=str(exc), error=str(exc), finished_at=time.time())
        raise


def run_kbu_sync() -> dict:
    """Arka plan / CLI — canlı tarama kapalı; sadece temiz seed."""
    status = get_sync_status()
    if status.get("status") == "running":
        return dict(status)
    try:
        return scrape_and_apply(fallback_only=True)
    except Exception as exc:
        _set_sync(status="error", message=str(exc), error=str(exc), finished_at=time.time())
        return {"ok": False, "status": "error", "error": str(exc), **get_sync_status()}


def _unis_slug(profile_url: str) -> str:
    text = str(profile_url or "").strip()
    if not text:
        return ""
    m = re.search(r"/akademisyen(?:-detay)?/(?:ozgecmis/)?([^/?#]+)", text)
    if m:
        return m.group(1).strip()
    return text.rstrip("/").rsplit("/", 1)[-1]


def parse_contact_info(html: str) -> dict[str, str]:
    """UNIS profilinden e-posta + dahili/telefon çeker."""
    soup = _soup(html)
    email = ""
    phone = ""
    if soup:
        for el in soup.select("a.Contact[data-bs-title], a.Contact[title]"):
            tip = _norm_space(el.get("data-bs-title") or el.get("title") or "")
            if not tip:
                continue
            if "@" in tip and "unis@" not in tip.casefold():
                if tip.casefold().endswith("@karabuk.edu.tr") or "@" in tip:
                    email = tip
            elif re.search(r"\d{3}", tip) and ("370" in tip or tip.startswith("0") or tip.startswith("(")):
                phone = tip
        if not email:
            for a in soup.select('a[href^="mailto:"]'):
                mail = (a.get("href") or "").split(":", 1)[-1].strip()
                if mail and "unis@" not in mail.casefold():
                    email = mail
                    break
        if not phone:
            for a in soup.select('a[href^="tel:"]'):
                phone = (a.get("href") or "").split(":", 1)[-1].strip()
                if phone:
                    break
    if not email:
        for mail in re.findall(r"[\w.+-]+@karabuk\.edu\.tr", html or "", flags=re.I):
            if not mail.casefold().startswith("unis@"):
                email = mail
                break
    # Normalize phone: (370)418-4168 -> 0 (370) 418 4168 style keep compact
    phone = re.sub(r"\s+", "", phone)
    return {"email": email, "phone": phone}


def parse_verilen_dersler(html: str) -> list[dict[str, str]]:
    soup = _soup(html)
    if not soup:
        return []
    out: list[dict[str, str]] = []
    for card in soup.select(".card"):
        title = card.select_one(".card-title")
        if not title or "verilen dersler" not in title.get_text(" ", strip=True).casefold():
            continue
        body = card.select_one(".verilen-dersler") or card
        for row in body.select(".d-flex.flex-row"):
            name_el = row.select_one(".flex-grow-1")
            year_el = row.select_one(".flex-shrink-0")
            name = _norm_space(name_el.get_text(" ", strip=True) if name_el else "")
            years = _norm_space(year_el.get_text(" ", strip=True) if year_el else "")
            if name:
                out.append({"course_name": name, "years": years})
        break
    return out


async def scrape_contacts_for_catalog(progress: ProgressCb | None = None) -> dict[str, Any]:
    """UNIS profilinden e-posta / telefon çeker."""
    from tools import universities as store

    store.ensure_seed()
    all_profs: list[dict] = []
    offset = 0
    while True:
        page = store.list_professors(KBU_SLUG, limit=200, offset=offset)
        batch = page.get("professors") or []
        if not batch:
            break
        all_profs.extend(batch)
        offset += len(batch)
        if offset >= int(page.get("total") or 0):
            break

    targets = [p for p in all_profs if _unis_slug(p.get("profile_url") or "")]
    filled = 0
    checked = 0

    async with AsyncFetcher(concurrency=10) as fetcher:
        async def one(prof: dict) -> dict[str, str]:
            nonlocal checked, filled
            slug = _unis_slug(prof.get("profile_url") or "")
            url = f"https://unis.karabuk.edu.tr/akademisyen/{slug}"
            html = await fetcher.get_text(url)
            checked += 1
            if progress and checked % 40 == 0:
                progress({"message": f"İletişim: {checked}/{len(targets)}", "professors": checked})
            if not html:
                return {}
            info = parse_contact_info(html)
            if info.get("email") or info.get("phone"):
                store.update_professor_contact(prof["id"], email=info.get("email") or "", phone=info.get("phone") or "")
                filled += 1
            return info

        await asyncio.gather(*(one(p) for p in targets), return_exceptions=True)

    return {"professors_checked": len(targets), "with_contact": filled}


def apply_contacts_seed() -> dict[str, Any]:
    import json

    from tools import universities as store

    path = contacts_seed_path()
    if not path.exists():
        return {"ok": False, "updated": 0}
    data = json.loads(path.read_text(encoding="utf-8"))
    rows = data.get("contacts") if isinstance(data, dict) else data
    name_map: dict[str, str] = {}
    offset = 0
    while True:
        page = store.list_professors(KBU_SLUG, limit=200, offset=offset)
        batch = page.get("professors") or []
        if not batch:
            break
        for prof in batch:
            key = _norm_space(prof.get("full_name") or "").casefold()
            if key and key not in name_map:
                name_map[key] = prof["id"]
        offset += len(batch)
        if offset >= int(page.get("total") or 0):
            break
    updated = 0
    for row in rows or []:
        key = _norm_space(row.get("professor_name") or "").casefold()
        pid = name_map.get(key)
        if not pid:
            continue
        store.update_professor_contact(
            pid,
            email=row.get("email") or "",
            phone=row.get("phone") or "",
        )
        updated += 1
    return {"ok": True, "updated": updated}


async def scrape_courses_for_catalog(progress: ProgressCb | None = None) -> dict[str, Any]:
    """UNIS özgeçmişinden 'Verilen Dersler' çeker ve university_courses'a yazar."""
    from tools import universities as store

    store.ensure_seed()
    uni = store.get_university(KBU_SLUG)
    # Tüm hocaları sayfalayarak al.
    all_profs: list[dict] = []
    offset = 0
    while True:
        page = store.list_professors(KBU_SLUG, limit=200, offset=offset)
        batch = page.get("professors") or []
        if not batch:
            break
        all_profs.extend(batch)
        offset += len(batch)
        if offset >= int(page.get("total") or 0):
            break

    targets = [p for p in all_profs if _unis_slug(p.get("profile_url") or "")]
    done = 0
    courses = 0
    miss = 0

    async with AsyncFetcher(concurrency=10) as fetcher:
        sem = asyncio.Semaphore(10)

        async def one(prof: dict) -> int:
            nonlocal done, miss
            slug = _unis_slug(prof.get("profile_url") or "")
            url = f"https://unis.karabuk.edu.tr/akademisyen-detay/ozgecmis/{slug}"
            async with sem:
                html = await fetcher.get_text(url)
            done += 1
            if progress and done % 25 == 0:
                progress({"message": f"Dersler taranıyor: {done}/{len(targets)} hoca", "professors": done})
            if not html:
                return 0
            rows = parse_verilen_dersler(html)
            if not rows:
                return 0
            added = 0
            for row in rows:
                store.upsert_course(
                    prof["id"],
                    row["course_name"],
                    years=row.get("years") or "",
                    source_url=url,
                )
                added += 1
            return added

        results = await asyncio.gather(*(one(p) for p in targets), return_exceptions=True)
        for item in results:
            if isinstance(item, int):
                if item:
                    courses += item
                else:
                    miss += 1
            else:
                miss += 1

    return {
        "professors_checked": len(targets),
        "courses": courses,
        "without_courses": miss,
        "university": uni.get("university"),
    }


def install_local_catalog(*, with_courses: bool = True, with_contacts: bool = True) -> dict[str, Any]:
    """Seed kadroyu yerleştir; isteğe bağlı UNIS ders/iletişim çek."""
    from tools import universities as store

    store.ensure_seed()
    uni_id = store.university_id_for_slug(KBU_SLUG)
    # Şişmiş/tekrarlı kadroyu temiz seed ile değiştir.
    try:
        pool = store._use_pg()
        if pool is not None:
            with pool.connection() as conn:
                profs = int(store._counts_for(conn, uni_id, True).get("professors") or 0)
        else:
            with store._sqlite() as conn:
                profs = int(store._counts_for(conn, uni_id, False).get("professors") or 0)
    except Exception:
        profs = 0
    if profs >= 1500 or profs < 50 or store.is_placeholder_catalog(uni_id):
        try:
            store.clear_kbu_catalog()
        except Exception:
            pass
    staff = scrape_and_apply(fallback_only=True)
    course_stats: dict[str, Any] = {}
    contact_stats: dict[str, Any] = {}
    if with_courses:
        print("UNIS verilen dersler çekiliyor…", flush=True)
        course_stats = _run_asyncio(scrape_courses_for_catalog(None))
    if with_contacts:
        print("UNIS e-posta / telefon çekiliyor…", flush=True)
        contact_stats = _run_asyncio(scrape_contacts_for_catalog(None))
    detail = store.get_university(KBU_SLUG)
    return {
        "staff": staff,
        "courses": course_stats,
        "contacts": contact_stats,
        "counts": detail.get("counts"),
    }


def main() -> int:
    args = set(sys.argv[1:])
    if "--contacts" in args:
        print("UNIS iletişim bilgileri çekiliyor…", flush=True)
        result = _run_asyncio(scrape_contacts_for_catalog(None))
        print(result, flush=True)
        return 0
    if "--install" in args or "--seed" in args:
        print("Yerel KBÜ seed + ders + iletişim kurulumu…", flush=True)
        result = install_local_catalog(
            with_courses="--no-courses" not in args,
            with_contacts="--no-contacts" not in args,
        )
        print(result, flush=True)
        return 0

    print("KBÜ akademik kadro (seed) yerleşiyor…", flush=True)
    result = scrape_and_apply(fallback_only=True)
    print(result, flush=True)
    from tools import universities as store

    detail = store.get_university(KBU_SLUG)
    counts = detail.get("counts") or {}
    faculties = detail.get("faculties") or []
    print(
        f"DB özet: {len(faculties)} fakülte/birim grubu, "
        f"{counts.get('departments', 0)} bölüm, {counts.get('professors', 0)} hoca",
        flush=True,
    )
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
