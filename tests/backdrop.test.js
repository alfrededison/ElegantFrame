'use strict';
// The wallpaper photo library (Bing photos of the day, kept across days).
const test = require('node:test');
const assert = require('node:assert/strict');

const { Backdrop } = require('../app/js/backdrop.js');

test('photo library: one entry per photo across Bing markets, newest kept, no CJK captions', () => {
  const p = (id, date, title) => ({ url: 'https://www.bing.com/th?id=OHR.' + id + '_1920x1080.jpg', date, title });
  const fresh = [p('Bridge_ROW1', '2026-10-21', 'Cầu Nguyễn Hoàng'), p('Bridge_EN-US2', '2026-10-21', 'Nguyen Hoang Bridge')];
  const old = [p('Sloth_ROW3', '2026-10-20', 'Sloth'), p('Momiji_JA-JP4', '2026-10-19', '蔦沼, 青森県')];
  const out = Backdrop.merge(fresh, old);
  assert.deepEqual(out.map((x) => x.title), ['Cầu Nguyễn Hoàng', 'Sloth', '']);
  const many = [];
  for (let i = 0; i < 150; i++) many.push(p('P' + i + '_ROW', '2026-' + String(1 + (i % 9)).padStart(2, '0') + '-' + String(1 + (i % 28)).padStart(2, '0'), 't'));
  const capped = Backdrop.merge(many, []);
  assert.equal(capped.length, 120);
  assert.ok(capped[0].date >= capped[119].date);
});

test('photo library: a deleted photo stays away, from the stored list, from Bing and in every market', () => {
  const data = {}, image = (id, market) => ({ urlbase: '/th?id=OHR.' + id + '_' + market, copyright: id + ' (© X)', startdate: '20261021' });
  let online = true;
  global.Platform = {
    store: { get: (k, d) => (k in data ? JSON.parse(data[k]) : d), set: (k, v) => { data[k] = JSON.stringify(v); } },
    getJSON: (url, cb) => {
      const market = /mkt=([^&]+)/.exec(url)[1];
      if (online) cb(null, { images: [image('Bridge', market + '1'), image('Sloth', market + '2')] }); else cb(new Error('offline'));
    }
  };
  const titles = () => { let out; Backdrop.pool('bing', (list) => { out = list.map((p) => p.title).sort(); }); return out; };
  assert.deepEqual(titles(), ['Bridge', 'Sloth']);
  Backdrop.hide({ url: 'https://www.bing.com/th?id=OHR.Bridge_EN-US9_1920x1080.jpg' });
  assert.deepEqual(titles(), ['Sloth']);                       // the list of today, as stored
  const nextDay = () => { const s = JSON.parse(data['photos.pool']); s.day = '2000-01-01'; data['photos.pool'] = JSON.stringify(s); };
  nextDay();
  online = false;
  assert.deepEqual(titles(), ['Sloth']);
  online = true;
  assert.deepEqual(titles(), ['Sloth']);                       // asked again: Bing still has it
  assert.equal(JSON.parse(data['photos.pool']).photos.length, 1);
  data['photos.hidden'] = '"broken"';
  assert.deepEqual(titles(), ['Sloth']);
  delete global.Platform;
});
