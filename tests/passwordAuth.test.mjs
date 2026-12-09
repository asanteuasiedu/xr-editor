import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { webcrypto } from 'node:crypto';
import { build } from 'esbuild';

globalThis.BroadcastChannel = undefined;
const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const result = await build({
  stdin: {
    contents: `export * from './src/lib/passwordCallback.ts';
      export * from './src/lib/passwordUtils.ts';
      export * from './src/lib/passwordSession.ts';
      export * from './src/lib/authTransitions.ts';`,
    resolveDir: root, loader: 'ts'
  },
  define: {
    'import.meta.env.VITE_SUPABASE_URL': '"https://auth.example.test"',
    'import.meta.env.VITE_SUPABASE_ANON_KEY': '"mock-public-key"'
  },
  bundle: true, write: false, platform: 'node', format: 'cjs'
});
function loadModule() {
  const module = { exports: {} };
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
const { establishPasswordCallback, getPasswordCallbackRoute, capturePasswordCallback, getAuthTransition,
  getPasswordResetErrorMessage, getPasswordErrorMessage, validateNewPassword, updatePasswordForSession } = loadModule();

class MemoryStorage {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

function token() {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: 'student-b', exp: Math.floor(Date.now() / 1000) + 3600 })}.${Buffer.from('signature').toString('base64url')}`;
}
function fragment(type) {
  return `#${new URLSearchParams({ access_token: token(), refresh_token: 'fake-refresh', expires_in: '3600', token_type: 'bearer', type })}`;
}

function setupBrowser(path, { invalid = false, delayUser = false, shortenTimeout = false } = {}) {
  let url = new URL(path, 'https://editor.example.test');
  const sessionStorage = new MemoryStorage();
  const localStorage = new MemoryStorage();
  localStorage.setItem('existing-editor-session', 'student-a-session');
  const requests = [];
  let releaseUser;
  const location = {
    get href() { return url.href; }, get pathname() { return url.pathname; },
    get search() { return url.search; }, get hash() { return url.hash; },
    set hash(value) { url.hash = value; }
  };
  globalThis.crypto ??= webcrypto;
  globalThis.localStorage = localStorage;
  globalThis.document = { visibilityState: 'hidden' };
  const historyCalls = [];
  globalThis.window = {
    location, sessionStorage, localStorage,
    setTimeout: (callback, ms) => setTimeout(callback, shortenTimeout && ms >= 15000 ? 5 : ms),
    clearTimeout, addEventListener() {}, removeEventListener() {},
    history: { state: null, replaceState(_state, _title, nextUrl) { historyCalls.push('replace'); url = new URL(nextUrl, url); } }
  };
  const user = { id: 'student-b', email: 'student-b@example.test', aud: 'authenticated',
    role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2025-01-01T00:00:00Z' };
  globalThis.fetch = async (input, options = {}) => {
    const requestUrl = String(input);
    requests.push({ path: new URL(requestUrl).pathname, method: options.method ?? 'GET', body: options.body });
    if (!requestUrl.endsWith('/auth/v1/user')) throw new Error('Unexpected mocked Auth request');
    if (invalid) return new Response(JSON.stringify({ code: 'bad_jwt', message: 'Invalid session' }), {
      status: 401, headers: { 'Content-Type': 'application/json' }
    });
    if (delayUser) await new Promise(resolve => { releaseUser = resolve; });
    return new Response(JSON.stringify(user), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { location, localStorage, sessionStorage, requests, historyCalls, releaseUser: () => releaseUser?.() };
}

test('captures root invitation, recovery and signup without trusting conflicting markers', () => {
  for (const kind of ['invite', 'recovery', 'signup']) {
    const browser = setupBrowser(`/${fragment(kind)}`);
    assert.equal(getPasswordCallbackRoute(browser.location)?.kind, kind);
    const route = capturePasswordCallback();
    assert.equal(route?.kind, kind);
    assert.equal(browser.location.pathname, '/auth/set-password');
    assert.equal(browser.location.hash, '');
    assert.equal(browser.location.search, '');
    assert.deepEqual(browser.historyCalls, ['replace']);
  }
  assert.equal(getPasswordCallbackRoute(setupBrowser(`/?type=signup${fragment('invite')}`).location)?.kind, 'error');
  assert.equal(getPasswordCallbackRoute(setupBrowser(`/${fragment('unknown')}`).location)?.kind, 'error');
  assert.equal(getPasswordCallbackRoute(setupBrowser('/?access_token=synthetic&type=signup').location)?.kind, 'error');
  assert.equal(getPasswordCallbackRoute(setupBrowser('/#type=recovery').location)?.kind, 'error');
  assert.equal(getPasswordCallbackRoute(setupBrowser('/classroom/abc').location), null);
  assert.equal(getPasswordCallbackRoute(setupBrowser(`/classroom/abc${fragment('invite')}`).location)?.kind, 'invite');
});

for (const kind of ['invite', 'recovery', 'signup']) {
  test(`${kind} verifies a separate session without changing the editor account`, async () => {
    const browser = setupBrowser(`/${fragment(kind)}`);
    const session = await establishPasswordCallback(capturePasswordCallback());
    assert.equal(session.kind, kind);
    assert.equal(session.user.id, 'student-b');
    assert.equal(browser.location.hash, '');
    assert.equal(browser.location.search, '');
    assert.deepEqual([...browser.localStorage.values], [['existing-editor-session', 'student-a-session']]);
    if (kind !== 'signup') {
      await session.updatePassword('new-password');
      assert.equal(browser.requests.filter((request) => request.method === 'PUT').length, 1);
    } else {
      assert.equal(browser.requests.some((request) => request.method === 'PUT'), false);
    }
    session.clear();
    assert.equal(browser.sessionStorage.getItem('udeesa-password-callback-flow'), null);
    assert.deepEqual([...browser.localStorage.values], [['existing-editor-session', 'student-a-session']]);
  });
}

test('a verified callback resumes on refresh without consulting the editor session', async () => {
  const browser = setupBrowser(`/${fragment('recovery')}`);
  const first = await establishPasswordCallback(capturePasswordCallback());
  const reloaded = loadModule();
  const resumed = await reloaded.establishPasswordCallback(reloaded.capturePasswordCallback());
  assert.equal(resumed.kind, 'recovery');
  assert.equal(resumed.user.id, 'student-b');
  assert.equal(browser.localStorage.getItem('existing-editor-session'), 'student-a-session');
  resumed.clear(); first.clear();
});

test('invalid, expired, incomplete and query-credential callbacks are scrubbed and rejected', async () => {
  const invalid = setupBrowser(`/${fragment('invite')}`, { invalid: true });
  await assert.rejects(establishPasswordCallback(capturePasswordCallback()));
  assert.equal(invalid.location.hash, '');
  assert.equal(invalid.sessionStorage.getItem('udeesa-password-callback-flow'), null);
  for (const path of ['/#error=access_denied&error_code=otp_expired', '/#type=recovery', '/?access_token=synthetic&type=invite']) {
    const browser = setupBrowser(path);
    await assert.rejects(establishPasswordCallback(capturePasswordCallback()));
    assert.equal(browser.location.hash, '');
    assert.equal(browser.location.search, '');
    assert.equal(browser.localStorage.getItem('existing-editor-session'), 'student-a-session');
  }
});

test('a late SDK response cannot recreate temporary storage after timeout', async () => {
  const browser = setupBrowser(`/${fragment('invite')}`, { delayUser: true, shortenTimeout: true });
  await assert.rejects(establishPasswordCallback(capturePasswordCallback()), /callback_timeout/);
  browser.releaseUser();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal([...browser.sessionStorage.values.keys()].some((key) => key.startsWith('udeesa-password-callback-')), false);
  assert.equal(browser.localStorage.getItem('existing-editor-session'), 'student-a-session');
});

test('password validation and reauthentication recovery errors are explicit', () => {
  assert.ok(validateNewPassword('short', 'short'));
  assert.ok(validateNewPassword('long-enough', 'different'));
  assert.equal(validateNewPassword('long-enough', 'long-enough'), null);
  assert.match(getPasswordResetErrorMessage({ status: 429 }), /wait/i);
  assert.match(getPasswordErrorMessage({ code: 'reauthentication_needed' }), /Forgot Password/i);
  assert.equal(getAuthTransition('student-a', 'student-b').didSwitchUser, true);
  assert.equal(getAuthTransition(null, 'student-b').didLogin, true);
  assert.equal(getAuthTransition('student-a', null).didLogout, true);
});

test('signed-in password updates use a verified snapshot, not a later account', async () => {
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  let updated = false;
  const shared = { auth: { getSession: async () => ({ data: { session: {
    access_token: 'snapshot-a', refresh_token: 'snapshot-refresh', expires_at: expiresAt
  } }, error: null }) } };
  const isolated = { auth: {
    setSession: async () => ({ data: { user: { id: 'student-a' }, session: { expires_at: expiresAt } }, error: null }),
    updateUser: async () => { updated = true; return { error: null }; }
  } };
  await updatePasswordForSession(shared, () => isolated, 'student-a', 'secure-password');
  assert.equal(updated, true);
  updated = false;
  await assert.rejects(updatePasswordForSession(shared, () => isolated, 'student-b', 'secure-password'));
  assert.equal(updated, false);
});
