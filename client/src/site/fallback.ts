import type { Composition, Tone } from '../particles/director';
import { GALLERY } from './config';
import { shapePoints, SHAPE_TILT, type ShapeName } from './shapes';

/** Without WebGPU: the baked stipples, tinted by the theme, crossfading in turn. */
export async function fallbackGallery(host: HTMLElement, tone: Tone, onCaption: (c: Composition, i: number) => void): Promise<() => void> {
  host.hidden = false;
  host.replaceChildren();

  const comps = await Promise.all(GALLERY.map(async (name) => {
    const url = `/compositions/${name}/composition.json`;
    const c = (await (await fetch(url)).json()) as Composition;
    const layer = document.createElement('div');
    const mask = new URL(c.fallback?.[tone] ?? c.density[tone], new URL(url, location.href)).href;
    layer.style.maskImage = `url("${mask}")`;
    host.append(layer);
    return { c, layer };
  }));

  let at = -1;
  const next = () => {
    if (at >= 0) comps[at].layer.classList.remove('is-shown');
    at = (at + 1) % comps.length;
    comps[at].layer.classList.add('is-shown');
    onCaption(comps[at].c, at);
  };

  next();
  const timer = setInterval(next, 9000);

  return () => {
    clearInterval(timer);
    host.replaceChildren();
    host.hidden = true;
  };
}

/** Without WebGPU: the project's shape as dots on a 2D canvas, turning slowly. */
export function fallbackObject(host: HTMLElement, shape: ShapeName, color: string): () => void {
  host.hidden = false;
  host.replaceChildren();

  const canvas = document.createElement('canvas');
  host.append(canvas);
  const ctx = canvas.getContext('2d')!;
  const points = shapePoints(shape, 9000);
  const [yaw0, pitch] = SHAPE_TILT[shape];
  let frame = 0;
  let running = true;

  const draw = (now: number) => {
    if (!running) return;

    const dpr = Math.min(devicePixelRatio, 2);
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (canvas.width !== Math.round(w * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = color;

    const yaw = yaw0 + now * 0.00018;
    const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
    const scale = 0.44 * Math.min(w, h);

    for (let i = 0; i < points.length; i += 3) {
      const x = points[i] * cy + points[i + 2] * sy;
      const z0 = -points[i] * sy + points[i + 2] * cy;
      const y = points[i + 1] * cp - z0 * sp;
      const z = points[i + 1] * sp + z0 * cp;
      const depth = 4 / (4 + z);
      ctx.globalAlpha = Math.min(1, depth) ** 1.5 * 0.85;
      const r = 0.9 * depth;
      ctx.fillRect(w / 2 + x * scale * depth - r, h / 2 + y * scale * depth - r, 2 * r, 2 * r);
    }

    frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);

  return () => {
    running = false;
    cancelAnimationFrame(frame);
    host.replaceChildren();
    host.hidden = true;
  };
}
