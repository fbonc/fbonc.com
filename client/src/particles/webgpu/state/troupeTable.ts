import { BEHAVIOR_DEFAULTS, type Behavior, type Color } from '../../core';

// ----- Shared constants -----

/** Rows in the table. */
export const TROUPE_COUNT = 64;

/** Seconds a leaving particle gets to get out of view. */
export const LEAVE_TIMEOUT = 8;
export const LEAVE_FADE = 1;

/** No dispatch case matches it, so the shader runs the fallback. Matches `NO_BEHAVIOR` in shaders/common.wgsl. */
export const NO_BEHAVIOR = 0xffff;

// ----- Row layout -----
// One row per troupe: a 4-word header, then 64 floats of behavior params. Matches `Troupe` in shaders/common.wgsl.

const H_BEHAVIOR = 0;
const H_SWITCH_TIME = 1;
const H_BLEND_TAU = 2;

const PARAMS_AT = 4;
const PARAM_FLOATS = 64;
const ROW_WORDS = PARAMS_AT + PARAM_FLOATS;

// ----- Packing a behavior into a row -----

type Type = Behavior['type'];
type Resolved<T extends Type> = Omit<Extract<Behavior, { type: T }>, 'type'> & (typeof BEHAVIOR_DEFAULTS)[T];
type Layout<T extends Type> = {
  /** Its case number in `dispatch` and `dispatch_enter`, shaders/simulate/simulate.wgsl. */
  id: number;

  /** Its params as floats, in the order its loader in shaders/behaviors/ reads them. */
  pack(p: Resolved<T>): number[];
};

/** Written for a color or size the behavior leaves out. The shader reads a negative value as "keep the particle's own". */
const KEEP = -1;

function look(p: { color?: Color; size?: number }): number[] {
  return [...(p.color ?? [KEEP, KEEP, KEEP, KEEP]), p.size ?? KEEP];
}

const LAYOUTS: { [T in Type]: Layout<T> } = {
  drift: { id: 0, pack: (p) => [p.speed, p.scale, p.evolve, p.k, ...look(p)] },
  leave: { id: 1, pack: (p) => [p.speed] },
};

function packBehavior(b: Behavior): { id: number; args: number[] } {
  const layout = LAYOUTS[b.type] as Layout<Type> | undefined;
  if (!layout) throw new Error(`unknown behavior type "${b.type}"`);

  const { type, ...params } = b;
  const given = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined));

  return { id: layout.id, args: layout.pack({ ...BEHAVIOR_DEFAULTS[type], ...given } as Resolved<Type>) };
}

// ----- The table -----

export class TroupeTable {
  readonly buffer: GPUBuffer;

  private data = new ArrayBuffer(TROUPE_COUNT * ROW_WORDS * 4);
  private f32 = new Float32Array(this.data);
  private u32 = new Uint32Array(this.data);
  private dirty = true;

  /** Free rows, highest first, so `pop` hands out the lowest. */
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

  clear(troupe: number, time: number): void {
    const w = troupe * ROW_WORDS;

    this.u32.fill(0, w, w + ROW_WORDS);
    this.u32[w + H_BEHAVIOR] = NO_BEHAVIOR;
    this.f32[w + H_SWITCH_TIME] = time;

    this.dirty = true;
  }

  setBehavior(troupe: number, b: Behavior, time: number, blendMs: number): void {
    const { id, args } = packBehavior(b);
    const w = troupe * ROW_WORDS;

    this.u32[w + H_BEHAVIOR] = id;
    this.f32[w + H_SWITCH_TIME] = time;
    // The shader blends by a = mix(a_last, a_new, 1 − e^(−dt/τ)), about 95% done after 3τ, so τ is a third of blendMs.
    this.f32[w + H_BLEND_TAU] = blendMs / 3000;
    this.f32.fill(0, w + PARAMS_AT, w + PARAMS_AT + PARAM_FLOATS);
    this.f32.set(args, w + PARAMS_AT);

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
