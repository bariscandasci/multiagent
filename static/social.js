(function () {
  // Doğrudan mesajlar ve arkadaşlar: topluluklardan bağımsızdır (api/social.py).
  const state = { friends: [], incoming: [], outgoing: [], active: "", unread: new Map(), loaded: false };
  // Konuşma önbelleği: arkadaş → mesajlar. Açılınca önbellek anında çizilir, güncel hâl arka planda gelir.
  const chats = new Map();
  const done = new Set();
  const PAGE = 50;
  let account = "";
  const me = () => (account || String((window.officeIdentity && (window.officeIdentity.username || window.officeIdentity.userId)) || "")).toLocaleLowerCase("tr");

  async function api(path, options) {
    const init = Object.assign({ credentials: "same-origin" }, options || {});
    if (init.body && typeof init.body !== "string") {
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

  function note(text) {
    const box = document.getElementById("friend-note");
    if (box) box.textContent = text || "";
  }

  function avatar(name) {
    const colors = ["#5865f2", "#57f287", "#fee75c", "#eb459e", "#ed4245", "#3ba55d", "#faa61a"];
    let total = 0;
    for (const char of String(name || "?")) total += char.charCodeAt(0);
    const node = el("span", "avatar sm", String(name || "?").trim().charAt(0).toLocaleUpperCase("tr"));
    node.style.background = colors[total % colors.length];
    return node;
  }

  function personRow(person, actions) {
    const item = el("li", "friend-row");
    const face = avatar(person.name);
    const dot = el("span", "friend-dot" + (person.online ? " is-online" : ""));
    face.appendChild(dot);
    const label = el("span", "friend-name", person.name);
    label.title = "@" + person.username;
    // Avatar ve ada tıklamak profil kartını açar (satırın kendisi sohbeti açar).
    face.dataset.profileUser = person.username;
    label.dataset.profileUser = person.username;
    item.append(face, label);
    (actions || []).forEach((button) => item.appendChild(button));
    return item;
  }

  function actionButton(text, title, handler, danger) {
    const button = el("button", "friend-action" + (danger ? " is-danger" : ""), text);
    button.type = "button";
    button.title = title;
    button.setAttribute("aria-label", title);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      handler();
    });
    return button;
  }

  function paintBadge() {
    const badge = document.getElementById("dm-badge");
    let total = state.incoming.length;
    state.unread.forEach((count) => { total += count; });
    if (!badge) return;
    badge.hidden = total === 0;
    badge.textContent = total > 9 ? "9+" : String(total);
  }

  function paintLists() {
    const incoming = document.getElementById("friend-incoming");
    const outgoing = document.getElementById("friend-outgoing");
    const friends = document.getElementById("friend-list");
    if (incoming) {
      incoming.replaceChildren(...state.incoming.map((person) => personRow(person, [
        actionButton("✓", "Kabul et", () => act("/api/social/requests/" + encodeURIComponent(person.username) + "/accept", "POST", person.name + " artık arkadaşın.")),
        actionButton("✕", "Reddet", () => act("/api/social/requests/" + encodeURIComponent(person.username), "DELETE", "İstek reddedildi."), true),
      ])));
      document.getElementById("friend-incoming-box").hidden = !state.incoming.length;
    }
    if (outgoing) {
      outgoing.replaceChildren(...state.outgoing.map((person) => personRow(person, [
        actionButton("✕", "İsteği geri çek", () => act("/api/social/requests/" + encodeURIComponent(person.username), "DELETE", "İstek geri çekildi."), true),
      ])));
      document.getElementById("friend-outgoing-box").hidden = !state.outgoing.length;
    }
    if (friends) {
      if (!state.friends.length) {
        friends.replaceChildren(el("li", "friend-empty", "Henüz arkadaş yok."));
      } else {
        friends.replaceChildren(...state.friends.map((person) => {
          const unread = state.unread.get(person.username.toLocaleLowerCase("tr")) || 0;
          const row = personRow(person, [
            unread ? el("span", "friend-unread", String(unread)) : el("span"),
            actionButton("✕", "Arkadaşlıktan çıkar", async () => {
              const ok = await window.bcdConfirm({
                title: "Arkadaşlıktan Çıkar",
                message: person.name + " arkadaşlıktan çıkarılsın mı?",
                confirmText: "Çıkar",
                cancelText: "İptal",
                danger: true,
              });
              if (!ok) return;
              act("/api/social/friends/" + encodeURIComponent(person.username), "DELETE", "Arkadaşlıktan çıkarıldı.");
            }, true),
          ]);
          row.classList.add("is-clickable");
          row.classList.toggle("is-on", state.active === person.username.toLocaleLowerCase("tr"));
          row.tabIndex = 0;
          row.addEventListener("click", () => openChat(person.username));
          row.addEventListener("mouseenter", () => prefetch(person.username), { once: true });
          row.addEventListener("keydown", (event) => { if (event.key === "Enter") openChat(person.username); });
          return row;
        }));
      }
    }
    paintBadge();
  }

  async function refresh() {
    try {
      const body = await api("/api/social");
      state.friends = body.friends || [];
      state.incoming = body.incoming || [];
      state.outgoing = body.outgoing || [];
      state.loaded = true;
      paintLists();
      if (state.active && !state.friends.some((person) => person.username.toLocaleLowerCase("tr") === state.active)) closeChat();
    } catch (error) {
      note(error.message);
    }
  }

  async function act(path, method, success) {
    try {
      await api(path, { method });
      note(success);
      await refresh();
    } catch (error) {
      note(error.message);
    }
  }

  function messageRow(item) {
    const mine = String(item.sender || "").toLocaleLowerCase("tr") === me();
    const row = el("div", "dm-msg" + (mine ? " is-mine" : "") + (item.pending ? " is-pending" : "") + (item.failed ? " is-failed" : ""));
    row.dataset.mid = item.mid;
    if (item.nonce) row.dataset.nonce = item.nonce;
    const text = el("p", "dm-text", item.text);
    const time = new Date(item.at);
    const stamp = el("time", "dm-time", Number.isNaN(time.getTime()) ? "" : String(time.getHours()).padStart(2, "0") + ":" + String(time.getMinutes()).padStart(2, "0"));
    row.append(text, stamp);
    if (item.failed) {
      const retry = el("button", "dm-retry", "Gönderilemedi · tekrar dene");
      retry.type = "button";
      retry.addEventListener("click", () => {
        dropLocal(item.nonce);
        sendText(item.text);
      });
      row.appendChild(retry);
    }
    return row;
  }

  function chatKey(username) {
    return String(username || "").toLocaleLowerCase("tr");
  }

  function mergeChat(key, rows) {
    const current = chats.get(key) || [];
    const byMid = new Map(current.filter((row) => !row.pending && !row.failed).map((row) => [row.mid, row]));
    rows.forEach((row) => byMid.set(row.mid, row));
    const merged = Array.from(byMid.values()).sort((a, b) => (a.id || 0) - (b.id || 0));
    chats.set(key, merged.concat(current.filter((row) => row.pending || row.failed)));
  }

  function paintChat(keepScroll) {
    const log = document.getElementById("dm-log");
    if (!log || !state.active) return;
    const rows = chats.get(state.active) || [];
    const fromBottom = log.scrollHeight - log.scrollTop;
    if (!rows.length) {
      const person = state.friends.find((item) => chatKey(item.username) === state.active);
      log.replaceChildren(el("p", "dm-loading", (person ? person.name : "") + " ile özel sohbetin başlangıcı."));
      return;
    }
    log.replaceChildren(...rows.map(messageRow));
    if (keepScroll) log.scrollTop = log.scrollHeight - fromBottom;
    else scrollDown();
  }

  async function fetchChat(username, before) {
    const key = chatKey(username);
    const body = await api("/api/social/dm/" + encodeURIComponent(username) + (before ? "?before=" + before : ""));
    const rows = body.messages || [];
    if (rows.length < PAGE && (before || !chats.has(key))) done.add(key);
    mergeChat(key, rows);
    return rows;
  }

  function prefetch(username) {
    const key = chatKey(username);
    if (chats.has(key)) return;
    fetchChat(username).catch(() => {});
  }

  let loadingOlder = false;
  async function loadOlder() {
    const key = state.active;
    if (!key || loadingOlder || done.has(key)) return;
    const rows = (chats.get(key) || []).filter((row) => row.id);
    if (!rows.length) return;
    const person = state.friends.find((item) => chatKey(item.username) === key);
    if (!person) return;
    loadingOlder = true;
    try {
      const older = await fetchChat(person.username, rows[0].id);
      if (older.length < PAGE) done.add(key);
      if (state.active === key) paintChat(true);
    } catch (error) {
      /* sonra yeniden denenir */
    } finally {
      loadingOlder = false;
    }
  }

  function dropLocal(nonce) {
    if (!state.active || !nonce) return;
    chats.set(state.active, (chats.get(state.active) || []).filter((row) => row.nonce !== nonce));
    const node = document.querySelector('#dm-log [data-nonce="' + nonce + '"]');
    if (node) node.remove();
  }

  function scrollDown() {
    const log = document.getElementById("dm-log");
    if (log) log.scrollTop = log.scrollHeight;
  }

  function closeChat() {
    state.active = "";
    document.getElementById("dm-title").textContent = "Doğrudan mesajlar";
    document.getElementById("dm-empty").hidden = false;
    document.getElementById("dm-log").hidden = true;
    document.getElementById("dm-form").hidden = true;
  }

  async function openChat(username) {
    const key = username.toLocaleLowerCase("tr");
    const person = state.friends.find((item) => item.username.toLocaleLowerCase("tr") === key);
    if (!person) return;
    state.active = key;
    state.unread.delete(key);
    if (window.showView) window.showView("dm");
    document.getElementById("dm-title").textContent = "@" + person.name;
    document.getElementById("dm-empty").hidden = true;
    const log = document.getElementById("dm-log");
    log.hidden = false;
    document.getElementById("dm-form").hidden = false;
    paintLists();
    document.getElementById("dm-text").focus();
    if (chats.has(key)) paintChat();
    else log.replaceChildren(el("p", "dm-loading", "Yükleniyor..."));
    try {
      const before = JSON.stringify((chats.get(key) || []).map((row) => row.mid));
      await fetchChat(person.username);
      const after = JSON.stringify((chats.get(key) || []).map((row) => row.mid));
      if (state.active === key && (before !== after || !log.querySelector(".dm-msg"))) paintChat();
    } catch (error) {
      if (!chats.has(key)) log.replaceChildren(el("p", "dm-loading", error.message));
    }
  }

  function onMessage(item) {
    if (!item) return;
    const sender = String(item.sender || "").toLocaleLowerCase("tr");
    const other = sender === me() ? String(item.recipient || "").toLocaleLowerCase("tr") : sender;
    const visible = state.active === other && document.body.dataset.view === "dm";
    const rows = chats.get(other) || [];
    if (rows.some((row) => row.mid === item.mid && !row.pending)) return;
    // İyimser mesajın onayı (aynı nonce): geçici satır gerçeğiyle değişir.
    const index = item.nonce ? rows.findIndex((row) => row.nonce === item.nonce) : -1;
    if (index >= 0) rows[index] = item;
    else if (chats.has(other)) rows.push(item);
    if (chats.has(other)) chats.set(other, rows);
    if (state.active === other) {
      const log = document.getElementById("dm-log");
      const node = item.nonce && log ? log.querySelector('[data-nonce="' + item.nonce + '"]') : null;
      if (node) node.replaceWith(messageRow(item));
      else if (log && !log.querySelector('[data-mid="' + String(item.mid).replace(/[^a-z0-9-]/g, "") + '"]')) {
        log.querySelectorAll(".dm-loading").forEach((entry) => entry.remove());
        const row = messageRow(item);
        row.classList.add("is-new");
        log.appendChild(row);
        scrollDown();
      }
    }
    if (!visible && sender !== me()) state.unread.set(other, (state.unread.get(other) || 0) + 1);
    paintLists();
    // Konuşma açık değilse ya da pencere arka plandaysa bildirim (toast/OS + ses).
    if (sender !== me() && (!visible || document.hidden) && window.bcdNotify) {
      const person = state.friends.find((row) => chatKey(row.username) === other);
      const name = (person && person.name) || item.sender;
      window.bcdNotify.show({ key: "dm:" + other, from: name, where: "Doğrudan Mesaj • " + name, text: item.text, open: () => openChat(person ? person.username : item.sender) });
    }
  }

  // ---- olaylar ----
  const home = document.getElementById("rail-home");
  if (home) {
    home.addEventListener("click", () => {
      if (window.showView) window.showView("dm");
      refresh();
    });
  }
  new MutationObserver(() => {
    if (home) home.classList.toggle("is-on", document.body.dataset.view === "dm");
    if (document.body.dataset.view === "dm" && state.active) {
      state.unread.delete(state.active);
      paintLists();
    }
  }).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });

  const form = document.getElementById("friend-form");
  if (form) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = document.getElementById("friend-name");
      const name = input.value.trim().replace(/^@/, "");
      if (!name) return;
      try {
        const body = await api("/api/social/requests", { method: "POST", body: { username: name } });
        input.value = "";
        note(body.status === "accepted" ? "Artık arkadaşsınız." : "İstek gönderildi.");
        await refresh();
      } catch (error) {
        note(error.message);
      }
    });
  }

  const composer = document.getElementById("dm-form");
  if (composer) {
    composer.addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = document.getElementById("dm-text");
      const text = input.value.trim();
      if (!text || !state.active) return;
      input.value = "";
      sendText(text);
    });
    const log = document.getElementById("dm-log");
    if (log) log.addEventListener("scroll", () => { if (log.scrollTop < 80) loadOlder(); }, { passive: true });
  }

  // İyimser gönderim: mesaj hemen görünür, sunucu kaydı gelince gerçeğiyle değişir.
  async function sendText(text) {
    if (window.bcdChatPrefs) text = window.bcdChatPrefs.transform(text);
    const key = state.active;
    const person = state.friends.find((item) => chatKey(item.username) === key);
    if (!person) return;
    const nonce = "n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const local = { mid: "tmp-" + nonce, nonce, sender: me(), recipient: key, text, at: new Date().toISOString(), pending: true };
    if (!chats.has(key)) chats.set(key, []);
    chats.get(key).push(local);
    const log = document.getElementById("dm-log");
    if (log && state.active === key) {
      log.querySelectorAll(".dm-loading").forEach((entry) => entry.remove());
      const row = messageRow(local);
      row.classList.add("is-new");
      log.appendChild(row);
      scrollDown();
    }
    try {
      onMessage(await api("/api/social/dm/" + encodeURIComponent(person.username), { method: "POST", body: { text, nonce } }));
    } catch (error) {
      local.pending = false;
      local.failed = true;
      const node = document.querySelector('#dm-log [data-nonce="' + nonce + '"]');
      if (node) node.replaceWith(messageRow(local));
      note(error.message);
    }
  }

  window.addEventListener("bcd:social", (event) => {
    const payload = event.detail || {};
    if (payload.type === "dm") {
      onMessage(payload.message);
      return;
    }
    // Gelen yeni arkadaşlık isteği / kabul bildirimi (sağ altta).
    const before = new Set(state.incoming.map((person) => keyOf(person.username)));
    const friendsBefore = new Set(state.friends.map((person) => keyOf(person.username)));
    // "Kabul edildi" bildirimi yalnız isteği gönderen tarafa (kabul eden zaten kendi bildirimini görür).
    const sentBefore = new Set(state.outgoing.map((person) => keyOf(person.username)));
    refresh().then(() => {
      if (!window.bcdToast) return;
      const fresh = state.incoming.find((person) => !before.has(keyOf(person.username)));
      if (payload.event === "request" && fresh) window.bcdToast(fresh.name + " sana arkadaşlık isteği gönderdi.", "ok");
      const accepted = state.friends.find((person) => !friendsBefore.has(keyOf(person.username)) && sentBefore.has(keyOf(person.username)));
      if (payload.event === "accepted" && accepted) window.bcdToast(accepted.name + " ile artık arkadaşsınız.", "ok");
      window.dispatchEvent(new CustomEvent("bcd:social-changed"));
    });
  });
  // Arkadaşların çevrimiçi durumu odaya girip çıktıkça güncellenir.
  let presenceTimer = 0;
  window.addEventListener("bcd:presence", () => {
    if (!state.loaded) return;
    window.clearTimeout(presenceTimer);
    presenceTimer = window.setTimeout(refresh, 1500);
  });

  // 3D odadaki kişi kartı (static/peercard.js) için: aynı /api/social uçları ve aynı durum.
  const keyOf = (username) => String(username || "").toLocaleLowerCase("tr");
  function relation(username) {
    const key = keyOf(username);
    const has = (list) => list.some((person) => keyOf(person.username) === key);
    if (has(state.friends)) return "friend";
    if (has(state.incoming)) return "incoming";
    if (has(state.outgoing)) return "outgoing";
    return "none";
  }
  async function ensureLoaded() {
    if (!state.loaded) await refresh();
  }
  async function change(path, method, body) {
    const result = await api(path, body ? { method, body } : { method });
    await refresh();
    return result;
  }
  window.bcdSocial = {
    refresh,
    openChat,
    ensureLoaded,
    relation,
    request: (username) => change("/api/social/requests", "POST", { username }),
    accept: (username) => change("/api/social/requests/" + encodeURIComponent(username) + "/accept", "POST"),
    cancel: (username) => change("/api/social/requests/" + encodeURIComponent(username), "DELETE"),
    unfriend: (username) => change("/api/social/friends/" + encodeURIComponent(username), "DELETE"),
  };
  fetch("/api/auth/me", { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => { if (body && body.username) account = String(body.username); })
    .catch(() => {})
    .finally(refresh);
})();
