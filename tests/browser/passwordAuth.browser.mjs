import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer as createNetServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';
import { checkHomeNavigation, createHomeFixture } from './homeNavigation.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const chromePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const makeToken = (id) => `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ sub: id, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.c2lnbmF0dXJl`;
const users = Object.fromEntries(['student-a', 'student-b'].map(id => [id, { id, email: `${id}@example.test`, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2025-01-01T00:00:00Z' }]));
const updates = [];
let recoverCount = 0;
let passwordUpdateError = null;
let failNextLogout = false;
let holdProjectResponse = false;
let releaseProjectResponse;
let projectInsertCount = 0;
let storedProjectContainsInlineImage = false;
let failNextStorageUpload = false;
let profileReads = 0;
let projectReads = 0;
let analyticsReads = 0;
let mockSavedProject = null;
let mockProjectCopies = 1;
let slowClassroomPanoramaGate = null;
let slowClassroomPanoramaRequests = 0;
const storedImages = new Map();
const privacy = process.argv.includes('--reflection-privacy') ? { events: [], reads: [], historical: [] } : null;
const learnerDelivery = process.argv.includes('--learner-delivery');
const home = process.argv.includes('--home-only') || privacy || learnerDelivery ? createHomeFixture() : null;
const fakeAuth = createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*'); res.setHeader('Access-Control-Expose-Headers', 'X-Supabase-Api-Version');
  res.setHeader('X-Supabase-Api-Version', '2024-01-01'); res.setHeader('Content-Type', 'application/json');
  if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }
  const url = new URL(req.url, 'http://localhost');
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  let id; try { id = JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).sub; } catch {}
  const user = users[id];
  let body = ''; for await (const chunk of req) body += chunk;
  if (privacy && url.pathname === '/rest/v1/project_analytics_events') {
    if (req.method === 'POST') {
      privacy.events.push(JSON.parse(body));
      res.statusCode = privacy.fail ? 503 : 201;
      res.end(privacy.fail ? '{"message":"Synthetic reporting failure"}' : '');
    } else {
      privacy.reads.push(Object.fromEntries(url.searchParams));
      const answers = url.searchParams.get('select') === 'id,response_text';
      res.end(JSON.stringify(answers ? privacy.historical.filter(row => row.event_type === 'question_answer') : privacy.historical));
    }
    return;
  }
  if (home && url.pathname === '/rest/v1/projects') {
    await home.respond(req.method, url.searchParams, id, body, res);
    return;
  }
  if (url.pathname === '/slow-classroom-panorama.jpg' && req.method === 'GET') {
    slowClassroomPanoramaRequests++;
    if (slowClassroomPanoramaGate) await slowClassroomPanoramaGate;
    res.setHeader('Content-Type', 'image/jpeg');
    res.end(readFileSync(new URL('../../public/scene-library/The Global Classroom.jpg', import.meta.url))); return;
  }
  if (url.pathname.startsWith('/storage/v1/object/sign/scene-revisions/') && req.method === 'GET') {
    res.setHeader('Content-Type', 'image/jpeg');
    res.end(readFileSync(new URL('../../public/scene-library/The Global Classroom.jpg', import.meta.url))); return;
  }
  if (url.pathname === '/auth/v1/user' && user) {
    if (req.method === 'PUT' && passwordUpdateError) {
      res.statusCode = passwordUpdateError.status;
      res.end(JSON.stringify({ code: passwordUpdateError.code, message: 'Password update rejected' })); return;
    }
    if (req.method === 'PUT') updates.push({ id, password: JSON.parse(body).password });
    res.end(JSON.stringify(user)); return;
  }
  if (url.pathname === '/auth/v1/recover' && req.method === 'POST') { recoverCount++; res.end('{}'); return; }
  if (url.pathname === '/auth/v1/logout' && req.method === 'POST') {
    if (failNextLogout) { failNextLogout = false; res.statusCode = 503; res.end('{"message":"Mock logout failure"}'); return; }
    res.end('{}'); return;
  }
  if (url.pathname === '/auth/v1/token' && req.method === 'POST') {
    if (home && JSON.parse(body).password === 'wrong') {
      res.statusCode = 400; res.end(JSON.stringify({ message:'Invalid login credentials' })); return;
    }
    if (home && JSON.parse(body).email === users['student-b'].email) {
      res.end(JSON.stringify({ access_token: makeToken('student-b'), refresh_token:'mock-refresh-b', expires_in:3600, token_type:'bearer', user:users['student-b'] })); return;
    }
    res.end(JSON.stringify({ access_token: makeToken('student-a'), refresh_token: 'mock-refresh-a', token_type: 'bearer', expires_in: 3600, user: users['student-a'] })); return;
  }
  if (url.pathname === '/auth/v1/signup' && req.method === 'POST') { res.end(JSON.stringify({ user: users['student-a'] })); return; }
  if (url.pathname.startsWith('/storage/v1/object/scene-revisions/')) {
    const path = decodeURIComponent(url.pathname.slice('/storage/v1/object/scene-revisions/'.length));
    if (!user || !path.startsWith(`${id}/`)) { res.statusCode = 403; res.end('{}'); return; }
    if (req.method === 'POST') {
      if (failNextStorageUpload) { failNextStorageUpload = false; res.statusCode = 503; res.end('{}'); return; }
      storedImages.set(path, Buffer.from([1, 2, 3, 4])); res.end('{}'); return;
    }
    if (req.method === 'GET' && storedImages.has(path)) { res.setHeader('Content-Type', 'image/png'); res.end(storedImages.get(path)); return; }
    res.statusCode = 404; res.end('{}'); return;
  }
  if (url.pathname === '/rest/v1/projects' && req.method === 'POST') {
    const payload = JSON.parse(body); projectInsertCount++;
    storedProjectContainsInlineImage = JSON.stringify(payload.project_data).includes('data:image/');
    if (!user || payload.user_id !== id) { res.statusCode = 403; res.end('{}'); return; }
    if (holdProjectResponse) await new Promise(resolve => { releaseProjectResponse = resolve; });
    res.end(JSON.stringify({ ...payload, created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z' })); return;
  }
  if (url.pathname === '/rest/v1/profiles') {
    if (req.method === 'GET') profileReads++;
    if (!user) { res.end('[]'); return; }
    const profile = { id: `profile-${id}`, user_id: id, email: user.email, display_name: id, organization: null, avatar_url: null, bio: null, profile_type: 'individual', role: 'creator', created_at: user.created_at, updated_at: user.created_at };
    res.end(JSON.stringify(req.method === 'GET' ? [profile] : profile)); return;
  }
  if (url.pathname === '/rest/v1/projects' && req.method === 'GET') {
    projectReads++;
    const project = mockSavedProject && user?.id === mockSavedProject.user_id ? mockSavedProject : null;
    const projects = project ? Array.from({ length: mockProjectCopies }, (_, index) => ({
      ...project, id: index ? `${project.id.slice(0, -2)}${index.toString(16).padStart(2, '0')}` : project.id,
      title: `Mock experience ${index + 1}`
    })) : [];
    res.end(JSON.stringify(url.searchParams.has('id') ? project : projects)); return;
  }
  if (url.pathname === '/rest/v1/project_analytics_events' && req.method === 'GET' && mockSavedProject) {
    analyticsReads++;
    res.end(JSON.stringify([{ id: 'reflection-event', project_id: mockSavedProject.id, session_id: 'session-1',
      event_type: 'reflection_submit', scene_name: 'Scene 1', hotspot_title: 'Reflection',
      response_text: 'A sample reflection.', created_at: '2025-01-01T00:00:00Z' }])); return;
  }
  if (url.pathname.startsWith('/rest/v1/')) { res.end('[]'); return; }
  res.statusCode = 404; res.end('{}');
});
await new Promise(resolve => fakeAuth.listen(0, '127.0.0.1', resolve));
const authPort = fakeAuth.address().port;
const vitePortProbe = createNetServer(); await new Promise(resolve => vitePortProbe.listen(0, "127.0.0.1", resolve));
const vitePort = vitePortProbe.address().port; await new Promise(resolve => vitePortProbe.close(resolve));
const vite = spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'], {
  cwd: root, env: { ...process.env, VITE_SUPABASE_URL: `http://127.0.0.1:${authPort}`, VITE_SUPABASE_ANON_KEY: 'mock-browser-anon' }, stdio: 'ignore', detached: true
});
let chrome, socket;
async function runChecks() {
  const origin = `http://127.0.0.1:${vitePort}`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(origin)).ok) break; } catch {} await delay(100); if (i === 99) throw new Error('Local Vite server did not start'); }
  const portServer = createNetServer(); await new Promise(resolve => portServer.listen(0, '127.0.0.1', resolve));
  const debugPort = portServer.address().port; await new Promise(resolve => portServer.close(resolve));
  const recording = process.argv.includes('--previews') && process.argv.includes('--record');
  const graphics = recording ? [] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  chrome = spawn(chromePath, ['--headless=new', '--no-first-run', '--disable-extensions', ...graphics, `--remote-debugging-port=${debugPort}`, `--user-data-dir=/private/tmp/xr-password-browser-${Date.now()}`, 'about:blank'], { stdio: 'ignore' });
  let page; for (let i = 0; i < 100 && !page; i++) { try { page = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find(x => x.type === 'page'); } catch {} if (!page) await delay(100); }
  if (!page) throw new Error('Chrome did not start');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  let sequence = 0; const pending = new Map(); let pausedGeneration; let classroomMock;
  socket.addEventListener('message', event => {
    const msg = JSON.parse(event.data);
    if (msg.method === 'Fetch.requestPaused') {
      if (classroomMock && msg.params.request.url.includes('/api/classroom-')) {
        const request = msg.params.request;
        const body = JSON.parse(request.postData || '{}');
        void Promise.resolve(classroomMock(request.url, body)).then((result) =>
          send('Fetch.fulfillRequest', { requestId: msg.params.requestId, responseCode: result.status,
            responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(result.body)).toString('base64') }));
      } else pausedGeneration = msg.params.requestId;
      return;
    }
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++sequence; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => { const out = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (out.exceptionDetails) throw new Error('Browser evaluation failed'); return out.result.value; };
  const waitFor = async (expression, label) => { for (let i = 0; i < 150; i++) { try { if (await evaluate(expression)) return; } catch {} await delay(100); } throw new Error(`Timed out waiting for ${label}`); };
  const clickText = text => evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(text)}); if (!b) return false; b.click(); return true; })()`);
  const fill = (label, value) => evaluate(`(() => { const l = [...document.querySelectorAll('label')].find(x => x.querySelector('span')?.textContent.trim() === ${JSON.stringify(label)}); const e = l?.querySelector('input'); if (!e) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const navigate = async url => { await send('Page.navigate', { url }); await waitFor('document.readyState === "complete"', 'page load'); };
  const checkPanelSurface = async (panelSelector, headerSelector, label, screenshotName) => {
    await evaluate(`Promise.allSettled(document.querySelector(${JSON.stringify(panelSelector)}).getAnimations().map((animation) => animation.finished)).then(() => true)`);
    const selectors = JSON.stringify({ panelSelector, headerSelector });
    const initial = await evaluate(`(() => {
      const { panelSelector, headerSelector } = ${selectors};
      const panel = document.querySelector(panelSelector), header = panel?.querySelector(headerSelector);
      const scroll = panel?.querySelector(':scope > .panel-scroll-content');
      if (!panel || !header || !scroll) return null;
      const h = getComputedStyle(header), p = getComputedStyle(panel), before = getComputedStyle(header, '::before'), after = getComputedStyle(header, '::after');
      if (scroll.scrollHeight <= scroll.clientHeight) {
        const spacer = document.createElement('div'); spacer.dataset.layoutProbe = 'true'; spacer.style.height = '800px'; scroll.appendChild(spacer);
      }
      return { transparent: h.backgroundColor === 'rgba(0, 0, 0, 0)' && h.backgroundImage === 'none' && h.boxShadow === 'none' && h.backdropFilter === 'none' && h.borderTopWidth === '0px',
        noPseudoSurface: [before, after].every((style) => ['none', 'normal'].includes(style.content) || (style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.backgroundImage === 'none')),
        gradient: p.backgroundImage.includes('gradient'), headerTop: header.getBoundingClientRect().top,
        separated: header.getBoundingClientRect().bottom <= scroll.getBoundingClientRect().top + 1 };
    })()`);
    if (!initial?.transparent || !initial.noPseudoSurface || !initial.gradient || !initial.separated) throw new Error(`${label} header surface is incorrect: ${JSON.stringify(initial)}`);
    if (screenshotName) {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(`/private/tmp/${screenshotName}-before.png`, Buffer.from(shot.data, 'base64'));
    }
    await evaluate(`document.querySelector(${JSON.stringify(panelSelector)}).querySelector(':scope > .panel-scroll-content').scrollTop = 500`);
    await delay(120);
    const after = await evaluate(`(() => {
      const { panelSelector, headerSelector } = ${selectors};
      const panel = document.querySelector(panelSelector), header = panel.querySelector(headerSelector), scroll = panel.querySelector(':scope > .panel-scroll-content');
      return { top: header.getBoundingClientRect().top, scrollTop: scroll.scrollTop, separated: header.getBoundingClientRect().bottom <= scroll.getBoundingClientRect().top + 1 };
    })()`);
    if (after.scrollTop <= 0 || Math.abs(after.top - initial.headerTop) > 1 || !after.separated) throw new Error(`${label} content does not scroll independently: ${JSON.stringify({ initial, after })}`);
    if (screenshotName) {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(`/private/tmp/${screenshotName}-after.png`, Buffer.from(shot.data, 'base64'));
    }
    await evaluate(`(() => { const scroll = document.querySelector(${JSON.stringify(panelSelector)}).querySelector(':scope > .panel-scroll-content'); scroll.scrollTop = 0; scroll.querySelector('[data-layout-probe]')?.remove(); })()`);
  };
  const tokenA = makeToken('student-a'); const tokenB = makeToken('student-b');
  const saved = JSON.stringify({ access_token: tokenA, refresh_token: 'mock-refresh-a', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: users['student-a'] });
  const callback = (kind) => `${origin}/#access_token=${tokenB}&refresh_token=mock-refresh-b&expires_in=3600&token_type=bearer&type=${kind}`;
  await send('Page.enable'); await send('Runtime.enable');
  if (learnerDelivery) {
    const { checkLearnerProjectDelivery } = await import('./learnerProjectDelivery.mjs');
    const sessionA = JSON.parse(saved);
    const sessionB = { ...sessionA, access_token: tokenB, user: users['student-b'] };
    return checkLearnerProjectDelivery({ home, send, navigate, origin, evaluate, clickText, waitFor, socket, sessionA, sessionB });
  }
  if (privacy) {
    const { checkReflectionPrivacy } = await import('./reflectionPrivacy.mjs');
    const sessionA = JSON.parse(saved);
    const sessionB = { ...sessionA, access_token: tokenB, user: users['student-b'] };
    return checkReflectionPrivacy({ home, privacy, send, navigate, origin, evaluate, clickText, waitFor, socket,
      sessionA, sessionB, setClassroom: handler => { classroomMock = handler; } });
  }
  if (process.argv.includes('--previews')) {
    const { checkParticlePreviews } = await import('./particlePreviews.mjs');
    return checkParticlePreviews({ send, navigate, origin, evaluate, clickText, fill, waitFor, socket });
  }
  if (home) return checkHomeNavigation({ home, send, navigate, origin, evaluate, clickText, fill, waitFor, socket });
  const desktop = process.argv.includes('--desktop');
  await send('Emulation.setDeviceMetricsOverride', { width: desktop ? 1280 : 390, height: desktop ? 900 : 844, deviceScaleFactor: 1, mobile: !desktop });
  await navigate(origin); await evaluate(`localStorage.setItem('sb-127-auth-token', ${JSON.stringify(saved)})`);
  await navigate(callback('invite'));
  await waitFor(`document.body.innerText.includes('Finish setting up student-b@example.test')`, 'invite form');
  if (!(await evaluate(`localStorage.getItem('sb-127-auth-token') === ${JSON.stringify(saved)}`))) throw new Error('Editor session changed during invitation');
  if (await evaluate(`location.hash.includes('access_token') || location.search.includes('access_token')`)) throw new Error('Callback credentials remained in the address');
  await evaluate('history.back()'); await waitFor(`location.pathname === '/'`, 'callback back navigation');
  if (await evaluate(`location.hash.includes('access_token') || location.search.includes('access_token')`)) throw new Error('Back exposed callback credentials');
  await evaluate('history.forward()'); await waitFor(`location.pathname === '/auth/set-password'`, 'callback forward navigation');
  if (await evaluate(`location.hash.includes('access_token') || location.search.includes('access_token')`)) throw new Error('Forward exposed callback credentials');
  await navigate(callback('invite'));
  await waitFor(`document.body.innerText.includes('Finish setting up student-b@example.test')`, 'invite form');
  if (!(await evaluate('document.documentElement.scrollWidth <= innerWidth'))) throw new Error('Mobile callback overflows horizontally');
  await send('Page.reload');
  await waitFor(`document.body.innerText.includes('Finish setting up student-b@example.test')`, 'resumed invite form');
  await fill('New password', 'safe-password-b'); await fill('Confirm new password', 'different-password');
  await clickText('Update password'); await waitFor(`document.body.innerText.includes('The passwords do not match')`, 'password confirmation validation');
  if (updates.length) throw new Error('Invalid confirmation sent a password update');
  await fill('New password', 'safe-password-b'); await fill('Confirm new password', 'safe-password-b');
  await clickText('Update password'); await waitFor(`document.body.innerText.includes('Your password has been updated')`, 'invitation success');
  if (!updates.some(x => x.id === 'student-b' && x.password === 'safe-password-b')) throw new Error('Invitation update targeted the wrong mock account');
  if (!(await evaluate(`localStorage.getItem('sb-127-auth-token') === ${JSON.stringify(saved)}`))) throw new Error('Editor session changed after invitation');
  console.log(`PASS: ${desktop ? 'desktop' : 'mobile'} invitation, verified password update, and existing account isolation`);
  await navigate(callback('recovery'));
  await waitFor(`document.body.innerText.includes('Reset the password for student-b@example.test')`, 'recovery form');
  await fill('New password', 'another-safe-password'); await fill('Confirm new password', 'another-safe-password'); await clickText('Update password');
  await waitFor(`document.body.innerText.includes('Your password has been updated')`, 'recovery success');
  console.log('PASS: recovery callback and password update');
  await navigate(`${origin}/?type=signup${callback('invite').slice(callback('invite').indexOf('#'))}`);
  await waitFor(`document.body.innerText.includes('invalid, has expired, or has already been used')`, 'conflicting marker rejection');
  if (!(await evaluate(`localStorage.getItem('sb-127-auth-token') === ${JSON.stringify(saved)}`))) throw new Error('Conflicting callback switched the editor account');
  if (await evaluate(`location.hash.includes('access_token') || location.search.includes('access_token')`)) throw new Error('Rejected callback credentials remained in the address');
  await evaluate('history.back()'); await delay(400);
  if (await evaluate(`location.hash.includes('access_token') || location.search.includes('access_token')`)) throw new Error('Back exposed failed callback credentials');
  await evaluate('history.forward()'); await delay(400);
  if (await evaluate(`location.hash.includes('access_token') || location.search.includes('access_token')`)) throw new Error('Forward exposed failed callback credentials');
  const queryCredentials = new URLSearchParams({ access_token: tokenB, refresh_token: 'mock-refresh-b', type: 'recovery' });
  await navigate(`${origin}/?${queryCredentials}`);
  await waitFor(`document.body.innerText.includes('invalid, has expired, or has already been used')`, 'query credential rejection');
  if (!(await evaluate(`localStorage.getItem('sb-127-auth-token') === ${JSON.stringify(saved)}`))) throw new Error('Query credentials changed the editor account');
  if (await evaluate(`location.search || location.hash`)) throw new Error('Rejected query credentials remained in the address');
  await evaluate('history.back()'); await delay(400);
  if (await evaluate(`location.search.includes('access_token') || location.hash.includes('access_token')`)) throw new Error('Back exposed query credentials');
  await evaluate('history.forward()'); await delay(400);
  if (await evaluate(`location.search || location.hash`)) throw new Error('Forward exposed query credentials');
  await navigate(callback('signup'));
  await waitFor(`document.querySelector('h1')?.textContent === 'Continue to editor'`, 'signup confirmation');
  if (!(await evaluate(`localStorage.getItem('sb-127-auth-token') === ${JSON.stringify(saved)}`))) throw new Error('Signup callback silently switched the editor account');
  await clickText('Continue to editor as this account');
  await waitFor(`JSON.parse(localStorage.getItem('sb-127-auth-token') || '{}').user?.id === 'student-b'`, 'explicit signup account switch');
  await evaluate(`localStorage.setItem('sb-127-auth-token', ${JSON.stringify(saved)})`);
  console.log('PASS: callback history, conflicting markers, and explicit signup account confirmation');
  await navigate(`${origin}/#error=access_denied&error_code=otp_expired`);
  await waitFor(`document.body.innerText.includes('invalid, has expired, or has already been used')`, 'expired-link message');
  console.log('PASS: expired invitation displays a recoverable error');
  await evaluate('localStorage.clear()'); await navigate(origin);
  await waitFor(`!!document.querySelector('[aria-label="Sign Up"]')`, 'sign-up control');
  await evaluate(`document.querySelector('[aria-label="Sign Up"]').click()`);
  await waitFor(`document.body.innerText.includes('Already have an account? Log In')`, 'auth modal');
  await clickText('Already have an account? Log In'); await clickText('Forgot Password?');
  await fill('Email', 'sample@example.test'); await clickText('Send password link');
  await waitFor(`document.body.innerText.includes('If an account exists for this email')`, 'generic confirmation');
  if (recoverCount !== 1) throw new Error('Expected one request to the local mock recovery endpoint');
  console.log('PASS: login toggle and generic forgot-password confirmation against mock service');
  await clickText('Back to Log In'); await fill('Email', 'student-a@example.test'); await fill('Password', 'mock-password'); await clickText('Log In');
  await waitFor(`!!document.querySelector('[aria-label="Profile"]')`, 'mock login');
  console.log('PASS: existing login against mock service');
  await evaluate('localStorage.clear()'); await send('Page.reload');
  await waitFor(`!!document.querySelector('[aria-label="Sign Up"]')`, 'sign-up control');
  await evaluate(`document.querySelector('[aria-label="Sign Up"]').click()`);
  await fill('Email', 'sample@example.test'); await fill('Password', 'mock-password'); await clickText('Create Account');
  await waitFor(`document.body.innerText.includes('Check your email to confirm the account')`, 'mock sign-up');
  console.log('PASS: existing sign-up against mock service');
  const draft = (id, name) => ({ id, name, activeSceneId: `${id}-scene`, scenes: [{ id: `${id}-scene`, name: 'Scene 1', mediaType: 'image', panoramaUrl: '/scene-library/The Global Classroom.jpg', hotspots: [] }] });
  const draftA = JSON.stringify(draft('draft-a', 'Private Draft A'));
  const draftB = JSON.stringify(draft('draft-b', 'Private Draft B'));
  const guestDraft = JSON.stringify(draft('draft-guest', 'Guest Draft'));
  mockSavedProject = { id: '22222222-2222-4222-8222-222222222222', user_id: 'student-a', title: 'Mock analytics project',
    description: '', status: 'draft', thumbnail_url: null, project_data: JSON.parse(draftA),
    created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z' };
  mockProjectCopies = 9;
  await evaluate(`(() => { localStorage.setItem('sb-127-auth-token', ${JSON.stringify(saved)}); localStorage.setItem('xr-editor.local-draft.v2:user:student-a:current', 'draft-a'); localStorage.setItem('xr-editor.local-draft.v2:user:student-a:project:draft-a', ${JSON.stringify(draftA)}); localStorage.setItem('xr-editor.local-draft.v2:user:student-b:current', 'draft-b'); localStorage.setItem('xr-editor.local-draft.v2:user:student-b:project:draft-b', ${JSON.stringify(draftB)}); })()`); await send('Page.reload');
  await waitFor(`document.querySelector('input[placeholder="My XR Project"]')?.value === 'Private Draft A'`, 'account A draft restore');
  await evaluate(`(() => { localStorage.setItem('xr-editor.local-draft.v2:guest:current', 'draft-guest'); localStorage.setItem('xr-editor.local-draft.v2:guest:project:draft-guest', ${JSON.stringify(guestDraft)}); })()`);
  await waitFor(`!!document.querySelector('[aria-label="Profile"]')`, 'profile button');
  await evaluate(`document.querySelector('[aria-label="Profile"]').click()`);
  await waitFor(`!!document.querySelector('[aria-label="Edit profile"]')`, 'edit profile');
  await waitFor(`document.querySelectorAll('.profile-experience-card').length >= 9`, 'mock profile projects');
  await checkPanelSurface('.user-profile-panel', '.user-profile-panel-header', 'Profile', `xr-profile-${desktop ? 'desktop' : 'mobile'}`);
  await evaluate(`(() => { const scroll = document.querySelector('.user-profile-panel > .panel-scroll-content'); scroll.focus(); scroll.scrollTop = 0; })()`);
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34, nativeVirtualKeyCode: 34 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34, nativeVirtualKeyCode: 34 });
  await waitFor(`document.querySelector('.user-profile-panel > .panel-scroll-content').scrollTop > 0`, 'keyboard profile scrolling');
  await evaluate(`document.querySelector('.user-profile-panel > .panel-scroll-content').scrollTop = 0`);
  mockProjectCopies = 1;
  await evaluate(`document.querySelector('[aria-label="Manage classrooms"]').click()`);
  await waitFor(`!!document.querySelector('[aria-label="Close classroom manager"]')`, 'classroom manager');
  await checkPanelSurface('.classroom-manager-panel', '.auth-modal-header', 'Classroom manager');
  await evaluate(`document.querySelector('[aria-label="Close classroom manager"]').click()`);
  await waitFor(`!document.querySelector('[aria-label="Close classroom manager"]')`, 'classroom manager close');
  const profileButtonsAligned = await evaluate(`(() => {
    const refresh = document.querySelector('[aria-label="Refresh projects"]');
    const close = document.querySelector('[aria-label="Close profile panel"]');
    const a = refresh.getBoundingClientRect(), b = close.getBoundingClientRect();
    return a.right <= b.left && Math.abs(a.top - b.top) < 1 && parseFloat(getComputedStyle(close).width) >= ${desktop ? 40 : 44};
  })()`);
  if (!profileButtonsAligned) throw new Error('Profile header controls are not aligned or tappable');
  const priorProjectReads = projectReads;
  await evaluate(`document.querySelector('[aria-label="Refresh projects"]').click()`);
  for (let i = 0; i < 50 && projectReads === priorProjectReads; i++) await delay(100);
  if (projectReads === priorProjectReads) throw new Error('Profile refresh did not reload projects');
  await evaluate(`document.querySelector('[aria-label="Edit profile"]').click()`);
  await waitFor(`!!document.querySelector('.profile-password-section summary')`, 'profile password section');
  await checkPanelSurface('.profile-modal-card', '.auth-modal-header', 'Account');
  const accountButtonsAligned = await evaluate(`(() => {
    const refresh = document.querySelector('[aria-label="Refresh profile"]');
    const close = document.querySelector('[aria-label="Close account panel"]');
    const a = refresh.getBoundingClientRect(), b = close.getBoundingClientRect();
    return a.right <= b.left && Math.abs(a.top - b.top) < 1 && parseFloat(getComputedStyle(close).width) >= ${desktop ? 40 : 44};
  })()`);
  if (!accountButtonsAligned) throw new Error('Account header controls are not aligned or tappable');
  await waitFor(`!!document.querySelector('input[placeholder="How should your name appear?"]:not(:disabled)') && !!document.querySelector('[aria-label="Refresh profile"]:not(:disabled)')`, 'profile ready to refresh');
  const priorProfileReads = profileReads;
  await evaluate(`document.querySelector('[aria-label="Refresh profile"]').click()`);
  for (let i = 0; i < 150 && profileReads === priorProfileReads; i++) await delay(100);
  if (profileReads === priorProfileReads) throw new Error('Account refresh did not reload the profile');
  await waitFor(`!!document.querySelector('input[placeholder="How should your name appear?"]:not(:disabled)')`, 'refreshed profile');
  await evaluate(`document.querySelector('.profile-password-section summary').click()`);
  const successfulUpdates = updates.length;
  passwordUpdateError = { code: 'weak_password', status: 422 };
  await fill('New password', 'student-a-new-password'); await fill('Confirm new password', 'student-a-new-password'); await clickText('Update password');
  await waitFor(`document.body.innerText.includes('does not meet the account password requirements')`, 'rejected password message');
  if (updates.length !== successfulUpdates || await evaluate(`document.body.innerText.includes('Your password has been updated')`)) throw new Error('Rejected password was reported as successful');
  passwordUpdateError = { code: 'reauthentication_needed', status: 400 };
  await clickText('Update password');
  await waitFor(`document.body.innerText.includes('Your session needs verification')`, 'reauthentication message');
  if (updates.length !== successfulUpdates || await evaluate(`document.body.innerText.includes('Your password has been updated')`)) throw new Error('Reauthentication was reported as a successful password update');
  await clickText('Send recovery link');
  await waitFor(`document.body.innerText.includes('If an account exists for this email')`, 'profile recovery confirmation');
  if (recoverCount !== 2) throw new Error('Expected recovery request to the local mock endpoint');
  passwordUpdateError = null;
  await fill('New password', 'student-a-new-password'); await fill('Confirm new password', 'student-a-new-password'); await clickText('Update password');
  await waitFor(`document.body.innerText.includes('Your password has been updated')`, 'profile password success');
  if (!updates.some(x => x.id === 'student-a' && x.password === 'student-a-new-password')) throw new Error('Profile update targeted the wrong mock account');
  console.log('PASS: signed-in profile password form and account-bound update');
  await delay(800);
  const switched = JSON.stringify({ access_token: tokenB, refresh_token: 'mock-refresh-b', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: users['student-b'] });
  const switchAccount = session => evaluate(`(() => { const s = ${JSON.stringify(session)}; localStorage.setItem('sb-127-auth-token', s); const channel = new BroadcastChannel('sb-127-auth-token'); channel.postMessage({ event: 'SIGNED_IN', session: JSON.parse(s) }); setTimeout(() => channel.close(), 100); })()`);
  await evaluate(`document.querySelector('[aria-label="Close account panel"]').click()`);
  mockSavedProject = { id: '22222222-2222-4222-8222-222222222222', user_id: 'student-a', title: 'Mock analytics project',
    description: '', status: 'draft', thumbnail_url: null, project_data: JSON.parse(draftA),
    created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z' };
  await evaluate(`document.querySelector('[aria-label="Profile"]').click()`);
  await waitFor(`!!document.querySelector('[aria-label="View analytics"]')`, 'mock analytics control');
  const openAnalytics = async () => {
    await evaluate(`(() => { const b = document.querySelector('[aria-label="View analytics"]'); b.focus(); b.click(); })()`);
    await waitFor(`!!document.querySelector('[aria-label="Refresh analytics"]:not(:disabled)') &&
      [...document.querySelectorAll('.analytics-dashboard h3')].some(h => h.textContent === 'Reflection Participation') &&
      [...document.querySelectorAll('.analytics-ranked-list li')].some(li => li.textContent === 'Submissions1')`, 'analytics participation summary');
    if (await evaluate(`/A sample reflection|View reflections/.test(document.body.textContent) || !!document.querySelector('.analytics-reflection-modal')`)) {
      throw new Error('Private reflection content or controls found on dashboard');
    }
  };
  await openAnalytics();
  await checkPanelSurface('.analytics-dashboard', '.analytics-dashboard-header', 'Analytics');
  const analyticsButtonsAligned = await evaluate(`(() => {
    const refresh = document.querySelector('[aria-label="Refresh analytics"]');
    const close = document.querySelector('[aria-label="Close analytics"]');
    const a = refresh.getBoundingClientRect(), b = close.getBoundingClientRect();
    return a.right <= b.left && Math.abs(a.top - b.top) < 1 && parseFloat(getComputedStyle(close).width) >= ${desktop ? 40 : 44};
  })()`);
  if (!analyticsButtonsAligned) throw new Error('Analytics header controls are not aligned or tappable');
  const priorAnalyticsReads = analyticsReads;
  await evaluate(`document.querySelector('[aria-label="Refresh analytics"]').click()`);
  for (let i = 0; i < 50 && analyticsReads === priorAnalyticsReads; i++) await delay(100);
  if (analyticsReads === priorAnalyticsReads) throw new Error('Analytics refresh did not reload events');
  await waitFor(`!!document.querySelector('[aria-label="Refresh analytics"]:not(:disabled)')`, 'analytics refreshed');
  await evaluate(`document.querySelector('[aria-label="Refresh analytics"]').focus()`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await waitFor(`!document.querySelector('[aria-label="Close analytics"]')`, 'nested analytics close');
  if (!(await evaluate(`!!document.querySelector('[aria-label="Close profile panel"]') && document.activeElement.matches('[aria-label="View analytics"]')`))) {
    throw new Error('Nested Escape closed profile or failed to restore focus');
  }
  await openAnalytics();
  await evaluate(`document.querySelector('[aria-label="Close analytics"]').click()`);
  await waitFor(`!document.querySelector('[aria-label="Close analytics"]')`, 'analytics close');
  mockSavedProject = null;
  console.log('PASS: analytics refresh, nested Escape, and focus restoration');
  await waitFor(`!!document.querySelector('[aria-label="Generate 360 image"]')`, 'profile generation control');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/generate-360-scene', requestStage: 'Request' }] });
  await evaluate(`document.querySelector('[aria-label="Generate 360 image"]').click()`);
  await evaluate(`(() => { const e = document.querySelector('input[placeholder="Describe a 360 learning environment"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, 'synthetic scene'); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await clickText('Create Draft');
  for (let i = 0; i < 100 && !pausedGeneration; i++) await delay(100);
  if (!pausedGeneration) throw new Error('Mock generation request did not start');
  await switchAccount(switched);
  await waitFor(`document.querySelector('input[placeholder="My XR Project"]')?.value === 'Private Draft B'`, 'switch during generation');
  await send('Fetch.fulfillRequest', { requestId: pausedGeneration, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify({ imageDataUrl: 'data:image/png;base64,c3ludGhldGlj' })).toString('base64') });
  await send('Fetch.disable'); await delay(500);
  if (projectInsertCount !== 0) throw new Error('Stale generation created a project for a switched account');
  await switchAccount(saved);
  await waitFor(`document.querySelector('input[placeholder="My XR Project"]')?.value === 'Private Draft A'`, 'restore account A for upload');
  await evaluate(`document.querySelector('[aria-label="Profile"]').click()`);
  await waitFor(`!!document.querySelector('.profile-new-project-shell input[type=file]')`, 'profile upload input');
  holdProjectResponse = true;
  await evaluate(`(() => { const input = document.querySelector('.profile-new-project-shell input[type=file]'); const transfer = new DataTransfer(); transfer.items.add(new File([new Uint8Array([1,2,3,4])], 'late-upload.png', { type: 'image/png' })); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  for (let i = 0; i < 100 && !releaseProjectResponse; i++) await delay(100);
  if (!releaseProjectResponse) throw new Error('Mock project save did not start');
  if (storedProjectContainsInlineImage) throw new Error('Cloud project insert included an inline image');
  await switchAccount(switched);
  await waitFor(`document.querySelector('input[placeholder="My XR Project"]')?.value === 'Private Draft B'`, 'switch during upload save');
  releaseProjectResponse(); await delay(700);
  if (!(await evaluate(`document.querySelector('input[placeholder="My XR Project"]')?.value === 'Private Draft B'`))) throw new Error('A stale upload save replaced account B project');
  console.log('PASS: stale generation and upload/save responses are discarded after switching accounts');
  await switchAccount(saved);
  await waitFor(`document.querySelector('input[placeholder="My XR Project"]')?.value === 'Private Draft A'`, 'restore account A before final switch');
  await evaluate(`(() => { localStorage.setItem('xr-editor.local-draft.v1', 'keep-existing-draft'); const s = ${JSON.stringify(switched)}; localStorage.setItem('sb-127-auth-token', s); const channel = new BroadcastChannel('sb-127-auth-token'); channel.postMessage({ event: 'SIGNED_IN', session: JSON.parse(s) }); setTimeout(() => channel.close(), 100); })()`);
  await waitFor(`!document.querySelector('.profile-password-section') && document.querySelector('input[placeholder="My XR Project"]')?.value === 'Private Draft B'`, 'account-switch reset');
  await waitFor(`document.querySelector('input[placeholder="My XR Project"]')?.value === 'Private Draft B'`, 'account B draft restore');
  await delay(800);
  if (!(await evaluate(`localStorage.getItem('xr-editor.local-draft.v1') === 'keep-existing-draft'`))) throw new Error('Account switch overwrote the existing local draft');
  if (!(await evaluate(`JSON.parse(localStorage.getItem('xr-editor.local-draft.v2:user:student-a:project:draft-a') || '{}').name === 'Private Draft A'`))) throw new Error('Account A draft changed during account switch');
  await send('Page.reload');
  await waitFor(`document.querySelector('input[placeholder="My XR Project"]')?.value === 'Private Draft B'`, 'account B draft after refresh');
  console.log('PASS: direct account switch and refresh preserve separate account drafts');
  await evaluate(`document.querySelector('[aria-label="Profile"]').click()`);
  await waitFor(`!!document.querySelector('[aria-label="Log out"]')`, 'logout control');
  failNextLogout = true;
  await evaluate(`document.querySelector('[aria-label="Log out"]').click()`);
  await waitFor(`!!document.querySelector('.auth-inline-error')`, 'failed logout error');
  if (!(await evaluate(`document.querySelector('input[placeholder="My XR Project"]')?.value === 'Private Draft B' && !!document.querySelector('[aria-label="Log out"]')`))) {
    throw new Error('Failed logout discarded the current session or project');
  }
  await evaluate(`window.__obsoleteOnLogout = false; window.__logoutObserver = new MutationObserver(() => { if (document.querySelector('.viewer-empty-message')) window.__obsoleteOnLogout = true; }); window.__logoutObserver.observe(document.body, { childList:true, subtree:true });`);
  await evaluate(`document.querySelector('[aria-label="Log out"]').click()`);
  await waitFor(`!!document.querySelector('.welcome-screen') && !!document.querySelector('[aria-label="Sign Up"]')`, 'home after logout');
  const logoutState = await evaluate(`({ observedEmpty:window.__obsoleteOnLogout, empty:!!document.querySelector('.viewer-empty-message'), editor:!!document.querySelector('input[placeholder="My XR Project"]'), previous:document.body.innerText.includes('Private Draft B'), welcomeClass:document.querySelector('.welcome-screen')?.className, viewerClass:document.querySelector('.viewer-empty-message')?.closest('.panorama-panel')?.className })`);
  if (logoutState.observedEmpty || logoutState.empty || logoutState.editor || logoutState.previous) throw new Error(`Logout exposed an old project or the obsolete empty state: ${JSON.stringify(logoutState)}`);
  await delay(800);
  if (!(await evaluate(`localStorage.getItem('xr-editor.local-draft.v2:guest:project:draft-guest') === ${JSON.stringify(guestDraft)} && localStorage.getItem('xr-editor.local-draft.v2:guest:current') === 'draft-guest'`))) {
    throw new Error('Logout overwrote the previous guest draft');
  }
  await send('Page.reload');
  await waitFor(`!!document.querySelector('.welcome-screen')`, 'home after logout refresh');
  if (await evaluate(`!!document.querySelector('.viewer-empty-message') || document.body.innerText.includes('Private Draft B') || document.body.innerText.includes('Guest Draft')`)) throw new Error('Refresh restored a previous project over the home screen');
  if (!(await evaluate(`localStorage.getItem('xr-editor.local-draft.v2:guest:project:draft-guest') === ${JSON.stringify(guestDraft)}`))) throw new Error('Refreshing the logout home overwrote the guest draft');
  await evaluate(`document.querySelector('[aria-label="Sign Up"]').click()`);
  await waitFor(`!!document.querySelector('.auth-modal-form')`, 'login after logout');
  await clickText('Already have an account? Log In'); await fill('Email', 'student-a@example.test'); await fill('Password', 'mock-password'); await clickText('Log In');
  await waitFor(`!!document.querySelector('.welcome-screen') && !!document.querySelector('.user-profile-panel')`, 'intentional login opens the profile over home');
  if (await evaluate(`!!document.querySelector('input[placeholder="My XR Project"]')`)) throw new Error('Login automatically opened an account draft');
  await evaluate(`document.querySelector('[aria-label="Close profile panel"]').click()`);
  await waitFor(`!document.querySelector('.user-profile-panel')`, 'profile dismissal');
  await send('Page.reload');
  await waitFor(`document.querySelector('input[placeholder="My XR Project"]')?.value === 'Private Draft A'`, 'account A draft after logout');
  if (await evaluate(`!!document.querySelector('.user-profile-panel')`)) throw new Error('Restored sessions should not reopen the profile');
  if (!(await evaluate(`JSON.parse(localStorage.getItem('xr-editor.local-draft.v2:user:student-a:project:draft-a') || '{}').name === 'Private Draft A'`))) throw new Error('Guest login overwrote account A earlier draft');
  if (!(await evaluate(`localStorage.getItem('xr-editor.local-draft.v2:guest:project:draft-guest') === ${JSON.stringify(guestDraft)}`))) throw new Error('Signing in from home overwrote the guest draft');
  console.log('PASS: failed logout preserves the session; successful logout returns home without overwriting account or guest drafts');
  holdProjectResponse = false;
  failNextStorageUpload = true;
  await evaluate(`document.querySelector('[aria-label="Profile"]').click()`);
  await waitFor(`!!document.querySelector('.profile-new-project-shell input[type=file]')`, 'profile retry upload input');
  await evaluate(`(() => { const input = document.querySelector('.profile-new-project-shell input[type=file]'); const transfer = new DataTransfer(); transfer.items.add(new File([new Uint8Array([1,2,3,4])], 'retry-upload.png', { type: 'image/png' })); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(`document.querySelector('input[placeholder="My XR Project"]')?.value === 'retry-upload' && document.body.innerText.includes('Your new project is still open')`, 'failed upload retains project');
  const priorInserts = projectInsertCount;
  await waitFor(`!!document.querySelector('[aria-label="Save to Account"]:not(:disabled)')`, 'retry save control');
  await evaluate(`document.querySelector('[aria-label="Save to Account"]').click()`);
  await waitFor(`document.body.innerText.includes('Saved to Account')`, 'successful retry');
  if (projectInsertCount !== priorInserts + 1 || storedProjectContainsInlineImage) throw new Error('Retry did not save compact project metadata');
  console.log('PASS: failed upload retains the new local project and retry saves compact cloud data');

  const classroomSlug = 'udeesa-12345678-abcdef';
  const classroomPath = `student-a/cloud-class/${'a'.repeat(64)}`;
  const classroomReference = `supabase-storage://scene-revisions/${classroomPath}`;
  const classroomProject = draft('classroom-local', 'Classroom Experience');
  classroomProject.scenes[0].panoramaUrl = classroomReference;
  const classroomSnapshot = JSON.stringify({
    classroom: { id: 'classroom-id', project_id: 'cloud-class', owner_user_id: 'student-a', name: 'Period 1', share_slug: classroomSlug,
      description: null, is_active: true, created_at: '2025-01-01', updated_at: '2025-01-01' },
    project: { id: 'cloud-class', user_id: 'student-a', title: 'Classroom Experience', description: null, status: 'draft',
      project_data: classroomProject, thumbnail_url: null, created_at: '2025-01-01', updated_at: '2025-01-01' }
  });
  const slowProject = draft('slow-classroom', 'Classroom Experience');
  slowProject.scenes[0].name = 'First Scene';
  slowProject.scenes.push({ id: 'saved-opening-scene', name: 'Saved Opening Scene', mediaType: 'image',
    panoramaUrl: `http://127.0.0.1:${authPort}/slow-classroom-panorama.jpg`,
    hotspots: [{ id: 'opening-zone', type: 'info', title: 'Opening insight', body: 'Preserved insight', yaw: 0, pitch: 0 }] });
  slowProject.activeSceneId = 'saved-opening-scene';
  const slowSnapshotObject = JSON.parse(classroomSnapshot);
  slowSnapshotObject.project.project_data = slowProject;
  const slowClassroomSnapshot = JSON.stringify(slowSnapshotObject);
  let releaseClassroomProject;
  const classroomProjectGate = new Promise((resolve) => { releaseClassroomProject = resolve; });
  let classroomProjectRequested = false;
  let releaseClassroomPanorama;
  slowClassroomPanoramaGate = new Promise((resolve) => { releaseClassroomPanorama = resolve; });
  classroomMock = async (url, body) => {
    if (body.slug !== classroomSlug || !url.includes('/api/classroom-project')) return { status: 404, body: { error: 'Unavailable' } };
    classroomProjectRequested = true;
    await classroomProjectGate;
    return { status: 200, body: { chunk: slowClassroomSnapshot, nextOffset: null, version: 'a'.repeat(64) } };
  };
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/classroom-*', requestStage: 'Request' }] });
  await evaluate(`localStorage.removeItem('sb-127-auth-token')`);
  const observer = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    window.__classroomPlaceholderSeen = false;
    new MutationObserver(() => {
      const text = document.body?.innerText || '';
      if (text.includes('Select or generate a scene') || text.includes('Start by describing a learning environment') || text.includes('Blank Tour') || text.includes('Scene 1')) {
        window.__classroomPlaceholderSeen = true;
      }
    }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
  })()` });
  await navigate(`${origin}/classroom/${classroomSlug}`);
  await waitFor(`document.body.innerText.trim() === 'Loading classroom…'`, 'classroom request status');
  for (let i = 0; i < 100 && !classroomProjectRequested; i++) await delay(100);
  if (!classroomProjectRequested) throw new Error('Slow classroom request did not start');
  await delay(300);
  if (!(await evaluate(`document.body.innerText.trim() === 'Loading classroom…'`))) throw new Error('Classroom request status disappeared before the request completed');
  releaseClassroomProject();
  for (let i = 0; i < 100 && !slowClassroomPanoramaRequests; i++) await delay(100);
  if (!slowClassroomPanoramaRequests) throw new Error('Slow opening panorama request did not start');
  await delay(300);
  if (!(await evaluate(`document.body.innerText.trim() === 'Loading classroom…'`))) throw new Error('Classroom status disappeared before the opening panorama loaded');
  releaseClassroomPanorama();
  await waitFor(`document.body.innerText.includes('Saved Opening Scene') && !document.querySelector('.classroom-route-status')`, 'saved opening scene');
  await waitFor(`!!document.querySelector('[data-hotspot-id="opening-zone"]')`, 'saved opening insight zone');
  if (await evaluate(`window.__classroomPlaceholderSeen`)) throw new Error('Classroom showed an editor placeholder during initial loading');
  await waitFor(`!document.querySelector('.particle-scene-transition') && !!document.querySelector('.pnlm-render-container canvas')`, 'classroom viewer ready');
  await evaluate(`window.__classroomCanvas = document.querySelector('.pnlm-render-container canvas'); document.querySelector('[data-hotspot-id="opening-zone"]').click()`);
  await waitFor(`!!document.querySelector('[aria-label="Info hotspot details"]')`, 'classroom insight dialog');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await waitFor(`!document.querySelector('[aria-label="Info hotspot details"]')`, 'classroom insight close');
  if (!(await evaluate(`window.__classroomCanvas === document.querySelector('.pnlm-render-container canvas')`))) throw new Error('Closing an insight reinitialized the classroom panorama');
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: observer.identifier });
  console.log('PASS: slow classroom project and panorama show only loading status and preserve the saved opening scene and insight zone');

  slowClassroomPanoramaGate = null;
  const brokenSnapshotObject = JSON.parse(slowClassroomSnapshot);
  brokenSnapshotObject.project.project_data.scenes[1].panoramaUrl = `http://127.0.0.1:${authPort}/missing-classroom-panorama.jpg`;
  const brokenClassroomSnapshot = JSON.stringify(brokenSnapshotObject);
  classroomMock = (url, body) => body.slug === classroomSlug && url.includes('/api/classroom-project')
    ? { status: 200, body: { chunk: brokenClassroomSnapshot, nextOffset: null, version: 'a'.repeat(64) } }
    : { status: 404, body: { error: 'Unavailable' } };
  await navigate(`${origin}/classroom/${classroomSlug}`);
  await waitFor(`!document.querySelector('.classroom-route-status') && !!document.querySelector('.pnlm-error-msg')?.textContent.trim()`, 'classroom panorama error');
  console.log('PASS: a failed classroom panorama releases the loading status and retains the viewer error');

  const malformedSnapshotObject = JSON.parse(slowClassroomSnapshot);
  malformedSnapshotObject.project.project_data.scenes[1].panoramaUrl = 'http://[';
  const malformedClassroomSnapshot = JSON.stringify(malformedSnapshotObject);
  classroomMock = (url, body) => body.slug === classroomSlug && url.includes('/api/classroom-project')
    ? { status: 200, body: { chunk: malformedClassroomSnapshot, nextOffset: null, version: 'a'.repeat(64) } }
    : { status: 404, body: { error: 'Unavailable' } };
  await navigate(`${origin}/classroom/${classroomSlug}`);
  await waitFor(`!document.querySelector('.classroom-route-status') && !!document.querySelector('.pnlm-error-msg')?.textContent.trim()`, 'malformed classroom panorama error');
  console.log('PASS: a synchronous malformed-panorama error does not leave classroom loading stuck');

  let classroomActive = true; let signedMediaRequests = 0;
  classroomMock = (url, body) => {
    if (!classroomActive || body.slug !== classroomSlug) return { status: 404, body: { error: 'Unavailable' } };
    if (url.includes('/api/classroom-project')) return { status: 200, body: { chunk: classroomSnapshot, nextOffset: null, version: 'a'.repeat(64) } };
    if (body.reference !== classroomReference) return { status: 404, body: { error: 'Unavailable' } };
    signedMediaRequests++;
    return { status: 200, body: { signedUrl: `http://127.0.0.1:${authPort}/storage/v1/object/sign/scene-revisions/${classroomPath}?token=synthetic` } };
  };
  await navigate(`${origin}/classroom/${classroomSlug}`);
  await waitFor(`document.body.innerText.includes('Classroom Experience')`, 'guest classroom project');
  await waitFor(`!!document.querySelector('.presentation-title')`, 'classroom present mode');
  await waitFor(`!!document.querySelector('[aria-label="Sign Up"]')`, 'guest classroom header');
  await waitFor(`!!document.querySelector('.pnlm-render-container canvas')`, 'classroom panorama renderer');
  if (!signedMediaRequests || await evaluate(`!!document.querySelector('input[placeholder="My XR Project"]')`)) throw new Error('Guest classroom did not load view-only media');
  await send('Page.reload');
  await waitFor(`document.body.innerText.includes('Classroom Experience')`, 'classroom refresh');
  if (signedMediaRequests < 2) throw new Error('Fresh classroom load did not reauthorize media');
  await switchAccount(saved);
  await waitFor(`!!document.querySelector('[aria-label="Profile"]')`, 'signed-in classroom viewer');
  await evaluate(`document.querySelector('[aria-label="Profile"]').click()`);
  await waitFor(`!!document.querySelector('[aria-label="Log out"]')`, 'classroom logout control');
  await evaluate(`document.querySelector('[aria-label="Log out"]').click()`);
  await waitFor(`!!document.querySelector('[aria-label="Sign Up"]') && document.body.innerText.includes('Classroom Experience')`, 'classroom after logout');
  if (await evaluate(`location.pathname !== '/classroom/${classroomSlug}' || !!document.querySelector('.welcome-screen') || !!document.querySelector('input[placeholder="My XR Project"]')`)) {
    throw new Error('Logout disrupted the public classroom route');
  }
  await navigate(`${origin}/classroom/invalid-classroom`);
  await waitFor(`document.body.innerText.includes('This classroom link is unavailable.')`, 'invalid classroom');
  if (await evaluate(`document.body.innerText.includes('Select or generate a scene') || document.body.innerText.includes('Blank Tour')`)) throw new Error('Unavailable classroom showed editor placeholders');
  classroomActive = false;
  const beforeDisabled = signedMediaRequests;
  await navigate(`${origin}/classroom/${classroomSlug}`);
  await waitFor(`document.body.innerText.includes('This classroom link is unavailable.')`, 'disabled classroom');
  if (signedMediaRequests !== beforeDisabled) throw new Error('Disabled classroom issued a new media authorization');
  await send('Fetch.disable');
  console.log('PASS: fresh guest classroom loads view-only signed media; invalid and disabled links fail closed');

  const authorDraft = draft('author-draft', 'Author Project');
  authorDraft.scenes.push({ id: 'author-empty', name: 'Empty Scene', mediaType: 'image', panoramaUrl: '', hotspots: [] });
  await evaluate(`localStorage.clear(); localStorage.setItem('sb-127-auth-token', ${JSON.stringify(saved)}); localStorage.setItem('xr-editor.local-draft.v2:user:student-a:current', 'author-draft'); localStorage.setItem('xr-editor.local-draft.v2:user:student-a:project:author-draft', ${JSON.stringify(JSON.stringify(authorDraft))})`);
  await navigate(origin);
  await waitFor(`document.querySelector('input[placeholder="My XR Project"]')?.value === 'Author Project'`, 'author project');
  await waitFor(`!!document.querySelector('.pnlm-render-container canvas') && !!document.querySelector('[aria-label="Close selected details"]')`, 'author panorama and drawer');
  await evaluate(`window.__authorCanvas = document.querySelector('.pnlm-render-container canvas'); document.querySelector('[aria-label="Close selected details"]').click()`);
  await waitFor(`!document.querySelector('.context-panel-stack')`, 'author drawer close');
  if (!(await evaluate(`window.__authorCanvas === document.querySelector('.pnlm-render-container canvas')`))) throw new Error('Closing the editor drawer reinitialized the panorama');
  await evaluate(`[...document.querySelectorAll('.edit-rail-button')].find((button) => button.textContent.includes('Scenes')).click()`);
  await waitFor(`[...document.querySelectorAll('.scene-select')].some((button) => button.textContent.includes('Empty Scene'))`, 'empty scene selection');
  await evaluate(`[...document.querySelectorAll('.scene-select')].find((button) => button.textContent.includes('Empty Scene')).click()`);
  await waitFor(`document.querySelector('.viewer-empty-message')?.textContent === 'Select or generate a scene'`, 'author empty-scene instructions');
  if (!(await evaluate(`document.querySelector('.viewer-empty-subtext')?.textContent.includes('Start by describing a learning environment')`))) throw new Error('Author empty-scene supporting text changed');
  console.log('PASS: authoring an empty scene still shows the existing instructions');

  await evaluate(`localStorage.removeItem('xr-editor.local-draft.v2:user:student-b:current'); localStorage.removeItem('xr-editor.local-draft.v2:user:student-b:project:draft-b')`);
  await switchAccount(switched);
  await waitFor(`!!document.querySelector('#creation-onboarding-prompt') && !!document.querySelector('[aria-label="Profile"]')`, 'signed-in welcome');
  await evaluate(`(() => { const e = document.querySelector('#creation-onboarding-prompt'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(e, 'private creator prompt'); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await evaluate(`document.querySelector('[aria-label="Profile"]').click()`);
  await waitFor(`!!document.querySelector('[aria-label="Log out"]')`, 'welcome logout control');
  await evaluate(`document.querySelector('[aria-label="Log out"]').click()`);
  await waitFor(`!!document.querySelector('[aria-label="Sign Up"]') && !!document.querySelector('#creation-onboarding-prompt')`, 'guest welcome after logout');
  if (await evaluate(`document.querySelector('#creation-onboarding-prompt').value || document.body.innerText.includes('private creator prompt')`)) {
    throw new Error('A previous account prompt remained visible after logout');
  }
  console.log('PASS: profile controls refresh and logout clears a signed-in welcome prompt');
}

try {
  await runChecks();
} finally {
  socket?.close(); chrome?.kill('SIGTERM');
  if (vite.pid) { try { process.kill(-vite.pid, 'SIGTERM'); } catch {} }
  fakeAuth.close();
}
