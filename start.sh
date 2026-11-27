#!/bin/sh
# Bulut ve konteyner başlangıcı. Şema ve ilk veri aktarımı sunucu açılırken kendiliğinden yapılır.
# PORT platform tarafından verilir (Railway/Render/Fly); yoksa 8000.
set -e
export PORT="${PORT:-8000}"
exec python -m deploy.private_server
