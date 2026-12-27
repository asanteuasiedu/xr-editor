// Run with node tests/browser/passwordAuth.browser.mjs --previews [--screenshots]
// Use --previews --record for a separate clip with Chrome's default compositor.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function instrument() {
  const probe = window.previews = {
    count: 6, lists: [], details: [], webgl: 0, pending: new Set(), max: 0, observed: [new Set(), new Set()],
    draws: new Map(), duration: [], samples: 0, failed: false, frames: 0
  };
  const titles = ['Coastal habitats', 'Walking through history', 'The night sky', 'Life on the savanna',
    'Cultural landscapes', 'Exploring our oceans'];
  const request = window.fetch.bind(window);
  window.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.pathname === '/rest/v1/public_creator_profiles') return Response.json([]);
    const learner = url.pathname === '/api/published-project';
    if (!learner && url.pathname !== '/rest/v1/projects') return request(input, options);
    const query = url.searchParams;
    const published = learner || !!query.get('status');
    const rows = Array.from({length:probe.count}, (_, i) => ({
      id: 'project-' + i, title: titles[i % titles.length], user_id: published ? 'community' : 'student-a',
      updated_at:'2026-11-10', created_at:'2026-11-07', status: published || i % 2 ? 'published' : 'draft',
      ...(published ? {thumbnail_url: ['/scene-library/starry-night-moon.jpg', 'https://private.invalid/secret.jpg',
        'data:image/png;base64,not-a-thumbnail', null][i % 4]} : {})
    }));
    const id = learner ? JSON.parse(options.body).projectId : query.get('id')?.slice(3);
    if (id && published && !learner) throw new Error('Unexpected direct public detail');
    if (id) {
      probe.details.push(id);
      const project = {...rows.find(row => row.id === id), project_data:{
        id, name:'Coastal habitats', activeSceneId:'main', scenes:[{id:'main', name:'Main',
          mediaType:'image', panoramaUrl:'/scene-library/starry-night-moon.jpg', hotspots:[]}]
      }};
      // Public selection receives the projected chunk. Owner selection still uses Supabase.
      return Response.json(learner ? { chunk: JSON.stringify({ project }), nextOffset: null, version: 'a'.repeat(64) } : project);
    }
    probe.lists.push({published, select:query.get('select')});
    return Response.json(rows);
  };
  const sphere = el => el.classList.contains('particle-preview-sphere');
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, ...args) {
    if (type.includes('webgl')) probe.webgl++;
    if (sphere(this) && probe.failed) return null;
    return get.call(this, type, ...args);
  };
  const clear = CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect = function(...args) {
    if (sphere(this.canvas)) {
      const history = probe.draws.get(this.canvas) ?? [];
      history.push(performance.now());
      probe.draws.set(this.canvas, history);
    }
    return clear.apply(this, args);
  };
  const read = CanvasRenderingContext2D.prototype.getImageData;
  CanvasRenderingContext2D.prototype.getImageData = function(...args) {
    if (this.canvas.width === 24 && this.canvas.height === 12) probe.samples++;
    return read.apply(this, args);
  };
  const raf = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  window.requestAnimationFrame = callback => {
    if (callback.name !== 'renderPreviews') return raf(callback);
    const id = raf(t => {
      probe.pending.delete(id);
      const start = performance.now();
      callback(t);
      probe.duration.push(performance.now() - start);
      probe.frames++;
    });
    probe.pending.add(id);
    probe.max = Math.max(probe.max,probe.pending.size);
    return id;
  };
  window.cancelAnimationFrame = id => { probe.pending.delete(id); cancel(id); };
  for (const [i, name] of ['IntersectionObserver','ResizeObserver'].entries()) {
    window[name] = class extends window[name] {
      targets = new Set();
      observe(el, opts) {
        if (sphere(el)) { this.targets.add(el); probe.observed[i].add(el); }
        super.observe(el, opts);
      }
      unobserve(el) {
        this.targets.delete(el);
        probe.observed[i].delete(el);
        super.unobserve(el);
      }
      disconnect() {
        for (const el of this.targets) probe.observed[i].delete(el);
        this.targets.clear();
        super.disconnect();
      }
    };
  }
}

const sizes = [[1920,1080],[1440,900],[1280,800],[1024,768],[768,1024],[390,844],[375,667],[667,375],[320,568]];
const output = join(process.platform === 'darwin' ? '/private/tmp' : tmpdir(), 'udeesa-update04.1');
const screenshots = process.argv.includes('--screenshots');

export async function checkParticlePreviews({ send, navigate, origin, evaluate, clickText, fill, waitFor, socket }) {
  const errors = [];
  socket.addEventListener('message', event => {
    const {method, params} = JSON.parse(event.data);
    if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && ['error','warning'].includes(params.type))
      errors.push(params.args[0]?.value || params.type);
  });
  const canvas = '.particle-preview-sphere';
  const featured = '.external-experience-card';
  const first = featured + ' ' + canvas;
  const primary = featured + ' .profile-experience-card-button';
  const community = '.explore-project-card';
  const saved = '.profile-experience-card:not(.profile-new-project-shell)';
  const select = s => 'document.querySelector(' + JSON.stringify(s) + ')';
  const all = s => 'Array.from(document.querySelectorAll(' + JSON.stringify(s) + '))';
  const visible = s => waitFor('!!' + select(s),s);
  const click = async s => { await visible(s); await evaluate(select(s) + '.click()'); };
  const viewport = (width,height) => send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<=768});
  const motion = value => send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value}]});
  const settle = () => evaluate(`document.fonts.ready.then(async () => {
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getTiming().iterations !== Infinity).map(a=>a.finished));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    return true;
  })`);
  const shot = async name => {
    if (!screenshots) return;
    mkdirSync(output, {recursive:true});
    const {data} = await send('Page.captureScreenshot',{format:'png'});
    writeFileSync(join(output,name+'.png'),Buffer.from(data,'base64'));
  };
  const center = async (s, index=0) => evaluate(`(() => {
    const el=${all(s)}[${index}];
    const rect=el.getBoundingClientRect();
    return {x:rect.x+rect.width/2,y:rect.y+rect.height/2};
  })()`);
  const move = p => send('Input.dispatchMouseEvent',{type:'mouseMoved', ...p});
  const tap = async s => {
    await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[await center(s)]});
    await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  };
  const focus = s => evaluate(select(s)+'.focus()');
  const key = async (key,code) => {
    for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{
      type,key,code:key,windowsVirtualKeyCode:code,text:key==='Enter' && type==='keyDown'?'\r':undefined
    });
  };
  const cleanup = async () => {
    await waitFor(`!${select(canvas)} && previews.pending.size === 0 && previews.observed.every(s=>!s.size)`, 'observer and scheduler cleanup');
    assert.equal(await evaluate('previews.max'),1);
  };

  await send('Page.addScriptToEvaluateOnNewDocument',{source:'('+instrument.toString()+')()'});
  await viewport(1440,900);
  await navigate(origin);
  await click('[aria-label="Explore"]');
  await visible(community);
  await waitFor(`previews.draws.get(${select(first)})?.length > 3 && ${select(featured+' img')}?.naturalWidth`, 'sphere draws and lazy image');
  await settle();
  assert.equal(await evaluate(all(featured+' '+canvas)+'.length'),10);
  assert.equal(await evaluate(all(community+' '+canvas)+'.length'),6);
  assert.ok(await evaluate(`${all(canvas)}.every(c=>c.getAttribute('aria-hidden')==='true' && getComputedStyle(c).pointerEvents==='none')`));
  assert.equal(await evaluate(all('.external-experience-fallback canvas')+'.length'),2);
  assert.ok(await evaluate('previews.samples>0 && previews.samples<=9'));
  await shot('01-explore-idle');
  const one = await center(first), two = await center(first,1);
  const opacity = `Number(getComputedStyle(${select(featured+' img')}).opacity)`;
  const away = {x:2,y:2};
  if (process.argv.includes('--record')) {
    mkdirSync(output, {recursive:true});
    const sampleIdle = async () => {
      await evaluate('previews.draws.clear();previews.duration=[];true');
      await delay(2500);
      return evaluate(`(() => {
        const ticks = [...previews.draws.values()][0];
        return {visible:previews.draws.size, frames:ticks.length,
          fps:1000*(ticks.length-1)/(ticks.at(-1)-ticks[0]), webgl:previews.webgl};
      })()`);
    };
    const idle = {explore: await sampleIdle()};
    await move(one);
    await delay(150);
    await shot('02-displacement');
    await move(away);
    await waitFor(opacity+'===0','return before recording');
    const frames = [];
    const capture = event => {
      const { method, params } = JSON.parse(event.data);
      if (method !== 'Page.screencastFrame') return;
      frames.push(params.data);
      void send('Page.screencastFrameAck',{sessionId:params.sessionId});
    };
    socket.addEventListener('message',capture);
    await send('Page.startScreencast',{format:'jpeg', quality:92, maxWidth:1280, maxHeight:800});
    await delay(450);
    for (const location of [one, two, await center(first,2), away]) {
      await move(location);
      await delay(1400);
    }
    await send('Page.stopScreencast');
    socket.removeEventListener('message',capture);
    assert.ok(frames.length > 6);
    const data = await evaluate(`(async () => {
      const frames=${JSON.stringify(frames)};
      const image=new Image();
      image.src='data:image/jpeg;base64,'+frames[0];
      await image.decode();
      const canvas=document.createElement('canvas');
      canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
      const ctx=canvas.getContext('2d');
      const stream=canvas.captureStream(30);
      const recorder=new MediaRecorder(stream,{mimeType:'video/webm', videoBitsPerSecond:4800000});
      const chunks=[];
      const result=new Promise(resolve=>recorder.onstop=async()=>{
        const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.readAsDataURL(new Blob(chunks));
      });
      recorder.ondataavailable=event=>chunks.push(event.data);
      recorder.start();
      const started=performance.now();
      for (const [index, value] of frames.entries()) {
        image.src='data:image/jpeg;base64,'+value;
        await image.decode();
        ctx.drawImage(image,0,0);
        await new Promise(resolve=>setTimeout(resolve,started+6000*(index+1)/frames.length-performance.now()));
      }
      recorder.stop();
      stream.getTracks().forEach(t=>t.stop());
      return result;
    })()`);
    writeFileSync(join(output,'preview-motion.webm'),Buffer.from(data,'base64'));
    console.log('Recorded',frames.length,'preview frames');
    await click('[aria-label="Close Explore"]');
    await cleanup();
    await click('.welcome-sign-in');
    await visible('.auth-modal-form');
    await fill('Email','student-a@example.test');
    await fill('Password','mock-password');
    await clickText('Log In');
    await visible(saved);
    await evaluate(`${select(saved)}.scrollIntoView({block:'center'})`);
    await settle();
    idle.saved = await sampleIdle();
    console.log('Default Chrome compositor',idle);
    writeFileSync(join(output,'recording-idle.json'),JSON.stringify(idle,null,2));
    await click('[aria-label="Close profile panel"]');
    await cleanup();
    await click('[aria-label="Explore"]');
    await visible(community);
    await evaluate(`${select(community)}.scrollIntoView({block:'center'})`);
    await settle();
    await move(await center(community+' canvas'));
    await waitFor(`Number(${select(community+' img')}.style.opacity)>0`,'community reveal starting');
    assert.ok(await evaluate(`(() => {
      const pending = Number(${select(community+' img')}.style.opacity)<1;
      ${select(community+' .profile-experience-card-button')}.click();
      return pending;
    })()`));
    await waitFor('previews.details.length && !document.querySelector(".explore-panel")','selection during reveal');
    assert.deepEqual(await evaluate('previews.details'),['project-0']);
    assert.deepEqual(errors,[]);
    console.log('PASS: opening mid-reveal issues exactly one detail request');
    return;
  }
  await move(one);
  await delay(100);
  await shot('02-displacement');
  await waitFor(opacity+'===1','full reveal');
  await shot('03-revealed');
  assert.equal(await evaluate(`getComputedStyle(${select(featured+' img')}).objectFit`),'cover');
  await move(two);
  await waitFor(opacity+'===0','reassembly');
  await shot('05-fallback');
  for (const p of [one,two,one,two,one,away]) { await move(p); await delay(54); }
  await waitFor(opacity+'===0','rapid leave');
  await key('Tab',9);
  await focus(primary);
  await waitFor(opacity+'===1','keyboard reveal');
  await focus('.explore-refresh');
  await waitFor(opacity+'===0','keyboard blur');
  assert.equal(await evaluate('previews.details.length'),0);
  const changeGuestMotion = async paused => {
    await click('[aria-label="Close Explore"]');
    await cleanup();
    await click('.welcome-accessibility summary');
    await click('.welcome-accessibility input');
    await click('.welcome-accessibility summary');
    assert.equal(await evaluate("localStorage.getItem('udeesa.preview-motion-paused')"),String(paused));
    await click('[aria-label="Explore"]');
    await visible(community);
    await settle();
    await waitFor(`previews.draws.has(${select(first)}) && previews.pending.size===${paused?0:1}`,'guest motion preference in Explore');
  };
  await changeGuestMotion(true);
  await move(await center(first));
  await waitFor(opacity+'===1 && !previews.pending.size','paused inspection');
  await move(away);
  await waitFor(opacity+'===0 && !previews.pending.size','paused reassembly');
  await changeGuestMotion(false);
  await evaluate("Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))");
  await waitFor('!previews.pending.size','background pause');
  await evaluate("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))");
  await waitFor('previews.pending.size===1','resume');
  console.log('PASS: featured and community previews, pointer reversal, keyboard, pause, visibility and cleanup');

  async function exerciseCounts(card, refresh, panel) {
    const metrics = [];
    const n = all(card) + '.length';
    for (const count of [1,3,6,12,30,60,100]) {
      await evaluate('previews.count='+count);
      const lists = await evaluate('previews.lists.length');
      await click(refresh);
      await waitFor(`previews.lists.length>${lists} && ${n}===${count}`,panel+' '+count);
      await evaluate(`${select(card)}.scrollIntoView({block:'center'})`);
      await settle();
      await evaluate('previews.draws.clear();previews.duration=[];true');
      await waitFor(`previews.draws.get(${select(card+' '+canvas)})?.length >= ${count===100 ? 12 : 6}`,panel+' '+count+' rendered frames');
      const stats = await evaluate(`(() => {
        const elements=[...previews.draws.keys()];
        const area=document.querySelector('${panel} .panel-scroll-content').getBoundingClientRect();
        const offscreen=elements.filter(c=>{const b=c.getBoundingClientRect();return b.bottom<=area.top || b.top>=area.bottom});
        const times=[...previews.draws.values()].sort((a,b)=>b.length-a.length)[0] || [];
        const costs=previews.duration.sort((a,b)=>a-b);
        return {active:elements.length,offscreen:offscreen.length, scheduler:previews.pending.size,
          fps: Math.round(1000*(times.length-1)/(times.at(-1)-times[0])) || 0,
          p95: Number(costs[Math.floor(costs.length*0.95)]?.toFixed(2)), frames:times.length};
      })()`);
      assert.equal(stats.scheduler,1);
      assert.ok(stats.active>0 && stats.active<=12 && !stats.offscreen,JSON.stringify({count,...stats}));
      assert.equal(await evaluate('previews.lists.length'), lists+1);
      metrics.push({count,...stats});
    }
    console.log(panel+' measured '+JSON.stringify(metrics));
    await evaluate(`${all(card)}.at(-1).scrollIntoView({block:'end'})`);
    await settle();
    await evaluate('previews.draws.clear();true');
    await waitFor(`previews.draws.has(${all(card+' '+canvas)}.at(-1))`, 'last visible sphere');
    assert.ok(await evaluate(`previews.draws.has(${all(card+' '+canvas)}.at(-1)) && !previews.draws.has(${select(card+' '+canvas)})`));
    return metrics;
  }
  const measurements = {explore: await exerciseCounts(community,'.explore-refresh','.explore-panel')};
  await evaluate(`${select(first)}.scrollIntoView({block:'center'})`);
  await motion('reduce');
  await waitFor('!previews.pending.size','static motion');
  await settle();
  await shot('08-reduced-motion');
  await move(await center(first));
  await waitFor(opacity+'===1 && !previews.pending.size','instant reduced-motion reveal');
  await move(away);
  await motion('no-preference');
  const broken = `${all(featured)}[2]`;
  await evaluate(`${broken}.querySelector('img').dispatchEvent(new Event('error'))`);
  await waitFor(`!!${broken}.querySelector('.external-experience-fallback canvas') && !${broken}.querySelector('img')`, 'failed thumbnail fallback');
  assert.ok(await evaluate(`!${broken}.querySelector('.profile-experience-card-button').disabled`));
  await send('Emulation.setTouchEmulationEnabled',{enabled:true, maxTouchPoints:2});
  const checkLayouts = async (panel,card) => {
    for (const [width,height] of sizes) {
      await viewport(width,height);
      await evaluate(`${select(card)}.scrollIntoView({block:'center'})`);
      await settle();
      const ok = await evaluate(`(() => {
        const root=${select(panel)}, scroller=root.querySelector('.panel-scroll-content');
        const item=${select(card)}, media=item.querySelector('.profile-experience-media');
        const c=item.querySelector('canvas').getBoundingClientRect(), b=media.getBoundingClientRect();
        return root.scrollWidth<=root.clientWidth+1 && scroller.scrollWidth<=scroller.clientWidth+1 &&
          c.width>0 && c.height>0 && c.top>=b.top-1 && c.left>=b.left-1 && c.right<=b.right+1 &&
          c.bottom<=b.bottom+1 && Math.abs(c.left+c.right-b.left-b.right)<2 &&
          Math.abs(c.top+c.bottom-b.top-b.bottom)<2 && getComputedStyle(media).overflow==='hidden' &&
          !root.querySelector('button button') && item.scrollWidth<=item.clientWidth+1;
      })()`);
      assert.ok(ok,panel+' at '+width+'x'+height);
    }
    await viewport(390,844);
    await evaluate("document.documentElement.style.fontSize='135%'");
    await settle();
    assert.ok(await evaluate(`${select(panel+' .panel-scroll-content')}.scrollWidth <= ${select(panel+' .panel-scroll-content')}.clientWidth + 1`));
    await evaluate("document.documentElement.style.fontSize=''");
    await send('Emulation.setPageScaleFactor',{pageScaleFactor:2});
    await waitFor('visualViewport.scale>1.9','2x zoom');
    await send('Emulation.setPageScaleFactor',{pageScaleFactor:1});
    await settle();
  };
  await checkLayouts('.explore-panel',featured);
  const scroller = select('.explore-panel-scroll');
  await evaluate(scroller+'.scrollTop=0');
  await settle();
  await shot('06-mobile-explore');
  const toggle = '.particle-preview-toggle';
  assert.ok(await evaluate(`${select(toggle)}.offsetWidth >= 44 && ${select(toggle)}.ariaLabel.includes('Preview image')`));
  await tap(toggle);
  await waitFor(opacity+'===1','touch inspection');
  await tap(toggle);
  await waitFor(opacity+'===0','touch return');
  const start = await center(first);
  await send('Input.dispatchTouchEvent',{ type:'touchStart', touchPoints:[start] });
  for (let step=1;step<=6;step++) {
    await send('Input.dispatchTouchEvent',{ type:'touchMove', touchPoints:[{x:start.x,y:start.y-step*20}] });
    await delay(30);
  }
  await send('Input.dispatchTouchEvent',{ type:'touchEnd',touchPoints:[] });
  await waitFor(scroller+'.scrollTop>30','vertical touch scroll');
  assert.ok(await evaluate(opacity+'===0 && previews.details.length===0'));
  await click('[aria-label="Close Explore"]');
  await cleanup();
  await send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await viewport(1440,900);

  await evaluate('previews.count=6');
  await click('.welcome-sign-in');
  await visible('.auth-modal-form');
  await fill('Email','student-a@example.test');
  await fill('Password','mock-password');
  await clickText('Log In');
  await visible(saved);
  const refresh = '[aria-label="Refresh projects"]';
  await evaluate(`${select(saved)}.scrollIntoView({block:'center'})`);
  await settle();
  await shot('04-saved-projects');
  assert.equal(await evaluate(all(saved+' canvas')+'.length'),6);
  assert.ok(await evaluate(`!!document.querySelector('.profile-new-project-plus') &&
    !document.querySelector('.profile-new-project-shell canvas') &&
    !!document.querySelector('.profile-experience-status-published') &&
    !!document.querySelector('.profile-experience-status-draft') &&
    ${all(saved)}.every(el=>el.querySelectorAll('.profile-project-card-actions button').length===4)`));
  assert.equal(await evaluate(all(saved+' img')+'.length'),0);
  await click('[aria-label="Manage classrooms"]');
  await visible('.classroom-manager-panel');
  await waitFor('!previews.pending.size','obscured panel paused');
  await click('[aria-label="Close classroom manager"]');
  await waitFor('previews.pending.size===1','obscured panel resumed');
  measurements.saved = await exerciseCounts(saved,refresh,'.user-profile-panel');
  await checkLayouts('.user-profile-panel',saved);
  await evaluate(`${select(saved)}.scrollIntoView({block:'center'})`);
  await settle();
  await shot('07-mobile-saved');
  assert.ok(await evaluate(`(() => {
    const header=document.querySelector('.profile-experiences-header');
    return header.children.length===2 && header.querySelector('h3') && header.lastElementChild.matches('.profile-experience-count') &&
      document.querySelector('.user-profile-panel .panel-header-actions').childElementCount===2 &&
      !document.querySelector('.preview-motion, button[aria-label^="Pause"], button[aria-label^="Resume"]');
  })()`));
  const changeAccountMotion = async paused => {
    await click('[aria-label="Edit profile"]');
    const checkbox = '[aria-label="Account settings"] .motion-preference input';
    await visible(checkbox);
    await cleanup();
    await evaluate(`${select(checkbox)}.scrollIntoView({block:'center'})`);
    await settle();
    assert.equal(await evaluate(select(checkbox)+'.checked'),!paused);
    await click(checkbox);
    await waitFor(`${select(checkbox)}.checked===${paused} && ${select('.welcome-accessibility input')}.checked===${paused}`, 'account and guest settings agree');
    if (paused) await shot('09-account-preference');
    await click('[aria-label="Close account panel"]');
    await waitFor('!'+select(checkbox),'account settings closed');
    await click('[aria-label="Profile"]');
    await visible(saved);
    await evaluate(`${select(saved)}.scrollIntoView({block:'center'})`);
    await waitFor(`previews.draws.has(${select(saved+' canvas')}) && previews.pending.size===${paused?0:1}`, 'account motion preference in saved projects');
  };
  await changeAccountMotion(true);
  for (let i=0;i<2;i++) {
    await click('[aria-label="Close profile panel"]');
    await cleanup();
    await click('[aria-label="Profile"]');
    await visible(saved);
    await evaluate(`${select(saved)}.scrollIntoView({block:'center'})`);
    await settle();
    await waitFor(`previews.draws.has(${select(saved+' canvas')}) && !previews.pending.size`,'persisted motion setting');
  }
  await changeAccountMotion(false);
  await click('[aria-label="Close profile panel"]');
  await cleanup();
  assert.deepEqual(errors,[]);
  const network = await evaluate(`(() => {
    const resources=performance.getEntriesByType('resource');
    const images=resources.filter(r=>r.name.includes('/explore-previews/'));
    return {thumbnails:images.length, bytes:images.reduce((sum,r)=>sum+r.transferSize,0),
      originals:resources.filter(r=>/scene-library|featured-thumbnails|private[.]invalid|storage[/]v1/.test(r.name)).length,
      lists:previews.lists,details:previews.details.length,webgl:previews.webgl,max:previews.max,samples:previews.samples};
  })()`);
  assert.equal(network.originals+network.details+network.webgl,0);
  assert.ok(network.lists.every(q=>!q.select.includes('*') && !q.select.includes('project_data') && (q.published || !q.select.includes('thumbnail_url'))));
  assert.ok(network.samples <= 9);
  const summary = {...network,lists:network.lists.length};
  console.log('PASS: counts, layout, zoom, touch, saved controls, cleanup and network '+JSON.stringify(summary));
  if (screenshots) writeFileSync(join(output,'measurements.json'),JSON.stringify({...measurements,network:summary},null,2));

  await evaluate('previews.count=3;previews.failed=true');
  await click('[aria-label="Explore"]');
  await visible(community);
  await visible('.particle-preview-sphere[data-fallback]');
  await waitFor('!previews.pending.size','static renderer fallback');
  await click('[aria-label="Close Explore"]');
  await cleanup();
  await evaluate('previews.failed=false');
  await click('[aria-label="Explore"]');
  await visible(community);
  await motion('reduce');
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
  await evaluate(`${select(community)}.scrollIntoView({block:'center'})`);
  await settle();
  await tap(community+' canvas');
  await waitFor('previews.details.length===1 && !document.querySelector(".explore-panel")','one tap to open');
  await cleanup();
  assert.deepEqual(await evaluate('previews.details'),['project-0']);
  await click('.app-header .home-logo');
  await visible('.welcome-screen');
  await send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await viewport(1440,900);
  await motion('no-preference');
  await click('[aria-label="Profile"]');
  await visible(saved);
  await key('Tab',9);
  await focus(saved+' .profile-experience-card-button');
  await key('Enter',13);
  await waitFor('previews.details.length===2 && !document.querySelector(".user-profile-panel")','keyboard open');
  await cleanup();
  assert.deepEqual(await evaluate('previews.details'),['project-0','project-0']);
  assert.deepEqual(errors,[]);
  console.log('PASS: canvas failure fallback, one-tap public selection, keyboard saved selection');
}
