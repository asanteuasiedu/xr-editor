import { authConfigurationError, supabase } from './supabaseClient';
import type { ProjectAnalyticsEvent } from '../types/analytics';
import { isQuizAnswer, isReflectionEvent, reflectionParticipation, zoneCoordinates } from '../utils/reflectionPrivacy';

type LoadProjectAnalyticsEventsParams = {
  projectId: string;
  dateFrom?: string;
  dateTo?: string;
};

function isDevelopmentEnvironment() {
  return typeof import.meta !== 'undefined' && Boolean(import.meta.env?.DEV);
}

function requireSupabaseClient() {
  if (!supabase) {
    throw new Error(authConfigurationError);
  }

  return supabase;
}

function mapAnalyticsEventRow(row: Record<string, unknown>): ProjectAnalyticsEvent {
  return {
    id: typeof row.id === 'string' ? row.id : undefined,
    project_id: typeof row.project_id === 'string' ? row.project_id : '',
    classroom_id: typeof row.classroom_id === 'string' ? row.classroom_id : null,
    classroom_name: typeof row.classroom_name === 'string' ? row.classroom_name : null,
    session_id: typeof row.session_id === 'string' ? row.session_id : '',
    event_type: row.event_type as ProjectAnalyticsEvent['event_type'],
    scene_id: typeof row.scene_id === 'string' ? row.scene_id : null,
    scene_name: typeof row.scene_name === 'string' ? row.scene_name : null,
    hotspot_id: typeof row.hotspot_id === 'string' ? row.hotspot_id : null,
    hotspot_title: typeof row.hotspot_title === 'string' ? row.hotspot_title : null,
    hotspot_type: typeof row.hotspot_type === 'string' ? row.hotspot_type : null,
    response_text: null,
    answer_correct: typeof row.answer_correct === 'boolean' ? row.answer_correct : null,
    progress_value: typeof row.progress_value === 'number' ? row.progress_value : null,
    device_type: typeof row.device_type === 'string' ? row.device_type : null,
    browser_name: typeof row.browser_name === 'string' ? row.browser_name : null,
    metadata: zoneCoordinates({ yaw: row.yaw, pitch: row.pitch, polygonPoints: row.polygon_points }),
    created_at: typeof row.created_at === 'string' ? row.created_at : undefined
  };
}

export async function trackProjectAnalyticsEvent(event: ProjectAnalyticsEvent): Promise<void> {
  if (typeof event.project_id !== 'string' || !event.project_id.trim() ||
      typeof event.session_id !== 'string' || !event.session_id.trim()) {
    return;
  }

  // Apply the content-free contract before diagnostics or Supabase serialization,
  // including generic opens and completions belonging to a reflection zone.
  const reflection = isReflectionEvent(event);
  const participation = reflection ? reflectionParticipation(event) : null;
  if (reflection && !participation) return;

  if (!supabase) {
    if (isDevelopmentEnvironment()) {
      console.warn('[analytics] skipped event because Supabase is not configured', {
        eventType: event.event_type,
        projectId: event.project_id
      });
    }
    return;
  }

  try {
    const client = requireSupabaseClient();
    const payload: ProjectAnalyticsEvent = participation ?? {
      project_id: event.project_id,
      user_id: event.user_id ?? null,
      classroom_id: event.classroom_id ?? null,
      classroom_name: event.classroom_name ?? null,
      share_slug: event.share_slug ?? null,
      session_id: event.session_id,
      event_type: event.event_type,
      scene_id: event.scene_id ?? null,
      scene_name: event.scene_name ?? null,
      hotspot_id: event.hotspot_id ?? null,
      hotspot_title: event.hotspot_title ?? null,
      hotspot_type: event.hotspot_type ?? null,
      response_text: event.response_text ?? null,
      answer_correct: event.answer_correct ?? null,
      progress_value: event.progress_value ?? null,
      device_type: event.device_type ?? null,
      browser_name: event.browser_name ?? null,
      metadata: event.metadata ?? null
    };
    const { error } = await client.from('project_analytics_events').insert(payload);

    if (error) {
      throw error;
    }
  } catch {
    if (isDevelopmentEnvironment()) {
      console.warn('[analytics] failed to track project event', {
        eventType: event.event_type,
        projectId: event.project_id
      });
    }
  }
}

export async function loadProjectAnalyticsEvents({
  projectId,
  dateFrom,
  dateTo
}: LoadProjectAnalyticsEventsParams): Promise<ProjectAnalyticsEvent[]> {
  if (!projectId.trim()) {
    return [];
  }

  if (!supabase) {
    if (isDevelopmentEnvironment()) {
      console.warn('[analytics] skipped load because Supabase is not configured', {
        projectId
      });
    }
    return [];
  }

  const client = requireSupabaseClient();
  let query = client
    .from('project_analytics_events')
    // Never fetch historical free text or full JSON metadata in the activity feed.
    .select('id,project_id,classroom_id,classroom_name,session_id,event_type,scene_id,scene_name,hotspot_id,hotspot_title,hotspot_type,answer_correct,progress_value,device_type,browser_name,created_at,yaw:metadata->yaw,pitch:metadata->pitch,polygon_points:metadata->polygonPoints')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false });

  if (dateFrom) {
    query = query.gte('created_at', dateFrom);
  }

  if (dateTo) {
    query = query.lte('created_at', dateTo);
  }

  const { data, error } = await query;

  if (error) {
    throw error;
  }

  const events = ((data ?? []) as Record<string, unknown>[]).map(mapAnalyticsEventRow);
  // Only the selected quiz rows need answers for the existing CSV. Bound URL
  // length and keep the same project, date range and row set as the activity feed.
  const questions = new Map(events.filter(event => event.id && isQuizAnswer(event)).map(event => [event.id!, event]));
  const ids = [...questions.keys()];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const answers = await client.from('project_analytics_events')
      .select('id,response_text')
      .eq('project_id', projectId)
      .eq('event_type', 'question_answer')
      .or('hotspot_type.eq.multipleChoice,hotspot_type.is.null')
      .in('id', ids.slice(offset, offset + 100));
    if (answers.error) throw answers.error;
    for (const row of answers.data ?? []) {
      const question = questions.get(row.id);
      if (question && typeof row.response_text === 'string') question.response_text = row.response_text;
    }
  }

  if (isDevelopmentEnvironment()) {
    console.info('[analytics] loaded events', {
      projectId,
      count: events.length
    });
  }

  return events;
}
