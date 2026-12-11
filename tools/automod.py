"""AutoMod: küfür filtresi, spam / yavaş mod, bağlantı engeli ve yeni üye doğrulaması.

Ayarlar topluluk belgesinde (`doc["automod"]`) durur; kontrol, mesaj kanala yazılmadan önce sunucuda yapılır.
Yetkililer (sunucu ayarları veya mesaj silme yetkisi olanlar) muaftır.
"""

from __future__ import annotations

import re
import time
from datetime import datetime, timezone
from typing import Any

from tools.communities import can, load, member_role

# Yerleşik kısa küfür listesi; sunucu kendi kelimelerini de ekler.
BUILTIN_WORDS = ("amk", "aq", "siktir", "orospu", "piç", "yarrak", "sikik", "ananı")
URL_RE = re.compile(r"(https?://|www\.|discord\.gg/|\b[\w-]+\.(?:com|net|org|gg|io|me|tr|co|xyz)\b/?)", re.IGNORECASE)
BURST_COUNT, BURST_WINDOW = 5, 8.0
REPEAT_COUNT, REPEAT_WINDOW = 3, 30.0
NEW_MEMBER_SECONDS = 300

_recent: dict[tuple[str, str], list[float]] = {}
_texts: dict[tuple[str, str], list[tuple[float, str]]] = {}
_last_send: dict[tuple[str, str], float] = {}


def reset() -> None:
    _recent.clear()
    _texts.clear()
    _last_send.clear()


def _norm(text: str) -> str:
    return str(text or "").replace("İ", "i").replace("I", "ı").lower()


def _word_re(words: list[str]) -> re.Pattern[str] | None:
    parts = [re.escape(_norm(word)) for word in words if word]
    if not parts:
        return None
    return re.compile(r"(?<!\w)(?:" + "|".join(parts) + r")(?!\w)", re.IGNORECASE)


def _joined_seconds(doc: dict, username: str) -> float | None:
    entry = next((item for item in doc.get("members", []) if str(item.get("username") or "").casefold() == username.casefold()), None)
    raw = str((entry or {}).get("joined_at") or "")
    if not raw:
        return None
    try:
        moment = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return (datetime.now(timezone.utc) - moment).total_seconds()


def check(community_id: str, username: str, role: str, channel: str, text: str, has_attachments: bool = False) -> dict[str, Any] | None:
    """None = serbest. Aksi halde {verdict: block|censor, rule, reason[, text]}."""
    doc = load(community_id)
    if doc is None or not username:
        return None
    account = {"username": username, "role": role}
    if member_role(doc, account) is None or can(doc, account, "manage_server") or can(doc, account, "delete_messages"):
        return None
    cfg = doc.get("automod") or {}
    plain = str(text or "")
    rich = plain.startswith(("gif:", "sticker:"))  # GIF / çıkartma seçici mesajları bağlantı sayılmaz
    now = time.time()

    mode = cfg.get("verification", "none")
    if mode == "low":
        from api.auth import find_user

        if not (find_user(username) or {}).get("email_verified"):
            return {"verdict": "block", "rule": "verification", "reason": "Yazmak için e-posta adresinizi doğrulayın."}
    elif mode == "medium":
        age = _joined_seconds(doc, username)
        if age is not None and age < NEW_MEMBER_SECONDS:
            left = int((NEW_MEMBER_SECONDS - age) // 60) + 1
            return {"verdict": "block", "rule": "verification", "reason": f"Yeni üye doğrulaması: {left} dk sonra yazabilirsiniz."}

    if (cfg.get("links") or {}).get("enabled") and not rich and URL_RE.search(plain):
        return {"verdict": "block", "rule": "links", "reason": "Bu sunucuda harici ve davet bağlantıları engelli."}

    spam = cfg.get("spam") or {}
    if spam.get("enabled"):
        key = (community_id, username.casefold())
        stamps = [stamp for stamp in _recent.get(key, []) if now - stamp < BURST_WINDOW] + [now]
        _recent[key] = stamps
        texts = [(stamp, body) for stamp, body in _texts.get(key, []) if now - stamp < REPEAT_WINDOW] + [(now, plain.strip().casefold())]
        _texts[key] = texts
        if len(stamps) > BURST_COUNT:
            return {"verdict": "block", "rule": "spam", "reason": "Çok hızlı mesaj gönderiyorsunuz, biraz yavaşlayın."}
        if plain.strip() and sum(1 for _, body in texts if body == plain.strip().casefold()) >= REPEAT_COUNT:
            return {"verdict": "block", "rule": "spam", "reason": "Aynı mesajı tekrar tekrar gönderemezsiniz."}
        slow = int(spam.get("slowmode") or 0)
        if slow > 0:
            last = _last_send.get((channel, username.casefold()), 0.0)
            if now - last < slow:
                return {"verdict": "block", "rule": "spam", "reason": f"Yavaş mod: {int(slow - (now - last)) + 1} sn sonra yazabilirsiniz."}

    prof = cfg.get("profanity") or {}
    if prof.get("enabled") and plain and not rich:
        pattern = _word_re(list(BUILTIN_WORDS) + list(prof.get("words") or []))
        if pattern and pattern.search(_norm(plain)):
            if prof.get("action") == "censor":
                lowered = _norm(plain)
                censored = list(plain)
                for match in pattern.finditer(lowered):
                    for i in range(match.start(), min(match.end(), len(censored))):
                        censored[i] = "*"
                _stamp_send(spam, channel, username, now)  # sansürlü mesaj gider: yavaş mod sayacı işler
                return {"verdict": "censor", "rule": "profanity", "reason": "Uygunsuz ifade sansürlendi.", "text": "".join(censored)}
            return {"verdict": "block", "rule": "profanity", "reason": "Mesajınız yasaklı ifade içerdiği için engellendi."}
    _stamp_send(spam, channel, username, now)
    return None


def _stamp_send(spam: dict, channel: str, username: str, now: float) -> None:
    """Yavaş mod sayacı yalnız gerçekten giden mesajlarda ilerler (engellenen mesaj bekleme süresi yaratmaz)."""
    if spam.get("enabled") and int(spam.get("slowmode") or 0) > 0:
        _last_send[(channel, username.casefold())] = now
