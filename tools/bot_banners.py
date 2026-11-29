"""Bot mağazası için SVG kapak (banner) illüstrasyonları."""

from __future__ import annotations

from urllib.parse import quote


def _esc(text: str) -> str:
    return (
        str(text or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def banner_svg(
    brand: str,
    color: str = "#5865f2",
    color2: str = "#1e1f22",
    motif: str = "spark",
    icon: str = "🤖",
) -> str:
    """Tema özel SVG kapak — data URI olarak döner."""
    brand = _esc((brand or "BOT").upper()[:18])
    c1 = color if str(color).startswith("#") else "#5865f2"
    c2 = color2 if str(color2).startswith("#") else "#111216"
    art = _motif(motif, c1)
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 200" width="640" height="200" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="{c1}"/>
      <stop offset="55%" stop-color="{c2}"/>
      <stop offset="100%" stop-color="#0b0c0e"/>
    </linearGradient>
    <linearGradient id="beam" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#fff" stop-opacity="0"/>
      <stop offset="50%" stop-color="#fff" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse">
      <path d="M24 0H0V24" fill="none" stroke="#fff" stroke-opacity="0.07" stroke-width="1"/>
    </pattern>
    <radialGradient id="glow" cx="78%" cy="35%" r="45%">
      <stop offset="0%" stop-color="#fff" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="640" height="200" fill="url(#bg)"/>
  <rect width="640" height="200" fill="url(#grid)"/>
  <ellipse cx="500" cy="40" rx="180" ry="90" fill="url(#glow)"/>
  <polygon points="0,0 140,0 40,200 0,200" fill="url(#beam)" opacity="0.55"/>
  <polygon points="180,0 260,0 160,200 80,200" fill="url(#beam)" opacity="0.25"/>
  <g opacity="0.9" transform="translate(470 28) scale(1.05)">{art}</g>
  <text x="28" y="118" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="42" font-weight="800"
        letter-spacing="3" fill="#fff" fill-opacity="0.96">{brand}</text>
  <text x="30" y="148" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="13" font-weight="600"
        letter-spacing="4" fill="#fff" fill-opacity="0.55">BCD OFIS BOT STORE</text>
  <circle cx="56" cy="48" r="22" fill="#0b0c0e" fill-opacity="0.35" stroke="#fff" stroke-opacity="0.25" stroke-width="2"/>
  <text x="56" y="55" text-anchor="middle" font-size="20">{_esc(icon)}</text>
</svg>"""
    return "data:image/svg+xml;charset=utf-8," + quote(svg)


def _motif(kind: str, accent: str) -> str:
    k = (kind or "spark").casefold()
    a = accent
    if k == "shield":
        return f"""
        <path d="M70 8 L118 28 V78 C118 108 94 128 70 140 C46 128 22 108 22 78 V28 Z"
              fill="#0b0c0e" fill-opacity="0.35" stroke="#fff" stroke-opacity="0.55" stroke-width="4"/>
        <path d="M70 28 L100 42 V76 C100 96 84 110 70 118 C56 110 40 96 40 76 V42 Z" fill="{a}" fill-opacity="0.85"/>
        <path d="M58 72 L68 82 L86 56" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>"""
    if k == "music":
        return f"""
        <circle cx="48" cy="108" r="22" fill="#fff" fill-opacity="0.9"/>
        <circle cx="108" cy="96" r="18" fill="#fff" fill-opacity="0.75"/>
        <path d="M70 108 V28 H128 V96" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round"/>
        <rect x="20" y="20" width="18" height="50" rx="4" fill="{a}" fill-opacity="0.9"/>
        <rect x="44" y="34" width="14" height="36" rx="3" fill="#fff" fill-opacity="0.45"/>"""
    if k == "wave":
        return f"""
        <path d="M10 90 Q40 40 70 90 T130 90" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round"/>
        <path d="M10 118 Q40 68 70 118 T130 118" fill="none" stroke="{a}" stroke-width="7" stroke-opacity="0.85" stroke-linecap="round"/>
        <circle cx="110" cy="40" r="18" fill="#fff" fill-opacity="0.25"/>"""
    if k == "game":
        return f"""
        <rect x="18" y="40" width="110" height="70" rx="28" fill="#0b0c0e" fill-opacity="0.4" stroke="#fff" stroke-opacity="0.55" stroke-width="4"/>
        <circle cx="48" cy="75" r="10" fill="#fff"/><circle cx="72" cy="75" r="7" fill="{a}"/>
        <rect x="96" y="58" width="14" height="14" rx="3" fill="#fff"/><rect x="112" y="74" width="14" height="14" rx="3" fill="#fff" fill-opacity="0.7"/>"""
    if k == "chart":
        return f"""
        <rect x="24" y="88" width="18" height="42" rx="3" fill="#fff" fill-opacity="0.55"/>
        <rect x="52" y="58" width="18" height="72" rx="3" fill="#fff" fill-opacity="0.75"/>
        <rect x="80" y="36" width="18" height="94" rx="3" fill="{a}"/>
        <rect x="108" y="68" width="18" height="62" rx="3" fill="#fff" fill-opacity="0.65"/>
        <path d="M24 40 H126" stroke="#fff" stroke-opacity="0.25" stroke-width="2"/>"""
    if k == "lock":
        return f"""
        <rect x="38" y="58" width="70" height="58" rx="12" fill="{a}" fill-opacity="0.9" stroke="#fff" stroke-opacity="0.5" stroke-width="3"/>
        <path d="M52 58 V42 A21 21 0 0 1 94 42 V58" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round"/>
        <circle cx="73" cy="86" r="8" fill="#0b0c0e" fill-opacity="0.45"/>"""
    if k == "ticket":
        return f"""
        <rect x="20" y="40" width="110" height="70" rx="12" fill="#fff" fill-opacity="0.88"/>
        <circle cx="20" cy="75" r="12" fill="#0b0c0e"/>
        <circle cx="130" cy="75" r="12" fill="#0b0c0e"/>
        <line x1="58" y1="48" x2="58" y2="102" stroke="{a}" stroke-width="3" stroke-dasharray="6 6"/>
        <rect x="70" y="55" width="44" height="10" rx="2" fill="{a}" fill-opacity="0.8"/>
        <rect x="70" y="74" width="34" height="8" rx="2" fill="#111" fill-opacity="0.25"/>"""
    if k == "gift":
        return f"""
        <rect x="30" y="55" width="90" height="70" rx="8" fill="{a}" fill-opacity="0.9"/>
        <rect x="68" y="55" width="14" height="70" fill="#fff" fill-opacity="0.85"/>
        <rect x="30" y="78" width="90" height="14" fill="#fff" fill-opacity="0.85"/>
        <path d="M75 55 C55 20 30 40 45 55" fill="none" stroke="#fff" stroke-width="7"/>
        <path d="M75 55 C95 20 120 40 105 55" fill="none" stroke="#fff" stroke-width="7"/>"""
    if k == "level":
        return f"""
        <polygon points="74,18 90,55 130,58 98,84 108,124 74,102 40,124 50,84 18,58 58,55"
                 fill="{a}" fill-opacity="0.9" stroke="#fff" stroke-opacity="0.55" stroke-width="3"/>
        <text x="74" y="88" text-anchor="middle" font-size="28" font-weight="800" fill="#fff">↑</text>"""
    if k == "robot":
        return f"""
        <rect x="36" y="36" width="78" height="70" rx="16" fill="#0b0c0e" fill-opacity="0.4" stroke="#fff" stroke-opacity="0.6" stroke-width="4"/>
        <circle cx="58" cy="66" r="8" fill="{a}"/><circle cx="92" cy="66" r="8" fill="{a}"/>
        <rect x="56" y="86" width="38" height="8" rx="4" fill="#fff" fill-opacity="0.7"/>
        <line x1="75" y1="18" x2="75" y2="36" stroke="#fff" stroke-width="5"/>
        <circle cx="75" cy="14" r="6" fill="#fff"/>"""
    if k == "broadcast":
        return f"""
        <circle cx="70" cy="75" r="14" fill="#fff"/>
        <path d="M90 55 A36 36 0 0 1 90 95" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/>
        <path d="M108 40 A58 58 0 0 1 108 110" fill="none" stroke="{a}" stroke-width="6" stroke-linecap="round"/>
        <path d="M40 55 A36 36 0 0 0 40 95" fill="none" stroke="#fff" stroke-opacity="0.45" stroke-width="5"/>"""
    if k == "emoji":
        return f"""
        <circle cx="70" cy="75" r="48" fill="#f0b232"/>
        <circle cx="52" cy="62" r="7" fill="#1e1f22"/><circle cx="88" cy="62" r="7" fill="#1e1f22"/>
        <path d="M48 90 Q70 112 92 90" fill="none" stroke="#1e1f22" stroke-width="6" stroke-linecap="round"/>"""
    if k == "invite":
        return f"""
        <circle cx="48" cy="70" r="22" fill="#fff" fill-opacity="0.85"/>
        <circle cx="92" cy="70" r="22" fill="{a}" fill-opacity="0.9"/>
        <path d="M70 70 L110 40" stroke="#fff" stroke-width="5" stroke-linecap="round"/>
        <polygon points="110,28 124,48 98,46" fill="#fff"/>"""
    if k == "coin":
        return f"""
        <circle cx="74" cy="75" r="48" fill="#f0b232" stroke="#fff" stroke-opacity="0.4" stroke-width="4"/>
        <circle cx="74" cy="75" r="34" fill="none" stroke="#8a6a10" stroke-width="4"/>
        <text x="74" y="88" text-anchor="middle" font-size="42" font-weight="800" fill="#6b5210">₺</text>"""
    if k == "git":
        return f"""
        <circle cx="40" cy="40" r="12" fill="#fff"/><circle cx="40" cy="110" r="12" fill="#fff"/>
        <circle cx="110" cy="75" r="12" fill="{a}"/>
        <line x1="40" y1="52" x2="40" y2="98" stroke="#fff" stroke-width="8"/>
        <line x1="40" y1="75" x2="98" y2="75" stroke="#fff" stroke-width="8"/>"""
    if k == "timer":
        return f"""
        <circle cx="74" cy="78" r="48" fill="#0b0c0e" fill-opacity="0.35" stroke="#fff" stroke-opacity="0.6" stroke-width="5"/>
        <circle cx="74" cy="78" r="36" fill="{a}" fill-opacity="0.85"/>
        <line x1="74" y1="78" x2="74" y2="52" stroke="#fff" stroke-width="6" stroke-linecap="round"/>
        <line x1="74" y1="78" x2="96" y2="90" stroke="#fff" stroke-width="5" stroke-linecap="round"/>
        <rect x="62" y="18" width="24" height="12" rx="3" fill="#fff"/>"""
    if k == "pet":
        return f"""
        <ellipse cx="74" cy="88" rx="42" ry="34" fill="#fff" fill-opacity="0.9"/>
        <circle cx="74" cy="52" r="28" fill="#fff" fill-opacity="0.95"/>
        <circle cx="64" cy="50" r="5" fill="#111"/><circle cx="86" cy="50" r="5" fill="#111"/>
        <ellipse cx="74" cy="62" rx="8" ry="5" fill="{a}"/>
        <circle cx="42" cy="40" r="12" fill="#fff" fill-opacity="0.85"/><circle cx="106" cy="40" r="12" fill="#fff" fill-opacity="0.85"/>"""
    if k == "trivia":
        return f"""
        <circle cx="74" cy="75" r="48" fill="#fff" fill-opacity="0.92"/>
        <text x="74" y="92" text-anchor="middle" font-size="56" font-weight="800" fill="{a}">?</text>"""
    if k == "roster":
        return f"""
        <rect x="28" y="28" width="90" height="100" rx="10" fill="#fff" fill-opacity="0.9"/>
        <rect x="40" y="44" width="66" height="10" rx="2" fill="{a}"/>
        <rect x="40" y="64" width="50" height="8" rx="2" fill="#111" fill-opacity="0.2"/>
        <rect x="40" y="82" width="58" height="8" rx="2" fill="#111" fill-opacity="0.2"/>
        <rect x="40" y="100" width="40" height="8" rx="2" fill="#111" fill-opacity="0.2"/>"""
    if k == "role":
        return f"""
        <circle cx="74" cy="70" r="40" fill="{a}" fill-opacity="0.9" stroke="#fff" stroke-opacity="0.5" stroke-width="4"/>
        <path d="M50 78 Q74 108 98 78" fill="none" stroke="#fff" stroke-width="6"/>
        <circle cx="60" cy="58" r="6" fill="#fff"/><circle cx="88" cy="58" r="6" fill="#fff"/>"""
    # spark / default
    return f"""
    <circle cx="74" cy="75" r="36" fill="#fff" fill-opacity="0.15"/>
    <path d="M74 20 L82 60 L122 68 L90 92 L100 132 L74 108 L48 132 L58 92 L26 68 L66 60 Z"
          fill="{a}" fill-opacity="0.95" stroke="#fff" stroke-opacity="0.45" stroke-width="3"/>"""


def attach_banner(bot: dict) -> dict:
    """Bot sözlüğüne SVG data-URI banner ekler (yerinde)."""
    brand = bot.get("brand") or bot.get("name") or "BOT"
    bot["banner"] = banner_svg(
        brand=str(brand),
        color=str(bot.get("color") or "#5865f2"),
        color2=str(bot.get("color2") or "#111216"),
        motif=str(bot.get("motif") or "spark"),
        icon=str(bot.get("icon") or "🤖"),
    )
    return bot
