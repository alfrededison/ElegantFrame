'use strict';
// The weather page: the maths behind the 24-hour chart (scaling, the smooth line, which hours get a label and where),
// the hour axis at the place's own clock, the min–max bars of the week, the sun's place on its arc and the sentence
// under it, the rain sentence; then the page itself on a small stand-in for the DOM (keys, selected against focused
// column, what the left panel shows, redraw rules). The real Weather, Core and I18n run under it.
//
// Forecasts: the three fixtures of tests/fixtures shaped by Weather.shape (Hà Nội +7, New York −5, Adelaide +10:30),
// and `mockup()`, one evening in Hà Nội (25/12 at 20:15) in fixed numbers.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const HOUR = 3600000, MIN = 60000;
const read = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'open-meteo-' + name + '.json'), 'utf8'));

// ---- the modules under the page ---------------------------------------------------------------

/** A document whose elements keep their innerHTML as text; every tag with an id in it becomes an element. */
function fakeDocument() {
  const byId = {};
  function element(id, classes) {
    const set = new Set(classes || []);
    const node = { id: id || '', textContent: '', html: '',
      classList: { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c),
        toggle: (c, on) => { if (on === undefined ? !set.has(c) : on) set.add(c); else set.delete(c); } } };
    Object.defineProperty(node, 'innerHTML', {
      get: () => node.html,
      set(html) {
        node.html = html;
        for (const m of html.matchAll(/<\w+([^>]*)>/g)) {
          const idAttr = / id="(\w+)"/.exec(m[1]), cls = / class="([^"]*)"/.exec(m[1]);
          if (idAttr) byId[idAttr[1]] = element(idAttr[1], cls ? cls[1].split(' ') : []);
        }
      }
    });
    return node;
  }
  byId.pageWx = element('pageWx');
  return { getElementById: (id) => byId[id] || null };
}

const PLACES = {
  hanoi: { name: 'Hà Nội (Hoàn Kiếm)', latitude: 21.03, longitude: 105.85 },
  newyork: { name: 'New York', latitude: 40.71, longitude: -74.01 },
  adelaide: { name: 'Adelaide', latitude: -34.93, longitude: 138.6 }
};
const locKey = (p) => p.latitude + ',' + p.longitude;

/**
 * A fresh WeatherPage (not yet init()ed) over the real Weather and Core, in Vietnamese unless o.en. o.clock24: the
 * setting; o.locations: CONFIG.locations.
 */
function load(o) {
  o = o || {};
  const RealI18n = require('../app/js/i18n.js');   // in Node there is no TV language: this one is English
  global.T = function (text) { const a = arguments; return text.replace(/\{(\d)\}/g, (m, i) => a[+i + 1]); };
  global.I18n = o.en ? RealI18n : Object.assign({}, RealI18n, {
    en: false, lang: 'vi',
    weekday: (d) => ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'][d.getDay()],
    num: (v, decimals) => v.toFixed(decimals || 0).replace('.', ',')
  });
  global.document = fakeDocument();
  global.CONFIG = { locations: o.locations || [PLACES.hanoi, PLACES.newyork, PLACES.adelaide],
    defaults: { clock24: o.clock24 !== false, location: 0 } };
  global.Platform = { store: { get: (key, fallback) => fallback, set() {} } };
  for (const f of ['weather', 'core', 'weatherpage']) delete require.cache[require.resolve('../app/js/' + f + '.js')];
  global.Weather = require('../app/js/weather.js').Weather;
  global.Core = require('../app/js/core.js').Core;
  const { WeatherPage } = require('../app/js/weatherpage.js');
  return { WeatherPage, calc: WeatherPage.calc, Weather: global.Weather, Core: global.Core, $: (id) => global.document.getElementById(id) };
}

/** A fixture shaped at the minute Open-Meteo's "current" was taken (+ plusMin), for its place. */
function shaped(Weather, place, plusMin) {
  const f = read(place + '-forecast');
  const at = Date.parse(f.current.time + ':00Z') - f.utc_offset_seconds * 1000 + (plusMin || 0) * MIN;
  const data = Weather.shape(f, read(place + '-air'), null, at);
  data.loc = locKey(PLACES[place]);
  return { data, f, at };
}

/** A place-local wall clock as an instant. */
const at = (iso, utcOffset) => Date.parse(iso + ':00Z') - utcOffset * 1000;

const MOCK_T = [19, 18.6, 18.2, 17.8, 17.5, 17.2, 16.9, 16.7, 16.5, 16.3, 16.2, 16.5, 17.2, 18.2, 19.2, 20, 20.6, 21, 20.9, 20.4, 19.6, 18.9, 18.4, 18];
const MOCK_RAIN = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 30, 45, 50, 40];

/** The forecast of the mock-up: Hà Nội on 25/12 at 20:15, 19° under clouds, drizzle from tomorrow afternoon. */
function mockup() {
  const off = 25200, now = at('2026-12-25T20:15', off), first = at('2026-12-25T20:00', off);
  const CODE = [2, 3, 3, 2, 2, 51];
  const DAYS = [   // date, code, max, min, rain %, wind, direction, sunrise, sunset, uv, mm
    ['2026-12-25', 2, 22, 16, 10, 12, 45, '06:32', '17:21', 4, 0], ['2026-12-26', 51, 21, 16, 50, 14, 45, '06:32', '17:22', 3, 0.8],
    ['2026-12-27', 53, 18, 14, 65, 18, 45, '06:32', '17:22', 2, 2.1], ['2026-12-28', 61, 16, 12, 80, 22, 0, '06:33', '17:23', 1, 6.5],
    ['2026-12-29', 3, 16, 11, 25, 16, 0, '06:33', '17:23', 2, 0], ['2026-12-30', 0, 19, 11, 5, 10, 90, '06:33', '17:24', 5, 0],
    ['2026-12-31', 0, 21, 12, 5, 9, 90, '06:34', '17:25', 5, 0]];
  return {
    v: 2, at: now, loc: locKey(PLACES.hanoi), utcOffset: off, temp: 19, feels: 18, humidity: 78, wind: 12, windDir: 45, uv: 4, code: 3,
    isDay: false, rainIn: null,
    hours: MOCK_T.map((t, i) => ({ time: first + i * HOUR, temp: t, code: CODE[Math.floor(i / 4)], isDay: i >= 12, rain: MOCK_RAIN[i] })),
    days: DAYS.map((d) => ({ date: d[0], code: d[1], max: d[2], min: d[3], rain: d[4], rainMm: d[10], sunrise: d[7], sunset: d[8], uvMax: d[9], windMax: d[5], windDir: d[6] })),
    aqi: 142, pm25: 52, aqiAt: now
  };
}

/** Hours with these temperatures (and rain probabilities), one per hour from `start`. */
function series(temps, rain, start, code) {
  return temps.map((t, i) => ({ time: (start || 0) + i * HOUR, temp: t, code: code === undefined ? 3 : code, isDay: true, rain: rain ? rain[i] : 0 }));
}

// ---- chart: points and line -------------------------------------------------------------------

test('weatherpage chart: one point every 26px from x = 8; the warmest hour at the top of the band, the coldest at its bottom', () => {
  const { calc } = load(), P = calc.PLOT;
  const points = calc.chartPoints(series(MOCK_T));
  assert.equal(points.length, 24);
  points.forEach((p, i) => assert.equal(p.x, 8 + 26 * i));
  assert.equal(points[17].y, P.top);       // 21°, the warmest
  assert.equal(points[10].y, P.bottom);    // 16.2°, the coldest
  assert.equal(points[23].x, 606);
  assert.ok(points[23].x <= P.w);
  // linear in between: 18.6° is half way between 16.2° and 21°
  assert.equal(calc.chartPoints(series([16.2, 18.6, 21]))[1].y, (P.top + P.bottom) / 2);
  // warmer is higher on the screen, hour after hour
  for (let i = 1; i < 24; i++) assert.equal(Math.sign(points[i - 1].y - points[i].y), Math.sign(MOCK_T[i] - MOCK_T[i - 1]), 'hour ' + i);
});

test('weatherpage chart: an almost flat day is not blown up to the full height, and frost is drawn like any temperature', () => {
  const { calc } = load(), P = calc.PLOT, mid = (P.top + P.bottom) / 2;
  for (const p of calc.chartPoints(series([20, 20, 20, 20]))) assert.equal(p.y, mid);
  const gentle = calc.chartPoints(series([20, 21, 20.5]));   // one degree: a quarter of the band (4° fill it)
  assert.equal(gentle[0].y - gentle[1].y, (P.bottom - P.top) / 4);
  assert.equal((gentle[0].y + gentle[1].y) / 2, mid);
  const frost = calc.chartPoints(series([-3.4, 0, 2.6]));
  assert.equal(frost[0].y, P.bottom);
  assert.equal(frost[2].y, P.top);
  assert.ok(frost[1].y > P.top && frost[1].y < P.bottom);
});

/** 'M x y C …' as [{c1, c2, end}], with the start point. */
function parsePath(d) {
  const nums = d.replace(/[MC]/g, ' ').trim().split(/\s+/).map(Number);
  assert.ok(nums.every((n) => !isNaN(n)), d);
  const segs = [];
  for (let i = 2; i < nums.length; i += 6) segs.push({ c1: { x: nums[i], y: nums[i + 1] }, c2: { x: nums[i + 2], y: nums[i + 3] }, end: { x: nums[i + 4], y: nums[i + 5] } });
  return { start: { x: nums[0], y: nums[1] }, segs };
}

test('weatherpage chart: the smooth line goes through every hour and never bulges past the two hours it joins', () => {
  const { calc, Weather } = load();
  const all = [series(MOCK_T), series([0, 10, 0, 10, 0, 10]), series([5, 5, 5, 20, 20, 20]), series([1, 2, 4, 8, 16, 32]),
    shaped(Weather, 'newyork').data.hours, shaped(Weather, 'adelaide').data.hours];
  for (const hours of all) {
    const points = calc.chartPoints(hours), path = parsePath(calc.smoothPath(points));
    assert.deepEqual(path.start, points[0]);
    assert.equal(path.segs.length, points.length - 1);
    path.segs.forEach((s, i) => {
      const a = points[i], b = points[i + 1], lo = Math.min(a.y, b.y) - 0.05, hi = Math.max(a.y, b.y) + 0.05;
      assert.deepEqual(s.end, b, 'segment ' + i + ' ends on its hour');
      // both control points between the two hours, in x and in y: the curve stays inside their box
      for (const c of [s.c1, s.c2]) {
        assert.ok(c.x > a.x && c.x < b.x, 'segment ' + i + ' x');
        assert.ok(c.y >= lo && c.y <= hi, 'segment ' + i + ' y ' + c.y + ' outside ' + a.y + '…' + b.y);
      }
    });
  }
});

test('weatherpage chart: the line is level through a peak and through a flat stretch; short series still draw', () => {
  const { calc } = load();
  const zig = calc.chartPoints(series([0, 10, 0])), path = parsePath(calc.smoothPath(zig));
  assert.equal(path.segs[0].c2.y, zig[1].y);   // arrives at the peak horizontally…
  assert.equal(path.segs[1].c1.y, zig[1].y);   // …and leaves it horizontally
  const flat = parsePath(calc.smoothPath(calc.chartPoints(series([7, 7, 7]))));
  for (const s of flat.segs) assert.deepEqual([s.c1.y, s.c2.y, s.end.y], [flat.start.y, flat.start.y, flat.start.y]);
  assert.equal(calc.smoothPath([]), '');
  assert.equal(calc.smoothPath([{ x: 8, y: 100 }]), 'M8 100');
  assert.equal(calc.smoothPath([{ x: 8, y: 100 }, { x: 34, y: 80 }]).indexOf('M8 100 C'), 0);
});

test('weatherpage chart: the fill is the line closed along the base', () => {
  const { calc } = load(), P = calc.PLOT;
  const points = calc.chartPoints(series(MOCK_T));
  const line = calc.smoothPath(points), area = calc.areaPath(points);
  assert.equal(area, line + ' L606 ' + P.base + ' L8 ' + P.base + ' Z');
  assert.equal(calc.areaPath([{ x: 8, y: 100 }]), '');
});

test('weatherpage chart: rain bars stand on the base, 16px wide, centred on their hour, and stay under the line', () => {
  const { calc } = load(), P = calc.PLOT;
  const bars = calc.rainBars(series([1, 1, 1, 1, 1, 1], [0, 50, 100, null, 140, -5]));
  assert.deepEqual(bars.map((b) => b.h), [3, 51, 102, 3, 102, 3]);   // 0% and "unknown" keep a 3px foot; never over 100%
  bars.forEach((b, i) => {
    assert.equal(b.x, 8 + 26 * i - 8);
    assert.equal(b.y + b.h, P.base);
    assert.ok(b.y >= P.bottom + 5, 'a full bar ends under the lowest point of the line');
  });
  assert.equal(P.barW, 16);
});

// ---- chart: labels ----------------------------------------------------------------------------

/** What every set of labels must hold to. Returns the hours that got one. */
function checkMarks(calc, hours, name) {
  const P = calc.PLOT, M = calc.MARK;
  const points = calc.chartPoints(hours), marks = calc.pickMarks(hours, points);
  assert.ok(marks.length >= 1 && marks.length <= M.max, name + ': ' + marks.length + ' labels');
  marks.forEach((m, k) => {
    assert.equal(m.text, calc.deg(Math.round(hours[m.i].temp)), name);
    assert.equal(m.w, M.icon + M.pad + calc.tempWidth(m.text), name);
    // inside the plot, which is inside the card
    assert.ok(m.x >= 0 && m.x + m.w <= P.w, name + ': label ' + m.text + ' leaves the plot sideways');
    assert.ok(m.y >= 0, name + ': label ' + m.text + ' leaves the plot at the top');
    // over its own hour
    assert.ok(points[m.i].x >= m.x && points[m.i].x <= m.x + m.w, name + ': label ' + m.text + ' is not over its hour');
    // above every piece of line that runs under it: the hours under the box and the first one on either side
    for (const p of points) if (p.x > m.x - P.step && p.x < m.x + m.w + P.step) assert.ok(m.y + M.icon + M.lift <= p.y + 0.5, name + ': label ' + m.text + ' on the line');
    if (k) {
      const prev = marks[k - 1];
      assert.ok(m.i > prev.i, name + ': in the order of the hours');
      assert.ok(m.x >= prev.x + prev.w + M.gap, name + ': ' + prev.text + ' and ' + m.text + ' closer than ' + M.gap + 'px');
    }
  });
  return marks.map((m) => m.i);
}

test('weatherpage chart: the mock-up gets its labels on now, the coldest and the warmest hour, and between them', () => {
  const { calc } = load();
  const hours = series(MOCK_T), which = checkMarks(calc, hours, 'mock-up');
  assert.equal(which[0], 0);
  assert.ok(which.includes(10), 'the coldest hour, 16.2°');
  assert.ok(which.includes(17), 'the warmest hour, 21°');
  assert.ok(which.length >= 5, 'about six: ' + which);
  assert.ok(which.includes(23), 'the far end of the day');
  const marks = calc.pickMarks(hours, calc.chartPoints(hours));
  assert.equal(marks[0].text, '19°');
  assert.equal(marks[0].x, 0);                                  // "now" would hang out to the left: kept in
  assert.equal(marks[marks.length - 1].x + marks[marks.length - 1].w, calc.PLOT.w);   // and the last one to the right
});

test('weatherpage chart: labels never overlap and never leave the plot, whatever the day looks like', () => {
  const { calc, Weather } = load();
  const cases = {
    hanoi: shaped(Weather, 'hanoi').data.hours, newyork: shaped(Weather, 'newyork').data.hours, adelaide: shaped(Weather, 'adelaide').data.hours,
    flat: series(new Array(24).fill(20)),
    rising: series(Array.from({ length: 24 }, (v, i) => 10 + i)),
    falling: series(Array.from({ length: 24 }, (v, i) => 30 - i)),
    frost: series(Array.from({ length: 24 }, (v, i) => -22 + Math.round(8 * Math.sin(i / 3)))),
    spikeFirst: series([35].concat(new Array(23).fill(12))),
    peakNextToNow: series([20, 30, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]),
    zigzag: series(Array.from({ length: 24 }, (v, i) => (i % 2 ? 28 : 9))),
    hot: series(Array.from({ length: 24 }, (v, i) => 100 + i)),
    three: series([5, 9, 7]), one: series([5])
  };
  for (const name of Object.keys(cases)) {
    const which = checkMarks(calc, cases[name], name);
    assert.equal(which[0], 0, name + ': the first label is "now"');
  }
  // the warmest and the coldest hour are named whenever they are not right beside "now"
  assert.deepEqual(checkMarks(calc, cases.rising, 'rising').filter((i) => i === 23), [23]);
  assert.ok(checkMarks(calc, cases.newyork, 'newyork').some((i) => i === 4 || i === 5), 'New York: the 2.6° of the early afternoon');
  assert.ok(checkMarks(calc, cases.newyork, 'newyork').some((i) => i === 16 || i === 17), 'New York: the −3.4° of the night');
  assert.deepEqual(calc.pickMarks([], []), []);
});

test('weatherpage chart: a label makes room for its text, minus sign included', () => {
  const { calc } = load();
  assert.equal(calc.deg(19), '19°');
  assert.equal(calc.deg(-3), '\u22123°');
  assert.equal(calc.deg(-0), '0°');
  assert.equal(calc.deg(null), '—');
  assert.equal(calc.deg(undefined), '—');
  // measured in Chromium at 26px / 600: "19°" 41.1, "20°" 47.4, "−20°" 64.4, "0°" 30.3, "100°" 59.1
  for (const [text, real] of [['19°', 41.1], ['20°', 47.4], ['\u221220°', 64.4], ['0°', 30.3], ['100°', 59.1], ['44°', 49.5], ['\u221211°', 50.9]]) {
    assert.ok(calc.tempWidth(text) >= real, text);
    assert.ok(calc.tempWidth(text) <= real + 6, text + ' is not padded by much');
  }
});

// ---- chart: the hour axis ---------------------------------------------------------------------

test('weatherpage chart: the hour axis reads the place\'s clock — Hà Nội, Adelaide (+10:30), New York', () => {
  const { calc, Weather } = load();
  const expected = {
    hanoi: ['Bây giờ', '02:00', '06:00', '10:00', '14:00', '18:00'],
    adelaide: ['Bây giờ', '05:30', '09:30', '13:30', '17:30', '21:30'],
    newyork: ['Bây giờ', '14:00', '18:00', '22:00', '02:00', '06:00']
  };
  for (const place of Object.keys(expected)) {
    const { data, f, at: now } = shaped(Weather, place);
    const marks = calc.hourMarks(data.hours, data.utcOffset, now);
    assert.deepEqual(marks.map((m) => m.text), expected[place], place);
    assert.deepEqual(marks.map((m) => m.i), [0, 4, 8, 12, 16, 20]);
    assert.deepEqual(marks.map((m) => m.x), [0, 104, 208, 312, 416, 520]);
    // the same clock times as Open-Meteo wrote them for the place (the fixture's own strings)
    const from = f.hourly.time.findIndex((t) => Date.parse(t + ':00Z') - f.utc_offset_seconds * 1000 === data.hours[0].time);
    marks.slice(1).forEach((m) => assert.equal(m.text, f.hourly.time[from + m.i].slice(11), place));
  }
});

test('weatherpage chart: the first hour is only called "Bây giờ" while now is inside it', () => {
  const { calc } = load();
  const start = at('2026-12-25T20:00', 25200), hours = series(MOCK_T, null, start);
  assert.equal(calc.hourMarks(hours, 25200, start)[0].text, 'Bây giờ');
  assert.equal(calc.hourMarks(hours, 25200, start + 59 * MIN)[0].text, 'Bây giờ');
  assert.equal(calc.hourMarks(hours, 25200, start - MIN)[0].text, '20:00');       // the TV's clock is behind
  assert.equal(calc.hourMarks(hours, 0, start - MIN)[0].text, '13:00');           // the same instant in UTC
  assert.deepEqual(calc.hourMarks(hours.slice(0, 6), 25200, start).map((m) => m.text), ['Bây giờ', '00:00']);
  assert.deepEqual(calc.hourMarks([], 25200, start), []);
  assert.equal(calc.placeClock(at('2026-12-26T02:15', 37800), 37800), '02:15');
  assert.equal(calc.isoDate(at('2026-12-25T23:30', -18000), -18000), '2026-12-25');
  assert.equal(calc.isoDate(at('2026-12-25T23:30', -18000), 25200), '2026-12-26');   // the same instant, in Hà Nội
});

// ---- day columns: the min–max bar -------------------------------------------------------------

test('weatherpage days: each bar sits on the week\'s own range, warm end up', () => {
  const { calc } = load();
  const days = mockup().days, range = calc.weekRange(days);
  assert.deepEqual(range, { lo: 11, hi: 22 });
  const bars = days.map((d) => calc.rangeBar(d, range));
  assert.deepEqual(bars[0], { top: 0, len: 65 });                 // 22° / 16°: from the very top, 6° of 11°
  assert.deepEqual(bars[4], { top: 65, len: 55 });                // 16° / 11°: down to the very bottom
  assert.deepEqual(bars[5], { top: 33, len: 87 });                // 19° / 11°
  bars.forEach((b, i) => {
    assert.ok(b.top >= 0 && b.top + b.len <= 120, 'day ' + i + ' inside the 120px track');
    assert.ok(b.len >= 12, 'day ' + i);
    // a warmer maximum starts higher; a colder minimum ends lower
    if (i) {
      assert.equal(Math.sign(bars[i - 1].top - b.top), Math.sign(days[i].max - days[i - 1].max), 'top of day ' + i);
    }
  });
});

test('weatherpage days: bars at the edges of what can be drawn', () => {
  const { calc } = load();
  assert.deepEqual(calc.rangeBar({ max: 20, min: 20 }, { lo: 10, hi: 30 }), { top: 60, len: 12 });     // a dot, not nothing
  assert.deepEqual(calc.rangeBar({ max: 10, min: 10 }, { lo: 10, hi: 30 }), { top: 108, len: 12 });     // …kept inside the track
  assert.deepEqual(calc.rangeBar({ max: 30, min: 10 }, { lo: 10, hi: 30 }), { top: 0, len: 120 });
  assert.deepEqual(calc.rangeBar({ max: 5, min: 5 }, { lo: 5, hi: 5 }), { top: 54, len: 12 });         // a week of one temperature
  assert.deepEqual(calc.rangeBar({ max: 2, min: -8 }, { lo: -8, hi: 12 }), { top: 60, len: 60 });      // frost
  assert.equal(calc.rangeBar({ max: null, min: 3 }, { lo: 0, hi: 9 }), null);
  assert.equal(calc.rangeBar({ max: 4, min: 3 }, null), null);
  assert.equal(calc.weekRange([{ max: null, min: null }]), null);
  assert.deepEqual(calc.weekRange([{ max: 3, min: -3 }, { max: null, min: -8 }, { max: 9, min: 4 }]), { lo: -8, hi: 9 });
});

test('weatherpage days: names and dates of the columns, and of the left panel', () => {
  const { calc } = load();
  assert.deepEqual(calc.dayLabel('2026-12-26', false), { name: 'T7', date: '26/12', full: 'Thứ Bảy, 26/12' });
  assert.deepEqual(calc.dayLabel('2026-12-27', false), { name: 'CN', date: '27/12', full: 'Chủ Nhật, 27/12' });
  assert.deepEqual(calc.dayLabel('2026-12-25', true), { name: 'Hôm nay', date: '25/12', full: 'Thứ Sáu, 25/12' });
  assert.deepEqual(calc.dayLabel('2027-01-01', false), { name: 'T6', date: '01/01', full: 'Thứ Sáu, 01/01' });
  const en = load({ en: true }).calc;
  assert.deepEqual(en.dayLabel('2026-12-26', false), { name: 'Sat', date: '26/12', full: 'Saturday, 26/12' });
  assert.equal(en.dayLabel('2026-12-27', false).name, 'Sun');
});

// ---- sun --------------------------------------------------------------------------------------

test('weatherpage sun: the arc starts at sunrise, tops out in the middle, ends at sunset', () => {
  const { calc } = load(), A = calc.ARC;
  assert.deepEqual(calc.arcPoint(0), { x: 28, y: 92 });
  assert.deepEqual(calc.arcPoint(1), { x: 348, y: 92 });
  assert.deepEqual(calc.arcPoint(0.5), { x: 188, y: 14 });
  let prev = calc.arcPoint(0);
  for (let t = 0.05; t <= 1.0001; t += 0.05) {
    const p = calc.arcPoint(t);
    assert.ok(p.x > prev.x, 'the sun only moves right');
    assert.ok(p.y <= A.base && p.y >= 14, 'between the horizon and the top');
    assert.equal(Math.sign(prev.y - p.y), t <= 0.5001 ? 1 : -1, 'up until midday, down after: t=' + t.toFixed(2));
    // the same height at the same time before and after midday
    assert.ok(Math.abs(calc.arcPoint(1 - t).y - p.y) < 0.11);
    prev = p;
  }
  // the walked part of the path ends where the sun is
  for (const t of [0.1, 0.37, 0.5, 0.9]) {
    const p = calc.arcPoint(t), nums = calc.arcWalked(t).replace(/[MC]/g, ' ').trim().split(/\s+/).map(Number);
    assert.deepEqual(nums.slice(0, 2), [28, 92]);
    assert.ok(Math.abs(nums[6] - p.x) < 0.11 && Math.abs(nums[7] - p.y) < 0.11, 't=' + t);
  }
});

test('weatherpage sun: where it stands and what the line says — before sunrise, midday, late afternoon, after sunset', () => {
  const { calc } = load();
  const off = 25200, d = mockup().days, today = d[0], next = d[1];   // 25/12: 06:32 – 17:21; 26/12: 06:32
  const sun = (clock) => calc.sunInfo(today, next, at('2026-12-25T' + clock, off), off, true);

  assert.deepEqual(sun('05:00'), { pos: null, note: 'Mọc sau 1 giờ 32 phút' });
  assert.deepEqual(sun('06:31'), { pos: null, note: 'Mọc sau 1 phút' });
  assert.deepEqual(sun('06:32'), { pos: 0, note: 'Lặn sau 10 giờ 49 phút' });
  const noon = sun('11:56');   // 324 of 649 minutes
  assert.ok(Math.abs(noon.pos - 0.5) < 0.002);
  assert.equal(noon.note, 'Lặn sau 5 giờ 25 phút');
  assert.equal(sun('15:11').note, 'Lặn sau 2 giờ 10 phút');
  assert.ok(Math.abs(sun('15:11').pos - 519 / 649) < 1e-9);
  assert.equal(sun('16:21').note, 'Lặn sau 1 giờ');
  assert.equal(sun('17:20').note, 'Lặn sau 1 phút');
  assert.ok(sun('17:20').pos < 1);
  // down: no sun on the arc, and the count runs to tomorrow's sunrise
  assert.deepEqual(sun('17:21'), { pos: null, note: 'Mọc lại sau 13 giờ 11 phút' });
  assert.deepEqual(sun('20:15'), { pos: null, note: 'Mọc lại sau 10 giờ 17 phút' });   // the sentence of the mock-up
  assert.deepEqual(sun('23:59'), { pos: null, note: 'Mọc lại sau 6 giờ 33 phút' });
});

test('weatherpage sun: across midnight the count goes on, on the new day\'s own column', () => {
  const { calc } = load();
  const data = mockup(), off = data.utcOffset;
  const before = calc.view(data, at('2026-12-25T23:59', off)), after = calc.view(data, at('2026-12-26T00:01', off));
  assert.equal(before.days[0].date, '2026-12-25');
  assert.equal(after.days[0].date, '2026-12-26');       // yesterday is gone from the columns
  assert.equal(after.days.length, 6);
  assert.equal(after.isToday, true);
  const a = calc.sunInfo(before.days[0], before.days[1], before.now, off, true);
  const b = calc.sunInfo(after.days[0], after.days[1], after.now, off, true);
  assert.equal(a.note, 'Mọc lại sau 6 giờ 33 phút');
  assert.equal(b.note, 'Mọc sau 6 giờ 31 phút');
  assert.equal(b.pos, null);
});

test('weatherpage sun: another day says how long it is; the place\'s offset decides, not the TV\'s', () => {
  const { calc, Weather } = load();
  const d = mockup().days;
  assert.deepEqual(calc.sunInfo(d[1], d[2], at('2026-12-25T20:15', 25200), 25200, false), { pos: null, note: 'Ngày dài 10 giờ 50 phút' });
  assert.deepEqual(calc.sunInfo(d[0], d[1], at('2026-12-25T12:00', 25200), 25200, false), { pos: null, note: 'Ngày dài 10 giờ 49 phút' });
  // Adelaide at 02:15 on the 26th: the sun of the 26th has not risen (05:59 at +10:30)
  const ad = shaped(Weather, 'adelaide');
  assert.deepEqual(calc.sunInfo(ad.data.days[0], ad.data.days[1], ad.at, ad.data.utcOffset, true), { pos: null, note: 'Mọc sau 3 giờ 44 phút' });
  assert.equal(calc.sunInfo(ad.data.days[0], ad.data.days[1], ad.at, ad.data.utcOffset, false).note, 'Ngày dài 14 giờ 31 phút');
  // New York at 10:45: up since 07:18, down at 16:34
  const ny = shaped(Weather, 'newyork'), s = calc.sunInfo(ny.data.days[0], ny.data.days[1], ny.at, ny.data.utcOffset, true);
  assert.equal(s.note, 'Lặn sau 5 giờ 49 phút');
  assert.ok(Math.abs(s.pos - 207 / 556) < 1e-9);
  // the same instant read with the wrong offset would put the sun somewhere else
  assert.notEqual(calc.sunInfo(ny.data.days[0], ny.data.days[1], ny.at, 0, true).note, s.note);
});

test('weatherpage sun: the last day of the forecast, and a day without sun times', () => {
  const { calc } = load();
  const d = mockup().days, last = d[6];   // 31/12: 06:34 – 17:25, nothing after it
  assert.equal(calc.sunInfo(last, undefined, at('2026-12-31T20:00', 25200), 25200, true).note, 'Mọc lại sau 10 giờ 34 phút');   // same time tomorrow
  assert.deepEqual(calc.sunInfo({ date: '2026-06-21', sunrise: null, sunset: null }, null, 0, 0, true), { pos: null, note: '' });
  assert.deepEqual(calc.sunInfo({ date: '2026-06-21', sunrise: '10:00', sunset: '09:00' }, null, 0, 0, false), { pos: null, note: '' });
  assert.equal(calc.instant('2026-12-25', '06:32', 25200), Date.parse('2026-12-24T23:32:00Z'));
  assert.equal(calc.instant('2026-12-26', '05:59', 37800), Date.parse('2026-12-25T19:29:00Z'));
  assert.equal(calc.instant('2026-12-25', null, 0), null);
  assert.equal(calc.instant('rubbish', '06:00', 0), null);
});

test('weatherpage: lengths of time in words', () => {
  const { calc } = load();
  assert.equal(calc.span(130 * MIN), '2 giờ 10 phút');
  assert.equal(calc.span(45 * MIN), '45 phút');
  assert.equal(calc.span(3 * HOUR), '3 giờ');
  assert.equal(calc.span(20000), '1 phút');           // never "0 phút"
  assert.equal(calc.span(59.6 * MIN), '1 giờ');
});

// ---- the rain sentence ------------------------------------------------------------------------

test('weatherpage rain: hours of the day as they are said', () => {
  const { calc } = load();
  const said = (h) => calc.hourPhrase(h, 0);
  assert.equal(said(0), 'nửa đêm');
  assert.equal(said(1), '1 giờ sáng');
  assert.equal(said(10), '10 giờ sáng');
  assert.equal(said(11), '11 giờ trưa');
  assert.equal(said(12), '12 giờ trưa');
  assert.equal(said(13), '1 giờ chiều');
  assert.equal(said(16), '4 giờ chiều');
  assert.equal(said(17), '5 giờ chiều');
  assert.equal(said(18), '6 giờ tối');
  assert.equal(said(21), '9 giờ tối');
  assert.equal(said(22), '10 giờ đêm');
  assert.equal(said(23), '11 giờ đêm');
  assert.equal(calc.hourPhrase(16, 30), '16:30');     // a half-hour zone: the clock time
  assert.equal(calc.hourPhrase(0, 30), '00:30');
});

test('weatherpage rain: the mock-up — drizzle from the first hour with 50%, tomorrow evening', () => {
  const { calc } = load();
  const data = mockup(), v = calc.view(data, data.at);
  assert.deepEqual(calc.rainSummary(data, v.hours, data.at), { wet: true, text: 'Mưa phùn từ 6 giờ tối mai' });
  // seen after midnight it is no longer "tomorrow"
  const later = at('2026-12-26T00:10', 25200);
  assert.equal(calc.rainSummary(data, calc.view(data, later).hours, later).text, 'Mưa phùn từ 6 giờ tối');
});

test('weatherpage rain: a dry day says so, for as far as the forecast reaches', () => {
  const { calc, Weather } = load();
  const ad = shaped(Weather, 'adelaide');
  assert.deepEqual(calc.rainSummary(ad.data, ad.data.hours, ad.at), { wet: false, text: 'Không mưa trong 24 giờ tới' });
  const start = at('2026-12-25T08:00', 0), dry = { at: start, utcOffset: 0, code: 0, rainIn: null };
  assert.equal(calc.rainSummary(dry, series(new Array(24).fill(20), new Array(24).fill(10), start), start).text, 'Không mưa trong 24 giờ tới');
  assert.equal(calc.rainSummary(dry, series(new Array(14).fill(20), null, start), start).text, 'Không mưa trong 14 giờ tới');
  assert.deepEqual(calc.rainSummary(dry, [], start), { wet: false, text: '' });
});

test('weatherpage rain: which hour, which day, and what falls', () => {
  const { calc } = load();
  const start = at('2026-12-25T08:00', 0), base = { at: start, utcOffset: 0, code: 3, rainIn: null };
  const rainAt = (i, p, code) => { const r = new Array(24).fill(0); r[i] = p; const h = series(new Array(24).fill(20), r, start); h[i].code = code; return h; };
  const say = (hours, now, data) => calc.rainSummary(data || base, hours, now === undefined ? start : now).text;
  assert.equal(say(rainAt(8, 50, 61)), 'Mưa từ 4 giờ chiều');                // 16:00 today
  assert.equal(say(rainAt(8, 49, 61)), 'Khả năng mưa cao nhất 49%');         // under 50%: no hour is named
  assert.equal(say(rainAt(8, 29, 61)), 'Không mưa trong 24 giờ tới');
  assert.equal(say(rainAt(3, 90, 80)), 'Mưa rào từ 11 giờ trưa');
  assert.equal(say(rainAt(4, 90, 95)), 'Dông từ 12 giờ trưa');
  assert.equal(say(rainAt(14, 70, 53)), 'Mưa phùn từ 10 giờ đêm');
  assert.equal(say(rainAt(16, 70, 63)), 'Mưa từ nửa đêm');                   // midnight: no "mai" needed
  assert.equal(say(rainAt(17, 70, 63)), 'Mưa từ 1 giờ sáng mai');
  assert.equal(say(rainAt(23, 100, 73)), 'Tuyết từ 7 giờ sáng mai');
  assert.equal(say(rainAt(8, 80, 3)), 'Có thể mưa từ 4 giờ chiều');          // the code says clouds, the probability says rain
  assert.equal(say(rainAt(0, 80, 3)), 'Có thể mưa trong giờ này');           // the hour that has begun
  assert.equal(say(rainAt(1, 80, 61), start + 59 * MIN), 'Mưa từ 9 giờ sáng');
  // the first hour that reaches 50% is named, not the wettest
  const two = rainAt(5, 60, 51); two[9].rain = 95; two[9].code = 65;
  assert.equal(say(two), 'Mưa phùn từ 1 giờ chiều');
  // a place half an hour off: the clock time instead of "giờ chiều"
  const half = at('2026-12-26T01:30', 37800), adelaide = { at: half, utcOffset: 37800, code: 0, rainIn: null };
  const r = new Array(24).fill(0); r[15] = 60;
  const hours = series(new Array(24).fill(20), r, half, 61);
  assert.equal(calc.rainSummary(adelaide, hours, half).text, 'Mưa từ 16:30');
  r[15] = 0; r[23] = 60;
  assert.equal(calc.rainSummary(adelaide, series(new Array(24).fill(20), r, half, 61), half).text, 'Mưa từ 00:30 mai');
});

test('weatherpage rain: rain within two hours counts down, and gives way once its time is over', () => {
  const { calc, Weather } = load();
  const ny = shaped(Weather, 'newyork'), data = ny.data;   // 10:45, 0.3 mm forecast for 11:30; 55% in the hour from 11:00
  assert.equal(data.rainIn, 45);
  const say = (plus) => { const now = ny.at + plus * MIN; return calc.rainSummary(data, calc.view(data, now).hours, now).text; };
  assert.equal(say(0), 'Có thể mưa sau ~45 phút');
  assert.equal(say(10), 'Có thể mưa sau ~35 phút');
  assert.equal(say(35), 'Có thể mưa sau ~10 phút');
  assert.equal(say(36), 'Sắp mưa');
  assert.equal(say(50), 'Sắp mưa');                     // 11:35, inside the quarter hour it was forecast for
  assert.equal(say(61), 'Có thể mưa trong giờ này');    // 11:46: that forecast is spent, the hourly one speaks (55% from 11:00)
  assert.equal(say(-1), 'Có thể mưa sau ~46 phút');     // the TV's clock was put back by less than a minute or so
  // …by more: nobody knows how old the reading is, so nothing is counted from it. The hourly forecast speaks.
  assert.equal(say(-5), 'Có thể mưa từ 11 giờ trưa');
  assert.equal(say(-90), 'Có thể mưa từ 11 giờ trưa');
});

test('weatherpage rain: when it is raining now, that is the sentence', () => {
  const { calc } = load();
  const start = at('2026-12-25T08:00', 0), hours = series(new Array(24).fill(20), new Array(24).fill(90), start, 61);
  const data = (code, rainIn) => ({ at: start + 10 * MIN, utcOffset: 0, code, rainIn: rainIn === undefined ? null : rainIn });
  const now = start + 20 * MIN;
  assert.deepEqual(calc.rainSummary(data(61), hours, now), { wet: true, text: 'Đang mưa' });
  assert.equal(calc.rainSummary(data(53), hours, now).text, 'Đang mưa');
  assert.equal(calc.rainSummary(data(82), hours, now).text, 'Đang mưa');
  assert.equal(calc.rainSummary(data(95), hours, now).text, 'Đang mưa');
  assert.equal(calc.rainSummary(data(73), hours, now).text, 'Tuyết đang rơi');
  assert.equal(calc.rainSummary(data(3), hours, now).text, 'Có thể mưa trong giờ này');
  assert.equal(calc.rainSummary(data(3, 0), hours, now).text, 'Sắp mưa');
  // a reading from this morning says nothing about now: the hourly forecast does
  assert.equal(calc.rainSummary(data(61), hours.slice(3), start + 3 * HOUR + 20 * MIN).text, 'Có thể mưa trong giờ này');
});

test('weatherpage rain: the three fixtures', () => {
  const { calc, Weather } = load();
  const say = (place) => { const s = shaped(Weather, place); return calc.rainSummary(s.data, calc.view(s.data, s.at).hours, s.at).text; };
  assert.equal(say('hanoi'), 'Mưa phùn từ 8 giờ tối mai');      // 50% in the hour from 20:00 on the 26th, code 51
  assert.equal(say('newyork'), 'Có thể mưa sau ~45 phút');
  assert.equal(say('adelaide'), 'Không mưa trong 24 giờ tới');
});

// ---- what of a forecast is shown --------------------------------------------------------------

test('weatherpage view: a fresh forecast shows the reading; its first hour carries the same number', () => {
  const { calc, Weather } = load();
  const { data, at: now } = shaped(Weather, 'hanoi');
  const v = calc.view(data, now);
  assert.equal(v.days.length, 7);
  assert.equal(v.hours.length, 24);
  assert.equal(v.isToday, true);
  assert.equal(v.stale, false);
  assert.deepEqual(v.cur, { live: true, temp: 19, code: 2, isDay: false, feels: 18, humidity: 78, wind: 12, windDir: 48, uv: data.uv });
  assert.equal(v.hours[0].temp, 19);                  // the chart's "now" is the big number
  assert.equal(v.hours[0].time, data.hours[0].time);
  assert.equal(data.hours[0].temp, 17.7);             // …and the forecast it was given is left as it was
  assert.equal(v.hours[1].temp, data.hours[1].temp);
});

test('weatherpage view: hours that have passed and days that are over are left out', () => {
  const { calc, Weather } = load();
  const { data, at: t0 } = shaped(Weather, 'hanoi');   // taken at 22:45 on the 25th
  const in2h = calc.view(data, t0 + 2 * HOUR);          // 00:45 on the 26th
  assert.equal(in2h.days[0].date, '2026-12-26');
  assert.equal(in2h.days.length, 6);
  assert.equal(in2h.hours.length, 22);
  assert.equal(in2h.hours[0].time, data.hours[2].time);
  assert.equal(in2h.cur.live, true);                    // two hours old: still the reading
  assert.equal(in2h.stale, false);

  const in4h = calc.view(data, t0 + 4 * HOUR);          // 02:45: three hours have passed, the reading is history
  assert.equal(in4h.stale, true);
  assert.deepEqual(in4h.cur, { live: false, temp: 16, code: data.hours[4].code, isDay: false });   // the forecast of this hour, 16.2°
  assert.equal(in4h.hours[0].temp, 16.2);

  const nextDay = calc.view(data, t0 + 30 * HOUR);      // no hour left, six days are
  assert.equal(nextDay.hours.length, 0);
  assert.equal(nextDay.cur, null);
  assert.equal(nextDay.isToday, true);
  assert.equal(nextDay.days[0].date, '2026-12-27');

  assert.equal(calc.view(data, t0 + 8 * 24 * HOUR), null);   // nothing of it is ahead any more
  assert.equal(calc.view(null, t0), null);
  assert.equal(calc.view({ days: [] }, t0), null);
  // a TV whose clock is a day behind: no column is "today"
  const behind = calc.view(data, t0 - 24 * HOUR);
  assert.equal(behind.isToday, false);
  assert.equal(behind.cur, null);
  assert.equal(behind.days.length, 7);
});

test('weatherpage view: a forecast stamped ahead of the clock is shown like one that is too old', () => {
  const { calc, Weather } = load();
  const { data, at: t0 } = shaped(Weather, 'hanoi');   // stamped 22:45
  // the TV's clock has been put back since: by two hours, by a day, by five minutes
  for (const back of [2 * HOUR, 5 * MIN, 61 * 1000]) {
    const v = calc.view(data, t0 - back);
    assert.equal(v.stale, true, String(back));
    assert.notEqual(v.cur && v.cur.live, true, String(back));
  }
  const fiveBack = calc.view(data, t0 - 5 * MIN);       // 22:40: the forecast of the hour, as for an old reading
  assert.deepEqual(fiveBack.cur, { live: false, temp: 18, code: data.hours[0].code, isDay: false });
  assert.equal(fiveBack.hours[0].temp, 17.7);
  assert.equal(calc.view(data, t0 - 2 * HOUR).cur, null);   // 20:45: no hour of the forecast holds this moment
  // a clock that a time sync put back by seconds is no reason
  for (const back of [0, 1000, 60 * 1000]) {
    const v = calc.view(data, t0 - back);
    assert.equal(v.stale, false, String(back));
    assert.equal(v.cur.live, true, String(back));
  }
});

test('weatherpage view: the place\'s date decides what "today" is — Adelaide is already on the 26th', () => {
  const { calc, Weather } = load();
  const ad = shaped(Weather, 'adelaide'), ny = shaped(Weather, 'newyork');
  assert.equal(calc.view(ad.data, ad.at).days[0].date, '2026-12-26');
  assert.equal(calc.view(ny.data, ny.at).days[0].date, '2026-12-25');
  assert.equal(calc.view(ad.data, ad.at).isToday, true);
  assert.equal(calc.view(ny.data, ny.at).isToday, true);
  assert.equal(ad.at, ny.at);                                    // the same instant
});

// ---- the page ---------------------------------------------------------------------------------

/** A page with a forecast drawn at the forecast's own time; `exits` collects what onExit was told. */
function page(o) {
  o = o || {};
  const m = load(o), exits = [];
  const data = o.data === undefined ? mockup() : o.data;
  m.WeatherPage.init({ onExit: (dir) => exits.push(dir) });
  if (data) m.WeatherPage.tick(o.now || data.at);
  m.WeatherPage.render(data);
  m.WeatherPage.enter();
  // only the columns of the last draw: the stand-in document keeps the elements of earlier ones
  const cls = (i, c) => i < m.calc.state().days && m.$('wpDay' + i).classList.contains(c);
  return Object.assign(m, { exits, data, state: m.calc.state,
    press: (k, phase) => m.WeatherPage.key(k, phase || 'down'),
    focusedCols: () => [0, 1, 2, 3, 4, 5, 6].filter((i) => m.$('wpDay' + i) && cls(i, 'focused')),
    selCols: () => [0, 1, 2, 3, 4, 5, 6].filter((i) => m.$('wpDay' + i) && cls(i, 'sel')),
    title: () => /class="wpTitle">([^<]*)</.exec(m.$('wpNow').innerHTML)[1],
    now: () => m.$('wpNow').innerHTML,
    rows: () => [...m.$('wpNow').innerHTML.matchAll(/class="wpRow"><span>([^<]*)<\/span><b>([^<]*)<\/b>/g)].map((r) => r[1] + ': ' + r[2]),
    note: () => /class="wpSunNote">([^<]*)</.exec(m.$('wpNow').innerHTML)[1] });
}

test('weatherpage: init builds the page into #pageWx; without a forecast it shows the calm empty card', () => {
  const p = page({ data: null });
  const html = p.$('pageWx').innerHTML;
  for (const id of ['wpBody', 'wpNow', 'wpChart', 'wpAir', 'wpDays', 'wpEmpty']) assert.ok(p.$(id), id);
  assert.ok(html.indexOf('class="wpScrim"') >= 0);
  assert.equal(p.$('wpBody').classList.contains('hidden'), true);
  assert.equal(p.$('wpEmpty').classList.contains('hidden'), false);
  assert.ok(html.indexOf('Chưa có dữ liệu thời tiết') > 0);
  assert.ok(html.indexOf('Cần kết nối mạng để tải dự báo') > 0);
  // the legend names blue (home.js opens the themes) and Back, with or without a forecast
  assert.deepEqual([...html.matchAll(/<div id="wpKeys">(.*?)<\/div>/g)].map((m) => m[1].replace(/<[^>]*>/g, ' ').trim().split(/ +/).join(' ')), ['Chủ đề Back Trang chủ']);
  assert.deepEqual(p.state(), { sel: 0, focused: false, days: 0 });
  // keys still work on the empty page: there is a way out
  p.WeatherPage.focus();
  assert.equal(p.press('right'), true);
  assert.equal(p.press('left'), true);
  assert.equal(p.press('up'), true);
  assert.deepEqual(p.exits, []);
  assert.equal(p.press('back'), true);
  assert.deepEqual(p.exits, ['left']);
  // a forecast arrives, then goes again
  const data = mockup();
  p.WeatherPage.tick(data.at);                                      // the evening it is for, whatever today is
  p.WeatherPage.render(data);
  assert.equal(p.$('wpBody').classList.contains('hidden'), false);
  assert.equal(p.$('wpEmpty').classList.contains('hidden'), true);
  p.WeatherPage.render(null);
  assert.equal(p.$('wpBody').classList.contains('hidden'), true);
  assert.equal(p.$('wpEmpty').classList.contains('hidden'), false);
});

test('weatherpage: the mock-up\'s forecast, as the left panel, the chart, the air card and the columns write it', () => {
  const p = page();
  assert.equal(p.title(), 'Bây giờ');
  assert.ok(p.now().indexOf('<div class="wpCity">Hà Nội (Hoàn Kiếm)</div>') > 0);
  assert.ok(p.now().indexOf('>19°</span>') > 0);
  assert.ok(p.now().indexOf('<div class="wpText">Nhiều mây</div>') > 0);
  assert.ok(p.now().indexOf('<div class="wpFeel">Cảm giác như 18°</div>') > 0);
  assert.deepEqual(p.rows(), ['Cao / thấp: 22° / 16°', 'Mưa: 10%, 0 mm', 'Gió: 12 km/h ĐB', 'Độ ẩm: 78%', 'Chỉ số UV: 4 · Trung bình']);
  assert.equal(p.note(), 'Mọc lại sau 10 giờ 17 phút');
  assert.ok(p.now().indexOf('Mọc <b>06:32</b>') > 0 && p.now().indexOf('Lặn <b>17:21</b>') > 0);
  assert.equal(p.now().indexOf('wpStale'), -1);
  // the sentence comes before the arc in the panel: it has its own line, clear of horizon and path
  assert.ok(p.now().indexOf('class="wpSunNote"') < p.now().indexOf('<svg class="wpArc"'));
  assert.equal((p.now().match(/<circle /g) || []).length, 2);      // night: the two ends of the arc, no sun on it

  const chart = p.$('wpChart').innerHTML;
  assert.ok(chart.indexOf('<h2>24 giờ tới</h2>') > 0);
  assert.ok(chart.indexOf('<div id="wpRain" class="wet">Mưa phùn từ 6 giờ tối mai</div>') > 0);
  assert.equal((chart.match(/<rect /g) || []).length, 24);
  assert.deepEqual([...chart.matchAll(/class="wpHour"[^>]*>([^<]*)</g)].map((m) => m[1]), ['Bây giờ', '00:00', '04:00', '08:00', '12:00', '16:00']);
  assert.equal(chart.indexOf('<text'), -1);                         // labels are HTML over the svg, in the page's fonts

  const air = p.$('wpAir').innerHTML;
  assert.ok(air.indexOf('<span class="wpPm">PM2.5: 52 µg/m³</span>') > 0);
  assert.ok(air.indexOf('<span class="wpAqiNum wpAqi2">142</span>') > 0);
  assert.ok(air.indexOf('<span class="wpAqiLabel">Kém</span>') > 0);
  const faces = air.match(/class="wpFace( on)?"/g);
  assert.equal(faces.length, 6);
  assert.deepEqual(faces.map((f) => / on"/.test(f)), [false, false, true, false, false, false]);   // the third face, band 2
  assert.deepEqual([...air.matchAll(/class="wpRow"><span>([^<]*)<\/span><b>([^<]*)<\/b>/g)].map((r) => r[1] + ': ' + r[2]),
    ['Trẻ nhỏ, người già: Hạn chế ra ngoài', 'Tập thể dục: Nên tập trong nhà', 'Trong nhà: Đóng cửa sổ, bật máy lọc', 'Ra đường: Đeo khẩu trang lọc bụi mịn']);

  const days = p.$('wpDays').innerHTML;
  assert.deepEqual([...days.matchAll(/class="wpDayHead"><b>([^<]*)<\/b><span>([^<]*)</g)].map((d) => d[1] + ' ' + d[2]),
    ['Hôm nay 25/12', 'T7 26/12', 'CN 27/12', 'T2 28/12', 'T3 29/12', 'T4 30/12', 'T5 31/12']);
  assert.deepEqual([...days.matchAll(/class="wpHi">([^<]*)</g)].map((d) => d[1]), ['22°', '21°', '18°', '16°', '16°', '19°', '21°']);
  assert.deepEqual([...days.matchAll(/class="wpLo">([^<]*)</g)].map((d) => d[1]), ['16°', '16°', '14°', '12°', '11°', '11°', '12°']);
  assert.deepEqual([...days.matchAll(/<span>(\d+%)<\/span>/g)].map((d) => d[1]), ['10%', '50%', '65%', '80%', '25%', '5%', '5%']);
});

test('weatherpage keys: Left and Right walk the days, and the left panel follows', () => {
  const p = page();
  p.WeatherPage.focus(0);
  assert.deepEqual(p.state(), { sel: 0, focused: true, days: 7 });
  assert.deepEqual(p.focusedCols(), [0]);
  assert.equal(p.press('right'), true);
  assert.deepEqual(p.focusedCols(), [1]);
  assert.deepEqual(p.selCols(), [1]);
  assert.equal(p.title(), 'Thứ Bảy, 26/12');
  // another day: its maximum, its own rows (no humidity, no "feels like"), how long the day is
  assert.ok(p.now().indexOf('>21°</span>') > 0);
  assert.ok(p.now().indexOf('<div class="wpText">Mưa phùn nhẹ</div>') > 0);
  assert.ok(p.now().indexOf('<div class="wpFeel">Ban đêm 16°</div>') > 0);
  assert.deepEqual(p.rows(), ['Cao / thấp: 21° / 16°', 'Mưa: 50%, 0,8 mm', 'Gió: 14 km/h ĐB', 'Chỉ số UV: 3 · Trung bình']);
  assert.equal(p.note(), 'Ngày dài 10 giờ 50 phút');
  assert.ok(p.now().indexOf('Lặn <b>17:22</b>') > 0);
  for (let i = 0; i < 9; i++) p.press('right');                     // …and stops on the last day
  assert.deepEqual(p.state(), { sel: 6, focused: true, days: 7 });
  assert.equal(p.title(), 'Thứ Năm, 31/12');
  assert.deepEqual(p.exits, []);
  p.press('left');
  assert.deepEqual(p.focusedCols(), [5]);
  for (let i = 0; i < 5; i++) p.press('left');
  assert.deepEqual(p.state(), { sel: 0, focused: true, days: 7 });
  assert.equal(p.title(), 'Bây giờ');
  assert.deepEqual(p.exits, []);
  assert.equal(p.press('left'), true);                              // Left on Hôm nay: it stays there
  assert.deepEqual(p.state(), { sel: 0, focused: true, days: 7 });
  assert.deepEqual(p.exits, []);
});

test('weatherpage keys: Back goes to Trang chủ, Up and OK do nothing, the rest is not the page\'s', () => {
  const p = page();
  p.WeatherPage.focus(0);
  p.press('right'); p.press('right');
  assert.equal(p.press('ok'), true);
  assert.equal(p.press('ok', 'up'), true);
  assert.deepEqual(p.state(), { sel: 2, focused: true, days: 7 });
  assert.deepEqual(p.exits, []);
  assert.equal(p.press('up'), true);
  assert.deepEqual(p.exits, []);                                    // no tab bar shows here: nothing above the columns
  assert.equal(p.press('back'), true);
  assert.deepEqual(p.exits, ['left']);
  for (const k of ['down', 'blue', 'green', 'red', 'yellow', 'chup', 'chdown', '1', 'play']) {
    assert.equal(p.press(k), false, k);
    assert.equal(p.press(k, 'repeat'), false, k);
    assert.equal(p.press(k, 'up'), false, k);
  }
  assert.deepEqual(p.state(), { sel: 2, focused: true, days: 7 });
  assert.deepEqual(p.exits, ['left']);
  // releases are the page's own keys, and do nothing
  for (const k of ['left', 'right', 'up', 'back']) assert.equal(p.press(k, 'up'), true);
  assert.deepEqual(p.state(), { sel: 2, focused: true, days: 7 });
  assert.deepEqual(p.exits, ['left']);
});

test('weatherpage keys: selected and focused are two things — without the focus the day stays', () => {
  const p = page();
  p.WeatherPage.focus(0);
  p.press('right'); p.press('right'); p.press('right');
  p.WeatherPage.blur();
  assert.deepEqual(p.state(), { sel: 3, focused: false, days: 7 });
  assert.deepEqual(p.focusedCols(), []);
  assert.deepEqual(p.selCols(), [3]);
  assert.equal(p.title(), 'Thứ Hai, 28/12');                        // the left panel still shows it
  p.WeatherPage.focus();                                            // back on the same day
  assert.deepEqual(p.state(), { sel: 3, focused: true, days: 7 });
  assert.deepEqual(p.focusedCols(), [3]);
  p.WeatherPage.focus(1);
  assert.deepEqual(p.focusedCols(), [1]);
  assert.equal(p.title(), 'Thứ Bảy, 26/12');
  p.WeatherPage.focus(99);                                          // out of range: the last day
  assert.deepEqual(p.focusedCols(), [6]);
});

test('weatherpage: leaving drops the focus; coming back starts on Hôm nay', () => {
  const p = page();
  p.WeatherPage.focus(0);
  p.press('right'); p.press('right');
  p.WeatherPage.leave();
  assert.deepEqual(p.state(), { sel: 2, focused: false, days: 7 });
  assert.deepEqual(p.focusedCols(), []);
  p.WeatherPage.enter();
  assert.deepEqual(p.state(), { sel: 0, focused: false, days: 7 });   // enter() takes no focus
  assert.equal(p.title(), 'Bây giờ');
  assert.deepEqual(p.selCols(), [0]);
  p.WeatherPage.focus();
  assert.deepEqual(p.state(), { sel: 0, focused: true, days: 7 });
  // enter() while a column has the focus (focus came first) leaves it where it is
  p.press('right');
  p.WeatherPage.enter();
  assert.deepEqual(p.state(), { sel: 1, focused: true, days: 7 });
});

test('weatherpage keys: a held key — the one that brought the focus is ignored, a held Left stops on Hôm nay', () => {
  const p = page();
  p.WeatherPage.focus(0);                                           // Right on the tabs came here, still held
  assert.equal(p.press('right', 'repeat'), true);
  assert.equal(p.press('right', 'repeat'), true);
  assert.deepEqual(p.state(), { sel: 0, focused: true, days: 7 });
  p.press('right', 'up');
  p.press('right');                                                 // a new press counts, and so do its repeats
  p.press('right', 'repeat');
  p.press('right', 'repeat');
  assert.deepEqual(p.state(), { sel: 3, focused: true, days: 7 });
  p.press('left');
  for (let i = 0; i < 10; i++) p.press('left', 'repeat');
  assert.deepEqual(p.state(), { sel: 0, focused: true, days: 7 });
  p.press('left', 'up');
  p.press('left');
  assert.deepEqual(p.exits, []);                                    // Left is no way out, held or pressed again
  // Back acts once per press
  p.press('back'); p.press('back', 'repeat');
  assert.deepEqual(p.exits, ['left']);
});

test('weatherpage: keys that arrive without focus() give the columns the focus', () => {
  const p = page();
  assert.deepEqual(p.state(), { sel: 0, focused: false, days: 7 });
  p.press('right');
  assert.deepEqual(p.state(), { sel: 1, focused: true, days: 7 });
  assert.deepEqual(p.focusedCols(), [1]);
});

test('weatherpage render: the same forecast is not drawn twice; a new one is, and the selected day is kept', () => {
  const p = page();
  p.WeatherPage.focus(0);
  p.press('right'); p.press('right');
  p.$('wpChart').innerHTML = 'marker';
  p.WeatherPage.render(p.data);                                     // the same object
  p.WeatherPage.render(Object.assign({}, p.data));                  // the same forecast (at and loc)
  assert.equal(p.$('wpChart').innerHTML, 'marker');
  const next = Object.assign(mockup(), { at: p.data.at + 20 * MIN, temp: 17 });
  p.WeatherPage.render(next);
  assert.notEqual(p.$('wpChart').innerHTML, 'marker');
  assert.deepEqual(p.state(), { sel: 2, focused: true, days: 7 });
  assert.deepEqual(p.focusedCols(), [2]);                           // the fresh columns carry the marks again
  assert.equal(p.title(), 'Chủ Nhật, 27/12');
  // the same minute for another place is another forecast
  p.$('wpChart').innerHTML = 'marker';
  p.WeatherPage.render(Object.assign({}, next, { loc: locKey(PLACES.adelaide) }));
  assert.notEqual(p.$('wpChart').innerHTML, 'marker');
  assert.ok(p.now().indexOf('<div class="wpCity">Adelaide</div>') > 0);
  // null twice: the empty state is drawn once
  p.WeatherPage.render(null);
  p.$('wpEmpty').classList.add('probe');
  p.WeatherPage.render(null);
  p.WeatherPage.render(undefined);
  assert.equal(p.$('wpEmpty').classList.contains('probe'), true);
  assert.deepEqual(p.state(), { sel: 0, focused: true, days: 0 });
});

test('weatherpage: the selected day is a date — at midnight the columns move up and the panel stays on its day', () => {
  const midnight = (p) => p.data.at + 3 * HOUR + 45 * MIN;          // the mock-up is 20:15 in Hà Nội
  const heads = (p) => [...p.$('wpDays').innerHTML.matchAll(/class="wpDayHead"><b>([^<]*)<\/b><span>([^<]*)</g)].map((d) => d[1] + ' ' + d[2]);
  const p = page();
  p.WeatherPage.focus(0);
  p.press('right'); p.press('right'); p.press('right');
  p.WeatherPage.tick(midnight(p) - MIN);                            // 23:59
  assert.deepEqual([p.state(), p.title(), heads(p)[3]], [{ sel: 3, focused: true, days: 7 }, 'Thứ Hai, 28/12', 'T2 28/12']);
  p.WeatherPage.tick(midnight(p));                                  // 00:00: the 25th is over, no key was pressed
  assert.deepEqual(p.state(), { sel: 2, focused: true, days: 6 });
  assert.deepEqual(heads(p), ['Hôm nay 26/12', 'CN 27/12', 'T2 28/12', 'T3 29/12', 'T4 30/12', 'T5 31/12']);
  assert.equal(p.title(), 'Thứ Hai, 28/12');
  assert.deepEqual([p.focusedCols(), p.selCols()], [[2], [2]]);
  p.WeatherPage.tick(midnight(p) + 24 * HOUR);                      // and the night after
  assert.deepEqual([p.state(), p.title()], [{ sel: 1, focused: true, days: 5 }, 'Thứ Hai, 28/12']);
  p.WeatherPage.tick(midnight(p) + 48 * HOUR);                      // the day itself has come: it is Hôm nay
  assert.deepEqual([p.state(), heads(p)[0]], [{ sel: 0, focused: true, days: 4 }, 'Hôm nay 28/12']);
  p.WeatherPage.tick(midnight(p) + 72 * HOUR);                      // Hôm nay stays Hôm nay
  assert.deepEqual([p.state(), heads(p)[0]], [{ sel: 0, focused: true, days: 3 }, 'Hôm nay 29/12']);

  // the last column, and a day that is only marked (the tabs have the remote)
  const q = page();
  q.WeatherPage.focus(6);
  q.WeatherPage.blur();
  q.WeatherPage.tick(midnight(q));
  assert.deepEqual([q.state(), q.title(), q.selCols(), q.focusedCols()], [{ sel: 5, focused: false, days: 6 }, 'Thứ Năm, 31/12', [5], []]);
  // tomorrow becomes Hôm nay
  const r = page();
  r.WeatherPage.focus(1);
  r.WeatherPage.tick(midnight(r));
  assert.deepEqual([r.state(), heads(r)[0]], [{ sel: 0, focused: true, days: 6 }, 'Hôm nay 26/12']);
});

test('weatherpage render: a new forecast that starts on another date keeps the selected date, or the nearest column', () => {
  const p = page();
  p.WeatherPage.focus(3);                                           // 28/12
  const later = mockup();
  later.at = p.data.at + 20 * MIN;
  later.days = later.days.slice(2);                                 // a forecast whose first day is the 27th
  p.WeatherPage.render(later);
  assert.deepEqual([p.state(), p.title()], [{ sel: 1, focused: true, days: 5 }, 'Thứ Hai, 28/12']);
  const short = mockup();                                           // the date is not in it: the column it was in, or the last
  short.at = p.data.at + 40 * MIN;
  short.days = short.days.slice(0, 1);
  p.WeatherPage.render(short);
  assert.deepEqual(p.state(), { sel: 0, focused: true, days: 1 });
});

test('weatherpage: focus(0) goes to Hôm nay and selects it, whichever day was selected', () => {
  const p = page();
  p.WeatherPage.focus(0);
  p.press('right'); p.press('right'); p.press('right');
  assert.equal(p.title(), 'Thứ Hai, 28/12');
  p.WeatherPage.focus(0);                                           // from another column
  assert.deepEqual(p.state(), { sel: 0, focused: true, days: 7 });
  assert.deepEqual([p.focusedCols(), p.selCols(), p.title()], [[0], [0], 'Bây giờ']);
  p.press('right'); p.press('right');
  p.WeatherPage.blur();                                             // the remote is elsewhere, the 27th stays marked
  assert.deepEqual([p.state(), p.title()], [{ sel: 2, focused: false, days: 7 }, 'Chủ Nhật, 27/12']);
  p.WeatherPage.focus(0);                                           // from elsewhere
  assert.deepEqual([p.state(), p.focusedCols(), p.selCols(), p.title()], [{ sel: 0, focused: true, days: 7 }, [0], [0], 'Bây giờ']);
  p.WeatherPage.focus(0);                                           // and again: nothing to change
  assert.deepEqual(p.state(), { sel: 0, focused: true, days: 7 });
  assert.equal(p.press('right'), true);                             // the next press is the page's
  assert.deepEqual(p.focusedCols(), [1]);
  // on the empty page there is no column to go to
  const none = page({ data: null });
  none.WeatherPage.focus(0);
  assert.deepEqual(none.state(), { sel: 0, focused: true, days: 0 });
});

test('weatherpage render: a forecast given before init() is drawn by init()', () => {
  const m = load(), data = mockup();
  m.WeatherPage.tick(data.at);
  m.WeatherPage.render(data);                                       // nothing to draw into yet
  m.WeatherPage.init({ onExit() {} });
  assert.equal(m.$('wpBody').classList.contains('hidden'), false);
  assert.equal(m.calc.state().days, 7);
  m.WeatherPage.init({ onExit() {} });                              // a second init builds nothing again
  assert.equal(m.calc.state().days, 7);
});

test('weatherpage: no clock on the page; "Cập nhật lúc" follows the 12- or 24-hour setting at once', () => {
  const data = mockup();
  data.at = new Date(2026, 11, 25, 20, 15).getTime();               // 20:15 on the TV's clock, whatever its time zone
  const p = page({ clock24: false, data });
  const line = () => /class="wpStale">([^<]*)</.exec(p.now())[1];
  p.WeatherPage.tick(new Date(data.at + 4 * HOUR));                 // a Date works as well as a number
  assert.equal(p.$('wpClock'), null);
  assert.match(line(), /^Cập nhật lúc 8:15\b/);
  assert.deepEqual([[0, 7], [12, 7], [9, 3]].map((c) => p.calc.clockText(new Date(2026, 0, 1, c[0], c[1]))), ['12:07', '12:07', '9:03']);
  p.Core.settings.clock24 = true;                                   // the setting changes while the page is up
  p.Core.emit('settings', 'clock24');
  assert.match(line(), /^Cập nhật lúc 20:15\b/);
  assert.deepEqual([[0, 7], [12, 7], [9, 3]].map((c) => p.calc.clockText(new Date(2026, 0, 1, c[0], c[1]))), ['00:07', '12:07', '09:03']);
});

test('weatherpage tick: the minutes move the sun and the rain sentence without a redraw; a new hour redraws', () => {
  const ny = load(), s = shaped(ny.Weather, 'newyork');
  const p = page({ data: s.data });
  assert.equal(p.note(), 'Lặn sau 5 giờ 49 phút');
  assert.equal((p.now().match(/<circle /g) || []).length, 4);      // by day: the sun and its halo are on the arc
  assert.ok(/id="wpRain" class="wet">Có thể mưa sau ~45 phút</.test(p.$('wpChart').innerHTML));
  const chartBefore = p.$('wpChart').innerHTML;
  p.WeatherPage.tick(s.at + 10 * MIN);                              // 10:55, the same hour
  assert.equal(p.note(), 'Lặn sau 5 giờ 39 phút');
  assert.equal(p.$('wpChart').innerHTML, chartBefore);              // the chart itself was left alone
  assert.equal(p.$('wpRain').textContent, 'Có thể mưa sau ~35 phút');
  p.WeatherPage.tick(s.at + 20 * MIN);                              // 11:05: the chart moves on an hour
  assert.notEqual(p.$('wpChart').innerHTML, chartBefore);
  assert.deepEqual([...p.$('wpChart').innerHTML.matchAll(/class="wpHour"[^>]*>([^<]*)</g)].map((m) => m[1])[1], '15:00');
  assert.equal((p.$('wpChart').innerHTML.match(/<rect /g) || []).length, 23);
  // while another day is selected the panel is not rewritten by the minutes
  p.WeatherPage.focus(2);
  p.$('wpNow').innerHTML = 'marker';
  p.WeatherPage.tick(s.at + 21 * MIN);
  assert.equal(p.$('wpNow').innerHTML, 'marker');
});

test('weatherpage: a forecast older than three hours says when it was updated, and stops calling itself a reading', () => {
  const p = page();
  const t0 = p.data.at, taken = new Date(t0);
  const hhmm = (d) => (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
  p.WeatherPage.tick(t0 + 3 * HOUR);                                // exactly three hours: still fresh
  assert.equal(p.now().indexOf('wpStale'), -1);
  assert.ok(p.now().indexOf('Cảm giác như 18°') > 0);
  p.WeatherPage.tick(t0 + 3 * HOUR + MIN);                          // 23:16 in Hà Nội
  const later = new Date(t0 + 3 * HOUR + MIN);
  const sameDay = later.getDate() === taken.getDate();
  const dd = (taken.getDate() < 10 ? '0' : '') + taken.getDate() + '/' + (taken.getMonth() < 9 ? '0' : '') + (taken.getMonth() + 1);
  assert.ok(p.now().indexOf('<div class="wpStale">Cập nhật lúc ' + hhmm(taken) + (sameDay ? '' : ', ' + dd) + '</div>') > 0, p.now().slice(0, 300));
  assert.equal(p.title(), 'Bây giờ');
  assert.ok(p.now().indexOf('<div class="wpFeel">Dự báo cho giờ này</div>') > 0);
  assert.ok(p.now().indexOf('>18°</span>') > 0);                    // the 18.4° forecast for 23:00, not the 19° read at 20:15
  assert.deepEqual(p.rows().map((r) => r.split(':')[0]), ['Cao / thấp', 'Mưa', 'Gió', 'Chỉ số UV']);   // no humidity without a reading
  // the next morning: yesterday's column is gone, the first one is the new today
  p.WeatherPage.tick(t0 + 12 * HOUR);
  assert.equal(p.state().days, 6);
  assert.ok(p.$('wpDays').innerHTML.indexOf('<b>Hôm nay</b><span>26/12</span>') > 0);
  // …and a new forecast takes the line away again
  p.WeatherPage.render(Object.assign(mockup(), { at: t0 + 12 * HOUR }));
  assert.equal(p.now().indexOf('wpStale'), -1);
});

test('weatherpage: a forecast stamped ahead of the clock carries the "Cập nhật lúc" line until the clock is there', () => {
  const p = page(), t0 = p.data.at, taken = new Date(t0);   // stamped 20:15; the TV's clock is put back to 20:05
  const hhmm = (d) => (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
  assert.equal(p.now().indexOf('wpStale'), -1);
  p.WeatherPage.tick(t0 - 10 * MIN);
  assert.ok(p.now().indexOf('<div class="wpStale">Cập nhật lúc ' + hhmm(taken) + '</div>') > 0, p.now().slice(0, 300));
  assert.ok(p.now().indexOf('<div class="wpFeel">Dự báo cho giờ này</div>') > 0);
  assert.equal(p.now().indexOf('Cảm giác như'), -1);
  p.WeatherPage.tick(t0 - 2 * MIN);
  assert.ok(p.now().indexOf('wpStale') > 0);
  p.WeatherPage.tick(t0 - MIN);                                     // within a minute of the stamp: a reading again
  assert.equal(p.now().indexOf('wpStale'), -1);
  assert.ok(p.now().indexOf('Cảm giác như 18°') > 0);
});

test('weatherpage: staleText gives the date when the update was on another day', () => {
  const { calc } = load();
  const a = new Date(2026, 11, 25, 14, 5).getTime();
  assert.equal(calc.staleText(a, new Date(2026, 11, 25, 18, 0).getTime()), 'Cập nhật lúc 14:05');
  assert.equal(calc.staleText(a, new Date(2026, 11, 26, 7, 0).getTime()), 'Cập nhật lúc 14:05, 25/12');
});

test('weatherpage air: no reading is a quiet line; an old reading says when it was taken', () => {
  const none = page({ data: Object.assign(mockup(), { aqi: null, pm25: null, aqiAt: null }) });
  const air = none.$('wpAir').innerHTML;
  assert.ok(air.indexOf('<h2>Chất lượng không khí</h2>') > 0);
  assert.ok(air.indexOf('<div class="wpNone">Chưa có số liệu không khí</div>') > 0);
  assert.equal(air.indexOf('class="face"'), -1);
  assert.equal(air.indexOf('wpAqiNum'), -1);

  // the air request has failed for five hours while the forecast kept arriving
  const data = mockup(), taken = new Date(2026, 11, 25, 9, 40).getTime();
  const { calc } = load();
  assert.equal(calc.airNote(Object.assign({}, data, { at: taken + 5 * HOUR, aqiAt: taken }), taken + 5 * HOUR), 'Đo lúc 09:40');
  assert.equal(calc.airNote(Object.assign({}, data, { at: taken + 2 * HOUR, aqiAt: taken }), taken + 2 * HOUR), '');   // not old yet
  assert.equal(calc.airNote(Object.assign({}, data, { at: taken + 30 * HOUR, aqiAt: taken }), taken + 30 * HOUR), 'Đo ngày 25/12');
  // as old as the forecast itself: the left panel's "Cập nhật lúc" already says it
  assert.equal(calc.airNote(Object.assign({}, data, { at: taken, aqiAt: taken }), taken + 5 * HOUR), '');
  assert.equal(calc.airNote(Object.assign({}, data, { at: taken, aqiAt: null }), taken + 5 * HOUR), '');
  const old = page({ data: Object.assign(mockup(), { aqiAt: data.at - 5 * HOUR }) });
  assert.ok(/<span class="wpPm wpStale">Đo (lúc|ngày) [\d:\/]+<\/span>/.test(old.$('wpAir').innerHTML));
  assert.equal(old.$('wpAir').innerHTML.indexOf('PM2.5'), -1);
});

test('weatherpage air: every band — its face ringed, its number in its colour class, its four rows', () => {
  for (const [aqi, level, label] of [[25, 0, 'Tốt'], [75, 1, 'Trung bình'], [142, 2, 'Kém'], [175, 3, 'Xấu'], [250, 4, 'Rất xấu'], [400, 5, 'Nguy hại']]) {
    const p = page({ data: Object.assign(mockup(), { aqi }) }), air = p.$('wpAir').innerHTML;
    assert.ok(air.indexOf('<span class="wpAqiNum wpAqi' + level + '">' + aqi + '</span>') > 0, String(aqi));
    assert.ok(air.indexOf('>' + label + '</span>') > 0, label);
    const faces = air.match(/class="wpFace( on)?"/g);
    assert.equal(faces.length, 6);
    faces.forEach((f, i) => assert.equal(/ on"/.test(f), i === level, aqi + ' face ' + i));
    assert.equal((air.match(/class="wpRow"/g) || []).length, 4);
  }
});

test('weatherpage: text from outside is escaped', () => {
  const evil = { name: '<img src=x onerror=alert(1)> & "Quận 1"', latitude: 1, longitude: 2 };
  const data = Object.assign(mockup(), { loc: '1,2' });
  data.days[0].sunrise = '<b>06';
  const p = page({ data, locations: [PLACES.hanoi, evil] });
  assert.ok(p.now().indexOf('<div class="wpCity">&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Quận 1&quot;</div>') > 0);
  assert.equal(p.now().indexOf('<img'), -1);
  assert.ok(p.now().indexOf('Mọc <b>&lt;b&gt;06</b>') > 0);
  // a place that is not in the list: the name of the current one
  const q = page({ data: Object.assign(mockup(), { loc: '9,9' }) });
  assert.ok(q.now().indexOf('<div class="wpCity">Hà Nội (Hoàn Kiếm)</div>') > 0);
});

test('weatherpage: New York by day in frost, Adelaide by night — the fixtures through the whole page', () => {
  const m = load();
  const ny = page({ data: shaped(m.Weather, 'newyork').data });
  assert.equal(ny.title(), 'Bây giờ');
  assert.ok(ny.now().indexOf('<div class="wpCity">New York</div>') > 0);
  assert.ok(ny.now().indexOf('>0°</span>') > 0);
  assert.ok(ny.now().indexOf('Cảm giác như \u22124°') > 0);
  assert.deepEqual(ny.rows(), ['Cao / thấp: 3° / \u22123°', 'Mưa: 80%, 7,4 mm', 'Gió: 17 km/h T', 'Độ ẩm: 61%', 'Chỉ số UV: 2 · Thấp']);
  assert.deepEqual([...ny.$('wpChart').innerHTML.matchAll(/class="wpHour"[^>]*>([^<]*)</g)].map((x) => x[1]), ['Bây giờ', '14:00', '18:00', '22:00', '02:00', '06:00']);
  assert.ok(ny.$('wpDays').innerHTML.indexOf('<div class="wpLo">\u22128°</div>') > 0);

  const ad = page({ data: shaped(m.Weather, 'adelaide').data });
  assert.ok(ad.now().indexOf('<div class="wpCity">Adelaide</div>') > 0);
  assert.equal(ad.note(), 'Mọc sau 3 giờ 44 phút');
  assert.deepEqual([...ad.$('wpChart').innerHTML.matchAll(/class="wpHour"[^>]*>([^<]*)</g)].map((x) => x[1]), ['Bây giờ', '05:30', '09:30', '13:30', '17:30', '21:30']);
  assert.ok(ad.$('wpDays').innerHTML.indexOf('<b>Hôm nay</b><span>26/12</span>') > 0);
  assert.ok(ad.$('wpDays').innerHTML.indexOf('<b>T6</b><span>01/01</span>') > 0);
  assert.ok(/id="wpRain">Không mưa trong 24 giờ tới</.test(ad.$('wpChart').innerHTML));   // dry: not the "wet" colour
});
