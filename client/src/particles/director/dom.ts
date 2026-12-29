import type { MapFigureSource, Unsub, Vec2 } from '../core';

export type DomEvent =
  | { type: 'click'; name: string; position: Vec2 }        // viewport CSS px
  | { type: 'visible' | 'hidden'; name: string; ratio: number }
  | { type: 'layoutChanged'; name: string }
  | { type: 'scroll'; y: number; velocity: number };

export type ViewState = { size: Vec2; dpr: number; scroll: Vec2 };

export type BindOptions = {
  /** Watch the element's layout, so text figures sampled from it can be rebuilt. */
  text?: boolean;
  events?: ('click' | 'visible')[];
  /** Particle diameter for its text figure, CSS px. */
  dot?: number;
};

export type SampleOptions = {
  /** Only the part within the viewport, grown by this many px; default the whole element. */
  viewMargin?: number;
  /** Mask pixels per CSS px; default 2, lower for very large elements. */
  scale?: number;
};

/** Masks larger than this many pixels are drawn at a lower scale. */
const MAX_MASK_PIXELS = 7_000_000;

type Bound = { el: Element; opts: BindOptions; cleanup: (() => void)[] };

const MAX_DPR = 2;

/** The only module that touches the page: turns bound elements into figure sources and DOM events into director events. */
export class DomAdapter {
  private bound = new Map<string, Bound>();
  private eventListeners = new Set<(e: DomEvent) => void>();
  private viewListeners = new Set<(v: ViewState) => void>();
  private lastScroll = { y: scrollY, t: performance.now() };

  constructor() {
    const emitView = () => {
      const view = this.view();
      for (const cb of this.viewListeners) cb(view);
    };

    addEventListener('resize', emitView);
    addEventListener('scroll', () => {
      const now = performance.now();
      const velocity = ((scrollY - this.lastScroll.y) / Math.max(now - this.lastScroll.t, 1)) * 1000;
      this.lastScroll = { y: scrollY, t: now };

      emitView();
      this.emit({ type: 'scroll', y: scrollY, velocity });
    }, { passive: true });

    void document.fonts?.ready.then(() => {
      for (const [name, b] of this.bound) {
        if (b.opts.text) this.emit({ type: 'layoutChanged', name });
      }
    });
  }

  view(): ViewState {
    return {
      size: [innerWidth, innerHeight],
      dpr: Math.min(devicePixelRatio || 1, MAX_DPR),
      scroll: [scrollX, scrollY],
    };
  }

  bind(name: string, el: Element, opts: BindOptions = {}): void {
    this.unbind(name);

    const b: Bound = { el, opts, cleanup: [] };
    this.bound.set(name, b);

    if (opts.events?.includes('click')) {
      const onClick = (e: Event) => {
        const { clientX, clientY } = e as MouseEvent;
        this.emit({ type: 'click', name, position: [clientX, clientY] });
      };
      el.addEventListener('click', onClick);
      b.cleanup.push(() => el.removeEventListener('click', onClick));
    }

    if (opts.events?.includes('visible')) {
      const io = new IntersectionObserver(([entry]) => {
        this.emit({ type: entry.isIntersecting ? 'visible' : 'hidden', name, ratio: entry.intersectionRatio });
      }, { threshold: [0, 0.25] });
      io.observe(el);
      b.cleanup.push(() => io.disconnect());
    }

    if (opts.text) {
      let first = true;
      const ro = new ResizeObserver(() => {
        if (first) {
          first = false;
          return;
        }
        this.emit({ type: 'layoutChanged', name });
      });
      ro.observe(el);
      b.cleanup.push(() => ro.disconnect());
    }
  }

  unbind(name: string): void {
    const b = this.bound.get(name);
    if (!b) return;

    for (const fn of b.cleanup) fn();
    this.bound.delete(name);
  }

  element(name: string): Element | undefined {
    return this.bound.get(name)?.el;
  }

  /** A glyph mask of the element's text, as laid out now, in document space. */
  sample(name: string, opts: SampleOptions = {}): MapFigureSource | undefined {
    const b = this.bound.get(name);
    if (!b) return undefined;

    const box = b.el.getBoundingClientRect();
    let left = box.left;
    let top = box.top;
    let right = box.right;
    let bottom = box.bottom;

    if (opts.viewMargin !== undefined) {
      top = Math.max(top, -opts.viewMargin);
      bottom = Math.min(bottom, innerHeight + opts.viewMargin);
      left = Math.max(left, -opts.viewMargin);
      right = Math.min(right, innerWidth + opts.viewMargin);
    }

    if (bottom <= top || right <= left) return undefined;

    const width = Math.ceil(right - left);
    const height = Math.ceil(bottom - top);
    const scale = Math.min(opts.scale ?? 2, Math.sqrt(MAX_MASK_PIXELS / (width * height)));
    const pw = Math.max(1, Math.round(width * scale));
    const ph = Math.max(1, Math.round(height * scale));

    const canvas = new OffscreenCanvas(pw, ph);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(pw / width, ph / height);
    drawRules(ctx, b.el, left, top);
    drawText(ctx, b.el, left, top, width, height);

    // Each pixel keeps its element's color, so one figure carries every color in the element.
    const pixels = { width: pw, height: ph, data: ctx.getImageData(0, 0, pw, ph).data };
    const fixed = isFixed(b.el);

    return {
      kind: 'map',
      density: pixels,
      densityChannel: 'alpha',
      color: pixels,
      size: b.opts.dot,
      placement: fixed
        ? { space: 'screen', rect: { x: left, y: top, w: width, h: height } }
        : { space: 'document', rect: { x: left + scrollX, y: top + scrollY, w: width, h: height } },
    };
  }

  /** How much glyph ink the element has, in CSS px², from a sample. */
  static inkArea(source: MapFigureSource): number {
    const d = source.density as { width: number; height: number; data: Uint8ClampedArray };
    const rect = (source.placement as { rect: { w: number; h: number } }).rect;
    let ink = 0;
    for (let i = 3; i < d.data.length; i += 4) ink += d.data[i];

    return (ink / 255) * ((rect.w * rect.h) / (d.width * d.height));
  }

  /** Fades the element; it stays in the accessibility tree throughout. */
  async crossfade(name: string, dir: 'in' | 'out', ms: number): Promise<void> {
    const el = this.bound.get(name)?.el as HTMLElement | undefined;
    if (!el) return;

    const from = Number(getComputedStyle(el).opacity);
    const to = dir === 'in' ? 1 : 0;
    el.style.opacity = String(to);
    await el.animate([{ opacity: from }, { opacity: to }], { duration: ms, easing: 'ease-out' }).finished.catch(() => {});
  }

  setOpacity(name: string, value: number): void {
    const el = this.bound.get(name)?.el as HTMLElement | undefined;
    if (el) el.style.opacity = String(value);
  }

  onEvent(cb: (e: DomEvent) => void): Unsub {
    this.eventListeners.add(cb);
    return () => this.eventListeners.delete(cb);
  }

  onView(cb: (v: ViewState) => void): Unsub {
    this.viewListeners.add(cb);
    cb(this.view());
    return () => this.viewListeners.delete(cb);
  }

  private emit(e: DomEvent): void {
    for (const cb of this.eventListeners) cb(e);
  }
}

// ----- Text sampling -----

/** Whether the element or an ancestor is fixed or sticky, so it stays put when the page scrolls. */
function isFixed(el: Element): boolean {
  for (let e: Element | null = el; e; e = e.parentElement) {
    const position = getComputedStyle(e).position;
    if (position === 'fixed' || position === 'sticky') return true;
  }

  return false;
}

/** Borders become lines of particles too: each visible side of every element in the tree. */
function drawRules(ctx: OffscreenCanvasRenderingContext2D, root: Element, left: number, top: number): void {
  for (const el of [root, ...root.querySelectorAll('*')]) {

    const style = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const sides = [
      ['Top', r.left, r.top, r.width, 0],
      ['Bottom', r.left, r.bottom, r.width, 0],
      ['Left', r.left, r.top, 0, r.height],
      ['Right', r.right, r.top, 0, r.height],
    ] as const;

    for (const [side, x, y, w, h] of sides) {
      const width = parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`));
      if (!width || style.getPropertyValue(`border-${side.toLowerCase()}-style`) === 'none') continue;

      ctx.fillStyle = style.getPropertyValue(`border-${side.toLowerCase()}-color`);
      const along = Math.max(width, 1);
      ctx.fillRect(x - left - (side === 'Right' ? along : 0), y - top - (side === 'Bottom' ? along : 0), w || along, h || along);
    }
  }
}

/** The box an ancestor (up to root) clips its overflow to, if any: collapsed sections hide their text this way. */
function clipRect(el: Element, root: Element): DOMRect | undefined {
  for (let e: Element | null = el; e && e !== root.parentElement; e = e.parentElement) {
    const overflow = getComputedStyle(e).overflowY;
    if (overflow === 'hidden' || overflow === 'clip') return e.getBoundingClientRect();
  }

  return undefined;
}

function transformText(text: string, transform: string): string {
  if (transform === 'uppercase') return text.toUpperCase();
  if (transform === 'lowercase') return text.toLowerCase();
  return text;
}

/** Redraws each word of the element's text where the browser laid it out, relative to (left, top) in the viewport. */
function drawText(
  ctx: OffscreenCanvasRenderingContext2D,
  root: Element,
  left: number,
  top: number,
  width: number,
  height: number,
): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const word = /\S+/g;

  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement;
    if (!parent) continue;

    const style = getComputedStyle(parent);
    if (style.visibility === 'hidden' || style.display === 'none') continue;

    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    ctx.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
    ctx.fillStyle = style.color;
    ctx.textBaseline = 'alphabetic';

    const clip = clipRect(parent, root);
    const text = node.data;
    for (const match of text.matchAll(word)) {
      range.setStart(node, match.index!);
      range.setEnd(node, match.index! + match[0].length);

      // A word broken across lines has a rect per piece; drawing the whole word into the first is close enough.
      const rect = range.getClientRects()[0];
      if (!rect || rect.bottom < top || rect.top > top + height || rect.right < left || rect.left > left + width) continue;
      if (clip && (rect.bottom <= clip.top + 1 || rect.top >= clip.bottom - 1)) continue;

      const word = transformText(match[0], style.textTransform);
      const metrics = ctx.measureText(word);
      const ascent = metrics.fontBoundingBoxAscent;
      const descent = metrics.fontBoundingBoxDescent;
      const y = rect.top - top + (rect.height - (ascent + descent)) / 2 + ascent;
      const fit = metrics.width > 0 ? rect.width / metrics.width : 1;

      ctx.save();
      ctx.translate(rect.left - left, y);
      ctx.scale(Math.min(Math.max(fit, 0.8), 1.25), 1);
      ctx.fillText(word, 0, 0);
      ctx.restore();
    }
  }
}
