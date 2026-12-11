"""Berber Randevu botu: randevu kayıtları (topluluk başına JSON belge), müsaitlik ve durum akışı.

Durumlar: pending (Beklemede) -> approved (Onaylandı) | rejected (Reddedildi);
approved -> completed (Tamamlandı) | cancelled (İptal). Onaylı/tamamlanmış randevular saati "Dolu" yapar;
reddedilen ve iptal edilen saat yeniden müsait olur. Telefon ve oda numarası zorunludur.
"""

from __future__ import annotations

import secrets
import time
from datetime import date as _date, datetime, timedelta
from pathlib import Path
from typing import Any

from tools.json_store import json_lock, read_json, save_json_safe

ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / "data" / "barber"

OPEN_MINUTES = 9 * 60       # 09:00
CLOSE_MINUTES = 20 * 60     # 20:00
STEP_MINUTES = 30
SERVICES = ["Saç Kesimi", "Sakal", "Saç + Sakal"]
DAYS_AHEAD = 7
MAX_PENDING_PER_USER = 3
STATUSES = ("pending", "approved", "rejected", "completed", "cancelled")
BLOCKING = ("approved", "completed")  # onaylı: saati kesin dolu tutar
SLOT_HOLD = ("pending",) + BLOCKING  # bekleyen talep de berber karar verene dek saati tutar; Reddet / iptal saati serbest bırakır
PHONE_MIN_DIGITS = 7


class BarberError(Exception):
    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _now() -> datetime:
    try:
        from zoneinfo import ZoneInfo

        return datetime.now(ZoneInfo("Europe/Istanbul")).replace(tzinfo=None)
    except Exception:  # noqa: BLE001 — tzdata yoksa yerel saat
        return datetime.now()


def slot_times() -> list[str]:
    return [f"{m // 60:02d}:{m % 60:02d}" for m in range(OPEN_MINUTES, CLOSE_MINUTES, STEP_MINUTES)]


def allowed_dates() -> list[str]:
    today = _now().date()
    return [(today + timedelta(days=offset)).isoformat() for offset in range(DAYS_AHEAD + 1)]


def config() -> dict[str, Any]:
    return {"services": SERVICES, "slots": slot_times(), "dates": allowed_dates(), "step": STEP_MINUTES, "today": _now().date().isoformat(), "now": _now().strftime("%H:%M")}


def _path(community_id: str) -> Path:
    return DIR / f"{community_id}.json"


def _load(community_id: str) -> dict[str, Any]:
    data = read_json(_path(community_id))
    if not isinstance(data, dict):
        data = {}
    rows = data.get("appointments")
    data["appointments"] = [row for row in rows if isinstance(row, dict) and row.get("id")] if isinstance(rows, list) else []
    return data


def _save(community_id: str, data: dict[str, Any]) -> None:
    DIR.mkdir(parents=True, exist_ok=True)
    save_json_safe(_path(community_id), data)


def public(row: dict[str, Any], *, full: bool) -> dict[str, Any]:
    """Herkese açık alanlar; not yalnız berbere ve randevu sahibine gider."""
    out = {key: row.get(key) for key in ("id", "customer", "display", "date", "time", "service", "status", "channel", "mid", "decided_by", "decided_at", "reason")}
    if full:
        out["note"] = row.get("note") or ""
        out["phone"] = row.get("phone") or ""
        out["room"] = row.get("room") or ""
    return out


def slot_view(row: dict[str, Any]) -> dict[str, Any]:
    """Başka müşterilere giden kimliksiz görünüm: yalnız saatin dolu olduğu."""
    return {"id": row.get("id"), "date": row.get("date"), "time": row.get("time"), "status": row.get("status"), "channel": row.get("channel")}


def withdraw(community_id: str, appt_id: str, username: str) -> dict[str, Any]:
    """Müşteri kendi bekleyen / onaylı randevusunu iptal eder; saat yeniden müsait olur."""
    with json_lock(_path(community_id)):
        data = _load(community_id)
        row = next((r for r in data["appointments"] if r.get("id") == appt_id), None)
        if row is None or str(row.get("customer") or "").casefold() != str(username or "").casefold():
            raise BarberError(404, "Randevu bulunamadı.")
        if row.get("status") not in ("pending", "approved"):
            raise BarberError(409, "Bu randevu artık iptal edilemez.")
        row["status"] = "cancelled"
        row["decided_by"] = username
        row["decided_at"] = time.time()
        _save(community_id, data)
        return dict(row)


def _past(day: str, hhmm: str) -> bool:
    try:
        slot = datetime.strptime(f"{day} {hhmm}", "%Y-%m-%d %H:%M")
    except ValueError:
        return True
    return slot <= _now()


def list_for(community_id: str, username: str, manager: bool) -> list[dict[str, Any]]:
    """Berber: güncel tüm randevular. Müşteri: kendi randevuları + onaylı (dolu) saatler."""
    today = _now().date().isoformat()
    me = str(username or "").casefold()
    rows = []
    for row in _load(community_id)["appointments"]:
        mine = str(row.get("customer") or "").casefold() == me
        # Bekleyen talep, tarihi geçmiş olsa bile kaybolmaz: berber karar verene (Onayla / Reddet) ya da müşteri iptal edene dek listelenir.
        past = str(row.get("date") or "") < today
        if past and not (row.get("status") == "pending" and (manager or mine)):
            continue  # geçmiş kayıtlar düşer; yalnız berber ve sahibi için bekleyen talep kalır
        if manager or mine:
            rows.append(public(row, full=True))
        elif row.get("status") in SLOT_HOLD:
            rows.append(slot_view(row))  # başkasının tuttuğu saat: yalnız tarih/saat, kimlik yok
    rows.sort(key=lambda r: (r.get("date") or "", r.get("time") or ""))
    return rows


def clean_phone(value: str) -> str:
    text = " ".join(str(value or "").split())
    digits = sum(ch.isdigit() for ch in text)
    if not text or digits < PHONE_MIN_DIGITS or len(text) > 20 or any(not (ch.isdigit() or ch in "+()- ") for ch in text):
        raise BarberError(400, "Geçerli bir telefon numarası girin.")
    return text


def clean_room(value: str) -> str:
    text = " ".join(str(value or "").split())
    if not text or len(text) > 12 or any(not (ch.isalnum() or ch in "-/. ") for ch in text):
        raise BarberError(400, "Oda numarası zorunludur (en fazla 12 karakter).")
    return text


def create(community_id: str, customer: str, display: str, day: str, hhmm: str, service: str, note: str, channel: str, phone: str = "", room: str = "") -> dict[str, Any]:
    phone = clean_phone(phone)
    room = clean_room(room)
    if day not in allowed_dates():
        raise BarberError(400, "Tarih seçilebilir aralıkta değil.")
    if hhmm not in slot_times():
        raise BarberError(400, "Geçersiz saat.")
    if service not in SERVICES:
        raise BarberError(400, "Geçersiz hizmet.")
    if _past(day, hhmm):
        raise BarberError(400, "Geçmiş bir saat seçilemez.")
    with json_lock(_path(community_id)):
        data = _load(community_id)
        rows = data["appointments"]
        mine = [r for r in rows if str(r.get("customer") or "").casefold() == customer.casefold()]
        if any(r.get("date") == day and r.get("time") == hhmm and r.get("status") == "pending" for r in mine):
            raise BarberError(409, "Bu saat için zaten bekleyen talebiniz var.")
        if any(r.get("date") == day and r.get("time") == hhmm and r.get("status") in SLOT_HOLD for r in rows):
            raise BarberError(409, "Bu saat dolu ya da başka bir talep onay bekliyor.")
        if sum(1 for r in mine if r.get("status") == "pending") >= MAX_PENDING_PER_USER:
            raise BarberError(429, f"En fazla {MAX_PENDING_PER_USER} bekleyen talebiniz olabilir.")
        row = {
            "id": secrets.token_hex(6), "customer": customer, "display": (display or customer)[:48],
            "date": day, "time": hhmm, "service": service, "note": str(note or "").strip()[:200], "phone": phone, "room": room,
            "status": "pending", "channel": channel, "mid": "", "created_at": time.time(),
        }
        rows.append(row)
        _save(community_id, data)
    return row


def pending_count(community_id: str) -> int:
    """Karar bekleyen talep sayısı (berber / yönetici rozeti için); tarihi geçmiş olanlar dahil."""
    return sum(1 for row in _load(community_id)["appointments"] if row.get("status") == "pending")


def attach_message(community_id: str, appt_id: str, mid: str) -> None:
    with json_lock(_path(community_id)):
        data = _load(community_id)
        for row in data["appointments"]:
            if row.get("id") == appt_id:
                row["mid"] = mid
        _save(community_id, data)


def decide(community_id: str, appt_id: str, decision: str, by: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Onay / red. Onayda aynı saatteki diğer bekleyen talepler otomatik reddedilir (ikinci döner liste)."""
    if decision not in ("approve", "reject", "complete", "cancel"):
        raise BarberError(400, "Geçersiz karar.")
    auto_rejected: list[dict[str, Any]] = []
    with json_lock(_path(community_id)):
        data = _load(community_id)
        rows = data["appointments"]
        row = next((r for r in rows if r.get("id") == appt_id), None)
        if row is None:
            raise BarberError(404, "Randevu bulunamadı.")
        stamp = time.time()
        if decision in ("complete", "cancel"):
            if row.get("status") != "approved":
                raise BarberError(409, "Yalnız onaylı randevu tamamlanır ya da iptal edilir.")
            row["status"] = "completed" if decision == "complete" else "cancelled"
            row["decided_by"] = by
            row["decided_at"] = stamp
            _save(community_id, data)
            return dict(row), auto_rejected
        if row.get("status") != "pending":
            raise BarberError(409, "Bu talep zaten sonuçlanmış.")
        if decision == "approve":
            if any(r is not row and r.get("date") == row["date"] and r.get("time") == row["time"] and r.get("status") in BLOCKING for r in rows):
                raise BarberError(409, "Bu saat başka bir randevu için dolu.")
            row["status"] = "approved"
            for other in rows:
                if other is not row and other.get("status") == "pending" and other.get("date") == row["date"] and other.get("time") == row["time"]:
                    other.update(status="rejected", decided_by=by, decided_at=stamp, reason="Saat doldu")
                    auto_rejected.append(dict(other))
        else:
            row["status"] = "rejected"
        row["decided_by"] = by
        row["decided_at"] = stamp
        _save(community_id, data)
        return dict(row), auto_rejected


def get(community_id: str, appt_id: str) -> dict[str, Any] | None:
    return next((r for r in _load(community_id)["appointments"] if r.get("id") == appt_id), None)


def format_when(day: str, hhmm: str) -> str:
    try:
        parsed = _date.fromisoformat(day)
        names = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"]
        return f"{parsed.day:02d}.{parsed.month:02d}.{parsed.year} {names[parsed.weekday()]} {hhmm}"
    except ValueError:
        return f"{day} {hhmm}"
