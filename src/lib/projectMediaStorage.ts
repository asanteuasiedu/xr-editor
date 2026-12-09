import { supabase } from './supabaseClient';
import { isEphemeralMediaUrl, PROJECT_MEDIA_PREFIX } from './projectMedia';

const BUCKET = 'scene-revisions';
const CHUNK_SIZE = 6 * 1024 * 1024;
const RESUME_PREFIX = 'xr-editor.media-upload.v1:';
const apiUrl = import.meta.env.VITE_SUPABASE_URL?.trim() ?? '';
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? '';

function mediaError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function assertCurrent(isCurrent?: () => boolean) {
  if (isCurrent && !isCurrent()) throw mediaError('MEDIA_STALE', 'The account or project changed.');
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(mediaError('MEDIA_READ', 'Could not read image.'));
    reader.onerror = () => reject(mediaError('MEDIA_READ', 'Could not read image.'));
    reader.readAsDataURL(blob);
  });
}

async function hashBlob(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function uploadError(status?: number): Error {
  if (status === 401 || status === 403) return mediaError('MEDIA_PERMISSION', 'Storage permission or session error.');
  if (status === 413) return mediaError('MEDIA_TOO_LARGE', 'The image exceeds the storage size limit.');
  return mediaError('MEDIA_UPLOAD', 'Image upload failed.');
}

function tusEndpoint(): string {
  const url = new URL(apiUrl);
  if (url.hostname.endsWith('.supabase.co') && !url.hostname.endsWith('.storage.supabase.co')) {
    url.hostname = url.hostname.replace(/\.supabase\.co$/, '.storage.supabase.co');
  }
  return `${url.origin}/storage/v1/upload/resumable`;
}

function resumeKey(path: string) { return `${RESUME_PREFIX}${path}`; }

function readResumeUrl(key: string, endpoint: string): string | null {
  try {
    const value = sessionStorage.getItem(key);
    if (!value) return null;
    const saved = new URL(value);
    const expected = new URL(endpoint);
    return saved.origin === expected.origin && saved.pathname.startsWith(`${expected.pathname}/`) ? saved.href : null;
  } catch { return null; }
}

function writeResumeUrl(key: string, value: string | null) {
  try { if (value) sessionStorage.setItem(key, value); else sessionStorage.removeItem(key); } catch { /* Upload still works without resume storage. */ }
}

async function uploadResumable(blob: Blob, path: string, token: string, isCurrent?: () => boolean) {
  const endpoint = tusEndpoint();
  const key = resumeKey(path);
  const headers = { authorization: `Bearer ${token}`, apikey: anonKey, 'Tus-Resumable': '1.0.0' };
  let url = readResumeUrl(key, endpoint);
  let offset = 0;
  if (url) {
    assertCurrent(isCurrent);
    const response = await fetch(url, { method: 'HEAD', headers });
    assertCurrent(isCurrent);
    if (response.status === 404 || response.status === 410) { writeResumeUrl(key, null); url = null; }
    else if (!response.ok) throw uploadError(response.status);
    else {
      const raw = response.headers.get('Upload-Offset');
      offset = raw === null ? NaN : Number(raw);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > blob.size) throw mediaError('MEDIA_UPLOAD', 'Invalid upload offset.');
    }
  }
  if (!url) {
    const metadata = Object.entries({ bucketName: BUCKET, objectName: path, contentType: blob.type, cacheControl: '3600' })
      .map(([keyName, value]) => `${keyName} ${btoa(value)}`).join(',');
    assertCurrent(isCurrent);
    const response = await fetch(endpoint, { method: 'POST', headers: {
      ...headers, 'Upload-Length': String(blob.size), 'Upload-Metadata': metadata, 'x-upsert': 'false'
    } });
    assertCurrent(isCurrent);
    if (!response.ok) throw uploadError(response.status);
    const location = response.headers.get('Location');
    if (!location) throw mediaError('MEDIA_UPLOAD', 'Upload location unavailable.');
    const candidate = new URL(location, endpoint);
    const expected = new URL(endpoint);
    if (candidate.origin !== expected.origin || !candidate.pathname.startsWith(`${expected.pathname}/`)) {
      throw mediaError('MEDIA_UPLOAD', 'Invalid upload location.');
    }
    url = candidate.href;
    writeResumeUrl(key, url);
  }
  while (offset < blob.size) {
    assertCurrent(isCurrent);
    const chunk = blob.slice(offset, Math.min(offset + CHUNK_SIZE, blob.size));
    const response = await fetch(url, { method: 'PATCH', headers: {
      ...headers, 'Content-Type': 'application/offset+octet-stream', 'Upload-Offset': String(offset)
    }, body: chunk });
    assertCurrent(isCurrent);
    if (!response.ok) throw uploadError(response.status);
    const next = Number(response.headers.get('Upload-Offset'));
    if (next !== offset + chunk.size) throw mediaError('MEDIA_UPLOAD', 'Invalid upload offset.');
    offset = next;
  }
  writeResumeUrl(key, null);
}

export async function uploadProjectImage(
  source: string, userId: string, projectId: string, isCurrent?: () => boolean
): Promise<string> {
  if (!supabase || !apiUrl || !anonKey) throw mediaError('MEDIA_CONFIGURATION', 'Storage is not configured.');
  assertCurrent(isCurrent);
  const { data, error } = await supabase.auth.getSession();
  assertCurrent(isCurrent);
  if (error || data.session?.user.id !== userId || !data.session.access_token) {
    throw mediaError('MEDIA_AUTH', 'Sign in again before saving.');
  }
  let blob: Blob;
  try {
    const response = await fetch(source);
    if (!response.ok) throw new Error('Image unavailable.');
    blob = await response.blob();
  } catch { throw mediaError('MEDIA_READ', 'Could not read image.'); }
  assertCurrent(isCurrent);
  if (!blob.type.startsWith('image/') || !blob.size) throw mediaError('MEDIA_READ', 'Invalid image.');
  const hash = await hashBlob(blob);
  assertCurrent(isCurrent);
  const path = `${userId}/${projectId}/${hash}`;
  const started = performance.now();
  try {
    const previous = await supabase.storage.from(BUCKET).download(path);
    assertCurrent(isCurrent);
    if (!previous.error && previous.data) {
      if (await hashBlob(previous.data) !== hash) throw mediaError('MEDIA_UPLOAD', 'Stored image verification failed.');
      assertCurrent(isCurrent);
      return `${PROJECT_MEDIA_PREFIX}${path}`;
    }
    if (blob.size > CHUNK_SIZE) {
      await uploadResumable(blob, path, data.session.access_token, isCurrent);
    } else {
      const result = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type, upsert: false });
      assertCurrent(isCurrent);
      if (result.error && result.error.statusCode !== '409' && result.error.status !== 409 && result.error.statusCode !== 'Duplicate') {
        throw uploadError(Number(result.error.statusCode || result.error.status));
      }
    }
    // Verify successful and duplicate uploads before trusting a durable reference.
    assertCurrent(isCurrent);
    const existing = await supabase.storage.from(BUCKET).download(path);
    assertCurrent(isCurrent);
    if (existing.error || !existing.data || await hashBlob(existing.data) !== hash) {
      throw mediaError('MEDIA_UPLOAD', 'Could not verify stored image.');
    }
    assertCurrent(isCurrent);
    return `${PROJECT_MEDIA_PREFIX}${path}`;
  } catch (error) {
    if (error instanceof Error && 'code' in error) {
      const code = typeof error.code === 'string' && ['MEDIA_STALE', 'MEDIA_PERMISSION', 'MEDIA_TOO_LARGE', 'MEDIA_UPLOAD'].includes(error.code)
        ? error.code : 'MEDIA_UPLOAD';
      if (code !== 'MEDIA_STALE') console.error('[project-media] upload failed', { code, sizeBytes: blob.size, elapsedMs: Math.round(performance.now() - started) });
      throw error;
    }
    console.error('[project-media] upload failed', { code: 'MEDIA_UPLOAD', sizeBytes: blob.size, elapsedMs: Math.round(performance.now() - started) });
    throw mediaError('MEDIA_UPLOAD', 'Image upload failed.');
  }
}

export async function downloadProjectImage(reference: string, classroomSlug?: string): Promise<string> {
  if (isEphemeralMediaUrl(reference)) {
    try {
      const response = await fetch(reference);
      if (!response.ok) throw new Error('Image unavailable.');
      return await toDataUrl(await response.blob());
    } catch { throw mediaError('MEDIA_DOWNLOAD', 'Could not load stored image.'); }
  }
  if (!supabase || !reference.startsWith(PROJECT_MEDIA_PREFIX)) throw mediaError('MEDIA_DOWNLOAD', 'Image reference is invalid.');
  const path = reference.slice(PROJECT_MEDIA_PREFIX.length);
  if (!/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_/-]+$/.test(path) || path.split('/').some((part) => !part || part === '..')) {
    throw mediaError('MEDIA_DOWNLOAD', 'Image reference is invalid.');
  }
  try {
    if (classroomSlug) {
      const authorization = await fetch('/api/classroom-media', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: classroomSlug, reference }), cache: 'no-store', referrerPolicy: 'no-referrer'
      });
      if (!authorization.ok) throw mediaError('MEDIA_DOWNLOAD', 'Could not load stored image.');
      const result = await authorization.json() as { signedUrl?: unknown };
      if (typeof result.signedUrl !== 'string') throw mediaError('MEDIA_DOWNLOAD', 'Could not load stored image.');
      const signed = new URL(result.signedUrl);
      const expectedPath = `/storage/v1/object/sign/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`;
      if (signed.origin !== new URL(apiUrl).origin || signed.pathname !== expectedPath || signed.username || signed.password) {
        throw mediaError('MEDIA_DOWNLOAD', 'Could not load stored image.');
      }
      const response = await fetch(signed.href, { cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit' });
      if (!response.ok) throw mediaError('MEDIA_DOWNLOAD', 'Could not load stored image.');
      return await toDataUrl(await response.blob());
    }
    const { data, error } = await supabase.storage.from(BUCKET).download(path);
    if (error || !data) throw mediaError('MEDIA_DOWNLOAD', 'Could not load stored image.');
    return await toDataUrl(data);
  } catch {
    throw mediaError('MEDIA_DOWNLOAD', 'Could not load stored image.');
  }
}
