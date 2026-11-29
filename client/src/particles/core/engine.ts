import type { BehaviorDef, Params } from './behavior';
import type { FigurePatch, FigureSource } from './figure';
import type { FigureH, TroupeH } from './handles';
import type { Vec2 } from './math';
import type { AssignOptions, Source } from './troupe';

export type Unsub = () => void;

export type View = { size: Vec2; dpr: number; scroll: Vec2 };

export type EngineOptions = {
  initialCapacity: number;
  maxParticles: number;

  /** Every behavior a troupe can run; compiled once, in init. */
  behaviors: BehaviorDef[];
};

export type EngineEvents = {
  arrived: (t: TroupeH, frac: number) => void;
  converged: (t: TroupeH) => void;
  timeout: (t: TroupeH) => void;
  deviceLost: () => void;
  deviceRestored: () => void;
  behaviorError: (id: string, message: string) => void;
};

export interface ParticleEngine {
  init(canvas: HTMLCanvasElement, opts: EngineOptions): Promise<void>;  // rejects without support
  dispose(): void;
  frame(nowMs: number): void;
  setView(v: View): void;

  createFigure(src: FigureSource): Promise<FigureH>;
  updateFigure(f: FigureH, patch: FigurePatch): void;
  createTroupe(name?: string): TroupeH;
  destroyTroupe(t: TroupeH): void;

  /** Sources are tried in order; what they can't supply spawns at the last spawn origin listed. */
  recruit(t: TroupeH, n: number, from: Source[]): void;

  /** Fades n members (default all) out; their slots become free. */
  release(t: TroupeH, n?: number): void;

  assign(t: TroupeH, fig: FigureH, opts?: AssignOptions): void;
  setBehavior(t: TroupeH, b: BehaviorDef, p?: Params, blendMs?: number): void;

  on<K extends keyof EngineEvents>(event: K, cb: EngineEvents[K]): Unsub;
}
