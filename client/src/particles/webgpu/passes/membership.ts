import { membershipSource } from '../shaders';
import type { Particles } from '../state/particles';

export type Origin =
  | { kind: 'rect'; x: number; y: number; w: number; h: number }
  | { kind: 'disc'; cx: number; cy: number; r: number };

export type MemberOp =
  | { kind: 'spawn'; troupe: number; n: number; origin: Origin }
  | { kind: 'transfer'; from: number; to: number; n: number };

/** One op per uniform entry, at minUniformBufferOffsetAlignment. */
const OP_STRIDE = 256;
const OP_SIZE = 48;
const MAX_BLOCKS = 1024;

// Values of `Op.mode` and `Op.origin` in shaders/membership.wgsl.
const MODE_SPAWN = 0;
const MODE_TRANSFER = 1;
const ORIGIN_RECT = 0;
const ORIGIN_DISC = 1;

type Pipelines = {
  scanLocal: GPUComputePipeline;
  scanBlocks: GPUComputePipeline;
  apply: GPUComputePipeline;
};

export class MembershipPass {
  private pipelines: Pipelines;
  private layout: GPUBindGroupLayout;
  private bindGroup!: GPUBindGroup;

  private uniforms!: GPUBuffer;
  private staging!: ArrayBuffer;
  private blocks: GPUBuffer;
  private prefix: GPUBuffer;

  constructor(private device: GPUDevice, private particles: Particles) {
    const storage = (binding: number): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: GPUShaderStage.COMPUTE,
      buffer: { type: 'storage' },
    });

    this.layout = device.createBindGroupLayout({
      label: 'membership',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
        storage(1),  // motion
        storage(2),  // look
        storage(3),  // ctrl
        storage(4),  // prefix
        storage(5),  // blocks
      ],
    });

    const module = device.createShaderModule({ label: 'membership', code: membershipSource });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.layout] });
    const make = (entryPoint: string) => device.createComputePipeline({
      label: `membership ${entryPoint}`,
      layout,
      compute: { module, entryPoint },
    });

    this.pipelines = {
      scanLocal: make('scan_local'),
      scanBlocks: make('scan_blocks'),
      apply: make('apply'),
    };

    this.blocks = device.createBuffer({
      label: 'membership blocks',
      size: MAX_BLOCKS * 4,
      usage: GPUBufferUsage.STORAGE,
    });
    this.prefix = device.createBuffer({
      label: 'membership prefix',
      size: particles.maxParticles * 4,
      usage: GPUBufferUsage.STORAGE,
    });

    this.allocateOps(16);
  }

  encode(encoder: GPUCommandEncoder, ops: readonly MemberOp[], time: number, seed: number): void {
    if (!ops.length || this.particles.highWater === 0) return;

    this.writeOps(ops, time, seed);

    const blocks = Math.ceil(this.particles.highWater / 256);
    const pass = encoder.beginComputePass({ label: 'membership' });

    ops.forEach((_, k) => {
      pass.setBindGroup(0, this.bindGroup, [k * OP_STRIDE]);

      pass.setPipeline(this.pipelines.scanLocal);
      pass.dispatchWorkgroups(blocks);

      pass.setPipeline(this.pipelines.scanBlocks);
      pass.dispatchWorkgroups(1);

      pass.setPipeline(this.pipelines.apply);
      pass.dispatchWorkgroups(blocks);
    });

    pass.end();
  }

  destroy(): void {
    this.uniforms.destroy();
    this.blocks.destroy();
    this.prefix.destroy();
  }

  /** Laid out as `Op` in shaders/membership.wgsl. */
  private writeOps(ops: readonly MemberOp[], time: number, seed: number): void {
    const bytes = ops.length * OP_STRIDE;
    if (bytes > this.staging.byteLength) {
      this.uniforms.destroy();
      this.allocateOps(2 ** Math.ceil(Math.log2(ops.length)));
    }

    const u32 = new Uint32Array(this.staging);
    const f32 = new Float32Array(this.staging);

    ops.forEach((op, k) => {
      const w = (k * OP_STRIDE) / 4;
      const spawn = op.kind === 'spawn';

      u32[w + 0] = spawn ? MODE_SPAWN : MODE_TRANSFER;
      u32[w + 1] = spawn ? 0 : op.from;                 // fromTroupe
      u32[w + 2] = spawn ? op.troupe : op.to;           // toTroupe
      u32[w + 3] = op.n;
      u32[w + 5] = this.particles.highWater;
      u32[w + 6] = (seed + k * 0x9e3779b9) >>> 0;
      f32[w + 7] = time;

      if (spawn) {
        const o = op.origin;
        u32[w + 4] = o.kind === 'rect' ? ORIGIN_RECT : ORIGIN_DISC;
        f32.set(o.kind === 'rect' ? [o.x, o.y, o.w, o.h] : [o.cx, o.cy, o.r, 0], w + 8);  // geo
      }
    });

    this.device.queue.writeBuffer(this.uniforms, 0, this.staging, 0, bytes);
  }

  /** Room for `count` ops; the bind group points at the op buffer, so it is rebuilt too. */
  private allocateOps(count: number): void {
    this.staging = new ArrayBuffer(count * OP_STRIDE);
    this.uniforms = this.device.createBuffer({
      label: 'membership ops',
      size: this.staging.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.bindGroup = this.device.createBindGroup({
      label: 'membership',
      layout: this.layout,
      entries: [
        { binding: 0, resource: { buffer: this.uniforms, size: OP_SIZE } },
        { binding: 1, resource: { buffer: this.particles.motion } },
        { binding: 2, resource: { buffer: this.particles.look } },
        { binding: 3, resource: { buffer: this.particles.ctrl } },
        { binding: 4, resource: { buffer: this.prefix } },
        { binding: 5, resource: { buffer: this.blocks } },
      ],
    });
  }
}
