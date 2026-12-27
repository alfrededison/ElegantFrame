/*
 * The shell of the home screen: boot, clock and dates, the three next events, weather and air quality on
 * Trang chủ, the tabs, moving between the three pages, and what has to be done when the app is shown again.
 * Loaded last. The only file that calls Input.on; it hands every key to the module that has the focus.
 *
 * State: page = 'cal' | 'home' | 'wx'; zone = 'row' (the dock) | 'tabs' on Trang chủ, 'page' elsewhere. Every
 * move is Home.step(state, action), a pure function; go() tells the modules and repaints.
 *
 * A press belongs to whoever had the keys at its 'down': when that key moves the keys elsewhere, its repeats and
 * its 'up' are dropped. So a Right held on the tabs does not walk the days of Thời tiết, and the OK that opened
 * something is not released inside it.
 */
(function (root) {
  'use strict';

  var STALE_MS = 3 * 3600000;
  var AHEAD_MS = 60000;            // a reading stamped further ahead of the clock than this is not "now" either
  var AIR_KEEP_MS = 6 * 3600000;   // an air reading older than this says nothing about the air now
  var PAGE_IDS = { cal: 'pageCal', home: 'pageHome', wx: 'pageWx' };
  var CHEVRON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true"><path d="M5 9l7 7 7-7"/></svg>';

  // ---- text ----------------------------------------------------------------------------------

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function clockText(date, clock24) {
    var h = date.getHours(), mm = pad(date.getMinutes());
    return clock24 ? pad(h) + ':' + mm : ((h % 12) || 12) + ':' + mm;
  }

  function dateText(date) { return I18n.weekday(date) + ', ' + I18n.dayMonth(date); }

  /** The month as a number ("tháng 11", not "tháng Một"). */
  function lunarText(l) {
    return T('{0} tháng {1} âm lịch', l.day, l.month + (l.leap ? (I18n.en ? ' (leap)' : ' nhuận') : ''));
  }

  function dayKey(date) { return date.getFullYear() + '-' + (date.getMonth() + 1) + '-' + date.getDate(); }

  /** A little past the boundary, so a timer that fires a few ms early still lands in the new minute. */
  function untilNextMinute(ms) { return 60000 - (ms % 60000) + 40; }

  function whenText(days) { return days === 0 ? T('Hôm nay') : days === 1 ? T('Ngày mai') : T('{0} ngày', days); }

  /** Events.upcoming is sorted by day; a birthday on a holiday, Rằm or Mùng 1 gives that day two lines, one each. */
  function timelineItems(events) {
    return (events || []).slice(0, 3).map(function (e) { return { when: whenText(e.days), name: Events.label(e) }; });
  }

  /** The place without its district or region: "Hà Nội (Hoàn Kiếm)", "Đà Lạt, Lâm Đồng". */
  function shortCity(name) {
    return String(name || '').replace(/\s*\([^)]*\)/g, '').split(',')[0].trim();
  }

  /** At most two lines: split after a comma when both halves stay under 28 characters, else where they balance. */
  function twoLines(text) {
    text = String(text || '').replace(/\s+/g, ' ').trim();
    var words = text.split(' ');
    if (text.length <= 24 || words.length < 2) return [text];
    var best = 1, bestLen = Infinity, comma = 0, first = 0;
    for (var i = 1; i < words.length; i++) {
      first += words[i - 1].length + (i > 1 ? 1 : 0);
      var longer = Math.max(first, text.length - first - 1);
      if (longer < bestLen) { bestLen = longer; best = i; }
      if (!comma && /[,;]$/.test(words[i - 1]) && longer <= 28) comma = i;
    }
    var at = comma || best;
    return [words.slice(0, at).join(' '), words.slice(at).join(' ')];
  }

  /** Also a stamp ahead of the clock by more than a minute: its age is unknown (the rule of WeatherPage.calc.view). */
  function isStale(at, now) { return typeof at === 'number' && (now - at > STALE_MS || at - now > AHEAD_MS); }

  /** There is no forecast of the air to fall back on: the card is the reading, or nothing. */
  function airShown(at, now) { return !(typeof at === 'number' && now - at > AIR_KEEP_MS); }

  // ---- where the keys are: pages and zones ---------------------------------------------------

  function pos(page, zone, extra) {
    var n = { page: page, zone: zone };
    if (extra) Object.keys(extra).forEach(function (k) { n[k] = extra[k]; });
    return n;
  }

  /** Where the shell's own keys lead. Returns `s` itself when nothing moves. */
  function step(s, a) {
    if (a.type === 'reset') return pos('home', 'row', { row: 0 });

    if (a.type === 'go') {
      if (!PAGE_IDS[a.page]) return s;
      var zone = a.page === 'home' ? 'row' : 'page';
      return a.page === s.page && zone === s.zone ? s : pos(a.page, zone, a.page === 'wx' ? { day: 0 } : null);
    }

    if (a.type === 'exit') {
      if (a.from === 'row' && s.page === 'home' && s.zone === 'row') {
        if (a.dir === 'tabs') return pos('home', 'tabs');
        if (a.dir === 'settings') return pos('home', 'row', { cmd: 'settings' });
      } else if (a.from === 'wx' && s.page === 'wx') {
        if (a.dir === 'left') return pos('home', 'tabs');    // on the tabs: the other page is one key away
      } else if (a.from === 'cal' && s.page === 'cal') {
        if (a.dir === 'right') return pos('home', 'tabs');
      }
      return s;
    }

    if (a.type !== 'key' || s.zone !== 'tabs') return s;
    if (a.key === 'left') return pos('cal', 'page');
    if (a.key === 'right') return pos('wx', 'page', { day: 0 });
    if (a.key === 'down' || a.key === 'ok' || a.key === 'back') return pos('home', 'row');
    return s;
  }

  /** Who gets the keys, topmost first: the gallery opens on top of the settings sheet. */
  function target(open, s) {
    if (open.gallery) return 'gallery';
    if (open.settings) return 'settings';
    if (open.drawer) return 'drawer';
    if (open.arrange) return 'home:arrange';
    return s.page + ':' + s.zone;
  }

  /** A key nobody used: yellow over the drawer = arrange the row; blue on Lịch and Thời tiết = the themes; 1–7 on Trang chủ = that app of the row. */
  function shortcut(to, action) {
    if (to === 'drawer') return action === 'yellow' ? 'arrange' : null;
    if (to === 'cal:page' || to === 'wx:page') return action === 'blue' ? 'theme' : null;
    if ((to === 'home:row' || to === 'home:tabs') && /^[1-7]$/.test(action)) return Number(action);
    return null;
  }

  var NAV_KEYS = { left: 1, right: 1, up: 1, down: 1, ok: 1, back: 1 };

  // ---- the screen ----------------------------------------------------------------------------

  var state = pos('home', 'row');
  var veiled = false;        // the settings sheet is up: no focus is shown underneath
  var dropped = {};          // action → true: the rest of this press is not delivered (see the header)
  var shownDay = '', minuteTimer = null, timelineHtml = null, wxHtml = null, aqiHtml = null;
  var feed = null, weather = null, seen = {};   // seen: the last forecast of every place, by "lat,lon"
  var resumedAt = 0, resumeTimer = null, dayOwed = false;

  /** One module failing must not take the clock or the keys with it. */
  function safe(fn) {
    try { return fn(); } catch (e) { console.error('home.js', e); }
  }

  function birthdays() {
    return safe(function () { return Settings.birthdays(); }) || Core.C.birthdays || [];
  }

  // ---- clock, date, timeline -----------------------------------------------------------------

  function drawClock(now) { Core.$('clock').textContent = clockText(now, !!Core.settings.clock24); }

  function drawTimeline(now) {
    var html = timelineItems(Events.upcoming(now, { birthdays: birthdays() })).map(function (it) {
      return '<li class="hmEv"><span class="hmEvWhen">' + Core.esc(it.when) + '</span><span class="hmEvName">' +
        Core.esc(it.name) + '</span></li>';
    }).join('');
    if (html === timelineHtml) return;
    timelineHtml = html;
    Core.$('timeline').innerHTML = html;
  }

  /** Everything that changes with the date. */
  function drawDay(now) {
    shownDay = dayKey(now);
    Core.$('dateLine').textContent = dateText(now);
    var lunar = Core.$('lunarLine');
    lunar.textContent = lunarText(Lunar.fromSolar(now.getDate(), now.getMonth() + 1, now.getFullYear()));
    lunar.classList.toggle('hidden', !Core.settings.showLunar);
    safe(function () { drawTimeline(now); });
  }

  function announceDay(now) {
    Core.emit('day', now);
    safe(function () { Calendar.refresh(); });
  }

  function schedule() {
    clearTimeout(minuteTimer);
    minuteTimer = setTimeout(tick, untilNextMinute(Date.now()));
  }

  /** On the minute. Reads the time anew at every tick: in Art Mode timers can be hours late. */
  function tick() {
    schedule();   // first, so that nothing below can stop the clock
    var now = new Date();
    drawClock(now);
    if (dayKey(now) !== shownDay) { drawDay(now); announceDay(now); }
    safe(function () { drawWeather(now.getTime()); });
    safe(function () { WeatherPage.tick(now.getTime()); });
  }

  // ---- weather now and the air quality card --------------------------------------------------

  /** settings.location is an index into CONFIG.locations; a city set from the phone is put first there by profile.js. */
  function currentLocation() {
    var C = Core.C, list = C.locations && C.locations.length ? C.locations : [C.location];
    return list[Core.settings.location] || list[0] || C.location;
  }

  function locKey(loc) { return loc.latitude + ',' + loc.longitude; }

  /**
   * What may be called the weather "now": the reading for 3 hours, then the forecast of the current hour, and null
   * once the kept forecast has run out.
   */
  function reading(d, now) {
    if (!isStale(d.at, now)) return { temp: d.temp, code: d.code, isDay: d.isDay, live: true };
    var v = safe(function () { return WeatherPage.calc.view(d, now); });
    return v && v.cur ? { temp: v.cur.temp, code: v.cur.code, isDay: v.cur.isDay, live: false } : null;
  }

  /** Runs for every new forecast and every minute, because a forecast that cannot be renewed ages on screen. */
  function drawWeather(now) {
    if (typeof now !== 'number') now = Date.now();
    var d = weather, box = Core.$('wxNow'), card = Core.$('aqiCard');
    var on = !!Core.settings.showWeather && !!d && typeof d.temp === 'number' && !isNaN(d.temp);
    var cur = on ? reading(d, now) : null;
    var airAt = on ? d.aqiAt || d.at : null;
    var band = on && airShown(airAt, now) ? Weather.aqiBand(d.aqi) : null;
    if (cur) {
      var text = Weather.describe(cur.code)[0];
      var html = Weather.art(cur.code, cur.isDay, 76) + '<span class="hmWxTemp">' + Core.esc(cur.temp) + '°</span>' +
        '<span class="hmWxText"><span>' + Core.esc(text === '—' ? '' : text) + '</span><span>' +
        Core.esc(shortCity(currentLocation().name)) + '</span></span>';
      if (html !== wxHtml) { wxHtml = html; box.innerHTML = html; }
    }
    if (band) {
      var air = Core.face(band.level, 64) + '<div class="hmAqiText"><div class="hmAqiHead"><span class="hmBand' +
        band.level + '">' + Core.esc(d.aqi) + '</span> ' + Core.esc(band.label) + '</div><div class="hmAqiTip">' +
        twoLines(band.advice).map(function (line) { return '<div>' + Core.esc(line) + '</div>'; }).join('') + '</div></div>';
      if (air !== aqiHtml) { aqiHtml = air; card.innerHTML = air; }
    }
    box.classList.toggle('hidden', !cur);
    card.classList.toggle('hidden', !band);
    box.classList.toggle('hmStale', !!cur && !cur.live);
    card.classList.toggle('hmStale', !!band && isStale(airAt, now));
  }

  function onWeather(data) {
    if (!data) return;
    seen[data.loc] = data;
    if (data.loc !== locKey(currentLocation())) return;
    weather = data;
    safe(function () { drawWeather(); });
    safe(function () { WeatherPage.render(data); });
    Core.emit('weather', data);
  }

  /** Shows the new place's last forecast if there is one, else nothing: never the old place's numbers. */
  function placeChanged() {
    var key = locKey(currentLocation());
    if (!weather || weather.loc !== key) {
      weather = null;
      if (seen[key]) onWeather(seen[key]);
      else { drawWeather(); safe(function () { WeatherPage.render(null); }); }
    }
    if (feed) feed.refresh();
  }

  // ---- pages, tabs ---------------------------------------------------------------------------

  function tabs() { return Core.$('tabs').children; }

  /** The tabs. One focus mark on screen at a time: none here under the sheet or the drawer. */
  function paint() {
    var covered = veiled || !!safe(function () { return Launcher.drawerOpen(); });
    var list = tabs(), onTabs = state.zone === 'tabs' && !covered, i;
    for (i = 0; i < list.length; i++) {
      var here = list[i].getAttribute('data-page') === state.page;
      list[i].classList.toggle('on', here);
      list[i].classList.toggle('focused', here && onTabs);
    }
  }

  function showPage(from, to) {
    safe(function () { if (from === 'cal') Calendar.leave(); else if (from === 'wx') WeatherPage.leave(); });
    Core.$('track').setAttribute('data-page', to);
    Object.keys(PAGE_IDS).forEach(function (id) { Core.$(PAGE_IDS[id]).classList.toggle('on', id === to); });
    safe(function () { if (to === 'cal') Calendar.enter(); else if (to === 'wx') WeatherPage.enter(); });
  }

  /** The module of zone `s` shows its focus, or lets go of it. The tabs are painted by paint(). */
  function focusZone(s, on) {
    safe(function () {
      if (s.zone === 'row') { if (on) Launcher.focus(s.row); else Launcher.blur(); }
      else if (s.page === 'wx' && s.zone === 'page') { if (on) WeatherPage.focus(s.day); else WeatherPage.blur(); }
    });
  }

  /** Make `n` (from step) the state. force: tell the modules even when nothing moved (resume). */
  function go(n, force) {
    var p = state;
    if (n === p && !force) return;
    var moved = force || n.page !== p.page || n.zone !== p.zone;
    if (moved) focusZone(p, false);
    state = pos(n.page, n.zone);
    if (n.page !== p.page) showPage(p.page, n.page);
    paint();
    if (moved || n.row !== undefined || n.day !== undefined) focusZone(n, true);
    if (n.cmd === 'settings') openSettings();
  }

  /** The sheet takes the focus off whatever had it, and gives it back when it closes. */
  function veil(on) {
    if (veiled === on) return;
    veiled = on;
    document.body.classList.toggle('hmSheet', on);
    focusZone(state, !on);   // back on the tile or the day it was on
    paint();
  }

  /** at: the page to open it on ('theme'), or nothing: the groups. */
  function openSettings(at) {
    veil(true);
    safe(function () { Settings.open(at); });
    if (!safe(function () { return Settings.isOpen(); })) veil(false);
  }


  /** Asked on every key: a Launcher without the mode is simply never in it (no error per key press). */
  function arranging() {
    return !!safe(function () { return typeof Launcher.arranging === 'function' && Launcher.arranging(); });
  }

  /** next: what the sheet asks for as it closes, 'pick' | 'arrange' or nothing. */
  function sheetClosed(next) {
    veil(false);
    if (next === 'pick') safe(function () { Launcher.pick(); });
    else if (next === 'arrange') safe(function () { Launcher.arrange(true); });
  }

  // ---- keys ----------------------------------------------------------------------------------

  /** Who gets the keys right now. */
  function route() {
    return target({
      gallery: safe(function () { return Wall.galleryOpen(); }),
      settings: safe(function () { return Settings.isOpen(); }),
      drawer: safe(function () { return Launcher.drawerOpen(); }),
      arrange: arranging()
    }, state);
  }

  function deliver(to, action, phase) {
    if (to === 'gallery') return Wall.key(action, phase);
    if (to === 'settings') return Settings.key(action, phase);
    if (to === 'drawer' || to === 'home:row' || to === 'home:arrange') return Launcher.key(action, phase);
    if (to === 'cal:page') return Calendar.key(action, phase);
    if (to === 'wx:page') return WeatherPage.key(action, phase);
    // the tabs are the shell's own
    if (NAV_KEYS[action] !== 1) return false;
    if (phase === 'down') go(step(state, { type: 'key', key: action }));
    return true;
  }

  function press(to, action, phase) {
    if (deliver(to, action, phase) || phase !== 'down') return;
    var what = shortcut(to, action);
    if (what === 'arrange') Launcher.arrange(true);   // it closes the drawer; with no app on Trang chủ it only says so
    else if (what === 'theme') openSettings(what);
    else if (what) Launcher.openDock(what);
  }

  function onKey(action, phase) {
    safe(function () { Wall.noteInput(); });
    if (phase === 'down') delete dropped[action];
    else if (dropped[action]) {
      if (phase === 'up') delete dropped[action];
      return true;
    }
    var from = route();
    safe(function () { press(from, action, phase); });
    if (phase !== 'up' && route() !== from) dropped[action] = true;
    return true;
  }

  // ---- settings changed ----------------------------------------------------------------------

  function applyTheme() { document.documentElement.setAttribute('data-theme', Core.settings.theme || 'classic'); }   // css/themes.css

  /** returnHome, closeHidden and frameGuard reach the watch service from settings.js itself. */
  function onSetting(key) {
    if (key === 'clock24') drawClock(new Date());
    else if (key === 'showLunar') drawDay(new Date());
    else if (key === 'showWeather') drawWeather();
    else if (key === 'location') placeChanged();
    else if (key === 'profile') { drawDay(new Date()); placeChanged(); }   // birthdays, city
    else if (key === 'pageMotion') document.body.classList.toggle('fadePages', Core.settings.pageMotion === 'fade');
  }

  // ---- back on screen ------------------------------------------------------------------------

  /**
   * Shown again (by the watch service or from the TV's menu): back to Trang chủ and its first icon. The clock is
   * right at once; what fetches or repaints waits 600 ms, while the GPU redraws the layers it had dropped.
   * visibilitychange and appcontrol can both arrive for one return: the second one is ignored.
   */
  function resume() {
    var t = Date.now();
    if (t >= resumedAt && t - resumedAt < 1000) return;
    resumedAt = t;
    Input.reset();
    // Counts as input, so the overdue wallpaper change does not start in those 600 ms.
    safe(function () { Wall.noteInput(); });
    dropped = {};   // a key that went down before the page was hidden gets no 'up': nothing is owed to it
    safe(function () { Settings.reset(); });
    veiled = false;
    document.body.classList.remove('hmSheet');
    safe(function () { Wall.closeGallery(); });
    safe(function () { Launcher.reset(); });

    // From another page: Trang chủ is simply there, no slide while everything is being drawn again.
    var track = Core.$('track'), jump = state.page !== 'home';
    if (jump) track.classList.add('hmJump');
    go(step(state, { type: 'reset' }), true);
    if (jump) {
      void track.offsetWidth;
      track.classList.remove('hmJump');
    }

    var now = new Date();
    if (dayKey(now) !== shownDay) dayOwed = true;   // drawn now, announced with the rest below
    drawClock(now);
    drawDay(now);
    schedule();
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(function () { Core.idle(afterResume, 3000); }, 600);
  }

  function afterResume() {
    var now = new Date();
    if (feed) safe(function () { feed.refresh(); });
    safe(function () { Wall.resume(); });
    safe(function () { Platform.helloService(); });
    safe(function () { Settings.syncProfile(); });
    safe(function () { Launcher.load(); });   // an app installed meanwhile; the same list again redraws nothing
    if (dayOwed) { dayOwed = false; Core.emit('day', now); }
    safe(function () { Calendar.refresh(); });
    safe(function () { drawWeather(now.getTime()); });
    safe(function () { WeatherPage.tick(now.getTime()); });
    Core.emit('resume');
  }

  // ---- boot ----------------------------------------------------------------------------------

  function boot() {
    var s = Core.settings, now = new Date();
    I18n.apply(document.body);   // the static text of index.html, when the screen is in English
    document.body.classList.toggle('fadePages', s.pageMotion === 'fade');
    applyTheme();
    Core.on('settings', function (key) { if (key === 'theme') applyTheme(); });   // before the modules: they measure in it

    // The clock is on screen before any module starts.
    drawClock(now);
    drawDay(now);
    schedule();
    drawWeather();   // nothing yet: both blocks are away until a forecast comes
    Core.$('timeline').setAttribute('aria-label', T('Sự kiện sắp tới'));
    Core.$('edgeD').innerHTML = CHEVRON;
    Core.$('track').setAttribute('data-page', state.page);
    paint();

    safe(function () { Wall.init(); });
    // Before the app list is read: Launcher.load() can answer at once (a kept list), and the sheet listens to that
    // Core 'apps' event.
    safe(function () { Settings.init({ onClose: sheetClosed }); });
    safe(function () {
      Launcher.init({ onExit: function (dir) { go(step(state, { type: 'exit', from: 'row', dir: dir })); } });
      Launcher.load();
      Launcher.focus(0);
    });
    safe(function () {
      Calendar.mount(Core.$('pageCal'), { birthdays: birthdays,
        onExit: function (dir) { go(step(state, { type: 'exit', from: 'cal', dir: dir })); } });
    });
    safe(function () {
      WeatherPage.init({ onExit: function (dir) { go(step(state, { type: 'exit', from: 'wx', dir: dir })); } });
      WeatherPage.tick(now.getTime());
    });

    Input.on(onKey);
    Core.on('settings', onSetting);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) resume(); });
    // Opened again without a reload (config.xml: reload="disable"): by the watch service, or from the TV's menu.
    document.addEventListener('appcontrol', function () { resume(); });
    if (root.addEventListener) root.addEventListener('appcontrol', function () { resume(); });

    // In a desktop preview the mouse can stand in for a few keys.
    var click = function (el, fn) {
      el.addEventListener('click', function () { var to = route(); if (to.indexOf(':') !== -1 && to !== 'home:arrange') fn(); });
    };
    Array.prototype.forEach.call(tabs(), function (tab) {
      click(tab, function () { go(step(state, { type: 'go', page: tab.getAttribute('data-page') })); });
    });
    click(Core.$('edgeD'), function () { go(step(state, { type: 'go', page: 'home' })); Launcher.openDrawer(); });

    safe(function () { feed = Weather.start(currentLocation, onWeather); });   // a cached forecast is drawn before this returns

    // What can wait: the service's options (this also starts it), the phone setup page, next week's history.
    Core.idle(function () {
      safe(function () {
        Platform.setServiceOption('closeAfter', s.closeHidden);
        Platform.setServiceOption('frameGuard', s.frameGuard);
        Platform.setServiceOption('returnHome', s.returnHome);
        Platform.helloService();
        Platform.setTvScreenSaver(true);
      });
      safe(function () { Settings.boot(); });
    });
    setTimeout(function () { Core.idle(function () { safe(function () { History.prefetchWeek(); }); }); }, 8000);
    // What the phone sent since the last look. Not while the setup panel is open: it asks every 20 s itself.
    setInterval(function () {
      if (!document.hidden) safe(function () { if (!Settings.view().setup) Settings.syncProfile(); });
    }, 20000);

    root.ElegantFrameDebug = {
      state: function () {
        return { page: state.page, zone: state.zone, keys: route(), veiled: veiled, day: shownDay,
          resumedAt: resumedAt, place: currentLocation() };
      },
      go: function (page) { go(step(state, { type: 'go', page: page })); },
      weather: function () { return weather; },
      wall: root.Wall
    };
  }

  root.Home = { clockText: clockText, dateText: dateText, lunarText: lunarText, timelineItems: timelineItems,
    shortCity: shortCity, twoLines: twoLines, isStale: isStale, airShown: airShown, untilNextMinute: untilNextMinute,
    step: step, target: target, shortcut: shortcut, boot: boot };

  if (root.document) boot();
})(this);
