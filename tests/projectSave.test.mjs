import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

globalThis.crypto ??= webcrypto;
const root = fileURLToPath(new URL('..', import.meta.url));
const result = await build({
  stdin: { contents: `export * from './src/lib/projectService.ts'; export * from './src/utils/templates.ts';`, resolveDir: root, loader: 'ts' },
  define: { 'import.meta.env.DEV': 'false' }, logLevel: 'silent', bundle: true, write: false, platform: 'node', format: 'cjs',
  plugins: [{ name: 'mock-cloud', setup(builder) {
    builder.onResolve({ filter: /^\.\/(supabaseClient|projectMediaStorage)$/ }, (args) => ({ path: args.path, namespace: 'mock-cloud' }));
    builder.onLoad({ filter: /.*/, namespace: 'mock-cloud' }, (args) => ({ loader: 'js', contents: args.path.endsWith('supabaseClient')
      ? `export const supabase = globalThis.__projectSaveClient; export const authConfigurationError = 'not configured';`
      : `export const uploadProjectImage = (...args) => globalThis.__projectMediaUpload(...args); export const downloadProjectImage = (...args) => globalThis.__projectMediaDownload(...args);` }));
  } }]
});

let savedPayload;
let filters;
let upload;
let databaseError = null;
let duplicateInsert = false;
const media = new Map();
const client = { from: () => {
  let inserting = false;
  const query = {
    insert(payload) { inserting = true; if (!duplicateInsert) savedPayload = payload; filters = []; return query; },
    update(payload) { savedPayload = { ...savedPayload, ...payload }; filters = []; return query; },
    select() { return query; }, eq(key, value) { filters.push([key, value]); return query; },
    abortSignal() { return query; },
    async single() {
      if (inserting && duplicateInsert) return { data:null, error:{code:'23505'}, status:409 };
      if (databaseError) return { data: null, error: databaseError, status: 503 };
      return { data: { id: savedPayload.id || 'cloud-a', user_id: savedPayload.user_id, title: savedPayload.title,
      description: savedPayload.description, status: savedPayload.status || 'draft', project_data: savedPayload.project_data,
      thumbnail_url: savedPayload.thumbnail_url, created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z' }, error: null, status: 200 }; }
  };
  return query;
} };
globalThis.__projectSaveClient = client;
globalThis.__projectMediaUpload = (...args) => upload(...args);
globalThis.__projectMediaDownload = async (reference) => media.get(reference);
const module = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
const { saveProjectToCloud, loadCloudProject, updateCloudProjectStatus, createProjectFromTemplate } = module.exports;

test('retry verifies a lost insert response without overwriting a newer revision', async () => {
  const project = createProjectFromTemplate('blankTour');
  project.scenes[0].panoramaUrl = '/scene-library/test.jpg';
  const params = { userId:'student-a', project, newProjectId:'cloud-a' };
  await saveProjectToCloud(params);
  const original = savedPayload;
  duplicateInsert = true;
  try {
    const saved = await saveProjectToCloud(params);
    assert.equal(saved.id,'cloud-a');
    assert.equal(savedPayload,original);
    await assert.rejects(saveProjectToCloud({...params, project:{...project, name:'Conflicting'}}), {code:'PROJECT_CONFLICT'});
    assert.equal(savedPayload,original);
    assert.deepEqual(filters,[['id','cloud-a'],['user_id','student-a']]);
  } finally {
    duplicateInsert = false;
  }
});

test('actual cloud save sends compact metadata and returns the unchanged local images', async () => {
  const project = createProjectFromTemplate('blankTour');
  project.scenes[0].panoramaUrl = `data:image/png;base64,${'A'.repeat(3_070_000)}`;
  project.scenes.push({ ...project.scenes[0], id: 'scene-b', panoramaUrl: `data:image/png;base64,${'B'.repeat(3_980_000)}` });
  upload = async (image, userId, projectId) => {
    const reference = `supabase-storage://scene-revisions/${userId}/${projectId}/${media.size + 1}`;
    media.set(reference, image); return reference;
  };
  const result = await saveProjectToCloud({ userId: 'student-a', project, newProjectId: 'cloud-a', status: 'draft', isCurrent: () => true });
  assert.equal(result.project_data, project);
  assert.ok(JSON.stringify(savedPayload).length < 10_000);
  assert.equal(savedPayload.thumbnail_url, null);
  assert.equal(savedPayload.id, 'cloud-a');
  assert.equal(savedPayload.user_id, 'student-a');
  assert.ok(savedPayload.project_data.scenes.every((scene) => scene.panoramaUrl.startsWith('supabase-storage://')));
  const reopened = await loadCloudProject({ userId: 'student-a', projectId: 'cloud-a' });
  assert.equal(reopened.project_data.scenes[0].panoramaUrl, project.scenes[0].panoramaUrl);
  assert.equal(reopened.project_data.scenes[1].panoramaUrl, project.scenes[1].panoramaUrl);
});

test('upload failure and account switch prevent a database insert', async () => {
  const project = createProjectFromTemplate('blankTour');
  project.scenes[0].panoramaUrl = 'data:image/png;base64,YQ==';
  savedPayload = undefined;
  upload = async () => { throw new Error('mock storage failure'); };
  await assert.rejects(saveProjectToCloud({ userId: 'student-a', project, newProjectId: 'cloud-a', isCurrent: () => true }));
  assert.equal(savedPayload, undefined);
  let current = true;
  upload = async () => { current = false; return 'supabase-storage://scene-revisions/student-a/cloud-a/file'; };
  await assert.rejects(saveProjectToCloud({ userId: 'student-a', project, newProjectId: 'cloud-a', isCurrent: () => current }));
  assert.equal(savedPayload, undefined);
  assert.equal(project.scenes[0].panoramaUrl, 'data:image/png;base64,YQ==');
});

test('cloud save refuses media references owned by another account', async () => {
  const project = createProjectFromTemplate('blankTour');
  project.scenes[0].panoramaUrl = 'supabase-storage://scene-revisions/student-b/foreign/image';
  savedPayload = undefined;
  await assert.rejects(saveProjectToCloud({ userId: 'student-a', project, newProjectId: 'cloud-a', isCurrent: () => true }),
    (error) => error.code === 'MEDIA_PERMISSION');
  assert.equal(savedPayload, undefined);
});

test('cloud updates preserve owner and optimistic-conflict filters', async () => {
  const project = createProjectFromTemplate('blankTour');
  await saveProjectToCloud({ userId: 'student-a', project, existingProjectId: 'cloud-a', expectedUpdatedAt: 'previous', isCurrent: () => true });
  assert.deepEqual(filters, [['id', 'cloud-a'], ['user_id', 'student-a'], ['updated_at', 'previous']]);
  const content = savedPayload.project_data;
  await updateCloudProjectStatus({ userId: 'student-a', projectId: 'cloud-a', status:'published', expectedUpdatedAt:'current' });
  assert.deepEqual(filters, [['id', 'cloud-a'], ['user_id', 'student-a'], ['updated_at', 'current']]);
  assert.equal(savedPayload.project_data, content);
});

test('a database timeout is not reported as a successful save and leaves local media intact', async () => {
  const project = createProjectFromTemplate('blankTour');
  project.scenes[0].panoramaUrl = 'data:image/png;base64,YQ==';
  upload = async () => 'supabase-storage://scene-revisions/student-a/cloud-a/file';
  databaseError = { code: '57014', message: 'statement timeout' };
  try {
    await assert.rejects(saveProjectToCloud({ userId: 'student-a', project, newProjectId: 'cloud-a', isCurrent: () => true }),
      (error) => error.code === '57014');
    assert.equal(project.scenes[0].panoramaUrl, 'data:image/png;base64,YQ==');
  } finally { databaseError = null; }
});
