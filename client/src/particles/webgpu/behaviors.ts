import type { Behavior, BehaviorParams } from '../core';

type Impl<B extends Behavior> = {
  /** Its case in `dispatch`, shaders/simulate/simulate.wgsl. */
  id: number;

  defaults: Required<BehaviorParams[B]>;

  /** Floats for the troupe's parameter block, in the order its loader in shaders/behaviors/ reads them. */
  pack(p: Required<BehaviorParams[B]>): number[];
};

const BEHAVIORS: { [B in Behavior]: Impl<B> } = {
  drift: {
    id: 0,
    defaults: { speed: 24, scale: 0.0025, evolve: 0.04, k: 4, color: [0.85, 0.88, 1, 0.3], size: 1.6, margin: 0.1 },
    pack: (p) => [p.speed, p.scale, p.evolve, p.k, ...p.color, p.size, p.margin],
  },
};

/** The behavior's dispatch id and its packed params, defaults filling what `p` leaves out. */
export function packBehavior<B extends Behavior>(b: B, p: BehaviorParams[B] = {}): { id: number; values: number[] } {
  const impl: Impl<B> | undefined = BEHAVIORS[b];
  if (!impl) throw new Error(`unknown behavior "${b}"`);

  const given = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined));

  return { id: impl.id, values: impl.pack({ ...impl.defaults, ...given }) };
}
