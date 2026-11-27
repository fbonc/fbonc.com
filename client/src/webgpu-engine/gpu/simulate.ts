// The simulate pass: an uber-shader built from every registered behavior.
// Rebuilding is async; the previous pipeline keeps running until the new one is ready.

import { BehaviorRegistry, behaviorLibWgsl, generateBehaviors, type BehaviorEntry } from './behaviors';
import commonWgsl from './common.wgsl?raw';
import type { Pool } from './pool';
import simulateWgsl from './simulate.wgsl?raw';
import type { Slots } from './slots';

export const STEP = 1 / 120;

export type SimulateFrame = { time: number; steps: number; seed: number };

const APPEAR_TAU = 0.15;
const RETIRE_TAU = 0.12;

export class Simulate {
  private pipeline?: GPUComputePipeline;
  private bindLayout: GPUBindGroupLayout;
  private pipelineLayout: GPUPipelineLayout;
  private frameBuf: GPUBuffer;
  private frameData = new ArrayBuffer(32);
  private bindGroup?: GPUBindGroup;
  private boundVersion = -1;
  private buildTicket = 0;

  constructor(
    private device: GPUDevice,
    private pool: Pool,
    private slots: Slots,
    private registry: BehaviorRegistry,
    private onBehaviorError: (id: string, message: string) => void,
  ) {
    const storage = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry =>
      ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type } });
    this.bindLayout = device.createBindGroupLayout({
      label: 'simulate',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        storage(1, 'storage'), storage(2, 'storage'), storage(3, 'storage'),
        storage(4, 'read-only-storage'),
      ],
    });
    this.pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [this.bindLayout] });
    this.frameBuf = device.createBuffer({ label: 'simulate frame', size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  /**
   * Compiles the uber-shader from the registry. A behavior that fails to compile is marked with
   * its error, reported, and left out, so troupes using it fall back to drag.
   */
  async rebuild(): Promise<void> {
    const ticket = ++this.buildTicket;
    const all = this.registry.all();
    for (const e of all) e.error = undefined;

    let module = await this.compile(all);
    if (module instanceof Array) {
      // Isolate the culprits: each custom behavior alone with the built-ins.
      const builtins = all.filter((e) => e.builtin);
      for (const e of all.filter((e) => !e.builtin)) {
        const alone = await this.compile([...builtins, e]);
        if (alone instanceof Array) e.error = alone.join('\n');
      }
      module = await this.compile(all.filter((e) => !e.error));
      if (module instanceof Array) throw new Error(`simulate shader failed to compile:\n${module.join('\n')}`);
    }

    const pipeline = await this.device.createComputePipelineAsync({
      label: 'simulate',
      layout: this.pipelineLayout,
      compute: { module, entryPoint: 'main' },
    });
    if (ticket !== this.buildTicket) return;   // a newer build superseded this one
    this.pipeline = pipeline;
    for (const e of all) if (e.error) this.onBehaviorError(e.id, e.error);
  }

  encode(encoder: GPUCommandEncoder, frame: SimulateFrame): void {
    if (!this.pipeline || frame.steps === 0 || this.pool.highWater === 0) return;
    const f32 = new Float32Array(this.frameData);
    const u32 = new Uint32Array(this.frameData);
    f32[0] = frame.time;
    f32[1] = STEP;
    u32[2] = frame.steps;
    u32[3] = this.pool.highWater;
    u32[4] = frame.seed;
    f32[5] = APPEAR_TAU;
    f32[6] = RETIRE_TAU;
    this.device.queue.writeBuffer(this.frameBuf, 0, this.frameData);

    const pass = encoder.beginComputePass({ label: 'simulate' });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bind());
    pass.dispatchWorkgroups(Math.ceil(this.pool.highWater / 256));
    pass.end();
  }

  destroy(): void {
    this.frameBuf.destroy();
  }

  /** The shader module, or its error messages. */
  private async compile(entries: readonly BehaviorEntry[]): Promise<GPUShaderModule | string[]> {
    const code = [commonWgsl, behaviorLibWgsl, generateBehaviors(entries), simulateWgsl].join('\n');
    this.device.pushErrorScope('validation');
    const module = this.device.createShaderModule({ label: 'simulate', code });
    const info = await module.getCompilationInfo();
    await this.device.popErrorScope();
    const errors = info.messages
      .filter((m) => m.type === 'error')
      .map((m) => `${m.lineNum}:${m.linePos} ${m.message}`);
    return errors.length ? errors : module;
  }

  private bind(): GPUBindGroup {
    if (this.bindGroup && this.boundVersion === this.pool.version) return this.bindGroup;
    this.bindGroup = this.device.createBindGroup({
      label: 'simulate',
      layout: this.bindLayout,
      entries: [
        { binding: 0, resource: { buffer: this.frameBuf } },
        { binding: 1, resource: { buffer: this.pool.motion } },
        { binding: 2, resource: { buffer: this.pool.look } },
        { binding: 3, resource: { buffer: this.pool.ctrl } },
        { binding: 4, resource: { buffer: this.slots.buffer } },
      ],
    });
    this.boundVersion = this.pool.version;
    return this.bindGroup;
  }
}
