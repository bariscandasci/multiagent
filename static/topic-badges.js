(function () {
  // Tematik konu rozetleri: detaylı inline SVG + pastel neon tonlar.
  const TONES = {
    Futbol: { bg: "rgba(34,197,94,0.16)", fg: "#4ade80", ring: "rgba(34,197,94,0.45)" },
    Basketbol: { bg: "rgba(249,115,22,0.16)", fg: "#fb923c", ring: "rgba(249,115,22,0.45)" },
    Voleybol: { bg: "rgba(234,179,8,0.16)", fg: "#facc15", ring: "rgba(234,179,8,0.45)" },
    Valorant: { bg: "rgba(255,70,85,0.16)", fg: "#ff6b7a", ring: "rgba(255,70,85,0.45)" },
    CS2: { bg: "rgba(245,158,11,0.16)", fg: "#fbbf24", ring: "rgba(245,158,11,0.5)" },
    LoL: { bg: "rgba(201,162,39,0.16)", fg: "#e8c547", ring: "rgba(96,165,250,0.4)" },
    Oyun: { bg: "rgba(168,85,247,0.16)", fg: "#c084fc", ring: "rgba(168,85,247,0.45)" },
    Müzik: { bg: "rgba(236,72,153,0.16)", fg: "#f472b6", ring: "rgba(236,72,153,0.45)" },
    "Dizi & Film": { bg: "rgba(239,68,68,0.16)", fg: "#f87171", ring: "rgba(239,68,68,0.45)" },
    Araba: { bg: "rgba(6,182,212,0.16)", fg: "#22d3ee", ring: "rgba(6,182,212,0.45)" },
    Teknoloji: { bg: "rgba(59,130,246,0.16)", fg: "#60a5fa", ring: "rgba(59,130,246,0.45)" },
    Mizah: { bg: "rgba(132,204,22,0.16)", fg: "#a3e635", ring: "rgba(132,204,22,0.45)" },
    Hayvanlar: { bg: "rgba(217,119,6,0.16)", fg: "#fbbf24", ring: "rgba(217,119,6,0.45)" },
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
    Futbol: (s) => svg(
      '<circle cx="12" cy="12" r="9.2" stroke="currentColor" stroke-width="1.5"/>' +
      '<path d="M12 2.8c1.6 1.4 2.4 3.6 2.4 5.7 0 1.3-.4 2.5-1 3.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>' +
      '<path d="M12 2.8c-1.6 1.4-2.4 3.6-2.4 5.7 0 1.3.4 2.5 1 3.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>' +
      '<path d="M7.2 5.2c1.1 1.7 1.7 3.5 1.7 5.3 0 .9-.1 1.7-.4 2.5" stroke="currentColor" stroke-width="1.15" stroke-linecap="round"/>' +
      '<path d="M16.8 5.2c-1.1 1.7-1.7 3.5-1.7 5.3 0 .9.1 1.7.4 2.5" stroke="currentColor" stroke-width="1.15" stroke-linecap="round"/>' +
      '<path d="M8.2 15.6c1.1.9 2.4 1.4 3.8 1.4s2.7-.5 3.8-1.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>' +
      '<path d="M5.4 14.2c1.2 2.6 3.6 4.4 6.6 4.4s5.4-1.8 6.6-4.4" stroke="currentColor" stroke-width="1.15" stroke-linecap="round"/>' +
      '<path d="M9.6 11.8h4.8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>',
      s
    ),
    Basketbol: (s) => svg(
      '<circle cx="12" cy="12" r="9.2" stroke="currentColor" stroke-width="1.5"/>' +
      '<path d="M12 2.8v18.4" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>' +
      '<path d="M2.8 12h18.4" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>' +
      '<path d="M5.2 5.4c2.6 2.2 4.1 5.1 4.1 8.6S7.8 18.6 5.2 20.6" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/>' +
      '<path d="M18.8 5.4c-2.6 2.2-4.1 5.1-4.1 8.6s1.5 5.2 4.1 7.2" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/>',
      s
    ),
    Voleybol: (s) => svg(
      '<circle cx="12" cy="12" r="9.2" stroke="currentColor" stroke-width="1.5"/>' +
      '<path d="M4.2 9.2c2.6-.9 5.4-1.1 8.2-.4 2.4.6 4.5 1.8 6.2 3.4" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/>' +
      '<path d="M5.1 16.8c2.2-2.4 5.1-3.8 8.3-3.9 2.1 0 4 .5 5.7 1.4" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/>' +
      '<path d="M11.2 3c.4 2.8.1 5.7-1.1 8.3-1.1 2.4-2.9 4.4-5.1 5.8" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/>' +
      '<path d="M14.4 3.4c1.6 2.5 2.4 5.5 2.2 8.5-.2 2.4-1.1 4.6-2.5 6.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>',
      s
    ),
    Valorant: (s) => svg(
      '<path d="M5 19L12 4l7 15h-3.2L12 10.8 8.2 19H5z" fill="currentColor" opacity="0.92"/>' +
      '<path d="M9.4 19l2.6-5.6L14.6 19" stroke="#0b0e14" stroke-width="1.2" stroke-linejoin="round"/>',
      s
    ),
    CS2: (s) => svg(
      '<circle cx="12" cy="12" r="8.6" stroke="currentColor" stroke-width="1.5"/>' +
      '<circle cx="12" cy="12" r="2.1" fill="currentColor"/>' +
      '<path d="M12 3.6v3.2M12 17.2v3.2M3.6 12h3.2M17.2 12h3.2" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>' +
      '<path d="M7.2 7.2l1.7 1.7M15.1 15.1l1.7 1.7M16.8 7.2l-1.7 1.7M8.9 15.1l-1.7 1.7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.75"/>' +
      '<rect x="9.2" y="9.2" width="5.6" height="5.6" rx="1.1" stroke="currentColor" stroke-width="1.1" opacity="0.55"/>',
      s
    ),
    LoL: (s) => svg(
      '<path d="M12 3.2l2.1 2.4 3 .4-2.2 2.3.6 3.1L12 10.2l-3.5 1.2.6-3.1-2.2-2.3 3-.4L12 3.2z" fill="currentColor" opacity="0.95"/>' +
      '<path d="M7.2 12.8c0 3.2 2 5.4 4.8 6.4 2.8-1 4.8-3.2 4.8-6.4" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>' +
      '<path d="M9.1 13.6h5.8" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/>' +
      '<path d="M12 12.2v7" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/>' +
      '<path d="M8.4 15.4c1.1.9 2.3 1.4 3.6 1.4s2.5-.5 3.6-1.4" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" opacity="0.8"/>',
      s
    ),
    Oyun: (s) => svg(
      '<rect x="2.6" y="7.4" width="18.8" height="10.4" rx="4.2" stroke="currentColor" stroke-width="1.5"/>' +
      '<path d="M8 12h3.2M9.6 10.4v3.2" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>' +
      '<circle cx="15.2" cy="11.1" r="1.05" fill="currentColor"/>' +
      '<circle cx="17.3" cy="13.3" r="1.05" fill="currentColor"/>' +
      '<path d="M6.4 7.6c.7-1.5 1.9-2.4 3.4-2.4h4.4c1.5 0 2.7.9 3.4 2.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.7"/>',
      s
    ),
    Müzik: (s) => svg(
      '<path d="M9.2 18.4a2.6 2.6 0 1 1-1.8-2.48V7.1c0-.7.5-1.3 1.2-1.45l7.2-1.55c.9-.2 1.7.5 1.7 1.4v8.95a2.6 2.6 0 1 1-1.8-2.48V8.2l-6.5 1.4v8.8z" fill="currentColor"/>',
      s
    ),
    "Dizi & Film": (s) => svg(
      '<rect x="3.2" y="5.2" width="17.6" height="13.6" rx="2.2" stroke="currentColor" stroke-width="1.5"/>' +
      '<path d="M3.2 9.2h17.6M3.2 14.8h17.6M8 5.2v13.6M16 5.2v13.6" stroke="currentColor" stroke-width="1.2"/>' +
      '<path d="M5 6.6h1.2M5 11.4h1.2M5 16.2h1.2M17.8 6.6h1.2M17.8 11.4h1.2M17.8 16.2h1.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
      s
    ),
    Araba: (s) => svg(
      '<path d="M4.2 14.2h15.6c.8 0 1.4.6 1.4 1.4v1.2c0 .5-.4.9-.9.9h-1.3a1.8 1.8 0 0 1-3.5 0H9.1a1.8 1.8 0 0 1-3.5 0H4.3c-.5 0-.9-.4-.9-.9v-1.2c0-.8.6-1.4 1.4-1.4z" fill="currentColor" opacity="0.9"/>' +
      '<path d="M5.4 14.1l1.5-4.1c.3-.8 1-1.3 1.8-1.3h6.6c.8 0 1.5.5 1.8 1.3l1.5 4.1" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>' +
      '<path d="M8.2 10.2h7.6" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.7"/>' +
      '<circle cx="7.4" cy="17.5" r="1.15" fill="#0b0e14"/><circle cx="16.6" cy="17.5" r="1.15" fill="#0b0e14"/>',
      s
    ),
    Teknoloji: (s) => svg(
      '<rect x="7" y="7" width="10" height="10" rx="2" stroke="currentColor" stroke-width="1.5"/>' +
      '<rect x="9.2" y="9.2" width="5.6" height="5.6" rx="1" fill="currentColor" opacity="0.85"/>' +
      '<path d="M12 3.2v2.4M12 18.4v2.4M3.2 12h2.4M18.4 12h2.4M5.4 5.4l1.7 1.7M16.9 16.9l1.7 1.7M18.6 5.4l-1.7 1.7M7.1 16.9l-1.7 1.7" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>',
      s
    ),
    Mizah: (s) => svg(
      '<circle cx="12" cy="12" r="9.2" stroke="currentColor" stroke-width="1.5"/>' +
      '<circle cx="9" cy="10.2" r="1.15" fill="currentColor"/>' +
      '<circle cx="15" cy="10.2" r="1.15" fill="currentColor"/>' +
      '<path d="M8.2 14.2c1.1 1.8 2.4 2.7 3.8 2.7s2.7-.9 3.8-2.7" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>' +
      '<path d="M7.4 8.4c.7-.5 1.5-.8 2.4-.8M14.2 7.6c.9 0 1.7.3 2.4.8" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" opacity="0.7"/>',
      s
    ),
    Hayvanlar: (s) => svg(
      '<circle cx="8.2" cy="7.4" r="2.1" fill="currentColor"/>' +
      '<circle cx="15.8" cy="7.4" r="2.1" fill="currentColor"/>' +
      '<circle cx="5.6" cy="12.2" r="1.85" fill="currentColor"/>' +
      '<circle cx="18.4" cy="12.2" r="1.85" fill="currentColor"/>' +
      '<ellipse cx="12" cy="15.2" rx="4.2" ry="3.8" fill="currentColor"/>' +
      '<circle cx="10.6" cy="14.4" r="0.55" fill="#0b0e14"/><circle cx="13.4" cy="14.4" r="0.55" fill="#0b0e14"/>',
      s
    ),
    Yazılım: (s) => svg(
      '<path d="M8.2 7.2L3.8 12l4.4 4.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M15.8 7.2L20.2 12l-4.4 4.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M13.2 5.6l-2.4 12.8" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/>',
      s
    ),
    "3D Ofis": (s) => svg(
      '<path d="M4.5 19.2V8.4L12 4.2l7.5 4.2v10.8" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>' +
      '<path d="M4.5 8.4L12 12.4l7.5-4" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>' +
      '<path d="M12 12.4V20" stroke="currentColor" stroke-width="1.35"/>' +
      '<path d="M8.2 14.6v2.4M10.2 15.4v1.6M14 14.2v2.8M16 15v2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>',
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

  function channelIcon(kind) {
    const voice = kind === "voice";
    const wrap = document.createElement("span");
    wrap.className = "ch-ico" + (voice ? " is-voice" : " is-text");
    wrap.setAttribute("aria-hidden", "true");
    wrap.innerHTML = voice
      ? svg(
          '<path d="M4.5 9.2v5.6c0 .7.6 1.3 1.3 1.3h2.1L12 19.8V4.2L7.9 7.9H5.8c-.7 0-1.3.6-1.3 1.3z" fill="currentColor"/>' +
          '<path d="M15.2 9.2a3.4 3.4 0 0 1 0 5.6M17.4 7.2a6.2 6.2 0 0 1 0 9.6" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>',
          14
        )
      : svg(
          '<path d="M10.2 4.2L8.4 19.8M15.6 4.2L13.8 19.8M5.2 9.2h13.2M4.4 14.8h13.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
          14
        );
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
