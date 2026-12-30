(function () {
  "use strict";

  // ---------- Constants ----------
  var STORE_KEY = "snaplist.v1";
  var SETTINGS_KEY = "snaplist.settings.v1";
  var IMG_MAX_PX = 1600;
  var IMG_QUALITY = 0.8;
  var UNDO_KEEP_MS = 15 * 60 * 1000;
  var PRIORITY = ["None", "Low", "Medium", "High"];
  var WEIGHT = ["Not set", "Easy", "Light", "Medium", "Hard", "Dreading it"];
  var DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var SORTS = [["recent", "Recent"], ["priority", "Priority"], ["weight", "Weight"], ["due", "Do-by"], ["manual", "Manual"]];
  var DIR_LABEL = {
    priority: ["High first", "Low first"],
    weight: ["Easy first", "Hard first"],
    due: ["Soonest first", "Latest first"]
  };
  var VIEWS = ["large", "small", "minimal"];
  var LATE_CHOICES = [[0, "Never"], [1, "1 hour"], [2, "2 hours"], [4, "4 hours"], [8, "8 hours"], [12, "12 hours"], [24, "24 hours"]];

  // ---------- Icons ----------
  function svg(inner, size) {
    size = size || 20;
    return '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" fill="currentColor" aria-hidden="true">' + inner + '</svg>';
  }
  var ICON = {
    trash: svg('<path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>'),
    pencil: svg('<path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/>'),
    grip: svg('<circle cx="9" cy="6" r="1.8"/><circle cx="15" cy="6" r="1.8"/><circle cx="9" cy="12" r="1.8"/><circle cx="15" cy="12" r="1.8"/><circle cx="9" cy="18" r="1.8"/><circle cx="15" cy="18" r="1.8"/>', 22),
    play: svg('<path d="M8 5v14l11-7z"/>', 18),
    check: svg('<path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>', 24),
    camera: svg('<path d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM9 2 7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5z"/>', 22),
    large: svg('<rect x="4" y="4" width="16" height="16" rx="2"/>'),
    small: svg('<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>'),
    minimal: svg('<rect x="3" y="4" width="5" height="5" rx="1"/><rect x="10" y="5.5" width="11" height="2" rx="1"/><rect x="3" y="10" width="5" height="5" rx="1"/><rect x="10" y="11.5" width="11" height="2" rx="1"/><rect x="3" y="16" width="5" height="5" rx="1"/><rect x="10" y="17.5" width="11" height="2" rx="1"/>')
  };

  // ---------- State ----------
  // task = { id, parent (id|null), created, before:{id,kind}, after:{id,kind}|null, done (ts|null),
  //          current (picture shown after a step), step (true for step records),
  //          title, priority 0-3, weight 0-5, tags [tagId], due (ts|null), order (top level only),
  //          sched (schedule id, repeating tasks only) }
  // tag = { id, name }
  // schedule = { id, rule:{type:"days"|"weekly"|"monthly", every|days|dom}, time:"HH:MM", anchor, nextAt,
  //              overdueAfter (hours, 0 = never), tpl:{before,title,priority,weight,tags} }
  var undoStack = [];
  var state = load();
  var settings = loadSettings();
  var mediaMap = {};     // media id -> { blob, kind }
  var urlMap = {};       // media id -> object URL
  var db = null;
  var warnedNoDb = false;
  var pending = null;    // { kind: "new" | "sub" | "step" | "done", id }
  var tab = "todo";
  var ovl = null;        // which overlay is open: "viewer" | "sheet" | null
  var expanded = {};     // task ids opened to full size while the list is Small or Minimal
  var ACT = {};          // task id -> latest activity time (own, or anything beneath it)
  var lastSig = "";
  var drag = null;
  var query = "";        // search text (not saved)
  var focus = null;      // { id, start } for the focus timer; start is 0 until Start is pressed
  var focusTimer = null;
  var selecting = false, picked = {};   // History multi-select for export

  function fresh() { return { tasks: [], tags: [], schedules: [] }; }
  function load() {
    var raw = null, s = null;
    try { raw = localStorage.getItem(STORE_KEY); s = JSON.parse(raw); } catch (e) {
      // An unreadable save is kept aside before starting fresh, so nothing is ever silently lost.
      try { if (raw && !localStorage.getItem(STORE_KEY + ".damaged")) localStorage.setItem(STORE_KEY + ".damaged", raw); } catch (e2) {}
    }
    if (!s || !Array.isArray(s.tasks)) s = fresh();
    s.tasks = s.tasks.filter(function (t) { return t && typeof t === "object" && t.id; });
    try { return migrate(s); } catch (e) { return s; }
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  // Older saves have no fields, tags or order. Fill the gaps without losing anything.
  function migrate(s) {
    s.tags = Array.isArray(s.tags) ? s.tags.filter(function (g) { return g && g.id && typeof g.name === "string"; }) : [];
    s.schedules = Array.isArray(s.schedules) ? s.schedules : [];
    var ordered = s.tasks.filter(function (t) { return !t.parent && typeof t.order === "number"; });
    var next = ordered.length ? Math.max.apply(null, ordered.map(function (t) { return t.order; })) + 1 : 0;
    s.tasks.filter(function (t) { return !t.parent && typeof t.order !== "number"; })
      .sort(function (a, b) { return b.created - a.created; })
      .forEach(function (t) { t.order = next++; });
    s.tasks.forEach(function (t) {
      if (typeof t.title !== "string") t.title = "";
      if (typeof t.priority !== "number") t.priority = 0;
      if (typeof t.weight !== "number") t.weight = 0;
      if (!Array.isArray(t.tags)) t.tags = [];
      if (typeof t.due !== "number") t.due = null;
    });
    return s;
  }

  function loadSettings() {
    var d = { view: "large", sort: "recent", rev: { priority: false, weight: false, due: false }, tag: null, manualInit: false };
    try {
      var s = JSON.parse(localStorage.getItem(SETTINGS_KEY));
      if (s && typeof s === "object") {
        if (VIEWS.indexOf(s.view) >= 0) d.view = s.view;
        if (SORTS.some(function (x) { return x[0] === s.sort; })) d.sort = s.sort;
        if (s.rev && typeof s.rev === "object") {
          d.rev.priority = !!s.rev.priority; d.rev.weight = !!s.rev.weight; d.rev.due = !!s.rev.due;
        }
        if (typeof s.tag === "string") d.tag = s.tag;
        d.manualInit = !!s.manualInit;
      }
    } catch (e) {}
    return d;
  }
  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
  }

  // ---------- Media storage (IndexedDB holds the actual photos) ----------
  function openDB() {
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.open("snaplist-media", 1);
        req.onupgradeneeded = function () { req.result.createObjectStore("media"); };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
        req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }
  // If the phone froze or closed the database while the app was in the background, reopen it and retry.
  function idbPut(id, rec) {
    function go(d) { try { d.transaction("media", "readwrite").objectStore("media").put(rec, id); return true; } catch (e) { return false; } }
    if (db && go(db)) return;
    openDB().then(function (d) { if (d) { db = d; go(d); } });
  }
  function idbDelete(id) {
    if (!db) return;
    try { db.transaction("media", "readwrite").objectStore("media").delete(id); } catch (e) {}
  }
  function idbClear() {
    if (!db) return;
    try { db.transaction("media", "readwrite").objectStore("media").clear(); } catch (e) {}
  }
  function idbLoadAll() {
    return new Promise(function (resolve) {
      var out = {};
      if (!db) return resolve(out);
      try {
        var req = db.transaction("media", "readonly").objectStore("media").openCursor();
        req.onsuccess = function () {
          var c = req.result;
          if (c) { out[c.key] = c.value; c.continue(); } else resolve(out);
        };
        req.onerror = function () { resolve(out); };
      } catch (e) { resolve(out); }
    });
  }
  function urlFor(id) {
    var rec = mediaMap[id];
    if (!rec) return null;
    if (!urlMap[id]) urlMap[id] = URL.createObjectURL(rec.blob);
    return urlMap[id];
  }
  function usedMedia() {
    var used = {};
    state.tasks.forEach(function (t) {
      [t.before, t.after, t.current].forEach(function (m) { if (m) used[m.id] = true; });
    });
    state.schedules.forEach(function (s) { if (s.tpl && s.tpl.before) used[s.tpl.before.id] = true; });
    return used;
  }
  // Drop stored photos nothing points to any more. Held back while Undo could still need them.
  function gcMedia() {
    if (undoStack.length) return;
    if (!state.tasks.length && !state.schedules.length) return;   // never wipe photos from an empty-looking state
    var used = usedMedia();
    Object.keys(mediaMap).forEach(function (k) {
      if (used[k]) return;
      if (urlMap[k]) { try { URL.revokeObjectURL(urlMap[k]); } catch (e) {} delete urlMap[k]; }
      delete mediaMap[k];
      idbDelete(k);
    });
  }

  // Shrink photos so storage stays small. Videos (from older versions) are kept as recorded.
  function shrinkImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight;
        var r = Math.min(1, IMG_MAX_PX / Math.max(w, h));
        var c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(w * r));
        c.height = Math.max(1, Math.round(h * r));
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? resolve(b) : reject(new Error("blob")); }, "image/jpeg", IMG_QUALITY);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("img")); };
      img.src = url;
    });
  }

  // ---------- Helpers ----------
  function $(id) { return document.getElementById(id); }
  function uid() { return Math.random().toString(36).slice(2, 9); }
  function find(id) {
    for (var i = 0; i < state.tasks.length; i++) if (state.tasks[i].id === id) return state.tasks[i];
    return null;
  }
  function findSched(id) {
    for (var i = 0; i < state.schedules.length; i++) if (state.schedules[i].id === id) return state.schedules[i];
    return null;
  }
  function tagById(id) {
    for (var i = 0; i < state.tags.length; i++) if (state.tags[i].id === id) return state.tags[i];
    return null;
  }
  function kids(id) {
    return state.tasks.filter(function (x) { return x.parent === id; })
      .sort(function (a, b) { return a.created - b.created; });
  }
  function openKids(id) {
    return kids(id).filter(function (k) { return !k.done; }).length;
  }
  // Everything underneath a task: subtasks, steps, and the steps taken on its subtasks.
  function descendants(id) {
    var out = [];
    kids(id).forEach(function (k) { out.push(k); out = out.concat(descendants(k.id)); });
    return out;
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function pad2(n) { return n < 10 ? "0" + n : "" + n; }
  function toLocalInput(ts) {
    var d = new Date(ts);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + "T" + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
  function hueOf(str) {
    var h = 0;
    for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
    return h;
  }
  function ago(ts) {
    var s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return "just now";
    var m = Math.floor(s / 60);
    if (m < 60) return m + " min ago";
    var h = Math.floor(m / 60);
    if (h < 24) return h + " h ago";
    var d = Math.floor(h / 24);
    return d === 1 ? "yesterday" : d + " days ago";
  }
  function stamp(ts) {
    return new Date(ts).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }
  function workedOf(t) { var n = t.focus || 0; descendants(t.id).forEach(function (k) { n += k.focus || 0; }); return n; }
  function tookText(t) { var w = workedOf(t); return w ? "worked " + dur(w) : "took " + dur(t.done - t.created); }
  function dur(ms) {
    var m = Math.round(ms / 60000);
    if (m < 1) return "under a minute";
    if (m < 60) return m + " min";
    var h = Math.floor(m / 60);
    if (h < 24) return h + " h" + (m % 60 ? " " + (m % 60) + " min" : "");
    var d = Math.floor(h / 24);
    return d + " day" + (d > 1 ? "s" : "") + (h % 24 ? " " + (h % 24) + " h" : "");
  }
  function overdueMs(t) {
    return (t.due && !t.done && Date.now() > t.due) ? Date.now() - t.due : 0;
  }
  function overdueSig() {
    return state.tasks.filter(function (t) { return overdueMs(t) > 0; }).map(function (t) { return t.id; }).join(",");
  }
  function minOrder() {
    var m = null;
    state.tasks.forEach(function (t) {
      if (!t.parent && typeof t.order === "number" && (m === null || t.order < m)) m = t.order;
    });
    return m === null ? 0 : m;
  }
  function newTask(parent, before) {
    var t = {
      id: uid(), parent: parent, created: Date.now(), before: before, after: null, done: null,
      title: "", priority: 0, weight: 0, tags: [], due: null
    };
    if (!parent) t.order = minOrder() - 1;      // new tasks start at the top of a manual order
    return t;
  }
  function addTag(name) {
    name = String(name || "").trim().slice(0, 24);
    if (!name) return null;
    for (var i = 0; i < state.tags.length; i++) {
      if (state.tags[i].name.toLowerCase() === name.toLowerCase()) return state.tags[i].id;
    }
    var g = { id: uid(), name: name };
    state.tags.push(g);
    save();
    return g.id;
  }

  // ---------- Toast, undo ----------
  function toast(msg, canUndo) {
    var el = $("toast");
    $("toastMsg").textContent = msg;
    $("toastUndo").hidden = !canUndo;
    el.classList.toggle("act", !!canUndo);
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("show"); }, canUndo ? 6000 : 2600);
  }
  function snapshot() {
    return JSON.stringify({ tasks: state.tasks, tags: state.tags, schedules: state.schedules });
  }
  // Every change you can undo goes through here: remember how things were, change them, save, redraw.
  // fn returns a message to show, or false to cancel the change.
  function mutate(label, fn) {
    var snap = snapshot();
    var res = fn();
    if (res === false) return false;
    undoStack.push({ label: label, snap: snap, t: Date.now() });
    if (undoStack.length > 40) undoStack.shift();
    save();
    render();
    toast(typeof res === "string" ? res : label, true);
    return true;
  }
  function undo() {
    var e = undoStack.pop();
    if (!e) { toast("Nothing to undo."); updateUndoBtn(); return; }
    var s = JSON.parse(e.snap);
    state.tasks = s.tasks; state.tags = s.tags; state.schedules = s.schedules;
    save();
    render();
    toast("Undone: " + e.label);
  }
  function updateUndoBtn() {
    var b = $("undoBtn");
    if (b) b.disabled = !undoStack.length;
  }

  // ---------- Overlays (the Android back button closes whichever is open) ----------
  function pushOverlay(kind) {
    ovl = kind;
    try { history.pushState({ ov: 1 }, ""); } catch (e) {}
  }
  var closing = false, closeTimer = 0;
  function hideOverlay() {
    clearTimeout(closeTimer);
    closing = false;
    var was = ovl;
    ovl = null;
    if (was === "viewer") {
      $("viewer").hidden = true;
      $("vBody").innerHTML = "";          // also stops any playing video
    } else if (was === "sheet") {
      $("sheet").hidden = true;
      $("panel").innerHTML = "";
      render();
    }
  }
  function closeOverlay() {
    if (!ovl || closing) return;          // already on its way out: a second tap must not go "back" twice
    closing = true;
    var was = ovl;
    try { history.back(); } catch (e) {}
    closeTimer = setTimeout(function () { if (ovl === was) hideOverlay(); }, 300);
  }
  window.addEventListener("popstate", function () { if (ovl) hideOverlay(); });

  // ---------- Repeat scheduler ----------
  // A schedule makes a fresh copy of a task each time its next slot arrives, but only when the
  // previous copy is finished or gone. Missed slots are never queued up.
  function startOfDay(ts) { var d = new Date(ts); d.setHours(0, 0, 0, 0); return d; }
  function daysBetween(a, b) {
    var A = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
    var B = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
    return Math.round((B - A) / 86400000);
  }
  function matchesDay(rule, anchor, d) {
    if (rule.type === "days") {
      var n = daysBetween(anchor, d);
      return n >= 0 && n % Math.max(1, rule.every || 1) === 0;
    }
    if (rule.type === "weekly") return (rule.days || []).indexOf(d.getDay()) >= 0;
    if (rule.type === "monthly") {
      var last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      return d.getDate() === Math.min(rule.dom || 1, last);
    }
    return false;
  }
  function nextOccurrence(sch, from) {
    var hm = String(sch.time || "06:00").split(":");
    var hh = +hm[0] || 0, mm = +hm[1] || 0;
    var anchor = new Date(sch.anchor);
    for (var i = 0; i < 800; i++) {
      var d = new Date(from);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() + i);
      if (!matchesDay(sch.rule, anchor, d)) continue;
      d.setHours(hh, mm, 0, 0);
      if (d.getTime() > from) return d.getTime();
    }
    return null;
  }
  function hasOpenInstance(schedId) {
    return state.tasks.some(function (t) { return t.sched === schedId && !t.done && !t.parent; });
  }
  function spawnInstance(s, now) {
    var t = newTask(null, s.tpl.before);
    t.created = now;
    t.title = s.tpl.title || "";
    t.priority = s.tpl.priority || 0;
    t.weight = s.tpl.weight || 0;
    t.tags = (s.tpl.tags || []).filter(tagById);
    t.sched = s.id;
    if (s.overdueAfter > 0) t.due = now + s.overdueAfter * 3600000;
    state.tasks.push(t);
  }
  // Returns true if anything changed. At most one new task per schedule, however long the app was closed.
  function runSchedules() {
    var now = Date.now(), changed = false;
    state.schedules.forEach(function (s) {
      if (!s.nextAt || s.nextAt > now) return;
      var guard = 0;
      while (s.nextAt && s.nextAt <= now && guard++ < 2000) s.nextAt = nextOccurrence(s, s.nextAt);
      changed = true;
      if (!hasOpenInstance(s.id)) spawnInstance(s, now);
    });
    return changed;
  }
  // cfg = null turns repeating off. Otherwise { type, every|days|dom, time, late }.
  function applyRepeat(t, cfg) {
    var s = t.sched ? findSched(t.sched) : null;
    if (!cfg) {
      if (s) {
        state.schedules = state.schedules.filter(function (x) { return x.id !== s.id; });
        state.tasks.forEach(function (x) { if (x.sched === s.id) delete x.sched; });
      }
      return;
    }
    var rule = { type: cfg.type };
    if (cfg.type === "days") rule.every = cfg.every;
    if (cfg.type === "weekly") rule.days = cfg.days.slice().sort();
    if (cfg.type === "monthly") rule.dom = cfg.dom;
    if (!s) {
      s = { id: uid(), anchor: startOfDay(Date.now()).getTime(), tpl: { before: t.before } };
      state.schedules.push(s);
      t.sched = s.id;
    } else if (JSON.stringify(s.rule) !== JSON.stringify(rule)) {
      s.anchor = startOfDay(Date.now()).getTime();
    }
    s.rule = rule;
    s.time = cfg.time;
    s.overdueAfter = cfg.late;
    s.tpl.title = t.title; s.tpl.priority = t.priority; s.tpl.weight = t.weight; s.tpl.tags = t.tags.slice();
    s.nextAt = nextOccurrence(s, Date.now());
  }

  // ---------- Sorting and filtering ----------
  function computeActivity() {
    ACT = {};
    state.tasks.forEach(function (t) { ACT[t.id] = Math.max(t.created, t.done || 0); });
    for (var pass = 0; pass < 3; pass++) {
      state.tasks.forEach(function (t) {
        if (t.parent && ACT[t.parent] !== undefined && ACT[t.id] > ACT[t.parent]) ACT[t.parent] = ACT[t.id];
      });
    }
  }
  function lastActivity(t) { return ACT[t.id] || Math.max(t.created, t.done || 0); }

  // Numeric compare where "not set" always sorts last.
  function unsetLast(get, desc) {
    return function (a, b) {
      var x = get(a), y = get(b);
      if (!x && !y) return 0;
      if (!x) return 1;
      if (!y) return -1;
      return desc ? y - x : x - y;
    };
  }
  function comparator(sort) {
    var rev = !!settings.rev[sort];
    var byRecent = function (a, b) { return lastActivity(b) - lastActivity(a); };
    var main;
    if (sort === "priority") main = unsetLast(function (t) { return t.priority; }, !rev);   // high first by default
    else if (sort === "weight") main = unsetLast(function (t) { return t.weight; }, rev);    // easy first by default
    else if (sort === "due") main = unsetLast(function (t) { return t.due; }, rev);          // soonest first by default
    else if (sort === "manual") return function (a, b) { return (a.order || 0) - (b.order || 0); };
    else return byRecent;
    return function (a, b) { return main(a, b) || byRecent(a, b); };
  }
  function hasText(t, q) {
    if ((t.title || "").toLowerCase().indexOf(q) >= 0) return true;
    return t.tags.some(function (id) { var g = tagById(id); return g && g.name.toLowerCase().indexOf(q) >= 0; });
  }
  function matchesFilter(t) {
    if (settings.tag && t.tags.indexOf(settings.tag) < 0) return false;
    if (!query) return true;
    var q = query.toLowerCase();
    return hasText(t, q) || descendants(t.id).some(function (k) { return hasText(k, q); });
  }
  function statsHtml() {
    var done = state.tasks.filter(function (t) { return !t.parent && t.done; });
    if (!done.length) return "";
    var today = startOfDay(Date.now()).getTime(), DAY = 86400000, days = {};
    done.forEach(function (t) { days[startOfDay(t.done).getTime()] = 1; });
    var week = done.filter(function (t) { return t.done >= today - 6 * DAY; }).length;
    var d = days[today] ? today : today - DAY, streak = 0;
    while (days[d]) { streak++; d -= DAY; }
    var avg = done.reduce(function (a, t) { return a + (t.done - t.created); }, 0) / done.length;
    var foc = state.tasks.reduce(function (a, t) { return a + (t.focus || 0); }, 0);
    function tile(v, l) { return '<div class="stat"><b>' + v + '</b><span>' + l + '</span></div>'; }
    return '<div class="stats">' + tile(week, "Done, last 7 days") + tile(streak + (streak === 1 ? " day" : " days"), "Streak") +
      tile(dur(avg), "Average time to finish") + tile(foc ? dur(foc) : "&ndash;", "Time focused") + '</div>';
  }
  function openTops() { return state.tasks.filter(function (t) { return !t.parent && !t.done; }); }
  function visibleTops() { return openTops().filter(matchesFilter).sort(comparator(settings.sort)); }
  // Subtasks follow the chosen sort inside their card; steps taken on the task come after them.
  function orderedKids(t) {
    var all = kids(t.id);
    if (settings.sort === "recent") {
      return all.sort(function (a, b) { return lastActivity(b) - lastActivity(a); });
    }
    var subs = all.filter(function (k) { return !k.step; });
    var steps = all.filter(function (k) { return k.step; }).sort(function (a, b) { return lastActivity(b) - lastActivity(a); });
    if (settings.sort === "manual") subs.sort(function (a, b) { return a.created - b.created; });
    else subs.sort(comparator(settings.sort));
    return subs.concat(steps);
  }
  // First time Manual is chosen, start from the order you are looking at now.
  function initManual(prevSort) {
    openTops().sort(comparator(prevSort)).forEach(function (t, i) { t.order = i; });
    settings.manualInit = true;
    save();
    saveSettings();
  }
  function applyManualOrder(ids) {
    var tasks = ids.map(find).filter(Boolean);
    var slots = tasks.map(function (t) { return t.order; }).sort(function (a, b) { return a - b; });
    var changed = false;
    tasks.forEach(function (t, i) { if (t.order !== slots[i]) { t.order = slots[i]; changed = true; } });
    return changed;
  }

  // ---------- Rendering ----------
  // openable === false leaves out the tap-to-enlarge hook (used on collapsed cards, where a tap expands the card instead).
  function media(m, cls, openable) {
    if (!m) return '<div class="' + cls + ' ph"></div>';
    var url = urlFor(m.id);
    if (!url) return '<div class="' + cls + ' ph"></div>';
    var va = openable === false ? "" : ' data-view="' + m.id + '"';
    if (m.kind === "video") {
      return '<div class="' + cls + ' vid"' + va + '><video src="' + url + '#t=0.1" preload="metadata" muted playsinline></video><span class="play"></span></div>';
    }
    return '<img class="' + cls + '" src="' + url + '"' + va + ' alt="">';
  }

  function btn(act, id, label, disabled, primary) {
    return '<button class="btn' + (primary ? " primary" : "") + '" data-act="' + act + '" data-id="' + id + '"' +
      (disabled ? " disabled" : "") + '>' + label + '</button>';
  }
  function delBtn(id) {
    return '<button class="x" data-act="del" data-id="' + id + '" aria-label="Delete">' + ICON.trash + '</button>';
  }
  function editBtn(id) {
    return '<button class="x" data-act="edit" data-id="' + id + '" aria-label="Details">' + ICON.pencil + '</button>';
  }
  function grip(t) {
    return (tab === "todo" && settings.sort === "manual" && !t.parent && !t.done)
      ? '<span class="grip" aria-label="Drag to reorder">' + ICON.grip + '</span>' : "";
  }
  function dots(n) {
    var h = '<span class="dots">';
    for (var i = 1; i <= 5; i++) h += '<i' + (i <= n ? ' class="on"' : "") + '></i>';
    return h + '</span>';
  }
  function tagPill(g, withName) {
    return '<span class="pill tg" title="' + esc(g.name) + '"><i style="background:hsl(' + hueOf(g.name) + ',55%,50%)"></i>' +
      (withName ? esc(g.name) : "") + '</span>';
  }
  // Overdue only appears once a do-by time has passed; before then the date stays out of sight.
  function pillsFor(t, tagMode) {
    var h = "", late = overdueMs(t);
    if (late) h += '<span class="pill late">Overdue' + (late >= 60000 ? " &middot; " + dur(late) : "") + '</span>';
    if (t.priority > 0) h += '<span class="pill pri p' + t.priority + '">' + PRIORITY[t.priority] + '</span>';
    if (t.weight > 0) h += '<span class="pill wt" title="' + WEIGHT[t.weight] + '">' + dots(t.weight) + '</span>';
    if (tagMode) {
      t.tags.forEach(function (id) { var g = tagById(id); if (g) h += tagPill(g, tagMode === "names"); });
    }
    return h;
  }

  function subOpen(k) {
    var st = kids(k.id).length;     // a subtask's only children are its steps
    var pills = pillsFor(k, false);
    return '<div class="sub' + (overdueMs(k) ? " is-late" : "") + '">' + media(k.current || k.before, "thumb") +
      '<div class="subbody">' +
      (k.title ? '<div class="ttl s">' + esc(k.title) + '</div>' : "") +
      (pills ? '<div class="pills">' + pills + '</div>' : "") +
      '<div class="metaLine">Subtask &middot; added ' + ago(k.created) +
      (st ? " &middot; " + st + " step" + (st > 1 ? "s" : "") : "") + '</div>' +
      '<div class="actions"><div class="split">' + btn("done", k.id, "Complete", false, true) +
      btn("step", k.id, "+ Step", false, false) + '</div>' + editBtn(k.id) + delBtn(k.id) + '</div></div></div>';
  }
  function subDone(k) {
    return '<div class="subdone"><span class="tick">&#10003;</span>' + media(k.before, "mini") +
      '<span>&rarr;</span>' + media(k.after, "mini") +
      (k.title ? '<span class="subtitle">' + esc(k.title) + '</span>' : "") +
      '<span class="metaLine">' + (k.step ? "step " : "done ") + ago(k.done) + '</span></div>';
  }
  // A subtask (open or done) with the steps taken on it listed underneath.
  function subGroup(k, newestFirst) {
    var st = kids(k.id);
    if (newestFirst) st.reverse();
    var h = '<div class="subgroup">' + (k.done ? subDone(k) : subOpen(k));
    if (st.length) {
      h += '<div class="substeps">';
      st.forEach(function (s) { h += subDone(s); });
      h += '</div>';
    }
    return h + '</div>';
  }

  // ----- To do cards: Large -----
  function cardLarge(t) {
    var all = orderedKids(t);
    var subs = all.filter(function (k) { return !k.step; });
    var steps = all.length - subs.length;
    var open = subs.filter(function (k) { return !k.done; }).length;
    var doneCount = subs.length - open;
    var last = lastActivity(t);
    var stale = (Date.now() - last) > 24 * 3600 * 1000;
    var collapsible = settings.view !== "large";

    var meta = "Added " + ago(t.created);
    if (last > t.created) meta += " &middot; updated " + ago(last);
    if (subs.length) meta += " &middot; " + doneCount + "/" + subs.length + " subtasks";
    if (steps) meta += " &middot; " + steps + " step" + (steps > 1 ? "s" : "");

    var pills = pillsFor(t, "names");
    var h = '<article class="task lg' + (overdueMs(t) ? " is-late" : "") + '" data-tid="' + t.id + '">' +
      grip(t) + media(t.current || t.before, "hero") + '<div class="body">' +
      (t.title ? '<div class="ttl">' + esc(t.title) + '</div>' : "") +
      (pills ? '<div class="pills">' + pills + '</div>' : "") +
      '<div class="metaLine' + (stale ? " old" : "") + '">' + meta + '</div>';
    if (all.length) {
      h += '<div class="subs">';
      all.forEach(function (k) { h += k.step ? subDone(k) : subGroup(k, true); });
      h += '</div>';
    }
    var label = open ? "Finish " + open + " subtask" + (open > 1 ? "s" : "") + " first" : "Complete";
    var timing = focus && focus.start && focus.id === t.id;
    h += '<div class="actions">' +
      btn("start", t.id, timing ? "Timing&hellip;" : '<span class="ic">' + ICON.play + '</span>Start', !!timing, true) +
      '<div class="split">' +
      btn("done", t.id, label, open > 0, open === 0) +
      btn("step", t.id, "+ Step", false, false) + '</div>' +
      btn("sub", t.id, "+ Subtask", false, false) +
      (collapsible ? btn("collapse", t.id, "Show less", false, false) : "") +
      editBtn(t.id) + '<button type="button" class="btn danger" data-act="del" data-id="' + t.id + '"><span class="ic">' + ICON.trash + '</span>Delete</button></div>';
    return h + '</div></article>';
  }

  // ----- To do cards: Small (a quarter of the area: half the width, half the height) -----
  function cardSmall(t) {
    var subs = kids(t.id).filter(function (k) { return !k.step; });
    var open = subs.filter(function (k) { return !k.done; }).length;
    var pills = pillsFor(t, "dots");
    if (subs.length) pills += '<span class="pill">' + (subs.length - open) + "/" + subs.length + '</span>';
    return '<article class="task small' + (overdueMs(t) ? " is-late" : "") + '" data-tid="' + t.id + '" data-collapsed="1">' +
      '<div class="pic">' + media(t.current || t.before, "hero", false) + grip(t) +
      '<button type="button" class="qdel" data-act="del" data-id="' + t.id + '" aria-label="Delete">' + ICON.trash + '</button></div>' +
      '<div class="sbody">' +
      '<div class="stitle' + (t.title ? "" : " none") + '">' + (t.title ? esc(t.title) : "Added " + ago(t.created)) + '</div>' +
      (pills ? '<div class="pills">' + pills + '</div>' : "") +
      '<div class="sact">' +
      '<button class="qbtn primary" data-act="start" data-id="' + t.id + '" aria-label="Start timer">' + ICON.play + '</button>' +
      '<button class="qbtn primary" data-act="done" data-id="' + t.id + '" aria-label="Complete">' + ICON.check + '</button>' +
      '<button class="qbtn" data-act="step" data-id="' + t.id + '" aria-label="Add step photo">' + ICON.camera + '</button>' +
      '</div></div></article>';
  }

  // ----- To do cards: Minimal (one row each) -----
  function cardRow(t) {
    var subs = kids(t.id).filter(function (k) { return !k.step; });
    var open = subs.filter(function (k) { return !k.done; }).length;
    var pills = pillsFor(t, "names");
    if (subs.length) pills += '<span class="pill">' + (subs.length - open) + "/" + subs.length + '</span>';
    return '<article class="task row' + (overdueMs(t) ? " is-late" : "") + '" data-tid="' + t.id + '" data-collapsed="1">' +
      grip(t) + '<div class="rpic">' + media(t.current || t.before, "rimg", false) + '</div>' +
      '<div class="rbody"><div class="rtitle' + (t.title ? "" : " none") + '">' +
      (t.title ? esc(t.title) : "Added " + ago(t.created)) + '</div>' +
      (pills ? '<div class="pills">' + pills + '</div>' : "") + '</div>' +
      '<button class="rowdone" data-act="done" data-id="' + t.id + '" aria-label="Complete">' + ICON.check + '</button></article>';
  }

  function cardFor(t) {
    if (settings.view === "large" || expanded[t.id]) return cardLarge(t);
    return settings.view === "small" ? cardSmall(t) : cardRow(t);
  }

  // ----- History cards -----
  function historyLarge(t) {
    var ks = kids(t.id);
    var collapsible = settings.view !== "large";
    var pills = pillsFor(t, "names");
    var h = '<article class="task lg hist" data-tid="' + t.id + '"><div class="pair">' +
      '<div class="cell">' + media(t.before, "half") + '<span class="tag">Before</span></div>' +
      '<div class="cell">' + media(t.after, "half") + '<span class="tag">After</span></div></div>' +
      '<div class="body">' + (t.title ? '<div class="ttl">' + esc(t.title) + '</div>' : "") +
      (pills ? '<div class="pills">' + pills + '</div>' : "") +
      '<div class="metaLine">Done ' + stamp(t.done) + ' &middot; ' + tookText(t) + '</div>';
    if (ks.length) {
      h += '<div class="subs">';
      ks.forEach(function (k) { h += k.step ? subDone(k) : subGroup(k, false); });
      h += '</div>';
    }
    h += '<div class="actions">' + (collapsible ? btn("collapse", t.id, "Show less", false, false) : "") +
      editBtn(t.id) + delBtn(t.id) + '</div></div></article>';
    return h;
  }
  function historySmall(t) {
    return '<article class="task small hist" data-tid="' + t.id + '" data-collapsed="1"><div class="pair">' +
      '<div class="cell">' + media(t.before, "half", false) + '</div>' +
      '<div class="cell">' + media(t.after, "half", false) + '</div></div>' +
      '<div class="sbody"><div class="stitle' + (t.title ? "" : " none") + '">' +
      (t.title ? esc(t.title) : "Done " + stamp(t.done)) + '</div>' +
      '<div class="metaLine">' + (t.title ? stamp(t.done) + " &middot; " : "") + dur(t.done - t.created) + '</div></div></article>';
  }
  function historyRow(t) {
    return '<article class="task row hist" data-tid="' + t.id + '" data-collapsed="1">' +
      '<div class="hpair">' + media(t.before, "hm", false) + media(t.after, "hm", false) + '</div>' +
      '<div class="rbody"><div class="rtitle' + (t.title ? "" : " none") + '">' + (t.title ? esc(t.title) : "Done " + stamp(t.done)) + '</div>' +
      '<div class="metaLine">' + (t.title ? stamp(t.done) + " &middot; " : "") + tookText(t) + '</div></div></article>';
  }
  function histFor(t) {
    if (settings.view === "large" || expanded[t.id]) return historyLarge(t);
    return settings.view === "small" ? historySmall(t) : historyRow(t);
  }

  // ----- Toolbar: sort, direction, view size, tag filter -----
  function renderToolbar() {
    var h = '<div class="tb">';
    if (tab === "todo") {
      h += '<select id="sortSel" aria-label="Sort tasks">';
      SORTS.forEach(function (s) {
        h += '<option value="' + s[0] + '"' + (settings.sort === s[0] ? " selected" : "") + '>Sort: ' + s[1] + '</option>';
      });
      h += '</select>';
      if (DIR_LABEL[settings.sort]) {
        h += '<button class="pillbtn" id="dirBtn">' + DIR_LABEL[settings.sort][settings.rev[settings.sort] ? 1 : 0] + ' &#8645;</button>';
      }
    }
    h += '<span class="grow"></span><div class="viewseg" id="viewSeg">';
    VIEWS.forEach(function (v) {
      h += '<button data-vm="' + v + '" class="' + (settings.view === v ? "on" : "") + '" aria-label="' + v + ' size">' + ICON[v] + '</button>';
    });
    h += '</div></div>';
    if (state.tags.length) {
      h += '<div class="tagrow"><button class="tagbtn' + (!settings.tag ? " on" : "") + '" data-tagf="">All</button>';
      state.tags.forEach(function (g) {
        h += '<button class="tagbtn' + (settings.tag === g.id ? " on" : "") + '" data-tagf="' + g.id + '">' +
          '<i style="background:hsl(' + hueOf(g.name) + ',55%,50%)"></i>' + esc(g.name) + '</button>';
      });
      h += '</div>';
    }
    $("toolbar").innerHTML = h;
  }

  function render() {
    computeActivity();
    if (settings.tag && !tagById(settings.tag)) { settings.tag = null; saveSettings(); }
    var all = openTops();
    var tops = visibleTops();
    var hist = state.tasks.filter(function (t) { return !t.parent && t.done && matchesFilter(t); })
      .sort(function (a, b) { return b.done - a.done; });

    $("cnt").textContent = all.length ? "(" + all.length + ")" : "";
    var btns = document.querySelectorAll("#tabs button");
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle("on", btns[i].getAttribute("data-tab") === tab);
    if (tab === "todo" && selecting) { selecting = false; picked = {}; updateSelBar(); }
    $("fabs").hidden = (tab !== "todo");
    renderToolbar();

    var view = $("view");
    view.className = "v-" + settings.view + (tab === "todo" && settings.sort === "manual" ? " manual" : "");
    var html = "";
    if (tab === "todo") {
      if (!all.length) html = '<div class="empty"><b>Nothing here yet</b>Tap + and take a picture of what needs doing.</div>';
      else if (!tops.length) html = '<div class="empty"><b>' + (query ? "No matches" : "Nothing with this tag") + '</b>' + (query ? "Try another word, or clear the search." : "Pick another tag, or All.") + '</div>';
      else tops.forEach(function (t) { html += cardFor(t); });
    } else {
      if (!hist.length) html = '<div class="empty"><b>No finished tasks yet</b>Finished tasks show up here with their before and after.</div>';
      else {
        histIds = hist.map(function (t) { return t.id; });
        html += (selecting ? "" : '<div class="selTop"><button type="button" class="btn" data-sel="start">Select &amp; export</button></div>') + statsHtml();
        hist.forEach(function (t) {
          html += selecting ? '<div class="pickWrap' + (picked[t.id] ? " picked" : "") + '" data-pick="' + t.id + '"><span class="chkdot"></span>' + histFor(t) + '</div>' : histFor(t);
        });
      }
    }
    view.innerHTML = html;
    lastSig = overdueSig();
    updateUndoBtn();
  }

  // ---------- Camera flow ----------
  function ask(kind, id) {
    pending = { kind: kind, id: id || null };
    $("picIn").click();
  }

  function onPicked(input, fallbackKind) {
    var f = input.files && input.files[0];
    input.value = "";               // lets the same file trigger change again
    if (!f || !pending) return;
    var p = pending; pending = null;
    var kind = (f.type && f.type.indexOf("video") === 0) ? "video"
             : (f.type && f.type.indexOf("image") === 0) ? "image" : fallbackKind;
    toast("Saving...");
    var prep = kind === "image" ? shrinkImage(f) : Promise.resolve(f);
    prep.then(function (blob) {
      var mid = uid() + uid();
      var rec = { blob: blob, kind: kind };
      mediaMap[mid] = rec;
      idbPut(mid, rec);
      if (!db && !warnedNoDb) {
        warnedNoDb = true;
        toast("This browser can't keep photos after you close the page.");
      }
      applyCapture(p, { id: mid, kind: kind });
    }).catch(function () {
      toast("Couldn't read that file.");
    });
  }

  function applyCapture(p, m) {
    if (p.kind === "new") {
      mutate("New task", function () {
        var t = newTask(null, m);
        if (settings.tag && tagById(settings.tag)) t.tags = [settings.tag];   // snapped while filtering: it joins that tag
        state.tasks.push(t);
        return "Task added.";
      });
    } else if (p.kind === "sub") {
      var par = find(p.id);
      if (!par || par.done || par.parent) return;
      mutate("Add subtask", function () { state.tasks.push(newTask(par.id, m)); return "Subtask added."; });
    } else if (p.kind === "step") {
      // The picture on the card becomes a finished step, and the new capture takes its place.
      var s = find(p.id);
      if (!s || s.done) return;
      mutate("Add step", function () {
        var now = Date.now();
        var st = newTask(s.id, s.current || s.before);
        st.created = now; st.after = m; st.done = now; st.step = true;
        state.tasks.push(st);
        s.current = m;
        return "Step saved.";
      });
    } else if (p.kind === "done") {
      var t = find(p.id);
      if (!t || t.done) return;
      if (openKids(t.id) > 0) { toast("Finish the subtasks first."); return; }
      mutate("Complete task", function () {
        stopFocusFor(t.id, true);
        t.after = m; t.done = Date.now();
        return t.parent ? "Subtask done." : "Done! Moved to History.";
      });
    }
  }

  // ---------- Full-screen photo viewer ----------
  function openViewer(id) {
    var rec = mediaMap[id], url = urlFor(id);
    if (!rec || !url) return;
    $("vBody").innerHTML = rec.kind === "video"
      ? '<video src="' + url + '" controls autoplay playsinline></video>'
      : '<img src="' + url + '" alt="">';
    $("viewer").hidden = false;
    pushOverlay("viewer");
  }

  // ---------- Bottom sheets ----------
  function openSheet(html, mount) {
    var panel = $("panel");
    panel.onclick = null; panel.onchange = null;
    panel.innerHTML = html;
    panel.scrollTop = 0;
    $("sheet").hidden = false;
    if (ovl !== "sheet") pushOverlay("sheet");
    if (mount) mount(panel);
  }

  function openDetails(id) {
    var t = find(id);
    if (!t) return;
    var top = !t.parent;
    var sch = t.sched ? findSched(t.sched) : null;
    var form = { priority: t.priority, weight: t.weight, tags: t.tags.slice() };
    var R = {
      type: sch ? sch.rule.type : "off",
      every: sch && sch.rule.every ? sch.rule.every : 1,
      days: sch && sch.rule.days ? sch.rule.days.slice() : [],
      dom: sch && sch.rule.dom ? sch.rule.dom : new Date().getDate(),
      time: sch ? sch.time : "06:00",
      late: sch ? (sch.overdueAfter || 0) : 0
    };

    function weightCaption() {
      return form.weight ? form.weight + " &middot; " + WEIGHT[form.weight] : "Not set";
    }
    var h = '<h2>Details</h2>' +
      '<label class="fld"><span class="lab">Title</span><input type="text" id="fTitle" maxlength="80" placeholder="Optional" value="' + esc(t.title) + '"></label>' +
      '<div class="fld"><span class="lab">Priority</span><div class="opts" id="fPri">' +
      PRIORITY.map(function (n, i) {
        return '<button type="button" class="opt' + (form.priority === i ? " on" : "") + '" data-v="' + i + '">' + n + '</button>';
      }).join("") + '</div></div>' +
      '<div class="fld"><span class="lab">Weight <small>how hard it feels</small></span><div class="opts" id="fWt">' +
      [0, 1, 2, 3, 4, 5].map(function (i) {
        return '<button type="button" class="opt' + (form.weight === i ? " on" : "") + '" data-v="' + i + '">' + (i || "&ndash;") + '</button>';
      }).join("") + '</div><div class="scale" id="fWtCap">' + weightCaption() + '</div></div>';
    if (top) {
      h += '<div class="fld"><span class="lab">Tags</span><div class="opts" id="fTags"></div>' +
        '<div class="addtag"><input type="text" id="fNewTag" maxlength="24" placeholder="New tag, e.g. Kitchen"><button type="button" class="btn" id="fAddTag">Add</button></div></div>';
    }
    h += '<div class="fld"><span class="lab">Do by <small>only shows once it is past due</small></span>' +
      '<div class="rrow" style="margin-top:0"><input type="datetime-local" id="fDue" value="' + (t.due ? toLocalInput(t.due) : "") + '">' +
      '<button type="button" class="btn" id="fDueClear">Clear</button></div></div>';
    if (top) {
      h += '<div class="fld"><span class="lab">Repeat</span><select id="fRep">' +
        [["off", "Off"], ["days", "Every day, or every few days"], ["weekly", "On certain weekdays"], ["monthly", "Once a month"]].map(function (o) {
          return '<option value="' + o[0] + '"' + (R.type === o[0] ? " selected" : "") + '>' + o[1] + '</option>';
        }).join("") + '</select><div id="repOpts"></div></div>';
    }
    h += '<div class="sheetActions"><button type="button" class="btn" id="fCancel">Cancel</button>' +
      '<button type="button" class="btn primary" id="fSave">Save</button></div>';

    openSheet(h, function (panel) {
      function drawTags() {
        var c = $("fTags");
        if (!c) return;
        var s = "";
        state.tags.forEach(function (g) {
          s += '<button type="button" class="opt' + (form.tags.indexOf(g.id) >= 0 ? " on" : "") + '" data-t="' + g.id + '">' + esc(g.name) + '</button>';
        });
        c.innerHTML = s || '<span class="hintline" style="margin:0">No tags yet. Add one below.</span>';
      }
      function drawRep() {
        var c = $("repOpts");
        if (!c) return;
        var s = "";
        if (R.type !== "off") {
          if (R.type === "days") s += '<div class="rrow">Every <input type="number" id="fEvery" min="1" max="365" value="' + R.every + '"> day(s)</div>';
          if (R.type === "weekly") {
            s += '<div class="opts" id="fDays" style="margin-top:10px">' + DAY_NAMES.map(function (n, i) {
              return '<button type="button" class="opt' + (R.days.indexOf(i) >= 0 ? " on" : "") + '" data-d="' + i + '">' + n + '</button>';
            }).join("") + '</div>';
          }
          if (R.type === "monthly") s += '<div class="rrow">On day <input type="number" id="fDom" min="1" max="31" value="' + R.dom + '"> of the month</div>';
          s += '<div class="rrow">Appears at <input type="time" id="fTime" value="' + esc(R.time) + '"></div>';
          s += '<div class="rrow">Overdue after <select id="fLate">' + LATE_CHOICES.map(function (o) {
            return '<option value="' + o[0] + '"' + (R.late === o[0] ? " selected" : "") + '>' + o[1] + '</option>';
          }).join("") + '</select></div>';
          s += '<p class="hintline">If the last one is not done yet, nothing new appears.</p>';
        }
        c.innerHTML = s;
      }
      function pickOne(container, e, attr, apply) {
        var b = e.target.closest("[" + attr + "]");
        if (!b || !container.contains(b)) return;
        apply(+b.getAttribute(attr));
        [].forEach.call(container.children, function (c) { c.classList.toggle("on", c === b); });
      }

      $("fPri").onclick = function (e) { pickOne(this, e, "data-v", function (v) { form.priority = v; }); };
      $("fWt").onclick = function (e) {
        pickOne(this, e, "data-v", function (v) { form.weight = v; });
        $("fWtCap").innerHTML = weightCaption();
      };
      $("fDueClear").onclick = function () { $("fDue").value = ""; };
      $("fCancel").onclick = closeOverlay;

      if (top) {
        drawTags();
        drawRep();
        $("fTags").onclick = function (e) {
          var b = e.target.closest("[data-t]");
          if (!b) return;
          var tid = b.getAttribute("data-t"), i = form.tags.indexOf(tid);
          if (i >= 0) form.tags.splice(i, 1); else form.tags.push(tid);
          b.classList.toggle("on", i < 0);
        };
        var addIt = function () {
          var tid = addTag($("fNewTag").value);
          if (!tid) return;
          if (form.tags.indexOf(tid) < 0) form.tags.push(tid);
          $("fNewTag").value = "";
          drawTags();
        };
        $("fAddTag").onclick = addIt;
        $("fNewTag").onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); addIt(); } };

        $("fRep").onchange = function () { R.type = this.value; drawRep(); };
        var rep = $("repOpts");
        var sync = function (e) {
          var el = e.target;
          if (el.id === "fEvery") R.every = Math.max(1, Math.min(365, parseInt(el.value, 10) || 1));
          else if (el.id === "fDom") R.dom = Math.max(1, Math.min(31, parseInt(el.value, 10) || 1));
          else if (el.id === "fTime") R.time = el.value || "06:00";
          else if (el.id === "fLate") R.late = parseInt(el.value, 10) || 0;
        };
        rep.addEventListener("input", sync);
        rep.addEventListener("change", sync);
        rep.addEventListener("click", function (e) {
          var b = e.target.closest("[data-d]");
          if (!b) return;
          var d = +b.getAttribute("data-d"), i = R.days.indexOf(d);
          if (i >= 0) R.days.splice(i, 1); else R.days.push(d);
          b.classList.toggle("on", i < 0);
        });
      }

      $("fSave").onclick = function () {
        var cfg = null;
        if (top && R.type !== "off") {
          if (R.type === "weekly" && !R.days.length) { toast("Pick at least one weekday."); return; }
          cfg = { type: R.type, every: R.every, days: R.days, dom: R.dom, time: R.time || "06:00", late: R.late };
        }
        var dv = $("fDue").value, due = dv ? new Date(dv).getTime() : null;
        if (due !== null && isNaN(due)) due = null;
        var title = $("fTitle").value.trim().slice(0, 80);
        mutate("Edit details", function () {
          t.title = title; t.priority = form.priority; t.weight = form.weight; t.due = due;
          if (top) { t.tags = form.tags.slice(); applyRepeat(t, cfg); }
          return "Saved.";
        });
        closeOverlay();
      };
    });
  }

  function deleteTag(id) {
    state.tags = state.tags.filter(function (g) { return g.id !== id; });
    state.tasks.forEach(function (t) { t.tags = t.tags.filter(function (x) { return x !== id; }); });
    state.schedules.forEach(function (s) { if (s.tpl && s.tpl.tags) s.tpl.tags = s.tpl.tags.filter(function (x) { return x !== id; }); });
    if (settings.tag === id) { settings.tag = null; saveSettings(); }
    save();
    render();
  }

  function openTags() {
    function body() {
      var h = '<h2>Tags</h2>';
      if (!state.tags.length) h += '<p class="hintline" style="margin-top:0">No tags yet. Use them for rooms or anything you like, then filter the list by tag.</p>';
      state.tags.forEach(function (g) {
        h += '<div class="trow"><input type="text" maxlength="24" data-tag="' + g.id + '" value="' + esc(g.name) + '">' +
          '<button type="button" class="btn" data-del="' + g.id + '">Delete</button></div>';
      });
      h += '<div class="trow"><input type="text" id="newTag" maxlength="24" placeholder="New tag, e.g. Kitchen">' +
        '<button type="button" class="btn primary" id="addTagBtn">Add</button></div>' +
        '<div class="sheetActions"><button type="button" class="btn" id="tDone">Done</button></div>';
      return h;
    }
    function mount(panel) {
      panel.onchange = function (e) {
        var id = e.target.getAttribute && e.target.getAttribute("data-tag");
        if (!id) return;
        var g = tagById(id), name = e.target.value.trim().slice(0, 24);
        if (!g) return;
        if (!name) { e.target.value = g.name; return; }
        g.name = name;
        save();
        render();
      };
      panel.onclick = function (e) {
        var d = e.target.closest("[data-del]");
        if (d) {
          var g = tagById(d.getAttribute("data-del"));
          if (!g || !confirm('Delete the tag "' + g.name + '"? Tasks keep everything else.')) return;
          deleteTag(g.id);
          openSheet(body(), mount);
          return;
        }
        if (e.target.id === "addTagBtn") {
          if (addTag($("newTag").value)) { render(); openSheet(body(), mount); }
          return;
        }
        if (e.target.id === "tDone") closeOverlay();
      };
      $("newTag").onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); $("addTagBtn").click(); } };
    }
    openSheet(body(), mount);
  }

  function openMenu() {
    openSheet('<h2>Menu</h2><div class="menuList">' +
      '<button type="button" class="menuItem" data-m="tags">Manage tags</button>' +
      '<button type="button" class="menuItem" data-m="look">Settings</button>' +
      '<button type="button" class="menuItem" data-m="export">Export backup</button>' +
      '<button type="button" class="menuItem" data-m="import">Import backup</button></div>' +
      '<p class="hintline">Everything lives on this phone only. A backup file includes your photos, so it can get large.</p>' +
      '<div class="sheetActions"><button type="button" class="btn" id="mClose">Close</button></div>',
      function (panel) {
        panel.onclick = function (e) {
          var b = e.target.closest("[data-m]");
          if (!b) return;
          var m = b.getAttribute("data-m");
          if (m === "tags") openTags();
          else if (m === "look") openLook();
          else if (m === "export") { closeOverlay(); exportBackup(); }
          else if (m === "import") { $("importIn").click(); closeOverlay(); }
        };
        $("mClose").onclick = closeOverlay;
      });
  }

  // ---------- Select and export ----------
  var selBar = null, histIds = [];
  function pickedIds() { return Object.keys(picked).filter(function (k) { return picked[k]; }); }
  function updateSelBar() {
    if (!selBar) return;
    selBar.hidden = !selecting;
    if (!selecting) return;
    var n = pickedIds().length;
    selBar.innerHTML = '<span class="cnt">' + n + ' selected</span>' +
      '<button type="button" class="btn" data-sel="all">All</button>' +
      '<button type="button" class="btn primary" data-sel="export"' + (n ? "" : " disabled") + '>Export</button>' +
      '<button type="button" class="fx" data-sel="cancel" aria-label="Cancel">&times;</button>';
  }
  function setSelecting(on) { selecting = on; if (!on) picked = {}; updateSelBar(); render(); }
  selBar = document.createElement("div");
  selBar.id = "selBar"; selBar.hidden = true;
  document.body.appendChild(selBar);
  document.addEventListener("click", function (e) {
    var s = e.target.closest("[data-sel]");
    if (s) {
      e.stopPropagation();
      var a = s.getAttribute("data-sel");
      if (a === "start") setSelecting(true);
      else if (a === "cancel") setSelecting(false);
      else if (a === "all") {
        var every = histIds.every(function (id) { return picked[id]; });
        histIds.forEach(function (id) { picked[id] = !every; });
        updateSelBar(); render();
      } else if (a === "export") exportSelected();
      return;
    }
    var pw = selecting && e.target.closest("[data-pick]");
    if (pw) {
      e.preventDefault(); e.stopPropagation();
      var id = pw.getAttribute("data-pick");
      picked[id] = !picked[id];
      pw.classList.toggle("picked", !!picked[id]);
      updateSelBar();
    }
  }, true);

  function blobToData(blob) {
    return new Promise(function (res) {
      var r = new FileReader();
      r.onload = function () { res(r.result); };
      r.onerror = function () { res(""); };
      r.readAsDataURL(blob);
    });
  }
  function exImg(m, cls) {
    var rec = m && mediaMap[m.id];
    if (!rec) return Promise.resolve('<div class="' + cls + ' none">No photo</div>');
    if (rec.kind === "video") return Promise.resolve('<div class="' + cls + ' none">Video (not included)</div>');
    return blobToData(rec.blob).then(function (u) { return '<img class="' + cls + '" src="' + u + '" alt="">'; });
  }
  function fullDate(ts) { return new Date(ts).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }); }
  function exWorked(k) { return k.focus ? "Time worked: <b>" + dur(k.focus) + "</b>" : "Not timed"; }

  function exportTask(t) {
    var ks = kids(t.id), subs = ks.filter(function (k) { return !k.step; }), steps = ks.filter(function (k) { return k.step; });
    var tags = t.tags.map(function (id) { var g = tagById(id); return g ? esc(g.name) : ""; }).filter(Boolean).join(", ");
    return Promise.all([
      exImg(t.before, "big"), exImg(t.after, "big"),
      Promise.all(subs.map(function (k) {
        return Promise.all([exImg(k.before, "sm"), exImg(k.after, "sm")]).then(function (p) {
          return '<div class="sub">' + p[0] + '<span class="arr">&rarr;</span>' + p[1] + '<div><b>' + (k.title ? esc(k.title) : "Subtask") + '</b><br>' +
            (k.done ? (k.focus ? "Worked " + dur(k.focus) : "Elapsed " + dur(k.done - k.created)) + " &middot; done " + fullDate(k.done) : "Not finished") + '</div></div>';
        });
      })),
      Promise.all(steps.map(function (k) {
        return exImg(k.after, "sm").then(function (img) { return '<div class="sub">' + img + '<div>Step photo<br>' + fullDate(k.done) + '</div></div>'; });
      }))
    ]).then(function (p) {
      return '<section class="task"><h2>' + (t.title ? esc(t.title) : "Untitled task") + '</h2>' +
        (tags ? '<p class="tags">' + tags + '</p>' : "") +
        '<div class="pair"><figure>' + p[0] + '<figcaption>Before</figcaption></figure><figure>' + p[1] + '<figcaption>After</figcaption></figure></div>' +
        '<table class="facts"><tr><th>Time worked</th><td>' + (workedOf(t) ? '<b>' + dur(workedOf(t)) + '</b>' + (workedOf(t) > (t.focus || 0) ? ' <span class="note">incl. ' + dur(workedOf(t) - (t.focus || 0)) + ' on subtasks</span>' : "") : "Not timed") + '</td></tr>' +
        '<tr><th>Added</th><td>' + fullDate(t.created) + '</td></tr>' +
        '<tr><th>Completed</th><td>' + fullDate(t.done) + '</td></tr>' +
        '<tr class="mute"><th>Elapsed since added</th><td>' + dur(t.done - t.created) + '</td></tr></table>' +
        (p[2].length ? '<h3>Subtasks</h3><div class="subs">' + p[2].join("") + '</div>' : "") +
        (p[3].length ? '<h3>Steps along the way</h3><div class="subs">' + p[3].join("") + '</div>' : "") + '</section>';
    });
  }
  function exportSelected() {
    var tasks = pickedIds().map(find).filter(Boolean).sort(function (a, b) { return a.done - b.done; });
    if (!tasks.length) return;
    toast("Preparing your export\u2026");
    var worked = 0;
    tasks.forEach(function (t) { worked += t.focus || 0; descendants(t.id).forEach(function (k) { worked += k.focus || 0; }); });
    Promise.all(tasks.map(exportTask)).then(function (parts) {
      var css = 'body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;background:#f3f5f4;color:#16201a}main{max-width:760px;margin:0 auto;padding:24px 16px}' +
        'h1{margin:0 0 4px}.meta{color:#58645d;margin:0 0 16px}.task{background:#fff;border:1px solid #d9e0db;border-radius:14px;padding:18px;margin:18px 0;break-inside:avoid}' +
        '.task h2{margin:0 0 4px;font-size:22px}.tags{margin:0 0 10px;color:#58645d;font-size:13px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:12px 0}' +
        'figure{margin:0}figcaption{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#58645d;margin-top:4px}' +
        'img.big,div.big{width:100%;height:240px;object-fit:cover;border-radius:10px;background:#e6ebe8}.none{display:flex;align-items:center;justify-content:center;color:#58645d;font-size:13px}' +
        '.facts{border-collapse:collapse;width:100%;margin-top:6px}.facts th{text-align:left;font-weight:600;color:#58645d;padding:6px 12px 6px 0;width:42%}.facts td{padding:6px 0}' +
        'h3{font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#58645d;margin:18px 0 4px}.subs{border-left:3px solid #d9e0db;padding-left:12px}' +
        '.sub{display:flex;align-items:center;gap:8px;margin:10px 0;font-size:13px}img.sm,div.sm{width:56px;height:56px;object-fit:cover;border-radius:6px;background:#e6ebe8;flex:none;font-size:9px;text-align:center}' +
        '.mute th,.mute td,.note{color:#58645d;font-weight:400;font-size:13px}.arr{color:#58645d}button{font:inherit;padding:8px 14px;border-radius:99px;border:0;background:#2f6f4f;color:#fff;cursor:pointer}@media print{body{background:#fff}.noprint{display:none}}';
      var html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Snap List export</title><style>' + css + '</style></head><body><main>' +
        '<h1>Completed tasks</h1><p class="meta">' + tasks.length + (tasks.length === 1 ? " task" : " tasks") + ' &middot; total time worked: ' + (worked ? dur(worked) : "none timed") +
        ' &middot; exported ' + fullDate(Date.now()) + '</p><p class="noprint"><button onclick="window.print()">Print / Save as PDF</button></p>' + parts.join("") + '</main></body></html>';
      var a = document.createElement("a"), d = new Date();
      a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      a.download = "snaplist-export-" + d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + ".html";
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
      toast("Exported " + tasks.length + (tasks.length === 1 ? " task." : " tasks."));
      setSelecting(false);
    }).catch(function () { toast("Couldn\u2019t build the export."); });
  }

  // ---------- Focus timer (stopwatch or countdown) ----------
  var FOCUS_KEY = "snaplist-focus";
  var focusBar = document.createElement("div");
  focusBar.id = "focusBar"; focusBar.hidden = true;
  document.body.appendChild(focusBar);
  function saveFocus() {
    try { if (focus && focus.start) localStorage.setItem(FOCUS_KEY, JSON.stringify(focus)); else localStorage.removeItem(FOCUS_KEY); } catch (e) {}
  }
  function mmss(ms) {
    var s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
    return (h ? h + ":" + pad2(m) : m) + ":" + pad2(s % 60);
  }
  function clockText() {
    var el = Date.now() - focus.start;
    if (!focus.limit) return mmss(el);
    return el < focus.limit ? mmss(focus.limit - el) : "+" + mmss(el - focus.limit);
  }
  function renderFocus() {
    if (!focus) { focusBar.hidden = true; return; }
    var t = find(focus.id), name = t && t.title ? esc(t.title) : "this one";
    focusBar.hidden = false;
    focusBar.className = focus.fired ? "up" : "";
    focusBar.innerHTML = !focus.start
      ? '<span>Start on <b>' + name + '</b>?</span><button type="button" class="btn primary" data-f="start">Start timer</button><button type="button" class="fx" data-f="close" aria-label="Dismiss">&times;</button>'
      : '<span class="clock" id="fClock">' + clockText() + '</span><span>' + (focus.fired ? "Time\u2019s up on " : focus.limit ? "Time left on " : "On ") + '<b>' + name + '</b></span>' +
        (focus.fired ? '<button type="button" class="btn" data-f="more">+5 min</button>' : "") + '<button type="button" class="btn primary" data-f="stop">Stop</button>';
  }
  function tickFocus() {
    if (!focus || !focus.start) return;
    if (focus.limit && !focus.fired && Date.now() - focus.start >= focus.limit) {
      focus.fired = true; saveFocus(); renderFocus();
      try { if (navigator.vibrate) navigator.vibrate([300, 150, 300]); } catch (e) {}
      var t = find(focus.id);
      toast("Time\u2019s up!");
      if (document.hidden && noteOn()) showNote("Time\u2019s up", (t && t.title) || "Your timer finished.", "timer");
      return;
    }
    var c = $("fClock"); if (c) c.textContent = clockText();
  }
  // Completing a task stops and logs its running timer, so focused time always counts as time worked.
  function stopFocusFor(id, log) {
    if (!focus) return;
    var hit = focus.id === id || descendants(id).some(function (k) { return k.id === focus.id; });
    if (!hit) return;
    var ft = find(focus.id);
    if (focus.start && log && ft) ft.focus = (ft.focus || 0) + (Date.now() - focus.start);
    clearInterval(focusTimer); focus = null; saveFocus(); renderFocus();
  }
  function startFocus(id, limit) {
    if (focus && focus.start) { toast("A timer is already running. Stop it first."); return; }
    focus = { id: id, start: Date.now(), limit: limit || 0, fired: false };
    saveFocus();
    clearInterval(focusTimer);
    focusTimer = setInterval(tickFocus, 1000);
    renderFocus(); render();
  }
  function openTimerSheet(id) {
    if (focus && focus.start) { toast("A timer is already running. Stop it first."); return; }
    openSheet('<h2>Start timer</h2><div class="fld"><div class="opts"><button type="button" class="opt" data-m="0">Stopwatch</button>' +
      [5, 10, 15, 25, 45, 60].map(function (m) { return '<button type="button" class="opt" data-m="' + m + '">' + m + ' min</button>'; }).join("") + '</div></div>' +
      '<div class="fld"><span class="lab">Custom length</span><div class="rrow"><input type="number" id="tCustom" min="1" max="600" inputmode="numeric" placeholder="Minutes"> <button type="button" class="btn primary" id="tGo">Start</button></div></div>',
      function (panel) {
        panel.onclick = function (e) {
          var b = e.target.closest("[data-m]");
          if (!b) return;
          closeOverlay(); startFocus(id, (+b.getAttribute("data-m")) * 60000);
        };
        $("tGo").onclick = function () {
          var m = parseInt($("tCustom").value, 10);
          if (!(m > 0)) { $("tCustom").focus(); return; }
          closeOverlay(); startFocus(id, Math.min(m, 600) * 60000);
        };
      });
  }
  focusBar.onclick = function (e) {
    var b = e.target.closest("[data-f]");
    if (!b || !focus) return;
    var a = b.getAttribute("data-f");
    if (a === "start") startFocus(focus.id, 0);
    else if (a === "more") {
      focus.limit = Math.max(focus.limit, Date.now() - focus.start) + 5 * 60000;
      focus.fired = false; saveFocus(); renderFocus();
    } else if (a === "stop") {
      var ms = Date.now() - focus.start, t = find(focus.id);
      clearInterval(focusTimer);
      if (t) { t.focus = (t.focus || 0) + ms; save(); }
      toast("Logged " + dur(ms) + ".");
      focus = null; saveFocus(); renderFocus(); render();
    } else { focus = null; renderFocus(); }
  };
  (function restoreFocus() {
    try {
      var f = JSON.parse(localStorage.getItem(FOCUS_KEY));
      if (f && f.start && find(f.id)) {
        focus = f;
        if (focus.limit && Date.now() - focus.start >= focus.limit) focus.fired = true;
        focusTimer = setInterval(tickFocus, 1000);
        renderFocus();
      }
    } catch (e) {}
  })();

  // ---------- Notifications ----------
  // Fires when a task's do-by time arrives while the app is open or alive in the background.
  // Reaching a phone that has the app fully closed needs a push server, which this app does not have.
  var NOTE_KEY = "snaplist-notify", SEEN_KEY = "snaplist-notified";
  function noteSupported() { return "Notification" in window; }
  function noteOn() { try { return localStorage.getItem(NOTE_KEY) === "1" && noteSupported() && Notification.permission === "granted"; } catch (e) { return false; } }
  function readSeen() { try { return JSON.parse(localStorage.getItem(SEEN_KEY)) || {}; } catch (e) { return {}; } }
  function showNote(title, body, tag) {
    var opts = { body: body, tag: tag, icon: "icon-192.png" };
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
        navigator.serviceWorker.getRegistration().then(function (reg) {
          if (reg && reg.showNotification) reg.showNotification(title, opts); else new Notification(title, opts);
        }).catch(function () {});
      } else new Notification(title, opts);
    } catch (e) {}
  }
  function markDueSeen() {
    var seen = readSeen();
    state.tasks.forEach(function (t) { if (t.due && !t.done && Date.now() > t.due) seen[t.id] = t.due; });
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch (e) {}
  }
  function notifyDue() {
    if (!noteOn()) return;
    var seen = readSeen(), changed = false;
    state.tasks.forEach(function (t) {
      if (!t.due || t.done || Date.now() <= t.due || seen[t.id] === t.due) return;
      seen[t.id] = t.due; changed = true;
      if (document.hidden) showNote("Time to start: " + (t.title || "a task"), "Your do-by time has arrived.", "due-" + t.id);
    });
    if (changed) { try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch (e) {} }
  }

  // ---------- Style and palette ----------
  var LOOK_KEY = "snaplist-look";
  var LOOKS = {
    palette: [["forest", "Forest", "#2f6f4f"], ["ocean", "Ocean", "#1f5fa8"], ["plum", "Plum", "#6d3fa0"], ["rose", "Rose", "#a3305f"], ["graphite", "Graphite", "#3a424a"]],
    style: [["soft", "Soft"], ["compact", "Compact"], ["sharp", "Sharp"]],
    mode: [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]]
  };
  // Details people may prefer not to see on their tasks. Hidden, never deleted.
  var HIDES = [["weight", "Difficulty dots"], ["priority", "Priority"], ["late", "Overdue warnings"], ["age", "\u201cAdded 2 days ago\u201d line"], ["stats", "History stats"]];
  var look = { palette: "forest", style: "soft", mode: "auto", hide: [] };
  try {
    var savedLook = JSON.parse(localStorage.getItem(LOOK_KEY)) || {};
    Object.keys(LOOKS).forEach(function (k) {
      if (LOOKS[k].some(function (o) { return o[0] === savedLook[k]; })) look[k] = savedLook[k];
    });
    if (Array.isArray(savedLook.hide)) look.hide = savedLook.hide.filter(function (k) { return HIDES.some(function (h) { return h[0] === k; }); });
  } catch (e) {}
  function saveLook() { try { localStorage.setItem(LOOK_KEY, JSON.stringify(look)); } catch (err) {} }

  function applyLook() {
    var root = document.documentElement;
    root.setAttribute("data-palette", look.palette);
    root.setAttribute("data-style", look.style);
    root.setAttribute("data-hide", look.hide.join(" "));
    if (look.mode === "auto") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", look.mode);
    var meta = document.querySelector('meta[name="theme-color"]');
    LOOKS.palette.forEach(function (o) { if (o[0] === look.palette && meta) meta.content = o[2]; });
  }
  applyLook();

  function openLook() {
    function group(key, label) {
      return '<div class="fld"><span class="lab">' + label + '</span><div class="opts">' +
        LOOKS[key].map(function (o) {
          var on = look[key] === o[0];
          return '<button type="button" class="opt' + (on ? " on" : "") + '" aria-pressed="' + on + '" data-k="' + key + '" data-v="' + o[0] + '">' +
            (o[2] ? '<i class="swatch" style="background:' + o[2] + '"></i>' : "") + o[1] + '</button>';
        }).join("") + '</div></div>';
    }
    openSheet('<h2>Settings</h2>' + '<div class="fld"><span class="lab">Show on tasks</span><p class="hint">Turn off anything you already know and would rather not be reminded of. It stays saved, just hidden.</p>' +
      HIDES.map(function (h) {
        return '<label class="chk"><input type="checkbox" data-hide="' + h[0] + '"' + (look.hide.indexOf(h[0]) < 0 ? " checked" : "") + '> ' + h[1] + '</label>';
      }).join("") + '</div>' +
'<div class="fld"><span class="lab">Notifications</span>' +
      '<label class="chk"><input type="checkbox" data-notify' + (noteOn() ? " checked" : "") + (noteSupported() ? "" : " disabled") + '> Notify me when a do-by time arrives</label>' +
      '<p class="hint" id="nHint">' + (noteSupported()
        ? "Works while the app is open or running in the background. A phone that has fully closed the app may stay quiet until you open it."
        : "This browser can\u2019t show notifications. On iPhone, add the app to your Home Screen first.") + '</p></div>' +
      group("mode", "Appearance") + group("palette", "Palette") + group("style", "Style") +
      '<div class="sheetActions"><button type="button" class="btn primary" id="lookDone">Done</button></div>',
      function (panel) {
        panel.onclick = function (e) {
          var b = e.target.closest("[data-k]");
          if (!b) return;
          var k = b.getAttribute("data-k");
          look[k] = b.getAttribute("data-v");
          applyLook();
          saveLook();
          panel.querySelectorAll('[data-k="' + k + '"]').forEach(function (x) {
            x.classList.toggle("on", x === b);
            x.setAttribute("aria-pressed", x === b);
          });
        };
        panel.onchange = function (e) {
          if (e.target.hasAttribute("data-notify")) {
            var box = e.target, hint = $("nHint");
            var on = function () {
              try { localStorage.setItem(NOTE_KEY, "1"); } catch (err) {}
              markDueSeen();
              showNote("Notifications are on", "You\u2019ll get a nudge when a do-by time arrives.", "welcome");
            };
            if (!box.checked) { try { localStorage.removeItem(NOTE_KEY); } catch (err) {} return; }
            if (Notification.permission === "granted") { on(); return; }
            Notification.requestPermission().then(function (p) {
              if (p === "granted") on();
              else {
                box.checked = false;
                hint.textContent = p === "denied" ? "Notifications are blocked. Allow them for this app in your browser or phone settings, then try again." : "Permission wasn\u2019t granted.";
              }
            });
            return;
          }
          var c = e.target.closest("[data-hide]");
          if (!c) return;
          var k = c.getAttribute("data-hide");
          look.hide = look.hide.filter(function (x) { return x !== k; });
          if (!c.checked) look.hide.push(k);
          applyLook(); saveLook();
        };
        $("lookDone").onclick = closeOverlay;
      });
  }

  // ---------- Backup ----------
  function blobToDataURL(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
      r.readAsDataURL(blob);
    });
  }
  function dataURLToBlob(url) {
    var i = url.indexOf(","), head = url.slice(0, i), body = url.slice(i + 1);
    var mime = (/data:([^;,]+)/.exec(head) || [])[1] || "application/octet-stream";
    var bin = atob(body), arr = new Uint8Array(bin.length);
    for (var k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
    return new Blob([arr], { type: mime });
  }
  function exportBackup() {
    var ids = Object.keys(usedMedia()).filter(function (id) { return mediaMap[id]; });
    toast("Preparing backup (" + ids.length + " photos)...");
    var parts = ['{"app":"snaplist","version":2,"exported":' + Date.now() +
      ',"state":' + JSON.stringify(state) + ',"settings":' + JSON.stringify(settings) + ',"media":{'];
    var chain = Promise.resolve();
    ids.forEach(function (id, n) {
      chain = chain.then(function () {
        return blobToDataURL(mediaMap[id].blob).then(function (data) {
          parts.push((n ? "," : "") + JSON.stringify(id) + ':{"kind":' + JSON.stringify(mediaMap[id].kind) + ',"data":' + JSON.stringify(data) + '}');
        });
      });
    });
    chain.then(function () {
      parts.push("}}");
      var blob = new Blob(parts, { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "snaplist-backup-" + new Date().toLocaleDateString("en-CA") + ".json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
      toast("Backup saved to your downloads.");
    }).catch(function () { toast("Couldn't make the backup."); });
  }
  function importBackup(file) {
    var rd = new FileReader();
    rd.onload = function () {
      var obj;
      try { obj = JSON.parse(rd.result); } catch (e) { toast("That file is not a valid backup."); return; }
      if (!obj || !obj.state || !Array.isArray(obj.state.tasks)) { toast("That file is not a valid backup."); return; }
      var media = (obj.media && typeof obj.media === "object") ? obj.media : {};
      var n = obj.state.tasks.filter(function (t) { return !t.parent; }).length;
      if (!confirm("Replace everything on this device with this backup (" + n + " tasks, " + Object.keys(media).length + " photos)?")) return;
      try {
        var map = {};
        Object.keys(media).forEach(function (id) {
          var m = media[id];
          if (m && typeof m.data === "string") map[id] = { blob: dataURLToBlob(m.data), kind: m.kind === "video" ? "video" : "image" };
        });
        Object.keys(urlMap).forEach(function (k) { try { URL.revokeObjectURL(urlMap[k]); } catch (e) {} });
        urlMap = {};
        mediaMap = map;
        idbClear();
        Object.keys(map).forEach(function (id) { idbPut(id, map[id]); });
        state = migrate({ tasks: obj.state.tasks, tags: obj.state.tags, schedules: obj.state.schedules });
        if (obj.settings && typeof obj.settings === "object") {
          try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(obj.settings)); } catch (e) {}
          settings = loadSettings();
        }
        undoStack = [];
        expanded = {};
        save();
        render();
        toast("Backup restored.");
      } catch (e) { toast("Couldn't read that backup."); }
    };
    rd.readAsText(file);
  }

  // ---------- Pick one for me ----------
  function pickOne() {
    var tops = visibleTops();
    if (!tops.length) { toast("Nothing to pick from."); return; }
    var late = tops.filter(function (t) { return overdueMs(t) > 0; });
    var pool = late.length ? late : tops;
    var t = pool[Math.floor(Math.random() * pool.length)];
    if (settings.view !== "large") expanded[t.id] = true;
    render();
    var el = document.querySelector('[data-tid="' + t.id + '"]');
    if (el) {
      if (el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("pulse");
      setTimeout(function () { el.classList.remove("pulse"); }, 2000);
    }
    toast("Do this one.");
    if (!focus || !focus.start) { focus = { id: t.id, start: 0 }; renderFocus(); }
  }

  // ---------- Drag to reorder (Manual sort) ----------
  function placeGhost() {
    drag.ghost.style.left = (drag.x - 56) + "px";
    drag.ghost.style.top = (drag.y - 42) + "px";
  }
  function reorderAt(x, y) {
    var el = document.elementFromPoint(x, y);
    var over = (el && el.closest) ? el.closest("#view > .task[data-tid]") : null;
    if (!over || over === drag.card) return;
    var r = over.getBoundingClientRect();
    var after = settings.view === "small" ? (x > r.left + r.width / 2) : (y > r.top + r.height / 2);
    over.parentNode.insertBefore(drag.card, after ? over.nextSibling : over);
  }
  function dragLoop() {
    if (!drag) return;
    var h = window.innerHeight, sp = 0;
    if (drag.y < 150) sp = -Math.min(24, Math.ceil((150 - drag.y) / 5));
    else if (drag.y > h - 110) sp = Math.min(24, Math.ceil((drag.y - (h - 110)) / 5));
    if (sp) { window.scrollBy(0, sp); reorderAt(drag.x, drag.y); }
    drag.raf = requestAnimationFrame(dragLoop);
  }
  function onDragMove(e) {
    if (!drag) return;
    e.preventDefault();
    drag.x = e.clientX; drag.y = e.clientY;
    placeGhost();
    reorderAt(drag.x, drag.y);
  }
  function onDragUp() { finishDrag(true); }
  function onDragCancel() { finishDrag(false); }
  function startDrag(card, e) {
    var ghost = document.createElement("div");
    ghost.className = "ghost";
    var img = card.querySelector("img");
    ghost.innerHTML = img ? '<img src="' + img.src + '" alt="">' : "";
    document.body.appendChild(ghost);
    drag = { card: card, ghost: ghost, x: e.clientX, y: e.clientY, raf: 0 };
    placeGhost();
    card.classList.add("dragging");
    document.body.classList.add("dragging-now");
    // Squash tall cards while dragging so a long list fits on screen; keep the held card where it was.
    var before = card.getBoundingClientRect().top;
    $("view").classList.add("reordering");
    var after = card.getBoundingClientRect().top;
    if (after !== before) window.scrollBy(0, after - before);
    document.addEventListener("pointermove", onDragMove, { passive: false });
    document.addEventListener("pointerup", onDragUp);
    document.addEventListener("pointercancel", onDragCancel);
    drag.raf = requestAnimationFrame(dragLoop);
  }
  function finishDrag(commit) {
    var d = drag;
    if (!d) return;
    drag = null;
    document.removeEventListener("pointermove", onDragMove);
    document.removeEventListener("pointerup", onDragUp);
    document.removeEventListener("pointercancel", onDragCancel);
    cancelAnimationFrame(d.raf);
    if (d.ghost.parentNode) d.ghost.parentNode.removeChild(d.ghost);
    document.body.classList.remove("dragging-now");
    $("view").classList.remove("reordering");
    d.card.classList.remove("dragging");
    if (!commit) { render(); return; }
    var ids = [].slice.call(document.querySelectorAll("#view > .task[data-tid]")).map(function (el) { return el.getAttribute("data-tid"); });
    var done = mutate("Reorder", function () { return applyManualOrder(ids) ? "Order saved." : false; });
    if (!done) render();
  }
  document.addEventListener("pointerdown", function (e) {
    var g = e.target.closest ? e.target.closest(".grip") : null;
    if (!g || drag || settings.sort !== "manual" || tab !== "todo") return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    var card = g.closest(".task[data-tid]");
    if (!card) return;
    e.preventDefault();
    startDrag(card, e);
  });

  // ---------- Events ----------
  $("tabs").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-tab]");
    if (!b) return;
    tab = b.getAttribute("data-tab");
    render();
    window.scrollTo(0, 0);
  });
  $("fab").addEventListener("click", function () { ask("new", null); });
  $("pickBtn").addEventListener("click", pickOne);
  $("undoBtn").addEventListener("click", undo);
  $("menuBtn").addEventListener("click", openMenu);
  $("q").addEventListener("input", function (e) { query = e.target.value.trim(); render(); });
  $("toastUndo").addEventListener("click", undo);
  $("picIn").addEventListener("change", function (e) { onPicked(e.target, "image"); });
  $("importIn").addEventListener("change", function (e) {
    var f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (f) importBackup(f);
  });

  $("toolbar").addEventListener("change", function (e) {
    if (e.target.id !== "sortSel") return;
    var prev = settings.sort, next = e.target.value;
    if (next === "manual" && !settings.manualInit) initManual(prev);
    settings.sort = next;
    saveSettings();
    render();
  });
  $("toolbar").addEventListener("click", function (e) {
    var b;
    if ((b = e.target.closest("#dirBtn"))) {
      settings.rev[settings.sort] = !settings.rev[settings.sort];
      saveSettings(); render();
    } else if ((b = e.target.closest("[data-vm]"))) {
      settings.view = b.getAttribute("data-vm");
      expanded = {};
      saveSettings(); render();
    } else if ((b = e.target.closest("[data-tagf]"))) {
      settings.tag = b.getAttribute("data-tagf") || null;
      saveSettings(); render();
    }
  });

  document.addEventListener("click", function (e) {
    if (e.target.id === "viewer" || e.target.closest("#vClose")) { closeOverlay(); return; }
    if (e.target.closest("#sheet .scrim")) { closeOverlay(); return; }
    if (!e.target.closest("#view")) return;
    if (e.target.closest(".grip")) return;

    var vw = e.target.closest("[data-view]");
    if (vw) { openViewer(vw.getAttribute("data-view")); return; }

    var b = e.target.closest("button[data-act]");
    if (!b) {
      // A tap on a collapsed card opens it up to full size.
      var card = e.target.closest("[data-collapsed]");
      if (card) {
        var cid = card.getAttribute("data-tid");
        expanded[cid] = true;
        render();
        var el = document.querySelector('[data-tid="' + cid + '"]');
        if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    var act = b.getAttribute("data-act"), id = b.getAttribute("data-id");
    var t = find(id);
    if (!t) return;

    if (act === "start") { openTimerSheet(id); return; }
    if (act === "done") {
      if (t.done) return;
      if (openKids(t.id) > 0) {
        toast("Finish the subtasks first.");
        if (b.closest("[data-collapsed]")) { expanded[t.id] = true; render(); }
        return;
      }
      ask("done", t.id);
    } else if (act === "step") {
      if (t.done) return;
      ask("step", t.id);
    } else if (act === "sub") {
      if (t.done || t.parent) return;
      ask("sub", t.id);
    } else if (act === "edit") {
      openDetails(t.id);
    } else if (act === "collapse") {
      delete expanded[t.id];
      render();
    } else if (act === "del") {
      var rm = {};
      rm[t.id] = true;
      descendants(t.id).forEach(function (x) { rm[x.id] = true; });
      mutate("Delete task", function () {
        stopFocusFor(t.id, false);
        state.tasks = state.tasks.filter(function (x) { return !rm[x.id]; });
        return "Deleted.";
      });
    }
  });

  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeOverlay(); });
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) return;
    if (runSchedules()) save();
    if (!drag) render();
  });

  // Once a minute: let repeating tasks appear, retire old undo history, and refresh when something turns overdue.
  function tick() {
    var changed = runSchedules();
    if (changed) save();
    notifyDue();
    var cutoff = Date.now() - UNDO_KEEP_MS, had = undoStack.length;
    undoStack = undoStack.filter(function (e) { return e.t >= cutoff; });
    if (had && !undoStack.length) gcMedia();
    if ((changed || overdueSig() !== lastSig) && !drag && ovl !== "sheet") render();
    else updateUndoBtn();
  }

  // ---------- Boot ----------
  try {
    if (runSchedules()) save();
    render();
    window.__snapBoot && (window.__snapBoot.ready = true);
    var rescue = document.getElementById("snapRescue");
    if (rescue) rescue.remove();
  } catch (e) {
    if (window.__snapShowRescue) window.__snapShowRescue();
  }
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
  // Photos load separately, so a slow or stuck database never blocks the app. Retry if it stalls.
  function loadMedia(tries) {
    var done = false;
    var timer = setTimeout(function () { if (!done && tries < 3) loadMedia(tries + 1); }, 8000);
    openDB().then(function (d) {
      db = d;
      return idbLoadAll();
    }).then(function (stored) {
      if (done) return;
      done = true; clearTimeout(timer);
      Object.keys(stored).forEach(function (k) { if (!mediaMap[k]) mediaMap[k] = stored[k]; });
      gcMedia();
      render();
    }).catch(function () {});
  }
  loadMedia(0);
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) return;
    openDB().then(function (d) { if (d) { var old = db; db = d; try { if (old) old.close(); } catch (e) {} } });
  });
  setInterval(tick, 60000);

  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(function () {});
  }
})();
