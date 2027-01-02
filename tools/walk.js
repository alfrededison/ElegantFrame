#!/usr/bin/env node
/*
 * Đi hết bảng điều hướng của app thật (app/index.html) bằng phím thật trong Chromium và kiểm tra kết quả từ DOM.
 * Sau mỗi bước còn kiểm tra: chỉ một dấu tiêu điểm trên màn hình, không có chữ nào nhỏ hơn 22px.
 *
 *   python3 tools/preview.py 8810 &
 *   node tools/walk.js http://127.0.0.1:8810                  # mỗi bước PASS hoặc FAIL; có FAIL thì mã thoát là 1
 *   node tools/walk.js http://127.0.0.1:8810 --only resume    # chỉ các nhóm có tên chứa "resume"
 *
 * Phím: mũi tên, Enter = OK, Escape = Back, R G Y B = phím màu, PageUp / PageDown = CH+ / CH−, phím số.
 * Mỗi nhóm bắt đầu trên một trang mới với dự báo, giờ (20:15 thứ Sáu 25/12/2026, Hà Nội) và hình nền cố định, không
 * cần mạng, nên lần chạy nào cũng ra cùng kết quả. tools/shots.js dùng chung trang này.
 */
'use strict';

function findPlaywright() {
  try { return require('playwright'); } catch (e) { /* not next to this file: the global install */ }
  const root = require('child_process').execSync('npm root -g').toString().trim();
  return require(require('path').join(root, 'playwright'));
}

const NOW = '2026-12-25T20:15:00+07:00';
const PLACE = '21.03,105.85';   // CONFIG.locations[0]

/** The fixed forecast: Hà Nội at 20:15, 19°, AQI 142 (the object Weather.start hands out). */
function forecast() {
  const off = 25200, at = Date.parse(NOW), first = Date.parse('2026-12-25T20:00:00+07:00');
  const temps = [19, 18.6, 18.2, 17.8, 17.5, 17.2, 16.9, 16.7, 16.5, 16.3, 16.2, 16.5, 17.2, 18.2, 19.2, 20, 20.6, 21, 20.9, 20.4, 19.6, 18.9, 18.4, 18];
  const rain = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 30, 45, 50, 40];
  const code = [2, 3, 3, 2, 2, 51], day = [false, false, false, true, true, true];
  const days = [   // date, code, max, min, rain %, wind, direction, sunrise, sunset, uv, mm
    ['2026-12-25', 2, 22, 16, 10, 12, 45, '06:32', '17:21', 4, 0], ['2026-12-26', 51, 21, 16, 50, 14, 45, '06:32', '17:22', 3, 0.8],
    ['2026-12-27', 53, 18, 14, 65, 18, 45, '06:32', '17:22', 2, 2.1], ['2026-12-28', 61, 16, 12, 80, 22, 0, '06:33', '17:23', 1, 6.5],
    ['2026-12-29', 3, 16, 11, 25, 16, 0, '06:33', '17:23', 2, 0], ['2026-12-30', 0, 19, 11, 5, 10, 90, '06:33', '17:24', 5, 0],
    ['2026-12-31', 0, 21, 12, 5, 9, 90, '06:34', '17:25', 5, 0]];
  return {
    v: 2, at, loc: PLACE, utcOffset: off, temp: 19, feels: 18, humidity: 78, wind: 12, windDir: 45, uv: 4, code: 3, isDay: false, rainIn: null,
    hours: temps.map((t, i) => ({ time: first + i * 3600000, temp: t, code: code[Math.floor(i / 4)], isDay: day[Math.floor(i / 4)], rain: rain[i] })),
    days: days.map((d) => ({ date: d[0], code: d[1], max: d[2], min: d[3], rain: d[4], rainMm: d[10], sunrise: d[7], sunset: d[8], uvMax: d[9], windMax: d[5], windDir: d[6] })),
    aqi: 142, pm25: 52, aqiAt: at
  };
}

/**
 * A page with the app in it. o.settings: stored settings on top of {language: 'vi', wallpaper: 'family'};
 * o.store: other elegantframe.* keys ({home: […]}); o.weather: false = no forecast; o.allow: a RegExp of
 * remote URLs the preview's proxy may fetch (none without it); o.now: another instant; o.path: another page of app/; o.before(page): runs before the page loads.
 * Returns {page, errors, close()}; errors collects console errors and page errors (a refused request is not one).
 */
async function openApp(browser, base, o) {
  o = o || {};
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('page: ' + (e.stack || e.message)));
  await page.route('**/proxy?**', (r) => {
    if (o.allow && o.allow.test(decodeURIComponent(r.request().url()))) return r.continue();
    return r.fulfill({ status: 502, body: 'offline (tools/walk.js)' });
  });
  await page.clock.install({ time: new Date(o.now || NOW) });
  const w = forecast();
  const store = { settings: Object.assign({ language: 'vi', wallpaper: 'family' }, o.settings) };
  if (o.weather !== false) { store['weather.last'] = w; store['weather.places'] = { [PLACE]: w }; }
  Object.assign(store, o.store);
  // Once per tab: a reload inside a group must find what the app itself stored.
  await page.addInitScript((s) => {
    if (sessionStorage.getItem('walk.seeded')) return;
    sessionStorage.setItem('walk.seeded', '1');
    Object.keys(s).forEach((k) => localStorage.setItem('elegantframe.' + k, JSON.stringify(s[k])));
  }, store);
  if (o.before) await o.before(page);
  await page.goto(base.replace(/\/$/, '') + (o.path || '/index.html'));
  await page.waitForFunction(() => window.ElegantFrameDebug && document.querySelectorAll('#dock .dkTile').length > 0);
  await page.waitForTimeout(o.settle === undefined ? 500 : o.settle);
  return { page, errors, close: () => ctx.close() };
}

/** In the open settings sheet: to the row with this label, among the rows that show or in the group that has it. */
async function toSettingsRow(page, label) {
  const tap = (k) => page.keyboard.press(k);
  const see = () => page.evaluate(() => {
    const inside = document.querySelector('#settings').classList.contains('inside');
    const rows = Array.from(document.querySelectorAll(inside ? '#settingsPane .inputRow' : '#settings .setGroup'));
    return { inside, at: rows.findIndex((e) => e.classList.contains('focused')), labels: rows.map((e) => e.querySelector('.lbl, .sgName').textContent),
      groups: document.querySelectorAll('#settings .setGroup:not(.direct)').length };
  });
  const walkTo = async (from, to) => { for (let i = from; i !== to; i += to > from ? 1 : -1) await tap(to > from ? 'ArrowDown' : 'ArrowUp'); };
  let s = await see();
  if (s.labels.indexOf(label) === -1) {
    while (s.inside) { await tap('Escape'); s = await see(); }
    for (let g = 0; g < s.groups && s.labels.indexOf(label) === -1; g++) {
      if (s.inside) { await tap('Escape'); s = await see(); }
      await walkTo(s.at, g);
      await tap('Enter');
      s = await see();
    }
  }
  if (s.labels.indexOf(label) === -1) return false;
  await walkTo(s.at, s.labels.indexOf(label));
  return true;
}

/** What the screen shows, read from the DOM only (plus which mode the launcher says it is in). */
function snapshot(page) {
  return page.evaluate(() => {
    const q = (s, r) => (r || document).querySelector(s);
    const all = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));
    const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
    const shown = (el) => !!el && !el.closest('.hidden') && getComputedStyle(el).visibility !== 'hidden';
    const laid = (el) => shown(el) && el.getClientRects().length > 0;   // also not under a display: none
    const indexOf = (list, pred) => { for (let i = 0; i < list.length; i++) if (pred(list[i])) return i; return -1; };
    const css = (el, p) => getComputedStyle(el)[p];
    // The entries of a key legend, as read: "OK Xem ngày" for a key named in an outline, "Hôm nay" after a colour dot.
    const keys = (el) => (laid(el) ? all('.lg', el).map((e) => {
      const cap = text(q('.lgCap', e));
      return (cap ? cap + ' ' : '') + text(e).slice(cap.length).trim();
    }) : []);

    const s = {};
    s.page = q('#track').getAttribute('data-page');
    s.pagesOn = all('.page.on').map((e) => e.id);
    s.pagesSeen = all('.page').filter((e) => css(e, 'visibility') !== 'hidden' && Number(css(e, 'opacity')) > 0.5).map((e) => e.id);
    s.track = css(q('#track'), 'transform');
    s.body = document.body.className;
    s.tabsShown = css(q('#tabs'), 'visibility') !== 'hidden' && Number(css(q('#tabs'), 'opacity')) > 0.5;
    s.tabOn = (q('.tab.on') || { getAttribute() { return null; } }).getAttribute('data-page');
    s.tabFocus = (q('.tab.focused') || { getAttribute() { return null; } }).getAttribute('data-page');
    s.arrow = laid(q('#edgeD'));   // the hint that Down opens all the apps
    const tiles = all('#dock .dkRow .dkTile');
    s.dock = indexOf(tiles, (e) => !!q('.dkIcon.focused', e));
    s.dockNames = tiles.map((e) => text(q('.dkName', e)));
    s.arrange = q('#dock').classList.contains('dkArrange') && document.body.classList.contains('dkArrange');
    s.dockMoving = q('#dock').classList.contains('dkMoving') && !!q('#dock .dkIcon.dkMove');
    s.dkMode = laid(q('#dock .dkMode')) ? text(q('#dock .dkMode')) : '';
    s.dkKeys = keys(q('#dock .dkKeys'));
    const cols = all('#pageWx .wpDay');
    s.wxDay = indexOf(cols, (e) => e.classList.contains('focused'));
    s.wxSel = indexOf(cols, (e) => e.classList.contains('sel'));
    s.wxSelText = s.wxSel === -1 ? '' : text(cols[s.wxSel]);
    s.wxTitle = text(q('#pageWx .wpTitle'));
    s.wxKeys = keys(q('#wpKeys'));
    s.wxClock = !!q('#wpClock');
    s.drawer = q('#drawer').classList.contains('open');
    const grid = all('#drawer .drApp');
    s.drApp = indexOf(grid, (e) => !!q('.drIcon.focused', e));
    s.drNames = grid.map((e) => text(q('.drName', e)));
    s.drPicked = grid.filter((e) => e.classList.contains('drPicked')).map((e) => text(q('.drName', e)));
    s.drChecks = grid.filter((e) => laid(q('.drCheck', e))).length;   // badges drawn: in pick mode one per app
    s.drInput = indexOf(all('#drawer .drIn'), (e) => e.classList.contains('focused'));
    s.drInputs = all('#drawer .drIn .drInName').map(text);
    s.drInputsShown = laid(q('#drawer .drInputs'));
    s.drMore = [laid(q('#drawer .drMoreL')), laid(q('#drawer .drMoreR'))];
    s.drTitle = text(q('#drawer .drTitle'));
    s.drCount = laid(q('#drawer .drCount')) ? text(q('#drawer .drCount')) : '';
    s.drKeys = keys(q('#drawer .drLegend'));
    s.drNote = laid(q('#drawer .drNote'));
    s.pick = !!(window.Launcher && Launcher.picking());
    s.pickLook = q('#drawer').classList.contains('drPick');
    s.sort = Core.settings.drawerSort;
    const stored = (k) => { try { return JSON.parse(localStorage.getItem('elegantframe.' + k)); } catch (e) { return undefined; } };
    s.home = stored('home');
    s.keys = ElegantFrameDebug.state().keys;
    const sheet = q('#settings');
    s.settings = shown(sheet);
    s.setTitle = text(q(sheet.classList.contains('inside') ? '#settingsTitle' : '#settings .sheetSide .sheetHead'));
    s.setInside = sheet.classList.contains('inside');   // among the rows of a group; else the rows are the groups
    const rows = all(s.setInside ? '#settingsPane .inputRow, #settingsPane .thTile' : '#settings .setGroup');
    s.setRow = indexOf(rows, (e) => e.classList.contains('focused'));
    s.setLabels = rows.map((e) => text(q('.lbl, .sgName', e)));
    s.setLabel = s.setRow === -1 ? '' : s.setLabels[s.setRow];
    s.setValue = s.setRow === -1 ? '' : text(q('.val', rows[s.setRow]));
    s.setTick = s.setRow !== -1 && !!q('.val svg', rows[s.setRow]);
    s.setup = shown(q('#setupPanel'));
    s.setupPin = text(q('#spPin'));
    s.setupUrl = text(q('#spUrl'));
    s.gallery = shown(q('#gallery'));
    s.glItems = all('#glGrid .glItem').length;
    s.glFocus = text(q('#glGrid .glImg.focused + .glCap'));
    s.glFocused = all('#glGrid .glImg.focused').length;
    s.glMenu = shown(q('#glMenu'));
    s.glRow = indexOf(all('#glMenu .glRow'), (e) => e.classList.contains('focused'));
    s.glRows = all('#glMenu .glRow .glRowLabel').map(text);
    s.calDetail = !!q('#calendar.day') && shown(q('#calDetail'));
    s.calSel = text(q('#calGrid .cell.sel b'));
    s.calTitle = text(q('#calTitle'));
    s.calKeys = keys(q('#calKeys'));
    s.dayKeys = keys(q('#calDetail .dHint'));
    s.toast = q('#toast').classList.contains('shown') ? text(q('#toast')) : '';
    const tr = q('#toast').getBoundingClientRect();
    s.toastBox = { left: Math.round(tr.left), right: Math.round(tr.right), top: Math.round(tr.top), bottom: Math.round(tr.bottom) };
    s.sheetBottom = s.settings ? Math.round(sheet.getBoundingClientRect().bottom) : 0;
    s.clock = text(q('#clock'));
    s.dateLine = text(q('#dateLine'));
    s.lunarLine = q('#lunarLine').closest('.hidden') ? '' : text(q('#lunarLine'));   // also under the settings sheet, which hides the page
    s.timeline = all('#timeline .hmEv').map(text);

    // Key legends that are on the screen: of the page that shows, of the open drawer, of a mode. (A page sliding
    // away and a drawer sliding shut still have theirs for a moment: not counted.)
    s.legends = all('.legend').filter((e) => {
      if (!laid(e)) return false;
      const pg = e.closest('.page'), dr = e.closest('#drawer');
      return !(pg && !pg.classList.contains('on')) && !(dr && !dr.classList.contains('open'));
    }).map((e) => e.parentElement.id || e.parentElement.className);

    // Who has the remote, top layer first; and any focus mark left showing in a layer under it.
    const marks = {
      tabs: s.tabFocus !== null && s.tabsShown, dock: s.dock !== -1, wx: s.wxDay !== -1,
      drawer: s.drawer && (s.drApp !== -1 || s.drInput !== -1), settings: s.settings && s.setRow !== -1
    };
    s.owner = s.setup ? 'setup' : s.glMenu ? 'menu' : s.gallery ? 'gallery' : s.settings ? 'settings' : s.drawer ? 'drawer' :
      marks.tabs ? 'tabs' : s.page === 'cal' ? 'cal' : marks.wx ? 'wx' : marks.dock ? 'dock' : 'none';
    const under = { setup: [], menu: [], gallery: [], settings: ['tabs', 'dock', 'wx'], drawer: ['tabs', 'dock', 'wx'],
      tabs: ['dock', 'wx'], cal: ['tabs', 'dock', 'wx'], wx: ['tabs', 'dock'], dock: ['tabs', 'wx'], none: [] }[s.owner];
    s.stray = under.filter((k) => marks[k]);

    // No text on the screen is smaller than 22px.
    s.small = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!n.nodeValue.trim() || !el || el.closest('script, style') || !shown(el)) continue;
      if (parseFloat(css(el, 'fontSize')) < 22) s.small.push(text(el).slice(0, 40));
    }
    return s;
  });
}

// ---- the walk ----------------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  const base = args.find((a) => /^https?:\/\//.test(a));
  const only = args.indexOf('--only') !== -1 ? args[args.indexOf('--only') + 1] : '';
  if (!base) { console.error('usage: node tools/walk.js <preview URL> [--only <part of a group name>]'); process.exit(2); }

  const browser = await findPlaywright().chromium.launch();
  let passed = 0, failed = 0, page = null, app = null, group = '';
  const allErrors = [];

  const wait = (ms) => page.waitForTimeout(ms);
  /** One press and release. */
  const tap = async (k, times) => { for (let i = 0; i < (times || 1); i++) { await page.keyboard.press(k); } await wait(40); };
  /** From the Home row to the page beside it, by way of the tabs; `ms` = until the page change is over. */
  const toWx = async (ms) => { await tap('ArrowUp'); await tap('ArrowRight'); await wait(ms || 520); };
  const toCal = async (ms) => { await tap('ArrowUp'); await tap('ArrowLeft'); await wait(ms || 520); };
  /** Back from the page beside: to the tabs, "Trang chủ" focused; pageToRow: and down to the row. */
  const leavePage = async (ms) => { await tap('Escape'); await wait(ms || 520); };
  const pageToRow = async (ms) => { await leavePage(ms); await tap('ArrowDown'); };
  const onTabs = (s) => s.page === 'home' && s.pagesSeen.join() === 'pageHome' && s.owner === 'tabs' && s.tabFocus === 'home' && s.tabsShown;
  const snap = () => snapshot(page);

  function report(ok, name, detail) {
    if (ok) passed++; else failed++;
    console.log((ok ? 'PASS  ' : 'FAIL  ') + group + ' · ' + name + (ok || !detail ? '' : '\n        ' + detail));
  }

  /** Do something, then check the screen. test(s) returns true, or false / a string saying what is wrong. */
  async function step(name, act, test) {
    let s = null, verdict;
    try {
      if (act) await act();
      s = await snap();
      verdict = test(s);
      if (verdict === true && s.stray.length) verdict = 'a focus mark is still showing under "' + s.owner + '": ' + s.stray.join(', ');
      if (verdict === true && s.small.length) verdict = 'text under 22px: ' + s.small.join(' | ');
      // The picture stays clear: Trang chủ shows a key legend only while its row is being arranged.
      if (verdict === true && s.page === 'home' && !s.drawer && !s.arrange && s.legends.length) verdict = 'a key legend shows on Trang chủ at rest: ' + s.legends.join(', ');
    } catch (e) { verdict = 'threw: ' + (e && e.message || e); }
    const brief = s ? JSON.stringify({ page: s.page, owner: s.owner, keys: s.keys, dock: s.dock, tab: s.tabFocus, wx: s.wxDay, drawer: s.drawer,
      drApp: s.drApp, drInput: s.drInput, pick: s.pick, arrange: s.arrange, held: s.dockMoving, count: s.drCount, sort: s.sort, settings: s.settings, row: s.setLabel,
      setup: s.setup, gallery: s.gallery, menu: s.glMenu, toast: s.toast }) : '';
    report(verdict === true, name, (typeof verdict === 'string' ? verdict + '  ' : '') + brief);
    return s;
  }

  async function begin(name, o) {
    if (app) { allErrors.push.apply(allErrors, app.errors.map((e) => name + ' ← ' + e)); await app.close(); }
    group = name;
    app = await openApp(browser, base, o);
    page = app.page;
  }
  const runs = (name) => !only || name.toLowerCase().indexOf(only.toLowerCase()) !== -1;

  /** The app goes to the background and comes back: the TV's visibilitychange pair, or the service's appcontrol. */
  async function resume(how) {
    await page.clock.fastForward(1500);   // the guard against the two events of one return
    await page.evaluate((kind) => {
      if (kind === 'appcontrol') { window.dispatchEvent(new Event('appcontrol')); return; }
      Object.defineProperty(document, 'hidden', { configurable: true, get() { return true; } });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
      if (kind === 'both') window.dispatchEvent(new Event('appcontrol'));
    }, how || 'visibility');
    await wait(60);
  }

  /** The page was loaded again: wait for the row as openApp does. */
  async function reload() {
    await page.reload();
    await page.waitForFunction(() => window.ElegantFrameDebug && document.querySelectorAll('#dock .dkTile').length > 0);
    await wait(600);
  }

  const toRow = (label) => toSettingsRow(page, label);

  /** In the open drawer: the arrows that lead to the app of this name (a row at a time, then along it). */
  async function toApp(name) {
    for (let i = 0; i < 40; i++) {
      const s = await snap(), to = s.drNames.indexOf(name), at = s.drApp;
      if (to === -1 || at === -1) return false;
      if (to === at) return true;
      const rows = Math.floor(to / 8) - Math.floor(at / 8);
      await tap(rows > 0 ? 'ArrowDown' : rows < 0 ? 'ArrowUp' : to > at ? 'ArrowRight' : 'ArrowLeft');
    }
    return false;
  }
  /** OK held for `ms`, with the repeats a remote sends meanwhile. */
  async function hold(ms) {
    await page.keyboard.down('Enter');
    for (let t = 250; t < ms; t += 250) { await wait(250); await page.keyboard.down('Enter'); }
    await wait(ms % 250 || 250);
  }
  /** The settings sheet, from the row (or the tabs) of Trang chủ: its tile is the last one. */
  async function sheet() {
    let s = await snap();
    if (s.owner === 'tabs') { await tap('ArrowDown'); s = await snap(); }
    if (s.dock < s.dockNames.length - 1) await tap('ArrowRight', s.dockNames.length - 1 - s.dock);
    await tap('Enter');
  }
  /** Arrange mode, and pick mode, by way of the drawer (yellow, red). Back leaves pick mode for the drawer, then the drawer. */
  async function arrange() { await tap('ArrowDown'); await tap('y'); }
  async function pick() { await tap('ArrowDown'); await tap('r'); }
  const wallUrl = () => page.evaluate(() => ElegantFrameDebug.wall.state().url);
  /** What the TV says of its apps, as the launcher lists them: [{id, title, at}] in the default order. */
  const tvApps = () => page.evaluate(() => new Promise((done) => Platform.listApps((list) => done({
    apps: Launcher.defaultOrder(list, CONFIG).map((a) => ({ id: a.id, title: a.title, at: a.installedAt })) }))));

  const collator = new Intl.Collator('vi', { sensitivity: 'accent', numeric: true });
  const byName = (names) => names.length > 1 && names.every((n, i) => i === 0 || collator.compare(names[i - 1], n) <= 0);
  const same = (a, b) => a.join('\n') === b.join('\n');
  const has = (list, items) => items.every((t) => list.indexOf(t) !== -1);
  const home0 = (s) => s.page === 'home' && s.pagesOn.join() === 'pageHome' && s.owner === 'dock' && s.dock === 0 && !s.arrange && s.keys === 'home:row';
  const calm = (s) => !s.drawer && !s.settings && !s.setup && !s.gallery && !s.pick && !s.arrange;

  // ---- Row ---------------------------------------------------------------------------------------
  if (runs('row')) {
    await begin('Row');
    let s = await step('boot: Trang chủ, first icon focused, tab "Trang chủ" marked, no key legend', null,
      (s) => home0(s) && calm(s) && s.tabOn === 'home' && s.tabsShown && s.dockNames.length === 8 && s.clock === '20:15' && s.legends.length === 0 && s.arrow && s.dockNames[7] === 'Cài đặt');
    const names = s.dockNames;
    await step('Right → next icon', () => tap('ArrowRight'), (s) => s.owner === 'dock' && s.dock === 1);
    await step('Left → previous icon', () => tap('ArrowLeft'), (s) => s.owner === 'dock' && s.dock === 0);
    await step('Down → drawer, first app focused', () => tap('ArrowDown'), (s) => s.owner === 'drawer' && s.drApp === 0 && s.dock === -1 && !s.pick);
    await step('Back closes the drawer, the row has the tile it left from', async () => { await tap('ArrowRight'); await tap('Escape'); },
      (s) => s.owner === 'dock' && s.dock === 0 && !s.drawer);
    await step('2 → launches the second dock app', () => tap('2'), (s) => s.toast === 'Xem thử: mở ' + names[1] && s.dock === 0);
    await step('7 → launches the seventh dock app', () => tap('7'), (s) => s.toast === 'Xem thử: mở ' + names[6]);
    await page.clock.fastForward(3000);
    await step('8, 9, 0 → nothing (seven apps in the row)', async () => { await tap('8'); await tap('9'); await tap('0'); }, (s) => s.toast === '' && home0(s));
    await step('Up from a middle tile → tabs, "Trang chủ" focused', async () => { await tap('ArrowRight', 2); await tap('ArrowUp'); },
      (s) => s.owner === 'tabs' && s.tabFocus === 'home' && s.page === 'home');
    await step('Down from the tabs → the row, same tile', () => tap('ArrowDown'), (s) => s.owner === 'dock' && s.dock === 2);
    await step('Up from the second-last tile → the tabs too', async () => { await tap('ArrowRight', 4); await tap('ArrowUp'); }, (s) => s.owner === 'tabs' && s.tabFocus === 'home');
    await step('…and from the last tile; Down → that tile', async () => {
      await tap('ArrowDown'); await tap('ArrowRight'); await tap('ArrowUp'); const a = await snap(); await tap('ArrowDown'); if (a.owner !== 'tabs') throw new Error('Up gave ' + a.owner);
    }, (s) => s.owner === 'dock' && s.dock === 7);
    await step('OK on "Cài đặt" → the settings sheet, first row', () => tap('Enter'), (s) => s.owner === 'settings' && s.setRow === 0 && s.setTitle === 'Cài đặt' && !s.drawer);
    await step('Back → the row, on "Cài đặt"', () => tap('Escape'), (s) => s.owner === 'dock' && s.dock === 7 && !s.settings);
    await step('Right at the last tile → round to the first icon, still Trang chủ', async () => { await tap('ArrowRight'); await wait(520); },
      (s) => home0(s) && s.pagesOn.join() === 'pageHome' && s.pagesSeen.join() === 'pageHome' && s.tabsShown);
    await step('Left at the first icon → round to "Cài đặt"', async () => { await tap('ArrowLeft'); await wait(520); },
      (s) => s.page === 'home' && s.pagesSeen.join() === 'pageHome' && s.owner === 'dock' && s.dock === 7);
    await step('Back in the row → the first icon', () => tap('Escape'), home0);
    await step('Up, Left → Lịch, tabs hidden; no arrow at its edge', async () => { await toCal(); if (await page.$('#calEdge, #wpEdge')) throw new Error('an edge arrow is there'); },
      (s) => s.page === 'cal' && s.pagesOn.join() === 'pageCal' && s.pagesSeen.join() === 'pageCal' && s.owner === 'cal' && !s.tabsShown && s.calSel === '25');
    await step('Back at month level → Trang chủ, on the tabs', () => leavePage(), onTabs);
    await step('Back again → the row, on its tile', () => tap('Escape'), home0);
    await step('a held Right stops at the last tile, it does not go round', async () => {
      await page.keyboard.down('ArrowRight');
      for (let i = 0; i < 12; i++) await page.keyboard.down('ArrowRight');
      await page.keyboard.up('ArrowRight');
    }, (s) => s.page === 'home' && s.owner === 'dock' && s.dock === 7);
    await tap('Escape');

    // OK: release opens, 600 ms held is the shortcut into arrange mode.
    await page.clock.fastForward(3000);
    await step('OK down on an app → nothing yet', () => page.keyboard.down('Enter'), (s) => s.toast === '' && !s.dockMoving && home0(s));
    await step('OK released → the app opens', async () => { await wait(150); await page.keyboard.up('Enter'); },
      (s) => s.toast === 'Xem thử: mở ' + names[0] && !s.dockMoving && !s.arrange);
    await page.clock.fastForward(3000);
    await step('OK held 600 ms → arrange mode with that app picked up, nothing opens', () => hold(700),
      (s) => s.arrange && s.dockMoving && s.toast === '' && s.dock === 0 && s.keys === 'home:arrange' && s.dkMode === 'Sắp xếp Trang chủ');
    await step('…and its release does nothing', () => page.keyboard.up('Enter'), (s) => s.arrange && s.dockMoving && s.toast === '' && s.dock === 0);
    await step('Right moves the app one place', () => tap('ArrowRight'),
      (s) => s.dockMoving && s.dock === 1 && s.dockNames[0] === names[1] && s.dockNames[1] === names[0]);
    await step('OK puts it down; the mode stays on', () => tap('Enter'), (s) => s.arrange && !s.dockMoving && s.toast === '' && s.dock === 1 && s.dockNames[1] === names[0]);
    await step('Back leaves the mode: frame and legend gone, the focus on that app', () => tap('Escape'),
      (s) => !s.arrange && s.owner === 'dock' && s.dock === 1 && s.keys === 'home:row' && s.legends.length === 0 && s.arrow);
    await step('OK released after a short press opens the app again (the row is back to normal)', async () => { await tap('Enter'); },
      (s) => s.toast === 'Xem thử: mở ' + names[0] && !s.arrange);
    await page.clock.fastForward(3000);
    await step('the order is kept after a reload', reload, (s) => home0(s) && s.dockNames.slice(0, 2).join() === [names[1], names[0]].join());
    // A press that began before the page was loaded again is not a new press (input.js).
    await step('OK still down when the page reloads opens nothing and arranges nothing', async () => {
      await page.keyboard.down('Enter'); await reload();
      await page.keyboard.down('Enter'); await wait(350); await page.keyboard.down('Enter'); await wait(450); await page.keyboard.up('Enter');
    }, (s) => s.toast === '' && !s.arrange && !s.dockMoving && home0(s));
    await step('…and the next tap opens the app', () => tap('Enter'), (s) => s.toast === 'Xem thử: mở ' + names[1] && !s.arrange);
  }

  // ---- Arrange mode -------------------------------------------------------------------
  if (runs('arrange')) {
    await begin('Arrange');
    const names = (await snap()).dockNames, apps = names.slice(0, 7);
    await step('Down, yellow → arrange mode: frame, name of the mode, legend; nothing held; the arrow hint steps aside', arrange,
      (s) => s.arrange && !s.dockMoving && s.owner === 'dock' && s.dock === 0 && s.keys === 'home:arrange' && s.dkMode === 'Sắp xếp Trang chủ' &&
        same(s.dkKeys, ['OK Nhấc lên', 'Back Xong']) && !s.arrow && s.toast === '');
    await step('Right ×9 → the focus stops on the seventh app: "Cài đặt" is no place here', () => tap('ArrowRight', 9),
      (s) => s.arrange && !s.dockMoving && s.dock === 6 && same(s.dockNames, names));
    await step('OK picks the app up: lifted, and the legend says how to move it', () => tap('Enter'),
      (s) => s.arrange && s.dockMoving && s.dock === 6 && s.toast === '' && same(s.dkKeys, ['Trái / Phải Di chuyển', 'OK Đặt xuống', 'Back Xong']));
    await step('Left ×9 → it is the first tile (the left end)', () => tap('ArrowLeft', 9),
      (s) => s.dockMoving && s.dock === 0 && same(s.dockNames, [apps[6]].concat(apps.slice(0, 6), ['Cài đặt'])));
    await step('…and every step was saved at once', null, (s) => Array.isArray(s.home) && s.home.length === 7);
    const firstSaved = (await snap()).home;
    await step('Right ×9 → the right end: seventh place, never past "Cài đặt"', () => tap('ArrowRight', 9),
      (s) => s.dockMoving && s.dock === 6 && same(s.dockNames, names) && s.home.join() !== firstSaved.join());
    await step('Up, Down, digits and the four colour keys do nothing while arranging', async () => {
      const before = await wallUrl();
      for (const k of ['ArrowUp', 'ArrowDown', '3', 'r', 'g', 'y', 'b']) await tap(k);
      await wait(300);
      if ((await wallUrl()) !== before) throw new Error('green changed the wallpaper');
    }, (s) => s.arrange && s.dockMoving && s.owner === 'dock' && s.dock === 6 && !s.drawer && !s.settings && s.toast === '' && s.page === 'home');
    await step('Left ×2, OK puts it down: the row is in the new order, the mode stays on', async () => { await tap('ArrowLeft', 2); await tap('Enter'); },
      (s) => s.arrange && !s.dockMoving && s.dock === 4 && same(s.dockNames, apps.slice(0, 4).concat([apps[6], apps[4], apps[5], 'Cài đặt'])));
    const order1 = apps.slice(0, 4).concat([apps[6], apps[4], apps[5]]);
    await step('Left now moves the focus, not an app', () => tap('ArrowLeft', 3), (s) => s.arrange && !s.dockMoving && s.dock === 1 && same(s.dockNames.slice(0, 7), order1));
    await step('OK picks up a second app; Right; OK puts it down', async () => { await tap('Enter'); await tap('ArrowRight'); await tap('Enter'); },
      (s) => s.arrange && !s.dockMoving && s.dock === 2 && s.dockNames[2] === order1[1] && s.dockNames[1] === order1[2] && s.toast === '');
    const order2 = [order1[0], order1[2], order1[1]].concat(order1.slice(3));
    await step('Back → out of the mode; the row keeps the order and the focus', () => tap('Escape'),
      (s) => !s.arrange && s.owner === 'dock' && s.dock === 2 && s.keys === 'home:row' && same(s.dockNames.slice(0, 7), order2) && s.legends.length === 0);
    await step('the row is a row again: Down opens the drawer, sorted by name whatever the row\'s order', () => tap('ArrowDown'),
      (s) => s.owner === 'drawer' && byName(s.drNames));
    await tap('Escape');
    await page.clock.fastForward(3000);
    await step('OK held 600 ms on the third app → the mode, that app in hand', async () => { await hold(700); await page.keyboard.up('Enter'); },
      (s) => s.arrange && s.dockMoving && s.dock === 2 && s.toast === '');
    await step('Back while holding → the app is put down where it is and the mode ends', async () => { await tap('ArrowRight'); await tap('Escape'); },
      (s) => !s.arrange && !s.dockMoving && s.owner === 'dock' && s.dock === 3 && s.dockNames[3] === order2[2] && s.dockNames[2] === order2[3]);
    const order3 = order2.slice(0, 2).concat([order2[3], order2[2]], order2.slice(4));
    await step('resume while holding → Trang chủ at rest, what was moved is kept', async () => { await arrange(); await tap('ArrowLeft', 9); await tap('Enter'); await tap('ArrowRight'); await resume(); },
      (s) => home0(s) && calm(s) && !s.dockMoving && s.dockNames[1] === order3[0] && s.dockNames[0] === order3[1] && s.legends.length === 0);
    const order4 = [order3[1], order3[0]].concat(order3.slice(2));
    await step('the order is kept after a reload', reload, (s) => home0(s) && same(s.dockNames.slice(0, 7), order4));
    await step('from "Cài đặt": Down, yellow → arrange mode, the focus on the last app', async () => { await tap('ArrowRight', 7); await arrange(); },
      (s) => s.arrange && s.page === 'home' && s.owner === 'dock' && s.dock === 6);
    await step('Back → the row', () => tap('Escape'), (s) => s.page === 'home' && s.owner === 'dock' && s.dock === 6 && !s.arrange);
    await step('Cài đặt → Sắp xếp Trang chủ: the sheet closes, the row is arranged', async () => { await sheet(); await toRow('Sắp xếp Trang chủ'); await tap('Enter'); },
      (s) => !s.settings && s.page === 'home' && s.arrange && s.owner === 'dock');
    await step('…and Back ends it', () => tap('Escape'), (s) => !s.arrange && s.owner === 'dock' && s.keys === 'home:row');
  }

  // ---- Pick mode ----------------------------------------------------------------------
  if (runs('pick')) {
    await begin('Pick');
    const names = (await snap()).dockNames, apps = names.slice(0, 7);
    let s = await step('Cài đặt → Ứng dụng ở Trang chủ → the drawer in pick mode: its title, 7/7, a badge on every app, a check on the seven, no Nguồn vào', async () => { await sheet(); await toRow('Ứng dụng ở Trang chủ'); await tap('Enter'); },
      (s) => s.pick && s.pickLook && s.owner === 'drawer' && s.drApp === 0 && s.drTitle === 'Chọn ứng dụng cho Trang chủ' && s.drCount === '7/7' &&
        same(s.drPicked.slice().sort(), apps.slice().sort()) && s.drChecks === s.drNames.length && !s.drInputsShown && s.drNote &&
        same(s.drKeys, ['OK Thêm / bỏ', 'Xong', 'Sắp xếp Trang chủ', 'Xếp: Theo tên']) && /\bdrPick\b/.test(s.body));
    const all = s.drNames, others = all.filter((n) => apps.indexOf(n) === -1);
    await step('Down past the last row stays in the grid', () => tap('ArrowDown', 6), (s) => s.pick && s.drApp !== -1 && s.drInput === -1);
    await step('Up past the first row does not leave the mode', () => tap('ArrowUp', 8), (s) => s.pick && s.drawer && s.drApp !== -1 && s.drApp < 8);
    await step('OK on an eighth app → nothing changes; a toast under the grid says the row is full', async () => { await toApp(others[0]); await tap('Enter'); },
      (s) => s.pick && s.drCount === '7/7' && same(s.dockNames, names) && /đã đủ 7 ứng dụng/.test(s.toast) && s.toastBox.top > 900 && s.toastBox.bottom <= 1080);
    await page.clock.fastForward(3000);
    await step('OK on an app that is on Home takes it off: the row is redrawn at once, saved, nothing opens', async () => { await toApp(apps[1]); await tap('Enter'); },
      (s) => s.pick && s.drCount === '6/7' && s.dockNames.length === 7 && s.dockNames.indexOf(apps[1]) === -1 && s.drPicked.indexOf(apps[1]) === -1 &&
        s.home.length === 6 && s.toast === '');
    await step('…and it is still in the drawer', null, (s) => s.drNames.indexOf(apps[1]) !== -1 && same(s.drNames, all));
    await step('OK on another app adds it at the END of the row', async () => { await toApp(others[0]); await tap('Enter'); },
      (s) => s.pick && s.drCount === '7/7' && s.dockNames[6] === others[0] && s.dockNames[7] === 'Cài đặt' && s.drPicked.indexOf(others[0]) !== -1 && s.toast === '');
    await step('two off, two on: they stand in the order they were added', async () => {
      await toApp(apps[0]); await tap('Enter'); await toApp(apps[2]); await tap('Enter');
      await toApp(others[2]); await tap('Enter'); await toApp(others[1]); await tap('Enter');
    }, (s) => s.drCount === '7/7' && same(s.dockNames, [apps[3], apps[4], apps[5], apps[6], others[0], others[2], others[1], 'Cài đặt']));
    const row1 = [apps[3], apps[4], apps[5], apps[6], others[0], others[2], others[1]];
    await step('green switches the sort in this mode too; the checks follow their apps', () => tap('g'),
      (s) => s.pick && s.sort === 'recent' && s.drApp === 0 && !same(s.drNames, all) && same(s.drPicked.slice().sort(), row1.slice().sort()) && s.drKeys[3] === 'Xếp: Mới cài trước');
    await step('…and back', () => tap('g'), (s) => s.pick && s.sort === 'name' && same(s.drNames, all));
    await step('blue and the digits do nothing here', async () => { await tap('b'); await tap('1'); },
      (s) => s.pick && s.owner === 'drawer' && s.drApp !== -1 && s.toast === '' && same(s.dockNames.slice(0, 7), row1));
    await step('Back leaves the mode: the drawer closes, the row has the focus where it was', () => tap('Escape'),
      (s) => !s.drawer && !s.pick && s.owner === 'dock' && s.dock === 7 && !/\bdrPick\b/.test(s.body) && same(s.dockNames.slice(0, 7), row1));
    await step('the apps taken off Home are in "Tất cả ứng dụng" as before', () => tap('ArrowDown'),
      (s) => s.owner === 'drawer' && !s.pick && !s.pickLook && s.drTitle === 'Tất cả ứng dụng' && same(s.drNames, all) && has(s.drNames, [apps[0], apps[1], apps[2]]) && s.drInputsShown);
    await step('red in the drawer → pick mode on (the same grid, the focus stays)', async () => { await tap('ArrowRight', 2); await tap('r'); },
      (s) => s.pick && s.drawer && s.drApp === 2 && s.drCount === '7/7' && !s.drInputsShown);
    await step('red again → the plain drawer, still open', () => tap('r'), (s) => !s.pick && s.drawer && s.owner === 'drawer' && s.drApp === 2 && s.drInputsShown);
    await step('red, then Back → back to the drawer it was switched on in, not closed', async () => { await tap('r'); await tap('Escape'); }, (s) => !s.pick && s.drawer && s.drApp === 2);
    await step('Back → the row', () => tap('Escape'), (s) => !s.drawer && s.owner === 'dock');
    await step('yellow in pick mode → the mode ends, the drawer closes, the row is arranged', async () => { await pick(); await tap('y'); },
      (s) => !s.drawer && !s.pick && s.arrange && s.owner === 'dock');
    await step('Back → the row; OK on "Cài đặt" → the settings sheet', async () => { await tap('Escape'); await sheet(); }, (s) => !s.arrange && s.owner === 'settings');
    await step('Cài đặt → "Ứng dụng ở Trang chủ" shows 7/7', () => toRow('Ứng dụng ở Trang chủ'), (s) => s.setLabel === 'Ứng dụng ở Trang chủ' && s.setValue === '7/7');
    await step('…OK → the sheet closes and pick mode opens', () => tap('Enter'), (s) => !s.settings && s.pick && s.owner === 'drawer' && s.drCount === '7/7');
    await step('all seven off → the row is only "Cài đặt", 0/7', async () => { for (const n of row1) { await toApp(n); await tap('Enter'); } },
      (s) => s.pick && s.drCount === '0/7' && same(s.dockNames, ['Cài đặt']) && s.drPicked.length === 0 && same(s.home, []));
    await step('yellow now: no mode, pick mode stays open and a toast says why', () => tap('y'),
      (s) => s.pick && s.drawer && !s.arrange && s.toast === 'Trang chủ chưa có ứng dụng nào.');
    await page.clock.fastForward(3000);
    await step('Back; yellow in the plain drawer → it stays open, the toast names the red key', async () => { await tap('Escape'); await tap('ArrowDown'); await tap('y'); },
      (s) => !s.arrange && s.drawer && !s.pick && s.toast === 'Trang chủ chưa có ứng dụng nào. Bấm phím đỏ để chọn.');
    await page.clock.fastForward(3000);
    await step('Cài đặt → Sắp xếp Trang chủ → the row, and a toast says why it is not arranged', async () => { await tap('Escape'); await sheet(); await toRow('Sắp xếp Trang chủ'); await tap('Enter'); },
      (s) => !s.arrange && !s.drawer && !s.settings && s.owner === 'dock' && s.toast === 'Trang chủ chưa có ứng dụng nào.');
    await page.clock.fastForward(3000);
    await step('red; two apps on → the row has them, in that order', async () => { await pick(); await toApp(others[3]); await tap('Enter'); await toApp(apps[0]); await tap('Enter'); await tap('Escape', 2); },
      (s) => !s.drawer && same(s.dockNames, [others[3], apps[0], 'Cài đặt']) && s.owner === 'dock');
    await step('the row is kept after a reload', reload, (s) => home0(s) && same(s.dockNames, [others[3], apps[0], 'Cài đặt']));
    await step('resume in pick mode → Trang chủ, the drawer closed, the mode off, what was chosen kept', async () => { await pick(); await toApp(apps[1]); await tap('Enter'); await resume(); },
      (s) => home0(s) && calm(s) && same(s.dockNames, [others[3], apps[0], apps[1], 'Cài đặt']) && !/\bdrPick\b/.test(s.body));
    await step('…the drawer opens plain next time', () => tap('ArrowDown'), (s) => s.owner === 'drawer' && !s.pick && !s.pickLook && s.drTitle === 'Tất cả ứng dụng');
  }

  // ---- Tabs --------------------------------------------------------------------------------------
  if (runs('tabs')) {
    await begin('Tabs');
    await tap('ArrowRight', 2);
    await step('Up → tabs', () => tap('ArrowUp'), (s) => s.owner === 'tabs' && s.tabFocus === 'home');
    await step('Right → Thời tiết, "Hôm nay" focused; the tab bar is not on that page', async () => { await tap('ArrowRight'); await wait(520); },
      (s) => s.page === 'wx' && s.pagesSeen.join() === 'pageWx' && s.owner === 'wx' && s.wxDay === 0 && s.tabFocus === null && !s.tabsShown);
    await step('Left on "Hôm nay" → nothing', async () => { await tap('ArrowLeft', 2); await wait(520); }, (s) => s.page === 'wx' && s.owner === 'wx' && s.wxDay === 0);
    await step('Back → Trang chủ, on the tabs', () => leavePage(), onTabs);
    await step('Left → Lịch; Back, Right → Thời tiết: from page to page by way of the tabs', async () => {
      await tap('ArrowLeft'); await wait(520); const a = await snap(); await leavePage(); await tap('ArrowRight'); await wait(520); if (a.owner !== 'cal') throw new Error('Left gave ' + a.owner);
    }, (s) => s.page === 'wx' && s.pagesSeen.join() === 'pageWx' && s.owner === 'wx' && s.wxDay === 0 && !s.tabsShown);
    await step('a held Back stops on the tabs, it does not go on to the row', async () => {
      await page.keyboard.down('Escape'); for (let i = 0; i < 6; i++) await page.keyboard.down('Escape'); await page.keyboard.up('Escape'); await wait(520);
    }, onTabs);
    await step('Down → the row, on the tile it was on', () => tap('ArrowDown'), (s) => s.owner === 'dock' && s.dock === 2);
    await step('Up, OK → the row', async () => { await tap('ArrowUp'); await tap('Enter'); }, (s) => s.owner === 'dock' && s.dock === 2);
    await step('Up, Up → still the tabs: nothing is above them', () => tap('ArrowUp', 2), (s) => s.owner === 'tabs' && s.tabFocus === 'home');
    await step('Back → the row', () => tap('Escape'), (s) => s.owner === 'dock' && s.dock === 2);
    await step('Up, Left from "Trang chủ" → Lịch', async () => { await tap('ArrowUp'); await tap('ArrowLeft'); await wait(520); },
      (s) => s.page === 'cal' && s.owner === 'cal' && !s.tabsShown && s.pagesSeen.join() === 'pageCal');
    await pageToRow();
    await step('a click on the arrow under the row → the drawer, as Down does', () => page.click('#edgeD'), (s) => s.owner === 'drawer' && s.drApp === 0);
    await step('Back → the row', () => tap('Escape'), (s) => s.owner === 'dock' && s.arrow);
  }

  // ---- Calendar ----------------------------------------------------------------------------------
  if (runs('calendar')) {
    await begin('Calendar');
    await toCal();
    await step('opens on today; the legend names OK, CH±, yellow, blue and Back', null,
      (s) => s.page === 'cal' && s.calSel === '25' && /12/.test(s.calTitle) && !s.calDetail &&
        same(s.calKeys, ['OK Xem ngày', 'CH± Đổi tháng', 'Hôm nay', 'Chủ đề', 'Back Trang chủ']));
    const fits = () => page.evaluate(() => Array.from(document.querySelectorAll('#calKeys, #dKeys')).every((e) => e.scrollWidth <= e.clientWidth));
    report(await fits(), 'the legend fits its line');
    const title = (await snap()).calTitle;
    await step('Right → next day', () => tap('ArrowRight'), (s) => s.calSel === '26' && s.page === 'cal');
    await step('Down → a week later', () => tap('ArrowDown'), (s) => s.calSel === '2' && s.calTitle !== title);
    await step('Up → a week earlier', () => tap('ArrowUp'), (s) => s.calSel === '26' && s.calTitle === title);
    await step('Left → previous day', () => tap('ArrowLeft'), (s) => s.calSel === '25');
    await step('OK → day detail, with a legend of its own', async () => { await tap('Enter'); await wait(300); }, (s) => s.calDetail && s.page === 'cal' && s.dayKeys.length >= 3 && s.calKeys.length === 0);
    report(await fits(), 'the legend of the detail fits its line');
    await step('Up and Down in the detail → the same day', () => tap('ArrowDown').then(() => tap('ArrowUp')), (s) => s.calDetail && s.calSel === '25');
    await step('Right in the detail → next day', () => tap('ArrowRight'), (s) => s.calDetail && s.calSel === '26');
    await step('Back → the month again (still Lịch)', () => tap('Escape'), (s) => !s.calDetail && s.page === 'cal' && s.calSel === '26');
    await step('CH+ → previous month', () => tap('PageUp'), (s) => s.calTitle !== title && /11/.test(s.calTitle));
    await step('CH− → next month', () => tap('PageDown'), (s) => s.calTitle === title);
    await step('green → next month (no wallpaper change)', () => tap('g'), (s) => s.calTitle !== title && s.toast === '' && s.page === 'cal');
    await step('red → previous month', () => tap('r'), (s) => s.calTitle === title);
    await step('yellow → today', async () => { await tap('PageDown'); await tap('y'); }, (s) => s.calTitle === title && s.calSel === '25');
    await step('digits do nothing here', () => tap('3'), (s) => s.toast === '' && s.owner === 'cal' && s.calSel === '25');
    await step('Back at month level → Trang chủ, on the tabs; Down → the row', async () => { await leavePage(); const a = await snap(); await tap('ArrowDown'); if (!onTabs(a)) throw new Error('Back gave ' + a.owner); }, home0);
  }

  // ---- Weather -----------------------------------------------------------------------------------
  if (runs('weather')) {
    await begin('Weather');
    await toWx();
    await step('opens on "Hôm nay": a legend for blue and Back, no clock, no tab bar', null,
      (s) => s.page === 'wx' && s.owner === 'wx' && s.wxDay === 0 && s.wxSel === 0 && s.wxTitle === 'Bây giờ' && same(s.legends, ['wpKeys']) && same(s.wxKeys, ['Chủ đề', 'Back Trang chủ']) && !s.wxClock && !s.tabsShown);
    await step('Right → next day, the left panel follows', () => tap('ArrowRight'), (s) => s.wxDay === 1 && s.wxSel === 1 && s.wxTitle !== 'Bây giờ');
    await step('Right ×8 → stops on the seventh day', () => tap('ArrowRight', 8), (s) => s.wxDay === 6 && s.page === 'wx');
    await step('Left → previous day', () => tap('ArrowLeft'), (s) => s.wxDay === 5);
    await step('Up, Down, OK, digits and red, green and yellow → nothing', async () => {
      const before = await wallUrl();
      for (const k of ['ArrowUp', 'ArrowDown', 'Enter', '4', 'r', 'g', 'y']) await tap(k);
      await wait(400);
      if ((await wallUrl()) !== before) throw new Error('green changed the wallpaper');
    }, (s) => s.page === 'wx' && s.owner === 'wx' && s.wxDay === 5 && s.wxSel === 5 && s.toast === '' && calm(s));
    await step('Back → Trang chủ, on the tabs', () => leavePage(), onTabs);
    await step('back on Thời tiết: "Hôm nay" again', () => toWx(), (s) => s.owner === 'wx' && s.wxDay === 0 && s.wxSel === 0);
    await step('a held Left stops on "Hôm nay", and so does the next press', async () => {
      await tap('ArrowRight', 3);
      await page.keyboard.down('ArrowLeft');
      for (let i = 0; i < 10; i++) await page.keyboard.down('ArrowLeft');
      await page.keyboard.up('ArrowLeft'); await tap('ArrowLeft'); await wait(520);
    }, (s) => s.page === 'wx' && s.owner === 'wx' && s.wxDay === 0);
    // The day that is selected stays that date when the columns move up at midnight.
    await step('Right ×3 selects 28/12', () => tap('ArrowRight', 3), (s) => s.wxDay === 3 && /28\/12/.test(s.wxSelText));
    await step('midnight passes: the selection and the focus stay on 28/12, now the third column', async () => {
      await page.clock.pauseAt(new Date('2026-12-25T23:59:30+07:00')); await page.clock.resume(); await page.clock.fastForward(60000); await wait(300);
    }, (s) => s.page === 'wx' && /28\/12/.test(s.wxSelText) && s.wxSel === 2 && s.wxDay === 2);
  }

  // ---- Drawer ------------------------------------------------------------------------------------
  if (runs('drawer')) {
    await begin('Drawer');
    const tv = await tvApps();
    const dateOf = (name) => { const a = tv.apps.find((x) => x.title === name); return a && a.at > 0 ? a.at : 0; };
    const newestFirst = (names) => names.every((n, i) => i === 0 || dateOf(names[i - 1]) >= dateOf(n));
    await tap('ArrowDown');
    let s = await step('open: first app, every app by name, the colour keys in a legend, inputs listed', null,
      (s) => s.owner === 'drawer' && s.drApp === 0 && s.drNames.length === tv.apps.length && s.drNames.length > 16 && byName(s.drNames) && s.sort === 'name' &&
        s.drInputs.join() === 'Truyền hình,HDMI 1,HDMI 2' && s.drTitle === 'Tất cả ứng dụng' && same(s.drKeys, ['Chọn cho Trang chủ', 'Sắp xếp Trang chủ', 'Xếp: Theo tên', 'Nguồn vào']) &&
        !s.pick && s.drChecks === 0 && s.drCount === '' && !s.drNote);
    const names = s.drNames, n = names.length, lastRow = Math.floor((n - 1) / 8) * 8;
    const layers = () => page.evaluate(() => {
      const css = (id, p) => getComputedStyle(document.getElementById(id))[p];
      return [css('drawer', 'transform'), css('drawer', 'visibility'), css('pageHome', 'visibility'), css('tabs', 'visibility'), css('dock', 'visibility')].join(' | ');
    });
    await wait(520);
    let got = await layers();
    report(got === 'matrix(1, 0, 0, 1, 0, 0) | visible | hidden | hidden | hidden', 'the drawer has slid up (translateY 0); the page, tabs and row under it are no longer drawn', got);
    await tap('Escape');
    got = await layers();
    report(/\| visible \| visible \| visible \| visible$/.test(got), 'closing: the page, tabs and row are back at once', got);
    await wait(520);
    got = await layers();
    report(got === 'matrix(1, 0, 0, 1, 0, 1080) | hidden | visible | visible | visible', 'closed: the drawer is parked below the screen and not drawn', got);
    await tap('ArrowDown');
    await step('Right → next app', () => tap('ArrowRight'), (s) => s.drApp === 1);
    await step('Down → the app below', () => tap('ArrowDown'), (s) => s.drApp === 9);
    await step('Left → previous app', () => tap('ArrowLeft'), (s) => s.drApp === 8);
    await step('Left at the start of a row → stays', () => tap('ArrowLeft'), (s) => s.drApp === 8);
    await step('Up → the app above', () => tap('ArrowUp'), (s) => s.drApp === 0);
    await step('Right ×9 → stops at the end of the row', () => tap('ArrowRight', 9), (s) => s.drApp === 7);
    await step('Down to the last row', () => tap('ArrowDown', Math.floor((n - 1) / 8)), (s) => s.drApp === Math.min(n - 1, lastRow + 7));
    await step('Down from the last row → Nguồn vào', () => tap('ArrowDown'), (s) => s.owner === 'drawer' && s.drInput !== -1 && s.drApp === -1);
    await step('Left ×3 → first card; Right → second', async () => { await tap('ArrowLeft', 3); await tap('ArrowRight'); }, (s) => s.drInput === 1);
    await step('OK on an input → switches source', () => tap('Enter'), (s) => s.toast === 'Xem thử: chuyển sang HDMI 1' && s.drawer);
    await step('OK on "Truyền hình" → live TV', async () => { await tap('ArrowLeft'); await tap('Enter'); }, (s) => s.toast === 'Xem thử: mở Truyền hình');
    await step('Up from the inputs → the last row of apps', () => tap('ArrowUp'), (s) => s.drApp === lastRow && s.drInput === -1);
    await step('Up to the first row, Up again → closes', () => tap('ArrowUp', Math.floor((n - 1) / 8) + 1), (s) => !s.drawer && s.owner === 'dock' && s.dock === 0);
    await page.clock.fastForward(3000);
    await step('the OK that opens the sheet from "Cài đặt" does not press its first row', async () => {
      await tap('ArrowRight', 7); await page.keyboard.down('Enter'); await page.keyboard.down('Enter'); await page.keyboard.up('Enter');
    }, (s) => s.owner === 'settings' && s.setRow === 0 && s.setTitle === 'Cài đặt' && s.toast === '');
    await step('Back; Down from "Cài đặt" → the drawer', async () => { await tap('Escape'); await tap('ArrowDown'); }, (s) => s.owner === 'drawer' && s.drApp === 0);
    await step('OK down on an app → nothing yet; released → it opens', async () => { await tap('ArrowRight', 3); await page.keyboard.down('Enter'); await wait(120); await page.keyboard.up('Enter'); },
      (s) => s.toast === 'Xem thử: mở ' + names[3] && s.drawer);
    await page.clock.fastForward(3000);
    await step('OK held 600 ms in the drawer does nothing special…', async () => { await tap('ArrowRight', 4); await hold(700); },
      (s) => s.drawer && s.drApp === 7 && s.toast === '' && !s.arrange && !s.pick && same(s.drNames, names));
    await step('…its release opens the app; the arrows still move the focus, not the app', async () => { await page.keyboard.up('Enter'); await tap('ArrowLeft'); },
      (s) => s.toast === 'Xem thử: mở ' + names[7] && s.drApp === 6 && same(s.drNames, names));
    await page.clock.fastForward(3000);
    await step('green → newest first: saved, the legend says so, the grid starts from its first app', () => tap('g'),
      (s) => s.drawer && s.sort === 'recent' && s.drApp === 0 && newestFirst(s.drNames) && !same(s.drNames, names) && s.drNames.length === n && s.drKeys[2] === 'Xếp: Mới cài trước');
    const recent = (await snap()).drNames;
    await step('the Home row is not touched by the sort', async () => { await tap('Escape'); }, (s) => s.owner === 'dock' && s.dockNames.length === 8);
    await step('the sort is kept after a reload, and Cài đặt shows it', async () => { await reload(); await sheet(); await toRow('Xếp Tất cả ứng dụng'); },
      (s) => s.owner === 'settings' && s.setValue === 'Mới cài trước' && s.sort === 'recent');
    await step('Right on that row → Theo tên; Right again → Mới cài trước', async () => { await tap('ArrowRight'); const a = (await snap()).setValue; await tap('ArrowRight'); if (a !== 'Theo tên') throw new Error('first Right gave ' + a); },
      (s) => s.setValue === 'Mới cài trước' && s.sort === 'recent');
    await step('Back; the drawer is still newest first', async () => { await tap('Escape', 2); await tap('ArrowDown'); }, (s) => s.owner === 'drawer' && same(s.drNames, recent));
    await step('green again → by name', () => tap('g'), (s) => s.sort === 'name' && same(s.drNames, names) && s.drApp === 0 && s.drKeys[2] === 'Xếp: Theo tên');
    await step('digits do nothing in the drawer', () => tap('1'), (s) => s.drawer && s.toast === '');
    await step('blue → Nguồn vào, the first card', async () => { await tap('ArrowRight', 2); await tap('b'); }, (s) => s.owner === 'drawer' && s.drInput === 0 && s.drApp === -1 && !s.settings);
    await step('blue again → stays there; Up → the apps', async () => { await tap('b'); const a = await snap(); await tap('ArrowUp'); if (a.drInput !== 0) throw new Error('blue again gave ' + a.drInput); },
      (s) => s.owner === 'drawer' && s.drApp === lastRow && s.drInput === -1);
    await step('yellow → the drawer closes and the Home row is arranged', () => tap('y'), (s) => !s.drawer && s.arrange && s.owner === 'dock' && s.keys === 'home:arrange');
    await step('Back → the row', () => tap('Escape'), (s) => s.owner === 'dock' && !s.arrange && !s.drawer);

    // More cards than fit in Nguồn vào: a mark on the side where others wait.
    await page.evaluate(() => { Platform.listInputs = (cb) => cb([1, 2, 3, 4, 5, 6, 7].map((i) => ({ label: 'HDMI ' + i, connected: i === 1, source: {} }))); });
    await step('eight input cards: a mark on the right says more are waiting', async () => { await tap('ArrowDown'); await tap('b'); await wait(300); },
      (s) => s.owner === 'drawer' && s.drInputs.length === 8 && s.drInput === 0 && s.drMore.join() === 'false,true');
    await step('Right to the last card: the mark is on the left now', async () => { await tap('ArrowRight', 9); await wait(300); },
      (s) => s.drInput === 7 && s.drMore.join() === 'true,false');
  }

  // ---- Colour keys, on every page -----------------------------------------
  if (runs('colour')) {
    await begin('Colour keys');
    let before = await wallUrl();
    const colours = async () => { for (const k of ['r', 'g', 'y', 'b']) await tap(k); await wait(400); };
    const sameWall = async (where) => { const after = await wallUrl(); report(before === after && !!after, where + ': green did not change the wallpaper', before + ' → ' + after); };
    await step('Trang chủ · red, green, yellow and blue on the row → nothing', colours, (s) => home0(s) && calm(s) && s.toast === '');
    await step('…and on the tabs', async () => { await tap('ArrowUp'); await colours(); }, (s) => s.owner === 'tabs' && s.tabFocus === 'home' && calm(s) && s.toast === '');
    await sameWall('Trang chủ');
    await step('arrange mode · nothing either, with an app in hand or not', async () => { await tap('ArrowDown'); await arrange(); await colours(); await tap('Enter'); await colours(); },
      (s) => s.arrange && s.dockMoving && s.dock === 0 && s.toast === '' && !s.drawer && !s.settings);
    await sameWall('arrange mode');
    await tap('Escape');
    await step('the settings sheet, no focus under it', sheet, (s) => s.owner === 'settings' && s.setRow === 0);
    await step('sheet · blue, red, yellow and green do nothing: the sheet stays, no mode, no wallpaper', colours, (s) => s.owner === 'settings' && s.setRow === 0 && s.toast === '' && !s.pick && !s.arrange && !s.drawer);
    await sameWall('the sheet');
    await step('Back, Back → the first tile', () => tap('Escape', 2), home0);

    await step('drawer · red → pick mode on', async () => { await tap('ArrowDown'); await tap('r'); }, (s) => s.drawer && s.pick);
    await step('drawer · red again → off', () => tap('r'), (s) => s.drawer && !s.pick);
    await step('drawer · green → the other sort', () => tap('g'), (s) => s.drawer && s.sort === 'recent');
    await step('drawer · green again → by name', () => tap('g'), (s) => s.drawer && s.sort === 'name');
    await sameWall('the drawer');
    await step('drawer · blue → Nguồn vào', () => tap('b'), (s) => s.drawer && s.drInput === 0 && !s.settings);
    await step('drawer · yellow → the drawer closes, arrange mode', () => tap('y'), (s) => !s.drawer && s.arrange && s.owner === 'dock');
    await step('pick mode · green → the other sort, and back; blue → nothing', async () => { await tap('Escape'); await pick(); await tap('g', 2); await tap('b'); },
      (s) => s.pick && s.owner === 'drawer' && s.sort === 'name' && s.drInput === -1);
    await step('pick mode · yellow → arrange mode', () => tap('y'), (s) => !s.pick && !s.drawer && s.arrange);
    await tap('Escape');

    await step('Thời tiết · red, green and yellow → nothing', async () => {
      await toWx(); await tap('ArrowRight', 2); await tap('r'); await tap('g'); await tap('y'); await wait(400);
    }, (s) => s.owner === 'wx' && s.wxDay === 2 && s.wxSel === 2 && s.toast === '' && calm(s));
    await step('Thời tiết · blue → the themes', () => tap('b'), (s) => s.owner === 'settings' && s.setTitle === 'Chủ đề' && s.setLabel === 'Mặc định' && s.setTick);
    await step('…another theme, Back → the page again, on its day', async () => { await tap('ArrowRight'); await tap('Enter'); await tap('Escape'); },
      (s) => s.owner === 'wx' && s.page === 'wx' && s.wxDay === 2 && !s.settings && s.toast === '');
    report(await page.evaluate(() => document.documentElement.getAttribute('data-theme')) === 'aero', 'the page wears the theme');
    await step('…and back to the default', async () => { await tap('b'); await tap('ArrowLeft'); await tap('Enter'); await tap('Escape'); }, (s) => s.owner === 'wx' && s.wxDay === 2);
    await sameWall('Thời tiết');

    await step('Lịch · blue → the themes; Back → the month again, its keys work', async () => { await tap('Escape'); await wait(520); await toCal(); await tap('b'); const a = await snap(); await tap('Escape'); await tap('ArrowRight'); if (a.setTitle !== 'Chủ đề') throw new Error('blue gave ' + a.owner); },
      (s) => s.owner === 'cal' && s.page === 'cal' && s.calSel === '26' && !s.settings);
    const month = (await snap()).calTitle;
    await step('Lịch · red → previous month', () => tap('r'), (s) => s.calTitle !== month && /11/.test(s.calTitle) && !s.drawer);
    await step('Lịch · green → next month (twice: the month after), no wallpaper change', async () => { await tap('g', 2); }, (s) => s.calTitle !== month && !/11/.test(s.calTitle) && s.toast === '');
    await step('Lịch · yellow → today', () => tap('y'), (s) => s.calTitle === month && s.calSel === '25');
    await step('blue on the day detail → the themes too; Back → the same day', async () => { await tap('Enter'); await tap('b'); const a = await snap(); await tap('Escape'); if (a.setTitle !== 'Chủ đề') throw new Error('blue gave ' + a.owner); },
      (s) => s.owner === 'cal' && s.calDetail && !s.settings);
  }

  // ---- Settings sheet ----------------------------------------------------------------------------
  if (runs('settings')) {
    await begin('Settings');
    await step('OK on "Cài đặt" → the sheet, first group', sheet, (s) => s.owner === 'settings' && s.setLabel === 'Giao diện' && s.setLabels.length === 8 && !s.setInside);
    await step('Down / Up walk the groups', async () => { await tap('ArrowDown', 3); await tap('ArrowUp'); }, (s) => s.setRow === 2);
    const holdDown = async () => {
      await page.keyboard.down('ArrowDown');
      for (let i = 0; i < 30; i++) await page.keyboard.down('ArrowDown');
      await page.keyboard.up('ArrowDown');
    };
    const place = await page.evaluate(() => {
      const r = document.querySelector('#settings').getBoundingClientRect(), seen = (q) => getComputedStyle(document.querySelector(q)).visibility;
      return { left: r.left, right: 1920 - r.right, page: seen('#pageHome'), tabs: seen('#tabs'), title: document.querySelector('#settingsTitle').textContent };
    });
    report(place.left === place.right && place.page === 'hidden' && place.tabs === 'hidden' && place.title === 'Thời tiết',
      'the sheet is centred, Trang chủ is not drawn behind it, the focused group shows its rows', JSON.stringify(place));
    await step('a held Down reaches the last entry and stops', holdDown, (s) => s.setRow === 7 && s.setLabel === 'Điện thoại / máy tính');
    await step('a press of Down there → the first entry, Up → the last again', async () => { await tap('ArrowDown'); const a = await snap(); await tap('ArrowUp'); if (a.setRow !== 0) throw new Error('Down gave ' + a.setLabel); }, (s) => s.setRow === 7);
    await step('Up, OK → the group "Thông tin" opens beside the groups', async () => { await tap('ArrowUp'); await tap('Enter'); }, (s) => s.owner === 'settings' && s.setInside && s.setTitle === 'Thông tin' && s.setLabels[0] === 'Phiên bản' && s.setLabels.indexOf('Có bản mới') === -1);
    await step('a held Down reaches its last row', holdDown, (s) => s.setRow === s.setLabels.length - 1 && s.setLabel === 'Giấy phép phần mềm');
    await wait(260);
    const inView = await page.evaluate(() => {
      const r = document.querySelector('#settings .inputRow.focused').getBoundingClientRect(), v = document.querySelector('#settingsList').getBoundingClientRect();
      return r.top >= v.top - 1 && r.bottom <= v.bottom + 1;
    });
    report(inView, 'the last row is scrolled into view');
    await step('blue in a group does nothing; Back → the groups, on the one that was open', async () => { await tap('b'); await tap('Escape'); }, (s) => s.settings && !s.setInside && s.setTitle === 'Cài đặt' && s.setLabel === 'Thông tin');
    await step('Thời tiết → Right opens the group, Right on "Vị trí" the page in it', async () => { await toRow('Thời tiết'); await tap('ArrowRight', 2); },
      (s) => s.setTitle === 'Thời tiết: vị trí' && s.setLabels.length === 3 && s.setRow === 0 && s.setTick);
    await step('OK on another place → the tick moves', async () => { await tap('ArrowDown'); await tap('Enter'); }, (s) => s.setRow === 1 && s.setTick && s.setTitle === 'Thời tiết: vị trí');
    await step('Left → the group; the value is the new place', () => tap('ArrowLeft'), (s) => s.setTitle === 'Thời tiết' && s.setLabel === 'Vị trí' && s.setValue === 'TP. Hồ Chí Minh');
    await step('Hiện ngày âm: OK switches it off, the line goes', async () => { await toRow('Hiện ngày âm'); await tap('Enter'); }, (s) => s.setValue === 'Tắt' && s.lunarLine === '');
    await step('…Left switches it on again', () => tap('ArrowLeft'), (s) => s.setValue === 'Bật' && s.lunarLine !== '');
    await step('Đồng hồ 24 giờ: off → 8:15', async () => { await toRow('Đồng hồ 24 giờ'); await tap('ArrowRight'); }, (s) => s.clock === '8:15');
    await step('…on → 20:15', () => tap('ArrowRight'), (s) => s.clock === '20:15');
    const look = () => page.evaluate(() => ({ theme: document.documentElement.getAttribute('data-theme'),
      glass: /^url/.test(getComputedStyle(document.documentElement).getPropertyValue('--wallGlass').trim()),
      sheet: (getComputedStyle(document.getElementById('settings')).backgroundImage.match(/\/img\/[\w-]+\.(png|jpg)/) || [''])[0] }));
    await step('Chủ đề: OK → a page of eight pictures, the remote on the theme that is on', async () => { await toRow('Chủ đề'); await tap('Enter'); },
      (s) => s.setTitle === 'Chủ đề' && s.setRow === 0 && s.setTick && same(s.setLabels, ['Mặc định', 'Aero Vista', 'Crystal Glass', 'Kính trong suốt', 'Apple TV', 'Cầu vồng', 'Cầu vồng đêm', 'Khung gỗ']));
    const pictures = await page.evaluate(() => Array.from(document.querySelectorAll('.thTile')).map((e) => {
      const r = e.getBoundingClientRect(), img = e.querySelector('img');
      return { x: Math.round(r.left), y: Math.round(r.top), loaded: img.naturalWidth > 0 };
    }));
    report(pictures.every((p, i) => p.loaded && p.y === pictures[i < 4 ? 0 : 4].y && p.x === pictures[i % 4].x), 'every picture is there, four to a line', JSON.stringify(pictures));
    await step('Right moves, and changes nothing yet', () => tap('ArrowRight'), (s) => s.setLabel === 'Aero Vista' && !s.setTick);
    let seen = await look();
    report(seen.theme === 'classic', 'the theme is as it was', JSON.stringify(seen));
    // [the key that leads there, its name, settings.theme, a blurred copy of the wallpaper is kept, the picture behind the sheet]
    for (const [move, name, key, glass, picture] of [[null, 'Aero Vista', 'aero', true, ''], ['ArrowRight', 'Crystal Glass', 'tvosCrystal', true, ''], ['ArrowRight', 'Kính trong suốt', 'tvosClear', false, ''],
      ['ArrowDown', 'Khung gỗ', 'rainbowWood', false, '/img/wood.jpg'], ['ArrowLeft', 'Cầu vồng đêm', 'rainbowNight', false, '/img/rainbow-night.png'], ['ArrowLeft', 'Cầu vồng', 'rainbow', false, '/img/rainbow.png'],
      ['ArrowLeft', 'Apple TV', 'tvos', true, ''], ['ArrowUp', 'Mặc định', 'classic', false, '']]) {
      await step('OK on ' + name + ' → the tick moves there', async () => { if (move) await tap(move); await tap('Enter'); }, (s) => s.setLabel === name && s.setTick && s.setTitle === 'Chủ đề');
      seen = await look();
      report(seen.theme === key && seen.glass === glass && seen.sheet === picture, 'the page wears it at once', JSON.stringify(seen));
    }
    await step('Left on the first of a line → the group, on "Chủ đề"', () => tap('ArrowLeft'), (s) => s.setTitle === 'Giao diện' && s.setLabel === 'Chủ đề' && s.setValue === 'Mặc định');
    await step('Chuyển trang: Right → Mờ dần, the body follows', async () => { await toRow('Chuyển trang'); await tap('ArrowRight'); },
      (s) => s.setValue === 'Mờ dần' && /\bfadePages\b/.test(s.body));
    await step('…and back to Trượt', () => tap('ArrowRight'), (s) => s.setValue === 'Trượt' && !/\bfadePages\b/.test(s.body));
    await step('the three rows about apps: on Home n/7, arrange, the sort of "Tất cả ứng dụng"', () => toRow('Ứng dụng ở Trang chủ'),
      (s) => s.setValue === '7/7' && same(s.setLabels.slice(s.setRow, s.setRow + 3), ['Ứng dụng ở Trang chủ', 'Sắp xếp Trang chủ', 'Xếp Tất cả ứng dụng']));
    await step('Right does nothing on a row that opens something', () => tap('ArrowRight'), (s) => s.settings && s.setValue === '7/7' && !s.pick);
    await step('…Left goes back to the groups, Right into the group again', async () => { await tap('ArrowLeft'); const a = await snap(); await tap('ArrowRight'); if (a.setInside || a.setLabel !== 'Ứng dụng') throw new Error('Left gave ' + a.setTitle + ' / ' + a.setLabel); },
      (s) => s.setInside && s.setTitle === 'Ứng dụng' && s.setValue === '7/7');
    await step('CPU và RAM: the row has both numbers, OK opens the page', async () => { await toRow('CPU và RAM'); const a = await snap(); await tap('Enter'); if (a.setValue !== '23% · 59%') throw new Error('the row says ' + a.setValue); },
      (s) => s.setTitle === 'CPU và RAM' && same(s.setLabels, ['CPU', 'RAM', 'CPU bận nhất', 'RAM đầy nhất']) && s.setValue === '23%');
    await step('…Back → the group', () => tap('Escape'), (s) => s.setTitle === 'Thông tin' && s.setLabel === 'CPU và RAM');
    await step('Back → the groups, Back → closed, the row has the tile it had', () => tap('Escape', 2), (s) => !s.settings && s.owner === 'dock' && s.dock === 7 && s.arrow);

    group = 'Gallery';
    await step('Chọn hình nền → OK opens the gallery over the sheet', async () => { await sheet(); await toRow('Chọn hình nền'); await tap('Enter'); await wait(300); },
      (s) => s.owner === 'gallery' && s.glItems === 3 && s.glFocused === 1);
    await step('arrows move in the grid', () => tap('ArrowRight'), (s) => s.owner === 'gallery' && s.glFocused === 1);
    await step('OK → the menu', () => tap('Enter'), (s) => s.owner === 'menu' && s.glRow === 0 && s.glRows.length === 2);
    await step('Down → second row; Back → the grid again', async () => { await tap('ArrowDown'); await tap('Escape'); }, (s) => s.owner === 'gallery' && !s.glMenu);
    await step('the other colour keys do nothing in the gallery', async () => { await tap('b'); await tap('y'); await tap('g'); }, (s) => s.owner === 'gallery' && s.settings && !s.pick && !s.arrange && s.toast === '');
    await step('red: a sample photo cannot be deleted', () => tap('r'), (s) => s.owner === 'gallery' && s.glItems === 3 && s.toast === 'Ảnh này đi kèm ứng dụng, không xóa được');
    await step('Back → the gallery closes, the sheet is still there on its row', () => tap('Escape'), (s) => s.owner === 'settings' && !s.gallery && s.setLabel === 'Chọn hình nền');
    await step('Back twice → the sheet closes, the row has the focus', () => tap('Escape', 2), (s) => !s.settings && s.owner === 'dock' && s.dock === 7);
    await step('picking "Giữ cố định ảnh này" closes the gallery and says so, clear of the sheet', async () => {
      await sheet(); await toRow('Chọn hình nền'); await tap('Enter'); await wait(300); await tap('Enter'); await tap('ArrowDown'); await tap('Enter');
    }, (s) => s.owner === 'settings' && !s.gallery && s.toast === 'Đã giữ cố định hình nền này' && s.setValue === 'Đang giữ cố định' &&
      s.toastBox.top >= s.sheetBottom && s.toastBox.bottom <= 1080);
    await tap('Escape', 2);

    group = 'Setup panel';
    await step('Điện thoại / máy tính → the panel with link and PIN', async () => { await sheet(); await toRow('Điện thoại / máy tính'); await tap('Enter'); },
      (s) => s.owner === 'setup' && /^\d{3} \d{3}$/.test(s.setupPin) && s.setupUrl === 'http://192.168.1.7:8702/');
    await step('arrows and the colour keys do nothing', async () => { await tap('ArrowDown'); await tap('ArrowLeft'); await tap('b'); await tap('r'); await tap('y'); await tap('g'); }, (s) => s.owner === 'setup' && !s.pick && !s.arrange);
    await step('Back → the sheet again, on the same row', () => tap('Escape'), (s) => s.owner === 'settings' && s.setLabel === 'Điện thoại / máy tính');
    await step('OK opens it, OK closes it', async () => { await tap('Enter'); await tap('Enter'); }, (s) => s.owner === 'settings' && !s.setup);
    await step('Back → closed', () => tap('Escape'), (s) => !s.settings && s.owner === 'dock' && s.dock === 7);
  }

  // ---- Resume ------------------------------------------------------------------------------------
  if (runs('resume')) {
    await begin('Resume');
    await step('from inside the drawer → Trang chủ, first icon', async () => { await tap('ArrowRight', 2); await tap('ArrowDown'); await tap('ArrowRight', 3); await resume(); },
      (s) => home0(s) && calm(s));
    await step('…and the keys work at once', () => tap('ArrowRight'), (s) => s.owner === 'dock' && s.dock === 1);
    await step('a newer version: its badge shows on "Cài đặt", and goes again', async () => {
      const badge = (version) => page.evaluate((v) => { Core.emit('update', v); return getComputedStyle(document.querySelector('.dkSettings .dkBadge')).display; }, version);
      const seen = [await badge(''), await badge('9.9.9'), await badge('')].join();
      if (seen !== 'none,block,none') throw new Error('badge: ' + seen);
    }, (s) => s.owner === 'dock');
    await step('from arrange mode with an app in hand → the mode is off, Trang chủ at rest', async () => { await arrange(); await tap('Enter'); await resume(); },
      (s) => home0(s) && calm(s) && !s.dockMoving && s.legends.length === 0);
    await step('from pick mode → the drawer closed, the mode off', async () => { await pick(); await tap('ArrowRight', 2); await resume(); }, (s) => home0(s) && calm(s));
    await step('from a settings sub-page → everything closed', async () => { await sheet(); await toRow('Thông tin'); await tap('Enter'); await tap('ArrowDown', 2); await resume(); },
      (s) => home0(s) && calm(s) && s.arrow);
    await step('…the sheet opens on its first row next time', sheet, (s) => s.owner === 'settings' && s.setTitle === 'Cài đặt' && s.setRow === 0);
    await step('from the setup panel', async () => { await toRow('Điện thoại / máy tính'); await tap('Enter'); await resume(); }, (s) => home0(s) && calm(s));
    await step('from the gallery menu over the sheet', async () => { await sheet(); await toRow('Chọn hình nền'); await tap('Enter'); await wait(300); await tap('Enter'); await resume(); },
      (s) => home0(s) && calm(s) && !s.glMenu);
    await step('from Thời tiết, a later day → Trang chủ without a slide', async () => { await toWx(); await tap('ArrowRight', 3); await resume(); },
      (s) => home0(s) && calm(s) && s.wxDay === -1 && s.track === 'matrix(1, 0, 0, 1, -1920, 0)');
    await step('…the other pages are gone once the slide time is over', () => wait(520), (s) => s.pagesSeen.join() === 'pageHome' && s.tabsShown && s.tabOn === 'home');
    await step('…and Thời tiết opens on "Hôm nay" again', () => toWx(), (s) => s.owner === 'wx' && s.wxDay === 0 && s.wxSel === 0);
    await step('from the tabs', async () => { await leavePage(); const a = await snap(); await resume(); if (!onTabs(a)) throw new Error('Back gave ' + a.owner); }, (s) => home0(s) && s.tabFocus === null);
    await step('from the day detail of Lịch', async () => { await toCal(); await tap('ArrowRight'); await tap('Enter'); await resume(); await wait(520); },
      (s) => home0(s) && s.tabsShown && !s.calDetail && s.pagesSeen.join() === 'pageHome');
    await step('from the sheet opened on the "Cài đặt" tile', async () => { await tap('ArrowRight', 7); await tap('Enter'); await resume(); }, (s) => home0(s) && calm(s));
    await step('appcontrol alone does the same', async () => { await tap('ArrowRight', 2); await tap('ArrowDown'); await resume('appcontrol'); }, (s) => home0(s) && calm(s));
    await step('visibilitychange and appcontrol together count once: a key pressed after them is kept', async () => {
      await tap('ArrowDown'); await resume('both'); await tap('ArrowRight', 2);
    }, (s) => s.owner === 'dock' && s.dock === 2 && calm(s));
    await step('a key held when the app was hidden is not owed anything', async () => {
      await page.keyboard.down('ArrowRight'); await resume(); await page.keyboard.up('ArrowRight'); await tap('ArrowRight');
    }, (s) => s.owner === 'dock' && s.dock === 1);
    await step('the clock is right after hours away', async () => {
      await page.clock.pauseAt(new Date('2026-12-26T07:05:00+07:00')); await resume(); await page.clock.resume();
    }, (s) => s.clock === '07:05' && /26/.test(s.dateLine) && home0(s));
  }

  // ---- Themes of the family's own ---------------------------------------------------------------
  if (runs('own themes')) {
    const own = [{ id: 'own-a', name: 'Biển', base: 'tvos', colors: { ink: '#001122' } }, { id: 'own-b', name: 'Rừng', base: 'classic', frame: { color: '#C0A060', width: 8 } },
      { id: 'own-c', name: 'Hồng', base: 'aero' }, { id: 'own-d', name: 'Đêm', base: 'tvosClear' }];
    await begin('Own themes', { settings: { theme: 'own-a' }, store: { themes: own } });
    const worn = () => page.evaluate(() => { const e = document.documentElement; return [e.getAttribute('data-theme'), e.hasAttribute('data-custom'), getComputedStyle(e).getPropertyValue('--ink').trim()]; });
    report(same(await worn(), ['tvos', true, '#001122']), 'the page starts in the theme of its own', JSON.stringify(await worn()));
    await step('the page of themes: twelve, the remote on the one that is on', async () => { await sheet(); await toRow('Chủ đề'); await tap('Enter'); },
      (s) => s.setLabels.length === 12 && s.setLabel === 'Biển' && s.setTick);
    const fits = await page.evaluate(() => {
      const list = document.getElementById('settingsList').getBoundingClientRect();
      return Array.from(document.querySelectorAll('.thTile')).every((e) => {
        const r = e.getBoundingClientRect();
        return e.querySelector('img').naturalWidth > 0 && r.top >= list.top && r.bottom <= list.bottom;
      });
    });
    report(fits, 'all three lines are in sight, every tile with its picture', String(fits));
    await step('Right, OK → the next one, with its frame', async () => { await tap('ArrowRight'); await tap('Enter'); }, (s) => s.setLabel === 'Rừng' && s.setTick);
    report(await page.evaluate(() => document.documentElement.hasAttribute('data-frame')), 'the frame is on', '');
    await step('Up, OK → a built-in one, and nothing of the other stays', async () => { await tap('ArrowUp'); await tap('Enter'); }, (s) => s.setLabel === 'Cầu vồng' && s.setTick);
    const left = await page.evaluate(() => [document.documentElement.getAttribute('data-theme'), document.documentElement.hasAttribute('data-custom'), document.documentElement.style.getPropertyValue('--ink')]);
    report(same(left, ['rainbow', false, '']), 'the page wears only the built-in one', JSON.stringify(left));
  }

  // ---- Fade --------------------------------------------------------------------------------------
  if (runs('fade')) {
    await begin('Fade mode', { settings: { pageMotion: 'fade' } });
    await step('boot: body.fadePages, nothing is moved', null, (s) => /\bfadePages\b/.test(s.body) && s.track === 'none' && home0(s) && s.pagesSeen.join() === 'pageHome');
    await step('Up, Right → Thời tiết fades in', async () => { await tap('ArrowRight', 7); await toWx(560); },
      (s) => s.page === 'wx' && s.pagesSeen.join() === 'pageWx' && s.track === 'none' && s.owner === 'wx' && s.wxDay === 0);
    await step('Back → the tabs of Trang chủ', () => leavePage(560), onTabs);
    await step('Down → the row, on its tile', () => tap('ArrowDown'), (s) => s.owner === 'dock' && s.dock === 7);
    await step('Lịch, tabs hidden', async () => { await tap('Escape'); await toCal(560); },
      (s) => s.page === 'cal' && s.pagesSeen.join() === 'pageCal' && !s.tabsShown && s.owner === 'cal');
    await step('Back → the tabs of Trang chủ; Back again → the row', async () => { await leavePage(560); const a = await snap(); await tap('Escape'); if (!onTabs(a)) throw new Error('Back gave ' + a.owner); }, home0);
    await step('from the third tile → Thời tiết, Back, Down → that tile', async () => { await tap('ArrowRight', 2); await toWx(560); await pageToRow(560); },
      (s) => s.page === 'home' && s.owner === 'dock' && s.dock === 2 && s.pagesSeen.join() === 'pageHome');
    await step('drawer and sheet work the same', async () => { await tap('ArrowDown'); const a = await snap(); await tap('Escape'); await sheet(); if (!a.drawer) throw new Error('Down did not open the drawer'); }, (s) => s.owner === 'settings' && !s.drawer);
    await step('the two modes work the same', async () => { await tap('Escape'); await arrange(); const a = await snap(); await tap('Escape'); await pick(); if (!a.arrange) throw new Error('yellow did not arrange'); },
      (s) => s.pick && s.owner === 'drawer' && !s.arrange);
    await step('resume from Thời tiết → Trang chủ', async () => { await tap('Escape', 3); await toWx(560); await resume(); await wait(560); },
      (s) => home0(s) && s.pagesSeen.join() === 'pageHome');
    await step('Chuyển trang → Trượt in the sheet: the strip is back', async () => { await sheet(); await toRow('Chuyển trang'); await tap('ArrowRight'); await tap('Escape', 3); await wait(520); },
      (s) => !/\bfadePages\b/.test(s.body) && s.track === 'matrix(1, 0, 0, 1, -1920, 0)' && home0(s) && s.pagesSeen.join() === 'pageHome');
  }

  // ---- English -----------------------------------------------------------------------------------
  if (runs('english')) {
    await begin('English', { settings: { language: 'en' } });
    /** Text on the screen that is a Vietnamese key of the table with another English text: it was not translated. */
    const untranslated = () => page.evaluate(() => {
      const out = [], walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement, t = n.nodeValue.replace(/\s+/g, ' ').trim();
        if (!t || !el || el.closest('script, style, .hidden') || getComputedStyle(el).visibility === 'hidden') continue;
        if (I18N_EN[t] !== undefined && I18N_EN[t] !== t) out.push(t);
      }
      return out;
    });
    const clean = async (name) => { const left = await untranslated(); report(left.length === 0, name + ': no Vietnamese string left on screen', left.join(' | ')); };
    /** A legend whose row is wider than its box is cut off: every one on screen fits. */
    const fits = async (name) => {
      const cut = await page.evaluate(() => Array.prototype.filter.call(document.querySelectorAll('.legend'), (e) => {
        if (e.closest('.hidden') || !e.getClientRects().length || getComputedStyle(e).visibility === 'hidden') return false;
        const last = e.lastElementChild, box = e.parentElement.getBoundingClientRect();
        return !!last && (last.getBoundingClientRect().right > Math.min(1920, box.right) + 1 || e.getBoundingClientRect().left < 0);
      }).map((e) => e.textContent));
      report(cut.length === 0, name + ': the key legend fits', cut.join(' | '));
    };
    await step('Home in English', null, (s) => home0(s) && s.dateLine === 'Friday, December 25' && s.lunarLine === 'Lunar 17/11' && s.dockNames[7] === 'Settings' && /^Today/.test(s.timeline[0]));
    const chrome = await page.evaluate(() => [document.documentElement.lang].concat(Array.prototype.map.call(document.querySelectorAll('.tab'), (e) => e.textContent.trim())).join());
    report(chrome === 'en,Calendar,Home,Weather', 'tabs in English, <html lang="en">', chrome);
    await clean('Home');
    await step('arrange mode', arrange, (s) => s.arrange && s.dkMode === 'Arrange Home' && same(s.dkKeys, ['OK Pick up', 'Back Done']));
    await clean('arrange mode'); await fits('arrange mode');
    await step('…with an app in hand', () => tap('Enter'), (s) => s.dockMoving && same(s.dkKeys, ['Left / Right Move', 'OK Put down', 'Back Done']));
    await fits('arrange mode, holding');
    await step('drawer', async () => { await tap('Escape'); await tap('ArrowDown'); },
      (s) => s.owner === 'drawer' && s.drTitle === 'All apps' && same(s.drKeys, ['Choose for Home', 'Arrange Home', 'Sort: By name', 'Sources']) && s.drInputs[0] === 'Live TV');
    await clean('drawer'); await fits('drawer');
    await step('pick mode', async () => { await tap('r'); await tap('g'); }, (s) => s.pick && s.drTitle === 'Choose apps for Home' && same(s.drKeys, ['OK Add / remove', 'Done', 'Arrange Home', 'Sort: Newest first']));
    await clean('pick mode'); await fits('pick mode');
    const overlap = await page.evaluate(() => { const a = document.querySelector('#drawer .drCount').getBoundingClientRect(), b = document.querySelector('#drawer .drLegend .legend').getBoundingClientRect(); return Math.round(b.left - a.right); });
    report(overlap >= 24, 'pick mode: the count and the legend do not meet', overlap + 'px between them');
    await step('OK on an app → "Preview: opens …"', async () => { await tap('g'); await tap('r'); await tap('Enter'); }, (s) => /^Preview: opens /.test(s.toast));
    await step('settings sheet', async () => { await tap('Escape'); await sheet(); }, (s) => s.owner === 'settings' && s.setTitle === 'Settings' && s.setLabel === 'Look' && s.setLabels.length === 8);
    await clean('settings');
    await step('setup panel', async () => { await toRow('Phone or computer'); await tap('Enter'); }, (s) => s.owner === 'setup');
    await clean('setup panel');
    await step('gallery', async () => { await tap('Escape'); await toRow('Choose a wallpaper'); await tap('Enter'); await wait(300); await tap('Enter'); },
      (s) => s.owner === 'menu' && s.glRows[0] === 'Use this photo');
    await clean('gallery');
    await step('Weather', async () => { await tap('Escape', 4); await toWx(); }, (s) => s.owner === 'wx' && s.wxTitle === 'Now' && same(s.wxKeys, ['Theme', 'Back Home']));
    await clean('Weather'); await fits('Weather');
    const cut = [];
    for (let d = 0; d < 7; d++) {
      cut.push.apply(cut, await page.evaluate(() => Array.prototype.filter.call(document.querySelectorAll('#pageWx .wpTitle, #pageWx .wpCity'), (e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent)));
      await tap('ArrowRight');
    }
    report(cut.length === 0, 'Weather: the title of every day and the name of the place fit', cut.join(' | '));
    await step('Calendar', async () => { await tap('Escape'); await wait(520); await toCal(); },
      (s) => s.owner === 'cal' && same(s.calKeys, ['OK View day', 'CH± Change month', 'Today', 'Theme', 'Back Home']));
    await clean('Calendar'); await fits('Calendar');
    await step('day detail', () => tap('Enter'), (s) => s.owner === 'cal' && s.calDetail);
    await clean('day detail'); await fits('day detail');
    await step('Language → Tiếng Việt reloads in Vietnamese', async () => {
      await tap('Escape', 2); await wait(520); await sheet(); await toRow('Ngôn ngữ / Language'); await tap('Enter'); await tap('ArrowDown'); await tap('Enter');
      await page.waitForFunction(() => document.querySelector('#dateLine') && /Thứ/.test(document.querySelector('#dateLine').textContent));
      await wait(500);
    }, (s) => home0(s) && s.dateLine === 'Thứ Sáu, 25 tháng 12' && s.dockNames[7] === 'Cài đặt' && calm(s));
  }

  // ---- Black wallpaper ---------------------------------------------------------------------------
  if (runs('black')) {
    await begin('Black wallpaper', { settings: { wallpaper: 'black' } });
    await step('boot: body.blackWall, no photo', null, (s) => /\bblackWall\b/.test(s.body) && !/\bphotoWall\b/.test(s.body) && home0(s));
    report(await page.evaluate(() => Array.prototype.every.call(document.querySelectorAll('.wall'), (c) => !c.classList.contains('shown')) &&
      getComputedStyle(document.getElementById('wallPre')).display === 'none'), 'no canvas is shown, the thumbnail layer is off');
    await step('the two modes on black', async () => { await arrange(); const a = await snap(); await tap('Escape'); await pick(); if (!a.arrange) throw new Error('yellow did not arrange'); },
      (s) => s.pick && s.owner === 'drawer');
    await step('pages, drawer and sheet as usual', async () => { await tap('Escape', 3); await toWx(); await pageToRow(); await tap('ArrowDown'); await tap('Escape'); await sheet(); await toRow('Kiểu hình nền'); },
      (s) => s.page === 'home' && s.owner === 'settings' && s.setValue === 'Đen');
    // Left of Đen is "Ảnh gia đình": with no photo of the family and no network, the sample cards stand in.
    await step('Hình nền → Left (Ảnh gia đình): photos come back', async () => { await tap('ArrowLeft'); await wait(2500); }, (s) => !/\bblackWall\b/.test(s.body) && /\bphotoWall\b/.test(s.body));
    await step('…Right: black again', async () => { await tap('ArrowRight'); await wait(300); }, (s) => /\bblackWall\b/.test(s.body));
    // Right of Đen is "Ảnh đẹp mỗi ngày": offline it has nothing, and a sample card is not put up in its place.
    await step('Hình nền → Right (Ảnh đẹp mỗi ngày, no network): no sample card is put up', async () => { await tap('ArrowRight'); await wait(2500); },
      (s) => s.setValue === 'Ảnh đẹp mỗi ngày' && !/\bblackWall\b/.test(s.body));
    const up = await page.evaluate(() => ElegantFrameDebug.wall.state());
    report(!(up.shown && /img\/sample\//.test(String(up.url))) && !/\bphotoWall\b/.test((await snap()).body), 'the card that stood in for the family\'s photos is not left up', JSON.stringify({ shown: up.shown, url: up.url }));
  }

  // ---- Fewer apps on Home ------------------------------------------------------------------------
  if (runs('apps')) {
    const keep = ['9Ur5IzDKqV.TizenYouTube', 'org.tizen.netflix-app', 'OxWOiJOOyr.vtv'];
    await begin('Three apps', { store: { home: keep } });
    await step('the row has the three apps of `home`, in its order, and "Cài đặt"', null,
      (s) => home0(s) && same(s.dockNames, ['YouTube', 'Netflix', 'VTVgo', 'Cài đặt']));
    await step('Up from the third app and from "Cài đặt" → the tabs', async () => {
      await tap('ArrowRight', 2); await tap('ArrowUp'); const a = await snap(); await tap('ArrowDown'); await tap('ArrowRight'); await tap('ArrowUp'); if (a.owner !== 'tabs') throw new Error('Up gave ' + a.owner);
    }, (s) => s.owner === 'tabs' && s.tabFocus === 'home');
    await step('Down, Right → round to the first app', async () => { await tap('ArrowDown'); await tap('ArrowRight'); }, home0);
    await step('Up, Right → Thời tiết', () => toWx(), (s) => s.page === 'wx' && s.owner === 'wx');
    await step('4 does nothing with three apps; 3 opens the third', async () => { await pageToRow(); await tap('4'); await tap('3'); },
      (s) => s.toast === 'Xem thử: mở VTVgo' && s.page === 'home');
    // The row in every theme: in the middle of the screen, with its pictures as large as its tiles; in a tray, that with room around all of it.
    for (const theme of ['classic', 'aero', 'tvosCrystal', 'tvosClear', 'tvos', 'rainbow', 'rainbowNight', 'rainbowWood']) {
      await page.evaluate((key) => { Core.settings.theme = key; Core.emit('settings', 'theme'); }, theme);
      await wait(300);
      const row = await page.evaluate(() => {
        const dock = document.getElementById('dock'), d = dock.getBoundingClientRect(), tray = getComputedStyle(dock, '::before');
        const name = document.createRange(), size = dock.querySelector('.dkIcon').offsetWidth;
        dock.querySelector('.dkName').textContent = 'Pink Panther Time';   // the first app, with a long name
        name.selectNodeContents(dock.querySelector('.dkName'));
        const n = name.getBoundingClientRect(), left = d.left + parseFloat(tray.left), top = d.top + parseFloat(tray.top);
        return { tiles: Array.from(dock.querySelectorAll('.icBox')).every((e) => e.offsetWidth === size), size, middle: (d.left + d.right) / 2,
          tray: tray.content !== 'none', left: Math.round(n.left - left), under: Math.round(top + parseFloat(tray.height) - n.bottom), above: -parseFloat(tray.top) };
      });
      report(row.tiles && row.middle === 960 && (theme === 'classic' ? !row.tray && row.size === 160
        : row.tray && row.size === 132 && row.left >= 20 && row.under >= 16 && row.above >= 24), theme + ': the row, and the room in its tray', JSON.stringify(row));
    }
    await page.evaluate(() => {   // as it was, for the steps below
      document.querySelector('.dkName').textContent = 'YouTube';
      Core.settings.theme = 'classic';
      Core.emit('settings', 'theme');
    });
    await step('arrange mode with three: the frame is as wide as the row, Right stops on the third', async () => { await page.clock.fastForward(3000); await tap('Escape'); await arrange(); await tap('ArrowRight', 5); },
      (s) => s.arrange && s.dock === 2);
    const frame = await page.evaluate(() => { const f = document.querySelector('#dock .dkFrame').getBoundingClientRect(), t = document.querySelectorAll('#dock .dkRow .dkTile'), l = t[t.length - 1].getBoundingClientRect(); return [Math.round(f.left), Math.round(f.right), Math.round(l.right)]; });
    report(frame[1] > frame[2] && frame[1] - frame[2] < 80 && frame[0] >= 0, 'the frame ends just past "Cài đặt"', frame.join(', '));
    await step('the drawer has every app all the same; Down ×n → inputs, Up → apps', async () => { await tap('Escape'); await tap('ArrowDown'); await tap('ArrowDown', 4); await tap('ArrowUp'); },
      (s) => s.owner === 'drawer' && s.drNames.length > 16 && s.drApp !== -1 && has(s.drNames, ['YouTube', 'Netflix', 'VTVgo']));
    await step('pick mode says 3/7', () => tap('r'), (s) => s.pick && s.drCount === '3/7' && same(s.drPicked.slice().sort(), ['Netflix', 'VTVgo', 'YouTube']));
  }

  // ---- No forecast -------------------------------------------------------------------------------
  if (runs('empty')) {
    await begin('No forecast', { weather: false });
    await step('Trang chủ without weather: no block, no card', null,
      (s) => home0(s) && s.clock === '20:15');
    report(await page.evaluate(() => getComputedStyle(document.getElementById('wxNow')).display === 'none' && getComputedStyle(document.getElementById('aqiCard')).display === 'none'),
      'the weather block and the air card are away');
    await step('Thời tiết shows its empty state and still takes the keys; Up, Left, Right, yellow and red do nothing', async () => {
      await toWx(); for (const k of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'y', 'r']) await tap(k);
    }, (s) => s.page === 'wx' && s.keys === 'wx:page' && !s.tabsShown && same(s.legends, ['wpKeys']) && same(s.wxKeys, ['Chủ đề', 'Back Trang chủ']) && s.toast === '' && calm(s));
    await step('Back → the tabs of Trang chủ', () => leavePage(), onTabs);
  }

  if (app) { allErrors.push.apply(allErrors, app.errors.map((e) => group + ' ← ' + e)); await app.close(); }
  await browser.close();
  group = 'All groups';
  report(allErrors.length === 0, 'no console error and no page error', allErrors.join('\n        '));
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
else module.exports = { findPlaywright, openApp, snapshot, forecast, toSettingsRow, NOW };
