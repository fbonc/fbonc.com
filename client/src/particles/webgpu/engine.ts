import type {
  AssignOptions,
  Behavior,
  EngineEvent,
  FigureH,
  FigurePatch,
  FigureSource,
  ParticleEngine,
  TroupeH,
  Unsub,
  View,
} from '../core';
import { Accounting } from './engine/accounting';
import { StepClock } from './engine/clock';
import { acquireGpu, type Gpu } from './engine/device';
import { Readback, type TroupeCounts } from './engine/readback';
import { sampleTargets, type Curve, type Order } from './engine/sampling';
import { AssignPass, type AssignJob } from './passes/assign';
import { FieldPass } from './passes/field';
import { MembershipPass, type MemberOp } from './passes/membership';
import { LloydPass } from './passes/lloyd';
import { RenderPass } from './passes/render';
import { SimulatePass } from './passes/simulate';
import { FigureRecord, FigureTable } from './state/figures';
import { Particles } from './state/particles';
import { NO_FIGURE, TROUPE_COUNT, TroupeTable } from './state/troupeTable';

/** What a TroupeH points at. */
type TroupeRef = { index: number; name?: string; destroyed: boolean };

/** What a FigureH points at. */
type FigureRef = { index: number; record: FigureRecord; destroyed: boolean };

type AssignOp = { kind: 'assign'; troupe: number; figure: FigureRef; n: number; curve: Curve; order: Order };

/** An assignment waiting for its troupe to arrive, judged from readbacks of frames from `fromFrame` on. */
type Watch = { troupe: TroupeRef; fromFrame: number; frac: number; deadline: number; event: 'arrived' | 'converged' };

const EXIT_BLEND_MS = 300;
const ARRIVAL_FRAC = 0.95;
const ARRIVAL_TIMEOUT_MS = 6000;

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
  private figures!: FigureTable;
  private membershipPass!: MembershipPass;
  private assignPass!: AssignPass;
  private lloydPass!: LloydPass;
  private fieldPass!: FieldPass;
  private simulatePass!: SimulatePass;
  private renderPass!: RenderPass;
  private readback!: Readback;

  private clock = new StepClock();
  private accounting = new Accounting();

  /** Sent to the GPU, in call order, at the next frame. */
  private ops: (MemberOp | AssignOp)[] = [];

  private watches: Watch[] = [];

  private figureRefs = new Map<FigureRecord, FigureRef>();
  /** Troupes relaxing over a map figure. */
  private relaxing = new Map<number, { figure: FigureRef }>();
  private listeners: { [E in EngineEvent]: Set<(troupe: TroupeH) => void> } = {
    arrived: new Set(),
    converged: new Set(),
    timeout: new Set(),
  };
  private nowMs = 0;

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
    this.figures = new FigureTable(device);
    this.readback = new Readback(device);
    this.membershipPass = new MembershipPass(device, this.particles);
    this.assignPass = new AssignPass(device, this.particles);
    this.lloydPass = new LloydPass(device, this.particles);
    this.fieldPass = new FieldPass(device);
    this.fieldPass.setView(this.view.size);
    this.simulatePass = new SimulatePass(
      device, this.particles, this.troupeTable, this.figures, this.fieldPass, this.readback.counts,
    );
    this.renderPass = new RenderPass(device, format, this.particles);

    await this.simulatePass.build();
  }

  dispose(): void {
    if (!this.gpu) return;

    this.membershipPass.destroy();
    this.assignPass.destroy();
    this.lloydPass.destroy();
    this.fieldPass.destroy();
    this.simulatePass.destroy();
    this.figures.destroy();
    this.renderPass.destroy();
    this.readback.destroy();
    this.troupeTable.destroy();
    this.particles.destroy();
    this.gpu.device.destroy();

    this.gpu = undefined;
  }

  frame(nowMs: number): void {
    if (!this.gpu) return;

    this.nowMs = nowMs;
    for (const counts of this.readback.takeReady()) {
      this.applyCounts(counts);
    }
    this.checkTimeouts();

    const { device, context } = this.gpu;
    const { steps, dt } = this.clock.advance(nowMs);
    const encoder = device.createCommandEncoder({ label: 'frame' });
    const seed = Math.imul(++this.frameIndex, 0x9e3779b9) >>> 0;
    const canvas = this.canvas!;

    this.troupeTable.upload(device.queue);
    this.figures.upload(device.queue, this.view);
    this.encodeOps(encoder, seed);
    if (steps > 0) this.encodeRelax(encoder, steps * dt);

    const simulated = this.simulatePass.encode(encoder, { time: this.simTime, dt, steps, seed, view: this.view.size });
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
    this.simTime += steps * dt;
    this.figures.advance(steps * dt);
  }

  setView(v: View): void {
    this.view = { size: [...v.size], dpr: v.dpr, scroll: v.scroll && [...v.scroll] };
    this.fieldPass?.setView(this.view.size);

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

  createFigure(src: FigureSource): FigureH {
    if (!this.gpu) throw new Error('createFigure before init');

    const record = new FigureRecord(src);
    const ref: FigureRef = { index: this.figures.add(record), record, destroyed: false };
    this.figureRefs.set(record, ref);

    return ref as unknown as FigureH;
  }

  updateFigure(figure: FigureH, patch: FigurePatch): void {
    this.figureRef(figure).record.update(patch);
  }

  destroyFigure(figure: FigureH): void {
    const ref = this.figureRef(figure);

    for (let troupe = 0; troupe < TROUPE_COUNT; troupe++) {
      if (this.troupeTable.figureOf(troupe) === ref.index) {
        this.troupeTable.setFigure(troupe, NO_FIGURE);
      }
    }

    for (const [troupe, r] of this.relaxing) {
      if (r.figure === ref) this.relaxing.delete(troupe);
    }

    ref.destroyed = true;
    this.figures.remove(ref.index);
    this.lloydPass.forget(ref.record);
    this.figureRefs.delete(ref.record);
  }

  assign(troupe: TroupeH, figure: FigureH, opts: AssignOptions = {}): void {
    const t = this.ref(troupe);
    const f = this.figureRef(figure);
    const n = this.accounting.membersOf(t.index);

    this.troupeTable.setFigure(t.index, f.index);
    this.ops.push({ kind: 'assign', troupe: t.index, figure: f, n, curve: opts.match ?? 'hilbert', order: opts.order ?? 'radial' });
    this.restartRelax(t.index);

    this.watches = this.watches.filter((w) => w.troupe !== t);
    this.watches.push({
      troupe: t,
      fromFrame: this.nextFrame,
      frac: opts.arrival?.frac ?? ARRIVAL_FRAC,
      deadline: this.nowMs + (opts.arrival?.timeoutMs ?? ARRIVAL_TIMEOUT_MS),
      event: this.troupeTable.behaviorOf(t.index) === 'relax' ? 'converged' : 'arrived',
    });
  }

  sizeOf(troupe: TroupeH): number {
    return this.accounting.membersOf(this.ref(troupe).index);
  }

  on(event: EngineEvent, cb: (troupe: TroupeH) => void): Unsub {
    this.listeners[event].add(cb);

    return () => this.listeners[event].delete(cb);
  }

  destroyTroupe(troupe: TroupeH): void {
    const ref = this.ref(troupe);
    if (this.accounting.membersOf(ref.index) > 0) {
      throw new Error(`troupe ${ref.name ?? ref.index} still has members; release them first`);
    }

    ref.destroyed = true;
    this.troupeTable.unclaim(ref.index);
    this.watches = this.watches.filter((w) => w.troupe !== ref);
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
    const ref = this.ref(troupe);
    this.troupeTable.setBehavior(ref.index, behavior, this.simTime, blendMs);
    this.restartRelax(ref.index);

    // Relaxing a placed troupe starts a fresh watch: its members settle again around moving targets.
    if (behavior.type === 'relax' && this.troupeTable.figureOf(ref.index) !== NO_FIGURE) {
      this.watches = this.watches.filter((w) => w.troupe !== ref);
      this.watches.push({
        troupe: ref,
        fromFrame: this.nextFrame,
        frac: ARRIVAL_FRAC,
        deadline: this.nowMs + ARRIVAL_TIMEOUT_MS,
        event: 'converged',
      });
    } else {
      for (const w of this.watches) {
        if (w.troupe === ref) w.event = behavior.type === 'relax' ? 'converged' : 'arrived';
      }
    }
  }

  /** The frame that sends ops queued now to the GPU. */
  private get nextFrame(): number {
    return this.frameIndex + 1;
  }

  /** Relaxing troupes take one Lloyd step a frame for as long as they relax; the rest cost nothing. */
  private restartRelax(troupe: number): void {
    this.relaxing.delete(troupe);

    const figureIndex = this.troupeTable.figureOf(troupe);
    const record = this.figures.records[figureIndex];
    if (this.troupeTable.behaviorOf(troupe) !== 'relax' || !record || record.kind !== 'map') return;

    const figure = this.figureRefs.get(record);
    if (figure) this.relaxing.set(troupe, { figure });
  }

  private encodeRelax(encoder: GPUCommandEncoder, dt: number): void {
    const jobs = [...this.relaxing].map(([troupe, r]) => ({
      troupe,
      figure: r.figure.record,
      members: this.accounting.membersOf(troupe),
    }));
    this.lloydPass.encode(encoder, jobs, dt, this.simTime);
  }

  /** Sends the queued ops in call order: runs of membership ops, with each assign between them. */
  private encodeOps(encoder: GPUCommandEncoder, seed: number): void {
    const ops = this.ops.splice(0);
    const memberOps = ops.filter((op): op is MemberOp => op.kind !== 'assign');
    const jobs: AssignJob[] = ops
      .filter((op): op is AssignOp => op.kind === 'assign')
      .filter((op) => !op.figure.destroyed)
      .map((op) => ({
        troupe: op.troupe,
        n: op.n,
        curve: op.curve,
        targets: sampleTargets(op.figure.record, op.n, this.view, op.curve, op.order, seed ^ op.troupe),
      }));

    this.membershipPass.prepare(memberOps, this.simTime, seed, this.view.size);
    this.assignPass.prepare(jobs, this.view.size);

    let member = 0;
    let job = 0;
    let runStart = 0;

    for (const op of ops) {
      if (op.kind !== 'assign') {
        member++;
        continue;
      }
      if (op.figure.destroyed) continue;

      this.membershipPass.encode(encoder, runStart, member);
      runStart = member;
      this.assignPass.encode(encoder, job++);
    }

    this.membershipPass.encode(encoder, runStart, member);
  }

  /** Takes the GPU's count of live particles, frees exit rows whose particles are all gone, and judges arrivals. */
  private applyCounts({ frame, perRow, arrivedPerRow }: TroupeCounts): void {
    this.accounting.countedAlive(frame, perRow.reduce((sum, n) => sum + n, 0));

    this.exits = this.exits.filter((exit) => {
      const gone = frame >= exit.fromFrame && perRow[exit.troupe] === 0;
      if (gone) this.troupeTable.unclaim(exit.troupe);

      return !gone;
    });

    this.settleWatches((w) => {
      if (frame < w.fromFrame) return undefined;

      const live = perRow[w.troupe.index];
      const done = live === 0 || arrivedPerRow[w.troupe.index] >= w.frac * live;

      return done ? w.event : undefined;
    });
  }

  private checkTimeouts(): void {
    this.settleWatches((w) => (this.nowMs > w.deadline ? 'timeout' : undefined));
  }

  /** Ends the watches `outcome` names an event for, then emits them: listeners may start new watches. */
  private settleWatches(outcome: (w: Watch) => EngineEvent | undefined): void {
    const ended: [EngineEvent, TroupeRef][] = [];

    this.watches = this.watches.filter((w) => {
      const event = outcome(w);
      if (event) ended.push([event, w.troupe]);

      return !event;
    });

    for (const [event, troupe] of ended) {
      for (const cb of [...this.listeners[event]]) {
        cb(troupe as unknown as TroupeH);
      }
    }
  }

  private figureRef(figure: FigureH): FigureRef {
    const ref = figure as unknown as FigureRef;
    if (ref.destroyed) {
      throw new Error(`figure ${ref.index} was destroyed`);
    }

    return ref;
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
