'use strict';
// The shell of the home screen (app/js/home.js). First its pure parts: the clock, date and lunar lines, the three
// timeline items, the two-line advice, and the page / zone state machine with the key routing table. Then the
// whole module booted on a small stand-in for the page, with the real Core, Lunar, Events and Weather under it
// and recording stand-ins for the modules it drives (Launcher, WeatherPage, Calendar, Wall, Settings, Input).
const test = require('node:test');
const assert = require('node:assert/strict');

const Lunar = require('../app/js/lunar.js');
const Events = require('../app/js/events.js');
const RealI18n = require('../app/js/i18n.js');   // in Node there is no TV language: this one is English

const VI_DAYS = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const viI18n = (extra) => Object.assign({}, RealI18n, {
  en: false, lang: 'vi', weekday: (d) => VI_DAYS[d.getDay()], dayMonth: (d) => d.getDate() + ' tháng ' + (d.getMonth() + 1)
}, extra);

function fresh(file) {
  delete require.cache[require.resolve(file)];
  return require(file);
}

/** home.js with the Vietnamese screen and nothing else: enough for the pure functions. */
function pure(o) {
  global.Lunar = Lunar;
  global.Events = Events;
  global.I18n = o && o.en ? RealI18n : viI18n();
  global.T = function (text) { const a = arguments; return text.replace(/\{(\d)\}/g, (m, i) => a[+i + 1]); };
  return fresh('../app/js/home.js').Home;
}

// ---- text ----------------------------------------------------------------------------------------

test('home: the clock is HH:MM, or 12-hour without AM/PM', () => {
  const Home = pure();
  assert.equal(Home.clockText(new Date(2026, 11, 25, 20, 15), true), '20:15');
  assert.equal(Home.clockText(new Date(2026, 11, 25, 7, 5), true), '07:05');
  assert.equal(Home.clockText(new Date(2026, 11, 25, 0, 0), true), '00:00');
  assert.equal(Home.clockText(new Date(2026, 11, 25, 20, 15), false), '8:15');
  assert.equal(Home.clockText(new Date(2026, 11, 25, 0, 7), false), '12:07');
  assert.equal(Home.clockText(new Date(2026, 11, 25, 12, 0), false), '12:00');
});

test('home: the next tick is just after the next full minute', () => {
  const Home = pure();
  const at = (s, ms) => new Date(2026, 11, 25, 20, 15, s, ms || 0).getTime();
  assert.equal(Home.untilNextMinute(at(0)), 60040);
  assert.equal(Home.untilNextMinute(at(59, 990)), 50);
  assert.equal(Home.untilNextMinute(at(30)), 30040);
  for (const s of [0, 1, 29, 59]) {   // always lands in the following minute, never in this one
    const fires = at(s, 500) + Home.untilNextMinute(at(s, 500));
    assert.equal(new Date(fires).getMinutes(), 16);
    assert.ok(new Date(fires).getSeconds() === 0);
  }
});

test('home: the date line and the lunar line', () => {
  let Home = pure();
  assert.equal(Home.dateText(new Date(2026, 11, 25)), 'Thứ Sáu, 25 tháng 12');
  assert.equal(Home.dateText(new Date(2027, 0, 3)), 'Chủ Nhật, 3 tháng 1');
  assert.equal(Home.lunarText(Lunar.fromSolar(25, 12, 2026)), '17 tháng 11 âm lịch');
  assert.equal(Home.lunarText({ day: 1, month: 1, leap: false }), '1 tháng 1 âm lịch');
  // 2025 has a leap sixth month: 25/7/2025 is its first day
  const leap = Lunar.fromSolar(25, 7, 2025);
  assert.deepEqual([leap.day, leap.month, leap.leap], [1, 6, true]);
  assert.equal(Home.lunarText(leap), '1 tháng 6 nhuận âm lịch');

  Home = pure({ en: true });
  assert.equal(Home.dateText(new Date(2026, 11, 25)), 'Friday, December 25');
  assert.equal(Home.lunarText(leap), '1 tháng 6 (leap) âm lịch');   // T() here has no English table: the arguments are what counts
});

test('home: the timeline is the three nearest events of any kind', () => {
  const Home = pure();
  const bd = [{ name: 'Mẹ', day: 4, month: 1, lunar: false }];
  const on = (y, m, d, birthdays) => Home.timelineItems(Events.upcoming(new Date(y, m - 1, d, 20, 15), { birthdays: birthdays || [] }));

  assert.deepEqual(on(2026, 12, 25, bd), [
    { when: 'Hôm nay', name: 'Giáng sinh' },
    { when: '7 ngày', name: 'Tết Dương lịch' },
    { when: '10 ngày', name: 'Sinh nhật Mẹ' }
  ]);
  // the day after: a holiday, a birthday, a first day of the lunar month
  assert.deepEqual(on(2026, 12, 26, bd), [
    { when: '6 ngày', name: 'Tết Dương lịch' },
    { when: '9 ngày', name: 'Sinh nhật Mẹ' },
    { when: '13 ngày', name: 'Mùng 1 tháng Chạp' }
  ]);
  assert.deepEqual(on(2026, 12, 24).map((i) => i.when), ['Hôm nay', 'Ngày mai', '8 ngày']);
  // a birthday today wins the day over the holiday
  assert.deepEqual(on(2026, 12, 25, [{ name: 'Bà', day: 25, month: 12 }])[0], { when: 'Hôm nay', name: 'Sinh nhật Bà' });

  assert.deepEqual(Home.timelineItems([]), []);
  assert.deepEqual(Home.timelineItems(null), []);
  assert.equal(Home.timelineItems(Events.upcoming(new Date(2026, 5, 1), {})).length, 3);
  for (let d = 0; d < 400; d += 13) {   // any day of the year: three lines, soonest first
    const ev = Events.upcoming(new Date(2026, 0, 1 + d), {});
    const items = Home.timelineItems(ev);
    assert.equal(items.length, 3);
    assert.ok(ev[0].days <= ev[1].days && ev[1].days <= ev[2].days);
    assert.ok(ev[2].days < 100, 'the day count stays within two digits: the column is 126px');
  }
});

test('home: the city without its district, the advice on two lines, what is stale', () => {
  const Home = pure();
  assert.equal(Home.shortCity('Hà Nội (Hoàn Kiếm)'), 'Hà Nội');
  assert.equal(Home.shortCity('TP. Hồ Chí Minh'), 'TP. Hồ Chí Minh');
  assert.equal(Home.shortCity('Đà Lạt, Lâm Đồng'), 'Đà Lạt');
  assert.equal(Home.shortCity(undefined), '');

  assert.deepEqual(Home.twoLines('Trẻ nhỏ, người già nên hạn chế ra ngoài'), ['Trẻ nhỏ, người già', 'nên hạn chế ra ngoài']);
  assert.deepEqual(Home.twoLines('Không khí trong lành'), ['Không khí trong lành']);
  assert.deepEqual(Home.twoLines('Tránh ra ngoài'), ['Tránh ra ngoài']);
  assert.deepEqual(Home.twoLines('Người nhạy cảm nên hạn chế ra ngoài lâu'), ['Người nhạy cảm nên', 'hạn chế ra ngoài lâu']);
  assert.deepEqual(Home.twoLines('Đóng cửa sổ, bật máy lọc không khí'), ['Đóng cửa sổ,', 'bật máy lọc không khí']);
  assert.deepEqual(Home.twoLines('Ở trong nhà, đeo khẩu trang khi ra ngoài'), ['Ở trong nhà,', 'đeo khẩu trang khi ra ngoài']);
  assert.deepEqual(Home.twoLines('Stay indoors; wear a mask outside'), ['Stay indoors;', 'wear a mask outside']);
  assert.deepEqual(Home.twoLines(''), ['']);
  const Weather = fresh('../app/js/weather.js').Weather;
  for (const band of Weather.AQI) {   // every advice there is: nothing lost, never more than two lines
    const lines = Home.twoLines(band[3]);
    assert.ok(lines.length <= 2);
    assert.equal(lines.join(' '), band[3]);
  }

  const now = Date.UTC(2026, 11, 25, 12);
  assert.equal(Home.isStale(now - 3 * 3600000, now), false);
  assert.equal(Home.isStale(now - 3 * 3600000 - 1, now), true);
  assert.equal(Home.isStale(now + 60000, now), false);   // the clock went back a little: still the reading
  assert.equal(Home.isStale(now + 60001, now), true);    // stamped well ahead of the clock: its age is unknown
  assert.equal(Home.isStale(now + 2 * 86400000, now), true);
  assert.equal(Home.isStale(null, now), false);

  // an air reading is kept on the card for six hours, no longer
  assert.equal(Home.airShown(now - 6 * 3600000, now), true);
  assert.equal(Home.airShown(now - 6 * 3600000 - 1, now), false);
  assert.equal(Home.airShown(now + 60000, now), true);
  assert.equal(Home.airShown(null, now), true);
});

// ---- pages and zones -----------------------------------------------------------------------------

const at = (page, zone) => ({ page, zone });
const key = (k) => ({ type: 'key', key: k });
const exit = (from, dir) => ({ type: 'exit', from, dir });
const where = (s) => [s.page, s.zone];

test('home: leaving the icon row (Launcher.onExit)', () => {
  const { step } = pure();
  const row = at('home', 'row');
  for (const dir of ['left', 'right']) assert.equal(step(row, exit('row', dir)), row);         // the row goes round: no page beside it
  assert.deepEqual(step(row, exit('row', 'tabs')), at('home', 'tabs'));
  assert.deepEqual(step(row, exit('row', 'settings')), { page: 'home', zone: 'row', cmd: 'settings' });   // the row stays the zone
  assert.equal(step(row, exit('row', 'nowhere')), row);
  // an exit that comes late, from somewhere the keys no longer are, moves nothing
  for (const s of [at('home', 'tabs'), at('wx', 'page'), at('cal', 'page')]) assert.equal(step(s, exit('row', 'settings')), s);
});

test('home: the tabs', () => {
  const { step } = pure();
  const home = at('home', 'tabs');
  assert.deepEqual(step(home, key('left')), at('cal', 'page'));         // into the page beside it, which has no tab bar
  assert.deepEqual(step(home, key('right')), { page: 'wx', zone: 'page', day: 0 });
  for (const k of ['down', 'ok', 'back']) assert.deepEqual(step(home, key(k)), at('home', 'row'), k);
  assert.equal(step(home, key('down')).row, undefined);                 // the tile it was on
  assert.equal(step(home, key('up')), home);
  assert.equal(step(home, key('blue')), home);
});

test('home: the weather page and the calendar give the keys back', () => {
  const { step } = pure();
  const wx = at('wx', 'page'), cal = at('cal', 'page');
  assert.deepEqual(step(wx, exit('wx', 'left')), at('home', 'tabs'));          // where the other page is one key away
  assert.equal(step(wx, exit('wx', 'tabs')), wx);              // no tab bar there to go to
  const row = at('home', 'row');
  assert.equal(step(row, exit('wx', 'left')), row);
  assert.equal(step(row, exit('cal', 'right')), row);
  assert.deepEqual(step(cal, exit('cal', 'right')), at('home', 'tabs'));
  assert.equal(step(cal, exit('cal', 'left')), cal);
  // keys on a page zone are the module's, not the shell's
  assert.equal(step(wx, key('left')), wx);
  assert.equal(step(cal, key('back')), cal);
  assert.equal(step(row, key('up')), row);
});

test('home: go to a page, and start again on resume', () => {
  const { step } = pure();
  assert.deepEqual(step(at('home', 'row'), { type: 'go', page: 'wx' }), { page: 'wx', zone: 'page', day: 0 });
  assert.deepEqual(step(at('wx', 'page'), { type: 'go', page: 'cal' }), at('cal', 'page'));
  assert.deepEqual(step(at('cal', 'page'), { type: 'go', page: 'home' }), at('home', 'row'));
  const row = at('home', 'row');
  assert.equal(step(row, { type: 'go', page: 'home' }), row);
  assert.equal(step(row, { type: 'go', page: 'nowhere' }), row);
  for (const s of [at('cal', 'page'), at('wx', 'page'), at('home', 'tabs'), at('home', 'row')]) {
    assert.deepEqual(step(s, { type: 'reset' }), { page: 'home', zone: 'row', row: 0 });
  }
  assert.equal(step(row, { type: 'something else' }), row);
});

test('home: a walk through the three pages with the arrows', () => {
  const { step } = pure();
  let s = at('home', 'row');
  const walk = [
    [exit('row', 'tabs'), ['home', 'tabs']], [key('right'), ['wx', 'page']], [exit('wx', 'left'), ['home', 'tabs']],
    [key('left'), ['cal', 'page']], [exit('cal', 'right'), ['home', 'tabs']], [key('right'), ['wx', 'page']],
    [exit('wx', 'left'), ['home', 'tabs']], [key('back'), ['home', 'row']], [exit('row', 'tabs'), ['home', 'tabs']],
    [key('ok'), ['home', 'row']]
  ];
  for (const [action, want] of walk) {
    s = step(s, action);
    assert.deepEqual(where(s), want, JSON.stringify(action));
  }
});

test('home: who gets the keys, and what a key does that nobody used', () => {
  const { target, shortcut } = pure();
  const row = at('home', 'row');
  assert.equal(target({}, row), 'home:row');
  assert.equal(target({}, at('home', 'tabs')), 'home:tabs');
  assert.equal(target({ drawer: true }, row), 'drawer');
  assert.equal(target({ drawer: true, settings: true }, row), 'settings');
  assert.equal(target({ drawer: true, settings: true, gallery: true }, row), 'gallery');   // the gallery opens on top of the sheet
  assert.equal(target({ gallery: true }, at('cal', 'page')), 'gallery');
  // the row being arranged: after every overlay, before the zone
  assert.equal(target({ arrange: true }, row), 'home:arrange');
  assert.equal(target({ arrange: true }, at('home', 'tabs')), 'home:arrange');
  for (const over of ['gallery', 'settings', 'drawer']) assert.equal(target({ arrange: true, [over]: true }, row), over);

  // no colour key does anything on Trang chủ, at rest or being arranged; blue on the other pages: the themes; digits: Trang chủ at rest only
  for (const to of ['home:row', 'home:tabs']) {
    assert.deepEqual(['blue', 'green', 'red', 'yellow', 'ok', '3'].map((k) => shortcut(to, k)), [null, null, null, null, null, 3]);
  }
  assert.deepEqual(['0', '1', '7', '8', '9'].map((d) => shortcut('home:row', d)), [null, 1, 7, null, null]);
  for (const to of ['home:arrange', 'wx:page', 'cal:page', 'gallery', 'settings', 'drawer']) {
    for (const k of ['green', 'red', '1', '3', 'ok', 'up']) assert.equal(shortcut(to, k), null, to + ' ' + k);
    assert.equal(shortcut(to, 'blue'), /^(wx|cal):page$/.test(to) ? 'theme' : null, to);
    assert.equal(shortcut(to, 'yellow'), to === 'drawer' ? 'arrange' : null, to);
  }
});

// ---- the module on a page ------------------------------------------------------------------------

function fakePage() {
  const byId = {};
  function el(id, attrs) {
    const classes = new Set(), listeners = {};
    const node = {
      id, textContent: '', innerHTML: '', children: [], attrs: Object.assign({}, attrs), offsetWidth: 0, classes,
      classList: {
        add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
        toggle(c, force) { const on = force === undefined ? !classes.has(c) : !!force; if (on) classes.add(c); else classes.delete(c); return on; }
      },
      setAttribute(k, v) { node.attrs[k] = String(v); },
      getAttribute(k) { return k in node.attrs ? node.attrs[k] : null; },
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
      fire(type) { (listeners[type] || []).forEach((fn) => fn({ type })); }
    };
    if (id) byId[id] = node;
    return node;
  }
  ['clock', 'dateLine', 'lunarLine', 'timeline', 'wxNow', 'aqiCard', 'edgeD', 'track',
    'pageCal', 'pageHome', 'pageWx', 'toast'].forEach((id) => el(id));
  el('tabs').children = ['cal', 'home', 'wx'].map((page) => el('', { 'data-page': page }));
  const doc = el('');
  doc.body = el('');
  doc.documentElement = el('');
  doc.hidden = false;
  doc.getElementById = (id) => byId[id] || null;
  return doc;
}

const HANOI = '21.03,105.85';
function forecast(over) {
  return Object.assign({ v: 2, at: Date.now(), loc: HANOI, utcOffset: 25200, temp: 19, code: 3, isDay: false, aqi: 142, pm25: 52,
    aqiAt: Date.now(), hours: [], days: [] }, over);
}

const KEPT_T = [19, 18.6, 18.2, 17.8, 17.5, 17.2, 16.9, 16.7, 16.5, 16.3, 16.2, 16.5, 17.2, 18.2, 19.2, 20, 20.6, 21, 20.9, 20.4, 19.6, 18.9, 18.4, 18];
/**
 * A forecast as weather.js shapes it, taken at `at` for a place in this machine's own time zone: 19° and AQI 142
 * now, 24 hours from the one `at` falls in (17.2° five hours on), 7 days from today.
 */
function kept(at, over) {
  const HOUR = 3600000, first = Math.floor(at / HOUR) * HOUR, pad = (n) => (n < 10 ? '0' : '') + n;
  const day = (i) => { const d = new Date(at); d.setDate(d.getDate() + i); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  return forecast(Object.assign({
    at, aqiAt: at, utcOffset: -new Date(at).getTimezoneOffset() * 60,
    hours: KEPT_T.map((temp, i) => ({ time: first + i * HOUR, temp, code: i < 4 ? 2 : 61, isDay: false, rain: 0 })),
    days: [0, 1, 2, 3, 4, 5, 6].map((i) => ({ date: day(i), code: 3, max: 22, min: 16, rain: 10, sunrise: '06:32', sunset: '17:21' }))
  }, over));
}

/** home.js booted at `now` on a fake page. Returns what the stand-ins saw and the handles to drive it. */
function boot(t, o) {
  o = o || {};
  const now = o.now || new Date(2026, 11, 25, 20, 15, 30);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: now.getTime() });
  const calls = [], emitted = [];
  const note = (name) => function () {
    calls.push(name + (arguments.length ? ':' + Array.prototype.map.call(arguments, (a) => (typeof a === 'object' || typeof a === 'function' ? typeof a : a)).join(',') : ''));
  };
  const doc = fakePage();
  doc.hidden = !!o.hidden;
  const h = { calls, emitted, doc, open: { gallery: false, settings: false, drawer: false }, used: {}, exits: {}, keys: [] };
  const $ = (id) => doc.getElementById(id);

  global.document = doc;
  global.Lunar = Lunar;
  global.Events = Events;
  global.T = function (text) { const a = arguments; return text.replace(/\{(\d)\}/g, (m, i) => a[+i + 1]); };
  global.I18n = viI18n({ apply: note('I18n.apply') });
  global.CONFIG = {
    location: { name: 'Hà Nội (Hoàn Kiếm)', latitude: 21.03, longitude: 105.85 },
    locations: [{ name: 'Hà Nội (Hoàn Kiếm)', latitude: 21.03, longitude: 105.85 }, { name: 'Đà Nẵng', latitude: 16.05, longitude: 108.21 }],
    birthdays: [{ name: 'Mẹ', day: 4, month: 1, lunar: false }],
    defaults: Object.assign({ pageMotion: 'slide', closeHidden: 5, frameGuard: true, returnHome: true, clock24: true, showLunar: true, showWeather: true,
      location: 0 }, o.settings)
  };
  global.Platform = {
    store: { get: (k, fallback) => fallback, set() {} },
    setServiceOption: note('Platform.setServiceOption'), helloService: note('Platform.helloService'),
    setTvScreenSaver: note('Platform.setTvScreenSaver')
  };
  global.CustomTheme = fresh('../app/js/customtheme.js');
  global.Core = fresh('../app/js/core.js').Core;
  for (const name of ['day', 'weather', 'resume', 'settings']) Core.on(name, (d) => emitted.push([name, d]));

  // a module answers "used" unless the test says otherwise: h.used['Launcher.key'] = false
  const keyOf = (name) => function (action, phase) {
    calls.push(name + '.key:' + action + ',' + phase);
    if (h.onKey) h.onKey(name, action, phase);
    return h.used[name + '.key'] !== false;
  };
  global.Input = { on(fn) { calls.push('Input.on'); h.keys.push(fn); }, reset: note('Input.reset') };
  global.Wall = {
    init() { calls.push('Wall.init'); h.clockAtWallInit = $('clock').textContent; if (o.wallThrows) throw new Error('no canvas'); },
    resume: note('Wall.resume'), next: note('Wall.next'), noteInput() { h.inputs = (h.inputs || 0) + 1; },
    closeGallery() { calls.push('Wall.closeGallery'); h.open.gallery = false; },
    galleryOpen: () => h.open.gallery, key: keyOf('Wall')
  };
  global.Launcher = {
    init(opts) {
      calls.push('Launcher.init'); h.exits.row = opts.onExit;
      Core.on('settings', (key) => { if (key === 'theme') h.themeMeasured = h.doc.documentElement.attrs['data-theme']; });
    },
    load: note('Launcher.load'), focus: note('Launcher.focus'), blur: note('Launcher.blur'), openDock: note('Launcher.openDock'),
    openDrawer() { calls.push('Launcher.openDrawer'); h.open.drawer = true; },
    closeDrawer() { calls.push('Launcher.closeDrawer'); h.open.drawer = false; },
    drawerOpen: () => h.open.drawer,
    // the drawer in pick mode, and the row being arranged
    pick() { calls.push('Launcher.pick'); h.open.drawer = true; },
    arrange(on) { calls.push('Launcher.arrange:' + on); h.arranging = on && h.homeCount !== 0; if (h.arranging) h.open.drawer = false; },
    arranging: () => !!h.arranging,
    reset() { calls.push('Launcher.reset'); h.open.drawer = false; h.arranging = false; },
    key: keyOf('Launcher')
  };
  global.Calendar = {
    mount(el, opts) { calls.push('Calendar.mount:' + el.id); h.exits.cal = opts.onExit; h.birthdays = opts.birthdays; },
    enter: note('Calendar.enter'), leave: note('Calendar.leave'), refresh: note('Calendar.refresh'), key: keyOf('Calendar')
  };
  global.WeatherPage = {
    calc: o.noCalc ? undefined : fresh('../app/js/weatherpage.js').WeatherPage.calc,   // the real view(): what "Bây giờ" is
    init(opts) { calls.push('WeatherPage.init'); h.exits.wx = opts.onExit; },
    render(data) { calls.push('WeatherPage.render:' + (data ? data.temp : 'null')); },
    tick(ms) { calls.push('WeatherPage.tick'); h.ticked = ms; },
    enter: note('WeatherPage.enter'), leave: note('WeatherPage.leave'), focus: note('WeatherPage.focus'), blur: note('WeatherPage.blur'),
    key: keyOf('WeatherPage')
  };
  global.Settings = {
    init(opts) { calls.push('Settings.init'); h.sheetClosed = opts.onClose; },
    open(at) { calls.push('Settings.open' + (at ? ':' + at : '')); h.open.settings = true; },
    isOpen: () => h.open.settings,
    reset() { calls.push('Settings.reset'); h.open.settings = false; },
    boot: note('Settings.boot'), syncProfile: note('Settings.syncProfile'), birthdays: () => CONFIG.birthdays, key: keyOf('Settings'),
    view: () => ({ open: h.open.settings, setup: !!h.setupPanel })
  };
  global.History = { prefetchWeek: note('History.prefetchWeek') };
  global.Weather = Object.assign({}, fresh('../app/js/weather.js').Weather, {
    start(getLoc, cb) {
      calls.push('Weather.start');
      h.place = getLoc;
      h.forecast = cb;
      if (o.cached) cb(o.cached());
      return { refresh: note('feed.refresh') };
    }
  });

  const mod = fresh('../app/js/home.js');
  mod.Home.boot();
  h.debug = mod.ElegantFrameDebug;
  h.$ = $;
  h.press = (action, phase) => h.keys[0](action, phase || 'down');
  h.tap = (action) => { h.press(action, 'down'); h.press(action, 'up'); };
  h.state = () => h.debug.state().keys;
  // Node's mock timers do not run a timer that was set during the same tick (Core.idle inside a timeout): one more step
  h.run = (ms) => { t.mock.timers.tick(ms); t.mock.timers.tick(1); t.mock.timers.tick(1); };
  h.since = (fn) => { const n = calls.length; fn(); return calls.slice(n); };
  h.focused = () => h.$('tabs').children.map((tab) => (tab.classes.has('on') ? 'on' : '') + (tab.classes.has('focused') ? '+focused' : ''));
  return h;
}

test('home boot: the clock first, then the modules in order, then what can wait', (t) => {
  const h = boot(t);
  assert.equal(h.clockAtWallInit, '20:15', 'the clock is drawn before any module starts');
  assert.deepEqual(h.calls.slice(0, 11), ['I18n.apply:object', 'Wall.init', 'Settings.init', 'Launcher.init', 'Launcher.load',
    'Launcher.focus:0', 'Calendar.mount:pageCal', 'WeatherPage.init', 'WeatherPage.tick', 'Input.on', 'Weather.start']);
  assert.equal(h.calls.length, 11);
  assert.equal(h.keys.length, 1, 'one Input.on');
  assert.equal(h.$('dateLine').textContent, 'Thứ Sáu, 25 tháng 12');
  assert.equal(h.$('lunarLine').textContent, '17 tháng 11 âm lịch');
  assert.equal(h.$('lunarLine').classes.has('hidden'), false);
  assert.equal(h.$('timeline').innerHTML, '<li class="hmEv"><span class="hmEvWhen">Hôm nay</span><span class="hmEvName">Giáng sinh</span></li>' +
    '<li class="hmEv"><span class="hmEvWhen">7 ngày</span><span class="hmEvName">Tết Dương lịch</span></li>' +
    '<li class="hmEv"><span class="hmEvWhen">10 ngày</span><span class="hmEvName">Sinh nhật Mẹ</span></li>');
  assert.equal(h.$('track').getAttribute('data-page'), 'home');
  assert.equal(h.doc.body.classes.has('fadePages'), false);
  assert.deepEqual(h.focused(), ['', 'on', '']);
  assert.ok(/<svg/.test(h.$('edgeD').innerHTML));
  // no forecast yet: nothing is shown, not dashes
  assert.deepEqual([h.$('wxNow').classes.has('hidden'), h.$('aqiCard').classes.has('hidden')], [true, true]);
  assert.equal(h.$('wxNow').innerHTML, '');
  assert.equal(h.state(), 'home:row');
  assert.deepEqual(h.birthdays(), CONFIG.birthdays);   // the calendar reads the same list, when it needs it

  h.run(10);
  assert.deepEqual(h.calls.slice(11), ['Platform.setServiceOption:closeAfter,5', 'Platform.setServiceOption:frameGuard,true',
    'Platform.setServiceOption:returnHome,true', 'Platform.helloService', 'Platform.setTvScreenSaver:true', 'Settings.boot']);
  h.run(7000);
  assert.equal(h.calls.indexOf('History.prefetchWeek'), -1);
  h.run(1100);
  assert.equal(h.calls.filter((c) => c === 'History.prefetchWeek').length, 1);
  assert.equal(typeof h.debug.state, 'function');
  assert.equal(typeof h.debug.go, 'function');
  assert.equal(h.debug.weather(), null);
  assert.ok('wall' in h.debug);
});

test('home boot: fade instead of slide, 12-hour clock, no lunar line, a module that throws', (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  const h = boot(t, { settings: { pageMotion: 'fade', clock24: false, showLunar: false }, wallThrows: true });
  assert.equal(errors.mock.calls.length, 1);
  assert.equal(h.doc.body.classes.has('fadePages'), true);
  assert.equal(h.$('clock').textContent, '8:15');
  assert.equal(h.$('lunarLine').classes.has('hidden'), true);
  // Wall.init threw: everything after it still started, and the keys work
  assert.ok(h.calls.indexOf('Weather.start') > h.calls.indexOf('Input.on'));
  h.tap('left');
  assert.ok(h.calls.indexOf('Launcher.key:left,down') !== -1);
});

test('home boot: hidden at first (prelaunch), then shown', (t) => {
  const h = boot(t, { hidden: true });
  assert.equal(h.$('clock').textContent, '20:15');
  assert.equal(h.calls.indexOf('Weather.start'), 10);
  t.mock.timers.tick(47 * 60000);          // 21:02:30, still hidden
  assert.equal(h.$('clock').textContent, '21:02');
  h.doc.hidden = false;
  const seen = h.since(() => h.doc.fire('visibilitychange'));
  assert.deepEqual(seen, ['Input.reset', 'Settings.reset', 'Wall.closeGallery', 'Launcher.reset', 'Launcher.blur', 'Launcher.focus:0']);
  assert.equal(h.state(), 'home:row');
});

test('home clock: every minute on the minute, read again from the time each tick', (t) => {
  const h = boot(t);                        // 20:15:30
  const ticks = () => h.calls.filter((c) => c === 'WeatherPage.tick').length;
  assert.equal(ticks(), 1);
  t.mock.timers.tick(29000);
  assert.equal(h.$('clock').textContent, '20:15');
  t.mock.timers.tick(1100);                 // 20:16:00.1
  assert.equal(h.$('clock').textContent, '20:16');
  assert.equal(ticks(), 2);
  assert.equal(new Date(h.ticked).getMinutes(), 16);
  t.mock.timers.tick(60000);
  assert.equal(h.$('clock').textContent, '20:17');
  assert.equal(ticks(), 3);
  assert.deepEqual(h.emitted.filter((e) => e[0] === 'day'), []);

  // The page is not run for hours (Art Mode): the one late timer shows the time it is, not a count of minutes.
  t.mock.timers.setTime(new Date(2026, 11, 25, 23, 40, 10).getTime());
  t.mock.timers.tick(1);
  assert.equal(h.$('clock').textContent, '23:40');
});

test('home clock: a new day is announced once, and everything dated is redrawn', (t) => {
  const h = boot(t, { now: new Date(2026, 11, 25, 23, 59, 20) });
  assert.equal(h.$('clock').textContent, '23:59');
  const seen = h.since(() => t.mock.timers.tick(41000));
  assert.equal(h.$('clock').textContent, '00:00');
  assert.equal(h.$('dateLine').textContent, 'Thứ Bảy, 26 tháng 12');
  assert.equal(h.$('lunarLine').textContent, '18 tháng 11 âm lịch');
  assert.ok(/6 ngày<\/span><span class="hmEvName">Tết Dương lịch/.test(h.$('timeline').innerHTML));
  assert.ok(!/Giáng sinh/.test(h.$('timeline').innerHTML));
  const days = h.emitted.filter((e) => e[0] === 'day');
  assert.equal(days.length, 1);
  assert.equal(days[0][1].getDate(), 26);
  assert.equal(seen.filter((c) => c === 'Calendar.refresh').length, 1);
  t.mock.timers.tick(5 * 60000);
  assert.equal(h.emitted.filter((e) => e[0] === 'day').length, 1);
  assert.equal(h.$('clock').textContent, '00:05');
});

test('home weather: the block and the air card from a forecast', (t) => {
  const h = boot(t);
  const seen = h.since(() => h.forecast(forecast()));
  assert.deepEqual(seen, ['WeatherPage.render:19']);
  assert.equal(h.emitted.filter((e) => e[0] === 'weather').length, 1);
  assert.equal(h.debug.weather().temp, 19);
  const wx = h.$('wxNow').innerHTML, card = h.$('aqiCard').innerHTML;
  assert.ok(/^<svg[^>]* width="76" height="76"/.test(wx), 'Weather.art at its size');
  assert.ok(wx.indexOf('<span class="hmWxTemp">19°</span>') !== -1);
  assert.ok(wx.indexOf('<span class="hmWxText"><span>Nhiều mây</span><span>Hà Nội</span></span>') !== -1);
  assert.ok(/^<svg class="face"[^>]* width="64" height="64"/.test(card), 'Core.face at its size');
  assert.ok(card.indexOf('#FF9A3C') !== -1, 'the face of band 2');
  assert.ok(card.indexOf('<div class="hmAqiHead"><span class="hmBand2">142</span> Kém</div>') !== -1);
  assert.ok(card.indexOf('<div class="hmAqiTip"><div>Trẻ nhỏ, người già</div><div>nên hạn chế ra ngoài</div></div>') !== -1);
  assert.deepEqual([h.$('wxNow').classes.has('hidden'), h.$('aqiCard').classes.has('hidden')], [false, false]);
  assert.deepEqual([h.$('wxNow').classes.has('hmStale'), h.$('aqiCard').classes.has('hmStale')], [false, false]);

  // every callback is passed on; no air reading: no card; a forecast without a temperature: nothing at all
  h.forecast(forecast({ temp: 21, aqi: null, aqiAt: null, at: Date.now() + 1 }));
  assert.equal(h.calls[h.calls.length - 1], 'WeatherPage.render:21');
  assert.equal(h.emitted.filter((e) => e[0] === 'weather').length, 2);
  assert.deepEqual([h.$('wxNow').classes.has('hidden'), h.$('aqiCard').classes.has('hidden')], [false, true]);
  h.forecast(forecast({ temp: null }));
  assert.deepEqual([h.$('wxNow').classes.has('hidden'), h.$('aqiCard').classes.has('hidden')], [true, true]);
  h.forecast(null);
  assert.equal(h.emitted.filter((e) => e[0] === 'weather').length, 3);
});

test('home weather: the cached forecast is drawn during boot, and hidden by the setting', (t) => {
  let h = boot(t, { cached: () => forecast() });
  assert.ok(h.$('wxNow').innerHTML.indexOf('19°') !== -1);
  assert.ok(h.calls.indexOf('WeatherPage.render:19') > h.calls.indexOf('WeatherPage.init'));
  Core.settings.showWeather = false;
  Core.emit('settings', 'showWeather');
  assert.deepEqual([h.$('wxNow').classes.has('hidden'), h.$('aqiCard').classes.has('hidden')], [true, true]);
  Core.settings.showWeather = true;
  Core.emit('settings', 'showWeather');
  assert.deepEqual([h.$('wxNow').classes.has('hidden'), h.$('aqiCard').classes.has('hidden')], [false, false]);
  t.mock.timers.reset();

  h = boot(t, { cached: () => forecast(), settings: { showWeather: false } });
  assert.deepEqual([h.$('wxNow').classes.has('hidden'), h.$('aqiCard').classes.has('hidden')], [true, true]);
  assert.ok(h.calls.indexOf('WeatherPage.render:19') !== -1, 'the weather page still gets it');
});

test('home weather: past three hours the hour\'s forecast, stepped back; the air card goes after six', (t) => {
  const h = boot(t);
  const t0 = Date.now(), HOUR = 3600000, MIN = 60000;
  const stale = () => [h.$('wxNow').classes.has('hmStale'), h.$('aqiCard').classes.has('hmStale')];
  const hidden = () => [h.$('wxNow').classes.has('hidden'), h.$('aqiCard').classes.has('hidden')];
  const temp = () => /hmWxTemp">([^<]*)</.exec(h.$('wxNow').innerHTML)[1];
  const data = kept(t0 - 2 * HOUR, { aqiAt: t0 - 2.5 * HOUR });   // taken at 18:15: 19°, the forecast of 21:00 is 17.8°
  h.forecast(data);
  assert.deepEqual([stale(), hidden(), temp()], [[false, false], [false, false], '19°']);
  t.mock.timers.tick(31 * MIN);           // the air reading is 3 h 01 old, the forecast 2 h 31
  assert.deepEqual([stale(), hidden(), temp()], [[false, true], [false, false], '19°']);

  // every write to the page from here on
  const writes = [];
  for (const id of ['wxNow', 'aqiCard']) {
    const node = h.$(id);
    let html = node.innerHTML;
    Object.defineProperty(node, 'innerHTML', { get: () => html, set(v) { html = v; writes.push(id); } });
  }
  t.mock.timers.tick(30 * MIN);           // 21:16, 3 h 01: no longer a reading of now
  assert.deepEqual([stale(), hidden(), temp()], [[true, true], [false, false], '18°']);
  assert.ok(/^<svg/.test(h.$('wxNow').innerHTML) && h.$('wxNow').innerHTML.indexOf('Hà Nội') !== -1, 'icon and place as before');
  assert.deepEqual(writes, ['wxNow'], 'written once, when the number changed: not every minute');
  t.mock.timers.tick(40 * MIN);           // 21:56, the same hour
  assert.equal(writes.length, 1);

  // from here on Trang chủ and Thời tiết say the same, hour by hour
  const view = WeatherPage.calc.view;
  for (let n = 0; n < 5; n++) {
    t.mock.timers.tick(31 * MIN);
    const cur = view(data, Date.now()).cur;
    assert.equal(cur.live, false);
    assert.equal(temp(), cur.temp + '°');
  }
  assert.equal(temp(), '17°', '00:31: the forecast of midnight, 16.9');
  assert.deepEqual(hidden(), [false, true], 'the air reading is 6 h 46 old: no advice from then');
  assert.equal(writes.filter((w) => w === 'aqiCard').length, 0);

  t.mock.timers.tick(17 * HOUR);          // 17:31 the next day: the last hour of the kept forecast
  assert.deepEqual([hidden(), temp()], [[false, true], '18°']);
  t.mock.timers.tick(31 * MIN);           // 18:02: nothing covers now
  assert.deepEqual(hidden(), [true, true]);
  assert.equal(view(data, Date.now()).cur, null, 'as on Thời tiết');

  // a new forecast: both back, as they were
  h.forecast(kept(Date.now(), { temp: 17 }));
  assert.deepEqual([stale(), hidden(), temp()], [[false, false], [false, false], '17°']);
  assert.equal(h.calls.filter((c) => c === 'feed.refresh').length, 0, 'drawing asks for nothing');
});

test('home weather: back after days without network, nothing old is shown as now', (t) => {
  const h = boot(t, { now: new Date(2026, 11, 25, 20, 15, 30) });
  const hidden = () => [h.$('wxNow').classes.has('hidden'), h.$('aqiCard').classes.has('hidden')];
  h.forecast(kept(Date.now()));
  assert.deepEqual(hidden(), [false, false]);
  t.mock.timers.setTime(new Date(2027, 0, 2, 9, 0, 0).getTime());   // eight days in Art Mode, nothing ran
  h.doc.fire('visibilitychange');
  h.run(700);
  assert.deepEqual(hidden(), [true, true], '19° and "hạn chế ra ngoài" of 25/12 are gone');

  // the same when the weather page cannot say what "now" is: the reading for three hours, then nothing
  t.mock.timers.reset();
  const g = boot(t, { noCalc: true });
  const err = t.mock.method(console, 'error', () => {});
  g.forecast(kept(Date.now()));
  t.mock.timers.tick(170 * 60000);
  assert.equal(g.$('wxNow').classes.has('hidden'), false);
  assert.equal(err.mock.callCount(), 0);
  t.mock.timers.tick(20 * 60000);
  assert.equal(g.$('wxNow').classes.has('hidden'), true);
});

test('home weather: another place never shows the old place\'s numbers', (t) => {
  const h = boot(t);
  assert.equal(h.place().name, 'Hà Nội (Hoàn Kiếm)');
  h.forecast(forecast());
  Core.settings.location = 1;
  let seen = h.since(() => Core.emit('settings', 'location'));
  assert.equal(h.place().name, 'Đà Nẵng');
  assert.deepEqual(seen, ['WeatherPage.render:null', 'feed.refresh']);
  assert.deepEqual([h.$('wxNow').classes.has('hidden'), h.$('aqiCard').classes.has('hidden')], [true, true]);
  assert.equal(h.debug.weather(), null);
  // a late answer for the place that was left is not shown
  h.forecast(forecast({ temp: 20, at: Date.now() + 5 }));
  assert.equal(h.debug.weather(), null);
  h.forecast(forecast({ loc: '16.05,108.21', temp: 27, aqi: 40 }));
  assert.ok(h.$('wxNow').innerHTML.indexOf('27°') !== -1 && h.$('wxNow').innerHTML.indexOf('Đà Nẵng') !== -1);
  assert.ok(h.$('aqiCard').innerHTML.indexOf('<span class="hmBand0">40</span> Tốt') !== -1);
  // back: what this session saw last for Hà Nội is up at once, and a newer one is asked for
  Core.settings.location = 0;
  seen = h.since(() => Core.emit('settings', 'location'));
  assert.deepEqual(seen, ['WeatherPage.render:20', 'feed.refresh']);
  assert.ok(h.$('wxNow').innerHTML.indexOf('20°') !== -1);
  // an index that is not in the list falls back to the first place
  Core.settings.location = 9;
  assert.equal(h.place().name, 'Hà Nội (Hoàn Kiếm)');
});

test('home settings: clock, lunar line, page motion, and what the phone sent', (t) => {
  const h = boot(t);
  h.forecast(forecast());
  Core.settings.clock24 = false;
  Core.emit('settings', 'clock24');
  assert.equal(h.$('clock').textContent, '8:15');
  Core.settings.showLunar = false;
  Core.emit('settings', 'showLunar');
  assert.equal(h.$('lunarLine').classes.has('hidden'), true);
  assert.equal(h.doc.documentElement.attrs['data-theme'], 'classic', 'nothing stored: the default theme');
  Core.settings.theme = 'aero';
  Core.emit('settings', 'theme');
  assert.equal(h.doc.documentElement.attrs['data-theme'], 'aero');
  assert.equal(h.themeMeasured, 'aero', 'on before the row measures its icons');
  h.doc.documentElement.style = { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } };
  h.doc.documentElement.removeAttribute = function (k) { delete this.attrs[k]; };
  CustomTheme.use([{ id: 'own-a', name: 'Biển', base: 'tvos', colors: { ink: '#001122' } }]);
  Core.settings.theme = 'own-a';
  Core.emit('settings', 'theme');
  assert.deepEqual([h.doc.documentElement.attrs['data-theme'], h.doc.documentElement.style['--ink']], ['tvos', '#001122'], 'one of the family\'s own');
  Core.settings.pageMotion = 'fade';
  Core.emit('settings', 'pageMotion');
  assert.equal(h.doc.body.classes.has('fadePages'), true);

  // a birthday today and another city: the timeline and the place follow; the name is text, never markup
  CONFIG.birthdays = [{ name: 'Bà <b>&"', day: 25, month: 12 }];
  CONFIG.locations = [{ name: 'Huế <i>', latitude: 16.46, longitude: 107.6 }].concat(CONFIG.locations);
  const seen = h.since(() => Core.emit('settings', 'profile'));
  assert.ok(h.$('timeline').innerHTML.indexOf('<span class="hmEvWhen">Hôm nay</span><span class="hmEvName">Sinh nhật Bà &lt;b&gt;&amp;&quot;</span>') !== -1);
  assert.deepEqual(seen, ['WeatherPage.render:null', 'feed.refresh']);
  h.forecast(forecast({ loc: '16.46,107.6', temp: 24 }));
  assert.ok(h.$('wxNow').innerHTML.indexOf('<span>Huế &lt;i&gt;</span>') !== -1);
  // settings.js sends closeHidden and frameGuard to the service itself: not a second time from here
  const before = h.calls.filter((c) => /setServiceOption/.test(c)).length;
  Core.emit('settings', 'closeHidden');
  Core.emit('settings', 'frameGuard');
  assert.equal(h.calls.filter((c) => /setServiceOption/.test(c)).length, before);
});

test('home keys: the row, then the tabs, as the navigation table says', (t) => {
  const h = boot(t);
  h.tap('left');
  assert.deepEqual(h.calls.slice(-2), ['Launcher.key:left,down', 'Launcher.key:left,up']);
  assert.equal(h.inputs, 2, 'Wall.noteInput on every key event');

  // Up from the row: Launcher blurs and says where to
  let seen = h.since(() => h.exits.row('tabs'));
  assert.equal(h.state(), 'home:tabs');
  assert.deepEqual(h.focused(), ['', 'on+focused', '']);
  assert.deepEqual(seen, ['Launcher.blur']);

  seen = h.since(() => h.tap('right'));
  assert.equal(h.state(), 'wx:page');
  assert.deepEqual(seen, ['WeatherPage.enter', 'WeatherPage.focus:0']);
  assert.equal(h.$('track').getAttribute('data-page'), 'wx');
  assert.deepEqual(['pageCal', 'pageHome', 'pageWx'].map((id) => h.$(id).classes.has('on')), [false, false, true]);
  assert.deepEqual(h.focused(), ['', '', 'on']);
  h.tap('right');
  assert.deepEqual(h.calls.slice(-2), ['WeatherPage.key:right,down', 'WeatherPage.key:right,up']);

  seen = h.since(() => h.exits.wx('left'));
  assert.deepEqual(seen, ['WeatherPage.blur', 'WeatherPage.leave']);   // to the tabs: the row stays without the focus
  assert.equal(h.state(), 'home:tabs');
  assert.deepEqual(h.focused(), ['', 'on+focused', '']);
  seen = h.since(() => h.tap('left'));
  assert.deepEqual(seen, ['Calendar.enter']);
  assert.equal(h.state(), 'cal:page');
  assert.equal(h.$('track').getAttribute('data-page'), 'cal');
  assert.deepEqual(h.focused(), ['on', '', '']);

  seen = h.since(() => h.exits.cal('right'));
  assert.deepEqual(seen, ['Calendar.leave']);
  assert.equal(h.state(), 'home:tabs');
  assert.deepEqual(h.focused(), ['', 'on+focused', '']);
  assert.deepEqual(h.since(() => h.tap('back')), ['Launcher.focus:']);   // Back once more: the row, on the tile it was on
  assert.equal(h.state(), 'home:row');
});

test('home keys: OK on the "Cài đặt" tile opens the settings sheet, and the tile has the focus again afterwards', (t) => {
  const h = boot(t);
  h.onKey = (name, action, phase) => { if (name === 'Launcher' && action === 'ok' && phase === 'down') h.exits.row('settings'); };
  let seen = h.since(() => { h.press('ok'); h.press('ok', 'up'); });
  assert.deepEqual(seen, ['Launcher.key:ok,down', 'Launcher.blur', 'Settings.open'], 'the OK that opened the sheet is not released inside it');
  assert.equal(h.state(), 'settings');
  h.tap('down');
  assert.deepEqual(h.calls.slice(-2), ['Settings.key:down,down', 'Settings.key:down,up']);
  h.open.settings = false;
  seen = h.since(() => h.sheetClosed());
  assert.deepEqual(seen, ['Launcher.focus:']);
  assert.equal(h.state(), 'home:row');
});

test('home: the arrow down on Trang chủ opens the drawer when it is clicked (desktop preview)', (t) => {
  const h = boot(t);
  assert.deepEqual(h.since(() => h.$('edgeD').fire('click')), ['Launcher.openDrawer']);
  assert.deepEqual(h.since(() => h.$('edgeD').fire('click')), [], 'not under the drawer');
  h.open.drawer = false;
  h.exits.row('tabs');
  assert.deepEqual(h.since(() => h.$('edgeD').fire('click')), ['Launcher.focus:', 'Launcher.openDrawer']);
});

test('home keys: overlays come first, the gallery before the sheet', (t) => {
  const h = boot(t);
  h.open.drawer = true;
  h.tap('up');
  assert.deepEqual(h.calls.slice(-2), ['Launcher.key:up,down', 'Launcher.key:up,up']);
  h.open.settings = true;
  h.tap('up');
  assert.deepEqual(h.calls.slice(-2), ['Settings.key:up,down', 'Settings.key:up,up']);
  h.open.gallery = true;
  h.tap('up');
  assert.deepEqual(h.calls.slice(-2), ['Wall.key:up,down', 'Wall.key:up,up']);
  // nothing of the shell answers under an overlay, even when the overlay did not use the key
  h.used['Wall.key'] = false;
  h.used['Settings.key'] = false;
  let seen = h.since(() => { h.tap('blue'); h.tap('green'); h.tap('1'); });
  assert.deepEqual(seen.filter((c) => !/^Wall\.key/.test(c)), []);
  h.open.gallery = false;
  seen = h.since(() => { h.tap('blue'); h.tap('green'); h.tap('1'); });
  assert.deepEqual(seen.filter((c) => !/^Settings\.key/.test(c)), []);
});

test('home keys: the digits open an app of the row; the colour keys do nothing on Trang chủ', (t) => {
  const h = boot(t);
  h.used['Launcher.key'] = false;
  let seen = h.since(() => h.tap('4'));
  assert.deepEqual(seen, ['Launcher.key:4,down', 'Launcher.openDock:4', 'Launcher.key:4,up']);
  seen = h.since(() => h.press('4', 'repeat'));
  assert.deepEqual(seen, ['Launcher.key:4,repeat'], 'once per press');
  seen = h.since(() => h.tap('8'));
  assert.deepEqual(seen, ['Launcher.key:8,down', 'Launcher.key:8,up']);
  const colours = () => { for (const k of ['red', 'green', 'yellow', 'blue']) h.tap(k); };
  seen = h.since(colours);
  assert.deepEqual(seen.filter((c) => !/^Launcher\.key/.test(c)), []);
  assert.equal(h.state(), 'home:row');

  // a module that used the key keeps it
  h.used['Launcher.key'] = true;
  seen = h.since(() => h.tap('2'));
  assert.deepEqual(seen, ['Launcher.key:2,down', 'Launcher.key:2,up']);

  // on Thời tiết: none of them but blue (a test of its own)
  h.exits.row('tabs'); h.tap('right');
  h.used['WeatherPage.key'] = false;
  seen = h.since(() => { for (const k of ['red', 'green', 'yellow', '5']) h.tap(k); });
  assert.deepEqual(seen.filter((c) => !/^WeatherPage\.key/.test(c)), []);
  assert.equal(h.state(), 'wx:page');
  h.exits.wx('left');
  // on the tabs the shell uses the arrows itself and still offers the digits
  seen = h.since(() => { colours(); h.tap('up'); h.tap('2'); });
  assert.deepEqual(seen, ['Launcher.openDock:2']);
  assert.equal(h.state(), 'home:tabs');
});

test('home keys: OK on "Cài đặt" opens the sheet; the row lets go of its focus meanwhile and has it back afterwards', (t) => {
  const h = boot(t);
  let seen = h.since(() => h.exits.row('settings'));
  assert.deepEqual(seen, ['Launcher.blur', 'Settings.open']);
  assert.equal(h.state(), 'settings');
  assert.equal(h.debug.state().veiled, true);
  assert.equal(h.doc.body.classes.has('hmSheet'), true, 'the toast makes room for the sheet (base.css)');
  h.open.settings = false;
  seen = h.since(() => h.sheetClosed());
  assert.deepEqual(seen, ['Launcher.focus:']);
  assert.equal(h.debug.state().veiled, false);
  assert.equal(h.doc.body.classes.has('hmSheet'), false);
});

test('home keys: yellow over the drawer arranges the row; the rest of that press is over', (t) => {
  const h = boot(t);
  h.used['Launcher.key'] = false;
  h.open.drawer = true;
  let seen = h.since(() => { h.press('yellow'); h.press('yellow', 'repeat'); h.press('yellow', 'up'); });
  assert.deepEqual(seen, ['Launcher.key:yellow,down', 'Launcher.arrange:true']);
  assert.equal(h.state(), 'home:arrange');
  // what else the drawer leaves is nobody's
  h.arranging = false;
  h.open.drawer = true;
  seen = h.since(() => { h.tap('blue'); h.tap('green'); h.tap('red'); h.tap('3'); });
  assert.deepEqual(seen.filter((c) => !/^Launcher\.key/.test(c)), []);
  assert.equal(h.state(), 'drawer');

  // no app on Trang chủ: nothing to arrange, the drawer stays (Launcher says so in a toast)
  h.homeCount = 0;
  seen = h.since(() => h.tap('yellow'));
  assert.ok(seen.indexOf('Launcher.arrange:true') !== -1);
  assert.equal(h.state(), 'drawer');
});

test('home keys: while the row is arranged every key is Launcher\'s, and what it leaves does nothing', (t) => {
  const h = boot(t);
  h.arranging = true;   // as after OK held 600 ms on a tile: the shell was not told
  assert.equal(h.state(), 'home:arrange');
  let seen = h.since(() => { for (const k of ['left', 'right', 'up', 'down', 'ok', 'back']) h.tap(k); });
  assert.equal(seen.length, 12);
  assert.deepEqual(seen.filter((c) => !/^Launcher\.key:/.test(c)), []);
  assert.deepEqual(seen.slice(8, 10), ['Launcher.key:ok,down', 'Launcher.key:ok,up'], 'OK with its release, as the hold needs');

  // the colour keys and the digits: no wallpaper, no app, no sheet, and the mode stays on
  h.used['Launcher.key'] = false;
  seen = h.since(() => { for (const k of ['red', 'green', 'yellow', 'blue', '1', '7', 'up', 'chup']) h.tap(k); });
  assert.deepEqual(seen.filter((c) => !/^Launcher\.key:/.test(c)), []);
  assert.equal(h.state(), 'home:arrange');

  // Back: Launcher leaves the mode; the release is not passed on to the row at rest
  h.used['Launcher.key'] = true;
  h.onKey = (name, action, phase) => { if (action === 'back' && phase === 'down') h.arranging = false; };
  seen = h.since(() => { h.press('back'); h.press('back', 'repeat'); h.press('back', 'up'); });
  assert.deepEqual(seen, ['Launcher.key:back,down']);
  assert.equal(h.state(), 'home:row');
  h.onKey = null;

  // a click (desktop preview) moves nothing while the row is arranged
  h.arranging = true;
  seen = h.since(() => { h.$('tabs').children[2].fire('click'); h.$('edgeD').fire('click'); });
  assert.deepEqual(seen, []);
  assert.equal(h.state(), 'home:arrange');
});

test('home: the settings sheet can end in pick mode or in arrange mode', (t) => {
  const h = boot(t);
  h.used['Launcher.key'] = false;
  // "Ứng dụng ở Trang chủ"
  h.exits.row('settings');
  h.onKey = (name, action, phase) => { if (name === 'Settings' && action === 'ok' && phase === 'down') { h.open.settings = false; h.sheetClosed(h.next); } };
  h.next = 'pick';
  let seen = h.since(() => { h.press('ok'); h.press('ok', 'up'); });
  assert.deepEqual(seen, ['Settings.key:ok,down', 'Launcher.focus:', 'Launcher.pick'], 'the OK that chose the row is not released in the drawer');
  assert.equal(h.state(), 'drawer');
  assert.equal(h.debug.state().veiled, false);
  assert.equal(h.doc.body.classes.has('hmSheet'), false);
  h.open.drawer = false;

  // "Sắp xếp Trang chủ"
  h.exits.row('settings');
  h.next = 'arrange';
  seen = h.since(() => { h.press('ok'); h.press('ok', 'up'); });
  assert.deepEqual(seen, ['Settings.key:ok,down', 'Launcher.focus:', 'Launcher.arrange:true']);
  assert.equal(h.state(), 'home:arrange');
});

test('home resume: arrange mode is cancelled by Launcher.reset, and the keys are the row\'s again', (t) => {
  const h = boot(t);
  h.used['Launcher.key'] = false;
  h.arranging = true;
  h.press('ok');   // an app is picked up, OK still down
  assert.equal(h.state(), 'home:arrange');
  t.mock.timers.setTime(Date.now() + 3600000);
  const seen = h.since(() => h.doc.fire('visibilitychange'));
  assert.deepEqual(seen, ['Input.reset', 'Settings.reset', 'Wall.closeGallery', 'Launcher.reset', 'Launcher.blur', 'Launcher.focus:0']);
  assert.equal(seen.indexOf('Launcher.arrange:false'), -1, 'Launcher.reset is what ends the mode (it saves what was held)');
  assert.equal(h.state(), 'home:row');
  assert.deepEqual(h.since(() => { h.press('ok', 'up'); h.tap('4'); }), ['Launcher.key:ok,up', 'Launcher.key:4,down', 'Launcher.openDock:4', 'Launcher.key:4,up']);
});

test('home keys: the calendar gets every key first, with its real phase', (t) => {
  const h = boot(t);
  h.exits.row('tabs'); h.tap('left');
  assert.equal(h.state(), 'cal:page');
  let seen = h.since(() => { h.press('red'); h.press('red', 'repeat'); h.press('red', 'up'); h.tap('green'); h.tap('yellow'); h.tap('chup'); h.tap('chdown'); });
  assert.deepEqual(seen, ['Calendar.key:red,down', 'Calendar.key:red,repeat', 'Calendar.key:red,up', 'Calendar.key:green,down',
    'Calendar.key:green,up', 'Calendar.key:yellow,down', 'Calendar.key:yellow,up', 'Calendar.key:chup,down', 'Calendar.key:chup,up',
    'Calendar.key:chdown,down', 'Calendar.key:chdown,up']);
  // what the calendar leaves is nobody's, but for blue (the next test): green is not the wallpaper, yellow arranges nothing
  h.used['Calendar.key'] = false;
  seen = h.since(() => { for (const k of ['green', 'yellow', 'red', '3']) h.tap(k); });
  assert.deepEqual(seen.filter((c) => !/^Calendar\.key/.test(c)), []);
  assert.equal(h.state(), 'cal:page');
});

test('home keys: blue on Lịch and Thời tiết opens the sheet on the themes; closing it gives the page its keys back', (t) => {
  const h = boot(t);
  h.used['Calendar.key'] = h.used['WeatherPage.key'] = false;
  h.exits.row('tabs'); h.tap('left');
  let seen = h.since(() => { h.press('blue'); h.press('blue', 'repeat'); h.press('blue', 'up'); });
  assert.deepEqual(seen, ['Calendar.key:blue,down', 'Settings.open:theme'], 'the rest of that press is over');
  assert.equal(h.state(), 'settings');
  assert.equal(h.debug.state().veiled, true);
  h.open.settings = false;
  assert.deepEqual(h.since(() => h.sheetClosed()), []);
  assert.equal(h.state(), 'cal:page');
  assert.equal(h.debug.state().veiled, false);

  h.exits.cal('right'); h.tap('right');
  assert.equal(h.state(), 'wx:page');
  assert.deepEqual(h.since(() => h.tap('blue')), ['WeatherPage.key:blue,down', 'WeatherPage.blur', 'Settings.open:theme']);
  h.open.settings = false;
  assert.deepEqual(h.since(() => h.sheetClosed()), ['WeatherPage.focus:'], 'on the day it was on');
  assert.equal(h.state(), 'wx:page');
});

test('home keys: a press that moved the keys elsewhere is over', (t) => {
  const h = boot(t);
  // Right held on the tabs: the page changes on the press; the repeats and the release reach nobody
  h.exits.row('tabs');
  let seen = h.since(() => { h.press('right'); h.press('right', 'repeat'); h.press('right', 'repeat'); h.press('right', 'up'); });
  assert.deepEqual(seen, ['WeatherPage.enter', 'WeatherPage.focus:0']);
  assert.equal(h.inputs, 4, 'they still count as input for the wallpaper');
  // the next press is a new one
  seen = h.since(() => h.tap('right'));
  assert.deepEqual(seen, ['WeatherPage.key:right,down', 'WeatherPage.key:right,up']);

  // Back closes the sheet on the press: the release is not for the page underneath
  h.open.settings = true;
  h.onKey = (name, action, phase) => { if (name === 'Settings' && phase === 'down') h.open.settings = false; };
  seen = h.since(() => { h.press('back'); h.press('back', 'up'); });
  assert.deepEqual(seen, ['Settings.key:back,down']);
  h.onKey = null;

  // a key that stays with the same module is delivered whole
  seen = h.since(() => { h.press('left'); h.press('left', 'repeat'); h.press('left', 'up'); });
  assert.deepEqual(seen, ['WeatherPage.key:left,down', 'WeatherPage.key:left,repeat', 'WeatherPage.key:left,up']);
});

test('home keys: a release whose press was never seen does no harm', (t) => {
  const h = boot(t);
  let seen = h.since(() => h.press('ok', 'up'));
  assert.deepEqual(seen, ['Launcher.key:ok,up']);            // Launcher ignores it: nothing went down here
  h.exits.row('tabs');
  seen = h.since(() => { h.press('ok', 'up'); h.press('right', 'up'); h.press('right', 'repeat'); });
  assert.deepEqual(seen, []);
  assert.equal(h.state(), 'home:tabs', 'tabs act on a press only');
  assert.deepEqual(h.since(() => h.exits.row('settings')), []);
  assert.equal(h.state(), 'home:tabs', 'and an exit from a row that no longer has the keys is ignored');
});

test('home keys: a module that throws does not take the keys away', (t) => {
  const h = boot(t);
  const errors = t.mock.method(console, 'error', () => {});
  h.onKey = () => { throw new Error('broken tile'); };
  assert.equal(h.press('left'), true);
  assert.equal(errors.mock.calls.length, 1);
  h.onKey = null;
  h.exits.row('tabs');
  h.tap('right');
  assert.equal(h.state(), 'wx:page');
});

test('home resume: everything closed, Trang chủ, the first icon; the slow part later, once', (t) => {
  const h = boot(t);
  h.forecast(forecast());
  // on Thời tiết, with the sheet and the gallery up (they open on Trang chủ only: the worst case), a key still down
  h.exits.row('tabs'); h.tap('right');
  h.open.settings = true;
  h.open.gallery = true;
  h.press('ok');
  t.mock.timers.setTime(new Date(2026, 11, 25, 22, 41, 5).getTime());
  h.run(1);   // whatever was due in between has run (the mock replays every interval; a TV would not)
  const inputs = h.inputs;

  let seen = h.since(() => { h.doc.fire('visibilitychange'); h.doc.fire('appcontrol'); });
  assert.equal(h.inputs, inputs + 1, 'the wallpaper is told once, so its overdue tick stays quiet while the page is redrawn');
  assert.equal(h.doc.body.classes.has('hmSheet'), false);
  assert.deepEqual(seen, ['Input.reset', 'Settings.reset', 'Wall.closeGallery', 'Launcher.reset', 'WeatherPage.blur', 'WeatherPage.leave',
    'Launcher.focus:0'], 'the second event of one return is ignored');
  assert.equal(h.state(), 'home:row');
  assert.equal(h.$('track').getAttribute('data-page'), 'home');
  assert.equal(h.$('track').classes.has('hmJump'), false);
  assert.deepEqual(h.focused(), ['', 'on', '']);
  assert.equal(h.$('clock').textContent, '22:41', 'the clock is right at once');
  assert.equal(h.debug.state().veiled, false);

  // the OK that was down before is not owed a release; a fresh press works
  seen = h.since(() => { h.press('ok', 'up'); h.tap('left'); });
  assert.deepEqual(seen, ['Launcher.key:ok,up', 'Launcher.key:left,down', 'Launcher.key:left,up']);

  seen = h.since(() => t.mock.timers.tick(590));
  assert.deepEqual(seen, []);
  seen = h.since(() => h.run(20));
  assert.deepEqual(seen, ['feed.refresh', 'Wall.resume', 'Platform.helloService', 'Settings.syncProfile', 'Launcher.load', 'Calendar.refresh',
    'WeatherPage.tick']);
  assert.equal(h.emitted.filter((e) => e[0] === 'resume').length, 1);
  assert.equal(h.emitted.filter((e) => e[0] === 'day').length, 0);

  // hidden pages do not resume; a later return does, again
  h.doc.hidden = true;
  assert.deepEqual(h.since(() => h.doc.fire('visibilitychange')), []);
  h.doc.hidden = false;
  t.mock.timers.setTime(Date.now() + 5000);
  seen = h.since(() => h.doc.fire('appcontrol'));
  assert.deepEqual(seen.slice(0, 4), ['Input.reset', 'Settings.reset', 'Wall.closeGallery', 'Launcher.reset']);
});

test('home resume: back on another day', (t) => {
  const h = boot(t, { now: new Date(2026, 11, 25, 23, 50) });
  t.mock.timers.setTime(new Date(2026, 11, 27, 7, 3, 20).getTime());   // nothing ran in between
  h.doc.fire('visibilitychange');
  assert.equal(h.$('clock').textContent, '07:03');
  assert.equal(h.$('dateLine').textContent, 'Chủ Nhật, 27 tháng 12');
  assert.ok(/5 ngày<\/span><span class="hmEvName">Tết Dương lịch/.test(h.$('timeline').innerHTML));
  assert.equal(h.emitted.filter((e) => e[0] === 'day').length, 0);
  h.run(700);
  const days = h.emitted.filter((e) => e[0] === 'day');
  assert.equal(days.length, 1, 'the new day is announced with the slow part, once');
  assert.equal(days[0][1].getDate(), 27);
  assert.ok(h.calls.indexOf('Calendar.refresh') !== -1);
  // and the clock keeps going from there
  t.mock.timers.tick(40000);
  assert.equal(h.$('clock').textContent, '07:04');
  assert.equal(h.emitted.filter((e) => e[0] === 'day').length, 1);
});

test('home: the phone is asked every 20 seconds while the page shows', (t) => {
  const h = boot(t);
  const polls = () => h.calls.filter((c) => c === 'Settings.syncProfile').length;
  t.mock.timers.tick(61000);
  assert.equal(polls(), 3);
  h.setupPanel = true;   // the setup panel is open: it asks by itself
  t.mock.timers.tick(60000);
  assert.equal(polls(), 3);
  h.setupPanel = false;
  t.mock.timers.tick(20000);
  assert.equal(polls(), 4);
  h.doc.hidden = true;
  t.mock.timers.tick(60000);
  assert.equal(polls(), 4);
});

test('home debug: go(page) for the console', (t) => {
  const h = boot(t);
  let seen = h.since(() => h.debug.go('wx'));
  assert.deepEqual(seen, ['Launcher.blur', 'WeatherPage.enter', 'WeatherPage.focus:0']);
  assert.equal(h.state(), 'wx:page');
  seen = h.since(() => h.debug.go('cal'));
  assert.deepEqual(seen, ['WeatherPage.blur', 'WeatherPage.leave', 'Calendar.enter']);
  h.debug.go('home');
  assert.equal(h.state(), 'home:row');
  assert.deepEqual(h.since(() => h.debug.go('home')), []);
  const s = h.debug.state();
  assert.deepEqual([s.page, s.zone, s.keys, s.day, s.place.name], ['home', 'row', 'home:row', '2026-12-25', 'Hà Nội (Hoàn Kiếm)']);
});
