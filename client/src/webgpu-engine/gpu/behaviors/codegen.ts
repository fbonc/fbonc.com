// Behavior ABI codegen: selects and fills templates from shaders/behaviors/codegen.tmpl.wgsl,
// and prefixes each behavior's top-level identifiers. Writes no WGSL of its own.

import type { ParamField } from '../../core';
import { fillTemplate } from '../shaders';
import type { BehaviorEntry } from './registry';

/** Params structs, prefixed behavior bodies and `dispatch` for the given entries. */
export function generateBehaviors(entries: readonly BehaviorEntry[]): string {
  const parts = entries.map((e) => {
    const params = paramsCode(e);
    const body = prefixIdentifiers(e.def.impls.webgpu.wgsl, e.id);

    return params + '\n\n' + body;
  });

  const cases = entries.map((e) => fillTemplate('dispatch_case', {
    index: e.index,
    id: e.id,
    entry: prefixed(e.id, e.def.impls.webgpu.entry),
  }));
  parts.push(fillTemplate('dispatch', { cases: cases.join('\n') }));

  return parts.join('\n\n');
}

/** `orbit` → `OrbitParams`, `soft_land` → `SoftLandParams`. */
export function paramsStructName(id: string): string {
  const pascal = id
    .split('_')
    .map((s) => s[0].toUpperCase() + s.slice(1))
    .join('');

  return pascal + 'Params';
}

/** Prefixes every top-level identifier with `<id>__`, so behaviors can't collide. */
export function prefixIdentifiers(src: string, id: string): string {
  let out = stripComments(src);
  for (const name of topLevelNames(out)) {
    out = out.replace(new RegExp(`(?<![\\w.])${name}\\b`, 'g'), prefixed(id, name));
  }

  return out;
}

// ---- params struct and loader

function paramsCode(entry: BehaviorEntry): string {
  const members = entry.fields.length
    ? entry.fields.map((f) => fillTemplate(`member_${shapeOf(f)}`, { name: f.name }))
    : [fillTemplate('member_none', {})];

  const loads = entry.fields.map((f) => fillTemplate(`load_${shapeOf(f)}`, {
    name: f.name,
    offset: f.offset,
  }));

  return fillTemplate('params', {
    struct: paramsStructName(entry.id),
    id: entry.id,
    members: members.join('\n'),
    loads: loads.join('\n'),
  });
}

/** Template suffix for a param's storage shape: enums are u32 indices, colors are vec4. */
function shapeOf(field: ParamField): 'f32' | 'u32' | 'vec2' | 'vec4' {
  if (typeof field.type === 'object' || field.type === 'u32') return 'u32';
  if (field.type === 'f32') return 'f32';
  if (field.type === 'vec2') return 'vec2';

  return 'vec4';
}

// ---- identifier prefixing

function prefixed(id: string, name: string): string {
  return `${id}__${name}`;
}

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, '');
}

/** Names declared at brace depth 0. */
function topLevelNames(src: string): string[] {
  let depth = 0;
  let top = '';

  for (const ch of src) {
    if (ch === '{') depth++;
    if (depth === 0) top += ch;
    if (ch === '}') {
      depth--;
      top += ' ';
    }
  }

  const decl = /\b(?:fn|struct|alias|const|override|var(?:<[^>]*>)?)\s+([A-Za-z_]\w*)/g;

  return [...top.matchAll(decl)].map((m) => m[1]);
}
