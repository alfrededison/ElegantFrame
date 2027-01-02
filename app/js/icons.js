/*
 * App artwork on a square tile, never stretched. Sources, best first; the first that loads is used:
 *   1. the bundled square icons/<storeId>.jpg;
 *   2. on a TV, Samsung's own artwork cache;
 *   3. the app's iconPath: fills the tile only when square and at least 200px, else shown inset;
 *   4. the app's name as text.
 * A web site (an entry with a url) has the icon it keeps for phones, or its favicon if that is not tiny, else its name.
 * The artwork cache lookup is third-party work: see NOTICE.
 */
(function (root) {
  'use strict';

  var CACHE_ROOT = '/opt/share/webappservice/apps_icon/';
  var CACHE_PATH = /^\/opt\/share\/webappservice\/apps_icon\/(?:all|FirstScreen)\/(\d+)\//;
  var DIGITS = /^\d+$/;          // also what keeps "../.." out of the paths built below
  var TIMEOUT_MS = 2000;         // per source
  var SITE_RETRY_MS = 60000;     // a web site that gave no icon is asked again by the first mount after this
  var NAME_AFTER_MS = 300;       // a tile still without a picture shows the app's name from here on
  var NEUTRAL = '#45382E';
  var INK = '#F7F0E4';

  /*
   * Tizen app id → Samsung store id, for apps outside the catalog whose iconPath does not point into the cache.
   * Not catalog entries: the whole catalog is shown when the TV gives no list, and these must not be.
   */
  var STORE_IDS = {
    'MCmYXNxgcu.DisneyPlus': '3201901017640',
    'fjpfQryJuR.HBOMaxCTV': '3202311033168', '5b8c3eb16b.BeamCTVDev': '3202301029760',
    'kIciSQlYEM.plex': '3201512006963',
    'AprZAARz4r.Jellyfin': '3202007021208',
    'Jz7aUrV2Q4.Twitch': '3202203026841',
    'IkWsFHtOY9.Stremio': '3202306031311',
    'HEPsqFNie0.tvplusstandalone': '3202405035480',
    'evKhCgZelL.AmazonIgnitionLauncher2': '3201512006785',
    'rJyOSqC6Up.CBSAllAccess': '3201710014981', 'rJyOSqC6Up.PPlusIntl': '3202110025305',
    'LBUAQX1exg.Hulu': '3201601007625',
    'OGLLvqej7u.CrunchyrollWebApp': '3202302030097',
    'pIaMf8YZyZ.whiteLabelTal': '3201803015944',
    '3KA0pm7a7V.TubiTV': '3201504001965',
    'GHI3a0zMSx.XboxGamePass': '3202203026799',
    'CmeyUlnhYY.LunaWebApp': '3202203026819',
    'w9aA6lafN6.Anghami': '3201904018264',
    'To6gi5fDeT.IBOPlayerTV': '3202107024449',
    'yvoS9TN5KY.YangoSpark': '3202311033069',
    'WSRedi0001.WorkspaceRedi': '6261015084701',
    'DqEoaplKlw.bbchybrid': '3201601007670', 'GR7TWEBh5d.BBCSounds': '3202003020365',
    'OEvCiupaFR.ITVHub': '121299000089', 'OCaxbgg9v6.chfourctv': '111299002148',
    'EkzyZtmneG.My5': '121299000612', 'VQr0RGkyS9.UKTVPlay': '3201806016432',
    'QmpwflxWdt.CanalPlusLauncher': '3202010022094', 'QY16tZ64E3.francetv': '3202103023232',
    '5im3FztIhW.RaiTVtizen': '111399002034', 'g3zzYA7yO8.InfinityNew': '3201609010702',
    'skysh0WTIM.SkyShowtime': '3202208028071', 'niYSnzL6h1.Viaplay': '11111300404',
    'kdSc0YxPzo.allente': '3202208028128', 'vkZ7bTlYqE.Direktesport': '3202302029908',
    'n8N84lD1cR.NRKTVBeta': '3202012022410', 'TsnI0QCoig.RiksTV': '3202009021664',
    'TcBafekLiB.Strim': '3202006021088', 'rn71epMMzT.TeliaPlayNo': '3202511042316',
    'PyZfkXAf88.tv2sumoTizen': '111399002181',
    'Ggl33q588H.MBC': '111477000821', 'BlDC3WXVuw.sample': '3201410000133',
    'Tv2TzjwBfW.TOD': '3202206027660', 'J5PGJgxrjt.WatchIT': '3202001019931'
  };
  // The same app under another id (other regions, other model years): by the name the TV reports, lower case.
  var STORE_NAMES = {
    'youtube': '111299001912',
    'prime video': '3201910019365', 'amazon prime video': '3201910019365',
    'disney+': '3201901017640',
    'spotify': '3202007021175',
    'samsung tv plus': '3202405035480',
    'jellyfin': '3202007021208',
    'stremio': '3202306031311'
  };

  function onTV() { return typeof Platform !== 'undefined' && !!Platform.isTV; }

  function isFile(s) { return s.indexOf('file://') === 0 || s.charAt(0) === '/'; }

  /** The app's own icon as the TV reports it, {url, path}, or null. path is '' for a URL that is not a file. */
  function tvIcon(app) {
    var p = typeof app.iconPath === 'string' && app.iconPath ? app.iconPath
      : typeof app.icon === 'string' && isFile(app.icon) ? app.icon : '';
    if (!p) return null;
    if (!isFile(p)) return /^(https?|data|blob):/.test(p) ? { url: p, path: '' } : null;
    if (p.charAt(0) !== '/') {
      p = p.slice(7);
      try { p = decodeURIComponent(p); } catch (e) { /* a stray %: the path as it is */ }
    }
    return { url: 'file://' + p.split('/').map(encodeURIComponent).join('/'), path: p };
  }

  /** The store id of exactly this app, digits only, or '': never guessed from the name (the service asks by it). */
  function ownStoreId(app) {
    if (!app) return '';
    var sid = app.storeId == null ? '' : String(app.storeId);
    if (DIGITS.test(sid)) return sid;
    var own = tvIcon(app);
    var m = own && own.path.match(CACHE_PATH);
    if (m) return m[1];
    var id = app.id == null ? '' : String(app.id);
    if (DIGITS.test(id)) return id;
    return STORE_IDS.hasOwnProperty(id) ? STORE_IDS[id] : '';
  }

  /** The same, or failing that the store id of the app with this name: good enough for a picture. */
  function storeId(app) {
    if (!app) return '';
    var own = ownStoreId(app);
    if (own) return own;
    var name = String(app.title || app.name || '').toLowerCase().replace(/ - .*/, '').trim();
    return STORE_NAMES.hasOwnProperty(name) ? STORE_NAMES[name] : '';
  }

  /** [{url, kind}] with kind 'bundled' | 'cache' | 'package' | 'site'. */
  function chain(app, tv) {
    var out = [], seen = {};
    function add(url, kind) {
      if (url && !seen[url]) { seen[url] = true; out.push({ url: url, kind: kind }); }
    }
    if (!app) return out;
    if (app.url) {
      var site = /^https?:\/\/[^\/?#]+/i.exec(app.url);
      if (site) { add(site[0] + '/apple-touch-icon.png', 'site'); add(site[0] + '/favicon.ico', 'site'); }
      return out;
    }
    if (typeof app.icon === 'string' && app.icon && !isFile(app.icon)) add(app.icon, 'bundled');
    if (!tv) return out;
    var sid = storeId(app);
    if (sid) {
      add('file://' + CACHE_ROOT + 'all/' + sid + '/304x304.png', 'cache');
      add('file://' + CACHE_ROOT + 'FirstScreen/' + sid + '/250x250.png', 'cache');
    }
    // An iconPath that already points into the cache is Samsung's artwork too, not the package's own icon.
    var own = tvIcon(app);
    if (own) add(own.url, CACHE_PATH.test(own.path) ? 'cache' : 'package');
    return out;
  }

  function sources(app, tv) {
    return chain(app, tv === undefined ? onTV() : !!tv).map(function (s) { return s.url; });
  }

  /**
   * 'cover' fills the tile, 'contain' shows all of it, 'inset' shows it at 56%: for small icons and banners. '': too small
   * to be shown at all (a favicon of 16 or 32px).
   */
  function fit(kind, width, height) {
    var w = Number(width) || 0, h = Number(height) || 0;
    var square = w > 0 && h > 0 && Math.abs(w - h) <= 0.06 * Math.max(w, h);
    if (kind === 'site') return Math.min(w, h) < 48 ? '' : square && w >= 120 ? 'cover' : 'inset';
    if (kind === 'package') return square && Math.min(w, h) >= 200 ? 'cover' : 'inset';
    return square ? 'cover' : 'contain';
  }

  // ---- the tile --------------------------------------------------------------------------------

  // What each app ended with, {url, kind} or false (its name): a redraw starts from what worked.
  var last = {};

  function nameOf(app) { return String((app && (app.title || app.name || app.id)) || ''); }

  function showName(box, app, size) {
    if (box.querySelector('.icName')) return;
    var pad = Math.round(size * 0.03);
    var font = Math.max(22, Math.round(size * 0.128));   // 22px is the smallest allowed
    var line = Math.round(font * 1.2);
    var wrap = document.createElement('div');
    wrap.className = 'icName';
    wrap.style.cssText = 'position:absolute;left:0;top:0;width:' + size + 'px;height:' + size + 'px;display:flex;' +
      'align-items:center;justify-content:center;background:' + NEUTRAL + ';color:' + INK + ';';
    // The padding sits inside the clipped box: the "…" of a cut third line may hang a few px past the text.
    var text = document.createElement('div');
    text.style.cssText = 'box-sizing:border-box;width:' + (size - 2 * pad) + 'px;padding:0 ' + pad + 'px;max-height:' + (3 * line) +
      'px;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;text-align:center;' +
      'font-size:' + font + 'px;line-height:' + line + 'px;font-weight:600;word-wrap:break-word;';
    text.textContent = nameOf(app);
    wrap.appendChild(text);
    box.insertBefore(wrap, box.firstChild);
  }

  function mount(el, app, size) {
    size = Number(size) > 0 ? Math.round(Number(size)) : 188;
    var list = chain(app, onTV());
    var id = app && app.id != null ? String(app.id) : '';
    var key = size + '|' + nameOf(app) + '|' + list.map(function (s) { return s.url; }).join('|');
    var old = el._icon;
    // The same picture is there or on its way: nothing to load or decode again. A site may only have been out of reach.
    var again = old && old.failedAt && Math.abs(Date.now() - old.failedAt) >= SITE_RETRY_MS;
    if (old && old.key === key && old.box.parentNode === el && !again) return;
    if (old) old.cancel();

    var known = id && last.hasOwnProperty(id) ? last[id] : undefined;
    if (known) {
      var rest = list.filter(function (s) { return s.url !== known.url; });
      if (rest.length < list.length) list = [known].concat(rest);
    }

    var box = document.createElement('div');
    var state = { key: key, done: false, cancel: cancel, box: box };
    var timer = 0, nameTimer = 0, img = null, index = -1, live = true;
    el._icon = state;

    box.className = 'icBox';
    box.style.cssText = 'position:relative;width:' + size + 'px;height:' + size + 'px;overflow:hidden;';
    el.textContent = '';
    el.appendChild(box);

    function drop() {
      clearTimeout(timer);
      if (!img) return;
      img.onload = img.onerror = null;
      if (img.parentNode) img.parentNode.removeChild(img);
      img = null;
    }

    function cancel() {
      live = false;
      clearTimeout(nameTimer);
      drop();
    }

    function finish(source) {
      clearTimeout(timer);
      clearTimeout(nameTimer);
      state.done = true;
      if (id) last[id] = source || false;
      if (!source && app && app.url) state.failedAt = Date.now();
      if (!source) { drop(); showName(box, app, size); box.className = 'icBox icText'; return; }
      var how = fit(source.kind, img.naturalWidth, img.naturalHeight);
      var side = how === 'inset' ? Math.round(size * 0.56) : size;
      var off = Math.round((size - side) / 2);
      img.onload = img.onerror = null;
      img.style.cssText = 'position:absolute;display:block;left:' + off + 'px;top:' + off + 'px;width:' + side + 'px;height:' + side +
        'px;object-fit:' + (how === 'cover' ? 'cover' : 'contain') + ';';
      var name = box.querySelector('.icName');
      if (name) box.removeChild(name);
      if (how !== 'cover' || source.kind === 'site') box.style.background = NEUTRAL;   // a site's icon may let through
      box.className = 'icBox ' + (how === 'cover' ? 'icFill' : 'icFit');
    }

    /** There, and large enough to be shown. */
    function loaded(source) {
      return !!img && img.complete && img.naturalWidth > 0 && fit(source.kind, img.naturalWidth, img.naturalHeight) !== '';
    }

    function next() {
      if (!live) return;
      drop();
      index++;
      var source = list[index];
      if (!source) return finish(null);
      img = document.createElement('img');
      img.alt = '';
      img.style.cssText = 'position:absolute;left:0;top:0;width:' + size + 'px;height:' + size + 'px;visibility:hidden;';
      img.onload = function () { if (live) { if (loaded(source)) finish(source); else next(); } };
      img.onerror = function () { if (live) next(); };
      // A picture that neither loads nor fails must not hold the tile up.
      timer = setTimeout(function () { if (live) { if (loaded(source)) finish(source); else next(); } }, TIMEOUT_MS);
      img.src = source.url;
      box.appendChild(img);
      // The TV's cached pictures can be complete before their load event is delivered.
      if (loaded(source)) finish(source);
    }

    if (!list.length || known === false) showName(box, app, size);
    else nameTimer = setTimeout(function () { if (live && !state.done) showName(box, app, size); }, NAME_AFTER_MS);
    next();
  }

  root.Icons = { sources: sources, mount: mount, storeId: storeId, ownStoreId: ownStoreId, fit: fit, STORE_IDS: STORE_IDS };
})(this);
