/*
 * The wallpaper and its gallery. Photos are drawn on one of two canvases (#wallA, #wallB) and cross-faded; they come
 * from Bing (Backdrop) or the family (CONFIG.familyPhotos and photos sent from a phone).
 *
 * settings.wallpaper: 'photo' (Bing) | 'mix' (two Bing, one family) | 'family' | 'black'. settings.wallpaperEvery:
 * minutes, 0 = one a day. settings.wallpaperPin: the photo that is kept. The photo on screen and when it came are
 * stored (elegantframe.wall), so the rotation holds across restarts, other apps and hours of Art Mode.
 *
 * A mode with nothing of its own borrows the other kind's photos (lent) and gives them back as soon as it can. The
 * bundled samples are only the last stand-in of 'family'.
 *
 * Red in the gallery deletes a photo: one from the phone leaves the TV, one of Bing's is never shown again.
 *
 * next(), state() and dueNow() are for the developer's console (ElegantFrameDebug.wall).
 * Body classes: blackWall (mode 'black'), photoWall (a photo is on a canvas).
 */
(function (root) {
  'use strict';

  var C = Core.C, S = Core.S, settings = Core.settings, $ = Core.$;

  var W = 1920, H = 1080;
  var WALL_KEY = 'wall';            // {url, at, mode, i, lent}: the photo on screen, when it came, its place in the list
  var FAMILY_DATE = '0000-00-00';   // what Backdrop.caption knows a family photo by
  var FADE_MS = 1600;               // the crossfade of .wall in base.css
  var QUIET_MS = 5000;              // no change this soon after a key: a crossfade mid-navigation would stutter
  var TICK_MS = 10000;
  var POOL_MS = 3 * 3600000;        // the photo list is read again this often (Backdrop asks Bing once a day)
  var EMPTY_MS = 5 * 60000;         // …and this often while Bing's photos are missing (no network at start)
  var THUMBS_AFTER_MS = 8000;       // the phone sent photos: their small copies are made once the new wallpaper is up
  var RETRY_MS = 60000;             // after four photos in a row failed to load, the rotation rests this long
  var STUCK_MS = 45000;             // a load that has not answered by now is given up (ImageCache stops at 30 s)
  // The only darkening painted into the photo; each page lays its own scrims where its text is.
  var DIM = 'rgba(15, 11, 8, 0.12)';

  // The blur of the glass themes (by their name in themes.css), on a copy a quarter as wide as the screen.
  var GLASS = { aero: 'blur(8px) saturate(1.3)', tvos: 'blur(14px) saturate(1.5)', tvosCrystal: 'blur(6px) saturate(1.15)' };
  // Clear glass hardly darkens what is behind it: no part of its copy is lighter than this (0 to 1), for white text.
  var CALM = { tvosCrystal: 0.4 };

  // ---- pure pieces -----------------------------------------------------------------------------

  /** The part of a w×h picture that fills the box, centred: {sx, sy, sw, sh} for drawImage. */
  function cover(w, h, boxW, boxH) {
    if (!(w > 0 && h > 0)) return null;
    var s = Math.max(boxW / w, boxH / h), sw = boxW / s, sh = boxH / s;
    return { sx: (w - sw) / 2, sy: (h - sh) / 2, sw: sw, sh: sh };
  }

  /** Time for another photo? o = {mode, every, pin, at}, measured from the stored time of the last change. */
  function due(o, now) {
    if (o.pin) return false;   // kept on purpose (Thư viện hình nền)
    if (o.mode !== 'photo' && o.mode !== 'mix' && o.mode !== 'family') return false;
    if (o.at - now > 60000) return true;   // stamped in the future: the TV's clock was wrong then, or is now
    if (!Number(o.every)) return Backdrop.isoDate(new Date(o.at)) !== Backdrop.isoDate(new Date(now));   // "Mỗi ngày"
    return now - o.at >= o.every * 60000;
  }

  /** Bing's photos in a fixed order (newest first), so after a restart "the next photo" is the one after the last shown. */
  function sorted(bing) {
    return bing.slice().sort(function (a, b) { return a.date !== b.date ? (a.date < b.date ? 1 : -1) : (a.url < b.url ? -1 : a.url > b.url ? 1 : 0); });
  }

  /** The rotation's photos for a mode; one with nothing of its own falls back to the other kind. */
  function poolFor(mode, bing, fam) {
    if (mode === 'family' && fam.length) return fam.slice();
    var list = sorted(bing);
    if (!list.length) return fam.slice();
    if (mode !== 'mix' || !fam.length) return list;
    var out = [], f = 0;
    list.forEach(function (p, i) { out.push(p); if (i % 2 === 1) out.push(fam[f++ % fam.length]); });
    return out;
  }

  /** A bundled sample card (config.js; profile.js tells them the same way). */
  function isSample(url) { return String(url).indexOf('img/sample/') !== -1; }
  function notSample(p) { return !isSample(p.url); }

  /** The family's photos without the bundled samples, which show only for 'family' when there is nothing else. */
  function familyOf(mode, all, bing) {
    var real = all.filter(notSample);
    return real.length || bing.length || mode !== 'family' ? real : all.slice();
  }

  /** Every photo on hand, whatever the mode. The family's come first when the wallpaper uses them. */
  function galleryList(mode, bing, fam) {
    var list = sorted(bing);
    return mode === 'family' || mode === 'mix' ? fam.concat(list) : list.concat(fam);
  }

  /** Where the focus goes in a grid; chup / chdown move a screenful. */
  function move(i, action, n, cols) {
    var col = i % cols, lastRow = Math.floor((n - 1) / cols), r;
    if (n <= 0) return 0;
    if (action === 'left') return col > 0 ? i - 1 : i;
    if (action === 'right') return col < cols - 1 && i + 1 < n ? i + 1 : i;
    if (action === 'up') return i >= cols ? i - cols : i;
    if (action === 'chup') return i - cols * Math.min(GL_ROWS, Math.floor(i / cols));
    if (action === 'down' || action === 'chdown') {
      for (r = action === 'down' ? 1 : GL_ROWS; r > 0; r--) {
        if (i + cols < n) i += cols;
        else { if (Math.floor(i / cols) < lastRow) i = n - 1; break; }
      }
    }
    return i;
  }

  /** The first row on screen: `visible` rows show, and the focused one is never at an edge while there is more. */
  function topRow(row, rows, visible) { return Math.max(0, Math.min(row - 1, rows - visible)); }

  /** [from, to): the items that exist as elements, the rows on screen and one row above and below. */
  function windowOf(top, n, cols, visible) {
    return [Math.max(0, top - 1) * cols, Math.min(n, (top + visible + 1) * cols)];
  }

  // ---- state -----------------------------------------------------------------------------------

  var walls = [], front = 0, hideTimer = null, fadeUntil = 0, started = false;
  var pool = [], index = -1, poolAt = 0, poolDay = '', buildingAt = 0;
  var poolMode = '';        // the mode the list was read for
  var poolLent = false;     // the list is borrowed: not the kind of photo the mode asks for
  var wallLent = false;     // the photo on screen came from such a list
  var noBing = false;       // Bing was asked for the list and had nothing (no network yet)
  var bingSeen = null, bingDay = '';   // Bing's list as it was last read, and the day it was read
  var bingWaiting = null, bingAskedAt = 0, gaveUpAt = 0;
  var wallMode = '';        // '' until the first apply(): the app is starting
  var wallUrl = '', wallAt = 0;
  var loadingAt = 0, loadingUrl = '', ticket = 0, queued = null, lastInput = 0, firstShownMs = 0, thumbsTimer = null;
  var own = false;

  function isDue() {
    return due({ mode: settings.wallpaper, every: settings.wallpaperEvery, pin: settings.wallpaperPin, at: wallAt }, Date.now());
  }

  function showing() { return !!walls[front] && walls[front].classList.contains('shown'); }
  function busy() { return loadingAt > 0 && Date.now() - loadingAt < STUCK_MS; }
  function building() { return buildingAt > 0 && Date.now() - buildingAt < STUCK_MS; }

  /** A change made here: stored and announced like any other, but not acted on a second time by onSettings. */
  function saveSetting(key) {
    Core.save();
    own = true;
    Core.emit('settings', key);
    own = false;
  }

  // ---- the photos ------------------------------------------------------------------------------

  /** Read each time: it changes when the phone sends photos. Through familyOf() before use. */
  function familyPool() {
    return (C.familyPhotos || []).map(function (url) { return { url: url, title: T('Ảnh gia đình'), date: FAMILY_DATE }; });
  }

  /** Whoever asks while a request is out waits for that one. */
  function bingPool(cb) {
    if (bingWaiting && Date.now() - bingAskedAt < STUCK_MS) { bingWaiting.push(cb); return; }
    var mine = bingWaiting = [cb];
    bingAskedAt = Date.now();
    Backdrop.pool('bing', function (list) {
      if (bingWaiting === mine) bingWaiting = null;
      bingSeen = list;
      bingDay = Backdrop.isoDate(new Date());
      mine.forEach(function (f) { f(list); });
    });
  }

  /** cb(list, lent, mode): the rotation's photos for the mode, and whether they are borrowed (not what it asks for). */
  function buildPool(cb) {
    var mode = settings.wallpaper, real = familyPool().filter(notSample);
    if (mode === 'family' && real.length) { noBing = false; return cb(real, false, mode); }
    bingPool(function (bing) {
      var list = poolFor(mode, bing, familyOf(mode, familyPool(), bing));   // read now: one may have been deleted meanwhile
      noBing = !bing.length;
      // "Ảnh gia đình" got here without a photo of its own: whatever shows is a stand-in. The other modes borrow
      // when Bing has nothing.
      cb(list, list.length > 0 && (mode === 'family' || noBing), mode);
    });
  }

  /** Is the photo on record (wallUrl) at its place in the list? */
  function inPool() { return !!pool[index] && pool[index].url === wallUrl; }

  /** The photo on screen and when it came, for the next start. */
  function remember() {
    var rec = { url: wallUrl, at: wallAt, mode: settings.wallpaper, i: index };
    if (wallLent) rec.lent = true;
    S.set(WALL_KEY, rec);
  }

  /** The photo on screen was a stand-in and the list no longer has it. */
  function standInOver() {
    return (wallLent || isSample(wallUrl)) && pool.length > 0 && !inPool() && !settings.wallpaperPin;
  }

  function indexOfUrl(url) {
    for (var i = 0; i < pool.length; i++) if (pool[i].url === url) return i;
    return -1;
  }

  /** Nothing came (no network): the last list stays, unless it was read for another mode. */
  function setPool(list, lent, mode) {
    poolAt = Date.now();
    poolDay = Backdrop.isoDate(new Date());
    if (!list.length) {
      if (poolMode !== mode) { pool = []; poolLent = false; index = -1; }
      return;
    }
    pool = list;
    poolMode = mode;
    poolLent = !!lent;
    if (!inPool()) index = indexOfUrl(wallUrl);
    if (!poolLent && inPool()) wallLent = false;   // the list is the mode's own again and has it: a photo like any other
  }

  /** Read the list again (Bing is asked when the day has changed), then `then`. One at a time. */
  function refreshPool(then) {
    if (building()) return;
    buildingAt = Date.now();
    buildPool(function (list, lent, mode) {
      buildingAt = 0;
      setPool(list, lent, mode);
      if (then) then();
    });
  }

  // ---- painting --------------------------------------------------------------------------------

  /** The photo, cover-cropped, under the light veil. False when the picture has no size (a broken file). */
  function paint(canvas, img) {
    var r = cover(img.naturalWidth, img.naturalHeight, W, H);
    if (!r) return false;
    var g = canvas.getContext('2d');
    g.fillStyle = '#0F0B08';   // under a picture with transparent parts, instead of the previous photo
    g.fillRect(0, 0, W, H);
    g.drawImage(img, r.sx, r.sy, r.sw, r.sh, 0, 0, W, H);
    g.fillStyle = DIM;
    g.fillRect(0, 0, W, H);
    return true;
  }

  /** Crossfade to the back canvas. Only one canvas is laid out except during the fade (GPU memory). */
  function swap() {
    var back = walls[1 - front], old = walls[front];
    clearTimeout(hideTimer);
    back.style.display = 'block';   // overrides the stylesheet's #wallB { display: none }
    void back.offsetWidth;
    back.classList.add('shown');
    old.classList.remove('shown');
    front = 1 - front;
    fadeUntil = Date.now() + FADE_MS;
    hideTimer = setTimeout(function () { old.style.display = 'none'; }, FADE_MS + 200);
  }

  /** Darkens what is lighter than about half of `top`, the more the lighter it is, up to `top`; the rest stays as it is. */
  function calm(g, w, h, top) {
    var picture = g.getImageData(0, 0, w, h), px = picture.data, knee = top * 0.55, room = top - knee;
    for (var i = 0; i < px.length; i += 4) {
      var light = (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) / 255;
      if (light <= knee) continue;
      var k = (knee + room * (1 - Math.exp((knee - light) / room))) / light;
      px[i] *= k;
      px[i + 1] *= k;
      px[i + 2] *= k;
    }
    g.putImageData(picture, 0, 0);
  }

  /**
   * The picture behind the panes of a glass theme: the TV has no backdrop-filter, so the photo is blurred once and
   * themes.css lays it under each pane, in line with the wallpaper. No other theme pays for it.
   */
  function frost() {
    var style = document.documentElement.style, look = CustomTheme.lookOf(settings.theme);
    if (!GLASS[look]) return style.removeProperty('--wallGlass');
    if (!showing()) return;   // starting up (index.html has put the tiny copy there), or takeDown() has cleared it
    try {
      var c = document.createElement('canvas'), g = c.getContext('2d');
      c.width = 480;
      c.height = 270;
      g.filter = GLASS[look];
      g.drawImage(walls[front], -48, -27, 576, 324);   // shows at the edges only, where the blur of the next one fades out
      g.drawImage(walls[front], 0, 0, 480, 270);
      if (CALM[look]) calm(g, 480, 270, CALM[look]);
      style.setProperty('--wallGlass', 'url(' + c.toDataURL('image/jpeg', 0.85) + ')');
      style.removeProperty('--rawShade');
    } catch (e) { style.removeProperty('--wallGlass'); /* a tainted canvas: the glass is only tinted */ }
  }

  /** The tiny copy for the next start (index.html paints it before any script runs). */
  function saveThumb() {
    if (!showing() || !wallUrl) return;   // (no wallUrl: the photo on screen has been deleted)
    try {
      var c = document.createElement('canvas');
      c.width = 64;
      c.height = 36;
      c.getContext('2d').drawImage(walls[front], 0, 0, 64, 36);
      S.set('wallThumb', c.toDataURL('image/jpeg', 0.8));
    } catch (e) { /* a tainted canvas or full storage: start without it */ }
  }

  /** Once the real photo has faded in, the preview layer goes (one less full-screen layer for the GPU). */
  function hidePreview() {
    var pre = $('wallPre');
    if (pre && pre.style.display !== 'none') setTimeout(function () { pre.style.display = 'none'; }, FADE_MS + 200);
  }

  /** What a toast calls a photo: Bing's caption in the screen's language, without the credit. */
  function nameOf(p) {
    if (!p) return T('Đã đổi hình nền');
    if (p.date === FAMILY_DATE) return T('Ảnh gia đình');
    return Backdrop.caption(p).split(' (©')[0] || T('Đã đổi hình nền');
  }

  /**
   * Put a photo up, decoded before the crossfade so that the fade never stutters. One load at a time: a request with
   * o.must waits and replaces the running one, any other is dropped.
   *   o.keepTime   it was up before a restart: its time still counts
   *   o.i          its place in the list
   *   o.lent       it is a stand-in
   *   o.announce   a toast names it once it is up
   *   o.onFail     it could not be loaded
   */
  function showPhoto(url, o) {
    o = o || {};
    if (busy()) { if (o.must) queued = { url: url, o: o }; return; }
    var mine = ++ticket;
    loadingAt = Date.now();
    loadingUrl = url;
    queued = null;

    /** True when a newer request took this one's place. */
    function superseded(src) {
      if (mine !== ticket) { ImageCache.done(src); return true; }   // given up as stuck; another load runs now
      if (!queued && settings.wallpaper !== 'black') return false;
      var q = settings.wallpaper === 'black' ? null : queued;
      loadingAt = 0;
      queued = null;
      ImageCache.done(src);
      if (q) showPhoto(q.url, q.o);
      return true;
    }

    function fail(src) {
      if (superseded(src)) return;
      loadingAt = 0;
      ImageCache.done(src);
      if (o.onFail) o.onFail();
    }

    ImageCache.load(url, function (src, cached) {
      if (mine !== ticket) return ImageCache.done(src);
      var img = new Image();
      if (!cached && /^https?:/.test(src)) img.crossOrigin = 'anonymous';
      img.onload = function () {
        function go() {
          // A crossfade is still running: painting its back canvas now would show as a jump.
          var wait = fadeUntil - Date.now();
          if (wait > 0 && mine === ticket) return setTimeout(go, wait);
          if (superseded(src)) return;
          if (!paint(walls[1 - front], img)) return fail(src);
          loadingAt = 0;
          gaveUpAt = 0;
          if (!firstShownMs && root.performance) firstShownMs = Math.round(performance.now());
          ImageCache.done(src);
          swap();
          document.body.classList.add('photoWall');
          hidePreview();
          wallUrl = url;
          // Before the list is read (the saved photo at start) the stored place stands; setPool checks it.
          if (pool.length) index = pool[o.i] && pool[o.i].url === url ? o.i : indexOfUrl(url);
          if (!o.keepTime) wallAt = Date.now();
          wallLent = !!o.lent;
          remember();
          if (gl.open) for (var k in gl.els) badge(k);   // a load that was on its way when the gallery opened
          if (o.announce) Core.toast(nameOf(pool[index]));
          // The photo after this one goes into the cache now, while nothing else is happening.
          var after = pool.length ? pool[(index + 1) % pool.length] : null;
          if (after) setTimeout(function () { Core.idle(function () { ImageCache.warm(after.url); }); }, 5000);
          setTimeout(function () { Core.idle(function () { saveThumb(); frost(); }); }, FADE_MS + 900);
        }
        if (img.decode) img.decode().then(go, go); else go();
      };
      img.onerror = function () { fail(src); };
      img.src = src;
    });
  }

  /** The list's photo number i (wrapped). One that does not load is skipped: the next three are tried. */
  function showAt(i, o, tries) {
    if (!pool.length) return;
    o = o || {};
    tries = tries || 0;
    var n = pool.length, k = ((i % n) + n) % n;
    showPhoto(pool[k].url, { keepTime: o.keepTime, must: o.must, announce: o.announce, i: k, lent: poolLent, onFail: function () {
      if (tries < 3) return showAt(k + 1, { announce: o.announce, onGiveUp: o.onGiveUp }, tries + 1);
      gaveUpAt = Date.now();
      if (o.onGiveUp) o.onGiveUp();
    } });
  }

  /** One a day shows the newest photo unless it is already up; the family's own simply take turns. */
  function step(o) {
    if (!Number(settings.wallpaperEvery) && settings.wallpaper !== 'family' && index !== 0) showAt(0, o);
    else showAt(index + 1, o);
  }

  /** The first photo, or the next one when due. Not right after a run of failures (no network). */
  function catchUp() {
    if (settings.wallpaper === 'black' || busy() || Date.now() - gaveUpAt < RETRY_MS) return;
    if (!showing()) return showAt(index < 0 ? 0 : index);
    if (standInOver()) return showAt(0);
    if (isDue()) step();
  }

  // ---- modes -----------------------------------------------------------------------------------

  /** No photo on screen any more, nor behind the glass. It fades out: nothing is painted under it meanwhile. */
  function takeDown() {
    if (showing()) fadeUntil = Date.now() + FADE_MS;
    walls.forEach(function (w) { w.classList.remove('shown'); });
    document.body.classList.remove('photoWall');
    document.documentElement.style.removeProperty('--wallGlass');
  }

  function apply() {
    var mode = settings.wallpaper, booting = !wallMode, changed = mode !== wallMode;
    wallMode = mode;
    document.body.classList.toggle('blackWall', mode === 'black');
    if (mode === 'black') {
      $('wallPre').style.display = 'none';
      takeDown();
      queued = null;
      return;
    }
    // Same mode and a photo is up (a resume, a setting stored again): the list, and the photo if it is due.
    if (!changed && showing()) return refreshPool(catchUp);

    if (settings.wallpaperPin) {   // a photo kept from the gallery: it stays, whatever the time
      if (showing() && wallUrl === settings.wallpaperPin) return refreshPool(remember);   // it is up: only the list is another
      var kept = S.get(WALL_KEY, null), listed = false, lost = false;
      if (kept) wallAt = kept.at || 0;   // un-keep later and the usual clock carries on from here
      wallUrl = settings.wallpaperPin;
      buildPool(function (list, lent, mode) { listed = true; setPool(list, lent, mode); if (lost) showAt(0); });
      // A kept photo that is gone (deleted from the phone, wiped cache and no network) must not leave the screen empty.
      return showPhoto(settings.wallpaperPin, { keepTime: true, must: true, onFail: function () { lost = true; if (listed) showAt(0); } });
    }

    // Starting up: the last photo and its time come back from storage, so the clock keeps running across restarts.
    var saved = booting ? S.get(WALL_KEY, null) : null, gotPool = false, early = false, gone = false;
    if (saved && saved.mode === mode && saved.url) {
      wallAt = saved.at || 0;
      wallUrl = saved.url;
      wallLent = !!saved.lent;
      index = saved.i >= 0 ? saved.i : -1;
    } else saved = null;
    buildPool(function (list, lent, listMode) {
      gotPool = true;
      setPool(list, lent, listMode);
      if (early) {   // the saved photo is already on its way, or up
        if (gone || standInOver()) showAt(0, { must: true }); else if (isDue()) step({ must: true });
        return;
      }
      if (!saved) {
        // The new mode has no photo at all, and a sample card is up (from "Ảnh gia đình"): it is no other mode's.
        if (!pool.length) { if (isSample(wallUrl) && showing()) takeDown(); return; }
        // A photo that is in the new mode's list as well stays up.
        if (!booting && inPool()) {
          if (!showing()) return showAt(index, { must: true });
          wallLent = poolLent;
          return remember();
        }
        return showAt(0, { must: true });
      }
      if (standInOver()) return showAt(0, { must: true });   // a stand-in from last time, and now there is better
      if (isDue()) return step({ must: true });
      // A photo picked in the gallery that the rotation does not have (a family photo in mode 'photo') stays its time.
      if (index === -1) return showPhoto(saved.url, { keepTime: true, must: true, onFail: function () { showAt(0); } });
      showAt(index, { keepTime: true, must: true });
    });
    // The list is being fetched: the saved photo from the cache meanwhile.
    if (!gotPool && saved) {
      early = true;
      showPhoto(saved.url, { keepTime: true, lent: wallLent, onFail: function () { gone = true; if (gotPool) showAt(0); } });
    }
  }

  /** Every 10 s, from Date.now(). Not while keys are pressed, behind the gallery or while the page is hidden. */
  function tick() {
    var now = Date.now();
    if (!started || settings.wallpaper === 'black' || gl.open || document.hidden || now - lastInput < QUIET_MS || busy()) return;
    // A list that only stands in for Bing's is as good as none: Bing is asked again soon, not in three hours.
    if (now - poolAt > (pool.length && !noBing ? POOL_MS : EMPTY_MS) || poolDay !== Backdrop.isoDate(new Date(now))) return refreshPool(catchUp);
    catchUp();
  }

  /** The app is in front again. Nothing before init(). */
  function resume() {
    if (started) apply();
  }

  /** Changing the photo on purpose ends a pin. */
  function unpin() {
    if (!settings.wallpaperPin) return;
    settings.wallpaperPin = '';
    saveSetting('wallpaperPin');
  }

  function next() {
    if (!started) return;
    if (settings.wallpaper === 'black') return Core.toast(T('Hình nền đang để màu đen'));
    unpin();
    if (busy()) return Core.toast(T('Đang đổi hình nền'));
    var o = { announce: true, onGiveUp: function () { Core.toast(T('Không tải được ảnh')); } };
    if (!pool.length) {   // no list yet: it is being read (the first photo follows by itself), or it is read now
      if (bingWaiting || building()) return Core.toast(T('Đang đổi hình nền'));
      return refreshPool(function () { if (pool.length) showAt(0, o); else Core.toast(T('Chưa có ảnh nào')); });
    }
    showAt(index + 1, o);
    // A photo that is not in the cache takes a moment: say that the key was understood.
    var mine = ticket;
    setTimeout(function () { if (mine === ticket && busy()) Core.toast(T('Đang đổi hình nền')); }, 700);
  }

  function onSettings(key) {
    if (own || !started) return;
    if (key === 'wallpaper') apply();
    else if (key === 'theme') frost();
    else if (key === 'wallpaperPin') {
      // Kept from somewhere else: show it. Released: nothing now, the rotation carries on from the stored time.
      var pin = settings.wallpaperPin;
      if (pin && pin !== wallUrl && settings.wallpaper !== 'black') showPhoto(pin, { must: true });
    } else if (key === 'profile') {
      // A kept photo that the phone has just deleted cannot stay kept.
      if (/^idb:/.test(settings.wallpaperPin) && (C.familyPhotos || []).indexOf(settings.wallpaperPin) === -1) unpin();
      thumbsSoon();
      if (settings.wallpaper === 'black') return;
      refreshPool(function () {
        // A family photo deleted on the phone, or a stand-in: replaced now, so that sending photos shows at once.
        var mine = !/^https?:/.test(wallUrl) && (C.familyPhotos || []).indexOf(wallUrl) === -1;
        if ((mine || standInOver()) && showing() && !settings.wallpaperPin) return showAt(0, { must: true });
        catchUp();
      });
    }
    // 'wallpaperEvery' needs nothing here: the next quiet tick acts on it.
  }

  /** The gallery's small copies follow the family's photos, in idle time after the crossfade. */
  function thumbsSoon() {
    clearTimeout(thumbsTimer);
    thumbsTimer = setTimeout(function () {
      Core.idle(function () { ImageCache.thumbsFor((C.familyPhotos || []).slice()); });
    }, THUMBS_AFTER_MS);
  }

  function init() {
    if (started) return;
    started = true;
    walls = [$('wallA'), $('wallB')];
    Core.on('settings', onSettings);
    setInterval(tick, TICK_MS);
    apply();
    thumbsSoon();
  }

  function state() {
    return { mode: settings.wallpaper, every: settings.wallpaperEvery, pin: settings.wallpaperPin, pool: pool.length, index: index,
      lent: wallLent, loading: busy(), due: isDue(), sinceChangeS: Math.round((Date.now() - wallAt) / 1000),
      sinceKeyS: lastInput ? Math.round((Date.now() - lastInput) / 1000) : -1, front: walls[front] ? walls[front].id : '', shown: showing(),
      url: wallUrl, firstShownMs: firstShownMs, gallery: gl.open, galleryFocus: gl.focus, galleryMenu: gl.menu ? gl.menuFocus : -1 };
  }

  // ---- Thư viện hình nền: every photo on hand; OK → use it for now, or keep it --------------------

  // The same numbers as in gallery.css.
  var GL_COLS = 4, GL_ROWS = 3, GL_COL_W = 440, GL_ROW_H = 300;
  var GL_MOVES = { left: 1, right: 1, up: 1, down: 1, chup: 1, chdown: 1 };

  var gl = { open: false, ticket: 0, list: [], focus: 0, els: {}, menu: null, menuFocus: 0, onClose: null };

  function everyText() {
    var m = Number(settings.wallpaperEvery) || 0;
    return !m ? T('mỗi ngày') : m % 60 === 0 ? (m === 60 ? T('mỗi giờ') : T('mỗi {0} giờ', m / 60)) : T('mỗi {0} phút', m);
  }

  /** Bing's own 640×360 copy for the grid (42 KB instead of 400). */
  function thumbOf(url) { return /bing\.com\/th\?id=/.test(url) ? url.replace('_1920x1080.jpg', '_640x360.jpg') : url; }

  /** The photo itself: a phone photo out of IndexedDB; off the TV a remote one through the preview's proxy. */
  function fullSrc(url, cb) {
    if (/^idb:/.test(url)) return root.Profile ? Profile.photoUrl(url, cb) : cb(null);
    cb(/^https?:/.test(url) && !Platform.isTV ? '/proxy?u=' + encodeURIComponent(url) : url);
  }

  /**
   * cb(src | null): Bing's own small copy, or the one ImageCache makes of any other photo (twenty full-size photos
   * decoded for tiles would take 160 MB). The src goes back through ImageCache.done.
   */
  function thumbSrc(url, cb, wanted) {
    var t = thumbOf(url);
    if (t !== url) return fullSrc(t, cb);
    ImageCache.thumb(url, function (src) { if (src) cb(src); else fullSrc(url, cb); }, wanted);
  }

  function captionOf(p) {
    if (p.date === FAMILY_DATE) return T('Ảnh gia đình');
    var name = Backdrop.caption(p).split(' (©')[0], day = p.date ? p.date.slice(8, 10) + '/' + p.date.slice(5, 7) : '';
    return day && name ? day + '  ·  ' + name : day || name;
  }

  function el(tag, className, text) {
    var e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;   // captions come from Bing: never as HTML
    return e;
  }

  function clear(node) { while (node.lastChild) node.removeChild(node.lastChild); }

  function subText() {
    var n = gl.list.length;
    if (!n) return T('Chưa có ảnh nào  ·  Back để đóng');
    if (settings.wallpaper === 'black') return T('{0} ảnh  ·  OK để chọn  ·  Back để đóng', n);
    if (settings.wallpaperPin) return T('Đang giữ cố định một ảnh  ·  OK để đổi hoặc bỏ cố định  ·  Back để đóng');
    return T('{0} ảnh, tự đổi {1}  ·  OK để chọn  ·  Back để đóng', n, everyText());
  }

  /** The line at the top; with photos in the grid the red key's label follows it. */
  function setSub(text) {
    var sub = $('gallery').querySelector('.glSub');
    sub.textContent = text;
    if (!gl.list.length) return;
    var key = el('span', 'lg lgRed');
    key.appendChild(el('i'));
    key.appendChild(el('span', '', T('Xóa ảnh')));
    sub.appendChild(key);
  }

  function galleryPhotos(bing) {
    return galleryList(settings.wallpaper, bing, familyOf(settings.wallpaper, familyPool(), bing));
  }

  /** Up at once, so the keys are its own from the first one; the photos follow when Bing's list is there. */
  function openGallery(onClose) {
    var mine = ++gl.ticket;
    gl.open = true;
    gl.onClose = onClose || null;
    gl.list = [];
    gl.focus = 0;
    gl.els = {};
    gl.menu = null;
    clear($('glGrid'));
    $('glMenu').classList.add('hidden');
    setSub(T('Đang tải danh sách ảnh…'));
    $('gallery').classList.remove('hidden');

    function fill(bing) {
      if (!gl.open || mine !== gl.ticket) return;
      gl.list = galleryPhotos(bing);
      // Focus starts on the photo that is up (in black mode none is).
      var now = settings.wallpaper === 'black' ? '' : wallUrl;
      for (var i = 0; i < gl.list.length; i++) if (gl.list[i].url === now) { gl.focus = i; break; }
      setSub(subText());
      focusGallery(gl.focus, true);
    }
    if (bingSeen && bingSeen.length && bingDay === Backdrop.isoDate(new Date())) fill(bingSeen); else bingPool(fill);
  }

  function makeItem(i) {
    var p = gl.list[i], item = el('div', 'glItem'), box = el('div', 'glImg ring'), img = el('img');
    item.style.left = (i % GL_COLS) * GL_COL_W + 'px';
    item.style.top = Math.floor(i / GL_COLS) * GL_ROW_H + 'px';
    var rec = { item: item, box: box, badge: null, src: null, gone: false };
    img.alt = '';
    img.onload = function () { release(rec); };   // the tile has its picture: the blob: URL it came from can go
    img.onerror = function () { release(rec); img.style.visibility = 'hidden'; };   // the neutral tile shows instead
    box.appendChild(img);
    item.appendChild(box);
    item.appendChild(el('div', 'glCap', captionOf(p)));
    thumbSrc(p.url, function (u) {
      if (rec.gone) return ImageCache.done(u);   // scrolled away, or the gallery closed, before its copy was ready
      rec.src = u;
      if (u) img.src = u; else img.style.visibility = 'hidden';
    }, function () { return !rec.gone; });
    return rec;
  }

  function release(rec) {
    var src = rec.src;
    rec.src = null;
    if (src) ImageCache.done(src);
  }

  /** A tile that is no longer needed (its element is taken out by the caller). */
  function dropItem(k) {
    gl.els[k].gone = true;
    release(gl.els[k]);
    delete gl.els[k];
  }

  /** "Cố định" in gold on the kept photo, "Đang dùng" on the one that is up (in black mode none is). */
  function badge(k) {
    var e = gl.els[k], url = gl.list[k].url;
    if (e.badge) { e.box.removeChild(e.badge); e.badge = null; }
    if (url === settings.wallpaperPin) e.badge = el('span', 'glBadge glKept', T('Cố định'));
    else if (settings.wallpaper !== 'black' && url === wallUrl) e.badge = el('span', 'glBadge', T('Đang dùng'));
    if (e.badge) e.box.appendChild(e.badge);
  }

  /** Only the rows on screen and one above and below exist: each tile is a GPU layer of its own. */
  function focusGallery(i, jump) {
    var n = gl.list.length, grid = $('glGrid'), k;
    if (!n) return;
    gl.focus = Math.max(0, Math.min(i, n - 1));
    var top = topRow(Math.floor(gl.focus / GL_COLS), Math.ceil(n / GL_COLS), GL_ROWS), range = windowOf(top, n, GL_COLS, GL_ROWS);
    for (k in gl.els) {
      if (k < range[0] || k >= range[1]) { grid.removeChild(gl.els[k].item); dropItem(k); }
    }
    for (k = range[0]; k < range[1]; k++) {
      if (!gl.els[k]) { grid.appendChild((gl.els[k] = makeItem(k)).item); badge(k); }
      gl.els[k].box.classList.toggle('focused', k === gl.focus);
    }
    if (jump) grid.style.transition = 'none';   // opening: the grid is simply there, it does not slide in
    grid.style.transform = 'translate3d(0, ' + (-top * GL_ROW_H) + 'px, 0)';
    if (jump) { void grid.offsetWidth; grid.style.transition = ''; }
  }

  function openMenu() {
    var p = gl.list[gl.focus];
    if (!p) return;
    var rows = [
      { label: T('Dùng ảnh này'), sub: T('đến hạn vẫn tự đổi'), run: function () { useWallpaper(p, false); } },
      { label: T('Giữ cố định ảnh này'), sub: T('không tự đổi nữa'), run: function () { useWallpaper(p, true); } }
    ];
    if (settings.wallpaperPin) rows.push({ label: T('Bỏ cố định'), sub: T('tự đổi lại như cũ'), run: function () {
      unpin();
      leaveGallery();
      Core.toast(T('Hình nền sẽ tự đổi lại'));
    } });
    if (!ofTheApp(p)) rows.push({ label: T('Xóa ảnh này'), sub: goneFor(p), danger: true, run: openDelete });   // not every remote has a red key
    showMenu(p, rows);
  }

  /** The samples and the photos listed in config.js are files of the app: they cannot be deleted. */
  function ofTheApp(p) { return p.date === FAMILY_DATE && !/^idb:/.test(p.url); }

  function goneFor(p) { return p.date === FAMILY_DATE ? T('mất hẳn khỏi TV') : T('không hiện lại nữa'); }

  /** The red key, or the red row of the menu: asks first, a family photo cannot be brought back. */
  function openDelete() {
    var p = gl.list[gl.focus];
    if (!p) return;
    if (ofTheApp(p)) return Core.toast(T('Ảnh này đi kèm ứng dụng, không xóa được'));
    showMenu(p, [
      { label: T('Xóa ảnh này'), sub: goneFor(p), danger: true, run: function () { deletePhoto(p); } },
      { label: T('Không xóa'), sub: '', run: closeMenu }
    ]);
  }

  function showMenu(p, rows) {
    var menu = $('glMenu'), panel = el('div', 'glPanel');
    clear(menu);
    panel.appendChild(el('div', 'glTitle', captionOf(p)));
    rows.forEach(function (r) {
      var row = el('div', r.danger ? 'glRow glDanger' : 'glRow');
      row.appendChild(el('span', 'glRowLabel', r.label));
      row.appendChild(el('span', 'glRowSub', r.sub));
      panel.appendChild(row);
      r.el = row;
    });
    menu.appendChild(panel);
    gl.menu = rows;
    focusMenu(0);
    menu.classList.remove('hidden');
  }

  /** Past either end the menu goes round, as the settings do; a held key stops there. */
  function focusMenu(i, round) {
    var last = gl.menu.length - 1;
    gl.menuFocus = i < 0 ? (round ? last : 0) : i > last ? (round ? 0 : last) : i;
    gl.menu.forEach(function (r, k) { r.el.classList.toggle('focused', k === gl.menuFocus); });
  }

  function closeMenu() {
    gl.menu = null;
    $('glMenu').classList.add('hidden');
    clear($('glMenu'));
  }

  /** The gallery stays open, on the photo that takes its place; the wallpaper changes if this was it. */
  function deletePhoto(p) {
    var grid = $('glGrid'), family = p.date === FAMILY_DATE;
    closeMenu();
    if (family) Profile.removePhoto(p.url); else Backdrop.hide(p);
    if (bingSeen) bingSeen = bingSeen.filter(function (b) { return b.url !== p.url; });
    if (settings.wallpaperPin === p.url) unpin();
    if (family) thumbsSoon();
    dropFromRotation(p.url);

    for (var k in gl.els) { grid.removeChild(gl.els[k].item); dropItem(k); }
    gl.list = galleryPhotos(bingSeen || []);
    setSub(subText());
    focusGallery(gl.focus, true);
    Core.toast(T('Đã xóa ảnh'));
  }

  /** A deleted photo leaves the rotation, and the screen when it is up: the one after it follows. */
  function dropFromRotation(url) {
    // Without a wallUrl the one on screen was deleted just before, and its replacement (this one?) is not up yet.
    var gone = wallUrl === url || !wallUrl, at = Math.max(0, index), saved = S.get(WALL_KEY, null);
    pool = pool.filter(function (q) { return q.url !== url; });
    if (gone) wallUrl = '';
    if (saved && saved.url === url) {   // at once: the next start must not bring it back, whatever happens until then
      S.set(WALL_KEY, null);
      S.set('wallThumb', null);
    }
    index = indexOfUrl(wallUrl);
    // Picked a moment ago and still on its way: it does not come up any more.
    if (queued && queued.url === url) queued = null;
    if (busy() && !queued && loadingUrl === url) { ticket++; loadingAt = 0; }
    if (settings.wallpaper === 'black') return;
    buildPool(function (list, lent, mode) {
      setPool(list, lent, mode);
      if (!gone || wallUrl || busy()) return;   // another photo is up, or coming
      if (pool.length) return showAt(at);
      takeDown();   // it was the only one
    });
  }

  function useWallpaper(p, keep) {
    var pinWas = settings.wallpaperPin, modeWas = settings.wallpaper;
    settings.wallpaperPin = keep ? p.url : '';
    if (modeWas === 'black') settings.wallpaper = 'photo';   // a photo was asked for
    Core.save();
    own = true;
    if (settings.wallpaperPin !== pinWas) Core.emit('settings', 'wallpaperPin');
    if (settings.wallpaper !== modeWas) Core.emit('settings', 'wallpaper');
    own = false;
    leaveGallery();
    if (settings.wallpaper !== wallMode) {   // from Đen back to photos
      wallMode = settings.wallpaper;
      document.body.classList.remove('blackWall');
      refreshPool();
    }
    if (p.url !== wallUrl || !showing()) showPhoto(p.url, { must: true });
    else {   // already up: its time starts again, and it is up on purpose now
      wallAt = Date.now();
      wallLent = false;
      remember();
    }
    Core.toast(keep ? T('Đã giữ cố định hình nền này') : T('Đã đổi hình nền  ·  tự đổi {0}', everyText()));
  }

  function closeGallery() {
    if (!gl.open) return;
    gl.open = false;
    gl.ticket++;
    gl.onClose = null;
    gl.list = [];
    for (var k in gl.els) dropItem(k);
    gl.menu = null;
    $('gallery').classList.add('hidden');
    $('glMenu').classList.add('hidden');
    clear($('glMenu'));
    clear($('glGrid'));   // let the thumbnails go
  }

  /** Closed from inside (Back, or a photo was picked): whoever opened it gets focus back. */
  function leaveGallery() {
    var done = gl.onClose;
    closeGallery();
    if (done) done();
  }

  /** Arrows repeat while held; OK and Back act once per press, so the OK that opened the menu cannot pick its first row. */
  function key(action, phase) {
    if (!gl.open) return false;
    if (phase === 'up') return true;
    var once = phase !== 'repeat';
    if (gl.menu) {
      if (action === 'up') focusMenu(gl.menuFocus - 1, once);
      else if (action === 'down') focusMenu(gl.menuFocus + 1, once);
      else if (once && action === 'ok') gl.menu[gl.menuFocus].run();
      else if (once && (action === 'back' || action === 'left')) closeMenu();
      return true;
    }
    if (GL_MOVES[action]) focusGallery(move(gl.focus, action, gl.list.length, GL_COLS));
    else if (once && action === 'ok') openMenu();
    else if (once && action === 'red') openDelete();
    else if (once && action === 'back') leaveGallery();
    return true;
  }

  root.Wall = { init: init, resume: resume, next: next, noteInput: function () { lastInput = Date.now(); },
    openGallery: openGallery, closeGallery: closeGallery, galleryOpen: function () { return gl.open; }, key: key, state: state,
    dueNow: function () { wallAt = 0; },
    cover: cover, due: due, poolFor: poolFor, familyOf: familyOf, galleryList: galleryList, move: move, topRow: topRow,
    windowOf: windowOf };
})(this);
