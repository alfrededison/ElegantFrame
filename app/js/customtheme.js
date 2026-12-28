/*
 * The family's own themes: made on a phone or taken from a file (service/setup.html), kept by profile.js under
 * elegantframe.themes, offered beside the built-in ones (settings.js). A theme holds values only, never CSS:
 *
 *   {id, name, base, colors: {ink, iv, gold, focus}, tint, corner, frame: {color, width} | null, picture}
 *
 * base is the look it starts from (BASES): that look's rules in themes.css draw it, and what is worked out here from the
 * few values above goes over their variables, in the style of <html>. The rules only these themes need are at the end of
 * themes.css (data-custom, data-frame).
 *
 * This file also runs on the phone: profile.js puts it into the setup page, whose preview is dressed by the same dress()
 * as the TV. So: no Platform, no Core, no T() in here.
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.CustomTheme = mod;
})(this, function () {
  'use strict';

  var MAX = 4;                    // with the eight built-in ones: three full lines of tiles
  var NAME_MAX = 15;              // what fits under a tile (198px, sheets.css), as the longest built-in name does
  var PICTURE_MAX = 140000;       // characters of the data URL: a JPEG of about 100 KB
  var PICTURE_W = 960, PICTURE_H = 540;   // what the phone makes of any picture; the TV enlarges it
  var TINT_MAX = 0.95, CORNER_MAX = 44, FRAME_MAX = 12;

  // look: its name in themes.css (data-theme). colors, tint and corner: what a theme has that does not say. least: below
  // this tint there would be nothing quiet behind the text.
  var BASES = {
    classic: { look: 'classic', colors: { ink: '#0F0B08', iv: '#F7F0E4', gold: '#F2CF63', focus: '#F7F0E4' }, tint: 0.8, least: 0.6, corner: 28 },
    aero: { look: 'aero', colors: { ink: '#071626', iv: '#F6FBFF', gold: '#A5E3FF', focus: '#60C8FF' }, tint: 0.66, least: 0.3, corner: 14 },
    tvos: { look: 'tvos', colors: { ink: '#1E1E21', iv: '#FFFFFF', gold: '#FFFFFF', focus: '#FFFFFF' }, tint: 0.66, least: 0.3, corner: 36 },
    tvosCrystal: { look: 'tvosCrystal', colors: { ink: '#161618', iv: '#FFFFFF', gold: '#FFE7A3', focus: '#FFFFFF' }, tint: 0.1, least: 0, corner: 36 },
    tvosClear: { look: 'tvosClear', colors: { ink: '#161618', iv: '#FFFFFF', gold: '#FFE7A3', focus: '#FFFFFF' }, tint: 0.1, least: 0, corner: 36 },
    // Not one of the built-in names: themes.css gives it the shapes of ^="rainbow" and this theme's own picture.
    picture: { look: 'rainbowPicture', colors: { ink: '#1C140E', iv: '#F8F1E7', gold: '#EBCB8B', focus: '#F8F1E7' }, tint: 0.2, least: 0, corner: 16 }
  };

  // ---- colours -----------------------------------------------------------------------------------

  /** '#RRGGBB' of a hex colour, or null: nothing else gets into a style. */
  function hex(v) {
    if (typeof v !== 'string') return null;
    var s = v.trim().toUpperCase();
    if (/^#[0-9A-F]{3}$/.test(s)) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    return /^#[0-9A-F]{6}$/.test(s) ? s : null;
  }

  function rgb(h) { return [1, 3, 5].map(function (i) { return parseInt(h.slice(i, i + 2), 16); }); }

  /** a with `part` (0 to 1) of b in it. */
  function mix(a, b, part) {
    var x = rgb(a), y = rgb(b);
    return '#' + x.map(function (v, i) {
      var n = Math.round(v + (y[i] - v) * part).toString(16).toUpperCase();
      return n.length < 2 ? '0' + n : n;
    }).join('');
  }

  function rgba(h, alpha) { return 'rgba(' + rgb(h).join(', ') + ', ' + Math.round(alpha * 1000) / 1000 + ')'; }

  /** Relative luminance, 0 to 1 (WCAG). */
  function light(h) {
    var c = rgb(h).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }

  /** 1 (the same) to 21 (black and white). */
  function contrast(a, b) {
    var x = light(a) + 0.05, y = light(b) + 0.05;
    return x > y ? x / y : y / x;
  }

  /** Text on a fill of the theme's own: its dark colour where that reads, else black or white, whichever reads better. */
  function inkOn(fill, ink) {
    if (contrast(ink, fill) >= 4.5) return ink;
    return contrast('#000000', fill) >= contrast('#FFFFFF', fill) ? '#000000' : '#FFFFFF';
  }

  /** How light (0 to 1, as a pixel says it) a picture may be anywhere, for text of this colour to read on it. */
  function pictureTop(iv) {
    return Math.pow(Math.max(0.01, (light(iv) + 0.05) / 5 - 0.05), 1 / 2.2);
  }

  // ---- the picture -------------------------------------------------------------------------------

  /**
   * {w, h} out of the header of a JPEG, or null. A small file can hold a picture that fills the TV's memory. Only the
   * segments a plain JPEG begins with are walked over: past anything else the TV's decoder might find another size.
   */
  function jpegSize(url) {
    var bin, i = 2, mark, size;
    try { bin = atob(url.slice(url.indexOf(',') + 1)); } catch (e) { return null; }
    function at(k) { return bin.charCodeAt(k); }
    if (at(0) !== 0xFF || at(1) !== 0xD8) return null;
    while (i + 9 < bin.length) {
      if (at(i) !== 0xFF) return null;
      mark = at(i + 1);
      if (mark >= 0xC0 && mark <= 0xC2) return { w: at(i + 7) * 256 + at(i + 8), h: at(i + 5) * 256 + at(i + 6) };
      // APP0 to APP15, a comment; the tables: quantisation, Huffman, restart interval
      if (!((mark >= 0xE0 && mark <= 0xEF) || mark === 0xFE || mark === 0xDB || mark === 0xC4 || mark === 0xDD)) return null;
      size = at(i + 2) * 256 + at(i + 3);
      if (size < 2) return null;
      i += 2 + size;
    }
    return null;
  }

  function isPicture(v) {
    if (typeof v !== 'string' || v.length > PICTURE_MAX || !/^data:image\/jpeg;base64,[A-Za-z0-9+\/]+={0,2}$/.test(v)) return false;
    var size = jpegSize(v);
    return !!size && size.w > 0 && size.h > 0 && size.w <= 2 * PICTURE_W && size.h <= 2 * PICTURE_H;
  }

  // ---- one theme -----------------------------------------------------------------------------------

  function between(v, low, high, otherwise) {
    return typeof v === 'number' && isFinite(v) ? Math.max(low, Math.min(high, v)) : otherwise;
  }

  /** One line of NAME_MAX characters at most: a letter with its marks is one, and no emoji is cut in half. */
  function shortName(s) {
    return s.normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).replace(/[\uD800-\uDBFF]$/, '').trim();
  }

  function isBase(v) { return typeof v === 'string' && BASES.hasOwnProperty(v); }

  /** Any object as a whole theme: what is missing or cannot be used is as in its base. Not yet one to keep: see clean(). */
  function fill(raw) {
    raw = raw && typeof raw === 'object' ? raw : {};
    var base = isBase(raw.base) ? raw.base : 'tvos', of = BASES[base], out = { base: base, colors: {} };
    var colors = raw.colors && typeof raw.colors === 'object' ? raw.colors : {}, frame = raw.frame;
    if (typeof raw.id === 'string' && /^own-[a-z0-9]{1,20}$/.test(raw.id)) out.id = raw.id;
    out.name = typeof raw.name === 'string' ? shortName(raw.name) : '';
    ['ink', 'iv', 'gold'].forEach(function (k) { out.colors[k] = hex(colors[k]) || of.colors[k]; });
    // Without a colour of its own the focus goes with the text, unless nothing at all was chosen.
    out.colors.focus = hex(colors.focus) || (hex(colors.iv) ? out.colors.iv : of.colors.focus);
    out.tint = Math.round(between(raw.tint, of.least, TINT_MAX, of.tint) * 100) / 100;
    out.corner = Math.round(between(raw.corner, 0, CORNER_MAX, of.corner));
    var width = frame && typeof frame === 'object' ? Math.round(between(frame.width, 0, FRAME_MAX, 0)) : 0;
    out.frame = width ? { color: hex(frame.color) || out.colors.gold, width: width } : null;
    if (base === 'picture' && isPicture(raw.picture)) out.picture = raw.picture;
    return out;
  }

  /**
   * What is wrong with a filled theme: 'text' (nobody could read it: light text on dark is what every page is made for,
   * with the clock on the wallpaper itself), 'picture' (its base needs one), 'name'; and, only worth a word, 'faint'
   * (text or accent that is hard to read).
   */
  function faults(t) {
    var c = t.colors, text = contrast(c.iv, c.ink), out = [];
    if (light(c.iv) <= light(c.ink) || text < 3) out.push('text');
    if (t.base === 'picture' && !t.picture) out.push('picture');
    if (!t.name) out.push('name');
    if (out.indexOf('text') === -1 && (text < 4.5 || contrast(c.gold, c.ink) < 3)) out.push('faint');
    return out;
  }

  /** The theme in what a phone or a file sent, or null when there is none that can be used. */
  function clean(raw) {
    if (!raw || typeof raw !== 'object' || !isBase(raw.base)) return null;
    var t = fill(raw);
    return faults(t).every(function (f) { return f === 'faint'; }) ? t : null;
  }

  // ---- wearing it ----------------------------------------------------------------------------------

  /** The variables of base.css and themes.css, out of the few values of a filled theme. */
  function variables(t) {
    var c = t.colors, ink = c.ink, iv = c.iv, focus = c.focus, aero = t.base === 'aero';
    var clear = t.base === 'tvosCrystal' || t.base === 'tvosClear', white = '#FFFFFF', black = '#000000';
    // The glass button of Aero gets lighter upwards: dark text only, so its colour must not be a dark one.
    if (aero) while (light(focus) < 0.35) focus = mix(focus, white, 0.1);
    var on = inkOn(focus, ink), paper = aero ? mix(focus, white, 0.7) : focus, page = Math.min(0.97, t.tint + 0.1);
    var v = {
      '--ink': ink, '--ink-rgb': rgb(ink).join(', '),
      '--iv': iv, '--iv-rgb': rgb(iv).join(', '),
      '--gold': c.gold, '--gold-rgb': rgb(c.gold).join(', '),
      '--mute': mix(iv, ink, clear ? 0.08 : 0.18),
      '--panel': rgba(ink, t.tint),
      '--paper': paper, '--paper-ink': on, '--paper-mute': mix(on, paper, 0.28),
      '--focus': focus, '--focus-ink': on, '--focus-ink-rgb': rgb(on).join(', '), '--focus-mute': mix(on, focus, 0.25),
      // On clear glass a middling tile is lost over the wallpaper: a dark one.
      '--tile': mix(ink, iv, clear ? 0.12 : 0.28), '--tile-low': mix(ink, iv, 0.1),
      '--card': rgba(iv, 0.1),
      '--chip': mix(contrast(ink, white) > 7 ? ink : black, iv, 0.18),
      '--ring': '0 0 0 4px ' + focus + ', 0 26px 46px rgba(0, 0, 0, 0.55)',
      // On <html> for the panes; the elements that have their own in themes.css take the other three.
      '--glassTint': rgba(ink, t.tint), '--paneTint': rgba(ink, t.tint), '--dataTint': rgba(ink, page), '--pageTint': rgba(ink, page),
      '--corner': t.corner + 'px',
      '--picture': t.picture ? 'url(' + t.picture + ')' : 'none'
    };
    if (t.base === 'classic') v['--ring'] = '0 0 0 6px ' + ink + ', 0 0 0 12px ' + focus + ', 0 26px 50px rgba(0, 0, 0, 0.55)';
    if (aero) {
      v['--glow-rgb'] = rgb(focus).join(', ');
      v['--halo'] = mix(focus, black, 0.2);
      v['--rim'] = v['--rimToday'] = mix(focus, black, 0.45);
      v['--focus'] = 'linear-gradient(180deg, ' + mix(focus, white, 0.92) + ' 0%, ' + mix(focus, white, 0.78) + ' 50%, ' +
        mix(focus, white, 0.55) + ' 50%, ' + mix(focus, white, 0.35) + ' 100%)';
      v['--ring'] = '0 0 0 4px ' + iv + ', 0 0 0 8px ' + v['--halo'] + ', 0 0 46px 16px ' + rgba(focus, 0.75);
    }
    if (t.frame) {
      // As in Khung gỗ, from the outside in: a dark edge with light on its upper side, the frame, the groove, its shadow.
      var edge = function (w, shade) {
        return 'inset 0 0 0 1px rgba(0, 0, 0, 0.6), inset 0 3px 1px rgba(255, 255, 255, 0.3), inset 0 0 0 ' + w + 'px ' + rgba(t.frame.color, 0.8) +
          ', inset 0 0 0 ' + (w + 2) + 'px rgba(0, 0, 0, 0.55)' + (shade ? ', inset 0 5px 14px ' + (w + 2) + 'px rgba(0, 0, 0, 0.3)' : '');
      };
      v['--edge'] = edge(t.frame.width, true);
      v['--edgeThin'] = edge(Math.ceil(t.frame.width / 2), false);
      v['--edgePage'] = edge(t.frame.width * 2, true);
    }
    return v;
  }

  // Every variable a theme may set: those of the one before must not stay behind.
  var ALL = Object.keys(variables(fill({ base: 'aero', frame: { width: 1 } })));

  /** Puts a filled theme on el (the <html> of the TV's page, or of the phone's preview); null takes it off. */
  function dress(el, t) {
    var v = t ? variables(t) : {};
    ALL.forEach(function (k) { if (v[k]) el.style.setProperty(k, v[k]); else el.style.removeProperty(k); });
    if (t) {
      el.setAttribute('data-theme', BASES[t.base].look);
      el.setAttribute('data-custom', '');
    } else el.removeAttribute('data-custom');
    if (t && t.frame) el.setAttribute('data-frame', ''); else el.removeAttribute('data-frame');
  }

  // ---- the ones this TV has --------------------------------------------------------------------------

  var own = [], tiles = {}, worn = false;

  function find(id) {
    for (var i = 0; i < own.length; i++) { if (own[i].id === id) return own[i]; }
    return null;
  }

  /** The list as it was stored or sent: what cannot be used is left out. Returns what is kept. */
  function use(list) {
    own = [];
    tiles = {};
    (Array.isArray(list) ? list : []).forEach(function (raw) {
      var t = own.length < MAX ? clean(raw) : null;
      if (t && t.id && !find(t.id)) own.push(t);
    });
    return own;
  }

  /** The name themes.css (and the glass of wall.js) knows settings.theme by. */
  function lookOf(id) {
    var t = find(id);
    return t ? BASES[t.base].look : id;
  }

  /** settings.theme, one's own or built-in, on the page. */
  function wear(el, id) {
    var t = find(id);
    if (t || worn) dress(el, t);
    worn = !!t;
    if (!t) el.setAttribute('data-theme', id);
  }

  // ---- its tile ------------------------------------------------------------------------------------

  /**
   * A small picture of a filled theme, as a data URL: the left part of Thời tiết, like the pictures in img/theme/
   * (1190 × 1019 of the screen, see tools/shots.js), in plain shapes.
   */
  function tile(t) {
    if (t.id && tiles[t.id]) return tiles[t.id];
    var c = t.colors, v = variables(t), r = t.corner, n = 0;
    var alpha = t.base === 'tvos' || t.base === 'aero' ? Math.max(0.75, t.tint) : t.base === 'classic' ? t.tint : t.base === 'picture' ? t.tint : Math.max(0.25, t.tint);
    function bar(x, y, w, h, fill, opacity) {
      return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + h / 2 + '" fill="' + fill + '" opacity="' + (opacity || 1) + '"/>';
    }
    function pane(x, y, w, h) {
      var id = 'c' + (++n), box = '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + r + '"', out = '', f = t.frame;
      if (t.picture) {
        out += '<clipPath id="' + id + '">' + box + '/></clipPath><use xlink:href="#p" clip-path="url(#' + id + ')"/>';
      }
      out += box + ' fill="' + c.ink + '" fill-opacity="' + alpha + '"/>';
      if (t.base !== 'classic' && !f) out += box + ' fill="#FFFFFF" fill-opacity="0.06" stroke="#FFFFFF" stroke-opacity="0.35" stroke-width="4"/>';
      if (f) {
        var k = Math.max(8, f.width * 1.4);   // a thin line would be gone at this size
        out += '<rect x="' + (x + k / 2) + '" y="' + (y + k / 2) + '" width="' + (w - k) + '" height="' + (h - k) + '" rx="' + Math.max(0, r - k / 2) +
          '" fill="none" stroke="' + f.color + '" stroke-width="' + k + '"/>';
      }
      return out;
    }
    var s = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="182" height="156" viewBox="76 34 1190 1019">' +
      '<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#23264F"/><stop offset="0.35" stop-color="#8A4F6B"/>' +
      '<stop offset="0.55" stop-color="#E0A05F"/><stop offset="0.6" stop-color="#6B5478"/><stop offset="1" stop-color="#1D1830"/></linearGradient>' +
      (t.picture ? '<image id="p" x="0" y="0" width="1920" height="1080" preserveAspectRatio="xMidYMid slice" xlink:href="' + t.picture + '"/>' : '') +
      '</defs><rect x="76" y="34" width="1190" height="1019" fill="url(#s)"/>' +
      pane(96, 54, 440, 946) + pane(560, 54, 680, 452);
    s += '<circle cx="190" cy="215" r="48" fill="' + c.iv + '" opacity="0.9"/>' + bar(290, 165, 190, 96, c.iv) + bar(128, 320, 200, 34, c.iv);
    for (var i = 0; i < 6; i++) s += bar(128, 420 + i * 82, 130, 20, v['--mute'], 0.8) + bar(400, 420 + i * 82, 100, 20, c.iv);
    s += '<path d="M600 250C700 290 780 340 860 336S980 200 1050 200S1150 250 1200 290" fill="none" stroke="#F2CF63" stroke-width="12"/>' +
      bar(592, 86, 170, 26, c.iv) + bar(592, 456, 600, 14, v['--mute'], 0.6);
    for (i = 0; i < 4; i++) {
      var x = 560 + i * 182, on = i === 0;
      s += on ? '<rect x="' + x + '" y="520" width="170" height="470" rx="' + r + '" fill="' + v['--paper'] + '"/>' : pane(x, 530, 170, 470);
      s += bar(x + 50, 570, 70, 24, on ? v['--paper-ink'] : c.iv) + bar(x + 45, 710, 80, 34, on ? v['--paper-ink'] : c.iv) +
        bar(x + 60, 900, 50, 24, on ? v['--paper-mute'] : v['--mute']);
    }
    s = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s + '</svg>');
    if (t.id && find(t.id) === t) tiles[t.id] = s;
    return s;
  }

  return { MAX: MAX, NAME_MAX: NAME_MAX, PICTURE_MAX: PICTURE_MAX, PICTURE_W: PICTURE_W, PICTURE_H: PICTURE_H, TINT_MAX: TINT_MAX,
    CORNER_MAX: CORNER_MAX, FRAME_MAX: FRAME_MAX, BASES: BASES, fill: fill, isBase: isBase, faults: faults, clean: clean, isPicture: isPicture,
    pictureTop: pictureTop, contrast: contrast, dress: dress, tile: tile, use: use, all: function () { return own; }, find: find, lookOf: lookOf, wear: wear };
});
