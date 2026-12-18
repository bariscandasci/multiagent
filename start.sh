#!/bin/sh
# Bulut ve konteyner başlangıcı. Şema ve ilk veri aktarımı sunucu açılırken kendiliğinden yapılır.
# PORT platform tarafından verilir (Railway/Render/Fly); yoksa 8000.
set -e
# "sh start.sh cloud": bulut modu (Procfile). Railway/Render/Fly ortamı zaten kendiliğinden tanınır.
# Platformlar Procfile komutunu kabuk olmadan çalıştırabildiği için ortam değişkeni burada atanır.
if [ "$1" = "cloud" ]; then
  export DEPLOY_MODE=cloud
fi
export PORT="${PORT:-8000}"
# glibc her iş parçacığı için ayrı bellek havuzu açar; 2 ile sınırlamak RSS'i belirgin düşürür.
export MALLOC_ARENA_MAX="${MALLOC_ARENA_MAX:-2}"
exec python -m deploy.private_server
