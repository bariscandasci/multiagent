(function () {
  // Doğrudan mesajlar ve arkadaşlar: topluluklardan bağımsızdır (api/social.py).
  const state = { friends: [], incoming: [], outgoing: [], active: "", unread: new Map(), loaded: false };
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
            actionButton("✕", "Arkadaşlıktan çıkar", () => {
              if (!window.confirm(person.name + " arkadaşlıktan çıkarılsın mı?")) return;
              act("/api/social/friends/" + encodeURIComponent(person.username), "DELETE", "Arkadaşlıktan çıkarıldı.");
            }, true),
          ]);
          row.classList.add("is-clickable");
          row.classList.toggle("is-on", state.active === person.username.toLocaleLowerCase("tr"));
          row.tabIndex = 0;
          row.addEventListener("click", () => openChat(person.username));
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
    const row = el("div", "dm-msg" + (mine ? " is-mine" : ""));
    row.dataset.mid = item.mid;
    const text = el("p", "dm-text", item.text);
    const time = new Date(item.at);
    const stamp = el("time", "dm-time", Number.isNaN(time.getTime()) ? "" : String(time.getHours()).padStart(2, "0") + ":" + String(time.getMinutes()).padStart(2, "0"));
    row.append(text, stamp);
    return row;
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
    log.replaceChildren(el("p", "dm-loading", "Yükleniyor..."));
    paintLists();
    try {
      const body = await api("/api/social/dm/" + encodeURIComponent(person.username));
      if (state.active !== key) return;
      log.replaceChildren(...(body.messages || []).map(messageRow));
      if (!(body.messages || []).length) log.replaceChildren(el("p", "dm-loading", person.name + " ile özel sohbetin başlangıcı."));
      scrollDown();
      document.getElementById("dm-text").focus();
    } catch (error) {
      log.replaceChildren(el("p", "dm-loading", error.message));
    }
  }

  function onMessage(item) {
    if (!item) return;
    const sender = String(item.sender || "").toLocaleLowerCase("tr");
    const other = sender === me() ? String(item.recipient || "").toLocaleLowerCase("tr") : sender;
    const visible = state.active === other && document.body.dataset.view === "dm";
    if (state.active === other) {
      const log = document.getElementById("dm-log");
      if (log && !log.querySelector('[data-mid="' + String(item.mid).replace(/[^a-f0-9]/g, "") + '"]')) {
        log.querySelectorAll(".dm-loading").forEach((node) => node.remove());
        log.appendChild(messageRow(item));
        scrollDown();
      }
    }
    if (!visible && sender !== me()) state.unread.set(other, (state.unread.get(other) || 0) + 1);
    paintLists();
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
      const person = state.friends.find((item) => item.username.toLocaleLowerCase("tr") === state.active);
      if (!person) return;
      input.value = "";
      try {
        onMessage(await api("/api/social/dm/" + encodeURIComponent(person.username), { method: "POST", body: { text } }));
      } catch (error) {
        input.value = text;
        note(error.message);
      }
    });
  }

  window.addEventListener("bcd:social", (event) => {
    const payload = event.detail || {};
    if (payload.type === "dm") onMessage(payload.message);
    else refresh();
  });
  // Arkadaşların çevrimiçi durumu odaya girip çıktıkça güncellenir.
  let presenceTimer = 0;
  window.addEventListener("bcd:presence", () => {
    if (!state.loaded) return;
    window.clearTimeout(presenceTimer);
    presenceTimer = window.setTimeout(refresh, 1500);
  });

  window.bcdSocial = { refresh, openChat };
  fetch("/api/auth/me", { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => { if (body && body.username) account = String(body.username); })
    .catch(() => {})
    .finally(refresh);
})();
