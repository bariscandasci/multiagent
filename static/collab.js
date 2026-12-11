(function () {
  const PROFILE_KEY = "bcd-employee";
  const MENTIONS = [
    ["@yönetici", ""],
    ["@yonetici", ""],
    ["@pazar", "Pazar, satış ve müşteri: "],
    ["@arge", "Teknik, mimari ve Ar-Ge: "],
    ["@finans", "Finans, gider ve maliyet: "]
  ];
  const peers = new Map();
  const pcs = new Map();
  const iceQueues = new Map();
  let socket = null;
  let selfId = "";
  // 3D oda anahtarı: sesli kanaldaysan o kanalın odası (her kanal ayrı oda), değilsen
  // açık topluluğun lobisi. Avatarlar ve ortak ekran yalnız aynı odadakilere görünür.
  let office = "bcd";
  let communityRoom = "bcd";

  function desiredOffice() {
    return voiceOn ? voiceChannel : communityRoom;
  }

  function syncOffice() {
    const next = desiredOffice();
    if (next === office) return;
    office = next;
    if (socket && socket.readyState === WebSocket.OPEN) send({ type: "office", room: office });
    publishPeers();
  }

  function screenUrl() {
    return "/api/office/screen?room=" + encodeURIComponent(office);
  }
  let voiceOn = false;
  // Hangi sesli kanaldayız: ana topluluğun "room"u veya "<topluluk>:<kanal>".
  let voiceChannel = "room";
  let voiceLabel = "Genel";
  let voiceRevert = null;
  let localStream = null;
  let shareStream = null;
  const remoteShares = new Map();
  let channel = "genel";
  let reconnectTimer = 0;
  let speaking = false;
  let lastVoiceState = "";
  let analyserTick = 0;
  let directory = [];
  let accountUser = "";
  let meRole = "";
  let selfPose = null;
  let selfActivity = null;
  let localMediaAt = 0;
  let roomMedia = null;
  let activityTick = 0;
  let lastWsRtt = null;
  let lastRtcRtt = null;
  let latencyTimer = 0;

  function latencyQuality(ms) {
    if (ms == null || !Number.isFinite(ms)) return "unknown";
    if (ms < 60) return "good";
    if (ms <= 150) return "ok";
    return "bad";
  }

  function paintLatency() {
    const wrap = document.getElementById("voice-signal-wrap");
    const ping = document.getElementById("voice-ping");
    if (!wrap || !ping) return;
    const preferred = voiceOn && lastRtcRtt != null ? lastRtcRtt : lastWsRtt;
    const quality = latencyQuality(preferred);
    wrap.classList.toggle("is-good", quality === "good");
    wrap.classList.toggle("is-ok", quality === "ok");
    wrap.classList.toggle("is-bad", quality === "bad");
    if (preferred == null) {
      ping.textContent = "— ms";
      wrap.title = "Bağlantı kalitesi ölçülüyor…";
      return;
    }
    const ms = Math.max(0, Math.round(preferred));
    ping.textContent = ms + " ms";
    const parts = [];
    if (lastWsRtt != null) parts.push("Sunucu " + Math.round(lastWsRtt) + " ms");
    if (lastRtcRtt != null) parts.push("Ses (WebRTC) " + Math.round(lastRtcRtt) + " ms");
    const label = quality === "good" ? "İyi" : quality === "ok" ? "Orta" : "Yüksek gecikme";
    wrap.title = "Bağlantı: " + label + " · " + parts.join(" · ");
  }

  async function sampleRtcRtt() {
    if (!voiceOn || !pcs.size) {
      lastRtcRtt = null;
      return null;
    }
    let best = null;
    for (const pc of pcs.values()) {
      if (!pc || pc.connectionState === "closed" || pc.connectionState === "failed") continue;
      try {
        const stats = await pc.getStats();
        stats.forEach((report) => {
          let seconds = null;
          if (report.type === "candidate-pair" && report.state === "succeeded" && report.currentRoundTripTime != null) {
            seconds = Number(report.currentRoundTripTime);
          } else if (report.type === "remote-inbound-rtp" && report.roundTripTime != null) {
            seconds = Number(report.roundTripTime);
          }
          if (seconds == null || !Number.isFinite(seconds)) return;
          const ms = Math.round(seconds * 1000);
          if (best == null || ms < best) best = ms;
        });
      } catch (_) { /* stats desteklenmiyor */ }
    }
    lastRtcRtt = best;
    return best;
  }

  function applyRoomMedia(payload) {
    if (!payload) return;
    const closing = payload.mode === "default" || payload.mode === "board" || payload.playing === false;
    roomMedia = closing ? null : payload;
    if (window.officeApplyMedia) window.officeApplyMedia(payload);
    else if (window.setWallMedia) window.setWallMedia(payload);
  }

  function absorbScreen(screen) {
    if (!screen) return;
    const id = String(screen.video_id || screen.youtubeId || "");
    const url = String(screen.url || "");
    const liveYt = screen.mode === "youtube" && id;
    const liveWeb = (screen.mode === "web" || screen.mode === "video" || screen.mode === "embed" || screen.mode === "webview") && url;
    if (liveYt && window.officeWallVideoId === id) return;
    const wall = window.officeWallState ? window.officeWallState() : null;
    if (liveWeb && wall && wall.url === url && wall.mode === screen.mode) return;
    if (!liveYt && !liveWeb && !window.officeWallVideoId && !(wall && wall.url) && (screen.mode === "board" || screen.mode === "default" || screen.playing === false)) return;
    applyRoomMedia(screen);
  }

  function publishScreen(payload) {
    const message = Object.assign({ action: "screen_media", type: "screen_media" }, payload || {});
    if (message.mode === "default" || message.mode === "board") {
      message.mode = "default";
    } else if (message.mode === "web" || message.mode === "video" || message.mode === "embed" || message.mode === "webview" || message.mode === "share") {
      /* olduğu gibi */
    } else if (message.mode !== "share") {
      message.mode = message.mode || "youtube";
    }
    localMediaAt = Date.now();
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
      return;
    }
    fetch(screenUrl(), {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(message),
    }).catch(() => note("Ekran odadaki diğer kişilere iletilemedi."));
  }

  function profile() {
    try {
      const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || "{}");
      if (saved && saved.name) return saved;
    } catch (error) {
      /* kayıt bozuksa varsayılan profile dön */
    }
    return { name: "Barış Can Daşcı", title: "Kurucu", status: "online" };
  }

  function stylePayload(next) {
    return {
      font: next.font || "yuvarlak",
      accent: next.accent || next.bannerColor || "#5865f2",
      nameColor: next.nameColor || "#FFFFFF",
      nameGradient: Boolean(next.nameGradient),
      theme: next.theme || next.bannerColor || "#5865f2",
      pronouns: next.pronouns || next.title || "",
      handle: next.handle || next.username || "",
      bannerColor: next.bannerColor || "#5865f2",
      bannerImage: next.bannerImage || "",
      bio: next.bio || "",
    };
  }

  // options.remote === false: yalnız yerel önbellek (açılışta hesaptan gelen veriyi geri yazmamak için).
  function saveProfile(next, options) {
    const remote = !options || options.remote !== false;
    const previous = profile();
    if (!next.username && previous.username) next.username = previous.username;
    localStorage.setItem(PROFILE_KEY, JSON.stringify(next));
    window.officeIdentity = next;
    paintProfile(next);
    notifyProfileListeners(next);
    if (window.setOfficeIdentity) window.setOfficeIdentity(next.name, next.title);
    const style = stylePayload(next);
    send({ type: "profile", name: next.name, title: next.title || next.pronouns || "", status: next.status, avatar: next.avatar || "", style });
    if (remote) fetch("/api/auth/me", {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: next.name, title: next.title || next.pronouns || "Ekip", avatar: next.avatar || "", style })
    }).catch(() => {});
    repaintAvatars(accountUser || next.username || "");
    paintRoster();
  }
  window.bcdSaveProfile = (change) => saveProfile(Object.assign(profile(), change));
  window.bcdProfile = () => profile();
  window.bcdSetStatus = (status) => window.bcdSaveProfile({ status });

  // Kullanıcı Ayarları (settings.js) profil değiştiğinde satırlarını bu yoldan tazeler.
  const profileListeners = [];
  window.bcdOnProfileChange = (fn) => { if (typeof fn === "function") profileListeners.push(fn); };
  function notifyProfileListeners(next) {
    profileListeners.forEach((fn) => {
      try { fn(next); } catch (error) { /* dinleyici hatası sessiz geçilir */ }
    });
  }

  const STATUS_WORD = { online: "Çevrimiçi", idle: "Boşta", busy: "Rahatsız Etmeyin", invisible: "Görünmez" };
  const ROOM_AGENTS = ["Sistem Yönetici", "Yazılım Mimarı", "Satış & CRM", "Muhasebeci"];
  let deaf = false;

  function selfStatusText(next) {
    return (next && next.statusText || "").trim() || STATUS_WORD[(next && next.status) || "online"] || "Çevrimiçi";
  }

  const GAMEPAD_SVG = '<svg class="gamepad-fallback" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8.5 7h7c2.5 0 4.5 2 4.5 4.5S18 16 15.5 16H14l-1.2 1.8a1.2 1.2 0 0 1-2 0L9.6 16H8.5C6 16 4 14 4 11.5S6 7 8.5 7zm1.2 2.2a.9.9 0 0 0-.9.9v.7H8a.9.9 0 0 0 0 1.8h.8v.7a.9.9 0 0 0 1.8 0v-.7h.8a.9.9 0 0 0 0-1.8h-.8v-.7a.9.9 0 0 0-.9-.9zM15 10.2a1 1 0 1 0 0 2 1 1 0 0 0 0-2zm2.2 2.2a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/></svg>';

  function steamCapsuleFromActivity(activity) {
    const id = Number(activity && activity.steam_appid) || 0;
    if (id <= 0) return "";
    return "https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/" + id + "/capsule_184x69.jpg";
  }

  function activityImageSrc(activity) {
    if (!activity) return "";
    return activity.game_image || steamCapsuleFromActivity(activity) || "";
  }

  function activityArtNode(activity, className) {
    const wrap = document.createElement("span");
    wrap.className = className || "member-activity-art";
    const src = activityImageSrc(activity);
    if (src) {
      const img = document.createElement("img");
      img.className = "member-activity-img";
      img.src = src;
      img.alt = "";
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", () => {
        wrap.innerHTML = GAMEPAD_SVG;
      });
      wrap.append(img);
    } else {
      wrap.innerHTML = GAMEPAD_SVG;
    }
    return wrap;
  }

  function paintSelfActivity() {
    const label = document.getElementById("employee-label");
    if (!label) return;
    let status = label.querySelector(".user-status");
    if (!status) {
      status = document.createElement("span");
      status.className = "user-status";
      label.append(status);
    }
    if (selfActivity && selfActivity.game_name) {
      status.hidden = true;
      let act = label.querySelector(".user-activity");
      if (!act) {
        act = document.createElement("span");
        act.className = "user-activity member-activity";
        label.append(act);
      }
      act.hidden = false;
      act.replaceChildren();
      act.append(activityArtNode(selfActivity));
      const text = document.createElement("span");
      text.className = "member-activity-text";
      const game = document.createElement("strong");
      game.className = "member-activity-game";
      game.textContent = selfActivity.game_name;
      const verb = document.createElement("span");
      verb.className = "member-activity-verb";
      verb.textContent = " oynuyor";
      text.append(game, verb);
      act.append(text);
    } else {
      status.className = "user-status";
      status.hidden = false;
      status.textContent = selfStatusText(profile());
      const act = label.querySelector(".user-activity");
      if (act) act.remove();
    }
  }

  function paintDockAvatar(next) {
    const url = String((next && next.avatar) || "").trim();
    const letter = String((next && next.name) || "?").trim().charAt(0).toLocaleUpperCase("tr") || "?";
    document.querySelectorAll(".user-avatar").forEach((wrap) => {
      const img = wrap.querySelector(".user-photo");
      let initial = wrap.querySelector(".user-initial");
      if (url) {
        if (img) {
          img.hidden = false;
          if (img.getAttribute("src") !== url) img.src = url;
          img.alt = (next && next.name) || "";
        }
        if (initial) initial.hidden = true;
        return;
      }
      if (img) {
        img.hidden = true;
        img.removeAttribute("src");
        img.alt = "";
      }
      if (!initial) {
        initial = document.createElement("b");
        initial.className = "user-initial";
        const dot = wrap.querySelector(".status-dot");
        wrap.insertBefore(initial, dot || null);
      }
      initial.hidden = false;
      initial.textContent = letter;
    });
  }
  window.bcdPaintDockAvatar = paintDockAvatar;

  function paintProfile(next) {
    const name = document.getElementById("employee-name");
    const title = document.getElementById("employee-title");
    const dot = document.getElementById("employee-dot");
    if (name && document.activeElement !== name) name.value = next.name;
    if (title && document.activeElement !== title) title.value = next.title;
    if (dot) dot.dataset.status = next.status || "online";
    const label = document.getElementById("employee-label");
    if (label) {
      label.replaceChildren();
      const who = document.createElement("strong");
      who.className = "user-name";
      who.textContent = next.name;
      const state = document.createElement("span");
      state.className = "user-status" + (selfActivity && selfActivity.game_name ? " is-playing" : "");
      state.textContent = selfStatusText(next);
      label.append(who, state);
      paintSelfActivity();
    }
    paintDockAvatar(next);
    const stageName = document.getElementById("stage-name");
    if (stageName) stageName.textContent = next.name;
    paintStatusPopover(next);
    paintRoster();
    notifyProfileListeners(next);
  }

  // ---- Durum seçici: alt kullanıcı barının ve Kullanıcı Ayarları "Durum" satırının ortak popover'ı ----
  function paintStatusPopover(next) {
    const popover = document.getElementById("user-status-popover");
    if (!popover) return;
    const popName = document.getElementById("user-status-popover-name");
    const popTitle = document.getElementById("user-status-popover-title");
    if (popName) popName.textContent = next.name;
    if (popTitle) popTitle.textContent = next.title;
    const headDot = popover.querySelector(".user-status-popover-head .status-dot");
    if (headDot) headDot.dataset.status = next.status || "online";
    popover.querySelectorAll(".user-status-option").forEach((button) => {
      button.classList.toggle("is-on", button.dataset.statusSet === (next.status || "online"));
    });
    const customInput = document.getElementById("custom-status-text");
    if (customInput && document.activeElement !== customInput) customInput.value = next.statusText || "";
  }

  function closeStatusPopover() {
    const popover = document.getElementById("user-status-popover");
    if (!popover || popover.classList.contains("hidden")) return;
    popover.classList.add("hidden");
    const anchor = document.getElementById(popover.dataset.anchor || "");
    if (anchor) anchor.setAttribute("aria-expanded", "false");
    popover.removeAttribute("data-anchor");
  }

  const STATUS_POPOVER_WIDTH = 260;

  function openStatusPopover(anchor) {
    const popover = document.getElementById("user-status-popover");
    if (!popover || !anchor) return;
    if (!popover.classList.contains("hidden") && popover.dataset.anchor === anchor.id) {
      closeStatusPopover();
      return;
    }
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1; // CSS zoom yedeği: görüntü px -> CSS px
    const rect = anchor.getBoundingClientRect();
    popover.style.left = Math.max(12, Math.min(rect.left / z, window.innerWidth / z - STATUS_POPOVER_WIDTH - 12)) + "px";
    popover.style.bottom = Math.max(12, (window.innerHeight - rect.top) / z + 8) + "px";
    popover.style.top = "auto";
    popover.classList.remove("hidden");
    popover.dataset.anchor = anchor.id;
    anchor.setAttribute("aria-expanded", "true");
    paintStatusPopover(profile());
  }
  window.bcdOpenStatusPicker = openStatusPopover;
  window.bcdCloseStatusPicker = closeStatusPopover;

  document.addEventListener("click", (event) => {
    const popover = document.getElementById("user-status-popover");
    if (!popover || popover.classList.contains("hidden")) return;
    if (popover.contains(event.target)) return;
    const anchor = document.getElementById(popover.dataset.anchor || "");
    if (anchor && anchor.contains(event.target)) return;
    closeStatusPopover();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const popover = document.getElementById("user-status-popover");
    if (popover && !popover.classList.contains("hidden")) {
      event.stopImmediatePropagation();
      closeStatusPopover();
    }
  });
  const userIdentity = document.getElementById("user-identity");
  if (userIdentity) userIdentity.addEventListener("click", () => openStatusPopover(userIdentity));
  document.querySelectorAll(".user-status-option").forEach((button) => {
    button.addEventListener("click", () => {
      window.bcdSetStatus(button.dataset.statusSet);
      closeStatusPopover();
    });
  });
  const customStatusForm = document.getElementById("custom-status-form");
  if (customStatusForm) {
    customStatusForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const input = document.getElementById("custom-status-text");
      window.bcdSaveProfile({ statusText: (input.value || "").trim() });
      closeStatusPopover();
    });
  }

  function note(text) {
    const node = document.getElementById("room-note");
    if (node) node.textContent = text || "";
  }

  function send(payload) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(payload));
  }

  function wsUrl() {
    // window.BCD_SERVER_URL: .env içindeki PUBLIC_SERVER_URL (bkz. /config.js).
    const base = new URL(window.BCD_SERVER_URL || location.href);
    const protocol = base.protocol === "https:" ? "wss" : "ws";
    return protocol + "://" + base.host + "/ws/office";
  }

  function connect() {
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
    const who = profile();
    let opened;
    try {
      opened = new WebSocket(wsUrl());
    } catch (error) {
      note("Toplantı odasına bağlanılamadı.");
      scheduleReconnect();
      return;
    }
    socket = opened;
    opened.addEventListener("open", () => {
      note("Odaya bağlı.");
      send({ type: "hello", name: who.name, title: who.title, status: who.status });
      window.dispatchEvent(new CustomEvent("bcd:ws-ready"));
    });
    opened.addEventListener("message", (event) => {
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch (error) {
        return;
      }
      onEvent(payload);
    });
    opened.addEventListener("close", () => {
      if (socket !== opened) return;
      socket = null;
      selfId = "";
      lastVoiceState = "";
      Array.from(pendingSends.keys()).forEach((nonce) => markFailed(nonce));
      resetVoiceLinks();
      peers.clear();
      publishPeers();
      note("Bağlantı koptu. Yeniden denenecek.");
      if (!connectionLost) {
        connectionLost = true;
        toast("Sunucu bağlantısı koptu; yeniden bağlanılıyor…", "warn");
        window.dispatchEvent(new CustomEvent("bcd:ws-lost"));
      }
      scheduleReconnect();
    });
  }

  window.addEventListener("bcd:force-reconnect", () => {
    try { if (socket) socket.close(); } catch (_) { /* yok */ }
    socket = null;
    scheduleReconnect();
  });
  window.addEventListener("bcd:connection-restored", () => {
    if (connectionLost) {
      connectionLost = false;
      toast("Bağlantı yeniden kuruldu.", "success");
    }
    if (window.bcdCommunities && window.bcdCommunities.refresh) window.bcdCommunities.refresh().catch(() => {});
  });

  window.addEventListener("bcd:community-changed", (event) => {
    const detail = (event.detail && event.detail.detail) || null;
    const next = (event.detail && event.detail.id) || "bcd";
    const role = detail && detail.role ? detail.role.id : "";
    window.officeCommunityRole = next === "bcd" ? "" : (role === "owner" || role === "admin" ? "admin" : "member");
    window.officeAgentsEnabled = !detail || detail.agents_enabled !== false;
    if (window.setOfficeAgents) window.setOfficeAgents(window.officeAgentsEnabled);
    window.officeBotList = (detail && detail.bots) || [];
    if (window.setOfficeBots) window.setOfficeBots(window.officeBotList);
    communityRoom = next;
    syncOffice();
  });

  // ---- Bildirimler: toast, ses, işletim sistemi bildirimi ve okunmamış sayaçları ----
  const NOTIFY_KEY = "bcd-notify";
  const notifyPrefs = (() => {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(NOTIFY_KEY) || "{}"); } catch (error) { saved = {}; }
    return { sound: saved.sound !== false, desktop: saved.desktop !== false, popup: saved.popup !== false };
  })();
  const unread = new Map();
  const mentionChannels = new Set();
  let audioContext = null;

  function saveNotifyPrefs() {
    try { localStorage.setItem(NOTIFY_KEY, JSON.stringify(notifyPrefs)); } catch (error) { /* depolama kapalı */ }
  }

  // Harici dosya olmadan, Web Audio ile yumuşak iki notalı bildirim sesi.
  // force: @bahsetme bildirimi, "sesli bildirim kapalı" tercihini ezer.
  function chime(force) {
    if (!force && !notifyPrefs.sound) return;
    if (window.bcdSounds) { window.bcdSounds.play("message"); return; }
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      audioContext = audioContext || new Context();
      if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
      const now = audioContext.currentTime;
      [[880, 0], [1318.5, 0.11]].forEach(([frequency, offset]) => {
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.18, now + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.32);
        oscillator.connect(gain).connect(audioContext.destination);
        oscillator.start(now + offset);
        oscillator.stop(now + offset + 0.35);
      });
    } catch (error) {
      /* ses çalınamadı */
    }
  }

  function toastStack() {
    let stack = document.getElementById("notify-stack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "notify-stack";
      stack.className = "notify-stack";
      stack.setAttribute("aria-live", "polite");
      document.body.appendChild(stack);
    }
    return stack;
  }

  function showToast(info) {
    const stack = toastStack();
    const card = document.createElement("button");
    card.type = "button";
    card.className = "notify-card";
    const badge = document.createElement("span");
    badge.className = "notify-avatar";
    badge.style.background = hue(info.from);
    badge.textContent = String(info.from || "?").trim().charAt(0).toLocaleUpperCase("tr");
    const body = document.createElement("span");
    body.className = "notify-body";
    const where = document.createElement("small");
    where.textContent = info.where;
    const who = document.createElement("strong");
    who.textContent = info.from;
    const text = document.createElement("span");
    text.textContent = String(info.text || "").slice(0, 140);
    body.append(where, who, text);
    card.append(badge, body);
    const close = () => {
      card.classList.add("is-out");
      window.setTimeout(() => card.remove(), 250);
    };
    card.addEventListener("click", () => {
      close();
      if (info.open) info.open();
    });
    stack.prepend(card);
    while (stack.children.length > 4) stack.lastChild.remove();
    window.setTimeout(close, 6500);
  }

  // force: @bahsetme bildirimi, "masaüstü bildirimi kapalı" tercihini ezer
  // (tarayıcı izni yine de gerekir, aksi halde gösterilecek bir şey yok).
  function osNotify(info, force) {
    if (!force && !notifyPrefs.desktop) return;
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      const item = new Notification(info.from + " • " + info.where, { body: String(info.text || "").slice(0, 180), tag: info.key, silent: true });
      item.onclick = () => {
        if (window.bcdDesktop) window.bcdDesktop.show();
        window.focus();
        item.close();
        if (info.open) info.open();
      };
    } catch (error) {
      /* bildirim gösterilemedi */
    }
  }

  // Masaüstü istemcide her zaman üstte, odak çalmayan sağ üst bildirim penceresi (desktop-app/popup.html).
  const popupOpeners = new Map();
  let popupSeq = 0;
  function popupNotify(info) {
    const desk = window.bcdDesktop;
    if (!notifyPrefs.popup || !desk || typeof desk.showPopup !== "function") return false;
    const id = "p" + Date.now().toString(36) + (popupSeq += 1);
    popupOpeners.set(id, info.open || null);
    if (popupOpeners.size > 24) popupOpeners.delete(popupOpeners.keys().next().value);
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--bcd-accent").trim();
    try {
      desk.showPopup({
        id,
        key: info.key || id,
        from: String(info.from || "Ekip").slice(0, 60),
        where: String(info.where || "").slice(0, 80),
        text: String(info.text || "").slice(0, 160),
        avatar: typeof info.avatar === "string" && /^(https?:|data:image\/)/.test(info.avatar) ? info.avatar : "",
        color: hue(info.from),
        accent: accent || "#5865f2",
      });
      return true;
    } catch (error) {
      return false;
    }
  }
  if (window.bcdDesktop && typeof window.bcdDesktop.onPopupClick === "function") {
    window.bcdDesktop.onPopupClick((id) => {
      const open = popupOpeners.get(id);
      popupOpeners.delete(id);
      window.focus();
      if (typeof open === "function") open();
    });
  }

  function paintUnread() {
    document.querySelectorAll("[data-channel-nav]").forEach((button) => {
      const key = button.dataset.channelNav;
      const count = unread.get(key) || 0;
      let badge = button.querySelector(".nav-unread");
      if (!count) {
        if (badge) badge.remove();
        return;
      }
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "nav-unread";
        button.appendChild(badge);
      }
      badge.classList.toggle("is-mention", mentionChannels.has(key));
      badge.textContent = (mentionChannels.has(key) ? "@" : "") + (count > 9 ? "9+" : String(count));
    });
    const logo = document.querySelector(".rail-logo");
    if (logo) logo.classList.toggle("has-unread", Array.from(unread.keys()).some((key) => !key.includes(":") && unread.get(key)));
    window.dispatchEvent(new CustomEvent("bcd:unread"));
  }

  function markRead(key) {
    mentionChannels.delete(key);
    if (!unread.has(key)) return;
    unread.delete(key);
    paintUnread();
  }

  function channelVisible(key) {
    const view = document.body.dataset.view;
    return key === channel && (view === "channels" || document.body.classList.contains("chat-open"));
  }

  function communityName(id) {
    const list = window.bcdCommunities && window.bcdCommunities.list ? window.bcdCommunities.list() : [];
    const found = list.find((item) => item.id === id);
    return (found && found.name) || (id === "bcd" ? "ComWit" : "Topluluk");
  }

  async function openFromNotice(key) {
    const owner = key.includes(":") ? key.split(":")[0] : "bcd";
    if (window.bcdCommunities && window.bcdCommunities.active() !== owner) await window.bcdCommunities.select(owner);
    openChannel(key);
  }

  function noticeChannelMessage(item) {
    if (!item || item.channel === "room" || (item.id === selfId && !item.agent)) return;
    const key = item.channel;
    const mention = isMentionForMe(item);
    const visible = channelVisible(key);
    // Pencere arka plandaysa açık kanaldaki mesaj da okunmamış sayılır (odaklanınca temizlenir).
    if (!visible || document.hidden || !document.hasFocus()) {
      unread.set(key, (unread.get(key) || 0) + 1);
      if (mention) mentionChannels.add(key);
      paintUnread();
    }
    if (visible && !document.hidden && document.hasFocus()) return;
    const owner = key.includes(":") ? key.split(":")[0] : "bcd";
    const info = {
      key: "ch:" + key,
      from: item.name || "Ekip",
      where: communityName(owner) + " • #" + (key.includes(":") ? key.split(":")[1] : key),
      text: item.text || ((item.attachments || []).length ? "📎 Dosya gönderdi" : ""),
      open: () => openFromNotice(key),
    };
    window.bcdNotify.show(info, { force: mention });
  }

  window.bcdNotify = {
    // force: @bahsetme — genel bildirim tercihlerini ve Rahatsız Etmeyin durumunu ezer.
    show(info, options) {
      const force = Boolean(options && options.force);
      if (!force && profile().status === "busy") return;
      chime(force);
      // Pencere odakta değilse (arka plan, simge durumu, tam ekran oyun): masaüstü sağ üst pop-up'ı.
      const away = document.hidden || !document.hasFocus();
      if (away && window.bcdDesktop && typeof window.bcdDesktop.flashTaskbar === "function") window.bcdDesktop.flashTaskbar();
      if (away && popupNotify(info)) return;
      if (!document.hidden) showToast(info);
      if (away) osNotify(info, force);
    },
    prefs: notifyPrefs,
    setPref(name, value) {
      notifyPrefs[name] = Boolean(value);
      saveNotifyPrefs();
      if (name === "desktop" && value && "Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
    },
  };
  window.bcdPaintUnread = paintUnread;
  const popupRow = document.getElementById("notify-popup-row");
  if (popupRow) popupRow.hidden = !(window.bcdDesktop && typeof window.bcdDesktop.showPopup === "function");
  [["notify-sound", "sound"], ["notify-desktop", "desktop"], ["notify-popup", "popup"]].forEach(([id, name]) => {
    const box = document.getElementById(id);
    if (!box) return;
    box.checked = notifyPrefs[name];
    box.addEventListener("change", () => {
      window.bcdNotify.setPref(name, box.checked);
      if (name === "sound" && box.checked) chime();
    });
  });
  // Kanal görünümüne dönülünce açık kanal okunmuş sayılır.
  new MutationObserver(() => {
    if (document.body.dataset.view === "channels") markRead(channel);
  }).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
  // Odaklanınca açık kanal okunmuş sayılır (arka planda gelenler sayılmıştı).
  window.addEventListener("focus", () => {
    if (channelVisible(channel)) markRead(channel);
  });
  window.bcdUnread = {
    // Tek okunmamış sayacı: kanal mesajları + DM'ler (görev çubuğu rozeti buradan beslenir).
    total() {
      let sum = 0;
      unread.forEach((count) => { sum += count || 0; });
      return sum + (typeof window.bcdDmUnread === "function" ? window.bcdDmUnread() : 0);
    },
    get: (key) => unread.get(key) || 0,
    community: (id) => Array.from(unread.entries()).some(([key, count]) => count && key.startsWith(id + ":")),
    markAllCommunities() {
      unread.clear();
      mentionChannels.clear();
      paintUnread();
    },
    markCommunity(id) {
      Array.from(unread.keys()).forEach((key) => {
        if (id === "bcd" ? !key.includes(":") : key.startsWith(id + ":")) {
          unread.delete(key);
          mentionChannels.delete(key);
        }
      });
      paintUnread();
    },
  };
  // Masaüstü görev çubuğu: rozet (okunmamış sayısı) + ayarlar. Sayı yalnız bcdUnread.total() kaynağından gelir.
  (function taskbarBridge() {
    const desk = window.bcdDesktop;
    if (!desk || typeof desk.setUnread !== "function") return;
    const iconCache = new Map();
    function badgeIcon(label) {
      if (iconCache.has(label)) return iconCache.get(label);
      const size = 32;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#e5222d";
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "bold " + (label.length === 1 ? 22 : label.length === 2 ? 19 : 14) + "px Segoe UI, Arial, sans-serif";
      ctx.fillText(label, size / 2, size / 2 + 1);
      const data = canvas.toDataURL("image/png");
      iconCache.set(label, data);
      return data;
    }
    let sent = -1;
    function push() {
      const count = window.bcdUnread.total();
      if (count === sent) return;
      sent = count;
      desk.setUnread(count, count > 0 ? badgeIcon(count > 99 ? "99+" : String(count)) : "");
    }
    window.addEventListener("bcd:unread", push);
    push();
    // Ayarlar > Bildirimler: iki ayrı anahtar; ana süreçte kalıcı saklanır ve anında uygulanır.
    [["notify-taskbar-flash", "flash"], ["notify-taskbar-badge", "badge"]].forEach(([id, name]) => {
      const row = document.getElementById(id + "-row");
      if (row) row.hidden = false;
      const box = document.getElementById(id);
      if (box) box.addEventListener("change", () => desk.setTaskbarPref(name, box.checked));
    });
    if (typeof desk.getTaskbarPrefs === "function") {
      desk.getTaskbarPrefs().then((prefs) => {
        const flash = document.getElementById("notify-taskbar-flash");
        const badge = document.getElementById("notify-taskbar-badge");
        if (flash) flash.checked = prefs.flash !== false;
        if (badge) badge.checked = prefs.badge !== false;
      }).catch(() => {});
    }
  })();
  // İlk kullanıcı etkileşiminde masaüstü bildirim izni istenir (tarayıcılar etkileşim olmadan izin sormaz).
  window.addEventListener("pointerdown", () => {
    if (notifyPrefs.desktop && "Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
  }, { once: true });

  function scheduleReconnect() {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = window.setTimeout(connect, 2000);
  }

  window.bcdSend = send;
  window.bcdSelfId = () => selfId;
  window.bcdCurrentChannel = () => channel;
  window.bcdPeerName = (id) => ((peers.get(id) || {}).name || "");

  // Müzik Botu (static/music.js) için olay köprüsü.
  function musicBridge(payload) {
    if (payload.type === "music_state" || payload.type === "music_notice") {
      window.dispatchEvent(new CustomEvent("bcd:music", { detail: payload }));
    } else if (payload.type === "welcome") {
      window.dispatchEvent(new CustomEvent("bcd:music", { detail: { type: "music_reset" } }));
      (payload.music || []).forEach((state) => window.dispatchEvent(new CustomEvent("bcd:music", { detail: state })));
    }
  }
  window.bcdSendOffice = (payload) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(payload));
    return true;
  };

  // ---- Sağ altta koyu temalı bildirim (bağlantı kopması, izin reddi, beklenmeyen hata) ----
  let connectionLost = false;
  function toast(text, kind) {
    let box = document.getElementById("app-toasts");
    if (!box) {
      box = document.createElement("div");
      box.id = "app-toasts";
      box.className = "app-toasts";
      box.setAttribute("role", "status");
      box.setAttribute("aria-live", "polite");
      document.body.append(box);
    }
    // Aynı mesaj üst üste yığılmaz.
    if (Array.from(box.children).some((node) => node.dataset.text === text)) return;
    const item = document.createElement("div");
    item.className = "app-toast" + (kind ? " is-" + kind : "");
    item.dataset.text = text;
    item.textContent = text;
    box.append(item);
    while (box.children.length > 3) box.firstChild.remove();
    window.setTimeout(() => item.classList.add("is-out"), 4500);
    window.setTimeout(() => item.remove(), 5000);
  }
  window.bcdToast = toast;

  // Uygulama / sekme kapanırken sesli kanaldan temiz çıkılır: sunucuya "sesli kanalda değilim" gider,
  // bağlantılar ve mikrofon kapanır. Böylece kişi odada "asılı" kalmaz; tekrar açınca temiz başlar.
  window.addEventListener("pagehide", () => {
    if (!voiceOn) return;
    try {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "voice", voice: false, channel: "", muted: false, deaf: false, speaking: false, camera: false }));
      }
    } catch (error) { /* kapanıyor */ }
    resetVoiceLinks();
    if (localStream) localStream.getTracks().forEach((track) => track.stop());
  });

  // Beklenmeyen bir hata uygulamayı sessizce kilitlemesin: kullanıcı bilgilendirilir (dakikada en çok bir kez).
  let lastCrashToast = 0;
  function reportCrash(error) {
    const text = String((error && (error.message || error.reason || error)) || "");
    if (/ResizeObserver|Script error|AbortError|NotAllowedError: play\(\)/.test(text)) return;
    if (Date.now() - lastCrashToast < 60000) return;
    lastCrashToast = Date.now();
    toast("Beklenmeyen bir hata oluştu; sayfa çalışmaya devam ediyor.", "error");
  }
  window.addEventListener("error", (event) => reportCrash(event.error || event.message));
  window.addEventListener("unhandledrejection", (event) => reportCrash(event.reason));

  function onEvent(payload) {
    if (payload.type === "game") {
      if (window.bcdOnGameEvent) window.bcdOnGameEvent(payload);
      window.dispatchEvent(new CustomEvent("bcd:game"));
      return;
    }
    if (payload.type === "music_state" || payload.type === "music_notice") {
      musicBridge(payload);
      return;
    }
    if (payload.type === "welcome") {
      window.setTimeout(() => musicBridge(payload), 0);
      if (payload.games && window.bcdOnGameEvent) window.bcdOnGameEvent({ games: payload.games });
      if (connectionLost) {
        connectionLost = false;
        window.dispatchEvent(new CustomEvent("bcd:ws-ready"));
        toast(voiceOn ? "Bağlantı yeniden kuruldu; sesli kanala tekrar bağlanılıyor." : "Bağlantı yeniden kuruldu.", "ok");
      }
      selfId = payload.self && payload.self.id;
      if (payload.self && payload.self.userId) {
        accountUser = payload.self.userId;
        const current = profile();
        current.username = payload.self.userId;
        localStorage.setItem(PROFILE_KEY, JSON.stringify(current));
        window.officeIdentity = current;
      }
      peers.clear();
      (payload.peers || []).forEach((peer) => peers.set(peer.id, peer));
      publishPeers();
      paintChannels(payload.channels || {});
      paintCatalog(payload.catalog || []);
      if (shareStream) attachShare(shareStream);
      selfPose = payload.self || null;
      if (selfPose && window.placeOfficeSelf) window.placeOfficeSelf(selfPose);
      const screen = payload.office_screen_state || payload.media;
      if (screen && (screen.mode === "youtube" || screen.mode === "share" || screen.mode === "web" || screen.mode === "video" || screen.mode === "embed" || screen.mode === "webview")) applyRoomMedia(screen);
      lastVoiceState = "";
      sendVoiceState();
      office = "bcd";
      if (desiredOffice() !== "bcd") syncOffice();
      if (voiceOn) (payload.peers || []).forEach((peer) => maybeOffer(peer));
      refreshDirectory();
      refreshTeam();
      // Bağlantı (yeniden) kurulunca masaüstü / yerel oyun etkinliğini tekrar gönder.
      if (selfActivity && selfActivity.game_name) send({ type: "activity_update", ...selfActivity });
      else if (window.bcdDesktop && window.bcdDesktop.requestActivity) window.bcdDesktop.requestActivity();
      else if (window.electronAPI && window.electronAPI.requestGameActivity) window.electronAPI.requestGameActivity();
      return;
    }
    if (payload.type === "profile_update") {
      window.dispatchEvent(new CustomEvent("bcd:profile-update", { detail: { username: payload.username || "" } }));
      return;
    }
    if (payload.type === "peer" && payload.peer) {
      if (payload.peer.userId) window.dispatchEvent(new CustomEvent("bcd:profile-update", { detail: { username: payload.peer.userId, peer: payload.peer } }));
      const before = peers.get(payload.peer.id);
      const joined = voiceOn && payload.peer.voice && (payload.peer.voiceChannel || "room") === voiceChannel
        && !(before && before.voice && (before.voiceChannel || "room") === voiceChannel) && payload.peer.id !== selfId;
      const wasHere = Boolean(before && before.voice && (before.voiceChannel || "room") === voiceChannel);
      const nowHere = payload.peer.voice && (payload.peer.voiceChannel || "room") === voiceChannel;
      if (voiceOn && payload.peer.id !== selfId && !sameAccount(payload.peer)) {
        if (joined) voiceCue("join");
        else if (wasHere && !nowHere) voiceCue("leave");
      }
      if (joined && (document.hidden || !document.hasFocus()) && window.bcdNotify) {
        window.bcdNotify.show({ key: "voice:" + payload.peer.id, from: payload.peer.name || "Biri", where: "Sesli kanal • " + voiceLabel, text: "kanala katıldı", open: () => window.showView && window.showView("voice") });
      }
      if (payload.peer.id === selfId) {
        // Sunucu yankısı yerel algılamayı asla silmesin; yalnız dolu activity ile hizala.
        if (payload.peer.activity && payload.peer.activity.game_name) {
          const incoming = payload.peer.activity;
          if (!selfActivity || selfActivity.game_name !== incoming.game_name) {
            selfActivity = incoming;
          } else {
            selfActivity = Object.assign({}, selfActivity, {
              game_image: incoming.game_image || selfActivity.game_image,
              steam_appid: incoming.steam_appid || selfActivity.steam_appid,
              exe: incoming.exe || selfActivity.exe,
            });
          }
          paintSelfActivity();
        }
        // Sunucu bizi başka ofise taşıdıysa (ör. topluluktan çıkarıldık) onu izle.
        if (payload.peer.office && payload.peer.office !== office) {
          office = payload.peer.office;
        }
        publishPeers();
        return;
      }
      peers.set(payload.peer.id, Object.assign(peers.get(payload.peer.id) || {}, payload.peer));
      if (!payload.peer.voice || (payload.peer.voiceChannel || "room") !== voiceChannel) closePeer(payload.peer.id);
      if (payload.peer.userId) repaintAvatars(payload.peer.userId);
      if (voiceOn) maybeOffer(payload.peer);
      if (shareStream) attachShare(shareStream);
      publishPeers();
      return;
    }
    if (payload.type === "channel" && payload.channel) {
      rememberChannel(payload.channel);
      return;
    }
    if (payload.type === "channel_renamed" && payload.channel) {
      onChannelRenamed(payload.channel);
      return;
    }
    if (payload.type === "channel_updated" && payload.channel) {
      onChannelUpdated(payload.channel);
      return;
    }
    if (payload.type === "channel_removed" && payload.channel) {
      onChannelRemoved(payload.channel);
      return;
    }
    if (payload.type === "pc_game") {
      if (payload.id !== selfId && window.officePcGame) window.officePcGame(payload);
      return;
    }
    if (payload.type === "pose") {
      if (!payload.id || payload.id === selfId || !peers.has(payload.id)) return;
      peers.set(payload.id, Object.assign(peers.get(payload.id), payload));
      publishPeers();
      return;
    }
    if (payload.type === "peer-left") {
      clearPeerTyping(payload.id);
      const gone = peers.get(payload.id);
      if (voiceOn && gone && gone.voice && (gone.voiceChannel || "room") === voiceChannel && !sameAccount(gone)) voiceCue("leave");
      peers.delete(payload.id);
      closePeer(payload.id);
      publishPeers();
      refreshDirectory();
      refreshTeam();
      return;
    }
    if (payload.type === "typing") {
      onTyping(payload);
      return;
    }
    if (payload.type === "message_deleted") {
      forget(payload.channel, payload.mid);
      const box = document.getElementById("channel-log");
      if (box && payload.channel === channel && payload.mid) {
        const node = box.querySelector('[data-mid="' + String(payload.mid).replace(/[^a-f0-9]/g, "") + '"]');
        if (node) node.remove();
        if (window.bcdChat) window.bcdChat.regroup(box);
      }
      return;
    }
    if (payload.type === "message_updated") {
      applyMessageUpdate(payload);
      return;
    }
    if (payload.type === "voice_forced") {
      forcedMute = Boolean(payload.muted);
      forcedDeaf = Boolean(payload.deaf);
      if (forcedMute || forcedDeaf) micMuted = true;
      if (forcedDeaf) { deaf = true; applyDeafState(); }
      applyMicState();
      paintDevices();
      toast(forcedDeaf ? "Sunucu yöneticisi sizi sağırlaştırdı." : forcedMute ? "Sunucu yöneticisi sizi susturdu." : "Susturmanız kaldırıldı.", forcedMute || forcedDeaf ? "error" : "ok");
      return;
    }
    if (payload.type === "voice_kicked") {
      forcedMute = forcedDeaf = false;
      leaveVoice();
      toast(payload.reason || "Sesli kanaldan çıkarıldınız.", "error");
      return;
    }
    if (payload.type === "voice_moved" && payload.channel) {
      forcedMute = forcedDeaf = false;
      joinVoice(payload.channel, channelLabel(payload.channel)).catch(() => {});
      toast("Başka bir sesli kanala taşındınız.");
      return;
    }
    if (payload.type === "barber_update" || payload.type === "barber_slot") {
      window.dispatchEvent(new CustomEvent("bcd:barber", { detail: payload }));
      return;
    }
    if (payload.type === "bot_notice") {
      if (payload.text && window.bcdToast) window.bcdToast(payload.text);
      else if (payload.text) {
        const note = document.getElementById("room-note");
        if (note) note.textContent = payload.text;
      }
      return;
    }
    if (payload.type === "dm" || payload.type === "social" || payload.type === "dm_update" || payload.type === "dm_delete" || payload.type === "dm_typing" || payload.type === "dm_call" || payload.type === "dm_call_end") {
      window.dispatchEvent(new CustomEvent("bcd:social", { detail: payload }));
      return;
    }
    if (payload.type === "community") {
      window.dispatchEvent(new CustomEvent("bcd:community", { detail: payload }));
      return;
    }
    if (payload.type === "channel_layout") {
      window.dispatchEvent(new CustomEvent("bcd:channel-layout", { detail: payload }));
      return;
    }
    if (payload.type === "message_pins") {
      window.dispatchEvent(new CustomEvent("bcd:message-pins", { detail: payload }));
      return;
    }
    if (payload.type === "chat") {
      appendChat(payload);
      noticeChannelMessage(payload);
      if (payload.id === selfId && payload.mentions && payload.mentions.length && !payload.agent) {
        askMention(payload);
      }
      return;
    }
    if (payload.type === "screen_sync") {
      if (payload.t != null) {
        const sent = Number(payload.t);
        if (Number.isFinite(sent)) {
          lastWsRtt = Math.max(0, Date.now() - sent);
          paintLatency();
        }
      }
      if (typeof window.officeSyncScreen === "function") window.officeSyncScreen(payload.office_screen_state);
      else absorbScreen(payload.office_screen_state);
      return;
    }
    if (payload.type === "screen_media" || payload.type === "media_update" || payload.action === "screen_media" || payload.type === "media" || payload.type === "youtube" || payload.type === "media_sync") {
      if (payload.from === selfId && Date.now() - localMediaAt < 1500) return;
      absorbScreen(payload);
      return;
    }
    if (payload.type === "signal" && payload.from) {
      onSignal(payload.from, payload.data || {});
      return;
    }
    if (payload.type === "error") {
      if (payload.nonce) dropPending(payload.nonce);
      const detail = String(payload.detail || "Oda isteği reddedildi.");
      // Sunucu sesli kanala geçişi reddettiyse önceki kanala dön.
      if (voiceRevert && /sesli|kilitli|erişim|dolu/i.test(detail)) {
        const back = voiceRevert;
        voiceRevert = null;
        voiceChannel = back.channel;
        voiceLabel = back.label;
        lastVoiceState = "";
        resetVoiceLinks();
        sendVoiceState();
        peers.forEach((peer) => maybeOffer(peer));
        paintStageTitle();
        paintRoster();
        syncOffice();
      }
      note(detail);
      toast(detail, "error");
    }
  }

  function hue(name) {
    const colors = ["#5865f2", "#57f287", "#fee75c", "#eb459e", "#ed4245", "#3ba55d", "#faa61a"];
    let total = 0;
    for (const char of String(name || "E")) total += char.charCodeAt(0);
    return colors[total % colors.length];
  }

  function personKey(person) {
    const id = String((person && (person.userId || person.username)) || "").trim().toLocaleLowerCase("tr");
    if (id) return "u:" + id;
    if (person && person.id) return "p:" + person.id;
    return "n:" + String((person && person.name) || "").toLocaleLowerCase("tr");
  }

  function uniquePeople(list) {
    const seen = new Set();
    const rows = [];
    list.forEach((person) => {
      if (!person || !(person.name || person.userId || person.username)) return;
      const key = personKey(person);
      if (seen.has(key)) return;
      seen.add(key);
      rows.push(person);
    });
    return rows;
  }

  function fontFamily(id) {
    const map = {
      yuvarlak: "system-ui, Segoe UI, sans-serif",
      oyuncu: "\"Comic Neue\", \"Comic Sans MS\", cursive",
      retro: "\"Press Start 2P\", monospace",
      elyazisi: "Caveat, cursive",
      piksel: "\"Press Start 2P\", monospace",
      terminal: "\"Roboto Mono\", Consolas, monospace",
      tekno: "Orbitron, sans-serif",
      gotik: "UnifrakturCook, serif",
      kalin: "Impact, Haettenschweiler, sans-serif",
      zarif: "Pacifico, cursive",
      korsan: "\"Permanent Marker\", cursive",
      cizgiroman: "\"Comic Neue\", cursive",
    };
    return map[id] || map.yuvarlak;
  }

  function paintStyledName(node, name, style) {
    const look = style || {};
    node.textContent = name;
    node.classList.add("profile-name-styled");
    node.style.fontFamily = fontFamily(look.font);
    if (look.nameGradient) {
      node.style.backgroundImage = "linear-gradient(90deg, " + (look.nameColor || "#fff") + ", " + (look.accent || "#5865f2") + ")";
      node.style.webkitBackgroundClip = "text";
      node.style.backgroundClip = "text";
      node.style.color = "transparent";
    } else {
      node.style.backgroundImage = "none";
      node.style.color = look.nameColor || "";
    }
  }

  window.bcdPaintStyledName = paintStyledName;
  window.bcdStylePayload = stylePayload;
  window.bcdPeerStyle = (username) => {
    const key = String(username || "").toLocaleLowerCase("tr");
    if (!key) return null;
    if (accountUser && key === String(accountUser).toLocaleLowerCase("tr")) return stylePayload(profile());
    for (const peer of peers.values()) {
      if (!peer) continue;
      const id = String(peer.userId || peer.username || "").toLocaleLowerCase("tr");
      if (id === key) return peer.style || null;
    }
    return null;
  };

  function activityElapsed(startedAt) {
    const start = Number(startedAt) || Date.now();
    const ms = Math.max(0, Date.now() - (start < 1e12 ? start * 1000 : start));
    const total = Math.floor(ms / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? pad(h) + ":" + pad(m) + ":" + pad(s) : pad(m) + ":" + pad(s);
  }

  function activityLine(activity) {
    if (!activity || !activity.game_name) return null;
    const line = document.createElement("span");
    line.className = "member-activity";
    line.title = activity.game_name + " oynuyor";
    line.append(activityArtNode(activity));
    const text = document.createElement("span");
    text.className = "member-activity-text";
    const game = document.createElement("strong");
    game.className = "member-activity-game";
    game.textContent = activity.game_name;
    const verb = document.createElement("span");
    verb.className = "member-activity-verb";
    verb.textContent = " oynuyor";
    text.append(game, verb);
    line.append(text);
    return line;
  }

  window.bcdActivityArt = activityArtNode;
  window.bcdActivityElapsed = activityElapsed;
  window.bcdActivityImageSrc = activityImageSrc;

  const ICON_MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 11v1a7 7 0 0 1-14 0v-1"/><path d="M12 19v3"/></svg>';
  const ICON_MIC_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 11v1a7 7 0 0 1-14 0v-1"/><path d="M12 19v3"/><path d="M4 4l16 16"/></svg>';
  const ICON_EAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 14v3a2 2 0 0 0 2 2h1v-7H5a2 2 0 0 0-2 2z"/><path d="M21 14v3a2 2 0 0 1-2 2h-1v-7h1a2 2 0 0 1 2 2z"/><path d="M5 12a7 7 0 0 1 14 0"/></svg>';
  const ICON_EAR_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 14v3a2 2 0 0 0 2 2h1v-7H5a2 2 0 0 0-2 2z"/><path d="M21 14v3a2 2 0 0 1-2 2h-1v-7h1a2 2 0 0 1 2 2z"/><path d="M5 12a7 7 0 0 1 14 0"/><path d="M4 4l16 16"/></svg>';
  function stateIcon(off, kind, onLabel, offLabel) {
    const icon = document.createElement("span");
    icon.className = "tile-icon" + (off ? " is-muted" : "");
    const on = kind === "ear" ? ICON_EAR : ICON_MIC;
    const offSvg = kind === "ear" ? ICON_EAR_OFF : ICON_MIC_OFF;
    icon.innerHTML = off ? offSvg : on;
    icon.title = off ? offLabel : onLabel;
    icon.setAttribute("aria-label", icon.title);
    return icon;
  }

  function personRow(name, mark, offline, devices, avatarUrl, style, username, activity, extras) {
    const item = document.createElement("li");
    if (offline) item.className = "offline";
    if (username) item.dataset.profileUser = username;
    const avatar = document.createElement("span");
    avatar.className = "avatar sm";
    paintAvatarNode(avatar, { name, avatarUrl });
    const body = document.createElement("div");
    body.className = "member-body";
    const label = document.createElement("span");
    paintStyledName(label, name + (mark === "👑" ? " 👑" : ""), style);
    body.append(label);
    if (mark && mark !== "BOT" && mark !== "👑") {
      const roleTag = document.createElement("span");
      roleTag.className = "voice-role-tag";
      roleTag.textContent = mark;
      body.append(roleTag);
    }
    const act = activityLine(activity);
    if (act) body.append(act);
    item.append(avatar, body);
    if (devices) {
      // Kulaklık kapalıyken mikrofon da susturulmuş sayılır.
      const micOff = Boolean(devices.muted || devices.deaf);
      const mic = stateIcon(micOff, "mic", "Mikrofon Açık", devices.deaf && !devices.muted ? "Kulaklık kapalı: mikrofon susturuldu" : "Mikrofon Kapalı");
      mic.className = "roster-badge roster-mic" + (micOff ? " is-muted" : "");
      const ear = stateIcon(Boolean(devices.deaf), "ear", "Kulaklık Açık", "Kulaklık Sağırlaştırılmış");
      ear.className = "roster-badge roster-ear" + (devices.deaf ? " is-muted" : "");
      if (extras && extras.self) {
        mic.classList.add("is-control");
        ear.classList.add("is-control");
        mic.setAttribute("role", "button");
        ear.setAttribute("role", "button");
        mic.tabIndex = 0;
        ear.tabIndex = 0;
        mic.title = micOff ? "Mikrofonu aç" : "Mikrofonu kapat";
        ear.title = devices.deaf ? "Kulaklığı aç" : "Kulaklığı kapat";
        mic.addEventListener("click", (event) => { event.preventDefault(); event.stopPropagation(); toggleMic(event); });
        ear.addEventListener("click", (event) => { event.preventDefault(); event.stopPropagation(); toggleDeafen(event); });
        mic.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggleMic(event); }
        });
        ear.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggleDeafen(event); }
        });
      }
      item.append(mic, ear);
    }
    if (extras && extras.sharing) {
      const live = document.createElement("span");
      live.className = "voice-live-badge";
      live.textContent = "YAYINDA";
      live.title = "Ekran paylaşımı açık";
      item.append(live);
    }
    if (mark === "BOT") {
      const tag = document.createElement("span");
      tag.className = "bot-tag";
      tag.textContent = "BOT";
      item.append(tag);
    }
    return item;
  }

  function sameAccount(person) {
    const key = personKey(person);
    if (accountUser && key === "u:" + accountUser.toLocaleLowerCase("tr")) return true;
    return !!(selfId && person && person.id === selfId);
  }

  // Mikrofon ve kulaklık durumu tek yerde tutulur; yeni bağlantılara ve yeni ses
  // izlerine (cihaz değişimi, yeniden katılma, odaya yeni gelen kişi) her zaman uygulanır.
  let micMuted = false;

  function localMuted() {
    // Kulaklık kapalıysa mikrofon da susturulmuş sayılır (Discord mantığı).
    return Boolean(voiceOn && (micMuted || deaf));
  }

  // Sesli kanal moderatörü (moderate_voice) susturabilir / sağırlaştırabilir; sunucu olayıyla gelir.
  let forcedMute = false;
  let forcedDeaf = false;
  function forcedBlock() {
    if (!forcedMute && !forcedDeaf) return false;
    toast(forcedDeaf ? "Sunucu yöneticisi sizi sağırlaştırdı." : "Sunucu yöneticisi sizi susturdu.", "error");
    return true;
  }

  function applyMicState() {
    const live = !(micMuted || deaf || forcedMute || forcedDeaf);
    if (localStream) localStream.getAudioTracks().forEach((track) => { track.enabled = live; });
  }

  // ---- Katılımcı başına ses seviyesi (%0-200) ve yerel susturma ----
  // Uzak ses Web Audio ile çalınır: MediaStreamSource -> GainNode -> çıkış. %100 üzeri kazanç
  // (boost) böylece mümkün olur. <audio> öğesi sessiz durur; Chrome uzak WebRTC akışını ancak bir
  // medya öğesine bağlıyken Web Audio'ya verir. Tercihler kullanıcı kimliğine göre saklanır.
  const VOLUME_KEY = "bcd-user-volume";
  let userVolumes = {};
  try { userVolumes = JSON.parse(localStorage.getItem(VOLUME_KEY) || "{}") || {}; } catch (error) { userVolumes = {}; }
  const voiceMix = new Map();
  let mixContext = null;

  function saveUserVolumes() {
    try { localStorage.setItem(VOLUME_KEY, JSON.stringify(userVolumes)); } catch (error) { /* depolama kapalı */ }
  }

  function volumePref(key) {
    const saved = userVolumes[key] || {};
    const volume = Number.isFinite(Number(saved.volume)) ? Math.min(200, Math.max(0, Number(saved.volume))) : 100;
    return { volume, muted: Boolean(saved.muted) };
  }

  function setVolumePref(key, change) {
    if (!key) return;
    const next = Object.assign(volumePref(key), change);
    if (next.volume === 100 && !next.muted) delete userVolumes[key];
    else userVolumes[key] = { volume: next.volume, muted: next.muted };
    saveUserVolumes();
    applyDeafState();
    if (window.bcdPaintRoster) window.bcdPaintRoster();
    else paintRoster();
  }

  function peerKeyOf(id) {
    const peer = peers.get(id);
    return peer ? personKey(peer) : "";
  }

  function mixer() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return null;
    if (!mixContext) {
      mixContext = new Context();
      const sink = window.bcdMediaPrefs ? window.bcdMediaPrefs.output() : "";
      if (sink && mixContext.setSinkId) mixContext.setSinkId(sink).catch(() => {});
    }
    if (mixContext.state === "suspended") mixContext.resume().catch(() => {});
    return mixContext;
  }
  window.bcdSetVoiceOutput = (sink) => {
    if (mixContext && mixContext.setSinkId) mixContext.setSinkId(sink || "").catch(() => {});
  };

  // Varsayılan yol düz <audio> öğesidir (en güvenilir; otomatik oynatma kilidine takılmaz).
  // Web Audio kazanç düğümü yalnız %100 üzeri (boost) istenirse ve ses bağlamı çalışıyorsa kullanılır.
  function routeVoice(id, stream, audio) {
    if (voiceMix.has(id) && voiceMix.get(id).stream === stream) return voiceMix.get(id);
    unrouteVoice(id);
    const context = mixer();
    if (!context || context.state !== "running" || !stream || !stream.getAudioTracks().length) return null;
    try {
      const source = context.createMediaStreamSource(stream);
      const gain = context.createGain();
      source.connect(gain).connect(context.destination);
      const entry = { source, gain, stream };
      voiceMix.set(id, entry);
      return entry;
    } catch (error) {
      return null;
    }
  }

  function unrouteVoice(id) {
    const entry = voiceMix.get(id);
    if (!entry) return;
    try { entry.source.disconnect(); entry.gain.disconnect(); } catch (error) { /* kapanmış */ }
    voiceMix.delete(id);
  }

  function playVoice(audio) {
    if (!audio || audio.muted || !audio.paused || !audio.srcObject) return;
    audio.play().catch(() => { /* otomatik oynatma kilidi: ilk tıklamada yeniden denenir */ });
  }

  function applyDeafState() {
    document.querySelectorAll("audio[id^='voice-']").forEach((node) => {
      const id = node.id.slice("voice-".length);
      const pref = volumePref(peerKeyOf(id));
      // Ayarlar > Ses ve Video "çıkış ses düzeyi" kişi başı ses seviyesiyle çarpılır.
      const output = window.bcdMediaPrefs && window.bcdMediaPrefs.outputVolume ? window.bcdMediaPrefs.outputVolume() / 100 : 1;
      const level = pref.volume * output;
      const silent = deaf || pref.muted || level <= 0;
      const boost = !silent && level > 100 ? routeVoice(id, node.srcObject, node) : null;
      if (boost) {
        // Boost: ses Web Audio'dan gelir, öğe sessiz kalır (çift ses olmasın).
        node.muted = true;
        boost.gain.gain.setTargetAtTime(level / 100, boost.gain.context.currentTime, 0.03);
      } else {
        unrouteVoice(id);
        node.muted = silent;
        node.volume = silent ? 0 : Math.min(1, level / 100);
        playVoice(node);
      }
    });
  }

  window.bcdApplyVoiceVolume = applyDeafState;

  // Tarayıcı / Electron otomatik oynatmayı durdurduysa ilk etkileşimde bütün uzak sesler yeniden başlar.
  function resumeVoiceAudio() {
    if (mixContext && mixContext.state === "suspended") mixContext.resume().catch(() => {});
    if (audioContext && audioContext.state === "suspended") audioContext.resume().catch(() => {});
    document.querySelectorAll("audio[id^='voice-']").forEach(playVoice);
  }
  ["pointerdown", "keydown"].forEach((name) => window.addEventListener(name, resumeVoiceAudio, true));

  // ---- Sesli odaya giriş / çıkış sesleri (Web Audio, dosyasız) ----
  // Kulaklık kapalıysa veya Ayarlar > Bildirimler'de sesler kapalıysa çalmaz.
  function voiceCue(kind) {
    if (deaf || !notifyPrefs.sound) return;
    window.bcdLastVoiceCue = kind;
    if (window.bcdSounds) { window.bcdSounds.play(kind); return; }
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      audioContext = audioContext || new Context();
      if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
      const now = audioContext.currentTime;
      // Katılma: yükselen iki ton (Sol -> Re); ayrılma: alçalan iki ton (Re -> Sol).
      const notes = kind === "join" ? [[783.99, 0], [1174.66, 0.09]] : [[1174.66, 0], [659.25, 0.1]];
      notes.forEach(([frequency, offset]) => {
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        oscillator.type = "triangle";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.09, now + offset + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.22);
        oscillator.connect(gain).connect(audioContext.destination);
        oscillator.start(now + offset);
        oscillator.stop(now + offset + 0.25);
      });
      window.bcdLastVoiceCue = kind;
    } catch (error) { /* ses çalınamadı */ }
  }

  // Sol sunucu çubuğu için: bir topluluktaki aktif sesli kanallar ve içindeki kişiler (kimse yoksa boş liste).
  window.bcdVoiceChannelsOf = (communityId) => {
    const inCommunity = (key) => {
      if (!key || key.startsWith("dm:")) return false;
      if (communityId === "bcd") return key === "room" || !key.includes(":");
      return key.startsWith(communityId + ":");
    };
    const keys = new Set();
    peers.forEach((peer) => {
      if (peer && peer.voice && inCommunity(peer.voiceChannel || "room")) keys.add(peer.voiceChannel || "room");
    });
    if (voiceOn && inCommunity(voiceChannel)) keys.add(voiceChannel);
    return Array.from(keys).map((key) => ({
      key,
      label: channelLabel(key),
      people: voiceParticipants(key).map((row) => ({ name: row.name, avatar: row.avatar || "", self: Boolean(row.self) })),
    })).filter((row) => row.people.length);
  };

  function voiceParticipants(target) {
    const where = target || (voiceOn ? voiceChannel : "room");
    const rows = [];
    if (voiceOn && voiceChannel === where) {
      const current = profile();
      if (accountUser) current.username = accountUser;
      rows.push({
        key: "self",
        id: selfId,
        name: current.name || "Ben",
        title: current.title || "",
        muted: localMuted(),
        deaf: deaf,
        speaking: speaking,
        self: true,
        video: cameraStream,
        avatar: current.avatar || "",
        style: current.style || stylePayload(current),
        userId: accountUser || current.username || "",
        sharing: selfShareLive(),
      });
    }
    const seen = new Set();
    peers.forEach((peer) => {
      if (!peer || !peer.voice || !peer.name || sameAccount(peer)) return;
      if ((peer.voiceChannel || "room") !== where) return;
      const key = personKey(peer);
      if (seen.has(key)) return;
      seen.add(key);
      rows.push({
        key: key,
        id: peer.id,
        name: peer.name,
        title: peer.title || "",
        muted: Boolean(peer.muted),
        deaf: Boolean(peer.deaf),
        speaking: Boolean(peer.speaking) && !peer.muted,
        self: false,
        video: remoteCams.get(peer.id) || null,
        // Profil fotoğrafı: presence'taki, yoksa kayıtlı üye dizinindeki; o da yoksa baş harf.
        avatar: peer.avatar || avatarFor(peer.userId) || "",
        style: peer.style,
        userId: peer.userId || "",
        sharing: Boolean(peer.id && remoteShares.has(peer.id)),
      });
    });
    return rows;
  }

  const ICON_LOCAL_MUTE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="m22 9-6 6M16 9l6 6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg>';

  function localMuteIcon() {
    const icon = document.createElement("span");
    icon.className = "local-mute-icon";
    icon.title = "Sizin için susturuldu";
    icon.setAttribute("aria-label", "Sizin için susturuldu");
    icon.innerHTML = ICON_LOCAL_MUTE;
    return icon;
  }

  function volumeBadge(volume) {
    const badge = document.createElement("span");
    badge.className = "local-volume-badge";
    badge.textContent = "%" + volume;
    badge.title = "Sizin için ses seviyesi";
    return badge;
  }

  // Katılımcı ses menüsü: sağ tık veya kart üzerindeki "⋯" ile açılır.
  let volumeMenu = null;

  function closeVolumeMenu() {
    if (volumeMenu) volumeMenu.remove();
    volumeMenu = null;
  }

  // Sesli kanal moderasyonu (yalnız "moderate_voice" yetkisi olanlara, aynı kanaldaki kişi için).
  function appendVoiceModeration(menu, peerId, peer) {
    if (!voiceOn || !peer.voice || isDmVoice(voiceChannel) || voiceChannel === "room" || (peer.voiceChannel || "room") !== voiceChannel || peerId === selfId) return;
    const community = voiceChannel.includes(":") ? voiceChannel.split(":")[0] : "bcd";
    if (!window.bcdCommunities || !window.bcdCommunities.canIn || !window.bcdCommunities.canIn(community, "moderate_voice")) return;
    const box = document.createElement("div");
    box.className = "uvm-mod";
    const title = document.createElement("p");
    title.className = "uvm-hint";
    title.textContent = "Sesli kanal moderasyonu";
    box.append(title);
    const act = (label, payload, danger) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "uvm-reset" + (danger ? " is-danger" : "");
      btn.textContent = label;
      btn.addEventListener("click", () => { send(Object.assign({ type: "voice_mod", target: peerId }, payload)); closeVolumeMenu(); });
      box.append(btn);
    };
    act(peer.serverMuted ? "Susturmayı Kaldır" : "Seste Sustur", { action: peer.serverMuted ? "unmute" : "mute" });
    act(peer.serverDeaf ? "Sağırlaştırmayı Kaldır" : "Sağırlaştır", { action: peer.serverDeaf ? "undeafen" : "deafen" });
    const detail = window.bcdCommunities.detail && window.bcdCommunities.detail();
    const voices = detail && detail.id === community ? (detail.channels || []).filter((row) => row.kind === "voice" && row.key !== voiceChannel) : [];
    if (voices.length) {
      const pick = document.createElement("select");
      pick.className = "uvm-move";
      const first = document.createElement("option");
      first.value = "";
      first.textContent = "Taşı…";
      pick.append(first);
      voices.forEach((row) => {
        const option = document.createElement("option");
        option.value = row.key;
        option.textContent = row.label || row.name || row.key;
        pick.append(option);
      });
      pick.addEventListener("change", () => {
        if (!pick.value) return;
        send({ type: "voice_mod", action: "move", target: peerId, channel: pick.value });
        closeVolumeMenu();
      });
      box.append(pick);
    }
    act("Sesli Kanaldan At", { action: "disconnect" }, true);
    menu.append(box);
  }

  function openVolumeMenu(peerId, x, y, alignRight) {
    const peer = peers.get(peerId);
    if (!peer) return;
    const key = personKey(peer);
    closeVolumeMenu();
    const pref = volumePref(key);
    const menu = document.createElement("div");
    menu.className = "user-volume-menu";
    menu.setAttribute("role", "dialog");
    menu.setAttribute("aria-label", (peer.name || "Kullanıcı") + " ses ayarları");
    const head = document.createElement("div");
    head.className = "uvm-head";
    const avatar = document.createElement("span");
    avatar.className = "avatar sm";
    paintAvatarNode(avatar, { name: peer.name, avatarUrl: peer.avatar || "" });
    const name = document.createElement("strong");
    name.textContent = peer.name || "Kullanıcı";
    head.append(avatar, name);
    const label = document.createElement("label");
    label.className = "uvm-label";
    const caption = document.createElement("span");
    caption.textContent = "Kullanıcı Ses Seviyesi";
    const value = document.createElement("output");
    value.textContent = "%" + pref.volume;
    label.append(caption, value);
    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = "200";
    slider.step = "1";
    slider.value = String(pref.volume);
    slider.className = "uvm-slider";
    slider.setAttribute("aria-label", "Kullanıcı ses seviyesi");
    const paintFill = () => slider.style.setProperty("--fill", (Number(slider.value) / 2) + "%");
    paintFill();
    slider.addEventListener("input", () => {
      value.textContent = "%" + slider.value;
      paintFill();
      setVolumePref(key, { volume: Number(slider.value) });
    });
    const muteRow = document.createElement("label");
    muteRow.className = "uvm-switch";
    const muteText = document.createElement("span");
    muteText.textContent = "Kullanıcıyı Sustur";
    const mute = document.createElement("input");
    mute.type = "checkbox";
    mute.checked = pref.muted;
    const track = document.createElement("span");
    track.className = "uvm-track";
    track.setAttribute("aria-hidden", "true");
    mute.addEventListener("change", () => setVolumePref(key, { muted: mute.checked }));
    muteRow.append(muteText, mute, track);
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "uvm-reset";
    reset.textContent = "Varsayılana sıfırla";
    reset.addEventListener("click", () => {
      slider.value = "100";
      value.textContent = "%100";
      paintFill();
      mute.checked = false;
      setVolumePref(key, { volume: 100, muted: false });
    });
    const hint = document.createElement("p");
    hint.className = "uvm-hint";
    hint.textContent = "Yalnız sizin duyduğunuzu değiştirir.";
    menu.append(head, label, slider, muteRow, reset, hint);
    appendVoiceModeration(menu, peerId, peer);
    document.body.append(menu);
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1; // CSS zoom yedeği: görüntü px -> CSS px
    const left = alignRight ? x / z - width : x / z;
    menu.style.left = Math.max(8, Math.min(left, window.innerWidth / z - width - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(y / z, window.innerHeight / z - height - 8)) + "px";
    volumeMenu = menu;
    slider.focus({ preventScroll: true });
  }

  document.addEventListener("contextmenu", (event) => {
    const target = event.target.closest && event.target.closest("[data-peer]");
    if (!target || !peers.has(target.dataset.peer)) return;
    event.preventDefault();
    openVolumeMenu(target.dataset.peer, event.clientX, event.clientY, false);
  });
  document.addEventListener("pointerdown", (event) => {
    if (volumeMenu && !volumeMenu.contains(event.target)) closeVolumeMenu();
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && volumeMenu) closeVolumeMenu();
  });
  window.addEventListener("resize", closeVolumeMenu);
  window.bcdUserVolume = { get: (key) => volumePref(key), set: setVolumePref, open: openVolumeMenu };

  const camExpanded = new Set(); // büyütülmüş DM kamera çemberleri (panel yeniden çizilince korunur)
  function participantTile(person, opts) {
    const circle = Boolean(opts && opts.circle);
    const tile = document.createElement("article");
    tile.className = "voice-tile" + (person.speaking ? " is-speaking" : "") + (person.self ? " is-self" : "");
    tile.dataset.participant = person.key;
    const avatar = document.createElement("span");
    avatar.className = "tile-avatar";
    paintAvatarNode(avatar, { name: person.name, avatarUrl: person.avatar });
    const chip = document.createElement("div");
    chip.className = "tile-chip";
    const name = document.createElement("span");
    name.className = "tile-name";
    name.textContent = person.name + (person.self ? " (Sen)" : "");
    chip.append(
      name,
      stateIcon(person.muted, "mic", "Mikrofon Açık", "Mikrofon Kapalı"),
      stateIcon(person.deaf, "ear", "Kulaklık Açık", "Kulaklık Kapalı")
    );
    tile.append(avatar, chip);
    if (!person.self && person.id) {
      tile.dataset.peer = person.id;
      const pref = volumePref(person.key);
      if (pref.muted) chip.append(localMuteIcon());
      else if (pref.volume !== 100) chip.append(volumeBadge(pref.volume));
      const more = document.createElement("button");
      more.type = "button";
      more.className = "tile-more";
      more.title = "Kullanıcı ses ayarları";
      more.setAttribute("aria-label", person.name + " için ses ayarları");
      more.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
      more.addEventListener("click", (event) => {
        event.stopPropagation();
        const rect = more.getBoundingClientRect();
        openVolumeMenu(person.id, rect.right, rect.bottom + 4, true);
      });
      tile.append(more);
    }
    if (person.video && person.video.getVideoTracks().some((track) => track.readyState === "live")) {
      const video = tileVideo(person.key, person.video, person.self);
      if (circle) {
        // DM aramasında kamera, profil fotoğrafıyla aynı yuvarlak çerçevenin içinde görünür;
        // çembere tıklayınca kart boyuna büyür (CSS .cam-expanded), tekrar tıklayınca küçülür.
        avatar.classList.add("has-cam");
        avatar.append(video);
        avatar.tabIndex = 0;
        avatar.setAttribute("role", "button");
        avatar.title = "Kamerayı büyüt / küçült";
        if (camExpanded.has(person.key)) tile.classList.add("cam-expanded");
        const toggle = () => {
          tile.classList.toggle("cam-expanded");
          if (tile.classList.contains("cam-expanded")) camExpanded.add(person.key); else camExpanded.delete(person.key);
        };
        avatar.addEventListener("click", toggle);
        avatar.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(); }
        });
      } else {
        tile.classList.add("has-video");
        tile.prepend(video);
      }
      video.play().catch(() => {});
    }
    return tile;
  }

  // Ekran paylaşımı / YouTube sahnedeyken kameralar sağda (dar ekranda altta) küçük kartlar hâlinde
  // durur. Şerit gizlenebilir; kimsenin kamerası açık değilse hiç görünmez.
  const CAMS_KEY = "bcd-stage-cams-hidden";
  let camsHidden = false;
  try { camsHidden = localStorage.getItem(CAMS_KEY) === "1"; } catch (error) { camsHidden = false; }

  function liveVideo(person) {
    return Boolean(person.video && person.video.getVideoTracks().some((track) => track.readyState === "live"));
  }

  function setCamsHidden(hidden) {
    camsHidden = hidden;
    try { localStorage.setItem(CAMS_KEY, hidden ? "1" : "0"); } catch (error) { /* depolama kapalı */ }
    paintStage(voiceParticipants());
  }

  function paintCamStrip(card, cams, media) {
    let strip = document.getElementById("stage-cams");
    let badge = document.getElementById("stage-cams-badge");
    if (!strip) {
      strip = document.createElement("aside");
      strip.id = "stage-cams";
      strip.className = "stage-cams";
      strip.setAttribute("aria-label", "Kameralar");
      const head = document.createElement("div");
      head.className = "stage-cams-head";
      const title = document.createElement("span");
      title.className = "stage-cams-title";
      const hide = document.createElement("button");
      hide.type = "button";
      hide.className = "stage-cams-hide";
      hide.title = "Kameraları gizle";
      hide.setAttribute("aria-label", "Kameraları gizle");
      hide.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
      hide.addEventListener("click", () => setCamsHidden(true));
      head.append(title, hide);
      const list = document.createElement("div");
      list.className = "stage-cams-list";
      strip.append(head, list);
      card.appendChild(strip);
    }
    if (!badge) {
      badge = document.createElement("button");
      badge.id = "stage-cams-badge";
      badge.type = "button";
      badge.className = "stage-cams-badge";
      badge.title = "Kameraları göster";
      badge.addEventListener("click", () => setCamsHidden(false));
      card.appendChild(badge);
    }
    const show = media && cams.length > 0;
    card.classList.toggle("has-cams", show && !camsHidden);
    strip.hidden = !show || camsHidden;
    badge.hidden = !show || !camsHidden;
    badge.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/></svg><span>' + cams.length + "</span>";
    badge.setAttribute("aria-label", "Kameraları göster (" + cams.length + ")");
    strip.querySelector(".stage-cams-title").textContent = "Kameralar · " + cams.length;
    const list = strip.querySelector(".stage-cams-list");
    if (!show) {
      list.replaceChildren();
      return;
    }
    list.replaceChildren(...cams.map((person) => {
      const tile = participantTile(person);
      tile.classList.add("is-mini");
      return tile;
    }));
  }

  const STAGE_PREFS_KEY = "bcd-stage-layout";
  const STAGE_PREF_DEFAULTS = {
    grid: true,
    showSelfCam: true,
    showSelfShare: false,
    showAudioOnly: true,
    prioritizeSpeakers: false,
  };
  function loadStagePrefs() {
    try {
      const raw = JSON.parse(localStorage.getItem(STAGE_PREFS_KEY) || "{}");
      return Object.assign({}, STAGE_PREF_DEFAULTS, raw && typeof raw === "object" ? raw : {});
    } catch (error) {
      return Object.assign({}, STAGE_PREF_DEFAULTS);
    }
  }
  let stagePrefs = loadStagePrefs();
  function saveStagePrefs() {
    try { localStorage.setItem(STAGE_PREFS_KEY, JSON.stringify(stagePrefs)); } catch (error) { /* kapalı */ }
  }
  function selfShareLive() {
    return Boolean(shareStream && shareStream.getVideoTracks().some((track) => track.readyState === "live"));
  }
  function filterStageList(list) {
    let rows = (list || []).slice();
    if (!stagePrefs.showSelfCam) rows = rows.filter((person) => !person.self);
    if (!stagePrefs.showAudioOnly) {
      const keep = rows.filter((person) => liveVideo(person));
      if (keep.length) rows = keep;
    }
    if (stagePrefs.prioritizeSpeakers) {
      rows.sort((a, b) => Number(Boolean(b.speaking)) - Number(Boolean(a.speaking)));
    }
    return rows;
  }
  function pickSpotlightFocus(rows, media) {
    if (media && (document.getElementById("stage-share-video") || document.getElementById("stage-youtube"))) {
      return null; // odak medya / paylaşım ekranı
    }
    return rows.find((person) => person.speaking) || rows.find((person) => liveVideo(person)) || rows[0] || null;
  }

  function paintStage(list) {
    const card = document.getElementById("stage-card");
    if (!card) return;
    let grid = document.getElementById("stage-grid");
    if (!grid) {
      grid = document.createElement("div");
      grid.id = "stage-grid";
      grid.className = "stage-grid";
      card.appendChild(grid);
    }
    const sharingSelf = selfShareLive();
    card.classList.toggle("hide-self-share", sharingSelf && !stagePrefs.showSelfShare);
    const media = card.classList.contains("has-media") || (card.classList.contains("has-share") && !(sharingSelf && !stagePrefs.showSelfShare));
    const rows = filterStageList(list);
    const cams = list.filter(liveVideo);
    const spotlight = !stagePrefs.grid;
    card.classList.toggle("is-spotlight", spotlight && rows.length > 0);
    // Medya açıkken kamera görüntüleri şeritte; ızgaradaki kartlar (gizli) görüntüsüz çizilir.
    const tileOf = (person) => participantTile(media ? Object.assign({}, person, { video: null }) : person);
    if (spotlight && rows.length) {
      const focus = pickSpotlightFocus(rows, media);
      grid.replaceChildren();
      if (focus) {
        const focusTile = tileOf(focus);
        focusTile.classList.add("is-focus");
        grid.append(focusTile);
      }
      const strip = document.createElement("div");
      strip.className = "stage-spot-strip";
      rows.filter((person) => !focus || person.key !== focus.key).forEach((person) => strip.append(tileOf(person)));
      if (strip.childNodes.length) grid.append(strip);
      grid.dataset.count = "1";
    } else {
      grid.replaceChildren(...rows.map(tileOf));
      grid.dataset.count = String(Math.min(rows.length, 10));
    }
    card.classList.toggle("has-grid", rows.length > 0 || (sharingSelf && stagePrefs.showSelfShare));
    paintCamStrip(card, cams, media);
  }
  window.bcdRepaintStage = () => paintStage(voiceParticipants());
  window.bcdStagePrefs = () => Object.assign({}, stagePrefs);

  // Her sesli kanalın altında yalnız o kanaldakiler: avatar, ad, mikrofon / kulaklık durumu.
  // Varsayılan sunucunun ve tüm toplulukların sesli kanalları aynı satırı kullanır.
  function fillVoiceList(list, heard, where) {
    if (!list) return;
    // Yalnız yeni katılan kişinin satırı giriş animasyonu alır (liste sık yeniden çizilir).
    const before = new Set(String(list.dataset.keys || "").split("|").filter(Boolean));
    list.dataset.keys = heard.map((person) => person.key).join("|");
    list.replaceChildren();
    heard.forEach((person) => {
      const roleMark = person.title && /kurucu|yönet|mod/i.test(String(person.title))
        ? String(person.title).slice(0, 18)
        : "";
      const row = personRow(
        person.name, roleMark, false, { muted: person.muted, deaf: person.deaf },
        person.avatar, person.style, person.userId || person.username, person.activity,
        { sharing: Boolean(person.sharing), self: Boolean(person.self) }
      );
      row.classList.toggle("is-speaking", person.speaking);
      if (list.dataset.seen && !before.has(person.key)) row.classList.add("is-enter");
      row.dataset.participant = person.key;
      if (person.userId) row.dataset.username = person.userId;
      if (!person.self && person.id) {
        row.dataset.peer = person.id;
        const pref = volumePref(person.key);
        if (pref.muted) row.append(localMuteIcon());
      }
      list.appendChild(row);
    });
    list.dataset.seen = "1";
    // Müzik çalan kanalda Müzik Botu da katılımcı olarak görünür.
    if (window.bcdMusic && window.bcdMusic.activeIn(where)) {
      const bot = personRow("Müzik Botu", "BOT", false, null, "");
      bot.classList.add("is-music-bot");
      const face = bot.querySelector(".avatar");
      if (face) {
        face.classList.add("music-bot-avatar");
        face.textContent = "♪";
      }
      bot.classList.toggle("is-speaking", window.bcdMusic.playingIn(where));
      list.appendChild(bot);
    }
  }

  function fillVoiceRosters() {
    document.querySelectorAll("[data-voice-roster]").forEach((list) => {
      const name = list.dataset.voiceRoster;
      const rows = voiceParticipants(name);
      fillVoiceList(list, rows, name);
      const badge = document.querySelector('[data-voice-count="' + CSS.escape(name) + '"]');
      if (badge) badge.textContent = rows.length ? String(rows.length) : "";
      const button = document.querySelector('[data-voice-nav="' + CSS.escape(name) + '"]')
        || (name === "room" ? document.getElementById("nav-office") : null);
      if (button) applyVoiceCapacity(button, channelMetaOf(name), rows.length);
    });
    const roomBtn = document.getElementById("nav-office");
    if (roomBtn) applyVoiceCapacity(roomBtn, channelMetaOf("room"), voiceParticipants("room").length);
  }
  window.bcdFillVoiceRosters = fillVoiceRosters;

  function paintRoster() {
    const voice = document.getElementById("voice-roster");
    const members = document.getElementById("member-list");
    const current = profile();
    if (accountUser) current.username = accountUser;
    if (accountUser) current.userId = accountUser;
    if (selfActivity) current.activity = selfActivity;
    const people = [];
    if (selfId || current.name) {
      people.push(Object.assign({}, current, { style: current.style || stylePayload(current) }));
    }
    peers.forEach((peer) => {
      if (peer && peer.name && !sameAccount(peer)) people.push(peer);
    });
    const online = uniquePeople(people);
    const heard = voiceParticipants("room");
    fillVoiceList(voice, heard, "room");
    const count = document.getElementById("room-count");
    if (count) count.textContent = String(heard.length);
    fillVoiceRosters();
    document.querySelectorAll("[data-voice-nav]").forEach((button) => {
      button.classList.toggle("is-live", voiceOn && button.dataset.voiceNav === voiceChannel);
    });
    const navRoom = document.getElementById("nav-office");
    if (navRoom) navRoom.classList.toggle("is-live", voiceOn && voiceChannel === "room");
    // Topluluk sesli kanalları (communities.js) da ses dalgasıyla işaretlenir.
    document.querySelectorAll("#community-channels [data-channel-nav]").forEach((button) => {
      button.classList.toggle("is-live", voiceOn && button.dataset.channelNav === voiceChannel);
    });
    paintVoiceStrip();
    paintStage(voiceParticipants());
    if (members && !window.bcdCommunities) {
      members.replaceChildren();
      online.forEach((person) => {
        const title = String(person.title || "").toLocaleLowerCase("tr");
        const activity = person.activity
          || (person.userId && window.bcdActivities && window.bcdActivities[String(person.userId).toLocaleLowerCase("tr")])
          || null;
        members.appendChild(personRow(
          person.name, title.includes("kurucu") ? "👑" : "", false, null,
          person.avatar, person.style, person.userId || person.username, activity
        ));
      });
      ROOM_AGENTS.forEach((agent) => members.appendChild(personRow(agent, "BOT")));
    }
    const offline = document.getElementById("member-offline");
    if (offline && !window.bcdCommunities) {
      const onlineKeys = new Set(online.map((person) => personKey(person)));
      offline.replaceChildren();
      directory.forEach((person) => {
        if (!person || !person.name || onlineKeys.has(personKey(person))) return;
        offline.appendChild(personRow(person.name, "", true, null, person.avatar, person.style, person.username));
      });
    }
    paintDmCallPanel();
  }

  window.bcdPaintRoster = () => {
    paintRoster();
    if (window.bcdCommunities && window.bcdCommunities.repaint) window.bcdCommunities.repaint();
  };

  function refreshDirectory() {
    fetch("/api/auth/directory", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : { people: [] }))
      .then((body) => {
        directory = body.people || [];
        paintRoster();
      })
      .catch(() => {});
  }

  function teamNote(text) {
    const note = document.getElementById("team-note");
    if (note) note.textContent = text || "";
  }

  function roleLabel(role) {
    return role === "founder" ? "Kurucu (Admin)" : "Çalışan";
  }

  function registeredOn(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short" });
  }

  function paintFounder(me) {
    const tab = document.getElementById("settings-tab-team");
    const agentsTab = document.getElementById("settings-tab-agents");
    const adminLabel = document.getElementById("settings-section-admin");
    const logout = document.getElementById("logout-button");
    if (logout) logout.classList.toggle("hidden", !(me && me.authenticated));
    const founder = !!(me && me.role === "founder");
    meRole = founder ? "founder" : (me && me.role) || "";
    window.officeRole = meRole;
    if (tab) tab.classList.toggle("hidden", !founder);
    if (agentsTab) agentsTab.classList.toggle("hidden", !founder);
    if (adminLabel) adminLabel.classList.toggle("hidden", !founder);
    if (!founder) {
      const box = document.getElementById("founder-tools");
      if (box) box.classList.add("hidden");
      return;
    }
    fetch("/api/auth/team", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (!body) return;
        const input = document.getElementById("invite-code");
        if (input && document.activeElement !== input) input.value = body.invite_code || "";
        renderTeam(body.users || []);
      })
      .catch(() => {});
  }

  function renderTeam(users) {
    const list = document.getElementById("team-admin");
    if (!list) return;
    const table = document.createElement("table");
    const head = document.createElement("thead");
    const titles = document.createElement("tr");
    ["Ad Soyad", "Kullanıcı Adı", "Unvan/Departman", "Rol", "Kayıt Tarihi", "Durum", "Özel Bölümler", ""].forEach((text) => {
      const cell = document.createElement("th");
      cell.textContent = text;
      titles.appendChild(cell);
    });
    head.appendChild(titles);
    const body = document.createElement("tbody");
    if (!users.length) {
      const empty = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 8;
      cell.textContent = "Kayıtlı çalışan yok.";
      empty.appendChild(cell);
      body.appendChild(empty);
    }
    users.forEach((user) => {
      const row = document.createElement("tr");
      const nameCell = document.createElement("td");
      nameCell.className = "team-name-cell";
      const avatar = document.createElement("span");
      avatar.className = "avatar sm";
      paintAvatarNode(avatar, { name: user.name, avatarUrl: user.avatar });
      nameCell.append(avatar, document.createTextNode(user.name || "—"));
      row.appendChild(nameCell);
      [user.username, user.title, roleLabel(user.role), registeredOn(user.created_at), user.online ? "Çevrimiçi" : "Çevrimdışı"].forEach((text) => {
        const cell = document.createElement("td");
        cell.textContent = text || "—";
        row.appendChild(cell);
      });
      // AI Departmanları, Canlı Finans Defteri, Kayıtlı Projeler: kurucu her zaman; diğerlerine kurucu izin verir.
      const privateCell = document.createElement("td");
      if (user.locked) {
        privateCell.textContent = "Her zaman";
      } else {
        const grant = document.createElement("button");
        grant.type = "button";
        grant.textContent = user.private_access ? "Erişimi kaldır" : "Erişim ver";
        grant.className = user.private_access ? "" : "team-ok";
        grant.title = "AI Departmanları, Canlı Finans Defteri ve Kayıtlı Projeler";
        grant.addEventListener("click", () => setPrivateAccess(user.username, !user.private_access));
        privateCell.appendChild(grant);
      }
      row.appendChild(privateCell);
      const actions = document.createElement("td");
      if (!user.locked) {
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.textContent = user.disabled ? "Aktif yap" : "Pasif yap";
        toggle.className = user.disabled ? "team-ok" : "";
        toggle.addEventListener("click", () => setAccess(user.username, !user.disabled));
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Sil";
        remove.style.marginLeft = "0.35rem";
        remove.addEventListener("click", () => removeUser(user));
        actions.append(toggle, remove);
      }
      row.appendChild(actions);
      body.appendChild(row);
    });
    table.append(head, body);
    list.replaceChildren(table);
  }

  function refreshTeam() {
    if (meRole === "founder") paintFounder({ authenticated: true, role: "founder" });
  }

  function setPrivateAccess(username, allowed) {
    fetch("/api/auth/users/" + encodeURIComponent(username) + "/private-access", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ allowed })
    })
      .then((response) => {
        if (!response.ok) {
          teamNote("Erişim güncellenemedi.");
          return;
        }
        teamNote(allowed ? "Özel bölümlere erişim verildi." : "Özel bölümlere erişim kaldırıldı.");
        refreshTeam();
      })
      .catch(() => teamNote("Erişim güncellenemedi."));
  }

  function setAccess(username, disabled) {
    const action = disabled ? "disable" : "enable";
    fetch("/api/auth/users/" + encodeURIComponent(username) + "/" + action, {
      method: "POST",
      credentials: "same-origin"
    })
      .then((response) => {
        if (!response.ok) {
          teamNote("Hesap güncellenemedi.");
          return;
        }
        teamNote(disabled ? "Erişim durduruldu." : "Hesap yeniden açıldı.");
        refreshTeam();
        refreshDirectory();
      })
      .catch(() => teamNote("Hesap güncellenemedi."));
  }

  async function removeUser(user) {
    const label = user.name || user.username;
    const ok = await window.bcdConfirm({
      title: "Hesabı Sil",
      message: label + " hesabı kalıcı olarak silinsin mi? Bu işlem geri alınamaz.",
      confirmText: "Sil",
      cancelText: "İptal",
      danger: true,
      preview: "@" + (user.username || label),
    });
    if (!ok) return;
    fetch("/api/auth/users/" + encodeURIComponent(user.username), {
      method: "DELETE",
      credentials: "same-origin"
    })
      .then((response) => {
        if (!response.ok) {
          teamNote("Hesap silinemedi.");
          if (window.bcdToast) window.bcdToast({ type: "error", message: "Hesap silinemedi." });
          return;
        }
        teamNote("Hesap silindi.");
        if (window.bcdToast) window.bcdToast({ type: "success", message: "Hesap silindi." });
        refreshTeam();
        refreshDirectory();
      })
      .catch(() => {
        teamNote("Hesap silinemedi.");
        if (window.bcdToast) window.bcdToast({ type: "error", message: "Hesap silinemedi." });
      });
  }

  // Sesli kanalın ait olduğu topluluk; doğrudan mesaj araması ("dm:<a>|<b>") hiçbir topluluğa ait değildir.
  function voiceOwner(key) {
    const text = String(key || "");
    if (text.startsWith("dm:")) return "";
    return text.includes(":") ? text.split(":")[0] : "bcd";
  }
  window.bcdVoiceOwner = voiceOwner;

  function isDmVoice(key) {
    return String(key || "").startsWith("dm:");
  }

  function dmCallPeer(key) {
    const text = String(key || voiceChannel || "");
    if (!text.startsWith("dm:")) return "";
    const parts = text.slice(3).split("|").map((part) => part.trim()).filter(Boolean);
    const me = String(accountUser || "").toLocaleLowerCase("tr");
    return parts.find((part) => part.toLocaleLowerCase("tr") !== me) || parts[0] || "";
  }
  window.bcdDmCallPeer = () => (voiceOn && isDmVoice(voiceChannel) ? dmCallPeer(voiceChannel) : "");

  function dmCallVisible() {
    if (!voiceOn || !isDmVoice(voiceChannel)) return false;
    if (document.body.dataset.view !== "dm") return false;
    const peer = dmCallPeer(voiceChannel).toLocaleLowerCase("tr");
    const active = window.bcdSocial && window.bcdSocial.active ? String(window.bcdSocial.active() || "").toLocaleLowerCase("tr") : "";
    return Boolean(peer && active && peer === active);
  }

  let dmCallMode = "normal"; // normal | compact | expanded | fullscreen

  function setDmCallMode(mode) {
    dmCallMode = mode === "compact" || mode === "expanded" || mode === "fullscreen" ? mode : "normal";
    const panel = document.getElementById("dm-call-panel");
    if (!panel) return;
    panel.classList.toggle("is-compact", dmCallMode === "compact");
    panel.classList.toggle("is-expanded", dmCallMode === "expanded");
    panel.classList.toggle("is-fullscreen", dmCallMode === "fullscreen");
    const compact = document.getElementById("dm-call-compact");
    const expand = document.getElementById("dm-call-expand");
    if (compact) {
      compact.setAttribute("aria-pressed", dmCallMode === "compact" ? "true" : "false");
      compact.title = dmCallMode === "compact" ? "Paneli aç" : "Paneli daralt";
    }
    if (expand) {
      expand.setAttribute("aria-pressed", dmCallMode === "fullscreen" || dmCallMode === "expanded" ? "true" : "false");
      expand.title = dmCallMode === "fullscreen" ? "Tam ekrandan çık" : "Tam ekran";
    }
  }

  function dmShareStream() {
    if (shareStream && shareStream.getVideoTracks().some((track) => track.readyState === "live")) return { stream: shareStream, self: true, name: "Ekranınız" };
    for (const [id, stream] of remoteShares.entries()) {
      if (stream && stream.getVideoTracks().some((track) => track.readyState === "live")) {
        const peer = peers.get(id);
        return { stream, self: false, name: (peer && peer.name ? peer.name + " — Ekran" : "Ekran paylaşımı"), id };
      }
    }
    return null;
  }

  function shareTile(info) {
    const tile = document.createElement("article");
    tile.className = "voice-tile dm-share-tile has-video" + (info.self ? " is-self" : "");
    tile.dataset.share = info.self ? "self" : String(info.id || "remote");
    const video = tileVideo("dm-share-" + tile.dataset.share, info.stream, false);
    video.style.transform = "none";
    const chip = document.createElement("div");
    chip.className = "tile-chip";
    const name = document.createElement("span");
    name.className = "tile-name";
    name.textContent = info.name || "Ekran paylaşımı";
    chip.append(name);
    // Tıklayınca odak / tam ekran; üzerine gelince büyüt ikonu görünür. ESC ya da tekrar tık geri döner.
    const zoom = document.createElement("button");
    zoom.type = "button";
    zoom.className = "dm-share-zoom";
    zoom.title = "Büyüt / Tam Ekran";
    zoom.setAttribute("aria-label", "Ekran paylaşımını büyüt veya küçült");
    zoom.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/></svg>';
    tile.classList.add("is-zoomable");
    tile.addEventListener("click", (event) => {
      if (event.target.closest(".dm-share-bar")) return;
      toggleDmFocus();
    });
    tile.append(video, chip, zoom);
    video.play().catch(() => {});
    return tile;
  }

  function paintDmCallPanel() {
    const panel = document.getElementById("dm-call-panel");
    const main = document.querySelector("#view-dm .dm-main");
    if (!panel) return;
    const show = dmCallVisible();
    panel.hidden = !show;
    if (main) {
      main.classList.toggle("has-dm-call", show);
      const home = document.getElementById("dm-empty");
      const onHome = Boolean(home && !home.hidden && home.classList.contains("dm-home"));
      main.classList.toggle("is-dm-home", onHome);
      main.classList.toggle("is-dm-chat", !onHome && document.body.dataset.view === "dm");
    }
    if (!show) {
      const grid = document.getElementById("dm-call-grid");
      if (grid) grid.replaceChildren();
      const media = document.getElementById("dm-call-media");
      if (media) { media.hidden = true; media.replaceChildren(); }
      return;
    }
    setDmCallMode(dmCallMode);
    const list = voiceParticipants(voiceChannel).slice(0, 2);
    const share = dmShareStream();
    const grid = document.getElementById("dm-call-grid");
    if (grid) {
      const tiles = list.map((person) => participantTile(person, { circle: true }));
      grid.replaceChildren(...tiles);
      grid.dataset.count = String(Math.min(Math.max(tiles.length, 1), 2));
    }
    // Ekran paylaşımı üstteki medya sahnesinde; kontrolleri (durdur / değiştir) sahnenin altında.
    panel.classList.toggle("has-share", Boolean(share));
    const media = document.getElementById("dm-call-media");
    if (media) {
      if (share) {
        const stage = shareTile(share);
        const bar = document.createElement("div");
        bar.className = "dm-share-bar";
        if (share.self) {
          const stop = document.createElement("button");
          stop.type = "button"; stop.className = "dm-share-btn is-stop"; stop.id = "dm-share-stop";
          stop.textContent = "Paylaşımı Durdur";
          stop.addEventListener("click", () => stopShareTracks("Ekran paylaşımı durduruldu."));
          const swap = document.createElement("button");
          swap.type = "button"; swap.className = "dm-share-btn"; swap.id = "dm-share-switch";
          swap.textContent = "Ekran / Pencere Değiştir";
          swap.addEventListener("click", () => { switchDmScreenShare(); });
          bar.append(stop, swap);
        }
        stage.append(bar);
        media.hidden = false;
        media.replaceChildren(stage);
      } else {
        media.hidden = true;
        media.replaceChildren();
      }
    }
    const title = document.getElementById("dm-call-title");
    const sub = document.getElementById("dm-call-sub");
    const videoCall = /görüntülü/i.test(voiceLabel);
    if (title) title.textContent = videoCall ? "Görüntülü Arama" : "Sesli Arama";
    if (sub) {
      const bits = [];
      bits.push(list.length > 1 ? (list.length + " katılımcı · bağlı") : "Aranıyor…");
      if (share) bits.push("ekran paylaşımı");
      sub.textContent = bits.join(" · ");
    }
    paintDmCallControls();
  }
  window.bcdPaintDmCall = paintDmCallPanel;

  function paintDmCallControls() {
    const mic = document.getElementById("dm-call-mic");
    const cam = document.getElementById("dm-call-camera");
    const share = document.getElementById("dm-call-share");
    if (mic) {
      const muted = Boolean(localMuted());
      mic.classList.toggle("is-muted", muted);
      mic.classList.toggle("is-on", !muted);
      mic.setAttribute("aria-label", muted ? "Mikrofonu aç" : "Mikrofonu kapat");
      mic.innerHTML = muted ? ICON_MIC_OFF : ICON_MIC;
    }
    const camOn = Boolean(cameraStream && cameraStream.getVideoTracks().some((track) => track.readyState === "live"));
    if (cam) {
      cam.classList.toggle("is-on", camOn);
      cam.setAttribute("aria-label", camOn ? "Kamerayı kapat" : "Kamerayı aç");
    }
    const sharing = Boolean(shareStream && shareStream.getVideoTracks().some((track) => track.readyState === "live"));
    if (share) {
      share.classList.toggle("is-on", sharing);
      share.setAttribute("aria-label", sharing ? "Ekran paylaşımını durdur" : "Ekran paylaş");
      share.setAttribute("aria-pressed", sharing ? "true" : "false");
    }
    // Paylaşım sürerken ana kontrol çubuğunda "Ekran Değiştir" görünür; "Durdur" sahnenin altındaki kırmızı butonda.
    const swap = document.getElementById("dm-call-share-switch");
    if (swap) swap.hidden = !sharing;
  }

  // DM aramasında sesli sahneye atlama; kanal aramasında klasik voice view.
  function showVoiceSurface() {
    if (isDmVoice(voiceChannel)) {
      paintDmCallPanel();
      return;
    }
    if (window.showView) window.showView("voice");
  }

  function paintVoiceStrip() {
    const strip = document.getElementById("voice-strip");
    if (strip) strip.classList.toggle("hidden", !voiceOn);
    const where = document.getElementById("voice-strip-label");
    if (where) {
      // Kanalın ait olduğu topluluk (o an açık olan topluluk değil).
      const owner = voiceOwner(voiceChannel);
      if (owner) {
        const list = window.bcdCommunities && window.bcdCommunities.list ? window.bcdCommunities.list() : [];
        const community = list.find((item) => item.id === owner);
        where.textContent = voiceLabel + " / " + ((community && community.name) || "ComWit");
      } else if (isDmVoice(voiceChannel)) {
        const peer = dmCallPeer(voiceChannel);
        const kind = /görüntülü/i.test(voiceLabel) ? "Görüntülü Arama" : "Sesli Arama";
        const name = (voiceLabel.split("·")[1] || "").trim() || peer || "DM";
        where.textContent = "@" + name + " — " + kind;
      } else {
        where.textContent = voiceLabel + " / Doğrudan Mesaj";
      }
    }
    if (voiceOn) {
      paintLatency();
      sampleRtcRtt().then(() => paintLatency());
    } else {
      lastRtcRtt = null;
      const signal = document.getElementById("voice-signal");
      if (signal) signal.classList.remove("is-live");
    }
    paintDmCallPanel();
  }

  function visiblePeers() {
    const rows = [];
    peers.forEach((peer) => {
      // "Görünmez" kişiler çevrimiçi listelerinde görünmez (sesli kanaldaysa kanal listesinde görünür).
      if (peer && peer.name && !sameAccount(peer) && peer.status !== "invisible") rows.push(peer);
    });
    return uniquePeople(rows);
  }

  // Hareket (pose) olayları saniyede onlarca kez gelir. 3D sahne her seferinde güncellenir;
  // kişi listeleri kare başına en fazla bir kez çizilir, "çevrimiçi" olayı yalnız liste değişince gider.
  let rosterFrame = 0;
  let onlineKey = "";
  window.bcdRepublishPeers = () => publishPeers();
  function publishPeers() {
    const visible = visiblePeers();
    if (window.syncOfficePeers) {
      const myRoom = window.officeCurrentRoom || "main";
      window.syncOfficePeers(visible.filter((peer) => {
        if ((peer.office || "bcd") !== office) return false;
        const peerRoom = peer.roomId || peer.room_id || peer.scene || "main";
        const norm = (value) => (value === "default" ? "main" : value);
        return norm(peerRoom) === norm(myRoom);
      }));
    }
    if (!rosterFrame) {
      rosterFrame = window.requestAnimationFrame(() => {
        rosterFrame = 0;
        paintRoster();
      });
    }
    const online = [accountUser].concat(visible.map((peer) => peer.userId || "")).filter(Boolean);
    const activities = {};
    const pushAct = (person) => {
      const user = String(person.userId || person.username || "").toLocaleLowerCase("tr");
      if (user && person.activity && person.activity.game_name) activities[user] = person.activity;
    };
    if (selfId || accountUser) {
      const me = profile();
      if (accountUser) me.userId = accountUser;
      if (selfActivity && selfActivity.game_name) me.activity = selfActivity;
      pushAct(me);
    }
    visible.forEach(pushAct);
    const actKey = Object.keys(activities).sort().map((k) => k + ":" + (activities[k].game_name || "") + ":" + (activities[k].started_at || "")).join("|");
    const key = online.slice().sort().join("|") + "#" + actKey;
    if (key === onlineKey) return;
    onlineKey = key;
    window.bcdOnline = online;
    window.bcdActivities = activities;
    window.dispatchEvent(new CustomEvent("bcd:presence", { detail: { online, activities } }));
  }

  // ---- Kanal geçmişi önbelleği ----
  // Kanal değiştirirken sunucu beklenmez: mesajlar burada tutulur ve anında çizilir.
  const history = new Map();
  const HISTORY_MAX = 100;
  const PAGE = 50;
  const exhausted = new Set();
  const shownFrom = new Map();

  function absorbHistory(channels) {
    Object.entries(channels || {}).forEach(([name, rows]) => {
      const incoming = Array.isArray(rows) ? rows : [];
      const pending = (history.get(name) || []).filter((row) => row.pending);
      history.set(name, incoming.concat(pending).slice(-HISTORY_MAX));
      if (incoming.length < PAGE) exhausted.add(name);
    });
  }

  function remember(item) {
    const name = item.channel;
    if (!name) return;
    const rows = history.get(name) || [];
    if (item.nonce) {
      const index = rows.findIndex((row) => row.pending && row.nonce === item.nonce);
      if (index >= 0) {
        rows[index] = item;
        history.set(name, rows);
        return;
      }
    }
    if (item.mid && rows.some((row) => row.mid === item.mid)) return;
    rows.push(item);
    history.set(name, rows.slice(-HISTORY_MAX));
  }

  function forget(name, mid) {
    const rows = history.get(name);
    if (rows) history.set(name, rows.filter((row) => row.mid !== mid));
  }

  function renderChannel(name, keepScroll) {
    const box = document.getElementById("channel-log");
    if (!box) return;
    const rows = history.get(name) || [];
    const start = Math.max(0, shownFrom.has(name) ? shownFrom.get(name) : rows.length - PAGE);
    shownFrom.set(name, start);
    const scroller = FEEDS.channel.scroller();
    const fromBottom = scroller ? scroller.scrollHeight - scroller.scrollTop : 0;
    box.replaceChildren();
    delete box.dataset.day;
    rows.slice(start).forEach((row) => appendChannelLine(row));
    if (keepScroll && scroller) scroller.scrollTop = scroller.scrollHeight - fromBottom;
    else scrollFeed("channel", false);
  }

  function renderRoom() {
    const box = document.getElementById("room-log");
    if (!box) return;
    box.replaceChildren();
    (history.get("room") || []).slice(-PAGE).forEach((row) => appendRoomLine(row, true));
    scrollFeed("room", false);
  }

  // Yukarı kaydırınca eski mesajlar: önce önbellekten, bitince sunucudan 50'şer.
  let loadingOlder = false;
  async function loadOlder() {
    const name = channel;
    const start = shownFrom.get(name) || 0;
    if (start > 0) {
      shownFrom.set(name, Math.max(0, start - PAGE));
      renderChannel(name, true);
      return;
    }
    if (loadingOlder || exhausted.has(name)) return;
    const rows = history.get(name) || [];
    const oldest = rows.find((row) => row.mid);
    if (!oldest) return;
    loadingOlder = true;
    try {
      const response = await fetch("/api/channels/" + encodeURIComponent(name) + "/messages?before=" + encodeURIComponent(oldest.mid), { credentials: "same-origin" });
      const body = response.ok ? await response.json() : null;
      const older = (body && body.messages) || [];
      if (older.length < PAGE) exhausted.add(name);
      if (older.length && channel === name) {
        const known = new Set(rows.map((row) => row.mid));
        history.set(name, older.filter((row) => !known.has(row.mid)).concat(rows));
        shownFrom.set(name, 0);
        renderChannel(name, true);
      }
    } catch (error) {
      /* bir sonraki kaydırmada yeniden denenir */
    } finally {
      loadingOlder = false;
    }
  }

  // Açık kanalın güncel hâli arka planda sessizce alınır (önbellek eskiyse).
  const syncedAt = new Map();
  function syncChannel(name, force) {
    if (!force && Date.now() - (syncedAt.get(name) || 0) < 30000) return;
    syncedAt.set(name, Date.now());
    fetch("/api/channels/" + encodeURIComponent(name) + "/messages", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (!body || !Array.isArray(body.messages)) return;
        const before = JSON.stringify((history.get(name) || []).filter((row) => !row.pending).slice(-PAGE).map((row) => row.mid));
        const rows = history.get(name) || [];
        const latest = body.messages;
        const known = new Set(latest.map((row) => row.mid));
        const older = rows.filter((row) => !row.pending && !known.has(row.mid) && latest.length && row.mid && row.at <= latest[0].at);
        history.set(name, older.concat(latest, rows.filter((row) => row.pending)).slice(-HISTORY_MAX));
        const after = JSON.stringify((history.get(name) || []).filter((row) => !row.pending).slice(-PAGE).map((row) => row.mid));
        if (before !== after && channel === name) {
          shownFrom.delete(name);
          renderChannel(name);
        }
      })
      .catch(() => {});
  }

  function paintChannels(channels) {
    absorbHistory(channels);
    shownFrom.delete(channel);
    renderChannel(channel);
    renderRoom();
  }

  const catalog = [];

  function paintCatalog(items) {
    catalog.length = 0;
    (items || []).forEach((item) => catalog.push(item));
    const host = document.getElementById("pane-team");
    if (!host) return;
    host.querySelectorAll("[data-extra-channel]").forEach((node) => node.remove());
    const textAnchor = document.getElementById("nav-projeler");
    // Ek sesli kanallar "Genel"in katılımcı listesinden sonra gelir; her birinin kendi listesi vardır.
    const voiceAnchor = document.getElementById("voice-roster") || document.getElementById("nav-office");
    let textCursor = textAnchor;
    let voiceCursor = voiceAnchor;
    paintDefaultNav();
    catalog.forEach((item) => {
      if (!item || item.name === "genel" || item.name === "projeler" || item.name === "room") return;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "nav-btn";
      button.dataset.extraChannel = item.name;
      button.dataset.channelKind = item.kind === "voice" ? "voice" : "text";
      const name = document.createElement("span");
      name.className = "ch-name";
      name.textContent = item.label || item.name;
      button.append(name);
      if (item.kind === "voice") {
        button.dataset.voiceNav = item.name;
        if (item.is_temp_generator) {
          const shown = String(item.label || item.name);
          name.textContent = shown.includes("➕") ? shown : ("➕ " + shown);
        }
        ensureChannelIcon(button, "voice", item);
        applyChannelLockMark(button, item);
        button.addEventListener("click", () => { if (window.joinVoice) window.joinVoice(item.name, item.label || item.name); });
        if (voiceCursor) {
          voiceCursor.insertAdjacentElement("afterend", button);
          voiceCursor = button;
        }
        if (!item.is_temp_generator) {
          const roster = document.createElement("ul");
          roster.className = "voice-roster";
          roster.dataset.extraChannel = item.name;
          roster.dataset.voiceRoster = item.name;
          if (voiceCursor) {
            voiceCursor.insertAdjacentElement("afterend", roster);
            voiceCursor = roster;
          }
        }
      } else {
        button.dataset.channelNav = item.name;
        ensureChannelIcon(button, "text");
        applyChannelLockMark(button, item);
        button.addEventListener("click", () => openChannel(item.name));
        if (textCursor) {
          textCursor.insertAdjacentElement("afterend", button);
          textCursor = button;
        }
      }
    });
    paintChannelNav();
    paintRoster();
    paintUnread();
  }

  // Kayıtlı kanal sırasını uygula (topluluk listesi yeniden boyandığında communities.renderChannels kullanır).
  window.bcdApplyChannelOrder = function bcdApplyChannelOrder() {
    if (window.bcdCommunities && typeof window.bcdCommunities.renderChannels === "function") {
      try { window.bcdCommunities.renderChannels(); } catch (_) { /* yok */ }
    }
  };

  // Sabit (HTML'deki) varsayılan kanallar: adları katalogdan gelir, silinmişse gizlenir.
  const DEFAULT_NAV = { genel: "nav-genel", projeler: "nav-projeler", room: "nav-office" };

  function setNavLabel(button, text) {
    if (!button) return;
    // Eski metin düğümlerini temizle; tek .ch-name kullan.
    Array.from(button.childNodes).forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) node.remove();
    });
    let mark = button.querySelector(".ch-ico, .ch");
    if (!mark && window.bcdTopics && window.bcdTopics.channelIcon) {
      const kind = button.dataset.channelKind || (button.id === "nav-office" || button.dataset.voiceNav ? "voice" : "text");
      mark = window.bcdTopics.channelIcon(kind);
      button.prepend(mark);
    }
    let name = button.querySelector(".ch-name");
    if (!name) {
      name = document.createElement("span");
      name.className = "ch-name";
      if (mark) mark.after(name);
      else button.prepend(name);
    }
    name.textContent = String(text || "").trim();
    // Sayaç / kilit rozeti isimden sonra kalsın.
    const count = button.querySelector("#room-count, [data-voice-count]");
    if (count && count.previousElementSibling !== name) name.after(count);
    const lock = button.querySelector(".channel-lock-badge");
    if (lock) button.append(lock);
  }

  function channelMetaOf(key) {
    const text = String(key || "");
    if (!text) return null;
    if (text.includes(":")) {
      const detail = window.bcdCommunityDetail ? window.bcdCommunityDetail(text.split(":")[0]) : null;
      return (detail && (detail.channels || []).find((item) => item.key === text)) || null;
    }
    return catalog.find((item) => item.name === text) || null;
  }

  function ensureChannelIcon(button, kind, meta) {
    if (!button) return;
    const voice = kind === "voice";
    const row = meta || channelMetaOf(button.dataset.voiceNav || button.dataset.channelNav || (button.id === "nav-office" ? "room" : ""));
    const stale = button.querySelector("span.ch:not(.ch-ico)");
    if (stale) stale.remove();
    let ico = button.querySelector(".ch-ico");
    if (ico) ico.remove();
    if (window.bcdTopics && window.bcdTopics.channelIcon) {
      ico = window.bcdTopics.channelIcon(voice ? "voice" : "text", row || {});
    } else {
      ico = document.createElement("span");
      ico.className = "ch-ico " + (voice ? "is-voice" : "is-text");
      ico.setAttribute("aria-hidden", "true");
      ico.textContent = voice ? "🔊" : "#";
    }
    const name = button.querySelector(".ch-name");
    if (name) button.insertBefore(ico, name);
    else button.prepend(ico);
    if (!button.querySelector(".ch-name")) {
      const label = document.createElement("span");
      label.className = "ch-name";
      const texts = [];
      Array.from(button.childNodes).forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) {
          texts.push(node.textContent.trim());
          node.remove();
        }
      });
      label.textContent = texts.join(" ") || "";
      ico.after(label);
    }
  }

  function padCap(n) {
    const value = Math.max(0, Number(n) || 0);
    return value < 10 ? "0" + value : String(value);
  }

  function applyVoiceCapacity(button, row, count) {
    if (!button) return;
    const limit = Number(row && (row.max_users != null ? row.max_users : row.user_limit)) || 0;
    let badge = button.querySelector(".voice-cap-badge");
    if (limit <= 0 && !(row && row.is_stage)) {
      if (badge) badge.remove();
      delete button.dataset.maxUsers;
      return;
    }
    button.dataset.maxUsers = String(limit || 0);
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "voice-cap-badge";
      button.append(badge);
    }
    const current = Math.max(0, Number(count) || 0);
    const maxLabel = limit > 0 ? padCap(limit) : "∞";
    badge.textContent = padCap(current) + " / " + maxLabel;
    badge.classList.toggle("is-full", limit > 0 && current >= limit);
    badge.title = limit > 0 ? ("Kapasite " + current + "/" + limit) : "Sahne odası";
  }

  function applyChannelLockMark(button, row, opts) {
    if (!button) return;
    const locked = Boolean(row && (row.is_locked || row.is_private));
    const animate = Boolean(opts && opts.animate);
    const wasLocked = button.dataset.channelLocked === "1";
    button.classList.toggle("is-channel-locked", locked);
    button.dataset.channelLocked = locked ? "1" : "0";
    if (row && row.is_temp_generator) button.dataset.tempGenerator = "1";
    else delete button.dataset.tempGenerator;
    if (row && row.is_stage) button.dataset.stage = "1";
    else delete button.dataset.stage;
    if (row && row.is_temporary) button.dataset.temporary = "1";
    else delete button.dataset.temporary;
    const kind = (button.dataset.channelKind || (button.dataset.voiceNav || button.id === "nav-office" ? "voice" : "text"));
    ensureChannelIcon(button, kind === "voice" ? "voice" : "text", row);
    // Kilitli odada asma kilit birincil ikon; ekstra rozet yalnız metin kanallarında.
    let badge = button.querySelector(".channel-lock-badge");
    if (locked && kind !== "voice") {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "channel-lock-badge";
        badge.title = "Kilitli";
        badge.setAttribute("aria-label", "Kilitli");
        badge.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
        button.append(badge);
      }
      if (animate || !wasLocked) {
        badge.classList.remove("is-unlocking");
        badge.classList.add("is-locking");
        window.setTimeout(() => badge && badge.classList.remove("is-locking"), 480);
      }
    } else if (badge) {
      if (animate || wasLocked) {
        badge.classList.remove("is-locking");
        badge.classList.add("is-unlocking");
        window.setTimeout(() => { if (badge && badge.parentNode) badge.remove(); }, 320);
      } else {
        badge.remove();
      }
    }
    if (kind === "voice") {
      const key = button.dataset.voiceNav || (button.id === "nav-office" ? "room" : "");
      applyVoiceCapacity(button, row, voiceParticipants(key).length);
    }
  }
  window.bcdApplyChannelLockMark = applyChannelLockMark;
  window.bcdEnsureChannelIcon = ensureChannelIcon;
  window.bcdChannelMeta = channelMetaOf;

  function paintDefaultNav() {
    Object.keys(DEFAULT_NAV).forEach((name) => {
      const button = document.getElementById(DEFAULT_NAV[name]);
      if (!button || !catalog.length) return;
      const row = catalog.find((item) => item.name === name);
      button.hidden = !row;
      if (row) {
        button.dataset.channelKind = row.kind === "voice" ? "voice" : "text";
        setNavLabel(button, row.label || name);
        ensureChannelIcon(button, row.kind === "voice" ? "voice" : "text");
        applyChannelLockMark(button, row);
      }
    });
  }

  // Kanalın görünen adı (topluluk kanalı: topluluk ayrıntısından; ana kanal: katalogdan).
  function channelLabel(key) {
    const text = String(key || "");
    if (text.includes(":")) {
      const detail = window.bcdCommunityDetail ? window.bcdCommunityDetail(text.split(":")[0]) : null;
      const row = detail && (detail.channels || []).find((item) => item.key === text);
      return row ? row.label : text.split(":")[1];
    }
    const row = catalog.find((item) => item.name === text);
    return row ? row.label || text : text === "room" ? "Genel" : text;
  }
  window.bcdChannelLabel = channelLabel;
  window.bcdChannelCatalog = () => catalog.map((item) => Object.assign({}, item));

  function paintChannelHeader() {
    const shown = channelLabel(channel);
    const title = document.getElementById("channel-title");
    if (title) title.textContent = "# " + shown;
    const welcome = document.getElementById("channel-welcome");
    if (welcome) welcome.textContent = "#" + shown + " kanalına hoş geldiniz";
    const input = document.getElementById("channel-text");
    if (input) input.placeholder = "#" + shown + " kanalına mesaj gönder";
    applyChannelGates();
  }

  function applyChannelGates() {
    const input = document.getElementById("channel-text");
    const attach = document.getElementById("attach-button");
    const sendOk = !window.bcdChannelPerm || window.bcdChannelPerm(channel, "send");
    const attachOk = sendOk && (!window.bcdChannelPerm || window.bcdChannelPerm(channel, "attach"));
    const emojiOk = sendOk && (!window.bcdChannelPerm || window.bcdChannelPerm(channel, "emoji"));
    const stickerOk = sendOk && (!window.bcdChannelPerm || window.bcdChannelPerm(channel, "sticker"));
    if (input) {
      input.disabled = false;
      if (!sendOk) input.placeholder = "Yalnız bot komutu (/randevu)";
      else if (input.placeholder === "Yalnız bot komutu (/randevu)") input.placeholder = "#" + channelLabel(channel) + " kanalına mesaj gönder";
    }
    if (attach) attach.disabled = !attachOk;
    const emoji = document.getElementById("tool-emoji");
    const sticker = document.getElementById("tool-sticker");
    const gif = document.getElementById("tool-gif");
    if (emoji) emoji.disabled = !emojiOk;
    if (sticker) sticker.disabled = !stickerOk;
    if (gif) gif.disabled = !emojiOk;
  }
  window.addEventListener("bcd:channel-access", (event) => {
    const item = event.detail || {};
    const key = item.key || item.name;
    if (key && !String(key).includes(":")) {
      const row = catalog.find((entry) => entry.name === key || entry.name === item.name);
      if (row) mergeChannelAccess(row, item);
    }
    if (window.bcdChannelPerm && !window.bcdChannelPerm(channel, "history")) history.set(channel, []);
    applyChannelGates();
    renderChannel(channel);
  });

  function mergeChannelAccess(row, item) {
    if (!row || !item) return row;
    if ("label" in item && item.label != null) row.label = item.label;
    if ("kind" in item && item.kind) row.kind = item.kind;
    if ("is_locked" in item) row.is_locked = Boolean(item.is_locked);
    if ("is_private" in item) row.is_private = Boolean(item.is_private);
    if ("allowed_roles" in item) row.allowed_roles = Array.isArray(item.allowed_roles) ? item.allowed_roles.slice() : [];
    if ("max_users" in item || "user_limit" in item) {
      row.max_users = Number(item.max_users != null ? item.max_users : item.user_limit) || 0;
      row.user_limit = row.max_users;
    }
    if ("bitrate" in item) row.bitrate = Number(item.bitrate) || 64;
    if ("is_stage" in item) row.is_stage = Boolean(item.is_stage);
    if ("is_temp_generator" in item) row.is_temp_generator = Boolean(item.is_temp_generator);
    if ("is_temporary" in item) row.is_temporary = Boolean(item.is_temporary);
    if ("owner_id" in item) row.owner_id = String(item.owner_id || "");
    if ("chat_enabled" in item) row.chat_enabled = item.chat_enabled !== false;
    if ("category_id" in item) row.category_id = String(item.category_id || "");
    if ("overrides" in item && item.overrides && typeof item.overrides === "object") row.overrides = item.overrides;
    return row;
  }

  function onChannelRenamed(item) {
    const key = item.key || item.name;
    if (!key.includes(":")) {
      const row = catalog.find((entry) => entry.name === key);
      if (row) mergeChannelAccess(row, item);
      else catalog.push(Object.assign({
        name: item.name, label: item.label, kind: item.kind, is_locked: false, allowed_roles: [], max_users: 0,
        bitrate: 64, is_stage: false, is_temp_generator: false, is_temporary: false, owner_id: "", chat_enabled: true,
      }, item));
      paintCatalog(catalog.slice());
    } else {
      window.dispatchEvent(new CustomEvent("bcd:community", { detail: { type: "community", id: key.split(":")[0] } }));
    }
    if (voiceChannel === key) {
      voiceLabel = item.label || voiceLabel;
      paintStageTitle();
    }
    if (channel === key) paintChannelHeader();
  }

  function onChannelUpdated(item) {
    const key = item.key || item.name;
    if (!key.includes(":")) {
      const row = catalog.find((entry) => entry.name === key);
      if (row) mergeChannelAccess(row, item);
      else catalog.push(Object.assign({
        name: item.name || key, label: item.label || key, kind: item.kind || "voice", is_locked: false, allowed_roles: [], max_users: 0,
        bitrate: 64, is_stage: false, is_temp_generator: false, is_temporary: false, owner_id: "", chat_enabled: true,
      }, item));
      paintCatalog(catalog.slice());
    } else {
      window.dispatchEvent(new CustomEvent("bcd:community", { detail: { type: "community", id: key.split(":")[0] } }));
    }
    window.dispatchEvent(new CustomEvent("bcd:channel-access", { detail: item }));
  }

  function onChannelRemoved(item) {
    const key = item.key || item.name;
    history.delete(key);
    shownFrom.delete(key);
    if (unread.delete(key)) paintUnread();
    const community = key.includes(":") ? key.split(":")[0] : "";
    if (!community) paintCatalog(catalog.filter((entry) => entry.name !== key));
    if (voiceOn && voiceChannel === key) {
      leaveVoice();
      note("Bulunduğunuz sesli kanal kapatıldı.");
      if (window.bcdNotify) window.bcdNotify.show({ key: "channel-removed:" + key, from: "Sistem", where: "Sesli kanal", text: (item.label || item.name) + " kanalı kapatıldı." });
    }
    if (channel === key) {
      let next = "";
      if (community) {
        const detail = window.bcdCommunityDetail ? window.bcdCommunityDetail(community) : null;
        const row = detail && (detail.channels || []).find((entry) => entry.kind === "text" && entry.key !== key);
        next = row ? row.key : "";
      } else {
        const row = catalog.find((entry) => entry.kind === "text" && entry.name !== key);
        next = row ? row.name : "";
      }
      openChannel(next || "genel", false);
      note("#" + (item.label || item.name) + " kanalı kapatıldı.");
    }
    if (community) window.dispatchEvent(new CustomEvent("bcd:community", { detail: { type: "community", id: community } }));
  }

  function rememberChannel(item) {
    if (!item || !item.name) return;
    const next = catalog.filter((row) => row.name !== item.name);
    next.push(item);
    paintCatalog(next);
  }

  function dayLabel(value) {
    const date = value ? new Date(value) : new Date();
    if (Number.isNaN(date.getTime())) return "";
    const days = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"];
    const months = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
    return date.getDate() + " " + months[date.getMonth()] + " " + date.getFullYear() + " " + days[date.getDay()];
  }

  function clock(value) {
    const date = value ? new Date(value) : new Date();
    if (Number.isNaN(date.getTime())) return "";
    return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
  }

  function ensureDay(box, at) {
    const day = dayLabel(at);
    if (!day || box.dataset.day === day) return;
    const welcome = document.getElementById("channel-day");
    if (!box.dataset.day && welcome && welcome.textContent.trim() === day) {
      box.dataset.day = day;
      return;
    }
    const sep = document.createElement("div");
    sep.className = "day-sep";
    sep.textContent = day;
    box.appendChild(sep);
    box.dataset.day = day;
  }

  // ---- Sohbet akışı: en alttaysa yumuşakça aşağı iner, yukarıdaysa "Yeni mesajlar" butonu çıkar ----
  // pinned: kullanıcı en altta mı? Yalnız kullanıcının kendi kaydırması değiştirir; programla yapılan
  // yumuşak kaydırma sürerken gelen yeni mesajlar takibi bozmaz.
  const FEEDS = {
    channel: { scroller: () => document.querySelector("#view-channels .channel-feed"), host: () => document.getElementById("view-channels"), pinned: true, autoUntil: 0 },
    room: { scroller: () => document.getElementById("room-log"), host: () => document.getElementById("room-chat-body"), pinned: true, autoUntil: 0 },
  };

  function nearBottom(el) {
    return el.scrollHeight - el.scrollTop - el.clientHeight < 56;
  }

  function feedButton(name) {
    const host = FEEDS[name].host();
    if (!host) return null;
    let button = host.querySelector(":scope > .feed-jump");
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "feed-jump feed-jump-" + name;
      button.hidden = true;
      button.textContent = "Yeni mesajlar ↓";
      button.addEventListener("click", () => scrollFeed(name, true));
      host.appendChild(button);
      watchFeed(name);
    }
    return button;
  }

  function watchFeed(name) {
    const feed = FEEDS[name];
    const scroller = feed.scroller();
    if (!scroller || scroller.dataset.feedWatch) return;
    scroller.dataset.feedWatch = "1";
    const userIntent = () => { feed.autoUntil = 0; };
    scroller.addEventListener("wheel", userIntent, { passive: true });
    scroller.addEventListener("touchstart", userIntent, { passive: true });
    scroller.addEventListener("keydown", userIntent);
    scroller.addEventListener("scroll", () => {
      if (name === "channel" && scroller.scrollTop < 80 && Date.now() > feed.autoUntil) loadOlder();
      if (nearBottom(scroller)) {
        feed.pinned = true;
        const button = feed.host() && feed.host().querySelector(":scope > .feed-jump");
        if (button) button.hidden = true;
      } else if (Date.now() > feed.autoUntil) {
        feed.pinned = false;
      }
    }, { passive: true });
  }

  function scrollFeed(name, smooth) {
    const scroller = FEEDS[name].scroller();
    if (!scroller) return;
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    watchFeed(name);
    FEEDS[name].pinned = true;
    FEEDS[name].autoUntil = Date.now() + 900;
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth && !reduced ? "smooth" : "auto" });
    const button = feedButton(name);
    if (button) button.hidden = true;
  }

  // append() içeriği ekler; kullanıcı en alttaysa ya da mesaj kendisininse aşağı iner.
  function withFeed(name, own, append) {
    const scroller = FEEDS[name].scroller();
    if (scroller) watchFeed(name);
    const stick = !scroller || own || FEEDS[name].pinned;
    append();
    if (!scroller) return;
    if (stick) {
      scrollFeed(name, true);
      return;
    }
    const button = feedButton(name);
    if (button) button.hidden = false;
  }

  // ---- "yazıyor..." ----
  const typingPeers = new Map();
  const TYPING_TTL = 3500;
  const TYPING_IDLE = 2500;
  const typingOut = { channel: "", sentAt: 0, timer: 0 };

  function typingNames(target) {
    const box = typingPeers.get(target);
    return box ? Array.from(box.values()).map((entry) => entry.name) : [];
  }

  function typingLabel(names) {
    if (!names.length) return "";
    if (names.length === 1) return names[0] + " yazıyor...";
    if (names.length === 2) return names[0] + " ve " + names[1] + " yazıyor...";
    return names[0] + ", " + names[1] + " ve " + (names.length - 2) + " kişi daha yazıyor...";
  }

  function paintTyping() {
    [["channel-typing", channel], ["room-typing", "room"]].forEach(([id, target]) => {
      const node = document.getElementById(id);
      if (!node) return;
      const text = typingLabel(typingNames(target));
      const label = node.querySelector(".typing-text");
      if (label) label.textContent = text;
      node.classList.toggle("is-on", Boolean(text));
    });
  }

  function clearTyping(target, peerId) {
    const box = typingPeers.get(target);
    if (!box || !box.has(peerId)) return;
    clearTimeout(box.get(peerId).timer);
    box.delete(peerId);
    paintTyping();
  }

  function clearPeerTyping(peerId) {
    typingPeers.forEach((box, target) => clearTyping(target, peerId));
  }

  function onTyping(payload) {
    if (!payload.channel || !payload.id || payload.id === selfId) return;
    if (!payload.typing) {
      clearTyping(payload.channel, payload.id);
      return;
    }
    let box = typingPeers.get(payload.channel);
    if (!box) {
      box = new Map();
      typingPeers.set(payload.channel, box);
    }
    const previous = box.get(payload.id);
    if (previous) clearTimeout(previous.timer);
    box.set(payload.id, {
      name: String(payload.name || "Biri"),
      timer: setTimeout(() => clearTyping(payload.channel, payload.id), TYPING_TTL),
    });
    paintTyping();
  }

  function sendTyping(target, typing) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    send({ type: "typing", channel: target, typing: Boolean(typing) });
  }

  function stopTyping() {
    clearTimeout(typingOut.timer);
    if (typingOut.channel) sendTyping(typingOut.channel, false);
    typingOut.channel = "";
    typingOut.sentAt = 0;
  }

  function noteTyping(target, value) {
    if (!String(value || "").trim()) {
      stopTyping();
      return;
    }
    const now = Date.now();
    if (typingOut.channel && typingOut.channel !== target) stopTyping();
    if (typingOut.channel !== target || now - typingOut.sentAt > 1500) {
      typingOut.channel = target;
      typingOut.sentAt = now;
      sendTyping(target, true);
    }
    clearTimeout(typingOut.timer);
    typingOut.timer = setTimeout(stopTyping, TYPING_IDLE);
  }

  function appendChat(item) {
    const own = Boolean(selfId) && item.id === selfId && !item.agent;
    clearTyping(item.channel, item.id);
    // Kendi iyimser mesajımızın onayı: geçici satır sessizce gerçeğiyle değişir.
    const waiting = item.nonce ? pendingSends.get(item.nonce) : null;
    remember(item);
    if (waiting) {
      pendingSends.delete(item.nonce);
      clearTimeout(waiting.timer);
      const node = document.querySelector('[data-nonce="' + item.nonce + '"]');
      if (node) {
        if (item.channel === "room") node.replaceWith(line(item));
        else if (item.channel === channel) appendChannelLine(item, node);
        if (item.channel === "room" && window.showOfficeChatBubble) window.showOfficeChatBubble(item);
        return;
      }
    }
    if (item.channel === "room") {
      withFeed("room", own, () => appendRoomLine(item, false, true));
      if (!own) bumpRoomUnread();
    }
    else if (item.channel === channel) withFeed("channel", own, () => appendChannelLine(item, null, true));
  }

  function line(item) {
    const row = document.createElement("p");
    if (item.pending) row.classList.add("is-pending");
    if (item.failed) row.classList.add("is-failed");
    if (isMentionForMe(item)) row.classList.add("is-mention");
    if ((item.pending || item.failed) && item.nonce) row.dataset.nonce = item.nonce;
    const who = document.createElement("strong");
    who.textContent = item.name || "Ekip";
    row.append(who, document.createTextNode(" "));
    if (item.text) row.append(renderMessageBody(item.text));
    (Array.isArray(item.attachments) ? item.attachments : []).forEach((entry) => {
      const url = safeAttachmentUrl(entry);
      if (!url) return;
      const link = document.createElement("a");
      link.className = "room-attachment";
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "📎 " + (entry.name || "dosya");
      row.append(" ", link);
    });
    return row;
  }

  // Profil fotoğrafı: kişi listesindeki (directory) ya da odadaki kişinin fotoğrafı.
  function avatarFor(username) {
    const key = String(username || "").toLocaleLowerCase("tr");
    if (!key) return "";
    if (accountUser && key === String(accountUser).toLocaleLowerCase("tr")) return profile().avatar || "";
    const person = directory.find((row) => String(row.username || "").toLocaleLowerCase("tr") === key);
    if (person && person.avatar) return person.avatar;
    for (const peer of peers.values()) {
      if (String(peer.userId || "").toLocaleLowerCase("tr") === key && peer.avatar) return peer.avatar;
    }
    return "";
  }

  function setAvatarImage(node, url) {
    node.textContent = "";
    node.classList.add("has-photo");
    node.style.backgroundImage = "url(\"" + String(url).replace(/["\\]/g, "") + "\")";
  }

  // Merkezi avatar bileşeni: her liste (mesajlar, üyeler, ses katılımcıları, ekip
  // tablosu, @ bahsetme menüsü) aynı düğümü aynı şekilde boyar. Fotoğraf yoksa
  // isim baş harfiyle renkli bir rozet düşer.
  function paintAvatarNode(node, { name, avatarUrl } = {}) {
    if (!node) return;
    if (avatarUrl) {
      setAvatarImage(node, avatarUrl);
      return;
    }
    node.classList.remove("has-photo");
    node.style.backgroundImage = "";
    node.style.background = hue(name || "");
    node.textContent = String(name || "?").trim().charAt(0).toLocaleUpperCase("tr") || "?";
  }
  window.bcdAvatar = paintAvatarNode;
  window.bcdAvatarFor = avatarFor;
  window.bcdDirectory = () => directory;

  // Bir kişinin avatarı değiştiğinde, o kişiye ait zaten ekrandaki mesaj
  // balonlarını sayfa yenilenmeden tazeler (üye/ses listeleri paintRoster ile tazelenir).
  function repaintAvatars(username) {
    const key = String(username || "").toLocaleLowerCase("tr");
    if (!key) return;
    const url = avatarFor(username);
    document.querySelectorAll('.msg[data-user]').forEach((row) => {
      if (String(row.dataset.user || "").toLocaleLowerCase("tr") !== key) return;
      const avatar = row.querySelector(".avatar");
      if (avatar) paintAvatarNode(avatar, { name: row.dataset.name || "", avatarUrl: url });
    });
  }
  window.bcdRepaintAvatars = repaintAvatars;

  // ---- @ bahsetme: rozet (pill) render ve "bu mesaj beni mi etiketliyor" ----
  const FOLD_MAP = { ı: "i", ş: "s", ğ: "g", ü: "u", ö: "o", ç: "c" };
  function fold(text) {
    const lowered = String(text || "").replace(/İ/g, "i").replace(/I/g, "i").toLowerCase();
    return lowered.replace(/[ışğüöç]/g, (ch) => FOLD_MAP[ch] || ch);
  }
  window.bcdFold = fold;
  const MENTION_TOKEN_RE = /@([A-Za-zÇĞİIÖŞÜçğıöşü0-9._-]{2,32})/g;
  const ROLE_LABELS = { founder: "Kurucu", employee: "Üye", agents: "AI Ajanları" };
  const ROLE_TOKEN_ALIASES = {
    kurucu: "founder", founder: "founder",
    uye: "employee", employee: "employee",
    aiajanlari: "agents", ajanlar: "agents", agents: "agents",
  };
  window.bcdRoleLabels = ROLE_LABELS;
  window.bcdRoleTokenAliases = ROLE_TOKEN_ALIASES;

  function isMentionForMe(item) {
    const info = item && item.user_mentions;
    if (!info) return false;
    if (info.everyone || info.here) return true;
    const me = String(accountUser || "").toLocaleLowerCase("tr");
    if (me && Array.isArray(info.users) && info.users.some((user) => String(user).toLocaleLowerCase("tr") === me)) return true;
    const myRole = meRole === "founder" ? "founder" : "employee";
    return Boolean(me) && Array.isArray(info.roles) && info.roles.includes(myRole);
  }
  window.bcdIsMentionForMe = isMentionForMe;

  // Spoiler (||metin||), bağlantılar ve görsel bağlantı önizlemesi; kalan düz metinde @bahsetme rozetleri.
  const SPOILER_RE = /\|\|([\s\S]+?)\|\|/g;
  const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/gi;
  const IMAGE_URL_RE = /\.(png|jpe?g|gif|webp)(\?[^\s]*)?$/i;
  function renderMessageBody(text) {
    const frag = document.createDocumentFragment();
    const previews = [];
    let last = 0;
    let match;
    SPOILER_RE.lastIndex = 0;
    while ((match = SPOILER_RE.exec(text))) {
      if (match.index > last) frag.append(renderLinks(text.slice(last, match.index), previews));
      const spoiler = document.createElement("span");
      spoiler.className = "msg-spoiler";
      spoiler.tabIndex = 0;
      spoiler.setAttribute("role", "button");
      spoiler.setAttribute("aria-label", "Spoiler — göstermek için tıkla");
      spoiler.append(renderLinks(match[1], null));
      const reveal = () => spoiler.classList.add("is-revealed");
      spoiler.addEventListener("click", reveal);
      spoiler.addEventListener("keydown", (event) => { if (event.key === "Enter") reveal(); });
      frag.append(spoiler);
      last = match.index + match[0].length;
    }
    if (last < text.length) frag.append(renderLinks(text.slice(last), previews));
    previews.slice(0, 3).forEach((url) => {
      const img = document.createElement("img");
      img.className = "msg-link-preview";
      img.src = url;
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", () => img.remove());
      img.style.cursor = "zoom-in";
      img.addEventListener("click", () => openLightbox(url, "Görsel"));
      frag.append(img);
    });
    return frag;
  }

  function renderLinks(text, previews) {
    const frag = document.createDocumentFragment();
    let last = 0;
    let match;
    URL_RE.lastIndex = 0;
    while ((match = URL_RE.exec(text))) {
      if (match.index > last) frag.append(renderMentions(text.slice(last, match.index)));
      const link = document.createElement("a");
      link.className = "msg-link";
      link.href = match[0];
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = match[0];
      if (IMAGE_URL_RE.test(match[0])) {
        const imageUrl = match[0];
        link.addEventListener("click", (event) => { event.preventDefault(); openLightbox(imageUrl, "Görsel"); });
      }
      frag.append(link);
      if (previews && IMAGE_URL_RE.test(match[0])) previews.push(match[0]);
      last = match.index + match[0].length;
    }
    if (last < text.length) frag.append(renderMentions(text.slice(last)));
    return frag;
  }

  function renderMentions(text) {
    const frag = document.createDocumentFragment();
    let last = 0;
    let match;
    MENTION_TOKEN_RE.lastIndex = 0;
    while ((match = MENTION_TOKEN_RE.exec(text))) {
      if (match.index > last) frag.append(text.slice(last, match.index));
      const folded = fold(match[1]);
      let label = null;
      if (folded === "everyone") label = "@everyone";
      else if (folded === "here") label = "@here";
      else if (ROLE_TOKEN_ALIASES[folded]) label = "@" + ROLE_LABELS[ROLE_TOKEN_ALIASES[folded]];
      else {
        const person = directory.find((row) => fold(String(row.username || "")) === folded);
        if (person) label = "@" + (person.name || person.username);
      }
      if (label) {
        const pill = document.createElement("span");
        pill.className = "mention-pill";
        pill.textContent = label;
        if (!ROLE_TOKEN_ALIASES[folded] && folded !== "everyone" && folded !== "here") {
          pill.classList.add("is-user");
          pill.setAttribute("role", "button");
          pill.tabIndex = 0;
          const username = match[1];
          pill.addEventListener("click", () => {
            if (window.bcdSocial && window.bcdSocial.openChat) window.bcdSocial.openChat(username);
          });
        }
        frag.append(pill);
      } else {
        frag.append(match[0]);
      }
      last = match.index + match[0].length;
    }
    if (last < text.length) frag.append(text.slice(last));
    return frag;
  }

  // Bot mesajlarındaki zengin kart (Müzik Botu: şimdi çalıyor, sıraya eklendi, kuyruk...).
  function embedCard(embed) {
    if (!embed || typeof embed !== "object" || !embed.title) return null;
    const card = document.createElement("div");
    card.className = "msg-embed embed-" + String(embed.kind || "info").replace(/[^a-z_]/g, "");
    const main = document.createElement("div");
    main.className = "msg-embed-main";
    const title = document.createElement(/^https:\/\//.test(embed.url || "") ? "a" : "strong");
    title.className = "msg-embed-title";
    title.textContent = embed.title;
    if (title.tagName === "A") {
      title.href = embed.url;
      title.target = "_blank";
      title.rel = "noopener noreferrer";
    }
    main.append(title);
    if (embed.description) {
      const text = document.createElement("p");
      text.className = "msg-embed-text";
      text.textContent = embed.description;
      main.append(text);
    }
    const fields = embed.roster ? [] : (Array.isArray(embed.fields) ? embed.fields.slice(0, 6) : []);
    if (fields.length) {
      const grid = document.createElement("dl");
      grid.className = "msg-embed-fields";
      fields.forEach((field) => {
        const box = document.createElement("div");
        const name = document.createElement("dt");
        name.textContent = String(field.name || "");
        const value = document.createElement("dd");
        value.textContent = String(field.value || "");
        box.append(name, value);
        grid.append(box);
      });
      main.append(grid);
    }
    // Etkinlik kadro kartı: ana kadro / yedek avatar ve isimleri canlı gösterilir.
    if (embed.roster && typeof embed.roster === "object") {
      [["main", "Ana Kadro", embed.roster.main_cap], ["reserve", "Yedekler", embed.roster.reserve_cap]].forEach(([key, label, cap]) => {
        const people = Array.isArray(embed.roster[key]) ? embed.roster[key] : [];
        const row = document.createElement("div");
        row.className = "embed-roster-row";
        const head = document.createElement("strong");
        head.textContent = label + " (" + people.length + (cap ? "/" + cap : "") + ")";
        row.append(head);
        const list = document.createElement("div");
        list.className = "embed-roster-people";
        people.forEach((person) => {
          const chip = document.createElement("span");
          chip.className = "embed-roster-person";
          const face = document.createElement("span");
          face.className = "avatar sm";
          paintAvatarNode(face, { name: person.name, avatarUrl: person.avatar || "" });
          chip.append(face, document.createTextNode(person.name || person.username));
          list.append(chip);
        });
        if (!people.length) list.append(document.createTextNode("—"));
        row.append(list);
        main.append(row);
      });
    }
    card.append(main);
    const actions = Array.isArray(embed.actions) ? embed.actions.slice(0, 4) : [];
    if (actions.length) {
      const bar = document.createElement("div");
      bar.className = "msg-embed-actions";
      actions.forEach((action) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "msg-embed-btn";
        btn.textContent = String(action.label || "Tamam");
        btn.addEventListener("click", () => {
          send({
            type: "bot_action",
            action: String(action.id || ""),
            mid: String(embed._mid || card.dataset.mid || ""),
            channel: channel,
          });
        });
        bar.append(btn);
      });
      main.append(bar);
    }
    if ((embed.kind === "barber" || embed.kind === "barber_request") && window.bcdBarber) window.bcdBarber.decorate(card, embed, channel);
    if (/^https:\/\/i\.ytimg\.com\//.test(embed.thumbnail || "")) {
      const thumb = document.createElement("img");
      thumb.className = "msg-embed-thumb";
      thumb.src = embed.thumbnail;
      thumb.alt = "";
      thumb.loading = "lazy";
      thumb.decoding = "async";
      thumb.addEventListener("error", () => thumb.remove());
      card.append(thumb);
    }
    return card;
  }

  function appendChannelLine(item, replace, fresh) {
    const box = document.getElementById("channel-log");
    if (!box) return;
    if (!replace) ensureDay(box, item.at);
    const row = document.createElement("article");
    row.className = "msg" + (fresh ? " is-new" : "") + (item.pending ? " is-pending" : "") + (item.failed ? " is-failed" : "")
      + (isMentionForMe(item) ? " is-mention" : "");
    if (item.mid) row.dataset.mid = item.mid;
    if ((item.pending || item.failed) && item.nonce) row.dataset.nonce = item.nonce;
    if (item.user) row.dataset.user = item.user;
    row.dataset.name = item.name || "";
    if (item.reply_to && item.reply_to.mid) row.dataset.reply = item.reply_to.mid;
    const avatar = document.createElement("span");
    avatar.className = "avatar";
    paintAvatarNode(avatar, { name: item.name, avatarUrl: item.agent ? "" : avatarFor(item.user) });
    const body = document.createElement("div");
    body.className = "msg-body";
    if (item.reply_to && item.reply_to.mid) body.append(replyQuote(item.reply_to));
    const head = document.createElement("p");
    head.className = "msg-head";
    const who = document.createElement("strong");
    const authorPeer = Array.from(peers.values()).find(
      (peer) => peer.id === item.from || peer.id === item.id || peer.userId === item.userId || peer.userId === item.user
    ) || {};
    const ownMsg = Boolean(accountUser) && item.user
      && String(item.user).toLocaleLowerCase("tr") === String(accountUser).toLocaleLowerCase("tr")
      && !item.agent;
    paintStyledName(
      who,
      item.name || "Ekip",
      item.style || (ownMsg ? stylePayload(profile()) : authorPeer.style)
    );
    // Yazarın rol rengi (özel ad stili yoksa): üye listesindekiyle aynı renk.
    const roleColor = !item.agent && !item.bot && window.bcdRoleColorOf ? window.bcdRoleColorOf(item.user) : "";
    if (roleColor && !who.style.backgroundImage && !who.style.color) {
      const roleStyle = window.bcdRoleStyleOf ? window.bcdRoleStyleOf(item.user) : null;
      if (roleStyle && roleStyle.color2) {
        who.style.backgroundImage = "linear-gradient(90deg, " + roleStyle.color + ", " + roleStyle.color2 + ")";
        who.style.webkitBackgroundClip = who.style.backgroundClip = "text";
        who.style.webkitTextFillColor = "transparent";
      } else {
        who.style.color = roleColor;
      }
    }
    const time = document.createElement("time");
    time.textContent = window.bcdChat ? window.bcdChat.stamp(item.at) : clock(item.at);
    time.dateTime = item.at || "";
    head.append(who);
    if (item.agent) {
      const tag = document.createElement("span");
      tag.className = "bot-tag";
      tag.textContent = "BOT";
      head.append(tag);
    }
    const pinMark = document.createElement("span");
    pinMark.className = "msg-pin-badge";
    pinMark.hidden = true;
    pinMark.setAttribute("aria-hidden", "true");
    pinMark.style.display = "none";
    pinMark.innerHTML = '<i data-lucide="pin" class="h-3 w-3"></i> Sabitlendi';
    pinMark.title = "Sabitlenmiş mesaj";
    head.append(pinMark, time);
    body.append(head);
    if (item.text) {
      const sticker = /^sticker:([\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}])$/u.exec(item.text);
      const gif = /^gif:(https?:\/\/\S+)$/i.exec(item.text);
      if (sticker) {
        const big = document.createElement("span");
        big.className = "msg-sticker";
        big.textContent = sticker[1];
        body.append(big);
      } else if (gif) {
        const img = document.createElement("img");
        img.className = "msg-gif";
        img.src = gif[1];
        img.alt = "GIF";
        img.loading = "lazy";
      img.decoding = "async";
        body.append(img);
      } else {
        const text = document.createElement("p");
        text.className = "msg-text";
        text.append(renderMessageBody(item.text));
        if (item.edited_at) {
          const edited = document.createElement("span");
          edited.className = "msg-edited";
          edited.textContent = "(düzenlendi)";
          edited.title = "Düzenlendi: " + (window.bcdChat ? window.bcdChat.stamp(item.edited_at) : item.edited_at);
          text.append(" ", edited);
        }
        body.append(text);
      }
    }
    const card = embedCard(item.embed);
    if (card) {
      // Embed kartı varken metin yedeği tekrar gösterilmez.
      const plain = body.querySelector(".msg-text");
      if (plain) plain.remove();
      if (item.embed && item.mid) {
        item.embed._mid = item.mid;
        card.dataset.mid = item.mid;
      }
      body.append(card);
      if (item.ephemeral) {
        row.classList.add("is-ephemeral");
        const hint = document.createElement("div");
        hint.className = "msg-ephemeral-hint";
        hint.textContent = "👁 Yalnızca sen görebilirsin";
        body.append(hint);
      }
      if (item.bot || item.bot_id) {
        avatar.classList.add("system-bot-avatar");
        const icons = { "bcd-mod": "🛡️", "bcd-level": "📈", "bcd-giveaway": "🎉", "bcd-ai": "🤖", "bcd-music": "🎵", "bcd-support": "🎫", "bcd-role": "🎭", "bcd-barber": "💈" };
        avatar.textContent = icons[item.bot_id] || (item.name && item.name.includes("Müzik") ? "♪" : "🤖");
      } else {
        avatar.classList.add("music-bot-avatar");
        avatar.textContent = "♪";
      }
    }
    const files = attachmentBlock(item.attachments);
    if (files) body.append(files);
    row.append(avatar, body);
    const target = item.channel || channel;
    if (window.bcdChat) {
      const reactions = item.mid && window.bcdChat.reactionBar(item.reactions, reactionKey(), (emoji) => react(target, item.mid, emoji));
      if (reactions) body.append(reactions);
      // Grup: aynı yazar 5 dk içinde art arda yazdıysa avatar ve başlık gizlenir (bcdChat.regroup).
      window.bcdChat.tagRow(row, item.agent ? "agent:" + (item.name || "") : (item.user ? "u:" + String(item.user).toLocaleLowerCase("tr") : "p:" + (item.id || "") + ":" + (item.name || "")), item.at);
    }
    if (item.mid && !item.pending && !item.failed && window.bcdChat) {
      const own = item.user && accountUser && String(item.user).toLocaleLowerCase("tr") === String(accountUser).toLocaleLowerCase("tr") && !item.agent;
      const textNode = body.querySelector(".msg-text");
      row.append(window.bcdChat.actionBar({
        onReact: (emoji) => react(target, item.mid, emoji),
        onReply: () => startReply(item),
        onPin: validPinId(item.mid) && (!window.bcdChannelPerm || window.bcdChannelPerm(target, "pin")) ? async () => {
          if (window.bcdPinMessage) await window.bcdPinMessage({ ...item, mid: validPinId(item.mid), channel: target });
          refreshPinnedMarks();
        } : null,
        onEdit: own && item.text && !/^(gif|sticker):/.test(item.text) ? () => window.bcdChat.editInline(row, textNode, item.text, (value) => {
          send({ type: "edit_message", channel: target, mid: item.mid, text: value });
        }) : null,
        onCopy: item.text ? () => window.bcdChat.copy(item.text) : null,
        onDelete: canDeleteMessage(item) ? async () => {
          const ok = window.bcdConfirm ? await window.bcdConfirm({
            title: "Mesajı Sil",
            message: "Bu mesajı kalıcı olarak silmek istediğine emin misin? Bu işlem geri alınamaz.",
            confirmText: "Sil",
            cancelText: "İptal",
            danger: true,
            preview: item.text || "",
          }) : window.confirm("Bu mesaj silinsin mi?");
          if (!ok) return;
          send({ type: "delete_message", channel: target, mid: item.mid });
        } : null,
      }));
    }
    if (item.failed) row.append(failedNote(item));
    if (replace) replace.replaceWith(row);
    else box.appendChild(row);
    if (window.bcdChat) window.bcdChat.regroup(box);
    if (typeof applyPinnedMarks === "function") applyPinnedMarks(channel);
  }

  // ---- Yanıt, tepki ve düzenleme ----
  function reactionKey() {
    return accountUser ? String(accountUser).toLocaleLowerCase("tr") : "~" + String(profile().name || "").toLocaleLowerCase("tr");
  }

  function react(target, mid, emoji) {
    if (window.bcdChannelPerm && !window.bcdChannelPerm(target, "react")) {
      toast("Bu kanalda tepki ekleme izniniz yok.", "error");
      return;
    }
    send({ type: "react", channel: target, mid, emoji });
  }

  function replyQuote(reply) {
    const quote = document.createElement("button");
    quote.type = "button";
    quote.className = "msg-reply";
    const name = document.createElement("strong");
    name.textContent = "@" + (reply.name || reply.user || "kullanıcı");
    const text = document.createElement("span");
    text.textContent = reply.text || "Orijinal mesaj";
    quote.append(name, text);
    quote.title = "Orijinal mesaja git";
    quote.addEventListener("click", () => {
      const source = document.querySelector('#channel-log [data-mid="' + String(reply.mid).replace(/[^a-f0-9]/g, "") + '"]');
      if (!source) {
        toast("Orijinal mesaj artık yüklü değil veya silinmiş.");
        return;
      }
      source.scrollIntoView({ behavior: "smooth", block: "center" });
      source.classList.remove("is-flash");
      void source.offsetWidth;
      source.classList.add("is-flash");
    });
    return quote;
  }

  let replyTarget = null;
  function paintReplyBar() {
    const form = document.getElementById("channel-form");
    if (!form) return;
    let bar = document.getElementById("reply-bar");
    if (!replyTarget) {
      if (bar) bar.remove();
      return;
    }
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "reply-bar";
      bar.className = "reply-bar";
      form.parentNode.insertBefore(bar, form);
    }
    const label = document.createElement("span");
    label.append("Yanıtlanıyor: ");
    const who = document.createElement("strong");
    who.textContent = "@" + (replyTarget.name || "kullanıcı");
    label.append(who);
    const close = document.createElement("button");
    close.type = "button";
    close.className = "reply-bar-close";
    close.setAttribute("aria-label", "Yanıtı iptal et");
    close.textContent = "✕";
    close.addEventListener("click", () => { replyTarget = null; paintReplyBar(); });
    bar.replaceChildren(label, close);
  }

  const replyInput = document.getElementById("channel-text");
  if (replyInput) replyInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && replyTarget) { replyTarget = null; paintReplyBar(); }
  });

  function startReply(item) {
    replyTarget = { mid: item.mid, name: item.name || "", user: item.user || "", text: String(item.text || "").slice(0, 140), channel: item.channel || channel };
    paintReplyBar();
    const input = document.getElementById("channel-text");
    if (input) input.focus();
  }

  function applyMessageUpdate(payload) {
    const rows = history.get(payload.channel) || [];
    const item = rows.find((row) => row.mid === payload.mid);
    if (!item) return;
    ["text", "edited_at", "reactions", "user_mentions", "embed"].forEach((key) => {
      if (key in payload) item[key] = payload[key];
    });
    if (payload.channel !== channel) return;
    const node = document.querySelector('#channel-log [data-mid="' + String(payload.mid).replace(/[^a-f0-9]/g, "") + '"]');
    if (node && !node.classList.contains("is-editing")) appendChannelLine(item, node);
  }

  function failedNote(item) {
    const fail = document.createElement("button");
    fail.type = "button";
    fail.className = "msg-failed";
    fail.textContent = "Gönderilemedi · tekrar dene";
    fail.addEventListener("click", () => {
      forget(item.channel, item.mid);
      const rows = history.get(item.channel) || [];
      history.set(item.channel, rows.filter((row) => row.nonce !== item.nonce));
      const node = document.querySelector('[data-nonce="' + item.nonce + '"]');
      if (node) node.remove();
      say(item.channel, item.text, false, "", item.files || []);
    });
    return fail;
  }

  function canDeleteMessage(item) {
    const own = item.user && accountUser && String(item.user).toLocaleLowerCase("tr") === String(accountUser).toLocaleLowerCase("tr") && !item.agent;
    const over = window.bcdChannelOverwrite ? window.bcdChannelOverwrite(item.channel || channel, "manage_msg") : 0;
    if (!own && over === -1) return false;
    if (!own && over === 1) return true;
    if (own) return true;
    const community = String(item.channel || channel).includes(":") ? String(item.channel || channel).split(":")[0] : "bcd";
    const detail = window.bcdCommunities && window.bcdCommunities.detail();
    return Boolean(detail && detail.id === community && (detail.permissions || []).includes("delete_messages"));
  }

  // ---- Ekler: gösterim ----
  function formatBytes(size) {
    const value = Number(size) || 0;
    if (value >= 1048576) return (value / 1048576).toFixed(1) + " MB";
    if (value >= 1024) return Math.round(value / 1024) + " KB";
    return value + " B";
  }

  function safeAttachmentUrl(entry) {
    const id = String((entry && entry.id) || "");
    return /^att-[a-f0-9]{24}$/.test(id) ? "/api/attachments/" + id : "";
  }

  function attachmentBlock(list) {
    const items = Array.isArray(list) ? list.filter((entry) => safeAttachmentUrl(entry)) : [];
    if (!items.length) return null;
    const wrap = document.createElement("div");
    wrap.className = "msg-attachments";
    items.forEach((entry) => {
      const url = safeAttachmentUrl(entry);
      if (entry.kind === "image") {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "att-image";
        button.title = entry.name || "Görsel";
        const img = document.createElement("img");
        img.src = url;
        img.alt = entry.name || "Görsel";
        img.loading = "lazy";
      img.decoding = "async";
        img.addEventListener("load", () => {
          const scroller = FEEDS.channel.scroller();
          if (scroller && FEEDS.channel.pinned) scroller.scrollTop = scroller.scrollHeight;
        }, { once: true });
        button.append(img);
        button.addEventListener("click", () => openLightbox(url, entry.name || "Görsel"));
        wrap.append(button);
        return;
      }
      if (entry.kind === "video") {
        const video = document.createElement("video");
        video.className = "att-video";
        video.src = url;
        video.controls = true;
        video.preload = "metadata";
        video.setAttribute("playsinline", "");
        video.setAttribute("aria-label", entry.name || "Video");
        wrap.append(video);
        return;
      }
      const card = document.createElement("div");
      card.className = "att-file";
      const icon = document.createElement("span");
      icon.className = "att-file-icon";
      icon.textContent = (String(entry.name || "").split(".").pop() || "dosya").slice(0, 4).toUpperCase();
      const meta = document.createElement("div");
      meta.className = "att-file-meta";
      const name = document.createElement("strong");
      name.textContent = entry.name || "dosya";
      name.title = entry.name || "dosya";
      const size = document.createElement("span");
      size.textContent = formatBytes(entry.size);
      meta.append(name, size);
      const link = document.createElement("a");
      link.className = "att-download";
      link.href = url + "?download=1";
      link.setAttribute("download", entry.name || "dosya");
      link.setAttribute("aria-label", (entry.name || "Dosya") + " indir");
      link.textContent = "İndir";
      card.append(icon, meta, link);
      wrap.append(card);
    });
    return wrap;
  }

  function openLightbox(url, label) {
    let box = document.getElementById("att-lightbox");
    if (!box) {
      box = document.createElement("div");
      box.id = "att-lightbox";
      box.className = "att-lightbox";
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-modal", "true");
      const img = document.createElement("img");
      const close = document.createElement("button");
      close.type = "button";
      close.className = "att-lightbox-close";
      close.setAttribute("aria-label", "Kapat");
      close.textContent = "×";
      const open = document.createElement("a");
      open.className = "att-lightbox-open";
      open.target = "_blank";
      open.rel = "noopener";
      open.textContent = "Orijinali aç";
      box.append(img, close, open);
      const hide = () => { box.hidden = true; };
      box.addEventListener("click", (event) => { if (event.target === box || event.target === close) hide(); });
      document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !box.hidden) hide(); });
      document.body.appendChild(box);
    }
    box.querySelector("img").src = url;
    box.querySelector("img").alt = label;
    box.querySelector(".att-lightbox-open").href = url;
    box.setAttribute("aria-label", label);
    box.hidden = false;
    box.querySelector(".att-lightbox-close").focus();
  }

  window.bcdOpenImage = openLightbox;

  function appendRoomLine(item, quiet, fresh) {
    const box = document.getElementById("room-log");
    if (!box) return;
    const row = line(item);
    if (fresh) row.classList.add("is-new");
    box.appendChild(row);
    if (!quiet && !item.pending && window.showOfficeChatBubble) window.showOfficeChatBubble(item);
  }

  // İyimser gönderim: mesaj sunucu beklenmeden hemen ekrana basılır; onay (aynı nonce)
  // gelince gerçeğiyle değişir, 10 sn içinde gelmezse "Gönderilemedi" olarak işaretlenir.
  const pendingSends = new Map();
  const SEND_TIMEOUT = 10000;

  function markFailed(nonce) {
    const waiting = pendingSends.get(nonce);
    if (!waiting) return;
    pendingSends.delete(nonce);
    clearTimeout(waiting.timer);
    const item = waiting.item;
    item.pending = false;
    item.failed = true;
    const node = document.querySelector('[data-nonce="' + nonce + '"]');
    if (!node) return;
    if (item.channel === "room") {
      node.classList.remove("is-pending");
      node.classList.add("is-failed");
      node.title = "Gönderilemedi";
    } else if (item.channel === channel) {
      appendChannelLine(item, node);
    }
  }

  function isCommandText(text) {
    return /^[/!][\wçğıöşüÇĞİÖŞÜ-]+/.test(String(text || "").trim());
  }

  function dropPending(nonce) {
    const waiting = pendingSends.get(nonce);
    if (!waiting) return;
    pendingSends.delete(nonce);
    clearTimeout(waiting.timer);
    const item = waiting.item;
    if (item && item.mid) forget(item.channel, item.mid);
    const rows = history.get(item && item.channel) || [];
    history.set(item && item.channel, rows.filter((row) => row.nonce !== nonce));
    const node = document.querySelector('[data-nonce="' + nonce + '"]');
    if (node) node.remove();
  }

  function say(target, text, agent, agentName, attachments) {
    const typed = !agent && window.bcdChatPrefs ? window.bcdChatPrefs.transform(String(text || "")) : text;
    const clean = String(typed || "").trim();
    const files = Array.isArray(attachments) ? attachments : [];
    if (!clean && !files.length) return false;
    const sendOk = !window.bcdChannelPerm || window.bcdChannelPerm(target, "send");
    if (!agent && !sendOk && (files.length || !isCommandText(clean))) {
      toast("Bu kanalda yalnız bot komutları kullanılabilir.", "error");
      return false;
    }
    if (!agent && files.length && window.bcdChannelPerm && !window.bcdChannelPerm(target, "attach")) {
      toast("Bu kanalda dosya ekleme izniniz yok.", "error");
      return false;
    }
    if (!agent && window.bcdChannelOverwrite && window.bcdChannelOverwrite(target, "mention") === -1 && /@(everyone|here)\b/i.test(clean)) {
      toast("Bu kanalda @everyone ve @here kullanamazsınız.", "error");
      return false;
    }
    const message = {
      type: "chat",
      channel: target,
      text: clean,
      agent: Boolean(agent),
      name: agentName || "",
      attachments: files
    };
    const reply = !agent && replyTarget && replyTarget.channel === target ? replyTarget : null;
    if (reply) {
      message.reply_to = reply.mid;
      replyTarget = null;
      paintReplyBar();
    }
    if (agent) {
      send(message);
      return true;
    }
    const nonce = "n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    message.nonce = nonce;
    const who = profile();
    const item = {
      channel: target, id: selfId, name: who.name || "Ben", text: clean || (files.length ? "📎 " + files.length + " dosya" : ""),
      at: new Date().toISOString(), user: accountUser, pending: true, nonce, files,
      style: who.style || stylePayload(who),
    };
    if (reply) item.reply_to = { mid: reply.mid, name: reply.name, user: reply.user, text: reply.text };
    remember(item);
    appendChat(Object.assign({}, item));
    const open = socket && socket.readyState === WebSocket.OPEN;
    pendingSends.set(nonce, { item, timer: window.setTimeout(() => markFailed(nonce), open ? SEND_TIMEOUT : 0) });
    if (open) send(message);
    return true;
  }

  // ---- Ekler: seçme, yapıştırma, önizleme, yükleme ----
  const ATTACH_MAX = 4;
  const ATTACH_BYTES = 10 * 1024 * 1024;
  // Dosya sınırı sunucunun takviye seviyesine göre (25 / 25 / 50 / 100 MB); sunucu da aynı sınırı uygular.
  function activeCommunityId() { return channel && channel !== "room" ? (String(channel).includes(":") ? String(channel).split(":")[0] : "bcd") : ""; }
  function attachLimit() {
    const id = activeCommunityId();
    return id && window.bcdCommunities && window.bcdCommunities.uploadLimit ? window.bcdCommunities.uploadLimit(id) : ATTACH_BYTES;
  }
  function uploadQuery() {
    const id = activeCommunityId();
    return id ? "?community=" + encodeURIComponent(id) : "";
  }
  const pendingFiles = [];

  function paintTray() {
    const tray = document.getElementById("attach-tray");
    if (!tray) return;
    tray.replaceChildren();
    tray.hidden = !pendingFiles.length;
    pendingFiles.forEach((entry) => {
      const chip = document.createElement("div");
      chip.className = "attach-chip is-" + entry.state;
      if (entry.preview) {
        const img = document.createElement("img");
        img.src = entry.preview;
        img.alt = "";
        chip.append(img);
      } else {
        const icon = document.createElement("span");
        icon.className = "att-file-icon";
        icon.textContent = (entry.file.name.split(".").pop() || "dosya").slice(0, 4).toUpperCase();
        chip.append(icon);
      }
      const label = document.createElement("span");
      label.className = "attach-chip-name";
      label.textContent = entry.state === "error" ? entry.error : entry.file.name;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "attach-chip-remove";
      remove.setAttribute("aria-label", entry.file.name + " ekini kaldır");
      remove.textContent = "×";
      remove.addEventListener("click", () => dropPending(entry));
      chip.append(label, remove);
      tray.append(chip);
    });
  }

  function dropPending(entry) {
    const index = pendingFiles.indexOf(entry);
    if (index >= 0) pendingFiles.splice(index, 1);
    if (entry.preview) URL.revokeObjectURL(entry.preview);
    if (entry.abort) entry.abort.abort();
    paintTray();
  }

  async function uploadPending(entry) {
    const form = new FormData();
    form.append("file", entry.file, entry.file.name);
    entry.abort = new AbortController();
    try {
      const response = await fetch("/api/attachments" + uploadQuery(), { method: "POST", body: form, credentials: "same-origin", signal: entry.abort.signal });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.detail || "Yüklenemedi.");
      entry.uploaded = body;
      entry.state = "ready";
    } catch (error) {
      if (error && error.name === "AbortError") return;
      entry.state = "error";
      entry.error = (error && error.message) || "Yüklenemedi.";
    }
    paintTray();
  }

  function addFiles(list) {
    Array.from(list || []).forEach((file) => {
      if (pendingFiles.length >= ATTACH_MAX) {
        note("Bir mesaja en fazla " + ATTACH_MAX + " dosya eklenebilir.");
        return;
      }
      const entry = { file, state: "uploading", preview: "", uploaded: null, error: "" };
      if (file.size > attachLimit()) {
        entry.state = "error";
        entry.error = Math.round(attachLimit() / 1048576) + " MB sınırını aşıyor";
      } else if (/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
        entry.preview = URL.createObjectURL(file);
      }
      pendingFiles.push(entry);
      if (entry.state === "uploading") uploadPending(entry);
    });
    paintTray();
  }

  function takeReadyAttachments() {
    if (pendingFiles.some((entry) => entry.state === "uploading")) return null;
    const ids = pendingFiles.filter((entry) => entry.state === "ready").map((entry) => entry.uploaded.id);
    pendingFiles.slice().forEach(dropPending);
    return ids;
  }

  async function askMention(item) {
    if (typeof window.askChannel !== "function") return;
    const folded = item.text.toLocaleLowerCase("tr");
    const rule = MENTIONS.find(([token]) => folded.includes(token));
    const prompt = (rule ? rule[1] : "") + item.text;
    let answer = "";
    try {
      answer = await window.askChannel(prompt);
    } catch (error) {
      answer = "";
    }
    if (!answer) return;
    say(item.channel, answer, true, "Yönetici");
  }

  function textAccessHint(key) {
    if (window.bcdChannelPerm && !window.bcdChannelPerm(key, "view")) return "Bu metin kanalına erişim yetkiniz yok.";
    const text = String(key || "");
    let row = null;
    if (text.includes(":")) {
      const detail = window.bcdCommunityDetail ? window.bcdCommunityDetail(text.split(":")[0]) : null;
      row = detail && (detail.channels || []).find((item) => item.key === text);
    } else {
      row = catalog.find((item) => item.name === text);
    }
    if (!row) return "";
    const canManage = Boolean(window.bcdCanManageChannels && window.bcdCanManageChannels());
    const myRole = window.bcdMyRoleId ? String(window.bcdMyRoleId() || "") : "";
    const roles = Array.isArray(row.allowed_roles) ? row.allowed_roles : [];
    if (roles.length && !canManage && myRole !== "owner" && !roles.includes(myRole)) {
      return "Bu metin kanalına erişim yetkiniz yok.";
    }
    if (row.is_locked && !canManage && myRole !== "owner") {
      return "Bu metin kanalı şu an kilitli.";
    }
    return "";
  }

  function openChannel(name, userNavigation = true) {
    stopTyping();
    const asked = String(name || "genel");
    const wanted = /^((c-[a-f0-9]{10}):)?[a-z0-9][a-z0-9-]{0,31}$/.test(asked) ? asked : "genel";
    const blocked = textAccessHint(wanted);
    if (blocked && userNavigation) {
      toast(blocked, "error");
      return;
    }
    channel = wanted;
    if (replyTarget && replyTarget.channel !== channel) { replyTarget = null; paintReplyBar(); }
    paintChannelHeader();
    paintTyping();
    // Sesli sohbet arka planda sürerken metin kanalı ana ekranı tamamen kaplar; sesli sahnenin
    // yanındaki sohbet çekmecesi yalnız sahnedeki "Sohbeti göster" butonuyla açılır.
    document.body.classList.remove("chat-open");
    if (window.showView) window.showView("channels");
    paintChannelNav();
    markRead(channel);
    // Metin kanalına ya da başka sunucuya geçmek sesli odadaki kamera / ekran paylaşımı / YouTube'u
    // kapatmaz; bunlar yalnız açıkça durdurulunca, sesli odadan ayrılınca veya uygulama kapanınca biter.
    window.dispatchEvent(new CustomEvent("bcd:channel-opened", { detail: { channel } }));
    shownFrom.delete(channel);
    renderChannel(channel);
    syncChannel(channel, !history.has(channel));
    refreshPinnedMarks();
    if (window.bcdChannelTools && window.bcdChannelTools.refreshNotify) window.bcdChannelTools.refreshNotify();
    if (window.bcdChannelTools && window.bcdChannelTools.bind) window.bcdChannelTools.bind();
  }

  // ---- Sabitlenen mesaj rozetleri + sağ tık menüsü ----
  const pinnedCache = new Map(); // channel -> Set(mid)
  let msgCtxMenu = null;

  function closeMsgCtxMenu() {
    if (msgCtxMenu) msgCtxMenu.remove();
    msgCtxMenu = null;
  }

  function validPinId(value) {
    const mid = String(value == null ? "" : value).trim();
    if (!mid || mid === "null" || mid === "undefined" || mid === "none") return "";
    return mid;
  }

  function pinIdsFromRows(rows) {
    const set = new Set();
    (Array.isArray(rows) ? rows : []).forEach((row) => {
      const mid = validPinId(row && (row.mid || row.id || row.message_id));
      if (mid) set.add(mid);
    });
    return set;
  }

  function scrubLocalPins() {
    try {
      const map = JSON.parse(localStorage.getItem("bcd-pins") || "{}");
      let changed = false;
      Object.keys(map).forEach((key) => {
        const before = Array.isArray(map[key]) ? map[key] : [];
        const after = before.filter((row) => validPinId(row && (row.mid || row.id || row.message_id)));
        if (after.length !== before.length) changed = true;
        map[key] = after;
      });
      if (changed) localStorage.setItem("bcd-pins", JSON.stringify(map));
      return map;
    } catch (_) {
      return {};
    }
  }

  async function loadPinnedMids(channelKey) {
    const key = channelKey || channel;
    try {
      const res = await fetch("/api/channel-meta/" + encodeURIComponent(key) + "/pins", { credentials: "same-origin" });
      const body = await res.json().catch(() => ({}));
      const set = pinIdsFromRows(body.pins || []);
      pinnedCache.set(key, set);
      // localStorage'ı da temiz geçerli id'lerle senkronla
      try {
        const map = scrubLocalPins();
        map[key] = (body.pins || []).filter((row) => validPinId(row && (row.mid || row.id)));
        localStorage.setItem("bcd-pins", JSON.stringify(map));
      } catch (_) { /* yok */ }
      return set;
    } catch (_) {
      const map = scrubLocalPins();
      const set = pinIdsFromRows(map[key] || []);
      pinnedCache.set(key, set);
      return set;
    }
  }

  function applyPinnedMarks(channelKey, mids) {
    const key = channelKey || channel;
    const set = mids || pinnedCache.get(key) || new Set();
    document.querySelectorAll("#channel-log .msg").forEach((row) => {
      const mid = validPinId(row.dataset.mid || row.getAttribute("data-mid"));
      const isPinned = Boolean(mid) && set.has(mid);
      row.classList.toggle("is-pinned", isPinned);
      const badge = row.querySelector(".msg-pin-badge");
      if (badge) {
        badge.hidden = !isPinned;
        badge.style.display = isPinned ? "" : "none";
        badge.setAttribute("aria-hidden", isPinned ? "false" : "true");
      }
    });
    if (window.lucide && window.lucide.createIcons) {
      try { window.lucide.createIcons({ attrs: { "stroke-width": 2 }, nameAttr: "data-lucide" }); } catch (_) { /* yok */ }
    }
  }

  async function refreshPinnedMarks() {
    const set = await loadPinnedMids(channel);
    applyPinnedMarks(channel, set);
  }
  window.bcdRefreshPins = refreshPinnedMarks;

  function absorbMessagePins(payload) {
    const key = String((payload && payload.channel) || "").trim();
    if (!key) return;
    const set = pinIdsFromRows((payload && payload.pins) || []);
    pinnedCache.set(key, set);
    try {
      const map = scrubLocalPins();
      map[key] = ((payload && payload.pins) || []).filter((row) => validPinId(row && (row.mid || row.id)));
      localStorage.setItem("bcd-pins", JSON.stringify(map));
    } catch (_) { /* yok */ }
    if (key === channel) applyPinnedMarks(key, set);
  }
  window.addEventListener("bcd:message-pins", (event) => {
    absorbMessagePins(event.detail || {});
  });

  document.addEventListener("contextmenu", (event) => {
    const row = event.target.closest && event.target.closest("#channel-log .msg[data-mid]");
    if (!row) return;
    event.preventDefault();
    closeMsgCtxMenu();
    const mid = validPinId(row.dataset.mid);
    if (!mid) return;
    const name = row.dataset.name || "";
    const text = (row.querySelector(".msg-text") || {}).textContent || "";
    const menu = document.createElement("div");
    menu.className = "msg-ctx-menu";
    menu.setAttribute("role", "menu");
    const pinBtn = document.createElement("button");
    pinBtn.type = "button";
    const pinned = (pinnedCache.get(channel) || new Set()).has(mid);
    pinBtn.textContent = pinned ? "Sabitlemeyi Kaldır" : "Mesajı Sabitle";
    if (window.bcdChannelPerm && !window.bcdChannelPerm(channel, "pin")) pinBtn.hidden = true;
    pinBtn.addEventListener("click", async () => {
      closeMsgCtxMenu();
      if (window.bcdChannelPerm && !window.bcdChannelPerm(channel, "pin")) {
        toast("Bu kanalda mesaj sabitleme izniniz yok.", "error");
        return;
      }
      if (window.bcdPinMessage) {
        await window.bcdPinMessage({ mid, text, name, channel, at: "" });
      }
      refreshPinnedMarks();
    });
    menu.appendChild(pinBtn);
    document.body.appendChild(menu);
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1;
    const width = menu.offsetWidth || 200;
    const height = menu.offsetHeight || 40;
    menu.style.left = Math.max(8, Math.min(event.clientX / z, window.innerWidth / z - width - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(event.clientY / z, window.innerHeight / z - height - 8)) + "px";
    msgCtxMenu = menu;
    window.dispatchEvent(new CustomEvent("bcd:message-menu", {
      detail: {
        menu,
        msg: { mid, text, name, channel },
        close: closeMsgCtxMenu,
      },
    }));
  });
  document.addEventListener("pointerdown", (event) => {
    if (msgCtxMenu && !msgCtxMenu.contains(event.target)) closeMsgCtxMenu();
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMsgCtxMenu();
  });

  function paintChannelNav() {
    document.querySelectorAll("[data-channel-nav]").forEach((button) => {
      const on = button.dataset.channelNav === channel;
      button.classList.toggle("is-on", on);
      button.classList.toggle("is-channel-locked", button.dataset.channelLocked === "1");
      const kind = button.dataset.channelKind || (button.dataset.voiceNav ? "voice" : "text");
      const key = button.dataset.channelNav || button.dataset.voiceNav || "";
      ensureChannelIcon(button, kind === "voice" ? "voice" : "text", channelMetaOf(key));
    });
    document.querySelectorAll("#pane-team .nav-btn[data-voice-nav], #nav-office").forEach((button) => {
      const key = button.dataset.voiceNav || (button.id === "nav-office" ? "room" : "");
      ensureChannelIcon(button, "voice", channelMetaOf(key));
      button.classList.toggle("is-channel-locked", button.dataset.channelLocked === "1");
    });
  }

  function paintStageTitle() {
    const title = document.getElementById("stage-title");
    if (title) title.textContent = voiceLabel;
  }

  function voiceAccessHint(key) {
    if (window.bcdChannelPerm && !window.bcdChannelPerm(key, "view")) return "Bu sesli odaya erişim yetkiniz yok.";
    const text = String(key || "");
    let row = null;
    if (text.includes(":")) {
      const detail = window.bcdCommunityDetail ? window.bcdCommunityDetail(text.split(":")[0]) : null;
      row = detail && (detail.channels || []).find((item) => item.key === text);
    } else {
      row = catalog.find((item) => item.name === text);
    }
    if (!row) return "";
    const canManage = Boolean(window.bcdCanManageChannels && window.bcdCanManageChannels());
    const myRole = window.bcdMyRoleId ? String(window.bcdMyRoleId() || "") : "";
    const roles = Array.isArray(row.allowed_roles) ? row.allowed_roles : [];
    if (roles.length && !canManage && myRole !== "owner" && !roles.includes(myRole)) {
      return "Bu sesli odaya erişim yetkiniz yok.";
    }
    if (row.is_locked && !canManage && myRole !== "owner") {
      return "Bu sesli oda şu an kilitli";
    }
    const limit = Number(row.max_users) || 0;
    if (limit > 0 && !canManage && myRole !== "owner") {
      let count = 0;
      peers.forEach((peer) => {
        if (peer.voice && (peer.voiceChannel || "room") === text) count += 1;
      });
      if (voiceOn && voiceChannel === text) count += 1;
      if (count >= limit && voiceChannel !== text) return "Bu sesli oda dolu (" + limit + " kişi limiti).";
    }
    return "";
  }

  async function joinVoice(target, label) {
    let wanted = typeof target === "string" && target ? target : "room";
    let wantedLabel = typeof label === "string" && label ? label : channelLabel(wanted);
    const meta = channelMetaOf(wanted);
    if (meta && meta.is_temp_generator) {
      try {
        const community = wanted.includes(":") ? wanted.split(":")[0] : "bcd";
        const name = wanted.includes(":") ? wanted.split(":")[1] : wanted;
        const path = community !== "bcd"
          ? "/api/communities/" + encodeURIComponent(community) + "/channels/" + encodeURIComponent(name) + "/spawn-temp"
          : "/api/channels/" + encodeURIComponent(name) + "/spawn-temp";
        const response = await fetch(path, { method: "POST", credentials: "same-origin" });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.detail || "Özel oda oluşturulamadı.");
        if (body.key || body.name) {
          if (window.rememberOfficeChannel) window.rememberOfficeChannel(body);
          if (community !== "bcd" && window.bcdCommunities) await window.bcdCommunities.refresh();
          wanted = body.key || body.name;
          wantedLabel = body.label || wantedLabel;
        }
      } catch (error) {
        toast(error.message || "Özel oda oluşturulamadı.", "error");
        return;
      }
    }
    const blocked = voiceAccessHint(wanted);
    if (blocked && wanted !== voiceChannel) {
      const msg = /kilit/i.test(blocked) ? "🔒 " + blocked : blocked;
      note(msg);
      toast(msg, "error");
      return;
    }
    if (voiceOn && wanted !== voiceChannel) {
      stopOwnMedia("Kanal değişti: kamera ve ekran paylaşımı kapatıldı.");
      // Başka bir sesli kanala geçiş: eski odadaki bağlantılar kapanır.
      voiceRevert = { channel: voiceChannel, label: voiceLabel };
      window.setTimeout(() => { voiceRevert = null; }, 4000);
      resetVoiceLinks();
      voiceChannel = wanted;
      voiceLabel = wantedLabel;
      lastVoiceState = "";
      sendVoiceState();
      peers.forEach((peer) => maybeOffer(peer));
      paintStageTitle();
      paintRoster();
      note("Sesli kanal: " + voiceLabel);
      syncOffice();
      voiceCue("join");
    }
    if (voiceOn) {
      showVoiceSurface();
      return;
    }
    voiceChannel = wanted;
    voiceLabel = wantedLabel;
    paintStageTitle();
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      note("Sesli görüşme için localhost veya Tailscale HTTPS/Serve adresi gerekir.");
      showVoiceSurface();
      return;
    }
    try {
      const audioPrefs = window.bcdMediaPrefs ? window.bcdMediaPrefs.audio() : true;
      const raw = await navigator.mediaDevices.getUserMedia({ audio: audioPrefs, video: false });
      localStream = window.bcdMediaPrefs && window.bcdMediaPrefs.process ? window.bcdMediaPrefs.process(raw) : raw;
      // Bas Konuş: mikrofon kapalı başlar, atanan tuş basılıyken açılır.
      if (window.bcdMediaPrefs && window.bcdMediaPrefs.pushToTalk && window.bcdMediaPrefs.pushToTalk()) micMuted = true;
      applyMicState();
    } catch (error) {
      note("Mikrofon izni verilmedi.");
      toast(error && error.name === "NotFoundError" ? "Mikrofon bulunamadı; bir mikrofon bağlayıp tekrar deneyin." : "Mikrofon izni verilmedi; tarayıcı / sistem ayarlarından izin verin.", "error");
      showVoiceSurface();
      return;
    }
    voiceOn = true;
    mixer();
    voiceCue("join");
    const button = document.getElementById("room-join");
    if (button) button.setAttribute("aria-pressed", "true");
    document.getElementById("room-mic").disabled = false;
    paintDevices();
    peers.forEach((peer) => maybeOffer(peer));
    watchSpeaking();
    paintVoiceStrip();
    paintRoster();
    note(isDmVoice(voiceChannel) ? "Doğrudan mesaj aramasındasınız." : "Sesli odadasınız.");
    syncOffice();
    paintLegacyPreview();
    document.body.classList.add("voice-on");
    showVoiceSurface();
  }

  function leaveVoice() {
    const wasDm = isDmVoice(voiceChannel);
    if (voiceOn) voiceCue("leave");
    stopOwnMedia();
    // Sesli kanaldan ayrılınca masa oturumu ve oyun katmanı da sıfırlanır.
    if (typeof window.bcdGameLeave === "function") window.bcdGameLeave();
    voiceOn = false;
    if (stopSpeakingWatch) stopSpeakingWatch();
    speaking = false;
    window.officeSpeaking = false;
    if (localStream) {
      localStream.getTracks().forEach((track) => track.stop());
      localStream = null;
    }
    resetVoiceLinks();
    const button = document.getElementById("room-join");
    if (button) button.setAttribute("aria-pressed", "false");
    paintDevices();
    paintVoiceStrip();
    paintRoster();
    note(wasDm ? "Arama sonlandırıldı." : "Sesli odadan ayrıldınız.");
    document.body.classList.remove("voice-on");
    syncOffice();
    paintLegacyPreview();
    if (window.releaseOfficeMedia) window.releaseOfficeMedia();
    dmCallMode = "normal";
    paintDmCallPanel();
    // DM aramasından çıkınca sohbet ekranında kal; kanal aramasında sesli sahneye dön.
    if (!wasDm && window.showView) window.showView("voice");
  }

  let toggleToneCtx = null;
  function playToggleTone(isMuted) {
    if (window.bcdSounds) { window.bcdSounds.play(isMuted ? "mic-off" : "mic-on"); return; }
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!toggleToneCtx) toggleToneCtx = new Ctx();
      if (toggleToneCtx.state === "suspended") toggleToneCtx.resume();
      const now = toggleToneCtx.currentTime;
      const notes = isMuted ? [520, 390] : [390, 540];
      notes.forEach((freq, index) => {
        const osc = toggleToneCtx.createOscillator();
        const gain = toggleToneCtx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        const start = now + index * 0.09;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.08, start + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.09);
        osc.connect(gain);
        gain.connect(toggleToneCtx.destination);
        osc.start(start);
        osc.stop(start + 0.1);
      });
    } catch (error) {
      /* ses yoksa sessiz kal */
    }
  }

  // Mikrofon butonu yalnız mikrofonu açar / kapatır. Kulaklık kapalıyken mic'e basmak
  // kulaklığı da açar (aksi halde duyulmayan bir "açık mic" durumu kalır).
  async function toggleMic(event) {
    if (event && event.stopPropagation) event.stopPropagation();
    if (forcedBlock()) return;
    if (deaf) {
      deaf = false;
      micMuted = false;
      playToggleTone(false);
      applyDeafState();
      applyMicState();
      paintDevices();
      return;
    }
    if (!localStream) {
      micMuted = !micMuted;
      playToggleTone(micMuted);
      paintDevices();
      return;
    }
    if (!localStream.getAudioTracks().length) return;
    micMuted = !micMuted;
    playToggleTone(micMuted);
    applyMicState();
    paintDevices();
  }

  function paintAudio(button, muted, onLabel, offLabel, kind) {
    if (!button) return;
    button.classList.toggle("is-muted", muted);
    button.classList.toggle("is-live", !muted && voiceOn);
    button.setAttribute("aria-pressed", muted ? "false" : "true");
    button.setAttribute("aria-label", muted ? offLabel : onLabel);
    button.title = muted ? offLabel : onLabel;
    const on = kind === "ear" ? ICON_EAR : ICON_MIC;
    const off = kind === "ear" ? ICON_EAR_OFF : ICON_MIC_OFF;
    button.innerHTML = muted ? off : on;
  }

  function sendVoiceState() {
    const state = { type: "voice", voice: voiceOn, channel: voiceOn ? voiceChannel : "", muted: localMuted(), deaf: deaf, speaking: voiceOn && speaking && !localMuted(), camera: Boolean(cameraTrack) };
    const blob = JSON.stringify(state);
    // Müzik Botu sesli kanal / kulaklık değişimini izler (static/music.js).
    window.dispatchEvent(new CustomEvent("bcd:voice"));
    if (blob === lastVoiceState || !socket || socket.readyState !== WebSocket.OPEN) return;
    lastVoiceState = blob;
    send(state);
  }

  function paintDevices() {
    // Kulaklık kapalıysa mic butonu da kapalı görünür.
    const shownMute = micMuted || deaf;
    ["room-mic", "meet-mic", "stage-mic"].forEach((id) => paintAudio(document.getElementById(id), shownMute, "Mikrofon Açık", "Mikrofon Kapalı", "mic"));
    ["dock-deafen", "meet-deafen", "stage-deafen"].forEach((id) => paintAudio(document.getElementById(id), deaf, "Kulaklık Açık", "Kulaklık Kapalı", "ear"));
    const chipMic = document.getElementById("chip-mic");
    const chipDeaf = document.getElementById("chip-deaf");
    if (chipMic) chipMic.classList.toggle("is-muted", shownMute);
    if (chipDeaf) chipDeaf.classList.toggle("is-muted", deaf);
    if (window.syncOfficeDevices) window.syncOfficeDevices({ muted: localMuted() });
    sendVoiceState();
    paintRoster();
    paintDmCallControls();
  }

  function toggleDeafen(event) {
    if (event && event.stopPropagation) event.stopPropagation();
    if (forcedDeaf) { forcedBlock(); return; }
    deaf = !deaf;
    // Kulaklık kapanınca mikrofon da kapanır; açılınca mic tercihi korunur (kapalı kalabilir).
    if (deaf) micMuted = true;
    playToggleTone(deaf);
    applyDeafState();
    applyMicState();
    paintDevices();
  }

  // ---- Kamera ----
  // Kamera izi ses akışına (localStream) eklenir; karşı taraf aynı akıştan gelen görüntüyü kamera,
  // ayrı akıştan geleni ekran paylaşımı sayar. Görüntü katılımcı kartında, baş harf yerine gösterilir.
  let cameraTrack = null;
  let cameraStream = null;
  const remoteCams = new Map();
  const tileVideos = new Map();

  // ---- Kaynak optimizasyonu: Opus DTX/FEC, H.264/VP9 önceliği, bitrate sınırları ----
  const AUDIO_MAX_BPS = 48000;      // konuşma için 32-48 kbps
  const CAMERA_MAX_BPS = 500000;    // 640x480@24 kamera
  const SHARE_MAX_BPS = 2000000;    // ekran paylaşımı 1.5-2 Mbps

  function cameraTrack0Hint(track) {
    if (track && "contentHint" in track) track.contentHint = "motion";
  }

  // Opus fmtp: DTX (sessizlikte paket yok), in-band FEC, mono, 40 kbps ortalama, 20 ms paket.
  function tuneOpusSdp(sdp) {
    if (!sdp) return sdp;
    const match = sdp.match(/a=rtpmap:(\d+) opus\/48000/i);
    if (!match) return sdp;
    const pt = match[1];
    const wanted = "usedtx=1;useinbandfec=1;stereo=0;sprop-stereo=0;maxaveragebitrate=40000;ptime=20;minptime=10";
    const re = new RegExp("a=fmtp:" + pt + " ([^\\r\\n]*)");
    if (re.test(sdp)) {
      return sdp.replace(re, (all, params) => {
        const kept = params.split(";").filter((item) => item && !/^(usedtx|useinbandfec|stereo|sprop-stereo|maxaveragebitrate|ptime|minptime)=/.test(item.trim()));
        return "a=fmtp:" + pt + " " + kept.concat(wanted.split(";")).join(";");
      });
    }
    return sdp.replace(new RegExp("(a=rtpmap:" + pt + " opus/48000[^\\r\\n]*)"), "$1\r\na=fmtp:" + pt + " " + wanted);
  }

  // Video kodek sırası: donanım hızlandırma dostu H.264 ve VP9 öne, VP8 sonra, RTX/RED/FEC en sonda.
  function preferVideoCodecs(pc) {
    try {
      if (!window.RTCRtpReceiver || !RTCRtpReceiver.getCapabilities) return;
      const caps = RTCRtpReceiver.getCapabilities("video");
      if (!caps || !caps.codecs) return;
      const rank = (codec) => {
        const mime = codec.mimeType.toLowerCase();
        if (mime === "video/h264") return 0;
        if (mime === "video/vp9") return 1;
        if (mime === "video/vp8") return 2;
        if (mime === "video/av1") return 3;
        return 4;
      };
      const sorted = caps.codecs.slice().sort((a, b) => rank(a) - rank(b));
      pc.getTransceivers().forEach((tr) => {
        const kind = (tr.sender && tr.sender.track && tr.sender.track.kind) || (tr.receiver && tr.receiver.track && tr.receiver.track.kind);
        if (kind === "video" && tr.setCodecPreferences) {
          try { tr.setCodecPreferences(sorted); } catch (error) { /* tarayıcı desteklemiyor */ }
        }
      });
    } catch (error) { /* tercih isteğe bağlı */ }
  }

  // Topluluk sesli kanalında ses / yayın kalitesi sunucunun takviye seviyesine bağlıdır (64-384 kbps, 480p-1080p).
  function voiceCaps() {
    const base = { audio: AUDIO_MAX_BPS, share: SHARE_MAX_BPS, fps: 30 };
    if (!voiceOn || isDmVoice(voiceChannel) || voiceChannel === "room" || !window.bcdCommunities || !window.bcdCommunities.perks) return base;
    const perks = window.bcdCommunities.perks(voiceChannel.includes(":") ? voiceChannel.split(":")[0] : "bcd");
    if (!perks) return base;
    return { audio: (perks.audio_kbps || 64) * 1000, share: (perks.share_kbps || 1500) * 1000, fps: perks.fps || 30 };
  }

  // RTCRtpSender.setParameters: ses / kamera / ekran için bitrate tavanı.
  function applySenderParams(pc) {
    if (!pc) return;
    pc.getSenders().forEach((sender) => {
      const track = sender.track;
      if (!track) return;
      const params = sender.getParameters();
      if (!params.encodings || !params.encodings.length) params.encodings = [{}];
      const enc = params.encodings[0];
      const caps = voiceCaps();
      if (track.kind === "audio") {
        enc.maxBitrate = caps.audio;
        enc.priority = "high";
      } else {
        const isCamera = track === cameraTrack;
        enc.maxBitrate = isCamera ? CAMERA_MAX_BPS : caps.share;
        if (isCamera) {
          enc.maxFramerate = 24;
          params.degradationPreference = "balanced";
        } else {
          enc.maxFramerate = caps.fps;
          params.degradationPreference = "maintain-framerate";
          if ("contentHint" in track) track.contentHint = "motion";
        }
      }
      sender.setParameters(params).catch(() => { /* müzakere bitmeden uygulanamadı; sonraki turda denenir */ });
    });
  }

  async function createTunedOffer(pc) {
    preferVideoCodecs(pc);
    const offer = await pc.createOffer();
    await pc.setLocalDescription({ type: offer.type, sdp: tuneOpusSdp(offer.sdp) });
    applySenderParams(pc);
  }

  async function createTunedAnswer(pc) {
    preferVideoCodecs(pc);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription({ type: answer.type, sdp: tuneOpusSdp(answer.sdp) });
    applySenderParams(pc);
  }

  async function renegotiate(id, pc) {
    if (!pc || pc.signalingState !== "stable") return;
    try {
      await createTunedOffer(pc);
      send({ type: "signal", to: id, data: { sdp: pc.localDescription } });
    } catch (error) {
      /* eşzamanlı teklif: bir sonraki teklif tamamlar */
    }
  }

  function paintCameraButtons(on) {
    ["voice-camera", "stage-camera", "meet-camera"].forEach((id) => {
      const button = document.getElementById(id);
      if (!button) return;
      button.classList.toggle("is-on", on);
      const label = on ? "Kamerayı Kapat" : "Kamerayı Aç";
      button.setAttribute("aria-label", label);
      button.setAttribute("aria-pressed", on ? "true" : "false");
      if (button.dataset.tip) button.dataset.tip = label;
    });
  }

  // Ekran paylaşımı butonu: paylaşım sürüyorsa etkin görünür.
  function paintShareButtons() {
    const on = Boolean(shareStream && shareStream.getVideoTracks().some((track) => track.readyState === "live"));
    ["stage-share", "meet-share", "dm-call-share"].forEach((id) => {
      const button = document.getElementById(id);
      if (!button || button.classList.contains("is-on") === on) return;
      button.classList.toggle("is-on", on);
      const label = on ? "Ekran paylaşımını durdur" : "Ekran Paylaş";
      button.setAttribute("aria-label", label);
      button.setAttribute("aria-pressed", on ? "true" : "false");
      if (button.dataset.tip) button.dataset.tip = label;
    });
  }
  window.setInterval(paintShareButtons, 1000);
  // Bu butonlar paylaşım açılır penceresini açar (static/sharepop.js); başlat / durdur oradadır.
  window.bcdPaintShareButtons = paintShareButtons;

  function paintLegacyPreview() {
    // Sesli kanalda değilken kamera önizlemesi sahnenin tamamında gösterilir.
    const host = document.getElementById("stage-card");
    let preview = document.getElementById("camera-preview");
    const show = Boolean(cameraStream) && !voiceOn;
    if (!show) {
      if (preview) preview.remove();
      if (host) host.classList.remove("has-camera");
      return;
    }
    if (!preview && host) {
      preview = document.createElement("video");
      preview.id = "camera-preview";
      preview.autoplay = true;
      preview.muted = true;
      preview.playsInline = true;
      preview.className = "stage-cam";
      host.appendChild(preview);
    }
    if (preview && preview.srcObject !== cameraStream) preview.srcObject = cameraStream;
    if (host) host.classList.add("has-camera");
  }

  // Oda değişince, odadan çıkınca ya da metin kanalına geçince kamera ve ekran paylaşımı kapanır.
  function stopOwnMedia(reason) {
    let stopped = false;
    if (cameraTrack) {
      toggleCamera();
      stopped = true;
    }
    if (shareStream) {
      if (window.officeStopMyShare) window.officeStopMyShare();
      stopShareTracks("");
      stopped = true;
    }
    if (stopped && reason) note(reason);
  }
  window.bcdStopOwnMedia = stopOwnMedia;
  // Uygulama genelindeki medya oturumu: seçili sunucudan bağımsızdır (sunucu değişince sıfırlanmaz).
  window.bcdMediaState = () => ({
    activeVoiceRoomId: voiceOn ? voiceChannel : "",
    isScreenSharing: Boolean(shareStream),
    screenShareStream: shareStream,
    camera: Boolean(cameraTrack),
    youtubeState: window.officeYoutubeState ? window.officeYoutubeState() : null,
  });

  // Ekran paylaşımı ve kamera: topluluk sesli kanalında rolde "share_screen" yetkisi gerekir (sunucu da denetler).
  function mayShareMedia() {
    if (!voiceOn || isDmVoice(voiceChannel) || voiceChannel === "room") return true;
    const community = voiceChannel.includes(":") ? voiceChannel.split(":")[0] : "bcd";
    const allowed = !window.bcdCommunities || !window.bcdCommunities.canIn || window.bcdCommunities.canIn(community, "share_screen");
    if (!allowed) toast("Bu sunucuda ekran paylaşımı ve kamera yetkiniz yok.", "error");
    return allowed;
  }
  window.bcdMayShare = mayShareMedia;

  async function toggleCamera() {
    if (!cameraTrack && !mayShareMedia()) return;
    if (!window.isSecureContext || !navigator.mediaDevices) {
      note("Kamera için localhost veya Tailscale HTTPS/Serve adresi gerekir.");
      return;
    }
    if (cameraTrack) {
      const track = cameraTrack;
      cameraTrack = null;
      const oldCamera = cameraStream;
      cameraStream = null;
      tileVideos.forEach((entry, key) => {
        if (entry.stream === oldCamera) { entry.video.srcObject = null; tileVideos.delete(key); }
      });
      track.stop();
      if (localStream) localStream.removeTrack(track);
      pcs.forEach((pc, id) => {
        const sender = pc.getSenders().find((item) => item.track === track);
        if (sender) {
          try { pc.removeTrack(sender); } catch (error) { /* bağlantı kapanmış */ }
          renegotiate(id, pc);
        }
      });
      paintCameraButtons(false);
      paintLegacyPreview();
      sendVoiceState();
      paintRoster();
      return;
    }
    let video;
    try {
      video = await navigator.mediaDevices.getUserMedia({ video: window.bcdMediaPrefs ? window.bcdMediaPrefs.video() : { width: { ideal: 640, max: 640 }, height: { ideal: 480, max: 480 }, frameRate: { ideal: 24, max: 24 } }, audio: false });
    try { cameraTrack0Hint(video.getVideoTracks()[0]); } catch (error) { /* ipucu isteğe bağlı */ }
    } catch (error) {
      note("Kamera izni verilmedi.");
      toast(error && error.name === "NotFoundError" ? "Kamera bulunamadı." : "Kamera izni verilmedi; tarayıcı / sistem ayarlarından izin verin.", "error");
      return;
    }
    cameraTrack = video.getVideoTracks()[0];
    cameraStream = new MediaStream([cameraTrack]);
    if (!localStream) localStream = new MediaStream();
    localStream.addTrack(cameraTrack);
    pcs.forEach((pc, id) => {
      pc.addTrack(cameraTrack, localStream);
      renegotiate(id, pc);
    });
    paintCameraButtons(true);
    paintLegacyPreview();
    sendVoiceState();
    paintRoster();
  }

  function tileVideo(key, stream, local) {
    let entry = tileVideos.get(key);
    if (!entry || entry.stream !== stream) {
      const video = document.createElement("video");
      video.className = "tile-video";
      video.autoplay = true;
      video.playsInline = true;
      video.muted = true; // ses ayrı <audio> öğesinden gelir; kart yalnız görüntü
      video.srcObject = stream;
      entry = { video, stream };
      tileVideos.set(key, entry);
    }
    if (local) entry.video.dataset.local = "1";
    return entry.video;
  }

  function maybeOffer(peer) {
    if (!voiceOn || !peer || !peer.voice || peer.id === selfId) return;
    if ((peer.voiceChannel || "room") !== voiceChannel) return;
    // Bağlantı zaten varsa her durum güncellemesinde (konuşuyor, sessiz...) yeniden teklif gönderilmez.
    if (pcs.has(peer.id)) return;
    if (!selfId || selfId < peer.id) return;
    negotiate(peer.id, true);
  }

  async function ensurePc(id) {
    const existing = pcs.get(id);
    if (existing) return existing;
    const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
    pcs.set(id, pc);
    // Bağlantı koparsa (ağ değişimi, uyku) eski bağlantı atılır ve temiz bir bağlantı yeniden kurulur.
    pc.addEventListener("connectionstatechange", () => {
      if (pc.connectionState !== "failed" || pcs.get(id) !== pc) return;
      closePeer(id);
      window.setTimeout(() => {
        const peer = peers.get(id);
        if (peer && inMyVoiceRoom(id)) maybeOffer(peer);
      }, 1200);
    });
    applyMicState();
    if (localStream) localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
    if (shareStream) {
      const video = shareStream.getVideoTracks()[0];
      if (video) pc.addTrack(video, shareStream);
    }
    preferVideoCodecs(pc);
    pc.addEventListener("icecandidate", (event) => {
      if (event.candidate) send({ type: "signal", to: id, data: { candidate: event.candidate } });
    });
    pc.addEventListener("track", (event) => {
      // Odadan çıkmış / odada olmayan birinin akışı hiçbir şekilde oynatılmaz.
      if (!inMyVoiceRoom(id)) {
        closePeer(id);
        return;
      }
      const stream = event.streams[0] || new MediaStream([event.track]);
      if (event.track.kind === "video") {
        remoteVideoTracks.add(event.track);
        event.track.addEventListener("ended", () => remoteVideoTracks.delete(event.track));
        event.track.enabled = remoteMediaVisible();
        // Ekran/TV: displaySurface veya masaüstü etiketi → duvar. Ses+kamera aynı stream → kart.
        const settings = event.track.getSettings ? event.track.getSettings() : {};
        const surface = String(settings.displaySurface || "");
        const label = String(event.track.label || "");
        const isDisplayShare = surface === "monitor" || surface === "window" || surface === "browser"
          || /screen|window|web.?contents|bcd\s*tv|desktop/i.test(label);
        if (stream.getAudioTracks().length && !isDisplayShare) {
          remoteCams.set(id, stream);
          const repaint = () => paintRoster();
          event.track.addEventListener("ended", repaint);
          event.track.addEventListener("unmute", repaint);
          stream.addEventListener("removetrack", repaint);
          paintRoster();
          return;
        }
        // DM aramasında ekran paylaşımı kart gridinde; kanal/ofis paylaşımı duvarda.
        if (isDmVoice(voiceChannel)) {
          remoteShares.set(id, stream);
          const clear = () => {
            if (remoteShares.get(id) === stream) remoteShares.delete(id);
            paintRoster();
          };
          event.track.addEventListener("ended", clear);
          stream.addEventListener("removetrack", clear);
          paintRoster();
          return;
        }
        if (window.officeShowRemoteStream) window.officeShowRemoteStream(stream);
        // Bağlı olunan sesli kanaldaki paylaşım sohbet ekranındaki yayın panelinde de izlenebilir.
        if (window.bcdChatShare) window.bcdChatShare.voiceShare(stream, id);
        event.track.addEventListener("ended", () => {
          if (window.officeApplyMedia) window.officeApplyMedia({ mode: "default", playing: false });
          if (window.bcdChatShare) window.bcdChatShare.voiceShareEnded(id);
        });
        return;
      }
      let audio = document.getElementById("voice-" + id);
      if (!audio) {
        audio = document.createElement("audio");
        audio.id = "voice-" + id;
        audio.autoplay = true;
        audio.setAttribute("playsinline", "");
        document.body.appendChild(audio);
      }
      // Kulaklık kapalıyken odaya yeni gelen kişinin sesi de kapalı başlar.
      audio.muted = deaf;
      const sink = window.bcdMediaPrefs ? window.bcdMediaPrefs.output() : "";
      if (sink && audio.setSinkId) audio.setSinkId(sink).catch(() => {});
      if (audio.srcObject !== stream) audio.srcObject = stream;
      // Kişiye özel ses seviyesi / yerel susturma (varsayılan: %100, açık) ve oynatmayı başlatma.
      applyDeafState();
      playVoice(audio);
    });
    return pc;
  }

  async function negotiate(id, offer) {
    const pc = await ensurePc(id);
    if (!offer || pc.signalingState !== "stable") return;
    await createTunedOffer(pc);
    send({ type: "signal", to: id, data: { sdp: pc.localDescription } });
  }

  // Bir kişi benimle aynı sesli kanalda mı? Ses, kamera ve ekran paylaşımı yalnız bu durumda akar
  // (sunucu da sinyali yalnız aynı sesli kanaldakiler arasında iletir).
  function inMyVoiceRoom(id) {
    const peer = peers.get(id);
    return Boolean(voiceOn && peer && peer.voice && (peer.voiceChannel || "room") === voiceChannel);
  }

  async function onSignal(from, data) {
    if (!inMyVoiceRoom(from)) {
      if (pcs.has(from)) closePeer(from);
      return;
    }
    const pc = await ensurePc(from);
    if (data.sdp) {
      // Eşzamanlı teklif (iki taraf aynı anda kamera / paylaşım açtı): "kibar" taraf (kimliği büyük olan)
      // kendi teklifini geri alıp karşınınkini kabul eder, diğeri gelen teklifi yok sayar. Böylece
      // müzakere kilitlenip ses kesilmez.
      const collision = data.sdp.type === "offer" && pc.signalingState !== "stable";
      if (collision) {
        const polite = Boolean(selfId) && selfId > from;
        if (!polite) return;
        try { await pc.setLocalDescription({ type: "rollback" }); } catch (error) { /* geri alınacak teklif yok */ }
      }
      try {
        await pc.setRemoteDescription(data.sdp);
      } catch (error) {
        return;
      }
      const queued = iceQueues.get(from) || [];
      iceQueues.delete(from);
      for (const candidate of queued) {
        try { await pc.addIceCandidate(candidate); } catch (error) { /* aday geçersiz */ }
      }
      if (data.sdp.type === "offer" && pc.signalingState === "have-remote-offer") {
        try {
          await createTunedAnswer(pc);
          send({ type: "signal", to: from, data: { sdp: pc.localDescription } });
        } catch (error) {
          /* eşzamanlı teklif: bir sonraki teklif bağlantıyı tamamlar */
        }
      }
      return;
    }
    if (data.candidate) {
      if (!pc.remoteDescription) {
        const queued = iceQueues.get(from) || [];
        queued.push(data.candidate);
        iceQueues.set(from, queued);
        return;
      }
      try { await pc.addIceCandidate(data.candidate); } catch (error) { /* aday geçersiz */ }
    }
  }

  // ---- Görünmeyen uzak videoları duraklat (CPU / render tasarrufu) ----
  const remoteVideoTracks = new Set();
  const MEDIA_VIEWS = ["voice", "office", "channels", "dm"];

  function remoteMediaVisible() {
    if (document.hidden) return false;
    const view = document.body && document.body.dataset ? document.body.dataset.view : "";
    return !view || MEDIA_VIEWS.indexOf(view) !== -1;
  }

  function syncRemoteVideoVisibility() {
    const visible = remoteMediaVisible();
    remoteVideoTracks.forEach((track) => {
      if (track.readyState === "ended") remoteVideoTracks.delete(track);
      else track.enabled = visible;
    });
    tileVideos.forEach((entry) => {
      if (visible) entry.video.play().catch(() => {});
      else entry.video.pause();
    });
  }
  document.addEventListener("visibilitychange", syncRemoteVideoVisibility);
  if (window.MutationObserver && document.body) {
    new MutationObserver(syncRemoteVideoVisibility).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
  }

  // Bütün ses / görüntü bağlantılarını ve uzak <audio> öğelerini eksiksiz kapatır (oda çıkışı,
  // oda değişimi, yeniden bağlanma). Yeni girişte her şey temiz başlar.
  function resetVoiceLinks() {
    Array.from(pcs.keys()).forEach((id) => closePeer(id));
    remoteVideoTracks.clear();
    tileVideos.forEach((entry) => { entry.video.srcObject = null; });
    tileVideos.clear();
    if (mixContext && mixContext.state !== "closed") {
      voiceMix.clear();
      mixContext.close().catch(() => {});
      mixContext = null;
    }
    iceQueues.clear();
    remoteCams.clear();
    remoteShares.clear();
    document.querySelectorAll("audio[id^='voice-']").forEach((node) => {
      node.srcObject = null;
      node.remove();
    });
  }

  // Düzenli bakım: odada olmayan biriyle kalmış bağlantıyı ve bağlantısı kalmamış <audio> öğesini
  // (çift ses / yankı kaynağı) temizler.
  window.setInterval(() => {
    pcs.forEach((pc, id) => { if (!inMyVoiceRoom(id)) closePeer(id); });
    document.querySelectorAll("audio[id^='voice-']").forEach((node) => {
      if (!pcs.has(node.id.slice("voice-".length))) {
        node.srcObject = null;
        node.remove();
      }
    });
  }, 5000);

  function closePeer(id) {
    if (window.bcdChatShare && pcs.has(id)) window.bcdChatShare.voiceShareEnded(id);
    const pc = pcs.get(id);
    if (pc) {
      pc.getReceivers().forEach((receiver) => { if (receiver.track && receiver.track.kind === "video") remoteVideoTracks.delete(receiver.track); });
      pc.getSenders().forEach((sender) => { try { sender.replaceTrack(null).catch(() => {}); } catch (error) { /* kapalı */ } });
      pc.close();
    }
    pcs.delete(id);
    iceQueues.delete(id);
    remoteCams.delete(id);
    remoteShares.delete(id);
    const audio = document.getElementById("voice-" + id);
    if (audio) audio.remove();
    unrouteVoice(id);
  }

  // Kenar paneldeki paylaşım butonu: görünüme uygun paylaşım penceresi (static/sharepop.js).
  async function shareScreen() {
    if (window.openScreenPanel) window.openScreenPanel();
    else if (window.officeStartShare) await window.officeStartShare();
  }

  function stopShareTracks(reason) {
    if (!shareStream) return false;
    const stream = shareStream;
    shareStream = null;
    const video = stream.getVideoTracks()[0];
    pcs.forEach((pc, id) => {
      const sender = pc.getSenders().find((item) => item.track && item.track === video);
      if (sender) {
        try { pc.removeTrack(sender); } catch (error) { /* bağlantı kapanmış */ }
        renegotiate(id, pc);
      }
    });
    stream.getTracks().forEach((track) => track.stop());
    paintShareButtons();
    paintStage(voiceParticipants());
    paintDmCallPanel();
    if (reason) note(reason);
    return true;
  }

  // DM arama paneli: sesli kanallarla aynı WebRTC + Electron desktopCapturer (getDisplayMedia) yolu.
  async function toggleDmScreenShare() {
    if (!voiceOn || !isDmVoice(voiceChannel)) {
      note("Ekran paylaşımı için önce DM aramasında olun.");
      return;
    }
    if (shareStream && shareStream.getVideoTracks().some((track) => track.readyState === "live")) {
      stopShareTracks("Ekran paylaşımı durduruldu.");
      return;
    }
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      note("Ekran paylaşımı için güvenli bağlantı (HTTPS / Electron) gerekir.");
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
    } catch (error) {
      if (!(error && error.name === "AbortError")) {
        note("Ekran paylaşımı başlatılamadı.");
        toast(error && error.name === "NotAllowedError" ? "Ekran paylaşımı izni verilmedi." : "Ekran seçilemedi.", "error");
      }
      return;
    }
    const track = stream.getVideoTracks()[0];
    if (track) {
      track.addEventListener("ended", () => {
        if (shareStream === stream) stopShareTracks("Ekran paylaşımı durduruldu.");
      });
    }
    await attachShare(stream);
    paintShareButtons();
    paintDmCallControls();
    paintDmCallPanel();
  }
  window.bcdToggleDmScreenShare = toggleDmScreenShare;

  // Paylaşımı kesmeden başka ekran / pencere seçer: eski parça yenisiyle değiştirilir (replaceTrack).
  async function switchDmScreenShare() {
    if (!voiceOn || !isDmVoice(voiceChannel) || !shareStream) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) return;
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
    } catch (error) {
      if (!(error && error.name === "AbortError")) toast("Ekran seçilemedi.", "error");
      return; // vazgeçilirse mevcut paylaşım aynen sürer
    }
    const next = stream.getVideoTracks()[0];
    const old = shareStream;
    const oldTrack = old && old.getVideoTracks()[0];
    if (!next) { stream.getTracks().forEach((track) => track.stop()); return; }
    next.addEventListener("ended", () => {
      if (shareStream === stream) stopShareTracks("Ekran paylaşımı durduruldu.");
    });
    shareStream = stream;
    for (const pc of pcs.values()) {
      const sender = pc.getSenders().find((item) => item.track && oldTrack && item.track === oldTrack);
      if (sender) { try { await sender.replaceTrack(next); } catch (error) { /* bağlantı kapanmış */ } }
    }
    if (old) old.getTracks().forEach((track) => track.stop());
    paintShareButtons();
    paintStage(voiceParticipants());
    paintDmCallPanel();
  }
  window.bcdSwitchDmScreenShare = switchDmScreenShare;
  window.bcdLeaveVoice = () => leaveVoice();

  window.replaceOfficeMic = (stream) => {
    const track = stream && stream.getAudioTracks()[0];
    if (!track) return;
    if (!localStream) localStream = new MediaStream();
    localStream.getAudioTracks().forEach((old) => {
      old.stop();
      localStream.removeTrack(old);
    });
    localStream.addTrack(track);
    applyMicState();
    pcs.forEach((pc) => {
      const sender = pc.getSenders().find((item) => item.track && item.track.kind === "audio");
      if (sender) sender.replaceTrack(track);
      else pc.addTrack(track, localStream);
    });
    paintDevices();
  };
  window.joinVoice = joinVoice;
  window.bcdPushToTalk = (active) => {
    if (!voiceOn || !localStream || !localStream.getAudioTracks().length) return;
    const next = !active;
    if (micMuted === next) return;
    micMuted = next;
    applyMicState();
    paintDevices();
  };
  window.bcdVoiceState = () => ({ on: voiceOn, channel: voiceChannel, deaf: deaf });
  window.bcdVoicePeople = (target) => voiceParticipants(target).map((person) => ({
    name: person.name, speaking: person.speaking, muted: person.muted, avatar: person.avatar,
    id: person.self ? "" : person.id, localMuted: !person.self && volumePref(person.key).muted,
  }));

  async function attachShare(stream) {
    shareStream = stream;
    const video = stream && stream.getVideoTracks()[0];
    paintStage(voiceParticipants());
    paintDmCallPanel();
    if (!video) return;
    for (const id of peers.keys()) {
      // Yayın yalnız aynı sesli kanaldakilere gider; sesli kanalda olmayan kimse almaz.
      if (!id || id === selfId || !inMyVoiceRoom(id)) continue;
      const pc = await ensurePc(id);
      const sender = pc.getSenders().find((item) => item.track && item.track.kind === "video" && item.track !== cameraTrack);
      if (sender) await sender.replaceTrack(video);
      else pc.addTrack(video, stream);
      if (pc.signalingState === "stable") {
        await createTunedOffer(pc);
        send({ type: "signal", to: id, data: { sdp: pc.localDescription } });
      } else {
        applySenderParams(pc);
      }
    }
  }

  let stopSpeakingWatch = null;
  function watchSpeaking() {
    if (stopSpeakingWatch) stopSpeakingWatch();
    if (!localStream || typeof AudioContext === "undefined") return;
    const context = new AudioContext();
    const source = context.createMediaStreamSource(localStream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const bins = new Uint8Array(analyser.frequencyBinCount);
    let stopped = false;
    stopSpeakingWatch = () => {
      if (stopped) return;
      stopped = true;
      window.cancelAnimationFrame(analyserTick);
      analyserTick = 0;
      try { source.disconnect(); } catch (error) { /* zaten bağlı değil */ }
      if (context.state !== "closed") context.close().catch(() => {});
      stopSpeakingWatch = null;
    };
    const tick = () => {
      if (stopped) return;
      if (!voiceOn) {
        stopSpeakingWatch();
        return;
      }
      analyser.getByteFrequencyData(bins);
      const average = bins.reduce((sum, value) => sum + value, 0) / bins.length;
      const next = average > 18;
      if (next !== speaking) {
        speaking = next;
        window.officeSpeaking = next;
        const signal = document.getElementById("voice-signal");
        if (signal) signal.classList.toggle("is-live", next);
        if (window.paintOfficeBadge) window.paintOfficeBadge();
        sendVoiceState();
        paintRoster();
      }
      analyserTick = window.requestAnimationFrame(tick);
    };
    tick();
  }

  window.onOfficeReady = () => {
    publishPeers();
    if (selfPose && window.placeOfficeSelf) window.placeOfficeSelf(selfPose);
    if (roomMedia) applyRoomMedia(roomMedia);
  };
  window.onOfficePose = (pose) => send(Object.assign({ type: "pose" }, pose));
  // Oyun Odası bilgisayarı: oynanan mini oyunun canlı karesi aynı odadakilere gider.
  window.onOfficePcGame = (frame) => send(Object.assign({ type: "pc_game" }, frame));
  // Mini oyun rekor duyurusu: oda sohbetine kısa mesaj (office.js çağırır).
  window.bcdRoomSay = (text) => say("room", text);
  window.onOfficeControl = (payload) => {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
  };
  window.onOfficeMedia = (payload) => publishScreen(payload);
  window.rememberOfficeChannel = rememberChannel;
  window.publishOfficeScreen = publishScreen;
  window.setInterval(() => {
    if (socket && socket.readyState === WebSocket.OPEN) {
      send({ type: "ping", t: Date.now() });
      sampleRtcRtt().then(() => paintLatency());
      return;
    }
    lastWsRtt = null;
    lastRtcRtt = null;
    paintLatency();
    fetch(screenUrl(), { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { if (body) absorbScreen(body.office_screen_state); })
      .catch(() => {});
  }, 3000);
  if (!latencyTimer) {
    latencyTimer = window.setInterval(() => {
      if (!voiceOn) return;
      sampleRtcRtt().then(() => paintLatency());
    }, 4000);
  }
  window.onOfficeShare = (stream) => {
    if (!mayShareMedia()) {
      if (stream) stream.getTracks().forEach((track) => track.stop());
      return;
    }
    attachShare(stream);
  };
  window.openChannel = openChannel;
  window.paintChannelNav = paintChannelNav;

  // Görünen ad / unvan artık Kullanıcı Ayarları'ndaki satır-içi "Düzenle" alanlarından
  // window.bcdSaveProfile ile anında kaydedilir (settings.js).
  const profileOpen = document.getElementById("profile-open");
  if (profileOpen) {
    profileOpen.addEventListener("click", () => {
      const modal = document.getElementById("profile-modal");
      if (modal) modal.classList.remove("hidden");
    });
  }

  // Steam / OAuth dönüşü: /app?steam=connected veya ?oauth=connected → Bağlantılar; siyah overlay bırakma.
  (function handleConnectReturn() {
    let params;
    try { params = new URLSearchParams(window.location.search || ""); } catch (error) { return; }
    const steam = params.get("steam");
    const oauth = params.get("oauth");
    const provider = params.get("provider") || "";
    const settings = params.get("settings");
    if (!steam && !oauth && settings !== "connections") return;
    const clean = () => {
      params.delete("steam");
      params.delete("oauth");
      params.delete("provider");
      params.delete("settings");
      const next = window.location.pathname + (params.toString() ? "?" + params.toString() : "") + (window.location.hash || "");
      try { window.history.replaceState({}, "", next); } catch (error) { /* yok */ }
    };
    window.setTimeout(() => {
      if (window.bcdOpenSettings) {
        window.bcdOpenSettings(settings === "connections" || steam || oauth ? "connections" : "profile");
      }
      if (steam && window.bcdAccount && window.bcdAccount.applySteamResult) {
        window.bcdAccount.applySteamResult(steam === "ok" ? "connected" : steam);
      } else if (oauth && window.bcdAccount && window.bcdAccount.applyOauthResult) {
        window.bcdAccount.applyOauthResult(provider || "oauth", oauth === "ok" ? "connected" : oauth);
      } else if (window.bcdAccount && window.bcdAccount.load) {
        window.bcdAccount.load().catch(() => {});
      }
      clean();
    }, 80);
  })();
  const profileModal = document.getElementById("profile-modal");
  if (profileModal) {
    profileModal.addEventListener("click", (event) => {
      if (event.target === profileModal) profileModal.classList.add("hidden");
    });
  }
  const deafen = document.getElementById("dock-deafen");
  if (deafen) deafen.addEventListener("click", toggleDeafen);
  const speaker = document.getElementById("voice-speaker");
  if (speaker) speaker.addEventListener("click", toggleDeafen);
  const camera = document.getElementById("meet-camera");
  if (camera) camera.addEventListener("click", toggleCamera);
  const sideCamera = document.getElementById("voice-camera");
  if (sideCamera) sideCamera.addEventListener("click", toggleCamera);
  document.getElementById("nav-genel").addEventListener("click", () => openChannel("genel"));
  document.getElementById("nav-projeler").addEventListener("click", () => openChannel("projeler"));
  document.getElementById("channel-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("channel-text");
    const files = takeReadyAttachments();
    if (files === null) {
      note("Dosyalar yükleniyor, birazdan tekrar deneyin.");
      return;
    }
    stopTyping();
    // "/play", "/skip" ... Müzik Botu komutlarıdır; sohbete mesaj olarak gitmez.
    if (!files.length && window.bcdMusic && window.bcdMusic.runCommand(channel, input.value)) {
      input.value = "";
      return;
    }
    if (say(channel, input.value, false, "", files)) input.value = "";
  });
  const attachButton = document.getElementById("attach-button");
  const attachInput = document.getElementById("attach-input");
  if (attachButton && attachInput) {
    attachButton.addEventListener("click", () => attachInput.click());
    attachInput.addEventListener("change", () => {
      addFiles(attachInput.files);
      attachInput.value = "";
    });
  }

  // Sürükle-bırak: kanal sohbetine dosya/görsel ekle.
  function bindFileDropZone(host, onFiles) {
    if (!host || host.dataset.fileDropBound === "1") return;
    host.dataset.fileDropBound = "1";
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    let veil = host.querySelector(":scope > .file-drop-veil");
    if (!veil) {
      veil = document.createElement("div");
      veil.className = "file-drop-veil";
      veil.hidden = true;
      veil.setAttribute("aria-hidden", "true");
      veil.innerHTML = "<div class='file-drop-card'><strong>Dosyaları bırak</strong><span>Görsel, video veya belge eklenir</span></div>";
      host.appendChild(veil);
    }
    let depth = 0;
    const hasFiles = (event) => {
      const types = event.dataTransfer && event.dataTransfer.types;
      if (!types) return false;
      return Array.from(types).includes("Files");
    };
    const show = (on) => {
      host.classList.toggle("is-file-drop", on);
      veil.hidden = !on;
      if (on) veil.removeAttribute("hidden");
      else veil.setAttribute("hidden", "");
    };
    host.addEventListener("dragenter", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      depth += 1;
      show(true);
    });
    host.addEventListener("dragover", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
      show(true);
    });
    host.addEventListener("dragleave", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = Math.max(0, depth - 1);
      if (!depth) show(false);
    });
    host.addEventListener("drop", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      depth = 0;
      show(false);
      const files = event.dataTransfer && event.dataTransfer.files;
      if (files && files.length) onFiles(files);
    });
  }

  const channelStage = document.getElementById("view-channels");
  if (channelStage) {
    bindFileDropZone(channelStage, (files) => {
      addFiles(files);
      const input = document.getElementById("channel-text");
      if (input) input.focus();
    });
  }
  window.bcdAddChannelFiles = addFiles;
  window.bcdBindFileDrop = bindFileDropZone;

  const COMPOSER_GIFS = [
    { cat: "Tepki", url: "https://media.giphy.com/media/3oEjI6SIIHBdRxXI40/200.gif", label: "Alkış" },
    { cat: "Tepki", url: "https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/200.gif", label: "Evet" },
    { cat: "Tepki", url: "https://media.giphy.com/media/26u4cqiYI30juCOGY/200.gif", label: "Hayır" },
    { cat: "Tepki", url: "https://media.giphy.com/media/Yb86zjRa7hQZs/200.gif", label: "Çak" },
    { cat: "Tepki", url: "https://media.giphy.com/media/KyBdQOFPeiFYkxUfA5/200.gif", label: "El salla" },
    { cat: "Tepki", url: "https://media.giphy.com/media/26BRuo1RKqLBQHBtu/200.gif", label: "Şok" },
    { cat: "Tepki", url: "https://media.giphy.com/media/l0HlNMW8EeddqxIEo/200.gif", label: "Düşün" },
    { cat: "Tepki", url: "https://media.giphy.com/media/3oEjHCWdU3ZXtVMUQo/200.gif", label: "Yüzüm" },
    { cat: "Komik", url: "https://media.giphy.com/media/JIX9t2j0ZTN9S/200.gif", label: "Kedi" },
    { cat: "Komik", url: "https://media.giphy.com/media/ICOgUNjpvO0PC/200.gif", label: "Kahve" },
    { cat: "Komik", url: "https://media.giphy.com/media/14uQ3cO2EiBWI/200.gif", label: "SüngerBob" },
    { cat: "Komik", url: "https://media.giphy.com/media/13HgwGsXF0aiGY/200.gif", label: "SüngerBob 2" },
    { cat: "Komik", url: "https://media.giphy.com/media/mlL9LCTAALYum/200.gif", label: "Dans" },
    { cat: "Komik", url: "https://media.giphy.com/media/3oriO0OEd9QIDdllqo/200.gif", label: "Gül" },
    { cat: "Komik", url: "https://media.giphy.com/media/xUA7aM09ByyR1wPfOW/200.gif", label: "LOL" },
    { cat: "Komik", url: "https://media.giphy.com/media/3o6Zt6KHxJTbXCnSvu/200.gif", label: "Parti" },
    { cat: "Ofis", url: "https://media.giphy.com/media/xT9IgzoKnwFNmISR8I/200.gif", label: "Çalış" },
    { cat: "Ofis", url: "https://media.giphy.com/media/3o7abKhOpu0NwenH3O/200.gif", label: "Toplantı" },
    { cat: "Ofis", url: "https://media.giphy.com/media/xT0xeJpnrWCFdt8nK0/200.gif", label: "Michael" },
    { cat: "Ofis", url: "https://media.giphy.com/media/l0MYC0LZmdUCdANcQ/200.gif", label: "Ofis" },
    { cat: "Ofis", url: "https://media.giphy.com/media/3o7abldjFpTfN82KJG/200.gif", label: "Yazıyor" },
    { cat: "Ofis", url: "https://media.giphy.com/media/26BRBKqUiq586bRVm/200.gif", label: "İş başı" },
    { cat: "Ofis", url: "https://media.giphy.com/media/xT9IgG50Ybks7svwQ0/200.gif", label: "Brifing" },
    { cat: "Ofis", url: "https://media.giphy.com/media/l3q2K5jinAlChoCLS/200.gif", label: "Akıl" },
    { cat: "Kutlama", url: "https://media.giphy.com/media/g9582DMo3hpiuCRv18/200.gif", label: "Kutla" },
    { cat: "Kutlama", url: "https://media.giphy.com/media/26tn33aiTi1jkl6H6/200.gif", label: "Zafer" },
    { cat: "Kutlama", url: "https://media.giphy.com/media/5VYbUfF2uVsHK/200.gif", label: "Tebrik" },
    { cat: "Kutlama", url: "https://media.giphy.com/media/11s7Ke7jcNxCHS/200.gif", label: "Heyecan" },
    { cat: "Kutlama", url: "https://media.giphy.com/media/3oz8xIsloV7zOmt81G/200.gif", label: "Günaydın" },
    { cat: "Kutlama", url: "https://media.giphy.com/media/26tPcN0kQk5g3u0xG/200.gif", label: "Ateş" },
    { cat: "Sevgi", url: "https://media.giphy.com/media/3o6ZtpxSZbQRRdwCKc/200.gif", label: "Aşk" },
    { cat: "Sevgi", url: "https://media.giphy.com/media/26xBwdIkH5jg18TQOc/200.gif", label: "Kalp" },
    { cat: "Sevgi", url: "https://media.giphy.com/media/3oEduYc6cQXJ6VbJIs/200.gif", label: "Göz kalp" },
    { cat: "Sevgi", url: "https://media.giphy.com/media/l41lGvvEFmxu5pW00/200.gif", label: "Vay" },
    { cat: "Hayvan", url: "https://media.giphy.com/media/3o7TKSjRrfIPjeiVyM/200.gif", label: "Köpek" },
    { cat: "Hayvan", url: "https://media.giphy.com/media/26FPqfeNbcCdQcUmQ/200.gif", label: "Köpek 2" },
    { cat: "Hayvan", url: "https://media.giphy.com/media/VbnUVdydiPs9O/200.gif", label: "Kedi bakış" },
    { cat: "Hayvan", url: "https://media.giphy.com/media/MDJ9IbxxvDUQM/200.gif", label: "Kedi zıpla" },
    { cat: "Trend", url: "https://media.giphy.com/media/5GoVGqAkvLph3WZbWQ/200.gif", label: "Mutlu" },
    { cat: "Trend", url: "https://media.giphy.com/media/26gsjCZpILqQJ3g3W/200.gif", label: "Dans 2" },
    { cat: "Trend", url: "https://media.giphy.com/media/ROF8OQvDmxylW/200.gif", label: "Ağla" },
    { cat: "Trend", url: "https://media.giphy.com/media/26ufdipQqJ2FNBVDw/200.gif", label: "Şaşır" },
    { cat: "Trend", url: "https://media.giphy.com/media/qYueZF2ZrfxMk/200.gif", label: "OK" },
    { cat: "Trend", url: "https://media.giphy.com/media/3oEduQAsYcJKQH2XsI/200.gif", label: "Cool" },
    { cat: "Trend", url: "https://media.giphy.com/media/dXICDhR5X88hy/200.gif", label: "Alkış 2" },
    { cat: "Trend", url: "https://media.giphy.com/media/3orieUe6ej64JYX5vG/200.gif", label: "Omuz" },
  ];
  const COMPOSER_GIF_CATS = ["Tümü", "Trend", "Tepki", "Komik", "Ofis", "Kutlama", "Sevgi", "Hayvan"];
  const COMPOSER_STICKERS = ["🔥", "🚀", "😎", "🤖", "💡", "🎯", "✨", "✅", "🙌", "🎉", "🧠", "☕", "💼", "📌", "⚡", "🏆", "💬", "🛠️", "📈", "🤝", "🌟", "🫡", "📎", "🧩"];
  const COMPOSER_EMOJI = {
    Yüzler: ["😀", "😁", "😂", "🤣", "😃", "😄", "😅", "😆", "😉", "😊", "😋", "😎", "😍", "🥰", "😘", "😗", "😙", "😚", "🙂", "🤗", "🤩", "🤔", "🤨", "😐", "😑", "😶", "🙄", "😏", "😣", "😥", "😮", "🤐", "😯", "😪", "😫", "🥱", "😴", "😌", "😛", "😜", "😝", "🤤", "😒", "😓", "😔", "😕", "🙃", "🤑", "😲", "☹️", "🙁", "😖", "😞", "😟", "😤", "😢", "😭", "😦", "😧", "😨", "😩", "🤯", "😬", "😰", "😱", "🥵", "🥶", "😳", "🤪", "😵", "😡", "😠", "🤬", "😷", "🤒", "🤕", "🤢", "🤮", "🥴", "😇", "🥳", "🥺", "🤠", "🤡", "🤥", "🤫", "🤭", "🧐", "🤓", "😈", "👿", "👹", "👺", "💀", "☠️", "👻", "👽", "🤖", "💩", "😺", "😸", "😹", "😻", "😼", "😽", "🙀", "😿", "😾"],
    Jestler: ["👍", "👎", "👏", "🙌", "👐", "🤲", "🤝", "🙏", "✌️", "🤞", "🤟", "🤘", "🤙", "👌", "🤌", "🤏", "👈", "👉", "👆", "👇", "☝️", "👋", "🤚", "🖐️", "✋", "🖖", "👊", "✊", "🤛", "🤜", "💅", "🤳", "💪", "🦾", "🦵", "🦶", "👂", "🦻", "👃", "🧠", "👀", "👁️", "👅", "👄", "💋", "🩸"],
    Kalpler: ["❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "🤎", "💔", "❣️", "💕", "💞", "💓", "💗", "💖", "💘", "💝", "💟", "♥️", "💌", "💋", "💯", "💢", "💥", "💫", "💦", "💨", "🕳️", "💣", "💬", "👁️‍🗨️", "🗨️", "🗯️", "💭", "💤"],
    Nesneler: ["⌚", "📱", "💻", "⌨️", "🖥️", "🖨️", "🖱️", "🕹️", "🗜️", "💾", "💿", "📀", "📷", "📸", "📹", "🎥", "📽️", "📞", "☎️", "📟", "📠", "📺", "📻", "🎙️", "⏱️", "⏰", "⌛", "⏳", "📡", "🔋", "🔌", "💡", "🔦", "🕯️", "🧯", "💸", "💵", "💴", "💶", "💷", "💰", "💳", "💎", "⚖️", "🧰", "🔧", "🔨", "⚒️", "🛠️", "⛏️", "🔩", "⚙️", "🧱", "⛓️", "🧲", "🔫", "💣", "🔪", "🗡️", "⚔️", "🛡️", "🔮", "🧿", "💈", "⚗️", "🔭", "🔬", "💊", "💉", "🩸", "🧬", "🦠", "🧫", "🧪", "🌡️", "🧹", "🧺", "🧻", "🚽", "🚿", "🛁", "🧼", "🪥", "🧽", "🛎️", "🔑", "🗝️", "🚪", "🪑", "🛋️", "🛏️", "🧸", "🖼️", "🪞", "🪟", "🛍️", "🛒", "🎁", "🎈", "🎀", "🪄", "🎊", "🎉", "✉️", "📧", "📦", "🏷️", "📋", "📁", "📂", "📰", "📓", "📔", "📒", "📕", "📗", "📘", "📙", "📚", "📖", "🔖", "📎", "🖇️", "📐", "📏", "📌", "📍", "✂️", "🖊️", "🖋️", "✒️", "🖌️", "🖍️", "📝", "✏️", "🔍", "🔎", "🔏", "🔐", "🔒", "🔓"],
    Ofis: ["💼", "🖇️", "📊", "📈", "📉", "🗓️", "📆", "📅", "🗂️", "🗃️", "🗄️", "🧾", "🧮", "💻", "🖥️", "🖨️", "⌨️", "🖱️", "📱", "☎️", "📧", "📨", "📩", "📤", "📥", "📦", "🏷️", "☕", "🧃", "🧋", "🫖", "📎", "📌", "📍", "✂️", "🖊️", "🖋️", "📝", "✏️", "🗒️", "📄", "📃", "📑", "🗂️", "📁", "📂", "📰", "🔖"],
    Semboller: ["⭐", "🌟", "✨", "⚡", "🔥", "💥", "☀️", "🌤️", "⛅", "🌈", "☁️", "❄️", "💧", "🌊", "⚠️", "🚫", "⛔", "✔️", "✅", "❌", "❎", "➕", "➖", "➗", "✖️", "♾️", "‼️", "⁉️", "❓", "❔", "❕", "❗", "〰️", "💱", "💲", "⚕️", "♻️", "⚜️", "🔱", "📛", "🔰", "⭕", "✅", "☑️", "🔘", "🔴", "🟠", "🟡", "🟢", "🔵", "🟣", "⚫", "⚪", "🟤", "🔺", "🔻", "🔸", "🔹", "🔶", "🔷", "🔳", "🔲", "▪️", "▫️", "◾", "◽", "◼️", "◻️", "🟥", "🟧", "🟨", "🟩", "🟦", "🟪", "⬛", "⬜", "🟫", "🔈", "🔇", "🔉", "🔊", "🔔", "🔕", "📣", "📢", "🚩", "🏁", "🏳️", "🏴", "🏳️‍🌈", "🇹🇷", "🇺🇳"],
  };
  const COMPOSER_EMOJI_RECENT_KEY = "bcd-composer-emoji-recent";
  // Araç penceresi (GIF / çıkartma / emoji) kanal ve DM giriş kutusunda aynı kodla çalışır: bağlam (ctx) hangi pencereyi,
  // gönderimi ve giriş kutusunu kullanacağını söyler (window.bcdComposerPop, social.js DM bağlamını verir).
  const channelPopCtx = {
    pop: document.getElementById("composer-pop"),
    body: document.getElementById("composer-pop-body"),
    title: document.getElementById("composer-pop-title"),
    toolId: (mode) => "tool-" + mode,
    send: (text) => say(channel, text),
    input: () => document.getElementById("channel-text"),
    form: () => document.getElementById("channel-form"),
    pickFile: () => { const input = document.getElementById("attach-input"); if (input) input.click(); },
  };
  let popCtx = channelPopCtx;
  let pop = channelPopCtx.pop;
  let popBody = channelPopCtx.body;
  let popTitle = channelPopCtx.title;
  let popMode = "";

  function closeComposerPop() {
    if (!pop) return;
    pop.hidden = true;
    pop.classList.add("hidden");
    pop.classList.remove("is-gif", "is-emoji", "is-sticker");
    popMode = "";
    document.querySelectorAll(".composer-tool").forEach((btn) => btn.classList.remove("is-on"));
  }

  function openComposerPop(mode, title, ctx) {
    const next = ctx || channelPopCtx;
    if (pop && !pop.hidden && next.pop !== pop) closeComposerPop(); // başka giriş kutusunun penceresi açıksa kapat
    popCtx = next;
    pop = next.pop;
    popBody = next.body;
    popTitle = next.title;
    if (!pop || !popBody || !popTitle) return;
    if (popMode === mode && !pop.hidden) {
      closeComposerPop();
      return;
    }
    popMode = mode;
    popTitle.textContent = title;
    pop.hidden = false;
    pop.classList.remove("hidden");
    document.querySelectorAll(".composer-tool").forEach((btn) => btn.classList.toggle("is-on", btn.id === popCtx.toolId(mode)));
    popBody.replaceChildren();
    if (mode === "gif") paintGifPop();
    if (mode === "sticker") paintStickerPop();
    if (mode === "emoji") paintEmojiPop();
  }

  function loadRecentEmojis() {
    try {
      const rows = JSON.parse(localStorage.getItem(COMPOSER_EMOJI_RECENT_KEY) || "[]");
      return Array.isArray(rows) ? rows.filter((mark) => typeof mark === "string").slice(0, 24) : [];
    } catch (_) { return []; }
  }

  function pushRecentEmoji(mark) {
    const next = [mark].concat(loadRecentEmojis().filter((row) => row !== mark)).slice(0, 24);
    try { localStorage.setItem(COMPOSER_EMOJI_RECENT_KEY, JSON.stringify(next)); } catch (_) { /* yok */ }
  }

  function gifFullUrl(url) {
    return String(url || "").replace(/\/200\.gif$/i, "/giphy.gif");
  }

  function paintGifPop() {
    const search = document.createElement("input");
    search.className = "composer-search";
    search.placeholder = "GIF ara · kategori veya etiket";
    const meta = document.createElement("div");
    meta.className = "composer-meta";
    const cats = document.createElement("div");
    cats.className = "composer-cats";
    const grid = document.createElement("div");
    grid.className = "composer-grid is-gif";
    let active = "Tümü";
    function render() {
      const needle = search.value.trim().toLocaleLowerCase("tr");
      grid.replaceChildren();
      const rows = COMPOSER_GIFS.filter((item) =>
        (active === "Tümü" || item.cat === active)
        && (!needle || item.label.toLocaleLowerCase("tr").includes(needle) || item.cat.toLocaleLowerCase("tr").includes(needle))
      );
      meta.textContent = rows.length + " GIF";
      if (!rows.length) {
        const empty = document.createElement("div");
        empty.className = "composer-empty";
        empty.textContent = "Eşleşen GIF yok. Başka bir arama dene veya URL yapıştır.";
        grid.append(empty);
        return;
      }
      rows.forEach((item) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "composer-gif-item";
        btn.title = item.label + " · " + item.cat;
        const img = document.createElement("img");
        img.src = item.url;
        img.alt = item.label;
        img.loading = "lazy";
      img.decoding = "async";
        img.decoding = "async";
        img.onerror = () => {
          btn.classList.add("is-broken");
          const fallback = document.createElement("span");
          fallback.className = "composer-gif-fallback";
          fallback.textContent = item.label;
          img.replaceWith(fallback);
        };
        const tag = document.createElement("span");
        tag.className = "composer-gif-label";
        tag.textContent = item.label;
        btn.append(img, tag);
        btn.addEventListener("click", () => {
          popCtx.send("gif:" + gifFullUrl(item.url));
          closeComposerPop();
        });
        grid.append(btn);
      });
    }
    COMPOSER_GIF_CATS.forEach((name) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = name;
      btn.classList.toggle("is-on", name === active);
      btn.addEventListener("click", () => {
        active = name;
        Array.from(cats.children).forEach((node) => node.classList.toggle("is-on", node.textContent === active));
        render();
      });
      cats.append(btn);
    });
    const urlRow = document.createElement("div");
    urlRow.className = "composer-url-row";
    const urlInput = document.createElement("input");
    urlInput.placeholder = "GIF URL yapıştır";
    const sendUrl = document.createElement("button");
    sendUrl.type = "button";
    sendUrl.textContent = "Ekle";
    sendUrl.addEventListener("click", () => {
      const url = urlInput.value.trim();
      if (!/^https?:\/\//i.test(url)) return;
      popCtx.send("gif:" + url);
      closeComposerPop();
    });
    urlRow.append(urlInput, sendUrl);
    search.addEventListener("input", render);
    popBody.append(search, meta, cats, grid, urlRow);
    pop.classList.add("is-gif");
    pop.classList.remove("is-emoji", "is-sticker");
    render();
  }

  function paintStickerPop() {
    const grid = document.createElement("div");
    grid.className = "composer-grid is-sticker";
    COMPOSER_STICKERS.forEach((mark) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "is-sticker";
      btn.textContent = mark;
      btn.addEventListener("click", () => {
        popCtx.send("sticker:" + mark);
        closeComposerPop();
      });
      grid.append(btn);
    });
    pop.classList.add("is-sticker");
    pop.classList.remove("is-gif", "is-emoji");
    popBody.append(grid);
  }

  function insertComposerEmoji(mark) {
    const input = popCtx.input();
    if (!input) return;
    const start = input.selectionStart || input.value.length;
    const end = input.selectionEnd || start;
    input.value = input.value.slice(0, start) + mark + input.value.slice(end);
    input.focus();
    const pos = start + mark.length;
    input.setSelectionRange(pos, pos);
    input.dispatchEvent(new Event("input"));
    pushRecentEmoji(mark);
  }

  function paintEmojiPop() {
    const search = document.createElement("input");
    search.className = "composer-search";
    search.placeholder = "Emoji ara";
    const cats = document.createElement("div");
    cats.className = "composer-cats";
    const grid = document.createElement("div");
    grid.className = "composer-grid is-emoji";
    const recent = loadRecentEmojis();
    let active = recent.length ? "Sık" : "Yüzler";
    function render() {
      const needle = search.value.trim().toLocaleLowerCase("tr");
      grid.replaceChildren();
      let pool = [];
      if (needle) {
        pool = Object.values(COMPOSER_EMOJI).flat().filter((mark, index, all) => all.indexOf(mark) === index && mark.includes(needle));
      } else if (active === "Sık") {
        pool = loadRecentEmojis();
      } else {
        pool = COMPOSER_EMOJI[active] || [];
      }
      if (!pool.length) {
        const empty = document.createElement("div");
        empty.className = "composer-empty";
        empty.textContent = active === "Sık" ? "Henüz sık kullanılan emoji yok." : "Sonuç yok.";
        grid.append(empty);
        return;
      }
      pool.forEach((mark) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "composer-emoji-item";
        btn.textContent = mark;
        btn.title = mark;
        btn.addEventListener("click", () => insertComposerEmoji(mark));
        grid.append(btn);
      });
    }
    const names = (recent.length ? ["Sık"] : []).concat(Object.keys(COMPOSER_EMOJI));
    names.forEach((name) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = name;
      btn.classList.toggle("is-on", name === active);
      btn.addEventListener("click", () => {
        active = name;
        Array.from(cats.children).forEach((node) => node.classList.toggle("is-on", node.textContent === active));
        search.value = "";
        render();
      });
      cats.append(btn);
    });
    search.addEventListener("input", render);
    pop.classList.add("is-emoji");
    pop.classList.remove("is-gif", "is-sticker");
    popBody.append(search, cats, grid);
    render();
  }

  const toolGif = document.getElementById("tool-gif");
  const toolMedia = document.getElementById("tool-media");
  const toolSticker = document.getElementById("tool-sticker");
  const toolEmoji = document.getElementById("tool-emoji");
  if (toolGif) toolGif.addEventListener("click", () => openComposerPop("gif", "GIF'ler"));
  if (toolMedia) toolMedia.addEventListener("click", () => {
    closeComposerPop();
    if (attachInput) attachInput.click();
  });
  if (toolSticker) toolSticker.addEventListener("click", () => openComposerPop("sticker", "Çıkartmalar"));
  if (toolEmoji) toolEmoji.addEventListener("click", () => openComposerPop("emoji", "Emojiler"));
  const popClose = document.getElementById("composer-pop-close");
  if (popClose) popClose.addEventListener("click", closeComposerPop);
  window.bcdComposerPop = { open: openComposerPop, close: closeComposerPop };
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeComposerPop();
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    // Kısayollar, ekranda görünen giriş kutusuna (kanal ya da DM) uygulanır.
    const visible = (ctx) => { const form = ctx && ctx.form && ctx.form(); return Boolean(form && form.offsetParent !== null); };
    const ctx = visible(channelPopCtx) ? channelPopCtx : (visible(window.bcdDmPopCtx) ? window.bcdDmPopCtx : null);
    if (!ctx) return;
    const key = event.key.toLowerCase();
    const typing = document.activeElement && ctx.input() === document.activeElement;
    if (key === "g") { event.preventDefault(); openComposerPop("gif", "GIF'ler", ctx); }
    if (key === "m") { event.preventDefault(); closeComposerPop(); ctx.pickFile(); }
    if (key === "e") { event.preventDefault(); openComposerPop("emoji", "Emojiler", ctx); }
    if (key === "s" && typing) { event.preventDefault(); openComposerPop("sticker", "Çıkartmalar", ctx); }
  });
  document.addEventListener("click", (event) => {
    if (!pop || pop.hidden) return;
    if (pop.contains(event.target) || event.target.closest(".composer-tool")) return;
    closeComposerPop();
  });
  document.getElementById("channel-text").addEventListener("paste", (event) => {
    // Panodaki görsel VEYA dosya (her tür): ek olarak bekler, Gönder'de gider.
    const items = Array.from((event.clipboardData && event.clipboardData.files) || []);
    if (!items.length) return;
    event.preventDefault();
    addFiles(items.map((file, index) => (file.name && file.name !== "image.png"
      ? file
      : new File([file], "yapistirilan-" + Date.now() + "-" + index + "." + (file.type.split("/")[1] || "png").replace("jpeg", "jpg"), { type: file.type }))));
  });
  document.getElementById("channel-text").addEventListener("input", (event) => noteTyping(channel, event.target.value));
  document.getElementById("room-text").addEventListener("input", (event) => noteTyping("room", event.target.value));
  const ROOM_CHAT_KEY = "bcd-room-chat-collapsed";
  let roomUnread = 0;

  function paintRoomUnread() {
    const badge = document.getElementById("room-chat-unread");
    if (!badge) return;
    badge.hidden = roomUnread <= 0;
    badge.textContent = roomUnread > 9 ? "9+" : String(roomUnread);
    badge.title = roomUnread + " okunmamış mesaj";
  }

  // Sohbet daraltılmışken gelen mesajlar başlık yanında sayaç olarak görünür.
  function bumpRoomUnread() {
    const box = document.getElementById("room-chat");
    if (!box || !box.classList.contains("is-collapsed")) return;
    roomUnread += 1;
    paintRoomUnread();
  }

  function setRoomChatCollapsed(collapsed) {
    const box = document.getElementById("room-chat");
    const toggle = document.getElementById("room-chat-toggle");
    if (!box || !toggle) return;
    box.classList.toggle("is-collapsed", collapsed);
    toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
    if (!collapsed) {
      roomUnread = 0;
      paintRoomUnread();
      const log = document.getElementById("room-log");
      if (log) log.scrollTop = log.scrollHeight;
    }
    const label = collapsed ? "Oda sohbetini aç" : "Oda sohbetini daralt";
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
    try { localStorage.setItem(ROOM_CHAT_KEY, collapsed ? "1" : "0"); } catch (error) { /* depolama kapalı */ }
  }

  const roomChatToggle = document.getElementById("room-chat-toggle");
  if (roomChatToggle) {
    let collapsed = false;
    try { collapsed = localStorage.getItem(ROOM_CHAT_KEY) === "1"; } catch (error) { collapsed = false; }
    setRoomChatCollapsed(collapsed);
    roomChatToggle.addEventListener("click", () => {
      const box = document.getElementById("room-chat");
      setRoomChatCollapsed(!(box && box.classList.contains("is-collapsed")));
    });
  }

  document.getElementById("room-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("room-text");
    stopTyping();
    if (window.bcdMusic && window.bcdMusic.runCommand("room", input.value)) {
      input.value = "";
      return;
    }
    say("room", input.value, false);
    input.value = "";
    // Gönderdikten sonra odak girişten çıkar: WASD yeniden karakteri yürütür.
    input.blur();
  });
  // ESC: yazmayı bırak, odağı 3D sahneye ver.
  document.getElementById("room-text").addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      event.target.blur();
    }
  });
  document.getElementById("room-emoji").addEventListener("click", (event) => {
    const button = event.target.closest("[data-emoji]");
    if (!button) return;
    say("room", button.dataset.emoji, false);
    button.blur();
  });
  document.getElementById("room-join").addEventListener("click", joinVoice);
  document.getElementById("room-leave").addEventListener("click", (event) => {
    event.stopPropagation();
    leaveVoice();
  });

  // Sesli oda "Daha fazla seçenek" (ızgara / spotlight tercihleri).
  function syncStagePrefUi() {
    document.querySelectorAll("[data-stage-pref]").forEach((input) => {
      const key = input.getAttribute("data-stage-pref");
      if (key && key in stagePrefs) input.checked = Boolean(stagePrefs[key]);
    });
  }
  function setStageLayoutOpen(open) {
    const pop = document.getElementById("stage-layout-pop");
    const btn = document.getElementById("stage-more");
    if (!pop || !btn) return;
    pop.hidden = !open;
    btn.setAttribute("aria-expanded", open ? "true" : "false");
  }
  syncStagePrefUi();
  const stageMore = document.getElementById("stage-more");
  if (stageMore) {
    stageMore.addEventListener("click", (event) => {
      event.stopPropagation();
      const pop = document.getElementById("stage-layout-pop");
      setStageLayoutOpen(Boolean(pop && pop.hidden));
    });
  }
  document.querySelectorAll("[data-stage-pref]").forEach((input) => {
    input.addEventListener("change", () => {
      const key = input.getAttribute("data-stage-pref");
      if (!key || !(key in stagePrefs)) return;
      stagePrefs[key] = Boolean(input.checked);
      saveStagePrefs();
      paintStage(voiceParticipants());
    });
  });
  const stageLayoutSettings = document.getElementById("stage-layout-settings");
  if (stageLayoutSettings) {
    stageLayoutSettings.addEventListener("click", (event) => {
      event.stopPropagation();
      setStageLayoutOpen(false);
      const sound = document.getElementById("sound-open");
      if (sound) sound.click();
    });
  }
  document.addEventListener("pointerdown", (event) => {
    const pop = document.getElementById("stage-layout-pop");
    if (!pop || pop.hidden) return;
    if (event.target.closest("#stage-layout-pop, #stage-more")) return;
    setStageLayoutOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setStageLayoutOpen(false);
  });

  // DM sohbet içi arama paneli: mevcut ses/kamera/ekran butonlarını tetikler.
  function clickId(id) {
    const node = document.getElementById(id);
    if (node) node.click();
  }
  const dmCallMic = document.getElementById("dm-call-mic");
  if (dmCallMic) dmCallMic.addEventListener("click", () => clickId("room-mic"));
  const dmCallCam = document.getElementById("dm-call-camera");
  if (dmCallCam) dmCallCam.addEventListener("click", () => clickId("voice-camera"));
  const dmCallShare = document.getElementById("dm-call-share");
  if (dmCallShare) dmCallShare.addEventListener("click", () => { toggleDmScreenShare(); });
  const dmCallShareSwitch = document.getElementById("dm-call-share-switch");
  if (dmCallShareSwitch) dmCallShareSwitch.addEventListener("click", () => { switchDmScreenShare(); });
  const dmCallHang = document.getElementById("dm-call-hangup");
  if (dmCallHang) dmCallHang.addEventListener("click", () => leaveVoice());
  const dmCallCompact = document.getElementById("dm-call-compact");
  if (dmCallCompact) {
    dmCallCompact.addEventListener("click", () => setDmCallMode(dmCallMode === "compact" ? "normal" : "compact"));
  }
  async function toggleDmFocus() {
    const panel = document.getElementById("dm-call-panel");
    if (!panel) return;
    if (dmCallMode === "fullscreen" || document.fullscreenElement === panel) {
      if (document.fullscreenElement) {
        try { await document.exitFullscreen(); } catch (error) { /* yok */ }
      }
      setDmCallMode("normal");
      return;
    }
    // Tarayıcı tam ekranı reddederse sabit konumlu yedek tam ekran düzeni açılır.
    setDmCallMode("fullscreen");
    if (panel.requestFullscreen) {
      try { await panel.requestFullscreen(); } catch (error) { /* yedek mod geçerli */ }
    }
  }
  window.bcdToggleDmFocus = toggleDmFocus;
  const dmCallExpand = document.getElementById("dm-call-expand");
  if (dmCallExpand) dmCallExpand.addEventListener("click", () => { toggleDmFocus(); });
  document.addEventListener("fullscreenchange", () => {
    const panel = document.getElementById("dm-call-panel");
    if (!panel) return;
    if (document.fullscreenElement === panel) setDmCallMode("fullscreen");
    else if (dmCallMode === "fullscreen") setDmCallMode("normal");
  });
  // Tarayıcı tam ekranı kullanılamadığında (sabit konumlu yedek mod) ESC ile de normale dönülür.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || dmCallMode !== "fullscreen") return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); // fullscreenchange normale döndürür
    else setDmCallMode("normal");
  });
  // Başka ekrana geçilince panel gizlenir; DM sohbetine dönünce yeniden boyanır.
  new MutationObserver(() => paintDmCallPanel()).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });

  // Sol alttaki "Sesli sohbette" alanı: başka kanal / sunucudayken sesli kanalın sunucusuna ve
  // doğrudan sesli oda sahnesine döndürür. Sağdaki butonlar kendi işini yapar (stopPropagation).
  function goToVoice() {
    if (!voiceOn) return;
    // DM araması: ilgili sohbeti aç (üst panel orada görünür); kanal araması: sesli sahne.
    if (isDmVoice(voiceChannel)) {
      const peer = dmCallPeer(voiceChannel);
      if (peer && window.bcdSocial && window.bcdSocial.openChat) window.bcdSocial.openChat(peer);
      else if (window.showView) window.showView("dm");
      paintDmCallPanel();
      return;
    }
    const owner = voiceOwner(voiceChannel);
    const active = window.bcdCommunities ? window.bcdCommunities.active() : "bcd";
    const show = () => {
      document.body.classList.remove("chat-open");
      if (window.showView) window.showView("voice");
    };
    if (owner && owner !== active && window.bcdCommunities && window.bcdCommunities.select) {
      Promise.resolve(window.bcdCommunities.select(owner)).then(show, show);
    } else {
      show();
    }
  }
  window.bcdGoToVoice = goToVoice;
  const stripTop = document.querySelector("#voice-strip .voice-card-top");
  if (stripTop) {
    stripTop.classList.add("is-clickable");
    stripTop.addEventListener("click", (event) => {
      if (event.target.closest(".voice-icons")) return;
      goToVoice();
    });
    stripTop.querySelectorAll(".voice-icons button").forEach((button) => button.addEventListener("click", (event) => event.stopPropagation()));
  }
  const stripGo = document.getElementById("voice-strip-go");
  if (stripGo) {
    stripGo.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        goToVoice();
      }
    });
  }

  // ---- Yayını tam ekran izleme (ekran paylaşımı / YouTube sahnede açıkken) ----
  function toggleStageWatch() {
    const card = document.getElementById("stage-card");
    if (!card) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      return;
    }
    if (card.requestFullscreen) card.requestFullscreen().catch(() => {});
  }
  window.bcdToggleStageWatch = toggleStageWatch;
  const watchFull = document.getElementById("stage-watch-full");
  if (watchFull) watchFull.addEventListener("click", toggleStageWatch);
  document.addEventListener("fullscreenchange", () => {
    const card = document.getElementById("stage-card");
    const on = Boolean(card && document.fullscreenElement === card);
    document.body.classList.toggle("stage-watching", on);
    document.querySelectorAll("#stage-watch-full, #stage-watch-corner").forEach((button) => {
      const label = on ? "Tam ekrandan çık" : "Yayını tam ekran izle";
      button.setAttribute("aria-label", label);
      button.title = label;
      button.classList.toggle("is-on", on);
    });
  });
  document.getElementById("room-mic").addEventListener("click", toggleMic);
  document.getElementById("room-share").addEventListener("click", shareScreen);
  document.getElementById("room-3d").addEventListener("click", () => {
    if (!window.showView) return;
    const office = document.getElementById("view-office");
    const open = office && !office.classList.contains("hidden");
    window.showView(open ? "voice" : "office");
    document.getElementById("room-3d").classList.toggle("is-on", !open);
  });

  const inviteForm = document.getElementById("invite-form");
  if (inviteForm) {
    inviteForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const code = document.getElementById("invite-code").value.trim();
      fetch("/api/auth/invite", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code })
      })
        .then((response) => teamNote(response.ok ? "Davet kodu güncellendi." : "Davet kodu kaydedilemedi."))
        .catch(() => teamNote("Davet kodu kaydedilemedi."));
    });
  }
  const inviteCopy = document.getElementById("invite-copy");
  if (inviteCopy) {
    inviteCopy.addEventListener("click", () => {
      const code = document.getElementById("invite-code").value.trim();
      if (!code) return;
      const done = () => teamNote("Davet kodu kopyalandı.");
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(done).catch(done);
        return;
      }
      done();
    });
  }
  // Ayar sekmeleri settings.js'te; ekip sekmesi açılınca liste yenilenir.
  window.bcdRefreshTeam = refreshTeam;
  // Çıkış: oturumu kapatır, sayfayı YENİLER. Eski masaüstü sürümleri /app → /giris gezinmesini engelliyordu;
  // oturumsuz /app zaten giriş ekranını döndürdüğü için yenileme her istemcide çalışır.
  let loggingOut = false;
  function logoutNow() {
    if (loggingOut) return;
    loggingOut = true;
    const leave = () => { location.reload(); };
    fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).then(leave, leave);
    setTimeout(leave, 4000); // sunucu yanıt vermese de ekran kapanır
  }
  // Delege dinleyici: düğme yeniden çizilse ya da başka bir katman tıklamayı yutsa da çalışır.
  document.addEventListener("click", (event) => {
    if (event.target && event.target.closest && event.target.closest("#logout-button")) {
      event.preventDefault();
      logoutNow();
    }
  }, true);

  const channelDay = document.getElementById("channel-day");
  if (channelDay) channelDay.textContent = dayLabel(new Date().toISOString());
  const initial = profile();
  window.officeIdentity = initial;
  paintProfile(initial);
  watchFeed("channel");
  // AI Departmanları / Canlı Finans / Kayıtlı Projeler yalnız kurucu ve izin verilen üyelerde görünür.
  function applyPrivateAccess(me) {
    const allowed = me ? (me.authenticated ? me.private_access === true : me.auth_required === false) : false;
    document.body.classList.toggle("no-private", !allowed);
    window.bcdPrivateAccess = allowed;
  }
  fetch("/api/auth/me", { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : null))
    .then((me) => {
      applyPrivateAccess(me);
      if (me && me.authenticated) {
        const current = profile();
        accountUser = me.username || "";
        meRole = me.role || "";
        window.officeRole = meRole;
        // Hesaptaki profil (ad, fotoğraf, yazı tipi, renkler) yerel önbelleğin üstüne yazılır; önbellek
        // yalnız ilk çizimi hızlandırır. Daha önce burada profil yalnız ad/unvanla yeniden kuruluyor ve
        // fotoğraf ile stil boş olarak hesaba geri yazılıyordu (uygulama her açılışta sıfırlanıyordu).
        const style = me.style || {};
        const merged = Object.assign({}, current, {
          name: me.name || current.name,
          title: me.title || current.title,
          status: current.status || "online",
          username: accountUser,
          avatar: me.avatar != null ? me.avatar : (current.avatar || ""),
        });
        ["font", "accent", "nameColor", "nameGradient", "theme", "pronouns", "handle", "bannerColor", "bannerImage", "bio"].forEach((field) => {
          if (style[field] != null && style[field] !== "") merged[field] = style[field];
        });
        saveProfile(merged, { remote: false });
        paintFounder(me);
      }
    })
    .catch(() => {})
    .finally(() => {
      const who = profile();
      window.officeIdentity = who;
      window.addEventListener("load", () => {
        if (window.setOfficeIdentity) window.setOfficeIdentity(who.name, who.title);
      });
      if (document.readyState === "complete" && window.setOfficeIdentity) {
        window.setOfficeIdentity(who.name, who.title);
      }
      connect();
      refreshDirectory();
      if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    });

  // ---- Keşfet: herkese açık topluluk vitrini ----
  const DISCOVER_ALL = "Tümü";
  const discover = { category: DISCOVER_ALL, query: "", categories: [], cards: [], busy: false };
  const VERIFIED_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0l1.9 1.5 2.4-.2.7 2.3 2 1.4-.9 2.2.9 2.3-2 1.3-.7 2.3-2.4-.2L8 16l-1.9-1.5-2.4.2-.7-2.3-2-1.3.9-2.3L1 5l2-1.4.7-2.3 2.4.2z"/><path d="M6.8 10.6L4.6 8.4l1-1 1.2 1.2 3.6-3.6 1 1z" fill="#fff"/></svg>';

  function attachmentUrl(id) {
    return /^att-[a-f0-9]{24}$/.test(String(id || "")) ? "/api/attachments/" + id : "";
  }

  function count(value) {
    return Number(value || 0).toLocaleString("tr-TR");
  }

  function paintDiscoverCategories() {
    const nav = document.getElementById("discover-categories");
    if (!nav) return;
    nav.replaceChildren();
    [DISCOVER_ALL].concat(discover.categories).forEach((name) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "discover-category" + (name === discover.category ? " is-on" : "");
      button.textContent = name;
      button.setAttribute("aria-pressed", name === discover.category ? "true" : "false");
      button.addEventListener("click", () => {
        discover.category = name;
        paintDiscoverCategories();
        paintDiscoverGrid();
      });
      nav.append(button);
    });
  }

  function discoverCard(card) {
    const item = document.createElement("article");
    item.className = "discover-card";
    const banner = document.createElement("div");
    banner.className = "discover-banner";
    const bannerUrl = attachmentUrl(card.banner_url);
    banner.style.background = bannerUrl ? 'center / cover no-repeat url("' + bannerUrl + '")' : (card.banner || "linear-gradient(135deg, " + hue(card.name) + ", #1e1f22)");
    const icon = document.createElement("span");
    icon.className = "discover-icon";
    const iconUrl = attachmentUrl(card.icon);
    if (iconUrl) icon.style.backgroundImage = 'url("' + iconUrl + '")';
    else {
      icon.style.background = hue(card.name);
      icon.textContent = (card.name.match(/[\p{L}\p{N}]+/gu) || ["?"]).slice(0, 2).map((part) => part.charAt(0)).join("").toLocaleUpperCase("tr");
    }
    banner.append(icon);
    const body = document.createElement("div");
    body.className = "discover-card-body";
    const title = document.createElement("h3");
    const name = document.createElement("span");
    name.textContent = card.name;
    title.append(name);
    if (card.verified) {
      const badge = document.createElement("span");
      badge.className = "discover-verified";
      badge.title = card.id === "bcd" ? "Resmi topluluk" : "Doğrulanmış topluluk";
      badge.innerHTML = VERIFIED_SVG;
      title.append(badge);
    }
    const text = document.createElement("p");
    text.className = "discover-desc";
    text.textContent = card.description || "Bu topluluk henüz bir açıklama eklemedi.";
    const foot = document.createElement("div");
    foot.className = "discover-foot";
    const online = document.createElement("span");
    online.className = "discover-stat is-online";
    online.textContent = count(card.online) + " çevrimiçi";
    const members = document.createElement("span");
    members.className = "discover-stat";
    members.textContent = count(card.members) + " üye";
    const action = document.createElement("button");
    action.type = "button";
    action.className = "discover-join";
    action.textContent = card.joined ? "Aç" : "Katıl";
    action.addEventListener("click", () => joinDiscovered(card, action));
    foot.append(online, members, action);
    body.append(title, text, foot);
    item.append(banner, body);
    return item;
  }

  function paintDiscoverGrid() {
    const grid = document.getElementById("discover-grid");
    const status = document.getElementById("discover-status");
    if (!grid) return;
    const needle = fold(discover.query.trim());
    const shown = discover.cards.filter((card) => (discover.category === DISCOVER_ALL || card.category === discover.category)
      && (!needle || fold(card.name + " " + card.description + " " + card.category).includes(needle)));
    grid.replaceChildren(...shown.map(discoverCard));
    if (status) status.textContent = shown.length ? "" : "Bu aramaya uygun topluluk bulunamadı.";
  }

  async function loadDiscover() {
    const status = document.getElementById("discover-status");
    if (status && !discover.cards.length) status.textContent = "Topluluklar yükleniyor...";
    try {
      const response = await fetch("/api/communities/discover", { credentials: "same-origin" });
      if (!response.ok) throw new Error("GET /api/communities/discover " + response.status);
      const body = await response.json();
      discover.categories = body.categories || [];
      discover.cards = body.communities || [];
    } catch (error) {
      if (status) status.textContent = "Topluluklar yüklenemedi. Bağlantınızı kontrol edin.";
      return;
    }
    paintDiscoverCategories();
    paintDiscoverGrid();
  }

  async function joinDiscovered(card, button) {
    if (discover.busy) return;
    discover.busy = true;
    button.disabled = true;
    try {
      if (!card.joined) {
        button.textContent = "Katılınıyor...";
        const response = await fetch("/api/communities/" + encodeURIComponent(card.id) + "/join-public", { method: "POST", credentials: "same-origin" });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.detail || "Topluluğa katılınamadı.");
        card.joined = true;
        card.example = false;
      }
      if (window.showView) window.showView("channels");
      if (window.bcdCommunities) await window.bcdCommunities.select(card.id);
    } catch (error) {
      button.textContent = card.joined ? "Aç" : "Katıl";
      const status = document.getElementById("discover-status");
      if (status) status.textContent = error.message;
    } finally {
      discover.busy = false;
      button.disabled = false;
    }
  }

  function showDiscoverTab(name) {
    document.querySelectorAll("[data-discover-tab]").forEach((button) => button.classList.toggle("is-on", button.dataset.discoverTab === name));
    const bodyNode = document.getElementById("discover-body");
    const bar = document.querySelector(".discover-bar");
    const themes = document.getElementById("discover-themes");
    if (bodyNode) bodyNode.hidden = name !== "communities";
    if (bar) bar.hidden = name !== "communities";
    if (themes) themes.hidden = name !== "themes";
    if (name === "themes" && window.bcdPaintThemes) window.bcdPaintThemes();
  }

  const discoverButton = document.getElementById("mode-discover");
  if (discoverButton) discoverButton.addEventListener("click", () => {
    if (window.bcdFeed && window.bcdFeed.open) window.bcdFeed.open();
    else if (window.showView) {
      window.showView("discover");
      showDiscoverTab("communities");
      loadDiscover();
    }
  });
  document.querySelectorAll("[data-discover-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.feedNav === "communities" || button.dataset.feedNav === "themes") return;
      if (window.showView) window.showView("discover");
      showDiscoverTab(button.dataset.discoverTab);
    });
  });
  window.bcdLoadDiscover = loadDiscover;
  window.bcdShowDiscoverTab = showDiscoverTab;
  const discoverSearch = document.getElementById("discover-search");
  if (discoverSearch) discoverSearch.addEventListener("input", () => {
    discover.query = discoverSearch.value;
    paintDiscoverGrid();
  });

  // ---- Üye profil popover (etkinlik + bağlı platformlar) ----
  const PROVIDER_LABEL = { github: "GitHub", steam: "Steam", epic: "Epic", riot: "Riot", twitch: "Twitch", kick: "Kick", spotify: "Spotify" };

  async function openMemberProfile(person, anchor) {
    const pop = document.getElementById("member-profile-pop");
    if (!pop || !person) return;
    const name = person.name || "Üye";
    const user = person.userId || person.username || "";
    pop.querySelector("[data-pop-name]").textContent = name;
    pop.querySelector("[data-pop-title]").textContent = person.title || user || "";
    const actBox = pop.querySelector("[data-pop-activity]");
    const activity = person.activity || (user && window.bcdActivities && window.bcdActivities[String(user).toLocaleLowerCase("tr")]) || null;
    if (activity && activity.game_name) {
      actBox.hidden = false;
      actBox.replaceChildren();
      const card = document.createElement("div");
      card.className = "profile-now-playing";
      card.dataset.startedAt = String(activity.started_at || "");
      const label = document.createElement("p");
      label.className = "profile-now-playing-label";
      label.textContent = "ŞU AN OYNUYOR";
      const row = document.createElement("div");
      row.className = "profile-now-playing-row";
      row.append(activityArtNode(activity, "profile-now-playing-art"));
      const meta = document.createElement("div");
      meta.className = "profile-now-playing-meta";
      const game = document.createElement("strong");
      game.className = "profile-now-playing-game";
      game.textContent = activity.game_name;
      const elapsed = document.createElement("span");
      elapsed.className = "profile-now-playing-elapsed";
      elapsed.textContent = activityElapsed(activity.started_at) + " süredir oynuyor";
      meta.append(game, elapsed);
      row.append(meta);
      card.append(label, row);
      actBox.append(card);
    } else {
      actBox.hidden = true;
      actBox.replaceChildren();
    }
    const connBox = pop.querySelector("[data-pop-connections]");
    const loading = document.createElement("p");
    loading.className = "member-pop-empty";
    loading.textContent = "Bağlantılar yükleniyor…";
    connBox.replaceChildren(loading);
    pop.hidden = false;
    pop.classList.remove("hidden");
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1; // CSS zoom yedeği: görüntü px -> CSS px
    const rect = (anchor || document.body).getBoundingClientRect();
    pop.style.top = Math.min(window.innerHeight / z - 240, Math.max(8, rect.top / z)) + "px";
    pop.style.left = Math.min(window.innerWidth / z - 300, Math.max(8, rect.left / z - 280)) + "px";
    if (user) {
      try {
        const res = await fetch("/api/connections/user/" + encodeURIComponent(user), { credentials: "same-origin" });
        const data = res.ok ? await res.json() : { connections: [] };
        const rows = data.connections || [];
        connBox.replaceChildren();
        if (!rows.length) {
          connBox.append(Object.assign(document.createElement("p"), { className: "member-pop-empty", textContent: "Bağlı hesap yok." }));
        } else {
          rows.forEach((row) => {
            const link = document.createElement("a");
            link.className = "member-pop-conn";
            link.href = row.url || "#";
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.innerHTML = "<strong>" + (PROVIDER_LABEL[row.provider] || row.name || row.provider) + "</strong> <span>" + (row.display_name || row.handle || "") + "</span> <em>Profili Görüntüle</em>";
            connBox.append(link);
          });
        }
      } catch (_) {
        connBox.replaceChildren(Object.assign(document.createElement("p"), { className: "member-pop-empty", textContent: "Bağlantılar alınamadı." }));
      }
    } else {
      connBox.replaceChildren();
    }
  }

  function closeMemberProfile() {
    const pop = document.getElementById("member-profile-pop");
    if (!pop) return;
    pop.hidden = true;
    pop.classList.add("hidden");
  }

  document.getElementById("member-profile-pop-close")?.addEventListener("click", closeMemberProfile);
  document.addEventListener("click", (event) => {
    const pop = document.getElementById("member-profile-pop");
    if (!pop || pop.hidden) return;
    if (pop.contains(event.target) || event.target.closest(".member-row, #voice-roster li, #member-list li")) return;
    closeMemberProfile();
  });

  if (!activityTick) {
    activityTick = window.setInterval(() => {
      document.querySelectorAll(".profile-now-playing-elapsed").forEach((node) => {
        const root = node.closest("[data-started-at]");
        const started = root && root.dataset.startedAt;
        if (started) node.textContent = activityElapsed(started) + " süredir oynuyor";
      });
    }, 1000);
  }

  // Masaüstü / yerel oyun algılama → WebSocket activity_update
  let lastPushedExe = "";
  let lastDetectReport = null;
  function pushActivity(payload) {
    if (!payload || payload.clear) {
      if (!selfActivity && lastPushedExe === "") return;
      selfActivity = null;
      lastPushedExe = "";
      send({ type: "activity_update", clear: true });
      paintSelfActivity();
      publishPeers();
      window.dispatchEvent(new CustomEvent("bcd:activity-detect", { detail: lastDetectReport || { activity: null } }));
      return;
    }
    const next = {
      game_name: payload.game_name || payload.name,
      game_icon: "",
      game_image: payload.game_image || "",
      steam_appid: Number(payload.steam_appid) || 0,
      started_at: payload.started_at || Date.now(),
      exe: payload.exe || "",
    };
    if (!next.steam_appid) delete next.steam_appid;
    if (!next.game_image && next.steam_appid) {
      next.game_image = steamCapsuleFromActivity(next);
    }
    if (!next.game_name) return;
    const exeKey = String(next.exe || next.game_name).toLowerCase();
    // Aynı oyun sürerken started_at'i sıfırlama (yerel poll her seferinde yeni timestamp gönderebilir).
    if (selfActivity && lastPushedExe === exeKey) {
      next.started_at = selfActivity.started_at || next.started_at;
      if (!next.game_image && selfActivity.game_image) next.game_image = selfActivity.game_image;
      if (!next.steam_appid && selfActivity.steam_appid) next.steam_appid = selfActivity.steam_appid;
      selfActivity = next;
      paintSelfActivity();
      window.dispatchEvent(new CustomEvent("bcd:activity-detect", { detail: lastDetectReport || { activity: selfActivity } }));
      return;
    }
    lastPushedExe = exeKey;
    selfActivity = next;
    send({ type: "activity_update", ...selfActivity });
    paintSelfActivity();
    publishPeers();
    window.dispatchEvent(new CustomEvent("bcd:activity-detect", { detail: lastDetectReport || { activity: selfActivity } }));
  }
  window.bcdPushActivity = pushActivity;
  window.bcdOpenMemberProfile = openMemberProfile;
  window.bcdSelfActivity = () => selfActivity;

  function bindDesktopActivity() {
    if (window.bcdDesktop && typeof window.bcdDesktop.onActivity === "function") {
      window.bcdDesktop.onActivity(pushActivity);
      return true;
    }
    if (window.electronAPI && typeof window.electronAPI.onGameActivity === "function") {
      window.electronAPI.onGameActivity(pushActivity);
      return true;
    }
    return false;
  }
  bindDesktopActivity();

  async function pollDesktopActivity() {
    if (!window.bcdDesktop || !window.bcdDesktop.isDesktop) return;
    try {
      let payload = null;
      if (typeof window.bcdDesktop.getActivity === "function") {
        payload = await window.bcdDesktop.getActivity();
      }
      if (payload && !payload.clear && (payload.game_name || payload.name)) pushActivity(payload);
      else if (payload && payload.clear && selfActivity) {
        // IPC henüz boş olabilir; API yedeğine bak.
      }
    } catch (_) { /* IPC yok */ }
  }

  async function scanLocalGame() {
    try {
      const res = await fetch("/api/connections/detected-game", { credentials: "same-origin" });
      if (!res.ok) return null;
      const data = await res.json();
      lastDetectReport = Object.assign({ source: data.source || "local_process" }, data);
      window.dispatchEvent(new CustomEvent("bcd:activity-detect", { detail: lastDetectReport }));
      if (data.activity && data.activity.game_name) pushActivity(data.activity);
      else if (!(window.bcdDesktop && window.bcdDesktop.isDesktop)) pushActivity({ clear: true });
      return data;
    } catch (_) {
      return null;
    }
  }

  async function rescanActivity() {
    let report = null;
    if (window.bcdDesktop && typeof window.bcdDesktop.scanNow === "function") {
      try {
        report = await window.bcdDesktop.scanNow();
        lastDetectReport = Object.assign({ source: "electron" }, report || {});
        if (report && report.activity && report.activity.game_name) pushActivity(report.activity);
        else if (report && !report.activity) {
          const api = await scanLocalGame();
          report = api || report;
        }
        window.dispatchEvent(new CustomEvent("bcd:activity-detect", { detail: lastDetectReport }));
        return lastDetectReport;
      } catch (_) { /* API yedeği */ }
    }
    report = await scanLocalGame();
    return report || lastDetectReport;
  }
  window.bcdRescanActivity = rescanActivity;

  // Electron: IPC olay + periyodik getActivity (kaçırılan olayları telafi).
  // Tarayıcı / yerel sunucu: detected-game tasklist taraması.
  pollDesktopActivity();
  scanLocalGame();
  window.setInterval(() => {
    pollDesktopActivity();
    scanLocalGame();
  }, 4000);
})();
