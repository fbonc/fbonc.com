import * as wgsl from '../shaders/layouts';

/**
 * The block scan in shaders/membership.wgsl handles at most 16384 blocks of 256. At this size the motion
 * buffer is about 100 MB, under WebGPU's default 128 MB storage binding limit.
 */
export const HARD_MAX_PARTICLES = 16384 * 256;

export class Particles {
  /** Passes run over [0, highWater). */
  highWater = 0;

  readonly motion: GPUBuffer;
  readonly look: GPUBuffer;
  readonly ctrl: GPUBuffer;
  readonly targets: GPUBuffer;
  readonly states: GPUBuffer;

  constructor(device: GPUDevice, readonly maxParticles: number) {
    if (maxParticles > HARD_MAX_PARTICLES) {
      throw new RangeError(`maxParticles ${maxParticles} exceeds ${HARD_MAX_PARTICLES}`);
    }

    // New buffers are zeroed, so every slot starts free.
    const buffer = (label: string, stride: number) => device.createBuffer({
      label,
      size: maxParticles * stride,
      usage: GPUBufferUsage.STORAGE,
    });

    this.motion = buffer('motion', wgsl.MOTION.size);
    this.look = buffer('look', wgsl.LOOK.size);
    this.ctrl = buffer('ctrl', wgsl.CTRL.size);
    this.targets = buffer('targets', wgsl.TARGET.size);
    this.states = buffer('states', 8);
  }

  destroy(): void {
    this.motion.destroy();
    this.look.destroy();
    this.ctrl.destroy();
    this.targets.destroy();
    this.states.destroy();
  }
}
