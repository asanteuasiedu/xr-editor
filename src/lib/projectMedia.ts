import type { Project, SceneImageRevision } from '../types/project';

export const PROJECT_MEDIA_PREFIX = 'supabase-storage://scene-revisions/';

export function isProjectMediaReference(value: string): boolean {
  return value.startsWith(PROJECT_MEDIA_PREFIX);
}

export function isEphemeralMediaUrl(value: string): boolean {
  if (value.startsWith('blob:')) return true;
  try {
    const url = new URL(value);
    const keys = Array.from(url.searchParams.keys(), (key) => key.toLowerCase());
    return /\/storage\/v1\/(?:object|render\/image)\/sign\//i.test(url.pathname) ||
      keys.includes('x-amz-signature') || keys.includes('x-goog-signature');
  } catch { return false; }
}

type MediaTransform = (value: string) => Promise<string>;

async function transformProjectMedia(
  project: Project, transform: MediaTransform, includeHistory: boolean
): Promise<Project> {
  const cache = new Map<string, Promise<string>>();
  const once = (value: string) => {
    let pending = cache.get(value);
    if (!pending) {
      pending = transform(value);
      cache.set(value, pending);
    }
    return pending;
  };
  const scenes: Project['scenes'] = [];
  for (const scene of project.scenes) {
    const panoramaUrl = await once(scene.panoramaUrl);
    const hotspots: typeof scene.hotspots = [];
    for (const hotspot of scene.hotspots) {
      hotspots.push(hotspot.imageUrl ? { ...hotspot, imageUrl: await once(hotspot.imageUrl) } : hotspot);
    }
    let imageRevisions: SceneImageRevision[] | undefined;
    if (scene.imageRevisions) {
      imageRevisions = [];
      for (const revision of scene.imageRevisions) {
        if (!includeHistory) { imageRevisions.push(revision); continue; }
        imageRevisions.push({
          ...revision,
          imageUrl: await once(revision.imageUrl),
          selection: revision.selection?.maskUrl
            ? { ...revision.selection, maskUrl: await once(revision.selection.maskUrl) }
            : revision.selection
        });
      }
    }
    scenes.push({ ...scene, panoramaUrl, hotspots, imageRevisions });
  }
  return { ...project, scenes };
}

export function prepareProjectMediaForCloud(project: Project, upload: MediaTransform): Promise<Project> {
  return transformProjectMedia(project, (value) => value.startsWith('data:image/') || isProjectMediaReference(value) || isEphemeralMediaUrl(value)
    ? upload(value) : Promise.resolve(value), true);
}

export function resolveProjectMedia(
  project: Project, download: MediaTransform, includeHistory = false
): Promise<Project> {
  return transformProjectMedia(project, (value) => isProjectMediaReference(value) || isEphemeralMediaUrl(value)
    ? download(value) : Promise.resolve(value), includeHistory);
}
