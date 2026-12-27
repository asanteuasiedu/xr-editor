import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { checkPresentationLayouts, settleGoal } from './presentationLayout.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const chromePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const author = { id: 'presenter', email: 'presenter@example.test', aud: 'authenticated', role: 'authenticated',
  app_metadata: {}, user_metadata: {}, created_at: '2025-01-01T00:00:00Z' };
const fakeSupabase = createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', '*');
  response.setHeader('Content-Type', 'application/json');
  if (request.method === 'OPTIONS') { response.statusCode = 204; response.end(); return; }
  if (request.url?.startsWith('/auth/v1/user')) { response.end(JSON.stringify(author)); return; }
  if (request.url?.startsWith('/rest/v1/profiles')) {
    response.end(JSON.stringify([{ id: 'test-profile', user_id: author.id, display_name: 'Test Presenter', email: author.email }]));
    return;
  }
  if (request.url?.startsWith('/rest/v1/')) { response.end('[]'); return; }
  response.statusCode = 404; response.end('{}');
});
await new Promise((resolve) => fakeSupabase.listen(0, '127.0.0.1', resolve));
const authPort = fakeSupabase.address().port;
const probe = createNetServer();
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
const vitePort = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const vite = spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'], {
  cwd: root, env: { ...process.env, VITE_SUPABASE_URL: `http://127.0.0.1:${authPort}`, VITE_SUPABASE_ANON_KEY: 'mock-browser-anon' },
  stdio: 'ignore', detached: true
});
let chrome, socket;
try {
  const origin = `http://127.0.0.1:${vitePort}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(origin)).ok) break; } catch { /* Wait for Vite. */ }
    await delay(100);
    if (i === 99) throw new Error('Vite did not start');
  }
  const debugProbe = createNetServer();
  await new Promise((resolve) => debugProbe.listen(0, '127.0.0.1', resolve));
  const debugPort = debugProbe.address().port;
  await new Promise((resolve) => debugProbe.close(resolve));
  chrome = spawn(chromePath, ['--headless=new', '--no-first-run', '--disable-extensions', '--use-gl=angle',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=/private/tmp/xr-presentation-browser-${Date.now()}`, 'about:blank'], { stdio: 'ignore' });
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((item) => item.type === 'page'); } catch { /* Wait for Chrome. */ }
    if (!page) await delay(100);
  }
  if (!page) throw new Error('Chrome did not start');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true });
  });
  let sequence = 0;
  const pending = new Map(), errors = [];
  const localOrigins = new Set([origin, `http://127.0.0.1:${authPort}`]);
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.method === 'Network.requestWillBeSent') {
      const url = new URL(message.params.request.url);
      if (/^https?:$/.test(url.protocol) && !localOrigins.has(url.origin)) errors.push('Unexpected request to ' + url.origin);
    }
    if (message.method === 'Runtime.exceptionThrown') errors.push('Browser runtime exception');
    if (message.method === 'Runtime.consoleAPICalled' && (message.params.type === 'error' ||
      (message.params.type === 'warning' && message.params.args.some((arg) => /Warning:|React|ResizeObserver loop/.test(arg.value))))) {
      errors.push(message.params.args.map(arg => arg.value ?? arg.description).join(' '));
    }
    if (message.id && pending.has(message.id)) {
      const request = pending.get(message.id); pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message)); else request.resolve(message.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(`Browser evaluation failed: ${result.exceptionDetails.text}`);
    return result.result.value;
  };
  const waitFor = async (expression, label) => {
    for (let i = 0; i < 200; i++) { try { if (await evaluate(expression)) return; } catch { /* Navigating. */ } await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  };
  const viewport = (width, height, mobile = false) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  const key = async (name, code, virtualKey) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, text: name === 'Enter' ? '\r' : name, windowsVirtualKeyCode: virtualKey, nativeVirtualKeyCode: virtualKey });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: virtualKey, nativeVirtualKeyCode: virtualKey });
  };
  const renderGoal = async (text, width = 320, instance = 'one') => {
    await evaluate(`window.__goalHarness.renderGoal(${JSON.stringify(text)}, ${width}, ${JSON.stringify(instance)})`);
    const expected = text?.trim() ? text : null;
    await waitFor(expected === null ? `!document.querySelector('#learning-goal-test-harness .presentation-learning-card')`
      : `document.querySelector('#learning-goal-test-harness .learning-goal-description:not(.learning-goal-measure)')?.textContent === ${JSON.stringify(expected)}`, 'learning goal text');
  };
  const hasToggle = () => evaluate(`!!document.querySelector('#learning-goal-test-harness .learning-goal-toggle')`);
  const toggle = () => evaluate(`document.querySelector('#learning-goal-test-harness .learning-goal-toggle').click()`);
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.addEventListener('error', event => {
    if (event.message?.includes('ResizeObserver loop')) console.error(event.message);
  })` });
  await viewport(1280, 800);
  await send('Page.navigate', { url: origin });
  await waitFor(`!!document.querySelector('.welcome-screen')`, 'welcome screen');
  await evaluate(`(async () => { window.__goalHarness = await import('/tests/browser/presentationHarness.tsx'); return true; })()`);

  for (const text of ['', '  \n  ', null]) {
    await renderGoal(text);
    if (await hasToggle()) throw new Error('Empty goal rendered an expansion control');
  }
  for (const text of ['A short goal.', 'First line\nSecond line']) {
    await renderGoal(text, 420);
    await delay(150);
    if (await hasToggle()) throw new Error('A one- or two-line goal rendered an expansion control');
    if (!(await evaluate(`getComputedStyle(document.querySelector('#learning-goal-test-harness .learning-goal-description:not(.learning-goal-measure)')).webkitLineClamp === '2'`))) throw new Error('Short goal is not in the collapsed presentation state');
  }
  for (const text of ['First line\nSecond line\nThird line', 'A'.repeat(500),
    'Découvrir les liens culturels et l’histoire. '.repeat(12), '探索文化、历史和共同的学习目标。'.repeat(20),
    'https://example.test/' + 'long-path/'.repeat(35), 'First paragraph.\n\nSecond paragraph.\n\nThird paragraph.']) {
    await renderGoal(text, 320);
    await waitFor(`!!document.querySelector('#learning-goal-test-harness .learning-goal-toggle')`, 'long goal control');
    const state = await evaluate(`(() => { const root = document.querySelector('#learning-goal-test-harness'), visible = root.querySelector('.learning-goal-description:not(.learning-goal-measure)'), hidden = root.querySelector('.learning-goal-measure'), button = root.querySelector('.learning-goal-toggle'); return { text:visible.textContent, hidden:hidden.getAttribute('aria-hidden'), expanded:button.getAttribute('aria-expanded'), controls:button.getAttribute('aria-controls') === visible.parentElement.id, clamp:getComputedStyle(visible).webkitLineClamp }; })()`);
    if (state.text !== text || state.hidden !== 'true' || state.expanded !== 'false' || !state.controls || state.clamp !== '2') throw new Error('Long goal initial state or accessibility metadata is incorrect');
  }
  await evaluate(`window.__goalHarness.renderPair(${JSON.stringify('A long learning goal. '.repeat(20))})`);
  await waitFor(`document.querySelectorAll('#learning-goal-test-harness .learning-goal-toggle').length === 2`, 'two independent goals');
  if (!(await evaluate(`(() => { const ids = [...document.querySelectorAll('#learning-goal-test-harness .learning-goal-toggle')].map((button) => button.getAttribute('aria-controls')); return ids[0] !== ids[1] && ids.every((id) => !!document.getElementById(id)); })()`))) throw new Error('Learning goal control IDs are not unique');
  console.log('PASS: empty, one-line, two-line, multiline, long-word, accented, and multilingual goal rendering');

  const responsive = 'Explore how people connect across communities and compare the stories they share.';
  await renderGoal(responsive, 520);
  await waitFor(`!document.querySelector('#learning-goal-test-harness .learning-goal-toggle')`, 'wide short goal');
  await evaluate(`window.__goalHarness.setWidth(180)`);
  await waitFor(`!!document.querySelector('#learning-goal-test-harness .learning-goal-toggle')`, 'narrow goal overflow');
  await evaluate(`document.querySelector('#learning-goal-test-harness .learning-goal-toggle').focus()`);
  await key('Enter', 'Enter', 13);
  await waitFor(`document.querySelector('#learning-goal-test-harness .learning-goal-toggle')?.getAttribute('aria-expanded') === 'true'`, 'keyboard expansion');
  if (!(await evaluate(`document.activeElement === document.querySelector('#learning-goal-test-harness .learning-goal-toggle')`))) throw new Error('Goal expansion lost keyboard focus');
  await key(' ', 'Space', 32);
  await waitFor(`document.querySelector('#learning-goal-test-harness .learning-goal-toggle')?.getAttribute('aria-expanded') === 'false'`, 'keyboard collapse');
  await evaluate(`window.__goalHarness.setWidth(520)`);
  await waitFor(`!document.querySelector('#learning-goal-test-harness .learning-goal-toggle')`, 'wide goal no longer overflows');
  await evaluate(`window.__goalHarness.setWidth(180)`);
  await waitFor(`document.querySelector('#learning-goal-test-harness .learning-goal-toggle')?.getAttribute('aria-expanded') === 'false'`, 'narrow goal resets to collapsed');
  await toggle();
  await waitFor(`document.querySelector('#learning-goal-test-harness .learning-goal-toggle')?.getAttribute('aria-expanded') === 'true'`, 'goal expanded before width change');
  await evaluate(`window.__goalHarness.setWidth(520)`);
  await waitFor(`!document.querySelector('#learning-goal-test-harness .learning-goal-toggle')`, 'expanded goal fits at wider width');
  await evaluate(`window.__goalHarness.setWidth(180)`);
  await waitFor(`document.querySelector('#learning-goal-test-harness .learning-goal-toggle')?.getAttribute('aria-expanded') === 'false'`, 'goal collapses after fitting');
  await toggle();
  await renderGoal('A different learning goal that should start collapsed. '.repeat(12), 180);
  await waitFor(`document.querySelector('#learning-goal-test-harness .learning-goal-toggle')?.getAttribute('aria-expanded') === 'false'`, 'changed goal resets expansion');
  await evaluate(`document.documentElement.style.fontSize = '140%'; document.fonts.dispatchEvent(new Event('loadingdone'))`);
  await waitFor(`!!document.querySelector('#learning-goal-test-harness .learning-goal-toggle')`, 'larger text');
  await evaluate(`document.documentElement.style.fontSize = ''`);
  await send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await waitFor(`Math.abs(window.visualViewport.scale - 2) < 0.01 && !!document.querySelector('#learning-goal-test-harness .learning-goal-toggle')`, '200 percent zoom simulation');
  await send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await toggle();
  await waitFor(`document.querySelector('#learning-goal-test-harness .learning-goal-toggle')?.getAttribute('aria-expanded') === 'true'`, 'reduced-motion expansion');
  if (!(await evaluate(`getComputedStyle(document.querySelector('#learning-goal-test-harness .learning-goal-viewport')).transitionDuration === '0s'`))) throw new Error('Reduced motion retained the height transition');
  await toggle();
  await waitFor(`document.querySelector('#learning-goal-test-harness .learning-goal-description:not(.learning-goal-measure)')?.classList.contains('is-clamped')`, 'reduced-motion clamp');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  for (let i = 0; i < 6; i++) await toggle();
  await waitFor(`document.querySelector('#learning-goal-test-harness .learning-goal-toggle')?.getAttribute('aria-expanded') === 'false'`, 'rapid toggle result');
  await waitFor(`document.querySelector('#learning-goal-test-harness .learning-goal-description:not(.learning-goal-measure)')?.classList.contains('is-clamped')`, 'rapid toggle clamp');
  console.log('PASS: responsive measurement, larger text, zoom simulation, keyboard, reduced motion, and rapid toggling');

  const longGoal = 'Compare the environment, observe its details, and discuss the connections among people and places.\n\n'.repeat(35);
  for (const [width, height] of [[1440, 900], [1280, 800], [1024, 768], [768, 1024], [390, 844], [375, 667]]) {
    await viewport(width, height, width <= 768);
    await renderGoal(longGoal, Math.min(440, width - 24), `viewport-${width}`);
    await waitFor(`!!document.querySelector('#learning-goal-test-harness .learning-goal-toggle')`, `goal at ${width}`);
    await toggle();
    await waitFor(`document.querySelector('#learning-goal-test-harness .learning-goal-toggle')?.getAttribute('aria-expanded') === 'true'`, `expanded goal at ${width}`);
    await settleGoal(evaluate, '#learning-goal-test-harness ');
    const dimensions = await evaluate(`(() => { const root = document.querySelector('#learning-goal-test-harness'), panel = root.querySelector('.learning-goal-viewport'), button = root.querySelector('.learning-goal-toggle'), rect = button.getBoundingClientRect(); return { scrollable:panel.scrollHeight > panel.clientHeight, reachable:rect.bottom <= innerHeight && rect.right <= innerWidth, horizontal:document.documentElement.scrollWidth <= innerWidth }; })()`);
    if (!dimensions.scrollable || !dimensions.reachable || !dimensions.horizontal) throw new Error(`Long goal is not usable at ${width}x${height}: ${JSON.stringify(dimensions)}`);
  }
  const mobileShot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('/private/tmp/xr-presentation-goal-mobile.png', Buffer.from(mobileShot.data, 'base64'));
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  const touch = await evaluate(`(() => { const r = document.querySelector('#learning-goal-test-harness .learning-goal-toggle').getBoundingClientRect(); return { x:r.left+r.width/2, y:r.top+r.height/2 }; })()`);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await waitFor(`document.querySelector('#learning-goal-test-harness .learning-goal-toggle')?.getAttribute('aria-expanded') === 'false'`, 'touch collapse');
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await evaluate(`window.__goalHarness.removeHarness()`);
  console.log('PASS: six viewport sizes, scrollable long goals, and touch interaction');

  await viewport(1280, 800);
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const image = '/scene-library/The Global Classroom.jpg';
  const scene = (id, hotspots) => ({ id, name: id, mediaType: 'image', panoramaUrl: image, hotspots });
  const info = (id) => ({ id, type: 'info', title: id, body: 'Information', yaw: 0, pitch: 0 });
  const question = (id) => ({ id, type: 'multipleChoice', title: id, body: '', yaw: 0, pitch: 0,
    questionPrompt: `Question ${id}?`, answerOptions: ['Correct option', 'Incorrect option'], correctAnswerIndex: 0 });
  const link = (id, targetSceneId) => ({ id, type: 'sceneLink', title: id, body: '', yaw: 0, pitch: 0, targetSceneId });
  const project = (id, scenes, objective = 'A clear learning goal.') => ({ id, name: id, projectObjective: objective, activeSceneId: scenes[0].id, scenes });
  const loadProject = async (fixture) => {
    const script = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { sessionStorage.removeItem('xr-editor.logout-home.v1'); localStorage.removeItem('sb-127-auth-token'); localStorage.setItem('xr-editor.local-draft.v2:guest:current', ${JSON.stringify(fixture.id)}); localStorage.setItem('xr-editor.local-draft.v2:guest:project:' + ${JSON.stringify(fixture.id)}, ${JSON.stringify(JSON.stringify(fixture))}); })()` });
    await send('Page.navigate', { url: origin });
    await waitFor(`document.querySelector('.presentation-title')?.textContent === ${JSON.stringify(fixture.name)}`, `${fixture.name} preview`);
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script.identifier });
    await waitFor(`!!document.querySelector('.pnlm-render-container canvas')`, 'panorama canvas');
  };
  const openZone = async (id) => {
    await waitFor(`!!document.querySelector(${JSON.stringify(`[data-hotspot-id="${id}"]`)})`, `${id} hotspot`);
    await evaluate(`document.querySelector(${JSON.stringify(`[data-hotspot-id="${id}"]`)}).click()`);
  };
  const answer = async (id, correct) => {
    await openZone(id);
    await waitFor(`!!document.querySelector('[aria-label="Multiple choice question"] .quiz-choice-button')`, `${id} question`);
    await evaluate(`document.querySelectorAll('[aria-label="Multiple choice question"] .quiz-choice-button')[${correct ? 0 : 1}].click()`);
    await waitFor(`!!document.querySelector('.quiz-result-banner')`, `${id} answer feedback`);
    await evaluate(`document.querySelector('[aria-label="Close question"]').click()`);
    await waitFor(`!document.querySelector('[aria-label="Multiple choice question"]')`, `${id} close`);
  };
  const assertNoScore = async () => {
    if (await evaluate(`!!document.querySelector('.presentation-score-block, .presentation-score-empty') || document.body.innerText.includes('Correct Answers 0 / 0')`)) throw new Error('Zero-question presentation retained an assessment indicator');
  };
  await loadProject(project('empty-fixture', [scene('empty-scene', [])], '   '));
  await assertNoScore();
  if (!(await evaluate(`document.querySelector('.presentation-learning-card')?.textContent.includes('Use this scene to guide discussion')`))) throw new Error('Existing empty-goal fallback changed');
  await loadProject(project('non-question-fixture', [scene('non-question-scene', [info('info-only'),
    { id: 'image-only', type: 'image', title: 'image', body: '', yaw: 5, pitch: 0, imageUrl: image },
    link('link-only', 'second-scene')]), scene('second-scene', [])]));
  await assertNoScore();
  await loadProject(project('info-fixture', [scene('info-scene', [info('info-completion')])]));
  await openZone('info-completion');
  await waitFor(`!!document.querySelector('[aria-label="Close insight zone"]')`, 'information dialog');
  await evaluate(`document.querySelector('[aria-label="Close insight zone"]').click()`);
  await waitFor(`!!document.querySelector('[aria-label="Experience complete"]')`, 'no-question completion');
  if (await evaluate(`document.querySelector('.completion-stats')?.textContent.includes('Correct Answers')`)) throw new Error('Completion displayed a zero-question score');
  console.log('PASS: zero, information, image, and scene-link experiences hide empty assessment indicators');

  await loadProject(project('single-fixture', [scene('single-scene', [question('q1')])]));
  if (!(await evaluate(`document.querySelector('.presentation-score-block')?.textContent.includes('0 / 1 correct')`))) throw new Error('Unanswered single question score is hidden');
  await answer('q1', false);
  await waitFor(`document.querySelector('.completion-stats')?.textContent.includes('0 / 1')`, 'incorrect single-question completion');

  for (const correct of [false, true]) {
    const id = correct ? 'all-correct' : 'all-incorrect';
    await loadProject(project(id, [scene(`${id}-scene`, Array.from({ length: 5 }, (_, i) => question(`${id}-q${i + 1}`)))]));
    if (!(await evaluate(`document.querySelector('.presentation-score-block')?.textContent.includes('0 / 5 correct')`))) throw new Error('Unanswered five-question score is hidden');
    for (let i = 1; i <= 5; i++) await answer(`${id}-q${i}`, correct);
    await waitFor(`document.querySelector('.completion-stats')?.textContent.includes(${JSON.stringify(correct ? '5 / 5' : '0 / 5')})`, `${id} completion`);
  }
  console.log('PASS: one and five questions retain zero, incorrect, and all-correct assessment scores');

  const multiGoal = 'Explore and compare these learning environments, paying attention to relationships and context. '.repeat(8);
  const multi = project('multi-fixture', [scene('scene-a', [question('a1'), question('a2'), question('a3'), link('to-b', 'scene-b')]),
    scene('scene-b', [question('b1'), question('b2'), link('to-a', 'scene-a')])], multiGoal);
  await loadProject(multi);
  await waitFor(`!!document.querySelector('.learning-goal-toggle')`, 'project goal control');
  await evaluate(`window.__viewerCanvas = document.querySelector('.pnlm-render-container canvas'); document.querySelector('.learning-goal-toggle').click()`);
  await waitFor(`document.querySelector('.learning-goal-toggle')?.getAttribute('aria-expanded') === 'true'`, 'project goal expanded');
  await answer('a1', true); await answer('a2', false); await answer('a3', true);
  if (!(await evaluate(`document.querySelector('.presentation-score-block')?.textContent.includes('2 / 3 correct') && document.querySelector('.learning-goal-toggle')?.getAttribute('aria-expanded') === 'true' && window.__viewerCanvas === document.querySelector('.pnlm-render-container canvas')`))) throw new Error('Answering changed the goal state, scene score, or viewer');
  await openZone('to-b');
  await waitFor(`document.querySelector('.presentation-meta-row span')?.textContent === 'scene-b'`, 'second scene');
  if (!(await evaluate(`document.querySelector('.presentation-score-block')?.textContent.includes('0 / 2 correct') && document.querySelector('.learning-goal-toggle')?.getAttribute('aria-expanded') === 'true'`))) throw new Error('Scene-specific score or project-wide goal state changed on navigation');
  await answer('b1', false); await answer('b2', true);
  await openZone('to-a');
  await waitFor(`document.querySelector('.presentation-meta-row span')?.textContent === 'scene-a'`, 'return to first scene');
  await waitFor(`document.querySelector('.completion-stats')?.textContent.includes('3 / 5')`, 'project-wide completion score');
  if (!(await evaluate(`JSON.parse(localStorage.getItem('xr-editor.local-draft.v2:guest:project:multi-fixture') || '{}').projectObjective === ${JSON.stringify(multiGoal)}`))) throw new Error('Learning goal interaction changed saved project text');
  await evaluate(`document.querySelector('[aria-label="Close completion message"]').click()`);
  await waitFor(`!document.querySelector('[aria-label="Experience complete"]')`, 'completion close');
  for (const [width, height] of [[768, 1024], [390, 844], [375, 667], [667, 375], [844, 390]]) {
    await viewport(width, height, true);
    await waitFor(`document.querySelector('.learning-goal-toggle')?.getAttribute('aria-expanded') === 'true'`, 'expanded project goal');
    await settleGoal(evaluate);
    const mobileLayout = await evaluate(`(() => { const button = document.querySelector('.learning-goal-toggle').getBoundingClientRect(), goal = document.querySelector('.learning-goal-viewport'), meta = document.querySelector('.presentation-meta-overlay').getBoundingClientRect(), progress = document.querySelector('.presentation-progress-overlay').getBoundingClientRect(), measured = document.querySelector('.learning-goal-measure').getBoundingClientRect(); return { reachable:button.top >= 0 && button.bottom <= innerHeight && button.right <= innerWidth, contentAccessible:goal.scrollHeight <= goal.clientHeight + 1 || (getComputedStyle(goal).overflowY === 'auto' && goal.tabIndex === 0), horizontal:document.documentElement.scrollWidth <= innerWidth, separate:progress.bottom <= meta.top + 1 || progress.right <= meta.left + 1 || meta.right <= progress.left + 1, metaTop:meta.top, progressBottom:progress.bottom, clientHeight:goal.clientHeight, scrollHeight:goal.scrollHeight, tabIndex:goal.tabIndex, measuredHeight:measured.height, overflow:getComputedStyle(goal).overflowY }; })()`);
    if (!mobileLayout.reachable || !mobileLayout.contentAccessible || !mobileLayout.horizontal || !mobileLayout.separate) throw new Error(`Presentation goal overlaps controls at ${width}x${height}: ${JSON.stringify(mobileLayout)}`);
    if (width === 375) {
      const actualMobile = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync('/private/tmp/xr-presentation-actual-mobile.png', Buffer.from(actualMobile.data, 'base64'));
    }
  }
  await viewport(1280, 800);
  await loadProject(project('new-experience', [scene('new-scene', [])], multiGoal));
  await waitFor(`document.querySelector('.learning-goal-toggle')?.getAttribute('aria-expanded') === 'false'`, 'new experience starts collapsed');
  await send('Page.bringToFront');
  await settleGoal(evaluate);
  if (await evaluate(`document.fullscreenEnabled`)) {
    await evaluate(`document.querySelector('.learning-goal-toggle').addEventListener('click', () => { document.documentElement.requestFullscreen().catch(error => { window.__fullscreenUnavailable = error.message || error.name; }); }, { once:true })`);
    const point = await evaluate(`(() => { const r = document.querySelector('.learning-goal-toggle').getBoundingClientRect(); return { x:r.left+r.width/2, y:r.top+r.height/2 }; })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
    for (let i = 0; i < 50 && !(await evaluate(`!!document.fullscreenElement || !!window.__fullscreenUnavailable`)); i++) await delay(100);
    if (await evaluate(`!!document.fullscreenElement`)) {
      await waitFor(`document.querySelector('.learning-goal-toggle')?.getAttribute('aria-expanded') === 'true'`, 'fullscreen goal expansion');
      await evaluate(`document.exitFullscreen()`);
      await waitFor(`!document.fullscreenElement`, 'fullscreen exit');
      if (!(await evaluate(`document.querySelector('.learning-goal-toggle')?.getAttribute('aria-expanded') === 'true'`))) throw new Error('Fullscreen exit reset the goal');
      console.log('PASS: fullscreen entry and exit preserve goal state');
    } else {
      const reason = await evaluate('window.__fullscreenUnavailable');
      if (!reason) throw new Error('Fullscreen request did not settle');
      console.log('SKIP: fullscreen unavailable in this Chrome environment (' + reason + ')');
    }
  } else console.log('SKIP: fullscreen unavailable in this Chrome environment');
  console.log('PASS: scene navigation preserves goal expansion and project-wide 3 / 5 scoring without changing saved text');
  await checkPresentationLayouts({ send, evaluate, waitFor, viewport, key, project, scene, question, author, origin, answer });
  if (errors.length) throw new Error(errors.join('; '));
} finally {
  socket?.close(); chrome?.kill('SIGTERM');
  if (vite.pid) { try { process.kill(-vite.pid, 'SIGTERM'); } catch { /* Already stopped. */ } }
  fakeSupabase.close();
}
