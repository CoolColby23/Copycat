// Shared fixtures: a tiny static server, real editor bundles and the
// extension's page scripts as init-script source.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.ttf': 'font/ttf', '.png': 'image/png', '.svg': 'image/svg+xml' };

// Serve `routes` ({'/path': html string | () => html}) plus /ace.js, /cm5/*,
// /cm6.js and /vs/* (Monaco's AMD build) from node_modules.
function serve(port, routes) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let body, type = 'text/html';
    if (routes[url.pathname] !== undefined) {
      body = typeof routes[url.pathname] === 'function' ? routes[url.pathname](url) : routes[url.pathname];
      type = TYPES[path.extname(url.pathname)] || type;
    }
    else if (url.pathname === '/ace.js') { body = fs.readFileSync(require.resolve('ace-builds/src-noconflict/ace.js')); type = TYPES['.js']; }
    else if (url.pathname === '/cm6.js') { body = cm6Bundle(); type = TYPES['.js']; }
    else if (url.pathname.startsWith('/cm5/')) { body = fs.readFileSync(path.join(path.dirname(require.resolve('codemirror/lib/codemirror.js')), '..', url.pathname.slice(5))); type = TYPES[path.extname(url.pathname)]; }
    else if (url.pathname.startsWith('/vs/')) {
      const file = path.join(path.dirname(require.resolve('monaco-editor/package.json')), 'min', url.pathname);
      if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      body = fs.readFileSync(file); type = TYPES[path.extname(file)] || 'application/octet-stream';
    } else { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': type.startsWith('text/') ? type + '; charset=utf-8' : type });
    res.end(body);
  });
  return new Promise(resolve => server.listen(port, () => resolve(server)));
}

let cm6;
function cm6Bundle() {
  cm6 ??= esbuild.buildSync({
    stdin: {
      contents: `import {EditorView, keymap} from '@codemirror/view';
        import {EditorState} from '@codemirror/state';
        import {defaultKeymap, history, historyKeymap, undo, insertNewlineAndIndent} from '@codemirror/commands';
        import {closeBrackets, closeBracketsKeymap} from '@codemirror/autocomplete';
        import {indentOnInput} from '@codemirror/language';
        import {javascript} from '@codemirror/lang-javascript';
        window.CM = {EditorView, EditorState, keymap, defaultKeymap, history, historyKeymap, undo, closeBrackets, closeBracketsKeymap, indentOnInput, javascript, insertNewlineAndIndent};`,
      resolveDir: path.join(__dirname, '..')
    },
    bundle: true, format: 'iife', write: false, logLevel: 'silent'
  }).outputFiles[0].text;
  return cm6;
}

const pages = {
  cm5: blockPaste => `<!doctype html><title>CM5</title><link rel="stylesheet" href="/cm5/lib/codemirror.css"><div id="host"></div>
    <script src="/cm5/lib/codemirror.js"></script><script src="/cm5/mode/javascript/javascript.js"></script><script src="/cm5/addon/edit/closebrackets.js"></script>
    <script>window.cm=CodeMirror(document.getElementById('host'),{value:'',mode:'javascript',autoCloseBrackets:true,smartIndent:true,electricChars:true});
    ${blockPaste ? "cm.on('paste',(c,e)=>e.preventDefault());document.addEventListener('paste',e=>e.preventDefault(),true);" : ''}</script>`,
  cm6: blockPaste => `<!doctype html><title>CM6</title><div id="host"></div><script src="/cm6.js"></script>
    <script>const {EditorView,EditorState,keymap,defaultKeymap,history,historyKeymap,closeBrackets,closeBracketsKeymap,indentOnInput,javascript}=CM;
    window.view=new EditorView({parent:document.getElementById('host'),state:EditorState.create({doc:'',extensions:[history(),closeBrackets(),indentOnInput(),javascript(),
      keymap.of([...closeBracketsKeymap,...defaultKeymap,...historyKeymap]),
      ${blockPaste ? "EditorView.domEventHandlers({paste:()=>true})," : ''}
      EditorState.readOnly.of(false)]})});
    ${blockPaste ? "document.addEventListener('paste',e=>e.preventDefault(),true);" : ''}</script>`,
  monaco: blockPaste => `<!doctype html><title>Monaco</title><div id="host" style="width:800px;height:300px"></div>
    <script>self.MonacoEnvironment={getWorkerUrl:()=>'data:text/javascript,'};</script>
    <script src="/vs/loader.js"></script><script>require.config({paths:{vs:'/vs'}});
    require(['vs/editor/editor.main'],()=>{window.ed=monaco.editor.create(document.getElementById('host'),{value:'',language:'javascript',autoIndent:'full'});
    ${blockPaste ? "document.addEventListener('paste',e=>{e.preventDefault();e.stopPropagation();},true);" : ''}});</script>`
};

const pageScripts = ({ bridgeFirst = true } = {}) => {
  const bridge = read('extension/editor-bridge.js');
  const content = read('extension/settings.js') + '\n' + read('extension/markdown.js') + '\n' + read('extension/content.js');
  return bridgeFirst ? bridge + '\n' + content : content + '\n' + bridge;
};

module.exports = { serve, pages, read, pageScripts, cm6Bundle };
