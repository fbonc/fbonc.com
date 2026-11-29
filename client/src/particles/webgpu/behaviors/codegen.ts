import { fillTemplate } from '../shaders';
import type { ParamField } from './params';
import type { BehaviorEntry } from './schemas';

/** Params structs, their loaders, and dispatch over every behavior. */
export function generateBehaviors(entries: readonly BehaviorEntry[]): string {
  const parts = entries.map(paramsCode);

  const cases = entries.map((e) => fillTemplate('dispatch_case', { index: e.index, id: e.id }));
  parts.push(fillTemplate('dispatch', { cases: cases.join('\n') }));

  return parts.join('\n\n');
}

function paramsCode(entry: BehaviorEntry): string {
  const members = entry.fields.length
    ? entry.fields.map((f) => fillTemplate(`member_${shapeOf(f)}`, { name: f.name }))
    : [fillTemplate('member_none', {})];

  const loads = entry.fields.map((f) => fillTemplate(`load_${shapeOf(f)}`, {
    name: f.name,
    offset: f.offset,
  }));

  return fillTemplate('params', {
    struct: structName(entry.id),
    id: entry.id,
    members: members.join('\n'),
    loads: loads.join('\n'),
  });
}

/** `drift` → `DriftParams`, `soft_land` → `SoftLandParams`. */
function structName(id: string): string {
  const pascal = id
    .split('_')
    .map((s) => s[0].toUpperCase() + s.slice(1))
    .join('');

  return pascal + 'Params';
}

/** Template suffix for a param's storage shape: enums are u32 indices, colors are vec4. */
function shapeOf(field: ParamField): 'f32' | 'u32' | 'vec2' | 'vec4' {
  if (typeof field.type === 'object' || field.type === 'u32') return 'u32';
  if (field.type === 'f32') return 'f32';
  if (field.type === 'vec2') return 'vec2';

  return 'vec4';
}
