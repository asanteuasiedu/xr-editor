import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const result = await build({
  entryPoints: ['src/lib/sceneRevisionStorage.ts'], absWorkingDir: root,
  bundle: true, write: false, platform: 'node', format: 'cjs',
  plugins: [{
    name: 'mock-storage',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/supabaseClient$/ }, () => ({ path: 'mock', namespace: 'mock-storage' }));
      builder.onLoad({ filter: /.*/, namespace: 'mock-storage' }, () => ({
        contents: 'export const supabase = globalThis.__testRevisionSupabase;', loader: 'js'
      }));
    }
  }]
});

let upload;
globalThis.__testRevisionSupabase = { storage: { from: () => ({ upload: (...args) => upload(...args) }) } };
const module = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, require);
const { storeSceneRevisionImage } = module.exports;

test('account switch during image conversion prevents a new upload', async () => {
  const originalFetch = globalThis.fetch;
  let releaseBlob;
  let uploads = 0;
  let current = true;
  globalThis.fetch = async () => ({ blob: () => new Promise(resolve => { releaseBlob = resolve; }) });
  upload = async () => { uploads++; return { error: null }; };
  try {
    const pending = storeSceneRevisionImage('data:image/png;base64,YQ==', 'student-a', 'revision-a', () => current);
    while (!releaseBlob) await new Promise(resolve => setTimeout(resolve, 0));
    current = false;
    releaseBlob(new Blob(['a'], { type: 'image/png' }));
    await assert.rejects(pending, /account or project changed/i);
    assert.equal(uploads, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('late storage upload response is discarded after an account switch', async () => {
  let releaseUpload;
  let current = true;
  upload = async () => new Promise(resolve => { releaseUpload = resolve; });
  const pending = storeSceneRevisionImage('data:image/png;base64,YQ==', 'student-a', 'revision-a', () => current);
  while (!releaseUpload) await new Promise(resolve => setTimeout(resolve, 0));
  current = false;
  releaseUpload({ error: null });
  await assert.rejects(pending, /account or project changed/i);
});

test('current revision uploads retain their expected owner path', async () => {
  upload = async (path) => { assert.equal(path, 'student-a/revision-a'); return { error: null }; };
  const result = await storeSceneRevisionImage('data:image/png;base64,YQ==', 'student-a', 'revision-a', () => true);
  assert.equal(result, 'supabase-storage://scene-revisions/student-a/revision-a');
});
