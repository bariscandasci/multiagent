/* Okey 101 sürükle-bırak motoru: yalnız Pointer Events, tek aktif yönetici.
 * Tarayıcının native `draggable`ı kullanılmaz. Dinleyiciler `window` üzerinde bir kez kurulur; yeni `create`
 * çağrısı eskisini sökerek (destroy) dinleyici birikmesini önler. Sürüklerken taş imleci anında takip eder
 * (hayalet öğe transform ile her pointermove'da konumlanır; kare bekletilmez). */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Okey101Drag = api;
})(typeof self !== "undefined" ? self : this, function () {
  let active = null;

  function create(options) {
    if (active) active.destroy();
    const cfg = Object.assign({
      tileSelector: ".o101-tile",
      threshold: 4,
      canStart: () => true,
      onBegin: () => {},
      resolveTarget: () => null,
      onHover: () => {},
      onDrop: () => {},
      onCancel: () => {},
    }, options || {});
    let drag = null; // { el, pointerId, offX, offY, started, startX, startY, ghost, target }

    function ghostFor(el, x, y) {
      const rect = el.getBoundingClientRect();
      const ghost = el.cloneNode(true);
      ghost.removeAttribute("id");
      ghost.classList.add("o101-ghost");
      ghost.style.width = rect.width + "px";
      ghost.style.height = rect.height + "px";
      document.body.appendChild(ghost);
      drag.offX = x - rect.left;
      drag.offY = y - rect.top;
      return ghost;
    }

    function place(x, y) {
      if (drag && drag.ghost) drag.ghost.style.transform = "translate3d(" + (x - drag.offX) + "px," + (y - drag.offY) + "px,0)";
    }

    function finish(commit, x, y) {
      if (!drag) return;
      const current = drag;
      drag = null;
      if (current.ghost) current.ghost.remove();
      current.el.classList.remove("is-dragging");
      document.documentElement.classList.remove("o101-dragging");
      if (!current.started) return;
      cfg.onHover(null);
      if (commit) cfg.onDrop(current.el, cfg.resolveTarget(x, y), { x, y });
      else cfg.onCancel(current.el);
    }

    function onDown(event) {
      if (drag || (event.pointerType === "mouse" && event.button !== 0)) return;
      const el = event.target && event.target.closest ? event.target.closest(cfg.tileSelector) : null;
      if (!el || !cfg.canStart(el, event)) return;
      event.preventDefault();
      drag = { el, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, offX: 0, offY: 0, started: false, ghost: null, target: undefined };
    }

    function onMove(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (!drag.started) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < cfg.threshold) return;
        drag.started = true;
        drag.ghost = ghostFor(drag.el, drag.startX, drag.startY);
        drag.el.classList.add("is-dragging");
        document.documentElement.classList.add("o101-dragging");
        cfg.onBegin(drag.el);
      }
      place(event.clientX, event.clientY);
      const target = cfg.resolveTarget(event.clientX, event.clientY);
      const key = target ? JSON.stringify(target) : "";
      if (key !== drag.target) {
        drag.target = key;
        cfg.onHover(target);
      }
    }

    function onUp(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      finish(true, event.clientX, event.clientY);
    }

    function onCancel(event) {
      if (!drag || (event && event.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
      finish(false, 0, 0);
    }

    function onKey(event) {
      if (event.key === "Escape" && drag) finish(false, 0, 0);
    }

    window.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", onCancel);
    window.addEventListener("keydown", onKey, true);

    const manager = {
      get dragging() { return Boolean(drag && drag.started); },
      cancel: () => finish(false, 0, 0),
      destroy() {
        finish(false, 0, 0);
        window.removeEventListener("pointerdown", onDown);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("blur", onCancel);
        window.removeEventListener("keydown", onKey, true);
        if (active === manager) active = null;
      },
    };
    active = manager;
    return manager;
  }

  return { create, get active() { return active; } };
});
