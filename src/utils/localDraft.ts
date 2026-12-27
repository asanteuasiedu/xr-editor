import { isLearnerProject } from './learnerProject';
import type { Project } from '../types/project';
import { createCloudProjectId } from './cloudProjectLink';
import { validateProjectData } from './validation';

const LEGACY_DRAFT_KEY = 'xr-editor.local-draft.v1';
const DRAFT_PREFIX = 'xr-editor.local-draft.v2';

// Only the receipt lives beside the draft. The existing project JSON stays portable.
export type DraftCloudVersion = { id: string; updatedAt: string; clean: boolean };
const seenRevisions = new Map<string, string>();

export type LocalDraftLoadResult =
  | { restored: false; project: null }
  | { restored: true; project: Project; cloud?: DraftCloudVersion };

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
    if (!current) return { restored: false, project: null };
    const key = projectKey(scope, current);
    const raw = window.localStorage.getItem(key);
    if (!raw) return { restored: false, project: null };
    const parsed: unknown = JSON.parse(raw);
    if (isLearnerProject(parsed)) return { restored: false, project: null };
    const validated = validateProjectData(parsed);
    if (!validated.ok || validated.value.id !== current) return { restored: false, project: null };
    const receipt = window.localStorage.getItem(key + ':revision');
    // Legacy drafts have no revision. Retain their exact value until the next autosave.
    seenRevisions.set(key, receipt ?? raw);
    let cloud: DraftCloudVersion | undefined;
    if (receipt && userId) {
      try {
        const version = JSON.parse(receipt).cloud;
        if (typeof version?.id === 'string' && typeof version.updatedAt === 'string') {
          cloud = { ...version, clean: version.clean === true };
        }
      } catch { /* Recover the draft conservatively if its receipt is damaged. */ }
    }
    return { restored: true, project: validated.value, cloud };
  } catch {
    return { restored: false, project: null };
  }
}

export function saveLocalDraft(project: Project, userId: string | null, cloud?: DraftCloudVersion): boolean {
  if (typeof window === 'undefined' || isLearnerProject(project)) return false;
  try {
    const scope = scopeKey(userId);
    const key = projectKey(scope, project.id);
    const seen = seenRevisions.get(key);
    const storage = window.localStorage;
    // A delayed autosave or pagehide must not overwrite another tab's revision.
    if (seen && (storage.getItem(key + ':revision') ?? storage.getItem(key)) !== seen) return false;
    const raw = JSON.stringify(project);
    storage.setItem(key, raw);
    storage.removeItem(key + ':revision');
    try {
      const receipt = JSON.stringify({ revision: createCloudProjectId(), cloud });
      storage.setItem(key + ':revision', receipt);
      seenRevisions.set(key, receipt);
    } catch {
      // A full store can still contain a valid recovery copy without a receipt.
      seenRevisions.set(key, raw);
    }
    storage.setItem(`${scope}:current`, project.id);
    return true;
  } catch {
    return false;
  }
}

export function discardLocalDraft(projectId: string, userId: string | null): boolean {
  try {
    const scope = scopeKey(userId);
    const key = projectKey(scope, projectId);
    const storage = window.localStorage;
    const seen = seenRevisions.get(key);
    if (!seen) return true; // Nothing from this editor session has reached storage.
    const latest = storage.getItem(key + ':revision') ?? storage.getItem(key);
    if (latest && latest !== seen) return false;
    if (storage.getItem(scope + ':current') === projectId) storage.removeItem(scope + ':current');
    storage.removeItem(key);
    storage.removeItem(key + ':revision');
    seenRevisions.delete(key);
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
    if (current) {
      const key = projectKey(scope, current);
      window.localStorage.removeItem(key);
      window.localStorage.removeItem(key + ':revision');
      seenRevisions.delete(key);
    }
    window.localStorage.removeItem(`${scope}:current`);
  } catch {
    // Leave existing drafts untouched when browser storage is unavailable.
  }
}

export function hasUnassignedLegacyDraft(): boolean {
  if (typeof window === 'undefined') return false;
  try { return window.localStorage.getItem(LEGACY_DRAFT_KEY) !== null; } catch { return false; }
}
