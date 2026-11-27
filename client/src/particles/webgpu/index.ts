// webgpu: the WebGPU backend. Implements ParticleEngine from core/; depends on core only.

import type { ParticleEngine } from '../core';
import { WebGPUEngine } from './engine';

export function createWebGPUEngine(): ParticleEngine {
  return new WebGPUEngine();
}
