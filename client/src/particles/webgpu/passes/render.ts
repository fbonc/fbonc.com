import { renderSource } from '../shaders';
import * as wgsl from '../shaders/layouts';
import type { Particles } from '../state/particles';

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

export class RenderPass {
  private pipeline: GPURenderPipeline;
  private viewBuf: GPUBuffer;
  private viewData = new DataView(new ArrayBuffer(wgsl.VIEW.size));
  private bindGroup: GPUBindGroup;

  constructor(private device: GPUDevice, format: GPUTextureFormat, private particles: Particles) {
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
      size: wgsl.VIEW.size,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.bindGroup = device.createBindGroup({
      label: 'render',
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.viewBuf } },
        { binding: 1, resource: { buffer: particles.motion } },
        { binding: 2, resource: { buffer: particles.look } },
        { binding: 3, resource: { buffer: particles.ctrl } },
      ],
    });
  }

  encode(encoder: GPUCommandEncoder, target: GPUTextureView, view: RenderView): void {
    wgsl.writeView(this.viewData, 0, {
      css: [view.cssWidth, view.cssHeight],
      px: [view.pxWidth, view.pxHeight],
      dpr: view.dpr,
    });
    this.device.queue.writeBuffer(this.viewBuf, 0, this.viewData);

    const pass = encoder.beginRenderPass({
      label: 'render',
      colorAttachments: [{ view: target, clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'store' }],
    });

    if (this.particles.highWater > 0) {
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, this.bindGroup);
      pass.draw(6, this.particles.highWater);
    }

    pass.end();
  }

  destroy(): void {
    this.viewBuf.destroy();
  }
}
