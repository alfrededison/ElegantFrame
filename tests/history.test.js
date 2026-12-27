'use strict';
// Ngày này năm xưa: wikitext parsing, the family filter, one request per day however many ask, the weekly prefetch,
// days fetched while a source was failing (stored partial, fetched again later) and what is trusted from the store.
const test = require('node:test');
const assert = require('node:assert/strict');

const { History } = require('../app/js/history.js');

/**
 * A fresh History over a fake TV: kv and store are plain objects, and every Platform.getJSON call waits in
 * `requests` until the test answers it with requests[i].reply(err, data).
 */
function boot() {
  const kv = {}, store = {}, requests = [];
  global.Platform = {
    kv: { get: (key, cb) => cb(key in kv ? kv[key] : null), set: (key, value) => { kv[key] = value; } },
    store: { get: (key, fallback) => (key in store ? store[key] : fallback), set: (key, value) => { store[key] = value; } },
    getJSON: (url, cb) => { requests.push({ url: decodeURIComponent(url), reply: cb }); }
  };
  delete require.cache[require.resolve('../app/js/history.js')];
  return { History: require('../app/js/history.js').History, kv, store, requests };
}

/** A Vietnamese day page with n events: ten or more, so the English feed is not asked. */
function dayPage(n) {
  const lines = ['== Sự kiện =='];
  for (let i = 0; i < n; i++) lines.push('* [[' + (1900 + i) + ']] – Khánh thành cây cầu thứ ' + (i + 1) + ' bắc qua sông Hồng.');
  return { parse: { wikitext: lines.join('\n') } };
}

/** The English feed with these [year, text] events, and the translate endpoint's answer for a list of lines. */
function feed(events) { return { selected: events.map((e) => ({ year: e[0], text: e[1] })) }; }
function translated(lines) { return [lines.map((l, i) => [l + (i < lines.length - 1 ? '\n' : ''), 'original'])]; }

const APOLLO = [1968, 'Apollo 8 returns safely to Earth after orbiting the Moon.'];
const DARWIN = [1831, 'Charles Darwin sets sail from Plymouth aboard HMS Beagle.'];
const APOLLO_VI = 'Tàu Apollo 8 trở về Trái Đất an toàn sau khi bay quanh Mặt Trăng.';
const DARWIN_VI = 'Charles Darwin rời Plymouth trên tàu HMS Beagle.';

test('history: wikitext sections become clean items, grim ones left out', () => {
  const wikitext = [
    '== Sự kiện ==',
    '* [[1962]] – [[Khủng hoảng tên lửa Cuba]]: Tổng thống [[John F. Kennedy|Kennedy]] thông báo phong tỏa Cuba.<ref>Nguồn</ref>',
    '* [[2001]] – Một vụ đánh bom làm nhiều người thiệt mạng.',
    '* [[1975]] – Ngắn.',
    '== Sinh ==',
    "* [[1811]] – '''[[Franz Liszt]]''', nhà soạn nhạc người Hungary {{mất|1886}}",
    '== Mất ==',
    '* [[1906]] – [[Paul Cézanne]], họa sĩ người Pháp (sinh 1839)',
    '== Tham khảo ==',
    '* [[1999]] – Không phải mục cần đọc ở đây đâu.'
  ].join('\n');
  const items = History.parse(wikitext);
  assert.deepEqual(items.map((i) => [i.year, i.kind]), [[1962, 'event'], [1811, 'birth'], [1906, 'death']]);
  assert.equal(items[0].text, 'Khủng hoảng tên lửa Cuba: Tổng thống Kennedy thông báo phong tỏa Cuba.');
  assert.equal(items[1].text, 'Franz Liszt, nhà soạn nhạc người Hungary');
});

test('history: the family filter catches English and Vietnamese wording', () => {
  ['Two shootings in Texas', 'A bomb attack', 'Vụ xả súng', 'Máy bay gặp tai nạn'].forEach((t) => assert.ok(History.GRIM.test(t), t));
  ['Apollo 11 lands on the Moon', 'Khánh thành cầu Long Biên'].forEach((t) => assert.ok(!History.GRIM.test(t), t));
});

test('history: a day that is on its way is fetched once, and every caller gets the answer', () => {
  const { History, kv, requests } = boot();
  const got = [];
  const xmas = new Date(2026, 11, 25);
  History.load(xmas, (items) => got.push(['a', items]));
  History.load(new Date(2026, 11, 25, 18), (items) => got.push(['b', items]));   // the same day, later that evening
  History.prefetch(xmas);
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /vi\.wikipedia\.org.*page=25_tháng_12$/);
  assert.deepEqual(got, []);
  requests[0].reply(null, dayPage(12));
  assert.equal(requests.length, 1);
  assert.deepEqual(got.map((g) => g[0]), ['a', 'b']);
  assert.equal(got[0][1].length, 12);
  assert.equal(got[0][1], got[1][1]);
  assert.equal(kv['history.12-25'].items.length, 12);

  // Kept for good: the next call is answered from the store, without the network.
  History.load(xmas, (items) => got.push(['c', items]));
  assert.equal(requests.length, 1);
  assert.equal(got[2][1].length, 12);
});

test('history: two different days are two requests', () => {
  const { History, requests } = boot();
  const got = [];
  History.load(new Date(2026, 11, 25), (items) => got.push(['25', items.length]));
  History.load(new Date(2026, 11, 26), (items) => got.push(['26', items.length]));
  History.load(new Date(2026, 11, 26), (items) => got.push(['26 again', items.length]));
  assert.deepEqual(requests.map((r) => /page=(\d+)_/.exec(r.url)[1]), ['25', '26']);
  requests[1].reply(null, dayPage(11));
  assert.deepEqual(got, [['26', 11], ['26 again', 11]]);
  requests[0].reply(null, dayPage(10));
  assert.deepEqual(got, [['26', 11], ['26 again', 11], ['25', 10]]);
});

test('history: a failed day answers every caller with nothing, is not stored, and is tried again next time', () => {
  const { History, kv, requests } = boot();
  const got = [];
  History.load(new Date(2027, 1, 5), (items) => got.push(items));
  History.load(new Date(2027, 1, 5), (items) => got.push(items));
  requests[0].reply(new Error('network'));
  assert.equal(requests.length, 2);                       // no Vietnamese page: the English feed is asked
  assert.match(requests[1].url, /onthisday\/selected\/02\/05$/);
  assert.deepEqual(got, []);
  requests[1].reply(new Error('network'));
  assert.deepEqual(got, [[], []]);
  assert.deepEqual(Object.keys(kv), []);
  History.load(new Date(2027, 1, 5), (items) => got.push(items));
  assert.equal(requests.length, 3);
});

test('history: a caller that throws does not cost the others their answer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { History, requests } = boot();
  const got = [];
  History.load(new Date(2026, 11, 25), () => { throw new Error('broken caller'); });
  History.load(new Date(2026, 11, 25), (items) => got.push(items.length));
  requests[0].reply(null, dayPage(10));
  assert.deepEqual(got, [10]);
  assert.throws(() => t.mock.timers.tick(1), /broken caller/);   // reported, after everyone was answered
});

const viet = (year) => ({ year, text: 'Một sự kiện tại Việt Nam năm ' + year + '.', kind: 'event' });
const world = (year) => ({ year, text: 'Khánh thành một cây cầu năm ' + year + '.', kind: 'event' });

test('history: rank() puts Việt Nam first, then the world from every age, events before people', () => {
  const items = [world(2019), world(2013), world(2004), viet(1975), world(1939), world(1803), viet(1954), world(1492),
    { year: 1985, text: 'Gal Gadot', kind: 'birth' }];
  const ranked = History.rank(items);
  assert.deepEqual(ranked.map((i) => i.year), [1975, 1954, 2019, 1939, 2013, 1803, 2004, 1492, 1985]);
  assert.equal(items[0].year, 2019);                      // the list it was given stays as it was
  assert.deepEqual(History.rank([]), []);
  const year = (text) => History.rank([world(2000), { year: 1, text, kind: 'event' }])[0].year;
  ['Giải phóng Sài Gòn', 'Vietnam joins ASEAN', 'Cố đô Huế', 'Trần Hưng Đạo thắng trận Bạch Đằng', 'Lý Thái Tổ lập ra nhà Lý.',
    'Nhà Trần dời đô', 'Khởi nghĩa Lam Sơn', 'Hồ Quý Ly lên ngôi', 'The Viet Minh enter the city', 'US Marines land at Da Nang',
    'Nguyen Van Thieu is elected', 'The Gulf of Tonkin Resolution', 'Ngo Dinh Diem becomes president', 'Annam becomes a protectorate',
    'An Annamese embassy arrives'].forEach((t) => assert.equal(year(t), 1, t));
  ['Quốc hội Anh thông qua luật thuế mới', 'Thành phố Trường Sa, Hồ Nam', 'Các nhà Hồi giáo họp tại Cairo', 'Nhà Mạc phủ Tokugawa sụp đổ',
    'Nhà Tống thành lập', 'Annamalai University is founded', 'Annamaria Cancellieri, politician'].forEach((t) => assert.equal(year(t), 2000, t));
});

test('history: a day with too many events keeps the ones about Việt Nam', () => {
  const { History, kv, requests } = boot();
  const page = dayPage(60);
  page.parse.wikitext += '\n' + [1954, 1975, 1976].map((y) => '* [[' + y + ']] – Một sự kiện quan trọng tại Việt Nam.').join('\n');
  History.load(new Date(2027, 3, 30), () => {});
  requests[0].reply(null, page);
  const kept = kv['history.4-30'].items;
  assert.equal(kept.length, 25);
  assert.deepEqual(kept.filter((i) => /Việt Nam/.test(i.text)).map((i) => i.year), [1976, 1975, 1954]);
});

test('history: a full day stored before Việt Nam was kept first is shown, and fetched again once', () => {
  const { History, kv, requests } = boot();
  const items = (n) => Array.from({ length: n }, (x, i) => world(2000 - i));
  kv['history.4-30'] = { at: 1, items: items(25) };
  kv['history.5-1'] = { at: 1, items: items(24) };        // not full: nothing was left out
  kv['history.5-2'] = { at: 1, items: items(10).map((i) => Object.assign(i, { kind: 'birth' })) };   // full of births
  let got = null;
  History.load(new Date(2027, 3, 30), (list) => { got = list; });
  assert.equal(got.length, 25);
  assert.equal(requests.length, 1);
  requests[0].reply(null, dayPage(30));
  History.load(new Date(2027, 3, 30), () => {});
  History.load(new Date(2027, 4, 1), () => {});
  assert.equal(requests.length, 1);
  History.load(new Date(2027, 4, 2), () => {});
  assert.equal(requests.length, 2);
  // The app starts again: the day fetched since is known to be complete.
  const next = boot();
  next.kv['history.4-30'] = kv['history.4-30'];
  next.History.load(new Date(2027, 3, 30), (list) => { got = list; });
  assert.equal(got.length, 25);
  assert.equal(next.requests.length, 0);
});

test('history: cached() never uses the network', () => {
  const { History, requests } = boot();
  const got = [];
  History.cached(new Date(2026, 11, 25), (items) => got.push(items));
  assert.deepEqual(got, [null]);
  assert.equal(requests.length, 0);
  History.load(new Date(2026, 11, 25), () => {});
  requests[0].reply(null, dayPage(10));
  History.cached(new Date(2026, 11, 25), (items) => got.push(items && items.length));
  History.cached(new Date(2026, 11, 26), (items) => got.push(items));
  assert.deepEqual(got, [null, 10, null]);
  assert.equal(requests.length, 1);
});

test('history: prefetchWeek fetches the next seven days once a day, one every five seconds', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { History, store, requests } = boot();
  const pages = () => requests.map((r) => /page=(.+)$/.exec(r.url)[1]);
  assert.equal(History.prefetchWeek(new Date(2026, 11, 28, 9)), true);
  assert.equal(store.calPrefetched, '2026-12-28');
  assert.equal(requests.length, 0);
  t.mock.timers.tick(4999);
  assert.equal(requests.length, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(pages(), ['29_tháng_12']);
  t.mock.timers.tick(30000);
  assert.deepEqual(pages(), ['29_tháng_12', '30_tháng_12', '31_tháng_12', '1_tháng_1', '2_tháng_1', '3_tháng_1', '4_tháng_1']);

  assert.equal(History.prefetchWeek(new Date(2026, 11, 28, 23, 59)), false);   // the same day: nothing more
  t.mock.timers.tick(60000);
  assert.equal(requests.length, 7);
  assert.equal(History.prefetchWeek(new Date(2026, 11, 29, 0, 1)), true);      // the next day: once again
  assert.equal(store.calPrefetched, '2026-12-29');
  t.mock.timers.tick(60000);
  // 30/12 … 4/1 are still on their way (never answered here), so only the new seventh day, 5/1, is asked for.
  assert.deepEqual(pages().slice(7), ['5_tháng_1']);
});

test('history: a short Vietnamese page filled from the English feed and translated is complete, and kept for good', () => {
  const { History, kv, requests } = boot();
  const got = [];
  const day = new Date(2026, 11, 27);
  History.load(day, (items) => got.push(items));
  requests[0].reply(null, dayPage(4));
  assert.match(requests[1].url, /onthisday\/selected\/12\/27$/);
  requests[1].reply(null, feed([APOLLO, DARWIN]));
  assert.match(requests[2].url, /translate\.googleapis\.com/);
  requests[2].reply(null, translated([APOLLO_VI, DARWIN_VI]));
  assert.deepEqual(got[0].map((i) => [i.year, i.text]).slice(0, 2), [[1968, APOLLO_VI], [1903, 'Khánh thành cây cầu thứ 4 bắc qua sông Hồng.']]);
  assert.equal(got[0].length, 6);
  assert.equal(kv['history.12-27'].partial, undefined);
  History.load(day, (items) => got.push(items));
  History.prefetch(day);
  assert.equal(requests.length, 3);
  assert.equal(got[1].length, 6);
});

test('history: a day fetched while the Vietnamese page and the translation failed is shown and stored partial, not for good', () => {
  const { History, kv, requests } = boot();
  const got = [];
  const day = new Date(2026, 11, 26);
  History.load(day, (items) => got.push(items.map((i) => i.text)));
  requests[0].reply(new Error('timeout'));                       // vi.wikipedia
  requests[1].reply(null, feed([APOLLO, DARWIN]));               // the English feed answers
  requests[2].reply(new Error('HTTP 429'));                      // translate does not
  assert.deepEqual(got, [[APOLLO[1], DARWIN[1]]]);               // something to show now…
  assert.equal(kv['history.12-26'].partial, true);               // …but not kept as the day's final word
  assert.equal(kv['history.12-26'].items.length, 2);
});

test('history: a partial day answers from the store at once, is fetched again at most every 12 hours, and replaced only by a complete fetch', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 26, 8).getTime() });
  const { History, kv, requests } = boot();
  const got = [];
  const day = new Date(2026, 11, 26);
  const show = (items) => got.push(items.map((i) => i.text));
  History.load(day, show);
  requests[0].reply(null, dayPage(4));
  requests[1].reply(null, feed([APOLLO]));
  requests[2].reply(null, { error: 'not what was asked for' });  // translate answers nonsense
  assert.equal(got[0].length, 5);
  assert.equal(got[0][0], APOLLO[1]);
  assert.equal(kv['history.12-26'].partial, true);

  // The same morning: every key press and prefetch is answered from the store, and nothing is asked again.
  History.load(day, show);
  History.prefetch(day);
  History.cached(day, show);
  assert.equal(requests.length, 3);
  assert.deepEqual(got.slice(1), [got[0], got[0]]);

  // That evening: answered from the store at once, and fetched again behind the answer. It fails again, another way:
  // what the TV holds stays as it is.
  t.mock.timers.tick(12 * 3600000);
  History.load(day, show);
  History.load(day, show);
  assert.deepEqual(got.slice(3), [got[0], got[0]]);
  assert.equal(requests.length, 4);
  const before = JSON.stringify(kv['history.12-26']);
  requests[3].reply(null, dayPage(4));
  requests[4].reply(new Error('network'));
  assert.equal(requests.length, 5);
  assert.equal(JSON.stringify(kv['history.12-26']), before);

  // The next day everything answers: the stored day is replaced, complete, and never asked for again.
  t.mock.timers.tick(24 * 3600000);
  History.load(day, show);
  assert.deepEqual(got[5], got[0]);
  requests[5].reply(null, dayPage(4));
  requests[6].reply(null, feed([APOLLO]));
  requests[7].reply(null, translated([APOLLO_VI]));
  assert.equal(kv['history.12-26'].partial, undefined);
  assert.equal(kv['history.12-26'].items[0].text, APOLLO_VI);
  t.mock.timers.tick(48 * 3600000);
  History.load(day, show);
  assert.equal(got[6][0], APOLLO_VI);
  assert.equal(requests.length, 8);
});

test('history: a Vietnamese page that is short while the English feed fails is stored partial', () => {
  const { History, kv, requests } = boot();
  const got = [];
  History.load(new Date(2026, 11, 26), (items) => got.push(items.length));
  requests[0].reply(null, dayPage(3));
  requests[1].reply(new Error('network'));
  assert.deepEqual(got, [3]);
  assert.equal(kv['history.12-26'].partial, true);
});

test('history: an event whose year is not a number is left out, whatever the feed says', () => {
  const { History, kv, requests } = boot();
  const got = [];
  History.load(new Date(2026, 11, 26), (items) => got.push(items));
  requests[0].reply(null, dayPage(2));
  requests[1].reply(null, { selected: [
    { year: '<img src=x onerror=alert(1)>', text: 'A perfectly ordinary event that happened on this day.' },
    { year: null, text: 'An event that lost its year on the way here.' },
    { year: {}, text: 'An event whose year is an object for some reason.' },
    { text: 'An event that never had a year in the first place.' },
    { year: 1900, text: { toString: null } },
    null,
    { year: '1969', text: APOLLO[1] },
    { year: DARWIN[0], text: DARWIN[1] }
  ] });
  assert.match(requests[2].url, /q=Apollo 8 [^\n]*\nCharles Darwin [^\n]*$/);   // only the two real events are translated
  requests[2].reply(null, translated([APOLLO_VI, DARWIN_VI]));
  assert.deepEqual(got[0].map((i) => [i.year, i.text]), [[1969, APOLLO_VI], [1901, 'Khánh thành cây cầu thứ 2 bắc qua sông Hồng.'],
    [1900, 'Khánh thành cây cầu thứ 1 bắc qua sông Hồng.'], [1831, DARWIN_VI]]);
  kv['history.12-26'].items.forEach((i) => assert.equal(typeof i.year, 'number'));
});

test('history: a stored day that holds anything but {year: number, text: string} is not shown: it is fetched again', () => {
  const { History, kv, requests } = boot();
  const got = [];
  const day = new Date(2026, 11, 26);
  const bad = [
    { at: 1, items: [{ year: 1900, text: 'Một sự kiện bình thường.', kind: 'event' }, { year: '<img src=x onerror=alert(1)>', text: 'x', kind: 'event' }] },
    { at: 1, items: [{ year: NaN, text: 'Năm không phải là số.', kind: 'event' }] },
    { at: 1, items: [{ year: 1900, text: ['<b>'], kind: 'event' }] },
    { at: 1, items: [null] },
    { at: 1, items: 'not a list' },
    { at: 1, items: { length: 1, 0: { year: 1900, text: 'Không phải mảng.' } } }
  ];
  bad.forEach((kept, n) => {
    kv['history.12-26'] = kept;
    History.cached(day, (items) => got.push(items));
    assert.deepEqual(got.pop(), null, 'cached ' + n);
    History.load(day, (items) => got.push(items));
    assert.equal(requests.length, n + 1, 'load ' + n);
    requests[n].reply(null, dayPage(10 + n));
    assert.equal(got.pop().length, 10 + n);
    assert.equal(kv['history.12-26'].items.length, 10 + n);
  });
});

test('history: translate() says whether it translated', () => {
  const { History, requests } = boot();
  const got = [];
  const note = (lines, ok) => got.push([lines, ok]);
  History.translate([], note);
  assert.equal(requests.length, 0);
  History.translate(['one', 'two'], note);
  requests[0].reply(null, translated(['một', 'hai']));
  History.translate(['one', 'two'], note);
  requests[1].reply(null, translated(['một hai']));              // two lines came back as one
  History.translate(['one'], note);
  requests[2].reply(new Error('HTTP 429'));
  History.translate(['one'], note);
  requests[3].reply(null, ['một']);                              // not the shape the endpoint answers in
  History.translate(['one', 'two'], note);
  requests[4].reply(null, translated(['một', ' ']));             // a line came back blank
  assert.deepEqual(got, [[[], true], [['một', 'hai'], true], [['one', 'two'], false], [['one'], false], [['one'], false],
    [['one', 'two'], false]]);
});

test('history: an English event is sent to be translated as one line, and one with no text is left out', () => {
  const { History, kv, requests } = boot();
  const got = [];
  History.load(new Date(2026, 11, 26), (items) => got.push(items));
  requests[0].reply(null, dayPage(2));
  requests[1].reply(null, feed([[1968, 'Apollo 8 returns safely\nto Earth after orbiting the Moon. '], [1700, '  \n'], DARWIN]));
  assert.equal(requests[2].url.split('&q=')[1], APOLLO[1] + '\n' + DARWIN[1]);
  requests[2].reply(null, translated([APOLLO_VI, DARWIN_VI]));
  assert.deepEqual(got[0].map((i) => i.year), [1968, 1901, 1900, 1831]);
  assert.equal(kv['history.12-26'].partial, undefined);          // two lines sent, two back: complete
});
