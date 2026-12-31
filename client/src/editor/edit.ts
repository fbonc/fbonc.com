import { galleryTransform, drawnRect, imageColor, imageCount, regionPlacement, visibleArea, type Rect } from '../site/gallery';
import { THEMES, applyTheme, type ThemeName } from '../site/themes';
import { homeRail } from '../site/views';
import { subjectMatte, similarColor } from './background';
import { activeMask, newDoc, saveDoc, siteGallery, type Doc } from './doc';
import { SOURCES, contentCrop, coverage, run, toPixels, type DensityMap, type Source } from './pipeline';
import type { Preview } from './preview';
import { button, check, choice, el, refresh, section, select, slider, text } from './ui';

type Tool = 'crop' | 'erase' | 'restore' | 'similar';

const PREVIEW_THEMES = Object.fromEntries(Object.entries(THEMES).map(([k, t]) => [k, t.label])) as Record<ThemeName, string>;

export async function editView(app: HTMLElement, preview: Preview | undefined, initial: Doc, themeName: ThemeName): Promise<void> {
  let doc = initial;
  let map: DensityMap | undefined;
  let density: ReturnType<typeof toPixels> | undefined;
  let theme = THEMES[themeName];
  let tool: Tool = 'crop';
  let brush = 24;
  let tolerance = 0.12;
  let showText = true;
  let gallery = await siteGallery();
  let inGallery = gallery.includes(doc.name);
  const undo: ImageData[] = [];

  // ----- Page: the site's home, with the image area -----

  const rail = el('aside', { class: 'rail', 'data-view': 'home' });
  rail.innerHTML = homeRail();
  const stageBox = el('div', { class: 'stage-box' });
  const site = el('div', { class: 'site' }, rail, el('main', { class: 'stage' }, stageBox));
  const outline = el('div', { class: 'outline' });
  const frame = el('div', { class: 'frame', title: 'Drag to move · scroll to scale · shift-drag or alt-scroll to rotate' }, outline);

  const region = (): Rect => {
    const r = stageBox.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  };

  // ----- Panel -----

  const status = el('p', { class: 'status' });
  const say = (msg: string, error = false) => {
    status.textContent = msg;
    status.classList.toggle('is-error', error);
  };

  const sourceView = el('canvas', { class: 'source-view' });
  const sourceWrap = el('div', { class: 'source-wrap' }, sourceView);
  const mapView = el('canvas', { class: 'map-view' });
  const stats = el('p', { class: 'stats' });
  const fileInput = el('input', { type: 'file', accept: 'image/*', hidden: true });

  const d = () => doc;
  const galleryBox = check('In the site gallery', () => inGallery, (v) => (inGallery = v));
  const p = () => d().pipeline;

  const panel = el('aside', { class: 'panel' },
    el('header', { class: 'panel-head' },
      el('a', { href: 'editor.html', class: 'back', text: '← Library' }),
      button('Save', () => void save(), 'primary'),
    ),
    status,
    section('Image',
      el('div', { class: 'buttons' }, button('Choose image…', () => fileInput.click()), fileInput),
      sourceWrap,
      el('div', { class: 'buttons' }, button('Remove background', () => void removeBackground(), 'primary')),
      choice<Tool>({ crop: 'Crop', erase: 'Erase', restore: 'Restore', similar: 'Similar color' }, () => tool, (t) => {
        tool = t;
        drawSource();
      }),
      slider('Brush', { min: 2, max: 120, step: 1, get: () => brush, set: (v) => (brush = v), hint: 'Erase and restore brush size, in screen px' }),
      slider('Tolerance', { min: 0.02, max: 0.5, step: 0.01, get: () => tolerance, set: (v) => (tolerance = v), hint: 'Similar color: how different a color can be and still be erased' }),
      el('div', { class: 'buttons' },
        button('Trim to shape', () => {
          if (!map) return;
          p().crop = contentCrop(map, p().crop);
          changed();
        }),
        button('Full image', () => {
          p().crop = [0, 0, 1, 1];
          changed();
        }),
        button('Clear mask', () => {
          pushUndo();
          const ctx = d().mask.getContext('2d')!;
          ctx.globalCompositeOperation = 'source-over';
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, d().mask.width, d().mask.height);
          d().masked = false;
          changed();
        }),
        button('Large view', () => {
          sourceWrap.classList.toggle('is-large');
          drawSource();
        }),
      ),
    ),
    section('Tone',
      select<Source>('Source', SOURCES, () => p().source, (v) => {
        p().source = v;
        changed();
      }),
      slider('Blur', { min: 0, max: 12, step: 0.5, get: () => p().blur, set: (v) => setP(() => (p().blur = v)) }),
      slider('Black', { min: 0, max: 1, step: 0.01, get: () => p().levels.black, set: (v) => setP(() => (p().levels.black = v)), hint: 'Values below this are empty' }),
      slider('White', { min: 0, max: 1, step: 0.01, get: () => p().levels.white, set: (v) => setP(() => (p().levels.white = v)), hint: 'Values above this are full' }),
      slider('Gamma', { min: 0.2, max: 3, step: 0.05, get: () => p().levels.gamma, set: (v) => setP(() => (p().levels.gamma = v)) }),
      slider('Solid', { min: 0, max: 1, step: 0.05, get: () => p().solid, set: (v) => setP(() => (p().solid = v)), hint: 'Fill the inside of the shape flat, keeping its edge soft' }),
      slider('Edge fade', { min: 0, max: 0.4, step: 0.01, get: () => p().edge.width, set: (v) => setP(() => (p().edge.width = v)), hint: 'Fade out near the crop, so cut edges are not straight' }),
      slider('Ragged', { min: 0, max: 1, step: 0.05, get: () => p().edge.roughness, set: (v) => setP(() => (p().edge.roughness = v)) }),
      slider('Tone', { min: 0.3, max: 3, step: 0.05, get: () => p().tone, set: (v) => setP(() => (p().tone = v)), hint: 'Exponent applied last: above 1 thins light areas' }),
      slider('Resolution', { min: 256, max: 2048, step: 64, get: () => p().resolution, set: (v) => setP(() => (p().resolution = v)) }),
      mapView,
    ),
    section('Dots',
      slider('Size', { min: 2, max: 16, step: 0.5, get: () => d().dot, set: (v) => setDots(() => (d().dot = v)), hint: 'Dot diameter where the map is full, CSS px' }),
      slider('Spacing', { min: 0.3, max: 1.5, step: 0.01, get: () => d().overlap, set: (v) => setDots(() => (d().overlap = v)), hint: 'Spacing where full, as a fraction of the size; under 1 the dots overlap into a mass' }),
      slider('Strength', { min: 0.2, max: 1, step: 0.01, get: () => d().strength, set: (v) => {
        d().strength = v;
        preview?.color(imageColor(theme, d()));
      }, hint: 'How dark the image is: below 1 it is mixed toward the page, so it sits behind the text' }),
      slider('Most dots', { min: 2000, max: 46000, step: 1000, get: () => d().count, set: (v) => setDots(() => (d().count = v)) }),
      slider('Spread', { min: 0, max: 0.05, step: 0.001, get: () => d().hold, set: (v) => {
        d().hold = v;
        preview?.spread(v);
      }, hint: 'How fast the light parts spread out while the image is shown, per second; the darkest barely move. Re-forms the preview to show it' }),
      stats,
    ),
    section('Place',
      el('p', { class: 'hint', text: 'On the page: drag to move, scroll to scale, shift-drag or alt-scroll to rotate. Relative to the image area right of the text.' }),
      slider('X', { min: -0.5, max: 1.5, step: 0.005, get: () => d().transform.x, set: (v) => setPlace(() => (d().transform.x = v)) }),
      slider('Y', { min: -0.5, max: 1.5, step: 0.005, get: () => d().transform.y, set: (v) => setPlace(() => (d().transform.y = v)) }),
      slider('Scale', { min: 0.1, max: 4, step: 0.01, get: () => d().transform.scale, set: (v) => setPlace(() => (d().transform.scale = v)) }),
      slider('Rotation°', { min: -180, max: 180, step: 0.5, get: () => (d().transform.rotation * 180) / Math.PI, set: (v) => setPlace(() => (d().transform.rotation = (v * Math.PI) / 180)) }),
      el('div', { class: 'buttons' }, button('Centre', () => setPlace(() => (d().transform = { x: 0.5, y: 0.5, scale: 1, rotation: 0, fit: 'contain' })))),
    ),
    section('Credit',
      text('Title', () => d().credit.title, (v) => (d().credit.title = v)),
      text('Author', () => d().credit.author, (v) => (d().credit.author = v)),
      text('Year', () => d().credit.year, (v) => (d().credit.year = v)),
      text('Link', () => d().credit.url, (v) => (d().credit.url = v), 'https://…'),
      text('License', () => d().credit.license, (v) => (d().credit.license = v)),
    ),
    section('Save as',
      text('Folder', () => d().name, (v) => {
        // The box follows the folder: saving over a folder the site shows keeps showing it.
        d().name = v;
        inGallery = gallery.includes(v);
        galleryBox.querySelector('input')!.checked = inGallery;
      }, 'lowercase-with-dashes'),
      galleryBox,
      el('p', { class: 'hint', text: 'Saves into public/compositions/<folder>. A new folder name makes a copy.' }),
    ),
    section('Preview',
      select<ThemeName>('Theme', PREVIEW_THEMES, () => themeName, (v) => {
        themeName = v;
        theme = THEMES[v];
        applyTheme(theme);
        preview?.color(imageColor(theme, d()));
      }),
      check('Show the text', () => showText, (v) => {
        showText = v;
        rail.style.visibility = v ? '' : 'hidden';
      }),
      el('div', { class: 'buttons' },
        button('Replay (R)', () => preview?.replay()),
        button('Hide panel (H)', () => document.body.classList.toggle('panel-hidden')),
        button('Panel to the other side', () => document.body.classList.toggle('panel-left')),
      ),
    ),
  );

  app.replaceChildren(site, frame, panel, el('div', { class: 'drop', text: 'Drop an image' }));
  if (!preview) say('No WebGPU here: the map and saving still work, but there is no live preview.', true);

  // ----- Updates -----

  let mapDirty = true;
  let placeDirty = true;
  let scheduled = false;

  function changed(): void {
    mapDirty = true;
    schedule();
  }
  function setP(fn: () => void): void {
    fn();
    changed();
  }
  function setDots(fn: () => void): void {
    fn();
    placeDirty = true;
    schedule();
  }
  function setPlace(fn: () => void): void {
    fn();
    placeDirty = true;
    schedule();
    refresh();
  }

  function schedule(): void {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(update);
  }

  function update(): void {
    scheduled = false;
    if (!doc) return;

    if (mapDirty) {
      map = run(doc.image, doc.pipeline, activeMask(doc));
      density = toPixels(map);
      drawMap();
      drawSource();
    }
    if (!map || !density) return;

    const aspect = map.width / map.height;
    const t = galleryTransform(doc.transform);
    const r = region();
    const cover = coverage(map);
    const count = imageCount(doc, cover, visibleArea(t, aspect, r));
    stats.textContent = `${map.width}×${map.height} map · ${(cover * 100).toFixed(1)}% filled · ${count.toLocaleString()} dots`;

    if (mapDirty || placeDirty) {
      preview?.show({ density, color: imageColor(theme, doc), dot: doc.dot, count, placement: regionPlacement(t, aspect, r), drift: doc.hold });
    }
    mapDirty = placeDirty = false;

    const box = drawnRect(t, aspect, r);
    Object.assign(outline.style, {
      left: `${box.x}px`,
      top: `${box.y}px`,
      width: `${box.w}px`,
      height: `${box.h}px`,
      transform: `rotate(${t.rotation}rad)`,
    });
  }

  addEventListener('resize', () => {
    placeDirty = true;
    schedule();
    drawSource();
  });

  // ----- Placement on the page -----

  let drag: { mode: 'move' | 'rotate'; x: number; y: number; t: Doc['transform']; angle: number } | undefined;

  const centre = () => {
    const b = outline.getBoundingClientRect();
    return [b.x + b.width / 2, b.y + b.height / 2];
  };

  frame.addEventListener('pointerdown', (e) => {
    if (!doc) return;
    frame.setPointerCapture(e.pointerId);
    const [cx, cy] = centre();
    drag = { mode: e.shiftKey ? 'rotate' : 'move', x: e.clientX, y: e.clientY, t: { ...doc.transform }, angle: Math.atan2(e.clientY - cy, e.clientX - cx) };
  });
  frame.addEventListener('pointermove', (e) => {
    if (!drag || !doc) return;
    const r = region();
    if (drag.mode === 'move') {
      doc.transform.x = drag.t.x + (e.clientX - drag.x) / r.w;
      doc.transform.y = drag.t.y + (e.clientY - drag.y) / r.h;
    } else {
      const [cx, cy] = centre();
      doc.transform.rotation = drag.t.rotation + Math.atan2(e.clientY - cy, e.clientX - cx) - drag.angle;
    }
    preview?.place(regionPlacement(galleryTransform(doc.transform), map ? map.width / map.height : 1, r));
    update();
  });
  const endDrag = () => {
    if (!drag) return;
    drag = undefined;
    setPlace(() => {});
  };
  frame.addEventListener('pointerup', endDrag);
  frame.addEventListener('pointercancel', endDrag);
  frame.addEventListener('wheel', (e) => {
    if (!doc) return;
    e.preventDefault();
    if (e.altKey) doc.transform.rotation += e.deltaY * 0.002;
    else doc.transform.scale = Math.min(8, Math.max(0.05, doc.transform.scale * Math.exp(-e.deltaY * 0.0015)));
    setPlace(() => {});
  }, { passive: false });

  // ----- Source view: crop and mask -----

  let view = { ox: 0, oy: 0, w: 1, h: 1 };

  function drawSource(): void {
    if (!doc) return;
    const ctx = sourceView.getContext('2d')!;
    const css = sourceView.getBoundingClientRect();
    const dpr = devicePixelRatio;
    sourceView.width = Math.max(1, Math.round(css.width * dpr));
    sourceView.height = Math.max(1, Math.round(css.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const k = Math.min(css.width / doc.image.width, css.height / doc.image.height);
    view = { w: doc.image.width * k, h: doc.image.height * k, ox: (css.width - doc.image.width * k) / 2, oy: (css.height - doc.image.height * k) / 2 };
    ctx.clearRect(0, 0, css.width, css.height);
    ctx.drawImage(doc.image, view.ox, view.oy, view.w, view.h);

    // Erased parts in red.
    const tint = new OffscreenCanvas(doc.mask.width, doc.mask.height);
    const t = tint.getContext('2d')!;
    t.fillStyle = 'rgba(220, 40, 40, 0.55)';
    t.fillRect(0, 0, tint.width, tint.height);
    t.globalCompositeOperation = 'destination-out';
    t.drawImage(doc.mask, 0, 0);
    ctx.drawImage(tint, view.ox, view.oy, view.w, view.h);

    // Outside the crop, dimmed.
    const [x0, y0, x1, y1] = doc.pipeline.crop;
    const cx = view.ox + x0 * view.w, cy = view.oy + y0 * view.h, cw = (x1 - x0) * view.w, ch = (y1 - y0) * view.h;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.rect(view.ox, view.oy, view.w, view.h);
    ctx.rect(cx, cy, cw, ch);
    ctx.fill('evenodd');
    ctx.strokeStyle = tool === 'crop' ? '#fff' : 'rgba(255, 255, 255, 0.5)';
    ctx.lineWidth = 1;
    ctx.strokeRect(cx + 0.5, cy + 0.5, cw - 1, ch - 1);
    if (tool === 'crop') {
      ctx.fillStyle = '#fff';
      for (const [hx, hy] of [[cx, cy], [cx + cw, cy], [cx, cy + ch], [cx + cw, cy + ch]]) ctx.fillRect(hx - 4, hy - 4, 8, 8);
    }
  }

  function drawMap(): void {
    if (!map) return;
    const ctx = mapView.getContext('2d')!;
    mapView.width = map.width;
    mapView.height = map.height;
    const px = toPixels(map);
    for (let i = 0; i < px.data.length; i += 4) px.data[i] = px.data[i + 1] = px.data[i + 2] = 255 - px.data[i];
    ctx.putImageData(new ImageData(px.data, px.width, px.height), 0, 0);
  }

  /** Pointer position as a fraction of the source image. */
  const toImage = (e: PointerEvent): [number, number] => {
    const b = sourceView.getBoundingClientRect();
    return [(e.clientX - b.x - view.ox) / view.w, (e.clientY - b.y - view.oy) / view.h];
  };

  let cropDrag: { edges: string; start: [number, number]; crop: Doc['pipeline']['crop'] } | undefined;
  let last: [number, number] | undefined;

  sourceView.addEventListener('pointerdown', (e) => {
    if (!doc) return;
    sourceView.setPointerCapture(e.pointerId);
    const [fx, fy] = toImage(e);

    if (tool === 'crop') {
      const [x0, y0, x1, y1] = doc.pipeline.crop;
      const near = 10 / view.w, nearY = 10 / view.h;
      let edges = '';
      if (Math.abs(fx - x0) < near) edges += 'l';
      if (Math.abs(fx - x1) < near) edges += 'r';
      if (Math.abs(fy - y0) < nearY) edges += 't';
      if (Math.abs(fy - y1) < nearY) edges += 'b';
      if (!edges) edges = fx > x0 && fx < x1 && fy > y0 && fy < y1 ? 'move' : 'new';
      cropDrag = { edges, start: [fx, fy], crop: [...doc.pipeline.crop] };
      return;
    }

    pushUndo();
    if (tool === 'similar') {
      eraseWith(similarColor(doc.image, doc.mask, fx, fy, tolerance));
      return;
    }
    last = [fx, fy];
    paint(fx, fy, fx, fy);
  });

  sourceView.addEventListener('pointermove', (e) => {
    if (!doc) return;
    const [fx, fy] = toImage(e);

    if (cropDrag) {
      const [sx, sy] = cropDrag.start;
      let [x0, y0, x1, y1] = cropDrag.crop;
      const dx = fx - sx, dy = fy - sy;
      if (cropDrag.edges === 'move') {
        const w = x1 - x0, h = y1 - y0;
        x0 = clamp(x0 + dx, 0, 1 - w); y0 = clamp(y0 + dy, 0, 1 - h);
        x1 = x0 + w; y1 = y0 + h;
      } else if (cropDrag.edges === 'new') {
        [x0, x1] = [Math.min(sx, fx), Math.max(sx, fx)].map((v) => clamp(v, 0, 1));
        [y0, y1] = [Math.min(sy, fy), Math.max(sy, fy)].map((v) => clamp(v, 0, 1));
      } else {
        if (cropDrag.edges.includes('l')) x0 = clamp(x0 + dx, 0, x1 - 0.01);
        if (cropDrag.edges.includes('r')) x1 = clamp(x1 + dx, x0 + 0.01, 1);
        if (cropDrag.edges.includes('t')) y0 = clamp(y0 + dy, 0, y1 - 0.01);
        if (cropDrag.edges.includes('b')) y1 = clamp(y1 + dy, y0 + 0.01, 1);
      }
      if (x1 - x0 > 0.005 && y1 - y0 > 0.005) doc.pipeline.crop = [x0, y0, x1, y1];
      drawSource();
      return;
    }

    if (last && e.buttons) {
      paint(last[0], last[1], fx, fy);
      last = [fx, fy];
    }
  });

  const endSource = () => {
    if (cropDrag) changed();
    cropDrag = undefined;
    last = undefined;
  };
  sourceView.addEventListener('pointerup', endSource);
  sourceView.addEventListener('pointercancel', endSource);

  function paint(ax: number, ay: number, bx: number, by: number): void {
    const m = d().mask;
    const ctx = m.getContext('2d')!;
    ctx.globalCompositeOperation = tool === 'erase' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = '#fff';
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1, brush * (m.width / view.w));
    ctx.beginPath();
    ctx.moveTo(ax * m.width, ay * m.height);
    ctx.lineTo(bx * m.width + 0.01, by * m.height);
    ctx.stroke();
    if (tool === 'erase') d().masked = true;
    changed();
  }

  /** Removes what `cut`'s alpha covers from the mask. */
  function eraseWith(cut: OffscreenCanvas): void {
    const ctx = d().mask.getContext('2d')!;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.drawImage(cut, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    d().masked = true;
    changed();
  }

  let removing = false;

  async function removeBackground(): Promise<void> {
    if (removing) return;
    removing = true;
    try {
      say('Finding the subject… the first time downloads the model (115 MB) into the dev server, about a minute.');
      const matte = await subjectMatte(d().image, d().mask);
      pushUndo();
      const m = d().mask;
      const ctx = m.getContext('2d')!;
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(matte, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      d().masked = true;
      changed();
      say('Background removed. Erase or restore to touch it up; ⌘Z undoes it.');
    } catch (err) {
      console.error(err);
      say(`Couldn't remove the background: ${(err as Error).message}`, true);
    } finally {
      removing = false;
    }
  }

  function pushUndo(): void {
    const m = d().mask;
    undo.push(m.getContext('2d')!.getImageData(0, 0, m.width, m.height));
    if (undo.length > 30) undo.shift();
  }

  // ----- Files, keys and saving -----

  async function load(file: Blob): Promise<void> {
    // A new image for the open composition: its settings stay, its crop and mask start over.
    const fresh = await newDoc(file);
    doc = { ...doc, image: fresh.image, imageFile: fresh.imageFile, mask: fresh.mask, masked: false, pipeline: { ...doc.pipeline, crop: [0, 0, 1, 1] } };
    undo.length = 0;
    refresh();
    changed();
  }

  fileInput.addEventListener('change', () => fileInput.files?.[0] && void load(fileInput.files[0]));
  addEventListener('dragover', (e) => {
    e.preventDefault();
    document.body.classList.add('is-dropping');
  });
  addEventListener('dragleave', () => document.body.classList.remove('is-dropping'));
  addEventListener('drop', (e) => {
    e.preventDefault();
    document.body.classList.remove('is-dropping');
    const file = e.dataTransfer?.files[0];
    if (file?.type.startsWith('image/')) void load(file);
  });

  addEventListener('keydown', (e) => {
    const typing = e.target instanceof HTMLInputElement && e.target.type !== 'range' && e.target.type !== 'checkbox';
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault();
      void save();
    } else if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !typing) {
      const prev = undo.pop();
      if (prev) {
        doc.mask.getContext('2d')!.putImageData(prev, 0, 0);
        doc.masked = true;
        changed();
      }
    } else if (!typing && e.key === 'h') {
      document.body.classList.toggle('panel-hidden');
    } else if (!typing && e.key === 'r') {
      preview?.replay();
    }
  });

  async function save(): Promise<void> {
    if (!doc || !map) return say('Nothing to save yet: choose an image.', true);
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(doc.name)) return say('The folder name takes lowercase letters, digits and dashes.', true);

    gallery = await siteGallery();
    const next = gallery.filter((n) => n !== doc.name);
    if (inGallery) next.splice(gallery.includes(doc.name) ? gallery.indexOf(doc.name) : next.length, 0, doc.name);

    say('Saving…');
    try {
      await saveDoc(doc, map, next);
      gallery = next;
      history.replaceState(null, '', `?edit=${doc.name}`);
      const at = next.indexOf(doc.name);
      const shown = at >= 0 ? `shown in the site gallery, ${at + 1} of ${next.length}` : 'not in the site gallery';
      say(`Saved to public/compositions/${doc.name}, ${shown}.${next.length ? '' : ' The gallery is empty, so the site shows no image.'}`, !next.length);
    } catch (err) {
      say(`Not saved: ${(err as Error).message}`, true);
    }
  }

  requestAnimationFrame(() => {
    drawSource();
    changed();
  });
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
