import { lloydSource } from '../shaders';
import * as wgsl from '../shaders/layouts';
import type { FigureRecord } from '../state/figures';
import type { Particles } from '../state/particles';

/** Grid cells per target: enough that few targets share a seed cell. */
/** Seconds for targets to cover most of the way (63%) to their centroids: the stipple evens out gradually. */
const RELAX_TAU = 0.7;

const CELLS_PER_TARGET = 12;
const MIN_GRID = 96;
const MAX_GRID = 768;

/** Lloyd steps per assignment; the stipple has settled well before this. */

/** One uniform entry per dispatch group, at minUniformBufferOffsetAlignment. */
const ENTRY_STRIDE = 256;

/** The longest jump flood: log2(MAX_GRID) passes plus one more at offset 1. */
const MAX_FLOOD_PASSES = Math.ceil(Math.log2(MAX_GRID)) + 1;

export type LloydJob = { troupe: number; figure: FigureRecord; members: number };

type DensityGrid = { buffer: GPUBuffer; width: number; height: number; revision: number; members: number };

/** Mean density of a figure's grid, 0 to 1. */
function coverageOf(grid: { density: Float32Array }): number {
  let sum = 0;
  for (let i = 0; i < grid.density.length; i++) sum += grid.density[i];

  return sum / grid.density.length;
}

/** Box-filters a density grid down to `width` × `height`. */
function downsample(src: Float32Array, srcWidth: number, srcHeight: number, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  const sx = srcWidth / width;
  const sy = srcHeight / height;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let count = 0;
      for (let yy = Math.floor(y * sy); yy < Math.max(Math.floor(y * sy) + 1, Math.floor((y + 1) * sy)); yy++) {
        for (let xx = Math.floor(x * sx); xx < Math.max(Math.floor(x * sx) + 1, Math.floor((x + 1) * sx)); xx++) {
          sum += src[Math.min(yy, srcHeight - 1) * srcWidth + Math.min(xx, srcWidth - 1)];
          count++;
        }
      }
      out[y * width + x] = sum / count;
    }
  }

  return out;
}

/** Live stippling: one Lloyd step a frame for each relaxing troupe, moving its targets toward even spacing. */
export class LloydPass {
  private pipelines: { seed: GPUComputePipeline; flood: GPUComputePipeline; accumulate: GPUComputePipeline; move: GPUComputePipeline };
  private layout: GPUBindGroupLayout;

  private uniforms?: GPUBuffer;
  private staging = new ArrayBuffer(0);
  private gridA: GPUBuffer;
  private gridB: GPUBuffer;
  private sums: GPUBuffer;
  private densities = new Map<FigureRecord, DensityGrid>();

  constructor(private device: GPUDevice, private particles: Particles) {
    const storage = (binding: number, type: GPUBufferBindingType = 'storage'): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: GPUShaderStage.COMPUTE,
      buffer: { type },
    });

    this.layout = device.createBindGroupLayout({
      label: 'relax',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
        storage(1, 'read-only-storage'),  // ctrl
        storage(2),                       // targets
        storage(3, 'read-only-storage'),  // density
        storage(4),                       // grid A
        storage(5),                       // grid B
        storage(6),                       // sums
      ],
    });

    const module = device.createShaderModule({ label: 'relax', code: lloydSource });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.layout] });
    const make = (entryPoint: string) => device.createComputePipeline({
      label: `relax ${entryPoint}`,
      layout,
      compute: { module, entryPoint },
    });

    this.pipelines = { seed: make('seed'), flood: make('flood'), accumulate: make('accumulate'), move: make('move_targets') };

    const buffer = (label: string, size: number) =>
      device.createBuffer({ label: `relax ${label}`, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });

    this.gridA = buffer('grid A', MAX_GRID * MAX_GRID * 4);
    this.gridB = buffer('grid B', MAX_GRID * MAX_GRID * 4);
    this.sums = buffer('sums', particles.maxParticles * 12);
  }

  /** One step for each job; `dt` is the frame's time, which sets how far targets move toward their centroids. */
  encode(encoder: GPUCommandEncoder, jobs: LloydJob[], dt: number, time: number): void {
    jobs = jobs.filter((j) => j.figure.grid && j.members > 0);
    if (!jobs.length) return;

    const entriesPerJob = 1 + MAX_FLOOD_PASSES;
    this.ensureUniforms(jobs.length * entriesPerJob * ENTRY_STRIDE);

    const dst = new DataView(this.staging);
    const plans = jobs.map((job, j) => {
      const grid = this.densityFor(job.figure, job.members);
      const steps: number[] = [];
      for (let step = 2 ** Math.floor(Math.log2(Math.max(grid.width, grid.height) / 2)); step >= 1; step /= 2) {
        steps.push(step);
      }
      steps.push(1);

      // Entry 0 is for seeding, accumulating and moving, which read the flood's result.
      const resultSource = steps.length % 2;
      const write = (k: number, step: number, source: number) => wgsl.writeLloyd(dst, (j * entriesPerJob + k) * ENTRY_STRIDE, {
        troupe: job.troupe,
        hw: this.particles.highWater,
        width: grid.width,
        height: grid.height,
        step,
        source,
        halfSize: job.figure.halfSize,
        rate: 1 - Math.exp(-dt / RELAX_TAU),
        time,
      });

      write(0, 0, resultSource);
      steps.forEach((step, k) => write(1 + k, step, k % 2));

      return { grid, steps, bindGroup: this.bindGroup(grid) };
    });

    this.device.queue.writeBuffer(this.uniforms!, 0, this.staging, 0, jobs.length * entriesPerJob * ENTRY_STRIDE);

    const slots = Math.ceil(this.particles.highWater / 256);

    plans.forEach(({ grid, steps, bindGroup }, j) => {
      const entry = (k: number) => [(j * entriesPerJob + k) * ENTRY_STRIDE];
      const tilesX = Math.ceil(grid.width / 16);
      const tilesY = Math.ceil(grid.height / 16);

      encoder.clearBuffer(this.gridA, 0, grid.width * grid.height * 4);

      const pass = encoder.beginComputePass({ label: 'relax' });

      pass.setBindGroup(0, bindGroup, entry(0));
      pass.setPipeline(this.pipelines.seed);
      pass.dispatchWorkgroups(slots);

      pass.setPipeline(this.pipelines.flood);
      steps.forEach((_, k) => {
        pass.setBindGroup(0, bindGroup, entry(1 + k));
        pass.dispatchWorkgroups(tilesX, tilesY);
      });

      pass.setBindGroup(0, bindGroup, entry(0));
      pass.setPipeline(this.pipelines.accumulate);
      pass.dispatchWorkgroups(tilesX, tilesY);
      pass.setPipeline(this.pipelines.move);
      pass.dispatchWorkgroups(slots);

      pass.end();
    });
  }

  /** Drops the GPU copy of a figure's density. */
  forget(figure: FigureRecord): void {
    this.densities.get(figure)?.buffer.destroy();
    this.densities.delete(figure);
  }

  destroy(): void {
    this.uniforms?.destroy();
    this.gridA.destroy();
    this.gridB.destroy();
    this.sums.destroy();
    for (const grid of this.densities.values()) grid.buffer.destroy();
  }

  private ensureUniforms(bytes: number): void {
    if (bytes <= this.staging.byteLength) return;

    this.uniforms?.destroy();
    this.staging = new ArrayBuffer(2 ** Math.ceil(Math.log2(bytes)));
    this.uniforms = this.device.createBuffer({
      label: 'relax steps',
      size: this.staging.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  /** The figure's density at a grid size suited to `members` targets, uploaded once per revision. */
  private densityFor(figure: FigureRecord, members: number): DensityGrid {
    const cached = this.densities.get(figure);
    const src = figure.grid!;
    const aspect = src.width / src.height;
    // The cells that count are the ones with mass: a sparse figure (a thin band, say) needs a finer grid.
    const cells = (members * CELLS_PER_TARGET) / Math.max(coverageOf(src), 0.02);
    const longest = Math.round(Math.min(MAX_GRID, Math.max(MIN_GRID, Math.sqrt(cells * Math.max(aspect, 1 / aspect)))));

    if (cached && cached.revision === figure.revision && Math.abs(cached.members - members) < members * 0.25) {
      return cached;
    }

    const width = aspect >= 1 ? longest : Math.max(1, Math.round(longest * aspect));
    const height = aspect >= 1 ? Math.max(1, Math.round(longest / aspect)) : longest;
    const data = downsample(src.density, src.width, src.height, width, height);

    cached?.buffer.destroy();
    const buffer = this.device.createBuffer({
      label: 'relax density',
      size: data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(buffer, 0, data);

    const grid = { buffer, width, height, revision: figure.revision, members };
    this.densities.set(figure, grid);

    return grid;
  }

  private bindGroup(grid: DensityGrid): GPUBindGroup {
    return this.device.createBindGroup({
      label: 'relax',
      layout: this.layout,
      entries: [
        { binding: 0, resource: { buffer: this.uniforms!, size: wgsl.LLOYD.size } },
        { binding: 1, resource: { buffer: this.particles.ctrl } },
        { binding: 2, resource: { buffer: this.particles.targets } },
        { binding: 3, resource: { buffer: grid.buffer } },
        { binding: 4, resource: { buffer: this.gridA } },
        { binding: 5, resource: { buffer: this.gridB } },
        { binding: 6, resource: { buffer: this.sums } },
      ],
    });
  }
}
