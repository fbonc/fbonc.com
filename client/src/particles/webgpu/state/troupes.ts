// The troupe table: per troupe, which behavior its members run, with which params, since when.
//
// It lives in a GPU buffer the simulate shader reads; this is the CPU copy, uploaded in one
// write per frame when it changed. Layout matches `Troupe` in shaders/common.wgsl.
// Entry 0 holds the ambient particles and entry 63 the ones fading out to dormant.

import type { Params } from '../../core';
import { packParams, type BehaviorEntry } from '../behaviors';

export const TROUPE_COUNT = 64;
export const TROUPE_AMBIENT = 0;
export const TROUPE_RETIRE = 63;

const ENTRY_WORDS = 80;
const PARAMS_AT = 16;

// Header word offsets.
const H_BEHAVIOR = 0;
const H_SWITCH_TIME = 1;
const H_BLEND_TAU = 2;

export class Troupes {
  readonly buffer: GPUBuffer;

  private data = new ArrayBuffer(TROUPE_COUNT * ENTRY_WORDS * 4);
  private f32 = new Float32Array(this.data);
  private u32 = new Uint32Array(this.data);
  private dirty = true;

  /** Free entries for createTroupe, highest first, so `pop` hands out the lowest. */
  private free: number[] = [];

  constructor(device: GPUDevice) {
    this.buffer = device.createBuffer({
      label: 'troupes',
      size: this.data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    for (let t = TROUPE_RETIRE - 1; t > TROUPE_AMBIENT; t--) {
      this.free.push(t);
    }
  }

  /** Lowest free entry, or undefined when all 62 are taken. */
  claim(): number | undefined {
    return this.free.pop();
  }

  unclaim(troupe: number): void {
    this.free.push(troupe);
    this.free.sort((a, b) => b - a);
  }

  setBehavior(troupe: number, entry: BehaviorEntry, params: Params, time: number, blendMs: number): void {
    const w = troupe * ENTRY_WORDS;

    this.u32[w + H_BEHAVIOR] = entry.index;
    this.f32[w + H_SWITCH_TIME] = time;
    // a = mix(a_last, a_new, 1 − e^(−dt/τ)) is ~95% of the way after 3τ.
    this.f32[w + H_BLEND_TAU] = blendMs / 3000;
    packParams(entry.fields, params, this.f32, this.u32, w + PARAMS_AT);

    this.dirty = true;
  }

  behaviorOf(troupe: number): number {
    return this.u32[troupe * ENTRY_WORDS + H_BEHAVIOR];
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
