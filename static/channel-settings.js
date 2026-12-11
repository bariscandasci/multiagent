// Kanal ayarları: Discord tarzı tam panel (genel bakış, izinler, davet, webhook).
(function () {
  const PREF_KEY = "bcd.channel.prefs";
  const SLOW = [
    { v: 0, label: "Kapalı" },
    { v: 60, label: "1 dakika" },
    { v: 3600, label: "1 saat" },
    { v: 21600, label: "6 saat" },
  ];
  const HIDE = [
    { id: "1h", label: "1 saat" },
    { id: "24h", label: "24 saat" },
    { id: "3d", label: "3 gün" },
    { id: "1w", label: "1 hafta" },
  ];
  const PERMS = [
    { group: "Kanal erişimi", id: "view", title: "Kanalı görüntüle", lead: "Bu kanalı görün. @everyone için reddetmek kanalı gizler." },
    { group: "Kanal erişimi", id: "members", title: "Kanal üyelerini görüntüle", lead: "Bu kanalın üye listesini görün." },
    { group: "Kanal yönetimi", id: "invite", title: "Davet bağlantıları oluştur", lead: "Bu kanala yönlendiren bir bağlantıyla topluluğa yeni kişiler davet edin." },
    { group: "Kanal yönetimi", id: "manage", title: "Kanalı yönet", lead: "Bu kanalın adını, konusunu ve ayarlarını düzenleyin." },
    { group: "Kanal yönetimi", id: "perms", title: "İzinleri yönet", lead: "Bu kanaldaki roller ve üyeler için geçersiz kılmaları düzenleyin." },
    { group: "Kanal yönetimi", id: "hooks", title: "Webhook'ları yönet", lead: "Bu kanal için webhook oluşturun, düzenleyin veya silin." },
    { group: "Mesajlar ve medya", id: "send", title: "Mesaj gönder", lead: "Bu kanalda mesaj gönderin. Kapalıyken üyeler yalnız bot komutu yazabilir (/randevu)." },
    { group: "Mesajlar ve medya", id: "manage_msg", title: "Mesajları yönet", lead: "Başkalarının mesajlarını silin veya sabitleyin." },
    { group: "Mesajlar ve medya", id: "pin", title: "Mesajları sabitle", lead: "Herhangi bir mesajı sabitleyin veya sabitlemesini kaldırın." },
    { group: "Mesajlar ve medya", id: "embed", title: "Bağlantıları yerleştir", lead: "Gönderilen bağlantılar için gömülü önizleme gösterin." },
    { group: "Mesajlar ve medya", id: "attach", title: "Dosya ekle", lead: "Bu kanala dosya ve medya yükleyin." },
    { group: "Mesajlar ve medya", id: "history", title: "Mesaj geçmişini oku", lead: "Kanala katılmadan önceki mesajları okuyun." },
    { group: "Mesajlar ve medya", id: "mention", title: "@everyone, @here ve @roles kullanın", lead: "Herkesten veya rollerden bahsedin." },
    { group: "Mesajlar ve medya", id: "emoji", title: "Harici emojileri kullan", lead: "Diğer topluluklardaki emojileri kullanın." },
    { group: "Mesajlar ve medya", id: "sticker", title: "Harici çıkartmaları kullan", lead: "Diğer topluluklardaki çıkartmaları kullanın." },
    { group: "Mesajlar ve medya", id: "react", title: "Tepki ekle", lead: "Mesajlara yeni tepkiler ekleyin." },
    { group: "Mesajlar ve medya", id: "slow_bypass", title: "Yavaş modu atla", lead: "Bu kanalın yavaş mod sınırlamasını yok sayın." },
    { group: "Mesajlar ve medya", id: "thread", title: "Genel başlıklar oluştur", lead: "Herkesin görebileceği başlıklar oluşturun." },
    { group: "Mesajlar ve medya", id: "private_thread", title: "Özel başlıklar oluştur", lead: "Davet edilen üyelerin görebileceği başlıklar oluşturun." },
    { group: "Mesajlar ve medya", id: "thread_send", title: "Konularda mesaj gönder", lead: "Başlıklarda mesaj gönderin." },
    { group: "Mesajlar ve medya", id: "thread_manage", title: "Konuları yönet", lead: "Başlıkları yeniden adlandırın, kapatın, kilitleyin veya silin." },
  ];

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text instanceof Node) node.append(text);
    else if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function toast(text, bad) {
    if (window.bcdToast) window.bcdToast(text, bad ? "error" : "success");
  }

  function readAll() {
    try { return JSON.parse(localStorage.getItem(PREF_KEY) || "{}") || {}; }
    catch (_) { return {}; }
  }

  function writeAll(map) {
    try { localStorage.setItem(PREF_KEY, JSON.stringify(map)); } catch (_) {}
  }

  function channelRecord(key) {
    const id = String(key || "").includes(":") ? String(key).split(":")[0] : (window.bcdActiveCommunity ? window.bcdActiveCommunity() : "bcd");
    const detail = window.bcdCommunityDetail ? window.bcdCommunityDetail(id) : null;
    const row = detail && (detail.channels || []).find((item) => item.key === key || item.name === key);
    if (row) return row;
    if (window.bcdChannelCatalog) {
      return window.bcdChannelCatalog().find((item) => item.key === key || item.name === key) || null;
    }
    return null;
  }

  function serverOverrides(key) {
    const row = channelRecord(key);
    if (!row || !Object.prototype.hasOwnProperty.call(row, "overrides")) return null;
    return row.overrides && typeof row.overrides === "object" ? row.overrides : {};
  }

  function prefsOf(key) {
    const all = readAll();
    const row = all[key] || {};
    const server = serverOverrides(key);
    return {
      topic: String(row.topic || ""),
      icon: String(row.icon || ""),
      slow: Number(row.slow) || 0,
      threadSlow: Number(row.threadSlow) || 0,
      hideAfter: HIDE.some((item) => item.id === row.hideAfter) ? row.hideAfter : "3d",
      soundName: String(row.soundName || ""),
      perms: server || (row.perms && typeof row.perms === "object" ? row.perms : {}),
      invites: Array.isArray(row.invites) ? row.invites : [],
      invitesPaused: Boolean(row.invitesPaused),
      webhooks: Array.isArray(row.webhooks) ? row.webhooks : [],
    };
  }

  function rememberChannelAccess(data) {
    const key = data && (data.key || data.name);
    if (!key) return;
    const id = String(key).includes(":") ? String(key).split(":")[0] : (window.bcdActiveCommunity ? window.bcdActiveCommunity() : "bcd");
    const detail = window.bcdCommunityDetail ? window.bcdCommunityDetail(id) : null;
    const row = detail && (detail.channels || []).find((item) => item.key === key || item.name === key || item.name === data.name);
    if (row) {
      row.overrides = data.overrides && typeof data.overrides === "object" ? data.overrides : {};
      if ("is_locked" in data) row.is_locked = Boolean(data.is_locked);
      if ("is_private" in data) row.is_private = Boolean(data.is_private);
      if ("allowed_roles" in data) row.allowed_roles = Array.isArray(data.allowed_roles) ? data.allowed_roles.slice() : [];
    }
    window.dispatchEvent(new CustomEvent("bcd:channel-access", { detail: data }));
  }

  const ALLOW_BY_DEFAULT = {
    view: true, members: true, send: true, history: true, embed: true, attach: true,
    emoji: true, sticker: true, react: true, thread: true, thread_send: true, pin: true,
  };

  function overwriteOf(key, perm) {
    const row = channelRecord(key);
    const overrides = (row && row.overrides) || {};
    const role = window.bcdMyRoleId ? String(window.bcdMyRoleId() || "") : "";
    const mine = role && overrides[role] && typeof overrides[role] === "object" ? overrides[role] : null;
    const everyone = overrides["@everyone"] && typeof overrides["@everyone"] === "object" ? overrides["@everyone"] : null;
    if (mine && Object.prototype.hasOwnProperty.call(mine, perm)) return Number(mine[perm]) || 0;
    if (everyone && Object.prototype.hasOwnProperty.call(everyone, perm)) return Number(everyone[perm]) || 0;
    return 0;
  }

  function canAlwaysSee() {
    const role = window.bcdMyRoleId ? String(window.bcdMyRoleId() || "") : "";
    if (role === "owner") return true;
    return Boolean(window.bcdCanManageChannels && window.bcdCanManageChannels());
  }

  window.bcdChannelOverwrite = overwriteOf;
  window.bcdChannelPerm = function (key, perm) {
    const flag = overwriteOf(key, perm);
    if (flag === 1) return true;
    if (flag === -1) {
      if (perm === "view" && canAlwaysSee()) return true;
      return false;
    }
    if (perm === "view") {
      const row = channelRecord(key);
      if (!row) return true;
      const role = window.bcdMyRoleId ? String(window.bcdMyRoleId() || "") : "";
      const roles = Array.isArray(row.allowed_roles) ? row.allowed_roles : [];
      if (canAlwaysSee()) return true;
      if (roles.length && !roles.includes(role)) return false;
      if (row.is_locked) return false;
      return true;
    }
    if (perm === "manage_msg") return false;
    return Boolean(ALLOW_BY_DEFAULT[perm]);
  };

  function savePrefs(key, patch) {
    const all = readAll();
    all[key] = Object.assign(prefsOf(key), patch || {});
    writeAll(all);
    return all[key];
  }

  function communityIdOf(info) {
    const key = String(info.key || "");
    return key.includes(":") ? key.split(":")[0] : (window.bcdActiveCommunity ? window.bcdActiveCommunity() : "bcd");
  }

  function rolesOf(info) {
    const id = communityIdOf(info);
    const detail = window.bcdCommunityDetail ? window.bcdCommunityDetail(id) : null;
    const roles = (detail && detail.roles) || [
      { id: "admin", name: "Yönetici" },
      { id: "moderator", name: "Moderatör" },
      { id: "member", name: "Üye" },
    ];
    return [{ id: "@everyone", name: "@everyone" }].concat(roles.filter((role) => role && role.id && role.id !== "owner"));
  }

  function categoryName(info) {
    const id = communityIdOf(info);
    const detail = window.bcdCommunityDetail ? window.bcdCommunityDetail(id) : null;
    const cats = (detail && detail.categories) || [];
    const hit = cats.find((cat) => String(cat.id) === String(info.category_id || ""));
    return hit ? hit.name : "";
  }

  async function patchChannel(info, body) {
    const response = await fetch("/api/channels/" + encodeURIComponent(info.key), {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error((data && data.detail) || "Kaydedilemedi.");
    return data;
  }

  function slowIndex(value) {
    let best = 0;
    SLOW.forEach((item, index) => { if (item.v <= value) best = index; });
    return best;
  }

  let openRoot = null;

  function close() {
    if (openRoot) {
      openRoot.remove();
      openRoot = null;
    }
  }

  function slider(value, onChange) {
    const wrap = el("div", "chset-slider");
    const index = slowIndex(value);
    const input = el("input");
    input.type = "range";
    input.min = "0";
    input.max = String(SLOW.length - 1);
    input.step = "1";
    input.value = String(index);
    const scale = el("div", "chset-scale");
    const paint = () => {
      const current = Number(input.value) || 0;
      scale.replaceChildren();
      SLOW.forEach((item, i) => {
        const cell = el("span", i === 0 && current === 0 ? "is-green" : (i === current ? "is-on" : ""));
        cell.append(el("i"), document.createTextNode(item.label));
        scale.append(cell);
      });
    };
    input.addEventListener("input", () => {
      paint();
      onChange(SLOW[Number(input.value) || 0].v);
    });
    paint();
    wrap.append(input, scale);
    return wrap;
  }

  function renderOverview(info, prefs, saved) {
    const voice = info.kind === "voice";
    const page = el("div", "chset-page");
    const nameLabel = el("label", "chset-label", "Kanal adı");
    const nameRow = el("div", "chset-name");
    const hash = el("button", "chset-hash", prefs.icon || (voice ? "🔊" : "#"));
    hash.type = "button";
    hash.title = "Kanal simgesi";
    const icons = voice ? ["🔊", "🎧", "🎤", "🎮", "🎵"] : ["#", "💬", "📌", "🎮", "📢"];
    hash.addEventListener("click", () => {
      const next = icons[(icons.indexOf(hash.textContent) + 1) % icons.length];
      hash.textContent = next;
      savePrefs(info.key, { icon: next === "#" || next === "🔊" ? "" : next });
      saved();
    });
    const name = el("input");
    name.value = info.label || "";
    name.maxLength = 40;
    name.autocomplete = "off";
    let nameTimer = 0;
    name.addEventListener("input", () => {
      window.clearTimeout(nameTimer);
      nameTimer = window.setTimeout(async () => {
        const label = name.value.trim().replace(/^#+/, "").replace(/\s+/g, " ");
        if (label.length < 2 || label === info.label) return;
        try {
          await patchChannel(info, { label });
          info.label = label;
          const title = document.getElementById("chset-brand");
          if (title) title.textContent = (voice ? "" : "# ") + label;
          saved();
        } catch (error) { toast(error.message, true); }
      }, 450);
    });
    nameRow.append(hash, name);
    page.append(nameLabel, nameRow);

    page.append(el("hr", "chset-rule"));
    const topicLabel = el("label", "chset-label", "Konu");
    const topicWrap = el("div", "chset-topic");
    const topic = el("textarea");
    topic.maxLength = 1024;
    topic.rows = 3;
    topic.placeholder = "Bu kanala bir konu ekle";
    topic.value = prefs.topic;
    const count = el("span", "chset-count", String(1024 - prefs.topic.length));
    const emoji = el("span", "chset-topic-emoji", "☺");
    topic.addEventListener("input", () => {
      count.textContent = String(1024 - topic.value.length);
      savePrefs(info.key, { topic: topic.value });
      saved();
    });
    topicWrap.append(topic, emoji, count);
    page.append(topicLabel, topicWrap);

    if (!voice) {
      page.append(el("hr", "chset-rule"));
      page.append(el("h3", "chset-h", "Yavaş mod"));
      page.append(el("p", "chset-lead", "Mesajlar arasında bekleme süresi. Yavaş modu atla iznine sahip üyeler bunu atlayabilir."));
      page.append(slider(prefs.slow, (value) => { savePrefs(info.key, { slow: value }); saved(); }));

      page.append(el("hr", "chset-rule"));
      page.append(el("h3", "chset-h", "Bildirim sesi"));
      page.append(el("p", "chset-lead", "Buradaki yeni mesajlarda topluluk sesi yerine çalar. Alt başlıklar da bu sesi kullanır."));
      const soundRow = el("div", "chset-sound");
      const upload = el("button", "chset-ghost", prefs.soundName ? prefs.soundName : "Ses yükle");
      upload.type = "button";
      const file = el("input");
      file.type = "file";
      file.accept = "audio/*";
      file.hidden = true;
      upload.addEventListener("click", () => file.click());
      file.addEventListener("change", () => {
        const picked = file.files && file.files[0];
        if (!picked) return;
        savePrefs(info.key, { soundName: picked.name });
        upload.textContent = picked.name;
        saved();
      });
      soundRow.append(upload, file);
      page.append(soundRow);

      page.append(el("hr", "chset-rule"));
      page.append(el("h3", "chset-h", "Varsayılan olarak hareketsizlikten sonra gizle"));
      page.append(el("p", "chset-lead", "Bu süre boyunca etkin olmayan yeni başlıklar kanal listesinde görünmeyecektir."));
      const radios = el("div", "chset-radios");
      HIDE.forEach((item) => {
        const label = el("label", "chset-radio");
        const input = el("input");
        input.type = "radio";
        input.name = "chset-hide";
        input.value = item.id;
        input.checked = prefs.hideAfter === item.id;
        input.addEventListener("change", () => { savePrefs(info.key, { hideAfter: item.id }); saved(); });
        label.append(input, el("span", "", item.label));
        radios.append(label);
      });
      page.append(radios);

      page.append(el("hr", "chset-rule"));
      page.append(el("h3", "chset-h", "Varsayılan iş parçacığı yavaş modu"));
      page.append(el("p", "chset-lead", "Mesajlar arasında bekleme süresi. Yavaş modu atla iznine sahip üyeler bunu atlayabilir."));
      page.append(slider(prefs.threadSlow, (value) => { savePrefs(info.key, { threadSlow: value }); saved(); }));
    } else {
      page.append(el("hr", "chset-rule"));
      page.append(el("h3", "chset-h", "Kullanıcı limiti"));
      page.append(el("p", "chset-lead", "Bu sesli kanala aynı anda kaç kişi girebilir. 0 sınırsız demektir."));
      const limit = el("input");
      limit.type = "range";
      limit.min = "0";
      limit.max = "99";
      limit.value = String(info.max_users || 0);
      const limitVal = el("span", "chset-inline", (info.max_users || 0) <= 0 ? "Sınırsız" : (info.max_users + " kişi"));
      limit.addEventListener("change", async () => {
        const max = Number(limit.value) || 0;
        limitVal.textContent = max <= 0 ? "Sınırsız" : (max + " kişi");
        try {
          await patchChannel(info, { max_users: max });
          info.max_users = max;
          saved();
        } catch (error) { toast(error.message, true); }
      });
      limit.addEventListener("input", () => {
        const max = Number(limit.value) || 0;
        limitVal.textContent = max <= 0 ? "Sınırsız" : (max + " kişi");
      });
      page.append(limitVal, limit);

      page.append(el("h3", "chset-h", "Ses kalitesi"));
      const rate = el("select", "chset-select");
      [64, 128, 256, 384].forEach((value) => {
        const opt = el("option", "", value + " kbps");
        opt.value = String(value);
        rate.append(opt);
      });
      rate.value = String([64, 128, 256, 384].includes(Number(info.bitrate)) ? info.bitrate : 64);
      rate.addEventListener("change", async () => {
        try {
          await patchChannel(info, { bitrate: Number(rate.value) });
          info.bitrate = Number(rate.value);
          saved();
        } catch (error) { toast(error.message, true); }
      });
      page.append(rate);

      const chat = el("label", "chset-radio");
      const chatBox = el("input");
      chatBox.type = "checkbox";
      chatBox.checked = info.chat_enabled !== false;
      chatBox.addEventListener("change", async () => {
        try {
          await patchChannel(info, { chat_enabled: chatBox.checked });
          info.chat_enabled = chatBox.checked;
          saved();
        } catch (error) { toast(error.message, true); }
      });
      chat.append(chatBox, el("span", "", "Oda içi metin sohbeti"));
      page.append(chat);
    }
    return page;
  }

  function tri(value, onPick) {
    const wrap = el("div", "chset-tri");
    [
      { id: "deny", mark: "×", v: -1 },
      { id: "neut", mark: "⊘", v: 0 },
      { id: "allow", mark: "✓", v: 1 },
    ].forEach((item) => {
      const btn = el("button", "chset-tri-btn is-" + item.id + (value === item.v ? " is-on" : ""), item.mark);
      btn.type = "button";
      btn.addEventListener("click", () => onPick(item.v));
      wrap.append(btn);
    });
    return wrap;
  }

  function renderPerms(info, prefs, saved, roleId) {
    const page = el("div", "chset-perms");
    const cat = categoryName(info);
    if (cat) {
      const note = el("div", "chset-sync", "Bu kanal, üst kategori " + cat + " ile senkronize.");
      page.append(note);
    }
    const role = rolesOf(info).find((item) => item.id === roleId);
    page.append(el("h3", "chset-h", (role && role.name ? role.name : "@everyone") + " için erişimi düzenle"));
    page.append(el("p", "chset-lead", "Bu kanal için temel erişimi yapılandırın."));
    const tools = el("div", "chset-perm-tools");
    const search = el("input", "chset-search");
    search.type = "search";
    search.placeholder = "İzinleri ara…";
    tools.append(search);
    page.append(el("p", "chset-lead", "Tüm izinleri hızlıca ayarlamak için bu düğmeleri kullanın."));
    page.append(tools);

    const rolePerms = Object.assign({}, prefs.perms[roleId] || {});
    const list = el("div", "chset-perm-list");
    const paint = () => {
      const q = search.value.trim().toLocaleLowerCase("tr");
      list.replaceChildren();
      let last = "";
      PERMS.forEach((perm) => {
        if (q && !perm.title.toLocaleLowerCase("tr").includes(q) && !perm.lead.toLocaleLowerCase("tr").includes(q)) return;
        if (perm.group !== last) {
          list.append(el("p", "chset-group", perm.group));
          last = perm.group;
        }
        const row = el("div", "chset-perm");
        const copy = el("div", "chset-perm-copy");
        copy.append(el("strong", "", perm.title), el("p", "", perm.lead));
        const value = Number(rolePerms[perm.id] || 0);
        row.append(copy, tri(value, async (next) => {
          const previous = Object.assign({}, rolePerms);
          if (next) rolePerms[perm.id] = next;
          else delete rolePerms[perm.id];
          const all = Object.assign({}, prefs.perms);
          all[roleId] = Object.assign({}, rolePerms);
          try {
            const data = await patchChannel(info, { overrides: all });
            prefs = savePrefs(info.key, { perms: data.overrides || all });
            info.overrides = data.overrides || {};
            info.is_locked = Boolean(data.is_locked);
            info.allowed_roles = Array.isArray(data.allowed_roles) ? data.allowed_roles.slice() : [];
            rememberChannelAccess(data);
            saved();
            toast(next === -1 ? "İzin kapatıldı." : next === 1 ? "İzin açıldı." : "İzin varsayılana döndü.");
          } catch (error) {
            Object.keys(rolePerms).forEach((key) => delete rolePerms[key]);
            Object.assign(rolePerms, previous);
            toast(error.message, true);
          }
          paint();
        }));
        list.append(row);
      });
    };
    search.addEventListener("input", paint);
    paint();
    page.append(list);
    return page;
  }

  function renderInvites(info, prefs, saved) {
    const page = el("div", "chset-page");
    const head = el("div", "chset-invite-head");
    const copy = el("div");
    copy.append(el("h3", "chset-h", "Davetler"), el("p", "chset-lead", "Bu kanal için davet bağlantılarını yönetin."));
    const tabs = el("div", "chset-seg");
    const make = el("button", "chset-seg-btn is-on", "Davet oluştur");
    const pause = el("button", "chset-seg-btn" + (prefs.invitesPaused ? " is-on" : ""), "Davetleri duraklat");
    make.type = "button";
    pause.type = "button";
    pause.addEventListener("click", () => {
      const next = !prefs.invitesPaused;
      prefs = savePrefs(info.key, { invitesPaused: next });
      pause.classList.toggle("is-on", next);
      toast(next ? "Yeni davetler duraklatıldı." : "Davetler yeniden açık.");
      saved();
    });
    tabs.append(make, pause);
    head.append(copy, tabs);
    page.append(head);

    const list = el("div", "chset-invite-list");
    const paint = () => {
      list.replaceChildren();
      if (!prefs.invites.length) {
        const empty = el("div", "chset-empty");
        empty.append(
          el("div", "chset-empty-ico", "☺"),
          el("strong", "", "Davet bağlantısı yok"),
          el("p", "", "Bu kanalın henüz davet bağlantısı yok. Bu kanala kişi davet etmek için bir tane oluşturun."),
        );
        const btn = el("button", "chset-accent", "Davet oluştur");
        btn.type = "button";
        btn.addEventListener("click", create);
        empty.append(btn);
        list.append(empty);
        return;
      }
      prefs.invites.forEach((invite) => {
        const row = el("div", "chset-invite-row");
        const meta = el("div");
        meta.append(el("strong", "", invite.code), el("span", "", (info.kind === "voice" ? "🔊 " : "# ") + info.label));
        const copy = el("button", "chset-ghost", "Kopyala");
        copy.type = "button";
        copy.addEventListener("click", async () => {
          const url = location.origin + "/app?invite=" + encodeURIComponent(invite.code);
          try { await navigator.clipboard.writeText(url); toast("Davet kopyalandı."); }
          catch (_) { toast(url); }
        });
        const del = el("button", "chset-text-danger", "Sil");
        del.type = "button";
        del.addEventListener("click", () => {
          prefs = savePrefs(info.key, { invites: prefs.invites.filter((item) => item.code !== invite.code) });
          saved();
          paint();
        });
        row.append(meta, copy, del);
        list.append(row);
      });
    };
    function create() {
      if (prefs.invitesPaused) { toast("Davetler duraklatılmış.", true); return; }
      const code = Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 6);
      prefs = savePrefs(info.key, { invites: prefs.invites.concat([{ code, at: Date.now() }]) });
      saved();
      paint();
    }
    make.addEventListener("click", create);
    paint();
    page.append(list);
    return page;
  }

  function renderHooks(info, prefs, saved) {
    const page = el("div", "chset-page");
    page.append(el("h3", "chset-h", "Webhook'lar"), el("p", "chset-lead", "Bu kanala dışarıdan mesaj bırakmak için bir webhook adı tutun."));
    const list = el("div", "chset-invite-list");
    const paint = () => {
      list.replaceChildren();
      if (!prefs.webhooks.length) {
        const empty = el("div", "chset-empty");
        empty.append(el("div", "chset-empty-ico", "⌁"), el("strong", "", "Webhook yok"), el("p", "", "Bu kanalın henüz webhook'u yok."));
        list.append(empty);
        return;
      }
      prefs.webhooks.forEach((hook) => {
        const row = el("div", "chset-invite-row");
        const meta = el("div");
        meta.append(el("strong", "", hook.name), el("span", "", hook.token));
        const del = el("button", "chset-text-danger", "Sil");
        del.type = "button";
        del.addEventListener("click", () => {
          prefs = savePrefs(info.key, { webhooks: prefs.webhooks.filter((item) => item.token !== hook.token) });
          saved();
          paint();
        });
        row.append(meta, del);
        list.append(row);
      });
    };
    const form = el("form", "chset-hook-form");
    const input = el("input");
    input.placeholder = "Webhook adı";
    input.maxLength = 40;
    input.required = true;
    const add = el("button", "chset-accent", "Webhook oluştur");
    add.type = "submit";
    form.append(input, add);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      const token = "wh_" + Math.random().toString(36).slice(2, 12);
      prefs = savePrefs(info.key, { webhooks: prefs.webhooks.concat([{ name, token, channel: info.key }]) });
      input.value = "";
      saved();
      paint();
    });
    paint();
    page.append(form, list);
    return page;
  }

  function sameChannel(saved, key) {
    const left = String(saved || "");
    const right = String(key || "");
    if (!left || !right) return false;
    if (left === right) return true;
    const leftName = left.includes(":") ? left.split(":").slice(1).join(":") : left;
    const rightName = right.includes(":") ? right.split(":").slice(1).join(":") : right;
    return leftName === rightName;
  }

  function canManageBots() {
    const can = window.bcdCommunities && window.bcdCommunities.can;
    return Boolean(can && (can("manage_server") || can("manage_bots")));
  }

  function renderChannelBots(info, saved) {
    const page = el("div", "chset-page");
    page.append(el("h3", "chset-h", "Bu kanaldaki botlar"));
    page.append(el("p", "chset-lead", "Açık olan botlar yalnız bu metin kanalında komut çalıştırır. Kapalı olanlar bu kanalda susar."));
    const id = communityIdOf(info);
    const detail = window.bcdCommunityDetail ? window.bcdCommunityDetail(id) : null;
    const installed = (detail && detail.installed_bots) || [];
    const texts = ((detail && detail.channels) || []).filter((channel) => channel.kind !== "voice");
    if (!installed.length) {
      page.append(el("p", "chset-lead", "Bu toplulukta kurulu sistem botu yok."));
      return page;
    }
    installed.forEach((bot) => {
      const row = el("div", "chset-bot");
      const copy = el("div");
      copy.append(el("strong", "", (bot.icon || "🤖") + " " + (bot.name || "Bot")));
      const on = bot.enabled !== false && (!Array.isArray(bot.channels) || bot.channels.some((item) => sameChannel(item, info.key)));
      copy.append(el("p", "", bot.enabled === false ? "Toplulukta kapalı" : (on ? "Bu kanalda çalışıyor" : "Bu kanalda kapalı")));
      const input = el("input");
      input.type = "checkbox";
      input.checked = on;
      input.addEventListener("change", async () => {
        const keys = texts.map((channel) => channel.key || channel.name).filter(Boolean);
        let next = Array.isArray(bot.channels) ? bot.channels.slice() : keys.slice();
        next = next.filter((item) => !sameChannel(item, info.key));
        if (input.checked) next.push(info.key);
        try {
          const response = await fetch("/api/bots/install/" + encodeURIComponent(id) + "/" + encodeURIComponent(bot.id), {
            method: "PATCH",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ enabled: input.checked ? true : bot.enabled !== false, channels: next }),
          });
          const data = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error((data && data.detail) || "Kaydedilemedi.");
          if (data.bot) Object.assign(bot, data.bot);
          copy.querySelector("p").textContent = bot.enabled === false ? "Toplulukta kapalı" : (input.checked ? "Bu kanalda çalışıyor" : "Bu kanalda kapalı");
          saved();
          toast(input.checked ? (bot.name || "Bot") + " bu kanalda açıldı." : (bot.name || "Bot") + " bu kanalda kapatıldı.");
        } catch (error) {
          input.checked = !input.checked;
          toast(error.message, true);
        }
      });
      row.append(copy, input);
      page.append(row);
    });
    return page;
  }

  function open(info, tab) {
    if (!info || !info.key) return;
    close();
    const voice = info.kind === "voice";
    let current = tab || "overview";
    let roleId = "@everyone";
    let prefs = prefsOf(info.key);
    const root = el("div", "chset");
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "Kanal ayarları");
    const shell = el("div", "chset-shell");
    const nav = el("nav", "chset-nav");
    const brand = el("div", "chset-brand");
    brand.append(el("span", "chset-brand-mark", voice ? "🔊" : "#"), el("strong", "", (voice ? "" : "") + (info.label || "kanal")));
    brand.querySelector("strong").id = "chset-brand";
    brand.querySelector("strong").textContent = info.label || "kanal";
    nav.append(brand);

    const main = el("div", "chset-main");
    const top = el("div", "chset-top");
    const heading = el("h2", "", "Genel bakış");
    const closeBtn = el("button", "chset-close", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Kapat");
    closeBtn.addEventListener("click", close);
    const status = el("span", "chset-status", "");
    top.append(heading, status, closeBtn);
    const body = el("div", "chset-body");
    const inner = el("div", "chset-inner");
    body.append(inner);
    main.append(top, body);

    const saved = () => {
      status.textContent = "Kaydedildi";
      window.clearTimeout(saved._t);
      saved._t = window.setTimeout(() => { status.textContent = ""; }, 1200);
    };

    const tabs = [];
    const show = (id) => {
      current = id;
      tabs.forEach((button) => button.classList.toggle("is-on", button.dataset.tab === id));
      const titles = { overview: "Genel bakış", perms: "İzinler", invites: "Davetler", hooks: "Webhook'lar", bots: "Botlar" };
      heading.textContent = titles[id] || "Kanal ayarları";
      prefs = prefsOf(info.key);
      inner.replaceChildren();
      if (id === "overview") inner.append(renderOverview(info, prefs, saved));
      else if (id === "perms") {
        const layout = el("div", "chset-perm-layout");
        const side = el("aside", "chset-rolebar");
        const back = el("button", "chset-back", "← Ayarlara geri dön");
        back.type = "button";
        back.addEventListener("click", () => show("overview"));
        const add = el("button", "chset-back", "+ Geçersiz kılma ekle");
        add.type = "button";
        side.append(back, el("p", "chset-kicker", "İzin geçersiz kılmaları"), add);
        const paintRoles = () => {
          side.querySelectorAll(".chset-role").forEach((node) => node.remove());
          rolesOf(info).forEach((role) => {
            const btn = el("button", "chset-role" + (role.id === roleId ? " is-on" : ""), role.name || role.id);
            btn.type = "button";
            btn.addEventListener("click", () => { roleId = role.id; show("perms"); });
            side.append(btn);
          });
        };
        add.addEventListener("click", () => {
          const missing = rolesOf(info).find((role) => role.id !== "@everyone" && !prefs.perms[role.id]);
          if (!missing) { toast("Eklenecek başka rol yok."); return; }
          const perms = Object.assign({}, prefs.perms);
          perms[missing.id] = {};
          prefs = savePrefs(info.key, { perms });
          roleId = missing.id;
          show("perms");
        });
        paintRoles();
        layout.append(side, renderPerms(info, prefs, saved, roleId));
        inner.append(layout);
      }       else if (id === "invites") inner.append(renderInvites(info, prefs, saved));
      else if (id === "bots") inner.append(renderChannelBots(info, saved));
      else inner.append(renderHooks(info, prefs, saved));
    };

    const tabList = [
      ["overview", "Genel bakış"],
      ["perms", "İzinler"],
      ["invites", "Davetler"],
      ["hooks", "Webhook'lar"],
    ];
    if (!voice && canManageBots()) tabList.push(["bots", "Botlar"]);
    tabList.forEach(([id, label]) => {
      const btn = el("button", "chset-tab", label);
      btn.type = "button";
      btn.dataset.tab = id;
      btn.addEventListener("click", () => show(id));
      tabs.push(btn);
      nav.append(btn);
    });
    const del = el("button", "chset-tab is-danger", "Kanalı sil");
    del.type = "button";
    del.addEventListener("click", () => {
      close();
      if (window.bcdConfirmDeleteChannel) window.bcdConfirmDeleteChannel(info);
    });
    nav.append(del);
    shell.append(nav, main);
    root.append(shell);
    const openedAt = Date.now();
    root.addEventListener("pointerdown", (event) => {
      if (event.target === root && Date.now() - openedAt > 700) close();
    });
    document.body.append(root);
    openRoot = root;
    show(current === "delete" ? "overview" : current);
    try { closeBtn.focus(); } catch (_) { /* odak yok */ }
  }

  function infoFromGear(gear) {
    const host = gear.closest(".community-channel, .channel-row-wrap");
    const button = host ? host.querySelector("button.nav-btn") : null;
    const key = gear.dataset.channelKey || (button && (button.dataset.channelNav || button.dataset.voiceNav)) || (button && button.id === "nav-office" ? "room" : "");
    if (!key) return null;
    const id = key.includes(":") ? key.split(":")[0] : (window.bcdActiveCommunity ? window.bcdActiveCommunity() : "bcd");
    const detail = window.bcdCommunityDetail ? window.bcdCommunityDetail(id) : null;
    const row = detail && (detail.channels || []).find((item) => item.key === key || item.name === key);
    const kind = (row && row.kind) || gear.dataset.channelKind || (button && button.dataset.channelKind) || (button && button.dataset.voiceNav ? "voice" : "text");
    return {
      key: (row && row.key) || key,
      kind: kind === "voice" ? "voice" : "text",
      label: (row && (row.label || row.name)) || gear.dataset.channelLabel || key,
      button,
      is_locked: Boolean(row && (row.is_locked || row.is_private)),
      allowed_roles: row && Array.isArray(row.allowed_roles) ? row.allowed_roles.slice() : [],
      max_users: Number(row && (row.max_users != null ? row.max_users : row.user_limit)) || 0,
      bitrate: Number(row && row.bitrate) || 64,
      is_stage: Boolean(row && row.is_stage),
      is_temp_generator: Boolean(row && row.is_temp_generator),
      is_temporary: Boolean(row && row.is_temporary),
      owner_id: String((row && row.owner_id) || ""),
      chat_enabled: !row || row.chat_enabled !== false,
      category_id: String((row && row.category_id) || ""),
    };
  }

  function gearAt(event) {
    const target = event.target;
    if (!target || !target.closest) return null;
    const direct = target.closest(".ch-settings-btn");
    if (direct) return direct;
    const row = target.closest(".community-channel, .channel-row-wrap");
    if (!row) return null;
    const gear = row.querySelector(":scope > .ch-settings-btn");
    if (!gear) return null;
    const handle = row.querySelector(":scope > .channel-drag-handle");
    if (handle && (target === handle || handle.contains(target))) return null;
    const box = gear.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    const left = box.width > 2 ? box.left - 12 : rowBox.right - 58;
    const right = box.width > 2 ? box.right + 10 : rowBox.right - 16;
    const top = box.height > 2 ? box.top - 8 : rowBox.top;
    const bottom = box.height > 2 ? box.bottom + 8 : rowBox.bottom;
    if (event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom) return gear;
    return null;
  }

  document.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const gear = gearAt(event);
    if (!gear) return;
    event.preventDefault();
    event.stopPropagation();
    const info = infoFromGear(gear);
    if (!info) {
      toast("Bu satırın kanal ayarı yok.", true);
      return;
    }
    try { open(info, "overview"); }
    catch (error) { toast(error && error.message ? error.message : "Kanal ayarları açılamadı.", true); }
  }, true);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && openRoot) {
      event.stopPropagation();
      close();
    }
  }, true);

  window.bcdOpenChannelSettings = open;
  window.bcdChannelWebhookList = function () {
    const all = readAll();
    const rows = [];
    Object.keys(all).forEach((key) => {
      (all[key].webhooks || []).forEach((hook) => rows.push(Object.assign({ channel: key }, hook)));
    });
    return rows;
  };
})();
