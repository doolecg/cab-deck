/**
 * Registers the phone's service worker (sw.ts, served at `/sw.js`). Only where it can work and help: a secure origin
 * (https, or `localhost` on the PC itself; a phone on plain http has none, so nothing changes there), not in
 * development (Vite's own caching is enough, and a worker would pin the dev server's files), not in `?demo`.
 * `?nosw` is the way out if a worker ever pins something old: it unregisters every worker and deletes this app's caches.
 * Errors are swallowed: the page works without the worker.
 */
export async function registerServiceWorker(params: URLSearchParams): Promise<void> {
  if (import.meta.env.DEV || !window.isSecureContext || !('serviceWorker' in navigator) || params.has('demo')) return
  try {
    if (params.has('nosw')) {
      for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister()
      for (const name of await caches.keys()) if (name.startsWith('cabdeck-')) await caches.delete(name)
      return
    }
    await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  } catch {
    // No worker: the page loads from the network as it always did.
  }
}
