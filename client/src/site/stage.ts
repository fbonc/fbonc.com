import type { Arrive, Behavior, MapFigureSource, ParticleEngine, ViewportPlacement } from '../particles/core';
import { Director, DomAdapter, type LoadedComposition, type Track } from '../particles/director';
import { createWebGPUEngine } from '../particles/webgpu';
import { GALLERY } from './config';
import type { Project } from './content/projects';
import { SHAPE_TILT, shapePoints } from './shapes';
import type { Theme } from './themes';

type Rect = { x: number; y: number; w: number; h: number };

const MAX_PARTICLES = 320_000;

/** A composition's `count` is for an image this many CSS px² on screen; others scale from it. */
const OBJECT_POINTS = 22_000;
const OBJECT_SPIN = 0.18;

/** Text formations: this many particles per CSS px² of glyph ink, each this wide. */
const TEXT_DENSITY = 1.15;
const TEXT_DOT = 1.15;

/** Most particles a text formation may take: the page (the visible part of an article) is the largest. */
const LAYER_BUDGET = { page: 120_000, rail: 40_000, other: 6_000 };

/** Text crossfades: the real text fading in under its particles, or out under them. */
const HANDOFF_MS = 700;
const CAPTURE_MS = 260;

/** Most particles the image, object or text held by the stage track may take. */
const STAGE_BUDGET = 46_000;

// ----- Motion -----

// One motion for everything the particles draw (text, images, objects), so every change reads the same way: the
// old shape lets go in a burst, the new one forms, and it settles: images into an even stipple, text into the real
// text. Particles never appear or vanish in place: they come out of another shape or grow from nothing as they fly
// in from past the edges, and go into another shape or shrink to nothing as they fly out, at the speed they form
// at. The one exception is text changing material, particle text into real text and back, at the same positions.
const FORM: Arrive = { type: 'arrive', speed: 1000, brake: 1500, curve: 3, stagger: 0.4, eps: 0.8, fade: 0.6 };
const BURST: Behavior = { type: 'explode', speed: 240, spread: 0.85, drag: 2.6 };
const BURST_MS = 450;
const LEAVE: Behavior = { type: 'leave', speed: FORM.speed, brake: FORM.brake };
/** An image settling into an even stipple; particles still on their way in finish at the speed they form at. */
const SETTLE: Behavior = { type: 'relax', speed: FORM.speed, brake: FORM.brake };
/** A formation counts as formed, and starts to settle, once most of it has landed. */
const ARRIVAL = { frac: 0.85, timeoutMs: 2000 };

/** Particle text formed exactly over the real text, as the real text fades out under it. */
const CAPTURE: Arrive = { ...FORM, stagger: 0, appear: 0.4, fade: 0.12 };

function entryField(theme: Theme, machine: number): Behavior {
  return {
    type: 'oscillate',
    frequency: 0.42,
    spread: 0.16,
    coupling: 2.4,
    patchiness: 0.85,
    machine,
    machineFrequency: 1.55,
    machineSpeed: 150,
    speed: 12,
    pulse: 0.9,
    color: withAlpha(theme.particles.ink, 0.75),
    size: 1.9,
  };
}

/** Waves of shared rhythm: strong local coupling with a lag, so in-step regions travel; every beat still its own. */
function settledField(theme: Theme): Behavior {
  return {
    type: 'oscillate',
    frequency: 0.42,
    spread: 0.1,
    coupling: 7,
    lag: 1.15,
    patchiness: 0.15,
    machine: 0,
    speed: 9,
    pulse: 0.8,
    color: withAlpha(theme.particles.ink, 0.75),
    size: 1.9,
  };
}

function dustField(theme: Theme): Behavior {
  return {
    type: 'oscillate',
    frequency: 0.3,
    spread: 0.1,
    coupling: 3.5,
    lag: 1.0,
    patchiness: 0.5,
    machine: 0,
    speed: 9,
    pulse: 0.55,
    color: theme.particles.dust,
    size: 1.5,
  };
}

function withAlpha([r, g, b]: readonly number[], a: number): [number, number, number, number] {
  return [r, g, b, a];
}

// ----- Placement -----

/** The local half extents the engine gives a map with this aspect: its longer side is 1. */
function halfSize(aspect: number): [number, number] {
  return aspect >= 1 ? [0.5, 0.5 / aspect] : [0.5 * aspect, 0.5];
}

function fitScale(fit: 'contain' | 'cover', w: number, h: number, [hx, hy]: [number, number]): number {
  return fit === 'cover' ? Math.max(w / (2 * hx), h / (2 * hy)) : Math.min(w / (2 * hx), h / (2 * hy));
}

/** A composition's transform is relative to the stage region; the engine's is relative to the view. */
function regionPlacement(t: ViewportPlacement['transform'], aspect: number, region: Rect, view: [number, number]): ViewportPlacement {
  const half = halfSize(aspect);
  const [vw, vh] = view;

  return {
    space: 'viewport',
    transform: {
      x: (region.x + t.x * region.w) / vw,
      y: (region.y + t.y * region.h) / vh,
      scale: (t.scale * fitScale(t.fit, region.w, region.h, half)) / fitScale(t.fit, vw, vh, half),
      rotation: t.rotation,
      fit: t.fit,
    },
  };
}

function displayedArea(c: LoadedComposition, region: Rect): number {
  const half = halfSize(c.aspect);
  const px = c.composition.transform.scale * fitScale(c.composition.transform.fit, region.w, region.h, half);

  return 4 * half[0] * half[1] * px * px;
}

// ----- Stage -----

export type StageOptions = {
  theme: Theme;
  reducedMotion: boolean;
  /** The stage region in viewport px, read whenever layout may have changed. */
  region: () => Rect;
  onCaption: (c: LoadedComposition | undefined) => void;
};

/** The particles: one director with a track for the background field, one for the stage, and one for the entry. */
export class Stage {
  readonly dom = new DomAdapter();

  private director: Director;
  private theme: Theme;
  private layers = new Map<string, { count: number; ready: Promise<void> }>();
  /** Where the stage goes after its burst. */
  private next = 'galleryIn';
  private projects = new Map<string, Project>();
  private projectSlug?: string;
  private galleryCount = 0;
  private dragging = false;
  private running = true;
  private started = false;
  private ready: Promise<void> = Promise.resolve();

  private constructor(private engine: ParticleEngine, private opts: StageOptions) {
    this.theme = opts.theme;
    this.director = new Director(engine, this.dom, {
      maxParticles: MAX_PARTICLES,
      reducedMotion: opts.reducedMotion,
      compositionSource: (c) => c.source(this.theme.particles.tone, this.theme.particles.mass, (t) =>
        regionPlacement(t, c.aspect, this.opts.region(), [innerWidth, innerHeight])),
    });

    this.dom.onView((v) => {
      engine.setView(v);
      this.relayout();
    });
  }

  /** Undefined without WebGPU, or if the engine fails to start. */
  static async create(canvas: HTMLCanvasElement, opts: StageOptions): Promise<Stage | undefined> {
    const engine = createWebGPUEngine();
    try {
      await engine.init(canvas, MAX_PARTICLES);
    } catch (err) {
      console.info('particles unavailable; showing the static site', err);
      return undefined;
    }

    return new Stage(engine, opts);
  }

  /**
   * Starts drawing. Particles recruited before this fade in across the view; after it, new ones enter from
   * offscreen. The engine's clock drops time it can't simulate, so a tab coming back doesn't race to catch up.
   */
  start(): void {
    if (this.started) return;
    this.started = true;

    const tick = (now: number) => {
      if (this.running) this.engine.frame(now);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // ----- Setup -----

  /**
   * Creates the dust field now and starts loading the gallery and project objects. Views asked for before
   * those load wait for them.
   */
  async load(projects: Project[], dustCount: number): Promise<void> {
    for (const p of projects) this.projects.set(p.slug, p);
    await this.director.track(this.dustTrack(dustCount));
    this.ready = this.director.track(this.stageTrack(projects));
  }

  /** Runs once the stage track has loaded; calls made meanwhile run in order. */
  private whenReady(fn: () => void): void {
    void this.ready.then(fn);
  }

  private dustTrack(count: number): Track {
    return {
      name: 'dust',
      budget: count,
      initial: 'idle',
      states: {
        idle: { on: { 'custom:fill': (e) => ({ goto: 'field', actions: [{ size: count, from: e.data === 'entry' ? ['entry'] : [] }] }) } },
        field: { enter: [{ behavior: dustField(this.theme), blendMs: 1200 }] },
      },
    };
  }

  private stageTrack(projects: Project[]): Track {
    const figures: Track['figures'] = {
      gallery: { list: GALLERY.map((name) => ({ composition: `/compositions/${name}/composition.json` })) },
    };
    for (const p of projects) {
      figures[`object:${p.slug}`] = {
        source: () => ({
          kind: 'points',
          points: shapePoints(p.shape, OBJECT_POINTS),
          color: this.theme.particles.ink,
          size: 1.8,
          placement: this.objectPlacement(),
          spin: { axis: [0, 1, 0], rate: OBJECT_SPIN },
        }),
      };
    }

    // New members come from what's leaving the screen: the page, the entry field, then the dust; the rest enter
    // from offscreen.
    const from = ['page', 'entry', 'dust'];
    const toGallery = { 'custom:gallery': () => this.change('galleryIn') };
    const toObject = {
      'custom:object': (e: { data?: unknown }) => {
        this.projectSlug = String(e.data);
        return this.change('object');
      },
    };
    const toHidden = { 'custom:hide': 'hidden' } as const;

    return {
      name: 'stage',
      budget: STAGE_BUDGET,
      figures,
      initial: 'idle',
      states: {
        idle: { on: { ...toGallery, ...toObject, ...toHidden } },

        galleryIn: {
          enter: [
            { run: () => this.prepareNextImage() },
            { size: () => this.galleryCount, from, exit: LEAVE },
            { assign: { list: 'gallery', advance: true }, arrival: ARRIVAL },
            { behavior: FORM, blendMs: 150 },
            { run: () => this.opts.onCaption(this.director.composition('stage', { list: 'gallery' })) },
          ],
          on: { arrived: 'galleryHold', timeout: 'galleryHold', ...toObject, ...toHidden },
        },
        galleryHold: {
          enter: [
            { behavior: SETTLE, blendMs: 400 },
            { run: () => this.driftGallery() },
          ],
          on: { 'after:10000': () => this.change('galleryIn'), 'custom:next': () => this.change('galleryIn'), ...toObject, ...toHidden },
        },

        // Every change of what the stage shows starts here, then goes on to `this.next`.
        burst: {
          enter: [{ behavior: BURST }, { run: () => this.opts.onCaption(undefined) }],
          on: { [`after:${BURST_MS}`]: () => this.next, ...toGallery, ...toObject, ...toHidden },
        },

        object: {
          enter: [
            { run: () => this.opts.onCaption(undefined) },
            { size: OBJECT_POINTS, from, exit: LEAVE },
            { run: () => this.assignObject() },
            { behavior: FORM, blendMs: 150 },
          ],
          on: { ...toGallery, ...toObject, ...toHidden },
        },

        // An article takes what it needs from these while they burst; the rest leave.
        hidden: {
          enter: [{ run: () => this.opts.onCaption(undefined) }, { behavior: BURST }],
          on: { [`after:${BURST_MS}`]: 'empty', ...toGallery, ...toObject },
        },
        empty: { enter: [{ release: 'all', exit: LEAVE }], on: { ...toGallery, ...toObject } },
      },
    };
  }

  // ----- Views -----

  showGallery(): void {
    this.whenReady(() => {
      if (this.director.stateOf('stage')?.startsWith('gallery')) return;
      this.director.send('gallery');
    });
  }

  nextImage(): void {
    this.whenReady(() => this.director.send('next'));
  }

  showObject(project: Project): void {
    this.whenReady(() => {
      if (this.projectSlug === project.slug && this.director.stateOf('stage') === 'object') return;
      this.projectSlug = project.slug;
      this.director.send('object', project.slug);
    });
  }

  /** Hides the gallery or object; a text layer shown in the same tick takes their particles first. */
  hideStage(): void {
    this.whenReady(() => this.director.send('hide'));
  }

  // ----- Text -----

  /**
   * Particles form the element's text where the browser laid it out, then hand off to it: the element fades in as
   * they fade out. With `capture`, they instead form over text that's already showing, which fades out under them,
   * and they stay until the next formation: how one view's words flow into the next's. `viewMargin` forms only the
   * part on screen (long articles); the rest of the element fades in with it.
   */
  async text(name: string, el: HTMLElement, opts: { capture?: boolean; viewMargin?: number } = {}): Promise<void> {
    this.dom.bind(name, el, { dot: TEXT_DOT });

    if (this.opts.reducedMotion) {
      this.dom.setOpacity(name, opts.capture ? 0 : 1);
      return;
    }

    if (!opts.capture) this.dom.setOpacity(name, 0);
    await this.ensureLayer(name);
    const layer = this.layers.get(name)!;

    await this.director.setFigure(name, 'text', {
      source: () => {
        const source = this.dom.sample(name, { viewMargin: opts.viewMargin }) ?? emptyText();
        layer.count = Math.round(Math.min(this.budgetOf(name), Math.max(1, DomAdapter.inkArea(source) * TEXT_DENSITY)));
        return source;
      },
    });

    this.director.send(`${name}:${opts.capture ? 'capture' : 'form'}`);
    if (opts.capture) await this.dom.crossfade(name, 'out', CAPTURE_MS);
  }

  /** Lets go of text captured with `text(…, { capture: true })` that won't form anything new. */
  releaseText(name: string): void {
    if (this.layers.has(name)) this.director.send(`${name}:release`);
  }

  private budgetOf(name: string): number {
    return name === 'page' ? LAYER_BUDGET.page : name === 'rail' ? LAYER_BUDGET.rail : LAYER_BUDGET.other;
  }

  private ensureLayer(name: string): Promise<void> {
    const existing = this.layers.get(name);
    if (existing) return existing.ready;

    const layer = { count: 0, ready: Promise.resolve() };
    this.layers.set(name, layer);

    // Only an article takes the image's particles, as the image gives way to it; the entry field gives its
    // particles to the first words. The rest condense near their glyphs.
    const from = name === 'page' ? ['stage', 'entry'] : ['entry'];
    const size = { size: () => layer.count, from, exit: LEAVE };
    const assign = { assign: 'text', order: 'reading', arrival: ARRIVAL } as const;
    const form = { [`custom:${name}:form`]: 'form', [`custom:${name}:capture`]: 'captured' };

    layer.ready = this.director.track({
      name,
      budget: this.budgetOf(name),
      initial: 'idle',
      states: {
        idle: { enter: [{ release: 'all', exit: LEAVE }], on: { ...form } },
        captured: {
          enter: [size, assign, { behavior: CAPTURE, blendMs: 0 }],
          on: { [`custom:${name}:form`]: 'burst', [`custom:${name}:capture`]: 'captured', [`custom:${name}:release`]: 'letGo' },
        },
        // Captured text with nothing to become: it bursts, other shapes take what they need, the rest leave.
        letGo: { enter: [{ behavior: BURST }], on: { [`after:${BURST_MS * 2}`]: 'idle', ...form } },
        burst: { enter: [{ behavior: BURST }], on: { [`after:${BURST_MS}`]: 'form', ...form } },
        form: {
          enter: [size, assign, { behavior: FORM, blendMs: 150 }],
          on: { arrived: 'handoff', timeout: 'handoff', ...form },
        },
        handoff: {
          enter: [
            { crossfade: name, dir: 'in', ms: HANDOFF_MS },
            { behavior: { ...CAPTURE, appear: 0, color: withAlpha(this.theme.particles.ink, 0), fade: HANDOFF_MS / 2500 }, blendMs: 0 },
          ],
          on: { [`after:${HANDOFF_MS + 150}`]: 'idle', ...form },
        },
      },
    });

    return layer.ready;
  }

  // ----- Entry -----

  /** The entry field is the first fill, so it streams in from past the edges of the view. */
  async startEntry(count: number): Promise<void> {
    await this.director.track({
      name: 'entry',
      budget: count,
      initial: 'unsettled',
      states: {
        unsettled: {
          enter: [{ size: count }, { behavior: entryField(this.theme, 0.55), blendMs: 0 }],
          on: { 'custom:settle': 'settled' },
        },
        settled: { enter: [{ behavior: settledField(this.theme), blendMs: 2200 }] },
      },
    });
    this.start();
  }

  settleEntry(): void {
    this.director.send('settle');
  }

  /**
   * The site forms out of the entry field: `formText` lays out the page, whose words take their particles first;
   * then the first image and the dust take theirs, and the rest dissolve.
   */
  async finishEntry(formText: () => Promise<void>): Promise<void> {
    await this.ready;
    await formText();
    this.director.send('gallery');
    this.director.send('fill', 'entry');
    this.director.remove('entry', LEAVE);
  }

  /** Without an entry: the dust fades in where it is, then the first image forms. */
  fill(): void {
    this.director.send('fill');
    this.start();
  }

  // ----- Theme -----

  setTheme(theme: Theme): void {
    this.theme = theme;

    for (const { figure } of this.director.figures('stage', 'gallery')) {
      this.engine.updateFigure(figure, { color: theme.particles.mass });
    }
    const object = this.projectSlug && this.director.figure('stage', `object:${this.projectSlug}`);
    if (object) this.engine.updateFigure(object, { color: theme.particles.ink });

    const dust = this.director.troupeOf('dust');
    if (dust && this.director.stateOf('dust') === 'field') this.engine.setBehavior(dust, dustField(theme), 600);

    const entry = this.director.troupeOf('entry');
    if (entry) {
      this.engine.setBehavior(entry, this.director.stateOf('entry') === 'settled' ? settledField(theme) : entryField(theme, 0.55), 400);
    }
  }

  // ----- Objects -----

  /** Drag to turn the object in focus; it eases back into its slow spin when let go. */
  turnObject(dx: number, dy: number): void {
    const figure = this.projectSlug && this.director.figure('stage', `object:${this.projectSlug}`);
    if (!figure) return;

    if (!this.dragging) {
      this.dragging = true;
      this.engine.updateFigure(figure, { spin: { axis: [0, 1, 0], rate: 0 } });
    }
    this.engine.updateFigure(figure, { turn: [dx * 0.008, dy * 0.008] });
  }

  releaseObject(velocity: number): void {
    const figure = this.projectSlug && this.director.figure('stage', `object:${this.projectSlug}`);
    this.dragging = false;
    if (!figure) return;

    // Flick: spin on at the drag's speed, settling back to the resting rate.
    let rate = Math.max(-4, Math.min(4, velocity * 0.008));
    const ease = () => {
      if (this.dragging) return;
      rate += (Math.sign(rate || 1) * OBJECT_SPIN - rate) * 0.04;
      this.engine.updateFigure(figure, { spin: { axis: [0, 1, 0], rate } });
      if (Math.abs(rate - Math.sign(rate || 1) * OBJECT_SPIN) > 0.01) requestAnimationFrame(ease);
    };
    ease();
  }

  /** Bursts what the stage shows, then goes to `next`; with nothing showing, goes straight there. */
  private change(next: string): string {
    this.next = next;
    const now = this.director.stateOf('stage');

    return now === 'idle' || now === 'empty' ? next : 'burst';
  }

  private assignObject(): void {
    const slug = this.projectSlug;
    const figure = slug && this.director.figure('stage', `object:${slug}`);
    const troupe = this.director.troupeOf('stage');
    if (!figure || !troupe) return;

    const project = this.projects.get(slug);
    this.engine.updateFigure(figure, {
      placement: this.objectPlacement(),
      orientation: project ? SHAPE_TILT[project.shape] : [0, 0, 0],
    });
    this.engine.assign(troupe, figure, { arrival: ARRIVAL });
  }

  private objectPlacement(): ViewportPlacement {
    const r = this.opts.region();
    const scalePx = 0.44 * Math.min(r.w, r.h);

    return {
      space: 'viewport',
      transform: {
        x: (r.x + r.w / 2) / innerWidth,
        y: (r.y + r.h / 2) / innerHeight,
        scale: scalePx / (0.5 * Math.min(innerWidth, innerHeight)),
        rotation: 0,
        fit: 'contain',
      },
    };
  }

  // ----- Gallery -----

  /** Sizes the troupe for the next image and puts that image back at its placement, undoing any drift. */
  private prepareNextImage(): void {
    const next = this.director.peek('stage', 'gallery');
    this.galleryCount = this.countFor(next?.composition);

    if (next?.composition) {
      const c = next.composition;
      this.engine.updateFigure(next.figure, {
        drift: { scaleRatePerSec: 0 },
        placement: regionPlacement(c.composition.transform, c.aspect, this.opts.region(), [innerWidth, innerHeight]),
      });
    }
  }

  private driftGallery(): void {
    const c = this.director.composition('stage', { list: 'gallery' });
    const figure = this.director.figure('stage', { list: 'gallery' });
    if (c && figure && !this.opts.reducedMotion) {
      this.engine.updateFigure(figure, { drift: { scaleRatePerSec: c.composition.hold?.scaleRatePerSec ?? 0.003 } });
    }
  }

  /** Enough dots, packed hexagonally at the composition's spacing, to fill the image's mass. */
  private countFor(c: LoadedComposition | undefined): number {
    if (!c) return 20_000;
    const { dot = 6, overlap = 0.62, count } = c.composition;
    const filled = c.coverage[this.theme.particles.tone] * displayedArea(c, this.opts.region());
    const spacing = dot * overlap;

    return Math.round(Math.min(count, STAGE_BUDGET, filled / (spacing * spacing * 0.866)));
  }

  /** Placements follow the stage region: on resize, and on scroll where the region scrolls with the page. */
  relayout(): void {
    const region = this.opts.region();
    for (const { figure, composition } of this.director.figures('stage', 'gallery')) {
      if (!composition) continue;
      this.engine.updateFigure(figure, {
        placement: regionPlacement(composition.composition.transform, composition.aspect, region, [innerWidth, innerHeight]),
      });
    }

    const object = this.projectSlug && this.director.figure('stage', `object:${this.projectSlug}`);
    if (object) this.engine.updateFigure(object, { placement: this.objectPlacement() });
  }

  pause(paused: boolean): void {
    this.running = !paused;
  }
}

// ----- Helpers -----

function emptyText(): MapFigureSource {
  return {
    kind: 'map',
    density: { width: 1, height: 1, data: new Uint8ClampedArray([0, 0, 0, 255]) },
    densityChannel: 'alpha',
    placement: { space: 'document', rect: { x: 0, y: 0, w: 1, h: 1 } },
  };
}

