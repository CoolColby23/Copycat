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
  const adapters = [
    function ace(root, text) {
      const editor = root.matches('.ace_editor') && root.env?.editor;
      if (!editor || editor.getReadOnly() || editor.inMultiSelectMode) return false;
      editor.session.markUndoGroup();
      const end = editor.session.replace(editor.getSelectionRange(), text);
      editor.selection.moveToPosition(end);
      editor.clearSelection();
      editor.session.markUndoGroup();
      return true;
    },
    function codeMirror5(root, text) {
      const cm = root.matches('.CodeMirror') && root.CodeMirror;
      if (!cm || cm.getOption('readOnly')) return false;
      cm.replaceSelection(text, 'end', 'paste');
      return true;
    },
    function codeMirror6(root, text) {
      if (!root.matches('.cm-editor')) return false;
      const view = cm6View(root);
      if (!view || view.state.readOnly || !view.state.replaceSelection) return false;
      view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true });
      return true;
    },
    function monaco(root, text, target) {
      const api = window.monaco?.editor;
      if (!root.matches('.monaco-editor') || typeof api?.getEditors !== 'function') return false;
      const editor = api.getEditors().find(item => item.getDomNode?.()?.contains(target));
      if (!editor || editor.getRawOptions?.().readOnly) return false;
      const selections = editor.getSelections?.() || [];
      if (!selections.length) return false;
      editor.pushUndoStop();
      editor.executeEdits('copycat', selections.map(range => ({ range, text, forceMoveMarkers: true })));
      editor.pushUndoStop();
      return true;
    }
  ];
  window.addEventListener('copycat:editor-paste', event => {
    const target = event.target;
    const root = target?.closest?.('.ace_editor, .CodeMirror, .cm-editor, .monaco-editor');
    if (!root || typeof event.detail !== 'string') return;
    for (const adapter of adapters) {
      try {
        if (adapter(root, event.detail, target)) {
          event.preventDefault(); // Synchronous acknowledgement to the isolated script.
          return;
        }
      } catch { /* Fall through to the editor's own paste handling. */ }
    }
  }, true);

  // ---- Listener registrations (for the popup's "found on this page") -------
  // A thin pass-through wrapper: it records the event type and target, then
  // calls the original method unchanged.
  const WATCHED = new Set(['copy', 'cut', 'paste', 'contextmenu', 'selectstart', 'dragstart']);
  const EDITORS = '.ace_editor, .monaco-editor, .CodeMirror, .cm-editor, [contenteditable]';
  const seen = [];
  const original = EventTarget.prototype.addEventListener;
  const wrapped = {
    addEventListener(type, listener, options) {
      if (WATCHED.has(type) && seen.length < 500 && listener) {
        try { seen.push({ type, target: new WeakRef(this) }); } catch { /* not a WeakRef-able target */ }
      }
      return Reflect.apply(original, this, arguments);
    }
  }.addEventListener;
  Object.defineProperty(wrapped, 'name', { value: 'addEventListener' });
  wrapped.toString = original.toString.bind(original);
  EventTarget.prototype.addEventListener = wrapped;
  const LABEL = { copy: 'copy', cut: 'copy', paste: 'paste', contextmenu: 'menu', selectstart: 'select', dragstart: 'select' };
  window.addEventListener('copycat:blockers-query', () => {
    const counts = {};
    for (const { type, target } of seen) {
      const node = target.deref();
      if (!node) continue;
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
