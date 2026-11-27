// Opaque handles: the host refers to troupes, figures and behaviors only through these.

declare const handle: unique symbol;

type Handle<Kind extends string> = { readonly [handle]: Kind };

/** A claim on part of the particle pool. */
export type TroupeH = Handle<'troupe'>;

/** A place particles can go: a density map plus channel maps. */
export type FigureH = Handle<'figure'>;

/** A way particles move. */
export type BehaviorH = Handle<'behavior'>;
