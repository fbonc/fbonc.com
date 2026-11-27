// The render pass: one instanced draw over [0, highWater).

import type { Pool } from './pool';
import { renderSource } from './shaders';

export type RenderView = {
  cssWidth: number;
  cssHeight: number;
  pxWidth: number;
  pxHeight: number;
  dpr: number;
};

const PREMULTIPLIED: GPUBlendComponent = {
  srcFactor: 'one',
  dstFactor: 'one-minus-src-alpha',
  operation: 'add',
};

export class Render {
  private pipeline: GPURenderPipeline;
  private viewBuf: GPUBuffer;
  private bindGroup?: GPUBindGroup;
  private boundVersion = -1;

  constructor(private device: GPUDevice, format: GPUTextureFormat, private pool: Pool) {
    const module = device.createShaderModule({ label: 'render', code: renderSource });

    this.pipeline = device.createRenderPipeline({
      label: 'render',
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: {
        module,
        entryPoint: 'fs',
        targets: [{ format, blend: { color: PREMULTIPLIED, alpha: PREMULTIPLIED } }],
      },
      primitive: { topology: 'triangle-list' },
    });

    this.viewBuf = device.createBuffer({
      label: 'render view',
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  encode(encoder: GPUCommandEncoder, target: GPUTextureView, view: RenderView): void {
    // Matches `View` in shaders/render.wgsl.
    this.device.queue.writeBuffer(this.viewBuf, 0, new Float32Array([
      view.cssWidth, view.cssHeight,
      view.pxWidth, view.pxHeight,
      view.dpr, 0, 0, 0,
    ]));

    const pass = encoder.beginRenderPass({
      label: 'render',
      colorAttachments: [{ view: target, clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'store' }],
    });

    if (this.pool.highWater > 0) {
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, this.bind());
      pass.draw(6, this.pool.highWater);
    }

    pass.end();
  }

  destroy(): void {
    this.viewBuf.destroy();
  }

  private bind(): GPUBindGroup {
    if (this.bindGroup && this.boundVersion === this.pool.version) {
      return this.bindGroup;
    }

    this.bindGroup = this.device.createBindGroup({
      label: 'render',
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.viewBuf } },
        { binding: 1, resource: { buffer: this.pool.motion } },
        { binding: 2, resource: { buffer: this.pool.look } },
        { binding: 3, resource: { buffer: this.pool.ctrl } },
      ],
    });
    this.boundVersion = this.pool.version;

    return this.bindGroup;
  }
}
