import { createWebGPUEngine } from '../webgpu';

const MAX_PARTICLES = 250_000;
const BACKGROUND = 250_000;
const ACCENT = 5_000;
const KEY_STEP = 2_000;

const canvas = document.querySelector<HTMLCanvasElement>('#webgpu')!;
const engine = createWebGPUEngine();

try {
  await engine.init(canvas, MAX_PARTICLES);
} catch (err) {
  console.warn('particle engine unavailable; showing static page', err);
  throw err;
}

const pushView = () => engine.setView({
  size: [innerWidth, innerHeight],
  dpr: Math.min(devicePixelRatio, 2),
});

addEventListener('resize', pushView);
pushView();

const background = engine.createTroupe('background');
const accent = engine.createTroupe('accent');

engine.setBehavior(background, { type: 'drift', color: [0.85, 0.88, 1, 0.3], size: 1.6 }, 800);
engine.setBehavior(accent, { type: 'drift', speed: 60, color: [1, 0.55, 0.3, 0.9], size: 2.4 }, 600);
engine.recruit(background, BACKGROUND);

let accented = false;

addEventListener('click', () => {
  accented = !accented;

  if (accented) {
    engine.recruit(accent, ACCENT, [background]);
  } else {
    engine.recruit(background, ACCENT, [accent]);
  }
});

// ↑ new particles enter all around · ↓ some leave by the nearest edge
addEventListener('keydown', (e) => {
  switch (e.key) {
    case 'ArrowUp':
      engine.recruit(accent, KEY_STEP);
      break;
    case 'ArrowDown':
      engine.release(accent, KEY_STEP);
      break;
  }
});

function loop(now: number) {
  engine.frame(now);
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
