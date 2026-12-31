import type { Binding, Color, FigureH, ParticleEngine, Pixels, TroupeH, ViewportPlacement } from '../particles/core';
import { createWebGPUEngine } from '../particles/webgpu';
import { DRIFT, FORM, HOLD_MS, SETTLE } from '../site/gallery';

const MAX_PARTICLES = 120_000;
const BURST_MS = 450;
export const ARRIVAL = { frac: 0.85, timeoutMs: 2000 };

export type Shown = {
  density: Pixels;
  color: Color;
  dot: number;
  count: number;
  placement: ViewportPlacement;
  drift: number;                 // how fast the held image's sparsest parts spread out, per second
};

/** Starts the engine drawing to the canvas every frame, with the view following the window and the page's scroll. */
export async function startEngine(canvas: HTMLCanvasElement): Promise<ParticleEngine> {
  const engine = createWebGPUEngine();
  await engine.init(canvas, MAX_PARTICLES);

  const view = () => engine.setView({ size: [innerWidth, innerHeight], dpr: Math.min(devicePixelRatio, 2), scroll: [scrollX, scrollY] });
  addEventListener('resize', view);
  addEventListener('scroll', view, { passive: true });
  view();

  const tick = (now: number) => {
    engine.frame(now);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  return engine;
}

/** A formed image settles into an even stipple, as the gallery does it. */
export function settleOnArrival(engine: ParticleEngine, mine: (t: TroupeH) => boolean): void {
  engine.on('arrived', (t) => mine(t) && engine.setBehavior(t, SETTLE, 400));
  engine.on('timeout', (t) => mine(t) && engine.setBehavior(t, SETTLE, 400));
}

export function sizeCurve(dot: number): Binding[] {
  return [{ from: 'density', to: 'size', curve: [[0, dot * 0.28], [0.5, dot * 0.62], [1, dot]] }];
}

/** The site's engine showing one image, formed and settled as the gallery does it. */
export class Preview {
  private troupe: TroupeH;
  private figure?: FigureH;
  private count = 0;

  private density?: Pixels;
  private placement?: ViewportPlacement;
  private drift = DRIFT;
  private holdTimer = 0;

  private constructor(private engine: ParticleEngine) {
    this.troupe = engine.createTroupe('editor');
    settleOnArrival(engine, (t) => t === this.troupe);
    // Once formed, the image spreads out for as long as the site holds it.
    const hold = (t: TroupeH) => {
      if (t !== this.troupe || !this.figure) return;
      this.engine.updateFigure(this.figure, { drift: { scaleRatePerSec: this.drift } });
      clearTimeout(this.holdTimer);
      this.holdTimer = window.setTimeout(() => this.figure && this.engine.updateFigure(this.figure, { drift: { scaleRatePerSec: 0 } }), HOLD_MS);
    };
    engine.on('arrived', hold);
    engine.on('timeout', hold);
  }

  static async create(canvas: HTMLCanvasElement): Promise<Preview> {
    return new Preview(await startEngine(canvas));
  }

  /**
   * Shows a new or changed image. Small changes keep the particles relaxing toward the new map; a change of count
   * re-forms it.
   */
  show(s: Shown): void {
    const source = { color: s.color, bindings: sizeCurve(s.dot), placement: s.placement, drift: { scaleRatePerSec: 0 } };
    this.placement = s.placement;
    this.drift = s.drift;

    if (!this.figure) {
      this.figure = this.engine.createFigure({ kind: 'map', size: s.dot, density: s.density, ...source });
    } else {
      this.engine.updateFigure(this.figure, s.density === this.density ? source : { ...source, density: s.density });
    }
    this.density = s.density;

    if (Math.abs(s.count - this.count) > Math.max(200, this.count * 0.04)) {
      if (s.count > this.count) this.engine.recruit(this.troupe, s.count - this.count);
      else this.engine.release(this.troupe, this.count - s.count);
      this.count = s.count;
      this.form();
    }
  }

  /** Placement only: the particles follow while they relax. */
  place(placement: ViewportPlacement): void {
    if (this.figure) this.engine.updateFigure(this.figure, { placement });
  }

  color(color: Color): void {
    if (this.figure) this.engine.updateFigure(this.figure, { color });
  }

  /** Bursts the image and forms it again, as the site changes images. */
  /** Sets how fast the held image spreads out, and forms it again to show it. */
  spread(rate: number): void {
    this.drift = rate;
    this.replay();
  }

  replay(): void {
    this.engine.setBehavior(this.troupe, { type: 'explode', speed: 240, spread: 0.85, drag: 2.6, size: 1.15, fade: 0.25 });
    setTimeout(() => this.form(), BURST_MS);
  }

  private form(): void {
    if (!this.figure) return;
    // Back at its placement, undoing the last hold's spread.
    this.engine.updateFigure(this.figure, { placement: this.placement, drift: { scaleRatePerSec: 0 } });
    this.engine.assign(this.troupe, this.figure, { arrival: ARRIVAL });
    this.engine.setBehavior(this.troupe, FORM, 150);
  }
}
