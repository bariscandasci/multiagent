"""Sunucu açılışında çalışan hazırlık: ortam denetimi, şema ve ilk veri aktarımı.

`python -m storage.migrate --schema --import` komutunu elle çalıştırmak gerekmez:
- Şema (`storage/schema.sql`) her açılışta uygulanır; dosya `if not exists` ile
  yazıldığı için mevcut tablolara ve veriye dokunmaz.
- `data/` içeriği yalnız ilk kurulumda, veritabanı boşken aktarılır. Veritabanında
  zaten veri varsa (ör. daha önce elle aktarıldıysa) hiçbir şey ezilmez.
"""

from __future__ import annotations

from pathlib import Path

from config import ROOT, admin_credentials, cloud_mode, get_settings

MARKER = "storage:bootstrap"
DATA_TABLES = ("app_users", "expenses", "chat_sessions", "projects", "documents", "communities", "office_messages")


class StartupError(RuntimeError):
    """Sunucunun açılmasını engelleyen, kullanıcıya gösterilecek sorun."""


def check_environment() -> list[str]:
    """Açılışı durdurmayan uyarılar. Durdurması gereken sorunlarda StartupError fırlatır."""
    settings = get_settings()
    warnings: list[str] = []
    if cloud_mode():
        _check_cloud(settings)
    elif not (ROOT / ".env").is_file():
        warnings.append(".env dosyası bulunamadı; varsayılan ayarlarla açılıyor (.env.example dosyasını kopyalayın).")
    if bool(settings.admin_username) != bool(settings.admin_password):
        raise StartupError("ADMIN_USERNAME ve ADMIN_PASSWORD birlikte dolu olmalı (biri boş). .env dosyasını düzeltin.")
    if admin_credentials() is None:
        warnings.append("ADMIN_USERNAME/ADMIN_PASSWORD boş: giriş kapalı, arayüz herkese açık yerel kurucu olarak çalışır.")
    url = settings.database_url
    if url and not url.startswith(("postgresql://", "postgres://")):
        raise StartupError("DATABASE_URL 'postgresql://' ile başlamalı. Supabase > Connect > Session pooler adresini kullanın.")
    if not settings.configured:
        warnings.append("LLM anahtarı yok (GEMINI_API_KEY / OPENAI_API_KEY): ajanlar örnek (mock) yanıt verir.")
    return warnings


def _check_cloud(settings) -> None:
    """Bulutta sunucu internete açıktır; korumasız veya veri kaybedecek şekilde açılmaz."""
    import os

    missing = []
    if admin_credentials() is None:
        missing.append("ADMIN_USERNAME ve ADMIN_PASSWORD (giriş kapalıyken herkes kurucu olur)")
    if len(os.getenv("SESSION_SECRET", "").strip()) < 32:
        missing.append("SESSION_SECRET (en az 32 karakter; örn. python -c \"import secrets;print(secrets.token_hex(32))\")")
    if not settings.database_url:
        missing.append("DATABASE_URL (bulut diski kalıcı değil; veri her dağıtımda silinir)")
    if settings.team_invite_code == "BCD-2026":
        missing.append("TEAM_INVITE_CODE (varsayılan davet kodu herkesçe bilinir)")
    if missing:
        raise StartupError("Bulut modunda şu ortam değişkenleri zorunlu: " + "; ".join(missing))


def _connect_error(exc: BaseException) -> StartupError:
    text = str(exc)
    if "password authentication failed" in text:
        hint = "Veritabanı şifresi yanlış. DATABASE_URL içindeki şifreyi kontrol edin (özel karakterler URL kodlu olmalı)."
    elif "does not exist" in text:
        hint = "DATABASE_URL içindeki veritabanı adı bulunamadı (Supabase'de genellikle 'postgres')."
    elif "could not translate host name" in text or "Name or service not known" in text:
        hint = "Veritabanı sunucu adı çözülemedi. DATABASE_URL adresini ve internet bağlantısını kontrol edin."
    elif "timeout" in text.lower() or "timed out" in text.lower():
        hint = "Veritabanına bağlanırken zaman aşımı. Supabase projesi duraklatılmış olabilir veya ağ engelliyor."
    else:
        hint = "Veritabanına bağlanılamadı."
    return StartupError(f"{hint} ({type(exc).__name__}: {text.splitlines()[0] if text else ''})")


def _has_data(conn) -> bool:
    for table in DATA_TABLES:
        if conn.execute(f"select exists (select 1 from {table}) as found").fetchone()["found"]:
            return True
    return False


def prepare_database(data_dir: Path | None = None) -> str:
    """Şemayı kurar; ilk kurulumda data/ içeriğini aktarır. Ne yapıldığını döndürür."""
    url = get_settings().database_url
    if not url:
        return "DATABASE_URL boş: veri data/ klasöründeki dosyalarda tutulur."
    from psycopg.types.json import Jsonb

    from storage import postgres

    import psycopg

    # Havuz başarısız bağlantıyı sessizce yeniden dener; önce tek, kısa bir denemeyle net hata ver.
    try:
        psycopg.connect(url, connect_timeout=5, prepare_threshold=None).close()
    except Exception as exc:
        raise _connect_error(exc) from exc
    try:
        postgres.apply_schema(url)
    except Exception as exc:
        postgres.close_pool()
        raise _connect_error(exc) from exc
    with postgres.get_pool(url).connection() as conn:
        marked = conn.execute("select 1 from app_settings where key = %s", (MARKER,)).fetchone()
        if marked:
            return "Veritabanı hazır."
        fresh = not _has_data(conn)
    note = "Veritabanı hazır (mevcut veri korundu)."
    if fresh:
        from storage.migrate import DATA, import_documents, import_office

        source = data_dir or DATA
        counts = import_documents(url, source) if source.is_dir() else {}
        counts.update(import_office(url, source / "bcd_ofis.db"))
        total = sum(value for key, value in counts.items() if key != "atlanan")
        note = f"İlk kurulum: şema kuruldu, data/ klasöründen {total} kayıt aktarıldı."
    with postgres.get_pool(url).connection() as conn:
        conn.execute(
            "insert into app_settings (key, value) values (%s, %s) on conflict (key) do nothing",
            (MARKER, Jsonb({"imported": fresh})),
        )
    return note


def run() -> None:
    """Açılış denetimi. Sorun varsa anlaşılır mesajla SystemExit verir."""
    try:
        for warning in check_environment():
            print(f"UYARI: {warning}")
        message = prepare_database()
    except StartupError as exc:
        raise SystemExit(f"Sunucu başlatılamadı: {exc}") from exc
    print(message)
