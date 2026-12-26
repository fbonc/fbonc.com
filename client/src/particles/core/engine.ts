import type { Behavior } from './behavior';
import type { Vec2 } from './primitives';

declare const handle: unique symbol;

/** A claim on part of the particle pool. */
export type TroupeH = { readonly [handle]: 'troupe' };

export type View = { size: Vec2; dpr: number };

export interface ParticleEngine {
  init(canvas: HTMLCanvasElement, maxParticles: number): Promise<void>;  // rejects without support
  dispose(): void;
  frame(nowMs: number): void;
  setView(v: View): void;

  createTroupe(name?: string): TroupeH;
  /** Throws while the troupe has members; release them first. */
  destroyTroupe(troupe: TroupeH): void;

  /**
   * Takes members from `from`, in order; the rest are new particles, entering from offscreen where
   * the troupe's behavior places them. Before the first frame nothing is on screen, so new particles
   * fade in across the view instead.
   */
  recruit(troupe: TroupeH, n: number, from?: TroupeH[]): void;

  /** n members (default all) leave moving by `exit`, default `leave`; they are freed once out of view. */
  release(troupe: TroupeH, n?: number, exit?: Behavior): void;

  setBehavior(troupe: TroupeH, behavior: Behavior, blendMs?: number): void;
}
