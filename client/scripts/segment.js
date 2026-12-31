// The subject of a picture, for the editor's background remover: BiRefNet lite (MIT) through transformers.js on
// the dev server's CPU, since browsers cap WebGPU below what the model needs and WASM runs out of memory.
const MODEL = 'onnx-community/BiRefNet_lite-ONNX';

let segmenter;

/** A PNG whose alpha is how much of each pixel is subject, the size of the given image. */
export async function subjectMatte(png) {
  const { pipeline, RawImage } = await import('@huggingface/transformers');
  segmenter ??= pipeline('background-removal', MODEL, { dtype: 'fp16', device: 'cpu' }).catch((err) => {
    segmenter = undefined;
    throw err;
  });

  const run = await segmenter;
  const out = await run(await RawImage.fromBlob(new Blob([png])));

  return out.toSharp().png().toBuffer();
}
