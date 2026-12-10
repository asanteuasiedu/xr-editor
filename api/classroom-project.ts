import { assertClassroomUnchanged, authorizeClassroom, ClassroomAccessError, parseClassroomBody, projectSnapshot, respondAccessError, setPrivateResponseHeaders, type ClassroomRequest, type ClassroomResponse } from './_classroomAccess.js';

const CHUNK_CHARACTERS = 512 * 1024;
const MAX_PROJECT_CHARACTERS = 128 * 1024 * 1024;

export default async function handler(request: ClassroomRequest, response: ClassroomResponse) {
  setPrivateResponseHeaders(response);
  if (request.method !== 'POST') { response.setHeader?.('Allow', 'POST'); response.status(405).json({ error: 'Use POST.' }); return; }
  const body = parseClassroomBody(request.body);
  const offset = body?.offset ?? 0;
  if (!body || !Number.isSafeInteger(offset) || typeof offset !== 'number' || offset < 0 ||
    (offset > 0 && (typeof body.version !== 'string' || !/^[0-9a-f]{64}$/.test(body.version)))) {
    response.status(400).json({ error: 'Invalid classroom request.' }); return;
  }
  try {
    const access = await authorizeClassroom(request, body.slug as string);
    const { classroom, project } = access;
    const { content, version } = projectSnapshot(classroom, project);
    if (content.length > MAX_PROJECT_CHARACTERS) { response.status(413).json({ error: 'This classroom experience is too large to load.' }); return; }
    if (offset > content.length || (offset > 0 && body.version !== version)) throw new ClassroomAccessError(409);
    await assertClassroomUnchanged(access);
    const end = Math.min(offset + CHUNK_CHARACTERS, content.length);
    response.status(200).json({ chunk: content.slice(offset, end), nextOffset: end < content.length ? end : null, version });
  } catch (error) { respondAccessError(response, error); }
}
