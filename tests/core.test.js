'use strict';
// Core: the settings every module shares, the small helpers, the event channel and the air quality faces.
const test = require('node:test');
const assert = require('node:assert/strict');

const DEFAULTS = { language: 'auto', pageMotion: 'slide', wallpaper: 'photo', wallpaperEvery: 60, clock24: true, location: 0 };

/** A fresh Core over a fake localStorage that holds `stored` (already what Platform.store.get would hand back). */
function boot(stored, defaults) {
  const data = {};
  if (stored !== undefined) data.settings = JSON.stringify(stored);
  global.CONFIG = { defaults: defaults || JSON.parse(JSON.stringify(DEFAULTS)) };
  global.Platform = { store: {
    get: (key, fallback) => (key in data ? JSON.parse(data[key]) : fallback),
    set: (key, value) => { data[key] = JSON.stringify(value); }
  } };
  global.T = (text) => text;
  delete require.cache[require.resolve('../app/js/core.js')];
  const { Core } = require('../app/js/core.js');
  return { Core, data, saved: () => JSON.parse(data.settings) };
}

test('core: with nothing stored the settings are the defaults', () => {
  const { Core } = boot();
  assert.deepEqual(Core.settings, DEFAULTS);
  assert.equal(Core.C, global.CONFIG);
  assert.equal(Core.S, global.Platform.store);
});

test('core: stored settings win over the defaults, key by key', () => {
  const { Core } = boot({ wallpaper: 'black', clock24: false, wallpaperEvery: 0, location: 2, somethingOld: 7 });
  assert.equal(Core.settings.wallpaper, 'black');
  assert.equal(Core.settings.clock24, false);
  assert.equal(Core.settings.wallpaperEvery, 0);          // a stored 0 or false is a choice, not a gap
  assert.equal(Core.settings.location, 2);
  assert.equal(Core.settings.pageMotion, 'slide');        // not stored: the default
  assert.equal(Core.settings.language, 'auto');
  assert.equal(Core.settings.somethingOld, 7);            // a key this version does not know is kept as it is
});

test('core: a setting added in a later version reaches a TV that already has stored settings', () => {
  const { Core } = boot({ wallpaper: 'mix' }, Object.assign({ brandNew: 'on' }, DEFAULTS));
  assert.equal(Core.settings.brandNew, 'on');
  assert.equal(Core.settings.wallpaper, 'mix');
});

test('core: changing a list in the settings never changes CONFIG.defaults', () => {
  const withList = () => Object.assign({ pinned: [] }, DEFAULTS);
  const { Core } = boot(undefined, withList());
  Core.settings.pinned.push('some.app');
  assert.deepEqual(global.CONFIG.defaults.pinned, []);
  const again = boot({ pinned: ['a.b'] }, withList());
  again.Core.settings.pinned.push('c.d');
  assert.deepEqual(again.Core.settings.pinned, ['a.b', 'c.d']);
  assert.deepEqual(global.CONFIG.defaults.pinned, []);
});

test('core: the settings are the defaults and nothing more; stored junk falls back to them', () => {
  assert.deepEqual(boot(undefined, { clock24: true }).Core.settings, { clock24: true });
  for (const junk of [null, 'photo', 42, ['a', 'b'], true]) assert.deepEqual(boot(junk).Core.settings, DEFAULTS, JSON.stringify(junk));
});

test('core: save() writes the whole live object under "settings", and the next start reads it back', () => {
  const first = boot({ location: 1 });
  assert.equal(first.data.settings, JSON.stringify({ location: 1 }));   // loading alone writes nothing
  first.Core.settings.wallpaper = 'family';
  first.Core.save();
  assert.deepEqual(first.saved(), Object.assign({}, DEFAULTS, { location: 1, wallpaper: 'family' }));
  assert.deepEqual(Object.keys(first.data), ['settings']);

  const second = boot(first.saved());
  assert.equal(second.Core.settings.wallpaper, 'family');
  assert.equal(second.Core.settings.location, 1);
});

test('core: esc makes text safe inside HTML and inside an attribute', () => {
  const { Core } = boot();
  assert.equal(Core.esc('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  assert.equal(Core.esc("Tom & Jerry's"), 'Tom &amp; Jerry&#39;s');
  assert.equal(Core.esc('&lt;'), '&amp;lt;');
  assert.equal(Core.esc('Thời tiết Hà Nội'), 'Thời tiết Hà Nội');
  assert.equal(Core.esc(142), '142');
  assert.equal(Core.esc(0), '0');
  assert.equal(Core.esc(null), '');
  assert.equal(Core.esc(undefined), '');
});

test('core: plain drops accents and case, for matching names', () => {
  const { Core } = boot();
  assert.equal(Core.plain('  Thời Tiết '), 'thoi tiet');
  assert.equal(Core.plain('Đà Nẵng'), 'da nang');
  assert.equal(Core.plain('VTV Giải Trí'), 'vtv giai tri');
  assert.equal(Core.plain('Tất cả ứng dụng'), 'tat ca ung dung');
  assert.equal(Core.plain('Tha\u0300nh pho\u0302\u0301'), 'thanh pho');   // accents typed as separate marks
  assert.equal(Core.plain('YouTube'), 'youtube');
  assert.equal(Core.plain(null), '');
  assert.equal(Core.plain(undefined), '');
  assert.equal(Core.plain(360), '360');
});

test('core: emit reaches every listener of that name, in order, with the data', () => {
  const { Core } = boot();
  const seen = [];
  Core.on('day', (d) => seen.push(['first', d]));
  Core.on('day', (d) => seen.push(['second', d]));
  Core.on('weather', (w) => seen.push(['weather', w]));
  const today = new Date(2026, 11, 25);
  Core.emit('day', today);
  assert.deepEqual(seen, [['first', today], ['second', today]]);
  Core.emit('weather', { v: 2 });
  assert.deepEqual(seen[2], ['weather', { v: 2 }]);
  Core.emit('resume');
  Core.emit('nobody-listens', 1);   // no listener: nothing happens
  assert.equal(seen.length, 3);
});

test('core: a listener that throws does not silence the others; one added during an emit waits for the next', (t) => {
  const { Core } = boot();
  const errors = t.mock.method(console, 'error', () => {});
  const seen = [];
  Core.on('settings', () => { throw new Error('boom'); });
  Core.on('settings', (key) => { seen.push(key); Core.on('settings', (k) => seen.push('late:' + k)); });
  assert.doesNotThrow(() => Core.emit('settings', 'wallpaper'));
  assert.deepEqual(seen, ['wallpaper']);
  assert.equal(errors.mock.callCount(), 1);
  Core.emit('settings', 'clock24');
  assert.deepEqual(seen, ['wallpaper', 'clock24', 'late:clock24']);
});

/** Throws unless every tag of the string closes in order; returns the tag names it saw. */
function tagsOf(svg) {
  const open = [], names = [];
  const rest = svg.replace(/<(\/?)([a-z]+)((?:\s+[a-z-]+="[^"<>]*")*)\s*(\/?)>/gi, (m, close, name, attrs, selfClose) => {
    if (close) assert.equal(open.pop(), name, 'closing ' + name);
    else { names.push(name); if (!selfClose) open.push(name); }
    return '';
  });
  assert.equal(rest, '', 'text outside tags');
  assert.deepEqual(open, [], 'tags left open');
  return names;
}

const BANDS = ['#3DDC84', '#F5D63D', '#FF9A3C', '#FF5A5A', '#B36BFF', '#D6336C'];

test('core: face() draws six different faces, each a well-formed SVG in its band colour', () => {
  const { Core } = boot();
  const paths = new Set(), labels = new Set();
  for (let level = 0; level <= 5; level++) {
    const svg = Core.face(level, 64);
    assert.deepEqual(tagsOf(svg), ['svg', 'circle', 'g', 'path'], 'level ' + level);
    assert.match(svg, /^<svg [^>]*role="img"[^>]*viewBox="0 0 48 48"[^>]*>/);
    assert.match(svg, / width="64" height="64"/);
    assert.ok(svg.includes('<circle cx="24" cy="24" r="24" fill="' + BANDS[level] + '"/>'), 'band colour of level ' + level);
    assert.ok(svg.includes('<g fill="none" stroke="#2A1C10" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">'));
    const d = svg.match(/<path d="([^"]+)"\/>/)[1];
    assert.match(d, /^M[\dMmLlHhVvQqZz .-]+$/, 'path data of level ' + level);
    for (const n of d.match(/-?\d+(\.\d+)?/g).map(Number)) assert.ok(n >= -24 && n <= 48, 'coordinate ' + n);
    paths.add(d);
    const label = svg.match(/aria-label="([^"]+)"/)[1];
    assert.match(label, /^Mặt biểu thị mức /);
    labels.add(label);
  }
  assert.equal(paths.size, 6);
  assert.equal(labels.size, 6);
});

test('core: face() clamps a level outside 0..5 and has a default size', () => {
  const { Core } = boot();
  assert.equal(Core.face(-1, 40), Core.face(0, 40));
  assert.equal(Core.face(-100, 40), Core.face(0, 40));
  assert.equal(Core.face(6, 40), Core.face(5, 40));
  assert.equal(Core.face(99, 40), Core.face(5, 40));
  assert.equal(Core.face(Infinity, 40), Core.face(5, 40));
  assert.equal(Core.face(2.4, 40), Core.face(2, 40));
  assert.equal(Core.face('3', 40), Core.face(3, 40));
  for (const odd of [undefined, null, NaN, 'kém', {}]) assert.equal(Core.face(odd, 40), Core.face(0, 40), String(odd));
  assert.match(Core.face(1), / width="48" height="48"/);
  assert.match(Core.face(1, 0), / width="48" height="48"/);
  assert.match(Core.face(1, '"><script>'), / width="48" height="48"/);
  assert.notEqual(Core.face(4, 40), Core.face(5, 40));
});

test('core: the face label goes through T() and is escaped', () => {
  boot();
  global.T = (text) => 'EN "' + text + '" <b>';
  delete require.cache[require.resolve('../app/js/core.js')];
  const { Core } = require('../app/js/core.js');
  const svg = Core.face(0, 48);
  assert.ok(svg.includes('aria-label="EN &quot;Mặt biểu thị mức tốt&quot; &lt;b&gt;"'));
  tagsOf(svg);
});

test('core: toast shows the text for 2.4 s; a second toast restarts the clock', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const classes = new Set();
  const el = { textContent: '', classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) } };
  global.document = { getElementById: (id) => (id === 'toast' ? el : null) };
  t.after(() => { delete global.document; });
  const { Core } = boot();
  assert.equal(Core.$('toast'), el);
  Core.toast('Đã đổi hình nền');
  assert.equal(el.textContent, 'Đã đổi hình nền');
  assert.ok(classes.has('shown'));
  t.mock.timers.tick(2000);
  Core.toast('<b>Lần hai</b>');
  assert.equal(el.textContent, '<b>Lần hai</b>');   // set as text, never parsed as HTML
  t.mock.timers.tick(2000);
  assert.ok(classes.has('shown'));
  t.mock.timers.tick(400);
  assert.ok(!classes.has('shown'));

  global.document = { getElementById: () => null };   // a page without #toast: nothing to do, nothing thrown
  assert.doesNotThrow(() => Core.toast('x'));
});

test('core: busy stays until it is called off; a toast goes first and gives the place back', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const classes = new Set();
  const el = { textContent: '', classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) } };
  global.document = { getElementById: (id) => (id === 'toast' ? el : null) };
  t.after(() => { delete global.document; });
  const { Core } = boot();
  const now = () => [classes.has('shown'), classes.has('busy'), el.textContent];
  Core.busy('Đang nhận…');
  t.mock.timers.tick(60000);
  assert.deepEqual(now(), [true, true, 'Đang nhận…']);
  Core.toast('Đã nhận');
  assert.deepEqual(now(), [true, false, 'Đã nhận']);
  t.mock.timers.tick(2400);
  assert.deepEqual(now(), [true, true, 'Đang nhận…'], 'still under way');
  // Called off while a toast is up: the toast has its time, and nothing comes after it.
  Core.toast('Xong');
  Core.busy('');
  assert.deepEqual(now(), [true, false, 'Xong']);
  t.mock.timers.tick(2400);
  assert.equal(classes.has('shown'), false);
  Core.busy('Lần nữa');
  Core.busy('');
  assert.equal(classes.has('shown'), false);

  global.document = { getElementById: () => null };
  assert.doesNotThrow(() => { Core.busy('x'); Core.busy(''); });
});

test('core: a TV at its limit: the words once, then a mark that gives way to everything else', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const classes = new Set();
  const el = { textContent: '', classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) } };
  global.document = { getElementById: (id) => (id === 'toast' ? el : null) };
  t.after(() => { delete global.document; });
  const { Core } = boot();
  const now = () => (!classes.has('shown') ? 'nothing' : !classes.has('busy') ? 'toast ' : classes.has('strain') ? 'mark ' : 'ring ') + (classes.has('shown') ? el.textContent : '');
  assert.equal(Core.strained('Bận', true), true);
  assert.equal(now(), 'toast Bận');
  t.mock.timers.tick(2400);
  assert.equal(now(), 'mark Bận');
  Core.busy('Đang nhận…');
  assert.equal(now(), 'ring Đang nhận…');
  Core.toast('Đã nhận');
  Core.busy('');
  assert.equal(now(), 'toast Đã nhận');
  t.mock.timers.tick(2400);
  assert.equal(now(), 'mark Bận');
  Core.strained('');
  assert.equal(now(), 'nothing');

  // Without the words; and they never push away what is being said.
  assert.equal(Core.strained('Bận'), false);
  assert.equal(now(), 'mark Bận');
  Core.strained('');
  Core.toast('TV không lưu được 5 ảnh');
  assert.equal(Core.strained('Bận', true), false);
  assert.equal(now(), 'toast TV không lưu được 5 ảnh');
  Core.strained('');
  t.mock.timers.tick(2400);
  assert.equal(now(), 'nothing');
  Core.busy('Đang nhận…');
  assert.equal(Core.strained('Bận', true), false);
  assert.equal(now(), 'ring Đang nhận…');
  Core.busy('');
  assert.equal(now(), 'mark Bận');
});

test('core: idle runs the work once, with no argument, even where there is no requestIdleCallback', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { Core } = boot();
  const calls = [];
  Core.idle(function () { calls.push(arguments.length); }, 500);
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  assert.deepEqual(calls, [0]);
});

test('core: idle hands the work to requestIdleCallback with a time limit, and keeps the deadline away from it', () => {
  boot();
  const page = require('../app/js/core.js');   // in Node the module object stands in for window
  const asked = [];
  page.requestIdleCallback = (cb, options) => { asked.push(options); cb({ didTimeout: false, timeRemaining: () => 10 }); return 7; };
  const calls = [];
  assert.equal(page.Core.idle(function () { calls.push(arguments.length); }, 700), 7);
  page.Core.idle(function () { calls.push(arguments.length); });
  assert.deepEqual(calls, [0, 0]);
  assert.deepEqual(asked, [{ timeout: 700 }, { timeout: 3000 }]);
});

test('core: legend gives a dot per colour key, a named key otherwise, and escapes its text', () => {
  const { Core } = boot();
  const html = Core.legend([{ key: 'red', text: 'Chọn <b>' }, { key: 'ok', cap: 'OK', text: 'Xem ngày' }, { key: 'blue', text: '' }, null]);
  assert.equal(html, '<div class="legend"><span class="lg lgRed"><i></i>Chọn &lt;b&gt;</span>' +
    '<span class="lg"><b class="lgCap">OK</b>Xem ngày</span></div>');
  assert.equal(Core.legend(), '<div class="legend"></div>');
});
