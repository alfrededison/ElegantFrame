'use strict';
// The settings sheet, the phone setup panel and the update check: which rows there are, what each key does to
// them, what is stored and announced, the scroll maths. The real Core and the real QR generator run under it, on a
// small stand-in for the DOM (elements keep children, classes, text and style) and for Platform, Profile and Wall.
const test = require('node:test');
const assert = require('node:assert/strict');

const DEFAULTS = { language: 'auto', theme: 'classic', pageMotion: 'slide', returnHome: true, closeHidden: 5, frameGuard: true,
  wallpaper: 'photo', wallpaperEvery: 60, wallpaperPin: '', clock24: true, showLunar: true, showWeather: true,
  location: 0, drawerSort: 'name' };

const PLACES = [
  { name: 'Hà Nội (Hoàn Kiếm)', latitude: 21.03, longitude: 105.85 },
  { name: 'TP. Hồ Chí Minh', latitude: 10.78, longitude: 106.7 },
  { name: 'Đà Nẵng', latitude: 16.05, longitude: 108.21 }
];

const APPS = [
  { id: 'yt.app', storeId: '111', title: 'YouTube' },
  { id: 'nf.app', storeId: '222', title: 'Netflix' },
  { id: 'vtv.app', storeId: '444', title: 'VTVgo' }
];

const SETUP = 'Điện thoại / máy tính';

// Each group of the sheet and its rows. The two lists that TV and phone fill in are looked at in their own tests.
const GROUPS = {
  'Giao diện': ['Chủ đề', 'Đồng hồ 24 giờ', 'Hiện ngày âm', 'Chuyển trang'],
  'Hình nền': ['Kiểu hình nền', 'Chọn hình nền', 'Đổi hình nền mỗi'],
  'Thời tiết': ['Vị trí', 'Hiện thời tiết ở Trang chủ'],
  'Ứng dụng': ['Ứng dụng ở Trang chủ', 'Sắp xếp Trang chủ', 'Xếp Tất cả ứng dụng', 'Thêm trang web'],
  'TV và Art Mode': ['Về màn hình này khi thoát ứng dụng', 'Đóng ứng dụng chạy ẩn sau', 'The Frame: chờ hết Art Mode', 'Cài đặt của TV'],
  'Ngôn ngữ / Language': ['Theo ngôn ngữ của TV', 'Tiếng Việt', 'English'],
  'Thông tin': null
};
const MAIN = Object.keys(GROUPS).concat(SETUP);

function fakeDocument(ids) {
  const byId = {};
  function element(tag) {
    const classes = new Set();
    const node = {
      tag, id: '', textContent: '', style: {}, children: [], html: '', width: 360, height: 360, fills: [],
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
      appendChild(child) { node.children.push(child); return child; },
      getContext() {
        return { fillStyle: '', fillRect(x, y, w, h) { node.fills.push([this.fillStyle, x, y, w, h]); } };
      }
    };
    Object.defineProperty(node, 'className', {
      get: () => Array.from(classes).join(' '),
      set(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); }
    });
    Object.defineProperty(node, 'innerHTML', {
      get: () => node.html,
      set(v) { node.html = v; node.children = []; }
    });
    return node;
  }
  ids.forEach((id) => { byId[id] = element('div'); byId[id].id = id; });
  return { createElement: element, getElementById: (id) => byId[id] || null, body: element('body') };
}

/**
 * A fresh Settings. o: stored (settings on the TV), themes (the family's own), config (over the test CONFIG), version, net (Platform.network),
 * load (what Platform.tvLoad answers; default: nothing measured yet, null: the service is silent), launcher (the Launcher there is; default: one with 5 apps on Home, null: none), service (see state.service).
 * calls.next lists what onClose was given, one entry per call. The clock and the timers are the test's: tick(ms)
 * moves them. A timer set by a timer that fires inside a tick (Core.idle after boot's 4 s) needs a tick of its own.
 */
function boot(t, o) {
  o = o || {};
  t.mock.timers.reset();   // a test may boot twice
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: Date.UTC(2026, 0, 10, 5) });
  const data = {};
  if (o.stored) data.settings = JSON.stringify(o.stored);
  if (o.update) data.update = JSON.stringify(o.update);
  const calls = { events: [], option: [], json: [], gallery: [], close: 0, next: [], reload: 0, publish: 0, sync: 0, listen: 0, tvSettings: 0, toast: [],
    hello: 0, launcher: [], load: 0 };
  // service: what Profile.publish tells its callback (true = the service took page and PIN, false = no answer);
  // undefined = no callback at all, as in the preview. A function is called with the callback, to answer later.
  const state = { net: o.net === undefined ? { type: 'wifi', ssid: 'Nha', ip: '192.168.1.7' } : o.net, inbox: null, jsonCb: null,
    service: o.service,
    load: o.load === undefined ? { cpu: null, ram: null, cpuPeak: null, ramPeak: null } : o.load };

  global.CONFIG = Object.assign({
    location: PLACES[0], locations: PLACES.slice(), hidden: ['e-manual'], hiddenIds: ['3202106023989'],
    repo: '', birthdays: [], defaults: JSON.parse(JSON.stringify(DEFAULTS))
  }, o.config);
  global.Platform = {
    store: {
      get: (key, fallback) => (key in data ? JSON.parse(data[key]) : fallback),
      set: (key, value) => { data[key] = JSON.stringify(value); }
    },
    version: () => o.version || '0.1.0',
    setServiceOption: (key, value) => calls.option.push([key, value]),
    getJSON: (url, cb) => { calls.json.push(url); state.jsonCb = cb; },
    deviceInfo: (cb) => cb({ model: 'QA55LS03B', firmware: 'T-1700', network: 'Wi-Fi · Nha', ip: '192.168.1.7', storage: '2.1 GB' }),
    network: (cb) => cb(state.net),
    tvLoad: (cb) => { calls.load++; cb(state.load); },
    helloService: (done) => { calls.hello++; if (done) done(); },
    openTvSettings: (onError) => { calls.tvSettings++; onError(new Error('no settings app')); }
  };
  global.Profile = {
    pin: () => '778543',
    publish: (cb) => {
      calls.publish++;
      if (typeof state.service === 'function') state.service(cb);
      else if (cb && state.service !== undefined) cb(state.service);
    },
    // As profile.js: nothing waiting, no callback.
    sync: (cb) => { calls.sync++; if (state.syncing) return false; if (state.inbox) { const got = state.inbox; state.inbox = null; got(cb); } return true; },
    listen: (cb) => { calls.listen++; state.news = cb; }
  };
  global.Wall = { openGallery: (cb) => calls.gallery.push(cb) };
  // The modes are the launcher's and home.js starts them: the sheet must call none of these itself.
  const launcher = { homeCount: () => 5 };
  for (const name of ['pick', 'arrange', 'openDrawer', 'closeDrawer', 'focus']) launcher[name] = () => { calls.launcher.push(name); };
  if (o.launcher === null) delete global.Launcher; else global.Launcher = Object.assign(launcher, o.launcher);
  global.I18n = { en: false, lang: 'vi' };
  global.T = function (text) { const a = arguments; return text.replace(/\{(\d)\}/g, (m, i) => a[+i + 1]); };
  global.qrcode = require('../app/js/vendor/qrcode.js');
  global.location = { reload: () => { calls.reload++; } };
  global.document = fakeDocument(['settings', 'settingsGroups', 'settingsPane', 'settingsList', 'settingsTitle', 'settingsBack', 'setupPanel', 'spQr', 'spUrl',
    'spPin', 'spGot', 'toast']);
  global.document.getElementById('settings').classList.add('hidden');
  global.document.getElementById('setupPanel').classList.add('hidden');

  delete require.cache[require.resolve('../app/js/customtheme.js')];
  global.CustomTheme = require('../app/js/customtheme.js');
  global.CustomTheme.use(o.themes);                    // index.html does it, before the first frame
  delete require.cache[require.resolve('../app/js/core.js')];
  delete require.cache[require.resolve('../app/js/settings.js')];
  delete require.cache[require.resolve('../app/js/wall.js')];
  const { Core } = require('../app/js/core.js');
  global.Core = Core;
  global.Wall.move = require('../app/js/wall.js').Wall.move;   // the walk among tiles is the gallery's
  const toast = Core.toast;
  Core.toast = (text) => { calls.toast.push(text); toast(text); };
  const { Settings } = require('../app/js/settings.js');
  Core.on('settings', (key) => calls.events.push(key));
  Settings.init({ onClose: function (next) { calls.close++; calls.next.push(arguments.length ? next : 'no argument'); } });
  if (o.apps !== null) Core.emit('apps', o.apps || APPS);

  const $ = (id) => global.document.getElementById(id);
  const press = (action, n) => { let r; for (let i = 0; i < (n === undefined ? 1 : n); i++) r = Settings.key(action, 'down'); return r; };
  /** The key kept down: it walks as far as the list goes, where presses would go round. */
  const hold = (action) => { for (let i = 0; i < 40; i++) Settings.key(action, 'repeat'); };
  const view = () => Settings.view();
  const has = (label) => view().rows.some((r) => r.label === label);
  /** Walk to the row with this label: on the page that is showing, else in the group it belongs to. */
  const goTo = (label) => {
    if (!has(label)) {
      const group = MAIN.find((g) => (GROUPS[g] || []).indexOf(label) !== -1);
      while (view().title !== 'Cài đặt') press('back');
      if (group) { goTo(group); press('ok'); }
    }
    const i = view().rows.findIndex((r) => r.label === label);
    assert.notEqual(i, -1, 'no row ' + label);
    hold('up');
    press('down', i);
    assert.equal(view().rows[view().focus].label, label);
  };
  /** The row with this label, walking to its group when another page is showing. */
  const row = (label) => { if (!has(label)) goTo(label); return view().rows.find((r) => r.label === label); };
  return { Settings, Core, calls, state, data, $, press, hold, view, row, goTo,
    saved: () => JSON.parse(data.settings), tick: (ms) => t.mock.timers.tick(ms),
    shown: (id) => !$(id).classList.contains('hidden') };
}

// ---- the row model ---------------------------------------------------------------------------------

test('settings: the sheet opens on its groups, in this order, each with a name, a short hint and an icon', (t) => {
  const s = boot(t);
  assert.equal(s.Settings.isOpen(), false);
  s.Settings.open();
  assert.equal(s.Settings.isOpen(), true);
  assert.equal(s.shown('settings'), true);
  const v = s.view();
  assert.equal(v.title, 'Cài đặt');
  assert.equal(v.focus, 0);
  assert.deepEqual(v.rows.map((r) => r.label), MAIN);
  assert.deepEqual(v.rows.map((r) => r.kind), ['open', 'open', 'open', 'open', 'open', 'open', 'open', 'run']);
  const drawn = s.$('settingsGroups').children;
  assert.equal(drawn.length, MAIN.length);
  drawn.forEach((el, i) => {
    assert.match(el.children[0].html, /^<svg /);
    assert.deepEqual(el.children[1].children.map((c) => c.textContent), [v.rows[i].label, v.rows[i].hint]);
    assert.ok(v.rows[i].hint.length > 0 && v.rows[i].hint.length <= 26, v.rows[i].hint);
    assert.equal(el.children.length, v.rows[i].kind === 'open' ? 3 : 2);   // no chevron on the one that opens no group
    assert.equal(el.classList.contains('direct'), v.rows[i].kind === 'run');
  });
});

test('settings: each group has these rows, in this order, and none of a dropped feature', (t) => {
  const s = boot(t);
  s.Settings.open();
  const kinds = { 'Hình nền': ['cycle', 'run', 'cycle'], 'Thời tiết': ['open', 'cycle'], 'Giao diện': ['open', 'cycle', 'cycle', 'cycle'],
    'Ứng dụng': ['run', 'run', 'cycle', 'run'], 'TV và Art Mode': ['cycle', 'cycle', 'cycle', 'run'] };
  for (const group of Object.keys(kinds)) {
    s.goTo(group);
    s.press('ok');
    const v = s.view();
    assert.equal(v.title, group);
    assert.equal(v.focus, 0);
    assert.equal(s.$('settingsTitle').textContent, group);
    assert.deepEqual(v.rows.map((r) => r.label), GROUPS[group]);
    assert.deepEqual(v.rows.map((r) => r.kind), kinds[group], group);
    const text = JSON.stringify(v.rows);
    for (const gone of ['Màn hình chờ', 'Tin', 'vàng', 'tiếng Anh', 'CPU', 'Số ô', 'tối hơn', 'Bing', 'Wikimedia', 'đang hiện', 'Đang ẩn']) {
      assert.equal(text.includes(gone), false, gone);
    }
    s.press('back');
  }
});

test('settings: the rows of the focused group show beside it, without a focus or a hint until the remote goes in', (t) => {
  const s = boot(t, { stored: { wallpaper: 'family' } });
  s.Settings.open();
  const marked = (els, name) => els.map((el, i) => (el.classList.contains(name) ? i : -1)).filter((i) => i !== -1);
  const groups = () => s.$('settingsGroups').children;
  const rows = () => s.$('settingsList').children[0].children;
  const look = () => ({ inside: s.$('settings').classList.contains('inside'), title: s.$('settingsTitle').textContent, back: s.$('settingsBack').style.visibility,
    focused: marked(groups(), 'focused'), current: marked(groups(), 'current'), row: marked(rows(), 'focused') });
  const hint = () => s.$('settingsPane').children[1].textContent;
  const labels = () => rows().map((el) => el.children[0].textContent);
  MAIN.forEach((group, i) => {
    assert.deepEqual(look(), { inside: false, title: group === SETUP ? 'Cài đặt bằng điện thoại / máy tính' : group, back: 'hidden', focused: [i], current: [], row: [] });
    if (GROUPS[group]) assert.deepEqual(labels(), GROUPS[group]);
    assert.equal(hint(), '');
    s.press('down');
  });
  s.goTo(SETUP);
  assert.equal(labels().length, 4);                    // the phone's entry says what it is for
  s.goTo('Hình nền');
  s.press('ok');
  assert.match(hint(), /Chưa có ảnh gia đình/);
  s.press('back');
  assert.equal(hint(), '');

  s.goTo('Thời tiết');
  s.press('right');
  assert.deepEqual(look(), { inside: true, title: 'Thời tiết', back: 'hidden', focused: [], current: [2], row: [0] });
  s.press('ok');                                       // Vị trí: a page inside the group, with a way back drawn
  assert.deepEqual(look(), { inside: true, title: 'Thời tiết: vị trí', back: 'visible', focused: [], current: [2], row: [0] });
  s.press('back');
  s.press('back');
  assert.deepEqual(look(), { inside: false, title: 'Thời tiết', back: 'hidden', focused: [2], current: [], row: [] });
  // Closed from inside a group, it opens on the first group again.
  s.press('ok');
  s.Settings.reset();
  s.Settings.open();
  assert.deepEqual(look(), { inside: false, title: 'Giao diện', back: 'hidden', focused: [0], current: [], row: [] });
  assert.equal(groups().length, MAIN.length);          // built once
});

test('settings: the values shown are the stored settings', (t) => {
  const s = boot(t, { stored: { wallpaper: 'family', wallpaperEvery: 0, wallpaperPin: 'idb:p-1', location: 2, showWeather: false,
    clock24: false, pageMotion: 'fade', closeHidden: 0, frameGuard: false, drawerSort: 'recent' } });
  s.Settings.open();
  const value = (label) => s.row(label).value;
  assert.equal(value('Kiểu hình nền'), 'Ảnh gia đình');
  assert.equal(value('Chọn hình nền'), 'Đang giữ cố định');
  assert.equal(value('Đổi hình nền mỗi'), '1 ngày');
  assert.equal(value('Vị trí'), 'Đà Nẵng');
  assert.equal(value('Hiện thời tiết ở Trang chủ'), 'Tắt');
  assert.equal(value('Hiện ngày âm'), 'Bật');
  assert.equal(value('Đồng hồ 24 giờ'), 'Tắt');
  assert.equal(value('Chuyển trang'), 'Mờ dần');
  assert.equal(value('Ứng dụng ở Trang chủ'), '5/7');       // what the launcher says
  assert.equal(value('Sắp xếp Trang chủ'), '');
  assert.equal(value('Xếp Tất cả ứng dụng'), 'Mới cài trước');
  assert.equal(value('Về màn hình này khi thoát ứng dụng'), 'Bật');
  assert.equal(value('Đóng ứng dụng chạy ẩn sau'), 'Không đóng');
  assert.equal(value('The Frame: chờ hết Art Mode'), 'Tắt');
  assert.match(s.row('Chuyển trang').hint, /Mờ dần nhẹ hơn cho TV/);
  assert.match(s.row('The Frame: chờ hết Art Mode').hint, /Tắt nếu TV không tự về màn hình này sau khi rời Art Mode/);
});

test('settings: Right, Left and OK step through the values; each change is saved, then announced with its key', (t) => {
  const s = boot(t);
  s.Settings.open();
  const cases = [
    ['Kiểu hình nền', 'wallpaper', ['mix', 'family', 'black', 'photo']],
    ['Đổi hình nền mỗi', 'wallpaperEvery', [180, 0, 5, 15, 30, 60]],
    ['Hiện thời tiết ở Trang chủ', 'showWeather', [false, true]],
    ['Hiện ngày âm', 'showLunar', [false, true]],
    ['Đồng hồ 24 giờ', 'clock24', [false, true]],
    ['Chuyển trang', 'pageMotion', ['fade', 'slide']],
    ['Xếp Tất cả ứng dụng', 'drawerSort', ['recent', 'name']],
    ['Về màn hình này khi thoát ứng dụng', 'returnHome', [false, true]],
    ['Đóng ứng dụng chạy ẩn sau', 'closeHidden', [15, 0, 5]],
    ['The Frame: chờ hết Art Mode', 'frameGuard', [false, true]]
  ];
  for (const [label, key, values] of cases) {
    s.goTo(label);
    s.calls.events.length = 0;
    for (const v of values) {
      // The listener sees the value already stored.
      let seen;
      const check = (k) => { if (k === key && seen === undefined) seen = s.saved()[key]; };
      s.Core.on('settings', check);
      assert.equal(s.press('right'), true);
      assert.equal(s.Core.settings[key], v, label);
      assert.equal(seen, v, label + ' saved before the event');
    }
    assert.deepEqual(s.calls.events, values.map(() => key), label);
    // Left goes the other way round, OK goes forward: back where it started.
    s.press('left');
    assert.equal(s.Core.settings[key], values[values.length - 2], label);
    s.press('ok');
    assert.equal(s.Core.settings[key], values[values.length - 1], label);
  }
  assert.equal(s.Settings.isOpen(), true);
  assert.equal(s.calls.close, 0);
});

const THEMES = ['Mặc định', 'Aero Vista', 'Crystal Glass', 'Kính trong suốt', 'Apple TV', 'Cầu vồng', 'Cầu vồng đêm', 'Khung gỗ'];

test('settings: the themes are tiles; every one has its picture, its colours in themes.css and says what it looks like', (t) => {
  const fs = require('node:fs'), path = require('node:path'), app = path.join(__dirname, '..', 'app');
  const css = fs.readFileSync(path.join(app, 'css', 'themes.css'), 'utf8');
  const s = boot(t), offered = [];
  s.Settings.open();
  s.goTo('Chủ đề');
  s.press('ok');
  assert.equal(s.view().title, 'Chủ đề');
  assert.deepEqual(s.view().rows.map((r) => r.label), THEMES);
  assert.equal(new Set(s.view().rows.map((r) => r.hint)).size, THEMES.length);
  assert.equal(s.$('settingsList').classList.contains('grid'), true);
  s.$('settingsList').children[0].children.forEach((tile, i) => {
    assert.equal(tile.className.split(' ')[0], 'thTile');
    assert.ok(fs.existsSync(path.join(app, tile.children[2].src)), tile.children[2].src);
    s.press('ok');                                     // the first is on already: OK changes nothing there
    offered.push(s.Core.settings.theme);
    assert.equal(tile.children[2].src, 'img/theme/' + s.Core.settings.theme + '.jpg');
    assert.deepEqual(s.view().rows.map((r) => r.value), THEMES.map((_, k) => (k === i ? '✓' : '')));
    if (i % 4 < 3) s.press('right'); else { s.press('left', 3); s.press('down'); }
  });
  assert.deepEqual(offered.slice().sort(), ['classic'].concat(css.match(/^html\[data-theme="\w+"\] \{$/gm).map((l) => l.split('"')[1])).sort());
  assert.deepEqual(s.calls.events, offered.slice(1).map(() => 'theme'));   // once for each change, none for the one that was on
  assert.equal(s.saved().theme, 'rainbowWood');
});

test('settings: the arrows walk the tiles, from the theme that is on; Left on the first of a line and Back leave them', (t) => {
  const s = boot(t, { stored: { theme: 'rainbow' } });
  s.Settings.open();
  assert.equal(s.row('Chủ đề').value, 'Cầu vồng');
  s.goTo('Chủ đề');
  s.press('right');
  const at = () => THEMES[s.view().focus];
  for (let i = 0; i < 5; i++) s.Settings.key('right', 'repeat');   // the Right that opened the page, still held
  assert.equal(at(), 'Cầu vồng');
  const walk = [['right', 'Cầu vồng đêm'], ['right', 'Khung gỗ'], ['right', 'Khung gỗ'], ['down', 'Khung gỗ'], ['up', 'Kính trong suốt'],
    ['up', 'Kính trong suốt'], ['left', 'Crystal Glass'],
    ['left', 'Aero Vista'], ['down', 'Cầu vồng'], ['left', 'Apple TV']];
  for (const [action, name] of walk) { s.press(action); assert.equal(at(), name, action); }
  for (let i = 0; i < 5; i++) s.Settings.key('right', 'repeat');   // pressed here, a held key walks, and stops at the edge
  assert.equal(at(), 'Khung gỗ');
  for (let i = 0; i < 5; i++) s.Settings.key('left', 'repeat');
  assert.equal(at(), 'Apple TV');
  assert.equal(s.view().title, 'Chủ đề');
  s.press('left');
  assert.equal(s.view().title, 'Giao diện');
  assert.equal(s.view().focus, 0);
  assert.equal(s.$('settingsList').classList.contains('grid'), false);
  s.press('ok');
  s.press('back');
  assert.equal(s.view().title, 'Giao diện');
  assert.deepEqual(s.calls.events, []);                // only looked at
});

test('settings: opened on the themes, Back closes the sheet; after Left it is the sheet as ever', (t) => {
  const s = boot(t, { stored: { theme: 'tvosCrystal' } });
  s.Settings.open('theme');
  const at = () => THEMES[s.view().focus];
  assert.equal(s.view().title, 'Chủ đề');
  assert.equal(at(), 'Crystal Glass');
  s.press('left');
  s.press('ok');
  assert.equal(s.saved().theme, 'aero');
  assert.equal(s.Settings.isOpen(), true);             // stays, to try another
  s.press('back');
  assert.equal(s.Settings.isOpen(), false);
  assert.equal(s.calls.close, 1);

  s.Settings.open('theme');
  s.press('left', 2);                                  // off the first of the line
  assert.equal(s.view().title, 'Giao diện');
  s.press('back');
  assert.equal(s.view().title, 'Cài đặt');
  assert.equal(s.Settings.isOpen(), true);
  s.press('back');
  assert.equal(s.calls.close, 2);

  s.Settings.open();                                   // and the next time from Trang chủ: the groups
  assert.equal(s.view().title, 'Cài đặt');
});

test('settings: a stored theme that is no longer there reads as the default', (t) => {
  const s = boot(t, { stored: { theme: 'rainbowSoft' } });
  s.Settings.open();
  assert.equal(s.row('Chủ đề').value, 'Mặc định');
  assert.equal(s.Core.settings.theme, 'classic');      // what the page wears, too: not the half of it that ^="rainbow" matches
});

test('settings: a stored value that is not among the choices reads as the first, and steps from there', (t) => {
  const s = boot(t, { stored: { wallpaperEvery: 7, wallpaper: 'sky', drawerSort: 'size' } });
  s.Settings.open();
  assert.equal(s.row('Kiểu hình nền').value, 'Ảnh đẹp mỗi ngày');
  assert.equal(s.row('Xếp Tất cả ứng dụng').value, 'Theo tên');
  assert.equal(s.row('Đổi hình nền mỗi').value, '5 phút');
  s.goTo('Đổi hình nền mỗi');
  s.press('right');
  assert.equal(s.Core.settings.wallpaperEvery, 15);
});

test('settings: page motion switches body.fadePages at once; the service hears closeAfter and frameGuard', (t) => {
  const s = boot(t);
  s.Settings.open();
  const body = global.document.body;
  s.goTo('Chuyển trang');
  s.press('right');
  assert.equal(body.classList.contains('fadePages'), true);
  s.press('right');
  assert.equal(body.classList.contains('fadePages'), false);
  assert.deepEqual(s.calls.option, []);

  s.goTo('Đóng ứng dụng chạy ẩn sau');
  s.press('right');
  s.press('right');
  s.goTo('The Frame: chờ hết Art Mode');
  s.press('ok');
  s.press('left');
  assert.deepEqual(s.calls.option, [['closeAfter', 15], ['closeAfter', 0], ['frameGuard', false], ['frameGuard', true]]);
  // "Come back here when an app closes" off is for the service too: it must not pick up apps opened by the remote.
  s.goTo('Về màn hình này khi thoát ứng dụng');
  s.press('ok');
  s.press('ok');
  assert.deepEqual(s.calls.option.slice(4), [['returnHome', false], ['returnHome', true]]);
});

test('settings: a held key walks the list but never changes a value, opens a page or closes the sheet', (t) => {
  const s = boot(t);
  s.Settings.open();
  assert.equal(s.Settings.key('down', 'repeat'), true);
  assert.equal(s.view().focus, 1);
  for (const action of ['right', 'left', 'ok', 'back', 'blue']) assert.equal(s.Settings.key(action, 'repeat'), true);
  s.Settings.key('up', 'repeat');
  for (const action of ['right', 'left', 'ok', 'back', 'blue']) assert.equal(s.Settings.key(action, 'repeat'), true);
  assert.deepEqual(s.calls.events, []);
  assert.equal(s.calls.gallery.length, 0);
  assert.equal(s.Settings.isOpen(), true);
  assert.equal(s.view().title, 'Cài đặt');
  // Releases are swallowed too and do nothing.
  for (const action of ['ok', 'back', 'right', 'blue']) assert.equal(s.Settings.key(action, 'up'), true);
  assert.equal(s.Settings.isOpen(), true);
  assert.deepEqual(s.Core.settings, DEFAULTS);
  // The same on the two rows that close the sheet: a held OK must not run through them into a mode.
  for (const label of ['Ứng dụng ở Trang chủ', 'Sắp xếp Trang chủ']) {
    s.goTo(label);
    assert.equal(s.Settings.key('ok', 'repeat'), true);
    assert.equal(s.Settings.key('ok', 'up'), true);
  }
  assert.equal(s.Settings.isOpen(), true);
  assert.equal(s.calls.close, 0);
});

test('settings: every key is used while the sheet is open, none when it is closed', (t) => {
  const s = boot(t);
  const all = ['left', 'right', 'up', 'down', 'ok', 'red', 'green', 'yellow', 'info', '1', '7', 'chup', 'chdown', 'play'];
  for (const a of all.concat('back', 'blue')) for (const phase of ['down', 'repeat', 'up']) assert.equal(s.Settings.key(a, phase), false);
  s.Settings.open();
  s.goTo('Chọn hình nền');   // a row on which Left, Right and the colours have nothing to do
  for (const a of ['left', 'right', 'red', 'green', 'yellow', 'info', '1', '7', 'play']) {
    for (const phase of ['down', 'repeat', 'up']) assert.equal(s.Settings.key(a, phase), true, a + ' ' + phase);
  }
  assert.equal(s.Settings.isOpen(), true);
  assert.deepEqual(s.calls.events, []);
  assert.equal(s.calls.gallery.length, 0);
});

// ---- Back, sub-pages -----------------------------------------------------------------------------------

test('settings: Back goes group → groups (on the one that was open) → closed → onClose, once', (t) => {
  const s = boot(t);
  s.Settings.open();
  s.goTo('Thông tin');
  s.press('ok');
  assert.equal(s.view().title, 'Thông tin');
  assert.equal(s.press('back'), true);
  assert.equal(s.view().title, 'Cài đặt');
  assert.equal(s.view().rows[s.view().focus].label, 'Thông tin');
  assert.equal(s.calls.close, 0);
  assert.equal(s.press('back'), true);
  assert.equal(s.Settings.isOpen(), false);
  assert.equal(s.shown('settings'), false);
  assert.equal(s.calls.close, 1);
  assert.equal(s.press('back'), false);   // closed: the key is somebody else's
  assert.equal(s.calls.close, 1);
});

test('settings: Right opens a page as OK does, Left leaves it; Left on the groups stays', (t) => {
  const s = boot(t);
  s.Settings.open();
  const at = () => [s.view().title, s.view().rows[s.view().focus].label];
  s.goTo('Thời tiết');
  s.press('left');
  assert.equal(s.Settings.isOpen(), true);
  assert.deepEqual(at(), ['Cài đặt', 'Thời tiết']);
  s.press('right');
  assert.deepEqual(at(), ['Thời tiết', 'Vị trí']);
  s.press('right');
  assert.deepEqual(at(), ['Thời tiết: vị trí', PLACES[0].name]);
  s.press('left');
  assert.deepEqual(at(), ['Thời tiết', 'Vị trí']);
  s.press('left');
  assert.deepEqual(at(), ['Cài đặt', 'Thời tiết']);
  // On a row whose value Left changes, Left is the value's: Back is the way out.
  s.goTo('Hiện thời tiết ở Trang chủ');
  s.press('left');
  assert.deepEqual(at(), ['Thời tiết', 'Hiện thời tiết ở Trang chủ']);
  assert.equal(s.Core.settings.showWeather, false);
  s.press('back');
  assert.deepEqual(at(), ['Cài đặt', 'Thời tiết']);
});

test('settings: the colour keys do nothing in the sheet, on any kind of row, on a sub-page or on the setup panel', (t) => {
  const s = boot(t);
  const COLOURS = ['red', 'green', 'yellow', 'blue'];
  const before = () => JSON.stringify([s.view(), s.Core.settings, s.shown('settings'), s.shown('setupPanel')]);
  s.Settings.open();
  // A group, a row that cycles, one that runs, one that leads to a mode, one that opens a page.
  for (const label of ['Thông tin', 'Kiểu hình nền', 'Chọn hình nền', 'Ứng dụng ở Trang chủ', 'Sắp xếp Trang chủ', 'Xếp Tất cả ứng dụng', 'Vị trí']) {
    s.goTo(label);
    const was = before();
    for (const colour of COLOURS) for (const phase of ['down', 'repeat', 'up']) assert.equal(s.Settings.key(colour, phase), true, colour + ' on ' + label);
    assert.equal(before(), was, label);
  }
  s.goTo('Vị trí');
  s.press('ok');
  s.press('down');
  const sub = before();
  for (const colour of COLOURS) assert.equal(s.press(colour), true);
  assert.equal(before(), sub);
  assert.equal(s.view().title, 'Thời tiết: vị trí');
  s.press('back');
  s.goTo(SETUP);
  s.press('ok');
  for (const colour of COLOURS) assert.equal(s.press(colour), true);
  assert.equal(s.view().setup, true);
  assert.equal(s.Settings.isOpen(), true);
  assert.deepEqual([s.calls.close, s.calls.events, s.calls.gallery.length, s.calls.launcher, s.calls.reload], [0, [], 0, [], 0]);
});

test('settings: opening again starts at the first group, wherever it was left', (t) => {
  const s = boot(t);
  s.Settings.open();
  s.goTo('Thông tin');
  s.press('ok');
  s.press('down', 11);
  s.press('back');
  s.press('back');
  assert.equal(s.Settings.isOpen(), false);
  assert.equal(s.calls.close, 1);
  s.Settings.open();
  assert.equal(s.view().title, 'Cài đặt');
  assert.equal(s.view().focus, 0);
  assert.equal(s.view().first, 0);
});

test('settings: reset closes sheet, sub-page and setup panel at once, without onClose', (t) => {
  const s = boot(t);
  s.Settings.open();
  s.goTo('Thông tin');
  s.press('ok');
  s.Settings.reset();
  assert.equal(s.Settings.isOpen(), false);
  assert.equal(s.shown('settings'), false);
  s.Settings.open();
  s.goTo(SETUP);
  s.press('ok');
  assert.equal(s.shown('setupPanel'), true);
  s.Settings.reset();
  assert.equal(s.Settings.isOpen(), false);
  assert.equal(s.shown('setupPanel'), false);
  assert.equal(s.shown('settings'), false);
  assert.equal(s.$('settings').classList.contains('under'), false);
  const polls = s.calls.sync;
  s.tick(60000);
  assert.equal(s.calls.sync, polls);   // the panel's poll stopped with it
  assert.equal(s.calls.close, 0);
  s.Settings.reset();                  // closed already: nothing
  assert.equal(s.calls.close, 0);
});

test('settings: Thời tiết: vị trí lists the places, ticks the current one, OK chooses', (t) => {
  const phone = { name: 'Đà Lạt', latitude: 11.94, longitude: 108.44 };
  const s = boot(t, { config: { location: phone, locations: [phone].concat(PLACES) } });   // as profile.js leaves CONFIG
  s.Settings.open();
  assert.equal(s.row('Vị trí').value, 'Đà Lạt');
  s.goTo('Vị trí');
  s.press('ok');
  assert.deepEqual(s.view().rows.map((r) => [r.label, r.value]), [['Đà Lạt', '✓'], ['Hà Nội (Hoàn Kiếm)', ''],
    ['TP. Hồ Chí Minh', ''], ['Đà Nẵng', '']]);
  s.press('ok');                                   // the one that is chosen already
  assert.deepEqual(s.calls.events, []);
  s.press('down', 2);
  s.press('right');                                // Right is not OK on a row that runs something
  assert.deepEqual(s.calls.events, []);
  s.press('ok');
  assert.equal(s.Core.settings.location, 2);
  assert.equal(s.saved().location, 2);
  assert.deepEqual(s.calls.events, ['location']);
  assert.deepEqual(s.view().rows.map((r) => r.value), ['', '', '✓', '']);
  assert.equal(s.view().title, 'Thời tiết: vị trí');   // stays, the tick is the answer
  s.press('back');
  assert.equal(s.row('Vị trí').value, 'TP. Hồ Chí Minh');
});

test('settings: a stored place that no longer exists reads as the first; without a list there is CONFIG.location', (t) => {
  const s = boot(t, { stored: { location: 9 }, config: { locations: [] } });
  s.Settings.open();
  assert.equal(s.row('Vị trí').value, 'Hà Nội (Hoàn Kiếm)');
  s.goTo('Vị trí');
  s.press('ok');
  assert.deepEqual(s.view().rows.map((r) => [r.label, r.value]), [['Hà Nội (Hoàn Kiếm)', '✓']]);
});

test('settings: Ngôn ngữ saves the choice, announces it and reloads; the current one does nothing', (t) => {
  const s = boot(t);
  s.Settings.open();
  s.goTo('Ngôn ngữ / Language');
  s.press('ok');
  assert.deepEqual(s.view().rows.map((r) => [r.label, r.value]), [['Theo ngôn ngữ của TV', '✓'], ['Tiếng Việt', ''], ['English', '']]);
  s.press('ok');
  assert.equal(s.calls.reload, 0);
  s.press('down', 2);
  s.press('ok');
  assert.equal(s.saved().language, 'en');
  assert.deepEqual(s.calls.events, ['language']);
  assert.equal(s.calls.reload, 1);
});

test('settings: Cài đặt của TV asks the TV, and says which button to press when it cannot', (t) => {
  const s = boot(t);
  s.Settings.open();
  s.goTo('Cài đặt của TV');
  s.press('right');
  assert.equal(s.calls.tvSettings, 0);
  s.press('ok');
  assert.equal(s.calls.tvSettings, 1);
  assert.equal(s.calls.toast.length, 1);
  assert.match(s.calls.toast[0], /remote/);
  assert.equal(s.Settings.isOpen(), true);
});

test('settings: Chọn hình nền opens the gallery on top; the sheet stays open and redraws when the gallery closes', (t) => {
  const s = boot(t);
  s.Settings.open();
  s.goTo('Chọn hình nền');
  assert.equal(s.row('Chọn hình nền').value, '');
  s.press('ok');
  assert.equal(s.calls.gallery.length, 1);
  assert.equal(s.Settings.isOpen(), true);
  assert.equal(s.shown('settings'), true);
  s.Core.settings.wallpaperPin = 'https://example.test/kept.jpg';   // what Wall does when a photo is kept
  s.calls.gallery[0]();
  assert.equal(s.row('Chọn hình nền').value, 'Đang giữ cố định');
  assert.equal(s.view().rows[s.view().focus].label, 'Chọn hình nền');
  // After a resume the gallery's callback finds the sheet closed and leaves it so.
  s.Settings.reset();
  s.calls.gallery[0]();
  assert.equal(s.Settings.isOpen(), false);
});

test('settings: a value with neither arrows nor a chevron is marked, so it lines up with the values around it', (t) => {
  // "Đang giữ cố định" stood 28px right of every other value: sheets.css gives .val.plain the room of the arrow.
  // "5/7" of Ứng dụng ở Trang chủ is such a value too.
  const s = boot(t, { stored: { wallpaperPin: 'idb:p-1' } });
  s.Settings.open();
  const classes = () => s.$('settingsList').children[0].children.map((el) => el.children[1].className);
  const PLAIN = ['Chọn hình nền', 'Ứng dụng ở Trang chủ'];
  const plain = [];
  for (const group of ['Hình nền', 'Thời tiết', 'Giao diện', 'Ứng dụng', 'TV và Art Mode']) {
    s.goTo(group);
    s.press('ok');
    const rows = s.view().rows;
    assert.deepEqual(classes(), rows.map((r) => (r.kind === 'cycle' ? 'val cycle' : PLAIN.indexOf(r.label) !== -1 ? 'val plain' : 'val')), group);
    rows.forEach((r, i) => { if (classes()[i] === 'val plain') plain.push(r.label); });
    s.press('back');
  }
  assert.deepEqual(plain, PLAIN);
  // Not where every row is alike: ticks and the rows of Thông tin end at the edge.
  for (const [row, page] of [['Vị trí', 'Thời tiết: vị trí'], ['Ngôn ngữ / Language', 'Ngôn ngữ / Language'], ['Thông tin', 'Thông tin']]) {
    while (s.view().title !== 'Cài đặt') s.press('back');
    s.goTo(row);
    s.press('ok');
    assert.equal(s.view().title, page);
    assert.deepEqual(classes().filter((c) => c !== 'val'), [], page);
  }
});

// ---- Trang chủ: which apps, in which order ------------------------------------------------

test('settings: Ứng dụng ở Trang chủ shows how many are there; OK closes the sheet and hands "pick" to home.js', (t) => {
  let count = 5;
  const s = boot(t, { launcher: { homeCount: () => count } });
  s.Settings.open();
  assert.deepEqual([s.row('Ứng dụng ở Trang chủ').value, s.row('Ứng dụng ở Trang chủ').kind], ['5/7', 'run']);
  assert.match(s.row('Ứng dụng ở Trang chủ').hint, /Nhiều nhất 7 ứng dụng/);
  s.goTo('Ứng dụng ở Trang chủ');
  s.press('right');                                       // not a page to enter
  assert.equal(s.view().title, 'Ứng dụng');
  s.press('left');                                        // not a value to step through: out of the group
  assert.equal(s.view().title, 'Cài đặt');
  s.goTo('Ứng dụng ở Trang chủ');
  assert.equal(s.calls.close, 0);
  assert.equal(s.press('ok'), true);
  assert.equal(s.Settings.isOpen(), false);
  assert.equal(s.shown('settings'), false);
  assert.deepEqual(s.calls.next, ['pick']);               // once, and with what comes next
  assert.deepEqual(s.calls.launcher, []);                 // home.js starts the mode, not the sheet: never twice
  assert.deepEqual(s.calls.events, []);                   // nothing was set
  assert.equal(s.press('ok'), false);                     // closed: the keys are the drawer's now
  // Back from the mode does not bring the sheet back; opened again it starts at the top with the new count.
  count = 6;
  s.Settings.open();
  assert.deepEqual([s.view().title, s.view().focus], ['Cài đặt', 0]);
  assert.equal(s.row('Ứng dụng ở Trang chủ').value, '6/7');
});

test('settings: Sắp xếp Trang chủ closes the sheet and hands "arrange" to home.js; Back hands over nothing', (t) => {
  const s = boot(t);
  s.Settings.open();
  assert.deepEqual([s.row('Sắp xếp Trang chủ').value, s.row('Sắp xếp Trang chủ').kind], ['', 'run']);
  s.goTo('Sắp xếp Trang chủ');
  s.press('right');
  assert.equal(s.Settings.isOpen(), true);
  s.press('ok');
  assert.equal(s.Settings.isOpen(), false);
  assert.equal(s.shown('settings'), false);
  assert.deepEqual(s.calls.next, ['arrange']);
  assert.deepEqual(s.calls.launcher, []);
  assert.deepEqual(s.calls.events, []);
  s.Settings.open();
  s.press('back');
  assert.deepEqual(s.calls.next, ['arrange', undefined]);   // onClose(undefined): only the focus goes back
});

test('settings: the count follows the launcher: a new app list repaints it, a launcher that cannot say leaves it empty', (t) => {
  let count = 3;
  const s = boot(t, { launcher: { homeCount: () => count } });
  s.Settings.open();
  s.goTo('Ứng dụng ở Trang chủ');
  const shown = () => s.$('settingsList').children[0].children[0].children[1].textContent;   // the first row of its group
  assert.equal(shown(), '3/7');
  count = 7;
  s.Core.emit('apps', APPS);
  assert.equal(shown(), '7/7');
  count = 0;
  s.Core.emit('apps', []);
  assert.equal(shown(), '0/7');
  // In another group, on the setup panel or closed, an app list changes nothing that is on screen.
  s.press('back');                                         // the group is still the one that shows
  count = 4;
  s.Core.emit('apps', APPS);
  assert.equal(s.view().title, 'Cài đặt');
  assert.equal(shown(), '4/7');
  s.goTo('Thông tin');
  s.press('ok');
  s.Core.emit('apps', APPS);
  assert.equal(s.view().title, 'Thông tin');
  s.Settings.reset();
  s.Core.emit('apps', APPS);
  assert.equal(s.Settings.isOpen(), false);

  for (const launcher of [null, { homeCount: undefined }, { homeCount: () => { throw new Error('not ready'); } }, { homeCount: () => 'many' },
    { homeCount: () => -1 }, { homeCount: () => NaN }]) {
    const none = boot(t, { launcher });
    none.Settings.open();
    assert.equal(none.row('Ứng dụng ở Trang chủ').value, '');
    none.goTo('Ứng dụng ở Trang chủ');
    none.press('ok');                                      // the row still leads to the mode
    assert.deepEqual(none.calls.next, ['pick']);
  }
});

test('settings: Xếp Tất cả ứng dụng switches drawerSort between name and recent, saved and announced', (t) => {
  const s = boot(t);
  s.Settings.open();
  assert.deepEqual([s.row('Xếp Tất cả ứng dụng').value, s.row('Xếp Tất cả ứng dụng').kind], ['Theo tên', 'cycle']);
  s.goTo('Xếp Tất cả ứng dụng');
  s.press('ok');
  assert.equal(s.row('Xếp Tất cả ứng dụng').value, 'Mới cài trước');
  assert.equal(s.saved().drawerSort, 'recent');
  s.press('left');
  assert.equal(s.saved().drawerSort, 'name');
  s.press('right');
  assert.equal(s.Core.settings.drawerSort, 'recent');
  assert.deepEqual(s.calls.events, ['drawerSort', 'drawerSort', 'drawerSort']);
  assert.equal(s.Settings.isOpen(), true);                 // a value like the others: the sheet stays
  assert.match(s.row('Xếp Tất cả ứng dụng').hint, /vừa cài hoặc vừa cập nhật/);
});

test('settings: the sheet has no list of apps of its own any more: the count is the launcher\'s', (t) => {
  const s = boot(t, { launcher: { homeCount: () => 4 } });
  s.Settings.open();
  assert.equal(s.row('Ứng dụng ở Trang chủ').value, '4/7');
  const source = require('node:fs').readFileSync(require.resolve('../app/js/settings.js'), 'utf8');
  for (const gone of ['hideable', 'listable']) assert.equal(source.includes(gone), false, gone);
  assert.equal('listable' in s.Settings, false);
});

// ---- CPU và RAM ------------------------------------------------------------------------------------

const LOAD = { cpu: 23, ram: { percent: 59, usedMb: 1147, totalMb: 1944 }, cpuPeak: { percent: 87, agoMin: 12, app: 'YouTube' },
  ramPeak: { percent: 91, agoMin: 34, app: null } };

test('settings: CPU và RAM shows the TV now and its heaviest minutes, and follows while it is open', (t) => {
  const s = boot(t, { load: LOAD });
  s.Settings.open();
  s.goTo('Thông tin');
  s.press('ok');
  assert.equal(s.row('CPU và RAM').value, '23% · 59%');
  s.goTo('CPU và RAM');
  s.press('ok');
  assert.equal(s.view().title, 'CPU và RAM');
  const values = () => s.view().rows.map((r) => [r.label, r.value, r.kind]);
  assert.deepEqual(values(), [['CPU', '23%', 'info'], ['RAM', '1.1 / 1.9 GB · 59%', 'info'],
    ['CPU bận nhất', '87% · 12 phút trước · YouTube', 'info'], ['RAM đầy nhất', '91% · 34 phút trước', 'info']]);
  s.view().rows.forEach((r) => assert.ok(r.hint, r.label));

  // Just started: nothing measured yet, no minute to speak of. An idle processor is a number like any other.
  s.state.load = { cpu: 0, ram: null, cpuPeak: null, ramPeak: null };
  s.tick(5000);
  assert.deepEqual(values().map((r) => r[1]), ['0%', '–', '–', '–']);
  assert.equal(s.$('settingsList').children[0].children[0].children[1].textContent, '0%', 'on the screen, not only in the model');
  s.press('back');
  assert.equal(s.view().rows[s.view().focus].label, 'CPU và RAM');
  assert.equal(s.view().rows[s.view().focus].value, '');
});

test('settings: the service is asked about CPU and RAM only while a page that shows them is up', (t) => {
  const s = boot(t, { load: LOAD });
  s.Settings.open();
  s.tick(20000);
  assert.equal(s.calls.load, 0);
  s.goTo('Thông tin');                         // beside the groups already
  assert.equal(s.calls.load, 1);
  s.press('ok');
  s.goTo('CPU và RAM');
  s.press('ok');
  assert.equal(s.calls.load, 1, 'one clock for the group and the page in it');
  s.tick(10000);
  assert.equal(s.calls.load, 3);
  s.press('back', 2);
  s.press('down');                             // the next group
  s.tick(20000);
  assert.equal(s.calls.load, 3);
  s.press('up');
  assert.equal(s.calls.load, 4);
  s.Settings.reset();                          // the sheet goes away while the page is up
  s.tick(20000);
  assert.equal(s.calls.load, 4);
});

test('settings: a silent service is said on the page, and woken', (t) => {
  const s = boot(t, { load: null });
  s.Settings.open();
  s.goTo('Thông tin');
  s.press('ok');
  assert.equal(s.row('CPU và RAM').value, '');
  s.goTo('CPU và RAM');
  s.press('ok');
  assert.deepEqual(s.view().rows.map((r) => r.value), ['–', '–', '–', '–']);
  assert.match(s.$('settingsPane').children[1].textContent, /Dịch vụ nền của TV chưa trả lời/);
  assert.ok(s.calls.hello > 0);
  s.state.load = LOAD;
  s.tick(5000);
  assert.equal(s.view().rows[0].value, '23%');
  assert.match(s.$('settingsPane').children[1].textContent, /quá tải/);
});

// ---- Thông tin, update check -----------------------------------------------------------------------

test('settings: Thông tin shows version, TV, network, address and storage; no update row without a repo', (t) => {
  const s = boot(t, { update: { at: Date.UTC(2026, 0, 10), latest: '9.9.9' } });   // left over from another build
  s.Settings.open();
  s.goTo('Thông tin');
  s.press('ok');
  assert.deepEqual(s.view().rows.map((r) => [r.label, r.value, r.kind]), [
    ['Phiên bản', '0.1.0', 'info'], ['TV', 'QA55LS03B', 'info'], ['Phần mềm TV', 'T-1700', 'info'], ['Mạng', 'Wi-Fi · Nha', 'info'],
    ['Địa chỉ IP', '192.168.1.7', 'info'], ['Bộ nhớ trống', '2.1 GB', 'info'], ['CPU và RAM', '', 'open'],
    ['Ở Trang chủ', 'Xuống: mọi ứng dụng · Giữ OK: sắp xếp', 'info'], ['Tải lại màn hình chính', '', 'run'],
    ['Dữ liệu thời tiết', 'Open-Meteo.com (CC BY 4.0)', 'info'], ['Ngày này năm xưa', 'Wikipedia (CC BY-SA 4.0)', 'info'],
    ['Ảnh đẹp mỗi ngày', 'Bing · © tác giả từng ảnh', 'info'], ['Giấy phép phần mềm', 'MIT', 'info']]);
  s.press('ok');                    // a row that only informs
  s.press('right');
  assert.equal(s.view().title, 'Thông tin');
  s.goTo('Tải lại màn hình chính');
  s.press('ok');
  assert.equal(s.calls.reload, 1);
  s.hold('down');                   // the credits are rows that only inform, too
  s.press('ok');
  assert.equal(s.calls.reload, 1);
  assert.deepEqual(s.calls.events, []);
});

test('settings: Thông tin names where weather, history and photos come from, and the licence', (t) => {
  // Open-Meteo (CC BY 4.0) and Wikipedia (CC BY-SA 4.0) ask for credit where the data is shown; NOTICE is not on the TV.
  const s = boot(t);
  s.Settings.open();
  s.goTo('Thông tin');
  s.press('ok');
  const credit = (label) => { const r = s.row(label); return r.value + ' | ' + r.hint; };
  assert.match(credit('Dữ liệu thời tiết'), /Open-Meteo\.com \(CC BY 4\.0\) \| .*chất lượng không khí/);
  assert.match(credit('Ngày này năm xưa'), /Wikipedia \(CC BY-SA 4\.0\) \| .*Google Dịch/);
  assert.match(credit('Ảnh đẹp mỗi ngày'), /Bing/);
  assert.equal(credit('Giấy phép phần mềm'), 'MIT | ');
  // They are the end of a list that scrolls: the last one comes into view, and its hint with it.
  s.hold('down');
  assert.equal(s.view().rows[s.view().focus].label, 'Giấy phép phần mềm');
  assert.equal(s.view().first, s.view().rows.length - s.Settings.VISIBLE);
  const withRepo = boot(t, { config: { repo: 'someone/elegantframe' } });
  withRepo.Settings.open();
  withRepo.goTo('Thông tin');
  withRepo.press('ok');
  assert.match(withRepo.row('Giấy phép phần mềm').hint, /Mã nguồn: github\.com\/someone\/elegantframe$/);
});

test('settings: Thông tin tells of a newer release only when one is known and CONFIG.repo is set', (t) => {
  const s = boot(t, { config: { repo: 'someone/elegantframe' }, update: { at: Date.UTC(2026, 0, 10), latest: '0.2.0' } });
  s.Settings.open();
  s.goTo('Thông tin');
  s.press('ok');
  assert.deepEqual([s.view().rows[1].label, s.view().rows[1].value], ['Có bản mới', '0.2.0']);
  const same = boot(t, { config: { repo: 'someone/elegantframe' }, update: { at: Date.UTC(2026, 0, 10), latest: '0.1.0' } });
  same.Settings.open();
  same.goTo('Thông tin');
  same.press('ok');
  assert.equal(same.view().rows.some((r) => r.label === 'Có bản mới'), false);
});

test('settings: a newer release is announced at the start and when GitHub answers, and no longer once it is installed', (t) => {
  const config = { repo: 'someone/elegantframe' }, day = 86400000;
  const start = (o) => { const s = boot(t, Object.assign({ config }, o)), told = []; s.Core.on('update', (v) => told.push(v)); return [s, told]; };
  const hint = (s) => { s.Settings.open(); return s.view().rows.find((r) => r.label === 'Thông tin').hint; };
  const shown = (s) => s.$('settingsGroups').children[MAIN.indexOf('Thông tin')].children[1].children[1].textContent;
  const at = Date.UTC(2026, 0, 10);
  const [s, told] = start({ update: { at, latest: '0.2.0' } });
  s.Settings.boot();
  assert.deepEqual(told, ['0.2.0']);
  assert.equal(hint(s), 'Có bản mới: 0.2.0');
  assert.equal(shown(s), 'Có bản mới: 0.2.0');

  const [done, after] = start({ update: { at, latest: '0.2.0' }, version: '0.2.0' });
  done.Settings.boot();
  assert.deepEqual(after, ['']);
  assert.equal(hint(done), 'Phiên bản, mạng, nguồn');
  assert.equal(shown(done), 'Phiên bản, mạng, nguồn');

  const [fresh, heard] = start({});
  fresh.Settings.checkUpdate();
  fresh.state.jsonCb(null, { tag_name: 'v0.3.0' });
  fresh.tick(2 * day);
  fresh.Settings.checkUpdate();
  fresh.state.jsonCb(new Error('timeout'));              // not known to be gone: the mark stays
  assert.deepEqual(heard, ['0.3.0']);
  fresh.tick(day);
  fresh.Settings.checkUpdate();
  fresh.state.jsonCb(new Error('HTTP 404'));             // the release was taken back
  fresh.tick(day);
  fresh.Settings.checkUpdate();
  fresh.state.jsonCb(null, { tag_name: 'v0.1.0' });      // the one that is installed
  assert.deepEqual(heard, ['0.3.0', '', '']);
  // While the sheet is open: at once, beside the groups and in Thông tin.
  const answer = (tag) => { fresh.tick(day); fresh.Settings.checkUpdate(); fresh.state.jsonCb(null, { tag_name: tag }); };
  fresh.Settings.open();
  answer('v0.4.0');
  assert.equal(shown(fresh), 'Có bản mới: 0.4.0');
  fresh.goTo('Thông tin');
  fresh.press('ok');
  answer('v0.5.0');
  assert.equal(fresh.view().rows[1].value, '0.5.0');
});

test('settings: newer() compares version numbers, not text', (t) => {
  const { Settings } = boot(t);
  assert.equal(Settings.newer('1.10.0', '1.9.2'), true);
  assert.equal(Settings.newer('v0.2.0', '0.1.9'), true);
  assert.equal(Settings.newer('0.1.0', '0.1.0'), false);
  assert.equal(Settings.newer('0.1.0', '0.2.0'), false);
  assert.equal(Settings.newer('1.0', '0.9.9'), true);
  assert.equal(Settings.newer('nightly', '0.1.0'), false);
  assert.equal(Settings.newer('', '0.1.0'), false);
  assert.equal(Settings.newer('1.3.0', 'preview'), false);
});

test('settings: the update check does nothing with an empty repo', (t) => {
  const s = boot(t);
  assert.equal(s.Settings.checkUpdate(), false);
  s.Settings.boot();
  s.tick(10000);
  s.tick(10);
  assert.equal(s.calls.publish, 1);                   // the boot work did run
  assert.deepEqual(s.calls.json, []);
  assert.equal('update' in s.data, false);
});

test('settings: with a repo the check asks GitHub, ten minutes apart at the least, and keeps the answer', (t) => {
  const s = boot(t, { config: { repo: 'someone/elegantframe' } });
  assert.equal(s.Settings.checkUpdate(), true);
  assert.deepEqual(s.calls.json, ['https://api.github.com/repos/someone/elegantframe/releases/latest']);
  assert.equal(s.Settings.checkUpdate(), false);      // one question at a time
  s.state.jsonCb(new Error('HTTP 403'));
  assert.equal('update' in s.data, false);            // a failure keeps nothing: asked again a minute later
  s.tick(59000);
  assert.equal(s.Settings.checkUpdate(), false);
  s.tick(1000);
  assert.equal(s.Settings.checkUpdate(), true);
  s.state.jsonCb(new Error('network'));
  assert.equal('update' in s.data, false);
  s.tick(60000);
  assert.equal(s.Settings.checkUpdate(), true);
  s.state.jsonCb(null, { name: 'no tag' });
  assert.equal('update' in s.data, false);
  assert.equal(s.Settings.checkUpdate(), false);
  s.tick(60000);
  assert.equal(s.Settings.checkUpdate(), true);
  s.state.jsonCb(null, { tag_name: 'v0.3.0' });
  assert.deepEqual(JSON.parse(s.data.update), { at: Date.now(), latest: '0.3.0' });
  assert.equal(s.Settings.checkUpdate(), false);      // the answer has just come
  s.tick(9 * 60000);
  assert.equal(s.Settings.checkUpdate(), false);
  s.tick(2 * 60000);
  s.Core.emit('resume');                              // back on Home
  assert.equal(s.calls.json.length, 5);
  const ahead = boot(t, { config: { repo: 'someone/elegantframe' }, update: { at: Date.now() + 86400000, latest: '' } });
  assert.equal(ahead.Settings.checkUpdate(), true, 'kept while the clock of the TV was wrong');
});

test('settings: a repository without a release, or one that cannot be reached, says nothing and shows no row', (t) => {
  const s = boot(t, { config: { repo: 'alfrededison/ElegantFrame' } });
  const rows = () => { s.Settings.open(); s.goTo('Thông tin'); s.press('ok'); const l = s.view().rows.map((r) => r.label); s.press('back'); s.press('back'); return l; };
  // GitHub answers 404 for "no release yet" and for a repository that is not public: an answer, kept as one.
  assert.equal(s.Settings.checkUpdate(), true);
  s.state.jsonCb(new Error('HTTP 404'));
  assert.deepEqual(JSON.parse(s.data.update), { at: Date.now(), latest: '' });
  assert.equal(rows().indexOf('Có bản mới'), -1);
  assert.deepEqual(s.calls.toast, []);
  assert.equal(s.Settings.checkUpdate(), false);      // not asked again at every start
  s.tick(25 * 3600000);
  // Not reachable at all: nothing kept, nothing said, asked again the next time the app comes back.
  s.Core.emit('resume');
  assert.equal(s.calls.json.length, 2);
  s.state.jsonCb(new Error('timeout'));
  assert.deepEqual(JSON.parse(s.data.update).latest, '');
  assert.equal(rows().indexOf('Có bản mới'), -1);
  assert.deepEqual(s.calls.toast, []);
  s.tick(60000);
  s.Core.emit('resume');
  assert.equal(s.calls.json.length, 3);
  s.state.jsonCb(null, { tag_name: 'v0.2.0' });       // the first release is out
  assert.notEqual(rows().indexOf('Có bản mới'), -1);
  s.Core.emit('resume');
  assert.equal(s.calls.json.length, 3);               // and that answer stands
});

test('settings: "Hình nền" says so while a family mode has no photo of the family to show', (t) => {
  const s = boot(t, { stored: { wallpaper: 'family' }, config: { familyPhotos: ['img/sample/1.jpg', 'img/sample/2.jpg'] } });
  s.Settings.open();
  assert.match(s.row('Kiểu hình nền').hint, /Chưa có ảnh gia đình/);
  s.press('right');                                    // Đen
  assert.equal(s.row('Kiểu hình nền').hint, '');
  s.press('right');                                    // Ảnh đẹp mỗi ngày
  assert.equal(s.row('Kiểu hình nền').hint, '');
  s.press('right');                                    // Ảnh đẹp + ảnh gia đình
  assert.match(s.row('Kiểu hình nền').hint, /Chưa có ảnh gia đình/);
  global.CONFIG.familyPhotos = ['img/sample/1.jpg', 'idb:p-1'];   // the phone sent one
  assert.equal(s.row('Kiểu hình nền').hint, '');
});

// ---- boot, the phone -----------------------------------------------------------------------------------

test('settings: boot publishes the setup page and takes the phone\'s profile about 4 s later, not before', (t) => {
  const s = boot(t, { config: { repo: 'someone/elegantframe' } });
  s.Settings.boot();
  s.tick(3900);
  assert.deepEqual([s.calls.publish, s.calls.sync, s.calls.json.length], [0, 0, 0]);
  s.tick(200);
  s.tick(10);                                                  // Core.idle
  assert.deepEqual([s.calls.publish, s.calls.sync, s.calls.json.length], [1, 1, 1]);
  s.tick(60000);
  assert.deepEqual([s.calls.publish, s.calls.sync], [1, 1]);   // the 20 s poll outside the panel is home.js's
});

test('settings: birthdays() is always the list CONFIG holds now', (t) => {
  const s = boot(t, { config: { birthdays: [{ name: 'Bà', day: 10, month: 11, lunar: false }] } });
  assert.deepEqual(s.Settings.birthdays(), [{ name: 'Bà', day: 10, month: 11, lunar: false }]);
  global.CONFIG.birthdays = [{ name: 'Mẹ', day: 4, month: 1, lunar: true }];   // profile.js replaces the array
  assert.deepEqual(s.Settings.birthdays(), [{ name: 'Mẹ', day: 4, month: 1, lunar: true }]);
  global.CONFIG.birthdays = null;
  assert.deepEqual(s.Settings.birthdays(), []);
});

test('settings: a restored backup is said so, with the reload that follows', (t) => {
  const s = boot(t);
  s.state.inbox = (cb) => cb(['cấu hình'], { city: false, birthdays: false, photos: 0, cleared: false, restored: true });
  s.Settings.syncProfile();
  assert.deepEqual(s.calls.toast, ['Đã khôi phục cấu hình. Đang tải lại…']);
});

/** What profile.js does when the phone sent something: CONFIG first, then the callback. */
function arrives(s, what, change) {
  s.state.inbox = (cb) => {
    if (change) change();
    cb(['thành phố', 'sinh nhật'], Object.assign({ city: false, birthdays: false, photos: 0, cleared: false }, what));
  };
}

test('settings: syncProfile with nothing waiting changes nothing', (t) => {
  const s = boot(t);
  s.Settings.syncProfile();
  assert.equal(s.calls.sync, 1);
  assert.deepEqual(s.calls.events, []);
  assert.deepEqual(s.calls.toast, []);
});

test('settings: photos the TV could not store are named on the screen, also when nothing else came', (t) => {
  const s = boot(t);
  s.state.inbox = (cb) => cb([], { city: false, birthdays: false, photos: 0, cleared: false, lost: 2 });
  s.Settings.syncProfile();
  assert.deepEqual(s.calls.toast, ['TV không lưu được 2 ảnh']);
});

test('settings: a profile from the phone is announced as "profile", with a toast that names what came', (t) => {
  const s = boot(t, { stored: { location: 2 } });
  const phone = { name: 'Đà Lạt', latitude: 11.94, longitude: 108.44 };
  arrives(s, { city: true, birthdays: true, photos: 2 }, () => {
    global.CONFIG.location = phone;
    global.CONFIG.locations = [phone].concat(PLACES);
    global.CONFIG.birthdays = [{ name: 'Bà', day: 10, month: 11, lunar: false }];
  });
  let seen = null;
  s.Core.on('settings', (key) => { if (key === 'profile') seen = { location: s.Core.settings.location, birthdays: s.Settings.birthdays().length }; });
  s.Settings.syncProfile();
  assert.deepEqual(s.calls.events, ['profile']);
  assert.deepEqual(seen, { location: 0, birthdays: 1 });   // the listeners find the new city and birthdays in place
  assert.equal(s.saved().location, 0);
  assert.deepEqual(s.calls.toast, ['Đã nhận: thành phố, sinh nhật, ảnh gia đình']);
});

test('settings: without a new city the chosen place stays', (t) => {
  const s = boot(t, { stored: { location: 2 } });
  arrives(s, { birthdays: true, cleared: true });
  s.Settings.syncProfile();
  assert.equal(s.Core.settings.location, 2);
  assert.deepEqual(s.calls.toast, ['Đã nhận: sinh nhật, xóa ảnh gia đình']);
});

test('settings: a profile that arrives while the sheet is open redraws it', (t) => {
  const s = boot(t);
  s.Settings.open();
  const phone = { name: 'Huế', latitude: 16.46, longitude: 107.59 };
  arrives(s, { city: true }, () => { global.CONFIG.locations = [phone].concat(PLACES); });
  s.Settings.syncProfile();
  assert.equal(s.row('Vị trí').value, 'Huế');
});

// ---- something is on its way from the phone --------------------------------------------------------------

const ARRIVING = 'Đang nhận và xử lý dữ liệu…';
/** What the ring says where the toasts are, or '' when it is not there. */
const ring = (s) => (s.$('toast').classList.contains('shown') && s.$('toast').classList.contains('busy') ? s.$('toast').textContent : '');

/** Booted, and listening: news(receiving, waiting, last) is what profile.js hears from the service. */
function listening(t) {
  const s = boot(t);
  s.Settings.boot();
  s.tick(4000);
  s.tick(1);                                           // Core.idle
  assert.equal(s.calls.listen, 1);
  s.news = (receiving, waiting, last) => s.state.news({ n: 1, receiving, waiting, last });
  return s;
}

test('settings: a phone that sends is on the screen at once, until all of it is stored', (t) => {
  const s = listening(t);
  const synced = s.calls.sync;
  s.news(0, 0, 0);
  assert.equal(ring(s), '');
  s.news(1, 0, 0);
  assert.equal(ring(s), ARRIVING);
  // Photos come one by one: nothing is taken in before the phone has paused.
  for (let i = 1; i <= 4; i++) {
    s.news(0, i, i);
    s.tick(1500);
    s.news(1, i, i);
    s.tick(1500);
    assert.equal(ring(s), ARRIVING);
  }
  assert.equal(s.calls.sync, synced);
  s.news(0, 5, 5);
  arrives(s, { photos: 5 });
  s.tick(2000);
  assert.equal(s.calls.sync, synced + 1);
  assert.equal(s.$('toast').textContent, 'Đã nhận: ảnh gia đình');
  assert.equal(ring(s), '');
  s.news(0, 0, 5);                                     // the ack
  assert.equal(s.$('toast').classList.contains('shown'), true, 'the toast has its time');
  s.tick(2400);
  assert.equal(s.$('toast').classList.contains('shown'), false);
  s.tick(10000);
  assert.equal(s.calls.sync, synced + 1);
});

test('settings: what the TV could not store is left to the polls, and the ring stays while it waits', (t) => {
  const s = listening(t);
  const synced = s.calls.sync;
  s.news(0, 1, 1);
  s.tick(2000);
  assert.equal(s.calls.sync, synced + 1);
  s.news(1, 1, 1);                                     // the next photo is refused (503): no new item
  s.news(0, 1, 1);
  s.tick(10000);
  assert.equal(s.calls.sync, synced + 1, 'no further try of its own');
  assert.equal(ring(s), ARRIVING);
  s.news(0, 2, 2);
  s.tick(2000);
  assert.equal(s.calls.sync, synced + 2);
  // The service is gone: nothing is known to be on its way, and its next run counts from 1 again.
  s.state.news(null);
  assert.equal(ring(s), '');
  s.news(0, 1, 2);
  s.tick(2000);
  assert.equal(s.calls.sync, synced + 3);
});

test('settings: an earlier batch is still being stored: the next one is taken in after it', (t) => {
  const s = listening(t);
  const synced = s.calls.sync;
  s.state.syncing = true;
  s.news(0, 1, 1);
  s.tick(2000);
  s.tick(2000);
  assert.equal(s.calls.sync, synced + 2);
  s.state.syncing = false;
  arrives(s, { birthdays: true });
  s.tick(2000);
  assert.deepEqual(s.calls.toast, ['Đã nhận: sinh nhật']);
  s.tick(10000);
  assert.equal(s.calls.sync, synced + 3);
});

test('settings: nothing is taken in while nobody sees the page; coming back listens afresh', (t) => {
  const s = listening(t);
  const synced = s.calls.sync;
  s.news(0, 1, 1);
  global.document.hidden = true;
  s.tick(10000);
  assert.equal(s.calls.sync, synced);
  global.document.hidden = false;
  s.Core.emit('resume');
  assert.equal(s.calls.listen, 2);
});

test('settings: on the setup panel the ring is on its line, not over it; it goes along when the panel closes', (t) => {
  const s = listening(t);
  const line = () => ['busy', 'got', 'bad'].filter((c) => s.$('spGot').classList.contains(c)).concat(s.$('spGot').textContent);
  s.Settings.open();
  s.goTo(SETUP);
  s.press('ok');
  s.news(1, 0, 0);
  assert.deepEqual(line(), ['busy', ARRIVING]);
  assert.equal(ring(s), '');
  s.press('back');
  assert.equal(ring(s), ARRIVING);
  s.press('ok');
  assert.deepEqual([ring(s)].concat(line()), ['', 'busy', ARRIVING]);
  s.news(0, 1, 1);
  arrives(s, { birthdays: true });
  s.tick(2000);
  assert.deepEqual(line(), ['got', 'Đã nhận: sinh nhật']);
  s.news(0, 0, 1);
  assert.deepEqual(line(), ['got', 'Đã nhận: sinh nhật']);
  // The next one begins: what came is read first. Refused, or broken off, nothing came of it: the line is what it was.
  s.news(1, 0, 1);
  assert.deepEqual(line(), ['got', 'Đã nhận: sinh nhật']);
  s.tick(2400);
  assert.deepEqual(line(), ['busy', ARRIVING]);
  s.news(0, 0, 1);
  assert.deepEqual(line(), ['got', 'Đã nhận: sinh nhật']);
  s.press('back');
  s.press('ok');                                       // opened anew: nothing has come yet
  s.news(1, 0, 1);
  assert.deepEqual(line(), ['busy', ARRIVING]);
  s.news(0, 0, 1);
  assert.deepEqual(line(), ['Đặt được thành phố, sinh nhật, trang web và ảnh gia đình.']);
  s.news(1, 0, 1);
  s.Settings.reset();                                  // the app is shown again: the sheet and its panel are gone
  assert.equal(ring(s), ARRIVING);
});

const LOST = (n) => 'TV không lưu được ' + n + ' ảnh';

test('settings: a TV at its limit: said in words once in ten minutes, marked for as long as it lasts', (t) => {
  const s = listening(t);
  const cpu = (n, receiving) => s.state.news({ n: 1, receiving: receiving || 0, waiting: 0, last: 0, cpu: n });
  const mark = () => s.$('toast').classList.contains('strain') && !!ring(s);
  const SAID = (n) => 'TV đang bận (CPU ' + n + '%), có thể hơi chậm';
  cpu(92);
  assert.deepEqual([s.$('toast').textContent, mark()], [SAID(92), false]);
  s.tick(2400);
  assert.equal(mark(), true);
  cpu(0);
  assert.equal(ring(s), '');
  s.tick(60000);
  cpu(85);                                             // again, soon after: the mark alone
  assert.equal(mark(), true);
  s.state.news(null);                                  // the service is silent, or the page out of sight: not known
  assert.equal(ring(s), '');
  s.tick(600000);
  cpu(88);
  assert.deepEqual([s.$('toast').textContent, mark()], [SAID(88), false]);
  s.tick(2400);

  // Data on its way goes first, and what could not be said for it is said the next time.
  cpu(0);
  s.tick(600000);
  cpu(0, 1);
  cpu(90, 1);
  assert.deepEqual([ring(s), mark()], [ARRIVING, false]);
  cpu(90);
  assert.equal(mark(), true);
  cpu(0);
  cpu(91);
  assert.deepEqual([s.$('toast').textContent, mark()], [SAID(91), false]);
  s.tick(2400);

  // On the setup panel there is only the mark.
  cpu(0);
  s.tick(600000);
  s.Settings.open();
  s.goTo(SETUP);
  s.press('ok');
  cpu(95);
  assert.equal(mark(), true);
});

test('settings: a TV that reaches its limit behind an app says so when somebody is back to read it', (t) => {
  const s = listening(t);
  const cpu = (n) => s.state.news({ n: 1, receiving: 0, waiting: 0, last: 0, cpu: n });
  global.document.hidden = true;
  cpu(92);
  assert.equal(s.$('toast').classList.contains('shown'), false);
  global.document.hidden = false;
  s.Core.emit('resume');
  cpu(90);
  assert.deepEqual([s.$('toast').textContent, ring(s)], ['TV đang bận (CPU 90%), có thể hơi chậm', '']);
  assert.equal(s.$('toast').classList.contains('shown'), true);
});

test('settings: photos given up a few at a time: the panel gives time to read it, and counts all of them', (t) => {
  const s = listening(t);
  const line = () => ['busy', 'got', 'bad'].filter((c) => s.$('spGot').classList.contains(c)).concat(s.$('spGot').textContent);
  s.Settings.open();
  s.goTo(SETUP);
  s.press('ok');
  s.news(0, 12, 12);
  const giveUp = (lost, left) => {
    s.state.inbox = (cb) => cb([], { city: false, birthdays: false, photos: 0, cleared: false, lost });
    s.Settings.syncProfile();
    s.news(0, left, 12);                               // the ack: the service tells it a moment later
  };
  giveUp(5, 7);
  assert.deepEqual(line(), ['bad', LOST(5)]);
  s.tick(7900);
  assert.deepEqual(line(), ['bad', LOST(5)]);
  s.tick(100);
  assert.deepEqual(line(), ['busy', ARRIVING], 'the others are still waited for');
  giveUp(5, 2);
  assert.deepEqual(line(), ['bad', LOST(10)]);
  s.tick(8000);
  giveUp(2, 0);
  s.tick(60000);
  assert.deepEqual(line(), ['bad', LOST(12)], 'and it stays, as nothing else comes');
  // Sent again later: a count of its own.
  s.news(0, 1, 13);
  giveUp(1, 0);
  assert.deepEqual(line(), ['bad', LOST(1)]);
});

test('settings: something that did arrive does not hide that photos before it were lost', (t) => {
  const s = listening(t);
  s.news(0, 6, 6);
  arrives(s, { photos: 0, lost: 5 });
  s.Settings.syncProfile();
  s.news(0, 1, 6);
  arrives(s, { birthdays: true });
  s.Settings.syncProfile();
  assert.deepEqual(s.calls.toast, [LOST(5), LOST(5)]);
  s.news(0, 0, 6);
  s.news(0, 1, 7);
  arrives(s, { birthdays: true });
  s.Settings.syncProfile();
  assert.equal(s.calls.toast.pop(), 'Đã nhận: sinh nhật');
});

test('settings: a theme that found no room is said along with the photos lost before it, or at the same time', (t) => {
  const BOTH = 'TV không lưu được 5 ảnh và chủ đề vừa gửi';
  for (const batches of [[{ photos: 0, lost: 5 }, { themeLost: true }], [{ photos: 0, lost: 5, themeLost: true }]]) {
    const s = listening(t);
    s.news(0, 6, 6);
    batches.forEach((what) => { arrives(s, what); s.Settings.syncProfile(); });
    assert.equal(s.calls.toast.pop(), BOTH);
  }
});

test('settings: photos lost earlier do not hide that a backup is in and the page is loaded again', (t) => {
  const s = listening(t);
  const line = () => ['busy', 'got', 'bad'].filter((c) => s.$('spGot').classList.contains(c)).concat(s.$('spGot').textContent);
  s.Settings.open();
  s.goTo(SETUP);
  s.press('ok');
  s.news(0, 6, 6);
  const comes = (what) => { arrives(s, what); s.Settings.syncProfile(); return line(); };
  assert.deepEqual(comes({ photos: 0, lost: 5 }), ['bad', LOST(5)]);
  assert.deepEqual(comes({ restored: true }), ['got', 'Đã khôi phục cấu hình. Đang tải lại…']);
  assert.deepEqual(comes({ restored: true, themesLeftOut: true }),
    ['bad', 'Đã khôi phục cấu hình, trừ chủ đề riêng. Đang tải lại…']);
  assert.deepEqual(comes({ restored: true, lost: 1 }), ['bad', LOST(6)], 'one more is lost: that has not been told');
});

test('settings: a service that falls silent is said on the line once what came has been read', (t) => {
  const s = panel(t, { service: true });
  arrives(s, { birthdays: true });
  s.tick(20000);
  assert.equal(s.$('spGot').textContent, 'Đã nhận: sinh nhật');
  s.state.service = false;
  s.tick(20000);
  s.tick(3000);
  assert.match(s.$('spGot').textContent, SILENT);
  s.state.service = true;
  s.tick(17000);
  assert.equal(s.$('spGot').textContent, 'Đã nhận: sinh nhật');   // it answers again: the line is what it was
  assert.equal(s.$('spGot').classList.contains('got'), true);
});

// ---- the setup panel -----------------------------------------------------------------------------------

test('settings: the setup panel shows link, QR and PIN, and belongs to Settings while it is open', (t) => {
  const s = boot(t);
  s.Settings.open();
  s.goTo(SETUP);
  s.press('ok');
  assert.equal(s.Settings.isOpen(), true);
  assert.equal(s.view().setup, true);
  assert.equal(s.shown('setupPanel'), true);
  assert.equal(s.$('settings').classList.contains('under'), true);
  assert.equal(s.$('spUrl').textContent, 'http://192.168.1.7:8702/');
  assert.equal(s.$('spPin').textContent, '778 543');
  assert.equal(s.$('spGot').textContent, 'Đặt được thành phố, sinh nhật, trang web và ảnh gia đình.');
  assert.equal(s.$('spGot').classList.contains('got'), false);
  assert.equal(s.calls.publish, 1);
  assert.equal(s.calls.sync, 1);
  assert.equal(s.calls.hello, 1);          // the service is woken: it may have stopped since the app started

  // The QR: a white ground, then dark squares inside the canvas, all of one size.
  const qr = s.$('spQr');
  assert.equal(qr.classList.contains('off'), false);
  assert.deepEqual(qr.fills[0], ['#fff', 0, 0, 360, 360]);
  const cells = qr.fills.slice(1);
  assert.ok(cells.length > 150, 'dark modules: ' + cells.length);
  const size = cells[0][3];
  assert.ok(size >= 8);
  for (const c of cells) {
    assert.deepEqual([c[0], c[3], c[4]], ['#000', size, size]);
    assert.ok(c[1] >= 2 * size && c[2] >= 2 * size && c[1] + size <= 360 - 2 * size && c[2] + size <= 360 - 2 * size, 'quiet zone');
  }

  // Every key is the panel's; only Back and OK do something.
  for (const a of ['up', 'down', 'left', 'right', 'blue', 'green', '3']) assert.equal(s.press(a), true);
  assert.equal(s.view().setup, true);
  assert.equal(s.Settings.key('back', 'repeat'), true);
  assert.equal(s.view().setup, true);
  assert.deepEqual(s.calls.events, []);
});

test('settings: Back closes the setup panel back to the sheet, on its row; OK does the same', (t) => {
  const s = boot(t);
  s.Settings.open();
  s.goTo(SETUP);
  for (const action of ['back', 'ok']) {
    s.press('ok');
    assert.equal(s.view().setup, true);
    assert.equal(s.press(action), true);
    assert.equal(s.view().setup, false);
    assert.equal(s.Settings.isOpen(), true);
    assert.equal(s.shown('setupPanel'), false);
    assert.equal(s.shown('settings'), true);
    assert.equal(s.$('settings').classList.contains('under'), false);
    assert.equal(s.view().rows[s.view().focus].label, SETUP);
  }
  assert.equal(s.calls.close, 0);
  s.press('back');
  assert.equal(s.calls.close, 1);
});

test('settings: the open panel asks every 20 s, says what arrived, and stops when closed', (t) => {
  const s = boot(t);
  s.Settings.open();
  s.goTo(SETUP);
  s.press('ok');
  assert.equal(s.calls.sync, 1);
  s.tick(19000);
  assert.equal(s.calls.sync, 1);
  s.tick(1000);
  assert.equal(s.calls.sync, 2);
  const phone = { name: 'Đà Lạt', latitude: 11.94, longitude: 108.44 };
  arrives(s, { city: true, birthdays: true, photos: 1 }, () => { global.CONFIG.locations = [phone].concat(PLACES); });
  s.tick(20000);
  assert.equal(s.calls.sync, 3);
  assert.deepEqual(s.calls.events, ['profile']);
  assert.equal(s.$('spGot').textContent, 'Đã nhận: thành phố, sinh nhật, ảnh gia đình');
  assert.equal(s.$('spGot').classList.contains('got'), true);
  assert.deepEqual(s.calls.toast, []);                 // on the panel itself, not as a toast over it
  s.press('back');
  assert.equal(s.row('Vị trí').value, 'Đà Lạt');   // the sheet shows the new city
  s.tick(60000);
  assert.equal(s.calls.sync, 3);
  // Opened again: the line starts over.
  s.goTo(SETUP);
  s.press('ok');
  assert.equal(s.$('spGot').textContent, 'Đặt được thành phố, sinh nhật, trang web và ảnh gia đình.');
  assert.equal(s.$('spGot').classList.contains('got'), false);
});

test('settings: a TV without an address shows no QR, and gets one when the network is there', (t) => {
  const s = boot(t, { net: { type: 'none' } });
  s.Settings.open();
  s.goTo(SETUP);
  s.press('ok');
  assert.equal(s.$('spUrl').textContent, 'TV chưa nối mạng');
  assert.equal(s.$('spQr').classList.contains('off'), true);
  assert.equal(s.$('spQr').fills.length, 0);
  s.state.net = { type: 'wifi', ssid: 'Nha', ip: '10.0.0.5' };
  s.tick(20000);
  assert.equal(s.$('spUrl').textContent, 'http://10.0.0.5:8702/');
  assert.equal(s.$('spQr').classList.contains('off'), false);
  const drawn = s.$('spQr').fills.length;
  assert.ok(drawn > 150);
  s.tick(20000);
  assert.equal(s.$('spQr').fills.length, drawn);       // same address: not drawn again
});

/** The sheet open, the setup panel on top of it. */
function panel(t, o) {
  const s = boot(t, o);
  s.Settings.open();
  s.goTo(SETUP);
  s.press('ok');
  return s;
}

const IDLE = 'Đặt được thành phố, sinh nhật, trang web và ảnh gia đình.';
const SILENT = /^Dịch vụ nền của TV chưa trả lời/;

test('settings: the panel says when the service does not answer, after one more try, and keeps trying', (t) => {
  const s = panel(t, { service: false });
  // The first miss says nothing: a service that hello has just started may not listen yet.
  assert.deepEqual([s.calls.hello, s.calls.publish], [1, 1]);
  assert.equal(s.$('spGot').textContent, IDLE);
  s.tick(2900);
  assert.equal(s.calls.publish, 1);
  s.tick(100);
  assert.deepEqual([s.calls.hello, s.calls.publish], [2, 2]);   // woken and asked again
  assert.match(s.$('spGot').textContent, SILENT);
  assert.equal(s.$('spGot').classList.contains('bad'), true);
  assert.equal(s.$('spGot').classList.contains('got'), false);
  assert.equal(s.$('spUrl').textContent, 'http://192.168.1.7:8702/');   // link and PIN stay
  // Every poll tries again; one line, not a new one each time.
  s.tick(17000);
  assert.deepEqual([s.calls.hello, s.calls.publish], [3, 3]);
  s.tick(19000);
  assert.equal(s.calls.publish, 3);
  assert.match(s.$('spGot').textContent, SILENT);
  // The service is back: the line is what it was.
  s.state.service = true;
  s.tick(1000);
  assert.deepEqual([s.calls.hello, s.calls.publish], [4, 4]);
  assert.equal(s.$('spGot').textContent, IDLE);
  assert.equal(s.$('spGot').classList.contains('bad'), false);
  assert.deepEqual(s.calls.toast, []);
});

test('settings: a service that answers on the second try is never reported; one that stops later is', (t) => {
  const s = panel(t, { service: false });
  s.state.service = true;
  s.tick(3000);
  assert.equal(s.calls.publish, 2);
  assert.equal(s.$('spGot').textContent, IDLE);
  // With every poll page and PIN go out again: a service that restarted has lost both.
  s.tick(17000);
  assert.equal(s.calls.publish, 3);
  assert.equal(s.$('spGot').textContent, IDLE);
  s.state.service = false;
  s.tick(20000);
  assert.equal(s.calls.publish, 4);
  assert.equal(s.$('spGot').textContent, IDLE);
  s.tick(3000);
  assert.equal(s.calls.publish, 5);
  assert.match(s.$('spGot').textContent, SILENT);
  // Something from the phone means the service answers: that line wins, in its own colour.
  arrives(s, { birthdays: true });
  s.tick(17000);
  assert.equal(s.$('spGot').textContent, 'Đã nhận: sinh nhật');
  assert.deepEqual([s.$('spGot').classList.contains('got'), s.$('spGot').classList.contains('bad')], [true, false]);
});

test('settings: closing the panel stops the retry, and a late answer does not write on a panel opened again', (t) => {
  const s = panel(t, { service: false });
  s.press('back');
  s.tick(60000);
  assert.deepEqual([s.calls.hello, s.calls.publish], [1, 1]);
  // Opened again it starts over: one miss is not yet a silent service.
  s.press('ok');
  assert.equal(s.calls.publish, 2);
  assert.equal(s.$('spGot').textContent, IDLE);
  s.Settings.reset();
  s.tick(60000);
  assert.equal(s.calls.publish, 2);

  // An answer that comes after the panel was closed and opened again belongs to the old panel.
  const late = [];
  const slow = panel(t, { service: (cb) => late.push(cb) });
  slow.press('back');
  slow.press('ok');
  assert.equal(late.length, 2);
  late[0](false);
  late[0](false);
  slow.tick(5000);
  assert.equal(slow.calls.publish, 2);
  assert.equal(slow.$('spGot').textContent, IDLE);
});

test('settings: in the preview, where publish never answers, the panel says nothing about the service', (t) => {
  const s = panel(t);
  s.tick(61000);
  assert.equal(s.$('spGot').textContent, IDLE);
  assert.equal(s.calls.publish, 4);
});

// ---- the phone's page ------------------------------------------------------------------------------------

test('setup.html: no flex row is spaced with gap (a phone before iOS 14.5 / Chrome 84 has none)', () => {
  // Such a phone ignores gap, and the items of a row would touch. tvdev.py check leaves this file alone.
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'app', 'service', 'setup.html'), 'utf8');
  const css = /<style>([\s\S]*?)<\/style>/.exec(html)[1].replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = css.match(/[^{}]+\{[^{}]*\}/g).map((r) => r.trim());
  const flex = rules.filter((r) => /display:\s*(inline-)?flex/.test(r));
  assert.ok(flex.length > 0);
  for (const rule of flex) assert.equal(/(^|[\s;{])((row|column)-)?gap\s*:/.test(rule), false, rule);
  // What the gap did is done by a margin between neighbours, once: 8px, not 8 + 8.
  assert.ok(rules.some((r) => /^\.row\s*>\s*\*\s*\+\s*\*\s*\{\s*margin-left:\s*8px;?\s*\}$/.test(r)), 'the margin rule');
  // A grid keeps its gap, under the older name too.
  assert.match(rules.find((r) => /^\.bday\s*\{/.test(r)), /grid-gap:\s*6px;\s*gap:\s*6px/);
});

// ---- focus and scroll maths ----------------------------------------------------------------------------

test('settings: windowFirst keeps the focused row and its neighbour in view, moving no further than needed', (t) => {
  const { Settings } = boot(t);
  const w = Settings.windowFirst;
  assert.equal(w(0, 0, 16, 10), 0);
  assert.equal(w(0, 8, 16, 10), 0);          // rows 0..9 show: 8 and the one after it are in view
  assert.equal(w(0, 9, 16, 10), 1);          // the last row in view: one more comes up
  assert.equal(w(1, 10, 16, 10), 2);
  assert.equal(w(5, 15, 16, 10), 6);         // the end of the list: no empty space under it
  assert.equal(w(6, 12, 16, 10), 6);         // going back up inside the window: nothing moves
  assert.equal(w(6, 7, 16, 10), 6);
  assert.equal(w(6, 6, 16, 10), 5);
  assert.equal(w(5, 0, 16, 10), 0);
  assert.equal(w(0, 2, 3, 10), 0);           // a list that fits never scrolls
  assert.equal(w(4, 0, 3, 10), 0);
  assert.equal(w(0, 21, 22, 10), 12);        // a jump lands with the row in view
  for (let count = 1; count <= 30; count++) {
    let first = 0;
    for (const at of [...Array(count).keys(), ...Array(count).keys()].map((i, k) => (k < count ? i : count - 1 - i))) {
      first = w(first, at, count, 10);
      assert.ok(first >= 0 && first <= Math.max(0, count - 10), 'range');
      assert.ok(at >= first && at < first + 10, 'focused row in view: ' + at + ' of ' + count);
    }
  }
});

test('settings: thumb is absent for a list that fits, and runs from the top of the track to its bottom', (t) => {
  const { Settings } = boot(t);
  assert.equal(Settings.thumb(0, 10, 10, 756), null);
  assert.equal(Settings.thumb(0, 3, 10, 756), null);
  assert.deepEqual(Settings.thumb(0, 16, 10, 756), { height: 473, top: 0 });
  assert.deepEqual(Settings.thumb(6, 16, 10, 756), { height: 473, top: 283 });   // 473 + 283 = 756
  assert.deepEqual(Settings.thumb(3, 16, 10, 756), { height: 473, top: 142 });
  assert.deepEqual(Settings.thumb(990, 1000, 10, 756), { height: 48, top: 708 });   // never too small to see
});

/** Thông tin, the one list that is longer than the sheet: 13 rows, 8 in view. */
function longList(t) {
  const s = boot(t);
  s.Settings.open();
  s.goTo('Thông tin');
  s.press('ok');
  assert.deepEqual([s.view().rows.length, s.Settings.VISIBLE], [13, 8]);
  return s;
}

test('settings: a held Up or Down stops at the ends; the list scrolls by transform with the focus', (t) => {
  const s = longList(t);
  const strip = () => s.$('settingsList').children[0];
  assert.equal(strip().children.length, 13);
  assert.equal(strip().style.transform, 'translate3d(0, 0px, 0)');
  s.hold('up');
  assert.equal(s.view().focus, 0);
  s.press('down', 6);
  assert.deepEqual([s.view().focus, s.view().first], [6, 0]);
  s.press('down');
  assert.deepEqual([s.view().focus, s.view().first], [7, 1]);
  assert.equal(strip().style.transform, 'translate3d(0, ' + (-s.Settings.ROW_PITCH) + 'px, 0)');
  s.hold('down');
  assert.deepEqual([s.view().focus, s.view().first], [12, 5]);
  assert.equal(strip().style.transform, 'translate3d(0, -380px, 0)');
  // Exactly one row carries the focus, and it is the one the model says.
  const focused = strip().children.map((el, i) => (el.classList.contains('focused') ? i : -1)).filter((i) => i !== -1);
  assert.deepEqual(focused, [12]);
  s.press('up', 7);
  assert.deepEqual([s.view().focus, s.view().first], [5, 4]);
});

test('settings: Up on the first entry goes to the last and Down on the last to the first, in the groups and in a group', (t) => {
  const s = boot(t);
  s.Settings.open();
  const at = () => s.view().rows[s.view().focus].label;
  s.press('up');
  assert.equal(at(), SETUP);
  s.press('down');
  assert.equal(at(), 'Giao diện');
  assert.equal(s.$('settingsTitle').textContent, 'Giao diện', 'the rows beside it follow');

  // A list that scrolls comes along, both ways.
  s.goTo('Thông tin');
  s.press('ok');
  s.press('up');
  assert.deepEqual([at(), s.view().first], ['Giấy phép phần mềm', 5]);
  s.press('down');
  assert.deepEqual([at(), s.view().first], ['Phiên bản', 0]);

  // Held on after the turn: to the other end, and no further. CH+ and CH− do not turn.
  s.press('up');
  s.hold('up');
  assert.equal(at(), 'Phiên bản');
  s.press('chup');
  assert.equal(at(), 'Phiên bản');
  s.hold('down');
  s.press('chdown');
  assert.equal(at(), 'Giấy phép phần mềm');
});

test('settings: CH+ and CH− jump most of a page', (t) => {
  const s = longList(t);
  assert.equal(s.press('chdown'), true);
  assert.deepEqual([s.view().focus, s.view().first], [7, 1]);
  s.press('chdown');
  assert.deepEqual([s.view().focus, s.view().first], [12, 5]);
  s.press('chup');
  assert.deepEqual([s.view().focus, s.view().first], [5, 4]);
  s.press('chup');
  assert.deepEqual([s.view().focus, s.view().first], [0, 0]);
});

test('settings: every group but Thông tin fits without scrolling, and so do the groups themselves', (t) => {
  const s = boot(t);
  s.Settings.open();
  const fits = () => assert.ok(s.view().rows.length <= s.Settings.VISIBLE, s.view().title);
  fits();
  for (const group of Object.keys(GROUPS).filter((g) => GROUPS[g])) {
    s.goTo(group);
    s.press('ok');
    fits();
    s.press('back');
  }
});

test('settings: a name from the phone goes in as text, never as HTML', (t) => {
  const evil = '<img src=x onerror=alert(1)>';
  const s = boot(t, { config: { locations: [{ name: evil, latitude: 1, longitude: 1 }, PLACES[1]] } });
  s.Settings.open();
  const strip = () => s.$('settingsList').children[0];
  const texts = () => strip().children.map((el) => [el.children[0].textContent, el.children[1].textContent, el.children[0].html, el.children[1].html]);
  s.goTo('Vị trí');
  assert.deepEqual(texts()[0], ['Vị trí', evil, '', '']);
  s.press('ok');
  assert.equal(texts()[0][0], evil);
  assert.equal(texts()[0][2], '');
});

// ---- profile.js: what syncProfile is told ------------------------------------------------------------------

/**
 * profile.js in a context of its own. o: stored (elegantframe.profile on the TV), settings (stored settings), home, themes,
 * items (what the service's inbox holds), down (true: no request gets an answer), tv (false: the preview),
 * page (the text of service/setup.html). Objects made in there have that context's prototypes: plain() brings
 * them over for deepEqual.
 */
function loadProfile(o) {
  o = o || {};
  const vm = require('node:vm');
  const fs = require('node:fs');
  const path = require('node:path');
  const data = {};
  if (o.settings) data.settings = JSON.stringify(o.settings);
  if (o.home) data.home = JSON.stringify(o.home);
  if (o.themes) data.themes = JSON.stringify(o.themes);
  delete require.cache[require.resolve('../app/js/customtheme.js')];
  const CustomTheme = require('../app/js/customtheme.js');
  CustomTheme.use(o.themes);
  if (o.stored !== undefined) data.profile = JSON.stringify(o.stored);
  // The service as watch.js is: /api/local/… only with the page's token, an inbox that numbers its items and keeps
  // them until the page says "stored" (ack). net.loseAck: the ack gets no answer and nothing is dropped.
  const net = { inbox: { items: o.items || [] }, down: !!o.down, page: o.page === undefined ? '<html>setup</html>' : o.page,
    seq: 0, run: 1700000000000, ready: true, acks: [], reports: [], loseAck: false, refused: 0, open: [] };
  const sent = [];
  function XMLHttpRequest() {}
  XMLHttpRequest.prototype = {
    open(method, url) { this.method = method; this.url = url; },
    setRequestHeader() {},
    send(body) {
      const local = !/^http:/.test(this.url);
      const key = (/[?&]k=([^&]*)/.exec(this.url) || [])[1];
      const url = this.url.replace(/\?k=[^&]*$/, '');
      sent.push(this.method + ' ' + url.replace(/^http:\/\/127\.0\.0\.1:\d+/, ''));
      if (net.down && !local) { if (this.onerror) this.onerror(); return; }
      if (!local && /\/api\/local\//.test(url) && key !== 'tok-1') { net.refused++; this.status = 403; this.responseText = '{}'; if (this.onload) this.onload(); return; }
      this.status = 200;
      this.responseText = '{"ok":true}';
      if (/arrivals\?/.test(url)) {                      // net.arrivals: the answer, null: none, undefined: not yet
        const answer = (a) => { if (!a) return this.onerror(); this.responseText = JSON.stringify(a); this.onload(); };
        const now = net.arrivals();
        return now === undefined ? net.open.push(answer) : answer(now);
      }
      if (/inbox$/.test(url)) {
        const box = net.inbox;
        if (box && Array.isArray(box.items)) {
          box.items.forEach((it) => { if (it && typeof it === 'object' && it.seq === undefined) it.seq = ++net.seq; });
          const last = box.items[box.items.length - 1];
          this.responseText = JSON.stringify({ items: box.items, upto: last && last.seq ? last.seq : net.seq, more: !!box.more, run: net.run, ready: net.ready });
        } else this.responseText = JSON.stringify(box);
      } else if (/setup\.html$/.test(url)) this.responseText = net.page;
      else if (local) this.responseText = (net.files || {})[url] || '';
      else if (/local\/ack$/.test(url)) {
        if (net.loseAck) { if (this.onerror) this.onerror(); return; }
        const { upto, run, report } = JSON.parse(body);
        net.acks.push(upto);
        if (report) net.reports.push(report);
        const lost = net.loseAnswer;                     // the ack arrives, its answer does not
        assert.equal(run, net.run, 'the ack names the start of the service it is for');
        if (net.inbox && Array.isArray(net.inbox.items)) net.inbox.items = net.inbox.items.filter((it) => !(it && it.seq <= upto));
        if (net.next) { net.inbox = net.next; net.next = null; }
        if (lost) { if (this.onerror) this.onerror(); return; }
      }
      if (/local\/page$/.test(url)) net.served = body;
      if (/local\/state$/.test(url)) net.state = JSON.parse(body).state;
      if (this.onload) this.onload();
    }
  };
  // The photo database. disk.mode: 'ok', 'abort' (a full disk: only 'abort' is fired, at commit), 'error', or 'closed'
  // (it does not open). disk.error: what the browser says of it. Its events come after the caller has set its handlers: jobs, run by sync() below.
  const disk = { mode: 'ok', photos: {}, opened: 0, tries: 0 }, jobs = [];
  const indexedDB = { open() {
    const req = {};
    disk.opened++;
    jobs.push(() => {
      if (disk.mode === 'closed') return req.onerror();
      req.result = { transaction: () => {
        const tx = {}, kept = {};
        tx.objectStore = () => ({
          put(blob, id) {
            disk.tries++;
            jobs.push(() => {
              const abort = () => { tx.error = disk.error || null; if (tx.onabort) tx.onabort({ target: tx }); };
              if (disk.mode === 'abort') return abort();
              if (disk.mode === 'error') { if (tx.onerror) tx.onerror({ target: { error: disk.error } }); return abort(); }   // the request's own, first
              disk.photos[id] = kept[id] = blob;
              tx.oncomplete();
            });
          },
          delete(id) { delete disk.photos[id]; }
        });
        return tx;
      } };
      req.onsuccess();
    });
    return req;
  } };
  const timers = [], clock = { ahead: 0 };
  const sandbox = {
    location: { reload() { net.reloads = (net.reloads || 0) + 1; } }, setTimeout: (fn) => { timers.push(fn); },
    indexedDB, Blob, URL: { revokeObjectURL() {} },
    CONFIG: { location: PLACES[0], locations: PLACES.slice(), birthdays: [], familyPhotos: ['img/sample/1.jpg'],
      defaults: { language: 'auto', wallpaper: 'photo', wallpaperEvery: 60, wallpaperPin: '', clock24: true, location: 0 } },
    Platform: { isTV: o.tv !== false, version: () => '0.1.0', serviceKey: () => 'tok-1', store: {
      get: (key, fallback) => (key in data ? JSON.parse(data[key]) : fallback),
      set: (key, value) => { if (net.full && key === net.full) return false; data[key] = JSON.stringify(value); return true; }
    } },
    CustomTheme, I18n: { lang: 'vi' }, T: (text) => text, XMLHttpRequest, Date: { now: () => Date.now() + clock.ahead }, JSON, Math, String, Array,
    atob: (text) => { if (/[^A-Za-z0-9+/=]/.test(text)) throw new Error('InvalidCharacterError'); return Buffer.from(text, 'base64').toString('binary'); }
  };
  const Core = sandbox.Core = { settings: Object.assign({}, sandbox.CONFIG.defaults, o.settings),
    save: () => { data.settings = JSON.stringify(Core.settings); } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'profile.js'), 'utf8'), sandbox);
  const plain = (v) => JSON.parse(JSON.stringify(v));
  return { Profile: sandbox.Profile, CONFIG: sandbox.CONFIG, Core, CustomTheme, data, sent, net, plain, disk, sandbox,
    wait: (ms) => { clock.ahead += ms; },
    asked: () => sent.filter((s) => /arrivals/.test(s)).map((s) => s.replace(/^.*arrivals|&k=tok-1$/g, '')),
    profile: () => JSON.parse(data.profile),
    /** One sync; what the callback was given, or null when it was not called. */
    sync() {
      let result = null;
      sandbox.Profile.sync((got, what) => { result = { got: plain(got), what: plain(what) }; });
      while (jobs.length) jobs.shift()();
      while (timers.length) timers.shift()();
      return result;
    } };
}

test('profile: a service that is only just starting is asked again soon, but not for ever', () => {
  const p = loadProfile({}), later = [];
  let answer = null;
  p.net.arrivals = () => answer;
  p.sandbox.setTimeout = (fn, ms) => later.push([fn, ms]);
  const step = () => { const [fn, ms] = later.shift(); fn(); return ms; };
  p.Profile.listen(() => {});
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(step), [1500, 1500, 1500, 1500, 1500, 5000, 5000]);
  assert.ok(p.asked().every((q) => q === '?seen=&start=1'), 'it has yet to hear that the page was loaded');
  answer = { n: 3, receiving: 0, waiting: 0, last: 0, cpu: 0 };
  step();
  step();
  assert.equal(p.asked().pop(), '?seen=3');
  p.Profile.listen(() => {});                          // back from an app: not a start
  assert.equal(p.asked().pop(), '?seen=');
});

test('profile: listen keeps one question open at the service, and passes on what changes', () => {
  const p = loadProfile({}), heard = [], later = [];
  const answers = [{ n: 7, receiving: 0, waiting: 0, last: 3 }, { n: 7, receiving: 0, waiting: 0, last: 3 }, { n: 8, receiving: 1, waiting: 0, last: 3 }, null, { n: 0 }];
  p.net.arrivals = () => (answers.length ? answers.shift() : undefined);      // undefined: still waiting
  p.sandbox.setTimeout = (fn, ms) => later.push([fn, ms]);
  const step = () => { const [fn, ms] = later.shift(); fn(); return ms; };
  p.Profile.listen((news) => heard.push(p.plain(news)));
  assert.deepEqual(p.asked(), ['?seen=&start=1']);
  assert.equal(step(), 200);                           // nothing new for as long as the service waits: nobody is told
  assert.equal(step(), 200);
  assert.deepEqual(heard.map((x) => x && x.n), [7, 8]);
  step();                                              // no answer: asked again, less often, and from the start
  assert.equal(heard.pop(), null);
  assert.equal(step(), 5000);
  assert.deepEqual(p.asked(), ['?seen=&start=1', '?seen=7', '?seen=7', '?seen=8', '?seen=']);
  step();
  assert.equal(p.asked().length, 6, 'a question that has no answer yet: not asked a second time');
  assert.equal(later.length, 0);

  // Called again (the page is back on screen): the answer to the old question is nobody's.
  const old = p.net.open.pop(), again = [];
  answers.push({ n: 9, receiving: 0, waiting: 2, last: 5 });
  p.Profile.listen((news) => again.push(p.plain(news)));
  old({ n: 10, receiving: 0, waiting: 0, last: 5 });
  assert.deepEqual([heard.length, again.map((x) => x.waiting), later.length], [3, [2], 1]);

  // Out of sight: nothing is asked, and nothing is known.
  p.sandbox.document = { hidden: true };
  const count = p.asked().length;
  step();
  assert.equal(again.pop(), null);
  assert.equal(p.asked().length, count);
  assert.equal(later[0][1], 5000);

  const preview = loadProfile({ tv: false });
  preview.Profile.listen(() => assert.fail('the preview has no service'));
  assert.deepEqual(preview.sent, []);
});

// Two lists of birthdays a phone may send.
const BA = [{ name: 'Bà', day: 10, month: 11, lunar: false }], ME = [{ name: 'Mẹ', day: 4, month: 1, lunar: true }];

test('profile: sync brings CONFIG up to date first, then says what arrived, without words', () => {
  const p = loadProfile({ settings: { location: 2, wallpaper: 'mix' }, items: [
    { type: 'profile', data: { location: { name: 'Đà Lạt', latitude: 11.94, longitude: 108.44, timezone: 'Asia/Bangkok' },
      birthdays: [{ name: 'Bà', day: 10, month: 11, lunar: false }] } },
    { type: 'photo', data: 'not a data url' },
    { type: 'clearPhotos' }
  ] });
  const { Profile, CONFIG, data } = p;

  let result = null;
  Profile.sync((got, what) => {
    // By the time the callback runs, CONFIG and the stored settings already hold the new city and birthdays.
    result = { got: Array.from(got), what: Object.assign({}, what), first: CONFIG.locations[0].name, count: CONFIG.locations.length,
      birthdays: CONFIG.birthdays.length, stored: JSON.parse(data.settings) };
  });
  assert.deepEqual(result.what, { city: true, birthdays: true, photos: 0, cleared: true });
  assert.deepEqual(result.got, ['thành phố', 'sinh nhật', 'xóa ảnh gia đình']);
  assert.equal(result.first, 'Đà Lạt');
  assert.equal(result.count, 4);
  assert.equal(result.birthdays, 1);
  assert.deepEqual(result.stored, { location: 0, wallpaper: 'mix' });   // the new city is first: the stored index follows
  assert.equal(p.sent[0], 'GET /api/local/inbox');

  // Nothing waiting: the callback is not called at all.
  let again = false;
  Profile.sync(() => { again = true; });
  assert.equal(again, false);
  assert.match(Profile.pin(), /^\d{6}$/);
  assert.equal(Profile.pin(), Profile.pin());
});

// What a PIN holder can post is any JSON: the service queues it as it comes. {"toString": 1} as a name made
// 'Sinh nhật ' + name throw in Events, which emptied the timeline and left Lịch blank and deaf, across restarts.
const NOT_BIRTHDAYS = [
  { name: { toString: 1 }, day: 1, month: 1 }, { day: 2, month: 2 }, { name: '   ', day: 3, month: 3 }, { name: 7, day: 3, month: 3 },
  { name: 'Nửa ngày', day: 1.5, month: 6 }, { name: 'Âm', day: -5, month: 6 }, { name: 'Không', day: 0, month: 6 },
  { name: 'Ngày 32', day: 32, month: 1 }, { name: 'Tháng 13', day: 1, month: 13 }, { name: 'Tháng 0', day: 1, month: 0 },
  { name: 'Chữ', day: '7', month: '8' }, { name: 'Rỗng', day: null, month: undefined }, null, 'Bà 10/11', 12, [], [1, 2]
];

test('profile: of the birthdays the phone sends only real ones are kept: a name, a day 1..31, a month 1..12', () => {
  const long = 'Bà cố nội bên ngoại của các cháu ở tận Cần Thơ xa xôi';   // 52 characters
  const p = loadProfile({ items: [{ type: 'profile', data: { birthdays: NOT_BIRTHDAYS.concat([
    { name: '  Bà  ', day: 10, month: 11, lunar: true, extra: { toString: 1 } },
    { name: long, day: 31, month: 12, lunar: 'yes' },
    { name: 'Bé An', day: 1, month: 1 }
  ]) } }] });
  const result = p.sync();
  assert.deepEqual(result.what, { city: false, birthdays: true, photos: 0, cleared: false });
  const kept = [{ name: 'Bà', day: 10, month: 11, lunar: true }, { name: long.slice(0, 40).trim(), day: 31, month: 12, lunar: false },
    { name: 'Bé An', day: 1, month: 1, lunar: false }];
  assert.equal(kept[1].name.length <= 40, true);
  assert.deepEqual(p.plain(p.CONFIG.birthdays), kept);
  assert.deepEqual(p.profile().birthdays, kept);          // and that is what the TV stores
  // Events takes the list as it is: with these it draws.
  const Events = require('../app/js/events.js');
  const titles = Events.upcoming(new Date(2026, 0, 1), { horizon: 400, birthdays: p.plain(p.CONFIG.birthdays) }).map((e) => e.title);
  assert.ok(titles.includes('Sinh nhật Bé An'));
  assert.ok(titles.every((title) => typeof title === 'string' && !/undefined|object/.test(title)));
});

test('profile: no more than 30 birthdays; an empty list from the phone means none', () => {
  const many = [];
  for (let i = 0; i < 45; i++) many.push(i % 3 === 0 ? { name: 'x', day: 99, month: 1 } : { name: 'N' + i, day: 1 + (i % 28), month: 1 + (i % 12), lunar: false });
  const p = loadProfile({ items: [{ type: 'profile', data: { birthdays: many } }] });
  p.sync();
  assert.equal(p.CONFIG.birthdays.length, 30);
  assert.equal(p.CONFIG.birthdays[0].name, 'N1');
  p.net.inbox = { items: [{ type: 'profile', data: { birthdays: [] } }] };
  assert.deepEqual(p.sync().what.birthdays, true);
  assert.deepEqual(p.plain(p.CONFIG.birthdays), []);
});

test('profile: a place needs a name and coordinates on the map', () => {
  const bad = [
    { name: { toString: 1 }, latitude: 10, longitude: 106 }, { latitude: 10, longitude: 106 }, { name: 'Bắc cực+', latitude: 91, longitude: 0 },
    { name: 'Xa', latitude: 10, longitude: 181 }, { name: 'Chữ', latitude: '10', longitude: '106' }, { name: 'NaN', latitude: null, longitude: 106 },
    'Hà Nội', 5, [10, 106]
  ];
  const p = loadProfile({ settings: { location: 2 }, items: bad.map((location) => ({ type: 'profile', data: { location } })) });
  const first = p.sync();
  assert.deepEqual(first.what, { city: false, birthdays: false, photos: 0, cleared: false });
  assert.equal(p.CONFIG.location.name, PLACES[0].name);
  assert.deepEqual(JSON.parse(p.data.settings), { location: 2 });     // the chosen place stays chosen
  assert.equal('location' in p.profile(), false);

  p.net.inbox = { items: [{ type: 'profile', data: {
    location: { name: ' Quito ', latitude: 0, longitude: -78.5, timezone: 'America/Guayaquil', more: 1 } } },
  { type: 'profile', data: { location: { name: 'Huế', latitude: 16.46, longitude: 107.59, timezone: 'x'.repeat(200) + '&evil=1' } } }] };
  assert.deepEqual(p.sync().what, { city: true, birthdays: false, photos: 0, cleared: false });
  assert.deepEqual(p.plain(p.CONFIG.location), { name: 'Huế', latitude: 16.46, longitude: 107.59, timezone: 'auto' });
  // A place on the equator is a place (latitude 0 used to be dropped), with only the four fields.
  p.net.inbox = { items: [{ type: 'profile', data: { location: { name: ' Quito ', latitude: 0, longitude: -78.5, timezone: 'America/Guayaquil', more: 1 } } }] };
  p.sync();
  assert.deepEqual(p.plain(p.CONFIG.locations[0]), { name: 'Quito', latitude: 0, longitude: -78.5, timezone: 'America/Guayaquil' });
});

test('profile: an item that is not one does not stop the items behind it', () => {
  const p = loadProfile({ items: [null, 'photo', 7, { type: 'profile', data: 'text' }, { type: 'profile', data: null },
    { type: 'photo', data: { toString: 1 } }, { type: 'photo', data: 'data:image/jpeg;base64,***' }, { type: 'photo' },
    { type: 'profile', data: { birthdays: BA } }] });
  const result = p.sync();
  assert.deepEqual(result, { got: ['sinh nhật'], what: { city: false, birthdays: true, photos: 0, cleared: false } });
  assert.deepEqual(p.plain(p.CONFIG.birthdays), BA);
  // An inbox that is not a list of items is nothing.
  for (const inbox of [{ items: { length: 3 } }, { items: 'abc' }, null, 5]) {
    p.net.inbox = inbox;
    assert.equal(p.sync(), null);
  }
});

test('profile: a profile stored before the check is cleaned when it is read back', () => {
  // The TV of the report: the entry was stored, and every start after it found Events broken.
  const p = loadProfile({ stored: { photos: ['p-1', 7, null, ''], updated: 5,
    location: { name: 'Ở đâu đó', latitude: 'north', longitude: 3 },
    birthdays: NOT_BIRTHDAYS.concat([{ name: 'Mẹ', day: 4, month: 1, lunar: true }]) } });
  assert.deepEqual(p.plain(p.CONFIG.birthdays), [{ name: 'Mẹ', day: 4, month: 1, lunar: true }]);
  assert.equal(p.CONFIG.location.name, PLACES[0].name);
  assert.deepEqual(p.plain(p.CONFIG.familyPhotos), ['idb:p-1']);
  const Events = require('../app/js/events.js');
  assert.ok(Events.upcoming(new Date(2026, 0, 1), { birthdays: p.plain(p.CONFIG.birthdays) }).length > 0);
  // Stored values that are no profile at all read as an empty one; a good one is taken as it is.
  for (const stored of ['text', 5, [1, 2], { photos: 'p-1', birthdays: 'Bà' }]) {
    const q = loadProfile({ stored });
    assert.deepEqual(q.plain(q.CONFIG.birthdays), []);
    assert.deepEqual(q.plain(q.CONFIG.familyPhotos), ['img/sample/1.jpg']);
  }
  const good = { photos: ['p-1'], location: { name: 'Đà Lạt', latitude: 11.94, longitude: 108.44, timezone: 'Asia/Bangkok' },
    birthdays: [{ name: 'Bà', day: 10, month: 11, lunar: false }] };
  const g = loadProfile({ stored: good });
  assert.deepEqual([g.plain(g.CONFIG.location), g.plain(g.CONFIG.birthdays), g.CONFIG.locations.length],
    [good.location, good.birthdays, 4]);
});

test('profile: publish says whether the service took page and PIN; in the preview it says nothing', () => {
  const up = loadProfile();
  const answers = [];
  up.Profile.publish((ok) => answers.push(ok));
  assert.deepEqual(answers, [true]);
  assert.deepEqual(up.sent, ['POST /api/local/state', 'GET service/setup.html', 'POST /api/local/page']);
  assert.equal(up.net.served, '<html>setup</html>');
  up.Profile.publish((ok) => answers.push(ok));          // the page is a file of the app: read once
  assert.deepEqual(up.sent.slice(3), ['POST /api/local/state', 'POST /api/local/page']);
  up.net.down = true;                                    // the service stopped
  up.Profile.publish((ok) => answers.push(ok));
  assert.deepEqual(answers, [true, true, false]);
  up.Profile.publish();                                  // without a callback, as boot and sync call it
  up.net.down = false;
  up.Profile.publish((ok) => answers.push(ok));
  assert.deepEqual(answers, [true, true, false, true]);

  // No page to hand over: a phone would get nothing, so that is not ok either.
  const empty = loadProfile({ page: '' });
  empty.Profile.publish((ok) => answers.push(ok));
  assert.deepEqual(answers.slice(4), [false]);

  const preview = loadProfile({ tv: false });
  let called = false;
  preview.Profile.publish(() => { called = true; });
  assert.equal(called, false);
  assert.deepEqual(preview.sent, []);
});

test('profile: every /api/local/ request carries the page\'s token; without it the service answers nobody', () => {
  const p = loadProfile({ items: [{ type: 'profile', data: { birthdays: BA } }] });
  let ok = null;
  p.Profile.publish((v) => { ok = v; });
  assert.equal(ok, true);
  assert.deepEqual(p.sync().what.birthdays, true);
  assert.equal(p.net.refused, 0);
  assert.ok(p.sent.length >= 4);
});

test('profile: what was read is acknowledged only after it is stored, and a batch that comes again is not taken twice', () => {
  const p = loadProfile({ items: [{ type: 'profile', data: { birthdays: BA } }] });
  p.net.loseAck = true;
  assert.equal(p.sync().what.birthdays, true);
  assert.deepEqual(p.profile().birthdays, BA);
  assert.deepEqual(p.net.acks, []);                    // the ack never arrived: the service still holds the item
  assert.equal(p.net.inbox.items.length, 1);
  const updated = p.profile().updated;

  p.net.loseAck = false;
  assert.equal(p.sync(), null, 'the same batch again: nothing new, no callback');
  assert.equal(p.profile().updated, updated);
  assert.deepEqual(p.net.acks, [1], 'acknowledged this time');
  assert.equal(p.net.inbox.items.length, 0);

  // A service started anew numbers from 1 again: its first item is not mistaken for the one stored before.
  p.net.run += 5000;
  p.net.seq = 0;
  p.net.inbox = { items: [{ type: 'profile', data: { birthdays: ME } }] };
  assert.equal(p.sync().what.birthdays, true);
  assert.deepEqual(p.profile().birthdays, ME);
});

const PIC = 'data:image/jpeg;base64,/9j/AAAA';
const SAVED = (n) => ({ city: false, birthdays: false, photos: n, cleared: false });

test('profile: a photo the TV cannot store stays with the service, and what else came is taken', () => {
  for (const mode of ['abort', 'error', 'closed']) {
    const p = loadProfile({ items: [{ type: 'photo', data: PIC }, { type: 'photo', data: PIC },
      { type: 'profile', data: { birthdays: BA } }, { type: 'photo', data: PIC }] });
    p.disk.mode = mode;
    const first = p.sync();
    assert.deepEqual(first.what, Object.assign(SAVED(0), { birthdays: true }), mode);
    assert.deepEqual(p.profile().birthdays, BA);
    assert.equal(p.net.inbox.items.length, 4, mode + ': nothing was given away');
    assert.ok(p.disk.tries <= 1, 'the photos behind it are not tried in vain');

    assert.equal(p.sync(), null, mode + ': still full: no news, and the profile is not announced again');
    assert.equal(p.net.inbox.items.length, 4);

    p.disk.mode = 'ok';                                  // room again: all three, in this same session
    assert.deepEqual(p.sync().what, SAVED(3), mode);
    assert.equal(p.profile().photos.length, 3);
    assert.equal(Object.keys(p.disk.photos).length, 3);
    assert.equal(p.net.inbox.items.length, 0);
    assert.equal(p.sync(), null);
  }
});

test('profile: photos stored before the one that failed are kept once and acknowledged', () => {
  const p = loadProfile({ items: [{ type: 'profile', data: { birthdays: BA } }, { type: 'photo', data: 'data:image/jpeg;base64,!' }, { type: 'photo', data: PIC }] });
  p.disk.mode = 'abort';
  p.sync();
  assert.deepEqual(p.net.acks, [2]);
  assert.equal(p.net.inbox.items.length, 1);
  p.disk.mode = 'ok';
  p.sync();
  assert.deepEqual(p.net.acks, [2, 3]);
  assert.equal(p.profile().photos.length, 1);
});

test('profile: a TV that never has room gives the photos up after five tries, says how many, and the inbox moves on', () => {
  const p = loadProfile({ items: [{ type: 'photo', data: PIC }, { type: 'photo', data: PIC }] });
  p.disk.mode = 'abort';
  for (let i = 1; i <= 4; i++) { assert.equal(p.sync(), null, 'try ' + i); p.wait(20000); }
  assert.equal(p.net.inbox.items.length, 2);
  const last = p.sync();
  assert.deepEqual(last, { got: [], what: Object.assign(SAVED(0), { lost: 2 }) });
  assert.equal(p.net.inbox.items.length, 0);
  p.net.inbox = { items: [{ type: 'profile', data: { birthdays: BA } }] };
  assert.equal(p.sync().what.birthdays, true);
});

test('profile: the service hears what was stored and what was not, and why: numbers and kinds, no names', () => {
  const why = (mode, error) => {
    const p = loadProfile({ items: [{ type: 'photo', data: PIC }, { type: 'profile', data: { birthdays: BA, location: PLACES[1] } }, { type: 'photo', data: PIC }] });
    Object.assign(p.disk, { mode, error });
    for (let i = 0; i < 5; i++) { p.sync(); p.wait(20000); }
    assert.deepEqual(p.net.reports[0], { stored: 'thành phố, sinh nhật', lost: [] }, 'the photos are still waited for');
    assert.equal(p.net.reports.length, 2);
    assert.equal(p.net.reports[1].stored, '');
    assert.deepEqual(p.net.reports[1].lost.map((l) => l.what), ['2 ảnh']);
    return p.net.reports[1].lost[0].why;
  };
  assert.equal(why('abort', { name: 'QuotaExceededError' }), 'TV hết chỗ (QuotaExceededError)');
  assert.equal(why('error', { name: 'UnknownError' }), 'UnknownError');
  assert.equal(why('abort'), 'TV không nói lý do');
  assert.equal(why('closed'), 'không mở được kho ảnh');

  const ok = loadProfile({ items: [{ type: 'photo', data: PIC }, { type: 'clearPhotos' }, { type: 'photo', data: PIC }, { type: 'theme', data: OWN[0] }] });
  ok.sync();
  assert.deepEqual(ok.net.reports, [{ stored: '2 ảnh, xóa ảnh gia đình, chủ đề', lost: [] }]);

  // Themes: too many, no room, not one; and one that is kept after it does not take the reason away.
  const theme = (o, items, full) => { const p = loadProfile(Object.assign({ items: items.map((data) => ({ type: 'theme', data })) }, o)); p.net.full = full; p.sync(); return p.net.reports; };
  const fifth = { id: 'own-e', name: 'Năm', base: 'aero' };
  assert.deepEqual(theme({ themes: OWN }, [fifth, OWN[0]]), [{ stored: 'chủ đề', lost: [{ what: 'chủ đề', why: 'đã đủ 4 chủ đề riêng' }] }]);
  assert.deepEqual(theme({}, [OWN[1]], 'themes')[0].lost, [{ what: 'chủ đề', why: 'hết chỗ lưu cài đặt' }]);
  assert.deepEqual(theme({}, [{}])[0].lost, [{ what: 'chủ đề', why: 'chủ đề không hợp lệ' }]);
  const backup = loadProfile({ items: [{ type: 'restore', data: { settings: {}, themes: OWN.slice(1, 2) } }] });
  backup.CONFIG.defaults.theme = 'classic';
  backup.net.full = 'themes';
  backup.sync();
  assert.deepEqual(backup.net.reports, [{ stored: 'cấu hình', lost: [{ what: 'chủ đề riêng trong file sao lưu', why: 'hết chỗ lưu cài đặt' }] }]);
});

test('profile: a phone that goes on sending does not use up the tries: a photo has its minute, however often it is tried', () => {
  const p = loadProfile({ items: [{ type: 'photo', data: PIC }] });
  p.disk.mode = 'abort';
  // Something new every three seconds, and a try each time.
  let passed = 0, result = p.sync();
  while (!result && passed < 300000) { p.wait(3000); passed += 3000; result = p.sync(); }
  assert.deepEqual(result, { got: [], what: Object.assign(SAVED(0), { lost: 1 }) });
  assert.ok(passed >= 60000 && passed <= 90000, 'given up after ' + passed / 1000 + ' s');

  // Room again within that minute: the photo is there, however many tries went before.
  const q = loadProfile({ items: [{ type: 'photo', data: PIC }] });
  q.disk.mode = 'abort';
  for (let i = 0; i < 10; i++) { assert.equal(q.sync(), null); q.wait(3000); }
  q.disk.mode = 'ok';
  assert.deepEqual(q.sync().what, SAVED(1));

  // A clock that is set back does not keep it for ever.
  const back = loadProfile({ items: [{ type: 'photo', data: PIC }] });
  back.disk.mode = 'abort';
  back.sync();
  back.wait(-86400000);
  for (let i = 0; i < 3; i++) { assert.equal(back.sync(), null); back.wait(20000); }
  assert.equal(back.sync().what.lost, 1);
});

test('profile: "delete the photos" after a photo that did not fit: that photo is no longer waited for', () => {
  const p = loadProfile({ items: [{ type: 'photo', data: PIC }, { type: 'clearPhotos' }] });
  p.disk.mode = 'abort';
  assert.deepEqual(p.sync().what, Object.assign(SAVED(0), { cleared: true }));
  assert.equal(p.net.inbox.items.length, 0);
});

test('profile: a photo deleted on the TV leaves the disk and the list, and the phone hears how many are left', () => {
  const p = loadProfile({ items: [{ type: 'photo', data: PIC }, { type: 'photo', data: PIC }] });
  p.sync();
  const [first, second] = p.profile().photos;
  assert.equal(p.net.state.photos, 2);
  p.Profile.removePhoto('idb:' + first);
  assert.equal(p.net.state.photos, 1);                         // at once, not with the next poll
  assert.deepEqual(p.profile().photos, [second]);
  assert.deepEqual(Object.keys(p.disk.photos), [second]);
  assert.deepEqual(p.plain(p.CONFIG.familyPhotos), ['idb:' + second]);
  p.Profile.removePhoto('idb:' + first);                       // gone already
  assert.deepEqual(p.profile().photos, [second]);
  p.Profile.removePhoto('idb:' + second);
  assert.deepEqual(p.plain(p.CONFIG.familyPhotos), ['img/sample/1.jpg']);   // config.js's own again
});

test('profile: when more waits than one answer carries, the next batch is asked for once the first is acknowledged', () => {
  const p = loadProfile({});
  p.net.inbox = { items: [{ type: 'profile', data: { birthdays: BA } }], more: true };
  p.net.next = { items: [{ type: 'profile', data: { birthdays: ME } }] };
  const seen = [];
  p.Profile.sync((got, what) => seen.push(p.plain(what)));
  assert.equal(seen.length, 2);
  assert.equal(seen[0].birthdays, true);
  assert.equal(seen[1].birthdays, true);
  assert.deepEqual(p.profile().birthdays, ME);
  assert.deepEqual(p.net.acks, [1, 2]);
  assert.equal(p.sent.filter((l) => l === 'GET /api/local/inbox').length, 2);
});

test('profile: a service that was started anew (ready: false) is given the setup page and the PIN again', () => {
  const p = loadProfile({});
  p.net.ready = false;
  assert.equal(p.sync(), null);
  assert.deepEqual(p.sent, ['GET /api/local/inbox', 'POST /api/local/state', 'GET service/setup.html', 'POST /api/local/page']);
  p.net.ready = true;
  p.sent.length = 0;
  p.sync();
  assert.deepEqual(p.sent, ['GET /api/local/inbox']);
});

// ---- the backup file -----------------------------------------------------------------------------------

const DALAT = { name: 'Đà Lạt', latitude: 11.94, longitude: 108.44, timezone: 'Asia/Bangkok' };
const BACKUP = { settings: { language: 'en', wallpaper: 'mix', wallpaperEvery: 15, wallpaperPin: '', clock24: false, location: 1 },
  home: ['app.one', 'app.two'], location: DALAT, birthdays: ME, sites: [{ name: 'VnExpress', url: 'https://vnexpress.net/', added: 1764547200000 }], themes: [] };

test('profile: a backup taken from one TV and restored on another gives the same configuration, then one reload', () => {
  const from = loadProfile({ settings: BACKUP.settings, home: BACKUP.home, stored: { location: DALAT, birthdays: ME, sites: BACKUP.sites, photos: ['p-1'] } });
  from.Profile.publish();
  assert.deepEqual(from.net.state.config, BACKUP);                 // neither photos nor the PIN
  assert.doesNotMatch(JSON.stringify(from.net.state), new RegExp(from.Profile.pin()));

  const to = loadProfile({ settings: { wallpaper: 'black', location: 0 }, home: ['app.old'], stored: { photos: ['p-9'], birthdays: BA },
    items: [{ type: 'restore', data: from.net.state.config }] });
  const r = to.sync();
  assert.deepEqual(r.what, { city: false, birthdays: false, photos: 0, cleared: false, restored: true });
  assert.deepEqual(JSON.parse(to.data.settings), BACKUP.settings);
  assert.deepEqual(JSON.parse(to.data.home), BACKUP.home);
  assert.deepEqual([to.profile().location, to.profile().birthdays, to.profile().photos], [DALAT, ME, ['p-9']]);
  assert.deepEqual([to.net.acks, to.net.reloads], [[1], 1]);
  assert.equal(to.sync(), null);
  assert.equal(to.net.reloads, 1);
});

test('profile: the page is not loaded again before the service has dropped the backup', () => {
  const p = loadProfile({ items: [{ type: 'restore', data: BACKUP }] });
  p.net.loseAck = true;
  assert.equal(p.sync().what.restored, true);
  assert.equal(p.net.reloads, undefined);          // it would be restored again after every reload
  p.net.loseAck = false;
  assert.equal(p.sync(), null);
  assert.equal(p.net.reloads, 1);

  // The ack arrived but its answer was lost: the next poll finds nothing waiting, which says the same.
  const l = loadProfile({ items: [{ type: 'restore', data: BACKUP }] });
  l.net.loseAnswer = true;
  assert.equal(l.sync().what.restored, true);
  assert.equal(l.net.reloads, undefined);
  l.net.down = true;
  l.sync();
  assert.equal(l.net.reloads, undefined);          // no answer at all says nothing
  l.net.down = false;
  l.sync();
  l.sync();
  assert.equal(l.net.reloads, 1);

  // Behind a photo that does not fit, the backup is acknowledged only once the photo is given up.
  const q = loadProfile({ items: [{ type: 'photo', data: 'data:image/jpeg;base64,AAAA' }, { type: 'restore', data: BACKUP }] });
  q.disk.mode = 'abort';
  assert.equal(q.sync().what.restored, true);
  assert.equal(q.net.reloads, undefined);
  for (let i = 0; i < 4; i++) { q.wait(20000); q.sync(); }
  assert.equal(q.net.reloads, 1);
});

test('profile: a setting saved while the photo behind a backup is being stored does not undo the backup', () => {
  const p = loadProfile({ settings: { wallpaper: 'black', location: 2 },
    items: [{ type: 'restore', data: BACKUP }, { type: 'photo', data: 'data:image/jpeg;base64,AAAA' }] });
  let done = false;
  p.Profile.sync(() => { done = true; });
  assert.equal(done, false);                       // the photo is on its way to the disk
  p.Core.settings.wallpaperEvery = 5;              // somebody with the remote
  p.Core.save();
  assert.deepEqual(JSON.parse(p.data.settings), Object.assign({}, BACKUP.settings, { wallpaperEvery: 5 }));
});

test('profile: what a backup leaves out is at its default again; what is not a setting is dropped', () => {
  const p = loadProfile({ settings: { wallpaper: 'black' }, home: ['app.old'], stored: { location: DALAT, birthdays: BA, photos: ['p-9'] },
    items: [{ type: 'restore', data: { settings: { clock24: 'no', wallpaperEvery: -5, wallpaper: 'mix', wallpaperPin: 'idb:p-1', evil: { toString: 1 } }, home: 'x' } }] });
  assert.equal(p.sync().what.restored, true);
  assert.deepEqual(JSON.parse(p.data.settings), { wallpaper: 'mix', wallpaperPin: '' });   // that photo is not on this TV
  assert.equal(p.data.home, 'null');
  assert.deepEqual([p.profile().location, p.profile().birthdays, p.profile().photos], [undefined, undefined, ['p-9']]);

  for (const data of [null, 7, 'x', {}, { settings: null }, { settings: 'x' }]) {
    const q = loadProfile({ settings: { wallpaper: 'black' }, items: [{ type: 'restore', data }] });
    q.sync();
    assert.deepEqual([JSON.parse(q.data.settings), q.net.reloads], [{ wallpaper: 'black' }, undefined]);
  }
});

test('profile: a city sent before the backup gives way to it, one sent after it wins', () => {
  const HUE = { name: 'Huế', latitude: 16.46, longitude: 107.59, timezone: 'Asia/Bangkok' };
  const city = { type: 'profile', data: { location: HUE } }, backup = { type: 'restore', data: BACKUP };
  const before = loadProfile({ items: [city, backup] });
  assert.equal(before.sync().what.city, false);
  assert.deepEqual([before.profile().location.name, JSON.parse(before.data.settings).location], ['Đà Lạt', 1]);
  const after = loadProfile({ items: [backup, city] });
  assert.equal(after.sync().what.city, true);
  assert.deepEqual([after.profile().location.name, JSON.parse(after.data.settings).location], ['Huế', 0]);
});

test('profile: a setting changed on the TV reaches the service with the next poll, once', () => {
  const p = loadProfile({ settings: { wallpaper: 'mix' } });
  p.Profile.publish();
  p.sent.length = 0;
  p.sync();
  assert.deepEqual(p.sent, ['GET /api/local/inbox']);
  p.data.settings = JSON.stringify({ wallpaper: 'black' });
  p.sync();
  p.sync();
  assert.deepEqual(p.sent.slice(1), ['GET /api/local/inbox', 'POST /api/local/state', 'GET /api/local/inbox']);
  assert.equal(p.net.state.config.settings.wallpaper, 'black');
});

/** What setupPhone needs for the themes: a frame that has loaded, canvases, pictures that load. */
function themeParts(phone) {
  delete require.cache[require.resolve('../app/js/customtheme.js')];
  const CustomTheme = require('../app/js/customtheme.js');
  phone.jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xFF, 0xD8, 0xFF, 0xC0, 0, 17, 8, 2, 28, 3, 192, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1]).toString('base64');
  phone.images = [];
  const attrs = {}, vars = {}, parts = {}, stage = phone.el('stage');
  const part = phone.part = (id) => parts[id] || (parts[id] = { setAttribute(k, v) { this[k] = v; } });
  phone.el('editor').hidden = true;
  phone.stages = [];
  phone.worn = () => ({ attrs, vars });
  stage.contentDocument = { getElementById: part, documentElement: {
    setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; },
    style: { setProperty: (k, v) => { vars[k] = v; }, removeProperty: (k) => { delete vars[k]; } } } };
  Object.defineProperty(stage, 'srcdoc', { set(html) { phone.stages.push(html); this.onload(); } });
  return {
    CustomTheme,
    // phone.hold: they load when the test says so, with phone.held.shift()(), or fail with phone.held.shift()(true).
    Image: function () { Object.defineProperty(this, 'src', { set(url) {
      phone.images.push(url);
      this.naturalWidth = this.naturalHeight = 100;
      if (phone.hold) (phone.held = phone.held || []).push((broken) => (broken ? this.onerror() : this.onload())); else this.onload();
    } }); },
    canvas: () => {
      const canvas = { toDataURL: () => { phone.drawn = (phone.drawn || 0) + 1; return phone.jpeg; } };
      canvas.getContext = () => ({ canvas, createLinearGradient: () => ({ addColorStop() {} }), fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, fill() {},
        drawImage() {}, putImageData() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(4 * w * h).fill(200) }) });
      return canvas;
    }
  };
}

/**
 * The script of service/setup.html on a phone that is past the PIN, with elements that only remember what was put on
 * them. state: what the TV published. phone.pick(text): a file is chosen; phone.posts: what was sent. o.themes: the page
 * has customtheme.js in it, as profile.js puts it there, and canvases that say nothing but phone.jpeg. o.entry: the state
 * of the history entry it is loaded on. phone.focused: the element with the focus; phone.gone: one no longer in the page.
 */
async function setupPhone(state, o = {}) {
  const vm = require('node:vm');
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'app', 'service', 'setup.html'), 'utf8');
  const els = {}, rows = [], sites = [];
  const element = () => {
    const parts = {};
    return { style: {}, value: '', focus() { phone.focused = this; }, appendChild() {}, setAttribute() {},
      remove() { for (const list of [rows, sites]) if (list.includes(this)) list.splice(list.indexOf(this), 1); },
      /** '[data-x]': the parts of a row that have it in the row's HTML, by class or else by tag. */
      querySelectorAll(q) {
        return [...String(this.innerHTML || '').matchAll(/<(\w+)([^>]*)>/g)].filter((m) => m[2].includes(q.slice(1, -1) + '="')).map((m) => {
          const cls = /class="(\w+)"/.exec(m[2]), part = this.querySelector(cls ? '.' + cls[1] : m[1]);
          part.getAttribute = (name) => new RegExp(name + '="([^"]*)"').exec(m[2])[1];
          return part;
        });
      },
      querySelector: (q) => parts[q] || (parts[q] = { value: '', focus() { phone.focused = this; } }) };
  };
  const phone = { state, pending: 0, listeners: {}, entries: 0, timers: [], posts: [], blobs: [], asked: [], downloads: [], el: (id) => els[id] || (els[id] = element()), rows };
  const bdays = phone.el('bdays');
  bdays.appendChild = (row) => rows.push(row);
  Object.defineProperty(bdays, 'innerHTML', { set() { rows.length = 0; } });
  phone.sites = sites;
  phone.el('sites').appendChild = (row) => sites.push(row);
  Object.defineProperty(phone.el('sites'), 'innerHTML', { set() { sites.length = 0; } });
  const settle = phone.settle = async () => { for (let i = 0; i < 20; i++) await null; };
  const extra = o.themes ? themeParts(phone) : {};
  vm.runInNewContext(/<script>([\s\S]*)<\/script>/.exec(html)[1], {
    document: { documentElement: {}, body: element(), get activeElement() { return phone.focused; }, contains: (e) => e !== phone.gone, getElementById: phone.el, querySelectorAll: (q) => (q === '.bday' ? rows.slice() : q === '.site' ? sites.slice() : rows.concat(sites).flatMap((r) => r.querySelectorAll(q))),
      createElement: (tag) => {
        const e = Object.assign(element(), tag === 'a' ? { click() { phone.downloads.push(this.download); } } : tag === 'canvas' ? extra.canvas() : {});
        (phone.made = phone.made || []).push(e);
        return e;
      } },
    CustomTheme: extra.CustomTheme, Image: extra.Image,
    addEventListener: (name, fn) => { phone.listeners[name] = fn; },
    history: { state: o.entry || null, pushState() { phone.entries++; }, back() { phone.entries--; phone.listeners.popstate({}); } },
    navigator: { language: 'vi-VN' }, localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => '123456', setItem() {} },
    AbortController, fetch: async (url, req) => {
      phone.signal = req && req.signal;
      if (req && req.method === 'POST') phone.posts.push([url.split('?')[0], JSON.parse(req.body)]);
      if (phone.slow) await phone.slow;
      if (phone.down) throw new Error('Mất mạng');
      return { ok: true, status: 200, json: async () => ({ state: phone.state, pending: phone.pending, results: phone.results }) };
    },
    Blob: function (parts) { phone.blobs.push(parts.join('')); }, URL: Object.assign(function (u) { return new URL(u); }, { createObjectURL: (file) => 'blob:' + (file.name || 1), revokeObjectURL() {} }),
    FileReader: function () { this.readAsText = (file) => { this.result = file.text; this.onload(); }; },
    confirm: (text) => { phone.asked.push(text); return phone.no ? false : o.confirm !== false; }, setTimeout(fn) { phone.timers.push(fn); }, clearTimeout() {}
  });
  await settle();
  phone.press = async (id) => { phone.el(id).onclick(); await settle(); };
  phone.pick = async (text) => {
    phone.el('restoreFile').files = [{ name: 'tv.json', size: Buffer.byteLength(text), text }];
    phone.el('restoreFile').onchange();
    await settle();
  };
  phone.says = () => phone.el('backupMsg').textContent;
  return phone;
}

test('setup.html: the file it downloads is one it takes back, and what is sent is its config unchanged', async () => {
  const phone = await setupPhone({ version: '0.1.1', location: DALAT, birthdays: BA, photos: 0, config: BACKUP });
  await phone.press('backup');
  assert.match(phone.downloads[0], /^elegantframe-\d{4}-\d\d-\d\d\.json$/);
  const file = JSON.parse(phone.blobs[0]);
  assert.deepEqual([file.app, file.v, file.version, file.config], ['ElegantFrame', 1, '0.1.1', BACKUP]);

  await phone.pick(phone.blobs[0]);
  assert.deepEqual(phone.posts, [['/api/restore', BACKUP]]);
  assert.equal(phone.asked.length, 1);
  assert.match(phone.says(), /^Đã gửi\./);
  // The form shows the backup's birthdays: Save must not send the old ones back.
  assert.deepEqual(phone.rows.map((r) => r.querySelector('.n').value), ['Mẹ']);
});

test('setup.html: a file that is not a backup, one that is too large, or a "no" sends nothing', async () => {
  const phone = await setupPhone({ birthdays: BA, config: BACKUP });
  const whole = JSON.stringify({ app: 'ElegantFrame', config: BACKUP });
  for (const text of ['', 'not json', 'null', '{}', '{"app":"ElegantFrame","v":1,"localStorage":{}}', '{"app":"Other","config":{"settings":{}}}',
    '{"app":"ElegantFrame","config":{"settings":7}}', whole + ' '.repeat(1000000)]) {
    await phone.pick(text);
    assert.equal(phone.says(), 'File này không phải file sao lưu tải từ trang này.', text.slice(0, 60));
  }
  assert.deepEqual([phone.posts, phone.asked], [[], []]);

  const no = await setupPhone({ birthdays: BA, config: BACKUP }, { confirm: false });
  await no.pick(whole);
  assert.deepEqual([no.asked.length, no.posts], [1, []]);
  assert.deepEqual(no.rows.map((r) => r.querySelector('.n').value), ['Bà']);
});

test('setup.html: a file without birthdays says how many on the TV will go, before anything is sent', async () => {
  const none = (birthdays) => JSON.stringify({ app: 'ElegantFrame', config: Object.assign({}, BACKUP, { birthdays }) });
  const warned = /^File này không có sinh nhật\. 2 sinh nhật đang có trên TV sẽ bị xóa\.\n\nThay toàn bộ/;
  const phone = await setupPhone({ birthdays: [], config: BACKUP }, { confirm: false });
  await phone.pick(none(null));
  assert.match(phone.asked[0], /^Thay toàn bộ/);           // none on the TV either
  phone.state = { birthdays: BA.concat(ME), config: BACKUP };   // set since the page was opened
  await phone.pick(none(null));
  await phone.pick(none([]));
  assert.match(phone.asked[1], warned);
  assert.match(phone.asked[2], warned);
  await phone.pick(none(BA));
  assert.match(phone.asked[3], /^Thay toàn bộ/);
  assert.deepEqual(phone.posts, []);

  // Just sent from this page, and not taken in by the TV yet.
  const quick = await setupPhone({ birthdays: [], config: BACKUP });
  for (const b of BA.concat(ME)) {
    await quick.press('addBday');
    const row = quick.rows[quick.rows.length - 1];
    row.querySelector('.n').value = b.name;
    row.querySelector('.d').value = b.day;
    row.querySelector('.m').value = b.month;
  }
  await quick.press('saveBdays');
  quick.state = { birthdays: quick.posts[0][1].birthdays, config: BACKUP };   // the service's answer has what waits in it
  quick.pending = 1;
  await quick.pick(none(null));
  assert.match(quick.asked[0], warned);
});

test('setup.html: the city and the birthdays have a button each, which sends that part only', async () => {
  const phone = await setupPhone({ location: DALAT, birthdays: BA, sites: [], config: BACKUP });
  const city = { name: 'Huế', latitude: 16.46, longitude: 107.59, timezone: 'Asia/Bangkok' };
  const choose = async () => {
    phone.timers.length = 0;
    phone.results = [city];
    phone.el('city').value = 'Huế';
    phone.el('city').oninput();
    phone.timers.pop()();
    await phone.settle();
    phone.made[phone.made.length - 1].onclick();
  };
  await phone.press('saveCity');                        // none was picked: nothing to send
  assert.deepEqual([phone.posts, phone.el('cityMsg').className], [[], 'err']);

  await choose();
  assert.equal(phone.el('cityMsg').textContent, '');
  await phone.press('saveBdays');                       // the picked city waits for its own button
  assert.deepEqual(phone.posts.pop(), ['/api/profile', { birthdays: BA }]);
  assert.deepEqual([phone.el('bdayMsg').className, phone.el('cityMsg').textContent], ['ok', '']);
  assert.equal(phone.el('cityNow').textContent, 'Sẽ dùng: Huế (bấm Lưu)');

  phone.down = true;                                    // not sent: it is still there to send again
  await phone.press('saveCity');
  assert.deepEqual([phone.el('cityMsg').className, phone.el('cityMsg').textContent], ['err', 'Mất mạng']);
  phone.down = false;
  phone.posts.length = 0;
  await phone.press('saveCity');
  assert.deepEqual(phone.posts, [['/api/profile', { location: city }]]);
  assert.deepEqual([phone.el('cityMsg').className, phone.el('cityNow').textContent, phone.el('city').value], ['ok', 'Đang dùng: Huế', '']);
});

test('setup.html: a birthday that lacks something is named and marked, and nothing is sent', async () => {
  const phone = await setupPhone({ birthdays: BA, config: BACKUP });
  const part = (i, q) => phone.rows[i].querySelector(q);
  const fill = (i, name, day, month) => { part(i, '.n').value = name; part(i, '.d').value = day; part(i, '.m').value = month; };
  const marked = (i) => ['.n', '.d', '.m'].filter((q) => / bad$/.test(part(i, q).className));
  const says = () => [phone.el('bdayMsg').className, phone.el('bdayMsg').textContent];
  const wants = (who) => ['err', who + ': cần đủ tên, ngày (1–31) và tháng (1–12).'];
  await phone.press('addBday');
  await phone.press('addBday');                         // the third line stays empty: that is no mistake
  for (const [row, who, bad] of [[['Mẹ', '', ''], 'Mẹ', ['.d', '.m']], [['Mẹ', '4', ''], 'Mẹ', ['.m']], [['Mẹ', '45', '1'], 'Mẹ', ['.d']],
    [['Mẹ', '4', '13'], 'Mẹ', ['.m']], [['Mẹ', '1.5', '1'], 'Mẹ', ['.d']], [[' ', '4', '1'], 'Dòng 2', ['.n']]]) {
    fill(1, ...row);
    await phone.press('saveBdays');
    assert.deepEqual([says(), marked(0), marked(1), marked(2), phone.posts.length], [wants(who), [], bad, [], 0], row.join('|'));
    assert.equal(phone.focused, part(1, bad[0]));
  }
  part(1, '.n').oninput();                              // being put right
  assert.deepEqual(marked(1), []);
  fill(1, 'Mẹ', '4', '1');
  part(1, '.l').checked = true;
  await phone.press('saveBdays');
  assert.deepEqual(phone.posts, [['/api/profile', { birthdays: BA.concat(ME) }]]);
  assert.equal(says()[0], 'ok');
});

// ---- themes of the family's own (customtheme.js) --------------------------------------------------------------------

const OWN = [{ id: 'own-a', name: 'Biển', base: 'tvos', colors: { ink: '#001122' } }, { id: 'own-b', name: 'Rừng', base: 'classic' },
  { id: 'own-c', name: 'Hồng', base: 'aero' }, { id: 'own-d', name: 'Đêm', base: 'tvosClear' }];

test('settings: the family\'s own themes are tiles after the built-in ones, three lines at most, all in sight', (t) => {
  const s = boot(t, { themes: OWN, stored: { theme: 'own-b' } });
  s.Settings.open();
  assert.equal(s.row('Chủ đề').value, 'Rừng');
  s.goTo('Chủ đề');
  s.press('ok');
  const at = () => s.view().rows[s.view().focus].label;
  assert.deepEqual(s.view().rows.map((r) => r.label), THEMES.concat(OWN.map((o) => o.name)));
  assert.equal(at(), 'Rừng');
  assert.equal(s.$('settingsList').classList.contains('three'), true);
  const tiles = s.$('settingsList').children[0];
  assert.match(tiles.children[9].children[2].src, /^data:image\/svg\+xml/);
  assert.match(tiles.children[7].children[2].src, /rainbowWood\.jpg$/);
  assert.match(String(tiles.style.transform), /translate3d\(0, -?0px, 0\)/, 'the third line needs no scrolling');
  for (const [key, name] of [['right', 'Hồng'], ['right', 'Đêm'], ['right', 'Đêm'], ['up', 'Khung gỗ'], ['down', 'Đêm'], ['down', 'Đêm']]) {
    s.press(key);
    assert.equal(at(), name, key);
  }
  s.press('ok');
  assert.equal(s.saved().theme, 'own-d');
  assert.deepEqual(s.calls.events, ['theme']);

  const two = boot(t, { themes: [] });                 // none: two lines, as large as ever
  two.Settings.open('theme');
  assert.equal(two.$('settingsList').classList.contains('three'), false);
});

test('settings: a theme from the phone is put on at once; without the one that was on, the default', (t) => {
  const s = boot(t, { themes: OWN.slice(0, 1), stored: { theme: 'aero' } });
  const got = (names, what) => { s.state.inbox = (cb) => cb(names, Object.assign({ city: false, birthdays: false, photos: 0, cleared: false }, what)); s.Settings.syncProfile(); };
  global.CustomTheme.use(OWN.slice(0, 2));             // profile.js has done this by now
  got(['chủ đề'], { theme: 'own-b' });
  assert.equal(s.saved().theme, 'own-b');
  assert.deepEqual(s.calls.events, ['theme', 'profile']);

  global.CustomTheme.use(OWN.slice(1, 2));
  got(['xóa chủ đề'], { themeGone: true });            // another one went
  assert.equal(s.saved().theme, 'own-b');
  global.CustomTheme.use([]);
  got(['xóa chủ đề'], { themeGone: true });
  assert.equal(s.saved().theme, 'classic');

  got([], { themeLost: true });
  assert.deepEqual(s.calls.toast, ['Đã nhận: chủ đề', 'Đã nhận: xóa chủ đề', 'Đã nhận: xóa chủ đề',
    'TV không lưu được chủ đề vừa gửi']);
  assert.equal(s.saved().theme, 'classic');
  got(['cấu hình'], { restored: true, themeLost: true });   // the backup is whole; the theme sent after it did not fit
  assert.equal(s.calls.toast.pop(), 'TV không lưu được chủ đề vừa gửi');
  got(['cấu hình'], { restored: true, themesLeftOut: true });
  assert.equal(s.calls.toast.pop(), 'Đã khôi phục cấu hình, trừ chủ đề riêng. Đang tải lại…');
});

test('profile: a theme from the phone is kept and worn; sent again it is changed, not doubled', () => {
  const p = loadProfile({ settings: { theme: 'aero', wallpaper: 'mix' }, items: [{ type: 'theme', data: OWN[0] }] });
  assert.deepEqual(p.sync(), { got: ['chủ đề'], what: { city: false, birthdays: false, photos: 0, cleared: false, theme: 'own-a' } });
  assert.deepEqual(JSON.parse(p.data.settings), { theme: 'own-a', wallpaper: 'mix' });
  assert.deepEqual(JSON.parse(p.data.themes).map((o) => [o.id, o.name, o.colors.ink]), [['own-a', 'Biển', '#001122']]);
  p.net.inbox.items = [{ type: 'theme', data: Object.assign({}, OWN[0], { name: 'Biển đêm' }) }, { type: 'theme', data: OWN[1] }];
  assert.equal(p.sync().what.theme, 'own-b');
  assert.deepEqual(p.CustomTheme.all().map((o) => o.name), ['Biển đêm', 'Rừng']);

  p.net.inbox.items = [{ type: 'dropTheme', id: 'own-b' }, { type: 'dropTheme', id: 'own-zz' }, { type: 'dropTheme' }];
  assert.deepEqual(p.sync(), { got: ['xóa chủ đề'], what: { city: false, birthdays: false, photos: 0, cleared: false, themeGone: true } });
  assert.deepEqual(JSON.parse(p.data.themes).map((o) => o.id), ['own-a']);
});

test('profile: a theme that cannot be kept is said so, and nothing the TV had is lost', () => {
  const none = { city: false, birthdays: false, photos: 0, cleared: false, themeLost: true };
  const four = loadProfile({ settings: { theme: 'own-a' }, themes: OWN, items: [{ type: 'theme', data: { id: 'own-e', name: 'Năm', base: 'aero' } }] });
  assert.deepEqual(four.sync(), { got: [], what: none });
  assert.deepEqual([four.CustomTheme.all().length, JSON.parse(four.data.settings).theme], [4, 'own-a']);
  assert.equal(four.net.acks.length, 1);               // it is not asked for again and again

  const full = loadProfile({ settings: { theme: 'own-a' }, themes: OWN.slice(0, 1), items: [{ type: 'theme', data: OWN[1] }] });
  full.net.full = 'themes';
  assert.deepEqual(full.sync(), { got: [], what: none });
  assert.deepEqual([full.CustomTheme.all().map((o) => o.id), JSON.parse(full.data.settings).theme], [['own-a'], 'own-a']);

  for (const data of [null, 7, {}, { id: 'own-e', base: 'aero' }, { name: 'Không id', base: 'aero' }, { id: 'own-e', name: 'Đá', base: 'picture', picture: 'https://example.com/a.jpg' }]) {
    const p = loadProfile({ items: [{ type: 'theme', data }] });
    assert.deepEqual([p.sync().what.themeLost, p.data.themes], [true, undefined], JSON.stringify(data));
  }
});

test('profile: a backup brings the themes back; one from a version without them leaves those of the TV', () => {
  const from = loadProfile({ settings: { theme: 'own-b' }, themes: OWN.slice(0, 2) });
  from.CONFIG.defaults.theme = 'classic';
  from.Profile.publish();
  const config = from.net.state.config;
  assert.deepEqual(config.themes.map((o) => o.name), ['Biển', 'Rừng']);
  const to = loadProfile({ themes: OWN.slice(3), items: [{ type: 'restore', data: config }] });
  to.CONFIG.defaults.theme = 'classic';
  to.sync();
  assert.deepEqual([JSON.parse(to.data.themes), JSON.parse(to.data.settings).theme], [config.themes, 'own-b']);
  const old = loadProfile({ themes: OWN.slice(3), items: [{ type: 'restore', data: { settings: { wallpaper: 'mix' } } }] });
  old.sync();
  assert.deepEqual(JSON.parse(old.data.themes).map((o) => o.id), ['own-d']);
});

test('profile: a theme sent just before a backup does not take the place of the one in the backup; one sent after it does', () => {
  const backup = { type: 'restore', data: { settings: { theme: 'own-b' }, themes: OWN.slice(1, 2) } }, theme = { type: 'theme', data: OWN[0] };
  const run = (items) => {
    const p = loadProfile({ settings: { theme: 'aero' }, items });
    p.CONFIG.defaults.theme = 'classic';
    return { what: p.sync().what, stored: JSON.parse(p.data.settings).theme, live: p.Core.settings.theme, themes: p.CustomTheme.all().map((o) => o.id) };
  };
  const before = run([theme, backup]);
  assert.deepEqual([before.what.theme, before.what.restored, before.stored, before.live, before.themes], [undefined, true, 'own-b', 'own-b', ['own-b']]);
  const after = run([backup, theme]);
  assert.deepEqual([after.what.theme, after.stored, after.themes], ['own-a', 'own-a', ['own-b', 'own-a']]);
});

test('profile: a backup whose themes do not fit is said so, and those of the TV stay', () => {
  const p = loadProfile({ themes: OWN.slice(0, 1), items: [{ type: 'restore', data: { settings: { wallpaper: 'mix' }, themes: OWN } }] });
  p.net.full = 'themes';
  const r = p.sync();
  assert.deepEqual([r.what.restored, r.what.themesLeftOut, r.what.themeLost], [true, true, undefined]);
  assert.deepEqual([p.CustomTheme.all().map((o) => o.id), JSON.parse(p.data.settings).wallpaper], [['own-a'], 'mix']);
  // One that was lost before the backup came is of no interest after it.
  const q = loadProfile({ items: [{ type: 'theme', data: {} }, { type: 'restore', data: { settings: {}, themes: OWN } }] });
  assert.equal('themeLost' in q.sync().what, false);
  // Of two backups the last one counts: here one from a version without themes.
  const two = loadProfile({ items: [{ type: 'restore', data: { settings: {}, themes: OWN } }, { type: 'restore', data: { settings: {} } }] });
  two.net.full = 'themes';
  assert.equal('themesLeftOut' in two.sync().what, false);
  // The other way round it is the theme that did not fit, not the backup.
  const f = loadProfile({ items: [{ type: 'restore', data: { settings: {}, themes: OWN } }, { type: 'theme', data: { id: 'own-e', name: 'Năm', base: 'aero' } }] }).sync();
  assert.deepEqual([f.what.restored, f.what.themeLost, f.what.themesLeftOut], [true, true, undefined]);
});

test('profile: the page the service gets has customtheme.js and the stylesheets of the preview written into it', () => {
  const page = '<head><script src="../js/customtheme.js"></script>\n<link class="tv" rel="stylesheet" media="not all" href="../css/base.css"></head><script>1</script>';
  const p = loadProfile({ page });
  p.net.files = { 'js/customtheme.js': 'var a = "$& $1";', 'css/base.css': '#a { color: red; }' };
  p.Profile.publish();
  assert.equal(p.net.served, '<head><script>var a = "$& $1";</script>\n<style class="tv" media="not all">#a { color: red; }</style></head><script>1</script>');
  const gone = loadProfile({ page });                  // a file that cannot be read: its tag stays, and the page is served
  gone.net.files = { 'css/base.css': '' };
  gone.Profile.publish();
  assert.equal(gone.net.served, page);
  gone.net.files = p.net.files;                        // and is read again the next time, then no more
  gone.Profile.publish();
  assert.equal(gone.net.served, p.net.served);
  gone.net.files = {};
  gone.Profile.publish();
  assert.equal(gone.net.served, p.net.served);

  // And those are the tags the real page has; nothing written into it may end its script early.
  const fs = require('node:fs'), path = require('node:path'), app = path.join(__dirname, '..', 'app');
  const html = fs.readFileSync(path.join(app, 'service', 'setup.html'), 'utf8');
  const parts = [...html.matchAll(/(?:src|href)="\.\.\/([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(parts, ['js/customtheme.js', 'css/base.css', 'css/home.css', 'css/calendar.css', 'css/weather.css', 'css/drawer.css', 'css/themes.css']);
  for (const file of parts) assert.doesNotMatch(fs.readFileSync(path.join(app, file), 'utf8'), /<\/(script|style)/i, file);
  const whole = loadProfile({ page: html });
  whole.net.files = Object.fromEntries(parts.map((file) => [file, fs.readFileSync(path.join(app, file), 'utf8')]));
  whole.Profile.publish();
  assert.doesNotMatch(whole.net.served, /(?:src|href)="\.\.\//);
});

/** setupPhone with the themes: phone.file(id, text) chooses a file, phone.button(label) is the last one made with it. */
async function themePhone(themes, o) {
  const phone = await setupPhone({ version: '0.1.1', birthdays: BA, config: Object.assign({}, BACKUP, { themes }) }, Object.assign({ themes: true }, o));
  phone.file = async (id, text) => {
    phone.el(id).files = [{ name: 'biển.json', size: Buffer.byteLength(text), text }];
    phone.el(id).onchange();
    await phone.settle();
  };
  phone.type = (id, value) => { phone.el(id).value = value; const e = phone.el(id); (e.oninput || e.onchange).call(e); };
  phone.button = (label) => phone.made.filter((e) => e.textContent === label && e.onclick).pop();
  return phone;
}
const FILE = { app: 'ElegantFrame', type: 'theme', v: 1, name: 'Biển', base: 'tvos', colors: { ink: '#001122', iv: '#EAF6FF' }, tint: 0.5 };

test('setup.html: a chosen theme file is shown first; the TV gets it only with "Gửi lên TV"', async () => {
  const phone = await themePhone([]);
  await phone.file('themeFile', JSON.stringify(FILE));
  assert.equal(phone.el('editor').hidden, false);
  assert.equal(phone.el('status').textContent, 'Đang xem thử “Biển”, chưa gửi lên TV.');
  assert.deepEqual([phone.el('thName').value, phone.el('thBase').value, phone.el('thInk').value, phone.el('thTint').value], ['Biển', 'tvos', '#001122', 0.5]);
  const worn = phone.worn();
  assert.deepEqual([worn.attrs['data-theme'], worn.vars['--ink'], worn.vars['--iv']], ['tvos', '#001122', '#EAF6FF']);
  assert.deepEqual(phone.posts, [], 'nothing left the phone');

  phone.type('thGold', '#ffd060');                     // changed under the preview
  assert.equal(phone.worn().vars['--gold'], '#FFD060');
  assert.deepEqual(phone.posts, []);
  await phone.press('sendTheme');
  assert.equal(phone.posts.length, 1);
  const [url, sent] = phone.posts[0];
  assert.equal(url, '/api/theme');
  assert.match(sent.id, /^own-[a-z0-9]+$/);
  assert.deepEqual([sent.name, sent.base, sent.colors.gold, sent.tint], ['Biển', 'tvos', '#FFD060', 0.5]);
  assert.equal(phone.el('status').textContent, 'Đã gửi “Biển”. TV đổi sang chủ đề này sau vài giây.');

  phone.type('thCorner', 10);                          // and once more: the same theme
  await phone.press('sendTheme');
  assert.deepEqual([phone.posts[1][1].id, phone.posts[1][1].corner], [sent.id, 10]);
});

test('setup.html: a file that is no theme says so and opens nothing', async () => {
  const phone = await themePhone([]);
  phone.el('editor').hidden = true;
  const says = () => phone.el('themeMsg').textContent;
  for (const text of ['', 'not json', 'null', '[]', '{}', JSON.stringify({ app: 'ElegantFrame', config: BACKUP }), JSON.stringify(Object.assign({}, FILE, { base: 7 })), ' '.repeat(6000001)]) {
    await phone.file('themeFile', text);
    assert.equal(says(), 'File này không phải file chủ đề của ElegantFrame.', text.slice(0, 40));
  }
  await phone.file('themeFile', JSON.stringify(Object.assign({}, FILE, { base: 'neon' })));
  assert.equal(says(), 'Kiểu nền “neon” không có trong phiên bản này.');
  assert.deepEqual([phone.el('editor').hidden, phone.posts], [true, []]);
});

test('setup.html: what cannot be read, has no picture or no name cannot be sent', async () => {
  const phone = await themePhone([]);
  await phone.press('newTheme');
  assert.equal(phone.el('sendTheme').disabled, false);
  phone.type('thInk', '#f0f0f0');
  assert.equal(phone.el('sendTheme').disabled, true);
  assert.match(phone.el('status').textContent, /^Chữ phải sáng hơn/);
  phone.type('thInk', '#101010');
  phone.type('thName', '  ');
  assert.equal(phone.el('status').textContent, 'Đặt tên cho chủ đề rồi mới gửi được.');
  phone.type('thName', 'Đá');
  phone.type('thBase', 'picture');
  assert.equal(phone.el('status').textContent, 'Chọn một ảnh cho khung rồi mới gửi được.');
  await phone.press('sendTheme');
  assert.deepEqual(phone.posts, []);
  // A picture that is an address is not fetched, only refused.
  await phone.file('themeFile', JSON.stringify(Object.assign({}, FILE, { base: 'picture', picture: 'https://example.com/a.jpg' })));
  assert.match(phone.el('status').textContent, /^Không đọc được ảnh trong file/);
  assert.deepEqual(phone.images, []);
});

test('setup.html: a picture is made again on the phone, whatever the file holds', async () => {
  const phone = await themePhone([]);
  await phone.file('themeFile', JSON.stringify(Object.assign({}, FILE, { base: 'picture', picture: 'data:image/png;base64,iVBORw0KGgo=' })));
  assert.deepEqual(phone.images, ['data:image/png;base64,iVBORw0KGgo=']);
  await phone.press('sendTheme');
  assert.equal(phone.posts[0][1].picture, phone.jpeg);
});

test('setup.html: the same name asks before it replaces, a fifth theme is refused, a deleted one goes from the list', async () => {
  const no = await themePhone(OWN, { confirm: false });
  await no.file('themeFile', JSON.stringify(FILE));
  await no.press('sendTheme');
  assert.deepEqual([no.asked, no.posts], [['Trên TV đã có chủ đề “Biển”. Thay bằng bản này?'], []]);

  const phone = await themePhone(OWN);
  await phone.file('themeFile', JSON.stringify(FILE));
  await phone.press('sendTheme');
  assert.equal(phone.posts[0][1].id, 'own-a');
  await phone.file('themeFile', JSON.stringify(Object.assign({}, FILE, { name: 'Mới' })));
  await phone.press('sendTheme');
  assert.match(phone.el('status').textContent, /^TV đã có 4 chủ đề riêng/);
  assert.equal(phone.posts.length, 1);
  phone.button('Xóa').onclick();                       // the last in the list: Đêm
  await phone.settle();
  assert.deepEqual(phone.posts[1], ['/api/drop-theme', { id: 'own-d' }]);
  await phone.press('sendTheme');
  assert.equal(phone.posts[2][1].name, 'Mới');
});

test('setup.html: the theme file it downloads is one it opens again, without the id of this TV', async () => {
  const phone = await themePhone(OWN.slice(0, 1));
  phone.button('Tải về').onclick();
  assert.deepEqual(phone.downloads, ['elegantframe-theme-bien.json']);
  const file = JSON.parse(phone.blobs[0]);
  assert.deepEqual([file.app, file.type, file.v, file.name, file.base, file.colors.ink, 'id' in file], ['ElegantFrame', 'theme', 1, 'Biển', 'tvos', '#001122', false]);
  await phone.file('themeFile', phone.blobs[0]);
  assert.equal(phone.el('thName').value, 'Biển');
});

test('setup.html: the editor is a page of its own; "Đóng", Escape and the phone\'s Back close it, not the page', async () => {
  const phone = await themePhone(OWN.slice(0, 1));
  const isOpen = () => !phone.el('editor').hidden;
  assert.equal(isOpen(), false);
  await phone.press('newTheme');
  assert.deepEqual([isOpen(), phone.el('page').inert, phone.entries, phone.el('edTitle').textContent], [true, true, 1, 'Chủ đề mới']);
  await phone.press('closeTheme');
  assert.deepEqual([isOpen(), phone.el('page').inert, phone.entries], [false, false, 0]);

  phone.button('Sửa').onclick();
  assert.equal(phone.el('edTitle').textContent, 'Sửa chủ đề');
  assert.equal(phone.el('status').textContent, 'Đây là bản đang có trên TV. Bạn đổi gì cũng xem thử ở đây trước.');
  phone.listeners.keydown({ key: 'Escape' });
  assert.deepEqual([isOpen(), phone.entries], [false, 0]);
  phone.listeners.keydown({ key: 'Escape' });          // nothing open: nothing to go back from
  assert.equal(phone.entries, 0);
  assert.deepEqual(phone.asked, [], 'nothing was changed, so nothing is asked');

  // With changes it asks; "no" keeps the editor, also after the phone's Back.
  phone.button('Sửa').onclick();
  phone.type('thCorner', 3);
  assert.equal(phone.el('status').textContent, 'Đang xem thử thay đổi, chưa gửi lên TV.');
  phone.no = true;
  await phone.press('closeTheme');
  assert.deepEqual([isOpen(), phone.entries, phone.asked], [true, 1, ['Bỏ những thay đổi chưa gửi lên TV?']]);
  phone.entries--;
  phone.listeners.popstate({});
  assert.deepEqual([isOpen(), phone.entries, phone.asked.length], [true, 1, 2]);
  phone.no = false;
  phone.entries--;
  phone.listeners.popstate({});
  assert.deepEqual([isOpen(), phone.entries], [false, 0]);

  phone.button('Sửa').onclick();                       // sent: nothing left to lose
  assert.equal(phone.el('thCorner').value, 36, 'the change that was thrown away is gone');
  phone.type('thCorner', 3);
  await phone.press('sendTheme');
  await phone.press('closeTheme');
  assert.deepEqual([isOpen(), phone.asked.length], [false, 3]);
});

test('setup.html: a change while a theme is on its way does not let it be sent twice', async () => {
  const phone = await themePhone([]);
  let arrive;
  phone.slow = new Promise((resolve) => { arrive = resolve; });
  await phone.press('newTheme');
  await phone.press('sendTheme');
  assert.equal(phone.el('status').textContent, 'Đang gửi…');
  phone.type('thCorner', 12);
  assert.equal(phone.el('sendTheme').disabled, true);
  await phone.press('sendTheme');
  assert.equal(phone.posts.length, 1);
  arrive();
  await phone.settle();
  assert.equal(phone.el('sendTheme').disabled, false);
  await phone.press('sendTheme');                      // the change, to the same theme
  assert.deepEqual([phone.posts.length, phone.posts[1][1].id, phone.posts[1][1].corner], [2, phone.posts[0][1].id, 12]);

  phone.down = true;                                   // a send that fails can be tried again
  phone.type('thCorner', 14);
  await phone.press('sendTheme');
  assert.deepEqual([phone.el('status').className, phone.el('sendTheme').disabled], ['err', false]);
});

test('setup.html: another base brings its own look, but never undoes what was chosen', async () => {
  const phone = await themePhone([]), value = (id) => phone.el(id).value;
  await phone.press('newTheme');
  phone.type('thBase', 'aero');
  assert.deepEqual([value('thInk'), value('thTint'), value('thCorner')], ['#071626', 0.66, 14]);
  phone.type('thCorner', 30);
  phone.type('thBase', 'classic');
  assert.deepEqual([value('thInk'), value('thTint'), value('thCorner')], ['#0f0b08', 0.8, 30]);
  phone.type('thTint', 0.7);
  phone.type('thBase', 'aero');                        // each on its own: the colours are still those of the base
  assert.deepEqual([value('thInk'), value('thTint'), value('thCorner')], ['#071626', 0.7, 30]);
  phone.type('thBase', 'classic');
  phone.type('thInk', '#101820');
  phone.type('thBase', 'tvos');
  assert.deepEqual([value('thInk'), value('thIv'), value('thTint'), value('thCorner')], ['#101820', '#f7f0e4', 0.7, 30]);
});

test('setup.html: a picture that is read too late does not land on another theme', async () => {
  const phone = await themePhone([]);
  const pick = (name) => { phone.el('pictureFile').files = [{ name }]; phone.el('pictureFile').onchange(); };
  phone.hold = true;
  await phone.press('newTheme');
  phone.type('thBase', 'picture');
  pick('a.jpg');
  await phone.press('closeTheme');                     // closed before it was read
  phone.held.shift()();
  await phone.settle();
  assert.equal(phone.el('themeMsg').textContent, '');
  await phone.press('newTheme');
  phone.type('thBase', 'picture');
  assert.equal(phone.el('sendTheme').disabled, true, 'the new one has none');
  pick('b.jpg');
  phone.held.shift()();
  await phone.settle();
  assert.equal(phone.el('sendTheme').disabled, false);

  pick('c.jpg');                                       // nor does the news that one could not be read
  await phone.press('closeTheme');
  await phone.press('newTheme');
  phone.held.shift()(true);
  await phone.settle();
  assert.equal(phone.el('status').textContent, 'Đang xem thử “Chủ đề của tôi”, chưa gửi lên TV.');
  phone.type('thBase', 'picture');
  phone.type('thIv', '#FFFFFF');
  phone.el('thIv').onchange();
  assert.equal(phone.el('sendTheme').disabled, true, 'nor the picture of the one before, when the text is changed');
  pick('d.jpg');
  phone.held.shift()(true);
  await phone.settle();
  assert.deepEqual([phone.el('status').textContent, phone.el('status').className], ['Không đọc được ảnh d.jpg', 'err']);
});

test('setup.html: while a picture is being read the theme is not sent with the one before', async () => {
  const picture = 'data:image/jpeg;base64,' + Buffer.from([0xFF, 0xD8, 0xFF, 0xC0, 0, 17, 8, 1, 14, 1, 224, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1]).toString('base64');
  const phone = await themePhone([{ id: 'own-p', name: 'Đá', base: 'picture', picture }]);
  phone.hold = true;
  phone.button('Sửa').onclick();
  assert.equal(phone.el('sendTheme').disabled, false, 'its own is there already');
  phone.held.shift()();
  await phone.settle();
  phone.el('pictureFile').files = [{ name: 'a.jpg' }];
  phone.el('pictureFile').onchange();
  assert.deepEqual([phone.el('sendTheme').disabled, phone.el('saveTheme').disabled, phone.el('status').textContent], [true, true, 'Đang đọc ảnh…']);
  await phone.press('sendTheme');
  assert.equal(phone.posts.length, 0);
  phone.held.shift()();
  await phone.settle();
  assert.equal(phone.el('status').textContent, 'Đang xem thử thay đổi, chưa gửi lên TV.');
  await phone.press('sendTheme');
  assert.equal(phone.posts[0][1].picture, phone.jpeg);

  // The picture of a file is part of what was opened: closing it loses nothing.
  await phone.press('closeTheme');
  await phone.file('themeFile', JSON.stringify(Object.assign({}, FILE, { base: 'picture', picture })));
  assert.equal(phone.el('status').textContent, 'Đang đọc ảnh…');
  phone.held.shift()();
  await phone.settle();
  assert.equal(phone.el('sendTheme').disabled, false);
  await phone.press('closeTheme');
  assert.deepEqual([phone.el('editor').hidden, phone.asked], [true, []]);
});

test('setup.html: the editor stays open while a theme is on its way, and keeps it when it does not arrive', async () => {
  const phone = await themePhone([]), said = () => phone.el('status').textContent, isOpen = () => !phone.el('editor').hidden;
  let arrive;
  const send = async () => {
    await new Promise((resolve) => setTimeout(resolve, 3));   // a new id would be another one: they are made of the time
    phone.slow = new Promise((resolve) => { arrive = async () => { resolve(); await phone.settle(); }; });
    await phone.press('sendTheme');
  };
  const locked = async () => {
    assert.deepEqual([phone.el('closeTheme').disabled, said()], [true, 'Đang gửi…']);
    await phone.press('closeTheme');
    phone.listeners.keydown({ key: 'Escape' });
    phone.entries--;
    phone.listeners.popstate({});                      // the phone's Back
    await phone.press('newTheme');
    assert.deepEqual([isOpen(), phone.entries, phone.el('thName').value, phone.asked], [true, 1, 'Một', []]);
  };
  await phone.press('newTheme');
  phone.type('thName', 'Một');
  phone.down = true;
  await send();
  await locked();
  await arrive();
  assert.deepEqual([said(), phone.el('status').className, phone.el('closeTheme').disabled, phone.el('sendTheme').disabled], ['Mất mạng', 'err', false, false]);
  assert.equal(phone.el('edTitle').textContent, 'Chủ đề mới', 'it is not on the TV');
  phone.type('thBase', 'aero');                        // the draft is as it was: nothing in it was chosen yet
  assert.equal(phone.el('thInk').value, '#071626');

  phone.down = false;                                  // no answer at all: given up, and sent again as the same theme
  await send();
  await locked();
  assert.equal(phone.signal.aborted, false);
  phone.timers.pop()();
  await phone.settle();
  assert.match(said(), /^TV không trả lời\./);
  assert.equal(phone.signal.aborted, true, 'called off: it must not arrive after the next one');
  assert.deepEqual([phone.el('closeTheme').disabled, phone.el('sendTheme').disabled], [false, false]);
  await arrive();
  assert.match(said(), /^TV không trả lời\./, 'an answer that comes too late changes nothing');
  await send();
  phone.type('thCorner', 5);                           // changed after it was sent: that is not on the TV
  await locked();
  await arrive();
  assert.deepEqual([said(), phone.el('edTitle').textContent], ['Đã gửi “Một”. TV đổi sang chủ đề này sau vài giây.', 'Sửa chủ đề']);
  assert.equal(new Set(phone.posts.map((post) => post[1].id)).size, 1);
  phone.timers.pop()();                                // its time is up long after the answer
  await phone.settle();
  assert.match(said(), /^Đã gửi/);
  await phone.press('closeTheme');
  assert.deepEqual([isOpen(), phone.asked.length], [false, 1]);
});

test('setup.html: sent again after a failure, a theme is still asked about by its name and counted', async () => {
  const phone = await themePhone(OWN.slice(0, 1)), sent = () => phone.posts.map((post) => [post[1].id, post[1].name]);
  await phone.press('newTheme');
  phone.type('thName', 'Biển');
  phone.down = true;
  await phone.press('sendTheme');                      // in the place of the one on the TV, but it does not arrive
  assert.deepEqual([phone.asked.length, sent()], [1, [['own-a', 'Biển']]]);
  await phone.press('sendTheme');
  assert.equal(phone.asked.length, 2, 'the same again: asked again');
  phone.type('thName', 'Rừng');
  await phone.press('sendTheme');
  const id = phone.posts[2][1].id;
  assert.notEqual(id, 'own-a', 'under another name it is another theme');
  assert.equal(phone.asked.length, 2);

  phone.type('thName', 'Biển');                        // it has an id by now, which the TV does not know: still asked
  phone.no = true;
  await phone.press('sendTheme');
  assert.deepEqual([phone.asked.length, phone.posts.length], [3, 3]);
  phone.no = phone.down = false;
  await phone.press('sendTheme');
  assert.deepEqual([sent().pop(), phone.el('edTitle').textContent], [['own-a', 'Biển'], 'Sửa chủ đề']);
  phone.type('thName', 'Sóng');                        // now it is the one on the TV: renamed, and nothing to ask
  await phone.press('sendTheme');
  assert.deepEqual([sent().pop(), phone.asked.length], [['own-a', 'Sóng'], 4]);

  // The TV fills up between two attempts: the theme that did not arrive has no place there.
  const full = await themePhone(OWN.slice(0, 3));
  await full.press('newTheme');
  full.down = true;
  await full.press('sendTheme');
  full.down = false;
  full.state.config.themes.push(OWN[3]);
  await full.press('sendTheme');
  assert.deepEqual([full.posts.length, full.el('status').textContent], [1, 'TV đã có 4 chủ đề riêng. Xóa bớt một chủ đề rồi gửi lại.']);
});

test('setup.html: closed, the editor gives the focus back; one entry in the history, and none after a reload', async () => {
  const phone = await themePhone(OWN.slice(0, 1)), change = phone.button('Sửa');
  change.focus();
  change.onclick();
  assert.equal(phone.focused, phone.el('editor'));
  await phone.press('closeTheme');
  assert.equal(phone.focused, change);
  change.onclick();
  phone.gone = change;                                 // the list was drawn again meanwhile
  await phone.press('closeTheme');
  assert.equal(phone.focused, phone.el('newTheme'));

  await phone.press('newTheme');
  await phone.file('themeFile', JSON.stringify(FILE));  // in the place of the one that is open
  assert.equal(phone.entries, 1);

  const again = await themePhone([], { entry: { editor: true } });
  assert.deepEqual([again.entries, again.el('editor').hidden], [-1, true], 'the entry of the editor that is gone is left');
});

test('setup.html: the preview has Lịch, Trang chủ and Thời tiết; the days of its month are right', async () => {
  const phone = await themePhone([]), Lunar = require('../app/js/lunar.js');
  await phone.press('newTheme');
  const shown = () => [phone.part('track')['data-page']].concat(['pageCal', 'pageHome', 'pageWx'].filter((id) => phone.part(id).className === 'page on'),
    ['sceneCal', 'sceneHome', 'sceneWx'].filter((id) => phone.el(id).className === 'on'));
  assert.deepEqual(shown(), ['home', 'pageHome', 'sceneHome']);
  await phone.press('sceneCal');
  assert.deepEqual(shown(), ['cal', 'pageCal', 'sceneCal']);
  await phone.press('sceneWx');
  assert.deepEqual(shown(), ['wx', 'pageWx', 'sceneWx']);

  const cells = Array.from(phone.stages[0].matchAll(/<div class="cell([^"]*)"><b>(\d+)<\/b><i>([^<]+)<\/i>/g));
  assert.equal(cells.length, 42);
  cells.forEach((cell, i) => {
    const d = new Date(2026, 10, 30 + i), l = Lunar.fromSolar(d.getDate(), d.getMonth() + 1, d.getFullYear());
    const lunar = l.day === 1 ? '1/' + l.month : l.day === 15 ? 'Rằm' : String(l.day);
    assert.deepEqual([+cell[2], cell[3], /\bout\b/.test(cell[1]), /\bwe\b/.test(cell[1])],
      [d.getDate(), lunar, d.getMonth() !== 11, d.getDay() % 6 === 0], d.toDateString());
  });
  assert.match(cells[25][1], /today sel/);
});

test('setup.html: opened again in another language, the preview speaks it too', async () => {
  const phone = await themePhone([]);
  await phone.press('newTheme');
  await phone.press('closeTheme');
  await phone.press('newTheme');
  assert.equal(phone.stages.length, 1, 'the same language: the same preview');
  await phone.press('closeTheme');
  phone.el('lang').onclick({ preventDefault() {} });
  await phone.press('newTheme');
  assert.equal(phone.stages.length, 2);
  assert.match(phone.stages[0], /Trang chủ/);
  assert.doesNotMatch(phone.stages[1], /Trang chủ/);
  assert.equal(phone.el('edTitle').textContent, 'New theme');
});

test('setup.html: the picture of a theme on the TV is made again for a darker text, and only then', async () => {
  const picture = 'data:image/jpeg;base64,' + Buffer.from([0xFF, 0xD8, 0xFF, 0xC0, 0, 17, 8, 1, 14, 1, 224, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1]).toString('base64');
  const p = await themePhone([{ id: 'own-p', name: 'Đá', base: 'picture', colors: { iv: '#F0F0F0' }, picture }]);
  const sent = async () => { await p.press('sendTheme'); return p.posts[p.posts.length - 1][1].picture; };
  p.button('Sửa').onclick();
  await p.settle();
  assert.equal(await sent(), picture, 'untouched');
  const text = (colour) => { p.type('thIv', colour); p.el('thIv').onchange(); };
  text('#FFFFFF');
  assert.equal(await sent(), picture, 'lighter text reads on it as it is');
  text('#B0B0B0');
  assert.equal(await sent(), p.jpeg, 'made again');
  text('#F0F0F0');
  assert.equal(await sent(), picture, 'and back');
});

test('setup.html: the field for the name takes no more than the TV shows, and says how much is left', async () => {
  const phone = await themePhone([]);
  await phone.press('newTheme');
  assert.deepEqual([phone.el('thName').maxLength, phone.el('thCount').textContent], [15, '14/15']);
  phone.type('thName', 'Đá');
  assert.equal(phone.el('thCount').textContent, '2/15');
  await phone.file('themeFile', JSON.stringify(Object.assign({}, FILE, { name: 'Phòng khách mùa hè năm nay' })));
  assert.equal(phone.el('thName').value, 'Phòng khách mùa');
});

test('setup.html: without customtheme.js in it the page has no themes, and all the rest', async () => {
  const phone = await setupPhone({ birthdays: BA, config: BACKUP });
  assert.equal(phone.el('themes').hidden, true);
  assert.equal(phone.rows.length, 1);
});

// ---- web sites -------------------------------------------------------------------------------------------

test('profile: the sites a phone sends are checked, dated when they are new, and laid over CONFIG', () => {
  const p = loadProfile({ stored: { photos: [], sites: [{ name: 'Cũ', url: 'https://old.vn/', added: 1600000000000 }] }, items: [{ type: 'profile', data: { sites: [
    { name: 'Tên mới', url: 'https://old.vn/' }, { name: ' VnExpress ', url: 'https://vnexpress.net/' }, { name: 'Lần nữa', url: 'https://vnexpress.net/' },
    { name: '', url: 'https://a.vn/' }, { name: 'x', url: 'javascript:alert(1)' }, { name: 'x', url: 'file:///etc' }, { name: 'x', url: 'https://' },
    { name: 'x', url: 'https://a.vn/ b' }, { name: 'x', url: 'https://a.vn/' + 'x'.repeat(400) }, { name: 'x' }, null, 5] } }] });
  const r = p.sync();
  assert.deepEqual([r.got, r.what.sites, r.what.birthdays], [['trang web'], true, false]);
  const kept = p.profile().sites;
  assert.deepEqual(kept.map((s) => [s.name, s.url]), [['Tên mới', 'https://old.vn/'], ['VnExpress', 'https://vnexpress.net/']]);
  assert.equal(kept[0].added, 1600000000000);
  assert.ok(Math.abs(kept[1].added - Date.now()) < 60000);
  assert.deepEqual(p.plain(p.CONFIG.sites), kept);
  assert.deepEqual(p.net.state.sites, kept);

  p.net.inbox = { items: [{ type: 'profile', data: { birthdays: [] } }] };
  p.sync();
  assert.equal(p.profile().sites.length, 2, 'what is not sent stays');
  p.net.inbox = { items: [{ type: 'profile', data: { sites: [] } }] };
  p.sync();
  assert.deepEqual(p.plain(p.CONFIG.sites), []);
  p.net.inbox = { items: [{ type: 'profile', data: { sites: Array.from({ length: 25 }, (x, i) => ({ name: 'n', url: 'https://a.vn/' + i })) } }] };
  p.sync();
  assert.equal(p.CONFIG.sites.length, 20);
});

test('profile: a backup brings its sites; one from before there were sites leaves those of the TV', () => {
  const mine = [{ name: 'Của TV', url: 'https://tv.vn/', added: 1600000000000 }], old = Object.assign({}, BACKUP);
  delete old.sites;
  for (const [data, sites] of [[BACKUP, BACKUP.sites], [old, mine], [Object.assign({}, BACKUP, { sites: [] }), []]]) {
    const p = loadProfile({ stored: { photos: [], sites: mine }, items: [{ type: 'restore', data }] });
    p.sync();
    assert.deepEqual(p.profile().sites, sites);
  }
});

test('setup.html: web sites are sent as whole addresses; a wrong one is named, and nothing is sent', async () => {
  const phone = await setupPhone({ birthdays: BA, sites: BACKUP.sites, config: BACKUP });
  const row = (i, name, url) => { phone.sites[i].querySelector('.n').value = name; phone.sites[i].querySelector('.u').value = url; };
  const says = () => phone.el('siteMsg').textContent;
  assert.equal(phone.sites.length, 1);
  assert.equal(phone.sites[0].querySelector('.u').value, 'https://vnexpress.net/');
  for (let i = 0; i < 5; i++) await phone.press('addSite');
  row(1, '', 'www.bbc.com/vietnamese');
  row(2, 'Nhà', '192.168.1.5:8123');
  row(3, 'Nas', 'nas.local');
  row(4, 'Sai', 'ftp://a.vn');
  await phone.press('saveSites');
  assert.deepEqual([says(), phone.posts.length], ['Địa chỉ này không đúng: ftp://a.vn', 0]);
  for (const bad of ['javascript:alert(1)', 'abc', 'a b.vn', '']) {
    row(4, 'Sai', bad);
    await phone.press('saveSites');
    assert.equal(phone.posts.length, 0, bad);
  }
  row(4, '', '');
  await phone.press('saveSites');
  assert.deepEqual(phone.posts, [['/api/profile', { sites: [{ name: 'VnExpress', url: 'https://vnexpress.net/' }, { name: 'bbc.com', url: 'https://www.bbc.com/vietnamese' },
    { name: 'Nhà', url: 'http://192.168.1.5:8123/' }, { name: 'Nas', url: 'http://nas.local/' }] }]]);
  assert.equal(phone.sites.length, 4, 'the empty rows are gone');
  assert.match(says(), /^Đã gửi/);
});

test('profile: a site whose address was changed on the phone is the same site: its date, and its place on Home', () => {
  const A = 'https://a.vn/', B = 'https://b.vn/', C = 'https://c.vn/', web = (u) => 'web:' + u;
  const two = [{ name: 'A', url: A, added: 1600000000000 }, { name: 'B', url: B, added: 1610000000000 }];
  const run = (sent, home) => {
    const p = loadProfile({ stored: { photos: [], sites: two }, home, items: [{ type: 'profile', data: { sites: sent } }] });
    p.sync();
    return [p.profile().sites.map((s) => [s.url, s.added]), p.data.home && JSON.parse(p.data.home)];
  };
  const home = ['app.one', web(A), web(B)];
  assert.deepEqual(run([{ name: 'A', url: C, was: A }, { name: 'B', url: B }], home),
    [[[C, 1600000000000], [B, 1610000000000]], ['app.one', web(C), web(B)]]);
  assert.deepEqual(run([{ name: 'A', url: B, was: A }, { name: 'B', url: A, was: B }], home),      // swapped
    [[[B, 1600000000000], [A, 1610000000000]], ['app.one', web(B), web(A)]]);
  assert.deepEqual(run([{ name: 'A', url: B, was: A }], home),                                     // B taken away, A is there now
    [[[B, 1600000000000]], ['app.one', web(B)]]);
  assert.equal(run([{ name: 'A', url: C, was: A }], undefined)[1], undefined, 'the default row stays the default one');
  const other = run([{ name: 'A', url: C, was: 'https://never.vn/' }], home);                      // the TV has no such site
  assert.ok(Math.abs(other[0][0][1] - Date.now()) < 60000);
  assert.deepEqual(other[1], home);
});

test('profile: the backup of a TV on which no sites were set says so, and takes none away elsewhere', () => {
  const from = loadProfile({ stored: { photos: [] } });
  from.Profile.publish();
  assert.equal(from.net.state.config.sites, null);
  const mine = [{ name: 'Của TV', url: 'https://tv.vn/', added: 1600000000000 }];
  const to = loadProfile({ stored: { photos: [], sites: mine }, items: [{ type: 'restore', data: from.net.state.config }] });
  to.sync();
  assert.deepEqual(to.profile().sites, mine);
});

const typeSite = (phone, i, name, url) => { phone.sites[i].querySelector('.n').value = name; phone.sites[i].querySelector('.u').value = url; };
const siteRows = (phone) => phone.sites.map((r) => [r.querySelector('.n').value, r.querySelector('.u').value]);

test('setup.html: a changed address is sent with the one it had', async () => {
  const phone = await setupPhone({ birthdays: BA, sites: BACKUP.sites, config: BACKUP });
  const save = async (url) => { typeSite(phone, 0, 'Báo', url); await phone.press('saveSites'); return phone.posts.pop()[1].sites; };
  assert.deepEqual(await save('tuoitre.vn'), [{ name: 'Báo', url: 'https://tuoitre.vn/', was: 'https://vnexpress.net/' }]);
  assert.deepEqual(await save('tuoitre.vn'), [{ name: 'Báo', url: 'https://tuoitre.vn/' }]);
  assert.deepEqual(await save('thanhnien.vn'), [{ name: 'Báo', url: 'https://thanhnien.vn/', was: 'https://tuoitre.vn/' }]);
});

test('setup.html: what is typed while the sites are being sent stays, and so does everything when sending fails', async () => {
  const phone = await setupPhone({ birthdays: BA, sites: [], config: BACKUP });
  for (let i = 0; i < 3; i++) await phone.press('addSite');
  typeSite(phone, 0, '', 'a.vn');
  typeSite(phone, 1, 'B', 'b.vn');
  let arrive;
  phone.slow = new Promise((r) => { arrive = r; });
  await phone.press('saveSites');
  typeSite(phone, 1, 'B mới', 'b.vn');
  await phone.press('addSite');
  typeSite(phone, 3, 'C', 'c.vn');
  arrive();
  await phone.settle();
  assert.deepEqual(siteRows(phone), [['a.vn', 'https://a.vn/'], ['B mới', 'b.vn'], ['C', 'c.vn']]);
  phone.down = true;
  await phone.press('addSite');
  await phone.press('saveSites');
  assert.deepEqual([phone.el('siteMsg').className, phone.sites.length], ['err', 4]);
});

test('setup.html: a lone name needs its http://, and what the TV would drop is said here', async () => {
  const phone = await setupPhone({ birthdays: BA, sites: [], config: BACKUP });
  const says = async () => { await phone.press('saveSites'); return phone.el('siteMsg').textContent; };
  await phone.press('addSite');
  typeSite(phone, 0, 'Nas', 'nas');
  assert.equal(await says(), 'Địa chỉ này không đúng: nas');
  typeSite(phone, 0, 'Nas', 'http://nas/');
  assert.match(await says(), /^Đã gửi/);
  assert.deepEqual(phone.posts.pop()[1].sites, [{ name: 'Nas', url: 'http://nas/' }]);

  typeSite(phone, 0, 'Dài', 'a.vn/' + 'x'.repeat(400));
  assert.equal(await says(), 'Địa chỉ dài quá 400 ký tự: Dài');
  await phone.press('addSite');
  typeSite(phone, 0, 'Một', 'a.vn');
  typeSite(phone, 1, 'Hai', 'https://A.vn/');
  assert.equal(await says(), 'Địa chỉ này có hai lần: https://a.vn/');
  for (let i = 2; i < 21; i++) await phone.press('addSite');
  for (let i = 0; i < 21; i++) typeSite(phone, i, '', 'a.vn/' + i);
  assert.equal(await says(), 'Nhiều nhất 20 trang web.');
  assert.deepEqual(phone.posts, []);
  phone.sites[20].remove();
  assert.match(await says(), /^Đã gửi/);
  assert.equal(phone.posts[0][1].sites.length, 20);
});

test('setup.html: more birthdays than the TV keeps are not sent', async () => {
  const phone = await setupPhone({ birthdays: Array.from({ length: 30 }, (x, i) => ({ name: 'n' + i, day: 1, month: 1, lunar: false })), config: BACKUP });
  await phone.press('addBday');
  for (const [q, v] of [['.n', 'Mẹ'], ['.d', 4], ['.m', 1]]) phone.rows[30].querySelector(q).value = v;
  await phone.press('saveBdays');
  assert.deepEqual([phone.posts, phone.el('bdayMsg').className, phone.el('bdayMsg').textContent], [[], 'err', 'Nhiều nhất 30 sinh nhật.']);
  phone.rows[30].remove();
  await phone.press('saveBdays');
  assert.equal(phone.posts[0][1].birthdays.length, 30);
});

test('setup.html: a restore fills in the sites of the file, and says first when it takes those of the TV away', async () => {
  const file = (sites) => JSON.stringify({ app: 'ElegantFrame', config: Object.assign({}, BACKUP, { sites }) });
  const phone = await setupPhone({ birthdays: BA, sites: [{ name: 'A', url: 'https://a.vn/' }, { name: 'B', url: 'https://b.vn/' }], config: BACKUP });
  await phone.pick(file(null));                                      // from a TV that never had any: these stay
  assert.match(phone.asked.pop(), /^Thay toàn bộ/);
  assert.deepEqual(siteRows(phone), [['A', 'https://a.vn/'], ['B', 'https://b.vn/']]);
  await phone.pick(file(BACKUP.sites));
  assert.match(phone.asked.pop(), /^Thay toàn bộ/);
  assert.deepEqual(siteRows(phone), [['VnExpress', 'https://vnexpress.net/']]);
  await phone.pick(file([]));
  assert.match(phone.asked.pop(), /^File này không có trang web\. 1 trang web đang có trên TV sẽ bị xóa\.\n\nThay toàn bộ/);
  assert.deepEqual(siteRows(phone), []);
});

test('setup.html: the other language reaches the lines that are there, and what was said last goes', async () => {
  const phone = await setupPhone({ location: DALAT, birthdays: BA, sites: BACKUP.sites, config: BACKUP });
  const shown = () => [phone.rows[0].querySelector('.d').placeholder, phone.sites[0].querySelector('.n').placeholder, phone.sites[0].querySelector('button').title];
  assert.deepEqual(shown(), ['Ngày', 'Tên', 'Bỏ']);
  typeSite(phone, 0, 'Đang gõ', 'abc');
  await phone.press('saveSites');
  assert.equal(phone.el('siteMsg').className, 'err');
  phone.el('lang').onclick({ preventDefault() {} });
  assert.deepEqual(shown(), ['Day', 'Name', 'Remove']);
  assert.deepEqual([phone.el('siteMsg').className, phone.el('siteMsg').textContent], ['', '']);
  assert.deepEqual(siteRows(phone), [['Đang gõ', 'abc']]);
});

test('settings: sites that arrive are named', (t) => {
  const s = boot(t);
  arrives(s, { sites: true });
  s.Settings.syncProfile();
  assert.deepEqual(s.calls.toast, ['Đã nhận: trang web']);
});
