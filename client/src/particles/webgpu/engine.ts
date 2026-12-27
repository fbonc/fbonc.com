import type { Behavior, ParticleEngine, TroupeH, View } from '../core';
import { Accounting } from './engine/accounting';
import { STEP, StepClock } from './engine/clock';
import { acquireGpu, type Gpu } from './engine/device';
import { Readback, type TroupeCounts } from './engine/readback';
import { MembershipPass, type MemberOp } from './passes/membership';
import { RenderPass } from './passes/render';
import { SimulatePass } from './passes/simulate';
import { Particles } from './state/particles';
import { TROUPE_COUNT, TroupeTable } from './state/troupeTable';

/** What a TroupeH points at. */
type TroupeRef = { index: number; name?: string; destroyed: boolean };

const EXIT_BLEND_MS = 300;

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
  private troupeTable!: TroupeTable;
  private membershipPass!: MembershipPass;
  private simulatePass!: SimulatePass;
  private renderPass!: RenderPass;
  private readback!: Readback;

  private clock = new StepClock();
  private accounting = new Accounting();

  /** Sent to the GPU, in call order, at the next frame. */
  private ops: MemberOp[] = [];

  /** Troupe table rows running a release's exit; each is freed once a readback from `fromFrame` on counts none of its particles. */
  private exits: { troupe: number; fromFrame: number }[] = [];

  private view: View = { size: [1, 1], dpr: 1 };
  private simTime = 0;
  private frameIndex = 0;

  async init(canvas: HTMLCanvasElement, maxParticles: number): Promise<void> {
    this.gpu = await acquireGpu(canvas);
    this.canvas = canvas;

    const { device, format } = this.gpu;

    this.particles = new Particles(device, maxParticles);
    this.troupeTable = new TroupeTable(device);
    this.readback = new Readback(device);
    this.membershipPass = new MembershipPass(device, this.particles);
    this.simulatePass = new SimulatePass(device, this.particles, this.troupeTable, this.readback.counts);
    this.renderPass = new RenderPass(device, format, this.particles);

    await this.simulatePass.build();
  }

  dispose(): void {
    if (!this.gpu) return;

    this.membershipPass.destroy();
    this.simulatePass.destroy();
    this.renderPass.destroy();
    this.readback.destroy();
    this.troupeTable.destroy();
    this.particles.destroy();
    this.gpu.device.destroy();

    this.gpu = undefined;
  }

  frame(nowMs: number): void {
    if (!this.gpu) return;

    for (const counts of this.readback.takeArrived()) {
      this.applyCounts(counts);
    }

    const { device, context } = this.gpu;
    const steps = this.clock.advance(nowMs);
    const encoder = device.createCommandEncoder({ label: 'frame' });
    const seed = Math.imul(++this.frameIndex, 0x9e3779b9) >>> 0;
    const canvas = this.canvas!;

    this.troupeTable.upload(device.queue);

    this.membershipPass.encode(encoder, this.ops.splice(0), this.simTime, seed, this.view.size);
    const simulated = this.simulatePass.encode(encoder, { time: this.simTime, dt: STEP, steps, seed, view: this.view.size });
    if (simulated) {
      this.readback.encodeCopy(encoder, this.frameIndex);
    }

    this.renderPass.encode(encoder, context.getCurrentTexture().createView(), {
      cssWidth: this.view.size[0],
      cssHeight: this.view.size[1],
      pxWidth: canvas.width,
      pxHeight: canvas.height,
      dpr: this.view.dpr,
    });

    device.queue.submit([encoder.finish()]);
    this.readback.startMapping();
    this.simTime += steps * STEP;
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

    const index = this.troupeTable.claim();
    if (index === undefined) {
      throw new RangeError(`the troupe table is full: all ${TROUPE_COUNT} rows are in use`);
    }

    this.troupeTable.clear(index, this.simTime);

    const ref: TroupeRef = { index, name, destroyed: false };

    return ref as unknown as TroupeH;
  }

  destroyTroupe(troupe: TroupeH): void {
    const ref = this.ref(troupe);
    if (this.accounting.membersOf(ref.index) > 0) {
      throw new Error(`troupe ${ref.name ?? ref.index} still has members; release them first`);
    }

    ref.destroyed = true;
    this.troupeTable.unclaim(ref.index);
  }

  recruit(troupe: TroupeH, n: number, from: TroupeH[] = []): void {
    checkCount(n);

    const to = this.ref(troupe);
    const sources = from.map((s) => {
      const source = this.ref(s);
      if (source === to) throw new Error('a troupe cannot recruit from itself');

      return source;
    });

    let left = n;

    for (const s of sources) {
      if (left === 0) return;

      left -= this.transfer(s.index, to.index, left);
    }

    if (left > 0) {
      this.spawn(to.index, left);
    }
  }

  release(troupe: TroupeH, n?: number, exit: Behavior = { type: 'leave' }): void {
    if (n !== undefined) checkCount(n);

    const from = this.ref(troupe).index;
    const count = Math.min(n ?? Infinity, this.accounting.membersOf(from));
    if (count === 0) return;

    // Leaving particles belong to no troupe, so the exit behavior runs in a troupe table row of its own.
    const exitTroupe = this.troupeTable.claim();
    if (exitTroupe === undefined) {
      throw new RangeError(`the troupe table is full: all ${TROUPE_COUNT} rows are in use`);
    }

    this.troupeTable.setBehavior(exitTroupe, exit, this.simTime, EXIT_BLEND_MS);

    this.ops.push({ kind: 'release', from, to: exitTroupe, n: count });
    this.accounting.released(from, count);
    this.exits.push({ troupe: exitTroupe, fromFrame: this.nextFrame });
  }

  setBehavior(troupe: TroupeH, behavior: Behavior, blendMs = 0): void {
    this.troupeTable.setBehavior(this.ref(troupe).index, behavior, this.simTime, blendMs);
  }

  /** The frame that sends ops queued now to the GPU. */
  private get nextFrame(): number {
    return this.frameIndex + 1;
  }

  /** Takes the GPU's count of live particles, and frees exit rows whose particles are all gone. */
  private applyCounts({ frame, perRow }: TroupeCounts): void {
    this.accounting.countedAlive(frame, perRow.reduce((sum, n) => sum + n, 0));

    this.exits = this.exits.filter((exit) => {
      const gone = frame >= exit.fromFrame && perRow[exit.troupe] === 0;
      if (gone) this.troupeTable.unclaim(exit.troupe);

      return !gone;
    });
  }

  private ref(troupe: TroupeH): TroupeRef {
    const ref = troupe as unknown as TroupeRef;
    if (ref.destroyed) {
      throw new Error(`troupe ${ref.name ?? ref.index} was destroyed`);
    }

    return ref;
  }

  /** Spawns up to n particles into free slots; returns how many. */
  private spawn(troupe: number, n: number): number {
    const plan = this.accounting.planSpawn(n, this.particles.highWater, this.particles.maxParticles);
    if (plan.n === 0) return 0;

    this.particles.highWater = plan.highWater;
    this.ops.push({ kind: 'spawn', troupe, n: plan.n, inView: this.frameIndex === 0 });
    this.accounting.spawned(troupe, plan.n, this.nextFrame);

    return plan.n;
  }

  /** Moves up to n members of `from` to `to`; returns how many. */
  private transfer(from: number, to: number, n: number): number {
    n = this.accounting.transferred(from, to, n);
    if (n === 0) return 0;

    this.ops.push({ kind: 'transfer', from, to, n });

    return n;
  }
}
