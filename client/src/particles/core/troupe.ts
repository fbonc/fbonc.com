import type { FigureH, TroupeH } from './handles';
import type { Rect, Vec2 } from './math';

export type SpawnOrigin =
  | { at: 'rect'; rect: Rect }                    // appear at rest, uniformly in the rect
  | { at: 'disc'; center: Vec2; radius: number }  // appear at rest, uniformly in the disc
  | { at: 'figure'; figure: FigureH };            // appear in place at figure samples

/** Take members from another troupe, or spawn new particles into free slots. */
export type Source = TroupeH | { spawn: SpawnOrigin };

export type MatchKey = 'hilbert' | 'morton' | { attr: string };

export type AssignOptions = {
  match?: MatchKey;                                         // default 'hilbert'
  arrival?: { frac: number; eps: number; timeoutMs: number };
};
