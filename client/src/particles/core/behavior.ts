import type { Color, Vec2 } from './primitives';

export type Behavior = Drift | Leave | Arrive | Relax | Explode | Oscillate;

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
  brake?: number;   // px/s², as arrive's: it sets how hard the particles speed up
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

/** Live stippling: a soft arrive toward each particle's Voronoi centroid, recomputed as the particles move. */
export type Relax = {
  type: 'relax';
  speed?: number;     // px/s
  brake?: number;     // px/s²
  opacity?: number;   // 0–1, scales the figure's alpha; 0 fades the stipple out in place
  eps?: number;       // px: within this of its centroid a particle counts as converged
};

/** One kick away from `center`, then drag. */
export type Explode = {
  type: 'explode';
  center?: Vec2;      // viewport CSS px; omitted: the center of the view
  speed?: number;     // px/s, mean kick
  spread?: number;    // 0–1, randomness of each kick's speed and direction
  drag?: number;      // 1/s
  fade?: number;      // s: how slowly color and size ease to `color` and `size`; 0 is the engine's default
  color?: Color;      // omitted: particles keep theirs
  size?: number;      // omitted: particles keep theirs
};

/**
 * Each particle is an oscillator pulsing at its own rate, pulled into step with the particles around it. Where the
 * machine current runs, phases are pinned to one fast shared clock and those particles slide all one way.
 */
export type Oscillate = {
  type: 'oscillate';
  frequency?: number;        // Hz, the mean pulse rate
  spread?: number;           // Hz, how far each particle's own rate is from the mean
  coupling?: number;         // rad/s, the pull toward the neighborhood's phase
  lag?: number;              // rad: above 0 the pull runs a little behind, so in-step regions form traveling waves
  machine?: number;          // 0–1, how much of the view the machine current takes
  machineFrequency?: number; // Hz
  machineSpeed?: number;     // px/s
  patchiness?: number;       // 0–1, how much coupling varies across the view and over time
  speed?: number;            // px/s, the gentle flow
  pulse?: number;            // 0–1, how much each beat changes size and brightness
  color?: Color;
  size?: number;
};

// ---------------------

type Params<T extends Behavior['type']> = Omit<Extract<Behavior, { type: T }>, 'type'>;

/** Params with no default: omitted, they mean keep (color, size) or a fallback the behavior documents (center). */
type Optional = 'color' | 'size' | 'center';

export const BEHAVIOR_DEFAULTS = {
  drift: { speed: 24, scale: 0.0025, evolve: 0.04, k: 4 },
  leave: { speed: 900, brake: 1800 },
  arrive: { speed: 900, brake: 1800, overshoot: 0, curve: 2.5, stagger: 0, swirl: 0, wander: 0, eps: 1.5, vMin: 12, appear: 0, fade: 0 },
  relax: { speed: 240, brake: 900, opacity: 1, eps: 1.2 },
  explode: { speed: 700, spread: 0.6, drag: 1.6, fade: 0 },
  oscillate: {
    frequency: 0.5,
    spread: 0.15,
    coupling: 3,
    lag: 0,
    machine: 0,
    machineFrequency: 1.6,
    machineSpeed: 140,
    patchiness: 0.6,
    speed: 14,
    pulse: 0.85,
  },
} satisfies { [T in Behavior['type']]: Required<Omit<Params<T>, Optional>> };
