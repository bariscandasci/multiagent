/* Bot Sistemi: dizin, detay modalı, kurulum, geliştirici portalı, komut autocomplete */
(function () {
  "use strict";

  const state = {
    official: [],
    community: [],
    query: "",
    category: "",
    selected: null,
    commands: [],
    acIndex: -1,
  };

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function api(path, opts) {
    const fn = window.apiFetch || fetch;
    return fn(path, opts);
  }

  function showBots() {
    if (window.showView) window.showView("bots", "dm");
    loadCatalog();
    if (window.lucide && window.lucide.createIcons) window.lucide.createIcons();
  }

  async function loadCatalog() {
    const status = document.getElementById("bots-status");
    if (status) status.textContent = "Botlar yükleniyor…";
    try {
      const q = encodeURIComponent(state.query || "");
      const cat = encodeURIComponent(state.category || "");
      const res = await api("/api/bots/catalog?q=" + q + "&category=" + cat);
      if (!res.ok) throw new Error("katalog");
      const data = await res.json();
      state.official = data.official || [];
      state.community = data.community || [];
      paintGrids();
      if (status) status.textContent = "";
    } catch (err) {
      if (status) status.textContent = "Bot kataloğu yüklenemedi.";
    }
  }

  function paintGrids() {
    paintGrid("bots-official-grid", state.official);
    paintGrid("bots-community-grid", state.community);
    if (window.lucide && window.lucide.createIcons) window.lucide.createIcons();
  }

  function paintGrid(id, bots) {
    const grid = document.getElementById(id);
    if (!grid) return;
    grid.replaceChildren();
    if (!bots.length) {
      grid.append(el("p", "bots-empty", id.includes("community") ? "Henüz yayınlanmış topluluk botu yok." : "Resmi bot bulunamadı."));
      return;
    }
    bots.forEach((bot) => grid.append(card(bot)));
  }

  function card(bot) {
    const article = el("article", "bot-card");
    article.tabIndex = 0;
    article.setAttribute("role", "button");
    const banner = el("div", "bot-card-banner");
    banner.style.background = "linear-gradient(135deg, " + (bot.banner || bot.color || "#5865f2") + ", #1e1f22)";
    const icon = el("span", "bot-card-icon", bot.icon || "🤖");
    const body = el("div", "bot-card-body");
    body.append(
      el("h3", "bot-card-name", bot.name || "Bot"),
      el("span", "bot-card-tag" + (bot.kind === "official" ? " is-official" : " is-indie"), bot.tag || (bot.kind === "official" ? "Resmi Bot" : "Bağımsız geliştirici")),
      el("p", "bot-card-desc", bot.short || bot.description || "")
    );
    article.append(banner, icon, body);
    article.addEventListener("click", () => openDetail(bot));
    article.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openDetail(bot);
      }
    });
    return article;
  }

  async function openDetail(bot) {
    let full = bot;
    try {
      const res = await api("/api/bots/" + encodeURIComponent(bot.id));
      if (res.ok) full = (await res.json()).bot || bot;
    } catch (_) { /* katalog verisi yeterli */ }
    state.selected = full;
    const modal = document.getElementById("bot-detail-modal");
    if (!modal) return;
    document.getElementById("bot-detail-banner").style.background =
      "linear-gradient(135deg, " + (full.banner || full.color || "#5865f2") + ", #111216)";
    document.getElementById("bot-detail-icon").textContent = full.icon || "🤖";
    document.getElementById("bot-detail-name").textContent = full.name || "Bot";
    document.getElementById("bot-detail-tag").textContent = full.tag || "";
    document.getElementById("bot-detail-tag").className =
      "bot-card-tag" + (full.kind === "official" ? " is-official" : " is-indie");
    document.getElementById("bot-detail-desc").textContent = full.description || full.short || "";
    const cmds = document.getElementById("bot-detail-commands");
    cmds.replaceChildren();
    (full.commands || []).forEach((cmd) => {
      const row = el("li", "bot-cmd-row");
      row.append(el("code", "", cmd.usage || cmd.name || ""), el("span", "", cmd.desc || ""));
      cmds.append(row);
    });
    const perms = document.getElementById("bot-detail-perms");
    perms.replaceChildren();
    (full.permissions || []).forEach((p) => perms.append(el("li", "", p)));
    modal.hidden = false;
    modal.classList.remove("hidden");
  }

  function closeDetail() {
    const modal = document.getElementById("bot-detail-modal");
    if (!modal) return;
    modal.hidden = true;
    modal.classList.add("hidden");
  }

  async function openInstallPicker() {
    const bot = state.selected;
    if (!bot) return;
    const box = document.getElementById("bot-install-list");
    const note = document.getElementById("bot-install-note");
    if (note) note.textContent = "";
    box.replaceChildren(el("p", "bots-empty", "Sunucular yükleniyor…"));
    const panel = document.getElementById("bot-install-panel");
    panel.hidden = false;
    try {
      const res = await api("/api/bots/manageable");
      if (!res.ok) throw new Error("yetki");
      const data = await res.json();
      const rows = data.communities || [];
      box.replaceChildren();
      if (!rows.length) {
        box.append(el("p", "bots-empty", "Yönetici olduğunuz sunucu yok. Önce bir topluluk oluşturun."));
        return;
      }
      rows.forEach((c) => {
        const btn = el("button", "bot-install-row", "");
        btn.type = "button";
        btn.append(el("span", "bot-install-icon", c.icon || "🏠"), el("span", "", c.name || c.id));
        btn.addEventListener("click", () => installTo(c.id, bot.id));
        box.append(btn);
      });
    } catch (_) {
      box.replaceChildren(el("p", "bots-empty", "Sunucu listesi alınamadı. Giriş yapmış olmalısınız."));
    }
  }

  async function installTo(communityId, botId) {
    const note = document.getElementById("bot-install-note");
    try {
      const res = await api("/api/bots/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ community_id: communityId, bot_id: botId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Kurulum başarısız");
      if (note) note.textContent = (data.bot && data.bot.name ? data.bot.name : "Bot") + " sunucuya eklendi.";
      if (window.bcdCommunities && window.bcdCommunities.refresh) window.bcdCommunities.refresh();
      refreshChannelCommands();
      setTimeout(() => {
        document.getElementById("bot-install-panel").hidden = true;
        closeDetail();
      }, 900);
    } catch (err) {
      if (note) note.textContent = String(err.message || err);
    }
  }

  function openCreate() {
    const modal = document.getElementById("bot-create-modal");
    if (!modal) return;
    document.getElementById("bot-create-form").reset();
    document.getElementById("bot-create-result").hidden = true;
    modal.hidden = false;
    modal.classList.remove("hidden");
  }

  function closeCreate() {
    const modal = document.getElementById("bot-create-modal");
    if (!modal) return;
    modal.hidden = true;
    modal.classList.add("hidden");
  }

  function openDocs() {
    const modal = document.getElementById("bot-docs-modal");
    if (!modal) return;
    modal.hidden = false;
    modal.classList.remove("hidden");
  }

  function closeDocs() {
    const modal = document.getElementById("bot-docs-modal");
    if (!modal) return;
    modal.hidden = true;
    modal.classList.add("hidden");
  }

  async function submitCreate(event) {
    event.preventDefault();
    const name = document.getElementById("bot-create-name").value.trim();
    const description = document.getElementById("bot-create-desc").value.trim();
    const avatar = document.getElementById("bot-create-avatar").value.trim() || "🤖";
    const publish = document.getElementById("bot-create-publish").checked;
    const rawCmds = document.getElementById("bot-create-commands").value.trim();
    const rawAuto = document.getElementById("bot-create-auto").value.trim();
    const commands = [];
    rawCmds.split("\n").forEach((line) => {
      const [trigger, ...rest] = line.split("=");
      if (trigger && rest.length) commands.push({ name: trigger.trim(), response: rest.join("=").trim() });
    });
    const auto_replies = [];
    rawAuto.split("\n").forEach((line) => {
      const [trigger, ...rest] = line.split("=");
      if (trigger && rest.length) auto_replies.push({ trigger: trigger.trim(), response: rest.join("=").trim() });
    });
    const res = await api("/api/bots/custom", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, description, avatar, commands, auto_replies, publish }),
    });
    const data = await res.json().catch(() => ({}));
    const out = document.getElementById("bot-create-result");
    if (!res.ok) {
      out.hidden = false;
      out.textContent = typeof data.detail === "string" ? data.detail : "Bot oluşturulamadı.";
      return;
    }
    out.hidden = false;
    out.innerHTML = "";
    out.append(
      el("strong", "", "Bot oluşturuldu: " + data.name),
      el("p", "", "Token (bir kez gösterilir):"),
      el("code", "bot-token", data.token || ""),
      el("p", "", data.published ? "Topluluk Botları vitrininde yayınlandı." : "Taslak olarak kaydedildi; istediğinizde yayınlayabilirsiniz.")
    );
    loadCatalog();
  }

  // ---- Autocomplete ----
  async function refreshChannelCommands() {
    const ch = window.officeChannel || (window.bcdCollab && window.bcdCollab.channel) || "genel";
    try {
      const res = await api("/api/bots/commands?channel=" + encodeURIComponent(ch));
      if (!res.ok) return;
      state.commands = (await res.json()).commands || [];
    } catch (_) { /* sessiz */ }
  }

  function acMenu() {
    return document.getElementById("bot-ac-menu");
  }

  function hideAc() {
    const menu = acMenu();
    if (!menu) return;
    menu.hidden = true;
    menu.replaceChildren();
    state.acIndex = -1;
  }

  function showAc(matches, input) {
    const menu = acMenu();
    if (!menu) return;
    menu.replaceChildren();
    if (!matches.length) {
      hideAc();
      return;
    }
    matches.slice(0, 8).forEach((cmd, i) => {
      const row = el("button", "bot-ac-item" + (i === state.acIndex ? " is-on" : ""), "");
      row.type = "button";
      row.append(
        el("span", "bot-ac-icon", cmd.icon || "🤖"),
        el("span", "bot-ac-name", cmd.name || ""),
        el("span", "bot-ac-desc", (cmd.bot_name || "") + (cmd.desc ? " · " + cmd.desc : ""))
      );
      row.addEventListener("click", () => {
        applyAc(cmd, input);
      });
      menu.append(row);
    });
    menu.hidden = false;
  }

  function applyAc(cmd, input) {
    if (!input) return;
    const val = input.value;
    const match = /([/!][\wçğıöşüÇĞİÖŞÜ-]*)$/u.exec(val);
    const prefix = match ? val.slice(0, match.index) : val;
    input.value = prefix + (cmd.usage || cmd.name || "") + (String(cmd.usage || cmd.name || "").includes("<") ? "" : " ");
    input.focus();
    hideAc();
  }

  function onComposerInput(event) {
    const input = event.target;
    const val = input.value;
    const match = /(?:^|\s)([/!][\wçğıöşüÇĞİÖŞÜ-]*)$/u.exec(val);
    if (!match) {
      hideAc();
      return;
    }
    const prefix = match[1].casefold ? match[1].casefold() : match[1].toLowerCase();
    if (!state.commands.length) refreshChannelCommands();
    const matches = state.commands.filter((c) => {
      const name = String(c.name || "").toLowerCase();
      return name.startsWith(prefix) || name.startsWith(prefix.replace("!", "/"));
    });
    state.acIndex = matches.length ? 0 : -1;
    showAc(matches, input);
  }

  function onComposerKey(event) {
    const menu = acMenu();
    if (!menu || menu.hidden) return;
    const items = [...menu.querySelectorAll(".bot-ac-item")];
    if (!items.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      state.acIndex = (state.acIndex + 1) % items.length;
      items.forEach((n, i) => n.classList.toggle("is-on", i === state.acIndex));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      state.acIndex = (state.acIndex - 1 + items.length) % items.length;
      items.forEach((n, i) => n.classList.toggle("is-on", i === state.acIndex));
    } else if (event.key === "Enter" || event.key === "Tab") {
      if (state.acIndex >= 0 && items[state.acIndex]) {
        event.preventDefault();
        items[state.acIndex].click();
      }
    } else if (event.key === "Escape") {
      hideAc();
    }
  }

  function bind() {
    const tab = document.getElementById("nav-bots");
    if (tab) tab.addEventListener("click", showBots);

    document.getElementById("bots-create-btn")?.addEventListener("click", openCreate);
    document.getElementById("bots-docs-btn")?.addEventListener("click", openDocs);
    document.getElementById("bot-detail-close")?.addEventListener("click", closeDetail);
    document.getElementById("bot-detail-add")?.addEventListener("click", openInstallPicker);
    document.getElementById("bot-install-cancel")?.addEventListener("click", () => {
      document.getElementById("bot-install-panel").hidden = true;
    });
    document.getElementById("bot-create-close")?.addEventListener("click", closeCreate);
    document.getElementById("bot-docs-close")?.addEventListener("click", closeDocs);
    document.getElementById("bot-create-form")?.addEventListener("submit", submitCreate);

    document.getElementById("bots-search")?.addEventListener("input", (e) => {
      state.query = e.target.value.trim();
      loadCatalog();
    });
    document.getElementById("bots-category")?.addEventListener("change", (e) => {
      state.category = e.target.value;
      loadCatalog();
    });

    const input = document.getElementById("channel-text");
    if (input) {
      input.addEventListener("input", onComposerInput);
      input.addEventListener("keydown", onComposerKey);
      input.addEventListener("blur", () => setTimeout(hideAc, 150));
    }

    window.addEventListener("bcd:channel-opened", (event) => {
      if (event.detail && event.detail.channel) window.officeChannel = event.detail.channel;
      refreshChannelCommands();
    });
    refreshChannelCommands();
  }

  window.bcdBots = {
    show: showBots,
    refreshCommands: refreshChannelCommands,
    openDetail,
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})();
