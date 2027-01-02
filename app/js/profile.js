/*
 * What a household sets from a phone: city, birthdays, web sites, family photos, themes of its own; and the backup file of the
 * whole configuration (everything but the photos), which the phone downloads and sends back.
 *
 * The phone's page → the watch service (kept in memory) → sync() fetches and stores it here: city, birthdays and sites in
 * localStorage (elegantframe.profile), photos in IndexedDB (elegantframe-photos, addressed as "idb:<id>"), themes with
 * their small pictures in localStorage (elegantframe.themes: index.html needs them before the first frame). It is then
 * laid over CONFIG. The service drops nothing until it is told "stored" (ack).
 *
 * Everything is checked when it arrives and again when it is read back: a place is {name, latitude, longitude}, a
 * birthday {name, day, month, lunar}, a site {name, url, added}, a theme what CustomTheme.clean() makes of it; anything else is left out.
 */
(function (root) {
  'use strict';

  var C = root.CONFIG, KEY = 'profile', THEMES_KEY = 'themes', SERVICE = 'http://127.0.0.1:8702';
  var store = root.Platform && Platform.store;
  var NAME_MAX = 60, PERSON_MAX = 40, BIRTHDAYS_MAX = 30;
  var SITES_MAX = 20, URL_MAX = 400;   // on the Home row a site goes by its address, which must fit in TEXT_MAX
  var SITE = /^https?:\/\/[^\s\/?#\\]+([\/?#]\S*)?$/i;
  var TEXT_MAX = 500, HOME_MAX = 7;
  var RELOAD_MS = 2000;  // after a restore: long enough to read what the screen says about it
  var PHOTOS_MAX = 60;   // phone photos kept on the TV; past that the oldest make room

  // ---- only what the screens can show is kept --------------------------------------------------

  function text(v, max) { return typeof v === 'string' ? v.trim().slice(0, max).trim() : ''; }

  function whole(v, low, high) { return typeof v === 'number' && Math.floor(v) === v && v >= low && v <= high; }

  /** {name, latitude, longitude, timezone}, or null when it is not a place on the map. */
  function cleanLocation(l) {
    if (!l || typeof l !== 'object') return null;
    var name = text(l.name, NAME_MAX), lat = l.latitude, lon = l.longitude;
    if (!name || typeof lat !== 'number' || typeof lon !== 'number') return null;
    if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) return null;   // NaN fails here too
    var zone = typeof l.timezone === 'string' && /^[A-Za-z0-9_+\-\/]{1,64}$/.test(l.timezone) ? l.timezone : 'auto';
    return { name: name, latitude: lat, longitude: lon, timezone: zone };
  }

  /** The entries that are a birthday, as new objects with those four fields only; at most BIRTHDAYS_MAX. */
  function cleanBirthdays(list) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length && out.length < BIRTHDAYS_MAX; i++) {
      var b = list[i], name = b && typeof b === 'object' ? text(b.name, PERSON_MAX) : '';
      if (name && whole(b.day, 1, 31) && whole(b.month, 1, 12)) {
        out.push({ name: name, day: b.day, month: b.month, lunar: b.lunar === true });
      }
    }
    return out;
  }

  /** The entries that are a web site, each address once; at most SITES_MAX. added: epoch ms, 0 when it is not said. */
  function cleanSites(list) {
    var out = [], seen = {};
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length && out.length < SITES_MAX; i++) {
      var s = list[i], name = s && typeof s === 'object' ? text(s.name, PERSON_MAX) : '';
      if (!name || typeof s.url !== 'string' || s.url.length > URL_MAX || !SITE.test(s.url) || seen['u ' + s.url]) continue;
      seen['u ' + s.url] = true;
      out.push({ name: name, url: s.url, added: whole(s.added, 1, 1e14) ? s.added : 0 });
    }
    return out;
  }

  /**
   * The phone's list in the place of ours. A site that was there keeps its date, a new one is from now. was: the address
   * it had until the phone changed it; it is the same site then, also on the Home row, which knows it by its address.
   */
  function keepSites(list) {
    var dates = {}, was = {}, moves = {}, moved = false;
    (p.sites || cleanSites(C && C.sites)).forEach(function (s) { dates['u ' + s.url] = s.added; });
    list.forEach(function (s) {
      if (s && typeof s.was === 'string' && s.was !== s.url && dates['u ' + s.was] !== undefined && !was['u ' + s.url]) was['u ' + s.url] = s.was;
    });
    p.sites = cleanSites(list).map(function (s) {
      var from = was['u ' + s.url], old = dates['u ' + (from || s.url)];
      if (from) { moves['web:' + from] = 'web:' + s.url; moved = true; }   // launcher.js, siteApps: the id of a site
      return { name: s.name, url: s.url, added: old === undefined ? Date.now() : old };
    });
    var home = moved ? cleanHome(store.get('home', null)) : null;
    if (!home) return;
    store.set('home', home.map(function (id) { return moves[id] || id; }).filter(function (id, i, all) { return all.indexOf(id) === i; }));
  }

  /** The stored profile, read back: a TV that once kept a malformed entry must not stay broken by it. */
  function cleanProfile(raw) {
    var out = { photos: [] };
    if (!raw || typeof raw !== 'object') return out;
    if (Array.isArray(raw.photos)) out.photos = raw.photos.filter(function (id) { return typeof id === 'string' && id !== ''; });
    if (cleanLocation(raw.location)) out.location = cleanLocation(raw.location);
    if (Array.isArray(raw.birthdays)) out.birthdays = cleanBirthdays(raw.birthdays);   // [] = the family has none
    if (Array.isArray(raw.sites)) out.sites = cleanSites(raw.sites);
    if (typeof raw.updated === 'number') out.updated = raw.updated;
    return out;
  }

  /** Of a settings object only what this version knows, each of the kind its default has. */
  function cleanSettings(raw) {
    var out = {}, defaults = (C && C.defaults) || {};
    if (!raw || typeof raw !== 'object') return out;
    Object.keys(defaults).forEach(function (k) {
      var v = raw[k];
      if (typeof v !== typeof defaults[k]) return;
      if (typeof v === 'number' ? whole(v, 0, 100000) : typeof v !== 'string' || v.length <= TEXT_MAX) out[k] = v;
    });
    return out;
  }

  /** The Home row's app ids, or null: then the row is the default one. */
  function cleanHome(ids) {
    if (!Array.isArray(ids)) return null;
    return ids.filter(function (id) { return typeof id === 'string' && id !== '' && id.length <= TEXT_MAX; }).slice(0, HOME_MAX);
  }

  var p = cleanProfile(store && store.get(KEY, null));

  // ---- apply to CONFIG, before the home screen reads it, and again when the phone sends something ----

  // What config.js gave, kept so that applying a second time starts from the same lists.
  var baseLocations = ((C && C.locations) || []).slice(), basePhotos = ((C && C.familyPhotos) || []).slice();

  function apply() {
    if (!C) return;
    if (p.location) {
      C.location = p.location;
      C.locations = [p.location].concat(baseLocations.filter(function (l) { return l.name !== p.location.name; }));
    }
    if (p.birthdays) C.birthdays = p.birthdays;
    if (p.sites) C.sites = p.sites;
    if (p.photos.length) {
      // Phone photos replace the sample pictures, and join any others listed in config.js.
      var own = basePhotos.filter(function (u) { return u.indexOf('img/sample/') === -1; });
      C.familyPhotos = own.concat(p.photos.map(function (id) { return 'idb:' + id; }));
    } else {
      C.familyPhotos = basePhotos.slice();   // every phone photo deleted: the config's own again
    }
  }
  apply();

  // ---- photos in IndexedDB ---------------------------------------------------------------------

  var db = null, dbWaiting = [], urls = {};

  /** cb(database | null). A failure is not remembered: the next call tries again. */
  function open(cb) {
    if (db) return cb(db);
    dbWaiting.push(cb);
    if (dbWaiting.length > 1) return;
    function flush(d) { var w = dbWaiting; dbWaiting = []; w.forEach(function (f) { f(d); }); }
    try {
      var req = root.indexedDB.open('elegantframe-photos', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('photos'); };
      req.onsuccess = function () {
        db = req.result;
        db.onclose = function () { db = null; };   // closed by the system: open it anew
        flush(db);
      };
      req.onerror = req.onblocked = function () { flush(null); };
    } catch (e) { flush(null); }
  }

  /** Why something was not stored, for /status (always in Vietnamese there). */
  function reason(error) {
    var name = error && error.name;
    return name === 'QuotaExceededError' ? 'TV hết chỗ (' + name + ')' : name ? String(name) : 'TV không nói lý do';
  }

  /** cb('') once the photo is on the disk, else cb(why not). A full disk may show only as 'abort', at commit. */
  function putPhoto(id, blob, done) {
    var told = false;
    function cb(why) { if (!told) { told = true; done(why); } }
    open(function (d) {
      if (!d) return cb('không mở được kho ảnh');
      try {
        var tx = d.transaction('photos', 'readwrite');
        tx.objectStore('photos').put(blob, id);
        tx.oncomplete = function () { cb(''); };
        // 'error' is the request's, and the transaction does not have it yet.
        tx.onerror = tx.onabort = function (e) { cb(reason((e && e.target && e.target.error) || tx.error)); };
      } catch (e) { cb(reason(e)); }
    });
  }

  function deletePhoto(id) {
    open(function (d) {
      if (!d) return;
      try { d.transaction('photos', 'readwrite').objectStore('photos').delete(id); } catch (e) { /* gone already */ }
    });
    if (urls[id]) { URL.revokeObjectURL(urls[id]); delete urls[id]; }
  }

  /** One photo ("idb:<id>") deleted on the TV. The phone's page shows how many are left. */
  function removePhoto(url) {
    var at = p.photos.indexOf(url.slice(4));
    if (at === -1) return;   // the phone has deleted it meanwhile
    deletePhoto(p.photos.splice(at, 1)[0]);
    save();
    apply();
    refreshState();
  }

  /** Blob URLs are made once per photo and kept: a family has a handful of photos. */
  function photoUrl(url, cb) {
    var m = /^idb:(.+)$/.exec(url || '');
    if (!m) return cb(url);
    var id = m[1];
    if (urls[id]) return cb(urls[id]);
    open(function (d) {
      if (!d) return cb(null);
      try {
        var r = d.transaction('photos').objectStore('photos').get(id);
        r.onsuccess = function () { cb(r.result ? (urls[id] = URL.createObjectURL(r.result)) : null); };
        r.onerror = function () { cb(null); };
      } catch (e) { cb(null); }
    });
  }

  // ---- talking to the background service --------------------------------------------------------

  function request(method, path, body, cb, timeoutMs) {
    if (!root.Platform || !Platform.isTV) return cb && cb(null);   // the preview has no service
    var xhr = new XMLHttpRequest();
    // The service answers /api/local/… only to the token this page sent it with its app-control messages.
    var key = path.indexOf('/api/local/') === 0 && Platform.serviceKey
      ? (path.indexOf('?') === -1 ? '?' : '&') + 'k=' + encodeURIComponent(Platform.serviceKey()) : '';
    xhr.open(method, SERVICE + path + key);
    xhr.timeout = timeoutMs || 8000;
    if (body !== undefined) xhr.setRequestHeader('Content-Type', typeof body === 'string' ? 'text/plain' : 'application/json');
    xhr.onload = function () { cb && cb(xhr.status === 200 ? xhr.responseText : null); };
    xhr.onerror = xhr.ontimeout = function () { cb && cb(null); };
    xhr.send(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body));
  }

  function pin() {
    var v = store.get('setupPin', null);
    if (!v) { v = String(100000 + randomBelow(900000)); store.set('setupPin', v); }
    return v;
  }

  /** The PIN is what keeps a neighbour on the Wi-Fi out of the setup page: from the system's generator where there is one. */
  function randomBelow(n) {
    try {
      var a = new Uint32Array(1);
      root.crypto.getRandomValues(a);
      return a[0] % n;
    } catch (e) { return Math.floor(Math.random() * n); }
  }

  // ---- themes of the family's own ---------------------------------------------------------------

  /** The list in the place of the one there is; false (and nothing changed) when the TV has no room for it. */
  function keepThemes(list) {
    var before = CustomTheme.all();
    if (store.set(THEMES_KEY, CustomTheme.use(list)) !== false) return true;
    CustomTheme.use(before);
    return false;
  }

  var THEMES_FULL = 'hết chỗ lưu cài đặt';

  /** A new one, or another version of the one with this id: '' when it is kept, else why not. */
  function putTheme(raw) {
    var theme = CustomTheme.clean(raw), list = CustomTheme.all().slice(), i;
    if (!theme || !theme.id) return 'chủ đề không hợp lệ';
    for (i = 0; i < list.length && list[i].id !== theme.id; i++) { /* where it is */ }
    if (i >= CustomTheme.MAX) return 'đã đủ ' + CustomTheme.MAX + ' chủ đề riêng';
    list[i] = theme;
    return keepThemes(list) ? '' : THEMES_FULL;
  }

  function dropTheme(id) {
    return keepThemes(CustomTheme.all().filter(function (theme) { return theme.id !== id; }));
  }

  /** What the backup file holds. Not the photos (too large) and not the PIN. null: never set here, so a restore leaves it. */
  function backup() {
    return { settings: cleanSettings(store.get('settings', null)), home: cleanHome(store.get('home', null)),
      location: p.location || null, birthdays: p.birthdays || null, sites: p.sites || null, themes: CustomTheme.all() };
  }

  /**
   * Puts a backup in the place of what is stored; what the file leaves out is at its default again. The photos stay,
   * and so do the family's own themes and sites when the file is from a version that had none. Null when it is not a backup, else
   * {themes: false when there was no room for its themes: those of the TV are still there}.
   */
  function restore(config) {
    if (!config || typeof config !== 'object' || !config.settings || typeof config.settings !== 'object') return null;
    var s = cleanSettings(config.settings), from = cleanProfile(config);
    // A family photo kept as wallpaper is not in the file: it may be gone from this TV.
    if (/^idb:/.test(s.wallpaperPin || '') && p.photos.indexOf(s.wallpaperPin.slice(4)) === -1) s.wallpaperPin = '';
    store.set('settings', s);
    // The live settings at once: a Core.save() while a photo behind this is being stored must not undo it.
    if (root.Core) Object.assign(Core.settings, C.defaults, s);
    store.set('home', cleanHome(config.home));
    var kept = { themes: !Array.isArray(config.themes) || keepThemes(config.themes) };
    if (from.location) p.location = from.location; else delete p.location;
    if (from.birthdays) p.birthdays = from.birthdays; else delete p.birthdays;
    if (from.sites) p.sites = from.sites;
    return kept;
  }

  function state() {
    return { location: C.location, birthdays: C.birthdays || [], sites: C.sites || [], photos: p.photos.length,
      version: root.Platform ? Platform.version() : '', config: backup() };
  }

  var told = null;   // the state the service was last given, as text; null: none yet

  function sendState(cb) {
    var now = state();
    told = JSON.stringify(now);
    request('POST', '/api/local/state', { pin: pin(), state: now }, function (answer) {
      if (answer === null) told = '';   // it did not arrive: any state is news
      if (cb) cb(answer);
    });
  }

  /** A setting changed on the TV since: the phone's backup must have it. */
  function refreshState() {
    if (told !== null && JSON.stringify(state()) !== told) sendState();
  }

  var setupPage = '';   // service/setup.html, read once: a file of this app does not change while it runs

  function readFile(url, cb) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url);
    xhr.onload = function () { cb(xhr.responseText || ''); };
    xhr.onerror = function () { cb(''); };
    xhr.send();
  }

  // What setup.html takes from the app: customtheme.js, and the stylesheets its preview of a theme is drawn with.
  var PART = /<script src="\.\.\/([\w\/.-]+)"><\/script>|<link class="tv" rel="stylesheet" media="not all" href="\.\.\/([\w\/.-]+)">/;

  /**
   * The service has one page to give, so those files are written into it. One that cannot be read leaves its tag: the
   * page goes out without it (setup.html does without), and is read again the next time.
   */
  function readSetupPage(cb) {
    if (setupPage) return cb(setupPage);
    readFile('service/setup.html', function (html) {
      var done = '', whole = true;
      (function next(rest) {
        var m = PART.exec(rest);
        if (!m) {
          if (whole) setupPage = done + rest;
          return cb(done + rest);
        }
        readFile(m[1] || m[2], function (text) {
          if (!text) whole = false;
          done += rest.slice(0, m.index) + (!text ? m[0] : m[1] ? '<script>' + text + '</script>'
            : '<style class="tv" media="not all">' + text + '</style>');
          next(rest.slice(m.index + m[0].length));
        });
      })(html);
    });
  }

  /**
   * Hands the setup page, the PIN and the current state to the service; cb(true) when it took both. The service
   * keeps neither across a restart. Off the TV nothing is sent and cb is not called.
   */
  function publish(cb) {
    if (!root.Platform || !Platform.isTV) return;
    var waiting = 2, ok = true;
    function done(answer) {
      if (answer === null) ok = false;
      if (--waiting === 0 && cb) cb(ok);
    }
    sendState(done);
    readSetupPage(function (html) {
      if (html) request('POST', '/api/local/page', html, done); else done(null);
    });
  }

  function dataUrlToBlob(url) {
    var m = typeof url === 'string' ? /^data:([^;,]+);base64,(.*)$/.exec(url) : null;
    if (!m) return null;
    try {
      var bin = atob(m[2]), arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: m[1] });
    } catch (e) { return null; }   // not base64 after all
  }

  function save() { p.updated = Date.now(); store.set(KEY, p); }

  /**
   * How it went, for /status: numbers and kinds only, as that page is open to everybody on the Wi-Fi. The screen says
   * no more than that something was not stored. why: {photos, theme}.
   */
  function report(what, lost, why) {
    var stored = [], not = [];
    if (what.restored) stored.push('cấu hình');
    if (what.city) stored.push('thành phố');
    if (what.birthdays) stored.push('sinh nhật');
    if (what.sites) stored.push('trang web');
    if (what.photos) stored.push(what.photos + ' ảnh');
    if (what.cleared) stored.push('xóa ảnh gia đình');
    if (what.theme) stored.push('chủ đề');
    if (what.themeGone) stored.push('xóa chủ đề');
    if (lost) not.push({ what: lost + ' ảnh', why: why.photos });
    if (what.themeLost) not.push({ what: 'chủ đề', why: why.theme });
    if (what.themesLeftOut) not.push({ what: 'chủ đề riêng trong file sao lưu', why: THEMES_FULL });
    return { stored: stored.join(', '), lost: not };
  }

  var syncing = false;                 // one batch at a time: storing photos takes a while, the poll comes every 20 s
  // What is stored already of what the service still holds: from which start of the service (run), everything up to
  // number upto, and later ones in done.
  var taken = { run: null, upto: 0, done: {} };
  // The photo the TV would not store, how often it was tried, and when that was last counted.
  var stuck = { run: null, seq: 0, tries: 0, at: 0 };
  // At least a minute, with a poll every 20 s. While a phone goes on sending there are more tries: those that follow
  // the last one sooner than PHOTO_TRY_MS do not count.
  var PHOTO_TRIES = 5, PHOTO_TRY_MS = 15000;

  function isStuck(run, seq) { return stuck.run === run && stuck.seq === seq; }
  function tryCounts() { return Math.abs(Date.now() - stuck.at) >= PHOTO_TRY_MS; }   // (abs: a clock that was set back)
  var restored = null;                 // {run, seq} of a backup taken from the inbox: the page loads again for it

  /**
   * Takes what the phone sent. When something arrived: cb(list of names, {city, birthdays, photos, cleared, sites?, lost?,
   * restored?, theme?, themeGone?, themeLost?}). A new city is first in CONFIG.locations: the caller sets
   * Core.settings.location = 0. theme: the id of a theme that came, to be put on; themeGone: one was deleted;
   * themeLost: one could not be kept.
   * After a backup (restored) the page is loaded again once the service has dropped it; before that it would be
   * restored a second time.
   * A photo the TV cannot store stays with the service and is given up after PHOTO_TRIES tries (lost).
   * Returns false when it did nothing, because an earlier call is still storing.
   */
  function sync(cb) {
    if (syncing) return false;
    syncing = true;
    request('GET', '/api/local/inbox', undefined, function (answer) {
      var box = null;
      try { box = JSON.parse(answer || 'null'); } catch (e) { /* nothing */ }
      if (!box || typeof box !== 'object') box = {};
      var all = Array.isArray(box.items) ? box.items : [];
      var known = box.run !== undefined && box.run === taken.run ? taken : { upto: 0, done: {} };
      // What is stored already comes again when its ack was lost, or behind a photo that is still waiting.
      var items = all.filter(function (it) {
        return !(it && typeof it.seq === 'number' && (it.seq <= known.upto || known.done[it.seq]));
      });
      function reload() {
        restored = null;
        setTimeout(function () { root.location.reload(); }, RELOAD_MS);
      }
      /**
       * "Stored up to here"; run, because the numbers mean nothing to a service that was started again since. how: the
       * report, when something was stored or lost just now.
       */
      function ack(upto, more, how) {
        if (typeof upto !== 'number') return;   // an answer without numbers: nothing to acknowledge
        request('POST', '/api/local/ack', { upto: upto, run: box.run, report: how }, function (ok) {
          if (ok === null) return;
          if (restored && (box.run !== restored.run || upto >= restored.seq)) reload();
          else if (more) sync(cb);
        });
      }
      if (!items.length) {
        syncing = false;
        if (typeof box.upto === 'number' && all.length) {
          taken = { run: box.run, upto: box.upto, done: {} };
          ack(box.upto, box.more);
        }
        // The service holds nothing any more: the ack did arrive, only its answer was lost.
        if (restored && Array.isArray(box.items) && !all.length) reload();
        if (box.ready === false) publish(); else if (box.ready) refreshState();
        return;
      }
      var got = [], what = { city: false, birthdays: false, photos: 0, cleared: false }, i = 0;
      var held = [], givingUp = false, lost = 0, why = { photos: '', theme: '' };

      function finish() {
        var upto = box.upto, done = {};
        if (held.length) {
          upto = held[0].seq - 1;
          var waiting = held.map(function (it) { return it.seq; });
          all.forEach(function (it) {
            if (it && typeof it.seq === 'number' && it.seq > upto && waiting.indexOf(it.seq) === -1) done[it.seq] = true;
          });
          if (!isStuck(box.run, held[0].seq)) stuck = { run: box.run, seq: held[0].seq, tries: 1, at: Date.now() };
          else if (tryCounts()) { stuck.tries++; stuck.at = Date.now(); }
        } else {
          stuck = { run: null, seq: 0, tries: 0, at: 0 };
        }
        if (typeof upto === 'number') taken = { run: box.run, upto: upto, done: done };
        syncing = false;
        if (held.length && !got.length && !lost && !what.themeLost) {   // nothing new: the photo is still waiting
          if (box.ready === false) publish();
          return;
        }
        while (p.photos.length > PHOTOS_MAX) deletePhoto(p.photos.shift());
        save();
        apply();
        publish();
        if (lost) what.lost = lost;
        // The screens hear of it first, in the order things arrived; a listener that throws does not cost the ack.
        try { if (cb) cb(got, what); } finally { ack(upto, !held.length && box.more, report(what, lost, why)); }
      }

      (function next() {
        if (i >= items.length) return finish();
        var it = items[i++];
        if (!it || typeof it !== 'object') return next();
        if (it.type === 'profile') {
          var d = it.data && typeof it.data === 'object' ? it.data : {};
          var place = cleanLocation(d.location);
          if (place) {
            p.location = place;
            var s = store.get('settings', {}) || {};
            s.location = 0;   // the new city is first in the list now
            store.set('settings', s);
            what.city = true;
            got.push(T('thành phố'));
          }
          if (Array.isArray(d.birthdays)) { p.birthdays = cleanBirthdays(d.birthdays); what.birthdays = true; got.push(T('sinh nhật')); }
          if (Array.isArray(d.sites)) { keepSites(d.sites); what.sites = true; got.push(T('trang web')); }
          return next();
        }
        if (it.type === 'restore') {
          var kept = restore(it.data);
          if (kept) {
            restored = { run: box.run, seq: it.seq };
            what.restored = true;
            what.city = false;   // the place now chosen is the backup's, and so is the theme
            delete what.theme;
            delete what.themeLost;
            delete what.themesLeftOut;
            if (!kept.themes) what.themesLeftOut = true;
            got.push(T('cấu hình'));
          }
          return next();
        }
        if (it.type === 'theme') {
          var refused = putTheme(it.data);
          if (!refused) {
            what.theme = it.data.id;
            var worn = store.get('settings', {}) || {};
            worn.theme = what.theme;
            store.set('settings', worn);
            got.push(T('chủ đề'));
          } else {
            what.themeLost = true;
            why.theme = refused;
          }
          return next();
        }
        if (it.type === 'dropTheme') {
          if (it.id && CustomTheme.find(it.id) && dropTheme(it.id)) {
            what.themeGone = true;
            if (what.theme === it.id) delete what.theme;
            got.push(T('xóa chủ đề'));
          }
          return next();
        }
        if (it.type === 'photo') {
          if (held.length) { held.push(it); return next(); }   // the one before it did not fit a moment ago
          var blob = dataUrlToBlob(it.data);
          if (!blob) return next();
          var id = 'p-' + Date.now() + '-' + i;
          return putPhoto(id, blob, function (whyNot) {
            if (!whyNot) {
              p.photos.push(id);
              what.photos++;
              got.push(T('ảnh gia đình'));
              return next();
            }
            why.photos = whyNot;
            if (isStuck(box.run, it.seq) && stuck.tries + 1 >= PHOTO_TRIES && tryCounts()) givingUp = true;
            if (givingUp || typeof it.seq !== 'number') lost++; else held.push(it);
            next();
          });
        }
        if (it.type === 'clearPhotos') {
          held = [];   // sent before "delete the photos": no longer wanted
          p.photos.forEach(deletePhoto);
          p.photos = [];
          what.cleared = true;
          got.push(T('xóa ảnh gia đình'));
        }
        next();
      })();
    });
    return true;
  }

  // ---- what is on its way ------------------------------------------------------------------------

  var LISTEN_MS = 40000;         // the service answers within 25 s, with or without news
  var LISTEN_GAP_MS = 200, LISTEN_RETRY_MS = 5000;
  // Until it has answered once, the service may only just be starting, as this page is: asked again sooner, a few times.
  var starting = true, START_RETRY_MS = 1500, startTries = 5;
  var listening = 0;             // which call of listen() is the current one

  /**
   * cb(news) whenever something changes in what phones are sending: {receiving: how many requests are still coming in,
   * waiting: how many items the service holds for sync(), last: the number of the newest one}, or in how hard the TV is
   * at work (cpu: % when it is at its limit, else 0). cb(null): not known, as
   * the service does not answer or nobody sees this page. Goes on for good; another call starts afresh, which gives
   * the state of things at once.
   */
  function listen(cb) {
    if (!root.Platform || !Platform.isTV) return;
    var mine = ++listening, seen = '';
    (function ask() {
      if (mine !== listening) return;
      if (root.document && document.hidden) return heard(null);
      request('GET', '/api/local/arrivals?seen=' + seen + (starting ? '&start=1' : ''), undefined, function (answer) {
        if (mine !== listening) return;   // the page asked anew meanwhile
        var news = null;
        try { news = JSON.parse(answer || 'null'); } catch (e) { /* no news */ }
        heard(news && typeof news.n === 'number' ? news : null);
      }, LISTEN_MS);
      function heard(news) {
        var same = news && news.n === seen;   // nothing happened for as long as the service waits
        seen = news ? news.n : '';
        if (news) starting = false;
        setTimeout(ask, news ? LISTEN_GAP_MS : starting && startTries-- > 0 ? START_RETRY_MS : LISTEN_RETRY_MS);
        if (!same) cb(news);
      }
    })();
  }

  root.Profile = { photoUrl: photoUrl, removePhoto: removePhoto, sync: sync, listen: listen, publish: publish, pin: pin };
})(this);
