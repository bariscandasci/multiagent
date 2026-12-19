# --- Rust modülleri (rust/*, PyO3 abi3): Okey 101 kural katmanı (per, ıstaka, en iyi bölüm, dizilim) ve klasik okey per kontrolü. Derleme başarısız olursa imaj hata verir;
# --- çalışma zamanında modül yoksa uygulama Python çözücüye düşer (api/okey101_rules.py).
FROM rust:1-slim-bookworm AS rust-ext
WORKDIR /build
COPY rust ./rust
RUN for crate in okey101-rules-rs tablegames-rs; do \
      (cd rust/$crate && cargo build --release --lib --features python-module --locked \
        && cp target/release/lib$(echo $crate | tr - _).so python/$(echo $crate | tr - _)/_native.abi3.so); \
    done

FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MALLOC_ARENA_MAX=2 \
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

# Rust modülü site-packages'a girer; `import okey101_rules_rs` api/okey101_rules.py tarafından kullanılır.
COPY --from=rust-ext /build/rust/okey101-rules-rs/python/okey101_rules_rs /usr/local/lib/python3.11/site-packages/okey101_rules_rs
COPY --from=rust-ext /build/rust/tablegames-rs/python/tablegames_rs /usr/local/lib/python3.11/site-packages/tablegames_rs
RUN python -c "import okey101_rules_rs, tablegames_rs; assert okey101_rules_rs.best_melds([], {'c': 'K', 'v': 1})['score'] == 0 and tablegames_rs.can_partition_melds([])"

# PYTHONDONTWRITEBYTECODE açık olduğu için kod çalışma anında .pyc üretmez; imaj kurulurken derlenir (açılışı hızlandırır).
RUN python -m compileall -q -j 0 /app/api /app/agents /app/tools /app/memory /app/storage /app/deploy /app/config.py /app/main.py

# DejaVu gömülü PDF, imajda font dosyaları eksikse burada durur.
RUN python -c "from api.pdf_export import build_proposal_pdf; pdf = build_proposal_pdf('Deneme', {'executive': 'İstanbul — şğüöçı'}); assert bytes(pdf[:4]) == b'%PDF' and len(pdf) > 800"

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/api/health' % os.environ.get('PORT', '8000'), timeout=4)"

# Tek süreç. Özel ağda (docker compose) yalnız 127.0.0.1 ve BIND_IP dinlenir.
# Bulutta (DEPLOY_MODE=cloud veya Railway/Render/Fly) 0.0.0.0:$PORT dinlenir; bkz. start.sh.
CMD ["sh", "start.sh"]
