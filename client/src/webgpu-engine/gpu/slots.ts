// Troupe slots: a CPU mirror of the slot table, uploaded in one write per frame when dirty.
//
// Layout matches `Slot` in shaders/common.wgsl.

import { packParams, type Params } from '../core';
import type { BehaviorEntry } from './behaviors';

export const SLOT_COUNT = 64;
export const SLOT_AMBIENT = 0;
export const SLOT_RETIRE = 63;

const SLOT_WORDS = 80;
const PARAMS_AT = 16;

// Header word offsets.
const H_BEHAVIOR = 0;
const H_SWITCH_TIME = 1;
const H_BLEND_TAU = 2;

export class Slots {
  readonly buffer: GPUBuffer;

  private data = new ArrayBuffer(SLOT_COUNT * SLOT_WORDS * 4);
  private f32 = new Float32Array(this.data);
  private u32 = new Uint32Array(this.data);
  private dirty = true;

  /** Free troupe slots, highest first, so `pop` hands out the lowest. */
  private free: number[] = [];

  constructor(device: GPUDevice) {
    this.buffer = device.createBuffer({
      label: 'troupe slots',
      size: this.data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    for (let s = SLOT_RETIRE - 1; s > SLOT_AMBIENT; s--) {
      this.free.push(s);
    }
  }

  /** Lowest free troupe slot, or undefined when all 62 are taken. */
  claim(): number | undefined {
    return this.free.pop();
  }

  unclaim(slot: number): void {
    this.free.push(slot);
    this.free.sort((a, b) => b - a);
  }

  setBehavior(slot: number, entry: BehaviorEntry, params: Params, time: number, blendMs: number): void {
    const w = slot * SLOT_WORDS;

    this.u32[w + H_BEHAVIOR] = entry.index;
    this.f32[w + H_SWITCH_TIME] = time;
    // a = mix(a_last, a_new, 1 − e^(−dt/τ)) is ~95% of the way after 3τ.
    this.f32[w + H_BLEND_TAU] = blendMs / 3000;
    packParams(entry.fields, params, this.f32, this.u32, w + PARAMS_AT);

    this.dirty = true;
  }

  behaviorOf(slot: number): number {
    return this.u32[slot * SLOT_WORDS + H_BEHAVIOR];
  }

  upload(queue: GPUQueue): void {
    if (!this.dirty) return;

    queue.writeBuffer(this.buffer, 0, this.data);
    this.dirty = false;
  }

  destroy(): void {
    this.buffer.destroy();
  }
}
