// Run with node tests/browser/passwordAuth.browser.mjs --learner-delivery
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { publishedRow, excluded, reflection, goal, author, revision, note } from '../learnerFixture.mjs';

// Capture the actual HTTP response before the browser application parses it.
function probe() {
  const fetch = window.fetch.bind(window);
  window.trace = { chunks: [], direct: [], external: [] };
  window.open = (...args) => trace.external.push(args);
  window.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    const response = await fetch(input, options);
    if (url.pathname === '/api/published-project') trace.chunks.push(await response.clone().json());
    if (url.pathname === '/rest/v1/projects' && url.searchParams.has('id') && (!options?.method || options.method === 'GET')) {
      trace.direct.push({ query: Object.fromEntries(url.searchParams), body: await response.clone().json() });
    }
    return response;
  };
}

export async function checkLearnerProjectDelivery({ home, send, navigate, origin, evaluate, clickText, waitFor, socket, sessionA, sessionB }) {
  const errors = [];
  socket.addEventListener('message', event => {
    const { method, params } = JSON.parse(event.data);
    if (method === 'Runtime.exceptionThrown' || (method === 'Runtime.consoleAPICalled' &&
      (params.type === 'error' || (params.type === 'warning' && /React|Warning:/.test(JSON.stringify(params.args)))))) errors.push(method);
  });
  const original = publishedRow();
  home.published = original;
  home.rows.set(original.id, original);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const visible = selector => waitFor('!!' + find(selector), selector);
  const gone = selector => waitFor('!' + find(selector), 'closed ' + selector);
  const click = async selector => { await visible(selector); await evaluate(find(selector) + '.click()'); };
  const zone = id => click(`[data-hotspot-id="${id}"]`);
  const mode = '.mode-toggle-icon-button';
  const name = 'input[placeholder="My XR Project"]';
  const welcome = '.welcome-screen:not(.welcome-screen-exiting)';
  const login = session => evaluate(`(() => {
    const session = ${JSON.stringify(session)}, key = 'sb-127-auth-token';
    localStorage.setItem(key,JSON.stringify(session));
    const channel = new BroadcastChannel(key);
    channel.postMessage({ event: 'SIGNED_IN', session });
    setTimeout(() => channel.close(),100);
  })()`);
  const explore = async () => {
    await click('[aria-label="Explore"]');
    await click('.explore-project-card .profile-experience-card-button');
    await gone('[aria-label="Close Explore"]');
    await gone('.welcome-screen');
  };
  const playback = async () => {
    await visible('.presentation-meta');
    await waitFor(`document.querySelector('.presentation-learning-card')?.textContent.includes('${goal}')`, 'Learning Goal');
    const chunks = await evaluate('trace.chunks');
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].nextOffset, null);
    assert.doesNotMatch(chunks[0].chunk, excluded);
    assert.match(chunks[0].chunk, new RegExp(reflection));
    assert.equal(JSON.parse(chunks[0].chunk).project.project_data.id, original.project_data.id);
    assert.equal(await evaluate('trace.direct.length'), 0);
    assert.ok(!await evaluate(find(mode)));
    await evaluate('trace.chunks.length = 0');
  };
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${probe.toString()})()` });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await navigate(origin);
  await visible(welcome);
  await evaluate("localStorage.setItem('xr-editor.edit-walkthrough-dismissed.v1','1')");
  await explore();
  await playback();
  await zone('photo');
  await waitFor("document.querySelector('.image-preview-modal img')?.naturalWidth > 0", 'image zone');
  await click('[aria-label="Close image preview"]');
  await zone('resource');
  assert.deepEqual(await evaluate('trace.external[0]'), ['https://example.test/learning-video', '_blank', 'noopener,noreferrer']);
  await zone('quiz');
  await click('.quiz-choice-button');
  await waitFor("document.querySelector('.quiz-result-banner')?.textContent.includes('Explanation')", 'quiz feedback');
  await click('[aria-label="Close question"]');
  await zone('next');
  await zone('back');
  await visible('[data-hotspot-id="write"]');
  assert.equal(home.writes.length, 0);
  console.log('PASS: projected browser response, image, external video link, quiz feedback and scene navigation');

  // Signing in as the creator must fetch the complete record before editing.
  await login(sessionA);
  await visible(mode);
  await delay(650);
  const draftKey = 'xr-editor.local-draft.v2:user:student-a:project:local-tour';
  assert.equal(await evaluate(`localStorage.getItem('${draftKey}')`), null);
  await click(mode);
  await visible(name);
  const direct = await evaluate('trace.direct');
  assert.equal(direct.length, 1);
  assert.equal(direct[0].query.user_id, 'eq.student-a');
  assert.equal(direct[0].body.project_data.scenes[0].generationPrompt, author);
  await click(mode);
  await visible('.presentation-meta');
  await click(mode);
  await visible(name);
  await evaluate(`(() => {
    const title = ${find(name)};
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(title,'Owner edit');
    title.dispatchEvent(new Event('input',{ bubbles:true }));
  })()`);
  await waitFor(`localStorage.getItem('${draftKey}')?.includes('Owner edit')`, 'owner draft');
  assert.match(await evaluate(`localStorage.getItem('${draftKey}')`), new RegExp(revision));
  await click('[aria-label="Update Saved Project"]');
  await waitFor("document.body.innerText.includes('Saved to Account')", 'owner save');
  const updated = home.rows.get(original.id);
  assert.equal(updated.project_data.name, 'Owner edit');
  assert.equal(updated.project_data.scenes[0].imageRevisions[1].selection.maskUrl, '/masks/' + note);
  assert.equal(updated.project_data.scenes[0].currentRevisionId, 'rev2');
  assert.equal(updated.project_data.scenes[0].generationPrompt, author);
  assert.equal(updated.status, 'published');
  home.published = updated;
  await click('.app-header .home-logo');
  await visible(welcome);
  await explore();
  await visible(name);
  assert.equal(await evaluate(find(name) + '.value'), 'Owner edit');
  assert.equal(await evaluate('trace.direct.at(-1).query.status'), 'eq.published');
  assert.equal(await evaluate('trace.chunks.length'), 0);
  console.log('PASS: guest-to-owner transition, canonical reload, present/edit, autosave, cloud update and owner Explore reopen');

  await login(sessionB);
  await visible(welcome);
  await evaluate('trace.direct.length = 0');
  await explore();
  await playback();
  assert.ok(await clickText('Save a Copy'));
  await visible(name);
  assert.equal(home.rows.size, 2);
  const copy = [...home.rows.values()].find(row => row.user_id === 'student-b');
  assert.equal(copy.status, 'draft');
  assert.notEqual(copy.id, original.id);
  assert.notEqual(copy.project_data.id, original.project_data.id);
  assert.equal(copy.project_data.projectObjective, goal);
  assert.doesNotMatch(JSON.stringify(copy), excluded);
  assert.equal(copy.project_data.delivery, undefined);
  assert.equal(home.rows.get(original.id), updated);
  assert.deepEqual(home.writes.map(write => write.method), ['PATCH','POST']);
  assert.deepEqual(errors, []);
  console.log('PASS: authenticated learner receives projected content and explicitly saves an independent copy');
}
