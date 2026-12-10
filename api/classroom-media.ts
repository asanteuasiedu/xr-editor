import { assertClassroomUnchanged, authorizeClassroom, authorizedMediaPath, ClassroomAccessError, parseClassroomBody, respondAccessError, setPrivateResponseHeaders, type ClassroomRequest, type ClassroomResponse } from './_classroomAccess.js';

const SIGNED_URL_SECONDS = 300;

export default async function handler(request: ClassroomRequest, response: ClassroomResponse) {
  setPrivateResponseHeaders(response);
  if (request.method !== 'POST') { response.setHeader?.('Allow', 'POST'); response.status(405).json({ error: 'Use POST.' }); return; }
  const body = parseClassroomBody(request.body);
  if (!body || typeof body.reference !== 'string' || body.reference.length > 512) {
    response.status(400).json({ error: 'Invalid classroom request.' }); return;
  }
  try {
    const access = await authorizeClassroom(request, body.slug as string);
    const { client, project } = access;
    const path = authorizedMediaPath(project, body.reference);
    if (!path) throw new ClassroomAccessError(404);
    const signed = await client.storage.from('scene-revisions').createSignedUrl(path, SIGNED_URL_SECONDS);
    if (signed.error || !signed.data?.signedUrl) throw new ClassroomAccessError(503);

    // Do not return a URL if sharing or project content changed while it was signed.
    await assertClassroomUnchanged(access);
    response.status(200).json({ signedUrl: signed.data.signedUrl, expiresIn: SIGNED_URL_SECONDS });
  } catch (error) { respondAccessError(response, error); }
}
