(function () {
  // Kullanıcı Profil Kartı: mesaj yazarı/avatarı, üye listesi, arkadaş/DM listesi ve 3D oda etiketinden açılır.
  // Veri: GET /api/account/card/{kullanıcı}. Önbellek "profile_update" / "peer" olaylarıyla tazelenir.
  const cache = new Map();
  const TTL = 60000;
  let open = null; // { username, anchor, tab }
  let card = null;
  let openedAt = 0;

  const STATUS = { online: "Çevrimiçi", idle: "Boşta", busy: "Rahatsız Etmeyin", offline: "Çevrimdışı" };
  const PROVIDER_ICON = { github: "GH", steam: "ST", epic: "EG", riot: "RI", twitch: "TW", kick: "K", spotify: "SP" };
  const key = (username) => String(username || "").trim().toLocaleLowerCase("tr");

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  async function api(path, method, body) {
    const response = await fetch(path, {
      method: method || "GET",
      credentials: "same-origin",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "İşlem yapılamadı.");
    return data;
  }

  async function load(username, fresh) {
    const id = key(username);
    const hit = cache.get(id);
    if (!fresh && hit && Date.now() - hit.at < TTL) return hit.data;
    const data = await api("/api/account/card/" + encodeURIComponent(username));
    cache.set(id, { data, at: Date.now() });
    return data;
  }

  function ensureCard() {
    if (card) return card;
    card = el("div", "acc-card profile-pop hidden");
    card.id = "profile-pop";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "false");
    card.setAttribute("aria-label", "Kullanıcı profili");
    card.dataset.cosmeticCard = "";
    card.tabIndex = -1;
    document.body.appendChild(card);
    return card;
  }

  function position(anchor) {
    const box = ensureCard();
    const width = Math.min(340, window.innerWidth / (window.bcdUiZoom ? window.bcdUiZoom() : 1) - 24);
    box.style.width = width + "px";
    if (window.innerWidth < 640 || !anchor || !anchor.getBoundingClientRect) {
      box.classList.add("is-centered");
      box.style.left = box.style.top = "";
      return;
    }
    box.classList.remove("is-centered");
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1; // CSS zoom yedeği: görüntü px -> CSS px
    const raw = anchor.getBoundingClientRect();
    const rect = { left: raw.left / z, right: raw.right / z, top: raw.top / z };
    const vw = window.innerWidth / z;
    const vh = window.innerHeight / z;
    const height = box.offsetHeight || 420;
    let left = rect.right + 12;
    if (left + width > vw - 12) left = rect.left - width - 12;
    if (left < 12) left = Math.max(12, Math.min(rect.left, vw - width - 12));
    const top = Math.max(12, Math.min(rect.top - 20, vh - height - 12));
    box.style.left = left + "px";
    box.style.top = top + "px";
  }

  function close() {
    if (!card || card.classList.contains("hidden")) return;
    card.classList.add("hidden");
    const anchor = open && open.anchor;
    open = null;
    if (anchor && anchor.focus && document.contains(anchor)) anchor.focus({ preventScroll: true });
  }

  function avatarNode(data) {
    const wrap = el("span", "acc-card-avatar");
    if (data.avatar) {
      const img = el("img");
      img.src = data.avatar;
      img.alt = "";
      wrap.append(img);
    } else {
      wrap.append(el("b", "", String(data.name || "?").trim().charAt(0).toLocaleUpperCase("tr")));
      wrap.style.background = (data.style && data.style.accent) || "#5865f2";
    }
    wrap.append(el("i", "acc-card-frame"));
    const dot = el("i", "status-dot profile-pop-status");
    dot.dataset.status = data.status === "offline" ? "invisible" : data.status;
    dot.title = STATUS[data.status] || "";
    wrap.append(dot);
    return wrap;
  }

  function relationButtons(data) {
    const row = el("div", "profile-pop-actions");
    const button = (label, cls, handler, title) => {
      const node = el("button", "settings-button " + (cls || ""), label);
      node.type = "button";
      if (title) node.title = title;
      if (handler) node.addEventListener("click", handler);
      else node.disabled = true;
      return node;
    };
    if (data.relation === "self") {
      row.append(button("Profili Düzenle", "is-primary", () => {
        close();
        const modal = document.getElementById("profile-modal");
        if (modal) modal.classList.remove("hidden");
        const tab = document.querySelector('[role="tab"][data-settings-tab="customize"]');
        if (tab) tab.click();
      }));
      return row;
    }
    const friend = data.relation === "friend";
    row.append(button("Mesaj Gönder", "is-primary", friend ? () => {
      close();
      if (window.bcdSocial) window.bcdSocial.openChat(data.username);
    } : null, friend ? "" : "Özel mesaj için önce arkadaş olun."));
    const act = (path, method, success, body) => async () => {
      try {
        await api(path, method, body);
        if (window.bcdSocial) window.bcdSocial.refresh();
        await refresh(data.username, success);
      } catch (error) {
        setNote(error.message, true);
      }
    };
    const user = encodeURIComponent(data.username);
    if (data.relation === "none") row.append(button("Arkadaş Ekle", "", act("/api/social/requests", "POST", "Arkadaşlık isteği gönderildi.", { username: data.username })));
    else if (data.relation === "incoming") row.append(button("İsteği Kabul Et", "", act("/api/social/requests/" + user + "/accept", "POST", "Artık arkadaşsınız.")));
    else if (data.relation === "outgoing") row.append(button("İsteği Geri Çek", "is-ghost", act("/api/social/requests/" + user, "DELETE", "İstek geri çekildi.")));
    else if (friend) row.append(button("Arkadaşlıktan Çıkar", "is-ghost", async () => {
      const ok = await window.bcdConfirm({
        title: "Arkadaşlıktan Çıkar",
        message: data.name + " arkadaşlıktan çıkarılsın mı?",
        confirmText: "Çıkar",
        cancelText: "İptal",
        danger: true,
      });
      if (ok) act("/api/social/friends/" + user, "DELETE", "Arkadaşlıktan çıkarıldı.")();
    }));
    if (data.relation === "blocked") row.append(button("Engeli Kaldır", "is-ghost", act("/api/social/blocks/" + user, "DELETE", "Engel kaldırıldı.")));
    else row.append(button("Engelle", "is-danger-ghost", async () => {
      const ok = await window.bcdConfirm({
        title: "Engelle",
        message: data.name + " engellensin mi? Arkadaşlığınız silinir; istek ve mesaj gönderemezsiniz.",
        confirmText: "Engelle",
        cancelText: "İptal",
        danger: true,
      });
      if (ok) act("/api/social/blocks", "POST", "Kullanıcı engellendi.", { username: data.username })();
    }));
    return row;
  }

  function setNote(text, bad) {
    const node = card && card.querySelector(".profile-pop-note");
    if (!node) return;
    node.textContent = text || "";
    node.classList.toggle("is-bad", Boolean(bad));
  }

  function render(data) {
    const box = ensureCard();
    const style = data.style || {};
    const cosmetics = data.cosmetics || {};
    box.dataset.frame = cosmetics.frame || "none";
    box.dataset.plate = cosmetics.plate || "none";
    box.dataset.effect = cosmetics.effect || "none";
    box.dataset.username = data.username;
    box.style.setProperty("--pop-accent", style.accent || "#5865f2");
    const banner = el("div", "acc-card-banner");
    banner.style.background = style.bannerImage
      ? "center / cover no-repeat url(" + JSON.stringify(style.bannerImage) + ")"
      : (style.bannerColor || style.theme || "#5865f2");
    const closeButton = el("button", "profile-pop-close", "✕");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "Profil kartını kapat");
    closeButton.addEventListener("click", close);
    const body = el("div", "acc-card-body");
    const plate = el("p", "acc-card-plate");
    const name = el("span", "profile-pop-name");
    if (window.bcdPaintStyledName && !data.limited) window.bcdPaintStyledName(name, data.name, style);
    else name.textContent = data.name;
    plate.append(name);
    const handle = el("p", "profile-pop-handle", "@" + data.username);
    const status = el("p", "profile-pop-meta", STATUS[data.status] || "Çevrimdışı");
    status.dataset.status = data.status;
    body.append(avatarNode(data), plate, handle, status);
    const activity = data.activity || (window.bcdActivities && window.bcdActivities[key(data.username)]);
    if (activity && activity.game_name) {
      const elapsed = window.bcdActivityElapsed
        ? window.bcdActivityElapsed(activity.started_at)
        : "00:00";
      const card = el("div", "profile-now-playing");
      card.dataset.startedAt = String(activity.started_at || "");
      card.append(el("p", "profile-now-playing-label", "ŞU AN OYNUYOR"));
      const row = el("div", "profile-now-playing-row");
      let art;
      if (window.bcdActivityArt) {
        art = window.bcdActivityArt(activity, "profile-now-playing-art");
      } else {
        art = el("span", "profile-now-playing-art");
        const src = activity.game_image || "";
        if (src) {
          const img = el("img", "member-activity-img");
          img.src = src;
          img.alt = "";
          art.append(img);
        }
      }
      const meta = el("div", "profile-now-playing-meta");
      meta.append(
        el("strong", "profile-now-playing-game", activity.game_name),
        el("span", "profile-now-playing-elapsed", elapsed + " süredir oynuyor")
      );
      row.append(art, meta);
      card.append(row);
      body.append(card);
    }
    if (data.limited) {
      body.append(el("p", "profile-pop-private", "🔒 Bu kullanıcı profil ayrıntılarını gizli tutuyor."));
    } else {
      const about = el("section", "profile-pop-section");
      const title = style.pronouns || data.title;
      if (title) about.append(el("h4", "", "Unvan"), el("p", "", title));
      if (style.bio) about.append(el("h4", "", "Hakkımda"), el("p", "profile-pop-bio", style.bio));
      if (data.created_at) {
        const date = new Date(data.created_at);
        if (!Number.isNaN(date.getTime())) about.append(el("h4", "", "Üyelik"), el("p", "", date.toLocaleDateString("tr-TR", { dateStyle: "medium" })));
      }
      if (about.childNodes.length) body.append(about);
      const tabs = el("div", "profile-pop-tabs");
      tabs.setAttribute("role", "tablist");
      const communities = data.mutual_communities || [];
      const connections = data.connections || [];
      const panes = {
        communities: el("ul", "profile-pop-list"),
        connections: el("ul", "profile-pop-list"),
      };
      panes.communities.append(...(communities.length ? communities.map((item) => {
        const row = el("li", "profile-pop-community");
        const icon = el("span", "profile-pop-community-icon");
        if (/^\/api\/attachments\//.test(item.icon || "")) icon.style.backgroundImage = "url(" + JSON.stringify(item.icon) + ")";
        else icon.textContent = String(item.name || "?").charAt(0).toLocaleUpperCase("tr");
        row.append(icon, el("span", "", item.name));
        row.tabIndex = 0;
        row.addEventListener("click", () => {
          close();
          if (window.bcdCommunities && window.bcdCommunities.select) window.bcdCommunities.select(item.id);
        });
        return row;
      }) : [el("li", "is-empty", data.relation === "self" ? "Kendi profilin." : "Ortak topluluk yok.")]));
      panes.connections.append(...(connections.length ? connections.map((item) => {
        const row = el("li", "profile-pop-connection");
        const icon = el("span", "acc-connection-icon", PROVIDER_ICON[item.provider] || "?");
        icon.dataset.provider = item.provider;
        const link = el("a", "", item.handle);
        link.href = item.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        const text = el("span", "profile-pop-connection-text");
        text.append(el("small", "", item.name), link);
        row.append(icon, text, el("span", "acc-pill " + (item.verified ? "is-valid" : "is-pending"), item.verified ? "doğrulandı" : "doğrulanmamış"));
        return row;
      }) : [el("li", "is-empty", "Bağlı hesap yok.")]));
      const active = (open && open.tab) || "communities";
      [["communities", "Ortak Topluluklar (" + communities.length + ")"], ["connections", "Bağlı Hesaplar (" + connections.length + ")"]].forEach(([id, label]) => {
        const tab = el("button", "profile-pop-tab" + (id === active ? " is-on" : ""), label);
        tab.type = "button";
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-selected", id === active ? "true" : "false");
        tab.addEventListener("click", () => {
          if (open) open.tab = id;
          tabs.querySelectorAll(".profile-pop-tab").forEach((node) => {
            const on = node === tab;
            node.classList.toggle("is-on", on);
            node.setAttribute("aria-selected", on ? "true" : "false");
          });
          Object.entries(panes).forEach(([paneId, pane]) => { pane.hidden = paneId !== id; });
        });
        tabs.append(tab);
        panes[id].hidden = id !== active;
      });
      body.append(tabs, panes.communities, panes.connections);
    }
    body.append(relationButtons(data), el("p", "profile-pop-note settings-note"));
    box.replaceChildren(banner, el("div", "acc-card-effect"), closeButton, body);
  }

  async function show(username, anchor) {
    if (!username) return;
    const box = ensureCard();
    if (open && key(open.username) === key(username) && !box.classList.contains("hidden")) {
      close();
      return;
    }
    open = { username, anchor, tab: "communities" };
    openedAt = performance.now();
    const cached = cache.get(key(username));
    if (cached) render(cached.data);
    else box.replaceChildren(el("div", "profile-pop-loading", "Profil yükleniyor..."));
    box.classList.remove("hidden");
    position(anchor);
    box.focus({ preventScroll: true });
    try {
      const data = await load(username, Boolean(cached));
      if (!open || key(open.username) !== key(username)) return;
      render(data);
      position(anchor);
    } catch (error) {
      if (!cached) box.replaceChildren(el("div", "profile-pop-loading", error.message));
    }
  }

  async function refresh(username, message) {
    cache.delete(key(username));
    if (!open || key(open.username) !== key(username)) return;
    try {
      render(await load(username, true));
      if (message) setNote(message);
    } catch (error) {
      setNote(error.message, true);
    }
  }

  // ---- Tıklama noktaları ----
  function targetOf(node) {
    if (!node || !node.closest) return null;
    if (node.closest("button, select, input, textarea, a, .msg-delete, .friend-action, .member-role")) {
      if (!node.closest("[data-profile-user] .avatar, .msg[data-user] > .avatar")) return null;
    }
    const message = node.closest(".msg[data-user]");
    if (message && (node.closest(".msg[data-user] > .avatar") || node.closest(".msg[data-user] > div > p:first-child > strong"))) {
      return { username: message.dataset.user, anchor: node.closest(".avatar, strong") };
    }
    const tagged = node.closest("[data-profile-user]");
    if (tagged && tagged.dataset.profileUser && !tagged.closest("#profile-pop")) return { username: tagged.dataset.profileUser, anchor: tagged };
    return null;
  }

  document.addEventListener("click", (event) => {
    const hit = targetOf(event.target);
    if (hit) {
      event.preventDefault();
      event.stopPropagation();
      show(hit.username, hit.anchor);
      return;
    }
    // 3D sahnede kart pointerup'ta açılır; hemen ardından gelen "click" onu kapatmasın.
    if (performance.now() - openedAt < 350) return;
    if (card && !card.classList.contains("hidden") && !card.contains(event.target)) close();
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && card && !card.classList.contains("hidden")) {
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === "Enter" && event.target && event.target.matches && event.target.matches("[data-profile-user].avatar, .msg[data-user] > .avatar")) {
      const hit = targetOf(event.target);
      if (hit) show(hit.username, hit.anchor);
    }
  }, true);
  window.addEventListener("resize", () => { if (open) position(open.anchor); });
  // 3D odadaki avatar etiketi (office.js) bu olayla kart açar.
  window.addEventListener("bcd:profile", (event) => {
    const detail = event.detail || {};
    show(detail.username, detail.anchor);
  });

  // ---- Gerçek zamanlı: profil değişince önbellek tazelenir ----
  window.addEventListener("bcd:profile-update", (event) => {
    const detail = event.detail || {};
    const username = detail.username;
    if (!username) return;
    if (detail.peer) {
      // Sık gelen "peer" olayında yalnız açık kartın durum ve ad stili yerinde güncellenir (istek atılmaz).
      const hit = cache.get(key(username));
      if (!hit) return;
      const peer = detail.peer;
      const status = peer.status === "invisible" ? "offline" : (peer.status || "online");
      const changed = hit.data.status !== status || hit.data.name !== peer.name
        || JSON.stringify(hit.data.activity || null) !== JSON.stringify(peer.activity || null)
        || JSON.stringify(hit.data.style || {}) !== JSON.stringify(Object.assign({}, hit.data.style, peer.style || {}));
      if (!changed) return;
      hit.data = Object.assign(
        {},
        hit.data,
        { status, name: peer.name || hit.data.name, activity: peer.activity || null },
        peer.style && !hit.data.limited ? { style: Object.assign({}, hit.data.style, peer.style) } : {}
      );
      if (open && key(open.username) === key(username)) render(hit.data);
      return;
    }
    refresh(username);
  });

  // Ekran koordinatından açma (3D avatar tıklaması): nokta büyüklüğünde sanal bir çapa.
  function showAt(username, x, y) {
    const point = { left: x, right: x, top: y, bottom: y, width: 0, height: 0 };
    return show(username, { getBoundingClientRect: () => point });
  }

  window.bcdProfileCard = { show, showAt, close, invalidate: (username) => cache.delete(key(username)) };
})();
