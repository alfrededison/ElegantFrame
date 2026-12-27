/*
 * Weather and air quality from Open-Meteo (no key). The last forecast is kept for when there is no network.
 *
 * What the callback of Weather.start gets, and what is cached:
 *   { v: 2, at, loc, utcOffset (seconds), temp, feels, humidity, wind (km/h), windDir (degrees), uv, code, isDay,
 *     rainIn (minutes until rain within 2 h | null),
 *     hours: [{time (epoch ms), temp, code, isDay, rain (%)} ×24, from the current hour],
 *     days:  [{date 'YYYY-MM-DD', code, max, min, rain (%), rainMm, sunrise 'HH:MM', sunset 'HH:MM', uvMax,
 *              windMax, windDir} ×7, from today; dates and times are the place's own],
 *     aqi, pm25, aqiAt (when the air reading was fetched; older than `at` when that request failed) }
 */
(function (root) {
  'use strict';

  var CACHE_KEY = 'weather.last';
  var BY_PLACE = 'weather.places';   // {"lat,lon": data} for every place picked in Cài đặt
  var REFRESH_MS = 20 * 60 * 1000;
  var AHEAD_MS = 60000;                    // stamped further ahead of the clock than this: not believed, asked again
  var RETRY_MS = [30000, 60000, 120000];   // after a request that failed; then the five-minute check is all there is

  // WMO weather codes → [mô tả, biểu tượng]
  var CODES = {
    0: ['Trời quang', 'clear'], 1: ['Ít mây', 'partly'], 2: ['Có mây', 'partly'], 3: ['Nhiều mây', 'cloud'],
    45: ['Sương mù', 'fog'], 48: ['Sương mù', 'fog'],
    51: ['Mưa phùn nhẹ', 'drizzle'], 53: ['Mưa phùn', 'drizzle'], 55: ['Mưa phùn dày', 'drizzle'],
    56: ['Mưa phùn lạnh', 'drizzle'], 57: ['Mưa phùn lạnh', 'drizzle'],
    61: ['Mưa nhỏ', 'rain'], 63: ['Mưa vừa', 'rain'], 65: ['Mưa to', 'rain'],
    66: ['Mưa lạnh', 'rain'], 67: ['Mưa lạnh', 'rain'],
    71: ['Tuyết rơi nhẹ', 'snow'], 73: ['Tuyết rơi', 'snow'], 75: ['Tuyết dày', 'snow'], 77: ['Tuyết hạt', 'snow'],
    80: ['Mưa rào nhẹ', 'shower'], 81: ['Mưa rào', 'shower'], 82: ['Mưa rào rất to', 'shower'],
    85: ['Mưa tuyết', 'snow'], 86: ['Mưa tuyết', 'snow'],
    95: ['Dông', 'storm'], 96: ['Dông, mưa đá', 'storm'], 99: ['Dông, mưa đá', 'storm']
  };

  // US AQI bands with the names Vietnam's own AQI scale uses.
  var AQI = [
    [50, 'Tốt', '#3ddc84', 'Không khí trong lành'],
    [100, 'Trung bình', '#f5d63d', 'Người nhạy cảm nên hạn chế ra ngoài lâu'],
    [150, 'Kém', '#ff9a3c', 'Trẻ nhỏ, người già nên hạn chế ra ngoài'],
    [200, 'Xấu', '#ff5a5a', 'Đóng cửa sổ, bật máy lọc không khí'],
    [300, 'Rất xấu', '#b36bff', 'Ở trong nhà, đeo khẩu trang khi ra ngoài'],
    [100000, 'Nguy hại', '#d6336c', 'Tránh ra ngoài']
  ];

  // Filled colour icons on a 96×96 grid; the front cloud moves up 14 when something falls from it.
  var FRONT = 'M30 74h40a16 16 0 0 0 2-31.900A23 23 0 0 0 28.500 46.200 14 14 0 0 0 30 74Z';
  var BACK = 'M44 58h32a12 12 0 0 0 1-24 18 18 0 0 0-34.500-2A13 13 0 0 0 44 58Z';
  var CLOUD_UP = '<path transform="translate(0 -14)" d="' + FRONT + '" fill="#EEF1F5"/>';
  var CLOUDS_UP = '<g transform="translate(0 -12)"><path d="' + BACK + '" fill="#A9B2C0"/><path d="' + FRONT + '" fill="#EEF1F5"/></g>';
  function strokes(color, d) { return '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="5" stroke-linecap="round"/>'; }
  var ART = {
    clear: {
      day: '<path d="M48 10v9M48 77v9M10 48h9M77 48h9M21 21l6.500 6.500M68.500 68.500l6.500 6.500M75 21l-6.500 6.500M27.500 68.500L21 75" ' +
        'fill="none" stroke="#F5C451" stroke-width="6" stroke-linecap="round"/><circle cx="48" cy="48" r="19" fill="#F5C451"/>',
      night: '<path d="M56 14a35 35 0 1 0 27 52A31 31 0 0 1 56 14Z" fill="#F3DE9C"/>'
    },
    partly: {
      day: strokes('#F5C451', 'M36 8v7M12 32h7M19 15l5 5M53 15l-5 5M19 49l5-5') + '<circle cx="36" cy="32" r="13" fill="#F5C451"/>' +
        '<path d="' + FRONT + '" fill="#EEF1F5"/>',
      night: '<path d="M44 10a19 19 0 1 0 17 27A17 17 0 0 1 44 10Z" fill="#F3DE9C"/><path d="' + FRONT + '" fill="#EEF1F5"/>'
    },
    cloud: '<path d="' + BACK + '" fill="#A9B2C0"/><path d="' + FRONT + '" fill="#EEF1F5"/>',
    fog: CLOUD_UP + strokes('#C9D0DA', 'M24 70h48M32 81h34'),
    drizzle: CLOUD_UP + strokes('#8FC4EA', 'M40 69l-3 8M58 69l-3 8'),
    rain: CLOUD_UP + strokes('#8FC4EA', 'M34 68l-5 14M50 68l-5 14M66 68l-5 14'),
    shower: CLOUDS_UP + strokes('#8FC4EA', 'M28 70l-6 17M44 70l-6 17M60 70l-6 17M76 70l-6 17'),
    snow: CLOUD_UP + '<g fill="#EEF1F5"><circle cx="32" cy="71" r="4.500"/><circle cx="50" cy="71" r="4.500"/><circle cx="68" cy="71" r="4.500"/>' +
      '<circle cx="41" cy="85" r="4.500"/><circle cx="59" cy="85" r="4.500"/></g>',
    storm: CLOUDS_UP + strokes('#8FC4EA', 'M28 70l-4 11M74 70l-4 11') + '<path d="M54 52L38 73h10l-5 18 19-25H51l8-14Z" fill="#F5C451"/>'
  };

  /** Icon kind from a WMO code (3 -> 'cloud') or from a kind already looked up with describe(). */
  function kindOf(code) {
    if (typeof code === 'string' && ART.hasOwnProperty(code)) return code;
    return CODES.hasOwnProperty(code) ? CODES[code][1] : 'cloud';
  }

  /** Coloured icon; `size` in px, or leave it out and size the <svg> in CSS. */
  function art(code, isDay, size) {
    var i = ART[kindOf(code)];
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"' + (size ? ' width="' + size + '" height="' + size + '"' : '') +
      ' aria-hidden="true">' + (typeof i === 'string' ? i : isDay || isDay == null ? i.day : i.night) + '</svg>';
  }

  /** [text in the screen's language, icon]. */
  function describe(code) { var c = CODES[code]; return c ? [T(c[0]), c[1]] : ['—', 'cloud']; }

  function aqiBand(aqi) {
    if (typeof aqi !== 'number' || isNaN(aqi)) return null;
    for (var i = 0; i < AQI.length; i++) {
      if (aqi <= AQI[i][0]) return { label: T(AQI[i][1]), color: AQI[i][2], advice: T(AQI[i][3]), level: i };
    }
    return null;
  }

  /** Four rows {who, what} for the band 0..5 that aqiBand() returned as `level`. */
  function aqiAdvice(level) {
    var what = [
      [T('Sinh hoạt bình thường'), T('Thoải mái ngoài trời'), T('Nên mở cửa cho thoáng'), T('Không cần khẩu trang')],
      [T('Đừng ở ngoài quá lâu'), T('Tập ngoài trời vừa sức'), T('Vẫn mở cửa được'), T('Nên mang theo khẩu trang')],
      [T('Hạn chế ra ngoài'), T('Nên tập trong nhà'), T('Đóng cửa sổ, bật máy lọc'), T('Đeo khẩu trang lọc bụi mịn')],
      [T('Nên ở trong nhà'), T('Chỉ tập trong nhà'), T('Đóng kín cửa, bật máy lọc'), T('Đeo khẩu trang N95')],
      [T('Ở trong nhà'), T('Tập nhẹ trong nhà'), T('Đóng kín cửa, bật máy lọc'), T('Hạn chế ra đường, đeo N95')],
      [T('Tuyệt đối ở trong nhà'), T('Nghỉ tập hôm nay'), T('Đóng kín cửa, lọc khí cả ngày'), T('Chỉ ra đường khi thật cần')]
    ][level];
    if (!what) return [];
    return [T('Trẻ nhỏ, người già'), T('Tập thể dục'), T('Trong nhà'), T('Ra đường')].map(function (who, i) {
      return { who: who, what: what[i] };
    });
  }

  /** WHO bands of the UV index. */
  function uvText(uv) {
    if (typeof uv !== 'number' || isNaN(uv)) return '—';
    var n = Math.round(uv);
    return n <= 2 ? T('Thấp') : n <= 5 ? T('Trung bình') : n <= 7 ? T('Cao') : n <= 10 ? T('Rất cao') : T('Cực cao');
  }

  /** Where the wind comes from: 0° = B (bắc), 90° = Đ (đông), 180° = N (nam), 270° = T (tây). */
  function compass(deg) {
    if (typeof deg !== 'number' || isNaN(deg)) return '';
    return [T('B'), T('ĐB'), T('Đ'), T('ĐN'), T('N'), T('TN'), T('T'), T('TB')][Math.round((deg % 360 + 360) % 360 / 45) % 8];
  }

  /** A stored forecast this version can show for the place `locKey`. */
  function usable(data, locKey) { return !!data && data.v === 2 && data.loc === locKey; }

  /** cb(data, ok): ok = `data` is new; else it is the stored forecast of the place, or null. */
  function fetchAll(loc, cb, locKey) {
    var base = '?latitude=' + loc.latitude + '&longitude=' + loc.longitude + '&timezone=' + encodeURIComponent(loc.timezone || 'auto');
    // 26 hours: two to spare when the TV's clock and the server's disagree about which hour it is.
    var forecastUrl = 'https://api.open-meteo.com/v1/forecast' + base +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m,wind_direction_10m' +
      '&hourly=temperature_2m,weather_code,precipitation_probability,is_day,uv_index&forecast_hours=26' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset,' +
      'uv_index_max,wind_speed_10m_max,wind_direction_10m_dominant' +
      '&minutely_15=precipitation&forecast_minutely_15=8&forecast_days=7';
    var airUrl = 'https://air-quality-api.open-meteo.com/v1/air-quality' + base + '&current=us_aqi,pm2_5';
    var result = {}, pending = 2;
    function done() {
      if (--pending) return;
      var last = Platform.store.get(CACHE_KEY, null);
      var places = Platform.store.get(BY_PLACE, {}) || {};
      var prev = usable(places[locKey], locKey) ? places[locKey] : usable(last, locKey) ? last : null;
      if (!result.forecast) return cb(prev, false);
      var data = shape(result.forecast, result.air, prev);
      data.loc = locKey;
      Platform.store.set(CACHE_KEY, data);
      var keep = {};   // shapes of older versions are dropped here
      for (var k in places) if (usable(places[k], k)) keep[k] = places[k];
      keep[locKey] = data;
      Platform.store.set(BY_PLACE, keep);
      cb(data, true);
    }
    Platform.getJSON(forecastUrl, function (err, d) { if (!err && d && d.current) result.forecast = d; done(); });
    Platform.getJSON(airUrl, function (err, d) { if (!err && d && d.current) result.air = d; done(); });
  }

  /** The two answers as one object. Without `air` the reading of `prev` is kept. `now` is for tests. */
  function shape(f, air, prev, now) {
    now = now || Date.now();
    var c = f.current || {}, d = f.daily || {}, h = f.hourly || {}, ht = h.time || [];
    var off = f.utc_offset_seconds || 0;
    // Open-Meteo writes times as the place's wall clock, 'YYYY-MM-DDTHH:MM' with no offset.
    function ts(iso) { return Date.parse(iso + ':00Z') - off * 1000; }
    function at(list, i) { return list && list[i] != null ? list[i] : null; }
    function num(v) { return v == null ? null : Math.round(v) + 0; }   // + 0: never -0
    function tenth(v) { return v == null ? null : Math.round(v * 10) / 10 + 0; }
    function clock(iso) { return iso ? String(iso).slice(11, 16) : null; }

    // The hourly entry that `t` falls in. Places half an hour off UTC get stamps at :30, so compare instants, not text.
    function hourAt(t) {
      for (var i = ht.length - 1; i >= 0; i--) if (ts(ht[i]) <= t) return t - ts(ht[i]) < 3600000 ? i : -1;
      return -1;
    }
    var from = hourAt(now);
    if (from < 0 && c.time) from = hourAt(ts(c.time));   // the TV's clock is wrong: trust the server's "now"
    if (from < 0) from = 0;
    var hours = ht.slice(from, from + 24).map(function (t, k) {
      var i = from + k;
      return { time: ts(t), temp: tenth(at(h.temperature_2m, i)), code: at(h.weather_code, i),
        isDay: h.is_day ? h.is_day[i] === 1 : true, rain: at(h.precipitation_probability, i) };
    });
    var days = (d.time || []).slice(0, 7).map(function (t, i) {
      return {
        date: t, code: at(d.weather_code, i), max: num(at(d.temperature_2m_max, i)), min: num(at(d.temperature_2m_min, i)),
        rain: at(d.precipitation_probability_max, i), rainMm: tenth(at(d.precipitation_sum, i)),
        sunrise: clock(at(d.sunrise, i)), sunset: clock(at(d.sunset, i)), uvMax: tenth(at(d.uv_index_max, i)),
        windMax: num(at(d.wind_speed_10m_max, i)), windDir: num(at(d.wind_direction_10m_dominant, i))
      };
    });
    // Minutes until the first quarter hour with real rain in the next two hours (null: dry).
    var rainIn = null, m = f.minutely_15;
    if (m && m.time && m.precipitation) {
      for (var i = 0; i < m.time.length; i++) {
        var begins = ts(m.time[i]);
        if (m.precipitation[i] >= 0.2 && begins + 15 * 60000 > now) { rainIn = Math.max(0, Math.round((begins - now) / 60000)); break; }
      }
    }
    var a = air && air.current, old = !a && prev ? prev : null;
    return {
      v: 2, at: now, utcOffset: off,
      temp: num(c.temperature_2m), feels: num(c.apparent_temperature),
      humidity: c.relative_humidity_2m, wind: num(c.wind_speed_10m || 0), windDir: num(c.wind_direction_10m),
      uv: tenth(c.uv_index != null ? c.uv_index : at(h.uv_index, from)),
      code: c.weather_code, isDay: c.is_day === 1, rainIn: rainIn,
      hours: hours, days: days,
      aqi: a ? num(a.us_aqi) : old ? old.aqi : null,
      pm25: a ? num(a.pm2_5) : old ? old.pm25 : null,
      aqiAt: a ? now : old && old.aqi != null ? old.aqiAt || old.at : null
    };
  }

  /**
   * getLoc() is read again on every refresh(). A failed request (the TV woke before its Wi-Fi, a 429) is tried
   * again after each RETRY_MS, then at every five-minute check. A forecast stamped ahead of the clock counts as
   * old: the clock was wrong then, or is now.
   */
  function start(getLoc, cb) {
    function key(loc) { return loc.latitude + ',' + loc.longitude; }
    var shown = null, asking = null;
    var fails = {}, again = null;   // requests that failed in a row, by place · the timer of the next try
    function show(data) {   // cb only for a forecast it has not had: the same `at` for the same place is the same forecast
      if (shown && shown.at === data.at && shown.loc === data.loc) return;
      shown = { at: data.at, loc: data.loc };
      cb(data);
    }
    function fresh(stored) {
      var age = Date.now() - (stored.at || 0);
      return age < REFRESH_MS && age >= -AHEAD_MS;
    }
    /** The air request failed and there was no earlier reading to keep (an answer without a reading has aqiAt). */
    function noAir(data) { return data.aqi == null && data.aqiAt == null; }
    function retryLater(k) {
      fails[k] = (fails[k] || 0) + 1;
      if (fails[k] > RETRY_MS.length) return;
      clearTimeout(again);
      again = setTimeout(function () {
        again = null;
        if (k === key(getLoc())) check(true);   // not for a place that was left meanwhile
      }, RETRY_MS[fails[k] - 1]);
    }
    /** `retrying`: this is the try that retryLater() promised. */
    function check(retrying) {
      var loc = getLoc(), k = key(loc);
      var stored = (Platform.store.get(BY_PLACE, {}) || {})[k];
      if (!usable(stored, k)) stored = null;
      if (stored) show(stored);   // the forecast we had for this place, until the new one arrives
      // Still fresh: no request, unless its air reading is missing and this is the promised retry.
      if (stored && fresh(stored) && !(noAir(stored) && (retrying || !fails[k]))) return;
      if (asking === k) return;   // already on its way
      asking = k;
      fetchAll(loc, function (data, ok) {
        if (asking === k) asking = null;
        if (data && k === key(getLoc())) show(data);   // not when the place was changed while it loaded
        if (ok && !noAir(data)) fails[k] = 0;
        else retryLater(k);
      }, k);
    }
    function tick() { check(false); }
    var cached = Platform.store.get(CACHE_KEY, null);
    if (usable(cached, key(getLoc()))) show(cached);
    tick();
    setInterval(tick, 5 * 60000);   // checks often, fetches only once the forecast is REFRESH_MS old
    // The network is back: ask now, and count the failures from here.
    if (root.addEventListener) root.addEventListener('online', function () { fails = {}; tick(); });
    return { refresh: tick };
  }

  root.Weather = {
    start: start, art: art, describe: describe, aqiBand: aqiBand, aqiAdvice: aqiAdvice, uvText: uvText,
    compass: compass, shape: shape, CODES: CODES, AQI: AQI
  };
})(this);
