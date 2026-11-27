(function () {
  // "@" bahsetme otomatik tamamlama: ekip üyeleri, roller ve @everyone/@here.
  // collab.js'in window.bcdDirectory/window.bcdAvatar/window.bcdFold yardımcılarını kullanır.
  const ROLE_OPTIONS = [
    { token: "kurucu", label: "Kurucu", sub: "Rol" },
    { token: "uye", label: "Üye", sub: "Rol" },
    { token: "aiajanlari", label: "AI Ajanları", sub: "Rol" },
  ];
  const TAG_OPTIONS = [
    { token: "everyone", label: "@everyone", sub: "Herkese bildirir" },
    { token: "here", label: "@here", sub: "Çevrimiçi olanlara bildirir" },
  ];

  function fold(text) {
    return window.bcdFold ? window.bcdFold(text) : String(text || "").toLocaleLowerCase("tr");
  }

  function currentMentionQuery(input) {
    const pos = input.selectionStart;
    if (pos == null) return null;
    const upTo = input.value.slice(0, pos);
    const match = upTo.match(/(?:^|\s)@([\p{L}\p{N}._-]{0,32})$/u);
    if (!match) return null;
    const query = match[1];
    return { query, start: pos - query.length - 1, end: pos };
  }

  function buildCandidates(query) {
    const needle = fold(query);
    const directory = window.bcdDirectory ? window.bcdDirectory() : [];
    const people = directory
      .filter((person) => person && person.username)
      .map((person) => ({ kind: "user", token: person.username, label: person.name || person.username, sub: "@" + person.username, avatar: person.avatar }));
    const roles = ROLE_OPTIONS.map((role) => ({ kind: "role", token: role.token, label: role.label, sub: role.sub }));
    const tags = TAG_OPTIONS.map((tag) => ({ kind: "tag", token: tag.token, label: tag.label, sub: tag.sub }));
    const all = [...people, ...roles, ...tags];
    const filtered = needle ? all.filter((item) => fold(item.label).includes(needle) || fold(item.token).includes(needle)) : all;
    return filtered.slice(0, 8);
  }

  function attach(input) {
    if (!input) return;
    const wrap = input.closest("form") || input.parentElement;
    if (!wrap) return;
    if (getComputedStyle(wrap).position === "static") wrap.style.position = "relative";
    const menu = document.createElement("div");
    menu.className = "mention-menu hidden";
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", "Bahsetme önerileri");
    wrap.appendChild(menu);

    let items = [];
    let activeIndex = 0;
    let range = null;

    function close() {
      menu.classList.add("hidden");
      menu.replaceChildren();
      items = [];
      range = null;
    }

    function renderItems() {
      menu.replaceChildren();
      items.forEach((item, index) => {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "mention-item" + (index === activeIndex ? " is-active" : "");
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", index === activeIndex ? "true" : "false");
        const avatar = document.createElement("span");
        avatar.className = "avatar sm";
        if (window.bcdAvatar) window.bcdAvatar(avatar, { name: item.label, avatarUrl: item.avatar });
        const text = document.createElement("span");
        text.className = "mention-item-text";
        const name = document.createElement("strong");
        name.textContent = item.label;
        const sub = document.createElement("small");
        sub.textContent = item.sub || "";
        text.append(name, sub);
        row.append(avatar, text);
        // mousedown: input'un blur olmadan seçim onaylanır (click'ten önce tetiklenir).
        row.addEventListener("mousedown", (event) => {
          event.preventDefault();
          confirmPick(index);
        });
        menu.appendChild(row);
      });
    }

    function open(query, start, end) {
      items = buildCandidates(query);
      range = { start, end };
      activeIndex = 0;
      if (!items.length) {
        close();
        return;
      }
      renderItems();
      menu.classList.remove("hidden");
    }

    function confirmPick(index) {
      const item = items[index];
      if (!item || !range) return;
      const value = input.value;
      const insert = "@" + item.token + " ";
      input.value = value.slice(0, range.start) + insert + value.slice(range.end);
      const caret = range.start + insert.length;
      input.setSelectionRange(caret, caret);
      close();
      input.focus();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }

    input.addEventListener("input", () => {
      const found = currentMentionQuery(input);
      if (!found) {
        close();
        return;
      }
      open(found.query, found.start, found.end);
    });
    input.addEventListener("keydown", (event) => {
      if (menu.classList.contains("hidden") || !items.length) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        activeIndex = (activeIndex + 1) % items.length;
        renderItems();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        activeIndex = (activeIndex - 1 + items.length) % items.length;
        renderItems();
      } else if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        confirmPick(activeIndex);
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    });
    input.addEventListener("blur", () => window.setTimeout(close, 120));
  }

  function init() {
    attach(document.getElementById("channel-text"));
    attach(document.getElementById("room-text"));
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
