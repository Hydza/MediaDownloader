// Chrome ignores download({ filename }) when this extension has an
// onDeterminingFilename listener, even if the listener calls suggest().
// Only suggest names for our own requests. The event can precede the ID.
const filenameEvent = chrome.downloads.onDeterminingFilename;
const byId = new Map();
const waiting = new Map();

function take(url, entry) {
    const list = waiting.get(url);
    if (!list) return;
    const index = entry ? list.indexOf(entry) : 0;
    if (index < 0) return;
    const [request] = list.splice(index, 1);
    if (!list.length) waiting.delete(url);
    return request;
}

filenameEvent?.addListener((item, suggest) => {
    if (item.byExtensionId !== chrome.runtime.id || (!byId.size && !waiting.size)) return suggest();
    const request = byId.get(item.id) ?? take(item.url) ?? take(item.finalUrl);
    if (!request) return suggest();
    byId.delete(item.id);
    suggest({ filename: request.name(item), conflictAction: 'uniquify' });
});

chrome.downloads.onChanged.addListener(delta => {
    if (delta.state?.current === 'complete' || delta.state?.current === 'interrupted') byId.delete(delta.id);
});

export async function downloadNamed(options, name) {
    if (!filenameEvent) return chrome.downloads.download(options);
    const { url, filename } = options;
    const entry = { name: name ?? (() => filename) };
    if (!waiting.has(url)) waiting.set(url, []);
    waiting.get(url).push(entry);
    let id;
    try {
        id = await chrome.downloads.download(options);
        return id;
    } finally {
        if (take(url, entry) && id != null) byId.set(id, entry);
    }
}
