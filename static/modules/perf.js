// Grafik / performans ayarları: 3D kalite kademesi, otomatik FPS koruması, donanım ivmesi.
// Klasik script (importmap'ten önce yüklenir); office.js ve ayarlar paneli window.bcdPerf üzerinden okur.
(function () {
  "use strict";
  var KEY = "bcd.perf.v1";
  var ORDER = ["low", "medium", "high"];
  var PROFILES = {
    low: { dpr: 1, shadows: false, shadowMap: 0, antialias: false, lights: "min", labelEvery: 4, bloomless: true },
    medium: { dpr: 1.25, shadows: true, shadowMap: 512, antialias: true, lights: "full", labelEvery: 2 },
    high: { dpr: 1.5, shadows: true, shadowMap: 2048, antialias: true, lights: "full", labelEvery: 1 },
  };

  function lowEndHint() {
    var cores = navigator.hardwareConcurrency || 8;
    var memory = navigator.deviceMemory || 8;
    return cores <= 4 || memory <= 4;
  }

  function load() {
    var saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (error) { saved = {}; }
    return {
      quality: ORDER.indexOf(saved.quality) >= 0 ? saved.quality : (lowEndHint() ? "medium" : "high"),
      auto: saved.auto !== false,
      hwAccel: saved.hwAccel !== false,
    };
  }

  var prefs = load();
  var degraded = null; // otomatik FPS koruması bu oturumda kaliteyi düşürdüyse
  try { degraded = sessionStorage.getItem(KEY + ".degraded"); } catch (error) { degraded = null; }
  if (ORDER.indexOf(degraded) < 0) degraded = null;

  function effective() {
    if (!prefs.auto || !degraded) return prefs.quality;
    return ORDER.indexOf(degraded) < ORDER.indexOf(prefs.quality) ? degraded : prefs.quality;
  }

  function paintRoot() {
    var root = document.documentElement;
    root.dataset.gfx = effective();
    root.dataset.gfxSet = prefs.quality;
  }

  function emit() {
    paintRoot();
    window.dispatchEvent(new CustomEvent("bcd:perf", { detail: { quality: effective(), prefs: Object.assign({}, prefs) } }));
  }

  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (error) { /* depolama kapalı */ }
  }

  // ---- Otomatik FPS koruması: ardışık yavaş pencerelerde kalite bir kademe düşer (geri çıkmaz) ----
  var win = { time: 0, frames: 0, slow: 0 };
  function reportFrame(dtMs) {
    if (!prefs.auto || !(dtMs > 0) || dtMs > 1000) return;
    win.time += dtMs;
    win.frames += 1;
    if (win.time < 2500) return;
    var fps = (win.frames * 1000) / win.time;
    win.time = 0;
    win.frames = 0;
    win.slow = fps < 28 ? win.slow + 1 : 0;
    if (win.slow < 2) return;
    win.slow = 0;
    var index = ORDER.indexOf(effective());
    if (index <= 0) return;
    degraded = ORDER[index - 1];
    try { sessionStorage.setItem(KEY + ".degraded", degraded); } catch (error) { /* yok */ }
    emit();
    if (typeof window.bcdToast === "function") window.bcdToast("Düşük FPS algılandı: 3D kalite otomatik olarak düşürüldü.");
  }

  function resetFrames() { win.time = 0; win.frames = 0; win.slow = 0; }

  var perf = {
    profile: function (quality) { return PROFILES[quality || effective()] || PROFILES.medium; },
    effective: effective,
    get: function () { return Object.assign({}, prefs); },
    set: function (patch) {
      Object.assign(prefs, patch || {});
      if (patch && patch.quality) degraded = null;
      if (patch && patch.auto === false) degraded = null;
      try { sessionStorage.removeItem(KEY + ".degraded"); } catch (error) { /* yok */ }
      if (degraded) try { sessionStorage.setItem(KEY + ".degraded", degraded); } catch (error) { /* yok */ }
      persist();
      emit();
    },
    reportFrame: reportFrame,
    resetFrames: resetFrames,
  };
  window.bcdPerf = perf;
  paintRoot();

  // ---- Ayarlar paneli (Görünüm sekmesi) ----
  function wire() {
    var quality = document.getElementById("perf-quality");
    var auto = document.getElementById("perf-auto");
    var hw = document.getElementById("perf-hw");
    var note = document.getElementById("perf-hw-note");
    var restart = document.getElementById("perf-restart");
    var restartBtn = document.getElementById("perf-restart-btn");
    if (!quality && !hw) return;
    if (quality) {
      quality.value = prefs.quality;
      quality.addEventListener("change", function () { perf.set({ quality: quality.value }); });
    }
    if (auto) {
      auto.checked = prefs.auto;
      auto.addEventListener("change", function () { perf.set({ auto: auto.checked }); });
    }
    var desktop = window.bcdDesktop && typeof window.bcdDesktop.getHardwareAcceleration === "function";
    if (hw) {
      hw.checked = prefs.hwAccel;
      if (desktop) {
        window.bcdDesktop.getHardwareAcceleration().then(function (value) {
          hw.checked = value !== false;
          if (hw.checked !== prefs.hwAccel) perf.set({ hwAccel: hw.checked });
        }).catch(function () { /* varsayılan */ });
      } else if (note) {
        note.textContent = "Windows masaüstü uygulamasında GPU işlemeyi kapatır; tarayıcıda tarayıcının kendi ayarı geçerlidir.";
      }
      hw.addEventListener("change", function () {
        perf.set({ hwAccel: hw.checked });
        if (desktop) {
          window.bcdDesktop.setHardwareAcceleration(hw.checked);
          if (restart) restart.hidden = false;
        }
      });
    }
    if (restartBtn && desktop) restartBtn.addEventListener("click", function () { window.bcdDesktop.relaunchApp(); });
    window.addEventListener("bcd:perf", function () {
      if (quality && quality.value !== prefs.quality) quality.value = prefs.quality;
      var live = document.getElementById("perf-live");
      if (live) live.textContent = effective() === prefs.quality ? "" : "Şu an otomatik olarak düşürüldü: " + ({ low: "Düşük", medium: "Orta", high: "Yüksek" })[effective()];
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();
