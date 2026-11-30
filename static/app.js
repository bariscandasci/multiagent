(function () {
  function pop(id, anchor) {
    const panel = document.getElementById(id);
    if (!panel) return;
    const open = panel.classList.contains("hidden");
    document.querySelectorAll(".float-pop").forEach((node) => node.classList.add("hidden"));
    if (!open) return;
    panel.classList.remove("hidden");
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1; // CSS zoom yedeği: görüntü px -> CSS px
    const rect = anchor.getBoundingClientRect();
    const left = Math.min(rect.left / z, window.innerWidth / z - 300);
    panel.style.left = Math.max(8, left) + "px";
    panel.style.top = Math.min(rect.bottom / z + 8, window.innerHeight / z - 220) + "px";
  }

  // Panel kapanış animasyonu: önce .is-leaving (sağa kayar), ~200 ms sonra gerçekten gizlenir.
  function animateOut(node, done) {
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!node || reduce || !node.offsetParent) {
      done();
      return;
    }
    node.classList.add("is-leaving");
    window.setTimeout(() => {
      node.classList.remove("is-leaving");
      done();
    }, 190);
  }
  window.bcdAnimateOut = animateOut;

  // Sunucu / DM / görünüm değişince kanal listesi ve orta alan kısa bir geçişle yenilenir.
  function swap(node) {
    if (!node) return;
    node.classList.remove("bcd-swap");
    void node.offsetWidth;
    node.classList.add("bcd-swap");
  }
  let lastView = document.body.dataset.view || "";
  new MutationObserver(() => {
    const view = document.body.dataset.view || "";
    if (view === lastView) return;
    lastView = view;
    if (view !== "office") swap(document.querySelector("main.stage"));
  }).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
  window.addEventListener("bcd:community-changed", () => {
    swap(document.querySelector(".channels"));
    swap(document.querySelector("main.stage"));
  });
  const railHome = document.getElementById("rail-home");
  if (railHome) railHome.addEventListener("click", () => swap(document.querySelector(".channels")));

  function toggleChat() {
    const view = document.body.dataset.view || "";
    if (view === "voice" || view === "office") {
      if (document.body.classList.contains("chat-open")) animateOut(document.getElementById("view-channels"), () => document.body.classList.remove("chat-open"));
      else document.body.classList.add("chat-open");
      return;
    }
    if (window.showView) window.showView("channels");
  }

  window.paintStageMedia = function (payload) {
    paintStageMediaNow(payload);
    paintWatchButtons();
    // Medya değişince kamera kartları ızgara ↔ yan şerit arasında yer değiştirir.
    if (window.bcdRepaintStage) window.bcdRepaintStage();
  };

  // Yayın (ekran paylaşımı / YouTube) sahnedeyken "Tam ekran izle": kontrol barında ve yayının sağ altında.
  const FULL_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/></svg>';
  function paintWatchButtons() {
    const card = document.getElementById("stage-card");
    if (!card) return;
    const live = card.classList.contains("has-media") || card.classList.contains("has-share");
    const bar = document.getElementById("stage-watch-full");
    if (bar) bar.hidden = !live;
    let corner = document.getElementById("stage-watch-corner");
    if (live && !corner) {
      corner = document.createElement("button");
      corner.id = "stage-watch-corner";
      corner.type = "button";
      corner.className = "stage-watch-corner";
      corner.title = "Yayını tam ekran izle";
      corner.setAttribute("aria-label", "Yayını tam ekran izle");
      corner.innerHTML = FULL_ICON;
      corner.addEventListener("click", (event) => {
        event.stopPropagation();
        if (window.bcdToggleStageWatch) window.bcdToggleStageWatch();
      });
      card.appendChild(corner);
    }
    if (corner) corner.hidden = !live;
    if (!live && document.fullscreenElement === card) document.exitFullscreen().catch(() => {});
  }

  function paintStageMediaNow(payload) {
    const card = document.getElementById("stage-card");
    if (!card) return;
    const mode = payload && payload.mode;
    const id = payload && (payload.video_id || payload.youtubeId || payload.id);
    let frame = document.getElementById("stage-youtube");
    let shared = document.getElementById("stage-share-video");
    if (mode !== "share" && shared) {
      shared.srcObject = null;
      shared.remove();
      shared = null;
    }
    if (mode === "youtube" && id) {
      const start = Math.max(0, Math.floor(Number(payload.timestamp || payload.start) || 0));
      card.classList.add("has-media");
      card.classList.remove("has-share");
      const oldLabel = document.getElementById("stage-share-label");
      if (oldLabel) oldLabel.remove();
      // Tercihen 3D odayla aynı ses durumunu paylaşan YouTube API oynatıcısı (office.js).
      if (window.officeStageYoutube) {
        window.officeStageYoutube(card, id, start);
        return;
      }
      if (!frame) {
        frame = document.createElement("iframe");
        frame.id = "stage-youtube";
        frame.title = "YouTube";
        frame.allow = "autoplay; encrypted-media; fullscreen";
        frame.allowFullscreen = true;
        card.appendChild(frame);
      }
      const next = "https://www.youtube.com/embed/" + encodeURIComponent(id) + "?autoplay=1&mute=1&controls=1&rel=0" + (start ? "&start=" + start : "");
      if (frame.src !== next) frame.src = next;
      return;
    }
    if (window.officeStageYoutube) window.officeStageYoutube(null);
    if (frame) frame.remove();
    card.classList.remove("has-media");
    card.classList.toggle("has-share", mode === "share");
    let label = document.getElementById("stage-share-label");
    if (mode === "share") {
      // Paylaşılan ekran sahnede de canlı görünür (3D duvardaki ile aynı akış).
      const stream = window.officeShareStream ? window.officeShareStream() : null;
      if (stream) {
        if (!shared) {
          shared = document.createElement("video");
          shared.id = "stage-share-video";
          shared.autoplay = true;
          shared.muted = true;
          shared.playsInline = true;
          shared.title = "Tam ekran için çift tıklayın";
          // Yayına çift tıklayınca tam ekran açılır / kapanır.
          shared.addEventListener("dblclick", () => { if (window.bcdToggleStageWatch) window.bcdToggleStageWatch(); });
          card.prepend(shared);
        }
        if (shared.srcObject !== stream) shared.srcObject = stream;
        shared.play().catch(() => {});
      }
      if (!label) {
        label = document.createElement("p");
        label.id = "stage-share-label";
        label.className = "stage-share-label";
        label.textContent = "Ekran paylaşılıyor";
        card.appendChild(label);
      }
      label.hidden = Boolean(stream);
    } else if (label) {
      label.remove();
    }
  }

  const chat = document.getElementById("chat-toggle");
  if (chat) chat.addEventListener("click", toggleChat);
  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey && event.shiftKey && (event.key === "V" || event.key === "v")) {
      event.preventDefault();
      toggleChat();
    }
  });


  function syncCreateLimitLabel() {
    const input = document.getElementById("channel-user-limit");
    const label = document.getElementById("channel-limit-label");
    if (!input || !label) return;
    const value = Number(input.value) || 0;
    label.textContent = value <= 0 ? "Sınırsız" : value + " kişi";
  }

  function syncCreateVoiceFields() {
    const select = document.getElementById("channel-kind");
    const wrap = document.getElementById("channel-limit-wrap");
    if (!select || !wrap) return;
    const voice = ["voice", "locked-voice", "generator", "stage"].includes(select.value);
    wrap.hidden = !voice;
    syncCreateLimitLabel();
  }

  function fillChannelCategorySelect() {
    const catWrap = document.getElementById("channel-category-wrap");
    const catSelect = document.getElementById("channel-category");
    if (!catWrap || !catSelect) return;
    const cats = (window.bcdCommunities && typeof window.bcdCommunities.categories === "function")
      ? window.bcdCommunities.categories()
      : (((window.bcdCommunities && window.bcdCommunities.detail && window.bcdCommunities.detail()) || {}).categories || []);
    const prev = catSelect.value;
    catSelect.replaceChildren();
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = "Kategorisiz";
    catSelect.append(empty);
    (cats || []).forEach((cat) => {
      if (!cat || !cat.id) return;
      const opt = document.createElement("option");
      opt.value = String(cat.id);
      opt.textContent = String(cat.name || cat.id);
      catSelect.append(opt);
    });
    if (prev && Array.from(catSelect.options).some((opt) => opt.value === prev)) catSelect.value = prev;
    else catSelect.value = "";
    // Her zaman görünür ve tıklanabilir (boş sunucuda yalnız Kategorisiz).
    catWrap.hidden = false;
    catWrap.removeAttribute("hidden");
    catWrap.style.pointerEvents = "auto";
    catWrap.style.position = "relative";
    catWrap.style.zIndex = "40";
    catSelect.disabled = false;
    catSelect.style.pointerEvents = "auto";
    catSelect.style.position = "relative";
    catSelect.style.zIndex = "41";
  }

  function openChannelModal(kind) {
    const modal = document.getElementById("channel-modal");
    const select = document.getElementById("channel-kind");
    const error = document.getElementById("channel-error");
    if (select) {
      const map = { text: "text", voice: "voice", "locked-voice": "locked-voice", generator: "generator", stage: "stage" };
      select.value = map[kind] || (kind === "voice" ? "voice" : "text");
    }
    if (error) error.textContent = "";
    fillChannelCategorySelect();
    syncCreateVoiceFields();
    if (modal) {
      modal.classList.remove("hidden");
      modal.removeAttribute("hidden");
    }
    const input = document.getElementById("channel-name");
    if (input) input.focus();
  }

  // Yalnız kategori başlığındaki "+" (channel-add) yeni kanal modalını açar.
  // data-channel-kind kanal satırlarında da var; onlara bağlanmamalı.
  window.openChannelModal = openChannelModal;
  document.querySelectorAll(".channel-add[data-channel-kind], button.channel-add").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openChannelModal(button.dataset.channelKind || "text");
    });
  });
  const channelCancel = document.getElementById("channel-cancel");
  if (channelCancel) {
    channelCancel.addEventListener("click", () => {
      document.getElementById("channel-modal").classList.add("hidden");
    });
  }
  const channelKind = document.getElementById("channel-kind");
  if (channelKind) channelKind.addEventListener("change", syncCreateVoiceFields);
  const channelLimit = document.getElementById("channel-user-limit");
  if (channelLimit) channelLimit.addEventListener("input", syncCreateLimitLabel);

  const channelForm = document.getElementById("channel-create-form");
  if (channelForm) {
    channelForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const error = document.getElementById("channel-error");
      const name = document.getElementById("channel-name").value;
      const kind = document.getElementById("channel-kind").value;
      const category = document.getElementById("channel-category");
      const category_id = category ? String(category.value || "").trim() : "";
      const limitInput = document.getElementById("channel-user-limit");
      const limitWrap = document.getElementById("channel-limit-wrap");
      const user_limit = limitWrap && !limitWrap.hidden ? (Number(limitInput && limitInput.value) || 0) : 0;
      try {
        const community = window.bcdCommunities ? window.bcdCommunities.active() : "bcd";
        const target = community && community !== "bcd" ? "/api/communities/" + encodeURIComponent(community) + "/channels" : "/api/channels";
        const payload = { name, kind, user_limit, max_users: user_limit, category_id: category_id || "" };
        if (kind === "locked-voice") payload.is_locked = true;
        if (kind === "generator") payload.is_temp_generator = true;
        if (kind === "stage") payload.is_stage = true;
        const response = await fetch(target, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (error) error.textContent = body.detail || "Kanal oluşturulamadı.";
          return;
        }
        document.getElementById("channel-name").value = "";
        document.getElementById("channel-modal").classList.add("hidden");
        if (window.bcdCommunities && community !== "bcd") {
          await window.bcdCommunities.refresh();
          if (body.kind === "text" && window.openChannel) window.openChannel(body.key);
          else if (body.kind === "voice" && !body.is_temp_generator && window.joinVoice) {
            window.joinVoice(body.key, body.label);
          }
          return;
        }
        if (window.rememberOfficeChannel) window.rememberOfficeChannel(body);
        if (body.kind === "voice" && !body.is_temp_generator && window.joinVoice) window.joinVoice(body.name, body.label);
        else if (window.openChannel) window.openChannel(body.name);
      } catch (failure) {
        if (error) error.textContent = "Kanal oluşturulamadı.";
      }
    });
  }
  const help = document.getElementById("rail-help");
  if (help) help.addEventListener("click", () => pop("help-pop", help));
  const rank = document.getElementById("week-rank");
  if (rank) {
    rank.addEventListener("click", () => {
      const list = document.getElementById("rank-list");
      if (list) {
        list.replaceChildren();
        document.querySelectorAll("#member-list li, #voice-roster li").forEach((row) => {
          const item = document.createElement("li");
          item.textContent = row.innerText.replace(/\s+/g, " ").trim();
          if (item.textContent) list.appendChild(item);
        });
        if (!list.children.length) {
          const item = document.createElement("li");
          item.textContent = "Bu hafta henüz sıralama yok.";
          list.appendChild(item);
        }
      }
      pop("rank-pop", rank);
    });
  }
  document.querySelectorAll("[data-jump]").forEach((button) => {
    button.addEventListener("click", () => {
      document.getElementById("add-pop").classList.add("hidden");
      if (window.openChannel) window.openChannel(button.dataset.jump);
    });
  });

  const sound = document.getElementById("sound-open");
  if (sound) sound.addEventListener("click", () => {
    pop("sound-panel", sound);
    fillDevices();
  });

  async function fillDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    fillSelect("audio-input", devices.filter((item) => item.kind === "audioinput"));
    fillSelect("audio-output", devices.filter((item) => item.kind === "audiooutput"));
  }

  function fillSelect(id, devices) {
    const select = document.getElementById(id);
    if (!select || select.dataset.ready === "1") return;
    devices.forEach((device, index) => {
      const option = document.createElement("option");
      option.value = device.deviceId;
      option.textContent = device.label || ("Aygıt " + (index + 1));
      select.appendChild(option);
    });
    select.dataset.ready = "1";
  }

  const input = document.getElementById("audio-input");
  if (input) {
    input.addEventListener("change", async () => {
      if (!input.value || !navigator.mediaDevices) return;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: input.value } }, video: false });
        if (window.replaceOfficeMic) window.replaceOfficeMic(stream);
      } catch (error) {
        const note = document.getElementById("room-note");
        if (note) note.textContent = "Mikrofon seçilemedi.";
      }
    });
  }
  const output = document.getElementById("audio-output");
  if (output) {
    output.addEventListener("change", () => {
      document.querySelectorAll("audio").forEach((node) => {
        if (typeof node.setSinkId === "function") node.setSinkId(output.value).catch(() => {});
      });
    });
  }
  const effect = document.getElementById("sound-effect");
  if (effect) {
    effect.addEventListener("click", () => {
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = 880;
      gain.gain.value = 0.04;
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.12);
    });
  }

  // Ekran paylaşımı butonu (stage-share) kendi açılır penceresini açar: static/sharepop.js.
  ["stage-mic", "stage-deafen", "stage-camera", "stage-3d", "stage-leave"].forEach((id) => {
    const button = document.getElementById(id);
    if (!button) return;
    const target = {
      "stage-mic": "room-mic",
      "stage-deafen": "dock-deafen",
      "stage-camera": "voice-camera",
      "stage-3d": "room-3d",
      "stage-leave": "room-leave"
    }[id];
    button.addEventListener("click", () => {
      const source = document.getElementById(target);
      if (source) source.click();
    });
  });

  const expand = document.getElementById("stage-expand");
  if (expand) expand.addEventListener("click", () => document.body.classList.toggle("stage-wide"));
  // Tam ekran: sesli sahnenin tamamı (kontrol barı dahil). Tarayıcı ya da masaüstü kabuğu
  // Fullscreen API'yi reddederse uygulama içi tam sahne moduna (kenar çubuksuz) geçilir. ESC ikisinden de çıkar.
  const full = document.getElementById("stage-full");
  function paintFull() {
    const on = Boolean(document.fullscreenElement) || document.body.classList.contains("stage-full");
    document.body.classList.toggle("is-fullscreen", on);
    if (full) {
      full.setAttribute("aria-label", on ? "Tam ekrandan çık" : "Tam ekran");
      full.title = on ? "Tam ekrandan çık (ESC)" : "Tam ekran";
    }
  }
  if (full) {
    full.addEventListener("click", async () => {
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
        return;
      }
      if (document.body.classList.contains("stage-full")) {
        document.body.classList.remove("stage-full");
        paintFull();
        return;
      }
      const target = document.getElementById("view-voice") || document.documentElement;
      try {
        if (!target.requestFullscreen) throw new Error("desteklenmiyor");
        await target.requestFullscreen();
      } catch (error) {
        document.body.classList.add("stage-full");
      }
      paintFull();
    });
    document.addEventListener("fullscreenchange", paintFull);
    // Sesli sahneden çıkılınca (3D oda, metin kanalı, başka topluluk) sahne tam ekranı ve
    // uygulama içi tam sahne modu kapanır: kenar çubukları ve "Sesli sohbette" paneli geri gelir.
    new MutationObserver(() => {
      if (document.body.dataset.view === "voice") return;
      const fullEl = document.fullscreenElement;
      if (fullEl && fullEl.closest && fullEl.closest("#view-voice")) document.exitFullscreen().catch(() => {});
      if (document.body.classList.contains("stage-full")) {
        document.body.classList.remove("stage-full");
        paintFull();
      }
    }).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && document.body.classList.contains("stage-full")) {
        document.body.classList.remove("stage-full");
        paintFull();
      }
    });
  }

  document.addEventListener("click", (event) => {
    if (event.target.closest(".float-pop") || event.target.closest("#sound-open, #rail-add, #rail-help, #week-rank")) return;
    document.querySelectorAll(".float-pop").forEach((node) => node.classList.add("hidden"));
  });
})();
