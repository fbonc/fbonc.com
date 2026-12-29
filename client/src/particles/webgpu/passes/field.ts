import { fieldSource } from '../shaders';
import * as wgsl from '../shaders/layouts';

/** CSS px per cell; coupling reaches about two cells. */
export const FIELD_CELL = 22;

const MAX_DIMS: [number, number] = [256, 160];

/** Blurs the phase sums the simulate pass adds into the field its next frame reads (see shaders/field.wgsl). */
export class FieldPass {
  readonly sums: GPUBuffer;
  readonly field: GPUBuffer;

  private pipeline: GPUComputePipeline;
  private bindGroup: GPUBindGroup;
  private uniforms: GPUBuffer;
  private data = new DataView(new ArrayBuffer(wgsl.FIELD_GRID.size));

  dims: [number, number] = [1, 1];

  constructor(private device: GPUDevice) {
    const cells = MAX_DIMS[0] * MAX_DIMS[1];
    const buffer = (label: string, size: number) =>
      device.createBuffer({ label, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });

    this.sums = buffer('field sums', cells * 12);
    this.field = buffer('field', cells * 16);
    this.uniforms = device.createBuffer({
      label: 'field grid',
      size: wgsl.FIELD_GRID.size,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const module = device.createShaderModule({ label: 'field', code: fieldSource });
    this.pipeline = device.createComputePipeline({ label: 'field blur', layout: 'auto', compute: { module, entryPoint: 'blur' } });
    this.bindGroup = device.createBindGroup({
      label: 'field',
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniforms } },
        { binding: 1, resource: { buffer: this.sums } },
        { binding: 2, resource: { buffer: this.field } },
      ],
    });
  }

  /** Sizes the grid to cover the view. */
  setView([width, height]: [number, number]): void {
    this.dims = [
      Math.min(MAX_DIMS[0], Math.max(1, Math.ceil(width / FIELD_CELL))),
      Math.min(MAX_DIMS[1], Math.max(1, Math.ceil(height / FIELD_CELL))),
    ];
  }

  get cell(): number {
    return FIELD_CELL;
  }

  encode(encoder: GPUCommandEncoder): void {
    wgsl.writeFieldGrid(this.data, 0, { dims: this.dims });
    this.device.queue.writeBuffer(this.uniforms, 0, this.data);

    const pass = encoder.beginComputePass({ label: 'field' });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.dispatchWorkgroups(Math.ceil(this.dims[0] / 16), Math.ceil(this.dims[1] / 16));
    pass.end();

    encoder.clearBuffer(this.sums);
  }

  destroy(): void {
    this.sums.destroy();
    this.field.destroy();
    this.uniforms.destroy();
  }
}
