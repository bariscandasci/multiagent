# SLA, Bakım ve Teslimat Kriterleri

Departman: Tüm Şirket. Teslimat tanımı ve bakım hizmet seviyeleri tüm ajanlar için ortaktır.

## Teslimat tanımı (Definition of Done)
- Kapsamdaki tüm akışlar çalışır ve kabul kriterleri sağlanır.
- Otomatik testler ve temel uçtan uca senaryolar geçer.
- Hazırlık (staging) ortamında müşteri onayı alınır, ardından canlıya geçilir.
- Teslim süresi tahminine test ve canlıya geçiş süresi her zaman dahildir (en az 3 adam-gün).

## Teslim aşamaları
1. Başlangıç: sözleşme ve %40 ödeme; kapsam ve tasarım netleşir.
2. Ara teslim: çalışan sürüm hazırlık ortamında; %30 ödeme.
3. Final teslim: canlıya geçiş, kabul testi ve dokümantasyon; %30 ödeme.

## Bakım paketleri (aylık)
| Paket | Yanıt süresi | Çözüm hedefi | Kapsam |
|---|---|---|---|
| Temel | 1 iş günü | 5 iş günü | Hata düzeltme, güvenlik güncellemesi |
| Standart | 8 iş saati | 2 iş günü | Temel + aylık küçük iyileştirme (4 saat) |
| Kritik | 2 saat (7/24) | 1 iş günü | Standart + izleme ve acil müdahale |

## Revizyon ve kapsam
- Kapsam içindeki iki revizyon turu ücretsizdir.
- Kapsam dışı talepler yazılı olarak kaydedilir ve ek efor olarak fiyatlandırılır.

## Gizlilik
- Müşteri verileri yalnızca proje için kullanılır; API anahtarları kod deposunda tutulmaz.
