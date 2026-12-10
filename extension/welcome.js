'use strict';
chrome.storage?.local.get(null).then(value => CopycatSettings.applyTheme(CopycatSettings.normalize(value).theme), () => {});
document.getElementById('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
document.getElementById('shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
