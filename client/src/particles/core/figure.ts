// Figure sources: where particles can go. Arguments to createFigure / updateFigure.
//
// A figure is final maps plus placement. Producing the maps (filters, tone curves, text
// rasterization) happens upstream: in the editor for compositions, in the DOM adapter for text.

import type { Vec2 } from './math';

export type Fit = 'contain' | 'cover';

export type FigureTransform = {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  fit: Fit;
};

export type FigurePlacement =
  | { space: 'viewport'; transform: FigureTransform }                         // compositions
  | { space: 'document'; rect: { x: number; y: number; w: number; h: number } };  // DOM text, CSS px

export type FigureSource = {
  /** Final density in the red channel (or alpha for glyph masks); no further shaping is applied. */
  density: ImageBitmap;

  /** Color channel. Either a map, or one solid color such as a glyph's computed CSS color. */
  color?: ImageBitmap | [number, number, number, number];

  placement: FigurePlacement;
  bindings?: Binding[];

  /** Relax grid override; the engine picks one by default. */
  grid?: number;
};

export type Binding = {
  from: 'density' | 'color' | 'luma';
  to: 'size' | 'color' | 'alpha';
  curve?: Vec2[];                        // piecewise-linear; identity by default
};

export type FigurePatch = {
  /** Replace the maps; particles keep relaxing toward the new density. */
  density?: ImageBitmap;
  color?: FigureSource['color'];

  placement?: FigurePlacement;
  bindings?: Binding[];
  grid?: number;

  /** Slow outward scale about the density-weighted center. */
  drift?: { scaleRatePerSec: number };
};
