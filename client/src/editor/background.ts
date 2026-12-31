// Masks for the parts of a picture that aren't its subject: a segmentation model for the whole background, run by
// the dev server (scripts/segment.js), and a flood fill of similar color for a patch it missed.

const MODEL_SIDE = 1024;

/** How much of each pixel is subject, 0 to 1, as an alpha channel the size of the mask. */
export async function subjectMatte(image: ImageBitmap, mask: OffscreenCanvas): Promise<OffscreenCanvas> {
  const k = Math.min(1, MODEL_SIDE / Math.max(image.width, image.height));
  const input = new OffscreenCanvas(Math.round(image.width * k), Math.round(image.height * k));
  input.getContext('2d')!.drawImage(image, 0, 0, input.width, input.height);

  const res = await fetch('/__editor/segment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image: await dataUrl(await input.convertToBlob({ type: 'image/png' })) }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `segment: ${res.status}`);

  const cut = await createImageBitmap(await (await fetch(body.matte)).blob());
  const matte = new OffscreenCanvas(mask.width, mask.height);
  const ctx = matte.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cut, 0, 0, matte.width, matte.height);

  return matte;
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}

/**
 * The pixels connected to (fx, fy), as fractions of the image, whose color is within `tolerance` (0 to 1) of the
 * color there, as an alpha mask the size of `mask` with a soft edge.
 */
export function similarColor(image: ImageBitmap, mask: OffscreenCanvas, fx: number, fy: number, tolerance: number): OffscreenCanvas {
  const { width, height } = mask;
  const src = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
  src.drawImage(image, 0, 0, width, height);
  const px = src.getImageData(0, 0, width, height).data;

  const sx = Math.min(width - 1, Math.max(0, Math.floor(fx * width)));
  const sy = Math.min(height - 1, Math.max(0, Math.floor(fy * height)));
  const seed = (sy * width + sx) * 4;
  const [r0, g0, b0] = [px[seed], px[seed + 1], px[seed + 2]];
  const limit = (tolerance * 255) ** 2 * 3;
  const near = (i: number) => {
    const dr = px[i * 4] - r0, dg = px[i * 4 + 1] - g0, db = px[i * 4 + 2] - b0;
    return dr * dr + dg * dg + db * db <= limit;
  };

  const hit = new Uint8Array(width * height);
  const stack = [sy * width + sx];
  hit[stack[0]] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % width;
    for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
      if (j < 0 || j >= hit.length || hit[j] || !near(j)) continue;
      hit[j] = 1;
      stack.push(j);
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < hit.length; i++) rgba.set([255, 255, 255, hit[i] * 255], i * 4);
  const out = new OffscreenCanvas(width, height);
  const ctx = out.getContext('2d')!;
  ctx.filter = `blur(${Math.max(1, width / 600)}px)`;
  const flat = new OffscreenCanvas(width, height);
  flat.getContext('2d')!.putImageData(new ImageData(rgba, width, height), 0, 0);
  ctx.drawImage(flat, 0, 0);

  return out;
}
