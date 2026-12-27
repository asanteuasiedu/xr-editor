import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const result = await build({
  stdin: { resolveDir: fileURLToPath(new URL('..', import.meta.url)), contents: [
    "export * from './src/lib/analyticsService';",
    "export * from './src/utils/analyticsAggregation';",
    "export * from './src/utils/analyticsCsv';"
  ].join('\n') },
  bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent',
  define: { 'import.meta': '{ "env": { "DEV": true } }' },
  plugins: [{ name: 'fixture-client', setup(builder) {
    builder.onResolve({ filter: /^\.\/supabaseClient$/ }, () => ({ path: 'mock', namespace: 'mock' }));
    builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
      contents: "export const supabase = client; export const authConfigurationError = 'mock';"
    }));
  } }]
});

const client = {};
const logs = [];
const module = { exports: {} };
new Function('module', 'exports', 'require', 'client', 'console', result.outputFiles[0].text)(
  module, module.exports, createRequire(import.meta.url), client, { warn: (...args) => logs.push(args), info: (...args) => logs.push(args) }
);
const { trackProjectAnalyticsEvent, loadProjectAnalyticsEvents, aggregateProjectAnalytics, buildAnalyticsCsv } = module.exports;
const writing = 'UDEESA_PRIVATE_REFLECTION_TEST_04A1_7294\n"β, 雪!", 🌱 unique-ending-8436';
const privateData = /PRIVATE_REFLECTION|unique-ending|雪|responseLength|wordCount|sentiment|excerpt|hash|embedded/i;
const common = {
  project_id: 'project', session_id: 'session', user_id: 'learner', classroom_id: 'class',
  classroom_name: 'Class, A', share_slug: 'private-link', scene_id: 'scene', hotspot_id: 'zone',
  hotspot_type: 'reflection', progress_value: 50, browser_name: 'Chrome', device_type: 'mobile'
};
const submit = { ...common, event_type: 'reflection_submit', metadata: { yaw: 4, pitch: 5 } };
const complete = { ...submit, event_type: 'hotspot_complete' };
const quiz = {
  ...common, id: 'quiz', event_type: 'question_answer', hotspot_type: 'multipleChoice',
  hotspot_id: 'assessment', response_text: 'A, "B"', answer_correct: true, metadata: { selectedOptionIndex: 1 }
};

test('the real insert boundary rebuilds reflection events and never logs writing on a failure', async () => {
  const writes = [];
  client.from = table => {
    assert.equal(table, 'project_analytics_events');
    return { insert(payload) {
      writes.push(JSON.parse(JSON.stringify(payload)));
      if (writes.length === 2) throw new Error(writing);
      return { error: writes.length === 3 ? { message: writing } : null };
    } };
  };
  for (const event of [{ ...submit, hotspot_type: undefined }, complete, { ...common, event_type: 'hotspot_open' }]) {
    await trackProjectAnalyticsEvent({
      ...event, response_text: writing, responseText: writing, label: writing, hotspot_title: writing, scene_name: writing,
      description: writing, details: { submittedResponse: writing }, reflectionAnswer: writing,
      metadata: {
        source: 'classroom', yaw: 4, pitch: 5, polygonPoints: [{ yaw: 1, pitch: 2, label: writing }, { yaw: writing, pitch: 5 }],
        responseLength: writing.length, wordCount: 4, hash: 'abc', sentiment: 'positive',
        excerpt: writing.slice(0, 30), embedded: JSON.stringify({ hidden: writing }), nested: [{ text: writing }]
      }
    });
    assert.deepEqual(writes.at(-1), {
      ...common, event_type: event.event_type, response_text: null,
      metadata: { source: 'classroom', yaw: 4, pitch: 5, polygonPoints: [{ yaw: 1, pitch: 2 }] }
    });
  }
  await trackProjectAnalyticsEvent({ ...common, event_type: writing });
  assert.equal(writes.length, 3);
  assert.equal(logs.length, 2);
  assert.doesNotMatch(JSON.stringify({ writes, logs }), privateData);
  await trackProjectAnalyticsEvent(quiz);
  assert.equal(writes[3].response_text, quiz.response_text);
  assert.equal(writes[3].answer_correct, true);
  assert.deepEqual(writes[3].metadata, quiz.metadata);
});

test('new and historical events count participation and completion separately, with one interaction per pair', () => {
  const original = { ...submit, response_text: writing, metadata: { ...submit.metadata, embedded: writing } };
  const summary = aggregateProjectAnalytics([
    { ...complete, response_text: writing, hotspot_type: null }, original, { ...submit, response_text: null }, complete,
    { ...complete, session_id: 'another', classroom_id: 'elsewhere' }, quiz
  ]);
  assert.equal(summary.totalEvents, 6);
  assert.equal(summary.totalSessions, 2);
  assert.equal(summary.reflectionCount, 2);
  assert.equal(summary.reflectionCompletionCount, 3);
  assert.equal(summary.classroomSummaries.find(s => s.classroomId === 'class').reflectionCount, 2);
  assert.equal(summary.topHotspot.interactions, 3);
  assert.equal(summary.heatmapPoints[0].interactionCount, 3);
  assert.equal(summary.heatmapPoints[0].completionCount, 3);
  assert.equal(aggregateProjectAnalytics([submit]).reflectionCount, 1);
  assert.equal(aggregateProjectAnalytics([submit]).reflectionCompletionCount, 0);
  assert.equal(aggregateProjectAnalytics([]).reflectionCount, 0);
  assert.doesNotMatch(JSON.stringify(summary), privateData);
});

test('CSV independently protects legacy responses, untyped completions, and classroom links while retaining quiz answers', () => {
  const historical = [submit, complete, { ...complete, hotspot_type: null }, { ...submit, event_type: 'question_answer' }]
    .map(event => ({ ...event, response_text: writing, metadata: { response: writing } }));
  const csv = buildAnalyticsCsv([...historical, quiz]);
  assert.doesNotMatch(csv, privateData);
  assert.doesNotMatch(csv, /share_slug|private-link/);
  assert.equal(csv.split('\n')[0], 'event_type,session_id,classroom_name,scene_name,hotspot_title,created_at,response_text');
  assert.ok(csv.split('\n').slice(1, 5).every(row => row.endsWith(',')));
  assert.match(csv, /question_answer,session,"Class, A",,,,"A, ""B"""$/);
});

test('report reads request only heatmap fields and fetch answers exclusively for matching project quiz rows', async () => {
  const queries = [];
  const legacy = { ...submit, id: 'old', response_text: writing, metadata: { nested: writing }, yaw: 4, pitch: 5 };
  client.from = () => ({
    select(select) {
      const args = { select };
      queries.push(args);
      return {
        eq(key, value) { args[key] = value; return this; },
        in(key, values) { args[key] = values; return this; },
        or(filter) { args.or = filter; return this; },
        gte(key, value) { args.from = value; return this; },
        order() { return this; },
        // Deliberately over-return legacy fields to test the mapping boundary.
        then(resolve) { resolve({ data: select === 'id,response_text' ? [legacy, quiz] : [legacy, { ...quiz, response_text: null }] }); }
      };
    }
  });
  const events = await loadProjectAnalyticsEvents({ projectId: 'project', dateFrom: '2026-01-01' });
  assert.equal(queries.length, 2);
  assert.equal(queries[0].from, '2026-01-01');
  assert.doesNotMatch(queries[0].select, /\*|response_text|share_slug|(?:^|,)metadata(?:,|$)/);
  assert.match(queries[0].select, /yaw:metadata->yaw/);
  assert.deepEqual(queries[1], { select: 'id,response_text', project_id: 'project', event_type: 'question_answer',
    or: 'hotspot_type.eq.multipleChoice,hotspot_type.is.null', id: ['quiz'] });
  assert.equal(events[0].response_text, null);
  assert.equal(events[0].metadata.yaw, 4);
  assert.equal(events[1].response_text, quiz.response_text);
  assert.doesNotMatch(JSON.stringify(events), privateData);
});
