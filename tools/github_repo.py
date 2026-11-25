"""Kayıtlı deponun kodundan iş özetini çıkarır."""

from __future__ import annotations

import base64
import logging
from urllib.parse import quote

from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel, Field

from config import describe_llm_error, get_chat_model, get_settings
from tools.github_tools import GithubError, _get_json, load_project, save_project

logger = logging.getLogger(__name__)

SUMMARY_MODEL = "gemini-2.5-flash-lite"
ENTRY_FILES = ("server.py", "app.js", "index.html", "candidates.js", "Code.gs")
SOURCE_SUFFIXES = (".py", ".js", ".gs", ".html", ".ts", ".tsx", ".jsx")
SKIP_PARTS = ("node_modules/", "assets/", ".claude/", "vendor/", "dist/")
SKIP_SUFFIXES = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico", ".json", ".map", ".woff")
FILE_CHARS = 2200
BUNDLE_CHARS = 14000
READ_ORDER = ("index.html", "app.js", "candidates.js", "Code.gs", "server.py")

SUMMARY_PROMPT = (
    "BCD TECHNOLOGIES için bir yazılım deposunu okuyorsun. "
    "Yalnızca verilen README ve kod parçalarına dayan. "
    "aciklama: kartta görünecek tek cümle; projenin ne iş yaptığını söylesin. "
    "is_ozeti: 2-3 cümle; hangi problemi çözdüğünü de yaz. "
    "hedef_kitle: kime ve hangi sektöre hizmet ettiği. Kodda yoksa 'Kodda belirtilmedi' yaz. "
    "temel_ozellikler: koddan görülen ana yetenekler ve veri kaynakları. "
    "ticari_konumlandirma: şu dört paketten yalnızca birinin adını ve en fazla bir cümle gerekçe yaz: "
    "Kurumsal Web ve Operasyon Paneli; "
    "İK ve Saha Veri Analizi / Haritalama Sistemi; "
    "Özel Yapay Zeka ve Çoklu Ajan Otomasyonu; "
    "Uçtan Uca Özel Kurumsal Yazılım. "
    "Kod kişi, saha, harita veya aday eşleştirme içeriyorsa paket adı "
    "'İK ve Saha Veri Analizi / Haritalama Sistemi' olsun. "
    "Sayfa başlığı ve modül yorumu ürünün asıl işidir. "
    "Canlı varış vekili gibi bir sunucu dosyası yardımcı parçadır; ürünün tamamı sanma. "
    "Kodda olmayan müşteri, fiyat, dosya veya özellik uydurma."
)


class ProjectBusiness(BaseModel):
    """Koddan çıkarılan iş özeti."""

    aciklama: str = Field(description="Kart için tek cümlelik iş tanımı.")
    is_ozeti: str = Field(description="Projenin ne iş yaptığı ve hangi problemi çözdüğü, 2-3 cümle.")
    hedef_kitle: str = Field(description="Kime ve hangi sektöre hizmet ettiği.")
    temel_ozellikler: list[str] = Field(description="Koddan görülen yetenekler ve veri kaynakları.")
    ticari_konumlandirma: str = Field(description="En yakın BCD hizmet paketi ve gerekçesi.")


def select_source_paths(tree: list[str]) -> list[str]:
    """Önce bilinen giriş dosyalarını, sonra diğer mantık dosyalarını seçer."""
    by_name: dict[str, str] = {}
    for path in tree:
        name = str(path).rsplit("/", 1)[-1]
        by_name.setdefault(name, str(path))
    chosen = [by_name[name] for name in ENTRY_FILES if name in by_name]
    if len(chosen) >= 5:
        return chosen[:5]
    for path in tree:
        text = str(path)
        if text in chosen or not _is_logic_file(text):
            continue
        chosen.append(text)
        if len(chosen) == 5:
            break
    return chosen


def _is_logic_file(path: str) -> bool:
    lowered = path.lower()
    if any(part in lowered for part in SKIP_PARTS):
        return False
    if lowered.endswith(SKIP_SUFFIXES):
        return False
    return lowered.endswith(SOURCE_SUFFIXES)


def _decode_content(payload: dict) -> str:
    if payload.get("encoding") != "base64":
        return ""
    try:
        text = base64.b64decode(str(payload.get("content") or "")).decode("utf-8", errors="replace")
    except (ValueError, UnicodeError):
        return ""
    return text.strip()


def _fetch_file(owner: str, repo: str, path: str, branch: str) -> str:
    url = (
        f"https://api.github.com/repos/{owner}/{repo}/contents/"
        f"{quote(path, safe='/')}?ref={quote(branch, safe='')}"
    )
    payload = _get_json(url, required=False)
    if not isinstance(payload, dict):
        return ""
    return _decode_content(payload)[:FILE_CHARS]


def _fetch_readme(owner: str, repo: str) -> str:
    payload = _get_json(f"https://api.github.com/repos/{owner}/{repo}/readme", required=False)
    if not isinstance(payload, dict):
        return ""
    return _decode_content(payload)[:FILE_CHARS]


def collect_sources(record: dict) -> str:
    """README ve en fazla beş giriş dosyasının metnini bir araya getirir."""
    owner = str(record.get("owner") or "").strip()
    repo = str(record.get("repo") or "").strip()
    branch = str(record.get("default_branch") or "HEAD").strip() or "HEAD"
    parts: list[str] = []
    readme = str(record.get("readme") or "").strip()
    if not readme and owner and repo:
        readme = _fetch_readme(owner, repo)
    if readme:
        parts.append("### README.md\n" + readme[:FILE_CHARS])
    tree = [str(path) for path in (record.get("tree") or []) if str(path).strip()]
    if owner and repo:
        paths = select_source_paths(tree)

        def _rank(path: str) -> tuple[int, str]:
            name = path.rsplit("/", 1)[-1]
            if name in READ_ORDER:
                return (READ_ORDER.index(name), path)
            return (len(READ_ORDER), path)

        for path in sorted(paths, key=_rank):
            body = _fetch_file(owner, repo, path, branch)
            if body:
                parts.append(f"### {path}\n{body}")
    bundle = "\n\n".join(parts).strip()
    if len(bundle) > BUNDLE_CHARS:
        return bundle[:BUNDLE_CHARS] + "\n…"
    return bundle


def ask_model(source_text: str) -> dict | None:
    """Kod metnini yapılandırılmış iş özetine çevirir. Anahtar yoksa ağa çıkmaz."""
    settings = get_settings()
    if not settings.configured or not source_text.strip():
        return None
    model = get_chat_model(settings, temperature=0.2, model_name=SUMMARY_MODEL)
    structured = model.with_structured_output(ProjectBusiness, method="function_calling", strict=None)
    result = structured.invoke(
        [
            SystemMessage(content=SUMMARY_PROMPT),
            HumanMessage(content=source_text),
        ]
    )
    return _clean_summary(result)


def _clip_field(text: str, limit: int) -> str:
    cleaned = " ".join(str(text or "").split())
    if len(cleaned) <= limit:
        return cleaned
    cut = cleaned[:limit].rsplit(" ", 1)[0].rstrip(" ,;:.")
    return cut or cleaned[:limit].rstrip()


def _clean_summary(result: object) -> dict | None:
    if isinstance(result, ProjectBusiness):
        payload = result
    elif isinstance(result, dict):
        payload = ProjectBusiness.model_validate(result)
    else:
        return None
    features = [item.strip() for item in payload.temel_ozellikler if item and item.strip()][:8]
    cleaned = {
        "aciklama": _clip_field(payload.aciklama, 400),
        "is_ozeti": _clip_field(payload.is_ozeti, 800),
        "hedef_kitle": _clip_field(payload.hedef_kitle, 300),
        "temel_ozellikler": [_clip_field(item, 200) for item in features],
        "ticari_konumlandirma": _clip_field(payload.ticari_konumlandirma, 500),
    }
    if not cleaned["aciklama"] and not cleaned["is_ozeti"]:
        return None
    return cleaned


def enrich_record(record: dict) -> dict:
    """Kayıtlı depoya iş özetini ekler. Model yoksa kaydı olduğu gibi bırakır."""
    if not get_settings().configured:
        return record
    try:
        summary = ask_model(collect_sources(record))
    except Exception as exc:
        logger.warning("Depo iş özeti üretilemedi: %s", describe_llm_error(exc))
        return record
    if not summary:
        return record
    updated = dict(record)
    updated.update(summary)
    return updated


def refresh_saved(query: str) -> dict:
    """Kayıtlı bir deponun kodunu okuyup iş özetini dosyaya yazar."""
    record = load_project(query)
    if record is None:
        raise GithubError("Kayıtlı proje yok.")
    updated = enrich_record(record)
    save_project(updated)
    return updated
