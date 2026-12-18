"""Ajan üretimlerini eğitim verisi (JSONL, sohbet biçimi) olarak toplar.

Varsayılan KAPALIDIR. `TRAINING_DATA=1` ile açılır; açıkken her başarılı model çağrısı (istem + yanıt + araç
çağrıları) bir örnek olur. Kayıt, üretimi asla yavaşlatmaz ya da bozmaz: yazma arka plan iş parçacığındadır ve
her hata yutulur.

Depolama mevcut katmana uyar:
- `DATABASE_URL` doluysa örnekler `training_samples` tablosuna yazılır (şema `storage/schema.sql`, mevcut
  tablolara dokunmaz). Railway gibi geçici dosya sistemlerinde veri böylece kaybolmaz.
- Her durumda `data/egitim/uretimler-YYYY-MM-DD.jsonl` dosyasına da eklenir (`TRAINING_DATA_FILE=0` ile kapanır).

Her satır: {"id","ts","kind","agent","provider","model","temperature","workspace","messages":[...],"tools":[...]}.
`messages` OpenAI sohbet biçimindedir; yanıt son `assistant` mesajıdır. Anahtarlar, parolalar ve e-postalar
yazılmadan önce maskelenir. Dışa aktarma: `python -m tools.training_export`.
"""

from __future__ import annotations

import atexit
import contextvars
import json
import logging
import os
import queue
import re
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from functools import cache
from typing import Any

logger = logging.getLogger(__name__)

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DIR = ROOT / "data" / "egitim"
KIND_GENERATION = "agent_generation"

_agent: contextvars.ContextVar[str] = contextvars.ContextVar("bcd_training_agent", default="")


def enabled() -> bool:
    return os.getenv("TRAINING_DATA", "").strip().lower() in {"1", "true", "yes", "on"}


def _file_sink_on() -> bool:
    return os.getenv("TRAINING_DATA_FILE", "1").strip().lower() not in {"0", "false", "no", "off"}


def data_dir() -> Path:
    raw = os.getenv("TRAINING_DATA_DIR", "").strip()
    return Path(raw) if raw else DEFAULT_DIR


@contextmanager
def agent_scope(name: str):
    """Model çağrılarına hangi ajanın yaptığını etiketler (bağlam değişkeni)."""
    token = _agent.set(name)
    try:
        yield
    finally:
        _agent.reset(token)


# ---------------------------------------------------------------- maskeleme

_SCRUBBERS = (
    (re.compile(r"\bBearer\s+[A-Za-z0-9._\-]{12,}", re.I), "Bearer [gizli]"),
    (re.compile(r"\b(?:sk|rk|pk)-[A-Za-z0-9_\-]{16,}"), "[gizli-anahtar]"),
    (re.compile(r"\bAIza[0-9A-Za-z_\-]{20,}"), "[gizli-anahtar]"),
    (re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}"), "[gizli-anahtar]"),
    (re.compile(r"(?i)\b(password|parola|şifre|sifre|secret|token|api[_-]?key)\b(\s*[:=]\s*)\S+"), r"\1\2[gizli]"),
    (re.compile(r"postgres(?:ql)?://\S+", re.I), "[veritabani-adresi]"),
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"), "[e-posta]"),
)


def scrub(text: Any) -> str:
    out = str(text or "")
    for pattern, replacement in _SCRUBBERS:
        out = pattern.sub(replacement, out)
    return out


# ---------------------------------------------------------------- ileti dönüşümü


def _flatten(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict):
                parts.append(str(block.get("text") or block.get("content") or ""))
            else:
                parts.append(str(getattr(block, "text", "") or ""))
        return "".join(parts)
    return str(content or "")


_ROLES = {"human": "user", "ai": "assistant", "system": "system", "tool": "tool", "user": "user", "assistant": "assistant"}


def message_to_dict(message: Any) -> dict[str, Any]:
    role = _ROLES.get(str(getattr(message, "type", "") or getattr(message, "role", "")), "user")
    out: dict[str, Any] = {"role": role, "content": scrub(_flatten(getattr(message, "content", "")))}
    if role == "tool":
        out["tool_call_id"] = str(getattr(message, "tool_call_id", "") or "")
    calls = getattr(message, "tool_calls", None) or []
    if role == "assistant" and calls:
        out["tool_calls"] = []
        for call in calls:
            if isinstance(call, dict):
                name, args, call_id = call.get("name"), call.get("args"), call.get("id")
            else:
                name, args, call_id = getattr(call, "name", ""), getattr(call, "args", {}), getattr(call, "id", "")
            out["tool_calls"].append(
                {
                    "id": str(call_id or ""),
                    "type": "function",
                    "function": {"name": str(name or ""), "arguments": scrub(json.dumps(args or {}, ensure_ascii=False))},
                }
            )
    return out


def build_sample(
    prompt: list[Any],
    reply: Any,
    *,
    provider: str,
    model: str,
    agent: str,
    temperature: float | None,
    tools: list[str] | None = None,
    workspace: str = "",
) -> dict[str, Any]:
    messages = [message_to_dict(item) for item in prompt]
    messages.append(message_to_dict(reply))
    return {
        "id": uuid.uuid4().hex,
        "ts": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "kind": KIND_GENERATION,
        "agent": agent or "bilinmeyen",
        "provider": provider,
        "model": model,
        "temperature": temperature,
        "workspace": workspace,
        "messages": messages,
        "tools": list(tools or []),
    }


# ---------------------------------------------------------------- yazma (arka plan)

_queue: "queue.Queue[dict[str, Any] | None]" = queue.Queue(maxsize=2000)
_worker: threading.Thread | None = None
_worker_lock = threading.Lock()
_file_lock = threading.Lock()
_table_ready: set[str] = set()


def _ensure_worker() -> None:
    global _worker
    with _worker_lock:
        if _worker is None or not _worker.is_alive():
            _worker = threading.Thread(target=_run, name="training-data", daemon=True)
            _worker.start()


def _run() -> None:
    while True:
        sample = _queue.get()
        try:
            if sample is not None:
                _write(sample)
        except Exception as exc:  # kayıt hiçbir zaman uygulamayı düşürmez
            logger.warning("Eğitim verisi yazılamadı: %s", type(exc).__name__)
        finally:
            _queue.task_done()


def record_sample(sample: dict[str, Any]) -> None:
    """Örneği sıraya alır. Kuyruk doluysa sessizce atlar; çağıranı asla bekletmez."""
    if not enabled():
        return
    try:
        _ensure_worker()
        _queue.put_nowait(sample)
    except queue.Full:
        logger.warning("Eğitim verisi kuyruğu dolu; örnek atlandı.")
    except Exception as exc:
        logger.warning("Eğitim verisi kuyruğa alınamadı: %s", type(exc).__name__)


def flush(timeout: float = 10.0) -> None:
    """Bekleyen örnekler yazılana kadar bekler (testler ve kapanış için)."""
    done = threading.Event()

    def waiter() -> None:
        _queue.join()
        done.set()

    threading.Thread(target=waiter, daemon=True).start()
    done.wait(timeout)


atexit.register(flush, 3.0)


def _write(sample: dict[str, Any]) -> None:
    if _file_sink_on():
        _write_file(sample)
    _write_database(sample)


def _write_file(sample: dict[str, Any]) -> None:
    folder = data_dir()
    day = str(sample.get("ts") or "")[:10] or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    line = json.dumps(sample, ensure_ascii=False, separators=(",", ":"))
    with _file_lock:
        folder.mkdir(parents=True, exist_ok=True)
        with (folder / f"uretimler-{day}.jsonl").open("a", encoding="utf-8", newline="\n") as handle:
            handle.write(line + "\n")


def _write_database(sample: dict[str, Any]) -> None:
    from tools.json_store import database_url

    url = database_url()
    if not url:
        return
    from storage import postgres

    pool = postgres.get_pool(url)
    with pool.connection() as conn:
        if url not in _table_ready:
            # Şema normalde açılışta kurulur; eski bir veritabanında tablo yoksa burada eklenir (idempotent).
            conn.execute(
                "create table if not exists training_samples ("
                "id text primary key, created_at timestamptz not null default now(), "
                "kind text not null default 'agent_generation', agent text, provider text, model text, "
                "workspace text, sample jsonb not null, position integer not null default 0, "
                "extra jsonb not null default '{}'::jsonb)"
            )
            _table_ready.add(url)
        conn.execute(
            "insert into training_samples (id, kind, agent, provider, model, workspace, sample) "
            "values (%s, %s, %s, %s, %s, %s, %s) on conflict (id) do nothing",
            (
                sample["id"],
                sample.get("kind") or KIND_GENERATION,
                sample.get("agent"),
                sample.get("provider"),
                sample.get("model"),
                sample.get("workspace"),
                postgres._jsonb(sample),
            ),
        )


# ---------------------------------------------------------------- LangChain geri çağrısı


def training_callbacks(*, provider: str, model: str, agent: str = "", temperature: float | None = None) -> list | None:
    """Toplama açıksa modele takılacak geri çağrı listesi; kapalıysa None."""
    if not enabled():
        return None
    return [_callback_class()(provider=provider, model=model, agent=agent, temperature=temperature)]


@cache
def _callback_class() -> type:
    """LangChain geri çağrı sınıfı ilk kullanımda kurulur: langchain_core'u açılışta yüklemek ~4 MB RAM'dir."""
    try:  # langchain-core zaten bağımlılıktır; yine de içe aktarma hatası uygulamayı durdurmasın
        from langchain_core.callbacks import BaseCallbackHandler
    except Exception:  # pragma: no cover
        BaseCallbackHandler = object  # type: ignore[assignment,misc]

    class TrainingCallback(BaseCallbackHandler):  # type: ignore[misc,valid-type]
        raise_error = False
        run_inline = False

        def __init__(self, *, provider: str, model: str, agent: str, temperature: float | None) -> None:
            self.provider = provider
            self.model = model
            self.agent = agent
            self.temperature = temperature
            self._prompts: dict[Any, list[Any]] = {}
            self._tools: dict[Any, list[str]] = {}
            self._agents: dict[Any, str] = {}

        def on_chat_model_start(self, serialized: Any, messages: list[list[Any]], *, run_id: Any = None, **kwargs: Any) -> None:
            try:
                self._prompts[run_id] = list(messages[0]) if messages else []
                self._agents[run_id] = self.agent or _agent.get()
                invocation = kwargs.get("invocation_params") or {}
                names: list[str] = []
                for tool in invocation.get("tools") or []:
                    function = tool.get("function") if isinstance(tool, dict) else None
                    if isinstance(function, dict) and function.get("name"):
                        names.append(str(function["name"]))
                self._tools[run_id] = names
            except Exception:
                pass

        def on_llm_end(self, response: Any, *, run_id: Any = None, **kwargs: Any) -> None:
            prompt = self._prompts.pop(run_id, None)
            tools = self._tools.pop(run_id, [])
            agent = self._agents.pop(run_id, "") or self.agent
            if prompt is None:
                return
            try:
                reply = response.generations[0][0].message
            except Exception:
                return
            try:
                from tools import workspace

                sample = build_sample(
                    prompt,
                    reply,
                    provider=self.provider,
                    model=self.model,
                    agent=agent,
                    temperature=self.temperature,
                    tools=tools,
                    workspace=workspace.current(),
                )
                record_sample(sample)
            except Exception as exc:
                logger.warning("Eğitim örneği hazırlanamadı: %s", type(exc).__name__)

        def on_llm_error(self, error: BaseException, *, run_id: Any = None, **kwargs: Any) -> None:
            self._prompts.pop(run_id, None)
            self._tools.pop(run_id, None)
            self._agents.pop(run_id, None)

    return TrainingCallback


def __getattr__(name: str) -> Any:
    if name == "TrainingCallback":
        return _callback_class()
    raise AttributeError(name)
