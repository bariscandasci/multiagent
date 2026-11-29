(function () {
  // Tematik konu rozetleri: renkli / gerçekçi inline SVG + pastel neon tonlar.
  const TONES = {
    Futbol: { bg: "rgba(226,232,240,0.12)", fg: "#f8fafc", ring: "rgba(226,232,240,0.35)" },
    Basketbol: { bg: "rgba(249,115,22,0.18)", fg: "#fb923c", ring: "rgba(249,115,22,0.45)" },
    Voleybol: { bg: "rgba(56,189,248,0.16)", fg: "#7dd3fc", ring: "rgba(56,189,248,0.45)" },
    Valorant: { bg: "rgba(255,70,85,0.16)", fg: "#ff6b7a", ring: "rgba(255,70,85,0.45)" },
    CS2: { bg: "rgba(245,158,11,0.18)", fg: "#fbbf24", ring: "rgba(245,158,11,0.5)" },
    LoL: { bg: "rgba(201,162,39,0.18)", fg: "#e8c547", ring: "rgba(96,165,250,0.4)" },
    Oyun: { bg: "rgba(168,85,247,0.18)", fg: "#c084fc", ring: "rgba(168,85,247,0.45)" },
    Müzik: { bg: "rgba(236,72,153,0.18)", fg: "#f472b6", ring: "rgba(236,72,153,0.45)" },
    "Dizi & Film": { bg: "rgba(239,68,68,0.18)", fg: "#f87171", ring: "rgba(239,68,68,0.45)" },
    Araba: { bg: "rgba(6,182,212,0.18)", fg: "#22d3ee", ring: "rgba(6,182,212,0.45)" },
    Teknoloji: { bg: "rgba(59,130,246,0.18)", fg: "#60a5fa", ring: "rgba(59,130,246,0.45)" },
    Mizah: { bg: "rgba(250,204,21,0.16)", fg: "#fde047", ring: "rgba(250,204,21,0.45)" },
    Hayvanlar: { bg: "rgba(217,119,6,0.18)", fg: "#fbbf24", ring: "rgba(217,119,6,0.45)" },
    Yazılım: { bg: "rgba(45,212,191,0.16)", fg: "#2dd4bf", ring: "rgba(45,212,191,0.45)" },
    "3D Ofis": { bg: "rgba(148,163,184,0.16)", fg: "#cbd5e1", ring: "rgba(148,163,184,0.4)" },
  };

  function svg(body, size) {
    const s = size || 18;
    return (
      '<svg class="topic-svg" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" ' +
      'xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' + body + "</svg>"
    );
  }

  const ICONS = {
    // Siyah-beyaz klasik futbol topu
    Futbol: (s) => svg(
      '<circle cx="12" cy="12" r="9.4" fill="#f8fafc"/>' +
      '<circle cx="12" cy="12" r="9.4" stroke="#0f172a" stroke-width="1.2"/>' +
      '<path d="M12 6.2l2.4 1.7-.9 2.8H10.5l-.9-2.8L12 6.2z" fill="#0f172a"/>' +
      '<path d="M12 6.2L9.6 4.2M12 6.2l2.4-2M8.4 11.1l-3.3-.4M15.6 11.1l3.3-.4M9.6 14.8l-2 3.1M14.4 14.8l2 3.1" stroke="#0f172a" stroke-width="1.15" stroke-linecap="round"/>' +
      '<path d="M8.4 11.1l1.2 3.7L12 16.2l2.4-1.4 1.2-3.7" stroke="#0f172a" stroke-width="1.15" stroke-linejoin="round"/>',
      s
    ),
    // Turuncu basketbol topu
    Basketbol: (s) => svg(
      '<circle cx="12" cy="12" r="9.4" fill="#f97316"/>' +
      '<circle cx="12" cy="12" r="9.4" stroke="#9a3412" stroke-width="1.1"/>' +
      '<path d="M12 2.6v18.8M2.6 12h18.8" stroke="#7c2d12" stroke-width="1.35"/>' +
      '<path d="M5.1 5.2c2.7 2.3 4.2 5.2 4.2 8.8S7.8 18.9 5.1 21" stroke="#7c2d12" stroke-width="1.25" fill="none"/>' +
      '<path d="M18.9 5.2c-2.7 2.3-4.2 5.2-4.2 8.8s1.5 5.1 4.2 7" stroke="#7c2d12" stroke-width="1.25" fill="none"/>',
      s
    ),
    // Mavi-beyaz voleybol topu
    Voleybol: (s) => svg(
      '<circle cx="12" cy="12" r="9.4" fill="#e0f2fe"/>' +
      '<circle cx="12" cy="12" r="9.4" stroke="#0284c7" stroke-width="1.15"/>' +
      '<path d="M4 9.4c3-.9 6.2-1 9.2-.2 2.5.7 4.7 2 6.4 3.7" stroke="#0369a1" stroke-width="1.3" fill="none"/>' +
      '<path d="M5.2 17c2.3-2.5 5.3-4 8.6-4 2.2 0 4.2.5 6 1.5" stroke="#0369a1" stroke-width="1.3" fill="none"/>' +
      '<path d="M11.1 2.8c.5 3 .1 6.1-1.2 8.8-1.2 2.5-3.1 4.6-5.4 6" stroke="#0369a1" stroke-width="1.25" fill="none"/>' +
      '<path d="M14.6 3.1c1.7 2.6 2.5 5.7 2.3 8.8-.2 2.5-1.1 4.8-2.6 6.7" stroke="#0369a1" stroke-width="1.25" fill="none"/>',
      s
    ),
    Valorant: (s) => svg(
      '<path d="M5 19L12 3.8 19 19h-3.4L12 10.4 8.4 19H5z" fill="#ff4655"/>' +
      '<path d="M9.3 19l2.7-5.8L14.7 19" stroke="#0b0e14" stroke-width="1.3" stroke-linejoin="round"/>',
      s
    ),
    // CS2 nişangah / taktik rozet
    CS2: (s) => svg(
      '<circle cx="12" cy="12" r="9.5" fill="#1c1917" stroke="#f59e0b" stroke-width="1.4"/>' +
      '<circle cx="12" cy="12" r="2.2" fill="#f59e0b"/>' +
      '<path d="M12 3.4v3.4M12 17.2v3.4M3.4 12h3.4M17.2 12h3.4" stroke="#fbbf24" stroke-width="1.55" stroke-linecap="round"/>' +
      '<path d="M7 7l1.8 1.8M15.2 15.2L17 17M17 7l-1.8 1.8M8.8 15.2L7 17" stroke="#f59e0b" stroke-width="1.2" stroke-linecap="round" opacity="0.85"/>' +
      '<rect x="9" y="9" width="6" height="6" rx="1" stroke="#fbbf24" stroke-width="1" opacity="0.55"/>',
      s
    ),
    // LoL kılıç / kalkan amblemi
    LoL: (s) => svg(
      '<path d="M12 2.8l2.3 2.5 3.2.4-2.4 2.4.6 3.2L12 10l-3.7 1.3.6-3.2-2.4-2.4 3.2-.4L12 2.8z" fill="#c9a227"/>' +
      '<path d="M7 13c0 3.4 2.1 5.7 5 6.8 2.9-1.1 5-3.4 5-6.8" stroke="#60a5fa" stroke-width="1.55" fill="rgba(96,165,250,0.12)" stroke-linecap="round"/>' +
      '<path d="M9 14.2h6M12 13v6.2" stroke="#e8c547" stroke-width="1.25" stroke-linecap="round"/>' +
      '<path d="M8.3 16c1.1.9 2.3 1.4 3.7 1.4s2.6-.5 3.7-1.4" stroke="#93c5fd" stroke-width="1.1" stroke-linecap="round"/>',
      s
    ),
    Oyun: (s) => svg(
      '<rect x="2.4" y="7.2" width="19.2" height="10.8" rx="4.4" fill="#7c3aed"/>' +
      '<path d="M8 12.2h3.4M9.7 10.5v3.4" stroke="#f5f3ff" stroke-width="1.6" stroke-linecap="round"/>' +
      '<circle cx="15.3" cy="11" r="1.15" fill="#f5f3ff"/>' +
      '<circle cx="17.5" cy="13.3" r="1.15" fill="#ddd6fe"/>' +
      '<path d="M6.5 7.4c.7-1.4 1.9-2.2 3.4-2.2h4.2c1.5 0 2.7.8 3.4 2.2" stroke="#a78bfa" stroke-width="1.15" stroke-linecap="round"/>',
      s
    ),
    Müzik: (s) => svg(
      '<circle cx="8.2" cy="17.2" r="2.8" fill="#ec4899"/>' +
      '<circle cx="17" cy="15.2" r="2.8" fill="#f472b6"/>' +
      '<path d="M11 17.2V5.6c0-.7.5-1.3 1.2-1.45L19 2.7v12.5" stroke="#f9a8d4" stroke-width="1.7" stroke-linecap="round"/>' +
      '<path d="M11 8.2l8-1.7" stroke="#f9a8d4" stroke-width="1.4" stroke-linecap="round"/>',
      s
    ),
    "Dizi & Film": (s) => svg(
      '<rect x="3" y="5" width="18" height="14" rx="2.2" fill="#ef4444"/>' +
      '<path d="M3 9.2h18M3 14.8h18M8 5v14M16 5v14" stroke="#7f1d1d" stroke-width="1.25"/>' +
      '<path d="M4.8 6.6h1.3M4.8 11.4h1.3M4.8 16.2h1.3M17.9 6.6h1.3M17.9 11.4h1.3M17.9 16.2h1.3" stroke="#fecaca" stroke-width="1.35" stroke-linecap="round"/>',
      s
    ),
    Araba: (s) => svg(
      '<path d="M4 14.4h16c.7 0 1.3.6 1.3 1.3v1.1c0 .5-.4.9-.9.9h-1.2a1.7 1.7 0 0 1-3.3 0H9.1a1.7 1.7 0 0 1-3.3 0H4.6c-.5 0-.9-.4-.9-.9v-1.1c0-.7.6-1.3 1.3-1.3z" fill="#0891b2"/>' +
      '<path d="M5.3 14.3l1.5-4.2c.3-.7.9-1.2 1.7-1.2h7c.8 0 1.4.5 1.7 1.2l1.5 4.2" stroke="#22d3ee" stroke-width="1.45" fill="#164e63" stroke-linejoin="round"/>' +
      '<circle cx="7.4" cy="17.6" r="1.2" fill="#0f172a"/><circle cx="16.6" cy="17.6" r="1.2" fill="#0f172a"/>',
      s
    ),
    Teknoloji: (s) => svg(
      '<rect x="7" y="7" width="10" height="10" rx="2" fill="#2563eb"/>' +
      '<rect x="9.2" y="9.2" width="5.6" height="5.6" rx="1" fill="#93c5fd"/>' +
      '<path d="M12 3v2.6M12 18.4V21M3 12h2.6M18.4 12H21M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M18.7 5.3l-1.8 1.8M7.1 16.9l-1.8 1.8" stroke="#60a5fa" stroke-width="1.4" stroke-linecap="round"/>',
      s
    ),
    Mizah: (s) => svg(
      '<circle cx="12" cy="12" r="9.4" fill="#facc15"/>' +
      '<circle cx="12" cy="12" r="9.4" stroke="#ca8a04" stroke-width="1.1"/>' +
      '<circle cx="9" cy="10.2" r="1.2" fill="#854d0e"/>' +
      '<circle cx="15" cy="10.2" r="1.2" fill="#854d0e"/>' +
      '<path d="M8 14.4c1.2 2 2.5 3 4 3s2.8-1 4-3" stroke="#854d0e" stroke-width="1.5" stroke-linecap="round" fill="none"/>',
      s
    ),
    Hayvanlar: (s) => svg(
      '<circle cx="8" cy="7.2" r="2.2" fill="#d97706"/>' +
      '<circle cx="16" cy="7.2" r="2.2" fill="#d97706"/>' +
      '<circle cx="5.4" cy="12.1" r="1.9" fill="#b45309"/>' +
      '<circle cx="18.6" cy="12.1" r="1.9" fill="#b45309"/>' +
      '<ellipse cx="12" cy="15.2" rx="4.4" ry="3.9" fill="#f59e0b"/>' +
      '<circle cx="10.5" cy="14.4" r="0.55" fill="#0f172a"/><circle cx="13.5" cy="14.4" r="0.55" fill="#0f172a"/>',
      s
    ),
    Yazılım: (s) => svg(
      '<rect x="3" y="4" width="18" height="16" rx="2.2" fill="#0f766e"/>' +
      '<path d="M8.2 8.2L5 12l3.2 3.8M15.8 8.2L19 12l-3.2 3.8M13.4 7l-2.8 10" stroke="#99f6e4" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
      s
    ),
    "3D Ofis": (s) => svg(
      '<path d="M4.4 19.2V8.2L12 3.8l7.6 4.4v11" fill="#334155" stroke="#94a3b8" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<path d="M4.4 8.2L12 12.4l7.6-4.2" stroke="#cbd5e1" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<path d="M12 12.4V19.5" stroke="#cbd5e1" stroke-width="1.2"/>' +
      '<path d="M8 14.4v2.4M10 15.2v1.6M14 14v2.8M16 15v2" stroke="#38bdf8" stroke-width="1.2" stroke-linecap="round"/>',
      s
    ),
  };

  const PRIMARY = [
    "Futbol", "Basketbol", "Voleybol", "CS2", "LoL", "Oyun",
    "Müzik", "Dizi & Film", "Araba", "Teknoloji", "Mizah", "Hayvanlar",
  ];

  function toneOf(id) {
    return TONES[id] || { bg: "rgba(88,101,242,0.14)", fg: "#a5b4fc", ring: "rgba(88,101,242,0.4)" };
  }

  function iconHtml(id, size) {
    const fn = ICONS[id];
    if (fn) return fn(size);
    return svg(
      '<circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.5"/>' +
      '<path d="M12 7.5v5l3 1.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
      size
    );
  }

  function badge(id, opts) {
    const o = opts || {};
    const tone = toneOf(id);
    const node = document.createElement(o.tag || "span");
    node.className = (o.className || "topic-badge") + (o.compact ? " is-compact" : "");
    node.dataset.topic = id;
    node.style.setProperty("--topic-bg", tone.bg);
    node.style.setProperty("--topic-fg", tone.fg);
    node.style.setProperty("--topic-ring", tone.ring);
    const ico = document.createElement("span");
    ico.className = "topic-ico";
    ico.setAttribute("aria-hidden", "true");
    ico.innerHTML = iconHtml(id, o.size || (o.compact ? 13 : 15));
    node.append(ico);
    if (o.label !== false) {
      const text = document.createElement("em");
      text.textContent = o.labelText != null ? o.labelText : id;
      node.append(text);
    }
    if (o.title) node.title = o.title;
    return node;
  }

  function guessTopicFromText(text) {
    const t = String(text || "").toLowerCase();
    if (/valorant/.test(t)) return "Valorant";
    if (/\bcs2\b|counter.?strike/.test(t)) return "CS2";
    if (/\blol\b|league/.test(t)) return "LoL";
    if (/fener|futbol|maç/.test(t)) return "Futbol";
    if (/basket/.test(t)) return "Basketbol";
    if (/voley/.test(t)) return "Voleybol";
    if (/müzik|music|spotify/.test(t)) return "Müzik";
    if (/film|dizi|netflix/.test(t)) return "Dizi & Film";
    if (/araba|otomobil|bmw|mercedes/.test(t)) return "Araba";
    if (/tech|yazılım|kod|ai\b/.test(t)) return "Teknoloji";
    if (/mizah|komedi|espri/.test(t)) return "Mizah";
    if (/kedi|köpek|hayvan/.test(t)) return "Hayvanlar";
    if (/oyun|game/.test(t)) return "Oyun";
    return "";
  }

  function channelIcon(kind, meta) {
    const voice = kind === "voice" || kind === "locked-voice" || kind === "stage" || kind === "generator";
    const wrap = document.createElement("span");
    const locked = Boolean(meta && (meta.is_locked || meta.is_private || kind === "locked-voice"));
    const stage = Boolean(meta && (meta.is_stage || kind === "stage"));
    const generator = Boolean(meta && (meta.is_temp_generator || kind === "generator"));
    wrap.className = "ch-ico" + (voice ? " is-voice" : " is-text")
      + (locked ? " is-locked" : "")
      + (stage ? " is-stage" : "")
      + (generator ? " is-generator" : "");
    wrap.setAttribute("aria-hidden", "true");
    if (!voice) {
      wrap.innerHTML = svg(
        '<path d="M10.2 4.2L8.4 19.8M15.6 4.2L13.8 19.8M5.2 9.2h13.2M4.4 14.8h13.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
        14
      );
    } else if (generator) {
      wrap.innerHTML = svg(
        '<path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
        '<rect x="4.2" y="4.2" width="15.6" height="15.6" rx="4" stroke="currentColor" stroke-width="1.4" fill="none"/>',
        14
      );
    } else if (locked) {
      wrap.innerHTML = svg(
        '<rect x="5" y="11" width="14" height="9" rx="2" stroke="currentColor" stroke-width="1.6" fill="none"/>' +
        '<path d="M8 11V8a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
        14
      );
    } else if (stage) {
      wrap.innerHTML = svg(
        '<path d="M5 16.5V7.5l7-3.2 7 3.2v9l-7 3.2-7-3.2z" stroke="currentColor" stroke-width="1.45" fill="none"/>' +
        '<path d="M12 4.3v15.4M5 7.5l7 3.2 7-3.2" stroke="currentColor" stroke-width="1.35"/>',
        14
      );
    } else {
      wrap.innerHTML = svg(
        '<path d="M4.5 9.2v5.6c0 .7.6 1.3 1.3 1.3h2.1L12 19.8V4.2L7.9 7.9H5.8c-.7 0-1.3.6-1.3 1.3z" fill="currentColor"/>' +
        '<path d="M15.2 9.2a3.4 3.4 0 0 1 0 5.6M17.4 7.2a6.2 6.2 0 0 1 0 9.6" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>',
        14
      );
    }
    return wrap;
  }

  window.bcdTopics = {
    PRIMARY,
    TONES,
    ICONS: Object.keys(ICONS),
    badge,
    iconHtml,
    toneOf,
    guessTopicFromText,
    channelIcon,
  };
})();
