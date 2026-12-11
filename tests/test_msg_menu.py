from pathlib import Path

S = Path(__file__).resolve().parents[1] / "static"


def read(name):
    return (S / name).read_text(encoding="utf-8")


def test_invite_copy_uses_shared_fallback_and_feedback():
    js = read("communities.js")
    assert "bcdChat.copyText(link.textContent)" in js and "Kopyalandı!" in js
    flow = read("chatflow.js")
    assert 'document.execCommand("copy")' in flow and "navigator.clipboard.writeText" in flow


def test_profile_not_opened_by_right_click_on_messages():
    js = read("profilecard.js")
    assert '#profile-pop, input, textarea, .msg, .dm-msg' in js
    assert '.msg[data-user]")\n    if (!tagged' not in js


def test_message_menu_options_channel_and_dm():
    flow = read("chatflow.js")
    for label in ("Metni Kopyala", "Mesaj Bağlantısını Kopyala", "Düzenle", "Sil"):
        assert f'"{label}"' in flow
    assert "Yanıtla" not in flow[flow.index("function contextMenu"):]
    assert "getSelection" in flow and "closeContextMenu" in flow
    assert "bcdChat.contextMenu" in read("collab.js") and "bcdChat.contextMenu" in read("social.js")


def test_message_text_selectable():
    assert ".msg-text, .dm-bubble, .dm-text { user-select: text" in read("style.css")


def test_chat_close_corner_button_removed():
    assert "chat-close" not in read("index.html") and "chat-close" not in read("style.css")
