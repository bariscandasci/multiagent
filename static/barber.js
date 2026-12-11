/* Berber Randevu botu: sohbet içi mini randevu arayüzü + berber onay/red kontrolü.
   Veri sunucuda saklanır (data/barber/<topluluk>.json); sayfa yenilense de kaybolmaz.
   collab.js embedCard() kartları buraya decorate() ile verir; canlı güncelleme "barber_update" WS olayıyla gelir. */
(function () {
  "use strict";

  const STATUS = { pending: "⏳ Beklemede", approved: "✅ Onaylandı", rejected: "❌ Reddedildi", completed: "☑️ Tamamlandı", cancelled: "🚫 İptal edildi" };
  const DAYS = ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"];
  const stores = new Map(); // topluluk -> { cfg, manager, me, appts: Map, loaded, loading }
  const cards = new Set(); // { card, id, community }
  const panels = new Set(); // { render, community }

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const communityOf = (channel) => (String(channel || "").includes(":") ? String(channel).split(":")[0] : "bcd");
  const toast = (text, type) => { if (window.bcdToast) window.bcdToast(text, type || "ok"); };

  async function call(path, options) {
    const res = await fetch(path, Object.assign({ credentials: "same-origin" }, options || {}, options && options.body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.body) } : {}));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "İşlem başarısız.");
    return data;
  }

  function storeOf(community) {
    if (!stores.has(community)) stores.set(community, { cfg: null, manager: false, me: "", appts: new Map(), loaded: false, loading: null });
    return stores.get(community);
  }

  async function load(community, force) {
    const store = storeOf(community);
    if (store.loaded && !force) return store;
    if (store.loading) return store.loading;
    store.loading = call("/api/bots/barber/" + encodeURIComponent(community) + "/state").then((data) => {
      store.cfg = data.config;
      store.manager = Boolean(data.manager);
      store.me = String(data.me || "");
      store.appts = new Map((data.appointments || []).map((row) => [row.id, row]));
      store.loaded = true;
      return store;
    }).finally(() => { store.loading = null; });
    return store.loading;
  }

  // Onaylı, tamamlanmış ve karar bekleyen (pending) talepler saati tutar; Reddet / iptal saati serbest bırakır.
  const taken = (store, date, time) => Array.from(store.appts.values()).some((row) => (row.status === "approved" || row.status === "completed" || row.status === "pending") && row.date === date && row.time === time);
  const approvedList = (store) => Array.from(store.appts.values()).filter((row) => row.status === "approved").sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const validPhone = (text) => /^[0-9+()\-\s]{7,20}$/.test(text.trim()) && (text.match(/\d/g) || []).length >= 7;
  const validRoom = (text) => /^[\p{L}\p{N}\-\/. ]{1,12}$/u.test(text.trim());
  const mineList = (store) => Array.from(store.appts.values()).filter((row) => row.customer && store.me && String(row.customer).toLowerCase() === store.me.toLowerCase()).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const pendingList = (store) => Array.from(store.appts.values()).filter((row) => row.status === "pending");
  const dateLabel = (iso, today) => {
    if (iso === today) return "Bugün";
    const d = new Date(iso + "T00:00:00");
    const t = new Date(today + "T00:00:00");
    if (Math.round((d - t) / 86400000) === 1) return "Yarın";
    return d.getDate() + " " + DAYS[d.getDay()];
  };
  const when = (row) => row.date.split("-").reverse().join(".") + " " + row.time;

  // ---- Mini randevu arayüzü (kartın içinde açılır) ----
  function buildPanel(box, community, channel, startTab) {
    const state = { tab: startTab || "book", date: "", time: "", service: "", note: "", phone: "", room: "", busy: false };
    const entry = { community, render };
    panels.add(entry);

    function render() {
      if (!box.isConnected) { panels.delete(entry); return; }
      const store = storeOf(community);
      if (!store.cfg) return;
      const cfg = store.cfg;
      if (!state.date) state.date = cfg.dates[0];
      if (!state.service) state.service = cfg.services[0];
      const root = el("div", "barber-panel");
      const tabs = el("div", "barber-tabs");
      // Rol bazlı sekmeler: müşteri = Randevu Al + Randevularım; berber = Randevu Al + Bekleyen + Onaylanan.
      const defs = [["book", "Randevu Al"]];
      if (store.manager) defs.push(["pending", "Bekleyen Talepler (" + pendingList(store).length + ")"], ["approved", "Onaylanan Randevular (" + approvedList(store).length + ")"]);
      else defs.push(["mine", "Randevularım (" + mineList(store).length + ")"]);
      if (!defs.some(([id]) => id === state.tab)) state.tab = "book";
      defs.forEach(([id, label]) => {
        const tab = el("button", "barber-tab" + (state.tab === id ? " is-on" : ""), label);
        tab.type = "button";
        tab.addEventListener("click", () => { state.tab = id; render(); });
        tabs.append(tab);
      });
      root.append(tabs);
      root.append(state.tab === "mine" ? mineView(store) : state.tab === "pending" || state.tab === "approved" ? manageView(store) : bookView(store));
      box.replaceChildren(root);
    }

    function bookView(store) {
      const cfg = store.cfg;
      const wrap = el("div", "barber-book");
      wrap.append(el("div", "barber-label", "Tarih"));
      const dates = el("div", "barber-pills");
      cfg.dates.forEach((iso) => {
        const pill = el("button", "barber-pill" + (state.date === iso ? " is-on" : ""), dateLabel(iso, cfg.today));
        pill.type = "button";
        pill.addEventListener("click", () => { state.date = iso; state.time = ""; render(); });
        dates.append(pill);
      });
      wrap.append(dates, el("div", "barber-label", "Saat"));
      const grid = el("div", "barber-slots");
      cfg.slots.forEach((time) => {
        const past = state.date === cfg.today && time <= cfg.now;
        const busy = taken(store, state.date, time);
        const btn = el("button", "barber-slot" + (state.time === time ? " is-on" : "") + (busy ? " is-taken" : ""), busy ? "Dolu" : time);
        btn.type = "button";
        if (busy) btn.title = time + " dolu";
        btn.disabled = busy || past;
        if (!busy && !past) btn.addEventListener("click", () => { state.time = time; render(); });
        if (busy) { const t = el("small", "", time); btn.prepend(t); }
        grid.append(btn);
      });
      wrap.append(grid, el("div", "barber-label", "Hizmet"));
      const services = el("div", "barber-pills");
      cfg.services.forEach((name) => {
        const pill = el("button", "barber-pill" + (state.service === name ? " is-on" : ""), name);
        pill.type = "button";
        pill.addEventListener("click", () => { state.service = name; render(); });
        services.append(pill);
      });
      const field = (label, key, attrs, ok) => {
        const box = el("label", "barber-field");
        box.append(el("span", "barber-field-label", label + " *"));
        const input = document.createElement("input");
        input.className = "barber-note";
        input.required = true;
        Object.assign(input, attrs);
        input.value = state[key];
        input.addEventListener("input", () => {
          state[key] = input.value;
          input.classList.toggle("is-bad", Boolean(input.value) && !ok(input.value));
          sync();
        });
        input.classList.toggle("is-bad", Boolean(state[key]) && !ok(state[key]));
        box.append(input);
        return box;
      };
      const phone = field("Telefon numarası", "phone", { type: "tel", maxLength: 20, placeholder: "05xx xxx xx xx", autocomplete: "tel" }, validPhone);
      const room = field("Oda numarası", "room", { type: "text", maxLength: 12, placeholder: "Örn. 214" }, validRoom);
      const note = document.createElement("input");
      note.type = "text";
      note.className = "barber-note";
      note.maxLength = 200;
      note.placeholder = "Not (isteğe bağlı)";
      note.value = state.note;
      note.addEventListener("input", () => { state.note = note.value; });
      const complete = () => Boolean(state.date && state.time && validPhone(state.phone) && validRoom(state.room));
      const submit = el("button", "barber-submit", state.busy ? "Gönderiliyor…" : "Randevu Talep Et");
      submit.type = "button";
      const sync = () => { submit.disabled = !complete() || state.busy; };
      sync();
      submit.addEventListener("click", async () => {
        state.busy = true; render();
        try {
          const data = await call("/api/bots/barber/" + encodeURIComponent(community) + "/request", { method: "POST", body: { date: state.date, time: state.time, service: state.service, note: state.note, phone: state.phone.trim(), room: state.room.trim(), channel } });
          store.appts.set(data.appointment.id, data.appointment);
          toast("Randevu talebiniz berbere iletildi (Beklemede).");
          state.time = ""; state.note = "";
          if (box.dataset.closeOnDone) box.hidden = true;
        } catch (error) {
          toast(error.message, "error");
          load(community, true).catch(() => {}).then(refreshAll);
        }
        state.busy = false; render();
      });
      wrap.append(services, phone, room, note, submit);
      return wrap;
    }

    function mineView(store) {
      const wrap = el("div", "barber-manage");
      const rows = mineList(store);
      wrap.append(el("div", "barber-label", "Randevularım"));
      if (!rows.length) { wrap.append(el("div", "barber-empty", "Henüz randevu talebiniz yok.")); return wrap; }
      rows.forEach((row) => {
        const line = el("div", "barber-row");
        const main = el("div", "barber-row-main");
        main.append(el("strong", "", when(row)), el("span", "barber-badge is-" + row.status, STATUS[row.status] || row.status));
        const meta = el("div", "barber-meta");
        [["Hizmet", row.service], ["Tel", row.phone], ["Oda", row.room]].forEach(([label, value]) => {
          const chip = el("span", "barber-meta-item");
          chip.append(el("b", "", label + ": "), document.createTextNode(value || "—"));
          meta.append(chip);
        });
        main.append(meta);
        line.append(main);
        if (row.status === "pending" || row.status === "approved") line.append(decisionButtons(row, "mine"));
        wrap.append(line);
      });
      return wrap;
    }

    function manageView(store) {
      const wrap = el("div", "barber-manage");
      const pending = state.tab === "pending";
      const rows = pending ? pendingList(store).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)) : approvedList(store);
      wrap.append(el("div", "barber-label", pending ? "Bekleyen talepler" : "Onaylanan randevular (tarih ve saate göre)"));
      if (!rows.length) { wrap.append(el("div", "barber-empty", "Kayıt yok.")); return wrap; }
      rows.forEach((row) => {
        const line = el("div", "barber-row");
        const main = el("div", "barber-row-main");
        main.append(el("strong", "", row.display), el("span", "barber-when", " · " + when(row)));
        const meta = el("div", "barber-meta");
        [["Hizmet", row.service], ["Tel", row.phone], ["Oda", row.room]].forEach(([label, value]) => {
          const chip = el("span", "barber-meta-item");
          chip.append(el("b", "", label + ": "), document.createTextNode(value || "—"));
          meta.append(chip);
        });
        main.append(meta);
        if (row.note) main.append(el("div", "barber-row-note", "Not: " + row.note));
        line.append(main, decisionButtons(row, pending ? "request" : "approved"));
        wrap.append(line);
      });
      return wrap;
    }

    render();
    load(community).then(render).catch((error) => { box.replaceChildren(el("div", "barber-empty", error.message)); });
    return entry;
  }

  function decisionButtons(row, mode) {
    const bar = el("span", "barber-decide");
    const mk = (label, cls, decision) => {
      const btn = el("button", "barber-btn " + cls, label);
      btn.type = "button";
      btn.addEventListener("click", async () => {
        bar.querySelectorAll("button").forEach((b) => { b.disabled = true; });
        try {
          const store = storeOf(communityOf(row.channel));
          const data = await call("/api/bots/barber/" + encodeURIComponent(communityOf(row.channel)) + "/appointments/" + encodeURIComponent(row.id) + "/decide", { method: "POST", body: { decision } });
          store.appts.set(data.appointment.id, Object.assign({}, store.appts.get(row.id) || {}, data.appointment));
          refreshAll();
        } catch (error) {
          toast(error.message, "error");
          bar.querySelectorAll("button").forEach((b) => { b.disabled = false; });
          load(communityOf(row.channel), true).then(refreshAll).catch(() => {});
        }
      });
      return btn;
    };
    if (mode === "mine") bar.append(mk("İptal Et", "is-reject", "withdraw"));
    else if (mode === "approved") bar.append(mk("Tamamlandı", "is-approve", "complete"), mk("İptal", "is-reject", "cancel"));
    else bar.append(mk("Onayla", "is-approve", "approve"), mk("Reddet", "is-reject", "reject"));
    return bar;
  }

  // ---- Sohbetteki kartlar ----
  function paintRequestCard(item) {
    const store = storeOf(item.community);
    const row = store.appts.get(item.id);
    const status = (row && row.status) || item.status;
    item.card.dataset.barberStatus = status;
    item.card.classList.remove("is-pending", "is-approved", "is-rejected");
    item.card.classList.add("is-" + status);
    const fields = item.card.querySelectorAll(".msg-embed-fields > div");
    fields.forEach((box) => {
      const name = box.querySelector("dt");
      const value = box.querySelector("dd");
      if (name && value && name.textContent === "Durum") value.textContent = STATUS[status] || STATUS.pending;
    });
    let bar = item.card.querySelector(".barber-card-actions");
    const showButtons = store.loaded && store.manager && status === "pending" && row;
    if (showButtons && !bar) {
      bar = el("div", "barber-card-actions");
      item.card.querySelector(".msg-embed-main").append(bar);
    }
    if (bar) {
      bar.replaceChildren();
      bar.hidden = !showButtons;
      if (showButtons) bar.append(decisionButtons(row, "request"));
    }
  }

  function decorate(card, embed, channel) {
    const community = communityOf(channel);
    if (embed.kind === "barber_request" && embed.appt) {
      const item = { card, id: embed.appt.id, community, status: embed.appt.status };
      cards.add(item);
      paintRequestCard(item);
      load(community).then(() => paintRequestCard(item)).catch(() => {});
      return;
    }
    if (embed.kind !== "barber") return;
    const main = card.querySelector(".msg-embed-main");
    const bar = el("div", "msg-embed-actions");
    const open = el("button", "msg-embed-btn", "Randevu Al");
    open.type = "button";
    const chip = el("button", "barber-chip", "Bekleyen Talepler");
    chip.type = "button";
    chip.hidden = true;
    bar.append(open, chip);
    const box = el("div", "barber-box");
    box.hidden = true;
    let built = false;
    const show = (tab) => {
      box.hidden = tab === "close";
      if (tab === "close") return;
      if (built) box.replaceChildren();
      built = true;
      buildPanel(box, community, channel, tab);
    };
    open.addEventListener("click", () => { if (box.hidden || box.dataset.tab !== "book") { box.dataset.tab = "book"; show("book"); } else show("close"); });
    chip.addEventListener("click", () => { if (box.hidden || box.dataset.tab !== "pending") { box.dataset.tab = "pending"; show("pending"); } else show("close"); });
    main.append(bar, box);
    if (embed.auto_open) { const tab = embed.start_tab || "book"; box.dataset.tab = tab; show(tab); }
    load(community).then((store) => {
      if (!store.manager) return;
      chip.hidden = false;
      const paint = () => { chip.textContent = "Bekleyen Talepler (" + pendingList(store).length + ")"; };
      paint();
      const entry = { community, render: () => { if (!chip.isConnected) panels.delete(entry); else paint(); } };
      panels.add(entry);
    }).catch(() => {});
  }

  function refreshAll() {
    cards.forEach((item) => { if (!item.card.isConnected) cards.delete(item); else paintRequestCard(item); });
    panels.forEach((entry) => entry.render());
    refreshPill();
  }

  // ---- Bekleyen talepler rozeti: sunucuda kalıcı kayıttan gelir, kart / panel kapansa da yenilense de görünür ----
  function ensurePill() {
    let pill = document.getElementById("barber-pending-pill");
    if (pill) return pill;
    const anchor = document.getElementById("community-brand-btn");
    if (!anchor) return null;
    pill = el("button", "barber-pending-pill");
    pill.id = "barber-pending-pill";
    pill.type = "button";
    pill.hidden = true;
    pill.addEventListener("click", openPendingModal);
    anchor.insertAdjacentElement("afterend", pill);
    return pill;
  }

  function refreshPill() {
    const pill = ensurePill();
    const api = window.bcdCommunities;
    if (!pill || !api || !api.detail) return;
    const detail = api.detail();
    const community = api.active ? api.active() : "bcd";
    // barber_pending yalnız berber / yönetici için gelir ve bot kuruluyken vardır
    if (!detail || typeof detail.barber_pending !== "number") { pill.hidden = true; return; }
    const store = storeOf(community);
    if (!store.loaded && !store.loading && detail.barber_pending > 0) load(community).then(refreshPill).catch(() => {});
    const count = store.loaded && store.manager ? pendingList(store).length : detail.barber_pending;
    pill.hidden = count < 1;
    pill.textContent = "💈 Bekleyen Talepler (" + count + ")";
    pill.title = "Onay bekleyen randevu talepleri";
  }

  function openPendingModal() {
    const api = window.bcdCommunities;
    const community = api && api.active ? api.active() : "bcd";
    const overlay = el("div", "barber-modal");
    const card = el("div", "barber-modal-card");
    const head = el("div", "barber-modal-head");
    const close = el("button", "barber-modal-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Kapat");
    head.append(el("strong", "", "💈 Berber Randevu"), close);
    const box = el("div", "barber-box");
    card.append(head, box);
    overlay.append(card);
    const dismiss = () => { overlay.remove(); refreshPill(); };
    close.addEventListener("click", dismiss);
    overlay.addEventListener("click", (event) => { if (event.target === overlay) dismiss(); });
    overlay.addEventListener("keydown", (event) => { if (event.key === "Escape") dismiss(); });
    document.body.append(overlay);
    buildPanel(box, community, "", "pending");
  }

  window.setInterval(() => { if (!document.hidden) refreshPill(); }, 5000);
  window.setTimeout(refreshPill, 1500);

  // Canlı güncelleme: yeni talep / onay / red.
  window.addEventListener("bcd:barber", (event) => {
    const payload = event.detail || {};
    const row = payload.appointment;
    if (!row) return;
    const store = storeOf(payload.community || "bcd");
    const old = store.appts.get(row.id);
    store.appts.set(row.id, Object.assign({}, old || {}, row));
    if (store.manager) load(payload.community || "bcd", true).then(refreshAll).catch(() => {}); // not alanı dahil tam kayıt
    if (old && old.status !== row.status && store.me && String(row.customer || "").toLowerCase() === store.me.toLowerCase()) {
      toast(row.status === "approved" ? "Randevunuz onaylandı: " + when(row) : "Randevu talebiniz reddedildi: " + when(row), row.status === "approved" ? "ok" : "error");
    }
    refreshAll();
  });

  window.bcdBarber = { decorate, load, refresh: refreshAll };
})();
