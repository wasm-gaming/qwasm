// What the browser tests share: the built package and the game data over HTTP, and Chromium.
// Data: QUAKE_DATA=<dir with pak0.pak, pak1.pak>, else LibreQuake in .tmp/librequake.
// SHOTS=<dir> also writes a picture of each step.
import { createRequire } from 'node:module';
import { createReadStream, existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = join(import.meta.dirname, '..');
const DATA = process.env.QUAKE_DATA ?? join(ROOT, '.tmp/librequake');
const SHOTS = process.env.SHOTS;
const TYPES = { '.css': 'text/css', '.js': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html' };

export async function serve(html) {
  assert.ok(existsSync(join(DATA, 'pak0.pak')), `no pak0.pak in ${DATA}: run scripts/fetch-librequake.sh`);
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(html);
    // the package at the root and, as in the demo, under qwasm/
    const file = path.startsWith('/data/') ? join(DATA, path.slice(6)) : join(ROOT, 'dist', path === '/index.html' ? '' : 'qwasm', path.replace(/^\/(qwasm\/)?/, ''));
    if (!existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const browser = await chromium.launch();
  return {
    browser,
    url: `http://127.0.0.1:${server.address().port}/`,
    async close() {
      await browser.close();
      server.close();
    },
  };
}

export const dataFile = (name) => join(DATA, name);
export const shot = (page, name) => SHOTS && page.screenshot({ path: join(SHOTS, `${name}.png`) });
