// Agentic OS service worker: shows the Coach's pushes and opens the right screen when one is tapped.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Agentic OS", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Agentic OS";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      tag: data.tag || undefined,
      renotify: !!data.tag,
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      data: { href: data.href || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const href = (event.notification.data && event.notification.data.href) || "/";
  const url = new URL(href, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (new URL(c.url).origin === self.location.origin && "focus" in c) {
          c.navigate(url).catch(() => {});
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});

// The push service can rotate this phone's subscription (browser update, expiry). Re-subscribe with the
// same key and tell the server, swapping out the old endpoint, so pushes don't silently stop.
self.addEventListener("pushsubscriptionchange", (event) => {
  const old = event.oldSubscription;
  const json = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body) });
  event.waitUntil(
    (async () => {
      let sub = event.newSubscription;
      if (!sub) {
        const key = old && old.options && old.options.applicationServerKey;
        const publicKey = key || (await fetch("/api/push", { credentials: "same-origin" }).then((r) => r.json()).then((b) => b.publicKey));
        sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: typeof publicKey === "string" ? b64(publicKey) : publicKey });
      }
      await fetch("/api/push", json({ subscription: sub.toJSON() }));
      if (old && old.endpoint && old.endpoint !== sub.endpoint)
        await fetch("/api/push", { ...json({ endpoint: old.endpoint }), method: "DELETE" });
    })().catch(() => {}),
  );
});

function b64(s) {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
