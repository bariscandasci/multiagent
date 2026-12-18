(function () {
  const MQ = window.matchMedia("(max-width: 768px), (max-device-width: 600px)");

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

  const VIEW_TITLES = {
    dm: "Mesajlar", feed: "Akış", universities: "Üniversiteler", discover: "Keşfet", bots: "Bot Sistemi",
    command: "Komuta Merkezi", studio: "Ajan Stüdyosu", crm: "Satış & CRM", repos: "Depolar", finance: "Finans", office: "3D Ofis",
  };
  function syncTitle() {
    const title = $("mobile-channel-title");
    if (!title) return;
    const viewTitle = VIEW_TITLES[document.body.dataset.view || ""];
    if (viewTitle) { title.textContent = viewTitle; return; }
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

  // iOS (özellikle Ana Ekran uygulaması) bazen ~980px'lik masaüstü yerleşimine düşer: ekran dar, innerWidth geniş.
  // Viewport'u ekran genişliğine sabitleyip yeniden dener; olmazsa tanı panelini kendiliğinden gösterir.
  const deviceW = () => Math.min(screen.width || 0, screen.height || 0);
  const mismatch = () => deviceW() > 0 && deviceW() <= 600 && window.innerWidth > deviceW() + 40;
  function forceViewport() {
    const meta = document.querySelector('meta[name="viewport"]');
    if (!meta || !mismatch()) return false;
    meta.setAttribute("content", "width=" + deviceW() + ", initial-scale=1, minimum-scale=1, viewport-fit=cover");
    return true;
  }
  let forced = forceViewport();
  ["load", "pageshow", "orientationchange"].forEach((name) => window.addEventListener(name, () => { forced = forceViewport() || forced; }));
  window.addEventListener("resize", () => { if (mismatch()) forced = forceViewport() || forced; });

  // Tanı: /app?debug=width ya da düzeltme sonrası da uyumsuzluk sürerse yatay taşan öğeleri listeler.
  function showWidthDebug() {
    if (document.getElementById("bcd-width-debug")) return;
    const box = document.createElement("pre");
    box.id = "bcd-width-debug";
    box.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:99999;margin:0;padding:8px;max-height:45vh;overflow:auto;background:#000d;color:#7f7;font:11px/1.3 monospace;white-space:pre-wrap";
    const run = () => {
      const w = window.innerWidth;
      const rows = [];
      document.querySelectorAll("body *").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > w + 2) rows.push(Math.round(r.right) + " " + (el.id ? "#" + el.id : el.tagName.toLowerCase() + "." + String(el.className).split(" ")[0]));
      });
      rows.sort((a, b) => parseInt(b) - parseInt(a));
      box.textContent = "inner=" + w + " vv=" + (window.visualViewport ? Math.round(window.visualViewport.width) : "-") + " screen=" + screen.width + "x" + screen.height +
        " scrollW=" + document.documentElement.scrollWidth + " mobile=" + document.body.classList.contains("is-mobile") + " forced=" + forced +
        " standalone=" + Boolean(navigator.standalone) + " zoom=" + (document.documentElement.style.zoom || "-") +
        " meta=" + (document.querySelector('meta[name="viewport"]') || {}).content + "\n" + rows.slice(0, 12).join("\n");
    };
    document.body.appendChild(box);
    run();
    box.addEventListener("click", run);
  }
  window.setTimeout(() => { if (/[?&]debug=width\b/.test(location.search) || mismatch()) showWidthDebug(); }, 2500);

  MQ.addEventListener("change", syncChrome);
  syncChrome();
  syncTitle();
  window.addEventListener("bcd:presence", syncTitle);
  new MutationObserver(syncTitle).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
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
