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
    "Fiyat, müşteri veya süre uydurma."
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
    settings = get_settings()
    if not settings.configured:
        return "Sohbet için Gemini anahtarı gerekli.", None, "mock"
    try:
        model = bind_agent_model(settings, CHAT_TEMPERATURE, schema=SupervisorTurn)
        result = model.invoke([SystemMessage(content=CHAT_DIRECTIVE), *_history(session, goal)])
    except Exception as exc:
        logger.warning("Yönetici sohbeti üretilemedi: %s", describe_llm_error(exc))
        return "Bir saniye, modele ulaşamadım. Bir daha söyler misin?", None, "mock"
    reply, show_button = _turn_fields(result)
    if not reply:
        return "Bir daha söyler misin?", None, "llm"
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
