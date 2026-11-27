// Built-in behaviors. They go through the same registry and codegen as custom ones.

import type { BehaviorDef } from '../../core';
import { builtinBehaviorSources as sources } from '../shaders';

function builtin(id: keyof typeof sources, params: BehaviorDef['params']): BehaviorDef {
  return { id, params, impls: { webgpu: { wgsl: sources[id], entry: id } } };
}

export const BUILTIN_BEHAVIORS: BehaviorDef[] = [
  builtin('drag', {
    k: { type: 'f32', default: 2 },
  }),

  builtin('drift', {
    speed: { type: 'f32', default: 24 },              // px/s
    scale: { type: 'f32', default: 0.0025 },          // noise units per px
    evolve: { type: 'f32', default: 0.04 },           // noise drift per second
    k: { type: 'f32', default: 4 },                   // how tightly velocity tracks the flow; low values clump
    color: { type: 'color', default: [0.85, 0.88, 1, 0.3] },
    size: { type: 'f32', default: 1.6 },
    bounds: { type: 'vec4', default: [0, 0, 0, 0] },  // x, y, w, h; the engine sets it from the viewport
  }),
];
