/**
 * What Quake accepts, as types and as data.
 *
 * The four payloads of the wasm-gaming engine contract, closed for this engine, and
 * {@link QWASM_SPEC}: the same thing as data the contract's base class reads. Every
 * default lives there and nowhere else.
 */
import type { EnginePayloads, EngineSpec } from '@wasm-gaming/engine-specs';

/** Bytes, or a thunk that produces them only when the engine actually needs them. */
export type QwasmAsset =
  | Uint8Array
  | ArrayBuffer
  | null
  | (() => Uint8Array | ArrayBuffer | null | Promise<Uint8Array | ArrayBuffer | null>);

export type QwasmAspect = 'window' | '16:9' | '4:3';
/** Lines of the picture; `auto` follows the window up to 720 (480 on a phone or a tablet), `native` as far as Quake goes. */
export type QwasmResolution = 'auto' | 240 | 480 | 720 | 1080 | 'native';

export interface QwasmConfig {
  aspect?: QwasmAspect;
  resolution?: QwasmResolution;
  renderFilter?: 'smooth' | 'pixelated';
  /** Quake's `gamma`: 1 is the original, lower is brighter. */
  gamma?: number;
  volume?: number;
  sensitivity?: number;
  /** Mouse and gamepad. */
  invertLook?: boolean;
  /** Run without the run key, which then walks. */
  alwaysRun?: boolean;
  /** Emscripten glue URL. Defaults to `./qwasm.js` next to the SDK. */
  jsUrl?: string;
  /** WASM URL. Defaults to `./qwasm.wasm` next to the SDK. */
  wasmUrl?: string;
}

/** How a session starts. With nothing, as Quake does: its demos and its menu. */
export interface QwasmOptions {
  /** A saved game, by slot (`s0`…`s11`, `quick`). */
  load?: string;
  /** A level (`start`, `e1m1`…). */
  map?: string;
  /** 0 easy … 3 nightmare. On its own, a new game from `start`. */
  skill?: number;
}

export interface QwasmAssets {
  /** `pak0.pak`: the shareware episode, or LibreQuake's. Required to start. */
  pak0?: QwasmAsset;
  /** `pak1.pak`: the rest of the registered game. */
  pak1?: QwasmAsset;
}

export interface QwasmStorage {
  /**
   * Folder for this game's files inside the engine's own: OPFS `qwasm/<namespace>/`.
   * Segments are cleaned; `play.storagePath` gives the result.
   */
  namespace?: string;
  /** `null` keeps nothing. */
  persist?: 'opfs' | null;
}

/** The settings a player can also change in Quake's own Options menu. */
export type QwasmSettings = Required<Pick<QwasmConfig, 'gamma' | 'volume' | 'sensitivity' | 'invertLook' | 'alwaysRun'>>;

export interface QwasmEvents {
  /** Files written to `qwasm/<namespace>/`. */
  saves: { files: string[] };
  /** The player changed settings in Quake's own menu; `config()` already has them. */
  settings: Partial<QwasmSettings>;
  /**
   * The mouse was captured by the game, or let go. `byPlayer`: with Escape, by the browser's
   * rule, or by going to another window; not by a pause.
   */
  pointer: { captured: boolean; byPlayer: boolean };
  /** The player left through Quake's menu: the engine has stopped, `destroy()` it. */
  quit: void;
}

export interface QwasmPayloads extends EnginePayloads {
  config: QwasmConfig;
  options: QwasmOptions;
  assets: QwasmAssets;
  storage: QwasmStorage;
  events: QwasmEvents;
}

const steps = (from: number, to: number, step: number): number[] =>
  Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => +(from + i * step).toFixed(2));

// The steps of Quake's own sliders, so that a value set there is one of these.
const GAMMAS = steps(1, 0.5, -0.05);
const VOLUMES = steps(0, 1, 0.1);

export const QWASM_SPEC: EngineSpec<QwasmPayloads> = {
  config: {
    aspect: {
      default: 'window',
      enum: ['window', '16:9', '4:3'],
      live: true,
      description: 'Shape of the picture. Wider shows more to the sides, nothing is stretched.',
      label: { en: 'Screen shape', es: 'Formato de pantalla' },
      group: 'video',
      valueLabels: [{ en: 'Fill the window', es: 'Llenar la ventana' }, '16:9', '4:3'],
    },
    resolution: {
      default: 'auto',
      enum: ['auto', 240, 480, 720, 1080, 'native'],
      live: true,
      description: 'Lines Quake draws. Its renderer runs on the processor: fewer lines run faster.',
      label: { en: 'Resolution', es: 'Resolución' },
      group: 'video',
      valueLabels: [{ en: 'Automatic', es: 'Automática' }, '240p', '480p', '720p', '1080p', { en: 'Highest', es: 'Máxima' }],
    },
    renderFilter: {
      default: 'smooth',
      enum: ['pixelated', 'smooth'],
      live: true,
      description: "Scaling: crisp pixels or the browser's smoothing (CSS image-rendering on the canvas).",
      label: { en: 'Smoothing', es: 'Suavizado' },
      group: 'video',
      valueLabels: [
        { en: 'Sharp pixels', es: 'Píxeles nítidos' },
        { en: 'Smooth', es: 'Suavizado' },
      ],
    },
    gamma: {
      default: 0.8,
      enum: GAMMAS,
      live: true,
      description: "Quake's gamma: 1 is the original, lower is brighter.",
      label: { en: 'Brightness', es: 'Brillo' },
      group: 'video',
      valueLabels: GAMMAS.map((_, i) => String(i)),
    },
    volume: {
      default: 0.7,
      enum: VOLUMES,
      live: true,
      description: 'Volume of the game, 0 to 1.',
      label: { en: 'Volume', es: 'Volumen' },
      group: 'audio',
      valueLabels: VOLUMES.map((v) => `${Math.round(v * 100)}%`),
    },
    sensitivity: {
      default: 4,
      enum: steps(1, 11, 0.5),
      live: true,
      description: 'How far the view turns with the mouse, or with a finger.',
      label: { en: 'Mouse and touch sensitivity', es: 'Sensibilidad del ratón y táctil' },
      group: 'controls',
    },
    invertLook: {
      default: false,
      enum: [false, true],
      live: true,
      description: 'Invert looking up and down, with the mouse, the gamepad and by touch.',
      label: { en: 'Invert look', es: 'Invertir la vista' },
      group: 'controls',
      valueLabels: [{ en: 'No', es: 'No' }, { en: 'Yes', es: 'Sí' }],
    },
    alwaysRun: {
      default: true,
      enum: [false, true],
      live: true,
      description: 'Run all the time; the run key then walks.',
      label: { en: 'Always run', es: 'Correr siempre' },
      group: 'controls',
      valueLabels: [{ en: 'No', es: 'No' }, { en: 'Yes', es: 'Sí' }],
    },
    jsUrl: { live: false, description: 'Emscripten glue URL. Defaults to ./qwasm.js.' },
    wasmUrl: { live: false, description: 'WASM URL. Defaults to ./qwasm.wasm.' },
  },
  options: {
    load: { live: false, description: 'Start from this saved game (slot: s0…s11, quick).' },
    map: { live: false, description: 'Start in this level (start, e1m1…).' },
    skill: { enum: [0, 1, 2, 3], live: false, description: 'Difficulty of a new game: 0 easy … 3 nightmare.' },
  },
  assets: {
    pak0: { allowedTypes: ['.pak'], live: false, description: "Quake's pak0.pak (shareware, or LibreQuake's). Required to start." },
    pak1: { allowedTypes: ['.pak'], live: false, description: 'pak1.pak, the rest of the registered game.' },
  },
  storage: {
    namespace: {
      default: 'default',
      live: false,
      description: "Folder for this game's saves, inside the engine's own qwasm/ folder (OPFS qwasm/<namespace>/).",
    },
    persist: { enum: ['opfs', null], live: false, description: 'null keeps nothing; otherwise saves and config.cfg are mirrored to OPFS.' },
  },
};
