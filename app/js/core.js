/*
 * Shared by every page module: configuration, live settings, small helpers, the toast, the event bus.
 * Loaded after platform.js and i18n.js, before every other module of the page.
 *
 * Events: 'day' (data = Date), 'weather' (see weather.js), 'apps' (the list), 'settings' (the key that
 * changed, or 'profile' when the phone sent something), 'resume', 'update' (the newer version of this app, or '').
 */
(function (root) {
  'use strict';

  var C = CONFIG;
  var S = Platform.store;
  var $ = function (id) { return document.getElementById(id); };

  // ---- settings ------------------------------------------------------------------------------

  function loadSettings() {
    var stored = S.get('settings', null);
    var s = Object.assign({}, C.defaults, stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : null);
    // Lists are copied: changing a setting must never change the defaults in CONFIG.
    Object.keys(s).forEach(function (k) { if (Array.isArray(s[k])) s[k] = s[k].slice(); });
    return s;
  }

  var settings = loadSettings();
  function save() { S.set('settings', settings); }

  // ---- helpers -------------------------------------------------------------------------------

  var ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) {
    return s === null || s === undefined ? '' : String(s).replace(/[&<>"']/g, function (c) { return ESCAPES[c]; });
  }

  function plain(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().trim();
  }

  var toastTimer = null, busyText = '', strainText = '';
  function toast(text) {
    var t = $('toast');
    if (!t) return;
    t.textContent = text;
    t.classList.remove('busy');
    t.classList.add('shown');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastTimer = null; afterToast(); }, 2400);
  }

  function afterToast() {
    var t = $('toast');
    if (!t) return;
    if (!busyText && !strainText) return t.classList.remove('shown');
    t.textContent = busyText || strainText;
    t.classList.add('busy');
    t.classList[busyText ? 'remove' : 'add']('strain');
    t.classList.add('shown');
  }

  /** Something is under way: said in the toast's place, with a turning ring, until busy(''). A toast goes first. */
  function busy(text) {
    busyText = text || '';
    if (!toastTimer) afterToast();
  }

  /**
   * The TV is at its limit, until strained(''): a small mark in the margin, which gives way to a toast and to busy(). say:
   * first the text, as a toast, if nothing else is being said; true when it was.
   */
  function strained(text, say) {
    strainText = text || '';
    if (toastTimer) return false;
    if (strainText && say && !busyText) { toast(strainText); return true; }
    afterToast();
    return false;
  }

  /** Always with a time limit: a page that is not painted (Art Mode) may get no idle time for a long while. */
  function idle(fn, timeoutMs) {
    var run = function () { fn(); };
    if (root.requestIdleCallback) return root.requestIdleCallback(run, { timeout: timeoutMs || 3000 });
    return setTimeout(run, 1);
  }

  // ---- events between modules ----------------------------------------------------------------

  var listeners = {};

  function on(name, fn) {
    (listeners[name] || (listeners[name] = [])).push(fn);
  }

  /** One listener that throws must not keep the others (the clock, the weather) from hearing the event. */
  function emit(name, data) {
    var list = (listeners[name] || []).slice();
    for (var i = 0; i < list.length; i++) {
      try { list[i](data); } catch (e) { console.error('Core.emit ' + name, e); }
    }
  }

  // ---- air quality faces ---------------------------------------------------------------------

  // One face per band, from good to hazardous: colour of the disc, the features drawn on a 48×48 box, and what a
  // screen reader says.
  var FACES = [
    ['#3DDC84', 'M13 21q3-4 6 0M29 21q3-4 6 0M14 28q10 11 20 0', T('Mặt biểu thị mức tốt')],
    ['#F5D63D', 'M16 20v2M32 20v2M16 30q8 5 16 0', T('Mặt biểu thị mức trung bình')],
    ['#FF9A3C', 'M16 21v2M32 21v2M17 32h14M12 14l6 1.5M36 14l-6 1.5', T('Mặt biểu thị mức kém')],
    ['#FF5A5A', 'M16 22v2M32 22v2M16 34q8-7 16 0M12 17l7-3M36 17l-7-3', T('Mặt biểu thị mức xấu')],
    ['#B36BFF', 'M16 18v2M32 18v2M11 13l7 2M37 13l-7 2M13 27q11-6 22 0v6q-11 9-22 0zM13 28l-8-3M35 28l8-3M18 31h12',
      T('Mặt biểu thị mức rất xấu')],
    ['#D6336C', 'M13 15l6 6M19 15l-6 6M29 15l6 6M35 15l-6 6M13 28q11-6 22 0v6q-11 9-22 0zM13 29l-8-3M35 29l8-3' +
      'M20 30v5M24 30v5M28 30v5', T('Mặt biểu thị mức nguy hại')]
  ];

  /** A level outside 0..5 gives the nearest face; something that is not a number gives the first. */
  function face(level, size) {
    var i = Math.round(Number(level));
    if (!(i > 0)) i = 0;
    if (i > 5) i = 5;
    var px = Number(size) > 0 ? Number(size) : 48;
    var f = FACES[i];
    return '<svg class="face" role="img" aria-label="' + esc(f[2]) + '" width="' + px + '" height="' + px + '" viewBox="0 0 48 48">' +
      '<circle cx="24" cy="24" r="24" fill="' + f[0] + '"/>' +
      '<g fill="none" stroke="#2A1C10" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="' + f[1] + '"/></g></svg>';
  }

  // ---- key legend -----------------------------------------------------------------------------

  var COLOUR_KEYS = { red: 'lgRed', green: 'lgGreen', yellow: 'lgYellow', blue: 'lgBlue' };

  function legend(items) {
    var html = '';
    (items || []).forEach(function (it) {
      if (!it || !it.text) return;
      var colour = COLOUR_KEYS[it.key];
      html += '<span class="lg' + (colour ? ' ' + colour : '') + '">' +
        (colour ? '<i></i>' : '<b class="lgCap">' + esc(it.cap || it.key) + '</b>') + esc(it.text) + '</span>';
    });
    return '<div class="legend">' + html + '</div>';
  }

  root.Core = { C: C, S: S, settings: settings, save: save, $: $, esc: esc, plain: plain, toast: toast, busy: busy, strained: strained, idle: idle,
    on: on, emit: emit, face: face, legend: legend };
})(this);
