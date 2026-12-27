import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const result = await build({
  stdin: { contents: `export { default as media } from './api/classroom-media.ts'; export { default as project } from './api/classroom-project.ts'; export * from './api/_classroomAccess.ts';`, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs',
  plugins: [{ name: 'mock-supabase', setup(builder) {
    builder.onResolve({ filter: /^@supabase\/supabase-js$/ }, () => ({ path: 'mock', namespace: 'mock' }));
    builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export const createClient = () => globalThis.__classroomTestClient;', loader: 'js' }));
  } }]
});
const oldUrl = process.env.SUPABASE_URL;
const oldKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
process.env.SUPABASE_URL = 'https://example.supabase.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-server-test-key';

const owner = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const slug = 'udeesa-22222222-example';
const hash = 'a'.repeat(64);
const path = `${owner}/${projectId}/${hash}`;
const reference = `supabase-storage://scene-revisions/${path}`;
let classroom;
let project;
let limit;
let signCalls;
let deactivateAfterSign;
let deactivateAfterProjectRead;
let lastRateHash;

function reset() {
  classroom = { id: '33333333-3333-4333-8333-333333333333', project_id: projectId, owner_user_id: owner, name: 'Test group', share_slug: slug,
    description: null, is_active: true, created_at: '2025-01-01', updated_at: '2025-01-01' };
  project = { id: projectId, user_id: owner, title: 'Test', description: null, status: 'draft',
    project_data: { id: 'local', name: 'Test', activeSceneId: 'scene',
      scenes: [{ id: 'scene', name: 'Scene', panoramaUrl: reference, hotspots: [], imageRevisions: [] }] }, thumbnail_url: null,
    created_at: '2025-01-01', updated_at: '2025-01-01' };
  limit = true; signCalls = 0; deactivateAfterSign = false; deactivateAfterProjectRead = false; lastRateHash = null;
}
globalThis.__classroomTestClient = {
  rpc: async (_name, params) => { lastRateHash = params.p_subject_hash; return limit === null ? { data: null, error: {} } : { data: limit, error: null }; },
  from: (table) => {
    const filters = [];
    const query = { select: () => query, eq: (key, value) => { filters.push([key, value]); return query; },
      maybeSingle: async () => { const row = table === 'project_classrooms' ? classroom : project;
        const data = row && filters.every(([key, value]) => row[key] === value) ? { ...row } : null;
        if (table === 'projects' && deactivateAfterProjectRead) { deactivateAfterProjectRead = false; classroom.is_active = false; }
        return { data, error: null }; } };
    return query;
  },
  storage: { from: () => ({ createSignedUrl: async (_path, seconds) => {
    signCalls++; assert.equal(seconds, 300);
    if (deactivateAfterSign) classroom.is_active = false;
    return { data: { signedUrl: 'https://example.supabase.test/signed-placeholder' }, error: null };
  } }) }
};
const module = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
const { media, project: loadProject, authorizedMediaPath } = module.exports;

async function invoke(handler, body, headers = { 'x-vercel-forwarded-for': '192.0.2.10' }) {
  const response = { code: 200, headers: {}, body: null, setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; }, json(value) { this.body = value; } };
  await handler({ method: 'POST', headers, body }, response);
  return response;
}

test('an active classroom signs only an exact referenced project image for five minutes', async () => {
  reset();
  const response = await invoke(media, { slug, reference });
  assert.equal(response.code, 200); assert.equal(response.body.expiresIn, 300);
  assert.equal(response.headers['Cache-Control'], 'no-store, private, max-age=0');
  assert.equal(signCalls, 1); assert.match(lastRateHash, /^[0-9a-f]{64}$/);
  assert.ok(!lastRateHash.includes('192.0.2.10'));
  project.project_data.scenes[0].panoramaUrl = '';
  project.project_data.scenes[0].description = reference;
  assert.equal((await invoke(media, { slug, reference })).code, 404);
  assert.equal(signCalls, 1);
});

test('invalid, inactive, foreign, changed, and unrelated classroom requests are denied', async () => {
  reset(); assert.equal((await invoke(media, { slug: 'invalid', reference })).code, 404);
  classroom.is_active = false; assert.equal((await invoke(media, { slug, reference })).code, 404);
  reset(); classroom.owner_user_id = 'different-owner'; assert.equal((await invoke(media, { slug, reference })).code, 404);
  reset(); project.status = 'archived'; assert.equal((await invoke(media, { slug, reference })).code, 404);
  reset(); assert.equal((await invoke(media, { slug, reference: `${reference}x` })).code, 404);
  reset(); deactivateAfterSign = true; assert.equal((await invoke(media, { slug, reference })).code, 404);
  assert.equal(signCalls, 1);
});

test('rate limit and infrastructure failures fail closed before signing', async () => {
  reset(); limit = false; assert.equal((await invoke(media, { slug, reference })).code, 429); assert.equal(signCalls, 0);
  limit = null; assert.equal((await invoke(media, { slug, reference })).code, 503); assert.equal(signCalls, 0);
  limit = true; assert.equal((await invoke(media, { slug, reference }, {})).code, 503); assert.equal(signCalls, 0);
});

test('the Vercel client IP takes precedence and viewers at the same IP share a rate budget', async () => {
  reset();
  assert.equal((await invoke(media, { slug, reference }, {
    'x-vercel-forwarded-for': '192.0.2.10', 'x-forwarded-for': '192.0.2.99'
  })).code, 200);
  const sharedIpHash = lastRateHash;
  assert.equal((await invoke(media, { slug, reference }, { 'x-vercel-forwarded-for': '192.0.2.10' })).code, 200);
  assert.equal(lastRateHash, sharedIpHash);
  assert.equal((await invoke(media, { slug, reference }, { 'x-vercel-forwarded-for': '192.0.2.11' })).code, 200);
  assert.notEqual(lastRateHash, sharedIpHash);
  assert.equal((await invoke(media, { slug, reference }, { 'x-vercel-forwarded-for': 'not-an-ip' })).code, 503);
});

test('only currently used legacy image references are signed, never revision-only assets or masks', async () => {
  reset(); const legacy = `supabase-storage://scene-revisions/${owner}/legacy-revision`;
  project.project_data.scenes[0].hotspots.push({ id: 'zone', type: 'image', title: 'Photo', body: 'Caption', yaw: 0, pitch: 0, imageUrl: legacy });
  assert.equal(authorizedMediaPath(project, legacy), `${owner}/legacy-revision`);
  project.project_data.scenes[0].hotspots = [];
  project.project_data.scenes[0].hotspots.push({
    id: 'old-photo', type: 'info', title: 'Converted zone', body: 'Details', yaw: 0, pitch: 0, imageUrl: legacy
  });
  assert.equal((await invoke(media, { slug, reference: legacy })).code, 404);
  project.project_data.scenes[0].hotspots = [];
  // The same path loses permission when only editing history references it.
  const prior = `supabase-storage://scene-revisions/${owner}/prior`;
  project.project_data.scenes[0].imageRevisions.push({
    id: 'rev', parentRevisionId: null, operation: 'initial', createdAt: '2025-01-01', prompt: 'Private',
    imageUrl: prior, selection: { type: 'mask', maskUrl: legacy }
  });
  for (const hidden of [prior, legacy]) {
    assert.equal(authorizedMediaPath(project, hidden), null);
    assert.equal((await invoke(media, { slug, reference: hidden })).code, 404);
  }
  assert.equal(signCalls, 0);
  assert.equal(authorizedMediaPath(project, `supabase-storage://scene-revisions/${owner}/../legacy-revision`), null);
  assert.equal(authorizedMediaPath(project, `supabase-storage://scene-revisions/${owner}/legacy-revision//extra`), null);
  assert.equal(authorizedMediaPath(project, `${reference}/`), null);
  assert.equal(authorizedMediaPath(project, `supabase-storage://scene-revisions/${owner}/44444444-4444-4444-8444-444444444444/${hash}`), null);
});

test('legacy multi-megabyte projects are chunked and stale snapshots are rejected', async () => {
  reset(); project.project_data.scenes[0].panoramaUrl = `data:image/png;base64,${'A'.repeat(7_060_000)}`;
  let offset = 0; let version; const chunks = [];
  do {
    const response = await invoke(loadProject, { slug, offset, version });
    assert.equal(response.code, 200); assert.ok(response.body.chunk.length <= 512 * 1024);
    chunks.push(response.body.chunk); version = response.body.version; offset = response.body.nextOffset;
  } while (offset !== null);
  assert.ok(chunks.length > 1);
  assert.equal(JSON.parse(chunks.join('')).project.project_data.scenes[0].panoramaUrl.length, project.project_data.scenes[0].panoramaUrl.length);
  const first = await invoke(loadProject, { slug, offset: 0 });
  project.title = 'Changed';
  assert.equal((await invoke(loadProject, { slug, offset: first.body.nextOffset, version: first.body.version })).code, 409);
});

test('classroom deactivation during project loading prevents a new chunk', async () => {
  reset(); deactivateAfterProjectRead = true;
  assert.equal((await invoke(loadProject, { slug, offset: 0 })).code, 404);
});

test('migration blocks public classroom enumeration and restricts shared object operations', () => {
  const storage = readFileSync(new URL('../supabase/migrations/allow_shared_project_media.sql', import.meta.url), 'utf8');
  const classroomSql = readFileSync(new URL('../supabase/migrations/harden_classroom_media_access.sql', import.meta.url), 'utf8');
  const supportSql = readFileSync(new URL('../supabase/migrations/create_classroom_access_support.sql', import.meta.url), 'utf8');
  assert.match(storage, /storage\.allow_any_operation/); assert.match(storage, /object\.get_authenticated/);
  assert.doesNotMatch(storage, /object\.list|object\.sign|request\.headers|x-udeesa-classroom/);
  assert.match(storage, /udeesa_media_private\.can_read_shared_project_media\(name\)/);
  assert.match(storage, /array_length\(pg_catalog\.string_to_array\(object_name, '\/'\), 1\) = 3/);
  assert.match(storage, /array_length\(pg_catalog\.string_to_array\(object_name, '\/'\), 1\) = 2/);
  for (const field of ['panoramaUrl', 'hotspots', 'imageRevisions', 'maskUrl']) assert.ok(storage.includes(field));
  for (const migration of [storage, classroomSql, supportSql]) assert.match(migration, /set search_path = ''/);
  assert.match(classroomSql, /drop policy if exists "Anyone can view active classroom links"/);
  assert.match(classroomSql, /revoke all on function public\.get_classroom_project_by_slug\(text\) from public, anon, authenticated/);
  assert.match(classroomSql, /udeesa_media_private\.can_record_classroom_analytics/);
  assert.match(classroomSql, /drop policy if exists "Authenticated users can insert analytics events"/);
  assert.match(classroomSql, /as restrictive for insert to anon, authenticated/i);
  assert.match(supportSql, /grant execute on function public\.consume_classroom_access_rate_limit\(text\) to service_role/);
});

process.on('exit', () => {
  if (oldUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = oldUrl;
  if (oldKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = oldKey;
});
