(function () {
  // Kullanıcı Ayarları > HESABINIZ: süsler, oda karakteri, referans, hesap güvenliği, gizlilik, bağlantılar.
  // Tüm veriler /api/account üzerinden sunucuda tutulur.
  const $ = (id) => document.getElementById(id);
  let view = null;
  let loading = null;

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([key, value]) => {
      if (value === undefined || value === null || value === false) return;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (key in node && typeof value !== "string") node[key] = value;
      else node.setAttribute(key, value === true ? "" : value);
    });
    (Array.isArray(children) ? children : children ? [children] : []).forEach((child) => {
      if (child) node.append(typeof child === "string" ? document.createTextNode(child) : child);
    });
    return node;
  }

  async function api(path, method, body) {
    const response = await fetch("/api/account" + path, {
      method: method || "GET",
      credentials: "same-origin",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = typeof data.detail === "string" ? data.detail : Array.isArray(data.detail) ? "Girilen değer geçersiz." : "İşlem tamamlanamadı.";
      const error = new Error(detail);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function note(id, text, bad) {
    const node = $(id);
    if (!node) return;
    node.textContent = text || "";
    node.classList.toggle("is-bad", Boolean(bad));
  }

  async function load(force) {
    if (view && !force) return view;
    if (!loading) {
      loading = api("").then((data) => { view = data; return data; }).finally(() => { loading = null; });
    }
    return loading;
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short" });
  }

  // ================= Profil Süsleri =================
  const SLOT_LABEL = { frame: "Avatar Çerçevesi", plate: "İsim Plakası", effect: "Profil Efekti" };

  function equipped() {
    return (view && view.cosmetics.equipped) || { frame: "none", plate: "none", effect: "none" };
  }

  function itemName(slot, id) {
    const item = ((view && view.cosmetics.catalog[slot]) || []).find((row) => row.id === id);
    return item ? item.name : "Yok";
  }

  function paintCosmeticPreview(selection) {
    const current = selection || equipped();
    const profile = window.bcdProfile ? window.bcdProfile() : {};
    document.querySelectorAll("[data-cosmetic-card]").forEach((card) => {
      card.dataset.frame = current.frame;
      card.dataset.plate = current.plate;
      card.dataset.effect = current.effect;
    });
    const name = $("acc-card-name");
    if (name) name.textContent = profile.name || "—";
    const handle = $("acc-card-handle");
    if (handle) handle.textContent = "@" + ((view && view.username) || profile.username || "kullanici");
    const img = $("acc-card-avatar-img");
    const letter = $("acc-card-avatar-initial");
    if (img) { img.hidden = !profile.avatar; if (profile.avatar) img.src = profile.avatar; }
    if (letter) { letter.hidden = Boolean(profile.avatar); letter.textContent = (profile.name || "?").trim().charAt(0).toLocaleUpperCase("tr") || "?"; }
    const list = $("acc-equipped-list");
    if (list) {
      const worn = equipped();
      list.replaceChildren(...Object.keys(SLOT_LABEL).map((slot) => el("li", {}, [
        el("span", { text: SLOT_LABEL[slot] }),
        el("strong", { class: worn[slot] === "none" ? "is-empty" : "", text: itemName(slot, worn[slot]) }),
      ])));
    }
  }

  function renderCosmetics() {
    const box = $("acc-cosmetic-slots");
    if (!box || !view) return;
    const current = equipped();
    box.replaceChildren(...Object.keys(SLOT_LABEL).map((slot) => el("div", { class: "acc-slot" }, [
      el("p", { class: "acc-slot-title", text: SLOT_LABEL[slot] }),
      el("div", { class: "acc-swatches", role: "radiogroup", "aria-label": SLOT_LABEL[slot] }, view.cosmetics.catalog[slot].map((item) => {
        const on = current[slot] === item.id;
        return el("button", {
          type: "button",
          role: "radio",
          class: "acc-swatch" + (on ? " is-on" : "") + (item.unlocked ? "" : " is-locked"),
          "aria-checked": on ? "true" : "false",
          "data-slot": slot,
          "data-item": item.id,
          title: item.unlocked ? item.name : item.referrals + " geçerli referansla açılır",
          onmouseenter: () => paintCosmeticPreview(Object.assign({}, equipped(), { [slot]: item.id })),
          onmouseleave: () => paintCosmeticPreview(),
          onclick: () => equip(slot, item),
        }, [
          el("span", { class: "acc-swatch-art", "data-look": item.id }),
          el("span", { class: "acc-swatch-name", text: item.name }),
          item.unlocked ? null : el("span", { class: "acc-swatch-lock", text: "🔒 " + item.referrals + " referans" }),
        ]);
      })),
    ])));
    paintCosmeticPreview();
  }

  async function equip(slot, item) {
    if (!item.unlocked) {
      note("acc-cosmetic-note", item.name + " için " + item.referrals + " geçerli referans gerekiyor. Referans sekmesinden davet bağlantını paylaş.", true);
      return;
    }
    const before = Object.assign({}, equipped());
    view.cosmetics.equipped = Object.assign({}, before, { [slot]: item.id });
    renderCosmetics();
    try {
      const saved = await api("/cosmetics", "PATCH", { [slot]: item.id });
      view.cosmetics.equipped = saved.equipped;
      note("acc-cosmetic-note", SLOT_LABEL[slot] + ": " + item.name + " takıldı.");
    } catch (error) {
      view.cosmetics.equipped = before;
      note("acc-cosmetic-note", error.message, true);
    }
    renderCosmetics();
  }

  // ================= 3D Oda Karakteri =================
  const LOOK_COLORS = [["face", "Yüz"], ["hair", "Saç"], ["top", "Üst"], ["bottom", "Alt"], ["shoes", "Ayakkabı"]];
  const MODEL_LABEL = {
    hat: { none: "Yok", cap: "Kep", beanie: "Bere", crown: "Taç" },
    glasses: { none: "Yok", round: "Yuvarlak", shades: "Güneş gözlüğü", visor: "Vizör" },
    outfit: { hoodie: "Kapüşonlu", jacket: "Ceket", tee: "Tişört" },
    headphones: { none: "Yok", on: "Var" },
  };
  const MODEL_TITLE = { hat: "Şapka", glasses: "Gözlük", outfit: "Kıyafet tarzı", headphones: "Kulaklık" };
  let look = null;
  let lookTimer = 0;

  function paintCharacter() {
    const figure = $("acc-figure");
    if (!figure || !look) return;
    LOOK_COLORS.forEach(([key]) => figure.style.setProperty("--look-" + key, look[key]));
    figure.dataset.hat = look.hat;
    figure.dataset.glasses = look.glasses;
  }

  function renderCharacter() {
    const box = $("acc-look-controls");
    if (!box || !view) return;
    look = Object.assign({}, view.appearance);
    const colorRows = LOOK_COLORS.map(([key, label]) => el("label", { class: "acc-look-row" }, [
      el("span", { text: label }),
      el("input", { type: "color", value: look[key], "data-look-key": key, "aria-label": label + " rengi", oninput: (event) => changeLook(key, event.target.value) }),
    ]));
    const modelRows = ["outfit", "headphones", "hat", "glasses"].filter((key) => view.appearance_options.models[key]).map((key) => el("div", { class: "acc-look-row" }, [
      el("span", { text: MODEL_TITLE[key] }),
      el("div", { class: "acc-chips", role: "radiogroup", "aria-label": MODEL_TITLE[key] }, view.appearance_options.models[key].map((model) => el("button", {
        type: "button",
        role: "radio",
        class: "settings-chip" + (look[key] === model ? " is-on" : ""),
        "aria-checked": look[key] === model ? "true" : "false",
        "data-look-key": key,
        "data-look-model": model,
        text: MODEL_LABEL[key][model] || model,
        onclick: () => changeLook(key, model),
      }))),
    ]));
    box.replaceChildren(...colorRows, ...modelRows, el("button", {
      type: "button", class: "settings-button is-ghost", text: "Varsayılana döndür",
      onclick: () => {
        Object.assign(look, { face: "#f0c2a0", hair: "#1f1610", top: "#2563eb", bottom: "#262a36", shoes: "#17120e", hat: "none", glasses: "none", outfit: "hoodie", headphones: "none" });
        view.appearance = Object.assign({}, look);
        renderCharacter();
        queueLook();
      },
    }));
    paintCharacter();
  }

  function changeLook(key, value) {
    look[key] = value;
    document.querySelectorAll('[data-look-model][data-look-key="' + key + '"]').forEach((chip) => {
      const on = chip.dataset.lookModel === value;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-checked", on ? "true" : "false");
    });
    paintCharacter();
    queueLook();
  }

  function queueLook() {
    // Sahnedeki kendi avatarın anında değişir; sunucuya kayıt (ve diğer kişilere yayın) kısa gecikmeyle gider.
    pushLook(look);
    clearTimeout(lookTimer);
    note("acc-look-note", "Kaydediliyor...");
    lookTimer = setTimeout(async () => {
      try {
        const saved = await api("/appearance", "PATCH", look);
        view.appearance = saved.appearance;
        note("acc-look-note", "Karakter kaydedildi; odadaki herkes yeni görünümü görüyor.");
      } catch (error) {
        note("acc-look-note", error.message, true);
      }
    }, 350);
  }

  // 3D sahne (office.js) geç yüklenebilir: son görünüm window.officeAppearance'ta bekler.
  function pushLook(next) {
    window.officeAppearance = Object.assign({}, next);
    if (window.setOfficeAppearance) window.setOfficeAppearance(window.officeAppearance);
  }

  fetch("/api/auth/me", { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : null))
    .then((me) => { if (me && me.appearance && !window.officeAppearance) pushLook(me.appearance); })
    .catch(() => {});

  // ================= Referans =================
  async function renderReferral() {
    if (!view) return;
    const counts = view.referral.counts;
    [["pending", "acc-ref-pending"], ["valid", "acc-ref-valid"], ["rejected", "acc-ref-rejected"]].forEach(([key, id]) => {
      const node = $(id);
      if (node) node.textContent = String(counts[key] || 0);
    });
    const tiers = $("acc-ref-tiers");
    if (tiers) {
      tiers.replaceChildren(...view.referral.tiers.map((tier) => el("li", { class: "acc-tier" + (tier.done ? " is-done" : "") }, [
        el("div", { class: "acc-tier-head" }, [
          el("strong", { text: tier.reward }),
          el("span", { text: tier.progress + "/" + tier.goal }),
        ]),
        el("div", { class: "acc-bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(tier.goal), "aria-valuenow": String(tier.progress) }, [
          el("span", { style: "width:" + Math.round((tier.progress / tier.goal) * 100) + "%" }),
        ]),
        el("small", { text: tier.done ? "Açıldı — Profil Süsleri sekmesinden takabilirsin." : tier.goal + " geçerli referansta " + SLOT_LABEL[tier.slot].toLocaleLowerCase("tr") + " açılır." }),
      ])));
    }
    const people = $("acc-ref-people");
    if (people) {
      const label = { pending: "Beklemede", valid: "Geçerli", rejected: "Reddedildi" };
      people.replaceChildren(...(view.referral.people.length ? view.referral.people.slice().reverse().map((row) => el("li", {}, [
        el("span", { text: "@" + row.username }),
        el("span", { class: "acc-pill is-" + row.status, text: label[row.status] || row.status }),
      ])) : [el("li", { class: "is-empty", text: "Henüz davet ettiğin kimse yok." })]));
    }
    const input = $("acc-ref-link");
    if (input && !input.value) {
      try {
        input.value = (await api("/referral-link")).link;
      } catch (error) {
        input.value = location.origin + "/giris?ref=" + encodeURIComponent(view.username);
      }
    }
  }

  async function copyReferral() {
    const input = $("acc-ref-link");
    if (!input || !input.value) return;
    try {
      await navigator.clipboard.writeText(input.value);
    } catch (error) {
      input.select();
      document.execCommand && document.execCommand("copy");
    }
    note("acc-ref-note", "Bağlantı kopyalandı.");
  }

  // ================= Hesap: oturum açma ayrıntıları =================
  let emailShown = false;

  function paintEmail(full) {
    const value = $("row-email-value");
    const toggle = $("row-email-toggle");
    if (!value || !view) return;
    const email = view.email;
    value.replaceChildren(
      document.createTextNode(email.set ? (emailShown && full ? full : email.masked) : "Tanımlı değil"),
      email.set ? el("span", { class: "acc-pill is-pending", text: "doğrulanmamış" }) : null,
    );
    if (toggle) {
      toggle.disabled = !email.set;
      toggle.title = email.set ? "" : "Bu hesapta tanımlı e-posta yok.";
      toggle.textContent = emailShown ? "Gizle" : "Göster";
    }
  }

  function renderAccountInfo() {
    if (!view) return;
    paintEmail();
    const userRow = $("acc-username-note");
    if (userRow) {
      userRow.textContent = view.managed_by_env
        ? "Kurucu kullanıcı adı sunucu ortamında (ADMIN_USERNAME) yönetilir."
        : view.security.username_next_change
          ? "Sonraki değişiklik: " + formatDate(view.security.username_next_change)
          : "30 günde bir değiştirilebilir; topluluk, arkadaşlık ve mesaj kayıtların yeni ada taşınır.";
    }
    const userButton = $("acc-username-open");
    if (userButton) userButton.disabled = Boolean(view.managed_by_env || view.security.username_next_change);
  }

  function toggleForm(id, open) {
    const form = $(id);
    if (!form) return;
    form.classList.toggle("hidden", open === undefined ? !form.classList.contains("hidden") : !open);
    if (!form.classList.contains("hidden")) {
      const first = form.querySelector("input");
      if (first) first.focus();
    }
  }

  async function submitUsername(event) {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      const saved = await api("/username", "POST", { username: form.elements.username.value.trim(), password: form.elements.password.value });
      if (window.bcdSaveProfile) window.bcdSaveProfile({ username: saved.username });
      ["row-username-value", "row-username-value-2"].forEach((id) => { if ($(id)) $(id).textContent = saved.username; });
      form.reset();
      toggleForm("acc-username-form", false);
      await load(true);
      renderAll();
      note("acc-username-note", "Kullanıcı adın @" + saved.username + " oldu.");
    } catch (error) {
      note("acc-username-form-note", error.message, true);
    }
  }

  async function submitEmail(event) {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      const saved = await api("/email", "PUT", { email: form.elements.email.value.trim(), password: form.elements.password.value });
      view.email = saved;
      emailShown = false;
      form.reset();
      toggleForm("acc-email-form", false);
      paintEmail();
      note("acc-email-form-note", "");
    } catch (error) {
      note("acc-email-form-note", error.message, true);
    }
  }

  async function toggleEmail() {
    if (!view || !view.email.set) return;
    emailShown = !emailShown;
    if (!emailShown) return paintEmail();
    try {
      paintEmail((await api("/email")).email);
    } catch (error) {
      emailShown = false;
      paintEmail();
    }
  }

  // ================= Hesap: güvenlik =================
  function deviceLabel(agent) {
    const text = String(agent || "");
    const os = /Windows/i.test(text) ? "Windows" : /Android/i.test(text) ? "Android" : /iPhone|iPad|iOS/i.test(text) ? "iOS" : /Mac OS/i.test(text) ? "macOS" : /Linux/i.test(text) ? "Linux" : "Bilinmeyen cihaz";
    const browser = /Edg\//.test(text) ? "Edge" : /OPR\//.test(text) ? "Opera" : /Firefox\//.test(text) ? "Firefox" : /Chrome\//.test(text) ? "Chrome" : /Safari\//.test(text) ? "Safari" : /Electron/i.test(text) ? "Masaüstü uygulaması" : "Tarayıcı";
    return os + " · " + browser;
  }

  function renderSecurity() {
    if (!view) return;
    const locked = Boolean(view.managed_by_env);
    const pwForm = $("acc-password-form");
    if (pwForm) pwForm.querySelectorAll("input,button").forEach((node) => { node.disabled = locked; });
    note("acc-password-note", locked ? "Kurucu parolası sunucu ortamında (ADMIN_PASSWORD) yönetilir." : "");

    const totp = $("acc-totp");
    if (totp) {
      const on = view.security.totp_enabled;
      const status = el("p", { class: "acc-status" }, [
        el("span", { class: "acc-pill " + (on ? "is-valid" : "is-pending"), text: on ? "Etkin" : "Kapalı" }),
        on ? " Girişte doğrulama uygulamasındaki kod istenir." : " Hesabını parola dışında bir kodla da koru.",
      ]);
      const codeInput = el("input", { id: "acc-totp-code", inputmode: "numeric", maxlength: "8", placeholder: "6 haneli kod", autocomplete: "one-time-code", "aria-label": "Doğrulama kodu" });
      const children = [status];
      if (on) {
        children.push(el("div", { class: "acc-inline" }, [codeInput, el("button", { type: "button", class: "settings-button is-danger", text: "2FA'yı kapat", onclick: () => totpAction("disable") })]));
      } else {
        children.push(el("div", { id: "acc-totp-setup", class: "acc-totp-setup hidden" }, [
          el("p", { text: "Google Authenticator, Authy veya 1Password'e bu anahtarı ekle, ardından üretilen kodu gir:" }),
          el("code", { id: "acc-totp-secret" }),
          el("a", { id: "acc-totp-link", class: "settings-link", href: "#", text: "Doğrulama uygulamasında aç" }),
          el("div", { class: "acc-inline" }, [codeInput, el("button", { type: "button", class: "settings-button", text: "Etkinleştir", onclick: () => totpAction("enable") })]),
        ]));
        children.push(el("button", { id: "acc-totp-start", type: "button", class: "settings-button", text: "İki adımlı doğrulamayı kur", onclick: startTotp }));
      }
      children.push(el("small", { id: "acc-totp-note", class: "settings-note" }));
      totp.replaceChildren(...children);
    }

    const list = $("acc-sessions");
    if (list) {
      list.replaceChildren(...view.security.sessions.map((item) => el("li", { class: item.current ? "is-current" : "" }, [
        el("div", {}, [
          el("strong", { text: deviceLabel(item.agent) }),
          item.current ? el("span", { class: "acc-pill is-valid", text: "Bu cihaz" }) : null,
          el("small", { text: (item.ip || "IP yok") + " · " + formatDate(item.created_at) }),
        ]),
        item.current ? null : el("button", { type: "button", class: "settings-row-edit", text: "Oturumu kapat", onclick: () => revokeSession(item.id) }),
      ])));
      if (!view.security.sessions.length) list.append(el("li", { class: "is-empty", text: "Kayıtlı oturum yok." }));
    }
    const others = $("acc-sessions-revoke");
    if (others) others.disabled = view.security.sessions.filter((item) => !item.current).length === 0;
  }

  async function submitPassword(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (form.elements.new.value !== form.elements.repeat.value) return note("acc-password-note", "Yeni parolalar eşleşmiyor.", true);
    try {
      await api("/password", "POST", { current: form.elements.current.value, new: form.elements.new.value });
      form.reset();
      note("acc-password-note", "Parola değişti; diğer cihazlardaki oturumlar kapatıldı.");
      await load(true);
      renderSecurity();
    } catch (error) {
      note("acc-password-note", error.message, true);
    }
  }

  async function startTotp() {
    try {
      const setup = await api("/2fa/setup", "POST");
      $("acc-totp-secret").textContent = setup.secret.replace(/(.{4})/g, "$1 ").trim();
      $("acc-totp-link").href = setup.otpauth;
      $("acc-totp-setup").classList.remove("hidden");
      $("acc-totp-start").classList.add("hidden");
      $("acc-totp-code").focus();
    } catch (error) {
      note("acc-totp-note", error.message, true);
    }
  }

  async function totpAction(kind) {
    const code = ($("acc-totp-code").value || "").replace(/\s+/g, "");
    try {
      await api("/2fa/" + kind, "POST", { code });
      await load(true);
      renderSecurity();
      note("acc-totp-note", kind === "enable" ? "İki adımlı doğrulama açıldı." : "İki adımlı doğrulama kapatıldı.");
    } catch (error) {
      note("acc-totp-note", error.message, true);
    }
  }

  async function revokeSession(id) {
    try {
      await api(id ? "/sessions/" + encodeURIComponent(id) : "/sessions/revoke-others", id ? "DELETE" : "POST");
      await load(true);
      renderSecurity();
    } catch (error) {
      note("acc-sessions-note", error.message, true);
    }
  }

  // ================= Hesap: tehlike bölgesi =================
  function renderDanger() {
    if (!view) return;
    const locked = Boolean(view.managed_by_env);
    document.querySelectorAll("[data-danger-open]").forEach((button) => { button.disabled = locked; });
    note("acc-danger-note", locked ? "Kurucu hesabı devre dışı bırakılamaz veya silinemez." : "");
    const confirm = $("acc-delete-confirm");
    if (confirm) confirm.placeholder = view.username;
  }

  function openDanger(kind) {
    ["disable", "delete"].forEach((name) => toggleForm("acc-" + name + "-form", name === kind));
  }

  async function submitDanger(event, kind) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = { password: form.elements.password.value, confirm: form.elements.confirm ? form.elements.confirm.value.trim() : "" };
    if (kind === "delete" && body.confirm !== view.username) return note("acc-" + kind + "-form-note", "Onay için kullanıcı adını aynen yaz: " + view.username, true);
    try {
      await api("/" + kind, "POST", body);
      location.href = "/giris";
    } catch (error) {
      note("acc-" + kind + "-form-note", error.message, true);
    }
  }

  // ================= Gizlilik =================
  function renderPrivacy() {
    if (!view) return;
    const privacy = view.privacy;
    document.querySelectorAll('input[name="acc-visibility"]').forEach((input) => { input.checked = input.value === privacy.visibility; });
    if ($("acc-friend-requests")) $("acc-friend-requests").checked = privacy.friend_requests;
    if ($("acc-direct-messages")) $("acc-direct-messages").checked = privacy.direct_messages;
    if ($("acc-calls")) $("acc-calls").value = privacy.calls;
  }

  async function savePrivacy(change) {
    try {
      view.privacy = (await api("/privacy", "PATCH", change)).privacy;
      note("acc-privacy-note", "Gizlilik tercihi kaydedildi.");
    } catch (error) {
      note("acc-privacy-note", error.message, true);
    }
    renderPrivacy();
  }

  // ================= Bağlantılar & etkinlik =================
  const PROVIDER_ICON = { github: "GH", steam: "ST", epic: "EG", riot: "RI", twitch: "TW", kick: "K", spotify: "SP" };
  let activityPrefs = { show_activity: true, custom_games: [] };

  async function connApi(path, method, body) {
    const response = await fetch("/api/connections" + path, {
      method: method || "GET",
      credentials: "same-origin",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = typeof data.detail === "string" ? data.detail : "İşlem tamamlanamadı.";
      const error = new Error(detail);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function loadActivity() {
    try {
      const status = await connApi("/status");
      activityPrefs = status.activity || activityPrefs;
      if (view && status.connections) view.connections = status.connections;
      const guide = $("acc-connections-guide");
      if (guide) {
        guide.textContent = status.steam_api
          ? "Steam Web API bağlı. OpenID veya profil URL’si ile hesabını doğrulayabilirsin."
          : ((status.guide && status.guide.steam) || "STEAM_API_KEY yoksa Steam ID64 / profil URL’si ile bağlanabilirsin.");
      }
    } catch (_) { /* oturum yoksa sessiz */ }
  }

  function paintDetectBox(report) {
    const status = $("acc-detect-status");
    const meta = $("acc-detect-meta");
    if (!status) return;
    const activity = (report && report.activity) || (window.bcdSelfActivity && window.bcdSelfActivity()) || null;
    if (activity && activity.game_name) {
      status.className = "acc-detect-status is-on";
      status.textContent = activity.game_name + " oynuyor"
        + (activity.exe ? "  ·  " + activity.exe : "");
    } else {
      status.className = "acc-detect-status is-off";
      status.textContent = "Aktif oyun algılanmadı.";
    }
    if (meta) {
      const bits = [];
      if (report && report.source) bits.push("kaynak: " + report.source);
      if (report && report.matched_via) bits.push("eşleşme: " + report.matched_via);
      if (report && report.matched_exe) bits.push("exe: " + report.matched_exe);
      if (report && report.process_count != null) bits.push("süreç: " + report.process_count);
      if (report && Array.isArray(report.sample) && report.sample.length) {
        bits.push("örnek: " + report.sample.slice(0, 8).join(", "));
      }
      meta.textContent = bits.join(" · ");
    }
  }

  async function syncOpenAtLoginToggle() {
    const row = $("acc-open-at-login-row");
    const input = $("acc-open-at-login");
    if (!row || !input) return;
    if (!(window.bcdDesktop && window.bcdDesktop.isDesktop && window.bcdDesktop.getOpenAtLogin)) {
      row.hidden = true;
      return;
    }
    row.hidden = false;
    try {
      input.checked = Boolean(await window.bcdDesktop.getOpenAtLogin());
    } catch (_) {
      input.checked = false;
    }
  }

  function renderActivity() {
    if ($("acc-show-activity")) $("acc-show-activity").checked = activityPrefs.show_activity !== false;
    const list = $("acc-custom-games");
    if (!list) return;
    list.replaceChildren(...(activityPrefs.custom_games || []).map((game) => el("li", { class: "acc-custom-game" }, [
      el("code", { text: game.exe }),
      el("span", { text: game.name }),
      el("button", { type: "button", class: "settings-button is-ghost", text: "Sil", onclick: () => removeCustomGame(game.exe) }),
    ])));
    if (window.bcdDesktop && window.bcdDesktop.setCustomGames) {
      window.bcdDesktop.setCustomGames(activityPrefs.custom_games || []);
    }
    if (window.bcdDesktop && window.bcdDesktop.setActivityEnabled) {
      window.bcdDesktop.setActivityEnabled(activityPrefs.show_activity !== false);
    }
    syncOpenAtLoginToggle();
    paintDetectBox(null);
  }

  async function saveActivity(change) {
    try {
      activityPrefs = (await connApi("/activity", "PATCH", change)).activity;
      note("acc-activity-note", "Etkinlik tercihi kaydedildi.");
      if (change.show_activity === false && window.bcdPushActivity) window.bcdPushActivity({ clear: true });
    } catch (error) {
      note("acc-activity-note", error.message, true);
    }
    renderActivity();
  }

  async function addCustomGame() {
    const exe = ($("acc-game-exe") && $("acc-game-exe").value || "").trim();
    const name = ($("acc-game-name") && $("acc-game-name").value || "").trim();
    if (!exe || !name) return note("acc-activity-note", "exe ve oyun adı gerekli.", true);
    const next = (activityPrefs.custom_games || []).filter((item) => item.exe.toLowerCase() !== exe.toLowerCase());
    next.push({ exe, name, icon: "🎮" });
    await saveActivity({ custom_games: next });
    if ($("acc-game-exe")) $("acc-game-exe").value = "";
    if ($("acc-game-name")) $("acc-game-name").value = "";
  }

  async function removeCustomGame(exe) {
    const next = (activityPrefs.custom_games || []).filter((item) => item.exe !== exe);
    await saveActivity({ custom_games: next });
  }

  function renderConnections() {
    const box = $("acc-connections");
    if (!box || !view) return;
    const linked = new Map(view.connections.map((row) => [row.provider, row]));
    box.replaceChildren(...view.providers.map((provider) => {
      if (provider.id === "steam") return null;
      const row = linked.get(provider.id);
      const input = el("input", { maxlength: "60", placeholder: provider.name + " kullanıcı adın", "aria-label": provider.name + " kullanıcı adı" });
      const badge = row
        ? el("span", { class: "acc-pill " + (row.verified ? "is-valid" : "is-pending"), text: row.verified ? "doğrulandı" : "doğrulanmamış" })
        : null;
      return el("li", { class: "acc-connection" + (row ? " is-linked" : ""), "data-provider": provider.id }, [
        el("span", { class: "acc-connection-icon", "data-provider": provider.id, text: PROVIDER_ICON[provider.id] || "?" }),
        el("div", { class: "acc-connection-text" }, row ? [
          el("strong", { text: provider.name }),
          el("span", {}, [el("a", { href: row.url, target: "_blank", rel: "noopener noreferrer", text: row.display_name || row.handle }), badge]),
        ] : [el("strong", { text: provider.name }), input]),
        row
          ? el("button", { type: "button", class: "settings-button is-ghost", text: "Kaldır", onclick: () => unlink(provider.id) })
          : el("button", { type: "button", class: "settings-button", text: "Bağla", onclick: () => link(provider.id, input.value) }),
      ]);
    }).filter(Boolean));
    // Steam satırı (OpenID / manual kutunun altında özet)
    const steam = linked.get("steam");
    if (steam) {
      box.prepend(el("li", { class: "acc-connection is-linked", "data-provider": "steam" }, [
        el("span", { class: "acc-connection-icon", "data-provider": "steam", text: "ST" }),
        el("div", { class: "acc-connection-text" }, [
          el("strong", { text: "Steam" }),
          el("span", {}, [
            el("a", { href: steam.url, target: "_blank", rel: "noopener noreferrer", text: steam.display_name || steam.handle }),
            el("span", { class: "acc-pill " + (steam.verified ? "is-valid" : "is-pending"), text: steam.verified ? "doğrulandı" : "doğrulanmamış" }),
          ]),
        ]),
        el("button", { type: "button", class: "settings-button is-ghost", text: "Kaldır", onclick: () => unlink("steam") }),
      ]));
    }
    if ($("acc-show-connections")) $("acc-show-connections").checked = view.show_connections;
  }

  async function link(provider, handle) {
    if (!handle.trim()) return note("acc-connections-note", "Önce kullanıcı adını yaz.", true);
    try {
      if (["epic", "riot", "twitch", "spotify"].includes(provider)) {
        view.connections = (await connApi("/" + provider + "/manual", "PUT", { handle: handle.trim() })).connections;
      } else {
        view.connections = (await api("/connections/" + provider, "PUT", { handle: handle.trim() })).connections;
      }
      note("acc-connections-note", "Hesap bağlandı.");
    } catch (error) {
      note("acc-connections-note", error.message, true);
    }
    renderConnections();
  }

  async function unlink(provider) {
    try {
      try {
        view.connections = (await connApi("/" + provider, "DELETE")).connections;
      } catch (_) {
        view.connections = (await api("/connections/" + provider, "DELETE")).connections;
      }
      note("acc-connections-note", "Bağlantı kaldırıldı.");
    } catch (error) {
      note("acc-connections-note", error.message, true);
    }
    renderConnections();
  }

  async function steamManual() {
    const profile = ($("acc-steam-profile") && $("acc-steam-profile").value || "").trim();
    if (!profile) return note("acc-connections-note", "Steam ID veya profil URL’si yaz.", true);
    try {
      const data = await connApi("/steam/manual", "POST", { profile });
      view.connections = data.connections;
      note("acc-connections-note", data.steam_api ? "Steam bağlandı." : "Steam kaydedildi (API anahtarı yok; doğrulanmamış).");
    } catch (error) {
      note("acc-connections-note", error.message, true);
    }
    renderConnections();
  }

  // ================= Kablolama =================
  function renderAll() {
    renderCosmetics();
    renderCharacter();
    renderReferral();
    renderAccountInfo();
    renderSecurity();
    renderDanger();
    renderPrivacy();
    renderActivity();
    renderConnections();
  }

  const ACCOUNT_TABS = new Set(["profile", "cosmetics", "referral", "privacy", "activity", "connections", "customize"]);
  document.querySelectorAll("[data-settings-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      if (!ACCOUNT_TABS.has(button.dataset.settingsTab)) return;
      load(true).then(() => loadActivity()).then(renderAll).catch((error) => {
        if (error.status === 401) note("acc-cosmetic-note", "Bu ayarlar için oturum açmalısın.", true);
      });
    });
  });
  const opener = $("profile-open");
  if (opener) opener.addEventListener("click", () => load(true).then(() => loadActivity()).then(renderAll).catch(() => {}));
  if (window.bcdOnProfileChange) window.bcdOnProfileChange(() => paintCosmeticPreview());

  const on = (id, type, fn) => { const node = $(id); if (node) node.addEventListener(type, fn); };
  on("acc-ref-copy", "click", copyReferral);
  on("row-email-toggle", "click", toggleEmail);
  on("acc-email-open", "click", () => toggleForm("acc-email-form"));
  on("acc-email-form", "submit", submitEmail);
  on("acc-username-open", "click", () => toggleForm("acc-username-form"));
  on("acc-username-form", "submit", submitUsername);
  on("acc-password-form", "submit", submitPassword);
  on("acc-sessions-revoke", "click", () => revokeSession(""));
  on("acc-disable-form", "submit", (event) => submitDanger(event, "disable"));
  on("acc-delete-form", "submit", (event) => submitDanger(event, "delete"));
  document.querySelectorAll("[data-danger-open]").forEach((button) => button.addEventListener("click", () => openDanger(button.dataset.dangerOpen)));
  document.querySelectorAll("[data-form-cancel]").forEach((button) => button.addEventListener("click", () => toggleForm(button.dataset.formCancel, false)));
  document.querySelectorAll('input[name="acc-visibility"]').forEach((input) => input.addEventListener("change", () => savePrivacy({ visibility: input.value })));
  on("acc-friend-requests", "change", (event) => savePrivacy({ friend_requests: event.target.checked }));
  on("acc-direct-messages", "change", (event) => savePrivacy({ direct_messages: event.target.checked }));
  on("acc-calls", "change", (event) => savePrivacy({ calls: event.target.value }));
  on("acc-show-connections", "change", async (event) => {
    try {
      view.show_connections = (await api("/connections", "PATCH", { show: event.target.checked })).show_connections;
      note("acc-connections-note", view.show_connections ? "Bağlı hesaplar profil kartında görünür." : "Bağlı hesaplar profil kartında gizlendi.");
    } catch (error) {
      note("acc-connections-note", error.message, true);
    }
  });
  on("acc-show-activity", "change", (event) => saveActivity({ show_activity: event.target.checked }));
  on("acc-open-at-login", "change", (event) => {
    if (!(window.bcdDesktop && window.bcdDesktop.setOpenAtLogin)) return;
    window.bcdDesktop.setOpenAtLogin(event.target.checked);
    note("acc-activity-note", event.target.checked
      ? "Windows açılışında arka planda başlatma açıldı."
      : "Windows açılışında otomatik başlatma kapatıldı.");
  });
  on("acc-detect-rescan", "click", async () => {
    const btn = $("acc-detect-rescan");
    if (btn) { btn.disabled = true; btn.textContent = "Taranıyor…"; }
    try {
      const report = window.bcdRescanActivity
        ? await window.bcdRescanActivity()
        : await connApi("/detected-game");
      paintDetectBox(report);
      note("acc-activity-note", report && report.activity
        ? ("Algılandı: " + report.activity.game_name)
        : "Aktif oyun bulunamadı.");
    } catch (error) {
      note("acc-activity-note", error.message || "Tarama başarısız.", true);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Yeniden Tara"; }
    }
  });
  window.addEventListener("bcd:activity-detect", (event) => paintDetectBox(event.detail || null));
  on("acc-game-add", "click", addCustomGame);
  on("acc-steam-manual", "click", steamManual);

  // Steam OpenID: Valve X-Frame-Options: DENY — asla iframe / uygulama içi gömülü pencere.
  // Masaüstü: Electron ortak oturumlu popup veya sistem tarayıcısı.
  // Web/PWA: window.open popup (aynı tarayıcı çerezleri) veya tam sayfa yedek.
  let steamPopup = null;
  let steamWatch = 0;

  function clearSteamWatch() {
    if (steamWatch) window.clearInterval(steamWatch);
    steamWatch = 0;
  }

  function steamAbsolute(path) {
    try { return new URL(path, window.location.origin).href; } catch (error) { return path; }
  }

  async function steamOpenIdUrl() {
    const data = await connApi("/steam/login?format=json&popup=1");
    if (!data || !data.url) throw new Error("Steam OpenID adresi alınamadı.");
    return String(data.url);
  }

  function applySteamResult(status) {
    clearSteamWatch();
    const code = String(status || "");
    if (code === "connected" || code === "ok") {
      note("acc-connections-note", "Steam bağlandı.");
      load().then(() => {
        renderConnections();
        if (window.bcdOpenSettings) window.bcdOpenSettings("connections");
      }).catch(() => {});
      return;
    }
    const messages = {
      auth: "Steam oturumu doğrulanamadı. Tekrar giriş yapıp deneyin.",
      error: "Steam profili okunamadı.",
      invalid: "Steam OpenID doğrulaması başarısız.",
    };
    note("acc-connections-note", messages[code] || "Steam bağlantısı tamamlanamadı.", true);
  }

  async function startSteamOpenId(event) {
    if (event) event.preventDefault();
    // Önceki denemeden kalan boş overlay / popup kalmasın.
    clearSteamWatch();
    try { if (steamPopup && !steamPopup.closed) steamPopup.close(); } catch (error) { /* yok */ }
    steamPopup = null;
    note("acc-connections-note", "Steam OpenID açılıyor…");
    let url;
    try {
      url = await steamOpenIdUrl();
    } catch (error) {
      note("acc-connections-note", error.message || "Steam OpenID başlatılamadı.", true);
      return false;
    }
    const desktop = window.bcdDesktop;
    if (desktop && desktop.isDesktop && typeof desktop.openSteamAuth === "function") {
      try {
        await desktop.openSteamAuth(url);
        return false;
      } catch (error) {
        /* sistem tarayıcısına düş */
      }
    }
    if (desktop && desktop.isDesktop && typeof desktop.openExternal === "function") {
      desktop.openExternal(url);
      note("acc-connections-note", "Steam tarayıcıda açıldı. Bağlantı bitince bu pencereye dönün.");
      steamWatch = window.setInterval(() => {
        load().then(() => {
          const linked = (view && view.connections || []).some((row) => row.provider === "steam" && row.verified);
          if (linked) applySteamResult("connected");
        }).catch(() => {});
      }, 2500);
      window.setTimeout(clearSteamWatch, 180000);
      return false;
    }
    steamPopup = window.open(url, "bcd_steam_openid", "popup=yes,width=620,height=740,noopener=no");
    if (!steamPopup) {
      window.location.href = url;
      return false;
    }
    steamWatch = window.setInterval(() => {
      try {
        if (!steamPopup || steamPopup.closed) {
          clearSteamWatch();
          load().then(() => {
            const linked = (view && view.connections || []).some((row) => row.provider === "steam");
            if (linked) applySteamResult("connected");
          }).catch(() => {});
        }
      } catch (error) { /* cross-origin */ }
    }, 900);
    window.setTimeout(clearSteamWatch, 180000);
    return false;
  }

  const steamLink = $("acc-steam-openid");
  if (steamLink) {
    steamLink.setAttribute("rel", "noopener");
    steamLink.addEventListener("click", startSteamOpenId);
  }
  window.addEventListener("message", (event) => {
    if (event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.type !== "bcd-steam") return;
    applySteamResult(data.status || "connected");
  });
  if (window.bcdDesktop && typeof window.bcdDesktop.onSteamConnected === "function") {
    window.bcdDesktop.onSteamConnected((payload) => applySteamResult((payload && payload.status) || "connected"));
  }

  window.bcdAccount = { load, view: () => view, applySteamResult, startSteamOpenId };
})();
