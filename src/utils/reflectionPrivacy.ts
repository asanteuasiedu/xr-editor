import type { ProjectAnalyticsEvent } from '../types/analytics';

export function isReflectionEvent(event: ProjectAnalyticsEvent) {
  return event.event_type === 'reflection_submit' || event.hotspot_type === 'reflection';
}

// Only quiz answers have a reportable response, including legacy question rows
// without a hotspot type. Untyped completion events must never export free text.
export function isQuizAnswer(event: ProjectAnalyticsEvent) {
  return event.event_type === 'question_answer' &&
    (event.hotspot_type == null || event.hotspot_type === 'multipleChoice');
}

function coordinate(value: unknown, limit: number) {
  return typeof value === 'number' && Math.abs(value) <= limit ? value : null;
}

// Rebuild even the nested points. Never forward an arbitrary metadata object.
export function zoneCoordinates(metadata: ProjectAnalyticsEvent['metadata']) {
  const yaw = coordinate(metadata?.yaw, 180);
  const pitch = coordinate(metadata?.pitch, 90);
  const points = metadata?.polygonPoints;
  const polygonPoints = Array.isArray(points) ? points.flatMap(point => {
    const x = coordinate(point?.yaw, 180);
    const y = coordinate(point?.pitch, 90);
    return x === null || y === null ? [] : [{ yaw: x, pitch: y }];
  }) : [];
  return { yaw, pitch, ...(polygonPoints.length ? { polygonPoints } : {}) };
}

function textId(value: unknown) {
  return typeof value === 'string' ? value : null;
}

// Shared by every viewer. Reflection analytics are an allowlist of routing,
// participation and heatmap fields, never writing, labels from the zone, or
// statistics derived from a response. The classroom slug is required by RLS.
export function reflectionParticipation(event: ProjectAnalyticsEvent) {
  if (event.event_type !== 'reflection_submit' && event.event_type !== 'hotspot_complete' &&
      event.event_type !== 'hotspot_open') return null;
  const source = event.metadata?.source;
  const progress = event.progress_value;
  return {
    project_id: event.project_id,
    session_id: event.session_id,
    event_type: event.event_type,
    user_id: textId(event.user_id),
    classroom_id: textId(event.classroom_id),
    classroom_name: event.classroom_id ? textId(event.classroom_name) : null,
    share_slug: event.classroom_id ? textId(event.share_slug) : null,
    scene_id: textId(event.scene_id),
    hotspot_id: textId(event.hotspot_id),
    hotspot_type: 'reflection',
    response_text: null,
    progress_value: typeof progress === 'number' && progress >= 0 && progress <= 100 ? progress : null,
    device_type: ['desktop', 'tablet', 'mobile', 'unknown'].includes(event.device_type ?? '') ? event.device_type : null,
    browser_name: ['Chrome', 'Safari', 'Edge', 'Firefox', 'unknown'].includes(event.browser_name ?? '') ? event.browser_name : null,
    metadata: {
      ...zoneCoordinates(event.metadata),
      ...(source === 'explore' || source === 'classroom' || source === 'owner_preview' ? { source } : {})
    }
  };
}
