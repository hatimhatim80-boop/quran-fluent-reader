import { createRoot } from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import "@fontsource/amiri-quran/400.css";
import "./index.css";

async function removeNativeServiceWorkers() {
  if (!Capacitor.isNativePlatform() || !("serviceWorker" in navigator)) return false;
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    if (!regs.length && !navigator.serviceWorker.controller) return false;
    await Promise.all(regs.map(reg => reg.unregister()));
    if ("caches" in window) {
      // Remove cached app-shell assets only. Quran data and user storage are untouched.
      for (const key of await caches.keys()) if (key.startsWith("workbox-precache")) await caches.delete(key);
    }
    // A worker can still control this document after unregister(). Reload only
    // once so the next navigation uses the actual Capacitor bundle.
    if (navigator.serviceWorker.controller && !sessionStorage.getItem("native-sw-detached.v2")) {
      sessionStorage.setItem("native-sw-detached.v2", "1");
      window.location.reload();
      return true;
    }
  } catch (error) { console.warn("[startup] Could not detach old service worker", error); }
  return false;
}

async function start() {
  if (await removeNativeServiceWorkers()) return;
  const { default: App } = await import("./App.tsx");
  const { AppErrorBoundary } = await import("./components/AppErrorBoundary");
  const rootElement = document.getElementById("root");
  if (!rootElement) throw new Error("App root not found");
  createRoot(rootElement).render(<AppErrorBoundary><App /></AppErrorBoundary>);
  // Native Capacitor bundles already provide all local resources; a second
  // service-worker cache may keep an incompatible set of JS chunks after OTA.
  if (import.meta.env.PROD && !Capacitor.isNativePlatform() && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(error => console.warn("[startup] SW unavailable", error));
  }
}
void start().catch(error => {
  console.error("[startup] Failed to open app", error);
  window.dispatchEvent(new CustomEvent("qfr-startup-error", { detail: String(error?.message ?? error) }));
});
