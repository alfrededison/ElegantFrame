'use strict';
// Launcher: which apps are on the Home row and how the drawer is sorted, where the arrows lead in the
// drawer, the OK press that opens on release or arranges when held, and the module itself (dock row, drawer, pick
// mode, arrange mode, colour keys, reset) on a small stand-in for the DOM, with Platform, Icons and the clock replaced.
const test = require('node:test');
const assert = require('node:assert/strict');

// ---- stand-ins ---------------------------------------------------------------------------------

function fakeDocument() {
  const byId = {};
  function element(tag) {
    const node = { tagName: tag, id: '', className: '', children: [], parentNode: null, style: {}, html: '', text: '' };
    const names = () => node.className.split(/\s+/).filter(Boolean);
    node.classList = {
      contains: (c) => names().indexOf(c) !== -1,
      add: (c) => { if (names().indexOf(c) === -1) node.className = names().concat(c).join(' '); },
      remove: (c) => { node.className = names().filter((x) => x !== c).join(' '); }
    };
    node.insertBefore = (child, before) => {
      if (child.parentNode) child.parentNode.removeChild(child);
      const at = before ? node.children.indexOf(before) : -1;
      if (at === -1) node.children.push(child); else node.children.splice(at, 0, child);
      child.parentNode = node;
      return child;
    };
    node.appendChild = (child) => node.insertBefore(child, null);
    node.removeChild = (child) => { node.children.splice(node.children.indexOf(child), 1); child.parentNode = null; return child; };
    Object.defineProperty(node, 'firstChild', { get: () => node.children[0] || null });
    Object.defineProperty(node, 'offsetWidth', { get: () => 0 });
    Object.defineProperty(node, 'textContent', {
      get: () => node.text + node.children.map((c) => c.textContent).join(''),
      set(v) { node.children.slice().forEach((c) => node.removeChild(c)); node.text = String(v); }
    });
    Object.defineProperty(node, 'innerHTML', { get: () => node.html, set(v) { node.html = String(v); } });
    return node;
  }
  const doc = { createElement: element, getElementById: (id) => byId[id] || null, body: element('body') };
  ['dock', 'drawer', 'toast'].forEach((id) => { byId[id] = element('div'); byId[id].id = id; });
  return doc;
}

/** Every element under `root` (not root itself) that has class `cls`, in document order. */
function all(root, cls) {
  let out = [];
  root.children.forEach((c) => {
    if (c.classList.contains(cls)) out.push(c);
    out = out.concat(all(c, cls));
  });
  return out;
}

const app = (id, title, uses, storeId) => ({ id, title, uses: uses || 0, storeId: storeId || '', icon: '' });
/** An app with the date the TV reports for it (epoch ms; undefined = Platform said nothing). */
const dated = (id, title, installedAt) => Object.assign(app(id, title), { installedAt });
const DAY = 86400000;
/** n apps "a0 App 00" … that keep this order by themselves (falling `uses`). */
const many = (n) => Array.from({ length: n }, (x, i) => app('a' + i, 'App ' + String(i).padStart(2, '0'), 1000 - i, 's' + i));

function tr(text) { const a = arguments; return text.replace(/\{(\d)\}/g, (m, i) => a[+i + 1]); }

/** A fresh Core + Launcher on a fake page. o: config, settings, stored (localStorage content), inputs, tv. */
function boot(t, o) {
  o = o || {};
  if (t) t.mock.timers.enable({ apis: ['setTimeout'] });
  const data = {};
  Object.keys(o.stored || {}).forEach((k) => { data[k] = JSON.stringify(o.stored[k]); });
  const calls = { known: [], launch: [], input: [], tv: [], exit: [], apps: [], mounts: [], listInputs: 0, listApps: 0, sites: [] };
  let answer = null;
  global.document = fakeDocument();
  const look = { size: '' };                              // --dkSize as the theme has it
  global.getComputedStyle = (el) => ({ getPropertyValue: (name) => (el.id === 'dock' && name === '--dkSize' ? look.size : '') });
  global.T = tr;
  global.CONFIG = Object.assign({ dock: [], hidden: [], hiddenIds: [], inputNames: {}, defaults: { returnHome: true, drawerSort: 'name' } }, o.config);
  global.Platform = {
    isTV: !!o.tv,
    store: {
      get: (key, fallback) => (key in data ? JSON.parse(data[key]) : fallback),
      set: (key, value) => { data[key] = JSON.stringify(value); }
    },
    listApps(cb) { answer = cb; calls.listApps++; },
    onAppsChanged(cb) { calls.appsChanged = cb; },
    openSite(url, onError, returnHome) { calls.sites.push({ url, returnHome }); if (o.refuse) onError(new Error('refused')); },
    setKnownApps(list) { calls.known.push(list); },
    launch(id, onError, ids, returnHome) { calls.launch.push({ id, ids, returnHome }); if (o.refuse) onError(new Error('refused')); },
    listInputs(cb) { calls.listInputs++; cb(o.inputs || [{ label: 'HDMI 1', connected: true, source: 'h1' }, { label: 'HDMI 2', connected: false, source: 'h2' }]); },
    setInput(input, onError, returnHome) { calls.input.push({ label: input.label, returnHome }); if (o.refuse) onError(new Error('refused')); },
    watchTv(onError, returnHome) { calls.tv.push({ returnHome }); if (o.refuse) onError(new Error('refused')); }
  };
  global.Icons = { mount(el, a, size) { calls.mounts.push(a.id + '@' + size); }, ownStoreId: (a) => 'store-of-' + a.id };
  delete require.cache[require.resolve('../app/js/core.js')];
  delete require.cache[require.resolve('../app/js/launcher.js')];
  const { Core } = require('../app/js/core.js');
  global.Core = Core;
  Object.assign(Core.settings, o.settings);
  const { Launcher } = require('../app/js/launcher.js');
  Core.on('apps', (list) => calls.apps.push(list));
  Launcher.init({ onExit: (dir) => calls.exit.push(dir) });

  const doc = global.document, dock = doc.getElementById('dock'), drawer = doc.getElementById('drawer');
  const nameOf = (icon) => icon.parentNode.children[1].textContent;
  const h = {
    Launcher, Core, calls, data, doc, dock, drawer, look,
    /** The TV answers Platform.listApps. */
    answer(list, cached) { answer(list, !!cached); },
    /** Launcher.load() and the TV's answer, then the idle time in which the drawer is built. */
    load(list) { Launcher.load(); answer(list, false); if (t) t.mock.timers.tick(5); },
    key(action, phase) { return Launcher.key(action, phase || 'down'); },
    /** A whole press: down, then up. */
    tap(action) { const used = Launcher.key(action, 'down'); Launcher.key(action, 'up'); return used; },
    dockNames: () => all(dock, 'dkTile').map((tile) => tile.children[1].textContent),
    gridNames: () => all(drawer, 'drApp').map((tile) => tile.children[1].textContent),
    inputNames: () => all(drawer, 'drIn').map((card) => all(card, 'drInName')[0].textContent),
    /** Name of the dock tile that carries .focused, or null. */
    rowFocus() { const f = all(dock, 'focused'); assert.ok(f.length <= 1); return f.length ? nameOf(f[0]) : null; },
    /** What carries .focused in the drawer: an app's name, or 'input:<name>'. */
    drawerFocus() {
      const f = all(drawer, 'focused');
      assert.ok(f.length <= 1);
      if (!f.length) return null;
      return f[0].classList.contains('drIn') ? 'input:' + all(f[0], 'drInName')[0].textContent : nameOf(f[0]);
    },
    toast: () => (doc.getElementById('toast').classList.contains('shown') ? doc.getElementById('toast').textContent : null),
    /** The stored Home row (ids), or null when nothing was ever stored. */
    home: () => (data.home ? JSON.parse(data.home) : null),
    /** Names of the drawer apps that carry the "on Home" badge, in grid order. */
    picked: () => all(drawer, 'drPicked').map((tile) => tile.children[1].textContent),
    count: () => all(drawer, 'drCount')[0].textContent,
    title: () => all(drawer, 'drTitle')[0].textContent,
    /** The legends as text: "red Chọn cho Trang chủ|yellow Xếp: Theo tên|[OK] Thêm / bỏ". */
    drawerKeys: () => legendText(all(drawer, 'drLegend')[0].innerHTML),
    rowKeys: () => legendText(all(dock, 'dkKeys')[0].innerHTML),
    /** OK kept down for `ms`, then released. */
    hold(ms) { Launcher.key('ok', 'down'); t.mock.timers.tick(ms); Launcher.key('ok', 'repeat'); Launcher.key('ok', 'up'); }
  };
  return h;
}

/** What Core.legend built, as text: a colour key by its name, another key by its cap in brackets. */
function legendText(html) {
  return html.replace(/<span class="lg(?: lg(\w+))?">/g, (m, c) => (c ? c.toLowerCase() + ' ' : ''))
    .replace(/<b class="lgCap">(.*?)<\/b>/g, '[$1] ').replace(/<i><\/i>/g, '').replace(/<\/span>/g, '|')
    .replace(/<[^>]+>/g, '').replace(/\|$/, '');
}

/** The pure functions, from a Launcher that never sees a page. */
const L = boot(null).Launcher;

// ---- which apps, in which order ------------------------------------------------------------------

test('launcher: CONFIG.hidden takes out by the start of the name (accents ignored) or by id, CONFIG.hiddenIds by store id or id', () => {
  const list = [app('a.1', 'E-Manual'), app('a.2', 'Trò chơi Bé'), app('a.3', 'Bé học'), app('a.4', 'Manual e-reader'), app('game.id', 'Something'),
    app('a.6', 'VTVGo', 0, '3202106023989'), app('3202106023989', 'Old'), app('a.8', 'YouTube', 0, '111')];
  const out = L.candidates(list, { hidden: ['e-manual', 'tro choi', 'GAME.ID'], hiddenIds: ['3202106023989'] });
  assert.deepEqual(out.map((a) => a.id), ['a.3', 'a.4', 'a.8']);
});

test('launcher: an entry without an id, or an id listed twice, is not a tile', () => {
  const out = L.candidates([app('a', 'A'), null, { title: 'No id' }, { id: 7, title: 'Number' }, app('a', 'A again'), app('b', 'B')], {});
  assert.deepEqual(out.map((a) => a.title), ['A', 'B']);
  assert.deepEqual(L.candidates(null, null), []);
});

test('launcher: without a dock the default order is most used first, then by name', () => {
  const out = L.defaultOrder([app('1', 'Zing', 5), app('2', 'beta', 0), app('3', 'Alpha', 0), app('4', 'YouTube', 900), app('5', 'Netflix', 900)], {});
  assert.deepEqual(out.map((a) => a.title), ['Netflix', 'YouTube', 'Zing', 'Alpha', 'beta']);
  assert.deepEqual(L.defaultOrder(null, null), []);
});

test('launcher: CONFIG.dock comes first: by id, else the first name that contains a match; the rest follow by use', () => {
  const dock = [{ match: ['vtvgo'], id: 'new.vtv' }, { match: ['youtube'] }, { match: ['netflix'] }, { match: ['vieon'] }];
  const list = [app('yt', 'YouTube', 2000), app('nf', 'Netflix', 1000), app('old.vtv', 'VTVGo cũ', 50), app('new.vtv', 'Truyền hình số', 20),
    app('pv', 'Prime Video', 400), app('yk', 'YouTube Kids', 1)];
  const out = L.defaultOrder(list, { dock });
  // The id wins over an earlier app whose name matches; "vieon" is not installed and leaves no gap.
  assert.deepEqual(out.map((a) => a.id), ['new.vtv', 'yt', 'nf', 'pv', 'old.vtv', 'yk']);
});

test('launcher: a slot whose id is not installed falls back to the name; an app fills one slot only', () => {
  const dock = [{ match: ['youtube'], id: 'gone.id' }, { match: ['youtube'] }, { match: ['tube'] }];
  const out = L.defaultOrder([app('k', 'YouTube Kids', 1), app('y', 'YouTube', 9), app('t', 'TizenTube', 5)], { dock });
  assert.deepEqual(out.map((a) => a.id), ['k', 'y', 't']);
});

test('launcher: a slot title renames the tile, never the app Platform handed over', () => {
  const list = [app('y', 'YouTube', 9)];
  const out = L.defaultOrder(list, { dock: [{ match: ['youtube'], title: 'Xem <YouTube>' }] });
  assert.equal(out[0].title, 'Xem <YouTube>');
  assert.equal(list[0].title, 'YouTube');
  assert.notEqual(out[0], list[0]);
  assert.equal(L.defaultOrder([{ id: 'x.y', name: 'Tên của TV' }, { id: 'only.id' }], {}).map((a) => a.title).join('|'), 'only.id|Tên của TV');
});

test('launcher: a slot with skipIf is skipped while an app of that name is installed', () => {
  const dock = [{ match: ['youtube'], skipIf: ['tizentube'] }, { match: ['tizentube'] }];
  const both = L.defaultOrder([app('y', 'YouTube', 9), app('t', 'TizenTube', 1), app('n', 'Netflix', 5)], { dock });
  assert.deepEqual(both.map((a) => a.id), ['t', 'y', 'n']);          // YouTube is no dock app now: it sorts by use
  const one = L.defaultOrder([app('y', 'YouTube', 1), app('n', 'Netflix', 5)], { dock });
  assert.deepEqual(one.map((a) => a.id), ['y', 'n']);
});

test('launcher: at most 7 dock slots are used', () => {
  const list = many(10).reverse();
  const dock = many(10).map((a) => ({ id: a.id }));
  const out = L.defaultOrder(list, { dock });
  assert.deepEqual(out.map((a) => a.id), ['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9']);
  // Slots 8 to 10 did nothing: with the uses turned round, those apps sort by use instead.
  const turned = many(10).map((a, i) => Object.assign(a, { uses: i }));
  assert.deepEqual(L.defaultOrder(turned, { dock }).map((a) => a.id).slice(7), ['a9', 'a8', 'a7']);
});

test('launcher: CONFIG.hidden leaves the default order too', () => {
  assert.deepEqual(L.defaultOrder(many(5), { hidden: ['app 03'] }).map((a) => a.id), ['a0', 'a1', 'a2', 'a4']);
});

// ---- the drawer's two sorts -------------------------------------------------------------

test('launcher: sorted by name: Vietnamese alphabet, capitals and small letters alike, numbers by value, on a copy', () => {
  const list = [app('1', 'Zing MP3'), app('2', 'đài FM'), app('3', 'Điện máy'), app('4', 'dọn rác'), app('5', 'Ứng dụng'), app('6', 'apple TV'),
    app('7', 'Ảnh'), app('8', 'Ăn ngon'), app('9', 'YouTube'), app('10', 'App 10'), app('11', 'App 2'), app('12', 'ZALO')];
  const before = list.slice();
  const out = L.sorted(list, 'name').map((a) => a.title);
  // a < ă in the alphabet, and tone marks count less than letters: "Ảnh" (a…) before "Ăn" (ă…); d before đ; u before ư.
  assert.deepEqual(out, ['Ảnh', 'App 2', 'App 10', 'apple TV', 'Ăn ngon', 'dọn rác', 'đài FM', 'Điện máy', 'Ứng dụng', 'YouTube', 'ZALO', 'Zing MP3']);
  assert.deepEqual(list, before);
  for (const mode of [undefined, 'junk', null]) assert.deepEqual(L.sorted(list, mode).map((a) => a.title), out, String(mode));
  assert.deepEqual(L.sorted(null, 'name'), []);
});

test('launcher: two apps of one name keep one order whatever order they came in (by id)', () => {
  const a = app('b.id', 'YouTube'), b = app('a.id', 'youtube'), c = app('c.id', 'YOUTUBE');
  for (const list of [[a, b, c], [c, b, a], [b, c, a]]) {
    assert.deepEqual(L.sorted(list, 'name').map((x) => x.id), ['a.id', 'b.id', 'c.id']);
    assert.deepEqual(L.sorted(list, 'recent').map((x) => x.id), ['a.id', 'b.id', 'c.id']);
  }
});

test('launcher: sorted "recent": newest first, the same date by name, apps without a date last and by name', () => {
  const list = [dated('old', 'Cũ', 5 * DAY), dated('none.b', 'Bánh'), dated('new', 'Mới', 9 * DAY), dated('tie.z', 'Zalo', 7 * DAY),
    dated('zero', 'Ăn', 0), dated('tie.a', 'Ảnh', 7 * DAY), dated('none.a', 'app', undefined)];
  // Undated: "app" before "Ăn" (a comes before ă), then "Bánh"; a date of 0 is no date.
  assert.deepEqual(L.sorted(list, 'recent').map((a) => a.id), ['new', 'tie.a', 'tie.z', 'old', 'none.a', 'zero', 'none.b']);
});

test('launcher: a date that is no date counts as none', () => {
  const junk = [null, '', 'yesterday', NaN, -5, Infinity, {}].map((v, i) => dated('j' + i, 'Junk ' + i, v));
  const list = junk.concat(dated('real', 'Zzz', 1), dated('text', 'Yyy', '1700000000000'));
  // A number in a string is a date; everything else sorts after the dated ones, by name.
  assert.deepEqual(L.sorted(list, 'recent').map((a) => a.id), ['text', 'real', 'j0', 'j1', 'j2', 'j3', 'j4', 'j5', 'j6']);
});

// ---- the Home row: stored ids, migration, toggling (pure) ---------------------------------------

test('launcher: homeOf() gives the apps of the stored ids in their order; ids of apps that left, repeats and junk are skipped', () => {
  const apps = many(10);
  assert.deepEqual(L.homeOf(['a4', 'gone', 'a0', 'a4', 7, null, 'a9'], apps).map((a) => a.id), ['a4', 'a0', 'a9']);
  assert.equal(L.homeOf(['a4'], apps)[0], apps[4]);
  assert.deepEqual(L.homeOf([], apps), []);
  assert.deepEqual(L.homeOf('junk', apps), []);
  assert.deepEqual(L.homeOf(['a1'], null), []);
});

test('launcher: homeOf() never gives more than 7', () => {
  const ids = many(10).map((a) => a.id).reverse();
  assert.deepEqual(L.homeOf(ids, many(10)).map((a) => a.id), ['a9', 'a8', 'a7', 'a6', 'a5', 'a4', 'a3']);
  // An id that is not installed does not use up a place.
  assert.deepEqual(L.homeOf(['x1', 'x2'].concat(ids), many(10)).length, 7);
});

test('launcher: toggled() takes an app off the row, or adds it at the end, and refuses an eighth', () => {
  const ids = ['a', 'b', 'c'];
  assert.deepEqual(L.toggled(ids, 'b', 7), { ids: ['a', 'c'], change: 'removed' });
  assert.deepEqual(L.toggled(ids, 'x', 7), { ids: ['a', 'b', 'c', 'x'], change: 'added' });
  assert.deepEqual(L.toggled([], 'x', 7), { ids: ['x'], change: 'added' });
  assert.deepEqual(ids, ['a', 'b', 'c']);                 // on a copy
  const seven = ['1', '2', '3', '4', '5', '6', '7'];
  const full = L.toggled(seven, '8', 7);
  assert.deepEqual(full, { ids: seven, change: 'full' });
  assert.notEqual(full.ids, seven);
  assert.deepEqual(L.toggled(seven, '7', 7), { ids: ['1', '2', '3', '4', '5', '6'], change: 'removed' });   // full, but it is on the row
  assert.deepEqual(L.toggled(['1', '2', '3', '4', '5', '6'], '8', 7).change, 'added');
});

// ---- arrows in the drawer -----------------------------------------------------------------------

/** 20 apps = rows of 8, 8, 4; three inputs of 408px, 440px apart. */
const at = (zone, index, more) => Object.assign({ zone, index, apps: 20, inputs: 3, shift: 0 }, more);

test('launcher: Left and Right stay in the row of the grid; nothing wraps', () => {
  assert.deepEqual(L.step(at('apps', 3), 'left'), { zone: 'apps', index: 2 });
  assert.deepEqual(L.step(at('apps', 3), 'right'), { zone: 'apps', index: 4 });
  assert.deepEqual(L.step(at('apps', 8), 'left'), { zone: 'apps', index: 8 });
  assert.deepEqual(L.step(at('apps', 7), 'right'), { zone: 'apps', index: 7 });
  assert.deepEqual(L.step(at('apps', 19), 'right'), { zone: 'apps', index: 19 });   // the last app of a short row
});

test('launcher: Up and Down move a row; Up from the first row closes the drawer', () => {
  assert.deepEqual(L.step(at('apps', 2), 'down'), { zone: 'apps', index: 10 });
  assert.deepEqual(L.step(at('apps', 10), 'up'), { zone: 'apps', index: 2 });
  for (let i = 0; i < 8; i++) assert.equal(L.step(at('apps', i), 'up'), 'close');
});

test('launcher: Down above a short last row lands in it, on the last app when there is none straight below', () => {
  assert.deepEqual(L.step(at('apps', 9), 'down'), { zone: 'apps', index: 17 });
  assert.deepEqual(L.step(at('apps', 11), 'down'), { zone: 'apps', index: 19 });
  assert.deepEqual(L.step(at('apps', 13), 'down'), { zone: 'apps', index: 19 });
  assert.deepEqual(L.step(at('apps', 15), 'down'), { zone: 'apps', index: 19 });
});

test('launcher: Down from the last row goes to the input card under that column', () => {
  // Column middles at 94 + 220·c; cards at 0–408, 440–848, 880–1288.
  assert.deepEqual(L.step(at('apps', 16), 'down'), { zone: 'inputs', index: 0 });
  assert.deepEqual(L.step(at('apps', 17), 'down'), { zone: 'inputs', index: 0 });
  assert.deepEqual(L.step(at('apps', 18), 'down'), { zone: 'inputs', index: 1 });
  assert.deepEqual(L.step(at('apps', 19), 'down'), { zone: 'inputs', index: 1 });
  // A full last row: the right-hand columns have no card under them and take the last one.
  assert.deepEqual(L.step(at('apps', 15, { apps: 16 }), 'down'), { zone: 'inputs', index: 2 });
  assert.deepEqual(L.step(at('apps', 12, { apps: 16 }), 'down'), { zone: 'inputs', index: 2 });
  // No inputs at all (it cannot happen: Truyền hình is always there): the focus stays.
  assert.deepEqual(L.step(at('apps', 19, { inputs: 0 }), 'down'), { zone: 'apps', index: 19 });
});

test('launcher: in Nguồn vào Left and Right stop at the ends, Down does nothing, Up goes to the app above the card', () => {
  assert.deepEqual(L.step(at('inputs', 0), 'left'), { zone: 'inputs', index: 0 });
  assert.deepEqual(L.step(at('inputs', 0), 'right'), { zone: 'inputs', index: 1 });
  assert.deepEqual(L.step(at('inputs', 2), 'right'), { zone: 'inputs', index: 2 });
  assert.deepEqual(L.step(at('inputs', 1), 'down'), { zone: 'inputs', index: 1 });
  assert.deepEqual(L.step(at('inputs', 0), 'up'), { zone: 'apps', index: 16 });
  assert.deepEqual(L.step(at('inputs', 1), 'up'), { zone: 'apps', index: 18 });      // card from 440: first column middle is 534
  assert.deepEqual(L.step(at('inputs', 2), 'up'), { zone: 'apps', index: 19 });      // column 4 is past the short row
  assert.deepEqual(L.step(at('inputs', 2, { apps: 16 }), 'up'), { zone: 'apps', index: 12 });
  assert.equal(L.step(at('inputs', 1, { apps: 0 }), 'up'), 'close');
});

test('launcher: with more than five inputs the cards are narrow and slid; up and down follow what is on screen', () => {
  // 7 cards of 320px, 352px apart, slid 736px: card 6 shows at 1376–1696, card 2 at -32–288.
  const s = { zone: 'inputs', index: 6, apps: 16, inputs: 7, shift: 736 };
  assert.deepEqual(L.step(s, 'up'), { zone: 'apps', index: 14 });                     // column 6: middle 1414
  assert.deepEqual(L.step(Object.assign({}, s, { zone: 'apps', index: 8 }), 'down'), { zone: 'inputs', index: 2 });
  assert.deepEqual(L.step(Object.assign({}, s, { zone: 'apps', index: 15 }), 'down'), { zone: 'inputs', index: 6 });
});

test('launcher: Nguồn vào slides only as far as the focused card needs', () => {
  assert.equal(L.inputShift(0, 3, 4), 0);                // four cards of 408px fit
  assert.equal(L.inputShift(0, 4, 5), 0);                // five of 320px fit
  assert.equal(L.inputShift(0, 4, 7), 0);
  assert.equal(L.inputShift(0, 5, 7), 352);              // 5·352 + 320 − 1728
  assert.equal(L.inputShift(352, 6, 7), 704);
  assert.equal(L.inputShift(704, 3, 7), 704);            // still whole in the window
  assert.equal(L.inputShift(704, 1, 7), 352);
  assert.equal(L.inputShift(704, 0, 7), 0);
  assert.equal(L.inputShift(9999, 6, 7), 704);           // never past the last card
});

test('launcher: the grid shows three rows and scrolls only when the focused row is outside them', () => {
  assert.equal(L.firstRow(0, 2, 5), 0);
  assert.equal(L.firstRow(0, 3, 5), 1);
  assert.equal(L.firstRow(1, 4, 5), 2);
  assert.equal(L.firstRow(2, 3, 5), 2);
  assert.equal(L.firstRow(2, 1, 5), 1);
  assert.equal(L.firstRow(2, 0, 5), 0);
  assert.equal(L.firstRow(4, 1, 2), 0);                  // the list became shorter
  assert.equal(L.firstRow(0, 0, 0), 0);
});

// ---- arranging the Home row (pure) ---------------------------------------------------------------

test('launcher: while arranging, Left and Right lead along the apps of the row and stop at both ends', () => {
  assert.equal(L.moveTarget(0, 'left', 7), 0);
  assert.equal(L.moveTarget(3, 'left', 7), 2);
  assert.equal(L.moveTarget(3, 'right', 7), 4);
  assert.equal(L.moveTarget(6, 'right', 7), 6);           // "Cài đặt" is no place
  assert.equal(L.moveTarget(2, 'right', 3), 2);           // three apps: the third is the last
  assert.equal(L.moveTarget(0, 'right', 1), 0);
  assert.equal(L.moveTarget(0, 'right', 0), 0);
  for (const dir of ['up', 'down', 'ok', 'back']) assert.equal(L.moveTarget(3, dir, 7), 3, dir);
});

test('launcher: moved() takes one item out and puts it back, on a copy', () => {
  const list = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(L.moved(list, 1, 3), ['a', 'c', 'd', 'b', 'e']);
  assert.deepEqual(L.moved(list, 4, 0), ['e', 'a', 'b', 'c', 'd']);
  assert.deepEqual(L.moved(list, 0, 4), ['b', 'c', 'd', 'e', 'a']);
  assert.deepEqual(L.moved(list, 2, 2), list);
  assert.deepEqual(list, ['a', 'b', 'c', 'd', 'e']);
});

// ---- OK: open on release, another thing when held -----------------------------------------------------

function pressLog(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const log = [];
  const p = L.press(600, (x) => log.push('tap ' + x), (x) => log.push('hold ' + x));
  return { p, log };
}

test('launcher: a press released before 600 ms is a tap, once', (t) => {
  const { p, log } = pressLog(t);
  p.down('A');
  assert.equal(p.pending(), true);
  t.mock.timers.tick(599);
  assert.deepEqual(log, []);
  assert.equal(p.up(), true);
  assert.deepEqual(log, ['tap A']);
  t.mock.timers.tick(5000);
  assert.equal(p.up(), false);
  assert.deepEqual(log, ['tap A']);
});

test('launcher: a press still down at 600 ms is a hold, and its release does nothing', (t) => {
  const { p, log } = pressLog(t);
  p.down('A');
  t.mock.timers.tick(600);
  assert.deepEqual(log, ['hold A']);
  assert.equal(p.pending(), false);
  assert.equal(p.up(), false);
  assert.deepEqual(log, ['hold A']);
});

test('launcher: a release without a press does nothing; a cancelled press neither taps nor holds', (t) => {
  const { p, log } = pressLog(t);
  assert.equal(p.up(), false);
  p.down('A');
  p.cancel();
  assert.equal(p.up(), false);
  t.mock.timers.tick(5000);
  assert.deepEqual(log, []);
});

test('launcher: a second press replaces the first', (t) => {
  const { p, log } = pressLog(t);
  p.down('A');
  t.mock.timers.tick(400);
  p.down('B');
  t.mock.timers.tick(400);
  assert.deepEqual(log, []);                              // A's 600 ms never come
  t.mock.timers.tick(200);
  assert.deepEqual(log, ['hold B']);
});

// ---- the module: list, dock row -----------------------------------------------------------------

test('launcher: load() tells Platform and Core the full list, and shows the first seven plus "Cài đặt"', (t) => {
  const h = boot(t, { config: { hiddenIds: ['s2'] } });
  const list = many(12);
  h.Launcher.load();
  assert.deepEqual(h.dockNames(), ['Cài đặt']);            // nothing yet: the row is there all the same
  assert.equal(h.Launcher.homeCount(), 0);
  h.answer(list, false);
  assert.equal(h.calls.known.length, 1);
  assert.equal(h.calls.known[0], list);                   // the apps CONFIG takes out included
  assert.deepEqual(h.calls.apps, [list]);
  assert.deepEqual(h.dockNames(), ['App 00', 'App 01', 'App 03', 'App 04', 'App 05', 'App 06', 'App 07', 'Cài đặt']);
  assert.equal(h.Launcher.homeCount(), 7);
  assert.equal(h.gridNames().length, 0);                  // the drawer is built in idle time…
  t.mock.timers.tick(5);
  assert.deepEqual(h.gridNames(), ['App 00', 'App 01', 'App 03', 'App 04', 'App 05', 'App 06', 'App 07', 'App 08', 'App 09', 'App 10', 'App 11']);
  assert.ok(h.calls.mounts.indexOf('a0@160') !== -1 && h.calls.mounts.indexOf('a0@152') !== -1);
  assert.equal(h.home(), null);                           // a first run writes nothing until the owner changes the row
});

test('launcher: the drawer is built at once when it is opened before the idle time came', (t) => {
  const h = boot(t);
  h.Launcher.load();
  h.answer(many(3), false);
  h.Launcher.openDrawer();
  assert.deepEqual(h.gridNames(), ['App 00', 'App 01', 'App 02']);
  assert.equal(h.drawerFocus(), 'App 00');
});

test('launcher: focus(index), focus() and blur()', (t) => {
  const h = boot(t);
  h.load(many(9));
  assert.equal(h.rowFocus(), null);                       // nothing is focused until home.js says so
  h.Launcher.focus(0);
  assert.equal(h.rowFocus(), 'App 00');
  h.Launcher.focus(4);
  assert.equal(h.rowFocus(), 'App 04');
  h.Launcher.blur();
  assert.equal(h.rowFocus(), null);
  h.Launcher.focus();
  assert.equal(h.rowFocus(), 'App 04');                   // where it was
  h.Launcher.focus(7);
  assert.equal(h.rowFocus(), 'Cài đặt');
  h.Launcher.focus(99);
  assert.equal(h.rowFocus(), 'Cài đặt');
  h.Launcher.focus(-3);
  assert.equal(h.rowFocus(), 'App 00');
});

test('launcher: Left and Right walk the row, round and round; a held key stops at the end', (t) => {
  const h = boot(t);
  h.load(many(9));
  h.Launcher.focus(0);
  assert.equal(h.tap('right'), true);
  assert.equal(h.rowFocus(), 'App 01');
  h.tap('left');
  assert.equal(h.rowFocus(), 'App 00');
  h.key('left', 'repeat');                                // a held key stops at the end
  assert.equal(h.rowFocus(), 'App 00');
  h.tap('left');                                          // the next press goes round
  assert.equal(h.rowFocus(), 'Cài đặt');
  h.key('right', 'repeat');
  assert.equal(h.rowFocus(), 'Cài đặt');
  h.tap('right');
  assert.equal(h.rowFocus(), 'App 00');
  assert.deepEqual(h.calls.exit, []);                     // never off to another page
});

test('launcher: Up leaves to the tabs from every tile', (t) => {
  const h = boot(t);
  h.load(many(9));
  for (let i = 0; i <= 7; i++) {
    h.Launcher.focus(i);
    h.tap('up');
    assert.equal(h.calls.exit.pop(), 'tabs', 'tile ' + i);
    assert.equal(h.rowFocus(), null);
  }
});

test('launcher: with fewer than seven apps "Cài đặt" follows the last app', (t) => {
  const h = boot(t);
  h.load(many(3));
  assert.deepEqual(h.dockNames(), ['App 00', 'App 01', 'App 02', 'Cài đặt']);
  h.Launcher.focus(2);
  h.tap('right');
  assert.equal(h.rowFocus(), 'Cài đặt');
  h.tap('right');
  assert.equal(h.rowFocus(), 'App 00');
  h.tap('left');
  assert.equal(h.rowFocus(), 'Cài đặt');
  assert.deepEqual(h.calls.exit, []);
});

test('launcher: keys the row does not use are left to home.js', (t) => {
  const h = boot(t);
  h.load(many(9));
  h.Launcher.focus(2);
  for (const k of ['blue', 'green', 'red', 'yellow', '1', 'chup', 'play']) {
    assert.equal(h.key(k), false, k);
    assert.equal(h.key(k, 'up'), false, k + ' up');
  }
  assert.equal(h.Launcher.arranging(), false);
  assert.equal(h.Launcher.drawerOpen(), false);
  assert.equal(h.key('back'), true);                      // Back: to the first tile
  assert.equal(h.rowFocus(), 'App 00');
  assert.equal(h.key('back'), false);                     // nothing to go back from
});

// ---- opening an app ------------------------------------------------------------------------------

test('launcher: OK on an app opens it when the key is released, with [storeId, id] and settings.returnHome', (t) => {
  const h = boot(t);
  h.load(many(9));
  h.Launcher.focus(2);
  assert.equal(h.key('ok', 'down'), true);
  assert.deepEqual(h.calls.launch, []);
  h.key('ok', 'repeat');
  t.mock.timers.tick(300);
  assert.equal(h.key('ok', 'up'), true);
  assert.deepEqual(h.calls.launch, [{ id: 'a2', ids: ['s2', 'a2'], returnHome: true }]);
  t.mock.timers.tick(5000);
  assert.equal(h.calls.launch.length, 1);
  assert.equal(h.rowFocus(), 'App 02');
});

test('launcher: an app outside the catalog is opened with the store id icons.js has for it', (t) => {
  const h = boot(t);
  h.load([{ id: 'IkWsFHtOY9.Stremio', storeId: '', title: 'Stremio', icon: '' }]);
  h.Launcher.focus(0);
  h.tap('ok');
  assert.deepEqual(h.calls.launch[0].ids, ['store-of-IkWsFHtOY9.Stremio', 'IkWsFHtOY9.Stremio']);
});

test('launcher: returnHome off is passed on as false', (t) => {
  const h = boot(t, { settings: { returnHome: false } });
  h.load(many(3));
  h.Launcher.focus(0);
  h.tap('ok');
  assert.deepEqual(h.calls.launch, [{ id: 'a0', ids: ['s0', 'a0'], returnHome: false }]);
});

test('launcher: an OK release without its press opens nothing; another key in between calls the press off', (t) => {
  const h = boot(t);
  h.load(many(9));
  h.Launcher.focus(1);
  h.key('ok', 'up');
  assert.deepEqual(h.calls.launch, []);
  h.key('ok', 'down');
  h.tap('right');
  h.key('ok', 'up');
  t.mock.timers.tick(5000);
  assert.deepEqual(h.calls.launch, []);
  assert.equal(h.rowFocus(), 'App 02');
});

test('launcher: a TV that refuses gets "Không mở được {0}"; the desktop preview says what would have opened', (t) => {
  const tv = boot(t, { refuse: true, tv: true });
  tv.load([app('x', 'Tên <b>lạ</b>', 1)]);
  tv.Launcher.focus(0);
  tv.tap('ok');
  assert.equal(tv.toast(), 'Không mở được Tên <b>lạ</b>');   // through textContent: never markup
  const desk = boot(null, { refuse: true, tv: false });
  desk.load([app('x', 'YouTube', 1)]);
  desk.Launcher.focus(0);
  desk.tap('ok');
  assert.equal(desk.toast(), 'Xem thử: mở YouTube');
});

test('launcher: openDock(n) opens the nth app of the row, n = 1..7', (t) => {
  const h = boot(t);
  h.load(many(4));
  assert.equal(h.Launcher.openDock(2), true);
  assert.deepEqual(h.calls.launch, [{ id: 'a1', ids: ['s1', 'a1'], returnHome: true }]);
  for (const n of [0, 5, 7, 8, 1.5, 'x', undefined]) assert.equal(h.Launcher.openDock(n), false, String(n));
  assert.equal(h.calls.launch.length, 1);
});

// ---- the drawer ---------------------------------------------------------------------------------

test('launcher: Down opens the drawer on its first app; Back closes it and the row has its tile again', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(3);
  h.tap('down');
  assert.equal(h.Launcher.drawerOpen(), true);
  assert.equal(h.drawer.classList.contains('open'), true);
  assert.equal(h.doc.body.classList.contains('drOpen'), true);
  assert.equal(h.drawerFocus(), 'App 00');
  assert.equal(h.rowFocus(), null);                       // one focus on screen
  assert.equal(h.gridNames().length, 20);
  assert.deepEqual(h.inputNames(), ['Truyền hình', 'HDMI 1', 'HDMI 2']);
  h.tap('back');
  assert.equal(h.Launcher.drawerOpen(), false);
  assert.equal(h.drawer.classList.contains('open'), false);
  assert.equal(h.doc.body.classList.contains('drOpen'), false);
  assert.equal(h.rowFocus(), 'App 03');
  assert.deepEqual(h.calls.exit, []);
});

test('launcher: OK on "Cài đặt" asks home.js for the settings, on the press, and the row keeps its tile', (t) => {
  const h = boot(t);
  h.load(many(9));
  h.Launcher.focus(7);
  h.key('ok', 'down');
  assert.deepEqual(h.calls.exit, ['settings']);
  assert.equal(h.rowFocus(), 'Cài đặt');
  h.key('ok', 'repeat');
  h.key('ok', 'up');
  t.mock.timers.tick(5000);
  assert.deepEqual(h.calls.exit, ['settings']);           // once per press
  assert.deepEqual(h.calls.launch, []);
  assert.equal(h.Launcher.drawerOpen(), false);
  h.Launcher.blur();                                      // the sheet has the keys, then gives them back
  h.Launcher.focus();
  assert.equal(h.rowFocus(), 'Cài đặt');
});

test('launcher: arrows in the drawer: the grid, then Nguồn vào, and Up from the first row closes', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(0);
  h.tap('down');
  h.tap('right');
  h.tap('down');
  assert.equal(h.drawerFocus(), 'App 09');
  h.tap('down');
  assert.equal(h.drawerFocus(), 'App 17');
  h.tap('down');
  assert.equal(h.drawerFocus(), 'input:Truyền hình');
  h.tap('right');
  h.tap('right');
  h.tap('right');
  assert.equal(h.drawerFocus(), 'input:HDMI 2');
  h.tap('up');
  assert.equal(h.drawerFocus(), 'App 19');                // nothing straight above: the last app
  h.tap('up');
  h.tap('up');
  assert.equal(h.drawerFocus(), 'App 03');
  h.key('up', 'repeat');                                  // a held Up stops at the first row
  assert.equal(h.Launcher.drawerOpen(), true);
  h.tap('up');
  assert.equal(h.Launcher.drawerOpen(), false);
  assert.equal(h.rowFocus(), 'App 00');
});

test('launcher: the grid slides by whole rows so that the focused one is in view', (t) => {
  const h = boot(t);
  h.load(many(40));                                       // five rows
  h.Launcher.focus(0);
  h.tap('down');
  const grid = all(h.drawer, 'drGrid')[0];
  assert.equal(grid.style.transform, 'translate3d(0,0px,0)');
  h.tap('down');
  h.tap('down');
  assert.equal(grid.style.transform, 'translate3d(0,0px,0)');
  h.tap('down');
  assert.equal(grid.style.transform, 'translate3d(0,-234px,0)');
  h.tap('down');
  assert.equal(h.drawerFocus(), 'App 32');
  assert.equal(grid.style.transform, 'translate3d(0,-468px,0)');
  h.tap('down');
  assert.equal(h.drawerFocus(), 'input:Truyền hình');
  assert.equal(grid.style.transform, 'translate3d(0,-468px,0)');
  h.tap('up');                                            // back in the grid: rows 3 to 5 still show
  h.tap('up');
  h.tap('up');
  assert.equal(h.drawerFocus(), 'App 16');
  assert.equal(grid.style.transform, 'translate3d(0,-468px,0)');
  h.tap('up');
  assert.equal(grid.style.transform, 'translate3d(0,-234px,0)');
  h.tap('up');
  assert.equal(h.drawerFocus(), 'App 00');
  assert.equal(grid.style.transform, 'translate3d(0,0px,0)');
  assert.equal(all(h.drawer, 'drBar')[0].classList.contains('hidden'), false);
});

test('launcher: OK on an app in the drawer opens it on release; OK on an input switches at once', (t) => {
  const h = boot(t, { settings: { returnHome: false } });
  h.load(many(4));
  h.Launcher.focus(0);
  h.tap('down');
  h.tap('right');
  h.key('ok', 'down');
  assert.deepEqual(h.calls.launch, []);
  h.key('ok', 'up');
  assert.deepEqual(h.calls.launch, [{ id: 'a1', ids: ['s1', 'a1'], returnHome: false }]);
  h.tap('down');
  assert.equal(h.drawerFocus(), 'input:Truyền hình');
  h.key('ok', 'down');
  assert.deepEqual(h.calls.tv, [{ returnHome: false }]);
  h.key('ok', 'up');
  h.tap('right');
  h.tap('ok');
  assert.deepEqual(h.calls.input, [{ label: 'HDMI 1', returnHome: false }]);
  assert.equal(h.calls.launch.length, 1);
});

test('launcher: Nguồn vào shows the names given in CONFIG and which input is connected', (t) => {
  const h = boot(t, { config: { inputNames: { 'HDMI 1': 'Đầu thu <K+>' } } });
  h.load(many(9));
  h.Launcher.openDrawer();
  assert.deepEqual(h.inputNames(), ['Truyền hình', 'Đầu thu <K+>', 'HDMI 2']);
  assert.deepEqual(all(h.drawer, 'drInSub').map((e) => e.textContent), ['HDMI 1 · Đã kết nối']);
  assert.equal(all(h.drawer, 'drOn').length, 1);          // the connected one
});

test('launcher: Nguồn vào marks the side on which cards are out of view, and only then', (t) => {
  // Five narrow cards end flush with the window: with more, nothing showed that others exist to the right or left.
  const hdmi = (n) => Array.from({ length: n }, (x, i) => ({ label: 'HDMI ' + (i + 1), connected: false, source: i }));
  const marks = (h) => ['drMoreL', 'drMoreR'].map((c) => {
    const found = all(h.drawer, c);
    assert.equal(found.length, 1);
    assert.match(found[0].innerHTML, /^<svg /);
    return found[0].classList.contains('hidden') ? '-' : c.slice(-1);
  }).join('');

  for (const n of [0, 2, 3, 4]) {                         // up to five cards fit
    const few = boot(t, { inputs: hdmi(n) });
    few.load(many(20));
    assert.equal(marks(few), '--', n + ' inputs, before the drawer opens');
    few.Launcher.openDrawer();
    few.tap('blue');
    for (let i = 0; i < n; i++) few.tap('right');
    assert.equal(marks(few), '--', n + ' inputs');
    t.mock.timers.reset();
  }

  const h = boot(t, { inputs: hdmi(6) });                 // seven cards
  h.load(many(20));
  h.Launcher.openDrawer();
  h.tap('blue');
  assert.equal(marks(h), '-R');
  for (let i = 0; i < 4; i++) h.tap('right');
  assert.equal(marks(h), '-R');                           // card 5 of 7 is the last one in view: nothing has slid yet
  h.tap('right');
  assert.equal(h.drawerFocus(), 'input:HDMI 5');
  assert.equal(marks(h), 'LR');                           // slid by one card: Truyền hình is out, HDMI 6 still is
  h.tap('right');
  assert.equal(h.drawerFocus(), 'input:HDMI 6');
  assert.equal(marks(h), 'L-');
  h.tap('up');                                            // in the grid the cards stay where they are, and so do the marks
  assert.equal(marks(h), 'L-');
  h.tap('back');
  h.Launcher.openDrawer();                          // opened again: from the start
  assert.equal(marks(h), '-R');
});

test('launcher: the marks of Nguồn vào follow a list that grows or shrinks while the drawer is open', (t) => {
  const inputs = [1, 2, 3, 4, 5, 6].map((n) => ({ label: 'HDMI ' + n, connected: false, source: n }));
  let answer = null;
  const h = boot(t, { inputs });
  h.load(many(20));
  const right = () => !all(h.drawer, 'drMoreR')[0].classList.contains('hidden');
  const left = () => !all(h.drawer, 'drMoreL')[0].classList.contains('hidden');
  h.Launcher.openDrawer();
  h.tap('blue');
  for (let i = 0; i < 6; i++) h.tap('right');
  assert.deepEqual([left(), right()], [true, false]);
  h.tap('back');
  global.Platform.listInputs = (cb) => { answer = cb; };  // the TV takes its time
  h.Launcher.openDrawer();
  h.tap('blue');
  assert.deepEqual([left(), right()], [false, true]);     // the cards of last time meanwhile
  answer(inputs.slice(0, 2));
  assert.deepEqual([left(), right()], [false, false]);    // three cards now
});

test('launcher: the inputs are asked for again each time the drawer opens', (t) => {
  const inputs = [{ label: 'HDMI 1', connected: false, source: 1 }];
  const h = boot(t, { inputs });
  h.load(many(3));
  h.Launcher.focus(0);
  h.Launcher.openDrawer();
  h.tap('blue');
  assert.deepEqual(h.inputNames(), ['Truyền hình', 'HDMI 1']);
  h.tap('right');
  h.tap('back');
  inputs.push({ label: 'HDMI 2', connected: true, source: 2 }, { label: '', connected: true });
  h.Launcher.openDrawer();
  h.tap('blue');
  assert.deepEqual(h.inputNames(), ['Truyền hình', 'HDMI 1', 'HDMI 2']);
  assert.equal(h.drawerFocus(), 'input:Truyền hình');
  assert.equal(h.calls.listInputs, 2);
});

test('launcher: a TV that refuses an input or live TV says so', (t) => {
  const h = boot(t, { refuse: true, tv: true });
  h.load(many(3));
  h.Launcher.openDrawer();
  h.tap('blue');
  h.tap('ok');
  assert.equal(h.toast(), 'Không mở được truyền hình');
  h.tap('right');
  h.tap('ok');
  assert.equal(h.toast(), 'Không chuyển được — bấm nút Source trên remote');
});

// ---- the list arrives twice ---------------------------------------------------------------------

test('launcher: a second answer keeps the focus on its app and the row on its tile', (t) => {
  const h = boot(t);
  const first = many(9);
  h.Launcher.load();
  h.answer(first, true);
  h.Launcher.focus(3);
  assert.equal(h.rowFocus(), 'App 03');
  h.answer(first.slice(1).concat(app('new', 'Mới', 5000, 'sn')), false);   // App 00 uninstalled, a much used app more
  assert.equal(h.calls.known.length, 2);
  assert.equal(h.calls.apps.length, 2);
  assert.deepEqual(h.dockNames(), ['Mới', 'App 01', 'App 02', 'App 03', 'App 04', 'App 05', 'App 06', 'Cài đặt']);
  assert.equal(h.rowFocus(), 'App 03');
  // The focused app fell out of the first seven: the same place in the row.
  h.answer(first.slice(0, 3).concat(first.slice(4), first[3]).map((a, i) => Object.assign({}, a, { uses: 100 - i })), false);
  assert.equal(h.rowFocus(), 'App 04');
  // "Cài đặt" stays "Cài đặt" however long the row is.
  h.Launcher.focus(7);
  h.answer(many(2), false);
  assert.deepEqual(h.dockNames(), ['App 00', 'App 01', 'Cài đặt']);
  assert.equal(h.rowFocus(), 'Cài đặt');
});

test('launcher: focus(0) before the list is here lands on the first app', (t) => {
  const a = boot(t);
  a.Launcher.load();
  a.Launcher.focus(0);
  assert.equal(a.rowFocus(), 'Cài đặt');                   // the only tile so far
  a.answer(many(9), false);
  assert.equal(a.rowFocus(), 'App 00');
});

test('launcher: a second answer leaves an open drawer open, on the same app', (t) => {
  const h = boot(t);
  const first = many(20);
  h.Launcher.load();
  h.answer(first, true);
  h.Launcher.focus(0);
  h.tap('down');
  h.tap('down');
  h.tap('right');
  assert.equal(h.drawerFocus(), 'App 09');
  h.answer(first.slice(2), false);
  assert.equal(h.Launcher.drawerOpen(), true);
  assert.equal(h.gridNames().length, 18);
  assert.equal(h.drawerFocus(), 'App 09');
  h.tap('left');
  assert.equal(h.drawerFocus(), 'App 08');
});

test('launcher: the same list again redraws nothing', (t) => {
  const h = boot(t);
  h.load(many(9));
  const mounts = h.calls.mounts.length;
  h.answer(many(9), false);
  t.mock.timers.tick(5);
  assert.equal(h.calls.mounts.length, mounts);
  assert.equal(h.calls.apps.length, 2);                   // the others still hear about it
});

// ---- the Home row is its own list -------------------------------------------------------

test('launcher: a stored `home` is the row, in the owner\'s order; the drawer lists every app by name', (t) => {
  const h = boot(t, { stored: { home: ['a8', 'a1', 'a5'] } });
  h.load(many(10));
  assert.deepEqual(h.dockNames(), ['App 08', 'App 01', 'App 05', 'Cài đặt']);
  assert.equal(h.Launcher.homeCount(), 3);
  assert.deepEqual(h.gridNames(), many(10).map((a) => a.title));
  assert.equal(h.Launcher.openDock(1), true);
  assert.deepEqual(h.calls.launch.map((c) => c.id), ['a8']);
  assert.equal(h.Launcher.openDock(4), false);            // "Cài đặt" is no app
  h.Launcher.focus(2);
  h.tap('up');
  assert.deepEqual(h.calls.exit, ['tabs']);
});

test('launcher: a first run takes the first seven of the default order, CONFIG.dock first', (t) => {
  const h = boot(t, { config: { dock: [{ id: 'a9' }, { match: ['app 04'], title: 'Bốn' }] } });
  h.load(many(12));
  assert.deepEqual(h.dockNames(), ['App 09', 'Bốn', 'App 00', 'App 01', 'App 02', 'App 03', 'App 05', 'Cài đặt']);
  // The drawer is by name all the same, under the tile names ("Bốn" is App 04's).
  assert.deepEqual(h.gridNames().slice(0, 6), ['App 00', 'App 01', 'App 02', 'App 03', 'App 05', 'App 06']);
  assert.equal(h.gridNames()[11], 'Bốn');
  assert.equal(h.home(), null);
});

test('launcher: an empty stored row is a row without apps, not a first run', (t) => {
  const h = boot(t, { stored: { home: [] } });
  h.load(many(10));
  assert.deepEqual(h.dockNames(), ['Cài đặt']);
  assert.equal(h.Launcher.homeCount(), 0);
  h.Launcher.focus(0);
  assert.equal(h.rowFocus(), 'Cài đặt');
  assert.equal(h.gridNames().length, 10);
});

test('launcher: a stored id whose app is not installed is skipped, and leaves the stored list at the next save', (t) => {
  const h = boot(t, { stored: { home: ['a2', 'gone.app', 'a0', 7] } });
  h.load(many(10));
  assert.deepEqual(h.dockNames(), ['App 02', 'App 00', 'Cài đặt']);
  assert.equal(h.Launcher.homeCount(), 2);
  assert.deepEqual(h.home(), ['a2', 'gone.app', 'a0', 7]);   // reading changes nothing
  h.Launcher.pick();
  h.tap('right');
  h.tap('ok');                                            // App 01 goes on the row: that is a save
  assert.deepEqual(h.home(), ['a2', 'a0', 'a1']);
});

test('launcher: an app that is missing from one answer of the TV is back in its place with the next', (t) => {
  const h = boot(t, { stored: { home: ['a3', 'a1', 'a2'] } });
  h.Launcher.load();
  h.answer(many(5).filter((a) => a.id !== 'a1'), true);  // the kept list is an old one
  assert.deepEqual(h.dockNames(), ['App 03', 'App 02', 'Cài đặt']);
  h.answer(many(5), false);
  assert.deepEqual(h.dockNames(), ['App 03', 'App 01', 'App 02', 'Cài đặt']);
  assert.deepEqual(h.home(), ['a3', 'a1', 'a2']);
});

// ---- the drawer's order ----------------------------------------------------------------------------

/** Six apps: three with dates (c newest), one twice the same date, two without. */
const mixed = () => [dated('a', 'Alpha', 3 * DAY), dated('b', 'Bánh mì', undefined), dated('c', 'Cốm', 9 * DAY), dated('d', 'Đào', 3 * DAY),
  dated('e', 'ếch', 0), dated('f', 'Dưa', 5 * DAY)];

test('launcher: settings.drawerSort "recent" lists the newest first; the Home row does not follow the drawer', (t) => {
  const h = boot(t, { settings: { drawerSort: 'recent' }, stored: { home: ['e', 'a'] } });
  h.load(mixed());
  assert.deepEqual(h.gridNames(), ['Cốm', 'Dưa', 'Alpha', 'Đào', 'Bánh mì', 'ếch']);
  assert.deepEqual(h.dockNames(), ['ếch', 'Alpha', 'Cài đặt']);
  const byName = boot(null, { stored: { home: ['e', 'a'] } });
  byName.load(mixed());
  byName.Launcher.openDrawer();                     // no clock in this one: opening builds the grid
  assert.deepEqual(byName.gridNames(), ['Alpha', 'Bánh mì', 'Cốm', 'Dưa', 'Đào', 'ếch']);
  const unset = boot(null, { settings: { drawerSort: undefined } });
  unset.load(mixed());
  unset.Launcher.openDrawer();
  assert.deepEqual(unset.gridNames(), ['Alpha', 'Bánh mì', 'Cốm', 'Dưa', 'Đào', 'ếch']);
});

test('launcher: Core "settings" "drawerSort" (Cài đặt changed it) sorts the drawer again and the legend says which sort is on', (t) => {
  const h = boot(t);
  h.load(mixed());
  assert.equal(h.drawerKeys(), 'red Chọn cho Trang chủ|yellow Sắp xếp Trang chủ|green Xếp: Theo tên|blue Nguồn vào');
  h.Core.settings.drawerSort = 'recent';
  h.Core.emit('settings', 'drawerSort');
  t.mock.timers.tick(5);
  assert.deepEqual(h.gridNames(), ['Cốm', 'Dưa', 'Alpha', 'Đào', 'Bánh mì', 'ếch']);
  assert.equal(h.drawerKeys(), 'red Chọn cho Trang chủ|yellow Sắp xếp Trang chủ|green Xếp: Mới cài trước|blue Nguồn vào');
  assert.deepEqual(h.dockNames().length, 7);
  assert.equal(h.home(), null);                           // sorting the drawer is no change to the row
});

test('launcher: green in the drawer switches the sort, saves it, tells Core, and starts the grid from its first app', (t) => {
  const h = boot(t);
  const heard = [];
  h.Core.on('settings', (k) => heard.push(k));
  h.load(many(40).map((a, i) => Object.assign(a, { installedAt: (i + 1) * DAY })));   // App 39 is the newest
  h.Launcher.focus(0);
  h.tap('down');
  for (let i = 0; i < 4; i++) h.tap('down');
  assert.equal(h.drawerFocus(), 'App 32');
  const grid = all(h.drawer, 'drGrid')[0];
  assert.equal(grid.style.transform, 'translate3d(0,-468px,0)');
  assert.equal(h.key('green'), true);
  assert.equal(h.key('green', 'repeat'), true);           // a held key switches once
  assert.equal(h.key('green', 'up'), true);
  assert.equal(h.Core.settings.drawerSort, 'recent');
  assert.equal(JSON.parse(h.data.settings).drawerSort, 'recent');
  assert.deepEqual(heard, ['drawerSort']);
  assert.deepEqual(h.gridNames().slice(0, 3), ['App 39', 'App 38', 'App 37']);
  assert.equal(h.drawerFocus(), 'App 39');                // the newest is what was asked for
  assert.equal(grid.style.transform, 'translate3d(0,0px,0)');
  assert.equal(h.drawerKeys(), 'red Chọn cho Trang chủ|yellow Sắp xếp Trang chủ|green Xếp: Mới cài trước|blue Nguồn vào');
  assert.equal(h.Launcher.drawerOpen(), true);
  h.tap('green');
  assert.equal(h.Core.settings.drawerSort, 'name');
  assert.deepEqual(h.gridNames().slice(0, 3), ['App 00', 'App 01', 'App 02']);
  assert.equal(h.drawerFocus(), 'App 00');
  assert.deepEqual(h.dockNames(), ['App 00', 'App 01', 'App 02', 'App 03', 'App 04', 'App 05', 'App 06', 'Cài đặt']);
});

test('launcher: green on a card of Nguồn vào sorts the grid and leaves the focus on the card', (t) => {
  const h = boot(t);
  h.load(mixed());
  h.Launcher.openDrawer();
  h.tap('blue');
  h.tap('right');
  h.tap('green');
  assert.deepEqual(h.gridNames()[0], 'Cốm');
  assert.equal(h.drawerFocus(), 'input:HDMI 1');
});

test('launcher: in the drawer red, green and blue are used; yellow and the digits are left to home.js', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(0);
  h.tap('down');
  for (const k of ['yellow', '3', 'chup', 'play']) assert.equal(h.key(k), false, k);   // yellow: home.js arranges the row
  assert.equal(h.Launcher.drawerOpen(), true);
  assert.equal(h.Launcher.picking(), false);
  assert.equal(h.Core.settings.drawerSort, 'name');
  for (const phase of ['down', 'repeat', 'up']) assert.equal(h.key('red', phase), true, phase);
  assert.equal(h.Launcher.picking(), true);               // once: the repeat did not switch it off again
  assert.equal(h.key('yellow'), false);                   // and in pick mode too
});

test('launcher: blue in the drawer leads to Nguồn vào, and does nothing in pick mode', (t) => {
  const h = boot(t);
  h.load(many(40));
  h.Launcher.focus(0);
  h.tap('down');
  h.tap('right');
  for (const phase of ['down', 'repeat', 'up']) assert.equal(h.key('blue', phase), true, phase);
  assert.equal(h.drawerFocus(), 'input:Truyền hình');
  h.tap('right');
  h.tap('blue');
  assert.equal(h.drawerFocus(), 'input:HDMI 1');          // there already: it stays on its card
  h.tap('up');
  assert.match(h.drawerFocus(), /^App /);
  h.tap('red');
  const app = h.drawerFocus();
  assert.equal(h.key('blue'), true);
  assert.equal(h.Launcher.picking(), true);
  assert.equal(h.drawerFocus(), app);
});

test('launcher: holding OK on an app in the drawer does nothing special: the release opens it', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(0);
  h.tap('down');
  h.tap('right');
  h.key('ok', 'down');
  t.mock.timers.tick(5000);
  h.key('ok', 'repeat');
  assert.deepEqual(h.calls.launch, []);
  assert.equal(h.Launcher.arranging(), false);
  assert.equal(h.Launcher.picking(), false);
  assert.deepEqual(h.gridNames().slice(0, 3), ['App 00', 'App 01', 'App 02']);   // nothing is picked up, nothing moves
  h.tap('right');                                         // another key while OK is down calls the press off
  h.key('ok', 'up');
  assert.deepEqual(h.calls.launch, []);
  h.key('ok', 'down');
  t.mock.timers.tick(5000);
  h.key('ok', 'up');
  assert.deepEqual(h.calls.launch.map((c) => c.id), ['a2']);
  h.key('ok', 'up');                                      // a release without a press
  assert.equal(h.calls.launch.length, 1);
  assert.equal(h.home(), null);
});

test('launcher: an OK press that the drawer closed under opens nothing when it is released', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(0);
  h.tap('down');
  h.key('ok', 'down');
  h.Launcher.closeDrawer();
  h.key('ok', 'up');
  h.Launcher.openDrawer();
  h.key('ok', 'up');
  assert.deepEqual(h.calls.launch, []);
});

// ---- pick mode: "Chọn ứng dụng cho Trang chủ" ------------------------------------------------------

test('launcher: red in the drawer turns pick mode on: the title, n/7, a badge on the apps of the Home row; red again turns it off', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(0);
  h.tap('down');
  h.tap('right');
  assert.equal(h.title(), 'Tất cả ứng dụng');
  assert.equal(h.drawer.classList.contains('drPick'), false);
  h.tap('red');
  assert.equal(h.Launcher.picking(), true);
  assert.equal(h.drawer.classList.contains('drPick'), true);
  assert.equal(h.title(), 'Chọn ứng dụng cho Trang chủ');
  assert.equal(h.count(), '7/7');
  assert.deepEqual(h.picked(), ['App 00', 'App 01', 'App 02', 'App 03', 'App 04', 'App 05', 'App 06']);
  assert.equal(h.drawerKeys(), '[OK] Thêm / bỏ|red Xong|yellow Sắp xếp Trang chủ|green Xếp: Theo tên');
  assert.equal(h.drawerFocus(), 'App 01');                // on the app it was on
  assert.equal(all(h.drawer, 'drCheck').length, 20);      // every app has the badge's element; drawer.css shows it in this mode
  h.tap('red');
  assert.equal(h.Launcher.picking(), false);
  assert.equal(h.Launcher.drawerOpen(), true);            // back where it was entered from: the drawer
  assert.equal(h.drawer.classList.contains('drPick'), false);
  assert.equal(h.title(), 'Tất cả ứng dụng');
  assert.equal(h.drawerFocus(), 'App 01');
  h.tap('red');
  h.tap('back');                                          // Back leaves the mode the same way
  assert.equal(h.Launcher.picking(), false);
  assert.equal(h.Launcher.drawerOpen(), true);
  h.tap('back');
  assert.equal(h.Launcher.drawerOpen(), false);
});

test('launcher: in pick mode OK takes an app off the row or adds it at the END, saved and redrawn at once, and never opens it', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(2);
  h.Launcher.pick();
  assert.equal(h.drawerFocus(), 'App 00');
  h.tap('ok');                                            // App 00 leaves the row
  assert.equal(h.count(), '6/7');
  assert.deepEqual(h.picked(), ['App 01', 'App 02', 'App 03', 'App 04', 'App 05', 'App 06']);
  assert.deepEqual(h.home(), ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']);
  assert.deepEqual(h.dockNames(), ['App 01', 'App 02', 'App 03', 'App 04', 'App 05', 'App 06', 'Cài đặt']);
  assert.equal(h.Launcher.homeCount(), 6);
  assert.equal(h.gridNames().length, 20);                 // off the row is not out of the drawer
  assert.equal(h.gridNames()[0], 'App 00');
  h.tap('down');
  h.tap('right');
  h.tap('ok');                                            // App 09 goes on, at the end
  assert.equal(h.count(), '7/7');
  assert.deepEqual(h.home(), ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a9']);
  assert.deepEqual(h.dockNames(), ['App 01', 'App 02', 'App 03', 'App 04', 'App 05', 'App 06', 'App 09', 'Cài đặt']);
  assert.deepEqual(h.picked(), ['App 01', 'App 02', 'App 03', 'App 04', 'App 05', 'App 06', 'App 09']);   // grid order
  h.tap('up');
  h.tap('ok');                                            // App 01 off
  h.tap('left');
  h.tap('ok');                                            // App 00 on again: last, not where it used to be
  assert.deepEqual(h.home(), ['a2', 'a3', 'a4', 'a5', 'a6', 'a9', 'a0']);
  h.hold(900);                                            // a long OK is one OK: App 00 off again, nothing picked up
  assert.deepEqual(h.home(), ['a2', 'a3', 'a4', 'a5', 'a6', 'a9']);
  assert.equal(h.Launcher.picking(), true);
  assert.deepEqual(h.calls.launch, []);
  assert.equal(h.toast(), null);
});

test('launcher: with seven on the row, OK on an eighth changes nothing and says one must be taken off first', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.pick();
  h.tap('down');                                          // App 08: not on the row
  h.tap('ok');
  assert.equal(h.toast(), 'Trang chủ đã đủ 7 ứng dụng. Bỏ bớt một ứng dụng trước đã.');
  assert.equal(h.count(), '7/7');
  assert.equal(h.picked().length, 7);
  assert.equal(h.home(), null);                           // nothing changed, nothing written
  assert.deepEqual(h.dockNames().slice(0, 7), many(7).map((a) => a.title));
  h.tap('up');
  h.tap('ok');                                            // App 00 off: one of the seven can still be taken off
  assert.equal(h.count(), '6/7');
  h.tap('down');
  h.tap('ok');                                            // and now App 08 fits
  assert.deepEqual(h.home(), ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a8']);
  h.tap('right');
  h.tap('ok');                                            // App 09 would be the eighth again
  assert.deepEqual(h.home(), ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a8']);
});

test('launcher: Launcher.pick() from Trang chủ: Back, or red again, closes the drawer and the row has its tile again', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(3);
  h.Launcher.pick();
  assert.equal(h.Launcher.drawerOpen(), true);
  assert.equal(h.Launcher.picking(), true);
  assert.equal(h.doc.body.classList.contains('drOpen'), true);
  assert.equal(h.rowFocus(), null);
  h.tap('back');
  assert.equal(h.Launcher.drawerOpen(), false);
  assert.equal(h.Launcher.picking(), false);
  assert.equal(h.rowFocus(), 'App 03');
  h.Launcher.pick();
  h.tap('red');
  assert.equal(h.Launcher.drawerOpen(), false);
  assert.equal(h.rowFocus(), 'App 03');
  h.Launcher.openDrawer();                          // the drawer opened next is the plain one
  assert.equal(h.Launcher.picking(), false);
  assert.equal(h.drawer.classList.contains('drPick'), false);
  assert.equal(h.title(), 'Tất cả ứng dụng');
});

test('launcher: Launcher.pick() after the sheet: leaving it gives the row the focus on the tile it had', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(3);
  h.Launcher.blur();                                      // the sheet had the keys
  h.Launcher.pick();
  assert.equal(h.rowFocus(), null);
  h.tap('back');
  assert.equal(h.Launcher.drawerOpen(), false);
  assert.equal(h.Launcher.picking(), false);
  assert.equal(h.rowFocus(), 'App 03');
});

test('launcher: pick mode is the grid alone: Down stops at the last row, Up at the first, and a card of Nguồn vào gives the focus to an app', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.pick();
  assert.equal(h.tap('up'), true);
  assert.equal(h.Launcher.drawerOpen(), true);            // a mode is left with Back or red, not by running off the top
  h.tap('down');
  h.tap('down');
  assert.equal(h.drawerFocus(), 'App 16');
  h.tap('down');
  assert.equal(h.drawerFocus(), 'App 16');
  h.tap('back');

  h.Launcher.openDrawer();

  h.tap('blue');
  h.tap('right');
  assert.equal(h.drawerFocus(), 'input:HDMI 1');
  h.tap('red');
  assert.equal(h.drawerFocus(), 'App 00');
  h.tap('ok');
  assert.deepEqual(h.calls.input, []);                    // OK was for the app, not for the card that is out of sight
  assert.equal(h.count(), '6/7');
  h.tap('red');
  assert.equal(h.drawerFocus(), 'App 00');
  h.tap('down'); h.tap('down'); h.tap('down');
  assert.equal(h.drawerFocus(), 'input:Truyền hình');     // Nguồn vào is back with the plain drawer
});

test('launcher: green still switches the sort in pick mode, and the badges stay with their apps', (t) => {
  const h = boot(t, { stored: { home: ['e', 'a'] } });
  h.load(mixed());
  h.Launcher.pick();
  assert.deepEqual(h.picked(), ['Alpha', 'ếch']);
  h.tap('green');
  assert.equal(h.Launcher.picking(), true);
  assert.deepEqual(h.gridNames(), ['Cốm', 'Dưa', 'Alpha', 'Đào', 'Bánh mì', 'ếch']);
  assert.deepEqual(h.picked(), ['Alpha', 'ếch']);
  assert.equal(h.drawerKeys(), '[OK] Thêm / bỏ|red Xong|yellow Sắp xếp Trang chủ|green Xếp: Mới cài trước');
  h.tap('ok');                                            // Cốm, the newest, goes on the row
  assert.deepEqual(h.home(), ['e', 'a', 'c']);
  assert.deepEqual(h.picked(), ['Cốm', 'Alpha', 'ếch']);
});

test('launcher: a row that was emptied can be filled again, and a list that arrives meanwhile keeps the mode and the badges', (t) => {
  const h = boot(t, { stored: { home: ['a1'] } });
  h.load(many(4));
  h.Launcher.focus(0);
  h.Launcher.pick();
  h.tap('right');
  h.tap('ok');
  assert.deepEqual(h.home(), []);
  assert.equal(h.count(), '0/7');
  assert.deepEqual(h.dockNames(), ['Cài đặt']);
  h.tap('right');
  h.tap('ok');
  h.answer(many(6), false);                               // the TV's own answer: two apps more
  assert.equal(h.Launcher.picking(), true);
  assert.equal(h.gridNames().length, 6);
  assert.deepEqual(h.picked(), ['App 02']);
  assert.equal(h.drawerFocus(), 'App 02');
  h.tap('back');
  assert.equal(h.rowFocus(), 'App 02');
});

test('launcher: pick mode with no app to pick does not throw', (t) => {
  const h = boot(t);
  h.load([]);
  h.Launcher.pick();
  assert.equal(h.Launcher.picking(), true);
  assert.equal(h.drawerFocus(), null);
  for (const k of ['ok', 'left', 'right', 'up', 'down', 'green', 'blue']) h.tap(k);
  assert.equal(h.count(), '0/7');
  h.tap('red');
  assert.equal(h.Launcher.drawerOpen(), false);
});

test('launcher: another theme may have icons of another size on the row: they are mounted again, those of the drawer are not', (t) => {
  const h = boot(t, { stored: { home: ['a1', 'a2'] } });
  h.look.size = ' 160px';
  h.load(many(4));
  h.calls.mounts.length = 0;
  h.look.size = ' 132px';
  h.Core.emit('settings', 'theme');
  assert.deepEqual(h.calls.mounts, ['a1@132', 'a2@132']);
  h.Core.emit('settings', 'clock24');                     // any other setting: nothing to do
  assert.equal(h.calls.mounts.length, 2);
});

// ---- arrange mode: "Sắp xếp Trang chủ" -------------------------------------------------------------

test('launcher: arrange(true) marks the row as being arranged and arrange(false) takes the marks away', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(7);
  assert.equal(h.Launcher.arranging(), false);
  assert.equal(h.Launcher.arrange(true), true);
  assert.equal(h.Launcher.arranging(), true);
  assert.equal(h.dock.classList.contains('dkArrange'), true);
  assert.equal(h.dock.classList.contains('dkMoving'), false);
  assert.equal(h.doc.body.classList.contains('dkArrange'), true);
  assert.equal(h.rowFocus(), 'App 06');                   // "Cài đặt" is no place in this mode: the last app
  assert.equal(all(h.dock, 'dkMode')[0].textContent, 'Sắp xếp Trang chủ');
  assert.equal(h.rowKeys(), '[OK] Nhấc lên|[Back] Xong');
  assert.equal(h.Launcher.arrange(true), true);           // again: still on
  assert.equal(h.Launcher.arrange(false), false);
  assert.equal(h.Launcher.arranging(), false);
  assert.equal(h.dock.classList.contains('dkArrange'), false);
  assert.equal(h.doc.body.classList.contains('dkArrange'), false);
  assert.equal(h.rowFocus(), 'App 06');
  assert.equal(h.home(), null);                           // looking is no change
});

test('launcher: arrange mode takes the focus onto the row', (t) => {
  const h = boot(t, { stored: { home: ['a4', 'a2', 'a9'] } });
  h.load(many(20));
  assert.equal(h.rowFocus(), null);
  h.Launcher.arrange(true);                               // from Cài đặt: the row did not have the keys
  assert.equal(h.rowFocus(), 'App 04');
});

test('launcher: OK picks the focused app up, Left and Right move it, OK puts it down; then another app', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(1);
  h.Launcher.arrange(true);
  h.tap('ok');                                            // App 01 is picked up
  assert.equal(h.dock.classList.contains('dkMoving'), true);
  assert.equal(all(h.dock, 'dkMove').length, 1);
  assert.equal(h.rowFocus(), 'App 01');
  assert.equal(h.rowKeys(), '[Trái / Phải] Di chuyển|[OK] Đặt xuống|[Back] Xong');
  h.tap('right');
  assert.deepEqual(h.home(), ['a0', 'a2', 'a1', 'a3', 'a4', 'a5', 'a6']);   // remembered at every step
  h.tap('right');
  assert.deepEqual(h.dockNames(), ['App 00', 'App 02', 'App 03', 'App 01', 'App 04', 'App 05', 'App 06', 'Cài đặt']);
  assert.equal(h.rowFocus(), 'App 01');
  h.tap('ok');                                            // put down
  assert.equal(h.dock.classList.contains('dkMoving'), false);
  assert.equal(all(h.dock, 'dkMove').length, 0);
  assert.equal(h.Launcher.arranging(), true);             // the mode goes on
  assert.equal(h.rowKeys(), '[OK] Nhấc lên|[Back] Xong');
  assert.deepEqual(h.home(), ['a0', 'a2', 'a3', 'a1', 'a4', 'a5', 'a6']);
  h.tap('left');                                          // now the arrows move the focus
  h.tap('left');
  assert.equal(h.rowFocus(), 'App 02');
  assert.deepEqual(h.home(), ['a0', 'a2', 'a3', 'a1', 'a4', 'a5', 'a6']);
  h.tap('ok');                                            // the second app
  h.tap('left');
  h.tap('ok');
  assert.deepEqual(h.home(), ['a2', 'a0', 'a3', 'a1', 'a4', 'a5', 'a6']);
  assert.deepEqual(h.calls.launch, []);                   // OK never opens an app in this mode
  assert.deepEqual(h.calls.exit, []);
  t.mock.timers.tick(5);
  assert.deepEqual(h.gridNames().slice(0, 4), ['App 00', 'App 01', 'App 02', 'App 03']);   // the drawer keeps its own order
});

test('launcher: a held app goes to both ends of the row and no further; a held arrow key carries it along', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(3);
  h.Launcher.arrange(true);
  h.tap('ok');
  h.key('right'); h.key('right', 'repeat'); h.key('right', 'repeat'); h.key('right', 'repeat'); h.key('right', 'repeat'); h.key('right', 'up');
  assert.deepEqual(h.dockNames(), ['App 00', 'App 01', 'App 02', 'App 04', 'App 05', 'App 06', 'App 03', 'Cài đặt']);
  assert.equal(h.rowFocus(), 'App 03');
  for (let i = 0; i < 9; i++) h.tap('left');
  assert.deepEqual(h.dockNames(), ['App 03', 'App 00', 'App 01', 'App 02', 'App 04', 'App 05', 'App 06', 'Cài đặt']);
  assert.deepEqual(h.home(), ['a3', 'a0', 'a1', 'a2', 'a4', 'a5', 'a6']);
  assert.deepEqual(h.calls.exit, []);                     // not off to the calendar with an app in hand
  assert.equal(h.Launcher.arranging(), true);
});

test('launcher: while arranging the focus stays among the apps: no "Cài đặt", no other screen, no drawer, no digits', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(5);
  h.Launcher.arrange(true);
  h.tap('right');
  h.tap('right');
  h.tap('right');
  assert.equal(h.rowFocus(), 'App 06');
  for (let i = 0; i < 9; i++) h.tap('left');
  assert.equal(h.rowFocus(), 'App 00');
  for (const k of ['up', 'down']) {
    for (const phase of ['down', 'repeat', 'up']) assert.equal(h.key(k, phase), true, k + ' ' + phase);
  }
  assert.equal(h.Launcher.openDock(1), false);
  assert.deepEqual(h.calls.exit, []);
  assert.deepEqual(h.calls.launch, []);
  assert.equal(h.Launcher.drawerOpen(), false);
  assert.equal(h.Launcher.arranging(), true);
  assert.equal(h.home(), null);
  for (const k of ['red', 'green', 'yellow', 'blue', '1', '7', '0', 'chup', 'play']) assert.equal(h.key(k), false, k);
  assert.equal(h.Launcher.arranging(), true);
  h.Launcher.focus(7);                               // home.js asking for "Cài đặt" gets the last app
  assert.equal(h.rowFocus(), 'App 06');
});

test('launcher: Back leaves arrange mode; with an app in hand they put it down where it is', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(2);
  h.Launcher.arrange(true);
  assert.equal(h.key('back'), true);
  assert.equal(h.Launcher.arranging(), false);
  assert.equal(h.rowFocus(), 'App 02');                   // Back left the mode; it did not also jump to the first tile
  h.Launcher.arrange(true);
  h.tap('ok');
  h.tap('right');
  h.tap('back');                                          // Back while holding
  assert.equal(h.Launcher.arranging(), false);
  assert.equal(h.dock.classList.contains('dkMoving'), false);
  assert.equal(all(h.dock, 'dkMove').length, 0);
  assert.deepEqual(h.home(), ['a0', 'a1', 'a3', 'a2', 'a4', 'a5', 'a6']);
  assert.equal(h.rowFocus(), 'App 02');
  h.Launcher.arrange(true);
  h.tap('ok');
  h.tap('left');
  assert.equal(h.key('back'), true);
  h.key('back', 'repeat');                                // the key is still down: it does not go on to the first tile
  h.key('back', 'up');
  assert.equal(h.Launcher.arranging(), false);
  assert.deepEqual(h.home(), ['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6']);
  h.tap('ok');                                            // OK opens apps again
  assert.deepEqual(h.calls.launch.map((c) => c.id), ['a2']);
  assert.equal(h.Launcher.openDock(1), true);
});

test('launcher: blur() ends arrange mode, and what was moved is kept', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(0);
  h.Launcher.arrange(true);
  h.tap('ok');
  h.tap('right');
  h.Launcher.blur();
  assert.equal(h.Launcher.arranging(), false);
  assert.equal(h.dock.classList.contains('dkArrange'), false);
  assert.equal(h.dock.classList.contains('dkMoving'), false);
  assert.deepEqual(h.home(), ['a1', 'a0', 'a2', 'a3', 'a4', 'a5', 'a6']);
  h.Launcher.focus();
  assert.equal(h.rowFocus(), 'App 00');
  assert.equal(all(h.dock, 'dkMove').length, 0);
});

test('launcher: OK held 600 ms on an app of the row enters arrange mode with that app picked up', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(1);
  h.key('ok', 'down');
  t.mock.timers.tick(599);
  assert.equal(h.Launcher.arranging(), false);
  t.mock.timers.tick(1);
  assert.equal(h.Launcher.arranging(), true);
  assert.equal(h.dock.classList.contains('dkMoving'), true);
  assert.equal(all(h.dock, 'dkMove').length, 1);
  h.key('ok', 'repeat');                                  // the OK that is still down does not put it down again
  h.key('ok', 'up');
  assert.equal(h.dock.classList.contains('dkMoving'), true);
  assert.deepEqual(h.calls.launch, []);
  h.tap('right');
  assert.deepEqual(h.home(), ['a0', 'a2', 'a1', 'a3', 'a4', 'a5', 'a6']);
  h.tap('ok');                                            // put down: the mode stays, as when it is entered with yellow
  assert.equal(h.Launcher.arranging(), true);
  assert.equal(h.dock.classList.contains('dkMoving'), false);
  h.tap('back');
  assert.equal(h.Launcher.arranging(), false);
  assert.equal(h.rowFocus(), 'App 01');
});

test('launcher: "Cài đặt" cannot be picked up, and a hold that lost its tile arranges nothing', (t) => {
  const h = boot(t);
  h.load(many(9));
  h.Launcher.focus(7);
  h.key('ok', 'down');                                    // opens the drawer at once
  t.mock.timers.tick(600);
  assert.equal(h.Launcher.arranging(), false);
  h.key('ok', 'up');
  h.tap('back');
  h.Launcher.focus(2);
  h.key('ok', 'down');
  h.Launcher.blur();                                      // the settings sheet came up under the finger
  t.mock.timers.tick(600);
  h.Launcher.focus();
  assert.equal(h.Launcher.arranging(), false);
  h.key('ok', 'up');
  assert.deepEqual(h.calls.launch, []);
  h.key('ok', 'down');
  h.tap('right');                                         // another key: the press is off
  t.mock.timers.tick(600);
  assert.equal(h.Launcher.arranging(), false);
});

test('launcher: a row without apps cannot be arranged: a toast says why', (t) => {
  const h = boot(t, { stored: { home: [] } });
  h.load(many(9));
  h.Launcher.focus(0);
  assert.equal(h.Launcher.arrange(true), false);
  assert.equal(h.Launcher.arranging(), false);
  assert.equal(h.dock.classList.contains('dkArrange'), false);
  assert.equal(h.toast(), 'Trang chủ chưa có ứng dụng nào.');   // red does nothing on Trang chủ
  assert.equal(h.rowFocus(), 'Cài đặt');
});

test('launcher: with no app on Trang chủ, arrange(true) over the drawer leaves the drawer as it is and says why', (t) => {
  const h = boot(t, { stored: { home: [] } });
  h.load(many(9));
  h.Launcher.openDrawer();
  assert.equal(h.Launcher.arrange(true), false);
  assert.equal(h.Launcher.drawerOpen(), true);
  assert.equal(h.toast(), 'Trang chủ chưa có ứng dụng nào. Bấm phím đỏ để chọn.');
  h.tap('red');
  assert.equal(h.Launcher.arrange(true), false);
  assert.equal(h.Launcher.picking(), true);
  assert.equal(h.toast(), 'Trang chủ chưa có ứng dụng nào.');   // red would leave the mode here
});

test('launcher: arrange(true) over an open drawer closes the drawer first', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(2);
  h.tap('down');
  assert.equal(h.Launcher.arrange(true), true);
  assert.equal(h.Launcher.drawerOpen(), false);
  assert.equal(h.doc.body.classList.contains('drOpen'), false);
  assert.equal(h.rowFocus(), 'App 02');
  h.Launcher.openDrawer();
  h.tap('blue');                        // and a drawer opened over the mode ends the mode
  assert.equal(h.Launcher.arranging(), false);
  assert.equal(h.doc.body.classList.contains('dkArrange'), false);
});

test('launcher: a list that arrives while arranging keeps the mode; an app in hand that was uninstalled is let go', (t) => {
  const h = boot(t);
  h.load(many(9));
  h.Launcher.focus(2);
  h.Launcher.arrange(true);
  h.tap('ok');
  h.tap('left');                                          // App 02 in hand, second place; this stores the row
  h.answer(many(9).concat(app('new', 'Mới', 9999)), false);
  assert.equal(h.Launcher.arranging(), true);
  assert.equal(h.dock.classList.contains('dkMoving'), true);
  assert.equal(h.rowFocus(), 'App 02');
  assert.deepEqual(h.dockNames().slice(0, 3), ['App 00', 'App 02', 'App 01']);   // the owner's row, not the default one
  h.answer(many(9).filter((a) => a.id !== 'a2'), false);
  assert.equal(h.Launcher.arranging(), true);
  assert.equal(h.dock.classList.contains('dkMoving'), false);
  assert.equal(all(h.dock, 'dkMove').length, 0);
  assert.equal(h.rowFocus(), 'App 01');                   // the same place in the row
  h.tap('right');
  assert.deepEqual(h.dockNames().slice(0, 3), ['App 00', 'App 01', 'App 03']);   // the arrow moved the focus, not an app
  h.answer([], false);                                    // nothing left to arrange
  assert.equal(h.Launcher.arranging(), false);
  assert.equal(h.dock.classList.contains('dkArrange'), false);
});

test('launcher: <body> has class dkArrange exactly while the row is being arranged (the arrow hint steps aside)', (t) => {
  // The frame of the mode stands where the hint is; drawer.css hides it on this class.
  const h = boot(t);
  const marked = () => h.doc.body.classList.contains('dkArrange');
  h.load(many(20));
  h.Launcher.focus(0);
  assert.equal(marked(), false);
  h.key('ok', 'down');
  t.mock.timers.tick(599);
  assert.equal(marked(), false);                          // not before the app is picked up
  t.mock.timers.tick(1);
  h.key('ok', 'up');
  assert.equal(marked(), true);
  h.tap('right');
  assert.equal(marked(), true);
  h.tap('ok');                                            // put down: the mode is still on
  assert.equal(marked(), true);
  h.tap('back'); assert.equal(marked(), false);
  h.Launcher.arrange(true); assert.equal(marked(), true);
  h.Launcher.blur(); assert.equal(marked(), false);       // the row lost the keys
  h.Launcher.focus(0);
  h.Launcher.arrange(true); assert.equal(marked(), true);
  h.Launcher.reset(); assert.equal(marked(), false);      // resume
  h.Launcher.focus(0);
  h.Launcher.arrange(true); assert.equal(marked(), true);
  h.Launcher.pick(); assert.equal(marked(), false);       // pick mode covers the row
  h.tap('back');
  h.tap('down');                                          // nothing in the drawer sets it
  h.hold(900);
  assert.equal(marked(), false);
  assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'app', 'css', 'drawer.css'), 'utf8'),
    /body\.dkArrange #edgeD \{ visibility: hidden; \}/);
});

// ---- resume --------------------------------------------------------------------------------------

test('launcher: reset() shuts the drawer without sliding, and the row is on tile 0', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(4);
  h.Launcher.pick();
  h.tap('down');
  h.Launcher.reset();
  assert.equal(h.Launcher.drawerOpen(), false);
  assert.equal(h.drawer.classList.contains('open'), false);
  assert.equal(h.drawer.classList.contains('drNow'), false);   // only for the instant of closing
  assert.equal(h.doc.body.classList.contains('drOpen'), false);
  assert.equal(h.rowFocus(), 'App 00');                   // the row had the focus before the drawer
  h.Launcher.blur();
  h.Launcher.focus();
  assert.equal(h.rowFocus(), 'App 00');
});

test('launcher: reset() marks nothing when the row did not have the focus', (t) => {
  const h = boot(t);
  h.load(many(9));
  h.Launcher.focus(7);
  h.tap('up');                                            // on the tabs now
  h.Launcher.pick();
  h.Launcher.reset();
  assert.equal(h.rowFocus(), null);
  h.Launcher.focus();                                     // "where it was" is tile 0 after a reset
  assert.equal(h.rowFocus(), 'App 00');
});

test('launcher: reset() forgets a held OK', (t) => {
  const h = boot(t);
  h.load(many(9));
  h.Launcher.focus(2);
  h.key('ok', 'down');
  h.Launcher.reset();
  t.mock.timers.tick(5000);
  h.key('ok', 'up');
  assert.deepEqual(h.calls.launch, []);
  assert.equal(h.Launcher.arranging(), false);
});

test('launcher: reset() while an app is in hand ends arrange mode and keeps the row as it was arranged', (t) => {
  const h = boot(t);
  h.load(many(9));
  h.Launcher.focus(2);
  h.hold(700);                                            // the shortcut: App 02 in hand
  h.tap('left');
  assert.deepEqual(h.dockNames().slice(0, 3), ['App 00', 'App 02', 'App 01']);
  h.Launcher.reset();
  assert.equal(h.Launcher.arranging(), false);
  assert.equal(h.dock.classList.contains('dkArrange'), false);
  assert.equal(h.dock.classList.contains('dkMoving'), false);
  assert.equal(all(h.dock, 'dkMove').length, 0);
  assert.deepEqual(h.dockNames().slice(0, 3), ['App 00', 'App 02', 'App 01']);
  assert.deepEqual(h.home(), ['a0', 'a2', 'a1', 'a3', 'a4', 'a5', 'a6']);
  assert.equal(h.rowFocus(), 'App 00');
  h.tap('ok');
  assert.deepEqual(h.calls.launch.map((c) => c.id), ['a0']);
});

test('launcher: reset() in pick mode shuts the drawer, ends the mode at once and keeps what was chosen', (t) => {
  const h = boot(t);
  h.load(many(20));
  h.Launcher.focus(3);
  h.Launcher.pick();
  h.tap('ok');                                            // App 00 off the row
  h.Launcher.reset();
  assert.equal(h.Launcher.drawerOpen(), false);
  assert.equal(h.Launcher.picking(), false);
  assert.equal(h.drawer.classList.contains('drPick'), false);
  assert.equal(h.title(), 'Tất cả ứng dụng');
  assert.deepEqual(h.home(), ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']);
  h.Launcher.focus(0);
  assert.equal(h.rowFocus(), 'App 01');
  h.tap('down');                                          // the drawer opened next is the plain one
  assert.equal(h.Launcher.picking(), false);
  h.tap('ok');
  assert.deepEqual(h.calls.launch.map((c) => c.id), ['a0']);
});

test('launcher: the row and the hint under it show once the apps are there', (t) => {
  const h = boot(t), shown = () => h.doc.body.classList.contains('dkUp');
  h.Launcher.load();
  assert.equal(shown(), false);
  h.answer(many(3), true);
  assert.equal(shown(), true);
});

test('launcher: a TV that does not list its apps in time gets the row with "Cài đặt" alone', (t) => {
  const h = boot(t), shown = () => h.doc.body.classList.contains('dkUp');
  h.Launcher.load();
  t.mock.timers.tick(3999);
  assert.equal(shown(), false);
  t.mock.timers.tick(1);
  assert.equal(shown(), true);
  assert.deepEqual(h.dockNames(), ['Cài đặt']);
  h.answer(many(3), false);
  assert.equal(h.dockNames().length, 4);
});

// ---- apps installed meanwhile, and web sites -----------------------------------------------------

test('launcher: an app installed while the drawer is open appears in it, and the focus stays on its app', (t) => {
  const h = boot(t);
  h.load(many(3));
  h.Launcher.openDrawer();
  h.tap('right');
  assert.equal(h.drawerFocus(), 'App 01');
  h.calls.appsChanged();                                  // what Platform says after an install
  h.answer([app('new', 'Aaa', 0)].concat(many(3)), false);
  assert.deepEqual(h.gridNames(), ['Aaa', 'App 00', 'App 01', 'App 02']);
  assert.equal(h.drawerFocus(), 'App 01');
});

test('launcher: the list is read again when the drawer opens; the kept list does not undo what is on screen', (t) => {
  const h = boot(t);
  h.load(many(3));
  assert.equal(h.calls.listApps, 1);
  h.Launcher.openDrawer();
  t.mock.timers.tick(5);
  assert.equal(h.calls.listApps, 2);
  h.answer(many(2), true);
  assert.equal(h.gridNames().length, 3);
  h.answer(many(4), false);
  assert.equal(h.gridNames().length, 4);
});

test('launcher: web sites are in the drawer, never on Home by themselves, and the TV is not told of them', (t) => {
  const h = boot(t, { config: { hidden: ['vn'], sites: [{ name: 'VnExpress', url: 'https://vnexpress.net/', added: 5 * DAY }] } });
  h.load([dated('a', 'App', 9 * DAY), dated('z', 'Zing', DAY)]);
  assert.deepEqual(h.gridNames(), ['App', 'VnExpress', 'Zing']);
  assert.deepEqual(h.dockNames(), ['App', 'Zing', 'Cài đặt']);
  assert.deepEqual(h.calls.known.pop().map((a) => a.id), ['a', 'z']);

  // Picked for Home and opened from there, like an app.
  h.Launcher.pick();
  h.tap('right');
  h.tap('ok');
  assert.deepEqual(h.home(), ['a', 'z', 'web:https://vnexpress.net/']);
  h.Launcher.closeDrawer();
  h.Launcher.openDock(3);
  assert.deepEqual(h.calls.sites, [{ url: 'https://vnexpress.net/', returnHome: true }]);
  assert.deepEqual(h.calls.launch, []);

  h.Core.settings.drawerSort = 'recent';
  h.Core.emit('settings', 'drawerSort');
  t.mock.timers.tick(2100);                               // the closed drawer is drawn again in idle time
  assert.deepEqual(h.gridNames(), ['App', 'VnExpress', 'Zing']);

  // Taken away on the phone: gone from both.
  global.CONFIG.sites = [];
  h.Core.emit('settings', 'profile');
  t.mock.timers.tick(2100);
  assert.deepEqual(h.dockNames(), ['App', 'Zing', 'Cài đặt']);
  assert.deepEqual(h.gridNames(), ['App', 'Zing']);
});

test('launcher: a site asks for its icon again on the next load of the same list, on the row and in the grid; an app does not', (t) => {
  const url = 'https://vnexpress.net/', id = 'web:' + url;
  const h = boot(t, { config: { sites: [{ name: 'VnExpress', url }] }, stored: { home: ['a0', id] } });
  h.load(many(1));
  assert.deepEqual(h.dockNames(), ['App 00', 'VnExpress', 'Cài đặt']);
  h.calls.mounts.length = 0;
  h.load(many(1));
  assert.deepEqual(h.calls.mounts, [id + '@160', id + '@152']);
});

test('launcher: a newer version is marked on "Cài đặt" until it is installed', (t) => {
  const h = boot(t);
  h.load(many(2));
  const marked = () => all(h.dock, 'dkNew').length;
  assert.deepEqual(all(h.dock, 'dkSettings')[0].children.map((e) => [e.className, e.textContent]).pop(), ['dkBadge', 'Bản mới']);
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'app', 'css', 'drawer.css'), 'utf8');
  assert.match(css, /\n\.dkBadge \{\n  display: none;/);
  assert.match(css, /\n\.dkNew \.dkBadge \{ display: block; \}/);
  assert.deepEqual([marked(), h.dockNames()], [0, ['App 00', 'App 01', 'Cài đặt']]);
  h.Core.emit('update', '1.3.0');
  assert.deepEqual([marked(), h.dockNames()], [1, ['App 00', 'App 01', 'Cài đặt']]);
  h.load(many(3));
  assert.equal(marked(), 1, 'still there when the row is drawn again');
  h.Core.emit('update', '');
  assert.equal(marked(), 0);
});
