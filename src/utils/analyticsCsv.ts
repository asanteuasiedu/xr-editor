import type { ProjectAnalyticsEvent } from '../types/analytics';
import { isQuizAnswer } from './reflectionPrivacy';

function escapeCsvValue(value: string | number | boolean | null | undefined) {
  if (value === null || value === undefined) {
    return '';
  }

  const normalized = String(value);
  if (/[",\n]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }

  return normalized;
}

export function buildAnalyticsCsv(events: ProjectAnalyticsEvent[]) {
  const headers = [
    'event_type',
    'session_id',
    'classroom_name',
    'scene_name',
    'hotspot_title',
    'created_at',
    'response_text'
  ];
  const rows = events.map((event) =>
    [
      event.event_type,
      event.session_id,
      event.classroom_name ?? '',
      event.scene_name ?? '',
      event.hotspot_title ?? '',
      event.created_at ?? '',
      isQuizAnswer(event) ? event.response_text ?? '' : ''
    ]
      .map(escapeCsvValue)
      .join(',')
  );

  return [headers.join(','), ...rows].join('\n');
}
