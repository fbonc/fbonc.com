import type { BehaviorDef } from '../core';
import driftWgsl from './drift.wgsl?raw';

export const drift: BehaviorDef = {
  id: 'drift',
  params: {
    speed: { type: 'f32', default: 24 },      // px/s
    scale: { type: 'f32', default: 0.0025 },  // noise units per px
    evolve: { type: 'f32', default: 0.04 },   // noise drift per second
    k: { type: 'f32', default: 4 },           // how tightly velocity tracks the flow; low values clump
    color: { type: 'color', default: [0.85, 0.88, 1, 0.3] },
    size: { type: 'f32', default: 1.6 },
    margin: { type: 'f32', default: 0.1 },    // fraction of the viewport's larger side
  },
  impls: { webgpu: { wgsl: driftWgsl, entry: 'drift' } },
};
