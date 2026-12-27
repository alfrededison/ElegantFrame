'use strict';
// Weather: the two Open-Meteo answers shaped into the v2 object, the cache rules of
// Weather.start, and the lookup helpers (air quality bands and advice, UV, compass, icons).
//
// Fixtures, tests/fixtures/open-meteo-<place>-{forecast,air}.json:
//   *-air.json       real answers, captured 2026-12-25 15:58 UTC, whole.
//   *-forecast.json  NOT captures. api.open-meteo.com answered HTTP 429 (daily limit of the shared address) that
//                    day, so they are written by hand in the documented layout, with the times of the air capture
//                    beside them (their "_fixture" key says so). To replace one with a real answer, save
//     curl 'https://api.open-meteo.com/v1/forecast?latitude=21.03&longitude=105.85&timezone=Asia%2FBangkok&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m,wind_direction_10m&hourly=temperature_2m,weather_code,precipitation_probability,is_day,uv_index&forecast_hours=26&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset,uv_index_max,wind_speed_10m_max,wind_direction_10m_dominant&minutely_15=precipitation&forecast_minutely_15=8&forecast_days=7'
//                    (New York: 40.71, -74.01, America%2FNew_York; Adelaide: -34.93, 138.6, auto) together with the
//                    air answer of the same minute, and set the place's `now` below to the time of the capture.
//                    The tests that name numbers (temperatures, minutes until rain) then need those numbers updated;
//                    the ones about hours, days and clock times read their expectations from the fixture itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

global.T = (s) => s;
const page = require('../app/js/weather.js');   // what the module calls `root`: the window, on the TV
const { Weather } = page;

const HOUR = 3600000;
const read = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'open-meteo-' + name + '.json'), 'utf8'));
const PLACES = ['hanoi', 'newyork', 'adelaide'].map((key) => ({ key, forecast: read(key + '-forecast'), air: read(key + '-air'), now: Date.parse('2026-12-25T15:58:00Z') }));
const [HANOI, NEWYORK, ADELAIDE] = PLACES;

/** Wall clock of an instant in an IANA zone, by the JS engine's own tz database (independent of utc_offset_seconds). */
function wall(ms, timeZone) {
  const p = {};
  for (const part of new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms))) p[part.type] = part.value;
  return { date: p.year + '-' + p.month + '-' + p.day, hour: Number(p.hour), clock: p.hour + ':' + p.minute };
}
/** Instant of a place-local date + 'HH:MM', the way a page has to compute it from the shaped object. */
const instant = (date, clock, utcOffset) => Date.parse(date + 'T' + clock + ':00Z') - utcOffset * 1000;

test('weather: the fixtures cover UTC+7, a negative offset and a half-hour offset', () => {
  assert.deepEqual(PLACES.map((p) => p.forecast.utc_offset_seconds), [25200, -18000, 37800]);
  for (const p of PLACES) {
    assert.equal(p.air.utc_offset_seconds, p.forecast.utc_offset_seconds);
    assert.equal(p.air.timezone, p.forecast.timezone);
  }
});

for (const p of PLACES) {
  test('weather: shape() of ' + p.key + ' has the v2 fields', () => {
    const d = Weather.shape(p.forecast, p.air, null, p.now);
    assert.deepEqual(Object.keys(d).sort(), ['aqi', 'aqiAt', 'at', 'code', 'days', 'feels', 'hours', 'humidity', 'isDay', 'pm25', 'rainIn',
      'temp', 'utcOffset', 'uv', 'v', 'wind', 'windDir'].sort());   // loc is added by the fetch
    assert.equal(d.v, 2);
    assert.equal(d.at, p.now);
    assert.equal(d.utcOffset, p.forecast.utc_offset_seconds);
    const c = p.forecast.current;
    assert.equal(d.temp, Math.round(c.temperature_2m));
    assert.equal(d.feels, Math.round(c.apparent_temperature));
    assert.equal(d.humidity, c.relative_humidity_2m);
    assert.equal(d.wind, Math.round(c.wind_speed_10m));
    assert.equal(d.windDir, c.wind_direction_10m);
    assert.equal(d.code, c.weather_code);
    assert.equal(d.isDay, c.is_day === 1);
    assert.equal(d.aqi, Math.round(p.air.current.us_aqi));
    assert.equal(d.pm25, Math.round(p.air.current.pm2_5));
    assert.equal(d.aqiAt, p.now);
    assert.deepEqual(JSON.parse(JSON.stringify(d)), d);   // survives the cache as it is
  });

  test('weather: shape() of ' + p.key + ' gives 24 hours from the current local hour', () => {
    const d = Weather.shape(p.forecast, p.air, null, p.now), tz = p.forecast.timezone;
    assert.equal(d.hours.length, 24);
    assert.ok(d.hours[0].time <= p.now && p.now < d.hours[0].time + HOUR, 'the first hour holds "now"');
    d.hours.forEach((h, i) => assert.equal(h.time, d.hours[0].time + i * HOUR));
    // The stamp Open-Meteo gave that hour is the wall clock there, by the engine's own zone data.
    const i0 = p.forecast.hourly.time.findIndex((t) => t.slice(0, 10) === wall(d.hours[0].time, tz).date && t.slice(11) === wall(d.hours[0].time, tz).clock);
    assert.ok(i0 >= 0, 'hours[0] is an hourly entry of the response');
    d.hours.forEach((h, i) => {
      assert.equal(h.temp, p.forecast.hourly.temperature_2m[i0 + i]);
      assert.equal(h.code, p.forecast.hourly.weather_code[i0 + i]);
      assert.equal(h.isDay, p.forecast.hourly.is_day[i0 + i] === 1);
      assert.equal(h.rain, p.forecast.hourly.precipitation_probability[i0 + i]);
      assert.deepEqual(Object.keys(h), ['time', 'temp', 'code', 'isDay', 'rain']);
    });
    assert.equal(d.uv, Math.round(p.forecast.hourly.uv_index[i0] * 10) / 10);   // no uv_index under current: the hour's
  });

  test('weather: shape() of ' + p.key + ' gives 7 days with sunrise and sunset as local HH:MM', () => {
    const d = Weather.shape(p.forecast, p.air, null, p.now), tz = p.forecast.timezone, daily = p.forecast.daily;
    assert.equal(d.days.length, 7);
    assert.equal(d.days[0].date, wall(p.now, tz).date, 'the first day is today at the place');
    d.days.forEach((day, i) => {
      assert.deepEqual(Object.keys(day), ['date', 'code', 'max', 'min', 'rain', 'rainMm', 'sunrise', 'sunset', 'uvMax', 'windMax', 'windDir']);
      assert.equal(day.date, daily.time[i]);
      assert.match(day.sunrise, /^\d\d:\d\d$/);
      assert.match(day.sunset, /^\d\d:\d\d$/);
      assert.equal(day.sunrise, daily.sunrise[i].slice(11));
      assert.equal(day.sunset, daily.sunset[i].slice(11));
      // date + HH:MM + utcOffset is the right instant: the zone database reads the same clock back.
      assert.equal(wall(instant(day.date, day.sunrise, d.utcOffset), tz).clock, day.sunrise);
      assert.equal(wall(instant(day.date, day.sunset, d.utcOffset), tz).date, day.date);
      assert.ok(day.sunrise < day.sunset);
      assert.equal(day.code, daily.weather_code[i]);
      assert.equal(day.max, Math.round(daily.temperature_2m_max[i]));
      assert.equal(day.min, Math.round(daily.temperature_2m_min[i]));
      assert.equal(day.rain, daily.precipitation_probability_max[i]);
      assert.equal(day.rainMm, daily.precipitation_sum[i]);
      assert.equal(day.windMax, Math.round(daily.wind_speed_10m_max[i]));
      assert.equal(day.windDir, daily.wind_direction_10m_dominant[i]);
      assert.ok(Math.abs(day.uvMax - daily.uv_index_max[i]) < 0.051);   // one decimal
    });
  });
}

test('weather: shape() numbers of the Hà Nội answer', () => {
  const d = Weather.shape(HANOI.forecast, HANOI.air, null, HANOI.now);
  assert.deepEqual([d.temp, d.feels, d.humidity, d.wind, d.windDir, d.uv, d.code, d.isDay, d.rainIn], [19, 18, 78, 12, 48, 0, 2, false, null]);
  assert.deepEqual([d.aqi, d.pm25], [73, 41]);   // from the real air capture: us_aqi 73, pm2_5 40.6
  assert.equal(wall(d.hours[0].time, 'Asia/Bangkok').clock, '22:00');
  assert.deepEqual(d.days[0], { date: '2026-12-25', code: 3, max: 22, min: 16, rain: 10, rainMm: 0, sunrise: '06:32', sunset: '17:21', uvMax: 4.4, windMax: 14, windDir: 47 });
});

test('weather: times use utc_offset_seconds, not +07:00', () => {
  const d = Weather.shape(NEWYORK.forecast, NEWYORK.air, null, NEWYORK.now);
  assert.equal(wall(d.hours[0].time, 'America/New_York').clock, '10:00');
  // 0.3 mm in the quarter hour stamped 11:30 in New York = 16:30 UTC, 32 minutes after 15:58.
  assert.equal(d.rainIn, 32);
  assert.equal(Weather.shape(NEWYORK.forecast, NEWYORK.air, null, Date.parse('2026-12-25T16:36:00Z')).rainIn, 0);    // raining now
  assert.equal(Weather.shape(NEWYORK.forecast, NEWYORK.air, null, Date.parse('2026-12-25T17:31:00Z')).rainIn, null);   // it has passed
  const a = Weather.shape(ADELAIDE.forecast, ADELAIDE.air, null, ADELAIDE.now);
  assert.equal(wall(a.hours[0].time, 'Australia/Adelaide').clock, '01:30');   // hourly stamps sit at :30 there
  assert.equal(a.days[0].date, '2026-12-26');                                  // already tomorrow by UTC
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'weather.js'), 'utf8'), /\+07:00/);
});

/** The same answer as if forecast_hours had been ignored: hourly from local midnight for two days. */
function fromMidnight(f) {
  const h = f.hourly, first = Date.parse(h.time[0] + ':00Z'), lead = Math.floor((first % 86400000) / HOUR), out = {};
  const stamp = (ms) => new Date(ms).toISOString().slice(0, 16);
  for (const k of Object.keys(h)) {
    const before = [];
    for (let i = lead; i > 0; i--) before.push(k === 'time' ? stamp(first - i * HOUR) : (k === 'temperature_2m' ? -40 - i : 0));
    out[k] = before.concat(h[k]);
  }
  return Object.assign({}, f, { hourly: out });
}

test('weather: hours start at the current hour wherever the hourly list starts', () => {
  for (const p of PLACES) {
    const plain = Weather.shape(p.forecast, p.air, null, p.now), wide = fromMidnight(p.forecast);
    assert.ok(wide.hourly.time.length > p.forecast.hourly.time.length, p.key);
    assert.deepEqual(Weather.shape(wide, p.air, null, p.now).hours, plain.hours, p.key);
    assert.equal(Weather.shape(wide, p.air, null, p.now).uv, plain.uv, p.key);
    // an hour later the list simply starts one entry further on
    const later = Weather.shape(p.forecast, p.air, null, p.now + HOUR);
    assert.equal(later.hours[0].time, plain.hours[1].time, p.key);
    assert.equal(later.hours.length, 24, p.key);   // 26 were asked for
  }
});

test('weather: a TV clock that is far off falls back to the server\'s own "now"', () => {
  for (const wrong of [HANOI.now + 40 * 24 * HOUR, HANOI.now - 40 * 24 * HOUR]) {
    const d = Weather.shape(fromMidnight(HANOI.forecast), HANOI.air, null, wrong);
    assert.equal(wall(d.hours[0].time, 'Asia/Bangkok').clock, '22:00');   // current.time is 22:45
    assert.equal(d.hours.length, 24);
  }
});

test('weather: shape() copes with a thin answer', () => {
  const d = Weather.shape({ current: { temperature_2m: -0.4 } }, null, null, 5);
  assert.deepEqual(d, { v: 2, at: 5, utcOffset: 0, temp: 0, feels: null, humidity: undefined, wind: 0, windDir: null, uv: null, code: undefined,
    isDay: false, rainIn: null, hours: [], days: [], aqi: null, pm25: null, aqiAt: null });
});

test('weather: a failed air request keeps the previous reading', () => {
  const first = Weather.shape(HANOI.forecast, HANOI.air, null, HANOI.now);
  const later = Weather.shape(HANOI.forecast, undefined, first, HANOI.now + 20 * 60000);
  assert.deepEqual([later.aqi, later.pm25, later.aqiAt], [73, 41, HANOI.now]);
  assert.equal(later.at, HANOI.now + 20 * 60000);
  const again = Weather.shape(HANOI.forecast, undefined, later, HANOI.now + 40 * 60000);
  assert.deepEqual([again.aqi, again.pm25, again.aqiAt], [73, 41, HANOI.now]);
  // nothing to keep
  assert.deepEqual([null, undefined].map((prev) => Weather.shape(HANOI.forecast, undefined, prev, HANOI.now).aqi), [null, null]);
  // the request worked: its answer wins, also when it has no reading
  const fresh = Weather.shape(HANOI.forecast, NEWYORK.air, first, HANOI.now + 20 * 60000);
  assert.deepEqual([fresh.aqi, fresh.pm25, fresh.aqiAt], [25, 5, HANOI.now + 20 * 60000]);
  const none = Weather.shape(HANOI.forecast, { current: { us_aqi: null, pm2_5: null } }, first, HANOI.now + 20 * 60000);
  assert.deepEqual([none.aqi, none.pm25], [null, null]);
});

// ---- Weather.start against a fake Platform -------------------------------------------------------------------

/** Platform.store over a Map (JSON round trip, as localStorage does) and getJSON answered from `net`. */
function fakePlatform(t, net) {
  const kept = new Map(), urls = [];
  global.Platform = {
    store: {
      get: (k, fallback) => (kept.has(k) ? JSON.parse(kept.get(k)) : fallback),
      set: (k, v) => { kept.set(k, JSON.stringify(v)); }
    },
    getJSON: (url, cb) => {
      urls.push(url);
      const answer = net[url.indexOf('air-quality') >= 0 ? 'air' : 'forecast'];
      if (net.hold) net.hold.push(() => cb(answer ? null : new Error('HTTP 502'), answer));
      else cb(answer ? null : new Error('HTTP 502'), answer);
    }
  };
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: HANOI.now });
  return { kept, urls, store: global.Platform.store };
}
const LOC = { name: 'Hà Nội', latitude: 21.03, longitude: 105.85, timezone: 'Asia/Bangkok' };
const KEY = '21.03,105.85';
const SEC = 1000, MIN = 60 * SEC;
/**
 * Let the clock run a second at a time: a timer that is due sees its own time (the mocked Date is at the end of a
 * tick() while its timers run), and a timer set by a timer is counted from there.
 */
function run(t, ms) { for (let done = 0; done < ms; done += SEC) t.mock.timers.tick(SEC); }
function pass(t, minutes) { run(t, minutes * MIN); }

test('weather: start() asks Open-Meteo for the v2 fields and caches what it shaped', (t) => {
  const net = { forecast: HANOI.forecast, air: HANOI.air }, p = fakePlatform(t, net), got = [];
  Weather.start(() => LOC, (d) => got.push(d));
  assert.equal(p.urls.length, 2);
  const [forecast, air] = p.urls.map((u) => new URL(u));
  assert.equal(forecast.origin + forecast.pathname, 'https://api.open-meteo.com/v1/forecast');
  assert.deepEqual([forecast.searchParams.get('latitude'), forecast.searchParams.get('longitude'), forecast.searchParams.get('timezone')], ['21.03', '105.85', 'Asia/Bangkok']);
  assert.deepEqual(forecast.searchParams.get('current').split(','), ['temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'weather_code', 'is_day', 'wind_speed_10m', 'wind_direction_10m']);
  assert.deepEqual(forecast.searchParams.get('hourly').split(',').sort(), ['is_day', 'precipitation_probability', 'temperature_2m', 'uv_index', 'weather_code']);
  assert.deepEqual(forecast.searchParams.get('daily').split(',').sort(), ['precipitation_probability_max', 'precipitation_sum', 'sunrise', 'sunset', 'temperature_2m_max',
    'temperature_2m_min', 'uv_index_max', 'weather_code', 'wind_direction_10m_dominant', 'wind_speed_10m_max']);
  assert.ok(Number(forecast.searchParams.get('forecast_hours')) >= 26);
  assert.equal(forecast.searchParams.get('forecast_days'), '7');
  assert.equal(forecast.searchParams.get('minutely_15'), 'precipitation');
  assert.equal(air.origin + air.pathname, 'https://air-quality-api.open-meteo.com/v1/air-quality');
  assert.equal(air.searchParams.get('current'), 'us_aqi,pm2_5');
  // every variable asked for is one the fixture (= the documented answer) carries, and the other way round
  for (const part of ['current', 'hourly', 'daily']) {
    assert.deepEqual(Object.keys(HANOI.forecast[part]).filter((k) => k !== 'time' && k !== 'interval').sort(), forecast.searchParams.get(part).split(',').sort(), part);
  }

  assert.equal(got.length, 1);
  assert.deepEqual(got[0], Object.assign(Weather.shape(HANOI.forecast, HANOI.air, null, HANOI.now), { loc: KEY }));
  assert.deepEqual(p.store.get('weather.last'), got[0]);
  assert.deepEqual(p.store.get('weather.places'), { [KEY]: got[0] });
});

test('weather: start() ignores cached objects that are not v2', (t) => {
  const net = { forecast: HANOI.forecast, air: HANOI.air }, p = fakePlatform(t, net), got = [];
  const v1 = { at: HANOI.now - MIN, loc: KEY, temp: 24, days: [], aqi: 112, pm25: 40 };   // fresh by its age, old by its shape
  p.store.set('weather.last', v1);
  p.store.set('weather.places', { [KEY]: v1, '10.78,106.7': Object.assign({}, v1, { loc: '10.78,106.7' }) });
  Weather.start(() => LOC, (d) => got.push(d));
  assert.equal(p.urls.length, 2, 'it fetched although the v1 object was a minute old');
  assert.deepEqual(got.map((d) => d.v), [2]);
  assert.deepEqual(Object.keys(p.store.get('weather.places')), [KEY]);

  // and when the network is down too, a v1 object is still not shown, nor its AQI carried over
  const p2 = fakePlatform(t, {}), got2 = [];
  p2.store.set('weather.last', v1);
  p2.store.set('weather.places', { [KEY]: v1 });
  Weather.start(() => LOC, (d) => got2.push(d));
  assert.deepEqual(got2, []);
  const p3 = fakePlatform(t, { forecast: HANOI.forecast }), got3 = [];
  p3.store.set('weather.places', { [KEY]: v1 });
  Weather.start(() => LOC, (d) => got3.push(d));
  assert.deepEqual(got3.map((d) => [d.v, d.aqi, d.pm25]), [[2, null, null]]);
});

test('weather: start() calls back once per forecast, and refreshes after 20 minutes', (t) => {
  const net = { forecast: HANOI.forecast, air: HANOI.air }, p = fakePlatform(t, net), got = [];
  const w = Weather.start(() => LOC, (d) => got.push(d));
  assert.equal(got.length, 1);
  w.refresh();                      // resume from another app
  pass(t, 15);                      // three of the five-minute checks
  assert.equal(got.length, 1, 'the same forecast is not delivered again');
  assert.equal(p.urls.length, 2, 'and nothing was fetched while it was fresh');
  pass(t, 5);                       // 20 minutes old now
  assert.equal(p.urls.length, 4);
  assert.deepEqual(got.map((d) => d.at), [HANOI.now, HANOI.now + 20 * MIN]);

  // a second start (the app relaunched) finds weather.last and weather.places holding that forecast: one call
  const again = [];
  Weather.start(() => LOC, (d) => again.push(d));
  assert.deepEqual(again.map((d) => d.at), [HANOI.now + 20 * MIN]);
  assert.equal(p.urls.length, 4);
});

test('weather: start() keeps showing the stored forecast when the network is down, without repeating it', (t) => {
  const net = { forecast: HANOI.forecast, air: HANOI.air }, p = fakePlatform(t, net), got = [];
  Weather.start(() => LOC, (d) => got.push(d));
  net.forecast = net.air = null;
  pass(t, 25);
  assert.equal(p.urls.length, 12, 'it asked again at 20 minutes, three times soon after, and at the next check');
  assert.equal(got.length, 1);
  net.forecast = HANOI.forecast;    // the forecast is back, the air service is not
  pass(t, 5);
  assert.equal(got.length, 2);
  assert.deepEqual([got[1].at, got[1].aqi, got[1].pm25, got[1].aqiAt], [HANOI.now + 30 * MIN, 73, 41, HANOI.now]);
  assert.equal(p.store.get('weather.places')[KEY].aqi, 73);
  net.air = NEWYORK.air;            // and now the air service too
  pass(t, 20);
  assert.deepEqual([got[2].aqi, got[2].pm25, got[2].aqiAt], [25, 5, HANOI.now + 50 * MIN]);
});

test('weather: start() follows a change of place and drops an answer for the place just left', (t) => {
  const net = { forecast: HANOI.forecast, air: HANOI.air, hold: [] }, p = fakePlatform(t, net), got = [];
  let loc = LOC;
  const w = Weather.start(() => loc, (d) => got.push(d));
  w.refresh();
  assert.equal(p.urls.length, 2, 'one pair of requests at a time for a place');
  loc = { name: 'New York', latitude: 40.71, longitude: -74.01, timezone: 'auto' };
  net.hold.splice(0).forEach((answer) => answer());   // Hà Nội arrives after the switch
  assert.deepEqual(got, []);
  assert.equal(p.store.get('weather.places')[KEY].loc, KEY, 'kept for when the place is picked again');
  net.forecast = NEWYORK.forecast; net.air = NEWYORK.air;
  w.refresh();
  assert.match(p.urls[2], /latitude=40\.71&longitude=-74\.01&timezone=auto/);
  net.hold.splice(0).forEach((answer) => answer());
  assert.deepEqual(got.map((d) => [d.loc, d.utcOffset, d.aqi]), [['40.71,-74.01', -18000, 25]]);
  loc = LOC;
  w.refresh();                                          // back: the stored Hà Nội forecast at once, no request
  assert.deepEqual(got.map((d) => d.loc), ['40.71,-74.01', KEY]);
  assert.equal(p.urls.length, 4);
});

test('weather: start() tries a failed request again after 30 s, 1 min and 2 min, then leaves it to the five-minute check', (t) => {
  const net = {}, p = fakePlatform(t, net), got = [];   // the TV woke before its Wi-Fi did, nothing cached
  Weather.start(() => LOC, (d) => got.push(d));
  const asked = () => p.urls.length / 2;
  assert.equal(asked(), 1);
  run(t, 29 * SEC); assert.equal(asked(), 1);
  run(t, 1 * SEC); assert.equal(asked(), 2, 'after 30 s');
  run(t, 59 * SEC); assert.equal(asked(), 2);
  run(t, 1 * SEC); assert.equal(asked(), 3, 'a minute later');
  run(t, 119 * SEC); assert.equal(asked(), 3);
  run(t, 1 * SEC); assert.equal(asked(), 4, 'two minutes later');
  run(t, 89 * SEC); assert.equal(asked(), 4, 'no fourth quick try');
  run(t, 1 * SEC); assert.equal(asked(), 5, 'the check at five minutes');
  run(t, 5 * MIN - SEC); assert.equal(asked(), 5, 'and nothing between the checks from here on');
  run(t, 1 * SEC); assert.equal(asked(), 6);
  assert.deepEqual(got, []);

  net.forecast = HANOI.forecast; net.air = HANOI.air;   // the network is there
  pass(t, 5);
  assert.deepEqual(got.map((d) => [d.at, d.aqi]), [[HANOI.now + 15 * MIN, 73]]);
  assert.equal(asked(), 7);
  pass(t, 15);
  assert.equal(asked(), 7, 'a forecast that arrived whole is left alone for 20 minutes');
  net.forecast = net.air = null;                        // the next outage starts counting again
  pass(t, 5);
  assert.equal(asked(), 8);
  run(t, 30 * SEC);
  assert.equal(asked(), 9);
  // a 429 for the forecast alone is a failed request too, whatever the air service said
  net.air = HANOI.air;
  run(t, 60 * SEC);
  assert.equal(asked(), 10);
  assert.equal(got.length, 1);
});

test('weather: start() asks again soon when the forecast came without an air reading', (t) => {
  const net = { forecast: HANOI.forecast }, p = fakePlatform(t, net), got = [];   // first run, the air request fails
  Weather.start(() => LOC, (d) => got.push(d));
  const asked = () => p.urls.length / 2;
  assert.deepEqual(got.map((d) => [d.temp, d.aqi, d.aqiAt]), [[19, null, null]]);
  net.air = HANOI.air;
  run(t, 30 * SEC);
  assert.deepEqual(got.map((d) => [d.at - HANOI.now, d.aqi, d.pm25]), [[0, null, null], [30 * SEC, 73, 41]]);
  assert.equal(p.store.get('weather.places')[KEY].aqi, 73);
  pass(t, 20);
  assert.equal(asked(), 2, 'whole now: nothing until it is 20 minutes old');
  pass(t, 5);
  assert.equal(asked(), 3);
});

test('weather: start() does not go on asking every few minutes for air that never comes', (t) => {
  const net = { forecast: HANOI.forecast }, p = fakePlatform(t, net), got = [];
  Weather.start(() => LOC, (d) => got.push(d));
  const asked = () => p.urls.length / 2;
  run(t, 210 * SEC);                        // 0:30, 1:30, 3:30
  assert.equal(asked(), 4);
  assert.deepEqual(got.map((d) => d.at - HANOI.now), [0, 30 * SEC, 90 * SEC, 210 * SEC]);
  run(t, 20 * MIN - SEC);                   // the checks at 5, 10, 15 and 20 minutes ask nothing
  assert.equal(asked(), 4);
  pass(t, 5);                                           // 25:00: the forecast of 3:30 is 20 minutes old
  assert.equal(asked(), 5);
  pass(t, 15);
  assert.equal(asked(), 5, 'the air goes with the next forecast, no quick tries any more');
  assert.equal(got[got.length - 1].aqi, null);
  net.air = HANOI.air;                                  // …until a request brings a reading: then the count starts anew
  pass(t, 5);
  assert.equal(asked(), 6);
  assert.equal(got[got.length - 1].aqi, 73);
  net.air = null;
  pass(t, 20);                                          // the reading is kept: nothing is missing, no quick try
  assert.equal(asked(), 7);
  assert.deepEqual([got[got.length - 1].aqi, got[got.length - 1].aqiAt], [73, HANOI.now + 45 * MIN]);
  run(t, 4 * MIN);
  assert.equal(asked(), 7);

  // a place the air service answers for without a reading has nothing to wait for
  const empty = { forecast: HANOI.forecast, air: { current: { us_aqi: null, pm2_5: null } } }, p2 = fakePlatform(t, empty), got2 = [];
  Weather.start(() => LOC, (d) => got2.push(d));
  pass(t, 15);
  assert.equal(p2.urls.length, 2);
  assert.deepEqual(got2.map((d) => [d.aqi, d.aqiAt]), [[null, HANOI.now]]);
});

test('weather: start() asks at once for the air a forecast kept from the last run lacks', (t) => {
  const net = { forecast: HANOI.forecast, air: HANOI.air }, p = fakePlatform(t, net), got = [];
  const kept = Object.assign(Weather.shape(HANOI.forecast, undefined, null, HANOI.now - 2 * MIN), { loc: KEY });
  p.store.set('weather.last', kept);
  p.store.set('weather.places', { [KEY]: kept });
  Weather.start(() => LOC, (d) => got.push(d));
  assert.equal(p.urls.length, 2, 'two minutes old, but without its air reading');
  assert.deepEqual(got.map((d) => [d.at, d.aqi]), [[HANOI.now - 2 * MIN, null], [HANOI.now, 73]]);
});

test('weather: start() does not believe a forecast stamped ahead of the clock', (t) => {
  // The TV's clock was two hours (a day) ahead when the forecast was stored, and has been put right since.
  for (const ahead of [2 * HOUR, 24 * HOUR, 2 * MIN]) {
    const net = { forecast: HANOI.forecast, air: HANOI.air }, p = fakePlatform(t, net), got = [];
    const kept = Object.assign(Weather.shape(HANOI.forecast, HANOI.air, null, HANOI.now + ahead), { loc: KEY });
    p.store.set('weather.last', kept);
    p.store.set('weather.places', { [KEY]: kept });
    const w = Weather.start(() => LOC, (d) => got.push(d));
    assert.equal(p.urls.length, 2, 'asked again although it is "younger" than 20 minutes');
    assert.deepEqual(got.map((d) => d.at - HANOI.now), [ahead, 0], 'shown until the new one is there, which has the time of now');
    w.refresh();
    pass(t, 15);
    assert.equal(p.urls.length, 2, 'once: the new stamp is right');
    assert.equal(p.store.get('weather.places')[KEY].at, HANOI.now);
  }
  // while the network is down it is asked for at every check, like a forecast that is too old
  const p = fakePlatform(t, {}), got = [];
  const kept = Object.assign(Weather.shape(HANOI.forecast, HANOI.air, null, HANOI.now + 2 * HOUR), { loc: KEY });
  p.store.set('weather.places', { [KEY]: kept });
  Weather.start(() => LOC, (d) => got.push(d));
  pass(t, 10);
  assert.equal(p.urls.length / 2, 6);   // at once, three quick tries, and the checks at 5 and 10 minutes
  assert.deepEqual(got.map((d) => d.at - HANOI.now), [2 * HOUR]);
  // a clock that was set back by a few seconds (time sync) is no reason to ask
  const p2 = fakePlatform(t, { forecast: HANOI.forecast, air: HANOI.air });
  const near = Object.assign(Weather.shape(HANOI.forecast, HANOI.air, null, HANOI.now + 20000), { loc: KEY });
  p2.store.set('weather.places', { [KEY]: near });
  Weather.start(() => LOC, () => {});
  assert.equal(p2.urls.length, 0);
});

test('weather: start() asks as soon as the network is back, and counts its tries from there', (t) => {
  const net = {}, p = fakePlatform(t, net), got = [], heard = {};
  page.addEventListener = (name, fn) => { heard[name] = fn; };
  t.after(() => { delete page.addEventListener; });
  Weather.start(() => LOC, (d) => got.push(d));
  const asked = () => p.urls.length / 2;
  run(t, 210 * SEC);
  assert.equal(asked(), 4, 'the three quick tries are used up');
  assert.equal(typeof heard.online, 'function');
  run(t, 20 * SEC);
  heard.online();                                       // 3:50 — the Wi-Fi says it is up, the name service is not yet
  assert.equal(asked(), 5);
  run(t, 30 * SEC);
  assert.equal(asked(), 6, 'a quick try again');
  net.forecast = HANOI.forecast; net.air = HANOI.air;
  run(t, 40 * SEC);                         // 5:00: the regular check, before the try that was promised for 5:20
  assert.deepEqual(got.map((d) => d.at - HANOI.now), [5 * MIN]);
  heard.online();                                       // with a fresh forecast it asks nothing
  run(t, 4 * MIN);
  assert.equal(asked(), 7);
});

// ---- lookups -------------------------------------------------------------------------------------------------

test('weather: aqiBand edges', () => {
  const level = (aqi) => { const b = Weather.aqiBand(aqi); return b && b.level; };
  assert.deepEqual([0, 50, 51, 100, 101, 150, 151, 200, 201, 300, 301, 500, 2000].map(level), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 5]);
  assert.deepEqual([null, undefined, NaN, '', '142'].map(level), [null, null, null, null, null]);
  assert.deepEqual([25, 75, 142, 175, 250, 400].map((v) => Weather.aqiBand(v).label), ['Tốt', 'Trung bình', 'Kém', 'Xấu', 'Rất xấu', 'Nguy hại']);
  // in the lower case the i18n test's pattern for this table needs
  assert.deepEqual(Weather.AQI.map((row) => row[2]), ['#3ddc84', '#f5d63d', '#ff9a3c', '#ff5a5a', '#b36bff', '#d6336c']);
  for (const v of [25, 75, 142, 175, 250, 400]) assert.ok(Weather.aqiBand(v).advice.length > 5);
});

test('weather: aqiAdvice has four rows for each of the six bands', () => {
  const WHO = ['Trẻ nhỏ, người già', 'Tập thể dục', 'Trong nhà', 'Ra đường'];
  for (let level = 0; level <= 5; level++) {
    const rows = Weather.aqiAdvice(level);
    assert.deepEqual(rows.map((r) => r.who), WHO, 'band ' + level);
    for (const r of rows) {
      assert.deepEqual(Object.keys(r), ['who', 'what']);
      assert.equal(typeof r.what, 'string');
      assert.ok(r.what.length >= 8 && r.what.length <= 30, r.what);   // one line of the 560px card at 24px
    }
  }
  assert.deepEqual(Weather.aqiAdvice(2).map((r) => r.what), ['Hạn chế ra ngoài', 'Nên tập trong nhà', 'Đóng cửa sổ, bật máy lọc', 'Đeo khẩu trang lọc bụi mịn']);
  assert.deepEqual(Weather.aqiAdvice(Weather.aqiBand(142).level), Weather.aqiAdvice(2));
  // the advice gets stricter: no two neighbouring bands say the same for children, exercise or going out
  for (const row of [0, 1, 3]) {
    const said = [0, 1, 2, 3, 4, 5].map((level) => Weather.aqiAdvice(level)[row].what);
    assert.equal(new Set(said).size, 6, said.join(' | '));
  }
  assert.deepEqual([-1, 6, null, undefined].map((level) => Weather.aqiAdvice(level)), [[], [], [], []]);
});

test('weather: uvText and compass', () => {
  assert.deepEqual([0, 2.4, 2.5, 5.4, 5.5, 7.4, 7.5, 10.4, 10.5, 14].map(Weather.uvText),
    ['Thấp', 'Thấp', 'Trung bình', 'Trung bình', 'Cao', 'Cao', 'Rất cao', 'Rất cao', 'Cực cao', 'Cực cao']);
  assert.deepEqual([null, undefined, NaN].map(Weather.uvText), ['—', '—', '—']);
  assert.deepEqual([0, 45, 90, 135, 180, 225, 270, 315, 360].map(Weather.compass), ['B', 'ĐB', 'Đ', 'ĐN', 'N', 'TN', 'T', 'TB', 'B']);
  assert.deepEqual([22, 23, 337, 338, 359.9, -45, 405, 48].map(Weather.compass), ['B', 'ĐB', 'TB', 'B', 'B', 'TB', 'ĐB', 'ĐB']);
  assert.deepEqual([null, undefined, NaN].map(Weather.compass), ['', '', '']);
});

test('weather: art() draws a coloured SVG for every code, day and night', () => {
  const codes = Object.keys(Weather.CODES).map(Number);
  assert.ok(codes.length >= 28);
  const byKind = {};
  for (const code of codes) {
    for (const isDay of [true, false]) {
      const svg = Weather.art(code, isDay, 72);
      assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 96 96" width="72" height="72"[^>]*>.+<\/svg>$/, code + ' ' + isDay);
      assert.doesNotMatch(svg, /undefined|NaN|null|currentColor/);
      assert.match(svg, /fill="#[0-9A-F]{6}"/);
      // every tag closes: self-closed shapes, and <g>…</g> in pairs
      assert.equal((svg.match(/<(path|circle)\b[^>]*[^/]>/g) || []).length, 0, svg);
      assert.equal((svg.match(/<g\b/g) || []).length, (svg.match(/<\/g>/g) || []).length);
      const kind = Weather.describe(code)[1];
      (byKind[kind] = byKind[kind] || new Set()).add(svg);
      assert.equal(Weather.art(kind, isDay, 72), svg);            // by kind too
    }
  }
  assert.deepEqual(Object.keys(byKind).sort(), ['clear', 'cloud', 'drizzle', 'fog', 'partly', 'rain', 'shower', 'snow', 'storm']);
  for (const kind of Object.keys(byKind)) assert.equal(byKind[kind].size, kind === 'clear' || kind === 'partly' ? 2 : 1, kind);
  assert.equal(new Set([].concat(...Object.keys(byKind).map((k) => [...byKind[k]]))).size, 11);   // eleven different drawings
  // palette of the weather icons
  assert.match(Weather.art(0, true), /#F5C451/);
  assert.match(Weather.art(0, false), /#F3DE9C/);
  assert.match(Weather.art(3, true), /#A9B2C0.*#EEF1F5/);
  assert.match(Weather.art(63, true), /#EEF1F5.*#8FC4EA/);
  assert.doesNotMatch(Weather.art(3), /width=/);                 // no size: CSS sizes it
  assert.equal(Weather.art(3), Weather.art(3, true));            // day unless told otherwise
  assert.equal(Weather.art(1234, true), Weather.art(3, true));   // unknown code: a cloud
});

test('weather: describe() names a code and its icon', () => {
  assert.deepEqual(Weather.describe(63), ['Mưa vừa', 'rain']);
  assert.deepEqual(Weather.describe(1234), ['—', 'cloud']);
});
