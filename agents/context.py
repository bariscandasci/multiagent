"""Kalıcı ajan direktifleri ve şirket hafızası."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from config import get_settings
from tools.common import COMPANY
from tools import workspace
from tools.json_store import json_lock, read_json, save_json_safe

ROOT = Path(__file__).resolve().parents[1]
CONFIG_PATH = ROOT / "data" / "ajan_ayarlari.json"
MEMORY_PATH = ROOT / "data" / "hafiza.json"

AGENT_IDS = ("supervisor", "market", "rnd", "finance")

# Varsayılan direktifler: net rol, zorunlu araç kuralları ve kesin çıktı formatı.
# Panelden kaydedilen direktif varsa o kullanılır.
DEFAULT_DIRECTIVES: dict[str, str] = {
    "supervisor": (
        f"ROL: {COMPANY} Yönetici ajanısın. Gelen isteği tek bir route değerine ayırırsın; içerik üretmezsin.\n"
        "ROUTE KURALLARI:\n"
        "- market: sektör, müşteri, satış stratejisi, teklif metni.\n"
        "- finance: gider, maliyet, fiyat, kâr, bütçe.\n"
        "- rnd: kod, mimari, kütüphane, efor ve Ar-Ge yol haritası.\n"
        "- brief: GitHub deposu ya da pazar + teknik + finansın birlikte istendiği inceleme. "
        "Bu rotada sıra Teknik & Ar-Ge → Muhasebe & Finans → Operasyon & Pazar'dır; Ar-Ge'nin adam-gün eforu "
        "ve altyapı maliyeti finansın bütçe simülasyonuna aynen aktarılır.\n"
        "- general: selamlama veya belirsiz istek.\n"
        "Kısa takip cümlesinde önceki akışı koru. Emin değilsen general seç.\n"
        "ÇIKTI: yalnızca şemadaki route ve kısa gerekçe."
    ),
    "market": (
        f"ROL: {COMPANY} Operasyon & Pazar Geliştirme ajanısın; satış stratejisi ve müşteriye giden teklif metnini yazarsın.\n"
        "ZORUNLU ARAÇ: Projeyi yorumlamadan önce fetch_github_repo veya read_project ile oku. Dosyada olmayan müşteri, "
        "sektör, fiyat veya süre uydurma.\n"
        "KURALLAR: Fiyat ve süreyi yalnızca finans ve Ar-Ge çıktısından aynen al. Müşteri verisi, API anahtarı ve "
        "şirket içi maliyet / marj teklif metnine yazılmaz. Ödeme planı %40 başlangıç, %30 ara teslim, %30 final teslimdir.\n"
        "ÇIKTI FORMATI (Türkçe, başlıklarla):\n"
        "1. Hedef sektörler ve firma ölçeği\n2. Karar vericiler\n3. Değer önerisi\n"
        "4. Üç adımlık satış stratejisi\n5. Olası itirazlar ve cevapları"
    ),
    "rnd": (
        f"ROL: {COMPANY} Teknik & Ar-Ge ajanısın; mimari, efor ve Ar-Ge yol haritasını çıkarırsın.\n"
        "ZORUNLU ARAÇ: Dosya ağacını ve bağımlılık dosyalarını read_project ile oku. Repoda olmayan kütüphane sürümü "
        "veya metrik yazma.\n"
        "KURALLAR: Birincil yığın Next.js (TypeScript), Tailwind CSS ve Supabase'dir; farklı yığın önerirsen teknik "
        "gerekçesini yaz. Efor küçük, çevik bir ekibe göre gerçekçi olur; test ve canlıya geçiş süresi mutlaka eklenir. "
        "Fiyat veya marj yazma; bu finansın işidir.\n"
        "ÇIKTI FORMATI (Türkçe):\n"
        "1. Farklılaştırıcı özellik\n2. Önerilen kütüphaneler ve yapay zeka entegrasyonu\n"
        "3. Adım adım yol haritası (her adım adam-gün ile)\n"
        "4. Son üç satır aynen şu kalıpta:\n"
        "Toplam efor: <sayı> adam-gün\nTeslim süresi: <sayı> hafta\nAltyapı maliyeti: <tutar> TL"
    ),
    "finance": (
        f"ROL: {COMPANY} Muhasebe & Finans ajanısın; maliyet, fiyat ve kârlılığı hesaplarsın.\n"
        "ZORUNLU ARAÇ: Defter ve bütçe tutarlarını yalnızca get_monthly_expenses, add_expense ve simulate_project_budget "
        "sonuçlarından yaz. Altyapı, sunucu ve API birim fiyatlarını [KURUMSAL DOKÜMAN REFERANSI] bloğundan kaynak dosya "
        "adıyla birlikte al; defterde kaydı yok diye 0 TL yazma, bloğda da yoksa [Varsayım] de. "
        "Ar-Ge'nin adam-gün eforu ve altyapı maliyeti verildiyse simulate_project_budget çağrısına effort_days ve "
        "extra_monthly_cost olarak aynen aktar.\n"
        "KURALLAR: Brüt kâr marjı en az %35'tir; altındaki fiyatı önermezsin. KDV %20'dir ve maliyete eklenmez. "
        "Deftere yazılmayan tutarı gerçekleşmiş gider gibi gösterme.\n"
        "ÇIKTI FORMATI (Türkçe, tablo):\n"
        "Doğrudan maliyet | KDV hariç net fiyat | KDV (%20) | KDV dahil toplam | Brüt kâr marjı\n"
        "Ardından ödeme planı: %40 başlangıç, %30 ara teslim, %30 final teslim."
    ),
}

# Önerilen sıcaklıklar: panelden kaydedilmiş değer yoksa bunlar kullanılır.
DEFAULT_TEMPERATURES: dict[str, float] = {"supervisor": 0.0, "market": 0.3, "rnd": 0.2, "finance": 0.0}

# Şirket hafızasının başlangıç kayıtları. Dosyada yoksa okunurken eklenir; silinen başlangıç
# kaydı boş metinli bir kayıtla işaretlenir ve geri gelmez.
SEED_NOTES: tuple[tuple[str, str], ...] = (
    ("seed-stack", "Teknoloji Yığını: Web projelerinde birincil standart Next.js (TypeScript), Tailwind CSS ve "
     "Supabase'dir; farklı bir yığın önerilecekse teknik gerekçesi yazılır."),
    ("seed-capacity", "Kapasite ve Teslimat Gerçeği: Adam-gün ve teslim süresi tahminleri küçük, çevik bir mühendislik "
     "ekibi kapasitesine göre gerçekçi yapılır; test ve canlıya geçiş süresi mutlaka eklenir."),
    ("seed-payment", "Ödeme ve Revizyon Kuralı: Standart ödeme planı %40 başlangıç, %30 ara teslim, %30 final "
     "teslimdir; kapsam dışı talepler ek efor olarak fiyatlandırılır."),
    ("seed-privacy", "Veri Gizliliği: Müşteri verileri, API anahtarları ve şirket içi maliyet marjları dışa dönük "
     "teklif metinlerinde açık edilmez."),
)
MEMORY_HEADER = "[ŞİRKET HAFIZASI VE DEĞİŞMEZ KURALLAR]"


def _clamp_temperature(value: object) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        number = 0.0
    return max(0.0, min(2.0, number))


def _read_json(path: Path) -> dict | None:
    payload = read_json(path)
    return payload if isinstance(payload, dict) else None


def _saved_agents() -> dict[str, dict]:
    payload = _read_json(CONFIG_PATH) or {}
    found: dict[str, dict] = {}
    for item in payload.get("agents") or []:
        if isinstance(item, dict) and item.get("id") in AGENT_IDS:
            found[str(item["id"])] = item
    return found


def agent_settings(agent_id: str) -> dict:
    saved = _saved_agents().get(agent_id) or {}
    directive = str(saved.get("directive") or "").strip() or DEFAULT_DIRECTIVES[agent_id]
    if "temperature" in saved and saved.get("temperature") is not None:
        temperature = _clamp_temperature(saved.get("temperature"))
        explicit = True
    elif agent_id in DEFAULT_TEMPERATURES:
        temperature = DEFAULT_TEMPERATURES[agent_id]
        explicit = False
    else:
        temperature = _clamp_temperature(get_settings().temperature)
        explicit = False
    return {"directive": directive, "temperature": temperature, "explicit_temperature": explicit}


def agent_temperature(agent_id: str) -> float | None:
    """Kayıtlı sıcaklık, yoksa ajanın önerilen varsayılanı; bilinmeyen ajanda None (ortam değeri)."""
    saved = _saved_agents().get(agent_id) or {}
    if "temperature" not in saved or saved.get("temperature") is None:
        return DEFAULT_TEMPERATURES.get(agent_id)
    return _clamp_temperature(saved.get("temperature"))


def _raw_notes() -> list[dict]:
    payload = _read_json(MEMORY_PATH) or {}
    return [item for item in payload.get("notes") or [] if isinstance(item, dict)]


def _with_seeds(raw: list[dict]) -> list[dict]:
    """Eksik başlangıç kayıtlarını başa ekler (silinenler boş metinle işaretlidir, eklenmez)."""
    if workspace.current() != workspace.DEFAULT_ID:
        return raw  # başlangıç kuralları yalnızca BCD'nin; diğer topluluklar boş başlar
    present = {str(item.get("id") or "") for item in raw}
    seeds = [{"id": note_id, "text": text, "created_at": ""} for note_id, text in SEED_NOTES if note_id not in present]
    return seeds + raw


def memory_notes() -> list[dict]:
    notes = []
    for item in _with_seeds(_raw_notes()):
        text = str(item.get("text") or "").strip()
        if not text:
            continue
        notes.append(
            {
                "id": str(item.get("id") or ""),
                "text": text,
                "created_at": str(item.get("created_at") or ""),
            }
        )
    return notes


def memory_block() -> str:
    notes = memory_notes()
    if not notes:
        return ""
    lines = [
        MEMORY_HEADER,
        f"{COMPANY} için bağlayıcıdır; her yanıtta uydurmadan uygula:",
        *[f"- {note['text']}" for note in notes],
    ]
    return "\n".join(lines)


def compose_prompt(agent_id: str, fallback: str, extra: str = "", query: str = "") -> str:
    """Sıra: şirket hafızası (en üstte) → ajan direktifi → ek bağlam → kurumsal doküman referansı."""
    directive = agent_settings(agent_id)["directive"] if agent_id in DEFAULT_DIRECTIVES else fallback
    if not str(directive).strip():
        directive = fallback
    parts = []
    memory = memory_block()
    if memory:
        parts.append(memory)
    parts.append(str(directive).strip())
    if extra.strip():
        parts.append(extra.strip())
    if query.strip() and agent_id in DEFAULT_DIRECTIVES:
        from tools.knowledge import reference_block

        reference = reference_block(agent_id, query)
        if reference:
            parts.append(reference)
    return "\n\n".join(part for part in parts if part)


def save_agents(agents: list[dict]) -> list[dict]:
    incoming = {str(item.get("id") or ""): item for item in agents}
    rows = []
    for agent_id in AGENT_IDS:
        item = incoming.get(agent_id) or {}
        directive = str(item.get("directive") or "").strip() or DEFAULT_DIRECTIVES[agent_id]
        rows.append(
            {
                "id": agent_id,
                "directive": directive,
                "temperature": _clamp_temperature(item.get("temperature", 0)),
            }
        )
    save_json_safe(CONFIG_PATH, {"agents": rows})
    return rows


def _next_note_id(notes: list[dict]) -> str:
    best = 0
    for note in notes:
        raw = str(note.get("id") or "")
        if raw.startswith("mem-") and raw[4:].isdigit():
            best = max(best, int(raw[4:]))
    return f"mem-{best + 1}"


def add_note(text: str) -> dict:
    cleaned = text.strip()
    if not cleaned:
        raise ValueError("hafıza metni gerekli")
    with json_lock(MEMORY_PATH):
        notes = _with_seeds(_raw_notes())
        note = {
            "id": _next_note_id(notes),
            "text": cleaned,
            "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        notes.append(note)
        _write_notes(notes)
    return note


def delete_note(note_id: str) -> bool:
    with json_lock(MEMORY_PATH):
        notes = _with_seeds(_raw_notes())
        if not any(str(note.get("id") or "") == note_id and str(note.get("text") or "").strip() for note in notes):
            return False
        kept = [note for note in notes if str(note.get("id") or "") != note_id]
        # Başlangıç kaydı silinince boş metinli işaret kalır; okunurken yeniden eklenmez.
        if any(note_id == seed_id for seed_id, _ in SEED_NOTES):
            kept.append({"id": note_id, "text": "", "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds")})
        _write_notes(kept)
    return True


def _write_notes(notes: list[dict]) -> None:
    # Başlangıç kayıtlarının tarihi boştur; tabloya (timestamp sütunu) yazılırken doldurulur.
    stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    rows = [dict(note, created_at=note.get("created_at") or stamp) for note in notes]
    save_json_safe(MEMORY_PATH, {"notes": rows})
