import type { LearnerProjectRecord } from '../utils/learnerProject';

export type ProjectClassroom = {
  id: string;
  project_id: string;
  owner_user_id: string;
  name: string;
  share_slug: string;
  description?: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type CreateProjectClassroomInput = {
  projectId: string;
  ownerUserId: string;
  name: string;
  description?: string;
};

export type LearnerClassroom = Pick<ProjectClassroom,
  'id' | 'project_id' | 'owner_user_id' | 'name' | 'share_slug' | 'is_active'>;

export type ClassroomProjectLoadResult = {
  classroom: LearnerClassroom;
  project: LearnerProjectRecord;
};
