// Kanal yönetimi: üzerine gelince düzenle/sil/kilit/izin ikonları, sağ tık menüsü,
// satır içi ad düzenleme ve silme onayı. Yalnız "Kanal yönetimi" yetkisi olanlara görünür.
// Kilit / rol / limit değişikliği WebSocket ile herkese anında yansır (collab.js).
(function () {
  const pane = document.getElementById("pane-team");
  if (!pane) return;

  const ICON_EDIT = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
  const ICON_TRASH = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
  const ICON_SAVE = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  const ICON_GEAR = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>';
  const ICON_LOCK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  const ICON_UNLOCK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.3-1.6"/></svg>';

  function canManage() {
    if (window.bcdCanManageChannels && window.bcdCanManageChannels()) return true;
    if (window.officeRole === "founder") return true;
    const role = window.bcdMyRoleId ? window.bcdMyRoleId() : "";
    return role === "owner" || role === "admin";
  }

  function canPin() {
    return Boolean(window.bcdCanPinChannels && window.bcdCanPinChannels()) || canManage();
  }

  function channelAccess(key) {
    const text = String(key || "");
    if (text.includes(":")) {
      const detail = window.bcdCommunityDetail ? window.bcdCommunityDetail(text.split(":")[0]) : null;
      return (detail && (detail.channels || []).find((item) => item.key === text)) || null;
    }
    const row = (window.bcdChannelCatalog ? window.bcdChannelCatalog() : []).find((item) => item.name === text);
    return row || null;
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
    const access = channelAccess(key) || {};
    return {
      key,
      kind,
      label,
      button,
      is_locked: Boolean(access.is_locked || access.is_private),
      allowed_roles: Array.isArray(access.allowed_roles) ? access.allowed_roles.slice() : [],
      max_users: Number(access.max_users != null ? access.max_users : access.user_limit) || 0,
      bitrate: Number(access.bitrate) || 64,
      is_stage: Boolean(access.is_stage),
      is_temp_generator: Boolean(access.is_temp_generator),
      is_temporary: Boolean(access.is_temporary),
      owner_id: String(access.owner_id || ""),
      chat_enabled: access.chat_enabled !== false,
      category_id: String(access.category_id || ""),
    };
  }

  function navButton(target) {
    const button = target && target.closest ? target.closest("button.nav-btn") : null;
    return channelOf(button) ? button : null;
  }

  // Sürükle-bırak sırasında tıklama/sağ tık menüsü sürüklemeyi bozmasın.
  let dragGuardUntil = 0;
  pane.addEventListener("dragstart", (event) => {
    const target = event.target;
    if (target && target.closest && target.closest(".ch-settings-btn")) return;
    const row = target && target.closest && target.closest(".community-channel, .channel-category-head");
    if (!row) return;
    dragGuardUntil = Date.now() + 500;
  }, true);
  pane.addEventListener("click", (event) => {
    if (event.target && event.target.closest && event.target.closest(".ch-settings-btn")) return;
    if (Date.now() < dragGuardUntil) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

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
    if (window.bcdToast) {
      window.bcdToast(text, bad ? "error" : "success");
      return;
    }
    document.querySelectorAll(".channel-toast").forEach((old) => old.remove());
    const node = document.createElement("div");
    node.className = "channel-toast" + (bad ? " is-bad" : "");
    node.setAttribute("role", "status");
    node.textContent = text;
    document.body.append(node);
    window.setTimeout(() => node.classList.add("is-out"), 2600);
    window.setTimeout(() => node.remove(), 3000);
  }

  // Hover araç çubuğu kaldırıldı — işlemler sağ tık menüsünde; sıralama sürükle-bırak ile.
  function hideTools() { /* no-op */ }

  async function toggleLock(info) {
    try {
      const next = !info.is_locked;
      const row = await api("/api/channels/" + encodeURIComponent(info.key), { method: "PATCH", body: { is_locked: next } });
      info.is_locked = Boolean(row && "is_locked" in row ? row.is_locked : next);
      if (info.button && window.bcdApplyChannelLockMark) {
        window.bcdApplyChannelLockMark(info.button, { is_locked: info.is_locked }, { animate: true });
      }
      const voice = info.kind === "voice";
      toast(info.is_locked
        ? (voice ? "Oda kilitlendi." : "Kanal kilitlendi.")
        : (voice ? "Oda kilidi açıldı." : "Kanal kilidi açıldı."));
    } catch (error) {
      toast(error.message, true);
    }
  }

  // ---- Sağ tık menüsü ----
  const menu = document.createElement("div");
  menu.className = "channel-menu";
  menu.hidden = true;
  menu.setAttribute("role", "menu");
  menu.innerHTML =
    '<button type="button" role="menuitem" data-act="pin"><span class="ch-menu-pin" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M16.5 4.5l3 3-2.2 2.2 3.4 6.1-1.7 1.7-6.1-3.4-2.2 2.2-3-3 8.8-8.8zm-9.2 9.9l-1.8 4.6 4.6-1.8 3.3-3.3-2.8-2.8-3.3 3.3z"/></svg></span><span data-pin-label>Kanala sabitle</span></button>' +
    '<button type="button" role="menuitem" data-act="lock"><span data-lock-ico>' + ICON_LOCK + '</span><span data-lock-label>Odayı Kilitle</span></button>' +
    '<button type="button" role="menuitem" data-act="access">' + ICON_GEAR + "<span>Kanal Ayarları</span></button>" +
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
    if (!button || (!canManage() && !canPin())) return;
    event.preventDefault();
    menuFor = channelOf(button);
    const manage = canManage();
    const pinItem = menu.querySelector('[data-act="pin"]');
    const pinLabel = menu.querySelector("[data-pin-label]");
    if (pinItem && pinLabel) {
      pinItem.hidden = !canPin();
      const name = String(menuFor.key || "").includes(":")
        ? String(menuFor.key).split(":").pop()
        : String(menuFor.key || "");
      const isPinned = Boolean(window.bcdIsChannelPinned && window.bcdIsChannelPinned(name));
      pinLabel.textContent = isPinned ? "Sabitlemeyi kaldır" : "Kanala sabitle";
      pinItem.dataset.pinned = isPinned ? "1" : "0";
      pinItem.dataset.channelName = name;
    }
    ["lock", "access", "edit", "delete"].forEach((act) => {
      const item = menu.querySelector('[data-act="' + act + '"]');
      if (item) item.hidden = !manage;
    });
    const lockItem = menu.querySelector('[data-act="lock"]');
    const lockLabel = menu.querySelector("[data-lock-label]");
    if (manage && lockItem && lockLabel) {
      lockItem.hidden = false;
      const voice = menuFor.kind === "voice";
      lockLabel.textContent = menuFor.is_locked ? "Kilidi Aç" : (voice ? "Odayı Kilitle" : "Kanalı Kilitle");
      const lockIco = lockItem.querySelector("[data-lock-ico]");
      if (lockIco) lockIco.innerHTML = menuFor.is_locked ? ICON_UNLOCK : ICON_LOCK;
    }
    menu.hidden = false;
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1;
    menu.style.left = Math.min(event.clientX / z, window.innerWidth / z - width - 8) + "px";
    menu.style.top = Math.min(event.clientY / z, window.innerHeight / z - height - 8) + "px";
    const first = menu.querySelector("button:not([hidden])");
    if (first) first.focus({ preventScroll: true });
  });
  menu.addEventListener("click", (event) => {
    const act = event.target.closest("[data-act]");
    const info = menuFor;
    closeMenu();
    if (!act || !info) return;
    if (act.dataset.act === "edit") startEdit(info);
    else if (act.dataset.act === "delete") confirmDelete(info);
    else if (act.dataset.act === "lock") toggleLock(info);
    else if (act.dataset.act === "access") {
      if (window.bcdOpenChannelSettings) window.bcdOpenChannelSettings(info, "perms");
      else openAccessModal(info);
    }
    else if (act.dataset.act === "pin" && window.bcdSetChannelPinned) {
      const name = act.dataset.channelName || String(info.key || "").split(":").pop();
      window.bcdSetChannelPinned(name, act.dataset.pinned !== "1");
    }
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
    const mark = (window.bcdTopics && window.bcdTopics.channelIcon)
      ? window.bcdTopics.channelIcon(info.kind === "voice" ? "voice" : "text")
      : (() => { const s = document.createElement("span"); s.className = "ch"; s.textContent = info.kind === "voice" ? "#" : "#"; return s; })();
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
    save.addEventListener("pointerdown", (event) => event.preventDefault());
    input.addEventListener("blur", () => window.setTimeout(cancel, 120));
  }

  // ---- Sesli oda / kanal ayarları modalı ----
  const access = document.createElement("div");
  access.className = "channel-access";
  access.hidden = true;
  access.innerHTML =
    '<div class="channel-access-card channel-access-card--wide" role="dialog" aria-modal="true" aria-labelledby="channel-access-title">' +
    '<h2 id="channel-access-title">Oda Ayarları</h2>' +
    '<p class="channel-access-sub" id="channel-access-sub"></p>' +
    '<label class="channel-access-field">Oda Adı<input id="channel-access-name" type="text" maxlength="40" autocomplete="off"></label>' +
    '<label class="channel-access-field" id="channel-access-cat-wrap" hidden>Kategori<select id="channel-access-category"><option value="">Kategorisiz</option></select></label>' +
    '<label class="channel-access-limit channel-access-slider" id="channel-access-limit-wrap">Kullanıcı Limiti <span id="channel-access-limit-val">Sınırsız</span>' +
    '<input id="channel-access-limit" type="range" min="0" max="99" step="1" value="0"></label>' +
    '<label class="channel-access-field" id="channel-access-bitrate-wrap">Ses Kalitesi (Bitrate)' +
    '<select id="channel-access-bitrate">' +
    '<option value="64">64 kbps</option><option value="128">128 kbps</option>' +
    '<option value="256">256 kbps</option><option value="384">384 kbps</option>' +
    "</select></label>" +
    '<fieldset class="channel-access-mode">' +
    '<legend>Oda Gizliliği</legend>' +
    '<label><input type="radio" name="access-mode" value="open"> Herkese Açık</label>' +
    '<label><input type="radio" name="access-mode" value="roles"> Kilitli / Özel Oda</label>' +
    '</fieldset>' +
    '<div class="channel-access-roles" id="channel-access-roles" hidden></div>' +
    '<label class="channel-access-field channel-access-check" id="channel-access-chat-wrap">' +
    '<input id="channel-access-chat" type="checkbox" checked> Oda içi metin sohbeti</label>' +
    '<div class="channel-access-actions">' +
    '<button type="button" class="danger-ghost" data-act="delete">Odayı Sil</button>' +
    '<span class="channel-access-spacer"></span>' +
    '<button type="button" class="ghost" data-act="cancel">Vazgeç</button>' +
    '<button type="button" class="primary" data-act="save">Kaydet</button>' +
    "</div></div>";
  document.body.append(access);
  let accessFor = null;

  function closeAccess() {
    access.hidden = true;
    accessFor = null;
  }

  function communityRoles() {
    const id = window.bcdActiveCommunity ? window.bcdActiveCommunity() : "bcd";
    const detail = window.bcdCommunityDetail ? window.bcdCommunityDetail(id) : null;
    return (detail && detail.roles) || [
      { id: "owner", name: "Kurucu" },
      { id: "admin", name: "Yönetici" },
      { id: "moderator", name: "Moderatör" },
      { id: "member", name: "Üye" },
    ];
  }

  function communityCategories() {
    const id = window.bcdActiveCommunity ? window.bcdActiveCommunity() : "bcd";
    const detail = window.bcdCommunityDetail ? window.bcdCommunityDetail(id) : null;
    return (detail && detail.categories) || [];
  }

  function syncLimitLabel() {
    const input = access.querySelector("#channel-access-limit");
    const label = access.querySelector("#channel-access-limit-val");
    if (!input || !label) return;
    const value = Number(input.value) || 0;
    label.textContent = value <= 0 ? "Sınırsız" : value + " kişi";
  }

  function openAccessModal(info) {
    accessFor = info;
    const voice = info.kind === "voice";
    access.querySelector("#channel-access-title").textContent = voice ? "Oda Ayarları" : "Kanal İzinleri";
    access.querySelector("#channel-access-sub").textContent =
      (voice ? "🔊 " : "#") + info.label;
    const nameInput = access.querySelector("#channel-access-name");
    nameInput.value = info.label || "";
    const roles = info.allowed_roles || [];
    const mode = info.is_locked || roles.length ? "roles" : "open";
    access.querySelectorAll('input[name="access-mode"]').forEach((input) => {
      input.checked = input.value === mode;
    });
    const box = access.querySelector("#channel-access-roles");
    box.replaceChildren();
    communityRoles().forEach((role) => {
      if (role.id === "owner") return;
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = role.id;
      input.checked = roles.includes(role.id);
      label.append(input, document.createTextNode(" " + (role.name || role.id)));
      box.append(label);
    });
    box.hidden = mode !== "roles";
    const limit = access.querySelector("#channel-access-limit");
    limit.value = String(Math.max(0, Math.min(99, Number(info.max_users) || 0)));
    syncLimitLabel();
    access.querySelector("#channel-access-limit-wrap").hidden = !voice;
    access.querySelector("#channel-access-bitrate-wrap").hidden = !voice;
    access.querySelector("#channel-access-chat-wrap").hidden = !voice;
    access.querySelector("#channel-access-bitrate").value = String([64, 128, 256, 384].includes(info.bitrate) ? info.bitrate : 64);
    access.querySelector("#channel-access-chat").checked = info.chat_enabled !== false;
    const cats = communityCategories();
    const catWrap = access.querySelector("#channel-access-cat-wrap");
    const catSelect = access.querySelector("#channel-access-category");
    catSelect.replaceChildren();
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = "Kategorisiz";
    catSelect.append(empty);
    cats.forEach((cat) => {
      const opt = document.createElement("option");
      opt.value = cat.id;
      opt.textContent = cat.name;
      if (String(info.category_id || "") === String(cat.id)) opt.selected = true;
      catSelect.append(opt);
    });
    catWrap.hidden = !cats.length;
    access.querySelector('[data-act="delete"]').hidden = !voice;
    access.hidden = false;
    access.querySelector('[data-act="save"]').focus();
  }

  access.addEventListener("input", (event) => {
    if (event.target && event.target.id === "channel-access-limit") syncLimitLabel();
  });

  access.addEventListener("change", (event) => {
    if (event.target && event.target.name === "access-mode") {
      access.querySelector("#channel-access-roles").hidden = event.target.value !== "roles";
    }
  });

  access.addEventListener("click", async (event) => {
    if (event.target === access) return closeAccess();
    const act = event.target.closest("[data-act]");
    if (!act || !accessFor) return;
    if (act.dataset.act === "cancel") return closeAccess();
    if (act.dataset.act === "delete") {
      closeAccess();
      return confirmDelete(accessFor);
    }
    if (act.dataset.act !== "save") return;
    const mode = (access.querySelector('input[name="access-mode"]:checked') || {}).value || "open";
    let allowed = [];
    if (mode === "roles") {
      allowed = Array.from(access.querySelectorAll("#channel-access-roles input:checked")).map((node) => node.value);
    }
    const maxUsers = Number(access.querySelector("#channel-access-limit").value) || 0;
    const label = " ".concat(access.querySelector("#channel-access-name").value).trim().replace(/^#+/, "").trim().replace(/\s+/g, " ");
    const body = {
      label: label.length >= 2 ? label : undefined,
      is_locked: mode === "roles",
      allowed_roles: allowed,
      max_users: accessFor.kind === "voice" ? maxUsers : 0,
    };
    if (accessFor.kind === "voice") {
      body.bitrate = Number(access.querySelector("#channel-access-bitrate").value) || 64;
      body.chat_enabled = Boolean(access.querySelector("#channel-access-chat").checked);
    }
    const catWrap = access.querySelector("#channel-access-cat-wrap");
    if (catWrap && !catWrap.hidden) body.category_id = access.querySelector("#channel-access-category").value || "";
    act.disabled = true;
    try {
      await api("/api/channels/" + encodeURIComponent(accessFor.key), { method: "PATCH", body });
      closeAccess();
      toast(accessFor.kind === "voice" ? "Oda ayarları güncellendi." : "Kanal izinleri güncellendi.");
    } catch (error) {
      toast(error.message, true);
    } finally {
      act.disabled = false;
    }
  });

  window.bcdConfirmDeleteChannel = confirmDelete;

  function ensureGear(button) {
    const info = channelOf(button);
    if (!button || !canManage() || !info) return;
    let host = button.closest(".community-channel, .channel-row-wrap");
    if (!host) {
      host = document.createElement("div");
      host.className = "channel-row-wrap";
      button.parentNode.insertBefore(host, button);
      host.append(button);
    }
    if (host.querySelector(":scope > .ch-settings-btn")) return;
    const gear = document.createElement("button");
    gear.type = "button";
    gear.className = "ch-settings-btn";
    gear.dataset.tip = "Kanal ayarları";
    gear.dataset.channelKey = info.key;
    gear.dataset.channelKind = info.kind;
    gear.dataset.channelLabel = info.label;
    gear.setAttribute("aria-label", "Kanal ayarları");
    gear.innerHTML = ICON_GEAR;
    gear.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const info = channelOf(button);
      if (info && window.bcdOpenChannelSettings) window.bcdOpenChannelSettings(info, "overview");
    });
    host.append(gear);
  }

  function decorateGears() {
    if (!canManage()) return;
    pane.querySelectorAll("button.nav-btn").forEach(ensureGear);
  }

  decorateGears();
  pane.addEventListener("mouseover", (event) => {
    const button = event.target.closest && event.target.closest("button.nav-btn");
    if (button) ensureGear(button);
  });
  if (window.MutationObserver) {
    new MutationObserver(decorateGears).observe(pane, { childList: true, subtree: true });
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
      name + " kanalını kalıcı olarak kapatmak istediğinize emin misiniz? Kanaldaki mesajlar ve geçmiş silinacaktır.";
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
    if (event.key === "Escape" && !access.hidden) {
      event.stopPropagation();
      closeAccess();
    }
  }, true);
})();
