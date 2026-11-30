// Ekran paylaşımı / YouTube / Web-TV açılır pencereleri.
// Form YOK: Enter veya submit Electron/SPA'da ana pencereyi yenileyip odadan atabiliyor.
//  - 2D sesli sohbet (#stage-share)
//  - 3D oda (#meet-share, #meet-wall)
(function () {
  const VIEWS = {
    voice: { anchors: ["stage-share"] },
    office: { anchors: ["meet-share", "meet-wall"] },
  };
  let openKind = ""; // "voice" | "office" | ""
  let anchorEl = null;
  let timer = 0;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(action, label, className) {
    const node = el("button", "share-pop-btn" + (className ? " " + className : ""), label);
    node.type = "button";
    node.dataset.shareAction = action;
    return node;
  }

  function mediaRow(kind, placeholder, submitLabel, submitAction) {
    const row = el("div", "share-pop-yt");
    row.dataset.shareKind = kind;
    const input = el("input");
    input.type = "text";
    input.inputMode = "url";
    input.placeholder = placeholder;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("aria-label", placeholder);
    const go = button(submitAction, submitLabel, "is-primary");
    row.append(input, go);
    return row;
  }

  function webTvBlock() {
    const wrap = el("div", "share-pop-web");
    wrap.append(mediaRow("web", "YouTube / .mp4 / .m3u8 / web — ayrı pencerede açıp duvara yansıt", "TV'de paylaş", "playWeb"));
    const chips = el("div", "share-pop-chips");
    const yt = button("chipYt", "YouTube");
    yt.className = "share-pop-chip";
    yt.title = "YouTube örneği";
    const web = button("chipWeb", "Web");
    web.className = "share-pop-chip";
    web.title = "Genel adres";
    chips.append(yt, web);
    wrap.append(chips);
    return wrap;
  }

  function section(title, ...children) {
    const box = el("div", "share-pop-section");
    box.append(el("p", "share-pop-label", title), ...children);
    return box;
  }

  function buildPop(kind) {
    const pop = el("div", "share-pop");
    pop.id = "share-pop-" + kind;
    pop.hidden = true;
    pop.setAttribute("role", "dialog");
    pop.dataset.kind = kind;
    const head = el("div", "share-pop-head");
    head.append(el("strong", "", kind === "voice" ? "Yayın paylaş" : "Sunum duvarı"));
    const close = el("button", "share-pop-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Kapat");
    close.addEventListener("click", () => closePop());
    head.append(close);
    const note = el("p", "share-pop-note");
    note.dataset.shareNote = "";
    note.setAttribute("role", "status");
    if (kind === "voice") {
      pop.setAttribute("aria-label", "Sesli sohbet yayın paylaşımı");
      pop.append(
        head,
        section("Ekran", button("share", "Ekran Paylaşımı Başlat", "is-wide")),
        section("YouTube", mediaRow("youtube", "YouTube bağlantısı yapıştır", "Videoyu Başlat", "playYt"),
          button("stop", "Yayını Durdur", "is-danger is-wide")),
        section("Görünüm", button("focus2d", "Sinema Odak Modu", "is-wide is-toggle")),
        note,
      );
    } else {
      pop.setAttribute("aria-label", "3D oda sunum duvarı");
      const scene = el("div", "share-pop-row");
      scene.append(button("angle", "Ekran Odak Açısı", "is-toggle"), button("lights", "Sinema Işığı", "is-toggle"));
      pop.append(
        head,
        section("Duvar ekranı", button("share", "Duvara Ekran Yansıt", "is-wide")),
        section("Web adresi", webTvBlock(),
          button("closeVideo", "Yayını Kapat", "is-danger is-wide")),
        section("YouTube", mediaRow("youtube", "YouTube bağlantısı (isteğe bağlı)", "Duvara Yansıt", "playYt")),
        section("Sahne", scene, button("board", "Varsayılan Durum Panosu", "is-wide is-quiet")),
        note,
      );
    }
    pop.addEventListener("click", onAction);
    document.body.append(pop);
    return pop;
  }

  const pops = { voice: buildPop("voice"), office: buildPop("office") };

  function media() {
    const state = window.bcdMediaState ? window.bcdMediaState() : {};
    const youtube = window.officeYoutubeState ? window.officeYoutubeState() : null;
    const wall = window.officeWallState ? window.officeWallState() : null;
    const wallShare = Boolean(window.officeShareStream && window.officeShareStream());
    const webLive = Boolean(wall && (wall.mode === "web" || wall.mode === "video" || wall.mode === "embed" || wall.mode === "webview") && wall.url);
    return {
      ownShare: Boolean(state.isScreenSharing),
      anyShare: Boolean(state.isScreenSharing) || wallShare,
      youtube: Boolean(youtube && youtube.videoId && youtube.mode === "youtube"),
      web: webLive,
    };
  }

  function stage() {
    return window.officeStage || null;
  }

  function ensureScene() {
    if (window.mountOffice) window.mountOffice();
  }

  function paint() {
    if (!openKind) return;
    const pop = pops[openKind];
    const now = media();
    const share = pop.querySelector('[data-share-action="share"]');
    if (share) {
      const label = openKind === "voice"
        ? (now.ownShare ? "Ekran Paylaşımını Durdur" : "Ekran Paylaşımı Başlat")
        : (now.ownShare ? "Duvar Yansıtmasını Durdur" : "Duvara Ekran Yansıt");
      share.textContent = label;
      share.classList.toggle("is-on", now.ownShare);
    }
    const stop = pop.querySelector('[data-share-action="stop"]');
    if (stop) stop.hidden = !(now.anyShare || now.youtube || now.web);
    const closeVideo = pop.querySelector('[data-share-action="closeVideo"]');
    if (closeVideo) closeVideo.hidden = !(now.youtube || now.web);
    const focus2d = pop.querySelector('[data-share-action="focus2d"]');
    if (focus2d) {
      const live = now.anyShare || now.youtube || now.web;
      focus2d.disabled = !live;
      focus2d.title = live ? "" : "Önce bir ekran ya da video paylaşın.";
      focus2d.setAttribute("aria-pressed", document.body.classList.contains("stage-focus") ? "true" : "false");
    }
    const ctl = stage();
    const angle = pop.querySelector('[data-share-action="angle"]');
    if (angle) angle.setAttribute("aria-pressed", ctl && ctl.focused() ? "true" : "false");
    const lights = pop.querySelector('[data-share-action="lights"]');
    if (lights) lights.setAttribute("aria-pressed", ctl && ctl.lights() ? "true" : "false");
  }

  function place() {
    if (!openKind || !anchorEl) return;
    const pop = pops[openKind];
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1;
    const raw = anchorEl.getBoundingClientRect();
    const rect = { left: raw.left / z, top: raw.top / z, width: raw.width / z };
    const vw = window.innerWidth / z;
    const vh = window.innerHeight / z;
    const width = pop.offsetWidth;
    const left = Math.max(12, Math.min(rect.left + rect.width / 2 - width / 2, vw - width - 12));
    pop.style.left = left + "px";
    pop.style.bottom = Math.max(12, vh - rect.top + 10) + "px";
    const arrow = Math.max(16, Math.min(rect.left + rect.width / 2 - left, width - 16));
    pop.style.setProperty("--arrow-x", arrow + "px");
  }

  function closePop() {
    if (!openKind) return;
    pops[openKind].hidden = true;
    if (anchorEl) anchorEl.setAttribute("aria-expanded", "false");
    openKind = "";
    anchorEl = null;
    window.clearInterval(timer);
  }

  function openPop(kind, anchor) {
    if (openKind === kind && anchorEl === anchor) {
      closePop();
      return;
    }
    closePop();
    if (!anchor) return;
    if (kind === "office" && stage()) stage().releaseLook();
    ensureScene();
    openKind = kind;
    anchorEl = anchor;
    anchor.setAttribute("aria-expanded", "true");
    const pop = pops[kind];
    pop.hidden = false;
    paint();
    place();
    timer = window.setInterval(paint, 1000);
  }

  function anchorFor(kind) {
    return VIEWS[kind].anchors.map((id) => document.getElementById(id)).find((node) => node && node.offsetParent) ||
      document.getElementById(VIEWS[kind].anchors[0]);
  }

  window.openScreenPanel = function () {
    const view = document.body.dataset.view || "";
    if (view === "office") {
      openPop("office", anchorFor("office"));
      return;
    }
    if (view !== "voice" && window.bcdGoToVoice) window.bcdGoToVoice();
    window.requestAnimationFrame(() => {
      if (document.body.dataset.view === "voice") openPop("voice", anchorFor("voice"));
    });
  };

  Object.entries(VIEWS).forEach(([kind, info]) => {
    info.anchors.forEach((id) => {
      const node = document.getElementById(id);
      if (!node) return;
      node.setAttribute("aria-haspopup", "dialog");
      node.setAttribute("aria-expanded", "false");
      node.addEventListener("click", (event) => {
        event.stopPropagation();
        openPop(kind, node);
      });
    });
  });

  let wideBefore = false;
  function setFocus2d(on) {
    const body = document.body;
    if (on === body.classList.contains("stage-focus")) return;
    if (on) wideBefore = body.classList.contains("stage-wide");
    body.classList.toggle("stage-focus", on);
    body.classList.toggle("stage-wide", on || wideBefore);
  }

  function playFromRow(row) {
    if (!row) return false;
    const input = row.querySelector("input");
    const value = input ? input.value.trim() : "";
    if (!value) {
      if (input) input.focus();
      return false;
    }
    ensureScene();
    let ok = false;
    try {
      if (window.showWallWeb) ok = window.showWallWeb(value) !== false;
      else if (window.showWallYoutube) {
        window.showWallYoutube(value);
        ok = true;
      } else if (window.officePlayYoutube) {
        window.officePlayYoutube(value);
        ok = true;
      }
    } catch (error) {
      if (window.bcdToast) window.bcdToast("Yayın açılamadı.", "error");
      return false;
    }
    const wall = window.officeWallState ? window.officeWallState() : null;
    const yt = window.officeYoutubeState ? window.officeYoutubeState() : null;
    if (ok && ((wall && (wall.url || wall.videoId)) || (yt && yt.videoId))) input.value = "";
    paint();
    return ok;
  }

  function webInput() {
    return pops[openKind] && pops[openKind].querySelector('[data-share-kind="web"] input');
  }

  async function onAction(event) {
    const target = event.target.closest("[data-share-action]");
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    const action = target.dataset.shareAction;
    const ctl = stage();
    const now = media();
    if (action === "share") {
      ensureScene();
      if (now.ownShare) {
        if (window.bcdStopOwnMedia) window.bcdStopOwnMedia("Ekran paylaşımı durduruldu.");
      } else if (window.officeStartShare) {
        await window.officeStartShare();
      }
    } else if (action === "stop" || action === "closeVideo" || action === "board") {
      if (action === "stop" && now.ownShare && window.bcdStopOwnMedia) window.bcdStopOwnMedia("Ekran paylaşımı durduruldu.");
      if (window.officeScreenBoard) window.officeScreenBoard();
      if (action === "board" && ctl && ctl.lights()) ctl.toggleLights();
    } else if (action === "focus2d") {
      setFocus2d(!document.body.classList.contains("stage-focus"));
    } else if (action === "angle") {
      if (ctl) ctl.toggleFocus();
    } else if (action === "lights") {
      if (ctl) ctl.toggleLights();
    } else if (action === "chipYt" || action === "chipWeb") {
      const input = webInput();
      if (input) {
        input.placeholder = action === "chipYt" ? "https://youtube.com/watch?v=..." : "https://...";
        input.focus();
      }
    } else if (action === "playWeb" || action === "playYt") {
      const row = target.closest(".share-pop-yt") || target.closest(".share-pop-web");
      playFromRow(row && row.classList.contains("share-pop-yt") ? row : (row && row.querySelector(".share-pop-yt")));
    }
    if (window.bcdPaintShareButtons) window.bcdPaintShareButtons();
    paint();
  }

  document.addEventListener("pointerdown", (event) => {
    if (!openKind) return;
    const pop = pops[openKind];
    if (pop.contains(event.target) || (anchorEl && anchorEl.contains(event.target))) return;
    closePop();
  }, true);

  window.addEventListener("keydown", (event) => {
    if (!openKind) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closePop();
      return;
    }
    if (event.key !== "Enter") return;
    const target = event.target;
    if (!target || target.tagName !== "INPUT") return;
    const row = target.closest(".share-pop-yt");
    const pop = pops[openKind];
    if (!row || !pop || !pop.contains(row)) return;
    event.preventDefault();
    event.stopPropagation();
    playFromRow(row);
  }, true);

  window.addEventListener("resize", place);
  new MutationObserver(() => {
    const view = document.body.dataset.view || "";
    if (openKind && openKind !== view) closePop();
    if (document.body.classList.contains("stage-focus") && view !== "voice") setFocus2d(false);
  }).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
  window.setInterval(() => {
    if (!document.body.classList.contains("stage-focus")) return;
    const now = media();
    if (!now.anyShare && !now.youtube && !now.web) setFocus2d(false);
  }, 1500);
})();
