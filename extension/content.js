(() => {
  'use strict';
  const { normalize, effective, DEFAULTS } = globalThis.CopycatSettings;
  // Web terminals (xterm.js) are included: Ctrl+C, A and X are commands there.
  const EDITORS = '.ace_editor, .monaco-editor, .CodeMirror, .cm-editor, .xterm, [contenteditable="true"], [contenteditable=""]';
  const ADAPTED = '.ace_editor, .monaco-editor, .CodeMirror, .cm-editor';
  const top = window === window.top;
  let settings = normalize();
  // Blank and srcdoc frames have no address of their own: they belong to the
  // page that made them, so its rules apply.
  function siteHost() {
    if (location.hostname) return location.hostname;
    const hostOf = address => { try { return new URL(address).hostname; } catch { return ''; } };
    let host = hostOf(window.origin);
    for (let frame = window, depth = 0; !host && frame !== frame.parent && depth < 20; depth++) {
      frame = frame.parent;
      try { host = frame.location.hostname; } catch { host = hostOf(location.ancestorOrigins?.[depth]); if (!host) break; }
    }
    return host || '';
  }
  let rules = effective(settings, siteHost());
  let ready = false;
  let sheet;
  let plainCopy = null; // Text for an extension-initiated copy, set just before execCommand.
  let lastContextTarget = null;
  const stats = { copy: 0, select: 0, menu: 0, paste: 0, plain: 0, editor: 0, autofill: 0, reveal: 0 };
  // Which feature each event type belongs to. Keydown is resolved by key below.
  const KIND = { copy: 'copy', cut: 'copy', selectstart: 'select', dragstart: 'select', contextmenu: 'menu', paste: 'paste' };
  const SHORTCUT = { c: 'copy', x: 'copy', a: 'select', v: 'paste' };
  const active = kind => ready && rules.enabled && rules[kind];
  const MAC = typeof navigator !== 'undefined' && /^Mac/.test(navigator.platform || '');

  // ---- Events that are the page's own business ------------------------------
  // Shielding helps only when the browser has something to do by itself. With
  // no text selected, nowhere to paste, or only an image on the clipboard, the
  // browser does nothing, so a page that listens is adding a feature (copying
  // cells or shapes, uploading a pasted screenshot), not blocking one.
  const elementOf = node => (node?.nodeType === 1 ? node : node?.parentElement);
  // Scripts can't always see a selection or field inside a shadow tree.
  const mayHideShadow = element => element.getRootNode?.() !== document || Boolean(element.shadowRoot) || element.localName?.includes('-');
  function nothingSelected(target) {
    const element = elementOf(target);
    if (!element?.matches) return false;
    if (element.matches('input, textarea')) return typeof element.selectionStart === 'number' && element.selectionStart === element.selectionEnd;
    if (mayHideShadow(element)) return false;
    const selection = getSelection();
    return !selection || (selection.isCollapsed && !String(selection));
  }
  function nowhereToPaste(target) {
    const element = elementOf(target);
    if (!element?.matches) return false;
    return !element.closest('input, textarea') && !element.isContentEditable && document.designMode !== 'on' && !mayHideShadow(element);
  }
  function pagesOwn(event, kind, target) {
    if (kind === 'copy') return nothingSelected(target);
    if (kind === 'paste') {
      const types = event.clipboardData ? Array.from(event.clipboardData.types || []) : [];
      return (types.includes('Files') && !types.includes('text/plain')) || nowhereToPaste(target);
    }
    // Drag and drop the page built itself: boards, lists, file trees. Dragging
    // selected text starts on a text node and is still shielded.
    if (event.type === 'dragstart') return target?.nodeType === 1 && Boolean(target.closest?.('[draggable="true" i]'));
    return false;
  }

  // Register before page listeners. Native browser default actions remain intact.
  const intercept = event => {
    if (event.type === 'copy' && plainCopy !== null) {
      event.clipboardData?.setData('text/plain', plainCopy);
      plainCopy = null;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    // Only a real right-click counts: a page could fake one to point elsewhere.
    if (event.type === 'contextmenu' && event.isTrusted) lastContextTarget = event.composedPath?.()[0] ?? event.target;
    let kind = KIND[event.type];
    if (event.type === 'keydown') {
      // Fast path: most keydowns are plain typing and never touch the DOM.
      if (!(event.metaKey || (event.ctrlKey && !MAC)) || event.altKey) return;
      kind = SHORTCUT[event.key?.toLowerCase()];
      // With Shift only V is a clipboard shortcut (paste without formatting);
      // the others belong to the page or the browser.
      if (event.shiftKey && kind !== 'paste') return;
    }
    if (event.type === 'paste' && active('plain') && pastePlain(event)) return;
    if (!kind || !active(kind)) return;
    const target = event.composedPath?.()[0] ?? event.target;
    const editor = target?.closest?.(EDITORS);
    if (editor) {
      if (event.type === 'paste' && event.clipboardData && target.closest(ADAPTED)) {
        if (Array.from(event.clipboardData.types).includes('text/plain')) {
          // The page-world bridge inserts through the editor's own document API.
          const request = new CustomEvent('copycat:editor-paste', {
            bubbles: true, composed: true, cancelable: true,
            detail: event.clipboardData.getData('text/plain')
          });
          if (!target.dispatchEvent(request)) {
            event.preventDefault();
            event.stopImmediatePropagation();
            stats.editor++;
          }
        }
      }
      // Rich editors own their copy, selection and keyboard behavior. If no
      // adapter applies, allow their paste handler instead of corrupting the
      // document by falling back to a hidden textarea's native behavior.
      return;
    }
    if (pagesOwn(event, kind, target)) return;
    event.stopImmediatePropagation();
    stats[kind]++;
  };
  for (const type of ['copy', 'cut', 'paste', 'contextmenu', 'selectstart', 'dragstart', 'keydown']) {
    window.addEventListener(type, intercept, true);
  }
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && event.isTrusted && !picker) {
      chrome.runtime?.sendMessage?.({ type: 'typing-stop' })?.catch?.(() => {});
    }
  }, true);

  // ---- Adopted style sheets -------------------------------------------------
  // Older Firefox gives content scripts an unusable adoptedStyleSheets list, so
  // there the page's own view of it is used. The sheets hold only fixed CSS.
  const pageView = typeof document.adoptedStyleSheets?.push !== 'function' && document.wrappedJSObject ? window.wrappedJSObject : null;
  const adopted = () => (pageView ? pageView.document : document).adoptedStyleSheets;
  function makeSheet(css) {
    const made = pageView ? new pageView.CSSStyleSheet() : new CSSStyleSheet();
    made.replaceSync(css);
    return made;
  }
  function useSheet(item, on) {
    const list = adopted();
    const at = list.indexOf(item);
    if (on && at < 0) list.push(item);
    else if (!on && at >= 0) list.splice(at, 1);
  }

  // ---- Text selection CSS ---------------------------------------------------
  // The override forces a style recalculation of every element, so it is only
  // adopted once the page actually makes something unselectable: checked when
  // you press, drag or select-all over text (Chrome resolves user-select per
  // element, so the pressed node tells us). In the copycat layer, its
  // !important also beats unlayered !important page rules.
  const CSS = `@layer copycat { *:not(.ace_editor, .monaco-editor, .CodeMirror, .cm-editor, .xterm, [contenteditable],
    .ace_editor *, .monaco-editor *, .CodeMirror *, .cm-editor *, .xterm *, [contenteditable] *) {
    -webkit-user-select: text !important; user-select: text !important; } }`;
  let selectionBlocked = false;
  const unselectable = node => {
    let element = node?.nodeType === 1 ? node : node?.parentElement;
    if (!element || element.closest?.(EDITORS)) return false;
    // Chrome reports the resolved value; Firefox reports "auto" for children
    // of a user-select:none block, so walk up through "auto" ancestors.
    for (let depth = 0; element && depth < 50; depth++, element = element.parentElement) {
      const value = getComputedStyle(element).userSelect || getComputedStyle(element).webkitUserSelect;
      if (value !== 'auto') return value === 'none';
    }
    return false;
  };
  function noticeBlocked(node) {
    if (selectionBlocked || !active('select') || !unselectable(node)) return;
    selectionBlocked = true;
    apply();
  }
  window.addEventListener('pointerdown', event => noticeBlocked(event.composedPath?.()[0] ?? event.target), true);
  let pointer = null; // Last pointer position, so a keyboard-started picker begins where the mouse is.
  window.addEventListener('pointermove', event => {
    pointer = { x: event.clientX, y: event.clientY };
    if (event.buttons === 1 && !selectionBlocked) noticeBlocked(event.composedPath?.()[0] ?? event.target);
  }, true);
  window.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key?.toLowerCase() === 'a' && !selectionBlocked) noticeBlocked(document.activeElement === document.body ? document.body : null);
  }, true);
  const checkRoot = () => { if (document.body) noticeBlocked(document.body); };
  document.addEventListener?.('DOMContentLoaded', checkRoot, { once: true });

  // ---- Autofill: undo autocomplete="off" -----------------------------------
  const unlocked = new Set();
  let observer = null;
  const AUTOCOMPLETE = 'input[autocomplete="off" i], textarea[autocomplete="off" i], select[autocomplete="off" i], form[autocomplete="off" i]';
  function unlock(node) {
    if (node.nodeType !== 1) return;
    const found = node.matches(AUTOCOMPLETE) ? [node] : [];
    for (const element of node.querySelectorAll(AUTOCOMPLETE)) found.push(element);
    for (const element of found) {
      element.removeAttribute('autocomplete');
      if (!unlocked.has(element)) { unlocked.add(element); stats.autofill++; }
    }
  }
  function autofill(on) {
    if (on && !observer && document.documentElement) {
      observer = new MutationObserver(records => {
        // Fields the page took out get their setting back now, in case it puts
        // them in again after Autofill is turned off.
        if (records.some(record => record.removedNodes?.length)) for (const element of unlocked) if (!element.isConnected) {
          if (!element.hasAttribute('autocomplete')) element.setAttribute('autocomplete', 'off');
          unlocked.delete(element);
        }
        for (const record of records) {
          if (record.type === 'attributes') unlock(record.target);
          else for (const node of record.addedNodes) unlock(node);
        }
      });
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['autocomplete'] });
      unlock(document.documentElement);
    } else if (!on && observer) {
      observer.disconnect();
      observer = null;
      // A value the page has set since is its own.
      for (const element of unlocked) if (!element.hasAttribute('autocomplete')) element.setAttribute('autocomplete', 'off');
      unlocked.clear();
    }
  }

  // ---- Plain-text paste ------------------------------------------------------
  // Only your own paste: the text comes from the paste event you triggered, so
  // Copycat never reads the clipboard. Text fields are plain already; rich
  // fields get the plain text inserted as if typed (undoable, fires input).
  function pastePlain(event) {
    const data = event.clipboardData;
    if (!data || !Array.from(data.types || []).includes('text/html')) return false;
    const target = event.composedPath?.()[0] ?? event.target;
    const element = target?.nodeType === 1 ? target : target?.parentElement;
    if (!element?.isContentEditable || element.closest?.(ADAPTED)) return false;
    const text = data.getData('text/plain');
    if (!text) return false;
    // An editor that handles the text itself cancels the insertion, which then
    // reports failure. Only when nothing even tried is the normal paste kept.
    let offered = false;
    const notice = () => { offered = true; };
    window.addEventListener('beforeinput', notice, { capture: true, once: true });
    const inserted = document.execCommand('insertText', false, text);
    window.removeEventListener('beforeinput', notice, { capture: true });
    if (!inserted && !offered) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    stats.plain++;
    return true;
  }

  // ---- Invisible selections -------------------------------------------------
  // Some sites style ::selection with a transparent background, so selecting
  // works but shows nothing. Browsers report the same computed value with or
  // without such a rule, so look for the rule itself (readable sheets only).
  const CLEAR = /^(transparent|none|initial|(rgb|hsl)a?\(([^,)]+,){3}\s*0*(\.0+)?%?\s*\)|(rgb|hsl)a?\([^,/)]+\/\s*0*(\.0+)?%?\s*\)|#([0-9a-f]{3}0|[0-9a-f]{6}00))$/i;
  const REVEAL = '@layer copycat { ::selection { background-color: Highlight !important; color: HighlightText !important; } }';
  let revealSheet;
  let selectionHidden = false;
  function* cssRulesOf(list, depth = 0) {
    for (const rule of list) {
      yield rule;
      if (rule.cssRules && depth < 4) yield* cssRulesOf(rule.cssRules, depth + 1);
    }
  }
  // Every readable rule of the page's own style sheets.
  function* pageRules() {
    for (const item of [...document.styleSheets, ...adopted()].filter(item => item !== sheet && item !== revealSheet)) {
      let list;
      try { list = item.cssRules; } catch { continue; } // Cross-origin sheet.
      yield* cssRulesOf(list);
    }
  }
  function hiddenSelectionRules() {
    let count = 0;
    for (const rule of pageRules()) {
      if (!rule.style || !/::?(-moz-)?selection\b/i.test(rule.selectorText || '')) continue;
      const background = (rule.style.backgroundColor || rule.style.background || '').trim();
      if (CLEAR.test(background) || CLEAR.test((rule.style.color || '').trim())) count++;
    }
    return count;
  }
  let lastRules = '';
  function noticeHiddenSelection() {
    if (selectionHidden || !active('select')) return;
    // Rescan only when the page's style rules change.
    const rulesNow = [...document.styleSheets, ...adopted()].map(item => { try { return item.cssRules.length; } catch { return 'x'; } }).join();
    if (rulesNow === lastRules) return;
    lastRules = rulesNow;
    if (!hiddenSelectionRules()) return;
    selectionHidden = true;
    stats.reveal++;
    apply();
  }
  document.addEventListener?.('selectionchange', () => {
    if (!selectionHidden && ready && !getSelection()?.isCollapsed) noticeHiddenSelection();
  });

  function apply() {
    rules = effective(settings, siteHost());
    if (selectionBlocked) useSheet(sheet ??= makeSheet(CSS), active('select'));
    if (selectionHidden) useSheet(revealSheet ??= makeSheet(REVEAL), active('select'));
    autofill(active('autofill'));
    // Lets the toolbar icon show the off state without the "tabs" permission.
    if (top) chrome.runtime?.sendMessage?.({ type: 'site-state', enabled: rules.enabled })?.catch?.(() => {});
  }

  // ---- Copying text ---------------------------------------------------------
  // For text you selected: spacing and line breaks stay, as they may be code.
  function visible(text) {
    return String(text)
      .replace(/[\u200B\u2060\uFEFF\u00AD]/g, '') // zero-width characters and soft hyphens
      // Zero-width joiners: padding between these characters, but part of the
      // spelling in emoji (family, flags) and in Persian, Hindi and others.
      .replace(/(?<=^|[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Han}\p{N}\p{P}\s])[\u200C\u200D]+/gu, '')
      .replace(/\u00A0/g, ' ');
  }
  function clean(text) {
    return visible(text)
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  // Text that CSS hides, without the code of embedded scripts and styles.
  function hiddenText(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let text = '';
    while (walker.nextNode()) if (!walker.currentNode.parentElement?.closest('script, style, noscript, template')) text += walker.currentNode.data;
    return text;
  }
  function pseudoText(root) {
    const parts = [];
    const elements = [root, ...root.querySelectorAll('*')].slice(0, 2000);
    for (const element of elements) {
      for (const which of ['::before', '::after']) {
        const content = getComputedStyle(element, which).content;
        const match = content && /^"(.*)"$/s.exec(content);
        if (match && match[1].trim()) parts.push(match[1].replace(/\\"/g, '"'));
      }
    }
    return parts.join(' ');
  }
  // Text of an element including open shadow roots; falls back to text that
  // CSS hides (textContent) and pseudo-element content when nothing renders.
  function textOf(element) {
    let text = element.innerText || '';
    if (!text.trim() && element.shadowRoot) {
      text = [...element.shadowRoot.childNodes].map(child => (child.nodeType === 3 ? clean(child.data) : child.matches?.(':not(script, style, link, template)') ? textOf(child) : '')).filter(Boolean).join('\n');
    }
    if (!text.trim()) text = hiddenText(element);
    if (!text.trim()) text = pseudoText(element);
    return clean(text);
  }
  // Last resort when the page can't write (no user activation, as after a
  // right-click menu in Firefox): Firefox's background page can.
  function backgroundCopy(text) {
    const sent = chrome.runtime?.sendMessage?.({ type: 'clipboard-write', text });
    return sent ? sent.then(result => Boolean(result?.ok), () => false) : false;
  }
  function copyText(text) {
    if (!text) return false;
    plainCopy = text;
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    if (plainCopy !== null) { plainCopy = null; ok = false; }
    if (ok) return true;
    if (navigator.clipboard?.writeText) {
      return navigator.clipboard.writeText(text).then(() => true, () => backgroundCopy(text));
    }
    return backgroundCopy(text);
  }
  function selectedText() {
    const active = document.activeElement;
    if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT') && typeof active.selectionStart === 'number') {
      return active.value.slice(active.selectionStart, active.selectionEnd);
    }
    return String(getSelection() || '');
  }

  // ---- Element picker -------------------------------------------------------
  let picker = null;
  // Puts an overlay above everything, including an open modal dialog, which
  // otherwise covers and disables whatever is outside it.
  function mount(host) {
    const dialog = [...document.querySelectorAll('dialog:modal')].at(-1);
    (dialog || document.documentElement).append(host);
    try { host.popover = 'manual'; host.showPopover(); } catch { /* z-index has to do */ }
  }
  // One toast at a time; a new message replaces the current one.
  let toastHost = null;
  let toastTimer = 0;
  function toast(message, ms = 1800) {
    toastHost?.remove();
    clearTimeout(toastTimer);
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;left:50%;bottom:24px;transform:translateX(-50%)';
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = '<div role="status" aria-live="polite" style="font:600 13px/1.4 system-ui,sans-serif;background:#1e1b2e;color:#fff8f0;padding:10px 16px;border-radius:999px;box-shadow:0 8px 24px #0004;max-width:calc(100vw - 48px)"></div>';
    shadow.firstChild.textContent = message;
    mount(host);
    toastHost = host;
    toastTimer = setTimeout(() => { host.remove(); if (toastHost === host) toastHost = null; }, ms);
  }
  const copied = (text, extra = '') => `Copied ${[...text].length.toLocaleString('en-US')} characters${extra}`;
  function directText(element) {
    for (const node of element.childNodes) if (node.nodeType === 3 && node.textContent.trim()) return true;
    return false;
  }
  const parentOf = element => element.parentElement || element.getRootNode?.()?.host || null;
  // Everything under a point, innermost open shadow tree first.
  function stackAt(x, y) {
    let stack = [];
    let root = document;
    for (let depth = 0; root && depth < 20; depth++) {
      const found = root.elementsFromPoint(x, y).filter(element => element !== picker.host && element.getRootNode() === root);
      stack = [...found, ...stack];
      root = found.find(element => element.shadowRoot)?.shadowRoot;
    }
    return stack;
  }
  function elementAt(x, y) {
    const stack = stackAt(x, y);
    // Skip transparent overlays: prefer the topmost element that holds text itself.
    return stack.find(directText) || stack.find(element => element.innerText?.trim()) || stack[0];
  }
  // Elements in document order, dropping any that sit inside another picked one.
  function outermost(elements) {
    const unique = [...new Set(elements)].filter(Boolean);
    const inside = element => { for (let up = parentOf(element); up; up = parentOf(up)) if (unique.includes(up)) return true; return false; };
    return unique
      .filter(element => !inside(element))
      .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  }
  const TIP = 'Click or Enter to copy · M for Markdown · Shift+click to add more · Arrow keys to move · Esc to cancel';
  function startPicker() {
    if (picker || !document.documentElement) return;
    stopArea(); // One overlay at a time.
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none';
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>
      .box{position:fixed;border:2px solid #ff7a45;background:rgb(255 122 69/.12);border-radius:4px;pointer-events:none;transition:all 60ms}
      .box.picked{border-style:dashed;background:rgb(255 122 69/.2);transition:none}
      .tip{position:fixed;left:50%;top:16px;transform:translateX(-50%);max-width:calc(100vw - 32px);text-align:center;font:600 12px/1.4 system-ui,sans-serif;background:#1e1b2e;color:#fff8f0;padding:8px 14px;border-radius:16px;box-shadow:0 8px 24px #0004}
      </style><div class="box"></div><div class="tip"></div>`;
    mount(host);
    picker = { host, shadow, box: shadow.querySelector('.box'), tip: shadow.querySelector('.tip'), current: null, trail: [], picked: new Map(), keyed: false, at: pointer && `${pointer.x},${pointer.y}` };
    picker.tip.textContent = TIP;
    const place = (box, element) => {
      const rect = element?.getBoundingClientRect();
      if (!rect) return;
      Object.assign(box.style, { left: `${rect.left - 2}px`, top: `${rect.top - 2}px`, width: `${rect.width + 4}px`, height: `${rect.height + 4}px` });
    };
    const show = element => { picker.current = element; place(picker.box, element); };
    const tip = () => {
      const count = picker.picked.size;
      picker.tip.textContent = count
        ? `${count} block${count === 1 ? '' : 's'} picked · Shift+click to add or remove · Click or Enter to copy · Esc to cancel`
        : TIP;
    };
    // Shift+click collects blocks; clicking one already picked removes it.
    const toggle = element => {
      if (!element || element === document.documentElement) return;
      const existing = picker.picked.get(element);
      if (existing) { existing.remove(); picker.picked.delete(element); }
      else {
        const box = document.createElement('div');
        box.className = 'box picked';
        picker.shadow.insertBefore(box, picker.box);
        place(box, element);
        picker.picked.set(element, box);
      }
      tip();
    };
    const block = event => { event.preventDefault(); event.stopImmediatePropagation(); };
    const finish = (elements, markdown = false) => {
      stopPicker();
      const blocks = outermost(elements).length;
      const text = markdown && globalThis.CopycatMarkdown
        ? outermost(elements).map(element => CopycatMarkdown.fromNode(element) || textOf(element)).filter(Boolean).join('\n\n')
        : outermost(elements).map(textOf).filter(Boolean).join('\n\n');
      Promise.resolve(copyText(text)).then(ok => toast(ok
        ? `Copied ${[...text].length.toLocaleString('en-US')} characters${blocks > 1 ? ` from ${blocks} blocks` : ''}`
        : text ? 'Copy failed. Try again.' : 'No text found there.'));
    };
    // Keyboard moves: up to the parent, down to a child, and left or right to
    // the block before or after, leaving the parent when it has no more.
    const childrenOf = element => [...(element.shadowRoot || element).children];
    const pickable = element => {
      const rect = element.getBoundingClientRect();
      return element !== picker.host && rect.width > 0 && rect.height > 0 && !element.matches('script, style, template') && getComputedStyle(element).visibility === 'visible';
    };
    const beside = (element, step) => {
      for (let from = element; from && from !== document.body && from !== document.documentElement; from = parentOf(from)) {
        const row = [...(from.parentNode?.children || [])];
        for (let i = row.indexOf(from) + step; i >= 0 && i < row.length; i += step) if (pickable(row[i])) return row[i];
      }
      return null;
    };
    const go = element => {
      if (!element) return;
      picker.keyed = true;
      element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      show(element);
    };
    // Keep the highlights on their elements while the page scrolls or resizes.
    let frame = 0;
    const follow = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!picker) return;
        if (picker.current) show(picker.current);
        for (const [element, box] of picker.picked) place(box, element);
      });
    };
    const handlers = {
      mousemove: event => {
        if (!event.isTrusted) return;
        // Scrolling to a block reports the resting mouse again; that isn't a move.
        const at = `${event.clientX},${event.clientY}`;
        if (picker.keyed && at === picker.at) return;
        picker.at = at; picker.keyed = false; picker.trail = []; show(elementAt(event.clientX, event.clientY));
      },
      mousedown: block, mouseup: block, pointerdown: block, pointerup: block,
      scroll: follow, resize: follow,
      click: event => {
        block(event);
        if (!event.isTrusted) return; // Only you choose, never the page's scripts.
        const element = picker.current || elementAt(event.clientX, event.clientY);
        if (event.shiftKey) { toggle(element); return; }
        finish(picker.picked.has(element) ? [...picker.picked.keys()] : [...picker.picked.keys(), element]);
      },
      keydown: event => {
        if (!event.isTrusted) return;
        if (event.key === 'Escape') { block(event); stopPicker(); toast('Picker cancelled'); }
        else if (event.key?.toLowerCase() === 'm' && !event.ctrlKey && !event.metaKey && !event.altKey && (picker.picked.size || picker.current)) {
          block(event);
          finish(picker.picked.size ? [...picker.picked.keys()] : [picker.current], true);
        } else if (event.key === 'Enter' && (picker.picked.size || picker.current)) {
          block(event);
          if (event.shiftKey) toggle(picker.current);
          else finish(picker.picked.size ? [...picker.picked.keys()] : [picker.current]);
        } else if (event.key === 'ArrowUp' && picker.current && parentOf(picker.current) && parentOf(picker.current) !== document.documentElement) {
          block(event); picker.trail.push(picker.current); go(parentOf(picker.current));
        } else if (event.key === 'ArrowDown' && picker.current) {
          block(event); go(picker.trail.pop() || childrenOf(picker.current).find(pickable));
        } else if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && picker.current) {
          block(event);
          const next = beside(picker.current, event.key === 'ArrowRight' ? 1 : -1);
          if (next) { picker.trail = []; go(next); }
        }
      }
    };
    picker.handlers = handlers;
    for (const [type, handler] of Object.entries(handlers)) window.addEventListener(type, handler, true);
    const start = pointer || { x: innerWidth / 2, y: innerHeight / 2 };
    const first = elementAt(start.x, start.y);
    if (first && first !== document.documentElement) show(first);
  }
  function stopPicker() {
    if (!picker) return;
    for (const [type, handler] of Object.entries(picker.handlers)) window.removeEventListener(type, handler, true);
    picker.host.remove();
    picker = null;
  }

  // ---- Copy text from images (OCR) -----------------------------------------
  // The text is read by the background (Chrome: offscreen document; Firefox:
  // background page) with the bundled engine. This side supplies pixels: the
  // image itself when the page allows it, otherwise an on-screen rectangle
  // that the background cuts out of a screenshot of the visible tab.
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  // Names this page, so a screenshot isn't read after the tab has moved on.
  const PAGE = `${Date.now()}-${Math.random()}`;
  const viewport = () => ({ page: PAGE, width: innerWidth, height: innerHeight, dpr: devicePixelRatio || 1 });
  // Where a page rectangle shows on screen, cut to the visible part. The two
  // differ while the page is magnified by pinching. Null when out of view.
  function onScreen({ x, y, width, height }) {
    const { scale = 1, offsetLeft = 0, offsetTop = 0 } = globalThis.visualViewport || {};
    const left = Math.max(0, (x - offsetLeft) * scale), top = Math.max(0, (y - offsetTop) * scale);
    const right = Math.min(innerWidth, (x + width - offsetLeft) * scale), bottom = Math.min(innerHeight, (y + height - offsetTop) * scale);
    return right - left > 4 && bottom - top > 4 ? { x: left, y: top, width: right - left, height: bottom - top } : null;
  }
  const visibleRect = element => onScreen(element.getBoundingClientRect());
  // Pixels of an <img>, <canvas> or <video>, upscaled when small (OCR reads
  // ~30 px letters best). Null when the image is cross-origin (tainted).
  function pixelsOf(media) {
    const width = media.naturalWidth || media.videoWidth || media.width;
    const height = media.naturalHeight || media.videoHeight || media.height;
    if (!width || !height) return null;
    // Big photos are scaled down: extension messages have a 64 MB limit.
    const scale = Math.min(3, Math.max(1, 1800 / Math.max(width, height)), 4000 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    // Transparency is kept: the OCR step picks a backdrop that contrasts with the text.
    try {
      context.drawImage(media, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    } catch { return null; }
  }
  async function imageForOcr(target) {
    const element = target?.nodeType === 1 ? target : target?.parentElement;
    let media = element?.closest?.('img, canvas, video') || element?.querySelector?.('img, canvas, video');
    if (!media) return top && element ? { rect: visibleRect(element), ...viewport() } : { ok: false };
    const image = pixelsOf(media);
    if (image) return { image };
    if (!top) return { ok: false, message: "Copycat can't read this image inside a frame. Try Copy text from area… instead." };
    media.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    await nextFrame();
    return { rect: visibleRect(media), ...viewport() };
  }

  let area = null;
  // Returns whether the area selector is showing. An open picker is closed
  // first, so the popup's Read area button never leaves it stranded.
  function startArea() {
    if (area) return true;
    if (!document.documentElement) return false;
    if (picker) stopPicker();
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;cursor:crosshair;touch-action:none';
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>
      .shade{position:fixed;inset:0;background:rgb(30 27 46/.3)}
      .box{position:fixed;display:none;border:2px solid #ff7a45;box-shadow:0 0 0 100vmax rgb(30 27 46/.3)}
      .tip{position:fixed;left:50%;top:16px;transform:translateX(-50%);max-width:calc(100vw - 32px);text-align:center;font:600 12px/1.4 system-ui,sans-serif;background:#1e1b2e;color:#fff8f0;padding:8px 14px;border-radius:16px;box-shadow:0 8px 24px #0004}
      </style><div class="shade"></div><div class="box"></div><div class="tip">Drag over the text you want to copy, or use the arrow keys (Shift resizes) and Enter · Esc to cancel</div>`;
    mount(host);
    const box = shadow.querySelector('.box');
    const shade = shadow.querySelector('.shade');
    let start = null;
    let rect = null;
    const block = event => { event.preventDefault(); event.stopImmediatePropagation(); };
    const draw = next => {
      rect = next;
      shade.style.display = 'none';
      Object.assign(box.style, { display: 'block', left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    };
    const read = async chosen => {
      stopArea();
      if (!chosen || chosen.width < 8 || chosen.height < 8) { toast('Drag a larger area to copy its text.'); return; }
      await nextFrame(); // Let the overlay disappear before the screenshot.
      chrome.runtime?.sendMessage?.({ type: 'ocr-area', rect: onScreen(chosen), ...viewport() })?.catch?.(() => toast('Copycat needs a reload on this page. Reload, then try again.'));
    };
    // Arrow keys move the box, or resize it with Shift, and keep it on screen.
    const nudge = (dx, dy, resize) => {
      if (!rect) {
        const width = Math.min(320, innerWidth), height = Math.min(120, innerHeight);
        draw({ x: Math.round((innerWidth - width) / 2), y: Math.round((innerHeight - height) / 2), width, height });
        return;
      }
      const within = (value, low, high) => Math.min(Math.max(value, low), high);
      draw(resize
        ? { ...rect, width: within(rect.width + dx, 10, innerWidth - rect.x), height: within(rect.height + dy, 10, innerHeight - rect.y) }
        : { ...rect, x: within(rect.x + dx, 0, innerWidth - rect.width), y: within(rect.y + dy, 0, innerHeight - rect.height) });
    };
    const handlers = {
      pointerdown: event => { block(event); rect = null; start = { x: event.clientX, y: event.clientY }; host.setPointerCapture?.(event.pointerId); },
      pointermove: event => {
        if (!start) return;
        block(event);
        // Pointer capture keeps reporting past the window's edge: stay on screen.
        const x = Math.min(Math.max(event.clientX, 0), innerWidth), y = Math.min(Math.max(event.clientY, 0), innerHeight);
        draw({ x: Math.min(start.x, x), y: Math.min(start.y, y), width: Math.abs(x - start.x), height: Math.abs(y - start.y) });
      },
      pointerup: event => { if (start) { block(event); read(rect); } },
      // The browser took the pointer (a gesture or a lost touch): start over.
      pointercancel: () => { start = null; rect = null; box.style.display = 'none'; shade.style.display = ''; },
      click: block, mousedown: block, mouseup: block, contextmenu: block
    };
    const ARROWS = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] };
    const keydown = event => {
      if (!event.isTrusted) return;
      if (event.key === 'Escape') { block(event); stopArea(); toast('Cancelled'); }
      else if (start || event.ctrlKey || event.metaKey || event.altKey) return;
      else if (ARROWS[event.key]) { block(event); nudge(...ARROWS[event.key], event.shiftKey); }
      else if (event.key === 'Enter' && rect) { block(event); read(rect); }
    };
    // Only your own drag counts: the page can reach this element and fake events.
    for (const [type, handler] of Object.entries(handlers)) host.addEventListener(type, event => { if (event.isTrusted) handler(event); }, true);
    window.addEventListener('keydown', keydown, true);
    area = { host, keydown };
    return true;
  }
  function stopArea() {
    if (!area) return;
    window.removeEventListener('keydown', area.keydown, true);
    area.host.remove();
    area = null;
  }

  // ---- Typing without a debugger (Firefox) ----------------------------------
  // The background asks every frame to claim the focused field; only the frame
  // that holds it answers. Each unit is then inserted here, after checking the
  // field still has focus. execCommand fires the same beforeinput/input events
  // as typing; in exact mode, code editors get text through their own API.
  let typing = null;
  const TYPABLE = ['text', 'search', 'url', 'email', 'tel', 'number'];
  const EDITOR_NAMES = [['.ace_editor', 'Ace'], ['.monaco-editor', 'Monaco'], ['.CodeMirror', 'CodeMirror 5'], ['.cm-editor', 'CodeMirror 6']];
  function deepActive() {
    let element = document.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    return element;
  }
  function typable(element) {
    if (!element || element.disabled || element.readOnly || element.type === 'password') return false;
    return element.isContentEditable || element.tagName === 'TEXTAREA' || (element.tagName === 'INPUT' && TYPABLE.includes(element.type));
  }
  function claimTyping(exact) {
    const element = deepActive();
    if (!document.hasFocus() || !typable(element)) return null;
    let editor = exact ? (EDITOR_NAMES.find(([selector]) => element.closest(selector))?.[1] || '') : '';
    // Some editors can't be reached from outside (Monaco without its global
    // API). Those get the text as ordinary typing.
    if (editor && element.dispatchEvent(new CustomEvent('copycat:editor-check', { bubbles: true, composed: true, cancelable: true }))) editor = '';
    typing = { element, editor };
    let frameId = 0;
    try { frameId = globalThis.browser?.runtime?.getFrameId?.(window) ?? (top ? 0 : -1); } catch { /* not Firefox */ }
    return { ok: true, editor, frameId };
  }
  function insertTyping(text) {
    const element = typing?.element;
    if (!element || !document.hasFocus() || deepActive() !== element || !typable(element)) {
      return { ok: false, message: 'Focus moved to a different field. Typing stopped.' };
    }
    if (typing.editor) {
      const request = new CustomEvent('copycat:editor-paste', { bubbles: true, composed: true, cancelable: true, detail: text });
      return element.dispatchEvent(request) ? { ok: false, message: 'The editor became read-only. Typing stopped.' } : { ok: true };
    }
    if (text === '\n' && element.tagName === 'INPUT') return { ok: true }; // One-line fields can't hold a line break.
    let ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch { ok = false; }
    if (!ok && typeof element.setRangeText === 'function') {
      element.setRangeText(text, element.selectionStart, element.selectionEnd, 'end');
      element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      ok = true;
    }
    return ok ? { ok: true } : { ok: false, message: 'This field did not accept the text. Typing stopped.' };
  }

  // ---- Blocker detection ----------------------------------------------------
  const INLINE = ['oncopy', 'oncut', 'onpaste', 'oncontextmenu', 'onselectstart', 'ondragstart'];
  function blockers() {
    const found = { listeners: {}, inline: 0, css: 0, autocomplete: 0, hiddenSelection: hiddenSelectionRules() };
    // Page-world listener registrations come from editor-bridge.js.
    const receive = event => { try { found.listeners = JSON.parse(event.detail); } catch { /* ignore */ } };
    window.addEventListener('copycat:blockers', receive, { once: true });
    window.dispatchEvent(new CustomEvent('copycat:blockers-query'));
    window.removeEventListener('copycat:blockers', receive);
    found.inline = document.querySelectorAll(INLINE.map(name => `[${name}]`).join(',')).length;
    for (const rule of pageRules()) if (rule.style && /none/.test(rule.style.userSelect || rule.style.webkitUserSelect || '')) found.css++;
    found.css += document.querySelectorAll('[style*="user-select" i]').length;
    found.autocomplete = document.querySelectorAll(AUTOCOMPLETE).length + unlocked.size;
    return found;
  }
  function editorsOnPage() {
    const found = [];
    if (document.querySelector('.ace_editor')) found.push('Ace');
    if (document.querySelector('.monaco-editor')) found.push('Monaco');
    if (document.querySelector('.CodeMirror')) found.push('CodeMirror 5');
    if (document.querySelector('.cm-editor')) found.push('CodeMirror 6');
    return found;
  }

  chrome.runtime?.onMessage?.addListener((message, sender, respond) => {
    switch (message?.type) {
      case 'copycat-stats':
        if (!top) return;
        respond({ ready, rules, stats: { ...stats }, editors: editorsOnPage(), blockers: blockers() });
        return;
      case 'site-state':
        if (top && ready) respond({ enabled: rules.enabled, page: PAGE });
        return;
      case 'copy-plain': {
        const text = visible(selectedText() || message.fallback || '');
        Promise.resolve(copyText(text)).then(ok => { toast(ok ? 'Copied as plain text' : 'Copy failed. Try again.'); respond({ ok }); });
        return true;
      }
      case 'copy-element': {
        const element = lastContextTarget?.nodeType === 1 ? lastContextTarget : lastContextTarget?.parentElement;
        // Grow from tiny inline targets to the nearest block with real text.
        let target = element;
        while (target && target.parentElement && textOf(target).length < 2) target = target.parentElement;
        const text = target ? textOf(target) : '';
        Promise.resolve(copyText(text)).then(ok => { toast(ok ? copied(text) : text ? 'Copy failed. Try again.' : 'No text found there.'); respond({ ok }); });
        return true;
      }
      case 'typing-claim': {
        const claim = claimTyping(message.exact);
        if (claim) respond(claim);
        return;
      }
      case 'typing-insert':
        respond(insertTyping(message.text));
        return;
      case 'typing-release':
        typing = null;
        respond({ ok: true });
        return;
      case 'copy-markdown': {
        const text = globalThis.CopycatMarkdown?.fromSelection() || visible(selectedText() || message.fallback || '');
        Promise.resolve(copyText(text)).then(ok => { toast(ok ? 'Copied as Markdown' : 'Copy failed. Try again.'); respond({ ok }); });
        return true;
      }
      case 'ocr-image':
        imageForOcr(lastContextTarget).then(respond, () => respond({ ok: false }));
        return true;
      case 'start-area':
        if (!top) return;
        respond({ ok: startArea() });
        return;
      case 'toast':
        if (!top) return;
        toast(message.message, message.ms);
        respond({ ok: true });
        return;
      case 'copy-text':
        if (!top) return;
        Promise.resolve(copyText(message.text)).then(ok => { toast(ok ? copied(message.text, message.suffix || '') : 'Copy failed. Try again.'); respond({ ok }); });
        return true;
      case 'start-picker':
        if (!top) return;
        startPicker();
        respond({ ok: true });
        return;
    }
  });
  chrome.storage.local.get(null).then(value => { settings = normalize(value); ready = true; apply(); });
  chrome.storage.onChanged.addListener((changes, area) => {
    // Sync and update status are saved here too, but don't concern pages.
    if (area !== 'local' || !Object.keys(changes).some(key => key in DEFAULTS)) return;
    const next = { ...settings };
    for (const [key, change] of Object.entries(changes)) next[key] = change.newValue;
    settings = normalize(next);
    apply();
  });
  if (!document.documentElement) document.addEventListener('DOMContentLoaded', () => ready && apply(), { once: true });
  // Test hooks (no extension API involved).
  globalThis.__copycatTest = { textOf, clean, copyText, startPicker, stopPicker, blockers, claimTyping, insertTyping, startArea, stopArea, imageForOcr, hiddenSelectionRules, revealActive: () => adopted().includes(revealSheet), selectionActive: () => adopted().includes(sheet), pickerActive: () => Boolean(picker) };
})();
