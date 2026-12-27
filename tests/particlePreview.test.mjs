import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const result = await build({
  entryPoints: ['src/utils/particlePreview.ts'], bundle: true, write: false, format: 'esm'
});
const { previewSeed, previewPalette, createPreviewParticles, projectParticle } =
  await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));

test('spheres use deterministic per-experience geometry with front, back and dispersed particles', () => {
  const generate = id => createPreviewParticles(previewSeed(id), 576);
  const points = generate('a');
  assert.deepEqual(points, generate('a'));
  assert.notDeepEqual(points, generate('b'));
  assert.deepEqual(points.slice(0, 288), createPreviewParticles(previewSeed('a'), 288));
  for (const axis of ['x', 'y', 'z']) {
    assert.ok(points.filter(p => p[axis] > 0.5).length > 85);
    assert.ok(points.filter(p => p[axis] < -0.5).length > 85);
  }
  const distances = points.map(p => Math.hypot(p.x, p.y, p.z));
  assert.ok(distances.some(r => r > 1.16));
  assert.ok(distances.every(r => r >= 0.94 && r <= 1.28));
});

test('positive rotation moves the visible hemisphere right and the back left', () => {
  for (const z of [1, -1]) {
    const out = {};
    projectParticle({ x:0, y:0, z }, Math.cos(0.05), Math.sin(0.05), out);
    assert.ok(out.x * z > 0 && out.z * z > 0);
    assert.ok(Math.abs(Math.hypot(out.x, out.y, out.z) - 1) < 1e-6);
  }
});

test('palette sampling rejects shadows, white, gray and transparent pixels and preserves brand highlights', () => {
  const sample = rgba => previewPalette(5, new Uint8ClampedArray(Array.from({length:288}, () => rgba).flat()));
  const fallback = previewPalette(5);
  for (const rgba of [[12,4,2,255],[255,254,255,255],[120,120,119,255],[240,80,50,0]]) {
    assert.deepEqual(sample(rgba), fallback);
  }
  const sunrise = sample([230,120,25,255]);
  assert.deepEqual(sample([230,120,25,255]), sunrise);
  assert.notDeepEqual(sunrise, fallback);
  assert.notDeepEqual(sunrise, sample([30,100,255,255]));
  assert.equal(sunrise[4], fallback[4]);
  assert.equal(sunrise[1], fallback[1]);
});

test('missing observers leave a usable static fallback without scheduling frames', async () => {
  const compiled = await build({
    entryPoints: ['src/components/previewScheduler.ts'], bundle: true, write: false, format: 'esm'
  });
  const { observePreview } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
  const canvas = { dataset:{} };
  let paints = 0;
  const active = observePreview(canvas, {
    resize() {}, draw(ms) { assert.equal(ms, 0); paints++; },
    moving: () => true, interacting: () => false
  });
  assert.equal(canvas.dataset.fallback,'true');
  active.activate(true);
  active.invalidate();
  assert.equal(paints,2);
  active.activate(false);
  active.invalidate();
  active.dispose();
  assert.equal(paints,2);
});
