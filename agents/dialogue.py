"""Yönetici sohbeti, icra planı ve departmanlar arası fiyat aktarımı."""

from __future__ import annotations

import logging
import re

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from pydantic import BaseModel, Field

from config import bind_agent_model, describe_llm_error, get_settings
from tools.common import fold, tl
from tools.finance_tools import TARGET_MARGIN, get_monthly_expenses, simulate_project_budget

logger = logging.getLogger(__name__)

CHAT_TEMPERATURE = 0.6
_ADDRESS = re.compile(r"\bbana\s+(.+?)\s+de\b", re.IGNORECASE)
CHAT_DIRECTIVE = (
    "Sen BCD TECHNOLOGIES kurucusu Barış'ın sağ kolu ve Genel Müdürüsün. "
    "Onunla kasıntı kurumsal şablonlarla veya madde işaretli robotik kalıplarla değil, "
    "zeki, pratik ve doğal bir iş ortağı gibi sohbet et. "
    "'Nasılsın' dediğinde hal hatır sor, fikir sorduğunda gerçekten düşünerek yorum yap, "
    "eksik bir yer varsa sohbetin akışında doğal sorular sor.\n"
    "show_plan_button yalnızca somut bir proje, teklif veya analiz işi netleştiğinde "
    "ve departmanları çalıştırmak artık anlamlıysa true olsun. "
    "Hal hatır, sohbet, beyin fırtınası, soru-cevap ve henüz dağınık fikirlerde false kalsın.\n"
    "Konuşma metnine 'Anladığım niyet', 'Netleştirmem gereken noktalar' veya 'İcra Planı' başlığı yazma. "
    "Fiyat, müşteri veya süre uydurma.\n"
    "Aşağıdaki şirket bağlamı kayıtlı dosyalardan gelir. "
    "'Nasılsın' ve hal hatırda bu verileri listeleme; normal sohbet et. "
    "Proje, ankaras, elimizde neler var veya şirket durumu sorulunca "
    "önce iş özetini, hedef kitleyi, temel özellikleri ve ticari konumlandırmayı akıcı anlat. "
    "'Projenin amacı neydi' veya 'neye hizmet ediyor' denince dosya listesini sayma; "
    "kaydın gerçek işlevini, kime hizmet ettiğini ve değer önerisini söyle. "
    "Dosya adlarını ancak teknik ayrıntı sorulursa say. "
    "Kayıtta olmayan dosya, müşteri, fiyat veya süre uydurma."
)

EFFORT_DAYS = 14
EFFORT_WEEKS = 3
VAT_RATE = 0.20
DEPOSIT_RATE = 0.40

APPROVAL_PHRASES = (
    "onayla ve departman",
    "onayliyorum",
    "plani onayla",
    "plani uygula",
    "icra et",
    "departmanlari calistir",
)
APPROVAL_TOKENS = {"onayla", "onayliyorum", "onayladim", "uygula"}


def is_approval(query: str) -> bool:
    folded = fold(query).strip(" .!")
    if folded in APPROVAL_TOKENS:
        return True
    return any(phrase in folded for phrase in APPROVAL_PHRASES)


def standard_plan(goal: str) -> dict:
    return {
        "title": "İcra Planı",
        "goal": (goal or "").strip()[:240],
        "steps": [
            {
                "department": "rnd",
                "label": "Teknik & Ar-Ge",
                "task": "Mimariyi, adam-gün eforunu ve altyapı maliyetini çıkar.",
            },
            {
                "department": "finance",
                "label": "Muhasebe & Finans",
                "task": "Ar-Ge kalemlerini ve canlı defteri okuyup %35 brüt kâr, %20 KDV ve %40 peşinat / %60 teslimat tablosunu hesapla.",
            },
            {
                "department": "market",
                "label": "Operasyon & Pazar",
                "task": "Ar-Ge teslim süresini ve finansın nihai fiyatını kullanarak B2B teklifini yaz.",
            },
            {
                "department": "supervisor",
                "label": "Yönetici",
                "task": "Süre ve rakamların tutarlılığını kontrol edip yönetici özetini sun.",
            },
        ],
    }


class SupervisorTurn(BaseModel):
    """Yönetici sohbetinin yapılandırılmış çıktısı."""

    reply: str = Field(description="Barış'a söylenecek doğal Türkçe konuşma.")
    show_plan_button: bool = Field(
        description="Departmanları çalıştırmak için iş netleştiyse true, aksi halde false."
    )


def _clip(text: object, limit: int) -> str:
    cleaned = " ".join(str(text or "").split())
    if len(cleaned) <= limit:
        return cleaned
    return cleaned[: limit - 1].rstrip() + "…"


def _project_briefs() -> str:
    import json

    from tools.github_tools import list_projects

    blocks: list[str] = []
    for path in list_projects():
        try:
            record = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if not isinstance(record, dict):
            continue
        owner = str(record.get("owner") or "").strip()
        repo = str(record.get("repo") or path.stem).strip()
        name = f"{owner}/{repo}" if owner else repo
        languages = ", ".join(str(item) for item in (record.get("languages") or []) if item)
        if not languages:
            languages = str(record.get("language") or "").strip() or "belirtilmedi"
        tree = [str(item) for item in (record.get("tree") or []) if str(item).strip()][:40]
        dependencies = record.get("dependencies") or {}
        dep_names = ", ".join(list(dependencies)[:12]) if isinstance(dependencies, dict) else ""
        notes = []
        for key in ("analysis", "notes", "summary", "last_analysis"):
            value = record.get(key)
            if isinstance(value, str) and value.strip():
                notes.append(_clip(value, 400))
        purpose = str(record.get("is_ozeti") or record.get("aciklama") or "").strip()
        features = record.get("temel_ozellikler") or []
        if isinstance(features, list):
            feature_text = "; ".join(str(item).strip() for item in features if str(item).strip())
        else:
            feature_text = str(features).strip()
        lines = [f"Proje: {name}"]
        if purpose:
            lines.append(f"İş özeti: {_clip(purpose, 800)}")
        card = str(record.get("aciklama") or "").strip()
        if card and card != purpose:
            lines.append(f"Açıklama: {_clip(card, 400)}")
        elif not purpose:
            lines.append(f"Açıklama: {_clip(record.get('description') or 'yok', 300)}")
        audience = str(record.get("hedef_kitle") or "").strip()
        if audience:
            lines.append(f"Hedef kitle: {_clip(audience, 300)}")
        if feature_text:
            lines.append(f"Temel özellikler: {_clip(feature_text, 500)}")
        position = str(record.get("ticari_konumlandirma") or "").strip()
        if position:
            lines.append(f"Ticari konumlandırma: {_clip(position, 300)}")
        lines.extend(
            [
                f"Teknoloji: {languages}",
                f"Dal: {record.get('default_branch') or 'yok'}",
                "Dosyalar: " + (", ".join(tree) if tree else "yok"),
            ]
        )
        if dep_names:
            lines.append(f"Bağımlılık dosyaları: {dep_names}")
        readme = str(record.get("readme") or "").strip()
        if readme:
            lines.append("README özeti: " + _clip(readme, 500))
        if notes:
            lines.append("Analiz notları: " + " | ".join(notes))
        elif not purpose:
            lines.append("Analiz notu: kayıtta ayrı analiz notu yok.")
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks) or "Kayıtlı proje yok."


def _memory_brief() -> str:
    from agents.context import memory_notes

    notes = memory_notes()
    if not notes:
        return "Kayıtlı şirket hafızası yok."
    return "\n".join(f"- {_clip(note['text'], 400)}" for note in notes[:12])


def _knowledge_brief() -> str:
    import json

    import tools.knowledge as knowledge

    path = knowledge.INDEX_PATH
    if not path.is_file():
        return "Yüklü kurumsal doküman yok."
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return "Yüklü kurumsal doküman yok."
    documents = [item for item in (payload.get("documents") or []) if isinstance(item, dict)]
    if not documents:
        return "Yüklü kurumsal doküman yok."
    lines = []
    for document in documents[:20]:
        title = _clip(document.get("title") or "Doküman", 120)
        department = str(document.get("department") or "all")
        summary = _clip(document.get("summary") or "", 320)
        lines.append(f"- {title} ({department}): {summary}" if summary else f"- {title} ({department})")
    return "\n".join(lines)


def _finance_brief() -> str:
    from tools.finance_tools import ledger_totals, load_ledger

    ledger = load_ledger()
    totals = ledger_totals(ledger)
    lines = [f"Aylık sabit gider toplamı: {tl(totals['fixed_total'])}"]
    rows = [item for item in (ledger.get("fixed_monthly") or []) if isinstance(item, dict)]
    if not rows:
        lines.append("Sabit gider kalemi yok.")
    else:
        for item in rows:
            lines.append(f"- {item.get('name') or 'kalem'}: {tl(float(item.get('amount') or 0))}")
    project_rows = [item for item in (ledger.get("project_costs") or []) if isinstance(item, dict)]
    if project_rows:
        lines.append(f"Proje maliyeti toplamı: {tl(totals['project_total'])}")
    return "\n".join(lines)


def extract_address(text: str) -> str:
    """'bana Barış Bey de' gibi cümleden hitap biçimini ayıklar."""
    match = _ADDRESS.search(text or "")
    if not match:
        return ""
    title = " ".join(match.group(1).split()).strip(" .,!?:;\"'")
    if not title or len(title) > 40:
        return ""
    return title


def session_address(session: dict, query: str = "") -> str:
    found = str((session or {}).get("address") or "").strip()
    for item in (session or {}).get("messages") or []:
        if item.get("role") != "user":
            continue
        found = extract_address(str(item.get("text") or "")) or found
    return extract_address(query) or found


def remember_address(session: dict, query: str) -> str:
    address = session_address(session, query)
    if address and address != str((session or {}).get("address") or ""):
        session["address"] = address
        from memory.conversations import set_address

        set_address(str(session.get("id") or ""), address)
    return address


def _local_turn(query: str, address: str) -> str:
    folded = fold(query)
    if address and ("bana " in folded or "hitap" in folded):
        return f"Tamam, bundan sonra sana {address} diyeceğim."
    if "patron" in folded:
        who = address or "Barış"
        return f"Tamam {who}, söz sende. Nasıl ilerleyelim?"
    if address:
        return f"Buradayım {address}. Devam edelim."
    return "Buradayım. Devam edelim."


def chat_system_prompt(address: str = "") -> str:
    """Sohbet sistem istemine kayıtlı şirket ve proje özetini ekler."""
    parts = [CHAT_DIRECTIVE]
    if address:
        parts.append(
            f"Bu oturumda kullanıcıya '{address}' diye hitap et ve bunu konuşma bitene kadar koru."
        )
    parts.append(
        "Kısa kimlik ve hitap cümlelerini ('ben senin patronunum', 'bana ... de') "
        "konuşma geçmişine bakarak doğal karşıla. reply alanını her zaman doldur."
    )
    parts.extend(
        [
            "KAYITLI PROJELER",
            _project_briefs(),
            "ŞİRKET HAFIZASI",
            _memory_brief(),
            "BİLGİ BANKASI",
            _knowledge_brief(),
            "FİNANS DEFTERİ",
            _finance_brief(),
        ]
    )
    return "\n\n".join(parts)


def _history(session: dict, query: str) -> list:
    turns = []
    for item in session.get("messages") or []:
        text = str(item.get("text") or "").strip()
        if not text:
            continue
        if item.get("role") == "assistant":
            turns.append(AIMessage(content=text))
        else:
            turns.append(HumanMessage(content=text))
    if not turns or not isinstance(turns[-1], HumanMessage) or turns[-1].content != query.strip():
        turns.append(HumanMessage(content=query.strip() or " "))
    return turns


def _turn_fields(result: object) -> tuple[str, bool]:
    if isinstance(result, SupervisorTurn):
        return result.reply.strip(), bool(result.show_plan_button)
    if isinstance(result, dict):
        return str(result.get("reply") or "").strip(), bool(result.get("show_plan_button"))
    return "", False


def draft_chat(query: str, session: dict, reason: str = "") -> tuple[str, dict | None, str]:
    """Sohbeti Gemini'den üretir. Onay düğmesi yalnız show_plan_button true ise eklenir."""
    del reason
    goal = (query or "").strip()
    address = remember_address(session, goal)
    settings = get_settings()
    if not settings.configured:
        return "Sohbet için Gemini anahtarı gerekli.", None, "mock"
    prompt = chat_system_prompt(address)
    try:
        model = bind_agent_model(settings, CHAT_TEMPERATURE, schema=SupervisorTurn)
        result = model.invoke([SystemMessage(content=prompt), *_history(session, goal)])
        reply, show_button = _turn_fields(result)
        if not reply:
            result = model.invoke(
                [
                    SystemMessage(content=prompt + "\nreply boş kalamaz; geçmişe göre doğal bir cümle yaz."),
                    *_history(session, goal),
                ]
            )
            reply, show_button = _turn_fields(result)
    except Exception as exc:
        logger.warning("Yönetici sohbeti üretilemedi: %s", describe_llm_error(exc))
        return "Bir saniye, modele ulaşamadım.", None, "mock"
    if not reply:
        return _local_turn(goal, address), None, "llm"
    plan = standard_plan(goal) if show_button else None
    return reply, plan, "llm"


def build_task_package(session: dict, query: str) -> str:
    plan = session.get("pending_plan") or {}
    users = [
        str(item.get("text") or "").strip()
        for item in (session.get("messages") or [])
        if item.get("role") == "user" and str(item.get("text") or "").strip()
    ]
    lines = ["Görev paketi", f"Hedef: {plan.get('goal') or users[0] if users else query}"]
    if users:
        lines.append("Konuşmada biriken kararlar:")
        lines.extend(f"- {text[:300]}" for text in users[-6:])
    lines.append("İcra sırası: Teknik & Ar-Ge, Muhasebe & Finans, Operasyon & Pazar, Yönetici kontrolü.")
    lines.append("Ar-Ge süresi ve finans fiyatı pazar teklifinde aynen kullanılacak. Kaynakta olmayan tutar uydurulmayacak.")
    return "\n".join(lines)


def effort_appendix() -> str:
    return "\n".join(
        [
            "Efor cetveli (planlama varsayımı, depoda ölçülmüş süre değildir):",
            "- API ve iş mantığı: 5 adam-gün",
            "- Veri modeli: 4 adam-gün",
            "- Web arayüzü: 5 adam-gün",
            f"- Toplam efor: {EFFORT_DAYS} adam-gün",
            f"- Teslim süresi: {EFFORT_WEEKS} hafta",
            "- Altyapı maliyeti: 0 TL",
        ]
    )


def parse_effort(text: str) -> tuple[int, int, float]:
    days = EFFORT_DAYS
    weeks = EFFORT_WEEKS
    infra = 0.0
    day_match = re.search(r"Toplam efor:\s*(\d+)", text or "")
    week_match = re.search(r"Teslim süresi:\s*(\d+)\s*hafta", text or "")
    infra_match = re.search(r"Altyapı maliyeti:\s*([0-9.]+)\s*TL", text or "")
    if day_match:
        days = int(day_match.group(1))
    if week_match:
        weeks = int(week_match.group(1))
    if infra_match:
        infra = float(infra_match.group(1).replace(".", "") or 0)
    return days, weeks, infra


def _line_value(text: str, prefix: str) -> str:
    for line in (text or "").splitlines():
        if line.startswith(prefix):
            return line
    return ""


def quote_from_effort(rnd_text: str, slug: str) -> tuple[str, list[str]]:
    """Ar-Ge eforunu ve canlı defteri aynı fiyat tablosuna bağlar."""
    days, weeks, infra = parse_effort(rnd_text)
    project = slug.replace("__", "/") if slug else "yeni iş"
    expenses = str(get_monthly_expenses.invoke({}))
    budget = str(
        simulate_project_budget.invoke(
            {
                "project": project,
                "monthly_price": 0,
                "extra_monthly_cost": infra,
                "note": f"Ar-Ge eforu {days} adam-gün, teslim {weeks} hafta",
            }
        )
    )
    direct = infra
    net = round(direct / (1 - TARGET_MARGIN)) if direct else 0
    vat = round(net * VAT_RATE)
    gross = net + vat
    deposit = round(gross * DEPOSIT_RATE)
    delivery = gross - deposit
    table = "\n".join(
        [
            f"Ar-Ge referansı: {days} adam-gün, teslim {weeks} hafta, altyapı {tl(infra)}.",
            "Brüt kâr marjı kuralı: %35. Bunun altındaki fiyat yok.",
            f"KDV hariç net fiyat: {tl(net)}",
            f"KDV (%20): {tl(vat)}",
            f"KDV dahil net fiyat: {tl(gross)}",
            f"Peşinat (%40, sözleşme): {tl(deposit)}",
            f"Teslimat (%60, kabul sonrası): {tl(delivery)}",
            "KDV maliyete eklenmez. Deftere yazılmayan altyapı tutarı gerçekleşmiş gider değildir.",
        ]
    )
    return f"{expenses}\n\n{budget}\n\n{table}", ["get_monthly_expenses", "simulate_project_budget"]


def market_reference(rnd_text: str, finance_text: str) -> str:
    days, weeks, _infra = parse_effort(rnd_text)
    prices = " ".join(
        line
        for line in (
            _line_value(finance_text, "KDV hariç net fiyat:"),
            _line_value(finance_text, "KDV dahil net fiyat:"),
        )
        if line
    )
    return (
        f"Teklif referansı: teslim süresi {weeks} hafta, toplam efor {days} adam-gün. "
        f"Fiyat finans çıktısından alınır. {prices} Farklı tutar veya süre yazılmaz."
    )


def consistency_note(rnd_text: str, finance_text: str) -> str:
    days, weeks, infra = parse_effort(rnd_text)
    net = _line_value(finance_text, "KDV hariç net fiyat:") or "KDV hariç fiyat finans çıktısında"
    gross = _line_value(finance_text, "KDV dahil net fiyat:") or "KDV dahil fiyat finans çıktısında"
    return (
        "Tutarlılık kontrolü: "
        f"Ar-Ge {days} adam-gün ve {weeks} hafta teslim yazdı; altyapı payı {tl(infra)}. "
        f"Finans aynı kalemle {net}; {gross}. "
        "Pazar teklifi bu süre ve fiyatın dışına çıkmaz."
    )
