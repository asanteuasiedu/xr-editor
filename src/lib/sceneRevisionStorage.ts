import { supabase } from './supabaseClient';

const BUCKET = 'scene-revisions';
const STORAGE_PREFIX = `supabase-storage://${BUCKET}/`;

export function isStoredSceneRevision(reference: string): boolean {
  return reference.startsWith(STORAGE_PREFIX);
}

export function isOwnedSceneRevision(reference: string, userId: string): boolean {
  return isStoredSceneRevision(reference) && reference.slice(STORAGE_PREFIX.length).split('/')[0] === userId;
}

export async function storeSceneRevisionImage(
  dataUrl: string, userId: string, revisionId: string, isCurrent?: () => boolean
): Promise<string> {
  if (!supabase) throw new Error('Supabase is not configured.');
  if (!dataUrl.startsWith('data:image/')) return dataUrl;

  const assertCurrent = () => {
    if (isCurrent && !isCurrent()) throw new Error('The account or project changed while saving.');
  };
  assertCurrent();
  const path = `${userId}/${revisionId}`;
  const blob = await (await fetch(dataUrl)).blob();
  assertCurrent();
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, {
    contentType: blob.type || 'application/octet-stream',
    upsert: false
  });
  assertCurrent();
  if (error && (error.status === 409 || error.statusCode === '409' || error.statusCode === 'Duplicate')) {
    const existing = await supabase.storage.from(BUCKET).download(path);
    assertCurrent();
    if (existing.error || !existing.data) {
      throw new Error('Could not verify the existing revision image. Please try again.');
    }
    const [expected, actual] = await Promise.all([blob.arrayBuffer(), existing.data.arrayBuffer()]);
    assertCurrent();
    const expectedBytes = new Uint8Array(expected);
    const actualBytes = new Uint8Array(actual);
    if (expectedBytes.length !== actualBytes.length || expectedBytes.some((byte, index) => byte !== actualBytes[index])) {
      throw new Error('A different revision image already uses this ID. Please try again.');
    }
  } else if (error) {
    console.error('[scene-revisions] image upload failed', { message: error.message, name: error.name });
    throw new Error('Could not store the revision image. Check your connection and the scene-revisions Storage setup.');
  }
  return `${STORAGE_PREFIX}${path}`;
}

export async function loadSceneRevisionImage(reference: string): Promise<string> {
  if (!isStoredSceneRevision(reference)) return reference;
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.storage.from(BUCKET).download(reference.slice(STORAGE_PREFIX.length));
  if (error || !data) {
    console.error('[scene-revisions] image download failed', { message: error?.message, name: error?.name });
    throw new Error('Could not load the previous image. Check your connection and try again.');
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the previous image.'));
    reader.onload = () => typeof reader.result === 'string'
      ? resolve(reader.result)
      : reject(new Error('Could not read the previous image.'));
    reader.readAsDataURL(data);
  });
}
