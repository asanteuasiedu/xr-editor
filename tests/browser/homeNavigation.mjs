import assert from 'node:assert/strict';

// Keep the real Supabase client and the existing auth / media mock. Only the
// project endpoint needs a stateful owner and revision for the navigation tests.
export function createHomeFixture() {
  const rows = new Map();
  return {
    rows, lists: [], writes: [], details: 0, deletes: 0,
    async respond(method, params, owner, body, response) {
      const send = (value, status = 200) => {
        response.statusCode = status;
        response.end(JSON.stringify(value));
      };
      const id = params.get('id')?.slice(3);
      const row = rows.get(id);
      if (method === 'GET' && params.get('status') === 'eq.published') {
        if (id) {
          // The server's anonymous maybeSingle reads a list. A signed-in
          // owner may select their own published record with single().
          if (params.has('user_id')) return owner && owner === row?.user_id && row.status === 'published' ? send(row) : send({}, 403);
          return send(id === this.published.id && this.published.status === 'published' ? [this.published] : []);
        }
        if (this.hold) await new Promise(resolve => { this.release = resolve; });
        const { project_data, ...summary } = this.published;
        return send([summary]);
      }
      if (method === 'GET' && !id) {
        this.lists.push({ owner, select:params.get('select') });
        if (this.failList) return send({ code:'42501', message:'permission denied' }, 403);
        return send([...rows.values()].filter(item => item.user_id === owner)
          .map(({ project_data, ...summary }) => summary));
      }
      if (method === 'GET') {
        this.details++;
        return row?.user_id === owner ? send(row) : send({}, 403);
      }
      if (method === 'DELETE') { this.deletes++; return send({},403); }
      const payload = JSON.parse(body);
      this.writes.push({ method, owner, id:id ?? payload.id, expected:params.get('updated_at') });
      if (!owner || payload.user_id !== owner) return send({},403);
      if (this.hold) await new Promise(resolve => { this.release = resolve; });
      if (this.failSave) return send({ code:'57014', message:'statement timeout' }, 503);
      if (method === 'PATCH' && (row?.user_id !== owner || params.get('user_id') !== 'eq.' + owner ||
        params.get('updated_at') !== 'eq.' + row.updated_at)) return send({code:'PGRST116'},406);
      const saved = { created_at:'2026-01-01', ...row, ...payload, updated_at:'version-' + this.writes.length };
      rows.set(saved.id, saved);
      send(saved);
    }
  };
}

export async function checkHomeNavigation({ home, send, navigate, origin, evaluate, clickText, fill, waitFor, socket }) {
  const errors = [];
  socket.addEventListener('message', event => {
    const {method,params} = JSON.parse(event.data);
    if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && ['error','warning'].includes(params.type)) {
      const message = String(params.args[0]?.value);
      if (!message.startsWith('[cloud-projects]') && (params.type === 'error' || /React|ResizeObserver|Warning:/.test(message))) errors.push(message);
    }
  });
  const logo = '.app-header .home-logo';
  const dialog = '.home-confirm:not(.panel-is-exiting)';
  const name = 'input[placeholder="My XR Project"]';
  const profile = '.user-profile-panel';
  const homeScreen = '.welcome-screen:not(.welcome-screen-exiting)';
  const exists = selector => '!!document.querySelector(' + JSON.stringify(selector) + ')';
  const visible = selector => waitFor(exists(selector), selector);
  const gone = selector => waitFor('!' + exists(selector), 'closed ' + selector);
  const click = async selector => {
    await visible(selector);
    await evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
  };
  const setValue = (selector, value) => evaluate(`(() => {
    const field=document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,${JSON.stringify(value)});
    field.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  const key = async (key, code, modifiers=0) => {
    for (const type of ['keyDown','keyUp']) {
      const text = key === 'Enter' && type === 'keyDown' ? '\r' : undefined;
      await send('Input.dispatchKeyEvent',{type,key,code:key,text,windowsVirtualKeyCode:code,modifiers});
    }
  };
  const viewport = (width,height) => send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<800});
  const settle = () => evaluate(`document.fonts.ready.then(async () => {
    await new Promise(resolve=>requestAnimationFrame(resolve));
    await Promise.allSettled([...document.querySelectorAll('.home-confirm, .home-confirm .auth-modal-card')].flatMap(el=>el.getAnimations().map(a=>a.finished)));
    await new Promise(resolve=>requestAnimationFrame(resolve));
    return true;
  })`);
  const login = async (id, password='mock-password') => {
    await visible('.auth-modal-form');
    assert.ok(await fill('Email', id+'@example.test'));
    assert.ok(await fill('Password',password));
    assert.ok(await clickText('Log In'));
  };
  const openProject = async () => {
    if (!await evaluate(exists(profile))) await click('[aria-label="Profile"]');
    await click('.profile-experience-card-button');
    await visible(name);
    await gone(profile);
  };
  const closeProfile = async () => { await click('[aria-label="Close profile panel"]'); await gone(profile); };
  const confirmHome = async () => {
    await visible(logo);
    await evaluate(`document.querySelector('.app-header .home-logo').focus()`);
    await key('Enter',13);
    await visible(dialog);
    assert.ok(await evaluate("document.activeElement.textContent.trim() === 'Cancel'"));
  };
  const cancel = async () => {
    await key('Escape',27);
    await gone('.home-confirm');
    assert.ok(await evaluate("document.activeElement.matches('.app-header .home-logo')"));
  };

  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await viewport(1440,900);
  await navigate(origin);
  await visible(homeScreen);
  await evaluate("localStorage.setItem('xr-editor.edit-walkthrough-dismissed.v1','1'); window.firstSphere = document.querySelector('.particle-sphere-canvas'); true");
  await setValue('#creation-onboarding-prompt','Keep this prompt');
  await click('.welcome-brand .home-logo');
  assert.ok(await evaluate("firstSphere === document.querySelector('.particle-sphere-canvas') && document.querySelector('#creation-onboarding-prompt').value === 'Keep this prompt'"));
  await click('.welcome-sign-in');
  await login('student-a','wrong');
  await visible('.auth-modal-form .auth-modal-status-error');
  await click('[aria-label="Close authentication panel"]');
  await gone('.auth-modal-form');
  assert.equal(home.lists.length,0);
  await click('.welcome-sign-in');
  await login('student-a');
  await visible(profile);
  await waitFor("document.body.innerText.includes('No saved experiences yet')",'empty profile');
  assert.equal(home.lists.length,1);
  await closeProfile();
  await evaluate(`(() => {
    const channel = new BroadcastChannel('sb-127-auth-token');
    channel.postMessage({event:'TOKEN_REFRESHED',session:JSON.parse(localStorage.getItem('sb-127-auth-token'))});
    channel.close();
  })()`);
  await settle();
  assert.ok(!await evaluate(exists(profile)));
  assert.equal(home.lists.length,1);
  console.log('PASS: home prompt, failed login, cancellation, intentional profile once, token renewal and empty state');

  await click('[aria-label="Select a location from our catalog"]');
  await click('.scene-library-button');
  await visible(name);
  await setValue(name,'Local class');
  await waitFor("document.body.innerText.includes('Saved locally')",'local autosave');
  await visible('.pnlm-render-container canvas');
  await evaluate("window.editorCanvas = document.querySelector('.pnlm-render-container canvas'); true");
  await confirmHome();
  await key('Tab',9,8);
  assert.ok(await evaluate("document.activeElement.textContent.includes('Save & return home')"));
  await key('Tab',9);
  assert.ok(await evaluate("document.activeElement.textContent === 'Cancel'"));
  await evaluate("document.querySelector('.app-header .home-logo').click()");
  assert.equal(await evaluate("document.querySelectorAll('.home-confirm').length"),1);
  for (const scale of [100,135]) {
    await evaluate("document.documentElement.style.fontSize = '"+scale+"%'");
    for (const [w,h] of [[1440,900],[1024,768],[768,1024],[390,844],[375,667],[667,375],[568,320]]) {
      await viewport(w,h);
      await settle();
      const layout = await evaluate(`(() => {
        const card=document.querySelector('.home-confirm .auth-modal-card');
        const box=card.getBoundingClientRect();
        const buttons=[...card.querySelectorAll('button')];
        return box.top>=0 && box.bottom<=innerHeight+1 && box.right<=innerWidth && box.left>=0 &&
          card.scrollWidth<=card.clientWidth+1 && buttons.length===3 && buttons.every((b,i)=>{
            b.scrollIntoView({block:'nearest'});
            const r=b.getBoundingClientRect();
            return r.height>=44 && r.top>=box.top && r.bottom<=box.bottom+1 &&
              b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) &&
              buttons.slice(i+1).every(other=>{const s=other.getBoundingClientRect();return r.right<=s.left||r.bottom<=s.top});
          });
      })()`);
      assert.ok(layout,'dialog geometry '+w+'x'+h+' at '+scale+'%');
    }
  }
  await evaluate("document.documentElement.style.fontSize = ''");
  await viewport(1440,900);
  await cancel();
  assert.ok(await evaluate("window.editorCanvas && window.editorCanvas === document.querySelector('.pnlm-render-container canvas') && document.querySelector('[placeholder=\"My XR Project\"]').value==='Local class'"));
  assert.equal(home.writes.length,0);
  console.log('PASS: rapid logo activation, focus trap, Escape, preserved viewer, 14 accessible dialog layouts');

  home.failSave=true;
  await confirmHome();
  await clickText('Save & return home');
  await visible('.home-confirm [role=alert]');
  assert.ok(await evaluate(exists(name)));
  home.failSave=false;
  home.hold=true;
  await evaluate("const saveHome = document.querySelector('.home-confirm .ui-button-primary'); saveHome.focus(); saveHome.click(); saveHome.click()");
  await visible('.home-confirm [role=status]');
  assert.ok(await evaluate("document.activeElement.textContent.trim()==='Cancel'"));
  const waitForRequest = async () => {
    for (let i=0; i<100 && !home.release; i++) await new Promise(resolve=>setTimeout(resolve,50));
    assert.ok(home.release);
  };
  const release = async () => {
    await waitForRequest();
    home.hold=false;
    home.release();
    home.release=null;
  };
  await release();
  await visible(homeScreen);
  await gone(dialog);
  assert.equal(home.writes.length,2);
  assert.equal(home.writes[0].id,home.writes[1].id);
  assert.equal(home.rows.size,1);
  assert.equal(home.lists.length,1);
  assert.ok(await evaluate("!!localStorage.getItem('sb-127-auth-token') && !document.querySelector('.pnlm-render-container canvas,.user-profile-panel')"));
  const saved=[...home.rows.values()][0];
  assert.equal(saved.status,'draft');
  assert.equal(saved.title,'Local class');
  await openProject();
  await setValue(name,'Edit then revert');
  await waitFor("document.body.innerText.includes('Saved locally')",'checkpoint intermediate edit');
  await setValue(name,'Local class');
  await click(logo);
  await visible(homeScreen);
  assert.ok(!await evaluate(exists(dialog)));
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('xr-editor.local-draft.v2:user:student-a:project:'+localStorage.getItem('xr-editor.local-draft.v2:user:student-a:current'))).name"),'Local class');
  await openProject();
  await setValue(name,'Discard this');
  await waitFor("document.body.innerText.includes('Saved locally')",'changed draft');
  await confirmHome();
  await clickText('Discard changes');
  await visible(homeScreen);
  assert.equal(home.deletes,0);
  assert.equal(home.writes.length,2);
  assert.ok(await evaluate("!localStorage.getItem('xr-editor.local-draft.v2:user:student-a:current')"));
  await send('Page.reload');
  await visible(homeScreen);
  await visible('[aria-label="Profile"]');
  assert.ok(!await evaluate(exists(profile)));
  await openProject();
  assert.equal(await evaluate("document.querySelector('[placeholder=\"My XR Project\"]').value"),'Local class');
  console.log('PASS: failed save, single retry, no logout, clean navigation, scoped discard, reload and reopen');

  await setValue('textarea[placeholder^="What should learners"]','New learning goal');
  await confirmHome();
  home.hold=true;
  await clickText('Save & return home');
  await visible('.home-confirm [role=status]');
  await setValue(name,'Newer changes');
  await release();
  await waitFor("document.querySelector('.home-confirm [role=alert]')?.innerText.includes('New changes')",'changed revision retained');
  await clickText('Cancel');
  await gone(dialog);
  home.hold=true;
  await click('[aria-label="Update Saved Project"]');
  await click(logo);
  await visible('.home-busy');
  assert.ok(!await evaluate(exists(dialog)));
  await release();
  await waitFor("document.body.innerText.includes('Saved to Account')",'existing save finishes');
  assert.equal(home.rows.size,1);
  assert.equal(home.rows.get(saved.id).title,'Newer changes');
  assert.equal(home.rows.get(saved.id).project_data.projectObjective,'New learning goal');
  await send('Page.reload');
  await visible(name);
  await click(logo);
  await visible(homeScreen);
  assert.ok(!await evaluate(exists(dialog)));
  await openProject();
  await setValue(name,'Stay in editor');
  await confirmHome();
  home.hold=true;
  await clickText('Save & return home');
  await visible('.home-confirm [role=status]');
  await cancel();
  await release();
  await waitFor("document.body.innerText.includes('Saved to Account')",'save completed after navigation cancellation');
  assert.ok(!await evaluate(exists(homeScreen)));
  await setValue(name,'Unsaved edit');
  await waitFor("document.body.innerText.includes('Saved locally')",'autosave before restore');
  await send('Page.reload');
  await waitFor("document.querySelector('[placeholder=\"My XR Project\"]')?.value === 'Unsaved edit'",'restore dirty draft');
  await confirmHome();
  home.rows.get(saved.id).updated_at='newer-server-revision';
  await clickText('Save & return home');
  await visible('.home-confirm [role=alert]');
  assert.equal(home.rows.get(saved.id).title,'Stay in editor');
  await clickText('Discard changes');
  await visible(homeScreen);
  await click('[aria-label="Profile"]');
  await click('[aria-label="Log out"]');
  await visible('.welcome-sign-in');
  console.log('PASS: in-flight changes, busy guard, clean and dirty recovery, revision conflicts');

  await viewport(390,844);
  await click('[aria-label="Select a location from our catalog"]');
  await click('.scene-library-button');
  await visible('.presentation-meta');
  await gone('.welcome-screen');
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  const point=await evaluate("(() => {const b=document.querySelector('.app-header .home-logo').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()");
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
  await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await visible(dialog);
  await clickText('Sign in to save');
  await login('student-b','wrong');
  await visible('.auth-modal-form .auth-modal-status-error');
  await click('[aria-label="Close authentication panel"]');
  await visible(dialog);
  await clickText('Cancel');
  await gone(dialog);
  assert.ok(await evaluate(exists('.presentation-meta')));
  await click(logo);
  await clickText('Sign in to save');
  const reads = home.lists.length;
  await login('student-b');
  await visible(homeScreen);
  await visible('[aria-label="Profile"]');
  assert.equal(home.lists.length,reads);
  assert.equal(home.writes.at(-1).owner,'student-b');
  assert.equal(home.writes.at(-1).method,'POST');
  assert.equal(home.rows.size,2);
  assert.ok(!await evaluate(exists(profile)));
  await click('[aria-label="Profile"]');
  await visible('.profile-experience-card-button');
  assert.ok(!await evaluate("document.body.innerText.includes('Stay in editor') || document.body.innerText.includes('Newer changes')"));
  await click('[aria-label="Log out"]');
  await visible('.welcome-sign-in');
  home.failList=true;
  await click('.welcome-sign-in');
  await login('student-a');
  await visible('.user-profile-panel .auth-modal-status-error');
  home.failList=false;
  const extra={...home.rows.get(saved.id),id:'additional-project',title:'Other project'};
  home.rows.set(extra.id,extra);
  await click('[aria-label="Refresh projects"]');
  await waitFor("document.querySelectorAll('.profile-experience-card-button').length === 2",'retried projects');
  await closeProfile();
  assert.ok(home.lists.every(q=>q.owner && !/project_data|\*/.test(q.select)));
  assert.equal(home.details,4);
  assert.equal(home.deletes,0);
  console.log('PASS: guest touch, cancel auth and resume saving, owner isolation, profile error/retry and metadata-only login');

  await click('[aria-label="Profile"]');
  await click('[aria-label="Log out"]');
  await visible('.welcome-sign-in');
  await viewport(667,375);
  const writes = home.writes.length;
  await evaluate(`(async () => {
    const canvas=document.createElement('canvas');
    canvas.width=512; canvas.height=256;
    const blob=await new Promise(resolve=>canvas.toBlob(resolve));
    const transfer=new DataTransfer();
    transfer.items.add(new File([blob],'guest-360.png',{type:'image/png'}));
    const input=document.querySelector('.welcome-prompt input[type=file]');
    input.files=transfer.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await gone('.welcome-screen');
  await visible('.presentation-meta');
  await waitFor("!!localStorage.getItem('xr-editor.local-draft.v2:guest:current')",'guest autosave');
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  await click(logo);
  await visible(dialog);
  await settle();
  assert.ok(await evaluate("document.querySelector('.home-confirm').innerText.includes('abandon this unsaved experience')"));
  await clickText('Discard changes');
  await visible(homeScreen);
  await gone('.home-confirm');
  await waitFor("document.activeElement.matches('.welcome-brand .home-logo')",'home focus');
  assert.ok(await evaluate("!localStorage.getItem('xr-editor.local-draft.v2:guest:current')"));
  assert.equal(home.writes.length,writes);
  assert.equal(home.deletes,0);
  console.log('PASS: uploaded guest panorama, explicit discard, animated return and home focus');

  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await viewport(1440,900);
  home.published={...saved, id:'public', status:'published', user_id:'creator', title:'Public example'};
  await click('[aria-label="Explore"]');
  await click('.explore-project-card .profile-experience-card-button');
  await visible('.presentation-meta');
  await gone('.welcome-screen');
  home.hold=true;
  await click('[aria-label="Explore"]');
  await waitForRequest();
  await click('[aria-label="Close Explore"]');
  await gone('[aria-label="Close Explore"]');
  await release();
  await click(logo);
  await visible(homeScreen);
  assert.ok(!await evaluate(exists(dialog)));
  assert.equal(home.writes.length,writes);
  assert.ok(await evaluate("!localStorage.getItem('xr-editor.local-draft.v2:guest:current')"));
  assert.deepEqual(errors,[]);
  console.log('PASS: read-only public experience returns home after closing a pending Explore request');
}
