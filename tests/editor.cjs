// Real Ace regression for CodeHS-style hidden-input editors. The exact CodeHS
// application is not available locally; storage is mocked, Ace itself is real.
const { chromium } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const sentence = 'Symmetric encryption is fast and efficient for large data but suffers from difficult secure key distribution and poor scalability for many users.';
(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript({content:`
      window.chrome = {storage:{local:{get:async defaults=>defaults},onChanged:{addListener(fn){window.updateCopycat=fn;}}}};
      ${fs.readFileSync('extension/editor-bridge.js','utf8')}
      ${fs.readFileSync('extension/settings.js','utf8')}
      ${fs.readFileSync('extension/content.js','utf8')}
    `});
    await page.route('http://localhost:8766/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/cm.js') return route.fulfill({contentType:'text/javascript',body:fs.readFileSync(require.resolve('codemirror/lib/codemirror.js'))});
      if (path === '/cm5') return route.fulfill({contentType:'text/html',body:`<!doctype html><title>CM5</title><div id="host"></div><script src="/cm.js"></script>
        <script>window.cm=CodeMirror(document.getElementById('host'),{value:''});cm.on('paste',(c,e)=>e.preventDefault());
        document.addEventListener('paste',e=>e.preventDefault(),true);</script>`});
      if (path === '/monaco') return route.fulfill({contentType:'text/html',body:`<!doctype html><title>Monaco fake</title>
        <div class="monaco-editor"><textarea id="input"></textarea></div><script>
        window.edits=[];const node=document.querySelector('.monaco-editor');
        window.monaco={editor:{getEditors:()=>[{getDomNode:()=>node,getRawOptions:()=>({readOnly:window.ro}),getSelections:()=>[{startLineNumber:1}],
          pushUndoStop(){},executeEdits(source,edits){window.edits.push({source,text:edits[0].text});}}]}};
        document.addEventListener('paste',e=>e.preventDefault(),true);</script>`});
      if (path === '/ace.js') return route.fulfill({contentType:'text/javascript',body:fs.readFileSync(require.resolve('ace-builds/src-noconflict/ace.js'))});
      return route.fulfill({contentType:'text/html',body:`<!doctype html><title>Copycat Ace regression</title>
        <div id="editor" style="width:800px;height:300px"></div><script src="/ace.js"></script>
        <script>window.editor=ace.edit('editor');editor.session.setUseWorker(false);editor.setValue('',-1);
        document.addEventListener('paste',e=>e.preventDefault());</script>`});
    });
    await page.goto('http://localhost:8766/');
    assert.equal(await page.title(),'Copycat Ace regression');
    await page.waitForFunction(()=>window.editor);
    await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin:'http://localhost:8766'});
    await page.evaluate(text=>navigator.clipboard.writeText(text), sentence);
    await page.evaluate(()=>window.editor.focus());
    const paste = () => page.keyboard.press(process.platform==='darwin'?'Meta+v':'Control+v');
    await paste();
    await page.waitForFunction(text=>window.editor.getValue()===text,sentence);
    assert.equal(await page.evaluate(()=>window.editor.getValue()),sentence);
    // Replace a selection, preserving all surrounding content and punctuation.
    await page.evaluate(()=>{editor.setValue('before OLD after',-1);editor.selection.setRange({start:{row:0,column:7},end:{row:0,column:10}});editor.focus();});
    await paste();
    await page.waitForFunction(text=>editor.getValue()===`before ${text} after`,sentence);
    await page.waitForTimeout(50); // Ace batches undo deltas at the end of the operation.
    await page.evaluate(()=>editor.undo());
    assert.equal(await page.evaluate(()=>editor.getValue()),'before OLD after');
    await page.evaluate(()=>{editor.setReadOnly(true);editor.focus();});
    await paste();
    assert.equal(await page.evaluate(()=>editor.getValue()),'before OLD after');
    await page.evaluate(()=>{editor.setReadOnly(false);window.updateCopycat({sites:{newValue:{localhost:false}}},'local');editor.setValue('',-1);editor.focus();});
    // With Copycat off the editor's own handler must receive the native paste.
    await paste();
    await page.waitForFunction(text=>editor.getValue()===text,sentence);
    // CodeMirror 5 (real library) with page and editor-level paste blockers.
    await page.goto('http://localhost:8766/cm5');
    await page.evaluate(text=>navigator.clipboard.writeText(text), sentence);
    await page.evaluate(()=>cm.focus());
    await paste();
    await page.waitForFunction(text=>cm.getValue()===text,sentence);
    await page.evaluate(()=>{cm.setValue('before OLD after');cm.clearHistory();cm.setSelection({line:0,ch:7},{line:0,ch:10});cm.focus();});
    await paste();
    await page.waitForFunction(text=>cm.getValue()===`before ${text} after`,sentence);
    await page.evaluate(()=>cm.undo());
    assert.equal(await page.evaluate(()=>cm.getValue()),'before OLD after');
    await page.evaluate(()=>{cm.setOption('readOnly',true);cm.focus();});
    await paste();
    assert.equal(await page.evaluate(()=>cm.getValue()),'before OLD after');
    // Monaco adapter against a minimal editor API fixture.
    await page.goto('http://localhost:8766/monaco');
    await page.evaluate(text=>navigator.clipboard.writeText(text), sentence);
    await page.locator('#input').focus();
    await paste();
    await page.waitForFunction(()=>window.edits.length===1);
    assert.deepEqual(await page.evaluate(()=>window.edits),[{source:'copycat',text:sentence}]);
    await page.evaluate(()=>{window.ro=true;});
    await paste();
    await page.waitForTimeout(50);
    assert.equal(await page.evaluate(()=>window.edits.length),1);
    assert.deepEqual(errors,[]);
    console.log('Editor regression passed: Ace (exact sentence, selection replacement, undo, read-only, opt-out), CodeMirror 5 (blocked paste, undo, read-only) and Monaco adapter.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
