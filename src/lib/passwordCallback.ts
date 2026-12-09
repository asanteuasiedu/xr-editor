import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { getPasswordErrorMessage } from './passwordUtils';

type CallbackKind = 'invite' | 'recovery' | 'signup';
type CallbackLocation = Pick<Location, 'pathname' | 'search' | 'hash'>;
type CallbackCredentials = { accessToken: string; refreshToken: string };
type StoredFlow = { storageKey: string; kind: CallbackKind; userId: string };
export type PasswordCallbackRoute =
  | { kind: CallbackKind; credentials: CallbackCredentials }
  | { kind: 'resume' }
  | { kind: 'error' };
export type PasswordCallbackSession = {
  kind: CallbackKind;
  user: User;
  updatePassword: (password: string) => Promise<void>;
  continueToEditor: () => Promise<void>;
  clear: () => void;
};

const CALLBACK_PATH = '/auth/set-password';
const FLOW_KEY = 'udeesa-password-callback-flow';
const STORAGE_PREFIX = 'udeesa-password-callback-';
const CREDENTIAL_KEYS = ['access_token', 'refresh_token', 'provider_token', 'provider_refresh_token', 'token', 'token_hash', 'code'];

export function getPasswordCallbackRoute(location: CallbackLocation): PasswordCallbackRoute | null {
  const fragment = new URLSearchParams(location.hash.replace(/^#/, ''));
  const query = new URLSearchParams(location.search);
  const hasQueryCredential = CREDENTIAL_KEYS.some((key) => query.has(key));
  const hasFragmentCredential = CREDENTIAL_KEYS.some((key) => fragment.has(key));
  const hasAuthError = (location.pathname === '/' || location.pathname === CALLBACK_PATH) &&
    ['error', 'error_code', 'error_description'].some((key) => query.has(key) || fragment.has(key));
  if (hasQueryCredential || hasAuthError) return { kind: 'error' };
  if (hasFragmentCredential) {
    const fragmentTypes = fragment.getAll('type');
    const queryTypes = query.getAll('type');
    if (fragmentTypes.length !== 1 || queryTypes.some((value) => value !== fragmentTypes[0]) ||
      queryTypes.length > 1 || fragment.getAll('access_token').length !== 1 ||
      fragment.getAll('refresh_token').length !== 1) return { kind: 'error' };
    const kind = fragmentTypes[0];
    const accessToken = fragment.get('access_token');
    const refreshToken = fragment.get('refresh_token');
    if ((kind !== 'invite' && kind !== 'recovery' && kind !== 'signup') || !accessToken || !refreshToken ||
      !fragment.get('expires_in') || !fragment.get('token_type')) return { kind: 'error' };
    return { kind, credentials: { accessToken, refreshToken } };
  }
  if (location.pathname === CALLBACK_PATH) return { kind: 'resume' };
  if ((location.pathname === '/' || location.pathname === CALLBACK_PATH) &&
    (fragment.has('type') || query.has('type'))) return { kind: 'error' };
  return null;
}

// Capture credentials once, then replace the current history entry before starting any client.
export function capturePasswordCallback(): PasswordCallbackRoute | null {
  const capturedWindow = window as Window & { __udeesaTakeAuthCallback?: () => CallbackLocation };
  const captured = capturedWindow.__udeesaTakeAuthCallback?.();
  const route = getPasswordCallbackRoute(captured ?? window.location);
  if (route) window.history.replaceState(null, '', CALLBACK_PATH);
  return route;
}

function readStoredFlow(storage: Storage): StoredFlow | null {
  try {
    const raw = storage.getItem(FLOW_KEY);
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (!value || typeof value !== 'object') return null;
    const flow = value as Partial<StoredFlow>;
    return typeof flow.storageKey === 'string' && flow.storageKey.startsWith(STORAGE_PREFIX) &&
      (flow.kind === 'invite' || flow.kind === 'recovery' || flow.kind === 'signup') &&
      typeof flow.userId === 'string' && flow.userId ? flow as StoredFlow : null;
  } catch {
    return null;
  }
}

function removeStoredFlow(storage: Storage, flow: StoredFlow | null) {
  if (flow) {
    storage.removeItem(flow.storageKey);
    storage.removeItem(`${flow.storageKey}-user`);
    storage.removeItem(`${flow.storageKey}-code-verifier`);
  }
  if (!flow || readStoredFlow(storage)?.storageKey === flow.storageKey) storage.removeItem(FLOW_KEY);
}

function createRevocableStorage(storage: Storage) {
  let active = true;
  return {
    adapter: {
      getItem: (key: string) => active ? storage.getItem(key) : null,
      setItem: (key: string, value: string) => { if (active) storage.setItem(key, value); },
      removeItem: (key: string) => { if (active) storage.removeItem(key); }
    },
    revoke: () => { active = false; }
  };
}

function withTimeout<T>(promise: PromiseLike<T>, milliseconds: number, onTimeout: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => { onTimeout(); reject(new Error('callback_timeout')); }, milliseconds);
    Promise.resolve(promise).then(
      (value) => { window.clearTimeout(timer); resolve(value); },
      (error: unknown) => { window.clearTimeout(timer); reject(error); }
    );
  });
}

function createCallbackClient(storage: ReturnType<typeof createRevocableStorage>['adapter'], storageKey: string,
  signal: AbortSignal): SupabaseClient {
  const url = import.meta.env.VITE_SUPABASE_URL?.trim() ?? '';
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? '';
  if (!url || !key) throw new Error('callback_configuration');
  return createClient(url, key, {
    global: { fetch: (input, init) => fetch(input, { ...init, signal }) },
    auth: { storage, storageKey, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'implicit' }
  });
}

export async function establishPasswordCallback(route: PasswordCallbackRoute): Promise<PasswordCallbackSession> {
  let storage: Storage;
  try {
    storage = window.sessionStorage;
    const probe = `${STORAGE_PREFIX}probe`;
    storage.setItem(probe, '1');
    storage.removeItem(probe);
  } catch {
    throw new Error('callback_storage');
  }
  const oldFlow = readStoredFlow(storage);
  if (route.kind === 'error') {
    removeStoredFlow(storage, oldFlow);
    throw new Error('callback_unavailable');
  }
  const incoming = route.kind !== 'resume';
  if (incoming) removeStoredFlow(storage, oldFlow);
  if (!incoming && !oldFlow) throw new Error('callback_unavailable');

  const kind: CallbackKind = route.kind === 'resume' ? oldFlow!.kind : route.kind;
  const randomBytes = incoming ? crypto.getRandomValues(new Uint8Array(16)) : null;
  const storageKey = randomBytes
    ? `${STORAGE_PREFIX}${Array.from(randomBytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
    : oldFlow!.storageKey;
  const guarded = createRevocableStorage(storage);
  const controller = new AbortController();
  let client: SupabaseClient | null = null;
  const discard = () => {
    guarded.revoke();
    controller.abort();
    client?.auth.stopAutoRefresh();
    try { removeStoredFlow(storage, { storageKey, kind, userId: '' }); } catch { /* Storage may be unavailable. */ }
  };
  try {
    client = createCallbackClient(guarded.adapter, storageKey, controller.signal);
    const initialized = await withTimeout(client.auth.initialize(), 20000, discard);
    if (initialized.error) throw initialized.error;
    if (route.kind !== 'resume') {
      const { data, error } = await withTimeout(client.auth.setSession({
        access_token: route.credentials.accessToken,
        refresh_token: route.credentials.refreshToken
      }), 20000, discard);
      if (error || !data.session || !data.user) throw error ?? new Error('callback_unavailable');
    }
    const { data, error } = await withTimeout(client.auth.getUser(), 15000, discard);
    if (error || !data.user || (!incoming && oldFlow?.userId !== data.user.id)) throw error ?? new Error('callback_unavailable');
    const user = data.user;
    storage.setItem(FLOW_KEY, JSON.stringify({ storageKey, kind, userId: user.id } satisfies StoredFlow));
    const callbackClient = client;
    return {
      kind,
      user,
      async updatePassword(password: string) {
        try {
          const { data: verified, error: verificationError } = await callbackClient.auth.getUser();
          if (verificationError || verified.user?.id !== user.id) throw verificationError ?? new Error('session expired');
          const { error: updateError } = await callbackClient.auth.updateUser({ password });
          if (updateError) throw updateError;
        } catch (updateError) {
          throw new Error(getPasswordErrorMessage(updateError));
        }
      },
      async continueToEditor() {
        try {
          const { data: verified, error: verificationError } = await callbackClient.auth.getUser();
          const { data: current, error: sessionError } = await callbackClient.auth.getSession();
          if (verificationError || sessionError || verified.user?.id !== user.id || !current.session) {
            throw verificationError ?? sessionError ?? new Error('session expired');
          }
          const { supabase } = await import('./supabaseClient');
          if (!supabase) throw new Error('session expired');
          const { data: adopted, error: adoptionError } = await supabase.auth.setSession({
            access_token: current.session.access_token, refresh_token: current.session.refresh_token
          });
          if (adoptionError || adopted.user?.id !== user.id) throw adoptionError ?? new Error('session expired');
        } catch (adoptionError) {
          throw new Error(getPasswordErrorMessage(adoptionError));
        }
      },
      clear: discard
    };
  } catch (error) {
    discard();
    if (error instanceof Error && /fetch|network/i.test(error.message)) throw new Error('callback_network');
    throw error;
  }
}
