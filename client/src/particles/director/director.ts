import type { Behavior, FigureH, FigureSource, ParticleEngine, TroupeH } from '../core';
import { loadComposition, type LoadedComposition } from './composition';
import type { DomAdapter, DomEvent } from './dom';
import type { Action, DirectorEvent, FigureProvider, FigureRef, Handler, State, Track, TrackApi, Trigger } from './track';

export type DirectorOptions = {
  maxParticles: number;
  /** With prefers-reduced-motion: no explosions, slower drift, and formations without flourishes. */
  reducedMotion?: boolean;
  /** Turns a loaded composition into a figure source: the host picks tone, color and placement. */
  compositionSource?: (c: LoadedComposition) => FigureSource;
};

type Built = { figure: FigureH; text?: string; composition?: LoadedComposition };

type Running = {
  def: Track;
  troupe: TroupeH;
  state: string;
  timers: number[];
  /** Figures by name; a list keeps every entry and a cursor. */
  figures: Map<string, Built[]>;
  cursors: Map<string, number>;
  lastAssign?: { name: string; action: Extract<Action, { assign: FigureRef }> };
};

/** Parallel tracks, each a small state machine over one troupe (see design.md, Director and Track language). */
export class Director {
  private tracks = new Map<string, Running>();

  constructor(private engine: ParticleEngine, private dom: DomAdapter | undefined, private opts: DirectorOptions) {
    for (const event of ['arrived', 'converged', 'timeout'] as const) {
      engine.on(event, (troupe) => {
        for (const t of this.tracks.values()) {
          if (t.troupe === troupe) this.trigger(t, event, { trigger: event });
        }
      });
    }

    dom?.onEvent((e) => this.dispatch(e));
  }

  /** Creates the track's troupe, builds its figures, then enters its initial state. */
  async track(def: Track): Promise<void> {
    if (this.tracks.has(def.name)) throw new Error(`track ${def.name} already exists`);

    const budgets = [...this.tracks.values()].reduce((sum, t) => sum + t.def.budget, def.budget);
    if (budgets > this.opts.maxParticles) {
      throw new RangeError(`track budgets (${budgets}) exceed the pool (${this.opts.maxParticles})`);
    }

    const running: Running = {
      def,
      troupe: this.engine.createTroupe(def.name),
      state: def.initial,
      timers: [],
      figures: new Map(),
      cursors: new Map(),
    };
    this.tracks.set(def.name, running);

    for (const [name, provider] of Object.entries(def.figures ?? {})) {
      running.figures.set(name, await this.build(provider));
    }

    this.enter(running, def.initial, []);
  }

  /** Releases the track's members and frees its troupe and figures. */
  remove(name: string, exit?: Behavior): void {
    const t = this.tracks.get(name);
    if (!t) return;

    this.clearTimers(t);
    this.engine.release(t.troupe, undefined, exit);
    this.engine.destroyTroupe(t.troupe);
    for (const list of t.figures.values()) {
      for (const b of list) this.engine.destroyFigure(b.figure);
    }
    this.tracks.delete(name);
  }

  has(name: string): boolean {
    return this.tracks.has(name);
  }

  stateOf(name: string): string | undefined {
    return this.tracks.get(name)?.state;
  }

  troupeOf(name: string): TroupeH | undefined {
    return this.tracks.get(name)?.troupe;
  }

  /** Replaces (or adds) one of a track's figures; the old one is destroyed. */
  async setFigure(track: string, name: string, provider: FigureProvider): Promise<void> {
    const t = this.tracks.get(track);
    if (!t) return;

    const built = await this.build(provider);
    for (const b of t.figures.get(name) ?? []) this.engine.destroyFigure(b.figure);
    t.figures.set(name, built);
    t.cursors.delete(name);
  }

  /** The figure a ref names now; for lists, the current entry. */
  figure(track: string, ref: FigureRef): FigureH | undefined {
    const t = this.tracks.get(track);
    return t && this.resolve(t, ref, false)?.figure;
  }

  /** Every figure a name holds, with the composition each was built from. */
  figures(track: string, name: string): { figure: FigureH; composition?: LoadedComposition }[] {
    return this.tracks.get(track)?.figures.get(name) ?? [];
  }

  /** The entry `{ list, advance: true }` would assign next. */
  peek(track: string, list: string): { figure: FigureH; composition?: LoadedComposition } | undefined {
    const t = this.tracks.get(track);
    const all = t?.figures.get(list);
    if (!t || !all?.length) return undefined;

    return all[((t.cursors.get(list) ?? -1) + 1) % all.length];
  }

  composition(track: string, ref: FigureRef): LoadedComposition | undefined {
    const t = this.tracks.get(track);
    return t && this.resolve(t, ref, false)?.composition;
  }

  /** Sends `custom:<event>` to every track listening for it. */
  send(event: string, data?: unknown): void {
    const trigger = `custom:${event}` as Trigger;
    for (const t of [...this.tracks.values()]) this.trigger(t, trigger, { trigger, data });
  }

  /** Moves a track to a state from outside, as if a trigger had fired. */
  goto(track: string, state: string): void {
    const t = this.tracks.get(track);
    if (t) this.transition(t, state, []);
  }

  dispatch(e: DomEvent): void {
    if (e.type === 'scroll') return;

    if (e.type === 'layoutChanged') {
      void this.relayout(e.name);
      return;
    }

    const trigger = `${e.type}:${e.name}` as Trigger;
    const position = e.type === 'click' ? e.position : undefined;
    for (const t of [...this.tracks.values()]) this.trigger(t, trigger, { trigger, position });
  }

  // ----- Transitions -----

  private trigger(t: Running, trigger: Trigger, event: DirectorEvent): void {
    if (this.tracks.get(t.def.name) !== t) return;

    const target = this.stateDef(t).on?.[trigger];
    if (target === undefined) return;

    if (typeof target === 'string') {
      this.transition(t, target, []);
      return;
    }

    let result: ReturnType<Handler>;
    try {
      result = target(event);
    } catch (err) {
      console.error(`track ${t.def.name}: handler for ${trigger} threw`, err);
      return;
    }

    if (typeof result === 'string') {
      this.transition(t, result, []);
    } else if (result?.goto) {
      this.transition(t, result.goto, result.actions ?? []);
    } else if (result?.actions) {
      this.run(t, result.actions);
    }
  }

  private transition(t: Running, target: string, actions: Action[]): void {
    this.run(t, this.stateDef(t).exit ?? []);
    this.clearTimers(t);
    this.enter(t, target, actions);
  }

  private enter(t: Running, target: string, before: Action[]): void {
    const state = t.def.states[target];
    if (!state) throw new Error(`track ${t.def.name} has no state ${target}`);

    t.state = target;
    this.run(t, before);
    this.run(t, state.enter ?? []);

    for (const trigger of Object.keys(state.on ?? {})) {
      const match = trigger.match(/^after:(\d+)$/);
      if (!match) continue;

      t.timers.push(window.setTimeout(() => {
        if (t.state === target) this.trigger(t, trigger as Trigger, { trigger: trigger as Trigger });
      }, Number(match[1])));
    }
  }

  private clearTimers(t: Running): void {
    for (const id of t.timers) clearTimeout(id);
    t.timers = [];
  }

  private stateDef(t: Running): State {
    return t.def.states[t.state];
  }

  // ----- Actions -----

  private run(t: Running, actions: Action[]): void {
    for (const action of actions) {
      try {
        this.act(t, action);
      } catch (err) {
        console.error(`track ${t.def.name}: action failed`, action, err);
      }
    }
  }

  private act(t: Running, action: Action): void {
    const engine = this.engine;

    if ('size' in action) {
      const now = engine.sizeOf(t.troupe);
      const size = Math.min(Math.round(typeof action.size === 'function' ? action.size() : action.size), t.def.budget);
      if (size > now) {
        const from = (action.from ?? []).map((name) => this.tracks.get(name)?.troupe).filter((x): x is TroupeH => !!x);
        engine.recruit(t.troupe, size - now, from);
      } else if (size < now) {
        engine.release(t.troupe, now - size, action.exit);
      }
    } else if ('assign' in action) {
      const built = this.resolve(t, action.assign, true);
      if (!built) return;

      engine.assign(t.troupe, built.figure, { match: action.match, order: action.order, arrival: action.arrival });
      t.lastAssign = { name: typeof action.assign === 'string' ? action.assign : action.assign.list, action };
    } else if ('behavior' in action) {
      const adjusted = this.adjustForMotion(action.behavior);
      if (adjusted) engine.setBehavior(t.troupe, adjusted, action.blendMs);
    } else if ('release' in action) {
      engine.release(t.troupe, action.release === 'all' ? undefined : action.release, action.exit);
    } else if ('patch' in action) {
      const built = this.resolve(t, action.patch, false);
      if (built) engine.updateFigure(built.figure, action.with);
    } else if ('crossfade' in action) {
      void this.dom?.crossfade(action.crossfade, action.dir, action.ms);
    } else if ('opacity' in action) {
      this.dom?.setOpacity(action.opacity, action.value);
    } else if ('run' in action) {
      action.run(this.api(t));
    }
  }

  private api(t: Running): TrackApi {
    return {
      name: t.def.name,
      size: this.engine.sizeOf(t.troupe),
      figure: (ref) => this.resolve(t, ref, false)?.figure,
      send: (event, data) => queueMicrotask(() => this.send(event, data)),
    };
  }

  private adjustForMotion(b: Behavior): Behavior | undefined {
    if (!this.opts.reducedMotion) return b;

    switch (b.type) {
      case 'explode':
        return undefined;
      case 'drift':
        return { ...b, speed: (b.speed ?? 24) * 0.2 };
      case 'arrive':
        return { ...b, stagger: 0, swirl: 0, wander: 0 };
      case 'oscillate':
        return { ...b, machineSpeed: 0, speed: (b.speed ?? 14) * 0.2 };
      default:
        return b;
    }
  }

  // ----- Figures -----

  private resolve(t: Running, ref: FigureRef, advance: boolean): Built | undefined {
    const name = typeof ref === 'string' ? ref : ref.list;
    const list = t.figures.get(name);
    if (!list?.length) return undefined;

    let cursor = t.cursors.get(name) ?? -1;
    if (typeof ref !== 'string' && ref.advance && advance) {
      cursor = (cursor + 1) % list.length;
      t.cursors.set(name, cursor);
    }

    return list[Math.max(cursor, 0)];
  }

  private async build(provider: FigureProvider): Promise<Built[]> {
    if ('list' in provider) {
      const lists = await Promise.all(provider.list.map((p) => this.build(p)));
      return lists.flat();
    }

    if ('composition' in provider) {
      const composition = await loadComposition(provider.composition);
      const source = this.opts.compositionSource?.(composition) ?? composition.source('ink', [0, 0, 0, 1]);
      return [{ figure: this.engine.createFigure(source), composition }];
    }

    if ('text' in provider) {
      const source = this.dom?.sample(provider.text, { viewMargin: 0 });
      if (!source) return [];
      return [{ figure: this.engine.createFigure(source), text: provider.text }];
    }

    return [{ figure: this.engine.createFigure(await provider.source()) }];
  }

  /** Re-samples text figures built from the element and re-assigns troupes that last used them. */
  private async relayout(element: string): Promise<void> {
    for (const t of this.tracks.values()) {
      for (const [name, list] of t.figures) {
        for (const b of list) {
          if (b.text !== element) continue;

          const source = this.dom?.sample(element, { viewMargin: 0 });
          if (!source) continue;

          this.engine.updateFigure(b.figure, { density: source.density, placement: source.placement });
          if (t.lastAssign?.name === name) {
            const { match, order, arrival } = t.lastAssign.action;
            this.engine.assign(t.troupe, b.figure, { match, order, arrival });
          }
        }
      }
    }
  }
}
