import type { Binding, Color, FigurePatch, FigurePlacement, FigureSource, Pixels, View } from '../../core';
import * as wgsl from '../shaders/layouts';

/** Figures alive at once. Matches `FIGURE_COUNT` in shaders/common.wgsl. */
export const FIGURE_COUNT = 32;

/** Map figures are resampled so their longer side is at most this many cells. */
const MAX_GRID = 4096;

const DEFAULT_DOT = 2;

type Mat3 = [number, number, number, number, number, number, number, number, number];

const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

// ----- Small math -----

function multiply(a: Mat3, b: Mat3): Mat3 {
  const out = new Array(9).fill(0) as Mat3;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }

  return out;
}

/** Rotation about a unit axis (Rodrigues), as a matrix. */
function axisRotation([x, y, z]: [number, number, number], angle: number): Mat3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;

  return [
    c + x * x * t, x * y * t - z * s, x * z * t + y * s,
    y * x * t + z * s, c + y * y * t, y * z * t - x * s,
    z * x * t - y * s, z * y * t + x * s, c + z * z * t,
  ];
}

function normalize(v: [number, number, number]): [number, number, number] {
  const len = Math.hypot(...v) || 1;

  return [v[0] / len, v[1] / len, v[2] / len];
}

/** Yaw about y, then pitch about x, then roll about z. */
function orientation([yaw, pitch, roll]: [number, number, number]): Mat3 {
  return multiply(axisRotation([0, 0, 1], roll), multiply(axisRotation([1, 0, 0], pitch), axisRotation([0, 1, 0], yaw)));
}

/** Piecewise-linear over 0–1; identity without points. */
export function evalCurve(curve: [number, number][] | undefined, x: number): number {
  if (!curve || curve.length === 0) return x;
  if (x <= curve[0][0]) return curve[0][1];

  for (let i = 1; i < curve.length; i++) {
    const [x1, y1] = curve[i];
    if (x <= x1) {
      const [x0, y0] = curve[i - 1];
      return y0 + ((x - x0) / Math.max(x1 - x0, 1e-9)) * (y1 - y0);
    }
  }

  return curve[curve.length - 1][1];
}

// ----- Reading pixels -----

/** RGBA at `width` × `height`, resampled from the source with smoothing. */
function readPixels(src: Pixels, width: number, height: number): Uint8ClampedArray {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';

  if ('close' in src) {
    ctx.drawImage(src, 0, 0, width, height);
  } else {
    const full = new OffscreenCanvas(src.width, src.height);
    full.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(src.data), src.width, src.height), 0, 0);
    ctx.drawImage(full, 0, 0, width, height);
  }

  return ctx.getImageData(0, 0, width, height).data;
}

function packColor([r, g, b, a]: Color): number {
  const q = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);

  return (q(r) | (q(g) << 8) | (q(b) << 16) | (q(a) << 24)) >>> 0;
}

// ----- Figures -----

/** Map figures: a density grid in the figure's local frame. */
export type DensityGrid = {
  width: number;
  height: number;
  density: Float32Array;          // 0–1 per cell, rows from the top
  colors?: Uint32Array;           // sRGB unorm8x4 per cell, from a color map
};

export class FigureRecord {
  readonly kind: FigureSource['kind'];

  /** Half extents of the local frame. */
  halfSize: [number, number] = [0.5, 0.5];

  grid?: DensityGrid;
  points?: Float32Array;

  color: Color = [0, 0, 0, 1];
  size = DEFAULT_DOT;
  bindings: Binding[] = [];

  /** The GPU revision of the maps; passes that cache per-figure data rebuild when it changes. */
  revision = 0;

  private placement: FigurePlacement;
  private densityChannel: 'red' | 'alpha' = 'red';
  private rotation: Mat3 = IDENTITY;
  private spin?: { axis: [number, number, number]; rate: number };
  private driftRate = 0;
  private driftScale = 1;
  private camera = 0;
  private fog = 0;

  constructor(src: FigureSource) {
    this.kind = src.kind;
    this.placement = src.placement;

    if (src.kind === 'points') {
      this.points = src.points;
      this.color = [...src.color];
      this.size = src.size;
      this.camera = src.camera ?? 4;
      this.fog = src.fog ?? 1.5;
      this.spin = src.spin && { axis: normalize(src.spin.axis), rate: src.spin.rate };
      this.halfSize = [1, 1];
    } else {
      this.bindings = src.bindings ?? [];
      this.size = src.size ?? DEFAULT_DOT;
      this.densityChannel = src.densityChannel ?? 'red';
      this.setMaps(src.density, src.color, src.grid);
    }
  }

  get hasColorMap(): boolean {
    return !!this.grid?.colors || this.bindings.some((b) => b.to === 'alpha');
  }

  update(patch: FigurePatch): void {
    if (patch.bindings) this.bindings = patch.bindings;
    if (patch.placement) this.placement = patch.placement;
    if (patch.drift) this.driftRate = patch.drift.scaleRatePerSec;
    if (patch.spin) this.spin = { axis: normalize(patch.spin.axis), rate: patch.spin.rate };
    if (patch.orientation) this.rotation = orientation(patch.orientation);
    if (patch.turn) {
      const [yaw, pitch] = patch.turn;
      this.rotation = multiply(axisRotation([1, 0, 0], pitch), multiply(axisRotation([0, 1, 0], yaw), this.rotation));
    }

    if (patch.density) {
      this.setMaps(patch.density, patch.color, undefined);
    } else if (patch.color && Array.isArray(patch.color)) {
      this.color = [...patch.color] as Color;
    } else if (patch.color && this.grid) {
      this.grid.colors = this.readColors(patch.color as Pixels, this.grid.width, this.grid.height);
      this.revision++;
    }

    if (patch.placement) this.driftScale = 1;
  }

  /** Moves time forward by `dt` seconds: spin and outward drift. */
  advance(dt: number): void {
    if (this.spin && this.spin.rate !== 0) {
      this.rotation = multiply(axisRotation(this.spin.axis, this.spin.rate * dt), this.rotation);
    }
    if (this.driftRate !== 0) {
      this.driftScale *= Math.exp(this.driftRate * dt);
    }
  }

  /** Where the local frame sits in the view, for the shader. */
  transform(view: View): wgsl.Figure {
    const [vw, vh] = view.size;
    let rotation = this.rotation;
    let center: [number, number];
    let scale: number;

    if (this.placement.space === 'document' || this.placement.space === 'screen') {
      const { x, y, w, h } = this.placement.rect;
      const [sx, sy] = this.placement.space === 'document' ? view.scroll ?? [0, 0] : [0, 0];
      center = [x + w / 2 - sx, y + h / 2 - sy];
      scale = 1;
    } else {
      const t = this.placement.transform;
      center = [t.x * vw, t.y * vh];

      if (this.kind === 'points') {
        scale = t.scale * Math.min(vw, vh) * 0.5;
      } else {
        const [hx, hy] = this.halfSize;
        const fit = t.fit === 'cover' ? Math.max(vw / (2 * hx), vh / (2 * hy)) : Math.min(vw / (2 * hx), vh / (2 * hy));
        scale = fit * t.scale;
      }

      if (t.rotation !== 0) {
        rotation = multiply(axisRotation([0, 0, 1], t.rotation), rotation);
      }
    }

    const r = rotation;

    return {
      r0: [r[0], r[1], r[2], 0],
      r1: [r[3], r[4], r[5], 0],
      r2: [r[6], r[7], r[8], 0],
      spin: this.spin ? [...this.spin.axis, this.spin.rate] : [0, 0, 1, 0],
      color: this.color,
      center,
      scale: scale * this.driftScale,
      camera: this.camera,
      sizeScale: 1,
      fog: this.fog,
      colorMap: this.hasColorMap ? 1 : 0,
    };
  }

  /** The viewport position of a local point now, as the shader computes it at the start of the frame. */
  static project(t: wgsl.Figure, x: number, y: number, z: number): [number, number] {
    const px = t.r0[0] * x + t.r0[1] * y + t.r0[2] * z;
    const py = t.r1[0] * x + t.r1[1] * y + t.r1[2] * z;
    const pz = t.r2[0] * x + t.r2[1] * y + t.r2[2] * z;
    const depth = t.camera > 0 ? t.camera / Math.max(t.camera + pz, 0.05 * t.camera) : 1;

    return [t.center[0] + t.scale * depth * px, t.center[1] + t.scale * depth * py];
  }

  private setMaps(density: Pixels, color: Pixels | Color | undefined, grid: number | undefined): void {
    const longest = Math.min(grid ?? MAX_GRID, MAX_GRID, Math.max(density.width, density.height));
    const fit = longest / Math.max(density.width, density.height);
    const width = Math.max(1, Math.round(density.width * fit));
    const height = Math.max(1, Math.round(density.height * fit));

    const rgba = readPixels(density, width, height);
    const values = new Float32Array(width * height);
    const offset = this.densityChannel === 'red' ? 0 : 3;
    for (let i = 0; i < values.length; i++) {
      values[i] = rgba[i * 4 + offset] / 255;
    }

    this.grid = { width, height, density: values };

    if (Array.isArray(color)) {
      this.color = [...color] as Color;
    } else if (color) {
      this.grid.colors = this.readColors(color as Pixels, width, height);
    }

    if (this.placement.space !== 'viewport') {
      this.halfSize = [this.placement.rect.w / 2, this.placement.rect.h / 2];
    } else {
      const longestSide = Math.max(width, height);
      this.halfSize = [width / longestSide / 2, height / longestSide / 2];
    }

    this.revision++;
  }

  /** Colors only: wherever a pixel has any coverage it is opaque, so edge targets aren't dimmed twice. */
  private readColors(src: Pixels, width: number, height: number): Uint32Array {
    const colors = new Uint32Array(readPixels(src, width, height).buffer.slice(0));
    for (let i = 0; i < colors.length; i++) {
      if (colors[i] >>> 24) colors[i] = (colors[i] | 0xff000000) >>> 0;
    }

    return colors;
  }

  /** Each binding's value at a cell: size in CSS px, alpha 0–1. */
  appearanceAt(density: number, luma: number): { size: number; alpha: number } {
    let size = this.size;
    let alpha = 1;

    for (const b of this.bindings) {
      const value = evalCurve(b.curve, b.from === 'density' ? density : luma);
      if (b.to === 'size') size = value;
      else alpha = value;
    }

    return { size, alpha };
  }

  cellColor(cell: number): number {
    return this.grid?.colors ? this.grid.colors[cell] : packColor(this.color);
  }
}

export { packColor };

/** The figure table on the GPU, and which of its slots are in use. */
export class FigureTable {
  readonly buffer: GPUBuffer;

  readonly records: (FigureRecord | undefined)[] = [];

  private data = new ArrayBuffer(FIGURE_COUNT * wgsl.FIGURE.size);
  private view = new DataView(this.data);

  constructor(device: GPUDevice) {
    this.buffer = device.createBuffer({
      label: 'figures',
      size: this.data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
  }

  add(record: FigureRecord): number {
    const slot = this.records.findIndex((r, i) => r === undefined && i < FIGURE_COUNT);
    const index = slot >= 0 ? slot : this.records.length;
    if (index >= FIGURE_COUNT) {
      throw new RangeError(`the figure table is full: all ${FIGURE_COUNT} slots are in use`);
    }

    this.records[index] = record;

    return index;
  }

  remove(index: number): void {
    this.records[index] = undefined;
  }

  /** Writes every figure's transform for this frame. Small enough to send whole each frame. */
  upload(queue: GPUQueue, view: View): void {
    this.records.forEach((record, i) => {
      if (record) wgsl.writeFigure(this.view, i * wgsl.FIGURE.size, record.transform(view));
    });

    queue.writeBuffer(this.buffer, 0, this.data);
  }

  advance(dt: number): void {
    for (const record of this.records) {
      record?.advance(dt);
    }
  }

  destroy(): void {
    this.buffer.destroy();
  }
}
