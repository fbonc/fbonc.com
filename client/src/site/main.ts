import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/newsreader/opsz-italic.css';
import '@fontsource-variable/inter';
import '@fontsource-variable/inter/wght-italic.css';
import '@fontsource/ibm-plex-mono/400.css';
import './site.css';

import type { Composition, LoadedComposition } from '../particles/director';
import { GALLERY, THEME } from './config';
import { PROJECTS } from './content/projects';
import { WRITINGS } from './content/writings';
import { fallbackGallery, fallbackObject } from './fallback';
import { Stage } from './stage';
import { THEMES, type Theme, type ThemeName } from './themes';
import { articleHtml, homeRail, workRail, writingsRail } from './views';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const site = $('site');
const rail = $('rail');
const stageEl = $('stage');
const stageBox = $('stage-box');
const caption = $('caption');
const article = $('article');
const entry = $('entry');
const fallbackHost = $('fallback');

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ----- Theme -----

let themeName: ThemeName = THEME;
{
  const requested = new URLSearchParams(location.search).get('theme');
  if (requested && requested in THEMES) themeName = requested as ThemeName;
}

function applyTheme(theme: Theme): void {
  const style = document.documentElement.style;
  for (const [key, value] of Object.entries(theme.colors)) style.setProperty(`--${key}`, value);
  style.setProperty('--font-text', theme.fonts.text);
  style.setProperty('--font-mono', theme.fonts.mono);
}

applyTheme(THEMES[themeName]);

// ----- Routes -----

type Route =
  | { view: 'home' }
  | { view: 'writings'; slug: string }
  | { view: 'work'; focus: number };

function parse(path: string): Route {
  const [, section, slug] = path.split('/');
  if (section === 'writings') {
    // Writings always has one open: the one asked for, or else the newest.
    return { view: 'writings', slug: WRITINGS.some((w) => w.slug === slug) ? slug : WRITINGS[0].slug };
  }
  if (section === 'work') {
    return { view: 'work', focus: Math.max(0, PROJECTS.findIndex((p) => p.slug === slug)) };
  }

  return { view: 'home' };
}

function navigate(path: string, replace = false): void {
  if (path === location.pathname) return;
  history[replace ? 'replaceState' : 'pushState'](null, '', path + location.search);
  void show(parse(path));
}

document.addEventListener('click', (e) => {
  const a = (e.target as Element).closest<HTMLAnchorElement>('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;

  e.preventDefault();
  navigate(new URL(a.href).pathname);
});

addEventListener('popstate', () => void show(parse(location.pathname)));

// ----- Text formations -----

let stage: Stage | undefined;

/**
 * Particles form the region's text, then hand off to it. Hidden right away, so the new text never flashes before
 * the particles arrive; it lays out with the final fonts before its glyphs are sampled.
 */
async function draw(region: string, el: HTMLElement, opts: { viewMargin?: number } = {}): Promise<void> {
  if (!stage) return;

  if (!reducedMotion) el.style.opacity = '0';
  await document.fonts.ready;
  await nextFrame();
  await stage.text(region, el, opts);
}

// ----- Views -----

let current: Route | undefined;
let stopFallback: (() => void) | undefined;
let articleSlug: string | undefined;

/**
 * Every change to text on screen goes through here. With particles, the old text turns into particles, `change`
 * swaps the DOM, and the particles burst and form the new text (or, with `reform: false`, go on to other shapes
 * and leave). Without them, the old text fades out quickly first.
 */
async function morph(region: string, el: HTMLElement, change: () => void, opts: { reform?: boolean; viewMargin?: number } = {}): Promise<void> {
  const showing = !el.hidden && el.childElementCount > 0;

  if (stage && showing) {
    await stage.text(region, el, { capture: true, viewMargin: opts.viewMargin });
  } else if (showing) {
    el.classList.add('is-leaving');
    await wait(reducedMotion ? 0 : 170);
    el.classList.remove('is-leaving');
  }

  change();
  if (opts.reform !== false) await draw(region, el, { viewMargin: opts.viewMargin });
}

async function setRail(view: Route['view'], html: string): Promise<void> {
  await morph('rail', rail, () => {
    rail.dataset.view = view;
    rail.innerHTML = html;
    rail.scrollTop = 0;
  });
}

async function show(route: Route): Promise<void> {
  const previous = current;
  current = route;

  document.title = titleFor(route);
  stageEl.classList.toggle('is-turnable', route.view === 'work' && !!stage);

  if (route.view === 'work') {
    const closing = closeArticle();
    if (previous?.view === 'work') {
      focusProject(route.focus);
    } else {
      await setRail('work', workRail(route.focus));
    }
    await closing;
    showProject(route.focus);
    stage?.releaseText('page');
    return;
  }

  if (route.view === 'writings') {
    if (previous?.view === 'writings') {
      for (const a of rail.querySelectorAll<HTMLAnchorElement>('.row')) {
        const on = a.pathname === `/writings/${route.slug}`;
        if (on) a.setAttribute('aria-current', 'page');
        else a.removeAttribute('aria-current');
      }
    } else {
      await setRail('writings', writingsRail(route.slug));
    }

    await openArticle(route.slug);
    return;
  }

  await Promise.all([closeArticle(), setRail('home', homeRail())]);
  showGallery();
  stage?.releaseText('page');
}

function titleFor(route: Route): string {
  const name = 'Felipe Bonchristiano';
  if (route.view === 'work') return `${PROJECTS[route.focus].name} — Notable work — ${name}`;
  if (route.view === 'writings') return `${WRITINGS.find((w) => w.slug === route.slug)!.title} — ${name}`;
  return name;
}

function showGallery(): void {
  if (stage) {
    stage.showGallery();
    return;
  }

  if (stopFallback && fallbackHost.dataset.kind === 'gallery') return;
  stopFallback?.();
  fallbackHost.dataset.kind = 'gallery';
  void fallbackGallery(fallbackHost, THEMES[themeName].particles.tone, (c, i) => setCaption(c, i)).then((stop) => (stopFallback = stop));
}

function showProject(index: number): void {
  const project = PROJECTS[index];
  setCaption(undefined);

  if (stage) {
    stage.showObject(project);
    return;
  }

  stopFallback?.();
  fallbackHost.dataset.kind = 'object';
  stopFallback = fallbackObject(fallbackHost, project.shape, THEMES[themeName].colors.ink);
}

/** Within the list the text stays real text: the project opens in place while its object forms beside it. */
function focusProject(index: number): void {
  rail.querySelectorAll<HTMLElement>('.project').forEach((li, i) => {
    const on = i === index;
    li.classList.toggle('is-focus', on);
    li.querySelector('.project-more')?.toggleAttribute('aria-hidden', !on);
    const head = li.querySelector('.row');
    if (on) head?.setAttribute('aria-current', 'page');
    else head?.removeAttribute('aria-current');
  });

  rail.querySelector('.project.is-focus')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// ----- Articles -----

async function openArticle(slug: string): Promise<void> {
  if (articleSlug === slug) return;

  const writing = WRITINGS.find((w) => w.slug === slug)!;
  articleSlug = slug;

  stopFallback?.();
  stopFallback = undefined;
  setCaption(undefined);

  // From the image, its particles become the first words of the page; from another article, its words do.
  stage?.hideStage();
  await morph('page', article, () => {
    article.innerHTML = articleHtml(writing);
    article.hidden = false;
    stageEl.classList.add('is-reading');
    site.classList.add('is-article');
    scrollTo({ top: 0, behavior: 'instant' });
  }, { viewMargin: 80 });
}

/** The article's words turn into particles, which whatever shows next takes; call `releaseText('page')` after. */
async function closeArticle(): Promise<void> {
  if (articleSlug === undefined) return;
  articleSlug = undefined;

  await morph('page', article, () => {
    article.hidden = true;
    article.innerHTML = '';
    stageEl.classList.remove('is-reading');
    site.classList.remove('is-article');
  }, { reform: false, viewMargin: 80 });
}

// ----- Caption -----

function setCaption(c: Composition | LoadedComposition | undefined, index?: number): void {
  const comp = c && 'composition' in c ? c.composition : c;
  caption.classList.remove('is-shown');

  if (!comp?.source) return;

  const s = comp.source;
  const at = index ?? galleryIndex(c as LoadedComposition);
  const credit = [s.author, s.year].filter(Boolean).join(', ');
  const title = s.url ? `<a href="${s.url}" target="_blank" rel="noopener">${s.title}</a>` : s.title;

  caption.innerHTML = `${title}${credit ? `, ${credit}` : ''}`;
  caption.setAttribute('aria-label', `Image ${at + 1} of ${GALLERY.length}: ${s.title}`);
  caption.classList.add('is-shown');
}

function galleryIndex(c: LoadedComposition): number {
  const name = c.url.match(/compositions\/([^/]+)\//)?.[1] ?? '';
  return Math.max(0, GALLERY.indexOf(name));
}

// Clicking the image shows the next one.
stageBox.addEventListener('click', () => {
  if (current && current.view !== 'work' && !articleSlug) stage?.nextImage();
});

// ----- Input -----

addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || !entry.hidden) return;
  if ((e.target as Element).closest('input, textarea, select')) return;

  if (current?.view === 'work') {
    const step = e.key === 'ArrowDown' || e.key === 'j' ? 1 : e.key === 'ArrowUp' || e.key === 'k' ? -1 : 0;
    if (step) {
      e.preventDefault();
      const next = (current.focus + step + PROJECTS.length) % PROJECTS.length;
      navigate(`/work/${PROJECTS[next].slug}`, true);
    }
  }

  if (e.key === 'ArrowRight' && current && current.view !== 'work' && !articleSlug) stage?.nextImage();
  if (e.key === 'Escape' && current?.view !== 'home') navigate('/');

  if (import.meta.env.DEV && e.key === 'T' && e.shiftKey) {
    const names = Object.keys(THEMES) as ThemeName[];
    themeName = names[(names.indexOf(themeName) + 1) % names.length];
    applyTheme(THEMES[themeName]);
    stage?.setTheme(THEMES[themeName]);
    console.info(`theme: ${themeName} (${THEMES[themeName].label})`);
  }
});

// Drag to turn the object in focus.
{
  let last: { x: number; y: number; t: number; vx: number } | undefined;

  stageBox.addEventListener('pointerdown', (e) => {
    if (current?.view !== 'work' || !stage) return;
    stageBox.setPointerCapture(e.pointerId);
    last = { x: e.clientX, y: e.clientY, t: performance.now(), vx: 0 };
  });
  stageBox.addEventListener('pointermove', (e) => {
    if (!last || !stage) return;
    const now = performance.now();
    const dx = e.clientX - last.x;
    const dy = e.clientY - last.y;
    stage.turnObject(dx, dy);
    last = { x: e.clientX, y: e.clientY, t: now, vx: (dx / Math.max(now - last.t, 1)) * 1000 };
  });
  const end = () => {
    if (!last || !stage) return;
    stage.releaseObject(performance.now() - last.t < 80 ? last.vx : 0);
    last = undefined;
  };
  stageBox.addEventListener('pointerup', end);
  stageBox.addEventListener('pointercancel', end);
}

document.addEventListener('visibilitychange', () => stage?.pause(document.hidden));

// ----- Start -----

function stageRegion() {
  const r = stageBox.getBoundingClientRect();
  return { x: r.left, y: r.top, w: Math.max(r.width, 1), h: Math.max(r.height, 1) };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** Waits for any key, click or tap on the entry. */
function waitForEntry(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      removeEventListener('keydown', onKey);
      entry.removeEventListener('pointerup', done);
      resolve();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key === 'Tab') return;
      done();
    };
    addEventListener('keydown', onKey);
    entry.addEventListener('pointerup', done);
  });
}

async function start(): Promise<void> {
  const area = innerWidth * innerHeight;
  const route = parse(location.pathname);
  const params = new URLSearchParams(location.search);

  // Every visit that lands on the home page starts with the entry; `?entry` forces it elsewhere, `?entry=0` skips it.
  const wantsEntry = params.get('entry') !== '0' && (params.has('entry') || route.view === 'home');

  stage = await Stage.create($('particles'), {
    theme: THEMES[themeName],
    reducedMotion,
    region: stageRegion,
    onCaption: (c) => setCaption(c),
  });
  document.documentElement.classList.toggle('has-particles', !!stage);

  const loading = stage?.load(PROJECTS, Math.round(Math.min(18_000, Math.max(4_000, area / 110))));

  if (stage && wantsEntry && !reducedMotion) {
    entry.hidden = false;
    entry.focus();
    await stage.startEntry(Math.round(Math.min(110_000, Math.max(30_000, area / 13))));
    await loading;
    await waitForEntry();

    // The field falls into step for a moment, then the site forms out of it.
    entry.classList.add('is-leaving');
    stage.settleEntry();
    await wait(1300);

    entry.hidden = true;
    await stage.finishEntry(() => show(route));
    return;
  }

  await loading;
  stage?.fill();
  await show(route);
}

void start();
