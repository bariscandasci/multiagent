# Müşteri İtirazları ve Satış Senaryoları

Departman: Operasyon & Pazar Geliştirme. Satış görüşmelerinde sık gelen itirazlar ve standart cevaplar.

## "Fiyat yüksek"
- Toplam sahip olma maliyetini anlat: bakım, ölçeklenme ve güvenlik dahil.
- Kapsamı küçültüp ilk sürümü (MVP) daha düşük bedelle önermek mümkündür; indirim yerine kapsam ayarlanır.
- Brüt kâr marjı kuralının altına inen indirim teklif edilmez; esneklik ödeme planında değil kapsamda aranır.

## "Daha hızlı teslim olur mu?"
- Teslim süresi küçük, çevik bir ekibin gerçek kapasitesine göre verilir; test ve canlıya geçiş süresi çıkarılmaz.
- Hız gerekiyorsa kapsam fazlara bölünür; ilk faz erken canlıya alınır.

## "Hazır bir paket kullansak?"
- Hazır paketin uymadığı iş akışlarını ve lisans maliyetini karşılaştır.
- Özel geliştirmenin veri sahipliği ve entegrasyon avantajını öne çıkar.

## "Verilerimiz güvende mi?"
- Veriler müşterinin seçtiği bölgede, şifreli ve rol bazlı erişimle tutulur (Supabase RLS).
- API anahtarları ve gizli bilgiler kod deposunda tutulmaz.

## Satış senaryosu: KOBİ dijitalleşme
1. Keşif görüşmesi: mevcut süreç ve kayıp noktaları.
2. Kısa demo: benzer sektör örneği (bkz. sektörel çözüm senaryoları).
3. Teklif: kapsam + takvim + %40/%30/%30 ödeme planı.

## Satış senaryosu: kurumsal entegrasyon
1. Teknik ön değerlendirme: mevcut sistemler ve API'ler.
2. Pilot faz önerisi: tek departman, ölçülebilir hedef.
3. Pilot sonrası yaygınlaştırma teklifi ve SLA paketi.
