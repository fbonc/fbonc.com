// Fixed-step simulation clock.

/** Simulation step, seconds. */
export const STEP = 1 / 120;

const MAX_SUBSTEPS = 4;

/** Turns frame times into whole fixed steps. Steps beyond the cap are dropped, never stretched. */
export class StepClock {
  private acc = 0;
  private last?: number;

  /** How many steps to simulate this frame. */
  advance(nowMs: number): number {
    const dt = this.last === undefined ? 0 : Math.max(0, (nowMs - this.last) / 1000);
    this.last = nowMs;
    this.acc += dt;

    const steps = Math.min(Math.floor(this.acc / STEP), MAX_SUBSTEPS);
    this.acc -= steps * STEP;
    if (this.acc >= STEP) {
      this.acc %= STEP;
    }

    return steps;
  }
}
