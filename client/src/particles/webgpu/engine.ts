import type {
  BehaviorDef,
  EngineEvents,
  EngineOptions,
  FigureH,
  ParticleEngine,
  Params,
  Source,
  SpawnOrigin,
  TroupeH,
  View,
} from '../core';
import { indexBehaviors, validateParams, type BehaviorEntry } from './behaviors';
import { Accounting } from './engine/accounting';
import { STEP, StepClock } from './engine/clock';
import { acquireGpu, type Gpu } from './engine/device';
import { Emitter } from './engine/emitter';
import { MembershipPass, type MemberOp, type Origin } from './passes/membership';
import { RenderPass } from './passes/render';
import { SimulatePass } from './passes/simulate';
import { Particles } from './state/particles';
import { TROUPE_COUNT, TROUPE_RETIRE, Troupes } from './state/troupes';

type Frame = { encoder: GPUCommandEncoder; ops: MemberOp[] };
type Command = (f: Frame) => void;

/** What a TroupeH points at. */
type TroupeRef = { index: number; name?: string; destroyed: boolean };

type RecruitSource = { troupe: TroupeRef } | { origin: Origin };

function notYet(method: string): never {
  throw new Error(`${method} is not implemented yet`);
}

function checkCount(n: number): void {
  if (!Number.isInteger(n) || n < 0) {
    throw new RangeError(`count must be a non-negative integer, got ${n}`);
  }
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

  private behaviors = new Map<string, BehaviorEntry>();
  private events = new Emitter<EngineEvents>();
  private clock = new StepClock();
  private accounting = new Accounting();

  private queue: Command[] = [];
  private view: View = { size: [1, 1], dpr: 1, scroll: [0, 0] };
  private simTime = 0;
  private frameIndex = 0;

  async init(canvas: HTMLCanvasElement, opts: EngineOptions): Promise<void> {
    this.behaviors = indexBehaviors(opts.behaviors);
    this.gpu = await acquireGpu(canvas);
    this.canvas = canvas;

    const { device, format } = this.gpu;

    this.particles = new Particles(device, opts.initialCapacity, opts.maxParticles);
    this.troupes = new Troupes(device);
    this.membershipPass = new MembershipPass(device, this.particles);
    this.simulatePass = new SimulatePass(device, this.particles, this.troupes);
    this.renderPass = new RenderPass(device, format, this.particles);

    await this.simulatePass.build([...this.behaviors.values()]);

    for (const e of this.behaviors.values()) {
      if (e.error) this.events.emit('behaviorError', e.id, e.error);
    }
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

    this.accounting.freeRetired(this.simTime);
    for (const cmd of this.queue.splice(0)) {
      cmd(frame);
    }
    this.troupes.upload(device.queue);

    const seed = Math.imul(++this.frameIndex, 0x9e3779b9) >>> 0;
    const canvas = this.canvas!;

    this.membershipPass.encode(frame.encoder, frame.ops, this.simTime, seed);
    this.simulatePass.encode(frame.encoder, { time: this.simTime, dt: STEP, steps, seed, view: this.view.size });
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
  }

  createTroupe(name?: string): TroupeH {
    if (!this.gpu) throw new Error('createTroupe before init');

    const index = this.troupes.claim();
    if (index === undefined) {
      throw new RangeError(`all ${TROUPE_COUNT - 1} troupes are in use`);
    }

    this.queue.push(() => this.troupes.clear(index, this.simTime));

    const ref: TroupeRef = { index, name, destroyed: false };

    return ref as unknown as TroupeH;
  }

  destroyTroupe(t: TroupeH): void {
    const ref = this.ref(t);
    ref.destroyed = true;

    this.queue.push((f) => {
      this.transfer(f, ref.index, TROUPE_RETIRE, this.accounting.membersOf(ref.index));
      this.troupes.unclaim(ref.index);
    });
  }

  recruit(t: TroupeH, n: number, from: Source[]): void {
    checkCount(n);

    const to = this.ref(t);
    const sources: RecruitSource[] = from.map((s) => {
      if ('spawn' in s) return { origin: this.origin(s.spawn) };

      const troupe = this.ref(s);
      if (troupe === to) throw new Error('a troupe cannot recruit from itself');

      return { troupe };
    });

    let lastOrigin: Origin | undefined;
    for (const s of sources) {
      if ('origin' in s) lastOrigin = s.origin;
    }

    this.queue.push((f) => {
      let left = n;

      for (const s of sources) {
        if (left === 0) return;

        left -= 'origin' in s
          ? this.spawn(f, to.index, left, s.origin)
          : this.transfer(f, s.troupe.index, to.index, left);
      }

      if (left > 0 && lastOrigin) {
        this.spawn(f, to.index, left, lastOrigin);
      }
    });
  }

  release(t: TroupeH, n?: number): void {
    if (n !== undefined) checkCount(n);

    const ref = this.ref(t);

    this.queue.push((f) => {
      this.transfer(f, ref.index, TROUPE_RETIRE, n ?? this.accounting.membersOf(ref.index));
    });
  }

  setBehavior(t: TroupeH, b: BehaviorDef, p: Params = {}, blendMs = 0): void {
    const ref = this.ref(t);
    const entry = this.behaviors.get(b.id);
    if (!entry) throw new Error(`behavior "${b.id}" was not passed to init`);

    const params = { ...p };

    validateParams(entry.fields, params);

    this.queue.push(() => {
      this.troupes.setBehavior(ref.index, entry, params, this.simTime, blendMs);
    });
  }

  on<K extends keyof EngineEvents>(event: K, cb: EngineEvents[K]) {
    return this.events.on(event, cb);
  }

  createFigure(): Promise<FigureH> { return notYet('createFigure'); }
  updateFigure(): void { notYet('updateFigure'); }
  assign(): void { notYet('assign'); }

  private ref(t: TroupeH): TroupeRef {
    const ref = t as unknown as TroupeRef;
    if (ref.destroyed) {
      throw new Error(`troupe ${ref.name ?? ref.index} was destroyed`);
    }

    return ref;
  }

  private origin(o: SpawnOrigin): Origin {
    switch (o.at) {
      case 'rect': return { kind: 'rect', ...o.rect };
      case 'disc': return { kind: 'disc', cx: o.center[0], cy: o.center[1], r: o.radius };
      case 'figure': return notYet('spawning at a figure');
    }
  }

  /** Spawns up to n particles into free slots; returns how many. */
  private spawn(f: Frame, troupe: number, n: number, origin: Origin): number {
    const plan = this.accounting.planSpawn(n, this.particles.highWater, this.particles.maxParticles);
    if (plan.n === 0) return 0;

    this.particles.reserve(plan.highWater, f.encoder);
    this.particles.highWater = plan.highWater;

    f.ops.push({ kind: 'spawn', troupe, n: plan.n, origin, behavior: this.troupes.behaviorOf(troupe) });
    this.accounting.spawned(troupe, plan.n);

    return plan.n;
  }

  /** Moves up to n members of `from`, evenly by rank, to `to`; returns how many. */
  private transfer(f: Frame, from: number, to: number, n: number): number {
    n = this.accounting.transferred(from, to, n, this.simTime);
    if (n === 0) return 0;

    f.ops.push({ kind: 'transfer', from, to, n, behavior: this.troupes.behaviorOf(to) });

    return n;
  }
}
