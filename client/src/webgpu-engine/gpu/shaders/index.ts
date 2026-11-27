// The only module that imports WGSL. It assembles shader sources and fills codegen templates;
// TS elsewhere never contains WGSL.

import common from './common.wgsl?raw';
import membership from './membership.wgsl?raw';
import render from './render.wgsl?raw';
import simulate from './simulate.wgsl?raw';

import behaviorLib from './behaviors/lib.wgsl?raw';
import codegenTemplates from './behaviors/codegen.tmpl.wgsl?raw';
import drag from './behaviors/drag.wgsl?raw';
import drift from './behaviors/drift.wgsl?raw';

// ---- assembled sources

const join = (...parts: string[]) => parts.join('\n');

export const membershipSource = join(common, membership);
export const renderSource = join(common, render);

/** The simulate uber-shader around `generated` (params structs, behaviors, dispatch). */
export function simulateSource(generated: string): string {
  return join(common, behaviorLib, generated, simulate);
}

/** WGSL bodies of the built-in behaviors, by id. */
export const builtinBehaviorSources = { drag, drift } as const;

// ---- codegen templates

const templates = parseTemplates(codegenTemplates);

/** Fills a codegen template's `{{key}}` holes. Throws on an unknown template or an unfilled hole. */
export function fillTemplate(name: string, values: Record<string, string | number>): string {
  const template = templates.get(name);
  if (template === undefined) throw new Error(`no codegen template "${name}"`);

  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    if (!(key in values)) throw new Error(`template "${name}" needs "${key}"`);

    return String(values[key]);
  });
}

/** Splits the template file on `//! template: <name>` lines. */
function parseTemplates(src: string): Map<string, string> {
  const sections = new Map<string, string>();
  const parts = src.split(/^\/\/! template: (\w+)[ \t]*\n/m);

  // parts = [preamble, name, body, name, body, ...]
  for (let i = 1; i < parts.length; i += 2) {
    sections.set(parts[i], parts[i + 1].replace(/\s+$/, ''));
  }

  return sections;
}
