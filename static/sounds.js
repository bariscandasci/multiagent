(function () {
  // Uygulama sesleri: dosyasız Web Audio sentezi, ortak ana ses düzeyi (%0-200) ve "tüm sesleri kapat".
  // collab.js bildirim, kanal giriş/çıkış ve mikrofon seslerini buradan çalar; Ayarlar önizlemeleri de aynı yolu kullanır.
  const KEY = "bcd-sounds";
  const prefs = (() => {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (error) { saved = {}; }
    const volume = Number(saved.volume);
    return { volume: Number.isFinite(volume) ? Math.min(200, Math.max(0, volume)) : 100, muted: saved.muted === true };
  })();
  let context = null;
  let master = null;

  // [frekans, başlangıç (sn), süre (sn), tepe kazanç, dalga]
  const RECIPES = {
    message: [[880, 0, 0.32, 0.18, "sine"], [1318.5, 0.11, 0.32, 0.18, "sine"]],
    join: [[783.99, 0, 0.22, 0.09, "triangle"], [1174.66, 0.09, 0.22, 0.09, "triangle"]],
    leave: [[1174.66, 0, 0.22, 0.09, "triangle"], [659.25, 0.1, 0.22, 0.09, "triangle"]],
    "mic-on": [[390, 0, 0.09, 0.08, "sine"], [540, 0.09, 0.09, 0.08, "sine"]],
    "mic-off": [[520, 0, 0.09, 0.08, "sine"], [390, 0.09, 0.09, 0.08, "sine"]],
  };

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (error) { /* depolama kapalı */ }
  }

  function ensure() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return null;
    if (!context) {
      context = new Context();
      master = context.createGain();
      master.connect(context.destination);
    }
    if (context.state === "suspended") context.resume().catch(() => {});
    master.gain.value = prefs.volume / 100;
    return context;
  }

  function play(kind) {
    const notes = RECIPES[kind];
    if (!notes || prefs.muted || prefs.volume <= 0) return false;
    try {
      const ctx = ensure();
      if (!ctx) return false;
      const now = ctx.currentTime;
      notes.forEach(([frequency, offset, length, peak, wave]) => {
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillator.type = wave;
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(peak, now + offset + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + length);
        oscillator.connect(gain).connect(master);
        oscillator.start(now + offset);
        oscillator.stop(now + offset + length + 0.03);
      });
      return true;
    } catch (error) {
      return false;
    }
  }

  window.bcdSounds = {
    play,
    kinds: Object.keys(RECIPES),
    prefs: () => Object.assign({}, prefs),
    setVolume(value) {
      prefs.volume = Math.min(200, Math.max(0, Number(value) || 0));
      if (master) master.gain.value = prefs.volume / 100;
      save();
    },
    setMuted(value) {
      prefs.muted = Boolean(value);
      save();
    },
  };
})();
