/*
 * The Weather page: the selected day with the sun's arc, the next 24 hours, air quality, and 7 day columns.
 * Built into #pageWx; styles in css/weather.css. onExit('left') = the tabs of Trang chủ.
 *
 * A column can be "sel" (the left panel shows it) and "focused" (it has the remote). Times are the place's own
 * (data.utcOffset), except "Cập nhật lúc" and "Đo lúc", which are the TV's. Days and hours that are over are left
 * out, so a forecast kept overnight never calls yesterday "Hôm nay".
 */
(function (root) {
  'use strict';

  var HOUR = 3600000, DAY = 24 * HOUR;
  var STALE_MS = 3 * HOUR;   // older than this: "Cập nhật lúc…", and "Bây giờ" reads the hourly forecast instead
  var AHEAD_MS = 60000;      // stamped further ahead of the clock than this: nobody knows how old (as in weather.js)

  // The plot, 616×364: a point every 26px, temperatures between `top` and `bottom`, rain bars standing on `base`.
  var PLOT = { w: 616, h: 364, x0: 8, step: 26, top: 78, bottom: 214, base: 324, barW: 16, barMax: 102, minSpan: 4 };
  // A label over the line: icon, 4px, "19°". `gap` between two labels, `lift` between a label and the line.
  var MARK = { icon: 44, pad: 4, gap: 8, lift: 10, max: 6 };
  // The sun's path: a cubic curve from sunrise (28, 92) over the top (188, 14) to sunset (348, 92).
  var ARC = { ax: 28, bx: 88, cx: 288, dx: 348, base: 92, ctrl: -12, w: 376, h: 104 };
  var TRACK = 120, BAR_MIN = 12;   // the min–max bar of a day column

  var DOW = I18n.en ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] : ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function r1(v) { return Math.round(v * 10) / 10 + 0; }
  function known(v) { return typeof v === 'number' && !isNaN(v); }

  // ---- time at the place ---------------------------------------------------------------------

  /** The place's wall clock of an instant: read it with getUTC…(). */
  function placeDate(ms, utcOffset) { return new Date(ms + (utcOffset || 0) * 1000); }

  function isoDate(ms, utcOffset) {
    var d = placeDate(ms, utcOffset);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }

  /** 'HH:MM' at the place. */
  function placeClock(ms, utcOffset) {
    var d = placeDate(ms, utcOffset);
    return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
  }

  /** The instant of a place-local date 'YYYY-MM-DD' and clock 'HH:MM', or null. */
  function instant(date, hhmm, utcOffset) {
    if (!date || !hhmm) return null;
    var t = Date.parse(date + 'T' + hhmm + ':00Z');
    return isNaN(t) ? null : t - (utcOffset || 0) * 1000;
  }

  /** "2 giờ 10 phút", "45 phút", "3 giờ"; never less than a minute. */
  function span(ms) {
    var min = Math.max(1, Math.round(ms / 60000)), h = Math.floor(min / 60), m = min % 60;
    return h && m ? T('{0} giờ {1} phút', h, m) : h ? T('{0} giờ', h) : T('{0} phút', m);
  }

  // ---- what of the forecast is still ahead ---------------------------------------------------

  /** Age in ms. Stamped over a minute ahead of the clock: unknown, so Infinity (weather.js fetches it again). */
  function ageOf(data, now) {
    var age = now - data.at;
    return age < -AHEAD_MS ? Infinity : age;
  }

  /**
   * The forecast as shown at `now`: days from today, hours from the current one. cur: what "Bây giờ" shows, the
   * reading while fresh (live), else this hour's forecast, else null. null when nothing is left to show.
   */
  function view(data, now) {
    if (!data || !data.days || !data.days.length) return null;
    var off = data.utcOffset || 0, today = isoDate(now, off);
    var days = data.days.filter(function (d) { return d && d.date >= today; });
    if (!days.length) return null;
    var hours = (data.hours || []).filter(function (h) { return h && known(h.temp) && h.time + HOUR > now; });
    var isToday = days[0].date === today, inHour = hours.length > 0 && hours[0].time <= now;
    var cur = null;
    if (isToday && ageOf(data, now) <= STALE_MS && known(data.temp)) {
      cur = { live: true, temp: data.temp, code: data.code, isDay: data.isDay, feels: data.feels, humidity: data.humidity,
        wind: data.wind, windDir: data.windDir, uv: data.uv };
      // The chart starts at "Bây giờ": its first point is the reading, so it agrees with the big number.
      if (inHour) hours[0] = { time: hours[0].time, temp: cur.temp, code: cur.code, isDay: cur.isDay, rain: hours[0].rain };
    } else if (isToday && inHour) {
      cur = { live: false, temp: Math.round(hours[0].temp) + 0, code: hours[0].code, isDay: hours[0].isDay };
    }
    return { now: now, off: off, days: days, hours: hours, isToday: isToday, cur: cur, stale: ageOf(data, now) > STALE_MS };
  }

  // ---- 24-hour chart -------------------------------------------------------------------------

  /** One {x, y} per hour: the warmest at PLOT.top, the coldest at PLOT.bottom; a flat day stays in the middle. */
  function chartPoints(hours) {
    var lo = Infinity, hi = -Infinity, i;
    for (i = 0; i < hours.length; i++) { lo = Math.min(lo, hours[i].temp); hi = Math.max(hi, hours[i].temp); }
    if (hi - lo < PLOT.minSpan) { var mid = (hi + lo) / 2; lo = mid - PLOT.minSpan / 2; hi = mid + PLOT.minSpan / 2; }
    var k = (PLOT.bottom - PLOT.top) / (hi - lo);
    return hours.map(function (h, n) { return { x: PLOT.x0 + n * PLOT.step, y: r1(PLOT.bottom - (h.temp - lo) * k) }; });
  }

  /** Monotone cubic (Fritsch–Carlson): the curve shows no peak that is not in the numbers. */
  function smoothPath(p) {
    var n = p.length, i, d = [], m = [];
    if (!n) return '';
    var out = 'M' + p[0].x + ' ' + p[0].y;
    if (n === 1) return out;
    for (i = 0; i < n - 1; i++) d[i] = (p[i + 1].y - p[i].y) / (p[i + 1].x - p[i].x);
    m[0] = d[0];
    m[n - 1] = d[n - 2];
    for (i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    for (i = 0; i < n - 1; i++) {
      if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
      var a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
      if (s > 9) { s = 3 / Math.sqrt(s); m[i] = s * a * d[i]; m[i + 1] = s * b * d[i]; }
    }
    for (i = 0; i < n - 1; i++) {
      var h = (p[i + 1].x - p[i].x) / 3;
      out += ' C' + r1(p[i].x + h) + ' ' + r1(p[i].y + m[i] * h) + ' ' + r1(p[i + 1].x - h) + ' ' +
        r1(p[i + 1].y - m[i + 1] * h) + ' ' + p[i + 1].x + ' ' + p[i + 1].y;
    }
    return out;
  }

  /** The line closed down to the base, for the soft fill. */
  function areaPath(points) {
    if (points.length < 2) return '';
    return smoothPath(points) + ' L' + points[points.length - 1].x + ' ' + PLOT.base + ' L' + points[0].x + ' ' + PLOT.base + ' Z';
  }

  /** Rain probability of each hour as a bar {x, y, h}; 0% keeps a 3px foot so the row reads as "no rain". */
  function rainBars(hours) {
    return hours.map(function (hour, i) {
      var p = known(hour.rain) ? Math.max(0, Math.min(100, hour.rain)) : 0;
      var h = Math.max(3, Math.round(p * PLOT.barMax / 100));
      return { x: PLOT.x0 + i * PLOT.step - PLOT.barW / 2, y: PLOT.base - h, h: h };
    });
  }

  // Advance widths at 26px / 600 in Be Vietnam Pro, each rounded up (measured in Chromium; the font is in the package).
  var GLYPH = { '0': 18, '1': 11, '2': 18, '3': 18, '4': 19, '5': 18, '6': 19, '7': 16, '8': 18, '9': 19, '\u2212': 17, '°': 13 };

  /** Width of "19°" as a chart label; never less than the text takes. */
  function tempWidth(text) {
    var w = 0;
    for (var i = 0; i < text.length; i++) w += GLYPH[text.charAt(i)] || 23;
    return w;
  }

  /** 19 -> "19°", -3 -> "−3°" (a real minus sign), null -> "—". */
  function deg(v) { return known(v) ? (v < 0 ? '\u2212' + Math.abs(v) : String(v + 0)) + '°' : '—'; }

  /**
   * At most six labels over the line: now, the warmest, the coldest, then whichever hour lies furthest from the
   * labels so far. Each is {i, x, y, w, text}; boxes stay inside the plot and 8px apart.
   */
  function pickMarks(hours, points) {
    var n = points.length, hi = 0, lo = 0, marks = [], used = {}, i;
    if (!n) return marks;
    for (i = 1; i < n; i++) {
      if (hours[i].temp > hours[hi].temp) hi = i;
      if (hours[i].temp < hours[lo].temp) lo = i;
    }
    function clash(x, w) {
      for (var j = 0; j < marks.length; j++) {
        if (x < marks[j].x + marks[j].w + MARK.gap && marks[j].x < x + w + MARK.gap) return marks[j];
      }
      return null;
    }
    /** The box of hour k, or null when there is no room for it. */
    function box(k) {
      var text = deg(Math.round(hours[k].temp)), w = MARK.icon + MARK.pad + tempWidth(text), px = points[k].x;
      var x = Math.round(Math.max(0, Math.min(PLOT.w - w, px - w / 2))), hit = clash(x, w);
      if (hit) {   // just past the label in the way, on the side of this hour
        x = px > hit.x + hit.w / 2 ? hit.x + hit.w + MARK.gap : hit.x - MARK.gap - w;
        if (x < 0 || x + w > PLOT.w || px < x || px > x + w || clash(x, w)) return null;
      }
      var y = Infinity;   // the curve is never above its own points, so the points around the box are enough
      for (var j = 0; j < n; j++) if (points[j].x > x - PLOT.step && points[j].x < x + w + PLOT.step) y = Math.min(y, points[j].y);
      return { i: k, x: x, y: Math.max(0, Math.round(y - MARK.lift - MARK.icon)), w: w, text: text };
    }
    function add(k) {
      var b = used[k] ? null : box(k);
      if (!b) return;
      used[k] = true;
      marks.push(b);
    }
    add(0);
    add(hi);
    add(lo);
    while (marks.length < MARK.max) {
      var best = -1, far = 0;
      for (i = 1; i < n; i++) {
        if (used[i]) continue;
        var dist = Infinity;
        for (var j = 0; j < marks.length; j++) dist = Math.min(dist, Math.abs(i - marks[j].i));
        if (dist > far && box(i)) { far = dist; best = i; }
      }
      if (best < 0) break;
      add(best);
    }
    return marks.sort(function (a, b) { return a.i - b.i; });
  }

  /** Every fourth hour as the place's clock, the first one "Bây giờ" when `now` falls in it. */
  function hourMarks(hours, utcOffset, now) {
    var out = [];
    for (var i = 0; i < hours.length; i += 4) {
      var isNow = i === 0 && hours[0].time <= now && now < hours[0].time + HOUR;
      out.push({ i: i, x: PLOT.x0 + i * PLOT.step - PLOT.barW / 2, text: isNow ? T('Bây giờ') : placeClock(hours[i].time, utcOffset) });
    }
    return out;
  }

  // ---- rain in words -------------------------------------------------------------------------

  /** An hour of the day the way it is said: "4 giờ chiều", "nửa đêm"; with minutes (half-hour zones) "16:30". */
  function hourPhrase(hour, minute) {
    if (minute) return pad(hour) + ':' + pad(minute);
    if (hour === 0) return T('nửa đêm');
    if (hour <= 10) return T('{0} giờ sáng', hour);
    if (hour === 11) return T('11 giờ trưa');
    if (hour === 12) return T('12 giờ trưa');
    if (hour <= 17) return T('{0} giờ chiều', hour - 12);
    if (hour <= 21) return T('{0} giờ tối', hour - 12);
    return T('{0} giờ đêm', hour - 12);
  }

  function kindOf(code) { return Weather.describe(code)[1]; }

  /** What falls, from the forecast's code; a code that is not rain (the probability alone says so) -> "Có thể mưa". */
  function rainWord(code) {
    var kind = kindOf(code);
    return kind === 'drizzle' ? T('Mưa phùn') : kind === 'rain' ? T('Mưa') : kind === 'shower' ? T('Mưa rào') :
      kind === 'storm' ? T('Dông') : kind === 'snow' ? T('Tuyết') : T('Có thể mưa');
  }

  /** One sentence, {text, wet}: raining now, rain within two hours, the first likely hour, or none. */
  function rainSummary(data, hours, now) {
    if (!hours.length) return { text: '', wet: false };
    var off = data.utcOffset || 0;
    if (ageOf(data, now) < 2 * HOUR) {
      var falling = kindOf(data.code);
      if (falling === 'snow') return { wet: true, text: T('Tuyết đang rơi') };
      if (falling === 'drizzle' || falling === 'rain' || falling === 'shower' || falling === 'storm') return { wet: true, text: T('Đang mưa') };
      if (known(data.rainIn)) {
        var left = data.rainIn - Math.round((now - data.at) / 60000);
        // the quarter of an hour it was forecast for is not over yet
        if (left > -15) return { wet: true, text: left < 10 ? T('Sắp mưa') : T('Có thể mưa sau ~{0} phút', left) };
      }
    }
    var first = -1, top = 0;
    for (var i = 0; i < hours.length; i++) {
      var p = known(hours[i].rain) ? hours[i].rain : 0;
      if (p > top) top = p;
      if (first < 0 && p >= 50) first = i;
    }
    if (first >= 0) {
      if (hours[first].time <= now) return { wet: true, text: T('Có thể mưa trong giờ này') };
      var at = placeDate(hours[first].time, off), hour = at.getUTCHours(), minute = at.getUTCMinutes();
      var when = hourPhrase(hour, minute);
      // "mai" for an hour on the place's next date; midnight needs no day, there is only one ahead
      if (isoDate(hours[first].time, off) !== isoDate(now, off) && (hour || minute)) when = T('{0} mai', when);
      return { wet: true, text: T('{0} từ {1}', rainWord(hours[first].code), when) };
    }
    if (top >= 30) return { wet: true, text: T('Khả năng mưa cao nhất {0}%', Math.round(top)) };
    // a forecast kept for some hours no longer reaches a day ahead: say how far it does
    return { wet: false, text: hours.length >= 23 ? T('Không mưa trong 24 giờ tới') : T('Không mưa trong {0} giờ tới', hours.length) };
  }

  // ---- day columns ---------------------------------------------------------------------------

  /** The coldest and the warmest of the days shown: the scale every column's bar sits on. */
  function weekRange(days) {
    var lo = Infinity, hi = -Infinity;
    days.forEach(function (d) {
      if (known(d.min)) lo = Math.min(lo, d.min);
      if (known(d.max)) hi = Math.max(hi, d.max);
    });
    return hi >= lo ? { lo: lo, hi: hi } : null;
  }

  /** A day's min–max bar on its TRACK: {top, len}, at least 12px long; null without numbers. */
  function rangeBar(day, range) {
    if (!range || !known(day.max) || !known(day.min)) return null;
    var width = range.hi - range.lo;
    if (width <= 0) return { top: Math.round((TRACK - BAR_MIN) / 2), len: BAR_MIN };
    var k = TRACK / width;
    var len = Math.min(TRACK, Math.max(BAR_MIN, Math.round((day.max - day.min) * k)));
    var top = Math.round((range.hi - day.max) * k);
    return { top: Math.max(0, Math.min(TRACK - len, top)), len: len };
  }

  // ---- sun -----------------------------------------------------------------------------------

  /** A point of the sun's path, t = 0 at sunrise … 1 at sunset. */
  function arcPoint(t) {
    var u = 1 - t;
    return {
      x: r1(u * u * u * ARC.ax + 3 * u * u * t * ARC.bx + 3 * u * t * t * ARC.cx + t * t * t * ARC.dx),
      y: r1((u * u * u + t * t * t) * ARC.base + 3 * u * t * ARC.ctrl)
    };
  }

  /** The part of the path the sun has already walked (the curve cut at t, de Casteljau), as a path. */
  function arcWalked(t) {
    function mix(a, b) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
    var a = [ARC.ax, ARC.base], b = [ARC.bx, ARC.ctrl], c = [ARC.cx, ARC.ctrl], d = [ARC.dx, ARC.base];
    var ab = mix(a, b), bc = mix(b, c), cd = mix(c, d), abc = mix(ab, bc), bcd = mix(bc, cd), end = mix(abc, bcd);
    return 'M' + a[0] + ' ' + a[1] + ' C' + r1(ab[0]) + ' ' + r1(ab[1]) + ' ' + r1(abc[0]) + ' ' + r1(abc[1]) + ' ' + r1(end[0]) + ' ' + r1(end[1]);
  }

  /** {pos, note}. pos: between sunrise (0) and sunset (1), null when the sun is down or the day is not today. */
  function sunInfo(day, next, now, utcOffset, isToday) {
    var rise = instant(day.date, day.sunrise, utcOffset), set = instant(day.date, day.sunset, utcOffset);
    if (rise === null || set === null || set <= rise) return { pos: null, note: '' };
    if (!isToday) return { pos: null, note: T('Ngày dài {0}', span(set - rise)) };
    if (now < rise) return { pos: null, note: T('Mọc sau {0}', span(rise - now)) };
    if (now < set) return { pos: (now - rise) / (set - rise), note: T('Lặn sau {0}', span(set - now)) };
    var again = next ? instant(next.date, next.sunrise, utcOffset) : null;
    if (again === null || again <= now) again = rise + DAY;
    return { pos: null, note: T('Mọc lại sau {0}', span(again - now)) };
  }

  // ---- words and numbers ---------------------------------------------------------------------

  /** {name: 'T7' | 'Hôm nay', date: '26/12', full: 'Thứ Bảy, 26/12'} of a day 'YYYY-MM-DD'. */
  function dayLabel(iso, isToday) {
    var p = String(iso).split('-'), y = Number(p[0]), m = Number(p[1]), d = Number(p[2]);
    var local = new Date(y, m - 1, d, 12);   // weekday of the date itself, whatever the TV's time zone
    var date = pad(d) + '/' + pad(m);
    return { name: isToday ? T('Hôm nay') : DOW[local.getDay()], date: date, full: I18n.weekday(local) + ', ' + date };
  }

  function percent(v) { return known(v) ? Math.round(v) + '%' : '—'; }

  /** "0,8 mm"; whole numbers without decimals. */
  function millimetres(v) { return I18n.num(v, v % 1 ? 1 : 0) + ' mm'; }

  function windText(speed, dir) {
    if (!known(speed)) return '—';
    var from = Weather.compass(dir);
    return speed + ' km/h' + (from ? ' ' + from : '');
  }

  function uvLine(uv) { return known(uv) ? Math.round(uv) + ' · ' + Weather.uvText(uv) : '—'; }

  /** The TV's own clock: "20:15", or "8:15" with the 12-hour setting (as home.js writes it). */
  function clockText(d) {
    var h = d.getHours(), mm = pad(d.getMinutes());
    return Core.settings.clock24 ? pad(h) + ':' + mm : ((h % 12) || 12) + ':' + mm;
  }

  /** "Cập nhật lúc 14:05"; with the date when that was not today. */
  function staleText(at, now) {
    var a = new Date(at), n = new Date(now);
    var same = a.getFullYear() === n.getFullYear() && a.getMonth() === n.getMonth() && a.getDate() === n.getDate();
    return T('Cập nhật lúc {0}', clockText(a) + (same ? '' : ', ' + pad(a.getDate()) + '/' + pad(a.getMonth() + 1)));
  }

  /** Says when the air reading was taken once it is over three hours old and older than the forecast; else ''. */
  function airNote(data, now) {
    var at = data.aqiAt;
    if (!known(at) || at >= data.at || now - at <= STALE_MS) return '';
    var a = new Date(at), n = new Date(now);
    var same = a.getFullYear() === n.getFullYear() && a.getMonth() === n.getMonth() && a.getDate() === n.getDate();
    return same ? T('Đo lúc {0}', clockText(a)) : T('Đo ngày {0}', pad(a.getDate()) + '/' + pad(a.getMonth() + 1));
  }

  /** The name of the place the forecast is for: the entry of CONFIG.locations it was asked for, else the current one. */
  function cityName(data) {
    var C = Core.C || {}, list = C.locations && C.locations.length ? C.locations : C.location ? [C.location] : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].latitude + ',' + list[i].longitude === data.loc) return list[i].name || '';
    }
    var cur = list[Core.settings.location] || list[0];
    return cur && cur.name ? cur.name : '';
  }

  // ---- markup --------------------------------------------------------------------------------

  var DROP = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.500 6-11 6-11z"/></svg>';

  /** A label and its value, both already safe for innerHTML. */
  function row(label, value) { return '<div class="wpRow"><span>' + label + '</span><b>' + value + '</b></div>'; }

  function sunHtml(v, index) {
    var day = v.days[index], s = sunInfo(day, v.days[index + 1], v.now, v.off, index === 0 && v.isToday);
    var sun = '';
    if (s.pos !== null) {
      var at = arcPoint(s.pos);
      sun = '<path d="' + arcWalked(s.pos) + '" fill="none" stroke="#F2CF63" stroke-width="4" stroke-linecap="round"/>' +
        '<circle cx="' + at.x + '" cy="' + at.y + '" r="20" fill="#F2CF63" fill-opacity="0.25"/>' +
        '<circle cx="' + at.x + '" cy="' + at.y + '" r="12" fill="#F5C451"/>';
    }
    // The sentence has its own line above the curve: it can never run into the horizon, the path or the sun.
    return '<div class="wpSunNote">' + s.note + '</div>' +
      '<svg class="wpArc" width="' + ARC.w + '" height="' + ARC.h + '" viewBox="0 0 ' + ARC.w + ' ' + ARC.h + '" aria-hidden="true">' +
      '<path d="M' + ARC.ax + ' ' + ARC.base + ' C' + ARC.bx + ' ' + ARC.ctrl + ' ' + ARC.cx + ' ' + ARC.ctrl + ' ' + ARC.dx + ' ' + ARC.base +
      '" fill="none" stroke="#F2CF63" stroke-width="4" stroke-dasharray="2 10" stroke-linecap="round"/>' +
      '<path d="M0 ' + ARC.base + 'H' + ARC.w + '" stroke="#D3C8B8" stroke-width="2"/>' +
      '<circle cx="' + ARC.ax + '" cy="' + ARC.base + '" r="9" fill="#F2CF63"/><circle cx="' + ARC.dx + '" cy="' + ARC.base + '" r="9" fill="#FF9F45"/>' +
      sun + '</svg>' +
      '<div class="wpSunTimes"><span>' + T('Mọc') + ' <b>' + Core.esc(day.sunrise || '—') + '</b></span><span>' + T('Lặn') + ' <b>' +
      Core.esc(day.sunset || '—') + '</b></span></div>';
  }

  /** The left panel for the day `index` of the view; `stale` is the "Cập nhật lúc…" line, or ''. */
  function nowHtml(v, index, city, stale) {
    var day = v.days[index], cur = index === 0 ? v.cur : null, live = !!cur && cur.live;
    var label = dayLabel(day.date, false);
    var title = cur ? T('Bây giờ') : index === 0 && v.isToday ? T('Hôm nay') + ', ' + label.date : label.full;
    var temp = deg(cur ? cur.temp : day.max);
    var code = cur ? cur.code : day.code, text = Weather.describe(code)[0];
    var feel = live ? (known(cur.feels) ? T('Cảm giác như {0}', deg(cur.feels)) : '') : cur ? T('Dự báo cho giờ này') :
      known(day.min) ? T('Ban đêm {0}', deg(day.min)) : '';
    var rows = row(T('Cao / thấp'), deg(day.max) + ' / ' + deg(day.min)) +
      row(T('Mưa'), percent(day.rain) + (known(day.rainMm) ? ', ' + millimetres(day.rainMm) : '')) +
      row(T('Gió'), live ? windText(cur.wind, cur.windDir) : windText(day.windMax, day.windDir)) +
      (live && known(cur.humidity) ? row(T('Độ ẩm'), percent(cur.humidity)) : '') +
      row(T('Chỉ số UV'), uvLine(live ? cur.uv : day.uvMax));
    return '<h1 class="wpTitle">' + title + '</h1>' +
      '<div class="wpCity">' + Core.esc(city) + '</div>' +
      (stale ? '<div class="wpStale">' + stale + '</div>' : '') +
      '<div class="wpBig">' + Weather.art(code, cur ? cur.isDay : true, 132) + '<span class="wpTemp' + (temp.length > 3 ? ' long' : '') + '">' + temp + '</span></div>' +
      '<div class="wpText' + (text.length > 18 ? ' long' : '') + '">' + Core.esc(text) + '</div>' +
      '<div class="wpFeel">' + feel + '</div>' +
      '<div class="wpRows">' + rows + '</div>' +
      '<div class="wpSun">' + sunHtml(v, index) + '</div>';
  }

  function chartHtml(v, data) {
    var hours = v.hours, head = '<h2>' + T('24 giờ tới') + '</h2>';
    if (hours.length < 2) return '<div class="wpHead">' + head + '</div><div class="wpNone">' + T('Chưa có dự báo theo giờ') + '</div>';
    var points = chartPoints(hours), rain = rainSummary(data, hours, v.now);
    var svg = '<svg width="' + PLOT.w + '" height="' + PLOT.h + '" viewBox="0 0 ' + PLOT.w + ' ' + PLOT.h + '" aria-hidden="true">' +
      '<path d="' + areaPath(points) + '" fill="#F2CF63" fill-opacity="0.2"/>' +
      rainBars(hours).map(function (b) {
        return '<rect x="' + b.x + '" y="' + b.y + '" width="' + PLOT.barW + '" height="' + b.h + '" rx="' + Math.min(4, b.h / 2) + '" fill="#8FC4EA"/>';
      }).join('') +
      '<path d="' + smoothPath(points) + '" fill="none" stroke="#F2CF63" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>';
    var labels = '';
    pickMarks(hours, points).forEach(function (m) {
      svg += '<circle cx="' + points[m.i].x + '" cy="' + points[m.i].y + '" r="6" fill="#F2CF63" stroke="#1A1410" stroke-width="3"/>';
      labels += '<div class="wpMark" style="left: ' + m.x + 'px; top: ' + m.y + 'px; width: ' + m.w + 'px">' +
        Weather.art(hours[m.i].code, hours[m.i].isDay, MARK.icon) + '<span>' + m.text + '</span></div>';
    });
    hourMarks(hours, v.off, v.now).forEach(function (m) {
      labels += '<div class="wpHour" style="left: ' + m.x + 'px">' + m.text + '</div>';
    });
    return '<div class="wpHead">' + head + '<div id="wpRain"' + (rain.wet ? ' class="wet"' : '') + '>' + rain.text + '</div></div>' +
      '<div class="wpPlot">' + svg + '</svg>' + labels + '</div>';
  }

  function airHtml(data, now) {
    var band = Weather.aqiBand(data.aqi), head = '<h2>' + T('Chất lượng không khí') + '</h2>';
    if (!band) return '<div class="wpHead">' + head + '</div><div class="wpNone">' + T('Chưa có số liệu không khí') + '</div>';
    // An old reading says when it was taken, where a fresh one gives the fine dust.
    var old = airNote(data, now);
    var side = old ? '<span class="wpPm wpStale">' + old + '</span>' : known(data.pm25) ? '<span class="wpPm">PM2.5: ' + data.pm25 + ' µg/m³</span>' : '';
    var faces = '';
    for (var i = 0; i < 6; i++) faces += '<span class="wpFace' + (i === band.level ? ' on' : '') + '">' + Core.face(i, 40) + '</span>';
    return '<div class="wpHead">' + head + side + '</div>' +
      '<div class="wpAqi">' + Core.face(band.level, 80) + '<span class="wpAqiNum wpAqi' + band.level + '">' + Math.round(data.aqi) + '</span>' +
      '<span class="wpAqiLabel' + (band.label.length > 12 ? ' long' : '') + '">' + Core.esc(band.label) + '</span></div>' +
      '<div class="wpFaces">' + faces + '</div>' +
      '<div class="wpAdvice">' + Weather.aqiAdvice(band.level).map(function (a) { return row(Core.esc(a.who), Core.esc(a.what)); }).join('') + '</div>';
  }

  function daysHtml(v) {
    var range = weekRange(v.days);
    return v.days.map(function (day, i) {
      var label = dayLabel(day.date, i === 0 && v.isToday), bar = rangeBar(day, range);
      return '<div class="wpDay" id="wpDay' + i + '">' +
        '<div class="wpDayHead"><b>' + label.name + '</b><span>' + label.date + '</span></div>' +
        '<div class="wpChip">' + Weather.art(day.code, true, 72) + '</div>' +
        '<div class="wpHi">' + deg(day.max) + '</div>' +
        '<div class="wpTrack">' + (bar ? '<i style="top: ' + bar.top + 'px; height: ' + bar.len + 'px"></i>' : '') + '</div>' +
        '<div class="wpLo">' + deg(day.min) + '</div>' +
        '<div class="wpDrop">' + DROP + '<span>' + percent(day.rain) + '</span></div>' +
        '</div>';
    }).join('');
  }

  // ---- the page ------------------------------------------------------------------------------

  // shown: the view at the last draw (null: the empty state) · sel: the day of the left panel · carried: see key()
  var built = false, exit = null, data = null, shown = null, sel = 0, focused = false, carried = false;
  var nowMs = 0;       // the `now` of the last tick()
  var stamp = '';      // what the last full draw depended on besides the data: see stampOf()

  function $(id) { return Core.$(id); }
  function time() { return nowMs || Date.now(); }

  function build() {
    var host = $('pageWx');
    if (built || !host) return;
    built = true;
    host.innerHTML =
      '<div class="wpScrim"></div>' +
      '<div id="wpBody" class="hidden">' +
      '<section id="wpNow" class="wpCard"></section>' +
      '<section id="wpChart" class="wpCard"></section>' +
      '<section id="wpAir" class="wpCard"></section>' +
      '<div id="wpDays"></div>' +
      '</div>' +
      '<div id="wpEmpty" class="wpCard">' + Weather.art('cloud', true, 120) +
      '<b>' + T('Chưa có dữ liệu thời tiết') + '</b><span>' + T('Cần kết nối mạng để tải dự báo') + '</span></div>' +
      '<div id="wpKeys">' + Core.legend([{ key: 'blue', text: T('Chủ đề') }, { key: 'back', cap: 'Back', text: T('Trang chủ') }]) + '</div>';
  }

  /** While this stays the same only the minutes move, and no full draw is needed. */
  function stampOf(now) {
    if (!data) return '';
    return [Math.floor(now / HOUR), isoDate(now, data.utcOffset), ageOf(data, now) > STALE_MS, airNote(data, now)].join(' ');
  }

  function paintNow() {
    if (!shown) return;
    $('wpNow').innerHTML = nowHtml(shown, sel, cityName(data), shown.stale ? staleText(data.at, shown.now) : '');
  }

  /** Marks the selected and the focused column. */
  function paintSel() {
    var n = shown ? shown.days.length : 0;
    for (var i = 0; i < n; i++) {
      var col = $('wpDay' + i);
      if (!col) continue;
      col.classList.toggle('sel', i === sel);
      col.classList.toggle('focused', focused && i === sel);
    }
  }

  function draw() {
    if (!built) return;
    var now = time();
    // The selected day is a date: when the days move up at midnight the panel stays on it. The first stays first.
    var keep = shown && sel > 0 && shown.days[sel] ? shown.days[sel].date : null;
    stamp = stampOf(now);
    shown = view(data, now);
    $('wpBody').classList.toggle('hidden', !shown);
    $('wpEmpty').classList.toggle('hidden', !!shown);
    if (shown) {
      sel = Math.max(0, Math.min(sel, shown.days.length - 1));   // where it stays when that date is no longer there
      for (var i = 0; keep && i < shown.days.length; i++) if (shown.days[i].date === keep) { sel = i; break; }
      $('wpChart').innerHTML = chartHtml(shown, data);
      $('wpAir').innerHTML = airHtml(data, now);
      $('wpDays').innerHTML = daysHtml(shown);
      paintNow();
    } else sel = 0;
    paintSel();
  }

  function select(index) {
    var n = shown ? shown.days.length : 0;
    index = Math.max(0, Math.min(index, n - 1));
    if (index !== sel) { sel = index; paintNow(); }
    paintSel();
  }

  function init(options) {
    exit = options && options.onExit;
    if (built) return;
    build();
    if (!built) return;   // no #pageWx on this page
    draw();
    Core.on('settings', function (key) { if (key === 'clock24') draw(); });
  }

  function render(next) {
    next = next || null;
    if (next ? data && next.at === data.at && next.loc === data.loc : !data) return;   // what is already drawn
    data = next;
    draw();
  }

  function tick(now) {
    nowMs = now === undefined || now === null ? Date.now() : Number(now);
    if (!built || !data) return;
    if (stampOf(nowMs) !== stamp) return draw();
    if (!shown) return;
    // Within the hour only the minutes move: the sun of today, and "mưa sau ~N phút".
    shown.now = nowMs;
    if (sel === 0) paintNow();
    var line = $('wpRain');
    if (!line) return;
    var rain = rainSummary(data, shown.hours, nowMs);
    if (line.textContent !== rain.text) { line.textContent = rain.text; line.classList.toggle('wet', rain.wet); }
  }

  function enter() {
    if (!focused && sel !== 0) select(0);
  }

  function leave() {
    if (focused) blur();
  }

  function focus(index) {
    focused = true;
    carried = true;
    select(typeof index === 'number' && !isNaN(index) ? index : sel);
  }

  function blur() {
    focused = false;
    paintSel();
  }

  var KEYS = { left: 1, right: 1, up: 1, back: 1, ok: 1 };

  function key(action, phase) {
    if (KEYS[action] !== 1) return false;
    if (phase !== 'down' && phase !== 'repeat') return true;   // 'up': nothing here acts on a release
    if (phase === 'repeat') {
      // The key that brought the focus here may still be held (carried): its repeats are not for this page. Only
      // Left and Right repeat at all.
      if (carried || (action !== 'left' && action !== 'right')) return true;
    } else carried = false;
    if (!focused) { focused = true; paintSel(); }   // keys arrive: the columns have the remote, whoever forgot to say so
    var n = shown ? shown.days.length : 0;
    if (action === 'left') {
      if (sel > 0) select(sel - 1);
    } else if (action === 'right') {
      if (sel < n - 1) select(sel + 1);
    } else if (action === 'back') {
      if (exit) exit('left');
    }
    return true;
  }

  root.WeatherPage = {
    init: init, render: render, tick: tick, enter: enter, leave: leave, focus: focus, blur: blur, key: key,
    calc: {
      PLOT: PLOT, MARK: MARK, ARC: ARC, STALE_MS: STALE_MS,
      view: view, chartPoints: chartPoints, smoothPath: smoothPath, areaPath: areaPath, rainBars: rainBars, tempWidth: tempWidth,
      pickMarks: pickMarks, hourMarks: hourMarks, hourPhrase: hourPhrase, rainSummary: rainSummary, weekRange: weekRange,
      rangeBar: rangeBar, arcPoint: arcPoint, arcWalked: arcWalked, sunInfo: sunInfo, span: span, dayLabel: dayLabel, deg: deg,
      instant: instant, placeClock: placeClock, isoDate: isoDate, clockText: clockText, staleText: staleText, airNote: airNote,
      /** Where the page is: the selected day, whether its column has the focus, how many columns there are. */
      state: function () { return { sel: sel, focused: focused, days: shown ? shown.days.length : 0 }; }
    }
  };
})(this);
