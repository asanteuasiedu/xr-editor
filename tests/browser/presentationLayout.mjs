import assert from 'node:assert/strict';

const sizes = [
  [320, 568], [360, 640], [375, 667], [390, 844], [430, 932],
  [568, 320], [640, 360], [667, 375], [740, 360], [844, 390], [932, 430],
  [768, 1024], [1024, 768], [1280, 800], [1440, 900], [1920, 1080]
];

// Wait for text layout, height transitions and observer delivery, not a guessed duration.
export const settleGoal = (evaluate, prefix = '') => evaluate(`(async () => {
  await document.fonts.ready;
  const paint = () => new Promise(resolve => requestAnimationFrame(resolve));
  await paint();
  const goal = document.querySelector('${prefix}.learning-goal-viewport');
  await Promise.allSettled(goal.getAnimations().map(animation => animation.finished));
  await paint();
  return true;
})()`);

// Runs inside the real presentation shell, with native Pannellum controls.
function inspectLayout(expanded, withScore, long) {
  const find = selector => document.querySelector(selector);
  const rect = selector => find(selector).getBoundingClientRect();
  const issues = [];
  const check = (condition, label) => { if (!condition) issues.push(label); };
  const separate = (a, b) => a.bottom <= b.top + 1 || b.bottom <= a.top + 1 || a.right <= b.left + 1 || b.right <= a.left + 1;
  const goal = find('.learning-goal-viewport');
  const button = find('.learning-goal-toggle');
  const text = find('.learning-goal-description:not(.learning-goal-measure)');
  const line = parseFloat(getComputedStyle(text).lineHeight);
  const score = find('.presentation-score-block');
  check(!!score === withScore, 'score visibility');
  check(!!button === long, 'toggle visibility');
  check(text.textContent === window.expectedGoal, 'original text');
  check(find('.learning-goal-measure').getAttribute('aria-hidden') === 'true', 'duplicate accessible text');
  check(document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight + 1, 'page overflow');
  check(window.presentationCanvas && window.presentationCanvas === find('.pnlm-render-container canvas'), 'replaced viewer');
  check(performance.getEntriesByType('resource').filter(r => r.initiatorType === 'img').length === window.imageCount, 'image reload');
  if (button) {
    check(button.getAttribute('aria-controls') === goal.id && button.getAttribute('aria-expanded') === String(expanded), 'ARIA state');
    check(button.textContent.trim() === (expanded ? 'Show less' : 'Read more'), 'button label');
    check(button.offsetWidth >= 44 && button.offsetHeight >= 44, 'small toggle');
  }
  if (expanded) {
    check(rect('.learning-goal-viewport').bottom <= rect('.presentation-meta').bottom + 1, 'clipped reading area');
    if (goal.scrollHeight > goal.clientHeight + 1) {
      check(goal.tabIndex === 0 && getComputedStyle(goal).overflowY === 'auto' && goal.getAttribute('role') === 'region', 'keyboard scroll');
    }
  } else {
    check(goal.clientHeight <= line * 2 + 1 && goal.scrollTop === 0, 'two-line collapse');
    check(goal.clientHeight >= Math.min(line * 2, rect('.learning-goal-measure').height) - 1, 'clipped collapsed text');
  }
  const controls = ['.app-header', '.presentation-progress-card', '.presentation-meta', '.preview-hint-card',
    '.pnlm-zoom-in', '.pnlm-zoom-out', '.pnlm-compass'];
  const targets = [...controls, '.mode-toggle-icon-button', '.preview-hint-card button', '.learning-goal-viewport',
    '.presentation-title', '.presentation-learning-kicker', ...(long ? ['.learning-goal-toggle'] : []),
    ...(withScore ? ['.presentation-score-block'] : [])];
  for (const selector of targets) {
    const el = find(selector);
    if (!el) { issues.push('missing ' + selector); continue; }
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    check(el.contains(hit) && r.top >= -0.5 && r.left >= -0.5 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5 &&
      r.height > 0 && r.width > 0, selector + ' obstructed by ' + hit?.className + ' ' + JSON.stringify(r));
    // The orb deliberately clips its animated glow. Check its actual hit area
    // and keep horizontal sizing assertions on the page and its content.
    if (selector !== '.pnlm-compass') check(el.scrollWidth <= el.clientWidth + 1, selector + ' horizontal overflow');
  }
  for (const [i, selector] of controls.entries()) {
    for (const other of controls.slice(i + 1)) check(separate(rect(selector), rect(other)), selector + ' overlaps ' + other);
  }
  check(!!document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('.pannellum-container'), 'centre blocked');
  return issues;
}

export async function checkPresentationLayouts({ send, evaluate, waitFor, viewport, key, project, scene, question, author, origin, answer }) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const session = { user: author, expires_at: exp, expires_in: 3600, token_type: 'bearer', refresh_token: 'test-token',
    access_token: `${encode({ alg:'HS256', typ:'JWT' })}.${encode({ sub:author.id, exp })}.c2lnbmF0dXJl` };
  const image = await evaluate(`(() => {
    const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 256;
    const context = canvas.getContext('2d'); context.fillStyle = '#315670'; context.fillRect(0,0,512,256);
    return canvas.toDataURL();
  })()`);
  const point = selector => evaluate(`(() => {
    const r = document.querySelector('${selector}').getBoundingClientRect();
    return {x:r.x + r.width / 2, y:r.y + r.height / 2};
  })()`);
  const click = async selector => {
    const p = await point(selector);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, ...p, button:'left', clickCount:1 });
    }
  };
  const load = async (name, text, withScore) => {
    await viewport(1280, 800);
    const zones = withScore ? Array.from({length:5}, (_, i) => question('q' + i)) : [];
    const fixture = project(name, [{ ...scene('scene-a', zones), panoramaUrl:image }], text);
    const storage = 'xr-editor.local-draft.v2:user:' + author.id;
    // Seed on the destination page, after the previous draft's pagehide save.
    const seed = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      localStorage.setItem('sb-127-auth-token', ${JSON.stringify(JSON.stringify(session))});
      localStorage.setItem('xr-editor.edit-walkthrough-dismissed.v1','1');
      localStorage.setItem('${storage}:current','${name}');
      localStorage.setItem('${storage}:project:${name}',${JSON.stringify(JSON.stringify(fixture))})` });
    await send('Page.navigate', { url:origin });
    await waitFor(`document.querySelector('input[placeholder="My XR Project"]')?.value === '${name}'`, 'synthetic editor draft ' + name);
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier:seed.identifier });
    await evaluate(`(() => {
      const create = window.pannellum.viewer;
      window.pannellum.viewer = (...args) => window.presentationViewer = create(...args);
      window.expectedGoal = ${JSON.stringify(text)};
      document.querySelector('[aria-label="Present project"]').click();
    })()`);
    await waitFor("window.presentationViewer?.isLoaded() && !!document.querySelector('.learning-goal-viewport')", 'ready presentation');
    await settleGoal(evaluate);
    await evaluate(`window.presentationCanvas = document.querySelector('.pnlm-render-container canvas');
      window.imageCount = performance.getEntriesByType('resource').filter(r => r.initiatorType === 'img').length`);
  };
  const toggle = async expanded => {
    await click('.learning-goal-toggle');
    await waitFor(`document.querySelector('.learning-goal-toggle')?.getAttribute('aria-expanded') === '${expanded}'`, 'real toggle click');
    await settleGoal(evaluate);
  };
  const verify = async (label, expanded, score, long) => {
    const issues = await evaluate(`(${inspectLayout.toString()})(${expanded},${score},${long})`);
    assert.deepEqual(issues, [], label + ' ' + (expanded ? 'expanded' : 'collapsed') + ': ' + issues.join(', '));
  };
  const paragraphs = 'Compare the environment, observe its details, and discuss the connections among people and places.\n\n';
  for (const [name, text] of [['short','Observe this place.'], ['long',paragraphs.repeat(6).trim()], ['extended',paragraphs.repeat(60).trim()]]) {
    for (const score of [false,true]) {
      await load(name + Number(score), text, score);
      for (const [w,h] of sizes) {
        await viewport(w,h,w <= 980);
        await settleGoal(evaluate);
        const label = `${name}, score=${score}, ${w}x${h}`;
        await verify(label, false, score, name !== 'short');
        if (name !== 'short') {
          await toggle(true);
          await verify(label, true, score, true);
          await toggle(false);
        }
      }
      console.log(`PASS: 16 sizes, ${name} goal, assessment ${score ? 'present' : 'absent'}`);
    }
  }
  await toggle(true);
  for (let i = 0; i < 5; i++) {
    for (const [w,h] of [[667,375],[390,844]]) {
      await viewport(w,h,true);
      await settleGoal(evaluate);
      await verify('rotation ' + w, true, true, true);
    }
  }
  console.log('PASS: five expanded landscape/portrait cycles');

  const { nodes } = await send('Accessibility.getFullAXTree');
  const exposed = nodes.filter(node => !node.ignored);
  for (const name of ['Show less', 'Zoom in', 'Zoom out', 'Return to edit mode']) {
    assert.ok(exposed.some(node => node.role.value === 'button' && node.name.value === name), name);
  }
  assert.equal(exposed.filter(node => node.role.value === 'region' && node.name.value === 'Learning goal description').length, 1);
  const accessibleText = exposed.filter(node => node.role.value === 'StaticText').map(node => node.name.value).join(' ');
  assert.equal(accessibleText.split('Compare the environment').length - 1, 60, 'one complete goal in the accessibility tree');

  // Keep the real viewer and quiz state while the available reading space changes.
  // Wait for the scheduled idle rotation before freezing the pose for comparison.
  await waitFor('!!presentationViewer.getConfig().autoRotate', 'idle rotation resumes');
  await evaluate('window.presentationViewer.stopMovement()');
  const pose = () => evaluate('[presentationViewer.getYaw(), presentationViewer.getPitch(), presentationViewer.getHfov()]');
  const goal = "document.querySelector('.learning-goal-viewport')";
  const textPoint = await point('.learning-goal-viewport');
  const poseBefore = await pose();
  await send('Emulation.setTouchEmulationEnabled', { enabled:true, maxTouchPoints:2 });
  const swipe = async (point, dx, dy) => {
    await send('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:[point] });
    for (let step = 1; step <= 5; step++) {
      const next = { x:point.x + dx * step / 5, y:point.y + dy * step / 5 };
      await send('Input.dispatchTouchEvent', { type:'touchMove', touchPoints:[next] });
    }
    await send('Input.dispatchTouchEvent', { type:'touchEnd', touchPoints:[] });
  };
  await swipe(textPoint, 0, -56);
  await waitFor(`${goal}.scrollTop > 0`, 'touch scroll inside the goal');
  await evaluate(`${goal}.scrollTop = ${goal}.scrollHeight`);
  await send('Input.dispatchMouseEvent', { type:'mouseWheel', ...textPoint, deltaX:0, deltaY:240 });
  await settleGoal(evaluate);
  assert.deepEqual(await pose(), poseBefore, 'goal scrolling moved the camera');
  assert.ok(await evaluate(`${goal}.scrollTop + ${goal}.clientHeight >= ${goal}.scrollHeight - 1 &&
    !document.querySelector('[aria-label="Multiple choice question"]') && scrollY === 0`));
  await toggle(false);
  await evaluate("document.querySelector('.learning-goal-toggle').focus()");
  await key('Enter','Enter',13);
  await settleGoal(evaluate);
  assert.ok(await evaluate("document.activeElement.matches('.learning-goal-toggle[aria-expanded=true]')"));
  for (const type of ['rawKeyDown','keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:8 });
  }
  assert.ok(await evaluate(`document.activeElement === ${goal} && getComputedStyle(${goal}).outlineStyle === 'solid'`));
  for (const type of ['rawKeyDown','keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key:'PageDown',code:'PageDown',windowsVirtualKeyCode:34 });
  }
  await waitFor(`${goal}.scrollTop > 0`, 'keyboard scroll');
  for (const type of ['rawKeyDown','keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key:'Tab',code:'Tab',windowsVirtualKeyCode:9 });
  }
  await key(' ','Space',32);
  await settleGoal(evaluate);
  assert.ok(await evaluate(`document.activeElement.matches('.learning-goal-toggle[aria-expanded=false]') &&
    ${goal}.scrollTop === 0`), 'keyboard collapse restores the beginning and preserves focus');
  await toggle(true);
  await swipe({x:120,y:300},100,0);
  await waitFor(`Math.abs(presentationViewer.getYaw()-${poseBefore[0]}) > 1`, 'panorama drag outside goal');
  const beforePinch = (await pose())[2];
  const fingers = radius => [{ x:195 - radius, y:300, id:1 }, { x:195 + radius, y:300, id:2 }];
  await send('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:fingers(30) });
  await send('Input.dispatchTouchEvent', { type:'touchMove', touchPoints:fingers(100) });
  await send('Input.dispatchTouchEvent', { type:'touchEnd', touchPoints:[] });
  await waitFor(`presentationViewer.getHfov() < ${beforePinch - 1}`, 'panorama pinch outside goal');
  await send('Emulation.setTouchEmulationEnabled', { enabled:false });
  await evaluate('presentationViewer.stopMovement()');
  const hfov = (await pose())[2];
  await click('.pnlm-zoom-in');
  await waitFor(`presentationViewer.getHfov() < ${hfov - 1}`, 'zoom in');
  await evaluate("document.querySelector('.pnlm-zoom-out').focus()");
  const zoomed = (await pose())[2];
  await key('Enter','Enter',13);
  await waitFor(`presentationViewer.getHfov() > ${zoomed}`, 'keyboard zoom out');
  await click('.pnlm-compass');
  await waitFor("!!document.querySelector('.app-shell-overlays-hidden')", 'hide overlays');
  await click('.pnlm-compass');
  await waitFor("!document.querySelector('.app-shell-overlays-hidden')", 'restore overlays');
  console.log('PASS: focus, keyboard and touch scroll, wheel containment, panorama drag, zoom and overlay controls');

  await send('Emulation.setEmulatedMedia', { features: [{ name:'prefers-reduced-motion', value:'no-preference' }] });
  // Enabling motion can start the existing scene reveal over the controls.
  await settleGoal(evaluate);
  await waitFor("!document.querySelector('.particle-scene-transition')", 'scene reveal after enabling motion');
  for (const [w,h] of [[667,375],[390,844],[390,720],[390,844],[512,768],[640,400]]) {
    await viewport(w,h,true);
    await settleGoal(evaluate);
    await verify('resize ' + w, true, true, true);
  }
  await evaluate("document.documentElement.style.fontSize = '140%'");
  for (const [w,h] of [[390,844],[667,375],[568,320]]) {
    await viewport(w,h,true);
    await settleGoal(evaluate);
    await verify('140% text ' + w, true, true, true);
  }
  await evaluate("document.documentElement.style.fontSize = ''");
  await viewport(1280,800);
  await settleGoal(evaluate);
  await send('Emulation.setPageScaleFactor', { pageScaleFactor:2 });
  await waitFor('Math.abs(visualViewport.scale - 2) < 0.01', '2x visual zoom');
  await settleGoal(evaluate);
  await verify('2x visual zoom', true, true, true);
  await send('Emulation.setPageScaleFactor', { pageScaleFactor:1 });
  await settleGoal(evaluate);
  const beforeScale = await evaluate('devicePixelRatio');
  await send('Input.dispatchKeyEvent', {type:'rawKeyDown',key:'+',code:'Equal',modifiers:4,windowsVirtualKeyCode:187});
  await send('Input.dispatchKeyEvent', {type:'keyUp',key:'+',code:'Equal',modifiers:4,windowsVirtualKeyCode:187});
  await settleGoal(evaluate);
  if (await evaluate('devicePixelRatio') !== beforeScale) {
    await verify('browser zoom',true,true,true);
    console.log('PASS: native browser zoom');
  } else console.log('Native browser zoom unavailable in headless Chrome. Visual zoom and reflow were simulated.');
  await send('Emulation.setEmulatedMedia', { features:[{ name:'prefers-reduced-motion',value:'reduce' }] });
  console.log('PASS: normal motion, viewport height changes, split-screen, 140% text and 2x simulated zoom');

  for (let i = 0; i < 3; i++) await answer('q' + i, true);
  await viewport(667,375,true);
  await settleGoal(evaluate);
  await toggle(false);
  await toggle(true);
  assert.ok(await evaluate("document.querySelector('.presentation-score-block').innerText.includes('3 / 5 correct')"));
  await verify('partial score', true, true, true);
  await click('.mode-toggle-icon-button');
  await waitFor("!!document.querySelector('[aria-label=\"Present project\"]') && !document.querySelector('.presentation-meta')", 'return to edit');
  console.log('PASS: goal expansion retains 3/5 score and real exit returns to editing');
}
