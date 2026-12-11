"""Sol sunucu çubuğu: hover kartında aktif sesli kanallar + avatar yığını ve ikon üstünde aktif ses rozeti."""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


def test_voice_channels_exposed_per_community_and_tip_renders_them():
    collab = read("static", "collab.js")
    assert "window.bcdVoiceChannelsOf" in collab and 'key.startsWith(communityId + ":")' in collab
    js = read("static", "communities.js")
    for needle in ("community-tip-voice", "avatarStack", "people.length > 5", '"+" + (people.length - 5)', "paintRailVoice", "community-voice-badge", "bcd:presence", "bcd:voice"):
        assert needle in js
    # ekran dışına taşmayı önleyen sınırlama
    assert "window.innerHeight - height - 8" in js


def test_css_has_overlap_ring_badge_and_no_pointer_events():
    css = read("static", "style.css")
    assert ".community-tip-avatar + .community-tip-avatar { margin-left: -6px; }" in css
    assert "box-shadow: 0 0 0 2px #111917" in css  # ring
    assert ".community-voice-badge" in css and "top: -3px; right: -3px" in css
    assert ".community-bubble { overflow: visible; }" in css  # rozet kırpılmaz
    tip = css[css.index("/* Hover kartı: aktif sesli kanallar"):]
    assert "pointer-events: none" in tip and "z-index: 120" in tip


def test_logo_is_wrapped_so_it_can_hold_the_badge():
    html = read("static", "index.html")
    assert '<span class="rail-logo-wrap"><img class="rail-logo"' in html
