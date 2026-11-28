(function () {
  // Topluluklar: sol çubuk, oluştur/katıl, ayarlar, roller ve rol gruplu üye listesi.
  // Yetkisiz butonlar gizlenir; asıl denetim sunucudadır (api/communities.py).
  const DEFAULT_ID = "bcd";
  const ACTIVE_KEY = "bcd-community";
  const state = { list: [], active: DEFAULT_ID, detail: null, online: new Set(), activities: {} };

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
    if (text !== undefined) node.textContent = text;
    return node;
  }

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
      button.title = item.name;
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
      // Üzerine gelince ayrıntılar önceden alınır; tıklayınca bekleme olmaz.
      button.addEventListener("mouseenter", () => prefetch(item.id), { once: true });
      rail.append(button);
    });
    const logo = document.querySelector(".rail-logo");
    if (logo) {
      logo.classList.toggle("is-on", state.active === DEFAULT_ID);
      logo.setAttribute("role", "button");
      logo.tabIndex = 0;
      logo.title = "BCD TECHNOLOGIES";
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

  function paintChannelList() {
    const defaults = document.getElementById("default-channels");
    const box = document.getElementById("community-channels");
    const detail = state.detail;
    const isDefault = state.active === DEFAULT_ID;
    if (defaults) defaults.hidden = !isDefault;
    document.querySelectorAll("#default-channels .channel-add").forEach((button) => { button.hidden = !has("manage_channels"); });
    if (!box) return;
    box.hidden = isDefault;
    box.replaceChildren();
    if (isDefault || !detail) return;
    [["text", "Metin Kanalları", "#"], ["voice", "Sesli Kanallar", "🔊"]].forEach(([kind, title, mark]) => {
      const head = el("p", "side-kicker", title + " ");
      if (has("manage_channels")) {
        const add = el("button", "channel-add", "+");
        add.type = "button";
        add.setAttribute("aria-label", title + " ekle");
        add.addEventListener("click", () => window.openChannelModal && window.openChannelModal(kind));
        head.append(add);
      }
      box.append(head);
      detail.channels.filter((channel) => channel.kind === kind).forEach((channel) => {
        const row = el("div", "community-channel");
        const button = el("button", "nav-btn");
        button.type = "button";
        button.dataset.channelNav = channel.key;
        button.dataset.channelKind = kind;
        if (kind === "voice") button.dataset.voiceNav = channel.key;
        button.append(el("span", "ch", mark), document.createTextNode(" " + channel.label));
        if (window.bcdApplyChannelLockMark) window.bcdApplyChannelLockMark(button, channel);
        button.addEventListener("click", () => {
          if (kind === "text") {
            if (window.openChannel) window.openChannel(channel.key);
          } else if (window.joinVoice) {
            window.joinVoice(channel.key, channel.label);
          }
        });
        row.append(button);
        box.append(row);
        if (kind === "voice") {
          // Katılımcılar (avatar, ad, mikrofon / kulaklık durumu) varsayılan sunucudaki sesli
          // kanallarla aynı satırla collab.js tarafından doldurulur ve ses durumu değiştikçe güncellenir.
          const roster = el("ul", "voice-roster");
          roster.dataset.voiceRoster = channel.key;
          box.append(roster);
        }
      });
    });
    if (window.bcdFillVoiceRosters) window.bcdFillVoiceRosters();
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
    const name = el("span", "member-name", member.name);
    name.style.color = role.color || "";
    name.title = member.title ? member.name + " · " + member.title : member.name;
    body.append(name);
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
    const below = member.rank < myRank();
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
      row.append(select);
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
      row.append(kick);
    }
    return row;
  }

  function paintBrand() {
    const name = document.getElementById("community-name");
    const settings = document.getElementById("community-settings");
    if (name) name.textContent = state.detail ? state.detail.name : "BCD TECHNOLOGIES";
    const canManage = has("manage_server") || has("manage_roles");
    const canLeave = state.active !== DEFAULT_ID && state.detail && state.detail.role && state.detail.role.id !== "owner";
    const founder = window.officeRole === "founder" && state.active !== DEFAULT_ID;
    if (settings) settings.hidden = !(canManage || canLeave || founder);
  }

  // ---- Durum ----
  // Topluluk ayrıntıları önbellekte tutulur (stale-while-revalidate): geçişte önbellekteki
  // hâl anında çizilir, güncel hâl arka planda gelince yalnız değiştiyse yeniden çizilir.
  const details = new Map();

  function prefetch(id) {
    if (details.has(id)) return;
    api("/api/communities/" + id).then((body) => details.set(id, body)).catch(() => {});
  }

  function paintDetail() {
    paintBrand();
    paintChannels();
    paintMembers();
    window.dispatchEvent(new CustomEvent("bcd:community-changed", { detail: { id: state.active, detail: state.detail } }));
  }

  async function refresh() {
    const [list, detail] = await Promise.all([
      api("/api/communities").then((body) => body.communities || []).catch(() => null),
      api("/api/communities/" + state.active).catch(() => null),
    ]);
    if (list) state.list = list;
    if (!state.list.some((item) => item.id === state.active)) {
      state.active = DEFAULT_ID;
      paintRail();
      return refresh();
    }
    paintRail();
    const changed = JSON.stringify(detail) !== JSON.stringify(state.detail);
    state.detail = detail;
    if (detail) details.set(state.active, detail);
    else details.delete(state.active);
    if (changed) paintDetail();
    return state.detail;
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

  function openCreateJoin() {
    const card = modal("Topluluk oluştur veya katıl");
    const tabs = el("div", "community-tabs");
    const createTab = el("button", "is-on", "Oluştur");
    const joinTab = el("button", "", "Davetle katıl");
    createTab.type = joinTab.type = "button";
    tabs.append(createTab, joinTab);
    const error = el("p", "community-error");
    error.setAttribute("role", "status");

    const createForm = el("form", "community-form");
    const name = el("input");
    name.maxLength = 40;
    name.required = true;
    name.placeholder = "Örn. Tasarım Ekibi";
    const icon = el("input");
    icon.type = "file";
    icon.accept = ".png,.jpg,.jpeg,.webp,.gif";
    const create = el("button", "community-primary", "Topluluğu oluştur");
    create.type = "submit";
    createForm.append(field("Topluluk adı", name), field("İkon / logo (isteğe bağlı)", icon), create);
    createForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      error.textContent = "";
      create.disabled = true;
      try {
        const iconId = icon.files && icon.files[0] ? await uploadIcon(icon.files[0]) : "";
        const made = await api("/api/communities", { method: "POST", body: { name: name.value, icon: iconId } });
        closePanels();
        await select(made.id);
        toast("“" + made.name + "” oluşturuldu.");
      } catch (failure) {
        error.textContent = failure.message;
      } finally {
        create.disabled = false;
      }
    });

    const joinForm = el("form", "community-form");
    joinForm.hidden = true;
    const code = el("input");
    code.maxLength = 40;
    code.required = true;
    code.placeholder = "BCD-XXXXXXXX";
    const join = el("button", "community-primary", "Katıl");
    join.type = "submit";
    joinForm.append(field("Davet kodu", code), join);
    joinForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      error.textContent = "";
      try {
        const joined = await api("/api/communities/join", { method: "POST", body: { invite_code: code.value } });
        closePanels();
        await select(joined.id);
        toast("“" + joined.name + "” topluluğuna katıldınız.");
      } catch (failure) {
        error.textContent = failure.message;
      }
    });

    const show = (which) => {
      createTab.classList.toggle("is-on", which === "create");
      joinTab.classList.toggle("is-on", which === "join");
      createForm.hidden = which !== "create";
      joinForm.hidden = which !== "join";
      error.textContent = "";
      (which === "create" ? name : code).focus();
    };
    createTab.addEventListener("click", () => show("create"));
    joinTab.addEventListener("click", () => show("join"));
    card.append(tabs, createForm, joinForm, error);
    name.focus();
  }

  const DISCOVER_CATEGORIES = [
    "Gaming", "Music", "Entertainment", "Education", "Science & Technology",
    "Content Creator", "Anime & Manga", "Movies & TV", "Other",
  ];

  // Sunucu Ayarları → Genel Bakış: Keşfet'te yayınlama, kategori, açıklama ve banner.
  function overviewSection(detail, fail) {
    const section = el("section", "community-section");
    section.append(el("h3", "", "Genel Bakış"));
    const publish = el("input");
    publish.type = "checkbox";
    publish.checked = Boolean(detail.is_public);
    const toggle = el("label", "community-toggle discover-publish");
    toggle.append(publish, el("span", "", "Bu topluluğu Keşfet sayfasında yayınla"));
    const category = el("select", "community-select");
    DISCOVER_CATEGORIES.forEach((name) => {
      const option = el("option", "", name);
      option.value = name;
      option.selected = name === (detail.category || "Other");
      category.append(option);
    });
    const description = el("textarea");
    description.rows = 3;
    description.maxLength = 300;
    description.placeholder = "Keşfet kartında görünecek kısa tanıtım (en az 10 karakter)";
    description.value = detail.description || "";
    const banner = el("input");
    banner.type = "file";
    banner.accept = ".png,.jpg,.jpeg,.webp,.gif";
    const save = el("button", "community-primary", "Genel Bakışı kaydet");
    save.type = "button";
    save.addEventListener("click", async () => {
      save.disabled = true;
      try {
        const body = { category: category.value, description: description.value, is_public: publish.checked };
        if (banner.files && banner.files[0]) body.banner_url = await uploadIcon(banner.files[0]);
        await api("/api/communities/" + state.active, { method: "PATCH", body });
        await refresh();
        toast(publish.checked ? "Topluluk Keşfet'te yayınlanıyor." : "Genel bakış kaydedildi.");
      } catch (failure) {
        fail(failure);
      } finally {
        save.disabled = false;
      }
    });
    section.append(toggle, field("Kategori", category), field("Açıklama", description), field("Banner görseli", banner), save);
    return section;
  }

  function openSettings() {
    const detail = state.detail;
    if (!detail) return;
    const card = modal(detail.name + " — Ayarlar");
    const error = el("p", "community-error");
    error.setAttribute("role", "status");
    const fail = (failure) => { error.textContent = failure.message; };

    if (has("manage_server")) card.append(overviewSection(detail, fail));

    if (has("manage_server") && state.active !== DEFAULT_ID) {
      const section = el("section", "community-section");
      section.append(el("h3", "", "Davet kodu"));
      const row = el("div", "community-invite");
      const value = el("code", "", detail.invite_code || "—");
      const copy = el("button", "", "Kopyala");
      const renew = el("button", "", "Yenile");
      copy.type = renew.type = "button";
      copy.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(value.textContent); toast("Davet kodu kopyalandı."); } catch (failure) { toast("Kopyalanamadı; kodu elle seçin."); }
      });
      renew.addEventListener("click", async () => {
        try {
          value.textContent = (await api("/api/communities/" + state.active + "/invite", { method: "POST" })).invite_code;
          toast("Eski davet kodu artık geçersiz.");
        } catch (failure) { fail(failure); }
      });
      row.append(value, copy, renew);
      section.append(row);

      const name = el("input");
      name.value = detail.name;
      name.maxLength = 40;
      const icon = el("input");
      icon.type = "file";
      icon.accept = ".png,.jpg,.jpeg,.webp,.gif";
      const save = el("button", "community-primary", "Kaydet");
      save.type = "button";
      save.addEventListener("click", async () => {
        try {
          const body = { name: name.value };
          if (icon.files && icon.files[0]) body.icon = await uploadIcon(icon.files[0]);
          await api("/api/communities/" + state.active, { method: "PATCH", body });
          await refresh();
          toast("Topluluk güncellendi.");
        } catch (failure) { fail(failure); }
      });
      section.append(field("Topluluk adı", name), field("Yeni ikon", icon), save);
      card.append(section);
    }

    if (has("manage_roles")) {
      const section = el("section", "community-section");
      section.append(el("h3", "", "Roller"));
      const list = el("ul", "community-roles");
      detail.roles.forEach((role) => {
        const item = el("li");
        const swatch = el("span", "role-swatch");
        swatch.style.background = role.color || "#b5bac1";
        const perms = (role.permissions || []).map((perm) => (detail.permission_labels || {})[perm] || perm).join(", ") || "Yetki yok";
        item.append(swatch, el("strong", "", role.name), el("span", "role-perms", perms));
        if (!role.builtin && role.rank < myRank()) {
          const remove = el("button", "community-channel-remove", "×");
          remove.type = "button";
          remove.setAttribute("aria-label", role.name + " rolünü sil");
          remove.addEventListener("click", async () => {
            try {
              await api("/api/communities/" + state.active + "/roles/" + role.id, { method: "DELETE" });
              await refresh();
              openSettings();
            } catch (failure) { fail(failure); }
          });
          item.append(remove);
        }
        list.append(item);
      });
      section.append(list);
      const form = el("form", "community-form");
      const roleName = el("input");
      roleName.maxLength = 24;
      roleName.required = true;
      roleName.placeholder = "Örn. Editör";
      const color = el("input");
      color.type = "color";
      color.value = "#9b84ee";
      const rank = el("input");
      rank.type = "number";
      rank.min = "11";
      rank.max = String(Math.max(11, myRank() - 1));
      rank.value = String(Math.min(30, Math.max(11, myRank() - 1)));
      const boxes = el("div", "community-perms");
      const mine = detail.role && detail.role.id === "owner" ? Object.keys(detail.permission_labels || {}) : detail.permissions || [];
      mine.forEach((perm) => {
        const label = el("label");
        const box = el("input");
        box.type = "checkbox";
        box.value = perm;
        label.append(box, document.createTextNode(" " + ((detail.permission_labels || {})[perm] || perm)));
        boxes.append(label);
      });
      const add = el("button", "community-primary", "Rol ekle");
      add.type = "submit";
      form.append(field("Rol adı", roleName), field("Renk", color), field("Sıra (yüksek = daha yetkili)", rank), boxes, add);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        try {
          const permissions = Array.from(boxes.querySelectorAll("input:checked")).map((box) => box.value);
          await api("/api/communities/" + state.active + "/roles", { method: "POST", body: { name: roleName.value, color: color.value, rank: Number(rank.value), permissions } });
          await refresh();
          openSettings();
          toast("Rol eklendi.");
        } catch (failure) { fail(failure); }
      });
      section.append(form);
      card.append(section);
    }

    if (has("manage_server")) {
      // Oda botları: 3D odada her bot için bir masa ve avatar çizilir (şimdilik yanıt vermezler).
      const section = el("section", "community-section");
      section.append(el("h3", "", "Oda botları"));
      section.append(el("p", "community-hint", "Eklenen her bot 3D odada kendi masasıyla görünür. En fazla 8 bot."));
      const list = el("ul", "community-roles");
      (detail.bots || []).forEach((bot) => {
        const item = el("li");
        const swatch = el("span", "role-swatch");
        swatch.style.background = bot.color || "#b5bac1";
        item.append(swatch, el("strong", "", bot.name), el("span", "role-perms", bot.role || "Rol yok"));
        const remove = el("button", "community-channel-remove", "×");
        remove.type = "button";
        remove.setAttribute("aria-label", bot.name + " botunu kaldır");
        remove.addEventListener("click", async () => {
          try {
            await api("/api/communities/" + state.active + "/bots/" + encodeURIComponent(bot.id), { method: "DELETE" });
            await refresh();
            openSettings();
            toast("Bot kaldırıldı.");
          } catch (failure) { fail(failure); }
        });
        item.append(remove);
        list.append(item);
      });
      if (!(detail.bots || []).length) list.append(el("li", "community-hint", "Henüz bot yok; oda boş."));
      section.append(list);
      const form = el("form", "community-form");
      const botName = el("input");
      botName.maxLength = 32;
      botName.required = true;
      botName.placeholder = "Örn. Asistan";
      const botRole = el("input");
      botRole.maxLength = 48;
      botRole.placeholder = "Örn. Müşteri desteği";
      const botPrompt = el("textarea");
      botPrompt.maxLength = 2000;
      botPrompt.rows = 3;
      botPrompt.placeholder = "Botun görevi ve üslubu (sistem promptu)";
      const addBot = el("button", "community-primary", "Bot ekle");
      addBot.type = "submit";
      addBot.disabled = (detail.bots || []).length >= 8;
      form.append(field("Bot adı", botName), field("Rolü / uzmanlığı", botRole), field("Sistem promptu", botPrompt), addBot);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        try {
          await api("/api/communities/" + state.active + "/bots", { method: "POST", body: { name: botName.value, role: botRole.value, prompt: botPrompt.value } });
          await refresh();
          openSettings();
          toast("Bot eklendi.");
        } catch (failure) { fail(failure); }
      });
      section.append(form);
      card.append(section);
    }

    if (window.officeRole === "founder" && state.active !== DEFAULT_ID) {
      const section = el("section", "community-section");
      section.append(el("h3", "", "AI ajanları"));
      const label = el("label", "community-toggle");
      const box = el("input");
      box.type = "checkbox";
      box.checked = Boolean(detail.agents_enabled);
      label.append(box, document.createTextNode(" Bu toplulukta AI ajanları açık (ortak API kotasını kullanır)"));
      box.addEventListener("change", async () => {
        try {
          await api("/api/communities/" + state.active + "/agents", { method: "PATCH", body: { enabled: box.checked } });
          await refresh();
        } catch (failure) { fail(failure); box.checked = !box.checked; }
      });
      section.append(label);
      card.append(section);
    }

    if (state.active !== DEFAULT_ID && detail.role && detail.role.id !== "owner") {
      const leave = el("button", "community-danger", "Topluluktan ayrıl");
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
          if (window.bcdToast) window.bcdToast({ type: "success", message: "Topluluktan ayrıldınız." });
        } catch (failure) { fail(failure); }
      });
      card.append(leave);
    }
    card.append(error);
  }

  // ---- Başlangıç ----
  window.bcdCommunities = {
    active: () => state.active,
    detail: () => state.detail,
    list: () => state.list.slice(),
    repaint: () => { if (state.active !== DEFAULT_ID) paintChannels(); },
    refresh,
    select,
  };
  state.active = readActive();
  const add = document.getElementById("rail-add");
  if (add) add.addEventListener("click", openCreateJoin);
  const settings = document.getElementById("community-settings");
  if (settings) settings.addEventListener("click", openSettings);
  const logo = document.querySelector(".rail-logo");
  if (logo) {
    logo.addEventListener("click", () => select(DEFAULT_ID));
    logo.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") select(DEFAULT_ID); });
  }
  window.addEventListener("bcd:presence", (event) => {
    state.online = new Set(((event.detail && event.detail.online) || []).map((name) => String(name).toLocaleLowerCase("tr")));
    state.activities = (event.detail && event.detail.activities) || {};
    paintMembers();
    if (state.active !== DEFAULT_ID) paintChannels();
  });
  // Kanal yönetimi (static/channels.js) için: yetki ve topluluk ayrıntısı.
  window.bcdCanManageChannels = () => has("manage_channels");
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
  refresh().then(() => {
    if (state.active !== DEFAULT_ID) select(state.active);
  });
})();
