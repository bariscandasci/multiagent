(function () {
  // Kanal ve DM akışının ortak parçaları: ardışık mesaj gruplama, saat etiketleri, tarih ayıracı,
  // tepki çubuğu, hızlı aksiyon çubuğu (tepki / yanıtla / düzenle / kopyala / sil) ve satır içi düzenleme.
  const GROUP_MS = 5 * 60 * 1000;
  const QUICK = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
  const PICKER = [
    "👍", "❤️", "😂", "😮", "😢", "😡", "🔥", "🎉", "👏", "🙏", "👀", "✅",
    "💯", "🤔", "😍", "🚀", "🤣", "😊", "🥰", "😎", "🤝", "💪", "✨", "⭐",
    "👎", "💔", "😴", "😤", "🙌", "🫡", "🤗", "😜",
  ];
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
      button.addEventListener("click", () => onToggle(emoji));
      bar.append(button);
    });
    return bar;
  }

  let openPicker = null;
  function closePicker() {
    if (openPicker) openPicker.remove();
    openPicker = null;
  }
  document.addEventListener("pointerdown", (event) => {
    if (openPicker && !openPicker.contains(event.target) && !event.target.closest(".msg-action-more")) closePicker();
  }, true);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closePicker(); });

  // options: { onReact, onReply, onEdit, onDelete, onCopy, onPin }; olmayan aksiyonun butonu çıkmaz.
  function actionBar(options) {
    const bar = el("div", "msg-actions");
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Mesaj aksiyonları");
    const sep = () => bar.append(el("span", "msg-actions-sep"));
    if (options.onReact) {
      const reactGroup = el("div", "msg-actions-group is-react");
      QUICK.forEach((emoji) => {
        const button = el("button", "msg-action is-emoji");
        button.type = "button";
        button.title = emoji + " tepkisi";
        button.setAttribute("aria-label", emoji + " tepkisi ver");
        button.append(el("span", "msg-action-ico", emoji));
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          options.onReact(emoji);
        });
        reactGroup.append(button);
      });
      const more = el("button", "msg-action msg-action-more");
      more.type = "button";
      more.title = "Daha fazla tepki";
      more.setAttribute("aria-label", "Tepki ekle");
      more.append(el("span", "msg-action-ico is-more", "＋"));
      more.addEventListener("click", (event) => {
        event.stopPropagation();
        if (openPicker) { closePicker(); return; }
        const picker = el("div", "msg-picker");
        picker.setAttribute("role", "menu");
        picker.append(el("div", "msg-picker-head", "Tepki seç"));
        const grid = el("div", "msg-picker-grid");
        PICKER.forEach((emoji) => {
          const choice = el("button", "msg-picker-emoji", emoji);
          choice.type = "button";
          choice.setAttribute("role", "menuitem");
          choice.title = emoji;
          choice.addEventListener("click", () => {
            closePicker();
            options.onReact(emoji);
          });
          grid.append(choice);
        });
        picker.append(grid);
        document.body.append(picker);
        const rect = more.getBoundingClientRect();
        const width = picker.offsetWidth;
        picker.style.left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)) + "px";
        const top = rect.bottom + 6;
        picker.style.top = (top + picker.offsetHeight > window.innerHeight - 8 ? rect.top - picker.offsetHeight - 6 : top) + "px";
        openPicker = picker;
      });
      reactGroup.append(more);
      bar.append(reactGroup);
    }
    const hasOps = options.onReply || options.onPin || options.onEdit || options.onCopy || options.onDelete;
    if (options.onReact && hasOps) sep();
    if (hasOps) {
      const ops = el("div", "msg-actions-group is-ops");
      const addOp = (label, title, cls, handler) => {
        const button = el("button", "msg-action" + (cls ? " " + cls : ""));
        button.type = "button";
        button.title = title;
        button.setAttribute("aria-label", title);
        button.append(el("span", "msg-action-ico", label));
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          handler(button);
        });
        ops.append(button);
      };
      if (options.onReply) addOp("↩", "Yanıtla", "is-reply", options.onReply);
      if (options.onPin) addOp("📌", "Mesajı sabitle / kaldır", "", options.onPin);
      if (options.onEdit) addOp("✎", "Düzenle", "", options.onEdit);
      if (options.onCopy) addOp("⧉", "Metni kopyala", "", options.onCopy);
      if (options.onDelete) addOp("🗑", "Mesajı sil", "is-danger", options.onDelete);
      bar.append(ops);
    }
    return bar;
  }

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

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      if (window.bcdToast) window.bcdToast("Mesaj kopyalandı.");
    } catch (error) {
      /* pano izni yok */
    }
  }

  window.bcdChat = { GROUP_MS, clock, dayLabel, stamp, regroup, tagRow, reactionBar, actionBar, editInline, copy, el };
})();
