import type { Color } from './primitives';

declare const handle: unique symbol;

/** A place particles can go. */
export type FigureH = { readonly [handle]: 'figure' };

/** Pixels the engine reads: an ImageBitmap, or raw RGBA. */
export type Pixels = ImageBitmap | { width: number; height: number; data: Uint8ClampedArray };

/**
 * A figure is targets plus a placement. A map figure is a final density map (red channel, or alpha for glyph
 * masks) that particles stipple; a point figure is a fixed set of 3D points, projected onto the view.
 */
export type FigureSource = MapFigureSource | PointFigureSource;

export type MapFigureSource = {
  kind: 'map';
  density: Pixels;
  densityChannel?: 'red' | 'alpha';             // default red
  color?: Pixels | Color;                        // a map, or one solid color
  placement: FigurePlacement;
  size?: number;                                 // CSS px diameter, unless a binding sets it; default 2
  bindings?: Binding[];
  grid?: number;                                 // relax grid's longer side; the engine picks by default
};

export type PointFigureSource = {
  kind: 'points';
  points: Float32Array;                          // x, y, z per point, in local units (about −1 to 1)
  color: Color;
  size: number;                                  // CSS px diameter at depth scale 1
  placement: ViewportPlacement;
  camera?: number;                               // perspective distance in local units; default 4
  fog?: number;                                  // far points dim by depthScale^fog; default 1.5
  spin?: { axis: [number, number, number]; rate: number };  // rad/s
};

export type FigurePlacement = ViewportPlacement | DocumentPlacement | ScreenPlacement;

/** Normalized viewport position; scale 1 fits the figure to the view. */
export type ViewportPlacement = {
  space: 'viewport';
  transform: { x: number; y: number; scale: number; rotation: number; fit: 'contain' | 'cover' };
};

/** Viewport CSS px; stays put when the page scrolls (fixed and sticky elements). */
export type ScreenPlacement = {
  space: 'screen';
  rect: { x: number; y: number; w: number; h: number };
};

/** Document CSS px; follows the page's scroll. */
export type DocumentPlacement = {
  space: 'document';
  rect: { x: number; y: number; w: number; h: number };
};

export type Binding = {
  from: 'density' | 'luma';
  to: 'size' | 'alpha';
  curve?: [number, number][];                    // piecewise-linear over 0–1; identity by default
};

export type FigurePatch = {
  density?: Pixels;
  color?: Pixels | Color;
  placement?: FigurePlacement;
  bindings?: Binding[];
  drift?: { scaleRatePerSec: number };           // slow outward scale about the figure's center
  spin?: { axis: [number, number, number]; rate: number };
  orientation?: [number, number, number];        // point figures: yaw, pitch, roll in radians
  turn?: [number, number];                       // point figures: turn by this yaw and pitch now, in view axes
};

export type AssignOptions = {
  match?: 'hilbert' | 'morton';                  // default 'hilbert'
  /** How targets are ordered for arrive's stagger: from the center out (default), or line by line like text. */
  order?: 'radial' | 'reading';
  arrival?: { frac?: number; timeoutMs?: number }; // default 0.95 within 6 s
};

export type EngineEvent = 'arrived' | 'converged' | 'timeout';

export type Unsub = () => void;
