import { createWebGPUEngine } from '../webgpu';

const MAX_PARTICLES = 300_000;
const BACKGROUND = 200_000;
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

// A soft ring with text in it, drawn on a canvas, as a density map.
function ringMap(): ImageBitmap {
  const size = 512;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(size / 2, size / 2, size * 0.1, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, '#000');
  gradient.addColorStop(0.55, '#f00');
  gradient.addColorStop(0.75, '#600');
  gradient.addColorStop(1, '#000');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#f00';
  ctx.font = 'bold 120px serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('fb', size / 2, size / 2);

  return canvas.transferToImageBitmap();
}

function torusKnot(n: number): Float32Array {
  const points = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const a = Math.random() * Math.PI * 2;
    const r = 0.12 * Math.sqrt(Math.random());
    const p = 2;
    const q = 3;
    const R = 0.55 + 0.25 * Math.cos(q * t);
    const x = R * Math.cos(p * t);
    const y = R * Math.sin(p * t);
    const z = 0.25 * Math.sin(q * t);
    points[i * 3] = x + r * Math.cos(a);
    points[i * 3 + 1] = y + r * Math.sin(a);
    points[i * 3 + 2] = z + r * Math.sin(a + 1);
  }

  return points;
}

const ring = engine.createFigure({
  kind: 'map',
  density: ringMap(),
  color: [1, 0.55, 0.3, 0.95],
  size: 2,
  placement: { space: 'viewport', transform: { x: 0.5, y: 0.5, scale: 0.7, rotation: 0, fit: 'contain' } },
});

const knot = engine.createFigure({
  kind: 'points',
  points: torusKnot(20_000),
  color: [0.6, 0.85, 1, 1],
  size: 2.2,
  placement: { space: 'viewport', transform: { x: 0.5, y: 0.5, scale: 0.8, rotation: 0, fit: 'contain' } },
  spin: { axis: [0.3, 1, 0.1], rate: 0.5 },
});

let current = ring;

// A map figure settles into even spacing once it has arrived.
engine.on('arrived', (troupe) => {
  console.log('arrived');
  if (troupe === accent && current === ring) engine.setBehavior(accent, { type: 'relax' }, 200);
});
engine.on('converged', () => console.log('converged'));
engine.on('timeout', () => console.log('timeout'));

let accented = false;

addEventListener('click', () => {
  accented = !accented;

  if (accented) {
    engine.recruit(accent, ACCENT, [background]);
  } else {
    engine.recruit(background, ACCENT, [accent]);
  }
});

// ↑ new particles enter all around · ↓ some leave by the nearest edge · 1 ring · 2 knot · 3 explode
addEventListener('keydown', (e) => {
  switch (e.key) {
    case '1':
    case '2':
      if (engine.sizeOf(accent) < 20_000) engine.recruit(accent, 20_000 - engine.sizeOf(accent), [background]);
      current = e.key === '1' ? ring : knot;
      engine.assign(accent, current);
      engine.setBehavior(accent, { type: 'arrive', stagger: 0.6, swirl: 400, wander: 300 }, 300);
      break;
    case '3':
      engine.setBehavior(accent, { type: 'explode', color: [1, 0.55, 0.3, 0.6] });
      break;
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
