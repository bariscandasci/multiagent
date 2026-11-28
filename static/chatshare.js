// Metin kanalında ekran paylaşımı: sesli kanala bağlı olmadan aktif metin kanalındaki herkese yayın.
// Yayıncı her izleyiciyle ayrı bir WebRTC bağlantısı kurar (sinyal: WebSocket "share_signal").
// Sohbet ekranının üstünde yayın paneli: üst panel, genişletilmiş, tam ekran, daraltılmış ve mini (yüzen) görünüm.
// Bağlı olunan sesli kanaldaki paylaşım da (collab.js) aynı panelde izlenebilir.
(function () {
  const view = document.getElementById("view-channels");
  const form = document.getElementById("channel-form");
  if (!view || !form) return;

  const ICE = [{ urls: "stun:stun.l.google.com:19302" }];
  const svg = (body, size) => '<svg viewBox="0 0 24 24" width="' + (size || 16) + '" height="' + (size || 16) + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + "</svg>";
  const ICONS = {
    monitor: svg('<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/><path d="m9 10 3-3 3 3M12 7v6"/>', 18),
    stop: svg('<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/><path d="m9 7 6 6M15 7l-6 6"/>', 18),
    expand: svg('<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>'),
    shrink: svg('<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>'),
    full: svg('<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>'),
    mini: svg('<rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="12" width="8" height="6" rx="1" fill="currentColor"/>'),
    restore: svg('<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M9 15l6-6M10 9h5v5"/>'),
    collapse: svg('<path d="m18 15-6-6-6 6"/>'),
    sound: svg('<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>'),
    muted: svg('<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="m23 9-6 6M17 9l6 6"/>'),
  };

  // ---- Durum ----
  const shares = new Map(); // kanal -> { peer, name }
  let mine = null; // { stream, channel, pcs: Map(izleyici -> pc), confirmed }
  let watching = null; // { peer, channel, name, pc, stream, ice: [] }
  const voiceShares = new Map(); // sesli kanaldaki paylaşımlar: kişi -> akış
  let mode = "panel"; // panel | expanded | collapsed | mini
  let volume = 1;
  let muted = false;
  try {
    const saved = JSON.parse(localStorage.getItem("bcd-share-audio") || "{}");
    if (typeof saved.volume === "number") volume = Math.min(1, Math.max(0, saved.volume));
    muted = Boolean(saved.muted);
  } catch (error) { /* tercih yoksa varsayılan */ }

  const send = (payload) => window.bcdSend && window.bcdSend(payload);
  const selfId = () => (window.bcdSelfId ? window.bcdSelfId() : "");
  const current = () => (window.bcdCurrentChannel ? window.bcdCurrentChannel() : "genel");
  const label = (key) => (window.bcdChannelLabel ? window.bcdChannelLabel(key) : String(key || "").split(":").pop());

  function note(text) {
    const box = document.getElementById("room-note");
    if (box) box.textContent = text;
    let toast = document.querySelector(".share-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.className = "share-toast";
      toast.setAttribute("role", "status");
      document.body.append(toast);
    }
    toast.textContent = text;
    toast.classList.add("is-on");
    window.clearTimeout(note.timer);
    note.timer = window.setTimeout(() => toast.classList.remove("is-on"), 2800);
  }

  // ---- Arayüz ----
  const button = document.createElement("button");
  button.type = "button";
  button.id = "chat-share-button";
  button.className = "composer-share";
  form.insertBefore(button, form.querySelector('button[type="submit"]'));

  const panel = document.createElement("section");
  panel.id = "chat-share";
  panel.className = "chat-share";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Canlı ekran paylaşımı");
  panel.innerHTML =
    '<div class="cs-stage">' +
    '<video class="cs-video" autoplay playsinline></video>' +
    '<p class="cs-wait">Yayına bağlanılıyor…</p>' +
    '<div class="cs-top">' +
    '<button type="button" data-cs="collapse" title="Paneli daralt" aria-label="Paneli daralt">' + ICONS.collapse + "</button>" +
    '<button type="button" data-cs="expand" title="Sohbet içinde büyüt" aria-label="Sohbet içinde büyüt">' + ICONS.expand + "</button>" +
    '<button type="button" data-cs="full" title="Tam ekran" aria-label="Tam ekran">' + ICONS.full + "</button>" +
    '<button type="button" data-cs="mini" title="Küçük pencereye al" aria-label="Küçük pencereye al">' + ICONS.mini + "</button>" +
    "</div>" +
    '<div class="cs-bottom">' +
    '<span class="cs-badge"><i class="cs-dot" aria-hidden="true"></i><b>CANLI</b><span class="cs-who"></span></span>' +
    '<span class="cs-audio"><button type="button" data-cs="mute" aria-label="Sesi kapat"></button>' +
    '<input type="range" min="0" max="1" step="0.05" aria-label="Yayın ses seviyesi"></span>' +
    '<button type="button" class="cs-stop" data-cs="stop">' + ICONS.stop + "<span>Paylaşımı Durdur</span></button>" +
    "</div></div>" +
    '<button type="button" class="cs-bar" data-cs="open"><i class="cs-dot" aria-hidden="true"></i><span class="cs-bar-text"></span><span class="cs-bar-open">Göster</span></button>';
  view.insertBefore(panel, view.querySelector(".channel-feed"));
  const video = panel.querySelector(".cs-video");
  const stage = panel.querySelector(".cs-stage");
  const slider = panel.querySelector('input[type="range"]');
  const muteButton = panel.querySelector('[data-cs="mute"]');
  slider.value = String(volume);

  // Gösterilecek yayın: kendi yayınım > izlediğim kanal yayını > bağlı olduğum sesli kanaldaki paylaşım.
  function source() {
    if (mine) return { kind: "mine", stream: mine.stream, name: "Ekranınızı", channel: mine.channel };
    if (watching) return { kind: "watch", stream: watching.stream, name: watching.name, channel: watching.channel };
    // Sesli kanaldaki paylaşım yalnız sesli oda sahnesinin dışındayken (metin kanalı / başka sunucu)
    // mini önizleme olarak gösterilir; sahnede zaten ortada göründüğü için ikinci kez gösterilmez.
    const voice = window.bcdVoiceState ? window.bcdVoiceState() : null;
    const view = document.body.dataset.view || "";
    if (voice && voice.on && view !== "voice" && view !== "office") {
      for (const [id, stream] of voiceShares) {
        if (stream.getVideoTracks().some((track) => track.readyState === "live")) {
          return { kind: "voice", stream, name: (window.bcdPeerName && window.bcdPeerName(id)) || "Biri", channel: "" };
        }
      }
    }
    return null;
  }

  function placePanel(mini) {
    if (mini && panel.parentElement !== document.body) document.body.append(panel);
    if (!mini && panel.parentElement !== view) view.insertBefore(panel, view.querySelector(".channel-feed"));
  }

  function applyAudio(kind) {
    const own = kind === "mine";
    video.muted = own || muted;
    video.volume = volume;
    muteButton.innerHTML = muted ? ICONS.muted : ICONS.sound;
    muteButton.setAttribute("aria-label", muted ? "Sesi aç" : "Sesi kapat");
    muteButton.title = muted ? "Sesi aç" : "Sesi kapat";
    slider.value = String(muted ? 0 : volume);
  }

  function render() {
    const src = source();
    const here = current();
    const visible = Boolean(src) && (mode === "mini" || src.kind === "voice" || src.channel === here);
    // Kanal düğmesi: kendi yayınım varsa durdur, kanalda başkası yayındaysa bilgi verir.
    const busy = shares.get(here);
    const other = busy && busy.peer !== selfId();
    button.classList.toggle("is-on", Boolean(mine));
    button.innerHTML = mine ? ICONS.stop : ICONS.monitor;
    const title = mine ? "Paylaşımı durdur" : other ? busy.name + " bu kanalda ekranını paylaşıyor" : "Ekran paylaş";
    button.title = title;
    button.setAttribute("aria-label", title);
    button.setAttribute("aria-pressed", mine ? "true" : "false");
    if (!visible) {
      panel.hidden = true;
      if (mode === "mini") mode = "panel";
      placePanel(false);
      if (video.srcObject) video.srcObject = null;
      return;
    }
    placePanel(mode === "mini");
    panel.hidden = false;
    panel.dataset.mode = mode;
    panel.dataset.kind = src.kind;
    const who = src.kind === "mine" ? "Ekranınızı paylaşıyorsunuz" : src.name + " ekranını paylaşıyor";
    stage.title = src.kind === "voice" ? "Sesli odaya dönmek için tıklayın" : "";
    const where = src.kind === "voice" ? " · sesli kanal" : mode === "mini" && src.channel ? " · #" + label(src.channel) : "";
    panel.querySelector(".cs-who").textContent = who + where;
    panel.querySelector(".cs-bar-text").textContent = who + where;
    const live = src.stream && src.stream.getVideoTracks().length;
    panel.classList.toggle("is-waiting", !live);
    if (live && video.srcObject !== src.stream) {
      video.srcObject = src.stream;
      video.play().catch(() => {
        // Tarayıcı sesli otomatik oynatmayı engellerse sessiz başlar; ses düğmesiyle açılır.
        muted = true;
        applyAudio(src.kind);
        video.play().catch(() => {});
      });
    }
    const hasAudio = Boolean(src.stream && src.stream.getAudioTracks().length);
    panel.classList.toggle("has-audio", src.kind !== "mine" && hasAudio);
    applyAudio(src.kind);
    const expand = panel.querySelector('[data-cs="expand"]');
    expand.innerHTML = mode === "expanded" ? ICONS.shrink : ICONS.expand;
    expand.title = mode === "expanded" ? "Normal boyut" : "Sohbet içinde büyüt";
    const mini = panel.querySelector('[data-cs="mini"]');
    mini.innerHTML = mode === "mini" ? ICONS.restore : ICONS.mini;
    mini.title = mode === "mini" ? "Sohbete geri al" : "Küçük pencereye al";
    mini.setAttribute("aria-label", mini.title);
  }

  // ---- Yayıncı ----
  async function startShare() {
    if (mine) return stopShare("Ekran paylaşımı durduruldu.");
    const here = current();
    const busy = shares.get(here);
    if (busy && busy.peer !== selfId()) return note(busy.name + " bu kanalda zaten ekranını paylaşıyor.");
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      return note("Ekran paylaşımı için HTTPS (veya masaüstü uygulaması) gerekir.");
    }
    let stream;
    try {
      // Sistem / sekme sesi de istenir; tarayıcı vermezse yalnız görüntü paylaşılır.
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true });
    } catch (error) {
      if (error && error.name === "NotAllowedError") return;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
      } catch (again) {
        return;
      }
    }
    if (mine) mine.stream.getTracks().forEach((track) => track.stop());
    mine = { stream, channel: here, pcs: new Map(), confirmed: false };
    const track = stream.getVideoTracks()[0];
    if (track) {
      track.contentHint = "detail";
      // Tarayıcının kendi "Paylaşımı durdur" çubuğu da yayını bitirir.
      track.addEventListener("ended", () => stopShare("Ekran paylaşımı durduruldu."));
    }
    if (watching) endWatch();
    mode = mode === "collapsed" ? "panel" : mode;
    send({ type: "chat_share", action: "start", channel: here });
    note("#" + label(here) + " kanalında ekranınızı paylaşıyorsunuz" + (stream.getAudioTracks().length ? " (sesli)." : "."));
    render();
  }

  function stopShare(reason, silent) {
    if (!mine) return;
    const own = mine;
    mine = null;
    if (!silent) send({ type: "chat_share", action: "stop" });
    own.pcs.forEach((pc) => pc.close());
    own.pcs.clear();
    own.stream.getTracks().forEach((track) => track.stop());
    if (shares.get(own.channel) && shares.get(own.channel).peer === selfId()) shares.delete(own.channel);
    if (reason) note(reason);
    render();
  }

  async function serveViewer(viewer) {
    if (!mine) return;
    const old = mine.pcs.get(viewer);
    if (old) old.close();
    const pc = new RTCPeerConnection({ iceServers: ICE });
    mine.pcs.set(viewer, pc);
    mine.stream.getTracks().forEach((track) => pc.addTrack(track, mine.stream));
    pc.addEventListener("icecandidate", (event) => {
      if (event.candidate) send({ type: "share_signal", to: viewer, data: { lane: "down", candidate: event.candidate } });
    });
    pc.addEventListener("connectionstatechange", () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        if (mine && mine.pcs.get(viewer) === pc) mine.pcs.delete(viewer);
      }
    });
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      send({ type: "share_signal", to: viewer, data: { lane: "down", sdp: pc.localDescription } });
    } catch (error) {
      pc.close();
      mine && mine.pcs.delete(viewer);
    }
  }

  // ---- İzleyici ----
  function watch(peer, channel) {
    const share = shares.get(channel);
    if (watching && watching.peer === peer && watching.channel === channel) return;
    if (watching) endWatch();
    watching = { peer, channel, name: share ? share.name : "Biri", pc: null, stream: null, ice: [] };
    const pc = new RTCPeerConnection({ iceServers: ICE });
    watching.pc = pc;
    pc.addEventListener("icecandidate", (event) => {
      if (event.candidate) send({ type: "share_signal", to: peer, data: { lane: "up", candidate: event.candidate } });
    });
    pc.addEventListener("track", (event) => {
      if (!watching || watching.pc !== pc) return;
      const stream = event.streams[0] || new MediaStream([event.track]);
      watching.stream = stream;
      render();
    });
    pc.addEventListener("connectionstatechange", () => {
      if (pc.connectionState === "failed" && watching && watching.pc === pc) {
        // Bağlantı koptuysa bir kez yeniden istenir.
        const again = { peer: watching.peer, channel: watching.channel };
        endWatch(true);
        window.setTimeout(() => { if (shares.has(again.channel)) watch(again.peer, again.channel); }, 1500);
      }
    });
    send({ type: "share_signal", to: peer, data: { lane: "up", watch: true, channel } });
    render();
  }

  function endWatch(quiet) {
    if (!watching) return;
    const old = watching;
    watching = null;
    if (!quiet) send({ type: "share_signal", to: old.peer, data: { lane: "up", leave: true } });
    old.pc.close();
    render();
  }

  async function onSignal(from, data) {
    if (data.lane === "up") {
      // İzleyiciden yayıncıya
      if (!mine) return;
      if (data.watch) {
        if (data.channel === mine.channel) serveViewer(from);
        return;
      }
      const pc = mine.pcs.get(from);
      if (data.leave) {
        if (pc) pc.close();
        mine.pcs.delete(from);
        return;
      }
      if (!pc) return;
      try {
        if (data.sdp) await pc.setRemoteDescription(data.sdp);
        else if (data.candidate) await pc.addIceCandidate(data.candidate);
      } catch (error) { /* geçersiz sinyal */ }
      return;
    }
    if (data.lane === "down") {
      // Yayıncıdan izleyiciye
      if (!watching || watching.peer !== from) return;
      const pc = watching.pc;
      try {
        if (data.sdp) {
          await pc.setRemoteDescription(data.sdp);
          const queued = watching ? watching.ice.splice(0) : [];
          for (const candidate of queued) await pc.addIceCandidate(candidate).catch(() => {});
          if (data.sdp.type === "offer") {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            send({ type: "share_signal", to: from, data: { lane: "up", sdp: pc.localDescription } });
          }
        } else if (data.candidate) {
          if (!pc.remoteDescription) watching.ice.push(data.candidate);
          else await pc.addIceCandidate(data.candidate);
        }
      } catch (error) { /* geçersiz sinyal */ }
    }
  }

  // Açık kanaldaki yayın izlenir. Kanal ya da sunucu değişince yayın kapanmaz: yayıncının yayını
  // arka planda sürer, izleyicinin bağlantısı açık kalır (panel gizlenir); geri dönülünce anında görünür.
  // Yayın yalnız "Paylaşımı Durdur" ile, yayıncı ayrılınca ya da uygulama kapanınca biter.
  function sync() {
    const here = current();
    const share = shares.get(here);
    if (share && share.peer !== selfId() && !mine && (!watching || watching.peer !== share.peer)) {
      watch(share.peer, here);
    }
    if (mode === "mini" && ((watching && watching.channel === here) || (mine && mine.channel === here))) mode = "panel";
    render();
  }

  window.addEventListener("bcd:chatshare", (event) => {
    const payload = event.detail || {};
    if (payload.type === "welcome") {
      shares.clear();
      (payload.chat_shares || []).forEach((item) => shares.set(item.channel, { peer: item.peer, name: item.name }));
      // Yeniden bağlanınca sunucu yayını unutmuştur: kendi yayınım yeniden duyurulur, izleme yeniden kurulur.
      if (mine) {
        mine.pcs.forEach((pc) => pc.close());
        mine.pcs.clear();
        send({ type: "chat_share", action: "start", channel: mine.channel });
      }
      if (watching) endWatch(true);
      sync();
      return;
    }
    if (payload.type === "chat_share") {
      if (payload.action === "start") {
        shares.forEach((share, key) => { if (share.peer === payload.peer && key !== payload.channel) shares.delete(key); });
        shares.set(payload.channel, { peer: payload.peer, name: payload.name || "Biri" });
        if (payload.peer === selfId()) {
          if (mine) mine.confirmed = true;
        } else if (payload.channel === current() && !mine) {
          watch(payload.peer, payload.channel);
          if (document.hidden && window.bcdNotify) {
            window.bcdNotify.show({ key: "share:" + payload.peer, from: payload.name || "Biri", where: "#" + label(payload.channel), text: "ekranını paylaşmaya başladı", open: () => window.openChannel && window.openChannel(payload.channel) });
          }
        }
      } else if (payload.action === "stop") {
        shares.forEach((share, key) => { if (share.peer === payload.peer) shares.delete(key); });
        if (watching && watching.peer === payload.peer) {
          endWatch(true);
          note("Ekran paylaşımı sona erdi.");
        }
      }
      render();
      return;
    }
    if (payload.type === "share_signal" && payload.from) {
      onSignal(payload.from, payload.data || {});
      return;
    }
    if (payload.type === "peer-left" && payload.id) {
      shares.forEach((share, key) => { if (share.peer === payload.id) shares.delete(key); });
      if (watching && watching.peer === payload.id) endWatch(true);
      if (mine && mine.pcs.has(payload.id)) {
        mine.pcs.get(payload.id).close();
        mine.pcs.delete(payload.id);
      }
      voiceShares.delete(payload.id);
      render();
      return;
    }
    if (payload.type === "error" && mine && !mine.confirmed && /ekran/i.test(String(payload.detail || ""))) {
      stopShare(String(payload.detail), true);
    }
  });
  window.addEventListener("bcd:channel-opened", sync);

  // Sesli kanaldaki paylaşımlar (collab.js çağırır).
  window.bcdChatShare = {
    voiceShare(stream, id) {
      voiceShares.set(id, stream);
      stream.getVideoTracks().forEach((track) => track.addEventListener("ended", render));
      stream.addEventListener("removetrack", render);
      render();
    },
    voiceShareEnded(id) {
      if (voiceShares.delete(id)) render();
    },
    stop: (reason) => stopShare(reason),
    state: () => ({ sharing: Boolean(mine), channel: mine ? mine.channel : "", watching: watching ? watching.peer : "", mode, shares: Array.from(shares.entries()) }),
  };

  // ---- Kontroller ----
  button.addEventListener("click", () => { startShare(); });
  // Görünüm değişince (sesli sahne <-> metin kanalı) önizleme kuralı yeniden uygulanır.
  new MutationObserver(() => render()).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
  panel.addEventListener("click", (event) => {
    const act = event.target.closest("[data-cs]");
    // Sesli kanal yayınının önizlemesine tıklayınca sesli oda sahnesine dönülür.
    if (!act && panel.dataset.kind === "voice" && event.target.closest(".cs-stage") && window.bcdGoToVoice) {
      window.bcdGoToVoice();
      return;
    }
    if (!act) return;
    const name = act.dataset.cs;
    if (name === "stop") stopShare("Ekran paylaşımı durduruldu.");
    else if (name === "collapse") mode = "collapsed";
    else if (name === "open") mode = "panel";
    else if (name === "expand") mode = mode === "expanded" ? "panel" : "expanded";
    else if (name === "mini") {
      if (mode === "mini") {
        mode = "panel";
        const src = source();
        if (src && src.channel && src.channel !== current() && window.openChannel) window.openChannel(src.channel);
      } else mode = "mini";
    } else if (name === "full") {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else if (stage.requestFullscreen) stage.requestFullscreen().catch(() => {});
    } else if (name === "mute") {
      muted = !muted;
      if (!muted && volume === 0) volume = 0.6;
      saveAudio();
    }
    render();
  });
  slider.addEventListener("input", () => {
    volume = Number(slider.value);
    muted = volume === 0;
    saveAudio();
    const src = source();
    applyAudio(src ? src.kind : "");
  });
  stage.addEventListener("dblclick", () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (stage.requestFullscreen) stage.requestFullscreen().catch(() => {});
  });
  document.addEventListener("fullscreenchange", () => panel.classList.toggle("is-full", document.fullscreenElement === stage));

  function saveAudio() {
    try { localStorage.setItem("bcd-share-audio", JSON.stringify({ volume, muted })); } catch (error) { /* depolama kapalı */ }
  }

  // Uygulama kapanırken yayın temizce biter.
  window.addEventListener("pagehide", () => {
    if (mine) {
      send({ type: "chat_share", action: "stop" });
      mine.stream.getTracks().forEach((track) => track.stop());
    }
  });
  render();
})();
