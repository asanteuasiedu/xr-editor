// Run with node tests/browser/passwordAuth.browser.mjs --reflection-privacy
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const writing = 'UDEESA_PRIVATE_REFLECTION_TEST_04A1_7294\n"β, 雪!", 🌱 unique-ending-8436';
const edited = writing + ' (revised)';
const message = 'Your written reflection stays on this device for this session. Your participation may be recorded, but your written response is not shared.';
const prompt = 'What surprised you?';
const reflection = { id: 'same', type: 'reflection', title: 'Reflect', reflectionPrompt: prompt, body: '', yaw: -12, pitch: 0 };
const quiz = { id: 'quiz', type: 'multipleChoice', title: 'Quiz', questionPrompt: 'Choose one',
  answerOptions: ['Answer A', 'Answer B'], correctAnswerIndex: 0, body: '', yaw: 0, pitch: 0 };
const link = (id, targetSceneId) => ({ id, type: 'sceneLink', targetSceneId, title: id, body: '', yaw: 12, pitch: 0 });
const scene = (id, hotspots) => ({ id, name: id, mediaType: 'image', panoramaUrl: '/scene-library/The Global Classroom.jpg', hotspots });
const project = (id, full = false) => ({
  id, name: id, activeSceneId: 'one', projectObjective: 'Consider the environment and its details. '.repeat(10),
  scenes: full ? [scene('one', [reflection, quiz, link('next', 'two')]), scene('two', [link('back', 'one')])] : [scene('one', [reflection])]
});
const row = (id, user_id, status, fixture) => ({
  id, user_id, status, title: fixture.name, description: '', thumbnail_url: null, project_data: fixture,
  created_at: '2026-01-01', updated_at: '2026-01-01'
});

// Inspect writes when they occur, including transient writes before navigation.
// Keep diagnostics out of the page and never echo a response on failure.
function instrument(leakPattern) {
  const pattern = new RegExp(leakPattern, 'i');
  const report = console.error.bind(console);
  const inspect = value => {
    if (typeof value === 'string' && pattern.test(value)) report('Unexpected reflection disclosure');
    return value;
  };
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    return setItem.call(this, inspect(key), inspect(value));
  };
  for (const key of ['debug', 'info', 'log', 'warn', 'error']) {
    const log = console[key].bind(console);
    console[key] = (...args) => {
      try { JSON.stringify(args, (_, value) => inspect(value)); } catch { /* cyclic diagnostics */ }
      log(...args);
    };
  }
  window.downloads = [];
  const create = URL.createObjectURL.bind(URL);
  URL.createObjectURL = blob => {
    if (/json|csv/.test(blob.type)) blob.text().then(text => window.downloads.push(inspect(text)));
    return create(blob);
  };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (!this.download) click.call(this); };
}

export async function checkReflectionPrivacy({ home, privacy, send, navigate, origin, evaluate, clickText, waitFor, socket,
  sessionA, sessionB, setClassroom }) {
  const pattern = /PRIVATE_REFLECTION|TEST_04A1_7294|unique-ending-8436|雪|%E9%9B%AA|VURFRVNBX1BSSVZBVEVf|responseLength|wordCount|sentiment|responseHash/i;
  const errors = [];
  const failures = [];
  const classroomReads = [];
  socket.addEventListener('message', event => {
    const { method, params } = JSON.parse(event.data);
    if (method === 'Network.requestWillBeSent') {
      const request = params.request;
      if (pattern.test(JSON.stringify(request))) errors.push('request leak');
      if (/^https?:/.test(request.url)) {
        const url = new URL(request.url);
        if (url.hostname !== '127.0.0.1') errors.push('non-local request');
        if (url.pathname === '/api/classroom-project') classroomReads.push(JSON.parse(request.postData).slug);
      }
    }
    if (method === 'Network.webSocketFrameSent' && pattern.test(params.response.payloadData)) errors.push('socket leak');
    if (method === 'Network.responseReceived' && params.response.status >= 400) {
      failures.push([new URL(params.response.url).pathname, params.response.status]);
    }
    if (method === 'Runtime.exceptionThrown') errors.push('runtime exception');
    if (method === 'Runtime.consoleAPICalled') {
      if (pattern.test(JSON.stringify(params.args))) errors.push('console leak');
      if (params.type === 'error' || (params.type === 'warning' && /React|Warning:|ResizeObserver/.test(JSON.stringify(params.args)))) {
        errors.push('browser ' + params.type);
      }
    }
  });
  await send('Network.enable', { maxPostDataSize: 8_000_000 });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${instrument.toString()})(${JSON.stringify(pattern.source)})` });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const viewport = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 800 });
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const visible = selector => waitFor('!!' + find(selector), selector);
  const gone = selector => waitFor('!' + find(selector), 'close ' + selector);
  const click = async selector => {
    await visible(selector);
    await evaluate(find(selector) + '.click()');
  };
  const field = '.reflection-response-textarea';
  const zone = id => click(`[data-hotspot-id="${id}"]`);
  const open = async (expected = '') => {
    await visible('.presentation-meta');
    await zone('same');
    await visible(field);
    assert.ok(await evaluate(`${find(field)}.value === ${JSON.stringify(expected)}`), 'unexpected reflection state');
    assert.equal(await evaluate(find('.reflection-question-prompt') + '.textContent'), prompt);
  };
  const write = value => evaluate(`(() => {
    const el = ${find(field)};
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const close = async () => { await click('[aria-label="Close reflection"]'); await gone(field); };
  const finished = async () => {
    await visible('[aria-label="Experience complete"]');
    await click('[aria-label="Close completion message"]');
    await gone('[aria-label="Experience complete"]');
  };
  const progress = value => waitFor(find('.presentation-progress-header strong') + '.textContent === ' + JSON.stringify(value), value + ' progress');
  const checkStorage = async () => {
    const state = await evaluate(`(async () => ({
      local: { ...localStorage }, session: { ...sessionStorage }, cookies: document.cookie, url: location.href,
      databases: await indexedDB.databases(), caches: await caches.keys()
    }))()`);
    assert.ok(!pattern.test(JSON.stringify(state)), 'persistent state leak');
    assert.deepEqual(state.databases, []);
    assert.deepEqual(state.caches, []);
    assert.equal(state.local['xr-editor.local-draft.v2:user:unrelated:project:keep'], 'untouched');
    assert.deepEqual(errors, []);
  };
  const checkNote = async (width, height, percent) => {
    await viewport(width, height);
    const layout = await evaluate(`(async () => {
      document.documentElement.style.fontSize = '${percent}%';
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const note = document.getElementById(${find(field)}.getAttribute('aria-describedby'));
      const panel = note.closest('.presentation-modal');
      note.scrollIntoView({ block: 'center', behavior: 'instant' });
      const box = note.getBoundingClientRect(), bounds = panel.getBoundingClientRect();
      return { text: note.innerText, font: parseFloat(getComputedStyle(note).fontSize),
        fits: box.left >= 0 && box.right <= innerWidth && box.top >= Math.max(0, bounds.top) &&
          box.bottom <= Math.min(innerHeight, bounds.bottom) + 1 && panel.scrollWidth <= panel.clientWidth + 1 };
    })()`);
    assert.equal(layout.text, message);
    assert.ok(layout.font >= 12 * percent / 100 && layout.fits, `unreadable note at ${width} × ${height}, ${percent}%`);
  };
  const pair = events => events.filter(e => e.hotspot_id === 'same' && ['hotspot_complete', 'reflection_submit'].includes(e.event_type));
  const submit = async (value, expected) => {
    const before = privacy.events.length;
    await write(value);
    assert.ok(await clickText('Submit Reflection'));
    await gone(field);
    if (expected) {
      for (let i = 0; i < 100 && pair(privacy.events.slice(before)).length < 2; i++) await delay(40);
      const records = pair(privacy.events.slice(before));
      assert.deepEqual(records.map(e => e.event_type).sort(), ['hotspot_complete', 'reflection_submit']);
      for (const e of records) {
        assert.ok(e.session_id && e.scene_id === 'one' && e.hotspot_type === 'reflection');
        assert.equal(e.response_text, null);
        assert.equal(e.user_id, expected.user);
        assert.equal(e.project_id, expected.id);
        assert.equal(e.progress_value, expected.progress ?? 100);
        assert.equal(e.classroom_id, expected.classroom ?? null);
        assert.equal(e.share_slug, expected.slug ?? null);
        assert.deepEqual(e.metadata, { source: expected.source, pitch: 0, yaw: -12 });
      }
    }
    assert.ok(!pattern.test(JSON.stringify(privacy.events)), 'analytics leak');
    await checkStorage();
  };
  const broadcast = async (event, session) => {
    await evaluate(`(() => {
      const s = ${JSON.stringify(session)}, key = 'sb-127-auth-token';
      if (s) localStorage.setItem(key, JSON.stringify(s)); else localStorage.removeItem(key);
      const channel = new BroadcastChannel(key);
      channel.postMessage({ event: ${JSON.stringify(event)}, session: s });
      setTimeout(() => channel.close(), 100);
    })()`);
  };

  const owner = row('22222222-2222-4222-8222-222222222222', 'student-a', 'draft', project('Owner'));
  home.rows.set(owner.id, owner);
  const published = row('33333333-3333-4333-8333-333333333333', 'teacher', 'published', project('Published', true));
  home.published = published;
  const explore = async () => {
    await click('[aria-label="Explore"]');
    await waitFor(`document.querySelector('.explore-panel-scroll[aria-busy="false"] .explore-project-card')?.textContent.includes(${JSON.stringify(home.published.title)})`, 'current Explore listing');
    await click('.explore-project-card .profile-experience-card-button');
    await gone('[aria-label="Close Explore"]');
    await waitFor(`document.querySelector('.presentation-title')?.textContent === ${JSON.stringify(home.published.title)}`, 'selected published project');
    await gone('.welcome-screen');
    await visible('.presentation-meta');
  };
  const homeScreen = '.welcome-screen:not(.welcome-screen-exiting)';
  const goHome = async () => { await click('.app-header .home-logo'); await visible(homeScreen); };
  const guest = { id: published.id, source: 'explore', user: null, progress: 25 };
  const learner = { ...guest, user: 'student-a' };
  await viewport(1366, 850);
  await navigate(origin);
  await visible(homeScreen);
  await evaluate(`localStorage.setItem('xr-editor.edit-walkthrough-dismissed.v1','1');
    localStorage.setItem('xr-editor.local-draft.v2:user:unrelated:project:keep','untouched')`);
  await explore();
  await open();
  await checkNote(1366, 850, 100);
  await checkNote(390, 844, 100);
  await checkNote(390, 844, 150);
  await checkNote(667, 375, 100);
  await viewport(1366, 850);
  await write('  \n\t  ');
  assert.ok(await evaluate("document.querySelector('.reflection-preview-modal .ui-button-primary').disabled"));
  assert.ok(await clickText('Submit Reflection'));
  await visible(field);
  await progress('0/4');
  assert.equal(pair(privacy.events).length, 0);
  await submit(writing, guest);
  await progress('1/4');
  await open(writing);
  await write(edited);
  await close();
  await open(edited);
  privacy.fail = true;
  await submit(edited, guest);
  await progress('1/4');
  privacy.fail = false;
  await open(edited);
  await close();
  await zone('quiz');
  await click('.quiz-choice-button');
  await visible('.quiz-result-banner');
  await click('[aria-label="Close question"]');
  await gone('.quiz-result-banner');
  await waitFor("document.querySelector('.presentation-score-block').textContent.includes('1 / 1 correct')", 'correct score');
  await zone('next');
  await zone('back');
  await finished();
  await progress('4/4');
  await open(edited);
  assert.equal(pair(privacy.events).length, 4);
  assert.equal(privacy.events.filter(e => e.event_type === 'question_answer' && e.answer_correct && e.response_text === 'Answer A').length, 1);
  assert.equal(privacy.events.filter(e => e.event_type === 'project_complete').length, 1);
  assert.equal(home.writes.length, 0);
  console.log('PASS: guest Explore, described privacy note at three sizes and enlarged text, validation, edits, reporting failure, scoring and scene round trip');

  await broadcast('SIGNED_IN', sessionA);
  await gone(field);
  await open();
  await submit(writing, { ...learner, progress: 100 });
  await open(writing);
  await broadcast('TOKEN_REFRESHED', { ...sessionA, expires_at: sessionA.expires_at + 300 });
  await delay(350);
  assert.ok(await evaluate(`${find(field)}.value === ${JSON.stringify(writing)}`));
  await broadcast('SIGNED_OUT', null);
  await gone(field);
  await open();
  await submit(writing, guest);
  await goHome();
  await explore();
  await open();
  await close();
  home.published = row('44444444-4444-4444-8444-444444444444', 'teacher', 'published', project('Second'));
  await open();
  await submit(writing, guest);
  await explore();
  await open();
  await submit(edited, { ...guest, id: home.published.id, progress: 100 });
  await finished();
  await open(edited);
  await broadcast('SIGNED_IN', sessionA);
  await gone(field);
  await open();
  await write(writing);
  await broadcast('SIGNED_IN', sessionB);
  await gone(field);
  await visible(homeScreen);
  await explore();
  await open();
  await submit(writing, { ...guest, id: home.published.id, user: 'student-b', progress: 100 });
  await finished();
  await goHome();
  await broadcast('SIGNED_IN', sessionA);
  await visible('[aria-label="Profile"]');
  console.log('PASS: sign-in, same-account token renewal, logout, Home, second published project with the same zone ID and account switching');

  await click('[aria-label="Profile"]');
  await click('.user-profile-panel .profile-experience-card-button');
  await gone('.user-profile-panel');
  await visible('input[placeholder="My XR Project"]');
  await click('.mode-toggle-icon-button');
  await open();
  await submit(writing, { id: owner.id, source: 'owner_preview', user: 'student-a' });
  await finished();
  await open(writing);
  await close();
  await click('.mode-toggle-icon-button');
  await gone('.presentation-meta');
  await click('.mode-toggle-icon-button');
  await open();
  await write(edited);
  await close();
  await click('.mode-toggle-icon-button');
  await gone('.presentation-meta');
  if (!await evaluate("document.querySelector('[placeholder=\"My XR Project\"]') !== null")) await clickText('Project');
  await visible('input[placeholder="My XR Project"]');
  assert.equal(home.writes.length, 0);
  assert.ok(await clickText('Export Project'));
  await waitFor('downloads.some(text => text.includes("reflectionPrompt"))', 'project JSON');
  assert.equal(await evaluate(`JSON.parse(downloads[0]).scenes[0].hotspots[0].reflectionPrompt`), prompt);
  await evaluate(`(() => {
    const title = document.querySelector('input[placeholder="My XR Project"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(title, 'Updated project');
    title.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await waitFor("document.body.innerText.includes('Saved locally')", 'autosaved draft');
  await click('[aria-label="Update Saved Project"]');
  await waitFor("document.body.innerText.includes('Saved to Account')", 'owner cloud save');
  assert.equal(home.writes.length, 1);
  const saved = home.rows.get(owner.id);
  assert.equal(saved.project_data.scenes[0].hotspots[0].reflectionPrompt, prompt);
  assert.ok(!pattern.test(JSON.stringify(saved)));
  await checkStorage();
  console.log('PASS: project owner, exit and re-entry, no unintended save, clean JSON export, local autosave and mock cloud update');

  const historical = { project_id: owner.id, session_id: 'legacy', classroom_id: 'class-a', classroom_name: 'Class A',
    share_slug: 'sensitive-link', hotspot_type: 'reflection', hotspot_id: 'same', scene_id: 'one', created_at: '2026-01-01',
    response_text: writing, metadata: { nested: writing, responseLength: writing.length } };
  privacy.historical = [
    { ...historical, id: 'one', event_type: 'reflection_submit' },
    { ...historical, id: 'two', event_type: 'hotspot_complete' },
    { ...historical, id: 'three', event_type: 'question_answer', hotspot_id: 'quiz', hotspot_type: 'multipleChoice', response_text: 'Answer A' }
  ];
  await click('[aria-label="Profile"]');
  await click('[aria-label="View analytics"]');
  await waitFor(`[...document.querySelectorAll('.analytics-ranked-list li')].some(li => li.textContent === 'Completed reflections1')`, 'participation counts');
  assert.ok(!pattern.test(await evaluate(find('.analytics-dashboard') + '.outerHTML')));
  assert.equal(privacy.reads.length, 2);
  assert.doesNotMatch(privacy.reads[0].select, /response_text|\*|share_slug|,metadata,/);
  assert.equal(privacy.reads[1].event_type, 'eq.question_answer');
  assert.equal(privacy.reads[1].id, 'in.(three)');
  await click('[aria-label="Export analytics CSV"]');
  await waitFor('downloads.length === 2', 'CSV');
  const csv = await evaluate('downloads[1]');
  assert.ok(!pattern.test(csv) && !/share_slug|sensitive-link/.test(csv));
  assert.match(csv, /Class A/);
  assert.match(csv, /Answer A/);
  await checkStorage();
  console.log('PASS: historical response excluded from dashboard and CSV, scoped quiz answer query and classroom label retained');

  await evaluate("localStorage.removeItem('sb-127-auth-token')");
  setClassroom((url, { slug }) => {
    assert.ok(url.includes('/api/classroom-project'));
    const classroom = { project_id: owner.id, id: slug.slice(-6), name: 'Room', share_slug: slug, is_active: true,
      owner_user_id: 'student-a', description: null, created_at: '2026-01-01', updated_at: '2026-01-01' };
    return { status: 200, body: { chunk: JSON.stringify({ classroom, project: owner }), nextOffset: null, version: 'a'.repeat(64) } };
  });
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/classroom-*', requestStage: 'Request' }] });
  for (const slug of ['udeesa-12345678-abcdef', 'udeesa-12345678-fedcba']) {
    await navigate(origin + '/classroom/' + slug);
    await open();
    // The Vite development root uses StrictMode, which replays the classroom
    // mount effect. Neither submitting nor reopening should load the project.
    const reads = classroomReads.length;
    assert.deepEqual(classroomReads.filter(value => value === slug), [slug, slug]);
    await submit(writing, { id: owner.id, user: null, source: 'classroom', classroom: slug.slice(-6), slug });
    await finished();
    await open(writing);
    assert.equal(classroomReads.length, reads);
    assert.equal(pair(privacy.events).filter(event => event.share_slug === slug).length, 2);
  }
  await send('Fetch.disable');
  const local = project('Local');
  await evaluate(`localStorage.setItem('xr-editor.local-draft.v2:guest:current', 'Local');
    localStorage.setItem('xr-editor.local-draft.v2:guest:project:Local', ${JSON.stringify(JSON.stringify(local))})`);
  const initial = pair(privacy.events).length;
  await navigate(origin);
  await waitFor("document.querySelector('.presentation-title')?.textContent === 'Local'", 'local draft');
  await open();
  await submit(writing);
  await finished();
  await open(writing);
  await evaluate('window.beforeRefresh = true');
  await send('Page.reload');
  await waitFor("!window.beforeRefresh && document.querySelector('.presentation-title')?.textContent === 'Local'", 'reloaded preview');
  await open();
  await checkStorage();
  assert.equal(pair(privacy.events).length, initial);
  assert.equal(home.writes.length, 1);
  assert.equal(classroomReads.length, 4);
  // Chrome can request a default favicon independently of the application.
  const applicationFailures = failures.filter(([path, status]) => path !== '/favicon.ico' || status !== 404);
  assert.deepEqual(applicationFailures, Array(2).fill(['/rest/v1/project_analytics_events', 503]));
  console.log('PASS: two classrooms, local draft and reload, no unintended requests, diagnostics or storage disclosures');
}
