/*
 * Trang Lịch vạn niên: một tháng dương lịch có ngày âm từng ô, chi tiết ngày đang chọn, và màn "Xem ngày".
 * Giao diện ở css/calendar.css. onExit('right') = về thanh tab của Trang chủ.
 *
 * Giao diện tiếng Anh giữ nguyên can chi và tên sao; các lời bàn theo sách Việt chỉ có ở tiếng Việt.
 */
(function (root) {
  'use strict';

  var DOW = I18n.en ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] : ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
  var TERMS_EN = { 'Xuân phân': 'Spring Equinox', 'Thanh minh': 'Clear and Bright', 'Cốc vũ': 'Grain Rain', 'Lập hạ': 'Start of Summer',
    'Tiểu mãn': 'Grain Buds', 'Mang chủng': 'Grain in Ear', 'Hạ chí': 'Summer Solstice', 'Tiểu thử': 'Minor Heat',
    'Đại thử': 'Major Heat', 'Lập thu': 'Start of Autumn', 'Xử thử': 'End of Heat', 'Bạch lộ': 'White Dew',
    'Thu phân': 'Autumn Equinox', 'Hàn lộ': 'Cold Dew', 'Sương giáng': 'Frost Descent', 'Lập đông': 'Start of Winter',
    'Tiểu tuyết': 'Minor Snow', 'Đại tuyết': 'Major Snow', 'Đông chí': 'Winter Solstice', 'Tiểu hàn': 'Minor Cold',
    'Đại hàn': 'Major Cold', 'Lập xuân': 'Start of Spring', 'Vũ thủy': 'Rain Water', 'Kinh trập': 'Awakening of Insects' };

  /** The solar term of a day: "Sương giáng", or "Frost Descent (Sương giáng)" in English. */
  function term(jd) {
    var t = Lunar.solarTerm(jd);
    return I18n.en ? TERMS_EN[t] + ' (' + t + ')' : t;
  }

  // sel: the selected day · active: the page has the keys · carried: see key() · source: the options of mount()
  var el = null, sel = null, active = false, carried = false, source = {}, monthEvents = {}, opts = {};
  var shownToday = 0;   // Julian day that was "today" at the last render

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
  }

  // One entry stands for CH± and red / green, or the row would not fit the month's column.
  function monthKeys() {
    return [{ key: 'ok', cap: 'OK', text: T('Xem ngày') }, { key: 'ch', cap: 'CH±', text: T('Đổi tháng') },
      { key: 'yellow', text: T('Hôm nay') }, { key: 'blue', text: T('Chủ đề') }, { key: 'back', cap: 'Back', text: T('Trang chủ') }];
  }
  /** paged: "Ngày này năm xưa" has more than one page. */
  function dayKeys(paged) {
    return [{ key: 'arrows', cap: '◀ ▶', text: T('Ngày trước / sau') }].concat(paged ? [{ key: 'pages', cap: '▲ ▼', text: T('Sự kiện khác') }] : [],
      [{ key: 'blue', text: T('Chủ đề') }, { key: 'back', cap: 'Back', text: T('Quay lại lịch') }]);
  }

  function build(host) {
    el = document.createElement('div');
    el.id = 'calendar';
    el.innerHTML =
      '<div id="calDay"></div>' +
      '<div id="calMonth">' +
      '  <div id="calHead"><span id="calTitle"></span></div>' +
      '  <div id="calDow">' + DOW.map(function (d, i) { return '<span' + (i >= 5 ? ' class="we"' : '') + '>' + d + '</span>'; }).join('') + '</div>' +
      '  <div id="calGrid"></div>' +
      '  <div id="calEvents"></div>' +
      '</div>' +
      '<div id="calKeys">' + Core.legend(monthKeys()) + '</div>';
    host.appendChild(el);
  }

  function jdOf(d) { return Lunar.jdFromDate(d.getDate(), d.getMonth() + 1, d.getFullYear()); }

  /** Holidays, Rằm/Mùng 1 and birthdays in the month shown: a list per Julian day, the birthday first. */
  function loadMonthEvents(y, m) {
    monthEvents = {};
    var first = new Date(y, m - 1, 1);
    Events.upcoming(first, { horizon: 42, birthdays: opts.birthdays || [] }).forEach(function (e) {
      if (e.solar[1] === m && e.solar[2] === y) (monthEvents[e.jd] || (monthEvents[e.jd] = [])).push(e);
    });
  }

  function render() {
    var y = sel.getFullYear(), m = sel.getMonth() + 1;
    if (render.month !== y * 12 + m) { render.month = y * 12 + m; loadMonthEvents(y, m); }
    var today = shownToday = jdOf(new Date()), selJd = jdOf(sel);
    $('calTitle').textContent = I18n.monthYear(m, y);

    // Grid: Monday first, six weeks.
    var first = new Date(y, m - 1, 1);
    var lead = (first.getDay() + 6) % 7;
    var startJd = jdOf(first) - lead;
    var html = '';
    for (var i = 0; i < 42; i++) {
      var jd = startJd + i;
      var s = Lunar.jdToDate(jd), l = Lunar.fromSolar(s[0], s[1], s[2]);
      var cls = 'cell';
      if (s[1] !== m) cls += ' out';
      if (i % 7 >= 5) cls += ' we';
      if (jd === today) cls += ' today';
      if (jd === selJd) cls += ' sel';
      var ev = monthEvents[jd];
      if (ev) cls += ' ev ' + ev[0].kind;
      var lunarText = l.day === 1 ? '1/' + l.month + (l.leap ? (I18n.en ? 'L' : 'n') : '') : (l.day === 15 && !I18n.en ? 'Rằm' : String(l.day));
      html += '<div class="' + cls + '"><b>' + s[0] + '</b><i>' + lunarText + '</i>' + (ev ? '<u></u>' : '') + '</div>';
    }
    $('calGrid').innerHTML = html;

    var list = [];
    Object.keys(monthEvents).sort(function (a, b) { return a - b; }).forEach(function (k) { list = list.concat(monthEvents[k]); });
    $('calEvents').innerHTML = list.map(function (e) {
      return '<span class="' + e.kind + (e.jd === selJd ? ' on' : '') + '"><b>' + e.solar[0] + '/' + e.solar[1] + '</b> ' + esc(Events.label(e)) + '</span>';
    }).join('');

    renderDay(selJd);
    if (detailOpen()) renderDetail();
    fitEvents($('calEvents'));   // after everything is written: one layout then serves the whole page
    fillHistory();
  }

  /** Chips that would be cut off give way to one "+N nữa". Measured: what fits depends on names and language. */
  function fitEvents(box) {
    var kids = box.children, bottom = box.getBoundingClientRect().bottom + 0.5;
    if (!kids.length || kids[kids.length - 1].getBoundingClientRect().bottom <= bottom) return;
    var more = document.createElement('span'), left = 0, lit = false;
    box.appendChild(more);
    do {
      var last = kids[kids.length - 2];
      lit = lit || /(^| )on( |$)/.test(last.className);
      box.removeChild(last);
      left++;
      more.className = 'more' + (lit ? ' on' : '');
      more.textContent = T('+{0} nữa', left);
    } while (kids.length > 1 && more.getBoundingClientRect().bottom > bottom);
  }

  function renderDay(jd) {
    var s = Lunar.jdToDate(jd), l = Lunar.fromSolar(s[0], s[1], s[2]);
    var d = new Date(s[2], s[1] - 1, s[0]);
    var star = Lunar.dayStar(l);
    var len = Lunar.monthLength(l);
    var ev = monthEvents[jd];
    var hours = Lunar.luckyHours(jd).map(function (h) { return '<span><b>' + h.name + '</b> ' + h.hours + '</span>'; }).join('');
    var diff = jd - jdOf(new Date());
    var rel = diff === 0 ? T('Hôm nay') : diff === 1 ? T('Ngày mai') : diff === -1 ? T('Hôm qua') : diff > 0 ? T('Sau {0} ngày', diff) :
      T('{0} ngày trước', -diff);
    var lunarMonth = I18n.en ? T('Tháng âm {0}', l.month) + (l.leap ? ' (leap)' : '') + ', ' + T('{0} ngày', len) :
      'Tháng ' + Lunar.MONTH_NAMES[l.month - 1] + (l.leap ? ' nhuận' : '') + ' (' + (len === 30 ? 'đủ' : 'thiếu') + ')';
    $('calDay').innerHTML =
      '<div class="cdRel">' + rel + '</div>' +
      '<div class="cdSolar"><span class="cdNum">' + s[0] + '</span><span class="cdWhen">' + I18n.weekday(d) +
      '<br>' + (I18n.en ? I18n.monthName(s[1]) + ' ' + s[2] : 'Tháng ' + s[1] + ', ' + s[2]) + '</span></div>' +
      '<div class="cdLunar"><span class="cdNum">' + l.day + '</span><span class="cdWhen">' + lunarMonth +
      '<br>' + T('Năm {0}', I18n.yearName(l.year)) + '</span></div>' +
      '<div class="cdCanChi">' + T('Ngày <b>{0}</b> · Tháng <b>{1}</b> · Năm <b>{2}</b>', Lunar.dayName(jd), Lunar.monthName(l.month, l.year),
        Lunar.yearName(l.year)) + '</div>' +
      '<div class="cdStar ' + (star.good ? 'good' : 'bad') + '">' + (star.good ? T('Ngày hoàng đạo') : T('Ngày hắc đạo')) +
      ' · ' + star.name + '</div>' +
      '<div class="cdTerm">' + T('Tiết <b>{0}</b>', term(jd)) + '</div>' +
      (I18n.en ? '<div class="cdOk">' + T('OK  ·  xem đầy đủ ngày này') + '</div>' : almanacLine(s)) +
      '<div class="cdHead">' + T('Giờ hoàng đạo') + '</div><div class="cdHours">' + hours + '</div>' +
      (ev ? '<div class="cdEvent">' + ev.map(function (e) { return '<span>' + esc(Events.label(e)) + '</span>'; }).join('<i>·</i>') + '</div>' : '') +
      '<div class="cdHead">' + T('Ngày này năm xưa') + '<span id="cdMore"></span></div><div id="cdHistory"></div>';
  }

  function almanacLine(s) {
    var a = Almanac.day(s[0], s[1], s[2]);
    return '<div class="cdAlm">Trực <b class="' + (a.truc.good ? 'g' : 'x') + '">' + a.truc.name + '</b> · Sao <b class="' +
      (a.tu.good ? 'g' : 'x') + '">' + a.tu.name + '</b> · ' + a.napAm + '</div>' +
      (a.warnings.length ? '<div class="cdWarn">' + esc(a.warnings[0].split(':')[0]) + '</div>' : '') +
      '<div class="cdOk">' + T('OK  ·  xem đầy đủ ngày này') + '</div>';
  }

  // ---- "Xem ngày": everything about one day ---------------------------------------------------

  var detail = null;

  function openDetail() {
    if (!detail) {
      detail = document.createElement('div');
      detail.id = 'calDetail';
      el.appendChild(detail);
    }
    detail.classList.remove('hidden');
    el.classList.add('day');
    renderDetail();
    fillHistory(true);
  }

  function closeDetail() {
    if (detail) detail.classList.add('hidden');
    if (el) el.classList.remove('day');
  }

  function detailOpen() { return !!detail && !detail.classList.contains('hidden'); }

  /** What the day is, after its lunar date: "· Sinh nhật Mẹ · Tết Nguyên Đán"; '' on a plain day. */
  function eventNames(list) {
    return (list || []).map(function (e) { return '<i>·</i><em>' + esc(Events.label(e)) + '</em>'; }).join('');
  }

  /** Everything but the history, which fillHistory() writes. */
  function renderDetail() {
    pages = [0, 0];
    page = 0;
    var d = sel, s = [d.getDate(), d.getMonth() + 1, d.getFullYear()];
    var jd = jdOf(d), l = Lunar.fromSolar(s[0], s[1], s[2]);
    var a = Almanac.day(s[0], s[1], s[2]), star = Lunar.dayStar(l);
    function row(label, value, cls) { return '<div class="dRow"><span>' + label + '</span><b' + (cls ? ' class="' + cls + '"' : '') + '>' + value + '</b></div>'; }
    function good(x) { return x ? 'g' : 'x'; }
    var hours = Lunar.luckyHours(jd).map(function (h) { return '<i><b>' + h.name + '</b> ' + h.hours + '</i>'; }).join('');
    var ltp = a.lyThuanPhong.map(function (h) {
      return '<div class="dRow"><span>' + h.hours + '</span><b class="' + good(h.good) + '">' + h.name + '</b></div>';
    }).join('');
    var ev = monthEvents[jd];
    if (I18n.en) {   // the parts that read in English; the Vietnamese almanac's advice stays in the Vietnamese screen
      detail.innerHTML =
        '<div class="dHead"><div class="dTitle">' + I18n.weekday(d) + ', ' + I18n.monthName(s[1]) + ' ' + s[0] + ', ' + s[2] + '</div>' +
        '<div class="dSub"><span>' + I18n.lunarShort(l) + ', ' + T('năm {0}', I18n.yearName(l.year)) + '</span>' + eventNames(ev) + '</div>' +
        '<div class="dBadges"><span class="' + good(star.good) + '">' + (star.good ? T('Ngày hoàng đạo') : T('Ngày hắc đạo')) + ' · ' + star.name + '</span></div></div>' +
        '<div class="dCol"><h3>' + T('Ngày') + '</h3>' +
        row(T('Can chi'), T('Ngày {0} · Tháng {1}', Lunar.dayName(jd), Lunar.monthName(l.month, l.year))) +
        row(T('Năm'), I18n.yearName(l.year)) + row(T('Tiết khí'), term(jd)) + '</div>' +
        '<div class="dCol"><h3>' + T('Giờ hoàng đạo') + '</h3><div class="dHours">' + hours + '</div></div>' +
        '<div class="dCol"><h3>' + T('Ngày này năm xưa') + '<span id="dPage"></span></h3><div id="dHistory"><p class="dim">' + T('Đang tải…') + '</p></div></div>' +
        '<div id="dKeys" class="dHint">' + Core.legend(dayKeys()) + '</div>';
      return;
    }
    detail.innerHTML =
      '<div class="dHead"><div class="dTitle">' + I18n.weekday(d) + ', ' + s[0] + ' tháng ' + s[1] + ', ' + s[2] + '</div>' +
      '<div class="dSub"><span>' + Lunar.format(l) + ' năm ' + Lunar.yearName(l.year) + '</span>' + eventNames(ev) + '</div>' +
      '<div class="dBadges"><span class="' + good(star.good) + '">' + (star.good ? 'Ngày hoàng đạo' : 'Ngày hắc đạo') + ' · ' + star.name + '</span>' +
      '<span class="' + good(a.relation.good) + '">' + a.relation.text + ' · ' + a.relation.name + '</span>' +
      (a.warnings.length ? '<span class="x">' + esc(a.warnings[0].split(':')[0]) + '</span>' : '') + '</div></div>' +
      '<div class="dCol">' +
      '<h3>Ngày</h3>' +
      row('Can chi', 'Ngày ' + Lunar.dayName(jd) + ' · Tháng ' + Lunar.monthName(l.month, l.year)) +
      row('Năm', Lunar.yearName(l.year)) +
      row('Nạp âm', a.napAm) +
      row('Tiết khí', Lunar.solarTerm(jd)) +
      row('Trực', a.truc.name + (a.truc.good ? ' (tốt)' : ' (xấu)'), good(a.truc.good)) +
      '<p>' + a.truc.advice + '</p>' +
      row('Nhị thập bát tú', 'Sao ' + a.tu.name + ' · ' + a.tu.element + ' · ' + a.tu.animal, good(a.tu.good)) +
      row('Tuổi xung', 'Ngày: tuổi ' + a.xung.day + ' · Tháng: tuổi ' + a.xung.month) +
      '</div>' +
      '<div class="dCol">' +
      '<h3>Giờ hoàng đạo</h3><div class="dHours">' + hours + '</div>' +
      '<h3>Giờ xuất hành Lý Thuần Phong</h3>' + ltp +
      '<h3>Hướng xuất hành</h3>' +
      row('Hỷ thần (vui vẻ)', a.huong.hyThan, 'g') + row('Tài thần (tiền bạc)', a.huong.taiThan, 'g') +
      (a.huong.hacThan ? row('Hạc thần (nên tránh)', a.huong.hacThan, 'x') : row('Hạc thần', 'lên trời, không phải tránh')) +
      '</div>' +
      '<div class="dCol">' +
      (a.warnings.length ? '<h3>Lưu ý</h3>' + a.warnings.map(function (w) { return '<p class="warn">' + esc(w) + '</p>'; }).join('') : '') +
      '<h3>Bành Tổ bách kỵ</h3>' + a.banhTo.map(function (b) { return '<p>' + esc(b) + '</p>'; }).join('') +
      '<h3>Ngày này năm xưa<span id="dPage"></span></h3><div id="dHistory"><p class="dim">Đang tải…</p></div>' +
      '</div>' +
      '<div id="dKeys" class="dHint">' + Core.legend(dayKeys()) + '</div>';
  }

  // ---- "Ngày này năm xưa": in the left column, and in "Xem ngày" while it is open ----------------

  var historyTimer = null;
  var HISTORY_REST = 400;   // ms the cursor rests on a day before its history is asked of the network

  /** now: ask at once. Otherwise what the TV holds shows at once, and the network waits until the cursor rests. */
  function fillHistory(now) {
    var d = sel, want = jdOf(d), shown = false;
    function show(items) {
      if (shown || jdOf(sel) !== want) return;
      shown = true;
      writeHistory(items);
    }
    function ask() { History.load(d, show); }   // asked for a day already shown too: load() renews a partial one
    clearTimeout(historyTimer);
    if (now) return ask();
    History.cached(d, function (items) {
      if (items) show(items);
      else if (!shown && jdOf(sel) === want) writeHistory(null);
    });
    if (active) historyTimer = setTimeout(ask, HISTORY_REST);   // nobody is looking: no request
  }

  function historyItem(it) {
    return '<div class="hItem"><b>' + esc(it.year) + '</b><span>' + (it.kind === 'birth' ? T('Sinh: ') : it.kind === 'death' ? T('Mất: ') : '') +
      esc(it.text) + '</span></div>';
  }

  /** items: null while they are on their way. */
  function writeHistory(items) {
    var column = $('cdHistory'), whole = detailOpen() ? $('dHistory') : null;
    if (items && items.length) {
      fillColumn(column, items);
      if (whole) fillPages(whole, items);
      return;
    }
    var note = '<p class="dim">' + (items ? T('Chưa có dữ liệu cho ngày này.') : T('Đang tải…')) + '</p>';
    column.innerHTML = note;
    if (whole) whole.innerHTML = note;
  }

  function heightOf(node) { return node.getBoundingClientRect().height; }

  /** From the top of the list to the bottom of its column. */
  function roomOf(box) { return box.parentNode.getBoundingClientRect().bottom - box.getBoundingClientRect().top; }

  var COLUMN_TRY = 8;   // of this many best items the left column takes those that fit

  /**
   * The left column: the items most worth showing (History.rank) that fit whole, by year, and "+N mục nữa" beside the
   * title. One that is too long for the room left makes way for the next; the very first always shows.
   */
  function fillColumn(box, items) {
    var best = History.rank(items).slice(0, COLUMN_TRY);
    var byYear = best.slice().sort(function (a, b) { return b.year - a.year; });
    box.innerHTML = byYear.map(historyItem).join('');
    var nodes = Array.prototype.slice.call(box.children), heights = nodes.map(heightOf);
    var room = roomOf(box), used = 0, shown = 0;
    best.forEach(function (it) {
      var at = byYear.indexOf(it);
      if (shown && used + heights[at] > room) return box.removeChild(nodes[at]);
      used += heights[at];
      shown++;
    });
    $('cdMore').textContent = shown < items.length ? T('+{0} mục nữa', items.length - shown) : '';
  }

  // "Xem ngày" has them all, a page at a time. pages: the first item of each page, then the number of items.
  var pages = [0, 0], page = 0;

  function fillPages(box, items) {
    box.innerHTML = items.map(historyItem).join('');
    var room = roomOf(box), used = 0;
    pages = [0];
    Array.prototype.map.call(box.children, heightOf).forEach(function (h, i) {
      if (used > 0 && used + h > room) { pages.push(i); used = 0; }
      used += h;
    });
    pages.push(items.length);
    showPage(0);
    if (pages.length > 2) $('dKeys').innerHTML = Core.legend(dayKeys(true));
  }

  function showPage(n) {
    page = n;
    var from = pages[n], to = pages[n + 1];
    Array.prototype.forEach.call($('dHistory').children, function (node, i) {
      if (i >= from && i < to) node.classList.remove('hidden');
      else node.classList.add('hidden');
    });
    $('dPage').textContent = pages.length > 2 ? T('Trang {0}/{1}', n + 1, pages.length - 1) : '';
  }

  function turnPage(step) {
    if (page + step >= 0 && page + step < pages.length - 1) showPage(page + step);
  }

  function move(days) {
    sel = new Date(sel.getFullYear(), sel.getMonth(), sel.getDate() + days);
    render();
  }

  function shiftMonth(n) {
    var day = sel.getDate();
    var target = new Date(sel.getFullYear(), sel.getMonth() + n, 1);
    var last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    sel = new Date(target.getFullYear(), target.getMonth(), Math.min(day, last));
    render();
  }

  /** The birthdays as they are now (the phone setup can change them), and the month's events worked out again. */
  function readBirthdays() {
    var list = typeof source.birthdays === 'function' ? source.birthdays() : source.birthdays;
    opts = { birthdays: list || [] };
    render.month = 0;
  }

  function showToday() {
    sel = new Date();
    readBirthdays();
    render();
  }

  function mount(host, options) {
    if (el) return;
    source = options || {};
    build(host);
    // The page is off screen at boot: its first picture waits for idle time (enter() draws it anyway).
    var first = function () { if (!sel) showToday(); };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(first, { timeout: 2000 });
    else setTimeout(first, 1);
  }

  function enter() {
    if (!el) return;
    active = true;            // before anything is drawn: if drawing fails, Back must still lead home
    closeDetail();
    showToday();
    carried = true;
  }

  function leave() {
    active = false;
    clearTimeout(historyTimer);
    closeDetail();
  }

  /** Midnight passed while the page stayed mounted: the today ring and "Hôm nay" move on. */
  function refresh() {
    if (!el || !sel || jdOf(new Date()) === shownToday) return;
    if (!active) sel = new Date();   // nobody is looking: stay ready on today
    render();
  }

  var KEYS = { left: 1, right: 1, up: 1, down: 1, ok: 1, back: 1, chup: 1, chdown: 1, red: 1, green: 1, yellow: 1 };

  function key(k, phase) {
    if (!active || KEYS[k] !== 1 || (phase !== 'down' && phase !== 'repeat')) return false;
    if (phase === 'repeat') {
      // carried: the key that opened the page is still held. OK, Back and "today" act once per press.
      if (carried || k === 'ok' || k === 'back' || k === 'yellow') return true;
    } else carried = false;
    if (detailOpen()) {
      if (k === 'left') move(-1);
      else if (k === 'right') move(1);
      else if (k === 'up') turnPage(-1);
      else if (k === 'down') turnPage(1);
      else if (k === 'back' || k === 'ok') closeDetail();
      return true;   // CH±, red, green and yellow belong to the month underneath: they rest while a day is open
    }
    if (k === 'ok') openDetail();
    else if (k === 'left') move(-1);
    else if (k === 'right') move(1);
    else if (k === 'up') move(-7);
    else if (k === 'down') move(7);
    else if (k === 'chup' || k === 'red') shiftMonth(-1);
    else if (k === 'chdown' || k === 'green') shiftMonth(1);
    else if (k === 'yellow') { sel = new Date(); render(); }
    else if (k === 'back' && source.onExit) source.onExit('right');   // at month level: the tabs of Trang chủ
    return true;
  }

  root.Calendar = { mount: mount, enter: enter, leave: leave, refresh: refresh, key: key };
})(this);
