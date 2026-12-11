"""DM arama arayüzü: yuvarlak kamera, gelen arama, zil sesi, paylaşım kontrolleri."""
from pathlib import Path

from fastapi.testclient import TestClient

from api.app import app

STATIC = Path(__file__).resolve().parent.parent / "static"


def read(name: str) -> str:
    return (STATIC / name).read_text(encoding="utf-8")


def test_camera_goes_inside_round_avatar_and_off_clears_video():
    js = read("collab.js")
    assert "participantTile(person, { circle: true })" in js
    assert 'avatar.classList.add("has-cam")' in js
    # kamera kapanınca önbellekteki <video> temizlenir (donmuş kare kalmaz)
    assert "entry.video.srcObject = null; tileVideos.delete(key)" in js
    css = read("style.css")
    assert ".tile-avatar.has-cam video.tile-video" in css and "border-radius: 50%" in css
    assert ".voice-tile.is-self .tile-avatar.has-cam video.tile-video { transform: scaleX(-1); }" in css


def test_participant_count_uses_real_total_and_share_goes_to_stage():
    js = read("collab.js")
    assert 'list.length + " katılımcı · bağlı"' in js
    assert "others.length" not in js.split("function paintDmCallPanel")[1].split("window.bcdPaintDmCall")[0]
    html = read("index.html")
    assert html.index('id="dm-call-media"') < html.index('id="dm-call-grid"')
    assert "Paylaşımı Durdur" in js and "Ekran / Pencere Değiştir" in js


def test_share_stop_switch_and_leave_buttons_present():
    html = read("index.html")
    for ident in ("dm-call-share-switch", "dm-call-hangup", "dm-call-mic", "dm-call-camera"):
        assert f'id="{ident}"' in html
    js = read("collab.js")
    assert "switchDmScreenShare" in js and "replaceTrack(next)" in js
    # tarayıcının "Paylaşımı durdur" düğmesi de temiz kapatır
    assert 'track.addEventListener("ended"' in js


def test_ringtone_is_web_audio_and_incoming_ui_exists():
    sounds = read("sounds.js")
    assert "startRing" in sounds and "stopRing" in sounds and "createOscillator" in sounds
    social = read("social.js")
    assert "seni arıyor..." in social and "Kabul Et" in social and "Reddet" in social
    assert "Sesli Aramaya Katıl" in social and "RING_MS = 30000" in social
    assert "dm_call_end" in social and "dm-row-ringing" in social
    assert 'id="dm-incoming-card"' in read("index.html")


def test_pip_hidden_while_dm_call_open_and_links_wrap():
    assert "inDmCall" in read("chatshare.js")
    assert "overflow-wrap: anywhere" in read("style.css")


def test_call_end_route_requires_login():
    client = TestClient(app)
    response = client.post("/api/social/dm/biri/call/end", json={"reason": "declined"})
    assert response.status_code in (401, 403)


def test_focus_mode_zoom_icon_esc_and_single_red_button():
    js = read("collab.js")
    assert "toggleDmFocus" in js and "dm-share-zoom" in js and "Büyüt / Tam Ekran" in js
    assert 'event.key !== "Escape" || dmCallMode !== "fullscreen"' in js
    html = read("index.html")
    assert 'id="dm-call-share-stop"' not in html  # dock'ta tek kırmızı buton: Aramadan Ayrıl
    css = read("style.css")
    assert ".dm-call-panel.is-fullscreen .dm-call-media:not([hidden]) { flex: 1 1 0; min-height: 0;" in css
    assert "object-fit: contain" in css


def test_accept_runs_chat_and_call_in_parallel_with_cleanup():
    social = read("social.js")
    body = social.split("async function joinIncoming")[1].split("function stopOutgoing")[0]
    assert "Promise.allSettled([chat, call])" in body and "finally" in body
