(function () {
  // Akış & Keşfet: Discord tarzı 3 sütunlu görünüm.
  const TOPIC_ITEMS = (window.bcdTopics && window.bcdTopics.PRIMARY
    ? window.bcdTopics.PRIMARY
    : ["Futbol", "Basketbol", "Voleybol", "CS2", "LoL", "Oyun", "Müzik", "Dizi & Film", "Araba", "Teknoloji", "Mizah", "Hayvanlar"]
  ).map((id) => ({ id }));
  const TOPICS = TOPIC_ITEMS.map((t) => t.id);

  function topicBadge(id, opts) {
    if (window.bcdTopics && window.bcdTopics.badge) return window.bcdTopics.badge(id, opts);
    const fallback = el("span", "topic-badge", id);
    return fallback;
  }
  const state = {
    tab: "all",
    sort: "new",
    topic: "",
    mediaKind: "",
    posts: [],
    suggestions: { users: [], servers: [], topics: TOPICS },
    panel: "feed",
    newestSeen: "",
    pendingNew: 0,
    me: "",
    composerTopic: "",
  };
  let pollTimer = 0;
  let mediaAttachment = "";
  let mediaKind = "";
  let scheduledAt = 0;
  let scheduleTimer = 0;
  let pickerMode = "";

  const FEED_GIF_CATS = [
    { id: "popular", label: "Popüler GIF'ler", cover: "", icon: true },
    { id: "love", label: "love", cover: "https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif" },
    { id: "happy", label: "happy", cover: "https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif" },
    { id: "cry", label: "cry", cover: "https://media.giphy.com/media/ROF8OQvDmxylW/giphy.gif" },
    { id: "yes", label: "yes", cover: "https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif" },
    { id: "no", label: "no", cover: "https://media.giphy.com/media/26u4cqiYI30juCOGY/giphy.gif" },
    { id: "lol", label: "lol", cover: "https://media.giphy.com/media/ICOgUNjpvO0PC/giphy.gif" },
    { id: "excited", label: "excited", cover: "https://media.giphy.com/media/g9582DMo3hpiuCRv18/giphy.gif" },
  ];
  const FEED_GIFS = [
    { cat: "popular", label: "Alkış", url: "https://media.giphy.com/media/3oEjI6SIIHBdRxXI40/giphy.gif" },
    { cat: "popular", label: "Evet", url: "https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif" },
    { cat: "popular", label: "Hayır", url: "https://media.giphy.com/media/26u4cqiYI30juCOGY/giphy.gif" },
    { cat: "popular", label: "Kedi", url: "https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif" },
    { cat: "love", label: "Kalp", url: "https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif" },
    { cat: "love", label: "Sevgi", url: "https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif" },
    { cat: "happy", label: "Mutlu", url: "https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif" },
    { cat: "happy", label: "Kahve", url: "https://media.giphy.com/media/ICOgUNjpvO0PC/giphy.gif" },
    { cat: "cry", label: "Ağla", url: "https://media.giphy.com/media/ROF8OQvDmxylW/giphy.gif" },
    { cat: "yes", label: "Onay", url: "https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif" },
    { cat: "no", label: "Red", url: "https://media.giphy.com/media/26u4cqiYI30juCOGY/giphy.gif" },
    { cat: "lol", label: "Gül", url: "https://media.giphy.com/media/ICOgUNjpvO0PC/giphy.gif" },
    { cat: "excited", label: "Kutla", url: "https://media.giphy.com/media/g9582DMo3hpiuCRv18/giphy.gif" },
    { cat: "excited", label: "Çalış", url: "https://media.giphy.com/media/xT9IgzoKnwFNmISR8I/giphy.gif" },
  ];
  const FEED_EMOJI = {
    Kisiler: ["😀", "😁", "😂", "🤣", "😊", "😇", "🙂", "😉", "😍", "🥰", "😘", "😗", "😜", "🤪", "🤨", "🧐", "🤓", "😎", "🤩", "🥳", "😏", "😒", "😞", "😔", "😟", "😕", "🙁", "☹️", "😣", "😖", "😫", "😩", "🥺", "😢", "😭", "😤", "😠", "😡", "🤬", "🤯", "😳", "🥵", "🥶", "😱", "😨", "😰", "😥", "😓", "🤗", "🤔", "🤭", "🤫", "🤥", "😶", "😐", "😑", "😬", "🙄", "😯", "😦", "😧", "😮", "😲", "🥱", "😴", "🤤", "😪", "😵", "🤐", "🥴", "🤢", "🤮", "🤧", "😷", "🤒", "🤕"],
    Jestler: ["👍", "👎", "👏", "🙌", "👐", "🤲", "🤝", "🙏", "✍️", "💅", "🤳", "💪", "🦾", "🦵", "🦶", "👂", "👃", "🧠", "👀", "👁️", "👅", "👄", "💋", "💘", "💝", "💖", "💗", "💓", "💞", "💕", "💟", "❣️", "💔", "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "🤎", "💯", "💢", "💥", "💫", "💦", "💨"],
    Yiyecek: ["🍏", "🍎", "🍐", "🍊", "🍋", "🍌", "🍉", "🍇", "🍓", "🫐", "🍈", "🍒", "🍑", "🥭", "🍍", "🥥", "🥝", "🍅", "🍆", "🥑", "🥦", "🥬", "🥒", "🌶️", "🌽", "🥕", "🧄", "🧅", "🥔", "🍠", "🥐", "🥯", "🍞", "🥖", "🥨", "🧀", "🥚", "🍳", "🧈", "🥞", "🧇", "🥓", "🥩", "🍗", "🍖", "🦴", "🌭", "🍔", "🍟", "🍕", "🫓", "🥪", "🥙", "🧆", "🌮", "🌯", "🥗", "🥘", "🥫", "🍝", "🍜", "🍲", "🍛", "🍣", "🍱", "🥟", "🦪", "🍤", "🍙", "🍚", "🍘", "🍥", "🥠", "🥮", "🍢", "🍡", "🍧", "🍨", "🍦", "🥧", "🧁", "🍰", "🎂", "🍮", "🍭", "🍬", "🍫", "🍿", "🍩", "🍪", "🌰", "🥜", "🍯", "🥛", "🍼", "☕", "🫖", "🍵", "🧃", "🥤", "🧋", "🍶", "🍺", "🍻", "🥂", "🍷", "🥃", "🍸", "🍹", "🧉", "🍾", "🧊"],
    Aktivite: ["⚽", "🏀", "🏈", "⚾", "🥎", "🎾", "🏐", "🏉", "🥏", "🎱", "🪀", "🏓", "🏸", "🏒", "🏑", "🥍", "🏏", "🪃", "🥅", "⛳", "🪁", "🏹", "🎣", "🤿", "🥊", "🥋", "🎽", "🛹", "🛼", "🛷", "⛸️", "🥌", "🎿", "⛷️", "🏂", "🪂", "🏋️", "🤼", "🤸", "⛹️", "🤺", "🤾", "🏌️", "🏇", "🧘", "🏄", "🏊", "🤽", "🚣", "🧗", "🚵", "🚴", "🏆", "🥇", "🥈", "🥉", "🏅", "🎖️", "🏵️", "🎗️", "🎫", "🎟️", "🎪", "🤹", "🎭", "🩰", "🎨", "🎬", "🎤", "🎧", "🎼", "🎹", "🥁", "🎷", "🎺", "🎸", "🪕", "🎻", "🎲", "♟️", "🎯", "🎳", "🎮", "🎰", "🧩"],
    Seyahat: ["🚗", "🚕", "🚙", "🚌", "🚎", "🏎️", "🚓", "🚑", "🚒", "🚐", "🛻", "🚚", "🚛", "🚜", "🦯", "🦽", "🦼", "🛴", "🚲", "🛵", "🏍️", "🛺", "🚨", "🚔", "🚍", "🚘", "🚖", "🚡", "🚠", "🚟", "🚃", "🚋", "🚞", "🚝", "🚄", "🚅", "🚈", "🚂", "🚆", "🚇", "🚊", "🚉", "✈️", "🛫", "🛬", "🛩️", "💺", "🛰️", "🚀", "🛸", "🚁", "🛶", "⛵", "🚤", "🛥️", "🛳️", "⛴️", "🚢", "⚓", "🪝", "⛽", "🚧", "🚦", "🚥", "🚏", "🗺️", "🗿", "🗽", "🗼", "🏰", "🏯", "🏟️", "🎡", "🎢", "🎠", "⛲", "⛱️", "🏖️", "🏝️", "🏜️", "🌋", "⛰️", "🏔️", "🗻", "🏕️", "⛺", "🏠", "🏡", "🏢", "🏣", "🏤", "🏥", "🏦", "🏨", "🏩", "🏪", "🏫", "🏬", "🏭", "💒", "⛪", "🕌", "🛕", "🕍", "⛩️", "🕋"],
    Nesneler: ["⌚", "📱", "📲", "💻", "⌨️", "🖥️", "🖨️", "🖱️", "🖲️", "🕹️", "🗜️", "💽", "💾", "💿", "📀", "📼", "📷", "📸", "📹", "🎥", "📽️", "🎞️", "📞", "☎️", "📟", "📠", "📺", "📻", "🎙️", "🎚️", "🎛️", "🧭", "⏱️", "⏲️", "⏰", "🕰️", "⌛", "⏳", "📡", "🔋", "🔌", "💡", "🔦", "🕯️", "🪔", "🧯", "🛢️", "💸", "💵", "💴", "💶", "💷", "🪙", "💰", "💳", "💎", "⚖️", "🪜", "🧰", "🪛", "🔧", "🔨", "⚒️", "🛠️", "⛏️", "🪚", "🔩", "⚙️", "🪤", "🧱", "⛓️", "🧲", "🔫", "💣", "🧨", "🪓", "🔪", "🗡️", "⚔️", "🛡️", "🚬", "⚰️", "🪦", "⚱️", "🏺", "🔮", "📿", "🧿", "💈", "⚗️", "🔭", "🔬", "🕳️", "🩹", "🩺", "💊", "💉", "🩸", "🧬", "🦠", "🧫", "🧪", "🌡️", "🧹", "🪠", "🧺", "🧻", "🚽", "🚰", "🚿", "🛁", "🛀", "🧼", "🪥", "🪒", "🧽", "🪣", "🧴", "🛎️", "🔑", "🗝️", "🚪", "🪑", "🛋️", "🛏️", "🛌", "🧸", "🪆", "🖼️", "🪞", "🪟", "🛍️", "🛒", "🎁", "🎈", "🎏", "🎀", "🪄", "🪅", "🎊", "🎉", "🎎", "🏮", "🎐", "🧧", "✉️", "📩", "📨", "📧", "💌", "📥", "📤", "📦", "🏷️", "🪧", "📪", "📫", "📬", "📭", "📮", "📯", "📜", "📃", "📄", "📑", "🧾", "📊", "📈", "📉", "🗒️", "🗓️", "📆", "📅", "🗑️", "📇", "🗃️", "🗳️", "🗄️", "📋", "📁", "📂", "🗂️", "🗞️", "📰", "📓", "📔", "📒", "📕", "📗", "📘", "📙", "📚", "📖", "🔖", "🧷", "🔗", "📎", "🖇️", "📐", "📏", "🧮", "📌", "📍", "✂️", "🖊️", "🖋️", "✒️", "🖌️", "🖍️", "📝", "✏️", "🔍", "🔎", "🔏", "🔐", "🔒", "🔓"],
    Semboller: ["❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "🤎", "💔", "❣️", "💕", "💞", "💓", "💗", "💖", "💘", "💝", "💟", "☮️", "✝️", "☪️", "🕉️", "☸️", "✡️", "🔯", "🕎", "☯️", "☦️", "🛐", "⛎", "♈", "♉", "♊", "♋", "♌", "♍", "♎", "♏", "♐", "♑", "♒", "♓", "🆔", "⚛️", "🉑", "☢️", "☣️", "📴", "📳", "🈶", "🈚", "🈸", "🈺", "🈷️", "✴️", "🆚", "💮", "🉐", "㊙️", "㊗️", "🈴", "🈵", "🈹", "🈲", "🅰️", "🅱️", "🆎", "🆑", "🅾️", "🆘", "❌", "⭕", "🛑", "⛔", "📛", "🚫", "💯", "💢", "♨️", "🚷", "🚯", "🚳", "🚱", "🔞", "📵", "🚭", "❗", "❕", "❓", "❔", "‼️", "⁉️", "🔅", "🔆", "〽️", "⚠️", "🚸", "🔱", "⚜️", "🔰", "♻️", "✅", "🈯", "💹", "❇️", "✳️", "❎", "🌐", "💠", "Ⓜ️", "🌀", "💤", "🏧", "🚾", "♿", "🅿️", "🛗", "🈳", "🈂️", "🛂", "🛃", "🛄", "🛅", "🚹", "🚺", "🚼", "⚧️", "🚻", "🚮", "🎦", "📶", "🈁", "🔣", "ℹ️", "🔤", "🔡", "🔠", "🆖", "🆗", "🆙", "🆒", "🆕", "🆓", "0️⃣", "1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟", "🔢", "#️⃣", "*️⃣", "⏏️", "▶️", "⏸️", "⏯️", "⏹️", "⏺️", "⏭️", "⏮️", "⏩", "⏪", "⏫", "⏬", "◀️", "🔼", "🔽", "➡️", "⬅️", "⬆️", "⬇️", "↗️", "↘️", "↙️", "↖️", "↕️", "↔️", "↪️", "↩️", "⤴️", "⤵️", "🔀", "🔁", "🔂", "🔄", "🔃", "🎵", "🎶", "➕", "➖", "➗", "✖️", "♾️", "💲", "💱", "™️", "©️", "®️", "〰️", "➰", "➿", "🔚", "🔙", "🔛", "🔝", "🔜", "✔️", "☑️", "🔘", "🔴", "🟠", "🟡", "🟢", "🔵", "🟣", "⚫", "⚪", "🟤", "🔺", "🔻", "🔸", "🔹", "🔶", "🔷", "🔳", "🔲", "▪️", "▫️", "◾", "◽", "◼️", "◻️", "🟥", "🟧", "🟨", "🟩", "🟦", "🟪", "⬛", "⬜", "🟫", "🔈", "🔇", "🔉", "🔊", "🔔", "🔕", "📣", "📢", "👁️‍🗨️", "💬", "💭", "🗯️", "♠️", "♣️", "♥️", "♦️", "🃏", "🎴", "🀄"],
    Bayraklar: ["🏳️", "🏴", "🏁", "🚩", "🏳️‍🌈", "🏳️‍⚧️", "🇺🇳", "🇹🇷", "🇺🇸", "🇬🇧", "🇩🇪", "🇫🇷", "🇮🇹", "🇪🇸", "🇳🇱", "🇧🇪", "🇨🇭", "🇦🇹", "🇸🇪", "🇳🇴", "🇩🇰", "🇫🇮", "🇵🇱", "🇺🇦", "🇷🇺", "🇬🇷", "🇵🇹", "🇮🇪", "🇯🇵", "🇰🇷", "🇨🇳", "🇮🇳", "🇧🇷", "🇦🇷", "🇲🇽", "🇨🇦", "🇦🇺", "🇳🇿", "🇸🇦", "🇦🇪", "🇪🇬", "🇿🇦", "🇳🇬", "🇰🇪", "🇮🇱", "🇮🇷", "🇮🇶", "🇵🇰", "🇧🇩", "🇮🇩", "🇲🇾", "🇹🇭", "🇻🇳", "🇵🇭", "🇸🇬"],
  };
  const FEED_EMOJI_ICONS = {
    Kisiler: "😀",
    Jestler: "👍",
    Yiyecek: "🍩",
    Aktivite: "🎮",
    Seyahat: "🚌",
    Nesneler: "💡",
    Semboller: "❤️",
    Bayraklar: "🏳️",
  };
  const FEED_STATUS = ["☕ Mola", "🎧 Odak", "💼 İşte", "🎮 Oyunda", "📚 Çalışıyorum", "🌙 Çevrimdışı yakında"];

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (Array.isArray(text)) text.forEach((child) => { if (child) node.append(child); });
    else if (text instanceof Node) node.append(text);
    else if (text !== undefined) node.textContent = text;
    return node;
  }

  async function api(path, options) {
    const init = Object.assign({ credentials: "same-origin" }, options || {});
    if (init.body && typeof init.body !== "string" && !(init.body instanceof FormData)) {
      init.body = JSON.stringify(init.body);
      init.headers = Object.assign({ "content-type": "application/json" }, init.headers || {});
    }
    const response = await fetch(path, init);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.detail || "İşlem yapılamadı.");
    return body;
  }

  function toast(msg) {
    if (window.bcdToast) window.bcdToast(msg, "success");
  }

  function timeAgo(iso) {
    if (!iso) return "";
    const t = Date.parse(iso);
    if (!t) return iso;
    const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
    if (sec < 60) return "az önce";
    if (sec < 3600) return Math.floor(sec / 60) + " dk";
    if (sec < 86400) return Math.floor(sec / 3600) + " sa";
    return Math.floor(sec / 86400) + " g";
  }

  function formatCount(n) {
    const v = Number(n) || 0;
    if (v >= 10000) return Math.round(v / 1000) + "B";
    if (v >= 1000) return (v / 1000).toFixed(1).replace(/\.0$/, "") + "B";
    return String(v.toLocaleString("tr-TR"));
  }

  function openAuthorProfile(username) {
    const id = String(username || "").trim();
    if (!id) return;
    if (window.bcdProfileCard && window.bcdProfileCard.showCentered) {
      window.bcdProfileCard.showCentered(id);
    } else if (window.bcdProfileCard) {
      window.bcdProfileCard.showAt(id, window.innerWidth / 2, window.innerHeight / 2, { reopen: true, full: true });
    }
  }

  function avatarNode(person, clickable) {
    const face = el(clickable ? "button" : "span", "avatar feed-avatar" + (clickable ? " is-profile-link" : ""));
    if (clickable) {
      face.type = "button";
      face.title = "Profili görüntüle";
      face.setAttribute("aria-label", (person.name || person.username || "Profil") + " profili");
      face.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openAuthorProfile(person.username);
      });
    }
    if (window.bcdAvatar) window.bcdAvatar(face, { name: person.name || person.username, avatarUrl: person.avatar });
    else face.textContent = String(person.name || person.username || "?").charAt(0).toUpperCase();
    return face;
  }

  function setPanel(name) {
    state.panel = name;
    const primary = ["feed", "mine", "notes", "bots"];
    document.querySelectorAll(".feed-nav-item[data-feed-nav]").forEach((btn) => {
      btn.classList.toggle("is-on", primary.includes(name) && btn.dataset.feedNav === name);
    });
    document.querySelectorAll(".feed-tool[data-feed-nav]").forEach((btn) => {
      btn.classList.toggle("is-on", btn.dataset.feedNav === name);
    });
    const notes = document.getElementById("feed-notes-panel");
    const main = document.getElementById("feed-main-col");
    const side = document.querySelector(".feed-side");
    if (notes) notes.hidden = name !== "notes";
    if (main) main.hidden = name === "notes";
    if (side) side.hidden = name === "notes";
    if (name === "notes") loadNotes();
    if (name === "feed" || name === "mine") {
      state.tab = name === "mine" ? "mine" : "all";
      refresh();
    }
    if (name === "plus") {
      if (window.bcdOpenBoostModal) window.bcdOpenBoostModal();
      else toast("Takviye paneli açılamadı — bir topluluk seçili olmalı.");
      return;
    }
    if (name === "rank") {
      const rank = document.getElementById("week-rank");
      if (rank) rank.click();
      else toast("Sıralama paneli açılıyor…");
      return;
    }
    if (name === "communities" && window.showView) {
      window.showView("discover");
      if (window.bcdShowDiscoverTab) window.bcdShowDiscoverTab("communities");
      if (window.bcdLoadDiscover) window.bcdLoadDiscover();
    }
    if (name === "themes" && window.showView) {
      window.showView("discover");
      if (window.bcdShowDiscoverTab) window.bcdShowDiscoverTab("themes");
      if (window.bcdPaintThemes) window.bcdPaintThemes();
    }
    if (name === "bots" && window.showView) window.showView("bots");
  }

  function paintComposerTopics() {
    const wrap = document.getElementById("feed-topic-picker");
    if (!wrap) return;
    wrap.replaceChildren();
    TOPIC_ITEMS.slice(0, 8).forEach((topic) => {
      const on = state.composerTopic === topic.id;
      const btn = topicBadge(topic.id, {
        tag: "button",
        className: "feed-topic-chip topic-badge" + (on ? " is-on" : ""),
        size: 13,
      });
      btn.type = "button";
      btn.dataset.topic = topic.id;
      wrap.append(btn);
    });
  }

  function selectedComposerTopic() {
    return state.composerTopic || "";
  }

  function paintSideTopics() {
    const grid = document.getElementById("feed-topics-grid");
    if (!grid) return;
    grid.replaceChildren();
    TOPIC_ITEMS.slice(0, 12).forEach((topic) => {
      const btn = topicBadge(topic.id, {
        tag: "button",
        className: "feed-side-topic topic-badge" + (state.topic === topic.id ? " is-on" : ""),
        size: 15,
      });
      btn.type = "button";
      btn.dataset.topic = topic.id;
      grid.append(btn);
    });
  }

  function setFeedTopic(topicId) {
    const next = state.topic === topicId ? "" : String(topicId || "");
    state.topic = next;
    paintSideTopics();
    refresh();
  }

  function setComposerTopic(topicId) {
    state.composerTopic = state.composerTopic === topicId ? "" : String(topicId || "");
    paintComposerTopics();
  }

  function paintSuggestions() {
    const servers = document.getElementById("feed-suggested-servers");
    const users = document.getElementById("feed-suggested-users");
    if (servers) {
      servers.replaceChildren();
      (state.suggestions.servers || []).filter((server) => !server.example).forEach((server) => {
        const row = el("div", "feed-suggest-row");
        const icon = el("span", "feed-server-icon");
        if (server.icon && /^att-/.test(server.icon)) {
          const img = el("img");
          img.src = "/api/attachments/" + server.icon;
          img.alt = "";
          icon.append(img);
        } else {
          const guess = (window.bcdTopics && window.bcdTopics.guessTopicFromText)
            ? (window.bcdTopics.guessTopicFromText(server.name + " " + (server.category || "") + " " + (server.description || "")) || "Oyun")
            : "Oyun";
          const tone = window.bcdTopics && window.bcdTopics.toneOf ? window.bcdTopics.toneOf(guess) : null;
          if (tone) {
            icon.style.background = tone.bg;
            icon.style.color = tone.fg;
            icon.style.boxShadow = "inset 0 0 0 1px " + tone.ring;
          }
          icon.innerHTML = (window.bcdTopics && window.bcdTopics.iconHtml)
            ? window.bcdTopics.iconHtml(guess, 18)
            : String(server.name || "?").charAt(0).toUpperCase();
        }
        const meta = el("div", "feed-suggest-meta");
        const name = el("strong", "", server.name || "Topluluk");
        if (server.verified) name.append(el("em", "feed-verified", "✓"));
        meta.append(name);
        meta.append(el("span", "", formatCount(server.online || 0) + " / " + formatCount(server.members || 0)));
        const join = el("button", "feed-join-btn", server.joined ? "Açık" : "Katıl");
        join.type = "button";
        join.disabled = Boolean(server.joined || server.example);
        join.title = server.example ? "Örnek vitrin kartı" : "";
        join.addEventListener("click", async () => {
          if (server.example || !server.id) return toast("Bu bir örnek vitrin kartı.");
          try {
            if (server.joined) {
              if (window.bcdCommunities) await window.bcdCommunities.select(server.id);
              if (window.showView) window.showView("channels");
              return;
            }
            await api("/api/communities/" + encodeURIComponent(server.id) + "/join-public", { method: "POST" });
            toast(server.name + " topluluğuna katıldınız.");
            if (window.bcdCommunities) {
              await window.bcdCommunities.refresh();
              await window.bcdCommunities.select(server.id);
            }
            if (window.showView) window.showView("channels");
          } catch (error) {
            toast(error.message);
          }
        });
        row.append(icon, meta, join);
        servers.append(row);
      });
    }
    if (users) {
      users.replaceChildren();
      (state.suggestions.users || []).forEach((user) => {
        const row = el("div", "feed-suggest-row");
        row.append(avatarNode(user, true));
        const meta = el("button", "feed-suggest-meta is-profile-link");
        meta.type = "button";
        meta.title = "Profili görüntüle";
        meta.append(el("strong", "", user.name || user.username));
        meta.append(el("span", "", user.bio || user.title || "İçerik üreticisi"));
        meta.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          openAuthorProfile(user.username);
        });
        const follow = el("button", "feed-follow-btn" + (user.following ? " is-on" : ""), user.following ? "Takipte" : "+ Takip et");
        follow.type = "button";
        follow.addEventListener("click", async () => {
          try {
            if (user.following) {
              await api("/api/feed/follow/" + encodeURIComponent(user.username), { method: "DELETE" });
              user.following = false;
            } else {
              await api("/api/feed/follow/" + encodeURIComponent(user.username), { method: "POST" });
              user.following = true;
            }
            paintSuggestions();
            paintFeed();
          } catch (error) { toast(error.message); }
        });
        row.append(meta, follow);
        users.append(row);
      });
    }
  }

  function readSet(key) {
    try { return new Set(JSON.parse(localStorage.getItem(key) || "[]")); }
    catch (_) { return new Set(); }
  }

  function writeSet(key, set) {
    try { localStorage.setItem(key, JSON.stringify([...set])); } catch (_) {}
  }

  function isSaved(id) { return readSet("bcd.feed.saved").has(String(id || "")); }

  function mediaBlock(post) {
    if (!post.media_url) return null;
    if (post.media_kind === "video" || /\.(mp4|webm)(\?|$)/i.test(post.media_url)) {
      const video = el("video", "feed-media");
      video.src = post.media_url;
      video.controls = true;
      video.playsInline = true;
      return video;
    }
    const img = el("img", "feed-media");
    img.src = post.media_url;
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    return img;
  }

  function parsePoll(text) {
    const lines = String(text || "").split("\n");
    const idx = lines.findIndex((line) => /^\[anket\]$/i.test(line.trim()));
    if (idx < 0) return null;
    const options = lines.slice(idx + 1).map((line) => line.replace(/^[•\-\*]\s*/, "").trim()).filter(Boolean);
    if (options.length < 2) return null;
    return { intro: lines.slice(0, idx).join("\n").trim(), options };
  }

  let cardMenu = null;
  function closeCardMenu() {
    if (cardMenu) { cardMenu.remove(); cardMenu = null; }
  }

  function openCardMenu(anchor, post) {
    closeCardMenu();
    const menu = el("div", "feed-card-menu");
    const copy = el("button", "", "Bağlantıyı kopyala");
    copy.type = "button";
    copy.addEventListener("click", async () => {
      const url = location.origin + "/app?feed=" + encodeURIComponent(post.id);
      try { await navigator.clipboard.writeText(url); toast("Bağlantı kopyalandı."); }
      catch (_) { toast(url); }
      closeCardMenu();
    });
    const hide = el("button", "is-danger", "Gönderiyi gizle");
    hide.type = "button";
    hide.addEventListener("click", () => {
      const ids = readSet("bcd.feed.hidden");
      ids.add(String(post.id));
      writeSet("bcd.feed.hidden", ids);
      closeCardMenu();
      paintFeed();
    });
    menu.append(copy, hide);
    const card = anchor.closest(".feed-card");
    if (card) card.append(menu);
    cardMenu = menu;
    const close = (event) => {
      if (menu.contains(event.target) || anchor.contains(event.target)) return;
      closeCardMenu();
      document.removeEventListener("pointerdown", close, true);
    };
    setTimeout(() => document.addEventListener("pointerdown", close, true), 0);
  }

  function heartBurst(frame) {
    const pop = el("span", "feed-heart-pop");
    pop.innerHTML = actionIcon("heartOn");
    frame.append(pop);
    pop.addEventListener("animationend", () => pop.remove());
  }

  function openLightbox(url) {
    const overlay = el("div", "feed-lightbox");
    const img = el("img");
    img.src = url;
    overlay.append(img);
    overlay.addEventListener("click", () => overlay.remove());
    document.body.append(overlay);
  }

  function youtubeEmbed(url) {
    const m = String(url || "").match(/(?:youtu\.be\/|v=)([\w-]{6,})/);
    if (!m) return null;
    const frame = el("iframe", "feed-yt");
    frame.src = "https://www.youtube.com/embed/" + m[1];
    frame.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";
    frame.allowFullscreen = true;
    frame.title = "YouTube";
    return frame;
  }

  function inviteCard(post) {
    if (!post.invite_code && !post.community_id) return null;
    const card = el("div", "feed-invite-card");
    const logo = el("span", "feed-invite-logo");
    const guess = (window.bcdTopics && window.bcdTopics.guessTopicFromText)
      ? (window.bcdTopics.guessTopicFromText(post.text || post.topic || "") || "Oyun")
      : "Oyun";
    if (window.bcdTopics && window.bcdTopics.iconHtml) {
      const tone = window.bcdTopics.toneOf(guess);
      logo.style.background = tone.bg;
      logo.style.color = tone.fg;
      logo.innerHTML = window.bcdTopics.iconHtml(guess, 20);
    } else logo.textContent = "✦";
    const meta = el("div", "feed-invite-meta");
    meta.append(el("strong", "", "Topluluk daveti"));
    meta.append(el("p", "", post.invite_code ? ("Kod · " + post.invite_code) : "Herkese açık topluluğa katıl"));
    const btn = el("button", "feed-join-btn", "Katıl");
    btn.type = "button";
    btn.addEventListener("click", async () => {
      try {
        if (post.invite_code) {
          const joined = await api("/api/communities/join", { method: "POST", body: { invite_code: post.invite_code } });
          if (window.bcdCommunities) {
            await window.bcdCommunities.refresh();
            await window.bcdCommunities.select(joined.id);
          }
        } else if (post.community_id) {
          await api("/api/communities/" + encodeURIComponent(post.community_id) + "/join-public", { method: "POST" });
          if (window.bcdCommunities) {
            await window.bcdCommunities.refresh();
            await window.bcdCommunities.select(post.community_id);
          }
        }
        if (window.showView) window.showView("channels");
      } catch (error) { toast(error.message); }
    });
    card.append(logo, meta, btn);
    return card;
  }

  function actionIcon(kind) {
    const icons = {
      heart: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.5-1.4 2-3 2-4.7A4.7 4.7 0 0 0 12 6a4.7 4.7 0 0 0-9 3.3c0 1.7.5 3.3 2 4.7l7 6.5Z"/></svg>',
      heartOn: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="currentColor" stroke-width="1.2"><path d="M19 14c1.5-1.4 2-3 2-4.7A4.7 4.7 0 0 0 12 6a4.7 4.7 0 0 0-9 3.3c0 1.7.5 3.3 2 4.7l7 6.5Z"/></svg>',
      comment: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>',
      share: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" x2="12" y1="2" y2="15"/></svg>',
      eye: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
      bookmark: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-3.5L6 20V5a1 1 0 0 1 1-1z"/></svg>',
      bookmarkOn: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="currentColor" stroke-width="1.2"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-3.5L6 20V5a1 1 0 0 1 1-1z"/></svg>',
    };
    return icons[kind] || "";
  }

  function postCard(post) {
    const card = el("article", "feed-card");
    card.dataset.id = post.id;
    const author = post.author || {};
    const head = el("header", "feed-card-head");
    head.append(avatarNode(author, true));
    const who = el("button", "feed-card-who is-profile-link");
    who.type = "button";
    who.title = "Profili görüntüle";
    const idline = el("span", "feed-idline");
    idline.append(el("strong", "", author.name || "Üye"));
    idline.append(el("span", "feed-handle", "@" + (author.username || "?")));
    idline.append(el("span", "feed-dot", "·"));
    idline.append(el("span", "feed-time", timeAgo(post.created_at)));
    who.append(idline);
    who.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openAuthorProfile(author.username);
    });
    head.append(who);
    if (post.topic) head.append(topicBadge(post.topic, { className: "feed-badge topic-badge", compact: true, size: 12, labelText: post.topic }));
    const follow = el("button", "feed-follow-btn feed-follow-ghost" + (post.following_author ? " is-on" : ""), post.following_author ? "Takipte" : "Takip et");
    follow.type = "button";
    follow.addEventListener("click", async () => {
      const u = post.author && post.author.username;
      if (!u) return;
      try {
        if (post.following_author) await api("/api/feed/follow/" + encodeURIComponent(u), { method: "DELETE" });
        else await api("/api/feed/follow/" + encodeURIComponent(u), { method: "POST" });
        post.following_author = !post.following_author;
        paintFeed();
        loadSuggestions();
      } catch (error) { toast(error.message); }
    });
    const more = el("button", "feed-more");
    more.type = "button";
    more.title = "Diğer";
    more.setAttribute("aria-label", "Diğer");
    more.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/></svg>';
    more.addEventListener("click", (event) => {
      event.stopPropagation();
      if (cardMenu && more.closest(".feed-card") && cardMenu.parentElement === card) closeCardMenu();
      else openCardMenu(more, post);
    });
    head.append(follow, more);
    card.append(head);
    const poll = parsePoll(post.text);
    if (poll) {
      if (poll.intro) card.append(el("p", "feed-card-text", poll.intro));
      const box = el("div", "feed-poll");
      poll.options.forEach((label) => box.append(el("span", "feed-poll-opt", label)));
      card.append(box);
    } else if (post.text) card.append(el("p", "feed-card-text", post.text));
    const like = el("button", "feed-action is-like" + (post.liked ? " is-on" : ""));
    like.type = "button";
    like.title = "Beğen";
    like.innerHTML = actionIcon(post.liked ? "heartOn" : "heart") + "<em>" + (post.likes || 0) + "</em>";
    like.addEventListener("click", async () => {
      try {
        const result = await api("/api/feed/" + encodeURIComponent(post.id) + "/like", { method: "POST" });
        post.liked = result.liked;
        post.likes = result.likes;
        like.innerHTML = actionIcon(post.liked ? "heartOn" : "heart") + "<em>" + post.likes + "</em>";
        like.classList.toggle("is-on", post.liked);
      } catch (error) { toast(error.message); }
    });
    const media = mediaBlock(post);
    if (media) {
      const frame = el("div", "feed-media-frame");
      frame.append(media);
      if (media.tagName === "IMG") {
        let timer = 0;
        media.addEventListener("click", () => {
          clearTimeout(timer);
          timer = window.setTimeout(() => openLightbox(post.media_url), 220);
        });
        media.addEventListener("dblclick", (event) => {
          event.preventDefault();
          window.clearTimeout(timer);
          if (!post.liked) like.click();
          heartBurst(frame);
        });
      }
      card.append(frame);
    }
    if (post.link_url) {
      const yt = youtubeEmbed(post.link_url);
      if (yt) card.append(yt);
      else {
        const link = el("a", "feed-link-card", post.link_url);
        link.href = post.link_url;
        link.target = "_blank";
        link.rel = "noopener";
        card.append(link);
      }
    }
    const inv = inviteCard(post);
    if (inv) card.append(inv);

    const bar = el("div", "feed-card-bar");
    const comment = el("button", "feed-action is-reply");
    comment.type = "button";
    comment.title = "Yorumlar";
    comment.innerHTML = actionIcon("comment") + "<em>" + (post.comments || 0) + "</em>";
    const share = el("button", "feed-action is-share");
    share.type = "button";
    share.innerHTML = actionIcon("share");
    share.title = "Bağlantıyı kopyala";
    share.addEventListener("click", async () => {
      const url = location.origin + "/app?feed=" + encodeURIComponent(post.id);
      try {
        await navigator.clipboard.writeText(url);
        toast("Bağlantı kopyalandı.");
      } catch (_) { toast(url); }
    });
    const views = el("button", "feed-action feed-views");
    views.type = "button";
    views.disabled = true;
    views.innerHTML = actionIcon("eye") + "<em>" + formatCount(post.views || 0) + "</em>";
    const saved = isSaved(post.id);
    const save = el("button", "feed-action is-save" + (saved ? " is-on" : ""));
    save.type = "button";
    save.title = saved ? "Kayıtlardan çıkar" : "Kaydet";
    save.innerHTML = actionIcon(saved ? "bookmarkOn" : "bookmark");
    save.addEventListener("click", () => {
      const ids = readSet("bcd.feed.saved");
      const key = String(post.id);
      if (ids.has(key)) ids.delete(key);
      else ids.add(key);
      writeSet("bcd.feed.saved", ids);
      const on = ids.has(key);
      save.classList.toggle("is-on", on);
      save.title = on ? "Kayıtlardan çıkar" : "Kaydet";
      save.innerHTML = actionIcon(on ? "bookmarkOn" : "bookmark");
    });
    bar.append(comment, share, like, views, save);
    card.append(bar);

    const thread = el("div", "feed-comments");
    thread.hidden = true;
    const list = el("div", "feed-comment-list");
    const form = el("form", "feed-comment-form");
    const input = el("input");
    input.type = "text";
    input.maxLength = 1000;
    input.placeholder = "Yorum yaz…";
    input.required = true;
    const send = el("button", "", "Gönder");
    send.type = "submit";
    form.append(input, send);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        const created = await api("/api/feed/" + encodeURIComponent(post.id) + "/comments", {
          method: "POST",
          body: { text: input.value },
        });
        input.value = "";
        post.comments = (post.comments || 0) + 1;
        comment.innerHTML = actionIcon("comment") + "<em>" + post.comments + "</em>";
        list.append(renderComment(created));
      } catch (error) { toast(error.message); }
    });
    thread.append(list, form);
    comment.addEventListener("click", async () => {
      thread.hidden = !thread.hidden;
      if (!thread.hidden && !list.childElementCount) {
        try {
          const body = await api("/api/feed/" + encodeURIComponent(post.id) + "/comments");
          list.replaceChildren(...(body.comments || []).map(renderComment));
        } catch (error) { toast(error.message); }
      }
    });
    card.append(thread);

    card.addEventListener("mouseenter", () => {
      api("/api/feed/" + encodeURIComponent(post.id) + "/view", { method: "POST" }).then((r) => {
        post.views = r.views;
        views.innerHTML = actionIcon("eye") + "<em>" + formatCount(post.views) + "</em>";
      }).catch(() => {});
    }, { once: true });

    return card;
  }

  function renderComment(row) {
    const author = row.author || {};
    const item = el("div", "feed-comment");
    item.append(avatarNode(author, true));
    const body = el("div");
    const name = el("button", "feed-comment-name is-profile-link", author.name || "Üye");
    name.type = "button";
    name.title = "Profili görüntüle";
    name.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openAuthorProfile(author.username);
    });
    body.append(name);
    body.append(el("p", "", row.text || ""));
    item.append(body);
    return item;
  }

  function paintTrends(posts) {
    const box = document.getElementById("feed-trends");
    if (!box) return;
    const counts = new Map();
    posts.forEach((post) => {
      const topic = String(post.topic || "");
      if (!topic) return;
      counts.set(topic, (counts.get(topic) || 0) + 1);
    });
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
    const items = ranked.length
      ? ranked.map(([id, n]) => ({ id, n }))
      : TOPIC_ITEMS.slice(0, 6).map((topic) => ({ id: topic.id, n: 0 }));
    box.hidden = false;
    box.replaceChildren(el("span", "feed-trends-label", "Gündem"));
    items.forEach(({ id, n }) => {
      const btn = el("button", "feed-trend" + (state.topic === id ? " is-on" : ""));
      btn.type = "button";
      btn.append(el("strong", "", id));
      if (n) btn.append(el("em", "", String(n)));
      btn.addEventListener("click", () => setFeedTopic(id));
      box.append(btn);
    });
  }

  function paintExplore(posts) {
    const box = document.getElementById("feed-explore");
    if (!box) return;
    const discover = state.tab === "all" && state.sort === "popular" && !state.mediaKind;
    const tiles = posts.filter((post) => post.media_url).slice(0, 6);
    if (!discover || tiles.length < 3) {
      box.hidden = true;
      box.replaceChildren();
      return;
    }
    const head = el("div", "feed-explore-head");
    head.append(el("strong", "", "Öne çıkanlar"));
    head.append(el("span", "", "Görselli gönderiler"));
    const grid = el("div", "feed-explore-grid");
    tiles.forEach((post) => {
      const btn = el("button", "feed-explore-tile");
      btn.type = "button";
      const isVideo = post.media_kind === "video" || /\.(mp4|webm)(\?|$)/i.test(post.media_url || "");
      if (isVideo) {
        const video = el("video");
        video.src = post.media_url;
        video.muted = true;
        video.playsInline = true;
        btn.append(video);
      } else {
        const img = el("img");
        img.src = post.media_url;
        img.alt = "";
        img.loading = "lazy";
        btn.append(img);
      }
      const meta = el("span", "feed-explore-meta");
      meta.innerHTML = actionIcon("heartOn") + "<em>" + formatCount(post.likes || 0) + "</em>"
        + actionIcon("comment") + "<em>" + formatCount(post.comments || 0) + "</em>";
      btn.append(meta);
      btn.addEventListener("click", () => {
        const card = document.querySelector('.feed-card[data-id="' + (window.CSS && CSS.escape ? CSS.escape(String(post.id)) : String(post.id)) + '"]');
        if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
        else if (!isVideo) openLightbox(post.media_url);
      });
      grid.append(btn);
    });
    box.hidden = false;
    box.replaceChildren(head, grid);
  }

  function followRail() {
    const people = (state.suggestions.users || []).filter((user) => user && user.username && !user.following).slice(0, 3);
    if (!people.length) return null;
    const card = el("section", "feed-card feed-follow-rail");
    const head = el("header", "feed-rail-head");
    head.append(el("strong", "", "Senin için"));
    head.append(el("span", "", "Takip edebileceğin kişiler"));
    card.append(head);
    people.forEach((user) => {
      const row = el("div", "feed-suggest-row");
      row.append(avatarNode(user, true));
      const meta = el("button", "feed-suggest-meta is-profile-link");
      meta.type = "button";
      meta.append(el("strong", "", user.name || user.username));
      meta.append(el("span", "", user.bio || user.title || "@" + user.username));
      meta.addEventListener("click", (event) => {
        event.preventDefault();
        openAuthorProfile(user.username);
      });
      const follow = el("button", "feed-follow-btn", "Takip et");
      follow.type = "button";
      follow.addEventListener("click", async () => {
        try {
          await api("/api/feed/follow/" + encodeURIComponent(user.username), { method: "POST" });
          user.following = true;
          toast(user.name || user.username + " takip edildi.");
          paintSuggestions();
          paintFeed();
        } catch (error) { toast(error.message); }
      });
      row.append(meta, follow);
      card.append(row);
    });
    return card;
  }

  function paintFeed() {
    const list = document.getElementById("feed-list");
    if (!list) return;
    closeCardMenu();
    const scoped = state.topic
      ? state.posts.filter((post) => String(post.topic || "") === state.topic)
      : state.posts;
    paintTrends(scoped);
    const hidden = readSet("bcd.feed.hidden");
    const posts = scoped.filter((post) => !hidden.has(String(post.id)));
    paintExplore(posts);
    if (!posts.length) {
      list.replaceChildren(el(
        "p",
        "feed-empty",
        state.topic
          ? ("“" + state.topic + "” konusunda henüz gönderi yok. İlk paylaşımı sen yap!")
          : "Henüz gönderi yok. İlk paylaşımı sen yap!"
      ));
      return;
    }
    const nodes = [];
    posts.forEach((post, index) => {
      nodes.push(postCard(post));
      if (index === 1) {
        const rail = followRail();
        if (rail) nodes.push(rail);
      }
    });
    list.replaceChildren(...nodes);
  }

  function paintTabs() {
    const discoverMode = state.tab === "all" && state.sort === "popular";
    document.querySelectorAll("[data-feed-tab]").forEach((btn) => {
      const t = btn.dataset.feedTab;
      let on = false;
      if (t === "all") on = state.tab === "all" && !discoverMode;
      else if (t === "discover") on = discoverMode;
      else if (t === "following") on = state.tab === "following";
      else if (t === "mine") on = state.tab === "mine";
      else if (t === "reels") on = state.mediaKind === "video";
      btn.classList.toggle("is-on", on);
    });
    document.querySelectorAll("[data-feed-sort]").forEach((btn) => {
      btn.classList.toggle("is-on", btn.dataset.feedSort === state.sort);
    });
  }

  async function refresh() {
    paintTabs();
    try {
      const body = await api("/api/feed?tab=" + encodeURIComponent(state.tab)
        + "&sort=" + encodeURIComponent(state.sort)
        + (state.topic ? "&topic=" + encodeURIComponent(state.topic) : ""));
      let posts = body.posts || [];
      if (state.mediaKind === "video") {
        posts = posts.filter((post) => String(post.media_kind || "").toLowerCase() === "video"
          || /\.(mp4|webm|mov)(\?|$)/i.test(String(post.media_url || ""))
          || /youtube\.com|youtu\.be/i.test(String(post.link_url || post.media_url || "")));
      }
      state.posts = posts;
      if (state.posts[0]) state.newestSeen = state.posts[0].created_at;
      state.pendingNew = 0;
      const pill = document.getElementById("feed-new-pill");
      if (pill) pill.hidden = true;
      paintFeed();
    } catch (error) {
      const list = document.getElementById("feed-list");
      if (list) list.replaceChildren(el("p", "feed-empty", error.message));
    }
  }

  async function loadSuggestions() {
    try {
      state.suggestions = await api("/api/feed/meta/suggestions");
      paintSideTopics();
      paintSuggestions();
    } catch (_) {
      paintSideTopics();
    }
  }

  let notesText = "";

  function notesChunks(text) {
    return String(text || "")
      .split(/\n{2,}/)
      .map((part) => part.trim())
      .filter(Boolean);
  }

  function paintNotes(text, query) {
    notesText = String(text || "");
    const area = document.getElementById("feed-notes-text");
    const empty = document.getElementById("feed-notes-empty");
    const log = document.getElementById("feed-notes-log");
    if (area) area.value = notesText;
    if (!empty || !log) return;
    const q = String(query || "").trim().toLocaleLowerCase("tr");
    let chunks = notesChunks(notesText);
    if (q) chunks = chunks.filter((item) => item.toLocaleLowerCase("tr").includes(q));
    if (!chunks.length) {
      empty.hidden = false;
      log.hidden = true;
      log.replaceChildren();
      if (q && notesText) {
        empty.querySelector("h2").textContent = "Sonuç yok";
        empty.querySelector("p").textContent = "Aramanızla eşleşen not bulunamadı.";
      } else {
        empty.querySelector("h2").textContent = "Kişisel notlar";
        empty.querySelector("p").textContent = "Düşünceleriniz ve hatırlatıcılarınız için özel alanınız";
      }
      return;
    }
    empty.hidden = true;
    log.hidden = false;
    log.replaceChildren();
    chunks.forEach((item) => {
      const bubble = el("div", "feed-note-bubble", item);
      log.append(bubble);
    });
    log.scrollTop = log.scrollHeight;
  }

  async function loadNotes() {
    try {
      const body = await api("/api/feed/meta/notes");
      const query = document.getElementById("feed-notes-query");
      paintNotes(body.text || "", query ? query.value : "");
    } catch (error) {
      toast(error.message);
    }
  }

  async function saveNotesText(next) {
    await api("/api/feed/meta/notes", { method: "PUT", body: { text: next } });
    paintNotes(next, (document.getElementById("feed-notes-query") || {}).value || "");
  }

  function closeFeedPicker() {
    const panel = document.getElementById("feed-picker");
    if (panel) {
      panel.hidden = true;
      panel.replaceChildren();
      panel.classList.remove("is-emoji");
    }
    pickerMode = "";
    document.querySelectorAll(".feed-tool.is-on").forEach((btn) => btn.classList.remove("is-on"));
  }

  function insertAtCursor(input, text) {
    if (!input) return;
    const start = input.selectionStart || input.value.length;
    const end = input.selectionEnd || start;
    input.value = input.value.slice(0, start) + text + input.value.slice(end);
    const pos = start + text.length;
    input.focus();
    try { input.setSelectionRange(pos, pos); } catch (_) {}
    input.dispatchEvent(new Event("input"));
  }

  function setLinkPreview(url) {
    const link = document.getElementById("feed-link-url");
    if (link) {
      link.hidden = false;
      link.value = url || "";
    }
    const preview = document.getElementById("feed-media-preview");
    if (!preview) return;
    if (!url) {
      if (!mediaAttachment) { preview.hidden = true; preview.replaceChildren(); }
      return;
    }
    preview.hidden = false;
    preview.replaceChildren();
    const img = el("img");
    img.src = url;
    img.alt = "GIF";
    preview.append(img);
  }

  function paintScheduleChip() {
    const chip = document.getElementById("feed-schedule-chip");
    const pub = document.getElementById("feed-publish");
    if (!chip) return;
    if (!scheduledAt) {
      chip.hidden = true;
      chip.replaceChildren();
      if (pub) pub.textContent = "Paylaş";
      return;
    }
    chip.hidden = false;
    chip.replaceChildren();
    const when = new Date(scheduledAt);
    const label = el("span", "", "⏱ " + when.toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));
    const clear = el("button", "feed-schedule-clear", "×");
    clear.type = "button";
    clear.title = "Zamanlamayı kaldır";
    clear.addEventListener("click", () => {
      scheduledAt = 0;
      if (scheduleTimer) { window.clearTimeout(scheduleTimer); scheduleTimer = 0; }
      paintScheduleChip();
    });
    chip.append(label, clear);
    if (pub) pub.textContent = "Zamanla";
  }

  function openFeedPicker(mode) {
    const panel = document.getElementById("feed-picker");
    if (!panel) return;
    if (pickerMode === mode && !panel.hidden) {
      closeFeedPicker();
      return;
    }
    pickerMode = mode;
    panel.hidden = false;
    panel.replaceChildren();
    panel.classList.toggle("is-emoji", mode === "emoji");
    document.querySelectorAll(".feed-tool").forEach((btn) => {
      const on = (mode === "gif" && btn.id === "feed-gif-btn")
        || (mode === "emoji" && btn.id === "feed-emoji-btn")
        || (mode === "status" && btn.id === "feed-status-btn")
        || (mode === "schedule" && btn.id === "feed-schedule-btn");
      btn.classList.toggle("is-on", on);
    });
    if (mode === "gif") paintGifPicker(panel);
    else if (mode === "emoji") paintEmojiPicker(panel);
    else if (mode === "status") paintStatusPicker(panel);
    else if (mode === "schedule") paintSchedulePicker(panel);
  }

  function paintGifPicker(panel) {
    let activeCat = "";
    const head = el("div", "feed-picker-head");
    const title = el("strong", "", "GIF seçin");
    const close = el("button", "feed-picker-close", "");
    close.type = "button";
    close.setAttribute("aria-label", "Kapat");
    close.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    close.addEventListener("click", closeFeedPicker);
    head.append(title, close);

    const searchWrap = el("div", "feed-picker-search");
    searchWrap.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
    const search = el("input");
    search.type = "search";
    search.placeholder = "Klipy içinde ara";
    search.setAttribute("aria-label", "GIF ara");
    searchWrap.append(search);

    const body = el("div", "feed-picker-body");
    const cats = el("div", "feed-gif-cats");
    const grid = el("div", "feed-gif-grid");

    function pickGif(item) {
      mediaAttachment = "";
      mediaKind = "gif";
      setLinkPreview(item.url);
      closeFeedPicker();
      toast("GIF eklendi.");
    }

    function renderCats() {
      cats.replaceChildren();
      FEED_GIF_CATS.forEach((cat) => {
        const btn = el("button", "feed-gif-cat" + (cat.icon ? " is-trend" : ""));
        btn.type = "button";
        if (cat.cover) {
          const img = el("img");
          img.src = cat.cover;
          img.alt = "";
          btn.append(img);
        }
        const label = el("span", "feed-gif-cat-label", cat.label);
        if (cat.icon) {
          const mark = el("i", "feed-gif-trend", "↗ ");
          label.prepend(mark);
        }
        btn.append(label);
        btn.addEventListener("click", () => {
          activeCat = cat.id;
          renderGifs();
        });
        cats.append(btn);
      });
    }

    function renderGifs() {
      const needle = search.value.trim().toLocaleLowerCase("tr");
      if (!activeCat && !needle) {
        grid.hidden = true;
        cats.hidden = false;
        return;
      }
      cats.hidden = true;
      grid.hidden = false;
      grid.replaceChildren();
      if (activeCat) {
        const back = el("button", "feed-gif-back", "← Kategoriler");
        back.type = "button";
        back.addEventListener("click", () => {
          activeCat = "";
          renderGifs();
        });
        grid.append(back);
      }
      FEED_GIFS.filter((item) => {
        if (activeCat && item.cat !== activeCat && !(activeCat === "popular" && item.cat === "popular")) return false;
        if (needle && !item.label.toLocaleLowerCase("tr").includes(needle) && !item.cat.includes(needle)) return false;
        return true;
      }).forEach((item) => {
        const btn = el("button", "feed-gif-item");
        btn.type = "button";
        btn.title = item.label;
        const img = el("img");
        img.src = item.url;
        img.alt = item.label;
        btn.append(img);
        btn.addEventListener("click", () => pickGif(item));
        grid.append(btn);
      });
      if (!grid.querySelector(".feed-gif-item")) {
        grid.append(el("p", "feed-picker-empty", "Sonuç bulunamadı."));
      }
    }

    search.addEventListener("input", () => {
      if (search.value.trim()) activeCat = activeCat || "popular";
      else if (!activeCat) { renderGifs(); return; }
      renderGifs();
    });
    body.append(cats, grid);
    panel.append(head, searchWrap, body);
    renderCats();
    renderGifs();
    search.focus();
  }

  function paintEmojiPicker(panel) {
    let active = "Kisiler";
    const head = el("div", "feed-picker-head");
    const title = el("strong", "", "Emoji");
    const close = el("button", "feed-picker-close", "");
    close.type = "button";
    close.setAttribute("aria-label", "Kapat");
    close.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    close.addEventListener("click", closeFeedPicker);
    head.append(title, close);

    const searchWrap = el("div", "feed-picker-search");
    searchWrap.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
    const search = el("input");
    search.type = "search";
    search.placeholder = "Hayallerindeki emojiyi bul";
    search.setAttribute("aria-label", "Emoji ara");
    const clap = el("button", "feed-emoji-clap", "👏");
    clap.type = "button";
    clap.title = "Alkış ekle";
    clap.addEventListener("click", () => {
      insertAtCursor(document.getElementById("feed-composer-text"), "👏");
    });
    searchWrap.append(search, clap);

    const layout = el("div", "feed-emoji-layout");
    const side = el("div", "feed-emoji-side");
    const main = el("div", "feed-emoji-main");
    const sectionTitle = el("div", "feed-emoji-section", "Kişiler ▾");
    const grid = el("div", "feed-emoji-grid");
    const foot = el("div", "feed-emoji-foot");

    Object.keys(FEED_EMOJI).forEach((name) => {
      const btn = el("button", "feed-emoji-cat" + (name === active ? " is-on" : ""));
      btn.type = "button";
      btn.title = name;
      btn.textContent = FEED_EMOJI_ICONS[name] || "•";
      btn.addEventListener("click", () => {
        active = name;
        Array.from(side.children).forEach((node) => node.classList.toggle("is-on", node.title === active));
        search.value = "";
        render();
      });
      side.append(btn);
    });

    function render() {
      const needle = search.value.trim();
      const labels = { Kisiler: "Kişiler", Jestler: "Jestler", Yiyecek: "Yiyecek", Aktivite: "Aktivite", Seyahat: "Seyahat", Nesneler: "Nesneler", Semboller: "Semboller", Bayraklar: "Bayraklar" };
      sectionTitle.textContent = (labels[active] || active) + " ▾";
      grid.replaceChildren();
      const pool = needle
        ? Object.values(FEED_EMOJI).flat().filter((mark) => mark.includes(needle))
        : (FEED_EMOJI[active] || []);
      pool.forEach((mark) => {
        const btn = el("button", "feed-emoji-item", mark);
        btn.type = "button";
        btn.title = mark;
        btn.addEventListener("click", () => {
          insertAtCursor(document.getElementById("feed-composer-text"), mark);
          foot.textContent = mark;
        });
        btn.addEventListener("mouseenter", () => { foot.textContent = mark; });
        grid.append(btn);
      });
    }

    search.addEventListener("input", render);
    main.append(sectionTitle, grid);
    layout.append(side, main);
    panel.append(head, searchWrap, layout, foot);
    render();
    search.focus();
  }

  function paintStatusPicker(panel) {
    const head = el("div", "feed-picker-head");
    head.append(el("strong", "", "Durum"), (() => {
      const close = el("button", "feed-picker-close", "");
      close.type = "button";
      close.setAttribute("aria-label", "Kapat");
      close.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      close.addEventListener("click", closeFeedPicker);
      return close;
    })());
    const list = el("div", "feed-status-list");
    FEED_STATUS.forEach((item) => {
      const btn = el("button", "feed-status-item", item);
      btn.type = "button";
      btn.addEventListener("click", () => {
        insertAtCursor(document.getElementById("feed-composer-text"), item + " ");
        closeFeedPicker();
      });
      list.append(btn);
    });
    panel.append(head, list);
  }

  function paintSchedulePicker(panel) {
    const head = el("div", "feed-picker-head");
    head.append(el("strong", "", "Gönderiyi zamanla"), (() => {
      const close = el("button", "feed-picker-close", "");
      close.type = "button";
      close.setAttribute("aria-label", "Kapat");
      close.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      close.addEventListener("click", closeFeedPicker);
      return close;
    })());
    const row = el("div", "feed-schedule-row");
    const input = el("input");
    input.type = "datetime-local";
    const min = new Date(Date.now() + 60000);
    input.min = min.toISOString().slice(0, 16);
    if (scheduledAt) input.value = new Date(scheduledAt).toISOString().slice(0, 16);
    const apply = el("button", "feed-schedule-apply", "Ayarla");
    apply.type = "button";
    apply.addEventListener("click", () => {
      const t = Date.parse(input.value);
      if (!t || t <= Date.now()) {
        toast("İleri bir tarih seç.");
        return;
      }
      scheduledAt = t;
      paintScheduleChip();
      closeFeedPicker();
      toast("Zamanlama ayarlandı.");
    });
    row.append(input, apply);
    panel.append(head, row);
  }

  async function doPublish() {
    const input = document.getElementById("feed-composer-text");
    const link = document.getElementById("feed-link-url");
    if (!input) return;
    try {
      const post = await api("/api/feed", {
        method: "POST",
        body: {
          text: input.value,
          topic: selectedComposerTopic(),
          media_url: mediaAttachment,
          media_kind: mediaAttachment ? (mediaKind || "image") : (link && link.value ? "gif" : ""),
          link_url: (link && link.value) || "",
        },
      });
      input.value = "";
      if (link) { link.value = ""; link.hidden = true; }
      mediaAttachment = "";
      mediaKind = "";
      scheduledAt = 0;
      paintScheduleChip();
      state.composerTopic = "";
      paintComposerTopics();
      closeFeedPicker();
      const preview = document.getElementById("feed-media-preview");
      if (preview) { preview.hidden = true; preview.replaceChildren(); }
      state.posts.unshift(post);
      paintFeed();
      toast("Gönderi paylaşıldı.");
    } catch (error) { toast(error.message); }
  }

  async function publish() {
    if (scheduledAt && scheduledAt > Date.now()) {
      const wait = scheduledAt - Date.now();
      if (scheduleTimer) window.clearTimeout(scheduleTimer);
      const when = new Date(scheduledAt);
      toast("Gönderi " + when.toLocaleString("tr-TR") + " için zamanlandı.");
      scheduleTimer = window.setTimeout(() => {
        scheduledAt = 0;
        paintScheduleChip();
        doPublish();
      }, wait);
      closeFeedPicker();
      return;
    }
    await doPublish();
  }

  async function uploadMedia(file) {
    const form = new FormData();
    form.append("file", file, file.name);
    const body = await api("/api/attachments", { method: "POST", body: form });
    mediaAttachment = body.id;
    mediaKind = file.type && file.type.startsWith("video/") ? "video" : "image";
    const link = document.getElementById("feed-link-url");
    if (link) { link.value = ""; link.hidden = true; }
    const preview = document.getElementById("feed-media-preview");
    if (preview) {
      preview.hidden = false;
      preview.replaceChildren();
      const img = el("img");
      img.src = "/api/attachments/" + body.id;
      preview.append(img);
    }
  }

  function pollNew() {
    if (document.body.dataset.view !== "feed") return;
    api("/api/feed?tab=" + encodeURIComponent(state.tab) + "&sort=new"
      + (state.topic ? "&topic=" + encodeURIComponent(state.topic) : ""))
      .then((body) => {
        const newest = (body.posts && body.posts[0] && body.posts[0].created_at) || "";
        if (newest && state.newestSeen && newest > state.newestSeen) {
          state.pendingNew = (body.posts || []).filter((p) => p.created_at > state.newestSeen).length;
          const pill = document.getElementById("feed-new-pill");
          if (pill && state.pendingNew) {
            pill.hidden = false;
            pill.textContent = "↑ Yeni gönderileri göster (" + state.pendingNew + ")";
          }
        }
      })
      .catch(() => {});
  }

  function bind() {
    paintComposerTopics();
    paintSideTopics();
    const sideGrid = document.getElementById("feed-topics-grid");
    if (sideGrid && !sideGrid.dataset.bound) {
      sideGrid.dataset.bound = "1";
      sideGrid.addEventListener("click", (event) => {
        const btn = event.target.closest("[data-topic]");
        if (!btn || !sideGrid.contains(btn)) return;
        event.preventDefault();
        setFeedTopic(btn.dataset.topic);
      });
    }
    const composerWrap = document.getElementById("feed-topic-picker");
    if (composerWrap && !composerWrap.dataset.bound) {
      composerWrap.dataset.bound = "1";
      composerWrap.addEventListener("click", (event) => {
        const btn = event.target.closest("[data-topic]");
        if (!btn || !composerWrap.contains(btn)) return;
        event.preventDefault();
        setComposerTopic(btn.dataset.topic);
      });
    }
    document.querySelectorAll("[data-feed-nav]").forEach((btn) => {
      btn.addEventListener("click", () => setPanel(btn.dataset.feedNav));
    });
    document.querySelectorAll("[data-feed-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.feedTab;
        if (tab === "reels") {
          state.tab = "all";
          state.sort = "new";
          state.mediaKind = "video";
          refresh();
          return;
        }
        state.mediaKind = "";
        state.tab = tab === "discover" ? "all" : tab;
        if (tab === "discover") state.sort = "popular";
        if (tab === "all") state.sort = "new";
        refresh();
      });
    });
    document.getElementById("feed-gif-btn")?.addEventListener("click", () => openFeedPicker("gif"));
    document.getElementById("feed-status-btn")?.addEventListener("click", () => openFeedPicker("status"));
    document.getElementById("feed-schedule-btn")?.addEventListener("click", () => openFeedPicker("schedule"));
    document.getElementById("feed-poll-btn")?.addEventListener("click", () => {
      closeFeedPicker();
      const input = document.getElementById("feed-composer-text");
      if (!input) return;
      if (!/\[anket\]/i.test(input.value)) {
        input.value = (input.value ? input.value.trimEnd() + "\n\n" : "") + "[Anket]\n• Seçenek 1\n• Seçenek 2\n• Seçenek 3";
      }
      input.focus();
      toast("Anket şablonu eklendi — seçenekleri düzenleyip Paylaş’a bas.");
    });
    document.querySelectorAll("[data-feed-sort]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sort = btn.dataset.feedSort;
        refresh();
      });
    });
    document.getElementById("feed-refresh")?.addEventListener("click", refresh);
    document.getElementById("feed-new-pill")?.addEventListener("click", refresh);
    document.getElementById("feed-interests")?.addEventListener("click", () => {
      const side = document.querySelector(".feed-side");
      const topics = document.getElementById("feed-topics-grid");
      if (side) side.scrollIntoView({ behavior: "smooth", block: "nearest" });
      if (topics) {
        topics.classList.add("is-pulse");
        window.setTimeout(() => topics.classList.remove("is-pulse"), 900);
      }
      toast("Sağdaki Konular’dan ilgi alanını seç.");
    });
    document.getElementById("feed-publish")?.addEventListener("click", publish);
    const composerText = document.getElementById("feed-composer-text");
    const charCount = document.getElementById("feed-char");
    if (composerText && charCount && !composerText.dataset.charBound) {
      composerText.dataset.charBound = "1";
      const paintChars = () => {
        const n = composerText.value.length;
        charCount.textContent = n ? String(n) : "";
        charCount.classList.toggle("is-warn", n > 3600);
      };
      composerText.addEventListener("input", paintChars);
    }
    document.getElementById("feed-media-btn")?.addEventListener("click", () => {
      document.getElementById("feed-media-input")?.click();
    });
    document.getElementById("feed-media-input")?.addEventListener("change", async (event) => {
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      try { await uploadMedia(file); } catch (error) { toast(error.message); }
      event.target.value = "";
    });
    document.getElementById("feed-emoji-btn")?.addEventListener("click", () => openFeedPicker("emoji"));
    document.getElementById("feed-topic-toggle")?.addEventListener("click", () => {
      closeFeedPicker();
      const picker = document.getElementById("feed-topic-picker");
      if (!picker) return;
      picker.hidden = !picker.hidden;
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeFeedPicker();
    });
    document.addEventListener("pointerdown", (event) => {
      const panel = document.getElementById("feed-picker");
      if (!panel || panel.hidden) return;
      if (panel.contains(event.target)) return;
      if (event.target.closest(".feed-tool")) return;
      closeFeedPicker();
    });
    document.getElementById("feed-notes-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = document.getElementById("feed-notes-input");
      if (!input) return;
      const text = input.value.trim();
      if (!text) return;
      const next = notesText ? (notesText.replace(/\s+$/, "") + "\n\n" + text) : text;
      try {
        await saveNotesText(next);
        input.value = "";
        toast("Not eklendi.");
      } catch (error) { toast(error.message); }
    });
    document.getElementById("feed-notes-emoji")?.addEventListener("click", () => {
      const input = document.getElementById("feed-notes-input");
      if (!input) return;
      input.value += (input.value ? " " : "") + "😊";
      input.focus();
    });
    document.getElementById("feed-notes-attach")?.addEventListener("click", () => {
      const input = document.getElementById("feed-notes-input");
      if (!input) return;
      input.focus();
      toast("Notunu yazıp Enter ile kaydet.");
    });
    document.getElementById("feed-notes-refresh")?.addEventListener("click", () => { loadNotes(); });
    document.getElementById("feed-notes-query")?.addEventListener("input", (event) => {
      paintNotes(notesText, event.target.value);
    });
  }

  window.bcdFeed = {
    show() {
      setPanel(state.panel === "notes" ? "notes" : (state.tab === "mine" ? "mine" : "feed"));
      if (state.panel !== "notes") refresh();
      loadSuggestions();
      if (pollTimer) window.clearInterval(pollTimer);
      pollTimer = window.setInterval(pollNew, 20000);
    },
    open() {
      if (window.showView) window.showView("feed");
    },
    refresh,
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})();
