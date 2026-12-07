import type { Scene, SceneImageRevision } from '../types/project';
import { createCloudProjectId } from './cloudProjectLink';

// The initial image already lives in scene.panoramaUrl; do not duplicate its data URL.
export const ACTIVE_PANORAMA_REFERENCE = 'scene://active-panorama';

export function createInitialImageRevision(scene: Scene): SceneImageRevision {
  return {
    id: createCloudProjectId(),
    parentRevisionId: null,
    imageUrl: ACTIVE_PANORAMA_REFERENCE,
    operation: 'initial',
    prompt: scene.generationPrompt ?? '',
    createdAt: new Date().toISOString(),
    aiGenerated: scene.aiGenerated === true
  };
}

export function initializeGeneratedScene(scene: Scene, imageUrl: string, prompt: string, model?: string): Scene {
  const revision: SceneImageRevision = {
    id: createCloudProjectId(),
    parentRevisionId: null,
    imageUrl: ACTIVE_PANORAMA_REFERENCE,
    operation: 'initial',
    prompt,
    model,
    createdAt: new Date().toISOString(),
    aiGenerated: true
  };
  return {
    ...scene,
    mediaType: 'image',
    panoramaUrl: imageUrl,
    aiGenerated: true,
    generationPrompt: prompt,
    originalGenerationPrompt: prompt,
    generationAttemptCount: 1,
    currentRevisionId: revision.id,
    imageRevisions: [revision]
  };
}

export function getPreviousImageRevision(scene: Scene): SceneImageRevision | null {
  const revisions = scene.imageRevisions ?? [];
  const current = revisions.find((revision) => revision.id === scene.currentRevisionId);
  return current?.parentRevisionId
    ? revisions.find((revision) => revision.id === current.parentRevisionId) ?? null
    : null;
}
