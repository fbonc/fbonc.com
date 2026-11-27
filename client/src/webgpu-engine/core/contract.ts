// The engine contract. Everything above it is backend-agnostic: no buffer, particle index
// or GPU type crosses this line, only opaque handles, commands and events.

import type { Unsub } from './emitter';
import type { FigurePatch, FigureSource } from './figure';
import type { Vec2 } from './math';
import type { ParamSchema, Params } from './params';

declare const handle: unique symbol;
type Handle<Kind extends string> = { readonly [handle]: Kind };

/** A claim on part of the pool. */
export type TroupeH = Handle<'troupe'>;
/** A place particles can go: a density map plus channel maps. */
export type FigureH = Handle<'figure'>;
/** A way particles move. */
export type BehaviorH = Handle<'behavior'>;

export type View = { size: Vec2; dpr: number; scroll: Vec2 };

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

export type BehaviorDef = {
  id: string;
  params: ParamSchema;
  impls: { webgpu: { wgsl: string; entry: string } };
};

export type FilterDef = {
  type: string;
  params: ParamSchema;
  wgsl: string;
};

export type EngineEvents = {
  arrived: (t: TroupeH, frac: number) => void;
  converged: (t: TroupeH) => void;
  timeout: (t: TroupeH) => void;
  deviceLost: () => void;
  deviceRestored: () => void;
  behaviorError: (id: string, message: string) => void;
};

export type EngineOptions = { initialCapacity: number; maxParticles: number };

export interface ParticleEngine {
  // lifecycle, time, view
  init(canvas: HTMLCanvasElement, opts: EngineOptions): Promise<void>;  // rejects without WebGPU
  dispose(): void;
  frame(nowMs: number): void;
  setView(v: View): void;

  // nouns and pool policy
  createFigure(src: FigureSource): Promise<FigureH>;
  updateFigure(f: FigureH, patch: FigurePatch): void;
  registerBehavior(def: BehaviorDef): BehaviorH;
  registerFilter(def: FilterDef): void;
  createTroupe(name?: string): TroupeH;
  destroyTroupe(t: TroupeH): void;
  setAmbient(count: number): void;

  // a troupe: who is in it, where it is headed, how it moves
  recruit(t: TroupeH, n: number, from: Source[]): void;
  release(t: TroupeH, n?: number, to?: 'ambient' | 'dormant'): void;
  assign(t: TroupeH, fig: FigureH, opts?: AssignOptions): void;
  setBehavior(t: TroupeH, b: BehaviorH, p?: Params, blendMs?: number): void;

  // information flowing up
  on<K extends keyof EngineEvents>(event: K, cb: EngineEvents[K]): Unsub;
}
