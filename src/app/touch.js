// Quake by touch: a stick under the left thumb, the view under the right one, and buttons.
//
// engine-specs has console pads only; a first-person game walks and looks at once. The rules
// are its UX.md's, "Touch": any number of fingers, each keeps what it landed on; nothing stays
// pressed after a lift, a cancelled touch, a lost focus or a hidden page; the controls come with
// a touch and go with a key or a gamepad.

/** Of the stick's travel: less than this is a resting thumb. */
const DEAD_ZONE = 0.14;
/** The left part of the screen, which walks. */
const STICK_SIDE = 0.45;

const icon = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
const BUTTONS = [
  // `drag`: the finger that holds it also looks around
  { id: 'attack', drag: true, icon: icon('<circle cx="12" cy="12" r="6.5"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/>') },
  { id: 'jump', drag: true, icon: icon('<path d="M5 13l7-7 7 7M5 19l7-7 7 7"/>') },
  { id: 'nextWeapon', icon: icon('<path d="M9 5l7 7-7 7"/>') },
  { id: 'previousWeapon', icon: icon('<path d="M15 5l-7 7 7 7"/>') },
];

const pads = () => [...(navigator.getGamepads?.() ?? [])].some(Boolean);

/**
 * `root`: the app's element. `play()`: the running engine, if any. `labels`: each button's name,
 * by control id, and `pause`. `onPause`: the pause button. `onUse(inUse)`:
 * the player took up the touch controls, or left them.
 */
export function createTouchControls(root, { play, labels, onPause, onUse }) {
  const layer = document.createElement('div');
  layer.className = 'qw-touch';
  layer.hidden = true;
  layer.innerHTML = `<div class="stick"><i></i></div>
    ${BUTTONS.map(({ id, icon: svg }) => `<button tabindex="-1" data-control="${id}" aria-label="${labels[id]}">${svg}</button>`).join('')}
    <button tabindex="-1" data-pause aria-label="${labels.pause}">${icon('<path d="M8 5v14M16 5v14"/>')}</button>`;
  const stick = layer.querySelector('.stick');
  const knob = stick.firstElementChild;

  let playing = false;
  let inUse = false;
  /** What each finger does: `{ stick, x, y }`, or `{ look, control, x, y }`. */
  const fingers = new Map();

  const drawStick = (x = 0, y = 0) => (knob.style.transform = `translate(${x}px, ${y}px)`);
  const walk = (finger, event) => {
    const reach = stick.offsetWidth / 2;
    let x = (event.clientX - finger.x) / reach;
    let y = (event.clientY - finger.y) / reach;
    const far = Math.hypot(x, y);
    if (far > 1) [x, y] = [x / far, y / far];
    drawStick(x * reach, y * reach);
    // from the edge of the dead zone to the end, 0 to 1
    const speed = far <= DEAD_ZONE ? 0 : (Math.min(far, 1) - DEAD_ZONE) / (1 - DEAD_ZONE) / Math.min(far, 1);
    play()?.move(x * speed, -y * speed);
  };

  const lift = (id) => {
    const finger = fingers.get(id);
    if (!finger) return;
    fingers.delete(id);
    if (finger.stick) {
      play()?.move(0, 0);
      stick.classList.remove('is-held');
      stick.style.left = stick.style.top = '';
      drawStick();
    } else if (finger.control && ![...fingers.values()].some((other) => other.control === finger.control)) {
      play()?.press(finger.control, false);
      layer.querySelector(`[data-control=${finger.control}]`).classList.remove('is-held');
    }
  };
  const liftAll = () => [...fingers.keys()].forEach(lift);

  const onDown = (event) => {
    if (event.pointerType === 'mouse') return;
    const button = event.target.closest('button');
    if (button?.hasAttribute('data-pause')) return onPause();
    const at = { x: event.clientX, y: event.clientY };
    const box = layer.getBoundingClientRect();
    try {
      layer.setPointerCapture(event.pointerId);
    } catch {
      // already lifted
    }
    if (button) {
      const { control } = button.dataset;
      fingers.set(event.pointerId, { ...at, control, look: BUTTONS.find(({ id }) => id === control).drag });
      button.classList.add('is-held');
      navigator.vibrate?.(8);
      play()?.press(control, true);
    } else if (at.x - box.left < box.width * STICK_SIDE && ![...fingers.values()].some((finger) => finger.stick)) {
      // under the thumb, but whole on the screen
      const reach = stick.offsetWidth / 2;
      const x = Math.max(reach, at.x - box.left);
      const y = Math.min(Math.max(reach, at.y - box.top), box.height - reach);
      stick.style.left = `${x}px`;
      stick.style.top = `${y}px`;
      stick.classList.add('is-held');
      const finger = { stick: true, x: x + box.left, y: y + box.top };
      fingers.set(event.pointerId, finger);
      walk(finger, event);
    } else {
      fingers.set(event.pointerId, { ...at, look: true });
    }
  };
  const onMove = (event) => {
    const finger = fingers.get(event.pointerId);
    if (finger?.stick) return walk(finger, event);
    if (!finger?.look) return;
    play()?.look(event.clientX - finger.x, event.clientY - finger.y);
    finger.x = event.clientX;
    finger.y = event.clientY;
  };
  const onUp = (event) => lift(event.pointerId);

  const draw = () => {
    layer.hidden = !(playing && inUse);
    root.toggleAttribute('data-touch', inUse);
    if (layer.hidden) liftAll();
  };
  const use = (yes) => {
    if (yes === inUse) return;
    inUse = yes;
    draw();
    onUse(yes);
  };

  const onTouch = (event) => {
    if (event.pointerType === 'touch') use(true);
  };
  // A phone's Back comes as an Escape of the page's own: that is not a keyboard.
  const onKey = (event) => {
    if (event.isTrusted && event.code && event.code !== 'Escape') use(false);
  };
  const onPad = () => use(false);
  // Or the browser makes a click of it, and the click asks for the mouse.
  const noClick = (event) => {
    if (playing && event.cancelable) event.preventDefault();
  };

  layer.addEventListener('pointerdown', onDown);
  layer.addEventListener('pointermove', onMove);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) layer.addEventListener(type, onUp);
  layer.addEventListener('contextmenu', (event) => event.preventDefault());
  root.addEventListener('pointerdown', onTouch, true);
  root.addEventListener('touchstart', noClick, { passive: false });
  addEventListener('keydown', onKey, true);
  addEventListener('gamepadconnected', onPad);
  addEventListener('blur', liftAll);
  document.addEventListener('visibilitychange', liftAll);

  root.append(layer);
  use(matchMedia('(pointer: coarse)').matches && !pads());

  return {
    get inUse() {
      return inUse;
    },
    /** The game has the controls, or a menu has. */
    setPlaying(yes) {
      playing = yes;
      draw();
    },
    destroy() {
      liftAll();
      removeEventListener('keydown', onKey, true);
      removeEventListener('gamepadconnected', onPad);
      removeEventListener('blur', liftAll);
      document.removeEventListener('visibilitychange', liftAll);
      root.removeEventListener('pointerdown', onTouch, true);
      root.removeEventListener('touchstart', noClick);
      layer.remove();
    },
  };
}
