/* Bot Sistemi: mağaza, SVG kapaklar, detay, stüdyo, komut autocomplete */
(function () {
  "use strict";

  const state = {
    official: [],
    community: [],
    query: "",
    category: "",
    selected: null,
    similar: [],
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

  function paintBanner(node, bot) {
    if (!node) return;
    node.replaceChildren();
    node.style.background = "";
    const art = String(bot.banner || "");
    if (art.startsWith("data:image/svg+xml")) {
      const img = document.createElement("img");
      img.className = "bot-banner-art";
      img.alt = (bot.brand || bot.name || "Bot") + " kapağı";
      img.src = art;
      img.decoding = "async";
      node.append(img);
      return;
    }
    const raw = art || bot.color || "#5865f2";
    node.style.background = String(raw).includes("gradient")
      ? raw
      : "linear-gradient(135deg, " + raw + ", #1e1f22)";
  }

  function showBots(opts) {
    const skipView = Boolean(opts && opts.skipView);
    if (!skipView && window.showView) window.showView("bots", "dm");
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
    paintGrid("bots-official-grid", state.official, false);
    paintGrid("bots-community-grid", state.community, true);
    if (window.lucide && window.lucide.createIcons) window.lucide.createIcons();
  }

  function paintGrid(id, bots, rich) {
    const grid = document.getElementById(id);
    if (!grid) return;
    grid.replaceChildren();
    if (!bots.length) {
      grid.append(el("p", "bots-empty", id.includes("community") ? "Henüz yayınlanmış topluluk botu yok." : "Resmi bot bulunamadı."));
      return;
    }
    bots.forEach((bot) => grid.append(card(bot, rich)));
  }

  function card(bot, rich) {
    const article = el("article", "bot-card" + (rich ? " is-rich" : ""));
    article.tabIndex = 0;
    article.setAttribute("role", "button");
    const banner = el("div", "bot-card-banner");
    paintBanner(banner, bot);
    const icon = el("span", "bot-card-icon", bot.icon || "🤖");
    const body = el("div", "bot-card-body");
    const tags = el("div", "bot-card-tags");
    tags.append(
      el("span", "bot-card-tag" + (bot.kind === "official" ? " is-official" : " is-indie"), bot.tag || (bot.kind === "official" ? "Resmi Bot" : "Bağımsız geliştirici")),
      el("span", "bot-card-cat", bot.category || bot.filter || "")
    );
    body.append(
      el("h3", "bot-card-name", bot.name || "Bot"),
      tags,
      el("p", "bot-card-desc", bot.short || bot.description || "")
    );
    if (bot.servers) {
      body.append(el("p", "bot-card-servers", Number(bot.servers).toLocaleString("tr-TR") + " sunucu"));
    }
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

  async function copyText(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
      if (btn) {
        const prev = btn.textContent;
        btn.textContent = "Kopyalandı";
        btn.classList.add("is-copied");
        setTimeout(() => {
          btn.textContent = prev;
          btn.classList.remove("is-copied");
        }, 1100);
      }
    } catch (_) { /* sessiz */ }
  }

  async function openDetail(bot) {
    let full = bot;
    let similar = [];
    try {
      const res = await api("/api/bots/" + encodeURIComponent(bot.id));
      if (res.ok) {
        const data = await res.json();
        full = data.bot || bot;
        similar = data.similar || [];
      }
    } catch (_) { /* katalog verisi yeterli */ }
    state.selected = full;
    state.similar = similar;
    const modal = document.getElementById("bot-detail-modal");
    if (!modal) return;
    paintBanner(document.getElementById("bot-detail-banner"), full);
    document.getElementById("bot-detail-icon").textContent = full.icon || "🤖";
    document.getElementById("bot-detail-name").textContent = full.name || "Bot";
    document.getElementById("bot-detail-tag").textContent = full.tag || "";
    document.getElementById("bot-detail-tag").className =
      "bot-card-tag" + (full.kind === "official" ? " is-official" : " is-indie");
    const catEl = document.getElementById("bot-detail-cat");
    if (catEl) catEl.textContent = full.category || full.filter || "";
    const servers = document.getElementById("bot-detail-servers");
    if (servers) {
      servers.textContent = full.servers
        ? Number(full.servers).toLocaleString("tr-TR") + " aktif sunucu"
        : "";
    }
    document.getElementById("bot-detail-desc").textContent = full.description || full.short || "";
    const cmds = document.getElementById("bot-detail-commands");
    cmds.replaceChildren();
    (full.commands || []).forEach((cmd) => {
      const row = el("li", "bot-cmd-row");
      const top = el("div", "bot-cmd-top");
      top.append(el("code", "", cmd.usage || cmd.name || ""));
      const copyBtn = el("button", "bot-cmd-copy", "Kopyala");
      copyBtn.type = "button";
      copyBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        copyText(cmd.usage || cmd.name || "", copyBtn);
      });
      top.append(copyBtn);
      row.append(top, el("span", "bot-cmd-desc", cmd.desc || ""));
      if (cmd.example) {
        const prev = el("div", "bot-cmd-preview");
        prev.append(el("span", "bot-cmd-preview-label", "Örnek çıktı"), el("p", "", cmd.example));
        row.append(prev);
      }
      cmds.append(row);
    });
    const perms = document.getElementById("bot-detail-perms");
    perms.replaceChildren();
    (full.permissions || []).forEach((p) => {
      const li = el("li", "", "");
      li.append(el("span", "bot-perm-check", "✓"), document.createTextNode(" " + p));
      perms.append(li);
    });
    const privacy = document.getElementById("bot-detail-privacy");
    if (privacy) {
      privacy.replaceChildren();
      (full.data_access || []).forEach((item) => {
        const card = el("article", "bot-privacy-card");
        card.append(
          el("strong", "", item.title || "Veri"),
          el("p", "", item.desc || "")
        );
        privacy.append(card);
      });
    }
    const similarBox = document.getElementById("bot-detail-similar");
    if (similarBox) {
      similarBox.replaceChildren();
      (similar.length ? similar : state.community.concat(state.official).filter((b) => b.id !== full.id).slice(0, 3))
        .slice(0, 3)
        .forEach((item) => {
          const mini = el("button", "bot-similar-card", "");
          mini.type = "button";
          const ban = el("div", "bot-similar-banner");
          paintBanner(ban, item);
          mini.append(
            ban,
            el("span", "bot-similar-icon", item.icon || "🤖"),
            el("strong", "", item.name || "Bot"),
            el("span", "", item.short || "")
          );
          mini.addEventListener("click", () => openDetail(item));
          similarBox.append(mini);
        });
    }
    document.getElementById("bot-install-panel").hidden = true;
    modal.hidden = false;
    modal.classList.remove("hidden");
  }

  function closeDetail() {
    const modal = document.getElementById("bot-detail-modal");
    if (!modal) return;
    modal.hidden = true;
    modal.classList.add("hidden");
  }

  async function copyShareLink() {
    const bot = state.selected;
    if (!bot) return;
    const url = location.origin + "/?bot=" + encodeURIComponent(bot.id);
    const btn = document.getElementById("bot-detail-share");
    await copyText(url, btn);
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
      if (note) note.textContent = (data.bot && data.bot.name ? data.bot.name : "Bot") + " topluluğa eklendi.";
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
    document.getElementById("bot-create-avatar").value = "🤖";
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
    const banner = (document.getElementById("bot-create-banner") || {}).value || "";
    const system_prompt = (document.getElementById("bot-create-prompt") || {}).value || "";
    const publish = document.getElementById("bot-create-publish").checked;
    const rawCmds = document.getElementById("bot-create-commands").value.trim();
    const rawAuto = document.getElementById("bot-create-auto").value.trim();
    const permissions = [...document.querySelectorAll('input[name="bot-perm"]:checked')].map((n) => n.value);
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
      body: JSON.stringify({ name, description, avatar, banner, system_prompt, permissions, commands, auto_replies, publish }),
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
      el("p", "", "Webhook / API token (bir kez gösterilir):"),
      el("code", "bot-token", data.token || ""),
      el("p", "", data.published ? "Topluluk Botları vitrininde yayınlandı." : "Taslak kaydedildi. «Topluluğa ekle» ile sunucuna ekleyebilirsin.")
    );
    loadCatalog();
  }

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

  function bindFilters() {
    document.getElementById("bots-filters")?.addEventListener("click", (e) => {
      const btn = e.target.closest(".bots-filter");
      if (!btn) return;
      state.category = btn.getAttribute("data-filter") || "";
      document.querySelectorAll(".bots-filter").forEach((n) => n.classList.toggle("is-on", n === btn));
      loadCatalog();
    });
  }

  function bind() {
    const tab = document.getElementById("nav-bots");
    if (tab) tab.addEventListener("click", showBots);

    document.getElementById("bots-create-btn")?.addEventListener("click", openCreate);
    document.getElementById("bots-docs-btn")?.addEventListener("click", openDocs);
    document.getElementById("bot-detail-close")?.addEventListener("click", closeDetail);
    document.getElementById("bot-detail-add")?.addEventListener("click", openInstallPicker);
    document.getElementById("bot-detail-share")?.addEventListener("click", copyShareLink);
    document.getElementById("bot-install-cancel")?.addEventListener("click", () => {
      document.getElementById("bot-install-panel").hidden = true;
    });
    document.getElementById("bot-create-close")?.addEventListener("click", closeCreate);
    document.getElementById("bot-docs-close")?.addEventListener("click", closeDocs);
    document.getElementById("bot-create-form")?.addEventListener("submit", submitCreate);
    bindFilters();

    document.getElementById("bots-search")?.addEventListener("input", (e) => {
      state.query = e.target.value.trim();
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

    const params = new URLSearchParams(location.search);
    const deep = params.get("bot");
    if (deep) {
      showBots();
      openDetail({ id: deep });
    }

    refreshChannelCommands();
  }

  window.bcdBots = {
    show: showBots,
    reload: () => showBots({ skipView: true }),
    refreshCommands: refreshChannelCommands,
    openDetail,
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})();
