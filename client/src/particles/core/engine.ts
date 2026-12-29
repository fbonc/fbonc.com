import type { Behavior } from './behavior';
import type { AssignOptions, FigureH, FigurePatch, FigureSource, Unsub } from './figure';
import type { Vec2 } from './primitives';

declare const handle: unique symbol;

/** A claim on part of the particle pool. */
export type TroupeH = { readonly [handle]: 'troupe' };

export type View = { size: Vec2; dpr: number; scroll?: Vec2 };

export interface ParticleEngine {
  init(canvas: HTMLCanvasElement, maxParticles: number): Promise<void>;  // rejects without support
  dispose(): void;
  frame(nowMs: number): void;
  setView(v: View): void;

  createFigure(src: FigureSource): FigureH;
  updateFigure(figure: FigureH, patch: FigurePatch): void;
  /** Troupes assigned to it lose their targets. */
  destroyFigure(figure: FigureH): void;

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

  /** Gives every current member one target from the figure, matched by curve order. */
  assign(troupe: TroupeH, figure: FigureH, opts?: AssignOptions): void;

  setBehavior(troupe: TroupeH, behavior: Behavior, blendMs?: number): void;

  /** Members of a troupe now, as the engine counts them. */
  sizeOf(troupe: TroupeH): number;

  /**
   * `arrived`: an assignment's arrived fraction crossed its `arrival.frac`. `timeout`: it didn't in time.
   * `converged`: a relaxing troupe settled. All arrive 1–3 frames late.
   */
  on(event: 'arrived' | 'converged' | 'timeout', cb: (troupe: TroupeH) => void): Unsub;
}
