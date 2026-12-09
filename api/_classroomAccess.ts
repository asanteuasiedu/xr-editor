import { createHmac, createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type ClassroomRequest = { method?: string; headers?: Record<string, string | string[] | undefined>; body?: unknown };
export type ClassroomResponse = { setHeader?: (name: string, value: string) => void; status: (code: number) => ClassroomResponse; json: (body: unknown) => void };
export type ClassroomRecord = { id: string; project_id: string; owner_user_id: string; name: string; share_slug: string; description: string | null; is_active: boolean; created_at: string; updated_at: string };
export type ProjectRecord = { id: string; user_id: string; title: string; description: string | null; status: string; project_data: unknown; thumbnail_url: string | null; created_at: string; updated_at: string };
export type ClassroomAccess = { client: SupabaseClient; classroom: ClassroomRecord; project: ProjectRecord };

export class ClassroomAccessError extends Error {
  constructor(public statusCode: number) { super('Classroom access unavailable.'); }
}

export function setPrivateResponseHeaders(response: ClassroomResponse) {
  response.setHeader?.('Cache-Control', 'no-store, private, max-age=0');
  response.setHeader?.('Referrer-Policy', 'no-referrer');
  response.setHeader?.('X-Content-Type-Options', 'nosniff');
}

export function parseClassroomBody(body: unknown): Record<string, unknown> | null {
  if (typeof body === 'string') {
    if (Buffer.byteLength(body) > 4096) return null;
    try { body = JSON.parse(body); } catch { return null; }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const value = body as Record<string, unknown>;
  if (Object.keys(value).length > 4 || typeof value.slug !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(value.slug)) return null;
  return value;
}

function clientIp(headers: ClassroomRequest['headers']): string | null {
  const raw = headers?.['x-vercel-forwarded-for'] ?? headers?.['x-forwarded-for'];
  const value = (Array.isArray(raw) ? raw[0] : raw)?.split(',')[0]?.trim();
  return value && isIP(value) ? value : null;
}

export async function authorizeClassroom(request: ClassroomRequest, slug: string): Promise<ClassroomAccess> {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const ip = clientIp(request.headers);
  if (!url || !key || !ip) throw new ClassroomAccessError(503);
  const client = createClient(url, key, {
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15_000) }) },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  const subject = createHmac('sha256', key).update(`classroom-access-v1:${ip}`).digest('hex');
  const limit = await client.rpc('consume_classroom_access_rate_limit', { p_subject_hash: subject });
  if (limit.error || typeof limit.data !== 'boolean') throw new ClassroomAccessError(503);
  if (!limit.data) throw new ClassroomAccessError(429);
  const classroomResult = await client.from('project_classrooms')
    .select('id,project_id,owner_user_id,name,share_slug,description,is_active,created_at,updated_at')
    .eq('share_slug', slug).eq('is_active', true).maybeSingle();
  if (classroomResult.error) throw new ClassroomAccessError(503);
  if (!classroomResult.data) throw new ClassroomAccessError(404);
  const classroom = classroomResult.data as ClassroomRecord;
  const projectResult = await client.from('projects')
    .select('id,user_id,title,description,status,project_data,thumbnail_url,created_at,updated_at')
    .eq('id', classroom.project_id).maybeSingle();
  if (projectResult.error) throw new ClassroomAccessError(503);
  const project = projectResult.data as ProjectRecord | null;
  if (!project || !classroom.is_active || classroom.share_slug !== slug || classroom.owner_user_id !== project.user_id ||
    classroom.project_id !== project.id || (project.status !== 'draft' && project.status !== 'published')) {
    throw new ClassroomAccessError(404);
  }
  return { client, classroom, project };
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function authorizedMediaPath(project: ProjectRecord, reference: unknown): string | null {
  const prefix = 'supabase-storage://scene-revisions/';
  if (typeof reference !== 'string' || !reference.startsWith(prefix) || reference.length > 512) return null;
  const path = reference.slice(prefix.length);
  const parts = path.split('/');
  if ((parts.length !== 2 && parts.length !== 3) || parts[0] !== project.user_id ||
    !parts.every((part) => /^[a-zA-Z0-9_-]{1,128}$/.test(part)) ||
    (parts.length === 3 && (parts[1] !== project.id || !/^[0-9a-f]{64}$/.test(parts[2])))) return null;
  const data = object(project.project_data);
  if (!Array.isArray(data?.scenes)) return null;
  const found = data.scenes.some((value: unknown) => {
    const scene = object(value);
    if (!scene) return false;
    if (scene.panoramaUrl === reference) return true;
    if (Array.isArray(scene.hotspots) && scene.hotspots.some((item: unknown) => object(item)?.imageUrl === reference)) return true;
    return Array.isArray(scene.imageRevisions) && scene.imageRevisions.some((item: unknown) => {
      const revision = object(item);
      return revision?.imageUrl === reference || object(revision?.selection)?.maskUrl === reference;
    });
  });
  return found ? path : null;
}

export function projectSnapshot(classroom: ClassroomRecord, project: ProjectRecord): { content: string; version: string } {
  const content = JSON.stringify({ classroom, project });
  return { content, version: createHash('sha256').update(content).digest('hex') };
}

export async function assertClassroomUnchanged({ client, classroom, project }: ClassroomAccess): Promise<void> {
  const [freshClassroom, freshProject] = await Promise.all([
    client.from('project_classrooms').select('id,project_id,owner_user_id,share_slug,is_active,updated_at').eq('id', classroom.id).maybeSingle(),
    client.from('projects').select('id,user_id,status,updated_at').eq('id', project.id).maybeSingle()
  ]);
  if (freshClassroom.error || freshProject.error) throw new ClassroomAccessError(503);
  if (!freshClassroom.data || !freshProject.data || !freshClassroom.data.is_active ||
    freshClassroom.data.share_slug !== classroom.share_slug || freshClassroom.data.project_id !== project.id ||
    freshClassroom.data.owner_user_id !== project.user_id || freshClassroom.data.updated_at !== classroom.updated_at ||
    freshProject.data.user_id !== project.user_id || freshProject.data.updated_at !== project.updated_at ||
    (freshProject.data.status !== 'draft' && freshProject.data.status !== 'published')) throw new ClassroomAccessError(404);
}

export function respondAccessError(response: ClassroomResponse, error: unknown) {
  const status = error instanceof ClassroomAccessError ? error.statusCode : 503;
  response.status(status).json({ error: status === 429 ? 'Too many requests. Try again shortly.' :
    status === 404 ? 'This classroom link is unavailable.' : 'Classroom access is temporarily unavailable.' });
}
