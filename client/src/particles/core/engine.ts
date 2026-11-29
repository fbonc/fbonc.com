import type { Behavior, BehaviorParams } from './behavior';

export type Vec2 = [number, number];

export type Rect = { x: number; y: number; w: number; h: number };

/** sRGB, 0–1 per channel. */
export type Color = [number, number, number, number];

declare const handle: unique symbol;

/** A claim on part of the particle pool. */
export type TroupeH = { readonly [handle]: 'troupe' };

export type SpawnOrigin =
  | { at: 'rect'; rect: Rect }                    // appear at rest, uniformly in the rect
  | { at: 'disc'; center: Vec2; radius: number }; // appear at rest, uniformly in the disc

/** Take members from another troupe, or spawn new particles into free slots. */
export type Source = TroupeH | { spawn: SpawnOrigin };

export type View = { size: Vec2; dpr: number };

export type EngineOptions = { maxParticles: number };

export interface ParticleEngine {
  init(canvas: HTMLCanvasElement, opts: EngineOptions): Promise<void>;  // rejects without support
  dispose(): void;
  frame(nowMs: number): void;
  setView(v: View): void;

  createTroupe(name?: string): TroupeH;
  destroyTroupe(t: TroupeH): void;

  /** Sources are tried in order; what they can't supply spawns at the last spawn origin listed. */
  recruit(t: TroupeH, n: number, from: Source[]): void;

  /** Fades n members (default all) out; their slots become free. */
  release(t: TroupeH, n?: number): void;

  setBehavior<B extends Behavior>(t: TroupeH, b: B, p?: BehaviorParams[B], blendMs?: number): void;
}
