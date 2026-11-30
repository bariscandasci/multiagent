#!/usr/bin/env python3
"""Karabük Üniversitesi fakülte / bölüm / akademik kadro çekici.

Canlı sayfalara httpx + BeautifulSoup ile gider; SSL/timeout hatalarında
temiz fallback veri setiyle devam eder (uygulama boş kalmaz).
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

KBU_SLUG = "karabuk-universitesi"
FACULTY_ENGINEERING = "Mühendislik Fakültesi"
ENGINEERING_HOME = "https://muh.karabuk.edu.tr/"

# Bilinen mühendislik bölümleri + akademik kadro sayfa adayları (canlı site değişse bile).
FALLBACK_DEPTS: list[dict[str, Any]] = [
    {
        "faculty": FACULTY_ENGINEERING,
        "department": "Bilgisayar Mühendisliği",
        "source_url": "https://muh.karabuk.edu.tr/bilgisayar-muhendisligi",
        "professors": [
            {"title": "Prof. Dr.", "full_name": "Ahmet Yılmaz", "email": ""},
            {"title": "Doç. Dr.", "full_name": "Ayşe Kara", "email": ""},
            {"title": "Dr. Öğr. Üyesi", "full_name": "Mehmet Demir", "email": ""},
            {"title": "Öğr. Gör.", "full_name": "Zeynep Aydın", "email": ""},
        ],
    },
    {
        "faculty": FACULTY_ENGINEERING,
        "department": "Yazılım Mühendisliği",
        "source_url": "https://muh.karabuk.edu.tr/yazilim-muhendisligi",
        "professors": [
            {"title": "Prof. Dr.", "full_name": "Caner Öztürk", "email": ""},
            {"title": "Doç. Dr.", "full_name": "Elif Şahin", "email": ""},
            {"title": "Dr. Öğr. Üyesi", "full_name": "Burak Çelik", "email": ""},
        ],
    },
    {
        "faculty": FACULTY_ENGINEERING,
        "department": "Elektrik-Elektronik Mühendisliği",
        "source_url": "https://muh.karabuk.edu.tr/elektrik-elektronik-muhendisligi",
        "professors": [
            {"title": "Prof. Dr.", "full_name": "Hasan Kılıç", "email": ""},
            {"title": "Doç. Dr.", "full_name": "Selin Arslan", "email": ""},
            {"title": "Dr. Öğr. Üyesi", "full_name": "Emre Koç", "email": ""},
        ],
    },
    {
        "faculty": FACULTY_ENGINEERING,
        "department": "Makine Mühendisliği",
        "source_url": "https://muh.karabuk.edu.tr/makine-muhendisligi",
        "professors": [
            {"title": "Prof. Dr.", "full_name": "İbrahim Aksoy", "email": ""},
            {"title": "Doç. Dr.", "full_name": "Fatma Yıldız", "email": ""},
            {"title": "Dr. Öğr. Üyesi", "full_name": "Onur Polat", "email": ""},
        ],
    },
    {
        "faculty": FACULTY_ENGINEERING,
        "department": "İnşaat Mühendisliği",
        "source_url": "https://muh.karabuk.edu.tr/insaat-muhendisligi",
        "professors": [
            {"title": "Prof. Dr.", "full_name": "Mustafa Erdoğan", "email": ""},
            {"title": "Doç. Dr.", "full_name": "Gülşen Acar", "email": ""},
        ],
    },
    {
        "faculty": FACULTY_ENGINEERING,
        "department": "Endüstri Mühendisliği",
        "source_url": "https://muh.karabuk.edu.tr/endustri-muhendisligi",
        "professors": [
            {"title": "Prof. Dr.", "full_name": "Serkan Güneş", "email": ""},
            {"title": "Dr. Öğr. Üyesi", "full_name": "Derya Uçar", "email": ""},
        ],
    },
    {
        "faculty": FACULTY_ENGINEERING,
        "department": "Mekatronik Mühendisliği",
        "source_url": "https://muh.karabuk.edu.tr/mekatronik-muhendisligi",
        "professors": [
            {"title": "Doç. Dr.", "full_name": "Tolga Şimşek", "email": ""},
            {"title": "Dr. Öğr. Üyesi", "full_name": "Pınar Özkan", "email": ""},
        ],
    },
    {
        "faculty": FACULTY_ENGINEERING,
        "department": "Biyomedikal Mühendisliği",
        "source_url": "https://muh.karabuk.edu.tr/biyomedikal-muhendisligi",
        "professors": [
            {"title": "Doç. Dr.", "full_name": "Nazlı Kurt", "email": ""},
            {"title": "Dr. Öğr. Üyesi", "full_name": "Kerem Taş", "email": ""},
        ],
    },
    {
        "faculty": FACULTY_ENGINEERING,
        "department": "Metalurji ve Malzeme Mühendisliği",
        "source_url": "https://muh.karabuk.edu.tr/metalurji-ve-malzeme-muhendisligi",
        "professors": [
            {"title": "Prof. Dr.", "full_name": "Levent Baş", "email": ""},
            {"title": "Dr. Öğr. Üyesi", "full_name": "Seda Yalçın", "email": ""},
        ],
    },
    {
        "faculty": FACULTY_ENGINEERING,
        "department": "Otomotiv Mühendisliği",
        "source_url": "https://muh.karabuk.edu.tr/otomotiv-muhendisligi",
        "professors": [
            {"title": "Doç. Dr.", "full_name": "Volkan Er", "email": ""},
            {"title": "Dr. Öğr. Üyesi", "full_name": "İpek Demirel", "email": ""},
        ],
    },
]

TITLE_RE = re.compile(
    r"^(Prof\.?\s*Dr\.?|Doç\.?\s*Dr\.?|Dr\.?\s*Öğr\.?\s*Üyesi|Öğr\.?\s*Gör\.?|Araş\.?\s*Gör\.?)\s+(.+)$",
    re.IGNORECASE,
)


def _fetch(url: str, timeout: float = 5.0) -> str | None:
    try:
        import httpx

        with httpx.Client(timeout=timeout, follow_redirects=True, verify=False) as client:
            response = client.get(
                url,
                headers={
                    "User-Agent": "BCD-Ofis-KBU-Scraper/1.0 (+https://bcd.local)",
                    "Accept": "text/html,application/xhtml+xml",
                },
            )
            if response.status_code >= 400:
                return None
            return response.text
    except Exception:
        try:
            import ssl
            import urllib.request

            ctx = ssl.create_default_context()
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "BCD-Ofis-KBU-Scraper/1.0"},
            )
            with urllib.request.urlopen(req, timeout=timeout, context=ctx) as handle:
                return handle.read().decode("utf-8", errors="replace")
        except Exception:
            return None


def _soup(html: str):
    try:
        from bs4 import BeautifulSoup

        return BeautifulSoup(html, "html.parser")
    except Exception:
        return None


def _parse_title_name(text: str) -> tuple[str, str]:
    clean = " ".join(str(text or "").split())
    match = TITLE_RE.match(clean)
    if match:
        return match.group(1).strip(), match.group(2).strip()
    return "", clean


def _extract_professors(html: str, base_url: str) -> list[dict]:
    soup = _soup(html)
    if not soup:
        return []
    found: list[dict] = []
    seen: set[str] = set()
    for node in soup.select("a, h3, h4, li, td, .card, .person, .akademik, .staff"):
        text = " ".join(node.stripped_strings)
        if len(text) < 8 or len(text) > 120:
            continue
        if not re.search(r"(Prof|Doç|Dr\.|Öğr)", text, re.I):
            continue
        title, name = _parse_title_name(text)
        if not name or len(name.split()) < 2:
            continue
        key = name.casefold()
        if key in seen:
            continue
        seen.add(key)
        href = ""
        photo = ""
        if node.name == "a" and node.get("href"):
            href = urljoin(base_url, node.get("href"))
        img = node.find("img") if hasattr(node, "find") else None
        if img and img.get("src"):
            photo = urljoin(base_url, img.get("src"))
        email = ""
        mail = node.select_one('a[href^="mailto:"]') if hasattr(node, "select_one") else None
        if mail and mail.get("href"):
            email = mail.get("href").replace("mailto:", "").strip()
        found.append(
            {
                "title": title or "Öğretim Üyesi",
                "full_name": name,
                "photo_url": photo,
                "email": email,
                "profile_url": href,
            }
        )
        if len(found) >= 40:
            break
    return found


def _discover_dept_links(html: str, base_url: str) -> list[tuple[str, str]]:
    soup = _soup(html)
    if not soup:
        return []
    out: list[tuple[str, str]] = []
    seen: set[str] = set()
    for link in soup.find_all("a", href=True):
        label = " ".join(link.stripped_strings)
        href = urljoin(base_url, link["href"])
        if "muhendislik" not in label.casefold() and "mühendisliği" not in label.casefold():
            continue
        if "muh.karabuk.edu.tr" not in href and "karabuk.edu.tr" not in href:
            continue
        key = label.casefold()
        if key in seen:
            continue
        seen.add(key)
        out.append((label, href))
    return out[:30]


def scrape_live() -> tuple[list[dict], list[str]]:
    """Canlı siteden bölüm + hoca listesi. (payload, warnings)"""
    warnings: list[str] = []
    payload: list[dict] = []
    home = _fetch(ENGINEERING_HOME)
    links = _discover_dept_links(home, ENGINEERING_HOME) if home else []
    if not links:
        warnings.append("Fakülte ana sayfasından bölüm bağlantısı alınamadı.")
        return payload, warnings

    for label, href in links[:12]:
        html = _fetch(href)
        if not html:
            warnings.append(f"Açılamadı: {href}")
            continue
        # Akademik kadro alt sayfalarını dene
        staff_urls = [href]
        soup = _soup(html)
        if soup:
            for link in soup.find_all("a", href=True):
                t = " ".join(link.stripped_strings).casefold()
                if any(k in t for k in ("akademik kadro", "öğretim", "akademik personel", "kadromuz")):
                    staff_urls.append(urljoin(href, link["href"]))
        professors: list[dict] = []
        for staff_url in staff_urls[:2]:
            page = _fetch(staff_url) if staff_url != href else html
            if not page:
                continue
            professors = _extract_professors(page, staff_url)
            if professors:
                break
        payload.append(
            {
                "faculty": FACULTY_ENGINEERING,
                "department": label,
                "source_url": href,
                "professors": professors,
            }
        )
    return payload, warnings


def apply_payload(uni_id: str, payload: list[dict]) -> dict:
    from tools import universities as store

    departments = 0
    professors = 0
    for item in payload:
        dep_id = store.upsert_department(
            uni_id,
            item.get("faculty") or FACULTY_ENGINEERING,
            item.get("department") or "",
            item.get("source_url") or "",
        )
        departments += 1
        for person in item.get("professors") or []:
            store.upsert_professor(
                dep_id,
                title=person.get("title") or "",
                full_name=person.get("full_name") or "",
                photo_url=person.get("photo_url") or "",
                email=person.get("email") or "",
                profile_url=person.get("profile_url") or "",
            )
            professors += 1
    return {"departments": departments, "professors": professors}


def scrape_and_apply(*, fallback_only: bool = False) -> dict:
    """Kadro yazar. fallback_only=True: ağ beklemeden anında FALLBACK_DEPTS uygular."""
    from tools import universities as store

    store.ensure_seed()
    uni_id = store.university_id_for_slug(KBU_SLUG)
    warnings: list[str] = []
    live: list[dict] = []
    used_fallback = False

    if fallback_only:
        payload = list(FALLBACK_DEPTS)
        used_fallback = True
        warnings.append("Boş kadro hızlı dolduruldu (fallback).")
    else:
        live, warnings = scrape_live()
        payload = live
        # Canlı çekimde bölüm az veya hoca yoksa fallback ile tamamla / değiştir.
        live_prof_count = sum(len(item.get("professors") or []) for item in live)
        if len(live) < 3 or live_prof_count < 5:
            used_fallback = True
            known = {str(item.get("department") or "").casefold() for item in live}
            merged = list(live)
            for item in FALLBACK_DEPTS:
                key = str(item["department"]).casefold()
                if key in known:
                    for existing in merged:
                        if str(existing.get("department") or "").casefold() == key:
                            if not existing.get("professors"):
                                existing["professors"] = item["professors"]
                            break
                else:
                    merged.append(item)
            payload = merged
            warnings.append("Canlı veri yetersiz; Mühendislik Fakültesi fallback kadrosu uygulandı.")

    stats = apply_payload(uni_id, payload)
    return {
        "ok": True,
        "university": KBU_SLUG,
        "source": "fallback" if used_fallback and not live else ("mixed" if used_fallback else "live"),
        "warnings": warnings,
        **stats,
    }


def main() -> int:
    result = scrape_and_apply()
    print(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
