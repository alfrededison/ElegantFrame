/*
 * Wallpapers kept on the TV (IndexedDB), so the app opens with a photo and changes it without the network.
 *
 *   load(url, cb)              cb(src, fromCache): a blob: URL, or the url itself when it cannot be kept
 *   warm(url)                  fetch ahead
 *   done(src)                  give back a blob: URL made here; every src handed out ends with this
 *   thumb(url, cb, wanted)     the 408×230 copy for the gallery, cb(src | null). wanted() false: the tile has
 *                              scrolled away, others go first
 *   thumbsFor(urls)            the current family photos: drops copies of deleted ones, makes the missing ones
 *
 * At most MAX photos, the least recently used go first. Copies of "idb:<id>" photos are stored (an id is never
 * reused); those of the app's own files live in memory only, since an update may replace a file under its name.
 */
(function (root) {
  'use strict';

  var DB = 'elegantframe-img', STORE = 'img', MAX = 30;
  var THUMB_DB = 'elegantframe-thumb', THUMB_STORE = 'thumb';
  var THUMB_W = 408, THUMB_H = 230;   // .glImg in gallery.css
  var THUMB_MEM = 120;                // copies held in memory only (app files): ~30 KB each
  var THUMB_GAP_MS = 50;              // between two copies being made: keys and frames come first
  var THUMB_REST_MS = 250;            // …and between two that nobody is looking at (made ahead, or scrolled away)
  var THUMB_STUCK_MS = 20000;         // a photo that has not loaded by now is given up

  function isRemote(url) { return /^https?:/.test(url); }
  function isStored(url) { return /^idb:/.test(url); }

  /** open(cb) for one database with one object store: cb(db | null), opened once. */
  function opener(name, store) {
    var db = null, failed = false, waiting = [];
    return function (cb) {
      if (db || failed) return cb(db);
      waiting.push(cb);
      if (waiting.length > 1) return;
      function flush(d) { var w = waiting; waiting = []; w.forEach(function (f) { f(d); }); }
      try {
        var req = root.indexedDB.open(name, 1);
        req.onupgradeneeded = function () { req.result.createObjectStore(store); };
        req.onsuccess = function () { db = req.result; flush(db); };
        req.onerror = req.onblocked = function () { failed = true; flush(null); };
      } catch (e) { failed = true; flush(null); }
    };
  }

  var open = opener(DB, STORE), openThumbs = opener(THUMB_DB, THUMB_STORE);

  function get(url, cb) {
    open(function (d) {
      if (!d) return cb(null);
      try {
        var r = d.transaction(STORE).objectStore(STORE).get(url);
        r.onsuccess = function () { cb(r.result && r.result.blob ? r.result : null); };
        r.onerror = function () { cb(null); };
      } catch (e) { cb(null); }
    });
  }

  function put(url, blob) {
    open(function (d) {
      if (!d) return;
      try {
        var tx = d.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put({ blob: blob, at: Date.now() }, url);
        tx.oncomplete = prune;
      } catch (e) { /* storage full: the photo is simply loaded from the network next time */ }
    });
  }

  /** A photo just used moves to the front of the queue. */
  function touch(url, entry) {
    open(function (d) {
      if (!d) return;
      try { d.transaction(STORE, 'readwrite').objectStore(STORE).put({ blob: entry.blob, at: Date.now() }, url); } catch (e) { /* fine */ }
    });
  }

  /** Keep the MAX most recently used photos. */
  function prune() {
    open(function (d) {
      if (!d) return;
      try {
        var all = [], store = d.transaction(STORE, 'readwrite').objectStore(STORE);
        store.openCursor().onsuccess = function (ev) {
          var c = ev.target.result;
          if (c) { all.push({ key: c.key, at: c.value.at || 0 }); return c.continue(); }
          all.sort(function (a, b) { return b.at - a.at; });
          all.slice(MAX).forEach(function (x) { store.delete(x.key); });
        };
      } catch (e) { /* nothing to prune */ }
    });
  }

  function download(url, cb) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', Platform.isTV ? url : '/proxy?u=' + encodeURIComponent(url));
    xhr.responseType = 'blob';
    xhr.timeout = 30000;
    xhr.onload = function () {
      var b = xhr.response;
      cb(xhr.status === 200 && b && b.size > 10000 && /^image\//.test(b.type || 'image/') ? b : null);
    };
    xhr.onerror = xhr.ontimeout = function () { cb(null); };
    xhr.send();
  }

  // The photo that was up last time: its read from IndexedDB starts now, while the rest of the page loads.
  var early = null;
  try {
    var last = JSON.parse(root.localStorage.getItem('elegantframe.wall') || 'null');
    if (last && isRemote(last.url)) {
      var e = early = { url: last.url, hit: undefined, waiting: [] };
      get(last.url, function (hit) {
        e.hit = hit;
        e.waiting.forEach(function (f) { f(hit); });
        e.waiting = [];
      });
    }
  } catch (e) { /* no storage */ }

  function cached(url, cb) {
    if (early && early.url === url) {
      var e = early;
      early = null;   // once: later reads go to the database
      if (e.hit !== undefined) return cb(e.hit);
      return e.waiting.push(cb);
    }
    get(url, cb);
  }

  var mine = {};   // blob URLs made here (the family photos' URLs belong to Profile and are kept)

  function load(url, cb) {
    if (/^idb:/.test(url) && root.Profile) return Profile.photoUrl(url, function (u) { cb(u || url, false); });
    if (!isRemote(url)) return cb(url, false);
    cached(url, function (hit) {
      if (hit) { touch(url, hit); return cb(own(URL.createObjectURL(hit.blob)), true); }
      download(url, function (blob) {
        if (!blob) return cb(url, false);
        put(url, blob);
        cb(own(URL.createObjectURL(blob)), true);
      });
    });
  }

  function warm(url) {
    if (!isRemote(url)) return;
    get(url, function (hit) {
      if (!hit) download(url, function (blob) { if (blob) put(url, blob); });
    });
  }

  function own(u) { mine[u] = true; return u; }

  function done(src) { if (mine[src]) { delete mine[src]; URL.revokeObjectURL(src); } }

  // ---- tile-sized copies for the gallery -----------------------------------------------------------

  var mem = {}, memKeys = [];   // url → Blob: app files for this run, and "idb:" copies until they are in the database
  var jobs = [], asked = {}, making = false;   // asked: url → [{cb, wanted}], whoever waits for a copy
  var restTimer = null, longRest = false;      // the pause before the next copy; long when nobody is looking

  function memPut(url, blob) {
    if (!mem[url]) memKeys.push(url);
    mem[url] = blob;
    while (memKeys.length > THUMB_MEM) delete mem[memKeys.shift()];
  }

  function memDrop(url) {
    if (!mem[url]) return;
    delete mem[url];
    memKeys.splice(memKeys.indexOf(url), 1);
  }

  /** The copy on hand: cb(Blob | null). */
  function thumbGet(url, cb) {
    if (mem[url]) return cb(mem[url]);
    if (!isStored(url)) return cb(null);
    openThumbs(function (d) {
      if (!d) return cb(null);
      try {
        var r = d.transaction(THUMB_STORE).objectStore(THUMB_STORE).get(url);
        r.onsuccess = function () { cb(r.result && r.result.size ? r.result : null); };
        r.onerror = function () { cb(null); };
      } catch (e) { cb(null); }
    });
  }

  /** In memory at once (the next question finds it), and out of memory again once the database has it. */
  function thumbPut(url, blob) {
    memPut(url, blob);
    if (!isStored(url)) return;
    openThumbs(function (d) {
      if (!d) return;   // no database: the copy lives as long as the app runs
      try {
        var tx = d.transaction(THUMB_STORE, 'readwrite');
        tx.objectStore(THUMB_STORE).put(blob, url);
        tx.oncomplete = function () { memDrop(url); };
      } catch (e) { /* storage full: as above */ }
    });
  }

  /** A picture or a bitmap of w × h, cover-cropped into THUMB_W × THUMB_H, as a JPEG: cb(Blob | null). */
  function shrink(source, w, h, cb) {
    if (!(w > 0 && h > 0)) return cb(null);
    var canvas = null, s = Math.max(THUMB_W / w, THUMB_H / h);
    function end(blob) {
      canvas.width = canvas.height = 0;   // its pixels go now, not when the collector gets to it
      cb(blob && blob.size ? blob : null);
    }
    try {
      canvas = document.createElement('canvas');
      canvas.width = THUMB_W;
      canvas.height = THUMB_H;
      var g = canvas.getContext('2d');
      g.imageSmoothingQuality = 'high';   // a fifth of the size: plain bilinear would leave jagged edges
      g.drawImage(source, (w - THUMB_W / s) / 2, (h - THUMB_H / s) / 2, THUMB_W / s, THUMB_H / s, 0, 0, THUMB_W, THUMB_H);
    } catch (e) { return canvas ? end(null) : cb(null); }
    try { canvas.toBlob(end, 'image/jpeg', 0.85); } catch (e) { end(null); }   // (a tainted canvas throws here)
  }

  /** Where a photo that is on the TV loads from: cb(src | null). "idb:<id>" is Profile's; anything else is a file. */
  function localSrc(url, cb) {
    if (!isStored(url)) return cb(url);
    if (root.Profile) Profile.photoUrl(url, cb); else cb(null);
  }

  /** The photo's bytes: cb(Blob | null). A remote photo from the wallpaper cache when it is there. */
  function photoBlob(url, cb) {
    if (isRemote(url)) return get(url, function (hit) { if (hit) cb(hit.blob); else download(url, cb); });
    localSrc(url, function (src) {
      var answered = false;
      function answer(blob) { if (!answered) { answered = true; cb(blob); } }
      if (!src) return answer(null);
      try {
        var xhr = new XMLHttpRequest();
        xhr.open('GET', src);
        xhr.responseType = 'blob';
        xhr.timeout = THUMB_STUCK_MS;
        xhr.onload = function () {
          var b = xhr.response;   // status 0: a file of the app on the TV (file:)
          answer((xhr.status === 200 || xhr.status === 0) && b && b.size ? b : null);
        };
        xhr.onerror = xhr.ontimeout = function () { answer(null); };
        xhr.send();
      } catch (e) { answer(null); }
    });
  }

  /** The copy by way of an <img>, for a photo whose bytes cannot be read: end(Blob | null). */
  function viaImage(url, alive, end) {
    localSrc(url, function (src) {
      if (!alive()) return;
      if (!src) return end(null);
      var img = new Image();
      function finish(blob) {
        img.onload = img.onerror = null;
        img.src = '';
        end(blob);
      }
      function draw() { if (alive()) shrink(img, img.naturalWidth, img.naturalHeight, finish); else finish(null); }
      img.onerror = function () { finish(null); };
      img.onload = function () { if (img.decode) img.decode().then(draw, draw); else draw(); };   // decoded off the main thread
      img.src = src;
    });
  }

  /**
   * cb(Blob | null). Decoded through createImageBitmap, not an <img>: the browser keeps what an <img> decoded as
   * long as it likes (30 full-HD photos: +400 MB), a bitmap is freed by close() (+6 MB).
   */
  function makeThumb(url, cb) {
    var over = false, timer = setTimeout(function () { end(null); }, THUMB_STUCK_MS);
    function end(blob) {
      if (over) return;
      over = true;
      clearTimeout(timer);
      cb(blob);
    }
    function alive() { return !over; }
    /** The bytes cannot be read, or this browser makes no bitmaps. (A remote photo that did not download: no copy.) */
    function otherWay() { if (isRemote(url)) end(null); else viaImage(url, alive, end); }

    if (!root.createImageBitmap) return otherWay();
    photoBlob(url, function (blob) {
      if (over) return;
      if (!blob) return otherWay();
      var made;
      try { made = root.createImageBitmap(blob); } catch (e) { return otherWay(); }
      made.then(function (bitmap) {
        if (over) return bitmap.close();
        shrink(bitmap, bitmap.width, bitmap.height, function (small) {
          bitmap.close();
          end(small);
        });
      }, function () { end(null); });   // not a picture
    });
  }

  /** Is a tile on screen waiting for this photo's copy? */
  function wanted(url) {
    return asked[url].some(function (w) { return !w.wanted || w.wanted(); });
  }

  function anyWanted() { return jobs.some(wanted); }

  /** One copy at a time; tiles on screen first. */
  function pump() {
    if (making || !jobs.length) return;
    making = true;
    var at = 0;
    for (var i = 0; i < jobs.length; i++) if (wanted(jobs[i])) { at = i; break; }
    var url = jobs.splice(at, 1)[0];
    makeThumb(url, function (blob) {
      var waiting = asked[url];
      delete asked[url];
      if (blob) thumbPut(url, blob);
      waiting.forEach(function (w) { w.cb(blob); });
      longRest = !anyWanted();
      restTimer = setTimeout(next, longRest ? THUMB_REST_MS : THUMB_GAP_MS);
    });
  }

  function next() {
    clearTimeout(restTimer);
    restTimer = null;
    making = false;
    pump();
  }

  /** cb(Blob | null): the copy on hand, or one made now. isWanted() false: nobody is looking at it (any more). */
  function thumbBlob(url, cb, isWanted) {
    thumbGet(url, function (blob) {
      if (blob) return cb(blob);
      var w = { cb: cb, wanted: isWanted };
      if (asked[url]) asked[url].push(w);
      else { asked[url] = [w]; jobs.push(url); }
      // Someone is looking: the long rest between two copies made ahead ends here.
      if (restTimer && longRest && wanted(url)) next(); else pump();
    });
  }

  function thumb(url, cb, isWanted) {
    thumbBlob(url, function (blob) { cb(blob ? own(URL.createObjectURL(blob)) : null); }, isWanted);
  }

  function never() { return false; }

  function thumbsFor(urls) {
    var want = {};
    urls.forEach(function (u) { if (isStored(u)) want[u] = true; });
    memKeys.slice().forEach(function (u) { if (isStored(u) && !want[u]) memDrop(u); });
    openThumbs(function (d) {
      var have = {};
      function warmMissing() { Object.keys(want).forEach(function (u) { if (!have[u] && !asked[u]) thumbBlob(u, function () {}, never); }); }
      if (!d) return warmMissing();
      try {
        var store = d.transaction(THUMB_STORE, 'readwrite').objectStore(THUMB_STORE);
        (store.openKeyCursor || store.openCursor).call(store).onsuccess = function (ev) {
          var c = ev.target.result;
          if (!c) return warmMissing();
          if (want[c.key]) have[c.key] = true; else store.delete(c.key);
          c.continue();
        };
      } catch (e) { warmMissing(); }
    });
  }

  root.ImageCache = { load: load, warm: warm, done: done, thumb: thumb, thumbsFor: thumbsFor };
})(this);
