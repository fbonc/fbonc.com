// The particle buffers: motion, appearance and control, split by who reads them.
// Layouts match `Motion`, `Look` and `Ctrl` in shaders/common.wgsl. Grown by doubling on demand.

export const MOTION_STRIDE = 24;
export const LOOK_STRIDE = 12;
export const CTRL_STRIDE = 16;

/** The block scan in shaders/membership.wgsl handles at most 1024 blocks of 256. */
export const HARD_MAX_PARTICLES = 1024 * 256;

const USAGE = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;

export class Particles {
  capacity: number;

  /** Passes run over [0, highWater). */
  highWater = 0;

  /** Bumped whenever the buffers are replaced, so passes rebuild their bind groups. */
  version = 0;

  motion!: GPUBuffer;
  look!: GPUBuffer;
  ctrl!: GPUBuffer;

  private garbage: GPUBuffer[] = [];

  constructor(private device: GPUDevice, initialCapacity: number, readonly maxParticles: number) {
    if (maxParticles > HARD_MAX_PARTICLES) {
      throw new RangeError(`maxParticles ${maxParticles} exceeds ${HARD_MAX_PARTICLES}`);
    }

    this.capacity = Math.min(Math.max(256, initialCapacity), maxParticles);
    this.allocate(this.capacity);
  }

  /** Ensures room for `count` particles. Growth copies the old contents on the GPU. */
  reserve(count: number, encoder: GPUCommandEncoder): void {
    if (count <= this.capacity) return;
    if (count > this.maxParticles) {
      throw new RangeError(`particles would exceed maxParticles (${this.maxParticles})`);
    }

    let next = this.capacity;
    while (next < count) {
      next *= 2;
    }
    next = Math.min(next, this.maxParticles);

    const old = { motion: this.motion, look: this.look, ctrl: this.ctrl, capacity: this.capacity };
    this.allocate(next);

    encoder.copyBufferToBuffer(old.motion, 0, this.motion, 0, old.capacity * MOTION_STRIDE);
    encoder.copyBufferToBuffer(old.look, 0, this.look, 0, old.capacity * LOOK_STRIDE);
    encoder.copyBufferToBuffer(old.ctrl, 0, this.ctrl, 0, old.capacity * CTRL_STRIDE);

    this.garbage.push(old.motion, old.look, old.ctrl);
    this.capacity = next;
    this.version++;
  }

  /** Destroys replaced buffers. Call after the frame that copied out of them is submitted. */
  collect(): void {
    for (const b of this.garbage) {
      b.destroy();
    }
    this.garbage.length = 0;
  }

  destroy(): void {
    this.collect();
    this.motion.destroy();
    this.look.destroy();
    this.ctrl.destroy();
  }

  private allocate(capacity: number): void {
    // New buffers are zeroed, so every particle starts dormant.
    this.motion = this.device.createBuffer({ label: 'motion', size: capacity * MOTION_STRIDE, usage: USAGE });
    this.look = this.device.createBuffer({ label: 'look', size: capacity * LOOK_STRIDE, usage: USAGE });
    this.ctrl = this.device.createBuffer({ label: 'ctrl', size: capacity * CTRL_STRIDE, usage: USAGE });
  }
}
