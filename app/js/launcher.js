/*
 * The apps: the row of icons on Trang chủ (#dock), the drawer "Tất cả ứng dụng" + "Nguồn vào" (#drawer), opening
 * them, and the two modes that change the row. Gets its keys from home.js.
 *
 * Home row  at most 7 app ids in the owner's order (localStorage elegantframe.home). Nothing is stored until the
 *           owner changes it: until then it is the start of the default order (CONFIG.dock, then the most used).
 *           Ids of apps that are not installed are skipped, and dropped at the next save.
 * Drawer    every app the TV reports, minus CONFIG.hidden / hiddenIds, sorted by settings.drawerSort: 'name' or
 *           'recent' (installedAt, newest first). An app taken off the row stays here. The family's web sites
 *           (CONFIG.sites, sent from a phone) are among them: an entry with a url, its id 'web:' + url.
 *
 * Pick mode (in the drawer): OK adds an app to the row or takes it off. Arrange mode (on the row): OK picks an app
 * up and puts it down, Left / Right move it. Both save at every step.
 *
 * OK on an app opens it on release: held for 600 ms on the row, it starts arrange mode instead. A release whose
 * press did not begin here does nothing.
 */
(function (root) {
  'use strict';

  var C = Core.C, S = Core.S, $ = Core.$;

  var DOCK_MAX = 7;          // apps in the Home row; the eighth tile is "Cài đặt"
  var DOCK_SIZE = 160, GRID_SIZE = 152;   // the icons; on the row a theme may have its own size (dockSize)
  var COLS = 8;              // drawer grid: 188px columns 32px apart, rows of 208px 26px apart
  var COL_PITCH = 220;
  var COL_MID = 94;          // from a column's left edge to the middle of its icon
  var ROW_PITCH = 234;
  var ROWS_SHOWN = 3;
  var BAR_H = 676;           // the scroll mark beside the grid: from the top of row 1 to the bottom of row 3
  var INPUT_VIEW = 1728;     // Nguồn vào: up to 4 cards of 408px, 5 of 320px; more than 5 slide sideways
  var INPUT_W = 408, INPUT_W_TIGHT = 320, INPUT_GAP = 32;
  var HOLD_MS = 600;
  var ROW_WAIT_MS = 4000;    // the row shows by now, with apps or without (showRow)
  var HOME_KEY = 'home';
  var USED = { left: true, right: true, up: true, down: true, ok: true, back: true };   // the keys of the row at rest

  var GLYPH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
  var ICON_SETTINGS = GLYPH + ' stroke-width="1.6"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 ' +
    '1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 ' +
    '0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 ' +
    '4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 ' +
    '0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 ' +
    '0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  var ICON_INPUT = GLYPH + ' stroke-width="2"><path d="M4 8h16v5l-3 4H7l-3-4z"/><path d="M8 12h8"/></svg>';
  var ICON_TV = GLYPH + ' stroke-width="2"><rect x="3" y="7" width="18" height="12" rx="2"/><path d="M8 3l4 4 4-4M8 22h8"/></svg>';
  var ICON_MORE_L = GLYPH + ' stroke-width="2.2"><path d="M15 5l-7 7 7 7"/></svg>';
  var ICON_MORE_R = GLYPH + ' stroke-width="2.2"><path d="M9 5l7 7-7 7"/></svg>';
  var ICON_CHECK = GLYPH + ' stroke-width="3.2"><path d="M5.5 12.5l4.5 4.5 8.5-9.5"/></svg>';

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function map() { return Object.create(null); }   // keyed by app id: no name of Object.prototype can be in the way
  function idOf(a) { return a.id; }

  // ---- which apps, in which order (pure) -------------------------------------------------------

  function titleOf(a) { return String(a.title || a.name || a.id || ''); }

  /** The TV's list without what CONFIG.hidden and CONFIG.hiddenIds take out, and without an id listed twice. */
  function candidates(list, config) {
    var hidden = ((config && config.hidden) || []).map(Core.plain).filter(Boolean);
    var hiddenIds = (config && config.hiddenIds) || [];
    var seen = map();
    return (list || []).filter(function (a) {
      if (!a || typeof a.id !== 'string' || !a.id || seen[a.id]) return false;
      seen[a.id] = true;
      var name = Core.plain(titleOf(a)), id = Core.plain(a.id);
      if (hidden.some(function (h) { return name.indexOf(h) === 0 || id === h; })) return false;
      return hiddenIds.indexOf(a.storeId) === -1 && hiddenIds.indexOf(a.id) === -1;
    });
  }

  // Names the Vietnamese way (a ă â … d đ …), capitals and small letters alike, "App 2" before "App 10".
  var collator = null;
  try { collator = new Intl.Collator('vi', { sensitivity: 'accent', numeric: true }); } catch (e) { /* plain comparison */ }

  /** By display name; two apps of one name stay in one order (by id), whatever the engine's sort does with ties. */
  function byName(a, b) {
    var x = titleOf(a), y = titleOf(b);
    var d = collator ? collator.compare(x, y) : x.toLowerCase().localeCompare(y.toLowerCase());
    return d || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  }

  /** When the TV says the app was installed or last updated (epoch ms); 0 when it says nothing usable. */
  function dateOf(a) {
    var t = Number(a.installedAt);
    return t > 0 && isFinite(t) ? t : 0;
  }

  /** A copy of the list as the drawer shows it. mode: 'recent' = newest first, undated last by name; else by name. */
  function sorted(list, mode) {
    var out = (list || []).slice();
    out.sort(mode === 'recent' ? function (a, b) { return dateOf(b) - dateOf(a) || byName(a, b); } : byName);
    return out;
  }

  /** What the Home row is taken from on a first run. Copies: a dock slot's `title` renames only those. */
  function defaultOrder(list, config) {
    config = config || {};
    var apps = candidates(list, config).map(function (a) { return Object.assign({}, a, { title: titleOf(a) }); });
    var names = apps.map(function (a) { return Core.plain(a.title); });
    var used = map(), dock = [];
    function named(needles) {   // index of the first app not yet in the dock whose name contains one of them, or -1
      for (var i = 0; i < apps.length; i++) {
        if (used[apps[i].id]) continue;
        for (var k = 0; k < needles.length; k++) if (names[i].indexOf(needles[k]) !== -1) return i;
      }
      return -1;
    }
    (config.dock || []).forEach(function (slot) {
      if (!slot || dock.length >= DOCK_MAX) return;
      var skip = (slot.skipIf || []).map(Core.plain).filter(Boolean);
      if (names.some(function (n) { return skip.some(function (s) { return n.indexOf(s) !== -1; }); })) return;
      // The id names one app exactly; the name is for the same app under another id (other regions, other years).
      var at = -1;
      for (var i = 0; slot.id && i < apps.length; i++) if (apps[i].id === slot.id && !used[slot.id]) { at = i; break; }
      if (at === -1) at = named((slot.match || []).map(Core.plain).filter(Boolean));
      if (at === -1) return;                                   // not installed
      used[apps[at].id] = true;
      if (slot.title) apps[at].title = String(slot.title);
      dock.push(apps[at]);
    });
    var rest = apps.filter(function (a) { return !used[a.id]; });
    rest.sort(function (a, b) { return (b.uses || 0) - (a.uses || 0) || byName(a, b); });
    return dock.concat(rest);
  }

  /** CONFIG.sites as entries of the drawer. Not for the TV or the service: they know no app by such an id. */
  function siteApps(sites) {
    return (Array.isArray(sites) ? sites : []).map(function (s) {
      return { id: 'web:' + s.url, storeId: '', title: s.name, url: s.url, installedAt: s.added || 0 };
    });
  }

  /** The Home row for stored ids: the apps of `apps` they name, in their order; unknown and repeated ids skipped. */
  function homeOf(ids, apps) {
    var byId = map(), out = [];
    (apps || []).forEach(function (a) { byId[a.id] = a; });
    (Array.isArray(ids) ? ids : []).forEach(function (id) {
      if (typeof id !== 'string' || !byId[id] || out.length >= DOCK_MAX) return;
      out.push(byId[id]);
      delete byId[id];
    });
    return out;
  }

  /** OK in pick mode → {ids, change: 'removed' | 'added' | 'full'}. */
  function toggled(ids, id, max) {
    var at = ids.indexOf(id);
    if (at !== -1) return { ids: ids.slice(0, at).concat(ids.slice(at + 1)), change: 'removed' };
    if (ids.length >= max) return { ids: ids.slice(), change: 'full' };
    return { ids: ids.concat(id), change: 'added' };
  }

  // ---- movement (pure) ---------------------------------------------------------------------------

  function inputWidth(m) { return m <= 4 ? INPUT_W : INPUT_W_TIGHT; }

  /** How far the Nguồn vào row is slid (px) so that card i of m is whole in its window; shift = where it is now. */
  function inputShift(shift, i, m) {
    var w = inputWidth(m), left = i * (w + INPUT_GAP);
    if (left < shift) shift = left;
    if (left + w > shift + INPUT_VIEW) shift = left + w - INPUT_VIEW;
    return clamp(shift, 0, maxShift(m));
  }

  function maxShift(m) { return Math.max(0, m * (inputWidth(m) + INPUT_GAP) - INPUT_GAP - INPUT_VIEW); }

  /**
   * Where an arrow leads in the drawer. s = {zone: 'apps' | 'inputs', index, apps: count, inputs: count, shift}
   * → {zone, index}, or 'close'. No wrapping; between the grid and Nguồn vào the focus goes straight up or down.
   */
  function step(s, dir) {
    var n = s.apps, m = s.inputs, i = s.index, shift = s.shift || 0;
    var pitch = inputWidth(m) + INPUT_GAP;
    function at(zone, index) { return { zone: zone, index: index }; }
    if (s.zone === 'inputs') {
      if (dir === 'left') return at('inputs', Math.max(0, i - 1));
      if (dir === 'right') return at('inputs', Math.min(m - 1, i + 1));
      if (dir !== 'up') return at('inputs', i);
      if (!n) return 'close';
      // The first column whose middle is over the card.
      var col = clamp(Math.ceil((i * pitch - shift - COL_MID) / COL_PITCH), 0, COLS - 1);
      return at('apps', Math.min(n - 1, Math.floor((n - 1) / COLS) * COLS + col));
    }
    var last = n - 1, column = i % COLS, row = Math.floor(i / COLS);
    if (dir === 'left') return at('apps', column > 0 ? i - 1 : i);
    if (dir === 'right') return at('apps', column < COLS - 1 && i < last ? i + 1 : i);
    if (dir === 'up') return row === 0 ? 'close' : at('apps', i - COLS);
    if (dir !== 'down') return at('apps', i);
    if (row < Math.floor(last / COLS)) return at('apps', Math.min(i + COLS, last));
    if (!m) return at('apps', i);
    // The card under the middle of the column.
    return at('inputs', clamp(Math.floor((column * COL_PITCH + COL_MID + shift) / pitch), 0, m - 1));
  }

  /** Arrange mode: where Left / Right lead from place i among the n apps of the row. */
  function moveTarget(i, dir, n) {
    if (dir === 'left') return Math.max(0, i - 1);
    if (dir === 'right') return Math.max(0, Math.min(n - 1, i + 1));
    return i;
  }

  /** A copy of the list with the item at `from` taken out and put back at `to`. */
  function moved(list, from, to) {
    var out = list.slice();
    out.splice(to, 0, out.splice(from, 1)[0]);
    return out;
  }

  /** The first row the grid shows so that `row` is one of the three in view; first = what it shows now. */
  function firstRow(first, row, rows) {
    if (row < first) first = row;
    if (row > first + ROWS_SHOWN - 1) first = row - ROWS_SHOWN + 1;
    return clamp(first, 0, Math.max(0, rows - ROWS_SHOWN));
  }

  /** OK on an app of the row: up() before `ms` → onTap(target); still down after `ms` → onHold(target). */
  function press(ms, onTap, onHold) {
    var timer = null, target;
    function cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      target = undefined;
    }
    return {
      down: function (t) {
        cancel();
        target = t;
        timer = setTimeout(function () { var held = target; timer = null; target = undefined; onHold(held); }, ms);
      },
      up: function () {
        if (timer === null) return false;
        var tapped = target;
        cancel();
        onTap(tapped);
        return true;
      },
      cancel: cancel,
      pending: function () { return timer !== null; }
    };
  }

  // ---- state -----------------------------------------------------------------------------------

  var onExit = function () {};
  var all = [];              // Platform.listApps, as it came
  var apps = [];             // the drawer: every app, sorted
  var home = [];             // the Home row: at most 7 of them, in the owner's order
  var loaded = false;

  var dockEl, rowKeysEl, rowEl, settingsTile;
  var drawerEl, titleEl, countEl, legendEl, gridEl, barEl, thumbEl, inputsEl, moreL, moreR;
  var dockTiles = map();     // app id → {el, icon, name, title}: tiles outlive a redraw, so a picture loads once
  var gridTiles = map();
  var dockSig = null;        // the apps the row was last built for
  var rowKeysHtml = null, legendHtml = null;

  var rowIndex = 0;          // 0..home.length; the last one is "Cài đặt"
  var rowHas = false;        // the row has the focus (also while the drawer it opened covers it)
  var rowOnSettings = false;      // the row's tile is "Cài đặt": it stays so when the list grows or shrinks
  var rowMark = null, drawerMark = null;   // the elements that carry .focused

  // pick: pick mode is on; back: it was switched on inside the open drawer, and leaving it leads back there.
  var dr = { open: false, pick: false, back: false, zone: 'apps', app: 0, input: 0, first: 0, shift: 0, dirty: true, queued: false };
  var inputs = [{ tv: true }];   // cards of Nguồn vào: Truyền hình, then {input: {label, connected, source}}
  var inputEls = [];
  var inputsAsk = 0;

  var arr = null;            // arrange mode: {held: id of the app picked up, or null}; null = the mode is off

  var ok = press(HOLD_MS, function (t) { tap(t.id); }, function (t) { hold(t.id); });   // OK on an app of the row
  var armed = null;          // id of the drawer app an OK press began on: its release opens it, however late

  // ---- small things ----------------------------------------------------------------------------

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function at(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return i;
    return -1;
  }

  function flag(e, cls, on) { if (on) e.classList.add(cls); else e.classList.remove(cls); }
  function show(e, on) { flag(e, 'hidden', !on); }
  function setText(e, text) { if (e.textContent !== text) e.textContent = text; }
  function signature(list) { return list.map(function (a) { return a.id + '\t' + a.title; }).join('\n'); }

  // ---- opening things --------------------------------------------------------------------------

  function launch(app) {
    function failed() {
      // Off the TV nothing can open: say what would have happened instead of reporting a failure.
      Core.toast(Platform.isTV ? T('Không mở được {0}', app.title) : T('Xem thử: mở {0}', app.title));
    }
    if (app.url) Platform.openSite(app.url, failed, Core.settings.returnHome);
    else Platform.launch(app.id, failed, [app.storeId || Icons.ownStoreId(app), app.id], Core.settings.returnHome);
  }

  function inputName(input) { return (C.inputNames || {})[input.label] || input.label; }

  function switchTo(card) {
    if (!card) return;
    if (card.tv) {
      Platform.watchTv(function () {
        Core.toast(Platform.isTV ? T('Không mở được truyền hình') : T('Xem thử: mở {0}', T('Truyền hình')));
      }, Core.settings.returnHome);
      return;
    }
    Platform.setInput(card.input, function () {
      Core.toast(Platform.isTV ? T('Không chuyển được — bấm nút Source trên remote') : T('Xem thử: chuyển sang {0}', inputName(card.input)));
    }, Core.settings.returnHome);
  }

  /** OK released: the app the press began on, if it is still there. */
  function tap(id) {
    var i = at(apps, id);
    if (i !== -1) launch(apps[i]);
  }

  function openDock(n) {
    n = Number(n);
    if (arr || n !== Math.floor(n) || n < 1 || n > home.length) return false;
    launch(home[n - 1]);
    return true;
  }

  // ---- tiles -----------------------------------------------------------------------------------

  function makeTile(prefix) {
    var box = el('div', prefix === 'dk' ? 'dkTile' : 'drApp');
    var icon = box.appendChild(el('div', prefix + 'Icon ring'));
    var name = box.appendChild(el('div', prefix + 'Name'));
    if (prefix === 'dr') box.appendChild(el('div', 'drCheck')).innerHTML = ICON_CHECK;   // drawn in pick mode only
    return { el: box, icon: icon, name: name, title: null };
  }

  /** parent's first children become the tiles of `list`, in that order; tiles of apps that left are dropped. */
  function sync(parent, tiles, list, size, prefix) {
    var keep = map();
    list.forEach(function (a, i) {
      var t = tiles[a.id] || (tiles[a.id] = makeTile(prefix));
      keep[a.id] = true;
      if (t.title !== a.title) { t.title = a.title; t.name.textContent = a.title; }
      Icons.mount(t.icon, a, size);          // nothing happens when the same picture is already there
      var here = parent.children[i];
      if (here !== t.el) parent.insertBefore(t.el, here || null);
    });
    Object.keys(tiles).forEach(function (id) {
      if (keep[id]) return;
      if (tiles[id].el.parentNode === parent) parent.removeChild(tiles[id].el);
      delete tiles[id];
    });
  }

  function mark(old, now, extra, on) {
    if (old && old !== now) { old.classList.remove('focused'); if (extra) old.classList.remove(extra); }
    if (now) {
      now.classList.add('focused');
      if (extra) flag(now, extra, on);
    }
    return now;
  }

  // ---- the Home row ----------------------------------------------------------------------------

  /** How large the theme draws the icons of the row: --dkSize of #dock (drawer.css, themes.css). */
  function dockSize() { return parseInt(getComputedStyle(dockEl).getPropertyValue('--dkSize'), 10) || DOCK_SIZE; }

  function renderDock() {
    var sig = signature(home);
    if (sig !== dockSig) {
      dockSig = sig;
      sync(rowEl, dockTiles, home, dockSize(), 'dk');   // "Cài đặt" is the row's last child and stays behind them
    }
    paintRow();
  }

  /** What the keys do while arranging: beside the mode's name, above the row. */
  function arrangeLegend(held) {
    return Core.legend((held
      ? [{ key: 'move', cap: T('Trái / Phải'), text: T('Di chuyển') }, { key: 'ok', cap: 'OK', text: T('Đặt xuống') }]
      : [{ key: 'ok', cap: 'OK', text: T('Nhấc lên') }]
    ).concat([{ key: 'back', cap: 'Back', text: T('Xong') }]));
  }

  function paintRow() {
    var n = home.length, on = !!arr;
    rowIndex = clamp(rowIndex, 0, on ? Math.max(0, n - 1) : n);
    var held = on && !!arr.held;
    var t = rowIndex === n ? settingsTile : dockTiles[home[rowIndex].id];
    rowMark = mark(rowMark, rowHas && !dr.open && t ? t.icon : null, 'dkMove', held);
    flag(dockEl, 'dkArrange', on);
    flag(dockEl, 'dkMoving', held);
    // Also on <body>: the arrow hint of Trang chủ is not inside #dock (drawer.css puts them away meanwhile).
    flag(document.body, 'dkArrange', on);
    if (!on) return;
    var html = arrangeLegend(held);
    if (html !== rowKeysHtml) { rowKeysHtml = html; rowKeysEl.innerHTML = html; }
  }

  function focusRow(i) {
    rowIndex = clamp(i, 0, home.length);
    rowOnSettings = loaded && !arr && rowIndex === home.length;
    rowHas = true;
    paintRow();
  }

  function focus(index) {
    focusRow(typeof index === 'number' && index === index ? Math.round(index) : rowIndex);
  }

  function blur() {
    ok.cancel();
    arr = null;              // the row gave the keys away: nothing is being arranged any more (all of it is saved)
    rowHas = false;
    paintRow();
  }

  function rowKey(action, phase) {
    if (!USED[action]) return false;
    if (phase === 'up') return action !== 'back';
    if (!rowHas) focusRow(rowIndex);   // home.js sends keys here only when the row is the zone
    var last = home.length, down = phase === 'down';
    if (action === 'left') {
      if (rowIndex > 0) focusRow(rowIndex - 1);
      else if (down) focusRow(last);           // round to the other end; a held key stops here
    } else if (action === 'right') {
      if (rowIndex < last) focusRow(rowIndex + 1);
      else if (down) focusRow(0);
    } else if (action === 'up') {
      if (down) { blur(); onExit('tabs'); }
    } else if (action === 'down') {
      if (down) openDrawer();
    } else if (action === 'ok') {
      if (!down) return true;
      if (rowIndex === last) onExit('settings');
      else ok.down({ id: home[rowIndex].id });
    } else {
      if (!down || rowIndex === 0) return false;   // Back on the first tile: nothing here to go back from
      focusRow(0);
    }
    return true;
  }

  // ---- the Home row: which apps (pick mode), in which order (arrange mode) -----------------------

  /** The row is now `next`: saved and redrawn. The focus stays on its app where that is still in the row. */
  function setHome(next) {
    var id = !rowOnSettings && home[rowIndex] ? home[rowIndex].id : null;
    home = next;
    S.set(HOME_KEY, home.map(idOf));
    var i = id ? at(home, id) : -1;
    rowIndex = rowOnSettings ? home.length : i !== -1 ? i : clamp(rowIndex, 0, home.length);   // its app left: the same place
    renderDock();
  }

  /** OK on an app in pick mode. */
  function toggleHome(app) {
    var r = toggled(home.map(idOf), app.id, DOCK_MAX);
    if (r.change === 'full') {
      Core.toast(T('Trang chủ đã đủ {0} ứng dụng. Bỏ bớt một ứng dụng trước đã.', DOCK_MAX));
      return;
    }
    setHome(homeOf(r.ids, apps));
    markPicked();
    paintHead();
  }

  function arrangeOff() {
    if (!arr) return;
    arr = null;
    rowOnSettings = false;
    paintRow();
  }

  /** heldId: the app that is picked up from the start (OK held on it). → whether the mode is on now. */
  function arrange(on, heldId) {
    if (!on) { arrangeOff(); return false; }
    ok.cancel();
    if (arr) return true;
    if (!home.length) {      // asked for in the drawer, it stays open; only there does red choose apps, so only there is it named
      Core.toast(dr.open && !dr.pick ? T('Trang chủ chưa có ứng dụng nào. Bấm phím đỏ để chọn.') : T('Trang chủ chưa có ứng dụng nào.'));
      return false;
    }
    if (dr.open) shut(false);
    arr = { held: null };
    rowHas = true;
    rowOnSettings = false;
    var i = heldId ? at(home, heldId) : -1;
    if (i !== -1) { rowIndex = i; arr.held = heldId; }
    paintRow();              // it takes the focus off "Cài đặt", which is no place in this mode
    return true;
  }

  /** OK held for 600 ms on an app of the row: arrange mode with that app picked up, if it still has the focus. */
  function hold(id) {
    if (arr || dr.open || !rowHas || rowIndex !== at(home, id)) return;
    arrange(true, id);
  }

  function arrangeKey(action, phase) {
    if (!USED[action]) return false;
    if (phase === 'up') return true;
    if (action === 'left' || action === 'right') {
      var to = moveTarget(rowIndex, action, home.length);
      if (to === rowIndex) return true;
      if (arr.held) {
        setHome(moved(home, rowIndex, to));    // the row's tile follows its app
      } else {
        rowIndex = to;
        paintRow();
      }
    } else if (phase !== 'down') {
      return true;           // also the repeats of the OK that is still down from picking an app up by holding
    } else if (action === 'ok') {
      arr.held = arr.held ? null : home[rowIndex].id;
      paintRow();
    } else if (action === 'back') {
      arrangeOff();
    }
    return true;             // Up and Down: nothing in this mode
  }

  // ---- the drawer ------------------------------------------------------------------------------

  function renderDrawer() {
    dr.dirty = false;
    sync(gridEl, gridTiles, apps, GRID_SIZE, 'dr');
    markPicked();
    paintDrawer();
  }

  /** The drawer is built in idle time after the row is up; openDrawer does it at once if it has not happened yet. */
  function queueDrawer() {
    dr.dirty = true;
    if (dr.queued) return;
    dr.queued = true;
    Core.idle(function () {
      dr.queued = false;
      if (dr.dirty) renderDrawer();
    }, 2000);
  }

  /** .drPicked on the tiles of the apps that are on Home (drawer.css shows it in pick mode). */
  function markPicked() {
    var on = map();
    home.forEach(function (a) { on[a.id] = true; });
    Object.keys(gridTiles).forEach(function (id) { flag(gridTiles[id].el, 'drPicked', !!on[id]); });
  }

  function sortName() { return Core.settings.drawerSort === 'recent' ? T('Mới cài trước') : T('Theo tên'); }

  /** The colour keys of the drawer; green carries the sort that is on. */
  function drawerLegend() {
    var order = { key: 'yellow', text: T('Sắp xếp Trang chủ') }, sort = { key: 'green', text: T('Xếp: {0}', sortName()) };
    return Core.legend(dr.pick
      ? [{ key: 'ok', cap: 'OK', text: T('Thêm / bỏ') }, { key: 'red', text: T('Xong') }, order, sort]
      : [{ key: 'red', text: T('Chọn cho Trang chủ') }, order, sort, { key: 'blue', text: T('Nguồn vào') }]);
  }

  /** The top of the drawer: which mode it is in, how many apps are on Home, what the colour keys do. */
  function paintHead() {
    flag(drawerEl, 'drPick', dr.pick);
    flag(document.body, 'drPick', dr.open && dr.pick);   // base.css: where a toast goes meanwhile
    setText(titleEl, dr.pick ? T('Chọn ứng dụng cho Trang chủ') : T('Tất cả ứng dụng'));
    setText(countEl, home.length + '/' + DOCK_MAX);
    var html = drawerLegend();
    if (html !== legendHtml) { legendHtml = html; legendEl.innerHTML = html; }
  }

  function inputsKey(list) {
    return list.map(function (c) { return c.tv ? 'tv' : c.input.label + (c.input.connected ? '+' : '-'); }).join('|');
  }

  function renderInputs() {
    while (inputsEl.firstChild) inputsEl.removeChild(inputsEl.firstChild);
    var tight = inputs.length > 4;
    inputEls = inputs.map(function (card) {
      var input = card.input;
      var name = card.tv ? T('Truyền hình') : inputName(input);
      // Under a name of the family's own the port is said too; on the narrow cards the dot alone then says "connected".
      var port = card.tv || name === input.label ? '' : input.label;
      var on = !card.tv && input.connected && !(tight && port) ? T('Đã kết nối') : '';
      var sub = port + (port && on ? ' · ' : '') + on;
      var box = el('div', 'drIn' + (tight ? ' drTight' : '') + (!card.tv && input.connected ? ' drOn' : ''));
      box.innerHTML = card.tv ? ICON_TV : ICON_INPUT;
      var text = box.appendChild(el('div', 'drInText'));
      text.appendChild(el('div', 'drInName', name));
      if (sub) text.appendChild(el('div', 'drInSub', sub));
      return inputsEl.appendChild(box);
    });
  }

  /** Asked again each time the drawer opens: a console may have been plugged in since. The last answer shows meanwhile. */
  function loadInputs() {
    var ask = ++inputsAsk;
    Platform.listInputs(function (list) {
      if (ask !== inputsAsk) return;
      var next = [{ tv: true }].concat((list || []).filter(function (i) { return i && i.label; }).map(function (i) { return { input: i }; }));
      if (inputsKey(next) === inputsKey(inputs)) { inputs = next; return; }   // the same cards; `source` may be a new object
      inputs = next;
      drawerMark = null;
      renderInputs();
      paintDrawer();
    });
  }

  /** The head, the focus mark, the scroll position of the grid and of Nguồn vào, the scroll marks. jump: no gliding. */
  function paintDrawer(jump) {
    paintHead();
    if (dr.pick) dr.zone = 'apps';             // Nguồn vào is not part of pick mode
    else if (dr.zone === 'apps' && !apps.length) dr.zone = 'inputs';
    dr.app = clamp(dr.app, 0, Math.max(0, apps.length - 1));
    dr.input = clamp(dr.input, 0, inputs.length - 1);
    var tile = dr.zone === 'apps' && apps.length ? gridTiles[apps[dr.app].id] : null;
    drawerMark = mark(drawerMark, dr.zone === 'apps' ? (tile ? tile.icon : null) : inputEls[dr.input] || null);

    var rows = Math.ceil(apps.length / COLS);
    dr.first = dr.zone === 'apps' ? firstRow(dr.first, Math.floor(dr.app / COLS), rows) : clamp(dr.first, 0, Math.max(0, rows - ROWS_SHOWN));
    if (dr.zone === 'inputs') dr.shift = inputShift(dr.shift, dr.input, inputs.length);
    else dr.shift = clamp(dr.shift, 0, maxShift(inputs.length));

    if (jump) drawerEl.classList.add('drJump');
    gridEl.style.transform = 'translate3d(0,' + (-dr.first * ROW_PITCH) + 'px,0)';
    inputsEl.style.transform = 'translate3d(' + (-dr.shift) + 'px,0,0)';
    if (rows > ROWS_SHOWN) {
      var h = Math.round(BAR_H * ROWS_SHOWN / rows);
      thumbEl.style.height = h + 'px';
      thumbEl.style.transform = 'translate3d(0,' + Math.round((BAR_H - h) * dr.first / (rows - ROWS_SHOWN)) + 'px,0)';
    }
    show(barEl, rows > ROWS_SHOWN);
    // More cards than fit: the cards in view end flush with the window, so a mark says on which side others wait.
    show(moreL, dr.shift > 0);
    show(moreR, dr.shift < maxShift(inputs.length));
    if (jump) {
      void drawerEl.offsetWidth;   // the new positions are taken in before gliding is switched back on
      drawerEl.classList.remove('drJump');
    }
  }

  function open(picking) {
    ok.cancel();
    armed = null;
    arrangeOff();
    if (dr.dirty) renderDrawer();
    dr.pick = !!picking;
    dr.back = false;
    dr.zone = 'apps';
    dr.app = 0;
    dr.input = 0;
    dr.first = 0;
    dr.shift = 0;
    dr.open = true;
    paintRow();            // the row's tile lets go of its ring while the drawer covers it
    paintDrawer(true);
    drawerEl.classList.add('open');
    document.body.classList.add('drOpen');   // drawer.css: the row under it is not drawn once it is up
    loadInputs();
    Core.idle(load);       // an app installed meanwhile, on a TV that does not tell (Platform.onAppsChanged)
  }

  function openDrawer() { open(false); }

  /** Pick mode from outside the drawer (Cài đặt): leaving it closes the drawer. */
  function pick() {
    if (!dr.open) { open(true); return; }
    if (!dr.pick) { dr.pick = true; dr.back = true; paintDrawer(); }
  }

  /** Red in the drawer. */
  function togglePick() {
    if (dr.pick) { leavePick(); return; }
    dr.pick = true;
    dr.back = true;
    paintDrawer();
  }

  /** Red or Back in pick mode: back to where it was entered from. */
  function leavePick() {
    if (!dr.back) { closeDrawer(); return; }
    dr.pick = false;
    dr.back = false;
    paintDrawer();
  }

  /** Blue in the drawer: the card of Nguồn vào that was focused last, at first Truyền hình. */
  function toInputs() {
    if (dr.pick) return;
    dr.zone = 'inputs';
    paintDrawer();
  }

  /** Green in the drawer. Our own 'settings' listener sorts the grid again; Cài đặt shows the same value. */
  function switchSort() {
    Core.settings.drawerSort = Core.settings.drawerSort === 'recent' ? 'name' : 'recent';
    Core.save();
    Core.emit('settings', 'drawerSort');
  }

  /** quiet (reset): at once, and nobody is told. */
  function shut(quiet) {
    if (!dr.open) return;
    ok.cancel();
    armed = null;
    dr.open = false;
    dr.pick = false;
    dr.back = false;
    if (quiet) drawerEl.classList.add('drNow');
    drawerEl.classList.remove('open');
    document.body.classList.remove('drOpen');
    document.body.classList.remove('drPick');
    if (quiet) {
      paintHead();         // sliding away it keeps the look it had; gone at once it is the plain drawer again
      void drawerEl.offsetWidth;
      drawerEl.classList.remove('drNow');
    }
    if (!quiet) focusRow(rowIndex);
  }

  function closeDrawer() { shut(false); }

  function drawerKey(action, phase) {
    if (action === 'red' || action === 'green' || action === 'blue') {
      if (phase === 'down') { if (action === 'red') togglePick(); else if (action === 'green') switchSort(); else toInputs(); }
      return true;
    }
    if (!USED[action]) return false;           // yellow: home.js starts arrange mode
    if (phase === 'up') return true;
    var down = phase === 'down';
    if (action === 'back') {
      if (down) { if (dr.pick) leavePick(); else closeDrawer(); }
    } else if (action === 'ok') {
      if (!down) return true;
      if (dr.pick) { if (apps[dr.app]) toggleHome(apps[dr.app]); }
      else if (dr.zone === 'inputs') switchTo(inputs[dr.input]);
      else if (apps[dr.app]) armed = apps[dr.app].id;
    } else {
      var to = step({ zone: dr.zone, index: dr.zone === 'apps' ? dr.app : dr.input, apps: apps.length,
        inputs: dr.pick ? 0 : inputs.length, shift: dr.shift }, action);
      if (to === 'close') {
        if (down && !dr.pick) closeDrawer();   // a held Up stops at the first row; a mode is left with Back or red
      } else {
        dr.zone = to.zone;
        if (to.zone === 'apps') dr.app = to.index; else dr.input = to.index;
        paintDrawer();
      }
    }
    return true;
  }

  // ---- the lists -------------------------------------------------------------------------------

  /** The stored Home row as ids, or null when there is none: then the row is the default one. */
  function storedHome() {
    var ids = S.get(HOME_KEY, null);
    return Array.isArray(ids) ? ids : null;
  }

  /** The same apps under the same names may still come with other artwork (the TV's answer after the kept list). */
  function same(a, b) {
    if (signature(a) !== signature(b)) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i].icon !== b[i].icon || a[i].iconPath !== b[i].iconPath || a[i].storeId !== b[i].storeId) return false;
    }
    return true;
  }

  /** Work both lists out again and redraw if they are other ones. The focus stays on its app where it can. */
  function apply() {
    var base = defaultOrder(all, C), every = base.concat(siteApps(C.sites));
    var ids = storedHome();
    var nextHome = ids ? homeOf(ids, every) : base.slice(0, DOCK_MAX);
    var nextApps = sorted(every, Core.settings.drawerSort);
    if (loaded && same(nextApps, apps) && same(nextHome, home)) return;

    var rowId = !rowOnSettings && home[rowIndex] ? home[rowIndex].id : null;
    var gridId = apps[dr.app] ? apps[dr.app].id : null;
    apps = nextApps;
    home = nextHome;
    loaded = true;
    var n = home.length;
    var i = rowId ? at(home, rowId) : -1;
    rowIndex = rowOnSettings ? n : i !== -1 ? i : clamp(rowIndex, 0, n);
    if (arr) {
      if (!n) arr = null;                                  // nothing left to arrange
      else if (arr.held && at(home, arr.held) === -1) arr.held = null;
    }
    if (!arr) rowOnSettings = rowIndex === n;
    i = gridId ? at(apps, gridId) : -1;
    if (i !== -1) dr.app = i;

    dockSig = null;
    renderDock();
    showRow();
    if (dr.open) renderDrawer(); else queueDrawer();
  }

  /** The row fades in with its apps (drawer.css). */
  function showRow() { document.body.classList.add('dkUp'); }

  /** The TV may have had no network yet, or the site was slow: Icons asks again for what is missing. */
  function remountSites() {
    home.forEach(function (a) { if (a.url && dockTiles[a.id]) Icons.mount(dockTiles[a.id].icon, a, dockSize()); });
    apps.forEach(function (a) { if (a.url && gridTiles[a.id]) Icons.mount(gridTiles[a.id].icon, a, GRID_SIZE); });
  }

  function load() {
    if (loaded) remountSites();
    setTimeout(showRow, ROW_WAIT_MS);   // a TV that is slow to list its apps: "Cài đặt" alone, rather than nothing
    Platform.listApps(function (list, cached) {
      if (cached && loaded) return;     // the kept list is for the start: what is on screen is as new, or newer
      all = Array.isArray(list) ? list : [];
      Platform.setKnownApps(all);
      apply();
      Core.emit('apps', all);
    });
  }

  // ---- keys, lifecycle -------------------------------------------------------------------------

  function key(action, phase) {
    if (action === 'ok' && phase === 'up') {
      var id = armed;
      armed = null;
      if (!ok.up() && id !== null && dr.open && !dr.pick) tap(id);
      return true;
    }
    if (action !== 'ok' && phase === 'down') { ok.cancel(); armed = null; }   // another key while OK is down: OK is off
    if (dr.open) return drawerKey(action, phase);
    return arr ? arrangeKey(action, phase) : rowKey(action, phase);
  }

  function reset() {
    ok.cancel();
    armed = null;
    arr = null;
    shut(true);
    rowIndex = 0;
    rowOnSettings = loaded && home.length === 0;
    paintRow();
  }

  function init(o) {
    onExit = (o && o.onExit) || function () {};
    dockEl = $('dock');
    drawerEl = $('drawer');

    dockEl.textContent = '';
    dockEl.appendChild(el('div', 'dkFrame'));
    var bar = dockEl.appendChild(el('div', 'dkBar'));
    bar.appendChild(el('div', 'dkMode', T('Sắp xếp Trang chủ')));
    rowKeysEl = bar.appendChild(el('div', 'dkKeys'));
    rowEl = dockEl.appendChild(el('div', 'dkRow'));
    settingsTile = makeTile('dk');
    settingsTile.el.className = 'dkTile dkSettings';
    settingsTile.icon.innerHTML = ICON_SETTINGS;
    settingsTile.name.textContent = T('Cài đặt');
    settingsTile.el.appendChild(el('div', 'dkBadge', T('Bản mới')));
    rowEl.appendChild(settingsTile.el);

    drawerEl.textContent = '';
    var head = drawerEl.appendChild(el('div', 'drHead'));
    titleEl = head.appendChild(el('div', 'drTitle'));
    countEl = head.appendChild(el('div', 'drCount'));
    legendEl = drawerEl.appendChild(el('div', 'drLegend'));
    gridEl = drawerEl.appendChild(el('div', 'drView')).appendChild(el('div', 'drGrid'));
    barEl = drawerEl.appendChild(el('div', 'drBar hidden'));
    thumbEl = barEl.appendChild(el('div', 'drThumb'));
    drawerEl.appendChild(el('div', 'drNote', T('Ứng dụng có dấu tích đang ở Trang chủ. Bỏ khỏi Trang chủ thì ứng dụng vẫn nằm ở đây.')));
    drawerEl.appendChild(el('div', 'drSub', T('Nguồn vào')));
    inputsEl = drawerEl.appendChild(el('div', 'drInView')).appendChild(el('div', 'drInputs'));
    moreL = drawerEl.appendChild(el('div', 'drMore drMoreL hidden'));
    moreL.innerHTML = ICON_MORE_L;
    moreR = drawerEl.appendChild(el('div', 'drMore drMoreR hidden'));
    moreR.innerHTML = ICON_MORE_R;
    renderInputs();
    paintRow();
    paintHead();

    Platform.onAppsChanged(load);

    // A newer version of this app is out (settings.js), or '': marked until it is installed.
    Core.on('update', function (version) { flag(settingsTile.el, 'dkNew', !!version); });

    // Another sort starts the grid from its top; another theme may have icons of another size on the row.
    Core.on('settings', function (what) {
      if (!loaded) return;
      if (what === 'theme') { dockSig = null; renderDock(); return; }
      apply();
      if (what !== 'drawerSort') return;
      dr.app = 0;
      dr.first = 0;
      paintDrawer();
    });
  }

  root.Launcher = {
    init: init, load: load, focus: focus, blur: blur, key: key,
    openDrawer: openDrawer, closeDrawer: closeDrawer, drawerOpen: function () { return dr.open; },
    pick: pick, picking: function () { return dr.open && dr.pick; },
    arrange: function (on) { return arrange(!!on); }, arranging: function () { return !!arr; },
    homeCount: function () { return home.length; },
    openDock: openDock, reset: reset,
    candidates: candidates, defaultOrder: defaultOrder, sorted: sorted, homeOf: homeOf, toggled: toggled,
    step: step, moveTarget: moveTarget, moved: moved, firstRow: firstRow, inputShift: inputShift, press: press
  };
})(this);
