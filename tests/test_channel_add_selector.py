"""Regression: voice channel rows must not open the create-channel modal."""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
HTML = (ROOT / "static" / "index.html").read_text(encoding="utf-8")


def test_modal_binder_only_targets_channel_add_buttons():
    assert 'querySelectorAll(".channel-add[data-channel-kind], button.channel-add")' in APP
    # Broad selector that caused Genel / voice rows to open the modal must be gone.
    assert 'querySelectorAll("[data-channel-kind]")' not in APP
    assert "stopPropagation()" in APP


def test_nav_office_is_voice_row_not_channel_add():
    assert 'id="nav-office"' in HTML
    assert 'data-channel-kind="voice"' in HTML
    # + button remains the create entry point.
    assert 'class="channel-add"' in HTML
    assert 'data-channel-kind="voice" aria-label="Sesli kanal ekle"' in HTML
