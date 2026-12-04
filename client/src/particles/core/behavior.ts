import type { Color } from './primitives';

export type Behavior = Drift | Leave;

// ----- Behaviors -----

/** Curl-noise flow, kept inside the view and its offscreen band. */
export type Drift = {
  type: 'drift';
  speed?: number;   // px/s
  scale?: number;   // noise units per px
  evolve?: number;  // noise drift per second
  k?: number;       // how tightly velocity tracks the flow; low values clump
  color?: Color;    // omitted: particles keep theirs
  size?: number;    // CSS px diameter; omitted: particles keep theirs
};

/** Out through the nearest edge. */
export type Leave = {
  type: 'leave';
  speed?: number;   // px/s
};

// ---------------------

type Params<T extends Behavior['type']> = Omit<Extract<Behavior, { type: T }>, 'type'>;

export const BEHAVIOR_DEFAULTS = {
  drift: { speed: 24, scale: 0.0025, evolve: 0.04, k: 4 },
  leave: { speed: 500 },
} satisfies { [T in Behavior['type']]: Required<Omit<Params<T>, 'color' | 'size'>> };
