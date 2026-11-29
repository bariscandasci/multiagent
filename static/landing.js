(function () {
  let deferredPrompt = null;
  const LANG_KEY = "bcd-landing-lang";

  const I18N = {
    tr: {
      "nav.rooms": "3D Odalar", "nav.mobile": "Mobil", "nav.games": "Oyunlar", "nav.download": "İndir", "nav.faq": "SSS", "nav.cta": "Windows İndir",
      "hero.eyebrow": "BCD Ofis", "hero.title": "Herkes aynı odada.", "hero.lead": "Sesli kanallar, 3D ofis, masa oyunları ve canlı oyun durumu — ekibin bir arada çalıştığı, sohbet ettiği ve oynadığı tek alan.",
      "hero.windows": "Windows için İndir (.exe)", "hero.mobile": "Mobil Uygulama (Android / iOS Yükle)",
      "feat1.title": "Sesli odaya gir, konuşmaya başla.", "feat1.body": "3D ofiste buluş, ekran paylaş, YouTube duvarında izle — ekip aynı mekânda kalır.", "feat1.c1": "Sesli kanallar", "feat1.c2": "Ekran paylaşımı", "feat1.c3": "YouTube duvarı",
      "feat2.title": "Telefonda da her an yanında.", "feat2.body": "iOS ve Android’de mağaza beklemeden: çekmeceler, alt menü, Ana Ekrana Ekle.", "feat2.c1": "PWA kurulum", "feat2.c2": "Alt navigasyon", "feat2.c3": "Kanal çekmecesi",
      "feat3.title": "Oynadığın oyunu anında göster.", "feat3.body": "Windows tepsi uygulaması Steam ve PC oyunlarını algılar. 101 Okey, Pişti ve Tavla aynı ofiste.", "feat3.c1": "Rich Presence", "feat3.c2": "101 Okey", "feat3.c3": "Pişti & Tavla",
      "dl.title": "BCD Ofis'i İndir", "dl.sub": "Windows kurulumu veya mobil uygulama — ikisi de buradan.", "dl.win": "Windows için İndir", "dl.winMeta": "Setup.exe — gerçek kurulum dosyası",
      "dl.android": "Google Play / PWA", "dl.androidMeta": "Tek dokunuşla Ana Ekrana Ekle", "dl.ios": "App Store / iOS", "dl.iosMeta": "Safari → Paylaş → Ana Ekrana Ekle", "dl.web": "Tarayıcıda aç", "dl.webMeta": "Kurulum olmadan hemen başla",
      "faq.title": "Sık sorulanlar", "faq.sub": "Kurulum, mobil yükleme ve oyun algılama hakkında kısa cevaplar.",
      "faq.q1": "Uygulamayı indirmem şart mı?", "faq.a1": "Windows uygulaması oyun algılama ve tepsi için; mobil PWA Ana Ekrana Ekle kolaylığı içindir. İkisi de bu sayfadan yüklenir.",
      "faq.q2": "Telefona (Android / iPhone) nasıl yüklenir?", "faq.a2": "Android’de «Uygulamayı yükle» veya Ana ekrana ekle. iPhone’da Safari → Paylaş → Ana Ekrana Ekle. Mağaza gerekmez.",
      "faq.q3": "Oyun algılama (Rich Presence) nasıl çalışır?", "faq.a3": "Windows uygulaması tepsisinde kalır, bilinen oyun süreçlerini tarar ve Steam görselleriyle «şu an oynuyor» durumunu gösterir.",
      "faq.q4": "Ücretsiz mi?", "faq.a4": "Evet. Davet koduyla kayıt olup odanı açabilirsin.",
      "cta.title": "Odayı aç, arkadaşlarını çağır.", "cta.windows": "Windows için İndir (.exe)", "cta.mobile": "Mobil Uygulama Yükle", "cta.web": "Tarayıcıda Aç",
      "foot.blurb": "Sohbet, ses ve 3D odalarla topluluk ve ekip çalışma uygulaması.", "foot.explore": "Keşfet", "foot.rooms": "3D Odalar", "foot.table": "Masa Oyunları", "foot.communities": "Topluluklar", "foot.watch": "Birlikte İzle", "foot.voice": "Sesli Sohbet", "foot.ai": "AI Ajanları",
      "foot.product": "BCD Ofis", "foot.download": "İndir", "foot.security": "Güvenlik", "foot.faq": "Sık Sorulanlar", "foot.about": "Hakkımızda", "foot.open": "Tarayıcıda Aç",
      "foot.legal": "Yasal & İletişim", "foot.terms": "Kullanım Koşulları", "foot.privacy": "Gizlilik Politikası", "foot.rules": "Topluluk Kuralları", "foot.kvkk": "KVKK Aydınlatma Metni",
      "modal.close": "Kapat",
      "nav.sections": "Sayfa bölümleri",
      "mock.textCh": "Metin kanalları", "mock.voiceCh": "Sesli kanallar", "mock.msg1": "PR attım, bakabilir misiniz?", "mock.msg2": "Hemen bakıyorum 👍",
      "mock.bot": "Müzik Botu", "mock.nowPlaying": "Şimdi çalıyor: Sancak — Gitme Kal Diyemedim", "mock.members": "Üyeler — 4",
      "mock.online": "Çevrimiçi", "mock.idle": "Boşta", "mock.roomCap": "Yönetim Odası · 3 kişi", "mock.channels": "Kanallar",
      "ios.title": "iPhone’a yükle", "ios.s1": "Safari ile bu siteyi aç.", "ios.s2": "Alttaki Paylaş düğmesine dokun.", "ios.s3": "Ana Ekrana Ekle → Ekle.",
      "android.title": "Android’e yükle", "android.s1": "Chrome menüsünden Uygulamayı yükle / Ana ekrana ekle.", "android.s2": "İstem gelmezse aşağıdaki düğmeyle yüklemeyi dene.", "android.s3": "Kısayol oluşunca BCD Ofis doğrudan uygulamayı açar.", "android.install": "Şimdi Yükle",
      "legal.terms": "Kullanım Koşulları", "legal.termsBody": "BCD Ofis; sohbet, sesli odalar ve 3D çalışma alanları sunar. Hesabınızdan sorumlusunuz; yasa dışı içerik, taciz ve kötüye kullanım yasaktır. Hizmet “olduğu gibi” sunulur.",
      "legal.privacy": "Gizlilik Politikası", "legal.privacyBody": "Hesap, oturum ve tercih verilerinizi hizmeti işletmek için işleriz. Mesaj içerikleri topluluğunuzda saklanır. Verilerinizi silme talebi için hello@bcd.tech adresine yazabilirsiniz.",
      "legal.community": "Topluluk Kuralları", "legal.communityBody": "Saygılı olun, spam yapmayın, başkalarının gizliliğine dikkat edin. Moderasyon yetkisi topluluk yöneticilerindedir; ciddi ihlallerde erişim kısıtlanabilir.",
      "legal.kvkk": "KVKK Aydınlatma Metni", "legal.kvkkBody": "6698 sayılı KVKK kapsamında kimlik, iletişim ve kullanım verileriniz; üyelik, güvenlik ve ürün geliştirme amaçlarıyla işlenebilir. Haklarınız için hello@bcd.tech.",
      "legal.security": "Güvenlik", "legal.securityBody": "Oturum çerezleri, yetki kontrollü API’ler ve isteğe bağlı 2FA ile hesabınız korunur. Şüpheli etkinlikte şifrenizi değiştirin ve bize bildirin.",
      "legal.about": "Hakkımızda", "legal.aboutBody": "BCD Ofis, BCD TECHNOLOGIES tarafından geliştirilen topluluk ve ekip çalışma uygulamasıdır. Sohbet, ses, 3D odalar ve AI ajanlarını tek yerde birleştirir.",
    },
    en: {
      "nav.rooms": "3D Rooms", "nav.mobile": "Mobile", "nav.games": "Games", "nav.download": "Download", "nav.faq": "FAQ", "nav.cta": "Get Windows",
      "hero.eyebrow": "BCD Office", "hero.title": "Everyone in the same room.", "hero.lead": "Voice channels, a 3D office, table games and live presence — one place to work, chat and play.",
      "hero.windows": "Download for Windows (.exe)", "hero.mobile": "Mobile App (Android / iOS)",
      "feat1.title": "Join a voice room and talk.", "feat1.body": "Meet in the 3D office, share screens, watch together on the YouTube wall.", "feat1.c1": "Voice channels", "feat1.c2": "Screen share", "feat1.c3": "YouTube wall",
      "feat2.title": "Always with you on mobile.", "feat2.body": "On iOS and Android without a store wait: drawers, bottom nav, Add to Home Screen.", "feat2.c1": "PWA install", "feat2.c2": "Bottom navigation", "feat2.c3": "Channel drawer",
      "feat3.title": "Show what you’re playing.", "feat3.body": "The Windows tray app detects Steam and PC games. Play 101 Okey, Pişti and Backgammon together.", "feat3.c1": "Rich Presence", "feat3.c2": "101 Okey", "feat3.c3": "Pişti & Backgammon",
      "dl.title": "Download BCD Office", "dl.sub": "Windows installer or mobile app — both start here.", "dl.win": "Download for Windows", "dl.winMeta": "Setup.exe — real installer",
      "dl.android": "Google Play / PWA", "dl.androidMeta": "Add to Home Screen in one tap", "dl.ios": "App Store / iOS", "dl.iosMeta": "Safari → Share → Add to Home Screen", "dl.web": "Open in browser", "dl.webMeta": "Start instantly, no install",
      "faq.title": "FAQ", "faq.sub": "Short answers about install, mobile and game detection.",
      "faq.q1": "Do I have to download the app?", "faq.a1": "Windows is for game detection and tray; mobile PWA is for home-screen convenience. Both install from this page.",
      "faq.q2": "How do I install on Android / iPhone?", "faq.a2": "On Android use Install app / Add to Home Screen. On iPhone: Safari → Share → Add to Home Screen.",
      "faq.q3": "How does Rich Presence work?", "faq.a3": "The Windows app stays in the tray, scans known game processes and shows Now Playing with Steam art.",
      "faq.q4": "Is it free?", "faq.a4": "Yes. Register with an invite code and open your room.",
      "cta.title": "Open a room, invite your friends.", "cta.windows": "Download for Windows (.exe)", "cta.mobile": "Install Mobile App", "cta.web": "Open in Browser",
      "foot.blurb": "A community and team workspace with chat, voice and 3D rooms.", "foot.explore": "Explore", "foot.rooms": "3D Rooms", "foot.table": "Table Games", "foot.communities": "Communities", "foot.watch": "Watch Together", "foot.voice": "Voice Chat", "foot.ai": "AI Agents",
      "foot.product": "BCD Office", "foot.download": "Download", "foot.security": "Security", "foot.faq": "FAQ", "foot.about": "About", "foot.open": "Open in Browser",
      "foot.legal": "Legal & Contact", "foot.terms": "Terms of Use", "foot.privacy": "Privacy Policy", "foot.rules": "Community Guidelines", "foot.kvkk": "KVKK Notice",
      "modal.close": "Close",
      "nav.sections": "Page sections",
      "mock.textCh": "Text channels", "mock.voiceCh": "Voice channels", "mock.msg1": "I pushed a PR, can you review?", "mock.msg2": "Looking now 👍",
      "mock.bot": "Music Bot", "mock.nowPlaying": "Now playing: Sancak — Gitme Kal Diyemedim", "mock.members": "Members — 4",
      "mock.online": "Online", "mock.idle": "Idle", "mock.roomCap": "Ops Room · 3 people", "mock.channels": "Channels",
      "ios.title": "Install on iPhone", "ios.s1": "Open this site in Safari.", "ios.s2": "Tap the Share button below.", "ios.s3": "Add to Home Screen → Add.",
      "android.title": "Install on Android", "android.s1": "From Chrome menu: Install app / Add to Home Screen.", "android.s2": "If no prompt appears, try the button below.", "android.s3": "Once added, BCD Office opens like an app.", "android.install": "Install Now",
      "legal.terms": "Terms of Use", "legal.termsBody": "BCD Office provides chat, voice rooms and 3D workspaces. You are responsible for your account. Illegal content, harassment and abuse are prohibited.",
      "legal.privacy": "Privacy Policy", "legal.privacyBody": "We process account, session and preference data to run the service. Message content stays in your community. Contact hello@bcd.tech to request deletion.",
      "legal.community": "Community Guidelines", "legal.communityBody": "Be respectful, avoid spam, respect privacy. Moderators manage communities; serious violations may restrict access.",
      "legal.kvkk": "KVKK Notice", "legal.kvkkBody": "Under Turkish KVKK, identity, contact and usage data may be processed for membership, security and product development. Contact hello@bcd.tech for your rights.",
      "legal.security": "Security", "legal.securityBody": "Session cookies, permissioned APIs and optional 2FA protect your account. Change your password and contact us if you notice suspicious activity.",
      "legal.about": "About", "legal.aboutBody": "BCD Office is built by BCD TECHNOLOGIES — chat, voice, 3D rooms and AI agents in one place.",
    },
  };

  // Diğer diller İngilizce tabanı + kısa yerelleştirme
  I18N.es = Object.assign({}, I18N.en, {
    "hero.title": "Todos en la misma sala.", "nav.download": "Descargar", "nav.faq": "FAQ", "cta.title": "Abre una sala, invita a tus amigos.",
    "dl.title": "Descargar BCD Office", "faq.title": "Preguntas frecuentes", "modal.close": "Cerrar", "foot.explore": "Explorar",
  });
  I18N.de = Object.assign({}, I18N.en, {
    "hero.title": "Alle im selben Raum.", "nav.download": "Download", "cta.title": "Raum öffnen, Freunde einladen.",
    "dl.title": "BCD Office herunterladen", "faq.title": "FAQ", "modal.close": "Schließen", "foot.explore": "Entdecken",
  });
  I18N.fr = Object.assign({}, I18N.en, {
    "hero.title": "Tout le monde dans la même salle.", "nav.download": "Télécharger", "cta.title": "Ouvrez une salle, invitez vos amis.",
    "dl.title": "Télécharger BCD Office", "faq.title": "FAQ", "modal.close": "Fermer", "foot.explore": "Explorer",
  });
  I18N.it = Object.assign({}, I18N.en, {
    "hero.title": "Tutti nella stessa stanza.", "nav.download": "Scarica", "cta.title": "Apri una stanza, invita gli amici.",
    "dl.title": "Scarica BCD Office", "faq.title": "FAQ", "modal.close": "Chiudi", "foot.explore": "Esplora",
  });
  I18N.ar = Object.assign({}, I18N.en, {
    "nav.rooms": "غرف ثلاثية الأبعاد", "nav.mobile": "الجوال", "nav.games": "ألعاب", "nav.download": "تحميل", "nav.faq": "أسئلة", "nav.cta": "تحميل ويندوز",
    "hero.eyebrow": "BCD Office", "hero.title": "الجميع في نفس الغرفة.",
    "hero.lead": "قنوات صوتية ومكتب ثلاثي الأبعاد وألعاب وحالة لعب مباشرة — مكان واحد للعمل والدردشة واللعب.",
    "hero.windows": "تحميل لويندوز (.exe)", "hero.mobile": "تطبيق الجوال (أندرويد / iOS)",
    "feat1.title": "ادخل غرفة صوتية وتحدث.", "feat1.body": "التقِ في المكتب ثلاثي الأبعاد، شارك الشاشة، وشاهد معاً على جدار يوتيوب.",
    "feat1.c1": "قنوات صوتية", "feat1.c2": "مشاركة الشاشة", "feat1.c3": "جدار يوتيوب",
    "feat2.title": "دائماً معك على الجوال.", "feat2.body": "على iOS وأندرويد بدون انتظار المتجر: أدراج، شريط سفلي، أضف إلى الشاشة الرئيسية.",
    "feat2.c1": "تثبيت PWA", "feat2.c2": "تنقل سفلي", "feat2.c3": "درج القنوات",
    "feat3.title": "أظهر ما تلعبه فوراً.", "feat3.body": "تطبيق ويندوز يكتشف ألعاب Steam والكمبيوتر. العب 101 أوكي وبيشتي وطاولة النرد معاً.",
    "feat3.c1": "Rich Presence", "feat3.c2": "101 أوكي", "feat3.c3": "بيشتي وطاولة",
    "dl.title": "حمّل BCD Office", "dl.sub": "مثبت ويندوز أو تطبيق الجوال — كلاهما من هنا.",
    "faq.title": "الأسئلة الشائعة", "faq.sub": "إجابات قصيرة عن التثبيت والجوال واكتشاف الألعاب.",
    "cta.title": "افتح غرفة وادعُ أصدقاءك.", "cta.windows": "تحميل لويندوز (.exe)", "cta.mobile": "تثبيت تطبيق الجوال", "cta.web": "افتح في المتصفح",
    "foot.blurb": "مساحة عمل للمجتمع والفريق مع الدردشة والصوت والغرف ثلاثية الأبعاد.",
    "foot.explore": "استكشف", "foot.legal": "قانوني واتصال", "modal.close": "إغلاق",
    "foot.terms": "شروط الاستخدام", "foot.privacy": "سياسة الخصوصية", "foot.rules": "قواعد المجتمع", "foot.kvkk": "إشعار KVKK",
    "mock.textCh": "قنوات نصية", "mock.voiceCh": "قنوات صوتية", "mock.msg1": "أرسلت طلب سحب، هل يمكنك المراجعة؟", "mock.msg2": "أتابع الآن 👍",
    "mock.bot": "بوت الموسيقى", "mock.nowPlaying": "الآن: Sancak — Gitme Kal Diyemedim", "mock.members": "الأعضاء — 4",
    "mock.online": "متصل", "mock.idle": "خامل", "mock.roomCap": "غرفة الإدارة · 3 أشخاص", "mock.channels": "القنوات",
    "ios.title": "التثبيت على iPhone", "ios.s1": "افتح هذا الموقع في Safari.", "ios.s2": "اضغط زر المشاركة بالأسفل.", "ios.s3": "أضف إلى الشاشة الرئيسية → إضافة.",
    "android.title": "التثبيت على Android", "android.s1": "من قائمة Chrome: تثبيت التطبيق / إضافة إلى الشاشة الرئيسية.", "android.s2": "إن لم يظهر طلب، جرّب الزر أدناه.", "android.s3": "بعد الإضافة يفتح BCD Office كتطبيق.", "android.install": "ثبّت الآن",
    "faq.a1": "ويندوز لاكتشاف الألعاب والشريط؛ PWA للجوال لإضافته للشاشة الرئيسية. كلاهما من هذه الصفحة.",
    "faq.a2": "على أندرويد استخدم تثبيت التطبيق / إضافة للشاشة الرئيسية. على iPhone: Safari → مشاركة → إضافة للشاشة الرئيسية.",
    "faq.a3": "يبقى تطبيق ويندوز في الشريط، يفحص عمليات الألعاب ويعرض «يلعب الآن» مع صور Steam.",
    "faq.a4": "نعم. سجّل برمز دعوة وافتح غرفتك.",
  });
  I18N.ja = Object.assign({}, I18N.en, {
    "hero.title": "みんなが同じ部屋に。", "nav.download": "ダウンロード", "cta.title": "部屋を開いて友達を呼ぼう。",
    "dl.title": "BCD Office をダウンロード", "faq.title": "よくある質問", "modal.close": "閉じる", "foot.explore": "探す",
  });
  I18N.ko = Object.assign({}, I18N.en, {
    "hero.title": "모두가 같은 방에.", "nav.download": "다운로드", "cta.title": "방을 열고 친구를 초대하세요.",
    "dl.title": "BCD Office 다운로드", "faq.title": "자주 묻는 질문", "modal.close": "닫기", "foot.explore": "둘러보기",
  });

  function t(lang, key) {
    return (I18N[lang] && I18N[lang][key]) || (I18N.en && I18N.en[key]) || (I18N.tr[key]) || key;
  }

  function applyLang(lang) {
    const code = I18N[lang] ? lang : "tr";
    document.documentElement.lang = code;
    document.documentElement.dir = code === "ar" ? "rtl" : "ltr";
    document.title = "BCD Ofis — " + t(code, "hero.title").replace(/\.$/, "");
    document.querySelectorAll("[data-i18n]").forEach((node) => {
      const key = node.getAttribute("data-i18n");
      if (!key) return;
      node.textContent = t(code, key);
    });
    document.querySelectorAll("[data-i18n-aria]").forEach((node) => {
      const key = node.getAttribute("data-i18n-aria");
      if (!key) return;
      node.setAttribute("aria-label", t(code, key));
    });
    document.querySelectorAll(".lang-bar [data-lang]").forEach((btn) => {
      btn.classList.toggle("is-on", btn.getAttribute("data-lang") === code);
    });
    try { localStorage.setItem(LANG_KEY, code); } catch (_) { /* yok */ }
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
  });

  async function installPwa() {
    if (!deferredPrompt) return false;
    deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice.catch(() => null);
    deferredPrompt = null;
    return Boolean(choice && choice.outcome === "accepted");
  }

  function isIos() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }

  function show(id, on) {
    const node = document.getElementById(id);
    if (node) node.hidden = !on;
  }

  async function mobileInstallFlow() {
    if (isIos()) {
      show("ios-modal", true);
      return;
    }
    const installed = await installPwa();
    if (!installed) show("android-modal", true);
  }

  document.getElementById("hero-mobile-install")?.addEventListener("click", mobileInstallFlow);
  document.getElementById("cta-mobile-install")?.addEventListener("click", mobileInstallFlow);
  document.getElementById("dl-android")?.addEventListener("click", async () => {
    const installed = await installPwa();
    if (!installed) show("android-modal", true);
  });
  document.getElementById("dl-ios")?.addEventListener("click", () => show("ios-modal", true));
  document.getElementById("ios-close")?.addEventListener("click", () => show("ios-modal", false));
  document.getElementById("android-close")?.addEventListener("click", () => show("android-modal", false));
  document.getElementById("android-install-now")?.addEventListener("click", async () => {
    const ok = await installPwa();
    if (!ok && window.bcdToast) {
      window.bcdToast({ type: "info", message: "Tarayıcı menüsünden «Uygulamayı yükle» veya «Ana ekrana ekle» seçeneğini kullan." });
    }
    show("android-modal", false);
  });

  document.querySelectorAll(".modal-backdrop").forEach((node) => {
    node.addEventListener("click", (event) => {
      if (event.target === node) node.hidden = true;
    });
  });

  // Legal modals
  const legalMap = {
    terms: ["legal.terms", "legal.termsBody"],
    privacy: ["legal.privacy", "legal.privacyBody"],
    community: ["legal.community", "legal.communityBody"],
    kvkk: ["legal.kvkk", "legal.kvkkBody"],
    security: ["legal.security", "legal.securityBody"],
    about: ["legal.about", "legal.aboutBody"],
  };
  function openLegal(kind) {
    const pair = legalMap[kind];
    if (!pair) return;
    const lang = document.documentElement.lang || "tr";
    const title = document.getElementById("legal-title");
    const body = document.getElementById("legal-body");
    if (title) title.textContent = t(lang, pair[0]);
    if (body) body.innerHTML = "<p>" + t(lang, pair[1]) + "</p>";
    show("legal-modal", true);
  }
  document.querySelectorAll("[data-legal]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      openLegal(link.getAttribute("data-legal"));
    });
  });
  document.getElementById("legal-close")?.addEventListener("click", () => show("legal-modal", false));

  // Language bar
  document.querySelectorAll(".lang-bar [data-lang]").forEach((btn) => {
    btn.addEventListener("click", () => applyLang(btn.getAttribute("data-lang")));
  });
  let saved = "tr";
  try { saved = localStorage.getItem(LANG_KEY) || "tr"; } catch (_) { saved = "tr"; }
  applyLang(saved);

  // Scroll reveal
  const revealNodes = Array.from(document.querySelectorAll("[data-reveal]"));
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-in");
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.16, rootMargin: "0px 0px -40px 0px" });
    revealNodes.forEach((node, index) => {
      node.style.transitionDelay = (index % 5) * 0.06 + "s";
      io.observe(node);
    });
  } else {
    revealNodes.forEach((node) => node.classList.add("is-in"));
  }

  // Soft parallax for particles
  const particles = document.getElementById("landing-particles");
  if (particles) {
    window.addEventListener("scroll", () => {
      const y = window.scrollY || 0;
      particles.style.transform = "translate3d(" + (y * 0.03) + "px," + (y * -0.08) + "px,0)";
    }, { passive: true });
  }

  fetch("/api/download/info", { credentials: "same-origin" })
    .then((res) => (res.ok ? res.json() : null))
    .then((info) => {
      const meta = document.getElementById("dl-windows-meta");
      if (!meta || !info) return;
      const mb = info.bytes ? " · " + (info.bytes / (1024 * 1024)).toFixed(0) + " MB" : "";
      meta.textContent = info.available
        ? "v1.3.2 — Setup.exe" + mb
        : meta.textContent;
      meta.removeAttribute("data-i18n");
    })
    .catch(() => {});
})();
