"""DM giriş çubuğu: topluluk kanallarıyla aynı çubuk ve araçlar; placeholder o anki kişinin kullanıcı adını gösterir."""

from pathlib import Path

STATIC = Path(__file__).resolve().parents[1] / "static"


def _read(name: str) -> str:
    return (STATIC / name).read_text(encoding="utf-8")


def test_dm_composer_uses_the_channel_bar_and_tools():
    index = _read("index.html")
    start = index.index('<div class="composer-wrap dm-composer-wrap">')
    block = index[start : start + 3000]
    assert '<form id="dm-form" class="composer" hidden>' in block
    assert 'class="composer-plus"' in block and '<button type="submit">Gönder</button>' in block
    for mode in ("gif", "media", "sticker", "emoji"):
        assert f'id="dm-tool-{mode}" class="composer-tool"' in block
    assert 'id="dm-composer-pop"' in block and 'id="dm-composer-pop-body"' in block
    assert "dm-emoji-pop" not in index and "dm-composer\"" not in index  # eski ayrı DM çubuğu kalktı


def test_popover_and_shortcuts_are_shared_between_channel_and_dm():
    collab = _read("collab.js")
    social = _read("social.js")
    assert "window.bcdComposerPop = { open: openComposerPop, close: closeComposerPop }" in collab
    assert "popCtx.send(" in collab and 'say(channel, "gif:"' not in collab and 'say(channel, "sticker:"' not in collab
    assert "window.bcdDmPopCtx" in social and 'toolId: (mode) => "dm-tool-" + mode' in social
    # Kısayollar (Ctrl+G / M / E / S) ekranda görünen giriş kutusuna uygulanır.
    assert "window.bcdDmPopCtx" in collab and "visible(channelPopCtx)" in collab


def test_dm_placeholder_names_the_current_person_and_rich_messages_render():
    social = _read("social.js")
    assert 'dmInput.placeholder = "@" + person.username + " kullanıcısına mesaj gönder"' in social
    assert 'idleInput.placeholder = "Mesaj yaz"' in social
    # GIF ve çıkartma: kanallarla aynı "gif:" / "sticker:" biçimi, DM'de de çizilir; emoticon dönüşümü URL'yi bozmaz.
    assert "function richOf(" in social and "dm-sticker" in social and "dm-gif" in social
    assert "!richOf(text)" in social


def test_dm_links_are_clickable():
    social = _read("social.js")
    css = _read("style.css")
    assert "function linkify(" in social and 'link.target = "_blank"' in social and 'link.rel = "noopener noreferrer"' in social
    assert "paragraph.append(linkify(item.text))" in social
    assert "window.bcdOpenImage(href," in social  # görsel bağlantısı lightbox'ta açılır
    assert ".dm-text a.msg-link" in css
