import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { checkExplore } from './exploreChecks.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const chromePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const image = await sharp({ create: { width: 8, height: 4, channels: 3, background: '#6382a6' } }).png().toBuffer();
const imageDataUrl = `data:image/png;base64,${image.toString('base64')}`;
const testUser = { id: 'welcome-test-user', email: 'creator@example.test', aud: 'authenticated', role: 'authenticated',
  app_metadata: {}, user_metadata: {}, created_at: '2025-01-01T00:00:00Z' };
const testToken = `${Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: testUser.id, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.c2lnbmF0dXJl`;
let publishedReads = 0;
const fakeSupabase = createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', '*');
  response.setHeader('Content-Type', 'application/json');
  if (request.method === 'OPTIONS') { response.statusCode = 204; response.end(); return; }
  if (request.url?.startsWith('/auth/v1/token') && request.method === 'POST') {
    response.end(JSON.stringify({ access_token: testToken, refresh_token: 'mock-refresh', token_type: 'bearer', expires_in: 3600, user: testUser })); return;
  }
  if (request.url?.startsWith('/auth/v1/user')) { response.end(JSON.stringify(testUser)); return; }
  if (request.url?.startsWith('/rest/v1/profiles')) {
    response.end(JSON.stringify([{ id: 'welcome-profile', user_id: testUser.id, email: testUser.email, display_name: 'Test Creator',
      organization: null, avatar_url: null, bio: null, profile_type: 'individual', role: 'creator',
      created_at: testUser.created_at, updated_at: testUser.created_at }])); return;
  }
  if (request.url?.startsWith('/rest/v1/')) { if (request.url.startsWith('/rest/v1/projects')) publishedReads++; response.end('[]'); return; }
  response.statusCode = 404;
  response.end('{}');
});
await new Promise((resolve) => fakeSupabase.listen(0, '127.0.0.1', resolve));
const authPort = fakeSupabase.address().port;
const portProbe = createNetServer();
await new Promise((resolve) => portProbe.listen(0, '127.0.0.1', resolve));
const vitePort = portProbe.address().port;
await new Promise((resolve) => portProbe.close(resolve));
const vite = spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'], {
  cwd: root,
  env: { ...process.env, VITE_SUPABASE_URL: `http://127.0.0.1:${authPort}`, VITE_SUPABASE_ANON_KEY: 'mock-browser-anon' },
  stdio: 'ignore',
  detached: true
});

let chrome;
let socket;
async function runChecks() {
  const origin = `http://127.0.0.1:${vitePort}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(origin)).ok) break; } catch { /* Wait for Vite. */ }
    await delay(100);
    if (i === 99) throw new Error('Local Vite server did not start');
  }
  const debugProbe = createNetServer();
  await new Promise((resolve) => debugProbe.listen(0, '127.0.0.1', resolve));
  const debugPort = debugProbe.address().port;
  await new Promise((resolve) => debugProbe.close(resolve));
  chrome = spawn(chromePath, ['--headless=new', '--no-first-run', '--disable-extensions', '--use-gl=angle',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=/private/tmp/xr-welcome-browser-${Date.now()}`, 'about:blank'], { stdio: 'ignore' });
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((item) => item.type === 'page'); } catch { /* Wait for Chrome. */ }
    if (!page) await delay(100);
  }
  if (!page) throw new Error('Chrome did not start');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  const consoleErrors = [];
  const generationRequests = [];
  let generationFailure = true;
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') consoleErrors.push('Browser runtime exception');
    if (message.method === 'Fetch.requestPaused') {
      const request = message.params.request;
      generationRequests.push(JSON.parse(request.postData || '{}'));
      const status = generationFailure ? 429 : 200;
      const body = generationFailure ? { error: 'Mock generation limit reached.' } : { imageDataUrl, imageModel: 'mock-model' };
      void send('Fetch.fulfillRequest', { requestId: message.params.requestId, responseCode: status,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify(body)).toString('base64') });
      return;
    }
    if (message.id && pending.has(message.id)) {
      const request = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message)); else request.resolve(message.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(`Browser evaluation failed: ${result.exceptionDetails.text}`);
    return result.result.value;
  };
  const waitFor = async (expression, label) => {
    for (let i = 0; i < 180; i++) {
      try { if (await evaluate(expression)) return; } catch { /* The page can navigate while polling. */ }
      await delay(100);
    }
    throw new Error(`Timed out waiting for ${label}`);
  };
  const navigate = async (suffix = '/?fresh=1') => {
    await send('Page.navigate', { url: `${origin}${suffix}` });
    await waitFor('document.readyState === "complete"', 'page load');
  };
  const viewport = async (width, height, mobile = false) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await delay(300);
    if (!(await evaluate('document.documentElement.scrollWidth <= innerWidth'))) throw new Error(`Horizontal overflow at ${width}px`);
  };
  const fillPrompt = (value) => evaluate(`(() => {
    const element = document.querySelector('#creation-onboarding-prompt');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(element, ${JSON.stringify(value)});
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.focus();
  })()`);
  const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const press = async (key, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode });
    }
  };
  // A canvas resize and ResizeObserver's first delivery both repaint a paused
  // sphere. Cross a layout/paint boundary before sampling the raw draw count.
  const settleSphere = async () => {
    await evaluate(`document.fonts.ready.then(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))`);
    await waitFor(`(() => {
      const canvas = document.querySelector('.particle-sphere-canvas');
      const ratio = Math.min(devicePixelRatio, 1.5);
      return !document.hidden && canvas.width === Math.round(canvas.clientWidth * ratio) &&
        canvas.height === Math.round(canvas.clientHeight * ratio);
    })()`, 'visible sphere at its current layout size');
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    if (location.search.includes('fresh=1')) localStorage.clear();
    window.__sphereFrames = 0;
    window.__sphereAnimationDraws = 0;
    window.__duplicateSphereDraws = 0;
    let currentFrame = null;
    let previousFrame = null;
    const schedule = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => schedule(now => {
      currentFrame = now;
      try { callback(now); } finally { currentFrame = null; }
    });
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function(...args) {
      if (this.canvas.classList.contains('particle-sphere-canvas')) {
        window.__sphereFrames++;
        if (currentFrame !== null) {
          window.__sphereAnimationDraws++;
          if (previousFrame === currentFrame) window.__duplicateSphereDraws++;
          previousFrame = currentFrame;
        }
      }
      return clear.apply(this, args);
    };
  })()` });
  const runExplore = async () => {
    await checkExplore({ send, navigate, waitFor, click, evaluate });
    if (consoleErrors.length) throw new Error('Unexpected browser runtime exception');
  };
  if (process.argv.includes('--explore-only')) return runExplore();
  await viewport(1440, 900);
  await navigate();
  await waitFor(`!!document.querySelector('.welcome-screen .particle-sphere-canvas')`, 'welcome screen');
  await waitFor(`window.__sphereFrames > 2`, 'particle animation');
  await waitFor('window.__sphereAnimationDraws >= 3', 'continuous idle animation');
  if (!(await evaluate(`document.querySelector('.welcome-brand-logo')?.getAttribute('src') === '/branding/udeesa-logo.png'`))) throw new Error('Existing logo was not used');
  if (!(await evaluate(`document.querySelector('.welcome-description')?.textContent.includes('Generate spatial learning environments')`))) throw new Error('Welcome copy is missing');
  if (!(await evaluate(`document.querySelector('[aria-label="Generate"]').disabled`))) throw new Error('Empty prompt should not submit');
  const desktop = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('/private/tmp/xr-welcome-desktop.png', Buffer.from(desktop.data, 'base64'));
  await viewport(1280, 800);
  await viewport(1024, 768);
  await viewport(768, 1024, true);
  await viewport(390, 844, true);
  if (!(await evaluate(`document.querySelector('[aria-label="Upload a 360 image"]').getBoundingClientRect().width >= 40`))) throw new Error('Mobile action is too small');
  const mobile = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('/private/tmp/xr-welcome-mobile.png', Buffer.from(mobile.data, 'base64'));
  await viewport(375, 667, true);
  await click('.welcome-accessibility summary');
  if (!(await evaluate(`(() => {
    const menu = document.querySelector('.welcome-accessibility');
    menu.scrollIntoView({ block: 'end' });
    const b = menu.querySelector('.motion-preference').getBoundingClientRect();
    return b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight &&
      menu.querySelector('summary').offsetHeight >= 44 && !menu.querySelector('input').checked;
  })()`))) throw new Error('Mobile motion preference does not fit the welcome screen');
  await click('.welcome-accessibility summary');
  await click('[aria-label="Explore"]');
  await waitFor(`!!document.querySelector('.explore-panel-header')`, 'Explore panel');
  await delay(350);
  const headerLayout = await evaluate(`(() => {
    const title = document.querySelector('.explore-panel-header h2'); title.textContent = 'A very long published experiences heading for layout verification';
    const refreshButton = document.querySelector('[aria-label="Refresh published experiences"]');
    const closeButton = document.querySelector('[aria-label="Close Explore"]');
    const refresh = refreshButton.getBoundingClientRect();
    const close = closeButton.getBoundingClientRect();
    const heading = title.getBoundingClientRect();
    return { size: Math.min(parseFloat(getComputedStyle(refreshButton).width), parseFloat(getComputedStyle(refreshButton).height), parseFloat(getComputedStyle(closeButton).width), parseFloat(getComputedStyle(closeButton).height)), ordered: refresh.right <= close.left, separated: heading.right <= refresh.left, inside: close.right <= innerWidth };
  })()`);
  if (headerLayout.size < 44 || !headerLayout.ordered || !headerLayout.separated || !headerLayout.inside) throw new Error(`Explore header controls do not fit mobile layout: ${JSON.stringify(headerLayout)}`);
  if (!(await evaluate(`document.querySelector('.explore-panel-header .panel-header-actions').childElementCount === 2 &&
    !document.querySelector('.welcome-motion-toggle, .preview-motion, button[aria-label^="Pause"], button[aria-label^="Resume"]')`))) {
    throw new Error('Unexpected extra motion controls in Welcome or Explore');
  }
  const exploreBefore = await evaluate(`(() => { const header = document.querySelector('.explore-panel-header'), scroll = document.querySelector('.explore-panel-scroll'), style = getComputedStyle(header); return { top: header.getBoundingClientRect().top, separate: header.getBoundingClientRect().bottom <= scroll.getBoundingClientRect().top + 1, transparent: style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.backgroundImage === 'none' }; })()`);
  if (!exploreBefore.separate || !exploreBefore.transparent) throw new Error('Explore header is not transparent and separate from scrolling');
  await evaluate(`document.querySelector('.explore-panel-scroll').scrollTop = 500`);
  if (!(await evaluate(`(() => { const scroll = document.querySelector('.explore-panel-scroll'), header = document.querySelector('.explore-panel-header').getBoundingClientRect(); return scroll.scrollTop > 0 && Math.abs(header.top - ${exploreBefore.top}) < 1 && header.bottom <= scroll.getBoundingClientRect().top + 1; })()`))) {
    throw new Error('Explore content did not scroll independently of its header');
  }
  const readsBeforeRefresh = publishedReads;
  await click('[aria-label="Refresh published experiences"]');
  for (let i = 0; i < 100 && publishedReads <= readsBeforeRefresh; i++) await delay(100);
  if (publishedReads <= readsBeforeRefresh) throw new Error('Explore refresh did not reload published projects');
  await click('[aria-label="Close Explore"]');
  await waitFor(`!document.querySelector('.explore-panel-backdrop')`, 'Explore close animation');
  console.log('PASS: first-time desktop, tablet, and mobile welcome layouts');

  await viewport(1440, 900);
  await evaluate(`document.querySelector('.welcome-accessibility summary').focus()`);
  await press(' ', 32);
  await waitFor(`!!document.querySelector('.welcome-accessibility[open]')`, 'keyboard access to motion preference');
  await press('Tab', 9);
  if (!(await evaluate(`document.activeElement.matches('.welcome-accessibility input[type=checkbox]:focus-visible')`))) throw new Error('Tab did not reach the motion preference');
  await press(' ', 32);
  await waitFor(`document.activeElement.checked && localStorage.getItem('udeesa.preview-motion-paused') === 'true'`, 'saved guest preference');
  await press('Escape', 27);
  if (!(await evaluate(`document.activeElement.matches('.welcome-accessibility:not([open]) summary')`))) throw new Error('Escape did not return focus to Accessibility');
  await navigate('/?restored=1');
  await waitFor(`location.search === '?restored=1' && !!document.querySelector('.welcome-accessibility input:checked:enabled')`, 'restored guest preference');
  await delay(600);
  await settleSphere();
  if (await evaluate('window.__sphereAnimationDraws !== 0')) throw new Error('Restored preference started an animation loop');
  const pausedFrames = await evaluate('window.__sphereFrames');
  await delay(500);
  const laterPausedFrames = await evaluate('window.__sphereFrames');
  if (laterPausedFrames !== pausedFrames) throw new Error(`Paused sphere kept animating (${pausedFrames} -> ${laterPausedFrames})`);
  console.log(`Paused sphere: ${pausedFrames} -> ${laterPausedFrames} draws over 500ms`);
  await fillPrompt('a coral reef ecosystem');
  await evaluate(`window.__originalSphere = document.querySelector('.particle-sphere-canvas'); true`);
  await fillPrompt('a coral reef ecosystem for middle school');
  if (!(await evaluate(`document.activeElement.id === 'creation-onboarding-prompt' && window.__originalSphere === document.querySelector('.particle-sphere-canvas')`))) throw new Error('Typing lost focus or restarted the sphere');
  await evaluate(`window.__sphereBefore = document.querySelector('.particle-sphere-canvas').toDataURL()`);
  const point = await evaluate(`(() => { const r = document.querySelector('.particle-sphere-canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x + 30, y: point.y });
  if (!(await evaluate(`document.querySelector('.particle-sphere-canvas').toDataURL() !== window.__sphereBefore`))) throw new Error('Hover did not affect the sphere');
  await evaluate(`window.__sphereBefore = document.querySelector('.particle-sphere-canvas').toDataURL()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
  if (!(await evaluate(`document.querySelector('.particle-sphere-canvas').toDataURL() !== window.__sphereBefore`))) throw new Error('Click ripple did not affect the sphere');
  await evaluate(`window.__sphereBefore = document.querySelector('.particle-sphere-canvas').toDataURL()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x + 55, y: point.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x + 55, y: point.y, button: 'left', clickCount: 1 });
  if (!(await evaluate(`document.querySelector('.particle-sphere-canvas').toDataURL() !== window.__sphereBefore`))) throw new Error('Overlapping ripple did not affect the sphere');
  await evaluate(`window.__sphereBefore = document.querySelector('.particle-sphere-canvas').toDataURL()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x + 80, y: point.y + 30, button: 'left' });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x + 80, y: point.y + 30, button: 'left', clickCount: 1 });
  if (!(await evaluate(`document.querySelector('.particle-sphere-canvas').toDataURL() !== window.__sphereBefore`))) throw new Error('Dragging did not rotate the sphere');
  await evaluate(`window.__sphereBefore = document.querySelector('.particle-sphere-canvas').toDataURL(); document.querySelector('.particle-sphere-canvas').focus()`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft' });
  if (!(await evaluate(`document.querySelector('.particle-sphere-canvas').toDataURL() !== window.__sphereBefore`))) throw new Error('Keyboard rotation did not affect the sphere');
  await evaluate(`window.__sphereBefore = document.querySelector('.particle-sphere-canvas').toDataURL()`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space' });
  if (!(await evaluate(`document.querySelector('.particle-sphere-canvas').toDataURL() !== window.__sphereBefore`))) throw new Error('Keyboard pulse did not affect the sphere');
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await evaluate(`window.__sphereBefore = document.querySelector('.particle-sphere-canvas').toDataURL()`);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }] });
  await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x + 70, y: point.y + 25 }] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  if (!(await evaluate(`document.querySelector('.particle-sphere-canvas').toDataURL() !== window.__sphereBefore`))) throw new Error('Touch interaction did not affect the sphere');
  const beforeResume = await evaluate('window.__sphereAnimationDraws');
  await click('.welcome-accessibility summary');
  await click('.welcome-accessibility input');
  await click('.welcome-accessibility summary');
  await delay(300);
  if ((await evaluate('window.__sphereFrames')) <= pausedFrames) throw new Error('Sphere did not resume');
  await waitFor(`window.__sphereAnimationDraws >= ${beforeResume + 3}`, 'resumed animation frames');
  await evaluate(`Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange'))`);
  await delay(200);
  const hiddenFrames = await evaluate('window.__sphereFrames');
  await delay(300);
  if ((await evaluate('window.__sphereFrames')) !== hiddenFrames) throw new Error('Hidden tab kept animating');
  await evaluate(`delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))`);
  await waitFor(`window.__sphereFrames > ${hiddenFrames}`, 'visible tab animation');
  console.log('PASS: pause/resume, typing focus, hover, overlapping ripples, drag, keyboard, and touch');

  await evaluate(`document.querySelector('.welcome-sign-in').focus(); document.querySelector('.welcome-sign-in').click()`);
  await waitFor(`!!document.querySelector('[aria-label="Close authentication panel"]')`, 'existing sign-in modal');
  await delay(150);
  const obscuredFrames = await evaluate('window.__sphereFrames');
  await delay(300);
  if ((await evaluate('window.__sphereFrames')) !== obscuredFrames) throw new Error('Sphere continued behind auth modal');
  await click('[aria-label="Close authentication panel"]');
  await waitFor(`!document.querySelector('.auth-modal-backdrop[aria-label="Log in to Udēēsa"]')`, 'auth close animation');
  if (!(await evaluate(`document.activeElement === document.querySelector('.welcome-sign-in')`))) throw new Error('Auth close did not restore focus');
  await click('.welcome-sign-in');
  await waitFor(`!!document.querySelector('.auth-modal-backdrop:not([aria-hidden="true"]) [aria-label="Close authentication panel"]')`, 'reopened auth modal');
  await click('[aria-label="Close authentication panel"]');
  await click('.welcome-sign-in');
  await waitFor(`!!document.querySelector('.auth-modal-backdrop:not([aria-hidden="true"]) [aria-label="Close authentication panel"]')`, 'rapidly reopened auth modal');
  await delay(300);
  if (!(await evaluate(`!!document.querySelector('.auth-modal-backdrop:not([aria-hidden="true"]) [aria-label="Close authentication panel"]')`))) throw new Error('Rapid reopen was closed by a stale animation');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await waitFor(`!document.querySelector('.auth-modal-backdrop[aria-label="Log in to Udēēsa"]')`, 'Escape closes auth modal');
  await click('[aria-label="Select a location from our catalog"]');
  await waitFor(`!!document.querySelector('.scene-picker-overlay .scene-library-button')`, 'existing catalog');
  const catalogBefore = await evaluate(`(() => { const header = document.querySelector('.scene-picker-header'), body = document.querySelector('.scene-picker-card > .panel-scroll-content'), style = getComputedStyle(header); return { top: header.getBoundingClientRect().top, separate: header.getBoundingClientRect().bottom <= body.getBoundingClientRect().top + 1, transparent: style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.backgroundImage === 'none' }; })()`);
  if (!catalogBefore.separate || !catalogBefore.transparent) throw new Error('Catalog header is not transparent and separate from scrolling');
  await evaluate(`document.querySelector('.scene-picker-card > .panel-scroll-content').scrollTop = 400`);
  if (!(await evaluate(`(() => { const body = document.querySelector('.scene-picker-card > .panel-scroll-content'), header = document.querySelector('.scene-picker-header').getBoundingClientRect(); return body.scrollTop > 0 && Math.abs(header.top - ${catalogBefore.top}) < 1 && header.bottom <= body.getBoundingClientRect().top + 1; })()`))) throw new Error('Catalog content did not scroll independently of its header');
  await evaluate(`document.querySelector('.scene-picker-card > .panel-scroll-content').scrollTop = 0`);
  if (!(await evaluate(`(() => { const e = document.querySelector('.scene-library-button'); const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })()`))) throw new Error('Welcome screen blocked the catalog');
  await click('[aria-label="Close scene catalog"]');
  if (!(await evaluate(`document.querySelector('#creation-onboarding-prompt').value === 'a coral reef ecosystem for middle school'`))) throw new Error('Catalog cancellation lost the prompt');
  await evaluate(`document.querySelector('.welcome-prompt input[type=file]').dispatchEvent(new Event('change', { bubbles: true }))`);
  if (!(await evaluate(`document.querySelector('#creation-onboarding-prompt').value === 'a coral reef ecosystem for middle school'`))) throw new Error('Upload cancellation lost the prompt');
  await evaluate(`(() => { const input = document.querySelector('.welcome-prompt input[type=file]'); const files = new DataTransfer(); files.items.add(new File(['x'], 'not-image.txt', { type: 'text/plain' })); input.files = files.files; input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(`document.body.innerText.includes('Unsupported file type')`, 'upload validation');
  if (!(await evaluate(`document.querySelector('#creation-onboarding-prompt').value === 'a coral reef ecosystem for middle school'`))) throw new Error('Upload failure lost the prompt');
  console.log('PASS: existing auth and catalog flows, cancellation, and upload validation');

  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/generate-360-scene', requestStage: 'Request' }] });
  await click('[aria-label="Generate"]');
  await waitFor(`document.body.innerText.includes('Mock generation limit reached.')`, 'generation error');
  if (!(await evaluate(`document.querySelector('#creation-onboarding-prompt').value === 'a coral reef ecosystem for middle school'`))) throw new Error('Generation failure lost the prompt');
  generationFailure = false;
  await click('[aria-label="Generate"]');
  await waitFor(`!!document.querySelector('.welcome-screen-exiting')`, 'welcome fade');
  await waitFor(`!document.querySelector('.welcome-screen')`, 'welcome unmount');
  await waitFor(`document.body.innerText.includes('Sign in to edit and save this experience.')`, 'guest preview gate');
  await delay(150);
  const framesAfterUnmount = await evaluate('window.__sphereFrames');
  await delay(350);
  if ((await evaluate('window.__sphereFrames')) !== framesAfterUnmount) throw new Error('Sphere continued animating after unmount');
  if (await evaluate('window.__duplicateSphereDraws')) throw new Error('Multiple sphere draws in a single animation frame');
  if (generationRequests.length !== 2 || generationRequests.some((request) => request.prompt !== 'a coral reef ecosystem for middle school')) throw new Error('Unexpected generation request');
  await send('Fetch.disable');
  console.log('PASS: mocked generation failure/retry, guest preview, fade, and animation cleanup');

  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await navigate();
  await waitFor(`!!document.querySelector('.welcome-accessibility input:checked:disabled')`, 'device reduced motion overrides the manual choice');
  await delay(200);
  await settleSphere();
  const reducedFrames = await evaluate('window.__sphereFrames');
  await delay(300);
  const laterReducedFrames = await evaluate('window.__sphereFrames');
  if (laterReducedFrames !== reducedFrames) throw new Error('Reduced-motion sphere animated by default');
  if (await evaluate('window.__sphereAnimationDraws !== 0')) throw new Error('Reduced motion started an animation loop');
  console.log(`Reduced motion: ${reducedFrames} -> ${laterReducedFrames} draws over 300ms, zero animation draws`);
  await click('.welcome-sign-in');
  await waitFor(`!!document.querySelector('.auth-modal-backdrop:not([aria-hidden="true"])')`, 'reduced-motion auth modal');
  if (!(await evaluate(`getComputedStyle(document.querySelector('.auth-modal-backdrop')).animationName === 'none'`))) throw new Error('Reduced-motion modal still animates');
  await click('[aria-label="Close authentication panel"]');
  await waitFor(`!document.querySelector('.auth-modal-backdrop')`, 'reduced-motion modal close');
  console.log('PASS: reduced-motion preference pauses the sphere and closes panels without animation events');

  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await navigate();
  await waitFor(`!!document.querySelector('[aria-label="Select a location from our catalog"]')`, 'fresh welcome');
  await click('[aria-label="Select a location from our catalog"]');
  await waitFor(`!!document.querySelector('.scene-library-button')`, 'catalog selection');
  await click('.scene-library-button');
  await waitFor(`!document.querySelector('.welcome-screen')`, 'catalog transition');
  await waitFor(`document.body.innerText.includes('Sign in to edit and save this experience.')`, 'catalog guest preview');
  console.log('PASS: existing catalog selection opens guest preview');

  await navigate();
  await waitFor(`!!document.querySelector('.welcome-prompt input[type=file]')`, 'upload control');
  await evaluate(`(() => { const input = document.querySelector('.welcome-prompt input[type=file]'); const files = new DataTransfer(); const binary = atob(${JSON.stringify(image.toString('base64'))}); files.items.add(new File([Uint8Array.from(binary, c => c.charCodeAt(0))], 'test-360.png', { type: 'image/png' })); input.files = files.files; input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(`!document.querySelector('.welcome-screen')`, 'upload transition');
  await waitFor(`document.body.innerText.includes('Sign in to edit and save this experience.')`, 'upload guest preview');
  if (consoleErrors.length) throw new Error('Unexpected browser runtime exception');
  console.log('PASS: existing upload opens guest preview without browser runtime exceptions');

  await evaluate(`[...document.querySelectorAll('.public-view-helper-actions button')].find((button) => button.textContent.trim() === 'Login').click()`);
  await waitFor(`!!document.querySelector('.auth-modal-form')`, 'guest preview login');
  await evaluate(`(() => {
    for (const [selector, value] of [['input[type=email]', 'creator@example.test'], ['input[type=password]', 'mock-password']]) {
      const input = document.querySelector('.auth-modal-form ' + selector);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    document.querySelector('.auth-modal-form button[type=submit]').click();
  })()`);
  await waitFor(`!!document.querySelector('input[placeholder="My XR Project"]')`, 'editor after guest sign-in');
  if (await evaluate(`!!document.querySelector('.welcome-screen')`)) throw new Error('Welcome screen returned after guest sign-in');
  await waitFor(`!!document.querySelector('.pnlm-render-container canvas')`, 'uploaded panorama after guest sign-in');
  if (!(await evaluate(`Object.keys(localStorage).some((key) => key.startsWith('xr-editor.local-draft.v2:user:welcome-test-user:project:') && localStorage.getItem(key)?.includes('data:image/png;base64,'))`))) {
    throw new Error('Uploaded panorama was not preserved in the signed-in draft');
  }
  console.log('PASS: guest upload survives sign-in and enters the existing editor');

  const noCanvas = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(...args) {
      if (this.classList.contains('particle-sphere-canvas')) return null;
      return getContext.apply(this, args);
    };
  })()` });
  await navigate();
  await waitFor(`!!document.querySelector('#creation-onboarding-prompt')`, 'welcome without canvas');
  await fillPrompt('a classroom without canvas support');
  if (!(await evaluate(`!document.querySelector('[aria-label="Generate"]').disabled`))) throw new Error('Welcome controls failed without canvas support');
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: noCanvas.identifier });
  console.log('PASS: welcome controls remain usable without canvas support');

  const directionCheck = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    Math.random = () => 0.25;
    window.__idlePoints = []; window.__idlePending = false;
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    const fill = CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.clearRect = function(...args) {
      if (this.canvas.classList.contains('particle-sphere-canvas')) window.__idlePending = true;
      return clear.apply(this, args);
    };
    CanvasRenderingContext2D.prototype.fillRect = function(x, y, width, height) {
      if (this.canvas.classList.contains('particle-sphere-canvas') && window.__idlePending && width < 10) {
        window.__idlePending = false; if (window.__idlePoints.length < 12) window.__idlePoints.push(x);
      }
      return fill.call(this, x, y, width, height);
    };
  })()` });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
  await navigate();
  await waitFor(`window.__idlePoints?.length >= 8`, 'idle rotation samples');
  const idlePoints = await evaluate(`window.__idlePoints`);
  if (!(idlePoints[idlePoints.length - 1] > idlePoints[0])) throw new Error('Front-facing sphere particles did not move right during idle rotation');
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: directionCheck.identifier });
  console.log('PASS: rendered front-facing particles rotate right during idle motion');

  await runExplore();
}

try {
  await runChecks();
} finally {
  socket?.close();
  chrome?.kill('SIGTERM');
  if (vite.pid) { try { process.kill(-vite.pid, 'SIGTERM'); } catch { /* Already stopped. */ } }
  fakeSupabase.close();
}
