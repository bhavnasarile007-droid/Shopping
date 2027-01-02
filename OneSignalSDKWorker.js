importScripts("https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js");

(() => {
  const offlineCache = "sternes-offline-v1";

  self.addEventListener("install", event => {
    event.waitUntil(
      caches.open(offlineCache).then(cache => cache.add("/offline.html"))
    );
  });

  self.addEventListener("fetch", event => {
    if (event.request.mode !== "navigate") return;
    event.respondWith(
      fetch(event.request).catch(() =>
        caches.match("/offline.html").then(response => response || Response.error())
      )
    );
  });
})();