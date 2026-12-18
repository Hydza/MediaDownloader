// Only these packaged files can be requested. Order follows the original
// classic-script dependencies, including metadata parsing for photos.
const files = {
    zip: 'shared/zip.js',
    video: 'instagram/js/settings/video-download-preferences.js',
    names: 'instagram/js/settings/filename-preferences.js',
    settings: 'instagram/js/settings/settings-ui.js',
    dash: 'instagram/js/muxer/dash.js',
    muxer: 'instagram/js/muxer/muxer-client.js',
    posts: 'instagram/js/post/post.js',
    messageVideo: 'instagram/js/message-video.js',
    messages: 'instagram/js/messages.js',
    panel: 'instagram/js/media-panel.js',
    downloads: 'instagram/js/downloads.js',
};
const groups = {
    settings: ['video', 'names', 'settings'],
    metadata: ['dash', 'posts'],
    panel: ['dash', 'posts', 'panel'],
    messages: ['dash', 'messageVideo', 'messages'],
    download: ['video', 'names', 'downloads'],
    zip: ['zip', 'video', 'names', 'downloads'],
    muxer: ['dash', 'muxer'],
};

// Executed inside the sender's isolated world. Its globals outlive the
// service worker and also let a retry skip files from a partial injection.
function installed() {
    return {
        zip: typeof MediaDownloaderZip !== 'undefined',
        video: typeof videoDownloadPreferences !== 'undefined',
        names: typeof downloadFilenamePreferences !== 'undefined',
        settings: typeof showInstagramPreferences === 'function',
        dash: typeof extractMediaData === 'function',
        muxer: typeof muxDashMedia === 'function',
        posts: typeof downloadPostPhotos === 'function',
        messageVideo: typeof messageVideo !== 'undefined',
        messages: typeof instagramMessages !== 'undefined',
        downloads: typeof fetchBestMediaBlob === 'function',
        panel: typeof mediaPanel !== 'undefined',
    };
}

async function inject(target, group) {
    const probe = async () => {
        const [frame] = await chrome.scripting.executeScript({ target, func: installed });
        if (!frame?.result) throw new Error('Instagram document unavailable');
        return frame.result;
    };
    const ready = await probe();
    const missing = groups[group].filter(name => !ready[name]);
    if (!missing.length) return;
    await chrome.scripting.executeScript({ target, files: missing.map(name => files[name]) });
    const loaded = await probe();
    if (missing.some(name => !loaded[name])) throw new Error('Instagram module unavailable');
}

// Same group shares a promise. Different groups serialize their probes so
// overlapping dependencies cannot be injected twice. Never reuse a tab's
// previous document after a navigation.
const pending = new Map();
function load(sender, group) {
    const tabId = sender.tab.id;
    const key = [tabId, sender.frameId, sender.documentId].join('/');
    const queue = pending.get(key) ?? new Map();
    if (queue.has(group)) return queue.get(group);
    pending.set(key, queue);
    const target = { tabId, documentIds: [sender.documentId] };
    const job = Promise.allSettled([...queue.values()]).then(() => inject(target, group)).finally(() => {
        queue.delete(group);
        if (!queue.size) pending.delete(key);
    });
    queue.set(group, job);
    return job;
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== globalThis.mdMessages.instagram.LOAD) return;
    if (sender.id !== chrome.runtime.id || !sender.url?.startsWith('https://www.instagram.com/') ||
        !Number.isInteger(sender.tab?.id) || sender.frameId !== 0 || !sender.documentId ||
        typeof message.group !== 'string' || !Object.hasOwn(groups, message.group)) {
        respond({ ok: false });
        return;
    }
    load(sender, message.group).then(() => respond({ ok: true }), () => respond({ ok: false }));
    return true;
});
