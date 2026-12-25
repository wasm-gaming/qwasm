// What needs no browser: the settings, the bindings, the size of the picture, saved games' heads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QWASM_CONTROLS, QWASM_SPEC, bindCommands, bindings, parseSave, pictureSize, quakeKey, settingsCvars } from '../dist/qwasm/qwasm.sdk.js';
import { settingsModel } from '../dist/qwasm/engine-specs.js';

test('every setting has a name in both languages, and its default among its values', () => {
  const settings = Object.entries(QWASM_SPEC.config).filter(([, p]) => p.label);
  assert.deepEqual(settings.map(([id]) => id), ['aspect', 'resolution', 'renderFilter', 'gamma', 'volume', 'sensitivity', 'invertLook', 'alwaysRun']);
  for (const [id, property] of settings) {
    assert.ok(property.label.en && property.label.es, id);
    assert.ok(property.enum.includes(property.default), id);
    assert.ok(property.live, id);
    if (property.valueLabels) assert.equal(property.valueLabels.length, property.enum.length, id);
  }
  assert.ok(settingsModel(QWASM_SPEC.config).length >= 3);
});

test('each control has its own key and button, none of them Ctrl or Alt', () => {
  const keys = QWASM_CONTROLS.map((c) => quakeKey(c.code));
  assert.ok(keys.every(Boolean));
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(new Set(QWASM_CONTROLS.map((c) => c.button)).size, keys.length);
  assert.ok(!keys.includes('CTRL') && !keys.includes('ALT'));
  assert.equal(bindings().size, keys.length * 2);
});

test('keys', () => {
  assert.equal(quakeKey('KeyW'), 'w');
  assert.equal(quakeKey('Digit7'), '7');
  assert.equal(quakeKey('F6'), 'F6');
  assert.equal(quakeKey('Semicolon'), 'SEMICOLON');
  for (const code of ['Escape', 'Backquote', 'F13', 'constructor', '']) assert.equal(quakeKey(code), undefined, code);
});

test('rebinding frees the keys left behind', () => {
  const lines = bindCommands(bindings({ keys: { forward: 'ArrowUp' }, buttons: { jump: 3 } }));
  assert.ok(lines.includes('unbind "w"'));
  assert.ok(lines.includes('bind "UPARROW" "+forward"'));
  assert.ok(lines.includes('unbind "AUX1"'));
  assert.ok(lines.includes('bind "AUX4" "+jump"'));
  assert.ok(!lines.includes('unbind "s"'));
});

test('the picture fits its box, and Quake', () => {
  const size = (w, h, dpr, aspect, resolution) => Object.values(pictureSize({ width: w, height: h }, dpr, aspect, resolution));
  assert.deepEqual(size(1280, 720, 1, 'window', 'auto'), [1280, 720, 1280, 720]);
  assert.deepEqual(size(1920, 1080, 2, 'window', 'auto'), [1920, 1080, 1280, 720]);
  assert.deepEqual(size(1920, 1080, 1, 'window', 'native'), [1920, 1080, 1920, 1080]);
  assert.deepEqual(size(1920, 1080, 1, '4:3', 480), [1440, 1080, 640, 480]);
  assert.deepEqual(size(800, 800, 1, '16:9', 'auto'), [800, 450, 800, 450]);
  assert.deepEqual(size(400, 800, 2, 'window', 'auto'), [400, 320, 800, 640], 'held upright: 5:4, with bars');
  const phone = (resolution) => Object.values(pictureSize({ width: 844, height: 390 }, 3, 'window', resolution, true));
  assert.deepEqual(phone('auto'), [844, 390, 1040, 480], 'a phone draws fewer lines');
  assert.deepEqual(phone(720), [844, 390, 1560, 720], 'unless told');
  for (const box of [[3840, 2160], [5120, 1440], [100, 100], [0, 0], [2560, 1080], [3000, 100]]) {
    for (const aspect of QWASM_SPEC.config.aspect.enum) {
      for (const resolution of QWASM_SPEC.config.resolution.enum) {
        const p = pictureSize({ width: box[0], height: box[1] }, 2, aspect, resolution);
        const told = `${box} ${aspect} ${resolution}: ${JSON.stringify(p)}`;
        assert.ok(p.width >= 320 && p.width <= 2040 && p.width % 8 === 0, told);
        assert.ok(p.height >= 200 && p.height <= 1536, told);
        if (box[0] > 320 && box[1] >= 200) assert.ok(Math.abs(p.width / p.height / (p.cssWidth / p.cssHeight) - 1) < 0.03, told);
      }
    }
  }
});

test('settings are console variables', () => {
  const settings = { gamma: 0.8, volume: 0.5, sensitivity: 4, invertLook: true, alwaysRun: true };
  assert.equal(settingsCvars(settings).m_pitch, '-0.022');
  assert.equal(settingsCvars(settings).cl_movespeedkey, '0.5');
  assert.equal(settingsCvars({ ...settings, alwaysRun: false }).cl_forwardspeed, '200');
});

test('the head of a saved game', () => {
  const file = (comment) => new TextEncoder().encode(['5', comment, ...Array(16).fill('0.000000'), '2', 'e1m1', '83.5', ''].join('\n'));
  assert.deepEqual(parseSave('s0', file('the_Slipgate_Complex__kills:__7/_31____'), new Date(5)), {
    slot: 's0', title: 'the Slipgate Complex', map: 'e1m1', skill: 2, time: 83.5, kills: 7, monsters: 31, savedAt: new Date(5), thumbnail: null,
  });
  assert.equal(parseSave('s0', new TextEncoder().encode('nonsense')), null);
});
