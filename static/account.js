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
  const SLOT_LABEL = { frame: "Avatar çerçevesi", plate: "İsim plakası", effect: "Profil efekti" };
  const SLOT_HINT = {
    frame: "Avatarınızın çevresinde yaratıcı bir çerçeve.",
    plate: "Üye listelerinde ve mesajlarda adınızın arkasındaki arka plan.",
    effect: "Profil kartınızın üzerinde oynayan bir animasyon.",
  };

  /* Çerçeve: halka dışta, süslemeler halka dışında — yüzü kapatmaz */
  const COSMETIC_ART = {
    none: '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="18" fill="none" stroke="currentColor" stroke-width="3"/><path d="M20 20l24 24" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
    "gece-taci": '<svg viewBox="0 0 120 120" aria-hidden="true"><defs><linearGradient id="gt-gold" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f6e27a"/><stop offset="1" stop-color="#c9a23f"/></linearGradient><linearGradient id="gt-gem" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#c4b5fd"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs><circle cx="60" cy="64" r="38" fill="none" stroke="url(#gt-gold)" stroke-width="3.5"/><circle cx="60" cy="64" r="34" fill="none" stroke="rgba(246,226,122,0.28)" stroke-width="1.4"/><path d="M42 30 L46 12 L52 24 L60 8 L68 24 L74 12 L78 30 Z" fill="url(#gt-gold)" stroke="#a8842a" stroke-width="1"/><circle cx="60" cy="16" r="3.2" fill="#fff7d6"/><path d="M14 88 L24 72 L34 86 L26 100 Z" fill="url(#gt-gem)"/><path d="M20 98 L30 84 L38 96 L30 108 Z" fill="#a78bfa" opacity="0.9"/><path d="M96 90 L106 74 L114 92 L104 102 Z" fill="url(#gt-gem)" opacity="0.92"/></svg>',
    sakura: '<svg viewBox="0 0 120 120" aria-hidden="true"><defs><linearGradient id="sk-ring" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fda4d0"/><stop offset="1" stop-color="#ec4899"/></linearGradient></defs><circle cx="60" cy="64" r="38" fill="none" stroke="url(#sk-ring)" stroke-width="3.2" stroke-dasharray="5 6"/><g fill="#f9a8d4"><circle cx="28" cy="28" r="6"/><circle cx="36" cy="22" r="5"/><circle cx="34" cy="32" r="4.5"/><circle cx="96" cy="96" r="6"/><circle cx="104" cy="90" r="4.5"/><circle cx="98" cy="102" r="4"/></g><circle cx="32" cy="27" r="1.7" fill="#fff"/><circle cx="100" cy="96" r="1.5" fill="#fff"/></svg>',
    "neon-altin": '<svg viewBox="0 0 120 120" aria-hidden="true"><defs><linearGradient id="na-ring" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fde68a"/><stop offset="0.5" stop-color="#d4af37"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs><circle cx="60" cy="60" r="40" fill="none" stroke="url(#na-ring)" stroke-width="3.8"/><circle cx="60" cy="60" r="35" fill="none" stroke="#22d3ee" stroke-width="1.2" opacity="0.55"/><path d="M60 12 L65 28 L60 25 L55 28 Z" fill="#fde68a"/><path d="M60 108 L55 92 L60 95 L65 92 Z" fill="#22d3ee"/></svg>',
    aurora: '<svg viewBox="0 0 120 120" aria-hidden="true"><defs><linearGradient id="au-ring" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#34d399"/><stop offset="0.5" stop-color="#22d3ee"/><stop offset="1" stop-color="#818cf8"/></linearGradient></defs><circle cx="60" cy="60" r="39" fill="none" stroke="url(#au-ring)" stroke-width="3.6"/><path d="M16 36 C32 14 58 16 70 34 C80 50 100 46 108 30" fill="none" stroke="#34d399" stroke-width="3" opacity="0.75"/><path d="M14 50 C34 28 60 34 72 48 C84 62 102 56 110 42" fill="none" stroke="#22d3ee" stroke-width="2.4" opacity="0.65"/></svg>',
    obsidyen: '<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="39" fill="none" stroke="#3f3f46" stroke-width="4.2"/><circle cx="60" cy="60" r="34" fill="none" stroke="#ef4444" stroke-width="1.4" opacity="0.65"/><path d="M60 10 L70 30 L60 26 L50 30 Z" fill="#ef4444"/><path d="M14 86 L28 70 L34 84 Z" fill="#71717a"/><path d="M106 86 L92 70 L86 84 Z" fill="#71717a"/></svg>',
    ember: '<svg viewBox="0 0 120 120" aria-hidden="true"><defs><linearGradient id="em-ring" x1="0" y1="1" x2="1" y2="0"><stop stop-color="#f97316"/><stop offset="1" stop-color="#ef4444"/></linearGradient></defs><circle cx="60" cy="60" r="39" fill="none" stroke="url(#em-ring)" stroke-width="3.6"/><path d="M60 8 C50 24 50 34 60 46 C70 34 70 24 60 8 Z" fill="#fb923c"/><circle cx="22" cy="92" r="3.2" fill="#f97316"/><circle cx="98" cy="88" r="2.6" fill="#fdba74"/><circle cx="78" cy="104" r="2.2" fill="#ef4444"/></svg>',
    elci: '<svg viewBox="0 0 120 120" aria-hidden="true"><defs><linearGradient id="el-ring" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#5865f2"/><stop offset="0.33" stop-color="#eb459e"/><stop offset="0.66" stop-color="#57f287"/><stop offset="1" stop-color="#fee75c"/></linearGradient></defs><circle cx="60" cy="60" r="40" fill="none" stroke="url(#el-ring)" stroke-width="4.2"/><circle cx="60" cy="60" r="34" fill="none" stroke="url(#el-ring)" stroke-width="1.4" opacity="0.4"/><path d="M60 12 L65 26 L60 24 L55 26 Z" fill="#fee75c"/></svg>',
  };

  /* Seçici thumb: plaka banner önizlemesi (isim kartına basılmaz) */
  const PLATE_ART = {
    none: COSMETIC_ART.none,
    "gece-taci": '<svg viewBox="0 0 220 64" aria-hidden="true"><defs><linearGradient id="pg" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#151328"/><stop offset="0.55" stop-color="#2a2460"/><stop offset="1" stop-color="#1a1440"/></linearGradient><linearGradient id="pgem" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#ddd6fe"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs><rect width="220" height="64" rx="12" fill="url(#pg)"/><circle cx="28" cy="32" r="16" fill="#3b3a8a"/><text x="54" y="28" fill="#fff" font-size="11" font-weight="700" font-family="system-ui">Önizleme</text><text x="54" y="44" fill="#a5b4fc" font-size="8" font-family="system-ui">@kullanici</text><path d="M168 40 L178 18 L188 36 L182 52 Z" fill="url(#pgem)"/><path d="M184 44 L194 24 L204 42 L196 54 Z" fill="#a78bfa"/><path d="M150 18 L156 8 L162 18 L156 22 Z" fill="#f6e27a"/></svg>',
    sakura: '<svg viewBox="0 0 220 64" aria-hidden="true"><defs><linearGradient id="ps" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#4a1530"/><stop offset="1" stop-color="#9d174d"/></linearGradient></defs><rect width="220" height="64" rx="12" fill="url(#ps)"/><circle cx="28" cy="32" r="16" fill="#f9a8d4"/><text x="54" y="28" fill="#fff" font-size="11" font-weight="700" font-family="system-ui">Önizleme</text><text x="54" y="44" fill="#fbcfe8" font-size="8" font-family="system-ui">@kullanici</text><g fill="#f9a8d4"><circle cx="178" cy="22" r="6"/><circle cx="186" cy="18" r="5"/><circle cx="184" cy="28" r="5"/><circle cx="198" cy="40" r="6"/><circle cx="206" cy="36" r="4"/></g></svg>',
    "neon-altin": '<svg viewBox="0 0 220 64" aria-hidden="true"><rect width="220" height="64" rx="12" fill="#12141a" stroke="#d4af37" stroke-width="1.5"/><circle cx="28" cy="32" r="16" fill="#1f2430"/><text x="54" y="28" fill="#f2c94c" font-size="11" font-weight="700" font-family="system-ui">Önizleme</text><text x="54" y="44" fill="#22d3ee" font-size="8" font-family="system-ui">@kullanici</text><circle cx="190" cy="32" r="14" fill="none" stroke="#d4af37" stroke-width="2"/><circle cx="190" cy="32" r="8" fill="none" stroke="#22d3ee" stroke-width="1.2"/></svg>',
    aurora: '<svg viewBox="0 0 220 64" aria-hidden="true"><defs><linearGradient id="pa" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#042f2e"/><stop offset="1" stop-color="#164e63"/></linearGradient></defs><rect width="220" height="64" rx="12" fill="url(#pa)"/><circle cx="28" cy="32" r="16" fill="#0f766e"/><text x="54" y="28" fill="#ecfdf5" font-size="11" font-weight="700" font-family="system-ui">Önizleme</text><text x="54" y="44" fill="#99f6e4" font-size="8" font-family="system-ui">@kullanici</text><path d="M150 44 C165 20 185 18 210 36" fill="none" stroke="#34d399" stroke-width="3" opacity="0.8"/><path d="M148 52 C168 30 190 28 212 48" fill="none" stroke="#22d3ee" stroke-width="2" opacity="0.7"/></svg>',
    obsidyen: '<svg viewBox="0 0 220 64" aria-hidden="true"><rect width="220" height="64" rx="12" fill="#0c0c0e" stroke="#3f3f46" stroke-width="1"/><circle cx="28" cy="32" r="16" fill="#27272a"/><text x="54" y="28" fill="#f4f4f5" font-size="11" font-weight="700" font-family="system-ui">Önizleme</text><text x="54" y="44" fill="#a1a1aa" font-size="8" font-family="system-ui">@kullanici</text><path d="M176 18 L196 32 L176 52 L168 32 Z" fill="#ef4444" opacity="0.85"/><path d="M196 24 L210 36 L196 48 L190 36 Z" fill="#71717a"/></svg>',
    ember: '<svg viewBox="0 0 220 64" aria-hidden="true"><defs><linearGradient id="pe" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#431407"/><stop offset="1" stop-color="#7c2d12"/></linearGradient></defs><rect width="220" height="64" rx="12" fill="url(#pe)"/><circle cx="28" cy="32" r="16" fill="#ea580c"/><text x="54" y="28" fill="#fff7ed" font-size="11" font-weight="700" font-family="system-ui">Önizleme</text><text x="54" y="44" fill="#fdba74" font-size="8" font-family="system-ui">@kullanici</text><path d="M186 46 C178 34 180 26 188 18 C196 26 198 34 190 46 Z" fill="#fb923c"/><circle cx="170" cy="42" r="2.5" fill="#f97316"/><circle cx="204" cy="36" r="2" fill="#fdba74"/></svg>',
    elci: '<svg viewBox="0 0 220 64" aria-hidden="true"><defs><linearGradient id="pel" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#5865f2"/><stop offset="0.5" stop-color="#eb459e"/><stop offset="1" stop-color="#57f287"/></linearGradient></defs><rect width="220" height="64" rx="12" fill="url(#pel)"/><circle cx="28" cy="32" r="16" fill="rgba(0,0,0,0.25)"/><text x="54" y="28" fill="#fff" font-size="11" font-weight="700" font-family="system-ui">Önizleme</text><text x="54" y="44" fill="rgba(255,255,255,0.8)" font-size="8" font-family="system-ui">@kullanici</text><circle cx="190" cy="32" r="12" fill="none" stroke="#fee75c" stroke-width="2"/></svg>',
  };

  /* Karttaki isim plakasının sağ süsü — metin yok, sadece süs */
  const PLATE_DECO = {
    "gece-taci": '<svg viewBox="0 0 48 36" aria-hidden="true"><defs><linearGradient id="pd-g" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#ddd6fe"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs><path d="M8 28 L16 8 L26 24 L20 34 Z" fill="url(#pd-g)"/><path d="M22 30 L30 12 L40 28 L32 36 Z" fill="#a78bfa"/><path d="M2 10 L6 2 L10 10 L6 14 Z" fill="#f6e27a"/></svg>',
    sakura: '<svg viewBox="0 0 48 36" aria-hidden="true"><g fill="#f9a8d4"><circle cx="18" cy="12" r="5"/><circle cx="26" cy="8" r="4"/><circle cx="24" cy="16" r="4"/><circle cx="34" cy="22" r="5"/><circle cx="40" cy="18" r="3.5"/></g><circle cx="20" cy="11" r="1.3" fill="#fff"/></svg>',
    "neon-altin": '<svg viewBox="0 0 48 36" aria-hidden="true"><circle cx="28" cy="18" r="12" fill="none" stroke="#d4af37" stroke-width="2"/><circle cx="28" cy="18" r="6" fill="none" stroke="#22d3ee" stroke-width="1.2"/></svg>',
    aurora: '<svg viewBox="0 0 48 36" aria-hidden="true"><path d="M4 28 C14 8 28 6 40 20" fill="none" stroke="#34d399" stroke-width="2.5"/><path d="M2 32 C16 14 30 14 44 28" fill="none" stroke="#22d3ee" stroke-width="2"/></svg>',
    obsidyen: '<svg viewBox="0 0 48 36" aria-hidden="true"><path d="M14 4 L30 18 L14 34 L8 18 Z" fill="#ef4444" opacity="0.9"/><path d="M28 8 L42 18 L28 30 L22 18 Z" fill="#71717a"/></svg>',
    ember: '<svg viewBox="0 0 48 36" aria-hidden="true"><path d="M28 32 C20 20 22 12 30 4 C38 12 40 20 32 32 Z" fill="#fb923c"/><circle cx="12" cy="24" r="2.2" fill="#f97316"/><circle cx="40" cy="18" r="1.8" fill="#fdba74"/></svg>',
    elci: '<svg viewBox="0 0 48 36" aria-hidden="true"><circle cx="28" cy="18" r="11" fill="none" stroke="#fee75c" stroke-width="2"/><circle cx="28" cy="18" r="5" fill="#57f287" opacity="0.8"/></svg>',
  };

  const EFFECT_ART = {
    none: COSMETIC_ART.none,
    "gece-taci": '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="18" cy="16" r="1.5" fill="#fff"/><circle cx="42" cy="12" r="2" fill="#c7d2fe"/><circle cx="52" cy="28" r="1.2" fill="#fff"/><circle cx="24" cy="40" r="1.8" fill="#a5b4fc"/><circle cx="46" cy="48" r="1.4" fill="#fff"/><path d="M12 52h40" stroke="#818cf8" stroke-width="2" opacity="0.4"/></svg>',
    sakura: '<svg viewBox="0 0 64 64" aria-hidden="true"><g fill="#f9a8d4"><circle cx="16" cy="14" r="3"/><circle cx="22" cy="12" r="2.5"/><circle cx="20" cy="18" r="2.5"/><circle cx="40" cy="28" r="3"/><circle cx="48" cy="40" r="2.5"/><circle cx="30" cy="48" r="3"/></g></svg>',
    "neon-altin": '<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="8" y="8" width="48" height="48" rx="12" fill="none" stroke="#d4af37" stroke-width="2"/><rect x="14" y="14" width="36" height="36" rx="10" fill="none" stroke="#22d3ee" stroke-width="1.2" opacity="0.7"/></svg>',
    aurora: '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M6 40 C18 18 30 18 38 34 C46 50 58 44 62 28" fill="none" stroke="#34d399" stroke-width="3"/><path d="M4 48 C20 28 34 30 42 42 C50 54 60 50 64 38" fill="none" stroke="#22d3ee" stroke-width="2"/></svg>',
    obsidyen: '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="20" cy="20" r="1.5" fill="#ef4444"/><circle cx="44" cy="18" r="1" fill="#a1a1aa"/><circle cx="36" cy="36" r="1.4" fill="#ef4444"/><circle cx="18" cy="46" r="1.1" fill="#71717a"/><path d="M10 54 L54 10" stroke="#3f3f46" stroke-width="2"/></svg>',
    ember: '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M32 12 C24 26 24 34 32 46 C40 34 40 26 32 12 Z" fill="#fb923c"/><circle cx="18" cy="44" r="2" fill="#f97316"/><circle cx="48" cy="40" r="1.6" fill="#fdba74"/><circle cx="36" cy="52" r="1.4" fill="#ef4444"/></svg>',
    elci: '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="22" fill="none" stroke="#5865f2" stroke-width="2"/><circle cx="32" cy="32" r="14" fill="none" stroke="#eb459e" stroke-width="2"/><circle cx="32" cy="32" r="6" fill="#57f287"/></svg>',
  };

  function equipped() {
    return (view && view.cosmetics.equipped) || { frame: "none", plate: "none", effect: "none" };
  }

  function itemName(slot, id) {
    const item = ((view && view.cosmetics.catalog[slot]) || []).find((row) => row.id === id);
    return item ? item.name : "Yok";
  }

  function cosmeticArt(slot, id) {
    if (slot === "plate") return PLATE_ART[id] || PLATE_ART.none;
    if (slot === "effect") return EFFECT_ART[id] || EFFECT_ART.none;
    return COSMETIC_ART[id] || COSMETIC_ART.none;
  }

  function paintCosmeticPreview(selection) {
    const current = selection || equipped();
    const profile = window.bcdProfile ? window.bcdProfile() : {};
    document.querySelectorAll("[data-cosmetic-card]").forEach((card) => {
      card.dataset.frame = current.frame;
      card.dataset.plate = current.plate;
      card.dataset.effect = current.effect;
      const frameNode = card.querySelector(".acc-card-frame");
      if (frameNode) {
        frameNode.innerHTML = current.frame && current.frame !== "none" ? COSMETIC_ART[current.frame] || "" : "";
      }
      const plateDeco = card.querySelector(".acc-card-plate-deco");
      if (plateDeco) {
        const deco = current.plate && current.plate !== "none" ? (PLATE_DECO[current.plate] || "") : "";
        plateDeco.innerHTML = deco;
        plateDeco.hidden = !deco;
      }
    });
    const name = $("acc-card-name");
    if (name) name.textContent = profile.name || "—";
    const handle = $("acc-card-handle");
    if (handle) handle.textContent = "@" + ((view && view.username) || profile.username || "kullanici");
    const img = $("acc-card-avatar-img");
    const letter = $("acc-card-avatar-initial");
    const hasAvatar = Boolean(profile.avatar);
    if (img) {
      img.hidden = !hasAvatar;
      if (hasAvatar) img.src = profile.avatar;
    }
    if (letter) {
      letter.hidden = hasAvatar;
      letter.setAttribute("aria-hidden", hasAvatar ? "true" : "false");
      if (!hasAvatar) letter.textContent = (profile.name || "?").trim().charAt(0).toLocaleUpperCase("tr") || "?";
    }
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
    box.replaceChildren(...Object.keys(SLOT_LABEL).map((slot) => el("div", { class: "acc-slot acc-slot-" + slot }, [
      el("p", { class: "acc-slot-title", text: SLOT_LABEL[slot] }),
      el("p", { class: "acc-slot-hint", text: SLOT_HINT[slot] }),
      el("div", { class: "acc-swatches acc-swatches-" + slot, role: "radiogroup", "aria-label": SLOT_LABEL[slot] }, view.cosmetics.catalog[slot].map((item) => {
        const on = current[slot] === item.id;
        const art = el("span", { class: "acc-swatch-art", "data-look": item.id, "data-slot": slot });
        art.innerHTML = cosmeticArt(slot, item.id);
        return el("button", {
          type: "button",
          role: "radio",
          class: "acc-swatch acc-swatch-" + slot + (on ? " is-on" : "") + (item.unlocked ? "" : " is-locked"),
          "aria-checked": on ? "true" : "false",
          "data-slot": slot,
          "data-item": item.id,
          title: item.unlocked ? item.name : item.referrals + " geçerli referansla açılır",
          onmouseenter: () => paintCosmeticPreview(Object.assign({}, equipped(), { [slot]: item.id })),
          onmouseleave: () => paintCosmeticPreview(),
          onclick: () => equip(slot, item),
        }, [
          art,
          el("span", { class: "acc-swatch-name", text: item.name }),
          item.unlocked ? null : el("span", { class: "acc-swatch-lock", "aria-label": "Kilitli" }, [
            el("span", { class: "acc-lock-badge", text: "🔒" }),
          ]),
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
  const LOOK_COLORS = [["face", "Yüz"], ["hair", "Saç"], ["top", "Üst"], ["bottom", "Alt"], ["shoes", "Ayakkabı"], ["eyes", "Göz"]];
  const MODEL_LABEL = {
    hat: { none: "Yok", cap: "Kep", beanie: "Bere", bucket: "Balıkçı", tophat: "Silindir", fedora: "Fötr", cowboy: "Kovboy", wizard: "Büyücü", headband: "Bandana", crown: "Taç", halo: "Hale", horns: "Boynuz" },
    glasses: { none: "Yok", round: "Yuvarlak", shades: "Güneş", square: "Kare", aviator: "Pilot", monocle: "Monokl", goggles: "Goggle", visor: "Vizör" },
    outfit: { hoodie: "Kapüşonlu", jacket: "Ceket", tee: "Tişört", suit: "Takım", vest: "Yelek", polo: "Polo", sweater: "Kazak", bomber: "Bomber" },
    headphones: { none: "Yok", on: "Klasik", neon: "Neon", gaming: "Oyuncu", cat: "Kedi kulak" },
    hair_style: { short: "Kısa", bald: "Kel", crop: "Kırpık", fade: "Fade", buzz: "Sıfır", spikes: "Diken", quiff: "Kabarık", undercut: "Undercut", mohawk: "Mohawk", afro: "Afro", curly: "Kıvırcık", long: "Uzun", bob: "Küt", ponytail: "At kuyruğu", bun: "Topuz", braid: "Örgü" },
    beard: { none: "Yok", stubble: "Tıraş izi", mustache: "Bıyık", goatee: "Keçi sakal", full: "Gür sakal", chinstrap: "Çene sakalı" },
    backpack: { none: "Yok", pack: "Sırt çantası", sling: "Çapraz" },
    cape: { none: "Yok", short: "Kısa pelerin", long: "Uzun pelerin" },
    face_mark: { none: "Yok", blush: "Allık", freckles: "Çiller", scar: "Yara izi" },
  };
  const MODEL_TITLE = {
    hair_style: "Saç modeli", beard: "Sakal / bıyık", outfit: "Kıyafet", headphones: "Kulaklık", hat: "Başlık",
    glasses: "Gözlük", backpack: "Çanta", cape: "Pelerin", face_mark: "Yüz detayı",
  };
  const MODEL_FRAME = { hair_style: "head", beard: "head", hat: "head", glasses: "head", headphones: "head", face_mark: "head", outfit: "body", backpack: "back", cape: "back" };
  const TABS = [
    { id: "presets", label: "Hazır", models: [] },
    { id: "hair", label: "Saç & Sakal", models: ["hair_style", "beard"], colors: ["hair"] },
    { id: "face", label: "Yüz", models: ["face_mark", "glasses"], colors: ["face", "eyes"] },
    { id: "outfit", label: "Kıyafet", models: ["outfit"], colors: ["top", "trim", "bottom", "shoes"] },
    { id: "extras", label: "Aksesuar", models: ["hat", "headphones", "backpack", "cape"], colors: ["accent"] },
  ];
  const COLOR_LABEL = { face: "Ten rengi", hair: "Saç rengi", eyes: "Göz rengi", top: "Üst rengi", trim: "Detay / yaka rengi", bottom: "Alt rengi", shoes: "Ayakkabı rengi", accent: "Aksesuar rengi" };
  const SWATCHES = {
    face: ["#fde3cf", "#f6d2b4", "#f0c2a0", "#e0a97f", "#c68b5e", "#a06a42", "#7a4a2b", "#4e2e1b"],
    hair: ["#0d0a08", "#1f1610", "#3a2418", "#5c3a21", "#8a5a2b", "#c28e4a", "#e8c98b", "#b8411f", "#9aa0a6", "#f1f1f1", "#2563eb", "#9333ea", "#ec4899", "#10b981"],
    eyes: ["#2c2018", "#5b3a1e", "#3b6e9c", "#2f7d55", "#6b7280", "#7c3aed"],
    top: ["#2563eb", "#0ea5e9", "#10b981", "#84cc16", "#f59e0b", "#ef4444", "#ec4899", "#8b5cf6", "#111827", "#f8fafc", "#6b7280", "#7c2d12"],
    trim: ["#111827", "#f8fafc", "#ef4444", "#f59e0b", "#10b981", "#2563eb", "#8b5cf6", "#6b7280"],
    bottom: ["#262a36", "#111827", "#374151", "#1e3a8a", "#78350f", "#4d7c0f", "#d6c7a1", "#f8fafc"],
    shoes: ["#17120e", "#f1f1f1", "#ef4444", "#2563eb", "#f59e0b", "#10b981", "#6b7280", "#7c2d12"],
    accent: ["#da373c", "#2563eb", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6", "#111827", "#f8fafc"],
  };
  const OPTIONAL_COLORS = ["accent", "trim"];
  const PRESETS = [
    { name: "Ofis çalışanı", look: { top: "#f8fafc", trim: "#2563eb", bottom: "#1f2937", outfit: "suit", hair_style: "undercut", glasses: "square", beard: "none" } },
    { name: "Yazılımcı", look: { top: "#111827", bottom: "#374151", shoes: "#f1f1f1", outfit: "hoodie", hair_style: "curly", beard: "stubble", headphones: "gaming", accent: "#10b981", glasses: "round" } },
    { name: "Sanatçı", look: { top: "#ec4899", bottom: "#1e3a8a", outfit: "sweater", hair_style: "ponytail", hat: "beanie", face_mark: "freckles", accent: "#f59e0b" } },
    { name: "Kovboy", look: { top: "#92400e", bottom: "#1e3a8a", shoes: "#3b2314", outfit: "jacket", hat: "cowboy", beard: "mustache", hair_style: "short" } },
    { name: "Büyücü", look: { top: "#4c1d95", trim: "#f59e0b", bottom: "#1f2937", outfit: "sweater", hat: "wizard", beard: "full", hair: "#e5e7eb", hair_style: "long", cape: "long" } },
    { name: "Sporcu", look: { top: "#ef4444", trim: "#f8fafc", bottom: "#111827", shoes: "#f8fafc", outfit: "bomber", hair_style: "buzz", glasses: "shades", headphones: "on" } },
    { name: "Gezgin", look: { top: "#4d7c0f", bottom: "#78350f", outfit: "vest", hair_style: "braid", hat: "bucket", backpack: "pack", beard: "goatee" } },
    { name: "Neon", look: { top: "#7c3aed", trim: "#22d3ee", bottom: "#0f172a", outfit: "jacket", hair_style: "mohawk", hair: "#22d3ee", glasses: "visor", headphones: "neon", accent: "#22d3ee" } },
  ];
  const LOOK_DEFAULT_LOCAL = {
    face: "#f0c2a0", hair: "#1f1610", top: "#2563eb", bottom: "#262a36", shoes: "#17120e",
    hat: "none", glasses: "none", outfit: "hoodie", headphones: "none",
    hair_style: "short", backpack: "none", cape: "none", face_mark: "none",
    beard: "none", eyes: "#2c2018", accent: "", trim: "",
  };
  let look = null;
  let lookTimer = 0;
  let activeTab = "presets";
  let thumbSeq = 0;

  function paintCharacter() {
    const figure = $("acc-figure");
    if (!figure || !look) return;
    LOOK_COLORS.forEach(([key]) => figure.style.setProperty("--look-" + key, look[key]));
    figure.dataset.hat = look.hat || "none";
    figure.dataset.glasses = look.glasses || "none";
    figure.dataset.outfit = look.outfit || "hoodie";
    figure.dataset.headphones = look.headphones || "none";
    figure.dataset.hair = look.hair_style || "short";
    figure.dataset.backpack = look.backpack || "none";
    figure.dataset.cape = look.cape || "none";
    figure.dataset.mark = look.face_mark || "none";
    // 3D önizleme (modules/avatar_preview.js): odadaki gerçek karakter bileşeniyle; yoksa yukarıdaki SVG kalır.
    if (window.bcdAvatarPreview) window.bcdAvatarPreview.update(look);
  }

  // Önizleme modülü (ES modülü) bu betikten sonra yüklenir: hazır olunca son görünüm hemen çizilir.
  window.addEventListener("bcd:avatar-preview-ready", () => { paintCharacter(); fillThumbs(); });

  function colorRow(key) {
    const optional = OPTIONAL_COLORS.includes(key);
    const swatches = SWATCHES[key] || [];
    const value = look[key] || "";
    const row = el("div", { class: "acc-look-colors", "data-color-row": key }, [
      el("span", { class: "acc-look-colors-title", text: COLOR_LABEL[key] || key }),
      el("div", { class: "acc-swatches" }, [
        optional ? el("button", { type: "button", class: "acc-swatch is-auto" + (value ? "" : " is-on"), title: "Otomatik", "aria-label": "Otomatik renk", "data-look-key": key, "data-swatch": "", onclick: () => changeLook(key, "") }, [el("span", { text: "A" })]) : null,
        ...swatches.map((hex) => el("button", {
          type: "button", class: "acc-swatch" + (value.toLowerCase() === hex ? " is-on" : ""), title: hex, "aria-label": hex,
          style: "background:" + hex, "data-look-key": key, "data-swatch": hex, onclick: () => changeLook(key, hex),
        })),
        el("input", { type: "color", class: "acc-swatch-picker", value: value || swatches[0] || "#888888", "data-look-key": key, "aria-label": (COLOR_LABEL[key] || key) + " seç", oninput: (event) => changeLook(key, event.target.value) }),
      ].filter(Boolean)),
    ]);
    return row;
  }

  function tile(key, model) {
    const label = (MODEL_LABEL[key] && MODEL_LABEL[key][model]) || model;
    return el("button", {
      type: "button", role: "radio", class: "acc-tile" + (look[key] === model ? " is-on" : ""),
      "aria-checked": look[key] === model ? "true" : "false",
      "data-look-key": key, "data-look-model": model, title: label,
      onclick: () => changeLook(key, model),
    }, [
      el("span", { class: "acc-tile-pic" + (model === "none" ? " is-none" : ""), "data-thumb-key": key, "data-thumb-model": model }, model === "none" ? [el("span", { text: "∅" })] : []),
      el("span", { class: "acc-tile-name", text: label }),
    ]);
  }

  // Küçük resimler: yalnız görünen sekme için, sırayla ve önbellekle çizilir (WebGL yoksa metin kutuları kalır).
  async function fillThumbs() {
    const seq = (thumbSeq += 1);
    if (!window.bcdAvatarPreview || !window.bcdAvatarPreview.thumb || !look) return;
    const pics = Array.from(document.querySelectorAll("[data-thumb-key]")).filter((pic) => pic.dataset.thumbModel !== "none" && !pic.dataset.thumbDone);
    const base = Object.assign({}, look);
    for (const pic of pics) {
      if (seq !== thumbSeq) return;
      const key = pic.dataset.thumbKey;
      const variant = Object.assign({}, base, { [key]: pic.dataset.thumbModel });
      if (variant.top === "#2563eb") variant.top = "#2564eb"; // varsayılan (orijinal boyalı) görünümle karışmasın
      if (key === "hair_style" && variant.hat !== "none") variant.hat = "none";
      const url = await window.bcdAvatarPreview.thumb(variant, MODEL_FRAME[key] || "full");
      if (seq !== thumbSeq || !pic.isConnected) return;
      if (url) {
        pic.dataset.thumbDone = "1";
        pic.replaceChildren(el("img", { src: url, alt: "", draggable: "false", loading: "lazy" }));
      }
    }
  }

  function applyPreset(values) {
    Object.assign(look, LOOK_DEFAULT_LOCAL, values);
    view.appearance = Object.assign({}, look);
    renderCharacter();
    queueLook();
  }

  function randomLook() {
    const models = (view.appearance_options && view.appearance_options.models) || {};
    const pickFrom = (list) => list[Math.floor(Math.random() * list.length)];
    const next = Object.assign({}, LOOK_DEFAULT_LOCAL);
    Object.keys(SWATCHES).forEach((key) => { if (key !== "accent" && key !== "trim") next[key] = pickFrom(SWATCHES[key]); });
    Object.keys(models).forEach((key) => {
      const list = models[key];
      const rare = ["hat", "glasses", "headphones", "backpack", "cape", "face_mark", "beard"].includes(key);
      next[key] = rare && Math.random() < 0.55 ? "none" : pickFrom(list.filter((item) => item !== "none" || !rare).length ? list.filter((item) => item !== "none" || !rare) : list);
    });
    if (Math.random() < 0.5) next.accent = pickFrom(SWATCHES.accent);
    return next;
  }

  function renderCharacter() {
    const box = $("acc-look-controls");
    if (!box || !view) return;
    look = Object.assign({}, LOOK_DEFAULT_LOCAL, view.appearance);
    const models = (view.appearance_options && view.appearance_options.models) || {};
    const tabBar = el("div", { class: "acc-look-tabs", role: "tablist" }, TABS.map((tab) => el("button", {
      type: "button", role: "tab", class: "acc-look-tab" + (tab.id === activeTab ? " is-on" : ""), "aria-selected": tab.id === activeTab ? "true" : "false",
      "data-look-tab": tab.id, text: tab.label,
      onclick: () => { activeTab = tab.id; renderCharacter(); },
    })));
    const current = TABS.find((tab) => tab.id === activeTab) || TABS[0];
    let body;
    if (current.id === "presets") {
      body = el("div", { class: "acc-presets" }, PRESETS.map((preset) => el("button", {
        type: "button", class: "acc-preset", "data-preset": preset.name, onclick: () => applyPreset(preset.look),
      }, [
        el("span", { class: "acc-preset-chips" }, ["top", "hair", "bottom"].map((key) => el("i", { style: "background:" + (preset.look[key] || LOOK_DEFAULT_LOCAL[key]) }))),
        el("span", { class: "acc-preset-name", text: preset.name }),
      ])));
    } else {
      body = el("div", { class: "acc-look-body" }, [
        ...current.models.filter((key) => models[key]).map((key) => el("div", { class: "acc-look-block" }, [
          el("h4", { class: "acc-look-block-title", text: MODEL_TITLE[key] }),
          el("div", { class: "acc-tiles", role: "radiogroup", "aria-label": MODEL_TITLE[key] }, models[key].map((model) => tile(key, model))),
        ])),
        el("div", { class: "acc-look-block" }, [
          el("h4", { class: "acc-look-block-title", text: "Renkler" }),
          ...(current.colors || []).map(colorRow),
        ]),
      ]);
    }
    const tools = el("div", { class: "acc-look-tools" }, [
      el("button", { type: "button", class: "settings-button is-ghost", "data-look-random": "", text: "🎲 Rastgele", onclick: () => applyPreset(randomLook()) }),
      el("button", { type: "button", class: "settings-button is-ghost", "data-look-reset": "", text: "Varsayılana döndür", onclick: () => applyPreset({}) }),
    ]);
    box.replaceChildren(tabBar, body, tools);
    paintCharacter();
    fillThumbs();
  }

  function changeLook(key, value) {
    look[key] = value;
    document.querySelectorAll('[data-look-model][data-look-key="' + key + '"]').forEach((chip) => {
      const on = chip.dataset.lookModel === value;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-checked", on ? "true" : "false");
    });
    document.querySelectorAll('[data-swatch][data-look-key="' + key + '"]').forEach((sw) => {
      sw.classList.toggle("is-on", sw.dataset.swatch.toLowerCase() === String(value).toLowerCase());
    });
    document.querySelectorAll('input[type="color"][data-look-key="' + key + '"]').forEach((input) => { if (value) input.value = value; });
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
    const nodes = [document.createTextNode(email.set ? (emailShown && full ? full : email.masked) : "Tanımlı değil")];
    if (email.set) nodes.push(el("span", { class: "acc-pill is-pending", text: "doğrulanmamış" })); // null "null" yazıyordu
    value.replaceChildren(...nodes);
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
  const PROVIDER_SVG = {
    steam: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-9.94 11.12l5.36-2.22a2.86 2.86 0 0 1 2.72-3.7l.2 0 2.4-3.48A4.27 4.27 0 1 1 16.7 11.4l-3.42 2.5a2.86 2.86 0 0 1-5.5.64L2.3 16.7A10 10 0 1 0 12 2Zm3.9 3.4a2.27 2.27 0 1 0 1.65 3.83l.01-.01A2.27 2.27 0 0 0 15.9 5.4Zm-5.66 6.2a1.66 1.66 0 1 0 .34 3.3 1.66 1.66 0 0 0-.34-3.3Z"/></svg>',
    github: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2C6.48 2 2 6.58 2 12.26c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.48 0-.24-.01-.87-.01-1.7-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.89 1.56 2.34 1.11 2.91.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.14-4.56-5.07 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.7 0 0 .84-.27 2.75 1.05A9.3 9.3 0 0 1 12 6.8c.85 0 1.71.12 2.51.35 1.9-1.32 2.74-1.05 2.74-1.05.55 1.4.2 2.44.1 2.7.64.72 1.03 1.63 1.03 2.75 0 3.94-2.34 4.8-4.57 5.06.36.32.68.94.68 1.9 0 1.37-.01 2.47-.01 2.8 0 .27.18.59.69.49A10.03 10.03 0 0 0 22 12.26C22 6.58 17.52 2 12 2Z"/></svg>',
    epic: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4.2 4.5h9.3c3.7 0 6.3 2.1 6.3 5.5 0 2.5-1.4 4.3-3.6 5.1l4.2 4.4h-3.5l-3.7-4H7.4v4H4.2V4.5Zm3.2 2.5v4.8h5.2c1.7 0 2.8-.9 2.8-2.4s-1.1-2.4-2.8-2.4H7.4Z"/></svg>',
    riot: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 4.2 19.4 7.8 21 19.8l-5.2-2.1-2.5 2.1-2.3-3.4-4.2 1.5L3 4.2Zm8.4 8.3 5.7-1.5-1.1 5.3-4.6-3.8Z"/></svg>',
    twitch: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4.3 2 3 5.4v14.3h4.8V22l2.7-2.3h4.1L21 13.5V2H4.3Zm15.1 10.6-2.7 2.7h-4.3l-2.4 2.1v-2.1H6.6V3.7h12.8v8.9ZM14.8 6.3h1.8v5.1h-1.8V6.3Zm-4.7 0H12v5.1H10.1V6.3Z"/></svg>',
    kick: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M5 3h5.2v6.1L15.8 3H22l-6.4 7.2L22 21h-6.3l-5.5-7.4V21H5V3Z"/></svg>',
    spotify: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.6 14.4a.75.75 0 0 1-1.03.25c-2.82-1.73-6.38-2.12-10.56-1.16a.75.75 0 1 1-.33-1.46c4.5-1.03 8.4-.59 11.5 1.32a.75.75 0 0 1 .42 1.05Zm1.23-2.74a.9.9 0 0 1-1.24.3c-3.23-1.98-8.15-2.56-11.97-1.4a.9.9 0 1 1-.52-1.72c4.3-1.3 9.67-.66 13.33 1.58a.9.9 0 0 1 .4 1.24Zm.1-2.86c-3.87-2.3-10.25-2.51-13.93-1.39a1.05 1.05 0 1 1-.61-2.01c4.22-1.28 11.2-1.03 15.6 1.6a1.05 1.05 0 1 1-1.06 1.8Z"/></svg>',
  };
  let activityPrefs = { show_activity: true, custom_games: [] };
  let connectStatus = { connectable: { steam: true }, oauth: {} };
  let oauthPopup = null;
  let oauthWatch = 0;
  let connFilter = "all";
  const CONN_GROUPS = {
    gaming: ["steam", "epic", "riot"],
    stream: ["twitch", "kick"],
    music: ["spotify"],
    dev: ["github"],
  };
  const OVERLAY_PREF_KEY = "bcd-overlay-prefs";
  function loadOverlayPrefs() {
    try {
      return Object.assign({ style: "compact", rich: true, hideTools: true, highlightVerified: true }, JSON.parse(localStorage.getItem(OVERLAY_PREF_KEY) || "{}"));
    } catch (_) {
      return { style: "compact", rich: true, hideTools: true, highlightVerified: true };
    }
  }
  function saveOverlayPrefs(next) {
    const prefs = Object.assign(loadOverlayPrefs(), next || {});
    try { localStorage.setItem(OVERLAY_PREF_KEY, JSON.stringify(prefs)); } catch (_) { /* yok */ }
    if (window.bcdDesktop && window.bcdDesktop.setOverlayPrefs) {
      try { window.bcdDesktop.setOverlayPrefs(prefs); } catch (_) { /* yok */ }
    }
    return prefs;
  }
  /** OAuth anahtarı yokken giriş penceresi açılan platformlar → onay çubuğu */
  const pendingConfirm = new Set();
  try {
    JSON.parse(sessionStorage.getItem("bcd-pending-confirm") || "[]").forEach((id) => {
      if (id && id !== "steam") pendingConfirm.add(String(id));
    });
  } catch (_) { /* yok */ }

  function persistPendingConfirm() {
    try { sessionStorage.setItem("bcd-pending-confirm", JSON.stringify([...pendingConfirm])); } catch (_) { /* yok */ }
  }

  function providerIcon(provider, className) {
    const node = el("span", { class: className || "acc-connection-icon", "data-provider": provider });
    node.innerHTML = PROVIDER_SVG[provider] || "";
    return node;
  }

  window.bcdProviderLogo = function (provider) {
    return PROVIDER_SVG[provider] || "";
  };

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
      error.payload = data;
      throw error;
    }
    return data;
  }

  async function loadActivity() {
    try {
      const status = await connApi("/status");
      activityPrefs = status.activity || activityPrefs;
      connectStatus = status;
      if (view && status.connections) view.connections = status.connections;
      const guide = $("acc-connections-guide");
      if (guide) {
        guide.textContent = (status.guide && status.guide.security)
          || "Hesaplarını resmi giriş ekranları üzerinden güvenle bağla ve profilinde göster.";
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
    const prefs = loadOverlayPrefs();
    if ($("acc-show-activity")) $("acc-show-activity").checked = activityPrefs.show_activity !== false;
    if ($("acc-rich-presence")) $("acc-rich-presence").checked = prefs.rich !== false;
    if ($("acc-hide-tools")) $("acc-hide-tools").checked = prefs.hideTools !== false;
    document.querySelectorAll("[data-overlay-style]").forEach((btn) => {
      const on = btn.dataset.overlayStyle === (prefs.style || "compact");
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-checked", on ? "true" : "false");
    });
    const list = $("acc-custom-games");
    if (list) {
      list.replaceChildren(...(activityPrefs.custom_games || []).map((game) => el("li", { class: "acc-custom-game" }, [
        el("span", { class: "acc-custom-game-icon", text: game.icon || "🎮" }),
        el("div", { class: "acc-custom-game-meta" }, [
          el("strong", { text: game.name }),
          el("code", { text: game.exe }),
        ]),
        el("button", { type: "button", class: "settings-button is-ghost", text: "Sil", onclick: () => removeCustomGame(game.exe) }),
      ])));
    }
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

  function confirmBar(provider) {
    const input = el("input", {
      class: "acc-confirm-input",
      maxlength: "60",
      placeholder: "@kullanıcıadı",
      "aria-label": provider.name + " kullanıcı adı",
    });
    const submit = el("button", {
      type: "button",
      class: "settings-button",
      text: "Onayla ve eşitle",
      onclick: () => confirmProviderHandle(provider.id, input.value),
    });
    const dismiss = el("button", {
      type: "button",
      class: "settings-button is-ghost",
      text: "Vazgeç",
      onclick: () => {
        pendingConfirm.delete(provider.id);
        persistPendingConfirm();
        renderConnections();
      },
    });
    return el("div", { class: "acc-confirm-bar" }, [
      el("p", { class: "acc-confirm-label", text: "Giriş tamamlandıysa kullanıcı adını onayla ve profili eşitle" }),
      el("div", { class: "acc-confirm-row" }, [input, submit, dismiss]),
    ]);
  }

  function renderConnections() {
    const box = $("acc-connections");
    if (!box || !view) return;
    const prefs = loadOverlayPrefs();
    const linked = new Map((view.connections || []).map((row) => [row.provider, row]));
    const providers = (view.providers && view.providers.length)
      ? view.providers
      : [
        { id: "steam", name: "Steam" },
        { id: "github", name: "GitHub" },
        { id: "epic", name: "Epic Games" },
        { id: "riot", name: "Riot Games" },
        { id: "twitch", name: "Twitch" },
        { id: "kick", name: "Kick" },
        { id: "spotify", name: "Spotify" },
      ];
    const filtered = providers.filter((provider) => {
      if (connFilter === "all") return true;
      return (CONN_GROUPS[connFilter] || []).includes(provider.id);
    });
    const linkedCount = providers.filter((p) => linked.has(p.id)).length;
    const verifiedCount = providers.filter((p) => linked.get(p.id) && linked.get(p.id).verified).length;
    const stats = $("acc-conn-stats");
    if (stats) {
      stats.replaceChildren(
        el("div", { class: "acc-conn-stat" }, [el("strong", { text: String(linkedCount) }), el("span", { text: "bağlı" })]),
        el("div", { class: "acc-conn-stat" }, [el("strong", { text: String(verifiedCount) }), el("span", { text: "doğrulandı" })]),
        el("div", { class: "acc-conn-stat" }, [el("strong", { text: String(Math.max(0, providers.length - linkedCount)) }), el("span", { text: "bekliyor" })]),
      );
    }
    document.querySelectorAll("[data-conn-filter]").forEach((btn) => {
      const on = btn.dataset.connFilter === connFilter;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    const sorted = filtered.slice().sort((a, b) => {
      if (!prefs.highlightVerified) return 0;
      const av = linked.get(a.id) && linked.get(a.id).verified ? 0 : 1;
      const bv = linked.get(b.id) && linked.get(b.id).verified ? 0 : 1;
      return av - bv;
    });
    box.replaceChildren(...sorted.map((provider) => {
      const row = linked.get(provider.id);
      if (row) {
        pendingConfirm.delete(provider.id);
        persistPendingConfirm();
        const handle = row.display_name || row.handle || "";
        const handleText = handle ? (handle.startsWith("@") ? handle : "@" + handle) : "";
        const pillText = row.verified ? "Doğrulandı" : (row.synced ? "Eşitlendi" : "Beklemede");
        return el("li", { class: "acc-connection is-linked" + (row.verified ? " is-verified" : ""), "data-provider": provider.id }, [
          providerIcon(provider.id),
          el("div", { class: "acc-connection-text" }, [
            el("strong", { text: provider.name }),
            el("div", { class: "acc-connection-meta" }, [
              el("a", {
                class: "acc-connection-handle",
                href: row.url || "#",
                target: "_blank",
                rel: "noopener noreferrer",
                text: handleText,
              }),
              el("span", {
                class: "acc-pill " + (row.verified ? "is-valid" : "is-pending"),
                text: pillText,
              }),
            ]),
          ]),
          el("button", {
            type: "button",
            class: "settings-button is-ghost",
            text: "Bağlantıyı Kes",
            onclick: () => unlink(provider.id),
          }),
        ]);
      }
      const children = [
        providerIcon(provider.id),
        el("div", { class: "acc-connection-text" }, [
          el("strong", { text: provider.name }),
          el("span", { class: "acc-connection-handle", text: pendingConfirm.has(provider.id)
            ? "Giriş penceresi açıldı — kullanıcı adını onayla"
            : "Resmi OAuth / OpenID ile doğrula" }),
        ]),
        el("button", {
          type: "button",
          class: "acc-connect-btn",
          "data-provider": provider.id,
          onclick: () => startProviderConnect(provider.id),
        }, [
          providerIcon(provider.id),
          document.createTextNode(pendingConfirm.has(provider.id) ? "Tekrar aç" : "Hesabı Bağla"),
        ]),
      ];
      const card = el("li", {
        class: "acc-connection" + (pendingConfirm.has(provider.id) ? " is-confirming" : ""),
        "data-provider": provider.id,
      }, children);
      if (pendingConfirm.has(provider.id)) card.append(confirmBar(provider));
      return card;
    }));
    if ($("acc-show-connections")) $("acc-show-connections").checked = view.show_connections;
    if ($("acc-conn-priority")) $("acc-conn-priority").checked = prefs.highlightVerified !== false;
  }

  async function confirmProviderHandle(provider, handle) {
    const value = String(handle || "").trim().replace(/^@+/, "");
    if (!value) return note("acc-connections-note", "Kullanıcı adını yaz.", true);
    try {
      const data = await connApi("/" + provider + "/confirm", "POST", { handle: value });
      view.connections = data.connections;
      pendingConfirm.delete(provider);
      persistPendingConfirm();
      note("acc-connections-note", "Profil eşitlendi.");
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

  function clearOauthWatch() {
    if (oauthWatch) window.clearInterval(oauthWatch);
    oauthWatch = 0;
  }

  function applyOauthResult(provider, status) {
    clearOauthWatch();
    stopConnectPoll();
    const code = String(status || "");
    if (code === "connected" || code === "ok" || code === provider) {
      pendingConfirm.delete(provider);
      persistPendingConfirm();
      const label = ((view && view.providers) || []).find((row) => row.id === provider);
      note("acc-connections-note", (label && label.name ? label.name : provider) + " bağlandı.");
      load().then(() => loadActivity()).then(() => {
        renderConnections();
        if (window.bcdOpenSettings) window.bcdOpenSettings("connections");
      }).catch(() => {});
      return;
    }
    const messages = {
      auth: "Oturum doğrulanamadı. Tekrar giriş yapıp deneyin.",
      error: "Bağlantı tamamlanamadı.",
      invalid: "Yetkilendirme doğrulaması başarısız.",
      unknown: "Bilinmeyen sağlayıcı.",
    };
    note("acc-connections-note", messages[code] || "Bağlantı tamamlanamadı.", true);
  }

  function currentUserId() {
    try {
      if (view && view.username) return String(view.username);
      const profile = window.bcdProfile && window.bcdProfile();
      if (profile && profile.username) return String(profile.username);
    } catch (_) { /* yok */ }
    return "";
  }

  async function fetchConnectUrl(provider) {
    const uid = encodeURIComponent(currentUserId());
    const path = provider === "steam"
      ? "/auth/steam/login?format=json&popup=1" + (uid ? "&user_id=" + uid : "")
      : "/auth/oauth/" + encodeURIComponent(provider) + "/login?format=json&popup=1" + (uid ? "&user_id=" + uid : "");
    const response = await fetch(path, { credentials: "same-origin" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.url) {
      // Geriye dönük alias
      const fallback = await fetch("/auth/connect/" + encodeURIComponent(provider) + "?format=json&popup=1" + (uid ? "&user_id=" + uid : ""), {
        credentials: "same-origin",
      });
      const body = await fallback.json().catch(() => ({}));
      if (!fallback.ok || !body.url) {
        const detail = typeof data.detail === "string" ? data.detail : "Giriş sayfası açılamadı.";
        throw new Error(detail);
      }
      return { url: String(body.url), oauth: Boolean(body.oauth) };
    }
    return { url: String(data.url), oauth: Boolean(data.oauth) };
  }

  let connectPoll = 0;
  function stopConnectPoll() {
    if (connectPoll) window.clearInterval(connectPoll);
    connectPoll = 0;
  }

  async function refreshConnectionsFromServer() {
    try {
      const res = await fetch("/api/user/connections", { credentials: "same-origin" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return false;
      if (view) view.connections = data.connections || [];
      renderConnections();
      return true;
    } catch (_) {
      return false;
    }
  }

  function startConnectPoll(provider, expectOauth) {
    stopConnectPoll();
    let ticks = 0;
    connectPoll = window.setInterval(() => {
      ticks += 1;
      refreshConnectionsFromServer().then(() => {
        const linked = (view && view.connections || []).some((row) => row.provider === provider && (expectOauth ? row.verified : true));
        if (linked && expectOauth) {
          stopConnectPoll();
          applyOauthResult(provider, "connected");
        }
      });
      if (ticks >= 60) stopConnectPoll();
    }, 3000);
  }

  function onWindowFocusRefresh() {
    if (!pendingConfirm.size && !connectPoll) {
      // Harici tarayıcıdan dönüş: bağlantıları bir kez yenile
      refreshConnectionsFromServer();
      return;
    }
    refreshConnectionsFromServer();
  }

  function markPendingConfirm(provider) {
    if (provider === "steam") return;
    pendingConfirm.add(provider);
    persistPendingConfirm();
    renderConnections();
    note("acc-connections-note", "Giriş ekranı açıldı. Bitince kullanıcı adını onaylayıp profili eşitle.");
  }

  async function startProviderConnect(provider) {
    clearOauthWatch();
    try { if (oauthPopup && !oauthPopup.closed) oauthPopup.close(); } catch (_) { /* yok */ }
    oauthPopup = null;

    note("acc-connections-note", "Resmi giriş ekranı açılıyor…");
    let dest;
    try {
      dest = await fetchConnectUrl(provider);
    } catch (error) {
      note("acc-connections-note", error.message || "Bağlantı başlatılamadı.", true);
      return;
    }
    const url = dest.url;
    const oauthReady = Boolean(dest.oauth);

    const afterOpen = () => {
      if (!oauthReady) markPendingConfirm(provider);
      else {
        note("acc-connections-note", "Giriş tarayıcıda açıldı. Bitince bu pencereye dönün.");
        startConnectPoll(provider, true);
      }
    };

    const desktop = window.bcdDesktop;
    const openAuth = desktop && typeof desktop.openSteamAuth === "function" ? desktop.openSteamAuth
      : (desktop && typeof desktop.openOAuthAuth === "function" ? desktop.openOAuthAuth : null);
    if (desktop && desktop.isDesktop && openAuth && oauthReady) {
      try {
        await openAuth(url);
        startConnectPoll(provider, true);
        return;
      } catch (_) { /* sistem tarayıcısına düş */ }
    }
    if (desktop && desktop.isDesktop && typeof desktop.openExternal === "function") {
      desktop.openExternal(url);
      afterOpen();
      return;
    }

    oauthPopup = window.open(url, "bcd_oauth_" + provider, "popup=yes,width=620,height=740,noopener=no");
    if (!oauthPopup) {
      afterOpen();
      window.location.href = url;
      return;
    }
    afterOpen();
    if (!oauthReady) return;
    oauthWatch = window.setInterval(() => {
      try {
        if (!oauthPopup || oauthPopup.closed) {
          clearOauthWatch();
          refreshConnectionsFromServer().then(() => {
            const linked = (view && view.connections || []).some((row) => row.provider === provider);
            if (linked) applyOauthResult(provider, "connected");
          });
        }
      } catch (_) { /* cross-origin */ }
    }, 900);
    window.setTimeout(clearOauthWatch, 180000);
  }

  // Geriye dönük: Steam OpenID kısayolu
  function startSteamOpenId(event) {
    if (event) event.preventDefault();
    return startProviderConnect("steam");
  }

  function applySteamResult(status) {
    applyOauthResult("steam", status);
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
  on("acc-rich-presence", "change", (event) => {
    saveOverlayPrefs({ rich: event.target.checked });
    note("acc-activity-note", event.target.checked ? "Zengin varlık kartı açık." : "Zengin varlık kartı kapalı.");
  });
  on("acc-hide-tools", "change", (event) => {
    saveOverlayPrefs({ hideTools: event.target.checked });
    note("acc-activity-note", event.target.checked ? "Araç süreçleri gizlenecek." : "Tüm süreçler etkinliğe dahil.");
  });
  on("acc-conn-priority", "change", (event) => {
    saveOverlayPrefs({ highlightVerified: event.target.checked });
    renderConnections();
  });
  document.querySelectorAll("[data-overlay-style]").forEach((btn) => {
    btn.addEventListener("click", () => {
      saveOverlayPrefs({ style: btn.dataset.overlayStyle });
      renderActivity();
      note("acc-activity-note", "Arayüz stili: " + btn.textContent);
    });
  });
  document.querySelectorAll("[data-conn-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      connFilter = btn.dataset.connFilter || "all";
      renderConnections();
    });
  });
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

  // OAuth / OpenID: asla iframe — Electron popup veya sistem tarayıcısı / window.open.
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data) return;
    if (data.type === "bcd-steam") {
      applyOauthResult("steam", data.status || "connected");
      return;
    }
    if (data.type === "bcd-oauth") {
      applyOauthResult(data.provider || "oauth", data.status || "connected");
    }
  });
  window.addEventListener("focus", onWindowFocusRefresh);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") onWindowFocusRefresh();
  });
  if (window.bcdDesktop && typeof window.bcdDesktop.onSteamConnected === "function") {
    window.bcdDesktop.onSteamConnected((payload) => {
      applyOauthResult((payload && payload.provider) || "steam", (payload && payload.status) || "connected");
    });
  }

  window.bcdAccount = {
    load,
    view: () => view,
    applySteamResult,
    applyOauthResult,
    startSteamOpenId,
    startProviderConnect,
    renderConnections,
  };
})();
