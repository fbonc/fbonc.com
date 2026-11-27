// Typed event emitter behind the engine's `on`.

import type { Unsub } from '../../core';

type Listener = (...args: never[]) => void;

/** Minimal typed event emitter. A throwing listener is logged and does not stop the others. */
export class Emitter<Events extends Record<string, Listener>> {
  private listeners = new Map<keyof Events, Set<Listener>>();

  on<K extends keyof Events>(event: K, cb: Events[K]): Unsub {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(cb);

    return () => set.delete(cb);
  }

  emit<K extends keyof Events>(event: K, ...args: Parameters<Events[K]>): void {
    for (const cb of this.listeners.get(event) ?? []) {
      try {
        (cb as (...a: Parameters<Events[K]>) => void)(...args);
      } catch (err) {
        console.error(`listener for "${String(event)}" threw`, err);
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
