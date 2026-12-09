"""GitHub deposu için üç ajanın tek yönetici raporuna bağlanması."""

from __future__ import annotations

import logging
import time

from langchain_core.messages import AIMessage

from agents.context import agent_temperature, compose_prompt
from agents.dialogue import consistency_note, effort_appendix, market_reference, parse_effort, quote_from_effort
from agents.finance_agent import SYSTEM_PROMPT as FINANCE_PROMPT
from agents.finance_agent import plan_finance_calls
from agents.market_agent import SYSTEM_PROMPT as MARKET_PROMPT
from agents.market_agent import plan_market_calls
from agents.handoff import compact_handoff
from agents.progress import announce, observe, publish_section
from agents.rnd_agent import SYSTEM_PROMPT as RND_PROMPT
from agents.rnd_agent import plan_rnd_calls
from agents.runtime import last_user_text, llm_answer, render_mock
from agents.state import AgentState
from config import describe_llm_error, get_settings
from tools.training_data import agent_scope
from tools.analysis import build_market_section, build_rnd_section
from tools.common import COMPANY, DISCLAIMER
from tools.finance_tools import FINANCE_TOOLS
from tools.github_tools import GITHUB_TOOLS

logger = logging.getLogger(__name__)


def _llm_section(
    prompt: str,
    tools: list,
    messages: list,
    plan_calls,
    temperature: float | None,
) -> tuple[str, list[str], str]:
    settings = get_settings()
    if settings.configured:
        try:
            with agent_scope("brief"):
                answer, used = llm_answer(settings, prompt, tools, messages, temperature)
        except Exception as exc:
            logger.warning("LLM bölümü başarısız, kayıtlara düşüldü: %s", describe_llm_error(exc))
        else:
            if answer.strip():
                return answer, used, "llm"
    answer, used = render_mock(COMPANY, messages, tools, plan_calls)
    return answer, used, "mock"


def _with_handoff(base: str, handoff: str) -> str:
    if not handoff.strip():
        return base
    return (
        base
        + "\n\nÖnceki ajanlardan yönetici özeti. Tam raporu yeniden üretme; yalnız bu özeti ve sayıları kullan.\n"
        + handoff
    )


def brief_node(state: AgentState) -> dict:
    messages = list(state.get("messages") or [])
    query = last_user_text(messages)
    slug = str(state.get("project_slug") or "")
    package = str(state.get("task_package") or "").strip()
    focus = package
    if slug:
        focus = (focus + "\n" if focus else "") + f"Kayıt slug: {slug}. Önce read_project ile bu kaydı oku."
    carried: list[str] = []
    rnd_started = time.perf_counter()
    announce("rnd", "Teknik Ar-Ge")
    rnd_focus = _with_handoff(
        focus + ("\n" if focus else "") + "Mimari katmanları, adam-gün eforunu ve altyapı maliyetini yaz. Ölçülmemiş süreyi varsayım diye işaretle.",
        "",
    )
    rnd_text, rnd_tools, rnd_mode = _llm_section(
        compose_prompt("rnd", RND_PROMPT, rnd_focus, query),
        GITHUB_TOOLS,
        messages,
        plan_rnd_calls,
        agent_temperature("rnd"),
    )
    if rnd_mode == "mock":
        rnd_text = f"{build_rnd_section(slug)}\n\n{effort_appendix()}"
        rnd_tools = ["read_project"]
    publish_section("rnd", rnd_text)
    rnd_step = observe("rnd", "Teknik Ar-Ge", rnd_tools, rnd_started)
    carried.append(rnd_text)
    finance_started = time.perf_counter()
    announce("finance", "Muhasebe")
    # Ar-Ge'nin eforu ve altyapı maliyeti finansın bütçe simülasyonuna yapılı bağlam olarak gider.
    effort_days, effort_weeks, infra_cost = parse_effort(rnd_text)
    finance_focus = (
        f"[AR-GE BAĞLAMI] Toplam efor: {effort_days} adam-gün; teslim süresi: {effort_weeks} hafta; "
        f"aylık altyapı maliyeti: {round(infra_cost)} TL. "
        f"simulate_project_budget çağrısında effort_days={effort_days} ve extra_monthly_cost={round(infra_cost)} "
        "değerlerini aynen kullan; adam-gün iç maliyeti kurumsal referansta varsa day_rate olarak ver. "
        "Canlı defterdeki sabit gideri ayrıca yaz. Minimum brüt kâr marjı %35. "
        "KDV hariç net fiyat, %20 KDV ve KDV dahil toplamı aynı tabloda göster. "
        "Ödeme planı %40 başlangıç, %30 ara teslim, %30 final teslim. "
        "KDV'yi maliyete ekleme. "
        "Kurumsal referansta bu işe uyan paket tarifesi ve sözleşme şartı varsa fiyat ve şartlar oradan gelir; "
        "defter simülasyonundaki 0 TL paket fiyatının yerine yazılmaz."
    )
    if slug:
        finance_focus += f" Simülasyonu {slug} için çalıştır."
    finance_text, finance_tools, finance_mode = _llm_section(
        compose_prompt(
            "finance",
            FINANCE_PROMPT,
            _with_handoff(finance_focus, compact_handoff("\n\n".join(carried))),
            query,
        ),
        FINANCE_TOOLS,
        messages,
        plan_finance_calls,
        agent_temperature("finance"),
    )
    if finance_mode == "mock":
        finance_text, finance_tools = quote_from_effort(rnd_text, slug)
    publish_section("finance", finance_text)
    finance_step = observe("finance", "Muhasebe", finance_tools, finance_started)
    carried.append(finance_text)
    market_started = time.perf_counter()
    announce("market", "Operasyon & Pazar")
    market_focus = (
        "Ar-Ge teslim süresini ve finansın KDV hariç / KDV dahil fiyatını teklifte aynen kullan. "
        "Kurumsal referanstaki sözleşme şartlarını (KDV, peşinat, teslimat, geçerlilik) teklife yaz. "
        "Bu değerlerin dışında fiyat veya süre uydurma."
    )
    market_text, market_tools, market_mode = _llm_section(
        compose_prompt(
            "market",
            MARKET_PROMPT,
            _with_handoff(f"{focus}\n{market_focus}".strip(), compact_handoff("\n\n".join(carried))),
            query,
        ),
        GITHUB_TOOLS,
        messages,
        plan_market_calls,
        agent_temperature("market"),
    )
    if market_mode == "mock":
        market_text = f"{build_market_section(slug)}\n\n{market_reference(rnd_text, finance_text)}"
        market_tools = ["read_project"]
    publish_section("market", market_text)
    market_step = observe("market", "Operasyon & Pazar", market_tools, market_started)
    modes = {market_mode, rnd_mode, finance_mode}
    report = "\n\n".join(
        [
            f"{COMPANY} — Yönetici Raporu",
            f"Proje kaydı: {slug or 'son kayıt'}",
            consistency_note(rnd_text, finance_text),
            "## Teknik Ar-Ge",
            rnd_text,
            "## Maliyet ve kâr",
            finance_text,
            "## Pazar ve satış",
            market_text,
            DISCLAIMER,
        ]
    )
    tools = ["fetch_github_repo", *rnd_tools, *finance_tools, *market_tools]
    prior = [item for item in (state.get("trace") or []) if isinstance(item, dict)]
    return {
        "messages": [AIMessage(content=report, name="supervisor")],
        "department": "brief",
        "route": "brief",
        "mode": "llm" if modes == {"llm"} else "mock",
        "tools_used": tools,
        "project_slug": slug,
        "trace": prior + [rnd_step, finance_step, market_step],
    }
