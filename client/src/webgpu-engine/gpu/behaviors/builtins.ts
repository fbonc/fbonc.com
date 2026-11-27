// Built-in behaviors. They go through the same registry and codegen as custom ones.

import type { BehaviorDef } from '../../core';
import { builtinBehaviorSources as src } from '../shaders';

const def = (id: keyof typeof src, params: BehaviorDef['params']): BehaviorDef =>
  ({ id, params, impls: { webgpu: { wgsl: src[id], entry: id } } });

export const BUILTIN_BEHAVIORS: BehaviorDef[] = [
  def('drag', {
    k: { type: 'f32', default: 2 },
  }),
  def('drift', {
    speed: { type: 'f32', default: 24 },        // px/s
    scale: { type: 'f32', default: 0.0025 },    // noise units per px
    evolve: { type: 'f32', default: 0.04 },     // noise drift per second
    k: { type: 'f32', default: 4 },             // how tightly velocity tracks the flow; low values clump into filaments
    color: { type: 'color', default: [0.85, 0.88, 1, 0.3] },
    size: { type: 'f32', default: 1.6 },
    bounds: { type: 'vec4', default: [0, 0, 0, 0] },  // x, y, w, h; the engine sets it to the viewport
  }),
];
