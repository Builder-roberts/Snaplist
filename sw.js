// Keeps the app opening offline. Network first (with a short timeout, so a weak signal
// never leaves the app hanging), then falls back to the saved copy.
var CACHE = "snaplist-v12";
var ASSETS = ["./", "./index.html", "./style.css?v=7", "./script.js?v=9", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"];

// A saved response that came through a redirect makes the browser refuse to open the page
// (it shows an error or nothing at all). Rebuild such responses as plain ones.
function clean(res) {
  if (!res.redirected) return Promise.resolve(res);
  return res.blob().then(function (b) { return new Response(b, { status: 200, statusText: "OK", headers: res.headers }); });
}
function store(req, res) {
  if (!res || !res.ok || res.type === "opaqueredirect") return Promise.resolve();
  return clean(res).then(function (r) { return caches.open(CACHE).then(function (c) { return c.put(req, r); }); }).catch(function () {});
}

self.addEventListener("install", function (e) {
  e.waitUntil(Promise.all(ASSETS.map(function (u) {
    return fetch(new Request(u, { cache: "reload" })).then(function (r) { return store(u, r); }).catch(function () {});
  })).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (cs) {
    return cs.length ? cs[0].focus() : self.clients.openWindow("./");
  }));
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  function fromCache() {
    return caches.match(req).then(function (m) {
      return m || (req.mode === "navigate" ? caches.match("./index.html") : undefined);
    }).then(function (m) { return m ? clean(m) : Response.error(); });
  }
  var net = fetch(req, { cache: "no-cache" }).then(function (res) { store(req, res.clone()); return res; });
  var timeout = new Promise(function (_, reject) { setTimeout(reject, req.mode === "navigate" ? 4000 : 6000); });
  e.respondWith(Promise.race([net, timeout]).catch(fromCache));
});
