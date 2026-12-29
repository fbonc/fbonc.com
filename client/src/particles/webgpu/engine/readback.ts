import { TROUPE_COUNT } from '../state/troupeTable';

/** Staging buffers in flight at once; a frame whose counts find none free skips its readback. */
const RING_SIZE = 3;
const COUNTS_BYTES = 2 * TROUPE_COUNT * 4;

export type TroupeCounts = {
  /** The frame whose simulate pass took these counts. */
  frame: number;

  /** Live particles per troupe row, by the row each particle's ctrl names; leaving ones included. */
  perRow: Uint32Array;

  /** Of those, the ones their behavior last judged arrived. */
  arrivedPerRow: Uint32Array;
};

type StagingBuffer = { buffer: GPUBuffer; inUse: boolean; frame: number };

/** Copies the simulate pass's per-row counts to the CPU, 1–3 frames late, without ever waiting on the GPU. */
export class Readback {
  /** Written by the simulate pass each frame it runs. */
  readonly counts: GPUBuffer;

  private staging: StagingBuffer[];
  private copiedThisFrame?: StagingBuffer;
  private ready: TroupeCounts[] = [];

  constructor(device: GPUDevice) {
    this.counts = device.createBuffer({
      label: 'troupe counts',
      size: COUNTS_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
    });

    this.staging = Array.from({ length: RING_SIZE }, (_, i) => ({
      buffer: device.createBuffer({
        label: `troupe counts staging ${i}`,
        size: COUNTS_BYTES,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      }),
      inUse: false,
      frame: 0,
    }));
  }

  encodeCopy(encoder: GPUCommandEncoder, frame: number): void {
    const free = this.staging.find((s) => !s.inUse);
    if (!free) return;

    encoder.copyBufferToBuffer(this.counts, 0, free.buffer, 0, COUNTS_BYTES);
    free.inUse = true;
    free.frame = frame;
    this.copiedThisFrame = free;
  }

  /** Call after the frame is submitted: a buffer can't be mapped while a pending submit still writes it. */
  startMapping(): void {
    const staging = this.copiedThisFrame;
    if (!staging) return;

    this.copiedThisFrame = undefined;

    staging.buffer.mapAsync(GPUMapMode.READ).then(
      () => {
        const counts = new Uint32Array(staging.buffer.getMappedRange().slice(0));
        this.ready.push({
          frame: staging.frame,
          perRow: counts.subarray(0, TROUPE_COUNT),
          arrivedPerRow: counts.subarray(TROUPE_COUNT),
        });
        staging.buffer.unmap();
        staging.inUse = false;
      },
      // Rejected when the buffer is destroyed or the device is lost; there is nothing left to read.
      () => {},
    );
  }

  /** Counts read back since the last call, oldest first. */
  takeReady(): TroupeCounts[] {
    return this.ready.splice(0).sort((a, b) => a.frame - b.frame);
  }

  destroy(): void {
    this.counts.destroy();

    for (const s of this.staging) {
      s.buffer.destroy();
    }
  }
}
