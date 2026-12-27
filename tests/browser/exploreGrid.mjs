import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';

// Executed inside the welcome suite's isolated Chrome session with the same mocked feed.
export async function checkExploreStates({ send, navigate, waitFor, click, evaluate }) {
  const open = '[aria-label="Explore"]';
  const refresh = '.explore-refresh';
  const close = '[aria-label="Close Explore"]';
  const cards = "document.querySelectorAll('.explore-project-card')";
  const stream = "document.querySelector('.explore-particle-bar')";
  const scroll = "document.querySelector('.explore-panel-scroll')";
  const status = "document.querySelector('.explore-load-status [role=status]')";
  const idle = `(${scroll}?.getAttribute('aria-busy') === 'false')`;
  const focus = selector => evaluate(`document.querySelector('${selector}').focus()`);
  const key = async (key, code) => {
    for (const type of ['keyDown', 'keyUp']) {
      // Chrome dispatches the native button activation on the Enter keypress.
      const text = type === 'keyDown' && key === 'Enter' ? '\r' : undefined;
      await send('Input.dispatchKeyEvent', { type, key, code: key, text, windowsVirtualKeyCode: code });
    }
  };
  const pause = ms => evaluate(`new Promise(resolve => setTimeout(resolve, ${ms}))`);
  const search = value => evaluate(`(() => {
    const input = document.querySelector('.explore-search-field input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const viewport = (width, height, deviceScaleFactor = 1) =>
    send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: width < 800 });
  const rows = count => evaluate(`exploreTest.rows = Array.from({ length: ${count} }, (_, i) => ({
    id: 'id-' + i, user_id: 'author', status: 'published', updated_at: '2026-01-01',
    title: 'Route ' + i + (i === 1 ? ' — ' + 'LongTitle'.repeat(12) : '')
  }))`);
  const finished = count => waitFor(`${idle} && ${cards}.length === ${count} && !${stream}`, `${count} settled projects`);
  const controls = `['.explore-panel-header', '.explore-refresh', '[aria-label="Close Explore"]', '.explore-search-field input']
    .map(selector => { const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
      return [x, y, width, height].map(Math.round); })`;

  await viewport(1440, 900);
  await navigate();
  await waitFor(`!!document.querySelector('${open}') && !!window.exploreTest`, 'Explore state fixture');
  await evaluate('exploreTest.delay = 3000');
  // A busy browser can paint fewer than six frames during the mock delay.
  // Keep the first response pending until the loading state has been checked.
  await evaluate('exploreTest.capturePending = new Promise(resolve => { exploreTest.captured = resolve; }); true');
  await click(open);
  await waitFor(`exploreTest.frames >= 6 && ${stream}?.clientWidth === 420`, 'initial particle stream');
  assert.ok(await evaluate(`${status}.textContent.includes('Loading experiences') && ${status}.getAttribute('aria-live') === 'polite' &&
    ${stream}.getAttribute('aria-hidden') === 'true' && getComputedStyle(${stream}).pointerEvents === 'none' && !(${idle})`));
  const before = await evaluate(controls);
  if (process.argv.includes('--screenshots')) {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync('/private/tmp/xr-explore-loading.png', Buffer.from(shot.data, 'base64'));
  }
  await evaluate('exploreTest.captured(); exploreTest.capturePending = null');
  await waitFor(`${idle} && ${cards}.length === 4`, 'immediately available data');
  const lastFrame = await evaluate('exploreTest.frames');
  await finished(4);
  assert.equal(await evaluate('exploreTest.frames'), lastFrame);
  assert.deepEqual(await evaluate(controls), before);
  await click(close);
  await waitFor(`!${scroll}`, 'closed before empty fixture');

  // Remove the static Featured entries solely in this disposable page, so a
  // zero-row mock really exercises an entirely empty Explore panel.
  await evaluate("import('/src/data/featuredExternalExperiences.ts').then(m => { m.featuredExternalExperiences.length = 0; })");
  await rows(0);
  await evaluate('exploreTest.delay = 0; exploreTest.frames = 0');
  await click(open);
  await finished(0);
  await waitFor("document.querySelector('.explore-empty-state')?.innerText.includes('No featured or published')", 'successful empty feed');
  await pause(300);
  assert.equal(await evaluate('exploreTest.frames'), 0, 'immediate request never starts the animation');

  for (const count of [1, 2, 3, 4, 8, 12, 31]) {
    await rows(count);
    await click(refresh);
    await finished(count);
    await waitFor(`!${scroll}.getAnimations({ subtree:true }).some(a => a.animationName === 'explore-card-in')`, 'settled entrances');
    assert.ok(await evaluate(`Array.from(${cards}).every((card, i) => {
      const style = getComputedStyle(card);
      return style.animationName === 'explore-card-in' && Math.round(parseFloat(style.animationDelay) * 1000) === Math.min(i, 5) * 42;
    })`), 'staggered entrances are capped at 210ms');
    for (const [width, height, columns] of [[1440, 900, 3], [768, 1024, 2], [390, 844, 1]]) {
      await viewport(width, height);
      await waitFor(`innerWidth === ${width} && getComputedStyle(document.querySelector('.explore-project-grid'))
        .gridTemplateColumns.split(' ').length === ${columns}`, `${count} cards at ${width}px`);
      const layout = await evaluate(`Array.from(${cards}, el => {
        const preview = el.querySelector('.explore-card-preview');
        const button = el.querySelector('button');
        return {
          x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight,
          title: button.textContent, ratio: preview.offsetWidth / preview.offsetHeight,
          fits: el.scrollWidth <= el.clientWidth + 1 && button.scrollWidth <= button.clientWidth + 1 &&
            preview.getBoundingClientRect().bottom <= button.getBoundingClientRect().top
        };
      })`);
      assert.equal(layout.length, count);
      assert.ok(await evaluate(`${scroll}.scrollWidth <= ${scroll}.clientWidth + 1`));
      for (const [i, card] of layout.entries()) {
        assert.equal(card.title, 'Open experience Route ' + i + (i === 1 ? ' — ' + 'LongTitle'.repeat(12) : ''));
        assert.ok(card.fits && Math.abs(card.ratio - 16 / 9) < 0.02, JSON.stringify(card));
        assert.ok(Math.abs(card.width - layout[0].width) <= 1);
        assert.equal(card.x, layout[i % columns].x);
        const rowStart = layout[i - i % columns];
        assert.equal(card.height, rowStart.height);
        assert.equal(card.y, rowStart.y);
        if (i % columns) assert.ok(card.x >= layout[i - 1].x + layout[i - 1].width);
        if (i >= columns) assert.ok(card.y >= layout[i - columns].y + layout[i - columns].height);
      }
    }
  }
  console.log('PASS: 0, 1, 2, 3, 4, 8, 12 and 31 results, wrapping, order, alignment and incomplete rows');

  await viewport(1440, 900);
  await focus(refresh);
  await key('Tab', 9);
  assert.ok(await evaluate(`document.activeElement.matches('${close}') && document.activeElement.matches(':focus-visible')`));
  await key('Tab', 9);
  await key('Tab', 9);
  assert.ok(await evaluate("document.activeElement.matches('.explore-search-field input')"));
  await send('Input.insertText', { text: 'no matches' });
  await waitFor("document.querySelector('.explore-empty-state')?.innerText.includes('No experiences match')", 'empty search');
  assert.ok(await evaluate(`!${stream} && ${idle}`));
  await search('');
  await finished(31);
  assert.ok(await evaluate(`Array.from(${cards}).every(card => getComputedStyle(card).animationName === 'none')`));
  await search('Route');
  await key('Tab', 9);
  assert.ok(await evaluate(`document.activeElement === ${cards}[0].querySelector('button') &&
    getComputedStyle(document.activeElement, '::after').outlineStyle === 'solid'`));

  await focus(refresh);
  await evaluate(`exploreTest.delay = 500; ${scroll}.scrollTop = 320; exploreTest.first = ${cards}[0]; true`);
  const calls = await evaluate('exploreTest.lists.length');
  await key('Enter', 13);
  await waitFor(`exploreTest.lists.length === ${calls + 1}`, 'keyboard refresh request');
  await waitFor(`!!${stream} && ${status}.textContent.includes('Refreshing')`, '500ms keyboard refresh');
  await click(refresh);
  await click(refresh);
  await finished(31);
  assert.equal(await evaluate('exploreTest.lists.length'), calls + 1);
  assert.ok(await evaluate(`document.activeElement.matches('.explore-refresh') && ${scroll}.scrollTop === 320 &&
    exploreTest.first === ${cards}[0] && document.querySelector('.explore-search-field input').value === 'Route'`));

  // Cover both visual zoom and the reduced CSS viewport of a 2x desktop zoom.
  await viewport(720, 450, 2);
  await send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await waitFor("Math.abs(visualViewport.scale - 2) < 0.01", '200% zoom');
  assert.ok(await evaluate(`${scroll}.scrollWidth <= ${scroll}.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth`));
  await send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  await viewport(390, 844, 3);
  await evaluate('exploreTest.delay = 10000');
  await click(refresh);
  await waitFor(`!!${stream} && ${stream}.width <= ${stream}.clientWidth * 1.5 + 1`, 'mobile compact stream');
  assert.ok(await evaluate(`${stream}.clientWidth <= ${stream}.parentElement.parentElement.clientWidth * 0.85 + 1`));
  const start = await evaluate('exploreTest.frames');
  await pause(9000);
  assert.ok(await evaluate(`!${idle} && exploreTest.frames > ${start} && ${cards}.length === 31`));
  await finished(31);
  console.log('PASS: search, focus, keyboard refresh, 200% zoom simulation, immediate, 500ms, 3s and 10s requests');

  await evaluate("exploreTest.delay = 500; exploreTest.blockCanvas = true; exploreTest.failure = { code:'42501', message:'permission denied' }");
  await click(refresh);
  await waitFor(`${stream}?.dataset.fallback === 'true'`, 'canvas fallback');
  await waitFor(`!${stream} && ${idle} && document.querySelector('.explore-retry')?.innerText.includes('permission')`, 'permission failure');
  assert.equal(await evaluate(`${cards}.length`), 0);
  await evaluate('exploreTest.delay = 0; exploreTest.blockCanvas = false; exploreTest.failure = null');
  await focus('.explore-retry button');
  await key('Enter', 13);
  await finished(31);
  assert.ok(await evaluate("document.activeElement.matches('.explore-refresh')"));
  assert.equal(await evaluate('exploreTest.details.length + exploreTest.webgl'), 0);

  // A selection supersedes a stalled list. A late detail cannot change the active project after dismissal.
  await evaluate('exploreTest.stall = true; exploreTest.stallDetail = true');
  await click(refresh);
  await waitFor('!!exploreTest.lists.at(-1).release', 'pending refresh');
  await focus('.explore-project-card button');
  await key('Enter', 13);
  await waitFor('exploreTest.lists.at(-1).signal.aborted && !!exploreTest.releaseDetail', 'selection supersedes refresh');
  await key('Escape', 27);
  await waitFor(`!${scroll}`, 'keyboard dismissal');
  await evaluate('exploreTest.lists.at(-1).release(); exploreTest.releaseDetail()');
  await pause(350);
  assert.ok(await evaluate("!!document.querySelector('.welcome-screen') && !document.querySelector('.pnlm-render-container')"));
  assert.deepEqual(await evaluate('exploreTest.errors'), []);
  await viewport(1440, 900);
  console.log('PASS: fallback, permission errors, keyboard retry and dismissal during selection');
}
