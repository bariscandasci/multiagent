/* Çevrimdışı katman, bildirim/iğne menüleri, destek merkezi. */
(function () {
  const NOTIFY_MODES = [
    { id: "all", label: "Tüm mesajlar" },
    { id: "mentions", label: "Yalnızca bahsetmeler" },
    { id: "nothing", label: "Hiçbiri" },
    { id: "mute", label: "Kanalı sessize al" },
  ];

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

  // ---- 5. Bildirim + Sabitlenen mesajlar ----
  function closePops(except) {
    document.querySelectorAll(".stage-pop").forEach((node) => {
      if (except && node === except) return;
      node.hidden = true;
    });
  }

  function placePop(pop, anchor) {
    if (!pop || !anchor) return;
    const z = window.bcdUiZoom ? window.bcdUiZoom() : 1;
    const rect = anchor.getBoundingClientRect();
    pop.hidden = false;
    const width = pop.offsetWidth || 260;
    const left = Math.min(Math.max(8, rect.right / z - width), window.innerWidth / z - width - 8);
    pop.style.left = left + "px";
    pop.style.top = Math.min(rect.bottom / z + 8, window.innerHeight / z - 220) + "px";
  }

  function ensureNotifyPop() {
    let pop = document.getElementById("notify-pop");
    if (pop) return pop;
    pop = document.createElement("div");
    pop.id = "notify-pop";
    pop.className = "stage-pop float-pop";
    pop.hidden = true;
    pop.innerHTML = "<p>Bildirim ayarları</p><div class='stage-pop-list' id='notify-pop-list'></div>";
    document.body.appendChild(pop);
    return pop;
  }

  function ensurePinPop() {
    let pop = document.getElementById("pin-pop");
    if (pop) return pop;
    pop = document.createElement("div");
    pop.id = "pin-pop";
    pop.className = "stage-pop float-pop pin-pop";
    pop.hidden = true;
    pop.innerHTML = "<p>Sabitlenen mesajlar</p><div class='stage-pop-list' id='pin-pop-list'></div>";
    document.body.appendChild(pop);
    return pop;
  }

  async function openNotifyMenu(anchor) {
    const channel = currentChannel();
    const pop = ensureNotifyPop();
    const list = pop.querySelector("#notify-pop-list");
    let mode = "all";
    try {
      const body = await api("/api/channel-meta/" + encodeURIComponent(channel) + "/notify");
      mode = body.mode || "all";
    } catch (_) {
      try { mode = JSON.parse(localStorage.getItem("bcd-channel-notify") || "{}")[channel] || "all"; } catch (e) { mode = "all"; }
    }
    list.replaceChildren();
    NOTIFY_MODES.forEach((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = item.id === mode ? "is-on" : "";
      btn.textContent = (item.id === mode ? "✓ " : "") + item.label;
      btn.addEventListener("click", async () => {
        try {
          await api("/api/channel-meta/" + encodeURIComponent(channel) + "/notify", { method: "PUT", body: { mode: item.id } });
        } catch (_) {
          const map = JSON.parse(localStorage.getItem("bcd-channel-notify") || "{}");
          map[channel] = item.id;
          localStorage.setItem("bcd-channel-notify", JSON.stringify(map));
        }
        toast("Bildirim: " + item.label, "success");
        closePops();
      });
      list.appendChild(btn);
    });
    closePops(pop);
    placePop(pop, anchor);
  }

  async function openPinMenu(anchor) {
    const channel = currentChannel();
    const pop = ensurePinPop();
    const list = pop.querySelector("#pin-pop-list");
    list.innerHTML = "<p class='stage-pop-empty'>Yükleniyor…</p>";
    closePops(pop);
    placePop(pop, anchor);
    let pins = [];
    try {
      const body = await api("/api/channel-meta/" + encodeURIComponent(channel) + "/pins");
      pins = body.pins || [];
    } catch (_) {
      try { pins = (JSON.parse(localStorage.getItem("bcd-pins") || "{}")[channel]) || []; } catch (e) { pins = []; }
    }
    list.replaceChildren();
    if (!pins.length) {
      list.appendChild(Object.assign(document.createElement("p"), { className: "stage-pop-empty", textContent: "Bu kanalda sabitlenmiş mesaj yok." }));
      return;
    }
    pins.forEach((pin) => {
      const row = document.createElement("article");
      row.className = "pin-row";
      row.innerHTML = "<strong></strong><p></p><button type='button' data-unpin title='Sabitlemeyi kaldır'>×</button>";
      row.querySelector("strong").textContent = pin.name || "Mesaj";
      row.querySelector("p").textContent = pin.text || "";
      row.querySelector("[data-unpin]").addEventListener("click", async () => {
        try {
          await api("/api/channel-meta/" + encodeURIComponent(channel) + "/pins/" + encodeURIComponent(pin.mid), { method: "DELETE" });
        } catch (_) {
          const map = JSON.parse(localStorage.getItem("bcd-pins") || "{}");
          map[channel] = (map[channel] || []).filter((item) => item.mid !== pin.mid);
          localStorage.setItem("bcd-pins", JSON.stringify(map));
        }
        openPinMenu(anchor);
      });
      row.addEventListener("click", (event) => {
        if (event.target.closest("[data-unpin]")) return;
        const target = document.querySelector('#channel-log [data-mid="' + String(pin.mid).replace(/"/g, "") + '"]');
        if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
        closePops();
      });
      list.appendChild(row);
    });
  }

  async function togglePinMessage(msg) {
    if (!msg || !msg.mid) return;
    const channel = msg.channel || currentChannel();
    try {
      const body = await api("/api/channel-meta/" + encodeURIComponent(channel) + "/pins");
      const pinned = (body.pins || []).some((row) => row.mid === msg.mid);
      if (pinned) {
        await api("/api/channel-meta/" + encodeURIComponent(channel) + "/pins/" + encodeURIComponent(msg.mid), { method: "DELETE" });
        toast("Sabitleme kaldırıldı.");
      } else {
        await api("/api/channel-meta/" + encodeURIComponent(channel) + "/pins", {
          method: "POST",
          body: { mid: msg.mid, text: msg.text || "", name: msg.name || "", at: msg.at || "" },
        });
        toast("Mesaj sabitlendi.", "success");
      }
    } catch (_) {
      const map = JSON.parse(localStorage.getItem("bcd-pins") || "{}");
      const rows = map[channel] || [];
      const exists = rows.some((row) => row.mid === msg.mid);
      map[channel] = exists ? rows.filter((row) => row.mid !== msg.mid) : [{ mid: msg.mid, text: msg.text || "", name: msg.name || "", at: msg.at || "" }, ...rows];
      localStorage.setItem("bcd-pins", JSON.stringify(map));
      toast(exists ? "Sabitleme kaldırıldı." : "Mesaj sabitlendi.", exists ? "info" : "success");
    }
  }

  document.addEventListener("click", (event) => {
    const bell = event.target.closest && event.target.closest(".tool-bell");
    const pin = event.target.closest && event.target.closest(".tool-pin");
    if (bell) {
      event.preventDefault();
      openNotifyMenu(bell);
      return;
    }
    if (pin) {
      event.preventDefault();
      openPinMenu(pin);
      return;
    }
    if (!event.target.closest(".stage-pop")) closePops();
  });

  window.bcdPinMessage = togglePinMessage;

  // Mesaj sağ tık / menü: Sabitle
  document.addEventListener("bcd:message-menu", (event) => {
    const detail = event.detail || {};
    if (!detail.menu || !detail.msg) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "Mesajı Sabitle / Kaldır";
    btn.addEventListener("click", () => {
      togglePinMessage(detail.msg);
      if (detail.close) detail.close();
    });
    detail.menu.appendChild(btn);
  });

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
