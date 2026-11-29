const APP_BASE = self.location.pathname.replace(/\/sw\.js$/, "");
const ADMIN_URL = new URL(`${APP_BASE}/admin/`, self.location.origin);

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data?.json() ?? {}; } catch { payload = { body: event.data?.text() ?? "" }; }

  event.waitUntil(self.registration.showNotification(payload.title || "JE TIKI", {
    body: payload.body || "Новый заказ на сайте.",
    icon: `${APP_BASE}/icon-192.png`,
    badge: `${APP_BASE}/badge-96.png`,
    tag: payload.tag || "je-tiki-order",
    renotify: true,
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      const url = new URL(client.url);
      if (url.origin === ADMIN_URL.origin && url.pathname === ADMIN_URL.pathname) return client.focus();
    }
    return self.clients.openWindow(ADMIN_URL.href);
  })());
});
