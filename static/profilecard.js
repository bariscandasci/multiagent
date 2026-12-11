(function () {
  // Kullanıcı Profil Kartı (Discord tarzı popover).
  // - Sohbet akışında ad/avatar üzerine gelince ~250 ms sonra açılır; fare hem tetikleyiciden hem karttan
  //   çıkınca kısa gecikmeyle kapanır. Tıklayınca (veya karttaki kutuya yazmaya başlayınca) sabitlenir.
  // - Üye listesi, arkadaş/DM listesi ve 3D oda tıklamaları kartı doğrudan sabit açar.
  // - "Profili Görüntüle" kartı ortada geniş hâle getirir (sekmeler + arkadaşlık/engelleme).
  // Veri: GET /api/account/card/{kullanıcı}; önbellek "profile_update" / "peer" olaylarıyla tazelenir.
  const cache = new Map();
  const TTL = 60000;
  const HOVER_OPEN = 250;
  const HOVER_CLOSE = 280;
  const CHAT_TRIGGER = ".msg[data-user] > .avatar, .msg[data-user] .msg-head > strong";
  let open = null; // { username, anchor, tab, pinned, full }
  let card = null;
  let veil = null;
  let openedAt = 0;
  let hoverTimer = 0;
  let closeTimer = 0;

  const STATUS = { online: "Çevrimiçi", idle: "Boşta", busy: "Rahatsız Etmeyin", offline: "Çevrimdışı", playing: "Oyunda" };
  const PROVIDER_FALLBACK = { github: "GH", steam: "ST", epic: "EG", riot: "RI", twitch: "TW", kick: "K", spotify: "SP" };
  function providerBadge(provider) {
    const node = el("span", "acc-connection-icon");
    node.dataset.provider = provider;
    const svg = window.bcdProviderLogo && window.bcdProviderLogo(provider);
    if (svg) node.innerHTML = svg;
    else node.textContent = PROVIDER_FALLBACK[provider] || "?";
    return node;
  }
  // Uygulama içi oyunların logoları (statik SVG; kullanıcı verisi içermez).
  const GAME_LOGO = {
    okey: '<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="9" y="6" width="30" height="36" rx="5" fill="#f5efe0"/><rect x="9" y="36" width="30" height="6" rx="3" fill="#d9cfb8"/><text x="24" y="29" text-anchor="middle" font-size="18" font-weight="800" fill="#da373c" font-family="system-ui">7</text><circle cx="24" cy="12" r="2" fill="#da373c"/></svg>',
    okey101: '<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="5" y="9" width="22" height="30" rx="4" fill="#e8e1cf" transform="rotate(-8 16 24)"/><rect x="19" y="7" width="24" height="32" rx="4" fill="#f5efe0"/><text x="31" y="29" text-anchor="middle" font-size="13" font-weight="800" fill="#2563eb" font-family="system-ui">101</text></svg>',
    pisti: '<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="6" y="10" width="22" height="30" rx="3" fill="#fff" transform="rotate(-12 17 25)"/><rect x="18" y="7" width="24" height="32" rx="3" fill="#fff" stroke="#d1d5db"/><text x="30" y="29" text-anchor="middle" font-size="16" fill="#111" font-family="system-ui">♠</text><text x="22" y="15" font-size="7" font-weight="700" fill="#111" font-family="system-ui">J</text></svg>',
    tavla: '<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="4" y="8" width="40" height="32" rx="4" fill="#7c4a24"/><path d="M8 12 L12 26 L16 12 Z M18 12 L22 26 L26 12 Z M30 36 L34 22 L38 36 Z" fill="#f2d7a4"/><rect x="27" y="11" width="12" height="12" rx="3" fill="#fff"/><circle cx="30.5" cy="14.5" r="1.4" fill="#111"/><circle cx="35.5" cy="19.5" r="1.4" fill="#111"/></svg>',
  };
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

  function ensureVeil() {
    if (veil && veil.isConnected) return veil;
    veil = el("div", "profile-pop-backdrop hidden");
    veil.id = "profile-pop-backdrop";
    veil.setAttribute("aria-hidden", "true");
    veil.addEventListener("click", () => close());
    document.body.appendChild(veil);
    return veil;
  }

  function setVeil(on) {
    const node = ensureVeil();
    node.classList.toggle("hidden", !on);
    node.hidden = !on;
    if (on) node.removeAttribute("hidden");
    else node.setAttribute("hidden", "");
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
    card.addEventListener("mouseenter", () => clearTimeout(closeTimer));
    card.addEventListener("mouseleave", (event) => {
      if (open && !open.pinned && !isTrigger(event.relatedTarget)) scheduleClose();
    });
    // Kartta bir şeye odaklanmak (ör. mesaj kutusu) kartı sabitler.
    card.addEventListener("focusin", (event) => { if (open && event.target !== card) pin(); });
    document.body.appendChild(card);
    return card;
  }

  // Viewport sınırları içinde: tetikleyicinin sağında, sığmazsa solunda; dikeyde ekranın içinde kalır.
  function position(anchor) {
    const box = ensureCard();
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1;
    const vw = window.innerWidth / z;
    const vh = window.innerHeight / z;
    if (open && open.full) {
      box.classList.add("is-centered", "is-full");
      box.style.left = "";
      box.style.top = "";
      box.style.right = "";
      box.style.bottom = "";
      box.style.transform = "";
      box.style.width = Math.min(600, vw - 32) + "px";
      box.style.maxHeight = Math.min(vh - 32, 760) + "px";
      setVeil(true);
      return;
    }
    setVeil(false);
    const width = Math.min(340, vw - 24);
    box.style.width = width + "px";
    box.style.maxHeight = (vh - 24) + "px";
    if (window.innerWidth < 640 || !anchor || !anchor.getBoundingClientRect) {
      box.classList.add("is-centered");
      box.style.left = box.style.top = "";
      return;
    }
    box.classList.remove("is-centered");
    const raw = anchor.getBoundingClientRect();
    // Geçersiz / sıfır koordinat (menü kapandıktan sonra) → ortala.
    if (!raw || (raw.left === 0 && raw.top === 0 && raw.width === 0 && raw.height === 0 && raw.right === 0 && raw.bottom === 0)) {
      box.classList.add("is-centered");
      box.style.left = box.style.top = "";
      return;
    }
    const rect = { left: raw.left / z, right: raw.right / z, top: raw.top / z };
    const height = Math.min(box.offsetHeight || 420, vh - 24);
    let left = rect.right + 12;
    if (left + width > vw - 12) left = rect.left - width - 12;
    if (left < 12) left = Math.max(12, Math.min(rect.left, vw - width - 12));
    const top = Math.max(12, Math.min(rect.top - 16, vh - height - 12));
    box.style.left = left + "px";
    box.style.top = top + "px";
  }

  function close() {
    clearTimeout(closeTimer);
    clearTimeout(hoverTimer);
    setVeil(false);
    if (!card || card.classList.contains("hidden")) {
      open = null;
      return;
    }
    card.classList.add("is-leaving");
    const box = card;
    window.setTimeout(() => {
      if (!open) {
        box.classList.add("hidden");
        box.classList.remove("is-leaving", "is-full", "is-pinned", "is-centered");
        box.style.transform = "";
      }
    }, 120);
    const anchor = open && open.pinned && open.anchor;
    open = null;
    if (anchor && anchor.focus && document.contains(anchor)) anchor.focus({ preventScroll: true });
  }

  function scheduleClose() {
    clearTimeout(closeTimer);
    closeTimer = window.setTimeout(() => { if (open && !open.pinned) close(); }, HOVER_CLOSE);
  }

  function pin() {
    if (!open || open.pinned) return;
    open.pinned = true;
    clearTimeout(closeTimer);
    if (card) card.classList.add("is-pinned");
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
    const state = currentActivity(data) ? "playing" : data.status;
    const dot = el("i", "status-dot profile-pop-status");
    dot.dataset.status = state === "offline" ? "invisible" : state;
    dot.title = STATUS[state] || "";
    wrap.append(dot);
    return wrap;
  }

  // Etkinlik: masaüstü Rich Presence (game_name + Steam/katalog görseli) ya da uygulama içi 3D oyun masası.
  function currentActivity(data) {
    const live = window.bcdActivities && window.bcdActivities[key(data.username)];
    if (live && live.game_name) return live;
    return data.activity && data.activity.game_name ? data.activity : null;
  }

  function activityNode(activity) {
    const box = el("section", "profile-pop-activity");
    box.append(el("h4", "", "Şu an oynuyor"));
    const row = el("div", "profile-pop-activity-row");
    let logo;
    if (activity.source === "table") {
      logo = el("span", "profile-pop-game-logo");
      logo.innerHTML = GAME_LOGO[activity.game] || GAME_LOGO.okey;
    } else if (window.bcdActivityArt) {
      logo = window.bcdActivityArt(activity, "profile-pop-game-logo is-art");
    } else {
      logo = el("span", "profile-pop-game-logo");
      logo.innerHTML = GAME_LOGO.okey;
    }
    const text = el("div", "profile-pop-activity-text");
    text.append(el("strong", "", activity.game_name));
    if (activity.state) text.append(el("span", "", activity.state));
    if (activity.seats) text.append(el("span", "", activity.players + "/" + activity.seats + " oyuncu · BCD 3D Oyun Odası"));
    if (activity.started_at && window.bcdActivityElapsed) {
      const elapsed = el("span", "profile-pop-elapsed", window.bcdActivityElapsed(activity.started_at) + " süredir oynuyor");
      elapsed.dataset.startedAt = String(activity.started_at);
      text.append(elapsed);
    }
    row.append(logo, text);
    box.append(row);
    return box;
  }
  // Açık kartta geçen süre her saniye ilerler.
  window.setInterval(() => {
    if (!card || card.classList.contains("hidden") || !window.bcdActivityElapsed) return;
    card.querySelectorAll(".profile-pop-elapsed[data-started-at]").forEach((node) => {
      node.textContent = window.bcdActivityElapsed(node.dataset.startedAt) + " süredir oynuyor";
    });
  }, 1000);

  function ask(title, message, confirmText) {
    if (window.bcdConfirm) return window.bcdConfirm({ title, message, confirmText, cancelText: "İptal", danger: true });
    return Promise.resolve(window.confirm(message));
  }

  function act(data, path, method, success, body) {
    return async () => {
      try {
        await api(path, method, body);
        if (window.bcdSocial) window.bcdSocial.refresh();
        await refresh(data.username, success);
      } catch (error) {
        setNote(error.message, true);
      }
    };
  }

  function button(label, cls, handler, title) {
    const node = el("button", "settings-button " + (cls || ""), label);
    node.type = "button";
    if (title) node.title = title;
    if (handler) node.addEventListener("click", handler);
    else node.disabled = true;
    return node;
  }

  function relationButtons(data) {
    const row = el("div", "profile-pop-actions");
    if (data.relation === "self") {
      row.append(button("Profili Düzenle", "is-primary", editOwnProfile));
      return row;
    }
    const friend = data.relation === "friend";
    row.append(button("Mesaj Gönder", "is-primary", friend ? () => {
      close();
      if (window.bcdSocial) window.bcdSocial.openChat(data.username);
    } : null, friend ? "" : "Özel mesaj için önce arkadaş olun."));
    const user = encodeURIComponent(data.username);
    if (data.relation === "none") row.append(button("Arkadaş Ekle", "", act(data, "/api/social/requests", "POST", "Arkadaşlık isteği gönderildi.", { username: data.username })));
    else if (data.relation === "incoming") row.append(button("İsteği Kabul Et", "", act(data, "/api/social/requests/" + user + "/accept", "POST", "Artık arkadaşsınız.")));
    else if (data.relation === "outgoing") row.append(button("İsteği Geri Çek", "is-ghost", act(data, "/api/social/requests/" + user, "DELETE", "İstek geri çekildi.")));
    else if (friend) row.append(button("Arkadaşlıktan Çıkar", "is-ghost", async () => {
      if (await ask("Arkadaşlıktan Çıkar", data.name + " arkadaşlıktan çıkarılsın mı?", "Çıkar")) act(data, "/api/social/friends/" + user, "DELETE", "Arkadaşlıktan çıkarıldı.")();
    }));
    if (data.relation === "blocked") row.append(button("Engeli Kaldır", "is-ghost", act(data, "/api/social/blocks/" + user, "DELETE", "Engel kaldırıldı.")));
    else row.append(button("Engelle", "is-danger-ghost", async () => {
      if (await ask("Engelle", data.name + " engellensin mi? Arkadaşlığınız silinir; istek ve mesaj gönderemezsiniz.", "Engelle")) {
        act(data, "/api/social/blocks", "POST", "Kullanıcı engellendi.", { username: data.username })();
      }
    }));
    return row;
  }

  // Sesli ara (arkadaşsa) ve sesli kanaldaki kişi için kullanıcı ses ayarı.
  function callRow(data) {
    const row = el("div", "profile-pop-foot-row");
    if (data.relation === "friend" && window.bcdSocial && window.bcdSocial.call) {
      row.append(button("Sesli Ara", "is-primary", () => {
        close();
        window.bcdSocial.call(data.username, false);
      }));
    }
    const peer = open && open.peer;
    if (peer && window.bcdUserVolume) {
      row.append(button("Ses Ayarları", "is-ghost", (event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        close();
        window.bcdUserVolume.open(peer, rect.left, rect.top, false);
      }));
    }
    return row;
  }

  // Tam profil: tek aksiyon şeridi — birincil iletişim + sakin ikincil işlemler.
  function fullActions(data) {
    const wrap = el("div", "profile-pop-toolbar");
    if (data.relation === "self") {
      wrap.append(button("Profili Düzenle", "is-primary profile-pop-btn-main", editOwnProfile));
      return wrap;
    }
    const friend = data.relation === "friend";
    const primary = el("div", "profile-pop-toolbar-primary");
    primary.append(button("Mesaj", "is-primary profile-pop-btn-main", friend ? () => {
      close();
      if (window.bcdSocial) window.bcdSocial.openChat(data.username);
    } : null, friend ? "Mesaj gönder" : "Özel mesaj için önce arkadaş olun."));
    if (friend && window.bcdSocial && window.bcdSocial.call) {
      primary.append(button("Ara", "profile-pop-btn-call", () => {
        close();
        window.bcdSocial.call(data.username, false);
      }, "Sesli ara"));
    }
    const peer = open && open.peer;
    if (peer && window.bcdUserVolume) {
      primary.append(button("Ses", "is-ghost profile-pop-btn-soft", (event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        close();
        window.bcdUserVolume.open(peer, rect.left, rect.top, false);
      }, "Kullanıcı ses ayarları"));
    }
    wrap.append(primary);

    const secondary = el("div", "profile-pop-toolbar-secondary");
    const user = encodeURIComponent(data.username);
    if (data.relation === "none") {
      secondary.append(button("Arkadaş Ekle", "profile-pop-btn-soft", act(data, "/api/social/requests", "POST", "Arkadaşlık isteği gönderildi.", { username: data.username })));
    } else if (data.relation === "incoming") {
      secondary.append(button("İsteği Kabul Et", "profile-pop-btn-soft", act(data, "/api/social/requests/" + user + "/accept", "POST", "Artık arkadaşsınız.")));
    } else if (data.relation === "outgoing") {
      secondary.append(button("İsteği Geri Çek", "is-ghost profile-pop-btn-link", act(data, "/api/social/requests/" + user, "DELETE", "İstek geri çekildi.")));
    } else if (friend) {
      secondary.append(button("Arkadaşlıktan çıkar", "is-ghost profile-pop-btn-link", async () => {
        if (await ask("Arkadaşlıktan Çıkar", data.name + " arkadaşlıktan çıkarılsın mı?", "Çıkar")) act(data, "/api/social/friends/" + user, "DELETE", "Arkadaşlıktan çıkarıldı.")();
      }));
    }
    if (data.relation === "blocked") {
      secondary.append(button("Engeli kaldır", "is-ghost profile-pop-btn-link", act(data, "/api/social/blocks/" + user, "DELETE", "Engel kaldırıldı.")));
    } else {
      secondary.append(button("Engelle", "is-ghost profile-pop-btn-danger", async () => {
        if (await ask("Engelle", data.name + " engellensin mi? Arkadaşlığınız silinir; istek ve mesaj gönderemezsiniz.", "Engelle")) {
          act(data, "/api/social/blocks", "POST", "Kullanıcı engellendi.", { username: data.username })();
        }
      }));
    }
    if (secondary.childNodes.length) wrap.append(secondary);
    return wrap;
  }

  function editOwnProfile() {
    close();
    const modal = document.getElementById("profile-modal");
    if (modal) modal.classList.remove("hidden");
    const tab = document.querySelector('[role="tab"][data-settings-tab="customize"]');
    if (tab) tab.click();
  }

  // Kartın altı: "Mesaj @kullanıcı gönder" hızlı giriş kutusu + Profili Görüntüle.
  function quickFooter(data) {
    const foot = el("div", "profile-pop-foot");
    if (data.relation === "self") {
      foot.append(button("Profili Düzenle", "is-ghost", editOwnProfile), button("Profili Görüntüle", "", () => expand()));
      return foot;
    }
    const form = el("form", "profile-pop-dm");
    const input = el("input", "profile-pop-dm-input");
    input.maxLength = 2000;
    input.autocomplete = "off";
    input.setAttribute("aria-label", "Mesaj @" + data.username + " gönder");
    const friend = data.relation === "friend";
    input.placeholder = friend ? "Mesaj @" + data.username + " gönder" : (data.relation === "blocked" || data.relation === "blocked_by" ? "Bu kişiye mesaj gönderilemez" : "Mesaj için önce arkadaş ekle");
    input.disabled = !friend;
    form.append(input);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text || !window.bcdSocial || !window.bcdSocial.sendTo) return;
      input.value = "";
      close();
      try {
        await window.bcdSocial.sendTo(data.username, text);
      } catch (error) {
        if (window.bcdToast) window.bcdToast(error.message || "Mesaj gönderilemedi.", "error");
      }
    });
    foot.append(form);
    const row = el("div", "profile-pop-foot-row");
    if (data.relation === "none") row.append(button("Arkadaş Ekle", "is-ghost", act(data, "/api/social/requests", "POST", "Arkadaşlık isteği gönderildi.", { username: data.username })));
    else if (data.relation === "incoming") row.append(button("İsteği Kabul Et", "is-ghost", act(data, "/api/social/requests/" + encodeURIComponent(data.username) + "/accept", "POST", "Artık arkadaşsınız.")));
    row.append(button("Profili Görüntüle", "", () => expand()));
    foot.append(row);
    foot.append(callRow(data));
    return foot;
  }

  function mutualBadges(list) {
    const row = el("div", "profile-pop-mutual");
    const shown = list.slice(0, 5);
    shown.forEach((item) => {
      const icon = el("button", "profile-pop-mutual-icon");
      icon.type = "button";
      icon.title = item.name;
      icon.setAttribute("aria-label", "Ortak topluluk: " + item.name);
      if (/^\/api\/attachments\//.test(item.icon || "")) icon.style.backgroundImage = "url(" + JSON.stringify(item.icon) + ")";
      else icon.textContent = String(item.name || "?").charAt(0).toLocaleUpperCase("tr");
      icon.addEventListener("click", () => {
        close();
        if (window.bcdCommunities && window.bcdCommunities.select) window.bcdCommunities.select(item.id);
      });
      row.append(icon);
    });
    if (list.length > shown.length) row.append(el("span", "profile-pop-mutual-more", "+" + (list.length - shown.length)));
    row.append(el("span", "profile-pop-mutual-label", list.length + " ortak topluluk"));
    return row;
  }

  function setNote(text, bad) {
    const node = card && card.querySelector(".profile-pop-note");
    if (!node) return;
    node.textContent = text || "";
    node.classList.toggle("is-bad", Boolean(bad));
  }

  function tabsNode(data) {
    const wrap = el("div", "profile-pop-tabs-wrap");
    const tabs = el("div", "profile-pop-tabs");
    tabs.setAttribute("role", "tablist");
    const communities = data.mutual_communities || [];
    const connections = data.connections || [];
    const panes = { communities: el("ul", "profile-pop-list"), connections: el("ul", "profile-pop-list") };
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
      const icon = providerBadge(item.provider);
      const link = el("a", "", item.handle);
      link.href = item.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const text = el("span", "profile-pop-connection-text");
      text.append(el("small", "", item.name), link);
      row.append(icon, text, el("span", "acc-pill " + (item.verified ? "is-valid" : "is-pending"), item.verified ? "Doğrulandı" : "Beklemede"));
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
    wrap.append(tabs, panes.communities, panes.connections);
    return wrap;
  }

  function render(data) {
    const box = ensureCard();
    const full = Boolean(open && open.full);
    const style = data.style || {};
    const cosmetics = data.cosmetics || {};
    box.classList.toggle("is-full", full);
    box.classList.toggle("is-pinned", Boolean(open && open.pinned));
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
    const identity = el("div", "profile-pop-identity");
    identity.append(avatarNode(data));
    const who = el("div", "profile-pop-who");
    const plate = el("p", "acc-card-plate");
    const name = el("span", "profile-pop-name");
    // Tam kartta okunabilir isim; kısa popover'da stil/efekt korunur.
    if (!full && window.bcdPaintStyledName && !data.limited) window.bcdPaintStyledName(name, data.name, style);
    else name.textContent = data.name;
    plate.append(name);
    who.append(plate);
    who.append(el("p", "profile-pop-handle", "@" + data.username));
    const activity = currentActivity(data);
    const state = activity ? "playing" : data.status;
    const metaRow = el("div", "profile-pop-meta-row");
    if (!data.limited && (style.pronouns || data.title)) {
      metaRow.append(el("span", "profile-pop-title", style.pronouns || data.title));
    }
    const status = el("span", "profile-pop-meta", STATUS[state] || "Çevrimdışı");
    status.dataset.status = state;
    metaRow.append(status);
    who.append(metaRow);
    identity.append(who);
    body.append(identity);
    if (data.limited) {
      body.append(el("p", "profile-pop-private", "Bu kullanıcı profil ayrıntılarını gizli tutuyor."));
    } else {
      const about = el("section", "profile-pop-section");
      if (activity) about.append(activityNode(activity));
      if (style.bio) about.append(el("h4", "", "Hakkımda"), el("p", "profile-pop-bio", style.bio));
      if (data.created_at) {
        const date = new Date(data.created_at);
        if (!Number.isNaN(date.getTime())) about.append(el("h4", "", "Üyelik tarihi"), el("p", "", date.toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" })));
      }
      if ((data.mutual_communities || []).length && data.relation !== "self" && !full) {
        about.append(mutualBadges(data.mutual_communities));
      }
      if (!full && (data.connections || []).length) {
        const links = el("div", "profile-pop-links");
        data.connections.forEach((item) => {
          const link = el("a", "acc-connection-icon");
          link.dataset.provider = item.provider;
          const svg = window.bcdProviderLogo && window.bcdProviderLogo(item.provider);
          if (svg) link.innerHTML = svg;
          else link.textContent = PROVIDER_FALLBACK[item.provider] || "?";
          link.href = item.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.title = item.name + ": " + item.handle + (item.verified ? "" : " (beklemede)");
          links.append(link);
        });
        about.append(links);
      }
      if (about.childNodes.length) body.append(about);
      if (full) body.append(tabsNode(data));
    }
    if (full) body.append(fullActions(data));
    else body.append(quickFooter(data));
    body.append(el("p", "profile-pop-note settings-note"));
    box.replaceChildren(banner, el("div", "acc-card-effect"), closeButton, body);
  }

  function expand() {
    if (!open) return;
    open.full = true;
    open.pinned = true;
    const hit = cache.get(key(open.username));
    if (hit) render(hit.data);
    // "Profili Görüntüle" her zaman ekran ortasında + karartma; menü koordinatına güvenme.
    position(null);
  }

  function showCentered(username, options) {
    return show(username, null, Object.assign({ pinned: true, full: true, reopen: true }, options || {}));
  }

  // options.pinned: tıklama ile açıldı (fare ayrılınca kapanmaz).
  async function show(username, anchor, options) {
    if (!username) return;
    const pinned = !options || options.pinned !== false;
    const full = Boolean(options && options.full);
    const box = ensureCard();
    clearTimeout(closeTimer);
    if (open && key(open.username) === key(username) && !box.classList.contains("hidden")) {
      if (full && !open.full) {
        expand();
        return;
      }
      if (pinned && !open.pinned) {
        pin();
        return;
      }
      if (pinned && !(options && options.reopen)) close();
      if (!(options && options.reopen)) return;
    }
    open = { username, anchor, tab: "communities", pinned, full, peer: (options && options.peer) || "" };
    openedAt = performance.now();
    box.classList.remove("is-leaving");
    box.classList.toggle("is-full", full);
    box.classList.toggle("is-pinned", pinned);
    const cached = cache.get(key(username));
    if (cached) render(cached.data);
    else box.replaceChildren(el("div", "profile-pop-loading", "Profil yükleniyor..."));
    box.classList.remove("hidden");
    position(full ? null : anchor);
    if (pinned) box.focus({ preventScroll: true });
    try {
      const data = await load(username, Boolean(cached));
      if (!open || key(open.username) !== key(username)) return;
      render(data);
      position(open.full ? null : anchor);
    } catch (error) {
      if (!cached && open && key(open.username) === key(username)) box.replaceChildren(el("div", "profile-pop-loading", error.message));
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

  // ---- Tetikleyiciler ----
  function isTrigger(node) {
    return Boolean(node && node.closest && node.closest(CHAT_TRIGGER));
  }

  function targetOf(node) {
    if (!node || !node.closest) return null;
    if (node.closest("#profile-pop")) return null;
    if (node.closest("button, select, input, textarea, a, .msg-actions, .friend-action, .member-role")) {
      if (!node.closest("[data-profile-user] .avatar")) return null;
    }
    const message = node.closest(".msg[data-user]");
    if (message && message.dataset.user && isTrigger(node)) {
      return { username: message.dataset.user, anchor: node.closest(".avatar, strong") };
    }
    const tagged = node.closest("[data-profile-user]");
    if (tagged && tagged.dataset.profileUser) return { username: tagged.dataset.profileUser, anchor: tagged };
    return null;
  }

  // Hover (yalnız sohbet akışında: ad ve avatar).
  document.addEventListener("mouseover", (event) => {
    if (!isTrigger(event.target)) return;
    const hit = targetOf(event.target);
    if (!hit) return;
    clearTimeout(closeTimer);
    if (open && key(open.username) === key(hit.username)) return;
    if (open && open.pinned) return;
    clearTimeout(hoverTimer);
    hoverTimer = window.setTimeout(() => show(hit.username, hit.anchor, { pinned: false }), HOVER_OPEN);
  });
  document.addEventListener("mouseout", (event) => {
    if (!isTrigger(event.target)) return;
    if (isTrigger(event.relatedTarget) && event.relatedTarget.closest(".msg") === event.target.closest(".msg")) return;
    clearTimeout(hoverTimer);
    if (open && !open.pinned && !(card && card.contains(event.relatedTarget))) scheduleClose();
  });

  document.addEventListener("click", (event) => {
    const hit = targetOf(event.target);
    if (hit) {
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(hoverTimer);
      show(hit.username, hit.anchor, { pinned: true });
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
      if (hit) show(hit.username, hit.anchor, { pinned: true });
    }
  }, true);
  window.addEventListener("resize", () => { if (open) position(open.anchor); });
  window.addEventListener("scroll", () => { if (open && !open.pinned) close(); }, true);
  window.addEventListener("bcd:profile", (event) => {
    const detail = event.detail || {};
    show(detail.username, detail.anchor, { pinned: true });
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
      // Rich Presence (peer.activity) gelirse göster; yoksa sunucunun verdiği (ör. 3D masa) etkinlik kalır.
      const activity = peer.activity && peer.activity.game_name ? peer.activity
        : (hit.data.activity && hit.data.activity.source === "table" ? hit.data.activity : null);
      const changed = hit.data.status !== status || hit.data.name !== peer.name
        || JSON.stringify(hit.data.activity || null) !== JSON.stringify(activity)
        || JSON.stringify(hit.data.style || {}) !== JSON.stringify(Object.assign({}, hit.data.style, peer.style || {}));
      if (!changed) return;
      hit.data = Object.assign({}, hit.data, { status, name: peer.name || hit.data.name, activity }, peer.style && !hit.data.limited ? { style: Object.assign({}, hit.data.style, peer.style) } : {});
      if (open && key(open.username) === key(username) && !(card && card.contains(document.activeElement))) render(hit.data);
      return;
    }
    refresh(username);
  });
  // Oyun masası değişince "Oyunda" bilgisi bir sonraki açılışta taze gelsin.
  window.addEventListener("bcd:game", () => cache.forEach((entry) => { entry.at = 0; }));

  // Ekran koordinatından açma (3D avatar tıklaması): nokta büyüklüğünde sanal bir çapa.
  function showAt(username, x, y, options) {
    const point = { left: x, right: x, top: y, bottom: y, width: 0, height: 0 };
    return show(username, { getBoundingClientRect: () => point }, Object.assign({ pinned: true }, options || {}));
  }

  // Sağ tık: kanal üye listesi ve sesli kanal katılımcıları için profil kartı (mesaj satırında sağ tık
  // mesaj menüsünü açar; mesajdaki profil yalnız ad/avatara sol tıkla açılır). Sesli kanaldaki kişide kartta "Ses Ayarları" da bulunur (eski sağ tık ses menüsü).
  document.addEventListener("contextmenu", (event) => {
    const node = event.target;
    if (!node || !node.closest || node.closest("#profile-pop, input, textarea, .msg, .dm-msg")) return;
    const tagged = node.closest("[data-profile-user], [data-username]");
    if (!tagged) return;
    const username = tagged.dataset.profileUser || tagged.dataset.username || tagged.dataset.user;
    if (!username) return;
    const peerNode = node.closest("[data-peer]");
    event.preventDefault();
    event.stopImmediatePropagation();
    showAt(username, event.clientX, event.clientY, { peer: peerNode ? peerNode.dataset.peer : "", reopen: true });
  }, true);

  window.bcdProfileCard = { show, showAt, showCentered, close, expand, invalidate: (username) => cache.delete(key(username)) };
})();
