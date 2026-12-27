import { createClient } from '@supabase/supabase-js';
import {
  chunkOffset, learnerRecord, PROJECT_FIELDS, sendChunk, setPrivateResponseHeaders, snapshot,
  type DeliveryRequest, type DeliveryResponse
} from './_learnerDelivery.js';

// Public playback uses the same anonymous access as Explore. There is no
// privileged key, caller-specified owner, or mode that returns editable data.
export function publishedProjectHandler(url?: string, anonKey?: string) {
  return async (request: DeliveryRequest, response: DeliveryResponse) => {
    setPrivateResponseHeaders(response);
    if (request.method !== 'POST') {
      response.setHeader?.('Allow', 'POST');
      response.status(405).json({ error: 'Use POST.' });
      return;
    }
    const body = request.body as Record<string, unknown> | null;
    const offset = chunkOffset(body);
    if (!body || offset === null || typeof body.projectId !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(body.projectId) ||
        Object.keys(body).some(key => !['projectId', 'offset', 'version'].includes(key))) {
      response.status(400).json({ error: 'Invalid project request.' });
      return;
    }
    try {
      if (!url || !anonKey) throw new Error('Unavailable');
      const client = createClient(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
      });
      const { data, error } = await client.from('projects').select(PROJECT_FIELDS)
        .eq('id', body.projectId).eq('status', 'published').abortSignal(AbortSignal.timeout(15_000)).maybeSingle();
      if (error) throw error;
      if (!data || data.id !== body.projectId || data.status !== 'published') {
        response.status(404).json({ error: 'This published experience is unavailable.' });
        return;
      }
      const result = snapshot({ project: learnerRecord(data) }, [data.updated_at, data.title]);
      sendChunk(response, result, offset, body.version);
    } catch {
      response.status(503).json({ error: 'This published experience could not be loaded.' });
    }
  };
}

export default publishedProjectHandler(process.env.VITE_SUPABASE_URL, process.env.VITE_SUPABASE_ANON_KEY);
