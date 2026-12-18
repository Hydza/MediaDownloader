// A detached popup has its own active tab. All tools must keep following
// the browser window that opened it, including when the popup gains focus.
const params = new URLSearchParams(window.parent.location.search);
const source = Number(params.get('source'));
export const floating = Number.isInteger(source) && source > 0;
export const sourceWindowId = floating ? source : (await chrome.windows.getCurrent()).id;
