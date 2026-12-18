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
    return Object.assign({
      input: "", output: "", camera: "", noise: true, echo: true, accent: "blurple", density: "cozy", fontScale: 1,
      noiseMode: "focused", inputVolume: 100, outputVolume: 100, voiceMode: "activity", pttKey: "", pttLabel: "",
    }, saved);
  })();
  const $ = (id) => document.getElementById(id);

  function save() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (error) { /* depolama kapalı */ }
  }

  // collab.js mikrofonu, kamerayı ve hoparlörü bu tercihlerle açar.
  // Gürültü engelleme modu: Odaklanmış ses (hepsi açık), Doğrudan giriş (hepsi kapalı), Özel (kutucuklar).
  function processingFlags() {
    if (prefs.noiseMode === "direct") return { noise: false, echo: false, gain: false };
    if (prefs.noiseMode === "custom") return { noise: prefs.noise, echo: prefs.echo, gain: true };
    return { noise: true, echo: true, gain: true };
  }

  // Giriş ses düzeyi: %100 dışındaysa mikrofon Web Audio kazanç düğümünden geçer.
  // İşlenmiş iz durdurulunca ham mikrofon ve ses bağlamı da kapanır.
  let activeGain = null;
  function processMic(raw) {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!raw || !Context || Number(prefs.inputVolume) === 100 || !raw.getAudioTracks().length) return raw;
    try {
      const context = new Context();
      if (context.state === "suspended") context.resume().catch(() => {});
      const source = context.createMediaStreamSource(raw);
      const gain = context.createGain();
      gain.gain.value = Number(prefs.inputVolume) / 100;
      const out = context.createMediaStreamDestination();
      source.connect(gain).connect(out);
      const track = out.stream.getAudioTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => {
        stop();
        raw.getTracks().forEach((item) => item.stop());
        context.close().catch(() => {});
        if (activeGain === gain) activeGain = null;
      };
      activeGain = gain;
      return out.stream;
    } catch (error) {
      return raw;
    }
  }

  window.bcdMediaPrefs = {
    audio: () => {
      const flags = processingFlags();
      return {
        deviceId: prefs.input ? { exact: prefs.input } : undefined,
        channelCount: 1, // konuşma için mono yeterli: kodlama CPU'su ve bant genişliği yarıya iner
        noiseSuppression: flags.noise,
        echoCancellation: flags.echo,
        autoGainControl: flags.gain,
      };
    },
    process: processMic,
    outputVolume: () => Math.min(200, Math.max(0, Number(prefs.outputVolume) || 0)),
    pushToTalk: () => prefs.voiceMode === "ptt" && Boolean(prefs.pttKey),
    // Küçük katılımcı kartları için 640x480 @ 24fps (1080p60 yerine CPU / bant genişliği tasarrufu).
    video: () => Object.assign(
      { width: { ideal: 640, max: 640 }, height: { ideal: 480, max: 480 }, frameRate: { ideal: 24, max: 24 } },
      prefs.camera ? { deviceId: { exact: prefs.camera } } : {}
    ),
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
    if (name === "customize") { paintBanner(); fillProfileEditor(); paintProfilePreview(); }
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

  function openModal(tab) {
    const modal = $("profile-modal");
    if (modal) modal.classList.remove("hidden");
    showTab(tab || "profile");
  }
  window.bcdOpenSettings = openModal;

  // ---- Profil fotoğrafı ----
  function initial() {
    const name = (window.bcdProfile && window.bcdProfile().name)
      || ($("employee-name") && $("employee-name").value)
      || "?";
    return String(name).trim().charAt(0).toLocaleUpperCase("tr") || "?";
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
    if (window.bcdPaintDockAvatar) window.bcdPaintDockAvatar(current);
  }

  /** Profil fotoğrafını 256×256 JPEG'e küçültür; kalıcı depoda (Postgres inline) küçük kalır. */
  function compressAvatarFile(file) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type)) {
        reject(new Error("Lütfen bir görsel seçin."));
        return;
      }
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(url);
        const size = 256;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Görsel işlenemedi."));
          return;
        }
        const scale = Math.max(size / image.width, size / image.height);
        const w = image.width * scale;
        const h = image.height * scale;
        ctx.fillStyle = "#1e1f22";
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(image, (size - w) / 2, (size - h) / 2, w, h);
        canvas.toBlob((blob) => {
          if (!blob) {
            reject(new Error("Görsel sıkıştırılamadı."));
            return;
          }
          resolve(new File([blob], "avatar.jpg", { type: "image/jpeg" }));
        }, "image/jpeg", 0.82);
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Görsel okunamadı."));
      };
      image.src = url;
    });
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
      const optimized = await compressAvatarFile(file);
      const form = new FormData();
      form.append("file", optimized);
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
      window.replaceOfficeMic(processMic(stream));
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
      const testGain = context.createGain();
      testGain.gain.value = Number(prefs.inputVolume) / 100;
      context.createMediaStreamSource(stream).connect(testGain).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      test = { stream, context, frame: 0, gain: testGain };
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
  if (window.bcdOnProfileChange) {
    window.bcdOnProfileChange(() => {
      syncAccountRows();
      paintAvatar();
    });
  }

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

  const FONT_STYLES = [
    ["yuvarlak", "Yuvarlak", "system-ui, Segoe UI, sans-serif"],
    ["oyuncu", "Oyuncu el yazısı", "\"Comic Neue\", cursive"],
    ["retro", "Retro yazı", "\"Press Start 2P\", monospace"],
    ["elyazisi", "El yazısı", "Caveat, cursive"],
    ["piksel", "Piksel", "\"Press Start 2P\", monospace"],
    ["terminal", "Terminal", "\"Roboto Mono\", monospace"],
    ["tekno", "Tekno", "Orbitron, sans-serif"],
    ["gotik", "Gotik", "UnifrakturCook, serif"],
    ["kalin", "Kalın blok", "Impact, sans-serif"],
    ["zarif", "Zarif el yazısı", "Pacifico, cursive"],
    ["korsan", "Korsan", "\"Permanent Marker\", cursive"],
    ["cizgiroman", "Çizgi roman", "\"Comic Neue\", cursive"],
  ];
  let draft = null;
  let baseline = null;

  function currentProfile() {
    return window.bcdProfile ? window.bcdProfile() : {};
  }

  function showSaveBar(on) {
    const bar = $("profile-save-bar");
    if (bar) bar.classList.toggle("hidden", !on);
  }

  function markDirty() {
    showSaveBar(true);
    paintProfilePreview(draft || readEditor());
  }

  function readEditor() {
    const fill = document.querySelector('input[name="name-fill"]:checked');
    return {
      name: ($("profile-display-name") && $("profile-display-name").value.trim()) || currentProfile().name,
      title: ($("profile-pronouns") && $("profile-pronouns").value.trim()) || currentProfile().title || "",
      pronouns: ($("profile-pronouns") && $("profile-pronouns").value.trim()) || "",
      accent: ($("profile-accent-hex") && $("profile-accent-hex").value) || "#5865f2",
      nameColor: ($("profile-name-hex") && $("profile-name-hex").value) || "#FFFFFF",
      nameGradient: Boolean(fill && fill.value === "gradient"),
      font: (document.querySelector(".font-style-card.is-on") && document.querySelector(".font-style-card.is-on").dataset.font) || "yuvarlak",
      bannerColor: (document.querySelector("#banner-color-picks .accent-pick.is-on") && document.querySelector("#banner-color-picks .accent-pick.is-on").dataset.bannerColor) || currentProfile().bannerColor || "#5865f2",
      bannerImage: (draft && draft.bannerImage) || currentProfile().bannerImage || "",
      bio: ($("profile-bio") && $("profile-bio").value.trim()) || "",
      avatar: (draft && draft.avatar != null) ? draft.avatar : (currentProfile().avatar || ""),
      handle: ($("profile-username-input") && !$("profile-username-input").classList.contains("hidden") && $("profile-username-input").value.trim()) || currentProfile().handle || currentProfile().username || "",
      username: currentProfile().username || "",
      theme: (document.querySelector("#banner-color-picks .accent-pick.is-on") && document.querySelector("#banner-color-picks .accent-pick.is-on").dataset.bannerColor) || "#5865f2",
    };
  }

  function fillProfileEditor() {
    const current = currentProfile();
    baseline = Object.assign({}, current);
    draft = Object.assign({}, current);
    if ($("profile-username-read")) $("profile-username-read").textContent = current.username || "—";
    if ($("profile-username-input")) {
      $("profile-username-input").value = current.handle || current.username || "";
      $("profile-username-input").classList.add("hidden");
    }
    if ($("profile-username-note")) $("profile-username-note").textContent = "";
    if ($("profile-display-name")) $("profile-display-name").value = current.name || "";
    if ($("profile-pronouns")) $("profile-pronouns").value = current.pronouns || current.title || "";
    if ($("profile-accent")) $("profile-accent").value = current.accent || current.bannerColor || "#5865f2";
    if ($("profile-accent-hex")) $("profile-accent-hex").value = (current.accent || current.bannerColor || "#5865F2").toUpperCase();
    if ($("profile-name-color")) $("profile-name-color").value = current.nameColor || "#ffffff";
    if ($("profile-name-hex")) $("profile-name-hex").value = (current.nameColor || "#FFFFFF").toUpperCase();
    document.querySelectorAll('input[name="name-fill"]').forEach((box) => {
      box.checked = (box.value === "gradient") === Boolean(current.nameGradient);
    });
    if ($("profile-bio")) $("profile-bio").value = current.bio || "";
    const grid = $("profile-font-grid");
    if (grid && !grid.childElementCount) {
      FONT_STYLES.forEach(([id, label, family]) => {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "font-style-card";
        card.dataset.font = id;
        card.style.fontFamily = family;
        card.innerHTML = "<b>Aa</b><em>Barış</em><small>" + label + "</small>";
        card.addEventListener("click", () => {
          grid.querySelectorAll(".font-style-card").forEach((node) => node.classList.toggle("is-on", node === card));
          draft = Object.assign(readEditor(), { font: id });
          markDirty();
        });
        grid.append(card);
      });
    }
    if (grid) grid.querySelectorAll(".font-style-card").forEach((card) => {
      card.classList.toggle("is-on", card.dataset.font === (current.font || "yuvarlak"));
    });
    document.querySelectorAll("#banner-color-picks .accent-pick").forEach((button) => {
      button.classList.toggle("is-on", button.dataset.bannerColor === (current.bannerColor || "#5865f2"));
    });
    showSaveBar(false);
  }

  function paintProfilePreview(source) {
    const look = source || draft || currentProfile();
    const banner = $("preview-banner");
    if (banner) {
      banner.style.setProperty("--banner", look.bannerColor || look.theme || "#5865f2");
      banner.style.backgroundImage = look.bannerImage ? "url(" + look.bannerImage + ")" : "";
    }
    const name = $("preview-name");
    if (name) {
      name.textContent = look.name || "İsimsiz";
      name.style.fontFamily = (FONT_STYLES.find((row) => row[0] === look.font) || FONT_STYLES[0])[2];
      if (look.nameGradient) {
        name.style.backgroundImage = "linear-gradient(90deg, " + (look.nameColor || "#fff") + ", " + (look.accent || "#5865f2") + ")";
        name.style.webkitBackgroundClip = "text";
        name.style.backgroundClip = "text";
        name.style.color = "transparent";
      } else {
        name.style.backgroundImage = "none";
        name.style.color = look.nameColor || "#fff";
      }
    }
    const handle = "@" + (look.handle || look.username || "kullanici");
    if ($("preview-handle")) $("preview-handle").textContent = handle;
    if ($("preview-mention")) $("preview-mention").textContent = handle;
    if ($("preview-pronouns")) $("preview-pronouns").textContent = look.pronouns || look.title || "";
    const bio = $("preview-bio");
    if (bio) {
      const text = String(look.bio || "").trim();
      bio.hidden = !text;
      bio.textContent = text;
    }
    if ($("preview-joined")) $("preview-joined").textContent = "Üyelik: " + (look.joined || "ComWit");
    [["preview-avatar-img", "preview-avatar-initial"]].forEach(([imgId, letterId]) => {
      const img = $(imgId);
      const letter = $(letterId);
      if (!img || !letter) return;
      if (look.avatar) {
        img.src = /^https?:\/\//.test(look.avatar) || look.avatar.startsWith("/") ? look.avatar : ("/api/attachments/" + look.avatar.replace(/^\/?api\/attachments\//, ""));
        img.hidden = false;
        letter.hidden = true;
      } else {
        img.removeAttribute("src");
        img.hidden = true;
        letter.hidden = false;
        letter.textContent = (look.name || "?").trim().charAt(0).toLocaleUpperCase("tr");
      }
    });
  }

  window.fillProfileEditor = fillProfileEditor;
  window.paintProfilePreview = paintProfilePreview;

  document.querySelectorAll("#banner-color-picks .accent-pick").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll("#banner-color-picks .accent-pick").forEach((node) => node.classList.toggle("is-on", node === button));
      draft = Object.assign(readEditor(), { bannerColor: button.dataset.bannerColor, theme: button.dataset.bannerColor });
      markDirty();
    });
  });
  const bannerInput = $("banner-image-input");
  if (bannerInput) bannerInput.addEventListener("change", async () => {
    const file = bannerInput.files && bannerInput.files[0];
    bannerInput.value = "";
    if (!file) return;
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/attachments", { method: "POST", body: form, credentials: "same-origin" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.url) throw new Error(body.detail || "Yüklenemedi.");
      draft = Object.assign(readEditor(), { bannerImage: body.url });
      markDirty();
    } catch (error) {
      const note = $("banner-image-note");
      if (note) note.textContent = error.message || "Yüklenemedi.";
    }
  });
  const bannerRemove = $("banner-image-remove");
  if (bannerRemove) bannerRemove.addEventListener("click", () => {
    draft = Object.assign(readEditor(), { bannerImage: "" });
    markDirty();
  });
  ["profile-display-name", "profile-pronouns", "profile-bio", "profile-accent-hex", "profile-name-hex", "profile-username-input"].forEach((id) => {
    const node = $(id);
    if (!node) return;
    node.addEventListener("input", () => {
      if (id === "profile-accent-hex" && $("profile-accent") && /^#[0-9A-Fa-f]{6}$/.test(node.value)) $("profile-accent").value = node.value;
      if (id === "profile-name-hex" && $("profile-name-color") && /^#[0-9A-Fa-f]{6}$/.test(node.value)) $("profile-name-color").value = node.value;
      draft = readEditor();
      markDirty();
    });
  });
  [["profile-accent", "profile-accent-hex"], ["profile-name-color", "profile-name-hex"]].forEach(([colorId, hexId]) => {
    const color = $(colorId);
    const hex = $(hexId);
    if (!color || !hex) return;
    color.addEventListener("input", () => {
      hex.value = color.value.toUpperCase();
      draft = readEditor();
      markDirty();
    });
  });
  document.querySelectorAll('input[name="name-fill"]').forEach((box) => {
    box.addEventListener("change", () => { draft = readEditor(); markDirty(); });
  });
  const profileAvatarInput = $("profile-avatar-input");
  if (profileAvatarInput) profileAvatarInput.addEventListener("change", async () => {
    const file = profileAvatarInput.files && profileAvatarInput.files[0];
    profileAvatarInput.value = "";
    if (!file) return;
    try {
      const optimized = await compressAvatarFile(file);
      const form = new FormData();
      form.append("file", optimized);
      const response = await fetch("/api/attachments", { method: "POST", body: form, credentials: "same-origin" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.url) throw new Error(body.detail || "Yüklenemedi.");
      draft = Object.assign(readEditor(), { avatar: body.url });
      markDirty();
      if (window.bcdSaveProfile) window.bcdSaveProfile({ avatar: body.url });
      paintAvatar();
    } catch (error) { /* yükleme notu yok */ }
  });
  const profileAvatarRemove = $("profile-avatar-remove");
  if (profileAvatarRemove) profileAvatarRemove.addEventListener("click", () => {
    draft = Object.assign(readEditor(), { avatar: "" });
    markDirty();
  });
  const usernameEdit = $("profile-username-edit");
  if (usernameEdit) usernameEdit.addEventListener("click", () => {
    const input = $("profile-username-input");
    if (!input) return;
    input.classList.remove("hidden");
    input.focus();
    if ($("profile-username-note")) $("profile-username-note").textContent = "Görünen @kullanıcı adı (giriş adı sabit kalır).";
  });
  const profileSave = $("profile-save");
  if (profileSave) profileSave.addEventListener("click", () => {
    const next = Object.assign({}, currentProfile(), draft || readEditor());
    if (window.bcdSaveProfile) window.bcdSaveProfile(next);
    if ($("employee-name")) $("employee-name").value = next.name || "";
    if ($("employee-title")) $("employee-title").value = next.pronouns || next.title || "";
    baseline = Object.assign({}, next);
    draft = Object.assign({}, next);
    showSaveBar(false);
    syncAccountRows();
    paintAvatar();
    paintBanner();
    paintProfilePreview(next);
  });
  const profileReset = $("profile-reset");
  if (profileReset) profileReset.addEventListener("click", () => {
    draft = Object.assign({}, baseline || currentProfile());
    fillProfileEditor();
    paintProfilePreview(draft);
    showSaveBar(false);
  });

  const clearLocal = $("privacy-clear-local");
  if (clearLocal) clearLocal.addEventListener("click", () => {
    Object.assign(prefs, {
      input: "", output: "", camera: "", noise: true, echo: true, accent: "blurple", density: "cozy", fontScale: 1,
      noiseMode: "focused", inputVolume: 100, outputVolume: 100, voiceMode: "activity", pttKey: "", pttLabel: "",
    });
    try { localStorage.removeItem("bcd-app-prefs"); localStorage.removeItem("bcd-sounds"); } catch (error) { /* depolama kapalı */ }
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

  // ---- Ses ve Video: gürültü modu, giriş/çıkış düzeyi, Bas Konuş ----
  function paintNoiseMode() {
    document.querySelectorAll('input[name="media-noise-mode"]').forEach((input) => { input.checked = input.value === prefs.noiseMode; });
    const custom = $("media-custom-flags");
    if (custom) custom.hidden = prefs.noiseMode !== "custom";
  }
  document.querySelectorAll('input[name="media-noise-mode"]').forEach((input) => input.addEventListener("change", () => {
    prefs.noiseMode = input.value;
    save();
    paintNoiseMode();
    applyInput();
    if (test) { stopMicTest(); startMicTest(); }
  }));
  paintNoiseMode();

  let inputTimer = 0;
  [["media-input-volume", "inputVolume"], ["media-output-volume", "outputVolume"]].forEach(([id, key]) => {
    const slider = $(id);
    if (!slider) return;
    const read = $(id + "-read");
    slider.value = prefs[key];
    if (read) read.textContent = prefs[key] + "%";
    slider.addEventListener("input", () => {
      const before = Number(prefs[key]);
      prefs[key] = Number(slider.value);
      if (read) read.textContent = prefs[key] + "%";
      save();
      if (key === "outputVolume") {
        if (window.bcdApplyVoiceVolume) window.bcdApplyVoiceVolume();
        return;
      }
      if (test && test.gain) test.gain.gain.value = prefs[key] / 100;
      if (activeGain) activeGain.gain.value = prefs[key] / 100;
      else if (before === 100 && prefs[key] !== 100) {
        // Kazanç düğümü yoksa (önceki düzey %100) mikrofon bir kez işlenmiş hâliyle yeniden alınır.
        clearTimeout(inputTimer);
        inputTimer = setTimeout(applyInput, 300);
      }
    });
  });

  function keyLabel(event) {
    if (event.code === "Space") return "Boşluk";
    if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3);
    if (/^Digit\d$/.test(event.code)) return event.code.slice(5);
    return event.key && event.key.length === 1 ? event.key.toUpperCase() : event.code;
  }
  function paintPtt() {
    document.querySelectorAll('input[name="media-voice-mode"]').forEach((input) => { input.checked = input.value === prefs.voiceMode; });
    const row = $("media-ptt-row");
    if (row) row.hidden = prefs.voiceMode !== "ptt";
    const bind = $("media-ptt-bind");
    if (bind && !bind.classList.contains("is-recording")) bind.textContent = prefs.pttLabel || "Tuş ata";
  }
  document.querySelectorAll('input[name="media-voice-mode"]').forEach((input) => input.addEventListener("change", () => {
    prefs.voiceMode = input.value;
    save();
    paintPtt();
    // Bas Konuş'a geçince açık mikrofon kapanır; ses etkinliğine dönünce açılır.
    if (window.bcdPushToTalk) window.bcdPushToTalk(prefs.voiceMode !== "ptt");
  }));
  const pttBind = $("media-ptt-bind");
  if (pttBind) pttBind.addEventListener("click", () => {
    pttBind.classList.add("is-recording");
    pttBind.textContent = "Bir tuşa bas... (Esc: iptal)";
    const capture = (event) => {
      event.preventDefault();
      event.stopPropagation();
      window.removeEventListener("keydown", capture, true);
      pttBind.classList.remove("is-recording");
      if (event.key !== "Escape") {
        prefs.pttKey = event.code;
        prefs.pttLabel = keyLabel(event);
        save();
      }
      paintPtt();
    };
    window.addEventListener("keydown", capture, true);
  });
  paintPtt();
  const typingTarget = (node) => node && (node.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName));
  let pttDown = false;
  window.addEventListener("keydown", (event) => {
    if (prefs.voiceMode !== "ptt" || !prefs.pttKey || event.code !== prefs.pttKey || event.repeat || typingTarget(event.target)) return;
    pttDown = true;
    if (window.bcdPushToTalk) window.bcdPushToTalk(true);
  });
  const release = () => {
    if (!pttDown) return;
    pttDown = false;
    if (window.bcdPushToTalk) window.bcdPushToTalk(false);
  };
  window.addEventListener("keyup", (event) => { if (event.code === prefs.pttKey) release(); });
  window.addEventListener("blur", release);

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
      const wait = Math.max(0, 300 - (performance.now() - started));
      window.setTimeout(() => {
        boot.classList.add("is-out");
        window.setTimeout(() => boot.remove(), 560);
      }, wait);
    };
    let done = false;
    const once = () => { if (!done) { done = true; hide(); } };
    // Topluluklar bu betik yüklenmeden hazır olduysa olay kaçmış olur; bayrak varsa hemen kalk.
    if (window.__bcdCommunityReady) once();
    else window.addEventListener("bcd:community-changed", once, { once: true });
    window.setTimeout(once, 2500);
  }
  // Profil fotoğrafı sunucudaki hesaptan gelir (başka cihazda değiştirilmiş olabilir).
  fetch("/api/auth/me", { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => {
      if (body && body.authenticated && window.bcdProfile) {
        const current = window.bcdProfile();
        const style = body.style || {};
        const merged = Object.assign({}, current, {
          name: body.name || current.name,
          title: body.title || current.title,
          avatar: body.avatar || "",
          username: body.username || current.username,
          font: style.font || current.font,
          accent: style.accent || current.accent,
          nameColor: style.nameColor || current.nameColor,
          nameGradient: style.nameGradient != null ? style.nameGradient : current.nameGradient,
          theme: style.theme || current.theme,
          pronouns: style.pronouns || current.pronouns,
          handle: style.handle || body.username || current.handle,
          bannerColor: style.bannerColor || style.theme || current.bannerColor,
          bannerImage: style.bannerImage != null ? style.bannerImage : current.bannerImage,
          bio: style.bio != null ? style.bio : current.bio,
        });
        try { localStorage.setItem("bcd-employee", JSON.stringify(merged)); } catch (error) { /* depolama kapalı */ }
        if (window.bcdPaintDockAvatar) window.bcdPaintDockAvatar(merged);
      }
      paintAvatar();
      fillProfileEditor();
      paintProfilePreview();
    })
    .catch(paintAvatar);
})();
