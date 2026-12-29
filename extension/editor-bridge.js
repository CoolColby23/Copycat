// Runs in the page world solely to reach editor-owned document APIs and to
// notice which clipboard/selection listeners the page registers.
// No extension APIs, clipboard API, storage, network or simulated keystrokes.
(() => {
  'use strict';
  // Find a CodeMirror 6 EditorView from its DOM (supports cmTile in 6.38+ and
  // cmView in earlier 6.x releases; mirrors EditorView.findFromDOM).
  function cm6View(root) {
    const content = root.querySelector('.cm-content');
    const tile = content?.cmTile || root.cmTile;
    if (tile?.root?.view) return tile.root.view;
    const view = content?.cmView || root.cmView;
    return view?.rootView?.view || view?.view || null;
  }
  // Each adapter replaces the editor's real selection with plain text through
  // the editor's own API, keeping its change notifications and undo history.
  // Null text only asks whether the editor can be reached that way.
  const adapters = [
    function ace(root, text) {
      const editor = root.matches('.ace_editor') && root.env?.editor;
      if (!editor) return false;
      if (text === null) return true;
      if (editor.getReadOnly() || editor.inMultiSelectMode) return false;
      editor.session.markUndoGroup();
      const end = editor.session.replace(editor.getSelectionRange(), text);
      editor.selection.moveToPosition(end);
      editor.clearSelection();
      editor.session.markUndoGroup();
      return true;
    },
    function codeMirror5(root, text) {
      const cm = root.matches('.CodeMirror') && root.CodeMirror;
      if (!cm) return false;
      if (text === null) return true;
      if (cm.getOption('readOnly')) return false;
      cm.replaceSelection(text, 'end', 'paste');
      return true;
    },
    function codeMirror6(root, text) {
      if (!root.matches('.cm-editor')) return false;
      const view = cm6View(root);
      if (!view?.state.replaceSelection) return false;
      if (text === null) return true;
      if (view.state.readOnly) return false;
      view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true });
      return true;
    },
    function monaco(root, text, target) {
      const api = window.monaco?.editor;
      if (!root.matches('.monaco-editor') || typeof api?.getEditors !== 'function') return false;
      const editor = api.getEditors().find(item => item.getDomNode?.()?.contains(target));
      if (!editor) return false;
      if (text === null) return true;
      if (editor.getRawOptions?.().readOnly) return false;
      const selections = editor.getSelections?.() || [];
      if (!selections.length) return false;
      editor.pushUndoStop();
      editor.executeEdits('copycat', selections.map(range => ({ range, text, forceMoveMarkers: true })));
      editor.pushUndoStop();
      return true;
    }
  ];
  const reach = event => {
    const target = event.target;
    const root = target?.closest?.('.ace_editor, .CodeMirror, .cm-editor, .monaco-editor');
    const text = event.type === 'copycat:editor-check' ? null : event.detail;
    if (!root || (text !== null && typeof text !== 'string')) return;
    for (const adapter of adapters) {
      try {
        if (adapter(root, text, target)) {
          event.preventDefault(); // Synchronous acknowledgement to the isolated script.
          return;
        }
      } catch { /* Fall through to the editor's own paste handling. */ }
    }
  };
  window.addEventListener('copycat:editor-paste', reach, true);
  window.addEventListener('copycat:editor-check', reach, true);

  // ---- Listener registrations (for the popup's "found on this page") -------
  // Thin pass-through wrappers: they record which listeners are registered (as
  // the browser does: once per type, function and capture flag) and removed,
  // then call the original method unchanged.
  const WATCHED = new Set(['copy', 'cut', 'paste', 'contextmenu', 'selectstart', 'dragstart']);
  const EDITORS = '.ace_editor, .monaco-editor, .CodeMirror, .cm-editor, [contenteditable]';
  let seen = [];
  const captures = options => Boolean(typeof options === 'object' ? options?.capture : options);
  // Read once, as the browser does, so a page's getters can't answer us and the
  // browser differently. Primitives and missing options pass through.
  const once = (options, keys) => options && typeof options === 'object' ? Object.fromEntries(keys.map(key => [key, options[key]])) : options;
  const find = (target, type, listener, capture) => seen.findIndex(item => item.type === type && item.capture === capture && item.target.deref() === target && item.listener.deref() === listener && !item.signal?.deref()?.aborted);
  const { addEventListener: original, removeEventListener: originalRemove } = EventTarget.prototype;
  const wrapped = {
    addEventListener(type, listener, options) {
      if (WATCHED.has(type) && listener) {
        options = once(options, ['capture', 'once', 'passive', 'signal']);
        try {
          const target = this ?? window, capture = captures(options);
          if (seen.length >= 500) seen = seen.filter(item => item.target.deref() && item.listener.deref());
          if (seen.length < 500 && !options?.signal?.aborted && find(target, type, listener, capture) < 0) {
            seen.push({ type, capture, target: new WeakRef(target), listener: new WeakRef(listener), signal: options?.signal && new WeakRef(options.signal) });
          }
        } catch { /* not a WeakRef-able target */ }
        return Reflect.apply(original, this, [type, listener, options]);
      }
      return Reflect.apply(original, this, arguments);
    },
    removeEventListener(type, listener, options) {
      if (WATCHED.has(type) && listener) {
        options = once(options, ['capture']);
        try {
          const at = find(this ?? window, type, listener, captures(options));
          if (at >= 0) seen.splice(at, 1);
        } catch { /* not a target we track */ }
        return Reflect.apply(originalRemove, this, [type, listener, options]);
      }
      return Reflect.apply(originalRemove, this, arguments);
    }
  };
  for (const [name, native] of [['addEventListener', original], ['removeEventListener', originalRemove]]) {
    wrapped[name].toString = native.toString.bind(native);
    EventTarget.prototype[name] = wrapped[name];
  }
  const LABEL = { copy: 'copy', cut: 'copy', paste: 'paste', contextmenu: 'menu', selectstart: 'select', dragstart: 'select' };
  window.addEventListener('copycat:blockers-query', () => {
    const counts = {};
    for (const { type, target, listener, signal } of seen) {
      const node = target.deref();
      if (!node || !listener.deref() || signal?.deref()?.aborted) continue;
      // Editors register clipboard listeners for their own features; skip them.
      if (node.nodeType === 1 && (!node.isConnected || node.closest(EDITORS))) continue;
      counts[LABEL[type]] = (counts[LABEL[type]] || 0) + 1;
    }
    for (const holder of [window, document, document.body, document.documentElement]) {
      if (!holder) continue;
      for (const type of WATCHED) if (typeof holder['on' + type] === 'function') counts[LABEL[type]] = (counts[LABEL[type]] || 0) + 1;
    }
    window.dispatchEvent(new CustomEvent('copycat:blockers', { detail: JSON.stringify(counts) }));
  });
})();
