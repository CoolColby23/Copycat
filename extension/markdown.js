// HTML → Markdown for "Copy as Markdown". Plain script shared by the content
// script and tests. Handles headings, paragraphs, emphasis, inline code, code
// blocks (with language), links, images, nested lists, task lists, quotes,
// rules and tables (GitHub style).
(() => {
  'use strict';
  if (globalThis.CopycatMarkdown) return;
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'BUTTON', 'SELECT', 'TEXTAREA', 'svg', 'SVG']);
  const BLOCK = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'DETAILS', 'DIV', 'DL', 'DT', 'DD', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'HEADER', 'MAIN', 'NAV', 'P', 'SECTION', 'SUMMARY']);

  // Placeholders survive whitespace tidying: a hard line break, the spaces
  // that indent list continuation lines, and code blocks (their number between
  // two NULs), whose own spacing must stay exact.
  const BREAK = '\u0001';
  const INDENT = '\u0002';
  const plain = text => String(text).replace(/[\u0000-\u0002]/g, ''); // The page's own can't pose as placeholders.
  const escape = text => plain(text)
    .replace(/\\/g, '\\\\')
    .replace(/([*_`[\]])/g, '\\$1')
    // Only where it could read as a tag or an entity: "a < b" and "R&D" stay plain.
    .replace(/<(?=[a-z/!?]|$)|&(?=#?\w+;|$)/gi, '\\$&');
  // Text that would otherwise start a heading, quote or list item.
  const escapeStart = text => text.replace(/^(\s*)(#{1,6}|>|[-+]|\d+\.)(?=\s)/, (m, space, mark) => `${space}${mark.replace(/^(\d+)\./, '$1\\.').replace(/^([#>+-])/, '\\$1')}`);

  function fence(code) {
    const longest = Math.max(2, ...(code.match(/`+/g) || []).map(run => run.length));
    return '`'.repeat(longest + 1);
  }
  function inlineCode(text) {
    const ticks = '`'.repeat(Math.max(0, ...(text.match(/`+/g) || []).map(run => run.length)) + 1);
    const pad = /^`|`$/.test(text) ? ' ' : '';
    return `${ticks}${pad}${text}${pad}${ticks}`;
  }
  // Copied fragments aren't in the page, so only live nodes have a computed style.
  // Something inside an invisible element can still be made visible.
  const invisible = node => node.isConnected && getComputedStyle(node).visibility !== 'visible';
  const gone = node => node.hidden || node.getAttribute?.('aria-hidden') === 'true' || (node.isConnected && getComputedStyle(node).display === 'none');
  // Invisible cells and list items still take up a column or a number, so copies
  // of them stay in a selection, empty.
  const blanks = new WeakSet();
  const hidden = node => gone(node) || blanks.has(node) || (invisible(node) && [...node.querySelectorAll('*')].every(invisible));
  // Text of code, whose spacing must stay, without the parts that are hidden.
  const codeText = node => [...node.childNodes].map(child => (child.nodeType === 3 ? (invisible(node) ? '' : child.data) : child.nodeType === 1 && !hidden(child) ? codeText(child) : '')).join('');
  // Parsed, because browsers accept "JavaScript:" and "java\nscript:" too.
  const scheme = url => { try { return new URL(url).protocol; } catch { return ''; } };
  const absolute = (node, attribute) => {
    const raw = node.getAttribute(attribute) || '';
    try { return new URL(raw, node.baseURI || document.baseURI).href; } catch { return raw; }
  };
  // Parentheses would end the link early; a backslash keeps the address as it is.
  const target = url => url.replace(/ /g, '%20').replace(/[()]/g, '\\$&');
  const wrap = (marker, inner) => {
    const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
    return match[2] ? `${match[1]}${marker}${match[2]}${marker}${match[3]}` : inner;
  };

  // Inline content of a node, whitespace collapsed (unless inside <pre>).
  function inline(node, state) {
    let out = '';
    for (const child of node.childNodes) out += render(child, state);
    return out;
  }

  function list(node, state) {
    const ordered = node.tagName === 'OL';
    let number = Number(node.getAttribute('start')) || 1;
    const items = [];
    for (const child of node.children) {
      if (child.tagName !== 'LI' || gone(child)) continue;
      if (hidden(child)) { number++; continue; }
      const box = child.querySelector(':scope > input[type="checkbox"]');
      let marker = ordered ? `${number++}.` : '-';
      if (box) marker += box.checked ? ' [x]' : ' [ ]';
      // Tight lists: blank lines inside an item (paragraphs, nested lists) collapse.
      const body = block(child, { ...state, inList: true }).trim().replace(/\n\s*\n/g, '\n');
      const indent = INDENT.repeat(marker.replace(/ \[.\]$/, '').length + 1);
      items.push(`${marker} ${body.split('\n').map(line => line.trim()).map((line, i) => (i && line ? indent + line : line)).join('\n')}`);
    }
    return `\n\n${items.join('\n')}\n\n`;
  }

  function table(node, state) {
    const rows = [...node.querySelectorAll('tr')].filter(row => row.closest('table') === node && !hidden(row) && !hidden(row.parentElement));
    if (!rows.length) return '';
    // One row around a code block is layout (line numbers beside code), not data.
    const shown = part => { for (; part !== rows[0]; part = part.parentElement) if (hidden(part)) return false; return true; };
    if (rows.length === 1 && [...rows[0].querySelectorAll('pre')].some(shown)) return [...rows[0].children].filter(cell => !hidden(cell)).map(cell => `\n\n${block(cell, state)}\n\n`).join('');
    const cells = rows.map(row => [...row.children]
      .filter(cell => /^T[HD]$/.test(cell.tagName) && !gone(cell))
      .map(cell => hidden(cell) ? '' : inline(cell, { ...state, cell: true }).replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim()));
    const width = Math.max(...cells.map(row => row.length));
    const line = row => `| ${Array.from({ length: width }, (_, i) => row[i] ?? '').join(' | ')} |`;
    const [head, ...body] = cells;
    return `\n\n${[line(head), `| ${Array(width).fill('---').join(' | ')} |`, ...body.map(line)].join('\n')}\n\n`;
  }

  function render(node, state) {
    if (node.nodeType === 3) {
      if (node.parentElement && invisible(node.parentElement)) return '';
      if (state.pre) return plain(node.textContent);
      const text = escape(node.textContent.replace(/\s+/g, ' '));
      return node.previousSibling ? text : escapeStart(text);
    }
    if (node.nodeType === 11) return block(node, state); // Document fragment.
    if (node.nodeType !== 1 || SKIP.has(node.tagName) || hidden(node)) return '';
    const tag = node.tagName;
    switch (tag) {
      case 'BR': return state.pre ? '\n' : `${BREAK}\n`;
      case 'HR': return '\n\n---\n\n';
      case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6': {
        const text = inline(node, state).replace(/\s+/g, ' ').trim();
        if (state.link) return `${text} `; // A linked card: the link can't hold a heading.
        return text ? `\n\n${'#'.repeat(Number(tag[1]))} ${text}\n\n` : '';
      }
      case 'STRONG': case 'B': return wrap('**', inline(node, state));
      case 'EM': case 'I': case 'CITE': return wrap('*', inline(node, state));
      case 'DEL': case 'S': case 'STRIKE': return wrap('~~', inline(node, state));
      case 'CODE': case 'KBD': case 'SAMP':
        if (state.pre) return codeText(node);
        return codeText(node) ? inlineCode(plain(codeText(node)).replace(/\s+/g, ' ')) : '';
      case 'PRE': {
        const code = plain(codeText(node)).replace(/\n$/, '');
        const source = node.querySelector('code') || node;
        const language = (/(?:^|\s)(?:language|lang)-([\w+#.-]+)/.exec(`${source.className} ${node.className}`) || [])[1] || '';
        // A table cell or link holds one line only.
        if (state.cell || state.link) return code.trim() ? inlineCode(code.trim().replace(/\s+/g, ' ')) : '';
        const ticks = fence(code);
        state.code.push(`${ticks}${language}\n${code}\n${ticks}`);
        return `\n\n\u0000${state.code.length - 1}\u0000\n\n`;
      }
      case 'A': {
        const text = inline(node, { ...state, link: true }).replace(new RegExp(BREAK, 'g'), ' ').replace(/\s+/g, ' ').trim();
        const href = node.getAttribute('href');
        const url = absolute(node, 'href');
        if (!href || /^(javascript|vbscript|data):$/.test(scheme(url))) return text;
        if (!text) return '';
        return text === url || text === escape(url) ? `<${url}>` : `[${text}](${target(url)})`;
      }
      case 'IMG': {
        const src = node.getAttribute('src');
        if (!src || /^(javascript|vbscript|data):$/.test(scheme(absolute(node, 'src')))) return escape(node.getAttribute('alt') || '');
        return `![${escape(node.getAttribute('alt') || '')}](${target(absolute(node, 'src'))})`;
      }
      case 'UL': case 'OL': return list(node, state);
      case 'LI': return block(node, state); // A lone <li> from a partial selection.
      case 'TABLE': return table(node, state);
      case 'BLOCKQUOTE': {
        const body = block(node, state).trim().replace(/\n\s*\n/g, '\n\n');
        return body ? `\n\n${body.split('\n').map(line => (line ? `> ${line}` : '>')).join('\n')}\n\n` : '';
      }
      case 'INPUT': return '';
      default:
        if (BLOCK.has(tag)) {
          const body = block(node, state);
          return body.trim() ? `\n\n${body}\n\n` : '';
        }
        return inline(node, state);
    }
  }

  // Children of a block-level node, with block spacing preserved.
  function block(node, state) {
    let out = '';
    for (const child of node.childNodes) out += render(child, state);
    return out;
  }

  function finish(markdown, code) {
    const text = markdown
      .split('\n')
      .map(line => line.replace(/ {2,}/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(new RegExp(BREAK, 'g'), '  ')
      .replace(new RegExp(INDENT, 'g'), ' ')
      // Code goes back in, indented or quoted like the line it stands on.
      .replace(/^(.*?)\u0000(\d+)\u0000/gm, (m, before, i) => {
        const margin = before.replace(/[^>\s]/g, ' ');
        return before + code[Number(i)].split('\n').map((line, n) => (n && (line || margin.includes('>')) ? margin + line : line)).join('\n');
      });
    return text.trim();
  }

  // A selection of some list items or table rows comes without the list or
  // table around them. Put back copies of those elements (not their contents).
  function rewrap(fragment, context) {
    const parts = { LI: 'UL, OL', TR: 'TABLE', TD: 'TABLE', TH: 'TABLE', TBODY: 'TABLE', THEAD: 'TABLE', TFOOT: 'TABLE' };
    const outer = parts[fragment.firstElementChild?.tagName];
    let root = fragment;
    for (let element = context; outer && element; element = element.parentElement) {
      const copy = element.cloneNode(false);
      if (element.tagName === 'OL') {
        // Keep the numbers: count the items before the first selected one.
        const range = getSelection()?.rangeCount ? getSelection().getRangeAt(0) : null;
        const before = range ? [...element.children].filter(item => item.tagName === 'LI' && !gone(item) && range.comparePoint(item, item.childNodes.length) < 0).length : 0;
        copy.setAttribute('start', (Number(element.getAttribute('start')) || 1) + before);
      }
      copy.append(root);
      root = copy;
      if (element.matches(outer)) return root;
    }
    return fragment;
  }

  // Markdown for a node or fragment. `context` is the element the content
  // came from, so a selection inside <pre> or a list keeps that structure.
  function fromNode(node, context) {
    let root = node;
    const pre = context?.closest?.('pre');
    if (pre && node.nodeType === 11) {
      const wrapper = document.createElement('pre');
      wrapper.className = pre.className;
      wrapper.append(node);
      root = wrapper;
    } else if (node.nodeType === 11) root = rewrap(node, context);
    const code = [];
    return finish(render(root, { pre: false, code }), code);
  }

  // Like range.cloneContents(), but leaves out what CSS hides: a copy is no
  // longer in the page, so that can't be told afterwards.
  function cloneShown(range) {
    const fragment = document.createDocumentFragment();
    const copy = (node, into) => {
      if (!range.intersectsNode(node)) return;
      if (node.nodeType === 3) {
        if (node.parentElement && invisible(node.parentElement)) return;
        const start = node === range.startContainer ? range.startOffset : 0;
        const end = node === range.endContainer ? range.endOffset : node.length;
        into.append(node.data.slice(start, end));
      } else if (node.nodeType === 1 && !hidden(node)) {
        const shell = node.cloneNode(false);
        into.append(shell);
        for (const child of node.childNodes) copy(child, shell);
      } else if (node.nodeType === 1 && !gone(node) && /^(LI|T[HD])$/.test(node.tagName)) {
        const shell = node.cloneNode(false);
        blanks.add(shell);
        into.append(shell);
      }
    };
    const common = range.commonAncestorContainer;
    if (common.nodeType === 3) copy(common, fragment);
    else for (const child of common.childNodes) copy(child, fragment);
    return fragment;
  }

  function fromSelection(selection = getSelection()) {
    if (!selection || selection.isCollapsed || !selection.rangeCount) return '';
    const fragment = document.createDocumentFragment();
    let context = null;
    for (let i = 0; i < selection.rangeCount; i++) {
      const range = selection.getRangeAt(i);
      const common = range.commonAncestorContainer;
      context ??= common.nodeType === 1 ? common : common.parentElement;
      fragment.append(cloneShown(range));
    }
    return fromNode(fragment, context);
  }

  globalThis.CopycatMarkdown = Object.freeze({ fromNode, fromSelection });
})();
