'use strict';
// The background service's web server (the phone setup page, the PIN routes, the home screen's own routes, /status),
// run under Node with a stand-in for the TV's tizen object. Every test gets a service of its own, the way
// tests/watch.test.js does it: the count of wrong PINs and the inbox of one test are not another's.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const SERVICE = require.resolve('../app/service/watch.js');
const SOURCE = fs.readFileSync(SERVICE, 'utf8');
const HOME = 'ElegantFrm.Home';
const TOKEN = '0123456789abcdef0123456789abcdef';
const PIN = '483921';
/** A /proc whose counters stand still: the service gets no number out of it. */
const IDLE = fs.mkdtempSync(path.join(os.tmpdir(), 'ef-proc-'));
fs.writeFileSync(path.join(IDLE, 'stat'), 'cpu  100 0 0 100 0 0 0 0 0 0\n');
fs.writeFileSync(path.join(IDLE, 'meminfo'), 'MemTotal: 2048000 kB\nMemAvailable: 1024000 kB\n');
test.after(() => fs.rmSync(IDLE, { recursive: true, force: true }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * A service of its own. speed: every wait that many times shorter (the lock after wrong PINs). run.tell(keys,
 * caller) is a message from the home screen; run.call(method, path, body, opt) a request, opt = {headers, from
 * (the client's own address: 127.0.0.2 is another device as far as the service can tell), type (Content-Type)}.
 */
async function start(t, opt = {}) {
  const run = { data: null, caller: undefined };
  const tizen = { application: {
    getCurrentApplication: () => ({ getRequestedAppControl: () => (run.data ? { appControl: { data: run.data }, callerAppId: run.caller } : null) }),
    launch() {},
  } };
  // A TV that is not there: nothing in these tests is about watching apps.
  const env = { ELEGANTFRAME_PORT: '0', ELEGANTFRAME_SPEED: String(opt.speed || 1), ELEGANTFRAME_TV_PORT: '9', ELEGANTFRAME_UPTIME: '/nonexistent',
    ELEGANTFRAME_PROC: opt.proc || IDLE };                       // never how busy this computer is
  const module = { exports: {} };
  vm.compileFunction(SOURCE, ['require', 'module', 'exports', 'tizen', 'process'], { filename: SERVICE })(
    require, module, module.exports, tizen, { env });
  const service = run.service = module.exports;
  if (!service._server.listening) await new Promise((r) => service._server.once('listening', r));
  run.port = service._server.address().port;
  t.after(() => { service.onExit(); service._server.close(); if (service._server.closeAllConnections) service._server.closeAllConnections(); });

  run.tell = (keys, caller) => {
    run.data = Object.keys(keys).map((key) => ({ key, value: keys[key] }));
    run.caller = caller;
    service.onRequest();
  };
  run.call = (method, url, body, o = {}) => new Promise((resolve, reject) => {
    const data = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
    const headers = Object.assign(data ? { 'Content-Type': o.type || 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}, o.headers);
    const req = http.request({ host: '127.0.0.1', port: run.port, path: url, method, headers, localAddress: o.from, agent: false }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ code: res.statusCode, text, headers: res.headers, json: () => JSON.parse(text) }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
  /** The home screen's own routes, with its token. */
  run.local = (method, name, body, o) => run.call(method, '/api/local/' + name + '?k=' + TOKEN, body, o);
  /** What the home screen does at boot: a hello with its token, then the setup page and the PIN. */
  run.publish = async (pin = PIN) => {
    run.tell({ apps: [], closeAfter: ['0'], token: [TOKEN] }, HOME);
    assert.equal((await run.local('POST', 'page', '<h1>Cài đặt</h1>', { type: 'text/plain' })).code, 200);
    assert.equal((await run.local('POST', 'state', { pin, state: { location: { name: 'Huế' } } })).code, 200);
  };
  return run;
}

const JPEG = 'data:image/jpeg;base64,';
const photo = (chars = 4, fill = 'A') => ({ kind: 'family', data: JPEG + fill.repeat(chars) });

test('setup page, PIN, inbox', async (t) => {
  const run = await start(t);
  assert.equal((await run.call('GET', '/')).code, 503);                       // no page until the TV sends it
  await run.publish('123456');
  assert.match((await run.call('GET', '/')).text, /Cài đặt/);

  assert.equal((await run.call('GET', '/api/state?pin=000000')).code, 401);
  assert.equal((await run.call('GET', '/api/state?pin=123456')).json().state.location.name, 'Huế');
  assert.equal((await run.call('POST', '/api/profile?pin=123456', { location: { name: 'Đà Lạt' } })).code, 200);
  assert.equal((await run.call('POST', '/api/photo?pin=123456', { kind: 'family', data: 'data:image/jpeg;base64,AAAA' })).code, 200);
  assert.equal((await run.call('POST', '/api/photo?pin=123456', { data: 'javascript:alert(1)' })).code, 400);
  assert.equal((await run.call('POST', '/api/photo?pin=123456', { kind: 'avatar', data: 'data:image/jpeg;base64,AAAA' })).code, 400);   // no avatars here
  assert.equal((await run.call('GET', '/api/state?pin=123456')).json().pending, 2);

  // The home screen reads what waits, stores it, and only then says so: until then nothing is taken away.
  const first = (await run.local('GET', 'inbox')).json();
  assert.deepEqual(first.items.map((i) => i.type), ['profile', 'photo']);
  assert.equal(first.items[0].data.location.name, 'Đà Lạt');
  assert.equal(first.more, false);
  assert.deepEqual((await run.local('GET', 'inbox')).json().items.map((i) => i.type), ['profile', 'photo'], 'still there: a page that died while storing loses nothing');
  assert.deepEqual((await run.local('POST', 'ack', { upto: first.upto })).json(), { ok: true, pending: 0 });
  const empty = (await run.local('GET', 'inbox')).json();
  assert.deepEqual(empty, { items: [], upto: 0, more: false, run: first.run, ready: true });
  assert.ok(first.run > 0, 'which start of the service these numbers belong to');
  assert.deepEqual(first.items.map((i) => i.seq), [1, 2]);

  const status = (await run.call('GET', '/status')).json();
  assert.equal(status.inbox, 0);
  // Not started (onStart was never called), so the TV has not been asked anything yet.
  assert.equal(status.frame, null);
  assert.equal(status.art, 'unknown');
  assert.equal(status.artAgeS, null);
  // The settings nobody has sent yet are on; nothing is watched, and no watch has been given up.
  assert.equal(status.frameGuard, true);
  assert.equal(status.returnHome, true);
  assert.equal(status.watching, null);
  assert.equal(status.dropped, null);
  assert.equal(status.setupReady, true);
  assert.equal(status.paired, true);
  for (const key of ['since', 'power', 'powerOnReads', 'artWhy', 'watchingSeen', 'knownApps', 'tvUptimeS', 'closeAfterMin', 'load', 'log']) assert.ok(key in status, key);
});

test('a backup goes into the inbox behind the PIN, and only when it holds settings', async (t) => {
  const run = await start(t);
  await run.publish();
  const config = { settings: { wallpaper: 'mix' }, home: ['a'], location: null, birthdays: null };
  assert.equal((await run.call('POST', '/api/restore?pin=000000', config)).code, 401);
  for (const bad of [{}, { settings: null }, { settings: 'x' }, []]) {
    assert.equal((await run.call('POST', '/api/restore?pin=' + PIN, bad)).code, 400, JSON.stringify(bad));
  }
  assert.equal((await run.call('POST', '/api/restore?pin=' + PIN, config)).code, 200);
  const items = (await run.local('GET', 'inbox')).json().items;
  assert.deepEqual(items.map((i) => [i.type, i.data]), [['restore', config]]);
});

test('what waits for the TV is in the state a phone reads, later over earlier, until the TV has it', async (t) => {
  const run = await start(t);
  await run.publish();
  const state = async () => (await run.call('GET', '/api/state?pin=' + PIN)).json().state;
  const send = async (name, body) => assert.equal((await run.call('POST', '/api/' + name + '?pin=' + PIN, body)).code, 200);
  const before = { location: { name: 'Huế' }, birthdays: [{ name: 'Bà' }], sites: [], photos: 3, config: { settings: { wallpaper: 'mix' }, sites: [], themes: [{ id: 't' }] } };
  const tell = () => run.local('POST', 'state', { pin: PIN, state: before });
  await tell();
  assert.deepEqual(await state(), before);

  await send('profile', { sites: [{ name: 'A', url: 'https://a.vn/', was: 'https://old.vn/' }] });
  await send('photo', photo());
  await send('profile', { location: { name: 'Đà Lạt' } });
  const a = [{ name: 'A', url: 'https://a.vn/' }];
  assert.deepEqual(await state(), Object.assign({}, before, { location: { name: 'Đà Lạt' }, sites: a,
    config: Object.assign({}, before.config, { location: { name: 'Đà Lạt' }, sites: a }) }));

  // A backup without birthdays leaves none; without sites or themes it leaves those there are.
  await send('restore', { settings: { wallpaper: 'black' }, location: null, birthdays: null, sites: null });
  const after = await state();
  assert.deepEqual([after.birthdays, after.sites, after.config.sites, after.config.themes, after.config.settings.wallpaper, after.photos],
    [[], a, a, [{ id: 't' }], 'black', 3]);
  await send('profile', { birthdays: [{ name: 'Mẹ' }], sites: [] });
  assert.deepEqual([(await state()).birthdays, (await state()).sites], [[{ name: 'Mẹ' }], []]);

  const box = (await run.local('GET', 'inbox')).json();
  assert.equal(box.items[0].data.sites[0].was, 'https://old.vn/', 'the TV gets it as it was sent');
  await run.local('POST', 'ack', { upto: box.upto });
  assert.deepEqual(await state(), before);
});

test('the home screen the service launches is the literal id of config.xml', () => {
  // Written out in the service, not worked out from the package it runs in.
  const xml = fs.readFileSync(path.join(__dirname, '..', 'app', 'config.xml'), 'utf8');
  const home = /^var HOME = '([^']+)';$/m.exec(SOURCE);
  assert.ok(home, 'var HOME = \'…\'; on a line of its own');
  assert.equal(home[1], 'ElegantFrm.Home');
  assert.ok(xml.includes('<tizen:application id="' + home[1] + '"'), 'the same id as config.xml');
  assert.ok(xml.includes('<tizen:service id="ElegantFrm.WatchService"'));
});

// ---- /api/local/…: for the home screen, not for whatever else runs on the TV -----------------------------------

test('/api/local answers only to the token of the home screen: being on the TV is not enough', async (t) => {
  const run = await start(t);
  const evil = { headers: { Origin: 'https://evil.example' }, type: 'text/plain' };   // a page in the TV's browser: no preflight
  const attack = async (k) => {
    const q = k === undefined ? '' : '?k=' + k;
    return [
      (await run.call('POST', '/api/local/state' + q, '{"pin":"111111"}', evil)).code,
      (await run.call('POST', '/api/local/page' + q, '<script>alert(document.domain)</script>phish', evil)).code,
      (await run.call('GET', '/api/local/inbox' + q, undefined, evil)).code,
      (await run.call('POST', '/api/local/ack' + q, '{"upto":99}', evil)).code,
      (await run.call('GET', '/api/local/load' + q, undefined, evil)).code,
    ];
  };

  // Before the home screen has said anything, nobody gets in, with whatever key.
  assert.deepEqual(await attack(), [403, 403, 403, 403, 403]);
  assert.deepEqual(await attack(''), [403, 403, 403, 403, 403]);
  assert.deepEqual(await attack('undefined'), [403, 403, 403, 403, 403]);
  assert.equal((await run.call('GET', '/status')).json().paired, false);

  await run.publish();
  assert.equal((await run.call('POST', '/api/photo?pin=' + PIN, photo())).code, 200);
  assert.deepEqual(await attack(), [403, 403, 403, 403, 403]);
  assert.deepEqual(await attack('0123456789abcdef0123456789abcdeX'), [403, 403, 403, 403, 403]);
  assert.deepEqual(await attack(TOKEN.slice(0, 31)), [403, 403, 403, 403, 403]);

  // Nothing of it happened: the PIN is the family's, the page is the app's, the photo still waits.
  assert.equal((await run.call('GET', '/api/state?pin=111111')).code, 401);
  assert.equal((await run.call('GET', '/api/state?pin=' + PIN)).json().pending, 1);
  assert.match((await run.call('GET', '/')).text, /^<h1>Cài đặt<\/h1>$/);

  // Another app on the TV sends the service a message with a token of its own, named by the TV or not: not taken.
  const OTHER = 'ffffffffffffffffffffffffffffffff';
  for (const caller of ['Evil000001.App', undefined, '']) {
    run.tell({ token: [OTHER] }, caller);
    run.tell({ token: [OTHER] }, caller);
    assert.deepEqual(await attack(OTHER), [403, 403, 403, 403, 403], String(caller));
    assert.equal((await run.local('GET', 'inbox')).code, 200);
  }
  assert.equal(run.service._status().log.filter((l) => /bỏ qua mã do app khác gửi/.test(l)).length, 1, 'said once in the log');
  // Nor is something that is not a token (short, or with characters that could be part of a URL).
  for (const bad of ['', 'short', 'a&k=b' + 'c'.repeat(20), 7, null]) run.tell({ token: [bad] }, HOME);
  assert.equal((await run.local('GET', 'inbox')).code, 200);

  // The page started again: its new token replaces the old one, and what it had published stays.
  run.tell({ token: [OTHER] }, HOME);
  assert.equal((await run.local('GET', 'inbox')).code, 403);
  const box = await run.call('GET', '/api/local/inbox?k=' + OTHER);
  assert.equal(box.code, 200);
  assert.equal(box.json().ready, true);
  run.tell({ token: [TOKEN] }, HOME);

  // The home screen is a file:// page: its requests are cross-origin, and may come with a preflight.
  const pre = await run.call('OPTIONS', '/api/local/state?k=' + TOKEN, undefined, { headers: { Origin: 'null', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(pre.code, 204);
  assert.equal(pre.headers['access-control-allow-origin'], '*');
  assert.equal((await run.local('POST', 'state', { pin: PIN }, { headers: { Origin: 'null' } })).headers['access-control-allow-origin'], '*');
  assert.equal((await run.local('POST', 'nothing', {})).code, 404);
  assert.equal((await run.local('POST', 'state', 'null')).code, 400);
  assert.equal((await run.local('GET', 'state')).code, 405);
  assert.deepEqual(Object.keys((await run.local('GET', 'load')).json()), ['cpu', 'ram', 'cpuPeak', 'ramPeak']);
});

test('the token: an app that got in first after a restart is put out by the home screen; a TV that names no caller still works', async (t) => {
  const OTHER = 'ffffffffffffffffffffffffffffffff';
  // The service has just been started anew, the home screen is frozen behind another app, and that app speaks first.
  const run = await start(t);
  run.tell({ token: [OTHER] }, 'Evil000001.App');
  assert.equal((await run.call('POST', '/api/local/page?k=' + OTHER, '<h1>phish</h1>', { type: 'text/plain' })).code, 200);
  assert.equal((await run.call('POST', '/api/local/state?k=' + OTHER, { pin: '111111' })).code, 200);
  // The home screen is shown again and says hello: its token replaces the other, and what was put here goes with it.
  run.tell({ apps: [], token: [TOKEN] }, HOME);
  assert.equal((await run.call('GET', '/api/local/inbox?k=' + OTHER)).code, 403);
  assert.equal((await run.call('GET', '/')).code, 503, 'the planted setup page is gone');
  assert.equal((await run.call('GET', '/api/state?pin=111111')).code, 503, 'and so is the planted PIN');
  assert.equal((await run.local('GET', 'inbox')).json().ready, false, 'the home screen is told to publish again');
  await run.publish();
  run.tell({ token: [OTHER] }, 'Evil000001.App');
  assert.equal((await run.call('GET', '/api/local/inbox?k=' + OTHER)).code, 403);
  assert.match((await run.call('GET', '/')).text, /Cài đặt/);

  // A TV whose runtime does not say who sends a message (or says it in a way of its own, always the same): the
  // home screen, first to speak, gets through, also after it was started again with a new token.
  for (const caller of [undefined, '', 'ElegantFrm', null]) {
    const quiet = await start(t);
    quiet.tell({ token: [TOKEN] }, caller);
    assert.equal((await quiet.local('POST', 'page', '<h1>Cài đặt</h1>', { type: 'text/plain' })).code, 200, String(caller));
    quiet.tell({ token: [OTHER] }, caller);
    const box = await quiet.call('GET', '/api/local/inbox?k=' + OTHER);
    assert.equal(box.code, 200, String(caller));
    assert.match((await quiet.call('GET', '/')).text, /Cài đặt/, 'what it published stays');
  }
});

test('the PIN routes are for the page served from here: no cross-origin access, no foreign Origin, no name instead of the address', async (t) => {
  const run = await start(t);
  await run.publish();
  const ok = '/api/state?pin=' + PIN;

  // Nothing but /api/local says "any origin may read this".
  for (const [method, url] of [['GET', '/'], ['GET', '/status'], ['GET', ok], ['GET', '/api/state?pin=000000'], ['GET', '/nothing']]) {
    assert.equal((await run.call(method, url)).headers['access-control-allow-origin'], undefined, url);
  }
  const pre = await run.call('OPTIONS', '/api/profile?pin=' + PIN, undefined, { headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(pre.code, 403);
  assert.equal(pre.headers['access-control-allow-origin'], undefined);

  // The setup page's own requests: no Origin on a GET, its own on a POST.
  const own = 'http://127.0.0.1:' + run.port;
  assert.equal((await run.call('GET', ok)).code, 200);
  assert.equal((await run.call('POST', '/api/profile?pin=' + PIN, { location: { name: 'Đà Lạt' } }, { headers: { Origin: own } })).code, 200);
  // A page of another site, in a browser somewhere in the house, with the right PIN even:
  for (const origin of ['http://evil.example', 'https://127.0.0.1:' + run.port, 'http://127.0.0.1:1', 'null']) {
    assert.equal((await run.call('GET', ok, undefined, { headers: { Origin: origin } })).code, 403, origin);
    assert.equal((await run.call('POST', '/api/clear-photos?pin=' + PIN, {}, { headers: { Origin: origin } })).code, 403, origin);
    assert.equal((await run.call('GET', '/status?pin=' + PIN, undefined, { headers: { Origin: origin } })).code, 403, origin);
  }
  // …or without an Origin, as a form or a "simple" request would send it: the body has to come as JSON.
  assert.equal((await run.call('POST', '/api/clear-photos?pin=' + PIN, '{}', { type: 'text/plain' })).code, 415);
  assert.equal((await run.call('POST', '/api/profile?pin=' + PIN, 'birthdays=x', { type: 'application/x-www-form-urlencoded' })).code, 415);
  assert.equal((await run.call('GET', '/api/profile?pin=' + PIN)).code, 405);
  assert.equal((await run.call('GET', ok)).json().pending, 1, 'only the family\'s own save is waiting');

  // A name that somebody points at the TV's address (DNS rebinding) is not the TV's address.
  for (const host of ['attacker.example:8702', 'tv.attacker.example', '192.168.1.7.attacker.example:8702']) {
    for (const url of ['/', '/status', ok, '/api/local/inbox?k=' + TOKEN]) {
      assert.equal((await run.call('GET', url, undefined, { headers: { Host: host } })).code, 403, host + url);
    }
  }
  for (const host of ['192.168.1.7:8702', '192.168.1.7', '[fe80::1]:8702', 'localhost:8702']) {
    assert.equal((await run.call('GET', ok, undefined, { headers: { Host: host } })).code, 200, host);
    assert.equal((await run.call('POST', '/api/clear-photos?pin=' + PIN, {}, { headers: { Host: host, Origin: 'http://' + host } })).code, 200, host);
  }
});

// ---- the PIN: six digits are a gate only while guesses are few -----------------------------------------------

test('wrong PINs: five from one device close the PIN routes for a while, longer each time, with one line in the log', async (t) => {
  const run = await start(t, { speed: 100 });   // 30 s is 300 ms
  await run.publish();
  const state = (pin, o) => run.call('GET', '/api/state?pin=' + pin, undefined, o);

  for (let i = 0; i < 4; i++) assert.equal((await state('00000' + i)).code, 401);
  assert.equal((await state(PIN)).code, 200, 'four slips of the finger, then the right one');
  for (let i = 0; i < 4; i++) assert.equal((await state('00000' + i)).code, 401, 'the count started afresh');
  // Asking without a PIN (the page of a phone that has none yet) is not a guess.
  for (let i = 0; i < 10; i++) assert.equal((await state('')).code, 401);

  const fifth = await state('000005');
  const at = Date.now();
  assert.equal(fifth.code, 429);
  assert.deepEqual(fifth.json(), { error: 'Nhập sai mã PIN quá nhiều lần. Chờ một lúc rồi thử lại.', locked: true, retryAfterS: 30 });
  assert.equal(fifth.headers['retry-after'], '30');
  // While it is closed nothing is compared: the right PIN waits too, on every PIN route.
  assert.equal((await state(PIN)).code, 429);
  assert.equal((await run.call('POST', '/api/profile?pin=' + PIN, { location: { name: 'x' } })).code, 429);
  assert.equal((await run.call('GET', '/status?pin=' + PIN)).code, 429);
  for (let i = 0; i < 50; i++) assert.equal((await state('1000' + (10 + i))).code, 429);
  // The home screen is never locked out, the setup page and the plain status neither; another device is not.
  assert.equal((await run.local('GET', 'inbox')).code, 200);
  assert.equal((await run.call('GET', '/')).code, 200);
  assert.equal((await run.call('GET', '/status')).code, 200);
  assert.equal((await state(PIN, { from: '127.0.0.2' })).code, 200);

  let log = run.service._status().log.filter((l) => /sai mã PIN/.test(l));
  assert.equal(log.length, 1, 'one line for the lock, not one for every wrong PIN');
  assert.match(log[0], /sai mã PIN 5 lần \(một máy\): khóa cài đặt bằng điện thoại 30 giây/);

  // When the time is up guessing can go on, for five more: then it is closed twice as long.
  await sleep(Math.max(0, at + 330 - Date.now()));
  for (let i = 0; i < 4; i++) assert.equal((await state('20000' + i)).code, 401);
  const again = await state('200004');
  const second = Date.now();
  assert.equal(again.code, 429);
  assert.equal(again.json().retryAfterS, 60);
  log = run.service._status().log.filter((l) => /sai mã PIN/.test(l));
  assert.equal(log.length, 2);
  assert.match(log[1], /khóa cài đặt bằng điện thoại 60 giây/);
  await sleep(330);
  assert.equal((await state(PIN)).code, 429, 'still closed after the first 30 s');

  // When that is over the right PIN works again; nothing was lost, and the device that knew it is forgiven.
  await sleep(Math.max(0, second + 630 - Date.now()));
  assert.equal((await state(PIN)).code, 200);
  assert.equal((await state(PIN)).json().pending, 0);
  for (let i = 0; i < 4; i++) assert.equal((await state('30000' + i)).code, 401);
  assert.equal((await state('300004')).json().retryAfterS, 30);

  // A new PIN from the home screen: what was guessed at the old one is history. The same PIN again changes nothing.
  assert.equal((await run.local('POST', 'state', { pin: PIN })).code, 200);
  assert.equal((await state(PIN)).code, 429);
  assert.equal((await run.local('POST', 'state', { pin: '777777' })).code, 200);
  assert.equal((await state(PIN)).code, 401);
  assert.equal((await state('777777')).code, 200);
  // Something that is not a PIN leaves the PIN alone.
  for (const bad of ['', '12', null, {}, 'a b c d', '1'.repeat(40)]) assert.equal((await run.local('POST', 'state', { pin: bad })).code, 200);
  assert.equal((await state('777777')).code, 200);
});

test('wrong PINs: the wait is the whole lock, also when the clock moves on while the request is answered', async (t) => {
  const run = await start(t, { speed: 100 });
  await run.publish();
  const real = Date.now;
  let ms = real();
  t.after(() => { Date.now = real; });
  Date.now = () => ++ms;   // every look at the clock is a millisecond later
  let last;
  for (let i = 0; i < 5; i++) last = await run.call('GET', '/api/state?pin=00000' + i);
  Date.now = real;
  assert.equal(last.code, 429);
  assert.equal(last.json().retryAfterS, 30);
});

test('wrong PINs from many addresses: twenty in all close the PIN routes for everybody; /status?pin= counts too', async (t) => {
  const run = await start(t, { speed: 100 });
  await run.publish();
  let n = 0;
  const guess = (from, url = '/api/state') => run.call('GET', url + '?pin=' + (300000 + n++), undefined, { from });
  // Four each from five devices: none of them is locked by itself.
  for (const from of ['127.0.0.2', '127.0.0.3', '127.0.0.4', '127.0.0.5']) {
    for (let i = 0; i < 4; i++) assert.equal((await guess(from, i % 2 ? '/status' : '/api/state')).code, 401, from);
  }
  for (let i = 0; i < 3; i++) assert.equal((await guess('127.0.0.6')).code, 401);
  const last = await guess('127.0.0.6');
  assert.equal(last.code, 429);
  assert.equal(last.json().retryAfterS, 30);
  // A device that never guessed, and has the right PIN, waits too.
  assert.equal((await run.call('GET', '/api/state?pin=' + PIN, undefined, { from: '127.0.0.9' })).code, 429);
  const log = run.service._status().log.filter((l) => /sai mã PIN/.test(l));
  assert.deepEqual(log.map((l) => l.replace(/^\S+ /, '')), ['sai mã PIN 20 lần (mọi máy): khóa cài đặt bằng điện thoại 30 giây']);
  await sleep(330);
  assert.equal((await run.call('GET', '/api/state?pin=' + PIN, undefined, { from: '127.0.0.9' })).code, 200);

  // At this rate the 900,000 PINs take years, not minutes: after the fifth lock in a row every 20 guesses cost 16 minutes.
  const src = SOURCE;
  assert.match(src, /LOCK_MS = t\(30000\), LOCK_MAX_MS = t\(3600000\)/);
});

test('a service that was just (re)started says "not ready", not "wrong PIN", and counts nothing', async (t) => {
  const run = await start(t);
  for (let i = 0; i < 30; i++) {
    const r = await run.call('GET', '/api/state?pin=' + PIN);
    assert.equal(r.code, 503);
    assert.equal(r.json().notReady, true);
    assert.match(r.json().error, /^TV chưa sẵn sàng\./);
  }
  assert.equal((await run.call('GET', '/status')).json().setupReady, false);
  // The home screen's next look at the inbox tells it that this service has nothing: it publishes again.
  run.tell({ token: [TOKEN] }, HOME);
  assert.equal((await run.local('GET', 'inbox')).json().ready, false);
  await run.publish();
  assert.equal((await run.local('GET', 'inbox')).json().ready, true);
  assert.equal((await run.call('GET', '/api/state?pin=' + PIN)).code, 200);
});

// ---- what a PIN holder can send ----------------------------------------------------------------------------------

test('no body a PIN holder sends ends the service; only real base64 pictures are queued', async (t) => {
  const run = await start(t);
  await run.publish();
  const post = (name, body, type) => run.call('POST', '/api/' + name + '?pin=' + PIN, body, { type: type || 'application/json' });
  // These two used to throw outside every try and take the whole service down.
  assert.equal((await post('photo', 'null')).code, 400);
  assert.equal((await post('photo', '{"data":{"toString":1}}')).code, 400);
  for (const body of ['[]', '7', '"text"', 'true', '{"data":["data:image/png;base64,x"]}', '{"data":null}', '{"data":7}', '{oops',
    '{"data":"data:image/jpeg;base64,@@@not base64@@@"}', '{"data":"data:image/jpeg;base64,"}', '{"data":"data:image/jpeg;base64,AAAAA"}',
    '{"data":"data:image/jpeg;base64,AA=A"}', '{"data":"data:image/jpeg;base64,AAAA===="}', '{"data":"data:image/svg+xml;base64,AAAA"}',
    '{"data":"data:text/html;base64,AAAA"}', '{"data":" data:image/jpeg;base64,AAAA"}', '{"data":"data:image/jpeg;base64,AAAA\\n"}']) {
    assert.equal((await post('photo', body)).code, 400, body);
  }
  for (const body of ['null', '[]', '7', '"text"', '{oops']) {
    assert.equal((await post('profile', body)).code, 400, 'profile ' + body);
    assert.equal((await post('clear-photos', body)).code, 400, 'clear-photos ' + body);
  }
  assert.equal((await post('nothing', '{}')).code, 400);
  assert.equal((await run.call('GET', '/api/state?pin=' + PIN)).json().pending, 0, 'none of it was queued');

  for (const data of ['data:image/jpeg;base64,AAAA', 'data:image/png;base64,iVBORw0KGgo=', 'data:image/webp;base64,UklGRg==', 'data:image/jpeg;base64,/9j/4AA+']) {
    assert.equal((await post('photo', JSON.stringify({ data }))).code, 200, data);
  }
  assert.equal((await run.call('POST', '/api/clear-photos?pin=' + PIN, undefined, { headers: { 'Content-Type': 'application/json' } })).code, 200, 'no body at all is "no data"');
  assert.equal((await run.call('GET', '/api/state?pin=' + PIN)).json().pending, 5);
  // A body over the limit is refused, and the service goes on.
  const big = await post('photo', JSON.stringify(photo(6 * 1048576))).catch((e) => ({ code: e.code }));   // (the service may hang up mid-upload)
  assert.ok(big.code === 413 || big.code === 'ECONNRESET' || big.code === 'EPIPE', String(big.code));
  assert.equal((await run.call('GET', '/status')).code, 200);
});

test('a full inbox says so instead of dropping what it said "ok" to; room comes back when the home screen has taken some', async (t) => {
  const run = await start(t);
  await run.publish();
  const send = (name, body) => run.call('POST', '/api/' + name + '?pin=' + PIN, body);
  for (let i = 0; i < 40; i++) assert.equal((await send('photo', photo(8, 'ABCDEFGH'[i % 8]))).code, 200, 'photo ' + i);
  const full = await send('photo', photo());
  assert.equal(full.code, 503);
  assert.deepEqual(full.json(), { error: 'TV chưa nhận kịp những gì đã gửi. Mở màn hình chính trên TV rồi thử lại.', full: true, pending: 40 });
  assert.equal(full.headers['retry-after'], '20');
  // A profile save and "delete the photos" are small: a few still fit, so that a save is not lost behind photos.
  for (let i = 0; i < 8; i++) assert.equal((await send(i % 2 ? 'profile' : 'clear-photos', { location: { name: 'Nơi ' + i } })).code, 200);
  assert.equal((await send('profile', { location: { name: 'Nơi 9' } })).code, 503);

  // Everything that was answered "ok" is there, in the order it came.
  let box = (await run.local('GET', 'inbox')).json();
  assert.equal(box.items.length, 48);
  assert.equal(box.more, false);
  assert.deepEqual(box.items.slice(0, 3).map((i) => i.data), [photo(8, 'A').data, photo(8, 'B').data, photo(8, 'C').data]);
  assert.deepEqual(box.items.slice(40, 42).map((i) => i.type), ['clearPhotos', 'profile']);

  // The home screen has stored the first ten: those go, the rest stays, and ten more photos fit.
  assert.equal((await run.local('POST', 'ack', { upto: box.items[9].seq })).json().pending, 38);
  box = (await run.local('GET', 'inbox')).json();
  assert.equal(box.items[0].data, photo(8, 'C').data);
  assert.equal((await send('photo', photo())).code, 200);
  assert.equal((await send('photo', photo())).code, 200);
  assert.equal((await send('photo', photo())).code, 503);
  // An ack for something that was already taken, or that makes no sense, takes nothing.
  for (const upto of [0, -5, 'all', null]) assert.equal((await run.local('POST', 'ack', { upto })).json().pending, 40);
  assert.equal((await run.local('POST', 'ack', { upto: 1e9 })).json().pending, 0);
});

test('the inbox is bounded in bytes as well, and is handed over a few megabytes at a time', async (t) => {
  const run = await start(t);
  await run.publish();
  const send = (chars, fill) => run.call('POST', '/api/photo?pin=' + PIN, photo(chars, fill));
  const MB = 1048576;
  // 24 MB may wait: four pictures of 5.5 MB fit, the fifth does not (and is not lost: the phone is told).
  for (const fill of ['A', 'B', 'C', 'D']) assert.equal((await send(5.5 * MB, fill)).code, 200);
  assert.equal((await send(5.5 * MB, 'E')).code, 503);
  assert.equal((await send(1.5 * MB, 'F')).code, 200);
  assert.equal((await send(1.5 * MB, 'G')).code, 503);

  // One answer carries 4 MB at most, and always at least one item.
  const taken = [];
  for (let i = 0; i < 10; i++) {
    const box = (await run.local('GET', 'inbox')).json();
    if (!box.items.length) break;
    taken.push({ fills: box.items.map((it) => it.data[JPEG.length]).join(''), more: box.more });
    await run.local('POST', 'ack', { upto: box.upto });
  }
  assert.deepEqual(taken, [{ fills: 'A', more: true }, { fills: 'B', more: true }, { fills: 'C', more: true }, { fills: 'D', more: true }, { fills: 'F', more: false }]);

  // Small ones travel together.
  for (const fill of ['A', 'B', 'C']) assert.equal((await send(1.5 * MB, fill)).code, 200);
  let box = (await run.local('GET', 'inbox')).json();
  assert.deepEqual([box.items.length, box.more], [2, true]);
  await run.local('POST', 'ack', { upto: box.upto });
  box = (await run.local('GET', 'inbox')).json();
  assert.deepEqual([box.items.length, box.more], [1, false]);
  // One picture alone may be as large as a request may be, even into an empty inbox that is "too small" for it.
  await run.local('POST', 'ack', { upto: box.upto });
  assert.equal((await send(5.9 * MB, 'Z')).code, 200);
});

test('arrivals: the home screen hears at once that a phone sends, that it is through, and that the inbox is empty again', async (t) => {
  const run = await start(t);
  await run.publish();
  likeNode4(run);
  const began = Date.now();
  const listen = (seen) => run.call('GET', '/api/local/arrivals?seen=' + seen + '&k=' + TOKEN);
  assert.equal((await run.call('GET', '/api/local/arrivals?seen=')).code, 403);
  const calm = (await listen('')).json();                                      // the first question: how things are
  assert.deepEqual([calm.receiving, calm.waiting, calm.last], [0, 0, 0]);

  // Nothing new: the question stays open until a phone begins, long before its photo is there.
  let heard = null;
  const waiting = listen(calm.n).then((r) => (heard = r.json()));
  await sleep(60);
  assert.equal(heard, null);
  const body = JSON.stringify(photo());
  const upload = http.request({ host: '127.0.0.1', port: run.port, path: '/api/photo?pin=' + PIN, method: 'POST', agent: false,
    headers: { 'Content-Type': 'application/json', 'Content-Length': body.length } });
  const sent = new Promise((resolve) => upload.on('response', (res) => { res.resume(); resolve(res.statusCode); }));
  upload.write(body.slice(0, 9));
  await waiting;
  assert.deepEqual([heard.receiving, heard.waiting, heard.last], [1, 0, 0]);
  const next = listen(heard.n);
  upload.end(body.slice(9));
  assert.equal(await sent, 200);
  const through = (await next).json();
  assert.deepEqual([through.receiving, through.waiting, through.last], [0, 1, 1], 'one change: never "nothing on its way" in between');

  const empty = listen(through.n);
  await run.local('POST', 'ack', { upto: 1 });
  assert.deepEqual([(await empty).json().waiting, (await listen('')).json().last], [0, 1]);
  // At once: a phone that is through is not waited for as a silent one (10 s), nor is the news kept until the question
  // is answered anyhow (25 s).
  assert.ok(Date.now() - began < 5000, 'after ' + (Date.now() - began) + ' ms');

  // A wrong PIN is nobody's sending; a second question ends the first one.
  const first = listen((await listen('')).json().n);
  assert.equal((await run.call('POST', '/api/profile?pin=000000', {})).code, 401);
  await sleep(30);
  const second = await listen('');
  assert.deepEqual((await first).json(), second.json());
});

/**
 * The TV's Node 4 gives a request only 'end' when it is complete, and only 'aborted' and 'close' when its phone is gone.
 * Later ones give it 'close' and 'error' as well, which would hide that the service misses the one it should act on.
 */
function likeNode4(run) {
  run.service._server.prependListener('request', (req) => {
    const emit = req.emit;
    req.emit = function (name) { return name === 'error' || (name === 'close' && req.complete) ? true : emit.apply(this, arguments); };
  });
}

/** A profile of 100 bytes whose phone has sent the first one, and the home screen's question about it. */
function halfway(run) {
  const listen = async (seen) => (await run.call('GET', '/api/local/arrivals?seen=' + seen + '&k=' + TOKEN)).json();
  const begin = () => {
    const req = http.request({ host: '127.0.0.1', port: run.port, path: '/api/profile?pin=' + PIN, method: 'POST', agent: false,
      headers: { 'Content-Type': 'application/json', 'Content-Length': 100 } });
    req.on('error', () => {});
    req.write('{');
    return req;
  };
  return { listen, begin };
}

test('arrivals: a phone that goes away halfway is off the screen at once, not after the ten seconds of a silent one', async (t) => {
  const run = await start(t);
  await run.publish();
  likeNode4(run);
  const { listen, begin } = halfway(run);
  const before = (await listen('')).n, req = begin();
  const on = await listen(before);
  assert.equal(on.receiving, 1);
  const left = Date.now();
  req.destroy();
  const off = await listen(on.n);
  assert.deepEqual([off.receiving, off.waiting], [0, 0]);
  assert.ok(Date.now() - left < 5000, 'told by the connection, after ' + (Date.now() - left) + ' ms');
});

test('arrivals: a slow phone is on its way for as long as it sends, however long that is', async (t) => {
  const run = await start(t, { speed: 20 });                                   // silent for 500 ms; answered after 1250
  await run.publish();
  const { listen, begin } = halfway(run);
  const before = (await listen('')).n, req = begin();
  const on = await listen(before);
  for (let i = 0; i < 9; i++) { await sleep(100); req.write(' '); }            // 900 ms, never silent for more than 100
  assert.deepEqual(await listen(''), on, 'still coming in, and nothing else happened');
  req.end('"birthdays":[]' + ' '.repeat(75) + '}');
  assert.deepEqual([(await listen(on.n)).receiving, (await listen('')).waiting], [0, 1]);
});

test('arrivals: the home screen hears at once when the TV is at its limit, and when that is over', async (t) => {
  const proc = fs.mkdtempSync(path.join(os.tmpdir(), 'ef-busy-')), now = { cpu: 95 }, ran = { busy: 5000, idle: 90000 };
  const write = () => {
    ran.busy += now.cpu;
    ran.idle += 100 - now.cpu;
    // In one step (rename): the service must not read half a file.
    fs.writeFileSync(path.join(proc, 'new'), 'cpu  ' + [ran.busy, 0, 0, ran.idle, 0, 0, 0, 0, 0, 0].join(' ') + '\n');
    fs.renameSync(path.join(proc, 'new'), path.join(proc, 'stat'));
  };
  write();
  fs.copyFileSync(path.join(IDLE, 'meminfo'), path.join(proc, 'meminfo'));
  const writing = setInterval(write, 5);
  t.after(() => { clearInterval(writing); fs.rmSync(proc, { recursive: true, force: true }); });
  const run = await start(t, { speed: 20, proc });
  await run.publish();
  const { listen } = halfway(run);
  const first = await listen('&start=1');
  const busy = first.cpu ? first : await listen(first.n);
  assert.ok(busy.cpu >= 90, 'at its limit: ' + busy.cpu);
  assert.deepEqual([busy.receiving, busy.waiting], [0, 0]);
  const over = listen(busy.n);
  now.cpu = 5;
  const calm = await over;
  assert.equal(calm.cpu, 0);
  assert.ok(calm.n > busy.n, 'told, not only answered because the time was up');
  const s = (await run.call('GET', '/status')).json().cpuHigh;                 // without the PIN: no app is named in it
  assert.equal(s.now, null);
  assert.deepEqual(Object.keys(s.last[0]), ['at', 'seconds', 'percent', 'starting']);
  assert.equal(s.last[0].starting, true);
});

test('arrivals: a phone that falls silent is not waited for, but is heard of again when the rest does come', async (t) => {
  const run = await start(t, { speed: 100 });                                  // silent for 100 ms, answered after 250
  await run.publish();
  const { listen, begin } = halfway(run);
  const before = (await listen('')).n, req = begin();
  const on = await listen(before);
  assert.equal(on.receiving, 1);
  const off = await listen(on.n);
  assert.deepEqual([off.receiving, off.waiting], [0, 0]);
  const answered = new Promise((resolve) => req.on('response', (res) => { res.resume(); resolve(res.statusCode); }));
  req.end('"birthdays":[]' + ' '.repeat(84) + '}');
  assert.equal(await answered, 200);
  const late = await listen(off.n);
  assert.deepEqual([late.receiving, late.waiting, late.last], [0, 1, 1]);
  assert.notEqual(late.n, off.n, 'news: with the same number the home screen would take it for "nothing happened"');
  // Without news there is an answer all the same.
  assert.equal((await listen(late.n)).n, late.n);
});

test('an ack for an earlier start of the service drops nothing', async (t) => {
  const run = await start(t);
  await run.publish();
  assert.equal((await run.call('POST', '/api/photo?pin=' + PIN, photo())).code, 200);
  const box = (await run.local('GET', 'inbox')).json();
  assert.equal((await run.local('POST', 'ack', { upto: box.upto, run: box.run - 60000 })).json().pending, 1);
  assert.equal((await run.local('POST', 'ack', { upto: box.upto, run: box.run })).json().pending, 0);
});

test('what is not a photo may be 64 KB at most, so that a pile of it still fits one answer', async (t) => {
  const run = await start(t);
  await run.publish();
  const birthdays = Array.from({ length: 30 }, () => ({ name: 'ễ'.repeat(40), day: 1, month: 1, lunar: true }));
  assert.equal((await run.call('POST', '/api/profile?pin=' + PIN, { location: { name: 'Huế' }, birthdays })).code, 200);
  const big = await run.call('POST', '/api/profile?pin=' + PIN, { location: { name: 'A'.repeat(70000) } }).then((r) => r.code, () => 'cut off');
  assert.ok(big === 413 || big === 'cut off', String(big));
  assert.equal((await run.local('GET', 'inbox')).json().items.length, 1);
});

// ---- themes of the family's own ------------------------------------------------------------------------------------

test('a theme and its deletion are queued for the home screen; what is plainly none, or too large, is refused', async (t) => {
  const run = await start(t);
  await run.publish();
  const post = (what, body) => run.call('POST', '/api/' + what + '?pin=' + PIN, body).then((r) => r.code, () => 'cut off');
  const theme = { id: 'own-abc1', name: 'Biển', base: 'picture', colors: { ink: '#001122' }, picture: JPEG + 'A'.repeat(120000) };
  assert.equal(await post('theme', theme), 200);
  assert.equal(await post('theme', { id: 'own-abc2', name: 'Rừng', base: 'aero' }), 200);
  assert.equal(await post('drop-theme', { id: 'own-abc2' }), 200);
  for (const change of [{ id: undefined }, { id: 'classic' }, { id: 'own-A' }, { id: ['own-abc1'] }, { base: 7 }, { picture: 'https://example.com/a.jpg' },
    { picture: 'data:image/svg+xml;base64,AAAA' }, { picture: null }]) assert.equal(await post('theme', Object.assign({}, theme, change)), 400, JSON.stringify(change));
  for (const body of ['null', '[]', '7', '{oops', '{}', '{"id":"aero"}', '{"id":{"toString":1}}']) assert.equal(await post('drop-theme', body), 400, body);
  const big = await post('theme', Object.assign({}, theme, { picture: JPEG + 'A'.repeat(200000) }));
  assert.ok(big === 413 || big === 'cut off', String(big));
  assert.equal((await run.call('POST', '/api/theme?pin=000000', theme)).code, 401);

  const items = (await run.local('GET', 'inbox')).json().items;
  assert.deepEqual(items.map((it) => [it.type, it.id || it.data.id]), [['theme', 'own-abc1'], ['theme', 'own-abc2'], ['dropTheme', 'own-abc2']]);
  assert.deepEqual(items[0].data, theme);
});

test('a backup may hold four themes with their pictures', async (t) => {
  const run = await start(t);
  await run.publish();
  const themes = [1, 2, 3, 4].map((n) => ({ id: 'own-' + n, name: 'Đá ' + n, base: 'picture', picture: JPEG + 'A'.repeat(140000) }));
  assert.equal((await run.call('POST', '/api/restore?pin=' + PIN, { settings: {}, themes })).code, 200);
  assert.equal((await run.local('GET', 'inbox')).json().items[0].data.themes.length, 4);
});

// ---- /status -----------------------------------------------------------------------------------------------------

test('/status names no app without the PIN: what the family watches is not for everybody on the Wi-Fi', async (t) => {
  const run = await start(t);
  await run.publish();
  run.tell({ apps: ['3201907018807', 'org.example.youtube'], closeAfter: ['5'], token: [TOKEN], launched: ['3201907018807', 'org.tizen.netflix-app'] }, HOME);

  const open = await run.call('GET', '/status');
  assert.equal(open.code, 200);
  assert.doesNotMatch(open.text, /netflix|3201907018807|youtube/i);
  const s = open.json();
  assert.equal(s.full, false);
  assert.match(s.watching, /pin=/);
  assert.equal(s.watchingSeen, false);
  assert.equal(s.knownApps, 2);
  assert.ok(s.log.some((l) => /^\d\d:\d\d:\d\d màn hình chính vừa mở app$/.test(l)), s.log.join('\n'));
  assert.doesNotMatch(open.text, new RegExp(TOKEN + '|' + PIN), 'neither the token nor the PIN');

  const full = (await run.call('GET', '/status?pin=' + PIN)).json();
  assert.equal(full.full, true);
  assert.deepEqual(full.watching, ['3201907018807', 'org.tizen.netflix-app']);
  assert.ok(full.log.some((l) => /màn hình chính vừa mở org\.tizen\.netflix-app$/.test(l)));
  assert.deepEqual(full.log.map((l) => l.slice(0, 8)), s.log.map((l) => l.slice(0, 8)), 'the same lines, with and without names');
  assert.doesNotMatch(JSON.stringify(full), new RegExp(TOKEN + '|' + PIN));
  assert.equal((await run.call('GET', '/status?pin=000000')).code, 401);
  assert.equal((await run.call('GET', '/status?pin=')).code, 401);
});

test('/status says what became of what phones sent: the last that was stored, and what was not, with the reason', async (t) => {
  const run = await start(t);
  await run.publish();
  const received = async () => (await run.call('GET', '/status')).json().received;    // no PIN needed: no names in it
  const ack = (report) => run.local('POST', 'ack', { upto: 0, report });
  assert.deepEqual(await received(), { last: null, lost: [] });

  await ack({ stored: 'sinh nhật, 3 ảnh', lost: [] });
  const first = await received();
  assert.equal(first.last.stored, 'sinh nhật, 3 ảnh');
  assert.ok(Math.abs(Date.parse(first.last.at) - Date.now()) < 5000, first.last.at);
  assert.deepEqual(first.lost, []);

  // Nothing stored: the last that was stays. Every loss is a line in the log too.
  await ack({ stored: '', lost: [{ what: '5 ảnh', why: 'TV hết chỗ (QuotaExceededError)' }, { what: 'chủ đề', why: 'đã đủ 4 chủ đề riêng' }] });
  const second = await received();
  assert.deepEqual(second.last, first.last);
  assert.deepEqual(second.lost.map((l) => [l.what, l.why]), [['5 ảnh', 'TV hết chỗ (QuotaExceededError)'], ['chủ đề', 'đã đủ 4 chủ đề riêng']]);
  assert.ok(Math.abs(Date.parse(second.lost[0].at) - Date.now()) < 5000);
  const log = (await run.call('GET', '/status')).json().log;
  assert.match(log[log.length - 2], /^\d\d:\d\d:\d\d điện thoại gửi: TV không lưu được 5 ảnh \(TV hết chỗ \(QuotaExceededError\)\)$/);

  // The ten newest are kept; an ack without a report, or with something else, changes nothing.
  for (let i = 1; i <= 9; i++) await ack({ stored: '', lost: [{ what: i + ' ảnh', why: 'x' }] });
  const many = await received();
  assert.deepEqual([many.lost.length, many.lost[0].what, many.lost[9].what], [10, 'chủ đề', '9 ảnh']);
  for (const odd of [undefined, null, 7, 'x', [], {}, { stored: 7, lost: 'x' }, { stored: {}, lost: [null, 7, {}, { what: 7 }] }]) {
    assert.equal((await ack(odd)).code, 200, JSON.stringify(odd));
  }
  assert.deepEqual(await received(), many);
  await ack({ stored: 'x'.repeat(5000), lost: [] });
  assert.equal((await received()).last.stored.length, 120);
  // Another device cannot write here.
  assert.equal((await run.call('POST', '/api/local/ack', { upto: 0, report: { stored: 'y' } })).code, 403);
});
