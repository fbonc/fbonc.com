declare const handle: unique symbol;

type Handle<Kind extends string> = { readonly [handle]: Kind };

/** A claim on part of the particle pool. */
export type TroupeH = Handle<'troupe'>;

/** A place particles can go: a density map plus channel maps. */
export type FigureH = Handle<'figure'>;

export type BehaviorH = Handle<'behavior'>;
