export const author = 'UDEESA_TEST_AUTHOR_PROMPT_04A2';
export const revision = 'UDEESA_TEST_REVISION_METADATA_04A2';
export const note = 'UDEESA_TEST_EDITOR_NOTE_04A2';
export const privateField = 'UDEESA_TEST_PRIVATE_OWNER_FIELD_04A2';
export const goal = 'UDEESA_TEST_LEARNING_GOAL_04A2';
export const reflection = 'UDEESA_TEST_REFLECTION_PROMPT_04A2';
export const excluded = /UDEESA_TEST_(AUTHOR|REVISION|EDITOR|PRIVATE)|UDEESA_PRIVATE_REFLECTION|generationPrompt|imageRevisions|currentRevisionId|maskUrl|generationAttemptCount|aiGenerated|originalGenerationPrompt|editingState|privateAccount/;
export const image = '/scene-library/The Global Classroom.jpg';

export function authoredProject() {
  const hotspot = (id, type, extra = {}) => ({
    id, type, title: id, body: 'Instructional caption', yaw: -5, pitch: 5, ...extra
  });
  return {
    id: 'local-tour', name: 'Learning tour', activeSceneId: 'one', description: 'Learning description',
    authorOrOrganization: 'Public educator', projectObjective: goal, subjectOrDomain: 'Science',
    targetAgeOrGradeBand: 'High school', editingState: { note },
    reflectionResponses: { sample: 'UDEESA_PRIVATE_REFLECTION_TEST_04A1_7294' },
    scenes: [{
      id: 'one', name: 'Arrival', mediaType: 'image', panoramaUrl: image, generationPrompt: author,
      originalGenerationPrompt: author, aiGenerated: true, generationAttemptCount: 2, currentRevisionId: 'rev2',
      imageRevisions: [
        { id: 'rev1', parentRevisionId: null, prompt: author, operation: 'initial', createdAt: '2026-01-01', imageUrl: '/scene-library/starry-night-moon.jpg' },
        { id: 'rev2', parentRevisionId: 'rev1', prompt: revision, model: revision, operation: 'improve',
          createdAt: '2026-01-02', imageUrl: 'scene://active-panorama',
          selection: { type: 'mask', maskUrl: '/masks/' + note, width: 256, height: 128, areaPercentage: 25 } }
      ],
      editingState: note,
      hotspots: [
        hotspot('info', 'info', { shape: 'polygon', difficulty: 'challenging', zoneIntent: 'compare',
          polygonPoints: [{ yaw: 5, pitch: 1, note }, { yaw: 6, pitch: 3 }, { yaw: 7, pitch: 1 }],
          feedbackRewardState: { rewardType: 'badge', badgeId: 'first', message: 'Well done!', points: 5, editingState: note } }),
        hotspot('photo', 'image', { imageUrl: image }),
        hotspot('resource', 'externalLink', { url: 'https://example.test/learning-video' }),
        hotspot('quiz', 'multipleChoice', { questionPrompt: 'Which?', answerOptions: ['Correct', 'Other'], correctAnswerIndex: 0, feedbackText: 'Explanation' }),
        hotspot('write', 'reflection', { reflectionPrompt: reflection, reflectionPlaceholder: 'Think…', responseText: note }),
        hotspot('next', 'sceneLink', { targetSceneId: 'two' })
      ]
    }, {
      id: 'two', name: 'Uploaded panorama', mediaType: 'image', panoramaUrl: '/scene-library/starry-night-moon.jpg',
      hotspots: [hotspot('back', 'sceneLink', { targetSceneId: 'one' })]
    }]
  };
}
export function publishedRow() {
  return {
    id: '22222222-2222-4222-8222-222222222222', user_id: 'student-a', status: 'published', title: 'Learning tour',
    description: goal, thumbnail_url: null, created_at: '2026-01-01', updated_at: '2026-01-02', project_data: authoredProject()
  };
}
