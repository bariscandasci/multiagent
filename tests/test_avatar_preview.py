"""Karakter Özelleştirme: 3D önizleme odadaki gerçek avatar bileşenini kullanır; aksesuarlar kemiğe ve ölçüye oturur."""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STATIC = ROOT / "static"


def _read(*parts: str) -> str:
    return (STATIC.joinpath(*parts)).read_text(encoding="utf-8")


def test_settings_preview_renders_the_active_room_avatar():
    preview = _read("modules", "avatar_preview.js")
    # Aynı avatar bileşeni: yeni bir model yüklenmez, odadaki kit kullanılır.
    assert "window.bcdAvatarKit" in preview and "api.create(latest)" in preview
    assert "GLTFLoader" not in preview
    assert "OrbitControls" in preview
    assert "controls.minPolarAngle = polar" in preview and "controls.maxPolarAngle = polar" in preview  # yalnız yatay dönüş
    assert "controls.enableZoom" in preview or "minDistance" in preview
    assert '"idle"' in preview  # nefes alma / idle animasyonu
    assert "has-3d" in preview  # model yoksa SVG yedeği kalır
    office = _read("office.js")
    assert "window.bcdAvatarKit" in office and 'new CustomEvent("bcd:avatar-kit")' in office
    assert "adventurer.glb" in office
    account = _read("account.js")
    assert "window.bcdAvatarPreview.update(look)" in account  # renk / kıyafet / aksesuar değişimi anında önizlemeye
    index = _read("index.html")
    assert 'id="acc-figure-stage"' in index and "/static/modules/avatar_preview.js" in index
    assert ".acc-figure-canvas" in _read("style.css")


def test_accessories_follow_bones_and_are_measured_on_the_model():
    office = _read("office.js")
    # Ölçü: model üzerinde ölçülen kafa sınırları + gövde yüzeyine ışın (raycast).
    for name in ("headMetrics", "surfaceZ", "followBone", "REF_HEAD", "HAIR_PROFILE", "hatHalfWidth", "contrastShade"):
        assert name in office
    # İskelet: kafa parçaları Head, gövde parçaları Chest kemiğinin dönüşünü izler (yalnız konum değil).
    assert "followBone(a.headHolder, a.headBone, a.headRest, figure)" in office
    assert "followBone(a.bodyHolder, a.chestBone, a.bodyRest, figure)" in office
    assert "EXTRA_HEAD_SCALE" not in office and "EXTRA_HEAD_LIFT" not in office  # eski sabit ofsetler kalktı
    # Yuva başına tek parça: görünüm değişince figür baştan kurulur, eskisinin malzemeleri bırakılır.
    assert "material.dispose" in office
    for slot in ("buildHat", "buildGlasses", "buildHeadphones", "buildHairExtras", "buildFaceMarks"):
        assert slot in office


def test_appearance_reaches_every_player_with_the_same_component():
    office = _read("office.js")
    # Kendi avatarın, uzaktaki oyuncular ve oturma pozu aynı makeAvatar / lookFromAppearance yolundan geçer.
    assert "lookFromAppearance(pendingLook || window.officeAppearance" in office
    assert "applyAppearance(group, peer.appearance)" in office
    assert "applyAppearance(entry.group, peer.appearance)" in office
