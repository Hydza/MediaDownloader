// All modules register their listeners synchronously when Chrome wakes the worker.
import './shared/message-types.js';
import './shared/diagnostic-store.js';
import './facebook/service-worker.js';
import './gallery/service-worker.js';
import './instagram/service-worker.js';

// A window-wide panel follows navigation and tab changes. Keep the toolbar
// gesture for activeTab, including when the panel is already open.
chrome.action.onClicked.addListener(async ({ windowId }) => {
    if (chrome.sidePanel?.open) {
        try {
            await chrome.sidePanel.open({ windowId });
            return;
        } catch (error) {
            console.debug('Side panel unavailable', error.message);
        }
    }
    // Some Chromium browsers disable the native sidebar.
    await chrome.windows.create({
        type: 'popup', width: 700, height: 720,
        url: chrome.runtime.getURL('panel/index.html?source=' + windowId),
    });
});
