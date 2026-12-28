'use strict';
// Wall: the wallpaper pipeline (which photo, when it changes, how it is cropped) and the wallpaper gallery.
// The pure pieces are tested as they are; the rest runs against small stand-ins for the page (elements, Image,
// ImageCache, a clock that can be moved with or without running timers).
const test = require('node:test');
const assert = require('node:assert/strict');

const RealDate = Date, realSetTimeout = setTimeout, realClearTimeout = clearTimeout, realSetInterval = setInterval;
const MIN = 60000, HOUR = 60 * MIN;

test.afterEach(() => {
  global.Date = RealDate;
  global.setTimeout = realSetTimeout;
  global.clearTimeout = realClearTimeout;
  global.setInterval = realSetInterval;
});

// ---- stand-ins --------------------------------------------------------------------------------

function element(tag, id) {
  const e = { tagName: tag, id: id || '', className: '', style: {}, children: [], parentNode: null, offsetWidth: 0, calls: [] };
  const names = () => e.className.split(' ').filter(Boolean);
  e.classList = {
    contains: (c) => names().includes(c),
    add: (c) => { if (!names().includes(c)) e.className = names().concat(c).join(' '); },
    remove: (c) => { e.className = names().filter((x) => x !== c).join(' '); },
    toggle: (c, on) => { if (on) e.classList.add(c); else e.classList.remove(c); }
  };
  e.appendChild = (c) => { c.parentNode = e; e.children.push(c); return c; };
  e.removeChild = (c) => {
    const i = e.children.indexOf(c);
    assert.notEqual(i, -1, 'removeChild: not a child');
    e.children.splice(i, 1);
    c.parentNode = null;
    return c;
  };
  let text = '';   // its own only; setting it empties the element, as on a real page
  Object.defineProperty(e, 'textContent', { get: () => text, set: (v) => { text = v; e.children.length = 0; } });
  Object.defineProperty(e, 'lastChild', { get: () => e.children[e.children.length - 1] || null });
  e.find = (cls) => {
    const out = [];
    (function walk(n) { n.children.forEach((c) => { if (c.classList.contains(cls)) out.push(c); walk(c); }); })(e);
    return out;
  };
  e.querySelector = (sel) => e.find(sel.slice(1))[0] || null;
  // A canvas: what was painted, in order.
  e.getContext = () => ({
    set fillStyle(v) { e.calls.push(['fillStyle', v]); },
    fillRect: (...a) => e.calls.push(['fillRect', ...a]),
    drawImage: (img, ...a) => e.calls.push(['drawImage', img.src || img.id, ...a]),
    getImageData: () => ({ data: Uint8ClampedArray.from(PIXELS) }),
    putImageData: (picture) => e.calls.push(['putImageData', Array.from(picture.data)])
  });
  e.toDataURL = () => 'data:image/jpeg;base64,thumb';
  return e;
}

const PIXELS = [40, 40, 40, 255, 130, 130, 130, 255, 255, 255, 255, 255, 240, 180, 60, 255];   // what every canvas holds: dark, middling, white, orange

const bingUrl = (name) => 'https://www.bing.com/th?id=OHR.' + name + '_ROW1_1920x1080.jpg';
const photo = (name, date) => ({ url: bingUrl(name), title: 'Ảnh ' + name, date, source: 'Bing' });
const BING = [photo('A', '2026-12-25'), photo('B', '2026-12-24'), photo('C', '2026-12-23'), photo('D', '2026-12-22')];
const FAMILY = ['img/family/01.jpg', 'img/family/02.jpg'];     // listed in config.js
const SAMPLES = ['img/sample/1.jpg', 'img/sample/2.jpg', 'img/sample/3.jpg'];   // config.js: the drawn landscapes

/**
 * A page with Wall loaded and not yet started. opts: settings (over the defaults), stored (elegantframe.* values),
 * bing (what Backdrop.pool answers), family (CONFIG.familyPhotos), at (the clock, a Date).
 */
function boot(opts) {
  opts = opts || {};
  const clock = { now: (opts.at || new RealDate(2026, 11, 25, 20, 0, 0)).getTime(), timers: [], seq: 0 };

  class FakeDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(clock.now); }
    static now() { return clock.now; }
  }
  global.Date = FakeDate;
  global.setTimeout = (fn, ms) => { clock.timers.push({ id: ++clock.seq, at: clock.now + (ms || 0), fn }); return clock.seq; };
  global.setInterval = (fn, ms) => { clock.timers.push({ id: ++clock.seq, at: clock.now + ms, fn, every: ms }); return clock.seq; };
  global.clearTimeout = (id) => { clock.timers = clock.timers.filter((t) => t.id !== id); };
  /** Time passes and the timers that fall due run, in order. */
  const advance = (ms) => {
    const end = clock.now + ms;
    for (;;) {
      const due = clock.timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      clock.now = Math.max(clock.now, due.at);
      if (due.every) due.at += due.every; else clock.timers = clock.timers.filter((t) => t !== due);
      due.fn();
    }
    clock.now = end;
  };
  /** Time passes with the page frozen (another app in front, Art Mode): no timer runs, each fires once afterwards. */
  const sleep = (ms) => {
    clock.now += ms;
    clock.timers.forEach((t) => { if (t.every && t.at < clock.now) t.at = clock.now; });
  };

  const data = {};
  Object.keys(opts.stored || {}).forEach((k) => { data[k] = JSON.stringify(opts.stored[k]); });
  if (opts.settings) data.settings = JSON.stringify(opts.settings);
  global.CONFIG = { familyPhotos: (opts.family || []).slice(),
    defaults: { wallpaper: 'photo', wallpaperEvery: 60, wallpaperPin: '' } };
  global.Platform = { isTV: true, store: {
    get: (key, fallback) => (key in data ? JSON.parse(data[key]) : fallback),
    set: (key, value) => { data[key] = JSON.stringify(value); }
  } };
  global.T = (text, ...args) => text.replace(/\{(\d)\}/g, (m, i) => args[i]);

  const els = {};
  ['wallPre', 'wallA', 'wallB', 'gallery', 'glGrid', 'glMenu', 'toast'].forEach((id) => { els[id] = element('div', id); });
  els.gallery.className = 'hidden';
  els.glMenu.className = 'hidden';
  els.gallery.appendChild(element('div')).className = 'glSub';
  const body = element('body');
  const props = {};   // custom properties set on <html>
  const documentElement = { style: { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; } } };
  global.document = { hidden: false, body, documentElement, getElementById: (id) => els[id] || null, createElement: (tag) => element(tag) };

  // Photos load at once unless `hold` is set; `broken` ones fail. Every request is listed in `loads`.
  // Bing answers at once unless `slow` is set (a new day: the list comes from the network); then answer() delivers.
  const net = { loads: [], broken: new Set(), hold: false, waiting: [], pools: 0, bing: (opts.bing || BING).slice(),
    slow: !!opts.slow, asked: [] };
  net.release = () => { const w = net.waiting; net.waiting = []; w.forEach((f) => f()); };
  net.answer = () => { const w = net.asked; net.asked = []; w.forEach((f) => f()); };
  global.Image = class {
    set src(v) {
      this._src = v;
      if (net.broken.has(v)) return this.onerror();
      this.naturalWidth = 1920;
      this.naturalHeight = 1080;
      this.onload();
    }
    get src() { return this._src; }
  };
  // The gallery's small copies: 'thumb:<url>' at once, null (none can be made) for the ones in `noThumb`, later
  // (net.thumbRelease) while `thumbHold` is set. `handed` are the src handed out and not yet given back with done().
  Object.assign(net, { thumbs: [], noThumb: new Set(), thumbHold: false, thumbWaiting: [], thumbWanted: {}, handed: [], thumbsFor: [] });
  net.thumbRelease = () => { const w = net.thumbWaiting; net.thumbWaiting = []; w.forEach((f) => f()); };
  global.ImageCache = {
    load: (url, cb) => { net.loads.push(url); if (net.hold) net.waiting.push(() => cb(url, true)); else cb(url, true); },
    warm: () => {},
    done: (src) => { const i = net.handed.indexOf(src); if (i !== -1) net.handed.splice(i, 1); },
    thumb: (url, cb, wanted) => {
      const answer = () => { const src = net.noThumb.has(url) ? null : 'thumb:' + url; if (src) net.handed.push(src); cb(src); };
      net.thumbs.push(url);
      net.thumbWanted[url] = wanted;
      if (net.thumbHold) net.thumbWaiting.push(answer); else answer();
    },
    thumbsFor: (urls) => { net.thumbsFor.push(urls); }
  };
  global.Profile = { photoUrl: (url, cb) => cb(/^idb:/.test(url) ? 'blob:full-' + url.slice(4) : url),
    // As profile.js: without a phone photo left, config.js's own are back.
    removePhoto: (url) => {
      const left = global.CONFIG.familyPhotos.filter((u) => u !== url);
      global.CONFIG.familyPhotos = left.length ? left : (opts.config || []).slice();
    } };

  for (const f of ['core', 'backdrop', 'wall']) delete require.cache[require.resolve('../app/js/' + f + '.js')];
  delete require.cache[require.resolve('../app/js/customtheme.js')];
  global.CustomTheme = require('../app/js/customtheme.js');
  global.Core = require('../app/js/core.js').Core;
  global.Backdrop = require('../app/js/backdrop.js').Backdrop;
  global.Backdrop.pool = (choice, cb) => {
    const hidden = () => (stored('photos.hidden') || []).map((k) => 'OHR.' + k.slice(5) + '_');
    const answer = () => cb(net.bing.filter((b) => !hidden().some((h) => b.url.includes(h))).reverse());   // in no useful order, as the real one
    net.pools++;
    if (net.slow) net.asked.push(answer); else answer();
  };
  const mod = require('../app/js/wall.js'), Wall = mod.Wall;
  mod.Profile = global.Profile;                                // wall.js looks for it on its root object

  const events = [];
  global.Core.on('settings', (key) => events.push(key));
  const setting = (key, value) => { global.Core.settings[key] = value; global.Core.save(); global.Core.emit('settings', key); };
  const shown = () => ['wallA', 'wallB'].filter((id) => els[id].classList.contains('shown'));
  const stored = (key) => (key in data ? JSON.parse(data[key]) : undefined);
  return { Wall, Core: global.Core, props, els, body, net, clock, advance, sleep, events, setting, shown, stored,
    toast: () => els.toast.textContent };
}

// ---- the glass themes -----------------------------------------------------------------------------

test('wall: the glass themes get a blurred copy of the photo, the others none', () => {
  const p = boot();
  p.Wall.init();
  p.advance(6000);
  assert.equal(p.props['--wallGlass'], undefined);
  p.setting('theme', 'aero');
  assert.match(p.props['--wallGlass'], /^url\(data:image\/jpeg/);   // at once, not with the next photo
  p.setting('theme', 'classic');
  assert.equal(p.props['--wallGlass'], undefined);
  p.setting('theme', 'tvos');
  assert.match(p.props['--wallGlass'], /^url\(data:image\/jpeg/);
  p.setting('theme', 'rainbow');   // its panes have a picture of their own (themes.css)
  assert.equal(p.props['--wallGlass'], undefined);
  global.CustomTheme.use([{ id: 'own-a', name: 'Biển', base: 'aero' }, { id: 'own-b', name: 'Rừng', base: 'classic' }]);
  p.setting('theme', 'own-a');     // one of the family's own has the glass of the look it is based on
  assert.match(p.props['--wallGlass'], /^url\(data:image\/jpeg/);
  p.setting('theme', 'own-b');
  assert.equal(p.props['--wallGlass'], undefined);
});

test('wall: the shade over index.html\'s tiny copy goes once the glass is made', () => {
  const p = boot({ settings: { theme: 'tvosCrystal' } });
  p.props['--wallGlass'] = 'url(tiny)';
  p.props['--rawShade'] = 'rgba(0, 0, 0, 0.5)';
  p.Wall.init();
  p.advance(1000);
  assert.equal(p.props['--wallGlass'], 'url(tiny)');
  assert.ok(p.props['--rawShade'], 'the crossfade is not over');
  p.advance(5000);
  assert.match(p.props['--wallGlass'], /^url\(data:image\/jpeg/);
  assert.equal(p.props['--rawShade'], undefined);
});

test('wall: clear glass holds back the bright parts of its copy, and only those', () => {
  const made = [];
  const p = boot(), create = global.document.createElement;
  global.document.createElement = (tag) => { const e = create(tag); if (tag === 'canvas') made.push(e); return e; };
  p.Wall.init();
  p.advance(6000);
  p.setting('theme', 'tvos');
  p.setting('theme', 'tvosCrystal');
  assert.match(p.props['--wallGlass'], /^url\(data:image\/jpeg/);
  const put = made.map((e) => e.calls.filter((c) => c[0] === 'putImageData')).filter((c) => c.length);
  assert.equal(put.length, 1, 'the glass of the other themes is darkened by themes.css alone');
  const px = put[0][0][1], light = (i) => (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) / 255;
  assert.deepEqual(px.slice(0, 4), PIXELS.slice(0, 4), 'a dark place stays as it is');
  assert.ok(light(4) > light(0) && light(8) > light(4), 'what was lighter still is');
  assert.ok(light(8) <= 0.4, 'white: ' + light(8));
  assert.ok(px[12] > 2 * px[14], 'a colour keeps its hue');
  assert.deepEqual([3, 7, 11, 15].map((i) => px[i]), [255, 255, 255, 255]);
});

test('wall: the glass follows the photo once the crossfade is over, and goes with a black wallpaper', () => {
  const p = boot({ settings: { theme: 'aero' } });
  p.Wall.init();
  assert.equal(p.props['--wallGlass'], undefined);   // index.html's tiny copy stands in on a real page
  p.advance(6000);
  assert.ok(p.props['--wallGlass']);
  p.props['--wallGlass'] = 'old';
  p.Wall.next();
  assert.equal(p.props['--wallGlass'], 'old');
  p.advance(6000);
  assert.match(p.props['--wallGlass'], /^url\(/);
  p.setting('wallpaper', 'black');
  assert.equal(p.props['--wallGlass'], undefined);
});

test('wall: a sample card that is taken down leaves the glass too, and no late copy brings it back', () => {
  const p = boot({ settings: { wallpaper: 'family', theme: 'aero' }, family: SAMPLES, bing: [] });
  p.Wall.init();
  p.advance(6000);
  assert.ok(p.props['--wallGlass']);
  p.setting('wallpaper', 'photo');   // Bing has nothing (no network), and a sample is not for this mode
  assert.deepEqual(p.shown(), []);
  assert.equal(p.props['--wallGlass'], undefined);
  p.advance(6000);
  assert.equal(p.props['--wallGlass'], undefined);
});

test('wall: black chosen while the glass is still to be made: none is made', () => {
  const p = boot({ settings: { theme: 'aero' } });
  p.Wall.init();
  p.setting('wallpaper', 'black');
  p.advance(6000);
  assert.equal(p.props['--wallGlass'], undefined);
  p.setting('theme', 'classic');
  p.setting('theme', 'aero');
  assert.equal(p.props['--wallGlass'], undefined);
});

test('wall: a photo whose pixels cannot be read leaves the glass tinted only', () => {
  const p = boot({ settings: { theme: 'aero' } });
  p.Wall.init();
  p.advance(6000);
  assert.ok(p.props['--wallGlass']);   // of the photo before: it must not stay under the panes
  const create = global.document.createElement;
  global.document.createElement = (tag) => Object.assign(create(tag), { toDataURL() { throw new Error('tainted'); } });
  p.setting('theme', 'tvos');
  assert.equal(p.props['--wallGlass'], undefined);
});

// ---- cover: a photo is never stretched ------------------------------------------------------------

test('wall: cover() crops around the centre and keeps the frame\'s proportions', () => {
  const { Wall } = boot();
  assert.deepEqual(Wall.cover(1920, 1080, 1920, 1080), { sx: 0, sy: 0, sw: 1920, sh: 1080 });
  assert.deepEqual(Wall.cover(3840, 2160, 1920, 1080), { sx: 0, sy: 0, sw: 3840, sh: 2160 });   // scaled down, whole
  assert.deepEqual(Wall.cover(640, 360, 1920, 1080), { sx: 0, sy: 0, sw: 640, sh: 360 });       // scaled up, whole
  assert.deepEqual(Wall.cover(4000, 3000, 1920, 1080), { sx: 0, sy: 375, sw: 4000, sh: 2250 });   // 4:3: top and bottom go
  assert.deepEqual(Wall.cover(3840, 1080, 1920, 1080), { sx: 960, sy: 0, sw: 1920, sh: 1080 });   // panorama: the sides go
  assert.deepEqual(Wall.cover(1080, 1920, 1920, 1080), { sx: 0, sy: 656.25, sw: 1080, sh: 607.5 });   // a phone photo
});

test('wall: cover() never changes the proportions, whatever the photo', () => {
  const { Wall } = boot();
  for (const [w, h] of [[1, 1], [5000, 300], [300, 5000], [1921, 1080], [1920, 1081], [1333, 2000], [6000, 4000], [97, 13]]) {
    const r = Wall.cover(w, h, 1920, 1080);
    assert.ok(Math.abs(r.sw / r.sh - 1920 / 1080) < 1e-9, w + '×' + h + ' keeps 16:9');
    assert.ok(r.sx >= 0 && r.sy >= 0 && r.sx + r.sw <= w + 1e-9 && r.sy + r.sh <= h + 1e-9, w + '×' + h + ' stays inside the photo');
    assert.ok(Math.abs(r.sw - w) < 1e-9 || Math.abs(r.sh - h) < 1e-9, w + '×' + h + ' uses one full side');
    assert.ok(Math.abs(r.sx * 2 + r.sw - w) < 1e-9 && Math.abs(r.sy * 2 + r.sh - h) < 1e-9, w + '×' + h + ' is centred');
  }
  for (const [w, h] of [[0, 1080], [1920, 0], [NaN, 5], [undefined, undefined], [-4, 3]]) assert.equal(Wall.cover(w, h, 1920, 1080), null);
});

test('wall: the photo is painted cover-cropped under one light, even veil and nothing else', () => {
  const { Wall, els } = boot();
  Wall.init();
  const painted = els.wallB.calls;
  assert.deepEqual(painted.filter((c) => c[0] === 'drawImage'), [['drawImage', BING[0].url, 0, 0, 1920, 1080, 0, 0, 1920, 1080]]);
  const fills = painted.filter((c) => c[0] === 'fillStyle').map((c) => c[1]);
  assert.equal(fills.length, 2);                              // the ink under the photo, the veil over it
  assert.match(fills[1], /^rgba\(15, 11, 8, 0\.1\d*\)$/);     // about 12 %: the pages lay their own scrims
  assert.equal(painted[painted.length - 1][0], 'fillRect');
  assert.deepEqual(painted[painted.length - 1].slice(1), [0, 0, 1920, 1080]);
});

// ---- due: when the photo changes ------------------------------------------------------------------

test('wall: due() measures from the time the photo came', () => {
  const { Wall } = boot();
  const at = new RealDate(2026, 11, 25, 20, 0, 0).getTime();
  const o = { mode: 'photo', every: 60, pin: '', at };
  assert.equal(Wall.due(o, at), false);
  assert.equal(Wall.due(o, at + 59 * MIN + 59000), false);
  assert.equal(Wall.due(o, at + 60 * MIN), true);
  assert.equal(Wall.due(o, at + 9 * HOUR), true);                                   // the TV was off all night
  assert.equal(Wall.due(Object.assign({}, o, { every: 5 }), at + 5 * MIN), true);
  assert.equal(Wall.due(Object.assign({}, o, { every: 180 }), at + 179 * MIN), false);
  assert.equal(Wall.due(Object.assign({}, o, { every: '15' }), at + 15 * MIN), true);   // a setting stored as text
  for (const mode of ['mix', 'family']) assert.equal(Wall.due(Object.assign({}, o, { mode }), at + 60 * MIN), true, mode);
  assert.equal(Wall.due(Object.assign({}, o, { at: 0 }), at), true);               // nothing was ever shown
});

test('wall: due() in daily mode is about the date, not about 24 hours', () => {
  const { Wall } = boot();
  const day = (d, h, m) => new RealDate(2026, 11, d, h, m, 0).getTime();
  const o = { mode: 'photo', every: 0, pin: '', at: day(25, 0, 5) };
  assert.equal(Wall.due(o, day(25, 23, 59)), false);                       // almost a day later, same date
  assert.equal(Wall.due(o, day(26, 0, 0)), true);                          // midnight
  assert.equal(Wall.due({ mode: 'photo', every: 0, pin: '', at: day(25, 23, 58) }, day(26, 0, 1)), true);   // three minutes, another date
  assert.equal(Wall.due({ mode: 'family', every: 0, pin: '', at: day(25, 23, 58) }, day(25, 23, 59)), false);
  const newYear = new RealDate(2027, 0, 1, 0, 0, 30).getTime();
  assert.equal(Wall.due({ mode: 'photo', every: 0, pin: '', at: day(31, 23, 59) }, newYear), true);
});

test('wall: due() is never true for a kept photo or the black wallpaper, and survives a wrong clock', () => {
  const { Wall } = boot();
  const at = new RealDate(2026, 11, 25, 20, 0, 0).getTime();
  assert.equal(Wall.due({ mode: 'photo', every: 60, pin: bingUrl('A'), at }, at + 30 * HOUR), false);
  assert.equal(Wall.due({ mode: 'photo', every: 0, pin: bingUrl('A'), at }, at + 30 * HOUR), false);
  assert.equal(Wall.due({ mode: 'black', every: 60, pin: '', at }, at + 30 * HOUR), false);
  assert.equal(Wall.due({ mode: 'sky', every: 60, pin: '', at }, at + 30 * HOUR), false);     // a mode this version does not have
  // Stamped in the future (the clock was wrong then, or is now): it must not stay up until that day comes.
  assert.equal(Wall.due({ mode: 'photo', every: 60, pin: '', at: at + 400 * 24 * HOUR }, at), true);
  // …but the clock being set back by a few seconds is not that.
  assert.equal(Wall.due({ mode: 'photo', every: 60, pin: '', at: at + 20000 }, at), false);
});

// ---- the photo list per mode ----------------------------------------------------------------------

const fam = (n) => Array.from({ length: n }, (x, i) => ({ url: 'idb:p' + (i + 1), title: 'Ảnh gia đình', date: '0000-00-00' }));
const urls = (list) => list.map((p) => p.url.replace(/^.*OHR\.(\w+?)_.*$/, '$1'));

test('wall: poolFor() photo = Bing newest first, in an order that does not depend on how the list arrived', () => {
  const { Wall } = boot();
  const same = [photo('Zebra', '2026-12-24'), photo('Ant', '2026-12-24')];
  const list = [BING[2], same[0], BING[0], BING[3], same[1], BING[1]];
  const want = ['A', 'Ant', 'B', 'Zebra', 'C', 'D'];   // the same date: by address
  assert.deepEqual(urls(Wall.poolFor('photo', list, fam(2))), want);
  assert.deepEqual(urls(Wall.poolFor('photo', list.slice().reverse(), [])), want);
  assert.equal(list[0], BING[2]);                                     // the caller's list is left as it was
});

test('wall: poolFor() mix = two Bing photos, then one of the family\'s, taking turns', () => {
  const { Wall } = boot();
  const six = BING.concat([photo('E', '2026-12-21'), photo('F', '2026-12-20')]);
  assert.deepEqual(urls(Wall.poolFor('mix', six, fam(2))), ['A', 'B', 'idb:p1', 'C', 'D', 'idb:p2', 'E', 'F', 'idb:p1']);
  assert.deepEqual(urls(Wall.poolFor('mix', BING.slice(0, 3), fam(1))), ['A', 'B', 'idb:p1', 'C']);
  assert.deepEqual(urls(Wall.poolFor('mix', BING, [])), ['A', 'B', 'C', 'D']);          // no family photos: Bing alone
  assert.deepEqual(urls(Wall.poolFor('mix', [], fam(2))), ['idb:p1', 'idb:p2']);        // no network yet: the family's
});

test('wall: poolFor() family = the family\'s photos; a mode with nothing of its own borrows rather than show nothing', () => {
  const { Wall } = boot();
  assert.deepEqual(urls(Wall.poolFor('family', BING, fam(3))), ['idb:p1', 'idb:p2', 'idb:p3']);
  assert.deepEqual(urls(Wall.poolFor('family', BING, [])), ['A', 'B', 'C', 'D']);
  assert.deepEqual(urls(Wall.poolFor('photo', [], fam(2))), ['idb:p1', 'idb:p2']);
  assert.deepEqual(Wall.poolFor('photo', [], []), []);
  assert.deepEqual(Wall.poolFor('family', [], []), []);
});

test('wall: galleryList() has every photo on hand, the family\'s first when the wallpaper uses them', () => {
  const { Wall } = boot();
  const bing = BING.slice().reverse();
  assert.deepEqual(urls(Wall.galleryList('photo', bing, fam(2))), ['A', 'B', 'C', 'D', 'idb:p1', 'idb:p2']);
  assert.deepEqual(urls(Wall.galleryList('black', bing, fam(2))), ['A', 'B', 'C', 'D', 'idb:p1', 'idb:p2']);
  assert.deepEqual(urls(Wall.galleryList('mix', bing, fam(2))), ['idb:p1', 'idb:p2', 'A', 'B', 'C', 'D']);
  assert.deepEqual(urls(Wall.galleryList('family', bing, fam(2))), ['idb:p1', 'idb:p2', 'A', 'B', 'C', 'D']);
  assert.deepEqual(Wall.galleryList('photo', [], []), []);
});

// ---- gallery: where focus goes ----------------------------------------------------------------------

test('wall: move() in the gallery grid, four to a row', () => {
  const { Wall } = boot();
  const go = (i, action, n) => Wall.move(i, action, n === undefined ? 10 : n, 4);   // rows: 0-3, 4-7, 8-9
  assert.equal(go(1, 'right'), 2);
  assert.equal(go(3, 'right'), 3);         // the end of a row: no wrap to the next
  assert.equal(go(9, 'right'), 9);         // the last photo of a short row
  assert.equal(go(8, 'right'), 9);
  assert.equal(go(5, 'left'), 4);
  assert.equal(go(4, 'left'), 4);
  assert.equal(go(6, 'up'), 2);
  assert.equal(go(2, 'up'), 2);            // the first row: stays (the gallery has nothing above)
  assert.equal(go(1, 'down'), 5);
  assert.equal(go(5, 'down'), 9);
  assert.equal(go(6, 'down'), 9);          // nothing below in that column: the last photo
  assert.equal(go(7, 'down'), 9);
  assert.equal(go(9, 'down'), 9);          // the last row: stays
  assert.equal(go(8, 'down'), 8);
  assert.equal(go(3, 'ok'), 3);            // not a move
  assert.equal(go(0, 'down', 1), 0);
  assert.equal(go(0, 'right', 1), 0);
  assert.equal(go(0, 'down', 0), 0);       // an empty gallery
});

test('wall: move() with CH+ / CH− goes a screenful (three rows), in the same column', () => {
  const { Wall } = boot();
  const go = (i, action) => Wall.move(i, action, 30, 4);   // rows of 4; the last row is 28-29
  assert.equal(go(1, 'chdown'), 13);
  assert.equal(go(13, 'chdown'), 25);
  assert.equal(go(25, 'chdown'), 29);      // the last row, as far as it reaches
  assert.equal(go(26, 'chdown'), 29);
  assert.equal(go(29, 'chdown'), 29);
  assert.equal(go(18, 'chdown'), 29);      // two rows down, then the short last row
  assert.equal(go(29, 'chup'), 17);
  assert.equal(go(17, 'chup'), 5);
  assert.equal(go(5, 'chup'), 1);          // only one row above: that far
  assert.equal(go(1, 'chup'), 1);
});

test('wall: the gallery scrolls so the focused row is in the middle, and only nearby rows exist', () => {
  const { Wall } = boot();
  // topRow(row, rows, visible)
  assert.equal(Wall.topRow(0, 8, 3), 0);
  assert.equal(Wall.topRow(1, 8, 3), 0);
  assert.equal(Wall.topRow(2, 8, 3), 1);
  assert.equal(Wall.topRow(6, 8, 3), 5);
  assert.equal(Wall.topRow(7, 8, 3), 5);   // the last row: nothing scrolls past the end
  assert.equal(Wall.topRow(1, 2, 3), 0);   // fewer rows than fit
  assert.equal(Wall.topRow(0, 0, 3), 0);
  // windowOf(top, n, cols, visible): the rows on screen and one above and below
  assert.deepEqual(Wall.windowOf(0, 30, 4, 3), [0, 16]);
  assert.deepEqual(Wall.windowOf(1, 30, 4, 3), [0, 20]);
  assert.deepEqual(Wall.windowOf(3, 30, 4, 3), [8, 28]);
  assert.deepEqual(Wall.windowOf(5, 30, 4, 3), [16, 30]);
  assert.deepEqual(Wall.windowOf(0, 3, 4, 3), [0, 3]);
  assert.deepEqual(Wall.windowOf(0, 0, 4, 3), [0, 0]);
});

// ---- the pipeline -----------------------------------------------------------------------------------

test('wall: first start shows the newest Bing photo on the back canvas and remembers it', () => {
  const p = boot();
  p.Wall.init();
  assert.deepEqual(p.net.loads, [BING[0].url]);
  assert.deepEqual(p.shown(), ['wallB']);                      // #wallA is the front until the first crossfade
  assert.equal(p.els.wallB.style.display, 'block');
  assert.ok(p.body.classList.contains('photoWall'));
  assert.ok(!p.body.classList.contains('blackWall'));
  assert.deepEqual(p.stored('wall'), { url: BING[0].url, at: p.clock.now, mode: 'photo', i: 0 });
  p.advance(3000);
  assert.equal(p.els.wallA.style.display, 'none');             // only one canvas is laid out after the fade
  assert.equal(p.els.wallPre.style.display, 'none');           // the preview layer is gone
  assert.equal(p.stored('wallThumb'), 'data:image/jpeg;base64,thumb');
  assert.deepEqual(p.els.wallB.calls.filter((c) => c[0] === 'drawImage').length, 1);
  p.Wall.init();                                               // a second init changes nothing
  assert.equal(p.net.loads.length, 1);
});

test('wall: before init() nothing happens, whatever is called', () => {
  const p = boot();
  p.Wall.resume();
  p.Wall.next();
  p.Wall.noteInput();
  p.Wall.closeGallery();
  p.Core.emit('settings', 'wallpaper');
  assert.equal(p.Wall.galleryOpen(), false);
  assert.equal(p.Wall.key('ok', 'down'), false);
  assert.equal(p.net.loads.length, 0);
  assert.equal(p.net.pools, 0);
  assert.equal(p.body.className, '');
});

test('wall: a restart brings back the photo that was up, and its time still counts', () => {
  const at = new RealDate(2026, 11, 25, 20, 0, 0);
  const cameAt = at.getTime() - 40 * MIN;
  const p = boot({ at, stored: { wall: { url: BING[2].url, at: cameAt, mode: 'photo', i: 2 } } });
  p.Wall.init();
  assert.deepEqual(p.net.loads, [BING[2].url]);
  assert.equal(p.stored('wall').at, cameAt);
  assert.equal(p.Wall.state().index, 2);
  p.advance(19 * MIN);
  assert.equal(p.net.loads.length, 1);                         // 59 minutes: not yet
  p.advance(MIN + 10000);
  assert.deepEqual(p.net.loads, [BING[2].url, BING[3].url]);   // the hour is up: the next in the list
  assert.deepEqual(p.shown(), ['wallA']);
  assert.equal(p.stored('wall').i, 3);
  p.advance(61 * MIN);
  assert.equal(p.net.loads[2], BING[0].url);                   // after the last comes the first
});

test('wall: a photo that was due while the app was closed changes at the start', () => {
  const at = new RealDate(2026, 11, 25, 20, 0, 0);
  const p = boot({ at, stored: { wall: { url: BING[1].url, at: at.getTime() - 5 * HOUR, mode: 'photo', i: 1 } } });
  p.Wall.init();
  assert.deepEqual(p.net.loads, [BING[2].url]);
  assert.equal(p.stored('wall').at, at.getTime());
});

test('wall: a stored photo of another mode is not brought back', () => {
  const p = boot({ settings: { wallpaper: 'family' }, family: FAMILY,
    stored: { wall: { url: BING[1].url, at: new RealDate(2026, 11, 25, 19, 50).getTime(), mode: 'photo', i: 1 } } });
  p.Wall.init();
  assert.deepEqual(p.net.loads, [FAMILY[0]]);
  assert.equal(p.net.pools, 0);                                // the family's own: Bing is not asked
});

test('wall: resume() changes a photo whose time ran out while the page was frozen, measured with the clock', () => {
  const p = boot();
  p.Wall.init();
  p.sleep(3 * HOUR);                                           // Art Mode: no timer ran
  assert.equal(p.net.loads.length, 1);
  p.Wall.resume();
  assert.deepEqual(p.net.loads, [BING[0].url, BING[1].url]);
  assert.equal(p.stored('wall').at, p.clock.now);
  p.Wall.resume();                                             // not due any more: nothing
  p.advance(30 * MIN);
  p.Wall.resume();
  assert.equal(p.net.loads.length, 2);
});

test('wall: without resume() the first tick after a long freeze catches up, once', () => {
  const p = boot();
  p.Wall.init();
  p.sleep(7 * HOUR);
  p.advance(10000);
  assert.deepEqual(p.net.loads, [BING[0].url, BING[1].url]);
  p.advance(5 * MIN);
  assert.equal(p.net.loads.length, 2);
});

test('wall: the rotation waits 5 s after the last key, and does not run behind the gallery or a hidden page', () => {
  const p = boot();
  p.Wall.init();
  p.advance(60 * MIN - 5000);
  for (let i = 0; i < 12; i++) { p.Wall.noteInput(); p.advance(4000); }   // someone is navigating
  assert.equal(p.net.loads.length, 1);
  p.advance(15000);
  assert.equal(p.net.loads.length, 2);

  p.Wall.dueNow();
  global.document.hidden = true;
  p.advance(60000);
  assert.equal(p.net.loads.length, 2);
  global.document.hidden = false;
  p.Wall.openGallery();
  p.advance(60000);
  assert.equal(p.net.loads.length, 2);
  p.Wall.closeGallery();
  p.advance(10000);
  assert.equal(p.net.loads.length, 3);
});

test('wall: daily mode changes at midnight, to the new day\'s photo when Bing has one', () => {
  const p = boot({ settings: { wallpaperEvery: 0 }, at: new RealDate(2026, 11, 25, 23, 50, 0) });
  p.Wall.init();
  p.advance(9 * MIN);
  assert.equal(p.net.loads.length, 1);                         // 23:59, still the 25th
  const pools = p.net.pools;
  p.net.bing.push(photo('New', '2026-12-26'));
  p.advance(2 * MIN);                                          // 00:01
  assert.equal(p.net.pools, pools + 1);                        // a new day: the list is read again first
  assert.deepEqual(p.net.loads, [BING[0].url, bingUrl('New')]);
  assert.equal(p.Wall.state().index, 0);
  p.advance(23 * HOUR + 50 * MIN);                             // 23:51 on the 26th
  assert.equal(p.net.loads.length, 2);
});

test('wall: daily mode without a new photo (no network at midnight) still moves on, and family photos take turns', () => {
  const p = boot({ settings: { wallpaperEvery: 0 }, at: new RealDate(2026, 11, 25, 23, 50, 0) });
  p.Wall.init();
  p.advance(11 * MIN);
  assert.deepEqual(p.net.loads, [BING[0].url, BING[1].url]);
  p.advance(24 * HOUR);                                        // the day after: today's photo is first again
  assert.equal(p.net.loads[2], BING[0].url);

  const f = boot({ settings: { wallpaperEvery: 0, wallpaper: 'family' }, family: FAMILY, at: new RealDate(2026, 11, 25, 23, 50, 0) });
  f.Wall.init();
  f.advance(11 * MIN);
  f.advance(24 * HOUR);
  f.advance(24 * HOUR);
  assert.deepEqual(f.net.loads, [FAMILY[0], FAMILY[1], FAMILY[0], FAMILY[1]]);
});

test('wall: a kept photo stays whatever the time, and survives a restart', () => {
  const at = new RealDate(2026, 11, 25, 20, 0, 0);
  const p = boot({ at, settings: { wallpaperPin: BING[3].url },
    stored: { wall: { url: BING[3].url, at: at.getTime() - 9 * HOUR, mode: 'photo', i: 3 } } });
  p.Wall.init();
  assert.deepEqual(p.net.loads, [BING[3].url]);
  assert.equal(p.stored('wall').at, at.getTime() - 9 * HOUR);   // its time is kept: release it and the clock carries on
  p.advance(30 * HOUR);
  p.sleep(50 * HOUR);
  p.Wall.resume();
  p.advance(HOUR);
  assert.equal(p.net.loads.length, 1);
  assert.equal(p.Wall.state().due, false);
});

test('wall: a kept photo is not loaded again when only the photo mode changes', () => {
  const p = boot({ settings: { wallpaperPin: BING[1].url }, family: FAMILY });
  p.Wall.init();
  p.advance(5000);
  p.setting('wallpaper', 'family');
  p.setting('wallpaper', 'mix');
  assert.deepEqual(p.net.loads, [BING[1].url]);
  assert.equal(p.stored('wall').mode, 'mix');
  assert.equal(p.Wall.state().pool, 6);                        // the list is the new mode's
});

test('wall: a kept photo that cannot be loaded any more gives way to the list', () => {
  const p = boot({ settings: { wallpaperPin: 'idb:gone' } });
  p.net.broken.add('idb:gone');
  p.Wall.init();
  assert.deepEqual(p.net.loads, ['idb:gone', BING[0].url]);
  assert.deepEqual(p.shown(), ['wallB']);
});

test('wall: next() shows the next photo at once, names it in a toast and ends a pin', () => {
  const p = boot({ settings: { wallpaperPin: BING[1].url } });
  p.Wall.init();
  p.advance(5000);
  p.Wall.next();
  assert.equal(p.Core.settings.wallpaperPin, '');
  assert.equal(p.stored('settings').wallpaperPin, '');
  assert.deepEqual(p.events, ['wallpaperPin']);
  assert.deepEqual(p.net.loads, [BING[1].url, BING[2].url]);
  assert.equal(p.toast(), 'Ảnh C');
  assert.equal(p.stored('wall').at, p.clock.now);              // its hour starts now
  p.advance(5000);
  p.Wall.next();
  p.advance(5000);
  p.Wall.next();
  assert.equal(p.net.loads[3], BING[0].url);                   // round the end of the list
  assert.equal(p.toast(), 'Ảnh A');
});

test('wall: next() during a crossfade waits for it instead of painting the canvas that is fading out', () => {
  const p = boot();
  p.Wall.init();
  p.advance(100);
  p.Wall.next();
  assert.deepEqual(p.shown(), ['wallB']);                      // the first photo is still fading in
  assert.equal(p.Wall.state().url, BING[0].url);
  p.advance(1600);
  assert.deepEqual(p.shown(), ['wallA']);
  assert.equal(p.Wall.state().url, BING[1].url);
});

test('wall: next() while a photo is loading says so and starts nothing else; the black wallpaper says why not', () => {
  const p = boot();
  p.Wall.init();
  p.advance(5000);
  p.net.hold = true;
  p.Wall.next();
  p.Wall.next();
  assert.equal(p.toast(), 'Đang đổi hình nền');
  assert.equal(p.net.loads.length, 2);
  p.net.release();
  assert.equal(p.Wall.state().url, BING[1].url);

  const b = boot({ settings: { wallpaper: 'black' } });
  b.Wall.init();
  b.Wall.next();
  assert.equal(b.toast(), 'Hình nền đang để màu đen');
  assert.equal(b.net.loads.length, 0);
});

test('wall: a photo that does not load is skipped, three times at most', () => {
  const p = boot();
  p.net.broken.add(BING[0].url).add(BING[1].url);
  p.Wall.init();
  assert.deepEqual(p.net.loads, [BING[0].url, BING[1].url, BING[2].url]);
  assert.equal(p.Wall.state().index, 2);

  const all = boot({ bing: BING.concat([photo('E', '2026-12-21'), photo('F', '2026-12-20')]) });
  all.net.bing.forEach((x) => all.net.broken.add(x.url));
  all.Wall.init();
  assert.equal(all.net.loads.length, 4);                       // the first and three more, then it gives up
  assert.deepEqual(all.shown(), []);
  all.advance(5000);
  all.Wall.next();
  assert.equal(all.toast(), 'Không tải được ảnh');
});

test('wall: after photos failed in a row the rotation rests a minute instead of trying every tick', () => {
  const p = boot();
  p.Wall.init();
  p.advance(5000);
  BING.forEach((x) => p.net.broken.add(x.url));                // the network went away, nothing else is cached
  p.Wall.dueNow();
  p.advance(10000);
  assert.equal(p.net.loads.length, 5);                         // the next photo and three more
  p.advance(50000);
  assert.equal(p.net.loads.length, 5);
  assert.deepEqual(p.shown(), ['wallB']);                      // the photo that is up stays up
  p.advance(20000);
  assert.equal(p.net.loads.length, 9);                         // a minute later: once more
  p.net.broken.clear();
  p.advance(70000);
  assert.equal(p.net.loads.length, 10);
  assert.deepEqual(p.shown(), ['wallA']);
  p.Wall.dueNow();
  p.advance(10000);
  assert.equal(p.net.loads.length, 11);                        // back to normal
});

test('wall: while the list comes from the network the saved photo is already up, and Bing is asked once', () => {
  const at = new RealDate(2026, 11, 25, 20, 0, 0);
  const cameAt = at.getTime() - 20 * MIN;
  const p = boot({ at, slow: true, stored: { wall: { url: BING[1].url, at: cameAt, mode: 'photo', i: 1 } } });
  p.Wall.init();
  assert.deepEqual(p.net.loads, [BING[1].url]);                // from the TV's cache, before any answer
  assert.deepEqual(p.shown(), ['wallB']);
  assert.equal(p.stored('wall').at, cameAt);
  let closed = 0;
  p.Wall.openGallery(() => closed++);                          // the gallery and a resume want the list too
  p.Wall.resume();
  p.Wall.key('down', 'down');                                  // keys are the gallery's although it is still empty
  assert.equal(p.els.gallery.querySelector('.glSub').textContent, 'Đang tải danh sách ảnh…');
  assert.equal(p.net.pools, 1);
  p.net.answer();
  assert.equal(p.net.loads.length, 1);                         // not due: the photo stays
  assert.equal(p.Wall.state().index, 1);
  assert.equal(p.els.glGrid.children.length, 4);
  assert.equal(p.Wall.state().galleryFocus, 1);                // on the photo that is up
  p.Wall.closeGallery();
  p.Wall.openGallery();                                        // again the same day: the list is known, no waiting
  assert.equal(p.net.pools, 1);
  assert.equal(p.els.glGrid.children.length, 4);
  p.Wall.closeGallery();
  assert.equal(closed, 0);
});

test('wall: the list arriving late finds a due photo, or a saved photo that is gone, and moves on', () => {
  const at = new RealDate(2026, 11, 25, 20, 0, 0);
  const due = boot({ at, slow: true, stored: { wall: { url: BING[1].url, at: at.getTime() - 2 * HOUR, mode: 'photo', i: 1 } } });
  due.Wall.init();
  due.advance(3000);
  due.net.answer();
  assert.deepEqual(due.net.loads, [BING[1].url, BING[2].url]);

  const gone = boot({ at, slow: true, stored: { wall: { url: bingUrl('Old'), at: at.getTime() - 10 * MIN, mode: 'photo', i: 7 } } });
  gone.net.broken.add(bingUrl('Old'));
  gone.Wall.init();
  assert.deepEqual(gone.shown(), []);
  gone.net.answer();
  assert.deepEqual(gone.net.loads, [bingUrl('Old'), BING[0].url]);
  assert.deepEqual(gone.shown(), ['wallB']);

  // Green before there is any list: one request, a word that it was understood, and the first photo follows.
  const first = boot({ slow: true });
  first.Wall.init();
  first.Wall.next();
  assert.equal(first.toast(), 'Đang đổi hình nền');
  assert.equal(first.net.pools, 1);
  first.net.answer();
  assert.deepEqual(first.net.loads, [BING[0].url]);
});

test('wall: no photo at all (no network, nothing stored) shows nothing and asks again later', () => {
  const p = boot({ bing: [] });
  p.Wall.init();
  assert.equal(p.net.loads.length, 0);
  p.Wall.next();
  assert.equal(p.toast(), 'Chưa có ảnh nào');
  p.net.bing = BING.slice();
  p.advance(5 * MIN + 10000);
  assert.deepEqual(p.net.loads, [BING[0].url]);
});

test('wall: the black wallpaper takes the photo away, and a photo mode brings back the one that was up', () => {
  const p = boot({ settings: { wallpaper: 'black' } });
  p.Wall.init();
  assert.ok(p.body.classList.contains('blackWall'));
  assert.equal(p.els.wallPre.style.display, 'none');
  assert.equal(p.net.loads.length, 0);
  p.advance(3 * HOUR);
  assert.equal(p.net.loads.length, 0);                         // nothing rotates behind black

  p.setting('wallpaper', 'photo');
  assert.ok(!p.body.classList.contains('blackWall'));
  assert.deepEqual(p.net.loads, [BING[0].url]);
  p.advance(5000);
  p.Wall.next();
  p.advance(5000);
  p.setting('wallpaper', 'black');
  assert.deepEqual(p.shown(), []);
  assert.ok(!p.body.classList.contains('photoWall'));
  p.setting('wallpaper', 'photo');
  assert.equal(p.net.loads[p.net.loads.length - 1], BING[1].url);   // the photo from before, not the first again
});

test('wall: another photo mode keeps the photo when the new list has it too', () => {
  const p = boot({ family: FAMILY });
  p.Wall.init();
  p.advance(5000);
  p.setting('wallpaper', 'mix');
  assert.equal(p.net.loads.length, 1);                         // the same Bing photo: no reload, no crossfade
  assert.equal(p.stored('wall').mode, 'mix');                  // …and a restart in 'mix' finds it
  p.setting('wallpaper', 'family');
  assert.deepEqual(p.net.loads, [BING[0].url, FAMILY[0]]);
  p.advance(5000);
  p.setting('wallpaper', 'mix');
  assert.equal(p.net.loads.length, 2);                         // a family photo is in 'mix' as well
  p.advance(5000);
  p.setting('wallpaper', 'photo');
  assert.equal(p.net.loads[2], BING[0].url);
});

test('wall: a mode change while a photo is loading wins over that load', () => {
  const p = boot({ family: FAMILY });
  p.Wall.init();
  p.advance(5000);
  p.net.hold = true;
  p.Wall.next();                                               // Bing photo B is on its way
  p.setting('wallpaper', 'family');
  p.net.release();
  p.net.hold = false;
  p.net.release();
  assert.equal(p.Wall.state().url, FAMILY[0]);
});

test('wall: changing how often the photo changes does not change it there and then', () => {
  const p = boot();
  p.Wall.init();
  p.advance(20 * MIN);
  p.setting('wallpaperEvery', 15);
  assert.equal(p.net.loads.length, 1);
  p.advance(10000);
  assert.equal(p.net.loads.length, 2);                         // 20 minutes is more than 15: at the next quiet tick
});

test('wall: photos from the phone join the list, and a kept photo the phone deleted is released', () => {
  const p = boot({ settings: { wallpaper: 'family', wallpaperPin: 'idb:p1' }, family: ['idb:p1', 'idb:p2'] });
  p.Wall.init();
  assert.deepEqual(p.net.loads, ['idb:p1']);
  global.CONFIG.familyPhotos = ['idb:p2', 'idb:p3'];           // what profile.js does before the event
  p.Core.emit('settings', 'profile');
  assert.equal(p.Core.settings.wallpaperPin, '');
  assert.deepEqual(p.events, ['profile', 'wallpaperPin']);
  assert.equal(p.Wall.state().pool, 2);
  assert.deepEqual(p.net.loads, ['idb:p1', 'idb:p2']);         // the deleted photo leaves the screen at once
  p.advance(61 * MIN);
  assert.equal(p.net.loads[2], 'idb:p3');
});

test('wall: the phone\'s photos replace a stand-in on screen at once; other profile news changes nothing', () => {
  // "Ảnh gia đình" without a family photo and without Bing: the sample cards stand in.
  const p = boot({ settings: { wallpaper: 'family' }, family: SAMPLES, bing: [] });
  p.Wall.init();
  p.advance(5000);
  p.Core.emit('settings', 'profile');                          // a birthday, a city: the photos are the same
  assert.equal(p.net.loads.length, 1);
  global.CONFIG.familyPhotos = ['idb:p1', 'idb:p2'];
  p.Core.emit('settings', 'profile');
  assert.deepEqual(p.net.loads, [SAMPLES[0], 'idb:p1']);
  assert.equal(p.Wall.state().lent, false);

  // The same when Bing's photos stood in for the family's.
  const g = boot({ settings: { wallpaper: 'family' }, family: SAMPLES });
  g.Wall.init();
  g.advance(5000);
  assert.equal(g.Wall.state().url, BING[0].url);
  assert.equal(g.Wall.state().lent, true);
  global.CONFIG.familyPhotos = ['idb:p1'];
  g.Core.emit('settings', 'profile');
  assert.deepEqual(g.net.loads, [BING[0].url, 'idb:p1']);

  // A family photo picked in the gallery while the wallpaper is Bing's stays as long as the family still has it.
  const q = boot({ family: FAMILY });
  q.Wall.init();
  q.advance(5000);
  q.Wall.openGallery();
  q.Wall.key('down', 'down');
  q.Wall.key('ok', 'down');
  q.Wall.key('ok', 'up');
  q.Wall.key('ok', 'down');
  assert.equal(q.Wall.state().url, FAMILY[0]);
  q.advance(5000);
  q.Core.emit('settings', 'profile');
  assert.equal(q.Wall.state().url, FAMILY[0]);
  // In black mode nothing is loaded for it.
  const b = boot({ settings: { wallpaper: 'black' }, family: FAMILY });
  b.Wall.init();
  b.Core.emit('settings', 'profile');
  assert.equal(b.net.loads.length, 0);
  assert.equal(b.net.pools, 0);
});

// ---- the sample cards are not photos, and a stand-in gives way ---------------------------------------

test('wall: familyOf() leaves the sample cards out, except as the last stand-in of "Ảnh gia đình"', () => {
  const { Wall } = boot();
  const card = (u) => ({ url: u, title: 'Ảnh gia đình', date: '0000-00-00' });
  const samples = SAMPLES.map(card), house = FAMILY.map(card), phone = fam(2);
  const names = (list) => list.map((p) => p.url);
  for (const mode of ['photo', 'mix', 'family']) {
    assert.deepEqual(names(Wall.familyOf(mode, samples.concat(phone), BING)), ['idb:p1', 'idb:p2'], mode);
    assert.deepEqual(names(Wall.familyOf(mode, samples.concat(house), [])), FAMILY, mode);
    assert.deepEqual(names(Wall.familyOf(mode, samples, BING)), [], mode);   // Bing's photos, not the cards
  }
  assert.deepEqual(names(Wall.familyOf('photo', samples, [])), []);          // never in place of Bing's photos
  assert.deepEqual(names(Wall.familyOf('mix', samples, [])), []);
  assert.deepEqual(names(Wall.familyOf('family', samples, [])), SAMPLES);    // nothing else at all
  assert.deepEqual(Wall.familyOf('family', [], []), []);
});

test('wall: the sample cards never join Bing\'s photos, in the rotation or in the gallery', () => {
  for (const mode of ['photo', 'mix', 'family']) {
    const p = boot({ settings: { wallpaper: mode }, family: SAMPLES });
    p.Wall.init();
    assert.equal(p.Wall.state().pool, 4, mode);
    for (let i = 0; i < 9; i++) { p.advance(5000); p.Wall.next(); }
    p.advance(13 * HOUR);
    assert.ok(p.net.loads.length >= 20, mode);
    assert.deepEqual(p.net.loads.filter((u) => /sample/.test(u)), [], mode);
    p.Wall.openGallery();
    assert.equal(p.els.glGrid.children.length, 4, mode);
    assert.equal(p.els.gallery.querySelector('.glSub').textContent, '4 ảnh, tự đổi mỗi giờ  ·  OK để chọn  ·  Back để đóng');
  }
});

test('wall: a first start without network shows no sample card, and Bing\'s photo comes five minutes later', () => {
  const p = boot({ family: SAMPLES, bing: [] });
  p.Wall.init();
  p.advance(4 * MIN);
  assert.deepEqual(p.net.loads, []);
  assert.equal(p.Wall.state().pool, 0);
  assert.deepEqual(p.shown(), []);
  p.Wall.openGallery();
  assert.equal(p.els.gallery.querySelector('.glSub').textContent, 'Chưa có ảnh nào  ·  Back để đóng');
  p.Wall.closeGallery();
  p.net.bing = BING.slice();                                   // the network is back
  p.advance(2 * MIN);
  assert.deepEqual(p.net.loads, [BING[0].url]);
});

test('wall: the family\'s photos standing in for Bing give way as soon as Bing answers, not hours later', () => {
  const p = boot({ family: FAMILY, bing: [] });
  p.Wall.init();
  assert.deepEqual(p.net.loads, [FAMILY[0]]);                  // rather than an empty screen
  assert.equal(p.Wall.state().lent, true);
  assert.equal(p.stored('wall').lent, true);
  p.advance(4 * MIN);
  const asked = p.net.pools;
  p.advance(2 * MIN);
  assert.equal(p.net.pools, asked + 1);                        // Bing is asked again after five minutes…
  assert.equal(p.net.loads.length, 1);                         // …and still has nothing: the stand-in stays
  p.net.bing = BING.slice();
  p.advance(5 * MIN);
  assert.deepEqual(p.net.loads, [FAMILY[0], BING[0].url]);     // at once: its hour is not over
  assert.equal(p.Wall.state().lent, false);
  assert.equal(p.stored('wall').lent, undefined);
  const n = p.net.pools;
  p.advance(2 * HOUR + 50 * MIN);
  assert.equal(p.net.pools, n);                                // Bing has answered: the list is read every three hours again

  // In 'mix' the family's photo belongs to the list Bing completes: it stays its time, as a photo like any other.
  const m = boot({ settings: { wallpaper: 'mix' }, family: FAMILY, bing: [] });
  m.Wall.init();
  assert.equal(m.Wall.state().lent, true);
  m.net.bing = BING.slice();
  m.advance(6 * MIN);
  assert.equal(m.Wall.state().pool, 6);                        // A B f1 C D f2: read after five minutes, not three hours
  assert.equal(m.net.loads.length, 1);
  assert.equal(m.Wall.state().lent, false);
  m.advance(55 * MIN);
  assert.deepEqual(m.net.loads, [FAMILY[0], BING[2].url]);     // the photo after it in the list
});

test('wall: "Ảnh gia đình" without a family photo borrows Bing\'s; without Bing either, the sample cards until it answers', () => {
  const p = boot({ settings: { wallpaper: 'family' }, family: SAMPLES, bing: [] });
  p.Wall.init();
  assert.deepEqual(p.net.loads, [SAMPLES[0]]);
  assert.equal(p.Wall.state().lent, true);
  p.Wall.openGallery();
  assert.equal(p.els.glGrid.children.length, 3);               // what the rotation shows can be seen here
  p.Wall.closeGallery();
  p.net.bing = BING.slice();
  p.advance(5 * MIN + 10000);
  assert.deepEqual(p.net.loads, [SAMPLES[0], BING[0].url]);
  assert.equal(p.Wall.state().lent, true);                     // Bing's photo stands in for the family's
  p.advance(61 * MIN);
  assert.equal(p.net.loads[2], BING[1].url);                   // a stand-in that is in the list takes its turn like any photo

  // The house's own photos: Bing is not asked at all, and nothing is a stand-in.
  const h = boot({ settings: { wallpaper: 'family' }, family: SAMPLES.concat(FAMILY) });
  h.Wall.init();
  h.advance(3 * HOUR + 10 * MIN);
  assert.deepEqual(h.net.loads, [FAMILY[0], FAMILY[1], FAMILY[0], FAMILY[1]]);
  assert.equal(h.net.pools, 0);
  assert.equal(h.Wall.state().lent, false);
});

test('wall: a stand-in from the last run gives way at the start; a photo picked on purpose does not', () => {
  const at = new RealDate(2026, 11, 25, 20, 0, 0), ago = at.getTime() - 10 * MIN;
  // A sample card left on screen by the version that still rotated them (no `lent` in its record).
  const old = boot({ at, family: SAMPLES, stored: { wall: { url: SAMPLES[0], at: ago, mode: 'photo', i: 4 } } });
  old.Wall.init();
  assert.deepEqual(old.net.loads, [BING[0].url]);

  const lent = boot({ at, family: FAMILY, stored: { wall: { url: FAMILY[1], at: ago, mode: 'photo', i: 1, lent: true } } });
  lent.Wall.init();
  assert.deepEqual(lent.net.loads, [BING[0].url]);

  // The list arrives late (a new day): the stand-in is up from the cache meanwhile, then gives way.
  const slow = boot({ at, slow: true, family: FAMILY, stored: { wall: { url: FAMILY[1], at: ago, mode: 'photo', i: 1, lent: true } } });
  slow.Wall.init();
  assert.deepEqual(slow.net.loads, [FAMILY[1]]);
  assert.equal(slow.Wall.state().lent, true);
  slow.advance(3000);
  slow.net.answer();
  assert.deepEqual(slow.net.loads, [FAMILY[1], BING[0].url]);

  // Still borrowed (no network this time either): it stays its time.
  const still = boot({ at, bing: [], family: FAMILY, stored: { wall: { url: FAMILY[1], at: ago, mode: 'photo', i: 1, lent: true } } });
  still.Wall.init();
  assert.deepEqual(still.net.loads, [FAMILY[1]]);
  assert.equal(still.stored('wall').at, ago);

  // A family photo picked in the gallery while the wallpaper is Bing's: not a stand-in, it stays its time.
  const mine = boot({ at, family: FAMILY, stored: { wall: { url: FAMILY[1], at: ago, mode: 'photo', i: -1 } } });
  mine.Wall.init();
  assert.deepEqual(mine.net.loads, [FAMILY[1]]);
  mine.advance(40 * MIN);
  assert.equal(mine.net.loads.length, 1);
  mine.advance(15 * MIN);
  assert.equal(mine.net.loads.length, 2);
});

test('wall: picking the stand-in in the gallery makes it the chosen photo', () => {
  const p = boot({ family: FAMILY, bing: [] });
  p.Wall.init();
  p.advance(5000);
  assert.equal(p.Wall.state().lent, true);
  p.Wall.openGallery();
  press(p.Wall, 'ok');
  press(p.Wall, 'ok');                                         // "Dùng ảnh này" on the photo that is up
  assert.equal(p.Wall.state().lent, false);
  p.net.bing = BING.slice();
  p.advance(6 * MIN);
  assert.equal(p.net.loads.length, 1);                         // it stays its hour, though Bing has answered
  p.advance(55 * MIN);
  assert.equal(p.net.loads.length, 2);
});

// ---- the gallery ------------------------------------------------------------------------------------

/** Send one press of a key (down and up); the answers of both. */
function press(Wall, action) { return [Wall.key(action, 'down'), Wall.key(action, 'up')]; }

const MANY = Array.from({ length: 30 }, (x, i) => photo('P' + String(i).padStart(2, '0'), '2026-12-' + String(25 - Math.floor(i / 2)).padStart(2, '0')));

test('wall: the gallery takes every key while it is open and none when it is not', () => {
  const p = boot();
  p.Wall.init();
  for (const a of ['left', 'ok', 'back', 'green', 'blue', '1']) assert.deepEqual(press(p.Wall, a), [false, false], a);
  let closed = 0;
  p.Wall.openGallery(() => closed++);
  assert.equal(p.Wall.galleryOpen(), true);
  assert.ok(!p.els.gallery.classList.contains('hidden'));
  for (const a of ['left', 'right', 'up', 'down', 'chup', 'chdown', 'green', 'blue', 'yellow', '1', 'play', 'info']) {
    assert.deepEqual(press(p.Wall, a), [true, true], a);
    assert.equal(p.Wall.key(a, 'repeat'), true, a);
  }
  assert.equal(p.Wall.galleryOpen(), true);
  assert.equal(closed, 0);
  assert.deepEqual(press(p.Wall, 'back'), [true, false]);      // closed on the press: the release is no longer its own
  assert.equal(p.Wall.galleryOpen(), false);
  assert.ok(p.els.gallery.classList.contains('hidden'));
  assert.equal(closed, 1);
  assert.equal(p.els.glGrid.children.length, 0);               // the thumbnails are let go
});

test('wall: the gallery opens on the photo that is up, with its badge, a caption per photo and the count', () => {
  const p = boot({ bing: MANY, family: FAMILY });
  p.Wall.init();
  p.advance(5000);
  p.Wall.next();
  p.advance(5000);
  p.Wall.next();                                               // the third photo is up
  p.Wall.openGallery();
  assert.equal(p.Wall.state().galleryFocus, 2);
  assert.equal(p.els.gallery.querySelector('.glSub').textContent, '32 ảnh, tự đổi mỗi giờ  ·  OK để chọn  ·  Back để đóng');
  const items = p.els.glGrid.children;
  assert.equal(items.length, 16);                              // three rows on screen and one below, not all 32
  assert.deepEqual(items.map((it) => it.style.left + ' ' + it.style.top).slice(0, 5), ['0px 0px', '440px 0px', '880px 0px', '1320px 0px', '0px 300px']);
  assert.equal(p.els.glGrid.style.transform, 'translate3d(0, 0px, 0)');
  assert.deepEqual(p.els.glGrid.find('focused').length, 1);
  assert.equal(items[2].find('focused').length, 1);
  assert.deepEqual(items[2].find('glBadge').map((b) => b.textContent), ['Đang dùng']);
  assert.equal(p.els.glGrid.find('glBadge').length, 1);
  assert.equal(items[2].find('glCap')[0].textContent, '24/12  ·  Ảnh P02');
  // Bing's small copy for the grid, never the full photo.
  assert.equal(items[0].children[0].children[0].src, 'https://www.bing.com/th?id=OHR.P00_ROW1_640x360.jpg');
});

test('wall: moving in the gallery scrolls by rows and keeps only nearby thumbnails', () => {
  const p = boot({ bing: MANY, family: FAMILY });      // 32 photos: 8 rows
  p.Wall.init();
  p.Wall.openGallery();
  const at = () => [p.Wall.state().galleryFocus, p.els.glGrid.style.transform, p.els.glGrid.children.length];
  press(p.Wall, 'down');
  assert.deepEqual(at(), [4, 'translate3d(0, 0px, 0)', 16]);
  press(p.Wall, 'down');
  assert.deepEqual(at(), [8, 'translate3d(0, -300px, 0)', 20]);
  press(p.Wall, 'right');
  p.Wall.key('down', 'down');
  p.Wall.key('down', 'repeat');                                // held: arrows repeat
  p.Wall.key('down', 'repeat');
  p.Wall.key('down', 'up');
  assert.deepEqual(at(), [21, 'translate3d(0, -1200px, 0)', 20]);
  press(p.Wall, 'chdown');
  assert.deepEqual(at(), [29, 'translate3d(0, -1500px, 0)', 16]);   // the last row; the grid stops at its end
  assert.equal(p.els.glGrid.find('focused').length, 1);
  press(p.Wall, 'chup');
  press(p.Wall, 'chup');
  press(p.Wall, 'chup');
  assert.deepEqual(at(), [1, 'translate3d(0, 0px, 0)', 16]);
  press(p.Wall, 'up');
  press(p.Wall, 'left');
  press(p.Wall, 'left');
  assert.equal(p.Wall.state().galleryFocus, 0);
});

test('wall: OK opens the menu, Back closes the menu first, then the gallery, then calls onClose', () => {
  const p = boot();
  p.Wall.init();
  let closed = 0;
  p.Wall.openGallery(() => closed++);
  press(p.Wall, 'right');
  p.Wall.key('ok', 'down');
  p.Wall.key('ok', 'repeat');                                  // OK held: it must not pick the first row
  p.Wall.key('ok', 'up');
  assert.equal(p.Wall.state().galleryMenu, 0);
  assert.ok(!p.els.glMenu.classList.contains('hidden'));
  assert.deepEqual(p.els.glMenu.find('glRowLabel').map((r) => r.textContent), ['Dùng ảnh này', 'Giữ cố định ảnh này', 'Xóa ảnh này']);
  assert.equal(p.els.glMenu.find('glTitle')[0].textContent, '24/12  ·  Ảnh B');
  p.Wall.key('up', 'repeat');                                  // held: stops at the ends
  assert.equal(p.Wall.state().galleryMenu, 0);
  press(p.Wall, 'up');                                         // pressed: goes round, both ways
  assert.equal(p.Wall.state().galleryMenu, 2);
  press(p.Wall, 'down');
  assert.equal(p.Wall.state().galleryMenu, 0);
  press(p.Wall, 'down');
  press(p.Wall, 'down');
  p.Wall.key('down', 'repeat');
  assert.equal(p.Wall.state().galleryMenu, 2);
  assert.deepEqual(p.els.glMenu.find('glRow').map((r) => r.classList.contains('focused')), [false, false, true]);
  press(p.Wall, 'right');                                      // not a key of the menu: nothing moves behind it
  assert.equal(p.Wall.state().galleryFocus, 1);
  press(p.Wall, 'back');
  assert.equal(p.Wall.state().galleryMenu, -1);
  assert.ok(p.els.glMenu.classList.contains('hidden'));
  assert.equal(p.Wall.galleryOpen(), true);
  assert.equal(closed, 0);
  press(p.Wall, 'back');
  assert.equal(p.Wall.galleryOpen(), false);
  assert.equal(closed, 1);
  assert.equal(p.net.loads.length, 1);                         // nothing was picked
});

test('wall: "Dùng ảnh này" shows the photo now and lets the rotation go on', () => {
  const p = boot({ settings: { wallpaperPin: BING[0].url } });
  p.Wall.init();
  p.advance(5000);
  let closed = 0;
  p.Wall.openGallery(() => closed++);
  assert.equal(p.els.gallery.querySelector('.glSub').textContent, 'Đang giữ cố định một ảnh  ·  OK để đổi hoặc bỏ cố định  ·  Back để đóng');
  assert.deepEqual(p.els.glGrid.find('glKept').map((b) => b.textContent), ['Cố định']);
  press(p.Wall, 'right');
  press(p.Wall, 'right');
  press(p.Wall, 'ok');
  assert.equal(p.els.glMenu.find('glRow').length, 4);          // a photo is kept: "Bỏ cố định" is offered
  press(p.Wall, 'ok');
  assert.equal(p.Wall.galleryOpen(), false);
  assert.equal(closed, 1);
  assert.equal(p.Core.settings.wallpaperPin, '');
  assert.deepEqual(p.events, ['wallpaperPin']);
  assert.equal(p.Wall.state().url, BING[2].url);
  assert.equal(p.toast(), 'Đã đổi hình nền  ·  tự đổi mỗi giờ');
  p.advance(61 * MIN);
  assert.equal(p.Wall.state().url, BING[3].url);
});

test('wall: "Giữ cố định ảnh này" keeps the photo, "Bỏ cố định" releases it', () => {
  const p = boot({ family: FAMILY });
  p.Wall.init();
  p.advance(5000);
  let closed = 0;
  p.Wall.openGallery(() => closed++);
  press(p.Wall, 'down');                                       // the first family photo (after four of Bing)
  press(p.Wall, 'ok');
  press(p.Wall, 'down');
  press(p.Wall, 'ok');
  assert.equal(p.Core.settings.wallpaperPin, FAMILY[0]);
  assert.equal(p.stored('settings').wallpaperPin, FAMILY[0]);
  assert.equal(p.Wall.state().url, FAMILY[0]);        // a family photo, though the mode is Bing's
  assert.equal(p.toast(), 'Đã giữ cố định hình nền này');
  assert.equal(closed, 1);
  p.advance(9 * HOUR);
  assert.equal(p.Wall.state().url, FAMILY[0]);

  p.Wall.openGallery(() => closed++);
  assert.equal(p.Wall.state().galleryFocus, 4);                // opens on the kept photo
  press(p.Wall, 'ok');
  press(p.Wall, 'down');
  press(p.Wall, 'down');
  press(p.Wall, 'ok');
  assert.equal(p.Core.settings.wallpaperPin, '');
  assert.equal(p.toast(), 'Hình nền sẽ tự đổi lại');
  assert.equal(closed, 2);
  assert.deepEqual(p.events, ['wallpaperPin', 'wallpaperPin']);
  p.advance(10000);
  assert.equal(p.Wall.state().url, BING[0].url);               // long overdue: the rotation carries on
});

test('wall: picking a photo while the wallpaper is black switches back to photos', () => {
  const p = boot({ settings: { wallpaper: 'black' } });
  p.Wall.init();
  p.Wall.openGallery();
  assert.equal(p.els.gallery.querySelector('.glSub').textContent, '4 ảnh  ·  OK để chọn  ·  Back để đóng');
  assert.equal(p.els.glGrid.find('glBadge').length, 0);
  press(p.Wall, 'right');
  press(p.Wall, 'ok');
  press(p.Wall, 'ok');
  assert.equal(p.Core.settings.wallpaper, 'photo');
  assert.deepEqual(p.events, ['wallpaper']);
  assert.ok(!p.body.classList.contains('blackWall'));
  assert.equal(p.Wall.state().url, BING[1].url);
  assert.deepEqual(p.net.loads, [BING[1].url]);                // once: the module does not answer its own event
});

test('wall: a photo picked while another is loading is the one that ends up on screen', () => {
  const p = boot();
  p.Wall.init();
  p.advance(5000);
  p.net.hold = true;
  p.Wall.next();                                               // B is loading
  p.Wall.openGallery();
  press(p.Wall, 'right');
  press(p.Wall, 'right');
  press(p.Wall, 'right');
  press(p.Wall, 'ok');
  press(p.Wall, 'ok');                                         // D picked
  p.net.release();
  p.net.hold = false;
  p.net.release();
  assert.equal(p.Wall.state().url, BING[3].url);
});

test('wall: a photo that lands while the gallery is open moves the "Đang dùng" badge', () => {
  const p = boot();
  p.Wall.init();
  p.advance(5000);
  p.net.hold = true;
  p.Wall.next();                                               // B is on its way
  p.Wall.openGallery();
  const badged = () => p.els.glGrid.children.map((it) => it.find('glBadge').map((b) => b.textContent).join());
  assert.deepEqual(badged(), ['Đang dùng', '', '', '']);
  p.net.release();
  assert.deepEqual(badged(), ['', 'Đang dùng', '', '']);
  assert.equal(p.Wall.state().galleryFocus, 0);                // focus is the viewer's: it does not jump
});

test('wall: closeGallery() closes at once without calling onClose, and an empty gallery still closes with Back', () => {
  const p = boot();
  p.Wall.init();
  let closed = 0;
  p.Wall.openGallery(() => closed++);
  press(p.Wall, 'ok');
  p.Wall.closeGallery();
  assert.equal(p.Wall.galleryOpen(), false);
  assert.ok(p.els.gallery.classList.contains('hidden'));
  assert.ok(p.els.glMenu.classList.contains('hidden'));
  assert.equal(closed, 0);
  p.Wall.closeGallery();                                       // again: nothing

  const e = boot({ bing: [] });
  e.Wall.init();
  e.Wall.openGallery(() => closed++);
  assert.equal(e.els.gallery.querySelector('.glSub').textContent, 'Chưa có ảnh nào  ·  Back để đóng');
  assert.deepEqual(press(e.Wall, 'ok'), [true, true]);         // nothing to pick: no menu
  assert.equal(e.Wall.state().galleryMenu, -1);
  assert.deepEqual(press(e.Wall, 'down'), [true, true]);
  press(e.Wall, 'back');
  assert.equal(closed, 1);
});

// ---- red deletes a photo --------------------------------------------------------------------------

const SENT = ['idb:p-1', 'idb:p-2', 'idb:p-3'];
const labels = (p) => p.els.glMenu.find('glRowLabel').map((r) => r.textContent);
const captions = (p) => p.els.glGrid.find('glCap').map((c) => c.textContent);

test('wall: red in the gallery asks before it deletes, and "Không xóa" or Back deletes nothing', () => {
  const p = boot({ settings: { wallpaper: 'family' }, family: SENT });
  p.Wall.init();
  p.advance(5000);
  p.Wall.openGallery();
  assert.equal(p.els.gallery.find('lgRed').length, 1);         // the key is labelled
  p.Wall.key('red', 'repeat');
  assert.equal(p.Wall.state().galleryMenu, -1);
  press(p.Wall, 'red');
  assert.deepEqual(labels(p), ['Xóa ảnh này', 'Không xóa']);
  assert.deepEqual(p.els.glMenu.find('glRowSub').map((r) => r.textContent), ['mất hẳn khỏi TV', '']);
  press(p.Wall, 'red');                                        // not an answer
  assert.equal(p.Wall.state().galleryMenu, 0);
  press(p.Wall, 'back');
  assert.equal(p.Wall.state().galleryMenu, -1);
  press(p.Wall, 'red');
  press(p.Wall, 'down');
  press(p.Wall, 'ok');
  assert.equal(p.Wall.state().galleryMenu, -1);
  assert.equal(p.Wall.galleryOpen(), true);
  assert.deepEqual(global.CONFIG.familyPhotos, SENT);
  assert.equal(p.toast(), '');
});

test('wall: the menu on OK ends with a red "Xóa ảnh này", which asks as the red key does', () => {
  const p = boot({ settings: { wallpaper: 'family' }, family: [SENT[0], FAMILY[0]] });
  p.Wall.init();
  p.Wall.openGallery();
  press(p.Wall, 'ok');
  assert.deepEqual(labels(p), ['Dùng ảnh này', 'Giữ cố định ảnh này', 'Xóa ảnh này']);
  assert.deepEqual(p.els.glMenu.find('glRow').map((r) => r.classList.contains('glDanger')), [false, false, true]);
  press(p.Wall, 'up');                                         // round to the last row
  p.Wall.key('ok', 'down');
  p.Wall.key('ok', 'repeat');                                  // OK held: it must not answer the question too
  p.Wall.key('ok', 'up');
  assert.deepEqual(labels(p), ['Xóa ảnh này', 'Không xóa']);
  assert.equal(global.CONFIG.familyPhotos.length, 2);
  press(p.Wall, 'ok');
  assert.deepEqual(global.CONFIG.familyPhotos, [FAMILY[0]]);
  press(p.Wall, 'ok');                                         // a photo of the app: no such row
  assert.deepEqual(labels(p), ['Dùng ảnh này', 'Giữ cố định ảnh này']);
});

test('wall: deleting the family photo that is up and kept: it leaves the grid, the next one comes up, nothing is kept', () => {
  const p = boot({ settings: { wallpaper: 'family', wallpaperPin: SENT[1] }, family: SENT });
  p.Wall.init();
  p.advance(5000);
  assert.equal(p.Wall.state().url, SENT[1]);
  p.Wall.openGallery();
  assert.equal(p.Wall.state().galleryFocus, 1);
  press(p.Wall, 'red');
  press(p.Wall, 'ok');
  assert.deepEqual(global.CONFIG.familyPhotos, [SENT[0], SENT[2]]);
  assert.equal(p.Core.settings.wallpaperPin, '');
  assert.equal(p.stored('settings').wallpaperPin, '');
  assert.equal(p.Wall.state().url, SENT[2]);
  assert.equal(p.stored('wall').url, SENT[2]);
  assert.equal(p.Wall.galleryOpen(), true);
  assert.equal(p.Wall.state().galleryFocus, 1);
  assert.equal(captions(p).length, 6);                         // two of the family, four of Bing
  assert.match(p.els.gallery.querySelector('.glSub').textContent, /^6 ảnh/);
  assert.equal(p.els.glGrid.find('glBadge').length, 1);
  assert.equal(p.toast(), 'Đã xóa ảnh');
  p.advance(20000);
  assert.deepEqual(p.net.thumbsFor.pop(), [SENT[0], SENT[2]]);   // its small copy goes too
});

test('wall: deleting a photo that is not up leaves the wallpaper and its time alone', () => {
  const p = boot();
  p.Wall.init();
  p.advance(5000);
  const before = p.stored('wall');
  p.Wall.openGallery();
  press(p.Wall, 'right');
  press(p.Wall, 'red');
  assert.deepEqual(p.els.glMenu.find('glRowSub').map((r) => r.textContent), ['không hiện lại nữa', '']);
  press(p.Wall, 'ok');
  assert.deepEqual(p.stored('photos.hidden'), ['bing:B']);
  assert.deepEqual(captions(p), ['25/12  ·  Ảnh A', '23/12  ·  Ảnh C', '22/12  ·  Ảnh D']);
  assert.deepEqual(p.stored('wall'), before);
  assert.equal(p.net.loads.length, 1);
});

test('wall: the last tile deleted: the focus goes to the one before it', () => {
  const p = boot();
  p.Wall.init();
  p.Wall.openGallery();
  for (let i = 0; i < 3; i++) press(p.Wall, 'right');
  press(p.Wall, 'red');
  press(p.Wall, 'ok');
  assert.equal(p.Wall.state().galleryFocus, 2);
});

test('wall: the last photo of all deleted: the screen is empty, now and at the next start', () => {
  const p = boot({ settings: { wallpaper: 'family' }, family: [SENT[0]], bing: [] });
  p.Wall.init();
  p.advance(5000);
  assert.ok(p.stored('wallThumb'));
  p.Wall.openGallery();
  press(p.Wall, 'red');
  press(p.Wall, 'ok');
  assert.deepEqual(p.shown(), []);
  assert.equal(p.stored('wall'), null);
  assert.equal(p.stored('wallThumb'), null);
  assert.equal(p.els.gallery.querySelector('.glSub').textContent, 'Chưa có ảnh nào  ·  Back để đóng');
  assert.equal(p.els.gallery.find('lgRed').length, 0);
  press(p.Wall, 'red');                                        // nothing to delete
  assert.equal(p.Wall.state().galleryMenu, -1);
  press(p.Wall, 'back');
  assert.equal(p.Wall.galleryOpen(), false);
});

test('wall: the family\'s last photo deleted: Bing\'s stand in', () => {
  const p = boot({ settings: { wallpaper: 'family' }, family: [SENT[0]] });
  p.Wall.init();
  p.advance(5000);
  p.Wall.openGallery();
  press(p.Wall, 'red');
  press(p.Wall, 'ok');
  assert.equal(p.Wall.state().url, BING[0].url);
  assert.equal(p.Wall.state().lent, true);
});

test('wall: a photo deleted while it is still loading does not come up', () => {
  const p = boot();
  p.Wall.init();
  p.advance(5000);
  p.net.hold = true;
  p.Wall.openGallery();
  press(p.Wall, 'right');
  press(p.Wall, 'ok');
  press(p.Wall, 'ok');                                         // "Dùng ảnh này": on its way
  p.Wall.openGallery();
  press(p.Wall, 'right');
  press(p.Wall, 'red');
  press(p.Wall, 'ok');
  p.net.release();
  assert.equal(p.Wall.state().url, BING[0].url);
  assert.equal(p.Wall.state().loading, false);
});

test('wall: two photos deleted one after the other, the second while it was to replace the first: a third comes up', () => {
  const p = boot({ settings: { wallpaper: 'family' }, family: SENT });
  p.Wall.init();
  p.advance(5000);
  p.net.hold = true;
  p.Wall.openGallery();
  for (let i = 0; i < 2; i++) { press(p.Wall, 'red'); press(p.Wall, 'ok'); }
  p.net.release();
  p.net.hold = false;
  p.advance(3000);
  assert.equal(p.Wall.state().url, SENT[2]);
  assert.equal(p.stored('wall').url, SENT[2]);
  assert.equal(p.Wall.state().loading, false);
});

test('wall: a deleted photo is not brought back by the next start, though nothing has replaced it', () => {
  // No network: what comes after it does not load.
  const p = boot();
  p.Wall.init();
  p.advance(500);                                              // its tiny copy is still to be made
  BING.slice(1).forEach((b) => p.net.broken.add(b.url));
  p.Wall.openGallery();
  press(p.Wall, 'red');
  press(p.Wall, 'ok');
  p.advance(8000);
  assert.equal(p.stored('wall'), null);
  assert.ok(!p.stored('wallThumb'));
  // Black from the start: the record is that of the last photo before.
  const black = boot({ settings: { wallpaper: 'black' }, stored: { wall: { url: BING[0].url, at: 1, mode: 'photo', i: 0 }, wallThumb: 'data:' } });
  black.Wall.init();
  black.Wall.openGallery();
  press(black.Wall, 'red');
  press(black.Wall, 'ok');
  assert.equal(black.stored('wall'), null);
  assert.equal(black.stored('wallThumb'), null);
});

test('wall: photos deleted in black mode bring no photo up', () => {
  const p = boot({ settings: { wallpaper: 'black' } });
  p.Wall.init();
  p.Wall.openGallery();
  press(p.Wall, 'red');
  press(p.Wall, 'ok');
  assert.deepEqual(p.net.loads, []);
  assert.equal(captions(p).length, 3);
});

test('wall: the app\'s own photos cannot be deleted, and red says so', () => {
  const p = boot({ settings: { wallpaper: 'family' }, family: FAMILY });
  p.Wall.init();
  p.Wall.openGallery();
  press(p.Wall, 'red');
  assert.equal(p.Wall.state().galleryMenu, -1);
  assert.equal(p.toast(), 'Ảnh này đi kèm ứng dụng, không xóa được');
});

test('wall: captions reach the page as text', () => {
  const evil = [photo('X', '2026-12-25')];
  evil[0].title = '<img src=x onerror=alert(1)> & "quotes"';
  const p = boot({ bing: evil });
  p.Wall.init();
  p.Wall.openGallery();
  const cap = p.els.glGrid.find('glCap')[0];
  assert.equal(cap.textContent, '25/12  ·  <img src=x onerror=alert(1)> & "quotes"');
  assert.equal(cap.innerHTML, undefined);                      // never set as HTML
  press(p.Wall, 'ok');
  assert.equal(p.els.glMenu.find('glTitle')[0].innerHTML, undefined);
});

// ---- the gallery's tiles load small copies, never the photo itself -----------------------------------

const PHONE = Array.from({ length: 30 }, (x, i) => 'idb:p' + String(i).padStart(2, '0'));
const tileImg = (item) => item.children[0].children[0];

test('wall: a family photo\'s tile loads the tile-sized copy, not the 1920×1080 photo', () => {
  const p = boot({ settings: { wallpaper: 'family' }, family: FAMILY.concat(PHONE) });   // 32 of the family's, 4 of Bing
  p.Wall.init();
  p.advance(5000);
  p.net.loads.length = 0;
  p.Wall.openGallery();
  const items = p.els.glGrid.children;
  assert.equal(items.length, 16);
  assert.deepEqual(p.net.thumbs, FAMILY.concat(PHONE.slice(0, 14)));           // a copy is asked for each tile, in order
  assert.deepEqual(items.map((it) => tileImg(it).src), FAMILY.concat(PHONE.slice(0, 14)).map((u) => 'thumb:' + u));
  assert.deepEqual(p.net.loads, []);                                           // no photo is loaded for the grid
  for (let i = 0; i < 8; i++) press(p.Wall, 'down');                           // to the end: Bing's four are last
  const last = p.els.glGrid.children.map((it) => tileImg(it).src);
  assert.equal(last.length, 16);
  assert.deepEqual(last.slice(12), ['A', 'B', 'C', 'D'].map((n) => 'https://www.bing.com/th?id=OHR.' + n + '_ROW1_640x360.jpg'));
  assert.deepEqual(last.filter((u) => !/^thumb:|_640x360\.jpg$/.test(u)), []);
  assert.ok(p.net.thumbs.every((u) => !/bing\.com/.test(u)));                  // Bing has small copies of its own
  assert.deepEqual(p.net.loads, []);
});

test('wall: a tile gives its copy\'s URL back once loaded, when it scrolls away, and when the gallery closes', () => {
  const p = boot({ settings: { wallpaper: 'family' }, family: PHONE, bing: [] });
  p.Wall.init();
  p.Wall.openGallery();
  assert.equal(p.net.handed.length, 16);
  const first = p.els.glGrid.children.slice();
  tileImg(first[0]).onload();                                  // the picture is in the tile
  assert.equal(p.net.handed.length, 15);
  assert.ok(!p.net.handed.includes('thumb:' + PHONE[0]));
  tileImg(first[1]).onerror();                                 // a broken copy: the neutral tile, and nothing is held
  assert.equal(tileImg(first[1]).style.visibility, 'hidden');
  assert.equal(p.net.handed.length, 14);
  press(p.Wall, 'chdown');
  press(p.Wall, 'chdown');                                     // rows 5–8: the first rows are gone, never loaded
  assert.equal(p.els.glGrid.children.length, 14);
  assert.deepEqual(p.net.handed.slice().sort(), PHONE.slice(16).map((u) => 'thumb:' + u).sort());
  p.Wall.closeGallery();
  assert.deepEqual(p.net.handed, []);
  assert.equal(p.els.glGrid.children.length, 0);
});

test('wall: a copy that is ready after its tile has gone is given back, and tiles on screen are served first', () => {
  const p = boot({ settings: { wallpaper: 'family' }, family: PHONE, bing: [] });
  p.Wall.init();
  p.net.thumbHold = true;                                      // the copies are still being made
  p.Wall.openGallery();
  const first = p.els.glGrid.children.slice();
  assert.equal(tileImg(first[0]).src, undefined);              // the neutral tile meanwhile
  assert.equal(p.net.thumbWanted[PHONE[0]](), true);
  press(p.Wall, 'chdown');
  press(p.Wall, 'chdown');
  assert.equal(p.net.thumbWanted[PHONE[0]](), false);          // scrolled away: ImageCache makes it after the others
  assert.equal(p.net.thumbWanted[PHONE[29]](), true);
  p.net.thumbRelease();
  assert.equal(tileImg(first[0]).src, undefined);
  assert.equal(p.net.handed.length, 14);                       // only the tiles that exist hold a URL
  assert.equal(tileImg(p.els.glGrid.children[13]).src, 'thumb:' + PHONE[29]);

  p.net.thumbHold = true;
  press(p.Wall, 'chup');
  p.Wall.closeGallery();
  assert.equal(p.net.thumbWanted[PHONE[4]](), false);
  p.net.thumbRelease();
  assert.deepEqual(p.net.handed, []);
});

test('wall: only a photo no copy can be made of loads as it is', () => {
  const p = boot({ settings: { wallpaper: 'family' }, family: ['idb:p1', FAMILY[0], 'idb:gone'], bing: [] });
  p.net.noThumb = new Set(['idb:p1', FAMILY[0], 'idb:gone']);
  global.Profile.photoUrl = (url, cb) => cb(url === 'idb:gone' ? null : 'blob:full-' + url.slice(4));
  p.Wall.init();
  p.Wall.openGallery();
  const imgs = p.els.glGrid.children.map(tileImg);
  assert.deepEqual(imgs.map((i) => i.src), ['blob:full-p1', FAMILY[0], undefined]);
  assert.equal(imgs[2].style.visibility, 'hidden');            // deleted meanwhile: the neutral tile
  imgs[0].onload();                                            // Profile's URL is not ours to give back
  p.Wall.closeGallery();
});

test('wall: the phone\'s photos get their small copies ahead of the gallery: after the start and when photos arrive', () => {
  const p = boot({ settings: { wallpaper: 'family' }, family: ['idb:p1', 'idb:p2'] });
  p.Wall.init();
  p.advance(7000);
  assert.deepEqual(p.net.thumbsFor, []);                       // the first wallpaper and its crossfade come first
  p.advance(5000);
  assert.deepEqual(p.net.thumbsFor, [['idb:p1', 'idb:p2']]);
  global.CONFIG.familyPhotos = ['idb:p2', 'idb:p3'];
  p.Core.emit('settings', 'profile');
  p.Core.emit('settings', 'profile');                          // two messages in a row: one pass
  p.advance(12000);
  assert.deepEqual(p.net.thumbsFor, [['idb:p1', 'idb:p2'], ['idb:p2', 'idb:p3']]);
  p.advance(HOUR);
  assert.equal(p.net.thumbsFor.length, 2);

  const b = boot({ settings: { wallpaper: 'black' }, family: ['idb:p1'] });   // the gallery works in black mode too
  b.Wall.init();
  b.advance(12000);
  assert.deepEqual(b.net.thumbsFor, [['idb:p1']]);
});

// ---- ImageCache: the tile-sized copies themselves (imgcache.js) ---------------------------------------

const realURL = global.URL;
test.afterEach(() => { global.URL = realURL; });

/**
 * imgcache.js with stand-ins for the page: a photo's bytes are read at once (XMLHttpRequest), its full-size decode
 * answers when the test says so (c.loading, c.finish), canvases record what was drawn, timers run with c.advance.
 * opts.idb: a small IndexedDB whose requests answer on c.flush(); opts.unreadable: URLs whose bytes cannot be read;
 * opts.noBitmap: a browser without createImageBitmap; opts.lost: "idb:" photos Profile no longer has.
 */
function bootCache(opts) {
  opts = opts || {};
  const c = { now: 0, timers: [], seq: 0, pending: [], open: 0, maxLive: 0, images: 0, read: [], drawn: [], urls: {}, revoked: [], n: 0,
    queue: [], dbs: {}, opened: [] };
  global.setTimeout = (fn, ms) => { c.timers.push({ id: ++c.seq, at: c.now + (ms || 0), fn }); return c.seq; };
  global.clearTimeout = (id) => { c.timers = c.timers.filter((t) => t.id !== id); };
  c.advance = (ms) => {
    const end = c.now + ms;
    for (;;) {
      const due = c.timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      c.now = Math.max(c.now, due.at);
      c.timers = c.timers.filter((t) => t !== due);
      due.fn();
    }
    c.now = end;
  };
  c.flush = () => { while (c.queue.length) c.queue.shift()(); };

  // Full-size pictures being decoded or held decoded (a bitmap until close(), an <img> while it has a src): there
  // must never be two.
  const live = () => { c.maxLive = Math.max(c.maxLive, c.pending.length + c.open); };
  global.XMLHttpRequest = class {
    open(method, url) { this.url = url; }
    send() {
      c.read.push(this.url);
      if ((opts.unreadable || []).includes(this.url)) return this.onerror();
      this.status = /^(blob|https?):/.test(this.url) ? 200 : 0;   // 0: a file of the app, on the TV
      this.response = { size: 400000, type: 'image/jpeg', from: this.url };
      this.onload();
    }
  };
  const createImageBitmap = (blob) => {
    const job = { src: blob.from, bitmap: true };
    c.pending.push(job);
    live();
    return { then: (ok, fail) => { job.ok = ok; job.fail = fail; } };
  };
  global.Image = class {
    constructor() { c.images++; }
    set src(v) {
      this._src = v;
      c.pending = c.pending.filter((i) => i !== this);
      if (v) { c.pending.push(this); live(); }
    }
    get src() { return this._src; }
  };
  /** The picture being decoded arrives (or fails): w×h, 1920×1080 unless given. */
  c.finish = (ok, w, h) => {
    const job = c.pending[0];
    assert.ok(job, 'no picture is being decoded');
    w = w === undefined ? 1920 : w;
    h = h === undefined ? 1080 : h;
    if (!job.bitmap) {
      if (ok === false) return job.onerror();
      job.naturalWidth = w;
      job.naturalHeight = h;
      return job.onload();
    }
    c.pending.shift();
    if (ok === false) return job.fail(new Error('not a picture'));
    c.open++;
    job.ok({ width: w, height: h, src: job.src, close: () => { c.open--; } });
  };
  c.loading = () => c.pending.map((i) => i.src);
  global.document = { createElement: (tag) => {
    assert.equal(tag, 'canvas');
    const cv = { width: 0, height: 0 };
    cv.getContext = () => ({ drawImage: (img, ...a) => { c.drawn.push({ src: img.src, size: [cv.width, cv.height], args: a.map((x) => Math.round(x)) }); } });
    cv.toBlob = (cb, type, q) => cb(opts.noBlob ? null : { size: 20000, type, q, of: c.drawn[c.drawn.length - 1].src });
    return cv;
  } };
  global.URL = { createObjectURL: (blob) => { const u = 'blob:' + (++c.n); c.urls[u] = blob; return u; },
    revokeObjectURL: (u) => { c.revoked.push(u); delete c.urls[u]; } };
  global.Platform = { isTV: true };
  global.Profile = { photoUrl: (url, cb) => cb(opts.lost && opts.lost.includes(url) ? null : 'blob:full-' + url.slice(4)) };

  delete require.cache[require.resolve('../app/js/imgcache.js')];
  const mod = require('../app/js/imgcache.js');
  mod.Profile = global.Profile;
  if (!opts.noBitmap) mod.createImageBitmap = createImageBitmap;
  if (opts.idb) {
    const later = (req, result) => c.queue.push(() => { req.result = result; if (req.onsuccess) req.onsuccess({ target: req }); });
    mod.indexedDB = { open: (name) => {
      const fresh = !c.dbs[name], data = c.dbs[name] = c.dbs[name] || {};
      c.opened.push(name);
      const db = {
        createObjectStore: (s) => { data[s] = data[s] || {}; },
        transaction: (s) => {
          const tx = {}, st = data[s];
          const store = {
            get: (k) => { const r = {}; later(r, st[k]); return r; },
            put: (v, k) => { c.queue.push(() => { st[k] = v; }); },
            delete: (k) => { c.queue.push(() => { delete st[k]; }); },
            openKeyCursor: () => {
              const r = {}, keys = Object.keys(st).sort();
              let i = 0;
              const step = () => later(r, i < keys.length ? { key: keys[i], continue: () => { i++; step(); } } : null);
              step();
              return r;
            }
          };
          tx.objectStore = () => store;
          c.queue.push(() => { c.queue.push(() => { if (tx.oncomplete) tx.oncomplete(); }); });
          return tx;
        }
      };
      const req = { result: db };
      c.queue.push(() => { if (fresh && req.onupgradeneeded) req.onupgradeneeded(); if (req.onsuccess) req.onsuccess(); });
      return req;
    } };
  }
  c.ImageCache = mod.ImageCache;
  return c;
}

test('imgcache: thumb() makes a 408×230 cover-cropped copy, one photo at a time, and keeps it for the next ask', () => {
  const c = bootCache();
  const got = {};
  ['img/a.jpg', 'img/b.jpg', 'img/c.jpg'].forEach((u) => c.ImageCache.thumb(u, (src) => { got[u] = src; }));
  assert.deepEqual(c.loading(), ['img/a.jpg']);                // the others wait their turn
  c.finish(true);
  assert.deepEqual(c.drawn[0], { src: 'img/a.jpg', size: [408, 230], args: [2, 0, 1916, 1080, 0, 0, 408, 230] });
  assert.equal(c.urls[got['img/a.jpg']].type, 'image/jpeg');
  assert.deepEqual(c.loading(), []);                           // the full-size picture is let go before the next one
  c.advance(49);
  assert.deepEqual(c.loading(), []);                           // a breath between two: keys and frames come first
  c.advance(1);
  assert.deepEqual(c.loading(), ['img/b.jpg']);
  c.finish(true, 3000, 4000);                                  // a portrait photo: the middle, never stretched
  assert.deepEqual(c.drawn[1].args, [0, 1154, 3000, 1691, 0, 0, 408, 230]);
  c.advance(50);
  c.finish(true);
  assert.deepEqual(Object.keys(got), ['img/a.jpg', 'img/b.jpg', 'img/c.jpg']);
  assert.equal(c.maxLive, 1);                                  // never two full-size pictures at once
  assert.equal(c.open, 0);                                     // each bitmap was closed: its 8 MB are given back
  assert.equal(c.images, 0);                                   // …and no <img> ever held the photo
  assert.deepEqual(c.read, ['img/a.jpg', 'img/b.jpg', 'img/c.jpg']);

  // Asked again (the gallery opened a second time): from memory, a URL of its own each time, no picture loaded.
  let again = null;
  c.ImageCache.thumb('img/a.jpg', (src) => { again = src; });
  assert.ok(again && again !== got['img/a.jpg']);
  assert.equal(c.urls[again], c.urls[got['img/a.jpg']]);
  assert.equal(c.drawn.length, 3);
  c.ImageCache.done(again);
  assert.deepEqual(c.revoked, [again]);
  assert.ok(c.urls[got['img/a.jpg']]);                         // each tile gives back its own
  c.ImageCache.done('blob:full-p1');                           // not made here (Profile's): left alone
  c.ImageCache.done('img/a.jpg');
  assert.equal(c.revoked.length, 1);
});

test('imgcache: thumb() answers null when no copy can be made, and the queue goes on', () => {
  const c = bootCache({ lost: ['idb:gone'] });
  const got = [];
  ['img/broken.jpg', 'img/empty.jpg', 'idb:gone', 'img/stuck.jpg', 'img/ok.jpg'].forEach((u) => c.ImageCache.thumb(u, (src) => got.push([u, src])));
  c.finish(false);                                             // its bytes are no picture
  c.advance(50);
  c.finish(true, 0, 0);                                        // a picture without a size
  c.advance(50);                                               // idb:gone was deleted meanwhile: nothing to read
  assert.deepEqual(got.map((g) => g[0]), ['img/broken.jpg', 'img/empty.jpg', 'idb:gone']);
  c.advance(50);
  assert.deepEqual(c.loading(), ['img/stuck.jpg']);
  c.advance(19000);
  assert.equal(got.length, 3);
  c.advance(1000);                                             // never answers: given up after 20 s
  assert.deepEqual(got.map((g) => g[1]), [null, null, null, null]);
  c.finish(true);                                              // …and when it does arrive after all, it is closed unused
  assert.equal(c.open, 0);
  assert.equal(c.drawn.length, 0);
  c.advance(50);
  c.finish(true);
  assert.equal(got[4][0], 'img/ok.jpg');
  assert.ok(/^blob:/.test(got[4][1]));
  assert.equal(c.maxLive, 1);
  assert.equal(c.open, 0);

  const n = bootCache({ noBlob: true });                       // the canvas gives nothing (out of memory)
  let src = 'unset';
  n.ImageCache.thumb('img/a.jpg', (s) => { src = s; });
  n.finish(true);
  assert.equal(src, null);
  assert.equal(n.open, 0);
});

test('imgcache: a photo whose bytes cannot be read is copied by way of an <img>, which is let go at once', () => {
  for (const opts of [{ unreadable: ['img/a.jpg', 'blob:full-p1'] }, { noBitmap: true }]) {
    const c = bootCache(opts);
    const got = [];
    ['img/a.jpg', 'idb:p1'].forEach((u) => c.ImageCache.thumb(u, (src) => got.push(src)));
    assert.deepEqual(c.loading(), ['img/a.jpg']);
    assert.equal(c.images, 1);
    const img = c.pending[0];
    c.finish(true);
    assert.deepEqual(c.drawn[0], { src: 'img/a.jpg', size: [408, 230], args: [2, 0, 1916, 1080, 0, 0, 408, 230] });
    assert.equal(img.src, '');                                 // the full-size picture does not stay behind
    assert.equal(img.onload, null);
    c.advance(50);
    assert.deepEqual(c.loading(), ['blob:full-p1']);           // a phone photo: from Profile's URL
    c.finish(false);
    assert.ok(/^blob:/.test(got[0]));
    assert.equal(got[1], null);
    assert.equal(c.maxLive, 1);
    assert.deepEqual(c.revoked, []);                           // Profile's URL is not ours to give back
  }

  // A photo on another server (the house's own list): from its bytes; when they do not come, no copy and no <img>.
  const r = bootCache({ unreadable: ['https://example.org/down.jpg'] });
  const got = [];
  ['https://example.org/up.jpg', 'https://example.org/down.jpg'].forEach((u) => r.ImageCache.thumb(u, (src) => got.push(src)));
  assert.deepEqual(r.loading(), ['https://example.org/up.jpg']);
  r.finish(true);
  r.advance(50);
  assert.ok(/^blob:/.test(got[0]));
  assert.equal(got[1], null);
  assert.equal(r.images, 0);
});

test('imgcache: one job answers everyone who asked for the same photo, and tiles on screen come first', () => {
  const c = bootCache();
  const order = [], on = { 'img/1.jpg': true, 'img/2.jpg': true, 'img/3.jpg': true, 'img/4.jpg': true };
  const ask = (u) => c.ImageCache.thumb(u, (src) => order.push(u + (src ? '' : ' -')), () => on[u]);
  ['img/1.jpg', 'img/2.jpg', 'img/3.jpg', 'img/4.jpg'].forEach(ask);
  ask('img/1.jpg');                                            // asked twice while it is being made
  c.finish(true);
  assert.deepEqual(order, ['img/1.jpg', 'img/1.jpg']);
  assert.equal(c.drawn.length, 1);
  on['img/2.jpg'] = on['img/3.jpg'] = false;                   // scrolled away
  c.advance(50);
  assert.deepEqual(c.loading(), ['img/4.jpg']);                // the one still on screen first
  c.finish(true);
  c.advance(50);
  assert.deepEqual(c.loading(), []);                           // nobody is looking: a longer rest
  c.advance(200);
  assert.deepEqual(c.loading(), ['img/2.jpg']);
  c.finish(true);
  c.advance(100);
  on['img/5.jpg'] = true;
  ask('img/5.jpg');                                            // someone looks again: at once, before the leftover
  assert.deepEqual(c.loading(), ['img/5.jpg']);
  c.finish(true);
  c.advance(250);
  c.finish(true);
  assert.deepEqual(order, ['img/1.jpg', 'img/1.jpg', 'img/4.jpg', 'img/2.jpg', 'img/5.jpg', 'img/3.jpg']);   // made all the same
  assert.equal(c.maxLive, 1);
});

test('imgcache: a phone photo\'s copy is stored on the TV, made ahead by thumbsFor(), and deleted with its photo', () => {
  const c = bootCache({ idb: true });
  c.dbs['elegantframe-thumb'] = { thumb: { 'idb:old': { size: 20000, of: 'old' }, 'idb:p1': { size: 20000, of: 'p1' } } };
  c.ImageCache.thumbsFor(['img/family/01.jpg', 'idb:p1', 'idb:p2', 'idb:p3']);
  c.flush();
  assert.deepEqual(c.loading(), ['blob:full-p2']);             // p1 has its copy; the house's files are made when asked
  c.finish(true);
  c.flush();
  assert.deepEqual(Object.keys(c.dbs['elegantframe-thumb'].thumb).sort(), ['idb:p1', 'idb:p2']);   // idb:old went with its photo
  c.advance(249);
  assert.deepEqual(c.loading(), []);                           // made ahead: unhurried
  c.advance(1);
  c.finish(true);
  c.flush();
  assert.deepEqual(Object.keys(c.dbs['elegantframe-thumb'].thumb).sort(), ['idb:p1', 'idb:p2', 'idb:p3']);
  assert.equal(c.maxLive, 1);

  // The gallery asks: from the TV's store, nothing is decoded.
  const got = [];
  ['idb:p1', 'idb:p3'].forEach((u) => c.ImageCache.thumb(u, (src) => got.push(c.urls[src].of)));
  c.flush();
  assert.deepEqual(got, ['p1', 'blob:full-p3']);
  assert.equal(c.drawn.length, 2);

  // …and after a restart of the app as well.
  const r = bootCache({ idb: true });
  r.dbs = c.dbs;
  let src = null;
  r.ImageCache.thumb('idb:p2', (s) => { src = s; });
  r.flush();
  assert.equal(r.urls[src].of, 'blob:full-p2');
  assert.deepEqual(r.loading(), []);
  assert.ok(!r.opened.includes('elegantframe-photos'));        // the photos' own store is Profile's business
});

test('imgcache: a photo stored before there were copies gets one when its tile asks, and without a database it lives in memory', () => {
  const c = bootCache({ idb: true });
  let first = null, second = null;
  c.ImageCache.thumb('idb:p9', (s) => { first = s; });
  c.flush();
  assert.deepEqual(c.loading(), ['blob:full-p9']);
  c.finish(true);
  assert.ok(first);
  c.ImageCache.thumb('idb:p9', (s) => { second = s; });        // before the store has it: from memory
  assert.ok(second);
  c.flush();
  assert.equal(c.dbs['elegantframe-thumb'].thumb['idb:p9'].size, 20000);
  assert.equal(c.drawn.length, 1);

  const m = bootCache();                                       // no IndexedDB (the preview in a private window)
  let a = null, b = null;
  m.ImageCache.thumb('idb:p9', (s) => { a = s; });
  m.finish(true);
  m.ImageCache.thumb('idb:p9', (s) => { b = s; });
  assert.ok(a && b);
  assert.equal(m.drawn.length, 1);
  m.ImageCache.thumbsFor(['idb:p1']);                          // p9 was deleted on the phone
  m.advance(250);
  m.finish(true);
  m.advance(250);
  m.ImageCache.thumb('idb:p9', () => {});
  assert.deepEqual(m.loading(), ['blob:full-p9']);             // its copy is gone from memory too
});

test('wall: a sample card is the stand-in of "Ảnh gia đình" only: another mode does not keep it or bring it back', () => {
  const p = boot({ settings: { wallpaper: 'family' }, family: SAMPLES, bing: [] });
  p.Wall.init();
  p.advance(5000);
  assert.equal(p.shown().length, 1);
  p.setting('wallpaper', 'mix');                               // no photo of its own, none of Bing's: nothing
  assert.deepEqual(p.shown(), []);
  assert.ok(!p.body.classList.contains('photoWall'));
  assert.equal(p.Wall.state().pool, 0);
  p.setting('wallpaper', 'black');
  p.setting('wallpaper', 'photo');                             // …and not the card from two modes ago
  p.advance(4 * MIN);
  assert.deepEqual(p.net.loads, [SAMPLES[0]]);
  assert.deepEqual(p.shown(), []);
  p.Wall.next();
  assert.equal(p.toast(), 'Chưa có ảnh nào');
  p.setting('wallpaper', 'family');                            // back where the card belongs
  assert.equal(p.shown().length, 1);
  assert.equal(p.Wall.state().url, SAMPLES[0]);
  p.advance(5000);
  p.net.bing = BING.slice();
  p.setting('wallpaper', 'photo');
  assert.equal(p.net.loads[p.net.loads.length - 1], BING[0].url);

  // A refresh that brings nothing keeps the mode's own list (the network went away): the rotation goes on.
  const k = boot();
  k.Wall.init();
  k.net.bing = [];
  k.advance(3 * HOUR + 5 * MIN);
  assert.equal(k.Wall.state().pool, 4);
  assert.equal(k.net.loads.length, 4);
});
