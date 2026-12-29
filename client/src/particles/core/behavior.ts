import type { Color } from './primitives';

export type Behavior = Drift | Leave | Arrive;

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

/** Flies each particle to its assigned target and lands it there; new particles enter past the edge nearest their target. */
export type Arrive = {
  type: 'arrive';
  speed?: number;     // px/s, top speed
  brake?: number;     // px/s², the deceleration it plans to stop with
  overshoot?: number; // 0–1: 0 never overshoots; 1 caps braking at `brake`, so fast arrivals overshoot once
  curve?: number;     // 1/s, how fast sideways velocity dies; low values curve in wide
  stagger?: number;   // s: a particle starts after order × stagger, so the figure draws in along its curve
  swirl?: number;     // px/s² sideways push around the target, strongest early in the flight
  wander?: number;    // px/s² noise, strongest mid-flight and gone at landing
  eps?: number;       // px: within this, and slower than vMin, a particle has arrived
  vMin?: number;      // px/s
  appear?: number;    // px: new particles appear within this of their target and fade in; 0 enters from offscreen
  fade?: number;      // s: how slowly color and size ease to the target's; 0 is the engine's default
  color?: Color;      // omitted: the figure's
  size?: number;      // omitted: the figure's
};




// ---------------------

type Params<T extends Behavior['type']> = Omit<Extract<Behavior, { type: T }>, 'type'>;

/** Params with no default: omitted, they mean keep the particle's own. */
type Optional = 'color' | 'size';

export const BEHAVIOR_DEFAULTS = {
  drift: { speed: 24, scale: 0.0025, evolve: 0.04, k: 4 },
  leave: { speed: 500 },
  arrive: { speed: 900, brake: 1800, overshoot: 0, curve: 2.5, stagger: 0, swirl: 0, wander: 0, eps: 1.5, vMin: 12, appear: 0, fade: 0 },
} satisfies { [T in Behavior['type']]: Required<Omit<Params<T>, Optional>> };
