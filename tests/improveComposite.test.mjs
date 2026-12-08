import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import sharp from 'sharp';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const bundle = await build({
  stdin: { contents: "export * from './api/_improveComposite.ts';", resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['sharp']
});
const module = { exports: {} };
new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(module, module.exports, require);
const { EDIT_WIDTH, EDIT_HEIGHT, checkAlignment, compositeImprovement, decodeImproveInputs,
  prepareOpenAiEdit, rollPixels } = module.exports;

async function fixture(seam = false) {
  const width = 256, height = 128;
  const image = Buffer.alloc(width * height * 4), mask = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const index = (y * width + x) * 4;
    image[index] = (x * 37 + y * 11) % 256;
    image[index + 1] = (x * 19 + y * 31) % 256;
    image[index + 2] = (x * 13 + y * 17) % 256;
    image[index + 3] = 255;
    mask[index] = mask[index + 1] = mask[index + 2] = 255;
    if (y >= 48 && y < 80 && (seam ? x < 12 || x >= width - 12 : x >= 100 && x < 130)) mask[index + 3] = 255;
  }
  return {
    width, height, image, mask,
    sourcePng: await sharp(image, { raw: { width, height, channels: 4 } }).png().toBuffer(),
    maskPng: await sharp(mask, { raw: { width, height, channels: 4 } }).png().toBuffer()
  };
}

test('masked edit uses transparent OpenAI selection and preserves all unselected source pixels', async () => {
  const input = await fixture();
  const source = await decodeImproveInputs(input.sourcePng, input.maskPng);
  const prepared = await prepareOpenAiEdit(source);
  const apiMask = await sharp(prepared.mask).ensureAlpha().raw().toBuffer();
  const selected = prepared.selection.findIndex((value) => value > 0);
  const preserved = prepared.selection.findIndex((value) => value === 0);
  assert.equal(apiMask[selected * 4 + 3], 0);
  assert.equal(apiMask[preserved * 4 + 3], 255);
  const candidate = await sharp(prepared.image).ensureAlpha().raw().toBuffer();
  for (let i = 0; i < prepared.selection.length; i += 1) if (prepared.selection[i]) {
    candidate[i * 4] = 255; candidate[i * 4 + 1] = 0; candidate[i * 4 + 2] = 0;
  }
  const png = await sharp(candidate, { raw: { width: EDIT_WIDTH, height: EDIT_HEIGHT, channels: 4 } }).png().toBuffer();
  assert.deepEqual(await checkAlignment(prepared.image, png, prepared.selection), []);
  const result = await sharp(await compositeImprovement(source, png, prepared.seam)).ensureAlpha().raw().toBuffer();
  let changed = 0;
  for (let index = 0; index < input.width * input.height; index += 1) {
    const original = input.image.subarray(index * 4, index * 4 + 4);
    const edited = result.subarray(index * 4, index * 4 + 4);
    if (input.mask[index * 4 + 3] === 0) assert.deepEqual(edited, original);
    else if (!edited.equals(original)) changed += 1;
  }
  assert.ok(changed > 0);
});

test('seam-crossing masks are rolled without changing their pixel coordinates', async () => {
  const input = await fixture(true);
  const source = await decodeImproveInputs(input.sourcePng, input.maskPng);
  const prepared = await prepareOpenAiEdit(source);
  assert.ok(prepared.seam > 12 && prepared.seam < input.width - 12);
  const original = rollPixels(source.rgba, source.width, source.height, 4, prepared.seam);
  assert.deepEqual(rollPixels(original, source.width, source.height, 4, -prepared.seam), source.rgba);
});

test('invalid masks, non-equirectangular images and shifted edits are rejected', async () => {
  const input = await fixture();
  const noAlpha = await sharp(input.maskPng).removeAlpha().png().toBuffer();
  await assert.rejects(decodeImproveInputs(input.sourcePng, noAlpha), /alpha/);
  const square = await sharp(input.sourcePng).resize(128, 128).png().toBuffer();
  await assert.rejects(decodeImproveInputs(square, input.maskPng), /2:1/);
  const source = await decodeImproveInputs(input.sourcePng, input.maskPng);
  const prepared = await prepareOpenAiEdit(source);
  const rgba = await sharp(prepared.image).ensureAlpha().raw().toBuffer();
  const shifted = rollPixels(rgba, EDIT_WIDTH, EDIT_HEIGHT, 4, 16);
  const png = await sharp(shifted, { raw: { width: EDIT_WIDTH, height: EDIT_HEIGHT, channels: 4 } }).png().toBuffer();
  await assert.rejects(checkAlignment(prepared.image, png, prepared.selection), /shifted/);
});
