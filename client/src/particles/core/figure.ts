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
  | { space: 'viewport'; transform: FigureTransform }
  | { space: 'document'; rect: { x: number; y: number; w: number; h: number } };  // CSS px

export type FigureSource = {
  /** Final density in the red channel (or alpha for glyph masks); no further shaping is applied. */
  density: ImageBitmap;

  color?: ImageBitmap | [number, number, number, number];

  placement: FigurePlacement;
  bindings?: Binding[];

  grid?: number;
};

export type Binding = {
  from: 'density' | 'color' | 'luma';
  to: 'size' | 'color' | 'alpha';
  curve?: Vec2[];                        // piecewise-linear; identity by default
};

export type FigurePatch = {
  density?: ImageBitmap;
  color?: FigureSource['color'];

  placement?: FigurePlacement;
  bindings?: Binding[];
  grid?: number;

  /** Slow outward scale about the density-weighted center. */
  drift?: { scaleRatePerSec: number };
};
