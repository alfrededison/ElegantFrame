'use strict';
// Which of the TV's applications show up on the home screen (Platform.mergeApps).
const test = require('node:test');
const assert = require('node:assert/strict');

global.window = global;
require('../app/js/apps.js');
const { Platform } = require('../app/js/platform.js');

const catalog = [
  { id: '9Ur5IzDKqV.TizenYouTube', storeId: '111299001912', title: 'YouTube', icon: 'icons/111299001912.jpg' },
  { id: 'org.tizen.netflix-app', storeId: '3201907018807', title: 'Netflix', icon: 'icons/3201907018807.jpg' }
];

test('catalog apps keep their artwork, other store apps come with the TV\'s own name and icon', () => {
  const tv = [
    { id: 'abcDEF1234.DisneyPlus', name: 'Disney+', iconPath: '/opt/usr/apps/abcDEF1234/shared/res/icon.png', show: true },
    { id: 'org.tizen.netflix-app', name: 'Netflix', show: true },
    { id: '9Ur5IzDKqV.TizenYouTube', name: 'YouTube', show: true },
    { id: 'ElegantFrm.Home', name: 'ElegantFrame', show: true },               // this app
    { id: 'ElegantFrm.WatchService', name: 'ElegantFrameWatch', show: false },
    { id: 'org.tizen.volume-panel', name: 'volume', show: false },          // system parts
    { id: 'Zx9Yw8Vu7T.PreviewService', name: 'Preview', show: true },
    { id: 'qtMHjALHus.TVDeviceCare', name: 'TVDeviceCare', show: true },   // seen on a 2020 TV
    { id: 'Qq1Ww2Ee3R.HiddenGame', name: 'Hidden', show: false }
  ];
  const apps = Platform.mergeApps(tv, catalog);
  assert.deepEqual(apps.map((a) => a.title), ['YouTube', 'Netflix', 'Disney+']);
  assert.equal(apps[0].icon, 'icons/111299001912.jpg');
  assert.match(apps[2].icon, /^file:\/\/\/opt\/usr\/apps\/abcDEF1234\/shared\/res\/icon\.png$/);
  assert.equal(apps[2].storeId, '');
});

test('a catalog app also carries the icon path the TV reports, without touching the catalog', () => {
  const tv = [
    { id: '9Ur5IzDKqV.TizenYouTube', name: 'YouTube', iconPath: '/opt/usr/apps/9Ur5IzDKqV/shared/res/icon.png', show: true },
    { id: 'org.tizen.netflix-app', name: 'Netflix', iconPath: '', show: true }
  ];
  const apps = Platform.mergeApps(tv, catalog);
  assert.deepEqual(apps[0], Object.assign({}, catalog[0], { iconPath: '/opt/usr/apps/9Ur5IzDKqV/shared/res/icon.png' }));
  assert.deepEqual(apps[1], catalog[1]);
  assert.equal(catalog[0].iconPath, undefined);
});

test('the shipped catalog has what every entry needs (apps without artwork get their name on the tile)', () => {
  assert.ok(window.TV_APPS.length > 10);
  const ids = {};
  window.TV_APPS.forEach((a) => {
    assert.ok(a.id && a.title && a.storeId, JSON.stringify(a));
    assert.ok(!ids[a.id], 'listed twice: ' + a.id);
    ids[a.id] = true;
    // Bundled artwork is the square app/icons/<storeId>.jpg (tests/icons.test.js checks the files).
    if (a.icon !== undefined) assert.equal(a.icon, 'icons/' + a.storeId + '.jpg');
  });
});

test('K+ carries no bundled icon: the one the store search brought back was another app\'s', () => {
  const kplus = window.TV_APPS.find((a) => a.title === 'K+');
  assert.ok(kplus);
  assert.equal(kplus.icon, undefined);   // the tile shows the TV's own artwork for it, or its name
  const fs = require('node:fs'), path = require('node:path');
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'app', 'icons', kplus.storeId + '.jpg')), false);
  // tools/sync_apps.py must not fetch it again without a seller to hold the search to.
  const sync = fs.readFileSync(path.join(__dirname, '..', 'tools', 'sync_apps.py'), 'utf8');
  assert.doesNotMatch(sync, /^\s*\(r"[^"]*k\\\+[^"]*", \("[^"]*", "",/m);
});
