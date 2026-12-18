# --- Rust çözücü (rust/okey101-rs, PyO3 abi3): Okey 101 per bölümleme. Derleme başarısız olursa imaj hata verir;
# --- çalışma zamanında modül yoksa uygulama Python çözücüye düşer (api/okey101.py).
FROM rust:1-slim-bookworm AS okey101-rs
WORKDIR /build
COPY rust/okey101-rs/Cargo.toml rust/okey101-rs/Cargo.lock rust/okey101-rs/build.rs ./
COPY rust/okey101-rs/src ./src
COPY rust/okey101-rs/python ./python
RUN cargo build --release --lib --features python-module --locked \
    && cp target/release/libokey101_rs.so python/okey101_rs/_native.abi3.so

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

# Rust modülü site-packages'a girer; `import okey101_rs` api/okey101.py tarafından kullanılır.
COPY --from=okey101-rs /build/python/okey101_rs /usr/local/lib/python3.11/site-packages/okey101_rs
RUN python -c "import okey101_rs; assert okey101_rs.best_melds([], {'c': 'K', 'v': 1})['score'] == 0"

# DejaVu gömülü PDF, imajda font dosyaları eksikse burada durur.
RUN python -c "from api.pdf_export import build_proposal_pdf; pdf = build_proposal_pdf('Deneme', {'executive': 'İstanbul — şğüöçı'}); assert bytes(pdf[:4]) == b'%PDF' and len(pdf) > 800"

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/api/health' % os.environ.get('PORT', '8000'), timeout=4)"

# Tek süreç. Özel ağda (docker compose) yalnız 127.0.0.1 ve BIND_IP dinlenir.
# Bulutta (DEPLOY_MODE=cloud veya Railway/Render/Fly) 0.0.0.0:$PORT dinlenir; bkz. start.sh.
CMD ["sh", "start.sh"]
