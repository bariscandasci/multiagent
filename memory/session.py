"""Grafik belleği (LangGraph checkpointer) ve kalıcı konuşma geçmişi.

`DATABASE_URL` doluysa grafik durumu PostgreSQL'de (Supabase) tutulur ve
sunucu yeniden başlasa da kaybolmaz. Boşsa süreç belleğinde kalır.
"""

from __future__ import annotations

import logging
import os
import re
import threading
from collections import OrderedDict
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


def max_memory_threads() -> int:
    """Bellek içi checkpointer'ın tuttuğu en çok konuşma; 0 sınırsız demektir."""
    try:
        return max(0, int(os.environ.get("MEMORY_MAX_THREADS", "200")))
    except ValueError:
        return 200


class BoundedMemorySaver(MemorySaver):
    """`DATABASE_URL` yokken kullanılan, büyümesi sınırlı MemorySaver.

    Her tur grafiğin tüm mesaj geçmişini yeniden kaydeder; sınırsız bırakılırsa bellek tur sayısının
    karesiyle büyür. Her turdan önce o konuşmanın eski kontrol noktaları atılır (yalnız sonuncusu kalır)
    ve en uzun süredir kullanılmayan konuşmalar `max_threads` aşılınca silinir. Kalıcı geçmiş
    `memory.conversations` içinde ayrıca durur; atılan yalnızca grafiğin çalışma durumudur.
    """

    def __init__(self, max_threads: int = 200) -> None:
        super().__init__()
        self.max_threads = max_threads
        self._recent: OrderedDict[str, None] = OrderedDict()
        self._recent_lock = threading.Lock()

    def compact(self, thread_id: str) -> None:
        with self._recent_lock:
            self._recent.pop(thread_id, None)
            self._recent[thread_id] = None
            evicted = []
            while self.max_threads and len(self._recent) > self.max_threads:
                evicted.append(self._recent.popitem(last=False)[0])
        for old in evicted:
            self.delete_thread(old)
        self._keep_latest(thread_id)

    def _keep_latest(self, thread_id: str) -> None:
        """Her ad alanında yalnız en son kontrol noktasını ve onun kanal değerlerini bırakır.

        InMemorySaver.prune bu langgraph sürümünde uygulanmamış; bu yüzden depoyu doğrudan temizler.
        """
        namespaces = self.storage.get(thread_id)
        if not namespaces:
            return
        for ns, checkpoints in namespaces.items():
            if len(checkpoints) < 2:
                continue
            latest = max(checkpoints)
            versions = self.serde.loads_typed(checkpoints[latest][0]).get("channel_versions") or {}
            keep = {(thread_id, ns, channel, version) for channel, version in versions.items()}
            for checkpoint_id in [cid for cid in checkpoints if cid != latest]:
                del checkpoints[checkpoint_id]
                self.writes.pop((thread_id, ns, checkpoint_id), None)
            for key in [k for k in self.blobs if k[0] == thread_id and k[1] == ns and k not in keep]:
                del self.blobs[key]


def build_checkpointer():
    url = database_url()
    if not url:
        return BoundedMemorySaver(max_memory_threads())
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
        compact = getattr(self.checkpointer, "compact", None)
        if compact:
            compact(checkpoint_thread(thread_id))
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
