import type { Binding, Color, MapFigureSource, ViewportPlacement } from '../core';

/** Where a composition's particles read their tone: dark ink on a light page, or light on a dark one. */
export type Tone = 'ink' | 'light';

/** The JSON the editor writes, one per image. Paths are relative to the JSON. */
export type Composition = {
  version: 1;
  /** Density maps (red channel), one per tone. */
  density: Record<Tone, string>;
  /** The source image's colors, for a color binding. */
  color?: string;
  /** Static stipples for pages without WebGPU, one per tone. */
  fallback?: Record<Tone, string>;
  transform: ViewportPlacement['transform'];
  /** Most particles it may take. */
  count: number;
  grid?: number;
  /** Dot diameter in CSS px. */
  dot?: number;
  /** Spacing between dots where the map is full, as a fraction of their diameter; under 1 they overlap into a mass. */
  overlap?: number;
  /** How strongly the image takes the theme's color, 0 to 1; below 1 it's mixed toward the page, lighter than the text. */
  strength?: number;
  bindings?: (Binding | { from: 'color'; to: 'color' })[];
  hold?: { scaleRatePerSec: number };
  /** Credit for the image, shown with it. */
  source?: { title: string; author?: string; year?: string; url?: string; license?: string };
  /** How the maps were made, so the editor can re-open the composition. The site never reads it. */
  editor?: unknown;
};

export type LoadedComposition = {
  url: string;
  composition: Composition;
  /** Width over height of the maps. */
  aspect: number;
  /** Mean density of each tone's map, 0 to 1: how much of the image is filled. */
  coverage: Record<Tone, number>;
  /** A figure source for the given tone and solid color; `place` maps the stored transform to the view. */
  source(tone: Tone, color: Color, place?: (t: ViewportPlacement['transform']) => ViewportPlacement): MapFigureSource;
};

function meanRed(image: ImageBitmap): number {
  const size = 128;
  const ctx = new OffscreenCanvas(size, size).getContext('2d')!;
  ctx.drawImage(image, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += data[i];

  return sum / (255 * size * size);
}

async function bitmap(url: string): Promise<ImageBitmap> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);

  return createImageBitmap(await response.blob());
}

export async function loadComposition(url: string): Promise<LoadedComposition> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);

  const composition = (await response.json()) as Composition;
  const resolve = (path: string) => new URL(path, new URL(url, location.href)).href;

  const [ink, light, color] = await Promise.all([
    bitmap(resolve(composition.density.ink)),
    bitmap(resolve(composition.density.light)),
    composition.color && composition.bindings?.some((b) => b.from === 'color') ? bitmap(resolve(composition.color)) : undefined,
  ]);

  const bindings = (composition.bindings ?? []).filter((b): b is Binding => b.from !== 'color');

  return {
    url,
    composition,
    aspect: ink.width / ink.height,
    coverage: { ink: meanRed(ink), light: meanRed(light) },
    source: (tone, solid, place) => ({
      kind: 'map',
      density: tone === 'ink' ? ink : light,
      color: color ?? solid,
      size: composition.dot,
      grid: composition.grid,
      bindings,
      placement: place ? place(composition.transform) : { space: 'viewport', transform: composition.transform },
    }),
  };
}
