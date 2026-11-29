import type { Rect } from '../core';
import { createWebGPUEngine } from '../webgpu';

const BACKGROUND = 20_000;
const ACCENT = 5_000;
const MARGIN = 0.1;

const canvas = document.querySelector<HTMLCanvasElement>('#webgpu')!;
const engine = createWebGPUEngine();

try {
  await engine.init(canvas, { initialCapacity: 4096, maxParticles: 250_000 });
} catch (err) {
  console.warn('particle engine unavailable; showing static page', err);
  throw err;
}

const pushView = () => engine.setView({
  size: [innerWidth, innerHeight],
  dpr: Math.min(devicePixelRatio, 2),
  scroll: [scrollX, scrollY],
});

addEventListener('resize', pushView);
pushView();

// The viewport grown by drift's margin, so spawns cover the whole area drift keeps them in.
function field(): Rect {
  const m = MARGIN * Math.max(innerWidth, innerHeight);

  return { x: -m, y: -m, w: innerWidth + 2 * m, h: innerHeight + 2 * m };
}

const background = engine.createTroupe('background');
const accent = engine.createTroupe('accent');

engine.setBehavior(background, 'drift', { margin: MARGIN }, 800);
engine.setBehavior(accent, 'drift', { margin: MARGIN, speed: 60, color: [1, 0.55, 0.3, 0.9], size: 2.4 }, 600);
engine.recruit(background, BACKGROUND, [{ spawn: { at: 'rect', rect: field() } }]);

let accented = false;

addEventListener('click', () => {
  accented = !accented;

  if (accented) {
    engine.recruit(accent, ACCENT, [background]);
  } else {
    engine.recruit(background, ACCENT, [accent]);
  }
});

function loop(now: number) {
  engine.frame(now);
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
