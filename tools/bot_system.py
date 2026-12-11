"""Bot Sistemi: resmi / topluluk bot kataloğu, sunucuya kurulum, XP ve özel botlar."""

from __future__ import annotations

import re
import secrets
import time
from pathlib import Path
from typing import Any

from tools.communities import (
    CommunityError,
    DEFAULT_ID,
    _require,
    _require_account,
    can,
    channel_key,
    load,
    split_channel_key,
)
from tools.communities import _save  # noqa: PLC2701 — kurulum kalıcılığı
from tools.bot_banners import attach_banner
from tools.json_store import json_lock, list_json, read_json, save_json_safe

ROOT = Path(__file__).resolve().parents[1]
CUSTOM_DIR = ROOT / "data" / "custom_bots"
XP_DIR = ROOT / "data" / "bot_xp"
MOD_DIR = ROOT / "data" / "bot_mod"
ECON_DIR = ROOT / "data" / "bot_economy"

XP_PER_MESSAGE = 15
XP_PER_VOICE = 8
XP_COOLDOWN_SEC = 45
XP_VOICE_COOLDOWN_SEC = 120
LEVEL_BASE = 100
DAILY_REWARD = 150

STANDARD_PERMS = [
    "Kanal görüntüle", "Bağlantıları yerleştir", "Mesaj geçmişini oku", "Tepki ekle",
    "Konuş", "Mesaj gönder", "Dosya ekle", "Harici emojileri kullan", "Sese bağlan", "Ses etkinliğini kullan",
]
DATA_ACCESS = [
    {"title": "Mesaj metni", "desc": "Komutları işlemek ve otomatik yanıt vermek için gönderdiğiniz mesajları okur."},
    {"title": "Üye listesi", "desc": "Rol atama, sıralama ve destek taleplerinde üye adlarını görür."},
    {"title": "Çevrimiçi durum ve etkinlik", "desc": "Ses odası yoklaması ve aktiflik istatistikleri için durum bilgisini kullanabilir."},
]

def _bot(
    *,
    id: str,
    name: str,
    brand: str,
    kind: str,
    category: str,
    filter: str,
    short: str,
    description: str,
    icon: str,
    color: str,
    color2: str,
    motif: str,
    servers: int,
    commands: list[dict[str, Any]],
    tag: str | None = None,
) -> dict[str, Any]:
    row = {
        "id": id,
        "name": name,
        "brand": brand,
        "tag": tag or ("Resmi Bot" if kind == "official" else "Bağımsız geliştirici"),
        "kind": kind,
        "published": True,
        "category": category,
        "filter": filter,
        "short": short,
        "description": description,
        "icon": icon,
        "color": color,
        "color2": color2,
        "motif": motif,
        "servers": servers,
        "commands": commands,
        "permissions": STANDARD_PERMS,
        "data_access": DATA_ACCESS,
    }
    return attach_banner(row)


OFFICIAL_BOTS: list[dict[str, Any]] = [
    _bot(
        id="bcd-bot", name="BCD Bot", brand="BCD BOT", kind="official",
        category="Moderasyon", filter="Moderasyon",
        short="Karşılama kartı, otomatik rol ve tepki panelleriyle yeni üyeleri ilk dakikada içeri alır.",
        description="Yeni üyelere hoş geldin kartı, katılım rolü ve tepkiyle rol panelleri sunar. Temel otomasyon paketi olarak diğer resmi botlarla birlikte çalışır.",
        icon="✨", color="#5865f2", color2="#2b1d5e", motif="spark", servers=12840,
        commands=[
            {"name": "/yardım", "usage": "/yardım", "desc": "Kurulu bot komutlarını listeler.", "example": "📚 Bot Yardım — Kurulu komutlar listelenir."},
            {"name": "/hosgeldin", "usage": "/hosgeldin", "desc": "Hoş geldin kartı önizlemesi.", "example": "👋 Hoş geldin, Ada! Kuralları oku ve sohbete katıl."},
            {"name": "/rol-paneli", "usage": "/rol-paneli <emoji> <rol>", "desc": "Tepkiyle rol paneli oluşturur.", "example": "🎭 🎮 → Oyuncu"},
        ],
    ),
    _bot(
        id="bcd-roster", name="BCD Roster", brand="BCD ROSTER", kind="official",
        category="Seviye & Ekonomi", filter="Seviye & Ekonomi",
        short="Saatlik etkinlik kadrosu, aktif üye sırası ve ses odası yoklamasını tek komutla çıkarır.",
        description="Sesli kanallardaki aktif üyeleri listeler, saatlik etkinlik kadrosu üretir ve yoklama kartı düşürür — etkinlik moderasyonu için ideal.",
        icon="📋", color="#0ea5e9", color2="#1e3a5f", motif="roster", servers=4120,
        commands=[
            {"name": "/kadro", "usage": "/kadro", "desc": "Çevrimiçi / aktif üye kadrosu.", "example": "📋 Saatlik kadro — • Ada • Deniz"},
            {"name": "/yoklama", "usage": "/yoklama", "desc": "Sesli odalardaki üyeleri listeler.", "example": "🔊 Ses odası yoklaması — 4 üye"},
        ],
    ),
    _bot(
        id="bcd-barber", name="Berber Randevu", brand="BERBER RANDEVU", kind="official",
        category="Randevu", filter="Randevu",
        short="Sohbet içinde tarih, saat ve hizmet seçerek randevu talebi; berber onaylayıp reddeder.",
        description="/randevu ile sohbette mini randevu kartı açılır. Müşteri bugün ve önümüzdeki 7 günden bir saat seçer; onaylanan saatler otomatik Dolu olur. Yalnız berber / sunucu yetkilisi talepleri Onayla veya Reddet ile sonuçlandırır.",
        icon="💈", color="#c2410c", color2="#431407", motif="spark", servers=640,
        commands=[
            {"name": "/randevu", "usage": "/randevu", "desc": "Randevu kartını açar.", "example": "💈 Berber Randevu — Randevu Al"},
            {"name": "/randevularim", "usage": "/randevularim", "desc": "Kendi randevu taleplerini listeler.", "example": "📅 12.12 Cuma 14:30 — Beklemede"},
            {"name": "/onaylirandevular", "usage": "/onaylirandevular", "desc": "Onaylanan randevuları açar (yalnız berber / yönetici, yalnız ona görünür).", "example": "📅 Onaylanan Randevular (3)"},
        ],
    ),
    _bot(
        id="bcd-events", name="Etkinlik Botu", brand="ETKİNLİK BOTU", kind="official",
        category="Destek & Çekiliş", filter="Destek & Çekiliş",
        short="Saatlik etkinlik duyurusu, ana kadro / yedek katılım kartı ve ana kadroyu etkinlik odasına otomatik çekme.",
        description="Topluluk Ayarları > Etkinlik botu'ndan kurulur. Duyuru kartında Ana Kadroya Katıl, Yedeklere Katıl ve Ayrıl düğmeleri çalışır; zamanı gelince sesli kanaldaki ana kadro etkinlik odasına çekilir, seste olmayanlar kadrodan çıkar ve sıradaki yedekler yükselir.",
        icon="🎮", color="#5865f2", color2="#1e1f5e", motif="roster", servers=420,
        commands=[],
    ),
    _bot(
        id="bcd-mod", name="BCD Mod", brand="BCD MOD", kind="official",
        category="Moderasyon", filter="Moderasyon",
        short="Gelişmiş moderasyon: silme, uyarı, susturma ve denetim kaydı tek panelde.",
        description="Mesaj temizleme, uyarı, susturma ve denetim özetleriyle sohbeti yönetin. Audit log tarzı embed kartlarıyla işlem geçmişi görünür kalır.",
        icon="🛡️", color="#e74c3c", color2="#3b0f14", motif="shield", servers=15600,
        commands=[
            {"name": "/sil", "usage": "/sil <sayı>", "desc": "Son N mesajı siler (1–100).", "example": "🧹 10 mesaj silindi."},
            {"name": "/uyar", "usage": "/uyar @kullanıcı <sebep>", "desc": "Üyeye uyarı kaydı ekler.", "example": "⚠️ deniz uyarıldı — spam"},
            {"name": "/sustur", "usage": "/sustur @kullanıcı", "desc": "Üyeyi metin kanalında susturur.", "example": "🔇 deniz 10 dk susturuldu."},
            {"name": "/temizle", "usage": "/temizle <sayı>", "desc": "/sil ile aynı.", "example": "Kanal temizlendi."},
        ],
    ),
    _bot(
        id="bcd-role", name="BCD Rol", brand="BCD ROL", kind="official",
        category="Moderasyon", filter="Moderasyon",
        short="Tepki ve buton rolleriyle self-serve rol panelleri kurar.",
        description="Katılım rolü ve emoji tepkisi panelleriyle üyeler kendi rollerini alır. /rol-paneli veya /roller tepki komutlarını kullanın.",
        icon="🎭", color="#9b59b6", color2="#2d1840", motif="role", servers=9340,
        commands=[
            {"name": "/roller", "usage": "/roller", "desc": "Otomatik rol kurallarını listeler.", "example": "Katılım rolü: Üye"},
            {"name": "/rol-paneli", "usage": "/rol-paneli <emoji> <rol>", "desc": "Tepki rol paneli açar.", "example": "🎮 → Oyuncu"},
            {"name": "/roller katilim", "usage": "/roller katilim <rol>", "desc": "Yeni üyeye otomatik rol.", "example": "Katılım rolü: Misafir"},
        ],
    ),
    _bot(
        id="bcd-support", name="BCD Destek", brand="BCD DESTEK", kind="official",
        category="Destek & Çekiliş", filter="Destek & Çekiliş",
        short="Butonla özel ticket kanalı, transcript ve güvenli kapatma akışı.",
        description="/ticket-kur ile Destek Talebi Aç paneli bırakın; basıldığında yalnızca üye ve yetkililerin gördüğü kanal açılır. /kapat ile transcript duyurusu yapılır.",
        icon="🎫", color="#3498db", color2="#0f2a44", motif="ticket", servers=7210,
        commands=[
            {"name": "/ticket-kur", "usage": "/ticket-kur", "desc": "Destek paneli kartı bırakır.", "example": "🎫 Destek Talebi — [Destek Talebi Aç]"},
            {"name": "/ticket", "usage": "/ticket <konu>", "desc": "Manuel destek bileti açar.", "example": "Yeni ticket — Konu: Ödeme"},
            {"name": "/kapat", "usage": "/kapat", "desc": "Açık bileti kapatır.", "example": "Ticket kapatıldı. Transcript alındı."},
        ],
    ),
    _bot(
        id="bcd-giveaway", name="BCD Çekiliş", brand="BCD ÇEKİLİŞ", kind="official",
        category="Destek & Çekiliş", filter="Destek & Çekiliş",
        short="Şartlı süreli çekiliş: Katıl butonu, geri sayım ve otomatik kazanan.",
        description="/cekilis ile geri sayımlı çekiliş başlatın; süre bitince kazanan otomatik seçilir ve duyurulur.",
        icon="🎉", color="#e67e22", color2="#3a1d08", motif="gift", servers=11020,
        commands=[
            {"name": "/cekilis", "usage": "/cekilis <süre> <ödül>", "desc": "Çekiliş başlatır (örn. 1m Nitro).", "example": "🎉 Çekiliş — Nitro · [Katıl 🎉]"},
            {"name": "/çekiliş", "usage": "/çekiliş <süre> <ödül>", "desc": "Aynı komut (Türkçe).", "example": "Kazanan: Ada"},
        ],
    ),
    _bot(
        id="bcd-level", name="BCD Seviye", brand="BCD SEVİYE", kind="official",
        category="Seviye & Ekonomi", filter="Seviye & Ekonomi",
        short="Mesaj ve ses XP’si, seviye ödülleri ve şık sıralama tablosu.",
        description="Mesaj attıkça ve sesli odada kaldıkça XP kazanın. /siralama liderlik tablosu, /seviye kişisel rank kartı gösterir.",
        icon="📈", color="#2ecc71", color2="#0f3d28", motif="level", servers=18900,
        commands=[
            {"name": "/seviye", "usage": "/seviye", "desc": "Rank kartı ve ilerleme çubuğu.", "example": "📈 Ada · Seviye 4 — ████░░ 40/150 XP"},
            {"name": "/siralama", "usage": "/siralama", "desc": "Sunucu XP liderlik tablosu.", "example": "#1 Ada — Sv.4 · 420 XP"},
        ],
    ),
    _bot(
        id="bcd-ai", name="BCD AI Asistan", brand="BCD AI", kind="official",
        category="Yapay Zeka", filter="Yapay Zeka",
        short="LangGraph destekli toplantı özeti, çeviri ve kod analizi asistanı.",
        description="/sor, /ozet ve @AI Asistan ile kanal içinde özet, çeviri ve kod yardımı alın. Resmi BCD yapay zeka paketi.",
        icon="🤖", color="#818cf8", color2="#1e3a5f", motif="robot", servers=8700,
        commands=[
            {"name": "/sor", "usage": "/sor <mesaj>", "desc": "AI asistana soru sorar.", "example": "🤖 BCD AI — Kısa yanıt hazır."},
            {"name": "/ozet", "usage": "/ozet", "desc": "Son mesajları özetler.", "example": "Özet: 3 karar, 2 açık soru."},
            {"name": "@AI Asistan", "usage": "@AI Asistan <mesaj>", "desc": "Etiketleyerek sorun.", "example": "Merhaba! Nasıl yardımcı olayım?"},
        ],
    ),
]

FEATURED_COMMUNITY_BOTS: list[dict[str, Any]] = [
    _bot(
        id="bcd-music", name="BCD Music", brand="MUSICUP", kind="community",
        category="Müzik", filter="Müzik",
        short="YouTube ve SoundCloud üzerinden yüksek kaliteli sesli kanal müziği ve kuyruk yönetimi.",
        description="Sesli kanala katılıp /play ile şarkı çalın. Kuyruk, atla ve ses seviyesi kontrolleriyle müzik botu paneliyle entegredir.",
        icon="🎵", color="#1abc9c", color2="#0b3d34", motif="music", servers=22100,
        commands=[
            {"name": "/play", "usage": "/play <şarkı>", "desc": "YouTube/SoundCloud çalar.", "example": "🎵 Sıraya eklendi: Lofi Study"},
            {"name": "/skip", "usage": "/skip", "desc": "Sonraki parçaya geçer.", "example": "Atlandı → Now Playing"},
        ],
    ),
    _bot(
        id="lofi-radio", name="Lofi Radio 7/24", brand="LOFI 7/24", kind="community",
        category="Müzik", filter="Müzik",
        short="Kesintisiz chill / lofi radyosu — çalışma ve gece oturumları için 7/24 akış.",
        description="Sesli odaya tek komutla lofi radyo bağlar. Günlük mood listeleri ve düşük gecikmeli yayın.",
        icon="🎧", color="#8b5cf6", color2="#1e1033", motif="wave", servers=6400,
        commands=[
            {"name": "/lofi", "usage": "/lofi", "desc": "7/24 lofi radyoyu başlatır.", "example": "🎧 Lofi Radio açık — Chill Beats"},
            {"name": "/mood", "usage": "/mood <ad>", "desc": "Mood listesi seçer.", "example": "Mood: Rainy Night"},
        ],
    ),
    _bot(
        id="vibeup-dj", name="VibeUp DJ", brand="VIBEUP", kind="community",
        category="Müzik", filter="Müzik",
        short="Ses efektleri, bas güçlendirici ve DJ geçişleriyle canlı oda atmosferi.",
        description="Sesli kanalda bas boost, drop efektleri ve kısa jingle’larla DJ deneyimi sunar.",
        icon="🎛️", color="#f43f5e", color2="#3b0a16", motif="music", servers=3100,
        commands=[
            {"name": "/bass", "usage": "/bass <0-10>", "desc": "Bas güçlendirici.", "example": "Bas seviyesi: 7"},
            {"name": "/fx", "usage": "/fx <efekt>", "desc": "Ses efekti çalar.", "example": "FX: airhorn"},
        ],
    ),
    _bot(
        id="okey-master", name="Okey & Masa Ustası", brand="OKY MASASI", kind="community",
        category="Oyun", filter="Oyun",
        short="Oda içi Okey/Tavla turnuva hakemi — skor, sıra ve masa yönetimi.",
        description="Klasik Okey ve masa oyunlarında sıra takibi, skor panosu ve turnuva eşleşmesi yapar.",
        icon="🀄", color="#f59e0b", color2="#3a2505", motif="game", servers=5200,
        commands=[
            {"name": "/masa", "usage": "/masa aç", "desc": "Yeni oyun masası açar.", "example": "Mahjong masası #3 hazır"},
            {"name": "/skor", "usage": "/skor", "desc": "Turnuva skorları.", "example": "Ada 2–1 Deniz"},
        ],
    ),
    _bot(
        id="pofu-pet", name="Pofu Pet", brand="POFU PET", kind="community",
        category="Oyun", filter="Oyun",
        short="Sunucu içi evcil hayvan yakalama, besleme ve koleksiyon RPG’si.",
        description="Kanallarda Pofu yaratıklarını yakalayın, besleyin ve nadir koleksiyonlar toplayın. Günlük görevlerle ilerleyin.",
        icon="🐾", color="#fb7185", color2="#3f1020", motif="pet", servers=7800,
        commands=[
            {"name": "/yakala", "usage": "/yakala", "desc": "Yakındaki Pofu’yu yakalar.", "example": "Yakalandı: Mini Pofu ⭐"},
            {"name": "/pet", "usage": "/pet", "desc": "Koleksiyonunu gösterir.", "example": "3/24 Pofu · Seviye 2"},
        ],
    ),
    _bot(
        id="squary-trivia", name="Squary Trivia", brand="SQUARY", kind="community",
        category="Oyun", filter="Oyun",
        short="Canlı bilgi yarışması, kelime oyunu ve puanlı soru turları.",
        description="Kanalda timed trivia başlatır; doğru cevaplara puan verir ve sıralama tutar.",
        icon="❓", color="#22d3ee", color2="#0c2f3a", motif="trivia", servers=4500,
        commands=[
            {"name": "/trivia", "usage": "/trivia başlat", "desc": "Yarışma turu açar.", "example": "Soru 1/10 — 20 sn"},
            {"name": "/kelime", "usage": "/kelime", "desc": "Kelime oyunu.", "example": "_ A _ A"},
        ],
    ),
    _bot(
        id="steam-esport", name="Steam & Espor Tracker", brand="ESPORT", kind="community",
        category="Oyun", filter="Oyun",
        short="Canlı maç skoru, lobi daveti ve Steam arkadaş durumu bildirimleri.",
        description="Takip ettiğiniz takımların maç skorlarını ve Steam lobilerini kanala düşürür.",
        icon="🕹️", color="#3b82f6", color2="#0c1a3a", motif="game", servers=2900,
        commands=[
            {"name": "/mac", "usage": "/mac <takım>", "desc": "Canlı skor.", "example": "BCD 13–11 Rival · Live"},
            {"name": "/lobi", "usage": "/lobi davet", "desc": "Lobi daveti paylaşır.", "example": "Steam lobisi hazır"},
        ],
    ),
    _bot(
        id="bcd-stream", name="StreamNotify", brand="STREAM", kind="community",
        category="Yayın & Sosyal", filter="Yayın & Sosyal",
        short="Kick, Twitch ve YouTube canlı yayın bildirimlerini anında kanala düşürür.",
        description="Bağlı yayıncı hesapları canlıya geçince zengin bildirim kartı gönderir. /yayin-ekle ile kanal bağlayın.",
        icon="📡", color="#c084fc", color2="#2a1048", motif="broadcast", servers=3800,
        commands=[
            {"name": "/yayin-ekle", "usage": "/yayin-ekle <platform> <ad>", "desc": "Yayıncı takibi ekler.", "example": "Twitch @ada eklendi"},
            {"name": "/yayinlar", "usage": "/yayinlar", "desc": "Takip listesi.", "example": "2 yayıncı takipte"},
        ],
    ),
    _bot(
        id="emojify-studio", name="Emojify Studio", brand="EMOJI STUDIO", kind="community",
        category="Yayın & Sosyal", filter="Yayın & Sosyal",
        short="Özel emoji ve çıkartma yöneticisi — yükle, paketle, sunucuya uygula.",
        description="Emoji paketlerini yönetir, çıkartma panelleri oluşturur ve isimlendirme önerileri sunar.",
        icon="😊", color="#f0b232", color2="#3a2a08", motif="emoji", servers=6100,
        commands=[
            {"name": "/emoji-ekle", "usage": "/emoji-ekle <ad>", "desc": "Yeni emoji kaydı.", "example": ":bcd_wave: eklendi"},
            {"name": "/sticker", "usage": "/sticker paket", "desc": "Çıkartma paketi listeler.", "example": "3 paket hazır"},
        ],
    ),
    _bot(
        id="invite-tracker", name="InviteTracker", brand="INVITES", kind="community",
        category="Yayın & Sosyal", filter="Yayın & Sosyal",
        short="Kim kimi davet etti analizi, sahte davet süzgeci ve liderlik tablosu.",
        description="Davet bağlantılarını izler; üye katılımında davet edeni duyurur ve sıralama tutar.",
        icon="📨", color="#34d399", color2="#0c2f24", motif="invite", servers=8700,
        commands=[
            {"name": "/davetler", "usage": "/davetler", "desc": "Davet liderliği.", "example": "#1 Ada — 42 davet"},
            {"name": "/kim", "usage": "/kim @üye", "desc": "Kimin davetiyle geldi.", "example": "deniz ← Ada"},
        ],
    ),
    _bot(
        id="bcd-statup", name="StatUp Analytics", brand="STATUP", kind="community",
        category="Analitik", filter="Analitik",
        short="Detaylı kanal ve ses aktiflik grafikleri, haftalık özet kartları.",
        description="Mesaj/ses aktivitesini özetler; /istatistik ile haftalık özet ve XP kesişimlerini gösterir.",
        icon="📊", color="#2dd4bf", color2="#0c3a36", motif="chart", servers=2950,
        commands=[
            {"name": "/istatistik", "usage": "/istatistik", "desc": "Haftalık aktivite özeti.", "example": "Çevrimiçi 12 · XP liderleri…"},
            {"name": "/grafik", "usage": "/grafik ses", "desc": "Ses aktiflik özeti.", "example": "Ses: 48 saat bu hafta"},
        ],
    ),
    _bot(
        id="bcd-economy", name="Marklet Economy", brand="MARKLET", kind="community",
        category="Seviye & Ekonomi", filter="Seviye & Ekonomi",
        short="Sunucu içi borsa, mağaza ve günlük görevlerle sanal ekonomi.",
        description="/gunluk ödül, /bakiye ve market alışverişi. Marklet ile basit borsa fiyatları ve görevler.",
        icon="🪙", color="#fbbf24", color2="#3a2c05", motif="coin", servers=5100,
        commands=[
            {"name": "/gunluk", "usage": "/gunluk", "desc": "Günlük ödül alır.", "example": "+150 💰 — Bakiye: 420"},
            {"name": "/bakiye", "usage": "/bakiye", "desc": "Bakiyeyi gösterir.", "example": "Ada: 420 💰"},
            {"name": "/market", "usage": "/market", "desc": "Mağaza listesi.", "example": "Rozet — 200 💰"},
        ],
    ),
    _bot(
        id="bcd-guard", name="Daria Guard", brand="DARIA GUARD", kind="community",
        category="Moderasyon", filter="Moderasyon",
        short="Anti-raid, link/spam kalkanı ve doğrulama kapısı ile sunucu koruması.",
        description="Şüpheli davet spam’i ve istenmeyen linkleri süzerek sunucuyu korur. /guard durum ile özet alın.",
        icon="🔒", color="#f87171", color2="#2a0f12", motif="lock", servers=6400,
        commands=[
            {"name": "/guard", "usage": "/guard durum", "desc": "Koruma durum özeti.", "example": "🔒 Guard aktif — link filtresi açık"},
            {"name": "/dogrula", "usage": "/dogrula kur", "desc": "Doğrulama kapısı.", "example": "Kapı kanalı ayarlandı"},
        ],
    ),
    _bot(
        id="umayzeka", name="UmayZeka", brand="UMAYZEKA", kind="community",
        category="Yapay Zeka", filter="Yapay Zeka",
        short="Türkçe bilgi yarışması, tarih ve kültür asistanı.",
        description="Türkçe soru-cevap, tarih/kültür kartları ve kısa ansiklopedik özetler üretir.",
        icon="🧠", color="#a78bfa", color2="#1f1540", motif="robot", servers=2200,
        commands=[
            {"name": "/umay", "usage": "/umay <soru>", "desc": "Türkçe bilgi yanıtı.", "example": "Osmanlı’da… kısa özet"},
            {"name": "/kultur", "usage": "/kultur kart", "desc": "Günün kültür kartı.", "example": "Kart: Nasreddin"},
        ],
    ),
    _bot(
        id="devhub-git", name="DevHub Git", brand="DEVHUB", kind="community",
        category="Analitik", filter="Analitik",
        short="GitHub commit, PR ve deploy bildirimlerini kanala akıtır.",
        description="Repoları bağlayın; push, PR ve CI sonuçları gömülü kartlarla düşer.",
        icon="🧩", color="#94a3b8", color2="#1a2330", motif="git", servers=4100,
        commands=[
            {"name": "/repo-ekle", "usage": "/repo-ekle <org/repo>", "desc": "Repo bağlar.", "example": "bariscandasci/ankaras bağlı"},
            {"name": "/pr", "usage": "/pr liste", "desc": "Açık PR’lar.", "example": "3 açık PR"},
        ],
    ),
    _bot(
        id="pomodoro-focus", name="Pomodoro Focus", brand="POMODORO", kind="community",
        category="Analitik", filter="Analitik",
        short="Ses odası ortak çalışma sayacı — pomodoro turları ve mola bildirimleri.",
        description="Sesli odada 25/5 pomodoro başlatır; tur bitince herkese bildirim düşer.",
        icon="⏱️", color="#fb923c", color2="#3a1c08", motif="timer", servers=3600,
        commands=[
            {"name": "/pomodoro", "usage": "/pomodoro 25", "desc": "Odak sayacı başlatır.", "example": "⏱️ 25:00 — Focus başladı"},
            {"name": "/mola", "usage": "/mola 5", "desc": "Mola sayacı.", "example": "Mola 5:00"},
        ],
    ),
]

for _row in OFFICIAL_BOTS + FEATURED_COMMUNITY_BOTS:
    attach_banner(_row)

_BY_ID = {bot["id"]: bot for bot in OFFICIAL_BOTS + FEATURED_COMMUNITY_BOTS}

# Bellek içi: susturma, XP soğuma, aktif çekilişler
_muted: dict[str, dict[str, float]] = {}  # community -> user -> until
_xp_cool: dict[str, float] = {}  # community:user -> last award
_xp_voice_cool: dict[str, float] = {}  # community:user -> last voice award
_giveaways: dict[str, dict[str, Any]] = {}  # mid -> giveaway state


class BotSystemError(Exception):
    def __init__(self, status: int, detail: str):
        self.status = status
        self.detail = detail
        super().__init__(detail)


def _now() -> float:
    return time.time()


def _fold(value: str) -> str:
    return str(value or "").casefold()


def _match_filter(bot: dict[str, Any], query: str, category: str) -> bool:
    q = _fold(query)
    cat = _fold(category)
    if q:
        blob = " ".join(str(bot.get(key) or "") for key in ("name", "short", "description", "category", "filter"))
        if q not in _fold(blob):
            return False
    if cat and cat not in {"all", "tümü", "tumu", ""}:
        aliases = {
            "moderasyon": ("moderasyon",),
            "müzik": ("müzik", "muzik"),
            "muzik": ("müzik", "muzik"),
            "seviye & ekonomi": ("seviye", "ekonomi", "xp"),
            "destek & çekiliş": ("destek", "çekiliş", "cekilis", "ticket"),
            "yapay zeka": ("yapay", "ai", "zeka"),
            "oyun": ("oyun", "eğlence", "eglence"),
            "analitik": ("analitik", "istatistik", "git"),
            "yayın & sosyal": ("yayın", "yayin", "sosyal", "stream"),
        }
        hay = _fold(str(bot.get("filter") or bot.get("category") or ""))
        wanted = aliases.get(cat, (cat,))
        if not any(token in hay or hay in token for token in wanted) and cat not in hay:
            return False
    return True


def official_catalog(query: str = "", category: str = "") -> list[dict[str, Any]]:
    return [dict(bot) for bot in OFFICIAL_BOTS if _match_filter(bot, query, category)]


def featured_catalog(query: str = "", category: str = "") -> list[dict[str, Any]]:
    return [dict(bot) for bot in FEATURED_COMMUNITY_BOTS if _match_filter(bot, query, category)]


def get_bot(bot_id: str) -> dict[str, Any] | None:
    bot_id = str(bot_id or "")
    if bot_id in _BY_ID:
        return dict(_BY_ID[bot_id])
    custom = _load_custom(bot_id)
    return custom


def _custom_path(bot_id: str) -> Path:
    return CUSTOM_DIR / f"{bot_id}.json"


def _load_custom(bot_id: str) -> dict[str, Any] | None:
    if not re.fullmatch(r"[a-z0-9-]{4,40}", str(bot_id or "")):
        return None
    data = read_json(_custom_path(bot_id))
    if not isinstance(data, dict) or not data.get("id"):
        return None
    data.setdefault("tag", "Bağımsız geliştirici")
    data.setdefault("kind", "community")
    data.setdefault("commands", [])
    data.setdefault("permissions", [])
    return data


def community_catalog(query: str = "", category: str = "") -> list[dict[str, Any]]:
    CUSTOM_DIR.mkdir(parents=True, exist_ok=True)
    rows: list[dict[str, Any]] = []
    for name, payload in list_json(CUSTOM_DIR):
        if not isinstance(payload, dict) or not payload.get("published"):
            continue
        bot = _load_custom(str(payload.get("id") or name))
        if not bot:
            continue
        bot.setdefault("filter", bot.get("category") or "Topluluk")
        if _match_filter(bot, query, category):
            rows.append(bot)
    rows.sort(key=lambda b: _fold(b.get("name", "")))
    return rows


def catalog(query: str = "", category: str = "") -> dict[str, Any]:
    featured = featured_catalog(query, category)
    custom = community_catalog(query, category)
    # Öne çıkan + kullanıcı botları; id çakışmasında featured öncelikli
    seen = {bot["id"] for bot in featured}
    community = featured + [bot for bot in custom if bot.get("id") not in seen]
    return {
        "official": official_catalog(query, category),
        "community": community,
        "filters": [
            "Tümü", "Moderasyon", "Müzik", "Seviye & Ekonomi", "Destek & Çekiliş", "Randevu",
            "Yapay Zeka", "Oyun", "Analitik", "Yayın & Sosyal",
        ],
    }


def _ensure_installed(doc: dict) -> list[dict]:
    rows = doc.setdefault("installed_bots", [])
    if not isinstance(rows, list):
        doc["installed_bots"] = []
        return doc["installed_bots"]
    doc["installed_bots"] = [item for item in rows if isinstance(item, dict) and item.get("id")]
    return doc["installed_bots"]


def installed_ids(community_id: str) -> set[str]:
    doc = load(community_id)
    if not doc:
        return set()
    return {str(item["id"]) for item in _ensure_installed(doc)}


def _install_view(item: dict, bot: dict) -> dict[str, Any]:
    channels = item.get("channels")
    restricted = isinstance(channels, list)
    view = {key: bot.get(key) for key in ("id", "name", "tag", "kind", "icon", "color", "short", "banner")}
    view["installed_at"] = item.get("installed_at") or ""
    view["enabled"] = item.get("enabled") is not False
    view["channels"] = [str(key) for key in channels if str(key or "").strip()] if restricted else None
    view["all_channels"] = not restricted
    return view


def installed_view(community_id: str) -> list[dict[str, Any]]:
    doc = load(community_id)
    if not doc:
        return []
    out = []
    for item in _ensure_installed(doc):
        bot = get_bot(str(item["id"]))
        if not bot:
            continue
        out.append(_install_view(item, bot))
    return out


def text_channel_keys(doc: dict) -> list[str]:
    """Bu topluluğun metin kanal anahtarları. Sesli kanallar bot kapsamına girmez."""
    if doc.get("id") == DEFAULT_ID:
        from api.db import list_channels

        return [str(item["name"]) for item in list_channels() if item.get("kind") != "voice"]
    keys = []
    for item in doc.get("channels") or []:
        if not isinstance(item, dict) or item.get("kind") == "voice" or not item.get("name"):
            continue
        keys.append(channel_key(doc["id"], item["name"]))
    return keys


def _same_channel(saved: str, channel: str) -> bool:
    left, right = str(saved or ""), str(channel or "")
    if not left or not right:
        return False
    if left == right:
        return True
    left_id, _, left_name = left.partition(":")
    right_id, _, right_name = right.partition(":")
    if not left_name:
        left_name = left
        left_id = ""
    if not right_name:
        right_name = right
        right_id = ""
    if left_name != right_name:
        return False
    return not left_id or not right_id or left_id == right_id


def bot_runs_in(community_id: str, bot_id: str, channel: str) -> bool:
    """Kurulu bot bu metin kanalında komut işler mi. Kayıt yoksa kısıt da yoktur."""
    doc = load(community_id)
    if not doc:
        return True
    row = next((item for item in _ensure_installed(doc) if str(item.get("id")) == str(bot_id)), None)
    if row is None:
        return True
    if row.get("enabled") is False:
        return False
    channels = row.get("channels")
    if not isinstance(channels, list):
        return True
    return any(_same_channel(str(key), channel) for key in channels)


def active_ids(community_id: str, channel: str) -> set[str]:
    return {bot_id for bot_id in installed_ids(community_id) if bot_runs_in(community_id, bot_id, channel)}


def configure_bot(
    account: dict | None,
    community_id: str,
    bot_id: str,
    *,
    enabled: bool | None = None,
    channels: object = None,
) -> dict[str, Any]:
    """Botu kapatır veya yalnız seçilen metin kanallarında çalıştırır."""
    doc = load(community_id)
    if doc is None:
        raise BotSystemError(404, "Topluluk bulunamadı.")
    user = _require_account(account)
    if not (can(doc, user, "manage_server") or can(doc, user, "manage_bots")):
        raise BotSystemError(403, "Bot ayarlarını değiştirme yetkiniz yok.")
    with json_lock(_path_for(doc["id"])):
        fresh = load(doc["id"]) or doc
        row = next((item for item in _ensure_installed(fresh) if str(item.get("id")) == str(bot_id)), None)
        if row is None:
            raise BotSystemError(404, "Bot bu sunucuda kurulu değil.")
        if enabled is not None:
            row["enabled"] = bool(enabled)
        if channels is not None:
            if not isinstance(channels, list):
                raise BotSystemError(422, "Kanal listesi geçersiz.")
            allowed = set(text_channel_keys(fresh))
            cleaned = []
            for raw in channels:
                key = str(raw or "").strip()[:80]
                if not key:
                    continue
                match = next((item for item in allowed if _same_channel(item, key)), "")
                if match and match not in cleaned:
                    cleaned.append(match)
            row["channels"] = cleaned
        fresh["installed_bots"] = _ensure_installed(fresh)
        _save(fresh)
        bot = get_bot(str(row.get("id") or bot_id)) or {"id": bot_id, "name": bot_id}
    return {"bot": _install_view(row, bot), "community_id": community_id}


def install(account: dict | None, community_id: str, bot_id: str) -> dict[str, Any]:
    doc, _ = _require(load(community_id), _require_account(account), "manage_server")
    bot = get_bot(bot_id)
    if not bot:
        raise BotSystemError(404, "Bot bulunamadı.")
    if bot.get("kind") == "community" and not bot.get("published") and _fold(bot.get("owner")) != _fold(account.get("username")):
        raise BotSystemError(403, "Bu bot henüz yayınlanmamış.")
    with json_lock(_path_for(doc["id"])):
        fresh = load(doc["id"]) or doc
        rows = _ensure_installed(fresh)
        if any(str(item.get("id")) == bot["id"] for item in rows):
            raise BotSystemError(409, "Bot zaten bu sunucuda kurulu.")
        rows.append({"id": bot["id"], "installed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
        fresh["installed_bots"] = rows
        _save(fresh)
    return {"bot": {key: bot.get(key) for key in ("id", "name", "icon", "color", "tag", "kind")}, "community_id": community_id}


def uninstall(account: dict | None, community_id: str, bot_id: str) -> dict[str, Any]:
    doc, _ = _require(load(community_id), _require_account(account), "manage_server")
    with json_lock(_path_for(doc["id"])):
        fresh = load(doc["id"]) or doc
        before = len(_ensure_installed(fresh))
        fresh["installed_bots"] = [item for item in _ensure_installed(fresh) if str(item.get("id")) != str(bot_id)]
        if len(fresh["installed_bots"]) == before:
            raise BotSystemError(404, "Bot bu sunucuda kurulu değil.")
        _save(fresh)
    return {"ok": True, "community_id": community_id, "bot_id": bot_id}


def _path_for(community_id: str) -> Path:
    from tools.communities import DIR

    return DIR / f"{community_id}.json"


def manageable_communities(account: dict | None) -> list[dict[str, Any]]:
    from tools.communities import list_for

    rows = list_for(account)
    return [
        {"id": row["id"], "name": row["name"], "icon": row.get("icon") or ""}
        for row in rows
        if "manage_server" in (row.get("permissions") or [])
    ]


def first_text_channel(community_id: str) -> str:
    doc = load(community_id)
    if not doc:
        return "genel" if community_id == DEFAULT_ID else ""
    if community_id == DEFAULT_ID:
        from api.db import list_channels

        text = next((item["name"] for item in list_channels() if item.get("kind") == "text"), "genel")
        return text
    text = next((item["name"] for item in doc.get("channels") or [] if item.get("kind") == "text"), "")
    return channel_key(community_id, text) if text else ""


def create_custom(
    account: dict | None,
    name: str,
    description: str = "",
    avatar: str = "",
    commands: list | None = None,
    auto_replies: list | None = None,
    publish: bool = False,
    banner: str = "",
    system_prompt: str = "",
    permissions: list | None = None,
) -> dict[str, Any]:
    user = _require_account(account)
    label = str(name or "").strip()
    if len(label) < 2 or len(label) > 32:
        raise BotSystemError(422, "Bot adı 2–32 karakter olmalı.")
    bot_id = "c-" + secrets.token_hex(6)
    token = "bcd_" + secrets.token_hex(24)
    cmds = []
    for item in commands or []:
        if not isinstance(item, dict):
            continue
        cmd = str(item.get("name") or item.get("trigger") or "").strip()[:40]
        reply = str(item.get("response") or item.get("reply") or "").strip()[:500]
        if cmd and reply:
            cmds.append({"name": cmd if cmd.startswith(("/", "!")) else "/" + cmd, "response": reply, "desc": str(item.get("desc") or "")[:120]})
    replies = []
    for item in auto_replies or []:
        if not isinstance(item, dict):
            continue
        trigger = str(item.get("trigger") or "").strip()[:80]
        reply = str(item.get("response") or "").strip()[:500]
        if trigger and reply:
            replies.append({"trigger": trigger, "response": reply})
    prompt = str(system_prompt or "").strip()[:800]
    if prompt and not any(c["name"].casefold() in {"/sor", "!sor"} for c in cmds):
        cmds.append({"name": "/sor", "response": prompt[:200], "desc": "Sistem promptuna göre yanıtlar"})
    perms = [str(p)[:60] for p in (permissions or []) if str(p).strip()][:12] or list(STANDARD_PERMS[:6])
    row = {
        "id": bot_id,
        "name": label,
        "brand": label.upper()[:18],
        "tag": "Bağımsız geliştirici",
        "kind": "community",
        "category": "Topluluk",
        "filter": "Topluluk",
        "short": (description or "Özel topluluk botu.")[:120],
        "description": (description or "")[:400],
        "system_prompt": prompt,
        "icon": (avatar or "🤖")[:8],
        "color": "#5865f2",
        "color2": "#1e1f22",
        "motif": "spark",
        "servers": 1,
        "commands": [{"name": c["name"], "usage": c["name"], "desc": c.get("desc") or c["response"][:80], "example": c["response"][:120]} for c in cmds],
        "custom_commands": cmds,
        "auto_replies": replies,
        "permissions": perms,
        "data_access": DATA_ACCESS,
        "owner": user["username"],
        "token": token,
        "published": bool(publish),
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    custom_banner = str(banner or "").strip()[:120]
    if custom_banner.startswith("data:") or "gradient" in custom_banner or custom_banner.startswith("#"):
        row["banner"] = custom_banner if not custom_banner.startswith("#") else attach_banner({**row, "color": custom_banner})["banner"]
    else:
        attach_banner(row)
    CUSTOM_DIR.mkdir(parents=True, exist_ok=True)
    save_json_safe(_custom_path(bot_id), row)
    return {
        "id": bot_id,
        "name": label,
        "token": token,
        "published": bool(publish),
        "commands": row["commands"],
    }


def publish_custom(account: dict | None, bot_id: str, published: bool = True) -> dict[str, Any]:
    user = _require_account(account)
    bot = _load_custom(bot_id)
    if not bot:
        raise BotSystemError(404, "Bot bulunamadı.")
    if _fold(bot.get("owner")) != _fold(user.get("username")):
        raise BotSystemError(403, "Bu bot size ait değil.")
    bot["published"] = bool(published)
    save_json_safe(_custom_path(bot_id), bot)
    return {"id": bot_id, "published": bot["published"]}


def my_custom_bots(account: dict | None) -> list[dict[str, Any]]:
    user = _require_account(account)
    CUSTOM_DIR.mkdir(parents=True, exist_ok=True)
    rows = []
    for name, payload in list_json(CUSTOM_DIR):
        if not isinstance(payload, dict):
            continue
        if _fold(payload.get("owner")) != _fold(user.get("username")):
            continue
        bot = _load_custom(str(payload.get("id") or name))
        if bot:
            rows.append({
                "id": bot["id"], "name": bot["name"], "short": bot.get("short") or "",
                "published": bool(bot.get("published")), "token": bot.get("token") or "",
                "icon": bot.get("icon") or "🤖",
            })
    return rows


def commands_for_community(community_id: str) -> list[dict[str, Any]]:
    """Autocomplete için kurulu botların komutları."""
    out: list[dict[str, Any]] = []
    for bot_id in installed_ids(community_id):
        bot = get_bot(bot_id)
        if not bot:
            continue
        for cmd in bot.get("commands") or []:
            out.append({
                "bot_id": bot["id"],
                "bot_name": bot["name"],
                "icon": bot.get("icon") or "🤖",
                "name": cmd.get("name") or "",
                "usage": cmd.get("usage") or cmd.get("name") or "",
                "desc": cmd.get("desc") or "",
            })
        for cmd in bot.get("custom_commands") or []:
            out.append({
                "bot_id": bot["id"],
                "bot_name": bot["name"],
                "icon": bot.get("icon") or "🤖",
                "name": cmd.get("name") or "",
                "usage": cmd.get("name") or "",
                "desc": cmd.get("desc") or cmd.get("response", "")[:80],
            })
    return out


# ---- XP ----

def _xp_path(community_id: str) -> Path:
    return XP_DIR / f"{community_id}.json"


def _xp_store(community_id: str) -> dict[str, Any]:
    XP_DIR.mkdir(parents=True, exist_ok=True)
    data = read_json(_xp_path(community_id))
    return data if isinstance(data, dict) else {}


def _save_xp(community_id: str, store: dict) -> None:
    XP_DIR.mkdir(parents=True, exist_ok=True)
    save_json_safe(_xp_path(community_id), store)


def level_for(xp: int) -> int:
    level = 1
    need = LEVEL_BASE
    left = max(0, int(xp))
    while left >= need:
        left -= need
        level += 1
        need = LEVEL_BASE + (level - 1) * 50
    return level


def xp_progress(xp: int) -> dict[str, Any]:
    level = 1
    need = LEVEL_BASE
    left = max(0, int(xp))
    while left >= need:
        left -= need
        level += 1
        need = LEVEL_BASE + (level - 1) * 50
    return {"level": level, "xp": int(xp), "into": left, "need": need, "pct": int(100 * left / need) if need else 0}


def _bump_xp(community_id: str, username: str, amount: int) -> dict[str, Any]:
    store = _xp_store(community_id)
    row = store.setdefault(_fold(username), {"username": username, "xp": 0})
    row["username"] = username
    row["xp"] = int(row.get("xp") or 0) + max(0, int(amount))
    store[_fold(username)] = row
    _save_xp(community_id, store)
    return xp_progress(row["xp"])


def award_xp(community_id: str, username: str) -> dict[str, Any] | None:
    if not username:
        return None
    key = f"{community_id}:{_fold(username)}"
    now = _now()
    if now - _xp_cool.get(key, 0) < XP_COOLDOWN_SEC:
        return None
    _xp_cool[key] = now
    return _bump_xp(community_id, username, XP_PER_MESSAGE)


def award_voice_xp(community_id: str, username: str) -> dict[str, Any] | None:
    """Sesli odada kalan üyeler için daha seyrek XP."""
    if not username:
        return None
    key = f"{community_id}:{_fold(username)}"
    now = _now()
    if now - _xp_voice_cool.get(key, 0) < XP_VOICE_COOLDOWN_SEC:
        return None
    _xp_voice_cool[key] = now
    return _bump_xp(community_id, username, XP_PER_VOICE)


# ---- Ekonomi ----

def _econ_path(community_id: str) -> Path:
    return ECON_DIR / f"{community_id}.json"


def _econ_store(community_id: str) -> dict[str, Any]:
    ECON_DIR.mkdir(parents=True, exist_ok=True)
    data = read_json(_econ_path(community_id))
    return data if isinstance(data, dict) else {}


def economy_balance(community_id: str, username: str) -> int:
    store = _econ_store(community_id)
    row = store.get(_fold(username)) or {}
    return int(row.get("coins") or 0)


def economy_daily(community_id: str, username: str) -> tuple[bool, int, int]:
    """(ok, balance, gained). ok=False ise bugün zaten alınmış."""
    store = _econ_store(community_id)
    key = _fold(username)
    row = store.get(key) or {"username": username, "coins": 0, "daily_at": ""}
    day = time.strftime("%Y-%m-%d", time.gmtime())
    if str(row.get("daily_at") or "") == day:
        return False, int(row.get("coins") or 0), 0
    row["username"] = username
    row["coins"] = int(row.get("coins") or 0) + DAILY_REWARD
    row["daily_at"] = day
    store[key] = row
    ECON_DIR.mkdir(parents=True, exist_ok=True)
    save_json_safe(_econ_path(community_id), store)
    return True, int(row["coins"]), DAILY_REWARD


def get_xp(community_id: str, username: str) -> dict[str, Any]:
    store = _xp_store(community_id)
    row = store.get(_fold(username)) or {"username": username, "xp": 0}
    progress = xp_progress(int(row.get("xp") or 0))
    progress["username"] = row.get("username") or username
    return progress


def leaderboard(community_id: str, limit: int = 10) -> list[dict[str, Any]]:
    store = _xp_store(community_id)
    rows = sorted(store.values(), key=lambda r: -int(r.get("xp") or 0))[: max(1, min(limit, 25))]
    out = []
    for i, row in enumerate(rows, 1):
        progress = xp_progress(int(row.get("xp") or 0))
        out.append({"rank": i, "username": row.get("username") or "", "xp": progress["xp"], "level": progress["level"]})
    return out


# ---- Moderasyon ----

def is_muted(community_id: str, username: str) -> bool:
    until = (_muted.get(community_id) or {}).get(_fold(username), 0)
    return until > _now()


def mute_user(community_id: str, username: str, seconds: float = 600) -> float:
    bucket = _muted.setdefault(community_id, {})
    until = _now() + max(60, seconds)
    bucket[_fold(username)] = until
    return until


def _mod_path(community_id: str) -> Path:
    return MOD_DIR / f"{community_id}.json"


def warn_user(community_id: str, username: str, by: str, reason: str) -> int:
    MOD_DIR.mkdir(parents=True, exist_ok=True)
    data = read_json(_mod_path(community_id))
    if not isinstance(data, dict):
        data = {"warns": {}}
    warns = data.setdefault("warns", {})
    key = _fold(username)
    rows = warns.setdefault(key, [])
    rows.append({"by": by, "reason": reason[:200], "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
    warns[key] = rows
    data["warns"] = warns
    save_json_safe(_mod_path(community_id), data)
    return len(rows)


def warn_count(community_id: str, username: str) -> int:
    data = read_json(_mod_path(community_id))
    if not isinstance(data, dict):
        return 0
    return len((data.get("warns") or {}).get(_fold(username)) or [])


# ---- Çekiliş ----

def parse_duration(text: str) -> int | None:
    raw = str(text or "").strip().lower().replace(" ", "")
    match = re.fullmatch(r"(\d+)(s|sn|m|dk|h|sa|d|g)?", raw)
    if not match:
        return None
    amount = int(match.group(1))
    unit = match.group(2) or "m"
    mult = {"s": 1, "sn": 1, "m": 60, "dk": 60, "h": 3600, "sa": 3600, "d": 86400, "g": 86400}.get(unit, 60)
    seconds = amount * mult
    if seconds < 5 or seconds > 86400 * 7:
        return None
    return seconds


def start_giveaway(mid: str, channel: str, prize: str, seconds: int, host: str) -> dict[str, Any]:
    row = {
        "mid": mid,
        "channel": channel,
        "prize": prize[:120],
        "ends_at": _now() + seconds,
        "seconds": seconds,
        "host": host,
        "entrants": set(),
        "ended": False,
    }
    _giveaways[mid] = row
    return row


def join_giveaway(mid: str, username: str) -> tuple[bool, str, int]:
    row = _giveaways.get(mid)
    if not row or row.get("ended"):
        return False, "Çekiliş bulunamadı veya bitti.", 0
    if _now() >= float(row["ends_at"]):
        return False, "Çekiliş süresi doldu.", 0
    entrants: set = row["entrants"]
    key = _fold(username)
    if key in {_fold(x) for x in entrants}:
        return False, "Zaten katıldınız.", len(entrants)
    entrants.add(username)
    return True, "Çekilişe katıldınız!", len(entrants)


def finish_giveaway(mid: str) -> dict[str, Any] | None:
    row = _giveaways.get(mid)
    if not row or row.get("ended"):
        return None
    row["ended"] = True
    entrants = list(row["entrants"])
    winner = secrets.choice(entrants) if entrants else None
    return {"mid": mid, "channel": row["channel"], "prize": row["prize"], "winner": winner, "count": len(entrants)}


def giveaway_of(mid: str) -> dict[str, Any] | None:
    return _giveaways.get(mid)


# ---- Komut ayrıştırma ----

_CMD_RE = re.compile(r"^([/!])([\wçğıöşüÇĞİÖŞÜ-]+)\s*(.*)$", re.UNICODE)


def parse_command(text: str) -> tuple[str, str] | None:
    raw = str(text or "").strip()
    match = _CMD_RE.match(raw)
    if not match:
        return None
    name = match.group(2).casefold()
    # Türkçe normalize
    aliases = {
        "siralama": "sıralama",
        "cekilis": "çekiliş",
        "yardim": "yardım",
        "temizle": "temizle",
        "sil": "temizle",
        "uyar": "uyar",
        "sustur": "sustur",
        "seviye": "seviye",
        "sor": "sor",
        "ozet": "ozet",
        "help": "yardım",
        "rank": "seviye",
        "leaderboard": "sıralama",
        "giveaway": "çekiliş",
        "clear": "temizle",
        "warn": "uyar",
        "mute": "sustur",
        "ban": "sustur",
        "ticket-kur": "ticket-kur",
        "ticketkur": "ticket-kur",
        "rol-paneli": "rol-paneli",
        "rolpaneli": "rol-paneli",
        "hosgeldin": "hosgeldin",
        "kadro": "kadro",
        "yoklama": "yoklama",
        "gunluk": "gunluk",
        "bakiye": "bakiye",
        "guard": "guard",
        "istatistik": "istatistik",
        "yayin-ekle": "yayin-ekle",
        "randevu": "randevu",
        "randevularim": "randevularim",
        "onaylirandevular": "onaylirandevular",
        "onaylırandevular": "onaylirandevular",
        "onaylanan": "onaylirandevular",
        "yayinlar": "yayinlar",
    }
    name = aliases.get(name, name)
    return name, match.group(3).strip()


_COMMAND_INDEX: dict[str, set[str]] | None = None


def _command_index() -> dict[str, set[str]]:
    """Komut adı → bu komutu sunan bot kimlikleri."""
    global _COMMAND_INDEX
    if _COMMAND_INDEX is not None:
        return _COMMAND_INDEX
    index: dict[str, set[str]] = {}
    for bot in OFFICIAL_BOTS + FEATURED_COMMUNITY_BOTS:
        for cmd in bot.get("commands") or []:
            token = str(cmd.get("name") or "").strip().split()[0]
            if not token:
                continue
            if not token.startswith(("/", "!")):
                token = "/" + token
            parsed = parse_command(token)
            if not parsed:
                continue
            index.setdefault(parsed[0], set()).add(str(bot["id"]))
    _COMMAND_INDEX = index
    return index


def command_open_without_send(community_id: str, channel: str, text: str) -> bool:
    """Mesaj gönderme kapalıyken yalnız bu kanalda açık bir botun komutu geçer."""
    parsed = parse_command(text)
    if not parsed:
        return False
    active = active_ids(community_id, channel)
    if not active:
        return False
    name = parsed[0]
    if name == "yardım" or (_command_index().get(name) or set()) & active:
        return True
    low = str(text or "").strip().casefold()
    for bot_id in active:
        bot = get_bot(bot_id)
        if not bot:
            continue
        for cmd in bot.get("custom_commands") or []:
            cname = str(cmd.get("name") or "").strip().casefold().lstrip("/!")
            if not cname:
                continue
            for form in (cname, "/" + cname, "!" + cname):
                if low == form or low.startswith(form + " "):
                    return True
    return False


def mention_ai(text: str) -> str | None:
    raw = str(text or "")
    for pattern in (r"@AI\s*Asistan\b", r"@AI\b", r"@bcd-ai\b"):
        match = re.search(pattern, raw, re.IGNORECASE)
        if match:
            rest = (raw[: match.start()] + raw[match.end() :]).strip(" ,:")
            return rest or "Merhaba"
    return None


def ai_reply(prompt: str, username: str) -> str:
    """Çevrimdışı / anahtarsız akıllı şablon yanıt (test ve yerel kullanım)."""
    q = str(prompt or "").strip()
    low = q.casefold()
    if not q:
        return f"Merhaba {username}! Size nasıl yardımcı olabilirim? `/sor <mesaj>` yazabilirsiniz."
    if any(word in low for word in ("merhaba", "selam", "hey", "hi ")):
        return f"Merhaba {username}! BCD AI Asistan buradayım. Komutlar, sunucu ayarları veya fikirler için sorabilirsiniz."
    if any(word in low for word in ("komut", "yardım", "help", "ne yap")):
        return (
            "Kurulu botlara göre `/` yazarak komut önerilerini görebilirsiniz. "
            "Örnekler: `/seviye`, `/sıralama`, `/temizle 10`, `/çekiliş 1m Ödül`, `/sor …`."
        )
    if any(word in low for word in ("okey", "oyun", "müzik", "music")):
        return (
            "Oyun odasında Klasik Okey’i deneyebilir, sesli kanala katılıp Müzik Botu ile `/play` kullanabilirsiniz. "
            "Bot Sistemi’nden BCD Müzik/Radyo’yu sunucuya eklemeyi unutmayın."
        )
    if "?" in q or any(word in low for word in ("nasıl", "nedir", "ne ", "kim")):
        return (
            f"{username}, sorunuzu aldım: “{q[:180]}”. "
            "Kısa yanıt: sunucu ayarları sol menüden; bot komutları `/` ile; sesli sohbet 🔊 kanallarından açılır. "
            "Daha spesifik bir hedef yazarsanız adım adım yönlendirebilirim."
        )
    return (
        f"{username} için not: “{q[:200]}”. "
        "İsterseniz bunu bir görev maddesine çevirebilirim — hedefi, süreyi ve kimin sorumlu olacağını ekleyin."
    )


def progress_bar(pct: int, width: int = 12) -> str:
    filled = max(0, min(width, int(round(width * pct / 100))))
    return "█" * filled + "░" * (width - filled)


def similar_bots(bot_id: str, limit: int = 3) -> list[dict[str, Any]]:
    bot = get_bot(bot_id)
    if not bot:
        return []
    cat = _fold(bot.get("filter") or bot.get("category") or "")
    pool = [dict(b) for b in OFFICIAL_BOTS + FEATURED_COMMUNITY_BOTS if b["id"] != bot_id]
    same = [b for b in pool if cat and cat in _fold(b.get("filter") or b.get("category") or "")]
    rest = [b for b in pool if b not in same]
    out = (same + rest)[: max(1, min(limit, 6))]
    for item in out:
        item.pop("data_access", None)
    return out


def reset_runtime() -> None:
    """Testler için bellek durumunu temizler."""
    _muted.clear()
    _xp_cool.clear()
    _xp_voice_cool.clear()
    _giveaways.clear()
