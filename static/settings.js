(function () {
  // Kullanıcı Ayarları: profil, ses/görüntü cihazları, görünüm ve bildirimler.
  // Cihaz ve görünüm tercihleri bu tarayıcıda (localStorage) tutulur; profil sunucuya kaydedilir.
  const PREFS_KEY = "bcd-settings";
  const ACCENTS = {
    blurple: { main: "#5865f2", alt: "#4752c4", soft: "rgba(88, 101, 242, 0.16)", rgb: "88, 101, 242" },
    green: { main: "#248046", alt: "#1a6336", soft: "rgba(36, 128, 70, 0.16)", rgb: "36, 128, 70" },
    gold: { main: "#d4af37", alt: "#c9a23f", soft: "rgba(212, 175, 55, 0.14)", rgb: "212, 175, 55" },
    ice: { main: "#38bdf8", alt: "#0ea5e9", soft: "rgba(56, 189, 248, 0.14)", rgb: "56, 189, 248" },
  };
  const prefs = (() => {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}"); } catch (error) { saved = {}; }
    return Object.assign({ input: "", output: "", camera: "", noise: true, echo: true, accent: "blurple", density: "cozy", fontScale: 1 }, saved);
  })();
  const $ = (id) => document.getElementById(id);

  function save() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (error) { /* depolama kapalı */ }
  }

  // collab.js mikrofonu, kamerayı ve hoparlörü bu tercihlerle açar.
  window.bcdMediaPrefs = {
    audio: () => ({
      deviceId: prefs.input ? { exact: prefs.input } : undefined,
      noiseSuppression: prefs.noise,
      echoCancellation: prefs.echo,
      autoGainControl: true,
    }),
    video: () => (prefs.camera ? { deviceId: { exact: prefs.camera } } : true),
    output: () => prefs.output,
  };

  // ---- Görünüm ----
  function applyLook() {
    const accent = ACCENTS[prefs.accent] || ACCENTS.blurple;
    const root = document.documentElement.style;
    root.setProperty("--bcd-accent", accent.main);
    root.setProperty("--bcd-accent-2", accent.alt);
    root.setProperty("--bcd-accent-soft", accent.soft);
    root.setProperty("--bcd-accent-rgb", accent.rgb);
    root.setProperty("--bcd-font-scale", prefs.fontScale || 1);
    document.documentElement.dataset.accent = prefs.accent;
    document.body.classList.toggle("density-compact", prefs.density === "compact");
    document.querySelectorAll(".accent-pick[data-accent]").forEach((button) => {
      const on = button.dataset.accent === prefs.accent;
      button.classList.toggle("is-on", on);
      button.setAttribute("aria-checked", on ? "true" : "false");
    });
    const scaleInput = $("look-font-scale");
    const scaleRead = $("look-font-scale-read");
    if (scaleInput && document.activeElement !== scaleInput) scaleInput.value = prefs.fontScale || 1;
    if (scaleRead) scaleRead.textContent = Math.round((prefs.fontScale || 1) * 100) + "%";
  }

  // ---- Sekmeler ----
  function showTab(name) {
    document.querySelectorAll('[role="tab"][data-settings-tab]').forEach((button) => {
      button.setAttribute("aria-selected", button.dataset.settingsTab === name ? "true" : "false");
    });
    document.querySelectorAll("[data-settings-pane]").forEach((pane) => {
      pane.hidden = pane.dataset.settingsPane !== name;
    });
    if (name !== "media") stopMicTest();
    if (name === "media") loadDevices();
    if (name === "team" && window.bcdRefreshTeam) window.bcdRefreshTeam();
    if (name === "profile") { paintAvatar(); syncAccountRows(); }
    if (name === "customize") paintBanner();
  }

  // ---- Hesabım alt sekmeleri (Hesap Bilgileri / Şifre ve Güvenlik) ----
  function showSubtab(name) {
    document.querySelectorAll("[data-settings-subtab]").forEach((button) => {
      const on = button.dataset.settingsSubtab === name;
      button.classList.toggle("is-on", on);
      button.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.querySelectorAll("[data-settings-subpane]").forEach((pane) => {
      pane.classList.toggle("hidden", pane.dataset.settingsSubpane !== name);
    });
  }

  function closeModal() {
    const modal = $("profile-modal");
    if (modal) modal.classList.add("hidden");
    stopMicTest();
    if (window.bcdCloseStatusPicker) window.bcdCloseStatusPicker();
  }

  // ---- Profil fotoğrafı ----
  function initial() {
    const name = ($("employee-name") && $("employee-name").value) || "?";
    return name.trim().charAt(0).toLocaleUpperCase("tr") || "?";
  }

  function paintAvatar() {
    const current = window.bcdProfile ? window.bcdProfile() : {};
    [["settings-avatar-img", "settings-avatar-initial"], ["mini-avatar-img", "mini-avatar-initial"]].forEach(([imgId, letterId]) => {
      const img = $(imgId);
      const letter = $(letterId);
      if (img) {
        img.hidden = !current.avatar;
        if (current.avatar) img.src = current.avatar;
      }
      if (letter) {
        letter.hidden = Boolean(current.avatar);
        letter.textContent = initial();
      }
    });
    const dock = document.querySelector(".user-photo");
    if (dock) dock.src = current.avatar || "/static/bcd-logo.png";
  }

  // ---- Hesabım satırları: görünen ad, kullanıcı adı, unvan, durum ----
  const STATUS_LABEL = { online: "Çevrimiçi", idle: "Boşta", busy: "Rahatsız Etmeyin", invisible: "Görünmez" };

  function syncAccountRows(profileOverride) {
    const current = profileOverride || (window.bcdProfile ? window.bcdProfile() : {});
    const setText = (id, value) => { const el = $(id); if (el) el.textContent = value; };
    setText("row-name-value", current.name || "—");
    setText("row-title-value", current.title || "—");
    setText("row-username-value", current.username || "—");
    setText("row-username-value-2", current.username || "—");
    setText("mini-profile-name", current.name || "—");
    const statusValue = $("row-status-value");
    if (statusValue) {
      statusValue.replaceChildren();
      const dot = document.createElement("span");
      dot.className = "status-dot";
      dot.dataset.status = current.status || "online";
      statusValue.append(dot, document.createTextNode((current.statusText || "").trim() || STATUS_LABEL[current.status] || "Çevrimiçi"));
    }
    const miniDot = document.querySelector("#mini-avatar .status-dot");
    if (miniDot) miniDot.dataset.status = current.status || "online";
  }

  // ---- Satır içi "Düzenle": görünen ad ve unvan yerinde düzenlenir ----
  function wireRowEdit(fieldKey, inputId) {
    const row = document.querySelector('.settings-row[data-row="' + fieldKey + '"]');
    const input = $(inputId);
    const button = row && row.querySelector('[data-row-edit="' + fieldKey + '"]');
    if (!row || !input || !button) return;
    function commit() {
      const value = input.value.trim();
      if (value && window.bcdSaveProfile) window.bcdSaveProfile({ [fieldKey]: value });
      row.classList.remove("is-editing");
      input.classList.add("hidden");
      button.textContent = "Düzenle";
    }
    function cancel() {
      const current = window.bcdProfile ? window.bcdProfile() : {};
      input.value = current[fieldKey] || "";
      row.classList.remove("is-editing");
      input.classList.add("hidden");
      button.textContent = "Düzenle";
    }
    button.addEventListener("click", () => {
      if (row.classList.contains("is-editing")) { commit(); return; }
      row.classList.add("is-editing");
      input.classList.remove("hidden");
      button.textContent = "Kaydet";
      input.focus();
      input.select();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); commit(); }
      else if (event.key === "Escape") { event.preventDefault(); cancel(); }
    });
  }

  // ---- Profil Özelleştirme: banner rengi/görseli ve hakkımda ----
  function paintBanner() {
    const current = window.bcdProfile ? window.bcdProfile() : {};
    const banner = $("settings-banner");
    if (banner) {
      banner.style.setProperty("--banner", current.bannerColor || "#5865f2");
      const colorLayer = banner.querySelector(".settings-banner-color");
      if (colorLayer) colorLayer.style.backgroundImage = current.bannerImage ? "url(" + JSON.stringify(current.bannerImage) + ")" : "none";
    }
    document.querySelectorAll("#banner-color-picks .accent-pick").forEach((button) => {
      button.classList.toggle("is-on", button.dataset.bannerColor === (current.bannerColor || "#5865f2"));
    });
    const bio = $("profile-bio");
    if (bio && document.activeElement !== bio) bio.value = current.bio || "";
    const removeBtn = $("banner-image-remove");
    if (removeBtn) removeBtn.hidden = !current.bannerImage;
  }

  async function uploadBanner(file) {
    const note = $("banner-image-note");
    if (!file) return;
    if (!/^image\//.test(file.type)) {
      if (note) note.textContent = "Lütfen bir görsel seçin.";
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      if (note) note.textContent = "Görsel 10 MB'tan küçük olmalı.";
      return;
    }
    if (note) note.textContent = "Yükleniyor...";
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/attachments", { method: "POST", body: form, credentials: "same-origin" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.url) throw new Error(body.detail || "Yüklenemedi.");
      if (window.bcdSaveProfile) window.bcdSaveProfile({ bannerImage: body.url });
      if (note) note.textContent = "Banner görseli güncellendi.";
      paintBanner();
    } catch (error) {
      if (note) note.textContent = error.message || "Yüklenemedi.";
    }
  }

  // ---- Sol menü arama filtresi ----
  function applySearch(query) {
    const needle = query.trim().toLocaleLowerCase("tr");
    const groupHasMatch = new Map();
    document.querySelectorAll('.settings-nav-scroll [role="tab"]').forEach((button) => {
      const haystack = (button.textContent + " " + (button.dataset.settingsSearch || "")).toLocaleLowerCase("tr");
      const match = !needle || haystack.includes(needle);
      button.dataset.match = match ? "true" : "false";
      const group = button.dataset.settingsGroup;
      groupHasMatch.set(group, Boolean(groupHasMatch.get(group)) || match);
    });
    document.querySelectorAll(".settings-section-label").forEach((label) => {
      label.classList.toggle("search-hide", Boolean(needle) && !groupHasMatch.get(label.dataset.settingsGroup));
    });
    const empty = $("settings-search-empty");
    if (empty) empty.classList.toggle("hidden", !needle || Array.from(groupHasMatch.values()).some(Boolean));
  }

  async function uploadAvatar(file) {
    const note = $("settings-avatar-note");
    if (!file) return;
    if (!/^image\//.test(file.type)) {
      if (note) note.textContent = "Lütfen bir görsel seçin.";
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      if (note) note.textContent = "Görsel 10 MB'tan küçük olmalı.";
      return;
    }
    if (note) note.textContent = "Yükleniyor...";
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/attachments", { method: "POST", body: form, credentials: "same-origin" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.url) throw new Error(body.detail || "Yüklenemedi.");
      if (window.bcdSaveProfile) window.bcdSaveProfile({ avatar: body.url });
      if (note) note.textContent = "Profil fotoğrafı güncellendi.";
      paintAvatar();
    } catch (error) {
      if (note) note.textContent = error.message || "Yüklenemedi.";
    }
  }

  // ---- Cihazlar ----
  async function loadDevices() {
    const note = $("media-note");
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
      if (note) note.textContent = "Bu tarayıcı cihaz seçimini desteklemiyor.";
      return;
    }
    let devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    // Etiketler izin verilmeden boş gelir; bir kez izin istenir.
    if (devices.length && devices.every((device) => !device.label)) {
      try {
        const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
        probe.getTracks().forEach((track) => track.stop());
        devices = await navigator.mediaDevices.enumerateDevices();
      } catch (error) {
        if (note) note.textContent = "Cihaz adlarını görmek için mikrofon izni gerekir.";
      }
    }
    fill($("media-input"), devices.filter((device) => device.kind === "audioinput"), prefs.input, "Varsayılan mikrofon");
    fill($("media-output"), devices.filter((device) => device.kind === "audiooutput"), prefs.output, "Varsayılan çıkış");
    fill($("media-camera"), devices.filter((device) => device.kind === "videoinput"), prefs.camera, "Varsayılan kamera");
    const output = $("media-output");
    if (output && !("setSinkId" in HTMLMediaElement.prototype)) {
      output.disabled = true;
      output.title = "Bu tarayıcı çıkış cihazı seçimini desteklemiyor.";
    }
  }

  function fill(select, devices, current, fallback) {
    if (!select) return;
    select.replaceChildren();
    const first = document.createElement("option");
    first.value = "";
    first.textContent = fallback;
    select.appendChild(first);
    devices.forEach((device, index) => {
      if (!device.deviceId || device.deviceId === "default" || device.deviceId === "communications") return;
      const option = document.createElement("option");
      option.value = device.deviceId;
      option.textContent = device.label || fallback + " " + (index + 1);
      select.appendChild(option);
    });
    select.value = Array.from(select.options).some((option) => option.value === current) ? current : "";
  }

  async function applyInput() {
    // Sesli kanaldayken yeni mikrofon hemen devreye girer (bağlantılar yeni izi kullanır).
    if (!window.replaceOfficeMic || !window.bcdVoiceState || !window.bcdVoiceState().on) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: window.bcdMediaPrefs.audio() });
      window.replaceOfficeMic(stream);
    } catch (error) {
      const note = $("media-note");
      if (note) note.textContent = "Mikrofon değiştirilemedi.";
    }
  }

  function applyOutput() {
    document.querySelectorAll("audio[id^='voice-']").forEach((audio) => {
      if (audio.setSinkId) audio.setSinkId(prefs.output || "").catch(() => {});
    });
    // Kişi başı ses seviyesi Web Audio üzerinden çalar; çıkış cihazı orada da değişir.
    if (window.bcdSetVoiceOutput) window.bcdSetVoiceOutput(prefs.output || "");
  }

  // ---- Mikrofon testi ----
  let test = null;
  async function startMicTest() {
    const button = $("mic-test");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: window.bcdMediaPrefs.audio() });
      const context = new (window.AudioContext || window.webkitAudioContext)();
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      context.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      test = { stream, context, frame: 0 };
      const fillBar = $("mic-meter-fill");
      const tick = () => {
        if (!test) return;
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (const value of data) peak = Math.max(peak, Math.abs(value - 128));
        if (fillBar) fillBar.style.width = Math.min(100, (peak / 90) * 100).toFixed(0) + "%";
        test.frame = requestAnimationFrame(tick);
      };
      tick();
      if (button) button.textContent = "Testi durdur";
    } catch (error) {
      const note = $("media-note");
      if (note) note.textContent = "Mikrofon açılamadı.";
    }
  }

  function stopMicTest() {
    if (!test) return;
    cancelAnimationFrame(test.frame);
    test.stream.getTracks().forEach((track) => track.stop());
    test.context.close().catch(() => {});
    test = null;
    const fillBar = $("mic-meter-fill");
    if (fillBar) fillBar.style.width = "0%";
    const button = $("mic-test");
    if (button) button.textContent = "Testi başlat";
  }

  // ---- Bağlantılar ----
  document.querySelectorAll("[data-settings-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      showTab(button.dataset.settingsTab);
      if (button.dataset.settingsSubtab) showSubtab(button.dataset.settingsSubtab);
    });
  });
  document.querySelectorAll("[data-settings-subtab]").forEach((button) => {
    button.addEventListener("click", () => showSubtab(button.dataset.settingsSubtab));
  });
  const close = $("settings-close");
  if (close) close.addEventListener("click", closeModal);
  document.addEventListener("keydown", (event) => {
    const modal = $("profile-modal");
    if (event.key === "Escape" && modal && !modal.classList.contains("hidden")) closeModal();
  });
  const opener = $("profile-open");
  if (opener) opener.addEventListener("click", () => showTab("profile"));

  const searchInput = $("settings-search-input");
  if (searchInput) searchInput.addEventListener("input", () => applySearch(searchInput.value));

  wireRowEdit("name", "employee-name");
  wireRowEdit("title", "employee-title");
  const statusRowEdit = $("row-status-edit");
  if (statusRowEdit) statusRowEdit.addEventListener("click", () => {
    if (window.bcdOpenStatusPicker) window.bcdOpenStatusPicker(statusRowEdit);
  });
  if (window.bcdOnProfileChange) window.bcdOnProfileChange(syncAccountRows);

  const avatarInput = $("settings-avatar-input");
  if (avatarInput) avatarInput.addEventListener("change", () => {
    uploadAvatar(avatarInput.files && avatarInput.files[0]);
    avatarInput.value = "";
  });
  const avatarRemove = $("settings-avatar-remove");
  if (avatarRemove) avatarRemove.addEventListener("click", () => {
    if (window.bcdSaveProfile) window.bcdSaveProfile({ avatar: "" });
    paintAvatar();
  });

  document.querySelectorAll("#banner-color-picks .accent-pick").forEach((button) => {
    button.addEventListener("click", () => {
      if (window.bcdSaveProfile) window.bcdSaveProfile({ bannerColor: button.dataset.bannerColor });
      paintBanner();
    });
  });
  const bannerInput = $("banner-image-input");
  if (bannerInput) bannerInput.addEventListener("change", () => {
    uploadBanner(bannerInput.files && bannerInput.files[0]);
    bannerInput.value = "";
  });
  const bannerRemove = $("banner-image-remove");
  if (bannerRemove) bannerRemove.addEventListener("click", () => {
    if (window.bcdSaveProfile) window.bcdSaveProfile({ bannerImage: "" });
    paintBanner();
  });
  const bioInput = $("profile-bio");
  if (bioInput) bioInput.addEventListener("blur", () => {
    if (window.bcdSaveProfile) window.bcdSaveProfile({ bio: bioInput.value.trim() });
  });

  const clearLocal = $("privacy-clear-local");
  if (clearLocal) clearLocal.addEventListener("click", () => {
    Object.assign(prefs, { input: "", output: "", camera: "", noise: true, echo: true, accent: "blurple", density: "cozy", fontScale: 1 });
    save();
    applyLook();
    if (window.bcdSaveProfile) window.bcdSaveProfile({ bannerColor: "", bannerImage: "", bio: "" });
    paintBanner();
    const note = $("privacy-clear-note");
    if (note) note.textContent = "Yerel tercihler ve özelleştirmeler varsayılana döndürüldü.";
  });

  const openStudio = $("open-agent-studio");
  if (openStudio) openStudio.addEventListener("click", () => {
    closeModal();
    if (window.showView) window.showView("studio");
  });

  [["media-input", "input", applyInput], ["media-output", "output", applyOutput], ["media-camera", "camera", null]].forEach(([id, key, after]) => {
    const select = $(id);
    if (!select) return;
    select.addEventListener("change", () => {
      prefs[key] = select.value;
      save();
      if (after) after();
      if (key === "input" && test) {
        stopMicTest();
        startMicTest();
      }
    });
  });
  [["media-noise", "noise"], ["media-echo", "echo"]].forEach(([id, key]) => {
    const box = $(id);
    if (!box) return;
    box.checked = prefs[key];
    box.addEventListener("change", () => {
      prefs[key] = box.checked;
      save();
      applyInput();
    });
  });
  const testButton = $("mic-test");
  if (testButton) testButton.addEventListener("click", () => (test ? stopMicTest() : startMicTest()));

  document.querySelectorAll(".accent-pick[data-accent]").forEach((button) => {
    button.addEventListener("click", () => {
      prefs.accent = button.dataset.accent;
      save();
      applyLook();
    });
  });
  const density = $("look-density");
  if (density) {
    density.value = prefs.density;
    density.addEventListener("change", () => {
      prefs.density = density.value;
      save();
      applyLook();
    });
  }
  const fontScale = $("look-font-scale");
  if (fontScale) {
    fontScale.value = prefs.fontScale || 1;
    fontScale.addEventListener("input", () => {
      prefs.fontScale = parseFloat(fontScale.value) || 1;
      save();
      applyLook();
    });
  }

  // Masaüstü uygulaması: kapat butonu tepsiye küçültsün mü (ana süreçte saklanır).
  const trayRow = $("tray-row");
  const trayBox = $("look-tray");
  if (window.bcdDesktop && trayRow && trayBox) {
    trayRow.hidden = false;
    window.bcdDesktop.getCloseToTray().then((value) => { trayBox.checked = value !== false; }).catch(() => { trayBox.checked = true; });
    trayBox.addEventListener("change", () => window.bcdDesktop.setCloseToTray(trayBox.checked));
  } else if ($("tray-note")) {
    $("tray-note").textContent = "Sistem tepsisi seçeneği Windows masaüstü uygulamasında görünür.";
  }

  applyLook();
  syncAccountRows();
  paintBanner();
  // Açılış perdesi: sayfa ve topluluklar yüklenince yumuşakça kalkar (en fazla 4 sn).
  const boot = $("boot-splash");
  if (boot) {
    const started = performance.now();
    const hide = () => {
      const wait = Math.max(0, 650 - (performance.now() - started));
      window.setTimeout(() => {
        boot.classList.add("is-out");
        window.setTimeout(() => boot.remove(), 420);
      }, wait);
    };
    let done = false;
    const once = () => { if (!done) { done = true; hide(); } };
    window.addEventListener("bcd:community-changed", once, { once: true });
    window.setTimeout(once, 4000);
  }
  // Profil fotoğrafı sunucudaki hesaptan gelir (başka cihazda değiştirilmiş olabilir).
  fetch("/api/auth/me", { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => {
      if (body && body.authenticated && window.bcdProfile) {
        const current = window.bcdProfile();
        if ((body.avatar || "") !== (current.avatar || "")) {
          try { localStorage.setItem("bcd-employee", JSON.stringify(Object.assign(current, { avatar: body.avatar || "" }))); } catch (error) { /* depolama kapalı */ }
        }
      }
      paintAvatar();
    })
    .catch(paintAvatar);
})();
