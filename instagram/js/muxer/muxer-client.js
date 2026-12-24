const DASH_MUXER_MESSAGE_SOURCE = 'mediadownloader-ig-muxer';
const dashMuxerUrl = chrome.runtime.getURL('instagram/muxer/muxer-frame.html');
const dashMuxerOrigin = new URL(dashMuxerUrl).origin;
let dashMuxerFrame;
let dashMuxerReadyPromise;
let dashMuxerRequestId = 0;
let dashMuxerIdleTimer;
const dashMuxerRequests = new Map();

function resetDashMuxer(error) {
    dashMuxerFrame?.remove();
    dashMuxerFrame = dashMuxerReadyPromise = null;
    for (const pending of dashMuxerRequests.values()) pending.reject(error);
    dashMuxerRequests.clear();
}

function ensureDashMuxer() {
    clearTimeout(dashMuxerIdleTimer);
    if (dashMuxerReadyPromise && dashMuxerFrame.isConnected) return dashMuxerReadyPromise;
    if (dashMuxerFrame) resetDashMuxer(new Error('Muxer disconnected'));
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.src = dashMuxerUrl;
    frame.setAttribute('aria-hidden', 'true');
    dashMuxerFrame = frame;
    dashMuxerReadyPromise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => resetDashMuxer(new Error('Muxer failed to load')), 15000);
        const finish = callback => value => {
            clearTimeout(timer);
            callback(value);
        };
        dashMuxerRequests.set('ready', { resolve: finish(resolve), reject: finish(reject) });
    });
    document.documentElement.appendChild(frame);
    return dashMuxerReadyPromise;
}

window.addEventListener('pagehide', () => resetDashMuxer(new DOMException('Page closed', 'AbortError')));
window.addEventListener('message', event => {
    if (!dashMuxerFrame || event.origin !== dashMuxerOrigin || event.source !== dashMuxerFrame.contentWindow) return;
    const data = event.data;
    if (data?.source !== DASH_MUXER_MESSAGE_SOURCE) return;
    const key = data.type === 'ready' ? 'ready' : data.requestId;
    const pending = dashMuxerRequests.get(key);
    if (!pending) return;
    if (data.type === 'progress') {
        pending.progress(data);
        return;
    }
    dashMuxerRequests.delete(key);
    if (data.type === 'ready' || data.type === 'result') pending.resolve(data.blob);
    else pending.reject(new Error(data.message || 'Muxing failed'));
});

async function muxDashMedia(dash, onProgress) {
    await ensureDashMuxer();
    const requestId = ++dashMuxerRequestId;
    let timer;
    function renew() {
        clearTimeout(timer);
        timer = setTimeout(() => {
            const error = new Error('Muxer timed out');
            dashMuxerRequests.get(requestId)?.reject(error);
            dashMuxerRequests.delete(requestId);
            if (!dashMuxerRequests.size) resetDashMuxer(error);
        }, 120000);
    }
    try {
        return await new Promise((resolve, reject) => {
            dashMuxerRequests.set(requestId, {
                resolve, reject,
                progress({ stage, percent }) {
                    renew();
                    onProgress?.({ stage, percent });
                },
            });
            renew();
            dashMuxerFrame.contentWindow.postMessage({
                source: DASH_MUXER_MESSAGE_SOURCE, type: 'mux', requestId,
                videoUrl: dash.videoUrl, audioUrl: dash.audioUrl,
            }, dashMuxerOrigin);
        });
    } finally {
        clearTimeout(timer);
        dashMuxerRequests.delete(requestId);
        // The frame keeps the MP4 library loaded. Release it once unused.
        clearTimeout(dashMuxerIdleTimer);
        dashMuxerIdleTimer = setTimeout(() => {
            if (!dashMuxerRequests.size) resetDashMuxer();
        }, 60000);
    }
}
