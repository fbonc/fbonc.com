/** Longest simulation step, seconds. */
export const STEP = 1 / 120;

const MAX_SUBSTEPS = 4;

/**
 * Splits each frame's time into equal steps no longer than STEP, so motion always matches real time: whole fixed
 * steps would alternate 1, 2 and 3 a frame as frame times wobble, and stutter. Time past MAX_SUBSTEPS steps (a
 * stall, a background tab) is dropped, never stretched.
 */
export class StepClock {
  private last?: number;

  advance(nowMs: number): { steps: number; dt: number } {
    const elapsed = this.last === undefined ? 0 : Math.max(0, (nowMs - this.last) / 1000);
    this.last = nowMs;

    const frame = Math.min(elapsed, MAX_SUBSTEPS * STEP);
    const steps = frame > 0 ? Math.ceil(frame / STEP - 1e-3) : 0;

    return { steps, dt: steps > 0 ? frame / steps : STEP };
  }
}
