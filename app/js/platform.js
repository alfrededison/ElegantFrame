/*
 * A thin layer over the TV's APIs (tizen.*, webapis.*). In a desktop browser everything still runs, with sample
 * data, and JSON goes through the proxy of tools/preview.py. Loaded after i18n.js and apps.js.
 * What the service is sent, and what it does with it: the top of app/service/watch.js.
 */
(function (root) {
  'use strict';

  // The one place in the page where these names are written. config.xml and service/watch.js carry the same ids;
  // index.html, i18n.js and imgcache.js the same storage prefix.
  var PACKAGE_ID = 'ElegantFrm';
  var APP_ID = 'ElegantFrm.Home';
  var SERVICE_ID = 'ElegantFrm.WatchService';
  var STORE_PREFIX = 'elegantframe.';
  var KV_DB = 'elegantframe-kv';
  var SERVICE_URL = 'http://127.0.0.1:8702';
  var TV_VIEWER = 'org.tizen.tv-viewer';   // live TV and HDMI: the TV's own viewer
  var BROWSER = 'org.tizen.browser', BROWSER_STORE_ID = '3201907018784';   // what opens a web site

  var isTV = !!(root.tizen && tizen.application);

  // The ids of the running app, with the constants as fallback. A service id starts with its package id.
  var appInfo = null;
  if (isTV) {
    try { appInfo = tizen.application.getCurrentApplication().appInfo; } catch (e) { /* keep the constants */ }
  }
  var appId = (appInfo && appInfo.id) || APP_ID;
  var packageId = (appInfo && appInfo.packageId) || appId.split('.')[0] || PACKAGE_ID;
  var serviceId = packageId + SERVICE_ID.slice(PACKAGE_ID.length);

  function getJSON(url, cb, timeoutMs) {
    var xhr = new XMLHttpRequest();
    var done = false;
    function finish(err, data) { if (!done) { done = true; cb(err, data); } }
    xhr.open('GET', isTV ? url : '/proxy?u=' + encodeURIComponent(url));
    xhr.timeout = timeoutMs || 15000;
    xhr.onload = function () {
      if (xhr.status < 200 || xhr.status >= 300) return finish(new Error('HTTP ' + xhr.status));
      try { finish(null, JSON.parse(xhr.responseText)); } catch (e) { finish(e); }
    };
    xhr.onerror = function () { finish(new Error('network')); };
    xhr.ontimeout = function () { finish(new Error('timeout')); };
    xhr.send();
  }

  var store = {
    get: function (key, fallback) {
      try {
        var v = localStorage.getItem(STORE_PREFIX + key);
        return v === null ? fallback : JSON.parse(v);
      } catch (e) { return fallback; }
    },
    /** False when it was not stored (the storage is full). */
    set: function (key, value) {
      try { localStorage.setItem(STORE_PREFIX + key, JSON.stringify(value)); return true; } catch (e) { return false; }
    }
  };

  /** For what is kept for good: IndexedDB, so it never crowds localStorage (the fallback). */
  var kvDb = null, kvFailed = false, kvWaiting = [];
  function kvOpen(cb) {
    if (kvDb || kvFailed) return cb(kvDb);
    kvWaiting.push(cb);
    if (kvWaiting.length > 1) return;
    function flush(d) { var w = kvWaiting; kvWaiting = []; w.forEach(function (f) { f(d); }); }
    try {
      var req = root.indexedDB.open(KV_DB, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
      req.onsuccess = function () { kvDb = req.result; flush(kvDb); };
      req.onerror = req.onblocked = function () { kvFailed = true; flush(null); };
    } catch (e) { kvFailed = true; flush(null); }
  }
  var kv = {
    get: function (key, cb) {
      kvOpen(function (d) {
        if (!d) return cb(store.get('kv.' + key, null));
        try {
          var r = d.transaction('kv').objectStore('kv').get(key);
          r.onsuccess = function () { cb(r.result === undefined ? null : r.result); };
          r.onerror = function () { cb(null); };
        } catch (e) { cb(null); }
      });
    },
    set: function (key, value) {
      kvOpen(function (d) {
        if (!d) return store.set('kv.' + key, value);
        try { d.transaction('kv', 'readwrite').objectStore('kv').put(value, key); } catch (e) { /* full: fetched again next time */ }
      });
    }
  };

  /**
   * The apps on this TV: cb([{id, storeId, title, icon, iconPath, installedAt}], cached).
   *
   * What the TV reports is the truth; window.TV_APPS (apps.js) only adds artwork and store ids to well-known apps.
   * getAppsInfo can take seconds, so cb runs at once with the kept list (cached === true) and again only when the
   * TV's answer differs. Asked again meanwhile, only the last question is answered: an older answer may lack the app
   * that was just installed.
   */
  var APPS_KEY = 'apps.v1';
  var MIN_DATE = 946684800000;        // 2000-01-01: a date before it is a clock that was never set, not a date
  var PREVIEW_NOW = 1764547200000;    // 2025-12-01: the newest of the sample dates of the preview
  var DAY = 86400000;
  var APPS_SETTLE_MS = 1500;          // one install comes as several events: the list is asked for once they stop
  var listAsks = 0;                   // which call of listApps is the last one

  function cachedApps() {
    var list = store.get(APPS_KEY, null);
    if (!Array.isArray(list) || !list.length) return null;
    for (var i = 0; i < list.length; i++) {
      if (!list[i] || typeof list[i].id !== 'string' || !list[i].id) return null;
      if (!(list[i].installedAt >= 0)) list[i].installedAt = 0;   // a list kept by a build that had no dates
    }
    return list;
  }

  /** A date the TV gave (a Date object, or ms), as epoch ms; 0 when it is none, or from before MIN_DATE. */
  function when(v) {
    var ms = NaN;
    try { ms = v && typeof v.getTime === 'function' ? v.getTime() : typeof v === 'number' ? v : NaN; } catch (e) { /* not a date */ }
    return ms >= MIN_DATE ? ms : 0;
  }

  /** When each package was last updated: cb({'p <packageId>': ms}), {} when the TV does not say within 3 s. */
  function packageDates(cb) {
    var called = false;
    function finish(map) { if (!called) { called = true; cb(map); } }
    try {
      tizen.package.getPackagesInfo(function (list) {
        var map = {};
        try {
          (list || []).forEach(function (p) { if (p && p.id) map['p ' + p.id] = when(p.lastModified); });
        } catch (e) { /* what was read so far */ }
        finish(map);
      }, function () { finish({}); });
    } catch (e) { finish({}); }
    setTimeout(function () { finish({}); }, 3000);
  }

  function listApps(cb) {
    var catalog = (root.TV_APPS || []).map(function (a) { return Object.assign({}, a, { installedAt: 0 }); });
    if (!isTV) {
      // The preview: dates of its own, all different and in another order than the names, so "recent" shows.
      catalog.forEach(function (a, i) { a.installedAt = PREVIEW_NOW - ((i * 37 + 11) % 400) * DAY - i * 3600000; });
      return cb(catalog, false);
    }
    var ask = ++listAsks, cached = cachedApps();
    if (cached) cb(cached, true);
    function fresh(apps) {
      if (ask !== listAsks) return;
      if (!apps) { if (!cached) cb(catalog, false); return; }   // no answer: what is on screen stays
      // Against what is kept by now: an earlier question may have been answered since this one was asked.
      if (JSON.stringify(apps) === JSON.stringify(cachedApps())) return;
      store.set(APPS_KEY, apps);
      cb(apps, false);
    }
    // Both questions go out together; the list is made when both have an answer (the dates may be "none").
    var infos, dates, failed = false;
    function both() {
      if (dates === undefined || (infos === undefined && !failed)) return;
      var apps = failed ? [] : withDates(mergeApps(infos, catalog), infos, dates);
      fresh(apps.length ? apps : null);
    }
    try {
      tizen.application.getAppsInfo(function (list) { infos = list || []; both(); }, function () { failed = true; both(); });
    } catch (e) { failed = true; }
    packageDates(function (map) { dates = map; both(); });
  }

  /** cb() shortly after an app was installed, updated or removed while this page runs (it is not loaded again for it). */
  function onAppsChanged(cb) {
    if (!isTV) return;
    var timer = null;
    function changed() { clearTimeout(timer); timer = setTimeout(cb, APPS_SETTLE_MS); }
    try {
      tizen.package.setPackageInfoEventListener({ oninstalled: changed, onupdated: changed, onuninstalled: changed });
    } catch (e) { /* the list is also read when the drawer opens and on every return */ }
  }

  // getAppsInfo also lists ~100 parts of the system. Store apps have a 10-character package id.
  var STORE_ID = /^[A-Za-z0-9]{10}\.[A-Za-z0-9_.-]+$/;
  var NOT_AN_APP = /service|widget|preview|daemon|agent|helper|plugin|wgt-installer|devicecare|\.bg$|_bg$/i;

  /** Pure (tests/apps.test.js): the TV's list → the apps to show, in catalog order, then by name. */
  function mergeApps(list, catalog) {
    var byId = {}, out = [], seen = {};
    catalog.forEach(function (a) { byId[a.id] = a; });
    (list || []).forEach(function (info) {
      var id = info && info.id;
      if (!id || seen[id] || id.indexOf(packageId + '.') === 0) return;   // not this app, nor its service
      var known = byId[id];
      if (!known && (info.show === false || !STORE_ID.test(id) || NOT_AN_APP.test(id))) return;
      seen[id] = true;
      // A catalog app keeps the TV's own icon path next to its bundled artwork: Icons falls back to it (icons.js).
      if (known && typeof info.iconPath === 'string' && info.iconPath) known = Object.assign({}, known, { iconPath: info.iconPath });
      out.push(known ? known : { id: id, storeId: '', title: info.name || id, icon: iconUrl(info.iconPath) });
    });
    var order = {};
    catalog.forEach(function (a, i) { order[a.id] = i; });
    out.sort(function (a, b) {
      var oa = order[a.id] === undefined ? 1e6 : order[a.id], ob = order[b.id] === undefined ? 1e6 : order[b.id];
      return oa - ob || String(a.title).localeCompare(String(b.title));
    });
    return out;
  }

  /** Copies with installedAt: the later of the install date and the package's last update, 0 when unknown. */
  function withDates(apps, list, dates) {
    var at = {};
    (list || []).forEach(function (info) {
      if (!info || !info.id || at['a ' + info.id] !== undefined) return;
      // Without a packageId: a store app's package is the first part of its id, a system app's is its whole id.
      var pkg = typeof info.packageId === 'string' && info.packageId ? info.packageId
        : STORE_ID.test(info.id) ? String(info.id).split('.')[0] : String(info.id);
      at['a ' + info.id] = Math.max(when(info.installDate), (dates && dates['p ' + pkg]) || 0);
    });
    return apps.map(function (a) { return Object.assign({}, a, { installedAt: at['a ' + a.id] || 0 }); });
  }

  function iconUrl(path) {
    if (!path) return '';
    if (/^(file|https?):/.test(path)) return path;
    return 'file://' + path.split('/').map(encodeURIComponent).join('/');
  }

  // ---- the watch service (app/service/watch.js) ------------------------------------------------

  // closeAfter: minutes before a hidden app is closed, 0 = never. frameGuard false: treat The Frame as any other TV.
  // returnHome false: the service watches no app by itself either.
  var serviceOptions = { closeAfter: 5, frameGuard: true, returnHome: true };
  // The secret of this run of the page: the service answers /api/local/… only to who has it, and it travels by
  // app control alone, out of reach of web pages and the network.
  var serviceToken = makeToken();
  var knownIds = null;   // what the launcher lists (setKnownApps)
  var toldIds = null;    // the 'apps' of the last message, joined; null until something was sent
  var toldAt = 0;        // when that message left

  function makeToken() {
    var out = '', i;
    try {
      var bytes = new Uint8Array(16);
      (root.crypto || root.msCrypto).getRandomValues(bytes);
      for (i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    } catch (e) { out = ''; }
    // No crypto in this engine (Chromium 69 has it): better a guessable word than no gate at all.
    while (out.length < 32) out += Math.floor(Math.random() * 16).toString(16);
    return out;
  }

  /*
   * Apps that go by another store id on other model years, by Tizen id. The TV's REST API may know only one of them,
   * so the service is told all. Browser: …2079 up to Tizen 9, …5883 on Tizen 10.
   */
  var OTHER_IDS = {
    'org.tizen.browser': ['3202010022079', '3202406035883'],
    'com.samsung.tv.iot-dashboard': ['3202311033054'],
    'MCmYXNxgcu.DisneyPlus': ['3202204027038', '3202009021709']
  };
  function otherIds(id) { return OTHER_IDS.hasOwnProperty(id) ? OTHER_IDS[id] : []; }

  /** What the TV may know this app (object, or just an id) by, for the service. */
  function idsOfApp(a) {
    if (!a || typeof a === 'string') return [a];
    // Not in the catalog: the store id, where icons.js knows it, next to the Tizen id.
    var ids = a.storeId ? [a.storeId] : [root.Icons ? root.Icons.ownStoreId(a) : '', a.id];
    return ids.concat(otherIds(a.id));
  }

  function idsOf(list) {
    var out = [];
    (list || []).forEach(function (a) {
      idsOfApp(a).forEach(function (id) {
        if (id && out.indexOf(String(id)) === -1) out.push(String(id));
      });
    });
    return out;
  }

  /** Until the launcher has spoken: the list kept from the last run, else the catalog. */
  function serviceApps() { return knownIds || idsOf(cachedApps() || root.TV_APPS); }

  /** The full list, hidden apps included: what the service guards, and closes when hidden too long. */
  function setKnownApps(list) {
    var ids = idsOf(list);
    if (!ids.length) return;   // "not known yet", never "guard nothing"
    knownIds = ids;
    if (isTV && toldIds !== null && toldIds !== ids.join('\n')) tellService(null);
  }

  /** Sent with every message, and right away when it changes. */
  function setServiceOption(key, value) {
    if (key === 'frameGuard' || key === 'returnHome') value = value !== false;
    else if (key === 'closeAfter') value = typeof value === 'number' && value >= 0 ? value : serviceOptions.closeAfter;
    else return;
    var changed = serviceOptions[key] !== value;
    serviceOptions[key] = value;
    if (isTV && (changed || toldIds === null)) tellService(null);
  }

  /** Starts the service if needed. It keeps nothing across a restart: called at boot and on every resume. */
  function helloService(done) {
    if (isTV && Math.abs(Date.now() - toldAt) >= 1000) tellService(null, done); else if (done) done();
  }

  /**
   * One message to the service (this also starts it). launchedIds: the app about to open; with stop it is not
   * watched. stop alone: forget the watched app. done() runs within 800 ms.
   *
   * 'others' leaves the TV's viewer out on purpose: a TV that goes back to its last source when an app closes
   * would otherwise look like the user moved on, and the home screen would never come back.
   */
  function tellService(launchedIds, done, stop) {
    var called = false;
    function finish() { if (!called) { called = true; if (done) done(); } }
    try {
      var apps = serviceApps();
      var data = [new tizen.ApplicationControlData('apps', apps),
        new tizen.ApplicationControlData('closeAfter', [String(serviceOptions.closeAfter)]),
        new tizen.ApplicationControlData('frameGuard', [serviceOptions.frameGuard === false ? '0' : '1']),
        new tizen.ApplicationControlData('returnHome', [serviceOptions.returnHome === false ? '0' : '1']),
        new tizen.ApplicationControlData('token', [serviceToken])];
      if (launchedIds) {
        var ids = launchedIds.filter(Boolean);
        // 'launched' also ends a bring-the-home-screen-up sequence in the service (TV just woke).
        data.push(new tizen.ApplicationControlData('launched', ids));
        if (stop) {
          data.push(new tizen.ApplicationControlData('stop', ['1']));   // with 'stop', 'launched' is not watched
        } else {
          // The other apps on the home screen: if one of them is in front, the user moved on by themselves.
          data.push(new tizen.ApplicationControlData('others', apps.filter(function (id) { return ids.indexOf(id) === -1; })));
        }
      } else if (stop) {
        data.push(new tizen.ApplicationControlData('stop', ['1']));
      }
      var ctl = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/service', null, null, null, data);
      tizen.application.launchAppControl(ctl, serviceId, finish, finish);
      toldIds = apps.join('\n');
      toldAt = Date.now();
    } catch (e) { finish(); }   // no service support: closing an app simply returns to Smart Hub
    setTimeout(finish, 800);
  }

  /**
   * How busy the TV is, as the service measures it: cb({cpu: %, ram: {percent, usedMb, totalMb}, cpuPeak, ramPeak}), a
   * peak being {percent, agoMin, app}; any of them null when not known (yet). cb(null) when the service is silent.
   */
  function tvLoad(cb) {
    if (!isTV) {
      return cb({ cpu: 23, ram: { percent: 59, usedMb: 1147, totalMb: 1944 }, cpuPeak: { percent: 87, agoMin: 12, app: 'YouTube' },
        ramPeak: { percent: 91, agoMin: 34, app: 'Netflix' } });
    }
    getJSON(SERVICE_URL + '/api/local/load?k=' + serviceToken, function (err, load) { cb(err ? null : load); }, 3000);
  }

  /** Put an app in front. onError only when the TV refuses both ways of opening it. url: what the browser is to show. */
  function open(id, onError, url) {
    // Launched through an app control the other app has this page as its caller, so Tizen may hand the screen
    // straight back when it closes; launch() is the fallback for apps that refuse that.
    function plain() {
      try {
        tizen.application.launch(id, function () {}, function (e) { if (onError) onError(e); });
      } catch (e) { if (onError) onError(e); }
    }
    // A browser opened without the address would show some other page: that is no fallback.
    var instead = url ? function (e) { if (onError) onError(e); } : plain;
    try {
      var ctl = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/' + (url ? 'view' : 'default'), url || null, null, null, []);
      tizen.application.launchAppControl(ctl, id, function () {}, instead, { onsuccess: function () {}, onfailure: function () {} });
    } catch (e) { instead(e); }
  }

  /**
   * Open an app. ids: [storeId, tizenId], what the service knows it by. The service is told first, also when
   * returnHome is false: once the other app is in front this page is frozen and could not send anything.
   */
  function launch(id, onError, ids, returnHome, url) {
    if (!isTV) { if (onError) onError(new Error('preview')); return; }
    var told = ids.filter(Boolean);
    told = told.slice(0, -1).concat(otherIds(id), told.slice(-1));   // the Tizen id stays last: the log names the app by it
    tellService(told, function () { open(id, refused(onError, returnHome), url); }, !returnHome);
  }

  /** A web site in the TV's browser, which is then watched like any other app. */
  function openSite(url, onError, returnHome) { launch(BROWSER, onError, [BROWSER_STORE_ID, BROWSER], returnHome, url); }

  /** The TV refused: the service must stop waiting for that app, or it would look at nothing else for a while. */
  function refused(onError, watched) {
    return function (e) {
      if (watched) tellService(null, null, true);
      if (onError) onError(e);
    };
  }

  /** webapis.js takes ~0.4 s to load and is rarely needed, so it is fetched once the home screen is up. */
  var webapisWaiting = null;
  function withWebapis(cb) {
    if (root.webapis || !isTV) return cb(root.webapis || null);
    if (webapisWaiting) return webapisWaiting.push(cb);
    webapisWaiting = [cb];
    var el = document.createElement('script');
    el.src = '$WEBAPIS/webapis/webapis.js';
    el.onload = el.onerror = function () {
      var w = webapisWaiting;
      webapisWaiting = null;
      w.forEach(function (f) { f(root.webapis || null); });
    };
    document.body.appendChild(el);
  }

  /** Allow (true) or hold back (false) the TV's own screensaver while this app is in front. */
  function setTvScreenSaver(allow) {
    withWebapis(function (w) {
      try {
        var s = w.appcommon.AppCommonScreenSaverState;
        w.appcommon.setScreenSaver(allow ? s.SCREEN_SAVER_ON : s.SCREEN_SAVER_OFF, function () {}, function () {});
      } catch (e) { /* no webapis */ }
    });
  }

  /** HDMI and other sources: [{label, connected, source}] — source is the tizen object for setInput. */
  function listInputs(cb) {
    if (!isTV) {
      return cb([
        { label: 'HDMI 1', connected: true, source: null },
        { label: 'HDMI 2', connected: false, source: null }
      ]);
    }
    try {
      tizen.systeminfo.getPropertyValue('VIDEOSOURCE', function (vs) {
        var out = [];
        (vs.connected || []).forEach(function (s) { out.push(inputOf(s, true)); });
        (vs.disconnected || []).forEach(function (s) { out.push(inputOf(s, false)); });
        out = out.filter(function (i) { return i.label.indexOf('HDMI') === 0 || i.label === 'AV'; });
        out.sort(function (a, b) { return a.label < b.label ? -1 : 1; });
        cb(out);
      }, function () { cb([]); });
    } catch (e) { cb([]); }
  }

  function inputOf(s, connected) {
    var type = String(s.type || '');
    var label = type === 'HDMI' ? 'HDMI ' + s.number : (type === 'AV' ? 'AV' : type + (s.number ? ' ' + s.number : ''));
    return { label: label, connected: connected, source: s };
  }

  /** Live TV or an input. Told to the service like an app; watched only with returnHome. */
  function openViewer(onError, returnHome) {
    if (!isTV) { if (onError) onError(new Error('preview')); return; }
    tellService([TV_VIEWER], function () { open(TV_VIEWER, refused(onError, returnHome)); }, !returnHome);
  }

  /** Switch the main window to an input, then show it. onError only on failure. returnHome: see openViewer. */
  function setInput(input, onError, returnHome) {
    function fail(e) { if (onError) onError(e); }
    if (!isTV || !input || !input.source) return fail(new Error('preview'));
    try {
      tizen.tvwindow.setSource(input.source, function () { openViewer(onError, returnHome); }, fail, 'MAIN');
    } catch (e) { fail(e); }
  }

  /** Live TV. onError only on failure. returnHome: see openViewer. */
  function watchTv(onError, returnHome) { openViewer(onError, returnHome); }

  /** {type: 'wifi'|'ethernet'|'none', ssid, ip} */
  function network(cb) {
    if (!isTV) return cb({ type: 'wifi', ssid: 'Wi-Fi', ip: '192.168.1.7' });
    try {
      tizen.systeminfo.getPropertyValue('NETWORK', function (n) {
        var type = String(n.networkType || '').toLowerCase();
        if (type === 'wifi') {
          tizen.systeminfo.getPropertyValue('WIFI_NETWORK', function (w) {
            cb({ type: 'wifi', ssid: w.ssid, ip: w.ipAddress });
          }, function () { cb({ type: 'wifi' }); });
        } else if (type === 'ethernet') {
          tizen.systeminfo.getPropertyValue('ETHERNET_NETWORK', function (eth) {
            cb({ type: 'ethernet', ip: eth.ipAddress });
          }, function () { cb({ type: 'ethernet' }); });
        } else {
          cb({ type: type === 'none' ? 'none' : type });
        }
      }, function () { cb({ type: 'unknown' }); });
    } catch (e) { cb({ type: 'unknown' }); }
  }

  /** {model, firmware, network, ip, storage} — whatever the TV is willing to tell. */
  function deviceInfo(cb) {
    withWebapis(function (w) { deviceInfoWith(w, cb); });
  }

  function deviceInfoWith(w, cb) {
    var d = {};
    try { d.model = w.productinfo.getRealModel() || w.productinfo.getModel(); } catch (e) { /* no webapis */ }
    try { d.firmware = w.productinfo.getFirmware(); } catch (e) { /* no webapis */ }
    if (!isTV) { d.model = 'UA50TU8500KXXV (preview)'; }
    network(function (n) {
      d.network = n.type === 'wifi' ? 'Wi-Fi · ' + (n.ssid || '') : n.type === 'ethernet' ? T('Cáp mạng') : T('Chưa có mạng');
      d.ip = n.ip || '';
      try {
        tizen.systeminfo.getPropertyValue('STORAGE', function (st) {
          var free = 0;
          (st.units || []).forEach(function (u) { if (u.type === 'INTERNAL') free += u.availableCapacity; });
          if (free) d.storage = (free / 1073741824).toFixed(1) + ' GB';
          cb(d);
        }, function () { cb(d); });
      } catch (e) { cb(d); }
    });
  }

  function version() { return (appInfo && appInfo.version) || 'preview'; }

  /** Open the TV's own Settings (sleep timer, picture, sound…): whichever app answers the settings operation. */
  function openTvSettings(onError) {
    if (!isTV) { if (onError) onError(new Error('preview')); return; }
    try {
      var ctl = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/setting', null, null, null, null);
      tizen.application.findAppControl(ctl, function (infos) {
        if (!infos || !infos.length) { if (onError) onError(new Error('no settings app')); return; }
        tizen.application.launchAppControl(ctl, infos[0].id, function () {}, onError);
      }, onError);
    } catch (e) { if (onError) onError(e); }
  }

  root.Platform = {
    isTV: isTV,
    identity: { packageId: packageId, appId: appId, serviceId: serviceId },
    getJSON: getJSON,
    store: store,
    kv: kv,
    listApps: listApps,
    onAppsChanged: onAppsChanged,
    mergeApps: mergeApps,
    launch: launch,
    openSite: openSite,
    setKnownApps: setKnownApps,
    setServiceOption: setServiceOption,
    helloService: helloService,
    serviceKey: function () { return serviceToken; },
    setTvScreenSaver: setTvScreenSaver,
    listInputs: listInputs,
    setInput: setInput,
    watchTv: watchTv,
    network: network,
    deviceInfo: deviceInfo,
    tvLoad: tvLoad,
    version: version,
    openTvSettings: openTvSettings
  };
})(this);
