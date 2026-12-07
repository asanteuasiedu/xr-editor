import { supabase } from './supabaseClient';
import { createCloudProjectId } from '../utils/cloudProjectLink';

const BUCKET = 'scene-improve-temporary';
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_MASK_BYTES = 4 * 1024 * 1024;

export type ImprovePreview = {
  imageDataUrl: string;
  model: string;
  projectUpdatedAt: string;
  warnings: string[];
};

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the edit preview.'));
    reader.onload = () => typeof reader.result === 'string'
      ? resolve(reader.result) : reject(new Error('Could not read the edit preview.'));
    reader.readAsDataURL(blob);
  });
}

export async function requestSceneImprovement(params: {
  projectId: string; sceneId: string; revisionId: string | null; userId: string;
  imageUrl: string; mask: Blob; prompt: string; signal: AbortSignal;
}): Promise<ImprovePreview> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data: session } = await supabase.auth.getSession();
  if (!session.session || session.session.user.id !== params.userId) throw new Error('Sign in again to improve this scene.');
  if (params.mask.type !== 'image/png' || params.mask.size >= MAX_MASK_BYTES) {
    throw new Error('The PNG selection mask must be smaller than 4 MB.');
  }
  const sourceResponse = await fetch(params.imageUrl, { signal: params.signal });
  if (!sourceResponse.ok) throw new Error('Could not load the current panorama for editing.');
  const source = await sourceResponse.blob();
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(source.type) || source.size > MAX_SOURCE_BYTES) {
    throw new Error('Use a PNG, JPEG, or WebP panorama smaller than 20 MB.');
  }
  const requestId = createCloudProjectId();
  const prefix = `${params.userId}/${requestId}`;
  const sourcePath = `${prefix}/source`, maskPath = `${prefix}/mask.png`, resultPath = `${prefix}/result.png`;
  try {
    const sourceUpload = await supabase.storage.from(BUCKET).upload(sourcePath, source, { contentType: source.type, upsert: false });
    if (sourceUpload.error) throw new Error('Could not upload the panorama. Apply the scene-improve Storage migration and try again.');
    if (params.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const maskUpload = await supabase.storage.from(BUCKET).upload(maskPath, params.mask, { contentType: 'image/png', upsert: false });
    if (maskUpload.error) throw new Error('Could not upload the selection mask. Check Storage setup and try again.');
    if (params.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const response = await fetch('/api/improve-360-scene', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.session.access_token}` },
      body: JSON.stringify({ projectId: params.projectId, sceneId: params.sceneId,
        revisionId: params.revisionId, requestId, prompt: params.prompt }),
      signal: params.signal
    });
    const data = await response.json().catch(() => ({})) as {
      error?: string; resultPath?: string; model?: string; projectUpdatedAt?: string; warnings?: unknown;
    };
    if (!response.ok) throw new Error(data.error || 'Could not improve the scene. Try again later.');
    if (data.resultPath !== resultPath || !data.model || !data.projectUpdatedAt) {
      throw new Error('The edit preview response was invalid. No changes were applied.');
    }
    const downloaded = await supabase.storage.from(BUCKET).download(resultPath);
    if (downloaded.error || !downloaded.data) throw new Error('Could not retrieve the edit preview.');
    return {
      imageDataUrl: await blobToDataUrl(downloaded.data),
      model: data.model,
      projectUpdatedAt: data.projectUpdatedAt,
      warnings: Array.isArray(data.warnings) ? data.warnings.filter((item): item is string => typeof item === 'string') : []
    };
  } finally {
    await supabase.storage.from(BUCKET).remove([sourcePath, maskPath, resultPath]).catch(() => {});
  }
}

export { blobToDataUrl as improveMaskToDataUrl };
