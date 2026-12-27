import type { FeedbackRewardState, Hotspot, Project, Scene } from '../types/project.js';
import { validateProjectData } from './validation.js';

// Explicit picks keep new authoring properties out of the playback contract.
export type LearnerInsightZone = Pick<Hotspot,
  'id' | 'shape' | 'type' | 'title' | 'body' | 'yaw' | 'pitch' | 'polygonPoints' |
  'targetSceneId' | 'url' | 'imageUrl' | 'questionPrompt' | 'answerOptions' |
  'correctAnswerIndex' | 'feedbackText' | 'reflectionPrompt' | 'reflectionPlaceholder' |
  'zoneType' | 'zoneIntent' | 'difficulty' | 'interactionType' | 'completionLogic'
> & { feedbackRewardState: Pick<FeedbackRewardState, 'rewardType' | 'message' | 'points' | 'badgeId'> };

export type LearnerScene = Pick<Scene, 'id' | 'name' | 'mediaType' | 'panoramaUrl'> & {
  hotspots: LearnerInsightZone[];
};

export type LearnerProject = Pick<Project,
  'id' | 'name' | 'description' | 'authorOrOrganization' | 'projectObjective' | 'activeSceneId'
> & { readonly delivery: 'learner'; scenes: LearnerScene[] };

export type LearnerProjectRecord = {
  id: string;
  user_id: string;
  title: string;
  status: 'draft' | 'published';
  project_data: LearnerProject;
};

// This marker guards against accidental saves. Access still depends on the
// authenticated owner, project association and server authorization.
export function isLearnerProject(value: unknown): value is LearnerProject {
  return typeof value === 'object' && value !== null && 'delivery' in value && value.delivery === 'learner';
}

function zoneForLearner(zone: Hotspot): LearnerInsightZone {
  const reward = zone.feedbackRewardState;
  const result: LearnerInsightZone = {
    id: zone.id, shape: zone.shape, type: zone.type, title: zone.title, body: zone.body,
    yaw: zone.yaw, pitch: zone.pitch,
    polygonPoints: zone.polygonPoints?.map(({ yaw, pitch }) => ({ yaw, pitch })),
    zoneType: zone.zoneType, zoneIntent: zone.zoneIntent, difficulty: zone.difficulty,
    interactionType: zone.interactionType, completionLogic: zone.completionLogic,
    feedbackRewardState: {
      rewardType: reward.rewardType, message: reward.message, points: reward.points, badgeId: reward.badgeId
    }
  };
  switch (zone.type) {
    case 'sceneLink': result.targetSceneId = zone.targetSceneId; break;
    case 'externalLink': result.url = zone.url; break;
    case 'image': result.imageUrl = zone.imageUrl; break;
    case 'reflection':
      result.reflectionPrompt = zone.reflectionPrompt;
      result.reflectionPlaceholder = zone.reflectionPlaceholder;
      break;
    case 'multipleChoice':
      result.questionPrompt = zone.questionPrompt;
      result.answerOptions = zone.answerOptions?.slice();
      // Current local scoring and feedback require the key. This is inspectable.
      result.correctAnswerIndex = zone.correctAnswerIndex;
      result.feedbackText = zone.feedbackText;
      break;
  }
  return result;
}

// Older AI drafts copied the first prompt into public defaults. Only suppress
// exact copies of these defaults. Never scan or change authored zone content.
export function learnerLabels(project: Project) {
  const scene = project.scenes[0];
  const prompt = scene?.originalGenerationPrompt?.trim() || scene?.generationPrompt?.trim();
  if (!prompt) return { name: project.name, description: project.description, projectObjective: project.projectObjective };
  const words = prompt.split(/\s+/).slice(0, 7).join(' ');
  const defaultName = words.charAt(0).toUpperCase() + words.slice(1);
  return {
    name: project.name === defaultName ? 'Generated XR Project' : project.name,
    description: project.description?.trim() === prompt ? '' : project.description,
    projectObjective: project.projectObjective?.trim() === prompt ? '' : project.projectObjective
  };
}

export function projectForLearner(input: unknown): LearnerProject {
  const checked = validateProjectData(input);
  if (!checked.ok) throw new Error('The experience could not be loaded.');
  const project = checked.value;
  const labels = learnerLabels(project);
  return {
    delivery: 'learner', id: project.id, name: labels.name, description: labels.description,
    authorOrOrganization: project.authorOrOrganization, projectObjective: labels.projectObjective,
    activeSceneId: project.activeSceneId,
    scenes: project.scenes.map(scene => ({
      id: scene.id, name: scene.name, mediaType: scene.mediaType, panoramaUrl: scene.panoramaUrl,
      hotspots: scene.hotspots.map(zoneForLearner)
    }))
  };
}
