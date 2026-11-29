import type { BehaviorDef } from '../../core';
import { layoutParams, type ParamField } from './params';

export interface BehaviorEntry {
  id: string;

  /** Position in the list given to init; what dispatch switches on. */
  index: number;

  def: BehaviorDef;
  fields: ParamField[];

  /** Compile error; troupes using it run the fallback. */
  error?: string;
}

const ID = /^[A-Za-z][A-Za-z0-9]*(_[A-Za-z0-9]+)*$/;

/** Indices stay below 0xffff, which is NO_BEHAVIOR. */
const MAX_BEHAVIORS = 0xffff;

/** Validates ids and param schemas, and numbers the behaviors in order. */
export function indexBehaviors(defs: readonly BehaviorDef[]): Map<string, BehaviorEntry> {
  if (defs.length > MAX_BEHAVIORS) {
    throw new RangeError(`at most ${MAX_BEHAVIORS} behaviors`);
  }

  const entries = new Map<string, BehaviorEntry>();

  defs.forEach((def, index) => {
    if (!ID.test(def.id)) {
      throw new Error(`behavior id "${def.id}" must be a WGSL identifier without "__"`);
    }
    if (entries.has(def.id)) {
      throw new Error(`behavior id "${def.id}" is used twice`);
    }

    entries.set(def.id, { id: def.id, index, def, fields: layoutParams(def.params) });
  });

  return entries;
}
