// Browser integration: real DOM events and styles; storage API is an in-memory fixture.
const { chromium } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => {
      window.chrome = {storage:{local:{get:async defaults=>defaults},onChanged:{addListener(fn){window.updateCopycat=fn;}}}};
    });
    await page.addInitScript({path:'extension/settings.js'});
    await page.addInitScript({path:'extension/content.js'});
    await page.route('http://localhost:8765/', route => route.fulfill({contentType:'text/html',body:fs.readFileSync('tests/restricted.html','utf8')}));
    await page.goto('http://localhost:8765/');
    // Selection CSS is adopted lazily; the very first real drag must still select.
    assert.equal(await page.evaluate(()=>document.adoptedStyleSheets.length),0);
    const text = await page.locator('.blocked p').boundingBox();
    await page.mouse.move(text.x + 1, text.y + text.height / 2);
    await page.mouse.down();
    await page.mouse.move(text.x + text.width - 1, text.y + text.height / 2, {steps: 5});
    await page.mouse.up();
    assert.match(await page.evaluate(()=>String(getSelection())),/curious cat copies/);
    assert.equal(await page.locator('.blocked').evaluate(el => getComputedStyle(el).userSelect),'text');
    await page.context().grantPermissions(['clipboard-read','clipboard-write'], {origin:'http://localhost:8765'});
    await page.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector('.blocked p'));
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    });
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+c' : 'Control+c');
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'The curious cat copies a little freedom.');
    await page.locator('textarea').focus();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+v' : 'Control+v');
    assert.equal(await page.locator('textarea').inputValue(),'The curious cat copies a little freedom.');
    const events = async () => page.locator('textarea').evaluate(el => { el.value ||= 'text'; el.select(); return ['copy','cut','paste','contextmenu','selectstart'].map(type=>el.dispatchEvent(new Event(type,{bubbles:true,cancelable:true}))); });
    // Right-click is off by default, so the page's own contextmenu blocker still runs.
    assert.deepEqual(await events(), [true,true,true,false,true]);
    await page.evaluate(() => window.updateCopycat({menu:{newValue:true}},'local'));
    assert.deepEqual(await events(), [true,true,true,true,true]);
    await page.evaluate(() => window.updateCopycat({sites:{newValue:{'localhost':false}}},'local'));
    assert.equal(await page.locator('.blocked').evaluate(el=>getComputedStyle(el).userSelect),'none');
    assert.deepEqual(await events(),[false,false,false,false,false]);
    const popup = await browser.newPage();
    await popup.addInitScript(() => {
      const store = {copy:true,paste:true,sites:{}};
      window.chrome = {
        tabs:{query:async()=>[{id:1,url:'https://example.com/page'}],reload:async()=>{},
          sendMessage:async(id,message)=>{window.tabMessages=(window.tabMessages||[]).concat([message]);
            return message.type==='copycat-stats'?{ready:true,stats:{copy:2,select:0,menu:0,paste:0,editor:0,autofill:0},editors:['CodeMirror 6'],blockers:{listeners:{copy:1,menu:2},inline:1,css:3,autocomplete:0}}:{ok:true};}},
        runtime:{connect:()=>({onMessage:{addListener(fn){window.progress=fn;}}}),sendMessage:async message=>{
          if(message.type==='typing-text')return {text:'Typing from the popup.'};
          if(message.type==='typing-start'){window.lastTyping=message;return {ok:true};}
          return {state:'idle',message:'Ready'};
        }},
        storage:{local:{get:async defaults=>({...defaults,...store}),set:async changes=>Object.assign(store,changes)},
          session:{get:async d=>({...d,...window.sessionStore}),set:async c=>Object.assign(window.sessionStore,c)}}
      };
      window.sessionStore={};
      window.testStore=store;
      window.close=()=>{window.closedByTest=true;};
    });
    await popup.route('http://popup.test/**', route => {
      const path = new URL(route.request().url()).pathname;
      const file = 'extension' + path;
      route.fulfill({contentType:path.endsWith('.css')?'text/css':path.endsWith('.js')?'text/javascript':path.endsWith('.png')?'image/png':'text/html',body:fs.readFileSync(file)});
    });
    await popup.goto('http://popup.test/popup.html');
    await popup.locator('#enabled:not([disabled])').waitFor();
    assert.equal(await popup.locator('#site').textContent(),'example.com');
    await popup.locator('#enabled').uncheck();
    await popup.waitForFunction(()=>window.testStore.sites['example.com']===false);
    await popup.locator('#paste').uncheck();
    await popup.waitForFunction(()=>window.testStore.paste===false);
    // Site scope writes a per-feature override instead of the global switch.
    await popup.locator('#enabled').check();
    await popup.locator('input[name=scope][value=site]').check();
    assert.equal(await popup.locator('#menu').isChecked(), false, 'right-click starts off');
    await popup.locator('#menu').check();
    await popup.waitForFunction(()=>window.testStore.sites['example.com']?.menu===true);
    assert.notEqual(await popup.evaluate(()=>window.testStore.menu),true);
    assert.equal(await popup.locator('#reset-site').isVisible(),true);
    await popup.locator('#reset-site').click();
    await popup.waitForFunction(()=>window.testStore.sites['example.com']===true);
    await popup.locator('#speed').selectOption('30');
    await popup.waitForFunction(()=>window.testStore.typing?.cps===30);
    await popup.locator('#type-text').fill('x'.repeat(300));
    assert.match(await popup.locator('#type-meta').textContent(),/300 \/ 20,000 characters · about 10s/);
    assert.equal(await popup.locator('#details').isVisible(),true);
    // Details: restrictions found and shielded actions.
    assert.equal(await popup.locator('#details').textContent(),'Restrictions found: 1 copy · 2 right-click · 1 inline handler · 3 no-select styles. Shielded: 2 copy. Editor: CodeMirror 6 (paste adapter on).');
    // Autofill switch.
    await popup.locator('input[name=scope][value=global]').check();
    await popup.locator('#autofill').check();
    await popup.waitForFunction(()=>window.testStore.autofill===true);
    // Session-only snippets: save, dedupe, load, delete.
    await popup.locator('#type-text').fill('first snippet\nsecond line');
    await popup.locator('#snippet-save').click();
    await popup.locator('#type-text').fill('another');
    await popup.locator('#snippet-save').click();
    await popup.locator('#snippet-save').click();
    await popup.waitForFunction(()=>window.sessionStore.snippets?.length===2);
    assert.deepEqual(await popup.evaluate(()=>window.sessionStore.snippets),['another','first snippet\nsecond line']);
    await popup.locator('#snippets button',{hasText:'first snippet'}).click();
    assert.equal(await popup.locator('#type-text').inputValue(),'first snippet\nsecond line');
    await popup.getByRole('button',{name:'Delete snippet 1'}).click();
    await popup.waitForFunction(()=>window.sessionStore.snippets.length===1);
    // Deleting by keyboard keeps focus: on the next snippet, then the heading.
    assert.equal(await popup.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Delete snippet 1');
    await popup.keyboard.press('Enter');
    await popup.waitForFunction(()=>document.activeElement.id==='snippets-title');
    await popup.locator('#type-text').fill('Typing from the popup.');
    await popup.locator('#type-start').click();
    await popup.waitForFunction(()=>window.closedByTest);
    assert.equal(await popup.evaluate(()=>window.lastTyping.text),'Typing from the popup.');
    assert.equal(await popup.locator('#type-text').inputValue(),'');
    // Progress is exposed, spoken in coarse steps, and a failed run offers its text back.
    const spoken = await popup.evaluate(async()=>{
      const said=[];new MutationObserver(()=>said.push(document.getElementById('type-live').textContent)).observe(document.getElementById('type-live'),{childList:true});
      window.progress({state:'countdown',sent:0,total:100,message:'Starting in 2 seconds…'});
      window.progress({state:'countdown',sent:0,total:100,message:'Starting in 1 seconds…'});await 0;
      for(let sent=0;sent<=60;sent++){window.progress({state:'typing',sent,total:100,cps:10,eta:5,message:`Typing ${sent}`});await 0;}
      return said;
    });
    assert.deepEqual(spoken,['Starting in 2 seconds…','Typing started','25% typed','50% typed']);
    assert.equal(await popup.getByRole('progressbar',{name:'Typing progress'}).getAttribute('aria-valuenow'),'60');
    assert.equal(await popup.locator('#type-restore').isVisible(),false);
    await popup.evaluate(()=>window.progress({state:'error',sent:60,total:100,message:'Focus moved.',held:true}));
    assert.equal(await popup.locator('#type-live').textContent(),'Focus moved.');
    await popup.locator('#type-restore').click();
    await popup.waitForFunction(()=>document.getElementById('type-text').value==='Typing from the popup.');
    assert.equal(await popup.locator('#type-restore').isVisible(),false);
    // A draft typed since is kept after the restored text.
    await popup.evaluate(()=>{document.getElementById('type-text').value='A new draft';document.getElementById('type-restore').hidden=false;document.getElementById('type-restore').click();document.getElementById('type-restore').click();});
    await popup.waitForFunction(()=>document.getElementById('type-text').value==='Typing from the popup.\nA new draft');
    await popup.locator('#type-text').fill('Typing from the popup.');
    // Picker button asks the top frame to start picking, then closes.
    await popup.evaluate(()=>{window.closedByTest=false;});
    await popup.locator('#pick').click();
    await popup.waitForFunction(()=>window.closedByTest);
    assert.equal(await popup.evaluate(()=>window.tabMessages.at(-1).type),'start-picker');
    // Options page: rules, typing defaults, import validation.
    const options = await browser.newPage();
    await options.addInitScript(() => {
      const store = {version:2,copy:true,select:true,menu:true,paste:true,sites:{'example.com':false},typing:{cps:12,countdown:5,exact:true},theme:'system'};
      window.chrome = {runtime:{getManifest:()=>({version:'2.0.0'})},tabs:{create:async()=>{}},
        storage:{local:{get:async()=>JSON.parse(JSON.stringify(store)),set:async changes=>{if(window.failSaves)throw Error('disk full');Object.assign(store,changes);},clear:async()=>{for(const k in store)delete store[k];}}}};
      window.testStore=store;
    });
    await options.route('http://popup.test/**', route => {
      const path = new URL(route.request().url()).pathname;
      route.fulfill({contentType:path.endsWith('.css')?'text/css':path.endsWith('.js')?'text/javascript':path.endsWith('.png')?'image/png':'text/html',body:fs.readFileSync('extension' + path)});
    });
    await options.goto('http://popup.test/options.html');
    await options.locator('.rules li').first().waitFor();
    assert.equal(await options.locator('.rules .host').textContent(),'example.com');
    await options.locator('#rule-host').fill('https://www.School.edu/class/1');
    await options.locator('#rule-state').selectOption('on');
    await options.locator('#add-rule button').click();
    await options.waitForFunction(()=>window.testStore.sites['www.school.edu']===true);
    // With two rules, the filter appears and narrows the list.
    await options.locator('#rule-filter').fill('school');
    assert.deepEqual(await options.locator('.rules .host').allTextContents(),['www.school.edu']);
    assert.equal(await options.locator('#rule-count').textContent(),'1 of 2 rules');
    await options.locator('#rule-filter').fill('zzz');
    assert.equal(await options.locator('#no-matches').isVisible(),true);
    await options.locator('#rule-filter').fill('');
    await options.locator('#rule-host').fill('not a domain!');
    await options.locator('#add-rule button').click();
    assert.match(await options.locator('#rule-error').textContent(),/Enter a domain/);
    await options.getByRole('button',{name:'Remove rule for example.com'}).click();
    await options.waitForFunction(()=>!('example.com' in window.testStore.sites));
    assert.equal(await options.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Remove rule for www.school.edu','focus moves to the next rule');
    // One rule left: the filter hides, unless it is in use.
    assert.equal(await options.locator('#rules-head').isVisible(),false);
    await options.evaluate(()=>{const f=document.getElementById('rule-filter');f.value='zzz';f.dispatchEvent(new Event('input'));});
    assert.equal(await options.locator('#rule-filter').isVisible(),true);
    await options.locator('#rule-filter').fill('');
    await options.locator('#countdown').selectOption('0');
    await options.waitForFunction(()=>window.testStore.typing.countdown===0);
    await options.locator('#theme').selectOption('dark');
    await options.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
    await options.locator('#import').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{"copy":false}')});
    await options.locator('#backup-error', {hasText:'not a Copycat settings file'}).waitFor();
    await options.locator('#import').setInputFiles({name:'good.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({app:'copycat',paste:false,sites:{'a.com':false}}))});
    await options.waitForFunction(()=>window.testStore.paste===false&&window.testStore.sites['a.com']===false);
    assert.equal(await options.locator('#paste').isChecked(),false);
    // Import opens from the keyboard.
    await options.locator('#import-button').focus();
    // Headless Chrome on Linux doesn't report the file dialog, so watch the input it opens from.
    await options.evaluate(()=>document.getElementById('import').addEventListener('click',event=>{event.preventDefault();window.importOpened=event.target.type;},{once:true}));
    await options.keyboard.press('Enter');
    await options.waitForFunction(()=>window.importOpened==='file');
    // A save that fails says so, and the switch goes back to what is stored.
    await options.evaluate(()=>{window.failSaves=true;});
    await options.locator('#copy').click();
    await options.locator('#save-error',{hasText:'disk full'}).waitFor();
    assert.equal(await options.locator('#copy').isChecked(),true);
    await options.evaluate(()=>{window.failSaves=false;});
    await options.locator('#copy').click();
    await options.waitForFunction(()=>window.testStore.copy===false);
    assert.equal(await options.locator('#save-error').isVisible(),false);
    // Names that aren't one site are added with a note about what they cover.
    const add = async host => { await options.locator('#rule-host').fill(host); await options.locator('#add-rule button').click(); await options.waitForFunction(host=>host in window.testStore.sites,host); return options.locator('#rule-note').textContent(); };
    assert.match(await add('com'),/only the address/);
    assert.match(await add('co.uk'),/every site that ends in \.co\.uk/);
    assert.equal(await add('localhost'),'');
    assert.equal(await options.locator('#rule-note').isVisible(),false);
    assert.equal(await add('example.co.uk'),'');
    console.log('Browser integration passed: native copy/paste, page blockers, opt-out, CSS, popup scopes/speed/details/autofill/snippets/picker and options page (incl. rule filter).');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
