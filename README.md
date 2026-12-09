# BCD TECHNOLOGIES Çoklu Ajan

Yönetici ajan gelen isteği üç uzmana ayırır: Operasyon ve Pazar Geliştirme, Muhasebe ve Finans, Teknik ve Ar-Ge. Bir GitHub adresi verildiğinde depo önce okunur; üç uzman aynı kayıt üzerinden tek yönetici raporunda birleşir.

```mermaid
flowchart TD
  Kullanici[Kullanıcı] --> Supervisor[Yönetici]
  Supervisor -->|GitHub adresi| Kayit[data/projeler]
  Kayit --> Pazar[Pazar]
  Kayit --> ARGE[Ar-Ge]
  Kayit --> Finans[Finans]
  Pazar --> Rapor[Yönetici raporu]
  ARGE --> Rapor
  Finans --> Rapor
  Supervisor -->|Tek soru| Uzman[İlgili uzman]
```

Finans tutarları `data/finans/giderler.json` dosyasındadır. Proje özetleri `data/projeler/` altına yazılır. Gizli depolar `.env` içindeki `GITHUB_TOKEN` ile okunur.

## Klasör yapısı

```text
agents/     supervisor, market, finance, rnd, brief
tools/      GitHub okuma, finans defteri, pazar ve Ar-Ge metni
data/       giderler.json ve kaydedilen depo özetleri
memory/     süreç içi oturum belleği
api/        FastAPI uygulaması
main.py     terminal sohbeti ve sunucu
```

## Kurulum

Python 3.10 veya daha yeni bir sürüm gerekir.

```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
```

LLM için `LLM_PROVIDER` değerini `gemini` yapın ve `GEMINI_API_KEY` doldurun. Model `gemini-2.5-flash-lite` olarak ayarlıdır. İstekler dakikada `LLM_RPM` (varsayılan 4) ile sınırlanır, geçici hatalarda dört kez yeniden denenir. Ana model yine de hata verirse aynı sıcaklıkla `gemini-3.5-flash-lite` yedeği devreye girer; yedek model kendi `LLM_FALLBACK_RPM` tavanını kullanır. `GEMINI_API_KEYS` birden fazla anahtar içerirse anahtarlar sırayla kullanılır. `ADMIN_USERNAME` ve `ADMIN_PASSWORD` birlikte doluysa komuta merkezi HTTP Basic Auth ister.

**Yerel model (Ollama).** `LLM_PROVIDER=ollama` yapılırsa ajanlar `OLLAMA_BASE_URL` (varsayılan `http://localhost:11434`) üzerindeki `OLLAMA_MODEL` modelini kullanır; anahtar ve dakikalık sınır gerekmez. Varsayılan sağlayıcı ve Gemini/OpenAI/Railway/veritabanı ayarları değişmez; değişkeni geri almak yeterlidir.

**Eğitim verisi.** `TRAINING_DATA=1` ile her başarılı model çağrısı (istem, yanıt, araç çağrıları) sohbet biçiminde kaydedilir: `data/egitim/uretimler-GUN.jsonl` ve `DATABASE_URL` doluysa `training_samples` tablosu. Varsayılan kapalıdır; anahtar, parola ve e-postalar maskelenir. Konuşma oturumlarıyla birlikte tek dosyaya aktarmak için: `python -m tools.training_export --source all --out data/egitim/egitim.jsonl` (`--workspace all` bütün toplulukları kapsar).

## Veritabanı (Supabase / PostgreSQL)

`DATABASE_URL` boşsa veri `data/` altındaki JSON ve SQLite dosyalarında durur. Doluysa kullanıcılar, finans defteri, CRM, ajan ayarları, hafıza, bilgi bankası, sohbet geçmişi, proje kayıtları, ofis kanalları ve mesajları, ortak ekran (YouTube) durumu ve ajanların konuşma durumu (LangGraph checkpoint) PostgreSQL tablolarına yazılır; sunucu yeniden başlasa da kaybolmaz. Yalnız o an odada bağlı olan kişiler süreç belleğindedir; bağlantı kopunca istemciler kendiliğinden yeniden bağlanır. Şema `storage/schema.sql` dosyasındadır.

Sunucu (`python -m deploy.private_server` veya `python main.py serve`) her açılışta şemayı kendiliğinden kurar; ilk kurulumda, veritabanı boşken `data/` içeriğini de aktarır. Veritabanında veri varsa hiçbir şey ezilmez. `.env` veya bağlantı sorunu varsa sunucu açılmadan anlaşılır bir mesaj verir. Elle çalıştırmak isterseniz:

```bash
python -m storage.migrate --schema            # tabloları kurar (tekrar çalıştırılabilir)
python -m storage.migrate --schema --import   # data/ içeriğini yeniden aktarır (veritabanındakinin üzerine yazar)
```

`BIND_IP` virgülle birden çok özel/Tailscale adresi alabilir; bu makinede bulunmayan adres uyarıyla atlanır, `127.0.0.1` her zaman dinlenir. Port doluysa sunucu açık olanı bildirir; `PORT` ile başka port seçilebilir.

Aktarım JSON dosyalarını silmez. Tablolarda RLS açıktır ve `anon`/`authenticated` rollerinin yetkisi yoktur; Supabase REST API bu verileri göstermez. Uygulama tek süreç olarak çalıştığı için yazma kilitleri süreç içindedir.

## Topluluk çalışma alanları

Her topluluğun kendi finans defteri, CRM'i, ajan ayarları, hafızası, bilgi bankası, sohbet geçmişi, projeleri ve 3D ofisi (avatarlar ve ortak ekran) vardır. BCD'nin verisi `data/` altında kalır; diğer topluluklarınki `data/alanlar/<topluluk>/` altına, `DATABASE_URL` doluysa `documents` tablosuna `ws/<topluluk>/...` anahtarıyla yazılır. Arayüz seçili topluluğu `X-Community` başlığıyla gönderir; üye olmayan kişinin isteği 403 alır.

- Finans defterini ve ajan ayarlarını yalnız "Sunucuyu yönet" yetkisi olanlar (sahip, yönetici) değiştirir; diğer üyeler görür.
- Ajanlar yalnız BCD'de ve BCD kurucusunun ajanları açtığı topluluklarda çalışır; kapalı toplulukta ajan sekmesi gizlenir, ofisteki ajan masaları boş kalır.

## Çalıştırma

```bash
python main.py demo
python main.py ask "https://github.com/bariscandasci/ankaras"
python main.py chat
python main.py serve
```

Servis `http://127.0.0.1:8000` adresinde komuta merkezini açar. Sohbet, proje ve gider uçları `/api` altındadır. Yerel sertifika verilirse aynı komut HTTPS dinler:

```bash
python main.py serve --ssl-keyfile key.pem --ssl-certfile cert.pem
```

## Test

```bash
pytest
```

Testler GitHub'a ve modele çıkmaz. Finans hesabı geçici bir defter kopyasıyla yapılır.

Aynı testler boş bir PostgreSQL veritabanında da çalışır. Testler her seferinde tabloları boşaltır; canlı veritabanını vermeyin:

```bash
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/bcd_test pytest
```
