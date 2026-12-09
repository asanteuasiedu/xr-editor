import type { Project } from '../types/project';
import { createCloudProjectId } from './cloudProjectLink';
import { validateProjectData } from './validation';

const LEGACY_DRAFT_KEY = 'xr-editor.local-draft.v1';
const DRAFT_PREFIX = 'xr-editor.local-draft.v2';

export type LocalDraftLoadResult =
  | { restored: false; project: null }
  | { restored: true; project: Project };

function scopeKey(userId: string | null) {
  return userId ? `${DRAFT_PREFIX}:user:${encodeURIComponent(userId)}` : `${DRAFT_PREFIX}:guest`;
}

function projectKey(scope: string, projectId: string) {
  return `${scope}:project:${encodeURIComponent(projectId)}`;
}

export function loadLocalDraft(userId: string | null): LocalDraftLoadResult {
  if (typeof window === 'undefined') return { restored: false, project: null };
  try {
    const scope = scopeKey(userId);
    const current = window.localStorage.getItem(`${scope}:current`);
    const raw = current ? window.localStorage.getItem(projectKey(scope, current)) : null;
    if (!raw) return { restored: false, project: null };
    const validated = validateProjectData(JSON.parse(raw) as unknown);
    return validated.ok && validated.value.id === current
      ? { restored: true, project: validated.value }
      : { restored: false, project: null };
  } catch {
    return { restored: false, project: null };
  }
}

export function saveLocalDraft(project: Project, userId: string | null): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const scope = scopeKey(userId);
    window.localStorage.setItem(projectKey(scope, project.id), JSON.stringify(project));
    window.localStorage.setItem(`${scope}:current`, project.id);
    return true;
  } catch {
    return false;
  }
}

export function copyGuestDraftToUser(project: Project, userId: string): Project {
  // A guest draft can share an ID with an older account draft or cloud link.
  const copy = { ...project, id: createCloudProjectId() };
  saveLocalDraft(copy, userId);
  return copy;
}

export function clearLocalDraft(userId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const scope = scopeKey(userId);
    const current = window.localStorage.getItem(`${scope}:current`);
    if (current) window.localStorage.removeItem(projectKey(scope, current));
    window.localStorage.removeItem(`${scope}:current`);
  } catch {
    // Leave existing drafts untouched when browser storage is unavailable.
  }
}

export function hasUnassignedLegacyDraft(): boolean {
  if (typeof window === 'undefined') return false;
  try { return window.localStorage.getItem(LEGACY_DRAFT_KEY) !== null; } catch { return false; }
}
