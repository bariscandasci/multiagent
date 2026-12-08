"""Şirket hafızası, departman bazlı RAG ve finans KDV/marj kuralları."""

from agents.context import DEFAULT_TEMPERATURES, MEMORY_HEADER, agent_temperature, compose_prompt, memory_notes
from tools.finance_tools import simulate_project_budget, vat_split
from tools.knowledge import list_documents, reference_block


def test_seed_rules_sit_at_the_top_of_every_prompt():
    assert [note["id"] for note in memory_notes()][:4] == ["seed-stack", "seed-capacity", "seed-payment", "seed-privacy"]
    for agent in ("supervisor", "market", "rnd", "finance"):
        prompt = compose_prompt(agent, "görev")
        assert prompt.startswith(MEMORY_HEADER)
        assert "%40" in prompt and "Next.js" in prompt
        assert agent_temperature(agent) == DEFAULT_TEMPERATURES[agent]


def test_builtin_docs_follow_department_filter():
    names = {doc["filename"] for doc in list_documents()}
    assert "altyapi-ve-api-maliyet-referans-tablosu.md" in names
    query = "altyapı api maliyet sunucu fiyat"
    finance = reference_block("finance", query)
    assert "[KURUMSAL DOKÜMAN REFERANSI]" in finance
    assert "altyapi-ve-api-maliyet-referans-tablosu.md" in finance
    assert "[Varsayım]" in finance
    assert "altyapi-ve-api-maliyet-referans-tablosu.md" not in reference_block("rnd", query)
    assert "altyapi-ve-api-maliyet-referans-tablosu.md" not in reference_block("market", query)
    sla = "sla bakım teslimat kabul kriteri"
    for agent in ("rnd", "market", "finance"):
        assert "sla-bakim-ve-teslimat-kriterleri.md" in reference_block(agent, sla)
    assert "musteri-itirazlari-ve-satis-senaryolari.md" in reference_block("market", "fiyat yüksek hazır paket itirazları")
    assert "musteri-itirazlari-ve-satis-senaryolari.md" not in reference_block("rnd", "fiyat yüksek hazır paket itirazları")


def test_budget_enforces_margin_and_vat():
    assert vat_split(1000) == (1000, 200, 1200)
    low = simulate_project_budget.invoke({"project": "Deneme", "monthly_price": 1000, "extra_monthly_cost": 900})
    assert "%35" in low and "UYARI" in low
    built = simulate_project_budget.invoke({"project": "Deneme", "effort_days": 10, "day_rate": 6500})
    assert "KDV hariç net fiyat" in built
    assert "KDV (%20)" in built
    assert "KDV dahil toplam" in built
    assert "%40 başlangıç" in built and "%30 final" in built


def test_finance_directive_points_to_reference_prices():
    prompt = compose_prompt("finance", "görev", query="altyapı API maliyeti nedir")
    assert "KURUMSAL DOKÜMAN REFERANSI" in prompt
    assert "0 TL yazma" in prompt
    assert "altyapi-ve-api-maliyet-referans-tablosu.md" in prompt
