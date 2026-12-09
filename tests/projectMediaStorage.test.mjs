import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

globalThis.crypto ??= webcrypto;
const root = fileURLToPath(new URL('..', import.meta.url));
const result = await build({
  entryPoints: ['src/lib/projectMediaStorage.ts'], absWorkingDir: root,
  define: { 'import.meta.env.VITE_SUPABASE_URL': '"https://example.supabase.co"', 'import.meta.env.VITE_SUPABASE_ANON_KEY': '"mock-public-key"' },
  bundle: true, write: false, platform: 'node', format: 'cjs',
  plugins: [{ name: 'mock-supabase', setup(builder) {
    builder.onResolve({ filter: /^\.\/supabaseClient$/ }, () => ({ path: 'mock', namespace: 'mock' }));
    builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export const supabase = globalThis.__mediaTestClient;', loader: 'js' }));
  } }]
});

class MemoryStorage {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}
globalThis.sessionStorage = new MemoryStorage();
let owner = 'student-a';
let uploads = 0;
let uploadOverride;
const files = new Map();
globalThis.__mediaTestClient = {
  auth: { getSession: async () => ({ data: { session: { user: { id: owner }, access_token: 'mock-token' } }, error: null }) },
  storage: { from: () => ({
    download: async (path) => files.has(path) ? { data: files.get(path), error: null } : { data: null, error: { status: 404 } },
    upload: async (path, blob) => {
      uploads++;
      if (uploadOverride) return uploadOverride(path, blob);
      files.set(path, blob);
      return { error: null };
    }
  }) }
};
const module = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
const { uploadProjectImage, downloadProjectImage } = module.exports;

test('small image uploads are owner-scoped and identical retries reuse the object', async () => {
  const image = 'data:image/png;base64,YWJj';
  const initial = uploads;
  const first = await uploadProjectImage(image, 'student-a', 'project-a', () => true);
  const second = await uploadProjectImage(image, 'student-a', 'project-a', () => true);
  assert.equal(first, second);
  assert.match(first, /^supabase-storage:\/\/scene-revisions\/student-a\/project-a\/[0-9a-f]{64}$/);
  assert.equal(uploads, initial + 1);
  owner = 'student-b';
  await assert.rejects(uploadProjectImage(image, 'student-a', 'project-a', () => true), /sign in again/i);
  owner = 'student-a';
});

test('large uploads resume from their prior offset after a failed request', async () => {
  const originalFetch = globalThis.fetch;
  const chunks = [];
  let path = '';
  let offset = 0;
  let failOnce = true;
  let creates = 0;
  let heads = 0;
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input);
    if (url.startsWith('data:')) return originalFetch(input, options);
    assert.ok(url.startsWith('https://example.storage.supabase.co/storage/v1/upload/resumable'));
    if (options.method === 'POST') {
      creates++;
      const field = options.headers['Upload-Metadata'].split(',').find((item) => item.startsWith('objectName '));
      path = Buffer.from(field.split(' ')[1], 'base64').toString();
      return new Response(null, { status: 201, headers: { Location: '/storage/v1/upload/resumable/mock-upload' } });
    }
    if (options.method === 'HEAD') { heads++; return new Response(null, { status: 200, headers: { 'Upload-Offset': String(offset) } }); }
    if (options.method === 'PATCH') {
      assert.equal(Number(options.headers['Upload-Offset']), offset);
      if (offset && failOnce) { failOnce = false; return new Response(null, { status: 503 }); }
      chunks.push(options.body); offset += options.body.size;
      if (offset > 6 * 1024 * 1024) files.set(path, new Blob(chunks, { type: 'image/png' }));
      return new Response(null, { status: 204, headers: { 'Upload-Offset': String(offset) } });
    }
    throw new Error('Unexpected mock request');
  };
  try {
    const image = `data:image/png;base64,${Buffer.alloc(6 * 1024 * 1024 + 123, 7).toString('base64')}`;
    await assert.rejects(uploadProjectImage(image, 'student-a', 'project-large', () => true));
    const reference = await uploadProjectImage(image, 'student-a', 'project-large', () => true);
    assert.match(reference, /student-a\/project-large\//);
    assert.equal(creates, 1);
    assert.equal(heads, 1);
    assert.equal(sessionStorage.values.size, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('an account switch discards a late image upload result', async () => {
  let release;
  let current = true;
  uploadOverride = () => new Promise((resolve) => { release = resolve; });
  try {
    const pending = uploadProjectImage('data:image/png;base64,YWJjZA==', 'student-a', 'project-switch', () => current);
    while (!release) await new Promise((resolve) => setTimeout(resolve, 0));
    current = false;
    release({ error: null });
    await assert.rejects(pending, /account or project changed/i);
  } finally { uploadOverride = undefined; }
});

test('classroom media requests carry the classroom capability without persisting a signed URL', async () => {
  const originalFetch = globalThis.fetch;
  const originalReader = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsDataURL(blob) { void blob.arrayBuffer().then((bytes) => { this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`; this.onload(); }); }
  };
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++;
    if (url === '/api/classroom-media') {
      assert.equal(JSON.parse(options.body).slug, 'valid-classroom');
      return Response.json({ signedUrl: 'https://example.supabase.co/storage/v1/object/sign/scene-revisions/student-a/project-a/abcdef?token=synthetic' });
    }
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    return new Response(new Blob(['media'], { type: 'image/png' }), { status: 200 });
  };
  try {
    const result = await downloadProjectImage('supabase-storage://scene-revisions/student-a/project-a/abcdef', 'valid-classroom');
    assert.match(result, /^data:image\/png;base64,/);
    assert.equal(calls, 2);
  } finally { globalThis.fetch = originalFetch; globalThis.FileReader = originalReader; }
});

test('classroom loader refuses a signed URL from another origin', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ signedUrl: 'https://untrusted.example/storage/v1/object/sign/scene-revisions/student-a/project-a/abcdef?token=synthetic' }); };
  try {
    await assert.rejects(downloadProjectImage('supabase-storage://scene-revisions/student-a/project-a/abcdef', 'valid-classroom'));
    assert.equal(calls, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('public storage policy permits only referenced published media and read operations', () => {
  const sql = readFileSync(new URL('../supabase/migrations/allow_shared_project_media.sql', import.meta.url), 'utf8');
  assert.match(sql, /p\.user_id = case/);
  assert.match(sql, /jsonb_path_exists/);
  assert.match(sql, /p\.status = 'published'/);
  assert.match(sql, /storage\.allow_any_operation/);
  assert.match(sql, /object\.get_authenticated/);
  assert.doesNotMatch(sql, /object\.list|object\.sign|request\.headers|x-udeesa-classroom/);
  assert.doesNotMatch(sql, /for\s+(?:insert|update|delete)/i);
});
