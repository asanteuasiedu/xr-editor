import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { checkExploreStates } from './exploreGrid.mjs';

// Install in a fresh Chrome document. Use Vite for the actual image requests,
// with deterministic Supabase responses and deliberately late list responses.
function mockExplore() {
  performance.setResourceTimingBufferSize(1000);
  const original = window.fetch.bind(window);
  const state = window.exploreTest = { lists: [], details: [], stall: false, frames: 0, webgl: 0, errors: [] };
  for (const level of ['warn', 'error']) {
    const log = console[level];
    console[level] = (...args) => {
      const message = String(args[0]);
      if (message !== '[explore] native published project feed failed' &&
          (level === 'error' || /warning:|react/i.test(message))) state.errors.push(message);
      log.apply(console, args);
    };
  }
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
    if (kind.includes('webgl')) state.webgl++;
    if (state.blockCanvas && this.classList.contains('explore-particle-bar')) throw new Error('Canvas unavailable');
    return getContext.call(this, kind, ...args);
  };
  const clear = CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect = function (...args) {
    if (this.canvas.classList.contains('explore-particle-bar')) state.frames++;
    return clear.apply(this, args);
  };
  const rows = [
    ['Moon', '/scene-library/starry-night-moon.jpg'],
    ['Forge', '/scene-library/The%20Forge.jpg'],
    ['Legacy', 'data:image/jpeg;base64,' + 'A'.repeat(100000)],
    ['Unknown', '/scene-library/unknown.jpg']
  ].map(([title, thumbnail_url]) => ({
    id: title, user_id: 'author', title, status: 'published', thumbnail_url, updated_at: '2026-01-01'
  }));
  window.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.pathname === '/rest/v1/public_creator_profiles') {
      return Response.json([{ user_id: 'author', display_name: 'Test Creator' }]);
    }
    // Count the new projected endpoint and reject any direct detail fallback.
    if (url.pathname === '/api/published-project') {
      const { projectId } = JSON.parse(options.body);
      state.details.push('eq.' + projectId);
      if (state.stallDetail) await new Promise(resolve => { state.releaseDetail = resolve; });
      const project = { id: projectId, user_id: 'author', status: 'published', title: 'Moon', project_data: {
        id: 'Moon', name: 'Moon', activeSceneId: 'scene',
        scenes: [{ id: 'scene', name: 'Moon', mediaType: 'image', panoramaUrl: rows[0].thumbnail_url, hotspots: [] }]
      } };
      return Response.json({ chunk: JSON.stringify({ project }), nextOffset: null, version: 'a'.repeat(64) });
    }
    if (url.pathname !== '/rest/v1/projects') return original(input, options);
    const params = url.searchParams;
    if (params.has('id')) { state.details.push('unexpected direct detail'); throw new Error('Direct public read'); }
    const request = { select: params.get('select'), signal: options.signal };
    state.lists.push(request);
    if (state.stall) {
      await new Promise((resolve) => { request.release = resolve; });
      return Response.json([{ ...rows[0], title: 'Stale' }]);
    }
    if (state.delay) await new Promise(resolve => setTimeout(resolve, state.delay));
    if (state.capturePending) await state.capturePending;
    if (state.failure) return Response.json(state.failure, { status: 403 });
    return Response.json(state.rows ?? rows);
  };
}

async function checkGrid({ send, evaluate, waitFor }) {
  for (const [width, height, columns] of [[1920, 1080, 3], [1440, 900, 3], [1280, 800, 3], [1024, 768, 3],
    [768, 1024, 2], [390, 844, 1], [375, 667, 1], [320, 640, 1]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 768 });
    await waitFor(`innerWidth === ${width} && [...document.querySelectorAll('.explore-cards')].every(grid =>
      getComputedStyle(grid).gridTemplateColumns.split(' ').length === ${columns})`, `${columns} columns at ${width}`);
    assert.ok(await evaluate(`[...document.querySelectorAll('.explore-panel-scroll, .explore-card')].every(el =>
      el.scrollWidth <= el.clientWidth + 1)`), `Horizontal overflow at ${width}`);
    const content = await evaluate("document.querySelector('.explore-cards').clientWidth");
    assert.equal(content >= 900 ? 3 : content >= 560 ? 2 : 1, columns);
    console.log(`Explore ${width}×${height}: ${content}px available, ${columns} columns`);
    if (process.argv.includes('--screenshots')) {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(`/private/tmp/xr-explore-${width}.png`, Buffer.from(shot.data, 'base64'));
    }
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
}

export async function checkExplore({ send, navigate, waitFor, click, evaluate }) {
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${mockExplore.toString()})()` });
  await checkExploreStates({ send, navigate, waitFor, click, evaluate });
  await navigate();
  const open = '[aria-label="Explore"]';
  const refresh = '[aria-label="Refresh published experiences"]';
  const cards = "document.querySelectorAll('.explore-project-card')";
  await waitFor(`!!document.querySelector('${open}') && !!window.exploreTest`, 'fresh Explore fixture');
  await click(open);
  await waitFor(`${cards}.length === 4`, 'community cards');
  assert.equal(await evaluate('exploreTest.lists[0].select.includes("project_data")'), false);
  assert.equal(await evaluate("document.querySelectorAll('.explore-panel .external-experience-fallback').length"), 2);
  assert.equal(await evaluate("document.querySelectorAll('.explore-project-card .profile-experience-placeholder').length"), 2);
  const images = "Array.from(document.querySelectorAll('.explore-panel .profile-experience-media img'))";
  assert.equal(await evaluate(`${images}.length`), 10);
  assert.ok(await evaluate(`${images}.every(img => img.loading === 'lazy' && img.decoding === 'async' &&
    img.alt && img.getAttribute('src').startsWith('/explore-previews/') && img.parentElement.offsetHeight > 0)`));
  // Visit every lazy image. Jumping straight to the bottom can leave the
  // first row outside Chrome's load threshold before its first paint.
  for (let index = 0; index < 10; index++) {
    const image = `${images}[${index}]`;
    await evaluate(`${image}.scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await waitFor(`${image}.complete && ${image}.naturalWidth > 0 && ${image}.naturalWidth <= 640`, `preview ${index}`);
  }
  const resources = await evaluate(`performance.getEntriesByType('resource')
    .filter(entry => entry.initiatorType === 'img' || entry.name.includes('/scene-library/'))
    .map(entry => ({ path: new URL(entry.name).pathname, bytes: entry.transferSize }))`);
  assert.ok(!resources.some(({ path }) => /^\/(scene-library|featured-thumbnails)\//.test(path)));
  assert.equal(await evaluate('exploreTest.details.length'), 0);
  for (const group of ['featured', 'catalog']) {
    const matches = resources.filter(({ path }) => path.startsWith(`/explore-previews/${group}/`));
    assert.equal(matches.length, group === 'featured' ? 8 : 2);
    console.log(`Explore ${group}: ${matches.length} previews, ${matches.reduce((n, item) => n + item.bytes, 0)} bytes Chrome transferSize`);
  }
  await evaluate("document.querySelector('.explore-panel-scroll').scrollTop = 0");
  await waitFor("!document.querySelector('.explore-panel').getAnimations({ subtree: true }).some(a => a.animationName === 'explore-card-in')", 'settled cards');
  await checkGrid({ send, evaluate, waitFor });
  await evaluate(`(() => {
    const search = document.querySelector('.explore-panel input[type=search]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'Forge');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await waitFor(`${cards}.length === 1 && ${cards}[0].innerText.includes('Forge')`, 'search results');
  await evaluate(`exploreTest.stall = true; exploreTest.card = ${cards}[0]; exploreTest.frames = 0`);
  await click(refresh);
  await waitFor('!!exploreTest.lists[1]?.release', 'stalled refresh');
  await waitFor("exploreTest.frames > 5 && !!document.querySelector('.explore-particle-bar')", 'particle motion');
  assert.ok(await evaluate(`exploreTest.card === ${cards}[0] && document.querySelector('.explore-panel-scroll').getAttribute('aria-busy') === 'true'`));
  assert.equal(await evaluate('exploreTest.webgl'), 0);
  if (process.argv.includes('--screenshots')) {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync('/private/tmp/xr-explore-refresh.png', Buffer.from(shot.data, 'base64'));
  }
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  const stillFrames = await evaluate('exploreTest.frames');
  await evaluate('new Promise(resolve => setTimeout(resolve, 220))');
  assert.equal(await evaluate('exploreTest.frames'), stillFrames);
  await click('[aria-label="Close Explore"]');
  await waitFor('exploreTest.lists[1].signal.aborted', 'cancel on close');
  await waitFor("!document.querySelector('.explore-particle-bar')", 'loader unmount');
  await click(open);
  await waitFor('!!exploreTest.lists[2]?.release', 'reopen');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.explore-card')).animationName"), 'none');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await evaluate('exploreTest.stall = false');
  await click(refresh);
  await waitFor(`exploreTest.lists[2].signal.aborted && ${cards}.length === 4 &&
    !!document.querySelector('.explore-refresh[data-state=done]')`, 'refresh supersedes prior list');
  await evaluate('exploreTest.lists[1].release(); exploreTest.lists[2].release()');
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  assert.equal(await evaluate(`${cards}.length`), 4);
  assert.ok(!await evaluate("document.querySelector('.explore-panel [role=alert]')"));
  await evaluate(`exploreTest.stall = true; document.querySelector('.explore-panel-scroll').scrollTop = 10000`);
  await click(refresh);
  await waitFor("!!document.querySelector('.explore-retry button') && !document.querySelector('.explore-particle-bar')", 'feed timeout');
  assert.ok(await evaluate(`(() => {
    const retry = document.querySelector('.explore-retry button').getBoundingClientRect();
    return retry.top >= 0 && retry.bottom <= document.querySelector('.explore-panel-scroll').getBoundingClientRect().top;
  })()`), 'Retry stays visible when the grid is scrolled');
  assert.ok(await evaluate('exploreTest.lists.at(-1).signal.aborted'));
  if (process.argv.includes('--screenshots')) {
    await evaluate("document.querySelector('.explore-panel-scroll').scrollTop = 0");
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync('/private/tmp/xr-explore-error.png', Buffer.from(shot.data, 'base64'));
  }
  await evaluate('exploreTest.stall = false');
  await click('.explore-retry button');
  await waitFor(`${cards}.length === 4 && !document.querySelector('.explore-particle-bar, .explore-retry')`, 'feed retry');
  assert.ok(await evaluate(`exploreTest.lists.every(({ select }) => !select.includes('project_data') && !select.includes('*'))`));
  assert.ok(!await evaluate(`performance.getEntriesByType('resource').some(({ name }) =>
    name.includes('/scene-library/') || name.includes('/featured-thumbnails/'))`), 'No originals before selection');
  assert.equal(await evaluate('exploreTest.details.length'), 0);
  assert.equal(await evaluate('exploreTest.webgl'), 0);
  assert.deepEqual(await evaluate('exploreTest.errors'), []);
  console.log('PASS: responsive grid, retained cards, 2D loader, reduced motion, timeout and retry');
  await click('.explore-project-card .profile-experience-card-button');
  await waitFor(`!!document.querySelector('.pnlm-render-container canvas') &&
    performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/scene-library/starry-night-moon.jpg'))`, 'selected full panorama');
  assert.deepEqual(await evaluate('exploreTest.details'), ['eq.Moon']);
  console.log('PASS: optimized previews, fallbacks, search, cancellation, refresh and selected full-resolution scene');

  // Check every card's destination, including both fallbacks, without contacting external hosts.
  await send('Network.setBlockedURLs', { urls: ['https://storage.googleapis.com/*'] });
  await navigate();
  await waitFor(`!!document.querySelector('${open}')`, 'Featured navigation fixture');
  const destinations = await evaluate(`import('/src/data/featuredExternalExperiences.ts')
    .then(module => module.featuredExternalExperiences.map(item => item.experienceUrl))`);
  for (const [index, url] of destinations.entries()) {
    await click(open);
    await waitFor("!!document.querySelector('.explore-panel-backdrop:not([aria-hidden]) .featured-experience-grid')", 'Featured cards');
    await evaluate(`document.querySelectorAll('.explore-panel .external-experience-card .profile-experience-card-button')[${index}].click()`);
    await waitFor(`document.querySelector('.external-experience-frame')?.src === ${JSON.stringify(url)}`, 'Featured viewer URL');
    assert.equal(await evaluate("document.querySelector('.external-experience-viewer a').href"), url);
    await click('[aria-label="Close external experience"]');
    await waitFor("!document.querySelector('.external-experience-viewer')", 'Featured viewer close');
  }
  assert.deepEqual(await evaluate('exploreTest.errors'), []);
  console.log('PASS: all Featured viewer and new-tab links, with external network blocked');
}
