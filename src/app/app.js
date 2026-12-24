// Quake's own app, on the wasm-gaming usability scheme (engine-specs UX.md).
//
//   import * as app from '<engines>/qwasm/app/app.js'
//   const handle = await app.mount(target, host)   // EngineApp.mount
//
// - The start screen comes before the engine: the saved games are read without it.
// - Leaving, or hiding the page, keeps the player's place in a slot of its own (`auto`).
// - In game, Select + Start or Escape opens the pause menu, and so does losing the mouse:
//   while the game has it, the browser keeps the first Escape for itself.
// - By touch the game has its own controls (touch.js); in the menus everything is tapped, the
//   hints are buttons, and a long press on a saved game deletes it.
//
// Every screen is HTML with `data-id` on what can be focused, and `actions[id]` for what it
// does; directions go to the nearest element (nextFocus). Plain JS and DOM: it ships next to
// the SDK and imports nothing else.

import QwasmSDK, { QWASM_CONTROLS, QWASM_SPEC, quakeKey, readSaves, removeSave } from '../qwasm.sdk.js';
import { createTouchControls } from './touch.js';
import {
  SHARED_SETTINGS,
  controlsModel,
  createFullscreenToggle,
  createPerfCounter,
  createSettingsScreen,
  createWakeLock,
  loadSettings,
  menuKeyAliases,
  menuKeyHint,
  nextFocus,
  PAD_BUTTON_NAMES,
  resolveLocale,
  saveSettings,
  settingsDefaults,
  settingsModel,
} from '../engine-specs.js';

const OWNER = 'app';
const ENGINE_ID = 'qwasm';
/** The player's place, kept on leaving. Quake's own slots are s0…s11, and F6 writes `quick`. */
const AUTO_SLOT = 'auto';
const QUICK_SLOT = 'quick';
const SLOTS = Array.from({ length: 12 }, (_, i) => `s${i}`);
/** After the browser takes the mouse away with Escape, that same Escape may still arrive. */
const SAME_ESCAPE_MS = 300;
/** Time for the mouse to be captured before the player is told to click. */
const CAPTURE_MS = 1500;
const LONG_PRESS_MS = 500;

/** The app's words, in English and Spanish (engine-specs UX.md, "Languages"). */
const STRINGS = {
  loading: { en: 'Loading the game…', es: 'Cargando el juego…' },
  saving: { en: 'Keeping your place…', es: 'Guardando tu partida…' },
  continue: { en: 'Continue', es: 'Continuar' },
  newGame: { en: 'New game', es: 'Nueva partida' },
  load: { en: 'Load game', es: 'Cargar partida' },
  save: { en: 'Save game', es: 'Guardar partida' },
  cannotSave: { en: 'not now', es: 'ahora no se puede' },
  settings: { en: 'Settings', es: 'Ajustes' },
  fullscreen: { en: 'Fullscreen', es: 'Pantalla completa' },
  fullscreenHint: { en: '{key} · Select + Y', es: '{key} · Select + Y' },
  exit: { en: 'Leave', es: 'Salir' },
  exitHint: { en: 'your place is kept', es: 'se guarda tu partida' },
  paused: { en: 'Paused', es: 'Pausa' },
  skill: { en: 'Difficulty', es: 'Dificultad' },
  skill0: { en: 'Easy', es: 'Fácil' },
  skill1: { en: 'Normal', es: 'Normal' },
  skill2: { en: 'Hard', es: 'Difícil' },
  skill3: { en: 'Nightmare', es: 'Pesadilla' },
  auto: { en: 'Where you left off', es: 'Donde lo dejaste' },
  quick: { en: 'Quick save', es: 'Guardado rápido' },
  slot: { en: 'Slot {n}', es: 'Hueco {n}' },
  empty: { en: 'Empty', es: 'Vacío' },
  today: { en: 'Today · {time}', es: 'Hoy · {time}' },
  yesterday: { en: 'Yesterday · {time}', es: 'Ayer · {time}' },
  savedIn: { en: 'Saved in slot {n}', es: 'Guardado en el hueco {n}' },
  overwriteAsk: { en: 'Replace this game?', es: '¿Sustituir esta partida?' },
  overwrite: { en: 'Replace', es: 'Sustituir' },
  deleteAsk: { en: 'Delete this game?', es: '¿Borrar esta partida?' },
  delete: { en: 'Delete', es: 'Borrar' },
  noUndo: { en: 'This cannot be undone.', es: 'No se puede deshacer.' },
  cancel: { en: 'Cancel', es: 'Cancelar' },
  loseAsk: { en: 'Lose this game?', es: '¿Perder esta partida?' },
  loseText: { en: 'What you have played since your last save is not kept.', es: 'Lo jugado desde que guardaste por última vez no se conserva.' },
  leaveNow: { en: 'Quake cannot save at this moment: what you have played since your last save is lost.', es: 'Quake no puede guardar en este momento: se pierde lo jugado desde la última vez que guardaste.' },
  goOn: { en: 'Go on', es: 'Seguir' },
  leaveAsk: { en: 'Leave Quake?', es: '¿Salir de Quake?' },
  stay: { en: 'Stay', es: 'Quedarse' },
  failed: { en: 'Quake has stopped', es: 'Quake se ha parado' },
  back: { en: 'Back', es: 'Volver' },
  chooseHint: { en: 'choose', es: 'elegir' },
  backHint: { en: 'back', es: 'volver' },
  leaveHint: { en: 'leave', es: 'salir' },
  playHint: { en: 'go on playing', es: 'seguir jugando' },
  deleteHint: { en: 'delete', es: 'borrar' },
  clickToAim: { en: 'Click to aim with the mouse', es: 'Haz clic para apuntar con el ratón' },
  turnPhone: { en: 'Turn your phone to see it larger', es: 'Gira el móvil para verlo más grande' },
  needsPad: { en: 'Quake needs a keyboard and a mouse, a gamepad, or a touch screen.', es: 'Quake necesita teclado y ratón, un mando, o una pantalla táctil.' },
  badKey: { en: 'Quake cannot use that key', es: 'Quake no puede usar esa tecla' },
};

const BUTTONS = QWASM_CONTROLS.map(({ id, label }) => ({ id, label }));
const DEFAULT_CONTROLS = Object.fromEntries(QWASM_CONTROLS.map((c) => [c.id, { code: c.code, button: c.button }]));
/** Bindings (engine-specs) → what `play.setControls()` takes. */
const toQuakeControls = (bindings) => ({
  keys: Object.fromEntries(Object.entries(bindings).filter(([, b]) => b.code).map(([id, b]) => [id, b.code])),
  buttons: Object.fromEntries(Object.entries(bindings).filter(([, b]) => Number.isInteger(b.button)).map(([id, b]) => [id, b.button])),
});

const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const isMac = () => /mac|iphone|ipad/i.test(navigator.userAgentData?.platform || navigator.platform || '');
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

let cssLoaded = null;
const loadCss = () =>
  (cssLoaded ??= new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('./app.css', import.meta.url).href;
    link.onload = link.onerror = () => resolve();
    document.head.append(link);
  }));

export async function mount(target, host) {
  await loadCss();

  const locale = host.locale ?? resolveLocale();
  const t = (key, params = {}) =>
    (STRINGS[key]?.[locale] ?? STRINGS[key]?.en ?? key).replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m));
  const { namespace } = host.storage;

  const root = document.createElement('div');
  root.className = 'qw-app';
  root.style.setProperty('--accent', host.game?.accent ?? '#8f3f1d');
  const stage = document.createElement('div');
  stage.className = 'qw-stage';
  const backdrop = document.createElement('div');
  backdrop.className = 'qw-backdrop';
  const overlay = document.createElement('div');
  overlay.className = 'qw-overlay';
  const toastBox = document.createElement('p');
  toastBox.className = 'qw-toast';
  toastBox.hidden = true;
  let play = null;
  root.append(stage, backdrop);
  const touch = createTouchControls(root, {
    play: () => play,
    labels: { ...Object.fromEntries(QWASM_CONTROLS.map(({ id, label }) => [id, label[locale] ?? label.en])), pause: t('paused') },
    onPause: () => onAction('menu'),
    onUse: (inUse) => play?.useMouse(!inUse),
  });
  root.append(overlay, toastBox);
  target.append(root);

  /** loading | start | pause | skill | saves | confirm | settings | game | error */
  let screen = 'loading';
  let saves = [];
  let leaving = false;
  let destroyed = false;
  let focusId = null;
  /** What each focusable element does, by `data-id`; and what `more` does on it. */
  let actions = {};
  let extras = {};
  /** What `back` does on this screen. */
  let back = null;
  /** The focus each screen was left with, for coming back to it. */
  const remembered = new Map();

  // ---- pictures of the saved games -------------------------------------------------

  const urls = new Map();
  const pictureOf = (save) => {
    if (!save?.thumbnail) return '';
    if (!urls.has(save.thumbnail)) urls.set(save.thumbnail, URL.createObjectURL(save.thumbnail));
    return urls.get(save.thumbnail);
  };
  const readAll = async () => {
    saves = play ? play.listSaves() : await readSaves(namespace);
    for (const [blob, url] of urls) {
      if (saves.some((save) => save.thumbnail === blob)) continue;
      URL.revokeObjectURL(url);
      urls.delete(blob);
    }
  };
  const savedIn = (slot) => saves.find((save) => save.slot === slot);
  const newest = () => saves.reduce((best, save) => (!best || save.savedAt > best.savedAt ? save : best), null);

  // ---- drawing ---------------------------------------------------------------------

  const when = (date) => {
    const now = new Date();
    const time = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    if (date.toDateString() === now.toDateString()) return t('today', { time });
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return t('yesterday', { time });
    return `${date.toLocaleDateString(locale, { day: 'numeric', month: 'short' })} · ${time}`;
  };
  const slotName = (slot) => (slot === AUTO_SLOT ? t('auto') : slot === QUICK_SLOT ? t('quick') : t('slot', { n: Number(slot.slice(1)) + 1 }));
  const describe = (save) => `${save.title} · ${t(`skill${save.skill}`)} · ${clock(save.time)}`;

  /** The player's key for a pad button of the menus, shown next to it. */
  const menuControls = () => QWASM_CONTROLS.map((c) => ({ code: saved.controls[c.id]?.code ?? c.code, button: c.button }));
  const hints = (...pairs) =>
    `<footer class="qw-hints">${pairs
      .map(([button, text, action]) => {
        const key = menuKeyHint(menuControls(), PAD_BUTTON_NAMES.indexOf(button));
        const glyph = `<kbd class="is-${button}">${button}</kbd>${key && key !== button ? `<kbd class="key">${esc(key)}</kbd>` : ''}`;
        return action ? `<button class="hint" data-act="${action}">${glyph}${esc(text)}</button>` : `<span>${glyph}${esc(text)}</span>`;
      })
      .join('')}</footer>`;

  const item = ({ id, label, hint, danger, disabled, run }) => {
    if (!disabled) actions[id] = run;
    return `<button class="item${danger ? ' is-danger' : ''}" data-id="${id}"${disabled ? ' disabled' : ''}>${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ''}</button>`;
  };
  const panel = (title, items, { kicker = host.game?.title ?? 'Quake', text = '', foot = '' } = {}) =>
    `<section class="qw-panel">
      <header>${kicker && kicker !== title ? `<p class="kicker">${esc(kicker)}</p>` : ''}<h2>${esc(title)}</h2></header>
      ${text ? `<p class="text">${esc(text)}</p>` : ''}
      ${items.map(item).join('')}
      ${foot}
    </section>`;

  const focusables = () => [...overlay.querySelectorAll('[data-id]:not([disabled])')];
  const setFocus = (id) => {
    const all = focusables();
    const found = all.find((el) => el.dataset.id === id) ?? all[0];
    for (const el of all) el.classList.toggle('is-focused', el === found);
    focusId = found?.dataset.id ?? null;
    remembered.set(screen, focusId);
    found?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  /**
   * Show a screen. `html` is a function because drawing it is what fills `actions`.
   * `focus`: where to start; without it, where the player left that screen.
   */
  const show = (name, html, { focus, onBack = null } = {}) => {
    if (destroyed) return;
    screen = name;
    root.dataset.screen = name;
    actions = {};
    extras = {};
    back = onBack;
    overlay.innerHTML = html();
    setFocus(focus ?? remembered.get(name));
    touch.setPlaying(name === 'game');
    wake.setActive(name === 'game' && setting('keepScreenOn') !== false);
  };

  let toastTimer;
  const toast = (text, ms = 2600) => {
    clearTimeout(toastTimer);
    toastBox.textContent = text;
    toastBox.hidden = false;
    toastTimer = setTimeout(() => (toastBox.hidden = true), ms);
  };

  // ---- screens before and around the game ------------------------------------------

  const showLoading = (text = t('loading')) => {
    show('loading', () => `<section class="qw-loading">
      ${host.game?.art ? `<img src="${esc(host.game.art)}" alt="">` : ''}
      <p>${esc(text)}</p>
    </section>`);
  };

  const canPlayHere = () => touch.inUse || matchMedia('(any-pointer: fine), (any-pointer: coarse)').matches || [...(navigator.getGamepads?.() ?? [])].some(Boolean);

  const showStart = async ({ focus } = {}) => {
    await readAll();
    const last = newest();
    backdrop.style.backgroundImage = pictureOf(last) ? `url("${pictureOf(last)}")` : '';
    const items = () => [
      ...(last ? [{ id: 'continue', label: t('continue'), hint: `${last.title} · ${when(last.savedAt)}`, run: () => begin({ load: last.slot }) }] : []),
      { id: 'new', label: t('newGame'), run: () => showSkill(showStart) },
      ...(last ? [{ id: 'load', label: t('load'), run: () => showSaves('load', showStart) }] : []),
      { id: 'settings', label: t('settings'), run: () => openSettings(showStart) },
      { id: 'exit', label: t('exit'), run: exit },
    ];
    show('start', () => panel(host.game?.title ?? 'Quake', items(), {
      kicker: 'Quake',
      text: canPlayHere() ? '' : t('needsPad'),
      foot: hints(['A', t('chooseHint'), 'accept'], ['B', t('leaveHint'), 'back']),
    }), {
      focus: focus ?? (remembered.get('start') || (last ? 'continue' : 'new')),
      onBack: () => ask({ title: t('leaveAsk'), yes: t('exit'), no: t('stay'), onYes: exit, onNo: showStart }),
    });
  };

  const showSkill = (from) => {
    const go = (skill) => () => {
      const start = () => begin({ skill });
      // A game in progress is only lost if the player says so.
      if (!play?.status.inGame) return start();
      return ask({ title: t('loseAsk'), text: t('loseText'), yes: t('newGame'), no: t('cancel'), onYes: start, onNo: () => showSkill(from) });
    };
    show('skill', () => panel(t('skill'), [0, 1, 2, 3].map((n) => ({ id: `skill${n}`, label: t(`skill${n}`), run: go(n) })), {
      kicker: t('newGame'),
      foot: hints(['A', t('chooseHint'), 'accept'], ['B', t('backHint'), 'back']),
    }), { focus: remembered.get('skill') ?? 'skill1', onBack: from });
  };

  const showSaves = async (mode, from) => {
    await readAll();
    const again = () => showSaves(mode, from);
    const slots = [...(mode === 'load' ? [AUTO_SLOT, QUICK_SLOT].filter(savedIn) : []), ...SLOTS];
    const use = async (slot) => {
      const save = savedIn(slot);
      if (mode === 'load') return begin({ load: slot });
      const write = async () => {
        await play.save(slot);
        toast(t('savedIn', { n: SLOTS.indexOf(slot) + 1 }));
        await showPause();
      };
      if (!save) return write();
      return ask({ title: t('overwriteAsk'), text: `${describe(save)} · ${when(save.savedAt)}`, yes: t('overwrite'), no: t('cancel'), onYes: write, onNo: again });
    };
    const erase = (slot) => () =>
      ask({
        title: t('deleteAsk'),
        text: `${describe(savedIn(slot))}. ${t('noUndo')}`,
        yes: t('delete'),
        no: t('cancel'),
        danger: true,
        onYes: async () => {
          if (play) await play.deleteSave(slot);
          else await removeSave(namespace, slot);
          // The last one gone, there is nothing to load.
          await readAll();
          return mode === 'load' && saves.length === 0 ? from() : again();
        },
        onNo: again,
      });
    const card = (slot) => {
      const save = savedIn(slot);
      if (save) extras[slot] = erase(slot);
      if (save || mode === 'save') actions[slot] = () => use(slot);
      const picture = pictureOf(save);
      return `<button class="save${save ? '' : ' is-empty'}" data-id="${slot}"${save || mode === 'save' ? '' : ' disabled'}>
        <span class="frame">${picture ? `<img src="${picture}" alt="">` : ''}</span>
        <strong>${esc(save ? save.title : t('empty'))}</strong>
        <small>${esc(slotName(slot))}</small>
        ${save ? `<small>${esc(when(save.savedAt))}</small><small>${esc(`${t(`skill${save.skill}`)} · ${clock(save.time)}`)}</small>` : ''}
      </button>`;
    };
    const last = newest()?.slot;
    show('saves', () => `<section class="qw-saves">
      <header><p class="kicker">${esc(host.game?.title ?? 'Quake')}</p><h2>${esc(t(mode))}</h2></header>
      <div class="grid">${slots.map(card).join('')}</div>
      ${hints(['A', t('chooseHint'), 'accept'], ['Y', t('deleteHint'), 'more'], ['B', t('backHint'), 'back'])}
    </section>`, {
      focus: remembered.get('saves') ?? (mode === 'load' ? last : SLOTS.find((slot) => !savedIn(slot)) ?? last),
      onBack: from,
    });
  };

  /** A question. No is focused: only a deliberate yes loses anything (UX.md, rule 6). */
  const ask = ({ title, text, yes, no, danger = false, onYes, onNo }) => {
    show('confirm', () => panel(title, [
      { id: 'no', label: no, run: onNo },
      { id: 'yes', label: yes, danger, run: onYes },
    ], { text }), { focus: 'no', onBack: onNo });
  };

  const showError = (error) => {
    console.error('[qwasm app]', error);
    host.input.resume();
    show('error', () => panel(t('failed'), [{ id: 'exit', label: t('back'), run: exit }], { text: error?.message ?? String(error) }), { onBack: exit });
  };

  // ---- the game --------------------------------------------------------------------

  /** Start or change the game being played; the engine starts with the first one. */
  const begin = async ({ load, skill }) => {
    fillScreen(); // first of all: only a player's tap allows it
    remembered.clear();
    if (play) {
      if (load !== undefined) play.load(load);
      else await play.restart({ load: undefined, map: undefined, skill });
      return enterGame();
    }
    showLoading();
    try {
      const started = await new QwasmSDK()
        .mount(stage)
        .assets(host.assets)
        .storage(host.storage)
        .config(engineValues())
        .on('error', ({ detail }) => {
          if (play) showError(detail);
        })
        .on('settings', ({ detail }) => {
          // changed in Quake's own menu: the player's settings, all the same
          saved.values = { ...saved.values, ...detail };
          void store();
        })
        .on('pointer', ({ detail }) => onPointerLock(detail))
        .on('quit', () => void exit())
        .start(load !== undefined ? { load } : { skill });
      if (destroyed) return void (await started.destroy());
      play = started;
      play.useMouse(!touch.inUse);
      if (Object.keys(saved.controls).length) play.setControls(toQuakeControls(saved.controls));
      applyShared();
      enterGame();
    } catch (error) {
      showError(error);
    }
  };

  let captureTimer;
  const enterGame = () => {
    show('game', () => '');
    host.input.suspend();
    play.resume(OWNER);
    clearTimeout(captureTimer);
    if (touch.inUse) {
      fillScreen();
      captureTimer = setTimeout(() => {
        if (screen === 'game' && !sideways.matches) toast(t('turnPhone'), 4000);
      }, CAPTURE_MS);
      return;
    }
    play.capturePointer();
    captureTimer = setTimeout(() => {
      const pads = [...(navigator.getGamepads?.() ?? [])].some(Boolean);
      if (screen === 'game' && !play?.pointerCaptured && !pads && matchMedia('(any-pointer: fine)').matches) toast(t('clickToAim'), 4000);
    }, CAPTURE_MS);
  };

  let mouseLostAt = -Infinity;
  const onPointerLock = ({ captured, byPlayer }) => {
    if (captured) {
      toastBox.hidden = true;
    } else if (byPlayer && screen === 'game' && !leaving) {
      mouseLostAt = performance.now();
      void showPause({ focus: 'continue' });
    }
  };

  const showPause = async ({ focus } = {}) => {
    play.pause(OWNER);
    play.closeMenu();
    host.input.resume();
    const { canSave } = play.status;
    show('pause', () => panel(t('paused'), [
      { id: 'continue', label: t('continue'), run: enterGame },
      { id: 'save', label: t('save'), hint: canSave ? '' : t('cannotSave'), disabled: !canSave, run: () => showSaves('save', showPause) },
      { id: 'load', label: t('load'), disabled: play.listSaves().length === 0, run: () => showSaves('load', showPause) },
      { id: 'new', label: t('newGame'), run: () => showSkill(showPause) },
      { id: 'settings', label: t('settings'), run: () => openSettings(showPause) },
      // an iPhone's browser has none, and upright a phone does not use it
      ...(root.requestFullscreen && (sideways.matches || !touch.inUse) ? [{ id: 'fullscreen', label: t('fullscreen'), hint: touch.inUse ? '' : t('fullscreenHint', { key: isMac() ? 'Cmd+Enter' : 'Alt+Enter' }), run: () => { fillsScreen = !fullscreen.active; return fullscreen.toggle(); } }] : []),
      { id: 'exit', label: t('exit'), hint: canSave ? t('exitHint') : '', run: leave },
    ], { foot: hints(['A', t('chooseHint'), 'accept'], ['B', t('playHint'), 'back']) }), {
      focus: focus ?? remembered.get('pause') ?? 'continue',
      onBack: enterGame,
    });
  };

  /** Keeps the player's place. Quietly: it is not something they asked for. */
  const keepPlace = async () => {
    if (!play?.status.canSave) return;
    try {
      await play.save(AUTO_SLOT);
    } catch (error) {
      console.warn("[qwasm app] could not keep the player's place", error);
    }
  };

  const leave = async () => {
    const { inGame, canSave } = play.status;
    if (inGame && !canSave) {
      return ask({ title: t('leaveAsk'), text: t('leaveNow'), yes: t('exit'), no: t('goOn'), onYes: exit, onNo: showPause });
    }
    showLoading(t('saving'));
    await keepPlace();
    return exit();
  };

  const exit = async () => {
    if (leaving) return;
    leaving = true;
    try {
      await play?.destroy();
    } catch (error) {
      console.warn('[qwasm app] destroy failed', error);
    }
    play = null;
    host.exit();
  };

  // A hidden page may never come back: phones and browsers discard them without a word.
  const onVisibility = () => {
    if (document.visibilityState === 'hidden' && !leaving) void keepPlace();
  };
  document.addEventListener('visibilitychange', onVisibility);

  // ---- settings, controls, fullscreen, performance ---------------------------------

  /** The player's choices for this engine, whatever the game (OPFS settings/qwasm.json). */
  let saved = { version: 1, values: {}, controls: {} };
  const setting = (key) => (key in saved.values ? saved.values[key] : SHARED_SETTINGS[key]?.default);
  const store = () => saveSettings(ENGINE_ID, saved).catch((error) => console.warn('[qwasm app] settings not saved', error));
  const engineValues = () => Object.fromEntries(Object.entries(saved.values).filter(([key]) => key in QWASM_SPEC.config));

  const fullscreen = createFullscreenToggle(root);
  /** By touch the game takes the whole screen while the phone is on its side, and only then. */
  const sideways = matchMedia('(orientation: landscape)');
  /** The player left it from the menu: it stays left. */
  let fillsScreen = true;
  const fillScreen = () => {
    if (!touch.inUse || !root.requestFullscreen || leaving) return;
    if (sideways.matches ? fillsScreen && !fullscreen.active : fullscreen.active) void fullscreen.toggle();
  };
  // Turning the phone; and lifting a finger, for a browser that wants a gesture to allow it.
  const onTurn = () => {
    if (screen === 'game' || !sideways.matches) fillScreen();
  };
  const onLift = () => {
    if (screen === 'game') fillScreen();
  };
  sideways.addEventListener('change', onTurn);
  root.addEventListener('touchend', onLift);
  fullscreen.onChange((active) => {
    // the phone's Back: the game stops, and goes on in fullscreen
    if (!active && sideways.matches && touch.inUse && !leaving && screen === 'game') onAction('menu');
  });
  const wake = createWakeLock();
  const perf = createPerfCounter(root, { locale });
  const applyShared = () => {
    if (setting('showPerformance') && play) perf.show();
    else perf.hide();
  };
  const applyMenuKeys = () => host.input.setKeyAliases?.(menuKeyAliases(menuControls()));

  let settingsScreen = null;
  const closeSettings = () => {
    settingsScreen?.destroy();
    settingsScreen = null;
  };
  const openSettings = (from) => {
    const all = { ...QWASM_SPEC.config, ...SHARED_SETTINGS };
    const sections = () => settingsModel(all, saved.values, locale);
    const controls = () => controlsModel(BUTTONS, DEFAULT_CONTROLS, saved.controls, locale);
    show('settings', () => '<div class="qw-settings"></div>');
    settingsScreen = createSettingsScreen(overlay.firstElementChild, {
      sections: sections(),
      controls: controls(),
      input: host.input,
      locale,
      onChange(key, value) {
        saved.values = { ...saved.values, [key]: value };
        if (key in SHARED_SETTINGS) applyShared();
        else void play?.config({ [key]: value });
        void store();
      },
      onControl(_id, binding, bindings) {
        if (binding.code && !quakeKey(binding.code)) {
          toast(t('badKey'));
          return settingsScreen.update(sections(), controls());
        }
        saved.controls = bindings;
        play?.setControls(toQuakeControls(bindings));
        applyMenuKeys();
        void store();
      },
      onReset() {
        saved = { version: 1, values: {}, controls: {} };
        void play?.config(settingsDefaults(QWASM_SPEC.config));
        play?.setControls({});
        applyMenuKeys();
        applyShared();
        void store();
        settingsScreen.update(sections(), controls());
      },
      onClose() {
        closeSettings();
        void from();
      },
    });
  };

  // ---- input -----------------------------------------------------------------------

  let busy = false;
  /** One thing at a time: a second press while the first is being done is not a second order. */
  const run = async (action) => {
    if (busy || leaving || !action) return;
    busy = true;
    try {
      await action();
    } catch (error) {
      console.error('[qwasm app]', error);
      toast(error?.message ?? String(error));
    } finally {
      busy = false;
    }
  };

  const move = (direction) => {
    const all = focusables();
    const at = all.find((el) => el.dataset.id === focusId);
    if (!at) return;
    let next = nextFocus(at, all, direction);
    // A list goes round; the grid of saved games does not.
    if (!next && screen !== 'saves' && direction === 'up') next = all.at(-1);
    if (!next && screen !== 'saves' && direction === 'down') next = all[0];
    if (next) setFocus(next.dataset.id);
  };

  const onAction = (action) => {
    if (screen === 'settings') return;
    if (screen === 'game') {
      if (action === 'menu') void run(() => showPause({ focus: 'continue' }));
      return;
    }
    if (['up', 'down', 'left', 'right'].includes(action)) return move(action);
    if (action === 'accept') return void run(actions[focusId]);
    if (action === 'more') return void run(extras[focusId]);
    if (action === 'back' || (action === 'menu' && screen === 'pause')) {
      if (performance.now() - mouseLostAt < SAME_ESCAPE_MS) return;
      void run(back);
    }
  };
  const off = host.input.on(onAction);

  // The pointer focuses what it moves over, and a click does what `accept` does.
  let lastPointer = '';
  const onPointer = (event) => {
    if (screen === 'settings') return;
    if (event.type === 'click' && longPressed) return void (longPressed = false);
    const hint = event.target.closest('[data-act]');
    if (hint && event.type === 'click') return onAction(hint.dataset.act);
    const el = event.target.closest('[data-id]:not([disabled])');
    if (!el) return;
    if (event.type === 'click') {
      setFocus(el.dataset.id);
      return void run(actions[el.dataset.id]);
    }
    // Only when it moves: a new screen under a resting pointer keeps its own focus.
    const at = `${event.clientX},${event.clientY}`;
    if (at === lastPointer) return;
    lastPointer = at;
    if (el.dataset.id !== focusId) setFocus(el.dataset.id);
  };
  // By touch, a tap on a saved game plays it: a long press is what `more` does.
  let longPressed = false;
  let held = null;
  const endPress = () => {
    clearTimeout(held?.timer);
    held = null;
  };
  const onPressDown = (event) => {
    endPress();
    longPressed = false;
    const id = event.target.closest('[data-id]')?.dataset.id;
    if (event.pointerType === 'mouse' || !extras[id]) return;
    held = {
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => {
        held = null;
        if (!extras[id]) return;
        longPressed = true;
        setFocus(id);
        onAction('more');
      }, LONG_PRESS_MS),
    };
  };
  const onPressMove = (event) => {
    if (held && Math.hypot(event.clientX - held.x, event.clientY - held.y) > 12) endPress();
  };
  overlay.addEventListener('pointerdown', onPressDown);
  overlay.addEventListener('pointermove', onPressMove);
  overlay.addEventListener('pointerup', endPress);
  overlay.addEventListener('pointercancel', endPress);

  const noMenu = (event) => event.preventDefault();
  overlay.addEventListener('click', onPointer);
  overlay.addEventListener('pointermove', onPointer);
  overlay.addEventListener('contextmenu', noMenu);

  const handle = {
    async unmount() {
      destroyed = true;
      leaving = true;
      host.input.setKeyAliases?.({});
      off();
      clearTimeout(toastTimer);
      clearTimeout(captureTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      endPress();
      closeSettings();
      touch.destroy();
      sideways.removeEventListener('change', onTurn);
      root.removeEventListener('touchend', onLift);
      await keepPlace();
      await play?.destroy().catch(() => {});
      play = null;
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
      fullscreen.destroy();
      wake.destroy();
      perf.destroy();
      root.remove();
    },
  };

  showLoading();
  host.input.resume();
  try {
    saved = await loadSettings(ENGINE_ID);
    applyMenuKeys();
    if (!destroyed) await showStart();
  } catch (error) {
    showError(error);
  }
  return handle;
}
