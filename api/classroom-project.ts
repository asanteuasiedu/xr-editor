import { assertClassroomUnchanged, authorizeClassroom, parseClassroomBody, projectSnapshot, respondAccessError, setPrivateResponseHeaders, type ClassroomRequest, type ClassroomResponse } from './_classroomAccess.js';
import { chunkOffset, sendChunk } from './_learnerDelivery.js';

export default async function handler(request: ClassroomRequest, response: ClassroomResponse) {
  setPrivateResponseHeaders(response);
  if (request.method !== 'POST') { response.setHeader?.('Allow', 'POST'); response.status(405).json({ error: 'Use POST.' }); return; }
  const body = parseClassroomBody(request.body);
  const offset = chunkOffset(body);
  if (!body || offset === null) {
    response.status(400).json({ error: 'Invalid classroom request.' }); return;
  }
  try {
    const access = await authorizeClassroom(request, body.slug as string);
    await assertClassroomUnchanged(access);
    const result = projectSnapshot(access.classroom, access.project);
    sendChunk(response, result, offset, body.version);
  } catch (error) { respondAccessError(response, error); }
}
