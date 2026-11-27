(function () {
  // Kullanıcı Ayarları: profil, ses/görüntü cihazları, görünüm ve bildirimler.
  // Cihaz ve görünüm tercihleri bu tarayıcıda (localStorage) tutulur; profil sunucuya kaydedilir.
  const PREFS_KEY = "bcd-settings";
  const ACCENTS = {
    gold: { main: "#d4af37", alt: "#c9a23f", soft: "rgba(212, 175, 55, 0.14)", rgb: "212, 175, 55" },
    emerald: { main: "#10b981", alt: "#059669", soft: "rgba(16, 185, 129, 0.14)", rgb: "16, 185, 129" },
    ice: { main: "#38bdf8", alt: "#0ea5e9", soft: "rgba(56, 189, 248, 0.14)", rgb: "56, 189, 248" },
  };
  const prefs = (() => {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}"); } catch (error) { saved = {}; }
    return Object.assign({ input: "", output: "", camera: "", noise: true, echo: true, accent: "gold", density: "cozy" }, saved);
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
    const accent = ACCENTS[prefs.accent] || ACCENTS.gold;
    const root = document.documentElement.style;
    root.setProperty("--bcd-gold", accent.main);
    root.setProperty("--bcd-gold-2", accent.alt);
    root.setProperty("--bcd-gold-soft", accent.soft);
    root.setProperty("--bcd-accent-rgb", accent.rgb);
    document.documentElement.dataset.accent = prefs.accent;
    document.body.classList.toggle("density-compact", prefs.density === "compact");
    document.querySelectorAll(".accent-pick").forEach((button) => {
      const on = button.dataset.accent === prefs.accent;
      button.classList.toggle("is-on", on);
      button.setAttribute("aria-checked", on ? "true" : "false");
    });
  }

  // ---- Sekmeler ----
  function showTab(name) {
    document.querySelectorAll("[data-settings-tab]").forEach((button) => {
      button.setAttribute("aria-selected", button.dataset.settingsTab === name ? "true" : "false");
    });
    document.querySelectorAll("[data-settings-pane]").forEach((pane) => {
      pane.hidden = pane.dataset.settingsPane !== name;
    });
    if (name !== "media") stopMicTest();
    if (name === "media") loadDevices();
    if (name === "team" && window.bcdRefreshTeam) window.bcdRefreshTeam();
    if (name === "profile") paintAvatar();
  }

  function closeModal() {
    const modal = $("profile-modal");
    if (modal) modal.classList.add("hidden");
    stopMicTest();
  }

  // ---- Profil fotoğrafı ----
  function initial() {
    const name = ($("employee-name") && $("employee-name").value) || "?";
    return name.trim().charAt(0).toLocaleUpperCase("tr") || "?";
  }

  function paintAvatar() {
    const current = window.bcdProfile ? window.bcdProfile() : {};
    const img = $("settings-avatar-img");
    const letter = $("settings-avatar-initial");
    if (img) {
      img.hidden = !current.avatar;
      if (current.avatar) img.src = current.avatar;
    }
    if (letter) {
      letter.hidden = Boolean(current.avatar);
      letter.textContent = initial();
    }
    const dock = document.querySelector(".user-photo");
    if (dock) dock.src = current.avatar || "/static/bcd-logo.png";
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
    button.addEventListener("click", () => showTab(button.dataset.settingsTab));
  });
  const close = $("settings-close");
  if (close) close.addEventListener("click", closeModal);
  document.addEventListener("keydown", (event) => {
    const modal = $("profile-modal");
    if (event.key === "Escape" && modal && !modal.classList.contains("hidden")) closeModal();
  });
  const opener = $("profile-open");
  if (opener) opener.addEventListener("click", () => showTab("profile"));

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

  document.querySelectorAll(".accent-pick").forEach((button) => {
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
