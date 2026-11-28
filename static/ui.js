/* BCD Ofis — özel onay modalı ve toast bildirimleri (confirm/alert yerine). */
(function () {
  const STYLE_ID = "bcd-ui-styles";
  let openDialog = null;
  let toastHost = null;

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = [
      ".bcd-confirm-backdrop{position:fixed;inset:0;z-index:10050;display:grid;place-items:center;padding:1rem;",
      "background:rgba(0,0,0,.55);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);",
      "animation:bcd-fade-in .14s ease}",
      ".bcd-confirm-card{width:min(440px,100%);background:#2b2d31;color:#dbdee1;border-radius:12px;",
      "box-shadow:0 16px 48px rgba(0,0,0,.45);padding:1.15rem 1.2rem 1rem;font-family:inherit;",
      "animation:bcd-pop-in .16s ease;outline:none}",
      ".bcd-confirm-title{margin:0;font-size:1.15rem;font-weight:700;color:#f2f3f5;letter-spacing:-.01em}",
      ".bcd-confirm-message{margin:.65rem 0 0;font-size:.925rem;line-height:1.45;color:#b5bac1}",
      ".bcd-confirm-preview{margin:.85rem 0 0;padding:.7rem .8rem;border-radius:8px;background:#1e1f22;",
      "border:1px solid rgba(255,255,255,.06);color:#dbdee1;font-size:.85rem;line-height:1.4;",
      "max-height:5.5rem;overflow:hidden;white-space:pre-wrap;word-break:break-word}",
      ".bcd-confirm-actions{display:flex;justify-content:flex-end;gap:.55rem;margin-top:1.15rem}",
      ".bcd-confirm-btn{border:0;border-radius:8px;padding:.55rem 1rem;font:inherit;font-size:.875rem;",
      "font-weight:600;cursor:pointer;transition:background .12s ease,filter .12s ease}",
      ".bcd-confirm-btn:focus-visible{outline:2px solid #5865f2;outline-offset:2px}",
      ".bcd-confirm-btn.is-cancel{background:#4e5058;color:#fff}",
      ".bcd-confirm-btn.is-cancel:hover{background:#6d6f78}",
      ".bcd-confirm-btn.is-ok{background:#5865f2;color:#fff}",
      ".bcd-confirm-btn.is-ok:hover{filter:brightness(1.08)}",
      ".bcd-confirm-btn.is-danger{background:#da373c;color:#fff}",
      ".bcd-confirm-btn.is-danger:hover{filter:brightness(1.08)}",
      ".bcd-toast-host{position:fixed;right:1rem;bottom:1rem;z-index:10060;display:flex;",
      "flex-direction:column;gap:.55rem;pointer-events:none;max-width:min(360px,calc(100vw - 2rem))}",
      ".bcd-toast{pointer-events:auto;display:flex;align-items:flex-start;gap:.65rem;",
      "background:#2b2d31;color:#dbdee1;border-radius:10px;padding:.8rem .9rem;",
      "box-shadow:0 12px 32px rgba(0,0,0,.4);border:1px solid rgba(255,255,255,.06);",
      "animation:bcd-toast-in .22s ease;font-size:.875rem;line-height:1.4}",
      ".bcd-toast.is-out{animation:bcd-toast-out .22s ease forwards}",
      ".bcd-toast-icon{flex-shrink:0;width:1.25rem;height:1.25rem;border-radius:50%;",
      "display:grid;place-items:center;font-size:.7rem;font-weight:800;color:#fff;margin-top:.1rem}",
      ".bcd-toast.is-success .bcd-toast-icon{background:#3ba55d}",
      ".bcd-toast.is-error .bcd-toast-icon{background:#da373c}",
      ".bcd-toast.is-info .bcd-toast-icon{background:#5865f2}",
      ".bcd-toast-body{flex:1;min-width:0}",
      ".bcd-toast-title{font-weight:700;color:#f2f3f5;margin:0 0 .15rem;font-size:.8rem}",
      ".bcd-toast-text{margin:0;color:#b5bac1;word-break:break-word}",
      "@keyframes bcd-fade-in{from{opacity:0}to{opacity:1}}",
      "@keyframes bcd-pop-in{from{opacity:0;transform:translateY(8px) scale(.97)}to{opacity:1;transform:none}}",
      "@keyframes bcd-toast-in{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}",
      "@keyframes bcd-toast-out{to{opacity:0;transform:translateY(8px)}}",
    ].join("");
    document.head.appendChild(style);
  }

  function truncate(text, max) {
    const value = String(text || "").trim();
    if (!value) return "";
    return value.length > max ? value.slice(0, max - 1) + "…" : value;
  }

  function closeDialog(result) {
    if (!openDialog) return;
    const { backdrop, onKey, resolve } = openDialog;
    openDialog = null;
    document.removeEventListener("keydown", onKey, true);
    backdrop.remove();
    resolve(Boolean(result));
  }

  /**
   * @param {{title?:string,message?:string,confirmText?:string,cancelText?:string,danger?:boolean,preview?:string}} options
   * @returns {Promise<boolean>}
   */
  window.bcdConfirm = function bcdConfirm(options) {
    const opts = options && typeof options === "object" ? options : { message: String(options || "") };
    ensureStyles();
    if (openDialog) closeDialog(false);
    return new Promise((resolve) => {
      const backdrop = document.createElement("div");
      backdrop.className = "bcd-confirm-backdrop";
      backdrop.setAttribute("role", "presentation");

      const card = document.createElement("div");
      card.className = "bcd-confirm-card";
      card.setAttribute("role", "alertdialog");
      card.setAttribute("aria-modal", "true");
      card.tabIndex = -1;

      const title = document.createElement("h2");
      title.className = "bcd-confirm-title";
      title.id = "bcd-confirm-title";
      title.textContent = opts.title || "Onay";
      card.setAttribute("aria-labelledby", "bcd-confirm-title");

      const message = document.createElement("p");
      message.className = "bcd-confirm-message";
      message.id = "bcd-confirm-message";
      message.textContent = opts.message || "";
      card.setAttribute("aria-describedby", "bcd-confirm-message");

      card.append(title, message);

      const previewText = truncate(opts.preview, 280);
      if (previewText) {
        const preview = document.createElement("div");
        preview.className = "bcd-confirm-preview";
        preview.textContent = previewText;
        card.appendChild(preview);
      }

      const actions = document.createElement("div");
      actions.className = "bcd-confirm-actions";

      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "bcd-confirm-btn is-cancel";
      cancel.textContent = opts.cancelText || "İptal";

      const ok = document.createElement("button");
      ok.type = "button";
      ok.className = "bcd-confirm-btn " + (opts.danger ? "is-danger" : "is-ok");
      ok.textContent = opts.confirmText || (opts.danger ? "Sil" : "Onayla");

      actions.append(cancel, ok);
      card.appendChild(actions);
      backdrop.appendChild(card);

      function onKey(event) {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          closeDialog(false);
        } else if (event.key === "Enter" && event.target === ok) {
          event.preventDefault();
          closeDialog(true);
        }
      }

      backdrop.addEventListener("click", (event) => {
        if (event.target === backdrop) closeDialog(false);
      });
      cancel.addEventListener("click", () => closeDialog(false));
      ok.addEventListener("click", () => closeDialog(true));

      openDialog = { backdrop, onKey, resolve };
      document.addEventListener("keydown", onKey, true);
      document.body.appendChild(backdrop);
      ok.focus();
    });
  };

  function ensureToastHost() {
    if (toastHost && document.body.contains(toastHost)) return toastHost;
    toastHost = document.createElement("div");
    toastHost.className = "bcd-toast-host";
    toastHost.setAttribute("aria-live", "polite");
    document.body.appendChild(toastHost);
    return toastHost;
  }

  const TOAST_ICONS = { success: "✓", error: "!", info: "i" };
  const TOAST_TITLES = { success: "Tamam", error: "Hata", info: "Bilgi" };

  /**
   * @param {string|{type?:'success'|'error'|'info',message?:string,title?:string,duration?:number}} options
   */
  window.bcdToast = function bcdToast(options) {
    ensureStyles();
    const opts = typeof options === "string"
      ? { type: "info", message: options }
      : (options && typeof options === "object" ? options : {});
    const type = ["success", "error", "info"].includes(opts.type) ? opts.type : "info";
    const host = ensureToastHost();
    const node = document.createElement("div");
    node.className = "bcd-toast is-" + type;
    node.setAttribute("role", "status");

    const icon = document.createElement("span");
    icon.className = "bcd-toast-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = TOAST_ICONS[type];

    const body = document.createElement("div");
    body.className = "bcd-toast-body";
    if (opts.title) {
      const title = document.createElement("p");
      title.className = "bcd-toast-title";
      title.textContent = opts.title;
      body.appendChild(title);
    } else if (type !== "info") {
      const title = document.createElement("p");
      title.className = "bcd-toast-title";
      title.textContent = TOAST_TITLES[type];
      body.appendChild(title);
    }
    const text = document.createElement("p");
    text.className = "bcd-toast-text";
    text.textContent = opts.message || "";
    body.appendChild(text);

    node.append(icon, body);
    host.appendChild(node);

    const duration = typeof opts.duration === "number" ? opts.duration : 3000;
    const timer = setTimeout(() => {
      node.classList.add("is-out");
      setTimeout(() => node.remove(), 220);
    }, duration);
    node.addEventListener("click", () => {
      clearTimeout(timer);
      node.classList.add("is-out");
      setTimeout(() => node.remove(), 220);
    });
    return node;
  };
})();
