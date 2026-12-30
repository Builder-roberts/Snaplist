// Opens instantly from the saved copy (even offline or with the phone in power-saving mode),
// refreshes that copy in the background, and never leaves the app stuck on a blank screen.
var CACHE = "snaplist-v13";
var ASSETS = ["./", "./index.html", "./style.css?v=7", "./script.js?v=10", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"];
var OFFLINE = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Snap List</title>' +
  '<body style="font:16px system-ui,sans-serif;padding:32px;text-align:center"><h2>Snap List can\u2019t load yet</h2>' +
  '<p>Connect to the internet once and try again. Your tasks are safe on this device.</p>' +
  '<button onclick="location.reload()" style="font:inherit;padding:10px 18px">Try again</button></body>';

// A saved response that came through a redirect makes the browser refuse to open the page.
function clean(res) {
  if (!res.redirected) return Promise.resolve(res);
  return res.blob().then(function (b) { return new Response(b, { status: 200, statusText: "OK", headers: res.headers }); });
}
function store(req, res) {
  if (!res || !res.ok || res.type === "opaqueredirect") return Promise.resolve();
  return clean(res).then(function (r) { return caches.open(CACHE).then(function (c) { return c.put(req, r); }); }).catch(function () {});
}
// Open the site with ?repair added to its address to wipe the saved app files and start clean.
// Tasks and photos are not touched.
function repairNow(url) {
  return caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); })
    .then(function () { return self.registration.unregister(); })
    .then(function () { return Response.redirect(new URL("./", url).href, 302); });
}

// All-or-nothing install: if any file fails to download, this version is not installed
// and the previous working one keeps running.
self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(ASSETS.map(function (u) {
      return fetch(new Request(u, { cache: "reload" })).then(function (r) {
        if (!r.ok) throw new Error("Could not save " + u);
        return clean(r);
      }).then(function (r) { return c.put(u, r); });
    }));
  }).then(function () { return self.skipWaiting(); }));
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

function offlineFor(req) {
  if (req.mode !== "navigate") return Response.error();
  return caches.match("./index.html").then(function (m) {
    return m ? clean(m) : new Response(OFFLINE, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  });
}

self.addEventListener("fetch", function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (req.mode === "navigate" && url.searchParams.has("repair")) { e.respondWith(repairNow(url)); return; }
  e.respondWith(
    caches.match(req, { ignoreSearch: req.mode === "navigate" }).then(function (hit) {
      var refresh = fetch(req, { cache: "no-cache" }).then(function (res) { store(req, res.clone()); return res; });
      if (hit) { e.waitUntil(refresh.catch(function () {})); return clean(hit); }
      return refresh.catch(function () { return offlineFor(req); });
    }).catch(function () { return offlineFor(req); })
  );
});
