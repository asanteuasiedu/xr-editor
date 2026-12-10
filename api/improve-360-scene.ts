import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { SCENE_LIBRARY_ITEMS, STARTER_SCENE_PANORAMA_URL } from '../src/utils/sceneLibrary.js';
import { checkAlignment, compositeImprovement, decodeImproveInputs, ImproveInputError, prepareOpenAiEdit } from './_improveComposite.js';

type Request = { method?: string; body?: unknown; headers?: Record<string, string | string[] | undefined> };
type Response = { setHeader?: (name: string, value: string) => void; status: (code: number) => Response; json: (body: unknown) => void };
type Input = { projectId: string; sceneId: string; revisionId: string | null; requestId: string; prompt: string };
type SavedScene = { id?: unknown; panoramaUrl?: unknown; currentRevisionId?: unknown; imageRevisions?: unknown };
const BUCKET = 'scene-improve-temporary';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODEL = /^gpt-image-(?:2(?:-2026-04-21)?|2\.(?:5|6)-(?:sunburst|flare)(?:-2026-\d{2}-\d{2})?)$/;
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_MASK_BYTES = 4 * 1024 * 1024;

function parseInput(value: unknown): Input | null {
  if (!value || typeof value !== 'object') return null;

  const input = value as Record<string, unknown>;
  const revisionId = input.revisionId;

  if (revisionId !== null && typeof revisionId !== 'string') {
    return null;
  }

  if (
    typeof input.projectId !== 'string' ||
    !UUID.test(input.projectId) ||
    typeof input.requestId !== 'string' ||
    !UUID.test(input.requestId) ||
    typeof input.sceneId !== 'string' ||
    !input.sceneId.trim() ||
    input.sceneId.length > 200 ||
    typeof input.prompt !== 'string' ||
    !input.prompt.trim() ||
    input.prompt.length > 2000
  ) {
    return null;
  }

  return {
    projectId: input.projectId,
    requestId: input.requestId,
    sceneId: input.sceneId,
    revisionId: typeof revisionId === 'string' ? revisionId : null,
    prompt: input.prompt.trim()
  };
}

function digest(bytes: Uint8Array) { return createHash('sha256').update(bytes).digest('hex'); }

async function authoritativeSource(
  scene: SavedScene,
  userId: string,
  client: Pick<ReturnType<typeof createClient>, 'storage'>
): Promise<Buffer> {
  const url = scene.panoramaUrl;
  if (typeof url !== 'string') {
    throw new ImproveInputError('The saved scene has no panorama.');
  }

  const data = /^data:image\/(?:png|jpeg|webp);base64,([a-z0-9+/=\s]+)$/i.exec(url);
  if (data) return Buffer.from(data[1], 'base64');

  const storagePrefix = `supabase-storage://scene-revisions/${userId}/`;
  if (url.startsWith(storagePrefix)) {
    const storedPath = url.slice('supabase-storage://scene-revisions/'.length);

    if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)+$/.test(storedPath)) {
      throw new ImproveInputError('The saved panorama reference is invalid.');
    }

    const stored = await client.storage.from('scene-revisions').download(storedPath);

    if (!stored.error && stored.data && stored.data.size <= MAX_SOURCE_BYTES) {
      return Buffer.from(await stored.data.arrayBuffer());
    }

    throw new ImproveInputError(
      'The saved panorama is unavailable. Check storage access and try again.'
    );
  }

  const catalog = [
    ...SCENE_LIBRARY_ITEMS.map((item) => item.panoramaUrl),
    STARTER_SCENE_PANORAMA_URL
  ];

  if (catalog.includes(url) && url.startsWith('/scene-library/')) {
    return readFile(
      path.join(process.cwd(), 'public', 'scene-library', url.slice('/scene-library/'.length))
    );
  }

  if (Array.isArray(scene.imageRevisions)) {
    const revision = scene.imageRevisions.find(
      (item: unknown) =>
        item &&
        typeof item === 'object' &&
        (item as Record<string, unknown>).id === scene.currentRevisionId
    ) as Record<string, unknown> | undefined;

    const prefix = `supabase-storage://scene-revisions/${userId}/`;

    if (typeof revision?.imageUrl === 'string' && revision.imageUrl.startsWith(prefix)) {
      const stored = await client.storage
        .from('scene-revisions')
        .download(revision.imageUrl.slice('supabase-storage://scene-revisions/'.length));

      if (!stored.error && stored.data && stored.data.size <= MAX_SOURCE_BYTES) {
        return Buffer.from(await stored.data.arrayBuffer());
      }
    }
  }

  throw new ImproveInputError(
    'This panorama source cannot be verified. Upload it to the scene before improving.'
  );
}

export default async function handler(request: Request, response: Response) {
  if (request.method !== 'POST') {
    response.setHeader?.('Allow', 'POST');
    return response.status(405).json({ error: 'Use POST to improve a scene.' });
  }
  let body: unknown = request.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  const input = parseInput(body);
  if (!input) return response.status(400).json({ error: 'A saved project, scene, selection, and prompt are required.' });
  const header = request.headers?.authorization;
  const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return response.status(401).json({ error: 'Sign in to improve a scene.' });
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) return response.status(503).json({ error: 'Scene editing authentication is not configured.' });
  const client = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const auth = await client.auth.getUser(token);
  if (auth.error || !auth.data.user) return response.status(401).json({ error: 'Your session expired. Sign in again.' });
  const userId = auth.data.user.id;
  const sourcePath = `${userId}/${input.requestId}/source`;
  const maskPath = `${userId}/${input.requestId}/mask.png`;
  const outputPath = `${userId}/${input.requestId}/result.png`;
  let outputStored = false;
  try {
    const { data: project, error: projectError } = await client.from('projects')
      .select('user_id,project_data,updated_at').eq('id', input.projectId).eq('user_id', userId).maybeSingle();
    if (projectError || !project || project.user_id !== userId) {
      return response.status(403).json({ error: 'You can only improve projects you own.' });
    }
    const projectData = project.project_data as { scenes?: SavedScene[] } | null;
    const scene = Array.isArray(projectData?.scenes) ? projectData.scenes.find((item) => item.id === input.sceneId) : null;
    if (!scene || (scene.currentRevisionId ?? null) !== input.revisionId) {
      return response.status(409).json({ error: 'The saved scene changed. Save the project and select the area again.' });
    }
    const model = process.env.OPENAI_IMAGE_EDIT_MODEL?.trim() || 'gpt-image-2.5-sunburst';
    if (!MODEL.test(model)) return response.status(503).json({ error: 'The configured image-editing model is not supported.' });
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) return response.status(503).json({ error: 'Image editing is not configured on the server.' });
    const [sourceDownload, maskDownload] = await Promise.all([
      client.storage.from(BUCKET).download(sourcePath), client.storage.from(BUCKET).download(maskPath)
    ]);
    if (sourceDownload.error || !sourceDownload.data || maskDownload.error || !maskDownload.data) {
      return response.status(400).json({ error: 'The uploaded panorama or mask is unavailable.' });
    }
    if (sourceDownload.data.size > MAX_SOURCE_BYTES || maskDownload.data.size >= MAX_MASK_BYTES) {
      return response.status(413).json({ error: 'The panorama or selection mask is too large.' });
    }
    const [sourceBytes, maskBytes, authoritative] = await Promise.all([
      sourceDownload.data.arrayBuffer(), maskDownload.data.arrayBuffer(), authoritativeSource(scene, userId, client)
    ]);
    const sourceBuffer = Buffer.from(sourceBytes);
    if (digest(sourceBuffer) !== digest(authoritative)) {
      return response.status(409).json({ error: 'The panorama no longer matches the saved scene. Save and select again.' });
    }
    const source = await decodeImproveInputs(sourceBuffer, Buffer.from(maskBytes));
    const prepared = await prepareOpenAiEdit(source);
    const form = new FormData();
    form.append('model', model);
    form.append('image', new Blob([Uint8Array.from(prepared.image)], { type: 'image/png' }), 'panorama.png');
    form.append('mask', new Blob([Uint8Array.from(prepared.mask)], { type: 'image/png' }), 'mask.png');
    form.append('size', '1536x768');
    form.append('quality', 'medium');
    form.append('output_format', 'png');
    form.append('prompt', `Edit only the transparent masked region of this full 360-degree equirectangular panorama. Preserve every surrounding object, lighting, materials, architectural perspective, horizon, scale, and spherical continuity. Avoid camera or stitching artifacts, text, UI, logos and watermarks. Requested change: ${input.prompt}`);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 100_000);
    let upstream: globalThis.Response;
    try {
      upstream = await fetch('https://api.openai.com/v1/images/edits', {
        method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: form, signal: controller.signal
      });
    } finally { clearTimeout(timeout); }
    const result = await upstream.json().catch(() => ({})) as { data?: Array<{ b64_json?: string }>; error?: { code?: string; message?: string } };
    if (!upstream.ok) {
      console.error('[improve-360-scene] image edit failed', { status: upstream.status, code: result.error?.code, requestId: upstream.headers.get('x-request-id') });
      if (upstream.status === 429) return response.status(429).json({ error: 'Image editing is rate limited. Wait and try again.' });
      if ([400, 401, 403, 404].includes(upstream.status)) return response.status(503).json({ error: 'The configured image-editing model is unavailable or unsupported for this account.' });
      return response.status(502).json({ error: 'Image editing could not finish. Try again later.' });
    }
    const encoded = result.data?.[0]?.b64_json;
    if (!encoded || encoded.length > 50 * 1024 * 1024) return response.status(502).json({ error: 'The image-editing service returned an invalid image.' });
    const edited = Buffer.from(encoded, 'base64');
    const warnings = await checkAlignment(prepared.image, edited, prepared.selection);
    const output = await compositeImprovement(source, edited, prepared.seam);
    const upload = await client.storage.from(BUCKET).upload(outputPath, output, { contentType: 'image/png', upsert: false });
    if (upload.error) return response.status(503).json({ error: 'Could not store the edit preview. Check Storage setup and try again.' });
    outputStored = true;
    return response.status(200).json({ resultPath: outputPath, model, projectUpdatedAt: project.updated_at, warnings });
  } catch (error) {
    if (error instanceof ImproveInputError) return response.status(422).json({ error: error.message });
    if (error instanceof Error && error.name === 'AbortError') return response.status(504).json({ error: 'Image editing timed out. No changes were applied.' });
    console.error('[improve-360-scene] processing failed', { name: error instanceof Error ? error.name : 'unknown' });
    return response.status(500).json({ error: 'Could not prepare the edit. No changes were applied.' });
  } finally {
    await client.storage.from(BUCKET).remove(outputStored ? [sourcePath, maskPath] : [sourcePath, maskPath, outputPath]).catch(() => {});
  }
}
