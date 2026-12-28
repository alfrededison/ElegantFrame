'use strict';
// How busy the TV is (measure and loadOf in the watch service), minute by minute, with a clock, a /proc and a TV of
// the test's own: nothing here waits. tests/watch.test.js has the same on a running clock and over HTTP.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const SERVICE = require.resolve('../app/service/watch.js');
const SOURCE = fs.readFileSync(SERVICE, 'utf8');
const HOME = 'ElegantFrm.Home';
const TOKEN = '0123456789abcdef0123456789abcdef';

/**
 * The service with everything it touches replaced. now: cpu (% busy), free (MemAvailable of 2000 MB, null: a kernel that
 * does not say), stat (text in the place of /proc/stat), front (the app on screen, '' for none), mute (the TV answers no
 * question about an app), power (PowerState). pass(s, every) lets that many seconds go by, a tick each (every: only one in so many seconds).
 * asked: the ids the service asked the TV about. launched: how often it brought the home screen up.
 */
function start(device) {
  const now = { cpu: 50, free: 1000, stat: null, front: '', mute: false, power: 'on' };
  const clock = { at: Date.UTC(2026, 0, 10, 5) };
  const ran = { busy: 5000, idle: 90000 };
  const asked = [], launched = [];
  let tick = null, request = null, handle = null;

  class FakeDate extends Date {
    constructor(...a) { super(...(a.length ? a : [clock.at])); }
    static now() { return clock.at; }
  }
  const files = {
    '/proc/uptime': () => '86400.5 1.0',
    '/proc/stat': () => now.stat || 'cpu  ' + [ran.busy, 0, 0, ran.idle, 0, 0, 0, 0, 0, 0].join(' ') + '\ncpu0 1 2 3\n',
    '/proc/meminfo': () => 'MemTotal:  2048000 kB\nMemFree:  10240 kB\n' + (now.free === null ? '' : 'MemAvailable:  ' + now.free * 1024 + ' kB\n'),
  };
  // The TV's REST API, answering at once.
  const answer = (path) => {
    if (path === '/api/v2/') return { device: Object.assign({ PowerState: now.power }, device) };
    const id = decodeURIComponent(path.split('/').pop());
    asked.push(id);
    if (now.mute) return null;
    if (id === HOME) return { id, name: 'ElegantFrame', running: true, visible: !now.front };
    return { id, name: id, running: now.front === id, visible: now.front === id };
  };
  const http = {
    request: () => ({ on() {}, end() {}, abort() {}, setTimeout() {} }),   // the Art Mode channel: no answer
    createServer: (fn) => { handle = fn; return { on() {}, listen() {} }; },
    get(o, cb) {
      const on = {};
      cb({ statusCode: 200, on: (name, fn) => { on[name] = fn; } });
      on.data(JSON.stringify(answer(o.path)));
      on.end();
      return { on() {}, abort() {} };
    },
  };
  const tizen = { application: { launch(id) { launched.push(id); }, getCurrentApplication: () => ({ getRequestedAppControl: () => request }) } };
  const module = { exports: {} };
  vm.compileFunction(SOURCE, ['require', 'module', 'exports', 'tizen', 'process', 'Date', 'setInterval', 'setTimeout', 'clearTimeout'], { filename: SERVICE })(
    (name) => (name === 'http' ? http : name === 'fs' ? { readFileSync: (file) => files[file]() } : require(name)),
    module, module.exports, tizen, { env: {} }, FakeDate, (fn) => { tick = fn; return 1; }, () => 0, () => {});
  const service = module.exports;
  service.onStart();
  return {
    now, clock, asked, launched, load: () => service._status().load, log: () => service._status().log.map((l) => l.slice(9)),
    high: () => service._status().cpuHigh,
    /** The home screen has been loaded, and asks for the first time; the % it hears (0: the TV is not at its limit). */
    homeStarts() {
      request = { appControl: { data: [{ key: 'token', value: [TOKEN] }] }, callerAppId: HOME };
      service.onRequest();
      let text = '';
      handle({ url: '/api/local/arrivals?seen=&start=1&k=' + TOKEN, method: 'GET', headers: { host: '127.0.0.1:8702' }, socket: { remoteAddress: '127.0.0.1' }, connection: { remoteAddress: '127.0.0.1' }, on() {} },
        { setHeader() {}, writeHead() {}, end: (s) => { text = String(s); } });
      return JSON.parse(text).cpu;
    },
    /** The user opens this app from the home screen; '' = goes back to it. free: with "return to this screen" and the
     *  closing of background apps switched off, so that nothing but the measuring asks about it. */
    show(app, free) {
      now.front = app;
      if (!app) return;
      const data = [{ key: 'launched', value: [app] }, { key: 'apps', value: ['YouTube', 'Netflix'] }];
      request = { appControl: { data: free ? data.concat({ key: 'returnHome', value: ['0'] }, { key: 'stop', value: ['1'] }, { key: 'closeAfter', value: ['0'] }) : data } };
      service.onRequest();
    },
    pass(seconds, every = 1) {
      for (let i = 0; i < seconds; i += every) {
        clock.at += 1000 * every;
        ran.busy += now.cpu * every;
        ran.idle += (100 - now.cpu) * every;
        tick();
      }
    },
  };
}

test('load: the last 5 seconds now, the heaviest minute of the hour for later', () => {
  const s = start();
  s.pass(1);
  assert.deepEqual(s.load(), { cpu: null, ram: { percent: 50, usedMb: 1000, totalMb: 2000 }, cpuPeak: null, ramPeak: null });
  s.pass(5);
  assert.equal(s.load().cpu, 50);
  assert.equal(s.load().cpuPeak, null, 'a few seconds are not a minute');
  s.pass(54);

  Object.assign(s.now, { cpu: 95, free: 160 });
  s.show('YouTube');
  s.pass(60);
  Object.assign(s.now, { cpu: 10, free: 1200 });
  s.show('');
  s.pass(20 * 60);
  const l = s.load();
  assert.equal(l.cpu, 10);
  assert.equal(l.ram.percent, 40);
  assert.deepEqual([l.cpuPeak.app, l.ramPeak.app], ['YouTube', 'YouTube']);
  assert.ok(l.cpuPeak.percent >= 85 && l.ramPeak.percent >= 85, JSON.stringify(l));
  assert.equal(l.cpuPeak.agoMin, 21);

  s.pass(45 * 60);                                   // more than an hour ago: nobody remembers
  assert.deepEqual([s.load().cpuPeak.app, s.load().cpuPeak.percent], [null, 10]);
});

test('load: a minute belongs to the app that was in front for most of it, not to the last one', () => {
  // 50 s of YouTube, then Netflix.
  const s = start();
  s.now.cpu = 90;
  s.show('YouTube');
  s.pass(50);
  s.show('Netflix');
  s.pass(10);
  assert.equal(s.load().cpuPeak.app, 'YouTube');
  assert.equal(s.load().ramPeak.app, 'YouTube');

  // An app closed after a few seconds; what kept the TV busy for the rest of the minute was not it.
  const left = start();
  left.now.cpu = 90;
  left.show('Netflix');
  left.pass(10);
  left.show('');
  left.pass(45);
  assert.equal(left.load().cpuPeak.percent, 90);
  assert.equal(left.load().cpuPeak.app, null);
});

test('load: a TV so busy that the service has to wait: the wait counts, for all of its length', () => {
  for (const every of [4, 10, 20, 45]) {
    const s = start();
    s.now.cpu = 10;
    s.pass(300);
    s.show('YouTube');
    Object.assign(s.now, { cpu: 100, free: 100 });
    s.pass(180, every);
    const l = s.load(), what = 'a turn every ' + every + ' s: ' + JSON.stringify(l);
    assert.equal(l.cpu, 100, what);
    assert.ok(l.cpuPeak.percent >= 95 && l.ramPeak.percent === 95, what);
    assert.equal(l.cpuPeak.app, 'YouTube', what);
  }

  // One long wait, however it falls on the minutes: the calm after it is another minute's.
  for (let before = 60; before < 75; before++) {
    const s = start();
    s.now.cpu = 10;
    s.pass(before);
    s.now.cpu = 100;
    s.pass(55, 55);
    s.now.cpu = 10;
    s.pass(180);
    const { percent, agoMin } = s.load().cpuPeak;
    assert.ok(percent >= 85, before + ' s before it: ' + percent);
    assert.equal(agoMin, 4, before + ' s before it');
  }

  // One wait in between: neither lost nor taken for the whole minute.
  const s = start();
  s.now.cpu = 10;
  s.pass(61);
  s.now.cpu = 100;
  s.pass(30, 30);
  s.now.cpu = 10;
  s.pass(29);
  const { percent } = s.load().cpuPeak;
  assert.ok(percent >= 45 && percent <= 65, 'half of the minute at 100%: ' + percent);
});

test('load: a service that was paused for long starts anew: its hours of sleep are no reading', () => {
  const s = start();
  s.now.cpu = 10;
  s.pass(60);
  s.now.cpu = 100;
  s.pass(600, 600);
  assert.equal(s.load().cpu, null);
  s.now.cpu = 10;
  s.pass(60);
  assert.deepEqual([s.load().cpu, s.load().cpuPeak.percent], [10, 10]);
});

test('load: with "return to this screen" off the app is named all the same, and still left alone', () => {
  const s = start();
  s.now.cpu = 90;
  s.show('YouTube', true);
  s.pass(120);
  assert.deepEqual([s.load().cpuPeak.app, s.load().ramPeak.app], ['YouTube', 'YouTube']);
  assert.equal(s.asked.filter((id) => id === 'YouTube').length, 25, 'asked once with each read');   // after 1 s, 3 s, and every 5 s from there

  // A TV too busy to answer: the app is taken to be where it was.
  s.now.cpu = 100;
  s.now.mute = true;
  s.pass(120);
  assert.deepEqual([s.load().cpuPeak.percent, s.load().cpuPeak.app], [100, 'YouTube']);
  s.now.mute = false;

  // Left: it is not named for what comes after, soon not asked about any more, and nothing brings the home screen up.
  s.now.front = 'Zalo';
  s.pass(80);
  s.asked.length = 0;
  s.pass(61 * 60);
  assert.equal(s.load().cpuPeak.app, null);
  assert.deepEqual(s.asked.filter((id) => id === 'YouTube' || id === HOME), []);
  assert.deepEqual(s.launched, []);
});

test('load: a TV that is slow to open an app: the wait belongs to that app, though its name comes later', () => {
  for (const free of [false, true]) {
    const s = start(), what = free ? 'left alone' : 'watched';
    s.now.cpu = 10;
    s.pass(60);
    s.show('Netflix', free);
    Object.assign(s.now, { cpu: 100, mute: true });
    s.pass(40, 20);                                  // nothing gets a turn, and then no answer
    assert.equal(s.load().cpuPeak.app, null, what + ': no name yet');
    s.now.mute = false;
    s.pass(15);
    assert.equal(s.load().cpuPeak.app, 'Netflix', what);
    assert.ok(s.load().cpuPeak.percent >= 90, what);
  }

  // "Not on screen yet", then a long silence, or no turn for the service, and "not yet" once more: still the same launch.
  for (const free of [false, true]) {
    for (const stalled of [false, true]) {
      const s = start(), what = (free ? 'left alone' : 'watched') + (stalled ? ', no turn' : ', no answer');
      s.now.cpu = 10;
      s.pass(60);
      s.show('Netflix', free);
      Object.assign(s.now, { cpu: 100, front: 'Zalo' });
      s.pass(10);
      s.now.mute = !stalled;
      s.pass(55, stalled ? 55 : 1);
      s.now.mute = false;
      s.pass(5);
      Object.assign(s.now, { cpu: 10, front: 'Netflix' });
      s.pass(60);
      assert.equal(s.load().cpuPeak.app, 'Netflix', what);
      assert.ok(s.load().cpuPeak.percent >= 90, what);
    }
  }

  // An app that never came up is nobody, and stays so for those minutes when it is opened from elsewhere later on.
  for (const free of [false, true]) {
    const s = start(), what = free ? 'left alone' : 'watched';
    s.now.cpu = 90;
    s.show('Netflix', free);
    s.now.front = 'Zalo';
    s.pass(600);
    assert.deepEqual([s.load().cpuPeak.percent, s.load().cpuPeak.app], [90, null], what);
    s.now.cpu = 20;
    s.now.front = 'Netflix';
    s.pass(120);
    assert.deepEqual([s.load().cpuPeak.percent, s.load().cpuPeak.app], [90, null], what);
    if (free) continue;                              // (left alone: nobody asks about it any more)
    s.now.cpu = 95;
    s.pass(120);
    assert.deepEqual([s.load().cpuPeak.percent, s.load().cpuPeak.app], [95, 'Netflix'], what);
  }
});

test('load: a Frame asleep in between does not forget the app that was opened, nor name it for the time asleep', () => {
  const s = start({ FrameTVSupport: 'true' });
  s.now.cpu = 50;
  s.show('YouTube', true);
  s.pass(120);
  Object.assign(s.now, { power: 'standby', front: 'Art', cpu: 90 });
  s.pass(10);
  s.asked.length = 0;
  s.pass(600);
  assert.deepEqual([s.load().cpuPeak.percent, s.load().cpuPeak.app], [90, null]);
  assert.deepEqual(s.asked.filter((id) => id === 'YouTube'), [], 'left in peace');
  Object.assign(s.now, { power: 'on', front: 'YouTube', cpu: 95 });
  s.pass(180);
  assert.deepEqual([s.load().cpuPeak.percent, s.load().cpuPeak.app], [95, 'YouTube']);
  assert.deepEqual(s.launched, []);
});

test('load: a clock that is set back does not stop the measuring, nor leave minutes in the future', () => {
  const s = start();
  s.now.cpu = 90;
  s.show('YouTube');
  s.pass(120);
  s.clock.at -= 3600 * 1000;
  s.now.cpu = 20;
  s.show('');
  s.pass(10);
  assert.equal(s.load().cpu, 20);
  s.pass(50);
  const peak = s.load().cpuPeak;
  assert.ok(peak.agoMin >= 1 && peak.agoMin <= 2, 'agoMin ' + peak.agoMin);
  assert.ok(peak.percent < 50, 'the minutes from before are gone: ' + peak.percent);
});

test('load: a number the TV does not give is explained in the log, once', () => {
  const s = start();
  s.now.free = null;                                 // a kernel without MemAvailable
  s.now.stat = 'intr 1 2 3\n';
  s.pass(120);
  assert.deepEqual(s.load(), { cpu: null, ram: null, cpuPeak: null, ramPeak: null });
  assert.deepEqual(s.log().filter((l) => /\/proc/.test(l)), ['không đọc được /proc/stat: không như chờ đợi',
    'không đọc được /proc/meminfo: thiếu MemTotal hoặc MemAvailable']);
  s.now.free = 1000;                                 // and a TV that gives it after all is believed
  s.now.stat = null;
  s.pass(15);
  assert.deepEqual([s.load().cpu, s.load().ram.percent], [50, 50]);
});

// ---- at its limit: what the home screen says so on ----------------------------------------------------------------

test('load: the first number, which comes sooner than the others, is part of the history', () => {
  const s = start();
  s.now.cpu = 90;
  s.pass(23);                                          // numbers after 3, 8, 13, 18 and 23 s
  assert.equal(s.load().cpuPeak, null);
  s.pass(5);                                           // the sixth, enough for a peak (PEAK_READS)
  assert.deepEqual(s.load().cpuPeak, { percent: 90, agoMin: 1, app: null });
});

test('high: two reads in a row at 80 % or more, until two in a row are below 60 %', () => {
  const s = start();
  s.pass(8);                                           // reads after 1, 3 and 8 s
  s.now.cpu = 95;                                      // an app is opened: busy for a moment
  s.pass(5);
  s.now.cpu = 30;
  s.pass(5);
  assert.deepEqual(s.high(), { now: null, last: [] });

  s.now.cpu = 80;
  s.pass(5);
  assert.equal(s.high().now, null);
  s.now.cpu = 97;
  s.pass(5);
  assert.deepEqual([s.high().now.percent, s.high().now.starting], [97, false]);
  assert.equal(Date.parse(s.high().now.at), Math.floor(s.clock.at / 1000) * 1000);
  // Less than that, but not calm; and calm for one read only.
  for (const cpu of [70, 60, 59, 75, 40]) { s.now.cpu = cpu; s.pass(5); assert.ok(s.high().now, cpu + ' %'); }
  s.pass(5);
  assert.equal(s.high().now, null);
  assert.deepEqual(s.high().last.map((h) => [h.seconds, h.percent, h.starting]), [[30, 97, false]]);
});

test('high: while the home screen starts one read is enough, and the last one before it counts', () => {
  const s = start();
  s.now.cpu = 92;
  assert.equal(s.homeStarts(), 0, 'nothing read yet');
  s.pass(3);                                           // the first number is there after 3 s
  assert.deepEqual([s.high().now.percent, s.high().now.starting], [92, true]);
  s.now.cpu = 20;
  s.pass(5);
  assert.ok(s.high().now, 'over only after two calm reads, here too');
  s.pass(5);
  assert.equal(s.high().now, null);

  // The service was there already, and the TV was busy a moment ago.
  s.now.cpu = 88;
  s.pass(60);
  s.now.cpu = 10;
  s.pass(10);
  s.now.cpu = 85;
  s.pass(5);
  assert.equal(s.high().now, null);
  assert.equal(s.homeStarts(), 85);
  s.now.cpu = 10;
  s.pass(60);
  s.now.cpu = 99;                                      // a minute later it is like any other time
  s.pass(5);
  assert.equal(s.high().now, null);
  s.pass(5);
  assert.equal(s.high().now.starting, false);
});

test('high: a service that was paused does not know any more, and the pause is not part of it; ten are kept', () => {
  const s = start();
  s.now.cpu = 90;
  s.pass(23);
  assert.ok(s.high().now);
  const since = Date.parse(s.high().now.at);
  s.pass(1);
  const seen = s.clock.at;
  s.pass(7200, 7200);                                  // the TV was asleep for two hours
  assert.equal(s.high().now, null);
  assert.ok(s.high().last[0].seconds <= (seen - since) / 1000 + 1, s.high().last[0].seconds + ' s');
  for (let i = 1; i <= 12; i++) {
    s.now.cpu = 80 + i;
    s.pass(15);
    s.now.cpu = 5;
    s.pass(15);
  }
  assert.deepEqual(s.high().last.map((h) => h.percent), [83, 84, 85, 86, 87, 88, 89, 90, 91, 92]);

  // A TV that shows no numbers never says it.
  const none = start();
  none.now.stat = 'cpu x';
  none.pass(60);
  assert.equal(none.homeStarts(), 0);
  assert.deepEqual(none.high(), { now: null, last: [] });
});
