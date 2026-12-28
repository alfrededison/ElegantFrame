'use strict';
// The family's own themes (customtheme.js): what of a file or a phone's message is kept, that nothing but values gets into
// a style, that whatever colours are chosen can be read, and what is put on <html> and taken off again.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CSS = fs.readFileSync(path.join(__dirname, '..', 'app', 'css', 'themes.css'), 'utf8');

/** The module with nothing on it yet. */
function fresh() {
  delete require.cache[require.resolve('../app/js/customtheme.js')];
  return require('../app/js/customtheme.js');
}
const CT = fresh();

/** A JPEG as far as its header goes. more: bytes after it, to make it larger. */
function jpeg(w, h, more = 0) {
  const app0 = [0xFF, 0xE0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const sof = [0xFF, 0xC0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1];
  return 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xFF, 0xD8].concat(app0, sof)), Buffer.alloc(more, 7)]).toString('base64');
}
const PICTURE = jpeg(960, 540);

/** <html>, with what is on it. */
function page() {
  const attrs = {}, vars = {};
  return { attrs, vars, setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; },
    style: { setProperty: (k, v) => { vars[k] = v; }, removeProperty: (k) => { delete vars[k]; } } };
}

test('customtheme: a theme that says little is as its base for the rest', () => {
  for (const base of Object.keys(CT.BASES)) {
    const of = CT.BASES[base], t = CT.fill({ base, name: 'Nhà' });
    assert.deepEqual([t.colors, t.tint, t.corner, t.frame], [of.colors, of.tint, of.corner, null], base);
    assert.deepEqual(CT.faults(t), base === 'picture' ? ['picture'] : [], base);
  }
  const t = CT.clean({ base: 'tvos', name: '  Biển \n đêm ', colors: { ink: '#012', iv: '#eaf6ff' }, tint: 0.5, corner: 20.4, frame: { width: 6 }, extra: 1 });
  assert.deepEqual(t, { base: 'tvos', name: 'Biển đêm', colors: { ink: '#001122', iv: '#EAF6FF', gold: '#FFFFFF', focus: '#EAF6FF' },
    tint: 0.5, corner: 20, frame: { color: '#FFFFFF', width: 6 } });
  assert.deepEqual(CT.clean(JSON.parse(JSON.stringify(t))), t, 'what was kept is kept as it is');
});

test('customtheme: what cannot be used is not kept', () => {
  const ok = { base: 'aero', name: 'Biển' };
  assert.ok(CT.clean(ok));
  for (const raw of [null, undefined, 7, 'aero', [], {}, { name: 'Biển' }, { base: 'toString', name: 'Biển' }, { base: 'rainbowWood', name: 'Biển' },
    { base: ['aero'], name: 'Biển' }, { base: 'aero' }, { base: 'aero', name: '  ' }, { base: 'aero', name: { toString: 1 } },
    { base: 'picture', name: 'Đá' }, { base: 'picture', name: 'Đá', picture: 'https://example.com/a.jpg' },
    { base: 'aero', name: 'Trắng', colors: { ink: '#FFFFFF', iv: '#101010' } }, { base: 'aero', name: 'Xám', colors: { ink: '#555555', iv: '#777777' } }]) {
    assert.equal(CT.clean(raw), null, JSON.stringify(raw));
  }
  // An id is only ever one of the kind the phone makes.
  assert.equal(CT.clean(Object.assign({ id: 'own-abc1' }, ok)).id, 'own-abc1');
  for (const id of ['classic', 'own-', 'own-ABC', 'own-a"b', 'own-' + 'a'.repeat(21), 7, null]) assert.equal('id' in CT.clean(Object.assign({ id }, ok)), false, String(id));
});

test('customtheme: nothing but values reaches a style, whatever the file says', () => {
  const evil = 'red;background:url(https://example.com/x)';
  const t = CT.fill({ base: 'picture', name: '<img src=x>', colors: { ink: evil, iv: 'rgb(1,2,3)', gold: '#12345', focus: { toString: 1 } }, tint: '0.5', corner: Infinity,
    frame: { color: 'url(x)', width: 1e9 }, picture: PICTURE + ')' });
  assert.deepEqual(t.colors, CT.BASES.picture.colors);
  assert.deepEqual([t.tint, t.corner, t.frame, 'picture' in t], [0.2, 16, { color: '#EBCB8B', width: 12 }, false]);
  assert.deepEqual([CT.fill({ base: 'classic', tint: 0, corner: -5 }).tint, CT.fill({ base: 'classic', tint: 9, corner: 900 }).tint, CT.fill({ corner: 900 }).corner], [0.6, 0.95, 44]);
  for (const base of Object.keys(CT.BASES)) {
    const el = page();
    CT.dress(el, CT.fill({ base, colors: { ink: evil }, frame: { color: evil, width: 5 }, picture: PICTURE }));
    for (const [k, v] of Object.entries(el.vars)) {
      assert.match(k, /^--[a-zA-Z-]+$/);
      assert.match(v.replace('url(' + PICTURE + ')', ''), /^(?!.*url)[\w#%.,() -]*$/, k + ': ' + v);
    }
  }
  const svg = decodeURIComponent(CT.tile(CT.fill({ base: 'aero', colors: { ink: '"/><script>', gold: evil }, frame: { color: '"/><script>', width: 5 } })));
  assert.doesNotMatch(svg, /script|example\.com/);
});

test('customtheme: a name is one line, short enough for the space under a tile', () => {
  const name = (s) => CT.fill({ base: 'aero', name: s }).name;
  assert.equal(CT.NAME_MAX, 15);
  assert.equal(name('Kính trong suốt'), 'Kính trong suốt');       // the longest built-in name
  assert.equal(name('Phòng khách mùa hè năm nay'), 'Phòng khách mùa');
  assert.equal(name('Hoàng hôn Đà   Lạt mưa'), 'Hoàng hôn Đà Lạ');
  // As a Mac writes it, a letter and its marks apart: still fifteen letters.
  assert.equal(name('Kính trong suốt'.normalize('NFD')), 'Kính trong suốt');
  assert.equal(name('Sinh nhật cả 🎂🎂🎂'), 'Sinh nhật cả 🎂', 'no emoji cut in half');
});

test('customtheme: a picture is a JPEG in the theme itself, small in bytes and in pixels', () => {
  for (const [w, h] of [[960, 540], [1920, 1080], [480, 270]]) assert.equal(CT.isPicture(jpeg(w, h)), true, w + '×' + h);
  // Few bytes can be a picture of 400 megapixels, which would fill the TV's memory.
  for (const [w, h] of [[20000, 20000], [1921, 1080], [960, 1081], [0, 540]]) assert.equal(CT.isPicture(jpeg(w, h)), false, w + '×' + h);
  assert.equal(CT.isPicture(jpeg(960, 540, 90000)), true);
  assert.equal(CT.isPicture(jpeg(960, 540, 110000)), false);
  const head = 'data:image/jpeg;base64,';
  for (const v of [null, 7, '', head, head + 'AAAA', head + Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0xFF, 0xFF]).toString('base64'), PICTURE + ' ', PICTURE.slice(0, 40),
    PICTURE.replace('image/jpeg', 'image/svg+xml'), PICTURE.replace('image/jpeg', 'image/png'), 'https://example.com/a.jpg', 'img/wood.jpg']) {
    assert.equal(CT.isPicture(v), false, String(v).slice(0, 60));
  }
  // A marker a plain JPEG does not begin with: a decoder skips it, and reads its size further on.
  const bytes = Buffer.from(PICTURE.slice(head.length), 'base64'), sof = bytes.indexOf(Buffer.from([0xFF, 0xC0]));
  const hidden = (...junk) => head + Buffer.concat([bytes.slice(0, sof), Buffer.from(junk), bytes.slice(sof)]).toString('base64');
  assert.equal(CT.isPicture(hidden(0xFF, 0xDB, 0, 4, 0, 0)), true, 'a table before the size is as it should be');
  for (const mark of [0x00, 0x01, 0x02, 0xBF, 0xC3, 0xC5, 0xC8, 0xCC, 0xCF, 0xD0, 0xD8, 0xD9, 0xDA, 0xDC, 0xF0, 0xFF]) {
    assert.equal(CT.isPicture(hidden(0xFF, mark, 0, 4, 0, 0)), false, mark.toString(16));
  }
  assert.equal(CT.isPicture(hidden(0xFF, 0xE1, 0, 1)), false, 'a length that is none');
  assert.equal(CT.clean({ base: 'aero', name: 'Biển', picture: PICTURE }).picture, undefined, 'only the base that shows one keeps it');
});

test('customtheme: what the remote is on can be read, in any colour', () => {
  const steps = ['00', '55', 'AA', 'FF'];
  for (const base of Object.keys(CT.BASES)) {
    for (const r of steps) for (const g of steps) for (const b of steps) {
      const el = page(), focus = '#' + r + g + b;
      CT.dress(el, CT.fill({ base, colors: { focus } }));
      assert.ok(CT.contrast(el.vars['--focus-ink'], base === 'aero' ? el.vars['--paper'] : el.vars['--focus']) >= 4.5, base + ' ' + focus + ' ' + el.vars['--focus-ink']);
      assert.ok(CT.contrast(el.vars['--paper-ink'], el.vars['--paper']) >= 4.5, base + ' ' + focus);
    }
  }
  // The phone darkens a picture to this: grey as light as that, under text of the theme's colour.
  for (const iv of ['#FFFFFF', '#F8F1E7', '#BFD8FF']) {
    const v = Math.round(CT.pictureTop(iv) * 255).toString(16).padStart(2, '0');
    assert.ok(CT.contrast(iv, '#' + v + v + v) >= 4.7, iv + ' on ' + v);
  }
});

test('customtheme: faint colours are only worth a word', () => {
  const t = CT.fill({ base: 'tvos', name: 'Mờ', colors: { ink: '#303030', iv: '#FFFFFF', gold: '#505050' } });
  assert.deepEqual(CT.faults(t), ['faint']);
  assert.ok(CT.clean(t));
});

test('customtheme: worn and taken off again, nothing of it stays', () => {
  const T = fresh(), el = page();
  T.use([{ id: 'own-a', base: 'picture', name: 'Đá', picture: PICTURE, frame: { color: '#C0A060', width: 9 } }, { id: 'own-b', base: 'aero', name: 'Biển' }]);
  T.wear(el, 'tvos');
  assert.deepEqual([el.attrs, el.vars], [{ 'data-theme': 'tvos' }, {}]);
  T.wear(el, 'own-a');
  assert.deepEqual(el.attrs, { 'data-theme': 'rainbowPicture', 'data-custom': '', 'data-frame': '' });
  assert.equal(el.vars['--picture'], 'url(' + PICTURE + ')');
  assert.match(el.vars['--edge'], /inset 0 0 0 9px rgba\(192, 160, 96, 0\.8\)/);
  T.wear(el, 'own-b');
  assert.deepEqual(el.attrs, { 'data-theme': 'aero', 'data-custom': '' });
  assert.deepEqual([el.vars['--picture'], '--edge' in el.vars], ['none', false]);
  assert.match(el.vars['--focus'], /^linear-gradient/);
  T.wear(el, 'classic');
  assert.deepEqual([el.attrs, el.vars], [{ 'data-theme': 'classic' }, {}]);
  assert.deepEqual(['own-a', 'own-b', 'aero', 'own-gone'].map(T.lookOf), ['rainbowPicture', 'aero', 'aero', 'own-gone']);
});

test('customtheme: four at most, each id once, and what is broken is left out', () => {
  const T = fresh(), one = (id, name) => ({ id, name: name || id, base: 'tvos' });
  assert.deepEqual(T.use([one('own-1'), null, { id: 'own-x' }, { name: 'không id', base: 'tvos' }, one('own-1', 'lần nữa'), one('own-2'), one('own-3'), one('own-4'), one('own-5')])
    .map((t) => t.name), ['own-1', 'own-2', 'own-3', 'own-4']);
  assert.equal(T.find('own-2').name, 'own-2');
  assert.equal(T.find('own-5'), null);
  for (const nothing of [null, undefined, {}, 'x']) assert.deepEqual(T.use(nothing), []);
});

test('customtheme: the tile is a picture of its own, drawn once for a theme the TV has', () => {
  const T = fresh();
  const [a] = T.use([{ id: 'own-a', base: 'picture', name: 'Đá', picture: PICTURE }]), svg = T.tile(a);
  assert.match(svg, /^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
  assert.ok(decodeURIComponent(svg).includes(PICTURE));
  assert.equal(T.tile(a), svg);
  const [b] = T.use([{ id: 'own-a', base: 'aero', name: 'Đá', colors: { iv: '#FFF0F8' } }]);
  assert.notEqual(T.tile(b), svg, 'changed under the same id: drawn again');
});

test('customtheme: themes.css knows every look, and every variable the rules for own themes use is set', () => {
  for (const base of Object.keys(CT.BASES)) {
    const look = CT.BASES[base].look;
    if (look !== 'classic') assert.ok(CSS.includes('html[data-theme="' + look + '"]'), look);
  }
  const el = page();
  CT.dress(el, CT.fill({ base: 'aero', frame: { width: 5 } }));
  const own = CSS.slice(CSS.indexOf('==== chủ đề riêng'));
  assert.ok(own.length > 1000);
  for (const m of own.matchAll(/var\((--[\w-]+)(,)?/g)) assert.ok(m[2] || ['--glassTint'].includes(m[1]) || el.vars[m[1]], m[1]);
});

test('customtheme: the sample theme the README offers is whole, picture and all', () => {
  const CT = fresh(), file = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'docs', 'themes', 'cam-thach.json'), 'utf8'));
  assert.deepEqual([file.app, file.type], ['ElegantFrame', 'theme']);
  assert.deepEqual(CT.faults(CT.fill(file)), []);
  assert.equal(CT.clean(file).picture, file.picture);
  assert.equal(CT.clean(file).name, 'Cẩm thạch');
});
