import { simulateSource } from '../shaders';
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
  private frameData = new ArrayBuffer(48);

  constructor(
    private device: GPUDevice,
    private particles: Particles,
    troupeTable: TroupeTable,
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
      ],
    });
    this.pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindLayout] });

    this.frameBuf = device.createBuffer({
      label: 'simulate frame',
      size: 48,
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
    f32[6] = LEAVE_TIMEOUT;
    f32[7] = LEAVE_FADE;
    f32[8] = frame.view[0];
    f32[9] = frame.view[1];
    this.device.queue.writeBuffer(this.frameBuf, 0, this.frameData);

    const pass = encoder.beginComputePass({ label: 'simulate' });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.dispatchWorkgroups(Math.ceil(this.particles.highWater / 256));
    pass.end();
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
