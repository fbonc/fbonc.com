// Arguments to the troupe methods: where recruits come from, and how assignment matches.

import type { FigureH } from './handles';
import type { Vec2 } from './math';

export type SpawnOrigin =
  | { at: 'disc'; center: Vec2; radius: number }  // appear at rest, uniformly in the disc
  | { at: 'figure'; figure: FigureH };            // appear in place at figure samples

/** Tried in order; any remainder still spawns. */
export type Source = 'ambient' | { spawn: SpawnOrigin };

export type MatchKey = 'hilbert' | 'morton' | { attr: string };

export type AssignOptions = {
  match?: MatchKey;                                         // default 'hilbert'
  arrival?: { frac: number; eps: number; timeoutMs: number };
};
