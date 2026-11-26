"""Grafik belleği (LangGraph checkpointer) ve kalıcı konuşma geçmişi.

`DATABASE_URL` doluysa grafik durumu PostgreSQL'de (Supabase) tutulur ve
sunucu yeniden başlasa da kaybolmaz. Boşsa süreç belleğinde kalır.
"""

from __future__ import annotations

import logging
import re
from uuid import uuid4

from langchain_core.messages import AIMessage, HumanMessage
from langgraph.checkpoint.memory import MemorySaver

from agents.graph import build_graph
from memory.conversations import append_message, set_pending_plan
from tools.json_store import database_url

logger = logging.getLogger(__name__)


def clean_session_id(value: str | None) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]", "", (value or "").strip())[:64]
    return cleaned or uuid4().hex


def latest_answer(messages: list) -> str:
    for message in reversed(messages):
        if isinstance(message, AIMessage) and message.content:
            content = message.content
            if isinstance(content, str):
                return content
            return str(content)
    return ""


def build_checkpointer():
    url = database_url()
    if not url:
        return MemorySaver()
    from storage.postgres import get_checkpointer

    return get_checkpointer(url)


def checkpoint_thread(thread_id: str) -> str:
    """BCD dışındaki toplulukların sohbet durumu kendi alanında tutulur."""
    from tools.workspace import DEFAULT_ID, current

    workspace = current()
    return thread_id if workspace == DEFAULT_ID else f"{workspace}/{thread_id}"


class Orchestrator:
    """Oturumları thread_id ile ayırır; durum checkpointer'da tutulur."""

    def __init__(self) -> None:
        self.checkpointer = build_checkpointer()
        self.graph = build_graph(checkpointer=self.checkpointer)

    def ask(self, message: str, session_id: str | None = None) -> dict:
        thread_id = clean_session_id(session_id)
        append_message(thread_id, "user", message)
        try:
            result = self.graph.invoke(
                {"messages": [HumanMessage(content=message)], "session_id": thread_id},
                config={"configurable": {"thread_id": checkpoint_thread(thread_id)}},
            )
        except Exception as exc:
            logger.exception("Grafik çalıştırılamadı: %s", exc.__class__.__name__)
            answer = "İstek işlenirken bir hata oluştu. Lütfen yeniden deneyin."
            append_message(thread_id, "assistant", answer, dialogue="chat")
            return {
                "session_id": thread_id,
                "department": "supervisor",
                "route": "general",
                "reason": "error",
                "mode": "mock",
                "dialogue": "chat",
                "plan": None,
                "tools_used": [],
                "answer": answer,
                "trace": [],
            }
        dialogue = result.get("dialogue") or "execute"
        plan = result.get("plan")
        answer = latest_answer(result.get("messages") or [])
        append_message(thread_id, "assistant", answer, dialogue=dialogue, plan=plan)
        if dialogue == "execute" and result.get("reason") == "approved":
            set_pending_plan(thread_id, None)
        return {
            "session_id": thread_id,
            "department": result.get("department") or "supervisor",
            "route": result.get("route") or "general",
            "reason": result.get("reason") or "",
            "mode": result.get("mode") or "mock",
            "dialogue": dialogue,
            "plan": plan,
            "tools_used": list(result.get("tools_used") or []),
            "answer": answer,
            "trace": [step for step in (result.get("trace") or []) if isinstance(step, dict)],
        }


_default: Orchestrator | None = None


def get_orchestrator() -> Orchestrator:
    global _default
    if _default is None:
        _default = Orchestrator()
    return _default


def reset_orchestrator() -> None:
    global _default
    _default = None
