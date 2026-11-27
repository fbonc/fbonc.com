// Membership ops: spawning dormant particles and moving members between slots.
// Selection happens on the GPU from live state; the CPU only knows counts.

import commonWgsl from './common.wgsl?raw';
import membershipWgsl from './membership.wgsl?raw';
import type { Pool } from './pool';

export type Origin =
  | { kind: 'rect'; x: number; y: number; w: number; h: number }
  | { kind: 'disc'; cx: number; cy: number; r: number };

export type MemberOp =
  | { kind: 'spawn'; slot: number; n: number; origin: Origin; behavior: number }
  | { kind: 'transfer'; from: number; to: number; n: number; behavior: number };

const OP_STRIDE = 256;   // minUniformBufferOffsetAlignment
const MAX_BLOCKS = 1024;

export class Membership {
  private pipelines: { scanLocal: GPUComputePipeline; scanBlocks: GPUComputePipeline; apply: GPUComputePipeline };
  private layout: GPUBindGroupLayout;
  private uniforms: GPUBuffer;
  private staging: ArrayBuffer;
  private blocks: GPUBuffer;
  private prefix?: GPUBuffer;
  private bindGroup?: GPUBindGroup;
  private boundVersion = -1;

  constructor(private device: GPUDevice, private pool: Pool) {
    const storage = (binding: number): GPUBindGroupLayoutEntry =>
      ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } });
    this.layout = device.createBindGroupLayout({
      label: 'membership',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
        storage(1), storage(2), storage(3), storage(4), storage(5),
      ],
    });
    const module = device.createShaderModule({ label: 'membership', code: commonWgsl + membershipWgsl });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.layout] });
    const make = (entryPoint: string) =>
      device.createComputePipeline({ label: `membership ${entryPoint}`, layout, compute: { module, entryPoint } });
    this.pipelines = { scanLocal: make('scan_local'), scanBlocks: make('scan_blocks'), apply: make('apply') };

    this.staging = new ArrayBuffer(16 * OP_STRIDE);
    this.uniforms = this.createUniforms(this.staging.byteLength);
    this.blocks = device.createBuffer({ label: 'membership blocks', size: (MAX_BLOCKS + 1) * 4, usage: GPUBufferUsage.STORAGE });
  }

  encode(encoder: GPUCommandEncoder, ops: readonly MemberOp[], time: number, seed: number): void {
    if (!ops.length || this.pool.highWater === 0) return;
    this.writeOps(ops, time, seed);
    const bindGroup = this.bind();
    const blocks = Math.ceil(this.pool.highWater / 256);

    const pass = encoder.beginComputePass({ label: 'membership' });
    ops.forEach((_, k) => {
      pass.setBindGroup(0, bindGroup, [k * OP_STRIDE]);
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
    this.prefix?.destroy();
  }

  private writeOps(ops: readonly MemberOp[], time: number, seed: number): void {
    const bytes = ops.length * OP_STRIDE;
    if (bytes > this.staging.byteLength) {
      this.staging = new ArrayBuffer(2 ** Math.ceil(Math.log2(bytes)));
      this.uniforms.destroy();
      this.uniforms = this.createUniforms(this.staging.byteLength);
      this.boundVersion = -1;
    }
    const u32 = new Uint32Array(this.staging);
    const f32 = new Float32Array(this.staging);
    ops.forEach((op, k) => {
      const w = (k * OP_STRIDE) / 4;
      u32[w + 0] = op.kind === 'spawn' ? 0 : 1;
      u32[w + 1] = op.kind === 'spawn' ? 0 : op.from;
      u32[w + 2] = op.kind === 'spawn' ? op.slot : op.to;
      u32[w + 3] = op.n;
      u32[w + 5] = this.pool.highWater;
      u32[w + 6] = (seed + k * 0x9e3779b9) >>> 0;
      f32[w + 7] = time;
      u32[w + 8] = op.behavior;
      if (op.kind === 'spawn') {
        const o = op.origin;
        u32[w + 4] = o.kind === 'rect' ? 0 : 1;
        f32.set(o.kind === 'rect' ? [o.x, o.y, o.w, o.h] : [o.cx, o.cy, o.r, 0], w + 12);
      }
    });
    this.device.queue.writeBuffer(this.uniforms, 0, this.staging, 0, bytes);
  }

  private bind(): GPUBindGroup {
    if (this.bindGroup && this.boundVersion === this.pool.version) return this.bindGroup;
    this.prefix?.destroy();
    this.prefix = this.device.createBuffer({ label: 'membership prefix', size: this.pool.capacity * 4, usage: GPUBufferUsage.STORAGE });
    this.bindGroup = this.device.createBindGroup({
      label: 'membership',
      layout: this.layout,
      entries: [
        { binding: 0, resource: { buffer: this.uniforms, size: 64 } },
        { binding: 1, resource: { buffer: this.pool.motion } },
        { binding: 2, resource: { buffer: this.pool.look } },
        { binding: 3, resource: { buffer: this.pool.ctrl } },
        { binding: 4, resource: { buffer: this.prefix } },
        { binding: 5, resource: { buffer: this.blocks } },
      ],
    });
    this.boundVersion = this.pool.version;
    return this.bindGroup;
  }

  private createUniforms(size: number): GPUBuffer {
    return this.device.createBuffer({ label: 'membership ops', size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }
}
