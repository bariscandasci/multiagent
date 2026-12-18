"""Grafik kurucusu (langgraph ilk kullanımda yüklenir; ``agents.catalog`` gibi alt modüller onu çekmez)."""

from __future__ import annotations

from typing import Any

__all__ = ["build_graph"]


def __getattr__(name: str) -> Any:
    if name == "build_graph":
        from agents.graph import build_graph

        return build_graph
    raise AttributeError(f"module 'agents' has no attribute {name!r}")
