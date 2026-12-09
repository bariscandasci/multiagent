# Rust ön sunucusu (rust/): WITH_RUST=0 ile derleme atlanır, RUST_FRONT=1 olmadıkça zaten kullanılmaz.
ARG WITH_RUST=1

FROM rust:1-slim-bookworm AS rust-build-1
WORKDIR /build
COPY rust/Cargo.toml rust/Cargo.lock ./
COPY rust/src ./src
RUN cargo build --release --locked \
    && mkdir -p /out && cp target/release/bcd-server /out/bcd-server

FROM python:3.11-slim AS rust-build-0
RUN mkdir -p /out && : > /out/bcd-server

FROM rust-build-${WITH_RUST} AS rustbin

FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

RUN groupadd --gid 1000 appuser \
    && useradd --uid 1000 --gid appuser --create-home --home-dir /home/appuser --shell /usr/sbin/nologin appuser \
    && pip install --no-cache-dir --upgrade pip \
    && rm -rf /root/.cache /tmp/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    && pip uninstall -y pytest \
    && rm -rf /root/.cache /tmp/*

COPY --chown=appuser:appuser . .
# Boş yer tutucu çalıştırılabilir değildir; start.sh bu durumda yalnız Python'u başlatır.
COPY --from=rustbin --chown=appuser:appuser /out/bcd-server /app/bin/bcd-server

# DejaVu gömülü PDF, imajda font dosyaları eksikse burada durur.
RUN python -c "from api.pdf_export import build_proposal_pdf; pdf = build_proposal_pdf('Deneme', {'executive': 'İstanbul — şğüöçı'}); assert bytes(pdf[:4]) == b'%PDF' and len(pdf) > 800"

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/api/health' % os.environ.get('PORT', '8000'), timeout=4)"

# Tek süreç. Özel ağda (docker compose) yalnız 127.0.0.1 ve BIND_IP dinlenir.
# Bulutta (DEPLOY_MODE=cloud veya Railway/Render/Fly) 0.0.0.0:$PORT dinlenir; bkz. start.sh.
CMD ["sh", "start.sh"]
