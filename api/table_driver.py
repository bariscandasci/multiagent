"""Okey 101 arka plan sürücüsü: bot adımları ve tur süresi.

Eski yapıda botlar, oyuncunun isteği içinde `time.sleep` ile senkron oynuyordu; bu yüzden oyun donuyordu.
Burada masa başına tek bir asyncio görevi çalışır: bir sonraki otomatik işleme kadar uyur (bot için 0,8 sn,
insan için tur süresi), adımı uygular ve her oyuncuya kendi görünümünü yayınlar. İnsan hamle yapınca görev
`kick` ile uyandırılır.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

log = logging.getLogger("bcd.table_driver")


class TableDriver:
    def __init__(self) -> None:
        self._tasks: dict[str, asyncio.Task] = {}
        self._wake: dict[str, asyncio.Event] = {}

    def kick(self, hub: Any, table_id: str) -> None:
        """Masa durumu değişti: görev yoksa başlat, varsa yeniden hesaplaması için uyandır."""
        from api.table_games import get_table_games

        table = get_table_games().tables.get(table_id)
        if not table or table["kind"] not in ("okey101", "duzokey"):
            return
        loop = asyncio.get_running_loop()
        task = self._tasks.get(table_id)
        if task is not None and not task.done() and task.get_loop() is loop:
            self._wake[table_id].set()
            return
        wake = asyncio.Event()
        self._wake[table_id] = wake
        self._tasks[table_id] = loop.create_task(self._run(hub, table_id, wake))

    async def _run(self, hub: Any, table_id: str, wake: asyncio.Event) -> None:
        from api.table_games import get_table_games

        try:
            while True:
                games = get_table_games()
                due = games.next_due(table_id)
                if due is None:
                    return
                try:
                    await asyncio.wait_for(wake.wait(), timeout=due)
                    wake.clear()
                    continue
                except asyncio.TimeoutError:
                    pass
                if games.run_due(table_id):
                    await hub.fanout_game(table_id, kick=False)
                else:
                    await asyncio.sleep(0.05)
        except asyncio.CancelledError:
            raise
        except Exception:  # sürücü ölürse masa donmasın: bir sonraki hamlede yeniden başlar
            log.exception("Okey 101 sürücüsü durdu: %s", table_id)


_driver = TableDriver()


def get_driver() -> TableDriver:
    return _driver
