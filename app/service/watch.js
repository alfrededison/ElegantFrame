/*
 * The background service of the home screen. The rules it follows, and why: docs/ky-thuat.md.
 *
 *  - Brings the home screen back when an app opened from it is left (Samsung lets no installed app be the Home
 *    button). The page says which app it opens; the service asks the TV's REST API about it every 0.3 s. An app
 *    that only hides (Netflix…) counts as left after 1.2 s out of sight, 1.5 s on The Frame.
 *  - Watches apps opened elsewhere as well, and brings the home screen up when the TV comes on.
 *  - The Frame: in Art Mode the home screen is just as hidden as behind Smart Hub, and launching it would pull the
 *    TV out of Art Mode. So every launch is a checked one (frameLaunch), and "unknown" means "do not launch".
 *  - Closes apps that stay hidden too long.
 *  - Measures how busy the TV's processor is and how full its memory (loadOf).
 *  - Serves the setup page for phones on port 8702, and /status.
 *
 * Runs on the TV's Node 4: ES5 and CommonJS only.
 */

// ---- what the home screen sends: app-control data, every value a list of strings (readRequest) ----------------
//
//   apps        ids (store id or Tizen id) of the apps on this TV, most used first: what guard() and clean() look at
//   closeAfter  [minutes]: close an app hidden this long; 0 = never
//   frameGuard  ['1' | '0']: '0' = treat The Frame as any other TV. On until a message says otherwise
//   returnHome  ['1' | '0']: '0' = guard() picks up nothing. On until a message says otherwise
//   token       [secret]: what /api/local/… wants to see. Another app cannot replace it (setToken)
//   launched    ids of the app being opened now: watch it, and end any bring-the-home-screen-up sequence
//   others      ids that mean "the user moved on" when one is in front as the launched app is left. The TV's own
//               viewer is not among them: some TVs show it after every exit. Without this key: every id in apps
//               except the launched ones
//   stop        watch nothing, not even 'launched' (return-home is off, or the launch failed)
//
// The first five come with every message. Lists are cleaned (idList); unknown keys are ignored.

var http = require('http');
var crypto = null;
try { crypto = require('crypto'); } catch (e) { /* without it Art Mode stays unknown: a Frame is never brought home */ }

// For tests on a computer: a stand-in TV, a file for /proc/uptime, and waits SPEED times shorter. Unset on the TV.
var ENV = (typeof process !== 'undefined' && process.env) || {};
var TV_HOST = ENV.ELEGANTFRAME_TV_HOST || '127.0.0.1', TV_PORT = +ENV.ELEGANTFRAME_TV_PORT || 8001;
var ART_PATH = ENV.ELEGANTFRAME_ART_PATH || '/api/v2/channels/com.samsung.art-app?name=RWxlZ2FudEZyYW1lQXBw';   // "ElegantFrameApp"
var UPTIME_FILE = ENV.ELEGANTFRAME_UPTIME || '/proc/uptime';
var PROC = ENV.ELEGANTFRAME_PROC || '/proc';
var SPEED = +ENV.ELEGANTFRAME_SPEED || 1;
function t(ms) { return Math.max(1, Math.round(ms / SPEED)); }

// The app id in app/config.xml. A literal on purpose: a build under another package id changes both.
var HOME = 'ElegantFrm.Home';
var POLL_MS = t(300);     // Smart Hub flashes for at most this long after closing an app
var GIVE_UP_MS = t(30 * 60 * 1000);   // stop watching an app that never appeared (launch failed)
var PARALLEL = 4;         // the TV's API is never asked about more apps than this at once
var MAX_IDS = 300;

var watched = null;   // {ids: [storeId, tizenId], since, seenRunning, others, guard (true: found by guard())}
var released = [];    // ids of the app opened with 'stop': the user's own way out, not to be watched (guard)
// The setting (app-control key 'returnHome'): false = no app is picked up by guard(). On until the page says otherwise.
var returnHome = true;
var timer = null;
var known = [];       // ids of the TV's apps, most used first (sent by the home screen when it starts)
var started = Date.now(), log = [], openLog = [];

/** A line for /status, kept twice: with the app's name ({app}; shown with the PIN) and without. */
function note(what, app) {
  var time = new Date().toTimeString().slice(0, 8) + ' ';
  log.push(time + what.split('{app}').join(app === undefined ? '' : String(app)));
  openLog.push(time + what.split('{app}').join('app'));
  if (log.length > 40) { log.shift(); openLog.shift(); }
}

// How long the TV itself has been up (not this service): tells a fresh boot from a wake-up hours later.
var fs = null;
try { fs = require('fs'); } catch (e) { /* no fs in this runtime */ }
function tvUptimeS() {
  try { return Math.round(parseFloat(String(fs.readFileSync(UPTIME_FILE)).split(' ')[0])); } catch (e) { return null; }
}

/**
 * GET on the TV's own API: cb(parsed JSON | null, HTTP status), cb(null) when it did not answer in time. A new
 * connection each time (the TV closes it anyway) and our own timer (Node 4 has no timeout option).
 */
function tvGet(path, ms, cb) {
  var done = false, req = null;
  function finish(v, code) { if (!done) { done = true; clearTimeout(timeout); cb(v, code); } }
  var timeout = setTimeout(function () {
    finish(null);
    try { req.abort(); } catch (e) { /* already gone */ }
  }, ms);
  try {
    req = http.get({ host: TV_HOST, port: TV_PORT, path: path, agent: false, headers: { Connection: 'close' } },
      function (res) {
        var body = '';
        res.on('data', function (d) { if (body.length < 65536) body += d; });
        res.on('error', function () { finish(null); });
        res.on('end', function () {
          var j = null;
          try { j = JSON.parse(body); } catch (e) { /* not JSON */ }
          finish(j, res.statusCode);
        });
      });
    req.on('error', function () { finish(null); });
  } catch (e) { finish(null); }
}

/** cb({id, name, running, visible}); cb(null, true) when the TV has no such app; cb(null, false) when unsure. */
function status(id, cb) {
  tvGet('/api/v2/applications/' + encodeURIComponent(id), t(2500), function (j, code) {
    if (j && typeof j === 'object' && j.id) return cb(j, false);
    cb(null, code === 404 || !!(j && typeof j === 'object' && j.code === 404));
  });
}

/** The status of the first id the TV knows, else cb(null, unknown): true only when it denied every one of them. */
function appState(ids, cb) {
  var i = 0, unknown = ids.length > 0;
  (function next() {
    if (i >= ids.length) return cb(null, unknown);
    status(ids[i++], function (s, no) {
      if (s) return cb(s, false);
      if (!no) unknown = false;
      next();
    });
  })();
}

/** Asks about each app, PARALLEL at a time. each(id, status) returns true to stop; end(stopped) runs once. */
function scan(ids, each, end) {
  var i = 0, open = 0, over = false;
  function finish(stopped) { if (!over) { over = true; if (end) end(stopped); } }
  function one(id) {
    open++;
    status(id, function (s) {
      open--;
      if (over) return;
      if (each(id, s)) return finish(true);
      more();
    });
  }
  function more() {
    while (!over && open < PARALLEL && i < ids.length) one(ids[i++]);
    if (!open && i >= ids.length) finish(false);
  }
  more();
}

var HIDDEN_MS = t(1200);   // an app that stays out of sight this long was left (Back on Netflix only hides it)
// The Frame: longer, so that Art Mode has had time to report itself.
var FRAME_HIDDEN_MS = t(1500);
// TizenBrew and TizenTube close and restart themselves under the TV's debugger when Host PC IP is 127.0.0.1
// (selfDebug): they get this long to come back.
var RESTARTS = /^xvvl3S1/, RESTART_MS = t(10000);

/** cb(true) when any of these apps is on screen: the user went on to something else themselves. */
function anyVisible(ids, cb) {
  scan(ids, function (id, s) { return !!(s && s.visible); }, cb);
}

function launchHome(why) {
  if (!timer) return;   // the service has been told to stop (onExit): a check that was under way launches nothing
  note('về màn hình chính: ' + why);
  try { tizen.application.launch(HOME, function () {}, function () { note('không mở được màn hình chính'); }); } catch (e) { /* nothing to do */ }
}

function goHome(ids, others) {
  if (asFrame() !== false) return frameGoHome('đã thoát app', ids, others);
  status(HOME, function (me) {
    if (me && me.visible) return;
    anyVisible(others || [], function (busy) {
      if (busy) return note('có app khác đang hiện: không can thiệp');
      launchHome('đã thoát app');
    });
  });
}

// ---- The Frame: Art Mode ------------------------------------------------------------------------------
//
// The TV reports Art Mode on a channel of its own WebSocket server. This runtime has no WebSocket, so the client
// below speaks just enough of the protocol. It polls for /status, but a launch always asks anew (artFresh).
// Parts of this section are adapted from third-party code: see NOTICE.

var frame = null;     // true: The Frame · false: another TV · null: the TV has not said yet (nothing is launched)
// The setting. false: the way out for a Frame whose art channel never answers.
var frameGuard = true;
var artMode = 'unknown', artAt = 0, artWhy = 'chưa hỏi';   // 'on' | 'off' | 'unknown', since when, and how we know
var artKnown = null;  // the last 'on' or 'off' the TV said: "unknown" in between does not hide a change (artSet)
var ART_POLL_MS = t(3000), ART_REPLY_MS = t(2000), ART_FRESH_MS = t(2500), ART_RETRY_MS = t(4000), ART_MAX = 131072;
var artRunning = false, artConn = null, artQuery = null, artWaiting = [], artSeq = 0;
var artRetryTimer = null, artPumpTimer = null;

// Node 4 before 4.5 has no Buffer.alloc, and its Buffer.from is Uint8Array's, which does something else.
var newBuffer = typeof Buffer !== 'undefined' && typeof Buffer.alloc === 'function';
function bytes(n) {
  if (newBuffer) return Buffer.alloc(n);
  var b = new Buffer(n);
  b.fill(0);
  return b;
}
function utf8(s) { return newBuffer ? Buffer.from(s, 'utf8') : new Buffer(s, 'utf8'); }

/** What the TV is for every decision below: true / false / null as `frame`, but false whenever the guard is off. */
function asFrame() { return frameGuard ? frame : false; }

function setFrameGuard(on) {
  if (on === frameGuard) return;
  frameGuard = on;
  note('frameGuard: ' + (on ? 'bật' : 'tắt (The Frame cũng coi như TV thường)'));
  if (on) {
    if (frame && timer) artStart();   // (otherwise the next read of the TV's description starts it)
    return;
  }
  // A check under way ends undecided: whoever asked for it tries again, and finds the other path.
  if (gate) gate.cancel('frameGuard tắt', 'wait');
  artStop('frameGuard tắt');
}

function setReturnHome(on) {
  if (on === returnHome) return;
  returnHome = on;
  note('về màn hình chính khi thoát app: ' + (on ? 'bật' : 'tắt (không canh app nào)'));
  // What guard() found by itself is let go; an app the home screen has just announced is the page's own business.
  if (!on && watched && watched.guard) watched = null;
}

function artSet(value, why) {
  var was = artMode;
  artMode = value;
  artAt = Date.now();
  artWhy = why;
  if (value !== was) note('Art Mode: ' + value + ' (' + why + ')');
  if (value !== 'off' && gate) gate.cancel('Art Mode: ' + value, value === 'on' ? 'no' : 'wait');
  if (value === 'unknown') return;
  // "On", then "off" (with or without "unknown" in between): Art Mode has just ended.
  var before = artKnown;
  artKnown = value;
  if (before === 'on' && value === 'off') artWake();
}

function artFinish(waiters, value) {
  waiters.forEach(function (w) {
    if (w.done) return;
    w.done = true;
    clearTimeout(w.timer);
    try { w.cb(value); } catch (e) { /* the asker's own trouble */ }
  });
}

/** What was known is not any more. Everyone waiting is told value: 'unknown', or 'on' when the TV itself said so. */
function artForget(why, value) {
  var q = artQuery, waiting = artWaiting;
  artQuery = null;
  artWaiting = [];
  if (q) clearTimeout(q.timer);
  clearTimeout(artPumpTimer);
  artPumpTimer = null;
  artSet(value || 'unknown', why);
  if (q) artFinish(q.waiters, value || 'unknown');
  artFinish(waiting, value || 'unknown');
}

function artLost(conn, why) {
  if (artConn !== conn) return;
  artConn = null;
  clearTimeout(conn.timer);
  clearInterval(conn.poll);
  try { if (conn.socket) conn.socket.destroy(); } catch (e) { /* closed */ }
  try { if (conn.req.destroy) conn.req.destroy(); else conn.req.abort(); } catch (e) { /* closed */ }
  artForget(why);
  if (artRunning) artRetryTimer = setTimeout(artConnect, ART_RETRY_MS);
}

/** One WebSocket frame to the TV (a client masks what it sends). */
function artSend(conn, opcode, payload) {
  if (artConn !== conn || !conn.socket) return false;
  try {
    var n = payload.length, extra = n < 126 ? 0 : 2, at = 2 + extra, i;
    if (n > 65535) throw new Error('too long');
    var f = bytes(at + 4 + n), mask = crypto.randomBytes(4);
    f[0] = 0x80 | opcode;
    f[1] = 0x80 | (extra ? 126 : n);
    if (extra) f.writeUInt16BE(n, 2);
    mask.copy(f, at);
    for (i = 0; i < n; i++) f[at + 4 + i] = payload[i] ^ mask[i % 4];
    conn.socket.write(f);
    return true;
  } catch (e) {
    artLost(conn, 'không gửi được');
    return false;
  }
}

/** Sends one "is Art Mode on?" with an id of its own; only the reply carrying that id counts as the answer. */
function artAsk(conn, waiters) {
  if (artConn !== conn || !conn.ready || artQuery) return;
  var q = artQuery = { id: '', waiters: waiters || [], timer: null };
  try {
    q.id = 'elegantframe-' + Date.now() + '-' + (++artSeq) + '-' + crypto.randomBytes(4).toString('hex');
  } catch (e) { return artLost(conn, 'không tạo được mã hỏi'); }
  var msg = { method: 'ms.channel.emit', params: { event: 'art_app_request', to: 'broadcast',
    data: JSON.stringify({ request: 'get_artmode_status', id: q.id, request_id: q.id }) } };
  if (!artSend(conn, 1, utf8(JSON.stringify(msg)))) return;   // artLost has told the waiters
  q.timer = setTimeout(function () {
    if (artQuery !== q) return;
    artQuery = null;
    artSet('unknown', 'TV không trả lời');
    artFinish(q.waiters, 'unknown');
    artPumpSoon();
  }, ART_REPLY_MS);
}

function artPump() {
  artPumpTimer = null;
  if (!artWaiting.length || artQuery) return;   // a question is out: its answer (or timeout) pumps again
  var waiters = artWaiting;
  artWaiting = [];
  if (!artConn || !artConn.ready) return artFinish(waiters, 'unknown');
  artAsk(artConn, waiters);
}

function artPumpSoon() {
  if (!artPumpTimer && artWaiting.length) artPumpTimer = setTimeout(artPump, 0);
}

/** Asks the TV now: cb('on' | 'off' | 'unknown'). Never a remembered answer. */
function artFresh(cb) {
  if (!artRunning || !artConn || !artConn.ready) return cb('unknown');
  var w = { cb: cb, done: false, timer: null };
  w.timer = setTimeout(function () { if (!w.done) artForget('hỏi quá lâu'); }, ART_FRESH_MS);
  artWaiting.push(w);
  artPumpSoon();
}

function artMessage(conn, text) {
  var msg, d;
  try { msg = JSON.parse(text); } catch (e) { return; }
  if (!msg || typeof msg !== 'object') return;
  if (msg.event === 'ms.channel.ready') {
    if (conn.ready) return;
    conn.ready = true;
    clearTimeout(conn.timer);
    artAsk(conn);
    conn.poll = setInterval(function () { if (artWaiting.length) artPump(); else artAsk(conn); }, ART_POLL_MS);
    return;
  }
  if (msg.event === 'go_to_standby') return artForget('TV sắp ngủ');
  if (msg.event !== 'd2d_service_message') return;
  try { d = typeof msg.data === 'string' ? JSON.parse(msg.data) : msg.data; } catch (e) { return; }
  if (!d || typeof d !== 'object') return;
  var value = d.value || d.status, isStatus = d.event === 'get_artmode_status' || d.event === 'artmode_status';
  if (isStatus && artQuery && (d.request_id || d.id) === artQuery.id) {
    if (value !== 'on' && value !== 'off') return artForget('TV trả lời lạ');
    var q = artQuery;
    artQuery = null;
    clearTimeout(q.timer);
    artSet(value, 'TV trả lời');
    artFinish(q.waiters, value);
    return artPumpSoon();
  }
  // What the TV announces by itself (or answers to somebody else) can forbid a launch, never allow one.
  if (d.event === 'go_to_standby') return artForget('TV sắp ngủ');
  if (value === 'on' && (isStatus || d.event === 'artmode_changed' || d.event === 'art_mode_changed')) {
    return artForget('TV báo vào Art Mode', 'on');
  }
  if (d.event === 'artmode_changed' || d.event === 'art_mode_changed') {
    artForget('TV báo đổi Art Mode');
    artAsk(conn);   // it has just changed: ask at once rather than at the next poll
  }
}

/** Bytes from the TV: unmasked frames; text messages may come in pieces, pings are answered. */
function artReceive(conn, chunk) {
  if (artConn !== conn) return;
  if (conn.input.length + chunk.length > ART_MAX + 16) return artLost(conn, 'TV gửi quá dài');
  conn.input = Buffer.concat([conn.input, chunk]);
  while (artConn === conn && conn.input.length >= 2) {
    var b = conn.input, fin = (b[0] & 0x80) !== 0, op = b[0] & 0x0f, len = b[1] & 0x7f, at = 2;
    if ((b[0] & 0x70) || (b[1] & 0x80)) return artLost(conn, 'TV gửi khung lạ');
    if (len === 126) {
      if (b.length < 4) return;
      len = b.readUInt16BE(2);
      at = 4;
    } else if (len === 127) {
      if (b.length < 10) return;
      if (b.readUInt32BE(2) !== 0) return artLost(conn, 'TV gửi quá dài');
      len = b.readUInt32BE(6);
      at = 10;
    }
    if (len > ART_MAX) return artLost(conn, 'TV gửi quá dài');
    if (op >= 8 && (!fin || len > 125)) return artLost(conn, 'TV gửi khung lạ');
    if (b.length < at + len) return;
    var payload = b.slice(at, at + len);
    conn.input = b.slice(at + len);
    if (op === 8) return artLost(conn, 'TV đóng kênh');
    if (op === 9) artSend(conn, 10, payload);
    else if (op === 1 || op === 2) {            // a message starts (binary ones are read and dropped)
      if (conn.parts) return artLost(conn, 'TV gửi khung lạ');
      conn.parts = [payload];
      conn.size = len;
      conn.text = op === 1;
    } else if (op === 0) {
      if (!conn.parts) return artLost(conn, 'TV gửi khung lạ');
      conn.parts.push(payload);
      conn.size += len;
      if (conn.size > ART_MAX) return artLost(conn, 'TV gửi quá dài');
    } else if (op !== 10) return artLost(conn, 'TV gửi khung lạ');
    if (op <= 2 && fin) {
      var whole = conn.parts.length === 1 ? conn.parts[0] : Buffer.concat(conn.parts, conn.size);
      conn.parts = null;
      if (conn.text) artMessage(conn, whole.toString('utf8'));
    }
  }
}

function artConnect() {
  artRetryTimer = null;
  if (!artRunning || artConn) return;
  var conn = artConn = { ready: false, socket: null, req: null, input: bytes(0), parts: null, size: 0, text: false,
    timer: null, poll: null };
  try {
    var key = crypto.randomBytes(16).toString('base64');
    var accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    conn.req = http.request({ host: TV_HOST, port: TV_PORT, method: 'GET', path: ART_PATH, agent: false,
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key } });
    conn.req.on('upgrade', function (res, socket, head) {
      if (artConn !== conn) { try { socket.destroy(); } catch (e) { /* closed */ } return; }
      conn.socket = socket;
      if (res.statusCode !== 101 || String(res.headers.upgrade || '').toLowerCase() !== 'websocket' ||
          res.headers['sec-websocket-accept'] !== accept) return artLost(conn, 'TV không mở kênh Art Mode');
      socket.on('data', function (c) { artReceive(conn, c); });
      socket.on('error', function () { artLost(conn, 'mất kênh Art Mode'); });
      socket.on('end', function () { artLost(conn, 'mất kênh Art Mode'); });
      socket.on('close', function () { artLost(conn, 'mất kênh Art Mode'); });
      if (head && head.length) artReceive(conn, head);
    });
    conn.req.on('response', function (res) {
      try { res.resume(); } catch (e) { /* nothing to read */ }
      artLost(conn, 'TV không mở kênh Art Mode');
    });
    conn.req.on('error', function () { artLost(conn, 'không nối được kênh Art Mode'); });
    // Connected is not enough: the channel has to say it is ready.
    conn.timer = setTimeout(function () { artLost(conn, 'kênh Art Mode không sẵn sàng'); }, ART_REPLY_MS);
    conn.req.end();
  } catch (e) { artLost(conn, 'không nối được kênh Art Mode'); }
}

function artStart() {
  if (artRunning) return;
  if (!crypto || typeof Buffer === 'undefined') return artSet('unknown', 'thiếu crypto hoặc Buffer');
  artRunning = true;
  artConnect();
}

function artStop(why) {
  artRunning = false;
  clearTimeout(artRetryTimer);
  artRetryTimer = null;
  if (artConn) artLost(artConn, why);
  artKnown = null;   // nobody is listening from here on: what comes after a new start is not a change
}

// ---- The Frame: the checked launch ------------------------------------------------------------------

var GATE_MS = t(15000);    // a check that has not finished by then is dropped
var RETRY_MS = t(3000), FRAME_RETRIES = 3;   // a launch the TV refused or ignored is tried again
var gate = null;           // the one check under way: {cancel(why, result)}
var homeSeq = 0, homeTimer = null;
var onReads = 0;           // how many times in a row the TV has just said its power is "on"
var BUSY = 'có app khác đang hiện';   // why a check said no: the user is in another app (bringHome ends on it)

/**
 * The Frame: launches the home screen only when, in this order: power read "on" twice in a row; Art Mode asked now
 * and "off"; the home screen hidden, the left app still out of sight and no other app in front; power still "on";
 * Art Mode asked again and still "off". Any news of Art Mode or power meanwhile cancels it.
 * cb(result, why): 'launched' · 'wait' (could not tell, worth another try) · 'no'.
 */
function frameLaunch(why, ids, others, cb) {
  if (gate) return cb('wait', 'đang kiểm tra dở');
  var g = gate = {};
  var deadline = setTimeout(function () { end('wait', 'kiểm tra quá lâu'); }, GATE_MS);
  function live() { return gate === g; }
  function end(result, reason) {
    if (!live()) return;
    gate = null;
    clearTimeout(deadline);
    cb(result, reason);
  }
  g.cancel = function (reason, result) { end(result || 'no', reason); };

  function artOff(next) {
    artFresh(function (a) {
      if (!live()) return;
      if (a !== 'off') return end(a === 'on' ? 'no' : 'wait', 'Art Mode: ' + a + (a === 'on' ? '' : ' (' + artWhy + ')'));
      next();
    });
  }
  function screen() {
    status(HOME, function (me) {
      if (!live()) return;
      if (!me) return end('wait', 'TV không cho biết màn hình chính đang hiện hay khuất');
      if (me.visible) return end('no', 'màn hình chính đang hiện');
      appState(ids || [], function (app) {
        if (!live()) return;
        if (app && app.visible) {
          // Back in front (it only blinked, or Art Mode ended on it): keep watching it.
          if (!watched) watched = { ids: ids, since: Date.now(), seenRunning: true, others: others || [] };
          return end('no', 'app vừa thoát lại đang hiện');
        }
        anyVisible(others || [], function (busy) {
          if (!live()) return;
          if (busy) return end('no', BUSY);
          powerState(function (state) {
            if (!live()) return;
            if (state !== 'on') return end(state ? 'no' : 'wait', 'nguồn: ' + (state || 'TV không trả lời'));
            artOff(launch);
          });
        });
      });
    });
  }
  function launch() {
    // Not in this turn: a "going to Art Mode" from the TV that is already in the socket's buffer still cancels.
    setTimeout(function () {
      if (!live()) return;
      gate = null;
      clearTimeout(deadline);
      launchHome(why);
      cb('launched');
    }, 0);
  }

  if (frame === null) return end('wait', 'TV chưa cho biết có phải The Frame không');
  if (power !== 'on') return end('no', 'nguồn: ' + power);
  if (onReads < 2) return end('wait', 'nguồn chưa báo "on" hai lần liền');
  artOff(screen);
}

/** Ends whatever is on its way to bringing the home screen up: the user (or the TV) has moved on. */
function stopHome(why) {
  wakeAt = 0;
  homeSeq++;
  clearTimeout(homeTimer);
  homeTimer = null;
  if (gate) gate.cancel(why);
}

/** The Frame, after an app was left: the checked launch, and again RETRY_MS later if it had no effect. */
function frameGoHome(why, ids, others) {
  var my = ++homeSeq, left = FRAME_RETRIES;
  clearTimeout(homeTimer);
  (function attempt() {
    // The TV has answered meanwhile, and it is not a Frame; or the guard has been switched off.
    if (asFrame() === false) return goHome(ids, others);
    frameLaunch(why, ids, others, function (result, reason) {
      if (homeSeq !== my) return;
      if (result !== 'launched') note('không về màn hình chính: ' + reason);
      if (result === 'no' || !left) return;
      homeTimer = setTimeout(function () {
        if (homeSeq !== my) return;
        status(HOME, function (me) {
          if (homeSeq !== my || (me && me.visible)) return;
          left--;
          if (result === 'launched') note('màn hình chính chưa lên: thử lại');
          attempt();
        });
      }, RETRY_MS);
    });
  })();
}

// ---- guard: an app on screen that the home screen did not open --------------------------------

var GUARD_MIN = t(3000), GUARD_MAX = t(12000), guardEvery = GUARD_MIN, guardAt = 0, guardBusy = false;

/** Every few seconds while nothing is watched: is the home screen up? If not, which app is? */
function guard() {
  if (!returnHome) return;   // leaving an app is the user's own business: nothing is picked up
  if (guardBusy || !known.length || Date.now() - guardAt < guardEvery) return;
  if (asFrame() && artMode === 'on') return;   // The Frame showing art: no app is in front, and the TV is left in peace
  guardAt = Date.now();
  guardBusy = true;
  status(HOME, function (me) {
    // One request while home is up. And the user is back: an app that was opened with 'stop' is like any other again.
    if (me && me.visible) { guardEvery = GUARD_MIN; guardBusy = false; released = []; return; }
    var i = 0;
    (function next() {
      if (watched) { guardBusy = false; return; }
      if (i >= known.length) {   // nothing of ours in front (HDMI, Smart Hub, another app): look less often
        guardEvery = Math.min(GUARD_MAX, guardEvery * 2);
        guardBusy = false;
        return;
      }
      var id = known[i++];
      if (released.indexOf(id) !== -1) return next();   // opened without return-home: leaving it is not our business
      status(id, function (s) {
        if (!s || !s.visible) return next();
        if (!returnHome) { guardBusy = false; return; }   // switched off while this look was under way
        watched = { ids: [id], since: Date.now(), seenRunning: true, guard: true,
          others: known.filter(function (x) { return x !== id; }) };
        guardEvery = GUARD_MIN;
        guardBusy = false;
        note('canh {app} (không mở từ màn hình chính)', s.name || id);
      });
    })();
  });
}

// ---- power: the TV going to sleep -----------------------------------------------------------------

var POWER_MS = t(1500), powerAt = 0, power = 'on', selfDebug = false;

/** Reads the TV's own description of itself: cb(PowerState or null). Also learns whether this is The Frame. */
function powerState(cb) {
  tvGet('/api/v2/', t(1500), function (j) {
    var d = j && j.device;
    if (!d || typeof d !== 'object') return cb(null);
    // Host PC IP 127.0.0.1 (stored reversed on some TVs): TizenBrew and TizenTube restart under the debugger.
    selfDebug = d.developerMode === '1' && (d.developerIP === '127.0.0.1' || d.developerIP === '1.0.0.127');
    // A TV that answers without the field is not a Frame; one that has not answered yet stays unknown.
    if (d.FrameTVSupport === 'true' || d.FrameTVSupport === true) {
      if (!frame) note('TV này là The Frame: hỏi Art Mode trước khi mở màn hình chính');
      frame = true;
    } else if (frame === null) frame = false;
    if (asFrame() && timer) artStart();   // (not once the service has been told to stop, nor with the guard off)
    cb(d.PowerState || null);
  });
}

/** Leaving "on": put the home screen in front now, so the TV starts with it next time (not on The Frame). */
function checkPower() {
  if (Date.now() - powerAt < POWER_MS) return;
  powerAt = Date.now();
  powerState(function (state) {
    onReads = state === 'on' ? onReads + 1 : 0;
    if (state !== 'on' && gate) gate.cancel('nguồn: ' + (state || 'TV không trả lời'), state ? 'no' : 'wait');
    if (!state || state === power) return;
    // A Frame leaving Art Mode can say "on" and then "standby" for a moment: "on" counts from the second read.
    if (asFrame() !== false && state === 'on' && onReads < 2) return;
    note('nguồn: ' + power + ' -> ' + state);
    var leaving = power === 'on';
    power = state;
    watched = null;
    released = [];
    if (!leaving) return bringHome('TV vừa bật');   // back from standby: the TV shows Smart Hub or the last app
    // The Frame: a short press of power is Art Mode, and launching anything then would take the TV out of it.
    if (asFrame() !== false) return stopHome('nguồn: ' + state);
    status(HOME, function (me) { if (!me || !me.visible) launchHome('TV sắp tắt'); });
  });
}

var wakeAt = 0, wakeEnds = 0, wakeTimers = [];
var WAKE_TRIES = [1500, 4000, 8000, 12000, 16000, 20000].map(t);
// A cold boot: the TV's own UI, Smart Hub and its "last app" keep coming up for longer than after a wake-up.
var BOOT_TRIES = [3000, 8000, 15000, 25000, 40000, 55000].map(t), BOOT_S = 180;
var WAKE_LAUNCHES = 3;   // at most this many launches per wake-up: never a fight with the TV

/**
 * Right after the TV comes on: puts the home screen in front and keeps it there for a short while, because Smart
 * Hub, the TV's last app or the TV picture may come up after it. Ends when the user opens anything from it, or when
 * the service was paused in between.
 *
 * The Frame: every launch is a checked one, so a Frame that starts or wakes in Art Mode stays there. An app of the
 * list in front ends the sequence: the home screen then comes back when that app is left.
 */
function bringHome(why, tries) {
  var at = wakeAt = Date.now(), seen = [], launches = 0;
  tries = tries || WAKE_TRIES;
  var until = tries[tries.length - 1] + t(10000);
  wakeEnds = at + until;
  wakeTimers.forEach(function (x) { clearTimeout(x); });
  wakeTimers = tries.map(function (ms, i) {
    return setTimeout(function () {
      if (power !== 'on' || wakeAt !== at || Date.now() - at > until) return;
      status(HOME, function (me) {
        if (wakeAt !== at) return;
        var visible = !!(me && me.visible);
        function saw(what) {
          seen.push(Math.round(ms * SPEED / 1000) + 's ' + what);
          if (i === tries.length - 1) { note(why + ', kiểm tra: ' + seen.join(' · ')); wakeAt = 0; }
        }
        if (asFrame() === false) {
          if (!visible && launches < WAKE_LAUNCHES) { launches++; launchHome(why); }
          return saw(visible ? 'hiện' : 'khuất');
        }
        if (visible) return saw('hiện');
        if (launches > FRAME_RETRIES) return saw('khuất');
        var inFront = watched ? known.concat(watched.ids) : known;
        frameLaunch(why, null, inFront, function (result, reason) {
          if (wakeAt !== at) return;
          if (result === 'launched') launches++;
          if (reason === BUSY) {
            wakeAt = 0;
            return note(why + ': ' + BUSY + ', không can thiệp');
          }
          saw(result === 'launched' ? 'khuất' : 'khuất, không mở (' + reason + ')');
        });
      });
    }, ms);
  });
}

// An app the home screen has just opened needs this long to show itself. Until then nothing says the screen is taken.
var launchAt = 0, LAUNCH_QUIET_MS = t(20000);

/**
 * The Frame: Art Mode has just ended with the power on. This is how a Frame is "switched on" (a short press of power
 * only goes in and out of Art Mode), so it counts as a wake-up. Not while a sequence is under way, and not right
 * after a launch from the home screen: that is the user's own doing.
 * artKnown is kept on purpose when the service was paused (tick() resets the rest): a Frame that froze the service
 * while showing art and lets it run again on the way out has just been switched on.
 */
function artWake() {
  var why = 'Art Mode vừa tắt', now = Date.now(), no = '';
  if (asFrame() !== true) return;
  if (power !== 'on') no = 'nguồn: ' + power;
  else if (wakeAt && now < wakeEnds) no = 'đang kiểm tra sau khi TV bật';
  else if (now - launchAt < LAUNCH_QUIET_MS) no = 'vừa mở app từ màn hình chính';
  else if (watched && !watched.seenRunning) no = 'app vừa mở chưa hiện';
  if (no) return note(why + ': không đưa màn hình chính lên (' + no + ')');
  bringHome(why);
}

// ---- apps left running in the background: close them after a while to free the TV's memory ---------

var MINUTE = t(60000), CLEAN_MS = MINUTE, cleanAt = 0, closeAfter = 5 * MINUTE, hiddenSince = {};

function closeApp(id, name) {
  try {
    var req = http.request({ host: TV_HOST, port: TV_PORT, path: '/api/v2/applications/' + encodeURIComponent(id),
      method: 'DELETE', agent: false, headers: { Connection: 'close' } }, function (res) {
      res.resume();
      note('đóng {app} chạy ngầm (giải phóng RAM): ' + res.statusCode, name || id);
    });
    req.on('error', function () {});
    req.setTimeout(3000, function () { req.abort(); });
    req.end();
  } catch (e) { /* nothing to do */ }
}

/** Once a minute: an app that has stayed hidden for closeAfter (Netflix only hides when you leave it) gets closed. */
function clean() {
  if (!closeAfter || !known.length || Date.now() - cleanAt < CLEAN_MS) return;
  cleanAt = Date.now();
  // The Frame showing art (or not known to have stopped): every app is hidden then, and nobody left any of them.
  if (asFrame() !== false && artMode !== 'off') { hiddenSince = {}; return; }
  scan(known, function (id, s) {
    if (!s || !s.running || s.visible) { delete hiddenSince[id]; return; }
    if (watched && watched.ids.indexOf(id) !== -1) return;   // just left: tick() decides about going home first
    if (!hiddenSince[id]) hiddenSince[id] = Date.now();
    else if (Date.now() - hiddenSince[id] >= closeAfter) { delete hiddenSince[id]; closeApp(id, s.name); }
  });
}

// ---- load: how busy the processor is and how full the memory, of the whole TV ------------------------------------
//
// Read every 5 s and kept by the minute for an hour, with the apps in front: whoever wonders why the TV was slow looks
// after the fact. Not the load average, which stays high on a Samsung TV that has nothing to do.

var LOAD_MS = t(5000), FIRST_MS = t(2000), LOAD_MINUTES = 60, loadAt = 0, cpuLast = null, cpuNow = null, ramNow = null;
var minutes = [];         // [{at, apps: [{name} | null], cpu: [%], ram: [%]}], a value for every 5 s, oldest first
var PEAK_READS = 6;       // a minute with fewer is no peak: opening any app keeps the processor busy for a moment
var opened = null;        // {ids, left}: the app opened with 'stop'. Not watched, only asked for its name (askOpened)
var procTold = {};

/** Why a number is missing, said once for each file. */
function procTrouble(name, why) {
  if (!procTold[name]) note('không đọc được /proc/' + name + ': ' + why);
  procTold[name] = true;
}

function readProc(name) {
  try { return String(fs.readFileSync(PROC + '/' + name)); } catch (e) {
    procTrouble(name, e && (e.code || e.message));
    return '';
  }
}

/** How much of the time since the last call the cores were at work, in %; null on the first call. */
function readCpu() {
  // "cpu  user nice system idle iowait irq softirq steal …": what follows is counted in user already
  var n = readProc('stat').split('\n')[0].split(/\s+/).slice(1, 9).map(Number), last = cpuLast;
  var total = n.reduce(function (a, b) { return a + b; }, 0), idle = n[3] + n[4];
  if (!(total >= 0) || n.length !== 8) {
    cpuLast = null;
    procTrouble('stat', 'không như chờ đợi');
    return null;
  }
  cpuLast = { total: total, idle: idle };
  if (!last || total <= last.total) return null;
  return Math.max(0, Math.min(100, Math.round(100 - 100 * (idle - last.idle) / (total - last.total))));
}

/** {percent, usedMb, totalMb}, or null. "Used" is what apps cannot get any more: caches do not count. */
function readRam() {
  var text = readProc('meminfo');
  function mb(name) {
    var m = new RegExp('^' + name + ':\\s+(\\d+) kB', 'm').exec(text);
    return m ? m[1] / 1024 : null;
  }
  var total = mb('MemTotal'), free = mb('MemAvailable');
  if (!total || free === null) {
    procTrouble('meminfo', 'thiếu MemTotal hoặc MemAvailable');
    return null;
  }
  return { percent: Math.round(100 - 100 * free / total), usedMb: Math.round(total - free), totalMb: Math.round(total) };
}

/**
 * What the minutes keep of an app (watched or opened): {name}, filled in later. The TV tells the name only once the app
 * is on screen, and a TV that is slow to open an app is slow because of it.
 */
function labelOf(app) { return app.label || (app.label = { name: '' }); }

/**
 * The TV's answer about an app (s: its status), for its label. False once it has been out of sight for a minute, in which
 * the TV has answered all along: a TV too busy for that says nothing about the app, and the count (awaySince) starts afresh.
 */
function sighted(app, s) {
  var now = Date.now();
  if (s && s.visible) {
    labelOf(app).name = s.name;
    app.awaySince = 0;
    return true;
  }
  if (!app.awaySince || now < app.awaySince) app.awaySince = now;
  return now - app.awaySince <= MINUTE;
}

/** Is the app opened with 'stop' still in front? For the minutes alone: nothing is ever launched or closed on this answer. */
function askOpened() {
  var o = opened;
  if (!o || watched) return;
  // Asleep, or a Frame showing art: every app is hidden then and nobody left this one. Asked again afterwards.
  if (power !== 'on' || (asFrame() && artMode === 'on')) {
    o.left = true;
    o.awaySince = 0;
    return;
  }
  appState(o.ids, function (s, unknown) {
    if (opened !== o) return;
    if (!s && !unknown) { o.awaySince = 0; return; }   // a TV too busy to answer: the app is taken to be where it was
    if (!sighted(o, s)) opened = null;   // no more questions
    o.left = !!labelOf(o).name && !(s && s.visible);   // (without a name yet: it is still starting)
  });
}

// The home screen says when the TV is at its limit, as it then answers the remote late (listenFor hands it on): from
// HIGH_ON % on, HIGH_READS reads in a row, because opening any app keeps the processor busy for a moment. While the home
// screen starts, when everybody waits for it, one read is enough. Over once it was below HIGH_OFF % as many times.
var HIGH_ON = 80, HIGH_OFF = 60, HIGH_READS = 2, HIGH_KEPT = 10;
var high = null;          // {at, since, seen, percent (the most), starting}, while it lasts
var highs = [];           // the last ones that are over, for /status
var highRun = 0;          // reads in a row that speak for a change
var homeAt = 0;           // when the home screen was loaded

function isStarting() { return homeAt > 0 && Math.abs(Date.now() - homeAt) < MINUTE; }

function watchHigh(reads) {
  var now = Date.now();
  if (cpuNow === null) return endHigh();   // the service was paused, or cannot read it: not known
  if (high) {
    high.seen = now;
    high.percent = Math.max(high.percent, cpuNow);
  }
  highRun = (high ? cpuNow < HIGH_OFF : cpuNow >= HIGH_ON) ? highRun + reads : 0;
  if (highRun < (!high && isStarting() ? 1 : HIGH_READS)) return;
  if (high) return endHigh();
  highRun = 0;
  high = { at: new Date(now).toString(), since: now, seen: now, percent: cpuNow, starting: isStarting() };
  arrived();
}

function endHigh() {
  highRun = 0;
  if (!high) return;
  highs.push({ at: high.at, seconds: Math.max(0, Math.round((high.seen - high.since) / 1000)), percent: high.percent, starting: high.starting });
  if (highs.length > HIGH_KEPT) highs.shift();
  high = null;
  arrived();
}

/** The home screen has just been loaded: the last read counts at once. */
function homeStarts() {
  homeAt = Date.now();
  if (!high && cpuNow !== null) watchHigh(1);
}

function measure() {
  var now = Date.now(), gap = now - loadAt;
  // (below 0: the TV's clock was set back.) The first number takes two reads: the second one does not wait as long.
  if (gap >= 0 && gap < (cpuNow === null && cpuLast ? FIRST_MS : LOAD_MS)) return;
  loadAt = now;
  // A TV that is overloaded lets this service wait as well: such a read stands for all the time since the last one, or
  // the worst moments would be the ones that do not count. After more than a minute the service was paused. At least one:
  // the first number comes after FIRST_MS.
  var times = 1;
  if (gap > MINUTE) cpuLast = null;
  else if (gap > 0) times = Math.max(1, Math.round(gap / LOAD_MS));
  cpuNow = readCpu();
  ramNow = readRam();
  watchHigh(times);
  minutes = minutes.filter(function (m) { return m.at <= now && now - m.at <= LOAD_MINUTES * MINUTE; });
  var minute = minutes[minutes.length - 1];
  // A minute that begins with a long wait began with it, not at the end of it: else it would take in up to two minutes.
  if (!minute || now - minute.at >= MINUTE) minutes.push(minute = { at: now - (times - 1) * LOAD_MS, apps: [], cpu: [], ram: [] });
  var front = watched || (opened && !opened.left ? opened : null);
  var label = front && front.label !== null ? labelOf(front) : null;
  while (times--) {
    minute.apps.push(label);
    if (cpuNow !== null) minute.cpu.push(cpuNow);
    if (ramNow) minute.ram.push(ramNow.percent);
  }
  askOpened();
}

/** The app that was in front at most of the reads; null when at most of them there was none the service knew. */
function mostSeen(labels) {
  var count = {}, best = '';
  count['app '] = 0;
  labels.forEach(function (label) {
    var name = (label && label.name) || '', key = 'app ' + name;
    count[key] = (count[key] || 0) + 1;
    if (count[key] > count['app ' + best]) best = name;
  });
  return best || null;
}

/** The minute of the last hour with the highest average (the latest of equals): {percent, agoMin, app}, or null. */
function peak(key, full) {
  var best = null, most = 0;
  minutes.forEach(function (m) {
    if (m[key].length < PEAK_READS) return;
    var average = m[key].reduce(function (a, b) { return a + b; }, 0) / m[key].length;
    if (average >= most) { best = m; most = average; }
  });
  if (!best) return null;
  var app = mostSeen(best.apps);
  return { percent: Math.round(most), agoMin: Math.ceil((Date.now() - best.at) / MINUTE), app: app && !full ? NEEDS_PIN : app };
}

/** For the settings sheet (GET /api/local/load) and /status. */
function loadOf(full) {
  return { cpu: cpuNow, ram: ramNow, cpuPeak: peak('cpu', full), ramPeak: peak('ram', full) };
}

// ---- web server on port 8702: setup from a phone or laptop, and a status page ---------------------------------
//
//   GET  /                      the setup page (sent here by the home screen)
//   GET  /status                what the service is doing; app names only with ?pin=…
//   GET  /api/state?pin=…       what is set now, or will be (stateNow); state.config is what a backup file holds
//   POST /api/profile?pin=…     city, birthdays, web sites (JSON)
//   POST /api/photo?pin=…       {kind: 'family', data: 'data:image/jpeg;base64,…'}
//   POST /api/clear-photos?pin=…
//   POST /api/theme?pin=…       a theme of the family's own (app/js/customtheme.js), its picture in it
//   POST /api/drop-theme?pin=…  {id}
//   POST /api/restore?pin=…     the configuration out of a backup file: {settings, home, location, birthdays, sites, themes}
//   /api/local/…?k=…            only for the home screen: from the TV itself, with its token
//     POST page                 the setup page, as text
//     POST state                {pin, state}
//     GET  inbox                {items, upto, more, run, ready}; reading removes nothing. ready false: the service
//                               started anew and needs page and state again
//     GET  arrivals?seen=n      {n, receiving, waiting, last, cpu}: what phones are sending, and the % when the TV is at its
//                               limit (else 0); answered when n changes (listenFor). start=1: the page has just been loaded
//     GET  load                 how busy the TV is (loadOf)
//     POST ack                  {upto, run}: everything up to that number is stored, and only now dropped
//
// Refused: a Host that is a name (a web page pointing its own name at the TV), and on the PIN routes the Origin of
// another site or a body that is not JSON. Only /api/local/… allows cross-origin access (the page is file://).

var page = '', pin = '', tvState = null, BODY_MAX = 6 * 1048576;
var SMALL_MAX = 65536;   // what the phone posts besides pictures: a name, a city and thirty birthdays fit many times
// A theme has a picture of 140 000 characters at most (PICTURE_MAX in customtheme.js); a backup has all four themes.
var LARGE_MAX = { '/api/photo': BODY_MAX, '/api/theme': 163840, '/api/restore': 1048576 };
var token = '', tokenFrom = '', tokenRefused = false;   // the home screen's secret, and who set it (setToken)
// What phones sent and the home screen has not stored yet. In memory only, so kept small: when it is full a phone is
// told to wait (503, full: true).
var inbox = [], inboxSeq = 0, inboxBytes = 0;
var INBOX_MAX = 40, INBOX_SMALL = 8, INBOX_BYTES = 24 * 1048576, TAKE_BYTES = 4 * 1048576;
var PHOTO = /^data:image\/(jpeg|png|webp);base64,/;

/** A picture as a data URL, base64 all the way: what the home screen can turn back into a file (atob). */
function isPhoto(data) {
  if (typeof data !== 'string') return false;
  var m = PHOTO.exec(data.slice(0, 40));
  if (!m) return false;
  var from = m[0].length, to = data.length, i, c;
  if (to > from && data.charCodeAt(to - 1) === 61) to--;   // '=' twice at most, at the end
  if (to > from && data.charCodeAt(to - 1) === 61) to--;
  if (to <= from || (to - from) % 4 === 1) return false;
  for (i = from; i < to; i++) {   // (a loop, not a pattern: megabytes of it, on the TV's old engine)
    c = data.charCodeAt(i);
    if (!((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 43 || c === 47)) return false;
  }
  return true;
}

function isThemeId(id) { return typeof id === 'string' && /^own-[a-z0-9]{1,20}$/.test(id); }

var CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type' };

function send(res, code, type, body, extra) {
  var head = { 'Content-Type': type, 'Cache-Control': 'no-store' }, k;
  if (res.elegantCors) for (k in CORS) head[k] = CORS[k];
  if (extra) for (k in extra) head[k] = extra[k];
  res.writeHead(code, head);
  res.end(body);
}

function json(res, code, obj, extra) { send(res, code, 'application/json; charset=utf-8', JSON.stringify(obj), extra); }

/** cb(text), or cb(null) for a body over max bytes (BODY_MAX when left out). */
function readBody(req, res, cb, max) {
  var chunks = [], size = 0, done = false;
  // The callback runs from an event, outside the try of the request handler: whatever it throws ends here, not in
  // the death of the whole service.
  function finish(body) {
    if (done) return;
    done = true;
    try { cb(body); } catch (e) { try { json(res, 500, { error: 'Lỗi dịch vụ' }); } catch (x) { /* closed */ } }
  }
  req.on('data', function (c) {
    if (done) return;
    size += c.length;
    if (size > (max || BODY_MAX)) { finish(null); try { req.destroy(); } catch (e) { /* closed */ } return; }
    chunks.push(c);
  });
  req.on('end', function () {
    if (done) return;
    var text = null;
    try {
      text = typeof Buffer !== 'undefined' && chunks.length && typeof chunks[0] !== 'string'
        ? Buffer.concat(chunks).toString('utf8') : chunks.join('');
    } catch (e) { /* too much for this runtime: answered like a body that is too large */ }
    finish(text);
  });
  req.on('error', function () { finish(null); });
}

function address(req) { return String((req.socket && req.socket.remoteAddress) || ''); }

function isLocal(req) {
  var a = address(req);
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

function query(url, key) {
  var m = new RegExp('[?&]' + key + '=([^&]*)').exec(url);
  try { return m ? decodeURIComponent(m[1]) : ''; } catch (e) { return ''; }
}

/** The Host a browser sent is an address (or localhost), with or without a port. No Host at all: not a browser. */
function hostIsAddress(req) {
  var host = String(req.headers.host || '').toLowerCase();
  if (!host) return true;
  return /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\]|localhost)(:\d{1,5})?$/.test(host);
}

/** A browser on another site says so in Origin; the setup page served from here sends its own, or none. */
function sameSite(req) {
  var origin = req.headers.origin;
  return origin === undefined || origin === 'http://' + String(req.headers.host || '');
}

function isJson(req) { return /^application\/json\b/i.test(String(req.headers['content-type'] || '')); }

/**
 * caller: who the TV says sent the message (callerAppId). The home screen can always set the token; anybody else only
 * while there is none, or by repeating their own (a TV may not name the caller, or name it its own way). A token
 * taken back from another caller takes page and PIN with it: the home screen sends them again.
 */
function setToken(value, caller) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(value)) return;
  var from = typeof caller === 'string' ? caller : '';
  if (token && from !== tokenFrom) {
    if (from !== HOME) {
      if (!tokenRefused) note('mã của màn hình chính: bỏ qua mã do app khác gửi');
      tokenRefused = true;
      return;
    }
    page = '';
    pin = '';
  }
  token = value;
  tokenFrom = from;
}

// ---- wrong PINs: 6 digits are a gate only while guesses are few ----------------------------------------------
//
// PIN_TRIES misses from one address, or PIN_TOTAL in all, close the PIN routes (429) for LOCK_MS, then twice as long
// each time, LOCK_MAX_MS at most; an hour without a miss starts afresh. /api/local/… is never locked.

var PIN_TRIES = 5, PIN_TOTAL = 20, PIN_ADDRS = 64;
var LOCK_MS = t(30000), LOCK_MAX_MS = t(3600000), LOCK_FORGET_MS = t(3600000);
var missAll = { n: 0, level: 0, until: 0, at: 0 }, missBy = {}, missAddrs = 0;

function missBucket(req) {
  var key = 'a ' + address(req), now = Date.now(), k;
  if (missBy[key]) return missBy[key];
  if (missAddrs >= PIN_ADDRS) {   // drop the ones that have been quiet; still too many: they share one count
    for (k in missBy) {
      if (now >= missBy[k].until && now - missBy[k].at > LOCK_FORGET_MS) { delete missBy[k]; missAddrs--; }
    }
    if (missAddrs >= PIN_ADDRS) key = 'the rest';
    if (missBy[key]) return missBy[key];
  }
  missAddrs++;
  return (missBy[key] = { n: 0, level: 0, until: 0, at: 0 });
}

/** now: the time the request is judged by, so that the wait it is told is the whole lock. */
function missed(b, limit, who, now) {
  if (b.at && now - b.at > LOCK_FORGET_MS) { b.n = 0; b.level = 0; }
  b.at = now;
  if (++b.n < limit) return;
  var ms = Math.min(LOCK_MAX_MS, LOCK_MS * Math.pow(2, b.level));
  b.n = 0;
  b.level++;
  b.until = now + ms;
  note('sai mã PIN ' + limit + ' lần (' + who + '): khóa cài đặt bằng điện thoại ' + Math.round(ms * SPEED / 1000) + ' giây');
}

/** The PIN routes: true when this request may go on; otherwise it has been answered (503, 429 or 401). */
function pinOk(req, res, given) {
  // Nothing published (the service has just been started, and keeps nothing across a restart): not a wrong PIN.
  if (!pin) {
    json(res, 503, { error: 'TV chưa sẵn sàng. Mở màn hình chính trên TV, chờ vài giây rồi thử lại.', notReady: true });
    return false;
  }
  var mine = missBucket(req), now = Date.now(), until = Math.max(mine.until, missAll.until);
  if (now >= until) {
    if (given === pin) { mine.n = 0; mine.level = 0; return true; }
    if (given) {   // (asking without a PIN is not a guess)
      missed(mine, PIN_TRIES, 'một máy', now);
      missed(missAll, PIN_TOTAL, 'mọi máy', now);
      until = Math.max(mine.until, missAll.until);
    }
  }
  if (now < until) {
    var wait = Math.max(1, Math.ceil((until - now) * SPEED / 1000));
    json(res, 429, { error: 'Nhập sai mã PIN quá nhiều lần. Chờ một lúc rồi thử lại.', locked: true, retryAfterS: wait },
      { 'Retry-After': String(wait) });
    return false;
  }
  json(res, 401, { error: 'Sai mã PIN. Xem mã trên TV: Cài đặt → Điện thoại / máy tính.' });
  return false;
}

// ---- the inbox -------------------------------------------------------------------------------------------------

/** false when there is no room: the phone is told, and tries again once the home screen has taken what waits. */
function queue(item) {
  var size = item.type === 'photo' ? item.data.length : JSON.stringify(item).length;
  if (item.type === 'photo' || size > SMALL_MAX ? (inbox.length >= INBOX_MAX || (inbox.length && inboxBytes + size > INBOX_BYTES))
    : inbox.length >= INBOX_MAX + INBOX_SMALL) return false;
  item.seq = ++inboxSeq;
  item.size = size;
  inbox.push(item);
  inboxBytes += size;
  arrived();   // also for one whose phone was silent too long and had been given up (receive)
  return true;
}

/** The oldest items, TAKE_BYTES at most (always one). seq and run let the page skip what it has stored already. */
function inboxBatch() {
  var items = [], bytes = 0, i;
  for (i = 0; i < inbox.length; i++) {
    if (items.length && bytes + inbox[i].size > TAKE_BYTES) break;
    bytes += inbox[i].size;
    items.push(inbox[i]);
  }
  return { items: items, upto: items.length ? items[items.length - 1].seq : 0, more: items.length < inbox.length,
    run: started };
}

/**
 * What is set, for the setup page: with what still waits here laid over it. Without that a page opened again would fill
 * its form with the old lists, and the next save would undo what was sent before.
 */
function stateNow() {
  var waiting = inbox.filter(function (it) { return it.type === 'profile' || it.type === 'restore'; });
  if (!waiting.length) return tvState;
  var now = Object.assign({}, tvState);
  waiting.forEach(function (it) {
    var d = it.data, part = {};
    now.config = Object.assign({}, now.config);
    if (it.type === 'restore') {   // as restore() in profile.js: without birthdays there are none, but sites and themes stay
      now.birthdays = [];
      Object.keys(d).forEach(function (k) { if (d[k] || (k !== 'sites' && k !== 'themes')) now.config[k] = d[k]; });
    }
    if (d.location && typeof d.location === 'object') part.location = d.location;
    if (Array.isArray(d.birthdays)) part.birthdays = d.birthdays;
    if (Array.isArray(d.sites)) {
      part.sites = d.sites.filter(function (s) { return s && typeof s === 'object'; }).map(function (s) { return { name: s.name, url: s.url }; });
    }
    Object.assign(now, part);
    Object.assign(now.config, part);
  });
  return now;
}

function inboxAck(upto) {
  var before = inbox.length;
  while (inbox.length && inbox[0].seq <= upto) inboxBytes -= inbox.shift().size;
  if (inbox.length !== before) arrived();
}

// What became of it, as the home screen says with its ack ({stored, lost: [{what, why}]}; report in app/js/profile.js):
// the TV's screen has room for a few words only, the rest is read in /status. Kinds and numbers, no names.
var LOST_KEPT = 10;
var received = { last: null, lost: [] };

function reported(r) {
  function words(v) { return typeof v === 'string' ? v.slice(0, 120) : ''; }
  if (!r || typeof r !== 'object') return;
  var at = new Date().toString();
  if (words(r.stored)) received.last = { at: at, stored: words(r.stored) };
  (Array.isArray(r.lost) ? r.lost : []).slice(0, LOST_KEPT).forEach(function (l) {
    if (!l || !words(l.what)) return;
    received.lost.push({ at: at, what: words(l.what), why: words(l.why) });
    if (received.lost.length > LOST_KEPT) received.lost.shift();
    note('điện thoại gửi: TV không lưu được ' + words(l.what) + ' (' + words(l.why) + ')');
  });
}

// ---- what is on its way: the home screen shows it while it lasts ------------------------------------------------
//
// The home screen looks into the inbox every 20 s only. So that it can say at once that something is coming, it also
// leaves a question open here (GET arrivals), which is answered when something changes, or after LISTEN_MS.

var LISTEN_MS = t(25000), STALL_MS = t(10000);
var arrivals = 0;       // counts the changes: what the home screen has seen last
var receiving = 0;      // bodies from phones that are still coming in
var listener = null;    // {res, timer}: the open question, one at most
var telling = null;

function answerListener() {
  clearTimeout(telling);
  telling = null;
  if (!listener) return;
  var asked = listener;
  listener = null;
  clearTimeout(asked.timer);
  try {
    json(asked.res, 200, { n: arrivals, receiving: receiving, waiting: inbox.length, last: inboxSeq, cpu: high ? high.percent : 0 });
  } catch (e) { /* closed */ }
}

/** Something changed. Told a moment later: a body that ends and the item made of it are one change. */
function arrived() {
  arrivals++;
  if (!telling) telling = setTimeout(answerListener, 0);
}

function listenFor(res, seen) {
  answerListener();   // an earlier question: its page has been loaded again since
  listener = { res: res, timer: setTimeout(answerListener, LISTEN_MS) };
  if (seen !== String(arrivals)) answerListener();
}

/**
 * A phone has begun to send. It counts until the function this returns is called, or the phone is gone, or has sent
 * nothing for STALL_MS (out of the Wi-Fi's reach: nothing else tells).
 */
function receive(req) {
  var over = false, timer = setTimeout(done, STALL_MS);
  function done() {
    if (over) return;
    over = true;
    clearTimeout(timer);
    receiving--;
    arrived();
  }
  receiving++;
  arrived();
  req.on('data', function () {
    if (over) return;
    clearTimeout(timer);
    timer = setTimeout(done, STALL_MS);
  });
  req.on('aborted', done);
  req.on('close', done);
  return done;
}

// The fields are explained in docs/ky-thuat.md. full === false (no PIN given): no app is named.
var NEEDS_PIN = '(thêm ?pin=<mã PIN trên TV> để xem)';

function statusOf(full) {
  return {
    since: new Date(started).toString(), power: power, powerOnReads: onReads, frame: frame, frameGuard: frameGuard,
    returnHome: returnHome, art: artMode, artAgeS: artAt ? Math.round((Date.now() - artAt) / 1000) : null, artWhy: artWhy,
    watching: watched ? (full ? watched.ids : NEEDS_PIN) : null, watchingSeen: watched ? !!watched.seenRunning : null,
    dropped: dropped && !full ? { ids: NEEDS_PIN, at: dropped.at } : dropped, load: loadOf(full),
    knownApps: known.length, tvUptimeS: tvUptimeS(), closeAfterMin: closeAfter / MINUTE, inbox: inbox.length, received: received,
    cpuHigh: { now: high ? { at: high.at, percent: high.percent, starting: high.starting } : null, last: highs },
    setupReady: !!(page && pin), paired: !!token, full: full, log: full ? log : openLog
  };
}
// Only for running this file under Node on a computer (tests/): what /status?pin=… answers, without the PIN.
module.exports._status = function () { return statusOf(true); };

function handle(req, res) {
  var url = req.url || '/', path = url.split('?')[0], method = req.method;
  var local = path.indexOf('/api/local/') === 0;
  res.elegantCors = local;
  if (!hostIsAddress(req)) return send(res, 403, 'text/plain; charset=utf-8', 'Mở trang này bằng địa chỉ IP của TV.');
  if (method === 'OPTIONS') return send(res, local ? 204 : 403, 'text/plain', '');
  if (method === 'GET' && (path === '/' || path === '/index.html')) {
    return page ? send(res, 200, 'text/html; charset=utf-8', page)
      : send(res, 503, 'text/plain; charset=utf-8', 'Mở màn hình chính trên TV một lần rồi tải lại trang này.');
  }
  if (method === 'GET' && path === '/status') {
    var full = /[?&]pin=/.test(url);
    if (full && !sameSite(req)) return json(res, 403, { error: 'Không hiểu yêu cầu' });
    if (full && !pinOk(req, res, query(url, 'pin'))) return;
    return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(statusOf(full), null, 1));
  }

  if (local) {
    if (!isLocal(req)) return json(res, 403, { error: 'chỉ dành cho TV' });
    // On the TV is not enough: so is every other app, and every page in the TV's browser.
    if (!token || query(url, 'k') !== token) return json(res, 403, { error: 'chỉ dành cho màn hình chính', paired: !!token });
    if (path === '/api/local/inbox' && method === 'GET') {
      var box = inboxBatch();
      box.ready = !!(page && pin);   // false: this service was started anew and has yet to be given page and PIN
      return json(res, 200, box);
    }
    if (path === '/api/local/arrivals' && method === 'GET') {
      if (query(url, 'start')) homeStarts();
      return listenFor(res, query(url, 'seen'));
    }
    if (path === '/api/local/load' && method === 'GET') return json(res, 200, loadOf(true));
    if (method !== 'POST') return json(res, 405, {});
    return readBody(req, res, function (body) {
      if (body === null) return json(res, 413, { error: 'quá lớn' });
      if (path === '/api/local/page') { page = body; return json(res, 200, { ok: true }); }
      var d = null;
      try { d = JSON.parse(body); } catch (e) { /* answered below */ }
      if (!d || typeof d !== 'object') return json(res, 400, {});
      if (path === '/api/local/state') {
        var next = typeof d.pin === 'number' ? String(d.pin) : d.pin;
        if (typeof next === 'string' && /^[0-9A-Za-z]{4,32}$/.test(next) && next !== pin) {
          pin = next;
          missAll = { n: 0, level: 0, until: 0, at: 0 };   // a new PIN: what was guessed at the old one is history
          missBy = {};
          missAddrs = 0;
        }
        if (d.state && typeof d.state === 'object') tvState = d.state;
        return json(res, 200, { ok: true });
      }
      if (path === '/api/local/ack') {
        // run: which start of the service handed the items out. After another one the numbers name other items.
        if (typeof d.upto === 'number' && (d.run === undefined || d.run === started)) inboxAck(d.upto);
        reported(d.report);
        return json(res, 200, { ok: true, pending: inbox.length });
      }
      json(res, 404, {});
    });
  }

  if (path.indexOf('/api/') === 0) {
    if (!sameSite(req)) return json(res, 403, { error: 'Không hiểu yêu cầu' });
    if (!pinOk(req, res, query(url, 'pin'))) return;
    if (method === 'GET' && path === '/api/state') return json(res, 200, { state: stateNow(), pending: inbox.length });
    if (method !== 'POST') return json(res, 405, { error: 'Không hiểu yêu cầu' });
    if (!isJson(req)) return json(res, 415, { error: 'Dữ liệu không hợp lệ' });
    var bodyDone = receive(req);
    return readBody(req, res, function (body) {
      bodyDone();   // (the home screen is told once this function is through, of the new item too: arrived)
      if (body === null) return json(res, 413, { error: path === '/api/photo' || path === '/api/theme' ? 'Ảnh quá lớn' : 'Dữ liệu không hợp lệ' });
      var d = null, item = null;
      try { d = body ? JSON.parse(body) : {}; } catch (e) { /* answered below */ }
      if (!d || typeof d !== 'object' || Array.isArray(d)) return json(res, 400, { error: 'Dữ liệu không hợp lệ' });
      if (path === '/api/profile') item = { type: 'profile', data: d };
      else if (path === '/api/photo' && (d.kind === undefined || d.kind === 'family') && isPhoto(d.data)) {
        item = { type: 'photo', kind: 'family', data: d.data };
      } else if (path === '/api/clear-photos') item = { type: 'clearPhotos' };
      // Only what is plainly no theme is refused here: the home screen looks at every value (CustomTheme.clean).
      else if (path === '/api/theme' && isThemeId(d.id) && typeof d.base === 'string' && (d.picture === undefined || isPhoto(d.picture))) {
        item = { type: 'theme', data: d };
      } else if (path === '/api/drop-theme' && isThemeId(d.id)) item = { type: 'dropTheme', id: d.id };
      else if (path === '/api/restore' && d.settings && typeof d.settings === 'object') item = { type: 'restore', data: d };
      else return json(res, 400, { error: 'Không hiểu yêu cầu' });
      if (!queue(item)) {
        return json(res, 503, { error: 'TV chưa nhận kịp những gì đã gửi. Mở màn hình chính trên TV rồi thử lại.',
          full: true, pending: inbox.length }, { 'Retry-After': '20' });
      }
      note('nhận từ điện thoại: ' + path.slice(5));
      json(res, 200, { ok: true, pending: inbox.length });
    }, LARGE_MAX[path] || SMALL_MAX);
  }
  send(res, 404, 'text/plain', 'not found');
}

try {
  var server = http.createServer(function (req, res) {
    try { handle(req, res); } catch (e) { try { json(res, 500, { error: String(e && e.message) }); } catch (x) { /* closed */ } }
  });
  server.on('error', function () { /* port taken: no setup page or status page */ });
  // ELEGANTFRAME_PORT: only for running this file under Node on a computer (tests/); 0 = any free port.
  var port = parseInt(ENV.ELEGANTFRAME_PORT, 10);
  server.listen(port >= 0 ? port : 8702);
  module.exports._server = server;
} catch (e) { /* no server support */ }

var lastTick = Date.now();
// An app the TV does not know never shows up: such a watch ends after this long, so that guard() can go on.
var UNKNOWN_MS = t(10000), dropped = null;
var STUCK_MS = t(3000);   // how often the home screen is looked at while a launched app has yet to show itself

function tick() {
  // Paused by the system for a while: every "since when" is stale, so the counts start afresh.
  var now = Date.now();
  if (now - lastTick > 3000) {
    note('dịch vụ vừa bị tạm dừng ' + Math.round((now - lastTick) / 1000) + ' giây');
    if (watched) { watched.hiddenSince = 0; watched.goneSince = 0; watched.unknownSince = 0; watched.awaySince = 0; }
    if (opened) opened.awaySince = 0;
    hiddenSince = {};
    onReads = 0;
    stopHome('dịch vụ vừa bị tạm dừng');
  }
  lastTick = now;
  checkPower();
  measure();
  if (power === 'on') clean();
  if (!watched) return guard();
  if (Date.now() - watched.since > GIVE_UP_MS && !watched.seenRunning) { watched = null; return; }
  var w = watched;
  // Announced, never seen, and the home screen is in front: the launch failed or the user backed out.
  if (!w.seenRunning && now - w.since > LAUNCH_QUIET_MS && now - (w.homeAskedAt || 0) >= STUCK_MS) {
    w.homeAskedAt = now;
    status(HOME, function (me) {
      if (watched !== w || w.seenRunning || !me || !me.visible) return;
      watched = null;
      note('thôi canh {app}: chưa hiện lần nào, màn hình chính vẫn đang hiện', w.ids[w.ids.length - 1]);
    });
  }
  appState(w.ids, function (s, unknown) {
    if (watched !== w) return;   // the home screen has opened another app meanwhile: this answer is about the old one
    if (!s) {
      // "No such app" from the TV, for every id, and for UNKNOWN_MS on end. A TV that does not answer starts the count afresh.
      if (!unknown) { w.unknownSince = 0; w.awaySince = 0; return; }
      if (!w.unknownSince) { w.unknownSince = Date.now(); return; }
      if (Date.now() - w.unknownSince < UNKNOWN_MS) return;
      dropped = { ids: w.ids, at: new Date().toTimeString().slice(0, 8) };
      watched = null;
      return note('thôi canh {app}: TV không biết app này', w.ids.join(', '));
    }
    w.unknownSince = 0;
    var inSight = sighted(w, s);
    if (s.visible) { watched.seenRunning = true; watched.hiddenSince = 0; watched.goneSince = 0; return; }
    // It does not come up. What the TV has been busy with is not this app's doing, even if it is opened after all one day.
    if (!inSight && !w.seenRunning) w.label = null;
    if (s.running && !watched.seenRunning) return;        // still starting
    var ids = watched.ids, others = watched.others;
    if (!s.running && watched.seenRunning) {              // it ran and now it is gone: the user closed it
      if (selfDebug && watched.ids.some(function (id) { return RESTARTS.test(id); })) {
        if (!watched.goneSince) { watched.goneSince = Date.now(); return; }   // …unless it is restarting itself
        if (Date.now() - watched.goneSince < RESTART_MS) return;
      }
      if (asFrame() !== false) {                          // The Frame: Art Mode may be what closed it. Let it say so first
        if (!watched.goneSince) { watched.goneSince = Date.now(); return; }
        if (Date.now() - watched.goneSince < FRAME_HIDDEN_MS) return;
      }
      watched = null;
      return goHome(ids, others);
    }
    if (s.running && watched.seenRunning) {               // running but out of sight
      if (!watched.hiddenSince) watched.hiddenSince = Date.now();
      else if (Date.now() - watched.hiddenSince >= (asFrame() === false ? HIDDEN_MS : FRAME_HIDDEN_MS)) {
        watched = null;
        goHome(ids, others);
      }
    }
  });
}

/** A list of app ids as the home screen sent it, made safe to use: see the top of this file. */
function idList(value) {
  var out = [], seen = {}, i, id;
  if (!value || typeof value === 'string' || !value.length) return out;
  for (i = 0; i < value.length && out.length < MAX_IDS; i++) {
    id = typeof value[i] === 'string' ? value[i].trim() : '';
    if (!id || id.length > 200 || id === HOME || seen['id ' + id]) continue;
    seen['id ' + id] = true;
    out.push(id);
  }
  return out;
}

/** Takes what the home screen sent with this start; returns how many items there were (0: the TV started us). */
function readRequest() {
  try {
    var req = tizen.application.getCurrentApplication().getRequestedAppControl();
    var data = (req && req.appControl && req.appControl.data) || [];
    var got = {};
    data.forEach(function (d) { if (d && typeof d.key === 'string') got['key ' + d.key] = d.value || []; });
    if (got['key apps']) known = idList(got['key apps']);
    if (got['key closeAfter']) closeAfter = Math.max(0, parseInt(got['key closeAfter'][0], 10) || 0) * MINUTE;
    if (got['key frameGuard']) setFrameGuard(got['key frameGuard'][0] !== '0');
    if (got['key returnHome']) setReturnHome(got['key returnHome'][0] !== '0');
    if (got['key token']) setToken(got['key token'][0], req.callerAppId);
    var ids = idList(got['key launched']), stop = !!got['key stop'];
    if (ids.length || stop) {
      // The user opened something from the home screen, watched or not: no more bringing the home screen up.
      stopHome('vừa mở app từ màn hình chính');
      if (ids.length) {
        launchAt = Date.now();
        note('màn hình chính vừa mở {app}' + (stop ? ' (không canh)' : ''), ids[ids.length - 1]);
      } else if (watched) {
        note('màn hình chính báo thôi canh {app}', watched.ids[watched.ids.length - 1]);   // a launch that failed
      }
    }
    if (stop) {
      // With 'stop' guard() must not find the launched app a moment later and watch it after all.
      released = ids.length ? ids : (watched ? watched.ids : released);
      opened = ids.length ? { ids: ids, left: false } : null;
      watched = null;
    } else if (ids.length) {
      released = [];
      opened = null;
      watched = { ids: ids, since: Date.now(), seenRunning: false,
        others: idList(got['key others'] || known).filter(function (id) { return ids.indexOf(id) === -1; }) };
    } else if (got['key others'] && watched) {
      watched.others = idList(got['key others']);
    }
    return data.length;
  } catch (e) { return 0; }   // started without data
}

module.exports.onStart = function () {
  var up = tvUptimeS();
  note('dịch vụ bắt đầu (TV đã chạy ' + up + ' giây)');
  var sent = readRequest();
  // Started by the TV itself right after it booted (on-boot="true"): nothing on screen is the user's choice yet.
  if (!sent && up !== null && up < BOOT_S) bringHome('TV vừa khởi động', BOOT_TRIES);
  if (!timer) timer = setInterval(tick, POLL_MS);
};

module.exports.onRequest = function () {
  readRequest();
  if (!timer) timer = setInterval(tick, POLL_MS);
};

module.exports.onExit = function () {
  if (timer) clearInterval(timer);
  timer = null;
  stopHome('dịch vụ dừng');
  wakeTimers.forEach(function (x) { clearTimeout(x); });
  wakeTimers = [];
  artStop('dịch vụ dừng');
  answerListener();
};
