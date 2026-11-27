// Behavior ABI codegen: params structs and loaders, identifier prefixing, and the dispatch switch.
// The generated code expects `prm(slot, i)` / `prm4(slot, i)` from the simulate shader.

import type { ParamField } from '../../core';
import type { BehaviorEntry } from './registry';

/** `orbit` → `OrbitParams`, `soft_land` → `SoftLandParams`. */
export function paramsStructName(id: string): string {
  return id.split('_').map((s) => s[0].toUpperCase() + s.slice(1)).join('') + 'Params';
}

function wgslType(field: ParamField): string {
  if (typeof field.type === 'object' || field.type === 'u32') return 'u32';
  if (field.type === 'f32') return 'f32';
  if (field.type === 'vec2') return 'vec2f';
  return 'vec4f';
}

function loadExpr(field: ParamField): string {
  const o = field.offset;
  if (typeof field.type === 'object' || field.type === 'u32') return `bitcast<u32>(prm(s, ${o}u))`;
  if (field.width === 1) return `prm(s, ${o}u)`;
  if (field.width === 2) return `vec2f(prm(s, ${o}u), prm(s, ${o + 1}u))`;
  return `prm4(s, ${o}u)`;
}

function paramsCode(entry: BehaviorEntry): string {
  const name = paramsStructName(entry.id);
  // WGSL forbids empty structs.
  const members = entry.fields.length
    ? entry.fields.map((f) => `  ${f.name}: ${wgslType(f)},`).join('\n')
    : '  _unused: u32,';
  const loads = entry.fields.map((f) => `  P.${f.name} = ${loadExpr(f)};`).join('\n');
  return `struct ${name} {\n${members}\n}\n` +
    `fn gen_load_${entry.id}(s: u32) -> ${name} {\n  var P: ${name};\n${loads}\n  return P;\n}\n`;
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, '');
}

/** Top-level declarations only: text at brace depth 0. */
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

/** Prefixes every top-level identifier with `<id>__`, so behaviors can't collide. */
export function prefixIdentifiers(src: string, id: string): string {
  let out = stripComments(src);
  for (const name of topLevelNames(out)) {
    out = out.replace(new RegExp(`(?<![\\w.])${name}\\b`, 'g'), `${id}__${name}`);
  }
  return out;
}

const FALLBACK = '{ var o = out_default(); o.accel = drag_accel(p.vel, 2.0); return o; }';

/** Params structs, prefixed behavior bodies and `dispatch` for the given entries. */
export function generateBehaviors(entries: readonly BehaviorEntry[]): string {
  const parts: string[] = [];
  const cases: string[] = [];
  for (const e of entries) {
    const { wgsl, entry } = e.def.impls.webgpu;
    parts.push(`// ---- behavior: ${e.id}\n${paramsCode(e)}\n${prefixIdentifiers(wgsl, e.id)}`);
    cases.push(`    case ${e.index}u: { return ${e.id}__${entry}(p, ctx, gen_load_${e.id}(s)); }`);
  }
  parts.push(
    'fn dispatch(b: u32, p: Particle, ctx: Ctx, s: u32) -> Out {\n' +
    '  switch b {\n' +
    cases.join('\n') + (cases.length ? '\n' : '') +
    `    default: ${FALLBACK}\n` +
    '  }\n}\n',
  );
  return parts.join('\n');
}
