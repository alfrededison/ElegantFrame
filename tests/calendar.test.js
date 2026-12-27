'use strict';
// Lịch vạn niên as a page: the key contract (what it handles, what it leaves to the home screen), Back, the month
// keys, enter / leave / refresh, and how "Xem ngày" asks for its history. The real Lunar, Events and Almanac run
// under it, on a small stand-in for the DOM: elements keep their innerHTML as text and are found by id. Only
// #calEvents is laid out (its chips become child elements with a place), for the "+N nữa" chip of a full month, and
// the two lists of "Ngày này năm xưa" (their items get a height), for what fits in the column and on a page.
// The key legends are the real Core.legend's.
const test = require('node:test');
const assert = require('node:assert/strict');

const Lunar = require('../app/js/lunar.js');
const Events = require('../app/js/events.js');
const { History: RealHistory } = require('../app/js/history.js');
const RealI18n = require('../app/js/i18n.js');   // in Node there is no TV language: this one is English

/** The real Core.legend. core.js reads CONFIG, Platform.store and T as it loads; none matters to a legend. */
function realLegend() {
  global.CONFIG = { defaults: {} };
  global.Platform = { store: { get: (key, fallback) => fallback, set() {} } };
  global.T = (text) => text;
  const legend = require('../app/js/core.js').Core.legend;
  delete global.CONFIG;
  delete global.Platform;
  delete global.T;
  return legend;
}
const legend = realLegend();

/** What a legend in this markup says, key by key: [['OK', 'Xem ngày'], ['yellow', 'Hôm nay'], …]. */
function keysIn(html) {
  const row = /<div class="legend">(.*?)<\/div>/.exec(html);
  return [...(row ? row[1] : '').matchAll(/<span class="lg(?: lg(\w+))?">(?:<i><\/i>|<b class="lgCap">([^<]*)<\/b>)([^<]*)<\/span>/g)]
    .map((m) => [m[1] ? m[1].toLowerCase() : m[2], m[3]]);
}

function fakeDocument() {
  const byId = {};
  const text = (node) => node.textContent || node.html.replace(/<[^>]+>/g, '');
  /** Where a chip of #calEvents lands, as calendar.css lays them: rows 1012px wide, 44px high, 54px apart. */
  function chipRect(box, chip) {
    let x = 0, row = 0;
    for (const c of box.children) {
      const w = Math.min(1002, 32 + 13 * text(c).length) + 10;
      if (x > 0 && x + w > 1012) { row++; x = 0; }
      if (c === chip) break;
      x += w;
    }
    return { top: row * 54, bottom: row * 54 + 44 };
  }
  // The room under each list's title, and an item's height: 31px a line of 45 characters, and 18px around them.
  const ROOM = { calDay: 256, calDetail: 500 };
  const LISTS = { cdHistory: 1, dHistory: 1 };
  const itemHeight = (node) => (/^<b>/.test(node.html) ? 18 + 31 * Math.ceil(/<span>(.*)<\/span>/.exec(node.html)[1].length / 45) : 38);
  function element() {
    const classes = new Set();
    const node = {
      id: '', textContent: '', parentNode: null, children: [], html: '',
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
      appendChild(child) { child.parentNode = node; node.children.push(child); if (child.id) byId[child.id] = child; return child; },
      removeChild(child) { node.children.splice(node.children.indexOf(child), 1); return child; },
      getBoundingClientRect: () => (node.id === 'calEvents' ? { top: 0, bottom: 152 } :
        node.parentNode && node.parentNode.id === 'calEvents' ? chipRect(node.parentNode, node) :
          node.parentNode && LISTS[node.parentNode.id] ? { height: itemHeight(node) } : { top: 0, bottom: ROOM[node.id] || 0 })
    };
    Object.defineProperty(node, 'lastChild', { get: () => node.children[node.children.length - 1] || null });
    Object.defineProperty(node, 'innerHTML', {
      get: () => node.html,
      set(html) {   // every id="…" in the markup becomes a fresh element, as a real parser would make
        node.html = html;
        for (const m of html.matchAll(/ id="(\w+)"/g)) { const e = element(); e.id = m[1]; e.parentNode = node; byId[m[1]] = e; }
        if (LISTS[node.id]) {
          node.children = [...html.matchAll(/<(div|p) class="[^"]*">(.*?)<\/\1>/g)].map((m) => {
            const e = element();
            e.html = m[2]; e.parentNode = node;
            return e;
          });
        }
        if (node.id !== 'calEvents') return;
        node.children = [];
        for (const m of html.matchAll(/<span class="([^"]*)">(.*?)<\/span>/g)) {
          const e = element();
          e.className = m[1]; e.html = m[2]; e.parentNode = node;
          node.children.push(e);
        }
      }
    });
    return node;
  }
  return { createElement: element, getElementById: (id) => byId[id] || null };
}

/** A calendar on a fake page, with the clock stopped at `today` (local noon unless a time is given). */
function boot(t, today, o) {
  o = o || {};
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: today.getTime() });
  const calls = { load: [], cached: [], exit: [] };
  const stored = o.stored || {};   // 'M-D' → items the TV already holds
  const day = (d) => (d.getMonth() + 1) + '-' + d.getDate();
  global.document = fakeDocument();
  global.Lunar = Lunar;
  global.Events = Events;
  global.Almanac = require('../app/js/almanac.js');
  global.I18n = o.en ? RealI18n : Object.assign({}, RealI18n, {
    en: false, lang: 'vi',
    weekday: (d) => ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'][d.getDay()],
    monthYear: (m, y) => 'Tháng ' + m + ' · ' + y, yearName: (y) => Lunar.yearName(y)
  });
  global.T = function (text) { const a = arguments; return text.replace(/\{(\d)\}/g, (m, i) => a[+i + 1]); };
  global.Core = { legend };
  global.History = {
    load(d, cb) { calls.load.push(day(d)); cb(stored[day(d)] || []); },
    cached(d, cb) { calls.cached.push(day(d)); cb(stored[day(d)] || null); },
    rank: RealHistory.rank
  };
  delete require.cache[require.resolve('../app/js/calendar.js')];
  const { Calendar } = require('../app/js/calendar.js');
  const host = global.document.createElement('section');
  const options = { birthdays: o.birthdays === undefined ? [] : o.birthdays, onExit: (dir) => calls.exit.push(dir) };
  Calendar.mount(host, options);
  const $ = (id) => global.document.getElementById(id);
  /** What a list of "Ngày này năm xưa" ends up showing. */
  const listed = (id) => $(id).children.filter((c) => !c.classList.contains('hidden')).map((c) => c.textContent || c.html);
  const view = {
    /** The selected day of the month, read off the grid. */
    sel: () => Number(/class="cell[^"]* sel[^"]*"><b>(\d+)<\/b>/.exec($('calGrid').innerHTML)[1]),
    today: () => { const m = /class="cell[^"]* today[^"]*"><b>(\d+)<\/b>/.exec($('calGrid').innerHTML); return m ? Number(m[1]) : null; },
    title: () => $('calTitle').textContent,
    day: () => $('calDay').innerHTML,
    detail: () => { const d = $('calDetail'); return !!d && !d.classList.contains('hidden'); },
    detailTitle: () => /class="dTitle">([^<]+)</.exec($('calDetail').innerHTML)[1],
    /** "Ngày này năm xưa" of the left column; '' until the TV has been asked for the day. */
    dayHistory: () => listed('cdHistory').join('\n'),
    /** The same in "Xem ngày": the placeholder drawn with the day until the items (or "no data") are written. */
    history: () => listed('dHistory').join('\n') || /id="dHistory">(.*?)<\/div>/.exec($('calDetail').innerHTML)[1],
    /** The chips under the grid as they end up: [{text, cls, bottom}]. */
    chips: () => $('calEvents').children.map((c) => ({ text: c.textContent || c.html.replace(/<[^>]+>/g, ''), cls: c.className, bottom: c.getBoundingClientRect().bottom })),
    /** Every event of the month, as render() wrote them before fitting. */
    events: () => ($('calEvents').innerHTML.match(/<span /g) || []).length,
    /** The legend of the month page, and of the open day: see keysIn(). */
    keys: () => keysIn(host.children[0].innerHTML),
    dayKeys: () => keysIn($('dKeys').innerHTML || $('calDetail').innerHTML),
    /** The years listed in the left column and on the open page of "Xem ngày", and "Trang 1/3" beside its title. */
    years: (id) => listed(id).map((h) => /^<b>(\d+)<\/b>/.exec(h)).filter(Boolean).map((m) => Number(m[1])),
    more: () => $('cdMore').textContent,
    pageNo: () => $('dPage').textContent
  };
  return { Calendar, calls, view, $, host, press: (k) => Calendar.key(k, 'down'), tick: (ms) => t.mock.timers.tick(ms) };
}

const DEC25 = new Date(2026, 11, 25, 12);

test('calendar: mounted but not entered, it takes no key; the page is drawn in idle time', (t) => {
  const { Calendar, view, host, tick } = boot(t, DEC25);
  assert.equal(host.children.length, 1);
  assert.equal(host.children[0].id, 'calendar');
  assert.equal(Calendar.key('right', 'down'), false);
  assert.equal(Calendar.key('back', 'down'), false);
  tick(5);
  assert.equal(view.sel(), 25);
  assert.equal(view.title(), 'Tháng 12 · 2026');
  assert.equal(Calendar.key('right', 'down'), false);
  assert.equal(view.sel(), 25);
});

test('calendar: keys it does not use, and every key release, go back to the home screen', (t) => {
  const { Calendar, view, calls } = boot(t, DEC25);
  Calendar.enter();
  for (const k of ['blue', 'play', 'pause', 'playpause', 'info', '0', '5', 'ff', 'rw', 'stop', 'nothing', 'toString', 'constructor']) {
    assert.equal(Calendar.key(k, 'down'), false, k);
    assert.equal(Calendar.key(k, 'repeat'), false, k);
  }
  for (const k of ['left', 'right', 'up', 'down', 'ok', 'back', 'chup', 'chdown', 'red', 'green', 'yellow', 'blue']) {
    assert.equal(Calendar.key(k, 'up'), false, k);
    assert.equal(Calendar.key(k), false, k + ' without a phase');
  }
  assert.equal(view.sel(), 25);
  assert.equal(view.title(), 'Tháng 12 · 2026');
  assert.equal(view.detail(), false);
  assert.deepEqual(calls.exit, []);
});

test('calendar: arrows move the day and cross into the next month; held arrows repeat', (t) => {
  const { Calendar, view, press } = boot(t, DEC25);
  Calendar.enter();
  assert.equal(press('right'), true);
  assert.equal(view.sel(), 26);
  assert.equal(press('down'), true);
  assert.equal(view.sel(), 2);
  assert.equal(view.title(), 'Tháng 1 · 2027');
  assert.equal(press('up'), true);
  assert.equal(press('left'), true);
  assert.equal(view.sel(), 25);
  assert.equal(view.title(), 'Tháng 12 · 2026');
  assert.equal(Calendar.key('left', 'repeat'), true);
  assert.equal(Calendar.key('left', 'repeat'), true);
  assert.equal(view.sel(), 23);
  assert.match(view.day(), /class="cdRel">2 ngày trước</);
});

test('calendar: Back at month level calls onExit("right") once per press', (t) => {
  const { Calendar, calls, press } = boot(t, DEC25);
  Calendar.enter();
  assert.equal(press('back'), true);
  assert.deepEqual(calls.exit, ['right']);
  assert.equal(Calendar.key('back', 'repeat'), true);   // still held: handled, but it does not leave twice
  assert.equal(Calendar.key('back', 'up'), false);
  assert.deepEqual(calls.exit, ['right']);
  Calendar.leave();
  assert.equal(press('back'), false);
  assert.deepEqual(calls.exit, ['right']);
});

test('calendar: OK opens "Xem ngày"; there Back and OK close it, arrows change the day, month keys rest', (t) => {
  const { Calendar, view, calls, press, $ } = boot(t, DEC25);
  Calendar.enter();
  assert.equal(press('ok'), true);
  assert.equal(view.detail(), true);
  assert.equal($('calendar').classList.contains('day'), true);
  assert.equal(view.detailTitle(), 'Thứ Sáu, 25 tháng 12, 2026');
  assert.equal(Calendar.key('ok', 'repeat'), true);   // a held OK does not close what it just opened
  assert.equal(view.detail(), true);
  assert.equal(press('right'), true);
  assert.equal(view.detailTitle(), 'Thứ Bảy, 26 tháng 12, 2026');
  assert.equal(press('up'), true);                    // Up and Down turn the pages of the history: here there is none
  assert.equal(press('down'), true);
  assert.equal(view.detailTitle(), 'Thứ Bảy, 26 tháng 12, 2026');
  assert.equal(press('left'), true);
  assert.equal(press('left'), true);
  assert.equal(view.detailTitle(), 'Thứ Năm, 24 tháng 12, 2026');
  for (const k of ['chup', 'chdown', 'red', 'green', 'yellow']) assert.equal(press(k), true, k);
  assert.equal(view.detailTitle(), 'Thứ Năm, 24 tháng 12, 2026');
  assert.equal(view.title(), 'Tháng 12 · 2026');
  assert.equal(press('blue'), false);
  assert.equal(press('back'), true);
  assert.equal(view.detail(), false);
  assert.equal($('calendar').classList.contains('day'), false);
  assert.deepEqual(calls.exit, []);
  assert.equal(view.sel(), 24);
  press('ok');
  assert.equal(view.detail(), true);
  assert.equal(press('ok'), true);
  assert.equal(view.detail(), false);
  assert.equal(press('back'), true);
  assert.deepEqual(calls.exit, ['right']);
});

test('calendar: changing month keeps the day, clamped to the month\'s length', (t) => {
  const { Calendar, view, press } = boot(t, new Date(2027, 0, 31, 12));
  Calendar.enter();
  assert.equal(view.sel(), 31);
  assert.equal(press('chdown'), true);
  assert.equal(view.title(), 'Tháng 2 · 2027');
  assert.equal(view.sel(), 28);
  assert.equal(press('green'), true);
  assert.equal(view.title(), 'Tháng 3 · 2027');
  assert.equal(view.sel(), 28);
  press('right'); press('right'); press('right');
  assert.equal(view.sel(), 31);
  assert.equal(press('chup'), true);
  assert.equal(view.title(), 'Tháng 2 · 2027');
  assert.equal(view.sel(), 28);
  assert.equal(press('red'), true);
  assert.equal(view.title(), 'Tháng 1 · 2027');
  assert.equal(view.sel(), 28);
  press('yellow');                                // back to today, and the clamped day is forgotten
  assert.equal(view.title(), 'Tháng 1 · 2027');
  assert.equal(view.sel(), 31);
});

test('calendar: the clamp knows a leap February, and December leads into January', (t) => {
  const { Calendar, view, press } = boot(t, new Date(2028, 0, 31, 12));
  Calendar.enter();
  press('chdown');
  assert.equal(view.title(), 'Tháng 2 · 2028');
  assert.equal(view.sel(), 29);
  press('chup'); press('chup');
  assert.equal(view.title(), 'Tháng 12 · 2027');
  assert.equal(view.sel(), 29);
  press('chdown');
  assert.equal(view.title(), 'Tháng 1 · 2028');
});

test('calendar: enter() closes the detail, selects today and reads the birthdays again', (t) => {
  const birthdays = [];
  const { Calendar, view, press, $ } = boot(t, DEC25, { birthdays: () => birthdays });
  Calendar.enter();
  press('chdown'); press('ok');
  assert.equal(view.detail(), true);
  assert.doesNotMatch($('calEvents').innerHTML, /Sinh nhật/);
  Calendar.leave();
  assert.equal(view.detail(), false);
  birthdays.push({ name: 'Bà <Hai>', day: 28, month: 12, lunar: false });
  Calendar.enter();
  assert.equal(view.detail(), false);
  assert.equal(view.title(), 'Tháng 12 · 2026');
  assert.equal(view.sel(), 25);
  assert.match($('calEvents').innerHTML, /<b>28\/12<\/b> Sinh nhật Bà &lt;Hai&gt;/);
  assert.match(view.day(), /class="cdRel">Hôm nay</);
});

test('calendar: a key still held from the screen before is not repeated on the calendar', (t) => {
  const { Calendar, view, press } = boot(t, DEC25);
  Calendar.enter();
  assert.equal(Calendar.key('left', 'repeat'), true);
  assert.equal(Calendar.key('left', 'repeat'), true);
  assert.equal(view.sel(), 25);
  assert.equal(Calendar.key('left', 'up'), false);
  assert.equal(press('left'), true);
  assert.equal(Calendar.key('left', 'repeat'), true);
  assert.equal(view.sel(), 23);
});

test('calendar: refresh() redraws only when the date has changed', (t) => {
  const { Calendar, view, press, tick, $ } = boot(t, new Date(2026, 11, 25, 23, 30));
  Calendar.enter();
  press('left'); press('left');
  $('calGrid').innerHTML = 'untouched';
  tick(20 * 60000);                       // 23:50, the same day
  Calendar.refresh();
  assert.equal($('calGrid').innerHTML, 'untouched');
  tick(20 * 60000);                       // 00:10 on the 26th, somebody is looking at the 23rd
  Calendar.refresh();
  assert.equal(view.today(), 26);
  assert.equal(view.sel(), 23);
  assert.match(view.day(), /class="cdRel">3 ngày trước</);
  Calendar.leave();
  tick(24 * 3600000);                     // a day later, nobody is looking: the page waits on today
  Calendar.refresh();
  assert.equal(view.today(), 27);
  assert.equal(view.sel(), 27);
  assert.match(view.day(), /class="cdRel">Hôm nay</);
});

test('calendar: the left column shows "Ngày này năm xưa" without OK, and no list of coming events', (t) => {
  const stored = { '12-25': [{ year: 1642, text: 'Isaac Newton', kind: 'birth' }], '1-25': [{ year: 1924, text: 'Thế vận hội Mùa đông đầu tiên', kind: 'event' }] };
  const { Calendar, view, press } = boot(t, DEC25, { stored });
  Calendar.enter();
  assert.match(view.day(), /class="cdHead">Ngày này năm xưa<span id="cdMore"><\/span><\/div><div id="cdHistory">/);
  assert.doesNotMatch(view.day(), /Sắp tới|Tết Dương lịch/);
  assert.match(view.dayHistory(), /<b>1642<\/b><span>Sinh: Isaac Newton<\/span>/);
  assert.equal(view.detail(), false);
  press('chdown');                                        // changing the month changes the day too
  assert.match(view.dayHistory(), /<b>1924<\/b><span>Thế vận hội Mùa đông đầu tiên<\/span>/);
});

test('calendar: the network is asked for a day once the cursor rests on it, and only while the page is open', (t) => {
  const { Calendar, calls, view, press, tick } = boot(t, DEC25);
  tick(5000);                                             // drawn in idle time, nobody is looking
  assert.deepEqual(calls.cached, ['12-25']);
  assert.deepEqual(calls.load, []);
  Calendar.enter();
  tick(400);
  assert.deepEqual(calls.load, ['12-25']);
  press('right'); tick(300);
  press('right'); tick(399);
  assert.deepEqual(calls.load, ['12-25']);
  assert.match(view.dayHistory(), /Đang tải…/);
  tick(1);
  assert.deepEqual(calls.load, ['12-25', '12-27']);
  assert.match(view.dayHistory(), /Chưa có dữ liệu cho ngày này\./);
  press('right');
  Calendar.leave();
  tick(5000);
  assert.deepEqual(calls.load, ['12-25', '12-27']);
});

test('calendar: a slow answer is not written under another day', (t) => {
  const { Calendar, view, press, tick } = boot(t, DEC25);
  const late = [];
  global.History.load = (d, cb) => late.push(cb);
  Calendar.enter();
  tick(400);
  press('right');
  late[0]([{ year: 1642, text: 'Isaac Newton', kind: 'birth' }]);
  assert.match(view.dayHistory(), /Đang tải…/);
  press('left'); tick(400);
  late[1]([{ year: 1642, text: 'Isaac Newton', kind: 'birth' }]);
  assert.match(view.dayHistory(), /Isaac Newton/);
});

test('calendar: in "Xem ngày" a held arrow asks the network for one day, the one it stops on', (t) => {
  const stored = { '12-27': [{ year: 1831, text: 'Charles Darwin lên tàu Beagle <b>', kind: 'event' }, { year: 1571, text: 'Johannes Kepler', kind: 'birth' }] };
  const { Calendar, calls, view, press, tick } = boot(t, DEC25, { stored });
  Calendar.enter();
  press('ok');
  assert.deepEqual(calls.load, ['12-25']);                // opening a day asks at once
  assert.match(view.history(), /Chưa có dữ liệu cho ngày này\./);
  press('right');
  for (let i = 0; i < 5; i++) { tick(100); Calendar.key('right', 'repeat'); }   // 26 … 31 December
  assert.deepEqual(calls.load, ['12-25']);
  assert.deepEqual(calls.cached, ['12-25', '12-26', '12-27', '12-28', '12-29', '12-30', '12-31']);
  assert.match(view.history(), /Đang tải…/);
  tick(399);
  assert.deepEqual(calls.load, ['12-25']);
  tick(1);
  assert.deepEqual(calls.load, ['12-25', '12-31']);
  assert.match(view.history(), /Chưa có dữ liệu/);
  for (let i = 0; i < 4; i++) press('left');              // back to the 27th, which the TV holds: shown at once
  assert.equal(view.detailTitle(), 'Chủ Nhật, 27 tháng 12, 2026');
  assert.match(view.history(), /<b>1831<\/b><span>Charles Darwin lên tàu Beagle &lt;b&gt;<\/span>/);
  assert.match(view.history(), /<b>1571<\/b><span>Sinh: Johannes Kepler<\/span>/);
  press('left'); press('back');                           // back on the month, the left column still wants the 26th
  assert.match(view.dayHistory(), /Đang tải…/);
  tick(5000);
  assert.deepEqual(calls.load, ['12-25', '12-31', '12-26']);
  assert.match(view.dayHistory(), /Chưa có dữ liệu/);
});

test('calendar: the English screen draws without the Vietnamese almanac', (t) => {
  const { Calendar, view, press } = boot(t, DEC25, { en: true });
  Calendar.enter();
  assert.equal(view.title(), 'December 2026');
  assert.doesNotMatch(view.day(), /cdAlm/);
  press('ok');
  assert.equal(view.detailTitle(), 'Friday, December 25, 2026');
  assert.equal(press('back'), true);
  assert.equal(view.detail(), false);
});

test('calendar: a month with more event chips than three rows hold ends its list with "+N nữa"', (t) => {
  // Tết 2027: eight events of its own in February, and five birthdays in the family.
  const birthdays = [2, 9, 12, 21, 24].map((day, i) => ({ name: 'Người thứ ' + (i + 1) + ' trong nhà', day: day, month: 2, lunar: false }));
  const { Calendar, view, press } = boot(t, new Date(2027, 1, 6, 12), { birthdays });
  Calendar.enter();
  assert.equal(view.title(), 'Tháng 2 · 2027');
  const all = view.events();
  let chips = view.chips();
  assert.equal(all, 13);
  assert.ok(chips.length < all, 'some chips had to go');
  chips.forEach((c) => assert.ok(c.bottom <= 152, c.text + ' is inside the three rows'));
  const more = chips[chips.length - 1];
  assert.equal(more.cls, 'more');
  assert.equal(more.text, '+' + (all - (chips.length - 1)) + ' nữa');   // every event is either named or counted
  assert.match(chips[0].text, /^2\/2 Sinh nhật Người thứ 1/);          // the first ones stay, in order
  assert.doesNotMatch(chips.map((c) => c.text).join('|'), /27\/2/);     // Thầy thuốc Việt Nam (27/2) is the last event

  // The cursor on a day whose chip gave way: "+N nữa" is lit in its place, and the left column names the day.
  press('down'); press('down'); press('down');
  assert.equal(view.sel(), 27);
  chips = view.chips();
  assert.equal(chips[chips.length - 1].cls, 'more on');
  assert.equal(chips.filter((c) => / on$|^on$/.test(c.cls)).length, 1);
  assert.match(view.day(), /class="cdEvent"><span>Thầy thuốc Việt Nam/);
  press('left'); press('left'); press('left'); press('left');           // the 23rd, no event
  assert.equal(view.chips().pop().cls, 'more');
});

test('calendar: a birthday on a holiday shows both, in the day panel, the chips and "Xem ngày"', (t) => {
  const { Calendar, view, press } = boot(t, DEC25, { birthdays: [{ name: 'Mẹ', day: 25, month: 12, lunar: false }] });
  Calendar.enter();
  assert.match(view.day(), /class="cdEvent"><span>Sinh nhật Mẹ<\/span><i>·<\/i><span>Giáng sinh<\/span><\/div>/);
  assert.deepEqual(view.chips().filter((c) => /^25\/12/.test(c.text)).map((c) => c.text), ['25/12 Sinh nhật Mẹ', '25/12 Giáng sinh']);
  press('ok');
  assert.match(document.getElementById('calDetail').innerHTML, /<\/span><i>·<\/i><em>Sinh nhật Mẹ<\/em><i>·<\/i><em>Giáng sinh<\/em>/);
});

test('calendar: a month whose chips fit has no "+N nữa"', (t) => {
  const { Calendar, view, press } = boot(t, DEC25, { birthdays: [{ name: 'Bà Hai', day: 28, month: 12, lunar: false }] });
  Calendar.enter();
  let chips = view.chips();
  assert.ok(chips.length > 1);
  assert.equal(chips.length, view.events());
  assert.equal(chips.filter((c) => /more/.test(c.cls)).length, 0);
  press('chdown'); press('chdown');                                     // February 2027 without birthdays: eight chips
  assert.equal(view.title(), 'Tháng 2 · 2027');
  chips = view.chips();
  assert.equal(chips.length, 8);
  assert.equal(chips.filter((c) => /more/.test(c.cls)).length, 0);
});

test('calendar: "Ngày này năm xưa" writes the year of an item as text, like its text', (t) => {
  const stored = { '12-25': [{ year: '<img src=x onerror="alert(1)">', text: 'Một sự kiện <i>bình thường</i>', kind: 'event' },
    { year: 1642, text: 'Isaac Newton', kind: 'birth' }] };
  const { Calendar, view, press } = boot(t, DEC25, { stored });
  Calendar.enter();
  press('ok');
  assert.doesNotMatch(view.history(), /<img/);
  assert.match(view.history(), /<b>&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;<\/b><span>Một sự kiện &lt;i&gt;bình thường&lt;\/i&gt;<\/span>/);
  assert.match(view.history(), /<b>1642<\/b><span>Sinh: Isaac Newton<\/span>/);
});

/** 30 April: twelve events over the centuries, one of them about Việt Nam, and two births. */
function april30() {
  const event = (year, text) => ({ year, text: text || 'Khánh thành một cây cầu lớn vào năm ' + year + '.', kind: 'event' });
  return [2019, 2013, 2004, 1993, 1980].map((y) => event(y)).concat([event(1975, 'Chiến tranh Việt Nam chấm dứt, đất nước thống nhất.')],
    [1939, 1900, 1812, 1803, 1789, 1492].map((y) => event(y)), [{ year: 1909, text: 'Juliana, Nữ hoàng Hà Lan', kind: 'birth' },
      { year: 1777, text: 'Carl Friedrich Gauss', kind: 'birth' }]).sort((a, b) => b.year - a.year);
}

test('calendar: a day with much history puts Việt Nam in the left column first, and counts what does not fit', (t) => {
  const { Calendar, view } = boot(t, new Date(2027, 3, 30, 12), { stored: { '4-30': april30() } });
  Calendar.enter();
  const years = view.years('cdHistory');
  assert.ok(years.includes(1975), years.join());
  assert.ok(years.some((y) => y < 1975), 'not only the latest: ' + years.join());
  assert.deepEqual(years, years.slice().sort((a, b) => b - a));
  assert.equal(view.more(), '+' + (14 - years.length) + ' mục nữa');
});

test('calendar: an item too long for the room left in the column makes way for a shorter one', (t) => {
  const event = (year, text) => ({ year, text, kind: 'event' });
  const long = 'Một sự kiện được kể rất dài dòng để chiếm nhiều chỗ. '.repeat(3);   // 142px; the column has 256
  const stored = { '12-25': [event(2009, long), event(2000, long), event(1991, 'Một câu ngắn.')] };
  const { Calendar, view } = boot(t, DEC25, { stored });
  Calendar.enter();
  assert.deepEqual(view.years('cdHistory'), [2009, 1991]);
  assert.equal(view.more(), '+1 mục nữa');
});

test('calendar: a day whose history fits has no "+N mục nữa" and no pages', (t) => {
  const { Calendar, view, press } = boot(t, DEC25, { stored: { '12-25': april30().slice(0, 2) } });
  Calendar.enter();
  assert.deepEqual(view.years('cdHistory'), [2019, 2013]);
  assert.equal(view.more(), '');
  press('ok');
  assert.equal(view.pageNo(), '');
  assert.deepEqual(view.dayKeys(), [['◀ ▶', 'Ngày trước / sau'], ['blue', 'Chủ đề'], ['Back', 'Quay lại lịch']]);
  press('down');
  assert.deepEqual(view.years('dHistory'), [2019, 2013]);
});

test('calendar: in "Xem ngày" Down and Up turn the pages of a long history, and every item is on one', (t) => {
  const { Calendar, view, press } = boot(t, new Date(2027, 3, 30, 12), { stored: { '4-30': april30(), '5-1': april30().slice(0, 1) } });
  Calendar.enter();
  press('ok');
  assert.deepEqual(view.dayKeys(), [['◀ ▶', 'Ngày trước / sau'], ['▲ ▼', 'Sự kiện khác'], ['blue', 'Chủ đề'], ['Back', 'Quay lại lịch']]);
  const first = view.years('dHistory');
  assert.match(view.pageNo(), /^Trang 1\/[2-9]$/);
  press('up');                                                          // already on the first page
  assert.deepEqual(view.years('dHistory'), first);
  let seen = first, last = '';
  while (view.pageNo() !== last) {
    last = view.pageNo();
    press('down');
    if (view.pageNo() !== last) seen = seen.concat(view.years('dHistory'));
  }
  assert.match(last, /^Trang (\d)\/\1$/);
  assert.deepEqual(seen, april30().map((i) => i.year));
  assert.match(view.detailTitle(), /30 tháng 4/);                       // the day has not moved
  press('right');                                                       // another day starts on its first page
  assert.equal(view.pageNo(), '');
  press('left');
  assert.deepEqual(view.years('dHistory'), first);
});

test('calendar: the month page says what its keys do in a legend, and each key does what it says', (t) => {
  const { Calendar, view, press, calls, host } = boot(t, DEC25);
  assert.deepEqual(view.keys(), [['OK', 'Xem ngày'], ['CH±', 'Đổi tháng'], ['yellow', 'Hôm nay'], ['blue', 'Chủ đề'], ['Back', 'Trang chủ']]);
  assert.doesNotMatch(host.children[0].innerHTML, /calHint/);           // the text hint beside the title is gone
  assert.match(host.children[0].innerHTML, /<div id="calHead"><span id="calTitle"><\/span><\/div>/);
  Calendar.enter();
  press('chdown');                                                      // CH±: the month, either way; red and green too
  assert.equal(view.title(), 'Tháng 1 · 2027');
  press('chup'); press('red');
  assert.equal(view.title(), 'Tháng 11 · 2026');
  press('green'); press('right');
  assert.equal(view.sel(), 26);
  press('yellow');                                                      // yellow: today
  assert.equal(view.sel(), 25);
  assert.equal(Calendar.key('blue', 'down'), false);                    // blue: left to home.js, which opens the themes
  press('back');                                                        // Back: Trang chủ
  assert.deepEqual(calls.exit, ['right']);
  press('ok');                                                          // OK: Xem ngày
  assert.equal(view.detail(), true);
});

test('calendar: "Xem ngày" has a legend of its own, with the keys that work there', (t) => {
  for (const en of [false, true]) {
    const { Calendar, view, press } = boot(t, DEC25, { en });
    Calendar.enter();
    press('ok');
    assert.deepEqual(view.dayKeys(), [['◀ ▶', 'Ngày trước / sau'], ['blue', 'Chủ đề'], ['Back', 'Quay lại lịch']]);
    press('right');
    assert.match(view.detailTitle(), /26/);
    assert.deepEqual(view.dayKeys(), [['◀ ▶', 'Ngày trước / sau'], ['blue', 'Chủ đề'], ['Back', 'Quay lại lịch']]);   // drawn again with each day
    press('yellow'); press('red'); press('chdown');                     // no yellow, no red and no CH± in the legend: they rest
    assert.match(view.detailTitle(), /26/);
    press('back');
    assert.equal(view.detail(), false);
    t.mock.timers.reset();
  }
});

test('calendar: when drawing fails on the way in, the page still has the keys and Back leads home', (t) => {
  const { Calendar, calls, press } = boot(t, DEC25, { birthdays: () => { throw new Error('birthdays unreadable'); } });
  assert.throws(() => Calendar.enter(), /birthdays unreadable/);   // home.js catches this and goes on
  assert.equal(press('back'), true);
  assert.deepEqual(calls.exit, ['right']);
});
