'use strict';
// Input: one handler stack over the remote's keys, with stand-ins for document, window and tizen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'input.js'), 'utf8');
const OK = 13, SPACE = 32, LEFT = 37, RIGHT = 39, BACK = 10009;

/**
 * input.js as the page runs it. press/release send key events (press(code, true) = an auto-repeat keydown);
 * fire sends any other document or window event. options: tv: false = no tizen; session: an object that stands
 * in for sessionStorage and outlives the load (a reload), or null for a page that has none; clock: {now} read by
 * Date.now().
 */
function load(options) {
  options = options || {};
  const listeners = {};
  const listen = (where) => (type, fn) => { (listeners[where + ':' + type] = listeners[where + ':' + type] || []).push(fn); };
  const registered = [];
  const root = { addEventListener: listen('window') };
  if (options.tv !== false) {
    root.tizen = { tvinputdevice: { registerKey: (name) => { if (name === 'ChannelUp') throw new Error('no such key'); registered.push(name); } } };
  }
  const session = options.session === undefined ? {} : options.session;
  if (session) {
    root.sessionStorage = {
      getItem: (k) => (k in session ? session[k] : null),
      setItem: (k, v) => { session[k] = String(v); },
      removeItem: (k) => { delete session[k]; }
    };
  } else {
    Object.defineProperty(root, 'sessionStorage', { get() { throw new Error('denied'); } });
  }
  const clock = options.clock || { now: 0 };
  const document = { addEventListener: listen('document') };
  new Function('document', 'tizen', 'Date', SRC).call(root, document, root.tizen, { now: () => clock.now });
  const key = (type, keyCode, repeat) => {
    const e = { keyCode, repeat: !!repeat, prevented: false, preventDefault() { this.prevented = true; } };
    (listeners['document:' + type] || []).forEach((fn) => fn(e));
    return e;
  };
  return {
    Input: root.Input, registered, listeners, session,
    press: (code, repeat) => key('keydown', code, repeat),
    release: (code) => key('keyup', code),
    fire: (where, type) => (listeners[where + ':' + type] || []).forEach((fn) => fn({ type }))
  };
}

/** A handler that writes down what it gets. */
function recorder(log, name, swallow) {
  return (action, phase) => { log.push((name ? name + ' ' : '') + action + ' ' + phase); return swallow === true; };
}

test('input: a held key is down, then repeat, then up; the next press is down again', () => {
  const { Input, press, release } = load();
  const log = [];
  Input.on(recorder(log));
  press(RIGHT); press(RIGHT); press(RIGHT); release(RIGHT);
  press(RIGHT); release(RIGHT);
  assert.deepEqual(log, ['right down', 'right repeat', 'right repeat', 'right up', 'right down', 'right up']);
});

test('input: held is per action: Enter and Space are both OK, other keys do not disturb it', () => {
  const { Input, press, release } = load();
  const log = [];
  Input.on(recorder(log));
  press(OK); press(LEFT); press(SPACE); release(LEFT); press(OK);
  assert.deepEqual(log, ['ok down', 'left down', 'ok repeat', 'left up', 'ok repeat']);
});

test('input: the handler gets the event; mapped keys are taken from the browser, others are left alone', () => {
  const { Input, press, release } = load();
  const seen = [];
  Input.on((action, phase, e) => { seen.push(action + ' ' + phase + ' ' + e.keyCode); });
  assert.equal(press(BACK).prevented, true);
  assert.equal(release(BACK).prevented, true);
  assert.equal(press(65).prevented, false);                          // the letter A is nobody's key
  assert.equal(release(65).prevented, false);
  assert.deepEqual(seen, ['back down 10009', 'back up 10009']);
});

test('input: remote and desktop keys map to the same actions', () => {
  const { Input, press, release } = load();
  const log = [];
  Input.on((action, phase) => { if (phase === 'down') log.push(action); });
  const tap = (code) => { press(code); release(code); };
  const actions = (codes) => { log.length = 0; codes.forEach(tap); return log.slice(); };
  assert.deepEqual(actions([37, 38, 39, 40, 13, 32]), ['left', 'up', 'right', 'down', 'ok', 'ok']);
  assert.deepEqual(actions([10009, 27, 8, 461]), ['back', 'back', 'back', 'back']);
  assert.deepEqual(actions([403, 404, 405, 406]), ['red', 'green', 'yellow', 'blue']);
  assert.deepEqual(actions([82, 71, 89, 66]), ['red', 'green', 'yellow', 'blue']);       // R G Y B
  assert.deepEqual(actions([427, 428, 33, 34]), ['chup', 'chdown', 'chup', 'chdown']);   // CH+ CH-, PageUp PageDown
  assert.deepEqual(actions([48, 49, 57, 96, 105]), ['0', '1', '9', '0', '9']);
});

test('input: the newest handler is asked first, and returning true keeps the key from the others', () => {
  const { Input, press, release } = load();
  const log = [];
  Input.on(recorder(log, 'home'));
  const off = Input.on((action, phase) => { log.push('sheet ' + action + ' ' + phase); return action === 'back'; });
  press(BACK); release(BACK); press(OK);
  assert.deepEqual(log, ['sheet back down', 'sheet back up', 'sheet ok down', 'home ok down']);
  off();
  log.length = 0;
  release(OK); press(BACK);
  assert.deepEqual(log, ['home ok up', 'home back down']);
});

test('input: unsubscribing twice takes out one handler, not the one added after it', () => {
  const { Input, press, release } = load();
  const log = [];
  const offA = Input.on(recorder(log, 'a'));
  const offB = Input.on(recorder(log, 'b'));
  const offC = Input.on(recorder(log, 'c'));
  offA();
  offA();                                                            // used to remove c: splice(-1, 1)
  press(OK); release(OK);
  assert.deepEqual(log, ['c ok down', 'b ok down', 'c ok up', 'b ok up']);
  offC(); offC(); offC();
  log.length = 0;
  press(OK); release(OK);
  assert.deepEqual(log, ['b ok down', 'b ok up']);
  offB(); offB();
  log.length = 0;
  press(OK);
  assert.deepEqual(log, []);
  Input.on(recorder(log, 'd'));                                      // old unsubscribers stay harmless afterwards
  offA(); offB(); offC();
  press(LEFT);
  assert.deepEqual(log, ['d left down']);
});

test('input: a key-up lost while the page was away does not turn the next press into a repeat', () => {
  for (const [where, type] of [['document', 'visibilitychange'], ['window', 'blur']]) {
    const { Input, press, release, fire } = load();
    const log = [];
    Input.on(recorder(log));
    press(OK);                                                       // OK opens an app; its release goes elsewhere
    fire(where, type);
    assert.deepEqual(log, ['ok down'], type);                        // no key event is made up
    press(OK); release(OK);
    assert.deepEqual(log, ['ok down', 'ok down', 'ok up'], type);
  }
});

test('input: reset() forgets every held key and keeps the handlers', () => {
  const { Input, press, release } = load();
  const log = [];
  Input.on(recorder(log));
  press(OK); press(RIGHT); press(RIGHT);
  Input.reset();
  press(OK); press(RIGHT); press(RIGHT);
  assert.deepEqual(log, ['ok down', 'right down', 'right repeat', 'ok down', 'right down', 'right repeat']);
  log.length = 0;
  Input.reset();
  release(OK);                                                       // a late release is still passed on
  assert.deepEqual(log, ['ok up']);
});

test('input: the remote keys that need it are registered, one failure does not stop the rest', () => {
  const { registered } = load();
  assert.deepEqual(registered, ['ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue', 'ChannelDown',
    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
  const preview = load({ tv: false });                               // no tizen: loads, and keys still work
  const log = [];
  preview.Input.on(recorder(log));
  preview.press(OK);
  assert.deepEqual(log, ['ok down']);
});

// ---- a key that is still down when the page starts ------------------------------------------------

test('input: an auto-repeat whose press this page never saw is a repeat, not a new press', () => {
  // Cài đặt reloads the page on the OK press: the repeats of that OK used to open the first app of the new page.
  const { Input, press, release } = load();
  const log = [];
  Input.on(recorder(log));
  press(OK, true); press(OK, true); release(OK);
  assert.deepEqual(log, ['ok repeat', 'ok repeat', 'ok up']);
  press(OK); release(OK);                                             // the next press is a press
  assert.deepEqual(log.slice(3), ['ok down', 'ok up']);
});

test('input: the same after reset(): a key held across the page being hidden goes on as a repeat', () => {
  const { Input, press, release } = load();
  const log = [];
  Input.on(recorder(log));
  press(RIGHT);
  Input.reset();
  press(RIGHT, true); release(RIGHT);
  assert.deepEqual(log, ['right down', 'right repeat', 'right up']);
});

test('input: keys down when the page goes away are left for the next page, which takes them as held', () => {
  // A remote whose repeats do not say they are repeats (e.repeat false throughout).
  const session = {};
  const old = load({ session });
  old.press(OK); old.press(LEFT); old.release(LEFT);
  old.fire('window', 'pagehide');
  assert.deepEqual(session, { 'elegantframe.keysDown': 'ok' });

  const clock = { now: 5000 };
  const next = load({ session, clock });
  assert.deepEqual(session, {});                                      // read once
  const log = [];
  next.Input.on(recorder(log));
  clock.now = 5900;
  next.press(OK); next.press(OK); next.press(LEFT); next.release(LEFT); next.release(OK);
  assert.deepEqual(log, ['ok repeat', 'ok repeat', 'left down', 'left up', 'ok up']);
  next.press(OK); next.release(OK);
  assert.deepEqual(log.slice(5), ['ok down', 'ok up']);
});

test('input: several held keys are all carried; a page that unloads with none held leaves nothing', () => {
  const session = {};
  const old = load({ session });
  old.press(OK); old.press(RIGHT);
  old.fire('window', 'pagehide');
  const next = load({ session });
  const log = [];
  next.Input.on(recorder(log));
  next.press(RIGHT); next.press(SPACE);
  assert.deepEqual(log, ['right repeat', 'ok repeat']);
  next.release(RIGHT); next.release(OK);
  next.fire('window', 'pagehide');
  assert.deepEqual(session, {});

  session['elegantframe.keysDown'] = 'ok';                           // left by a page before, then nothing was held
  const idle = load({ session });
  idle.fire('window', 'pagehide');
  assert.deepEqual(session, {});
});

test('input: a carried key released while no page listened: its next press counts once the page has been up a second', () => {
  const clock = { now: 1000 };
  const late = load({ session: { 'elegantframe.keysDown': 'ok back' }, clock });
  const log = [];
  late.Input.on(recorder(log));
  clock.now = 3000;
  late.fire('document', 'DOMContentLoaded');                          // the screen took two seconds to build
  clock.now = 4000;
  late.press(BACK); late.release(BACK);                               // within the second: still that hold
  clock.now = 4001;
  late.press(OK); late.release(OK);                                   // after it: a new press
  assert.deepEqual(log, ['back repeat', 'back up', 'ok down', 'ok up']);
});

test('input: a carried key is believed for its first keydown only, and its release ends it', () => {
  const a = load({ session: { 'elegantframe.keysDown': 'ok' } });
  const log = [];
  a.Input.on(recorder(log));
  a.release(OK);                                                      // the release reached this page, no keydown did
  a.press(OK); a.release(OK);
  assert.deepEqual(log, ['ok up', 'ok down', 'ok up']);

  const b = load({ session: { 'elegantframe.keysDown': 'ok' } });
  log.length = 0;
  b.Input.on(recorder(log));
  b.press(OK);
  b.Input.reset();                                                    // the page was hidden: what is held is forgotten
  b.press(OK);
  assert.deepEqual(log, ['ok repeat', 'ok down']);
});

test('input: without sessionStorage the page loads, keys work and unloading does not throw', () => {
  const { Input, press, release, fire } = load({ session: null });
  const log = [];
  Input.on(recorder(log));
  press(OK);
  fire('window', 'pagehide');
  release(OK);
  assert.deepEqual(log, ['ok down', 'ok up']);
});

test('input: nothing polls: no gamepad loop, no timers', () => {
  assert.doesNotMatch(SRC, /requestAnimationFrame|getGamepads|setInterval|setTimeout/);
  const { listeners } = load();
  assert.deepEqual(Object.keys(listeners).sort(), ['document:DOMContentLoaded', 'document:keydown', 'document:keyup',
    'document:visibilitychange', 'window:blur', 'window:pagehide']);
});
