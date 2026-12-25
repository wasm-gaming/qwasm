/**
 * The engine package's entry point: an `EngineSDK` for Quake.
 *
 * ```js
 * import QwasmSDK from '@wasm-gaming/qwasm';
 *
 * const play = await new QwasmSDK({ config: { aspect: '16:9' } })
 *   .assets({ pak0: () => readPak0(), pak1: () => readPak1() })
 *   .storage({ namespace: 'quake' })           // → OPFS qwasm/quake/
 *   .mount(document.querySelector('#stage'))
 *   .start({ skill: 1 });                      // nothing: Quake's demos and menu
 *
 * play.pause('menu');
 * await play.save('s0');                       // also while paused
 * play.resume('menu');
 * await play.destroy();
 * ```
 *
 * The PAKs live in memory only. Saves and `config.cfg` are restored from OPFS
 * `qwasm/<namespace>/` before Quake starts and copied back when they change.
 */
import {
  EnginePlayBase,
  EngineSDKBase,
  EventEmitter,
  type EngineInit,
  type EngineSDKConstructor,
  type EventsOf,
  type PayloadKind,
} from '@wasm-gaming/engine-specs';
import {
  QWASM_SPEC,
  type QwasmAsset,
  type QwasmAssets,
  type QwasmConfig,
  type QwasmOptions,
  type QwasmPayloads,
  type QwasmSettings,
  type QwasmStorage,
} from './qwasm.options.js';
import { QWASM_CONTROLS, bindCommands, bindings, type QwasmControls } from './qwasm.controls.js';
import { pictureSize } from './qwasm.picture.js';

export * from './qwasm.options.js';
export * from './qwasm.controls.js';
export { pictureSize, type QwasmPicture } from './qwasm.picture.js';

const ENGINE_ID = 'qwasm';
const DEFAULT_STORAGE_NAMESPACE = 'default';
const DATA_DIR = '/id1';
const HOME = '/qwasm/id1';
const CONFIG_FILE = 'config.cfg';
const FLUSH_INTERVAL_MS = 10_000;
const RESIZE_DELAY_MS = 100;
const RELEASE_MS = 1000;
/** Of a drag, at sensitivity 1: at the default, half a phone's screen is half a turn. */
const DEGREES_PER_PIXEL = 0.1;
const SNAPSHOT_WIDTH = 480;
/** The owner of the pause a hidden page takes on its own. */
const HIDDEN = 'visibility';

const IN_GAME = 1;
const DEMO = 8;
const ENDED = 16;
const DEAD = 32;

/** The Emscripten module (`createQuake`, from qwasm.js). */
interface QwasmModule {
  FS: {
    mkdir(path: string): void;
    writeFile(path: string, data: Uint8Array | string): void;
    readFile(path: string): Uint8Array;
    readdir(path: string): string[];
    unlink(path: string): void;
    stat(path: string): { mtime: Date };
    utime(path: string, atime: number, mtime: number): void;
  };
  callMain(args: string[]): void;
  ccall(name: string, returns: string | null, types: string[], args: unknown[]): unknown;
}

type QwasmFactory = (overrides: Record<string, unknown>) => Promise<QwasmModule>;

/** A saved game, as its file describes it. */
export interface QwasmSave {
  /** `s0`…`s11` are Quake's own; `quick` is F6's. */
  slot: string;
  /** The level's name, as the game shows it. */
  title: string;
  map: string;
  skill: number;
  /** Seconds played in the level. */
  time: number;
  kills: number;
  monsters: number;
  savedAt: Date;
  /** The game as it was saved, a JPEG. */
  thumbnail: Blob | null;
}

/** What Quake is doing. */
export interface QwasmStatus {
  /** A level is being played. */
  inGame: boolean;
  demo: boolean;
  /** Quake refuses to save while dead and between levels. */
  canSave: boolean;
}

/**
 * Where an engine keeps one namespace: `<engineId>/<namespace>`, relative to the OPFS
 * root. Identical in every wasm-gaming engine: segments cleaned, `.` and `..` dropped, anything outside
 * `[A-Za-z0-9._-]` → `_`, nothing usable → `default`; a leading `<engineId>/` is
 * stripped once.
 */
export function storagePath(
  engineId: string,
  namespace: unknown,
): { namespace: string; path: string; prefixed: boolean } {
  const segments =
    typeof namespace === 'string'
      ? namespace
          .split('/')
          .map((segment) => segment.trim())
          .filter((segment) => segment && segment !== '.' && segment !== '..')
          .map((segment) => segment.replace(/[^A-Za-z0-9._-]/g, '_'))
      : [];
  const prefixed = segments.length > 1 && segments[0] === engineId;
  if (prefixed) segments.shift();
  const cleaned = segments.join('/') || DEFAULT_STORAGE_NAMESPACE;
  return { namespace: cleaned, path: `${engineId}/${cleaned}`, prefixed };
}

async function opfsDir(path: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
  try {
    let dir = await navigator.storage.getDirectory();
    for (const segment of path.split('/').filter(Boolean)) {
      dir = await dir.getDirectoryHandle(segment, { create });
    }
    return dir;
  } catch {
    return null;
  }
}

async function readPak(name: string, asset: QwasmAsset | undefined): Promise<Uint8Array | null> {
  const value = typeof asset === 'function' ? await asset() : asset;
  if (value == null) return null;
  if (!(value instanceof Uint8Array) && !(value instanceof ArrayBuffer)) {
    throw new TypeError('qwasm: an asset must be a Uint8Array, an ArrayBuffer or a thunk returning one');
  }
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'PACK') throw new Error(`qwasm: ${name} is not a Quake PAK file`);
  return bytes;
}

const BSP_VERSION = 29;
/** Of the header's 15 parts, each a place and a length: where the length of the last is. */
const BSP_MODELS_LENGTH = 4 + 14 * 8 + 4;
const BSP_MODEL_SIZE = 64;

/**
 * The levels in a PAK that this engine can play. Its directory is a list of 64-byte entries:
 * a name, a place and a length. LibreQuake has some levels for newer engines only: in another
 * format, or with more moving parts than Quake's protocol can count.
 */
function levelsOf(pak: Uint8Array): string[] {
  const view = new DataView(pak.buffer, pak.byteOffset, pak.byteLength);
  if (pak.length < 12) return [];
  const levels: string[] = [];
  const start = view.getUint32(4, true);
  const end = Math.min(start + view.getUint32(8, true), pak.length);
  for (let at = start; at + 64 <= end; at += 64) {
    const name = String.fromCharCode(...pak.subarray(at, at + 56)).split('\0', 1)[0]!;
    const file = view.getUint32(at + 56, true);
    const level = /^maps\/([^/]+)\.bsp$/.exec(name)?.[1];
    if (!level || level.startsWith('b_') || file + BSP_MODELS_LENGTH + 4 > pak.length) continue; // b_*: ammunition boxes
    const playable = view.getInt32(file, true) === BSP_VERSION && view.getUint32(file + BSP_MODELS_LENGTH, true) / BSP_MODEL_SIZE < 256;
    if (playable) levels.push(level);
  }
  return levels;
}

const within = (value: number): number => Math.max(-1, Math.min(1, value || 0));

function sameBytes(a: Uint8Array | undefined, b: Uint8Array): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function checkName(kind: string, name: string): string {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(name)) throw new Error(`qwasm: "${name}" is not a ${kind}`);
  return name;
}

/** What a `.sav` file says of itself, or `null` if it is not one. */
export function parseSave(slot: string, bytes: Uint8Array, savedAt = new Date(), thumbnail: Blob | null = null): QwasmSave | null {
  // version, comment, 16 spawn parameters, skill, map, time; Quake's text is one byte a character
  const head = Array.from(bytes.subarray(0, 1024), (c) => String.fromCharCode(c)).join('').split('\n');
  const comment = /^(.{22})kills:_*(\d+)\/_*(\d+)/.exec(head[1] ?? '');
  if (head[0] !== '5' || !comment || !head[19]) return null;
  return {
    slot,
    title: comment[1]!.replace(/_/g, ' ').trim(),
    map: head[19],
    skill: Number(head[18]),
    time: Number(head[20]),
    kills: Number(comment[2]),
    monsters: Number(comment[3]),
    savedAt,
    thumbnail,
  };
}

const bySlot = (a: QwasmSave, b: QwasmSave): number => a.slot.localeCompare(b.slot, 'en', { numeric: true });

/** The saved games of a namespace, without starting the engine. */
export async function readSaves(namespace?: string): Promise<QwasmSave[]> {
  const dir = await opfsDir(storagePath(ENGINE_ID, namespace).path, false);
  const saves: QwasmSave[] = [];
  if (dir) {
    const files = await readFiles(dir);
    for (const [name, { bytes, date }] of files) {
      if (!name.endsWith('.sav')) continue;
      const slot = name.slice(0, -4);
      const save = parseSave(slot, bytes, date, toPicture(files.get(`${slot}.jpg`)));
      if (save) saves.push(save);
    }
  }
  return saves.sort(bySlot);
}

/** Deletes a saved game of a namespace. For a running engine, use `play.deleteSave`. */
export async function removeSave(namespace: string | undefined, slot: string): Promise<void> {
  const dir = await opfsDir(storagePath(ENGINE_ID, namespace).path, false);
  checkName('slot', slot);
  for (const name of [`${slot}.sav`, `${slot}.jpg`]) await dir?.removeEntry(name).catch(() => {});
}

/** The files Quake writes that are kept. */
const isKept = (name: string): boolean => name === CONFIG_FILE || name.endsWith('.sav');

interface StoredFile {
  bytes: Uint8Array<ArrayBuffer>;
  date: Date;
}

const toPicture = (file: StoredFile | undefined): Blob | null => (file ? new Blob([file.bytes], { type: 'image/jpeg' }) : null);

async function readFiles(dir: FileSystemDirectoryHandle): Promise<Map<string, StoredFile>> {
  const files = new Map<string, StoredFile>();
  // `entries()` is in every browser with OPFS, not in TypeScript's DOM library
  const entries = (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();
  for await (const [name, handle] of entries) {
    if (handle.kind !== 'file' || !(isKept(name) || name.endsWith('.jpg'))) continue;
    const file = await (handle as FileSystemFileHandle).getFile();
    if (file.size) files.set(name, { bytes: new Uint8Array(await file.arrayBuffer()), date: new Date(file.lastModified) });
  }
  return files;
}

/** The console variables behind the settings. */
export function settingsCvars(settings: QwasmSettings): Record<string, string> {
  const speed = settings.alwaysRun ? '400' : '200';
  return {
    gamma: String(settings.gamma),
    volume: String(settings.volume),
    sensitivity: String(settings.sensitivity),
    m_pitch: settings.invertLook ? '-0.022' : '0.022',
    joy_invert: settings.invertLook ? '1' : '0',
    cl_forwardspeed: speed,
    cl_backspeed: speed,
    cl_movespeedkey: settings.alwaysRun ? '0.5' : '2',
  };
}

const SETTINGS = ['gamma', 'volume', 'sensitivity', 'invertLook', 'alwaysRun'] as const;

/** The live engine: one booted Quake and its session. */
export class QwasmPlay extends EnginePlayBase<QwasmPayloads> {
  #module: QwasmModule | null = null;
  #destroyed = false;
  /** Quake left through its own menu, or died: nothing more can be asked of it. */
  #ended = false;
  #pauseOwner: string | null = null;

  #canvas: HTMLCanvasElement | null = null;
  #ownsCanvas = false;
  #box: HTMLElement | null = null;
  #boxObserver: ResizeObserver | null = null;
  #resizeTimer: ReturnType<typeof setTimeout> | undefined;

  #namespace = DEFAULT_STORAGE_NAMESPACE;
  #storagePath = `${ENGINE_ID}/${DEFAULT_STORAGE_NAMESPACE}`;
  #persist = true;
  #flushTimer: ReturnType<typeof setInterval> | undefined;
  #flushing: Promise<void> = Promise.resolve();
  /** The files as they are in OPFS. */
  #stored = new Map<string, Uint8Array>();
  /** The picture of each saved game, by slot. */
  #pictures = new Map<string, Blob>();

  #levels = new Set<string>();
  #config: Required<Omit<QwasmConfig, 'jsUrl' | 'wasmUrl'>> & QwasmConfig = defaults();
  #controls: QwasmControls | null = null;
  #bound = bindings();
  /** Capture the mouse once the game goes on, or once the browser has let it go. */
  #recapture = false;
  /** Until when a release is the one this SDK asked for: the browser takes its time to do it. */
  #releasingUntil = 0;
  #wasCaptured = false;
  #asking = false;
  #usesMouse = true;

  #onVisibility = (): void => {
    // Without frames Quake would repeat its last tenth of a second of sound.
    if (document.visibilityState === 'hidden') this.pause(HIDDEN);
    else this.resume(HIDDEN);
  };
  #onPageHide = (): void => void this.flushSaves();
  #onPointerDown = (): void => {
    if (!this.#pauseOwner) this.capturePointer();
  };
  #onPointerLock = (): void => {
    const captured = this.pointerCaptured;
    // Chromium also says "let go" when a second request meets a pending one: nothing changed
    if (captured === this.#wasCaptured) return;
    this.#wasCaptured = captured;
    const byPlayer = !captured && !this.#releasing;
    // not on a capture: SDL asks for the mouse again before the browser has let it go
    if (!captured) this.#releasingUntil = 0;
    if (captured && this.#pauseOwner) {
      // asked for before the pause, and granted after it
      this.#recapture = true;
      this.#releasePointer();
      return;
    }
    this.emit('pointer', { captured, byPlayer });
    if (!captured && !byPlayer && !this.#pauseOwner && this.#recapture) this.capturePointer();
  };

  constructor(init?: EngineInit<QwasmPayloads>, events?: EventEmitter<EventsOf<QwasmPayloads>>) {
    super(QWASM_SPEC, init, events);
  }

  get namespace(): string {
    return this.#namespace;
  }

  /** Where this session's files live, relative to the OPFS root: `qwasm/<namespace>`. */
  get storagePath(): string {
    return this.#storagePath;
  }

  get pausedBy(): string | null {
    return this.#pauseOwner;
  }

  /** The levels in the player's PAK files, for `start({ map })`. LibreQuake has names of its own. */
  get levels(): string[] {
    return [...this.#levels].sort();
  }

  get status(): QwasmStatus {
    const bits = this.#live ? (this.#call('web_status') as number) : 0;
    const inGame = (bits & IN_GAME) !== 0;
    return { inGame, demo: (bits & DEMO) !== 0, canSave: inGame && !(bits & (ENDED | DEAD)) };
  }

  /**
   * Freeze the game and its sound. The first caller owns the pause; only that owner's
   * {@link resume} lifts it. A hidden page pauses itself, as `'visibility'`.
   */
  pause(owner = 'host'): void {
    if (!this.#live) return;
    if (this.#pauseOwner) {
      // the host's pause outlives the page's own
      if (this.#pauseOwner !== HIDDEN || owner === HIDDEN) return;
      this.#pauseOwner = owner;
      this.emit('pause', { owner });
      return;
    }
    this.#pauseOwner = owner;
    this.#recapture = this.pointerCaptured;
    this.#releasePointer();
    this.#call('web_pause', 1);
    void this.flushSaves();
    this.emit('pause', { owner });
  }

  resume(owner = 'host'): void {
    if (!this.#live || this.#pauseOwner !== owner) return;
    this.#pauseOwner = null;
    this.#call('web_pause', 0);
    if (this.#recapture) this.capturePointer();
    this.emit('resume', { owner });
  }

  get pointerCaptured(): boolean {
    return this.#canvas !== null && document.pointerLockElement === this.#canvas;
  }

  /**
   * Give the mouse to the game. A click on the picture does it too. Browsers only allow it
   * from a player's gesture, and not right after Escape: a refusal is not an error.
   */
  capturePointer(): void {
    if (!this.#canvas || !this.#usesMouse) return;
    if (this.pointerCaptured) {
      this.#recapture = this.#releasing;
      return;
    }
    this.#recapture = false;
    this.#canvas.focus({ preventScroll: true });
    if (this.#asking) return;
    const asked = this.#canvas.requestPointerLock?.() as Promise<void> | undefined;
    if (!asked?.finally) return; // older browsers answer with the event alone
    this.#asking = true;
    asked.catch(() => {}).finally(() => (this.#asking = false));
  }

  /** `false`: played by touch, there is no mouse to capture. */
  useMouse(yes: boolean): void {
    this.#usesMouse = yes;
    if (this.#live) this.#call('web_use_mouse', yes ? 1 : 0);
  }

  /**
   * Rebind the controls (ids from `QWASM_CONTROLS`): physical keys (`KeyboardEvent.code`) and
   * gamepad buttons (standard mapping). What is left out goes back to its default. Live.
   * Never called, the bindings are those of Quake's own menu.
   */
  setControls(controls: QwasmControls): void {
    this.#controls = controls;
    const next = bindings(controls);
    if (this.#live) for (const line of bindCommands(next, this.#bound)) this.#command(line);
    this.#bound = next;
  }

  /**
   * Walk, for controls a page draws itself: -1 to 1 to the right and forward, and it goes on
   * until told otherwise. `move(0, 0)` stops.
   */
  move(right: number, forward: number): void {
    if (this.#live) this.#call('web_move', within(right), within(forward));
  }

  /** Turn the view by a drag of so many CSS pixels, with the player's sensitivity. */
  look(right: number, down: number): void {
    if (!this.#live || this.#pauseOwner) return;
    const degrees = DEGREES_PER_PIXEL * this.#config.sensitivity;
    this.#call('web_look', right * degrees, down * degrees * (this.#config.invertLook ? -1 : 1));
  }

  /** Hold or let go of a control (ids from `QWASM_CONTROLS`), whatever key it is on. */
  press(control: string, down: boolean): void {
    const command = QWASM_CONTROLS.find(({ id }) => id === control)?.command;
    if (!command) throw new Error(`qwasm: there is no control "${control}"`);
    if (!this.#live) return;
    if (down) this.#command(command);
    else if (command.startsWith('+')) this.#command(`-${command.slice(1)}`);
  }

  /** The saved games, `s0`…`s11` first. */
  listSaves(): QwasmSave[] {
    const Module = this.#module;
    if (!Module) return [];
    return Module.FS.readdir(HOME)
      .filter((name) => name.endsWith('.sav'))
      .map((name) => {
        const slot = name.slice(0, -4);
        const path = `${HOME}/${name}`;
        return parseSave(slot, Module.FS.readFile(path), Module.FS.stat(path).mtime, this.#pictures.get(slot) ?? null);
      })
      .filter((save) => save !== null)
      .sort(bySlot);
  }

  /** Save the game, also while paused. Settles once it is stored. */
  async save(slot: string): Promise<QwasmSave> {
    checkName('slot', slot);
    if (!this.status.canSave) throw new Error('qwasm: there is no game to save now');
    this.#command(`save ${slot}`, true);
    await this.flushSaves(); // which takes the picture
    const saved = this.listSaves().find((save) => save.slot === slot);
    if (!saved) throw new Error(`qwasm: Quake did not save "${slot}"`);
    return saved;
  }

  /** The picture as it is now, as a small JPEG; also while paused. */
  async snapshot(): Promise<Blob | null> {
    const canvas = this.#canvas;
    if (!canvas || !this.#live) return null;
    const small = document.createElement('canvas');
    small.width = SNAPSHOT_WIDTH;
    small.height = Math.round((SNAPSHOT_WIDTH * canvas.height) / canvas.width);
    // Drawn and read in one go: a WebGL canvas is empty once the browser has shown it.
    this.#call('web_redraw');
    small.getContext('2d')!.drawImage(canvas, 0, 0, small.width, small.height);
    return new Promise((done) => small.toBlob(done, 'image/jpeg', 0.8));
  }

  /** Close Quake's own menu or console, if open. */
  closeMenu(): void {
    if (this.#live) this.#call('web_play');
  }

  get #releasing(): boolean {
    return performance.now() < this.#releasingUntil;
  }

  #releasePointer(): void {
    if (!this.pointerCaptured) return;
    this.#releasingUntil = performance.now() + RELEASE_MS;
    document.exitPointerLock();
  }

  /** Load a saved game. If paused, it happens on resume. */
  load(slot: string): void {
    this.#checkSave(slot);
    this.#begin({ load: slot });
  }

  async deleteSave(slot: string): Promise<void> {
    this.#checkSave(slot);
    this.#module?.FS.unlink(`${HOME}/${slot}.sav`);
    // after a write in progress, which would bring it back
    this.#flushing = this.#flushing.then(async () => {
      this.#stored.delete(`${slot}.sav`);
      this.#pictures.delete(slot);
      if (this.#persist) await removeSave(this.#namespace, slot);
    });
    await this.#flushing;
  }

  /** Copy what changed to OPFS `qwasm/<namespace>/`; emits `saves`. */
  flushSaves(): Promise<void> {
    if (this.#live) {
      this.#readSettings();
      this.#call('web_write_config');
    }
    return this.#store();
  }

  // ---- Contract hooks ----

  protected override mounted(target: HTMLElement): void {
    if (this.#canvas) {
      // moved: the engine keeps drawing on the canvas it started with
      if (!this.#ownsCanvas || target instanceof HTMLCanvasElement) throw new Error('qwasm: a running engine cannot change canvas');
      target.appendChild(this.#canvas);
      this.#box = target;
    } else if (target instanceof HTMLCanvasElement) {
      this.#canvas = target;
      this.#box = target;
    } else {
      this.#canvas = document.createElement('canvas');
      this.#ownsCanvas = true;
      this.#box = target;
      target.appendChild(this.#canvas);
    }
    // Emscripten's SDL2 finds its window with querySelector('#canvas').
    this.#canvas.id = 'canvas';
    this.#canvas.tabIndex = 0;
    this.#canvas.style.outline = 'none';
    if (this.#ownsCanvas) this.#canvas.style.display = 'block';
    this.#canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    this.#boxObserver?.disconnect();
    this.#boxObserver = new ResizeObserver(() => this.#fit());
    this.#boxObserver.observe(this.#box);
  }

  protected override async open(options: QwasmOptions): Promise<void> {
    if (this.#destroyed || this.#ended) throw new Error('qwasm: this engine has ended; start another one on a new page (or iframe)');
    if (options.map !== undefined) checkName('level', options.map);
    if (options.load !== undefined) checkName('slot', options.load);
    if (options.skill !== undefined && ![0, 1, 2, 3].includes(options.skill)) throw new Error('qwasm: skill goes from 0 to 3');
    if (!this.#module) return this.#boot(options);
    this.#checkLevel(options.map);
    if (options.load !== undefined) this.#checkSave(options.load);
    this.#begin(options);
    if (this.#pauseOwner && this.#pauseOwner !== HIDDEN) this.resume(this.#pauseOwner);
  }

  protected override patched(kind: PayloadKind, patch: object): void {
    if (kind !== 'config') return;
    const given = Object.entries(patch).filter(([, value]) => value !== undefined);
    Object.assign(this.#config, Object.fromEntries(given));
    if ('renderFilter' in patch) this.#applyFilter();
    if ('aspect' in patch || 'resolution' in patch) this.#fit();
    if (this.#live && SETTINGS.some((key) => key in patch)) {
      for (const [name, value] of Object.entries(settingsCvars(this.#config))) this.#setCvar(name, value);
    }
  }

  protected override async close(): Promise<void> {
    clearInterval(this.#flushTimer);
    clearTimeout(this.#resizeTimer);
    document.removeEventListener('visibilitychange', this.#onVisibility);
    document.removeEventListener('pointerlockchange', this.#onPointerLock);
    window.removeEventListener('pagehide', this.#onPageHide);
    this.#canvas?.removeEventListener('mousedown', this.#onPointerDown);
    this.#boxObserver?.disconnect();
    this.#boxObserver = null;
    if (this.pointerCaptured) document.exitPointerLock();
    if (this.#live) this.#call('web_pause', 1);
    await this.flushSaves();
    if (this.#live) this.#call('web_close');
    this.#destroyed = true;
    if (this.#ownsCanvas) this.#canvas?.remove();
    this.#canvas = null;
    this.#module = null;
    this.#pauseOwner = null;
  }

  // ---- Boot ----

  async #boot(options: QwasmOptions): Promise<void> {
    const canvas = this.#canvas;
    if (!canvas) throw new Error('qwasm: mount() an element (or a canvas) before start()');
    const config = await this.#values<QwasmConfig>('config');
    const assets = await this.#values<QwasmAssets>('assets');
    const storage = await this.#values<QwasmStorage>('storage');
    this.patched('config', config);

    const pak0 = await readPak('pak0', assets.pak0);
    if (!pak0) throw new Error('qwasm: no pak0.pak: hand it over as assets.pak0 (bytes or a thunk)');
    const pak1 = await readPak('pak1', assets.pak1);

    this.#levels = new Set([...levelsOf(pak0), ...(pak1 ? levelsOf(pak1) : [])]);
    this.#checkLevel(options.map);

    const resolved = storagePath(ENGINE_ID, storage.namespace);
    this.#namespace = resolved.namespace;
    this.#storagePath = resolved.path;
    this.#persist = storage.persist !== null;
    const dir = this.#persist ? await opfsDir(this.#storagePath, false) : null;
    const kept = dir ? await readFiles(dir) : new Map<string, StoredFile>();
    if (options.load !== undefined && !kept.has(`${options.load}.sav`)) {
      throw new Error(`qwasm: there is no saved game "${options.load}"`);
    }

    const jsUrl = config.jsUrl ?? new URL('./qwasm.js', import.meta.url).href;
    const wasmUrl = config.wasmUrl ?? new URL('./qwasm.wasm', import.meta.url).href;
    const { default: createQuake } = (await import(/* @vite-ignore */ jsUrl)) as { default: QwasmFactory };

    let started = false;
    let fatal: Error | null = null;
    const fail = (message: string): void => {
      if (this.#ended) return;
      this.#ended = true;
      fatal = new Error(`qwasm: ${message}`);
      if (started) this.emit('error', fatal);
    };
    const Module = await createQuake({
      canvas,
      locateFile: (path: string) => (path.endsWith('.wasm') ? wasmUrl : new URL(path, jsUrl).href),
      print: (text: string) => console.log('[qwasm]', text),
      printErr: (text: string) => console.warn('[qwasm]', text),
      onAbort: (what: unknown) => fail(`aborted: ${String(what)}`),
      onFatal: (message: string) => fail(message.trim()),
      onPersist: () => void this.#store(),
      onQuit: () => {
        this.#ended = true;
        void this.#store();
        this.emit('quit');
      },
    });

    for (const path of [DATA_DIR, '/qwasm', HOME]) Module.FS.mkdir(path);
    Module.FS.writeFile(`${DATA_DIR}/pak0.pak`, pak0);
    if (pak1) Module.FS.writeFile(`${DATA_DIR}/pak1.pak`, pak1);
    for (const [name, file] of kept) {
      const picture = name.endsWith('.jpg') && toPicture(file);
      if (picture) {
        this.#pictures.set(name.slice(0, -4), picture);
        continue;
      }
      Module.FS.writeFile(`${HOME}/${name}`, file.bytes);
      Module.FS.utime(`${HOME}/${name}`, file.date.getTime(), file.date.getTime());
      this.#stored.set(name, file.bytes);
    }
    Module.FS.writeFile(`${HOME}/autoexec.cfg`, this.#autoexec());

    const { width, height } = this.#layout();
    const args = ['-winsize', String(width), String(height), ...startCommands(options).flatMap((line) => `+${line}`.split(' '))];
    try {
      Module.callMain(args);
      if (!fatal) Module.ccall('web_first_frame', null, [], []);
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }
    if (fatal) throw fatal;
    this.#module = Module;
    started = true;

    this.#applyFilter();
    this.#layout();
    canvas.focus({ preventScroll: true });
    canvas.addEventListener('mousedown', this.#onPointerDown);
    document.addEventListener('pointerlockchange', this.#onPointerLock);
    document.addEventListener('visibilitychange', this.#onVisibility);
    window.addEventListener('pagehide', this.#onPageHide);
    this.#flushTimer = setInterval(() => void this.flushSaves(), FLUSH_INTERVAL_MS);
    if (document.visibilityState === 'hidden') this.pause(HIDDEN);
  }

  async #values<T>(kind: PayloadKind): Promise<T> {
    const described = (await this[kind]()) as Record<string, { value: unknown }>;
    return Object.fromEntries(Object.entries(described).map(([key, { value }]) => [key, value])) as T;
  }

  /** What Quake runs after its own `default.cfg` and the player's `config.cfg`. */
  #autoexec(): string {
    const saved = this.#stored.get(CONFIG_FILE);
    const config = saved ? new TextDecoder('latin1').decode(saved) : '';
    const lines = Object.entries(settingsCvars(this.#config)).map(([name, value]) => `${name} "${value}"`);
    // default.cfg binds them on every start, and config.cfg cannot say that a key is free
    for (const key of ['CTRL', 'ALT']) if (!config.includes(`bind "${key}"`)) lines.push(`unbind ${key}`);
    if (!saved) {
      lines.push('crosshair 1', 'scr_conspeed 600', 'bind MOUSE1 +attack', 'bind MOUSE2 +jump');
      lines.push('bind MWHEELUP "impulse 12"', 'bind MWHEELDOWN "impulse 10"');
    }
    if (!saved || this.#controls) lines.push(...bindCommands(bindings(this.#controls ?? {})));
    lines.push('+mlook');
    return `${lines.join('\n')}\n`;
  }

  // ---- Talking to Quake ----

  get #live(): boolean {
    return this.#module !== null && !this.#ended;
  }

  #call(name: string, ...args: (number | string)[]): unknown {
    const returns = name === 'web_get_cvar' ? 'string' : 'number';
    return this.#module!.ccall(name, returns, args.map((arg) => (typeof arg === 'string' ? 'string' : 'number')), args);
  }

  #command(line: string, now = false): void {
    this.#call('web_command', line, now ? 1 : 0);
  }

  #setCvar(name: string, value: string): void {
    this.#call('web_set_cvar', name, value);
  }

  #begin(options: QwasmOptions): void {
    this.#call('web_play');
    const lines = startCommands(options);
    for (const line of lines.length ? lines : ['demos']) this.#command(line);
  }

  #checkLevel(map: string | undefined): void {
    if (map !== undefined && !this.#levels.has(map)) throw new Error(`qwasm: these PAK files have no level "${map}"`);
  }

  #checkSave(slot: string): void {
    checkName('slot', slot);
    if (!this.#live) throw new Error('qwasm: the engine is not running');
    if (!this.#module!.FS.readdir(HOME).includes(`${slot}.sav`)) throw new Error(`qwasm: there is no saved game "${slot}"`);
  }

  /** The settings changed in Quake's own menu, taken into `config()`. */
  #readSettings(): void {
    const read = (name: string): number => Math.round(Number(this.#call('web_get_cvar', name)) * 100) / 100;
    const now: QwasmSettings = {
      gamma: read('gamma'),
      volume: read('volume'),
      sensitivity: read('sensitivity'),
      invertLook: Number(this.#call('web_get_cvar', 'm_pitch')) < 0,
      alwaysRun: read('cl_forwardspeed') > 200,
    };
    const changed = Object.fromEntries(SETTINGS.filter((key) => now[key] !== this.#config[key]).map((key) => [key, now[key]]));
    if (Object.keys(changed).length === 0) return;
    void this.config(changed);
    this.emit('settings', changed);
  }

  // ---- Files ----

  /** One write at a time, each with the files as they are when its turn comes. */
  #store(): Promise<void> {
    this.#flushing = this.#flushing.then(() => this.#write()).catch((error) => {
      console.warn('[qwasm] could not store the saved games', error);
    });
    return this.#flushing;
  }

  async #write(): Promise<void> {
    const FS = this.#module?.FS;
    if (!FS) return;
    const changed = FS.readdir(HOME)
      .filter(isKept)
      .map((name) => [name, new Uint8Array(FS.readFile(`${HOME}/${name}`))] as const)
      .filter(([name, bytes]) => bytes.length > 0 && !sameBytes(this.#stored.get(name), bytes));
    if (changed.length === 0) return;
    const written: [string, Uint8Array<ArrayBuffer>][] = [];
    const picture = changed.some(([name]) => name.endsWith('.sav')) ? await this.snapshot() : null;
    for (const [name, bytes] of changed) {
      written.push([name, bytes]);
      if (!name.endsWith('.sav')) continue;
      const slot = name.slice(0, -4);
      this.#pictures.delete(slot);
      if (!picture) continue;
      this.#pictures.set(slot, picture);
      written.push([`${slot}.jpg`, new Uint8Array(await picture.arrayBuffer())]);
    }
    if (!this.#persist) {
      for (const [name, bytes] of changed) this.#stored.set(name, bytes);
      return;
    }
    const dir = await opfsDir(this.#storagePath, true);
    if (!dir) return;
    for (const [name, bytes] of written) {
      const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await writable.write(bytes);
      await writable.close();
      if (isKept(name)) this.#stored.set(name, bytes);
    }
    this.emit('saves', { files: changed.map(([name]) => name) });
  }

  // ---- Picture ----

  #applyFilter(): void {
    if (this.#canvas) this.#canvas.style.imageRendering = this.#config.renderFilter === 'pixelated' ? 'pixelated' : 'auto';
  }

  /** Sizes the canvas on the page, and says how large the picture should be. */
  #layout(): { width: number; height: number } {
    const box = this.#box?.getBoundingClientRect() ?? { width: 0, height: 0 };
    const aspect = this.#ownsCanvas ? this.#config.aspect : 'window';
    const picture = pictureSize(box, globalThis.devicePixelRatio || 1, aspect, this.#config.resolution, matchMedia('(pointer: coarse)').matches);
    if (this.#canvas && this.#ownsCanvas) {
      this.#canvas.style.width = `${picture.cssWidth}px`;
      this.#canvas.style.height = `${picture.cssHeight}px`;
    }
    return picture;
  }

  #fit(): void {
    if (!this.#live) return;
    this.#layout();
    // Quake reallocates its buffers for each size: once, when a window stops changing
    clearTimeout(this.#resizeTimer);
    this.#resizeTimer = setTimeout(() => {
      if (!this.#live) return;
      const { width, height } = this.#layout();
      if (this.#canvas!.width !== width || this.#canvas!.height !== height) this.#call('web_set_size', width, height);
      this.#layout();
    }, RESIZE_DELAY_MS);
  }
}

function defaults(): Required<Omit<QwasmConfig, 'jsUrl' | 'wasmUrl'>> {
  const { aspect, resolution, renderFilter, gamma, volume, sensitivity, invertLook, alwaysRun } = QWASM_SPEC.config;
  return {
    aspect: aspect.default!,
    resolution: resolution.default!,
    renderFilter: renderFilter.default!,
    gamma: gamma.default!,
    volume: volume.default!,
    sensitivity: sensitivity.default!,
    invertLook: invertLook.default!,
    alwaysRun: alwaysRun.default!,
  };
}

function startCommands({ load, map, skill }: QwasmOptions): string[] {
  if (load !== undefined) return [`load ${load}`];
  if (map === undefined && skill === undefined) return [];
  return [...(skill === undefined ? [] : [`skill ${skill}`]), `map ${map ?? 'start'}`];
}

/** The factory a host constructs: static identity, the configuration chain, `start()`. */
export class QwasmSDK extends EngineSDKBase<QwasmPayloads> {
  static readonly id = ENGINE_ID;
  /** Kept in step with package.json by `node scripts/sync-version.mjs`. */
  static readonly version = '0.2.0';
  static readonly name = 'Quake';
  static readonly description =
    'Quake (WinQuake, through Qwasm) compiled to WebAssembly. Ships none of the game: the player provides pak0.pak and pak1.pak, and they never leave their browser.';

  protected override createPlay(
    init: EngineInit<QwasmPayloads>,
    events: EventEmitter<EventsOf<QwasmPayloads>>,
  ): QwasmPlay {
    return new QwasmPlay(init, events);
  }
}

/** The conformance line: if this class stops satisfying the contract, `make test` fails. */
export const QWASM_ENGINE: EngineSDKConstructor<QwasmPayloads> = QwasmSDK;

export default QwasmSDK;
