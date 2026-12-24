/**
 * The controls, as Quake key bindings.
 *
 * A physical key (`KeyboardEvent.code`) is the Quake key a US keyboard has in that place,
 * which is how the engine reads keys in game (`patches/0006`); button N of a gamepad
 * (standard mapping) is `AUX<N+1>`. The sticks are not bindings: left moves, right looks.
 */

/** A control a player can rebind, with its defaults. */
export interface QwasmControlSpec {
  id: string;
  label: { en: string; es: string };
  /** The Quake command it runs. */
  command: string;
  code: string;
  button: number;
}

// Ctrl and Alt are no one's default: Ctrl+W closes the tab, and a page cannot prevent it.
export const QWASM_CONTROLS: readonly QwasmControlSpec[] = Object.freeze([
  { id: 'attack', label: { en: 'Fire', es: 'Disparar' }, command: '+attack', code: 'Enter', button: 7 },
  { id: 'jump', label: { en: 'Jump / swim up', es: 'Saltar / subir nadando' }, command: '+jump', code: 'Space', button: 0 },
  { id: 'forward', label: { en: 'Forward', es: 'Avanzar' }, command: '+forward', code: 'KeyW', button: 12 },
  { id: 'back', label: { en: 'Back', es: 'Retroceder' }, command: '+back', code: 'KeyS', button: 13 },
  { id: 'left', label: { en: 'Step left', es: 'Paso a la izquierda' }, command: '+moveleft', code: 'KeyA', button: 14 },
  { id: 'right', label: { en: 'Step right', es: 'Paso a la derecha' }, command: '+moveright', code: 'KeyD', button: 15 },
  { id: 'run', label: { en: 'Run / walk', es: 'Correr / andar' }, command: '+speed', code: 'ShiftLeft', button: 10 },
  { id: 'nextWeapon', label: { en: 'Next weapon', es: 'Arma siguiente' }, command: 'impulse 10', code: 'KeyE', button: 5 },
  { id: 'previousWeapon', label: { en: 'Previous weapon', es: 'Arma anterior' }, command: 'impulse 12', code: 'KeyQ', button: 4 },
  { id: 'swimDown', label: { en: 'Swim down', es: 'Bajar nadando' }, command: '+movedown', code: 'KeyC', button: 1 },
  { id: 'scores', label: { en: 'Level progress', es: 'Progreso del nivel' }, command: '+showscores', code: 'Tab', button: 8 },
]);

/** The player's bindings, by control id. What is left out keeps its default. */
export interface QwasmControls {
  keys?: Record<string, string>;
  buttons?: Record<string, number>;
}

const NAMED: Readonly<Record<string, string>> = {
  Tab: 'TAB', Enter: 'ENTER', NumpadEnter: 'ENTER', Space: 'SPACE', Backspace: 'BACKSPACE',
  ArrowUp: 'UPARROW', ArrowDown: 'DOWNARROW', ArrowLeft: 'LEFTARROW', ArrowRight: 'RIGHTARROW',
  AltLeft: 'ALT', AltRight: 'ALT', ControlLeft: 'CTRL', ControlRight: 'CTRL', ShiftLeft: 'SHIFT', ShiftRight: 'SHIFT',
  Insert: 'INS', Delete: 'DEL', PageDown: 'PGDN', PageUp: 'PGUP', Home: 'HOME', End: 'END', Pause: 'PAUSE',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', IntlBackslash: '\\',
  Semicolon: 'SEMICOLON', Quote: "'", Comma: ',', Period: '.', Slash: '/',
};

/**
 * Quake's name for a physical key; `undefined` for one it does not have, and for Escape and
 * the key left of 1, which open its menu and its console.
 */
export function quakeKey(code: string): string | undefined {
  const plain = /^(?:Key([A-Z])|Digit(\d)|(F(?:[1-9]|1[0-2])))$/.exec(code);
  if (plain) return plain[1]?.toLowerCase() ?? plain[2] ?? plain[3];
  return Object.hasOwn(NAMED, code) ? NAMED[code] : undefined;
}

const buttonKey = (button: number): string | undefined =>
  Number.isInteger(button) && button >= 0 && button < 17 ? `AUX${button + 1}` : undefined;

/** The Quake key → command table for some bindings. Defaults that lost their key are not in it. */
export function bindings(controls: QwasmControls = {}): Map<string, string> {
  const table = new Map<string, string>();
  for (const { id, command, code, button } of QWASM_CONTROLS) {
    const key = quakeKey(controls.keys?.[id] ?? code);
    const pad = buttonKey(controls.buttons?.[id] ?? button);
    if (key) table.set(key, command);
    if (pad) table.set(pad, command);
  }
  return table;
}

/** Console lines that change `previous` (default: the defaults) into `next`. */
export function bindCommands(next: ReadonlyMap<string, string>, previous: ReadonlyMap<string, string> = bindings()): string[] {
  const quote = (key: string): string => `"${key}"`;
  return [
    ...[...previous.keys()].filter((key) => !next.has(key)).map((key) => `unbind ${quote(key)}`),
    ...[...next].map(([key, command]) => `bind ${quote(key)} "${command}"`),
  ];
}
