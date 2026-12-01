// Layouts match `Motion`, `Look` and `Ctrl` in shaders/common.wgsl.
export const MOTION_STRIDE = 24;
export const LOOK_STRIDE = 12;
export const CTRL_STRIDE = 8;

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

    this.motion = buffer('motion', MOTION_STRIDE);
    this.look = buffer('look', LOOK_STRIDE);
    this.ctrl = buffer('ctrl', CTRL_STRIDE);
  }

  destroy(): void {
    this.motion.destroy();
    this.look.destroy();
    this.ctrl.destroy();
  }
}
