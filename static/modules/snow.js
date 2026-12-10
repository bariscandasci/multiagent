(function () {
  "use strict";
  // Yılbaşı teması (data-theme="new-year") için hafif kar yağışı katmanı.
  // Tıklamaları engellemez (pointer-events: none). Tane sayısı performans dostudur: normal 52, Orta 40, Düşük 18.
  // 3D ofiste gizlenir (oda içinde kendi 3D karı var); sekme gizliyken ve "hareketi azalt" tercihinde durur.
  var COUNTS = { high: 52, medium: 40, low: 18 };
  var canvas = null;
  var ctx = null;
  var flakes = [];
  var raf = 0;
  var last = 0;
  var width = 0;
  var height = 0;
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function themeOn() {
    return document.documentElement.dataset.theme === "new-year";
  }

  function inOffice() {
    return Boolean(document.body && document.body.dataset.view === "office");
  }

  function quality() {
    var q = document.documentElement.dataset.gfx;
    return COUNTS[q] ? q : "high";
  }

  function target() {
    return COUNTS[quality()];
  }

  function spawn(initial) {
    return {
      x: Math.random() * width,
      y: initial ? Math.random() * height : -6,
      r: 1 + Math.random() * 2.4,
      v: 22 + Math.random() * 34, // px/sn
      drift: 8 + Math.random() * 14,
      phase: Math.random() * Math.PI * 2,
      a: 0.35 + Math.random() * 0.5,
    };
  }

  function resize() {
    if (!canvas) return;
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = width;
    canvas.height = height;
  }

  function ensure() {
    if (canvas) return;
    canvas = document.createElement("canvas");
    canvas.id = "snow-overlay";
    canvas.setAttribute("aria-hidden", "true");
    document.body.appendChild(canvas);
    ctx = canvas.getContext("2d");
    resize();
    window.addEventListener("resize", resize);
  }

  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    last = 0;
    if (ctx) ctx.clearRect(0, 0, width, height);
  }

  function frame(now) {
    raf = 0;
    if (!themeOn() || inOffice() || document.hidden) {
      if (canvas) canvas.hidden = true;
      return;
    }
    canvas.hidden = false;
    var dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;
    var want = target();
    while (flakes.length < want) flakes.push(spawn(true));
    if (flakes.length > want) flakes.length = want;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#ffffff";
    for (var i = 0; i < flakes.length; i += 1) {
      var f = flakes[i];
      f.y += f.v * dt;
      f.x += Math.sin(now / 1400 + f.phase) * f.drift * dt;
      if (f.y > height + 6 || f.x < -8 || f.x > width + 8) {
        flakes[i] = spawn(false);
        continue;
      }
      ctx.globalAlpha = f.a;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, 6.2832);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(frame);
  }

  function sync() {
    if (!themeOn() || reduced) {
      stop();
      if (canvas) canvas.hidden = true;
      return;
    }
    ensure();
    if (!raf && !document.hidden && !inOffice()) {
      canvas.hidden = false;
      raf = requestAnimationFrame(frame);
    } else if (inOffice()) {
      stop();
      canvas.hidden = true;
    }
  }

  // Tema, görünüm (2D/3D) ve grafik kalitesi değişince yeniden değerlendir.
  window.addEventListener("bcd:theme", sync);
  window.addEventListener("bcd:perf", sync);
  document.addEventListener("visibilitychange", sync);
  new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-gfx"] });
  var bodyWatch = function () {
    if (!document.body) return;
    new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
    sync();
  };
  if (document.body) bodyWatch();
  else document.addEventListener("DOMContentLoaded", bodyWatch);
})();
