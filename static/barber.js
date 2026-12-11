/* Berber Randevu botu: sohbet içi mini randevu arayüzü + berber onay/red kontrolü.
   Veri sunucuda saklanır (data/barber/<topluluk>.json); sayfa yenilense de kaybolmaz.
   collab.js embedCard() kartları buraya decorate() ile verir; canlı güncelleme "barber_update" WS olayıyla gelir. */
(function () {
  "use strict";

  const STATUS = { pending: "⏳ Beklemede", approved: "✅ Onaylandı", rejected: "❌ Reddedildi" };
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

  const taken = (store, date, time) => Array.from(store.appts.values()).some((row) => row.status === "approved" && row.date === date && row.time === time);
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
    const state = { tab: startTab || "book", date: "", time: "", service: "", note: "", busy: false };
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
      const tabBook = el("button", "barber-tab" + (state.tab === "book" ? " is-on" : ""), "Randevu Al");
      tabBook.type = "button";
      tabBook.addEventListener("click", () => { state.tab = "book"; render(); });
      tabs.append(tabBook);
      if (store.manager) {
        const tabMine = el("button", "barber-tab" + (state.tab === "manage" ? " is-on" : ""), "Bekleyen Talepler (" + pendingList(store).length + ")");
        tabMine.type = "button";
        tabMine.addEventListener("click", () => { state.tab = "manage"; render(); });
        tabs.append(tabMine);
      }
      root.append(tabs);
      root.append(state.tab === "manage" && store.manager ? manageView(store) : bookView(store));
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
      const note = document.createElement("input");
      note.type = "text";
      note.className = "barber-note";
      note.maxLength = 200;
      note.placeholder = "Not (isteğe bağlı)";
      note.value = state.note;
      note.addEventListener("input", () => { state.note = note.value; });
      const submit = el("button", "barber-submit", state.busy ? "Gönderiliyor…" : "Randevu Talep Et");
      submit.type = "button";
      submit.disabled = !state.time || state.busy;
      submit.addEventListener("click", async () => {
        state.busy = true; render();
        try {
          const data = await call("/api/bots/barber/" + encodeURIComponent(community) + "/request", { method: "POST", body: { date: state.date, time: state.time, service: state.service, note: state.note, channel } });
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
      wrap.append(services, note, submit);
      return wrap;
    }

    function manageView(store) {
      const wrap = el("div", "barber-manage");
      const today = store.cfg.today;
      const list = (title, rows, actions) => {
        wrap.append(el("div", "barber-label", title));
        if (!rows.length) { wrap.append(el("div", "barber-empty", "Kayıt yok.")); return; }
        rows.forEach((row) => {
          const line = el("div", "barber-row");
          line.append(el("span", "barber-row-main", row.display + " · " + when(row) + " · " + row.service + (row.note ? " — " + row.note : "")));
          if (actions) line.append(decisionButtons(row));
          wrap.append(line);
        });
      };
      list("Bekleyen talepler", pendingList(store).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)), true);
      list("Bugünkü randevularım", Array.from(store.appts.values()).filter((row) => row.status === "approved" && row.date === today).sort((a, b) => a.time.localeCompare(b.time)), false);
      return wrap;
    }

    render();
    load(community).then(render).catch((error) => { box.replaceChildren(el("div", "barber-empty", error.message)); });
    return entry;
  }

  function decisionButtons(row) {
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
    bar.append(mk("Onayla", "is-approve", "approve"), mk("Reddet", "is-reject", "reject"));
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
      if (showButtons) bar.append(decisionButtons(row));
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
    chip.addEventListener("click", () => { if (box.hidden || box.dataset.tab !== "manage") { box.dataset.tab = "manage"; show("manage"); } else show("close"); });
    main.append(bar, box);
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
  }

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
