// Demo, increment 1: ambient drift. Click to toggle between 20k and 4k ambient particles,
// which exercises spawning and retiring to dormant.

import { createWebGPUEngine } from '../webgpu';

const canvas = document.querySelector<HTMLCanvasElement>('#webgpu')!;
const engine = createWebGPUEngine();

try {
  await engine.init(canvas, { initialCapacity: 4096, maxParticles: 250_000 });
} catch (err) {
  console.warn('particle engine unavailable; showing static page', err);
  throw err;
}

engine.on('behaviorError', (id, msg) => console.error(`behavior ${id}:`, msg));

// View

const pushView = () => engine.setView({
  size: [innerWidth, innerHeight],
  dpr: Math.min(devicePixelRatio, 2),
  scroll: [scrollX, scrollY],
});

addEventListener('resize', pushView);
pushView();

// Ambient

let ambient = 20_000;
engine.setAmbient(ambient);

addEventListener('click', () => {
  ambient = ambient === 20_000 ? 4_000 : 20_000;
  engine.setAmbient(ambient);
});

// Loop

function loop(now: number) {
  engine.frame(now);
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
