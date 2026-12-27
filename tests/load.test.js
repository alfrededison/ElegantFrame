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

/**
 * The service with everything it touches replaced. now: cpu (% busy), free (MemAvailable of 2000 MB, null: a kernel that
 * does not say), stat (text in the place of /proc/stat), front (the app on screen, '' for none). pass(s) lets that
 * many seconds go by, a tick each.
 */
function start() {
  const now = { cpu: 50, free: 1000, stat: null, front: '' };
  const clock = { at: Date.UTC(2026, 0, 10, 5) };
  const ran = { busy: 5000, idle: 90000 };
  let tick = null, asked = null;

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
    if (path === '/api/v2/') return { device: { PowerState: 'on' } };
    const id = decodeURIComponent(path.split('/').pop());
    if (id === HOME) return { id, name: 'ElegantFrame', running: true, visible: !now.front };
    return { id, name: id, running: now.front === id, visible: now.front === id };
  };
  const http = {
    createServer: () => ({ on() {}, listen() {} }),
    get(o, cb) {
      const on = {};
      cb({ statusCode: 200, on: (name, fn) => { on[name] = fn; } });
      on.data(JSON.stringify(answer(o.path)));
      on.end();
      return { on() {}, abort() {} };
    },
  };
  const tizen = { application: { launch() {}, getCurrentApplication: () => ({ getRequestedAppControl: () => asked }) } };
  const module = { exports: {} };
  vm.compileFunction(SOURCE, ['require', 'module', 'exports', 'tizen', 'process', 'Date', 'setInterval', 'setTimeout', 'clearTimeout'], { filename: SERVICE })(
    (name) => (name === 'http' ? http : name === 'fs' ? { readFileSync: (file) => files[file]() } : require(name)),
    module, module.exports, tizen, { env: {} }, FakeDate, (fn) => { tick = fn; return 1; }, () => 0, () => {});
  const service = module.exports;
  service.onStart();
  return {
    now, clock, load: () => service._status().load, log: () => service._status().log.map((l) => l.slice(9)),
    /** The user opens this app from the home screen; '' = goes back to it. */
    show(app) {
      now.front = app;
      if (!app) return;
      asked = { appControl: { data: [{ key: 'launched', value: [app] }, { key: 'apps', value: ['YouTube', 'Netflix'] }] } };
      service.onRequest();
    },
    pass(seconds) {
      for (let i = 0; i < seconds; i++) {
        clock.at += 1000;
        ran.busy += now.cpu;
        ran.idle += 100 - now.cpu;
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
