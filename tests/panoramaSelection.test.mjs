import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import sharp from 'sharp';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const result = await build({
  stdin: { contents: "export * from './src/utils/panoramaSelection.ts';", resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs'
});
const module = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, require);
const {
  brushBoundary, createSelectionMask, estimateSelectedPercentage, normalizeYaw, panoramaToPixel,
  pixelToPanorama, projectSelectionToView, rectangleBoundary, screenPolygonBoundary, unwrapPanoramaPoints,
  viewPixelToPanorama, wrappedPolygonPaths
} = module.exports;

class MaskCanvas {
  width = 0;
  height = 0;
  getContext() {
    const canvas = this;
    const pixels = new Uint8ClampedArray(canvas.width * canvas.height * 4);
    let path = [];
    this.pixels = pixels;
    return {
      clearRect() { pixels.fill(0); },
      beginPath() { path = []; },
      moveTo(x, y) { path.push({ x, y }); },
      lineTo(x, y) { path.push({ x, y }); },
      closePath() {},
      fill() {
        const minX = Math.max(0, Math.floor(Math.min(...path.map((point) => point.x))));
        const maxX = Math.min(canvas.width, Math.ceil(Math.max(...path.map((point) => point.x))));
        const minY = Math.max(0, Math.floor(Math.min(...path.map((point) => point.y))));
        const maxY = Math.min(canvas.height, Math.ceil(Math.max(...path.map((point) => point.y))));
        for (let y = minY; y < maxY; y += 1) for (let x = minX; x < maxX; x += 1) {
          let inside = false;
          for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
            const a = path[i], b = path[j];
            if ((a.y > y + 0.5) !== (b.y > y + 0.5) &&
                x + 0.5 < (b.x - a.x) * (y + 0.5 - a.y) / (b.y - a.y) + a.x) inside = !inside;
          }
          if (inside) pixels.set([255, 255, 255, 255], (y * canvas.width + x) * 4);
        }
      },
      getImageData() { return { data: pixels }; }
    };
  }
  toBlob(callback) {
    sharp(Buffer.from(this.pixels), { raw: { width: this.width, height: this.height, channels: 4 } })
      .png().toBuffer().then((bytes) => callback(new Blob([bytes], { type: 'image/png' })));
  }
}
globalThis.document = { createElement: () => new MaskCanvas() };

test('Pannellum projection follows yaw, pitch, zoom and equirectangular orientation', () => {
  for (const camera of [
    { yaw: 0, pitch: 0, hfov: 100 },
    { yaw: 175, pitch: 30, hfov: 45 },
    { yaw: -150, pitch: -40, hfov: 110 }
  ]) {
    const center = viewPixelToPanorama(400, 200, 800, 400, camera.yaw, camera.pitch, camera.hfov);
    assert.ok(Math.abs(normalizeYaw(center.yaw - camera.yaw)) < 1e-9);
    assert.ok(Math.abs(center.pitch - camera.pitch) < 1e-9);
    const right = viewPixelToPanorama(600, 200, 800, 400, camera.yaw, camera.pitch, camera.hfov);
    assert.ok(normalizeYaw(right.yaw - camera.yaw) > 0);
  }
  assert.deepEqual(panoramaToPixel({ yaw: 0, pitch: 0 }, 720, 360), { x: 360, y: 180 });
  assert.deepEqual(pixelToPanorama({ x: 0, y: 0 }, 720, 360), { yaw: -180, pitch: 90 });
});

test('seam-crossing selection produces an aligned alpha PNG on both edges', async () => {
  const points = unwrapPanoramaPoints([
    { yaw: 170, pitch: 10 }, { yaw: -170, pitch: 10 },
    { yaw: -170, pitch: -10 }, { yaw: 170, pitch: -10 }
  ]);
  assert.ok(points);
  assert.equal(wrappedPolygonPaths({ points }, 360, 180).length, 2);
  const blob = await createSelectionMask(360, 180, [{ points }]);
  assert.equal(blob.type, 'image/png');
  const png = sharp(Buffer.from(await blob.arrayBuffer()));
  const metadata = await png.metadata();
  assert.equal(metadata.width, 360);
  assert.equal(metadata.height, 180);
  assert.equal(metadata.hasAlpha, true);
  const pixels = await png.ensureAlpha().raw().toBuffer();
  const alpha = (x, y) => pixels[(y * 360 + x) * 4 + 3];
  assert.equal(alpha(2, 90), 255);
  assert.equal(alpha(357, 90), 255);
  assert.equal(alpha(180, 90), 0);
  assert.ok(estimateSelectedPercentage([{ points }]) > 0);
});

test('360 overlay samples the same panorama coordinates while rotating and zooming', () => {
  const mask = new Uint8ClampedArray(360 * 180 * 4);
  for (let y = 0; y < 180; y += 1) for (let x = 0; x < 360; x += 1) {
    mask[(y * 360 + x) * 4 + 3] = (x * 7 + y * 13) % 256;
  }
  for (const camera of [{ yaw: 0, pitch: 0, hfov: 100 }, { yaw: 175, pitch: 30, hfov: 45 }]) {
    const output = new Uint8ClampedArray(12 * 8 * 4);
    projectSelectionToView(mask, 360, 180, output, 12, 8, camera.yaw, camera.pitch, camera.hfov);
    for (let y = 0; y < 8; y += 1) for (let x = 0; x < 12; x += 1) {
      const point = viewPixelToPanorama(x + 0.5, y + 0.5, 12, 8, camera.yaw, camera.pitch, camera.hfov);
      const source = panoramaToPixel(point, 360, 180);
      const sourceX = Math.max(0, Math.min(359, Math.floor(source.x)));
      const sourceY = Math.max(0, Math.min(179, Math.floor(source.y)));
      assert.equal(output[(y * 12 + x) * 4 + 3], Math.round(mask[(sourceY * 360 + sourceX) * 4 + 3] * 0.52));
    }
  }
});

test('brush and rectangle geometry is bounded, and pole-winding shapes are rejected', async () => {
  const brush = brushBoundary({ x: 0, y: 0 }, 20, 100, 50);
  assert.equal(brush.length, 24);
  assert.ok(brush.every(({ x, y }) => x >= 0 && y >= 0 && x <= 100 && y <= 50));
  const rectangle = rectangleBoundary({ x: 10, y: 10 }, { x: 30, y: 25 });
  assert.ok(rectangle.length > 4);
  const lasso = screenPolygonBoundary([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 50 }]);
  assert.ok(lasso.length > 20, 'sparse lasso motion should be sampled before projection');
  assert.equal(unwrapPanoramaPoints([
    { yaw: 0, pitch: 85 }, { yaw: 90, pitch: 85 },
    { yaw: 179, pitch: 85 }, { yaw: -90, pitch: 85 }
  ]), null);
  await assert.rejects(createSelectionMask(360, 180, []));
  await assert.rejects(createSelectionMask(10000, 10000, [{ points: [] }]));
});
