"""ComWit araçları (LangChain araç listeleri ilk erişimde yüklenir)."""

from __future__ import annotations

from typing import Any

__all__ = ["FINANCE_TOOLS", "GITHUB_TOOLS"]


def __getattr__(name: str) -> Any:
    if name == "FINANCE_TOOLS":
        from tools.finance_tools import FINANCE_TOOLS

        return FINANCE_TOOLS
    if name == "GITHUB_TOOLS":
        from tools.github_tools import GITHUB_TOOLS

        return GITHUB_TOOLS
    raise AttributeError(f"module 'tools' has no attribute {name!r}")
