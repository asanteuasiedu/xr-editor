import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const result = await build({
  stdin: { contents: `export * from './src/lib/projectMedia.ts'; export * from './src/utils/templates.ts'; export * from './src/utils/exportImport.ts'; export * from './src/types/project.ts';`, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs'
});
const module = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
const { prepareProjectMediaForCloud, resolveProjectMedia, createProjectFromTemplate, importProjectFromFile, getDefaultZoneMetadata } = module.exports;
const makeImage = (size, char) => `data:image/png;base64,${char.repeat(size)}`;

function largeProject() {
  const project = createProjectFromTemplate('blankTour');
  const first = makeImage(3_070_000, 'A');
  const second = makeImage(3_980_000, 'B');
  project.scenes[0].panoramaUrl = first;
  project.scenes[0].imageRevisions = [
    { id: 'initial', parentRevisionId: null, imageUrl: 'scene://active-panorama', operation: 'initial', prompt: 'original', createdAt: '2025-01-01T00:00:00Z' },
    { id: 'next', parentRevisionId: 'initial', imageUrl: first, operation: 'regenerate', prompt: 'revision', createdAt: '2025-01-02T00:00:00Z' },
    { id: 'branch', parentRevisionId: 'initial', imageUrl: second, operation: 'improve', prompt: 'branch', createdAt: '2025-01-03T00:00:00Z',
      selection: { type: 'mask', maskUrl: first, width: 2, height: 1, areaPercentage: 25 } }
  ];
  project.scenes[0].currentRevisionId = 'next';
  project.scenes[0].hotspots.push({ id: 'image-zone', type: 'image', title: 'Image', body: '', yaw: 0, pitch: 0, imageUrl: second, ...getDefaultZoneMetadata('image') });
  project.scenes.push({ ...project.scenes[0], id: 'scene-two', name: 'Scene 2', panoramaUrl: second, hotspots: [], imageRevisions: undefined, currentRevisionId: undefined });
  return project;
}

test('two large legacy panoramas and revision history become small durable cloud metadata', async () => {
  const project = largeProject();
  const original = JSON.stringify(project);
  const files = new Map();
  const cloud = await prepareProjectMediaForCloud(project, async (value) => {
    const reference = `supabase-storage://scene-revisions/student-a/project-a/${files.size + 1}`;
    files.set(reference, value);
    return reference;
  });
  assert.ok(Buffer.byteLength(JSON.stringify(cloud)) < Buffer.byteLength(original) / 100);
  assert.equal(files.size, 2, 'duplicate revision media should be uploaded once');
  assert.equal(JSON.stringify(project), original, 'save must not replace the local images');
  assert.equal(cloud.scenes[0].imageRevisions[1].parentRevisionId, 'initial');
  assert.equal(cloud.scenes[0].imageRevisions[2].parentRevisionId, 'initial');
  assert.ok(cloud.scenes[0].imageRevisions[2].selection.maskUrl.startsWith('supabase-storage://'));
  assert.equal(cloud.scenes[0].currentRevisionId, 'next');
  const freshBrowser = await resolveProjectMedia(cloud, async (reference) => {
    assert.ok(files.has(reference));
    return files.get(reference);
  });
  assert.equal(freshBrowser.scenes[0].panoramaUrl, project.scenes[0].panoramaUrl);
  assert.equal(freshBrowser.scenes[0].hotspots[0].imageUrl, project.scenes[0].hotspots[0].imageUrl);
  assert.equal(freshBrowser.scenes[1].panoramaUrl, project.scenes[1].panoramaUrl);
  assert.equal(freshBrowser.scenes[0].imageRevisions[1].imageUrl, cloud.scenes[0].imageRevisions[1].imageUrl);
  const portable = await resolveProjectMedia(freshBrowser, async (reference) => files.get(reference), true);
  const imported = await importProjectFromFile(new File([JSON.stringify(portable)], 'project.json', { type: 'application/json' }));
  assert.equal(imported.scenes[0].imageRevisions[1].imageUrl, project.scenes[0].panoramaUrl);
  assert.equal(imported.scenes[0].imageRevisions[2].selection.maskUrl, project.scenes[0].panoramaUrl);
  assert.equal(imported.scenes[1].panoramaUrl, project.scenes[1].panoramaUrl);
});

test('failed upload leaves the original project intact and can be retried', async () => {
  const project = largeProject();
  const before = JSON.stringify(project);
  let count = 0;
  await assert.rejects(prepareProjectMediaForCloud(project, async () => {
    if (++count === 2) throw new Error('mock upload failure');
    return 'supabase-storage://scene-revisions/student-a/project-a/first';
  }));
  assert.equal(JSON.stringify(project), before);
  const saved = await prepareProjectMediaForCloud(project, async () => 'supabase-storage://scene-revisions/student-a/project-a/retry');
  assert.ok(saved.scenes.every((scene) => scene.panoramaUrl.startsWith('supabase-storage://')));
});

test('small projects and legacy inline images load without forcing an upload', async () => {
  const project = createProjectFromTemplate('blankTour');
  let calls = 0;
  const saved = await prepareProjectMediaForCloud(project, async () => { calls++; return ''; });
  assert.equal(calls, 0);
  assert.deepEqual(saved, { ...project, scenes: project.scenes.map((scene) => ({ ...scene, imageRevisions: undefined })) });
  project.scenes[0].panoramaUrl = makeImage(100, 'A');
  const loaded = await resolveProjectMedia(project, async () => { throw new Error('must not download legacy inline media'); });
  assert.equal(loaded.scenes[0].panoramaUrl, project.scenes[0].panoramaUrl);
});

test('temporary signed and blob URLs are materialized rather than saved as durable media', async () => {
  const project = createProjectFromTemplate('blankTour');
  project.scenes[0].panoramaUrl = 'https://storage.example.test/storage/v1/object/sign/private/example?token=synthetic';
  project.scenes.push({ ...project.scenes[0], id: 'blob-scene', panoramaUrl: 'blob:https://editor.example.test/temporary' });
  const saved = await prepareProjectMediaForCloud(project, async () => 'supabase-storage://scene-revisions/student-a/project-a/file');
  assert.ok(saved.scenes.every((scene) => scene.panoramaUrl.startsWith('supabase-storage://')));
  const portable = await resolveProjectMedia(project, async () => 'data:image/png;base64,YQ==', true);
  assert.ok(portable.scenes.every((scene) => scene.panoramaUrl.startsWith('data:image/')));
});
