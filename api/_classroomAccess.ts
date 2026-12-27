import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { learnerRecord, PROJECT_FIELDS, snapshot, type ProjectRecord } from './_learnerDelivery.js';
export { setPrivateResponseHeaders, type DeliveryRequest as ClassroomRequest, type DeliveryResponse as ClassroomResponse } from './_learnerDelivery.js';
import type { DeliveryRequest as ClassroomRequest, DeliveryResponse as ClassroomResponse } from './_learnerDelivery.js';

export type ClassroomRecord = { id: string; project_id: string; owner_user_id: string; name: string; share_slug: string; is_active: boolean; updated_at: string };
export type ClassroomAccess = { client: SupabaseClient; classroom: ClassroomRecord; project: ProjectRecord };

export class ClassroomAccessError extends Error {
  constructor(public statusCode: number) { super('Classroom access unavailable.'); }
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
    .select('id,project_id,owner_user_id,name,share_slug,is_active,updated_at')
    .eq('share_slug', slug).eq('is_active', true).maybeSingle();
  if (classroomResult.error) throw new ClassroomAccessError(503);
  if (!classroomResult.data) throw new ClassroomAccessError(404);
  const classroom = classroomResult.data as ClassroomRecord;
  const projectResult = await client.from('projects')
    .select(PROJECT_FIELDS)
    .eq('id', classroom.project_id).maybeSingle();
  if (projectResult.error) throw new ClassroomAccessError(503);
  const project = projectResult.data as ProjectRecord | null;
  if (!project || !classroom.is_active || classroom.share_slug !== slug || classroom.owner_user_id !== project.user_id ||
    classroom.project_id !== project.id || (project.status !== 'draft' && project.status !== 'published')) {
    throw new ClassroomAccessError(404);
  }
  return { client, classroom, project };
}

export function authorizedMediaPath(project: ProjectRecord, reference: unknown): string | null {
  const prefix = 'supabase-storage://scene-revisions/';
  if (typeof reference !== 'string' || !reference.startsWith(prefix) || reference.length > 512) return null;
  const path = reference.slice(prefix.length);
  const parts = path.split('/');
  if ((parts.length !== 2 && parts.length !== 3) || parts[0] !== project.user_id ||
    !parts.every((part) => /^[a-zA-Z0-9_-]{1,128}$/.test(part)) ||
    (parts.length === 3 && (parts[1] !== project.id || !/^[0-9a-f]{64}$/.test(parts[2])))) return null;
  // Only an active panorama or an image zone in the authorized server
  // snapshot can be signed. History, inactive image fields and masks are private.
  const data = learnerRecord(project).project_data;
  const found = data.scenes.some(scene => scene.panoramaUrl === reference ||
    scene.hotspots.some(zone => zone.type === 'image' && zone.imageUrl === reference));
  return found ? path : null;
}

export function projectSnapshot(classroom: ClassroomRecord, project: ProjectRecord): { content: string; version: string } {
  const room = {
    id: classroom.id, project_id: classroom.project_id, owner_user_id: classroom.owner_user_id,
    name: classroom.name, share_slug: classroom.share_slug, is_active: classroom.is_active
  };
  const delivery = { classroom: room, project: learnerRecord(project) };
  return snapshot(delivery, [classroom.updated_at, project.updated_at, project.title]);
}

export async function assertClassroomUnchanged({ client, classroom, project }: ClassroomAccess): Promise<void> {
  const [freshClassroom, freshProject] = await Promise.all([
    client.from('project_classrooms').select('id,project_id,owner_user_id,share_slug,is_active,updated_at').eq('id', classroom.id).maybeSingle(),
    client.from('projects').select('id,user_id,status,updated_at').eq('id', project.id).maybeSingle()
  ]);
  if (freshClassroom.error || freshProject.error) throw new ClassroomAccessError(503);
  if (!freshClassroom.data || !freshProject.data || !freshClassroom.data.is_active ||
    freshClassroom.data.id !== classroom.id || freshProject.data.id !== project.id || freshProject.data.status !== project.status ||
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
