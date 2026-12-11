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
    if (Array.isArray(text)) text.forEach((child) => { if (child) node.append(child); });
    else if (text instanceof Node) node.append(text);
    else if (text !== undefined) node.textContent = text;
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

  const STATUS = {
    online: ["Çevrimiçi", "is-online"], idle: ["Boşta", "is-idle"], busy: ["Rahatsız Etmeyin", "is-busy"],
    dnd: ["Rahatsız Etmeyin", "is-busy"], offline: ["Çevrimdışı", "is-offline"],
  };
  const statusOf = (person) => {
    let key = String((person && (person.status || person.presence)) || (person && person.online ? "online" : "offline")).toLowerCase();
    if (key === "dnd") key = "busy";
    return STATUS[key] || STATUS.offline;
  };

  function faceFor(person, size) {
    const face = avatar(person.name);
    if (size) face.classList.add(size);
    if (/^\/api\/attachments\/att-[a-f0-9]{24}$/.test(person.avatar || "") && window.bcdAvatar) {
      window.bcdAvatar(face, { name: person.name, avatarUrl: person.avatar });
    }
    return face;
  }

  function clock(at) {
    const time = new Date(at);
    if (Number.isNaN(time.getTime())) return "";
    return String(time.getHours()).padStart(2, "0") + ":" + String(time.getMinutes()).padStart(2, "0");
  }

  // Liste saati: bugün saat, dün "Dün", daha eski gün.ay
  function listStamp(at) {
    const time = new Date(at);
    if (Number.isNaN(time.getTime())) return "";
    const today = new Date();
    const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - new Date(time.getFullYear(), time.getMonth(), time.getDate())) / 86400000);
    if (days === 0) return clock(at);
    if (days === 1) return "Dün";
    return String(time.getDate()).padStart(2, "0") + "." + String(time.getMonth() + 1).padStart(2, "0");
  }

  function personRow(person, actions) {
    const item = el("li", "friend-row");
    const face = faceFor(person);
    const [label, tone] = statusOf(person);
    const dot = el("span", "friend-dot " + tone);
    dot.title = label;
    face.appendChild(dot);
    const name = el("span", "friend-name", person.name);
    name.title = "@" + person.username;
    face.dataset.profileUser = person.username;
    name.dataset.profileUser = person.username;
    item.append(face, name);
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

  // ---- Yerel tercihler: gizlenen sohbetler ve son okunan mesaj (bu cihazda) ----
  const PREFS_KEY = "bcd-dm-prefs";
  const HOME_PREFS_KEY = "bcd-home-prefs";
  const prefs = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
      return { hidden: saved.hidden || {}, read: saved.read || {} };
    } catch (error) {
      return { hidden: {}, read: {} };
    }
  })();
  const homePrefs = (() => {
    try {
      return Object.assign({
        compactDm: false,
        showUnreadWhenCompact: true,
        showFriendRequestCount: true,
        communityNotify: "all",
        blockEveryone: false,
        allowRoleMentions: true,
        mobilePush: true,
        allowDmFromMembers: true,
        allowDmFromBots: true,
        dmNotify: "all",
        callPrivacy: "friends",
        groupPrivacy: "friends",
        dmMutedUntil: 0,
      }, JSON.parse(localStorage.getItem(HOME_PREFS_KEY) || "{}") || {});
    } catch (_) {
      return {
        compactDm: false, showUnreadWhenCompact: true, showFriendRequestCount: true,
        communityNotify: "all", blockEveryone: false, allowRoleMentions: true, mobilePush: true,
        allowDmFromMembers: true, allowDmFromBots: true, dmNotify: "all",
        callPrivacy: "friends", groupPrivacy: "friends", dmMutedUntil: 0,
      };
    }
  })();
  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (error) { /* depolama kapalı */ }
  }
  function saveHomePrefs() {
    try { localStorage.setItem(HOME_PREFS_KEY, JSON.stringify(homePrefs)); } catch (_) { /* yok */ }
    applyHomePrefs();
  }
  function applyHomePrefs() {
    document.body.classList.toggle("is-dm-compact", Boolean(homePrefs.compactDm));
    document.body.classList.toggle("is-dm-compact-show-unread", Boolean(homePrefs.showUnreadWhenCompact));
    document.body.classList.toggle("hide-friend-request-count", !homePrefs.showFriendRequestCount);
    const badge = document.getElementById("dm-badge");
    if (badge && homePrefs.compactDm && !homePrefs.showUnreadWhenCompact) badge.hidden = true;
  }
  applyHomePrefs();
  function markRead(key) {
    const person = state.friends.find((item) => chatKey(item.username) === key);
    const rows = chats.get(key) || [];
    const lastId = Math.max((person && person.last && person.last.id) || 0, ...rows.map((row) => row.id || 0));
    if (lastId) prefs.read[key] = lastId;
    state.unread.delete(key);
    savePrefs();
  }
  function unreadOf(person) {
    const key = chatKey(person.username);
    const live = state.unread.get(key) || 0;
    if (live) return live;
    const last = person.last;
    // Uygulama kapalıyken gelen son mesaj okunmadıysa en az 1.
    if (last && last.id && chatKey(last.sender) !== me() && last.id > (prefs.read[key] || 0) && state.active !== key) return 1;
    return 0;
  }

  // ---- DM satırı üç nokta / sağ tık menüsü ----
  let rowMenu = null;
  function closeRowMenu() {
    if (rowMenu) rowMenu.remove();
    rowMenu = null;
  }
  function openRowMenu(person, x, y) {
    closeRowMenu();
    const key = chatKey(person.username);
    rowMenu = el("div", "dm-row-menu");
    rowMenu.setAttribute("role", "menu");
    const item = (text, handler, danger) => {
      const button = el("button", "dm-row-menu-item" + (danger ? " is-danger" : ""), text);
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        closeRowMenu();
        handler();
      });
      rowMenu.append(button);
    };
    item("Profili Görüntüle", () => {
      // Menü kapandıktan sonra koordinat 0,0 olmasın: her zaman ortalanmış tam kart.
      if (window.bcdProfileCard && window.bcdProfileCard.showCentered) {
        window.bcdProfileCard.showCentered(person.username);
      } else if (window.bcdProfileCard) {
        window.bcdProfileCard.showAt(person.username, window.innerWidth / 2, window.innerHeight / 2, { reopen: true, full: true });
      }
    });
    item("Okundu İşaretle", () => { markRead(key); paintLists(); });
    item("Sohbeti Gizle / Listeden Kaldır", () => {
      prefs.hidden[key] = (person.last && person.last.id) || 1;
      savePrefs();
      if (state.active === key) closeChat();
      paintLists();
    });
    item("Arkadaşlıktan Çıkar", async () => {
      const ok = await window.bcdConfirm({
        title: "Arkadaşlıktan Çıkar",
        message: person.name + " arkadaşlıktan çıkarılsın mı?",
        confirmText: "Çıkar",
        cancelText: "İptal",
        danger: true,
      });
      if (ok) act("/api/social/friends/" + encodeURIComponent(person.username), "DELETE", "Arkadaşlıktan çıkarıldı.");
    }, true);
    document.body.append(rowMenu);
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1;
    const vw = window.innerWidth / z;
    const vh = window.innerHeight / z;
    rowMenu.style.left = Math.min(x / z, vw - rowMenu.offsetWidth - 8) + "px";
    rowMenu.style.top = Math.min(y / z, vh - rowMenu.offsetHeight - 8) + "px";
    const first = rowMenu.querySelector("button");
    if (first) first.focus({ preventScroll: true });
  }
  document.addEventListener("pointerdown", (event) => { if (rowMenu && !rowMenu.contains(event.target)) closeRowMenu(); }, true);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeRowMenu(); });

  function dmRow(person) {
    const key = chatKey(person.username);
    const row = el("li", "friend-row dm-row is-clickable");
    row.classList.toggle("is-on", state.active === key);
    const face = faceFor(person);
    const [label, tone] = statusOf(person);
    const dot = el("span", "friend-dot " + tone);
    dot.title = label;
    face.appendChild(dot);
    // Satıra (avatar dahil) tıklamak sohbeti açar; profil kartı sağ tık ile açılır.
    const body = el("div", "dm-row-body");
    const top = el("div", "dm-row-top");
    const name = el("span", "friend-name", person.name);
    name.title = "@" + person.username;
    top.append(name, el("time", "dm-row-time", person.last ? listStamp(person.last.at) : ""));
    const preview = el("div", "dm-row-bottom");
    const typingNow = typing.has(key);
    const text = typingNow ? "Yazıyor…" : person.last
      ? (chatKey(person.last.sender) === me() ? "Sen: " : "") + previewText(person.last.text)
      : "Henüz mesaj yok";
    const line = el("span", "dm-row-preview" + (typingNow ? " is-typing" : ""), text);
    preview.append(line);
    if (incomingCalls.has(key)) {
      row.classList.add("is-ringing");
      preview.append(el("span", "dm-row-ringing", "Arıyor"));
    }
    const unread = unreadOf(person);
    if (unread) {
      row.classList.add("has-unread");
      preview.append(el("span", "friend-unread", unread > 9 ? "9+" : String(unread)));
    }
    body.append(top, preview);
    const more = el("button", "dm-row-more", "⋮");
    more.type = "button";
    more.title = "Diğer";
    more.setAttribute("aria-label", person.name + " için seçenekler");
    more.addEventListener("click", (event) => {
      event.stopPropagation();
      const rect = more.getBoundingClientRect();
      openRowMenu(person, rect.right - 200, rect.bottom + 4);
    });
    row.append(face, body, more);
    row.tabIndex = 0;
    row.addEventListener("click", () => openChat(person.username));
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      // Sağ tık menüsü: Profili Görüntüle dahil; kart menüden ortada açılır.
      openRowMenu(person, event.clientX, event.clientY);
    });
    row.addEventListener("mouseenter", () => prefetch(person.username), { once: true });
    row.addEventListener("keydown", (event) => { if (event.key === "Enter") openChat(person.username); });
    return row;
  }

  function previewText(text) {
    const attachment = parseAttachment(text);
    const rich = richOf(text);
    if (rich) return rich.kind === "gif" ? "GIF" : "Çıkartma " + rich.value;
    if (attachment) return attachment.kind === "image" ? "📷 Görsel" : attachment.kind === "video" ? "🎬 Video" : "📎 " + attachment.name;
    return String(text || "").replace(/\s+/g, " ");
  }

  function paintBadge() {
    const badge = document.getElementById("dm-badge");
    let total = 0;
    if (!homePrefs || homePrefs.showFriendRequestCount !== false) total += state.incoming.length;
    state.friends.forEach((person) => { total += unreadOf(person); });
    window.dispatchEvent(new CustomEvent("bcd:unread"));
    if (!badge) return;
    if (homePrefs && homePrefs.compactDm && !homePrefs.showUnreadWhenCompact) {
      badge.hidden = true;
      return;
    }
    badge.hidden = total === 0;
    badge.textContent = total > 9 ? "9+" : String(total);
  }
  // Görev çubuğu rozeti için tek sayaç kaynağına (bcdUnread.total) DM okunmamışları.
  window.bcdDmUnread = () => state.friends.reduce((sum, person) => sum + unreadOf(person), 0);
  window.addEventListener("focus", () => {
    if (state.active && document.body.dataset.view === "dm" && state.unread.delete(state.active)) paintLists();
  });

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
      const query = (document.getElementById("dm-search") || {}).value || "";
      const needle = query.trim().toLocaleLowerCase("tr");
      const visible = state.friends.filter((person) => {
        const key = chatKey(person.username);
        // Gizlenen sohbet, sonrasında yeni mesaj gelince ya da aranınca yeniden görünür.
        const hiddenAt = prefs.hidden[key];
        if (hiddenAt && !needle && state.active !== key && !((person.last && person.last.id) > hiddenAt)) return false;
        if (!needle) return true;
        return (person.name + " " + person.username).toLocaleLowerCase("tr").includes(needle);
      });
      if (!state.friends.length) friends.replaceChildren(el("li", "friend-empty", "Henüz arkadaş yok."));
      else if (!visible.length) friends.replaceChildren(el("li", "friend-empty", needle ? "Eşleşen sohbet yok." : "Gizlenmiş sohbetler var; aramadan bulabilirsin."));
      else friends.replaceChildren(...visible.map(dmRow));
    }
    paintBadge();
    paintHeader();
    paintDmHome();
    paintIncoming();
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

  // ---- Mesaj akışı: tarih ayracı, gruplama, yanıt, tepkiler, düzenle / sil ----
  const GROUP_MS = 3 * 60 * 1000;
  const REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🔥"];
  // [ek:<id>:<tür>:<boyut>:<ad>] — boyut isteğe bağlıdır (eski mesajlarda yok). Ad ":" ve "]" içermez (sunucu temizler).
  const ATTACH_RE = /^\[ek:(att-[a-f0-9]{24}):(image|file|video)(?::(\d{1,10}))?:([^\]]{0,120})\]$/;
  let replyTo = null;
  let editing = "";

  function parseAttachment(text) {
    const match = ATTACH_RE.exec(String(text || "").trim());
    return match ? { id: match[1], kind: match[2], size: match[3] ? Number(match[3]) : 0, name: match[4] || "dosya" } : null;
  }

  // GIF ve çıkartma: kanallarla aynı "gif:<url>" / "sticker:<emoji>" biçimi.
  const STICKER_RE = /^sticker:([\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}])$/u;
  const GIF_RE = /^gif:(https?:\/\/\S+)$/i;
  function richOf(text) {
    const value = String(text || "").trim();
    let match = STICKER_RE.exec(value);
    if (match) return { kind: "sticker", value: match[1] };
    match = GIF_RE.exec(value);
    return match ? { kind: "gif", value: match[1] } : null;
  }

  // Mesajdaki bağlantılar tıklanabilir: yalnız http(s) ve www.; sondaki noktalama bağlantıya dahil edilmez.
  const LINK_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
  const IMAGE_LINK_RE = /\.(?:png|jpe?g|gif|webp)(?:\?[^\s]*)?$/i;
  function linkify(text) {
    const frag = document.createDocumentFragment();
    const value = String(text || "");
    let last = 0;
    let match;
    LINK_RE.lastIndex = 0;
    while ((match = LINK_RE.exec(value))) {
      let url = match[0];
      const trail = /[.,;:!?)\]}'"]+$/.exec(url);
      if (trail) url = url.slice(0, url.length - trail[0].length);
      if (!url) continue;
      if (match.index > last) frag.append(value.slice(last, match.index));
      const href = /^www\./i.test(url) ? "https://" + url : url;
      const link = el("a", "msg-link", url);
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      if (IMAGE_LINK_RE.test(url) && typeof window.bcdOpenImage === "function") {
        link.addEventListener("click", (event) => { event.preventDefault(); window.bcdOpenImage(href, "Görsel"); });
      }
      frag.append(link);
      last = match.index + url.length;
      LINK_RE.lastIndex = last;
    }
    if (last < value.length) frag.append(value.slice(last));
    return frag;
  }

  function formatBytes(size) {
    const value = Number(size) || 0;
    if (value >= 1048576) return (value / 1048576).toFixed(1) + " MB";
    if (value >= 1024) return Math.round(value / 1024) + " KB";
    return value + " B";
  }

  function attachmentToken(uploaded, fallbackName) {
    const kind = uploaded.kind === "image" ? "image" : uploaded.kind === "video" ? "video" : "file";
    const name = String(uploaded.name || fallbackName || "dosya").replace(/[\[\]:]/g, "_").slice(0, 120);
    return "[ek:" + uploaded.id + ":" + kind + ":" + (Number(uploaded.size) || 0) + ":" + name + "]";
  }

  // ---- Giriş kutusunun üstünde bekleyen ekler (topluluk kanallarıyla aynı: yapıştır / seç / bırak → önizleme, Gönder'de gider) ----
  const DM_ATTACH_MAX = 4;
  const DM_ATTACH_BYTES = 10 * 1024 * 1024;
  const dmPending = [];

  function paintDmTray() {
    const tray = document.getElementById("dm-attach-tray");
    if (!tray) return;
    tray.replaceChildren();
    tray.hidden = !dmPending.length;
    dmPending.forEach((entry) => {
      const chip = el("div", "attach-chip is-" + entry.state);
      if (entry.preview) {
        const img = el("img");
        img.src = entry.preview;
        img.alt = "";
        chip.append(img);
      } else {
        chip.append(el("span", "att-file-icon", (entry.file.name.split(".").pop() || "dosya").slice(0, 4).toUpperCase()));
      }
      const label = el("span", "attach-chip-name", entry.state === "error" ? entry.error : entry.file.name);
      const remove = el("button", "attach-chip-remove", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", entry.file.name + " ekini kaldır");
      remove.addEventListener("click", () => dropDmPending(entry));
      chip.append(label, remove);
      tray.append(chip);
    });
  }

  function dropDmPending(entry) {
    const index = dmPending.indexOf(entry);
    if (index >= 0) dmPending.splice(index, 1);
    if (entry.preview) URL.revokeObjectURL(entry.preview);
    if (entry.abort) entry.abort.abort();
    paintDmTray();
  }

  function clearDmStaging() {
    dmPending.slice().forEach(dropDmPending);
  }

  async function uploadDmPending(entry) {
    const form = new FormData();
    form.append("file", entry.file, entry.file.name);
    entry.abort = new AbortController();
    try {
      const response = await fetch("/api/attachments", { method: "POST", body: form, credentials: "same-origin", signal: entry.abort.signal });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.detail || "Yüklenemedi.");
      entry.uploaded = body;
      entry.state = "ready";
    } catch (error) {
      if (error && error.name === "AbortError") return;
      entry.state = "error";
      entry.error = (error && error.message) || "Yüklenemedi.";
    }
    paintDmTray();
  }

  function stageDmFiles(list) {
    if (!state.active) {
      if (window.bcdToast) window.bcdToast("Önce bir sohbet açın.", "info");
      return;
    }
    Array.from(list || []).forEach((file) => {
      if (dmPending.length >= DM_ATTACH_MAX) {
        if (window.bcdToast) window.bcdToast("Bir mesaja en fazla " + DM_ATTACH_MAX + " dosya eklenebilir.", "info");
        return;
      }
      const entry = { file, state: "uploading", preview: "", uploaded: null, error: "" };
      if (file.size > DM_ATTACH_BYTES) {
        entry.state = "error";
        entry.error = "10 MB sınırını aşıyor";
      } else if (/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
        entry.preview = URL.createObjectURL(file);
      }
      dmPending.push(entry);
      if (entry.state === "uploading") uploadDmPending(entry);
    });
    paintDmTray();
  }

  function dayLabel(date) {
    const today = new Date();
    const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - new Date(date.getFullYear(), date.getMonth(), date.getDate())) / 86400000);
    if (days === 0) return "Bugün";
    if (days === 1) return "Dün";
    return date.toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
  }

  function personName(username) {
    const key = chatKey(username);
    if (key === me()) return "Sen";
    const person = state.friends.find((item) => chatKey(item.username) === key);
    return (person && person.name) || username;
  }

  function messageBody(item) {
    const rich = richOf(item.text);
    if (rich && rich.kind === "sticker") return el("span", "dm-sticker", rich.value);
    if (rich) {
      const frame = el("span", "dm-image dm-gif");
      const gif = el("img");
      gif.src = rich.value;
      gif.alt = "GIF";
      gif.loading = "lazy";
      gif.decoding = "async";
      gif.addEventListener("load", () => { if (nearBottom()) scrollDown(); }, { once: true });
      frame.append(gif);
      return frame;
    }
    const attachment = parseAttachment(item.text);
    if (!attachment) {
      const paragraph = el("p", "dm-text");
      paragraph.append(linkify(item.text));
      return paragraph;
    }
    const url = "/api/attachments/" + attachment.id;
    if (attachment.kind === "image") {
      const link = el("a", "dm-image");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener";
      // Uygulama içinde büyük görüntüleyici; tarayıcıya / dış pencereye gitmez.
      link.addEventListener("click", (event) => {
        if (typeof window.bcdOpenImage !== "function") return;
        event.preventDefault();
        window.bcdOpenImage(url, attachment.name);
      });
      const img = el("img");
      img.src = url;
      img.alt = attachment.name;
      img.loading = "lazy";
      img.decoding = "async";
      img.addEventListener("load", () => { if (nearBottom()) scrollDown(); }, { once: true });
      link.append(img);
      return link;
    }
    if (attachment.kind === "video") {
      const box = el("div", "dm-video");
      const video = el("video");
      video.src = url;
      video.controls = true;
      video.preload = "metadata";
      video.setAttribute("playsinline", "");
      video.setAttribute("aria-label", attachment.name);
      video.addEventListener("loadedmetadata", () => { if (nearBottom()) scrollDown(); }, { once: true });
      box.append(video);
      return box;
    }
    // Görsel / video dışındaki her dosya: ikon + tam ad + boyut + tek tıkla indir.
    const card = el("div", "dm-filecard att-file");
    const ext = (attachment.name.split(".").length > 1 ? attachment.name.split(".").pop() : "dosya").slice(0, 4).toUpperCase();
    const meta = el("div", "att-file-meta");
    meta.append(el("strong", "dm-filename", attachment.name), el("span", "", attachment.size ? formatBytes(attachment.size) : "Dosya"));
    const link = el("a", "att-download dm-download", "İndir");
    link.href = url + "?download=1";
    link.setAttribute("download", attachment.name);
    link.setAttribute("aria-label", attachment.name + " indir");
    card.append(el("span", "att-file-icon", ext), meta, link);
    return card;
  }

  function messageRow(item, opts) {
    const options = opts || {};
    const mine = chatKey(item.sender) === me();
    const row = el("div", "dm-msg" + (mine ? " is-mine" : "") + (item.pending ? " is-pending" : "") + (item.failed ? " is-failed" : ""));
    row.classList.toggle("is-first", Boolean(options.first));
    row.classList.toggle("is-last", Boolean(options.last));
    row.dataset.mid = item.mid;
    if (item.nonce) row.dataset.nonce = item.nonce;
    if (item.reply_to) {
      const rows = chats.get(state.active) || [];
      const quoted = rows.find((entry) => entry.mid === item.reply_to);
      const quote = el("button", "dm-quote");
      quote.type = "button";
      quote.append(el("b", "", quoted ? personName(quoted.sender) : "Mesaj"), el("span", "", quoted ? previewText(quoted.text) : "Silinmiş ya da eski bir mesaj"));
      quote.addEventListener("click", () => {
        const target = document.querySelector('#dm-log [data-mid="' + CSS.escape(item.reply_to) + '"]');
        if (target) {
          target.scrollIntoView({ block: "center", behavior: "smooth" });
          target.classList.add("is-flash");
          window.setTimeout(() => target.classList.remove("is-flash"), 1200);
        }
      });
      row.append(quote);
    }
    const bubble = el("div", "dm-bubble");
    const body = messageBody(item);
    bubble.append(body);
    const media = parseAttachment(item.text);
    const rich = richOf(item.text);
    if (rich && rich.kind === "sticker") {
      bubble.classList.add("is-sticker");
    }
    if ((rich && rich.kind === "gif") || (media && (media.kind === "image" || media.kind === "video"))) {
      // Yalnız görsel / video: arkada renkli geniş balon yok; saat, görselin köşesinde rozet.
      bubble.classList.add("is-media");
      body.append(el("time", "dm-media-time", clock(item.at)));
    } else {
      if (media) bubble.classList.add("is-file");
      if (options.last || item.edited_at) {
        const meta = el("span", "dm-meta");
        if (item.edited_at) meta.append(el("span", "dm-edited", "(düzenlendi)"));
        if (options.last) meta.append(el("time", "dm-time", clock(item.at)));
        bubble.append(meta);
      } else {
        bubble.title = clock(item.at);
      }
    }
    row.append(bubble);
    const reactions = item.reactions || {};
    const keys = Object.keys(reactions).filter((emoji) => (reactions[emoji] || []).length);
    if (keys.length) {
      const box = el("div", "dm-reactions");
      keys.forEach((emoji) => {
        const users = reactions[emoji];
        const chip = el("button", "dm-reaction" + (users.map(chatKey).includes(me()) ? " is-mine" : ""), emoji + " " + users.length);
        chip.type = "button";
        chip.title = users.map(personName).join(", ");
        chip.addEventListener("click", () => react(item, emoji));
        box.append(chip);
      });
      row.append(box);
    }
    if (!item.pending && !item.failed) row.append(messageTools(item, mine));
    if (item.failed) {
      const retry = el("button", "dm-retry", "Gönderilemedi · tekrar dene");
      retry.type = "button";
      retry.addEventListener("click", () => {
        dropLocal(item.nonce);
        sendText(item.text, item.reply_to);
      });
      row.appendChild(retry);
    }
    return row;
  }

  document.addEventListener("contextmenu", (event) => {
    const row = event.target.closest && event.target.closest("#dm-log .dm-msg[data-mid]");
    if (!row || !window.bcdChat || event.target.closest("a, input, textarea, video")) return;
    const item = (chats.get(state.active) || []).find((entry) => entry.mid === row.dataset.mid);
    if (!item || item.pending || item.failed) return;
    const mine = chatKey(item.sender) === me();
    const plain = !parseAttachment(item.text) && !richOf(item.text);
    window.bcdChat.contextMenu(event, {
      row,
      text: plain ? item.text : "",
      link: window.location.origin + "/app?dm=" + encodeURIComponent(state.active) + "&message=" + encodeURIComponent(item.mid),
      onEdit: mine && plain ? () => startEdit(item) : null,
      onDelete: mine ? () => removeMessage(item) : null,
    });
  });

  function toolButton(label, icon, handler, extra) {
    const button = el("button", "dm-tool" + (extra ? " " + extra : ""), icon);
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      handler(button);
    });
    return button;
  }

  function messageTools(item, mine) {
    const bar = el("div", "dm-tools");
    bar.append(toolButton("Tepki ekle", "😊", (button) => openReactionPicker(item, button)));
    bar.append(toolButton("Yanıtla", "↩", () => startReply(item)));
    if (mine && !parseAttachment(item.text) && !richOf(item.text)) bar.append(toolButton("Düzenle", "✎", () => startEdit(item)));
    if (mine) bar.append(toolButton("Sil", "🗑", () => removeMessage(item), "is-danger"));
    return bar;
  }

  let picker = null;
  function closePicker() {
    if (picker) picker.remove();
    picker = null;
  }
  function openReactionPicker(item, anchor) {
    closePicker();
    picker = el("div", "dm-react-pop");
    REACTIONS.forEach((emoji) => {
      const button = el("button", "", emoji);
      button.type = "button";
      button.addEventListener("click", () => {
        closePicker();
        react(item, emoji);
      });
      picker.append(button);
    });
    anchor.closest(".dm-msg").append(picker);
  }
  document.addEventListener("pointerdown", (event) => {
    if (picker && !picker.contains(event.target) && !event.target.closest(".dm-tool")) closePicker();
  }, true);

  function friendOfActive() {
    return state.friends.find((item) => chatKey(item.username) === state.active);
  }

  async function react(item, emoji) {
    const person = friendOfActive();
    if (!person) return;
    try {
      applyUpdate(await api("/api/social/dm/" + encodeURIComponent(person.username) + "/" + encodeURIComponent(item.mid) + "/reactions", { method: "POST", body: { emoji } }));
    } catch (error) {
      if (window.bcdToast) window.bcdToast(error.message, "error");
    }
  }

  function startReply(item) {
    replyTo = item;
    editing = "";
    document.getElementById("dm-reply-who").textContent = personName(item.sender);
    document.getElementById("dm-reply-text").textContent = previewText(item.text).slice(0, 80);
    document.getElementById("dm-reply").hidden = false;
    document.getElementById("dm-reply").classList.remove("is-edit");
    document.getElementById("dm-text").focus();
  }

  function startEdit(item) {
    editing = item.mid;
    replyTo = null;
    const input = document.getElementById("dm-text");
    input.value = item.text;
    document.getElementById("dm-reply-who").textContent = "Mesaj düzenleniyor";
    document.getElementById("dm-reply-text").textContent = "Enter: kaydet · Esc: iptal";
    const bar = document.getElementById("dm-reply");
    bar.hidden = false;
    bar.classList.add("is-edit");
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  function cancelCompose() {
    replyTo = null;
    if (editing) document.getElementById("dm-text").value = "";
    editing = "";
    const bar = document.getElementById("dm-reply");
    if (bar) bar.hidden = true;
  }

  async function removeMessage(item) {
    const person = friendOfActive();
    if (!person) return;
    const ok = await window.bcdConfirm({ title: "Mesajı Sil", message: "Bu mesaj iki taraftan da silinsin mi?", confirmText: "Sil", cancelText: "İptal", danger: true });
    if (!ok) return;
    try {
      await api("/api/social/dm/" + encodeURIComponent(person.username) + "/" + encodeURIComponent(item.mid), { method: "DELETE" });
      applyDelete(item);
    } catch (error) {
      if (window.bcdToast) window.bcdToast(error.message, "error");
    }
  }

  function applyUpdate(item) {
    if (!item) return;
    const other = chatKey(item.sender) === me() ? chatKey(item.recipient) : chatKey(item.sender);
    const rows = chats.get(other);
    if (rows) {
      const index = rows.findIndex((row) => row.mid === item.mid);
      if (index >= 0) {
        rows[index] = Object.assign({}, rows[index], item);
        if (!item.reactions) delete rows[index].reactions;
      }
    }
    const person = state.friends.find((row) => chatKey(row.username) === other);
    if (person && person.last && person.last.id === item.id) person.last.text = item.text;
    if (state.active === other) paintChat(true);
    paintLists();
  }

  function applyDelete(item) {
    if (!item) return;
    const other = chatKey(item.sender) === me() ? chatKey(item.recipient) : chatKey(item.sender);
    const rows = chats.get(other);
    if (rows) chats.set(other, rows.filter((row) => row.mid !== item.mid));
    if (state.active === other) paintChat(true);
    const person = state.friends.find((row) => chatKey(row.username) === other);
    if (person && person.last && person.last.id === item.id) refresh();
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

  function renderRows(rows) {
    const nodes = [];
    let lastDay = "";
    rows.forEach((item, index) => {
      const date = new Date(item.at);
      const day = Number.isNaN(date.getTime()) ? "" : date.toDateString();
      if (day && day !== lastDay) {
        const divider = el("div", "dm-day");
        divider.append(el("span", "", dayLabel(date)));
        nodes.push(divider);
        lastDay = day;
      }
      const prev = rows[index - 1];
      const next = rows[index + 1];
      const sameAs = (other) => other && chatKey(other.sender) === chatKey(item.sender)
        && Math.abs(new Date(other.at) - date) < GROUP_MS && new Date(other.at).toDateString() === day;
      nodes.push(messageRow(item, { first: !sameAs(prev) || Boolean(item.reply_to), last: !sameAs(next) || Boolean(next && next.reply_to) }));
    });
    return nodes;
  }

  function nearBottom() {
    const log = document.getElementById("dm-log");
    return log && log.scrollHeight - log.scrollTop - log.clientHeight < 120;
  }

  function paintChat(keepScroll) {
    const log = document.getElementById("dm-log");
    if (!log || !state.active) return;
    const rows = chats.get(state.active) || [];
    const fromBottom = log.scrollHeight - log.scrollTop;
    const stick = nearBottom();
    if (!rows.length) {
      const person = friendOfActive();
      log.replaceChildren(el("p", "dm-loading", (person ? person.name : "") + " ile özel sohbetin başlangıcı."));
      return;
    }
    log.replaceChildren(...renderRows(rows));
    applyFind();
    if (keepScroll && !stick) log.scrollTop = log.scrollHeight - fromBottom;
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

  function goFriendsHome() {
    closeChat();
    if (window.showView) window.showView("dm");
    const homeBtn = document.getElementById("dm-friends-home");
    if (homeBtn) homeBtn.classList.add("is-on");
    paintDmHome();
  }

  function syncDmSurface() {
    const inChat = Boolean(state.active);
    const home = document.getElementById("dm-empty");
    const log = document.getElementById("dm-log");
    const form = document.getElementById("dm-form");
    const typingBox = document.getElementById("dm-typing");
    const reply = document.getElementById("dm-reply");
    const findbar = document.getElementById("dm-findbar");
    const main = document.querySelector("#view-dm .dm-main");
    const title = document.getElementById("dm-title");
    const back = document.getElementById("dm-back-friends");
    const homeBtn = document.getElementById("dm-friends-home");
    if (home) {
      home.hidden = inChat;
      home.setAttribute("aria-hidden", inChat ? "true" : "false");
    }
    if (log) log.hidden = !inChat;
    if (form) form.hidden = !inChat;
    if (typingBox && !inChat) typingBox.hidden = true;
    if (reply && !inChat) reply.hidden = true;
    if (findbar && !inChat) findbar.hidden = true;
    if (back) {
      back.hidden = !inChat;
      if (inChat) back.removeAttribute("hidden");
      else back.setAttribute("hidden", "");
    }
    if (homeBtn) homeBtn.classList.toggle("is-on", !inChat);
    if (main) {
      main.classList.toggle("is-dm-home", !inChat);
      main.classList.toggle("is-dm-chat", inChat);
    }
    if (!inChat && title) title.textContent = "Doğrudan mesajlar";
    paintHeader();
    if (!inChat) paintDmHome();
    if (window.bcdPaintDmCall) window.bcdPaintDmCall();
  }

  function closeChat() {
    state.active = "";
    cancelCompose();
    syncDmSurface();
  }

  let dmHomeTab = "online";

  function presenceBits(person) {
    const bits = [];
    if (person.voice_channel) {
      const room = String(person.voice_channel).replace(/^#/, "");
      bits.push("#" + room + " sesli odasında");
    }
    if (person.office) bits.push("3D Ofis");
    if (person.game) bits.push("Oyun · " + person.game);
    if (person.music) bits.push("Müzik · " + person.music);
    if (person.activity && !bits.length) bits.push(String(person.activity));
    return bits;
  }

  function friendActivityText(person) {
    const bits = presenceBits(person);
    if (bits.length) return "Şu an " + bits[0] + (bits.length > 1 ? " · " + bits.slice(1).join(" · ") : "");
    const [label] = statusOf(person);
    return label;
  }

  function attachStatusDot(face, person) {
    if (!face) return face;
    face.querySelectorAll(".friend-dot").forEach((node) => node.remove());
    const [label, tone] = statusOf(person);
    const dot = el("span", "friend-dot " + tone);
    dot.title = label;
    face.appendChild(dot);
    return face;
  }

  function paintDmHomeAdd(host) {
    const wrap = el("div", "dm-home-add");
    const form = el("form", "dm-home-add-form");
    const input = el("input");
    input.type = "text";
    input.maxLength = 64;
    input.placeholder = "Kullanıcı adı yaz…";
    input.setAttribute("aria-label", "Arkadaş kullanıcı adı");
    input.autocomplete = "off";
    input.required = true;
    const submit = el("button", "", "İstek Gönder");
    submit.type = "submit";
    const noteBox = el("p", "dm-home-add-note");
    form.append(input, submit);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = String(input.value || "").trim();
      if (!name) return;
      submit.disabled = true;
      noteBox.textContent = "İstek gönderiliyor…";
      try {
        const body = await api("/api/social/requests", { method: "POST", body: { username: name } });
        state.friends = body.friends || state.friends;
        state.incoming = body.incoming || state.incoming;
        state.outgoing = body.outgoing || state.outgoing;
        noteBox.textContent = "@" + name + " için istek gönderildi.";
        input.value = "";
        paintLists();
        paintDmHome();
      } catch (error) {
        noteBox.textContent = error.message || "İstek gönderilemedi.";
      } finally {
        submit.disabled = false;
      }
    });
    wrap.append(form, noteBox);

    const paintRequestSection = (title, list, incoming) => {
      if (!list.length) return;
      const section = el("div", "dm-home-add-section");
      section.append(el("h4", "", title));
      list.forEach((person) => {
        const card = el("div", "dm-friend-card");
        const face = attachStatusDot(faceFor(person), person);
        const meta = el("div", "dm-friend-meta");
        meta.append(
          el("strong", "dm-friend-name", person.name || person.username),
          el("span", "dm-friend-sub", incoming ? "Sana arkadaşlık isteği gönderdi" : "İstek bekleniyor · @" + person.username),
        );
        const actions = el("div", "dm-friend-actions");
        if (incoming) {
          const accept = el("button", "is-text", "Kabul Et");
          accept.type = "button";
          accept.addEventListener("click", () => act("/api/social/requests/" + encodeURIComponent(person.username) + "/accept", "POST", person.name + " artık arkadaşın."));
          const deny = el("button", "is-text is-danger", "Reddet");
          deny.type = "button";
          deny.addEventListener("click", () => act("/api/social/requests/" + encodeURIComponent(person.username), "DELETE", "İstek reddedildi."));
          actions.append(accept, deny);
        } else {
          const cancel = el("button", "is-text is-danger", "Geri Çek");
          cancel.type = "button";
          cancel.addEventListener("click", () => act("/api/social/requests/" + encodeURIComponent(person.username), "DELETE", "İstek geri çekildi."));
          actions.append(cancel);
        }
        card.append(face, meta, actions);
        section.append(card);
      });
      wrap.append(section);
    };

    paintRequestSection("Gelen istekler", state.incoming, true);
    paintRequestSection("Gönderilen istekler", state.outgoing, false);
    if (!state.incoming.length && !state.outgoing.length) {
      const empty = el("div", "dm-friend-card is-block");
      const meta = el("div", "dm-friend-meta");
      meta.append(
        el("strong", "dm-friend-name", "Bekleyen istek yok"),
        el("span", "dm-friend-sub", "Yukarıdan kullanıcı adı yazarak hemen istek gönderebilirsin."),
      );
      empty.append(meta);
      wrap.append(empty);
    }
    host.append(wrap);
    setTimeout(() => input.focus(), 0);
  }

  function openActivityTarget(person) {
    if (!person) {
      const officeBtn = document.querySelector('[aria-label="3D Ofis"]');
      if (officeBtn) officeBtn.click();
      return;
    }
    if (person.office) {
      const officeBtn = document.querySelector('[aria-label="3D Ofis"]');
      if (officeBtn) officeBtn.click();
      return;
    }
    if (person.voice_channel) {
      const room = String(person.voice_channel).replace(/^#/, "").toLocaleLowerCase("tr");
      const voice = Array.from(document.querySelectorAll("[data-channel-kind='voice'], .nav-btn")).find((node) => {
        const label = String(node.textContent || "").toLocaleLowerCase("tr");
        return label.includes(room) || (node.dataset.channelNav || "").toLocaleLowerCase("tr") === room;
      });
      if (voice) {
        voice.click();
        return;
      }
    }
    if (person.username) openChat(person.username);
  }

  function paintDmHome() {
    const root = document.getElementById("dm-empty");
    const friendsHost = document.getElementById("dm-home-friends");
    const activityHost = document.getElementById("dm-home-activity-list");
    const searchWrap = document.getElementById("dm-home-search-wrap");
    const badge = document.getElementById("dm-pending-badge");
    if (!root || !friendsHost || root.hidden) return;

    const pendingCount = (state.incoming || []).length;
    if (badge) {
      badge.hidden = pendingCount < 1;
      badge.textContent = String(pendingCount);
    }
    if (searchWrap) searchWrap.hidden = dmHomeTab === "add";

    const query = String((document.getElementById("dm-home-query") || {}).value || "").trim().toLocaleLowerCase("tr");
    const online = state.friends.filter((person) => {
      const status = String(person.status || person.presence || "").toLowerCase();
      return status === "online" || status === "idle" || status === "dnd" || status === "busy" || person.online === true;
    });
    let pool = dmHomeTab === "online" ? online
      : dmHomeTab === "all" ? state.friends
      : dmHomeTab === "pending" ? state.incoming
      : [];
    if (query && dmHomeTab !== "add") {
      pool = pool.filter((person) => (person.name + " " + person.username).toLocaleLowerCase("tr").includes(query));
    }

    friendsHost.replaceChildren();
    if (dmHomeTab === "add") {
      paintDmHomeAdd(friendsHost);
    } else if (!pool.length) {
      const card = el("div", "dm-friend-card is-block");
      const meta = el("div", "dm-friend-meta");
      meta.append(
        el("strong", "dm-friend-name", dmHomeTab === "pending" ? "Bekleyen istek yok" : (query ? "Eşleşen arkadaş yok" : "Burada kimse yok")),
        el("span", "dm-friend-sub", "Arkadaş ekleyerek sohbete başlayabilirsin."),
      );
      card.append(meta);
      friendsHost.append(card);
    } else {
      pool.forEach((person) => {
        const card = el("div", "dm-friend-card");
        const face = attachStatusDot(faceFor(person), person);
        face.dataset.profileUser = person.username;
        const meta = el("div", "dm-friend-meta");
        const name = el("strong", "dm-friend-name", person.name || person.username);
        name.title = person.name || person.username;
        name.dataset.profileUser = person.username;
        const sub = el("span", "dm-friend-sub", friendActivityText(person));
        sub.title = sub.textContent;
        meta.append(name, sub);
        const actions = el("div", "dm-friend-actions");
        if (dmHomeTab === "pending") {
          const accept = el("button", "is-text", "Kabul Et");
          accept.type = "button";
          accept.title = "Kabul et";
          accept.addEventListener("click", () => act("/api/social/requests/" + encodeURIComponent(person.username) + "/accept", "POST", person.name + " artık arkadaşın."));
          const deny = el("button", "is-text is-danger", "Reddet");
          deny.type = "button";
          deny.title = "Reddet";
          deny.addEventListener("click", () => act("/api/social/requests/" + encodeURIComponent(person.username), "DELETE", "İstek reddedildi."));
          actions.append(accept, deny);
        } else {
          const msg = el("button", "");
          msg.type = "button";
          msg.dataset.act = "msg";
          msg.title = "Mesaj Gönder";
          msg.setAttribute("aria-label", "Mesaj Gönder");
          msg.addEventListener("click", () => openChat(person.username));
          const call = el("button", "is-voice");
          call.type = "button";
          call.dataset.act = "call";
          call.title = "Sesli Ara";
          call.setAttribute("aria-label", "Sesli Ara");
          call.addEventListener("click", () => {
            openChat(person.username);
            const btn = document.getElementById("dm-call");
            if (btn) btn.click();
          });
          actions.append(msg, call);
        }
        card.append(face, meta, actions);
        friendsHost.append(card);
      });
    }

    if (activityHost) {
      activityHost.replaceChildren();
      const activities = [];
      state.friends.forEach((person) => {
        const bits = presenceBits(person);
        if (!bits.length) return;
        activities.push({
          person,
          name: person.name || person.username,
          text: bits.join(" · "),
        });
      });
      if (!activities.length) {
        activities.push({ person: null, name: "ComWit 3D", text: "Ofise girilebilir · canlı oda" });
        activities.push({ person: null, name: "Müzik Botu", text: "Çalma listesi & birlikte dinle" });
      }
      activities.slice(0, 8).forEach((item) => {
        const card = el("button", "dm-activity-card");
        card.type = "button";
        card.title = item.name + " — " + item.text;
        const face = item.person ? attachStatusDot(faceFor(item.person), item.person) : avatar(item.name);
        const meta = el("div", "dm-friend-meta");
        const title = el("strong", "", item.name);
        title.title = item.name;
        const line = el("span", "", item.text);
        line.title = item.text;
        meta.append(title, line);
        card.append(face, meta);
        card.addEventListener("click", () => openActivityTarget(item.person));
        activityHost.append(card);
      });
    }
  }

  document.addEventListener("click", (event) => {
    const tab = event.target.closest && event.target.closest("[data-dm-tab]");
    if (!tab) return;
    dmHomeTab = tab.getAttribute("data-dm-tab") || "online";
    document.querySelectorAll("[data-dm-tab]").forEach((node) => {
      const on = node === tab;
      node.classList.toggle("is-on", on);
      node.setAttribute("aria-selected", on ? "true" : "false");
    });
    paintDmHome();
  });
  document.addEventListener("input", (event) => {
    if (event.target && event.target.id === "dm-home-query") paintDmHome();
  });

  // ---- Üst bar ve sağ profil paneli ----
  const PROFILE_KEY = "bcd-dm-profile";
  let profileOpen = (() => { try { return localStorage.getItem(PROFILE_KEY) !== "0"; } catch (error) { return true; } })();
  const cards = new Map();

  function paintHeader() {
    const person = friendOfActive();
    const face = document.getElementById("dm-bar-avatar");
    const sub = document.getElementById("dm-sub");
    const actions = document.getElementById("dm-actions");
    const profile = document.getElementById("dm-profile");
    if (!face || !sub || !actions) return;
    if (!person) {
      face.hidden = true;
      const idleInput = document.getElementById("dm-text");
      if (idleInput) idleInput.placeholder = "Mesaj yaz";
      sub.textContent = "";
      actions.hidden = true;
      if (profile) profile.hidden = true;
      return;
    }
    const fresh = faceFor(person);
    const [label, tone] = statusOf(person);
    const dot = el("span", "friend-dot " + tone);
    fresh.appendChild(dot);
    face.replaceChildren(...fresh.childNodes);
    face.className = fresh.className + " dm-bar-avatar";
    face.style.cssText = fresh.style.cssText;
    face.hidden = false;
    face.dataset.profileUser = person.username;
    document.getElementById("dm-title").textContent = person.name;
    // Giriş kutusu, o an konuşulan kişinin kullanıcı adını gösterir (kanallarda "#Genel kanalına mesaj gönder" gibi).
    const dmInput = document.getElementById("dm-text");
    if (dmInput) dmInput.placeholder = "@" + person.username + " kullanıcısına mesaj gönder";
    const isTyping = typing.has(state.active);
    sub.className = "dm-sub" + (isTyping ? " is-typing" : " " + tone);
    sub.textContent = isTyping ? "Yazıyor…" : label;
    actions.hidden = false;
    const toggle = document.getElementById("dm-profile-toggle");
    if (toggle) toggle.setAttribute("aria-pressed", profileOpen ? "true" : "false");
    if (profile) {
      profile.hidden = !profileOpen;
      if (profileOpen) paintProfile(person);
    }
  }

  async function paintProfile(person) {
    const key = chatKey(person.username);
    const [label, tone] = statusOf(person);
    const face = document.getElementById("dm-profile-avatar");
    const fresh = faceFor(person, "lg");
    fresh.appendChild(el("span", "friend-dot " + tone));
    face.replaceChildren(...fresh.childNodes);
    face.className = fresh.className + " dm-profile-avatar";
    face.style.cssText = fresh.style.cssText;
    document.getElementById("dm-profile-name").textContent = person.name;
    document.getElementById("dm-profile-tag").textContent = "@" + person.username + (person.title ? " · " + person.title : "");
    const status = document.getElementById("dm-profile-status");
    status.className = "dm-profile-status " + tone;
    status.textContent = label;
    let card = cards.get(key);
    if (!card) {
      try {
        card = await api("/api/account/card/" + encodeURIComponent(person.username));
        cards.set(key, card);
      } catch (error) {
        card = { mutual_communities: [] };
      }
      if (state.active !== key) return;
    }
    const about = String(card.about || card.bio || "").trim();
    document.getElementById("dm-profile-about-box").hidden = !about;
    document.getElementById("dm-profile-about").textContent = about;
    const list = document.getElementById("dm-profile-servers");
    const servers = card.mutual_communities || [];
    if (card.limited) list.replaceChildren(el("li", "dm-profile-empty", "Bu kişi profilini gizli tutuyor."));
    else if (!servers.length) list.replaceChildren(el("li", "dm-profile-empty", "Ortak sunucu yok."));
    else {
      list.replaceChildren(...servers.map((server) => {
        const item = el("li", "dm-profile-server");
        const mark = el("span", "dm-profile-server-icon", String(server.name || "?").trim().charAt(0).toLocaleUpperCase("tr"));
        item.append(mark, el("span", "", server.name));
        return item;
      }));
    }
  }

  async function openChat(username) {
    const key = username.toLocaleLowerCase("tr");
    const person = state.friends.find((item) => item.username.toLocaleLowerCase("tr") === key);
    if (!person) return;
    if (state.active !== key) {
      cancelCompose();
      clearDmStaging(); // bekleyen ekler başka kişiye gitmesin
    }
    state.active = key;
    delete prefs.hidden[key];
    if (window.showView) window.showView("dm");
    syncDmSurface();
    const log = document.getElementById("dm-log");
    const typingBox = document.getElementById("dm-typing");
    if (typingBox) typingBox.hidden = !typing.has(key);
    markRead(key);
    paintLists();
    const text = document.getElementById("dm-text");
    if (text) text.focus();
    if (chats.has(key)) paintChat();
    else if (log) log.replaceChildren(el("p", "dm-loading", "Yükleniyor..."));
    try {
      const before = JSON.stringify((chats.get(key) || []).map((row) => row.mid + (row.edited_at || "") + JSON.stringify(row.reactions || {})));
      await fetchChat(person.username);
      const after = JSON.stringify((chats.get(key) || []).map((row) => row.mid + (row.edited_at || "") + JSON.stringify(row.reactions || {})));
      if (state.active === key && log && (before !== after || !log.querySelector(".dm-msg"))) paintChat();
      if (state.active === key) markRead(key);
    } catch (error) {
      if (!chats.has(key) && log) log.replaceChildren(el("p", "dm-loading", error.message));
    }
  }

  // ---- "Yazıyor..." ----
  const typing = new Map(); // arkadaş -> zamanlayıcı
  function setTyping(key, on) {
    window.clearTimeout(typing.get(key));
    if (on) typing.set(key, window.setTimeout(() => setTyping(key, false), 4000));
    else typing.delete(key);
    if (state.active === key) {
      const box = document.getElementById("dm-typing");
      box.hidden = !on;
      document.getElementById("dm-typing-text").textContent = on ? personName(key) + " yazıyor…" : "";
    }
    paintLists();
  }
  let typingSent = 0;
  function sendTyping() {
    const person = friendOfActive();
    if (!person || Date.now() - typingSent < 2500) return;
    typingSent = Date.now();
    api("/api/social/dm/" + encodeURIComponent(person.username) + "/typing", { method: "POST" }).catch(() => {});
  }

  function onMessage(item) {
    if (!item) return;
    const sender = chatKey(item.sender);
    const other = sender === me() ? chatKey(item.recipient) : sender;
    const visible = state.active === other && document.body.dataset.view === "dm";
    const rows = chats.get(other) || [];
    if (rows.some((row) => row.mid === item.mid && !row.pending)) return;
    // İyimser mesajın onayı (aynı nonce): geçici satır gerçeğiyle değişir.
    const index = item.nonce ? rows.findIndex((row) => row.nonce === item.nonce) : -1;
    if (index >= 0) rows[index] = item;
    else if (chats.has(other)) rows.push(item);
    if (chats.has(other)) chats.set(other, rows);
    const person = state.friends.find((row) => chatKey(row.username) === other);
    if (person && item.id) person.last = { id: item.id, sender: item.sender, text: String(item.text || "").slice(0, 140), at: item.at };
    if (person) {
      // Son yazışılan sohbet listenin başına çıkar; gizlenmişse yeniden görünür.
      state.friends = [person].concat(state.friends.filter((row) => row !== person));
    }
    if (sender !== me()) setTyping(other, false);
    if (state.active === other) {
      paintChat(true);
      const node = document.querySelector('#dm-log [data-mid="' + CSS.escape(item.mid) + '"]');
      if (node && index < 0) node.classList.add("is-new");
      if (visible) markRead(other);
    }
    // Pencere arka plandaysa açık DM de okunmamış sayılır (odaklanınca temizlenir).
    if ((!visible || document.hidden || !document.hasFocus()) && sender !== me()) state.unread.set(other, (state.unread.get(other) || 0) + 1);
    paintLists();
    // Konuşma açık değilse ya da pencere arka plandaysa bildirim (toast/OS + ses).
    if (sender !== me() && (!visible || document.hidden || !document.hasFocus()) && window.bcdNotify) {
      const name = (person && person.name) || item.sender;
      window.bcdNotify.show({ key: "dm:" + other, from: name, where: "Doğrudan Mesaj • " + name, text: previewText(item.text), open: () => openChat(person ? person.username : item.sender) });
    }
  }

  // ---- Aramalar: "dm:<a>|<b>" sesli kanalı (api/presence.py yalnız bu iki arkadaşa açar) ----
  function callChannel(username) {
    return "dm:" + [me(), chatKey(username)].sort().join("|");
  }
  // Gelen arama durumu: kişi -> {person, video, timer}. Zil sesi, modal, DM üstündeki kart ve liste rozeti buradan beslenir.
  const RING_MS = 30000;
  const incomingCalls = new Map();
  let outgoingCall = null; // {key, person, timer, watch}

  const endCall = (username, reason) =>
    api("/api/social/dm/" + encodeURIComponent(username) + "/call/end", { method: "POST", body: { reason } }).catch(() => {});

  function syncRing() {
    const sounds = window.bcdSounds;
    if (!sounds || !sounds.startRing) return;
    if (incomingCalls.size) sounds.startRing("ring");
    else if (sounds.ringing() === "ring") sounds.stopRing();
  }

  function callButtons(key) {
    const accept = el("button", "dm-call-accept", "Kabul Et");
    accept.type = "button";
    accept.addEventListener("click", () => joinIncoming(key));
    const decline = el("button", "dm-call-decline", "Reddet");
    decline.type = "button";
    decline.addEventListener("click", () => dropIncoming(key, "declined"));
    return [accept, decline];
  }

  function paintIncoming() {
    let modal = document.getElementById("dm-call-modal");
    const first = incomingCalls.values().next().value;
    if (!first) {
      if (modal) modal.hidden = true;
    } else {
      if (!modal) {
        modal = el("div", "dm-call-modal");
        modal.id = "dm-call-modal";
        modal.setAttribute("role", "alertdialog");
        modal.setAttribute("aria-live", "assertive");
        document.body.append(modal);
      }
      const key = chatKey(first.person.username);
      const box = el("div", "dm-call-modal-box");
      const text = el("div", "dm-call-modal-text");
      text.append(el("strong", "", first.person.name + " seni arıyor..."), el("span", "", first.video ? "Görüntülü arama" : "Sesli arama"));
      const actions = el("div", "dm-call-modal-actions");
      actions.append(...callButtons(key));
      box.append(faceFor(first.person, "is-lg"), text, actions);
      modal.replaceChildren(box);
      modal.hidden = false;
    }
    // DM sohbetinin üstünde kalıcı "Aktif Arama" kartı: bildirim kapansa/kaçsa da katılınabilir.
    const card = document.getElementById("dm-incoming-card");
    if (!card) return;
    const active = incomingCalls.get(state.active);
    const voice = window.bcdVoiceState ? window.bcdVoiceState() : { on: false };
    if (!active || (voice.on && voice.channel === callChannel(active.person.username))) {
      card.hidden = true;
      card.replaceChildren();
      return;
    }
    const text = el("div", "dm-incoming-text");
    text.append(el("strong", "", active.person.name), el("span", "", active.video ? "Aktif Görüntülü Arama" : "Aktif Sesli Arama"));
    const actions = el("div", "dm-incoming-actions");
    const [accept, decline] = callButtons(state.active);
    accept.textContent = active.video ? "Görüntülü Aramaya Katıl" : "Sesli Aramaya Katıl";
    actions.append(accept, decline);
    card.replaceChildren(faceFor(active.person), text, actions);
    card.hidden = false;
  }

  function dropIncoming(key, reason) {
    const entry = incomingCalls.get(key);
    if (!entry) return;
    window.clearTimeout(entry.timer);
    incomingCalls.delete(key);
    if (reason) endCall(entry.person.username, reason);
    syncRing();
    paintIncoming();
    paintLists();
  }

  async function joinIncoming(key) {
    const entry = incomingCalls.get(key);
    if (!entry) return;
    const { person, video } = entry;
    dropIncoming(key, ""); // zil susar; arayan, katılımı sesli kanal üzerinden görür
    // Sohbeti (state.active + DM görünümü) hemen kur; geçmiş yüklemesi ve arama bağlantısı
    // birbirini beklemez, biri takılsa ya da hata verse diğeri sürer.
    try {
      if (!state.friends.some((row) => chatKey(row.username) === key)) state.friends.push(person); // liste henüz gelmediyse
      const chat = openChat(person.username);
      const call = window.joinVoice
        ? window.joinVoice(callChannel(person.username), (video ? "Görüntülü arama · " : "Sesli arama · ") + person.name)
        : Promise.resolve();
      const [chatResult, callResult] = await Promise.allSettled([chat, call]);
      if (callResult.status === "rejected" && window.bcdToast) window.bcdToast("Aramaya bağlanılamadı.", "error");
      if (chatResult.status === "rejected") await refresh().then(() => openChat(person.username)).catch(() => {});
    } finally {
      if (window.bcdPaintDmCall) window.bcdPaintDmCall();
      paintIncoming();
    }
    if (video) window.setTimeout(() => { const cam = document.getElementById("voice-camera"); if (cam) cam.click(); }, 600);
  }

  function stopOutgoing() {
    if (!outgoingCall) return;
    window.clearTimeout(outgoingCall.timer);
    window.clearInterval(outgoingCall.watch);
    outgoingCall = null;
    if (window.bcdSounds && window.bcdSounds.ringing() === "ringback") window.bcdSounds.stopRing();
  }

  // Arayan taraf: karşı taraf katılana dek bekleme tonu; 30 sn yanıtsızsa ya da arama bırakılırsa temiz kapanır.
  function startOutgoing(person) {
    stopOutgoing();
    const key = chatKey(person.username);
    const channel = callChannel(person.username);
    if (window.bcdSounds && window.bcdSounds.startRing) window.bcdSounds.startRing("ringback");
    const finish = () => {
      stopOutgoing();
      if (window.bcdSounds && window.bcdSounds.ringing() === "ringback") window.bcdSounds.stopRing();
    };
    outgoingCall = {
      key, person,
      timer: window.setTimeout(() => {
        if (!outgoingCall || outgoingCall.key !== key) return;
        finish();
        endCall(person.username, "timeout");
        if (window.bcdLeaveVoice) window.bcdLeaveVoice();
        if (window.bcdToast) window.bcdToast(person.name + " yanıt vermedi.", "error");
      }, RING_MS),
      watch: window.setInterval(() => {
        const voice = window.bcdVoiceState ? window.bcdVoiceState() : { on: false };
        if (!voice.on || voice.channel !== channel) { // arayan vazgeçti
          finish();
          endCall(person.username, "cancelled");
          return;
        }
        const people = window.bcdVoicePeople ? window.bcdVoicePeople(channel) : [];
        if (people.length >= 2) finish(); // karşı taraf bağlandı
      }, 500),
    };
  }

  async function startCall(video) {
    const person = friendOfActive();
    if (!person || !window.joinVoice) return;
    // Sohbet ekranında kal; arama üst panel olarak açılır (collab.js showVoiceSurface).
    if (window.showView) window.showView("dm");
    try {
      await api("/api/social/dm/" + encodeURIComponent(person.username) + "/call", { method: "POST", body: { video: Boolean(video) } });
    } catch (error) {
      if (window.bcdToast) window.bcdToast(error.message, "error");
      return;
    }
    await window.joinVoice(callChannel(person.username), (video ? "Görüntülü arama · " : "Sesli arama · ") + person.name);
    if (window.bcdPaintDmCall) window.bcdPaintDmCall();
    startOutgoing(person);
    if (video) window.setTimeout(() => { const cam = document.getElementById("voice-camera"); if (cam) cam.click(); }, 600);
  }

  function onCall(payload) {
    const from = chatKey(payload.from);
    const person = state.friends.find((row) => chatKey(row.username) === from);
    if (!person) return;
    const voice = window.bcdVoiceState ? window.bcdVoiceState() : { on: false };
    if (voice.on && voice.channel === callChannel(person.username)) return; // zaten aramadayız
    const old = incomingCalls.get(from);
    if (old) window.clearTimeout(old.timer);
    incomingCalls.set(from, {
      person, video: Boolean(payload.video),
      timer: window.setTimeout(() => dropIncoming(from, ""), RING_MS), // 30 sn yanıtsız: zil ve ekran kapanır
    });
    syncRing();
    paintIncoming();
    paintLists();
    // Pencere arka plandaysa işletim sistemi / toast bildirimi de gelir.
    if ((document.hidden || !document.hasFocus()) && window.bcdNotify) {
      window.bcdNotify.show({ key: "call:" + from, from: person.name, where: payload.video ? "Görüntülü arama" : "Sesli arama", text: "Seni arıyor — katılmak için tıkla.", open: () => joinIncoming(from) });
    }
  }

  function onCallEnd(payload) {
    const from = chatKey(payload.from);
    dropIncoming(from, ""); // arayan vazgeçti / süre doldu
    if (outgoingCall && outgoingCall.key === from && (payload.reason === "declined" || payload.reason === "timeout")) {
      const name = outgoingCall.person.name;
      stopOutgoing();
      if (window.bcdLeaveVoice) window.bcdLeaveVoice();
      if (window.bcdToast) window.bcdToast(name + (payload.reason === "declined" ? " aramayı reddetti." : " yanıt vermedi."), "error");
    }
  }

  // ---- Mesajlarda ara ----
  function applyFind() {
    const bar = document.getElementById("dm-findbar");
    const input = document.getElementById("dm-find");
    const count = document.getElementById("dm-find-count");
    if (!bar || !input) return;
    const needle = bar.hidden ? "" : input.value.trim().toLocaleLowerCase("tr");
    let hits = 0;
    document.querySelectorAll("#dm-log .dm-msg").forEach((row) => {
      const match = !needle || row.querySelector(".dm-bubble").textContent.toLocaleLowerCase("tr").includes(needle);
      row.classList.toggle("is-dim", Boolean(needle) && !match);
      row.classList.toggle("is-hit", Boolean(needle) && match);
      if (needle && match) hits += 1;
    });
    count.textContent = needle ? hits + " sonuç" : "";
    if (needle && hits) {
      const first = document.querySelector("#dm-log .dm-msg.is-hit");
      if (first && document.activeElement === input) first.scrollIntoView({ block: "center" });
    }
  }

  // ---- Ana Sayfa / DM ikonu sağ tık menüsü ----
  let homeMenu = null;
  function closeHomeMenu() {
    if (homeMenu) homeMenu.remove();
    homeMenu = null;
  }
  function homeCheck(on) {
    return on ? " ✓" : "";
  }
  function placeFlyout(wrap, sub) {
    sub.hidden = false;
    const pad = 8;
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1;
    const parent = wrap.getBoundingClientRect();
    const w = sub.offsetWidth;
    const h = sub.offsetHeight;
    const vw = window.innerWidth / z;
    const vh = window.innerHeight / z;
    let left = parent.width + 4;
    if ((parent.left / z) + left + w > vw - pad) left = -w - 4;
    let top = 0;
    const absTop = parent.top / z + top;
    if (absTop + h > vh - pad) top = Math.min(0, vh - pad - h - parent.top / z);
    sub.style.left = left + "px";
    sub.style.top = top + "px";
  }
  function submenu(label, builder) {
    const wrap = el("div", "home-ctx-fly");
    wrap.style.position = "relative";
    const btn = el("button", "home-ctx-item", label);
    btn.type = "button";
    btn.setAttribute("role", "menuitem");
    const caret = el("span", "home-ctx-caret", "›");
    btn.append(caret);
    const sub = el("div", "home-ctx-sub");
    sub.hidden = true;
    builder(sub);
    wrap.append(btn, sub);
    wrap.addEventListener("mouseenter", () => placeFlyout(wrap, sub));
    wrap.addEventListener("mouseleave", () => { sub.hidden = true; });
    return wrap;
  }
  function subItem(parent, text, onClick, checked) {
    const btn = el("button", "home-ctx-item", text + homeCheck(checked));
    btn.type = "button";
    btn.setAttribute("role", "menuitem");
    if (checked) btn.classList.add("is-checked");
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      closeHomeMenu();
      onClick();
    });
    parent.append(btn);
    return btn;
  }
  function muteDurations(onPick) {
    return [
      ["15 dakika boyunca", 15 * 60 * 1000],
      ["30 dakika boyunca", 30 * 60 * 1000],
      ["1 saat boyunca", 60 * 60 * 1000],
      ["3 saat boyunca", 3 * 60 * 60 * 1000],
      ["4 saat boyunca", 4 * 60 * 60 * 1000],
      ["8 saat boyunca", 8 * 60 * 60 * 1000],
      ["24 saat boyunca", 24 * 60 * 60 * 1000],
      ["3 gün boyunca", 3 * 24 * 60 * 60 * 1000],
      ["Ben tekrar açana kadar", -1],
    ].map(([label, ms]) => ({ label, run: () => onPick(ms) }));
  }
  function unreadDmTotal() {
    let total = 0;
    state.friends.forEach((person) => { total += unreadOf(person); });
    return total;
  }
  function openHomeMenu(x, y) {
    closeHomeMenu();
    closeRowMenu();
    homeMenu = el("div", "home-ctx");
    homeMenu.setAttribute("role", "menu");

    const markDm = el("button", "home-ctx-item" + (unreadDmTotal() ? "" : " is-disabled"), "Tüm DM'leri okundu olarak işaretle");
    markDm.type = "button";
    markDm.append(el("span", "home-ctx-ico", "👁"));
    markDm.disabled = !unreadDmTotal();
    markDm.addEventListener("click", () => {
      state.friends.forEach((person) => markRead(chatKey(person.username)));
      paintLists();
      paintBadge();
      closeHomeMenu();
      note("Tüm DM'ler okundu.");
    });
    homeMenu.append(markDm);

    const compact = el("button", "home-ctx-item", "DM listesini daralt");
    compact.type = "button";
    compact.append(el("span", "home-ctx-ico", homePrefs.compactDm ? "✓" : "eyelash"));
    if (compact.lastChild && compact.lastChild.textContent === "eyelash") compact.lastChild.textContent = "◌";
    compact.addEventListener("click", () => {
      homePrefs.compactDm = !homePrefs.compactDm;
      saveHomePrefs();
      paintLists();
      closeHomeMenu();
    });
    homeMenu.append(compact);

    const unreadCompact = el("button", "home-ctx-item", "Daraltıldığında okunmamış DM sayısını göster");
    unreadCompact.type = "button";
    unreadCompact.append(el("span", "home-ctx-check" + (homePrefs.showUnreadWhenCompact ? " is-on" : "")));
    unreadCompact.addEventListener("click", () => {
      homePrefs.showUnreadWhenCompact = !homePrefs.showUnreadWhenCompact;
      saveHomePrefs();
      closeHomeMenu();
    });
    homeMenu.append(unreadCompact);

    const friendCount = el("button", "home-ctx-item", "Gelen arkadaşlık isteği sayısını göster");
    friendCount.type = "button";
    friendCount.append(el("span", "home-ctx-check" + (homePrefs.showFriendRequestCount ? " is-on" : "")));
    friendCount.addEventListener("click", () => {
      homePrefs.showFriendRequestCount = !homePrefs.showFriendRequestCount;
      saveHomePrefs();
      paintLists();
      closeHomeMenu();
    });
    homeMenu.append(friendCount);

    const markCommunities = el("button", "home-ctx-item", "Tüm toplulukları okundu olarak işaretle");
    markCommunities.type = "button";
    markCommunities.append(el("span", "home-ctx-ico", "👁"));
    markCommunities.addEventListener("click", () => {
      if (window.bcdUnread && window.bcdUnread.markAllCommunities) window.bcdUnread.markAllCommunities();
      closeHomeMenu();
      note("Tüm topluluklar okundu.");
    });
    homeMenu.append(markCommunities);

    homeMenu.append(el("div", "home-ctx-sep"));

    homeMenu.append(submenu("Toplulukları sessize al", (sub) => {
      muteDurations((ms) => {
        if (window.bcdMuteAllCommunities) window.bcdMuteAllCommunities(ms);
        note("Topluluklar sessize alındı.");
      }).forEach((row) => subItem(sub, row.label, row.run));
      sub.append(el("div", "home-ctx-sep"));
      subItem(sub, "Toplulukları sessizden çıkar", () => {
        if (window.bcdUnmuteAllCommunities) window.bcdUnmuteAllCommunities();
        note("Toplulukların sesi açıldı.");
      });
      subItem(sub, "Sessize alınmış kanalları gizle", () => {
        try { localStorage.setItem("bcd-hide-muted-channels", "1"); } catch (_) { /* yok */ }
        if (window.bcdCommunities && window.bcdCommunities.repaint) window.bcdCommunities.repaint();
      }, localStorage.getItem("bcd-hide-muted-channels") === "1");
      subItem(sub, "Sessize alınmış kanalları göster", () => {
        try { localStorage.setItem("bcd-hide-muted-channels", "0"); } catch (_) { /* yok */ }
        if (window.bcdCommunities && window.bcdCommunities.repaint) window.bcdCommunities.repaint();
      }, localStorage.getItem("bcd-hide-muted-channels") !== "1");
    }));

    homeMenu.append(submenu("Topluluk bildirim ayarları", (sub) => {
      [["Tüm mesajlar", "all"], ["Yalnızca bahsetmeler", "mentions"], ["Hiçbiri", "none"]].forEach(([label, val]) => {
        subItem(sub, label, () => { homePrefs.communityNotify = val; saveHomePrefs(); note("Topluluk bildirimi: " + label); }, homePrefs.communityNotify === val);
      });
      sub.append(el("div", "home-ctx-sep"));
      subItem(sub, homePrefs.blockEveryone ? "@everyone ve @here bahsetmelerini izin ver" : "@everyone ve @here bahsetmelerini engelle", () => {
        homePrefs.blockEveryone = !homePrefs.blockEveryone; saveHomePrefs();
      });
      subItem(sub, homePrefs.allowRoleMentions ? "Rol bahsetmelerini engelle" : "Rol bahsetmelerine izin ver", () => {
        homePrefs.allowRoleMentions = !homePrefs.allowRoleMentions; saveHomePrefs();
      });
      sub.append(el("div", "home-ctx-sep"));
      subItem(sub, homePrefs.mobilePush ? "Mobil anlık bildirimleri kapat" : "Mobil anlık bildirimleri etkinleştir", () => {
        homePrefs.mobilePush = !homePrefs.mobilePush; saveHomePrefs();
      });
    }));

    homeMenu.append(submenu("Topluluk gizlilik ayarları", (sub) => {
      subItem(sub, homePrefs.allowDmFromMembers ? "Doğrudan mesajları engelle" : "Doğrudan mesajlara izin ver", () => {
        homePrefs.allowDmFromMembers = !homePrefs.allowDmFromMembers; saveHomePrefs();
      });
      sub.append(el("div", "home-ctx-sep"));
      subItem(sub, homePrefs.allowDmFromBots ? "Bot doğrudan mesajlarını engelle" : "Botlardan doğrudan mesajlara izin ver", () => {
        homePrefs.allowDmFromBots = !homePrefs.allowDmFromBots; saveHomePrefs();
      });
    }));

    homeMenu.append(el("div", "home-ctx-sep"));

    homeMenu.append(submenu("DM'leri sessize al", (sub) => {
      muteDurations((ms) => {
        homePrefs.dmMutedUntil = ms < 0 ? -1 : Date.now() + ms;
        saveHomePrefs();
        note("DM'ler sessize alındı.");
      }).forEach((row) => subItem(sub, row.label, row.run));
      sub.append(el("div", "home-ctx-sep"));
      subItem(sub, "DM'leri sessizden çıkar", () => {
        homePrefs.dmMutedUntil = 0;
        saveHomePrefs();
        note("DM sesi açıldı.");
      });
    }));

    homeMenu.append(submenu("DM bildirim ayarları", (sub) => {
      [["Tüm mesajlar", "all"], ["Yalnızca bahsetmeler", "mentions"], ["Hiçbiri", "none"]].forEach(([label, val]) => {
        subItem(sub, label, () => { homePrefs.dmNotify = val; saveHomePrefs(); }, homePrefs.dmNotify === val);
      });
    }));

    homeMenu.append(submenu("DM gizlilik ayarları", (sub) => {
      [["Gelen aramalar: hiç kimse", "nobody"], ["Gelen aramalar: sadece arkadaşlar", "friends"], ["Gelen aramalar: herkes", "everyone"]].forEach(([label, val]) => {
        subItem(sub, label, () => { homePrefs.callPrivacy = val; saveHomePrefs(); }, homePrefs.callPrivacy === val);
      });
      sub.append(el("div", "home-ctx-sep"));
      [["Grup sohbetine eklenme: hiç kimse", "nobody"], ["Grup sohbetine eklenme: sadece arkadaşlar", "friends"], ["Grup sohbetine eklenme: herkes", "everyone"]].forEach(([label, val]) => {
        subItem(sub, label, () => { homePrefs.groupPrivacy = val; saveHomePrefs(); }, homePrefs.groupPrivacy === val);
      });
    }));

    document.body.append(homeMenu);
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1;
    const vw = window.innerWidth / z;
    const vh = window.innerHeight / z;
    homeMenu.style.left = Math.min(x / z, vw - homeMenu.offsetWidth - 8) + "px";
    homeMenu.style.top = Math.min(y / z, vh - homeMenu.offsetHeight - 8) + "px";
  }
  document.addEventListener("pointerdown", (event) => {
    if (homeMenu && !homeMenu.contains(event.target)) closeHomeMenu();
  }, true);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeHomeMenu(); });
  window.bcdHomePrefs = () => Object.assign({}, homePrefs);

  // ---- olaylar ----
  const home = document.getElementById("rail-home");
  if (home) {
    home.addEventListener("click", () => {
      // DM ikonu: her zaman Arkadaş Merkezi'ne dön (açık sohbeti kapat).
      if (window.showView) window.showView("dm");
      closeChat();
      refresh();
    });
    home.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      openHomeMenu(event.clientX, event.clientY);
    });
  }
  const friendsHome = document.getElementById("dm-friends-home");
  if (friendsHome) {
    friendsHome.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      goFriendsHome();
      refresh();
    });
  }
  const backFriends = document.getElementById("dm-back-friends");
  if (backFriends) {
    backFriends.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      goFriendsHome();
    });
  }
  new MutationObserver(() => {
    if (home) home.classList.toggle("is-on", document.body.dataset.view === "dm");
    if (document.body.dataset.view === "dm") {
      syncDmSurface();
      if (state.active) {
        markRead(state.active);
        paintLists();
      }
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
    const input = document.getElementById("dm-text");
    composer.addEventListener("submit", async (event) => {
      event.preventDefault();
      const text = input.value.trim();
      const staged = dmPending.length > 0;
      if ((!text && !staged) || !state.active) return;
      if (staged) {
        if (editing) {
          if (window.bcdToast) window.bcdToast("Mesaj düzenlenirken dosya eklenemez.", "info");
          return;
        }
        if (dmPending.some((entry) => entry.state === "uploading")) {
          if (window.bcdToast) window.bcdToast("Dosyalar yükleniyor, birkaç saniye bekle.", "info");
          return;
        }
        const ready = dmPending.filter((entry) => entry.state === "ready").map((entry) => entry.uploaded);
        const failed = dmPending.length - ready.length;
        clearDmStaging();
        if (failed && window.bcdToast) window.bcdToast(failed + " dosya yüklenemediği için gönderilmedi.", "error");
        if (!ready.length && !text) return;
        input.value = "";
        let reply = replyTo ? replyTo.mid : "";
        cancelCompose();
        for (const uploaded of ready) {
          await sendText(attachmentToken(uploaded), reply);
          reply = "";
        }
        if (text) await sendText(text, reply);
        return;
      }
      input.value = "";
      if (editing) {
        const mid = editing;
        cancelCompose();
        const person = friendOfActive();
        try {
          applyUpdate(await api("/api/social/dm/" + encodeURIComponent(person.username) + "/" + encodeURIComponent(mid), { method: "PATCH", body: { text } }));
        } catch (error) {
          if (window.bcdToast) window.bcdToast(error.message, "error");
        }
        return;
      }
      const reply = replyTo ? replyTo.mid : "";
      cancelCompose();
      sendText(text, reply);
    });
    input.addEventListener("input", () => { if (input.value.trim() && !editing) sendTyping(); });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && (replyTo || editing)) {
        event.preventDefault();
        cancelCompose();
      }
      // Boş kutuda ↑: son mesajını düzenle.
      if (event.key === "ArrowUp" && !input.value) {
        const mine = (chats.get(state.active) || []).filter((row) => chatKey(row.sender) === me() && !row.pending && !parseAttachment(row.text) && !richOf(row.text));
        if (mine.length) {
          event.preventDefault();
          startEdit(mine[mine.length - 1]);
        }
      }
    });
    const log = document.getElementById("dm-log");
    if (log) log.addEventListener("scroll", () => { if (log.scrollTop < 80) loadOlder(); }, { passive: true });
    document.getElementById("dm-reply-cancel").addEventListener("click", cancelCompose);

    // Dosya / görsel ekle: /api/attachments'a yüklenir, mesaj olarak ek bağlantısı gider.
    const fileInput = document.getElementById("dm-file");
    if (fileInput) {
      fileInput.multiple = true;
      fileInput.removeAttribute("accept"); // her dosya türü seçilebilir (kısıt yok)
    }
    // Araç çubuğu (GIF / medya / çıkartma / emoji): topluluk kanallarıyla aynı pencereler (collab.js window.bcdComposerPop).
    window.bcdDmPopCtx = {
      pop: document.getElementById("dm-composer-pop"),
      body: document.getElementById("dm-composer-pop-body"),
      title: document.getElementById("dm-composer-pop-title"),
      toolId: (mode) => "dm-tool-" + mode,
      send: (text) => {
        if (!state.active) return;
        const reply = replyTo ? replyTo.mid : "";
        cancelCompose();
        sendText(text, reply);
      },
      input: () => document.getElementById("dm-text"),
      form: () => document.getElementById("dm-form"),
      pickFile: () => { if (fileInput) fileInput.click(); },
    };
    const openDmPop = (mode, title) => { if (window.bcdComposerPop) window.bcdComposerPop.open(mode, title, window.bcdDmPopCtx); };
    [["gif", "GIF'ler"], ["sticker", "Çıkartmalar"], ["emoji", "Emojiler"]].forEach(([mode, title]) => {
      const button = document.getElementById("dm-tool-" + mode);
      if (button) button.addEventListener("click", () => openDmPop(mode, title));
    });
    const mediaTool = document.getElementById("dm-tool-media");
    if (mediaTool && fileInput) mediaTool.addEventListener("click", () => { if (window.bcdComposerPop) window.bcdComposerPop.close(); fileInput.click(); });
    const popClose = document.getElementById("dm-composer-pop-close");
    if (popClose) popClose.addEventListener("click", () => { if (window.bcdComposerPop) window.bcdComposerPop.close(); });
    const attachBtn = document.getElementById("dm-attach");
    if (attachBtn && fileInput) {
      attachBtn.addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", async () => {
        const files = Array.from(fileInput.files || []); // value sıfırlanınca canlı FileList boşalır: önce kopyala
        fileInput.value = "";
        stageDmFiles(files);
      });
    }
    // Sürükle-bırak: DM sohbet alanına dosya bırak.
    const dmStage = document.getElementById("view-dm");
    const dmMain = document.querySelector("#view-dm .dm-main") || dmStage;
    const bindDrop = window.bcdBindFileDrop;
    if (dmMain && bindDrop) {
      bindDrop(dmMain, (files) => { stageDmFiles(files); });
    } else if (dmMain) {
      let depth = 0;
      let veil = dmMain.querySelector(":scope > .file-drop-veil");
      if (!veil) {
        veil = document.createElement("div");
        veil.className = "file-drop-veil";
        veil.hidden = true;
        veil.innerHTML = "<div class='file-drop-card'><strong>Dosyaları bırak</strong><span>Doğrudan mesaja eklenir</span></div>";
        if (getComputedStyle(dmMain).position === "static") dmMain.style.position = "relative";
        dmMain.appendChild(veil);
      }
      const hasFiles = (event) => Array.from((event.dataTransfer && event.dataTransfer.types) || []).includes("Files");
      const show = (on) => {
        dmMain.classList.toggle("is-file-drop", on);
        veil.hidden = !on;
      };
      dmMain.addEventListener("dragenter", (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        depth += 1;
        show(true);
      });
      dmMain.addEventListener("dragover", (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      });
      dmMain.addEventListener("dragleave", () => {
        depth = Math.max(0, depth - 1);
        if (!depth) show(false);
      });
      dmMain.addEventListener("drop", (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        depth = 0;
        show(false);
        stageDmFiles(event.dataTransfer.files);
      });
    }
    const dmText = document.getElementById("dm-text");
    if (dmText) {
      dmText.addEventListener("paste", (event) => {
        // Panodaki görsel ya da dosya: hemen göndermez, giriş kutusunun üstünde önizleme olarak bekler.
        const items = Array.from((event.clipboardData && event.clipboardData.files) || []);
        if (!items.length) return;
        event.preventDefault();
        stageDmFiles(items.map((file, index) => (file.name && file.name !== "image.png"
          ? file
          : new File([file], "yapistirilan-" + Date.now() + "-" + index + "." + ((file.type.split("/")[1] || "png").replace("jpeg", "jpg")), { type: file.type }))));
      });
    }

    // Üst bar aksiyonları
    document.getElementById("dm-call").addEventListener("click", () => startCall(false));
    document.getElementById("dm-video").addEventListener("click", () => startCall(true));
    document.getElementById("dm-profile-call").addEventListener("click", () => startCall(false));
    document.getElementById("dm-profile-toggle").addEventListener("click", () => {
      profileOpen = !profileOpen;
      try { localStorage.setItem(PROFILE_KEY, profileOpen ? "1" : "0"); } catch (error) { /* depolama kapalı */ }
      // Kapanırken panel sağa kayar (app.js bcdAnimateOut), sonra gizlenir.
      if (!profileOpen && window.bcdAnimateOut) window.bcdAnimateOut(document.getElementById("dm-profile"), paintHeader);
      else paintHeader();
    });
    const findBar = document.getElementById("dm-findbar");
    const findInput = document.getElementById("dm-find");
    document.getElementById("dm-find-toggle").addEventListener("click", (event) => {
      findBar.hidden = !findBar.hidden;
      event.currentTarget.setAttribute("aria-pressed", findBar.hidden ? "false" : "true");
      if (!findBar.hidden) findInput.focus();
      else findInput.value = "";
      applyFind();
    });
    findInput.addEventListener("input", applyFind);
    findInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape") document.getElementById("dm-find-toggle").click();
    });
  }
  const listSearch = document.getElementById("dm-search");
  if (listSearch) listSearch.addEventListener("input", paintLists);

  // İyimser gönderim: mesaj hemen görünür, sunucu kaydı gelince gerçeğiyle değişir.
  async function sendText(text, reply) {
    if (window.bcdChatPrefs && !parseAttachment(text) && !richOf(text)) text = window.bcdChatPrefs.transform(text);
    const key = state.active;
    const person = friendOfActive();
    if (!person) return;
    const nonce = "n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const local = { mid: "tmp-" + nonce, nonce, sender: me(), recipient: key, text, at: new Date().toISOString(), pending: true, reply_to: reply || "", reactions: {} };
    if (!chats.has(key)) chats.set(key, []);
    chats.get(key).push(local);
    if (state.active === key) {
      paintChat(true);
      scrollDown();
    }
    try {
      onMessage(await api("/api/social/dm/" + encodeURIComponent(person.username), { method: "POST", body: { text, nonce, reply_to: reply || "" } }));
    } catch (error) {
      local.pending = false;
      local.failed = true;
      if (state.active === key) paintChat(true);
      note(error.message);
    }
  }

  window.addEventListener("bcd:social", (event) => {
    const payload = event.detail || {};
    if (payload.type === "dm") {
      onMessage(payload.message);
      return;
    }
    if (payload.type === "dm_update") {
      applyUpdate(payload.message);
      return;
    }
    if (payload.type === "dm_delete") {
      applyDelete(payload.message);
      return;
    }
    if (payload.type === "dm_typing") {
      setTyping(chatKey(payload.from), true);
      return;
    }
    if (payload.type === "dm_call") {
      onCall(payload);
      return;
    }
    if (payload.type === "dm_call_end") {
      onCallEnd(payload);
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
    active: () => state.active || "",
    ensureLoaded,
    relation,
    request: (username) => change("/api/social/requests", "POST", { username }),
    accept: (username) => change("/api/social/requests/" + encodeURIComponent(username) + "/accept", "POST"),
    cancel: (username) => change("/api/social/requests/" + encodeURIComponent(username), "DELETE"),
    unfriend: (username) => change("/api/social/friends/" + encodeURIComponent(username), "DELETE"),
    // Profil kartındaki "Mesaj @kullanıcı gönder" kutusu: DM'i açar ve mesajı gönderir.
    // Profil kartındaki "Sesli Ara": DM'i açar ve iki kişiye özel arama kanalına katılır.
    call: async (username, video) => {
      await ensureLoaded();
      if (relation(username) !== "friend") throw new Error("Arama için önce arkadaş olun.");
      await openChat(username);
      await startCall(video);
    },
    sendTo: async (username, text) => {
      await ensureLoaded();
      if (relation(username) !== "friend") throw new Error("Özel mesaj için önce arkadaş olun.");
      await openChat(username);
      await sendText(text);
    },
  };
  fetch("/api/auth/me", { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => { if (body && body.username) account = String(body.username); })
    .catch(() => {})
    .finally(refresh);
})();
