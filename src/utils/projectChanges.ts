import type { Project } from '../types/project';

// Projects are updated immutably. Unchanged scene arrays, hotspots and media
// short-circuit here. Only compare at a draft checkpoint or a navigation request.
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  }
  if (Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  return Object.keys(left).every(key => sameValue(left[key], right[key])) &&
    Object.keys(right).every(key => key in left || right[key] === undefined);
}

export function hasProjectChanges(current: Project, saved: Project | null): boolean {
  if (!saved) return true;
  if (current === saved) return false;
  // Following scene links and browsing scenes only change the active selection.
  return !sameValue(current, { ...saved, activeSceneId: current.activeSceneId });
}
