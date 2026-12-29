import type { Vec2 } from '../../core';
import { assignSource } from '../shaders';
import * as wgsl from '../shaders/layouts';
import type { Particles } from '../state/particles';
import type { Curve } from '../engine/sampling';

export type AssignJob = {
  troupe: number;
  /** The troupe's members, as the CPU counts them. */
  n: number;
  curve: Curve;
  /** n `Target`s, sorted by curve key. */
  targets: ArrayBuffer;
};

/** One uniform entry per dispatch group, at minUniformBufferOffsetAlignment. */
const JOB_STRIDE = 256;

/** 24-bit keys, 4 bits a pass. Matches shaders/assign.wgsl. */
const SORT_PASSES = 6;

/** The gather round's entry plus one per sort pass. */
const ENTRIES_PER_JOB = 1 + SORT_PASSES;

const DIGITS = 16;

// Values of `Job.round` and `Job.curve` in shaders/assign.wgsl.
const ROUND = { gather: 0, sort: 1 };
const CURVE = { hilbert: 0, morton: 1 };

type Pipelines = {
  scanLocal: GPUComputePipeline;
  scanBlocks: GPUComputePipeline;
  gather: GPUComputePipeline;
  countDigits: GPUComputePipeline;
  scatter: GPUComputePipeline;
  match: GPUComputePipeline;
};

/** Matches each troupe member to a target: sorts the members along the curve and hands out targets in that order. */
export class AssignPass {
  private pipelines: Pipelines;
  private layout: GPUBindGroupLayout;
  private bindGroup?: GPUBindGroup;

  private uniforms?: GPUBuffer;
  private staging = new ArrayBuffer(0);
  private prefix: GPUBuffer;
  private blocks: GPUBuffer;
  private pairsA: GPUBuffer;
  private pairsB: GPUBuffer;
  private assigned?: GPUBuffer;

  private jobs: AssignJob[] = [];

  constructor(private device: GPUDevice, private particles: Particles) {
    const storage = (binding: number, type: GPUBufferBindingType = 'storage'): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: GPUShaderStage.COMPUTE,
      buffer: { type },
    });

    this.layout = device.createBindGroupLayout({
      label: 'assign',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
        storage(1),                       // ctrl
        storage(2, 'read-only-storage'),  // motion
        storage(3),                       // prefix
        storage(4),                       // blocks
        storage(5),                       // pairs A
        storage(6),                       // pairs B
        storage(7, 'read-only-storage'),  // the sorted targets
        storage(8),                       // targets
      ],
    });

    const module = device.createShaderModule({ label: 'assign', code: assignSource });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.layout] });
    const make = (entryPoint: string) => device.createComputePipeline({
      label: `assign ${entryPoint}`,
      layout,
      compute: { module, entryPoint },
    });

    this.pipelines = {
      scanLocal: make('scan_local'),
      scanBlocks: make('scan_blocks'),
      gather: make('gather'),
      countDigits: make('count_digits'),
      scatter: make('scatter'),
      match: make('match_targets'),
    };

    const buffer = (label: string, size: number) =>
      device.createBuffer({ label: `assign ${label}`, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });

    const max = particles.maxParticles;
    this.prefix = buffer('prefix', max * 4);
    this.blocks = buffer('blocks', Math.ceil(max / 256) * 4);
    this.pairsA = buffer('pairs A', max * 8);
    this.pairsB = buffer('pairs B', max * 8);
  }

  /** Uploads this frame's jobs; encode() then runs them by index, between the membership ops around them. */
  prepare(jobs: AssignJob[], view: Vec2): void {
    this.jobs = jobs;
    if (!jobs.length) return;

    this.writeUniforms(jobs, view);
    this.writeTargets(jobs);
  }

  encode(encoder: GPUCommandEncoder, index: number): void {
    const job = this.jobs[index];
    if (!job || job.n === 0 || !this.bindGroup) return;

    const entry = (k: number) => [(index * ENTRIES_PER_JOB + k) * JOB_STRIDE];
    const memberBlocks = Math.ceil(this.particles.highWater / 256);
    const sortBlocks = Math.ceil(job.n / 256);
    const digitBlocks = Math.ceil((DIGITS * sortBlocks) / 256);

    // Zeroed pairs are empty: match_targets skips them.
    encoder.clearBuffer(this.pairsA, 0, job.n * 8);

    const pass = encoder.beginComputePass({ label: 'assign' });

    pass.setBindGroup(0, this.bindGroup, entry(0));
    pass.setPipeline(this.pipelines.scanLocal);
    pass.dispatchWorkgroups(memberBlocks);
    pass.setPipeline(this.pipelines.scanBlocks);
    pass.dispatchWorkgroups(1);
    pass.setPipeline(this.pipelines.gather);
    pass.dispatchWorkgroups(memberBlocks);

    for (let p = 0; p < SORT_PASSES; p++) {
      pass.setBindGroup(0, this.bindGroup, entry(1 + p));
      pass.setPipeline(this.pipelines.countDigits);
      pass.dispatchWorkgroups(sortBlocks);
      pass.setPipeline(this.pipelines.scanLocal);
      pass.dispatchWorkgroups(digitBlocks);
      pass.setPipeline(this.pipelines.scanBlocks);
      pass.dispatchWorkgroups(1);
      pass.setPipeline(this.pipelines.scatter);
      pass.dispatchWorkgroups(sortBlocks);
    }

    // An even number of passes leaves the sorted pairs back in A.
    pass.setBindGroup(0, this.bindGroup, entry(0));
    pass.setPipeline(this.pipelines.match);
    pass.dispatchWorkgroups(sortBlocks);

    pass.end();
  }

  destroy(): void {
    this.uniforms?.destroy();
    this.assigned?.destroy();
    this.prefix.destroy();
    this.blocks.destroy();
    this.pairsA.destroy();
    this.pairsB.destroy();
  }

  private writeUniforms(jobs: AssignJob[], view: Vec2): void {
    const bytes = jobs.length * ENTRIES_PER_JOB * JOB_STRIDE;
    let rebind = false;

    if (bytes > this.staging.byteLength) {
      this.uniforms?.destroy();
      this.staging = new ArrayBuffer(2 ** Math.ceil(Math.log2(bytes)));
      this.uniforms = this.device.createBuffer({
        label: 'assign jobs',
        size: this.staging.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      rebind = true;
    }

    const dst = new DataView(this.staging);
    let targetBase = 0;

    jobs.forEach((job, index) => {
      for (let k = 0; k < ENTRIES_PER_JOB; k++) {
        wgsl.writeJob(dst, (index * ENTRIES_PER_JOB + k) * JOB_STRIDE, {
          round: k === 0 ? ROUND.gather : ROUND.sort,
          troupe: job.troupe,
          n: job.n,
          hw: this.particles.highWater,
          shift: k === 0 ? 0 : (k - 1) * 4,
          source: k === 0 ? 0 : (k - 1) % 2,
          curve: CURVE[job.curve],
          targetBase,
          view,
        });
      }

      targetBase += job.n;
    });

    this.device.queue.writeBuffer(this.uniforms!, 0, this.staging, 0, bytes);
    if (rebind) this.bindGroup = undefined;
  }

  /** Every job's targets go in one buffer; each job's match reads from its own offset. */
  private writeTargets(jobs: AssignJob[]): void {
    const total = jobs.reduce((sum, j) => sum + j.n * wgsl.TARGET.size, 0);

    if (!this.assigned || this.assigned.size < total) {
      this.assigned?.destroy();
      this.assigned = this.device.createBuffer({
        label: 'assign targets',
        size: Math.max(2 ** Math.ceil(Math.log2(total)), wgsl.TARGET.size * 256),
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.bindGroup = undefined;
    }

    let offset = 0;
    for (const job of jobs) {
      this.device.queue.writeBuffer(this.assigned, offset, job.targets, 0, job.n * wgsl.TARGET.size);
      offset += job.n * wgsl.TARGET.size;
    }

    this.bindGroup ??= this.device.createBindGroup({
      label: 'assign',
      layout: this.layout,
      entries: [
        { binding: 0, resource: { buffer: this.uniforms!, size: wgsl.JOB.size } },
        { binding: 1, resource: { buffer: this.particles.ctrl } },
        { binding: 2, resource: { buffer: this.particles.motion } },
        { binding: 3, resource: { buffer: this.prefix } },
        { binding: 4, resource: { buffer: this.blocks } },
        { binding: 5, resource: { buffer: this.pairsA } },
        { binding: 6, resource: { buffer: this.pairsB } },
        { binding: 7, resource: { buffer: this.assigned } },
        { binding: 8, resource: { buffer: this.particles.targets } },
      ],
    });
  }
}
