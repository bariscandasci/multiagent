(function () {
  // Kullanıcı Ayarları > UYGULAMA AYARLARI: Görünüm, Temalar, Bildirimler & Sesler, Sohbet.
  // Tercihler bu tarayıcıda (localStorage) tutulur; tema ve hızlı CSS ayrıca hesapta (/api/account/prefs).
  const KEY = "bcd-app-prefs";
  const DEFAULTS = {
    zoom: 100, chatFont: 0, wallpaper: false, theme: "koyu-gece", customCss: "", unreadBadges: true,
    linkPreviews: true, reactions: true, spoilers: "click", emoticons: true,
  };
  const THEME_CATS = {
    classic: "Klasik & Minimal",
    gamers: "Oyuncular",
    developer: "Yazılım & Geliştirici",
    music: "Müzik & Sanat",
    education: "Eğitim & Odak",
    seasonal: "Mevsimsel & Özel",
  };
  const THEMES = [
    {
      id: "koyu-gece", name: "Klasik Koyu", cat: "classic",
      colors: ["#1e1f22", "#2b2d31", "#313338", "#5865f2"],
      vars: { rail: "#1e1f22", side: "#2b2d31", main: "#313338", dock: "#232428", raise: "#1e1f22", accent: "#5865f2", accentRgb: "88,101,242", line: "rgba(255,255,255,0.06)" },
      pattern: "none",
    },
    {
      id: "saf-siyah", name: "Saf Siyah (OLED)", cat: "classic",
      colors: ["#000000", "#0a0a0a", "#050506", "#5865f2"],
      vars: { rail: "#000000", side: "#0a0a0b", main: "#000000", dock: "#050506", raise: "#0e0e10", accent: "#5865f2", accentRgb: "88,101,242", line: "rgba(255,255,255,0.1)" },
      pattern: "none",
    },
    {
      id: "siber-neon", name: "Siber Neon (Espor)", cat: "gamers",
      colors: ["#0b1020", "#12182b", "#1a1030", "#22d3ee"],
      vars: { rail: "#0b1020", side: "#12182b", main: "#0f1424", dock: "#0b1020", raise: "#1a1030", accent: "#22d3ee", accentRgb: "34,211,238", line: "rgba(34,211,238,0.18)" },
      pattern: "hex",
    },
    {
      id: "zumrut-arena", name: "Zümrüt Arena", cat: "gamers",
      colors: ["#0a120e", "#101a14", "#152018", "#22c55e"],
      vars: { rail: "#070d0a", side: "#0f1712", main: "#101a14", dock: "#0a120e", raise: "#152018", accent: "#22c55e", accentRgb: "34,197,94", line: "rgba(34,197,94,0.16)" },
      pattern: "grid",
    },
    {
      id: "kizil-kusatma", name: "Kızıl Kuşatma", cat: "gamers",
      colors: ["#140c0c", "#1c1212", "#241616", "#ef4444"],
      vars: { rail: "#100a0a", side: "#181010", main: "#1c1212", dock: "#140c0c", raise: "#241616", accent: "#ef4444", accentRgb: "239,68,68", line: "rgba(239,68,68,0.16)" },
      pattern: "carbon",
    },
    {
      id: "terminal-matrix", name: "Terminal Matrix (Dev)", cat: "developer",
      colors: ["#0b1220", "#111827", "#0f172a", "#34d399"],
      vars: { rail: "#070d18", side: "#0b1220", main: "#0f172a", dock: "#0a1020", raise: "#111827", accent: "#34d399", accentRgb: "52,211,153", line: "rgba(52,211,153,0.14)" },
      pattern: "dots",
    },
    {
      id: "gece-ide", name: "Gece Yarısı IDE", cat: "developer",
      colors: ["#1a1528", "#221c36", "#2a2344", "#c4b5fd"],
      vars: { rail: "#141022", side: "#1c1730", main: "#221c36", dock: "#181428", raise: "#2a2344", accent: "#c4b5fd", accentRgb: "196,181,253", line: "rgba(196,181,253,0.14)" },
      pattern: "soft",
    },
    {
      id: "lofi-studio", name: "Lo-Fi Gece Stüdyosu", cat: "music",
      colors: ["#2a1524", "#3a1c2e", "#4a2238", "#f59e0b"],
      vars: { rail: "#1f101c", side: "#2a1524", main: "#321a2a", dock: "#241420", raise: "#3a1c2e", accent: "#f59e0b", accentRgb: "245,158,11", line: "rgba(245,158,11,0.16)" },
      pattern: "stars",
    },
    {
      id: "synthwave-80", name: "Synthwave 80'ler", cat: "music",
      colors: ["#12082a", "#1a0f3a", "#241448", "#ec4899"],
      vars: { rail: "#0d061f", side: "#160b30", main: "#1a0f3a", dock: "#12082a", raise: "#241448", accent: "#ec4899", accentRgb: "236,72,153", line: "rgba(236,72,153,0.18)" },
      pattern: "horizon",
    },
    {
      id: "odak-kutuphane", name: "Odak & Kütüphane", cat: "education",
      colors: ["#1c1714", "#261f1a", "#322820", "#84a98c"],
      vars: { rail: "#161210", side: "#201a16", main: "#261f1a", dock: "#1c1714", raise: "#322820", accent: "#84a98c", accentRgb: "132,169,140", line: "rgba(132,169,140,0.16)" },
      pattern: "paper",
    },
  ];

  // Tekrarlayan SVG doodle duvar kağıtları (sohbette opacity CSS ile ~0.055).
  function doodleWallpaper(inner, stroke) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" viewBox="0 0 180 180" fill="none" stroke="' + (stroke || "#ffffff") + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + inner + "</svg>";
    // Tek tırnak: CSS değişkenine yazınca iç içe " çakışmasını önler.
    return "url('data:image/svg+xml," + encodeURIComponent(svg) + "')";
  }
  const DOODLES = {
    "doodle-espor": doodleWallpaper(
      '<path d="M28 48h28l8 10h20l8-10h28v18H28z"/><circle cx="42" cy="57" r="3"/><circle cx="98" cy="57" r="3"/>' +
      '<path d="M130 36c8 0 14 6 14 14v8h-8v-8c0-4-3-7-6-7"/><path d="M148 42c6 2 10 8 10 14"/>' +
      '<path d="M40 110l10-18 10 18-10 6z"/><path d="M120 108l14 14M134 108l-14 14"/><path d="M70 140h18v8H70zM78 132v24M72 138h12"/>'
    ),
    "doodle-arcade": doodleWallpaper(
      '<rect x="24" y="36" width="22" height="14" rx="2"/><path d="M30 50v10h10"/><path d="M70 40l8-8 8 8-8 8z"/>' +
      '<path d="M110 34h8v8h-8zM122 34h8v8h-8zM110 46h8v8h-8zM122 46h8v8h-8z"/>' +
      '<path d="M40 100c0-8 6-14 14-14s14 6 14 14"/><circle cx="54" cy="100" r="3"/>' +
      '<path d="M120 110l12-20 12 20H120z"/><rect x="70" y="130" width="28" height="18" rx="4"/><circle cx="78" cy="139" r="2"/><circle cx="90" cy="139" r="2"/>'
    ),
    "doodle-code": doodleWallpaper(
      '<path d="M36 44l-12 16 12 16M60 44l12 16-12 16"/><text x="88" y="62" fill="#fff" stroke="none" font-size="14" font-family="monospace">{ }</text>' +
      '<text x="30" y="110" fill="#fff" stroke="none" font-size="12" font-family="monospace">0101</text>' +
      '<rect x="110" y="88" width="42" height="28" rx="3"/><path d="M116 96h20M116 104h14"/>' +
      '<path d="M48 140c8-10 20-10 28 0M62 128v28"/><circle cx="140" cy="140" r="10"/><path d="M140 132v8l6 4"/>'
    ),
    "doodle-pcb": doodleWallpaper(
      '<rect x="30" y="34" width="36" height="28" rx="3"/><circle cx="40" cy="48" r="2"/><circle cx="56" cy="48" r="2"/>' +
      '<path d="M66 48h28M94 48v24h20"/><rect x="114" y="64" width="18" height="18" rx="2"/>' +
      '<path d="M40 90v30h24"/><circle cx="40" cy="120" r="3"/><circle cx="64" cy="120" r="3"/>' +
      '<path d="M100 110h40M120 110v30M100 140h40"/><rect x="132" y="128" width="14" height="14" rx="2"/>'
    ),
    "doodle-rhythm": doodleWallpaper(
      '<circle cx="46" cy="52" r="14"/><circle cx="46" cy="52" r="5"/><path d="M60 52c10-4 18 2 22 10"/>' +
      '<path d="M100 40v28M108 36v32"/><path d="M100 40c8 2 14 0 18-4v28c-4 4-10 6-18 4"/>' +
      '<path d="M40 110c0-10 16-10 16 0v22c0 10-16 10-16 0z"/><path d="M56 116v22"/>' +
      '<path d="M100 120c8 0 12-6 18-6s10 6 18 6 12-6 18-6"/><path d="M100 132c8 0 12-6 18-6s10 6 18 6"/>'
    ),
    "doodle-jazz": doodleWallpaper(
      '<path d="M40 70c0-20 8-34 16-34 4 18-4 34-4 34"/><path d="M56 36c8 0 14 8 14 20v8H56"/>' +
      '<rect x="100" y="34" width="40" height="10" rx="1"/><path d="M104 44v8M112 44v8M120 44v8M128 44v8M136 44v8"/>' +
      '<rect x="36" y="110" width="6" height="28"/><rect x="46" y="100" width="6" height="38"/><rect x="56" y="118" width="6" height="20"/><rect x="66" y="108" width="6" height="30"/>' +
      '<path d="M110 120l18-8 4 20-18 8z"/><circle cx="150" cy="130" r="2"/><circle cx="140" cy="148" r="1.5"/><circle cx="158" cy="150" r="1.5"/>'
    ),
    "doodle-library": doodleWallpaper(
      '<path d="M30 50h28v24H30z"/><path d="M34 50v24M54 50v24"/><path d="M80 40l16 8v28l-16-8zM96 48l16-8v28l-16 8z"/>' +
      '<circle cx="140" cy="52" r="12"/><circle cx="140" cy="52" r="4"/><path d="M140 40v-6M152 52h6"/>' +
      '<path d="M40 120h8v24H40z"/><path d="M36 120h16"/><text x="70" y="138" fill="#fff" stroke="none" font-size="18" font-family="serif">π</text>' +
      '<text x="100" y="138" fill="#fff" stroke="none" font-size="16" font-family="serif">Σ</text>' +
      '<path d="M130 124c8-2 16 4 14 12-6 2-12 0-14-4z"/><ellipse cx="138" cy="140" rx="10" ry="4"/>'
    ),
    "doodle-space": doodleWallpaper(
      '<circle cx="48" cy="48" r="14"/><circle cx="42" cy="44" r="3" fill="#fff" stroke="none" opacity="0.35"/>' +
      '<path d="M90 40l6 16 16 2-12 10 4 16-14-8-14 8 4-16-12-10 16-2z"/>' +
      '<path d="M140 36l8 20 4-8z"/><path d="M148 56v10"/><path d="M40 110c20-8 40-8 60 0-20 8-40 8-60 0z"/>' +
      '<path d="M120 120l-6 18h12l6-18"/><path d="M114 138h24"/><circle cx="150" cy="150" r="2"/><circle cx="70" cy="150" r="1.5"/>'
    ),
    "doodle-coffee": doodleWallpaper(
      '<ellipse cx="48" cy="56" rx="6" ry="4"/><ellipse cx="62" cy="48" rx="5" ry="3.5"/><ellipse cx="40" cy="44" rx="4" ry="3"/>' +
      '<path d="M100 40h24v22c0 8-6 14-12 14h0c-6 0-12-6-12-14V40z"/><path d="M124 50h10c4 0 8 4 8 8s-4 8-8 8h-6"/>' +
      '<path d="M36 110c0-10 18-10 18 0s-18 10-18 0 18-10 18 0"/><path d="M40 120h10v8H40z"/>' +
      '<circle cx="120" cy="120" r="10"/><path d="M120 112v4M128 120h-4"/><path d="M150 140c4-8 12-8 12 0"/>'
    ),
    "doodle-origami": doodleWallpaper(
      '<path d="M40 40l20 12-8 22-20-12z"/><path d="M52 52l20-4-4 24-16-8z"/>' +
      '<path d="M110 36l18 18-18 10-10-16z"/><path d="M128 54l16 8-20 14"/>' +
      '<path d="M50 110l14-6 6 14-14 6z"/><path d="M70 118l22 4-10 16-16-8z"/>' +
      '<path d="M120 120l24 8-16 18z"/><path d="M144 128l12-4-2 14z"/>'
    ),
  };

  const DOODLE_THEMES = [
    {
      id: "doodle-espor", name: "Oyun Konsolu & Espor (Desenli)", cat: "gamers", doodle: true,
      colors: ["#0c1020", "#141a2e", "#1a2238", "#38bdf8"],
      vars: { rail: "#0a0e1a", side: "#12182a", main: "#161e32", dock: "#0c1020", raise: "#1c2640", accent: "#38bdf8", accentRgb: "56,189,248", line: "rgba(56,189,248,0.16)" },
      pattern: "doodle", wallpaper: DOODLES["doodle-espor"],
    },
    {
      id: "doodle-arcade", name: "Piksel Retro Arcade (Desenli)", cat: "gamers", doodle: true,
      colors: ["#140c1c", "#1e1228", "#281830", "#f472b6"],
      vars: { rail: "#100a18", side: "#1a1024", main: "#221428", dock: "#140c1c", raise: "#2c1a34", accent: "#f472b6", accentRgb: "244,114,182", line: "rgba(244,114,182,0.16)" },
      pattern: "doodle", wallpaper: DOODLES["doodle-arcade"],
    },
    {
      id: "doodle-code", name: "Kaynak Kod & Algoritma (Desenli)", cat: "developer", doodle: true,
      colors: ["#0a1412", "#10201c", "#162820", "#4ade80"],
      vars: { rail: "#081210", side: "#0e1c18", main: "#12241e", dock: "#0a1412", raise: "#1a3028", accent: "#4ade80", accentRgb: "74,222,128", line: "rgba(74,222,128,0.14)" },
      pattern: "doodle", wallpaper: DOODLES["doodle-code"],
    },
    {
      id: "doodle-pcb", name: "Siber Devre Kartı (PCB) (Desenli)", cat: "developer", doodle: true,
      colors: ["#0a1210", "#101c18", "#162420", "#2dd4bf"],
      vars: { rail: "#08100e", side: "#0e1814", main: "#121e1a", dock: "#0a1210", raise: "#1a2a24", accent: "#2dd4bf", accentRgb: "45,212,191", line: "rgba(45,212,191,0.14)" },
      pattern: "doodle", wallpaper: DOODLES["doodle-pcb"],
    },
    {
      id: "doodle-rhythm", name: "Kulaklık & Ritim (Desenli)", cat: "music", doodle: true,
      colors: ["#1a1020", "#24162c", "#2e1c38", "#e879f9"],
      vars: { rail: "#140c1a", side: "#1e1226", main: "#261830", dock: "#1a1020", raise: "#321c3c", accent: "#e879f9", accentRgb: "232,121,249", line: "rgba(232,121,249,0.16)" },
      pattern: "doodle", wallpaper: DOODLES["doodle-rhythm"],
    },
    {
      id: "doodle-jazz", name: "Gece Konseri & Caz (Desenli)", cat: "music", doodle: true,
      colors: ["#1c1014", "#28161c", "#341c24", "#fb923c"],
      vars: { rail: "#160c10", side: "#221418", main: "#2a181e", dock: "#1c1014", raise: "#3a2028", accent: "#fb923c", accentRgb: "251,146,60", line: "rgba(251,146,60,0.16)" },
      pattern: "doodle", wallpaper: DOODLES["doodle-jazz"],
    },
    {
      id: "doodle-library", name: "Kütüphane & Bilim (Desenli)", cat: "education", doodle: true,
      colors: ["#16140f", "#201c16", "#2a241c", "#a3e635"],
      vars: { rail: "#12100c", side: "#1c1812", main: "#221e16", dock: "#16140f", raise: "#2e2820", accent: "#a3e635", accentRgb: "163,230,53", line: "rgba(163,230,53,0.14)" },
      pattern: "doodle", wallpaper: DOODLES["doodle-library"],
    },
    {
      id: "doodle-space", name: "Uzay & Astronomi (Desenli)", cat: "education", doodle: true,
      colors: ["#0c1024", "#141a34", "#1c2244", "#818cf8"],
      vars: { rail: "#0a0e1e", side: "#121830", main: "#161e3a", dock: "#0c1024", raise: "#202848", accent: "#818cf8", accentRgb: "129,140,248", line: "rgba(129,140,248,0.16)" },
      pattern: "doodle", wallpaper: DOODLES["doodle-space"],
    },
    {
      id: "doodle-coffee", name: "Gece Kahvesi & Sohbet (Desenli)", cat: "classic", doodle: true,
      colors: ["#1a1612", "#241e18", "#2e2620", "#d6b48a"],
      vars: { rail: "#14110e", side: "#1e1a14", main: "#26201a", dock: "#1a1612", raise: "#322a22", accent: "#d6b48a", accentRgb: "214,180,138", line: "rgba(214,180,138,0.16)" },
      pattern: "doodle", wallpaper: DOODLES["doodle-coffee"],
    },
    {
      id: "doodle-origami", name: "Geometrik Origami (Desenli)", cat: "classic", doodle: true,
      colors: ["#14161c", "#1c2028", "#262a34", "#94a3b8"],
      vars: { rail: "#101218", side: "#181c24", main: "#20242c", dock: "#14161c", raise: "#2a303a", accent: "#94a3b8", accentRgb: "148,163,184", line: "rgba(148,163,184,0.14)" },
      pattern: "doodle", wallpaper: DOODLES["doodle-origami"],
    },
  ];

  // Yılbaşı: çam yeşili / altın / kırmızı palet; 3D odalarda ağaç, hediye ve kar (office.js) ve arayüzde kar katmanı (snow.js).
  THEMES.splice(1, 0, {
    id: "new-year", name: "Yılbaşı", cat: "seasonal", icon: true, festive: true,
    colors: ["#08110F", "#10211E", "#0B1614", "#DC2626"],
    vars: { rail: "#08110F", side: "#10211E", main: "#0B1614", dock: "#0D1A17", raise: "#162B27", accent: "#DC2626", accent2: "#F59E0B", accentRgb: "220,38,38", line: "rgba(245,197,66,0.22)" },
    pattern: "none",
  });
  THEMES.push(...DOODLE_THEMES);
  // Geriye dönük
  THEMES.push(
    { id: "acik", name: "Açık", cat: "classic", colors: ["#e3e5e8", "#f2f3f5", "#ffffff", "#5865f2"], vars: null, pattern: "none", hidden: true },
    { id: "mor-lounge", name: "Mor Lounge", cat: "classic", colors: ["#1a1326", "#231a33", "#2b2040", "#9b84ee"], vars: null, pattern: "none", hidden: true },
  );
  const SHOWCASE_THEMES = THEMES.filter((theme) => !theme.hidden);
  let themeCatFilter = "all";
  const EMOTICONS = [
    [":'(", "😢"], [":-)", "😊"], [":)", "😊"], [":D", "😄"], [";)", "😉"], [":(", "🙁"], [":P", "😛"], [":p", "😛"],
    [":O", "😮"], [":o", "😮"], ["<3", "❤️"], ["XD", "😆"], [":|", "😐"], ["B)", "😎"], [":/", "😕"],
  ];
  const $ = (id) => document.getElementById(id);
  const prefs = (() => {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (error) { saved = {}; }
    return Object.assign({}, DEFAULTS, saved);
  })();

  // Hesapta da saklanan görünüm / sohbet tercihleri (api/account.py APP_PREF_RULES ile aynı).
  const SYNCED = ["zoom", "chatFont", "wallpaper", "unreadBadges", "linkPreviews", "reactions", "emoticons", "spoilers"];
  let serverReady = false;
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (error) { /* depolama kapalı */ }
    if (serverReady && typeof pushServer === "function") pushServer();
  }

  function note(id, text, bad) {
    const node = $(id);
    if (!node) return;
    node.textContent = text || "";
    node.classList.toggle("is-bad", Boolean(bad));
  }

  // ---- Uygula ----
  // Yakınlaştırma: masaüstü uygulamasında Chromium'un yerel sayfa yakınlaştırması (webFrame) kullanılır;
  // her şey (100vh, fare koordinatları, 3D sahne) doğru ölçeklenir. Tarayıcıda CSS zoom yedeği vardır:
  // görünüm birimleri (vh/vw) --app-zoom ile telafi edilir, JS ile konumlanan pencereler bcdUiZoom()'a
  // böler. 3D ofiste yedek kapalıdır (Three.js ışın koordinatları CSS zoom ile kayar).
  const ZOOM_MIN = 50;
  const ZOOM_MAX = 200;
  const nativeZoom = Boolean(window.bcdDesktop && typeof window.bcdDesktop.setZoomFactor === "function");
  let cssZoom = 1;
  function clampZoom(value) {
    const number = Math.round(Number(value) || 100);
    return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, number));
  }
  // Telefon genişliğinde yakınlaştırma yok sayılır: tercih hesapla senkronlanır, masaüstünde seçilen %50
  // telefonda arayüzü küçültür ve 100dvh/çekmece düzenini bozar.
  const phoneQuery = window.matchMedia ? window.matchMedia("(max-width: 768px), (max-device-width: 600px)") : null;
  function applyZoom() {
    const phone = Boolean(phoneQuery && phoneQuery.matches);
    const factor = phone ? 1 : clampZoom(prefs.zoom) / 100;
    const root = document.documentElement;
    if (nativeZoom) {
      window.bcdDesktop.setZoomFactor(factor);
      cssZoom = 1;
    } else {
      const inOffice = document.body && document.body.dataset.view === "office";
      cssZoom = inOffice ? 1 : factor;
    }
    root.style.zoom = cssZoom === 1 ? "" : String(cssZoom);
    root.style.setProperty("--app-zoom", String(cssZoom));
  }
  window.bcdUiZoom = () => cssZoom;
  if (phoneQuery && phoneQuery.addEventListener) phoneQuery.addEventListener("change", applyZoom);
  function setZoom(value) {
    prefs.zoom = clampZoom(value);
    save();
    const input = $("look-zoom");
    if (input) input.value = prefs.zoom;
    const read = $("look-zoom-read");
    if (read) read.textContent = prefs.zoom + "%";
    applyZoom();
  }
  window.bcdSetZoom = setZoom;

  let wallpaper = "";
  function themeById(id) {
    return THEMES.find((theme) => theme.id === id) || THEMES[0];
  }

  function applyThemeVars(theme) {
    const root = document.documentElement;
    root.dataset.theme = theme.id;
    root.dataset.chatPattern = theme.pattern || "none";
    root.dataset.doodle = theme.doodle ? "1" : "0";
    const vars = theme.vars;
    if (!vars) {
      root.style.removeProperty("--bg-primary");
      root.style.removeProperty("--bg-secondary");
      root.style.removeProperty("--accent-color");
      root.style.removeProperty("--bcd-accent-rgb");
      root.style.removeProperty("--chat-wallpaper");
      root.style.removeProperty("--doodle-opacity");
      return;
    }
    root.style.setProperty("--bg-primary", vars.main);
    root.style.setProperty("--bg-secondary", vars.side);
    root.style.setProperty("--accent-color", vars.accent);
    root.style.setProperty("--bcd-rail", vars.rail);
    root.style.setProperty("--bcd-side", vars.side);
    root.style.setProperty("--bcd-main", vars.main);
    root.style.setProperty("--bcd-dock", vars.dock);
    root.style.setProperty("--bcd-raise", vars.raise);
    root.style.setProperty("--bcd-line", vars.line);
    root.style.setProperty("--bcd-accent", vars.accent);
    root.style.setProperty("--bcd-accent-2", vars.accent2 || vars.accent);
    root.style.setProperty("--bcd-accent-soft", "rgba(" + vars.accentRgb + ",0.16)");
    root.style.setProperty("--bcd-accent-rgb", vars.accentRgb);
    if (theme.doodle && theme.wallpaper) {
      root.style.setProperty("--chat-wallpaper", theme.wallpaper);
      root.style.setProperty("--doodle-opacity", "0.055");
    } else {
      root.style.removeProperty("--chat-wallpaper");
      root.style.removeProperty("--doodle-opacity");
    }
  }

  let announcedTheme = "";
  function announceTheme() {
    const id = document.documentElement.dataset.theme || "";
    if (id === announcedTheme) return;
    announcedTheme = id;
    window.dispatchEvent(new CustomEvent("bcd:theme", { detail: { id } }));
  }

  function applyAll() {
    const root = document.documentElement;
    const body = document.body;
    applyZoom();
    applyThemeVars(themeById(prefs.theme));
    announceTheme();
    if (prefs.chatFont) root.style.setProperty("--chat-font-size", prefs.chatFont + "px");
    else root.style.removeProperty("--chat-font-size");
    if (!body) return;
    body.classList.toggle("custom-chat-font", Boolean(prefs.chatFont));
    body.classList.toggle("show-wallpaper", prefs.wallpaper);
    body.classList.toggle("hide-unread", !prefs.unreadBadges);
    body.classList.toggle("hide-link-previews", !prefs.linkPreviews);
    body.classList.toggle("hide-reactions", !prefs.reactions);
    body.classList.toggle("spoilers-always", prefs.spoilers === "always");
    if (wallpaper) body.style.setProperty("--server-wallpaper", wallpaper);
    let style = $("bcd-custom-css");
    if (!style) {
      style = document.createElement("style");
      style.id = "bcd-custom-css";
      document.head.appendChild(style);
    }
    if (style.textContent !== prefs.customCss) style.textContent = prefs.customCss;
  }

  // Sunucu duvar kağıdı: etkin topluluğun banner görseli, yoksa vurgu renginden yumuşak bir degrade.
  window.addEventListener("bcd:community-changed", (event) => {
    const detail = (event.detail && event.detail.detail) || {};
    const url = String(detail.banner_url || "");
    wallpaper = /^\/api\/attachments\/[\w-]+$/.test(url)
      ? "url(\"" + url + "\")"
      : "radial-gradient(circle at 20% 0%, rgba(var(--bcd-accent-rgb, 88, 101, 242), 0.22), transparent 55%), radial-gradient(circle at 100% 100%, rgba(235, 69, 158, 0.12), transparent 50%)";
    applyAll();
  });

  // ---- Sohbet: metin emotikonları -> emoji (gönderirken) ----
  const EMOTICON_RE = new RegExp("(^|\\s)(" + EMOTICONS.map(([text]) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")(?=\\s|$)", "g");
  const EMOTICON_MAP = new Map(EMOTICONS);
  window.bcdChatPrefs = {
    transform(text) {
      const value = String(text || "");
      if (!prefs.emoticons || /^(gif|sticker):/.test(value)) return value;
      return value.replace(EMOTICON_RE, (all, lead, token) => lead + (EMOTICON_MAP.get(token) || token));
    },
    prefs: () => Object.assign({}, prefs),
  };

  // Hesaptan gelen tercihleri ayar ekranındaki kontrollere yansıtır.
  function syncControls() {
    const set = (id, value) => { const node = $(id); if (node) node.value = value; };
    const check = (id, value) => { const node = $(id); if (node) node.checked = Boolean(value); };
    set("look-zoom", prefs.zoom);
    if ($("look-zoom-read")) $("look-zoom-read").textContent = prefs.zoom + "%";
    set("look-chat-font", prefs.chatFont || 0);
    if ($("look-chat-font-read")) $("look-chat-font-read").textContent = prefs.chatFont ? prefs.chatFont + "px" : "Varsayılan";
    check("look-wallpaper", prefs.wallpaper);
    check("notify-unread", prefs.unreadBadges);
    check("chat-link-previews", prefs.linkPreviews);
    check("chat-reactions", prefs.reactions);
    check("chat-emoticons", prefs.emoticons);
    document.querySelectorAll('input[name="chat-spoilers"]').forEach((input) => { input.checked = input.value === prefs.spoilers; });
  }

  // ---- Sunucu tarafı tercihler (tema + hızlı CSS) ----
  let serverTimer = 0;
  function pushServer() {
    clearTimeout(serverTimer);
    serverTimer = setTimeout(() => {
      fetch("/api/account/prefs", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ theme: prefs.theme, custom_css: prefs.customCss, app: Object.fromEntries(SYNCED.map((key) => [key, prefs[key]])) }),
      }).then((response) => {
        note("theme-css-note", response.ok ? "Kaydedildi (bu tarayıcı + hesabın)." : "Yalnız bu tarayıcıya kaydedildi.", !response.ok);
      }).catch(() => note("theme-css-note", "Yalnız bu tarayıcıya kaydedildi.", true));
    }, 500);
  }

  fetch("/api/account/prefs", { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : null))
    .then((server) => {
      if (!server) return;
      prefs.theme = server.theme || prefs.theme;
      prefs.customCss = server.custom_css != null ? server.custom_css : prefs.customCss;
      // Hesaptaki görünüm tercihleri yerel önbelleğin üstüne yazılır (ilk kez: yerel değerler hesaba taşınır).
      const app = server.app || {};
      const fresh = !Object.keys(app).length;
      SYNCED.forEach((key) => { if (key in app) prefs[key] = app[key]; });
      save();
      applyAll();
      paintThemes();
      syncControls();
      serverReady = true;
      if (fresh) pushServer();
    })
    .catch(() => {})
    .finally(() => { serverReady = true; });

  // ---- Görünüm sekmesi ----
  function wireRange(id, key, format, after) {
    const input = $(id);
    if (!input) return;
    const read = $(id + "-read");
    const paint = () => { if (read) read.textContent = format(prefs[key]); };
    input.value = prefs[key] || input.value;
    paint();
    input.addEventListener("input", () => {
      prefs[key] = Number(input.value);
      save();
      paint();
      applyAll();
      if (after) after();
    });
  }

  function wireSwitch(id, key, invert) {
    const box = $(id);
    if (!box) return;
    box.checked = invert ? !prefs[key] : Boolean(prefs[key]);
    box.addEventListener("change", () => {
      prefs[key] = invert ? !box.checked : box.checked;
      save();
      applyAll();
    });
  }

  function buildPreview() {
    const box = $("look-preview");
    if (!box) return;
    const profile = window.bcdProfile ? window.bcdProfile() : {};
    const rows = [
      { name: "Ece", color: "#eb459e", text: "Yeni tasarım dosyası yüklendi, bakabilir misin? :)" },
      { name: profile.name || "Sen", color: "#5865f2", text: "Harika görünüyor! Sunum ||cuma günü|| yapılacak. https://bcd.example/plan" },
    ];
    box.replaceChildren(...rows.map((row) => {
      const article = document.createElement("article");
      article.className = "msg";
      const avatar = document.createElement("span");
      avatar.className = "avatar";
      avatar.style.background = row.color;
      avatar.textContent = row.name.charAt(0).toLocaleUpperCase("tr");
      const body = document.createElement("div");
      const head = document.createElement("p");
      head.className = "msg-head";
      const who = document.createElement("strong");
      who.textContent = row.name;
      const time = document.createElement("time");
      time.textContent = "Bugün 14:02";
      head.append(who, time);
      const text = document.createElement("p");
      text.className = "msg-text";
      const transformed = window.bcdChatPrefs.transform(row.text);
      const spoiler = /\|\|(.+?)\|\|/.exec(transformed);
      if (spoiler) {
        const [before, after] = transformed.split(spoiler[0]);
        const span = document.createElement("span");
        span.className = "msg-spoiler";
        span.textContent = spoiler[1];
        span.addEventListener("click", () => span.classList.add("is-revealed"));
        const link = /(https?:\/\/\S+)/.exec(after);
        text.append(before, span);
        if (link) {
          const a = document.createElement("a");
          a.className = "msg-link";
          a.href = "#";
          a.textContent = link[1];
          text.append(after.slice(0, link.index), a);
        } else {
          text.append(after);
        }
      } else {
        text.textContent = transformed;
      }
      body.append(head, text);
      article.append(avatar, body);
      return article;
    }));
  }

  // Kaydırıcı sürüklenirken yalnız değer gösterilir; bırakınca uygulanır (sürüklerken arayüzün
  // ölçeklenip kaydırıcının imlecin altından kaçması engellenir).
  const zoomInput = $("look-zoom");
  if (zoomInput) {
    zoomInput.value = prefs.zoom;
    $("look-zoom-read").textContent = prefs.zoom + "%";
    zoomInput.addEventListener("input", () => { $("look-zoom-read").textContent = zoomInput.value + "%"; });
    zoomInput.addEventListener("change", () => setZoom(zoomInput.value));
  }
  const zoomReset = $("look-zoom-reset");
  if (zoomReset) zoomReset.addEventListener("click", () => setZoom(100));
  // Ctrl + / Ctrl - / Ctrl 0 (masaüstü uygulamasında menü yok; tarayıcıda kendi yakınlaştırması çalışır).
  const ZOOM_STEPS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200];
  if (nativeZoom) {
    window.addEventListener("keydown", (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const current = clampZoom(prefs.zoom);
      let next = null;
      if (event.key === "+" || event.key === "=" || event.code === "NumpadAdd") next = ZOOM_STEPS.find((step) => step > current) || ZOOM_MAX;
      else if (event.key === "-" || event.code === "NumpadSubtract") next = [...ZOOM_STEPS].reverse().find((step) => step < current) || ZOOM_MIN;
      else if (event.key === "0" || event.code === "Numpad0") next = 100;
      if (next === null) return;
      event.preventDefault();
      setZoom(next);
    });
  }
  wireRange("look-chat-font", "chatFont", (value) => (value ? value + "px" : "Varsayılan"));
  wireSwitch("look-wallpaper", "wallpaper");

  function setTheme(id, silent) {
    if (!THEMES.some((theme) => theme.id === id)) return;
    prefs.theme = id;
    save();
    applyAll();
    paintThemes();
    pushServer();
    if (!silent && window.bcdToast) window.bcdToast(themeById(id).name + " uygulandı.", "success");
  }
  window.bcdSetTheme = setTheme;
  window.bcdThemes = () => SHOWCASE_THEMES.slice();
  window.bcdPaintThemes = () => paintThemes();

  const DOODLE_FOCUS = {
    "doodle-espor": '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="24" width="48" height="22" rx="8"/><path d="M20 35h8M24 31v8M40 33h.01M46 37h.01"/><path d="M16 24c0-6 6-10 16-10s16 4 16 10"/></svg>',
    "doodle-arcade": '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="22" y="10" width="20" height="28" rx="3"/><circle cx="32" cy="48" r="10"/><path d="M32 42v12M26 48h12"/><rect x="26" y="16" width="4" height="4"/><rect x="34" y="16" width="4" height="4"/><rect x="26" y="24" width="4" height="4"/><rect x="34" y="24" width="4" height="4"/></svg>',
    "doodle-code": '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M22 18L10 32l12 14M42 18l12 14-12 14"/><path d="M36 14L28 50"/></svg>',
    "doodle-pcb": '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="18" y="18" width="28" height="28" rx="4"/><circle cx="26" cy="32" r="3"/><circle cx="38" cy="32" r="3"/><path d="M10 32h8M46 32h8M32 10v8M32 46v8"/><path d="M14 14l6 6M50 14l-6 6M14 50l6-6M50 50l-6-6"/></svg>',
    "doodle-rhythm": '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 28a10 10 0 0 1 10-10h2v28h-2a10 10 0 0 1-10-10z"/><path d="M46 28a10 10 0 0 0-10-10h-2v28h2a10 10 0 0 0 10-10z"/><path d="M30 18h4v28h-4z"/><circle cx="20" cy="48" r="3"/><circle cx="44" cy="48" r="3"/></svg>',
    "doodle-jazz": '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 44c0-14 6-24 12-24 4 12-2 24-2 24"/><path d="M32 20c6 0 12 6 12 14v6H32"/><path d="M40 18l10 4v8"/><rect x="12" y="48" width="40" height="6" rx="1"/></svg>',
    "doodle-library": '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 18h16v32H14z"/><path d="M30 18l18 6v26l-18-6z"/><path d="M18 18v32M26 18v32"/><path d="M40 12l6 3v8l-6-3z"/></svg>',
    "doodle-space": '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="32" cy="30" r="12"/><path d="M16 34c10-6 22-6 32 0-10 6-22 6-32 0z"/><path d="M44 14l4 10 2-4"/><circle cx="18" cy="16" r="2"/><circle cx="50" cy="48" r="1.5"/><path d="M28 48l-4 8h8l4-8"/></svg>',
    "doodle-coffee": '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 22h28v18a12 12 0 0 1-12 12h-4a12 12 0 0 1-12-12V22z"/><path d="M44 28h8a6 6 0 0 1 0 12h-8"/><path d="M24 14c2 3 2 5 0 8M32 12c2 3 2 6 0 10"/><ellipse cx="30" cy="54" rx="16" ry="3"/></svg>',
    "new-year": '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M32 8l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z" fill="currentColor" fill-opacity="0.35"/><path d="M32 22l-10 12h6l-9 11h26l-9-11h6z"/><path d="M30 45v7h4v-7"/><circle cx="27" cy="38" r="1.6" fill="currentColor"/><circle cx="37" cy="42" r="1.6" fill="currentColor"/><path d="M12 12v.01M52 18v.01M50 8v.01M14 28v.01" stroke-width="3"/></svg>',
    "doodle-origami": '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 40L32 12l20 28-20 12z"/><path d="M32 12v40M12 40l20-8 20 8"/><path d="M44 20l10-4-2 12"/></svg>',
  };

  function themePreview(theme) {
    const preview = document.createElement("div");
    preview.className = "theme-preview pattern-" + (theme.pattern || "none") + (theme.doodle ? " has-doodle" : "") + (theme.festive ? " has-festive" : "");
    preview.style.setProperty("--tp-rail", theme.colors[0]);
    preview.style.setProperty("--tp-side", theme.colors[1]);
    preview.style.setProperty("--tp-main", theme.colors[2]);
    preview.style.setProperty("--tp-accent", theme.colors[3]);
    if (theme.wallpaper) preview.style.setProperty("--tp-wallpaper", theme.wallpaper);
    preview.innerHTML =
      '<aside class="tp-rail"><i></i><i></i><i></i></aside>' +
      '<aside class="tp-side"><b></b><b></b><b class="on"></b></aside>' +
      '<main class="tp-chat">' +
      '<div class="tp-msg"><span></span><p><strong></strong><i></i></p></div>' +
      '<div class="tp-msg me"><span></span><p><strong></strong><i></i></p></div>' +
      '<div class="tp-msg"><span></span><p><strong></strong><i></i></p></div>' +
      "</main>";
    if ((theme.doodle || theme.icon) && DOODLE_FOCUS[theme.id]) {
      const focus = document.createElement("div");
      focus.className = "tp-focus";
      focus.setAttribute("aria-hidden", "true");
      focus.innerHTML = DOODLE_FOCUS[theme.id];
      preview.append(focus);
    }
    return preview;
  }

  function themeCard(theme) {
    const active = prefs.theme === theme.id;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "theme-showcase-card" + (active ? " is-on" : "") + (theme.doodle ? " is-doodle" : "");
    button.dataset.theme = theme.id;
    button.dataset.cat = theme.cat;
    if (theme.doodle) button.dataset.doodle = "1";
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", active ? "true" : "false");
    if (theme.doodle) {
      const doodleBadge = document.createElement("span");
      doodleBadge.className = "theme-doodle-pill";
      doodleBadge.textContent = "Desenli";
      button.append(doodleBadge);
    }
    const meta = document.createElement("div");
    meta.className = "theme-showcase-meta";
    const title = document.createElement("strong");
    title.textContent = theme.name;
    const tag = document.createElement("span");
    tag.className = "theme-showcase-tag";
    tag.textContent = THEME_CATS[theme.cat] || theme.cat;
    const badge = document.createElement("em");
    badge.className = "theme-showcase-badge";
    badge.textContent = active ? "Aktif" : "Uygula";
    meta.append(title, tag, badge);
    button.append(themePreview(theme), meta);
    button.addEventListener("click", () => setTheme(theme.id));
    return button;
  }

  function filteredThemes() {
    if (themeCatFilter === "all") return SHOWCASE_THEMES;
    if (themeCatFilter === "doodle") return SHOWCASE_THEMES.filter((theme) => theme.doodle);
    return SHOWCASE_THEMES.filter((theme) => theme.cat === themeCatFilter);
  }

  // ---- Temalar ----
  function paintThemes() {
    const settingsGrid = $("theme-grid");
    if (settingsGrid) {
      settingsGrid.replaceChildren(...SHOWCASE_THEMES.map(themeCard));
    }
    const discoverGrid = $("discover-theme-grid");
    if (discoverGrid) {
      discoverGrid.replaceChildren(...filteredThemes().map(themeCard));
    }
    document.querySelectorAll("#theme-category-bar .theme-cat").forEach((btn) => {
      const on = btn.dataset.themeCat === themeCatFilter;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    const editor = $("theme-css");
    if (editor && document.activeElement !== editor) editor.value = prefs.customCss;
    const count = $("theme-css-count");
    if (count) count.textContent = prefs.customCss.length + " / 20000";
  }

  document.querySelectorAll("#theme-category-bar .theme-cat").forEach((btn) => {
    btn.addEventListener("click", () => {
      themeCatFilter = btn.dataset.themeCat || "all";
      paintThemes();
    });
  });
  const editor = $("theme-css");
  if (editor) {
    editor.addEventListener("input", () => {
      prefs.customCss = editor.value.slice(0, 20000);
      save();
      applyAll();
      const count = $("theme-css-count");
      if (count) count.textContent = prefs.customCss.length + " / 20000";
      note("theme-css-note", "Uygulandı; kaydediliyor...");
      pushServer();
    });
    editor.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      event.preventDefault();
      const start = editor.selectionStart;
      editor.setRangeText("  ", start, editor.selectionEnd, "end");
      editor.dispatchEvent(new Event("input"));
    });
  }
  const cssReset = $("theme-css-reset");
  if (cssReset) cssReset.addEventListener("click", () => {
    prefs.customCss = "";
    save();
    applyAll();
    paintThemes();
    pushServer();
  });

  // ---- Bildirimler & Sesler ----
  function paintPermission() {
    const status = $("notify-permission-status");
    const button = $("notify-permission");
    if (!status) return;
    if (!("Notification" in window)) {
      status.textContent = "Bu tarayıcı masaüstü bildirimlerini desteklemiyor.";
      if (button) button.disabled = true;
      return;
    }
    const labels = { granted: "İzin verildi", denied: "Engellendi — tarayıcı site ayarlarından açın", default: "Henüz sorulmadı" };
    status.textContent = labels[Notification.permission] || Notification.permission;
    status.dataset.state = Notification.permission;
    if (button) button.disabled = Notification.permission !== "default";
  }
  const permission = $("notify-permission");
  if (permission) permission.addEventListener("click", async () => {
    try { await Notification.requestPermission(); } catch (error) { /* eski tarayıcı */ }
    paintPermission();
    if ("Notification" in window && Notification.permission === "granted") {
      try { new Notification("ComWit", { body: "Masaüstü bildirimleri açık.", silent: true }); } catch (error) { /* gösterilemedi */ }
    }
  });
  wireSwitch("notify-unread", "unreadBadges");

  function paintSounds() {
    if (!window.bcdSounds) return;
    const current = window.bcdSounds.prefs();
    const slider = $("sound-volume");
    if (slider) slider.value = current.volume;
    const read = $("sound-volume-read");
    if (read) read.textContent = current.volume + "%";
    const mute = $("sound-mute");
    if (mute) mute.checked = current.muted;
  }
  const volume = $("sound-volume");
  if (volume) volume.addEventListener("input", () => {
    window.bcdSounds.setVolume(volume.value);
    paintSounds();
  });
  const muteAll = $("sound-mute");
  if (muteAll) muteAll.addEventListener("change", () => {
    window.bcdSounds.setMuted(muteAll.checked);
    paintSounds();
  });
  document.querySelectorAll("[data-sound-preview]").forEach((button) => button.addEventListener("click", () => {
    const played = window.bcdSounds && window.bcdSounds.play(button.dataset.soundPreview);
    note("sound-note", played ? "" : "Tüm sesler kapalı veya ana ses düzeyi %0.", !played);
  }));

  // ---- Sohbet ----
  wireSwitch("chat-link-previews", "linkPreviews");
  wireSwitch("chat-reactions", "reactions");
  const emoticons = $("chat-emoticons");
  if (emoticons) {
    emoticons.checked = prefs.emoticons;
    emoticons.addEventListener("change", () => {
      prefs.emoticons = emoticons.checked;
      save();
      buildPreview();
    });
  }
  document.querySelectorAll('input[name="chat-spoilers"]').forEach((input) => {
    input.checked = input.value === prefs.spoilers;
    input.addEventListener("change", () => {
      prefs.spoilers = input.value;
      save();
      applyAll();
    });
  });
  const table = $("chat-emoticon-table");
  if (table) {
    const seen = new Set();
    table.replaceChildren(...EMOTICONS.filter(([, emoji]) => !seen.has(emoji) && seen.add(emoji)).map(([text, emoji]) => {
      const cell = document.createElement("span");
      const code = document.createElement("code");
      code.textContent = text;
      cell.append(code, " → " + emoji);
      return cell;
    }));
  }

  // Sekme açılınca canlı parçalar tazelenir.
  document.querySelectorAll("[data-settings-tab]").forEach((button) => button.addEventListener("click", () => {
    const tab = button.dataset.settingsTab;
    if (tab === "look") buildPreview();
    if (tab === "themes") paintThemes();
    if (tab === "notify") { paintPermission(); paintSounds(); }
  }));

  if (document.body) new MutationObserver(applyZoom).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
  applyAll();
  paintThemes();
  paintPermission();
  paintSounds();
  buildPreview();
  window.bcdAppPrefs = { get: () => Object.assign({}, prefs), apply: applyAll };
})();
