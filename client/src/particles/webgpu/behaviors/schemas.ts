import type { Behavior, BehaviorParams } from '../../core';
import { layoutParams, type ParamField, type ParamSpec } from './params';

/** How this backend stores each behavior's params. Names must match core's BehaviorParams exactly. */
const SCHEMAS = {
  drift: {
    speed: { type: 'f32', default: 24 },
    scale: { type: 'f32', default: 0.0025 },
    evolve: { type: 'f32', default: 0.04 },
    k: { type: 'f32', default: 4 },
    color: { type: 'color', default: [0.85, 0.88, 1, 0.3] },
    size: { type: 'f32', default: 1.6 },
    margin: { type: 'f32', default: 0.1 },
  },
} satisfies { [B in Behavior]: { [K in keyof Required<BehaviorParams[B]>]: ParamSpec } };

export interface BehaviorEntry {
  id: Behavior;

  /** What dispatch switches on. */
  index: number;

  fields: ParamField[];
}

export const BEHAVIORS: readonly BehaviorEntry[] = (Object.keys(SCHEMAS) as Behavior[]).map((id, index) => ({
  id,
  index,
  fields: layoutParams(SCHEMAS[id]),
}));

const byId = new Map<string, BehaviorEntry>(BEHAVIORS.map((e) => [e.id, e]));

/** Names can arrive untyped, e.g. from JSON. */
export function behaviorEntry(id: string): BehaviorEntry | undefined {
  return byId.get(id);
}
