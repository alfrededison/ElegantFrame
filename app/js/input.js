/*
 * The one source of keys, for the Samsung remote and a desktop keyboard. Only home.js subscribes.
 *
 * 'down' is strictly the start of a press. The auto-repeat of a press that began on the previous page is a
 * 'repeat': Cài đặt reloads the page on OK, and that held OK must not open the first app of the new page.
 *
 * Actions: left right up down ok back red green yellow blue 0..9 chup chdown
 */
(function (root) {
  'use strict';

  var KEYS = {
    37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'ok', 32: 'ok',
    10009: 'back', 27: 'back', 8: 'back', 461: 'back',
    403: 'red', 404: 'green', 405: 'yellow', 406: 'blue',
    427: 'chup', 428: 'chdown',
    // Desktop preview: PageUp/PageDown for CH+/CH-, R/G/Y/B for the colour keys.
    33: 'chup', 34: 'chdown', 82: 'red', 71: 'green', 89: 'yellow', 66: 'blue'
  };
  for (var n = 0; n <= 9; n++) { KEYS[48 + n] = String(n); KEYS[96 + n] = String(n); }

  var CARRY_KEY = 'elegantframe.keysDown';   // sessionStorage: the actions held when the page was unloaded, "ok left"
  var CARRY_MS = 1000;                        // how long after the page is up a first keydown still counts as that hold

  var handlers = [];
  var held = {};
  var carried = takeCarried();
  var readyAt = Date.now();

  /** What the page before this one left behind, taken out so that it is read once. */
  function takeCarried() {
    var out = {};
    try {
      var store = root.sessionStorage;
      var names = String(store.getItem(CARRY_KEY) || '').split(' ');
      store.removeItem(CARRY_KEY);
      for (var i = 0; i < names.length; i++) if (names[i]) out[names[i]] = true;
    } catch (e) { /* no sessionStorage: e.repeat alone has to do */ }
    return out;
  }

  /** The hold the last page saw begin? Believed for one second only: later it must be a new press. */
  function stillCarried(action) {
    if (!carried[action]) return false;
    delete carried[action];
    return Date.now() - readyAt <= CARRY_MS;
  }

  function emit(action, phase, e) {
    for (var i = handlers.length - 1; i >= 0; i--) {
      if (handlers[i](action, phase, e) === true) return;   // a handler returning true swallows it
    }
  }

  document.addEventListener('keydown', function (e) {
    var action = KEYS[e.keyCode];
    if (!action) return;
    e.preventDefault();
    var known = stillCarried(action);          // always asked: the first keydown uses it up
    var phase = held[action] || e.repeat || known ? 'repeat' : 'down';
    held[action] = true;
    emit(action, phase, e);
  });

  document.addEventListener('keyup', function (e) {
    var action = KEYS[e.keyCode];
    if (!action) return;
    e.preventDefault();
    held[action] = false;
    delete carried[action];
    emit(action, 'up', e);
  });

  // A key can come up while another app is in front; without this its next press would be a 'repeat'.
  function reset() { held = {}; }
  document.addEventListener('visibilitychange', reset);
  if (root.addEventListener) root.addEventListener('blur', reset);

  // Leaves word of the keys that are down for the next page (a reload).
  if (root.addEventListener) {
    root.addEventListener('pagehide', function () {
      var down = [];
      for (var a in held) if (held[a] === true) down.push(a);
      try {
        if (down.length) root.sessionStorage.setItem(CARRY_KEY, down.join(' '));
        else root.sessionStorage.removeItem(CARRY_KEY);
      } catch (e) { /* nothing to leave it in */ }
    });
  }
  // The scripts after this one build the whole screen before a key can be handled: the second counts from there.
  document.addEventListener('DOMContentLoaded', function () { readyAt = Date.now(); });

  // ---- Samsung remote keys that must be registered -------------------------------------------

  function registerTvKeys(names) {
    try {
      if (root.tizen && tizen.tvinputdevice) {
        names.forEach(function (k) {
          try { tizen.tvinputdevice.registerKey(k); } catch (e) { /* key not on this remote */ }
        });
      }
    } catch (e) { /* not on a TV */ }
  }
  registerTvKeys(['ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue', 'ChannelUp', 'ChannelDown',
    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);

  root.Input = {
    on: function (fn) {
      handlers.push(fn);
      return function () {
        var i = handlers.indexOf(fn);
        if (i !== -1) handlers.splice(i, 1);   // called twice: must not take someone else's handler out
      };
    },
    reset: reset
  };
})(this);
