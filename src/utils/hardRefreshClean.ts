/** Reset only cached application code. Never delete learning records, settings,
 * downloaded audio, IndexedDB, localStorage or sessionStorage. */
export async function hardRefreshClean(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(reg => reg.unregister()));
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.filter(key => key.startsWith('workbox-precache')).map(key => caches.delete(key)));
    }
  } catch (error) { console.warn('[refresh] Could not clear all app-shell caches', error); }
  finally {
    const url = new URL(window.location.href);
    url.searchParams.set('_nocache', Date.now().toString());
    window.location.replace(url.toString());
  }
}
