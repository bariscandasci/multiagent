(function () {
  function pop(id, anchor) {
    const panel = document.getElementById(id);
    if (!panel) return;
    const open = panel.classList.contains("hidden");
    document.querySelectorAll(".float-pop").forEach((node) => node.classList.add("hidden"));
    if (!open) return;
    panel.classList.remove("hidden");
    const rect = anchor.getBoundingClientRect();
    const left = Math.min(rect.left, window.innerWidth - 300);
    panel.style.left = Math.max(8, left) + "px";
    panel.style.top = Math.min(rect.bottom + 8, window.innerHeight - 220) + "px";
  }

  function toggleChat() {
    const view = document.body.dataset.view || "";
    if (view === "voice" || view === "office") {
      document.body.classList.toggle("chat-open");
      return;
    }
    if (window.showView) window.showView("channels");
  }

  window.paintStageMedia = function (payload) {
    paintStageMediaNow(payload);
    // Medya değişince kamera kartları ızgara ↔ yan şerit arasında yer değiştirir.
    if (window.bcdRepaintStage) window.bcdRepaintStage();
  };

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

  const members = document.getElementById("nav-members");
  if (members) {
    members.addEventListener("click", () => {
      document.body.classList.toggle("members-off");
    });
  }

  function openChannelModal(kind) {
    const modal = document.getElementById("channel-modal");
    const select = document.getElementById("channel-kind");
    const error = document.getElementById("channel-error");
    if (select && kind) select.value = kind;
    if (error) error.textContent = "";
    if (modal) modal.classList.remove("hidden");
    const input = document.getElementById("channel-name");
    if (input) input.focus();
  }

  // Sol çubuktaki + artık topluluk oluştur/katıl penceresini açar (communities.js).
  window.openChannelModal = openChannelModal;
  document.querySelectorAll("[data-channel-kind]").forEach((button) => {
    button.addEventListener("click", () => openChannelModal(button.dataset.channelKind || "text"));
  });
  const channelCancel = document.getElementById("channel-cancel");
  if (channelCancel) {
    channelCancel.addEventListener("click", () => {
      document.getElementById("channel-modal").classList.add("hidden");
    });
  }
  const channelForm = document.getElementById("channel-create-form");
  if (channelForm) {
    channelForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const error = document.getElementById("channel-error");
      const name = document.getElementById("channel-name").value;
      const kind = document.getElementById("channel-kind").value;
      try {
        const community = window.bcdCommunities ? window.bcdCommunities.active() : "bcd";
        const target = community && community !== "bcd" ? "/api/communities/" + encodeURIComponent(community) + "/channels" : "/api/channels";
        const response = await fetch(target, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name, kind }),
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
          return;
        }
        if (window.rememberOfficeChannel) window.rememberOfficeChannel(body);
        if (body.kind === "voice" && window.joinVoice) window.joinVoice();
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

  ["stage-mic", "stage-deafen", "stage-camera", "stage-share", "stage-3d", "stage-leave"].forEach((id) => {
    const button = document.getElementById(id);
    if (!button) return;
    const target = {
      "stage-mic": "room-mic",
      "stage-deafen": "dock-deafen",
      "stage-camera": "voice-camera",
      "stage-share": "room-share",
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
