import { TROUPE_COUNT } from '../state/troupeTable';

export class Accounting {
  /** Exact: members only change through calls, never on the GPU's own. */
  private members = new Int32Array(TROUPE_COUNT);

  /**
   * Alive particles as of the last readback, plus every spawn since. Leaving particles count until a
   * readback shows them freed, so this never undercounts and a spawn never asks for more free slots than exist.
   */
  private alive = 0;

  /** Spawns the last readback doesn't include yet, by the frame that sends them to the GPU. */
  private unconfirmedSpawns: { frame: number; n: number }[] = [];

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

  spawned(troupe: number, n: number, frame: number): void {
    this.members[troupe] += n;
    this.alive += n;
    this.unconfirmedSpawns.push({ frame, n });
  }

  /** Clamps `n` to what `from` holds, records the move, and returns the clamped count. */
  transferred(from: number, to: number, n: number): number {
    n = Math.min(n, this.members[from]);
    if (n <= 0) return 0;

    this.members[from] -= n;
    this.members[to] += n;

    return n;
  }

  /** Released particles stay alive until a readback shows them freed. */
  released(from: number, n: number): void {
    this.members[from] -= n;
  }

  /** Takes the alive total the GPU counted at the end of `frame`. */
  countedAlive(frame: number, total: number): void {
    this.unconfirmedSpawns = this.unconfirmedSpawns.filter((s) => s.frame > frame);
    this.alive = total + this.unconfirmedSpawns.reduce((sum, s) => sum + s.n, 0);
  }
}
