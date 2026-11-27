export async function initializeOfflineApp() {
  if (!("serviceWorker" in navigator)) return;
  const host = location.hostname;
  const denied =
    !import.meta.env.PROD ||
    window.self !== window.top ||
    new URLSearchParams(location.search).get("sw") === "off";
  if (denied) {
    for (const r of await navigator.serviceWorker.getRegistrations()) {
      const worker = r.active ?? r.waiting ?? r.installing;
      if (worker && new URL(worker.scriptURL).pathname === "/sw.js") await r.unregister();
    }
    return;
  }
  const { registerSW } = await import("virtual:pwa-register");
  registerSW({ immediate: true });
}
