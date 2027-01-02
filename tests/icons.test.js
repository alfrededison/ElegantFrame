'use strict';
// App artwork: where a tile's picture comes from (Icons.sources), how the Samsung store id is found, how a loaded
// picture sits in the square tile, and the order mount() tries things in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

global.window = global;
require('../app/js/apps.js');
global.Platform = { isTV: false };
const { Icons } = require('../app/js/icons.js');

const CACHE = 'file:///opt/share/webappservice/apps_icon/';
const youtube = { id: '9Ur5IzDKqV.TizenYouTube', storeId: '111299001912', title: 'YouTube', icon: 'icons/111299001912.jpg' };
const cached = (id) => [CACHE + 'all/' + id + '/304x304.png', CACHE + 'FirstScreen/' + id + '/250x250.png'];

test('sources: off the TV only the bundled picture, and nothing for an app that has none', () => {
  assert.deepEqual(Icons.sources(youtube), ['icons/111299001912.jpg']);
  assert.deepEqual(Icons.sources(youtube, false), ['icons/111299001912.jpg']);
  assert.deepEqual(Icons.sources({ id: 'cYfesFGDZE.PuppyRescue', storeId: '3202205027599', title: 'Puppy Rescue' }, false), []);
  assert.deepEqual(Icons.sources({ id: 'abcDEF1234.Some', storeId: '', title: 'Some', icon: 'file:///opt/usr/apps/abcDEF1234/shared/res/icon.png' }, false), []);
  assert.deepEqual(Icons.sources(null, true), []);
});

test('sources: on the TV bundled first, then Samsung\'s cache all/304 and FirstScreen/250, then the TV\'s own icon', () => {
  assert.deepEqual(Icons.sources(youtube, true), ['icons/111299001912.jpg'].concat(cached('111299001912')));
  // What Platform.mergeApps makes of an app that is not in the catalog: icon = file:// + iconPath, no store id.
  const disney = { id: 'MCmYXNxgcu.DisneyPlus', storeId: '', title: 'Disney+', icon: 'file:///opt/usr/apps/MCmYXNxgcu/shared/res/icon.png' };
  assert.deepEqual(Icons.sources(disney, true), cached('3201901017640').concat(['file:///opt/usr/apps/MCmYXNxgcu/shared/res/icon.png']));
  // No store id to be found anywhere: only the TV's icon.
  const other = { id: 'abcDEF1234.Some', storeId: '', title: 'Some', icon: 'file:///opt/usr/apps/abcDEF1234/shared/res/icon.png' };
  assert.deepEqual(Icons.sources(other, true), ['file:///opt/usr/apps/abcDEF1234/shared/res/icon.png']);
  // A catalog app without bundled artwork still gets the cache through its storeId.
  assert.deepEqual(Icons.sources({ id: 'cYfesFGDZE.PuppyRescue', storeId: '3202205027599', title: 'Puppy Rescue' }, true), cached('3202205027599'));
  assert.deepEqual(Icons.sources({ id: 'x', title: 'x' }, true), []);
});

test('sources: Platform.isTV decides when the second argument is left out', () => {
  global.Platform.isTV = true;
  assert.equal(Icons.sources(youtube).length, 3);
  global.Platform.isTV = false;
  assert.equal(Icons.sources(youtube).length, 1);
});

test('sources: a raw iconPath is taken like a file:// icon, with every segment encoded, and never listed twice', () => {
  const raw = { id: 'abcDEF1234.Some', title: 'Some', iconPath: '/opt/usr/apps/abcDEF1234/shared/res/my icon.png' };
  assert.deepEqual(Icons.sources(raw, true), ['file:///opt/usr/apps/abcDEF1234/shared/res/my%20icon.png']);
  const inCache = { id: 'abcDEF1234.Some', title: 'Some', iconPath: '/opt/share/webappservice/apps_icon/all/3201512006963/304x304.png' };
  assert.deepEqual(Icons.sources(inCache, true), cached('3201512006963'));
  const first = { id: 'abcDEF1234.Some', title: 'Some', icon: 'file:///opt/share/webappservice/apps_icon/FirstScreen/3201512006963/250x250.png' };
  assert.deepEqual(Icons.sources(first, true), cached('3201512006963'));
  // An iconPath that is already a URL is used as it is; a relative one means nothing on a TV.
  assert.deepEqual(Icons.sources({ id: 'a.b', title: 'b', iconPath: 'https://example.org/i.png' }, true), ['https://example.org/i.png']);
  assert.deepEqual(Icons.sources({ id: 'a.b', title: 'b', iconPath: 'shared/res/icon.png' }, true), []);
  assert.deepEqual(Icons.sources({ id: 'a.b', title: 'b', icon: '/opt/usr/apps/a/shared/res/i%.png' }, true), ['file:///opt/usr/apps/a/shared/res/i%25.png']);
  assert.deepEqual(Icons.sources({ id: 'a.b', title: 'b', icon: 'file:///opt/usr/apps/a/100%.png' }, true), ['file:///opt/usr/apps/a/100%25.png']);
});

test('store id: catalog storeId, then digits in a cache iconPath, then an all-digit id, then the lookup maps', () => {
  assert.equal(Icons.storeId(youtube), '111299001912');
  assert.equal(Icons.storeId({ id: 'a.b', storeId: 3201907018807 }), '3201907018807');
  assert.equal(Icons.storeId({ id: 'a.b', storeId: '', icon: 'file:///opt/share/webappservice/apps_icon/all/3201601007625/304x304.png' }), '3201601007625');
  assert.equal(Icons.storeId({ id: 'a.b', iconPath: '/opt/share/webappservice/apps_icon/FirstScreen/11111300404/250x250.png' }), '11111300404');
  assert.equal(Icons.storeId({ id: '3201512006963', title: 'Plex' }), '3201512006963');
  assert.equal(Icons.storeId({ id: 'kIciSQlYEM.plex', title: 'Plex' }), '3201512006963');
  assert.equal(Icons.storeId({ id: 'fjpfQryJuR.HBOMaxCTV', title: 'Max' }), '3202311033168');
  assert.equal(Icons.storeId({ id: 'AprZAARz4r.Jellyfin' }), '3202007021208');
  assert.equal(Icons.storeId({ id: 'Jz7aUrV2Q4.Twitch' }), '3202203026841');
  assert.equal(Icons.storeId({ id: 'IkWsFHtOY9.Stremio' }), '3202306031311');
  assert.equal(Icons.storeId({ id: 'HEPsqFNie0.tvplusstandalone' }), '3202405035480');
  // The same app under an id nobody listed: by the name the TV reports, store tagline dropped.
  assert.equal(Icons.storeId({ id: 'Zz9Yy8Xx7W.DisneyPlusNew', title: 'Disney+' }), '3201901017640');
  assert.equal(Icons.storeId({ id: 'Zz9Yy8Xx7W.TvPlus', name: 'Samsung TV Plus - Free TV' }), '3202405035480');
  // The order: the catalog's own id wins over the path, the path over the id.
  assert.equal(Icons.storeId({ id: '555', storeId: '111', iconPath: '/opt/share/webappservice/apps_icon/all/222/304x304.png' }), '111');
  assert.equal(Icons.storeId({ id: '555', storeId: '', iconPath: '/opt/share/webappservice/apps_icon/all/222/304x304.png' }), '222');
  assert.equal(Icons.storeId({ id: 'abcDEF1234.Some', title: 'Some' }), '');
  assert.equal(Icons.storeId({ id: 'toString', title: 'constructor' }), '');
  assert.equal(Icons.storeId(null), '');
  // For the watch service the name is no evidence: another app called "YouTube" is not Samsung's YouTube.
  assert.equal(Icons.ownStoreId({ id: 'IkWsFHtOY9.Stremio', storeId: '', title: 'Stremio' }), '3202306031311');
  assert.equal(Icons.storeId({ id: 'Zz9Yy8Xx7W.Tube', title: 'YouTube' }), '111299001912');
  assert.equal(Icons.ownStoreId({ id: 'Zz9Yy8Xx7W.Tube', title: 'YouTube' }), '');
  assert.equal(Icons.ownStoreId(null), '');
});

test('store id: only digits ever reach a cache path', () => {
  const tube = { id: 'xvvl3S1TT1.TizenTubeStandalone', storeId: 'xvvl3S1TT1.TizenTubeStandalone', title: 'TizenTube', icon: 'icons/xvvl3S1TT1.TizenTubeStandalone.jpg' };
  assert.equal(Icons.storeId(tube), '');
  assert.deepEqual(Icons.sources(tube, true), ['icons/xvvl3S1TT1.TizenTubeStandalone.jpg']);
  assert.deepEqual(Icons.sources({ id: 'a.b', storeId: '../../bad', title: 'bad' }, true), []);
  assert.equal(Icons.storeId({ id: 'a.b', iconPath: '/opt/share/webappservice/apps_icon/all/../../etc/304x304.png' }), '');
  assert.equal(Icons.storeId({ id: 'a.b', iconPath: '/home/owner/opt/share/webappservice/apps_icon/all/123/304x304.png' }), '');
});

test('the lookup map holds store ids only, and none for an app the catalog already knows', () => {
  const inCatalog = {};
  window.TV_APPS.forEach((a) => { inCatalog[a.id] = true; });
  const ids = Object.keys(Icons.STORE_IDS);
  assert.ok(ids.length >= 8);
  ids.forEach((id) => {
    assert.match(Icons.STORE_IDS[id], /^\d+$/, id);
    assert.ok(!inCatalog[id], id + ' is in the catalog: its storeId belongs there');
  });
  ['MCmYXNxgcu.DisneyPlus', 'fjpfQryJuR.HBOMaxCTV', 'kIciSQlYEM.plex', 'AprZAARz4r.Jellyfin', 'Jz7aUrV2Q4.Twitch', 'IkWsFHtOY9.Stremio',
    'HEPsqFNie0.tvplusstandalone'].forEach((id) => assert.ok(Icons.STORE_IDS[id], id));
});

test('fit: square artwork fills the tile, anything else is shown whole; the TV\'s own icon must also be 200px', () => {
  assert.equal(Icons.fit('bundled', 376, 376), 'cover');
  assert.equal(Icons.fit('cache', 304, 304), 'cover');
  assert.equal(Icons.fit('cache', 250, 250), 'cover');
  assert.equal(Icons.fit('bundled', 720, 405), 'contain');     // an old banner: never stretched
  assert.equal(Icons.fit('package', 512, 512), 'cover');
  assert.equal(Icons.fit('package', 200, 200), 'cover');
  assert.equal(Icons.fit('package', 212, 200), 'cover');       // within 6%
  assert.equal(Icons.fit('package', 214, 200), 'inset');       // 6.5% off square
  assert.equal(Icons.fit('package', 199, 199), 'inset');       // too small to fill a 188px tile cleanly
  assert.equal(Icons.fit('package', 117, 117), 'inset');
  assert.equal(Icons.fit('package', 1920, 1080), 'inset');     // a 16:9 banner
  assert.equal(Icons.fit('package', 0, 0), 'inset');
  assert.equal(Icons.fit('cache', 0, 0), 'contain');
});

test('every catalog picture is in the package, a square JPEG of at least 376px', () => {
  const withIcon = window.TV_APPS.filter((a) => a.icon);
  assert.equal(withIcon.length, 22);   // K+ has none on purpose (tests/apps.test.js)
  withIcon.forEach((a) => {
    assert.deepEqual(Icons.sources(a, false), [a.icon]);
    const size = jpegSize(fs.readFileSync(path.join(__dirname, '..', 'app', a.icon)));
    assert.ok(size.width === size.height && size.width >= 376, a.title + ' is ' + size.width + '×' + size.height);
  });
  const files = fs.readdirSync(path.join(__dirname, '..', 'app', 'icons')).filter((f) => !/^\./.test(f));
  assert.deepEqual(files.sort(), withIcon.map((a) => a.icon.replace('icons/', '')).sort());
});

/** Width and height from a JPEG's frame header (SOF0..SOF15, except the DHT, JPG and DAC markers). */
function jpegSize(buf) {
  assert.equal(buf.readUInt16BE(0), 0xFFD8, 'not a JPEG');
  let i = 2;
  while (i < buf.length) {
    assert.equal(buf[i], 0xFF);
    const marker = buf[i + 1];
    if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new Error('no frame header');
}

// ---- mount: a document just big enough for it ---------------------------------------------------

function fakeDocument() {
  const made = [];
  function node(tag) {
    const n = {
      tag, children: [], parentNode: null, style: { cssText: '' }, className: '', _text: '',
      complete: false, naturalWidth: 0, naturalHeight: 0,
      appendChild(c) { c.parentNode = n; n.children.push(c); return c; },
      insertBefore(c, ref) { c.parentNode = n; const at = n.children.indexOf(ref); n.children.splice(at < 0 ? n.children.length : at, 0, c); return c; },
      removeChild(c) { n.children.splice(n.children.indexOf(c), 1); c.parentNode = null; return c; },
      querySelector(sel) { return find(n, sel.slice(1)); },
      get firstChild() { return n.children[0] || null; },
      get textContent() { return n._text + n.children.map((c) => c.textContent).join(''); },
      set textContent(v) { n.children.forEach((c) => { c.parentNode = null; }); n.children = []; n._text = String(v); }
    };
    made.push(n);
    return n;
  }
  function find(n, cls) {
    for (const c of n.children) {
      if (c.className.split(' ').indexOf(cls) >= 0) return c;
      const deep = find(c, cls);
      if (deep) return deep;
    }
    return null;
  }
  return { createElement: node, made, imgs: () => made.filter((n) => n.tag === 'img') };
}

/** The <img> mount is waiting on now, and ways to make it load or fail. */
function tile(app, size) {
  const doc = fakeDocument();
  global.document = doc;
  const el = doc.createElement('div');
  Icons.mount(el, app, size || 188);
  const box = () => el.children[0];
  return {
    el, doc, box,
    img: () => box().children.filter((c) => c.tag === 'img')[0] || null,
    name: () => { const n = box().querySelector('.icName'); return n ? n.textContent : null; },
    load(w, h) { const i = this.img(); i.complete = true; i.naturalWidth = w; i.naturalHeight = h; i.onload(); },
    fail() { this.img().onerror(); }
  };
}

test('mount: one <img> at a time down the chain, 2 s for each, then the app\'s name (never initials)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  global.Platform.isTV = true;
  const app = { id: 'abcDEF1234.Mount1', storeId: '3209999000001', title: 'Pink Panther Time Traveler', icon: 'file:///opt/usr/apps/abcDEF1234/shared/res/icon.png' };
  const x = tile(app);
  assert.equal(x.img().src, CACHE + 'all/3209999000001/304x304.png');
  assert.equal(x.doc.imgs().length, 1);
  assert.equal(x.name(), null);                       // nothing yet: a fast picture must not flash the name first
  x.fail();
  assert.equal(x.img().src, CACHE + 'FirstScreen/3209999000001/250x250.png');
  assert.equal(x.box().children.filter((c) => c.tag === 'img').length, 1);
  t.mock.timers.tick(300);
  assert.equal(x.name(), 'Pink Panther Time Traveler');   // still waiting after 300 ms: the name shows meanwhile
  t.mock.timers.tick(1699);
  assert.equal(x.img().src, CACHE + 'FirstScreen/3209999000001/250x250.png');
  t.mock.timers.tick(1);                              // neither loaded nor failed for 2 s: move on
  assert.equal(x.img().src, 'file:///opt/usr/apps/abcDEF1234/shared/res/icon.png');
  x.fail();
  assert.equal(x.img(), null);
  assert.equal(x.name(), 'Pink Panther Time Traveler');
  assert.match(x.box().className, /icText/);
  assert.match(x.box().querySelector('.icName').style.cssText, /background:#45382E/);
  assert.match(x.box().querySelector('.icName').children[0].style.cssText, /-webkit-line-clamp:3/);
  global.Platform.isTV = false;
});

test('mount: a picture that is already complete right after insertion counts without its load event', () => {
  const doc = fakeDocument();
  const create = doc.createElement;
  doc.createElement = (tag) => {
    const n = create(tag);
    if (tag === 'img') { n.complete = true; n.naturalWidth = 376; n.naturalHeight = 376; }
    return n;
  };
  global.document = doc;
  const el = create('div');
  Icons.mount(el, youtube, 188);
  const img = el.children[0].children[0];
  assert.equal(img.src, 'icons/111299001912.jpg');
  assert.equal(img.onload, null);
  assert.match(img.style.cssText, /width:188px;height:188px;object-fit:cover/);
  assert.doesNotMatch(img.style.cssText, /hidden/);
  assert.match(el.children[0].className, /icFill/);
});

test('mount: a timeout still takes a picture that is complete by then, and a broken "load" moves on', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  global.Platform.isTV = true;
  const x = tile({ id: 'abcDEF1234.Mount2', storeId: '3209999000002', title: 'Hai' });
  x.load(0, 0);                                       // a load event without pixels
  assert.equal(x.img().src, CACHE + 'FirstScreen/3209999000002/250x250.png');
  const img = x.img();
  img.complete = true; img.naturalWidth = 250; img.naturalHeight = 250;   // decoded, event never delivered
  t.mock.timers.tick(2000);
  assert.equal(x.img(), img);
  assert.match(img.style.cssText, /object-fit:cover/);
  assert.equal(x.name(), null);
  global.Platform.isTV = false;
});

test('mount: the TV\'s own icon fills the tile only when square and large; otherwise 56% on the neutral tile', () => {
  global.Platform.isTV = true;
  const app = (n) => ({ id: 'abcDEF1234.Shape' + n, title: 'Shape', icon: 'file:///opt/usr/apps/abcDEF1234/shared/res/icon' + n + '.png' });
  const big = tile(app(1), 188);
  big.load(512, 512);
  assert.match(big.img().style.cssText, /left:0px;top:0px;width:188px;height:188px;object-fit:cover/);
  const banner = tile(app(2), 188);
  banner.load(1920, 1080);
  assert.match(banner.img().style.cssText, /left:42px;top:42px;width:105px;height:105px;object-fit:contain/);
  assert.equal(banner.box().style.background, '#45382E');
  assert.match(banner.box().className, /icFit/);
  const small = tile(app(3), 152);
  small.load(117, 117);
  assert.match(small.img().style.cssText, /left:34px;top:34px;width:85px;height:85px;object-fit:contain/);
  global.Platform.isTV = false;
});

test('mount: a second mount starts from what worked, shows a known name at once, and leaves a finished tile alone', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  global.Platform.isTV = true;
  const app = { id: 'abcDEF1234.Again', storeId: '3209999000003', title: 'Ba', icon: 'file:///opt/usr/apps/abcDEF1234/shared/res/icon.png' };
  const a = tile(app);
  a.fail(); a.fail();
  a.load(300, 300);
  const b = tile(app);
  assert.equal(b.img().src, 'file:///opt/usr/apps/abcDEF1234/shared/res/icon.png');
  b.load(300, 300);
  const img = b.img();
  Icons.mount(b.el, app, 188);                        // the launcher renders again
  assert.equal(b.img(), img);
  Icons.mount(b.el, app, 152);                        // another size is another tile
  assert.notEqual(b.img(), img);

  const none = { id: 'abcDEF1234.None', title: 'Không có hình' };
  const c = tile(none);
  assert.equal(c.name(), 'Không có hình');
  const d = tile(none);
  assert.equal(d.name(), 'Không có hình');
  global.Platform.isTV = false;
});

test('mount: mounting again on the same element cancels what the first one was waiting for', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  global.Platform.isTV = true;
  const x = tile({ id: 'abcDEF1234.Cancel', storeId: '3209999000004', title: 'Một' });
  const first = x.img();
  Icons.mount(x.el, { id: 'abcDEF1234.Cancel2', storeId: '3209999000005', title: 'Hai' }, 188);
  assert.equal(first.onload, null);
  assert.equal(first.parentNode, null);
  assert.equal(x.el.children.length, 1);
  assert.equal(x.img().src, CACHE + 'all/3209999000005/304x304.png');
  t.mock.timers.tick(5000);
  assert.equal(x.name(), 'Hai');
  global.Platform.isTV = false;
});

test('a web site: its icon for phones, then its favicon, on the TV or not, and never an app\'s picture by its name', () => {
  const site = { id: 'web:https://a.vn/x?y', title: 'YouTube', url: 'https://a.vn/x?y' };
  const urls = ['https://a.vn/apple-touch-icon.png', 'https://a.vn/favicon.ico'];
  assert.deepEqual(Icons.sources(site, true), urls);
  assert.deepEqual(Icons.sources(site, false), urls);
  assert.deepEqual(Icons.sources({ id: 'web', title: 'x', url: 'http://192.168.1.5:8123' }, true)[0], 'http://192.168.1.5:8123/apple-touch-icon.png');
  assert.equal(Icons.fit('site', 180, 180), 'cover');
  assert.equal(Icons.fit('site', 64, 64), 'inset');
  assert.equal(Icons.fit('site', 32, 32), '');
});

test('mount: a favicon too small to show is passed over, and one that is shown has the neutral tile behind it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const site = (n) => ({ id: 'web:https://s' + n + '.vn/', title: 'Trang', url: 'https://s' + n + '.vn/' });
  const small = tile(site(1));
  small.fail();
  small.load(16, 16);
  assert.equal(small.img(), null);
  assert.equal(small.name(), 'Trang');
  const clear = tile(site(2));
  clear.load(180, 180);                               // may have a transparent ground: the wallpaper must not show
  assert.match(clear.box().className, /icFill/);
  assert.equal(clear.box().style.background, '#45382E');
});

test('mount: a site that gave no icon is asked again, a minute later at the soonest; one on its way is left alone', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const site = { id: 'web:https://late.vn/', title: 'Muộn', url: 'https://late.vn/' };
  const x = tile(site), again = () => Icons.mount(x.el, site, 188);
  const first = x.img();
  again();
  assert.equal(x.img(), first, 'still loading');
  x.fail(); x.fail();
  assert.equal(x.name(), 'Muộn');
  t.mock.timers.tick(59000);
  again();
  assert.equal(x.img(), null);
  t.mock.timers.tick(1000);
  again();
  assert.equal(x.img().src, 'https://late.vn/apple-touch-icon.png');
  assert.equal(x.name(), 'Muộn', 'its name meanwhile');
  x.load(180, 180);
  const img = x.img();
  t.mock.timers.tick(3600000);
  again();
  assert.equal(x.img(), img);

  const app = { id: 'abcDEF1234.NoIcon', title: 'Ứng dụng' }, y = tile(app), box = y.box();
  t.mock.timers.tick(3600000);
  Icons.mount(y.el, app, 188);
  assert.equal(y.box(), box, 'an app has its files here or not at all');
});
