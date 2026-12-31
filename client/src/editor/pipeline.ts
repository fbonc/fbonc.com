// Turns a source image into a density map: crop, read a value from each pixel, blur, levels, mask, solidify, fade the
// edges, tone. Everything runs on the CPU at the map's resolution, which is small enough to redo on every change.

export type Source = 'darkness' | 'brightness' | 'ink' | 'warmth' | 'map';

export type Pipeline = {
  /** Left, top, right, bottom, as fractions of the source image. */
  crop: [number, number, number, number];
  /** The map's longer side, px. */
  resolution: number;
  source: Source;
  /** Radius in map px. */
  blur: number;
  levels: { black: number; white: number; gamma: number };
  /** 0 to 1: how far everything inside the shape is lifted to full density, leaving only its edge soft. */
  solid: number;
  /** Fades the shape out near the crop's edges over `width` (a fraction of the shorter side), raggedly. */
  edge: { width: number; roughness: number };
  /** Exponent applied last. */
  tone: number;
};

export const SOURCES: Record<Source, string> = {
  darkness: 'Darkness: dark is dense',
  brightness: 'Brightness: light is dense',
  ink: 'Ink: anything not white paper',
  warmth: 'Warmth: red over blue, for skin',
  map: 'Map: the image is already a density map',
};

export function defaultPipeline(source: Source = 'darkness'): Pipeline {
  return {
    crop: [0, 0, 1, 1],
    resolution: 1024,
    source,
    blur: source === 'map' ? 0 : 1.5,
    levels: { black: 0, white: 1, gamma: 1 },
    solid: 0,
    edge: { width: 0, roughness: 0.5 },
    tone: 1,
  };
}

export type DensityMap = { width: number; height: number; data: Float32Array };

/**
 * `mask`, when given, covers the whole source image (any resolution): its alpha is how much of each pixel to keep.
 */
export function run(image: CanvasImageSource & { width: number; height: number }, p: Pipeline, mask?: OffscreenCanvas): DensityMap {
  const [x0, y0, x1, y1] = p.crop;
  const sw = Math.max(1, (x1 - x0) * image.width);
  const sh = Math.max(1, (y1 - y0) * image.height);
  const k = p.resolution / Math.max(sw, sh);
  const width = Math.max(1, Math.round(sw * k));
  const height = Math.max(1, Math.round(sh * k));

  const rgba = draw(image, [x0 * image.width, y0 * image.height, sw, sh], width, height);
  const v = new Float32Array(width * height);
  for (let i = 0; i < v.length; i++) v[i] = value(p.source, rgba[i * 4] / 255, rgba[i * 4 + 1] / 255, rgba[i * 4 + 2] / 255);

  blur(v, width, height, p.blur);

  const { black, white, gamma } = p.levels;
  const span = Math.max(white - black, 1e-3);
  for (let i = 0; i < v.length; i++) v[i] = Math.pow(clamp01((v[i] - black) / span), 1 / gamma);

  if (mask) {
    const m = draw(mask, [x0 * mask.width, y0 * mask.height, (x1 - x0) * mask.width, (y1 - y0) * mask.height], width, height);
    for (let i = 0; i < v.length; i++) v[i] *= m[i * 4 + 3] / 255;
  }

  if (p.solid > 0) {
    for (let i = 0; i < v.length; i++) v[i] += (smoothstep(0.04, 0.4, v[i]) - v[i]) * p.solid;
  }

  if (p.edge.width > 0) fadeEdges(v, width, height, p.edge.width, p.edge.roughness);

  if (p.tone !== 1) for (let i = 0; i < v.length; i++) v[i] = Math.pow(v[i], p.tone);

  return { width, height, data: v };
}

function value(source: Source, r: number, g: number, b: number): number {
  switch (source) {
    case 'darkness': return 1 - luma(r, g, b);
    case 'brightness': return luma(r, g, b);
    case 'ink': return 1 - Math.min(r, g, b);
    case 'warmth': return clamp01((r - b) * 2.5);
    case 'map': return r;
  }
}

function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function draw(image: CanvasImageSource, [sx, sy, sw, sh]: number[], width: number, height: number): Uint8ClampedArray {
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, width, height);

  return ctx.getImageData(0, 0, width, height).data;
}

/** Three box blurs in each direction, close to a Gaussian of this radius. */
function blur(v: Float32Array, w: number, h: number, radius: number): void {
  const r = Math.round(radius);
  if (r < 1) return;
  const tmp = new Float32Array(v.length);
  for (let pass = 0; pass < 3; pass++) {
    boxLine(v, tmp, w, h, r, 1, w);
    boxLine(tmp, v, h, w, r, w, 1);
  }
}

/** Box-blurs `lines` lines of `n` samples each, `step` apart, lines `stride` apart, from `src` into `dst`. */
function boxLine(src: Float32Array, dst: Float32Array, n: number, lines: number, r: number, step: number, stride: number): void {
  const scale = 1 / (2 * r + 1);
  for (let line = 0; line < lines; line++) {
    const base = line * stride;
    const at = (i: number) => src[base + Math.min(n - 1, Math.max(0, i)) * step];
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += at(i);
    for (let i = 0; i < n; i++) {
      dst[base + i * step] = sum * scale;
      sum += at(i + r + 1) - at(i - r);
    }
  }
}

function fadeEdges(v: Float32Array, w: number, h: number, width: number, roughness: number): void {
  const short = Math.min(w, h);
  const coarse = noise(w, h, short / 10, 1);
  const fine = noise(w, h, short / 40, 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const d = Math.min(x + 0.5, w - x - 0.5, y + 0.5, h - y - 0.5) / short;
      const n = 0.6 * coarse[i] + 0.4 * fine[i];
      const reach = width * (1 - roughness + roughness * 2 * n);
      const t = clamp01(d / Math.max(reach, 1e-4));
      v[i] *= t * t * (3 - 2 * t);
    }
  }
}

/** Smooth value noise in [0, 1], cells about `cell` px across. */
function noise(w: number, h: number, cell: number, seed: number): Float32Array {
  const c = Math.max(2, cell);
  const gw = Math.ceil(w / c) + 2;
  const gh = Math.ceil(h / c) + 2;
  const grid = new Float32Array(gw * gh);
  let s = seed * 2654435761;
  for (let i = 0; i < grid.length; i++) {
    s = (s ^ (s << 13)) >>> 0;
    s = (s ^ (s >>> 17)) >>> 0;
    s = (s ^ (s << 5)) >>> 0;
    grid[i] = s / 4294967296;
  }

  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const gy = y / c;
    const iy = Math.floor(gy);
    const fy = smooth(gy - iy);
    for (let x = 0; x < w; x++) {
      const gx = x / c;
      const ix = Math.floor(gx);
      const fx = smooth(gx - ix);
      const a = grid[iy * gw + ix] + (grid[iy * gw + ix + 1] - grid[iy * gw + ix]) * fx;
      const b = grid[(iy + 1) * gw + ix] + (grid[(iy + 1) * gw + ix + 1] - grid[(iy + 1) * gw + ix]) * fx;
      out[y * w + x] = a + (b - a) * fy;
    }
  }

  return out;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smoothstep = (a: number, b: number, x: number) => smooth(clamp01((x - a) / (b - a)));

// ----- Output -----

/** The map as RGBA pixels, density in red (and green and blue, so it reads as grey). */
export function toPixels(map: DensityMap): { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> } {
  const data = new Uint8ClampedArray(map.width * map.height * 4);
  for (let i = 0; i < map.data.length; i++) {
    const v = Math.round(map.data[i] * 255);
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }

  return { width: map.width, height: map.height, data };
}

export function coverage(map: DensityMap): number {
  let sum = 0;
  for (const v of map.data) sum += v;

  return sum / map.data.length;
}

/** The part of the crop that has any density, as a crop of the source image. */
export function contentCrop(map: DensityMap, crop: Pipeline['crop'], threshold = 0.03): Pipeline['crop'] {
  let minX = map.width, minY = map.height, maxX = -1, maxY = -1;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (map.data[y * map.width + x] <= threshold) continue;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
  }
  if (maxX < 0) return crop;

  const [x0, y0, x1, y1] = crop;
  const fx = (x: number) => x0 + (x / map.width) * (x1 - x0);
  const fy = (y: number) => y0 + (y / map.height) * (y1 - y0);

  return [fx(minX), fy(minY), fx(maxX + 1), fy(maxY + 1)];
}

/** The static stipple shown without WebGPU: a hexagonal halftone of the map, as an alpha mask the theme tints. */
export function halftone(map: DensityMap): OffscreenCanvas {
  const k = 2;
  const step = 7;
  const canvas = new OffscreenCanvas(map.width, map.height);
  const big = new OffscreenCanvas(map.width * k, map.height * k);
  const ctx = big.getContext('2d')!;
  ctx.fillStyle = '#000';

  for (let row = 0, y = step / 2; y < map.height; row++, y += step * 0.866) {
    for (let x = step / 2 + (row % 2) * (step / 2); x < map.width; x += step) {
      const v = map.data[Math.floor(y) * map.width + Math.floor(x)];
      if (v < 0.04) continue;
      const r = step * 0.62 * Math.min(1, Math.sqrt(v) * 1.15) * k;
      ctx.beginPath();
      ctx.arc(x * k, y * k, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const out = canvas.getContext('2d')!;
  out.imageSmoothingQuality = 'high';
  out.drawImage(big, 0, 0, map.width, map.height);

  return canvas;
}
