import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const result = await build({
  stdin: { contents: "export * from './src/utils/logoutHome.ts';", resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs'
});
const module = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, require);
const { shouldShowLogoutHome, setLogoutHomePending } = module.exports;

test('intentional logout home marker survives refresh and can be cleared without touching drafts', () => {
  const values = new Map([['unrelated-draft', 'keep']]);
  globalThis.window = { sessionStorage: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key)
  } };
  assert.equal(shouldShowLogoutHome(), false);
  setLogoutHomePending(true);
  assert.equal(shouldShowLogoutHome(), true);
  setLogoutHomePending(false);
  assert.equal(shouldShowLogoutHome(), false);
  assert.equal(values.get('unrelated-draft'), 'keep');
});

test('unavailable session storage does not throw during logout', () => {
  globalThis.window = { get sessionStorage() { throw new Error('Storage unavailable'); } };
  assert.equal(shouldShowLogoutHome(), false);
  assert.doesNotThrow(() => setLogoutHomePending(true));
});
