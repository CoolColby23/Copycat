(() => {
  'use strict';
  const { normalize, effective } = globalThis.CopycatSettings;
  const EDITORS = '.ace_editor, .monaco-editor, .CodeMirror, .cm-editor, [contenteditable="true"], [contenteditable=""]';
  const ADAPTED = '.ace_editor, .monaco-editor, .CodeMirror, .cm-editor';
  const top = window === window.top;
  let settings = normalize();
  let rules = effective(settings, location.hostname);
  let ready = false;
  let sheet;
  let plainCopy = null; // Text for an extension-initiated copy, set just before execCommand.
  let lastContextTarget = null;
  const stats = { copy: 0, select: 0, menu: 0, paste: 0, editor: 0, autofill: 0 };
  // Which feature each event type belongs to. Keydown is resolved by key below.
  const KIND = { copy: 'copy', cut: 'copy', selectstart: 'select', dragstart: 'select', contextmenu: 'menu', paste: 'paste' };
  const SHORTCUT = { c: 'copy', x: 'copy', a: 'select', v: 'paste' };
  const active = kind => ready && rules.enabled && rules[kind];

  // Register before page listeners. Native browser default actions remain intact.
  const intercept = event => {
    if (event.type === 'copy' && plainCopy !== null) {
      event.clipboardData?.setData('text/plain', plainCopy);
      plainCopy = null;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.type === 'contextmenu') lastContextTarget = event.composedPath?.()[0] ?? event.target;
    let kind = KIND[event.type];
    if (event.type === 'keydown') {
      // Fast path: most keydowns are plain typing and never touch the DOM.
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      kind = SHORTCUT[event.key?.toLowerCase()];
    }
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

  // ---- Text selection CSS ---------------------------------------------------
  // The override forces a style recalculation of every element, so it is only
  // adopted once the page actually makes something unselectable: checked when
  // you press, drag or select-all over text (Chrome resolves user-select per
  // element, so the pressed node tells us). In the copycat layer, its
  // !important also beats unlayered !important page rules.
  const CSS = `@layer copycat { *:not(.ace_editor, .monaco-editor, .CodeMirror, .cm-editor, [contenteditable],
    .ace_editor *, .monaco-editor *, .CodeMirror *, .cm-editor *, [contenteditable] *) {
    -webkit-user-select: text !important; user-select: text !important; } }`;
  let selectionBlocked = false;
  const unselectable = node => {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    if (!element || element.closest?.(EDITORS)) return false;
    const value = getComputedStyle(element).userSelect;
    return value === 'none';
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
      for (const element of unlocked) element.setAttribute('autocomplete', 'off');
      unlocked.clear();
    }
  }

  function apply() {
    rules = effective(settings, location.hostname);
    if (!sheet) {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
    }
    const others = document.adoptedStyleSheets.filter(item => item !== sheet);
    document.adoptedStyleSheets = active('select') && selectionBlocked ? [...others, sheet] : others;
    autofill(active('autofill'));
    // Lets the toolbar icon show the off state without the "tabs" permission.
    if (top) chrome.runtime?.sendMessage?.({ type: 'site-state', enabled: rules.enabled })?.catch?.(() => {});
  }

  // ---- Copying text ---------------------------------------------------------
  function clean(text) {
    return String(text)
      .replace(/[​-‍⁠﻿­]/g, '') // zero-width characters and soft hyphens
      .replace(/ /g, ' ')
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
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
    if (!text.trim()) text = element.textContent || '';
    if (!text.trim() && element.shadowRoot) text = element.shadowRoot.textContent || '';
    if (!text.trim()) text = pseudoText(element);
    return clean(text);
  }
  function copyText(text) {
    if (!text) return false;
    plainCopy = text;
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    if (plainCopy !== null) { plainCopy = null; ok = false; }
    if (!ok && navigator.clipboard?.writeText) {
      return navigator.clipboard.writeText(text).then(() => true, () => false);
    }
    return ok;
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
  function toast(message) {
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;left:50%;bottom:24px;transform:translateX(-50%)';
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = '<div style="font:600 13px/1.4 system-ui,sans-serif;background:#1e1b2e;color:#fff8f0;padding:10px 16px;border-radius:999px;box-shadow:0 8px 24px #0004"></div>';
    shadow.firstChild.textContent = message;
    document.documentElement.append(host);
    setTimeout(() => host.remove(), 1800);
  }
  function directText(element) {
    for (const node of element.childNodes) if (node.nodeType === 3 && node.textContent.trim()) return true;
    return false;
  }
  function elementAt(x, y) {
    const stack = document.elementsFromPoint(x, y).filter(element => element !== picker.host);
    // Skip transparent overlays: prefer the topmost element that holds text itself.
    return stack.find(directText) || stack.find(element => element.innerText?.trim()) || stack[0];
  }
  function startPicker() {
    if (picker || !document.documentElement) return;
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none';
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>
      .box{position:fixed;border:2px solid #ff7a45;background:rgb(255 122 69/.12);border-radius:4px;pointer-events:none;transition:all 60ms}
      .tip{position:fixed;left:50%;top:16px;transform:translateX(-50%);font:600 12px/1.4 system-ui,sans-serif;background:#1e1b2e;color:#fff8f0;padding:8px 14px;border-radius:999px;box-shadow:0 8px 24px #0004;white-space:nowrap}
      </style><div class="box"></div><div class="tip">Click or Enter to copy · ↑ ↓ resize · Esc to cancel</div>`;
    document.documentElement.append(host);
    picker = { host, box: shadow.querySelector('.box'), current: null, trail: [] };
    const show = element => {
      picker.current = element;
      const rect = element?.getBoundingClientRect();
      if (!rect) return;
      Object.assign(picker.box.style, { left: `${rect.left - 2}px`, top: `${rect.top - 2}px`, width: `${rect.width + 4}px`, height: `${rect.height + 4}px` });
    };
    const block = event => { event.preventDefault(); event.stopImmediatePropagation(); };
    const finish = element => {
      stopPicker();
      const text = element ? textOf(element) : '';
      Promise.resolve(copyText(text)).then(ok => toast(ok ? `Copied ${[...text].length.toLocaleString('en-US')} characters` : text ? 'Copy failed. Try again.' : 'No text found there.'));
    };
    // Keep the highlight on the element while the page scrolls or resizes.
    let frame = 0;
    const follow = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; if (picker?.current) show(picker.current); });
    };
    const handlers = {
      mousemove: event => { picker.trail = []; show(elementAt(event.clientX, event.clientY)); },
      mousedown: block, mouseup: block, pointerdown: block, pointerup: block,
      scroll: follow, resize: follow,
      click: event => {
        block(event);
        finish(picker.current || elementAt(event.clientX, event.clientY));
      },
      keydown: event => {
        if (event.key === 'Escape') { block(event); stopPicker(); toast('Picker cancelled'); }
        else if (event.key === 'Enter' && picker.current) { block(event); finish(picker.current); }
        else if (event.key === 'ArrowUp' && picker.current?.parentElement && picker.current.parentElement !== document.documentElement) {
          block(event); picker.trail.push(picker.current); show(picker.current.parentElement);
        } else if (event.key === 'ArrowDown' && picker.trail.length) { block(event); show(picker.trail.pop()); }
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

  // ---- Blocker detection ----------------------------------------------------
  const INLINE = ['oncopy', 'oncut', 'onpaste', 'oncontextmenu', 'onselectstart', 'ondragstart'];
  function blockers() {
    const found = { listeners: {}, inline: 0, css: 0, autocomplete: 0 };
    // Page-world listener registrations come from editor-bridge.js.
    const receive = event => { try { found.listeners = JSON.parse(event.detail); } catch { /* ignore */ } };
    window.addEventListener('copycat:blockers', receive, { once: true });
    window.dispatchEvent(new CustomEvent('copycat:blockers-query'));
    window.removeEventListener('copycat:blockers', receive);
    found.inline = document.querySelectorAll(INLINE.map(name => `[${name}]`).join(',')).length;
    for (const sheetItem of document.styleSheets) {
      let cssRules;
      try { cssRules = sheetItem.cssRules; } catch { continue; } // cross-origin sheet
      for (const rule of cssRules) if (rule.style && /none/.test(rule.style.userSelect || rule.style.webkitUserSelect || '')) found.css++;
    }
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
      case 'copy-plain': {
        const text = clean(selectedText() || message.fallback || '');
        Promise.resolve(copyText(text)).then(ok => { toast(ok ? 'Copied as plain text' : 'Copy failed. Try again.'); respond({ ok }); });
        return true;
      }
      case 'copy-element': {
        const element = lastContextTarget?.nodeType === 1 ? lastContextTarget : lastContextTarget?.parentElement;
        // Grow from tiny inline targets to the nearest block with real text.
        let target = element;
        while (target && target.parentElement && textOf(target).length < 2) target = target.parentElement;
        const text = target ? textOf(target) : '';
        Promise.resolve(copyText(text)).then(ok => { toast(ok ? `Copied ${[...text].length.toLocaleString('en-US')} characters` : 'No text found there.'); respond({ ok }); });
        return true;
      }
      case 'start-picker':
        if (!top) return;
        startPicker();
        respond({ ok: true });
        return;
    }
  });
  chrome.storage.local.get(null).then(value => { settings = normalize(value); ready = true; apply(); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const next = { ...settings };
    for (const [key, change] of Object.entries(changes)) next[key] = change.newValue;
    settings = normalize(next);
    apply();
  });
  if (!document.documentElement) document.addEventListener('DOMContentLoaded', () => ready && apply(), { once: true });
  // Test hooks (no extension API involved).
  globalThis.__copycatTest = { textOf, clean, copyText, startPicker, stopPicker, blockers, selectionActive: () => document.adoptedStyleSheets.includes(sheet), pickerActive: () => Boolean(picker) };
})();
