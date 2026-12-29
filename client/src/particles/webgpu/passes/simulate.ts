import { simulateSource } from '../shaders';
import * as wgsl from '../shaders/layouts';
import type { FigureTable } from '../state/figures';
import type { FieldPass } from './field';
import type { Particles } from '../state/particles';
import { LEAVE_FADE, LEAVE_TIMEOUT, type TroupeTable } from '../state/troupeTable';

export type SimulateFrame = {
  /** Sim seconds at this frame's first substep. */
  time: number;
  dt: number;
  steps: number;
  seed: number;

  /** Viewport size, CSS px. */
  view: [number, number];
};

const APPEAR_TAU = 0.15;

export class SimulatePass {
  private pipeline?: GPUComputePipeline;
  private pipelineLayout: GPUPipelineLayout;
  private bindGroup: GPUBindGroup;

  private frameBuf: GPUBuffer;
  private frameData = new DataView(new ArrayBuffer(wgsl.FRAME.size));

  constructor(
    private device: GPUDevice,
    private particles: Particles,
    troupeTable: TroupeTable,
    figures: FigureTable,
    private fieldPass: FieldPass,
    private troupeCounts: GPUBuffer,
  ) {
    const storage = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: GPUShaderStage.COMPUTE,
      buffer: { type },
    });

    const bindLayout = device.createBindGroupLayout({
      label: 'simulate',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        storage(1, 'storage'),            // motion
        storage(2, 'storage'),            // look
        storage(3, 'storage'),            // ctrl
        storage(4, 'read-only-storage'),  // troupes
        storage(5, 'storage'),            // troupe counts
        storage(6, 'storage'),            // targets
        storage(7, 'read-only-storage'),  // figures
        storage(8, 'storage'),            // states
        storage(9, 'storage'),            // field sums
        storage(10, 'read-only-storage'), // field
      ],
    });
    this.pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindLayout] });

    this.frameBuf = device.createBuffer({
      label: 'simulate frame',
      size: wgsl.FRAME.size,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.bindGroup = device.createBindGroup({
      label: 'simulate',
      layout: bindLayout,
      entries: [
        { binding: 0, resource: { buffer: this.frameBuf } },
        { binding: 1, resource: { buffer: particles.motion } },
        { binding: 2, resource: { buffer: particles.look } },
        { binding: 3, resource: { buffer: particles.ctrl } },
        { binding: 4, resource: { buffer: troupeTable.buffer } },
        { binding: 5, resource: { buffer: troupeCounts } },
        { binding: 6, resource: { buffer: particles.targets } },
        { binding: 7, resource: { buffer: figures.buffer } },
        { binding: 8, resource: { buffer: particles.states } },
        { binding: 9, resource: { buffer: fieldPass.sums } },
        { binding: 10, resource: { buffer: fieldPass.field } },
      ],
    });
  }

  async build(): Promise<void> {
    const module = await this.compile();

    this.pipeline = await this.device.createComputePipelineAsync({
      label: 'simulate',
      layout: this.pipelineLayout,
      compute: { module, entryPoint: 'main' },
    });
  }

  /** Returns whether it ran, and so whether the troupe counts are this frame's. */
  encode(encoder: GPUCommandEncoder, frame: SimulateFrame): boolean {
    if (!this.pipeline || frame.steps === 0 || this.particles.highWater === 0) return false;

    wgsl.writeFrame(this.frameData, 0, {
      time: frame.time,
      dt: frame.dt,
      steps: frame.steps,
      hw: this.particles.highWater,
      seed: frame.seed,
      appearTau: APPEAR_TAU,
      leaveTimeout: LEAVE_TIMEOUT,
      leaveFade: LEAVE_FADE,
      view: frame.view,
      fieldDims: this.fieldPass.dims,
      fieldCell: this.fieldPass.cell,
    });
    this.device.queue.writeBuffer(this.frameBuf, 0, this.frameData);

    encoder.clearBuffer(this.troupeCounts);

    const pass = encoder.beginComputePass({ label: 'simulate' });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.dispatchWorkgroups(Math.ceil(this.particles.highWater / 256));
    pass.end();

    this.fieldPass.encode(encoder);

    return true;
  }

  destroy(): void {
    this.frameBuf.destroy();
  }

  /** Throws with the compiler's messages, so a broken shader fails init. */
  private async compile(): Promise<GPUShaderModule> {
    const module = this.device.createShaderModule({ label: 'simulate', code: simulateSource });
    const info = await module.getCompilationInfo();

    const errors = info.messages
      .filter((m) => m.type === 'error')
      .map((m) => `${m.lineNum}:${m.linePos} ${m.message}`);

    if (errors.length) {
      throw new Error(`simulate shader failed to compile:\n${errors.join('\n')}`);
    }

    return module;
  }
}
