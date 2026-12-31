import type { ParticleEngine } from '../particles/core';
import { loadComposition, type LoadedComposition } from '../particles/director';
import { FORM, imageColor, imageCount } from '../site/gallery';
import type { Theme } from '../site/themes';
import { listCompositions, saveGallery, siteGallery } from './doc';
import { ARRIVAL, settleOnArrival, sizeCurve, startEngine } from './preview';
import { button, el } from './ui';

/** The site shows its images about this many CSS px along their longer side; cards scale the dots to match. */
const SITE_SIDE = 900;

type Card = { name: string; node: HTMLElement; pane: HTMLElement; c?: LoadedComposition };

/** Every composition on disk, its source beside its stipple, with which ones the site shows and in what order. */
export async function libraryView(app: HTMLElement, canvas: HTMLCanvasElement, theme: Theme): Promise<void> {
  const [names, initialGallery] = await Promise.all([listCompositions(), siteGallery()]);
  let gallery = initialGallery.filter((n) => names.includes(n));
  const status = el('p', { class: 'status' });

  const order = () => [...gallery, ...names.filter((n) => !gallery.includes(n))];
  const grid = el('div', { class: 'library-grid' });

  app.replaceChildren(
    el('header', { class: 'library-head' },
      el('h1', { text: 'Compositions' }),
      el('p', { class: 'hint', text: 'Each image beside its stipple, as the site draws it. Numbered ones are in the site’s gallery, in that order.' }),
      el('a', { class: 'primary', href: '?new', text: 'New composition' }),
      status,
    ),
    grid,
  );

  let engine: ParticleEngine | undefined;
  try {
    engine = await startEngine(canvas);
  } catch {
    status.textContent = 'No WebGPU here: the stipples are the static fallbacks.';
  }

  const cards = new Map<string, Card>();
  for (const name of names) cards.set(name, card(name));

  const render = () => {
    grid.replaceChildren(...order().map((n) => cards.get(n)!.node));
    for (const [name, c] of cards) {
      const at = gallery.indexOf(name);
      c.node.querySelector('.order')!.textContent = at >= 0 ? String(at + 1) : '–';
      c.node.classList.toggle('is-shown', at >= 0);
      c.node.querySelector('.toggle')!.textContent = at >= 0 ? 'Remove from gallery' : 'Add to gallery';
    }
    requestAnimationFrame(() => cards.forEach(place));
  };

  const setGallery = async (next: string[]) => {
    gallery = next;
    render();
    try {
      await saveGallery(gallery);
      status.textContent = gallery.length ? `The site shows ${gallery.join(', ')}.` : 'The gallery is empty, so the site shows no image.';
    } catch (err) {
      status.textContent = `Not saved: ${(err as Error).message}`;
    }
  };

  function card(name: string): Card {
    const pane = el('div', { class: 'pane stipple' });
    const source = el('img', { class: 'pane', alt: '', src: `/compositions/${name}/source.jpg` });
    source.addEventListener('error', () => (source.src = `/compositions/${name}/density.png`), { once: true });
    const title = el('h2', { text: name });

    const node = el('article', { class: 'card' },
      el('div', { class: 'panes' }, source, pane),
      el('div', { class: 'card-foot' },
        el('span', { class: 'order' }),
        title,
        button('', () => void setGallery(gallery.includes(name) ? gallery.filter((n) => n !== name) : [...gallery, name]), 'toggle'),
        button('↑', () => move(name, -1)),
        button('↓', () => move(name, 1)),
        el('a', { href: `?edit=${name}`, text: 'Edit' }),
      ),
    );

    const c: Card = { name, node, pane };
    void loadComposition(`/compositions/${name}/composition.json`).then((loaded) => {
      c.c = loaded;
      if (loaded.composition.source?.title) title.textContent = `${loaded.composition.source.title} · ${name}`;
      if (!engine) pane.style.backgroundImage = `url(/compositions/${name}/fallback.png)`;
      stipple(c);
    });

    return c;
  }

  function move(name: string, by: number): void {
    const at = gallery.indexOf(name);
    if (at < 0) return;
    const next = [...gallery];
    const to = Math.min(next.length - 1, Math.max(0, at + by));
    next.splice(at, 1);
    next.splice(to, 0, name);
    void setGallery(next);
  }

  // ----- Stipples: one troupe per card, placed over its pane in document space -----

  const live = new Map<string, { troupe: ReturnType<ParticleEngine['createTroupe']>; figure: ReturnType<ParticleEngine['createFigure']> }>();
  if (engine) settleOnArrival(engine, (t) => [...live.values()].some((l) => l.troupe === t));

  function rectOf(c: Card) {
    const r = c.pane.getBoundingClientRect();
    const aspect = c.c?.aspect ?? 1;
    const k = Math.min(r.width / aspect, r.height);
    const w = k * aspect;
    const h = k;

    return { x: r.x + scrollX + (r.width - w) / 2, y: r.y + scrollY + (r.height - h) / 2, w, h };
  }

  function stipple(c: Card): void {
    if (!engine || !c.c) return;
    const loaded = c.c;
    const rect = rectOf(c);
    const scale = Math.max(rect.w, rect.h) / SITE_SIDE;
    const dot = (loaded.composition.dot ?? 8) * scale;
    const count = imageCount({ ...loaded.composition, dot, count: 12_000 }, loaded.coverage[theme.particles.tone], rect.w * rect.h);

    const troupe = engine.createTroupe(c.name);
    const figure = engine.createFigure({
      ...loaded.source(theme.particles.tone, imageColor(theme, loaded.composition)),
      size: dot,
      bindings: sizeCurve(dot),
      placement: { space: 'document', rect },
    });
    live.set(c.name, { troupe, figure });
    engine.recruit(troupe, count);
    engine.assign(troupe, figure, { arrival: ARRIVAL });
    engine.setBehavior(troupe, FORM, 150);
  }

  function place(c: Card): void {
    const l = live.get(c.name);
    if (engine && l) engine.updateFigure(l.figure, { placement: { space: 'document', rect: rectOf(c) } });
  }

  addEventListener('resize', () => cards.forEach(place));
  render();
}
