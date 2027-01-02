'use strict';
// tools/tvdev.py check and pack, and the preview server, run for real with python3 on throw-away files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const TOOLS = path.join(ROOT, 'tools');
const PYTHON = process.env.PYTHON || 'python3';

function python(args, env) {
  const r = spawnSync(PYTHON, ['-B'].concat(args), { encoding: 'utf8', env: Object.assign({}, process.env, env) });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
function tvdev(args, env) { return python([path.join(TOOLS, 'tvdev.py')].concat(args), env); }
// Runs a function of tvdev.py with some of its module constants pointed at a temporary tree.
function tvdevWith(setup, call, args, env) {
  return python(['-c', 'import sys, os, json, argparse\nsys.path.insert(0, sys.argv[1])\nimport tvdev\n' + setup + '\n' + call,
    TOOLS].concat(args), env);
}

function tmpdir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elegantframe-tooling-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function write(dir, name, text) {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}
// check on one file holding the given text.
function check(t, name, text) { return tvdev(['check', write(tmpdir(t), name, text)]); }

test('check accepts the current tree', () => {
  const r = tvdev(['check']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /check: OK/);
});

test('check rejects flex/grid gap, also written with a space', (t) => {
  const r = check(t, 'a.css', '.row { display: flex; gap: 12px; }\n.grid {\n  gap : 8px 4px;\n}\n');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /a\.css:1: /);
  assert.match(r.out, /a\.css:3: /);
});

test('check rejects :has(', (t) => {
  const r = check(t, 'a.css', '.card:has(.focused) { opacity: 1; }\n');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /a\.css:1: .*:has\(\)/);
});

test('check rejects the other CSS that Chromium 69 lacks, one line each', (t) => {
  const lines = ['.a:focus-visible { color: red; }', '@container (min-width: 400px) { .a { color: red; } }',
    '.a { content-visibility: auto; }', '.a { overflow: clip; }', '.a { overflow-x:clip }', '.a { translate: 10px 0; }',
    '.a { scale: 1.1; }', '.a { rotate: 3deg; }', '.a { height: 100dvh; }', '.a { min-height: 50svh; }',
    '.a { margin-inline: 4px; }', '.a { padding-block-start: 4px; }', '.a { inline-size: 10px; }', '.a { inset: 0; }',
    '.a { aspect-ratio: 16 / 9; }', '.a { backdrop-filter: blur(4px); }', '.a { width: min(10px, 2vw); }',
    '.a { font-size: clamp(22px, 2vw, 40px); }', '.a:is(.b) { color: red; }', '.a { row-gap: 4px; }',
    '.a { grid-column-gap: 4px; }'];
  const r = check(t, 'a.css', lines.join('\n') + '\n');
  assert.equal(r.code, 1, r.out);
  lines.forEach((line, i) => assert.ok(r.out.includes('a.css:' + (i + 1) + ': '), 'not rejected: ' + line));
});

test('check leaves alone what only looks like it', (t) => {
  const r = check(t, 'a.css', ['.a { display: grid; grid-gap: 12px; grid-template-columns: repeat(3, minmax(0, 1fr)); }',
    '@media (min-aspect-ratio: 16/9) { .a { color: red; } }', '.a { box-shadow: inset 0 0 0 2px red; text-overflow: clip; }',
    '.a { transform: translate3d(10px, 0, 0) scale(1.1) rotate(2deg); transition: transform .2s; will-change: transform; }',
    '.a { --scale: 1.1; -webkit-line-clamp: 2; display: inline-block; max-width: calc(100vh - 10px); }',
    '.a { content: "gap: 0"; }', '.a { column-gap: 4px; /* check-ok: multi-column text */ }'].join('\n') + '\n');
  assert.equal(r.code, 0, r.out);
});

test('check ignores a banned word in a comment, trailing or over several lines', (t) => {
  const r = check(t, 'a.css', '.a { margin-right: 12px; /* instead of gap: 12px, no inset: either */ }\n' +
    '/* Chromium 69:\n   gap: 4px; :has(x) aspect-ratio: 1;\n*/\n.b { color: red; }\n');
  assert.equal(r.code, 0, r.out);
});

test('check rejects JS newer than ES2018 (?.)', (t) => {
  const r = check(t, 'a.js', 'var ok = 1;\nvar name = window.CONFIG?.name;\n');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /ES2018.*a\.js:2:/);
});

test('check accepts ES2018 itself', (t) => {
  const r = check(t, 'a.js', 'var f = async function (o) { var copy = { ...o }; await 1; return copy; };\n');
  assert.equal(r.code, 0, r.out);
});

test('check rejects calls that Chromium 69 does not have, unless marked check-ok', (t) => {
  const calls = ["s.replaceAll('a', 'b');", 'list.flat();', 'list.flatMap(f);', 'list.at(-1);', 'Object.fromEntries(pairs);',
    'structuredClone(o);', 'new AbortController();', 'new ResizeObserver(f);', 'Promise.allSettled(jobs);', 'queueMicrotask(f);'];
  const bad = check(t, 'a.js', calls.join('\n') + '\n');
  assert.equal(bad.code, 1, bad.out);
  calls.forEach((line, i) => assert.ok(bad.out.includes('a.js:' + (i + 1) + ': '), 'not rejected: ' + line));

  const fine = check(t, 'b.js', "var n = list.flat ? list.flat().length : 0; // check-ok: guarded\n" +
    "var text = 'x.replaceAll(y)'; // .at( in a comment\n/* structuredClone, in a block\n   comment */\nvar s = a.concat(b).format(c);\n");
  assert.equal(fine.code, 0, fine.out);
});

test('check reads the inline scripts and styles of a page, with the line numbers of the HTML file', (t) => {
  const r = check(t, 'index.html', ['<!DOCTYPE html>', '<html><head><style>', '  .a { gap: 4px; }', '</style></head><body>',
    '<script type="application/json">{"not": "javascript ?? at all"}</script>', '<script src="js/home.js"></script>',
    '<script>var fine = 1;</script>', '<script>', '  var name = stored ?? fallback;', '</script>',
    '<script>var last = list.at(-1);</script>', '</body></html>'].join('\n'));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /index\.html:3: /);      // CSS
  assert.match(r.out, /index\.html:9:\d+: /);  // syntax
  assert.match(r.out, /index\.html:11: /);     // API
  assert.doesNotMatch(r.out, /index\.html:[57]:/);
});

test('check holds the background service to ES5 (Node 4) and skips the phone page', (t) => {
  const dir = tmpdir(t);
  write(dir, 'js/a.js', 'const a = () => 1;\n');
  write(dir, 'service/setup.html', '<script>var a = b?.c;</script>\n');
  const service = write(dir, 'service/watch.js', "'use strict';\nvar http = require('http');\n");
  assert.equal(tvdev(['check', dir]).code, 0);

  fs.writeFileSync(service, 'const http = require("http");\nvar v = Object.values({});\n');
  const r = tvdev(['check', dir]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /ES5.*watch\.js:1:/);
  assert.match(r.out, /watch\.js:2: .*Object\.values/);
});

test('check needs no network once acorn is on the machine, and says so plainly when it cannot be fetched', (t) => {
  const file = write(tmpdir(t), 'a.js', 'var a = 1;\n');
  const registry = 'http://127.0.0.1:9';   // nothing answers there
  // The first test left acorn in tools/.cache, unless npm's own cache already had it.
  const cached = tvdev(['check', file], { npm_config_registry: registry });
  assert.equal(cached.code, 0, cached.out);

  // The same with no acorn anywhere: its home and npm's cache are empty folders.
  const none = tvdevWith('tvdev.ACORN_HOME = sys.argv[2]', 'tvdev.check(argparse.Namespace(paths=[sys.argv[3]]))',
    [tmpdir(t), file], { npm_config_registry: registry, npm_config_cache: tmpdir(t) });
  assert.equal(none.code, 1, none.out);
  assert.match(none.out, /KHÔNG kiểm tra được cú pháp JS/);
  assert.doesNotMatch(none.out, /Traceback/);
});

function names(wgt) {
  const r = python(['-c', 'import sys, json, zipfile\nprint(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))', wgt]);
  assert.equal(r.code, 0, r.out);
  return JSON.parse(r.out);
}

function read(wgt, name) {
  const r = python(['-c', 'import sys, zipfile\nsys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))', wgt, name]);
  assert.equal(r.code, 0, r.out);
  return r.out;
}

test('pack makes an unsigned zip of the app with config.xml at its root and the licence texts', (t) => {
  const wgt = path.join(tmpdir(t), 'out', 'ElegantFrame.wgt');
  const r = tvdev(['pack', '--out', wgt]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /CHƯA KÝ \(unsigned\)/);
  const list = names(wgt);
  assert.ok(list.includes('config.xml') && list.includes('index.html'), list.join(' '));
  assert.ok(list.includes('service/watch.js') && list.includes('js/platform.js'));
  // The package is what people receive: the MIT notice and the third-party notices are in it, whole.
  assert.ok(list.includes('LICENSE') && list.includes('NOTICE'), list.join(' '));
  for (const n of ['LICENSE', 'NOTICE']) assert.equal(read(wgt, n), fs.readFileSync(path.join(ROOT, n), 'utf8'), n);
  assert.match(read(wgt, 'LICENSE'), /Permission is hereby granted/);
  assert.deepEqual(list.filter((n) => /^(docs|tools|tests|backup|local|dist)\//.test(n)), []);
  assert.deepEqual(list.filter((n) => /\.map$|\.DS_Store$|signature\d*\.xml$|\\/.test(n)), []);
});

test('staging: the package is app/ with LICENSE and NOTICE, without maps or anything else of the repository', (t) => {
  const dir = tmpdir(t);
  write(dir, 'app/config.xml', '<widget id="x" version="9.8.7"><name>ElegantFrame</name></widget>\n');
  write(dir, 'app/index.html', '<title>ElegantFrame</title>\n');
  write(dir, 'app/js/a.js', 'var a = 1;\n');
  write(dir, 'app/js/a.js.map', '{}');
  write(dir, 'app/img/.DS_Store', '');
  write(dir, 'backup/tv-data-20260101-0900.json', '{"photos": []}');
  write(dir, 'LICENSE', 'MIT\n');
  write(dir, 'NOTICE', 'notices\n');
  const setup = "tvdev.APP, tvdev.DIST = (os.path.join(sys.argv[2], n) for n in ('app', 'dist'))";
  const packed = tvdevWith(setup, 'tvdev.pack(argparse.Namespace(out=None))', [dir]);
  assert.equal(packed.code, 0, packed.out);
  assert.deepEqual(names(path.join(dir, 'dist', 'ElegantFrame-9.8.7.wgt')), ['LICENSE', 'NOTICE', 'config.xml', 'index.html', 'js/a.js']);
});

test('debug without sdb ends in one plain line, not a traceback', (t) => {
  const r = tvdev(['debug', '--tv', '127.0.0.1'], { TIZEN_HOME: tmpdir(t) });
  assert.equal(r.code, 1);
  assert.match(r.out, /^Lỗi: chưa có sdb/);
  assert.doesNotMatch(r.out, /Traceback/);
});

// ---- tools/preview.py ---------------------------------------------------------------------------------------------

function allowedHosts() {
  const src = fs.readFileSync(path.join(TOOLS, 'preview.py'), 'utf8');
  return src.slice(src.indexOf('ALLOWED = ('), src.indexOf('\n)\n', src.indexOf('ALLOWED = ('))).match(/"[a-z0-9.-]+"/g).map((s) => s.slice(1, -1));
}

test('the preview proxy allows every host the page fetches', () => {
  const allowed = allowedHosts();
  const dir = path.join(ROOT, 'app', 'js');
  fs.readdirSync(dir).filter((n) => n.endsWith('.js')).forEach((n) => {
    const src = fs.readFileSync(path.join(dir, n), 'utf8');
    (src.match(/['"]https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+/g) || []).forEach((u) => {
      assert.ok(allowed.includes(u.slice(9)), n + ' fetches ' + u.slice(9) + ': add it to ALLOWED in tools/preview.py');
    });
  });
});

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function get(port, url) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: url }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ code: res.statusCode, text }));
    }).on('error', reject);
  });
}

test('preview serves app/ and refuses to proxy a host that is not on its list', async (t) => {
  const port = await freePort();
  const server = spawn(PYTHON, ['-u', path.join(TOOLS, 'preview.py'), String(port)], { stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => server.kill());
  await new Promise((resolve, reject) => {
    server.stdout.once('data', resolve);
    server.once('exit', () => reject(new Error('preview.py stopped')));
  });
  const page = await get(port, '/index.html');
  assert.equal(page.code, 200);
  assert.match(page.text, /<title>[^<]+<\/title>/);
  assert.equal((await get(port, '/js/platform.js')).code, 200);
  assert.equal((await get(port, '/proxy?u=' + encodeURIComponent('https://example.com/'))).code, 403);
  assert.equal((await get(port, '/proxy?u=' + encodeURIComponent('http://127.0.0.1:' + port + '/index.html'))).code, 403);
});

test('release: a tag that is not the version in app/config.xml stops the workflow before anything is packed', () => {
  const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  const steps = yml.split(/\n {6}- /).slice(1);
  const names = steps.map((s) => (/^name: (.*)/.exec(s) || /^uses: (.*)/.exec(s))[1]);
  const guard = names.findIndex((n) => /^Tag khớp phiên bản/.test(n));
  assert.notEqual(guard, -1, names.join(' | '));
  assert.ok(guard < names.findIndex((n) => /^Đóng gói bản chưa ký/.test(n)), 'the check comes before packing');
  assert.match(steps[guard], /if: startsWith\(github\.ref, 'refs\/tags\/'\)/);   // a run by hand has no tag to compare
  // The step's own script, run as GitHub would: with the right tag, with another, with a tag that has no "v".
  const script = steps[guard].split('run: |\n')[1].split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');
  const version = /<widget[^>]*\sversion="([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, 'app', 'config.xml'), 'utf8'))[1];
  const run = (tag) => spawnSync('bash', ['-e', '-c', script], { cwd: ROOT, encoding: 'utf8',
    env: Object.assign({}, process.env, { GITHUB_REF_NAME: tag, PYTHONDONTWRITEBYTECODE: '1' }) });
  assert.equal(run('v' + version).status, 0, run('v' + version).stderr);
  assert.equal(run(version).status, 0);
  const wrong = run('v9.9.9');
  assert.equal(wrong.status, 1);
  assert.match(wrong.stdout, /::error::Tag v9\.9\.9 .*phiên bản /);
  // One file, unsigned: the certificate authority in Tizen Studio ended on 2027-01-01.
  assert.doesNotMatch(yml, /signed\.wgt|tvdev\.py (setup|release)/);
  assert.match(yml, /files: dist\/ElegantFrame-\*\.wgt/);
});
