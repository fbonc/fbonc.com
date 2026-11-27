// Simulate pass: moves every live particle by its troupe's behavior.
//
// The shader is an uber-shader built from every registered behavior. Rebuilding is async;
// the previous pipeline keeps running until the new one is ready.

import { BehaviorRegistry, generateBehaviors, type BehaviorEntry } from '../behaviors';
import { simulateSource } from '../shaders';
import type { Particles } from '../state/particles';
import type { Troupes } from '../state/troupes';

export type SimulateFrame = {
  /** Sim seconds at this frame's first substep. */
  time: number;
  dt: number;
  steps: number;
  seed: number;
};

const APPEAR_TAU = 0.15;
const RETIRE_TAU = 0.12;

type CompileResult = { module: GPUShaderModule; errors?: never } | { module?: never; errors: string[] };

export class SimulatePass {
  private pipeline?: GPUComputePipeline;
  private bindLayout: GPUBindGroupLayout;
  private pipelineLayout: GPUPipelineLayout;
  private bindGroup?: GPUBindGroup;
  private boundVersion = -1;
  private buildTicket = 0;

  private frameBuf: GPUBuffer;
  private frameData = new ArrayBuffer(32);

  constructor(
    private device: GPUDevice,
    private particles: Particles,
    private troupes: Troupes,
    private registry: BehaviorRegistry,
    private onBehaviorError: (id: string, message: string) => void,
  ) {
    const storage = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: GPUShaderStage.COMPUTE,
      buffer: { type },
    });

    this.bindLayout = device.createBindGroupLayout({
      label: 'simulate',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        storage(1, 'storage'),            // motion
        storage(2, 'storage'),            // look
        storage(3, 'storage'),            // ctrl
        storage(4, 'read-only-storage'),  // troupes
      ],
    });
    this.pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [this.bindLayout] });

    this.frameBuf = device.createBuffer({
      label: 'simulate frame',
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  /**
   * Compiles the uber-shader from the registry. A behavior that fails to compile is marked with
   * its error, reported, and left out, so troupes using it fall back to drag.
   */
  async rebuild(): Promise<void> {
    const ticket = ++this.buildTicket;
    const all = this.registry.all();
    for (const e of all) {
      e.error = undefined;
    }

    let result = await this.compile(all);
    if (result.errors) {
      await this.isolateFailures(all);
      result = await this.compile(all.filter((e) => !e.error));
    }
    if (result.errors) {
      throw new Error(`simulate shader failed to compile:\n${result.errors.join('\n')}`);
    }

    const pipeline = await this.device.createComputePipelineAsync({
      label: 'simulate',
      layout: this.pipelineLayout,
      compute: { module: result.module, entryPoint: 'main' },
    });

    // A newer build superseded this one.
    if (ticket !== this.buildTicket) return;

    this.pipeline = pipeline;
    for (const e of all) {
      if (e.error) this.onBehaviorError(e.id, e.error);
    }
  }

  encode(encoder: GPUCommandEncoder, frame: SimulateFrame): void {
    if (!this.pipeline || frame.steps === 0 || this.particles.highWater === 0) return;

    // Matches `Frame` in shaders/simulate.wgsl.
    const f32 = new Float32Array(this.frameData);
    const u32 = new Uint32Array(this.frameData);
    f32[0] = frame.time;
    f32[1] = frame.dt;
    u32[2] = frame.steps;
    u32[3] = this.particles.highWater;
    u32[4] = frame.seed;
    f32[5] = APPEAR_TAU;
    f32[6] = RETIRE_TAU;
    this.device.queue.writeBuffer(this.frameBuf, 0, this.frameData);

    const pass = encoder.beginComputePass({ label: 'simulate' });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bind());
    pass.dispatchWorkgroups(Math.ceil(this.particles.highWater / 256));
    pass.end();
  }

  destroy(): void {
    this.frameBuf.destroy();
  }

  /** Compiles each custom behavior alone with the built-ins and marks the ones that fail. */
  private async isolateFailures(all: readonly BehaviorEntry[]): Promise<void> {
    const builtins = all.filter((e) => e.builtin);
    const custom = all.filter((e) => !e.builtin);

    for (const e of custom) {
      const alone = await this.compile([...builtins, e]);
      if (alone.errors) e.error = alone.errors.join('\n');
    }
  }

  private async compile(entries: readonly BehaviorEntry[]): Promise<CompileResult> {
    const code = simulateSource(generateBehaviors(entries));

    this.device.pushErrorScope('validation');
    const module = this.device.createShaderModule({ label: 'simulate', code });
    const info = await module.getCompilationInfo();
    await this.device.popErrorScope();

    const errors = info.messages
      .filter((m) => m.type === 'error')
      .map((m) => `${m.lineNum}:${m.linePos} ${m.message}`);

    return errors.length ? { errors } : { module };
  }

  private bind(): GPUBindGroup {
    if (this.bindGroup && this.boundVersion === this.particles.version) {
      return this.bindGroup;
    }

    this.bindGroup = this.device.createBindGroup({
      label: 'simulate',
      layout: this.bindLayout,
      entries: [
        { binding: 0, resource: { buffer: this.frameBuf } },
        { binding: 1, resource: { buffer: this.particles.motion } },
        { binding: 2, resource: { buffer: this.particles.look } },
        { binding: 3, resource: { buffer: this.particles.ctrl } },
        { binding: 4, resource: { buffer: this.troupes.buffer } },
      ],
    });
    this.boundVersion = this.particles.version;

    return this.bindGroup;
  }
}
