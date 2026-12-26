import assert from 'node:assert/strict';

// Install in a fresh Chrome document. Use Vite for the actual image requests,
// with deterministic Supabase responses and deliberately late list responses.
function mockExplore() {
  performance.setResourceTimingBufferSize(1000);
  const original = window.fetch.bind(window);
  const state = window.exploreTest = { lists: [], details: [], stall: false };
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
    if (url.pathname !== '/rest/v1/projects') return original(input, options);
    const params = url.searchParams;
    if (params.has('id')) {
      state.details.push(params.get('id'));
      return Response.json({ ...rows[0], project_data: {
        id: 'Moon', name: 'Moon', activeSceneId: 'scene',
        scenes: [{ id: 'scene', name: 'Moon', mediaType: 'image', panoramaUrl: rows[0].thumbnail_url, hotspots: [] }]
      } });
    }
    const request = { select: params.get('select'), signal: options.signal };
    state.lists.push(request);
    if (state.stall) {
      await new Promise((resolve) => { request.release = resolve; });
      return Response.json([{ ...rows[0], title: 'Stale' }]);
    }
    return Response.json(rows);
  };
}

export async function checkExplore({ send, navigate, waitFor, click, evaluate }) {
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${mockExplore.toString()})()` });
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
  await evaluate(`(() => {
    const search = document.querySelector('.explore-panel input[type=search]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'Forge');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await waitFor(`${cards}.length === 1 && ${cards}[0].innerText.includes('Forge')`, 'search results');
  await evaluate('exploreTest.stall = true');
  await click(refresh);
  await waitFor('!!exploreTest.lists[1]?.release', 'stalled refresh');
  await click('[aria-label="Close Explore"]');
  await waitFor('exploreTest.lists[1].signal.aborted', 'cancel on close');
  await click(open);
  await waitFor('!!exploreTest.lists[2]?.release', 'reopen');
  await evaluate('exploreTest.stall = false');
  await click(refresh);
  await waitFor(`exploreTest.lists[2].signal.aborted && ${cards}.length === 4`, 'refresh supersedes prior list');
  await evaluate('exploreTest.lists[1].release(); exploreTest.lists[2].release()');
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  assert.equal(await evaluate(`${cards}.length`), 4);
  assert.ok(!await evaluate("document.querySelector('.explore-panel').innerText.includes('could not be loaded')"));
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
  console.log('PASS: all Featured viewer and new-tab links, with external network blocked');
}
