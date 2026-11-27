// Figure sources: where particles can go. Both kinds end as a density map plus channel maps.

import type { Vec2 } from './math';

export type FigureSource = ImageFigure | MaskFigure;

export type Fit = 'contain' | 'cover';

export type FigureTransform = { x: number; y: number; scale: number; rotation: number; fit: Fit };

export type ImageFigure = {
  kind: 'image';
  image: ImageBitmap | string;           // bitmap, or URL the engine fetches
  space: 'viewport';
  transform: FigureTransform;
  filters: Filter[];                     // run in order; their output becomes density
  tone?: 'linear' | 'square' | number;   // exponent on density; default 'square'
  bindings: Binding[];
  grid?: number;                         // relax grid override; engine picks by default
};

export type MaskFigure = {
  kind: 'mask';
  mask: ImageBitmap;                     // alpha = glyph coverage = density
  space: 'document';
  rect: { x: number; y: number; w: number; h: number };  // document CSS px
  color: [number, number, number, number];
  bindings?: Binding[];
};

export type Filter =
  | { type: 'saturation'; amount: number }
  | { type: 'invert' }
  | { type: 'levels'; black: number; white: number; gamma: number }
  | { type: 'contrast'; amount: number }
  | { type: 'blur'; radius: number }
  | { type: 'edge'; amount: number }
  | { type: string; [param: string]: unknown };

export type Binding = {
  from: 'density' | 'source.rgb' | 'source.a' | 'source.luma' | 'filtered.luma';
  to: 'size' | 'color' | 'alpha';
  curve?: Vec2[];                        // piecewise-linear; identity by default
};

export type FigurePatch = Partial<Pick<ImageFigure, 'transform' | 'filters' | 'tone' | 'bindings' | 'grid'>> & {
  drift?: { scaleRatePerSec: number };
};
