import { LEAVE_FADE, LEAVE_TIMEOUT, TROUPE_COUNT } from '../state/troupeTable';

// STOPGAP(readback): the GPU frees leaving particles without telling the CPU, so the CPU assumes the
// worst case: a release's slots count as free only once its timeout and fade have surely passed. Most
// particles are gone within a second or two, so spawns soon after a release grow `highWater` instead
// of reusing their slots, and near maxParticles a recruit can come up short. Replaced by per-troupe
// counts read back from the GPU; see Stopgaps in design.md for everything that goes with it.

/** The GPU has freed a leaving particle by then; the margin covers the frame it lands in. */
const LEFT_AFTER = LEAVE_TIMEOUT + LEAVE_FADE + 0.1;

export class Accounting {
  private members = new Int32Array(TROUPE_COUNT);

  /** Alive particles, counting leaving ones until they are surely freed. */
  private alive = 0;

  private pendingFree: { at: number; n: number }[] = [];

  membersOf(troupe: number): number {
    return this.members[troupe];
  }

  /**
   * How many of `n` can spawn, and the high-water mark that needs. Free slots below the
   * current mark are reused first; the mark grows for the rest, up to `maxParticles`.
   */
  planSpawn(n: number, highWater: number, maxParticles: number): { n: number; highWater: number } {
    const freeBelow = highWater - this.alive;
    const needed = Math.min(highWater + Math.max(0, n - freeBelow), maxParticles);

    return {
      n: Math.max(0, Math.min(n, freeBelow + (needed - highWater))),
      highWater: needed,
    };
  }

  spawned(troupe: number, n: number): void {
    this.members[troupe] += n;
    this.alive += n;
  }

  /** Clamps `n` to what `from` holds, records the move, and returns the clamped count. */
  transferred(from: number, to: number, n: number): number {
    n = Math.min(n, this.members[from]);
    if (n <= 0) return 0;

    this.members[from] -= n;
    this.members[to] += n;

    return n;
  }

  /** Records n members of `from` leaving; returns when their slots are surely free. */
  released(from: number, n: number, now: number): number {
    const at = now + LEFT_AFTER;

    this.members[from] -= n;
    this.pendingFree.push({ at, n });

    return at;
  }

  /** Takes releases whose particles are surely gone off `alive`. Called once a frame. */
  countFreed(now: number): void {
    while (this.pendingFree.length && this.pendingFree[0].at <= now) {
      this.alive -= this.pendingFree.shift()!.n;
    }
  }
}
