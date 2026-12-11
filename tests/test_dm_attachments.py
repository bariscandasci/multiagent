"""DM ekleri: hazırlanıp Gönder'de gider, her dosya türü kabul edilir, balonsuz görsel çerçevesi, kesilmeyen metinler."""

from pathlib import Path

STATIC = Path(__file__).resolve().parents[1] / "static"


def _read(name: str) -> str:
    return (STATIC / name).read_text(encoding="utf-8")


def test_dm_files_are_staged_like_channels_and_never_auto_sent():
    social = _read("social.js")
    index = _read("index.html")
    # Yapıştır / seç / bırak → önizleme (chip) olarak bekler; mesaj yalnız Gönder'de gider.
    assert "function stageDmFiles(" in social and "function paintDmTray(" in social
    assert "uploadDmFiles" not in social
    assert social.count("stageDmFiles(") >= 4  # paste, seçici, sürükle-bırak (2)
    assert 'id="dm-attach-tray"' in index and "attach-chip-remove" in social
    # Panodaki her dosya (yalnız görsel değil) bekler; boş değil ise Gönder gönderir.
    assert "const staged = dmPending.length > 0;" in social
    assert 'if (dmPending.some((entry) => entry.state === "uploading"))' in social
    # Seçici dosya listesi, input sıfırlanmadan önce kopyalanır (canlı FileList boşalıyordu).
    assert "Array.from(fileInput.files || [])" in social


def test_every_file_type_is_selectable_and_rendered_as_a_card():
    index = _read("index.html")
    social = _read("social.js")
    collab = _read("collab.js")
    assert 'id="dm-file" type="file" multiple hidden>' in index
    assert 'id="attach-input" type="file" multiple hidden>' in index  # accept filtresi yok
    assert "(image|file|video)" in social
    for needle in ("dm-filecard", "formatBytes(", "att-download", "dm-video"):
        assert needle in social
    assert 'entry.kind === "video"' in collab and "att-video" in collab
    # Kanalda da panodaki her dosya eklenir.
    assert "const images = items.filter" not in collab


def test_media_bubble_wraps_the_image_and_texts_are_not_cut():
    css = _read("style.css")
    social = _read("social.js")
    assert 'bubble.classList.add("is-media")' in social and "dm-media-time" in social
    assert ".dm-bubble.is-media" in css and "max-width: 360px" in css
    assert "window.bcdOpenImage(url, attachment.name)" in social  # tıklayınca lightbox
    # Sol alt kullanıcı kartı: durum yazısı kesilmez; başlık sarar; boş avatar gizlenir.
    assert ".user-row .user-identity .user-status { flex: none; overflow: visible;" in css
    assert ".dm-home-head p { flex: 1 1 18rem;" in css and "white-space: normal" in css
    assert ".dm-bar-avatar[hidden] { display: none !important; }" in css
