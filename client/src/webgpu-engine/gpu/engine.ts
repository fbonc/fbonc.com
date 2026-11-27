// WebGPUEngine: implements the contract.
//
// Every method except `frame` only queues a command. `frame` applies the queued commands in order,
// then encodes membership → simulate → render into one command buffer and submits it.

import {
  Emitter,
  validateParams,
  type BehaviorDef,
  type BehaviorH,
  type EngineEvents,
  type EngineOptions,
  type FigureH,
  type ParticleEngine,
  type Params,
  type Source,
  type TroupeH,
  type View,
} from '../core';
import { BUILTIN_BEHAVIORS, BehaviorRegistry, type BehaviorEntry } from './behaviors';
import { acquireGpu, type Gpu } from './device';
import { Membership, type MemberOp, type Origin } from './membership';
import { Pool } from './pool';
import { Render } from './render';
import { STEP, Simulate } from './simulate';
import { SLOT_AMBIENT, SLOT_RETIRE, Slots } from './slots';

const MAX_SUBSTEPS = 4;

/** Retiring particles fade out well within this; only then is their index counted free. */
const RETIRE_FREE_AFTER = 1.5;

/**
 * Ambient lives in the viewport plus this fraction of its larger side on every edge,
 * so particles flow in from off-screen and edge effects stay out of view.
 */
const AMBIENT_MARGIN = 0.1;

type Frame = { encoder: GPUCommandEncoder; ops: MemberOp[] };
type Command = (f: Frame) => void;

/** Fixed-step accumulator. Steps beyond the cap are dropped, never stretched. */
class StepClock {
  private acc = 0;
  private last?: number;

  advance(nowMs: number): number {
    const dt = this.last === undefined ? 0 : Math.max(0, (nowMs - this.last) / 1000);
    this.last = nowMs;
    this.acc += dt;

    const steps = Math.min(Math.floor(this.acc / STEP), MAX_SUBSTEPS);
    this.acc -= steps * STEP;
    if (this.acc >= STEP) {
      this.acc %= STEP;
    }

    return steps;
  }
}

function notYet(method: string): never {
  throw new Error(`${method}() is not implemented yet`);
}

export class WebGPUEngine implements ParticleEngine {
  // GPU modules, created in init.
  private gpu?: Gpu;
  private canvas?: HTMLCanvasElement;
  private pool!: Pool;
  private slots!: Slots;
  private membership!: Membership;
  private simulate!: Simulate;
  private render!: Render;

  private registry = new BehaviorRegistry();
  private events = new Emitter<EngineEvents>();
  private clock = new StepClock();

  // Per-frame state.
  private queue: Command[] = [];
  private view: View = { size: [1, 1], dpr: 1, scroll: [0, 0] };
  private simTime = 0;
  private frameIndex = 0;
  private rebuildQueued = false;

  // CPU-side accounting. The GPU picks which particles; the CPU only tracks how many.

  /** Members per slot. */
  private members = new Int32Array(64);

  /** Alive particles, counting retirees until their fade is surely done. */
  private alive = 0;

  private pendingFree: { at: number; n: number }[] = [];

  // ---- lifecycle, time, view

  async init(canvas: HTMLCanvasElement, opts: EngineOptions): Promise<void> {
    this.gpu = await acquireGpu(canvas);
    this.canvas = canvas;

    const { device, format } = this.gpu;
    const onBehaviorError = (id: string, msg: string) => this.events.emit('behaviorError', id, msg);

    this.pool = new Pool(device, opts.initialCapacity, opts.maxParticles);
    this.slots = new Slots(device);
    this.membership = new Membership(device, this.pool);
    this.simulate = new Simulate(device, this.pool, this.slots, this.registry, onBehaviorError);
    this.render = new Render(device, format, this.pool);

    for (const def of BUILTIN_BEHAVIORS) {
      this.registry.register(def, true);
    }
    await this.simulate.rebuild();

    this.slots.setBehavior(SLOT_AMBIENT, this.behavior('drift'), this.ambientParams(), 0, 0);
    this.slots.setBehavior(SLOT_RETIRE, this.behavior('drag'), { k: 1 }, 0, 0);
  }

  dispose(): void {
    if (!this.gpu) return;

    this.membership.destroy();
    this.simulate.destroy();
    this.render.destroy();
    this.slots.destroy();
    this.pool.destroy();
    this.gpu.device.destroy();

    this.gpu = undefined;
    this.events.clear();
  }

  frame(nowMs: number): void {
    if (!this.gpu) return;

    const { device, context } = this.gpu;
    const steps = this.clock.advance(nowMs);
    const frame: Frame = { encoder: device.createCommandEncoder({ label: 'frame' }), ops: [] };

    // Apply queued commands, then upload the slot table they changed.
    this.freeRetired();
    for (const cmd of this.queue.splice(0)) {
      cmd(frame);
    }
    this.slots.upload(device.queue);

    // Encode the passes.
    const seed = Math.imul(++this.frameIndex, 0x9e3779b9) >>> 0;
    const canvas = this.canvas!;

    this.membership.encode(frame.encoder, frame.ops, this.simTime, seed);
    this.simulate.encode(frame.encoder, { time: this.simTime, steps, seed });
    this.render.encode(frame.encoder, context.getCurrentTexture().createView(), {
      cssWidth: this.view.size[0],
      cssHeight: this.view.size[1],
      pxWidth: canvas.width,
      pxHeight: canvas.height,
      dpr: this.view.dpr,
    });

    device.queue.submit([frame.encoder.finish()]);
    this.pool.collect();
    this.simTime += steps * STEP;
  }

  setView(v: View): void {
    this.view = { size: [...v.size], dpr: v.dpr, scroll: [...v.scroll] };

    if (this.canvas) {
      this.canvas.width = Math.max(1, Math.round(v.size[0] * v.dpr));
      this.canvas.height = Math.max(1, Math.round(v.size[1] * v.dpr));
    }

    // Ambient bounds follow the viewport.
    this.queue.push(() => {
      this.slots.setBehavior(SLOT_AMBIENT, this.behavior('drift'), this.ambientParams(), this.simTime, 0);
    });
  }

  // ---- nouns and pool policy

  registerBehavior(def: BehaviorDef): BehaviorH {
    const entry = this.registry.register(def);

    // Batch registrations made in the same task into one rebuild.
    if (!this.rebuildQueued) {
      this.rebuildQueued = true;
      queueMicrotask(() => {
        this.rebuildQueued = false;
        this.simulate.rebuild().catch((err) => console.error(err));
      });
    }

    return entry as unknown as BehaviorH;
  }

  setAmbient(count: number): void {
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError('ambient count must be a non-negative integer');
    }

    this.queue.push((f) => {
      const diff = count - this.members[SLOT_AMBIENT];
      const [x, y, w, h] = this.ambientBounds();

      if (diff > 0) this.spawn(f, SLOT_AMBIENT, diff, { kind: 'rect', x, y, w, h });
      if (diff < 0) this.transfer(f, SLOT_AMBIENT, SLOT_RETIRE, -diff);
    });
  }

  // ---- information flowing up

  on<K extends keyof EngineEvents>(event: K, cb: EngineEvents[K]) {
    return this.events.on(event, cb);
  }

  // ---- later increments

  createFigure(): Promise<FigureH> { return notYet('createFigure'); }
  updateFigure(): void { notYet('updateFigure'); }
  createTroupe(): TroupeH { return notYet('createTroupe'); }
  destroyTroupe(): void { notYet('destroyTroupe'); }
  recruit(_t: TroupeH, _n: number, _from: Source[]): void { notYet('recruit'); }
  release(): void { notYet('release'); }
  assign(): void { notYet('assign'); }

  setBehavior(_t: TroupeH, b: BehaviorH, p: Params = {}): void {
    validateParams((b as unknown as BehaviorEntry).fields, p);
    notYet('setBehavior');
  }

  // ---- internals

  private behavior(id: string): BehaviorEntry {
    const entry = this.registry.get(id);
    if (!entry) throw new Error(`unknown behavior "${id}"`);

    return entry;
  }

  private ambientBounds(): [number, number, number, number] {
    const [w, h] = this.view.size;
    const m = AMBIENT_MARGIN * Math.max(w, h);

    return [-m, -m, w + 2 * m, h + 2 * m];
  }

  private ambientParams(): Params {
    return { bounds: this.ambientBounds() };
  }

  /** Activates up to n dormant particles into `slot`; returns how many. */
  private spawn(f: Frame, slot: number, n: number, origin: Origin): number {
    // Dormant indices below the high-water mark are reused first; the mark grows for the rest.
    const hw = this.pool.highWater;
    const dormantBelow = hw - this.alive;
    const neededHw = Math.min(hw + Math.max(0, n - dormantBelow), this.pool.maxParticles);

    n = Math.min(n, dormantBelow + (neededHw - hw));
    if (n <= 0) return 0;

    this.pool.reserve(neededHw, f.encoder);
    this.pool.highWater = neededHw;

    f.ops.push({ kind: 'spawn', slot, n, origin, behavior: this.slots.behaviorOf(slot) });
    this.members[slot] += n;
    this.alive += n;

    return n;
  }

  /** Moves n members of `from`, evenly by rank, to `to`. */
  private transfer(f: Frame, from: number, to: number, n: number): void {
    n = Math.min(n, this.members[from]);
    if (n <= 0) return;

    f.ops.push({ kind: 'transfer', from, to, n, behavior: this.slots.behaviorOf(to) });
    this.members[from] -= n;

    if (to === SLOT_RETIRE) {
      this.pendingFree.push({ at: this.simTime + RETIRE_FREE_AFTER, n });
    } else {
      this.members[to] += n;
    }
  }

  private freeRetired(): void {
    while (this.pendingFree.length && this.pendingFree[0].at <= this.simTime) {
      this.alive -= this.pendingFree.shift()!.n;
    }
  }
}
