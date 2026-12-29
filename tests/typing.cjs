// Run the real service-worker controller against Chrome's actual CDP input.
// Extension transport is mocked; insertion, focus, and DOM updates are real.
const {chromium} = require('@playwright/test');
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const event = () => ({listeners:[],addListener(fn){this.listeners.push(fn);},fire(...args){this.listeners.forEach(fn=>fn(...args));}});
(async () => {
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  const page=await browser.newPage();
  await page.route('http://localhost:8767/',route=>route.fulfill({contentType:'text/html',body:'<title>Typing test</title><textarea id="one"></textarea><textarea id="two"></textarea><input id="password" type="password">'}));
  await page.route('http://localhost:8767/ace.js',route=>route.fulfill({contentType:'text/javascript',body:fs.readFileSync(require.resolve('ace-builds/src-noconflict/ace.js'))}));
  await page.goto('http://localhost:8767/');
  await page.locator('body').evaluate(body=>{const div=document.createElement('div');div.id='ace';div.style='width:800px;height:240px';body.appendChild(div);});
  await page.addScriptTag({url:'http://localhost:8767/ace.js'});
  await page.evaluate(()=>{window.editor=ace.edit('ace');editor.session.setUseWorker(false);editor.setValue('',-1);});
  const cdp=await page.context().newCDPSession(page);
  let clock=0;
  let attached=false;
  const commands=[];
  const chrome={runtime:{id:'test',getURL:p=>'chrome-extension://test/'+p,onMessage:event()},
   tabs:{sendMessage:async()=>undefined,get:async()=>({id:1,active:true,url:page.url()}),onActivated:event(),onUpdated:event(),onRemoved:event()},
   commands:{onCommand:event()},action:{setBadgeText:async()=>{}},
   debugger:{onDetach:event(),attach:async()=>{assert.equal(attached,false);attached=true;},detach:async()=>{attached=false;chrome.debugger.onDetach.fire({tabId:1});},
    sendCommand:async(target,name,args)=>{commands.push(name);return cdp.send(name,args);}}};
  class Clock extends Date { static now(){return clock;} }
  let stored={};
  chrome.storage={local:{get:async()=>JSON.parse(JSON.stringify(stored)),set:async c=>Object.assign(stored,c)}};
  chrome.runtime.onConnect=event();
  const context=vm.createContext({chrome,URL,Date:Clock,setInterval:(...a)=>setInterval(...a).unref(),clearInterval,clearTimeout,setTimeout(fn,ms){return ms>60000?setTimeout(fn,ms).unref():setTimeout(()=>{clock+=ms;fn();},1);}});
  context.importScripts=file=>vm.runInContext(fs.readFileSync('extension/'+file,'utf8'),context);
  vm.runInContext(fs.readFileSync('extension/background.js','utf8'),context);
  const message=msg=>new Promise(resolve=>chrome.runtime.onMessage.listeners[0](msg,{id:'test',url:'chrome-extension://test/popup.html'},resolve));
  const until=async predicate=>{for(let i=0;i<1000;i++){const result=await message({type:'typing-status'});if(predicate(result))return result;await new Promise(r=>setTimeout(r,5));}throw Error('Typing did not finish');};
  await page.locator('#one').focus();
  const text='Symmetric encryption is fast and efficient for large data but suffers from difficult secure key distribution and poor scalability for many users.';
  assert.equal((await message({type:'typing-start',tabId:1,text})).ok,true);
  assert.equal((await message({type:'typing-start',tabId:1,text:'duplicate'})).ok,false);
  const complete=await until(s=>s.state==='done'||s.state==='error');
  assert.equal(complete.state,'done',complete.message);
  assert.equal(await page.locator('#one').inputValue(),text);
  assert.equal(attached,false);
  await page.evaluate(()=>editor.focus());
  await message({type:'typing-start',tabId:1,text});
  const aceResult=await until(s=>s.state==='done'||s.state==='error');
  assert.equal(aceResult.state,'done',aceResult.message);
  assert.equal(await page.evaluate(()=>editor.getValue()),text);
  await page.locator('#one').fill('');await page.locator('#one').focus();
  await message({type:'typing-start',tabId:1,text:'first\nsecond 🙂'});
  assert.equal((await until(s=>s.state==='done'||s.state==='error')).state,'done');
  assert.equal(await page.locator('#one').inputValue(),'first\nsecond 🙂');
  await message({type:'typing-start',tabId:1,text:'must not type'});
  await message({type:'typing-stop'});
  assert.equal((await until(s=>s.state==='stopped')).sent,0);
  await page.locator('#password').focus();
  await message({type:'typing-start',tabId:1,text:'secret'});
  assert.equal((await until(s=>s.state==='error')).sent,0);
  assert.equal(await page.locator('#password').inputValue(),'');
  await page.locator('#one').focus();
  await message({type:'typing-start',tabId:1,text:'a'.repeat(500)});
  await until(s=>s.sent>0);
  await page.locator('#two').focus();
  assert.equal((await until(s=>s.state==='error')).state,'error');
  assert.ok((await page.locator('#two').inputValue()).length <= 1, 'At most one already in-flight character can finish during a focus change');
  await page.locator('#one').focus();
  await message({type:'typing-start',tabId:1,text:'tab switch'});
  chrome.tabs.onActivated.fire({tabId:2});
  assert.equal((await until(s=>s.state==='stopped')).sent,0);
  // Exact mode: Ace auto-indent and bracket auto-closing are paused, then restored.
  const code='function f(x) {\n  if (x) {\n    return [x, "y"];\n  }\n}';
  await page.evaluate(()=>{editor.setValue('',-1);editor.focus();});
  await message({type:'typing-start',tabId:1,text:code});
  const exact=await until(s=>s.state==='done'||s.state==='error');
  assert.equal(exact.state,'done',exact.message);
  assert.equal(await page.evaluate(()=>editor.getValue()),code);
  assert.deepEqual(await page.evaluate(()=>[editor.getBehavioursEnabled(),editor.getOption('enableAutoIndent')]),[true,true]);
  // Without exact mode Ace's own auto-indent and auto-closing change the text.
  stored.typing={cps:12,countdown:5,exact:false};
  await page.evaluate(()=>{editor.setValue('',-1);editor.focus();});
  await message({type:'typing-start',tabId:1,text:code});
  await until(s=>s.state==='done'||s.state==='error');
  assert.notEqual(await page.evaluate(()=>editor.getValue()),code);
  // Fast speeds batch characters; the countdown setting is honored; ports get live updates.
  stored.typing={cps:100,countdown:0,exact:true};
  const updates=[];
  const port={name:'typing',sender:{id:'test',url:'chrome-extension://test/popup.html'},postMessage:m=>updates.push(m),onDisconnect:event()};
  chrome.runtime.onConnect.fire(port);
  await page.locator('#one').fill('');await page.locator('#one').focus();
  const before=commands.filter(c=>c==='Input.insertText').length;
  const startClock=clock;
  const fast=await message({type:'typing-start',tabId:1,text:'b'.repeat(300)});
  assert.equal(fast.state,'countdown');
  const fastDone=await until(s=>s.state==='done'||s.state==='error');
  assert.equal(fastDone.state,'done',fastDone.message);
  assert.equal(await page.locator('#one').inputValue(),'b'.repeat(300));
  assert.equal(commands.filter(c=>c==='Input.insertText').length-before,100,'100 chars/sec sends 3 characters per step');
  assert.ok(clock-startClock>=2900&&clock-startClock<3600,`paced at the requested speed (${clock-startClock} ms)`);
  assert.ok(updates.some(u=>u.state==='typing'&&u.sent>0&&u.eta>=0));
  assert.equal(updates.at(-1).state,'done');
  stored.typing={cps:0,countdown:0,exact:true};
  await page.locator('#one').fill('');await page.locator('#one').focus();
  await message({type:'typing-start',tabId:1,text:'instant line one\ninstant line two'});
  assert.equal((await until(s=>s.state==='done'||s.state==='error')).state,'done');
  assert.equal(await page.locator('#one').inputValue(),'instant line one\ninstant line two');
  assert.ok(commands.includes('Input.insertText'));
  assert.ok(commands.includes('Input.dispatchKeyEvent'));
  console.log('Typing passed: exact CodeHS sentence, multiline/Unicode, duplicate prevention, Stop, password exclusion, focus/tab changes, debugger cleanup, Ace exact mode, speed pacing/batching, instant mode and live port updates.');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
