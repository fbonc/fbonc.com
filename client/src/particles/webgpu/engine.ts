// WebGPUEngine: implements ParticleEngine from core/.
//
// Every method except `frame` only queues a command. `frame` applies the queued commands in order,
// then encodes the passes (membership → simulate → render) into one command buffer and submits it.
//
// Private helpers live in engine/; GPU data in state/; GPU passes in passes/.

import type {
  BehaviorDef,
  BehaviorH,
  EngineEvents,
  EngineOptions,
  FigureH,
  ParticleEngine,
  Params,
  Source,
  TroupeH,
  View,
} from '../core';
import { BUILTIN_BEHAVIORS, BehaviorRegistry, validateParams, type BehaviorEntry } from './behaviors';
import { Accounting } from './engine/accounting';
import { STEP, StepClock } from './engine/clock';
import { acquireGpu, type Gpu } from './engine/device';
import { Emitter } from './engine/emitter';
import { MembershipPass, type MemberOp, type Origin } from './passes/membership';
import { RenderPass } from './passes/render';
import { SimulatePass } from './passes/simulate';
import { Particles } from './state/particles';
import { TROUPE_AMBIENT, TROUPE_RETIRE, Troupes } from './state/troupes';

/**
 * Ambient lives in the viewport plus this fraction of its larger side on every edge,
 * so particles flow in from off-screen and edge effects stay out of view.
 */
const AMBIENT_MARGIN = 0.1;

type Frame = { encoder: GPUCommandEncoder; ops: MemberOp[] };
type Command = (f: Frame) => void;

function notYet(method: string): never {
  throw new Error(`${method}() is not implemented yet`);
}

export class WebGPUEngine implements ParticleEngine {
  // Created in init.
  private gpu?: Gpu;
  private canvas?: HTMLCanvasElement;
  private particles!: Particles;
  private troupes!: Troupes;
  private membershipPass!: MembershipPass;
  private simulatePass!: SimulatePass;
  private renderPass!: RenderPass;

  private registry = new BehaviorRegistry();
  private events = new Emitter<EngineEvents>();
  private clock = new StepClock();
  private accounting = new Accounting();

  private queue: Command[] = [];
  private view: View = { size: [1, 1], dpr: 1, scroll: [0, 0] };
  private simTime = 0;
  private frameIndex = 0;
  private rebuildQueued = false;

  // ---- lifecycle, time, view

  async init(canvas: HTMLCanvasElement, opts: EngineOptions): Promise<void> {
    this.gpu = await acquireGpu(canvas);
    this.canvas = canvas;

    const { device, format } = this.gpu;
    const onBehaviorError = (id: string, msg: string) => this.events.emit('behaviorError', id, msg);

    this.particles = new Particles(device, opts.initialCapacity, opts.maxParticles);
    this.troupes = new Troupes(device);
    this.membershipPass = new MembershipPass(device, this.particles);
    this.simulatePass = new SimulatePass(device, this.particles, this.troupes, this.registry, onBehaviorError);
    this.renderPass = new RenderPass(device, format, this.particles);

    for (const def of BUILTIN_BEHAVIORS) {
      this.registry.register(def, true);
    }
    await this.simulatePass.rebuild();

    this.troupes.setBehavior(TROUPE_AMBIENT, this.behavior('drift'), this.ambientParams(), 0, 0);
    this.troupes.setBehavior(TROUPE_RETIRE, this.behavior('drag'), { k: 1 }, 0, 0);
  }

  dispose(): void {
    if (!this.gpu) return;

    this.membershipPass.destroy();
    this.simulatePass.destroy();
    this.renderPass.destroy();
    this.troupes.destroy();
    this.particles.destroy();
    this.gpu.device.destroy();

    this.gpu = undefined;
    this.events.clear();
  }

  frame(nowMs: number): void {
    if (!this.gpu) return;

    const { device, context } = this.gpu;
    const steps = this.clock.advance(nowMs);
    const frame: Frame = { encoder: device.createCommandEncoder({ label: 'frame' }), ops: [] };

    // Apply queued commands, then upload the troupe table they changed.
    this.accounting.freeRetired(this.simTime);
    for (const cmd of this.queue.splice(0)) {
      cmd(frame);
    }
    this.troupes.upload(device.queue);

    // Encode the passes.
    const seed = Math.imul(++this.frameIndex, 0x9e3779b9) >>> 0;
    const canvas = this.canvas!;

    this.membershipPass.encode(frame.encoder, frame.ops, this.simTime, seed);
    this.simulatePass.encode(frame.encoder, { time: this.simTime, dt: STEP, steps, seed });
    this.renderPass.encode(frame.encoder, context.getCurrentTexture().createView(), {
      cssWidth: this.view.size[0],
      cssHeight: this.view.size[1],
      pxWidth: canvas.width,
      pxHeight: canvas.height,
      dpr: this.view.dpr,
    });

    device.queue.submit([frame.encoder.finish()]);
    this.particles.collect();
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
      this.troupes.setBehavior(TROUPE_AMBIENT, this.behavior('drift'), this.ambientParams(), this.simTime, 0);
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
        this.simulatePass.rebuild().catch((err) => console.error(err));
      });
    }

    return entry as unknown as BehaviorH;
  }

  setAmbient(count: number): void {
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError('ambient count must be a non-negative integer');
    }

    this.queue.push((f) => {
      const diff = count - this.accounting.membersOf(TROUPE_AMBIENT);
      const [x, y, w, h] = this.ambientBounds();

      if (diff > 0) this.spawn(f, TROUPE_AMBIENT, diff, { kind: 'rect', x, y, w, h });
      if (diff < 0) this.transfer(f, TROUPE_AMBIENT, TROUPE_RETIRE, -diff);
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

  /** Queues a spawn of up to n dormant particles into `troupe`. */
  private spawn(f: Frame, troupe: number, n: number, origin: Origin): void {
    const plan = this.accounting.planSpawn(n, this.particles.highWater, this.particles.maxParticles);
    if (plan.n === 0) return;

    this.particles.reserve(plan.highWater, f.encoder);
    this.particles.highWater = plan.highWater;

    f.ops.push({ kind: 'spawn', troupe, n: plan.n, origin, behavior: this.troupes.behaviorOf(troupe) });
    this.accounting.spawned(troupe, plan.n);
  }

  /** Queues a move of n members of `from`, evenly by rank, to `to`. */
  private transfer(f: Frame, from: number, to: number, n: number): void {
    n = this.accounting.transferred(from, to, n, this.simTime);
    if (n === 0) return;

    f.ops.push({ kind: 'transfer', from, to, n, behavior: this.troupes.behaviorOf(to) });
  }
}
