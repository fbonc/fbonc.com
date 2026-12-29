import type { Vec2 } from '../../core';
import { membershipSource } from '../shaders';
import * as wgsl from '../shaders/layouts';
import { HARD_MAX_PARTICLES, type Particles } from '../state/particles';

export type MemberOp =
  | { kind: 'spawn'; troupe: number; n: number; inView: boolean }
  | { kind: 'transfer' | 'release'; from: number; to: number; n: number };

/** One op per uniform entry, at minUniformBufferOffsetAlignment. */
const OP_STRIDE = 256;
const MAX_BLOCKS = HARD_MAX_PARTICLES / 256;

// Values of `Op.mode` in shaders/membership.wgsl.
const MODE = { spawn: 0, transfer: 1, release: 2 };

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

  /** Uploads this frame's ops; encode() then runs them by index, between the assigns around them. */
  prepare(ops: readonly MemberOp[], time: number, seed: number, view: Vec2): void {
    if (ops.length) this.writeOps(ops, time, seed, view);
  }

  /** Runs ops [start, end) of the prepared ones. */
  encode(encoder: GPUCommandEncoder, start: number, end: number): void {
    if (end <= start || this.particles.highWater === 0) return;

    const blocks = Math.ceil(this.particles.highWater / 256);
    const pass = encoder.beginComputePass({ label: 'membership' });

    for (let k = start; k < end; k++) {
      pass.setBindGroup(0, this.bindGroup, [k * OP_STRIDE]);

      pass.setPipeline(this.pipelines.scanLocal);
      pass.dispatchWorkgroups(blocks);

      pass.setPipeline(this.pipelines.scanBlocks);
      pass.dispatchWorkgroups(1);

      pass.setPipeline(this.pipelines.apply);
      pass.dispatchWorkgroups(blocks);
    }

    pass.end();
  }

  destroy(): void {
    this.uniforms.destroy();
    this.blocks.destroy();
    this.prefix.destroy();
  }

  private writeOps(ops: readonly MemberOp[], time: number, seed: number, view: Vec2): void {
    const bytes = ops.length * OP_STRIDE;
    if (bytes > this.staging.byteLength) {
      this.uniforms.destroy();
      this.allocateOps(2 ** Math.ceil(Math.log2(ops.length)));
    }

    const dst = new DataView(this.staging);

    ops.forEach((op, k) => {
      const spawn = op.kind === 'spawn';

      wgsl.writeOp(dst, k * OP_STRIDE, {
        mode: MODE[op.kind],
        fromTroupe: spawn ? 0 : op.from,
        toTroupe: spawn ? op.troupe : op.to,
        n: op.n,
        inView: spawn && op.inView ? 1 : 0,
        hw: this.particles.highWater,
        seed: (seed + k * 0x9e3779b9) >>> 0,
        time,
        view,
      });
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
        { binding: 0, resource: { buffer: this.uniforms, size: wgsl.OP.size } },
        { binding: 1, resource: { buffer: this.particles.motion } },
        { binding: 2, resource: { buffer: this.particles.look } },
        { binding: 3, resource: { buffer: this.particles.ctrl } },
        { binding: 4, resource: { buffer: this.prefix } },
        { binding: 5, resource: { buffer: this.blocks } },
      ],
    });
  }
}
