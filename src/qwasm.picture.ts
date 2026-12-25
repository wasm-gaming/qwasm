import type { QwasmAspect, QwasmResolution } from './qwasm.options.js';

/** What Quake's renderer takes (`patches/0003`). */
const LIMITS = { minWidth: 320, minHeight: 200, maxWidth: 2040, maxHeight: 1536 } as const;
/** More costs the software renderer too much to be the default: 1080 lines take twice the time. */
const AUTO_LINES = 720;
/** The same on a phone or a tablet: a slower processor and a small screen. */
const AUTO_LINES_TOUCH = 480;
/** A window narrower than 5:4 (a phone held upright) gets bars instead of a slit. */
const NARROWEST = 5 / 4;

export interface QwasmPicture {
  /** The canvas on the page. */
  cssWidth: number;
  cssHeight: number;
  /** The picture Quake draws. */
  width: number;
  height: number;
}

/** The largest picture of a shape that fits a box, and how many pixels to draw it with. */
export function pictureSize(
  box: { width: number; height: number },
  pixelRatio: number,
  aspect: QwasmAspect,
  resolution: QwasmResolution,
  touchScreen = false,
): QwasmPicture {
  const boxWidth = Math.max(1, box.width);
  const boxHeight = Math.max(1, box.height);
  const ratio =
    aspect === '4:3' ? 4 / 3
    : aspect === '16:9' ? 16 / 9
    : Math.min(Math.max(boxWidth / boxHeight, NARROWEST), LIMITS.maxWidth / LIMITS.minHeight);
  const cssHeight = Math.min(boxHeight, boxWidth / ratio);

  const device = cssHeight * pixelRatio;
  const wanted = resolution === 'auto' ? Math.min(device, touchScreen ? AUTO_LINES_TOUCH : AUTO_LINES) : resolution === 'native' ? device : resolution;
  const lines = Math.max(
    Math.min(wanted, LIMITS.maxHeight, LIMITS.maxWidth / ratio),
    LIMITS.minHeight,
    LIMITS.minWidth / ratio,
  );
  return {
    cssWidth: Math.round(cssHeight * ratio),
    cssHeight: Math.round(cssHeight),
    width: Math.min(LIMITS.maxWidth, Math.max(LIMITS.minWidth, Math.round((lines * ratio) / 8) * 8)),
    height: Math.round(lines),
  };
}
