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
 *   node tools/shots.js http://127.0.0.1:8810 --out /tmp/shots --theme aero    # another theme (settings.theme)
 *   node tools/shots.js http://127.0.0.1:8810 --themes        # app/img/theme/*.jpg, the pictures in Cài đặt → Chủ đề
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
const theme = opt('theme', 'classic');
if (!base) { console.error('usage: node tools/shots.js <preview URL> [--wall dusk|bing|sample] [--out dir] [--only part-of-name] [--theme aero|tvosCrystal|tvosClear|tvos|rainbow|rainbowNight|rainbowWood]'); process.exit(2); }

const BIRTHDAY = { profile: { birthdays: [{ name: 'Mẹ', day: 4, month: 1, lunar: false }] } };
const DUSK = fs.readFileSync(path.join(__dirname, 'shots-wall.jpg'));
const LOOKS = ['classic', 'aero', 'tvosCrystal', 'tvosClear', 'tvos', 'rainbow', 'rainbowNight', 'rainbowWood'];
const OWN = path.join(__dirname, '..', 'docs', 'themes', 'cam-thach.json');   // a theme file as anyone can open it
// Web sites that do not exist (.example, a private address), with icons drawn here: [name, as typed on the phone, url, icon]
const SITES = (paper, host, house) => [
  [paper, host, 'https://' + host + '/', '<rect width="180" height="180" fill="#f4b63f"/><circle cx="90" cy="108" r="36" fill="#fff8e6"/><path d="M90 52V34M50 68L38 56M130 68l12-12" stroke="#fff8e6" stroke-width="10" stroke-linecap="round"/><path d="M0 112h180v68H0z" fill="#c4562f"/>'],
  [house, '192.168.1.5:8123', 'http://192.168.1.5:8123/', '<rect width="180" height="180" fill="#2b7a78"/><path d="M90 40L36 88v52h38v-34h32v34h38V88z" fill="#eafaf6"/>']
];
const KEEP = ['9Ur5IzDKqV.TizenYouTube', 'org.tizen.netflix-app', 'OxWOiJOOyr.vtv'];

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await findPlaywright().chromium.launch();
  const problems = [];
  let app = null, page = null;

  /** settings: stored settings on top of the wallpaper's; store: other elegantframe.* keys ({home: [ids]}). */
  async function begin(settings, store, before) {
    if (app) { problems.push.apply(problems, app.errors); await app.close(); }
    const s = Object.assign(wall === 'bing' ? { wallpaper: 'photo', wallpaperEvery: 180 } : { wallpaper: 'family', wallpaperEvery: 0 }, { theme }, settings);
    app = await openApp(browser, base, { settings: s, store: Object.assign({}, BIRTHDAY, store), allow: wall === 'bing' ? /bing\.com|wikipedia\.org|translate\.googleapis/ : /wikipedia\.org|translate\.googleapis/, settle: 400, before: async (pg) => {
      if (wall === 'dusk') await pg.route('**/img/sample/1.jpg', (r) => r.fulfill({ status: 200, contentType: 'image/jpeg', body: DUSK }));
      if (before) await before(pg);
    } });
    page = app.page;
    if (s.wallpaper !== 'black') {   // the photo is up and its crossfade is over
      await page.waitForFunction(() => document.body.classList.contains('photoWall'), null, { timeout: 30000 }).catch(() => problems.push('no wallpaper came up'));
      await page.waitForTimeout(/aero|tvos/.test(s.theme) ? 3000 : 2000);   // the glass follows the crossfade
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

  /** The left part of Thời tiết, where cards fill the screen and one has the focus, as small as the tile it is for (.thTile). */
  async function themePictures() {
    const dir = path.join(__dirname, '..', 'app', 'img', 'theme');
    fs.mkdirSync(dir, { recursive: true });
    for (const look of LOOKS) {
      await begin({ theme: look });
      await toWx();
      await page.waitForTimeout(700);
      const png = await page.screenshot({ clip: { x: 76, y: 34, width: 1190, height: 1019 } });
      const jpg = await page.evaluate(async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const c = document.createElement('canvas'), g = c.getContext('2d');
        c.width = 182;
        c.height = 156;
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, 0, 0, 182, 156);
        return c.toDataURL('image/jpeg', 0.9).split(',')[1];
      }, 'data:image/png;base64,' + png.toString('base64'));
      fs.writeFileSync(path.join(dir, look + '.jpg'), Buffer.from(jpg, 'base64'));
      console.log('app/img/theme/' + look + '.jpg');
    }
  }

  /**
   * The theme editor of the setup page (the page itself, with no TV behind it) with the theme file OWN open: on a phone or
   * a laptop, showing the scene behind this button.
   */
  async function editor(name, device, locale, button) {
    if (only && name.indexOf(only) === -1) return;
    const ctx = await browser.newContext(Object.assign({ locale }, device));
    const pg = await ctx.newPage();
    pg.on('pageerror', (e) => problems.push('editor: ' + (e.stack || e.message)));
    await pg.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ state: { birthdays: [], config: { settings: {}, themes: [] } } }) }));
    await pg.goto(base.replace(/\/$/, '') + '/service/setup.html');
    await pg.fill('#pin', '123456');
    await pg.click('#go');
    await pg.setInputFiles('#themeFile', OWN);
    await pg.waitForFunction(() => !document.getElementById('sendTheme').disabled);
    await pg.click(button);
    await pg.waitForTimeout(1200);
    await pg.screenshot({ path: path.join(out, name + '.jpg'), type: 'jpeg', quality: 88 });
    console.log(name + '.jpg');
    await ctx.close();
  }

  /** The setup page with the web sites of SITES typed in and saved. */
  async function sitesOnPhone(name, device, locale, sites) {
    if (only && name.indexOf(only) === -1) return;
    const ctx = await browser.newContext(Object.assign({ locale }, device));
    const pg = await ctx.newPage();
    pg.on('pageerror', (e) => problems.push('sites: ' + (e.stack || e.message)));
    await pg.route('**/api/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ state: { birthdays: [], sites: [], config: { settings: {}, themes: [] } } }) }));
    await pg.goto(base.replace(/\/$/, '') + '/service/setup.html');
    await pg.fill('#pin', '123456');
    await pg.click('#go');
    for (const site of sites) {
      await pg.click('#addSite');
      await pg.fill('.site:last-child .n', site[0]);
      await pg.fill('.site:last-child .u', site[1]);
    }
    await pg.click('#saveSites');
    await pg.waitForFunction(() => document.getElementById('siteMsg').className === 'ok');
    await pg.evaluate(() => { const r = document.getElementById('siteMsg').parentNode.getBoundingClientRect(); window.scrollBy(0, r.bottom + 16 - window.innerHeight); });
    await pg.waitForTimeout(400);
    await pg.screenshot({ path: path.join(out, name + '.jpg'), type: 'jpeg', quality: 88 });
    console.log(name + '.jpg');
    await ctx.close();
  }

  /** The TV with those web sites: in "Tất cả ứng dụng", the focus on the first one, and that one in the Home row. */
  async function sitesOnTv(end, language, sites) {
    if (only && ('drawer-sites' + end).indexOf(only) === -1 && ('home-sites' + end).indexOf(only) === -1) return;
    const profile = Object.assign({ sites: sites.map((s) => ({ name: s[0], url: s[2], added: Date.parse('2026-12-24T12:00:00+07:00') })) }, BIRTHDAY.profile);
    await begin({ language }, { profile, home: ['web:' + sites[0][2]].concat(KEEP) }, async (pg) => {
      for (const site of sites) {
        await pg.route(site[2] + 'apple-touch-icon.png', async (r) => r.fulfill({ status: 200, contentType: 'image/png', body: await icon(site[3]) }));
      }
    });
    await shot('home-sites' + end, 1200);
    await tap('ArrowDown');
    const at = await page.evaluate((name) => Array.from(document.querySelectorAll('#drawer .drName'), (e) => e.textContent).indexOf(name), sites[0][0]);
    if (at === -1) problems.push('no tile "' + sites[0][0] + '"');
    for (let i = 0; i < Math.floor(at / 8); i++) await tap('ArrowDown');   // 8 tiles a row
    for (let i = 0; i < at % 8; i++) await tap('ArrowRight');
    await shot('drawer-sites' + end, 1200);
  }

  async function icon(drawing) {
    const pg = await browser.newPage({ viewport: { width: 180, height: 180 } });
    await pg.setContent('<body style="margin:0"><svg width="180" height="180" style="display:block">' + drawing + '</svg>');
    const png = await pg.screenshot();
    await pg.close();
    return png;
  }

  async function finish() {
    problems.push.apply(problems, app.errors);
    await browser.close();
    if (problems.length) { console.error('PROBLEMS\n' + problems.join('\n')); process.exit(1); }
  }

  if (args.indexOf('--themes') !== -1) { await themePictures(); return finish(); }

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
  await row('Chủ đề'); await tap('Enter'); await tap('ArrowRight');
  await shot('settings-themes');
  await tap('Escape'); await row('Phiên bản');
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

  for (const look of LOOKS.slice(1)) {
    await begin({ theme: look });
    await tap('ArrowRight');
    await shot('home-' + look);
    await toWx();
    await shot('weather-' + look);
  }

  const own = Object.assign(JSON.parse(fs.readFileSync(OWN, 'utf8')), { id: 'own-shots' });
  await begin({ theme: own.id }, { themes: [own] });
  await tap('ArrowRight');
  await shot('home-own');
  await toWx();
  await shot('weather-own');
  const laptop = { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1.4 };
  const phone = { viewport: { width: 390, height: 760 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  for (const [end, locale] of [['', 'vi-VN'], ['-en', 'en-US']]) {
    await editor('theme-editor' + end, laptop, locale, '#sceneWx');
    await editor('theme-phone' + end, phone, locale, '#sceneHome');
    const sites = end ? SITES('Daily', 'daily.example', 'My home') : SITES('Báo Sáng', 'baosang.example', 'Ngôi nhà');
    await sitesOnPhone('sites-phone' + end, phone, locale, sites);
    await sitesOnTv(end, end ? 'en' : 'vi', sites);
  }

  await finish();
})().catch((e) => { console.error(e); process.exit(1); });
