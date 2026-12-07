import sharp from 'sharp';

export const EDIT_WIDTH = 1536;
export const EDIT_HEIGHT = 768;
const MAX_PIXELS = 16_777_216;

export class ImproveInputError extends Error {}

export type ImproveSource = {
  width: number;
  height: number;
  rgba: Buffer;
  selection: Buffer;
};

export async function decodeImproveInputs(image: Buffer, mask: Buffer): Promise<ImproveSource> {
  const imageMeta = await sharp(image, { limitInputPixels: MAX_PIXELS }).metadata();
  const maskMeta = await sharp(mask, { limitInputPixels: MAX_PIXELS }).metadata();
  if (!['png', 'jpeg', 'webp'].includes(imageMeta.format ?? '')) {
    throw new ImproveInputError('The panorama must be a PNG, JPEG, or WebP image.');
  }
  if (maskMeta.format !== 'png' || !maskMeta.hasAlpha) {
    throw new ImproveInputError('The selection mask must be a PNG with an alpha channel.');
  }
  const decoded = await sharp(image, { limitInputPixels: MAX_PIXELS }).rotate().toColourspace('srgb')
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = decoded.info;
  if (width !== height * 2 || width * height > MAX_PIXELS) {
    throw new ImproveInputError('Improve requires a 2:1 panorama of at most 16 megapixels.');
  }
  if (maskMeta.width !== width || maskMeta.height !== height) {
    throw new ImproveInputError('The mask dimensions must match the panorama.');
  }
  const selection = await sharp(mask, { limitInputPixels: MAX_PIXELS }).extractChannel('alpha').raw().toBuffer();
  let selected = 0;
  for (const alpha of selection) if (alpha > 0) selected += 1;
  if (!selected || selected >= width * height * 0.45) {
    throw new ImproveInputError('Select a smaller, non-empty area of the panorama.');
  }
  return { width, height, rgba: decoded.data, selection };
}

export function chooseSafeSeam(selection: Uint8Array, width: number, height: number): number {
  const used = new Uint8Array(width);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (selection[y * width + x] > 0) used[x] = 1;
  }
  let bestStart = 0, bestLength = 0, start = 0, length = 0;
  for (let index = 0; index < width * 2; index += 1) {
    if (!used[index % width]) {
      if (!length) start = index;
      length = Math.min(width, length + 1);
      if (length > bestLength) { bestStart = start; bestLength = length; }
    } else length = 0;
  }
  if (bestLength < Math.max(4, Math.ceil(width * 0.01))) {
    throw new ImproveInputError('Select a more localized area so the panorama seam can be preserved.');
  }
  return (bestStart + Math.floor(bestLength / 2)) % width;
}

export function rollPixels(input: Uint8Array, width: number, height: number, channels: number, shift: number): Buffer {
  const output = Buffer.alloc(input.length);
  const offset = ((shift % width) + width) % width;
  for (let y = 0; y < height; y += 1) {
    const row = y * width * channels;
    const split = offset * channels;
    output.set(input.subarray(row + split, row + width * channels), row);
    output.set(input.subarray(row, row + split), row + (width - offset) * channels);
  }
  return output;
}

export async function prepareOpenAiEdit(source: ImproveSource) {
  const seam = chooseSafeSeam(source.selection, source.width, source.height);
  const rolledImage = rollPixels(source.rgba, source.width, source.height, 4, seam);
  const rolledMask = rollPixels(source.selection, source.width, source.height, 1, seam);
  const image = await sharp(rolledImage, { raw: { width: source.width, height: source.height, channels: 4 } })
    .resize(EDIT_WIDTH, EDIT_HEIGHT, { fit: 'fill' }).png().toBuffer();
  const selection = await sharp(rolledMask, { raw: { width: source.width, height: source.height, channels: 1 } })
    .resize(EDIT_WIDTH, EDIT_HEIGHT, { kernel: 'nearest' }).toColourspace('b-w').raw().toBuffer();
  const maskRgba = Buffer.alloc(EDIT_WIDTH * EDIT_HEIGHT * 4, 255);
  for (let index = 0; index < selection.length; index += 1) {
    maskRgba[index * 4 + 3] = selection[index] > 0 ? 0 : 255;
  }
  const mask = await sharp(maskRgba, { raw: { width: EDIT_WIDTH, height: EDIT_HEIGHT, channels: 4 } }).png().toBuffer();
  if (mask.length >= 4 * 1024 * 1024) throw new ImproveInputError('The generated edit mask exceeds the API size limit.');
  return { image, mask, selection, seam };
}

export async function checkAlignment(sourcePng: Buffer, editedPng: Buffer, selection: Buffer): Promise<string[]> {
  const meta = await sharp(editedPng).metadata();
  if (meta.width !== EDIT_WIDTH || meta.height !== EDIT_HEIGHT) {
    throw new ImproveInputError('The edited image has unexpected geometry. No changes were applied.');
  }
  const width = 192, height = 96;
  const [original, edited, mask] = await Promise.all([
    sharp(sourcePng).resize(width, height).removeAlpha().raw().toBuffer(),
    sharp(editedPng).resize(width, height).removeAlpha().raw().toBuffer(),
    sharp(selection, { raw: { width: EDIT_WIDTH, height: EDIT_HEIGHT, channels: 1 } }).resize(width, height).blur(2).toColourspace('b-w').raw().toBuffer()
  ]);
  const scores: Array<{ dx: number; dy: number; score: number }> = [];
  for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
    let total = 0, count = 0;
    for (let y = 3; y < height - 3; y += 2) for (let x = 3; x < width - 3; x += 2) {
      if (mask[y * width + x] > 2 || mask[(y + dy) * width + x + dx] > 2) continue;
      const sourceIndex = (y * width + x) * 3;
      const editedIndex = ((y + dy) * width + x + dx) * 3;
      for (let channel = 0; channel < 3; channel += 1) total += Math.abs(original[sourceIndex + channel] - edited[editedIndex + channel]);
      count += 3;
    }
    scores.push({ dx, dy, score: count ? total / count : 255 });
  }
  const zero = scores.find((score) => score.dx === 0 && score.dy === 0)!;
  const best = scores.reduce((a, b) => a.score <= b.score ? a : b);
  if ((best.dx || best.dy) && zero.score - best.score > 3 && best.score < zero.score * 0.85) {
    throw new ImproveInputError('The AI result appears shifted relative to the panorama. No changes were applied.');
  }
  return zero.score > 45 ? ['The surrounding AI image differs substantially. Inspect alignment and lighting before accepting.'] : [];
}

function featherInsideMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const horizontal = new Uint8Array(mask.length);
  const output = new Uint8Array(mask.length);
  const span = radius * 2 + 1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    for (let dx = -radius; dx <= radius; dx += 1) sum += mask[row + ((dx + width) % width)];
    for (let x = 0; x < width; x += 1) {
      horizontal[row + x] = Math.round(sum / span);
      sum += mask[row + ((x + radius + 1) % width)] - mask[row + ((x - radius + width) % width)];
    }
  }
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let dy = -radius; dy <= radius; dy += 1) sum += horizontal[Math.max(0, Math.min(height - 1, dy)) * width + x];
    for (let y = 0; y < height; y += 1) {
      const index = y * width + x;
      output[index] = Math.round(mask[index] * (sum / span) / 255);
      sum += horizontal[Math.min(height - 1, y + radius + 1) * width + x] -
        horizontal[Math.max(0, y - radius) * width + x];
    }
  }
  return output;
}

export async function compositeImprovement(source: ImproveSource, editedPng: Buffer, seam: number) {
  const resized = await sharp(editedPng).resize(source.width, source.height, { fit: 'fill' })
    .toColourspace('srgb').ensureAlpha().raw().toBuffer();
  const edited = rollPixels(resized, source.width, source.height, 4, -seam);
  const radius = Math.max(1, Math.min(8, Math.round(source.width / 768)));
  const weights = featherInsideMask(source.selection, source.width, source.height, radius);
  const result = Buffer.from(source.rgba);
  for (let index = 0; index < weights.length; index += 1) {
    const weight = weights[index] / 255;
    if (!weight) continue;
    for (let channel = 0; channel < 3; channel += 1) {
      const offset = index * 4 + channel;
      result[offset] = Math.round(source.rgba[offset] * (1 - weight) + edited[offset] * weight);
    }
  }
  let before = 0, after = 0, seamSamples = 0;
  for (let y = 0; y < source.height; y += 1) {
    const left = y * source.width, right = left + source.width - 1;
    if (!source.selection[left] && !source.selection[right]) continue;
    for (let channel = 0; channel < 3; channel += 1) {
      before += Math.abs(source.rgba[left * 4 + channel] - source.rgba[right * 4 + channel]);
      after += Math.abs(result[left * 4 + channel] - result[right * 4 + channel]);
      seamSamples += 1;
    }
  }
  if (seamSamples && after / seamSamples > 25 && (after - before) / seamSamples > 12) {
    throw new ImproveInputError('The edit would create a visible panorama seam. Try a smaller selection.');
  }
  return sharp(result, { raw: { width: source.width, height: source.height, channels: 4 } }).png().toBuffer();
}
