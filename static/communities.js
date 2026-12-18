(function () {
  // Topluluklar: sol çubuk, oluştur/katıl, ayarlar, roller ve rol gruplu üye listesi.
  // Yetkisiz butonlar gizlenir; asıl denetim sunucudadır (api/communities.py).
  const DEFAULT_ID = "bcd";
  const ACTIVE_KEY = "bcd-community";
  const MUTE_KEY = "bcd-community-mutes";
  const HIDE_MUTED_KEY = "bcd-hide-muted-channels";
  const GLOBAL_MUTE_KEY = "bcd-communities-global-mute";
  const SETTINGS_CATEGORIES = ["Education", "Technology", "Gaming", "Community"];
  const BOOST_GOALS = [2, 7, 14];
  const BOOST_PERKS = {
    1: [
      ["Hareketli sunucu logosu", true],
      ["720p / 60fps yayın ve kamera", true],
      ["24 ses paneli yuvası", true],
      ["128 kbps ses kalitesi", true],
      ["1.000 emoji kapasitesi", true],
      ["3D Ofis'te +2 ekstra AI Oda Botu", true],
      ["500 kanal / 250 rol", false],
    ],
    2: [
      ["1080p / 60fps yayın", true],
      ["256 kbps ses kalitesi", true],
      ["İki renkli rol gradyanı", true],
      ["50 MB dosya yükleme limiti", true],
      ["3D Ofis özel tema & duvar ekranı paketi", true],
      ["600 kanal / 300 rol", false],
    ],
    3: [
      ["384 kbps stüdyo ses", true],
      ["Hareketli sunucu afişi", true],
      ["Özel kalıcı davet URL'si", true],
      ["Sunucu etiketi ve rozeti", true],
      ["Sunucu bildirim sesi", true],
      ["Sunucu duvar kağıdı", true],
      ["100 MB dosya yükleme", true],
      ["750 kanal / 350 rol", false],
    ],
  };
  const state = { list: [], active: DEFAULT_ID, detail: null, online: new Set(), activities: {} };
  let tipNode = null;
  let tipTimer = 0;
  let ctxNode = null;
  let boostHoverTimer = 0;

  function readActive() {
    try { return localStorage.getItem(ACTIVE_KEY) || DEFAULT_ID; } catch (error) { return DEFAULT_ID; }
  }

  function writeActive(id) {
    try { localStorage.setItem(ACTIVE_KEY, id); } catch (error) { /* depolama kapalı */ }
  }

  async function api(path, options) {
    const init = Object.assign({ credentials: "same-origin" }, options || {});
    if (init.body && typeof init.body !== "string" && !(init.body instanceof FormData)) {
      init.body = JSON.stringify(init.body);
      init.headers = Object.assign({ "content-type": "application/json" }, init.headers || {});
    }
    const response = await fetch(path, init);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.detail || "İşlem yapılamadı.");
    return body;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (Array.isArray(text)) text.forEach((child) => { if (child) node.append(child); });
    else if (text instanceof Node) node.append(text);
    else if (text !== undefined) node.textContent = text;
    return node;
  }

  // Topluluk ayrıntıları önbelleği (hover / geçiş).
  const details = new Map();

  function hue(name) {
    const colors = ["#5865f2", "#3ba55d", "#faa61a", "#eb459e", "#ed4245", "#9b84ee", "#1e66f5"];
    let total = 0;
    for (const char of String(name || "T")) total += char.charCodeAt(0);
    return colors[total % colors.length];
  }

  // Merkezi avatar bileşeni (collab.js); fotoğraf yoksa renkli baş harfe döner.
  function paintAvatar(node, name, avatarUrl) {
    if (window.bcdAvatar) { window.bcdAvatar(node, { name, avatarUrl }); return; }
    node.style.background = hue(name);
    node.textContent = String(name || "?").trim().charAt(0).toUpperCase();
  }

  function initials(name) {
    return String(name || "T").split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part.charAt(0)).join("").toLocaleUpperCase("tr") || "T";
  }

  function iconUrl(icon) {
    return /^att-[a-f0-9]{24}$/.test(String(icon || "")) ? "/api/attachments/" + icon : "";
  }

  function has(permission) {
    return Boolean(state.detail && (state.detail.permissions || []).includes(permission));
  }

  function myRank() {
    return (state.detail && state.detail.role && state.detail.role.rank) || 0;
  }

  function readMutes() {
    try { return JSON.parse(localStorage.getItem(MUTE_KEY) || "{}") || {}; } catch (_) { return {}; }
  }
  function writeMutes(map) {
    try { localStorage.setItem(MUTE_KEY, JSON.stringify(map || {})); } catch (_) { /* yok */ }
  }
  function isMuted(id) {
    const until = Number((readMutes()[id] || {}).until || 0);
    if (!until) return false;
    if (until > 0 && until < Date.now()) {
      const map = readMutes();
      delete map[id];
      writeMutes(map);
      return false;
    }
    return true;
  }
  function hideMutedChannels() {
    try { return localStorage.getItem(HIDE_MUTED_KEY) === "1"; } catch (_) { return false; }
  }

  function communityCounts(item) {
    const detail = details.get(item.id) || (item.id === state.active ? state.detail : null);
    const members = (detail && detail.members) || [];
    const total = Number(item.member_count) || members.length || 1;
    let online = 0;
    if (members.length) {
      online = members.filter((row) => state.online.has(String(row.username || "").toLocaleLowerCase("tr"))).length;
    } else {
      online = Math.min(total, state.online.size);
    }
    return { online, total };
  }

  function ensureTip() {
    if (tipNode) return tipNode;
    tipNode = el("div", "community-tip");
    tipNode.hidden = true;
    document.body.append(tipNode);
    return tipNode;
  }

  function hideTip() {
    if (tipTimer) window.clearTimeout(tipTimer);
    tipTimer = 0;
    if (!tipNode) return;
    tipNode.classList.remove("is-on");
    tipNode.hidden = true;
  }

  function voiceChannelsOf(communityId) {
    try { return (window.bcdVoiceChannelsOf && window.bcdVoiceChannelsOf(communityId)) || []; } catch (_) { return []; }
  }

  // Avatar yığını: ilk 5 kişi hafifçe üst üste biner, fazlası +N rozetiyle gösterilir.
  function avatarStack(people) {
    const stack = el("span", "community-tip-stack");
    people.slice(0, 5).forEach((person) => {
      const face = el("span", "community-tip-avatar");
      const url = person.avatar ? iconUrl(person.avatar) : "";
      if (url) {
        const img = el("img");
        img.src = url;
        img.alt = "";
        face.append(img);
      } else {
        face.textContent = initials(person.name || "?");
        face.style.background = hue(person.name || "?");
      }
      stack.append(face);
    });
    if (people.length > 5) stack.append(el("span", "community-tip-avatar is-more", "+" + (people.length - 5)));
    return stack;
  }

  function nameSummary(people) {
    const names = people.map((person) => (person.name || "").split(" ")[0]).filter(Boolean);
    return names.length > 3 ? names.slice(0, 3).join(", ") + " +" + (names.length - 3) : names.join(", ");
  }

  let tipAnchor = null;
  let tipItem = null;

  function showTip(anchor, item) {
    tipAnchor = anchor;
    tipItem = item;
    const tip = ensureTip();
    const counts = communityCounts(item);
    tip.replaceChildren(
      el("p", "community-tip-name", String(item.name || "").toLocaleUpperCase("tr")),
      el("div", "community-tip-meta", [
        (() => {
          const span = el("span");
          span.append(el("i", "community-tip-dot is-online"), document.createTextNode(counts.online + " çevrimiçi"));
          return span;
        })(),
        (() => {
          const span = el("span");
          span.append(el("i", "community-tip-dot"), document.createTextNode(counts.total + " üye"));
          return span;
        })(),
      ]),
    );
    // Seste olan varsa: ince çizgi + kanal bazında avatar yığını ve isimler (kimse yoksa sade görünüm).
    const live = voiceChannelsOf(item.id);
    if (live.length) {
      const box = el("div", "community-tip-voice");
      live.forEach((channel) => {
        const row = el("div", "community-tip-vrow");
        row.append(el("span", "community-tip-vname", [el("i", "community-tip-speaker"), el("b", "", channel.label)]));
        row.append(el("span", "community-tip-vpeople", [avatarStack(channel.people), el("small", "", nameSummary(channel.people))]));
        box.append(row);
      });
      tip.append(box);
    }
    tip.hidden = false;
    const rect = anchor.getBoundingClientRect();
    tip.style.left = Math.round(rect.right + 14) + "px";
    const height = tip.offsetHeight || 60;
    const top = Math.round(rect.top + rect.height / 2 - 22);
    tip.style.top = Math.max(8, Math.min(top, window.innerHeight - height - 8)) + "px";  // ekran dışına taşmaz
    requestAnimationFrame(() => tip.classList.add("is-on"));
  }

  // Sunucu ikonunda aktif ses rozeti: en az 1 kişi seste ise sağ üstte yeşil hoparlör.
  function paintRailVoice() {
    const mark = (node, communityId) => {
      if (!node) return;
      const live = voiceChannelsOf(communityId).length > 0;
      let badge = node.querySelector(".community-voice-badge");
      if (live && !badge) {
        badge = el("span", "community-voice-badge");
        badge.title = "Sesli sohbet aktif";
        badge.setAttribute("aria-label", "Sesli sohbet aktif");
        node.append(badge);
      }
      if (badge) badge.hidden = !live;
    };
    document.querySelectorAll("#community-rail .community-bubble[data-community]").forEach((node) => mark(node, node.dataset.community));
    mark(document.querySelector(".rail-logo-wrap"), DEFAULT_ID);
    if (tipNode && !tipNode.hidden && tipAnchor && tipItem && tipAnchor.isConnected) showTip(tipAnchor, tipItem);
  }
  let railVoiceTimer = 0;
  const scheduleRailVoice = () => {
    window.clearTimeout(railVoiceTimer);
    railVoiceTimer = window.setTimeout(paintRailVoice, 250);
  };
  window.addEventListener("bcd:presence", scheduleRailVoice);
  window.addEventListener("bcd:voice", scheduleRailVoice);
  window.setInterval(() => { if (!document.hidden) paintRailVoice(); }, 3000);

  function closeContextMenu() {
    if (ctxNode) ctxNode.remove();
    ctxNode = null;
    const brand = document.getElementById("community-brand-btn");
    if (brand) brand.setAttribute("aria-expanded", "false");
  }

  function placeMenu(node, x, y) {
    document.body.append(node);
    const pad = 8;
    const w = node.offsetWidth;
    const h = node.offsetHeight;
    const left = Math.max(pad, Math.min(x, window.innerWidth - w - pad));
    const top = Math.max(pad, Math.min(y, window.innerHeight - h - pad));
    node.style.left = left + "px";
    node.style.top = top + "px";
  }

  function menuItem(label, onClick, opts) {
    const btn = el("button", (opts && opts.danger) ? "is-danger" : "", label);
    btn.type = "button";
    btn.setAttribute("role", "menuitem");
    if (opts && opts.right) {
      const wrap = el("span");
      wrap.textContent = opts.right;
      btn.append(wrap);
    }
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      closeContextMenu();
      onClick();
    });
    return btn;
  }

  function openInviteModal(communityId) {
    const detail = (communityId === state.active ? state.detail : details.get(communityId)) || state.detail;
    if (!detail) return;
    const card = modal("Üye davet et");
    const code = detail.invite_code || "";
    const link = window.location.origin + "/app?invite=" + encodeURIComponent(code || "");
    const box = el("div", "cs-invite-card");
    box.append(el("strong", "cs-invite-code", code || "—"));
    box.append(el("p", "cs-invite-link", link));
    const actions = el("div", "cs-actions");
    const copy = el("button", "community-primary", "Davet kodunu kopyala");
    copy.type = "button";
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(code || link);
        if (window.bcdToast) window.bcdToast("Davet kodu kopyalandı.", "success");
        else toast("Davet kodu kopyalandı.");
      } catch (_) { toast("Kopyalanamadı."); }
    });
    actions.append(copy);
    if (has("manage_server") && communityId === state.active && communityId !== DEFAULT_ID) {
      const renew = el("button", "", "Yeni kod üret");
      renew.type = "button";
      renew.addEventListener("click", async () => {
        try {
          const next = (await api("/api/communities/" + communityId + "/invite", { method: "POST" })).invite_code;
          box.querySelector(".cs-invite-code").textContent = next;
          box.querySelector(".cs-invite-link").textContent = window.location.origin + "/app?invite=" + encodeURIComponent(next);
          await refresh();
        } catch (error) { toast(error.message); }
      });
      actions.append(renew);
    }
    box.append(actions);
    card.append(box);
  }

  function openContextMenu(x, y, communityId) {
    closeContextMenu();
    hideTip();
    const item = state.list.find((row) => row.id === communityId) || { id: communityId, name: "Topluluk" };
    const menu = el("div", "community-ctx");
    menu.setAttribute("role", "menu");
    ctxNode = menu;

    menu.append(menuItem("Üye davet et", () => {
      if (communityId !== state.active) select(communityId).then(() => openInviteModal(communityId));
      else openInviteModal(communityId);
    }));

    const canOpenSettings = communityId === state.active
      ? (has("manage_server") || has("manage_roles") || window.officeRole === "founder")
      : true;
    if (canOpenSettings) {
      menu.append(menuItem("Topluluk ayarları", async () => {
        if (communityId !== state.active) await select(communityId);
        if (!(has("manage_server") || has("manage_roles") || window.officeRole === "founder")) {
          toast("Bu topluluk için ayar yetkiniz yok.");
          return;
        }
        openSettings();
      }));
    }

    menu.append(menuItem("Kanal oluştur", async () => {
      if (communityId !== state.active) await select(communityId);
      if (!has("manage_channels")) return toast("Kanal oluşturma yetkiniz yok.");
      if (window.openChannelModal) window.openChannelModal("text");
    }));
    menu.append(menuItem("Kategori oluştur", async () => {
      if (communityId !== state.active) await select(communityId);
      if (!has("manage_channels")) return toast("Kategori oluşturma yetkiniz yok.");
      openCategoryModal();
    }));

    menu.append(menuItem("Topluluğa takviye yap", async () => {
      if (communityId !== state.active) await select(communityId);
      openBoostModal();
    }));
    menu.append(menuItem("Bildirim ayarları", async () => {
      if (communityId !== state.active) await select(communityId);
      openNotifyPanel();
    }));
    menu.append(menuItem("Gizlilik ayarları", async () => {
      if (communityId !== state.active) await select(communityId);
      openPrivacyPanel();
    }));

    const hideRow = el("label", "community-ctx-item");
    const hideBox = el("input", "community-ctx-check");
    hideBox.type = "checkbox";
    hideBox.checked = hideMutedChannels();
    hideBox.addEventListener("click", (event) => event.stopPropagation());
    hideBox.addEventListener("change", () => {
      try { localStorage.setItem(HIDE_MUTED_KEY, hideBox.checked ? "1" : "0"); } catch (_) { /* yok */ }
      paintChannelList();
      if (window.bcdToast) window.bcdToast(hideBox.checked ? "Sessize alınan kanallar gizlenecek." : "Tüm kanallar görünür.", "success");
    });
    hideRow.append(document.createTextNode("Sessize alınmış kanalları gizle"), hideBox);
    menu.append(hideRow);

    menu.append(el("div", "community-ctx-sep"));

    menu.append(menuItem("Mesajlarımı sil", async () => {
      const ok = await window.bcdConfirm({
        title: "Mesajlarımı sil",
        message: "Bu topluluktaki tüm mesajlarınız kalıcı olarak silinsin mi?",
        confirmText: "Sil",
        cancelText: "İptal",
        danger: true,
      });
      if (!ok) return;
      try {
        const result = await api("/api/communities/" + communityId + "/clear-my-messages", { method: "POST" });
        if (window.bcdToast) window.bcdToast((result.deleted || 0) + " mesaj silindi.", "success");
        else toast((result.deleted || 0) + " mesaj silindi.");
      } catch (error) { toast(error.message); }
    }, { danger: true }));

    menu.append(menuItem("Topluluk kimliğini kopyala", async () => {
      try {
        await navigator.clipboard.writeText(communityId);
        if (window.bcdToast) window.bcdToast("Topluluk kimliği kopyalandı.", "success");
        else toast("Topluluk kimliği kopyalandı.");
      } catch (_) { toast("Kopyalanamadı."); }
    }));

    const muteWrap = el("div");
    muteWrap.style.position = "relative";
    const muteBtn = el("button", "", "Topluluğu sessize al");
    muteBtn.type = "button";
    muteBtn.setAttribute("role", "menuitem");
    const sub = el("div", "community-ctx-sub");
    sub.hidden = true;
    const durations = [
      ["15 dakika", 15 * 60 * 1000],
      ["1 saat", 60 * 60 * 1000],
      ["8 saat", 8 * 60 * 60 * 1000],
      ["24 saat", 24 * 60 * 60 * 1000],
      ["Ben tekrar açana kadar", -1],
    ];
    durations.forEach(([label, ms]) => {
      sub.append(menuItem(label, () => {
        const map = readMutes();
        map[communityId] = { until: ms < 0 ? -1 : Date.now() + ms };
        writeMutes(map);
        if (window.bcdToast) window.bcdToast(item.name + " sessize alındı.", "success");
        else toast(item.name + " sessize alındı.");
      }));
    });
    if (isMuted(communityId)) {
      sub.append(menuItem("Sessizi kaldır", () => {
        const map = readMutes();
        delete map[communityId];
        writeMutes(map);
        toast("Sessiz kaldırıldı.");
      }));
    }
    muteBtn.addEventListener("mouseenter", () => { sub.hidden = false; });
    muteWrap.addEventListener("mouseleave", () => { sub.hidden = true; });
    muteWrap.append(muteBtn, sub);
    menu.append(muteWrap);

    placeMenu(menu, x, y);
  }

  // ---- Sol çubuk ----
  function paintRail() {
    const rail = document.getElementById("community-rail");
    if (!rail) return;
    rail.replaceChildren();
    state.list.forEach((item) => {
      if (item.default) return;
      const button = el("button", "community-bubble" + (item.id === state.active ? " is-on" : ""));
      button.dataset.community = item.id;
      if (window.bcdUnread && window.bcdUnread.community(item.id)) button.classList.add("has-unread");
      button.type = "button";
      button.setAttribute("aria-label", item.name);
      const url = iconUrl(item.icon);
      if (url) {
        const img = el("img");
        img.src = url;
        img.alt = "";
        button.append(img);
      } else {
        button.textContent = initials(item.name);
        button.style.background = hue(item.name);
      }
      button.addEventListener("click", () => select(item.id));
      button.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        openContextMenu(event.clientX, event.clientY, item.id);
      });
      button.addEventListener("mouseenter", () => {
        prefetch(item.id);
        if (tipTimer) window.clearTimeout(tipTimer);
        tipTimer = window.setTimeout(() => showTip(button, item), 180);
      });
      button.addEventListener("mouseleave", hideTip);
      rail.append(button);
    });
    paintRailVoice();
    const logo = document.querySelector(".rail-logo");
    if (logo) {
      logo.classList.toggle("is-on", state.active === DEFAULT_ID);
      logo.setAttribute("role", "button");
      logo.tabIndex = 0;
      logo.setAttribute("aria-label", "ComWit");
      logo.oncontextmenu = (event) => {
        event.preventDefault();
        openContextMenu(event.clientX, event.clientY, DEFAULT_ID);
      };
      logo.onmouseenter = () => {
        const item = state.list.find((row) => row.id === DEFAULT_ID) || { id: DEFAULT_ID, name: "ComWit", member_count: 1 };
        if (tipTimer) window.clearTimeout(tipTimer);
        tipTimer = window.setTimeout(() => showTip(logo, item), 180);
      };
      logo.onmouseleave = hideTip;
    }
  }

  // ---- Kanallar ----
  function paintChannels() {
    paintChannelList();
    if (window.bcdPaintUnread) window.bcdPaintUnread();
  }

  // Okunmamış mesajı olan topluluğun baloncuğunda nokta.
  window.addEventListener("bcd:unread", () => {
    document.querySelectorAll(".community-bubble[data-community]").forEach((button) => {
      button.classList.toggle("has-unread", Boolean(window.bcdUnread && window.bcdUnread.community(button.dataset.community)));
    });
  });

  function collapsedCats() {
    try { return JSON.parse(localStorage.getItem("bcd-collapsed-cats") || "{}") || {}; } catch (_) { return {}; }
  }
  function setCatCollapsed(catId, on) {
    const map = collapsedCats();
    const key = state.active + ":" + catId;
    if (on) map[key] = 1; else delete map[key];
    try { localStorage.setItem("bcd-collapsed-cats", JSON.stringify(map)); } catch (_) { /* yok */ }
  }
  function isCatCollapsed(catId) {
    const map = collapsedCats();
    const key = state.active + ":" + catId;
    if (key in map) return Boolean(map[key]);
    const row = ((state.detail && state.detail.categories) || []).find((item) => item.id === catId);
    return Boolean(row && row.collapsed);
  }

  function canPinChannels() {
    if (has("pin_channels") || has("manage_channels") || has("manage_server")) return true;
    if (window.officeRole === "founder") return true;
    const role = state.detail && state.detail.role;
    return Boolean(role && (role.id === "owner" || role.id === "admin"));
  }

  // Sabitlenenler dışındaki kanallar: herkes kendi düzenini sürükleyebilir.
  function canReorderPersonal() {
    return Boolean(state.detail);
  }

  function canReorderChannels() {
    return canPinChannels() || canReorderPersonal();
  }

  function channelVisible(channel) {
    if (!channel || !window.bcdChannelPerm) return true;
    return window.bcdChannelPerm(channel.key || channel.name, "view");
  }

  function appendChannelRow(box, channel, mark, opts) {
    if (!channelVisible(channel)) return;
    const options = opts || {};
    const pinned = Boolean(options.pinned);
    const block = el("div", "community-channel-block" + (pinned ? " is-pinned-channel" : ""));
    const name = channel.name || String(channel.key || "").split(":").pop();
    const kind = channel.kind === "voice" ? "voice" : "text";
    block.dataset.channelKey = channel.key;
    block.dataset.channelName = name;
    block.dataset.categoryId = channel.category_id || "";
    block.dataset.channelKind = kind;
    block.dataset.pinned = pinned ? "1" : "0";
    const canDrag = pinned ? canPinChannels() : canReorderPersonal();
    if (canDrag) block.classList.add("is-reorderable");

    const row = el("div", "community-channel");
    row.dataset.channelKey = channel.key;
    row.dataset.channelName = name;
    row.dataset.categoryId = channel.category_id || "";
    row.dataset.channelKind = kind;
    row.dataset.pinned = pinned ? "1" : "0";

    const button = el("button", "nav-btn");
    button.type = "button";
    button.dataset.channelNav = channel.key;
    button.dataset.channelKind = kind;
    if (kind === "voice") button.dataset.voiceNav = channel.key;
    const labelText = channel.is_temp_generator && !String(channel.label || "").includes("➕")
      ? ("➕ " + (channel.label || "Özel Oda Oluştur"))
      : channel.label;
    if (pinned) {
      const pin = el("span", "ch-pin-mark");
      pin.setAttribute("aria-hidden", "true");
      pin.title = "Sabitlenmiş kanal";
      pin.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.5 4.5l3 3-2.2 2.2 3.4 6.1-1.7 1.7-6.1-3.4-2.2 2.2-3-3 8.8-8.8zm-9.2 9.9l-1.8 4.6 4.6-1.8 3.3-3.3-2.8-2.8-3.3 3.3z"/></svg>';
      button.append(pin);
    }
    button.append(el("span", "ch-name", labelText));
    if (window.bcdEnsureChannelIcon) window.bcdEnsureChannelIcon(button, kind === "voice" ? "voice" : "text", channel);
    else if (window.bcdTopics && window.bcdTopics.channelIcon) {
      button.prepend(window.bcdTopics.channelIcon(kind === "voice" ? "voice" : "text", channel));
    } else {
      button.prepend(el("span", "ch", mark));
    }
    if (window.bcdApplyChannelLockMark) window.bcdApplyChannelLockMark(button, channel);
    const bare = String(channel.name || channel.key || "");
    if (bare === "genel" || channel.key === "genel") button.id = "nav-genel";
    if (bare === "projeler" || channel.key === "projeler") button.id = "nav-projeler";
    if (bare === "room" || channel.key === "room") {
      button.id = "nav-office";
      const count = el("span", "ml-auto text-[11px] text-zinc-500", "0");
      count.id = "room-count";
      button.append(count);
    }
    button.addEventListener("click", (event) => {
      if (block.dataset.dragMoved === "1") {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (kind === "text") {
        if (window.openChannel) window.openChannel(channel.key);
      } else if (window.joinVoice) {
        window.joinVoice(channel.key, channel.label);
      }
    });
    row.append(button);
    if (canPinChannels()) {
      const gear = el("button", "ch-settings-btn");
      gear.type = "button";
      gear.title = "Kanal ayarları";
      gear.setAttribute("aria-label", "Kanal ayarları");
      gear.dataset.channelKey = channel.key;
      gear.dataset.channelKind = kind;
      gear.dataset.channelLabel = channel.label || name;
      gear.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>';
      const openGear = (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!window.bcdOpenChannelSettings) return;
        window.bcdOpenChannelSettings({
          key: channel.key,
          kind,
          label: channel.label || name,
          button,
          is_locked: Boolean(channel.is_locked || channel.is_private),
          allowed_roles: Array.isArray(channel.allowed_roles) ? channel.allowed_roles.slice() : [],
          max_users: Number(channel.max_users != null ? channel.max_users : channel.user_limit) || 0,
          bitrate: Number(channel.bitrate) || 64,
          is_stage: Boolean(channel.is_stage),
          is_temp_generator: Boolean(channel.is_temp_generator),
          is_temporary: Boolean(channel.is_temporary),
          owner_id: String(channel.owner_id || ""),
          chat_enabled: channel.chat_enabled !== false,
          category_id: String(channel.category_id || ""),
        }, "overview");
      };
      gear.addEventListener("click", openGear);
      row.append(gear);
    }
    if (canDrag) {
      const handle = el("span", "channel-drag-handle");
      handle.title = pinned ? "Sabit sırayı sürükle (herkese)" : "Kişisel sıranı sürükle";
      handle.setAttribute("aria-label", "Kanalı sürükle");
      handle.setAttribute("role", "button");
      handle.tabIndex = 0;
      handle.textContent = "⋮⋮";
      handle.draggable = true;
      row.append(handle);
    }
    block.append(row);
    if (kind === "voice" && !channel.is_temp_generator) {
      const roster = el("ul", "voice-roster");
      roster.dataset.voiceRoster = channel.key;
      if (bare === "room" || channel.key === "room") roster.id = "voice-roster";
      block.append(roster);
    }
    box.append(block);
  }

  const pinnedLayoutCache = new Map();
  const personalOrderCache = new Map();
  const PERSONAL_LS_KEY = "bcd-channel-order-personal";
  const ORDER_LS_KEY = "bcd-channel-order";

  function readPersonalOrder(communityId) {
    try {
      const map = JSON.parse(localStorage.getItem(PERSONAL_LS_KEY) || "{}");
      if (Array.isArray(map[communityId]) && map[communityId].length) return map[communityId];
      const legacy = JSON.parse(localStorage.getItem(ORDER_LS_KEY) || "{}");
      return Array.isArray(legacy[communityId]) ? legacy[communityId] : [];
    } catch (_) {
      return [];
    }
  }

  function writePersonalOrder(communityId, order) {
    try {
      const map = JSON.parse(localStorage.getItem(PERSONAL_LS_KEY) || "{}");
      map[communityId] = order;
      localStorage.setItem(PERSONAL_LS_KEY, JSON.stringify(map));
    } catch (_) { /* depolama kapalı */ }
  }

  function pinnedFor(communityId) {
    return pinnedLayoutCache.get(communityId) || [];
  }

  function personalFor(communityId) {
    if (personalOrderCache.has(communityId)) return personalOrderCache.get(communityId) || [];
    return readPersonalOrder(communityId);
  }

  function sortByOrder(channels, order) {
    const rows = (order || []).filter((item) => item && item.name && !String(item.name).startsWith("__cat__:"));
    if (!rows.length || !Array.isArray(channels)) return channels;
    const rank = new Map(rows.map((item, index) => [item.name, index]));
    return channels.slice().sort((a, b) => {
      const ai = rank.has(a.name) ? rank.get(a.name) : 9999;
      const bi = rank.has(b.name) ? rank.get(b.name) : 9999;
      return ai - bi;
    });
  }

  function applySavedChannelOrder(channels, communityId) {
    const pinnedNames = new Set(pinnedFor(communityId).map((item) => item.name));
    const personal = personalFor(communityId).filter((item) => item && item.name && !pinnedNames.has(item.name));
    return sortByOrder(channels, personal.concat(pinnedFor(communityId)));
  }

  function applySavedCategoryOrder(categories, communityId) {
    const order = personalFor(communityId).concat(pinnedFor(communityId));
    if (!order.length || !Array.isArray(categories)) return categories;
    const rank = new Map();
    let score = 0;
    order.forEach((item) => {
      const cid = item && item.category_id;
      if (!cid || rank.has(cid)) return;
      rank.set(cid, score++);
    });
    if (!rank.size) return categories;
    return categories.slice().sort((a, b) => {
      const ai = rank.has(a.id) ? rank.get(a.id) : 9999;
      const bi = rank.has(b.id) ? rank.get(b.id) : 9999;
      return ai - bi;
    });
  }

  async function loadChannelLayout(communityId, force) {
    if (!communityId) return;
    const local = readPersonalOrder(communityId);
    if (!personalOrderCache.has(communityId) && local.length) personalOrderCache.set(communityId, local);
    if (pinnedLayoutCache.has(communityId) && !force) return;
    try {
      const body = await api("/api/channel-meta/layout/" + encodeURIComponent(communityId));
      const pinned = Array.isArray(body.pinned) ? body.pinned : [];
      pinnedLayoutCache.set(communityId, pinned);
      if (!personalOrderCache.has(communityId) || !personalFor(communityId).length) {
        const legacy = Array.isArray(body.order) ? body.order : [];
        const pinnedNames = new Set(pinned.map((item) => item.name));
        const seeded = legacy.filter((item) => item && item.name && !pinnedNames.has(item.name) && !String(item.name).startsWith("__cat__:"));
        if (seeded.length) {
          personalOrderCache.set(communityId, seeded);
          writePersonalOrder(communityId, seeded);
        }
      }
    } catch (_) {
      if (!pinnedLayoutCache.has(communityId)) pinnedLayoutCache.set(communityId, []);
    }
  }

  function collectDomOrder(box, pinnedOnly) {
    const order = [];
    const seen = new Set();
    const pushNode = (node, categoryId) => {
      const name = node.dataset.channelName;
      if (!name || seen.has(name)) return;
      const isPinned = node.dataset.pinned === "1" || Boolean(node.closest(".channel-pinned-section"));
      if (pinnedOnly === true && !isPinned) return;
      if (pinnedOnly === false && isPinned) return;
      seen.add(name);
      order.push({ name, category_id: categoryId || node.dataset.categoryId || "" });
    };
    box.querySelectorAll(".channel-category").forEach((cat) => {
      const cid = cat.dataset.categoryId || "";
      const rows = cat.querySelectorAll(".community-channel-block[data-channel-name], .community-channel[data-channel-name]");
      if (!rows.length && cid && pinnedOnly !== true) {
        order.push({ name: "__cat__:" + cid, category_id: cid });
        return;
      }
      rows.forEach((node) => pushNode(node, cid));
    });
    box.querySelectorAll(".community-channel-block[data-channel-name], .community-channel[data-channel-name]").forEach((node) => {
      const cat = node.closest(".channel-category");
      pushNode(node, (cat && cat.dataset.categoryId) || "");
    });
    return order;
  }

  async function persistChannelOrder() {
    const box = document.getElementById("community-channels");
    if (!box) return;
    clearDropMarks(box);

    const pinnedOrder = collectDomOrder(box, true);
    const personalOrder = collectDomOrder(box, false);

    personalOrderCache.set(state.active, personalOrder);
    writePersonalOrder(state.active, personalOrder);

    const prev = pinnedFor(state.active);
    const pinnedChanged = canPinChannels() && (
      prev.length !== pinnedOrder.length
      || prev.some((item, i) => !pinnedOrder[i] || pinnedOrder[i].name !== item.name)
    );

    if (pinnedChanged) {
      pinnedLayoutCache.set(state.active, pinnedOrder);
      try {
        await api("/api/channel-meta/layout", {
          method: "POST",
          body: { community_id: state.active, order: pinnedOrder },
        });
      } catch (error) {
        toast(error.message || "Sabit sıralama kaydedilemedi.");
        await loadChannelLayout(state.active, true);
        paintChannelList();
        return;
      }
    }

    if (has("manage_channels")) {
      try {
        const all = pinnedOrder.concat(personalOrder);
        for (const item of all) {
          if (String(item.name || "").startsWith("__cat__:")) continue;
          const channel = ((state.detail && state.detail.channels) || []).find((row) => row.name === item.name);
          if (!channel) continue;
          const key = channel.key || (state.active + ":" + item.name);
          if (String(channel.category_id || "") === String(item.category_id || "")) continue;
          await api("/api/channels/" + encodeURIComponent(key), {
            method: "PATCH",
            body: { category_id: item.category_id || "" },
          });
          channel.category_id = item.category_id || "";
        }
      } catch (error) {
        toast(error.message || "Kategori güncellenemedi.");
      }
    }
  }

  async function setChannelPinned(channelName, pinned) {
    if (!canPinChannels()) return toast("Kanal sabitleme yetkiniz yok.");
    const name = String(channelName || "").trim();
    if (!name) return;
    const channels = (state.detail && state.detail.channels) || [];
    const row = channels.find((item) => item.name === name);
    let next = pinnedFor(state.active).slice().filter((item) => item.name !== name);
    if (pinned) {
      next.unshift({ name, category_id: (row && row.category_id) || "" });
    }
    pinnedLayoutCache.set(state.active, next);
    try {
      await api("/api/channel-meta/layout", {
        method: "POST",
        body: { community_id: state.active, order: next },
      });
      paintChannelList();
      toast(pinned ? "Kanal sabitlendi (herkese görünür)." : "Sabitleme kaldırıldı.");
    } catch (error) {
      toast(error.message || "Sabitleme kaydedilemedi.");
      await loadChannelLayout(state.active, true);
      paintChannelList();
    }
  }

  function clearDropMarks(box) {
    if (!box) return;
    box.querySelectorAll(".channel-drop-line").forEach((node) => node.remove());
    box.querySelectorAll(".is-drop-target, .drop-before, .drop-after").forEach((node) => {
      node.classList.remove("is-drop-target", "drop-before", "drop-after");
    });
  }

  function markDropEdge(target, before) {
    const box = document.getElementById("community-channels");
    clearDropMarks(box);
    if (!target) return;
    target.classList.add(before ? "drop-before" : "drop-after");
    const line = document.createElement("div");
    line.className = "channel-drop-line";
    if (before) target.parentNode.insertBefore(line, target);
    else target.parentNode.insertBefore(line, target.nextSibling);
  }

  function applyDropMove(dragNode, target, before) {
    if (!dragNode || !target || dragNode === target) return false;
    const parent = target.parentNode;
    if (!parent) return false;
    const next = before ? target : target.nextSibling;
    if (next === dragNode || dragNode.nextSibling === next) return false;
    parent.insertBefore(dragNode, next);
    return true;
  }

  function channelDragUnit(node) {
    if (!node || !node.closest) return null;
    return node.closest(".community-channel-block") || node.closest(".community-channel");
  }

  function sameChannelKindGroup(a, b) {
    if (!a || !b) return false;
    if (a.dataset.channelKind && b.dataset.channelKind && a.dataset.channelKind !== b.dataset.channelKind) {
      if (!a.closest(".channel-category") && !b.closest(".channel-category")) return false;
    }
    return true;
  }

  function syncUnitCategory(node) {
    if (!node) return;
    const wrap = node.closest(".channel-category");
    const cid = (wrap && wrap.dataset.categoryId) || "";
    node.dataset.categoryId = cid;
    const inner = node.querySelector(".community-channel");
    if (inner) inner.dataset.categoryId = cid;
  }

  function bindChannelDrag(box) {
    if (!box || box.dataset.dndBound === "1") return;
    box.dataset.dndBound = "1";
    let dragNode = null;
    let dragCat = null;
    let didReorder = false;
    let mouseMode = false;

    const endDrag = () => {
      document.removeEventListener("mousemove", onMouseMove, true);
      document.removeEventListener("mouseup", onMouseUp, true);
      if (dragNode) dragNode.classList.remove("is-dragging");
      if (dragCat) dragCat.classList.remove("is-dragging");
      box.classList.remove("is-reordering");
      document.body.classList.remove("is-channel-dnd");
      clearDropMarks(box);
      const moved = dragNode || dragCat;
      const changed = didReorder;
      if (changed) {
        syncUnitCategory(dragNode);
        persistChannelOrder();
      }
      if (moved) {
        moved.dataset.dragMoved = "1";
        window.setTimeout(() => { moved.dataset.dragMoved = ""; }, 120);
      }
      dragNode = null;
      dragCat = null;
      didReorder = false;
      mouseMode = false;
    };

    const hoverReorder = (clientY, targetNode) => {
      if (!targetNode || !box.contains(targetNode)) return;
      clearDropMarks(box);
      if (dragCat) {
        const overCat = targetNode.closest(".channel-category");
        if (overCat && overCat !== dragCat && overCat.parentNode === dragCat.parentNode) {
          const rect = overCat.getBoundingClientRect();
          const before = clientY < rect.top + rect.height / 2;
          if (applyDropMove(dragCat, overCat, before)) didReorder = true;
          markDropEdge(overCat, before);
        }
        return;
      }
      if (!dragNode) return;
      const dragPinned = dragNode.dataset.pinned === "1";
      if (dragPinned && !canPinChannels()) return;
      const overPinnedBody = targetNode.closest(".channel-pinned-body");
      const overUnit = channelDragUnit(targetNode);
      const overBody = targetNode.closest(".channel-category-body");
      // Sabit / kişisel bölgeler arası geçiş yalnız pin yetkisiyle.
      if (overPinnedBody) {
        if (!canPinChannels()) return;
        if (overUnit && overUnit !== dragNode) {
          const rect = overUnit.getBoundingClientRect();
          const before = clientY < rect.top + rect.height / 2;
          if (applyDropMove(dragNode, overUnit, before)) {
            dragNode.dataset.pinned = "1";
            didReorder = true;
          }
          markDropEdge(overUnit, before);
        } else if (dragNode.parentNode !== overPinnedBody) {
          overPinnedBody.appendChild(dragNode);
          dragNode.dataset.pinned = "1";
          didReorder = true;
        }
        return;
      }
      if (dragPinned && !overPinnedBody) {
        // Sabitten çıkarma = unpin (yetki gerekir)
        if (!canPinChannels()) return;
      }
      if (overUnit && overUnit !== dragNode) {
        if (overUnit.dataset.pinned === "1" && !canPinChannels()) return;
        if (!sameChannelKindGroup(dragNode, overUnit) && overUnit.dataset.pinned !== "1") return;
        if (overUnit.parentNode !== dragNode.parentNode && !overBody && overUnit.dataset.pinned !== "1") return;
        const rect = overUnit.getBoundingClientRect();
        const before = clientY < rect.top + rect.height / 2;
        if (overUnit.parentNode !== dragNode.parentNode && overBody) {
          overBody.insertBefore(dragNode, before ? overUnit : overUnit.nextSibling);
          dragNode.dataset.pinned = "0";
          didReorder = true;
        } else if (applyDropMove(dragNode, overUnit, before)) {
          if (overUnit.dataset.pinned !== "1") dragNode.dataset.pinned = "0";
          didReorder = true;
        }
        markDropEdge(overUnit, before);
      } else if (overBody && dragNode.closest(".channel-category") && !overUnit) {
        const overCat = overBody.closest(".channel-category");
        if (overCat) overCat.classList.add("is-drop-target");
        if (dragNode.parentNode !== overBody) {
          overBody.appendChild(dragNode);
          dragNode.dataset.pinned = "0";
          didReorder = true;
        }
      }
    };

    function onMouseMove(event) {
      if (!mouseMode || (!dragNode && !dragCat)) return;
      event.preventDefault();
      const under = document.elementFromPoint(event.clientX, event.clientY);
      if (under) hoverReorder(event.clientY, under);
    }
    function onMouseUp() {
      if (!mouseMode) return;
      endDrag();
    }

    // Mouse: yalnızca ⋮⋮ tutamacından (kanal adına basınca tıklama bozulmasın).
    box.addEventListener("mousedown", (event) => {
      if (!canReorderChannels() || event.button !== 0) return;
      const handle = event.target.closest(".channel-drag-handle");
      if (!handle) return;
      event.preventDefault();
      event.stopPropagation();
      dragNode = channelDragUnit(handle);
      dragCat = null;
      if (!dragNode) return;
      if (dragNode.dataset.pinned === "1" && !canPinChannels()) return;
      didReorder = false;
      mouseMode = true;
      box.classList.add("is-reordering");
      document.body.classList.add("is-channel-dnd");
      dragNode.classList.add("is-dragging");
      document.addEventListener("mousemove", onMouseMove, true);
      document.addEventListener("mouseup", onMouseUp, true);
    });

    // HTML5 DnD yedek: tutamak + kategori başlığı.
    box.addEventListener("dragstart", (event) => {
      if (!canReorderChannels()) { event.preventDefault(); return; }
      if (mouseMode) { event.preventDefault(); return; }
      const handle = event.target.closest(".channel-drag-handle");
      const catHead = event.target.closest(".channel-category-head.is-reorderable");
      if (handle) {
        dragNode = channelDragUnit(handle);
        dragCat = null;
        if (dragNode && dragNode.dataset.pinned === "1" && !canPinChannels()) {
          event.preventDefault();
          dragNode = null;
          return;
        }
      } else if (catHead && canPinChannels()) {
        dragCat = catHead.closest(".channel-category");
        dragNode = null;
      } else {
        event.preventDefault();
        return;
      }
      if (!dragNode && !dragCat) { event.preventDefault(); return; }
      didReorder = false;
      box.classList.add("is-reordering");
      document.body.classList.add("is-channel-dnd");
      if (dragNode) dragNode.classList.add("is-dragging");
      if (dragCat) dragCat.classList.add("is-dragging");
      try {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", (dragNode && dragNode.dataset.channelName) || "category");
        const paint = dragNode || dragCat;
        if (paint && event.dataTransfer.setDragImage) {
          event.dataTransfer.setDragImage(paint, 16, 12);
        }
      } catch (_) { /* yok */ }
    });

    box.addEventListener("dragover", (event) => {
      if (mouseMode || (!dragNode && !dragCat)) return;
      event.preventDefault();
      try { event.dataTransfer.dropEffect = "move"; } catch (_) { /* yok */ }
      hoverReorder(event.clientY, event.target);
    });

    box.addEventListener("drop", (event) => {
      if (mouseMode || (!dragNode && !dragCat)) return;
      event.preventDefault();
      hoverReorder(event.clientY, event.target);
      endDrag();
    });

    box.addEventListener("dragend", () => {
      if (mouseMode || (!dragNode && !dragCat)) return;
      endDrag();
    });
  }

  function paintChannelList() {
    const defaults = document.getElementById("default-channels");
    const box = document.getElementById("community-channels");
    const detail = state.detail;
    const isDefault = state.active === DEFAULT_ID;
    // ComWit (bcd) eskiden sabit HTML idi → sıralama yoktu. Artık diğerleri gibi dinamik.
    const rawChannels = detail && Array.isArray(detail.channels) ? detail.channels : [];
    const useDynamic = Boolean(detail) && (!isDefault || rawChannels.length > 0);
    if (defaults) defaults.hidden = useDynamic || !isDefault;
    document.querySelectorAll("#default-channels .channel-add").forEach((button) => { button.hidden = !has("manage_channels"); });
    if (!box) return;
    box.hidden = !useDynamic;
    box.replaceChildren();
    if (!useDynamic) return;

    const categories = applySavedCategoryOrder(Array.isArray(detail.categories) ? detail.categories.slice() : [], state.active);
    const allChannels = rawChannels.slice();
    const pinnedNames = new Set(pinnedFor(state.active).map((item) => item.name));
    const pinnedChannels = sortByOrder(
      allChannels.filter((channel) => pinnedNames.has(channel.name)),
      pinnedFor(state.active),
    );
    const freeChannels = applySavedChannelOrder(
      allChannels.filter((channel) => !pinnedNames.has(channel.name)),
      state.active,
    );
    const byCat = new Map();
    categories.forEach((cat) => byCat.set(cat.id, []));
    const uncategorized = [];
    freeChannels.forEach((channel) => {
      const cid = channel.category_id || "";
      if (cid && byCat.has(cid)) byCat.get(cid).push(channel);
      else uncategorized.push(channel);
    });

    const paintKindGroup = (list, title, mark, kind) => {
      const filtered = list.filter((channel) => channel.kind === kind);
      if (!filtered.length && !has("manage_channels")) return;
      const head = el("p", "side-kicker", title + " ");
      if (has("manage_channels")) {
        const add = el("button", "channel-add", "+");
        add.type = "button";
        add.dataset.channelKind = kind;
        add.setAttribute("aria-label", title + " ekle");
        add.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (window.openChannelModal) window.openChannelModal(kind);
        });
        head.append(add);
      }
      box.append(head);
      filtered.forEach((channel) => appendChannelRow(box, channel, mark, { pinned: false }));
    };

    if (pinnedChannels.length || canPinChannels()) {
      const pinnedWrap = el("div", "channel-pinned-section");
      const pinnedHead = el("p", "side-kicker channel-pinned-head", "Sabitlenenler ");
      if (canPinChannels()) {
        pinnedHead.append(el("span", "channel-pinned-hint", "herkes görür"));
      }
      pinnedWrap.append(pinnedHead);
      const pinnedBody = el("div", "channel-pinned-body");
      if (pinnedChannels.length) {
        pinnedChannels.forEach((channel) => {
          appendChannelRow(pinnedBody, channel, channel.kind === "voice" ? "🔊" : "#", { pinned: true });
        });
      } else {
        pinnedBody.append(el("p", "community-hint", "Sağ tık → Kanala sabitle"));
      }
      pinnedWrap.append(pinnedBody);
      box.append(pinnedWrap);
    }

    if (categories.length) {
      categories.forEach((cat) => {
        const wrap = el("div", "channel-category");
        wrap.dataset.categoryId = cat.id;
        const head = el("button", "channel-category-head", "");
        head.type = "button";
        if (canPinChannels()) {
          head.classList.add("is-reorderable");
          head.draggable = true;
        }
        const collapsed = isCatCollapsed(cat.id);
        head.append(
          el("span", "channel-category-caret", collapsed ? "▸" : "▾"),
          el("span", "", String(cat.name || "").toLocaleUpperCase("tr")),
        );
        head.addEventListener("click", (event) => {
          const wrapEl = head.closest(".channel-category");
          if (wrapEl && wrapEl.dataset.dragMoved === "1") {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          setCatCollapsed(cat.id, !isCatCollapsed(cat.id));
          paintChannelList();
        });
        wrap.append(head);
        if (!collapsed) {
          const body = el("div", "channel-category-body");
          (byCat.get(cat.id) || []).forEach((channel) => {
            appendChannelRow(body, channel, channel.kind === "voice" ? "🔊" : "#", { pinned: false });
          });
          if (!(byCat.get(cat.id) || []).length) {
            body.append(el("p", "community-hint", "Bu kategoride kanal yok."));
          }
          wrap.append(body);
        }
        box.append(wrap);
      });
      if (uncategorized.length) {
        paintKindGroup(uncategorized, "Metin Kanalları", "#", "text");
        paintKindGroup(uncategorized, "Sesli Kanallar", "🔊", "voice");
      } else if (has("manage_channels")) {
        const tools = el("div", "cs-actions");
        tools.style.padding = "0.35rem 0.45rem";
        const addText = el("button", "channel-add", "+ Kanal");
        addText.type = "button";
        addText.dataset.channelKind = "text";
        addText.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (window.openChannelModal) window.openChannelModal("text");
        });
        tools.append(addText);
        box.append(tools);
      }
    } else {
      paintKindGroup(freeChannels, "Metin Kanalları", "#", "text");
      paintKindGroup(freeChannels, "Sesli Kanallar", "🔊", "voice");
    }
    bindChannelDrag(box);
    if (window.bcdFillVoiceRosters) window.bcdFillVoiceRosters();
    const hadPinned = pinnedLayoutCache.has(state.active);
    loadChannelLayout(state.active).then(() => {
      if (!hadPinned && pinnedFor(state.active).length) paintChannelList();
      else if (!hadPinned && personalFor(state.active).length) paintChannelList();
    });
  }

  function openCategoryModal() {
    const card = modal("Kategori oluştur");
    const name = el("input");
    name.maxLength = 40;
    name.required = true;
    name.placeholder = "Örn. Duyurular";
    const form = el("form", "community-form");
    const save = el("button", "community-primary", "Oluştur");
    save.type = "submit";
    form.append(field("Kategori adı", name), save);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        await api("/api/communities/" + state.active + "/categories", {
          method: "POST",
          body: { name: name.value },
        });
        closePanels();
        await refresh();
        if (window.bcdToast) window.bcdToast("Kategori oluşturuldu.", "success");
        else toast("Kategori oluşturuldu.");
      } catch (error) { toast(error.message); }
    });
    card.append(form);
    name.focus();
  }

  function openNotifyPanel() {
    const settings = (state.detail && state.detail.my_settings) || { notify: "all" };
    const card = modal("Bildirim ayarları");
    const list = el("div", "cs-invite-card");
    list.append(el("p", "", "Bu topluluk için bildirim düzeyi"));
    [
      ["all", "Tüm mesajlar"],
      ["mentions", "Sadece @bahsetmeler"],
      ["mute", "Sessiz"],
    ].forEach(([value, label]) => {
      const row = el("label", "cs-switch");
      const input = el("input");
      input.type = "radio";
      input.name = "bcd-notify";
      input.value = value;
      input.checked = (settings.notify || "all") === value;
      row.append(el("span", "", label), input);
      list.append(row);
    });
    const save = el("button", "community-primary", "Kaydet");
    save.type = "button";
    save.addEventListener("click", async () => {
      const picked = list.querySelector('input[name="bcd-notify"]:checked');
      try {
        const next = await api("/api/communities/" + state.active + "/me/settings", {
          method: "PATCH",
          body: { notify: picked ? picked.value : "all" },
        });
        if (state.detail) state.detail.my_settings = Object.assign({}, state.detail.my_settings || {}, next);
        closePanels();
        if (window.bcdToast) window.bcdToast("Bildirim ayarı kaydedildi.", "success");
      } catch (error) { toast(error.message); }
    });
    card.append(list, el("div", "cs-actions", [save]));
  }

  function openPrivacyPanel() {
    const settings = (state.detail && state.detail.my_settings) || { allow_dm: true, show_activity: true };
    const card = modal("Gizlilik ayarları");
    const list = el("div", "cs-invite-card");
    const dm = switchRow("Sunucu içi DM izni", settings.allow_dm !== false, () => {});
    const activity = switchRow("Aktivite durumumu göster", settings.show_activity !== false, () => {});
    list.append(dm, activity);
    const save = el("button", "community-primary", "Kaydet");
    save.type = "button";
    save.addEventListener("click", async () => {
      try {
        const next = await api("/api/communities/" + state.active + "/me/settings", {
          method: "PATCH",
          body: {
            allow_dm: dm.querySelector("input").checked,
            show_activity: activity.querySelector("input").checked,
          },
        });
        if (state.detail) state.detail.my_settings = Object.assign({}, state.detail.my_settings || {}, next);
        closePanels();
        if (window.bcdToast) window.bcdToast("Gizlilik ayarı kaydedildi.", "success");
      } catch (error) { toast(error.message); }
    });
    card.append(list, el("div", "cs-actions", [save]));
  }

  // ---- Üye listesi: rollere göre gruplu, rütbe sırasıyla ----
  function paintMembers() {
    const list = document.getElementById("member-list");
    const offline = document.getElementById("member-offline");
    if (!list) return;
    list.replaceChildren();
    if (offline) offline.replaceChildren();
    const detail = state.detail;
    if (!detail) return;
    if (detail.members_hidden) {
      list.append(el("li", "member-group member-hidden-note", "Üye listesini görüntüleme yetkiniz yok"));
      (detail.members || []).forEach((member) => {
        const role = (detail.roles || []).find((item) => item.id === member.role) || { id: member.role, name: member.role, color: "" };
        list.append(memberRow(member, role));
      });
      return;
    }
    const byRole = new Map(detail.roles.map((role) => [role.id, []]));
    detail.members.forEach((member) => {
      if (!byRole.has(member.role)) byRole.set(member.role, []);
      byRole.get(member.role).push(member);
    });
    detail.roles.forEach((role) => {
      const people = byRole.get(role.id) || [];
      if (!people.length) return;
      const head = el("li", "member-group", role.name + " — " + people.length);
      head.style.color = role.color || "";
      list.append(head);
      people.forEach((member) => list.append(memberRow(member, role)));
    });
    if (detail.agents_enabled) {
      list.append(el("li", "member-group", "AI Ajanları — 4"));
      ["Sistem Yönetici", "Yazılım Mimarı", "Satış & CRM", "Muhasebeci"].forEach((name) => {
        const row = el("li", "member-row");
        const avatar = el("span", "avatar sm");
        paintAvatar(avatar, name, "");
        row.append(avatar, el("span", "member-name", name), el("span", "bot-tag", "BOT"));
        list.append(row);
      });
    }
    const installed = Array.isArray(detail.installed_bots) ? detail.installed_bots : [];
    if (installed.length) {
      list.append(el("li", "member-group", "Sistem Botları — " + installed.length));
      installed.forEach((bot) => {
        const row = el("li", "member-row");
        const avatar = el("span", "avatar sm system-bot-avatar");
        avatar.textContent = bot.icon || "🤖";
        const name = el("span", "member-name", bot.name || "Bot");
        if (bot.color) name.style.color = bot.color;
        row.append(avatar, name, el("span", "bot-tag", "BOT"));
        list.append(row);
      });
    }
  }

  // Sohbet mesajlarında yazarın rol rengi: kullanıcının rolü (en yüksek sıralı) hazır "Üye" dışındaysa.
  window.bcdRoleStyleOf = (username) => {
    const detail = state.detail;
    if (!detail || !username) return null;
    const key = String(username).toLocaleLowerCase("tr");
    const member = (detail.members || []).find((row) => String(row.username).toLocaleLowerCase("tr") === key);
    if (!member || member.role === "member") return null;
    const role = (detail.roles || []).find((item) => item.id === member.role);
    return role && role.color ? { color: role.color, color2: role.color2 || "" } : null;
  };

  window.bcdRoleColorOf = (username) => {
    const detail = state.detail;
    if (!detail || !username) return "";
    const key = String(username).toLocaleLowerCase("tr");
    const member = (detail.members || []).find((row) => String(row.username).toLocaleLowerCase("tr") === key);
    if (!member || member.role === "member") return "";
    const role = (detail.roles || []).find((item) => item.id === member.role);
    return (role && role.color) || "";
  };

  function memberRow(member, role) {
    const key = String(member.username).toLocaleLowerCase("tr");
    const online = state.online.has(key);
    const row = el("li", "member-row" + (online ? "" : " offline"));
    row.dataset.profileUser = member.username;
    row.dataset.username = member.username || "";
    const avatar = el("span", "avatar sm");
    const me = String(window.officeIdentity && (window.officeIdentity.username || window.officeIdentity.userId) || "").toLocaleLowerCase("tr");
    const self = me && me === key;
    paintAvatar(avatar, member.name, (self && window.officeIdentity && window.officeIdentity.avatar) || member.avatar);
    const dot = el("span", "member-dot" + (online ? " is-online" : ""));
    avatar.append(dot);
    const body = el("div", "member-body");
    const name = el("span", "member-name");
    name.title = member.title ? member.name + " · " + member.title : member.name;
    let style = null;
    if (self && window.bcdStylePayload) {
      style = window.bcdStylePayload(window.officeIdentity || {});
    } else if (window.bcdPeerStyle) {
      style = window.bcdPeerStyle(member.username);
    }
    if (style && window.bcdPaintStyledName) {
      window.bcdPaintStyledName(name, member.name, style);
      if (role.color && !style.nameColor) name.style.color = role.color;
    } else {
      name.textContent = member.name;
      name.style.color = role.color || "";
    }
    body.append(name);
    // Görünen ad kullanıcı adından farklı olabilir; @kullanıcıadı her zaman gösterilir.
    const handle = el("span", "member-handle", "@" + (member.username || ""));
    handle.title = "@" + (member.username || "");
    body.append(handle);
    const activity = (state.activities && state.activities[key]) || (window.bcdActivities && window.bcdActivities[key]);
    if (activity && activity.game_name) {
      const line = el("span", "member-activity");
      line.title = activity.game_name + " oynuyor";
      if (window.bcdActivityArt) line.append(window.bcdActivityArt(activity));
      else {
        const art = el("span", "member-activity-art");
        if (activity.game_image) {
          const img = document.createElement("img");
          img.className = "member-activity-img";
          img.src = activity.game_image;
          img.alt = "";
          art.append(img);
        }
        line.append(art);
      }
      const text = el("span", "member-activity-text");
      text.append(el("strong", "member-activity-game", activity.game_name), el("span", "member-activity-verb", " oynuyor"));
      line.append(text);
      body.append(line);
    }
    row.append(avatar, body);
    if (member.booster) {
      const badge = el("span", "member-booster", "💎" + (member.booster > 1 ? "×" + member.booster : ""));
      badge.title = "Sunucu takviyecisi";
      row.append(badge);
    }
    const below = member.rank < myRank();
    const actions = el("div", "member-actions");
    if (!self && below && has("manage_roles") && member.role !== "owner") {
      const select = el("select", "member-role");
      select.setAttribute("aria-label", member.name + " rolü");
      state.detail.roles.filter((item) => item.id !== "owner" && item.rank < myRank()).forEach((item) => {
        const option = el("option", "", item.name);
        option.value = item.id;
        option.selected = item.id === member.role;
        select.append(option);
      });
      select.addEventListener("change", async () => {
        try {
          await api("/api/communities/" + state.active + "/members/" + encodeURIComponent(member.username), { method: "PATCH", body: { role: select.value } });
          await refresh();
        } catch (error) { toast(error.message); await refresh(); }
      });
      actions.append(select);
    }
    if (!self && below && has("kick_members") && state.active !== DEFAULT_ID) {
      const kick = el("button", "member-kick", "At");
      kick.type = "button";
      kick.setAttribute("aria-label", member.name + " üyesini topluluktan at");
      kick.addEventListener("click", async () => {
        const ok = await window.bcdConfirm({
          title: "Üyeyi At",
          message: member.name + " topluluktan atılsın mı?",
          confirmText: "At",
          cancelText: "İptal",
          danger: true,
          preview: "@" + member.username,
        });
        if (!ok) return;
        try {
          await api("/api/communities/" + state.active + "/members/" + encodeURIComponent(member.username), { method: "DELETE" });
          await refresh();
          if (window.bcdToast) window.bcdToast({ type: "success", message: member.name + " topluluktan atıldı." });
        } catch (error) { toast(error.message); }
      });
      actions.append(kick);
    }
    // Susturma (timeout): süre seçilir, 0 kaldırır. Susturulan üyeye rozet gösterilir.
    const mutedUntil = Number(member.timeout_until || 0) * 1000;
    if (mutedUntil > Date.now()) {
      const badge = el("span", "member-muted-badge", "🔇 Susturuldu");
      badge.title = new Date(mutedUntil).toLocaleString("tr");
      row.append(badge);
    }
    if (!self && below && has("timeout_members") && member.role !== "owner" && state.active !== DEFAULT_ID) {
      const pick = el("select", "member-timeout");
      pick.setAttribute("aria-label", member.name + " için sustur");
      [["", "Sustur…"], ["1", "1 dakika"], ["10", "10 dakika"], ["60", "1 saat"], ["1440", "1 gün"], ["10080", "1 hafta"], ["0", "Susturmayı kaldır"]].forEach(([value, label]) => {
        const option = el("option", "", label);
        option.value = value;
        pick.append(option);
      });
      pick.addEventListener("change", async () => {
        if (pick.value === "") return;
        try {
          await api("/api/communities/" + state.active + "/members/" + encodeURIComponent(member.username) + "/timeout", { method: "POST", body: { minutes: Number(pick.value) } });
          await refresh();
          toast(pick.value === "0" ? member.name + " susturması kaldırıldı." : member.name + " susturuldu.");
        } catch (error) { toast(error.message); pick.value = ""; }
      });
      actions.append(pick);
    }
    if (!self && below && has("ban_members") && member.role !== "owner" && state.active !== DEFAULT_ID) {
      const ban = el("button", "member-kick member-ban", "Yasakla");
      ban.type = "button";
      ban.setAttribute("aria-label", member.name + " üyesini yasakla");
      ban.addEventListener("click", async () => {
        const ok = await window.bcdConfirm({
          title: "Üyeyi Yasakla",
          message: member.name + " topluluktan yasaklansın mı? Davetle de geri giremez.",
          confirmText: "Yasakla",
          cancelText: "İptal",
          danger: true,
          preview: "@" + member.username,
        });
        if (!ok) return;
        try {
          await api("/api/communities/" + state.active + "/members/" + encodeURIComponent(member.username) + "/ban", { method: "POST", body: { reason: "" } });
          await refresh();
          toast(member.name + " yasaklandı.");
        } catch (error) { toast(error.message); }
      });
      actions.append(ban);
    }
    if (actions.childElementCount) {
      // Dokunmatik ekranda fare üzerine gelme olmadığı için araçlar "⋯" ile açılır.
      const more = el("button", "member-more", "⋯");
      more.type = "button";
      more.setAttribute("aria-label", member.name + " için yönetim araçları");
      more.addEventListener("click", (event) => {
        event.stopPropagation();
        row.classList.toggle("show-actions");
      });
      row.append(more, actions);
    }
    return row;
  }

  function boostInfo(source) {
    const d = source || state.detail || {};
    const count = Math.max(0, Number(d.boost_count) || 0);
    const level = Math.max(0, Math.min(3, Number(d.boost_level) || 0));
    const goals = Array.isArray(d.boost_goals) && d.boost_goals.length ? d.boost_goals : BOOST_GOALS;
    const next = level >= 3 ? goals[2] : goals[level];
    return { count, level, goals, next, name: d.name || "Topluluk" };
  }
  function levelTitle(level) {
    if (!level) return "Henüz seviye yok";
    return "Seviye " + level;
  }
  function targetLabel(info) {
    if (info.level >= 3) return "Seviye 3 · Tamamlandı";
    return "Hedef: Seviye " + (info.level + 1);
  }

  function paintBoostBar() {
    const bar = document.getElementById("goal-level");
    const label = document.getElementById("boost-bar-label");
    if (!bar || !label) return;
    const info = boostInfo(state.detail);
    label.textContent = targetLabel(info);
    bar.dataset.level = String(info.level);
    bar.dataset.count = String(info.count);
    bar.querySelectorAll(".boost-bar-seg").forEach((seg, i) => {
      const goal = Number(seg.dataset.goal) || BOOST_GOALS[i];
      const prev = i === 0 ? 0 : (Number(bar.querySelectorAll(".boost-bar-seg")[i - 1].dataset.goal) || BOOST_GOALS[i - 1]);
      let fill = 0;
      if (info.count >= goal) fill = 100;
      else if (info.count > prev) fill = Math.round(((info.count - prev) / Math.max(1, goal - prev)) * 100);
      seg.style.setProperty("--fill", fill + "%");
      seg.classList.toggle("is-done", info.count >= goal);
    });
  }

  function hideBoostHover() {
    if (boostHoverTimer) window.clearTimeout(boostHoverTimer);
    boostHoverTimer = 0;
    const card = document.getElementById("boost-hover-card");
    if (card) { card.hidden = true; card.classList.remove("is-on"); }
  }

  function showBoostHover() {
    const card = document.getElementById("boost-hover-card");
    const bar = document.getElementById("goal-level");
    if (!card || !bar) return;
    const info = boostInfo(state.detail);
    const remain = Math.max(0, info.next - info.count);
    const nextLevel = Math.min(3, info.level + 1);
    const perks = BOOST_PERKS[nextLevel] || BOOST_PERKS[1];
    card.replaceChildren();
    card.append(el("p", "boost-hover-count", info.count + " / " + info.next + " takviye"));
    card.append(el("p", "boost-hover-remain", remain ? ("Sonraki seviyeye " + remain + " takviye kaldı") : "Bu seviye tamamlandı"));
    card.append(el("p", "boost-hover-title", "SEVİYE " + nextLevel + " İLE AÇILIR"));
    const list = el("ul", "boost-hover-list");
    perks.slice(0, 5).forEach(([text]) => list.append(el("li", "", text)));
    card.append(list);
    card.hidden = false;
    requestAnimationFrame(() => card.classList.add("is-on"));
  }

  async function openBoostModal(opts) {
    const info = boostInfo(state.detail);
    const card = modal("Sunucuya Takviye Yap");
    card.classList.add("boost-modal-card");
    const wrap = el("div", "boost-modal");
    let wallet = { slots: 0, plus: false };
    try { wallet = await api("/api/communities/boost/wallet"); } catch (_) { /* giriş yok */ }
    const mine = ((state.detail && state.detail.boosters) || []).find((row) => String(row.username).toLocaleLowerCase("tr") === String(window.officeIdentity && (window.officeIdentity.username || window.officeIdentity.userId) || "").toLocaleLowerCase("tr"));

    const summary = el("div", "boost-summary");
    const left = el("div", "boost-summary-left");
    left.append(el("p", "boost-summary-kicker", "Sunucu seviyesi"), el("strong", "boost-summary-level", levelTitle(info.level)));
    const right = el("div", "boost-summary-right");
    right.append(el("i", "boost-crystal boost-crystal-lg"), el("strong", "", info.count + " / " + (info.level >= 3 ? info.count : info.next)), el("span", "", "takviye"));
    summary.append(left, right);
    const track = el("div", "boost-summary-track");
    const fill = el("span");
    fill.style.width = Math.min(100, Math.round((info.count / (info.goals[info.goals.length - 1] || 14)) * 100)) + "%";
    track.append(fill);
    const milestones = el("div", "boost-milestones");
    info.goals.forEach((goal, i) => {
      const node = el("span", "boost-milestone" + (info.count >= goal ? " is-on" : ""), String(goal));
      node.title = "Seviye " + (i + 1);
      milestones.append(node);
    });
    summary.append(track, milestones);
    wrap.append(summary);

    const walletBox = el("div", "boost-wallet");
    walletBox.append(
      el("strong", "", "Takviye hakların: " + wallet.slots),
      el("span", "", wallet.plus ? "ComWit Plus etkin" : "ComWit Plus etkin değil"),
      el("small", "", "Ödeme altyapısı henüz yok: haklar şimdilik ücretsiz tanımlanır (demo)."),
    );
    wrap.append(walletBox);

    const reload = async () => { await refresh(); openBoostModal(); };
    const run = (fn) => async () => { try { await fn(); } catch (error) { toast(error.message); } };
    const actions = el("div", "boost-actions");
    const boost = el("button", "boost-btn boost-btn-pink", "Takviye yap (1 hak)");
    boost.type = "button";
    boost.disabled = wallet.slots < 1;
    boost.addEventListener("click", run(async () => { await applyBoostToServer(1); }));
    const claim = el("button", "boost-btn", "Takviye hakkı al (+1)");
    claim.type = "button";
    claim.addEventListener("click", run(async () => { await api("/api/communities/boost/wallet", { method: "POST", body: { kind: "slot", amount: 1 } }); toast("1 takviye hakkı tanımlandı."); await reload(); }));
    const plus = el("button", "boost-btn boost-btn-ghost", wallet.plus ? "ComWit Plus etkin" : "ComWit Plus'ı etkinleştir (+2 hak)");
    plus.type = "button";
    plus.disabled = wallet.plus;
    plus.addEventListener("click", run(async () => { await api("/api/communities/boost/wallet", { method: "POST", body: { kind: "plus" } }); toast("ComWit Plus etkinleşti, 2 takviye hakkı eklendi."); await reload(); }));
    actions.append(boost, claim, plus);
    if (mine) {
      const back = el("button", "boost-btn boost-btn-ghost", "Takviyemi geri çek (" + mine.count + ")");
      back.type = "button";
      back.addEventListener("click", run(async () => { await withdrawBoost(mine.count); }));
      actions.append(back);
    }
    wrap.append(actions);
    card.append(wrap);
    if (opts && opts.focus === "plus") plus.focus();
  }

  async function applyBoostToServer(amount) {
    const result = await api("/api/communities/" + state.active + "/boost", { method: "POST", body: { amount: Math.max(1, amount | 0) } });
    adoptBoostResult(result);
    if (result.leveled_up) toast(result.name + " Seviye " + result.boost_level + "'e yükseldi!");
    else toast("Takviye uygulandı · " + result.boost_count + " / " + (result.boost_next || result.boost_count));
    await refresh();
    openBoostModal();
  }

  async function withdrawBoost(amount) {
    try {
      const result = await api("/api/communities/" + state.active + "/boost", { method: "DELETE", body: { amount: amount || null } });
      adoptBoostResult(result);
      toast("Takviyeniz geri çekildi, hak cüzdanınıza döndü.");
      await refresh();
      openBoostModal();
    } catch (error) { toast(error.message); }
  }

  function adoptBoostResult(result) {
    state.detail = Object.assign({}, state.detail || {}, result);
    details.set(state.active, state.detail);
    const item = state.list.find((row) => row.id === state.active);
    if (item) Object.assign(item, { boost_count: result.boost_count, boost_level: result.boost_level, boost_next: result.boost_next, boost_progress: result.boost_progress });
    paintBoostBar();
  }

  function paintBrand() {
    const name = document.getElementById("community-name");
    const settings = document.getElementById("community-settings");
    if (name) name.textContent = state.detail ? state.detail.name : "ComWit";
    const canManage = has("manage_server") || has("manage_roles");
    const canLeave = state.active !== DEFAULT_ID && state.detail && state.detail.role && state.detail.role.id !== "owner";
    const founder = window.officeRole === "founder" && state.active !== DEFAULT_ID;
    if (settings) settings.hidden = !(canManage || canLeave || founder);
    paintBoostBar();
  }

  // ---- Durum ----
  // Topluluk ayrıntıları önbellekte tutulur (stale-while-revalidate).

  function prefetch(id) {
    if (details.has(id)) return;
    api("/api/communities/" + id).then((body) => details.set(id, body)).catch(() => {});
  }

  function paintDetail() {
    paintBrand();
    paintChannels();
    paintMembers();
    window.__bcdCommunityReady = true;
    window.dispatchEvent(new CustomEvent("bcd:community-changed", { detail: { id: state.active, detail: state.detail } }));
  }

  async function refresh() {
    const [list, detail] = await Promise.all([
      api("/api/communities").then((body) => body.communities || []).catch(() => null),
      api("/api/communities/" + state.active).catch(() => null),
    ]);
    if (list) state.list = list;
    if (!state.list.some((item) => item.id === state.active)) {
      // Aktif topluluk listede yok (ör. davet kodsuz kayıt: ana topluluğa üye değil): ana topluluk ya da ilk üyelik.
      const next = state.list.find((item) => item.id === DEFAULT_ID) || state.list[0];
      if (next && next.id !== state.active) {
        state.active = next.id;
        writeActive(next.id);
        paintRail();
        return refresh();
      }
      if (!next) {
        // Hiçbir topluluğa üye değil: sonsuz döngü yok; kullanıcıya + ile katılması söylenir.
        state.detail = null;
        paintRail();
        if (!window.__bcdNoCommunityHinted && window.bcdToast) {
          window.__bcdNoCommunityHinted = true;
          window.bcdToast("Henüz bir topluluğa üye değilsin. Soldaki + ile davet koduyla katılabilirsin.");
        }
        return null;
      }
    }
    paintRail();
    const changed = JSON.stringify(detail) !== JSON.stringify(state.detail);
    state.detail = detail;
    if (detail) details.set(state.active, detail);
    else details.delete(state.active);
    if (changed) paintDetail();
    applyPermissionUi();
    return state.detail;
  }

  // Rolde yetki yoksa ilgili arayüz pasif olur (sunucu da aynı yetkiyi doğrular).
  function applyPermissionUi() {
    const detail = state.detail;
    const known = Boolean(detail && detail.role);
    const input = document.getElementById("channel-text");
    const form = document.getElementById("channel-form");
    const mutedMs = detail && detail.my_timeout_until ? Number(detail.my_timeout_until) * 1000 - Date.now() : 0;
    const muted = mutedMs > 0;
    const mayWrite = (!known || has("send_messages")) && !muted;
    if (input) {
      input.disabled = !mayWrite;
      input.title = mayWrite ? "" : muted ? "Susturuldunuz: süre dolunca yazabilirsiniz" : "Bu sunucuda mesaj gönderme yetkiniz yok";
    }
    if (form) form.classList.toggle("is-locked", !mayWrite);
    window.clearTimeout(applyPermissionUi.timer);
    if (muted) applyPermissionUi.timer = window.setTimeout(applyPermissionUi, Math.min(mutedMs + 500, 2147483000));
  }

  async function select(id) {
    state.active = id;
    writeActive(id);
    closePanels();
    paintRail();
    let detail = details.get(id) || null;
    if (detail) {
      state.detail = detail;
      paintDetail();
      refresh();
    } else {
      detail = await refresh();
    }
    if (!window.openChannel) return;
    if (id === DEFAULT_ID) window.openChannel("genel");
    else {
      const first = detail && detail.channels.find((channel) => channel.kind === "text");
      if (first) window.openChannel(first.key);
    }
    // Ses bağlantısı başka bir sunucudaysa arka planda sürer; ortada yeni sunucunun metin kanalı açılır.
    const voice = window.bcdVoiceState ? window.bcdVoiceState() : null;
    if (voice && voice.on) {
      const owner = window.bcdVoiceOwner ? window.bcdVoiceOwner(voice.channel) : (voice.channel.includes(":") ? voice.channel.split(":")[0] : DEFAULT_ID);
      if (owner !== id && window.showView) {
        document.body.classList.remove("chat-open");
        window.showView("channels");
      }
    }
  }

  // ---- Bildirim ----
  function toast(text) {
    let node = document.getElementById("community-toast");
    if (!node) {
      node = el("div", "community-toast");
      node.id = "community-toast";
      node.setAttribute("role", "status");
      document.body.append(node);
    }
    node.textContent = text;
    node.classList.add("is-on");
    clearTimeout(node._hide);
    node._hide = setTimeout(() => node.classList.remove("is-on"), 3200);
  }

  // ---- Pencereler ----
  function closePanels() {
    document.querySelectorAll(".community-modal").forEach((node) => node.remove());
    closeContextMenu();
    hideTip();
  }

  function modal(title) {
    closePanels();
    const overlay = el("div", "community-modal");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", title);
    const card = el("div", "community-card");
    const head = el("div", "community-card-head");
    head.append(el("h2", "", title));
    const close = el("button", "community-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Kapat");
    close.addEventListener("click", closePanels);
    head.append(close);
    card.append(head);
    overlay.append(card);
    overlay.addEventListener("click", (event) => { if (event.target === overlay) closePanels(); });
    overlay.addEventListener("keydown", (event) => { if (event.key === "Escape") closePanels(); });
    document.body.append(overlay);
    return card;
  }

  function field(labelText, input) {
    const label = el("label", "community-field");
    label.append(el("span", "", labelText), input);
    return label;
  }

  async function uploadIcon(file) {
    const form = new FormData();
    form.append("file", file, file.name);
    const body = await api("/api/attachments", { method: "POST", body: form });
    if (body.kind !== "image") throw new Error("İkon bir görsel olmalı.");
    return body.id;
  }

  // Davet bağlantısından ya da düz koddan kodu ayıklar: ".../app?invite=BCD-XXXX", ".../invite/BCD-XXXX" veya "BCD-XXXX".
  function inviteCodeFrom(text) {
    const raw = String(text || "").trim();
    if (!raw) return "";
    try {
      const url = new URL(raw);
      const query = url.searchParams.get("invite");
      if (query) return query.trim();
      const last = url.pathname.split("/").filter(Boolean).pop();
      if (last) return decodeURIComponent(last).trim();
    } catch (_) { /* düz kod */ }
    return raw;
  }

  function openCreateJoin(start = "choose") {
    const card = modal("Topluluk ekle");
    card.classList.add("community-flow");
    const title = card.querySelector("h2");
    const error = el("p", "community-error");
    error.setAttribute("role", "status");
    const stage = el("div", "community-stage");
    card.append(stage);

    const choice = (icon, text, hint, go, wide) => {
      const button = el("button", "community-choice" + (wide ? " is-wide" : ""));
      button.type = "button";
      const badge = el("span", "community-choice-icon");
      badge.innerHTML = icon;
      button.append(badge, el("strong", "", text), el("small", "", hint));
      button.addEventListener("click", go);
      return button;
    };
    const footer = (back, primary) => {
      const bar = el("div", "community-foot");
      const backButton = el("button", "community-ghost", "Geri");
      backButton.type = "button";
      backButton.addEventListener("click", back);
      bar.append(backButton, primary);
      return bar;
    };

    const showChoose = () => {
      title.textContent = "Topluluk ekle";
      error.textContent = "";
      const grid = el("div", "community-choices");
      grid.append(
        choice(`<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><path d="M3 19.5c0-3.2 2.7-5.5 6-5.5s6 2.3 6 5.5"/><circle cx="17.2" cy="9.2" r="2.4" opacity=".7"/><path d="M17.5 14c2.2.2 3.9 1.8 3.9 4.2" opacity=".7"/><path d="M19 2.5v4M17 4.5h4" stroke-width="2"/></svg>`, "Topluluk oluştur", "Kendi alanını kur", showCreate),
        choice(`<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>`, "Topluluğa katıl", "Davet bağlantısı veya kodla", showJoin),
      );
      stage.replaceChildren(el("p", "community-lead", "Yeni bir topluluk oluşturun veya mevcut bir topluluğa katılın."), grid);
    };

    const showCreate = () => {
      title.textContent = "Topluluk oluştur";
      error.textContent = "";
      let iconFile = null;
      const form = el("form", "community-form");
      const preview = el("label", "community-icon-pick");
      const circle = el("span", "community-icon-circle", "＋");
      const file = el("input");
      file.type = "file";
      file.accept = ".png,.jpg,.jpeg,.webp,.gif";
      file.hidden = true;
      preview.append(circle, el("span", "community-icon-btn", "Simge yükle"), file);
      file.addEventListener("change", () => {
        iconFile = file.files && file.files[0] ? file.files[0] : null;
        if (!iconFile) return;
        circle.textContent = "";
        const img = el("img");
        img.alt = "";
        img.src = URL.createObjectURL(iconFile);
        circle.append(img);
      });
      const name = el("input");
      name.maxLength = 40;
      name.required = true;
      name.placeholder = "Örn. Tasarım Ekibi";
      const create = el("button", "community-primary", "Topluluk oluştur");
      create.type = "submit";
      create.disabled = true;
      name.addEventListener("input", () => { create.disabled = !name.value.trim(); });
      form.append(
        el("p", "community-lead", "Sizin ve arkadaşlarınızın sohbet edebileceği bir topluluk oluşturun."),
        el("span", "community-label", "Topluluk simgesi"), preview,
        field("Topluluk adı", name),
        el("p", "community-fine", "Bir topluluk oluşturarak topluluk kurallarına uymayı ve bunları sürdürmeyi kabul etmiş olursunuz."),
        error, footer(showChoose, create),
      );
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        error.textContent = "";
        create.disabled = true;
        try {
          const iconId = iconFile ? await uploadIcon(iconFile) : "";
          const made = await api("/api/communities", { method: "POST", body: { name: name.value, icon: iconId } });
          closePanels();
          await select(made.id);
          toast("“" + made.name + "” oluşturuldu.");
        } catch (failure) {
          error.textContent = failure.message;
          create.disabled = false;
        }
      });
      stage.replaceChildren(form);
      name.focus();
    };

    const showJoin = () => {
      title.textContent = "Bir topluluğa katıl";
      error.textContent = "";
      const form = el("form", "community-form");
      const code = el("input");
      code.maxLength = 200;
      code.required = true;
      code.placeholder = window.location.origin + "/app?invite=BCD-XXXXXXXX";
      const join = el("button", "community-primary", "Topluluğa katıl");
      join.type = "submit";
      join.disabled = true;
      code.addEventListener("input", () => { join.disabled = !inviteCodeFrom(code.value); });
      form.append(
        el("p", "community-lead", "Bir topluluğa katılmak için davet bağlantısını veya kodunu girin."),
        field("Davet bağlantısı", code),
        el("p", "community-fine", "Örnek: BCD-XXXXXXXX ya da tam davet bağlantısı."),
        error, footer(showChoose, join),
      );
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        error.textContent = "";
        join.disabled = true;
        try {
          const joined = await api("/api/communities/join", { method: "POST", body: { invite_code: inviteCodeFrom(code.value) } });
          closePanels();
          await select(joined.id);
          toast("“" + joined.name + "” topluluğuna katıldınız.");
        } catch (failure) {
          error.textContent = failure.message;
          join.disabled = false;
        }
      });
      stage.replaceChildren(form);
      code.focus();
    };

    ({ choose: showChoose, create: showCreate, join: showJoin }[start] || showChoose)();
  }

  const DISCOVER_CATEGORIES = [
    "Education", "Technology", "Gaming", "Community",
    "Music", "Entertainment", "Science & Technology",
    "Content Creator", "Anime & Manga", "Movies & TV", "Other",
  ];

  function switchRow(labelText, checked, onChange) {
    const row = el("label", "cs-switch");
    const input = el("input");
    input.type = "checkbox";
    input.checked = Boolean(checked);
    input.addEventListener("change", () => onChange(input));
    row.append(el("span", "", labelText), input);
    return row;
  }

  function dropZone(title, hint, onFile) {
    const zone = el("label", "cs-drop");
    const input = el("input");
    input.type = "file";
    input.accept = ".png,.jpg,.jpeg,.webp,.gif";
    zone.append(el("strong", "", title), el("small", "", hint), input);
    const take = async (file) => {
      if (!file) return;
      try { onFile(await uploadIcon(file), file); }
      catch (error) { toast(error.message); }
    };
    input.addEventListener("change", () => take(input.files && input.files[0]));
    zone.addEventListener("dragover", (event) => { event.preventDefault(); zone.classList.add("is-over"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("is-over"));
    zone.addEventListener("drop", (event) => {
      event.preventDefault();
      zone.classList.remove("is-over");
      take(event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0]);
    });
    return zone;
  }

  function brandPrefsKey() {
    return "bcd-cs-brand-" + (state.active || "bcd");
  }

  function loadBrandPrefs() {
    const defaults = {
      accent: "#5865f2", inviteBg: "", wallpaper: "", embedBg: "", align: "left", preview: "page",
      splitBanner: false, afkChannel: "", afkTimeout: "5", systemChannel: "", hideJoins: false,
      notifMode: "mentions", notifSound: "",
    };
    try { return Object.assign({}, defaults, JSON.parse(localStorage.getItem(brandPrefsKey()) || "{}")); }
    catch (_) { return Object.assign({}, defaults); }
  }

  function saveBrandPrefs(next) {
    const prefs = Object.assign(loadBrandPrefs(), next || {});
    try { localStorage.setItem(brandPrefsKey(), JSON.stringify(prefs)); } catch (_) { /* yok */ }
    return prefs;
  }

  function openSettings(tabId) {
    const detail = state.detail;
    if (!detail) return;
    closePanels();
    closeContextMenu();
    const overlay = el("div", "community-modal is-settings");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", detail.name + " ayarları");
    const shell = el("div", "community-settings-shell");
    const nav = el("nav", "community-settings-nav");
    const brand = el("div", "community-settings-brand");
    const brandIcon = el("span", "community-settings-brand-icon");
    const brandUrl = iconUrl(detail.icon);
    if (brandUrl) {
      const img = el("img");
      img.src = brandUrl;
      img.alt = "";
      brandIcon.append(img);
    } else {
      brandIcon.textContent = initials(detail.name);
      brandIcon.style.background = hue(detail.name);
    }
    brand.append(brandIcon, el("div", "community-settings-brand-text", [
      el("strong", "", detail.name),
      el("small", "", "Topluluk ayarları"),
    ]));
    nav.append(brand);

    const main = el("div", "community-settings-main");
    const top = el("div", "community-settings-top");
    const title = el("h2", "", "Genel bakış");
    const close = el("button", "community-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Kapat");
    close.addEventListener("click", closePanels);
    top.append(title, close);
    const body = el("div", "community-settings-body");
    const error = el("p", "community-error");
    const fail = (failure) => { error.textContent = failure.message || String(failure); };
    body.append(error);
    main.append(top, body);

    const TAB_META = {
      overview: { label: "Genel bakış", icon: "◎" },
      roles: { label: "Roller", icon: "♟" },
      moderation: { label: "Moderasyon", icon: "🛡" },
      audit: { label: "Etkinlik günlüğü", icon: "☰" },
      emoji: { label: "Emoji", icon: "☺" },
      stickers: { label: "Çıkartmalar", icon: "★" },
      discovery: { label: "Keşfet", icon: "✦" },
      boosts: { label: "Takviyeler", icon: "◆" },
      events: { label: "Etkinlik botu", icon: "◷" },
      bots: { label: "Topluluk botu", icon: "⌘" },
      webhooks: { label: "Webhook’lar", icon: "⌁" },
      members: { label: "Üyeler", icon: "☺" },
      invites: { label: "Davetler", icon: "🔗" },
      bans: { label: "Yasaklamalar", icon: "⊘" },
    };
    const tabs = [];
    const showTab = (id) => {
      tabs.forEach((tab) => tab.classList.toggle("is-on", tab.dataset.tab === id));
      title.textContent = (TAB_META[id] && TAB_META[id].label) || "Ayarlar";
      body.replaceChildren(error);
      if (id === "overview") body.append(renderOverviewPane(detail, fail));
      else if (id === "roles") body.append(renderRolesPane(detail, fail));
      else if (id === "moderation") body.append(renderModerationPane(detail, fail));
      else if (id === "audit") body.append(renderAuditPane(detail, fail));
      else if (id === "emoji") body.append(renderEmojiPane(detail));
      else if (id === "stickers") body.append(renderStickersPane(detail));
      else if (id === "discovery") body.append(renderDiscoveryPane(detail, fail));
      else if (id === "boosts") body.append(renderBoostsPane(detail));
      else if (id === "events") body.append(renderEventsPane(detail, fail));
      else if (id === "members") body.append(renderMembersPane(detail));
      else if (id === "invites") body.append(renderInvitesPane(detail, fail));
      else if (id === "bans") body.append(renderBansPane(detail));
      else if (id === "bots") body.append(renderBotsPane(detail, fail));
      else if (id === "webhooks") body.append(renderWebhooksPane(detail));
      else body.append(renderSoonPane(TAB_META[id] && TAB_META[id].label));
    };
    const addTab = (id, group) => {
      const meta = TAB_META[id] || { label: id, icon: "•" };
      const tab = el("button", "community-settings-tab", [
        el("span", "cs-tab-icon", meta.icon),
        el("span", "", meta.label),
      ]);
      tab.type = "button";
      tab.dataset.tab = id;
      tab.addEventListener("click", () => showTab(id));
      tabs.push(tab);
      group.append(tab);
      return tab;
    };
    const addGroup = (label) => {
      const group = el("div", "cs-nav-group");
      group.append(el("p", "cs-nav-label", label));
      nav.append(group);
      return group;
    };

    if (has("manage_server") || has("manage_roles")) {
      const g = addGroup("Ayarlar");
      if (has("manage_server") || has("manage_roles")) addTab("overview", g);
      if (has("manage_roles")) addTab("roles", g);
      if (has("manage_server") || has("kick_members") || has("delete_messages")) addTab("moderation", g);
      if (has("manage_server") || has("view_audit_log")) addTab("audit", g);
    }
    if (!has("manage_server") && !has("manage_roles") && has("view_audit_log")) {
      addTab("audit", addGroup("Ayarlar"));
    }
    if (has("manage_server")) {
      const expr = addGroup("İfadeler");
      addTab("emoji", expr);
      addTab("stickers", expr);
      const community = addGroup("Topluluk");
      addTab("discovery", community);
      addTab("boosts", community);
      addTab("events", community);
    }
    if (has("manage_server") || window.officeRole === "founder") {
      const g = addGroup("Entegrasyonlar");
      addTab("bots", g);
      if (has("manage_server")) addTab("webhooks", g);
    }
    if (has("manage_server") || has("view_members") || has("manage_roles") || has("create_invites") || has("ban_members")) {
      const g = addGroup("Kişiler");
      addTab("members", g);
      if (has("manage_server") || has("create_invites")) addTab("invites", g);
      if (has("manage_server") || has("ban_members")) addTab("bans", g);
    }

    const foot = el("div", "cs-nav-foot");
    if (detail.role && detail.role.id === "owner" && state.active !== DEFAULT_ID) {
      const del = el("button", "community-settings-tab is-danger", "Topluluğu sil");
      del.type = "button";
      del.addEventListener("click", async () => {
        const ok = await window.bcdConfirm({
          title: "Topluluğu Sil",
          message: detail.name + " kalıcı olarak silinsin mi? Bu işlem geri alınamaz.",
          confirmText: "Sil",
          cancelText: "İptal",
          danger: true,
          preview: detail.name,
        });
        if (!ok) return;
        try {
          await api("/api/communities/" + state.active, { method: "DELETE" });
          closePanels();
          await select(DEFAULT_ID);
          if (window.bcdToast) window.bcdToast("Topluluk silindi.", "success");
        } catch (failure) { fail(failure); }
      });
      foot.append(del);
    } else if (state.active !== DEFAULT_ID && detail.role && detail.role.id !== "owner") {
      const leave = el("button", "community-settings-tab is-danger", "Topluluktan ayrıl");
      leave.type = "button";
      leave.addEventListener("click", async () => {
        const ok = await window.bcdConfirm({
          title: "Topluluktan Ayrıl",
          message: detail.name + " topluluğundan ayrılmak istiyor musunuz?",
          confirmText: "Ayrıl",
          cancelText: "İptal",
          danger: true,
        });
        if (!ok) return;
        try {
          await api("/api/communities/" + state.active + "/members/me", { method: "DELETE" });
          closePanels();
          await select(DEFAULT_ID);
        } catch (failure) { fail(failure); }
      });
      foot.append(leave);
    }
    nav.append(foot);

    shell.append(nav, main);
    overlay.append(shell);
    overlay.addEventListener("click", (event) => { if (event.target === overlay) closePanels(); });
    overlay.addEventListener("keydown", (event) => { if (event.key === "Escape") closePanels(); });
    document.body.append(overlay);
    const initial = tabId && tabs.some((tab) => tab.dataset.tab === tabId)
      ? tabId
      : (tabs[0] && tabs[0].dataset.tab) || "overview";
    if (tabs.length) showTab(initial);
    else body.append(el("p", "", "Bu topluluk için yönetilecek ayar yok."));
  }

  function mediaPreviewBox(emptyText) {
    const frame = el("div", "cs-media-frame");
    frame.append(el("span", "cs-media-empty", emptyText));
    return { frame, set(url) {
      frame.replaceChildren();
      if (url) {
        frame.style.backgroundImage = "url(" + JSON.stringify(url) + ")";
        frame.classList.add("has-image");
      } else {
        frame.style.backgroundImage = "";
        frame.classList.remove("has-image");
        frame.append(el("span", "cs-media-empty", emptyText));
      }
    } };
  }

  function uploadBtn(label, accept, onId, locked) {
    const btn = el("button", "cs-btn is-accent" + (locked ? " is-disabled" : ""), label);
    btn.type = "button";
    const file = el("input");
    file.type = "file";
    file.accept = accept || ".png,.jpg,.jpeg,.webp,.gif";
    file.hidden = true;
    btn.addEventListener("click", () => { if (!locked) file.click(); });
    file.addEventListener("change", async () => {
      const picked = file.files && file.files[0];
      if (!picked) return;
      try { onId(await uploadIcon(picked)); }
      catch (error) { toast(error.message || String(error)); }
      file.value = "";
    });
    const wrap = el("div", "cs-upload-wrap", [btn, file]);
    return wrap;
  }

  function selectField(labelText, options, value, onChange) {
    const select = el("select", "cs-input");
    options.forEach(([val, text]) => {
      const opt = el("option", "", text);
      opt.value = val;
      select.append(opt);
    });
    select.value = value;
    select.addEventListener("change", () => onChange(select.value));
    select.addEventListener("mousedown", (event) => event.stopPropagation());
    return field(labelText, select);
  }

  function csPrefsKey(kind) {
    return "bcd-cs-" + kind + "-" + (state.active || "bcd");
  }

  function loadCsPrefs(kind, defaults) {
    try { return Object.assign({}, defaults, JSON.parse(localStorage.getItem(csPrefsKey(kind)) || "{}")); }
    catch (_) { return Object.assign({}, defaults); }
  }

  function saveCsPrefs(kind, next) {
    const prefs = Object.assign(loadCsPrefs(kind, {}), next || {});
    try { localStorage.setItem(csPrefsKey(kind), JSON.stringify(prefs)); } catch (_) { /* yok */ }
    return prefs;
  }

  function csToggleCard(title, lead, checked, onChange) {
    const card = el("div", "cs-toggle-card");
    const row = el("div", "cs-toggle-row");
    const copy = el("div", "cs-toggle-copy");
    copy.append(el("strong", "", title), el("p", "", lead));
    const input = el("input");
    input.type = "checkbox";
    input.checked = Boolean(checked);
    input.addEventListener("change", () => onChange(input.checked, input));
    const switchEl = el("label", "cs-switch cs-switch-bare");
    switchEl.append(input);
    row.append(copy, switchEl);
    card.append(row);
    return card;
  }

  function csSearchField(placeholder, onInput) {
    const wrap = el("div", "cs-search");
    wrap.append(el("span", "cs-search-ico", "⌕"));
    const input = el("input", "cs-input");
    input.type = "search";
    input.placeholder = placeholder;
    input.addEventListener("input", () => onInput(input.value));
    wrap.append(input);
    return { wrap, input };
  }

  function csUploadDash(title, onFile, accept) {
    const zone = el("label", "cs-upload-dash");
    const input = el("input");
    input.type = "file";
    input.accept = accept || ".png,.jpg,.jpeg,.webp,.gif";
    input.hidden = true;
    zone.append(
      el("div", "cs-upload-ico", "↑"),
      el("strong", "", title),
      input,
    );
    const take = async (file) => {
      if (!file) return;
      try { onFile(await uploadIcon(file), file); }
      catch (error) { toast(error.message || String(error)); }
      input.value = "";
    };
    zone.addEventListener("click", () => input.click());
    input.addEventListener("change", () => take(input.files && input.files[0]));
    zone.addEventListener("dragover", (event) => { event.preventDefault(); zone.classList.add("is-over"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("is-over"));
    zone.addEventListener("drop", (event) => {
      event.preventDefault();
      zone.classList.remove("is-over");
      take(event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0]);
    });
    return zone;
  }

  function emojiSlotLimit(detail) {
    const level = boostInfo(detail).level;
    if (level >= 3) return 1500;
    if (level >= 2) return 1250;
    if (level >= 1) return 1000;
    return 50;
  }

  function stickerSlotLimit(detail) {
    const level = boostInfo(detail).level;
    if (level >= 3) return 1250;
    if (level >= 2) return 1000;
    if (level >= 1) return 500;
    return 5;
  }

  function renderEmojiPane(detail) {
    const wrap = el("div", "cs-pane cs-emoji-pane");
    let prefs = loadCsPrefs("emoji", { allowCopy: false, items: [] });
    const limit = emojiSlotLimit(detail);
    const search = csSearchField("Emojileri ara", (q) => paintGrid(q));
    const grid = el("div", "cs-asset-grid");
    const slots = el("div", "cs-slot-card");
    const count = el("strong", "cs-slot-count", (prefs.items || []).length + " / " + limit);
    const upload = el("button", "cs-btn is-accent", "Emoji yükle");
    upload.type = "button";

    function paintGrid(query) {
      const q = String(query || "").trim().toLocaleLowerCase("tr");
      grid.replaceChildren();
      const rows = (prefs.items || []).filter((item) => !q || String(item.name || "").toLocaleLowerCase("tr").includes(q));
      if (!rows.length) {
        grid.append(el("p", "cs-empty-note", prefs.items && prefs.items.length ? "Aramayla eşleşen emoji yok." : "Henüz özel emoji yok. İlk emojini yükle."));
        return;
      }
      rows.forEach((item) => {
        const card = el("div", "cs-asset-card");
        const face = el("div", "cs-asset-face");
        const url = iconUrl(item.id);
        if (url) {
          const img = el("img");
          img.src = url;
          img.alt = item.name || "";
          face.append(img);
        } else face.textContent = "☺";
        const del = el("button", "cs-asset-del", "×");
        del.type = "button";
        del.title = "Kaldır";
        del.addEventListener("click", () => {
          prefs = saveCsPrefs("emoji", { items: (prefs.items || []).filter((row) => row.id !== item.id) });
          count.textContent = (prefs.items || []).length + " / " + limit;
          paintGrid(search.input.value);
        });
        card.append(face, el("span", "", ":" + (item.name || "emoji") + ":"), del);
        grid.append(card);
      });
    }

    const addEmoji = async (id, file) => {
      if ((prefs.items || []).length >= limit) return toast("Emoji yuvası dolu. Takviye ile kapasite artar.");
      const base = String((file && file.name) || "emoji").replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_ğüşıöçĞÜŞİÖÇ]/g, "").slice(0, 24) || "emoji";
      const name = base.length < 2 ? "emoji" : base.toLocaleLowerCase("tr");
      prefs = saveCsPrefs("emoji", { items: [{ id, name }, ...(prefs.items || [])] });
      count.textContent = (prefs.items || []).length + " / " + limit;
      paintGrid(search.input.value);
      toast("Emoji eklendi.");
    };
    upload.addEventListener("click", () => {
      const input = el("input");
      input.type = "file";
      input.accept = ".png,.jpg,.jpeg,.webp,.gif";
      input.hidden = true;
      document.body.append(input);
      input.addEventListener("change", async () => {
        const file = input.files && input.files[0];
        input.remove();
        if (!file) return;
        try { await addEmoji(await uploadIcon(file), file); }
        catch (error) { toast(error.message || String(error)); }
      });
      input.click();
    });

    slots.append(
      el("div", "cs-slot-head", [el("span", "", "Emoji yuvaları"), count]),
      upload,
      el("p", "cs-hint", "İsim en az 2 karakter · en fazla 512 KB · otomatik 128×128"),
    );

    wrap.append(
      csToggleCard(
        "Başkalarının emojilerinizi kopyalamasına izin ver",
        "Açıkken diğer topluluklar kısayolla özel emojilerinizi klonlayabilir.",
        prefs.allowCopy,
        (on) => { prefs = saveCsPrefs("emoji", { allowCopy: on }); },
      ),
      search.wrap,
      slots,
      csUploadDash("Emoji dosyalarını buraya sürükleyip bırakın", addEmoji),
      grid,
    );
    paintGrid("");
    return wrap;
  }

  function renderStickersPane(detail) {
    const wrap = el("div", "cs-pane cs-stickers-pane");
    let prefs = loadCsPrefs("stickers", { allowCopy: false, compact: false, items: [] });
    const limit = stickerSlotLimit(detail);
    const search = csSearchField("Çıkartma ara", (q) => paintGrid(q));
    const grid = el("div", "cs-asset-grid" + (prefs.compact ? " is-compact" : ""));
    const count = el("strong", "cs-slot-count", (prefs.items || []).length + " / " + limit);
    const view = el("div", "cs-chip-row");
    const cozy = el("button", "cs-chip" + (!prefs.compact ? " is-on" : ""), "Rahat");
    const compact = el("button", "cs-chip" + (prefs.compact ? " is-on" : ""), "Kompakt");
    cozy.type = compact.type = "button";
    cozy.addEventListener("click", () => {
      prefs = saveCsPrefs("stickers", { compact: false });
      cozy.classList.add("is-on");
      compact.classList.remove("is-on");
      grid.classList.remove("is-compact");
    });
    compact.addEventListener("click", () => {
      prefs = saveCsPrefs("stickers", { compact: true });
      compact.classList.add("is-on");
      cozy.classList.remove("is-on");
      grid.classList.add("is-compact");
    });
    view.append(cozy, compact);

    function paintGrid(query) {
      const q = String(query || "").trim().toLocaleLowerCase("tr");
      grid.replaceChildren();
      const rows = (prefs.items || []).filter((item) => !q || String(item.name || "").toLocaleLowerCase("tr").includes(q));
      if (!rows.length) {
        grid.append(el("p", "cs-empty-note", "Henüz çıkartma yok."));
        return;
      }
      rows.forEach((item) => {
        const card = el("div", "cs-asset-card");
        const face = el("div", "cs-asset-face is-sticker");
        const url = iconUrl(item.id);
        if (url) {
          const img = el("img");
          img.src = url;
          img.alt = item.name || "";
          face.append(img);
        }
        const del = el("button", "cs-asset-del", "×");
        del.type = "button";
        del.addEventListener("click", () => {
          prefs = saveCsPrefs("stickers", { items: (prefs.items || []).filter((row) => row.id !== item.id) });
          count.textContent = (prefs.items || []).length + " / " + limit;
          paintGrid(search.input.value);
        });
        card.append(face, el("span", "", item.name || "çıkartma"), del);
        grid.append(card);
      });
    }

    const addSticker = async (id, file) => {
      if ((prefs.items || []).length >= limit) return toast("Çıkartma yuvası dolu.");
      const name = String((file && file.name) || "sticker").replace(/\.[^.]+$/, "").slice(0, 28) || "sticker";
      prefs = saveCsPrefs("stickers", { items: [{ id, name }, ...(prefs.items || [])] });
      count.textContent = (prefs.items || []).length + " / " + limit;
      paintGrid(search.input.value);
      toast("Çıkartma eklendi.");
    };

    const upload = el("button", "cs-btn is-accent", "Çıkartma yükle");
    upload.type = "button";
    upload.addEventListener("click", () => {
      const input = el("input");
      input.type = "file";
      input.accept = ".png,.jpg,.jpeg,.webp,.gif,.svg";
      input.hidden = true;
      document.body.append(input);
      input.addEventListener("change", async () => {
        const file = input.files && input.files[0];
        input.remove();
        if (!file) return;
        try { await addSticker(await uploadIcon(file), file); }
        catch (error) { toast(error.message || String(error)); }
      });
      input.click();
    });

    wrap.append(
      csToggleCard(
        "Başkalarının çıkartmalarınızı kopyalamasına izin ver",
        "Açıkken diğer topluluklar çıkartmalarınızı klonlayabilir.",
        prefs.allowCopy,
        (on) => { prefs = saveCsPrefs("stickers", { allowCopy: on }); },
      ),
      el("div", "cs-toolbar-row", [search.wrap, view]),
      el("div", "cs-slot-card", [
        el("div", "cs-slot-head", [el("span", "", "Çıkartma yuvaları"), count]),
        upload,
        el("p", "cs-hint", "Önerilen 320×320 · 512 KB altı · statik veya hareketli"),
      ]),
      csUploadDash("Bir çıkartma dosyasını buraya sürükleyip bırakın (tek seferde bir tane)", addSticker, ".png,.jpg,.jpeg,.webp,.gif,.svg"),
      grid,
    );
    paintGrid("");
    return wrap;
  }

  function renderDiscoveryPane(detail, fail) {
    const wrap = el("div", "cs-pane cs-discovery-pane");
    let prefs = loadCsPrefs("discovery", {
      tags: [],
      language: "tr",
      category: detail.category || "Gaming",
      description: detail.description || "",
    });
    wrap.append(
      el("h3", "cs-section-title", "Keşfet"),
      el("p", "cs-section-lead", "Topluluğunuzu Keşfet’te listeleyin; başkaları bulup katılabilsin."),
    );

    const description = el("textarea", "cs-input");
    description.rows = 4;
    description.maxLength = 300;
    description.value = prefs.description || detail.description || "";
    description.placeholder = "Topluluğunuzun neyle ilgili olduğunu açıklayın";

    const category = el("select", "cs-input");
    DISCOVER_CATEGORIES.forEach((name) => {
      const opt = el("option", "", name);
      opt.value = name;
      category.append(opt);
    });
    category.value = prefs.category || detail.category || "Gaming";
    category.addEventListener("mousedown", (event) => event.stopPropagation());

    const language = el("select", "cs-input");
    [["tr", "Türkçe"], ["en", "İngilizce"], ["de", "Almanca"], ["fr", "Fransızca"]].forEach(([val, label]) => {
      const opt = el("option", "", label);
      opt.value = val;
      language.append(opt);
    });
    language.value = prefs.language || "tr";
    language.addEventListener("mousedown", (event) => event.stopPropagation());

    const tagInput = el("input", "cs-input");
    tagInput.placeholder = "Bir etiket ekleyip Enter’a basın";
    tagInput.maxLength = 24;
    const tagList = el("div", "cs-tag-list");
    const paintTags = () => {
      tagList.replaceChildren();
      (prefs.tags || []).forEach((tag) => {
        const chip = el("button", "cs-tag", tag + " ×");
        chip.type = "button";
        chip.addEventListener("click", () => {
          prefs = saveCsPrefs("discovery", { tags: (prefs.tags || []).filter((t) => t !== tag) });
          paintTags();
        });
        tagList.append(chip);
      });
    };
    paintTags();
    const addTag = () => {
      const raw = String(tagInput.value || "").trim().replace(/^#/, "");
      if (!raw) return;
      if ((prefs.tags || []).length >= 10) return toast("En fazla 10 etiket.");
      if ((prefs.tags || []).includes(raw)) return;
      prefs = saveCsPrefs("discovery", { tags: [...(prefs.tags || []), raw] });
      tagInput.value = "";
      paintTags();
    };
    tagInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); addTag(); }
    });
    const addBtn = el("button", "cs-btn", "Ekle");
    addBtn.type = "button";
    addBtn.addEventListener("click", addTag);

    const publish = switchRow("Keşfet’te yayınla", detail.is_public, () => {});
    const save = el("button", "cs-btn is-accent", "Başvuruyu gönder");
    save.type = "button";
    save.addEventListener("click", async () => {
      prefs = saveCsPrefs("discovery", {
        description: description.value,
        category: category.value,
        language: language.value,
      });
      save.disabled = true;
      try {
        await api("/api/communities/" + state.active, {
          method: "PATCH",
          body: {
            description: description.value,
            category: category.value,
            is_public: publish.querySelector("input").checked,
          },
        });
        await refresh();
        toast("Keşfet ayarları kaydedildi.");
        openSettings("discovery");
      } catch (failure) { fail(failure); }
      finally { save.disabled = false; }
    });

    wrap.append(
      field("Açıklama", description),
      field("Kategori", category),
      el("p", "cs-hint", "Topluluğunuzu en iyi tanımlayan kategoriyi seçin."),
      field("Birincil dil", language),
      el("p", "cs-hint", "Keşfet sonuçlarını filtrelemek için kullanılır."),
      el("div", "community-field", [
        el("span", "", "Özel etiketler"),
        el("div", "cs-tag-add", [tagInput, addBtn]),
        tagList,
        el("p", "cs-hint", "En fazla 10 etiket — aramada görünür."),
      ]),
      publish,
      el("div", "cs-actions is-end", [save]),
    );
    return wrap;
  }

  function renderAuditPane(detail, fail) {
    const wrap = el("div", "cs-pane cs-audit");
    wrap.append(
      el("h3", "cs-section-title", "Etkinlik günlüğü"),
      el("p", "cs-section-lead", "Rol, kanal, üye ve ayar değişikliklerinin canlı kaydı."),
    );
    const CATEGORIES = [["", "Tümü"], ["roles", "Roller"], ["channels", "Kanallar"], ["members", "Üyeler & Moderasyon"], ["settings", "Ayarlar & Botlar"]];
    const filters = { category: "", q: "" };
    const bar = el("div", "cs-audit-bar");
    const chips = el("div", "cs-audit-chips");
    const search = el("input");
    search.type = "search";
    search.placeholder = "Kullanıcı veya işlem ara";
    const list = el("div", "cs-audit-list");
    let timer = 0;

    const fmt = (value) => {
      if (Array.isArray(value)) return value.length ? value.join(", ") : "—";
      if (value && typeof value === "object") return Object.entries(value).map(([key, item]) => key + ": " + fmt(item)).join(" · ");
      return value === null || value === undefined || value === "" ? "—" : String(value);
    };
    const detailsOf = (row) => {
      const box = el("div", "cs-audit-details");
      Object.entries(row.details || {}).forEach(([key, value]) => {
        if (value && typeof value === "object" && !Array.isArray(value) && ("eski" in value || "yeni" in value)) {
          box.append(el("div", "cs-audit-diff", [
            el("b", "", key),
            el("span", "is-old", "Eski: " + fmt(value.eski)),
            el("span", "is-new", "Yeni: " + fmt(value.yeni)),
          ]));
        } else {
          box.append(el("div", "cs-audit-diff", [el("b", "", key), el("span", "", fmt(value))]));
        }
      });
      if (!box.children.length) box.append(el("div", "cs-audit-diff", [el("span", "", "Ek ayrıntı yok.")]));
      return box;
    };
    const face = (actor) => {
      const node = el("span", "cs-member-face");
      const url = actor.avatar ? iconUrl(actor.avatar) : "";
      if (url) {
        const img = el("img");
        img.src = url;
        img.alt = "";
        node.append(img);
      } else {
        node.textContent = initials(actor.name || actor.username || "?");
        node.style.background = hue(actor.name || actor.username || "?");
      }
      return node;
    };
    const paint = (rows) => {
      list.replaceChildren();
      if (!rows.length) {
        list.append(el("div", "cs-empty-card", [
          el("div", "cs-empty-ico", "☰"),
          el("strong", "", "Henüz kaydedilmiş bir sunucu etkinliği bulunmuyor"),
          el("p", "", filters.q || filters.category ? "Bu filtreyle eşleşen kayıt yok." : "Rol, kanal, üye ve ayar değişiklikleri burada görünür."),
        ]));
        return;
      }
      rows.forEach((row) => {
        const item = el("div", "cs-audit-item");
        const head = el("button", "cs-audit-row");
        head.type = "button";
        const actor = row.actor || {};
        head.append(face(actor), el("div", "cs-audit-text", [
          el("strong", "", row.summary || row.action),
          el("span", "", (row.target ? row.target + " · " : "") + new Date(row.at).toLocaleString("tr")),
        ]));
        const panel = detailsOf(row);
        panel.hidden = true;
        head.addEventListener("click", () => { panel.hidden = !panel.hidden; item.classList.toggle("is-open", !panel.hidden); });
        item.append(head, panel);
        list.append(item);
      });
    };
    const load = async () => {
      try {
        const url = "/api/communities/" + state.active + "/audit?limit=200&category=" + encodeURIComponent(filters.category) + "&q=" + encodeURIComponent(filters.q);
        paint((await api(url)).events || []);
      } catch (failure) { fail(failure); }
    };
    CATEGORIES.forEach(([id, label]) => {
      const chip = el("button", "cs-audit-chip" + (id === filters.category ? " is-on" : ""), label);
      chip.type = "button";
      chip.addEventListener("click", () => {
        filters.category = id;
        chips.querySelectorAll(".cs-audit-chip").forEach((node) => node.classList.toggle("is-on", node === chip));
        load();
      });
      chips.append(chip);
    });
    search.addEventListener("input", () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { filters.q = search.value.trim(); load(); }, 250);
    });
    bar.append(chips, search);
    wrap.append(bar, list);
    load();
    return wrap;
  }

  function renderBansPane(detail) {
    const wrap = el("div", "cs-pane");
    wrap.append(
      el("h3", "cs-section-title", "Yasaklamalar"),
      el("p", "cs-section-lead", "Bu topluluktan yasaklanan üyeler burada listelenir."),
    );
    const bans = detail.bans || detail.banned || [];
    if (!bans.length) {
      wrap.append(el("div", "cs-empty-card", [
        el("div", "cs-empty-ico", "⊘"),
        el("strong", "", "Yasaklı üye yok"),
        el("p", "", "Bir üyeyi yasakladığınızda burada görünür."),
      ]));
      return wrap;
    }
    const list = el("div", "cs-member-list");
    bans.forEach((ban) => {
      const row = el("div", "cs-member-row", [
        el("div", "cs-member-meta", [
          el("strong", "", ban.name || ban.username || "—"),
          el("span", "", "@" + (ban.username || "") + " · " + (ban.reason || "Sebep belirtilmedi")),
        ]),
      ]);
      if (has("ban_members")) {
        const undo = el("button", "community-primary", "Yasağı kaldır");
        undo.type = "button";
        undo.addEventListener("click", async () => {
          try {
            await api("/api/communities/" + state.active + "/bans/" + encodeURIComponent(ban.username), { method: "DELETE" });
            await refresh();
            openSettings("bans");
            toast(ban.name + " yasağı kaldırıldı.");
          } catch (error) { toast(error.message); }
        });
        row.append(undo);
      }
      list.append(row);
    });
    wrap.append(list);
    return wrap;
  }

  function renderEventsPane(detail, fail) {
    const wrap = el("div", "cs-pane cs-events-pane");
    const bot = detail.events_bot || { active: false };
    const events = detail.events || [];
    const base = "/api/communities/" + state.active;
    const reopen = async () => { await refresh(); openSettings("events"); };
    const run = (task, okText) => async () => {
      try { await task(); if (okText) toast(okText); await reopen(); } catch (failure) { if (fail) fail(failure); else toast(failure.message); }
    };
    wrap.append(el("h3", "cs-section-title", "Etkinlik botu"));

    // Bot durumu: ekle / aktif + kaldır; rol sırası uyarısı gerçek duruma göre
    const card = el("div", "cs-info-card");
    if (!bot.active) {
      const add = el("button", "cs-btn is-accent", "Botu ekle");
      add.type = "button";
      add.addEventListener("click", run(() => api(base + "/events-bot", { method: "PUT", body: { active: true } }), "Etkinlik Botu eklendi."));
      card.append(add, el("p", "", "Botu ekleyince sunucuya 'Etkinlik Botu' rolü eklenir. Rolünü, taşıyacağı üyelerin rollerinin üstüne taşıyın."));
    } else {
      const state_ = el("span", "cs-state-badge is-on", "Bot Aktif");
      const remove = el("button", "cs-btn cs-btn-danger", "Botu Kaldır");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        const ok = await window.bcdConfirm({ title: "Botu Kaldır", message: "Etkinlik Botu ve rolü kaldırılsın mı? Etkinlikleriniz silinmez, ama çalışmaz.", confirmText: "Kaldır", cancelText: "İptal", danger: true });
        if (ok) run(() => api(base + "/events-bot", { method: "PUT", body: { active: false } }), "Etkinlik Botu kaldırıldı.")();
      });
      card.append(el("div", "cs-toolbar-row", [state_, remove]));
      if (bot.rank_ok) {
        card.append(el("p", "", "✓ Bot rolü, üyelerin rollerinin üstünde (sıra " + bot.bot_rank + ")."));
      } else {
        const warn = el("p", "cs-event-warn", "⚠ Etkinlik Botu rolü (sıra " + bot.bot_rank + "), bazı üyelerin rollerinin (sıra " + bot.top_member_rank + ") altında. Botun rolünü üyelerin rollerinin üstüne taşıyın; aksi halde bu üyeler odaya çekilemez.");
        const roles = el("button", "cs-btn", "Rolleri Aç");
        roles.type = "button";
        roles.addEventListener("click", () => openSettings("roles"));
        card.append(warn, roles);
      }
    }
    wrap.append(card);
    wrap.append(el("p", "cs-section-lead", "Her etkinlik kendi zamanında duyuru yapar; çekme zamanı gelince ana kadrodaki ve seste olan üyeler etkinlik odasına çekilir, seste olmayanlar kadrodan çıkar, seste olan yedekler ana kadroya yükselir."));

    const add = el("button", "cs-btn is-accent", "Etkinlik ekle");
    add.type = "button";
    add.disabled = events.length >= 10;
    add.addEventListener("click", () => openEventForm(null));
    wrap.append(el("div", "cs-toolbar-row", [add, el("span", "cs-count-pill", events.length + "/10")]));

    const list = el("div", "cs-event-list");
    if (!events.length) list.append(el("p", "cs-empty-note", "Henüz etkinlik yok. Etkinlik ekleyerek başlayın."));
    const labelOf = (key) => { const row = (detail.channels || []).find((item) => item.key === key); return row ? (row.label || row.name) : key; };
    events.forEach((item) => {
      const row = el("div", "cs-event-row" + (item.enabled ? "" : " is-off"));
      const info = el("div", "cs-event-info", [
        el("strong", "", item.name),
        el("span", "", item.schedule),
        el("span", "", "#" + labelOf(item.announce_channel) + " → 🔊 " + labelOf(item.voice_channel) + " · Ana " + item.roster.main.length + "/" + item.main_cap + " · Yedek " + item.roster.reserve.length + "/" + item.reserve_cap),
      ]);
      const toggle = switchRow(item.enabled ? "Aktif" : "Pasif", item.enabled, (input) => run(() => api(base + "/events/" + item.id, { method: "PATCH", body: { enabled: input.checked } }))());
      const act = (label, task, okText, danger) => {
        const btn = el("button", "cs-btn" + (danger ? " cs-btn-danger" : ""), label);
        btn.type = "button";
        btn.disabled = !danger && label !== "Düzenle" && !bot.active;
        btn.title = btn.disabled ? "Önce Etkinlik Botu'nu ekleyin" : "";
        btn.addEventListener("click", task);
        return btn;
      };
      const edit = act("Düzenle", () => openEventForm(item));
      const announce = act("Şimdi Duyur", run(() => api(base + "/events/" + item.id + "/announce", { method: "POST" }), "Duyuru kartı gönderildi."));
      const pull = act("Kadroyu Odaya Çek", run(async () => {
        const result = (await api(base + "/events/" + item.id + "/pull", { method: "POST" })).result || {};
        toast((result.moved || []).length + " kişi odaya çekildi" + ((result.dropped || []).length ? ", " + result.dropped.length + " kişi kadrodan çıktı" : "") + ".");
      }));
      const del = act("Sil", async () => {
        const ok = await window.bcdConfirm({ title: "Etkinliği Sil", message: "'" + item.name + "' etkinliği silinsin mi?", confirmText: "Sil", cancelText: "İptal", danger: true });
        if (ok) run(() => api(base + "/events/" + item.id, { method: "DELETE" }), "Etkinlik silindi.")();
      }, "", true);
      row.append(info, el("div", "cs-event-actions", [toggle, edit, announce, pull, del]));
      list.append(row);
    });
    wrap.append(list);

    function openEventForm(item) {
      const channels = detail.channels || [];
      const texts = channels.filter((row) => row.kind !== "voice");
      const voices = channels.filter((row) => row.kind === "voice");
      const modalCard = modal(item ? "Etkinliği Düzenle" : "Etkinlik Ekle");
      const form = el("div", "cs-event-form");
      const input = (type, value, attrs) => { const node = el("input"); node.type = type; node.value = value; Object.assign(node, attrs || {}); return node; };
      const select = (rows, value) => {
        const node = el("select");
        rows.forEach((row) => { const option = el("option", "", (row.kind === "voice" ? "🔊 " : "# ") + (row.label || row.name)); option.value = row.key; option.selected = row.key === value; node.append(option); });
        return node;
      };
      const name = input("text", item ? item.name : "", { maxLength: 40, placeholder: "Okey Gecesi" });
      const desc = el("textarea"); desc.rows = 2; desc.maxLength = 200; desc.value = item ? item.description : ""; desc.placeholder = "Akşam turnuvası";
      const announce = select(texts, item ? item.announce_channel : (texts[0] || {}).key);
      const voice = select(voices, item ? item.voice_channel : (voices[0] || {}).key);
      const mainCap = input("number", item ? item.main_cap : 5, { min: 1, max: 50 });
      const reserveCap = input("number", item ? item.reserve_cap : 5, { min: 0, max: 50 });
      const mode = el("select");
      [["hourly", "Saatlik tekrar"], ["once", "Belirli tarih / saat"]].forEach(([id, label]) => { const option = el("option", "", label); option.value = id; option.selected = (item ? item.mode : "hourly") === id; mode.append(option); });
      const announceMin = input("number", item ? item.announce_min : 25, { min: 0, max: 59 });
      const pullMin = input("number", item ? item.pull_min : 35, { min: 0, max: 59 });
      const date = input("date", item ? item.date : "");
      const hour = input("number", item ? item.hour : 20, { min: 0, max: 23 });
      const onceRow = el("div", "cs-event-grid", [field("Tarih", date), field("Saat (0-23)", hour)]);
      const syncMode = () => { onceRow.hidden = mode.value !== "once"; };
      mode.addEventListener("change", syncMode); syncMode();
      const enabled = switchRow("Aktif", item ? item.enabled : true, () => {});
      const save = el("button", "community-primary", "Kaydet");
      save.type = "button";
      const error = el("p", "community-error");
      save.addEventListener("click", async () => {
        const body = {
          name: name.value, description: desc.value, announce_channel: announce.value, voice_channel: voice.value,
          main_cap: Number(mainCap.value), reserve_cap: Number(reserveCap.value), mode: mode.value,
          announce_min: Number(announceMin.value), pull_min: Number(pullMin.value),
          date: mode.value === "once" ? date.value : "", hour: Number(hour.value), enabled: enabled.querySelector("input").checked,
        };
        try {
          await api(item ? base + "/events/" + item.id : base + "/events", { method: item ? "PATCH" : "POST", body });
          toast(item ? "Etkinlik güncellendi." : "Etkinlik eklendi.");
          await reopen();
        } catch (failure) { error.textContent = failure.message || String(failure); }
      });
      form.append(
        field("Etkinlik adı", name), field("Açıklama", desc),
        el("div", "cs-event-grid", [field("Duyuru kanalı", announce), field("Etkinlik sesli odası", voice)]),
        el("div", "cs-event-grid", [field("Ana kadro kapasitesi", mainCap), field("Yedek limiti", reserveCap)]),
        field("Zamanlama", mode), onceRow,
        el("div", "cs-event-grid", [field("Duyuru dakikası (:dd)", announceMin), field("Odaya çekme dakikası (:dd)", pullMin)]),
        enabled, error, save,
      );
      modalCard.append(form);
    }
    return wrap;
  }

  function renderWebhooksPane(detail) {
    const wrap = el("div", "cs-pane");
    const hooks = (window.bcdChannelWebhookList ? window.bcdChannelWebhookList() : [])
      .filter((hook) => !detail || !detail.id || String(hook.channel || "").startsWith(detail.id + ":") || !String(hook.channel || "").includes(":"));
    wrap.append(
      el("h3", "cs-section-title", "Webhook’lar"),
      el("p", "cs-section-lead", "Topluluğunuzda yapılandırılmış tüm webhook’ları görüntüleyin ve yönetin."),
      el("div", "cs-info-card", [
        el("p", "", "Webhook oluşturmak için kanal ayarlarından ilgili metin kanalını açın. Tüm webhook’ları buradan izleyebilirsiniz."),
      ]),
    );
    if (!hooks.length) {
      wrap.append(el("div", "cs-empty-card", [
        el("div", "cs-empty-ico", "⌁"),
        el("strong", "", "Webhook yok"),
        el("p", "", "Bu topluluğun henüz webhook’u yok. Bir kanalın ayarlarından oluşturabilirsiniz."),
      ]));
    } else {
      const list = el("div", "cs-mod-list");
      hooks.forEach((hook) => {
        const row = el("div", "cs-mod-row");
        row.append(el("strong", "", hook.name || "Webhook"), el("span", "", hook.channel || ""));
        list.append(row);
      });
      wrap.append(list);
    }
    return wrap;
  }


  function renderSoonPane(label) {
    const wrap = el("div", "cs-soon");
    wrap.append(
      el("h3", "cs-section-title", label || "Yakında"),
      el("p", "cs-section-lead", "Bu panel hazırlanıyor. Şimdilik Genel bakış, roller, üyeler ve davetlerden yönetebilirsin."),
    );
    return wrap;
  }

  function renderOverviewPane(detail, fail) {
    const wrap = el("div", "cs-overview");
    if (!has("manage_server")) {
      wrap.append(el("p", "settings-lead", "Genel bakışı düzenlemek için sunucu ayarları yetkisi gerekir."));
      return wrap;
    }
    let iconId = detail.icon || "";
    let bannerId = detail.banner_url || "";
    let prefs = loadBrandPrefs();
    const wallBoost = boostInfo(detail);
    const members = detail.members || [];
    const onlineCount = Math.max(1, Math.min(members.length || 1, (state.online && state.online.size) || 1));
    const channels = detail.channels || [];
    const voiceOpts = [["", "AFK kanalı yok"]].concat(channels.filter((c) => c.kind === "voice").map((c) => [c.name, c.name]));
    const textOpts = channels.filter((c) => c.kind === "text").map((c) => [c.name, c.name]);
    if (!textOpts.length) textOpts.push(["genel", "genel"]);

    const name = el("input");
    name.value = detail.name;
    name.maxLength = 40;
    name.className = "cs-input";

    const category = el("select", "community-select cs-input");
    SETTINGS_CATEGORIES.concat(DISCOVER_CATEGORIES.filter((c) => !SETTINGS_CATEGORIES.includes(c))).forEach((nameOpt) => {
      const option = el("option", "", nameOpt);
      option.value = nameOpt;
      category.append(option);
    });
    category.value = detail.category || "Community";
    category.addEventListener("mousedown", (event) => event.stopPropagation());

    const description = el("textarea");
    description.className = "cs-input";
    description.rows = 2;
    description.maxLength = 300;
    description.value = detail.description || "";
    description.placeholder = "Topluluk açıklaması";

    const iconFace = el("span", "cs-brand-icon-face");
    const paintIcon = () => {
      iconFace.replaceChildren();
      const url = iconUrl(iconId);
      if (url) {
        iconFace.style.background = "";
        const img = el("img");
        img.src = url;
        img.alt = "";
        iconFace.append(img);
      } else {
        const label = name.value || detail.name;
        iconFace.textContent = initials(label);
        iconFace.style.background = hue(label);
      }
    };
    paintIcon();

    const iconActions = el("div", "cs-brand-icon-actions");
    iconActions.append(
      uploadBtn("Simge yükle", ".png,.jpg,.jpeg,.webp,.gif", (id) => {
        iconId = id;
        paintIcon();
        paintLivePreview();
      }),
    );
    const iconRemove = el("button", "cs-btn", "Kaldır");
    iconRemove.type = "button";
    iconRemove.addEventListener("click", () => {
      iconId = "";
      paintIcon();
      paintLivePreview();
    });
    iconActions.append(iconRemove);

    const bannerPrev = mediaPreviewBox("Topluluk afişi yok");
    const invitePrev = mediaPreviewBox("Davet arka planı yok");
    bannerPrev.set(iconUrl(bannerId));
    invitePrev.set(iconUrl(prefs.inviteBg));

    const previewStage = el("div", "cs-invite-stage");
    const wallStage = el("div", "cs-chat-preview");
    const colorInput = el("input");
    colorInput.type = "color";
    colorInput.value = /^#[0-9a-fA-F]{6}$/.test(prefs.accent) ? prefs.accent : "#5865f2";
    const colorHex = el("input");
    colorHex.className = "cs-input cs-hex";
    colorHex.maxLength = 7;
    colorHex.value = prefs.accent || "#5865f2";

    function paintWallPreview() {
      wallStage.replaceChildren();
      wallStage.style.backgroundColor = prefs.accent || "#000000";
      const wallUrl = iconUrl(prefs.wallpaper);
      if (wallUrl) wallStage.style.backgroundImage = "url(" + JSON.stringify(wallUrl) + ")";
      else wallStage.style.backgroundImage = "";
      wallStage.append(
        el("div", "cs-chat-line", [el("span", "cs-chat-avatar"), el("span", "cs-chat-bubble is-a")]),
        el("div", "cs-chat-line", [el("span", "cs-chat-avatar"), el("span", "cs-chat-bubble is-b")]),
        el("div", "cs-chat-line", [el("span", "cs-chat-avatar"), el("span", "cs-chat-bubble is-c")]),
      );
    }

    function paintLivePreview() {
      previewStage.replaceChildren();
      previewStage.dataset.align = prefs.align || "left";
      previewStage.dataset.mode = prefs.preview || "page";
      const bg = iconUrl(prefs.inviteBg) || iconUrl(bannerId);
      if (bg) previewStage.style.backgroundImage = "url(" + JSON.stringify(bg) + ")";
      else previewStage.style.backgroundImage = "";
      const card = el("div", "cs-invite-card-live");
      if (prefs.accent) card.style.setProperty("--cs-accent", prefs.accent);
      const face = el("span", "cs-invite-face");
      const url = iconUrl(iconId);
      if (url) {
        const img = el("img");
        img.src = url;
        img.alt = "";
        face.append(img);
      } else {
        face.textContent = initials(name.value || detail.name);
        face.style.background = hue(name.value || detail.name);
      }
      const join = el("button", "cs-invite-join", "Topluluğa katıl");
      join.type = "button";
      join.tabIndex = -1;
      card.append(
        el("div", "cs-invite-top", [
          face,
          el("div", "cs-invite-meta", [
            el("strong", "", name.value || detail.name),
            el("div", "cs-invite-stats", [
              el("span", "is-online", onlineCount + " çevrimiçi"),
              el("span", "", (members.length || 1) + " üye"),
            ]),
          ]),
        ]),
        join,
      );
      previewStage.append(card);
      paintWallPreview();
    }

    name.addEventListener("input", () => {
      if (!iconId) paintIcon();
      paintLivePreview();
    });
    category.addEventListener("change", paintLivePreview);

    const modePage = el("button", "cs-chip" + (prefs.preview !== "window" ? " is-on" : ""), "Davet sayfası");
    const modeWindow = el("button", "cs-chip" + (prefs.preview === "window" ? " is-on" : ""), "Davet penceresi");
    modePage.type = modeWindow.type = "button";
    modePage.addEventListener("click", () => {
      prefs = saveBrandPrefs({ preview: "page" });
      modePage.classList.add("is-on");
      modeWindow.classList.remove("is-on");
      paintLivePreview();
    });
    modeWindow.addEventListener("click", () => {
      prefs = saveBrandPrefs({ preview: "window" });
      modeWindow.classList.add("is-on");
      modePage.classList.remove("is-on");
      paintLivePreview();
    });
    const alignRow = el("div", "cs-align-row");
    ["left", "center", "right"].forEach((align) => {
      const btn = el("button", "cs-align" + (prefs.align === align ? " is-on" : ""), align === "left" ? "⫷" : align === "center" ? "☰" : "⫸");
      btn.type = "button";
      btn.title = align;
      btn.addEventListener("click", () => {
        prefs = saveBrandPrefs({ align });
        alignRow.querySelectorAll(".cs-align").forEach((node) => node.classList.toggle("is-on", node === btn));
        paintLivePreview();
      });
      alignRow.append(btn);
    });

    const syncColor = (value) => {
      const hex = /^#[0-9a-fA-F]{6}$/.test(value) ? value : "#5865f2";
      colorInput.value = hex;
      colorHex.value = hex;
      prefs = saveBrandPrefs({ accent: hex });
      paintLivePreview();
    };
    colorInput.addEventListener("input", () => syncColor(colorInput.value));
    colorHex.addEventListener("change", () => syncColor(colorHex.value.trim()));

    const splitToggle = switchRow("Ayrılmış başlık", Boolean(prefs.splitBanner), (input) => {
      prefs = saveBrandPrefs({ splitBanner: input.checked });
    });

    const publish = switchRow("Keşfet’te yayınla", detail.is_public, () => {});
    const hideJoins = switchRow("Katılma mesajlarını gönder", !prefs.hideJoins, (input) => {
      prefs = saveBrandPrefs({ hideJoins: !input.checked });
    });

    const advanced = el("details", "cs-advanced");
    advanced.append(
      el("summary", "", "Gelişmiş"),
      el("div", "cs-advanced-body", [
        field("Kategori", category),
        field("Açıklama", description),
        publish,
      ]),
    );

    const save = el("button", "community-primary cs-save", "Değişiklikleri kaydet");
    save.type = "button";
    save.addEventListener("click", async () => {
      save.disabled = true;
      try {
        const payload = {
          category: category.value,
          description: description.value,
          is_public: publish.querySelector("input").checked,
        };
        if (state.active !== DEFAULT_ID) payload.name = name.value;
        payload.icon = iconId || "";
        payload.banner_url = bannerId || "";
        await api("/api/communities/" + state.active, { method: "PATCH", body: payload });
        await refresh();
        toast("Topluluk ayarları kaydedildi.");
        openSettings("overview");
      } catch (failure) { fail(failure); }
      finally { save.disabled = false; }
    });

    paintLivePreview();

    wrap.append(
      el("h3", "cs-section-title", "Marka"),
      el("p", "cs-section-lead", "Topluluğunun simgesini, afişini ve davet kartı görünümünü düzenle."),
      el("div", "cs-brand-block", [
        el("div", "community-field", [
          el("span", "", "Simge"),
          el("div", "cs-brand-icon-row", [
            iconFace,
            el("div", "cs-brand-icon-side", [
              iconActions,
              el("p", "cs-hint", "Hareketli simge için Seviye 1 takviye gerekir."),
            ]),
          ]),
        ]),
        field("Ad", name),
        splitToggle,
      ]),
      el("div", "cs-media-row", [
        el("div", "cs-media-controls", [
          el("span", "cs-media-label", "Banner"),
          uploadBtn("Görsel yükle", null, (id) => {
            bannerId = id;
            bannerPrev.set(iconUrl(id));
            paintLivePreview();
          }),
          el("p", "cs-hint", "Önerilen boyut 960×540. 16:9 en iyi sonucu verir."),
        ]),
        bannerPrev.frame,
      ]),
      el("div", "cs-media-row", [
        el("div", "cs-media-controls", [
          el("span", "cs-media-label", "Davet arka planı"),
          uploadBtn("Görsel yükle", null, (id) => {
            prefs = saveBrandPrefs({ inviteBg: id });
            invitePrev.set(iconUrl(id));
            paintLivePreview();
          }),
          el("p", "cs-hint", "Davet sayfası ve penceresinde görünür."),
        ]),
        invitePrev.frame,
      ]),
      el("div", "cs-preview-split", [
        el("div", "cs-preview-controls", [
          el("h4", "", "Önizle"),
          el("div", "cs-preview-modes", [modePage, modeWindow]),
          el("h4", "", "Kart hizalaması"),
          alignRow,
        ]),
        previewStage,
      ]),
      el("div", "cs-media-row is-compact", [
        el("div", "cs-media-controls", [
          el("span", "cs-media-label", "Sohbet gömülü içerik arka planı"),
          uploadBtn("Görsel yükle", null, (id) => {
            prefs = saveBrandPrefs({ embedBg: id });
            toast("Gömülü içerik arka planı kaydedildi.");
          }),
        ]),
      ]),
      el("div", "cs-wallpaper-split", [
        el("div", "cs-wallpaper-controls", [
          el("div", "cs-wallpaper-head", [
            el("strong", "", "Sohbet duvar kağıdı"),
            el("span", "cs-boost-pill", "★ Seviye 3"),
          ]),
          el("p", "cs-wallpaper-note", wallBoost.level >= 3
            ? "Üyelerin sohbet görünümünde özel arka plan kullan."
            : "Bu özellik Seviye 3 takviye ile açılır. Şu an seviye " + wallBoost.level + "."),
          uploadBtn("Görsel yükle", null, (id) => {
            if (wallBoost.level < 3) return toast("Sohbet duvar kağıdı için Seviye 3 gerekir.");
            prefs = saveBrandPrefs({ wallpaper: id });
            paintWallPreview();
            toast("Duvar kağıdı kaydedildi.");
          }, wallBoost.level < 3),
          el("div", "community-field", [
            el("span", "", "Renk"),
            el("div", "cs-color-row", [colorInput, colorHex]),
          ]),
        ]),
        wallStage,
      ]),
      el("hr", "cs-divider"),
      el("h3", "cs-section-title", "Boşta kalma ayarları"),
      el("p", "cs-section-lead", "Üyeler uzun süre ses kanalında hareketsiz kalırsa AFK kanalına taşınır."),
      selectField("AFK / boşta kanalı", voiceOpts, prefs.afkChannel || "", (value) => {
        prefs = saveBrandPrefs({ afkChannel: value });
      }),
      selectField("AFK zaman aşımı", [
        ["5", "5 dakika"], ["10", "10 dakika"], ["15", "15 dakika"], ["30", "30 dakika"], ["60", "1 saat"],
      ], prefs.afkTimeout || "5", (value) => {
        prefs = saveBrandPrefs({ afkTimeout: value });
      }),
      el("hr", "cs-divider"),
      el("h3", "cs-section-title", "Sistem ve karşılama"),
      el("p", "cs-section-lead", "Sistem mesajlarının gideceği kanalı ve karşılama davranışını seç."),
      selectField("Hedef kanal", textOpts, prefs.systemChannel || textOpts[0][0], (value) => {
        prefs = saveBrandPrefs({ systemChannel: value });
      }),
      hideJoins,
      el("hr", "cs-divider"),
      el("h3", "cs-section-title", "Varsayılan bildirimler"),
      el("p", "cs-section-lead", "Yeni üyeler için varsayılan: yalnızca bahsetmeler. Üyeler kendi tercihlerinden değiştirebilir."),
      el("hr", "cs-divider"),
      el("h3", "cs-section-title", "Bildirim sesi"),
      el("p", "cs-section-lead", "Üyeler yeni mesajlarda kısa bir ses duyar."),
      el("div", "cs-sound-row", [
        uploadBtn("Ses yükle", ".mp3,.wav,.ogg", (id) => {
          if (wallBoost.level < 3) return toast("Özel bildirim sesi için Seviye 3 gerekir.");
          prefs = saveBrandPrefs({ notifSound: id });
          toast("Bildirim sesi kaydedildi.");
        }, wallBoost.level < 3),
        el("span", "cs-hint", wallBoost.level >= 3 ? "MP3 / WAV / OGG" : "Takviye seviyesi 3 gerekir"),
      ]),
      advanced,
      el("div", "cs-actions is-sticky", [save]),
    );
    return wrap;
  }

  function renderModerationPane(detail, fail) {
    const wrap = el("div", "cs-moderation");
    const head = el("div", "cs-mod-head");
    head.append(el("div", "", [
      el("h3", "cs-section-title", "Moderasyon"),
      el("p", "cs-section-lead", "Rolünün yetkileri ve sunucunun otomatik moderasyon kuralları."),
    ]));
    if (has("manage_roles")) {
      const edit = el("button", "community-primary", "Rolleri Düzenle");
      edit.type = "button";
      edit.addEventListener("click", () => openSettings("roles"));
      head.append(edit);
    }
    wrap.append(head);

    // Yetki özeti: sunucunun hesapladığı birleşik yetkiler (detail.permissions) — Açık yeşil, Kapalı gri.
    wrap.append(el("h4", "cs-perm-title", "Yetkilerin"));
    (detail.permission_groups || []).forEach((group) => {
      const list = el("div", "cs-mod-list");
      list.append(el("p", "cs-perm-title", group.title));
      group.items.forEach((item) => {
        const on = has(item.key);
        list.append(el("div", "cs-mod-row" + (on ? " is-on" : ""), [
          el("strong", "", item.label),
          el("span", "cs-state-badge " + (on ? "is-on" : "is-off"), on ? "Açık" : "Kapalı"),
        ]));
      });
      wrap.append(list);
    });

    // AutoMod: yalnız sunucu ayarları yetkisi olanlar görür ve değiştirir.
    wrap.append(el("h4", "cs-perm-title cs-automod-title", "AutoMod ve güvenlik"));
    if (!detail.automod) {
      wrap.append(el("p", "cs-section-lead", "AutoMod kurallarını yalnız sunucu ayarları yetkisi olanlar görür ve değiştirir."));
      return wrap;
    }
    const cfg = JSON.parse(JSON.stringify(detail.automod));
    let timer = 0;
    const save = (patch) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        try {
          const saved = await api("/api/communities/" + state.active + "/automod", { method: "PUT", body: patch });
          Object.assign(detail.automod, saved);
          toast("AutoMod ayarları kaydedildi");
        } catch (failure) { fail(failure); }
      }, 350);
    };
    const card = (title, hint) => {
      const box = el("section", "cs-automod-card");
      box.append(el("strong", "", title), el("p", "cs-perm-info", hint));
      wrap.append(box);
      return box;
    };
    const select = (options, value, onChange) => {
      const node = el("select");
      options.forEach(([id, label]) => {
        const option = el("option", "", label);
        option.value = String(id);
        option.selected = String(id) === String(value);
        node.append(option);
      });
      node.addEventListener("change", () => onChange(node.value));
      return node;
    };

    const prof = card("Küfür ve hakaret filtresi", "Yasaklı kelime içeren mesajları engeller ya da sansürler. Yöneticiler ve moderatörler muaftır.");
    prof.append(switchRow("Filtreyi aç", cfg.profanity.enabled, (input) => { cfg.profanity.enabled = input.checked; save({ profanity: cfg.profanity }); }));
    prof.append(field("İşlem", select([["block", "Mesajı engelle"], ["censor", "Kelimeyi yıldızla (sansürle)"]], cfg.profanity.action, (value) => { cfg.profanity.action = value; save({ profanity: cfg.profanity }); })));
    const words = el("textarea", "cs-automod-words");
    words.rows = 3;
    words.placeholder = "Yasaklı kelimeler, virgülle ayırın (ör. kelime1, kelime2)";
    words.value = (cfg.profanity.words || []).join(", ");
    words.addEventListener("input", () => {
      cfg.profanity.words = words.value.split(",").map((item) => item.trim()).filter(Boolean);
      save({ profanity: cfg.profanity });
    });
    prof.append(field("Özel yasaklı kelime listesi", words));

    const spam = card("Spam ve hızlı mesaj koruması", "Arka arkaya hızlı ya da tekrarlayan mesajları engeller; kanal bekleme süresi (yavaş mod) uygular.");
    spam.append(switchRow("Korumayı aç", cfg.spam.enabled, (input) => { cfg.spam.enabled = input.checked; save({ spam: cfg.spam }); }));
    spam.append(field("Kanal bekleme süresi (yavaş mod)", select([[0, "Kapalı"], [5, "5 saniye"], [10, "10 saniye"], [30, "30 saniye"], [60, "1 dakika"]], cfg.spam.slowmode, (value) => { cfg.spam.slowmode = Number(value); save({ spam: cfg.spam }); })));

    const links = card("Davet ve dış bağlantı engeli", "Yetkisiz üyelerin harici veya davet bağlantısı göndermesini engeller (GIF seçici hariç).");
    links.append(switchRow("Bağlantıları engelle", cfg.links.enabled, (input) => { cfg.links.enabled = input.checked; save({ links: cfg.links }); }));

    const ver = card("Yeni üye doğrulama seviyesi", "Yazabilmek için gereken koşul.");
    ver.append(field("Seviye", select([["none", "Yok"], ["low", "Düşük (E-posta onaylı)"], ["medium", "Orta (5 dk bekleme)"]], cfg.verification, (value) => { cfg.verification = value; save({ verification: value }); })));
    return wrap;
  }

  function renderBoostsPane(detail) {
    const wrap = el("div", "cs-pane cs-boosts");
    const info = boostInfo(detail);
    const remain = Math.max(0, (info.next || 0) - info.count);
    const perks = detail.boost_perks || {};
    wrap.append(el("h3", "cs-section-title", "Takviyeler"));
    const hero = el("div", "cs-boost-hero");
    const buy = el("button", "cs-btn is-accent", "Sunucuya Takviye Yap");
    buy.type = "button";
    buy.addEventListener("click", () => openBoostModal());
    const plus = el("button", "cs-btn", "ComWit Plus edin");
    plus.type = "button";
    plus.addEventListener("click", () => openBoostModal({ focus: "plus" }));
    const goal = info.level >= 3 ? info.count : info.next;
    const meter = el("div", "cs-boost-progress");
    const bar = el("span");
    bar.style.width = (info.level >= 3 ? 100 : Math.min(100, Math.round((info.count / Math.max(1, goal)) * 100))) + "%";
    meter.append(bar);
    hero.append(
      el("div", "cs-boost-hero-copy", [
        el("strong", "", info.level ? ("Seviye " + info.level) : "Seviye 0 · Başlangıç"),
        el("p", "", info.level >= 3 ? "Maksimum seviyedesiniz." : ((info.level + 1) + ". seviyeye " + remain + " takviye kaldı")),
        el("div", "cs-boost-hero-meter", [
          el("span", "cs-boost-diamond", "◆"),
          el("span", "", info.count + " / " + goal),
        ]),
        meter,
        el("p", "cs-hint", "Şu an: " + (perks.upload_mb || 25) + " MB yükleme · " + (perks.audio_kbps || 64) + " kbps ses · " + (perks.video || "480p/30fps")),
        el("p", "cs-hint", "Takviye hakkın yoksa hak alabilir veya ComWit Plus ile devam edebilirsin."),
      ]),
      el("div", "cs-boost-hero-actions", [buy, plus]),
    );
    wrap.append(hero);
    wrap.append(el("h3", "cs-section-title", "Seviyeler"));
    const levels = el("div", "cs-boost-levels");
    [1, 2, 3].forEach((level) => {
      const unlocked = info.level >= level;
      const active = info.level === level;
      const card = el("div", "cs-boost-level" + (unlocked ? " is-unlocked" : " is-locked") + (active ? " is-active border-amber-400" : ""));
      const head = el("div", "cs-boost-level-head");
      head.append(el("h4", "", "Seviye " + level));
      if (active) head.append(el("span", "cs-active-pill", "Aktif Seviye"));
      else if (!unlocked) head.append(el("span", "cs-lock-pill", "Kilitli"));
      card.append(head);
      const ul = el("ul", "cs-perk-list");
      (BOOST_PERKS[level] || []).forEach(([text, isNew]) => {
        const li = el("li", unlocked ? "" : "is-dim");
        li.append(el("span", "", text));
        if (isNew) li.append(el("em", "cs-new-pill", "YENİ"));
        ul.append(li);
      });
      card.append(ul);
      levels.append(card);
    });
    wrap.append(levels);
    wrap.append(el("h3", "cs-section-title", "Takviye yapanlar"));
    const boosters = detail.boosters || [];
    if (!boosters.length) {
      wrap.append(el("p", "cs-empty-note", "Henüz takviye yok"));
      return wrap;
    }
    const me = String(window.officeIdentity && (window.officeIdentity.username || window.officeIdentity.userId) || "").toLocaleLowerCase("tr");
    const list = el("div", "cs-member-list");
    boosters.forEach((row) => {
      const face = el("span", "cs-member-face");
      const url = row.avatar ? iconUrl(row.avatar) : "";
      if (url) { const img = el("img"); img.src = url; img.alt = ""; face.append(img); }
      else { face.textContent = initials(row.name || row.username); face.style.background = hue(row.name || row.username); }
      const line = el("div", "cs-member-row");
      line.append(face, el("div", "cs-member-meta", [
        el("strong", "", (row.name || row.username) + "  ×" + row.count),
        el("span", "", "@" + row.username + " · " + (row.at ? new Date(row.at).toLocaleDateString("tr") : "")),
      ]));
      line.append(el("span", "member-booster", "💎"));
      if (me && String(row.username).toLocaleLowerCase("tr") === me) {
        const back = el("button", "cs-btn", "Geri çek");
        back.type = "button";
        back.addEventListener("click", () => withdrawBoost(row.count));
        line.append(back);
      }
      list.append(line);
    });
    wrap.append(list);
    return wrap;
  }

  function renderMembersPane(detail) {
    const wrap = el("div", "cs-members");
    wrap.append(el("h3", "cs-section-title", "Üyeler"));
    const members = detail.members || [];
    wrap.append(el("p", "cs-section-lead", members.length + " üye"));
    const list = el("div", "cs-member-list");
    members.slice(0, 80).forEach((member) => {
      const row = el("div", "cs-member-row");
      const face = el("span", "cs-member-face");
      face.textContent = initials(member.name || member.username || "?");
      face.style.background = hue(member.name || member.username || "?");
      row.append(
        face,
        el("div", "cs-member-meta", [
          el("strong", "", member.name || member.username || "—"),
          el("span", "", member.role_name || member.role || "üye"),
        ]),
      );
      list.append(row);
    });
    wrap.append(list);
    return wrap;
  }

  // Roller ekranı: seçili rol ve sekme yenilemeler arasında korunur.
  const rolesUi = { id: "", tab: "perms" };
  const ROLE_PALETTE = [
    ["Altın", "#f5c542"], ["Mercan Kırmızı", "#ff6b6b"], ["Zümrüt Yeşil", "#2ecc71"], ["Elektrik Mavi", "#3b82f6"],
    ["Mor", "#9b59f5"], ["Turuncu", "#f97316"], ["Pembe", "#ec4899"], ["Gri", "#9ca3af"],
  ];

  function renderRolesPane(detail, fail) {
    const wrap = el("div", "cs-roles");
    const list = el("div", "cs-role-list");
    const editor = el("div", "cs-role-editor");
    let selected = (detail.roles || []).find((role) => role.id === rolesUi.id) || (detail.roles || [])[0] || null;
    const swatches = new Map();
    const roleCounts = {};
    (detail.members || []).forEach((member) => {
      roleCounts[member.role] = (roleCounts[member.role] || 0) + 1;
    });
    const reopen = async () => {
      await refresh();
      openSettings("roles");
    };
    const roleUrl = (id) => "/api/communities/" + state.active + "/roles/" + id;
    const isNew = () => !selected || String(selected.id).startsWith("new-");

    const paintEditor = () => {
      editor.replaceChildren();
      if (!selected) {
        editor.append(el("p", "", "Bir rol seçin veya yeni rol oluşturun."));
        return;
      }
      rolesUi.id = selected.id;
      const locked = selected.id === "owner";
      const name = el("input");
      name.value = selected.name;
      name.maxLength = 24;
      name.disabled = locked;
      const color = el("input", "cs-color-input");
      color.type = "color";
      color.value = selected.color || "#9b84ee";
      color.disabled = locked;
      const hex = el("code", "cs-color-hex", color.value.toUpperCase());
      const rank = el("input");
      rank.type = "number";
      rank.min = "11";
      rank.max = String(Math.max(11, myRank() - 1));
      rank.value = String(selected.rank || 30);
      rank.disabled = Boolean(selected.builtin);

      // Renk: hazır palet + özel seçici + hex önizleme; seçim anında listeye yansır.
      const setColor = (value) => {
        color.value = value;
        hex.textContent = value.toUpperCase();
        selected.color = value;
        const dot = swatches.get(selected.id);
        if (dot) dot.style.background = value;
        palette.querySelectorAll(".cs-swatch").forEach((node) => node.classList.toggle("is-on", node.dataset.color === value.toLowerCase()));
        paintMembers();
      };
      const palette = el("div", "cs-palette");
      ROLE_PALETTE.forEach(([label, value]) => {
        const chip = el("button", "cs-swatch" + (value === (selected.color || "").toLowerCase() ? " is-on" : ""));
        chip.type = "button";
        chip.title = label;
        chip.setAttribute("aria-label", label);
        chip.dataset.color = value;
        chip.style.background = value;
        chip.disabled = locked;
        chip.addEventListener("click", () => setColor(value));
        palette.append(chip);
      });
      color.addEventListener("input", () => setColor(color.value));
      // İkinci renk (gradyan): sunucu Seviye 2 ve üstündeyse açık.
      const gradientOpen = Boolean(detail.boost_perks && detail.boost_perks.role_gradient);
      const color2 = el("input", "cs-color-input");
      color2.type = "color";
      color2.value = selected.color2 || selected.color || "#9b84ee";
      color2.disabled = locked || !gradientOpen;
      color2.title = gradientOpen ? "İkinci renk (gradyan)" : "İki renkli rol gradyanı için sunucunun Seviye 2'ye ulaşması gerekir";
      let useSecond = Boolean(selected.color2);
      const clear2 = el("button", "cs-btn", useSecond ? "Gradyanı kaldır" : "Gradyan ekle");
      clear2.type = "button";
      clear2.disabled = locked || !gradientOpen;
      clear2.addEventListener("click", () => {
        useSecond = !useSecond;
        selected.color2 = useSecond ? color2.value : "";
        clear2.textContent = useSecond ? "Gradyanı kaldır" : "Gradyan ekle";
      });
      color2.addEventListener("input", () => { if (useSecond) selected.color2 = color2.value; });
      const gradientRow = el("div", "cs-color-row", [color2, clear2, el("span", "cs-perm-info", gradientOpen ? "İki renkli rol gradyanı" : "🔒 Seviye 2 gerekir")]);
      const colorRow = el("div", "cs-color-row", [palette, color, hex]);

      const tabs = el("div", "cs-role-tabs");
      [["perms", "Yetkiler"], ["members", "Üyeler (" + (roleCounts[selected.id] || 0) + ")"]].forEach(([id, label]) => {
        const tab = el("button", "cs-role-tab" + (rolesUi.tab === id ? " is-on" : ""), label);
        tab.type = "button";
        tab.disabled = id === "members" && isNew();
        tab.addEventListener("click", () => { rolesUi.tab = id; paintEditor(); });
        tabs.append(tab);
      });
      if (rolesUi.tab === "members" && isNew()) rolesUi.tab = "perms";

      editor.append(tabs);
      if (rolesUi.tab === "members" && !isNew()) {
        editor.append(renderRoleMembers(detail, selected, fail, reopen));
        return;
      }

      // Yetkiler: kategorilere ayrılmış, her iznin altında kısa açıklama.
      const mine = detail.role && detail.role.id === "owner" ? null : new Set(detail.permissions || []);
      const boxes = {};
      const groups = el("div", "cs-perm-groups");
      (detail.permission_groups || []).forEach((group) => {
        const items = group.items.filter((item) => !mine || mine.has(item.key));
        if (!items.length) return;
        const box = el("section", "cs-perm-group");
        box.append(el("h4", "cs-perm-title", group.title));
        items.forEach((item) => {
          const row = switchRow(item.label, locked || (selected.permissions || []).includes(item.key), () => {});
          row.querySelector("span").append(el("small", "cs-perm-info", item.info));
          boxes[item.key] = row.querySelector("input");
          if (locked) { boxes[item.key].disabled = true; boxes[item.key].checked = true; }
          box.append(row);
        });
        groups.append(box);
      });
      const save = el("button", "community-primary", "Yetkileri kaydet");
      save.type = "button";
      save.hidden = locked;
      save.addEventListener("click", async () => {
        save.disabled = true;
        try {
          const permissions = Object.keys(boxes).filter((key) => boxes[key].checked);
          const body = { name: name.value, color: color.value, rank: Number(rank.value), permissions };
          if (gradientOpen) body.color2 = useSecond ? color2.value : "";
          if (!isNew()) {
            await api(roleUrl(selected.id), { method: "PATCH", body });
          } else {
            const created = await api("/api/communities/" + state.active + "/roles", { method: "POST", body });
            rolesUi.id = (created && created.id) || "";
          }
          await reopen();
          toast("Rol yetkileri kaydedildi");
        } catch (failure) { fail(failure); } finally { save.disabled = false; }
      });
      const actions = el("div", "cs-actions", [save]);
      if (locked) actions.append(el("p", "cs-perm-lock", "🔒 Kurucu rolünün yönetim yetkileri kilitlidir ve her zaman açıktır."));
      if (!selected.builtin && !isNew()) {
        const del = el("button", "cs-btn cs-btn-danger", "Rolü Sil");
        del.type = "button";
        del.addEventListener("click", async () => {
          const ok = await window.bcdConfirm({
            title: "Rolü Sil",
            message: selected.name + " rolü silinsin mi? Bu roldeki üyeler Üye rolüne döner.",
            confirmText: "Sil",
            cancelText: "İptal",
            danger: true,
          });
          if (!ok) return;
          try {
            await api(roleUrl(selected.id), { method: "DELETE" });
            rolesUi.id = "";
            await reopen();
            toast("Rol silindi.");
          } catch (failure) { fail(failure); }
        });
        actions.append(del);
      }
      editor.append(
        field("Rol adı", name),
        field("Renk", colorRow),
        field("Gradyan", gradientRow),
        field("Sıra", rank),
        el("h3", "", "İzinler"),
        groups,
        actions,
      );
    };

    (detail.roles || []).forEach((role) => {
      const btn = el("button", "cs-role-item" + (selected && selected.id === role.id ? " is-on" : ""));
      btn.type = "button";
      const swatch = el("span", "role-swatch");
      swatch.style.background = role.color || "#b5bac1";
      swatches.set(role.id, swatch);
      btn.append(swatch, el("strong", "", role.name), el("small", "", String(roleCounts[role.id] || 0)));
      btn.addEventListener("click", () => {
        selected = role;
        list.querySelectorAll(".cs-role-item").forEach((node) => node.classList.remove("is-on"));
        btn.classList.add("is-on");
        paintEditor();
      });
      list.append(btn);
    });
    const create = el("button", "community-primary", "+ Yeni Rol Oluştur");
    create.type = "button";
    create.addEventListener("click", () => {
      selected = { id: "new-" + Date.now(), name: "Yeni Rol", color: "#9b84ee", rank: Math.min(30, Math.max(11, myRank() - 1)), permissions: [...BASIC_PERMS_UI], builtin: false };
      rolesUi.tab = "perms";
      paintEditor();
    });
    list.append(create);
    paintEditor();
    wrap.append(list, editor);
    return wrap;
  }

  const BASIC_PERMS_UI = ["send_messages", "connect_voice", "share_screen", "use_bot_commands"];

  // Rolün Üyeler sekmesi: bu role sahip üyeler + sunucu üyeleri arasında arama ile tek tıkla atama / çıkarma.
  function renderRoleMembers(detail, role, fail, reopen) {
    const wrap = el("div", "cs-role-members");
    const patchRole = async (member, roleId) => {
      try {
        await api("/api/communities/" + state.active + "/members/" + encodeURIComponent(member.username), { method: "PATCH", body: { role: roleId } });
        await reopen();
        toast(roleId === "member" ? member.name + " roleden çıkarıldı." : member.name + " role atandı.");
      } catch (failure) { fail(failure); }
    };
    const people = detail.members || [];
    if (detail.members_hidden || !people.length) {
      wrap.append(el("p", "cs-section-lead", "Üyeleri görüntülemek için üye listesi yetkisi gerekir."));
      return wrap;
    }
    const holders = people.filter((member) => member.role === role.id);
    const holdersBox = el("div", "cs-member-list");
    if (!holders.length) holdersBox.append(el("p", "cs-section-lead", "Bu role sahip üye yok."));
    holders.forEach((member) => {
      const row = el("div", "cs-member-row");
      const face = el("span", "cs-member-face", initials(member.name || member.username));
      face.style.background = hue(member.name || member.username);
      row.append(face, el("div", "cs-member-meta", [el("strong", "", member.name || member.username), el("span", "", "@" + member.username)]));
      if (role.id !== "member" && role.id !== "owner") {
        const out = el("button", "cs-btn cs-btn-danger", "Çıkar");
        out.type = "button";
        out.addEventListener("click", () => patchRole(member, "member"));
        row.append(out);
      }
      holdersBox.append(row);
    });
    wrap.append(el("h4", "cs-perm-title", "Bu role sahip üyeler (" + holders.length + ")"), holdersBox);
    if (role.id === "owner" || role.id === "member") {
      wrap.append(el("p", "cs-section-lead", role.id === "owner" ? "Kurucu rolü devredilemez." : "Üye rolü varsayılandır; herkes buraya döner."));
      return wrap;
    }
    const search = el("input");
    search.type = "search";
    search.placeholder = "Sunucu üyelerinde ara ve role ata";
    const results = el("div", "cs-member-list");
    const paintResults = () => {
      results.replaceChildren();
      const needle = search.value.trim().toLocaleLowerCase("tr");
      if (!needle) return;
      people
        .filter((member) => member.role !== role.id && member.role !== "owner" && ((member.name || "") + " " + member.username).toLocaleLowerCase("tr").includes(needle))
        .slice(0, 8)
        .forEach((member) => {
          const row = el("div", "cs-member-row");
          const face = el("span", "cs-member-face", initials(member.name || member.username));
          face.style.background = hue(member.name || member.username);
          const add = el("button", "community-primary", "Ata");
          add.type = "button";
          add.addEventListener("click", () => patchRole(member, role.id));
          row.append(face, el("div", "cs-member-meta", [el("strong", "", member.name || member.username), el("span", "", "@" + member.username + " · " + (member.role_name || member.role || "Üye"))]), add);
          results.append(row);
        });
      if (!results.children.length) results.append(el("p", "cs-section-lead", "Eşleşen üye yok."));
    };
    search.addEventListener("input", paintResults);
    wrap.append(el("h4", "cs-perm-title", "Üye ekle"), search, results);
    return wrap;
  }

  function renderInvitesPane(detail, fail) {
    const wrap = el("div");
    if (!has("manage_server")) {
      wrap.append(el("p", "", "Davetleri yönetmek için yetki gerekir."));
      return wrap;
    }
    const card = el("div", "cs-invite-card");
    const code = el("strong", "cs-invite-code", detail.invite_code || "—");
    const link = el("p", "cs-invite-link", window.location.origin + "/app?invite=" + encodeURIComponent(detail.invite_code || ""));
    const actions = el("div", "cs-actions");
    const copy = el("button", "community-primary", "Kopyala");
    copy.type = "button";
    copy.addEventListener("click", async () => {
      const ok = window.bcdChat ? await window.bcdChat.copyText(link.textContent) : false;
      if (!ok) { toast("Kopyalanamadı."); return; }
      copy.textContent = "Kopyalandı!";
      window.setTimeout(() => { copy.textContent = "Kopyala"; }, 2000);
      toast("Davet bağlantısı kopyalandı.");
    });
    const renew = el("button", "", "Yeni Kod Üret / Yenile");
    renew.type = "button";
    renew.disabled = state.active === DEFAULT_ID;
    renew.addEventListener("click", async () => {
      try {
        const next = (await api("/api/communities/" + state.active + "/invite", { method: "POST" })).invite_code;
        code.textContent = next;
        link.textContent = window.location.origin + "/app?invite=" + encodeURIComponent(next);
        await refresh();
        toast("Yeni davet kodu üretildi.");
      } catch (failure) { fail(failure); }
    });
    actions.append(copy, renew);
    card.append(el("h3", "", "Davet Kodu"), code, link, actions);
    wrap.append(card);
    // Özel kalıcı davet kodu: sunucu Seviye 3'te açılır.
    const customOpen = Boolean(detail.boost_perks && detail.boost_perks.custom_invite) && state.active !== DEFAULT_ID;
    const customBox = el("div", "cs-invite-card");
    customBox.append(el("strong", "", "Özel kalıcı davet kodu"));
    const customInput = el("input");
    customInput.placeholder = "ÖRN. KULUBUM-2026";
    customInput.maxLength = 24;
    customInput.disabled = !customOpen;
    const customSave = el("button", "community-primary", "Kaydet");
    customSave.type = "button";
    customSave.disabled = !customOpen;
    customSave.addEventListener("click", async () => {
      try {
        const next = (await api("/api/communities/" + state.active + "/invite", { method: "PUT", body: { code: customInput.value } })).invite_code;
        code.textContent = next;
        link.textContent = window.location.origin + "/app?invite=" + encodeURIComponent(next);
        await refresh();
        toast("Özel davet kodu kaydedildi.");
      } catch (failure) { fail(failure); }
    });
    customBox.append(customInput, customSave, el("p", "cs-perm-info", customOpen ? "4-24 karakter: harf, rakam ve tire." : "🔒 Özel davet kodu için sunucunun Seviye 3'e ulaşması gerekir."));
    wrap.append(customBox);
    return wrap;
  }

  function sameBotChannel(saved, key) {
    const left = String(saved || "");
    const right = String(key || "");
    if (!left || !right) return false;
    if (left === right) return true;
    const leftName = left.includes(":") ? left.split(":").slice(1).join(":") : left;
    const rightName = right.includes(":") ? right.split(":").slice(1).join(":") : right;
    return leftName === rightName;
  }

  function renderChannelBotManager(detail, fail) {
    const box = el("div", "cs-bot-manage");
    box.append(el("h3", "cs-section-title", "Kanal botları"));
    box.append(el("p", "cs-hint", "Botu kapatabilir veya yalnız işaretlediğin metin kanallarında çalıştırabilirsin. Kapalı kanalda komutları işlemez."));
    const installed = Array.isArray(detail.installed_bots) ? detail.installed_bots : [];
    const texts = (detail.channels || []).filter((channel) => channel && channel.kind !== "voice");
    if (!installed.length) {
      box.append(el("p", "community-hint", "Bu toplulukta kurulu sistem botu yok. Bot vitrininden ekleyince burada görünür."));
      return box;
    }
    const patch = async (bot, body) => {
      const data = await api("/api/bots/install/" + encodeURIComponent(state.active) + "/" + encodeURIComponent(bot.id), {
        method: "PATCH",
        body,
      });
      if (data && data.bot) Object.assign(bot, data.bot);
      return data;
    };
    installed.forEach((bot) => {
      const card = el("div", "cs-toggle-card");
      const head = el("div", "cs-toggle-row");
      const copy = el("div", "cs-toggle-copy");
      copy.append(el("strong", "", (bot.icon || "🤖") + "  " + (bot.name || "Bot")), el("p", "", bot.short || "Sistem botu"));
      const enabled = el("input");
      enabled.type = "checkbox";
      enabled.checked = bot.enabled !== false;
      enabled.addEventListener("change", async () => {
        try {
          await patch(bot, { enabled: enabled.checked });
          card.querySelectorAll(".cs-bot-channel input").forEach((input) => { input.disabled = !enabled.checked; });
          if (window.bcdToast) window.bcdToast(enabled.checked ? "Bot açıldı." : "Bot kapatıldı.", "success");
        } catch (failure) {
          enabled.checked = !enabled.checked;
          fail(failure);
        }
      });
      const sw = el("label", "cs-switch cs-switch-bare");
      sw.append(enabled);
      head.append(copy, sw);
      const channels = el("div", "cs-bot-channels");
      if (!texts.length) channels.append(el("p", "community-hint", "Metin kanalı yok."));
      texts.forEach((channel) => {
        const key = channel.key || channel.name;
        const label = el("label", "cs-bot-channel");
        const input = el("input");
        input.type = "checkbox";
        input.checked = bot.enabled !== false && (!Array.isArray(bot.channels) || bot.channels.some((item) => sameBotChannel(item, key)));
        input.disabled = bot.enabled === false;
        input.addEventListener("change", async () => {
          const keys = texts.map((item) => item.key || item.name).filter(Boolean);
          let next = Array.isArray(bot.channels) ? bot.channels.slice() : keys.slice();
          next = next.filter((item) => !sameBotChannel(item, key));
          if (input.checked) next.push(key);
          try {
            await patch(bot, { channels: next });
          } catch (failure) {
            input.checked = !input.checked;
            fail(failure);
          }
        });
        label.append(input, el("span", "", "# " + (channel.label || channel.name || key)));
        channels.append(label);
      });
      card.append(head, channels);
      box.append(card);
    });
    return box;
  }

  function renderBotsPane(detail, fail) {
    const wrap = el("div", "cs-pane cs-bots-pane");
    wrap.append(renderChannelBotManager(detail, fail));
    wrap.append(el("h3", "cs-section-title", "Topluluk botu"));
    const tabs = el("div", "cs-bot-tabs");
    ["Genel", "Hoş geldiniz", "Roller", "Seviyeler", "Otomoderasyon", "Uyarılar"].forEach((label, i) => {
      const btn = el("button", "cs-bot-tab" + (i === 0 ? " is-on" : ""), label);
      btn.type = "button";
      btn.addEventListener("click", () => {
        tabs.querySelectorAll(".cs-bot-tab").forEach((node) => node.classList.toggle("is-on", node === btn));
      });
      tabs.append(btn);
    });
    wrap.append(tabs);
    const alert = el("div", "cs-info-card");
    const addOfficial = el("button", "cs-btn is-accent", "Botu ekle");
    addOfficial.type = "button";
    addOfficial.addEventListener("click", () => toast("Bot daveti bir sonraki adımda bağlanacak."));
    alert.append(
      el("strong", "", "BCD Bot bu toplulukta yapılandırılabilir"),
      el("p", "", "Botun rolünü yöneteceği rollerin üstüne taşı. Komutlar, seviye ve otomoderasyonu aşağıdan aç."),
      addOfficial,
    );
    wrap.append(alert);

    let botPrefs = loadCsPrefs("bot", { commands: true, levels: false, automod: false, language: "tr" });
    wrap.append(
      csToggleCard("Komutlar", "Moderasyon ve yardımcı metin komutlarını aç.", botPrefs.commands, (on) => { botPrefs = saveCsPrefs("bot", { commands: on }); }),
      csToggleCard("Seviyeler", "Mesaj ve ses aktivitesiyle XP / seviye sistemi.", botPrefs.levels, (on) => { botPrefs = saveCsPrefs("bot", { levels: on }); }),
      csToggleCard("Otomoderasyon", "Spam, küfür ve link filtrelerini otomatik uygula.", botPrefs.automod, (on) => { botPrefs = saveCsPrefs("bot", { automod: on }); }),
    );
    const lang = el("select", "cs-input");
    [["tr", "Türkçe"], ["en", "İngilizce"]].forEach(([v, l]) => { const o = el("option", "", l); o.value = v; lang.append(o); });
    lang.value = botPrefs.language || "tr";
    lang.addEventListener("change", () => { botPrefs = saveCsPrefs("bot", { language: lang.value }); });
    lang.addEventListener("mousedown", (event) => event.stopPropagation());
    wrap.append(field("Bot dili", lang));

    const cmds = el("div", "cs-cmd-list");
    [
      "#nick [@üye] [yeni ad] — Takma ad ayarla veya sıfırla",
      "#move [@üye] [ses-kanal] — Üyeyi ses kanalına taşı",
      "#lock / #unlock — Kanalı kilitle veya aç",
      "#ban / #kick / #mute / #warn — Moderasyon",
      "#clear [adet] — Mesaj temizle",
      "#role / #user / #server / #rank — Bilgi komutları",
    ].forEach((line) => cmds.append(el("code", "cs-cmd", line)));
    wrap.append(el("h4", "cs-subhead", "Komutlar"), cmds);

    if (window.officeRole === "founder" && state.active !== DEFAULT_ID) {
      wrap.append(el("hr", "cs-divider"), switchRow("Bu toplulukta AI ajanları aktif", detail.agents_enabled, async (input) => {
        try {
          await api("/api/communities/" + state.active + "/agents", { method: "PATCH", body: { enabled: input.checked } });
          await refresh();
        } catch (failure) { fail(failure); input.checked = !input.checked; }
      }));
    }
    if (!has("manage_server")) return wrap;
    wrap.append(el("hr", "cs-divider"), el("h3", "cs-section-title", "3D Oda Botları"));
    const list = el("ul", "community-roles");
    (detail.bots || []).forEach((bot) => {
      const item = el("li");
      const swatch = el("span", "role-swatch");
      swatch.style.background = bot.color || "#b5bac1";
      item.append(swatch, el("strong", "", bot.name), el("span", "role-perms", bot.role || "Rol yok"));
      const remove = el("button", "community-channel-remove", "×");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        try {
          await api("/api/communities/" + state.active + "/bots/" + encodeURIComponent(bot.id), { method: "DELETE" });
          await refresh();
          openSettings("bots");
        } catch (failure) { fail(failure); }
      });
      item.append(remove);
      list.append(item);
    });
    if (!(detail.bots || []).length) list.append(el("li", "community-hint", "Henüz 3D oda botu yok."));
    wrap.append(list);
    const form = el("form", "community-form");
    const botName = el("input");
    botName.maxLength = 32;
    botName.required = true;
    botName.placeholder = "Bot adı";
    const botRole = el("input");
    botRole.maxLength = 48;
    botRole.placeholder = "Uzmanlık rolü";
    const botPrompt = el("textarea");
    botPrompt.maxLength = 2000;
    botPrompt.rows = 3;
    botPrompt.placeholder = "Sistem promptu";
    const addBot = el("button", "community-primary", "Yeni 3D Oda Botu Ekle");
    addBot.type = "submit";
    addBot.disabled = (detail.bots || []).length >= 8;
    form.append(field("Bot adı", botName), field("Uzmanlık rolü", botRole), field("Sistem promptu", botPrompt), addBot);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        await api("/api/communities/" + state.active + "/bots", {
          method: "POST",
          body: { name: botName.value, role: botRole.value, prompt: botPrompt.value },
        });
        await refresh();
        openSettings("bots");
        toast("Bot eklendi.");
      } catch (failure) { fail(failure); }
    });
    wrap.append(form);
    return wrap;
  }

  // ---- Başlangıç ----
  window.bcdCommunities = {
    active: () => state.active,
    detail: () => state.detail,
    list: () => state.list.slice(),
    categories: () => {
      const detail = state.detail;
      const rows = (detail && Array.isArray(detail.categories)) ? detail.categories : [];
      return rows.map((row) => ({ id: String(row.id || ""), name: String(row.name || row.id || "") })).filter((row) => row.id);
    },
    repaint: () => { paintChannels(); },
    can: (permission) => has(permission),
    // Seviyeye göre avantajlar (sunucu tablosu): yükleme sınırı, ses / yayın kalitesi...
    perks: (communityId) => {
      const info = communityId === state.active ? state.detail : details.get(communityId);
      return (info && info.boost_perks) || null;
    },
    uploadLimit: (communityId) => {
      const info = communityId === state.active ? state.detail : details.get(communityId);
      return ((info && info.boost_perks && info.boost_perks.upload_mb) || 25) * 1024 * 1024;
    },
    // Başka bir topluluktaki yetki (önbellekteki ayrıntıdan); bilinmiyorsa izin verilir, sunucu zaten denetler.
    canIn: (communityId, permission) => {
      const info = communityId === state.active ? state.detail : details.get(communityId);
      if (!info || !info.role) return true;
      return (info.permissions || []).includes(permission);
    },
    renderChannels: paintChannelList,
    paintChannelList,
    refresh,
    select,
  };
  state.active = readActive();
  const add = document.getElementById("rail-add");
  if (add) add.addEventListener("click", openCreateJoin);
  const settings = document.getElementById("community-settings");
  if (settings) settings.addEventListener("click", () => openSettings());
  const brandBtn = document.getElementById("community-brand-btn");
  if (brandBtn) {
    brandBtn.addEventListener("click", (event) => {
      event.preventDefault();
      const rect = brandBtn.getBoundingClientRect();
      brandBtn.setAttribute("aria-expanded", "true");
      openContextMenu(rect.left, rect.bottom + 6, state.active);
    });
  }
  const boostBar = document.getElementById("goal-level");
  if (boostBar) {
    boostBar.addEventListener("click", () => openBoostModal());
    boostBar.addEventListener("mouseenter", () => {
      if (boostHoverTimer) window.clearTimeout(boostHoverTimer);
      boostHoverTimer = window.setTimeout(showBoostHover, 120);
    });
    boostBar.addEventListener("mouseleave", hideBoostHover);
  }
  const boostHover = document.getElementById("boost-hover-card");
  if (boostHover) {
    boostHover.addEventListener("mouseenter", () => {
      if (boostHoverTimer) window.clearTimeout(boostHoverTimer);
    });
    boostHover.addEventListener("mouseleave", hideBoostHover);
  }
  window.bcdOpenBoostModal = openBoostModal;
  window.bcdMuteAllCommunities = (untilMs) => {
    const map = readMutes();
    const until = untilMs < 0 ? -1 : Date.now() + untilMs;
    state.list.forEach((item) => { map[item.id] = { until }; });
    writeMutes(map);
    try { localStorage.setItem(GLOBAL_MUTE_KEY, JSON.stringify({ until })); } catch (_) { /* yok */ }
    paintChannelList();
  };
  window.bcdUnmuteAllCommunities = () => {
    writeMutes({});
    try { localStorage.removeItem(GLOBAL_MUTE_KEY); } catch (_) { /* yok */ }
    paintChannelList();
  };
  const logo = document.querySelector(".rail-logo");
  if (logo) {
    logo.addEventListener("click", () => select(DEFAULT_ID));
    logo.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") select(DEFAULT_ID); });
  }
  document.addEventListener("click", (event) => {
    if (!ctxNode) return;
    if (ctxNode.contains(event.target)) return;
    if (brandBtn && brandBtn.contains(event.target)) return;
    closeContextMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeContextMenu();
      hideTip();
    }
  });
  window.addEventListener("bcd:presence", (event) => {
    state.online = new Set(((event.detail && event.detail.online) || []).map((name) => String(name).toLocaleLowerCase("tr")));
    state.activities = (event.detail && event.detail.activities) || {};
    paintMembers();
    paintChannels();
  });
  // Kanal yönetimi (static/channels.js) için: yetki ve topluluk ayrıntısı.
  window.bcdCanManageChannels = () => has("manage_channels");
  window.bcdCanPinChannels = () => canPinChannels();
  window.bcdSetChannelPinned = setChannelPinned;
  window.bcdIsChannelPinned = (name) => pinnedFor(state.active).some((item) => item.name === name);
  window.bcdActiveCommunity = () => state.active;
  window.bcdMyRoleId = () => {
    const detail = state.detail;
    return detail && detail.role && detail.role.id ? detail.role.id : "";
  };
  window.bcdCommunityDetail = (id) => (id && id !== state.active ? details.get(id) || null : state.detail);
  window.addEventListener("bcd:community", (event) => {
    const payload = event.detail || {};
    if (payload.removed && payload.id === state.active) {
      toast("Bu topluluktan çıkarıldınız.");
      select(DEFAULT_ID);
      return;
    }
    refresh();
  });
  window.addEventListener("bcd:channel-access", (event) => {
    const item = event.detail || {};
    const key = item.key || item.name;
    if (!key || !state.detail || !Array.isArray(state.detail.channels)) return;
    const row = state.detail.channels.find((channel) => channel.key === key || channel.name === key || channel.name === item.name);
    if (row) {
      if (item.overrides && typeof item.overrides === "object") row.overrides = item.overrides;
      if ("is_locked" in item) row.is_locked = Boolean(item.is_locked);
      if ("allowed_roles" in item) row.allowed_roles = Array.isArray(item.allowed_roles) ? item.allowed_roles.slice() : [];
    }
    paintChannelList();
  });
  window.addEventListener("bcd:channel-layout", (event) => {
    const payload = event.detail || {};
    const id = payload.id || payload.community_id;
    if (!id || id !== state.active) return;
    if (Array.isArray(payload.pinned)) pinnedLayoutCache.set(id, payload.pinned);
    else loadChannelLayout(id, true).then(() => paintChannelList());
    paintChannelList();
  });
  refresh().then(() => {
    if (state.active !== DEFAULT_ID) select(state.active);
  });
})();
