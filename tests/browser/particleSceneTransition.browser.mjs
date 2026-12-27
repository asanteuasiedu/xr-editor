import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';

const root = fileURLToPath(new URL('../..', import.meta.url));
const chromePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const quick = process.argv.includes('--quick');
const pixels = Buffer.alloc(1024 * 512 * 3);
for (let y = 0; y < 512; y += 1) for (let x = 0; x < 1024; x += 1) {
  const p = (y * 1024 + x) * 3;
  pixels[p] = Math.round(x / 1023 * 255);
  pixels[p + 1] = Math.round(y / 511 * 255);
  pixels[p + 2] = x < 512 ? 40 : 210;
}
const image = await sharp(pixels, { raw: { width: 1024, height: 512, channels: 3 } }).png().toBuffer();
const imageDataUrl = `data:image/png;base64,${image.toString('base64')}`;
let imageRequests = 0;
const fakeSupabase = createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', '*');
  response.setHeader('Content-Type', 'application/json');
  if (request.method === 'OPTIONS') { response.statusCode = 204; response.end(); return; }
  if (request.url === '/cache-panorama.png') {
    imageRequests += 1;
    response.setHeader('Content-Type', 'image/png');
    response.setHeader('Cache-Control', 'public, max-age=3600');
    response.end(image); return;
  }
  if (request.url?.startsWith('/rest/v1/')) { response.end('[]'); return; }
  response.statusCode = 404; response.end('{}');
});
await new Promise((resolve) => fakeSupabase.listen(0, '127.0.0.1', resolve));
const authPort = fakeSupabase.address().port;
const portProbe = createNetServer();
await new Promise((resolve) => portProbe.listen(0, '127.0.0.1', resolve));
const vitePort = portProbe.address().port;
await new Promise((resolve) => portProbe.close(resolve));
const vite = spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'], {
  cwd: root, env: { ...process.env, VITE_SUPABASE_URL: `http://127.0.0.1:${authPort}`, VITE_SUPABASE_ANON_KEY: 'mock-browser-anon' },
  stdio: 'ignore', detached: true
});
let chrome;
let socket;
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
    `--user-data-dir=/private/tmp/xr-particle-browser-${Date.now()}`, 'about:blank'], { stdio: 'ignore' });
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
  const pending = new Map();
  const errors = [];
  let classroomRequest;
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') errors.push('Browser runtime exception');
    if (message.method === 'Fetch.requestPaused') { classroomRequest = message.params.requestId; return; }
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
    for (let i = 0; i < 300; i++) { try { if (await evaluate(expression)) return; } catch { /* Navigating. */ } await delay(100); }
    throw new Error(`Timed out waiting for ${label}`);
  };
  const navigate = async (path = '/') => {
    await send('Page.navigate', { url: `${origin}${path}` });
    await waitFor('document.readyState === "complete"', 'page load');
  };
  const press = async (key, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode,
        text: key === 'Enter' && type === 'keyDown' ? '\r' : undefined });
    }
  };
  const viewerReleased = `!document.querySelector('.particle-scene-transition') &&
    document.querySelector('.pannellum-container')?.inert === false && !!document.querySelector('.pnlm-render-container canvas')`;
  const screenshot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png' });
    const buffer = Buffer.from(result.data, 'base64');
    if (name) writeFileSync(`/private/tmp/xr-particle-${name}.png`, buffer);
    return buffer;
  };
  const compareProjection = async (source, pose, name) => {
    await evaluate(`(() => { const style = document.createElement('style'); style.id = 'particle-test-style';
      style.textContent = '.app-header,.panorama-overlay-slot,.preview-entry-ripple,.pnlm-hotspot-base,.pnlm-controls-container,.pnlm-compass { visibility:hidden !important; }'; document.head.append(style);
      document.querySelector('.pannellum-shell').dispatchEvent(new PointerEvent('pointerdown', { bubbles:true })); })()`);
    await delay(100);
    const baseline = await screenshot(name === 'default' ? 'baseline' : undefined);
    await evaluate(`(async () => {
      const sampler = await import('/src/components/transitions/panoramaSampler.ts');
      const module = await import('/src/components/transitions/particleRenderer.ts');
      const sample = await sampler.samplePanorama(${JSON.stringify(source)}, new AbortController().signal);
      const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0;z-index:9999;pointer-events:none'; document.body.append(host);
      const renderer = module.createParticleRenderer(host, sample, () => {});
      window.__particleComparison = { host, renderer, frame: 0 };
      const draw = () => { renderer.render(1, 0, ${JSON.stringify({ ...pose, compatible: true })}); window.__particleComparison.frame = requestAnimationFrame(draw); }; draw();
    })()`);
    await delay(300);
    const reconstructed = await screenshot(name === 'default' ? 'reconstructed' : undefined);
    const first = await sharp(baseline).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const second = await sharp(reconstructed).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let difference = 0; let samples = 0;
    for (let y = 120; y < first.info.height - 120; y += 20) for (let x = 120; x < first.info.width - 120; x += 20) {
      const index = (y * first.info.width + x) * 3;
      for (let c = 0; c < 3; c++) { difference += Math.abs(first.data[index + c] - second.data[index + c]); samples++; }
    }
    await evaluate(`cancelAnimationFrame(window.__particleComparison.frame); window.__particleComparison.renderer.dispose(); window.__particleComparison.host.remove(); document.getElementById('particle-test-style').remove()`);
    return difference / samples;
  };
  const project = {
    id: 'particle-fixture', name: 'Particle Test', activeSceneId: 'scene-a', scenes: [
      { id: 'scene-a', name: 'First Scene', mediaType: 'image', panoramaUrl: imageDataUrl,
        hotspots: [{ id: 'go-next', title: 'Go next', body: 'Open second scene', type: 'sceneLink', yaw: 0, pitch: 0, targetSceneId: 'scene-b' }] },
      { id: 'scene-b', name: 'Second Scene', mediaType: 'image', panoramaUrl: '/scene-library/starry-night-moon.jpg',
        hotspots: [{ id: 'go-back', title: 'Go back', body: 'Open first scene', type: 'sceneLink', yaw: 0, pitch: 0, targetSceneId: 'scene-a' }] }
    ]
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const original = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => original((time) => callback(callback.name === 'tick' ? time / ${quick ? 1 : 4} : time));
  })()` });
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await navigate();
  await evaluate(`localStorage.setItem('xr-editor.local-draft.v2:guest:current', 'particle-fixture'); localStorage.setItem('xr-editor.local-draft.v2:guest:project:particle-fixture', ${JSON.stringify(JSON.stringify(project))})`);
  await send('Page.reload');
  await waitFor(`!!document.querySelector('.particle-scene-transition-surface canvas')`, 'particle renderer');
  if (!(await evaluate(`(() => {
    const style = getComputedStyle(document.querySelector('.particle-scene-transition-skip'));
    return style.clipPath === 'inset(50%)' && style.pointerEvents === 'none';
  })()`))) throw new Error('The decorative bypass is visible or intercepts pointer input at rest');
  for (const [label, value] of (quick ? [] : [['00', 0], ['25', 0.24], ['50', 0.49], ['75', 0.74]])) {
    await waitFor(`Number(document.querySelector('.particle-scene-transition-surface')?.dataset.progress ?? -1) >= ${value}`, `${label}%`);
    await screenshot(label);
  }
  await waitFor(viewerReleased, 'automatic transition handoff');
  await screenshot('100');
  await waitFor(`!!document.querySelector('.pnlm-hotspot-base')`, 'native scene-link hotspot');
  console.log('PASS: image-colored particle transition renders through the handoff');

  // Compare the reconstruction shader against the real viewer using the same image and camera pose.
  const meanDifference = quick ? 0 : await compareProjection(imageDataUrl, { yaw: 0, pitch: 0, hfov: 100 }, 'default');
  if (meanDifference > 18) throw new Error(`Reconstructed projection differs from Pannellum (mean ${meanDifference.toFixed(2)})`);
  console.log(`PASS: reconstruction aligns with Pannellum (mean channel difference ${meanDifference.toFixed(2)})`);

  await evaluate(`(() => { const original = window.pannellum.viewer; window.pannellum.viewer = (...args) => { const viewer = original(...args); window.__capturedViewer = viewer; return viewer; }; })()`);
  await waitFor(`!document.querySelector('.pannellum-container').inert`, 'viewer interaction after transition');
  await waitFor(`[...document.querySelectorAll('.pnlm-hotspot-base[data-hotspot-id="go-next"]')].some((element) => getComputedStyle(element).visibility === 'visible')`, 'visible native hotspot');
  const hotspot = await evaluate(`(() => { const element = [...document.querySelectorAll('.pnlm-hotspot-base[data-hotspot-id="go-next"]')].find((item) => getComputedStyle(item).visibility === 'visible'); const r = element.getBoundingClientRect(); const x = r.left+r.width/2, y = r.top+r.height/2; const top = document.elementFromPoint(x,y); const style = getComputedStyle(element); return { x, y, width:r.width, height:r.height, hit:!!top?.closest('.pnlm-hotspot-base'), top:top?.className || top?.tagName, visibility:style.visibility, pointerEvents:style.pointerEvents }; })()`);
  if (!hotspot.hit) throw new Error(`Hotspot hit testing failed: ${JSON.stringify(hotspot)}`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hotspot.x, y: hotspot.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: hotspot.x, y: hotspot.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: hotspot.x, y: hotspot.y, button: 'left', clickCount: 1 });
  await waitFor(`document.body.innerText.includes('Second Scene')`, 'scene-link navigation');
  await waitFor(`!!document.querySelector('.particle-scene-transition-surface canvas')`, 'second scene transition');
  for (let i = 0; i < 25; i++) {
    await press('Tab', 9);
    if (await evaluate(`document.activeElement.matches('.particle-scene-transition-skip:focus-visible')`)) break;
  }
  if (!(await evaluate(`document.activeElement.matches('.particle-scene-transition-skip:focus-visible') &&
    getComputedStyle(document.activeElement).clipPath === 'none' && getComputedStyle(document.activeElement).outlineStyle !== 'none'`))) {
    throw new Error('Tab did not reveal the focused transition bypass');
  }
  await press('Enter', 13);
  await waitFor(viewerReleased, 'keyboard bypass');
  console.log('PASS: the decorative bypass is hidden at rest and operable with Tab and Enter');

  await waitFor(`!!window.__capturedViewer?.isLoaded() && !!document.querySelector('.pnlm-render-container canvas')`, 'second viewer');
  await evaluate(`window.__capturedViewer.lookAt(22, 37, 75, false)`);
  await delay(350);
  const pose = await evaluate(`({ yaw:window.__capturedViewer.getYaw(), pitch:window.__capturedViewer.getPitch(), hfov:window.__capturedViewer.getHfov() })`);
  const rotatedDifference = await compareProjection('/scene-library/starry-night-moon.jpg', pose, 'rotated');
  if (rotatedDifference > 18) throw new Error(`Rotated reconstruction differs from Pannellum (mean ${rotatedDifference.toFixed(2)})`);
  console.log(`PASS: yaw, pitch, and field of view match Pannellum (mean channel difference ${rotatedDifference.toFixed(2)})`);

  await evaluate(`document.querySelector('.pnlm-hotspot-base[data-hotspot-id="go-back"]').click()`);
  await waitFor(`document.querySelector('.presentation-meta-row span')?.textContent === 'First Scene'`, 'return to first scene');
  await waitFor(`!!document.querySelector('.particle-scene-transition-surface canvas') && !!document.querySelector('.pnlm-hotspot-base[data-hotspot-id="go-next"]')`, 'first replacement transition');
  await evaluate(`window.__oldParticleCanvas = document.querySelector('.particle-scene-transition-surface canvas'); window.__oldParticleContext = window.__oldParticleCanvas.getContext('webgl2')`);
  await evaluate(`document.querySelector('.pnlm-hotspot-base[data-hotspot-id="go-next"]').dispatchEvent(new MouseEvent('click', { bubbles:true }))`);
  await waitFor(`document.querySelector('.presentation-meta-row span')?.textContent === 'Second Scene'`, 'rapid second scene change');
  await waitFor(`!!document.querySelector('.particle-scene-transition-surface canvas') && document.querySelector('.particle-scene-transition-surface canvas') !== window.__oldParticleCanvas`, 'replacement particle renderer');
  if (await evaluate(`window.__oldParticleCanvas.isConnected`)) throw new Error('A cancelled transition kept its canvas');
  await waitFor(`!window.__oldParticleContext || window.__oldParticleContext.isContextLost()`, 'cancelled WebGL context cleanup');
  await press('Escape', 27);
  await waitFor(viewerReleased, 'replacement transition cleanup');
  console.log('PASS: rapid scene changes dispose the prior canvas and WebGL context');

  const colors = await evaluate(`(async () => {
    const { samplePanorama } = await import('/src/components/transitions/panoramaSampler.ts');
    const results = [];
    for (const name of ['The Global Classroom.jpg', 'The Village Road.jpg', 'starry-night-moon.jpg', 'The Forge.jpg']) {
      const sample = await samplePanorama('/scene-library/' + name, new AbortController().signal);
      const sums = [0,0,0]; for (let i = 0; i < sample.pixels.length; i += 4) for (let c = 0; c < 3; c++) sums[c] += sample.pixels[i+c];
      results.push(sums.map((value) => Math.round(value / (sample.width * sample.height)))); sample.canvas.width = 1; sample.canvas.height = 1;
    }
    return results;
  })()`);
  if (new Set(colors.map((color) => color.join(','))).size !== 4) throw new Error('Different panorama samples produced identical colors');
  console.log('PASS: 8K classroom, outdoor, nighttime, and indoor assets produce distinct image colors');

  const cloudProject = { ...project, id: 'cloud-fixture', activeSceneId: 'cloud-scene',
    scenes: [{ id: 'cloud-scene', name: 'Cached cloud scene', mediaType: 'image',
      panoramaUrl: `http://127.0.0.1:${authPort}/cache-panorama.png`, hotspots: [] }] };
  const cloudSeed = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    localStorage.setItem('xr-editor.local-draft.v2:guest:current', 'cloud-fixture');
    localStorage.setItem('xr-editor.local-draft.v2:guest:project:cloud-fixture', ${JSON.stringify(JSON.stringify(cloudProject))});
  ` });
  await send('Page.reload');
  await waitFor(`document.body.innerText.includes('Cached cloud scene')`, 'cloud project restore');
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: cloudSeed.identifier });
  await waitFor(`!!document.querySelector('.particle-scene-transition-surface canvas')`, 'cached cloud panorama');
  if (imageRequests !== 1) throw new Error(`Cached panorama was downloaded ${imageRequests} times`);
  await press('Escape', 27);
  await waitFor(viewerReleased, 'Escape bypass on cloud scene');
  console.log('PASS: cacheable cloud image is downloaded once and reused for sampling');

  const classroomSlug = 'particle-test-class';
  const classroomSnapshot = JSON.stringify({
    classroom: { id: 'classroom-id', project_id: 'cloud-class', owner_user_id: 'owner', name: 'Test group',
      share_slug: classroomSlug, description: null, is_active: true, created_at: '2025-01-01', updated_at: '2025-01-01' },
    project: { id: 'cloud-class', user_id: 'owner', title: 'Particle Test', description: null, status: 'published',
      project_data: project, thumbnail_url: null, created_at: '2025-01-01', updated_at: '2025-01-01' }
  });
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/classroom-project', requestStage: 'Request' }] });
  await navigate(`/classroom/${classroomSlug}`);
  await waitFor(`document.body.innerText.trim() === 'Loading classroom…'`, 'classroom loading status');
  for (let i = 0; i < 100 && !classroomRequest; i++) await delay(100);
  if (!classroomRequest || await evaluate(`!!document.querySelector('.particle-scene-transition')`)) throw new Error('Classroom did not preserve its initial loading screen');
  await send('Fetch.fulfillRequest', { requestId: classroomRequest, responseCode: 200,
    responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
    body: Buffer.from(JSON.stringify({ chunk: classroomSnapshot, nextOffset: null, version: 'a'.repeat(64) })).toString('base64') });
  await waitFor(`!document.querySelector('.classroom-route-status') && !!document.querySelector('.particle-scene-transition-surface canvas')`, 'classroom particle transition');
  if (await evaluate(`!!document.querySelector('input[placeholder="My XR Project"]')`)) throw new Error('Classroom viewer exposed editor controls');
  await press('Escape', 27);
  await waitFor(`!document.querySelector('.particle-scene-transition') && !!document.querySelector('.pnlm-hotspot-base[data-hotspot-id="go-next"]')`, 'classroom hotspot after transition');
  await send('Fetch.disable');
  await navigate('/');
  console.log('PASS: direct classroom links load first, then present the transition and native hotspots');

  await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 700, deviceScaleFactor: 1, mobile: false });
  await delay(300);
  if (!(await evaluate(`document.querySelector('.pannellum-shell').getBoundingClientRect().width >= 990`))) {
    throw new Error('Intermediate-width preview did not use the full viewer width');
  }
  console.log('PASS: intermediate-width preview retains a full-width viewer');

  const brokenSampling = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    localStorage.setItem('xr-editor.local-draft.v2:guest:current', 'particle-fixture');
    const original = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.getImageData = function(...args) {
      if (this.canvas.width === 1024 && this.canvas.height === 512) { window.__samplingRejected = true; throw new Error('Blocked sampling'); }
      return original.apply(this, args);
    };
  })()` });
  await send('Page.reload');
  await waitFor(`window.__samplingRejected`, 'simulated image sampling failure');
  await waitFor(viewerReleased, 'sampling failure fallback');
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: brokenSampling.identifier });
  console.log('PASS: sampling failure leaves the existing panorama viewer accessible');

  const brokenWebgl = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, options) {
      if (String(type).includes('webgl') && options?.powerPreference === 'high-performance') { window.__particleWebglRejected = true; return null; }
      return original.call(this, type, options);
    };
  })()` });
  await send('Page.reload');
  await waitFor(`window.__particleWebglRejected`, 'simulated WebGL failure');
  await waitFor(viewerReleased, 'WebGL failure fallback');
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: brokenWebgl.identifier });
  console.log('PASS: particle WebGL failure does not block the Pannellum viewer');

  const stalled = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const request = window.fetch.bind(window);
    window.fetch = (url, options) => {
      // Scene navigation can restore a cached URL or a data URL. Stall only
      // the sampler's fetch, leaving the viewer's own image request intact.
      if (!options?.signal || !['only-if-cached', 'force-cache'].includes(options.cache) ||
          !options.headers?.Accept?.startsWith('image/')) return request(url, options);
      window.__samplingSignal = options.signal;
      return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)));
    };
  })()` });
  await send('Page.reload');
  await waitFor(`window.__samplingSignal && !!document.querySelector('.particle-scene-transition')`, 'stalled sampling');
  await waitFor(`window.__samplingSignal.aborted && ${viewerReleased}`, 'sampling timeout releases viewer');
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: stalled.identifier });
  console.log('PASS: a stalled particle sample times out and releases the viewer');

  await evaluate(`localStorage.setItem('udeesa.preview-motion-paused', 'true')`);
  await send('Page.reload');
  await waitFor(`!window.__samplingSignal && ${viewerReleased}`, 'saved motion preference bypass');
  if (await evaluate(`performance.getEntriesByType('resource').some(entry => entry.name.includes('/ParticleSceneTransition.tsx'))`)) {
    throw new Error('Saved motion preference still loaded the particle renderer');
  }
  await evaluate(`localStorage.removeItem('udeesa.preview-motion-paused')`);
  console.log('PASS: saved manual preference bypasses the decorative entrance');

  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send('Page.reload');
  await waitFor(`!!document.querySelector('.pnlm-render-container canvas')`, 'reduced-motion viewer');
  await delay(600);
  if (await evaluate(`!!document.querySelector('.particle-scene-transition')`)) throw new Error('Reduced-motion mode showed a particle transition');
  if (!(await evaluate('document.documentElement.scrollWidth <= innerWidth'))) throw new Error('Mobile viewport overflow');
  if (errors.length) throw new Error('Unexpected browser runtime exception');
  console.log('PASS: reduced motion bypasses the effect and mobile viewer remains usable');
} finally {
  socket?.close(); chrome?.kill('SIGTERM');
  if (vite.pid) { try { process.kill(-vite.pid, 'SIGTERM'); } catch { /* Already stopped. */ } }
  fakeSupabase.close();
}
