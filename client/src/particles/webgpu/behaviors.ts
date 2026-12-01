import { BEHAVIOR_DEFAULTS, type Behavior, type Color } from '../core';

type Type = Behavior['type'];

/** A behavior's params with core's defaults filled in; color and size may still be missing. */
type Resolved<T extends Type> = Omit<Extract<Behavior, { type: T }>, 'type'> & (typeof BEHAVIOR_DEFAULTS)[T];

type Layout<T extends Type> = {
  /** Its case in `dispatch` and `dispatch_enter`, shaders/simulate/simulate.wgsl. */
  id: number;

  /** Floats for the troupe's parameter block, in the order its loader in shaders/behaviors/ reads them. */
  pack(p: Resolved<T>): number[];
};

/** Packed for a missing color or size: the shader leaves the particle's own alone. */
const KEEP = -1;

/** Color then size, as loaders read them. */
function look(p: { color?: Color; size?: number }): number[] {
  return [...(p.color ?? [KEEP, KEEP, KEEP, KEEP]), p.size ?? KEEP];
}

const LAYOUTS: { [T in Type]: Layout<T> } = {
  drift: { id: 0, pack: (p) => [p.speed, p.scale, p.evolve, p.k, ...look(p)] },
  leave: { id: 1, pack: (p) => [p.speed] },
};

/** The behavior's dispatch id and its packed params. */
export function packBehavior(b: Behavior): { id: number; args: number[] } {
  const layout = LAYOUTS[b.type] as Layout<Type> | undefined;
  if (!layout) throw new Error(`unknown behavior "${b.type}"`);

  const { type, ...params } = b;
  const given = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined));

  return { id: layout.id, args: layout.pack({ ...BEHAVIOR_DEFAULTS[type], ...given } as Resolved<Type>) };
}
