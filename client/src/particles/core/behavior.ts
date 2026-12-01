import type { Color } from './primitives';

/** Every behavior a troupe can run, with its params. Every backend implements all of them. */
export type BehaviorParams = {
  drift: {
    speed?: number;   // px/s
    scale?: number;   // noise units per px
    evolve?: number;  // noise drift per second
    k?: number;       // how tightly velocity tracks the flow; low values clump
    color?: Color;
    size?: number;    // CSS px diameter
    margin?: number;  // bounds: the viewport grown by this fraction of its larger side
  };
};

export type Behavior = keyof BehaviorParams;
