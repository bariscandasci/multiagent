// Kanal yönetimi: üzerine gelince düzenle/sil ikonları, sağ tık menüsü, satır içi ad düzenleme ve
// silme onayı. Yalnız "Kanal yönetimi" yetkisi olanlara (sunucu sahibi / yönetici) görünür.
// Değişiklik herkese sunucunun gerçek zamanlı kanalıyla (WebSocket) anında yansır (collab.js).
(function () {
  const pane = document.getElementById("pane-team");
  if (!pane) return;

  const ICON_EDIT = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
  const ICON_TRASH = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
  const ICON_SAVE = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  function canManage() {
    return Boolean(window.bcdCanManageChannels && window.bcdCanManageChannels());
  }

  // Menüdeki bir düğmenin temsil ettiği kanal (anahtar, tür, görünen ad).
  function channelOf(button) {
    if (!button || !pane.contains(button) || button.hidden) return null;
    let key = "";
    let kind = "";
    if (button.id === "nav-office") {
      key = "room";
      kind = "voice";
    } else if (button.dataset.voiceNav) {
      key = button.dataset.voiceNav;
      kind = "voice";
    } else if (button.dataset.channelNav) {
      key = button.dataset.channelNav;
      kind = button.dataset.channelKind || "";
    }
    if (!key) return null;
    if (!kind) {
      const row = (window.bcdChannelCatalog ? window.bcdChannelCatalog() : []).find((item) => item.name === key);
      kind = row ? row.kind : "text";
    }
    const label = window.bcdChannelLabel ? window.bcdChannelLabel(key) : key;
    return { key, kind, label, button };
  }

  function navButton(target) {
    const button = target && target.closest ? target.closest("button.nav-btn") : null;
    return channelOf(button) ? button : null;
  }

  async function api(path, options) {
    const response = await fetch(path, {
      method: options.method,
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    let body = null;
    try { body = await response.json(); } catch (error) { body = null; }
    if (!response.ok) throw new Error((body && typeof body.detail === "string" && body.detail) || "İşlem tamamlanamadı.");
    return body;
  }

  function toast(text, bad) {
    document.querySelectorAll(".channel-toast").forEach((old) => old.remove());
    const node = document.createElement("div");
    node.className = "channel-toast" + (bad ? " is-bad" : "");
    node.setAttribute("role", "status");
    node.textContent = text;
    document.body.append(node);
    window.setTimeout(() => node.classList.add("is-out"), 2600);
    window.setTimeout(() => node.remove(), 3000);
  }

  // ---- Üzerine gelince beliren araç çubuğu ----
  const tools = document.createElement("div");
  tools.className = "channel-tools";
  tools.hidden = true;
  tools.innerHTML =
    '<button type="button" data-act="edit" title="Kanal adını düzenle" aria-label="Kanal adını düzenle">' + ICON_EDIT + "</button>" +
    '<button type="button" data-act="delete" title="Kanalı kapat / sil" aria-label="Kanalı kapat / sil">' + ICON_TRASH + "</button>";
  document.body.append(tools);
  let hovered = null;
  let hideTimer = 0;

  function placeTools(button) {
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1; // CSS zoom yedeği: görüntü px -> CSS px
    const rect = button.getBoundingClientRect();
    tools.hidden = false;
    const width = tools.offsetWidth || 52;
    // Sağdaki kişi sayacının üstüne binmesin diye düğmenin iç sağ kenarına hizalanır.
    tools.style.top = Math.round((rect.top + rect.height / 2) / z - tools.offsetHeight / 2) + "px";
    tools.style.left = Math.round(rect.right / z - width - 4) + "px";
  }

  function showTools(button) {
    window.clearTimeout(hideTimer);
    if (editing || !canManage()) return hideTools(true);
    hovered = button;
    button.classList.add("has-tools");
    placeTools(button);
  }

  function hideTools(now) {
    window.clearTimeout(hideTimer);
    const run = () => {
      tools.hidden = true;
      if (hovered) hovered.classList.remove("has-tools");
      hovered = null;
    };
    if (now) run();
    else hideTimer = window.setTimeout(run, 120);
  }

  pane.addEventListener("mouseover", (event) => {
    const button = navButton(event.target);
    if (button) showTools(button);
  });
  pane.addEventListener("mouseout", (event) => {
    const button = navButton(event.target);
    if (button && !button.contains(event.relatedTarget) && !tools.contains(event.relatedTarget)) hideTools(false);
  });
  tools.addEventListener("mouseenter", () => window.clearTimeout(hideTimer));
  tools.addEventListener("mouseleave", (event) => { if (!hovered || !hovered.contains(event.relatedTarget)) hideTools(false); });
  tools.addEventListener("click", (event) => {
    const act = event.target.closest("[data-act]");
    const info = channelOf(hovered);
    if (!act || !info) return;
    event.stopPropagation();
    hideTools(true);
    if (act.dataset.act === "edit") startEdit(info);
    else confirmDelete(info);
  });
  const scroller = pane.closest(".channel-scroll") || pane;
  scroller.addEventListener("scroll", () => hideTools(true), { passive: true });
  window.addEventListener("resize", () => hideTools(true));

  // ---- Sağ tık menüsü ----
  const menu = document.createElement("div");
  menu.className = "channel-menu";
  menu.hidden = true;
  menu.setAttribute("role", "menu");
  menu.innerHTML =
    '<button type="button" role="menuitem" data-act="edit">' + ICON_EDIT + "<span>Kanal Adını Düzenle</span></button>" +
    '<button type="button" role="menuitem" data-act="delete" class="is-danger">' + ICON_TRASH + "<span>Kanalı Kapat / Sil</span></button>";
  document.body.append(menu);
  let menuFor = null;

  function closeMenu() {
    menu.hidden = true;
    menuFor = null;
  }

  pane.addEventListener("contextmenu", (event) => {
    const button = navButton(event.target);
    if (!button || !canManage()) return;
    event.preventDefault();
    hideTools(true);
    menuFor = channelOf(button);
    menu.hidden = false;
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1; // CSS zoom yedeği: görüntü px -> CSS px
    menu.style.left = Math.min(event.clientX / z, window.innerWidth / z - width - 8) + "px";
    menu.style.top = Math.min(event.clientY / z, window.innerHeight / z - height - 8) + "px";
    const first = menu.querySelector("button");
    if (first) first.focus({ preventScroll: true });
  });
  menu.addEventListener("click", (event) => {
    const act = event.target.closest("[data-act]");
    const info = menuFor;
    closeMenu();
    if (!act || !info) return;
    if (act.dataset.act === "edit") startEdit(info);
    else confirmDelete(info);
  });
  document.addEventListener("pointerdown", (event) => { if (!menu.hidden && !menu.contains(event.target)) closeMenu(); });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !menu.hidden) closeMenu(); });
  window.addEventListener("blur", closeMenu);

  // ---- Satır içi ad düzenleme ----
  let editing = null;

  function startEdit(info) {
    if (editing) editing.cancel();
    const button = info.button;
    const form = document.createElement("form");
    form.className = "channel-edit";
    form.setAttribute("aria-label", "Kanal adını düzenle");
    const mark = document.createElement("span");
    mark.className = "ch";
    mark.textContent = info.kind === "voice" ? "🔊" : "#";
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = 40;
    input.value = info.label;
    input.setAttribute("aria-label", "Yeni kanal adı");
    const save = document.createElement("button");
    save.type = "submit";
    save.title = "Kaydet (Enter)";
    save.setAttribute("aria-label", "Kaydet");
    save.innerHTML = ICON_SAVE;
    form.append(mark, input, save);
    button.hidden = true;
    button.insertAdjacentElement("afterend", form);
    input.focus();
    input.select();
    let busy = false;

    const finish = () => {
      form.remove();
      button.hidden = false;
      if (editing === mine) editing = null;
    };
    const cancel = () => { if (!busy && editing === mine) finish(); };
    const mine = { cancel, key: info.key };
    editing = mine;

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      // Metin kanallarında # işaretini arayüz kendisi gösterir; yazılan # kaydedilmez.
      const label = " ".concat(input.value).trim().replace(/^#+/, "").trim().replace(/\s+/g, " ");
      if (label.length < 2) {
        form.classList.add("is-bad");
        input.focus();
        toast("Kanal adı boş olamaz (en az 2 karakter).", true);
        return;
      }
      if (label === info.label) return finish();
      busy = true;
      form.classList.add("is-busy");
      try {
        await api("/api/channels/" + encodeURIComponent(info.key), { method: "PATCH", body: { label } });
        busy = false;
        finish();
        toast("Kanal adı güncellendi.");
      } catch (error) {
        busy = false;
        form.classList.remove("is-busy");
        form.classList.add("is-bad");
        toast(error.message, true);
        input.focus();
      }
    });
    input.addEventListener("input", () => form.classList.remove("is-bad"));
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    });
    // Kaydet düğmesine basarken odak kaybı iptal etmesin.
    save.addEventListener("pointerdown", (event) => event.preventDefault());
    input.addEventListener("blur", () => window.setTimeout(cancel, 120));
  }

  // ---- Silme onayı ----
  const overlay = document.createElement("div");
  overlay.className = "channel-confirm";
  overlay.hidden = true;
  overlay.innerHTML =
    '<div class="channel-confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="channel-confirm-title" aria-describedby="channel-confirm-text">' +
    '<div class="channel-confirm-icon" aria-hidden="true">' + ICON_TRASH + "</div>" +
    '<h2 id="channel-confirm-title">Kanalı kapat</h2>' +
    '<p id="channel-confirm-text"></p>' +
    '<p class="channel-confirm-note" id="channel-confirm-note"></p>' +
    '<div class="channel-confirm-actions">' +
    '<button type="button" class="ghost" data-act="cancel">Vazgeç</button>' +
    '<button type="button" class="danger" data-act="ok">Kalıcı olarak kapat</button>' +
    "</div></div>";
  document.body.append(overlay);
  let pending = null;

  function closeConfirm() {
    overlay.hidden = true;
    pending = null;
  }

  function confirmDelete(info) {
    pending = info;
    const name = (info.kind === "voice" ? "🔊 " : "#") + info.label;
    overlay.querySelector("#channel-confirm-text").textContent =
      name + " kanalını kalıcı olarak kapatmak istediğinize emin misiniz? Kanaldaki mesajlar ve geçmiş silinecektir.";
    overlay.querySelector("#channel-confirm-note").textContent =
      info.kind === "voice" ? "Kanaldaki herkesin ses bağlantısı sonlandırılır." : "";
    const ok = overlay.querySelector('[data-act="ok"]');
    ok.disabled = false;
    ok.textContent = "Kalıcı olarak kapat";
    overlay.hidden = false;
    overlay.querySelector('[data-act="cancel"]').focus();
  }

  overlay.addEventListener("click", async (event) => {
    if (event.target === overlay) return closeConfirm();
    const act = event.target.closest("[data-act]");
    if (!act || !pending) return;
    if (act.dataset.act === "cancel") return closeConfirm();
    const info = pending;
    act.disabled = true;
    act.textContent = "Kapatılıyor…";
    try {
      await api("/api/channels/" + encodeURIComponent(info.key), { method: "DELETE" });
      closeConfirm();
      toast((info.kind === "voice" ? "🔊 " : "#") + info.label + " kanalı kapatıldı.");
    } catch (error) {
      act.disabled = false;
      act.textContent = "Kalıcı olarak kapat";
      toast(error.message, true);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !overlay.hidden) {
      event.stopPropagation();
      closeConfirm();
    }
  }, true);
})();
