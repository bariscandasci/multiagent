# Teklif Şablonları ve Örnek Çıktılar

Departman: Operasyon & Pazar Geliştirme. Müşteriye giden teklif metinlerinin standart yapısıdır.

## Teklif metninin bölümleri
1. Kapak: müşteri adı, proje adı, teklif tarihi, teklif geçerlilik süresi (30 gün).
2. Problem ve hedef: müşterinin ihtiyacı iki üç cümle, ölçülebilir hedefle.
3. Çözüm özeti: kullanılacak yığın (birincil standart Next.js + TypeScript, Tailwind CSS, Supabase) ve ana modüller.
4. Kapsam: kapsama dahil olan modüller madde madde; kapsam dışı işler ayrı başlıkta.
5. Takvim: Ar-Ge çıktısındaki teslim süresi aynen yazılır (test ve canlıya geçiş dahil).
6. Fiyat: finans çıktısındaki KDV hariç net fiyat, %20 KDV ve KDV dahil toplam aynen yazılır.
7. Ödeme planı: %40 sözleşme ve başlangıçta, %30 ara teslimde, %30 final teslim ve kabulde.
8. Revizyon kuralı: kapsam içindeki iki tur revizyon ücretsizdir; kapsam dışı talepler ek efor olarak fiyatlandırılır.
9. Bakım ve destek: SLA paketi ayrıca seçilir (bkz. SLA ve teslimat kriterleri dokümanı).

## Metinde yazılmayanlar
- Şirket içi maliyet, brüt kâr marjı ve adam-gün iç maliyeti teklif metninde yer almaz.
- Müşteri verileri, API anahtarları ve üçüncü taraf hesap bilgileri yazılmaz.
- Finans ve Ar-Ge çıktısında olmayan fiyat veya süre uydurulmaz.

## Örnek fiyat bölümü
| Kalem | Tutar |
|---|---|
| KDV hariç net fiyat | finans çıktısından |
| KDV (%20) | finans çıktısından |
| KDV dahil toplam | finans çıktısından |

Ödeme planı: %40 başlangıç, %30 ara teslim, %30 final teslim.

## Örnek kapanış paragrafı
"Teklifimiz 30 gün geçerlidir. Onayınızın ardından başlangıç ödemesiyle birlikte proje takvimi başlar; ara teslimde çalışan
sürüm sizinle paylaşılır, final teslimde canlıya geçiş ve kabul testleri birlikte yapılır."
