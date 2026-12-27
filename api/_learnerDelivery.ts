import { createHash } from 'node:crypto';
import { projectForLearner, type LearnerProjectRecord } from '../src/utils/learnerProject.js';

export type DeliveryRequest = { method?: string; headers?: Record<string, string | string[] | undefined>; body?: unknown };
export type DeliveryResponse = {
  setHeader?: (name: string, value: string) => void;
  status: (code: number) => DeliveryResponse;
  json: (body: unknown) => void;
};
export type ProjectRecord = {
  id: string; user_id: string; title: string; status: string; project_data: unknown; updated_at: string;
};

export const PROJECT_FIELDS = 'id,user_id,title,status,project_data,updated_at';
const CHUNK_CHARACTERS = 512 * 1024;
const MAX_PROJECT_CHARACTERS = 128 * 1024 * 1024;

export function setPrivateResponseHeaders(response: DeliveryResponse) {
  response.setHeader?.('Cache-Control', 'no-store, private, max-age=0');
  response.setHeader?.('Referrer-Policy', 'no-referrer');
  response.setHeader?.('X-Content-Type-Options', 'nosniff');
}

export function learnerRecord(row: ProjectRecord): LearnerProjectRecord {
  if (typeof row.id !== 'string' || !row.id || typeof row.user_id !== 'string' || !row.user_id ||
      typeof row.title !== 'string' || (row.status !== 'draft' && row.status !== 'published')) {
    throw new Error('Invalid project record.');
  }
  const project = projectForLearner(row.project_data);
  return {
    id: row.id, user_id: row.user_id, status: row.status,
    title: project.name || 'Untitled Project', project_data: project
  };
}

export function snapshot(value: { project: LearnerProjectRecord }, revisions: string[]) {
  const content = JSON.stringify(value);
  // Bind the continuation to the exact playback data and source revisions.
  const version = createHash('sha256').update(JSON.stringify(revisions)).update(content).digest('hex');
  return { content, version };
}

export function chunkOffset(body: Record<string, unknown> | null) {
  const offset = body?.offset ?? 0;
  if (!body || typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 ||
      (offset > 0 && (typeof body.version !== 'string' || !/^[0-9a-f]{64}$/.test(body.version)))) return null;
  return offset;
}

export function sendChunk(response: DeliveryResponse, data: ReturnType<typeof snapshot>, offset: number, version: unknown) {
  if (data.content.length > MAX_PROJECT_CHARACTERS) {
    response.status(413).json({ error: 'This experience is too large to load.' });
    return;
  }
  if (offset > data.content.length || (offset > 0 && version !== data.version)) {
    response.status(409).json({ error: 'The experience changed. Please try again.' });
    return;
  }
  const end = Math.min(offset + CHUNK_CHARACTERS, data.content.length);
  response.status(200).json({
    chunk: data.content.slice(offset, end), nextOffset: end < data.content.length ? end : null, version: data.version
  });
}
