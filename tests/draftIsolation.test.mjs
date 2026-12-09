import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const result = await build({
  stdin: { contents: `export * from './src/utils/localDraft.ts';
    export * from './src/utils/templates.ts';
    export * from './src/utils/projectOperationGuard.ts';
    export * from './src/lib/authTransitions.ts';`, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs'
});
const module = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, require);
const { saveLocalDraft, copyGuestDraftToUser, loadLocalDraft, clearLocalDraft, hasUnassignedLegacyDraft, createProjectFromTemplate,
  isProjectOperationCurrent, canEditOwnedProject, getAuthTransition } = module.exports;

class MemoryStorage {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}
function makeProject(name) {
  const project = createProjectFromTemplate('blankTour');
  project.name = name;
  return project;
}

test('guest, account login, logout, refresh and direct switches use separate drafts', () => {
  const storage = new MemoryStorage();
  globalThis.window = { localStorage: storage };
  const legacy = JSON.stringify(makeProject('Unassigned legacy draft'));
  storage.setItem('xr-editor.local-draft.v1', legacy);
  assert.equal(hasUnassignedLegacyDraft(), true);
  assert.equal(loadLocalDraft('student-a').restored, false);
  assert.equal(loadLocalDraft(null).restored, false);
  const guest = makeProject('Guest draft');
  const a = makeProject('Student A draft');
  const b = makeProject('Student B draft');
  assert.equal(saveLocalDraft(guest, null), true);
  assert.equal(saveLocalDraft(a, 'student-a'), true);
  assert.equal(saveLocalDraft(b, 'student-b'), true);
  assert.equal(loadLocalDraft(null).project.name, 'Guest draft');
  assert.equal(loadLocalDraft('student-a').project.name, 'Student A draft');
  assert.equal(loadLocalDraft('student-b').project.name, 'Student B draft');
  assert.equal(getAuthTransition(null, 'student-a').didLogin, true);
  assert.equal(getAuthTransition('student-a', 'student-b').didSwitchUser, true);
  assert.equal(getAuthTransition('student-b', null).didLogout, true);
  assert.equal(loadLocalDraft('student-a').project.name, 'Student A draft');
  clearLocalDraft('student-b');
  assert.equal(loadLocalDraft('student-b').restored, false);
  assert.equal(loadLocalDraft('student-a').project.name, 'Student A draft');
  assert.equal(loadLocalDraft(null).project.name, 'Guest draft');
  assert.equal(storage.getItem('xr-editor.local-draft.v1'), legacy);
});

test('a guest project carried into an account preserves older projects in that account', () => {
  const storage = new MemoryStorage();
  globalThis.window = { localStorage: storage };
  const earlier = makeProject('Earlier account project');
  const guest = { ...makeProject('New guest project'), id: earlier.id };
  saveLocalDraft(earlier, 'student-a');
  saveLocalDraft(guest, null);
  const copy = copyGuestDraftToUser(guest, 'student-a');
  assert.notEqual(copy.id, earlier.id);
  assert.equal(loadLocalDraft('student-a').project.name, 'New guest project');
  const stored = [...storage.values.values()];
  assert.ok(stored.some((value) => value.includes('Earlier account project')));
  assert.equal(loadLocalDraft(null).project.name, 'New guest project');
});

test('foreign or unknown cloud ownership is never editable', () => {
  assert.equal(canEditOwnedProject(null, null, null), false);
  assert.equal(canEditOwnedProject('student-b', 'cloud-id', 'student-a'), false);
  assert.equal(canEditOwnedProject('student-b', 'cloud-id', null), false);
  assert.equal(canEditOwnedProject('student-b', 'cloud-id', 'student-b'), true);
  assert.equal(canEditOwnedProject('student-b', null, null), true);
});

for (const operation of ['image generation', 'upload', 'project save']) {
  test(`late ${operation} results are discarded after account, project or scene changes`, async () => {
    const started = { userId: 'student-a', projectId: 'project-a', generation: 1, sceneId: 'scene-a', scenePanorama: 'image-a', sceneRevisionId: 'revision-a' };
    for (const current of [
      { ...started, userId: 'student-b' },
      { ...started, projectId: 'project-b' },
      { ...started, generation: 2 },
      { ...started, sceneId: 'scene-b' },
      { ...started, scenePanorama: 'image-b' },
      { ...started, sceneRevisionId: 'revision-b' }
    ]) {
      let finish;
      const pending = new Promise(resolve => { finish = resolve; });
      let applied = false;
      const work = (async () => { await pending; if (isProjectOperationCurrent(started, current)) applied = true; })();
      finish();
      await work;
      assert.equal(applied, false);
    }
    assert.equal(isProjectOperationCurrent(started, { ...started }), true);
  });
}
