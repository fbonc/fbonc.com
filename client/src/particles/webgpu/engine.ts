import type {
  Behavior,
  BehaviorParams,
  EngineOptions,
  ParticleEngine,
  Source,
  SpawnOrigin,
  TroupeH,
  View,
} from '../core';
import { packBehavior } from './behaviors';
import { Accounting } from './engine/accounting';
import { STEP, StepClock } from './engine/clock';
import { acquireGpu, type Gpu } from './engine/device';
import { MembershipPass, type MemberOp, type Origin } from './passes/membership';
import { RenderPass } from './passes/render';
import { SimulatePass } from './passes/simulate';
import { Particles } from './state/particles';
import { TROUPE_COUNT, TROUPE_RETIRE, Troupes } from './state/troupes';

/** What a TroupeH points at. */
type TroupeRef = { index: number; name?: string; destroyed: boolean };

type RecruitSource = { troupe: TroupeRef } | { origin: Origin };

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

  private clock = new StepClock();
  private accounting = new Accounting();

  /** Sent to the GPU, in call order, at the next frame. */
  private ops: MemberOp[] = [];

  private view: View = { size: [1, 1], dpr: 1 };
  private simTime = 0;
  private frameIndex = 0;

  async init(canvas: HTMLCanvasElement, opts: EngineOptions): Promise<void> {
    this.gpu = await acquireGpu(canvas);
    this.canvas = canvas;

    const { device, format } = this.gpu;

    this.particles = new Particles(device, opts.maxParticles);
    this.troupes = new Troupes(device);
    this.membershipPass = new MembershipPass(device, this.particles);
    this.simulatePass = new SimulatePass(device, this.particles, this.troupes);
    this.renderPass = new RenderPass(device, format, this.particles);

    await this.simulatePass.build();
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
  }

  frame(nowMs: number): void {
    if (!this.gpu) return;

    const { device, context } = this.gpu;
    const steps = this.clock.advance(nowMs);
    const encoder = device.createCommandEncoder({ label: 'frame' });
    const seed = Math.imul(++this.frameIndex, 0x9e3779b9) >>> 0;
    const canvas = this.canvas!;

    this.troupes.upload(device.queue);

    this.membershipPass.encode(encoder, this.ops.splice(0), this.simTime, seed);
    this.simulatePass.encode(encoder, { time: this.simTime, dt: STEP, steps, seed, view: this.view.size });
    this.renderPass.encode(encoder, context.getCurrentTexture().createView(), {
      cssWidth: this.view.size[0],
      cssHeight: this.view.size[1],
      pxWidth: canvas.width,
      pxHeight: canvas.height,
      dpr: this.view.dpr,
    });

    device.queue.submit([encoder.finish()]);
    this.simTime += steps * STEP;
    this.accounting.freeRetired(this.simTime);
  }

  setView(v: View): void {
    this.view = { size: [...v.size], dpr: v.dpr };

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

    this.troupes.clear(index, this.simTime);

    const ref: TroupeRef = { index, name, destroyed: false };

    return ref as unknown as TroupeH;
  }

  destroyTroupe(t: TroupeH): void {
    const ref = this.ref(t);
    ref.destroyed = true;

    this.transfer(ref.index, TROUPE_RETIRE, this.accounting.membersOf(ref.index));
    this.troupes.unclaim(ref.index);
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

    let left = n;

    for (const s of sources) {
      if (left === 0) return;

      left -= 'origin' in s
        ? this.spawn(to.index, left, s.origin)
        : this.transfer(s.troupe.index, to.index, left);
    }

    if (left > 0 && lastOrigin) {
      this.spawn(to.index, left, lastOrigin);
    }
  }

  release(t: TroupeH, n?: number): void {
    if (n !== undefined) checkCount(n);

    const ref = this.ref(t);

    this.transfer(ref.index, TROUPE_RETIRE, n ?? this.accounting.membersOf(ref.index));
  }

  setBehavior<B extends Behavior>(t: TroupeH, b: B, p?: BehaviorParams[B], blendMs = 0): void {
    const ref = this.ref(t);
    const { id, values } = packBehavior(b, p);

    this.troupes.setBehavior(ref.index, id, values, this.simTime, blendMs);
  }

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
    }
  }

  /** Spawns up to n particles into free slots; returns how many. */
  private spawn(troupe: number, n: number, origin: Origin): number {
    const plan = this.accounting.planSpawn(n, this.particles.highWater, this.particles.maxParticles);
    if (plan.n === 0) return 0;

    this.particles.highWater = plan.highWater;
    this.ops.push({ kind: 'spawn', troupe, n: plan.n, origin });
    this.accounting.spawned(troupe, plan.n);

    return plan.n;
  }

  /** Moves up to n members of `from` to `to`; returns how many. */
  private transfer(from: number, to: number, n: number): number {
    n = this.accounting.transferred(from, to, n, this.simTime);
    if (n === 0) return 0;

    this.ops.push({ kind: 'transfer', from, to, n });

    return n;
  }
}
