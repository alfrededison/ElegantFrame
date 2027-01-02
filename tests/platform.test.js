'use strict';
// Platform on a TV, with stand-ins for tizen and localStorage: the names it stores under, the app list kept
// between starts (with the date each app was installed or updated), what the watch service is told (apps, options,
// its token, every launch), and the routes to live TV and HDMI.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'platform.js'), 'utf8');

const CATALOG = [
  { id: '9Ur5IzDKqV.TizenYouTube', storeId: '111299001912', title: 'YouTube', icon: 'icons/111299001912.jpg' },
  { id: 'org.tizen.netflix-app', storeId: '3201907018807', title: 'Netflix', icon: 'icons/3201907018807.jpg' },
  { id: 'org.tizen.browser', storeId: '', title: 'Internet', icon: '' }
];
// What the service is told about it: the browser also by its store ids of other model years.
const CATALOG_IDS = ['111299001912', '3201907018807', 'org.tizen.browser', '3202010022079', '3202406035883'];
const YOUTUBE = { id: '9Ur5IzDKqV.TizenYouTube', name: 'YouTube', show: true };
const NETFLIX = { id: 'org.tizen.netflix-app', name: 'Netflix', show: true };
const DISNEY = { id: 'abcDEF1234.DisneyPlus', name: 'Disney+', iconPath: '/opt/usr/apps/abcDEF1234/shared/res/icon.png', show: true };
const OWN = [{ id: 'ElegantFrm.Home', name: 'ElegantFrame', show: true }, { id: 'ElegantFrm.WatchService', name: 'ElegantFrameWatch', show: false }];

function fakeStorage(initial) {
  const data = Object.assign({}, initial);
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); } };
}

/**
 * A TV: `installed` is what getAppsInfo answers (null: it fails; 'later': the answer waits for tv.answer(list)),
 * `appInfo` what the running app says about itself (null: the call throws). tv.now is the page's clock (ms).
 * tv.packages is what the package API answers: undefined = the TV has none, a list of {id, lastModified},
 * 'throws' (no privilege), 'fails' (the error callback) or 'silent' (no answer at all).
 * A message to the service is recorded without its token (random for every page): tv.tokens has those, in order.
 */
function fakeTv(installed, appInfo) {
  const tv = { messages: [], tokens: [], launches: [], sources: [], pending: null, now: 1e12, packages: undefined };
  if (appInfo === undefined) appInfo = { id: 'ElegantFrm.Home', packageId: 'ElegantFrm', version: '0.1.0' };
  tv.answer = (list) => { const p = tv.pending; tv.pending = null; if (list) p.ok(list); else p.err(new Error('no')); };
  tv.tizen = {
    ApplicationControl: function (operation, uri, mime, category, data) { this.operation = operation; this.data = data; },
    ApplicationControlData: function (key, value) { this.key = key; this.value = value; },
    application: {
      getCurrentApplication: () => { if (!appInfo) throw new Error('no app'); return { appInfo }; },
      getAppsInfo: (ok, err) => {
        if (installed === 'later') tv.pending = { ok, err };
        else if (installed) ok(installed);
        else err(new Error('no'));
      },
      launchAppControl: (ctl, id, ok) => {
        if (/operation\/service$/.test(ctl.operation)) {
          const m = { to: id };
          const data = ctl.data.filter((d) => d.key !== 'token');
          data.forEach((d) => { m[d.key] = d.value; });
          m.keys = data.map((d) => d.key);
          tv.messages.push(m);
          tv.tokens.push(ctl.data.filter((d) => d.key === 'token').map((d) => d.value));
        } else {
          tv.launches.push(id);
        }
        if (ok) ok();
      },
      launch: (id) => { tv.launches.push(id); }
    },
    tvwindow: { setSource: (source, ok) => { tv.sources.push(source); ok(); } }
  };
  Object.defineProperty(tv.tizen, 'package', { get: () => (tv.packages === undefined ? undefined : {
    getPackagesInfo: (ok, err) => {
      if (tv.packages === 'throws') throw new Error('SecurityError');
      if (tv.packages === 'fails') return err(new Error('no'));
      if (tv.packages !== 'silent') ok(tv.packages);
    }
  }) });
  return tv;
}

/** platform.js as the page runs it: `this` is the window, tizen and localStorage are globals. */
function load(tv, storage, catalog, crypto, Icons) {
  const root = { TV_APPS: catalog || CATALOG, Icons };
  if (crypto) root.crypto = crypto;
  if (tv) root.tizen = tv.tizen;
  const timers = [];
  new Function('tizen', 'localStorage', 'setTimeout', 'Date', SRC).call(root, tv ? tv.tizen : undefined, storage || fakeStorage(),
    (fn) => { timers.push(fn); }, { now: () => (tv ? tv.now : 0) });
  root.Platform.runTimers = () => { timers.splice(0).forEach((fn) => fn()); };
  return root.Platform;
}

test('platform: the store keeps JSON under the elegantframe. prefix', () => {
  const storage = fakeStorage({ 'elegantframe.old': '{"n":3}', 'elegantframe.broken': '{oops', 'otherapp.settings': '{"a":1}' });
  const P = load(null, storage);
  P.store.set('settings', { wallpaper: 'photo' });
  assert.equal(storage.data['elegantframe.settings'], '{"wallpaper":"photo"}');
  assert.deepEqual(P.store.get('old', null), { n: 3 });
  assert.equal(P.store.get('missing', 'fallback'), 'fallback');
  assert.equal(P.store.get('broken', 'fallback'), 'fallback');
  assert.equal(P.store.get('settings.', null), null);              // another app's prefix is never read
});

test('platform: off the TV the ids are the ones in config.xml, and what the new app does not use is gone', () => {
  const P = load(null);
  assert.equal(P.isTV, false);
  assert.deepEqual(P.identity, { packageId: 'ElegantFrm', appId: 'ElegantFrm.Home', serviceId: 'ElegantFrm.WatchService' });
  const xml = fs.readFileSync(path.join(__dirname, '..', 'app', 'config.xml'), 'utf8');
  assert.match(xml, /<tizen:application id="ElegantFrm\.Home" package="ElegantFrm"/);
  assert.match(xml, /<tizen:service id="ElegantFrm\.WatchService"/);
  assert.equal(P.version(), 'preview');
  for (const gone of ['launchWithPayload', 'stats', 'ownAppId', 'startService', 'exit']) assert.equal(P[gone], undefined, gone);
  for (const kept of ['getJSON', 'kv', 'listApps', 'onAppsChanged', 'mergeApps', 'launch', 'openSite', 'setKnownApps', 'setServiceOption', 'helloService', 'serviceKey', 'setTvScreenSaver',
    'listInputs', 'setInput', 'watchTv', 'network', 'deviceInfo', 'tvLoad', 'version', 'openTvSettings']) assert.ok(P[kept], kept);
});

test('platform: on a TV the ids come from the running app, with the constants as the fallback', () => {
  const repacked = load(fakeTv([], { id: 'Zz9Yy8Xx7W.Home', packageId: 'Zz9Yy8Xx7W', version: '0.2.0' }));
  assert.equal(repacked.isTV, true);
  assert.deepEqual(repacked.identity, { packageId: 'Zz9Yy8Xx7W', appId: 'Zz9Yy8Xx7W.Home', serviceId: 'Zz9Yy8Xx7W.WatchService' });
  assert.equal(repacked.version(), '0.2.0');
  const noPackage = load(fakeTv([], { id: 'Zz9Yy8Xx7W.Home' }));
  assert.equal(noPackage.identity.packageId, 'Zz9Yy8Xx7W');
  const silent = load(fakeTv([], null));
  assert.deepEqual(silent.identity, { packageId: 'ElegantFrm', appId: 'ElegantFrm.Home', serviceId: 'ElegantFrm.WatchService' });
  assert.equal(silent.version(), 'preview');
});

test('platform: the load of the TV comes from the service, with the token of this page; the preview has a sample', () => {
  let got;
  load(null).tvLoad((l) => { got = l; });
  assert.deepEqual(Object.keys(got), ['cpu', 'ram', 'cpuPeak', 'ramPeak']);

  const asked = [], answer = { status: 200, responseText: '{"cpu":7}' };
  global.XMLHttpRequest = function () {
    this.open = (method, url) => { asked.push(method + ' ' + url); };
    this.send = () => { Object.assign(this, answer); this.onload(); };
  };
  try {
    const P = load(fakeTv([]));
    P.tvLoad((l) => { got = l; });
    assert.deepEqual(got, { cpu: 7 });
    assert.deepEqual(asked, ['GET http://127.0.0.1:8702/api/local/load?k=' + P.serviceKey()]);
    answer.status = 403;                                             // a service started anew does not know the token yet
    P.tvLoad((l) => { got = l; });
    assert.equal(got, null);
  } finally { delete global.XMLHttpRequest; }
});

test('platform: this app and its service never show among the apps, under whichever package id it runs', () => {
  const tvList = OWN.concat([YOUTUBE, { id: 'Zz9Yy8Xx7W.Home', name: 'Other build', show: true }]);
  const P = load(fakeTv([]));
  assert.deepEqual(P.mergeApps(tvList, CATALOG).map((a) => a.id), ['9Ur5IzDKqV.TizenYouTube', 'Zz9Yy8Xx7W.Home']);
  const repacked = load(fakeTv([], { id: 'Zz9Yy8Xx7W.Home', packageId: 'Zz9Yy8Xx7W' }));
  assert.deepEqual(repacked.mergeApps(tvList, CATALOG).map((a) => a.id), ['9Ur5IzDKqV.TizenYouTube', 'ElegantFrm.Home']);
  // A catalog entry does not get this app past the filter either.
  assert.deepEqual(P.mergeApps(OWN, [{ id: 'ElegantFrm.Home', storeId: '', title: 'ElegantFrame' }]), []);
});

const plain = (apps) => apps.map((a) => { const copy = Object.assign({}, a); delete copy.installedAt; return copy; });

test('platform: listApps off the TV is the catalog, once, as copies, with sample dates for the "recent" sort', () => {
  const P = load(null);
  const calls = [];
  P.listApps((apps, cached) => calls.push({ apps, cached }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cached, false);
  assert.deepEqual(plain(calls[0].apps), CATALOG);
  assert.notEqual(calls[0].apps[0], CATALOG[0]);
  assert.equal(CATALOG[0].installedAt, undefined, 'the catalog itself is not touched');

  // The shipped catalog: every app a date of its own, within the last year and a bit, the same on every run,
  // and neither in catalog order nor in the order of the names (or the sort would show nothing).
  global.window = global;
  require('../app/js/apps.js');
  const shipped = global.TV_APPS;
  let apps = null, again = null;
  load(null, null, shipped).listApps((list) => { apps = list; });
  load(null, null, shipped).listApps((list) => { again = list; });
  assert.deepEqual(apps, again);
  const dates = apps.map((a) => a.installedAt);
  assert.equal(new Set(dates).size, shipped.length);
  for (const at of dates) assert.ok(at > Date.UTC(2024, 9, 1) && at <= Date.UTC(2025, 11, 1), new Date(at).toISOString());
  const recent = apps.slice().sort((a, b) => b.installedAt - a.installedAt).map((a) => a.title);
  assert.notDeepEqual(recent, apps.map((a) => a.title));
  assert.notDeepEqual(recent, apps.map((a) => a.title).sort((a, b) => a.localeCompare(b, 'vi')));
});

test('platform: listApps answers from the kept list first, and again only when the TV says something else', () => {
  const storage = fakeStorage();

  // First start: nothing kept, so one answer, when the TV has spoken; it is kept under apps.v1.
  const first = fakeTv('later');
  let calls = [];
  load(first, storage).listApps((apps, cached) => calls.push({ ids: apps.map((a) => a.id), cached }));
  assert.equal(calls.length, 0);
  first.answer(OWN.concat([DISNEY, NETFLIX, YOUTUBE]));
  assert.deepEqual(calls, [{ ids: ['9Ur5IzDKqV.TizenYouTube', 'org.tizen.netflix-app', 'abcDEF1234.DisneyPlus'], cached: false }]);
  const kept = JSON.parse(storage.data['elegantframe.apps.v1']);
  assert.deepEqual(kept.map((a) => a.title), ['YouTube', 'Netflix', 'Disney+']);
  assert.deepEqual(kept[2], { id: 'abcDEF1234.DisneyPlus', storeId: '', title: 'Disney+', icon: 'file:///opt/usr/apps/abcDEF1234/shared/res/icon.png',
    installedAt: 0 });
  assert.deepEqual(kept[0], Object.assign({}, CATALOG[0], { installedAt: 0 }));

  // Next start, same apps: the kept list at once, before the TV answers, and nothing after.
  const second = fakeTv('later');
  calls = [];
  load(second, storage).listApps((apps, cached) => calls.push({ ids: apps.map((a) => a.id), cached }));
  assert.deepEqual(calls, [{ ids: ['9Ur5IzDKqV.TizenYouTube', 'org.tizen.netflix-app', 'abcDEF1234.DisneyPlus'], cached: true }]);
  second.answer([YOUTUBE, DISNEY, NETFLIX].concat(OWN));
  assert.equal(calls.length, 1);

  // An app was removed and one renamed: the kept list first, then the fresh one, which replaces it.
  const third = fakeTv('later');
  calls = [];
  load(third, storage).listApps((apps, cached) => calls.push({ titles: apps.map((a) => a.title), cached }));
  third.answer([YOUTUBE, Object.assign({}, DISNEY, { name: 'Disney Plus' })]);
  assert.deepEqual(calls, [{ titles: ['YouTube', 'Netflix', 'Disney+'], cached: true }, { titles: ['YouTube', 'Disney Plus'], cached: false }]);
  assert.deepEqual(JSON.parse(storage.data['elegantframe.apps.v1']).map((a) => a.title), ['YouTube', 'Disney Plus']);

  // The TV does not answer, or answers with nothing usable: the kept list stays, on screen and in the store.
  for (const answer of [null, [], OWN]) {
    calls = [];
    load(fakeTv(answer), storage).listApps((apps, cached) => calls.push({ titles: apps.map((a) => a.title), cached }));
    assert.deepEqual(calls, [{ titles: ['YouTube', 'Disney Plus'], cached: true }], JSON.stringify(answer));
  }
  assert.deepEqual(JSON.parse(storage.data['elegantframe.apps.v1']).map((a) => a.title), ['YouTube', 'Disney Plus']);
});

test('platform: listApps without a usable kept list falls back to the catalog and keeps nothing', () => {
  for (const junk of [undefined, 'null', '[]', '{"id":"a"}', '[{"title":"no id"}]', '[null]', '{oops']) {
    const storage = fakeStorage(junk === undefined ? {} : { 'elegantframe.apps.v1': junk });
    const calls = [];
    load(fakeTv(null), storage).listApps((apps, cached) => calls.push({ titles: apps.map((a) => a.title), cached }));
    assert.deepEqual(calls, [{ titles: ['YouTube', 'Netflix', 'Internet'], cached: false }], String(junk));
    assert.equal(storage.data['elegantframe.apps.v1'], junk);
  }
});

test('platform: the service is told the apps the launcher lists, not the catalog', () => {
  const tv = fakeTv([YOUTUBE, NETFLIX, DISNEY]);
  const P = load(tv);
  let apps = null;
  P.listApps((list) => { apps = list; });
  P.setKnownApps(apps);
  assert.equal(tv.messages.length, 0);                              // listing apps alone sends nothing

  let done = 0;
  P.helloService(() => { done++; });
  assert.equal(done, 1);
  assert.deepEqual(tv.messages, [{ to: 'ElegantFrm.WatchService', apps: ['111299001912', '3201907018807', 'abcDEF1234.DisneyPlus'],
    closeAfter: ['5'], frameGuard: ['1'], returnHome: ['1'], keys: ['apps', 'closeAfter', 'frameGuard', 'returnHome'] }]);
  P.runTimers();
  assert.equal(done, 1);                                            // the 800 ms safety net does not call twice

  // Opening an app with return-home (the three-argument call): the service hears first, and gets the other listed apps too.
  P.launch('abcDEF1234.DisneyPlus', null, ['', 'abcDEF1234.DisneyPlus'], true);
  assert.deepEqual(tv.messages[1], { to: 'ElegantFrm.WatchService', apps: ['111299001912', '3201907018807', 'abcDEF1234.DisneyPlus'], closeAfter: ['5'],
    frameGuard: ['1'], returnHome: ['1'], launched: ['abcDEF1234.DisneyPlus'], others: ['111299001912', '3201907018807'],
    keys: ['apps', 'closeAfter', 'frameGuard', 'returnHome', 'launched', 'others'] });
  assert.deepEqual(tv.launches, ['abcDEF1234.DisneyPlus']);
  P.launch('org.tizen.netflix-app', null, ['3201907018807', 'org.tizen.netflix-app'], true);
  assert.deepEqual(tv.messages[2].launched, ['3201907018807', 'org.tizen.netflix-app']);
  assert.deepEqual(tv.messages[2].others, ['111299001912', 'abcDEF1234.DisneyPlus']);
});

test('platform: an app with another store id on other model years is told to the service by all of them', () => {
  const BROWSER = { id: 'org.tizen.browser', storeId: '3201907018784' };
  const ALL = ['3201907018784', '3202010022079', '3202406035883', 'org.tizen.browser'];
  const tv = fakeTv([]);
  const P = load(tv);
  P.setKnownApps([BROWSER, { id: 'org.tizen.netflix-app', storeId: '3201907018807' }]);
  P.launch(BROWSER.id, null, [BROWSER.storeId, BROWSER.id], true);
  assert.deepEqual(tv.messages[0].apps, ALL.slice(0, 3).concat('3201907018807'));
  assert.deepEqual(tv.messages[0].launched, ALL, 'the Tizen id last: the log names the app by it');
  assert.deepEqual(tv.messages[0].others, ['3201907018807'], 'the app itself, by any id, is not another app');
  P.launch(BROWSER.id, null, [BROWSER.storeId, BROWSER.id], false);
  assert.deepEqual(tv.messages[1].launched, ALL);
  assert.deepEqual(tv.launches, [BROWSER.id, BROWSER.id]);
});

test('platform: an app outside the catalog is told to the service by its store id too, when icons.js knows it', () => {
  const tv = fakeTv([]);
  const P = load(tv, null, null, null, { ownStoreId: (a) => (a.id === 'IkWsFHtOY9.Stremio' ? '3202306031311' : '') });
  P.setKnownApps([{ id: 'IkWsFHtOY9.Stremio', storeId: '' }, { id: 'abcDEF1234.Other', storeId: '' }, { id: 'a.b', storeId: '1' }]);
  P.launch('IkWsFHtOY9.Stremio', null, ['3202306031311', 'IkWsFHtOY9.Stremio'], true);
  assert.deepEqual(tv.messages[0].apps, ['3202306031311', 'IkWsFHtOY9.Stremio', 'abcDEF1234.Other', '1']);
  assert.deepEqual(tv.messages[0].launched, ['3202306031311', 'IkWsFHtOY9.Stremio']);
  assert.deepEqual(tv.messages[0].others, ['abcDEF1234.Other', '1']);
});

test('platform: every launch is announced to the service; returnHome === false sends stop, and nothing is watched', () => {
  const tv = fakeTv([YOUTUBE, NETFLIX, DISNEY]);
  const P = load(tv);
  P.listApps((list) => P.setKnownApps(list));
  const NETFLIX_IDS = ['3201907018807', 'org.tizen.netflix-app'];
  const last = () => tv.messages[tv.messages.length - 1];

  // Return-home off: the service still hears (a bring-home sequence under way ends), with 'stop' and no 'others'.
  P.launch('org.tizen.netflix-app', null, NETFLIX_IDS, false);
  assert.deepEqual(last(), { to: 'ElegantFrm.WatchService', apps: ['111299001912', '3201907018807', 'abcDEF1234.DisneyPlus'], closeAfter: ['5'],
    frameGuard: ['1'], returnHome: ['1'], launched: NETFLIX_IDS, stop: ['1'], keys: ['apps', 'closeAfter', 'frameGuard', 'returnHome', 'launched', 'stop'] });
  assert.deepEqual(tv.launches, ['org.tizen.netflix-app']);

  // Return-home on: watched.
  P.launch('org.tizen.netflix-app', null, NETFLIX_IDS, true);
  assert.deepEqual(last().keys, ['apps', 'closeAfter', 'frameGuard', 'returnHome', 'launched', 'others']);
  assert.deepEqual(last().launched, NETFLIX_IDS);
  assert.deepEqual(last().others, ['111299001912', 'abcDEF1234.DisneyPlus']);

  // One message and one launch for each call, the message first.
  assert.equal(tv.messages.length, 2);
  assert.equal(tv.launches.length, 2);
  const order = [];
  tv.tizen.application.launchAppControl = (ctl, id, ok) => { order.push(/operation\/service$/.test(ctl.operation) ? 'service' : 'app'); ok(); };
  P.launch('org.tizen.netflix-app', null, NETFLIX_IDS, false);
  assert.deepEqual(order, ['service', 'app']);

  // The app refuses the app control: plain launch, and onError only if that fails too.
  const errors = [];
  tv.tizen.application.launchAppControl = (ctl, id, ok, err) => { if (/operation\/service$/.test(ctl.operation)) ok(); else err(new Error('refused')); };
  P.launch('org.tizen.netflix-app', (e) => errors.push(e.message), NETFLIX_IDS, false);
  assert.equal(tv.launches.length, 3);
  assert.deepEqual(errors, []);
  tv.tizen.application.launch = (id, ok, err) => err(new Error('no such app'));
  P.launch('org.tizen.netflix-app', (e) => errors.push(e.message), NETFLIX_IDS, false);
  assert.deepEqual(errors, ['no such app']);

  // Off the TV there is no service and no app: onError at once.
  load(null).launch('org.tizen.netflix-app', (e) => errors.push(e.message), NETFLIX_IDS, false);
  assert.deepEqual(errors, ['no such app', 'preview']);
});

test('platform: a changed app list or option reaches a service that was already told; the same one is not sent again', () => {
  const tv = fakeTv([YOUTUBE]);
  const P = load(tv);
  P.setKnownApps([{ id: 'a.b', storeId: '1' }, { id: 'c.d', storeId: '' }]);
  P.helloService();
  assert.deepEqual(tv.messages[0].apps, ['1', 'c.d']);
  P.setKnownApps([{ id: 'a.b', storeId: '1' }, { id: 'c.d', storeId: '' }]);
  assert.equal(tv.messages.length, 1);
  P.setKnownApps(['1', 'c.d', 'e.f', 'e.f', '', null]);            // ids work too; repeats and blanks are dropped
  assert.equal(tv.messages.length, 2);
  assert.deepEqual(tv.messages[1].apps, ['1', 'c.d', 'e.f']);
  P.setKnownApps([]);                                               // "nothing yet" never empties the service's list
  assert.equal(tv.messages.length, 2);
  tv.now += 60000;
  P.helloService();
  assert.deepEqual(tv.messages[2].apps, ['1', 'c.d', 'e.f']);

  P.setServiceOption('closeAfter', 5);                              // already what the service has
  assert.equal(tv.messages.length, 3);
  P.setServiceOption('closeAfter', 0);
  assert.equal(tv.messages.length, 4);
  assert.deepEqual(tv.messages[3].closeAfter, ['0']);
  assert.deepEqual(tv.messages[3].apps, ['1', 'c.d', 'e.f']);
  let done = 0;
  P.helloService(() => { done++; });                                // the option just went out: nothing to repeat
  assert.equal(tv.messages.length, 4);
  assert.equal(done, 1);
  tv.now += 1000;
  P.helloService(() => { done++; });                                // a resume: everything again, changed or not
  assert.deepEqual(tv.messages[4], { to: 'ElegantFrm.WatchService', apps: ['1', 'c.d', 'e.f'], closeAfter: ['0'], frameGuard: ['1'], returnHome: ['1'],
    keys: ['apps', 'closeAfter', 'frameGuard', 'returnHome'] });
  assert.equal(done, 2);
  tv.now -= 7 * 3600000;                                            // the TV set its clock back: a hello still goes out
  P.helloService();
  assert.equal(tv.messages.length, 6);
});

test('platform: frameGuard goes out with every message, as 1 until the setting says false', () => {
  const tv = fakeTv([YOUTUBE]);
  const P = load(tv);
  P.setServiceOption('closeAfter', 5);                              // boot: the first option starts the service…
  assert.deepEqual(tv.messages[0].frameGuard, ['1']);               // …and the guard is on until told
  P.setServiceOption('frameGuard', true);                           // what the service has: not sent again
  assert.equal(tv.messages.length, 1);
  P.setServiceOption('frameGuard', false);                          // news: at once
  assert.equal(tv.messages.length, 2);
  assert.deepEqual(tv.messages[1], { to: 'ElegantFrm.WatchService', apps: CATALOG_IDS, closeAfter: ['5'],
    frameGuard: ['0'], returnHome: ['1'], keys: ['apps', 'closeAfter', 'frameGuard', 'returnHome'] });
  P.setServiceOption('frameGuard', false);
  assert.equal(tv.messages.length, 2);

  // Every later message carries it: a hello, a launch, live TV.
  tv.now += 5000;
  P.helloService();
  P.launch('9Ur5IzDKqV.TizenYouTube', null, ['111299001912', '9Ur5IzDKqV.TizenYouTube'], true);
  P.watchTv();
  assert.deepEqual(tv.messages.slice(2).map((m) => m.frameGuard), [['0'], ['0'], ['0']]);

  // Only false switches it off: a setting that is missing (an older stored object) leaves the guard on.
  P.setServiceOption('frameGuard', undefined);
  assert.deepEqual(tv.messages[5].frameGuard, ['1']);
  P.setServiceOption('frameGuard', true);
  assert.equal(tv.messages.length, 6);

  // A page that starts with the guard off says so in its first message.
  const off = fakeTv([YOUTUBE]);
  load(off).setServiceOption('frameGuard', false);
  assert.deepEqual(off.messages.map((m) => m.frameGuard), [['0']]);

  // Off the TV there is no service to tell.
  load(null).setServiceOption('frameGuard', false);
});

test('platform: setServiceOption knows three keys, and closeAfter only as a number of minutes', () => {
  const tv = fakeTv([YOUTUBE]);
  const P = load(tv);
  P.setServiceOption('closeAfter', 15);
  assert.deepEqual(tv.messages[0].closeAfter, ['15']);
  for (const bad of [undefined, null, '', '15', 'abc', NaN, -1, {}]) P.setServiceOption('closeAfter', bad);
  P.setServiceOption('volume', 11);                                 // not something the service is told
  assert.equal(tv.messages.length, 1);                              // nothing changed, nothing sent
  tv.now += 5000;
  P.helloService();
  assert.deepEqual(tv.messages[1], { to: 'ElegantFrm.WatchService', apps: CATALOG_IDS, closeAfter: ['15'],
    frameGuard: ['1'], returnHome: ['1'], keys: ['apps', 'closeAfter', 'frameGuard', 'returnHome'] });
  P.setServiceOption('closeAfter', 0);                              // 0 is a choice: never close
  assert.deepEqual(tv.messages[2].closeAfter, ['0']);

  // The first option of a page starts the service whatever its value; the service then gets the default.
  const fresh = fakeTv([YOUTUBE]);
  load(fresh).setServiceOption('closeAfter', undefined);
  assert.deepEqual(fresh.messages.map((m) => m.closeAfter), [['5']]);
});

test('platform: before the launcher has listed anything the service gets the kept list, else the catalog', () => {
  const storage = fakeStorage({ 'elegantframe.apps.v1': JSON.stringify([{ id: 'abcDEF1234.DisneyPlus', storeId: '', title: 'Disney+' }]) });
  const kept = fakeTv('later');
  load(kept, storage).helloService();
  assert.deepEqual(kept.messages[0].apps, ['abcDEF1234.DisneyPlus']);

  const fresh = fakeTv('later');
  const P = load(fresh);
  P.setServiceOption('closeAfter', 5);                              // the first option also starts the service
  assert.deepEqual(fresh.messages[0].apps, CATALOG_IDS);
  P.helloService();                                                 // boot: option, then hello, is one message
  assert.equal(fresh.messages.length, 1);
  P.setKnownApps([{ id: 'abcDEF1234.DisneyPlus', storeId: '' }]);   // then the launcher's list replaces it at once
  assert.deepEqual(fresh.messages[1].apps, ['abcDEF1234.DisneyPlus']);
});

test('platform: the service of a repacked build is addressed under its own package', () => {
  const tv = fakeTv([], { id: 'Zz9Yy8Xx7W.Home', packageId: 'Zz9Yy8Xx7W' });
  load(tv).helloService();
  assert.equal(tv.messages[0].to, 'Zz9Yy8Xx7W.WatchService');
});

test('platform: a TV without the service still opens apps, after the 800 ms wait at most', () => {
  const tv = fakeTv([YOUTUBE]);
  tv.tizen.application.launchAppControl = (ctl, id, ok) => {
    if (/operation\/service$/.test(ctl.operation)) return;         // never answers
    tv.launches.push(id);
    if (ok) ok();
  };
  const P = load(tv);
  P.launch('9Ur5IzDKqV.TizenYouTube', null, ['111299001912', '9Ur5IzDKqV.TizenYouTube'], true);
  assert.deepEqual(tv.launches, []);
  P.runTimers();
  assert.deepEqual(tv.launches, ['9Ur5IzDKqV.TizenYouTube']);

  const none = fakeTv([YOUTUBE]);
  none.tizen.ApplicationControlData = function () { throw new Error('not supported'); };
  let done = 0;
  load(none).helloService(() => { done++; });
  assert.equal(done, 1);
});

test('platform: live TV and HDMI tell the service the user left on purpose; return-home is opt-in', () => {
  const tv = fakeTv([YOUTUBE, NETFLIX]);
  const P = load(tv);
  P.setKnownApps([{ id: '9Ur5IzDKqV.TizenYouTube', storeId: '111299001912' }, { id: 'org.tizen.netflix-app', storeId: '3201907018807' }]);
  const errors = [];
  const hdmi = { label: 'HDMI 1', connected: true, source: { type: 'HDMI', number: 1 } };

  P.setInput(hdmi, (e) => errors.push(e));
  assert.deepEqual(tv.sources, [hdmi.source]);
  assert.deepEqual(tv.messages[0], { to: 'ElegantFrm.WatchService', apps: ['111299001912', '3201907018807'], closeAfter: ['5'],
    frameGuard: ['1'], returnHome: ['1'], launched: ['org.tizen.tv-viewer'], stop: ['1'], keys: ['apps', 'closeAfter', 'frameGuard', 'returnHome', 'launched', 'stop'] });
  assert.deepEqual(tv.launches, ['org.tizen.tv-viewer']);

  P.watchTv((e) => errors.push(e));
  assert.deepEqual(tv.messages[1].keys, ['apps', 'closeAfter', 'frameGuard', 'returnHome', 'launched', 'stop']);
  assert.deepEqual(tv.launches, ['org.tizen.tv-viewer', 'org.tizen.tv-viewer']);
  P.watchTv((e) => errors.push(e), false);
  assert.deepEqual(tv.messages[2].keys, ['apps', 'closeAfter', 'frameGuard', 'returnHome', 'launched', 'stop']);

  P.watchTv((e) => errors.push(e), true);
  assert.deepEqual(tv.messages[3], { to: 'ElegantFrm.WatchService', apps: ['111299001912', '3201907018807'], closeAfter: ['5'],
    frameGuard: ['1'], returnHome: ['1'], launched: ['org.tizen.tv-viewer'], others: ['111299001912', '3201907018807'],
    keys: ['apps', 'closeAfter', 'frameGuard', 'returnHome', 'launched', 'others'] });
  P.setInput(hdmi, (e) => errors.push(e), true);
  assert.deepEqual(tv.messages[4].keys, ['apps', 'closeAfter', 'frameGuard', 'returnHome', 'launched', 'others']);
  assert.equal(tv.launches.length, 5);                              // one message for each: the viewer is not announced twice
  assert.equal(tv.messages.length, 5);
  assert.deepEqual(errors, []);

  // Failures reach onError once; a missing onError is not a crash.
  tv.tizen.tvwindow.setSource = (source, ok, err) => err(new Error('busy'));
  P.setInput(hdmi, (e) => errors.push(e.message));
  P.setInput(hdmi);
  P.setInput({ label: 'HDMI 2', connected: false, source: null }, (e) => errors.push(e.message));
  assert.deepEqual(errors, ['busy', 'preview']);
  assert.equal(tv.messages.length, 5);

  const preview = load(null);
  preview.watchTv((e) => errors.push(e.message));
  preview.setInput(hdmi, (e) => errors.push(e.message));
  preview.watchTv();
  assert.deepEqual(errors, ['busy', 'preview', 'preview', 'preview']);
});

test('platform: every message carries the token of this page, and serviceKey gives it to the page', () => {
  const tv = fakeTv([YOUTUBE]);
  const P = load(tv);
  P.helloService();
  P.launch('9Ur5IzDKqV.TizenYouTube', null, ['111299001912', '9Ur5IzDKqV.TizenYouTube'], true);
  P.watchTv();
  P.setServiceOption('closeAfter', 0);
  assert.equal(tv.messages.length, 4);
  const key = P.serviceKey();
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.deepEqual(tv.tokens, [[[key]], [[key]], [[key]], [[key]]]);
  assert.ok(!JSON.stringify(tv.messages).includes(key), 'under no other key');

  // Another start of the page: another token.
  assert.notEqual(load(fakeTv([YOUTUBE])).serviceKey(), key);

  // The engine's own random bytes when it has them (Chromium 69 does); Math.random only without.
  let asked = 0;
  const crypto = { getRandomValues: (bytes) => { asked++; for (let i = 0; i < bytes.length; i++) bytes[i] = i === 0 ? 7 : 0xa0 + i; } };
  assert.equal(load(fakeTv([YOUTUBE]), null, null, crypto).serviceKey(), '07a1a2a3a4a5a6a7a8a9aaabacadaeaf');
  assert.equal(asked, 1);
  const broken = { getRandomValues: () => { throw new Error('no entropy'); } };
  assert.match(load(fakeTv([YOUTUBE]), null, null, broken).serviceKey(), /^[0-9a-f]{32}$/);
});

test('platform: returnHome goes out with every message, as 1 until the setting says false', () => {
  const tv = fakeTv([YOUTUBE]);
  const P = load(tv);
  P.setServiceOption('returnHome', true);                           // boot: the first option starts the service
  assert.deepEqual(tv.messages.map((m) => m.returnHome), [['1']]);
  P.setServiceOption('returnHome', true);                           // what the service has: not sent again
  assert.equal(tv.messages.length, 1);
  P.setServiceOption('returnHome', false);                          // news: at once
  assert.deepEqual(tv.messages[1], { to: 'ElegantFrm.WatchService', apps: CATALOG_IDS, closeAfter: ['5'],
    frameGuard: ['1'], returnHome: ['0'], keys: ['apps', 'closeAfter', 'frameGuard', 'returnHome'] });

  // Every later message carries it, a launch that is not watched too.
  tv.now += 5000;
  P.helloService();
  P.launch('9Ur5IzDKqV.TizenYouTube', null, ['111299001912', '9Ur5IzDKqV.TizenYouTube'], false);
  P.watchTv();
  assert.deepEqual(tv.messages.slice(2).map((m) => m.returnHome), [['0'], ['0'], ['0']]);

  // Only false switches it off: a setting that is missing (an older stored object) leaves it on.
  P.setServiceOption('returnHome', undefined);
  assert.deepEqual(tv.messages[5].returnHome, ['1']);
  const off = fakeTv([YOUTUBE]);
  load(off).setServiceOption('returnHome', false);
  assert.deepEqual(off.messages.map((m) => m.returnHome), [['0']]);
});

test('platform: a watched launch the TV refuses is taken back, so the service does not wait for an app that never came', () => {
  const tv = fakeTv([YOUTUBE, NETFLIX]);
  const P = load(tv);
  P.listApps((list) => P.setKnownApps(list));
  const NETFLIX_IDS = ['3201907018807', 'org.tizen.netflix-app'];
  const errors = [];
  const service = tv.tizen.application.launchAppControl;
  // The app refuses both ways of opening it.
  tv.tizen.application.launchAppControl = (ctl, id, ok, err) => (/operation\/service$/.test(ctl.operation) ? service(ctl, id, ok) : err(new Error('refused')));
  tv.tizen.application.launch = (id, ok, err) => err(new Error('no such app'));

  P.launch('org.tizen.netflix-app', (e) => errors.push(e.message), NETFLIX_IDS, true);
  assert.deepEqual(tv.messages.map((m) => m.keys), [
    ['apps', 'closeAfter', 'frameGuard', 'returnHome', 'launched', 'others'],
    ['apps', 'closeAfter', 'frameGuard', 'returnHome', 'stop']]);                    // 'stop' alone: forget what you watch
  assert.deepEqual(tv.messages[1].stop, ['1']);
  assert.deepEqual(errors, ['no such app'], 'and the caller still hears of it, after the service');

  // Without onError the service is told all the same. A launch that was not watched has nothing to take back.
  P.launch('org.tizen.netflix-app', null, NETFLIX_IDS, true);
  assert.equal(tv.messages.length, 4);
  assert.deepEqual(tv.messages[3].keys, ['apps', 'closeAfter', 'frameGuard', 'returnHome', 'stop']);
  P.launch('org.tizen.netflix-app', (e) => errors.push(e.message), NETFLIX_IDS, false);
  assert.equal(tv.messages.length, 5);
  assert.deepEqual(tv.messages[4].keys, ['apps', 'closeAfter', 'frameGuard', 'returnHome', 'launched', 'stop']);

  // Live TV with return-home asked for, and the viewer does not open: the same.
  P.watchTv((e) => errors.push(e.message), true);
  assert.deepEqual(tv.messages.slice(5).map((m) => m.keys), [
    ['apps', 'closeAfter', 'frameGuard', 'returnHome', 'launched', 'others'],
    ['apps', 'closeAfter', 'frameGuard', 'returnHome', 'stop']]);
  P.watchTv((e) => errors.push(e.message));
  assert.equal(tv.messages.length, 8);
  assert.equal(errors.length, 4);
});

test("platform: the TV's viewer is never among 'others' (after an exit it is what many TVs show)", () => {
  const tv = fakeTv([YOUTUBE, NETFLIX]);
  const P = load(tv);
  P.setKnownApps([{ id: '9Ur5IzDKqV.TizenYouTube', storeId: '111299001912' }, { id: 'org.tizen.netflix-app', storeId: '3201907018807' }]);
  P.launch('org.tizen.netflix-app', null, ['3201907018807', 'org.tizen.netflix-app'], true);
  assert.deepEqual(tv.messages[0].others, ['111299001912']);
});

// ---- installedAt: when an app was installed or last updated ------------------------------

const D = (iso) => new Date(iso + 'T00:00:00Z');
const MS = (iso) => D(iso).getTime();
const DATED = [
  Object.assign({}, YOUTUBE, { packageId: '9Ur5IzDKqV', installDate: D('2024-03-01') }),
  Object.assign({}, NETFLIX, { packageId: 'org.tizen.netflix-app', installDate: D('2023-06-15') }),
  Object.assign({}, DISNEY, { packageId: 'abcDEF1234', installDate: D('2025-01-20') })
];
const datesOf = (apps) => { const out = {}; apps.forEach((a) => { out[a.title] = a.installedAt; }); return out; };

test('platform: installedAt is the install date of the application info when the TV has no package API', () => {
  for (const packages of [undefined, 'throws', 'fails']) {
    const tv = fakeTv(DATED);
    tv.packages = packages;
    const calls = [];
    load(tv).listApps((apps, cached) => calls.push({ dates: datesOf(apps), cached }));
    assert.deepEqual(calls, [{ dates: { YouTube: MS('2024-03-01'), Netflix: MS('2023-06-15'), 'Disney+': MS('2025-01-20') }, cached: false }], String(packages));
  }
});

test('platform: installedAt takes the package\'s lastModified when it is later (an update), and every app has the field', () => {
  const tv = fakeTv(DATED.concat([{ id: 'org.tizen.browser', name: 'Internet', show: true }]));
  tv.packages = [
    { id: '9Ur5IzDKqV', lastModified: D('2025-09-09') },             // updated since it was installed
    { id: 'org.tizen.netflix-app', lastModified: D('2020-01-01') },  // older than the install date: the install date stays
    { id: 'someone.else', lastModified: D('2025-10-10') },
    { id: 'org.tizen.browser', lastModified: D('2022-02-02') },      // no install date at all: the package's
    null, { lastModified: D('2025-10-10') }
  ];
  const storage = fakeStorage();
  let apps = null;
  load(tv, storage).listApps((list) => { apps = list; });
  assert.deepEqual(datesOf(apps), { YouTube: MS('2025-09-09'), Netflix: MS('2023-06-15'), Internet: MS('2022-02-02'), 'Disney+': MS('2025-01-20') });
  // The rest of each app is what it was without dates.
  assert.deepEqual(plain(apps).slice(0, 3), [CATALOG[0], CATALOG[1], CATALOG[2]]);
  assert.equal(CATALOG[0].installedAt, undefined);

  // The kept list has the dates: the next start shows them at once, and says nothing twice.
  assert.deepEqual(datesOf(JSON.parse(storage.data['elegantframe.apps.v1'])), datesOf(apps));
  const calls = [];
  load(tv, storage).listApps((list, cached) => calls.push({ dates: datesOf(list), cached }));
  assert.deepEqual(calls, [{ dates: datesOf(apps), cached: true }]);

  // An update on the TV is news: the kept list first, then the fresh one.
  tv.packages[2] = { id: 'abcDEF1234', lastModified: D('2025-11-11') };
  load(tv, storage).listApps((list, cached) => calls.push({ disney: datesOf(list)['Disney+'], cached }));
  assert.deepEqual(calls.slice(1), [{ disney: MS('2025-01-20'), cached: true }, { disney: MS('2025-11-11'), cached: false }]);
});

test('platform: a date the TV does not give, or one from a clock that was never set, is 0', () => {
  const odd = [
    Object.assign({}, YOUTUBE, { installDate: new Date(0) }),                        // 1970
    Object.assign({}, NETFLIX, { installDate: D('1999-12-31') }),
    Object.assign({}, DISNEY, { installDate: 'yesterday' }),
    { id: 'Qq1Ww2Ee3R.Game', name: 'Game', show: true, installDate: new Date(NaN) },
    { id: 'Zz1Ww2Ee3R.Epoch', name: 'Epoch', show: true, installDate: MS('2024-05-05') },   // ms instead of a Date
    { id: 'Yy1Ww2Ee3R.NoPackageId', name: 'NoPackageId', show: true }                        // the package is the first part of the id
  ];
  const tv = fakeTv(odd);
  tv.packages = [{ id: 'Qq1Ww2Ee3R', lastModified: new Date(NaN) }, { id: 'Yy1Ww2Ee3R', lastModified: D('2024-04-04') }, { id: '9Ur5IzDKqV' }];
  let apps = null;
  load(tv).listApps((list) => { apps = list; });
  assert.deepEqual(datesOf(apps), { YouTube: 0, Netflix: 0, 'Disney+': 0, Game: 0, Epoch: MS('2024-05-05'), NoPackageId: MS('2024-04-04') });
});

test('platform: a package API that never answers does not hold the app list back for good', () => {
  const tv = fakeTv(DATED);
  tv.packages = 'silent';
  const calls = [];
  const P = load(tv);
  P.listApps((apps, cached) => calls.push({ dates: datesOf(apps), cached }));
  assert.equal(calls.length, 0);
  P.runTimers();                                                     // 3 s
  assert.deepEqual(calls, [{ dates: { YouTube: MS('2024-03-01'), Netflix: MS('2023-06-15'), 'Disney+': MS('2025-01-20') }, cached: false }]);
  P.runTimers();
  assert.equal(calls.length, 1);

  // And an app list that fails is still "no answer", whatever the packages said.
  const none = fakeTv(null);
  none.packages = [{ id: '9Ur5IzDKqV', lastModified: D('2025-09-09') }];
  const fallback = [];
  load(none).listApps((apps, cached) => fallback.push({ dates: datesOf(apps), cached }));
  assert.deepEqual(fallback, [{ dates: { YouTube: 0, Netflix: 0, Internet: 0 }, cached: false }]);
});

test('platform: a list kept by a build without dates reads as "unknown", and is replaced once the TV has answered', () => {
  const old = [{ id: '9Ur5IzDKqV.TizenYouTube', storeId: '111299001912', title: 'YouTube', icon: 'icons/111299001912.jpg' },
    { id: 'abcDEF1234.DisneyPlus', storeId: '', title: 'Disney+', installedAt: 'soon' }];
  const storage = fakeStorage({ 'elegantframe.apps.v1': JSON.stringify(old) });
  const tv = fakeTv([DATED[0], DATED[2]]);
  const calls = [];
  load(tv, storage).listApps((apps, cached) => calls.push({ dates: datesOf(apps), cached }));
  assert.deepEqual(calls, [{ dates: { YouTube: 0, 'Disney+': 0 }, cached: true },
    { dates: { YouTube: MS('2024-03-01'), 'Disney+': MS('2025-01-20') }, cached: false }]);
  // What the service is told from a kept list does not change.
  const hello = fakeTv('later');
  load(hello, fakeStorage({ 'elegantframe.apps.v1': JSON.stringify(old) })).helloService();
  assert.deepEqual(hello.messages[0].apps, ['111299001912', 'abcDEF1234.DisneyPlus']);
});

test('config.xml asks for the privileges the page\'s calls need', () => {
  const xml = fs.readFileSync(path.join(__dirname, '..', 'app', 'config.xml'), 'utf8');
  const has = (name) => xml.includes('<tizen:privilege name="' + name + '"/>');
  assert.ok(has('http://tizen.org/privilege/application.info'), 'getAppsInfo');
  assert.ok(has('http://tizen.org/privilege/package.info'), 'tizen.package.getPackagesInfo: lastModified');
  assert.ok(has('http://developer.samsung.com/privilege/productinfo'), 'webapis.productinfo: model and firmware');
  assert.match(SRC, /tizen\.package\.getPackagesInfo\(/);
  assert.match(SRC, /productinfo\.getFirmware\(\)/);
});

// ---- installs while the page runs, and web sites ---------------------------------------------------------------

test('platform: an install, an update or a removal is told once it has settled; a TV without the event is no error', () => {
  const tv = fakeTv([YOUTUBE]);
  let listener = null, told = 0;
  tv.tizen = Object.create(tv.tizen, { package: { value: { setPackageInfoEventListener: (l) => { listener = l; } } } });
  const P = load(tv);
  P.onAppsChanged(() => { told++; });
  assert.deepEqual(Object.keys(listener).sort(), ['oninstalled', 'onuninstalled', 'onupdated']);
  P.runTimers();
  assert.equal(told, 0);
  for (const event of Object.keys(listener)) {
    told = 0;
    listener[event]({});
    assert.equal(told, 0, 'not at once');
    P.runTimers();
    assert.equal(told, 1, event);
  }
  load(fakeTv([YOUTUBE])).onAppsChanged(() => assert.fail('no such API'));
  load(null).onAppsChanged(() => assert.fail('the preview has no installs'));
});

test('platform: of two questions for the list only the last is answered, whichever answer comes first', () => {
  const storage = fakeStorage(), tv = fakeTv('later'), P = load(tv, storage), calls = [];
  const ask = () => { P.listApps((apps, cached) => calls.push({ titles: apps.map((a) => a.title), cached })); return tv.pending; };
  const before = ask(), after = ask();
  after.ok([YOUTUBE, DISNEY]);
  before.ok([YOUTUBE]);                                             // from before the install
  assert.deepEqual(calls, [{ titles: ['YouTube', 'Disney+'], cached: false }]);
  assert.equal(JSON.parse(storage.data['elegantframe.apps.v1']).length, 2);
});

test('platform: an answer is compared with the list kept by now, not with the one from when it was asked', () => {
  const storage = fakeStorage(), tv = fakeTv('later'), P = load(tv, storage), calls = [];
  const ask = () => { P.listApps((apps, cached) => calls.push([apps.map((a) => a.title).join(), cached])); return tv.pending; };
  ask().ok([YOUTUBE]);
  const before = ask();
  calls.length = 0;
  storage.data['elegantframe.apps.v1'] = JSON.stringify(JSON.parse(storage.data['elegantframe.apps.v1']).map((a) => Object.assign(a, { title: 'Khác' })));
  before.ok([YOUTUBE]);
  assert.deepEqual(calls, [['YouTube', false]]);
});

test('platform: a web site opens in the browser at its address, watched as the browser; refused, no other page opens', () => {
  const tv = fakeTv([YOUTUBE, NETFLIX]), P = load(tv), opened = [], service = tv.tizen.application.launchAppControl;
  tv.tizen.ApplicationControl = function (operation, uri, mime, category, data) { Object.assign(this, { operation, uri, data }); };
  tv.tizen.application.launchAppControl = (ctl, id, ok, err) => {
    if (/operation\/service$/.test(ctl.operation)) return service(ctl, id, ok);
    opened.push([ctl.operation.split('/').pop(), ctl.uri, id]);
    if (tv.refuse) err(new Error('refused'));
  };
  P.setKnownApps([{ id: 'org.tizen.browser', storeId: '3201907018784' }, { id: 'org.tizen.netflix-app', storeId: '3201907018807' }]);
  P.openSite('https://vnexpress.net/', () => assert.fail('opened'), true);
  assert.deepEqual(opened, [['view', 'https://vnexpress.net/', 'org.tizen.browser']]);
  assert.deepEqual(tv.messages[0].launched, ['3201907018784', '3202010022079', '3202406035883', 'org.tizen.browser']);
  assert.deepEqual(tv.messages[0].others, ['3201907018807']);

  tv.refuse = true;
  let failed = 0;
  P.openSite('https://vnexpress.net/', () => { failed++; }, true);
  assert.equal(failed, 1);
  assert.deepEqual(tv.messages.pop().stop, ['1']);
  assert.deepEqual(tv.launches, [], 'the browser alone, without the address, is not opened instead');
  const config = fs.readFileSync(path.join(__dirname, '..', 'app', 'config.xml'), 'utf8');
  assert.match(config, /privilege\/package\.info"/);
});
