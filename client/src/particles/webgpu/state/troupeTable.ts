export const TROUPE_COUNT = 64;

/** Seconds a leaving particle gets to get out of view before it fades out where it is. */
export const LEAVE_TIMEOUT = 8;
export const LEAVE_FADE = 1;

/** No dispatch case, so the fallback runs. Matches `NO_BEHAVIOR` in shaders/common.wgsl. */
export const NO_BEHAVIOR = 0xffff;

const PARAMS_AT = 4;
const PARAM_FLOATS = 64;
const ENTRY_WORDS = PARAMS_AT + PARAM_FLOATS;

// Layout matches `Troupe` in shaders/common.wgsl.
const H_BEHAVIOR = 0;
const H_SWITCH_TIME = 1;
const H_BLEND_TAU = 2;

export class TroupeTable {
  readonly buffer: GPUBuffer;

  private data = new ArrayBuffer(TROUPE_COUNT * ENTRY_WORDS * 4);
  private f32 = new Float32Array(this.data);
  private u32 = new Uint32Array(this.data);
  private dirty = true;

  /** Free entries, highest first, so `pop` hands out the lowest. Troupes and releases share them. */
  private free: number[] = [];

  constructor(device: GPUDevice) {
    this.buffer = device.createBuffer({
      label: 'troupe table',
      size: this.data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    for (let t = 0; t < TROUPE_COUNT; t++) {
      this.clear(t, 0);
    }
    for (let t = TROUPE_COUNT - 1; t >= 0; t--) {
      this.free.push(t);
    }
  }

  claim(): number | undefined {
    return this.free.pop();
  }

  unclaim(troupe: number): void {
    this.free.push(troupe);
    this.free.sort((a, b) => b - a);
  }

  /** Back to no behavior and no params. */
  clear(troupe: number, time: number): void {
    const w = troupe * ENTRY_WORDS;

    this.u32.fill(0, w, w + ENTRY_WORDS);
    this.u32[w + H_BEHAVIOR] = NO_BEHAVIOR;
    this.f32[w + H_SWITCH_TIME] = time;

    this.dirty = true;
  }

  setBehavior(troupe: number, behavior: number, params: number[], time: number, blendMs: number): void {
    const w = troupe * ENTRY_WORDS;

    this.u32[w + H_BEHAVIOR] = behavior;
    this.f32[w + H_SWITCH_TIME] = time;
    // a = mix(a_last, a_new, 1 − e^(−dt/τ)) is ~95% of the way after 3τ.
    this.f32[w + H_BLEND_TAU] = blendMs / 3000;
    this.f32.fill(0, w + PARAMS_AT, w + PARAMS_AT + PARAM_FLOATS);
    this.f32.set(params, w + PARAMS_AT);

    this.dirty = true;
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
