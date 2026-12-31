import type { Arrive, Behavior, Color, ViewportPlacement } from '../particles/core';
import type { Composition } from '../particles/director';
import type { Theme } from './themes';

export type Rect = { x: number; y: number; w: number; h: number };
export type Transform = ViewportPlacement['transform'];

/** Matches the phone breakpoint in site.css. */
const WIDE = '(min-width: 861px)';

/** Most particles the image, object or text held by the stage track may take. */
export const STAGE_BUDGET = 46_000;

/** The local half extents the engine gives a map with this aspect: its longer side is 1. */
function halfSize(aspect: number): [number, number] {
  return aspect >= 1 ? [0.5, 0.5 / aspect] : [0.5 * aspect, 0.5];
}

function fitScale(fit: 'contain' | 'cover', w: number, h: number, [hx, hy]: [number, number]): number {
  return fit === 'cover' ? Math.max(w / (2 * hx), h / (2 * hy)) : Math.min(w / (2 * hx), h / (2 * hy));
}

/** On phones a composition fills the stage box; elsewhere it uses its own transform, which may run past it. */
export function galleryTransform(t: Transform): Transform {
  return matchMedia(WIDE).matches ? t : { ...t, x: 0.5, y: 0.5, scale: 1 };
}

/** A transform relative to the stage region, as the engine's viewport placement. */
export function regionPlacement(t: Transform, aspect: number, region: Rect): ViewportPlacement {
  const half = halfSize(aspect);

  return {
    space: 'viewport',
    transform: {
      x: (region.x + t.x * region.w) / innerWidth,
      y: (region.y + t.y * region.h) / innerHeight,
      scale: (t.scale * fitScale(t.fit, region.w, region.h, half)) / fitScale(t.fit, innerWidth, innerHeight, half),
      rotation: t.rotation,
      fit: t.fit,
    },
  };
}

/** The image's drawn rectangle before rotation, in viewport CSS px. */
export function drawnRect(t: Transform, aspect: number, region: Rect): Rect {
  const half = halfSize(aspect);
  const px = t.scale * fitScale(t.fit, region.w, region.h, half);
  const w = 2 * half[0] * px;
  const h = 2 * half[1] * px;

  return { x: region.x + t.x * region.w - w / 2, y: region.y + t.y * region.h - h / 2, w, h };
}

/** CSS px² of the drawn rectangle that's on screen, ignoring rotation. */
export function visibleArea(t: Transform, aspect: number, region: Rect): number {
  const r = drawnRect(t, aspect, region);
  const span = (start: number, size: number, view: number) => Math.max(0, Math.min(start + size, view) - Math.max(start, 0));

  return span(r.x, r.w, innerWidth) * span(r.y, r.h, innerHeight);
}

/** Enough dots, packed hexagonally at the composition's spacing, to fill the image's mass. */
export function imageCount(c: Pick<Composition, 'dot' | 'overlap' | 'count'>, coverage: number, area: number): number {
  const { dot = 6, overlap = 0.62, count } = c;
  const spacing = dot * overlap;

  return Math.round(Math.min(count, STAGE_BUDGET, (coverage * area) / (spacing * spacing * 0.866)));
}

/** How an image forms: one motion for everything the particles draw, as the stage uses it. */
export const FORM: Arrive = { type: 'arrive', speed: 1000, brake: 1500, curve: 3, stagger: 0.4, eps: 0.8, fade: 0.6 };

/** An image settling into an even stipple; particles still on their way in finish at the speed they form at. */
export const SETTLE: Behavior = { type: 'relax', speed: FORM.speed, brake: FORM.brake };

/** How long a formed image holds before the next one replaces it. */
export const HOLD_MS = 10_000;

/** How fast a held image's sparsest parts spread out, per second, unless its composition sets its own. */
export const DRIFT = 0.02;

/** The theme's image color, mixed toward the page by the composition's strength. */
export function imageColor(theme: Theme, c: Pick<Composition, 'strength'>): Color {
  const strength = Math.min(1, Math.max(0, c.strength ?? 1));
  const mass = theme.particles.mass;
  const bg = hexColor(theme.colors.bg);

  return [0, 1, 2].map((i) => bg[i] + (mass[i] - bg[i]) * strength).concat(mass[3]) as Color;
}

function hexColor(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
