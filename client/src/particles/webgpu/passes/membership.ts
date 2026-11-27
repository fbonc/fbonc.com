// Membership pass: spawns dormant particles into a troupe, and moves members between troupes
// (including to TROUPE_RETIRE, which fades them out to dormant).
//
// Which particles is decided on the GPU from live state; the CPU only knows counts.

import { membershipSource } from '../shaders';
import type { Particles } from '../state/particles';

export type Origin =
  | { kind: 'rect'; x: number; y: number; w: number; h: number }
  | { kind: 'disc'; cx: number; cy: number; r: number };

export type MemberOp =
  | { kind: 'spawn'; troupe: number; n: number; origin: Origin; behavior: number }
  | { kind: 'transfer'; from: number; to: number; n: number; behavior: number };

/** One op per uniform entry, at minUniformBufferOffsetAlignment. */
const OP_STRIDE = 256;
const OP_SIZE = 64;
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
  private bindGroup?: GPUBindGroup;
  private boundVersion = -1;

  private uniforms: GPUBuffer;
  private staging: ArrayBuffer;
  private blocks: GPUBuffer;
  private prefix?: GPUBuffer;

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

    this.staging = new ArrayBuffer(16 * OP_STRIDE);
    this.uniforms = this.createUniforms(this.staging.byteLength);
    this.blocks = device.createBuffer({
      label: 'membership blocks',
      size: (MAX_BLOCKS + 1) * 4,
      usage: GPUBufferUsage.STORAGE,
    });
  }

  encode(encoder: GPUCommandEncoder, ops: readonly MemberOp[], time: number, seed: number): void {
    if (!ops.length || this.particles.highWater === 0) return;

    this.writeOps(ops, time, seed);

    const bindGroup = this.bind();
    const blocks = Math.ceil(this.particles.highWater / 256);
    const pass = encoder.beginComputePass({ label: 'membership' });

    // Each op: ordered scan of its selection, then apply by rank.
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

  /** Writes every op into its uniform entry, laid out as `Op` in shaders/membership.wgsl. */
  private writeOps(ops: readonly MemberOp[], time: number, seed: number): void {
    const bytes = ops.length * OP_STRIDE;
    if (bytes > this.staging.byteLength) {
      this.growUniforms(bytes);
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
      u32[w + 8] = op.behavior;

      if (spawn) {
        const o = op.origin;
        u32[w + 4] = o.kind === 'rect' ? ORIGIN_RECT : ORIGIN_DISC;
        f32.set(o.kind === 'rect' ? [o.x, o.y, o.w, o.h] : [o.cx, o.cy, o.r, 0], w + 12);  // geo
      }
    });

    this.device.queue.writeBuffer(this.uniforms, 0, this.staging, 0, bytes);
  }

  private growUniforms(bytes: number): void {
    this.staging = new ArrayBuffer(2 ** Math.ceil(Math.log2(bytes)));
    this.uniforms.destroy();
    this.uniforms = this.createUniforms(this.staging.byteLength);
    this.boundVersion = -1;
  }

  private bind(): GPUBindGroup {
    if (this.bindGroup && this.boundVersion === this.particles.version) {
      return this.bindGroup;
    }

    // The prefix buffer tracks particle capacity.
    this.prefix?.destroy();
    this.prefix = this.device.createBuffer({
      label: 'membership prefix',
      size: this.particles.capacity * 4,
      usage: GPUBufferUsage.STORAGE,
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
    this.boundVersion = this.particles.version;

    return this.bindGroup;
  }

  private createUniforms(size: number): GPUBuffer {
    return this.device.createBuffer({
      label: 'membership ops',
      size,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }
}
