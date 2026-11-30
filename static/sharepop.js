// Ekran paylaşımı / YouTube açılır pencereleri.
// İki ayrı pencere vardır, ikisi de kendi kontrol barındaki butonun hemen üstünde açılır:
//  - 2D sesli sohbet (#stage-share): ekran paylaşımı, YouTube videosu, sinema odak modu.
//  - 3D oda (#meet-share, #meet-wall): duvara ekran / YouTube yansıtma, ekran odak açısı,
//    sinema ışığı ve varsayılan durum panosu.
// Yayın durumu tektir (office.js: duvar ekranı, collab.js: paylaşım akışı ve oda senkronu); bu
// pencereler yalnız o ortak API'leri çağırır. 2D'de başlayan yayın 3D duvarda, 3D'de başlayan
// yayın 2D sahnede sürer.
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

  function youtubeForm(placeholder, submitLabel) {
    const form = el("form", "share-pop-yt");
    form.dataset.shareAction = "youtube";
    form.setAttribute("action", "#");
    form.setAttribute("method", "dialog");
    form.noValidate = true;
    const input = el("input");
    input.type = "text";
    input.inputMode = "url";
    input.placeholder = placeholder;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("aria-label", "YouTube bağlantısı");
    const go = el("button", "share-pop-btn is-primary", submitLabel);
    go.type = "submit";
    form.append(input, go);
    return form;
  }

  function webTvForm() {
    const wrap = el("div", "share-pop-web");
    const form = el("form", "share-pop-yt");
    form.dataset.shareAction = "web";
    form.setAttribute("action", "#");
    form.setAttribute("method", "dialog");
    form.noValidate = true;
    const input = el("input");
    input.type = "text";
    input.inputMode = "url";
    input.placeholder = "https://...";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("aria-label", "Web adresi");
    const go = el("button", "share-pop-btn is-primary", "TV'de paylaş");
    go.type = "submit";
    form.append(input, go);
    const chips = el("div", "share-pop-chips");
    const yt = el("button", "share-pop-chip", "YouTube");
    yt.type = "button";
    yt.dataset.shareAction = "chipYt";
    yt.title = "YouTube bağlantısı";
    const web = el("button", "share-pop-chip", "Web");
    web.type = "button";
    web.dataset.shareAction = "chipWeb";
    web.title = "Genel web adresi";
    chips.append(yt, web);
    wrap.append(form, chips);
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
        section("YouTube", youtubeForm("YouTube bağlantısı yapıştır", "Videoyu Başlat"),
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
        section("Web adresi", webTvForm(),
          button("closeVideo", "Yayını Kapat", "is-danger is-wide")),
        section("YouTube", youtubeForm("YouTube bağlantısı (isteğe bağlı)", "Duvara Yansıt")),
        section("Sahne", scene, button("board", "Varsayılan Durum Panosu", "is-wide is-quiet")),
        note,
      );
    }
    pop.addEventListener("click", onAction);
    pop.addEventListener("submit", onYoutube);
    document.body.append(pop);
    return pop;
  }

  const pops = { voice: buildPop("voice"), office: buildPop("office") };

  // ---- Ortak yayın durumu ----
  function media() {
    const state = window.bcdMediaState ? window.bcdMediaState() : {};
    const youtube = window.officeYoutubeState ? window.officeYoutubeState() : null;
    const wall = window.officeWallState ? window.officeWallState() : null;
    const wallShare = Boolean(window.officeShareStream && window.officeShareStream());
    const webLive = Boolean(wall && (wall.mode === "web" || wall.mode === "video") && wall.url);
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
    // Ortak ekran durumu 3D sahnenin duvar ekranında tutulur; sahne arka planda kurulur.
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

  // ---- Konumlandırma: butonun hemen üstü, ekran dışına taşmadan ----
  function place() {
    if (!openKind || !anchorEl) return;
    const pop = pops[openKind];
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1; // CSS zoom yedeği: görüntü px -> CSS px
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
    if (kind === "office" && stage()) stage().releaseLook(); // link yapıştırıp tıklayabilmek için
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

  // Kenar paneldeki paylaşım butonu, 3D duvara tıklama ve "Sunum Ekranı" buradan açar.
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

  // ---- Aksiyonlar ----
  // Sinema odak modu: yayın sahneyi kaplar, kenar kanal listesi gizlenir (stage-wide), kamera
  // kartları alt şeride küçülür. Kapanınca genişletme kullanıcının önceki seçimine döner.
  let wideBefore = false;
  function setFocus2d(on) {
    const body = document.body;
    if (on === body.classList.contains("stage-focus")) return;
    if (on) wideBefore = body.classList.contains("stage-wide");
    body.classList.toggle("stage-focus", on);
    body.classList.toggle("stage-wide", on || wideBefore);
  }

  async function onAction(event) {
    const target = event.target.closest("[data-share-action]");
    if (!target || target.tagName === "FORM") return;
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
      const input = pops[openKind] && pops[openKind].querySelector('form[data-share-action="web"] input');
      if (input) {
        input.placeholder = action === "chipYt" ? "https://youtube.com/watch?v=..." : "https://...";
        input.focus();
      }
    }
    if (window.bcdPaintShareButtons) window.bcdPaintShareButtons();
    paint();
  }

  function playFromInput(form) {
    if (!form) return false;
    const input = form.querySelector("input");
    const value = input ? input.value.trim() : "";
    if (!value) {
      if (input) input.focus();
      return false;
    }
    ensureScene();
    let ok = false;
    if (window.showWallWeb) ok = window.showWallWeb(value) !== false;
    else if (window.showWallYoutube) {
      window.showWallYoutube(value);
      ok = true;
    } else if (window.officePlayYoutube) {
      window.officePlayYoutube(value);
      ok = true;
    }
    const wall = window.officeWallState ? window.officeWallState() : null;
    const yt = window.officeYoutubeState ? window.officeYoutubeState() : null;
    if (ok && ((wall && (wall.url || wall.videoId)) || (yt && yt.videoId))) input.value = "";
    paint();
    return ok;
  }

  function onYoutube(event) {
    event.preventDefault();
    event.stopPropagation();
    playFromInput(event.target);
    return false;
  }

  // ---- Kapanma: dışarı tıklama, ESC, görünüm değişimi ----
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
    // Enter: form submit bazen Electron'da ana pencereyi yeniler; burada elle uygula.
    if (event.key === "Enter") {
      const target = event.target;
      if (!target || target.tagName !== "INPUT") return;
      const form = target.closest("form");
      const pop = pops[openKind];
      if (!form || !pop || !pop.contains(form)) return;
      event.preventDefault();
      event.stopPropagation();
      playFromInput(form);
    }
  }, true);
  window.addEventListener("resize", place);
  new MutationObserver(() => {
    const view = document.body.dataset.view || "";
    if (openKind && openKind !== view) closePop();
    // Sinema odak modu yalnız sesli sahnede ve yayın sürerken geçerlidir.
    if (document.body.classList.contains("stage-focus") && view !== "voice") setFocus2d(false);
  }).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
  window.setInterval(() => {
    if (!document.body.classList.contains("stage-focus")) return;
    const now = media();
    if (!now.anyShare && !now.youtube && !now.web) setFocus2d(false);
  }, 1500);
})();
