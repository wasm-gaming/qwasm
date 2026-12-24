// The built engine (dist/qwasm/qwasm.{js,wasm}) in Chromium, without the SDK.
// Data: QUAKE_DATA=<dir with pak0.pak, pak1.pak>, else LibreQuake in .tmp/librequake.
// SHOTS=<dir> also writes a picture of each step.
import { createRequire } from 'node:module';
import { createReadStream, existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = join(import.meta.dirname, '..');
const DATA = process.env.QUAKE_DATA ?? join(ROOT, '.tmp/librequake');
const SHOTS = process.env.SHOTS;

const IN_GAME = 1, IN_MENU = 2;

const PAGE = `<!doctype html><body style="margin:0;background:#000">
<canvas id="canvas" style="width:960px;height:540px;display:block"></canvas>
<script type="module">
import create from '/qwasm.js';
window.hooks = { persist: 0, quit: 0, fatal: [] };
window.pad = { index: 0, connected: true, mapping: 'standard', id: 'test', timestamp: 0,
  axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
navigator.getGamepads = () => [window.pad];
window.log = [];
window.start = async (args, config) => {
  const M = window.M = await create({ canvas: document.getElementById('canvas'),
    print: (t) => log.push(t), printErr: (t) => log.push(t),
    onPersist: () => hooks.persist++, onQuit: () => hooks.quit++, onFatal: (m) => hooks.fatal.push(m) });
  M.FS.mkdir('/id1'); M.FS.mkdir('/qwasm'); M.FS.mkdir('/qwasm/id1');
  for (const name of ['pak0.pak', 'pak1.pak']) {
    const r = await fetch('/data/' + name);
    if (r.ok) M.FS.writeFile('/id1/' + name, new Uint8Array(await r.arrayBuffer()));
  }
  if (config) M.FS.writeFile('/qwasm/id1/config.cfg', config);
  M.callMain(args);
};
window.cmd = (text, now = 0) => M.ccall('web_command', 'number', ['string', 'number'], [text, now]);
window.cvar = (name) => M.ccall('web_get_cvar', 'string', ['string'], [name]);
window.quakeStatus = () => M.ccall('web_status', 'number', [], []);
window.read = (path) => M.FS.readFile(path, { encoding: 'utf8' });
window.ready = true;
</script>`;

let browser, server, base;

before(async () => {
  assert.ok(existsSync(join(DATA, 'pak0.pak')), `no pak0.pak in ${DATA}: run scripts/fetch-librequake.sh`);
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
    const file = path.startsWith('/data/') ? join(DATA, path.slice(6)) : join(ROOT, 'dist/qwasm', path.slice(1));
    if (!existsSync(file)) return res.writeHead(404).end();
    const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
    res.writeHead(200, { 'content-type': type });
    createReadStream(file).pipe(res);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function boot(args = ['-winsize', '960', '540', '+map', 'start'], config) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('crash', () => page.errors.push('the page crashed'));
  await page.goto(base);
  await page.waitForFunction('window.ready');
  await page.evaluate(([a, c]) => start(a, c), [args, config]);
  if (args.includes('+map')) await until(page, `quakeStatus() & ${IN_GAME}`);
  await page.waitForTimeout(500);
  return page;
}

const until = (page, condition) => page.waitForFunction(condition, null, { timeout: 25_000 });
const shot = (page, name) => SHOTS && page.screenshot({ path: join(SHOTS, `${name}.png`) });
const size = (page) => page.evaluate(() => [M.canvas.width, M.canvas.height]);

async function press(page, ...buttons) {
  const set = (value) => page.evaluate(([b, v]) => b.forEach((i) => { pad.buttons[i] = { pressed: v, value: +v }; }), [buttons, value]);
  await set(true);
  await page.waitForTimeout(150);
  await set(false);
  await page.waitForTimeout(250);
}

/** The player's position and facing, as a saved game has them. */
async function player(page) {
  const text = await page.evaluate(() => { cmd('save probe', 1); return read('/qwasm/id1/probe.sav'); });
  const block = text.split('\n{\n').find((b) => /"classname" "player"/.test(b));
  const vector = (key) => (block.match(new RegExp(`"${key}" "([^"]+)"`)) ?? [, '0 0 0'])[1].trim().split(/\s+/).map(Number);
  return { origin: vector('origin'), angles: vector('v_angle') };
}

describe('engine', { concurrency: 3 }, () => {
  test('saves while paused, and loads it back', async () => {
    const page = await boot();
    const before = await player(page);
    const saved = await page.evaluate(() => {
      M.ccall('web_pause', null, ['number'], [1]);
      const persisted = hooks.persist;
      cmd('save s0', 1);
      return { text: read('/qwasm/id1/s0.sav'), called: hooks.persist - persisted };
    });
    assert.equal(saved.called, 1, 'onPersist is called once');
    assert.match(saved.text, /^5\n/);
    assert.match(saved.text, /\}\n$/, 'the file is complete');

    await page.evaluate(() => {
      M.ccall('web_pause', null, ['number'], [0]);
      pad.axes[1] = -1;
    });
    await page.waitForTimeout(700);
    await page.evaluate(() => { pad.axes[1] = 0; });
    await page.waitForTimeout(400);
    const moved = await player(page);
    assert.notDeepEqual(moved.origin.map(Math.round), before.origin.map(Math.round), 'the left stick moves');

    await page.evaluate(() => cmd('load s0'));
    await page.waitForTimeout(500);
    await until(page, `quakeStatus() & ${IN_GAME}`);
    await page.waitForTimeout(500);
    const loaded = await player(page);
    loaded.origin.forEach((v, i) => assert.ok(Math.abs(v - before.origin[i]) < 8, `back at ${before.origin}: ${loaded.origin}`));
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('nothing runs while paused', async () => {
    const page = await boot();
    // The head of a saved game: the level's clock is in it
    const frame = () => page.evaluate(() => { cmd('save probe', 1); return read('/qwasm/id1/probe.sav').split('\n').slice(0, 22).join('|'); });
    await page.evaluate(() => M.ccall('web_pause', null, ['number'], [1]));
    const first = await frame();
    await page.waitForTimeout(600);
    assert.equal(await frame(), first);
    await page.evaluate(() => M.ccall('web_pause', null, ['number'], [0]));
    await page.waitForTimeout(600);
    assert.notEqual(await frame(), first);
    await page.close();
  });

  test('changes size while playing', async () => {
    const page = await boot();
    assert.deepEqual(await size(page), [960, 540]);
    for (const [ask, got] of [
      [[1280, 720], [1280, 720]], [[640, 480], [640, 480]], [[1290, 721], [1288, 720]],
      [[100, 100], [320, 200]], [[5000, 5000], [2040, 1536]], [[2040, 874], [2040, 874]], [[960, 540], [960, 540]],
    ]) {
      await page.evaluate(([w, h]) => M.ccall('web_set_size', null, ['number', 'number'], [w, h]), ask);
      await page.waitForTimeout(500);
      assert.deepEqual(await size(page), got);
      await page.locator('#canvas').evaluate((c, [w, h]) => { c.style.height = `${960 * h / w}px`; }, got);
      await shot(page, `size-${got.join('x')}`);
    }
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('the gamepad works the menus, and Select + Start is left to the page', async () => {
    const page = await boot(undefined, 'bind AUX1 "scr_uiscale 1"\n');
    const status = () => page.evaluate(() => quakeStatus());

    assert.equal(await page.evaluate(() => cvar('scr_uiscale')), '0');
    await press(page, 0);
    assert.equal(await page.evaluate(() => cvar('scr_uiscale')), '1', 'a button runs what it is bound to');
    await page.evaluate(() => cmd('scr_uiscale 0', 1));

    await press(page, 8, 9);
    assert.equal(await status() & IN_MENU, 0, 'Select + Start does not open the menu');
    await press(page, 9);
    assert.equal(await status() & IN_MENU, IN_MENU, 'Start opens the menu');
    await shot(page, 'menu');
    await press(page, 1);
    assert.equal(await status() & IN_MENU, 0, 'B closes it');

    const before = await player(page);
    await page.evaluate(() => { pad.axes[2] = 1; });
    await page.waitForTimeout(400);
    await page.evaluate(() => { pad.axes[2] = 0; });
    await page.waitForTimeout(300);
    assert.notEqual((await player(page)).angles[1], before.angles[1], 'the right stick turns');

    await press(page, 9);
    await press(page, 12);          // up from the first entry: Quit
    await press(page, 0);
    await shot(page, 'quit');
    assert.equal(await page.evaluate(() => hooks.quit), 0);
    await press(page, 0);
    assert.equal(await page.evaluate(() => hooks.quit), 1, 'A answers yes');
    assert.deepEqual(await page.evaluate(() => hooks.fatal), []);
    await page.close();
  });

  test('settings: variables, config.cfg and the console', async () => {
    const page = await boot(undefined, 'sensitivity "7"\n');
    const result = await page.evaluate(() => {
      const before = cvar('sensitivity');
      const set = (n, v) => M.ccall('web_set_cvar', 'number', ['string', 'string'], [n, v]);
      const known = set('volume', '0.25'), unknown = set('nonsense', '1');
      M.ccall('web_write_config', null, [], []);
      return { before, known, unknown, missing: cvar('nonsense'), config: read('/qwasm/id1/config.cfg') };
    });
    assert.equal(+result.before, 7);
    assert.equal(result.known, 1);
    assert.equal(result.unknown, 0);
    assert.ok(!result.missing);
    assert.match(result.config, /volume "0\.25/);
    assert.match(result.config, /joy_deadzone/);
    await page.evaluate(() => cmd('toggleconsole'));
    await page.waitForTimeout(900);
    await shot(page, 'console');
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('says when it cannot go on', async () => {
    const empty = await browser.newPage();
    await empty.goto(base);
    await empty.waitForFunction('window.ready');
    await empty.route('**/data/*', (route) => route.fulfill({ status: 404 }));
    await empty.evaluate(() => start([]).catch(() => {}));
    assert.equal(await empty.evaluate(() => hooks.fatal.length), 1);
    await empty.close();
  });
});
