'use strict';
// The watch service against a stand-in TV: Samsung's REST API and, on the same port as on a real TV, the Art Mode
// channel (a WebSocket, with the server side of the handshake and framing written out below). Every test gets a
// service of its own, with its own stand-ins for tizen and process.env, so they can run side by side; the service
// runs SPEED times faster than on a TV, and tv(ms) turns a wait on the TV into test time.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const SERVICE = require.resolve('../app/service/watch.js');
const SOURCE = fs.readFileSync(SERVICE, 'utf8');
const PLATFORM = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'platform.js'), 'utf8');   // the page's side of the messages
const SIDE_BY_SIDE = { concurrency: true };
const HOME = 'ElegantFrm.Home';
const SPEED = 5;   // at 10 a busy computer (CI) misses the service's waits: 150 ms for an answer of the TV
const tv = (ms) => ms / SPEED;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'elegantframe-watch-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

async function until(check, what, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) return;
    if (Date.now() > end) assert.fail('waited ' + ms + ' ms for: ' + what);
    await sleep(5);
  }
}

// ---- the stand-in TV ------------------------------------------------------------------------------------------

function wsFrame(opcode, payload, fin = true) {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0, n]) : Buffer.from([0, 126, n >> 8, n & 255]);
  head[0] = (fin ? 0x80 : 0) | opcode;
  return Buffer.concat([head, payload]);
}
const wsText = (obj) => wsFrame(1, Buffer.from(JSON.stringify(obj)));
const d2d = (data) => wsText({ event: 'd2d_service_message', data: JSON.stringify(data), from: 'host' });

/**
 * frame: true | false | undefined (a TV that does not have the field) · power: what PowerState says ('broken': the
 * TV does not answer the question), with powerScript answering the next reads first · art: 'on' | 'off' | 'silent' (channel open, no answers) | 'closed' (no channel)
 * apps: id -> {running, visible}, or {broken: true} for an app the TV answers an error about; an id that is not
 * there gets the TV's "no such app" (404) · events: every request the service made, in order.
 */
async function fakeTv(opt = {}) {
  const set = {
    frame: opt.frame, power: opt.power || 'on', powerScript: [], art: opt.art || 'off', awkward: false, afterReply: null,
    apps: { [HOME]: { name: 'ElegantFrame', running: true, visible: false } },
    events: [], hook: null, sockets: new Set(), slow: 0, open: 0, peak: 0, deleted: [],
  };
  set.count = (type) => set.events.filter((e) => e.type === type).length;
  const event = (e) => { set.events.push(e); if (set.hook) set.hook(e); };   // hook: a test reacting to a request

  const server = http.createServer((req, res) => {
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.url === '/api/v2/') {
      const power = set.powerScript.length ? set.powerScript.shift() : set.power;
      event({ type: 'power', power, at: Date.now() });
      if (power === 'broken') return send(500, { message: 'Internal error' });
      const device = { type: 'Samsung SmartTV', modelName: 'QE55LS03TAUXXH', developerMode: '0', developerIP: '0.0.0.0', PowerState: power };
      if (set.frame !== undefined) device.FrameTVSupport = String(set.frame);
      return send(200, { device, id: 'uuid:stand-in', name: '[TV] stand-in', version: '2.0.25' });
    }
    const m = /^\/api\/v2\/applications\/([^/?]+)$/.exec(req.url);
    if (!m) return send(404, {});
    const id = decodeURIComponent(m[1]);
    if (req.method === 'DELETE') {
      set.deleted.push(id);
      if (set.apps[id]) Object.assign(set.apps[id], { running: false, visible: false });
      return send(200, true);
    }
    event({ type: 'status:' + id, at: Date.now() });
    set.peak = Math.max(set.peak, ++set.open);
    setTimeout(() => {
      set.open--;
      const app = set.apps[id];   // read when answering, like the TV
      if (app && app.broken) send(500, { message: 'Internal error' });
      else if (app) send(200,{ id, name: app.name || id, running: app.running, visible: app.visible, version: '1.0.0' });
      else send(404, { code: 404, message: 'Not found error.' });
    }, set.slow);
  });

  server.on('upgrade', (req, socket) => {
    socket.on('error', () => {});
    if (set.art === 'closed' || !req.url.startsWith('/api/v2/channels/com.samsung.art-app')) {
      return socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    }
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    set.sockets.add(socket);
    event({ type: 'art-open', at: Date.now() });
    socket.on('close', () => set.sockets.delete(socket));
    socket.on('end', () => socket.destroy());   // the client hung up
    let input = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      input = Buffer.concat([input, chunk]);
      for (;;) {   // frames from a client are masked
        if (input.length < 2) return;
        let len = input[1] & 0x7f, at = 2;
        if (len === 126) { if (input.length < 4) return; len = input.readUInt16BE(2); at = 4; }
        if (input.length < at + 4 + len) return;
        assert.ok(input[1] & 0x80, 'a client frame must be masked');
        const mask = input.subarray(at, at + 4), body = Buffer.from(input.subarray(at + 4, at + 4 + len));
        for (let i = 0; i < len; i++) body[i] ^= mask[i % 4];
        const opcode = input[0] & 0x0f;
        input = input.subarray(at + 4 + len);
        if (opcode === 10) { event({ type: 'art-pong', at: Date.now() }); continue; }
        if (opcode !== 1) continue;
        const msg = JSON.parse(body.toString());
        if (msg.method !== 'ms.channel.emit' || msg.params.event !== 'art_app_request') continue;
        const ask = JSON.parse(msg.params.data);
        if (ask.request !== 'get_artmode_status') continue;
        event({ type: 'art-ask', at: Date.now() });
        if (set.art !== 'on' && set.art !== 'off') continue;
        const answer = JSON.stringify({ event: 'd2d_service_message', from: 'host',
          data: JSON.stringify({ event: 'artmode_status', value: set.art, request_id: ask.request_id, id: ask.id, target_client_id: 'stand-in' }) });
        let out;
        if (set.awkward) {   // a binary message, the answer in two pieces with a ping in between
          const cut = Math.floor(answer.length / 2);
          out = Buffer.concat([wsFrame(2, Buffer.from([1, 2, 3])), wsFrame(1, Buffer.from(answer.slice(0, cut)), false),
            wsFrame(9, Buffer.from('hi')), wsFrame(0, Buffer.from(answer.slice(cut)))]);
        } else out = wsFrame(1, Buffer.from(answer));
        if (set.afterReply) out = Buffer.concat([out, d2d(set.afterReply)]);   // in the same packet as the answer
        socket.write(out);
      }
    });
    socket.write(wsText({ event: 'ms.channel.ready', data: { id: 'stand-in', clients: [] } }));
  });

  /** The TV announcing something by itself on the art channel. */
  set.say = (data) => set.sockets.forEach((s) => s.write(d2d(data)));
  set.sayPlain = (msg) => set.sockets.forEach((s) => s.write(wsText(msg)));
  set.dropArt = () => set.sockets.forEach((s) => s.destroy());
  set.close = () => new Promise((r) => { set.dropArt(); server.close(r); if (server.closeAllConnections) server.closeAllConnections(); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  set.port = server.address().port;
  return set;
}

// ---- the service, with a stand-in for the TV's tizen object -----------------------------------------------------

const logOf = async (run) => (await run.status()).log;
/** How many times the service set out to bring the home screen up, launched or not. */
const tries = (log) => log.filter((l) => /(^| )về màn hình chính: |không về màn hình chính: /.test(l)).length;

const message = (keys) => Object.keys(keys).map((key) => ({ key, value: keys[key] }));
let runs = 0;

/**
 * Runs the service file as Node would (same wrapper), plus a tizen and a process of its own.
 * data: what the home screen sent with the start (null: the TV started the service itself).
 */
function startService(set, opt = {}) {
  const uptime = path.join(tmp, 'uptime-' + (++runs));
  fs.writeFileSync(uptime, (opt.uptime || 86400) + '.52 12345.67\n');
  const env = { ELEGANTFRAME_PORT: '0', ELEGANTFRAME_TV_PORT: String(set.port), ELEGANTFRAME_SPEED: String(opt.speed || SPEED), ELEGANTFRAME_UPTIME: uptime };
  if (opt.proc) env.ELEGANTFRAME_PROC = opt.proc;
  const run = { launches: [], data: opt.data || null, onLaunch: opt.onLaunch || null };
  const tizen = { application: {
    getCurrentApplication: () => ({ getRequestedAppControl: () => (run.data ? { appControl: { data: run.data } } : null) }),
    launch(id, ok, fail) {
      run.launches.push({ id, at: Date.now() });
      if (run.onLaunch) return run.onLaunch(run.launches.length, ok, fail);
      set.apps[HOME].visible = true;
      ok();
    },
  } };
  const module = { exports: {} };
  vm.compileFunction(SOURCE, ['require', 'module', 'exports', 'tizen', 'process'], { filename: SERVICE })(
    require, module, module.exports, tizen, { env });
  const service = run.service = module.exports;
  run.tell = (keys) => { run.data = message(keys); service.onRequest(); };
  // What /status?pin=… answers (app names included). Over HTTP it takes the PIN the home screen published, which
  // these tests have no use for: tests/service.test.js covers the route. A copy, taken after a turn of the event
  // loop, as an HTTP answer would be.
  run.status = () => new Promise((resolve) => setImmediate(() => resolve(JSON.parse(JSON.stringify(service._status())))));
  run.stop = async () => {
    service.onExit();
    service._server.close();
    await sleep(20);
    await set.close();
  };
  service.onStart();
  return run;
}

async function setup(t, tvOptions, serviceOptions) {
  const set = await fakeTv(tvOptions);
  const run = startService(set, serviceOptions);
  t.after(() => run.stop());
  return { set, run };
}

/** The home screen opens an app and the service sees it on screen. */
async function open(set, run, id = '3201907018807', keys = {}) {
  set.apps[HOME].visible = false;
  set.apps[id] = { name: 'Netflix', running: true, visible: true };
  run.tell(Object.assign({ apps: [id], closeAfter: ['0'], launched: [id], others: [] }, keys));
  await onScreen(run);
  return id;
}
const onScreen = (run) => until(async () => (await run.status()).watchingSeen, 'the service to see the app on screen');
const close = (set, id) => { Object.assign(set.apps[id], { running: false, visible: false }); return Date.now(); };
/** On a Frame the service only acts once it has read "on" twice. */
const settled = (run) => until(async () => (await run.status()).powerOnReads >= 2, 'two reads of PowerState');

/** A /proc of the test's own. cpu: how busy the cores are, in %; free: MemAvailable of 2000 MB. The counters run by themselves. */
function fakeProc(t, now) {
  const dir = fs.mkdtempSync(path.join(tmp, 'proc-'));
  const ran = { busy: 5000, idle: 90000 };
  const write = () => {
    ran.busy += now.cpu;
    ran.idle += 100 - now.cpu;
    // Half of the idle time is iowait; guest (the 9th) is in user already and must not be counted again.
    fs.writeFileSync(path.join(dir, 'stat'), 'cpu  ' + [ran.busy, 0, 0, ran.idle / 2, ran.idle / 2, 0, 0, 0, 777 * ran.busy, 0].join(' ') + '\ncpu0 1 2 3 4 5 6 7 8 9 10\nbtime 1\n');
    fs.writeFileSync(path.join(dir, 'meminfo'), 'MemTotal:        2048000 kB\nMemFree:           10240 kB\nMemAvailable:   ' + now.free * 1024 + ' kB\n');
  };
  write();
  const timer = setInterval(write, 5);
  t.after(() => clearInterval(timer));
  return dir;
}

describe('watch service', SIDE_BY_SIDE, () => {
  // ---- how busy the TV is ------------------------------------------------------------------------------------------

  it('processor and memory: read from /proc, with the app that was in front; no app is named without the PIN', async (t) => {
    const { set, run } = await setup(t, { frame: false }, { speed: 20, proc: fakeProc(t, { cpu: 90, free: 200 }) });
    await open(set, run);
    // Named, not only there: a computer that is slow to start all these tests has a wait before the app was opened, too.
    await until(async () => { const p = (await run.status()).load.cpuPeak; return p && p.app; }, 'half a minute of reads, most of them with the app');
    const { load } = await run.status();
    assert.equal(load.cpu, 90);
    assert.deepEqual(load.ram, { percent: 90, usedMb: 1800, totalMb: 2000 });
    assert.deepEqual(load.cpuPeak, { percent: 90, agoMin: 1, app: 'Netflix' });
    assert.deepEqual(load.ramPeak, { percent: 90, agoMin: 1, app: 'Netflix' });

    const text = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: run.service._server.address().port, path: '/status', agent: false }, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => resolve(body));
      }).on('error', reject);
    });
    assert.doesNotMatch(text, /Netflix/);
    const peak = JSON.parse(text).load.cpuPeak;
    assert.equal(peak.percent, 90);
    assert.match(peak.app, /pin=/);
  });

  it('The Frame: Art Mode in between does not forget an app that is left alone, and the TV is not asked about it then', async (t) => {
    const now = { cpu: 50, free: 200 };
    const { set, run } = await setup(t, { frame: true, art: 'off' }, { speed: 40, proc: fakeProc(t, now) });
    await until(async () => (await run.status()).art === 'off', 'a first answer');
    set.apps.yt = { name: 'YouTube', running: true, visible: true };
    run.tell({ apps: ['yt'], closeAfter: ['0'], returnHome: ['0'], launched: ['yt'], stop: ['1'] });
    const asked = () => set.count('status:yt');
    await until(() => asked() >= 2, 'the app to be asked about');

    set.art = 'on';
    set.apps.yt.visible = false;
    set.say({ event: 'artmode_changed', value: 'on' });
    await until(async () => (await run.status()).art === 'on', 'Art Mode to be seen');
    await sleep(60);                                           // a question that was on its way
    const before = asked();
    await sleep(60000 / 40 + 300);                             // more than a minute
    assert.equal(asked(), before);

    set.art = 'off';
    set.apps.yt.visible = true;
    now.cpu = 95;
    set.say({ event: 'artmode_changed', value: 'off' });
    await until(async () => { const p = (await run.status()).load.cpuPeak; return p && p.percent > 80 && p.app === 'YouTube'; }, 'the app to be named again');
    assert.equal(run.launches.length, 0);
  });

  it('a TV that keeps /proc to itself: no numbers, one line each in the log, and everything else goes on', async (t) => {
    const { set, run } = await setup(t, { frame: false }, { proc: path.join(tmp, 'no-such-proc') });
    await sleep(tv(12000));
    const s = await run.status();
    assert.deepEqual(s.load, { cpu: null, ram: null, cpuPeak: null, ramPeak: null });
    assert.deepEqual(s.log.filter((l) => /không đọc được/.test(l)).map((l) => l.slice(9)),
      ['không đọc được /proc/stat: ENOENT', 'không đọc được /proc/meminfo: ENOENT']);
    close(set, await open(set, run));
    await until(() => run.launches.length === 1, 'the home screen to be launched');
  });

  // ---- other TVs: as before ----------------------------------------------------------------------------------------

  for (const frame of [false, undefined]) {
    it('another TV (FrameTVSupport ' + frame + '): leaving the watched app brings the home screen back', async (t) => {
      const { set, run } = await setup(t, { frame });
      const id = await open(set, run);
      close(set, id);
      await until(() => run.launches.length === 1, 'the home screen to be launched');
      assert.equal(run.launches[0].id, HOME);
      const s = await run.status();
      assert.equal(s.frame, false);
      assert.equal(set.count('art-open'), 0, 'the art channel is not touched');
      assert.match(s.log.join('\n'), /về màn hình chính: đã thoát app/);
      await sleep(tv(4000));
      assert.equal(run.launches.length, 1);
    });
  }

  it('another TV: an app that only hides counts as left after 1.2 s; another app on screen means hands off', async (t) => {
    const { set, run } = await setup(t, { frame: false });
    const id = await open(set, run);
    set.apps[id].visible = false;
    const hidden = Date.now();
    await until(() => run.launches.length === 1, 'the home screen to be launched');
    assert.ok(run.launches[0].at - hidden >= tv(1200) - 5, 'not before the app has been hidden for 1.2 s');

    set.apps.browser = { running: true, visible: false };
    await open(set, run, id, { apps: [id, 'browser'], others: ['browser'] });
    set.apps.browser.visible = true;
    close(set, id);
    await until(async () => /có app khác đang hiện/.test((await run.status()).log.join('\n')), 'the service to stand aside');
    assert.equal(run.launches.length, 1);
  });

  describe('another TV: power changes and a cold boot launch as before', SIDE_BY_SIDE, () => {
    it('going to standby puts the home screen in front; coming back brings it up again', async (t) => {
      const { set, run } = await setup(t, { frame: false, power: 'on' });
      await until(() => set.count('power') >= 1, 'a first read of PowerState');
      set.power = 'standby';
      await until(() => run.launches.length === 1, 'the "TV sắp tắt" launch');
      set.apps[HOME].visible = false;
      set.power = 'on';
      await until(() => run.launches.length === 2, 'the "TV vừa bật" launch');
      assert.match((await run.status()).log.join('\n'), /về màn hình chính: TV sắp tắt[^]*về màn hình chính: TV vừa bật/);
      const reads = set.events.filter((e) => e.type === 'power').map((e) => e.power);
      const change = (await run.status()).log.findIndex((l) => /nguồn: standby -> on/.test(l));
      assert.ok(change > 0 && reads.indexOf('on', reads.indexOf('standby')) > 0);
    });
    it('started by the TV right after it booted: the home screen goes up', async (t) => {
      const { run } = await setup(t, { frame: false }, { uptime: 20 });
      await until(() => run.launches.length === 1, 'the cold-boot launch');
      assert.match((await run.status()).log.join('\n'), /về màn hình chính: TV vừa khởi động/);
    });
  });

  it('a TV that has not said what it is yet: nothing is launched until it has', async (t) => {
    const { set, run } = await setup(t, { frame: false, power: 'broken' });
    const id = await open(set, run);
    close(set, id);
    await until(async () => /không về màn hình chính: TV chưa cho biết/.test((await run.status()).log.join('\n')), 'the launch to wait');
    assert.equal((await run.status()).frame, null);
    assert.equal(run.launches.length, 0);
    set.power = 'on';
    await until(() => run.launches.length === 1, 'the home screen to be launched');
    assert.equal((await run.status()).frame, false);
  });

  describe('once the service is told to stop (onExit)', SIDE_BY_SIDE, () => {
    it('a launch that was being decided does not happen', async (t) => {
      const { set, run } = await setup(t, { frame: false });
      const id = await open(set, run);
      set.slow = 30;
      set.hook = (e) => { if (e.type === 'status:' + HOME) { set.hook = null; run.service.onExit(); } };
      close(set, id);
      await until(() => set.count('status:' + HOME) >= 1, 'the look at the home screen');
      await sleep(30 + tv(3000));
      assert.equal(run.launches.length, 0);
    });
    it('the art channel is closed and not opened again', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      await settled(run);
      let stopped = false;
      set.hook = (e) => { if (e.type === 'power' && !stopped) { stopped = true; run.service.onExit(); } };   // with a read under way
      await until(() => stopped, 'the next read of PowerState');
      const opened = set.count('art-open');
      await sleep(tv(4000 + 3000));
      assert.equal(set.count('art-open'), opened);
      assert.equal(set.sockets.size, 0);
    });
  });

  // ---- The Frame -------------------------------------------------------------------------------------------------

  it('The Frame, Art Mode on: leaving the watched app launches nothing', async (t) => {
    const { set, run } = await setup(t, { frame: true, art: 'on' });
    await settled(run);
    const id = await open(set, run);
    close(set, id);
    await until(async () => /không về màn hình chính: Art Mode: on/.test((await run.status()).log.join('\n')), 'the launch to be refused');
    await sleep(tv(3000 + 3000));   // and no retry either
    assert.equal(run.launches.length, 0);
    const s = await run.status();
    assert.equal(s.frame, true);
    assert.equal(s.art, 'on');
    assert.equal(typeof s.artAgeS, 'number');
    assert.equal(s.artWhy, 'TV trả lời');
  });

  for (const awkward of [false, true]) {
    it('The Frame, Art Mode off: launched, after asking twice with a look at the screen and the power in between' +
        (awkward ? ' (answers in pieces, pings, binary frames)' : ''), async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      set.awkward = awkward;
      await settled(run);
      const id = await open(set, run);
      const closed = close(set, id);
      await until(() => run.launches.length === 1, 'the home screen to be launched');
      const launched = run.launches[0].at;
      assert.ok(launched - closed >= tv(1500) - 5, 'not before the longer grace of a Frame');

      // What the service asked the TV between the end of the grace and the launch: Art Mode, then the home screen
      // and the power, then Art Mode again.
      const types = set.events.filter((e) => e.at >= closed + tv(1500) - 5 && e.at <= launched)
        .map((e) => e.type + (e.power ? ':' + e.power : ''));
      const first = types.indexOf('art-ask'), last = types.lastIndexOf('art-ask');
      assert.ok(first >= 0 && last > first, 'asked twice: ' + types);
      const between = types.slice(first, last);
      assert.ok(between.includes('status:' + HOME) && between.includes('power:on'), 'checked in between: ' + types);

      const s = await run.status();
      assert.equal(s.frame, true);
      assert.equal(s.art, 'off');
      assert.ok(s.artAgeS <= 1);
      if (awkward) assert.ok(set.count('art-pong') > 0, 'pings are answered');
      await sleep(tv(3000 + 1000));
      assert.equal(run.launches.length, 1, 'on screen: no second launch');
    });
  }

  describe('The Frame, Art Mode off, but the screen is taken', SIDE_BY_SIDE, () => {
    it('another app on screen: hands off', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      await settled(run);
      set.apps.browser = { running: true, visible: false };
      const id = await open(set, run, undefined, { apps: ['3201907018807', 'browser'], others: ['browser'] });
      set.apps.browser.visible = true;
      close(set, id);
      await until(async () => /không về màn hình chính: có app khác đang hiện/.test((await run.status()).log.join('\n')), 'the service to stand aside');
      await sleep(tv(3000 + 2000));
      assert.equal(run.launches.length, 0);
    });
    it('the app that was left is back on screen during the check: hands off, and it is watched again', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      await settled(run);
      const id = await open(set, run, undefined, { apps: ['some.other.app'] });   // not an app the guard would find again
      set.apps[id].visible = false;   // hidden, as when Art Mode (or the TV's menu) covers it
      // Nothing looks at the home screen while an app is watched: the first look is the check's.
      set.hook = (e) => { if (e.type === 'status:' + HOME) set.apps[id].visible = true; };
      await until(async () => /không về màn hình chính: app vừa thoát lại đang hiện/.test((await run.status()).log.join('\n')), 'the service to stand aside');
      assert.deepEqual((await run.status()).watching, [id]);
      set.hook = null;
      await sleep(tv(3000 + 2000));
      assert.equal(run.launches.length, 0);
      close(set, id);   // and leaving it later still brings the home screen back
      await until(() => run.launches.length === 1, 'the home screen to be launched');
    });
  });

  describe('The Frame, Art Mode unknown: nothing is launched', SIDE_BY_SIDE, () => {
    it('the TV never answers the question', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'silent' });
      await settled(run);
      const id = await open(set, run);
      close(set, id);
      await until(async () => tries(await logOf(run)) === 4, 'the first try and three more');
      await sleep(tv(3000 + 2500 + 1000));   // and no fifth
      const s = await run.status();
      assert.equal(s.log.filter((l) => /không về màn hình chính: Art Mode: unknown/.test(l)).length, 4, s.log.join('\n'));
      assert.equal(s.art, 'unknown');
      assert.equal(run.launches.length, 0);
      assert.ok(set.count('art-ask') > 0, 'it did ask');
    });
    it('the TV has no art channel', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'closed' });
      await settled(run);
      const id = await open(set, run);
      close(set, id);
      await until(async () => tries(await logOf(run)) === 4, 'the first try and three more');
      await sleep(tv(3000 + 1000));
      assert.equal(tries(await logOf(run)), 4);
      assert.equal(run.launches.length, 0);
      assert.equal((await run.status()).art, 'unknown');
    });
    it('the channel drops: unknown until it is back and has answered', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      await until(async () => (await run.status()).art === 'off', 'a first answer');
      set.art = 'closed';
      set.dropArt();
      await until(async () => (await run.status()).art === 'unknown', 'the loss to be noticed');
      set.art = 'off';
      await until(async () => (await run.status()).art === 'off', 'the channel to come back');
      assert.ok(set.count('art-open') >= 2);
    });
    it('no answer at first, then "off": launched by a later try', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'silent' });
      await settled(run);
      const id = await open(set, run);
      close(set, id);
      await until(async () => /không về màn hình chính: Art Mode: unknown/.test((await run.status()).log.join('\n')), 'a first try to fail');
      assert.equal(run.launches.length, 0);
      set.art = 'off';
      await until(() => run.launches.length === 1, 'the home screen to be launched');
    });
  });

  describe('The Frame: what the TV announces about Art Mode forbids a launch, and never allows one', SIDE_BY_SIDE, () => {
    it('"off" answered and Art Mode announced in the same breath: no launch', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      await settled(run);
      const id = await open(set, run);
      set.afterReply = { event: 'artmode_changed', value: 'on' };
      close(set, id);
      await until(async () => /không về màn hình chính: Art Mode: on/.test((await run.status()).log.join('\n')), 'the launch to be refused');
      await sleep(tv(3000 + 2000));
      assert.equal(run.launches.length, 0);
    });
    it('the same on the second question, when the launch is one step away', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      await settled(run);
      const id = await open(set, run);
      // Nothing looks at the home screen while an app is watched: the first look is the check's, after its first
      // question. From then on every answer comes with the announcement.
      set.hook = (e) => { if (e.type === 'status:' + HOME) set.afterReply = { event: 'artmode_changed', value: 'on' }; };
      close(set, id);
      await until(async () => /không về màn hình chính: Art Mode: on/.test((await run.status()).log.join('\n')), 'the launch to be refused');
      await sleep(tv(3000 + 2000));
      assert.equal(run.launches.length, 0);
    });
    it('artmode_changed and go_to_standby replace what was known', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      await until(async () => (await run.status()).art === 'off', 'a first answer');
      set.art = 'silent';
      await sleep(tv(2000) + 20);   // a question that was on its way has timed out or been answered by now
      set.say({ event: 'artmode_changed', value: 'on' });
      await until(async () => (await run.status()).art === 'on', '"on" to be believed');
      set.say({ event: 'go_to_standby' });
      await until(async () => (await run.status()).art === 'unknown', 'standby to make it unknown');
      set.say({ event: 'art_mode_changed', status: 'on' });   // the other spelling, and "status" for "value"
      await until(async () => (await run.status()).art === 'on', '"on" to be believed again');
      set.sayPlain({ event: 'go_to_standby' });               // not wrapped in a d2d_service_message
      await until(async () => (await run.status()).art === 'unknown', 'standby to make it unknown again');
      assert.equal((await run.status()).log.filter((l) => /Art Mode: unknown \(TV sắp ngủ\)/.test(l)).length, 2);
      set.say({ event: 'artmode_changed', value: 'off' });   // not an answer to our question: still unknown
      set.say({ event: 'artmode_status', value: 'off', request_id: 'somebody-else' });
      await sleep(tv(1000));
      assert.equal((await run.status()).art, 'unknown');
      const id = await open(set, run);
      close(set, id);
      await until(async () => tries(await logOf(run)) === 4, 'the first try and three more');
      assert.equal(run.launches.length, 0);
    });
  });

  describe('The Frame and power', SIDE_BY_SIDE, () => {
    it('leaving "on" (standby, or Art Mode) launches nothing', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      await settled(run);
      set.power = 'standby';
      await until(async () => /nguồn: on -> standby/.test((await run.status()).log.join('\n')), 'the change to be seen');
      await sleep(tv(5000));
      assert.equal(run.launches.length, 0);
    });
    it('waking: "on" has to be read twice in a row before the home screen is brought up', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off', power: 'standby' });
      await until(async () => /nguồn: on -> standby/.test((await run.status()).log.join('\n')), 'standby to be seen');
      for (let i = 0; i < 3; i++) {   // "on" once, then "standby" again: the TV on its way somewhere else
        const reads = set.count('power');
        set.powerScript = ['on'];
        await until(() => set.count('power') >= reads + 2, 'a read of "on" and one after it');
      }
      await sleep(tv(6000));
      let s = await run.status();
      assert.equal(s.power, 'standby');
      assert.doesNotMatch(s.log.join('\n'), /standby -> on/, 'one "on" was never believed');
      assert.equal(run.launches.length, 0);

      set.power = 'on';
      await until(() => run.launches.length === 1, 'the home screen to be launched');
      s = await run.status();
      assert.match(s.log.join('\n'), /nguồn: standby -> on[^]*về màn hình chính: TV vừa bật/);
      const upTo = set.events.filter((e) => e.type === 'power' && e.at <= run.launches[0].at).map((e) => e.power);
      assert.deepEqual(upTo.slice(-3), ['on', 'on', 'on'], 'two reads to believe it, one more in the check');
    });
    it('the TV stops answering about its power: no launch until it has said "on" twice again', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      await settled(run);
      const id = await open(set, run);
      set.power = 'broken';
      await until(async () => (await run.status()).powerOnReads === 0, 'a failed read');
      close(set, id);
      await until(async () => /không về màn hình chính: nguồn chưa báo "on" hai lần liền/.test((await run.status()).log.join('\n')), 'the launch to wait');
      assert.equal(run.launches.length, 0);
      set.power = 'on';
      await until(() => run.launches.length === 1, 'the home screen to be launched');
      const reads = set.events.filter((e) => e.type === 'power' && e.at <= run.launches[0].at).map((e) => e.power);
      assert.deepEqual(reads.slice(-3), ['on', 'on', 'on']);
    });
    it('power is read once more inside the check: "standby" there stops the launch', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      await settled(run);
      const id = await open(set, run);
      // The moment the check looks at the screen (nothing else does while an app is watched), the TV starts
      // saying "standby".
      set.hook = (e) => { if (e.type === 'status:' + HOME) set.power = 'standby'; };
      close(set, id);
      // Refused by the check's own read, or by the regular one if that came first.
      await until(async () => /không về màn hình chính: nguồn: standby|nguồn: on -> standby/.test((await logOf(run)).join('\n')), 'the launch to be refused');
      await sleep(tv(3000 + 2000));
      assert.equal(run.launches.length, 0);
    });
    it('waking, and the TV ignores the launches: four at most over the six checks', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off', power: 'standby' });
      run.onLaunch = (n, ok) => ok();
      await until(async () => /nguồn: on -> standby/.test((await run.status()).log.join('\n')), 'standby to be seen');
      set.power = 'on';
      await until(async () => /TV vừa bật, kiểm tra/.test((await run.status()).log.join('\n')), 'every check after waking to be done');
      // Four, unless this computer was too busy for a check to get its answers in time; never the six of the checks.
      assert.ok(run.launches.length >= 2 && run.launches.length <= 4, 'launches: ' + run.launches.length);
    });
    it('waking into Art Mode: it stays there', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'on', power: 'standby' });
      await until(async () => /nguồn: on -> standby/.test((await run.status()).log.join('\n')), 'standby to be seen');
      set.power = 'on';
      await until(async () => /TV vừa bật, kiểm tra/.test((await run.status()).log.join('\n')), 'every check after waking to be done');
      assert.equal(run.launches.length, 0);
      assert.match((await run.status()).log.join('\n'), /không mở \(Art Mode: on\)/);
    });
  });

  // A cold boot on a Frame is a checked launch, not an unconditional one and not nothing.
  describe('The Frame, started by the TV right after it booted', SIDE_BY_SIDE, () => {
    it('Art Mode off: the home screen goes up once, through the whole check', async (t) => {
      const started = Date.now();
      const { set, run } = await setup(t, { frame: true, art: 'off' }, { uptime: 20 });
      await until(() => run.launches.length === 1, 'the cold-boot launch');
      const launched = run.launches[0].at;
      assert.ok(launched - started >= tv(3000) - 5, 'not before the first cold-boot check');
      const before = set.events.filter((e) => e.at <= launched);
      assert.deepEqual(before.filter((e) => e.type === 'power').map((e) => e.power).slice(-3), ['on', 'on', 'on'],
        'two reads to believe the power, one more in the check');
      assert.ok(before.filter((e) => e.type === 'art-ask').length >= 2, 'Art Mode was asked about, twice at least');
      assert.match((await run.status()).log.join('\n'), /về màn hình chính: TV vừa khởi động/);
      await sleep(tv(8000 - 3000 + 1500));   // past the next check
      assert.equal(run.launches.length, 1, 'on screen: no second launch');
    });
    it('into Art Mode: it stays there; the home screen comes once Art Mode has ended', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'on' }, { uptime: 20 });
      await until(() => set.count('status:' + HOME) >= 2, 'two of the cold-boot checks');
      await until(async () => (await run.status()).art === 'on', '"on" to be known');
      assert.equal(run.launches.length, 0);
      set.art = 'off';
      await until(() => run.launches.length === 1, 'the home screen to be brought up');
      // By the next cold-boot check, not by a second sequence on top of it.
      const log = (await run.status()).log.join('\n');
      assert.match(log, /về màn hình chính: TV vừa khởi động/);
      assert.match(log, /Art Mode vừa tắt: không đưa màn hình chính lên \(đang kiểm tra sau khi TV bật\)/);
    });
    it('Art Mode unknown: every check is made, none launches', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'silent' }, { uptime: 20 });
      // Three of the checks, each waiting for an answer that never comes.
      await until(() => set.count('status:' + HOME) >= 3 && set.count('art-ask') >= 3, 'three of the cold-boot checks');
      await sleep(tv(2500 + 1000));
      assert.equal(run.launches.length, 0);
      assert.equal((await run.status()).art, 'unknown');
    });
    it('into Art Mode with the power read as "standby": nothing, until the TV is really switched on', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'on', power: 'standby' }, { uptime: 20 });
      await sleep(tv(8000 + 1500));
      assert.equal(run.launches.length, 0);
      assert.match((await run.status()).log.join('\n'), /nguồn: on -> standby/);
      set.power = 'on';
      set.art = 'off';
      await until(() => run.launches.length === 1, 'the home screen to be brought up');
      assert.match((await run.status()).log.join('\n'), /về màn hình chính: TV vừa bật/);
    });
    it('started by the home screen, or long after the boot: no cold-boot sequence', async (t) => {
      const set = await fakeTv({ frame: true, art: 'off' });
      const byPage = startService(set, { uptime: 20, data: message({ apps: [], closeAfter: ['5'] }) });
      const late = startService(set, { uptime: 181 });
      t.after(async () => { late.service.onExit(); late.service._server.close(); await byPage.stop(); });
      await sleep(tv(8000 + 1500));
      assert.equal(byPage.launches.length + late.launches.length, 0);
      assert.equal(set.count('status:' + HOME), 0, 'nobody even looked');
    });
  });

  // Decision 1: Art Mode going from known "on" to known "off" while the TV is on is how a Frame is switched on.
  describe('The Frame: Art Mode ending while the TV is on counts as switching it on', SIDE_BY_SIDE, () => {
    const artIs = (run, value) => until(async () => (await run.status()).art === value, 'Art Mode to be known as "' + value + '"');
    const VETO = { event: 'artmode_changed', value: 'on' };

    it('known "on", then known "off": the checked launch, once for one change', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'on' });
      await settled(run);
      await artIs(run, 'on');
      await sleep(tv(4000));
      assert.equal(run.launches.length, 0, 'in Art Mode: left in peace');
      set.art = 'off';
      const off = Date.now();
      await until(() => run.launches.length === 1, 'the home screen to be brought up');
      const launched = run.launches[0].at;
      assert.ok(launched - off >= tv(1500) - 5, 'by the first check of the wake-up sequence, not at once');
      // From the sequence's own look at the home screen to the launch: Art Mode asked twice, the screen looked at
      // again and the power read in between.
      const types = set.events.filter((e) => e.at >= off && e.at <= launched).map((e) => e.type + (e.power ? ':' + e.power : ''));
      const check = types.slice(types.indexOf('status:' + HOME));
      assert.ok(check.filter((x) => x === 'art-ask').length >= 2, 'asked twice: ' + types);
      assert.ok(check.lastIndexOf('status:' + HOME) > 0 && check.includes('power:on'), 'checked in between: ' + types);
      assert.match((await run.status()).log.join('\n'), /Art Mode: off \(TV trả lời\)[^]*về màn hình chính: Art Mode vừa tắt/);

      // The "off" answers that follow are not another change: with the sequence over, a hidden home screen stays hidden.
      await until(async () => /Art Mode vừa tắt, kiểm tra/.test((await logOf(run)).join('\n')), 'the sequence to end');
      set.apps[HOME].visible = false;
      await sleep(tv(3 * 3000 + 1000));
      assert.equal(run.launches.length, 1);
      // Art Mode again, and out of it again: a second change, a second switch-on.
      set.art = 'on';
      await artIs(run, 'on');
      set.art = 'off';
      await until(() => run.launches.length === 2, 'the home screen to be brought up again');
      assert.equal((await logOf(run)).filter((l) => /^\S+ về màn hình chính: Art Mode vừa tắt$/.test(l)).length, 2);
    });

    it('the check asks twice here too: Art Mode announced with the second "off" stops the launch', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'on' });
      await settled(run);
      await artIs(run, 'on');
      // Nothing else looks at the home screen here: the first look is the sequence's, the second the check's own,
      // after its first question. The question that follows gets "off" with the announcement behind it, and from
      // then on the TV says "on".
      let looks = 0, armed = false;
      set.hook = (e) => {
        if (e.type === 'status:' + HOME) { if (++looks === 2) armed = true; return; }
        if (e.type !== 'art-ask' || !armed) return;
        armed = false;
        set.afterReply = VETO;
        setTimeout(() => { set.afterReply = null; set.art = 'on'; }, 0);
      };
      set.art = 'off';
      await until(async () => /Art Mode vừa tắt, kiểm tra/.test((await logOf(run)).join('\n')), 'the sequence to end');
      assert.equal(run.launches.length, 0);
      assert.ok(looks >= 2, 'the check got as far as its second question');
      assert.match((await run.status()).log.join('\n'), /Art Mode vừa tắt, kiểm tra: .*không mở \(Art Mode: on\)/);
    });

    it('the power has to have read "on" twice in a row here too', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'on' });
      await settled(run);
      await artIs(run, 'on');
      set.power = 'broken';
      await until(async () => (await run.status()).powerOnReads === 0, 'a failed read');
      set.art = 'off';
      await artIs(run, 'off');
      await sleep(tv(1500 + 1000));   // past the first check
      assert.equal(run.launches.length, 0);
      set.power = 'on';
      await until(() => run.launches.length === 1, 'the home screen to be brought up');
      const reads = set.events.filter((e) => e.type === 'power' && e.at <= run.launches[0].at).map((e) => e.power);
      assert.deepEqual(reads.slice(-3), ['on', 'on', 'on']);
    });

    it('another listed app is in front: hands off, and that app is watched like any other', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'on' });
      await settled(run);
      set.apps.browser = { name: 'Internet', running: true, visible: false };   // covered by Art Mode
      run.tell({ apps: ['never.installed', 'browser'], closeAfter: ['0'] });
      await artIs(run, 'on');
      set.art = 'off';   // Art Mode ends, and the Frame is back in the app it had left
      set.apps.browser.visible = true;
      await until(async () => /Art Mode vừa tắt: có app khác đang hiện, không can thiệp/.test((await logOf(run)).join('\n')), 'the service to stand aside');
      await sleep(tv(4000 + 1000));   // the sequence is over: no later check launches either
      assert.equal(run.launches.length, 0);
      assert.deepEqual((await run.status()).watching, ['browser']);
      close(set, 'browser');
      await until(() => run.launches.length === 1, 'the home screen to be launched');
      assert.match((await run.status()).log.join('\n'), /về màn hình chính: đã thoát app/);
    });

    for (const stop of [false, true]) {
      it('right after the home screen announced a launch (' + (stop ? "with 'stop'" : 'watched') + '): not counted', async (t) => {
        const { set, run } = await setup(t, { frame: true, art: 'on' });
        await settled(run);
        await artIs(run, 'on');
        set.apps.slow = { name: 'Slow', running: true, visible: false };   // opened, and not on screen yet
        run.tell(Object.assign({ apps: ['slow'], closeAfter: ['0'], launched: ['slow'] }, stop ? { stop: ['1'] } : { others: [] }));
        set.art = 'off';
        await until(async () => /Art Mode vừa tắt: không đưa màn hình chính lên \(vừa mở app từ màn hình chính\)/.test((await logOf(run)).join('\n')),
          'the change to be passed over');
        await sleep(tv(4000 + 1000));
        assert.equal(run.launches.length, 0);

        // Twenty seconds on. An app that is watched and has still not shown itself keeps the screen; with 'stop'
        // nothing is watched, so the next time Art Mode ends is a switch-on like any other.
        await sleep(tv(20000 - 5000));
        set.art = 'on';
        await artIs(run, 'on');
        set.art = 'off';
        if (stop) {
          await until(() => run.launches.length === 1, 'the home screen to be brought up');
        } else {
          await until(async () => /Art Mode vừa tắt: không đưa màn hình chính lên \(app vừa mở chưa hiện\)/.test((await logOf(run)).join('\n')),
            'the change to be passed over again');
          await sleep(tv(4000 + 1000));
          assert.equal(run.launches.length, 0);
        }
      });
    }

    it('"unknown" between the "on" and the "off" does not hide the change', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'on' });
      await settled(run);
      await artIs(run, 'on');
      set.art = 'closed';
      set.dropArt();
      await artIs(run, 'unknown');
      await sleep(tv(4000));
      assert.equal(run.launches.length, 0, 'unknown is not off');
      set.art = 'off';
      await until(() => run.launches.length === 1, 'the home screen to be brought up');
      assert.match((await run.status()).log.join('\n'), /về màn hình chính: Art Mode vừa tắt/);
    });

    it('"off" from the start, and "off" again after "unknown", are not a change', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      await settled(run);
      await artIs(run, 'off');
      set.art = 'closed';
      set.dropArt();
      await artIs(run, 'unknown');
      set.art = 'off';
      await artIs(run, 'off');
      await sleep(tv(5000));
      assert.equal(run.launches.length, 0);
      assert.doesNotMatch((await run.status()).log.join('\n'), /Art Mode vừa tắt/);
    });

    it('Art Mode ending with the power "standby" (its timer ran out, the TV went to sleep) is not a switch-on', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'on', power: 'standby' });
      await until(async () => /nguồn: on -> standby/.test((await logOf(run)).join('\n')), 'standby to be seen');
      await artIs(run, 'on');
      set.art = 'off';
      await until(async () => /Art Mode vừa tắt: không đưa màn hình chính lên \(nguồn: standby\)/.test((await logOf(run)).join('\n')), 'the change to be passed over');
      await sleep(tv(4000 + 1000));
      assert.equal(run.launches.length, 0);
      assert.equal(set.count('status:' + HOME), 0, 'no check was even made');
    });

    it('with the power read as "standby" in Art Mode: one sequence, the power change\'s', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'on', power: 'standby' });
      await until(async () => /nguồn: on -> standby/.test((await logOf(run)).join('\n')), 'standby to be seen');
      await artIs(run, 'on');
      set.art = 'off';
      set.power = 'on';
      await until(async () => /TV vừa bật, kiểm tra/.test((await logOf(run)).join('\n')), 'every check after waking to be done');
      const log = await logOf(run);
      assert.equal(run.launches.length, 1);
      assert.deepEqual(log.filter((l) => /^\S+ về màn hình chính: /.test(l)).map((l) => l.replace(/^\S+ /, '')), ['về màn hình chính: TV vừa bật']);
      // Whichever came first, the answer about Art Mode or the second "on": the art change stood back.
      assert.match(log.join('\n'), /Art Mode vừa tắt: không đưa màn hình chính lên \((nguồn: standby|đang kiểm tra sau khi TV bật)\)/);
    });
  });

  // Decision 3: frameGuard = '0' makes a Frame any other TV (the way out when its art channel never answers).
  describe('frameGuard', SIDE_BY_SIDE, () => {
    it('on until told; off: a Frame is handled like any other TV, and its art channel is left alone', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'silent' });
      await settled(run);
      await until(() => set.count('art-ask') >= 1, 'a first question about Art Mode');
      assert.equal((await run.status()).frameGuard, true, 'nobody has said anything: on');
      const id = await open(set, run, undefined, { frameGuard: ['0'] });
      let s = await run.status();
      assert.equal(s.frameGuard, false);
      assert.equal(s.frame, true, 'it is still known to be a Frame');
      assert.equal(s.art, 'unknown');
      assert.match(s.log.join('\n'), /frameGuard: tắt/);
      await until(() => set.sockets.size === 0, 'the art channel to be closed');
      const asked = set.count('art-ask'), opened = set.count('art-open');

      close(set, id);   // Art Mode never answered, and the home screen comes back all the same
      await until(() => run.launches.length === 1, 'the home screen to be launched');
      assert.match((await run.status()).log.join('\n'), /về màn hình chính: đã thoát app/);
      set.apps[HOME].visible = false;
      set.power = 'standby';   // leaving "on" launches too, which the guard never does
      await until(() => run.launches.length === 2, 'the "TV sắp tắt" launch');
      set.apps[HOME].visible = false;
      set.power = 'on';
      await until(() => run.launches.length === 3, 'the "TV vừa bật" launch');
      assert.match((await run.status()).log.join('\n'), /về màn hình chính: TV sắp tắt[^]*về màn hình chính: TV vừa bật/);
      await sleep(tv(4000 + 1000));
      assert.equal(set.count('art-ask'), asked, 'no more questions');
      assert.equal(set.count('art-open'), opened, 'and the channel is not opened again');

      // A message without the key changes nothing; anything but '0' is on.
      run.tell({ closeAfter: ['3'] });
      assert.equal((await run.status()).frameGuard, false);
      run.tell({ frameGuard: ['yes'] });
      s = await run.status();
      assert.equal(s.frameGuard, true);
      assert.match(s.log.join('\n'), /frameGuard: bật/);
      await until(() => set.count('art-open') > opened, 'the art channel to be opened again');
    });

    it('off from the first message, then on: Art Mode is asked about again, and off again lets a waiting launch through', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'silent' }, { data: message({ apps: [], closeAfter: ['0'], frameGuard: ['0'] }) });
      await settled(run);
      await sleep(tv(3000));
      assert.equal(set.count('art-open'), 0, 'the art channel was never opened');
      assert.equal((await run.status()).frameGuard, false);

      const id = await open(set, run, undefined, { frameGuard: ['1'] });
      assert.equal((await run.status()).frameGuard, true);
      await until(() => set.count('art-ask') >= 1, 'a question about Art Mode');
      close(set, id);
      await until(async () => /không về màn hình chính: Art Mode: unknown/.test((await logOf(run)).join('\n')), 'the launch to wait');
      assert.equal(run.launches.length, 0);

      run.tell({ frameGuard: ['0'] });   // the user gives up on the art channel: the next try goes the other way
      await until(() => run.launches.length === 1, 'the home screen to be launched');
      assert.equal(tries(await logOf(run)) <= 4, true);
    });
  });

  // Decision 4: an id the TV's API does not know cannot hold the watcher (org.tizen.tv-viewer on some models).
  describe('a watched id the TV does not know', SIDE_BY_SIDE, () => {
    it('is dropped after about 10 s, with a line in the log and in /status; the guard looks around again', async (t) => {
      const { set, run } = await setup(t, { frame: false });
      set.apps.netflix = { name: 'Netflix', running: true, visible: true };   // opened from Smart Hub meanwhile
      run.tell({ apps: ['netflix'], closeAfter: ['0'], launched: ['org.tizen.tv-viewer', 'also.unknown'], others: ['netflix'] });
      const told = Date.now();
      let s = await run.status();
      assert.deepEqual(s.watching, ['org.tizen.tv-viewer', 'also.unknown']);
      assert.equal(s.dropped, null);
      await sleep(tv(7000));
      assert.deepEqual((await run.status()).watching, ['org.tizen.tv-viewer', 'also.unknown'], 'not at once');
      await until(async () => (await run.status()).dropped !== null, 'the watch to be given up');
      assert.ok(Date.now() - told >= tv(10000) - 5, 'after ten seconds of "no such app"');
      s = await run.status();
      assert.deepEqual(s.dropped.ids, ['org.tizen.tv-viewer', 'also.unknown']);
      assert.match(s.dropped.at, /^\d\d:\d\d:\d\d$/);
      assert.match(s.log.join('\n'), /thôi canh org\.tizen\.tv-viewer, also\.unknown: TV không biết app này/);
      assert.equal(run.launches.length, 0, 'nobody left anything');

      // The watcher is free: the app that is on screen is found, and leaving it brings the home screen back.
      await until(async () => (await run.status()).watchingSeen, 'the guard to find what is on screen');
      assert.deepEqual((await run.status()).watching, ['netflix']);
      close(set, 'netflix');
      await until(() => run.launches.length === 1, 'the home screen to be launched');
    });

    // The Frame 2022: "no such app" for the browser's Tizen id and its old store id, an answer for the newer one.
    it('The Frame: an app the TV knows by one id of several is watched, and leaving it brings the home screen back', async (t) => {
      const { set, run } = await setup(t, { frame: true });
      await settled(run);
      set.apps[HOME].visible = false;
      set.apps['3202010022079'] = { name: 'Browser', running: true, visible: true };
      const ids = ['3201907018784', '3202010022079', '3202406035883', 'org.tizen.browser'];
      run.tell({ apps: ids.slice(0, 3), closeAfter: ['0'], launched: ids, others: [] });
      await onScreen(run);
      await sleep(tv(12000));
      assert.equal((await run.status()).dropped, null);
      close(set, '3202010022079');
      await until(() => run.launches.length === 1, 'the home screen to be launched');
    });

    it('a TV that answers something else, or knows one of the ids, is not a TV that does not know', async (t) => {
      const { set, run } = await setup(t, { frame: false });
      set.apps['odd.app'] = { broken: true };   // an error from the TV, not "no such app"
      run.tell({ apps: [], closeAfter: ['0'], launched: ['nobody.knows', 'odd.app'], others: [] });
      await sleep(tv(10000 + 3000));
      let s = await run.status();
      assert.deepEqual(s.watching, ['nobody.knows', 'odd.app']);
      assert.equal(s.dropped, null);
      // And once the TV does answer for it, it is watched like any app.
      set.apps['odd.app'] = { name: 'Odd', running: true, visible: true };
      await onScreen(run);
      close(set, 'odd.app');
      await until(() => run.launches.length === 1, 'the home screen to be launched');
      s = await run.status();
      assert.equal(s.dropped, null);
    });

    it('unknown for a while, then there: the watch goes on', async (t) => {
      const { set, run } = await setup(t, { frame: false });
      run.tell({ apps: [], closeAfter: ['0'], launched: ['late.app'], others: [] });
      await sleep(tv(6000));
      set.apps['late.app'] = { name: 'Late', running: true, visible: true };
      await onScreen(run);
      await sleep(tv(6000));   // twelve seconds since the launch, never ten of them unknown
      const s = await run.status();
      assert.deepEqual(s.watching, ['late.app']);
      assert.equal(s.dropped, null);
    });
  });

  // Decision 5: every launch is announced; with 'stop' nothing is watched, and what was under way ends all the same.
  describe("a launch announced with 'stop'", SIDE_BY_SIDE, () => {
    it('is not watched, and the guard leaves that app alone until the home screen has been in front again', async (t) => {
      const { set, run } = await setup(t, { frame: false });
      const looks = () => set.count('status:' + HOME);
      set.apps.netflix = { name: 'Netflix', running: true, visible: true };
      run.tell({ apps: ['netflix'], closeAfter: ['0'], launched: ['netflix'], stop: ['1'] });
      const s = await run.status();
      assert.equal(s.watching, null);
      assert.match(s.log.join('\n'), /màn hình chính vừa mở netflix \(không canh\)/);
      await until(() => looks() >= 2, 'the guard to look around twice');
      assert.equal((await run.status()).watching, null, 'on screen, and not picked up');
      close(set, 'netflix');
      await sleep(tv(4000));
      assert.equal(run.launches.length, 0, 'leaving it is the user\'s own business');

      // Back on the home screen, and later in the same app by another way (Smart Hub): an app like any other again.
      set.apps[HOME].visible = true;
      const seen = looks();
      await until(() => looks() >= seen + 2, 'the guard to see the home screen in front');
      set.apps[HOME].visible = false;
      set.apps.netflix = { name: 'Netflix', running: true, visible: true };
      await until(async () => (await run.status()).watchingSeen, 'the guard to pick it up');
      close(set, 'netflix');
      await until(() => run.launches.length === 1, 'the home screen to be launched');
    });

    it("alone, without 'launched': the watched app is forgotten", async (t) => {
      const { set, run } = await setup(t, { frame: false });
      const id = await open(set, run);
      run.tell({ stop: ['1'] });
      assert.equal((await run.status()).watching, null);
      close(set, id);
      await sleep(tv(4000));
      assert.equal(run.launches.length, 0);
    });

    for (const stop of [true, false]) {
      it('another TV, just woken: the bringing up ends there' + (stop ? '' : " (and without 'stop' too, with the app watched)"), async (t) => {
        const { set, run } = await setup(t, { frame: false, power: 'standby' });
        run.onLaunch = (n, ok) => ok();   // the TV takes every launch and goes on showing something else
        await until(() => run.launches.length === 1, 'the "TV sắp tắt" launch');
        set.power = 'on';
        await until(() => run.launches.length === 2, 'the first launch after waking');
        set.apps.netflix = { name: 'Netflix', running: true, visible: true };
        run.tell(Object.assign({ apps: ['netflix'], closeAfter: ['0'], launched: ['netflix'] }, stop ? { stop: ['1'] } : { others: [] }));
        await sleep(tv(8000 + 1000));   // the checks at 4 s and 8 s would have launched again
        assert.equal(run.launches.length, 2);
        const s = await run.status();
        assert.deepEqual(s.watching, stop ? null : ['netflix']);
        assert.doesNotMatch(s.log.join('\n'), /TV vừa bật, kiểm tra/, 'the sequence did not run to its end');
      });
    }

    it('The Frame: the tries after an app was left end there', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      run.onLaunch = (n, ok) => ok();
      await settled(run);
      const id = await open(set, run);
      close(set, id);
      await until(() => run.launches.length === 1, 'a first launch');
      const before = tries(await logOf(run));
      run.tell({ apps: [id], closeAfter: ['0'], launched: ['org.tizen.tv-viewer'], stop: ['1'] });
      await sleep(tv(2 * 3000 + 1000));   // two more tries would have come
      assert.equal(run.launches.length, 1);
      assert.equal(tries(await logOf(run)), before);
    });

    it('The Frame: the sequence after Art Mode ended ends there', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'on' });
      run.onLaunch = (n, ok) => ok();
      await settled(run);
      await until(async () => (await run.status()).art === 'on', '"on" to be known');
      set.art = 'off';
      await until(() => run.launches.length === 1, 'a first launch');
      run.tell({ apps: [], closeAfter: ['0'], launched: ['org.tizen.tv-viewer'], stop: ['1'] });
      await sleep(tv(8000 + 1000));
      assert.equal(run.launches.length, 1);
      assert.doesNotMatch((await logOf(run)).join('\n'), /Art Mode vừa tắt, kiểm tra/);
    });
  });

  // The setting "come back to this screen when an app is left", switched off: the page says so with every message
  // (returnHome = '0'), and the service picks up no app by itself either.
  describe("returnHome '0': leaving an app is the user's own business, however it was opened", SIDE_BY_SIDE, () => {
    for (const frame of [false, true]) {
      it((frame ? 'The Frame' : 'another TV') + ': an app opened with the remote or from Smart Hub is not watched, nor after a power round trip', async (t) => {
        const { set, run } = await setup(t, { frame, art: 'off' });
        const looks = () => set.count('status:' + HOME);
        if (frame) await settled(run);
        set.apps.netflix = { name: 'Netflix', running: true, visible: true };
        set.apps.youtube = { name: 'YouTube', running: true, visible: false };
        // What launcher.js does with the setting off: the launch is announced with 'stop'.
        run.tell({ apps: ['netflix', 'youtube'], closeAfter: ['0'], returnHome: ['0'], launched: ['netflix'], stop: ['1'] });
        let s = await run.status();
        assert.equal(s.returnHome, false);
        assert.match(s.log.join('\n'), /về màn hình chính khi thoát app: tắt/);

        // The user goes on to YouTube with a button of the remote, stays a while, and leaves it.
        Object.assign(set.apps.netflix, { running: false, visible: false });
        set.apps.youtube.visible = true;
        await sleep(tv(3000 + 12000));   // the guard would have looked more than once
        s = await run.status();
        assert.equal(s.watching, null);
        assert.doesNotMatch(s.log.join('\n'), /canh YouTube/);
        const asked = looks();
        close(set, 'youtube');
        await sleep(tv(4000));
        assert.equal(run.launches.length, 0);
        assert.equal(looks(), asked, 'the guard does not even ask');

        // Standby and back (a Frame: Art Mode and back): the app the TV shows afterwards is not picked up either.
        // (Bringing the home screen up after a wake is another matter, and stays: the TV is told that it is in front.)
        set.apps[HOME].visible = true;
        set.power = 'standby';
        await until(async () => (await run.status()).power === 'standby', 'the service to see the TV go to sleep');
        set.power = 'on';
        await until(async () => (await run.status()).power === 'on', 'the service to see the TV come back');
        set.apps[HOME].visible = false;
        set.apps.netflix = { name: 'Netflix', running: true, visible: true };
        await sleep(tv(3000 + 3000));
        assert.equal((await run.status()).watching, null);
      });
    }

    it('switched off while an app found by the guard is watched: it is let go; switched on again, the guard looks around', async (t) => {
      const { set, run } = await setup(t, { frame: false });
      set.apps.youtube = { name: 'YouTube', running: true, visible: true };
      run.tell({ apps: ['youtube'], closeAfter: ['0'] });   // no key: the setting is on
      assert.equal((await run.status()).returnHome, true);
      await until(async () => (await run.status()).watchingSeen, 'the guard to pick the app up');
      run.tell({ apps: ['youtube'], closeAfter: ['0'], returnHome: ['0'] });
      assert.equal((await run.status()).watching, null);
      close(set, 'youtube');
      await sleep(tv(4000));
      assert.equal(run.launches.length, 0);

      // A message without the key changes nothing; anything but '0' is on.
      run.tell({ closeAfter: ['3'] });
      assert.equal((await run.status()).returnHome, false);
      set.apps.youtube = { name: 'YouTube', running: true, visible: true };
      run.tell({ returnHome: ['1'] });
      const s = await run.status();
      assert.equal(s.returnHome, true);
      assert.match(s.log.join('\n'), /về màn hình chính khi thoát app: bật/);
      await until(async () => (await run.status()).watchingSeen, 'the guard to pick the app up again');
      close(set, 'youtube');
      await until(() => run.launches.length === 1, 'the home screen to be launched');
    });

    it('an app the home screen announces for watching is watched all the same (the page knows what it asks for)', async (t) => {
      const { set, run } = await setup(t, { frame: false });
      const id = await open(set, run, undefined, { returnHome: ['0'] });
      assert.deepEqual((await run.status()).watching, [id]);
      close(set, id);
      await until(() => run.launches.length === 1, 'the home screen to be launched');
    });
  });

  // A launch is announced before the app opens. One that never shows must not hold the watcher for half an hour.
  describe('a launched app that never shows itself', SIDE_BY_SIDE, () => {
    for (const frame of [false, true]) {
      it((frame ? 'The Frame' : 'another TV') + ': with the home screen still in front after 20 s the watch is dropped, and the next app is seen', async (t) => {
        const { set, run } = await setup(t, { frame, art: 'off' });
        if (frame) await settled(run);
        set.apps[HOME].visible = true;                                        // the launch failed: the page shows its toast
        set.apps.netflix = { name: 'Netflix', running: false, visible: false };
        set.apps.youtube = { name: 'YouTube', running: false, visible: false };
        run.tell({ apps: ['netflix', 'youtube'], closeAfter: ['0'], launched: ['netflix'], others: ['youtube'] });
        const told = Date.now();
        await sleep(tv(15000));
        let s = await run.status();
        assert.deepEqual(s.watching, ['netflix'], 'an app may take its time to show');
        await until(async () => (await run.status()).watching === null, 'the watch to be dropped');
        assert.ok(Date.now() - told >= tv(20000) - 5, 'not before 20 s');
        assert.ok(Date.now() - told < tv(20000 + 3000 + 2000), 'and not half an hour later');
        s = await run.status();
        assert.match(s.log.join('\n'), /thôi canh netflix: chưa hiện lần nào, màn hình chính vẫn đang hiện/);
        assert.equal(s.dropped, null, 'the TV knows the app: this is not "no such app"');
        assert.equal(run.launches.length, 0);

        // The watcher is free again: YouTube, opened with the remote, is found, and leaving it brings the home screen back.
        set.apps[HOME].visible = false;
        set.apps.youtube = { name: 'YouTube', running: true, visible: true };
        await until(async () => (await run.status()).watchingSeen, 'the guard to pick YouTube up');
        assert.deepEqual((await run.status()).watching, ['youtube']);
        close(set, 'youtube');
        await until(() => run.launches.length === 1, 'the home screen to be launched');
      });
    }

    it('The Frame: Art Mode ending later brings the home screen up again (the stuck watch used to forbid it)', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      await settled(run);
      set.apps[HOME].visible = true;
      set.apps.netflix = { name: 'Netflix', running: false, visible: false };
      run.tell({ apps: ['netflix'], closeAfter: ['0'], launched: ['netflix'], others: [] });
      await until(async () => (await run.status()).watching === null, 'the watch to be dropped', 8000);
      set.apps[HOME].visible = false;
      set.art = 'on';
      await until(async () => (await run.status()).art === 'on', '"on" to be known');
      set.art = 'off';
      await until(() => run.launches.length === 1, 'the home screen to be launched');
      assert.doesNotMatch((await logOf(run)).join('\n'), /app vừa mở chưa hiện/);
    });

    it('is kept while the home screen is not in front (an app that never says it is visible), and when it shows late', async (t) => {
      const { set, run } = await setup(t, { frame: false });
      set.apps[HOME].visible = false;
      set.apps.silent = { name: 'Silent', running: true, visible: false };   // YouTube on some TVs: running, never "visible"
      run.tell({ apps: ['silent'], closeAfter: ['0'], launched: ['silent'], others: [] });
      await sleep(tv(20000 + 3000 + 3000));
      let s = await run.status();
      assert.deepEqual(s.watching, ['silent']);
      assert.equal(s.watchingSeen, false);
      assert.ok(set.count('status:' + HOME) >= 1, 'the home screen was looked at');

      // A slow one: 25 s to its first picture, the home screen long gone from the screen. Watched like any other.
      set.apps.slow = { name: 'Slow', running: true, visible: false };
      run.tell({ apps: ['silent', 'slow'], closeAfter: ['0'], launched: ['slow'], others: [] });
      await sleep(tv(25000));
      set.apps.slow.visible = true;
      await onScreen(run);
      assert.deepEqual((await run.status()).watching, ['slow']);
      close(set, 'slow');
      await until(() => run.launches.length === 1, 'the home screen to be launched');
    });

    it("the page takes a failed launch back with 'stop' alone: forgotten at once, with a line in the log", async (t) => {
      const { set, run } = await setup(t, { frame: false });
      set.apps[HOME].visible = true;
      set.apps.netflix = { name: 'Netflix', running: false, visible: false };
      run.tell({ apps: ['netflix'], closeAfter: ['0'], launched: ['3201907018807', 'netflix'], others: [] });
      assert.deepEqual((await run.status()).watching, ['3201907018807', 'netflix']);
      run.tell({ apps: ['netflix'], closeAfter: ['0'], stop: ['1'] });
      const s = await run.status();
      assert.equal(s.watching, null);
      assert.match(s.log.join('\n'), /màn hình chính báo thôi canh netflix/);
      // Nothing was watched: 'stop' alone says nothing new, and the log stays quiet.
      run.tell({ stop: ['1'] });
      assert.equal((await logOf(run)).filter((l) => /báo thôi canh/.test(l)).length, 1);
    });
  });

  // Not done, on purpose: counting the TV's viewer (live TV, HDMI) as "the user moved on" when an app is left.
  it("the TV's viewer in front after an app was left does not keep the home screen away (many TVs show it after every exit)", async (t) => {
    const { set, run } = await setup(t, { frame: false });
    set.apps['org.tizen.tv-viewer'] = { name: 'TV', running: true, visible: false };
    set.apps.youtube = { name: 'YouTube', running: false, visible: false };
    const id = await open(set, run, undefined, { apps: ['3201907018807', 'youtube'], others: ['youtube'] });
    set.apps['org.tizen.tv-viewer'].visible = true;   // the app exits, and the TV falls back to its last source
    close(set, id);
    await until(() => run.launches.length === 1, 'the home screen to be launched');

    // The same for an app the guard found by itself.
    set.apps[HOME].visible = false;
    set.apps['org.tizen.tv-viewer'].visible = false;
    set.apps.youtube = { name: 'YouTube', running: true, visible: true };
    run.tell({ apps: ['3201907018807', 'youtube'], closeAfter: ['0'] });
    await until(async () => (await run.status()).watchingSeen, 'the guard to pick YouTube up');
    set.apps['org.tizen.tv-viewer'].visible = true;
    close(set, 'youtube');
    await until(() => run.launches.length === 2, 'the home screen to be launched again');
  });

  describe('The Frame: a launch the TV refuses or ignores is tried again, three times at most', SIDE_BY_SIDE, () => {
    it('refused once, then accepted', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      run.onLaunch = (n, ok, fail) => {
        if (n === 1) return fail({ name: 'UnknownError' });
        set.apps[HOME].visible = true;
        ok();
      };
      await settled(run);
      const id = await open(set, run);
      close(set, id);
      await until(() => run.launches.length === 2, 'a second launch');
      assert.ok(run.launches[1].at - run.launches[0].at >= tv(3000) - 5, 'three seconds apart');
      assert.match((await run.status()).log.join('\n'), /không mở được màn hình chính[^]*màn hình chính chưa lên: thử lại/);
      await sleep(tv(2 * 3000 + 1000));
      assert.equal(run.launches.length, 2, 'on screen now: no more');
    });
    it('accepted but never on screen: three more tries, then it gives up', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      run.onLaunch = (n, ok) => ok();
      await settled(run);
      const id = await open(set, run);
      close(set, id);
      await until(async () => tries(await logOf(run)) === 4, 'the first try and three more');
      await sleep(tv(2 * 3000 + 1000));
      assert.equal(tries(await logOf(run)), 4, 'and no fifth');
      // Four launches, unless this computer was too busy for a check to get its answers in time.
      assert.ok(run.launches.length >= 2 && run.launches.length <= 4, 'launches: ' + run.launches.length);
    });
    it('Art Mode comes on between two tries: the retry is dropped', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' });
      run.onLaunch = (n, ok) => { set.art = 'on'; ok(); };
      await settled(run);
      const id = await open(set, run);
      close(set, id);
      await until(() => run.launches.length === 1, 'a first launch');
      await sleep(tv(4 * 3000 + 2000));
      assert.equal(run.launches.length, 1);
    });
  });

  // ---- apps left hidden -------------------------------------------------------------------------------------------

  // Fifteen times faster than the rest: a minute on the TV is 0.4 s here.
  describe('apps hidden for closeAfter minutes are closed', SIDE_BY_SIDE, () => {
    const MINUTE = 400;
    const hiddenApps = (set, minutes) => {
      set.apps[HOME].visible = true;
      set.apps.hidden = { name: 'Hidden', running: true, visible: false };
      set.apps.stopped = { name: 'Stopped', running: false, visible: false };
      return { apps: ['hidden', 'stopped', 'never.installed'], closeAfter: [String(minutes)] };
    };
    it('another TV: the hidden one is closed, the others are left alone', async (t) => {
      const { set, run } = await setup(t, { frame: false }, { speed: 150 });
      run.tell(hiddenApps(set, 1));
      await until(() => set.deleted.length > 0, 'the hidden app to be closed');
      await sleep(2 * MINUTE);
      assert.deepEqual(set.deleted, ['hidden']);
      assert.match((await run.status()).log.join('\n'), /đóng Hidden chạy ngầm \(giải phóng RAM\): 200/);
    });
    it('The Frame showing art: nothing is closed, and the time in Art Mode does not count', async (t) => {
      const { set, run } = await setup(t, { frame: true, art: 'off' }, { speed: 150 });
      run.tell(hiddenApps(set, 2));
      await sleep(1.5 * MINUTE);    // seen hidden for a while already…
      set.art = 'on';
      await sleep(2.5 * MINUTE);    // …then Art Mode, for longer than the two minutes
      assert.deepEqual(set.deleted, []);
      set.art = 'off';
      const off = Date.now();
      await until(() => set.deleted.length > 0, 'the hidden app to be closed');
      assert.ok(Date.now() - off >= 2 * MINUTE - 20, 'two minutes after Art Mode ended, not sooner');
      assert.deepEqual(set.deleted, ['hidden']);
    });
  });

  // ---- what the home screen sends ------------------------------------------------------------------------------------

  it('the page and the service agree: what Platform sends is what the service reads', async (t) => {
    const { run } = await setup(t, { frame: true, art: 'off' });
    // platform.js as on a TV, its messages handed to this service the way Tizen hands them over.
    const pageTizen = {
      ApplicationControl: function (operation, uri, mime, category, data) { this.operation = operation; this.data = data; },
      ApplicationControlData: function (key, value) { this.key = key; this.value = value; },
      application: {
        getCurrentApplication: () => ({ appInfo: { id: HOME, packageId: 'ElegantFrm', version: '0.1.0' } }),
        launchAppControl(ctl, id, ok) {
          if (/operation\/service$/.test(ctl.operation)) {
            assert.equal(id, 'ElegantFrm.WatchService');
            run.data = ctl.data;
            run.service.onRequest();
          }
          if (ok) ok();
        },
        launch() {},
      },
    };
    const page = { TV_APPS: [], tizen: pageTizen };
    new Function('tizen', 'localStorage', 'setTimeout', PLATFORM).call(page, pageTizen, { getItem: () => null, setItem() {} }, () => {});
    const P = page.Platform;
    assert.equal(P.identity.appId, HOME, 'the id the service launches is the page\'s own');

    P.setKnownApps([{ id: 'org.tizen.netflix-app', storeId: '3201907018807' }, { id: 'abcDEF1234.DisneyPlus', storeId: '' }]);
    P.setServiceOption('closeAfter', 15);
    let s = await run.status();
    assert.equal(s.knownApps, 2);
    assert.equal(s.closeAfterMin, 15);
    assert.equal(s.frameGuard, true);
    P.setServiceOption('frameGuard', false);
    assert.equal((await run.status()).frameGuard, false);
    P.setServiceOption('frameGuard', true);
    assert.equal((await run.status()).frameGuard, true);

    P.launch('org.tizen.netflix-app', null, ['3201907018807', 'org.tizen.netflix-app'], true);
    assert.deepEqual((await run.status()).watching, ['3201907018807', 'org.tizen.netflix-app']);
    P.launch('abcDEF1234.DisneyPlus', null, ['', 'abcDEF1234.DisneyPlus'], false);
    s = await run.status();
    assert.equal(s.watching, null);
    assert.match(s.log.join('\n'), /màn hình chính vừa mở abcDEF1234\.DisneyPlus \(không canh\)/);
    P.watchTv(null, true);
    assert.deepEqual((await run.status()).watching, ['org.tizen.tv-viewer']);
    P.watchTv(null, false);
    s = await run.status();
    assert.equal(s.watching, null);
    assert.equal(s.knownApps, 2, 'the list went with every message');

    // The return-home setting, and the token that opens /api/local to this page and nobody else.
    assert.equal(s.returnHome, true);
    P.setServiceOption('returnHome', false);
    assert.equal((await run.status()).returnHome, false);
    P.setServiceOption('returnHome', true);
    s = await run.status();
    assert.equal(s.returnHome, true);
    assert.equal(s.paired, true);
    const inbox = (k) => new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: run.service._server.address().port, path: '/api/local/inbox?k=' + k, agent: false }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      }).on('error', reject);
    });
    assert.equal(await inbox(P.serviceKey()), 200);
    assert.equal(await inbox('0'.repeat(32)), 403);

    // A watched launch the TV refuses: the page takes it back, and the service is free at once.
    pageTizen.application.launchAppControl = ((service) => (ctl, id, ok, err) => (/operation\/service$/.test(ctl.operation) ? service(ctl, id, ok) : err(new Error('refused'))))(pageTizen.application.launchAppControl);
    pageTizen.application.launch = (id, ok, err) => err(new Error('no such app'));
    const errors = [];
    P.launch('org.tizen.netflix-app', (e) => errors.push(e.message), ['3201907018807', 'org.tizen.netflix-app'], true);
    s = await run.status();
    assert.deepEqual(errors, ['no such app']);
    assert.equal(s.watching, null);
    assert.match(s.log.join('\n'), /màn hình chính báo thôi canh org\.tizen\.netflix-app/);
  });

  it('app ids: any list the home screen sends is accepted, cleaned, and asked about a few at a time', async (t) => {
    const { set, run } = await setup(t, { frame: false });
    const ids = [];
    for (let i = 0; i < 60; i++) ids.push(i % 2 ? '32019070' + (10000 + i) : 'org.example.app' + i);
    ids.forEach((id) => { set.apps[id] = { running: false, visible: false }; });
    set.slow = 4;
    // 'others' before 'launched', duplicates, blanks, the home screen itself, things that are not ids
    run.data = message({ nonsense: ['x'], others: ids.concat([HOME, '', ids[3]]), apps: ids.concat(ids.slice(0, 10), [HOME, '', '  ', null, 7, {}]),
      closeAfter: ['0'], launched: ['', 'my.own.app'] });
    set.apps['my.own.app'] = { running: true, visible: true };
    run.service.onRequest();
    let s = await run.status();
    assert.equal(s.knownApps, 60);
    assert.deepEqual(s.watching, ['my.own.app']);
    await onScreen(run);

    close(set, 'my.own.app');
    await until(() => run.launches.length === 1, 'the home screen to be launched');
    assert.ok(ids.every((id) => set.count('status:' + id) >= 1), 'every other app was asked about');
    // four for the others, plus the watcher's own look at the home screen and its guard
    assert.ok(set.peak <= 6, 'a few requests at a time, saw ' + set.peak);

    // The same again with one of the sixty on screen: the user moved on, nothing is launched.
    set.apps[HOME].visible = false;
    set.apps['my.own.app'] = { running: true, visible: true };
    run.service.onRequest();
    await onScreen(run);
    set.apps[ids[41]].visible = true;
    close(set, 'my.own.app');
    await until(async () => /có app khác đang hiện/.test((await run.status()).log.join('\n')), 'the service to stand aside');
    assert.equal(run.launches.length, 1);

    // 'apps' alone replaces the list; without 'others', the other apps are the listed ones.
    run.tell({ apps: ['a', 'b', 'a'], closeAfter: ['7'] });
    s = await run.status();
    assert.equal(s.knownApps, 2);
    assert.equal(s.closeAfterMin, 7);
    set.apps.a = { running: true, visible: true };
    set.apps.b = { running: true, visible: false };
    run.tell({ apps: ['a', 'b'], closeAfter: ['7'], launched: ['a'] });
    await onScreen(run);
    set.apps.b.visible = true;
    close(set, 'a');
    await until(async () => (await logOf(run)).filter((l) => /có app khác đang hiện/.test(l)).length === 2, 'the service to stand aside again');
    assert.equal(run.launches.length, 1);
  });
});
