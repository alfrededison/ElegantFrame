/*
 * Ngày này năm xưa: events, births and deaths of a day, from Wikipedia.
 *
 * Vietnamese: the wikitext of the page "22 tháng 10" (vi.wikipedia has no "on this day" API); a short page is
 * filled from the English feed and translated (translate.googleapis.com, unofficial). English: "October 22".
 * A day is fetched once and kept for good (IndexedDB). One fetched while a source failed is kept as partial and
 * fetched again behind later answers, at most every 12 hours.
 *
 * items: [{year, text, kind: 'event' | 'birth' | 'death'}]
 */
(function (root) {
  'use strict';

  var MIN_ITEMS = 10;
  // This many of each kind, those about Việt Nam first and the others spread over the centuries.
  var KEEP = { event: 25, birth: 10, death: 5 };
  var EN = root.I18n && I18n.en;
  var KEY = EN ? 'history.en.' : 'history.';
  var MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
    'November', 'December'];

  // Words that tell an item is about Việt Nam. Case matters: "thuế" is not Huế. English writes the names without marks.
  var VIET = new RegExp([
    'Việt|Vi[eệ]t ?(?:[Nn]am|Cong|Minh)|Đại Nam|Annam(?:ese)?(?![a-z])|Vạn Xuân',
    'Sài Gòn|Saigon|Hà Nội|Hanoi|Thăng Long|Hoa Lư|Gia Định|Huế|Đà Nẵng|Da Nang|Hải Phòng|Haiphong|Cần Thơ',
    'Đông Dương|Indochina|Bắc Kỳ|Tonkin|Trung Kỳ|Nam Kỳ|Cochinchina|quần đảo (?:Hoàng Sa|Trường Sa)',
    'Điện Biên Phủ|Dien Bien Phu|Khe Sanh|Tet Offensive|Bạch Đằng|Lam Sơn|Tây Sơn',
    '[Nn]hà (?:Đinh|Tiền Lê|Hậu Lê|Lê|Lý|Trần|Hồ|Mạc)(?![a-zà-ỹ]| phủ)',   // not "nhà Hồi giáo", not "nhà Mạc phủ"
    'Hồ Chí Minh|Ho Chi Minh|Nguyễn|Nguyen|Ngô Đình|Ngo Dinh|Võ Nguyên Giáp|Vo Nguyen Giap|Phạm Văn Đồng|Lê Duẩn|Bảo Đại|Bao Dai',
    'Hai Bà Trưng|Ngô Quyền|Lý Thái Tổ|Lý Thường Kiệt|Trần Hưng Đạo|Trần Quốc Tuấn|Hồ Quý Ly|Lê Lợi|Quang Trung|Phan Bội Châu|Phan Châu Trinh'
  ].join('|'));

  function newestFirst(a, b) { return b.year - a.year; }
  function isViet(i) { return VIET.test(i.text); }

  /** n of the list, evenly spread over it. */
  function evenly(list, n) {
    var out = [];
    n = Math.min(list.length, n);
    for (var k = 0; k < n; k++) out.push(list[Math.floor(k * list.length / n)]);
    return out;
  }

  /** At most KEEP[kind] items of each kind, newest first. */
  function trim(items) {
    var out = [];
    Object.keys(KEEP).forEach(function (kind) {
      var list = items.filter(function (i) { return i.kind === kind; }).sort(newestFirst);
      var viet = evenly(list.filter(isViet), KEEP[kind]);
      out = out.concat(viet, evenly(list.filter(function (i) { return !isViet(i); }), KEEP[kind] - viet.length));
    });
    return out.sort(newestFirst);
  }

  /** The list in an order whose every beginning is spread over it: the first, the middle, the quarters… */
  function spread(list) {
    var out = [], taken = {}, n = list.length;
    for (var d = 1; out.length < n; d *= 2) {
      for (var k = d === 1 ? 0 : 1; k < d; k += 2) {
        var i = Math.floor(k * n / d);
        if (!taken[i]) { taken[i] = true; out.push(list[i]); }
      }
    }
    return out;
  }

  /** The items by what is worth showing first where few fit: Việt Nam, then the world; events before people. */
  function rank(items) {
    var groups = [[], [], [], []];
    items.slice().sort(newestFirst).forEach(function (i) { groups[(isViet(i) ? 0 : 2) + (i.kind === 'event' ? 0 : 1)].push(i); });
    return groups.reduce(function (all, group) { return all.concat(spread(group)); }, []);
  }

  /** partial: a source failed while the day was fetched; load() shows it and fetches it again later. */
  function save(day, items, partial) {
    var kept = { at: Date.now(), v: 2, items: trim(items) };
    if (partial) kept.partial = true;
    Platform.kv.set(KEY + day, kept);
  }

  /** A feed's year as a number, or NaN for anything that is not one: a year is never free text. */
  function yearOf(v) {
    if (typeof v === 'string' && /^-?\d{1,4}$/.test(v)) v = Number(v);
    return typeof v === 'number' && isFinite(v) ? v : NaN;
  }

  /** The items of a stored day, or null when anything in it is not {year: number, text: string}. */
  function itemsOf(kept) {
    var items = kept && kept.items;
    if (!Array.isArray(items) || !items.length) return null;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || typeof it.year !== 'number' || !isFinite(it.year) || typeof it.text !== 'string') return null;
    }
    return items;
  }

  /** Wiki markup → plain text: [[a|b]] → b, [[a]] → a, no refs, templates, bold or italics. */
  function clean(s) {
    return s
      .replace(/<ref[^>]*\/>/g, '')
      .replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '')
      .replace(/\{\{[^{}]*\}\}/g, '')
      .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, '$1')
      .replace(/\[https?:[^\s\]]+\s([^\]]+)\]/g, '$1')
      .replace(/'{2,}/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&ndash;/g, '–').replace(/&mdash;/g, '—').replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // A family screen: leave out massacres, bombings, crashes and the like.
  var GRIM = /\b(kill|dead|death|bomb|attack|massacre|crash|shoot|shot\b|murder|terror|genocide|execut|explo|hostage|assassin|lockdown)|giết|thảm sát|khủng bố|đánh bom|tử vong|thiệt mạng|xả súng|tai nạn|nổ súng|hành quyết|ám sát|con tin/i;

  function short(t) { return t.length > 160 ? t.slice(0, 157).replace(/\s+\S*$/, '') + '…' : t; }

  function section(text, name) {
    var re = new RegExp('==\\s*' + name + '\\s*==([\\s\\S]*?)(\\n==[^=]|$)');
    var m = re.exec(text);
    return m ? m[1] : '';
  }

  /** A day page's wikitext → items; lang 'en' reads the English page's Events / Births / Deaths. */
  function parse(text, lang) {
    var out = [];
    var names = lang === 'en' ? [['Events', 'event'], ['Births', 'birth'], ['Deaths', 'death']] :
      [['Sự kiện', 'event'], ['Sinh', 'birth'], ['Mất', 'death']];
    names.forEach(function (s) {
      section(text, s[0]).split('\n').forEach(function (line) {
        var m = /^\*+\s*\[\[(\d{1,4})\]\]\s*(?:[–—-]|&ndash;|&mdash;)\s*(.+)$/.exec(line.trim());
        if (!m) return;
        var t = clean(m[2]);
        if (t.length >= 12 && !GRIM.test(t)) out.push({ year: Number(m[1]), text: short(t), kind: s[1] });
      });
    });
    return out;
  }

  /** Translate many short texts in one call; cb(translations, true), or cb(the originals, false) on failure. */
  function translate(texts, cb) {
    if (!texts.length) return cb([], true);
    var url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=vi&dt=t&q=' +
      encodeURIComponent(texts.join('\n'));
    Platform.getJSON(url, function (err, data) {
      if (err || !data || !Array.isArray(data[0])) return cb(texts, false);
      var joined = data[0].map(function (seg) { return seg && typeof seg[0] === 'string' ? seg[0] : ''; }).join('');
      var lines = joined.split('\n').map(function (l) { return l.trim(); });
      // One line back for each line sent, none of them blank: anything else is not a translation of these texts.
      if (lines.length !== texts.length || lines.some(function (l) { return !l; })) return cb(texts, false);
      cb(lines, true);
    }, 15000);
  }

  /** cb(items, complete): complete is false when the feed did not answer or its events could not be translated. */
  function fromEnglish(date, cb) {
    var mm = ('0' + (date.getMonth() + 1)).slice(-2), dd = ('0' + date.getDate()).slice(-2);
    Platform.getJSON('https://en.wikipedia.org/api/rest_v1/feed/onthisday/selected/' + mm + '/' + dd, function (err, data) {
      var fed = !err && !!data && Array.isArray(data.selected);
      // One line per text: translate() sends a line per event and counts the lines that come back.
      var ev = (fed ? data.selected : []).filter(function (e) {
        return !!e && typeof e.text === 'string' && /\S/.test(e.text) && !isNaN(yearOf(e.year)) && !GRIM.test(e.text);
      }).slice(0, 12).map(function (e) { return { year: yearOf(e.year), text: e.text.replace(/\s+/g, ' ').trim() }; });
      translate(ev.map(function (e) { return e.text; }), function (vi, translated) {
        cb(ev.map(function (e, i) { return { year: e.year, text: short(vi[i] || e.text), kind: 'event' }; })
          .filter(function (e) { return !GRIM.test(e.text); }), fed && translated);
      });
    }, 15000);
  }

  function dayKey(date) { return (date.getMonth() + 1) + '-' + date.getDate(); }

  var waiting = {};   // day → callbacks of the load under way (a day on its way is asked for once, not once per caller)
  var RETRY = 12 * 3600000;
  var tried = {};     // day → when it was last fetched in this run of the app (a partial day waits RETRY before the next)

  /** A day kept before trim() put Việt Nam first (no v), with a full kind: items about Việt Nam may have been left out. */
  function trimmedOldWay(kept) {
    return !kept.v && Object.keys(KEEP).some(function (kind) {
      return kept.items.filter(function (i) { return i.kind === kind; }).length >= KEEP[kind];
    });
  }

  /** cb(items) from the store, else fetched. A partial day is answered at once and fetched again behind that. */
  function load(date, cb) {
    var day = dayKey(date);
    if (waiting[day]) { waiting[day].push(cb); return; }
    waiting[day] = [cb];
    function answer(items) {
      var list = waiting[day];
      delete waiting[day];
      list.forEach(function (f) {
        // One caller's error must not cost the others their answer; it is still reported.
        try { f(items); } catch (e) { setTimeout(function () { throw e; }, 0); }
      });
    }
    Platform.kv.get(KEY + day, function (kept) {
      var have = itemsOf(kept), now = Date.now();
      if (have) {
        answer(have);
        // The clock of a TV can jump back when it gets the network's time: a mark in the future does not count.
        if (!(kept.partial || trimmedOldWay(kept)) || (tried[day] <= now && now - tried[day] < RETRY)) return;
        tried[day] = now;
        return fetchDay(date, function (items, complete) { if (complete && items.length) save(day, items); });
      }
      tried[day] = now;
      fetchDay(date, function (items, complete) {
        if (items.length) save(day, items, !complete);
        answer(items);
      });
    });
  }

  /** cb(items) when the TV already holds the day, cb(null) when it would have to be fetched. Never the network. */
  function cached(date, cb) {
    Platform.kv.get(KEY + dayKey(date), function (c) { cb(itemsOf(c)); });
  }

  /** cb(items, complete): complete when every source that was asked answered. */
  function fetchDay(date, cb) {
    var page = EN ? MONTHS_EN[date.getMonth()] + '_' + date.getDate() : date.getDate() + '_tháng_' + (date.getMonth() + 1);
    var url = 'https://' + (EN ? 'en' : 'vi') + '.wikipedia.org/w/api.php?action=parse&prop=wikitext&format=json&formatversion=2&origin=*&page=' +
      encodeURIComponent(page);
    Platform.getJSON(url, function (err, data) {
      var read = !err && !!data && !!data.parse;
      var items = read ? parse(String(data.parse.wikitext || ''), EN ? 'en' : 'vi') : [];
      function done(all, complete) { cb(trim(all), complete); }
      if (EN) return done(items, read);
      if (items.filter(function (i) { return i.kind === 'event'; }).length >= MIN_ITEMS) return done(items, true);
      fromEnglish(date, function (en, enComplete) {
        // Skip English events whose year the Vietnamese page already covers.
        var years = {};
        items.forEach(function (i) { if (i.kind === 'event') years[i.year] = true; });
        done(items.concat(en.filter(function (e) { return !years[e.year]; })), read && enComplete);
      });
    }, 15000);
  }

  /** Fetch a day ahead of time (the coming week), quietly. */
  function prefetch(date) { load(date, function () {}); }

  var WEEK_GAP = 5000;

  function whenIdle(fn) {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(function () { fn(); }, { timeout: 3000 });
    else fn();
  }

  /** Fetches the coming week, one day every 5 s, once per calendar day. Returns true when it started. */
  function prefetchWeek(now) {
    now = now || new Date();
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    var today = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
    if (Platform.store.get('calPrefetched', '') === today) return false;
    Platform.store.set('calPrefetched', today);
    for (var d = 1; d <= 7; d++) {
      (function (date) {
        setTimeout(function () { whenIdle(function () { prefetch(date); }); }, d * WEEK_GAP);
      })(new Date(now.getFullYear(), now.getMonth(), now.getDate() + d));
    }
    return true;
  }

  root.History = { load: load, cached: cached, prefetch: prefetch, prefetchWeek: prefetchWeek, parse: parse, rank: rank,
    translate: translate, GRIM: GRIM };
})(this);
