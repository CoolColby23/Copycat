'use strict';
// Messages from the service worker, addressed with target: 'offscreen'.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.target !== 'offscreen' || sender.id !== chrome.runtime.id) return;
  if (message.type === 'ocr') {
    CopycatOCR.recognize(message.image).then(
      result => respond({ ok: true, ...result }),
      error => respond({ ok: false, message: String(error?.message || error) })
    );
    return true;
  }
  if (message.type === 'clipboard') {
    // execCommand works here without a click thanks to clipboardWrite.
    const box = document.getElementById('clip');
    box.value = message.text;
    box.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    box.value = '';
    respond({ ok });
  }
});
