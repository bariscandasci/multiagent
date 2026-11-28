(function () {
  let deferredPrompt = null;

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
  });

  async function installPwa() {
    if (!deferredPrompt) return false;
    deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice.catch(() => null);
    deferredPrompt = null;
    return Boolean(choice && choice.outcome === "accepted");
  }

  function isIos() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }

  function show(id, on) {
    const node = document.getElementById(id);
    if (node) node.hidden = !on;
  }

  async function mobileInstallFlow() {
    if (isIos()) {
      show("ios-modal", true);
      return;
    }
    const installed = await installPwa();
    if (!installed) show("android-modal", true);
  }

  document.getElementById("hero-mobile-install")?.addEventListener("click", mobileInstallFlow);
  document.getElementById("cta-mobile-install")?.addEventListener("click", mobileInstallFlow);
  document.getElementById("dl-android")?.addEventListener("click", async () => {
    const installed = await installPwa();
    if (!installed) show("android-modal", true);
  });
  document.getElementById("dl-ios")?.addEventListener("click", () => show("ios-modal", true));
  document.getElementById("ios-close")?.addEventListener("click", () => show("ios-modal", false));
  document.getElementById("android-close")?.addEventListener("click", () => show("android-modal", false));
  document.getElementById("android-install-now")?.addEventListener("click", async () => {
    const ok = await installPwa();
    if (!ok) {
      if (window.bcdToast) {
        window.bcdToast({
          type: "info",
          message: "Tarayıcı menüsünden «Uygulamayı yükle» veya «Ana ekrana ekle» seçeneğini kullan.",
        });
      }
    }
    show("android-modal", false);
  });

  document.querySelectorAll(".modal-backdrop").forEach((node) => {
    node.addEventListener("click", (event) => {
      if (event.target === node) node.hidden = true;
    });
  });

  fetch("/api/download/info", { credentials: "same-origin" })
    .then((res) => (res.ok ? res.json() : null))
    .then((info) => {
      const meta = document.getElementById("dl-windows-meta");
      if (!meta || !info) return;
      const mb = info.bytes ? " · " + (info.bytes / (1024 * 1024)).toFixed(0) + " MB" : "";
      meta.textContent = info.available
        ? "v1.3.1 — Setup.exe" + mb
        : "Kurulum dosyası hazırlanıyor";
    })
    .catch(() => {});
})();
