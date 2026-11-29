(function () {
  // Kullanıcı Ayarları > UYGULAMA AYARLARI: Görünüm, Temalar, Bildirimler & Sesler, Sohbet.
  // Tercihler bu tarayıcıda (localStorage) tutulur; tema ve hızlı CSS ayrıca hesapta (/api/account/prefs).
  const KEY = "bcd-app-prefs";
  const DEFAULTS = {
    zoom: 100, chatFont: 0, wallpaper: false, theme: "koyu-gece", customCss: "", unreadBadges: true,
    linkPreviews: true, reactions: true, spoilers: "click", emoticons: true,
  };
  const THEMES = [
    { id: "koyu-gece", name: "Klasik Koyu", colors: ["#1e1f22", "#2b2d31", "#313338", "#5865f2"] },
    { id: "saf-siyah", name: "Saf Siyah (OLED)", colors: ["#000000", "#0a0a0a", "#050506", "#5865f2"] },
    { id: "siber-neon", name: "Siber Neon", colors: ["#0b1020", "#12182b", "#1a1030", "#22d3ee"] },
    { id: "acik", name: "Açık", colors: ["#e3e5e8", "#f2f3f5", "#ffffff", "#5865f2"] },
    { id: "mor-lounge", name: "Mor Lounge", colors: ["#1a1326", "#231a33", "#2b2040", "#9b84ee"] },
  ];
  const DISCOVER_THEMES = ["koyu-gece", "saf-siyah", "siber-neon"];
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
  function applyAll() {
    const root = document.documentElement;
    const body = document.body;
    applyZoom();
    root.dataset.theme = prefs.theme;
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

  function setTheme(id) {
    if (!THEMES.some((theme) => theme.id === id)) return;
    prefs.theme = id;
    save();
    applyAll();
    paintThemes();
    pushServer();
  }
  window.bcdSetTheme = setTheme;

  // ---- Temalar ----
  function paintThemes() {
    const paintGrid = (grid, ids) => {
      if (!grid) return;
      const list = ids ? THEMES.filter((theme) => ids.includes(theme.id)) : THEMES;
      grid.replaceChildren(...list.map((theme) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "theme-card" + (prefs.theme === theme.id ? " is-on" : "");
        button.dataset.theme = theme.id;
        button.setAttribute("role", "radio");
        button.setAttribute("aria-checked", prefs.theme === theme.id ? "true" : "false");
        const swatch = document.createElement("span");
        swatch.className = "theme-swatch";
        theme.colors.forEach((color) => {
          const part = document.createElement("i");
          part.style.background = color;
          swatch.append(part);
        });
        const label = document.createElement("strong");
        label.textContent = theme.name;
        button.append(swatch, label);
        button.addEventListener("click", () => setTheme(theme.id));
        return button;
      }));
    };
    paintGrid($("theme-grid"));
    paintGrid($("discover-theme-grid"), DISCOVER_THEMES);
    const editor = $("theme-css");
    if (editor && document.activeElement !== editor) editor.value = prefs.customCss;
    const count = $("theme-css-count");
    if (count) count.textContent = prefs.customCss.length + " / 20000";
  }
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
