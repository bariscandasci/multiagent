/* Çevrimdışı katman, bildirim/iğne menüleri, destek merkezi. */
(function () {

  function toast(message, type) {
    if (window.bcdToast) window.bcdToast(message, type || "info");
  }

  function currentChannel() {
    return (window.bcdCurrentChannel && window.bcdCurrentChannel()) || "genel";
  }

  function api(path, opts) {
    const options = opts || {};
    return fetch(path, {
      method: options.method || "GET",
      credentials: "same-origin",
      headers: options.body ? { "content-type": "application/json" } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
    }).then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || ("HTTP " + res.status));
      return data;
    });
  }

  // ---- 1. Çevrimdışı katman ----
  function ensureOffline() {
    let layer = document.getElementById("offline-overlay");
    if (layer) return layer;
    layer = document.createElement("div");
    layer.id = "offline-overlay";
    layer.className = "offline-overlay";
    layer.hidden = true;
    layer.innerHTML =
      '<div class="offline-card" role="alertdialog" aria-labelledby="offline-title" aria-describedby="offline-desc">' +
      '<div class="offline-orbit" aria-hidden="true"><i></i><i></i><i></i></div>' +
      '<h2 id="offline-title">İnternet Bağlantısı Yok</h2>' +
      '<p id="offline-desc">Bağlantı bekleniyor… Oda ve sohbet durumu geri gelince yeniden senkronize edilecek.</p>' +
      '<button type="button" id="offline-retry" class="offline-retry">Yeniden bağlan</button>' +
      "</div>";
    document.body.appendChild(layer);
    layer.querySelector("#offline-retry").addEventListener("click", () => {
      window.dispatchEvent(new CustomEvent("bcd:force-reconnect"));
      pingHealth(true);
    });
    return layer;
  }

  let offlineShown = false;
  let failStreak = 0;
  let healthTimer = 0;

  function setOffline(on, reason) {
    const layer = ensureOffline();
    const next = Boolean(on);
    if (next === offlineShown && layer.classList.contains("is-on") === next) return;
    offlineShown = next;
    layer.hidden = !next;
    layer.classList.toggle("is-on", next);
    document.body.classList.toggle("is-offline", next);
    // Web: mevcut arayüzü bozmadan cam kart; arka plan yarı saydam kalır.
    if (!next) {
      failStreak = 0;
      window.dispatchEvent(new CustomEvent("bcd:connection-restored", { detail: { reason: reason || "online" } }));
    }
  }

  // index.html'deki #offline-retry (ensureOffline dinamik oluşturmasa bile)
  document.addEventListener("click", (event) => {
    if (event.target && event.target.id === "offline-retry") {
      window.dispatchEvent(new CustomEvent("bcd:force-reconnect"));
      pingHealth(true);
    }
  });

  function pingHealth(force) {
    return fetch("/api/health", { credentials: "same-origin", cache: "no-store" })
      .then((res) => {
        if (!res.ok) throw new Error("health");
        failStreak = 0;
        if (offlineShown || force) setOffline(false, "health");
        return true;
      })
      .catch(() => {
        failStreak += 1;
        if (!navigator.onLine || failStreak >= 2) setOffline(true, "health");
        return false;
      });
  }

  function startHealthWatch() {
    window.clearInterval(healthTimer);
    healthTimer = window.setInterval(() => pingHealth(false), 8000);
  }

  window.addEventListener("offline", () => setOffline(true, "offline"));
  window.addEventListener("online", () => {
    pingHealth(true);
    window.dispatchEvent(new CustomEvent("bcd:force-reconnect"));
  });
  window.addEventListener("bcd:ws-lost", () => setOffline(true, "ws"));
  window.addEventListener("bcd:ws-ready", () => setOffline(false, "ws"));
  document.addEventListener("DOMContentLoaded", () => {
    ensureOffline();
    startHealthWatch();
    if (!navigator.onLine) setOffline(true, "boot");
  });
  window.bcdOffline = { show: () => setOffline(true), hide: () => setOffline(false), ping: pingHealth };

  // ---- 5. Bildirim + Sabitlenen mesajlar (kanal üst başlığı) ----
  const NOTIFY_MENU = [
    { id: "all", label: "Tüm Mesajlar" },
    { id: "mentions", label: "Yalnızca @Bahsetmeler" },
    { id: "nothing", label: "Hiçbiri" },
    { id: "mute_1h", label: "Kanalı Sessize Al · 1 Saat", mute: true },
    { id: "mute_8h", label: "Kanalı Sessize Al · 8 Saat", mute: true },
    { id: "mute_forever", label: "Kanalı Sessize Al · Süresiz", mute: true },
  ];
  const LOCAL_NOTIFY = "bcd-channel-notify";
  const LOCAL_PINS = "bcd-pins";
  let openPopId = "";

  function validPinMid(value) {
    const mid = String(value == null ? "" : value).trim();
    if (!mid || mid === "null" || mid === "undefined" || mid === "none") return "";
    return mid;
  }

  function closePops(except) {
    document.querySelectorAll(".stage-pop, .channel-tool-pop, #notify-pop, #pin-pop, #pinned-messages-pop").forEach((node) => {
      if (except && node === except) return;
      node.hidden = true;
      node.setAttribute("hidden", "");
      node.classList.remove("is-open");
      node.style.setProperty("display", "none", "important");
      node.style.visibility = "hidden";
      node.style.opacity = "0";
      node.style.pointerEvents = "none";
    });
    if (!except) {
      openPopId = "";
      pinButtons().forEach((btn) => btn.setAttribute("aria-expanded", "false"));
      notifyButtons().forEach((btn) => btn.setAttribute("aria-expanded", "false"));
    }
  }

  function placePop(pop, anchor) {
    if (!pop || !anchor || !anchor.getBoundingClientRect) return;
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1;
    const rect = anchor.getBoundingClientRect();
    pop.hidden = false;
    pop.removeAttribute("hidden");
    pop.classList.add("is-open");
    pop.style.setProperty("display", "block", "important");
    pop.style.setProperty("visibility", "visible", "important");
    pop.style.setProperty("opacity", "1", "important");
    pop.style.setProperty("pointer-events", "auto", "important");
    pop.style.position = "fixed";
    pop.style.zIndex = "99999";
    // Önce görünür yap, sonra ölç.
    const width = Math.max(pop.offsetWidth || 280, 260);
    const height = Math.max(pop.offsetHeight || 120, 80);
    const left = Math.min(Math.max(8, rect.right / z - width), window.innerWidth / z - width - 8);
    const top = Math.min(Math.max(8, rect.bottom / z + 8), window.innerHeight / z - height - 8);
    pop.style.left = left + "px";
    pop.style.top = top + "px";
  }

  function notifyButtons() {
    return Array.from(document.querySelectorAll(".tool-bell, #channel-notify-btn"));
  }
  function pinButtons() {
    return Array.from(document.querySelectorAll(".tool-pin, #channel-pin-btn, #btn-pinned-messages"));
  }

  function readLocalNotify(channel) {
    try {
      const row = JSON.parse(localStorage.getItem(LOCAL_NOTIFY) || "{}")[channel];
      if (!row) return { mode: "all", muted: false, mute_until: "" };
      if (typeof row === "string") return { mode: row, muted: row === "mute" || row.startsWith("mute"), mute_until: "" };
      return {
        mode: row.mode || "all",
        muted: Boolean(row.muted || row.mode === "mute"),
        mute_until: row.mute_until || row.until || "",
      };
    } catch (_) {
      return { mode: "all", muted: false, mute_until: "" };
    }
  }

  function writeLocalNotify(channel, info) {
    try {
      const map = JSON.parse(localStorage.getItem(LOCAL_NOTIFY) || "{}");
      map[channel] = {
        mode: info.mode || "all",
        muted: Boolean(info.muted),
        mute_until: info.mute_until || "",
      };
      localStorage.setItem(LOCAL_NOTIFY, JSON.stringify(map));
    } catch (_) { /* depolama kapalı */ }
  }

  function paintNotifyBadge(info) {
    const muted = Boolean(info && (info.muted || info.mode === "mute"));
    notifyButtons().forEach((btn) => {
      btn.classList.toggle("is-muted-notify", muted);
      btn.setAttribute("aria-pressed", muted ? "true" : "false");
      btn.title = muted ? "Kanal sessizde · bildirim ayarları" : "Bildirimler";
      if (!btn.querySelector(".tool-mute-badge")) {
        const badge = document.createElement("span");
        badge.className = "tool-mute-badge";
        badge.setAttribute("aria-hidden", "true");
        btn.appendChild(badge);
      }
    });
  }

  async function loadNotify(channel) {
    try {
      const body = await api("/api/channel-meta/" + encodeURIComponent(channel) + "/notify");
      const info = {
        mode: body.mode || "all",
        muted: Boolean(body.muted || body.mode === "mute"),
        mute_until: body.mute_until || "",
      };
      writeLocalNotify(channel, info);
      paintNotifyBadge(info);
      return info;
    } catch (_) {
      const info = readLocalNotify(channel);
      paintNotifyBadge(info);
      return info;
    }
  }

  function ensureNotifyPop() {
    let pop = document.getElementById("notify-pop");
    if (pop) return pop;
    pop = document.createElement("div");
    pop.id = "notify-pop";
    pop.className = "stage-pop float-pop channel-tool-pop";
    pop.hidden = true;
    pop.setAttribute("role", "menu");
    pop.setAttribute("aria-label", "Bildirim ayarları");
    pop.innerHTML = "<p>Bildirim ayarları</p><div class='stage-pop-list' id='notify-pop-list'></div>";
    document.body.appendChild(pop);
    return pop;
  }

  function ensurePinPop() {
    let pop = document.getElementById("pin-pop");
    if (pop) return pop;
    pop = document.createElement("div");
    pop.id = "pin-pop";
    pop.className = "stage-pop float-pop pin-pop channel-tool-pop";
    pop.hidden = true;
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Sabitlenen mesajlar");
    pop.innerHTML = "<p class='pin-pop-title'>Sabitlenen mesajlar</p><div class='stage-pop-list' id='pin-pop-list'></div>";
    document.body.appendChild(pop);
    return pop;
  }

  function paintPinBadge(count) {
    const n = Math.max(0, Number(count) || 0);
    pinButtons().forEach((btn) => {
      btn.classList.toggle("has-pins", n > 0);
      btn.setAttribute("data-pin-count", String(n));
      let badge = btn.querySelector(".tool-pin-badge");
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "tool-pin-badge";
        badge.setAttribute("aria-hidden", "true");
        btn.appendChild(badge);
      }
      badge.textContent = n > 9 ? "9+" : (n ? String(n) : "");
      badge.hidden = n < 1;
    });
  }

  async function openNotifyMenu(anchor) {
    const channel = currentChannel();
    const pop = ensureNotifyPop();
    if (openPopId === "notify" && !pop.hidden) {
      closePops();
      return;
    }
    const list = pop.querySelector("#notify-pop-list");
    const info = await loadNotify(channel);
    const mode = info.mode || "all";
    list.replaceChildren();
    NOTIFY_MENU.forEach((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("role", "menuitemradio");
      let selected = false;
      if (item.mute) {
        selected = mode === "mute" && (
          (item.id === "mute_forever" && !info.mute_until)
          || item.id === mode
        );
      } else {
        selected = item.id === mode;
      }
      btn.className = selected ? "is-on" : "";
      btn.textContent = (selected ? "✓ " : "") + item.label;
      btn.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        let next = { mode: item.id, muted: Boolean(item.mute), mute_until: "" };
        try {
          next = await api("/api/channel-meta/" + encodeURIComponent(channel) + "/notify", {
            method: "PUT",
            body: { mode: item.id },
          });
        } catch (_) {
          writeLocalNotify(channel, next);
        }
        writeLocalNotify(channel, next);
        paintNotifyBadge(next);
        toast("Bildirim: " + item.label, "success");
        closePops();
      });
      list.appendChild(btn);
    });
    closePops(pop);
    openPopId = "notify";
    placePop(pop, anchor);
  }

  let pinOpenStamp = 0;
  let pinPopAnchor = null;

  function formatPinWhen(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value).slice(0, 16);
    return String(date.getDate()).padStart(2, "0") + "."
      + String(date.getMonth() + 1).padStart(2, "0") + "."
      + date.getFullYear() + " "
      + String(date.getHours()).padStart(2, "0") + ":"
      + String(date.getMinutes()).padStart(2, "0");
  }

  async function fetchPins(channel) {
    const body = await api("/api/channel-meta/" + encodeURIComponent(channel) + "/pins");
    const pins = (body.pins || []).filter((pin) => validPinMid(pin && (pin.mid || pin.id)));
    try {
      const map = JSON.parse(localStorage.getItem(LOCAL_PINS) || "{}");
      map[channel] = pins;
      localStorage.setItem(LOCAL_PINS, JSON.stringify(map));
    } catch (_) { /* yok */ }
    paintPinBadge(pins.length);
    return pins;
  }

  async function fillPinList(list, channel, anchor) {
    if (!list) return;
    list.innerHTML = "<p class='stage-pop-empty'>Yükleniyor…</p>";
    let pins = [];
    try {
      pins = await fetchPins(channel);
    } catch (_) {
      try { pins = (JSON.parse(localStorage.getItem(LOCAL_PINS) || "{}")[channel]) || []; } catch (e) { pins = []; }
      pins = (pins || []).filter((pin) => validPinMid(pin && (pin.mid || pin.id)));
      paintPinBadge(pins.length);
    }
    list.replaceChildren();
    if (!pins.length) {
      list.appendChild(Object.assign(document.createElement("p"), {
        className: "stage-pop-empty",
        textContent: "Bu kanalda henüz sabitlenmiş mesaj yok",
      }));
      return;
    }
    pins.forEach((pin) => {
      const row = document.createElement("article");
      row.className = "pin-row";
      const meta = document.createElement("div");
      meta.className = "pin-row-meta";
      const head = document.createElement("strong");
      head.textContent = pin.name || "Mesaj";
      const when = document.createElement("time");
      when.textContent = formatPinWhen(pin.at || pin.pinned_at);
      meta.append(head, when);
      const text = document.createElement("p");
      text.textContent = pin.text || "";
      const actions = document.createElement("div");
      actions.className = "pin-row-actions";
      const go = document.createElement("button");
      go.type = "button";
      go.className = "pin-go";
      go.textContent = "Mesaja Git";
      go.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const mid = validPinMid(pin.mid || pin.id);
        const target = document.querySelector('#channel-log [data-mid="' + mid.replace(/"/g, "") + '"]');
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "center" });
          target.classList.add("is-pin-flash");
          setTimeout(() => target.classList.remove("is-pin-flash"), 1400);
        }
        closePops();
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "pin-remove";
      remove.textContent = "Sabitlemeyi Kaldır";
      remove.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const mid = validPinMid(pin.mid || pin.id);
        try {
          await api("/api/channel-meta/" + encodeURIComponent(channel) + "/pins/" + encodeURIComponent(mid), { method: "DELETE" });
          toast("Sabitleme kaldırıldı.");
        } catch (error) {
          toast((error && error.message) || "Sabitleme kaldırılamadı.", "error");
          return;
        }
        if (window.bcdRefreshPins) window.bcdRefreshPins();
        await fillPinList(list, channel, anchor || pinPopAnchor);
        if (anchor || pinPopAnchor) placePop(ensurePinPop(), anchor || pinPopAnchor);
      });
      actions.append(go, remove);
      row.append(meta, text, actions);
      list.appendChild(row);
    });
  }

  function isPinPopOpen() {
    const pop = document.getElementById("pin-pop");
    return Boolean(pop && pop.classList.contains("is-open") && !pop.hidden);
  }

  async function openPinMenu(anchor, forceOpen) {
    const btn = (anchor && anchor.closest)
      ? (anchor.closest(".tool-pin, #channel-pin-btn, #btn-pinned-messages") || anchor)
      : (document.getElementById("btn-pinned-messages") || anchor);
    if (!btn) return;
    const channel = currentChannel();
    const pop = ensurePinPop();
    const now = Date.now();
    // Aynı tıklamanın ikinci tetiklemesini yut; gerçek toggle için forceOpen kullan.
    if (!forceOpen && isPinPopOpen() && openPopId === "pin") {
      if (now - pinOpenStamp < 500) return;
      closePops();
      return;
    }
    pinOpenStamp = now;
    pinPopAnchor = btn;
    closePops(pop);
    openPopId = "pin";
    btn.setAttribute("aria-expanded", "true");
    placePop(pop, btn);
    try {
      await fillPinList(pop.querySelector("#pin-pop-list"), channel, btn);
    } catch (_) {
      const list = pop.querySelector("#pin-pop-list");
      if (list) {
        list.replaceChildren(Object.assign(document.createElement("p"), {
          className: "stage-pop-empty",
          textContent: "Sabitlenen mesajlar yüklenemedi.",
        }));
      }
    }
    // Liste dolduktan sonra konum/görünürlüğü yeniden kilitle.
    if (openPopId === "pin") placePop(pop, btn);
  }

  async function togglePinMessage(msg) {
    const mid = validPinMid(msg && (msg.mid || msg.id || msg.message_id));
    if (!mid) {
      toast("Bu mesaj sabitlenemez (kimlik yok).", "error");
      return;
    }
    const channel = (msg && msg.channel) || currentChannel();
    try {
      const body = await api("/api/channel-meta/" + encodeURIComponent(channel) + "/pins");
      const pinned = (body.pins || []).some((row) => validPinMid(row.mid) === mid);
      if (pinned) {
        await api("/api/channel-meta/" + encodeURIComponent(channel) + "/pins/" + encodeURIComponent(mid), { method: "DELETE" });
        toast("Sabitleme kaldırıldı.");
      } else {
        await api("/api/channel-meta/" + encodeURIComponent(channel) + "/pins", {
          method: "POST",
          body: { mid, text: msg.text || "", name: msg.name || "", at: msg.at || "" },
        });
        toast("Mesaj sabitlendi.", "success");
      }
    } catch (error) {
      toast((error && error.message) || "Sabitleme kaydedilemedi.", "error");
      return;
    }
    if (window.bcdRefreshPins) window.bcdRefreshPins();
    const pop = document.getElementById("pin-pop");
    if (pop && openPopId === "pin" && !pop.hidden) {
      await fillPinList(pop.querySelector("#pin-pop-list"), channel, pinPopAnchor);
      if (pinPopAnchor) placePop(pop, pinPopAnchor);
    } else {
      try { await fetchPins(channel); } catch (_) { /* rozet sonra */ }
    }
  }

  function bindToolButton(btn) {
    if (!btn || btn.dataset.toolBound === "1") return;
    btn.dataset.toolBound = "1";
    // Tıklama yalnızca capture delegasyonunda — çift dinleyici popover'ı anında kapatıyordu.
    btn.style.pointerEvents = "auto";
    btn.style.position = "relative";
    btn.style.zIndex = "8";
    btn.style.webkitAppRegion = "no-drag";
  }

  function bindPinButtonDirect(btn) {
    if (!btn || btn.dataset.pinDirect === "1") return;
    btn.dataset.pinDirect = "1";
    btn.addEventListener("click", (event) => {
      // Capture delegasyon zaten işlediyse tekrar açma/kapa.
      if (event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      openPinMenu(btn);
    });
  }

  function bindChannelTools() {
    notifyButtons().forEach((btn) => bindToolButton(btn));
    pinButtons().forEach((btn) => {
      bindToolButton(btn);
      bindPinButtonDirect(btn);
    });
    loadNotify(currentChannel());
    fetchPins(currentChannel()).catch(() => paintPinBadge(0));
  }

  // Capture fazında bağla — üst katman / drag region click'i yutsa bile yakalanır.
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!target || !target.closest) return;
    const bell = target.closest(".tool-bell, #channel-notify-btn");
    const pin = target.closest(".tool-pin, #channel-pin-btn, #btn-pinned-messages");
    if (bell) {
      event.preventDefault();
      event.stopPropagation();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      openNotifyMenu(bell);
      return;
    }
    if (pin) {
      event.preventDefault();
      event.stopPropagation();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      openPinMenu(pin);
      return;
    }
    if (target.closest(".stage-pop, .channel-tool-pop, #pin-pop, #pinned-messages-pop, #notify-pop")) return;
    closePops();
  }, true);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closePops();
  });

  window.bcdPinMessage = togglePinMessage;
  window.bcdChannelTools = { bind: bindChannelTools, refreshNotify: () => loadNotify(currentChannel()), openNotify: openNotifyMenu, openPins: openPinMenu };

  // Sağ tık menüsündeki sabitle düğmesi collab.js'te; burada çift düğme ekleme.
  window.addEventListener("bcd:message-pins", (event) => {
    const payload = event.detail || {};
    const key = String(payload.channel || "");
    if (!key) return;
    const pins = (payload.pins || []).filter((pin) => validPinMid(pin && (pin.mid || pin.id)));
    try {
      const map = JSON.parse(localStorage.getItem(LOCAL_PINS) || "{}");
      map[key] = pins;
      localStorage.setItem(LOCAL_PINS, JSON.stringify(map));
    } catch (_) { /* yok */ }
    if (key === currentChannel()) {
      paintPinBadge(pins.length);
      const pop = document.getElementById("pin-pop");
      if (pop && openPopId === "pin" && !pop.hidden) {
        fillPinList(pop.querySelector("#pin-pop-list"), key, pinPopAnchor).then(() => {
          if (pinPopAnchor) placePop(pop, pinPopAnchor);
        });
      }
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindChannelTools);
  } else {
    bindChannelTools();
  }
  // Kanal değişince rozeti güncelle
  new MutationObserver(() => {
    const ch = currentChannel();
    loadNotify(ch);
    fetchPins(ch).catch(() => paintPinBadge(0));
  }).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });

  // ---- 7. Destek merkezi ----
  function buildHelpPop() {
    const pop = document.getElementById("help-pop");
    if (!pop) return;
    pop.classList.add("support-pop");
    pop.innerHTML =
      "<p class='support-title'>Yardım & Destek Talebi</p>" +
      "<div class='support-tabs'>" +
      "<button type='button' data-support-kind='bug' class='is-on'>Hata Bildir</button>" +
      "<button type='button' data-support-kind='idea'>Öneri Gönder</button>" +
      "<button type='button' data-support-kind='support'>Destek Talebi</button>" +
      "</div>" +
      "<form id='support-form' class='support-form'>" +
      "<input id='support-title' maxlength='120' placeholder='Başlık' required>" +
      "<textarea id='support-body' maxlength='4000' rows='4' placeholder='Ne oldu? Adımlar…' required></textarea>" +
      "<label class='support-shot'><input id='support-shot' type='file' accept='image/*'> Ekran görüntüsü ekle</label>" +
      "<button type='submit' class='support-submit'>Gönder</button>" +
      "</form>" +
      "<div class='support-list-wrap'><p>Açık taleplerin</p><ul id='support-list' class='support-list'></ul></div>";

    let kind = "bug";
    pop.querySelectorAll("[data-support-kind]").forEach((btn) => {
      btn.addEventListener("click", () => {
        kind = btn.getAttribute("data-support-kind");
        pop.querySelectorAll("[data-support-kind]").forEach((node) => node.classList.toggle("is-on", node === btn));
      });
    });

    async function refreshTickets() {
      const list = document.getElementById("support-list");
      if (!list) return;
      try {
        const body = await api("/api/support/tickets");
        const rows = body.tickets || [];
        list.replaceChildren();
        if (!rows.length) {
          list.appendChild(Object.assign(document.createElement("li"), { textContent: "Henüz talep yok." }));
          return;
        }
        rows.slice(0, 8).forEach((row) => {
          const li = document.createElement("li");
          li.innerHTML = "<strong></strong><span></span>";
          li.querySelector("strong").textContent = row.title;
          li.querySelector("span").textContent = (row.kind || "") + " · " + (row.status || "open");
          list.appendChild(li);
        });
      } catch (_) {
        list.replaceChildren(Object.assign(document.createElement("li"), { textContent: "Talepler yüklenemedi." }));
      }
    }

    const form = document.getElementById("support-form");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const title = document.getElementById("support-title").value.trim();
      const body = document.getElementById("support-body").value.trim();
      const file = document.getElementById("support-shot").files[0];
      let screenshot = "";
      if (file) {
        screenshot = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || "").slice(0, 480000));
          reader.onerror = () => resolve("");
          reader.readAsDataURL(file);
        });
      }
      try {
        await api("/api/support/tickets", { method: "POST", body: { kind, title, body, screenshot } });
        form.reset();
        toast("Talebin alındı. Teşekkürler!", "success");
        refreshTickets();
      } catch (error) {
        toast(error.message || "Gönderilemedi.", "error");
      }
    });

    const help = document.getElementById("rail-help");
    if (help) {
      help.title = "Yardım ve destek";
      help.setAttribute("aria-label", "Yardım ve destek");
      help.addEventListener("click", () => refreshTickets(), true);
    }
    window.bcdSupportRefresh = refreshTickets;
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", buildHelpPop);
  else buildHelpPop();
})();
