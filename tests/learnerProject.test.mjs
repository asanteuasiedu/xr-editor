import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { author, revision, note, privateField, goal, reflection, excluded, authoredProject, publishedRow } from './learnerFixture.mjs';

const result = await build({
  stdin: { resolveDir: fileURLToPath(new URL('..', import.meta.url)), contents: [
    "export * from './src/utils/learnerProject';",
    "export * from './src/utils/exportImport';",
    "export * from './src/utils/presentationPackage';",
    "export * from './src/utils/localDraft';",
    "export * from './src/utils/sceneRevisions';",
    "export * from './src/lib/projectService';",
    "export * from './src/lib/classroomService';",
    "export * from './api/published-project';",
    "export { default as classroomHandler } from './api/classroom-project';"
  ].join('\n') },
  bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent',
  define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'local-only', setup(builder) {
    builder.onResolve({ filter: /^(@supabase\/supabase-js|\.\/supabaseClient|\.\/projectMediaStorage)$/ }, () => ({ path: 'fixture', namespace: 'local' }));
    builder.onLoad({ filter: /.*/, namespace: 'local' }, () => ({ contents: [
      'export const supabase = mock.db, authConfigurationError = "synthetic";',
      'export const createClient = (url, key) => { mock.keys.push(key); return mock.db; };',
      'export const downloadProjectImage = async (ref, slug) => { mock.media.push([ref, slug]); return ref; };',
      'export const uploadProjectImage = () => { throw Error("unexpected upload"); };'
    ].join('\n') }))
  } }]
});
const mock = { keys: [], downloads: [], media: [], requests: [], writes: [] };
const room = { id: 'room', name: 'Group', owner_user_id: 'student-a', project_id: publishedRow().id, share_slug: 'class-a',
  is_active: true, updated_at: 'v1', description: note, privateAccount: privateField };
let row;
mock.db = {
  async rpc() { return { data: true }; },
  from(table) {
    const filters = {};
    let payload;
    const query = {
      select() { return query; }, abortSignal() { return query; },
      eq(key, value) { filters[key] = value; return query; },
      insert(value) { payload = value; return query; }, update(value) { payload = value; return query; },
      async maybeSingle() {
        const value = table === 'projects' ? row : room;
        mock.requests.push({ table, filters });
        const match = Object.entries(filters).every(([k, v]) => v === value[k]);
        return { data: match ? value : null };
      },
      async single() {
        if (payload) {
          mock.writes.push({ filters, payload });
          row = { ...row, ...payload };
        }
        return { data: row };
      }
    };
    return query;
  }
};

const module = { exports: {} };
const document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
class URLMock extends URL {
  static createObjectURL(blob) { mock.downloads.push(blob); return 'blob:fixture'; }
  static revokeObjectURL() {}
}
const env = { SUPABASE_URL: 'https://example.test', SUPABASE_SERVICE_ROLE_KEY: 'classroom-only' };
new Function('module', 'exports', 'require', 'mock', 'document', 'URL', 'process', 'fetch', result.outputFiles[0].text)(
  module, module.exports, createRequire(import.meta.url), mock, document, URLMock, { env }, (...args) => mock.fetch(...args)
);
const api = module.exports;
const published = api.publishedProjectHandler('https://example.test', 'anonymous-only');

async function invoke(handler, body, method = 'POST') {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.code = code; return this; }, json(value) { this.data = value; } };
  await handler({ method, body, headers: { 'x-vercel-forwarded-for': '192.0.2.20' } }, res);
  assert.match(res.headers['Cache-Control'], /no-store/);
  return res;
}

test('projection preserves instruction and spatial geometry without aliasing or retaining private fields', () => {
  const source = authoredProject();
  const before = structuredClone(source);
  const playable = api.projectForLearner(source);
  assert.doesNotMatch(JSON.stringify(playable), excluded);
  assert.deepEqual(playable, api.projectForLearner(source));
  assert.equal(playable.id, source.id);
  assert.equal(playable.authorOrOrganization, source.authorOrOrganization);
  assert.equal(playable.description, source.description);
  assert.equal(playable.projectObjective, goal);
  assert.equal(playable.activeSceneId, 'one');
  assert.deepEqual(playable.scenes.map(scene => scene.id), ['one', 'two']);
  const [info, image, link, quiz, write, next] = playable.scenes[0].hotspots;
  assert.deepEqual(info.polygonPoints[0], { yaw: 5, pitch: 1 });
  assert.equal(info.zoneIntent, 'compare');
  assert.equal(info.difficulty, 'challenging');
  assert.equal(info.feedbackRewardState.badgeId, 'first');
  assert.equal(info.feedbackRewardState.points, 5);
  assert.equal(image.imageUrl, source.scenes[0].hotspots[1].imageUrl);
  assert.equal(link.url, 'https://example.test/learning-video');
  assert.equal(quiz.answerOptions[quiz.correctAnswerIndex], 'Correct');
  assert.equal(quiz.feedbackText, 'Explanation');
  assert.equal(write.reflectionPrompt, reflection);
  assert.equal(write.reflectionPlaceholder, 'Think…');
  assert.equal(write.completionLogic, 'submitted');
  assert.equal(next.targetSceneId, 'two');
  info.polygonPoints[0].yaw = 20;
  quiz.answerOptions.push('New');
  info.feedbackRewardState.message = 'Updated';
  assert.deepEqual(source, before);
});

test('legacy defaults and inferred polygon anchor survive, malformed content fails closed', () => {
  const old = { id: 'tour', name: 'Old', activeSceneId: 's', description: goal, scenes: [
    { id: 's', name: 'Room', panoramaUrl: '/image.jpg', hotspots: [
      { id: 'legacy', body: 'Read', title: 'Topic', shape: 'polygon', polygonPoints: [{yaw: 1,pitch: 2},{yaw: 2,pitch: 3},{yaw: 3,pitch: 4}] }
    ] }
  ] };
  const safe = api.projectForLearner(old);
  assert.equal(safe.projectObjective, goal);
  assert.equal(safe.scenes[0].hotspots[0].type, 'info');
  assert.equal(safe.scenes[0].hotspots[0].yaw, 2);
  assert.throws(() => api.projectForLearner({ ...old, activeSceneId: 'missing' }));
});

test('legacy AI defaults are excluded from playback and the original remains available to its owner', () => {
  const data = { ...authoredProject(), name: author, description: author, projectObjective: author };
  const safe = api.projectForLearner(data);
  assert.doesNotMatch(JSON.stringify(safe), excluded);
  assert.equal(data.name, author);
  assert.equal(data.scenes[0].generationPrompt, author);
});

test('real authorized classroom and published handlers deliver projected, deterministic, version-checked chunks', async () => {
  for (const classroom of [false, true]) {
    row = { ...publishedRow(), privateAccount: privateField, status: classroom ? 'draft' : 'published' };
    const route = classroom ? api.classroomHandler : published;
    const query = classroom ? { slug: room.share_slug } : { projectId: row.id };
    const old = JSON.stringify(classroom ? { classroom: room, project: row } : row);
    const result = await invoke(route, query);
    assert.equal(result.code, 200);
    assert.doesNotMatch(JSON.stringify(result.data), excluded);
    assert.match(result.data.chunk, new RegExp(goal));
    assert.match(result.data.chunk, new RegExp(reflection));
    console.log(classroom ? 'Classroom' : 'Published', 'synthetic JSON bytes', Buffer.byteLength(old), 'to', Buffer.byteLength(result.data.chunk));
    const active = 'supabase-storage://scene-revisions/student-a/active';
    row.project_data.scenes[1].panoramaUrl = active;
    row.project_data.scenes[0].panoramaUrl = 'data:image/jpeg;base64,' + 'A'.repeat(1_100_000);
    row.project_data.scenes[0].imageRevisions[0].imageUrl = 'supabase-storage://scene-revisions/student-a/hidden';
    const before = structuredClone(row);
    const first = await invoke(route, query);
    assert.deepEqual((await invoke(route, query)).data, first.data);
    let offset = 0;
    const responses = [];
    mock.media = [];
    mock.fetch = async (path, options) => {
      assert.equal(path, classroom ? '/api/classroom-project' : '/api/published-project');
      const body = JSON.parse(options.body);
      assert.equal(body.offset, offset);
      const { data, code } = await invoke(route, body);
      assert.equal(code, 200);
      assert.equal(data.version, first.data.version);
      assert.doesNotMatch(data.chunk, excluded);
      assert.ok(data.chunk.length <= 512 * 1024);
      responses.push(data.chunk);
      offset += data.chunk.length;
      if (data.nextOffset !== null) assert.equal(data.nextOffset, offset);
      return Response.json(data);
    };
    const loaded = classroom ? (await api.loadClassroomProjectBySlug(room.share_slug)).project : await api.loadPublishedProjectById(row.id);
    const content = responses.join('');
    assert.equal(responses.length, 3);
    assert.doesNotMatch(content, excluded);
    assert.ok(!content.includes('/hidden'));
    assert.deepEqual(JSON.parse(content).project.project_data, JSON.parse(JSON.stringify(loaded.project_data)));
    assert.equal(loaded.project_data.scenes[1].panoramaUrl, active);
    assert.deepEqual(mock.media, [[active, classroom ? room.share_slug : undefined]]);
    assert.deepEqual(row, before);
    const continuation = { ...query, offset: first.data.nextOffset, version: first.data.version };
    row.updated_at = 'changed';
    assert.equal((await invoke(route, continuation)).code, 409);
    row.updated_at = before.updated_at;
    row.project_data.name = 'Different';
    assert.equal((await invoke(route, continuation)).code, 409);
    assert.equal((await invoke(route, { ...query, offset: 2 })).code, 400);
  }
  assert.ok(mock.keys.includes('anonymous-only'));
});

test('anonymous handler always constrains id and status and never returns a private or malformed project', async () => {
  row = { ...publishedRow(), status: 'draft' };
  mock.keys = [];
  const query = { projectId: row.id };
  assert.equal((await invoke(published, query)).code, 404);
  assert.deepEqual(mock.requests.at(-1).filters, { id: row.id, status: 'published' });
  assert.equal((await invoke(published, { ...query, user_id: row.user_id })).code, 400);
  assert.equal((await invoke(published, query, 'GET')).code, 405);
  assert.equal((await invoke(published, { projectId: 'other' })).code, 404);
  row.status = 'published';
  row.project_data.scenes = [];
  const invalid = await invoke(published, query);
  assert.equal(invalid.code, 503);
  assert.doesNotMatch(JSON.stringify(invalid.data), excluded);
  assert.deepEqual([...new Set(mock.keys)], ['anonymous-only']);
  const requests = mock.requests.length;
  mock.fetch = async () => Response.json({}, { status: 503 });
  await assert.rejects(api.loadPublishedProjectById(row.id));
  assert.equal(mock.requests.length, requests);
});

test('both clients reject bad continuation data and public reads honor cancellation', async () => {
  for (const load of [() => api.loadPublishedProjectById('id'), () => api.loadClassroomProjectBySlug('slug')]) {
    for (const mode of ['version', 'offset', 'overflow']) {
      let calls = 0;
      mock.fetch = async () => Response.json({
        chunk: mode === 'overflow' ? 'a'.repeat(524289) : 'x',
        version: (++calls === 1 ? 'a' : 'b').repeat(64),
        nextOffset: mode === 'offset' ? 9 : calls
      });
      await assert.rejects(load(), /Unable to load/);
      assert.equal(calls, mode === 'version' ? 2 : 1);
    }
  }
  const abort = new AbortController();
  let signal;
  mock.fetch = (_url, options) => { signal = options.signal; return new Promise(() => {}); };
  const open = api.loadPublishedProjectById('id', abort.signal);
  abort.abort();
  await assert.rejects(open, { name: 'AbortError' });
  assert.equal(signal.aborted, true);
});

test('owner save, publish, edit, unpublish, reopen and authoring export preserve revision history', async () => {
  row = publishedRow();
  const source = row.project_data;
  const params = { userId: row.user_id, projectId: row.id };
  const save = { userId: row.user_id, newProjectId: row.id, project: source, status: 'draft' };
  await api.saveProjectToCloud(save);
  await api.updateCloudProjectStatus({ ...params, status: 'published' });
  const owner = await api.loadCloudProject({ ...params, publishedOnly: true });
  assert.deepEqual(mock.writes.at(-1).filters, { id: row.id, user_id: row.user_id });
  const display = api.projectForLearner(owner.project_data);
  const writes = mock.writes.length;
  await assert.rejects(api.saveProjectToCloud({ ...save, project: display, existingProjectId: row.id }), /original project/);
  assert.equal(mock.writes.length, writes);
  assert.equal(api.saveLocalDraft(display, 'student-a'), false);
  const edited = { ...owner.project_data, name: 'Edited project' };
  await api.saveProjectToCloud({ ...save, existingProjectId: row.id, project: edited, status: 'published' });
  await api.updateCloudProjectStatus({ ...params, status: 'draft' });
  const restored = (await api.loadCloudProject(params)).project_data;
  assert.equal(restored.name, edited.name);
  assert.equal(restored.scenes[0].generationPrompt, author);
  assert.equal(restored.scenes[0].currentRevisionId, 'rev2');
  assert.equal(restored.scenes[0].imageRevisions[1].model, revision);
  assert.equal(restored.scenes[0].imageRevisions[1].selection.maskUrl, '/masks/' + note);
  assert.equal(api.getPreviousImageRevision(restored.scenes[0]).id, 'rev1');
  mock.downloads = [];
  api.exportProjectToJson(restored);
  api.exportPresentationPackage(restored);
  const [full, html, playback, readme] = mock.downloads;
  const imported = await api.importProjectFromFile(full);
  assert.deepEqual(imported.scenes[0].imageRevisions, restored.scenes[0].imageRevisions);
  for (const file of [html, playback, readme]) assert.doesNotMatch(await file.text(), excluded);
  assert.match(await playback.text(), new RegExp(reflection));
  await assert.rejects(api.importProjectFromFile(playback), /editable project/);
});

test('embedded prior images and masks do not increase either serialized learner response', async () => {
  row = publishedRow();
  const baseline = await invoke(published, { projectId: row.id });
  const [old, current] = row.project_data.scenes[0].imageRevisions;
  old.imageUrl = 'data:image/png;base64,' + 'A'.repeat(1_048_576);
  current.selection.maskUrl = 'data:image/png;base64,' + 'B'.repeat(262_144);
  for (const classroom of [false, true]) {
    const before = classroom ? { classroom: room, project: row } : row;
    const response = classroom ? await invoke(api.classroomHandler, { slug: room.share_slug }) :
      await invoke(published, { projectId: row.id });
    assert.equal(response.code, 200);
    assert.equal(response.data.nextOffset, null);
    const after = response.data.chunk;
    assert.doesNotMatch(after, excluded);
    assert.doesNotMatch(after, /data:image/);
    assert.deepEqual(JSON.parse(after).project, JSON.parse(baseline.data.chunk).project);
    console.log(classroom ? 'Classroom' : 'Published', 'with synthetic inline history, JSON bytes',
      Buffer.byteLength(JSON.stringify(before)), 'to', Buffer.byteLength(after));
  }
});
