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
    // Geriye dönük
    { id: "acik", name: "Açık", cat: "classic", colors: ["#e3e5e8", "#f2f3f5", "#ffffff", "#5865f2"], vars: null, pattern: "none", hidden: true },
    { id: "mor-lounge", name: "Mor Lounge", cat: "classic", colors: ["#1a1326", "#231a33", "#2b2040", "#9b84ee"], vars: null, pattern: "none", hidden: true },
  ];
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
  function applyZoom() {
    const factor = clampZoom(prefs.zoom) / 100;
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
    const vars = theme.vars;
    if (!vars) {
      root.style.removeProperty("--bg-primary");
      root.style.removeProperty("--bg-secondary");
      root.style.removeProperty("--accent-color");
      root.style.removeProperty("--bcd-accent-rgb");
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
    root.style.setProperty("--bcd-accent-2", vars.accent);
    root.style.setProperty("--bcd-accent-soft", "rgba(" + vars.accentRgb + ",0.16)");
    root.style.setProperty("--bcd-accent-rgb", vars.accentRgb);
  }

  function applyAll() {
    const root = document.documentElement;
    const body = document.body;
    applyZoom();
    applyThemeVars(themeById(prefs.theme));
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

  function themePreview(theme) {
    const preview = document.createElement("div");
    preview.className = "theme-preview pattern-" + (theme.pattern || "none");
    preview.style.setProperty("--tp-rail", theme.colors[0]);
    preview.style.setProperty("--tp-side", theme.colors[1]);
    preview.style.setProperty("--tp-main", theme.colors[2]);
    preview.style.setProperty("--tp-accent", theme.colors[3]);
    preview.innerHTML =
      '<aside class="tp-rail"><i></i><i></i><i></i></aside>' +
      '<aside class="tp-side"><b></b><b></b><b class="on"></b></aside>' +
      '<main class="tp-chat">' +
      '<div class="tp-msg"><span></span><p><strong></strong><i></i></p></div>' +
      '<div class="tp-msg me"><span></span><p><strong></strong><i></i></p></div>' +
      '<div class="tp-msg"><span></span><p><strong></strong><i></i></p></div>' +
      "</main>";
    return preview;
  }

  function themeCard(theme) {
    const active = prefs.theme === theme.id;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "theme-showcase-card" + (active ? " is-on" : "");
    button.dataset.theme = theme.id;
    button.dataset.cat = theme.cat;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", active ? "true" : "false");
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

  // ---- Temalar ----
  function paintThemes() {
    const settingsGrid = $("theme-grid");
    if (settingsGrid) {
      settingsGrid.replaceChildren(...SHOWCASE_THEMES.map(themeCard));
    }
    const discoverGrid = $("discover-theme-grid");
    if (discoverGrid) {
      const list = themeCatFilter === "all"
        ? SHOWCASE_THEMES
        : SHOWCASE_THEMES.filter((theme) => theme.cat === themeCatFilter);
      discoverGrid.replaceChildren(...list.map(themeCard));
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
      try { new Notification("BCD Command Center", { body: "Masaüstü bildirimleri açık.", silent: true }); } catch (error) { /* gösterilemedi */ }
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
