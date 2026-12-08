import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { webcrypto } from 'node:crypto';
import { build } from 'esbuild';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const result = await build({
  stdin: {
    contents: `export * from './src/utils/sceneRevisions.ts';
      export * from './src/utils/templates.ts';
      export * from './src/utils/validation.ts';`,
    resolveDir: root,
    loader: 'ts'
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs'
});
const module = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, require);
const { ACTIVE_PANORAMA_REFERENCE, createProjectFromTemplate, getPreviousImageRevision,
  initializeGeneratedScene, validateProjectData } = module.exports;

test('initial generation records prompt, model and a reference without duplicating the panorama', () => {
  const project = createProjectFromTemplate('blankTour');
  const scene = initializeGeneratedScene(project.scenes[0], 'data:image/png;base64,dGVzdA==', 'Original prompt', 'image-model');
  assert.equal(scene.originalGenerationPrompt, 'Original prompt');
  assert.equal(scene.generationPrompt, 'Original prompt');
  assert.equal(scene.imageRevisions[0].model, 'image-model');
  assert.equal(scene.imageRevisions[0].imageUrl, ACTIVE_PANORAMA_REFERENCE);
  assert.equal(scene.currentRevisionId, scene.imageRevisions[0].id);
  assert.ok(!Number.isNaN(Date.parse(scene.imageRevisions[0].createdAt)));
});

test('validation retains branch history and Back follows the current revision parent', () => {
  const project = createProjectFromTemplate('museumExhibit');
  const scene = initializeGeneratedScene(project.scenes[0], 'data:image/png;base64,dGVzdA==', 'Original', 'image-model');
  const initial = { ...scene.imageRevisions[0], imageUrl: 'supabase-storage://scene-revisions/owner/initial' };
  const alternate = { ...initial, id: 'alternate', parentRevisionId: initial.id, operation: 'regenerate', prompt: 'Alternate' };
  const branch = { ...alternate, id: 'branch', prompt: 'Branch' };
  scene.imageRevisions = [initial, alternate, branch];
  scene.currentRevisionId = branch.id;
  project.scenes[0] = scene;
  const result = validateProjectData(project);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.scenes[0].imageRevisions, scene.imageRevisions.map((revision) => ({ ...revision, selection: undefined })));
  assert.equal(getPreviousImageRevision(result.value.scenes[0]).id, initial.id);
  assert.equal(result.value.scenes[0].hotspots.length, scene.hotspots.length);
});

test('legacy projects still validate and invalid revision parents are rejected', () => {
  const project = createProjectFromTemplate('blankTour');
  assert.equal(validateProjectData(project).ok, true);
  const scene = initializeGeneratedScene(project.scenes[0], 'data:image/png;base64,dGVzdA==', 'Original');
  scene.imageRevisions[0].parentRevisionId = 'missing';
  project.scenes[0] = scene;
  assert.equal(validateProjectData(project).ok, false);
});
