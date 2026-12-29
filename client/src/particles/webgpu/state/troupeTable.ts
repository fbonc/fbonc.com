import { BEHAVIOR_DEFAULTS, type Behavior } from '../../core';
import * as wgsl from '../shaders/layouts';

// ----- Shared constants -----

/** Rows in the table. */
export const TROUPE_COUNT = 64;

/** Seconds a leaving particle gets to get out of view. */
export const LEAVE_TIMEOUT = 8;
export const LEAVE_FADE = 1;

/** No dispatch case matches it, so the shader runs the fallback. Matches `NO_BEHAVIOR` in shaders/common.wgsl. */
export const NO_BEHAVIOR = 0xffff;

/** Matches `NO_FIGURE` in shaders/common.wgsl. */
export const NO_FIGURE = 0xffffffff;

// ----- Packing a behavior into a row -----

type Type = Behavior['type'];
type Params<T extends Type> = Omit<Extract<Behavior, { type: T }>, 'type'>;

/** Each behavior's case number in `dispatch` and `dispatch_enter`, shaders/simulate/simulate.wgsl. */
const BEHAVIOR_IDS: { [T in Type]: number } = { drift: 0, leave: 1, arrive: 2, relax: 3, explode: 4, oscillate: 5 };

type Matches<A, B> = [Required<A>] extends [B] ? ([keyof A] extends [keyof B] ? true : never) : never;
type WgslParams<T extends Type> = Parameters<(typeof wgsl.writeParams)[T]>[2];

// Fails to compile where a behavior's params struct in shaders/behaviors/ and its type in core have different fields.
const PARAMS_MATCH_CORE: { [T in Type]: Matches<Params<T>, WgslParams<T>> } = {
  drift: true,
  leave: true,
  arrive: true,
  relax: true,
  explode: true,
  oscillate: true,
};

/** Written for a color or size the behavior leaves out. The shader reads a negative value as "keep the particle's own". */
const KEEP = -1;

/** Written for a center the behavior leaves out; explode reads it as the center of the view. */
const UNSET_POSITION = -1e6;

const OMITTED = { color: [KEEP, KEEP, KEEP, KEEP], size: KEEP, center: [UNSET_POSITION, UNSET_POSITION] };

function writeBehavior(view: DataView, byteOffset: number, behavior: Behavior): number {
  const id = BEHAVIOR_IDS[behavior.type] as number | undefined;
  if (id === undefined) throw new Error(`unknown behavior type "${behavior.type}"`);

  const { type, ...params } = behavior;
  const given = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined));
  const resolved = { ...OMITTED, ...BEHAVIOR_DEFAULTS[type], ...given };

  (wgsl.writeParams[type] as (view: DataView, byteOffset: number, values: object) => void)(view, byteOffset, resolved);

  return id;
}

// ----- The table -----

export class TroupeTable {
  readonly buffer: GPUBuffer;

  private data = new ArrayBuffer(TROUPE_COUNT * wgsl.TROUPE.size);
  private view = new DataView(this.data);
  private dirty = true;

  /** Free rows, highest first, so `pop` hands out the lowest. */
  private free: number[] = [];

  private behaviors: (Type | undefined)[] = [];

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
    const row = this.emptyRow(troupe);

    wgsl.writeTroupe(this.view, row, { behavior: NO_BEHAVIOR, switchTime: time, blendTau: 0, figure: NO_FIGURE });
    this.behaviors[troupe] = undefined;
    this.dirty = true;
  }

  setBehavior(troupe: number, behavior: Behavior, time: number, blendMs: number): void {
    const figure = this.figureOf(troupe);
    const row = this.emptyRow(troupe);
    const behaviorId = writeBehavior(this.view, row + wgsl.TROUPE.offsets.params, behavior);

    // The shader blends by a = mix(a_last, a_new, 1 − e^(−dt/τ)), about 95% done after 3τ, so τ is a third of blendMs.
    wgsl.writeTroupe(this.view, row, { behavior: behaviorId, switchTime: time, blendTau: blendMs / 3000, figure });
    this.behaviors[troupe] = behavior.type;
    this.dirty = true;
  }

  setFigure(troupe: number, figure: number): void {
    this.view.setUint32(troupe * wgsl.TROUPE.size + wgsl.TROUPE.offsets.figure, figure, true);
    this.dirty = true;
  }

  figureOf(troupe: number): number {
    return this.view.getUint32(troupe * wgsl.TROUPE.size + wgsl.TROUPE.offsets.figure, true);
  }

  behaviorOf(troupe: number): Type | undefined {
    return this.behaviors[troupe];
  }

  upload(queue: GPUQueue): void {
    if (!this.dirty) return;

    queue.writeBuffer(this.buffer, 0, this.data);
    this.dirty = false;
  }

  destroy(): void {
    this.buffer.destroy();
  }

  /** Zeroes a row and returns its byte offset. */
  private emptyRow(troupe: number): number {
    const row = troupe * wgsl.TROUPE.size;
    new Uint8Array(this.data, row, wgsl.TROUPE.size).fill(0);

    return row;
  }
}
