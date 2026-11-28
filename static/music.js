(function () {
  // Müzik Botu istemcisi: "/" komut menüsü, sesli kanaldaki herkesle senkron çalma,
  // "Şu An Çalıyor" paneli ve kuyruk penceresi. Durumun tek kaynağı sunucudur
  // (api/music_bot.py); burada yalnız şarkının sunucu saatindeki başlangıcına göre çalınır.
  const COMMANDS = [
    { name: "play", usage: "/play <şarkı adı veya YouTube linki>", hint: "Şarkıyı başlatır veya sıraya ekler", arg: true },
    { name: "skip", usage: "/skip", hint: "Sıradaki şarkıya geçer" },
    { name: "pause", usage: "/pause", hint: "Müziği duraklatır" },
    { name: "resume", usage: "/resume", hint: "Duraklatılan müziği devam ettirir" },
    { name: "stop", usage: "/stop", hint: "Müziği durdurur, kuyruğu temizler, botu çıkarır" },
    { name: "queue", usage: "/queue", hint: "Şarkı kuyruğunu sohbete listeler" },
    { name: "volume", usage: "/volume <0-100>", hint: "Botun ses seviyesini ayarlar", arg: true },
    { name: "loop", usage: "/loop <kapalı | şarkı | kuyruk>", hint: "Döngü modunu değiştirir", arg: true },
  ];
  const NAMES = new Set(COMMANDS.map((item) => item.name));
  const VOLUME_KEY = "bcd-music-volume";
  const DRIFT = 0.35;
  const NOTE_COVER = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 44 44"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#23a55a"/><stop offset="1" stop-color="#5865f2"/></linearGradient></defs><rect width="44" height="44" rx="8" fill="url(#g)"/><text x="22" y="30" font-size="22" text-anchor="middle" fill="#fff">♪</text></svg>');
  const ICONS = {
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  };

  const states = new Map();
  let clockOffset = 0;
  let loadedId = "";
  let blocked = false;
  let personal = 80;
  try { personal = Math.min(100, Math.max(0, Number(localStorage.getItem(VOLUME_KEY) ?? 80))); } catch (error) { personal = 80; }

  const $ = (id) => document.getElementById(id);

  function voice() {
    return window.bcdVoiceState ? window.bcdVoiceState() : { on: false, channel: "", deaf: false };
  }

  function mine() {
    const current = voice();
    return current.on ? states.get(current.channel) || null : null;
  }

  function serverNow() {
    return Date.now() + clockOffset;
  }

  function expected(state) {
    if (state.paused) return Number(state.position) || 0;
    return Math.max(0, (serverNow() - Number(state.started_at)) / 1000);
  }

  function clock(seconds) {
    const total = Math.max(0, Math.floor(seconds || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = String(total % 60).padStart(2, "0");
    return hours ? hours + ":" + String(minutes).padStart(2, "0") + ":" + secs : minutes + ":" + secs;
  }

  function toast(text) {
    let node = $("music-toast");
    if (!node) {
      node = document.createElement("div");
      node.id = "music-toast";
      node.className = "music-toast";
      node.setAttribute("role", "status");
      document.body.appendChild(node);
    }
    node.textContent = text;
    node.classList.add("is-on");
    window.clearTimeout(node.hideTimer);
    node.hideTimer = window.setTimeout(() => node.classList.remove("is-on"), 3600);
  }

  // ---- Oynatma: her dinleyicinin tarayıcısında görünmez YouTube oynatıcısı ----
  // Sunucu sesi indirmez (YouTube veri merkezi IP'lerini engeller); şarkı burada, sunucu saatindeki
  // başlangıç anına göre aynı saniyeden çalınır.
  const YT_PLAYING = 1;
  const YT_ENDED = 0;
  let player = null;
  let playerReady = false;
  let creating = false;
  let reported = "";
  let host = null;

  function loadApi() {
    if (window.YT && window.YT.Player) return Promise.resolve();
    if (window.bcdLoadYoutubeApi) return window.bcdLoadYoutubeApi();
    if (!loadApi.promise) {
      loadApi.promise = new Promise((resolve) => {
        const previous = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => {
          if (typeof previous === "function") previous();
          resolve();
        };
        const script = document.createElement("script");
        script.src = "https://www.youtube.com/iframe_api";
        document.head.appendChild(script);
      });
    }
    return loadApi.promise;
  }

  function playerTime() {
    try { return Number(player.getCurrentTime()) || 0; } catch (error) { return 0; }
  }

  function playerState() {
    try { return player.getPlayerState(); } catch (error) { return -1; }
  }

  function applyVolume(state) {
    if (!player || !playerReady) return;
    try {
      player.setVolume(Math.round(Math.min(100, Math.max(0, personal * ((state ? state.volume : 70) / 100)))));
      if (voice().deaf) player.mute();
      else player.unMute();
    } catch (error) { /* oynatıcı hazırlanıyor */ }
  }

  function seekTo(target) {
    if (!player || !playerReady) return;
    if (Math.abs(playerTime() - target) > DRIFT) {
      try { player.seekTo(target, true); } catch (error) { /* oynatıcı hazırlanıyor */ }
    }
  }

  function play() {
    if (!player || !playerReady) return;
    try { player.playVideo(); } catch (error) { return; }
    // Tarayıcı sesli otomatik oynatmayı engellerse oynatıcı başlamaz; "Dinlemeye başla" gösterilir.
    window.clearTimeout(play.check);
    play.check = window.setTimeout(() => {
      const state = mine();
      const stuck = Boolean(state && !state.paused && playerState() !== YT_PLAYING);
      if (stuck !== blocked) {
        blocked = stuck;
        paintDock();
      }
    }, 2500);
  }

  function onPlayerState(event) {
    const state = mine();
    if (event.data === YT_PLAYING && blocked) {
      blocked = false;
      paintDock();
    }
    if (event.data === YT_ENDED && state && state.current.id === loadedId && reported !== "ended:" + loadedId) {
      reported = "ended:" + loadedId;
      send("ended", loadedId);
    }
  }

  function onPlayerError(event) {
    const state = mine();
    if (!state || state.current.id !== loadedId || reported === "error:" + loadedId) return;
    reported = "error:" + loadedId;
    // 101 / 150: sahibi yerleştirmeye izin vermiyor; 100: video yok; 2 / 5: geçersiz / oynatılamıyor.
    toast("Bu şarkı burada oynatılamıyor (YouTube kısıtlaması); geçiliyor.");
    send("unplayable", loadedId);
    void event;
  }

  function createPlayer(id, start) {
    if (creating) return;
    creating = true;
    loadApi().then(() => {
      if (!host) {
        host = document.createElement("div");
        host.className = "music-player-host";
        host.setAttribute("aria-hidden", "true");
        const slot = document.createElement("div");
        slot.id = "music-yt";
        host.append(slot);
        document.body.append(host);
      }
      player = new window.YT.Player("music-yt", {
        width: "200",
        height: "200",
        videoId: id,
        playerVars: { autoplay: 1, controls: 0, disablekb: 1, playsinline: 1, rel: 0, start: Math.floor(start) },
        events: {
          onReady: () => {
            playerReady = true;
            creating = false;
            loadedId = "";
            sync();
          },
          onStateChange: onPlayerState,
          onError: onPlayerError,
        },
      });
    }).catch(() => {
      creating = false;
      toast("YouTube oynatıcısı yüklenemedi.");
    });
  }

  function sync() {
    const state = mine();
    if (!state) {
      if (loadedId && player && playerReady) {
        try { player.stopVideo(); } catch (error) { /* kapanmış */ }
      }
      loadedId = "";
      blocked = false;
      paintDock();
      return;
    }
    if (!player) {
      createPlayer(state.current.id, expected(state));
      paintDock();
      return;
    }
    if (!playerReady) return;
    applyVolume(state);
    if (loadedId !== state.current.id) {
      loadedId = state.current.id;
      reported = "";
      try {
        player.loadVideoById({ videoId: loadedId, startSeconds: expected(state) });
      } catch (error) { /* oynatıcı hazırlanıyor */ }
    } else {
      seekTo(expected(state));
    }
    if (state.paused) {
      try { player.pauseVideo(); } catch (error) { /* hazırlanıyor */ }
    } else {
      play();
    }
    paintDock();
  }

  // Ağ gecikmesi veya sekme uykusu sonrası kayma düzeltilir.
  window.setInterval(() => {
    const state = mine();
    if (state && !state.paused && playerReady && playerState() === YT_PLAYING) seekTo(expected(state));
  }, 4000);
  window.addEventListener("pointerdown", () => {
    const state = mine();
    if (blocked && state && !state.paused) play();
  });

  function changed() {
    if (window.bcdPaintRoster) window.bcdPaintRoster();
    window.dispatchEvent(new CustomEvent("bcd:music-changed"));
  }

  window.addEventListener("bcd:music", (event) => {
    const payload = event.detail || {};
    if (payload.type === "music_reset") {
      states.clear();
      sync();
      changed();
      return;
    }
    if (payload.type === "music_notice") {
      toast(payload.text || "Müzik komutu çalıştırılamadı.");
      return;
    }
    if (!payload.channel) return;
    if (payload.server_now) clockOffset = Number(payload.server_now) - Date.now();
    if (payload.active) states.set(payload.channel, payload);
    else states.delete(payload.channel);
    sync();
    paintQueue();
    changed();
  });

  let lastVoice = "";
  window.addEventListener("bcd:voice", () => {
    const current = voice();
    const key = (current.on ? current.channel : "") + "|" + (current.deaf ? 1 : 0);
    if (key === lastVoice) return;
    lastVoice = key;
    sync();
  });

  // ---- Komutlar ----
  function send(command, arg, channel) {
    const sent = window.bcdSendOffice && window.bcdSendOffice({ type: "music", command, arg: arg || "", channel: channel || "" });
    if (!sent) toast("Sunucu bağlantısı yok; komut gönderilemedi.");
    return Boolean(sent);
  }

  function runCommand(target, text) {
    const raw = String(text || "").trim();
    if (!raw.startsWith("/")) return false;
    const space = raw.indexOf(" ");
    const name = (space < 0 ? raw.slice(1) : raw.slice(1, space)).toLowerCase();
    if (!NAMES.has(name)) return false;
    send(name, space < 0 ? "" : raw.slice(space + 1).trim(), target);
    return true;
  }

  // ---- "/" komut öneri menüsü ----
  function attachMenu(input) {
    if (!input) return;
    const wrap = input.closest("form") || input.parentElement;
    if (!wrap) return;
    if (getComputedStyle(wrap).position === "static") wrap.style.position = "relative";
    const menu = document.createElement("div");
    menu.className = "mention-menu command-menu hidden";
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", "Müzik komutları");
    wrap.appendChild(menu);
    let items = [];
    let active = 0;

    function close() {
      menu.classList.add("hidden");
      menu.replaceChildren();
      items = [];
    }

    function render() {
      menu.replaceChildren();
      const head = document.createElement("p");
      head.className = "command-menu-head";
      head.textContent = "Müzik Botu komutları";
      menu.append(head);
      items.forEach((item, index) => {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "mention-item" + (index === active ? " is-active" : "");
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", index === active ? "true" : "false");
        const badge = document.createElement("span");
        badge.className = "avatar sm music-bot-avatar";
        badge.textContent = "♪";
        const text = document.createElement("span");
        text.className = "mention-item-text";
        const name = document.createElement("strong");
        name.textContent = item.usage;
        const hint = document.createElement("small");
        hint.textContent = item.hint;
        text.append(name, hint);
        row.append(badge, text);
        row.addEventListener("mousedown", (event) => {
          event.preventDefault();
          pick(index);
        });
        menu.append(row);
      });
    }

    function pick(index) {
      const item = items[index];
      if (!item) return;
      input.value = "/" + item.name + (item.arg ? " " : "");
      input.setSelectionRange(input.value.length, input.value.length);
      close();
      input.focus();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }

    input.addEventListener("input", () => {
      const value = input.value;
      const match = /^\/([a-z]*)$/i.exec(value.slice(0, input.selectionStart || 0));
      if (!match || value.includes(" ")) {
        close();
        return;
      }
      const needle = match[1].toLowerCase();
      items = COMMANDS.filter((item) => item.name.startsWith(needle));
      active = 0;
      if (!items.length) {
        close();
        return;
      }
      render();
      menu.classList.remove("hidden");
    });
    input.addEventListener("keydown", (event) => {
      if (menu.classList.contains("hidden") || !items.length) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        active = (active + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
        render();
      } else if (event.key === "Enter" || event.key === "Tab") {
        // Komut zaten eksiksiz yazıldıysa Enter onu gönderir; menü yalnız tamamlar.
        if (event.key === "Enter" && items.some((item) => !item.arg && input.value.trim().toLowerCase() === "/" + item.name)) {
          close();
          return;
        }
        event.preventDefault();
        pick(active);
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    });
    input.addEventListener("blur", () => window.setTimeout(close, 120));
  }

  // ---- "Şu An Çalıyor" paneli ----
  function paintDock() {
    const dock = $("music-dock");
    if (!dock) return;
    const state = mine();
    dock.hidden = !state;
    if (!state) return;
    const track = state.current;
    const cover = $("music-cover");
    if (cover && cover.dataset.src !== track.thumbnail) {
      cover.dataset.src = track.thumbnail || "";
      // Kapak yüklenemezse (ağ / engel) kırık resim yerine nota simgesi gösterilir.
      cover.onerror = () => { cover.onerror = null; cover.src = NOTE_COVER; };
      cover.src = /^https:\/\//.test(track.thumbnail || "") ? track.thumbnail : NOTE_COVER;
    }
    const title = $("music-title");
    if (title && title.textContent !== track.title) {
      title.textContent = track.title;
      title.parentElement.classList.remove("is-scrolling");
      window.requestAnimationFrame(() => {
        title.parentElement.classList.toggle("is-scrolling", title.scrollWidth > title.parentElement.clientWidth + 2);
      });
    }
    const artist = $("music-artist");
    if (artist) artist.textContent = (track.artist || "") + (state.paused ? " · Duraklatıldı" : "");
    const toggle = $("music-toggle");
    if (toggle) {
      const showPlay = state.paused || blocked;
      const label = blocked && !state.paused ? "Dinlemeye başla" : state.paused ? "Devam ettir" : "Duraklat";
      toggle.innerHTML = showPlay ? ICONS.play : ICONS.pause;
      toggle.setAttribute("aria-label", label);
      toggle.title = label;
      toggle.classList.toggle("is-attention", blocked && !state.paused);
    }
    paintProgress();
  }

  function paintProgress() {
    const state = mine();
    if (!state) return;
    const duration = Number(state.current.duration) || 0;
    const elapsed = Math.min(expected(state), duration || Infinity);
    const fill = $("music-bar-fill");
    if (fill) fill.style.width = duration ? Math.min(100, (elapsed / duration) * 100).toFixed(2) + "%" : "0%";
    const now = $("music-elapsed");
    if (now) now.textContent = clock(elapsed);
    const total = $("music-duration");
    if (total) total.textContent = duration ? clock(duration) : "—";
  }
  window.setInterval(paintProgress, 500);

  // ---- Kuyruk penceresi ----
  function paintQueue() {
    const modal = $("music-queue-modal");
    if (!modal || modal.classList.contains("hidden")) return;
    const list = $("music-queue-list");
    const now = $("music-queue-now");
    const meta = $("music-queue-meta");
    const state = mine();
    if (!list || !now) return;
    list.replaceChildren();
    if (!state) {
      now.textContent = "Bu sesli kanalda çalan şarkı yok.";
      if (meta) meta.textContent = "";
      return;
    }
    now.textContent = state.current.title + " — " + (state.current.artist || "") + " · İsteyen: " + (state.current.requested_by || "—");
    if (meta) {
      const loop = { off: "Kapalı", track: "Tek şarkı", queue: "Kuyruk" }[state.loop] || "Kapalı";
      meta.textContent = "Döngü: " + loop + " · Bot sesi: %" + state.volume + " · " + state.queue.length + " şarkı sırada";
    }
    if (!state.queue.length) {
      const empty = document.createElement("li");
      empty.className = "music-queue-empty";
      empty.textContent = "Sırada başka şarkı yok. /play ile ekleyin.";
      list.append(empty);
      return;
    }
    state.queue.forEach((track, index) => {
      const row = document.createElement("li");
      const number = document.createElement("span");
      number.className = "music-queue-index";
      number.textContent = String(index + 1);
      const text = document.createElement("span");
      text.className = "music-queue-text";
      const name = document.createElement("strong");
      name.textContent = track.title;
      const sub = document.createElement("small");
      sub.textContent = (track.artist || "") + " · " + (track.duration ? clock(track.duration) : "—") + " · " + (track.requested_by || "—");
      text.append(name, sub);
      row.append(number, text);
      list.append(row);
    });
  }

  function openQueue() {
    const modal = $("music-queue-modal");
    if (!modal) return;
    modal.classList.remove("hidden");
    paintQueue();
  }

  function closeQueue() {
    const modal = $("music-queue-modal");
    if (modal) modal.classList.add("hidden");
  }

  function init() {
    attachMenu($("channel-text"));
    attachMenu($("room-text"));
    const toggle = $("music-toggle");
    if (toggle) toggle.addEventListener("click", () => {
      const state = mine();
      if (!state) return;
      if (blocked && !state.paused) {
        play();
        return;
      }
      send(state.paused ? "resume" : "pause");
    });
    const skip = $("music-skip");
    if (skip) skip.addEventListener("click", () => { if (mine()) send("skip"); });
    const queueOpen = $("music-queue-open");
    if (queueOpen) queueOpen.addEventListener("click", openQueue);
    const queueClose = $("music-queue-close");
    if (queueClose) queueClose.addEventListener("click", closeQueue);
    const modal = $("music-queue-modal");
    if (modal) modal.addEventListener("click", (event) => { if (event.target === modal) closeQueue(); });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && modal && !modal.classList.contains("hidden")) closeQueue();
    });
    const slider = $("music-volume");
    if (slider) {
      slider.value = String(personal);
      slider.addEventListener("input", () => {
        personal = Number(slider.value) || 0;
        try { localStorage.setItem(VOLUME_KEY, String(personal)); } catch (error) { /* depolama kapalı */ }
        applyVolume(mine());
      });
    }
    paintDock();
  }

  window.bcdMusic = {
    runCommand,
    activeIn: (channel) => states.has(channel),
    playingIn: (channel) => Boolean(states.get(channel) && !states.get(channel).paused),
    activeChannels: () => Array.from(states.values()).map((state) => ({ channel: state.channel, title: state.current.title })),
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
