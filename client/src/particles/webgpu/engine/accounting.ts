// CPU-side particle accounting. The GPU decides *which* particles join, leave or spawn;
// the CPU tracks *how many*, so it can size the high-water mark and clamp requests.

import { TROUPE_COUNT, TROUPE_RETIRE } from '../state/troupes';

/** Retiring particles fade out well within this; only then is their index counted free. */
const RETIRE_FREE_AFTER = 1.5;

export class Accounting {
  private members = new Int32Array(TROUPE_COUNT);

  /** Alive particles, counting retirees until their fade is surely done. */
  private alive = 0;

  private pendingFree: { at: number; n: number }[] = [];

  membersOf(troupe: number): number {
    return this.members[troupe];
  }

  /**
   * How many of `n` can spawn, and the high-water mark that needs. Dormant indices below the
   * current mark are reused first; the mark grows for the rest, up to `maxParticles`.
   */
  planSpawn(n: number, highWater: number, maxParticles: number): { n: number; highWater: number } {
    const dormantBelow = highWater - this.alive;
    const needed = Math.min(highWater + Math.max(0, n - dormantBelow), maxParticles);

    return {
      n: Math.max(0, Math.min(n, dormantBelow + (needed - highWater))),
      highWater: needed,
    };
  }

  spawned(troupe: number, n: number): void {
    this.members[troupe] += n;
    this.alive += n;
  }

  /** Clamps `n` to what `from` holds, records the move, and returns the clamped count. */
  transferred(from: number, to: number, n: number, now: number): number {
    n = Math.min(n, this.members[from]);
    if (n <= 0) return 0;

    this.members[from] -= n;

    if (to === TROUPE_RETIRE) {
      this.pendingFree.push({ at: now + RETIRE_FREE_AFTER, n });
    } else {
      this.members[to] += n;
    }

    return n;
  }

  /** Counts retirees whose fade has finished as free again. */
  freeRetired(now: number): void {
    while (this.pendingFree.length && this.pendingFree[0].at <= now) {
      this.alive -= this.pendingFree.shift()!.n;
    }
  }
}
