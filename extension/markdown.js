// HTML → Markdown for "Copy as Markdown". Plain script shared by the content
// script and tests. Handles headings, paragraphs, emphasis, inline code, code
// blocks (with language), links, images, nested lists, task lists, quotes,
// rules and tables (GitHub style).
(() => {
  'use strict';
  if (globalThis.CopycatMarkdown) return;
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'BUTTON', 'SELECT', 'TEXTAREA', 'svg', 'SVG']);
  const BLOCK = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'DETAILS', 'DIV', 'DL', 'DT', 'DD', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'HEADER', 'MAIN', 'NAV', 'P', 'SECTION', 'SUMMARY']);

  // Placeholders survive whitespace tidying: a hard line break, and the
  // spaces that indent list continuation lines.
  const BREAK = '\u0001';
  const INDENT = '\u0002';
  const escape = text => text
    .replace(/\\/g, '\\\\')
    .replace(/([*_`[\]])/g, '\\$1');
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
  const hidden = node => node.hidden || node.getAttribute?.('aria-hidden') === 'true';
  const absolute = (node, attribute) => {
    const raw = node.getAttribute(attribute) || '';
    try { return new URL(raw, node.baseURI || document.baseURI).href; } catch { return raw; }
  };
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
      if (child.tagName !== 'LI') continue;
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

  function table(node) {
    const rows = [...node.querySelectorAll('tr')].filter(row => row.closest('table') === node);
    if (!rows.length) return '';
    const cells = rows.map(row => [...row.children]
      .filter(cell => /^T[HD]$/.test(cell.tagName))
      .map(cell => inline(cell, { pre: false }).replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim()));
    const width = Math.max(...cells.map(row => row.length));
    const line = row => `| ${Array.from({ length: width }, (_, i) => row[i] ?? '').join(' | ')} |`;
    const [head, ...body] = cells;
    return `\n\n${[line(head), `| ${Array(width).fill('---').join(' | ')} |`, ...body.map(line)].join('\n')}\n\n`;
  }

  function render(node, state) {
    if (node.nodeType === 3) {
      if (state.pre) return node.textContent;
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
        return text ? `\n\n${'#'.repeat(Number(tag[1]))} ${text}\n\n` : '';
      }
      case 'STRONG': case 'B': return wrap('**', inline(node, state));
      case 'EM': case 'I': case 'CITE': return wrap('*', inline(node, state));
      case 'DEL': case 'S': case 'STRIKE': return wrap('~~', inline(node, state));
      case 'CODE': case 'KBD': case 'SAMP':
        if (state.pre) return node.textContent;
        return node.textContent ? inlineCode(node.textContent.replace(/\s+/g, ' ')) : '';
      case 'PRE': {
        const code = node.textContent.replace(/\n$/, '');
        const source = node.querySelector('code') || node;
        const language = (/(?:^|\s)(?:language|lang)-([\w+#.-]+)/.exec(`${source.className} ${node.className}`) || [])[1] || '';
        const ticks = fence(code);
        return `\n\n${ticks}${language}\n${code}\n${ticks}\n\n`;
      }
      case 'A': {
        const text = inline(node, state).trim();
        const href = node.getAttribute('href');
        if (!href || href.startsWith('javascript:')) return text;
        const url = absolute(node, 'href');
        if (!text) return '';
        return text === url || text === escape(url) ? `<${url}>` : `[${text}](${url.replace(/\)/g, '%29').replace(/ /g, '%20')})`;
      }
      case 'IMG': {
        const src = node.getAttribute('src');
        if (!src || src.startsWith('data:')) return node.getAttribute('alt') || '';
        return `![${escape(node.getAttribute('alt') || '')}](${absolute(node, 'src')})`;
      }
      case 'UL': case 'OL': return list(node, state);
      case 'LI': return block(node, state); // A lone <li> from a partial selection.
      case 'TABLE': return table(node);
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

  function finish(markdown) {
    // Set code blocks aside so their spacing is untouched.
    const code = [];
    let text = markdown.replace(/\n(`{3,})[^\n]*\n[\s\S]*?\n\1\n/g, match => {
      code.push(match.trim());
      return `\n\n\u0000${code.length - 1}\u0000\n\n`;
    });
    text = text
      .split('\n')
      .map(line => line.replace(/ {2,}/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(new RegExp(BREAK, 'g'), '  ')
      .replace(new RegExp(INDENT, 'g'), ' ')
      .replace(/\u0000(\d+)\u0000/g, (m, i) => code[Number(i)]);
    return text.trim();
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
    }
    return finish(render(root, { pre: false }));
  }

  function fromSelection(selection = getSelection()) {
    if (!selection || selection.isCollapsed || !selection.rangeCount) return '';
    const fragment = document.createDocumentFragment();
    let context = null;
    for (let i = 0; i < selection.rangeCount; i++) {
      const range = selection.getRangeAt(i);
      const common = range.commonAncestorContainer;
      context ??= common.nodeType === 1 ? common : common.parentElement;
      fragment.append(range.cloneContents());
    }
    return fromNode(fragment, context);
  }

  globalThis.CopycatMarkdown = Object.freeze({ fromNode, fromSelection });
})();
