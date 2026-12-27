import type { ClassroomProjectLoadResult } from '../types/classroom';
import { projectForLearner, type LearnerProjectRecord } from '../utils/learnerProject';
import { resolveProjectMedia } from './projectMedia';
import { downloadProjectImage } from './projectMediaStorage';

type Source = { slug: string } | { projectId: string };
type Snapshot = { project: LearnerProjectRecord; classroom?: ClassroomProjectLoadResult['classroom'] };

export async function readLearnerSnapshot(source: Source, signal?: AbortSignal): Promise<Snapshot> {
  const classroom = 'slug' in source;
  const endpoint = classroom ? '/api/classroom-project' : '/api/published-project';
  const label = classroom ? 'classroom' : 'published';
  const unavailable = classroom ? 'This classroom link is unavailable.' : 'This published experience is unavailable.';
  const failure = new Error(`Unable to load this ${label} experience. Please try again.`);
  const chunks: string[] = [];
  let offset = 0;
  let version: string | undefined;
  for (let index = 0; index < 256; index++) {
    signal?.throwIfAborted();
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...source, offset, version }), cache: 'no-store', referrerPolicy: 'no-referrer', signal
    });
    if (response.status === 404) throw new Error(unavailable);
    if (response.status === 429) throw new Error(`Too many ${label} requests. Try again shortly.`);
    if (!response.ok) throw failure;
    const part = await response.json() as { chunk?: unknown; nextOffset?: unknown; version?: unknown };
    if (typeof part?.chunk !== 'string' || part.chunk.length > 512 * 1024 ||
        typeof part.version !== 'string' || !/^[0-9a-f]{64}$/.test(part.version) ||
        (version && part.version !== version)) throw failure;
    version = part.version;
    chunks.push(part.chunk);
    const end = offset + part.chunk.length;
    if (part.nextOffset === null) {
      let result: Snapshot;
      try { result = JSON.parse(chunks.join('')); }
      catch { throw failure; }
      const row = result?.project;
      const room = result?.classroom;
      if (!row || typeof row.id !== 'string' || !row.id || typeof row.user_id !== 'string' || !row.user_id ||
          (row.status !== 'draft' && row.status !== 'published') || typeof row.title !== 'string') throw failure;
      if (classroom) {
        if (room?.is_active !== true || room.share_slug !== source.slug || room.project_id !== row.id ||
            room.owner_user_id !== row.user_id || typeof room.id !== 'string' || typeof room.name !== 'string') {
          throw new Error(unavailable);
        }
      } else if (row.status !== 'published' || row.id !== source.projectId) throw new Error(unavailable);
      // Also normalize older classroom responses during a rolling deployment.
      return {
        classroom: room,
        project: { id: row.id, user_id: row.user_id, title: row.title, status: row.status, project_data: projectForLearner(row.project_data) }
      };
    }
    if (!part.chunk.length || part.nextOffset !== end) throw failure;
    offset = end;
  }
  throw new Error(`This ${label} experience is too large to load.`);
}

export async function resolveLearnerMedia(record: LearnerProjectRecord, slug?: string, signal?: AbortSignal): Promise<LearnerProjectRecord> {
  const resolved = await resolveProjectMedia(record.project_data, reference => {
    signal?.throwIfAborted();
    return downloadProjectImage(reference, slug);
  });
  signal?.throwIfAborted();
  return { ...record, project_data: { ...record.project_data, scenes: resolved.scenes } };
}
