import type { View } from '../../core';
import * as wgsl from '../shaders/layouts';
import { FigureRecord } from '../state/figures';

/** Keys use 12 bits per axis over the view and its offscreen band. Matches shaders/assign.wgsl. */
const KEY_BITS_PER_AXIS = 12;

export type Curve = 'hilbert' | 'morton';

export type Order = 'radial' | 'reading';

function hilbertKey(x: number, y: number): number {
  const n = 1 << KEY_BITS_PER_AXIS;
  let d = 0;

  for (let s = n >> 1; s > 0; s >>= 1) {
    const rx = (x & s) > 0 ? 1 : 0;
    const ry = (y & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);

    if (ry === 0) {
      if (rx === 1) {
        x = n - 1 - x;
        y = n - 1 - y;
      }
      [x, y] = [y, x];
    }
  }

  return d;
}

function spreadBits(v: number): number {
  let x = v & 0xfff;
  x = (x | (x << 8)) & 0x00ff00ff;
  x = (x | (x << 4)) & 0x0f0f0f0f;
  x = (x | (x << 2)) & 0x33333333;
  x = (x | (x << 1)) & 0x55555555;

  return x;
}

/** Must match curve_key in shaders/assign.wgsl. */
function curveKey(x: number, y: number, view: View, curve: Curve): number {
  const [vw, vh] = view.size;
  const band = 0.1 * Math.max(vw, vh);
  const max = (1 << KEY_BITS_PER_AXIS) - 1;
  const qx = Math.floor(Math.min(1, Math.max(0, (x + band) / (vw + 2 * band))) * max);
  const qy = Math.floor(Math.min(1, Math.max(0, (y + band) / (vh + 2 * band))) * max);

  return curve === 'morton' ? (spreadBits(qx) | (spreadBits(qy) << 1)) >>> 0 : hilbertKey(qx, qy);
}

/** A small, fast generator, so sampling is repeatable within a run. */
function random(seed: number): () => number {
  let s = seed >>> 0 || 1;

  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;

    return (s >>> 0) / 4294967296;
  };
}

type Sample = { x: number; y: number; z: number; color: number; size: number; spread: number };

/** n points distributed as the density: stratified inverse-CDF lookup, jittered within each cell. */
function sampleMap(record: FigureRecord, n: number, rand: () => number): Sample[] {
  const grid = record.grid!;
  const { width, height, density } = grid;
  const cdf = new Float64Array(density.length);

  let total = 0;
  let densest = 0;
  let sparsest = Infinity;
  for (let i = 0; i < density.length; i++) {
    total += density[i];
    cdf[i] = total;
    if (density[i] > 0) {
      densest = Math.max(densest, density[i]);
      sparsest = Math.min(sparsest, density[i]);
    }
  }
  const range = Math.max(densest - sparsest, 1e-6);

  const [hx, hy] = record.halfSize;
  const samples: Sample[] = [];
  if (total <= 0) return samples;

  let cell = 0;
  for (let k = 0; k < n; k++) {
    const u = ((k + rand()) / n) * total;
    while (cell < cdf.length - 1 && cdf[cell] < u) cell++;

    const cx = cell % width;
    const cy = Math.floor(cell / width);
    const luma = grid.colors ? lumaOf(grid.colors[cell]) : 1;
    const look = record.appearanceAt(density[cell], luma);

    let color = record.cellColor(cell);
    if (look.alpha < 1) {
      color = ((color & 0x00ffffff) | (Math.round(look.alpha * ((color >>> 24) & 255)) << 24)) >>> 0;
    }

    samples.push({
      x: -hx + ((cx + rand()) / width) * 2 * hx,
      y: -hy + ((cy + rand()) / height) * 2 * hy,
      z: 0,
      color,
      size: look.size,
      spread: (densest - density[cell]) / range,
    });
  }

  return samples;
}

function lumaOf(c: number): number {
  return (0.2126 * (c & 255) + 0.7152 * ((c >>> 8) & 255) + 0.0722 * ((c >>> 16) & 255)) / 255;
}

/** n of the figure's points: an even subset, or each point repeated with a little jitter when n is larger. */
function samplePoints(record: FigureRecord, n: number, rand: () => number): Sample[] {
  const points = record.points!;
  const count = points.length / 3;
  const samples: Sample[] = [];
  const jitter = n > count ? 0.004 : 0;

  for (let k = 0; k < n; k++) {
    const p = Math.floor(((k + 0.5) / n) * count) % count;
    samples.push({
      x: points[p * 3] + (rand() - 0.5) * jitter,
      y: points[p * 3 + 1] + (rand() - 0.5) * jitter,
      z: points[p * 3 + 2] + (rand() - 0.5) * jitter,
      color: 0,
      size: record.size,
      spread: 1,
    });
  }

  return samples;
}

/** 0–1 along the figure: from its center out, or top to bottom and left to right. A little jitter softens the front. */
function orderOf(s: Sample, [hx, hy]: [number, number], order: Order, rand: () => number): number {
  if (order === 'reading') {
    const y = (s.y + hy) / (2 * hy);
    const x = (s.x + hx) / (2 * hx);
    return Math.min(1, Math.max(0, 0.8 * y + 0.2 * x + (rand() - 0.5) * 0.04));
  }

  const r = Math.hypot(s.x / hx, s.y / hy, s.z) / Math.SQRT2;
  return Math.min(1, Math.max(0, 0.88 * r + 0.12 * rand()));
}

/** n targets for an assign, sorted by the curve key of where they are in the view now; packed as `Target`s. */
export function sampleTargets(record: FigureRecord, n: number, view: View, curve: Curve, order: Order, seed: number): ArrayBuffer {
  const rand = random(seed);
  const samples = record.kind === 'points' ? samplePoints(record, n, rand) : sampleMap(record, n, rand);
  const transform = record.transform(view);

  // Sort by key, with the sample's index in the low bits.
  const ranked = new Float64Array(samples.length);
  samples.forEach((s, i) => {
    const [x, y] = FigureRecord.project(transform, s.x, s.y, s.z);
    ranked[i] = curveKey(x, y, view, curve) * 4194304 + i;
  });
  ranked.sort();

  const out = new ArrayBuffer(Math.max(1, n) * wgsl.TARGET.size);
  const dst = new DataView(out);

  for (let rank = 0; rank < n; rank++) {
    // A figure with no mass still gives every member a target: the center.
    const s = samples.length ? samples[ranked[rank % samples.length] % 4194304] : { x: 0, y: 0, z: 0, color: 0, size: record.size, spread: 1 };
    wgsl.writeTarget(dst, rank * wgsl.TARGET.size, {
      local: [s.x, s.y, s.z, -1],
      color: s.color,
      size: s.size,
      order: orderOf(s, record.halfSize, order, rand),
      spread: s.spread,
    });
  }

  return out;
}
