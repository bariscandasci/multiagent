// Sesli oda yayınının mini oynatıcısı (PiP).
// Ekran paylaşımının ana oynatıcısı yalnız sesli oda sahnesindedir. Kullanıcı sesli odadan kopmadan
// bir metin kanalına ya da başka bir sunucuya geçerse (sesli sohbet arka plandayken) ve odada aktif bir
// ekran paylaşımı varsa sağ altta küçük, tıklanabilir bir oynatıcı çıkar; tıklayınca sesli oda sahnesine
// dönülür. Sahneye dönülünce, odadan ayrılınca ya da paylaşım bitince kendiliğinden kaybolur.
// Yayınlar yalnız aynı sesli kanaldakilere gider (collab.js / api/presence.py); sesli kanalda olmayan
// kimse bu oynatıcıyı görmez.
(function () {
  const voiceShares = new Map(); // aynı sesli kanaldaki kişi -> paylaşım akışı
  let dismissed = null; // kapatılan akış: o paylaşım için yeniden açılmaz

  const pip = document.createElement("aside");
  pip.id = "voice-pip";
  pip.className = "voice-pip";
  pip.hidden = true;
  pip.setAttribute("aria-label", "Sesli odadaki ekran paylaşımı");
  pip.innerHTML =
    '<button type="button" class="voice-pip-open" title="Sesli odaya dön" aria-label="Sesli odaya dön">' +
    '<video class="voice-pip-video" autoplay playsinline muted></video>' +
    '<span class="voice-pip-badge"><b>CANLI</b><span class="voice-pip-who"></span></span>' +
    '<span class="voice-pip-hint">Sesli odaya dön</span>' +
    "</button>" +
    '<button type="button" class="voice-pip-close" title="Gizle" aria-label="Mini oynatıcıyı gizle">×</button>';
  document.body.append(pip);
  const video = pip.querySelector("video");

  function live(stream) {
    return Boolean(stream && stream.getVideoTracks().some((track) => track.readyState === "live"));
  }

  // Gösterilecek yayın: odadaki birinin paylaşımı, yoksa kendi paylaşımım.
  function source() {
    for (const [id, stream] of voiceShares) {
      if (live(stream)) return { stream, name: ((window.bcdPeerName && window.bcdPeerName(id)) || "Biri") + " ekranını paylaşıyor" };
    }
    const own = window.bcdMediaState ? window.bcdMediaState().screenShareStream : null;
    if (live(own)) return { stream: own, name: "Ekranınızı paylaşıyorsunuz" };
    return null;
  }

  function render() {
    const voice = window.bcdVoiceState ? window.bcdVoiceState() : { on: false };
    const view = document.body.dataset.view || "";
    // DM arama paneli açıkken paylaşım zaten panelin sahnesinde; yüzen pencere sohbetin üstüne binmesin.
    const dmPanel = document.getElementById("dm-call-panel");
    const inDmCall = view === "dm" && Boolean(dmPanel) && !dmPanel.hidden;
    const backgrounded = voice.on && view !== "voice" && view !== "office" && !inDmCall;
    const src = backgrounded ? source() : null;
    if (!src || src.stream === dismissed) {
      pip.hidden = true;
      if (video.srcObject) video.srcObject = null;
      return;
    }
    pip.hidden = false;
    pip.querySelector(".voice-pip-who").textContent = src.name;
    if (video.srcObject !== src.stream) {
      video.srcObject = src.stream;
      video.play().catch(() => {});
    }
  }

  pip.querySelector(".voice-pip-open").addEventListener("click", () => {
    if (window.bcdGoToVoice) window.bcdGoToVoice();
  });
  pip.querySelector(".voice-pip-close").addEventListener("click", (event) => {
    event.stopPropagation();
    dismissed = video.srcObject;
    render();
  });

  // Görünüm (sahne <-> metin kanalı), ses durumu ve paylaşım değişince yeniden değerlendirilir.
  new MutationObserver(render).observe(document.body, { attributes: true, attributeFilter: ["data-view", "class"] });
  window.addEventListener("bcd:voice", render);
  window.setInterval(render, 1500);

  window.bcdChatShare = {
    voiceShare(stream, id) {
      voiceShares.set(id, stream);
      stream.getVideoTracks().forEach((track) => track.addEventListener("ended", render));
      stream.addEventListener("removetrack", render);
      render();
    },
    voiceShareEnded(id) {
      if (voiceShares.delete(id)) render();
    },
    state: () => ({ visible: !pip.hidden, shares: voiceShares.size }),
  };
  render();
})();
