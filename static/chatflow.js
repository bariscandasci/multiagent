(function () {
  // Kanal ve DM akışının ortak parçaları: ardışık mesaj gruplama, saat etiketleri, tarih ayıracı,
  // tepki çubuğu, hızlı aksiyon çubuğu (tepki / yanıtla / düzenle / kopyala / sil) ve satır içi düzenleme.
  const GROUP_MS = 5 * 60 * 1000;
  const QUICK = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
  const DAYS = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"];
  const MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function parse(at) {
    const date = at ? new Date(at) : new Date();
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function clock(at) {
    const date = parse(at);
    return date ? String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0") : "";
  }

  function dayLabel(at) {
    const date = parse(at);
    return date ? date.getDate() + " " + MONTHS[date.getMonth()] + " " + date.getFullYear() + " " + DAYS[date.getDay()] : "";
  }

  // Grup başlığı saati: "Bugün 14:20", "Dün 20:56", daha eskiyse "27.11.2026 20:56".
  function stamp(at) {
    const date = parse(at);
    if (!date) return "";
    const today = new Date();
    const start = (value) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
    const diff = Math.round((start(today) - start(date)) / 86400000);
    if (diff === 0) return "Bugün " + clock(at);
    if (diff === 1) return "Dün " + clock(at);
    return String(date.getDate()).padStart(2, "0") + "." + String(date.getMonth() + 1).padStart(2, "0") + "." + date.getFullYear() + " " + clock(at);
  }

  // Ardışık mesajlar: aynı yazar, 5 dk içinde, araya tarih ayıracı girmemiş ve yanıt değilse "devam satırı".
  function regroup(box) {
    if (!box) return;
    let previous = null;
    Array.from(box.children).forEach((node) => {
      if (!node.classList.contains("msg") || !node.dataset.author) {
        previous = null;
        return;
      }
      const ts = Number(node.dataset.ts) || 0;
      const continued = Boolean(previous) && previous.dataset.author === node.dataset.author
        && !node.dataset.reply && ts && Math.abs(ts - (Number(previous.dataset.ts) || 0)) <= GROUP_MS;
      node.classList.toggle("is-continued", continued);
      previous = node;
    });
  }

  function tagRow(row, author, at) {
    row.dataset.author = author;
    const date = parse(at);
    row.dataset.ts = date ? String(date.getTime()) : "";
    const gutter = el("time", "msg-gutter-time", clock(at));
    gutter.setAttribute("aria-hidden", "true");
    row.prepend(gutter);
  }

  // ---- Simgeler (satır içi SVG; emoji/metin glifleri yerine tutarlı, keskin çizgiler) ----
  const ICONS = {
    reply: '<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
    pin: '<line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/>',
    edit: '<path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
    react: '<path d="M22 11v1a10 10 0 1 1-9-10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" x2="9.01" y1="9" y2="9"/><line x1="15" x2="15.01" y1="9" y2="9"/><path d="M16 5h6"/><path d="M19 2v6"/>',
    more: '<circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/><circle cx="5" cy="12" r="1.2"/>',
    plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  };

  function icon(name) {
    const node = el("span", "msg-ico");
    node.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || "") + "</svg>";
    return node;
  }

  function haptic(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms || 8); } catch (error) { /* desteklenmiyor */ }
  }

  // ---- Emoji seçici: kategori sekmeleri, "son kullanılan" sekmesi, ızgara ----
  const EMOJI_GROUPS = [
    ["Yüzler", "🙂", ["😀", "😃", "😄", "😁", "😆", "😅", "🤣", "😂", "🙂", "😉", "😊", "😇", "🥰", "😍", "🤩", "😘", "😋", "😛", "😜", "🤪", "🤔", "🤨", "😐", "😶", "🙄", "😏", "😴", "🤤", "😮", "😲", "😳", "🥺", "😢", "😭", "😤", "😡", "🤯", "😱", "🥵", "🥶", "🤗", "🫡", "😎", "🤓", "🥳", "🫠", "🤭", "🙃"]],
    ["Eller", "👍", ["👍", "👎", "👌", "✌️", "🤞", "🤟", "🤘", "🤙", "👈", "👉", "👆", "👇", "☝️", "✋", "🖐️", "👋", "🤝", "🙏", "👏", "🙌", "👐", "🤲", "💪", "🫶", "🫰", "✍️", "🤌", "🫵", "👀", "🧠"]],
    ["Kalpler", "❤️", ["❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "🤎", "💔", "❤️‍🔥", "💖", "💗", "💓", "💞", "💕", "💘", "💝", "💟", "💯", "💢", "💥", "✨", "⭐", "🌟", "🔥", "⚡", "☀️", "🌈", "💫"]],
    ["Kutlama", "🎉", ["🎉", "🎊", "🥂", "🍾", "🎁", "🏆", "🥇", "🥈", "🥉", "🎯", "🎮", "🎲", "🎵", "🎶", "🎤", "🎧", "🍕", "🍔", "🍟", "🌮", "🍿", "🍩", "🍰", "☕", "🍺", "🍷", "🍀", "🌹", "🌸", "🎂"]],
    ["Semboller", "✅", ["✅", "❌", "⚠️", "❓", "❗", "💬", "💡", "📌", "📎", "🔔", "🔒", "🔑", "🚀", "🛠️", "📈", "📉", "💰", "💸", "📅", "⏰", "🧪", "🔍", "📣", "🆗", "🆕", "🔝", "➕", "➖", "♻️", "🏁"]],
  ];
  const RECENT_KEY = "bcd-recent-emoji";

  function recentEmoji() {
    try {
      const list = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      return Array.isArray(list) ? list.filter((item) => typeof item === "string").slice(0, 16) : [];
    } catch (error) { return []; }
  }

  function rememberEmoji(emoji) {
    try {
      const list = [emoji].concat(recentEmoji().filter((item) => item !== emoji)).slice(0, 16);
      localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    } catch (error) { /* depolama kapalı */ }
  }

  function buildPicker(onPick) {
    const panel = el("div", "msg-picker");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Tepki seç");
    const tabs = el("div", "msg-picker-tabs");
    const scroller = el("div", "msg-picker-scroll");
    const groups = [];
    const recent = recentEmoji();
    if (recent.length) groups.push(["Son kullanılan", "🕘", recent]);
    EMOJI_GROUPS.forEach((group) => groups.push(group));
    const sections = [];
    groups.forEach(([name, glyph, list], index) => {
      const section = el("section", "msg-picker-section");
      section.dataset.group = name;
      section.append(el("h4", "msg-picker-title", name));
      const grid = el("div", "msg-picker-grid");
      list.forEach((emoji) => {
        const choice = el("button", "msg-picker-emoji", emoji);
        choice.type = "button";
        choice.title = emoji;
        choice.setAttribute("aria-label", emoji + " tepkisi");
        choice.addEventListener("click", (event) => {
          event.stopPropagation();
          rememberEmoji(emoji);
          haptic(10);
          onPick(emoji);
        });
        grid.append(choice);
      });
      section.append(grid);
      scroller.append(section);
      sections.push(section);
      const tab = el("button", "msg-picker-tab" + (index === 0 ? " is-on" : ""), glyph);
      tab.type = "button";
      tab.title = name;
      tab.setAttribute("aria-label", name);
      tab.addEventListener("click", (event) => {
        event.stopPropagation();
        scroller.scrollTo({ top: section.offsetTop - scroller.offsetTop, behavior: "smooth" });
      });
      tabs.append(tab);
    });
    // Kaydırdıkça aktif sekme güncellenir.
    scroller.addEventListener("scroll", () => {
      let active = 0;
      sections.forEach((section, index) => { if (section.offsetTop - scroller.offsetTop - 8 <= scroller.scrollTop) active = index; });
      Array.from(tabs.children).forEach((tab, index) => tab.classList.toggle("is-on", index === active));
    }, { passive: true });
    panel.append(tabs, scroller);
    return panel;
  }

  let openPicker = null;
  function closePicker() {
    if (openPicker) openPicker.remove();
    openPicker = null;
  }
  document.addEventListener("pointerdown", (event) => {
    if (openPicker && !openPicker.contains(event.target) && !event.target.closest("[data-picker-anchor]")) closePicker();
  }, true);

  // Masaüstü: bağlantı elemanının yanında açılan, ekran kenarına sığdırılan seçici.
  function showPicker(anchor, onPick) {
    closePicker();
    const picker = buildPicker((emoji) => { closePicker(); onPick(emoji); });
    picker.classList.add("is-popover");
    document.body.append(picker);
    const rect = anchor.getBoundingClientRect();
    const width = picker.offsetWidth;
    picker.style.left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)) + "px";
    const top = rect.bottom + 8;
    picker.style.top = (top + picker.offsetHeight > window.innerHeight - 8 ? Math.max(8, rect.top - picker.offsetHeight - 8) : top) + "px";
    openPicker = picker;
    return picker;
  }

  // ---- Tepki şeridi: şık haplar + sonda "+" ----
  function reactionBar(reactions, mine, onToggle) {
    const entries = Object.entries(reactions || {}).filter(([, people]) => Array.isArray(people) && people.length);
    if (!entries.length) return null;
    const bar = el("div", "msg-reactions");
    entries.forEach(([emoji, people]) => {
      const pressed = people.some((person) => String(person).toLocaleLowerCase("tr") === mine);
      const button = el("button", "msg-reaction" + (pressed ? " is-mine" : ""));
      button.type = "button";
      button.setAttribute("aria-pressed", pressed ? "true" : "false");
      button.title = people.map((person) => (String(person).startsWith("~") ? String(person).slice(1) : "@" + person)).join(", ");
      button.append(el("span", "msg-reaction-emoji", emoji), el("span", "msg-reaction-count", String(people.length)));
      button.addEventListener("click", () => {
        button.classList.add("is-pop");
        haptic(8);
        onToggle(emoji);
      });
      bar.append(button);
    });
    const add = el("button", "msg-reaction msg-reaction-add");
    add.type = "button";
    add.dataset.pickerAnchor = "1";
    add.title = "Tepki ekle";
    add.setAttribute("aria-label", "Tepki ekle");
    add.append(icon("react"));
    add.addEventListener("click", (event) => {
      event.stopPropagation();
      if (openPicker) { closePicker(); return; }
      showPicker(add, onToggle);
    });
    bar.append(add);
    return bar;
  }

  // ---- Mobil alt sayfa (bottom sheet): hızlı tepkiler + aksiyon listesi ----
  let sheet = null;
  function closeSheet() {
    if (!sheet) return;
    const current = sheet;
    sheet = null;
    current.classList.add("is-out");
    document.body.classList.remove("has-msg-sheet");
    setTimeout(() => current.remove(), 220);
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { closePicker(); closeSheet(); }
  });

  function actionList(options) {
    const items = [];
    if (options.onReply) items.push(["reply", "Yanıtla", "", options.onReply]);
    if (options.onPin) items.push(["pin", "Sabitle / kaldır", "", options.onPin]);
    if (options.onEdit) items.push(["edit", "Düzenle", "", options.onEdit]);
    if (options.onCopy) items.push(["copy", "Metni kopyala", "", options.onCopy]);
    if (options.onDelete) items.push(["trash", "Sil", "is-danger", options.onDelete]);
    return items;
  }

  function openSheet(options, row) {
    closePicker();
    closeSheet();
    haptic(12);
    const backdrop = el("div", "msg-sheet-backdrop");
    const panel = el("div", "msg-sheet");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Mesaj işlemleri");
    const handle = el("div", "msg-sheet-handle");
    handle.append(el("span"));
    panel.append(handle);
    const textNode = row && row.querySelector(".msg-text");
    const snippet = textNode ? textNode.textContent.trim().slice(0, 110) : "";
    const author = row && row.dataset.author ? row.dataset.author.replace(/^(u|p|agent):/, "") : "";
    if (snippet || author) {
      const preview = el("div", "msg-sheet-preview");
      if (author) preview.append(el("strong", "", author));
      if (snippet) preview.append(el("span", "", snippet));
      panel.append(preview);
    }
    if (options.onReact) {
      const react = el("div", "msg-sheet-react");
      QUICK.forEach((emoji) => {
        const button = el("button", "msg-sheet-emoji", emoji);
        button.type = "button";
        button.setAttribute("aria-label", emoji + " tepkisi ver");
        button.addEventListener("click", () => { rememberEmoji(emoji); closeSheet(); options.onReact(emoji); });
        react.append(button);
      });
      const more = el("button", "msg-sheet-emoji is-more");
      more.type = "button";
      more.setAttribute("aria-label", "Daha fazla tepki");
      more.append(icon("plus"));
      let expanded = null;
      more.addEventListener("click", () => {
        if (expanded) { expanded.remove(); expanded = null; more.classList.remove("is-on"); return; }
        more.classList.add("is-on");
        expanded = buildPicker((emoji) => { closeSheet(); options.onReact(emoji); });
        expanded.classList.add("is-inline");
        react.after(expanded);
      });
      react.append(more);
      panel.append(react);
    }
    const actions = actionList(options);
    if (actions.length) {
      const list = el("div", "msg-sheet-actions");
      actions.forEach(([name, label, cls, handler]) => {
        const button = el("button", "msg-sheet-action" + (cls ? " " + cls : ""));
        button.type = "button";
        button.append(icon(name), el("span", "", label));
        button.addEventListener("click", () => { closeSheet(); setTimeout(() => handler(button), 60); });
        list.append(button);
      });
      panel.append(list);
    }
    backdrop.append(panel);
    backdrop.addEventListener("pointerdown", (event) => { if (event.target === backdrop) closeSheet(); });
    // Tutamaçtan aşağı sürükleyerek kapat.
    let startY = null;
    handle.addEventListener("pointerdown", (event) => { startY = event.clientY; handle.setPointerCapture(event.pointerId); panel.style.transition = "none"; });
    handle.addEventListener("pointermove", (event) => {
      if (startY === null) return;
      panel.style.transform = "translateY(" + Math.max(0, event.clientY - startY) + "px)";
    });
    const release = (event) => {
      if (startY === null) return;
      const delta = event.clientY - startY;
      startY = null;
      panel.style.transition = "";
      if (delta > 90) closeSheet();
      else panel.style.transform = "";
    };
    handle.addEventListener("pointerup", release);
    handle.addEventListener("pointercancel", release);
    document.body.append(backdrop);
    document.body.classList.add("has-msg-sheet");
    sheet = backdrop;
    requestAnimationFrame(() => backdrop.classList.add("is-in"));
  }

  // ---- Hızlı aksiyon çubuğu ----
  // options: { onReact, onReply, onEdit, onDelete, onCopy, onPin }; olmayan aksiyonun butonu çıkmaz.
  // Masaüstü: fareyle üzerine gelince beliren cam hap çubuk. Dokunmatik: satırın köşesinde "⋯" düğmesi, uzun basma
  // ya da sağa kaydırma (yanıtla) → alt sayfa.
  function actionBar(options) {
    const bar = el("div", "msg-actions");
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Mesaj aksiyonları");
    bar._options = options;
    const pill = el("div", "msg-actions-pill");
    const sep = () => pill.append(el("span", "msg-actions-sep"));
    if (options.onReact) {
      const reactGroup = el("div", "msg-actions-group is-react");
      QUICK.forEach((emoji) => {
        const button = el("button", "msg-action is-emoji");
        button.type = "button";
        button.dataset.tip = emoji;
        button.setAttribute("aria-label", emoji + " tepkisi ver");
        button.append(el("span", "msg-action-ico", emoji));
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          rememberEmoji(emoji);
          options.onReact(emoji);
        });
        reactGroup.append(button);
      });
      const more = el("button", "msg-action msg-action-more");
      more.type = "button";
      more.dataset.pickerAnchor = "1";
      more.dataset.tip = "Tüm tepkiler";
      more.setAttribute("aria-label", "Tepki ekle");
      more.append(icon("react"));
      more.addEventListener("click", (event) => {
        event.stopPropagation();
        if (openPicker) { closePicker(); return; }
        showPicker(more, options.onReact);
      });
      reactGroup.append(more);
      pill.append(reactGroup);
    }
    const actions = actionList(options);
    if (options.onReact && actions.length) sep();
    if (actions.length) {
      const ops = el("div", "msg-actions-group is-ops");
      actions.forEach(([name, label, cls, handler]) => {
        const button = el("button", "msg-action is-op" + (cls ? " " + cls : ""));
        button.type = "button";
        button.dataset.tip = label;
        button.setAttribute("aria-label", label);
        button.append(icon(name));
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          handler(button);
        });
        ops.append(button);
      });
      pill.append(ops);
    }
    bar.append(pill);
    const touch = el("button", "msg-more-touch");
    touch.type = "button";
    touch.setAttribute("aria-label", "Mesaj işlemleri");
    touch.append(icon("more"));
    touch.addEventListener("click", (event) => {
      event.stopPropagation();
      openSheet(options, bar.closest(".msg"));
    });
    bar.append(touch);
    return bar;
  }

  // ---- Dokunmatik hareketler: uzun bas → alt sayfa, sağa kaydır → yanıtla ----
  (function touchGestures() {
    let state = null;
    const optionsOf = (row) => {
      const bar = row && Array.from(row.children).find((node) => node.classList && node.classList.contains("msg-actions"));
      return bar && bar._options ? bar._options : null;
    };
    const reset = () => {
      if (!state) return;
      clearTimeout(state.timer);
      if (state.row) { state.row.classList.remove("is-swiping", "is-swipe-ready"); state.row.style.removeProperty("--swipe"); }
      state = null;
    };
    document.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "touch" || sheet) return;
      if (event.target.closest("a, button, input, textarea, video, audio, .msg-edit, .msg-picker, .msg-embed")) return;
      const row = event.target.closest(".channel-log .msg, .msg");
      const options = row && optionsOf(row);
      if (!options) return;
      state = { row, options, x: event.clientX, y: event.clientY, dx: 0, swiping: false, fired: false };
      state.timer = setTimeout(() => {
        if (!state || state.swiping) return;
        state.fired = true;
        openSheet(options, row);
      }, 480);
    }, { passive: true });
    document.addEventListener("pointermove", (event) => {
      if (!state || state.fired) return;
      const dx = event.clientX - state.x;
      const dy = event.clientY - state.y;
      if (!state.swiping && (Math.abs(dy) > 10 || (dx < -10))) { reset(); return; }
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) clearTimeout(state.timer);
      if (dx > 14 && Math.abs(dy) < 24 && state.options.onReply) {
        state.swiping = true;
        state.dx = Math.min(dx, 96);
        state.row.classList.add("is-swiping");
        state.row.style.setProperty("--swipe", state.dx + "px");
        const ready = state.dx >= 64;
        if (ready !== state.row.classList.contains("is-swipe-ready")) {
          state.row.classList.toggle("is-swipe-ready", ready);
          if (ready) haptic(10);
        }
      }
    }, { passive: true });
    const finish = () => {
      if (!state) return;
      const fire = state.swiping && state.dx >= 64 && state.options.onReply;
      const options = state.options;
      reset();
      if (fire) options.onReply();
    };
    document.addEventListener("pointerup", finish, { passive: true });
    document.addEventListener("pointercancel", reset, { passive: true });
    // Uzun basışta tarayıcının bağlam menüsü / metin seçimi alt sayfayla çakışmasın.
    document.addEventListener("contextmenu", (event) => {
      if (event.target.closest && event.target.closest(".msg") && window.matchMedia("(hover: none)").matches) event.preventDefault();
    });
  })();

  // Satır içi düzenleme: Enter kaydeder, Esc vazgeçer, Shift+Enter yeni satır.
  function editInline(row, textNode, current, onSave) {
    if (row.querySelector(".msg-edit")) return;
    const box = el("div", "msg-edit");
    const input = el("textarea", "msg-edit-input");
    input.value = current;
    input.rows = Math.min(8, Math.max(1, String(current).split("\n").length));
    const help = el("small", "msg-edit-help", "Kaydetmek için Enter · vazgeçmek için Esc");
    box.append(input, help);
    if (textNode) textNode.hidden = true;
    (textNode ? textNode.parentNode : row).insertBefore(box, textNode ? textNode.nextSibling : null);
    row.classList.add("is-editing");
    const finish = () => {
      box.remove();
      if (textNode) textNode.hidden = false;
      row.classList.remove("is-editing");
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish();
      } else if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        const value = input.value.trim();
        finish();
        if (value && value !== String(current).trim()) onSave(value);
      }
    });
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  // Pano: önce Clipboard API, izin/ortam yoksa gizli textarea + execCommand yedeği. true/false döner.
  async function copyText(text) {
    const value = String(text == null ? "" : text);
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch (error) { /* izin yok: yedeğe geç */ }
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (error) { ok = false; }
    area.remove();
    return ok;
  }

  async function copy(text, message) {
    const ok = await copyText(text);
    if (window.bcdToast) window.bcdToast(ok ? (message || "Mesaj kopyalandı.") : "Kopyalanamadı.", ok ? "success" : "error");
    return ok;
  }

  // ---- Mesaj sağ tık menüsü (kanal + DM ortak) ----
  // o: { row, text, link, onEdit, onDelete }. Seçili metin varsa yalnız o kopyalanır, yoksa mesajın tamamı.
  let ctxMenu = null;
  function closeContextMenu() {
    if (ctxMenu) ctxMenu.remove();
    ctxMenu = null;
  }
  document.addEventListener("pointerdown", (event) => {
    if (ctxMenu && !ctxMenu.contains(event.target)) closeContextMenu();
  }, true);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeContextMenu(); });
  window.addEventListener("scroll", closeContextMenu, true);
  window.addEventListener("resize", closeContextMenu);
  window.addEventListener("blur", closeContextMenu);

  function contextMenu(event, o) {
    event.preventDefault();
    event.stopPropagation();
    closeContextMenu();
    const selection = window.getSelection ? window.getSelection() : null;
    const picked = selection && !selection.isCollapsed && o.row && o.row.contains(selection.anchorNode) ? selection.toString() : "";
    const menu = el("div", "msg-ctx-menu");
    menu.setAttribute("role", "menu");
    const add = (label, handler, extra) => {
      const button = el("button", extra || "", label);
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.addEventListener("click", () => { closeContextMenu(); handler(); });
      menu.append(button);
    };
    if (o.text || picked) add("Metni Kopyala", () => copy(picked || o.text, picked ? "Seçili metin kopyalandı." : "Mesaj kopyalandı."));
    if (o.link) add("Mesaj Bağlantısını Kopyala", () => copy(o.link, "Mesaj bağlantısı kopyalandı."));
    if (o.onEdit) add("Düzenle", o.onEdit);
    if (o.onDelete) add("Sil", o.onDelete, "is-danger");
    if (!menu.children.length) return;
    document.body.appendChild(menu);
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1;
    const width = menu.offsetWidth || 200;
    const height = menu.offsetHeight || 40;
    menu.style.left = Math.max(8, Math.min(event.clientX / z, window.innerWidth / z - width - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(event.clientY / z, window.innerHeight / z - height - 8)) + "px";
    ctxMenu = menu;
  }

  window.bcdChat = { GROUP_MS, clock, dayLabel, stamp, regroup, tagRow, reactionBar, actionBar, editInline, copy, copyText, contextMenu, el, showPicker, openSheet };
})();
