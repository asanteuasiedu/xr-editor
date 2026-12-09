import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

globalThis.crypto ??= webcrypto;
const root = fileURLToPath(new URL('..', import.meta.url));
const result = await build({
  stdin: { contents: `export * from './src/lib/classroomService.ts'; export * from './src/utils/templates.ts';`, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs',
  plugins: [{ name: 'mock-client', setup(builder) {
    builder.onResolve({ filter: /^\.\/(supabaseClient|projectMediaStorage)$/ }, (args) => ({ path: args.path, namespace: 'mock-client' }));
    builder.onLoad({ filter: /.*/, namespace: 'mock-client' }, (args) => ({ loader: 'js', contents: args.path.endsWith('supabaseClient')
      ? `export const supabase = globalThis.__classroomClient; export const authConfigurationError = 'not configured';`
      : `export const downloadProjectImage = (...args) => globalThis.__classroomDownload(...args);` }));
  } }]
});
let inserted;
globalThis.__classroomClient = { from: () => {
  const query = { select: () => query, limit: async () => ({ error: null }),
    insert: (payload) => { inserted = payload; return query; },
    single: async () => ({ data: { ...inserted, id: 'classroom-id', created_at: '2025-01-01', updated_at: '2025-01-01' }, error: null }) };
  return query;
} };
globalThis.__classroomDownload = async (_reference, slug) => {
  assert.equal(slug, 'udeesa-old-abcdef'); return 'data:image/png;base64,YQ==';
};
const module = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
const { createProjectClassroom, loadClassroomProjectBySlug, createProjectFromTemplate } = module.exports;

test('new classroom links use 128 bits of randomness without changing legacy links', async () => {
  const first = await createProjectClassroom({ projectId: '12345678-project', ownerUserId: 'student-a', name: 'Group' });
  const second = await createProjectClassroom({ projectId: '12345678-project', ownerUserId: 'student-a', name: 'Group' });
  assert.match(first.share_slug, /^udeesa-12345678-[0-9a-f]{32}$/);
  assert.notEqual(first.share_slug, second.share_slug);
});

test('fresh client reassembles a large legacy classroom and resolves its referenced image', async () => {
  const originalFetch = globalThis.fetch;
  const data = createProjectFromTemplate('blankTour');
  data.description = 'A'.repeat(1_200_000);
  data.scenes[0].panoramaUrl = 'supabase-storage://scene-revisions/student-a/project-a/legacy';
  const snapshot = JSON.stringify({ classroom: { id: 'classroom-id', project_id: 'project-a', owner_user_id: 'student-a',
    name: 'Group', share_slug: 'udeesa-old-abcdef', is_active: true, created_at: '2025-01-01', updated_at: '2025-01-01' },
    project: { id: 'project-a', user_id: 'student-a', title: 'Project', status: 'draft', project_data: data,
      created_at: '2025-01-01', updated_at: '2025-01-01' } });
  let requests = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/classroom-project');
    const input = JSON.parse(options.body); assert.equal(input.slug, 'udeesa-old-abcdef');
    const end = Math.min(input.offset + 512 * 1024, snapshot.length); requests++;
    return Response.json({ chunk: snapshot.slice(input.offset, end), nextOffset: end < snapshot.length ? end : null, version: 'a'.repeat(64) });
  };
  try {
    const loaded = await loadClassroomProjectBySlug('udeesa-old-abcdef');
    assert.ok(requests > 1);
    assert.equal(loaded.project.project_data.scenes[0].panoramaUrl, 'data:image/png;base64,YQ==');
    assert.equal(loaded.project.project_data.description.length, 1_200_000);
  } finally { globalThis.fetch = originalFetch; }
});

test('client rejects an unavailable classroom without falling back to a public RPC', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 404 });
  try { await assert.rejects(loadClassroomProjectBySlug('invalid'), /unavailable/i); }
  finally { globalThis.fetch = originalFetch; }
});
