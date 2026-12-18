"""LangChain `@tool` nesneleri ilk erişimde kurulur.

`langchain_core.tools` içe aktarması açılışı yaklaşık 0.3 sn yavaşlatır; defter ve proje
fonksiyonlarını yalnız kullanan modüller (ör. api.app, api.pdf_export) bunu ödemesin diye
`@lazy.tool` düz fonksiyonu saklar, ad ve liste ilk kez istendiğinde `langchain_core.tools.tool`
ile sarılır. `from modul import ad` ve `modul.ad` her ikisi de çalışır.
"""

from __future__ import annotations

import threading
from typing import Any, Callable


class LazyTools:
    def __init__(self, module_globals: dict[str, Any], lists: dict[str, tuple[str, ...]]) -> None:
        self._globals = module_globals
        self._lists = lists
        self._plain: dict[str, Callable[..., Any]] = {}
        self._lock = threading.Lock()

    def tool(self, fn: Callable[..., Any]) -> Callable[..., Any]:
        self._plain[fn.__name__] = fn
        return fn

    def install(self) -> None:
        """Modülün sonunda çağrılır: düz fonksiyonları kaldırır, `__getattr__` ekler."""
        for name in self._plain:
            self._globals.pop(name, None)
        module_name = self._globals.get("__name__", "?")

        def __getattr__(name: str) -> Any:
            if name in self._plain or name in self._lists:
                self._build()
                return self._globals[name]
            raise AttributeError(f"module {module_name!r} has no attribute {name!r}")

        self._globals["__getattr__"] = __getattr__

    def _build(self) -> None:
        with self._lock:
            if all(name in self._globals for name in self._plain):
                return
            from langchain_core.tools import tool

            for name, fn in self._plain.items():
                self._globals[name] = tool(fn)
            for list_name, names in self._lists.items():
                self._globals[list_name] = [self._globals[n] for n in names]
