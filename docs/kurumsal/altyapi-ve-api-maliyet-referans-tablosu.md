# Altyapı ve API Maliyet Referans Tablosu

Departman: Muhasebe & Finans. Şirket içi maliyet referansıdır; müşteriye giden metinlerde açık edilmez.
Tutarlar aylık, KDV hariç ve yaklaşık değerlerdir; kur farkı nedeniyle teklif anında güncel fatura esas alınır.

## Barındırma ve veritabanı
| Kalem | Paket | Aylık maliyet (TL) |
|---|---|---|
| Vercel (Next.js barındırma) | Pro, 1 üye | 750 |
| Supabase (Postgres + Auth + Storage) | Pro | 950 |
| Supabase ek işlem gücü | Small | 600 |
| Alan adı + SSL | Yıllık bedelin aylık payı | 60 |
| E-posta gönderimi (transactional) | Başlangıç paketi | 650 |

## Yapay zeka ve harici API
| Kalem | Kullanım varsayımı | Aylık maliyet (TL) |
|---|---|---|
| LLM API (sohbet / özetleme) | Orta hacim | 2.500 |
| Vektör arama / gömme | Orta hacim | 400 |
| Harita / konum API | Düşük hacim | 300 |
| SMS doğrulama | 1.000 SMS | 450 |

## Ekip iç maliyeti
| Rol | Adam-gün iç maliyeti (TL) |
|---|---|
| Kıdemli yazılım mühendisi | 6.500 |
| Yazılım mühendisi | 4.500 |
| Tasarım / UX | 4.000 |

## Fiyatlama kuralları
- Brüt kâr marjı en az %35'tir: fiyat = doğrudan maliyet / (1 - 0,35).
- KDV %20'dir; fiyata eklenir, maliyete eklenmez. Çıktıda KDV hariç net, KDV ve KDV dahil toplam ayrı yazılır.
- Ödeme planı %40 başlangıç, %30 ara teslim, %30 final teslimdir.
- Kapsam dışı talepler ek adam-gün olarak aynı marj kuralıyla fiyatlanır.
