'use strict';
chrome.storage?.local.get(null).then(value => CopycatSettings.applyTheme(CopycatSettings.normalize(value).theme), () => {});
document.getElementById('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
CopycatSettings.applyBrowser();
document.getElementById('shortcuts').addEventListener('click', async () => {
  const note = document.getElementById('shortcuts-help');
  note.textContent = await CopycatSettings.openShortcuts();
  note.hidden = !note.textContent;
});
