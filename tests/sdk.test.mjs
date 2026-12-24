// The SDK on the built engine, in Chromium. Data: browser.mjs.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { serve, shot } from './browser.mjs';

const PAGE = `<!doctype html><body style="margin:0;background:#000">
<div id="stage" style="width:960px;height:540px"></div>
<script type="module">
import QwasmSDK, * as sdk from '/qwasm.sdk.js';
const pak = (name) => async () => { const r = await fetch('/data/' + name); return r.ok ? r.arrayBuffer() : null; };
window.sdk = sdk;
window.events = [];
window.pad = { index: 0, connected: true, mapping: 'standard', id: 'test', timestamp: 0,
  axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
navigator.getGamepads = () => [window.pad];
window.make = (init = {}) => new QwasmSDK({ assets: { pak0: pak('pak0.pak'), pak1: pak('pak1.pak') }, mount: document.getElementById('stage'), ...init });
window.start = async (options, init, controls) => {
  const engine = make(init);
  for (const type of ['start', 'error', 'exit', 'pause', 'resume', 'saves', 'settings', 'pointer', 'quit'])
    engine.on(type, ({ detail }) => events.push([type, detail instanceof Error ? detail.message : detail]));
  window.play = await engine.start(options);
  if (controls) play.setControls(controls);
};
window.canvas = () => document.querySelector('canvas');
window.values = async () => Object.fromEntries(Object.entries(await play.config()).map(([k, p]) => [k, p.value]));
window.stored = async (path) => {
  let dir = await navigator.storage.getDirectory();
  const parts = path.split('/'); const name = parts.pop();
  for (const part of parts) dir = await dir.getDirectoryHandle(part);
  return (await (await dir.getFileHandle(name)).getFile()).text();
};
/** A saved game as plain data, which is what can leave the page. */
window.plain = ({ savedAt, thumbnail, ...save }) => ({ ...save, recent: Date.now() - savedAt < 60_000, pictured: thumbnail?.size > 5_000 });
window.ready = true;
</script>`;

let site;
before(async () => { site = await serve(PAGE); });
after(() => site?.close());

/** Its own browser profile: OPFS is kept in it. */
async function profile() {
  const context = await site.browser.newContext({ viewport: { width: 960, height: 540 } });
  context.open = async () => {
    const page = await context.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    page.on('crash', () => page.errors.push('the page crashed'));
    await page.goto(site.url);
    await page.waitForFunction('window.ready');
    return page;
  };
  return context;
}

const playing = async (page) => {
  await page.waitForFunction('play.status.inGame', null, { timeout: 25_000 });
  await page.waitForTimeout(400);
};
const count = (page, type) => page.evaluate((t) => events.filter(([e]) => e === t).length, type);

/** The player's place, from a save of its own. */
const origin = (page) => page.evaluate(async () => {
  await play.save('probe');
  const text = await stored(play.storagePath + '/probe.sav');
  return text.split('\n{\n').find((b) => /"classname" "player"/.test(b)).match(/"origin" "([^"]+)"/)[1].trim().split(/\s+/).map(Number);
});
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

describe('sdk', { concurrency: 3 }, () => {
  test('a game saved in one visit is there in the next', async () => {
    const context = await profile();
    let page = await context.open();
    assert.deepEqual(await page.evaluate(() => sdk.readSaves('quake')), []);
    await page.evaluate(() => start({ skill: 2 }, { storage: { namespace: 'quake' } }));
    await playing(page);
    const saved = await page.evaluate(async () => { play.pause('menu'); return plain(await play.save('s3')); });
    assert.equal(saved.slot, 's3');
    assert.equal(saved.map, 'start');
    assert.equal(saved.skill, 2);
    assert.ok(saved.title.length > 2);
    assert.ok(saved.recent && saved.pictured, 'with its date and its picture');
    assert.equal(await page.evaluate(() => play.storagePath), 'qwasm/quake');
    assert.deepEqual(page.errors, []);
    await page.close();

    page = await context.open();
    assert.deepEqual(await page.evaluate(async () => (await sdk.readSaves('quake')).map(plain)), [saved]);
    await page.evaluate(() => start({ load: 's3' }, { storage: { namespace: 'quake' } }));
    await playing(page);
    assert.deepEqual(await page.evaluate(() => play.listSaves().map(plain)), [saved]);
    await page.evaluate(() => play.deleteSave('s3'));
    assert.deepEqual(await page.evaluate(() => play.listSaves()), []);
    assert.deepEqual(await page.evaluate(() => sdk.readSaves('quake')), []);
    await assert.rejects(page.evaluate(() => play.load('s3')), /no saved game/);
    assert.deepEqual(page.errors, []);
    await context.close();
  });

  test('another level, in place', async () => {
    const context = await profile();
    const page = await context.open();
    await page.evaluate(() => start({ map: 'start' }));
    await playing(page);
    const map = await page.evaluate(() => play.levels.find((level) => level.endsWith('e1m1')));
    await page.evaluate((level) => play.restart({ map: level, skill: 0 }), map);
    await page.waitForTimeout(1500);
    await playing(page);
    const saved = await page.evaluate(async () => plain(await play.save('s0')));
    assert.equal(saved.map, map);
    assert.equal(saved.skill, 0);
    assert.equal(await count(page, 'start'), 2);
    assert.deepEqual(page.errors, []);
    await context.close();
  });

  test('keys, by position, and rebinding', async () => {
    const context = await profile();
    const page = await context.open();
    await page.evaluate(() => start({ map: 'start' }));
    await playing(page);
    const walk = async (code, key) => {
      const from = await origin(page);
      const press = (type) => page.evaluate(([t, c, k]) => {
        const event = new KeyboardEvent(t, { code: c, key: k, bubbles: true, cancelable: true });
        for (const name of ['keyCode', 'which']) Object.defineProperty(event, name, { get: () => k.toUpperCase().charCodeAt(0) });
        window.dispatchEvent(event);
      }, [type, code, key]);
      await press('keydown');
      await page.waitForTimeout(400);
      await press('keyup');
      await page.waitForTimeout(400);
      return distance(from, await origin(page));
    };
    assert.ok(await walk('KeyW', 'w') > 20, 'W walks');
    assert.ok(await walk('KeyS', 's') > 20, 'S walks back');
    assert.ok(await walk('KeyW', 'z') > 20, 'so does the key in its place on a French keyboard');
    assert.ok(await walk('KeyS', 's') > 20);
    await page.evaluate(() => play.setControls({ keys: { forward: 'KeyI' } }));
    assert.ok(await walk('KeyW', 'w') < 2, 'W is free');
    assert.ok(await walk('KeyI', 'i') > 20, 'I walks');
    await page.evaluate(() => play.setControls({}));
    assert.ok(await walk('KeyS', 's') > 20);
    assert.ok(await walk('KeyW', 'w') > 20, 'and back to the defaults');
    assert.deepEqual(page.errors, []);
    await context.close();
  });

  test("settings: the host's win, and Quake's own menu is heard", async () => {
    const context = await profile();
    let page = await context.open();
    await page.evaluate(() => start({ map: 'start' }, { config: { volume: 0.3 } }));
    await playing(page);
    await page.evaluate(() => play.flushSaves());
    assert.equal(await count(page, 'settings'), 0, 'nothing changed on its own');
    let config = await page.evaluate(() => stored('qwasm/default/config.cfg'));
    assert.match(config, /volume "0\.3/);
    assert.match(config, /gamma "0\.8/);
    assert.match(config, /"SPACE" "\+jump"/i);
    assert.match(config, /"AUX8" "\+attack"/);
    assert.doesNotMatch(config, /"CTRL"|"ALT"/);

    await page.evaluate(() => play.config({ volume: 0.5, invertLook: true }));
    await page.evaluate(() => play.flushSaves());
    config = await page.evaluate(() => stored('qwasm/default/config.cfg'));
    assert.match(config, /volume "0\.5/);
    assert.match(config, /m_pitch "-0\.022/);
    assert.equal(await count(page, 'settings'), 0);

    // Options > the row of the volume of the effects: one step to the left
    for (const key of ['Escape', 'ArrowDown', 'ArrowDown', 'Enter', ...Array(7).fill('ArrowDown'), 'ArrowLeft']) {
      await page.keyboard.press(key, { delay: 60 });
      await page.waitForTimeout(60);
    }
    await shot(page, 'options');
    await page.evaluate(() => play.flushSaves());
    assert.deepEqual(await page.evaluate(() => events.filter(([e]) => e === 'settings')), [['settings', { volume: 0.4 }]]);
    assert.equal((await page.evaluate(() => values())).volume, 0.4);
    assert.deepEqual(page.errors, []);
    await page.close();
    await context.close();
  });

  test('the picture follows its box, also while paused', async () => {
    const context = await profile();
    const page = await context.open();
    await page.evaluate(() => start({ map: 'start' }));
    await playing(page);
    const picture = () => page.evaluate(() => [canvas().width, canvas().height, canvas().clientWidth, canvas().clientHeight]);
    assert.deepEqual(await picture(), [960, 540, 960, 540]);
    await page.evaluate(() => { document.getElementById('stage').style.width = '720px'; });
    await page.waitForTimeout(500);
    assert.deepEqual(await picture(), [720, 540, 720, 540]);
    await page.evaluate(() => { play.pause('menu'); document.getElementById('stage').style.width = '960px'; });
    await page.waitForTimeout(500);
    assert.deepEqual(await picture(), [960, 540, 960, 540]);
    // a black picture compresses to nothing
    const { length } = await page.locator('#stage').screenshot();
    assert.ok(length > 50_000, `drawn again while paused (${length} bytes)`);
    await shot(page, 'paused');
    await page.evaluate(() => play.config({ aspect: '4:3', resolution: 240, renderFilter: 'pixelated' }));
    await page.waitForTimeout(500);
    assert.deepEqual(await picture(), [320, 240, 720, 540]);
    assert.equal(await page.evaluate(() => canvas().style.imageRendering), 'pixelated');
    assert.deepEqual(page.errors, []);
    await context.close();
  });

  test('pausing has an owner, and the mouse is captured and let go', async () => {
    const context = await profile();
    const page = await context.open();
    await page.evaluate(() => start({ map: 'start' }));
    await playing(page);
    await page.mouse.click(400, 200);
    await page.waitForFunction('play.pointerCaptured');
    await page.evaluate(() => play.pause('menu'));
    await page.waitForFunction('!play.pointerCaptured');
    await page.evaluate(() => { play.pause('other'); play.resume('other'); });
    assert.equal(await page.evaluate(() => play.pausedBy), 'menu');
    await page.mouse.click(400, 200);
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => play.pointerCaptured), false, 'a click on a paused game does not capture');
    await page.evaluate(() => play.resume('menu'));
    assert.equal(await page.evaluate(() => play.pausedBy), null);
    assert.deepEqual(await page.evaluate(() => events.filter(([e]) => e === 'pause' || e === 'resume')), [['pause', { owner: 'menu' }], ['resume', { owner: 'menu' }]]);
    assert.ok(await count(page, 'pointer') >= 2);

    await page.evaluate(() => {
      window.hidden = true;
      Object.defineProperty(document, 'visibilityState', { get: () => (window.hidden ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await page.evaluate(() => play.pausedBy), 'visibility');
    await page.evaluate(() => { window.hidden = false; document.dispatchEvent(new Event('visibilitychange')); });
    assert.equal(await page.evaluate(() => play.pausedBy), null);
    assert.deepEqual(page.errors, []);
    await context.close();
  });

  test('with no options Quake shows its title, and its menu can end it', async () => {
    const context = await profile();
    const page = await context.open();
    await page.evaluate(() => start());
    await page.waitForTimeout(1500);
    assert.equal(await page.evaluate(() => play.status.inGame), false);
    await assert.rejects(page.evaluate(() => play.save('s0')), /no game to save/);
    await shot(page, 'title');
    for (const key of ['Escape', 'ArrowUp', 'Enter', 'y']) {
      await page.keyboard.press(key, { delay: 60 });
      await page.waitForTimeout(150);
    }
    assert.equal(await count(page, 'quit'), 1);
    assert.equal(await count(page, 'error'), 0);
    await page.evaluate(() => play.destroy());
    assert.match(await page.evaluate(() => stored('qwasm/default/config.cfg')), /\+forward/);
    assert.deepEqual(page.errors, []);
    await context.close();
  });

  test('it sounds, and is silent while paused', async () => {
    const context = await profile();
    await context.addInitScript(() => {
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (target, ...rest) {
        if (target instanceof AudioDestinationNode && !window.meter) {
          window.meter = new AnalyserNode(this.context);
          connect.call(this, window.meter);
        }
        return connect.call(this, target, ...rest);
      };
      window.peak = async (ms) => {
        const samples = new Float32Array(meter.fftSize);
        let peak = 0;
        for (const end = performance.now() + ms; performance.now() < end; await new Promise((ok) => setTimeout(ok, 20))) {
          meter.getFloatTimeDomainData(samples);
          peak = Math.max(peak, ...samples.map(Math.abs));
        }
        return peak;
      };
    });
    const page = await context.open();
    await page.evaluate(() => start({ map: 'start' }));
    await playing(page);
    await page.mouse.move(400, 200);
    await page.mouse.down();
    assert.ok(await page.evaluate(() => peak(1500)) > 0.05, 'the shotgun');
    await page.mouse.up();
    await page.evaluate(() => play.pause('menu'));
    await page.waitForTimeout(300);
    assert.ok(await page.evaluate(() => peak(500)) < 0.001, 'silence');
    assert.deepEqual(page.errors, []);
    await context.close();
  });

  test('destroy leaves the page as it was', async () => {
    const context = await profile();
    const page = await context.open();
    await page.evaluate(() => start({ map: 'start' }));
    await playing(page);
    await page.evaluate(() => play.destroy());
    assert.equal(await page.evaluate(() => canvas()), null);
    assert.equal(await count(page, 'exit'), 1);
    assert.equal(await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', cancelable: true }))), true, 'keys are the page’s again');
    await page.waitForTimeout(300);
    await assert.rejects(page.evaluate(() => play.restart()), /has ended/);
    assert.deepEqual(page.errors, []);
    await context.close();
  });

  test('what cannot start says why', async () => {
    const context = await profile();
    const page = await context.open();
    const why = (options, init) => page.evaluate(([o, i]) => {
      const assets = i.assets && { pak0: i.assets.pak0 && new TextEncoder().encode(i.assets.pak0) };
      return start(o, { ...i, ...(assets && { assets }) }).then(() => 'started', (e) => e.message);
    }, [options, init]);
    assert.match(await why({}, { assets: { pak0: null } }), /no pak0\.pak/);
    assert.match(await why({}, { assets: { pak0: 'nonsense' } }), /not a Quake PAK/);
    assert.match(await why({ load: 's5' }, {}), /no saved game "s5"/);
    assert.match(await why({ map: 'start;quit' }, {}), /not a level/);
    assert.match(await why({ map: 'nowhere' }, {}), /no level "nowhere"/);
    assert.match(await why({}, { assets: { pak0: 'PACK\x0c\0\0\0\0\0\0\0' } }), /qwasm: .+/);
    assert.equal(await count(page, 'error'), 6);
    await context.close();
  });
});
