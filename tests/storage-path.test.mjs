// The engine owns its folder: every namespace resolves under qwasm/, and none can
// climb out of it. Runs against the built SDK (make build-sdk), the module a host
// actually imports — which also proves it loads with no import map or bundler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import QwasmSDK, { storagePath } from '../dist/qwasm/qwasm.sdk.js';

const cases = [
  [undefined, 'default', 'qwasm/default', false],
  ['', 'default', 'qwasm/default', false],
  [{ id: 'sonic-1' }, 'default', 'qwasm/default', false],
  ['sonic-1', 'sonic-1', 'qwasm/sonic-1', false],
  ['sonic-2/profile-a', 'sonic-2/profile-a', 'qwasm/sonic-2/profile-a', false],
  [' a b /c? ', 'a_b/c_', 'qwasm/a_b/c_', false],
  ['../x', 'x', 'qwasm/x', false],
  ['./../../etc', 'etc', 'qwasm/etc', false],
  ['..', 'default', 'qwasm/default', false],
  ['/abs/path', 'abs/path', 'qwasm/abs/path', false],
  // the old convention: the prefix is stripped once, so the files stay where they were
  ['qwasm/Sonic1', 'Sonic1', 'qwasm/Sonic1', true],
  // a game literally named like the engine is not mistaken for the prefix
  ['qwasm', 'qwasm', 'qwasm/qwasm', false],
];

for (const [input, namespace, path, prefixed] of cases) {
  test(`storagePath('qwasm', ${JSON.stringify(input)}) → ${path}`, () => {
    assert.deepEqual(storagePath('qwasm', input), { namespace, path, prefixed });
  });
}

test('the engine id is the folder', () => {
  assert.equal(QwasmSDK.id, 'qwasm');
  assert.ok(storagePath(QwasmSDK.id, 'x').path.startsWith(`${QwasmSDK.id}/`));
});

