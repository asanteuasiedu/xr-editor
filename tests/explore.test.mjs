import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import sharp from 'sharp';

const root = fileURLToPath(new URL('..', import.meta.url));
const result = await build({
  stdin: { resolveDir: root, contents: `
    export * from './src/lib/projectService';
    export * from './src/data/featuredExternalExperiences';
    export * from './src/utils/sceneLibrary';
    export * from './src/utils/explorePreview';
  ` },
  bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent',
  define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'mock-client', setup(builder) {
    builder.onResolve({ filter: /^\.\/supabaseClient$/ }, () => ({ path: 'mock', namespace: 'mock' }));
    builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
      contents: "export const supabase = client; export const authConfigurationError = 'mock';"
    }));
  } }]
});
const client = {};
const module = { exports: {} };
new Function('module', 'exports', 'require', 'client', result.outputFiles[0].text)(
  module, module.exports, createRequire(import.meta.url), client
);
const { featuredExternalExperiences, CATALOG_PREVIEWS, resolveExplorePreviewUrl, loadUserProjects, loadPublishedProjects } = module.exports;

async function checkPreview(source, preview) {
  const file = (path) => new URL(`../public${path}`, import.meta.url);
  const original = await sharp(fileURLToPath(file(source))).metadata();
  const image = await sharp(fileURLToPath(file(preview))).metadata();
  assert.equal(image.format, 'webp');
  assert.equal(image.width, Math.min(original.width, 640));
  assert.ok(Math.abs(image.height - original.height * image.width / original.width) <= 1);
  assert.equal(resolveExplorePreviewUrl(preview), preview);
}

test('Featured cards use local derivatives or omit the image for unverified sources', async () => {
  assert.equal(featuredExternalExperiences.length, 10);
  const missing = featuredExternalExperiences.filter((entry) => !entry.thumbnailUrl);
  assert.deepEqual(missing.map((entry) => entry.id), ['the-diaspora', 'ada-shea-demo']);
  for (const { thumbnailUrl, experienceUrl } of featuredExternalExperiences) {
    assert.equal(new URL(experienceUrl).protocol, 'https:');
    if (!thumbnailUrl) continue;
    const [, name] = thumbnailUrl.match(/^\/explore-previews\/featured\/([a-z0-9-]+)\.webp$/);
    await checkPreview(`/featured-thumbnails/${name}.jpg`, thumbnailUrl);
  }
});

test('all catalog references resolve to small derivatives, never arbitrary image URLs', async () => {
  assert.equal(CATALOG_PREVIEWS.size, 8);
  const origin = 'https://editor.example.test';
  for (const [source, preview] of CATALOG_PREVIEWS) {
    await checkPreview(source, preview);
    assert.equal(resolveExplorePreviewUrl(source), preview);
    assert.equal(resolveExplorePreviewUrl(origin + encodeURI(source) + '?v=2#test', origin), preview);
  }
  for (const source of [null, '', 'DATA:image/jpeg;base64,AA', 'data:image/png;base64,' + 'A'.repeat(1_000_000),
    'blob:https://editor.example.test/123', 'supabase-storage://scene-revisions/user/image',
    'https://other.example.test/scene-library/The Forge.jpg', '/explore-previews/catalog/unknown.webp',
    '/scene-library/%xx', '/photos/thumb.jpg', '//remote.example.test/image.webp']) {
    assert.equal(resolveExplorePreviewUrl(source, origin), null);
  }
});

const row = { id: 'test', user_id: 'creator', title: 'Test Project', status: 'published' };
const projects = { data: [row], error: null };
const pending = new Promise(() => {});

function mockQueries(replies) {
  const requests = [];
  client.from = (table) => {
    const query = { table };
    requests.push(query);
    return {
      select(columns) { query.columns = columns.split(','); return this; },
      eq(...filter) { query.filter = filter; return this; },
      order(...order) { query.order = order; return this; },
      limit(limit) { query.limit = limit; return this; },
      in(...filter) { query.filter = filter; return this; },
      abortSignal(signal) { query.signal = signal; return replies.shift(); }
    };
  };
  return requests;
}

test('Saved and Explore request only metadata, with ownership, visibility, ordering and limits intact', async () => {
  const creator = { data: [{ user_id: 'creator', display_name: 'Fixture Author' }] };
  const requests = mockQueries([projects, projects, creator, projects, creator]);
  await loadUserProjects('creator');
  const feed = await loadPublishedProjects();
  assert.equal(feed[0].creator_profile.display_name, 'Fixture Author');
  await loadPublishedProjects({ limit: 200, search: 'fixture' });
  for (const request of requests.filter(({ table }) => table === 'projects')) {
    assert.ok(!request.columns.includes('*') && !request.columns.includes('project_data'));
    assert.deepEqual(request.order, ['updated_at', { ascending: false }]);
  }
  assert.deepEqual(requests[0].filter, ['user_id', 'creator']);
  assert.ok(!requests[0].columns.includes('thumbnail_url'));
  assert.deepEqual(requests[1].filter, ['status', 'published']);
  assert.ok(requests[1].columns.includes('thumbnail_url'));
  assert.equal(requests[1].limit, 60);
  assert.deepEqual(requests[2].filter, ['user_id', ['creator']]);
  assert.equal(requests[3].limit, 120);
});

test('a stalled feed aborts after 15 seconds and can be retried', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = mockQueries([pending, projects, { data: [] }]);
  const feed = loadPublishedProjects();
  t.mock.timers.tick(14_999);
  assert.equal(requests[0].signal.aborted, false);
  t.mock.timers.tick(1);
  await assert.rejects(feed, { code: 'CLOUD_PROJECT_TIMEOUT' });
  assert.equal(requests[0].signal.aborted, true);
  assert.equal((await loadPublishedProjects())[0].id, row.id);
});

test('creator timeout or failure keeps the published projects with fallback profiles', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = mockQueries([projects, pending, projects, { error: { message: 'Mock unavailable' } }]);
  const feed = loadPublishedProjects();
  await new Promise(setImmediate);
  t.mock.timers.tick(15_000);
  assert.equal((await feed)[0].creator_profile, null);
  assert.equal(requests[1].signal.aborted, true);
  assert.equal((await loadPublishedProjects())[0].creator_profile, null);
});

test('panel cancellation interrupts either request even when transport ignores abort', async () => {
  for (const replies of [[pending], [projects, pending]]) {
    const requests = mockQueries(replies);
    const controller = new AbortController();
    const feed = loadPublishedProjects({ signal: controller.signal });
    await new Promise(setImmediate);
    controller.abort();
    await assert.rejects(feed, { name: 'AbortError' });
    assert.equal(requests.at(-1).signal.aborted, true);
  }
});
