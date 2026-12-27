import { authConfigurationError, supabase } from './supabaseClient';
import { isProjectMediaReference, prepareProjectMediaForCloud, PROJECT_MEDIA_PREFIX, resolveProjectMedia } from './projectMedia';
import { downloadProjectImage, uploadProjectImage } from './projectMediaStorage';
import { createCloudProjectId } from '../utils/cloudProjectLink';
import { hasProjectChanges } from '../utils/projectChanges';
import type { Project } from '../types/project';
import type {
  CloudProject,
  CloudProjectCreatorProfile,
  CloudProjectSummary,
  CloudProjectWithProfile,
  SavedProjectSummary
} from '../types/cloudProject';
import { isLearnerProject, learnerLabels, type LearnerProjectRecord } from '../utils/learnerProject';
import { readLearnerSnapshot, resolveLearnerMedia } from './learnerDelivery';
import { validateProjectData } from '../utils/validation';

const PROJECT_LIST_TIMEOUT_MS = 15_000;
const PROJECT_DETAIL_TIMEOUT_MS = 60_000;

type SaveProjectToCloudParams = {
  userId: string;
  project: Project;
  existingProjectId?: string | null;
  newProjectId?: string;
  expectedUpdatedAt?: string;
  status?: 'draft' | 'published';
  isCurrent?: () => boolean;
};

type UpdateCloudProjectStatusParams = {
  userId: string;
  projectId: string;
  status: 'draft' | 'published';
  expectedUpdatedAt?: string;
};

type LoadCloudProjectParams = {
  publishedOnly?: boolean;
  signal?: AbortSignal;
  userId: string;
  projectId: string;
};

type DeleteCloudProjectParams = {
  userId: string;
  projectId: string;
};

type ProjectRow = {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  project_data: unknown;
  status: string | null;
  thumbnail_url: string | null;
  created_at: string;
  updated_at: string;
};

type ProjectSummaryRow = {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  status: string | null;
  thumbnail_url: string | null;
  created_at: string;
  updated_at: string;
};

type SavedProjectSummaryRow = Omit<ProjectSummaryRow, 'thumbnail_url'>;

type PublicCreatorProfileRow = {
  user_id: string;
  display_name: string | null;
  organization: string | null;
  avatar_url: string | null;
  bio: string | null;
};

type LoadPublishedProjectsParams = {
  limit?: number;
  search?: string;
  signal?: AbortSignal;
};

function isDevelopmentEnvironment() {
  return typeof import.meta !== 'undefined' && Boolean(import.meta.env?.DEV);
}

function requireSupabaseClient() {
  if (!supabase) {
    throw new Error(authConfigurationError);
  }

  return supabase;
}

async function withProjectRequestTimeout<T>(
  request: (signal: AbortSignal) => PromiseLike<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<T> {
  parentSignal?.throwIfAborted();
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;

  try {
    // Settle even when the underlying client ignores its abort signal.
    const interrupted = new Promise<never>((_, reject) => {
      cancel = () => {
        reject(parentSignal?.reason);
        controller.abort();
      };
      parentSignal?.addEventListener('abort', cancel, { once: true });
      timeoutId = setTimeout(() => {
        reject(Object.assign(new Error('Project request timed out.'), { code: 'CLOUD_PROJECT_TIMEOUT' }));
        controller.abort();
      }, timeoutMs);
    });
    return await Promise.race([request(controller.signal), interrupted]);
  } finally {
    if (cancel) parentSignal?.removeEventListener('abort', cancel);
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

function logProjectRequestError(
  operation: string,
  error: { code?: string; message?: string },
  status: number,
  project?: Project
) {
  console.error('[cloud-projects] request failed', {
    operation,
    status,
    code: error.code && /^[A-Z0-9_]{1,32}$/.test(error.code) ? error.code : null,
    message: error.code === '57014' ? 'Database statement timeout.' : null,
    ...(project ? {
      sceneCount: project.scenes.length,
      inlinePanoramaCharacters: project.scenes.reduce(
        (total, scene) => total + (scene.panoramaUrl.startsWith('data:') ? scene.panoramaUrl.length : 0),
        0
      )
    } : {})
  });
}

function projectRequestError(
  error: { code?: string; message?: string; details?: string; hint?: string },
  status: number
) {
  return { code: error.code, message: error.message, details: error.details, hint: error.hint, status };
}

function normalizeOptionalText(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function mapProjectRow(row: ProjectRow): CloudProject {
  const validated = validateProjectData(row.project_data);

  if (!validated.ok) {
    throw new Error(`Stored cloud project data is invalid: ${validated.error}`);
  }

  return {
    ...mapProjectSummaryRow(row),
    project_data: validated.value,
  };
}

function mapProjectSummaryRow(row: ProjectSummaryRow): CloudProjectSummary {
  return {
    id: row.id,
    user_id: row.user_id,
    title: row.title,
    description: row.description,
    status: row.status === 'published' ? 'published' : 'draft',
    thumbnail_url: row.thumbnail_url,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function mapSavedProjectSummaryRow(row: SavedProjectSummaryRow): SavedProjectSummary {
  return {
    id: row.id,
    user_id: row.user_id,
    title: row.title,
    description: row.description,
    status: row.status === 'published' ? 'published' : 'draft',
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function getProjectTitle(project: Project) {
  const trimmed = learnerLabels(project).name.trim();
  return trimmed || 'Untitled Project';
}

function getProjectDescription(project: Project) {
  const labels = learnerLabels(project);
  return normalizeOptionalText(labels.projectObjective ?? labels.description);
}

function getProjectThumbnail(project: Project) {
  const activeScene =
    project.scenes.find((scene) => scene.id === project.activeSceneId) ??
    project.scenes[0] ??
    null;

  const thumbnailUrl = activeScene?.panoramaUrl?.trim();
  return thumbnailUrl && !isProjectMediaReference(thumbnailUrl) && !thumbnailUrl.startsWith('data:') ? thumbnailUrl : null;
}

function mapCreatorProfileRow(row: PublicCreatorProfileRow): CloudProjectCreatorProfile {
  return {
    display_name: row.display_name,
    organization: row.organization,
    avatar_url: row.avatar_url,
    bio: row.bio
  };
}

export async function saveProjectToCloud({
  userId,
  project,
  existingProjectId,
  newProjectId,
  expectedUpdatedAt,
  status,
  isCurrent
}: SaveProjectToCloudParams): Promise<CloudProject> {
  if (isLearnerProject(project)) throw new Error('Open the original project or save a separate copy before editing.');
  const client = requireSupabaseClient();
  if (isCurrent && !isCurrent()) throw new Error('The account or project changed before saving.');
  const cloudProjectId = existingProjectId || newProjectId || createCloudProjectId();
  const serializationStarted = performance.now();
  const sourceBytes = isDevelopmentEnvironment() ? new Blob([JSON.stringify(project)]).size : undefined;
  const sourceSerializationMs = Math.round(performance.now() - serializationStarted);
  const started = performance.now();
  const storedProject = await prepareProjectMediaForCloud(project, async (source) => {
    if (isCurrent && !isCurrent()) throw new Error('The account or project changed before saving.');
    if (isProjectMediaReference(source)) {
      const path = source.slice(PROJECT_MEDIA_PREFIX.length);
      if (!path.startsWith(`${userId}/`)) throw Object.assign(new Error('This image belongs to another account.'), { code: 'MEDIA_PERMISSION' });
      if (path.startsWith(`${userId}/${cloudProjectId}/`)) return source;
      source = await downloadProjectImage(source);
      if (isCurrent && !isCurrent()) throw new Error('The account or project changed before saving.');
    }
    return uploadProjectImage(source, userId, cloudProjectId, isCurrent);
  });
  if (isCurrent && !isCurrent()) throw new Error('The account or project changed before saving.');
  const payload: {
    user_id: string;
    title: string;
    description: string | null;
    project_data: Project;
    thumbnail_url: string | null;
    status?: 'draft' | 'published';
  } = {
    user_id: userId,
    title: getProjectTitle(project),
    description: getProjectDescription(project),
    project_data: storedProject,
    thumbnail_url: getProjectThumbnail(storedProject)
  };

  if (status) {
    payload.status = status;
  }

  const payloadBytes = new Blob([JSON.stringify(payload)]).size;
  const mediaElapsedMs = Math.round(performance.now() - started);
  const databaseStarted = performance.now();

  if (existingProjectId) {
    let update = client
      .from('projects')
      .update(payload)
      .eq('id', existingProjectId)
      .eq('user_id', userId);
    if (expectedUpdatedAt) update = update.eq('updated_at', expectedUpdatedAt);
    const { data, error, status: responseStatus } = await update.select('*').single();
    if (isCurrent && !isCurrent()) throw new Error('The account or project changed while saving.');

    if (error) {
      console.error('[cloud-projects] save timing', { payloadBytes, mediaElapsedMs, databaseMs: Math.round(performance.now() - databaseStarted) });
      logProjectRequestError('update', error, responseStatus, project);
      throw projectRequestError(error, responseStatus);
    }

    if (isDevelopmentEnvironment()) console.info('[cloud-projects] save metrics', { sourceBytes, sourceSerializationMs, payloadBytes, mediaElapsedMs, databaseMs: Math.round(performance.now() - databaseStarted) });
    return { ...mapProjectRow(data as ProjectRow), project_data: project };
  }

  const { data, error, status: responseStatus } = await client
    .from('projects')
    .insert({
      ...payload,
      id: cloudProjectId,
      status: status ?? 'draft'
    })
    .select('*')
    .single();

  if (isCurrent && !isCurrent()) throw new Error('The account or project changed while saving.');

  if (error) {
    if (newProjectId && error.code === '23505') {
      // A previous insert may have succeeded before its response was lost.
      // Verify that exact write instead of issuing an unconditional update.
      const existing = await loadCloudProject({ userId, projectId: newProjectId });
      if (isCurrent && !isCurrent()) throw new Error('The account or project changed while saving.');
      const requested = validateProjectData(project);
      if (requested.ok && existing.id === newProjectId && existing.user_id === userId &&
        existing.project_data.activeSceneId === requested.value.activeSceneId &&
        !hasProjectChanges(requested.value, existing.project_data)) {
        return { ...existing, project_data: project };
      }
      throw Object.assign(new Error('The existing cloud project has different changes.'), { code: 'PROJECT_CONFLICT' });
    }
    console.error('[cloud-projects] save timing', { payloadBytes, mediaElapsedMs, databaseMs: Math.round(performance.now() - databaseStarted) });
    logProjectRequestError('insert', error, responseStatus, project);
    throw projectRequestError(error, responseStatus);
  }

  if (isDevelopmentEnvironment()) console.info('[cloud-projects] save metrics', { sourceBytes, sourceSerializationMs, payloadBytes, mediaElapsedMs, databaseMs: Math.round(performance.now() - databaseStarted) });
  return { ...mapProjectRow(data as ProjectRow), project_data: project };
}

export async function loadUserProjects(userId: string): Promise<SavedProjectSummary[]> {
  const client = requireSupabaseClient();
  const { data, error, status } = await withProjectRequestTimeout(
    (signal) => client
      .from('projects')
      .select('id,user_id,title,description,status,created_at,updated_at')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .abortSignal(signal),
    PROJECT_LIST_TIMEOUT_MS
  );

  if (error) {
    logProjectRequestError('list', error, status);
    throw projectRequestError(error, status);
  }

  return ((data ?? []) as SavedProjectSummaryRow[]).map(mapSavedProjectSummaryRow);
}

export async function loadPublishedProjects(
  params: LoadPublishedProjectsParams = {}
): Promise<CloudProjectWithProfile[]> {
  const limit = Math.max(1, Math.min(params.limit ?? 60, 120));
  const searchTerm = params.search?.trim().toLowerCase() ?? '';

  console.info('[explore] loading published projects', {
    limit,
    hasSearch: Boolean(searchTerm)
  });

  if (!supabase) {
    if (isDevelopmentEnvironment()) {
      console.warn('[explore] skipped published project load because Supabase is not configured');
    }
    return [];
  }

  const client = requireSupabaseClient();
  const { data, error } = await withProjectRequestTimeout(
    (signal) => client
      .from('projects')
      .select('id,user_id,title,description,thumbnail_url,status,created_at,updated_at')
      .eq('status', 'published')
      .order('updated_at', { ascending: false })
      .limit(limit)
      .abortSignal(signal),
    PROJECT_LIST_TIMEOUT_MS,
    params.signal
  );
  params.signal?.throwIfAborted();

  if (error) {
    console.error('[explore] native published project feed failed', {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
      raw: error
    });
    throw error;
  }

  const baseProjects = ((data ?? []) as ProjectSummaryRow[]).map(mapProjectSummaryRow);

  const creatorIds = Array.from(new Set(baseProjects.map((project) => project.user_id).filter(Boolean)));
  const creatorProfiles = new Map<string, CloudProjectCreatorProfile>();

  if (creatorIds.length > 0) {
    try {
      const { data: creatorData, error: creatorError } = await withProjectRequestTimeout(
        (signal) => client
          .from('public_creator_profiles')
          .select('user_id, display_name, organization, avatar_url, bio')
          .in('user_id', creatorIds)
          .abortSignal(signal),
        PROJECT_LIST_TIMEOUT_MS,
        params.signal
      );

      if (creatorError) {
        console.warn('[explore] could not load creator profile summaries', {
          message: creatorError.message,
          details: creatorError.details,
          hint: creatorError.hint,
          code: creatorError.code
        });
      } else {
        for (const row of (creatorData ?? []) as PublicCreatorProfileRow[]) {
          creatorProfiles.set(row.user_id, mapCreatorProfileRow(row));
        }
      }
    } catch (creatorProfileError) {
      params.signal?.throwIfAborted();
      console.warn('[explore] could not load creator profile summaries', {
        message:
          creatorProfileError instanceof Error
            ? creatorProfileError.message
            : 'Unknown creator profile load failure.'
      });
    }
  }

  const projectsWithProfiles = baseProjects.map((project) => ({
    ...project,
    creator_profile: creatorProfiles.get(project.user_id) ?? null
  }));

  if (!searchTerm) {
    console.info('[explore] native published projects loaded', {
      count: projectsWithProfiles.length,
      projectIds: projectsWithProfiles.map((project) => project.id),
      owners: [...new Set(projectsWithProfiles.map((project) => project.user_id))]
    });
    return projectsWithProfiles;
  }

  const filteredProjects = projectsWithProfiles.filter((project) => {
    const title = project.title.toLowerCase();
    const description = project.description?.toLowerCase() ?? '';
    const creatorName = project.creator_profile?.display_name?.toLowerCase() ?? '';
    const organization = project.creator_profile?.organization?.toLowerCase() ?? '';

    return (
      title.includes(searchTerm) ||
      description.includes(searchTerm) ||
      creatorName.includes(searchTerm) ||
      organization.includes(searchTerm)
    );
  });

  console.info('[explore] native published projects loaded', {
    count: filteredProjects.length,
    filteredFrom: projectsWithProfiles.length,
    projectIds: filteredProjects.map((project) => project.id),
    owners: [...new Set(filteredProjects.map((project) => project.user_id))]
  });

  return filteredProjects;
}

export async function loadPublishedProjectById(projectId: string, signal?: AbortSignal): Promise<LearnerProjectRecord> {
  const { project } = await withProjectRequestTimeout(
    requestSignal => readLearnerSnapshot({ projectId }, requestSignal), PROJECT_DETAIL_TIMEOUT_MS, signal
  );
  return resolveLearnerMedia(project, undefined, signal);
}

export async function loadCloudProject({ userId, projectId, publishedOnly, signal }: LoadCloudProjectParams): Promise<CloudProject> {
  const client = requireSupabaseClient();
  const { data, error, status } = await withProjectRequestTimeout(
    requestSignal => {
      const query = client.from('projects').select('*').eq('id', projectId).eq('user_id', userId);
      if (publishedOnly) query.eq('status', 'published');
      return query.abortSignal(requestSignal).single();
    },
    PROJECT_DETAIL_TIMEOUT_MS, signal
  );

  if (error) {
    logProjectRequestError('open', error, status);
    throw projectRequestError(error, status);
  }

  const project = mapProjectRow(data as ProjectRow);
  if (project.id !== projectId || project.user_id !== userId || (publishedOnly && project.status !== 'published')) {
    throw new Error('The requested project is unavailable.');
  }
  return { ...project, project_data: await resolveProjectMedia(project.project_data, downloadProjectImage) };
}

export async function deleteCloudProject({ userId, projectId }: DeleteCloudProjectParams): Promise<void> {
  const client = requireSupabaseClient();
  const { error } = await client
    .from('projects')
    .delete()
    .eq('id', projectId)
    .eq('user_id', userId);

  if (error) {
    throw error;
  }
}

export async function updateCloudProjectStatus({
  userId,
  projectId,
  status,
  expectedUpdatedAt
}: UpdateCloudProjectStatusParams): Promise<CloudProject> {
  const client = requireSupabaseClient();
  let update = client
    .from('projects')
    .update({ status })
    .eq('id', projectId)
    .eq('user_id', userId);
  if (expectedUpdatedAt) update = update.eq('updated_at', expectedUpdatedAt);
  const { data, error } = await update.select('*').single();

  if (error) {
    throw error;
  }

  console.info('[project status] updated', {
    projectId,
    status
  });

  return mapProjectRow(data as ProjectRow);
}
