// Behavior registry: ids, stable numeric indices, validated param layouts and compile status.

import type { BehaviorDef } from '../../core';
import { layoutParams, type ParamField } from './params';

export interface BehaviorEntry {
  id: string;

  /** Stable for the id's lifetime: re-registering an id keeps its index. */
  index: number;

  def: BehaviorDef;
  fields: ParamField[];
  builtin: boolean;

  /** Compile error from the last build; troupes using it fall back to drag. */
  error?: string;
}

const ID = /^[A-Za-z][A-Za-z0-9]*(_[A-Za-z0-9]+)*$/;
const MAX_BEHAVIORS = 0xffff;

export class BehaviorRegistry {
  private entries: BehaviorEntry[] = [];
  private byId = new Map<string, BehaviorEntry>();

  /** Throws on an invalid id or a schema that doesn't fit a troupe's parameter block. */
  register(def: BehaviorDef, builtin = false): BehaviorEntry {
    if (!ID.test(def.id)) {
      throw new Error(`behavior id "${def.id}" must be a WGSL identifier without "__"`);
    }

    const fields = layoutParams(def.params);
    const existing = this.byId.get(def.id);

    if (existing?.builtin && !builtin) {
      throw new Error(`"${def.id}" is a built-in behavior`);
    }
    if (existing) {
      Object.assign(existing, { def, fields, error: undefined });
      return existing;
    }
    if (this.entries.length >= MAX_BEHAVIORS) {
      throw new RangeError('too many behaviors');
    }

    const entry: BehaviorEntry = { id: def.id, index: this.entries.length, def, fields, builtin };
    this.entries.push(entry);
    this.byId.set(def.id, entry);

    return entry;
  }

  get(id: string): BehaviorEntry | undefined {
    return this.byId.get(id);
  }

  all(): readonly BehaviorEntry[] {
    return this.entries;
  }
}
