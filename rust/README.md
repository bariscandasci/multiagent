# bcd-server (Rust ön sunucu)

Axum sunucusu önde çalışır; Rust'a taşınmamış her istek Python (FastAPI) sunucusuna aktarılır.

```bash
cd rust && cargo run          # PYTHON_UPSTREAM (varsayılan http://127.0.0.1:8000) arkada çalışmalı
```

| Değişken | Anlamı |
|---|---|
| `RUST_BIND` | dinleme adresi (varsayılan `0.0.0.0:8080`) |
| `PYTHON_UPSTREAM` | Python sunucusunun adresi |
| `APP_ROOT` | depo kökü (`data/`, `.env` buradan okunur; varsayılan `..`) |
| `DATABASE_URL` | boşsa dosya/SQLite, doluysa PostgreSQL |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `TEAM_INVITE_CODE` | Python ile **aynı** değerler olmalı |
| `INTERNAL_TOKEN` | Python hub köprüsü için ortak sır; **iki süreçte de aynı** olmalı. Boşsa `social` Python'da kalır |

## Rust'ta olanlar
- `communities`: yalnız `GET /api/communities` (liste) ve `GET /api/communities/discover` (`INTERNAL_TOKEN` doluyken). Yazma uçları ve detay Python'da: detay, varsayılan topluluğun kanallarını ofis DB'sinden ve kurulu botları `bot_system`'den okur; yazmalar ise Python'ın süreç içi topluluk önbelleğini geçersiz kılma protokolü gerektirir.
- `support`, `account` (okuma + e-posta/parola/2FA/oturum/tercih yazma), `auth` (me; dosya arka ucunda login/register/logout), `social`.
- Postgres'te kullanıcı kaydına (login/register/logout/account yazma) yalnız Python yazar; bu uçlar Python'a aktarılır.
- Presence/WebSocket Python'da; Rust `social` bildirimlerini `/internal/hub/*` köprüsüyle iletir
  (bu yollar Rust üzerinden dışarıya **açılmaz**).

## Sınama
```bash
cargo test
python scripts/gen_rust_parity_fixture.py > rust/tests/fixtures/parity.json   # Python çıktısını yeniden üret
python scripts/rust_e2e.py                                                     # Rust + Python birlikte, dosya arka ucu
E2E_DATABASE_URL=postgresql://... python scripts/rust_e2e.py                   # aynısı PostgreSQL ile (şema yüklü olmalı)
```

- `/api/channel-meta/*` (sabitleme, bildirim tercihi, sıra, yerleşim): Rust (`INTERNAL_TOKEN` doluyken); yayınlar Python hub'ına `/internal/hub/broadcast` ve `/internal/hub/community` köprüsüyle gider. `/api/channels*` hub'a bağlı olduğundan Python'da kalır.
- `/api/bots/*` okuma uçları (`catalog`, `manageable`, `installed/{id}`, `commands`, `custom/mine`, `{bot_id}`): Rust. Resmi/öne çıkan katalog `rust/src/bots_catalog.json`'dan gelir; `tools/bot_system.py` kataloğu değişirse `python scripts/gen_bot_catalog.py` ile yeniden üretin. Kurma/kaldırma, özel bot oluşturma/yayınlama ve sohbet komut motoru Python'da kalır. Not: Python `commands` kurulu botları `set` ile gezdiği için sırası rastgeledir; Rust kurulum sırasını korur.
- Topluluk yazmaları (roller: ekle/düzenle/sil, üye rolü, atma, ayrılma): Rust. Dosyada Python ile ortak `flock` (`.<id>.json.lock`), Postgres'te `pg_advisory_xact_lock` + tek işlem; her yazım `app_settings` `communities:stamp` damgasını yükseltir. Python topluluk önbelleği dosyada mtime+boyut, Postgres'te damga (okumada en çok 0,5 sn gecikme; yazma öncesi `_require` her zaman tazeler) ile geçersiz kılınır. Hub bildirimleri `/internal/hub/community` ve `/internal/hub/drop` köprüsüyle gider. Aynı çekirdekle: oluşturma, ayar güncelleme (`PATCH /{id}`), davet yenileme, ajan anahtarı, kategoriler, kişisel ayarlar. `icon`/`banner_url` dolu isteklerde ek deposu Python'da olduğundan istek Python'a aktarılır. Ayrıca topluluk silme (Postgres'te gerçekten siler), katıl (davet kodu), herkese açık katıl (Keşfet örnek toplulukları dahil), boost, topluluk botu ekle/çıkar; karşılama kartı ve boost duyurusu Python bot motoruna `/internal/hub/after-join` ve `/internal/hub/boost-say` ile devredilir. Topluluk kanalları (`POST/DELETE /api/communities/{id}/channels…`, `PATCH/DELETE /api/channels/{id:ad}`, `spawn-temp`): Rust; hub yan etkileri (kanal olayları, `ensure_text_channel`, topluluk yenileme) tek `/internal/hub/channel` köprüsüyle, mesaj geçmişi silme Rust'ta. Ana topluluk (`bcd`) kanalları ofis veritabanı + hub'da olduğundan Python'da kalır (istek aktarılır). Postgres'te Python kanal erişim alanlarını kalıcı tutmadığı için geçici oda/oluşturucu davranışı yalnız dosya modunda e2e ile doğrulanır. Python'da kalanlar: ana topluluk kanal yazmaları, rol kuralları (`role-rules`). Köprü çağrıları artık 2xx dışı durumları loglar (yeni köprü yolu `PUBLIC_PATHS`'e eklenmediğinde sessiz 401 bir hata olarak yakalandı).
- `GET /api/communities/{id}` (ayrıntı): Rust. Ana topluluğun kanalları ofis veritabanından (`channels` / `office_channels`) okunur; Rust SQLite şemasına bu tablo `IF NOT EXISTS` ile eklendi (Python `init_db` boşsa tohumlar).
- Hesap profil yazmaları (`PATCH /api/account/{cosmetics,appearance,privacy}`): Rust (yalnız dosya kullanıcı deposu + `INTERNAL_TOKEN`); hub bildirimleri `/internal/hub/announce` ve `/internal/hub/appearance` köprüsüyle. Python'da kalanlar: username, disable/delete, connections, export, referral-link, card.
- WebSocket (`/ws/office`): Rust istemci bağlantısını sonlandırır ve kareleri olduğu gibi Python hub'ına aktarır (`src/ws.rs`; çerez/Basic, Origin, User-Agent ve X-Forwarded-* başlıkları iletilir). Yukarı akış önce bağlanır, bu yüzden kimlik reddi istemciye el sıkışma hatası (403) olarak döner. Hub durumu (kişiler, odalar, oyunlar, bot motoru, müzik) Python'da kaldığından mantık taşınmadı; bu, hub'ın ileride Rust'a alınması için kenar katmanıdır.
- Hub dilimi 1 — bağlantı katmanı (`HUB_LINK=1`, `INTERNAL_TOKEN` gerekir): Rust, Python'a tek çoğullanmış iç WebSocket (`/internal/hub/link`, `src/link.rs` ↔ `api/hub_link.py`) açar ve yeniden bağlanır. İstemci soketleri Rust'ta sonlanır; kareler `gid` ile taşınır. Python tarafında `LinkSocket`, `serve_office`'in beklediği soketin yerini alır; `PresenceHub.broadcast` hat soketleri için olayı bir kez serileştirip hedef `gid` listesiyle yollar, dağıtımı Rust yapar. Kimlik (`_request_authorized`) hub tarafında `open` sırasında denetlenir; red istemciye 403 döner. Hat kopunca istemciler 1012 ile kapatılır. Hat yoksa ya da `HUB_LINK` kapalıysa `/ws/office` bağlantı başına aktarıma düşer. `/rust/health` içindeki `hub_link` modu gösterir. Sıradaki dilimler: durum/sohbet yayını, sonra sesli oda sinyali, en son oyunlar ve bot motoru.
- Hub dilimi 2 — kenar katmanı (yalnız `HUB_LINK=1`, `src/metrics.rs`): kare boyutu sınırı `HUB_MAX_FRAME` (varsayılan 1 MiB) aşılırsa bağlantı 1009 ile kapanır ve kare hub'a ulaşmaz; bağlantı başına token bucket (`HUB_RATE` 120/s, `HUB_BURST` 240) boş kovada kareyi düşürür, art arda 50 düşüşte 1008 ile kapatır. `GET /rust/metrics`: `open`, `frames_in`, `frames_out`, `dropped`, `oversize`, `rate_closed`, `max_frame`. Durum/sohbet yayınının Rust'a alınması hub durumuna (peers, kanallar, müzik/oyun snapshot) sıkı bağlı olduğundan sonraki dilimlere bırakıldı.
- Hub dilimi 3 — sesli oda sinyali (`HUB_LINK=1`): Python, her bağlantı için `(peer, sesli oda)` etiketini hat üzerinden Rust'a bildirir (`voice` op; `PresenceHub.sync_link_voice`, değişimde ve kanal silinince). WebRTC `signal` karelerini Rust, gönderen ve hedef aynı sesli odadaysa doğrudan hedefin bağlantılarına iletir; hub'a yalnız canlılık için küçük `touch` gider. Etiket yoksa/oda uyuşmuyorsa kare normal akışla hub'a gider ve karar orada verilir (güvenlik değişmez). `/rust/metrics` → `signals_fast`. Not: oda değişimi ile uçuştaki sinyal arasında milisaniyelik pencere vardır.
- Kimlik kapısı (`gate`, `src/lib.rs`): Rust'ta kayıtlı her rota (giriş/kayıt/`me`, `/rust/*` ve `/ws/office` hariç) Python `AdminAuthMiddleware` gibi oturumu denetler; oturumsuz istek Python'a aktarılır ve yanıt (giriş sayfası ya da `WWW-Authenticate` ile düz metin 401) birebir Python'dan gelir. Kimlik doğrulama kapalıyken (`admin_credentials` yok) geçer.
- Hesap kalanları (dosya modunda, hub köprüsü varken): bağlantılar (`PUT` 403/404 kuralı, `DELETE`, `PATCH show`), `referral-link`, kendi hesabını devre dışı bırakma ve silme (`POST /api/account/disable|delete`; oturum çerezi silinir, açık sekmeler yeni `/internal/hub/kick` köprüsüyle düşürülür). Proxy artık `Host` başlığını korur: Python'un `request.base_url`'ü (davet bağlantısı, OAuth dönüş adresi) Rust'ın arkasında da herkese açık adresi görür (önceden iç adres görünüyordu). `role-rules` HTTP ucu değildir, yalnız bot motorunun iç işlevidir (taşınacak bir şey yok). Python'da kalanlar: kullanıcı adı değiştirme, dışa aktarma (`export`), profil kartı (`card`).
- Profil kartı (`GET /api/account/card/{kullanıcı}`, `src/routes/card.rs`): Rust. Hesap/ilişki/ortak topluluk/gizlilik kararları Rust'ta (`social::relation`, `communities`), yalnız canlı kısım (durum + "şu an oynuyor", hub belleği) `/internal/hub/card-live` köprüsünden gelir. Python'da kalanlar: kullanıcı adı değiştirme (topluluk/sosyal/mesaj/hub yeniden adlandırması), dışa aktarma.
