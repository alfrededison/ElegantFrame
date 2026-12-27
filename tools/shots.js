#!/usr/bin/env node
/*
 * Chụp từng màn hình của app (1920×1080) vào docs/screens/, cho README. Dùng chung trang với tools/walk.js.
 * Chỉ "ngày này năm xưa" (Wikipedia) đi qua proxy của preview.
 *
 *   python3 tools/preview.py 8810 &
 *   node tools/shots.js http://127.0.0.1:8810                 # wallpaper: tools/shots-wall.jpg as a family photo
 *   node tools/shots.js http://127.0.0.1:8810 --wall bing     # a Bing photo of the day through the preview's proxy
 *   node tools/shots.js http://127.0.0.1:8810 --wall sample   # the bundled sample photos as they are
 *   node tools/shots.js http://127.0.0.1:8810 --out /tmp/shots --only weather
 *
 * tools/shots-wall.jpg is a dusk landscape drawn by a script for this purpose (no photographer, the project's own
 * licence), so the screenshots can be published; a Bing photo belongs to its photographer.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { findPlaywright, openApp, toSettingsRow } = require('./walk.js');

const args = process.argv.slice(2);
const opt = (name, def) => (args.indexOf('--' + name) === -1 ? def : args[args.indexOf('--' + name) + 1]);
const base = args.find((a) => /^https?:\/\//.test(a));
const out = path.resolve(opt('out', path.join(__dirname, '..', 'docs', 'screens')));
const wall = opt('wall', 'dusk');
const only = opt('only', '');
if (!base) { console.error('usage: node tools/shots.js <preview URL> [--wall dusk|bing|sample] [--out dir] [--only part-of-name]'); process.exit(2); }

const BIRTHDAY = { profile: { birthdays: [{ name: 'Mẹ', day: 4, month: 1, lunar: false }] } };
const DUSK = fs.readFileSync(path.join(__dirname, 'shots-wall.jpg'));
const KEEP = ['9Ur5IzDKqV.TizenYouTube', 'org.tizen.netflix-app', 'OxWOiJOOyr.vtv'];

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await findPlaywright().chromium.launch();
  const problems = [];
  let app = null, page = null;

  /** settings: stored settings on top of the wallpaper's; store: other elegantframe.* keys ({home: [ids]}). */
  async function begin(settings, store) {
    if (app) { problems.push.apply(problems, app.errors); await app.close(); }
    const s = Object.assign(wall === 'bing' ? { wallpaper: 'photo', wallpaperEvery: 180 } : { wallpaper: 'family', wallpaperEvery: 0 }, settings);
    app = await openApp(browser, base, { settings: s, store: Object.assign({}, BIRTHDAY, store), allow: wall === 'bing' ? /bing\.com|wikipedia\.org|translate\.googleapis/ : /wikipedia\.org|translate\.googleapis/, settle: 400, before: async (pg) => {
      if (wall === 'dusk') await pg.route('**/img/sample/1.jpg', (r) => r.fulfill({ status: 200, contentType: 'image/jpeg', body: DUSK }));
    } });
    page = app.page;
    if (s.wallpaper !== 'black') {   // the photo is up and its crossfade is over
      await page.waitForFunction(() => document.body.classList.contains('photoWall'), null, { timeout: 30000 }).catch(() => problems.push('no wallpaper came up'));
      await page.waitForTimeout(2000);
    }
  }
  const tap = async (k, n) => { for (let i = 0; i < (n || 1); i++) await page.keyboard.press(k); };
  const toWx = async () => { await tap('ArrowUp'); await tap('ArrowRight'); };   // from the Home row, by way of the tabs
  const toCal = async () => { await tap('ArrowUp'); await tap('ArrowLeft'); };
  const history = () => page.waitForSelector('#cdHistory .hItem', { timeout: 15000 }).catch(() => {});   // "ngày này năm xưa", when Wikipedia answers
  const row = async (label) => { if (!await toSettingsRow(page, label)) problems.push('no settings row "' + label + '"'); };
  async function shot(name, settle) {
    if (only && name.indexOf(only) === -1) return;
    await page.waitForTimeout(settle === undefined ? 700 : settle);
    await page.screenshot({ path: path.join(out, name + '.jpg'), type: 'jpeg', quality: 88 });
    console.log(name + '.jpg');
  }

  await begin();
  await tap('ArrowRight');
  await shot('home');
  await tap('ArrowUp');
  await shot('home-tabs');
  await tap('ArrowDown'); await tap('ArrowRight', 6);
  await shot('home-settings');
  await tap('Escape'); await toCal(); await history();
  await shot('calendar');
  await tap('Enter');
  await shot('day-detail');
  await tap('Escape'); await tap('Escape'); await page.waitForTimeout(500);   // the month, then the tabs
  await toWx();
  await shot('weather');
  await tap('ArrowRight', 3);
  await shot('weather-day3');
  await tap('Escape'); await page.waitForTimeout(500); await tap('Escape', 2);
  await tap('ArrowDown'); await tap('ArrowRight');
  await shot('drawer', 1200);
  await tap('ArrowDown', 3);
  await shot('drawer-inputs');
  await tap('Escape');
  // "Tất cả ứng dụng", newest first (green in the drawer), and back to the sort by name.
  await tap('ArrowDown'); await tap('g');
  await shot('drawer-recent', 1200);
  await tap('g'); await tap('Escape');
  // Choosing the apps of the Home row (red in the drawer): one off, another on, the focus on a third.
  await tap('ArrowDown'); await tap('r'); await tap('ArrowRight', 3); await tap('Enter'); await tap('ArrowRight'); await tap('Enter'); await tap('ArrowDown');
  await shot('pick', 1200);
  await tap('ArrowUp'); await tap('Enter'); await tap('ArrowLeft'); await tap('Enter'); await tap('Escape', 2);   // as it was
  // Arranging the Home row (yellow in the drawer): at rest, then with an app in hand.
  await tap('Escape'); await tap('ArrowRight', 2); await tap('ArrowDown'); await tap('y');
  await shot('arrange');
  await tap('Enter'); await tap('ArrowRight');
  await shot('arrange-held');
  await tap('ArrowLeft'); await tap('Enter'); await tap('Escape', 2);
  await tap('ArrowRight', 7); await tap('Enter');
  await shot('settings-groups');
  await row('Kiểu hình nền');
  await shot('settings');
  await row('Phiên bản');
  await shot('settings-info');
  await row('Điện thoại / máy tính'); await tap('Enter');
  await shot('setup');
  await tap('Escape'); await row('Chọn hình nền'); await tap('Enter');
  await shot('gallery', 2500);
  await tap('Enter');
  await shot('gallery-menu');

  await begin({ language: 'en' });
  await shot('home-en');
  await toWx();
  await shot('weather-en');
  await tap('Escape'); await page.waitForTimeout(500); await toCal(); await history();
  await shot('calendar-en');
  await tap('Escape'); await page.waitForTimeout(500); await tap('Escape', 2); await tap('ArrowRight', 7); await tap('Enter');
  await row('Wallpaper type');
  await shot('settings-en');

  await begin({ wallpaper: 'black' });
  await shot('home-black');
  await toWx();
  await shot('weather-black');
  await tap('Escape'); await page.waitForTimeout(500); await tap('Escape', 2); await tap('ArrowDown');
  await shot('drawer-black', 1200);

  await begin(null, { home: KEEP });   // a Home row of three apps
  await shot('home-3apps');

  problems.push.apply(problems, app.errors);
  await browser.close();
  if (problems.length) { console.error('PROBLEMS\n' + problems.join('\n')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
