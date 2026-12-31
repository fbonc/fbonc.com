import type { Composition } from '../particles/director';
import type { Transform } from '../site/gallery';
import { defaultPipeline, halftone, toPixels, type DensityMap, type Pipeline } from './pipeline';
import { sizeCurve } from './preview';

export type Credit = { title: string; author: string; year: string; url: string; license: string };

/** Everything the editor knows about one composition while it's open. */
export type Doc = {
  name: string;
  image: ImageBitmap;
  /** Where the image is saved: a picture as `source.jpg`; a density map, from before the editor, as `base.png`. */
  imageFile: 'source.jpg' | 'base.png';
  /** Covers the source image: opaque keeps, transparent erases. */
  mask: OffscreenCanvas;
  /** Whether anything is erased; the pipeline and saving skip the mask otherwise. */
  masked: boolean;
  pipeline: Pipeline;
  dot: number;
  overlap: number;
  strength: number;
  count: number;
  transform: Transform;
  hold: number;
  credit: Credit;
};

/** What the editor writes into a composition's `editor` block, to open it again. */
type EditorBlock = { tool: 'editor'; image: string; mask?: string; pipeline: Pipeline };

const MASK_SIDE = 2048;
const SOURCE_SIDE = 2400;

export async function listCompositions(): Promise<string[]> {
  return (await getJson<{ names: string[] }>('/__editor/compositions')).names;
}

export async function siteGallery(): Promise<string[]> {
  return (await getJson<{ gallery: string[] }>('/compositions/index.json')).gallery;
}

export async function openDoc(name: string): Promise<Doc> {
  const base = `/compositions/${name}/`;
  const c = await getJson<Composition>(`${base}composition.json`);
  const block = c.editor as EditorBlock | undefined;
  const fromEditor = block?.tool === 'editor';

  // Compositions baked before the editor open from their density map, as a map source.
  const image = await bitmap(base + (fromEditor ? block.image : c.density.ink));
  const mask = blankMask(image);
  const masked = Boolean(fromEditor && block.mask);
  if (masked) {
    const ctx = mask.getContext('2d')!;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(await bitmap(base + block!.mask!), 0, 0, mask.width, mask.height);
    ctx.globalCompositeOperation = 'source-over';
  }

  return {
    name,
    image,
    imageFile: fromEditor ? block.image as Doc['imageFile'] : 'base.png',
    mask,
    masked,
    pipeline: fromEditor ? { ...defaultPipeline(), ...block.pipeline } : { ...defaultPipeline('map'), resolution: Math.max(image.width, image.height) },
    dot: c.dot ?? 8,
    overlap: c.overlap ?? 0.62,
    strength: c.strength ?? 1,
    count: c.count,
    transform: c.transform,
    hold: c.hold?.scaleRatePerSec ?? 0.003,
    credit: { title: '', author: '', year: '', url: '', license: '', ...c.source },
  };
}

export async function newDoc(file: Blob): Promise<Doc> {
  const image = await createImageBitmap(file);
  const base = (file instanceof File ? file.name : 'image').replace(/\.[^.]+$/, '');

  return {
    name: base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'image',
    image,
    imageFile: 'source.jpg',
    mask: blankMask(image),
    masked: false,
    pipeline: defaultPipeline('darkness'),
    dot: 8,
    overlap: 0.62,
    strength: 0.7,
    count: 42_000,
    transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, fit: 'contain' },
    hold: 0.003,
    credit: { title: '', author: '', year: '', url: '', license: 'Public domain' },
  };
}

function blankMask(image: ImageBitmap): OffscreenCanvas {
  const k = Math.min(1, MASK_SIDE / Math.max(image.width, image.height));
  const mask = new OffscreenCanvas(Math.round(image.width * k), Math.round(image.height * k));
  const ctx = mask.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, mask.width, mask.height);

  return mask;
}

export function activeMask(doc: Doc): OffscreenCanvas | undefined {
  return doc.masked ? doc.mask : undefined;
}

export async function saveDoc(doc: Doc, map: DensityMap, gallery?: string[]): Promise<void> {
  const mask = activeMask(doc);
  const density = new OffscreenCanvas(map.width, map.height);
  const px = toPixels(map);
  density.getContext('2d')!.putImageData(new ImageData(px.data, px.width, px.height), 0, 0);

  const k = Math.min(1, SOURCE_SIDE / Math.max(doc.image.width, doc.image.height));
  const source = new OffscreenCanvas(Math.round(doc.image.width * k), Math.round(doc.image.height * k));
  source.getContext('2d')!.drawImage(doc.image, 0, 0, source.width, source.height);

  const files: Record<string, string> = {
    'density.png': await dataUrl(density, 'image/png'),
    'fallback.png': await dataUrl(halftone(map), 'image/png'),
    [doc.imageFile]: doc.imageFile === 'base.png' ? await dataUrl(source, 'image/png') : await dataUrl(source, 'image/jpeg', 0.9),
  };
  if (mask) files['mask.png'] = await dataUrl(mask, 'image/png');

  const credit = Object.fromEntries(Object.entries(doc.credit).filter(([, v]) => v.trim()));
  const editor: EditorBlock = { tool: 'editor', image: doc.imageFile, ...(mask ? { mask: 'mask.png' } : {}), pipeline: doc.pipeline };
  const composition: Composition = {
    version: 1,
    density: { ink: 'density.png', light: 'density.png' },
    fallback: { ink: 'fallback.png', light: 'fallback.png' },
    transform: doc.transform,
    count: doc.count,
    dot: doc.dot,
    overlap: doc.overlap,
    strength: doc.strength,
    bindings: sizeCurve(doc.dot),
    hold: { scaleRatePerSec: doc.hold },
    source: credit.title ? (credit as Composition['source']) : undefined,
    editor,
  };

  await postJson('/__editor/save', { name: doc.name, composition, files, gallery });
}

export async function saveGallery(gallery: string[]): Promise<void> {
  await postJson('/__editor/gallery', { gallery });
}

// ----- Helpers -----

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);

  return res.json() as Promise<T>;
}

async function postJson(url: string, body: unknown): Promise<void> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `${url}: ${res.status}`);
}

async function bitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);

  return createImageBitmap(await res.blob());
}

async function dataUrl(canvas: OffscreenCanvas, type: string, quality?: number): Promise<string> {
  const blob = await canvas.convertToBlob({ type, quality });

  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}
