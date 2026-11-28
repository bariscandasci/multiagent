// 3D odada başka bir kullanıcının avatarına ya da isim etiketine tıklayınca açılan mini profil kartı.
// Ad, unvan / rol ve çevrimiçi durum; "Mesaj Gönder" (doğrudan mesaj) ve duruma göre arkadaşlık
// butonu. Arkadaşlık ve DM için uygulamanın mevcut /api/social uçları ve social.js durumu kullanılır
// (Supabase friendships / direct_messages); ayrı bir tablo ya da durum yoktur.
(function () {
  const STATUS = {
    online: ["Çevrimiçi", "online"], idle: ["Boşta", "idle"], busy: ["Rahatsız Etmeyin", "busy"],
    meeting: ["Toplantıda", "busy"], invisible: ["Çevrimiçi", "online"],
  };
  const ROLE = { founder: "Kurucu", admin: "Yönetici", employee: "Üye" };

  let card = null;
  let current = null; // açık kartın kişisi
  let busy = false;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function close() {
    if (card) card.remove();
    card = null;
    current = null;
  }

  function toast(text, kind) {
    if (window.bcdToast) window.bcdToast(text, kind);
  }

  function place(x, y) {
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1; // CSS zoom yedeği: görüntü px -> CSS px
    const vw = window.innerWidth / z;
    const vh = window.innerHeight / z;
    x /= z;
    y /= z;
    // Tıklanan noktanın sağında; sığmazsa solunda. Ekran dışına taşmaz.
    let left = x + 14;
    if (left + width > vw - 12) left = x - width - 14;
    let top = y - 24;
    card.style.left = Math.max(12, Math.min(left, vw - width - 12)) + "px";
    card.style.top = Math.max(12, Math.min(top, vh - height - 12)) + "px";
  }

  // Arkadaşlık bölümü: arkadaş / gönderilmiş istek / gelen istek / hiçbiri.
  function paintFriendship(box, username) {
    box.replaceChildren();
    const social = window.bcdSocial;
    if (!username || !social) {
      box.append(el("p", "peer-card-hint", "Misafir kullanıcı: arkadaşlık ve mesaj için hesap gerekir."));
      return;
    }
    const relation = social.relation(username);
    const message = el("button", "peer-card-btn is-primary", "Mesaj Gönder");
    message.type = "button";
    message.dataset.peerAction = "message";
    if (relation !== "friend") {
      message.disabled = true;
      message.title = "Doğrudan mesaj için önce arkadaş olun.";
    }
    message.addEventListener("click", () => {
      const name = current && current.userId;
      close();
      if (name) social.openChat(name);
    });

    const actions = el("div", "peer-card-actions");
    actions.append(message);
    if (relation === "friend") {
      const badge = el("span", "peer-card-badge is-friend", "✓ Arkadaşsınız");
      const remove = el("button", "peer-card-link", "Arkadaşlıktan çıkar");
      remove.type = "button";
      remove.dataset.peerAction = "unfriend";
      remove.addEventListener("click", () => run(() => social.unfriend(username), "Arkadaşlıktan çıkarıldı."));
      actions.append(badge);
      box.append(actions, remove);
      return;
    }
    if (relation === "outgoing") {
      const sent = el("button", "peer-card-btn", "İstek Gönderildi");
      sent.type = "button";
      sent.disabled = true;
      sent.dataset.peerAction = "sent";
      actions.append(sent);
      const undo = el("button", "peer-card-link", "İsteği geri çek");
      undo.type = "button";
      undo.addEventListener("click", () => run(() => social.cancel(username), "İstek geri çekildi."));
      box.append(actions, undo);
      return;
    }
    if (relation === "incoming") {
      const accept = el("button", "peer-card-btn is-accent", "İsteği Kabul Et");
      accept.type = "button";
      accept.dataset.peerAction = "accept";
      accept.addEventListener("click", () => run(() => social.accept(username), (current ? current.name : "Kişi") + " artık arkadaşın."));
      actions.append(accept);
      box.append(actions);
      return;
    }
    const add = el("button", "peer-card-btn is-accent", "Arkadaş Ekle");
    add.type = "button";
    add.dataset.peerAction = "add";
    add.addEventListener("click", () => run(() => social.request(username), "Arkadaşlık isteği gönderildi."));
    actions.append(add);
    box.append(actions);
  }

  async function run(task, success) {
    if (busy || !current) return;
    busy = true;
    const box = card && card.querySelector(".peer-card-social");
    box && box.querySelectorAll("button").forEach((button) => { button.disabled = true; });
    try {
      await task();
      toast(success, "ok");
    } catch (error) {
      toast(error.message || "İşlem yapılamadı.", "error");
    } finally {
      busy = false;
      if (card && current) paintFriendship(card.querySelector(".peer-card-social"), current.userId);
    }
  }

  // peer: odadaki kişinin görünümü (ad, unvan, rol, durum, kullanıcı adı, profil fotoğrafı).
  async function open(peer, x, y) {
    if (!peer) return;
    close();
    // Hesabı olan kişide tam Kullanıcı Profil Kartı (profilecard.js) açılır; misafirde bu mini kart kalır.
    if (peer.userId && window.bcdProfileCard) {
      window.bcdProfileCard.showAt(peer.userId, x, y);
      return;
    }
    current = peer;
    card = el("div", "peer-card");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", (peer.name || "Kullanıcı") + " profili");
    const head = el("div", "peer-card-head");
    const face = el("span", "peer-card-avatar");
    if (/^\/api\/attachments\//.test(peer.avatar || "")) {
      const img = el("img");
      img.src = peer.avatar;
      img.alt = "";
      face.append(img);
    } else {
      face.textContent = String(peer.name || "?").trim().charAt(0).toLocaleUpperCase("tr");
    }
    const [label, tone] = STATUS[peer.status] || STATUS.online;
    const dot = el("i", "peer-card-dot is-" + tone);
    face.append(dot);
    const who = el("div", "peer-card-who");
    who.append(el("strong", "peer-card-name", peer.name || "Kullanıcı"));
    const meta = el("span", "peer-card-meta");
    const role = ROLE[peer.role] || "";
    meta.textContent = [peer.title, role && role !== peer.title ? role : ""].filter(Boolean).join(" · ") || "Üye";
    who.append(meta);
    who.append(el("span", "peer-card-status is-" + tone, label + (peer.userId ? " · @" + peer.userId : "")));
    const shut = el("button", "peer-card-close", "×");
    shut.type = "button";
    shut.setAttribute("aria-label", "Kapat");
    shut.addEventListener("click", close);
    head.append(face, who, shut);
    const social = el("div", "peer-card-social");
    social.append(el("p", "peer-card-hint", "Yükleniyor…"));
    card.append(head, social);
    document.body.append(card);
    place(x, y);
    try {
      if (window.bcdSocial && window.bcdSocial.ensureLoaded) await window.bcdSocial.ensureLoaded();
    } catch (error) { /* durum yüklenemezse "Arkadaş Ekle" gösterilir */ }
    if (current !== peer) return;
    paintFriendship(social, peer.userId);
    place(x, y);
    const first = card.querySelector(".peer-card-btn:not([disabled])");
    if (first) first.focus({ preventScroll: true });
  }

  // Dışarı tıklayınca, ESC'de veya görünüm değişince kart kapanır.
  document.addEventListener("pointerdown", (event) => {
    if (card && !card.contains(event.target) && !(event.target.closest && event.target.closest("[data-peer-label]"))) close();
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && card) {
      event.stopPropagation();
      close();
    }
  }, true);
  new MutationObserver(() => { if (card && document.body.dataset.view !== "office") close(); })
    .observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
  window.addEventListener("bcd:social-changed", () => {
    if (card && current && !busy) paintFriendship(card.querySelector(".peer-card-social"), current.userId);
  });

  window.bcdOpenPeerCard = open;
  window.bcdClosePeerCard = close;
})();
