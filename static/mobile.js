(function () {
  const MQ = window.matchMedia("(max-width: 768px)");

  function $(id) {
    return document.getElementById(id);
  }

  function isMobile() {
    return MQ.matches;
  }

  function setDrawer(side, open) {
    document.body.classList.toggle(side === "left" ? "drawer-left-open" : "drawer-right-open", open);
    const scrim = $("mobile-drawer-scrim");
    if (scrim) scrim.hidden = !(document.body.classList.contains("drawer-left-open") || document.body.classList.contains("drawer-right-open"));
    if (open && side === "right") document.body.classList.remove("members-off");
  }

  function closeDrawers() {
    document.body.classList.remove("drawer-left-open", "drawer-right-open");
    const scrim = $("mobile-drawer-scrim");
    if (scrim) scrim.hidden = true;
  }

  function syncChrome() {
    const top = $("mobile-topbar");
    const bottom = $("mobile-bottom-nav");
    const on = isMobile();
    document.body.classList.toggle("is-mobile", on);
    if (top) top.hidden = !on;
    if (bottom) bottom.hidden = !on;
    if (!on) closeDrawers();
  }

  function syncTitle() {
    const title = $("mobile-channel-title");
    if (!title) return;
    const active = document.querySelector(".nav-btn.is-on, [data-channel-nav].is-on");
    const text = (active && (active.textContent || "").replace(/\s+/g, " ").trim()) || "ComWit";
    title.textContent = text.slice(0, 28);
  }

  $("mobile-drawer-left")?.addEventListener("click", () => {
    const open = !document.body.classList.contains("drawer-left-open");
    setDrawer("right", false);
    setDrawer("left", open);
  });
  $("mobile-drawer-right")?.addEventListener("click", () => {
    const open = !document.body.classList.contains("drawer-right-open");
    setDrawer("left", false);
    setDrawer("right", open);
  });
  $("mobile-drawer-scrim")?.addEventListener("click", closeDrawers);
  $("mobile-office-toggle")?.addEventListener("click", () => {
    closeDrawers();
    if (window.showView) window.showView("office");
  });

  document.querySelectorAll("[data-mobile-nav]").forEach((button) => {
    button.addEventListener("click", () => {
      const action = button.dataset.mobileNav;
      if (action === "channels") {
        setDrawer("right", false);
        setDrawer("left", true);
        if (window.showView) window.showView("channels");
        return;
      }
      if (action === "voice") {
        closeDrawers();
        const office = $("nav-office");
        if (office) office.click();
        else if (window.showView) window.showView("voice");
        return;
      }
      if (action === "mic") {
        const mic = $("room-mic");
        if (mic) mic.click();
        return;
      }
      if (action === "notify") {
        closeDrawers();
        const open = $("profile-open");
        if (open) open.click();
        const tab = document.querySelector('[data-settings-tab="notifications"]');
        if (tab) tab.click();
        return;
      }
      if (action === "profile") {
        closeDrawers();
        const open = $("profile-open");
        if (open) open.click();
      }
    });
  });

  document.querySelector(".channels")?.addEventListener("click", (event) => {
    if (!isMobile()) return;
    if (event.target.closest("button.nav-btn, [data-channel-nav], #nav-office")) {
      window.setTimeout(closeDrawers, 80);
      syncTitle();
    }
  });

  // Tanı: /app?debug=width — yatay taşan öğeleri ve görünüm genişliklerini ekranda listeler.
  if (/[?&]debug=width\b/.test(location.search)) {
    const box = document.createElement("pre");
    box.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:99999;margin:0;padding:8px;max-height:45vh;overflow:auto;background:#000d;color:#7f7;font:11px/1.3 monospace;white-space:pre-wrap";
    const run = () => {
      const w = window.innerWidth;
      const rows = [];
      document.querySelectorAll("body *").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > w + 2) rows.push(Math.round(r.right) + " " + (el.id ? "#" + el.id : el.tagName.toLowerCase() + "." + String(el.className).split(" ")[0]));
      });
      rows.sort((a, b) => parseInt(b) - parseInt(a));
      box.textContent = "inner=" + w + " vv=" + (window.visualViewport ? Math.round(window.visualViewport.width) : "-") + " screen=" + screen.width +
        " scrollW=" + document.documentElement.scrollWidth + " mobile=" + document.body.classList.contains("is-mobile") +
        " zoom=" + (document.documentElement.style.zoom || "-") + "\n" + rows.slice(0, 12).join("\n");
    };
    document.body.appendChild(box);
    window.setTimeout(run, 2500);
    box.addEventListener("click", run);
  }

  MQ.addEventListener("change", syncChrome);
  syncChrome();
  syncTitle();
  window.addEventListener("bcd:presence", syncTitle);
  document.addEventListener("click", () => window.setTimeout(syncTitle, 50));

  // Ana Ekrana Ekle istemini yakala (uygulama içi).
  let deferred = null;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event;
    window.bcdInstallPrompt = () => {
      if (!deferred) return Promise.resolve(false);
      deferred.prompt();
      return deferred.userChoice.finally(() => { deferred = null; });
    };
  });
})();
