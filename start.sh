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

# RUST_FRONT=1: Rust ön sunucu PORT'u dinler, Python 127.0.0.1:$PY_PORT'ta (varsayılan 8001) arkada çalışır.
# Taşınmamış her istek Python'a aktarılır. Geri dönmek için RUST_FRONT'u kaldırmak yeter (bkz. rust/README.md).
if [ "${RUST_FRONT:-}" = "1" ]; then
  BIN="${RUST_BIN:-/app/bin/bcd-server}"
  [ -x "$BIN" ] || BIN="./rust/target/release/bcd-server"
  if [ ! -x "$BIN" ]; then
    echo "UYARI: RUST_FRONT=1 ama bcd-server ikilisi yok ($BIN); yalnız Python başlatılıyor." >&2
    exec python -m deploy.private_server
  fi
  PY_PORT="${PY_PORT:-8001}"
  # Python ile Rust arasındaki köprü sırrı; verilmediyse her açılışta üretilir.
  if [ -z "${INTERNAL_TOKEN:-}" ]; then
    INTERNAL_TOKEN="$(python -c 'import secrets; print(secrets.token_hex(24))')"
  fi
  export INTERNAL_TOKEN
  if [ -z "${RUST_BIND:-}" ]; then
    if [ "$(python -c 'from config import cloud_mode; print(1 if cloud_mode() else 0)')" = "1" ]; then
      RUST_BIND="0.0.0.0:$PORT"
    else
      HOST="${BIND_IP:-127.0.0.1}"; HOST="${HOST%%,*}"
      RUST_BIND="$HOST:$PORT"
    fi
  fi
  PORT="$PY_PORT" UPSTREAM_ONLY=1 python -m deploy.private_server &
  PY_PID=$!
  # Python şema/ilk veri hazırlığını bitirip sağlık ucuna cevap verene dek bekle.
  tries=0
  until python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:$PY_PORT/api/health', timeout=2)" 2>/dev/null; do
    tries=$((tries + 1))
    if [ "$tries" -gt 90 ] || ! kill -0 "$PY_PID" 2>/dev/null; then
      echo "Python arka sunucusu açılamadı." >&2
      kill "$PY_PID" 2>/dev/null || true
      exit 1
    fi
    sleep 1
  done
  APP_ROOT="${APP_ROOT:-$(pwd)}" PYTHON_UPSTREAM="http://127.0.0.1:$PY_PORT" RUST_BIND="$RUST_BIND" "$BIN" &
  RUST_PID=$!
  trap 'kill "$PY_PID" "$RUST_PID" 2>/dev/null; exit 0' TERM INT
  # Süreçlerden biri düşerse konteyner de düşer (platform yeniden başlatır).
  while kill -0 "$PY_PID" 2>/dev/null && kill -0 "$RUST_PID" 2>/dev/null; do sleep 2; done
  kill "$PY_PID" "$RUST_PID" 2>/dev/null || true
  exit 1
fi

exec python -m deploy.private_server
