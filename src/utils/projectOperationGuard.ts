export type ProjectOperationContext = {
  userId: string | null;
  projectId: string;
  generation: number;
  sceneId?: string;
  scenePanorama?: string;
  sceneRevisionId?: string | null;
};

export function isProjectOperationCurrent(started: ProjectOperationContext, current: ProjectOperationContext): boolean {
  return started.userId === current.userId && started.projectId === current.projectId &&
    started.generation === current.generation && (!started.sceneId || started.sceneId === current.sceneId) &&
    (started.scenePanorama === undefined || started.scenePanorama === current.scenePanorama) &&
    (started.sceneRevisionId === undefined || started.sceneRevisionId === current.sceneRevisionId);
}

export function canEditOwnedProject(userId: string | null, cloudProjectId: string | null, ownerId: string | null): boolean {
  return Boolean(userId && (!cloudProjectId || ownerId === userId));
}
