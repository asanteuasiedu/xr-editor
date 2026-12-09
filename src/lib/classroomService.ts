import { authConfigurationError, supabase } from './supabaseClient';
import { resolveProjectMedia } from './projectMedia';
import { downloadProjectImage } from './projectMediaStorage';
import type {
  ClassroomProjectLoadResult,
  CreateProjectClassroomInput,
  ProjectClassroom
} from '../types/classroom';
import { validateProjectData } from '../utils/validation';

type ClassroomRow = {
  id: string;
  project_id: string;
  owner_user_id: string;
  name: string;
  share_slug: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

type SupabaseErrorLike = {
  message?: string | null;
  details?: string | null;
  hint?: string | null;
  code?: string | null;
};

const MAX_CLASSROOM_SLUG_ATTEMPTS = 3;
const GENERIC_CLASSROOM_CREATE_ERROR =
  'Unable to create classroom. Confirm this project is saved to your account and the classroom database migration has been applied.';

function requireSupabaseClient() {
  if (!supabase) {
    throw new Error(authConfigurationError);
  }

  return supabase;
}

function normalizeOptionalText(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function mapProjectClassroom(row: ClassroomRow): ProjectClassroom {
  return {
    id: row.id,
    project_id: row.project_id,
    owner_user_id: row.owner_user_id,
    name: row.name,
    share_slug: row.share_slug,
    description: row.description,
    is_active: row.is_active,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function createRandomSlugSegment() {
  if (!globalThis.crypto?.getRandomValues) throw new Error('A secure connection is required to create classroom links.');
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function buildShareSlug(projectId: string) {
  const projectSegment = projectId.replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase() || 'project';
  return `udeesa-${projectSegment}-${createRandomSlugSegment()}`;
}

function getSupabaseErrorLike(error: unknown): SupabaseErrorLike | null {
  if (!error || typeof error !== 'object') {
    return null;
  }

  const possibleError = error as Record<string, unknown>;
  return {
    message: typeof possibleError.message === 'string' ? possibleError.message : null,
    details: typeof possibleError.details === 'string' ? possibleError.details : null,
    hint: typeof possibleError.hint === 'string' ? possibleError.hint : null,
    code: typeof possibleError.code === 'string' ? possibleError.code : null
  };
}

function getSupabaseErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }

  return getSupabaseErrorLike(error)?.message ?? '';
}

function isMissingProjectClassroomsTableError(error: unknown) {
  const normalized = getSupabaseErrorMessage(error).trim().toLowerCase();

  return (
    normalized.includes('relation "public.project_classrooms" does not exist') ||
    normalized.includes('relation "project_classrooms" does not exist') ||
    normalized.includes('relation \\"project_classrooms\\" does not exist') ||
    normalized.includes('could not find the table')
  );
}

function isPermissionOrRlsError(error: unknown) {
  const normalized = getSupabaseErrorMessage(error).trim().toLowerCase();

  return (
    normalized.includes('row-level security') ||
    normalized.includes('permission denied') ||
    normalized.includes('violates row-level security policy')
  );
}

function toFriendlyCreateClassroomError(error: unknown) {
  if (isMissingProjectClassroomsTableError(error)) {
    return new Error('Classroom database setup is missing. Please apply create_project_classrooms.sql in Supabase.');
  }

  if (isPermissionOrRlsError(error)) {
    return new Error(GENERIC_CLASSROOM_CREATE_ERROR);
  }

  const normalized = getSupabaseErrorMessage(error).trim().toLowerCase();
  if (normalized.includes('authentication is not configured')) {
    return new Error(authConfigurationError);
  }

  return new Error(GENERIC_CLASSROOM_CREATE_ERROR);
}

export async function verifyClassroomSetup(): Promise<boolean> {
  const client = requireSupabaseClient();
  const { error } = await client.from('project_classrooms').select('id').limit(1);

  if (!error) {
    return true;
  }

  if (isMissingProjectClassroomsTableError(error)) {
    return false;
  }

  throw error;
}

function isUniqueConstraintError(error: unknown) {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const errorCode = 'code' in error ? (error as { code?: unknown }).code : undefined;
  const errorMessage = 'message' in error ? (error as { message?: unknown }).message : undefined;

  return (
    errorCode === '23505' ||
    (typeof errorMessage === 'string' && errorMessage.toLowerCase().includes('duplicate key'))
  );
}

export async function createProjectClassroom(
  input: CreateProjectClassroomInput
): Promise<ProjectClassroom> {
  const client = requireSupabaseClient();
  const trimmedProjectId = input.projectId.trim();
  const trimmedOwnerUserId = input.ownerUserId.trim();
  const trimmedName = input.name.trim();

  if (!trimmedProjectId) {
    throw new Error('Save this project to your account before creating classroom links.');
  }

  if (!trimmedOwnerUserId) {
    throw new Error('Log in to manage classroom links.');
  }

  if (!trimmedName) {
    throw new Error('Enter a classroom or group name first.');
  }

  let hasClassroomSetup = false;
  try {
    hasClassroomSetup = await verifyClassroomSetup();
  } catch (error) {
    const errorDetails = getSupabaseErrorLike(error);
    console.error('[classrooms] failed to verify classroom setup', {
      message: errorDetails?.message ?? getSupabaseErrorMessage(error) ?? 'Unknown classroom setup failure.',
      details: errorDetails?.details ?? null,
      hint: errorDetails?.hint ?? null,
      code: errorDetails?.code ?? null,
      payload: {
        project_id: trimmedProjectId,
        owner_user_id: trimmedOwnerUserId,
        name: trimmedName
      }
    });
    throw toFriendlyCreateClassroomError(error);
  }

  if (!hasClassroomSetup) {
    throw new Error('Classroom database setup is missing. Please apply create_project_classrooms.sql in Supabase.');
  }

  for (let attempt = 0; attempt < MAX_CLASSROOM_SLUG_ATTEMPTS; attempt += 1) {
    const payload = {
      project_id: trimmedProjectId,
      owner_user_id: trimmedOwnerUserId,
      name: trimmedName,
      description: normalizeOptionalText(input.description),
      share_slug: buildShareSlug(trimmedProjectId),
      is_active: true
    };
    const { data, error } = await client
      .from('project_classrooms')
      .insert(payload)
      .select('*')
      .single();

    if (!error) {
      return mapProjectClassroom(data as ClassroomRow);
    }

    const errorDetails = getSupabaseErrorLike(error);
    console.error('[classrooms] failed to create classroom', {
      code: errorDetails?.code && /^[A-Z0-9_]{1,32}$/.test(errorDetails.code) ? errorDetails.code : null
    });

    if (!isUniqueConstraintError(error)) {
      throw toFriendlyCreateClassroomError(error);
    }

    if (attempt === MAX_CLASSROOM_SLUG_ATTEMPTS - 1) {
      throw new Error('Unable to create a unique classroom link. Please try again.');
    }
  }

  throw new Error('Unable to create a unique classroom link. Please try again.');
}

export async function loadProjectClassrooms(projectId: string): Promise<ProjectClassroom[]> {
  if (!projectId.trim()) {
    return [];
  }

  const client = requireSupabaseClient();
  const { data, error } = await client
    .from('project_classrooms')
    .select('*')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false });

  if (error) {
    throw error;
  }

  return ((data ?? []) as ClassroomRow[]).map(mapProjectClassroom);
}

export async function updateProjectClassroom(input: {
  classroomId: string;
  name?: string;
  description?: string;
  isActive?: boolean;
}): Promise<ProjectClassroom> {
  const client = requireSupabaseClient();
  const patch: Record<string, unknown> = {};

  if (typeof input.name === 'string') {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new Error('Classroom name cannot be empty.');
    }
    patch.name = trimmedName;
  }

  if (typeof input.description === 'string') {
    patch.description = normalizeOptionalText(input.description);
  }

  if (typeof input.isActive === 'boolean') {
    patch.is_active = input.isActive;
  }

  const { data, error } = await client
    .from('project_classrooms')
    .update(patch)
    .eq('id', input.classroomId)
    .select('*')
    .single();

  if (error) {
    throw error;
  }

  return mapProjectClassroom(data as ClassroomRow);
}

export async function deleteProjectClassroom(classroomId: string): Promise<void> {
  if (!classroomId.trim()) {
    return;
  }

  const client = requireSupabaseClient();
  const { error } = await client.from('project_classrooms').delete().eq('id', classroomId);

  if (error) {
    throw error;
  }
}

async function loadClassroomSnapshot(slug: string): Promise<ClassroomProjectLoadResult> {
  let offset = 0;
  let version: string | undefined;
  const chunks: string[] = [];
  for (let index = 0; index < 256; index += 1) {
    const response = await fetch('/api/classroom-project', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug, offset, version }), cache: 'no-store', referrerPolicy: 'no-referrer'
    });
    if (response.status === 404) throw new Error('This classroom link is unavailable.');
    if (response.status === 429) throw new Error('Too many classroom requests. Try again shortly.');
    if (!response.ok) throw new Error('Unable to load this classroom experience. Please try again.');
    const part = await response.json() as { chunk?: unknown; nextOffset?: unknown; version?: unknown };
    if (typeof part.chunk !== 'string' || part.chunk.length > 512 * 1024 ||
      typeof part.version !== 'string' || !/^[0-9a-f]{64}$/.test(part.version) ||
      (version && part.version !== version)) throw new Error('Unable to load this classroom experience. Please try again.');
    version = part.version;
    chunks.push(part.chunk);
    const end = offset + part.chunk.length;
    if (part.nextOffset === null) {
      let result: ClassroomProjectLoadResult;
      try { result = JSON.parse(chunks.join('')) as ClassroomProjectLoadResult; }
      catch { throw new Error('Unable to load this classroom experience. Please try again.'); }
      if (!result?.classroom?.is_active || result.classroom.share_slug !== slug ||
        !result.project || result.classroom.project_id !== result.project.id ||
        result.classroom.owner_user_id !== result.project.user_id) throw new Error('This classroom link is unavailable.');
      const validated = validateProjectData(result.project.project_data);
      if (!validated.ok) throw new Error('This classroom experience could not be loaded.');
      return { classroom: result.classroom, project: { ...result.project, project_data: validated.value } };
    }
    if (!part.chunk.length || part.nextOffset !== end) throw new Error('Unable to load this classroom experience. Please try again.');
    offset = end;
  }
  throw new Error('This classroom experience is too large to load.');
}

export async function loadClassroomBySlug(shareSlug: string): Promise<ProjectClassroom | null> {
  const slug = shareSlug.trim();
  if (!slug) return null;
  try { return (await loadClassroomSnapshot(slug)).classroom; }
  catch (error) {
    if (error instanceof Error && error.message === 'This classroom link is unavailable.') return null;
    throw error;
  }
}

export async function loadClassroomProjectBySlug(shareSlug: string): Promise<ClassroomProjectLoadResult | null> {
  const slug = shareSlug.trim();
  if (!slug) return null;
  const result = await loadClassroomSnapshot(slug);
  return {
    classroom: result.classroom,
    project: { ...result.project, project_data: await resolveProjectMedia(result.project.project_data, (reference) => downloadProjectImage(reference, slug)) }
  };
}
