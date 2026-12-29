import type { AssignOptions, Behavior, FigureH, FigurePatch, FigureSource, Vec2 } from '../core';

/** A small state machine that drives one troupe. States, transitions and actions are data. */
export type Track = {
  name: string;
  /** Max members of its troupe; the director checks all budgets fit in the pool. */
  budget: number;
  /** Built before the track starts. */
  figures?: Record<string, FigureProvider>;
  initial: string;
  states: Record<string, State>;
};

export type FigureProvider =
  | { composition: string }                       // URL of a composition JSON
  | { text: string }                              // name of a bound DOM element
  | { source: () => FigureSource | Promise<FigureSource> }
  | { list: FigureProvider[] };                   // cycled with { list, advance }

export type FigureRef = string | { list: string; advance?: boolean };

export type State = {
  enter?: Action[];
  exit?: Action[];
  on?: Partial<Record<Trigger, string | Handler>>;
};

export type Trigger =
  | 'arrived' | 'converged' | 'timeout'           // this track's troupe only
  | `after:${number}`                             // ms since entering the state
  | `click:${string}` | `visible:${string}` | `hidden:${string}`
  | `custom:${string}`;                           // from director.send

export type DirectorEvent = {
  trigger: Trigger;
  position?: Vec2;
  data?: unknown;
};

export type Handler = (e: DirectorEvent) => string | { goto?: string; actions?: Action[] } | void;

export type Action =
  | { size: number | (() => number); from?: string[]; exit?: Behavior }  // recruit (from other tracks, by name) or release to reach size
  | { assign: FigureRef; match?: AssignOptions['match']; order?: AssignOptions['order']; arrival?: AssignOptions['arrival'] }
  | { behavior: Behavior; blendMs?: number }
  | { release: number | 'all'; exit?: Behavior }
  | { patch: FigureRef; with: FigurePatch }
  | { crossfade: string; dir: 'in' | 'out'; ms: number }
  | { opacity: string; value: number }
  | { run: (api: TrackApi) => void };             // escape hatch for host code, run in order with the rest

/** What a `run` action sees: its own track, by handle and figure name. */
export type TrackApi = {
  readonly name: string;
  readonly size: number;
  figure(ref: FigureRef): FigureH | undefined;
  send(event: string, data?: unknown): void;
};
