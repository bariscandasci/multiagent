# Sadece kişisel / özel ağ kurulumu

Komuta merkezi genel internete açılmaz. Süreç `127.0.0.1:8000` adresini dinler. `BIND_IP` bir Tailscale adresi ise o arayüz de açılır. `0.0.0.0` ve genel bir IP reddedilir. Caddy başlatılmaz; 80 ve 443 yayınlanmaz.

`data/` konteynerin dışındadır. Yeniden oluşturma hafıza, ajan ayarları, CRM ve finans defterini silmez.

## 1. Docker

Ubuntu üzerinde:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
```

Oturumu kapatıp açın. `docker compose version` komutu sürümü göstermelidir.

## 2. Tailscale

Sunucuyu tailnet'e alın. Sağlayıcının güvenlik duvarında 8000 portunu genel internete açmayın.

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
tailscale ip -4
```

## 3. Ortam

```bash
cp .env.example .env
```

Canlı kurulum kilidi: `ADMIN_USERNAME` ve `ADMIN_PASSWORD` ikisi birden dolu olmalıdır. Biri boşsa kimlik doğrulama kapalı kalır. Bu haliyle servisi başlatmayın.

Ayrıca doldurun:

- `LLM_PROVIDER=gemini`
- `GEMINI_API_KEY` veya virgüllü `GEMINI_API_KEYS`
- `GEMINI_FALLBACK_MODEL`
- `LLM_RPM` ve `LLM_FALLBACK_RPM`
- `DATABASE_URL` — Supabase "Session pooler" adresi. Boş bırakılırsa veri `data/` dosyalarında kalır. Doluysa şema ve ilk veri aktarımı sunucu açılırken kendiliğinden yapılır.
- `BIND_IP` — yalnız bu makine için `127.0.0.1`. Telefonda veya başka bilgisayarda açacaksanız `tailscale ip -4` çıktısı.

`data/` ve `backups/` uid 1000 ile yazılabilir olmalıdır:

```bash
mkdir -p data backups
sudo chown -R 1000:1000 data backups
```

## 4. Başlatma

```bash
docker compose up -d --build
docker compose ps
```

Sunucunun kendisinden:

```bash
curl -fsS http://127.0.0.1:8000/api/health
curl -fsS http://127.0.0.1:8000/robots.txt
```

Sağlık gövdesinde `status` değeri `ok`, `version` değeri `1.0.0` olur. Bu iki uç parola istemez. Arayüz ve diğer API uçları `ADMIN_USERNAME` / `ADMIN_PASSWORD` ister.

Tailscale istemcisinden adres `http://<BIND_IP>:8000` olur. Sunucunun genel IP'sinde 8000 dinleyicisi yoktur.

## 5. Loglar

```bash
docker compose logs -f app
docker compose logs -f backup
```

## 6. Yedek ve geri dönüş

`backup` servisi açılışta ve sonra her 24 saatte bir `backups/bcd-data-YYYYMMDDTHHMMSSZ.tar.gz` yazar. 14 günden eski arşivleri siler.

```bash
docker compose stop app
tar -tzf backups/bcd-data-YYYYMMDDTHHMMSSZ.tar.gz
tar -xzf backups/bcd-data-YYYYMMDDTHHMMSSZ.tar.gz
docker compose start app
```

Arşiv `data/` köküyle açılır. Komut proje dizininde çalıştırılmalıdır. `YYYYMMDDTHHMMSSZ` yerine dosya adındaki damgayı yazın.

## Rust ön sunucu (isteğe bağlı, kademeli geçiş)

Rust (`rust/`) önde durur, taşınmayan her şeyi Python'a aktarır. Varsayılan KAPALI; açmak için `.env`:

```
RUST_FRONT=1            # Rust :PORT'ta, Python 127.0.0.1:PY_PORT'ta
HUB_LINK=1              # (ops.) WebSocket'leri tek çoğullanmış hatla Python hub'ına taşır
```

- **İkili:** Docker imajı varsayılan olarak Rust'ı derler (`WITH_RUST=1`). Hızlı derleme için `--build-arg WITH_RUST=0`; ikili yoksa `start.sh` uyarı verip Python-only çalışır.
- **Ayarlar:** `PY_PORT` (8001), `INTERNAL_TOKEN` (boşsa otomatik üretilir), `RUST_BIND` (varsayılan: bulutta `0.0.0.0:$PORT`, değilse `BIND_IP`'in ilk adresi), `HUB_MAX_FRAME` (1 MiB), `HUB_RATE` (120/sn), `HUB_BURST` (240).
- **İzleme:** `GET /rust/health`, `GET /rust/metrics` (açık bağlantı, kare, düşen, aşırı büyük, hız sınırı, hızlı sinyal). `dropped`/`rate_closed` sürekli artıyorsa sınırlar gerçek trafiğe dar.
- **Süreç gözetimi:** Rust ya da Python düşerse `start.sh` ikisini de kapatıp 1 ile çıkar; konteyner/servis yöneticisi yeniden başlatmalı (`restart: unless-stopped`).
- **Kademeli geçiş:** (1) Staging'de `RUST_FRONT=1`, `HUB_LINK` kapalı; birkaç gün izle. (2) `HUB_LINK=1` aç; `scripts/browser_hub_check.js` ile iki tarayıcı denemesi yap. (3) Üretimde aynı sırayla aç. Her adımda `/rust/metrics` ve Python loglarını izle.
- **Geri dönüş:** `.env`'den `RUST_FRONT`'u (ya da yalnız `HUB_LINK`'i) sil, yeniden başlat. Veri formatı değişmedi; Python tek başına aynı veriyi okur.
- **Bilinen sınırlar:** OAuth/Steam, PDF dışa aktarma, materyal yükleme, üniversite senkronizasyonu, oyunlar, bot motoru ve müzik botu Python'da kalır. Postgres'te kullanıcı kaydına yalnız Python yazar. Docker imaj derlemesi bu ortamda denenemedi (Docker yok); CI `rust.yml` yalnız ikiliyi derler.

## Notlar

### Mevcut veriyi Supabase'e taşıma (bir kez)

1. `.env` içine `DATABASE_URL` satırını yazın (Supabase: Connect → Session pooler).
2. Uygulamayı durdurun ve proje klasöründe çalıştırın:
   - Docker: `docker compose run --rm app python -m storage.migrate --schema --import`
   - Python: `pip install -r requirements.txt` ardından `python -m storage.migrate --schema --import`
3. Uygulamayı yeniden başlatın. `data/` klasörü yedek olarak kalır; uygulama artık ondan okumaz.

`DATABASE_URL` doluyken veri Supabase'dedir ve `backup` servisi yalnız `data/` klasörünü arşivler. Veritabanı yedeği için Supabase panelindeki yedekleri veya `pg_dump "$DATABASE_URL"` komutunu kullanın.

Uvicorn tek süreçtir. Hız sınırı ve JSON kilitleri bu süreçte durur. `./data:/app/data` bağlantısı `hafiza.json`, `ajan_ayarlari.json`, `crm.json`, `finans/giderler.json` ve `projeler/` kayıtlarını taşır. Her yanıt `X-Robots-Tag: noindex, nofollow` taşır.

## Bulut (7/24, bilgisayar kapalıyken de açık)

Railway, Render, Fly.io veya herhangi bir Docker sunucusu kök dizindeki `Dockerfile` ile çalışır. Konteyner `start.sh` ile açılır, platformun verdiği `PORT` üzerinde `0.0.0.0` dinler; Railway/Render/Fly ortamı kendiliğinden tanınır, başka bir sunucuda `DEPLOY_MODE=cloud` yazın.

Bulutta sunucu internete açık olduğu için şunlar olmadan açılmaz (eksik olanı açılışta yazar):

- `ADMIN_USERNAME`, `ADMIN_PASSWORD`
- `SESSION_SECRET` — en az 32 karakter: `python -c "import secrets; print(secrets.token_hex(32))"`
- `DATABASE_URL` — Supabase "Session pooler" adresi (bulut diski kalıcı değildir)
- `TEAM_INVITE_CODE` — varsayılan `BCD-2026` dışında bir kod

Ayrıca: `LLM_PROVIDER=gemini`, `GEMINI_API_KEY`; ekler için `SUPABASE_URL` ve `SUPABASE_SERVICE_ROLE_KEY` (yoksa ekler her dağıtımda silinir).

Railway: GitHub deposunu bağlayın → servis `railway.json` ile Dockerfile'dan derlenir → Variables bölümüne yukarıdaki değerleri girin → Settings > Networking > Generate Domain. Render: "New > Blueprint" ile `render.yaml`. Docker sunucusu:

```bash
docker build -t bcd-ofis .
docker run -d --restart unless-stopped --env-file .env -e DEPLOY_MODE=cloud -e PORT=8000 -p 8000:8000 bcd-ofis
```

Adres hazır olunca masaüstü uygulaması için `BCD_SERVER_URL=https://<adres>` tanımlayın; arayüz aynı adresten sunulduğu için `PUBLIC_SERVER_URL` boş kalabilir.

## Windows bilgisayarda otomatik başlatma

Sunucu arkadaşınızın bilgisayarında kalacaksa, yönetici PowerShell'de proje klasöründe bir kez:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install_windows_service.ps1
```

Windows açılışında, kimse oturum açmadan arka planda başlar; çökerse 5 saniye sonra yeniden başlar. Log: `logs\server.log`. Kaldırmak için aynı komuta `-Uninstall` ekleyin. Bilgisayar kapalı veya uykudayken sunucu da kapalıdır.

## Masaüstü uygulaması (Windows) güncellemesi

Uygulama açılışta `https://<ofis-adresi>/updates/latest.yml` dosyasını okur. Yeni sürüm varsa indirip kurar ve yeniden başlar. Sunucuya ulaşamazsa yaklaşık 3,5 saniye sonra ofisi açar.

Yeni sürüm yayınlamak için:

1. `desktop-app/package.json` içindeki `version` değerini artırın (ör. `1.2.0` → `1.3.0`).
2. Windows'ta `desktop-app` klasöründe `npm install` ve `npm run dist` çalıştırın. Komut `BCD-Ofis-Setup.exe`, `latest.yml` ve `BCD-Ofis-Setup.exe.blockmap` dosyalarını `static/downloads/` altına kopyalar.
3. Sunucu bu bilgisayarda çalışıyorsa bu kadar; dosyalar `static/downloads/` altından sunulur.
4. Bulut (Railway) için: GitHub'da depo → Releases → **Draft a new release** → etiket `desktop-v1.3.0` → üç dosyayı sürükleyip bırakın → **Publish release**. Sunucu `/download/windows` ve `/updates/...` isteklerini en yeni `desktop-v*` release'e yönlendirir.
   Railway'de `GITHUB_TOKEN` tanımlı olmalıdır: GitHub → Settings → Developer settings → Fine-grained tokens → yalnız `bariscandasci/multiagent` deposu, **Contents: Read-only**.

Açık uygulamalar bir sonraki açılışta güncellenir. Ofis adresi değişirse `desktop-app/package.json` → `build.publish[0].url` ve `desktop-app/main.js` → `DEFAULT_SERVER_URL` güncellenmelidir. Uygulama `BCD_SERVER_URL` (ofis adresi) ve `BCD_UPDATE_URL` (güncelleme adresi) ortam değişkenleriyle başka sunucuya da yönlendirilebilir.

1.1.0 sürümü eski Tailscale adresine bağlıdır. Bu sürümü kullananlar ya 1.2.0 kurulumunu bir kez elle indirip kurar (`https://web-production-a8fb4588.up.railway.app/download/windows`), ya da eski sunucu son bir kez açıkken `static/downloads/` altında 1.2.0 dosyaları bulunursa uygulama kendiliğinden güncellenir.
