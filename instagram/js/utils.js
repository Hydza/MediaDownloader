const IG_POST_REGEX = /^\/(?:[\w.]+\/)?(p|tv|reel|reels)\/(?!audio(?:\/|$)|liked_by(?:\/|$))([\w-]+)(?:\/|$)/;
const IG_BASE_URL = window.location.origin + '/';

// Preserve the full permalink for navigation, GraphQL and cache keys.
// Only the first 11 characters of a private permalink encode the media ID.
function canonicalPostCode(code) {
    return code.length >= 38 && code.length <= 40 ? code.slice(0, 11) : code;
}

function matchesPostCode(code, shortcode) {
    return code === shortcode || code === canonicalPostCode(shortcode);
}

const POST_CDN = /^https:\/\/[\w.-]+\.(?:cdninstagram\.com|fbcdn\.net)\//i;

// Posts and stories use these types before the filename editor is loaded.
const DOWNLOAD_FILENAME_SCOPES = Object.freeze({
    POST: 'post',
    STORIES: 'stories',
    HIGHLIGHTS: 'highlights',
});

function findDirectChild(container, descendant) {
    let child = descendant;
    while (child?.parentElement && child.parentElement !== container) child = child.parentElement;
    return child?.parentElement === container ? child : null;
}

// Instagram can change typefaces and weights independently of the OS theme.
function matchInstagramType(destination, label) {
    const style = getComputedStyle(label);
    for (const name of ['fontFamily', 'fontWeight', 'fontSize', 'lineHeight', 'letterSpacing', 'fontVariationSettings']) {
        if (destination.style[name] !== style[name]) destination.style[name] = style[name];
    }
}

/**
 * The Instagram backend determines the maximum image resolution to return
 * based on the `wd` and `dpr` cookies.
 */
function setPreferredMediaResolutionCookies(attributes) {
    // 3840 × 2160
    const width = 3840 / 2;
    const height = 2160 / 2 - 100;
    const dpr = 2; // device pixel ratio
    Cookies.set('wd', `${width}x${height}`, attributes);
    Cookies.set('dpr', dpr, attributes);
}

// Path-specific cookies take precedence over Instagram's site-wide display values.
// Serialize matching requests across tabs so cleanup cannot race the next fetch.
async function fetchMediaWithResolution(apiURL, options) {
    const scope = { path: apiURL.pathname, secure: true };
    const request = async () => {
        try {
            // Expire automatically if the tab closes before cleanup.
            setPreferredMediaResolutionCookies({ ...scope, expires: new Date(Date.now() + 20000) });
            return await fetch(apiURL.href, options);
        } finally {
            Cookies.remove('wd', scope);
            Cookies.remove('dpr', scope);
        }
    };
    return navigator.locks ? navigator.locks.request(`mediadownloader:resolution:${scope.path}`, { signal: options.signal }, request) : request();
}

// A redirect can end at an HTML page with status 200. Keep response bodies
// out of diagnostics and let callers distinguish this from a cancelled read.
async function readInstagramJson(response, endpoint) {
    const failure = new Error('Instagram ' + endpoint + ' failed (' + response.status + ')');
    failure.status = response.status;
    if (response.redirected && /^\/(?:accounts\/login|challenge|checkpoint)(?:\/|$)/.test(new URL(response.url).pathname)) {
        failure.code = 'SESSION_REQUIRED';
        throw failure;
    }
    if (!response.ok) throw failure;
    if (/^(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get('content-type') || '')) {
        // Avoid buffering a login page or error document just to reject it.
        void response.body?.cancel().catch(() => {});
        failure.code = 'INVALID_RESPONSE';
        failure.message = 'Instagram ' + endpoint + ' returned HTML';
        throw failure;
    }

    // Some responses include a JSON guard. Strip only the known prefix.
    const body = (await response.text()).trimStart().replace(/^for\s*\(\s*;\s*;\s*\)\s*;\s*/, '');
    if (body.startsWith('{') || body.startsWith('[')) {
        try {
            return JSON.parse(body);
        } catch (error) {
            if (!(error instanceof SyntaxError)) throw error;
        }
    }
    failure.code = 'INVALID_RESPONSE';
    failure.message = 'Instagram ' + endpoint + (body.startsWith('<') ? ' returned HTML' : ' returned invalid JSON');
    throw failure;
}

// Bound the wait for the resolution lock, response headers and JSON body.
async function fetchInstagramJson(path, { signal, fullResolution = true, query } = {}) {
    const deadline = AbortSignal.timeout(12000);
    const url = new URL(path, IG_BASE_URL);
    const options = {
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
        credentials: 'include',
        headers: {
            accept: 'application/json',
            'x-csrftoken': Cookies.get('csrftoken') || '',
            'x-ig-app-id': '936619743392459',
            'x-ig-www-claim': sessionStorage.getItem('www-claim-v2') || '0',
            'x-requested-with': 'XMLHttpRequest',
        },
    };
    if (query) {
        options.method = 'POST';
        options.headers['x-fb-friendly-name'] = query.name;
        options.headers['content-type'] = 'application/x-www-form-urlencoded';
        options.body = new URLSearchParams({
            ...getRelayToken(),
            fb_api_caller_class: 'RelayModern',
            fb_api_req_friendly_name: query.name,
            doc_id: query.docId,
            variables: JSON.stringify(query.variables),
            server_timestamps: true,
        });
    }
    const done = mdTrace.time(query ? 'api.graphql' : 'api.media', { fullResolution });
    try {
        const response = fullResolution
            ? await fetchMediaWithResolution(url, options)
            : await fetch(url, options);
        const result = await readInstagramJson(response, query?.name || 'media info');
        done({ status: response.status });
        return result;
    } catch (error) {
        done({}, error, signal?.aborted ? 'info' : 'warn');
        throw error;
    }
}

async function queryInstagram(name, docId, variables, options) {
    const json = await fetchInstagramJson('/graphql/query', { ...options, query: { name, docId, variables } });
    return json?.data;
}

const inlineDownloadProgressState = new Map();

function getInlineDownloadButtons(button, operationKey) {
    const buttons = button ? [button] : [];
    if (!operationKey) return buttons;

    const selector = '[data-download-operation-key="' + CSS.escape(operationKey) + '"]';
    for (const candidate of document.querySelectorAll(selector)) {
        if (candidate !== button) buttons.push(candidate);
    }
    return buttons;
}

function applyInlineDownloadProgress(button, percent) {
    const value = Math.max(0, Math.min(100, Number(percent) || 0));
    button.classList.add('md-ig-inline-downloading');
    button.disabled = true;
    button.style.setProperty('--inline-download-progress', `${value}%`);
    button.setAttribute('aria-busy', 'true');
    button.setAttribute('aria-valuenow', Math.round(value));
}

function clearInlineDownloadProgress(button) {
    button.classList.remove('md-ig-inline-downloading');
    button.disabled = false;
    button.style.removeProperty('--inline-download-progress');
    button.removeAttribute('aria-busy');
    button.removeAttribute('aria-valuenow');
}

function setInlineDownloadProgress(button, percent, operationKey = button?.dataset.downloadOperationKey || '') {
    const value = Math.max(0, Math.min(100, Number(percent) || 0));
    if (operationKey) {
        if (inlineDownloadProgressState.get(operationKey) === value && button?.disabled) return;
        inlineDownloadProgressState.set(operationKey, value);
    }
    for (const candidate of getInlineDownloadButtons(button, operationKey)) {
        applyInlineDownloadProgress(candidate, value);
    }
}

function restoreInlineDownloadProgress(button) {
    const operationKey = button?.dataset.downloadOperationKey || '';
    if (!operationKey || !inlineDownloadProgressState.has(operationKey)) return;
    applyInlineDownloadProgress(button, inlineDownloadProgressState.get(operationKey));
}

function resetInlineDownloadProgress(button, operationKey = button?.dataset.downloadOperationKey || '') {
    const buttons = getInlineDownloadButtons(button, operationKey);
    if (operationKey) inlineDownloadProgressState.delete(operationKey);
    for (const candidate of buttons) clearInlineDownloadProgress(candidate);
}

function instagramRequestMessage(error, text) {
    if (error.code === 'ZIP_TOO_LARGE') return text(
        'El ZIP supera los 640 MiB. Selecciona menos archivos.',
        'The ZIP exceeds 640 MiB. Select fewer files.',
    );
    if (error.message === 'No downloadable media' || error.message === 'No downloadable media found') return text(
        'No se encontraron archivos para descargar. Espera a que aparezca la foto o el video y vuelve a intentarlo.',
        'No downloadable files found. Wait for the photo or video to appear and try again.',
    );
    if (error.code === 'SESSION_REQUIRED' || error.status === 401 || error.status === 403) return text(
        'Revisa tu sesión en Instagram y vuelve a intentarlo.',
        'Check your Instagram session and try again.',
    );
    if (error.code === 'INVALID_RESPONSE') return text(
        'Instagram no entregó los archivos. Cuando veas la foto o el video, vuelve a intentarlo.',
        'Instagram did not return the files. Try again once the photo or video is visible.',
    );
    if (error.status === 400) return text(
        'Instagram rechazó la consulta (400). Abre el contenido en una pestaña nueva y vuelve a intentarlo.',
        'Instagram rejected the request (400). Open the content in a new tab and try again.',
    );
    if (error.status === 429) return text(
        'Instagram limitó las consultas. Espera unos minutos y vuelve a intentarlo.',
        'Instagram is limiting requests. Wait a few minutes and try again.',
    );
    if (error.name === 'TimeoutError') return text('Instagram tardó demasiado. Vuelve a intentarlo.', 'Instagram timed out. Try again.');
    return '';
}

function createInstagramNotice(text, action, run, dismissible = false) {
    const notice = document.createElement('div');
    notice.className = 'md-ig-video-notice';
    notice.setAttribute('role', 'status');
    notice.append(text);
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = action || instagramText('Cerrar', 'Close');
    control.onclick = () => {
        notice.remove();
        run?.();
    };
    notice.append(control);
    if (dismissible) {
        const close = document.createElement('button');
        close.type = 'button';
        close.setAttribute('aria-label', instagramText('Cerrar', 'Close'));
        close.innerHTML = mediaDownloaderIcons.svg('close');
        close.onclick = () => notice.remove();
        notice.append(close);
    }
    document.body.append(notice);
    return notice;
}

// A failed download must say so on the page, not only in a tooltip.
let downloadNotice;
function clearDownloadNotice() {
    downloadNotice?.remove();
    downloadNotice = null;
}

function showDownloadNotice(text) {
    clearDownloadNotice();
    downloadNotice = createInstagramNotice(text);
}

function reportDownloadFailure(error, text) {
    // Message videos explain their own failure and offer an alternative.
    if (error.name === 'AbortError' || error.code === 'MESSAGE_VIDEO_UNAVAILABLE' || !chrome.runtime?.id) return;
    const known = text || instagramRequestMessage(error, instagramText);
    if (known) console.debug('[MediaDownloader]', error.message);
    else console.warn('[MediaDownloader]', error);
    showDownloadNotice(known || instagramText('No se pudo descargar. Vuelve a intentarlo.', 'Could not download. Try again.'));
}

// Share the same eight metadata slots across posts, stories and highlights.
// Never retain message attachments, partial carousels or downloaded files.
const recentMedia = new Map();
window.addEventListener('pagehide', () => recentMedia.clear());

async function loadInstagramMedia(target, signal) {
    if (!target) return null;
    signal?.throwIfAborted();
    const cached = recentMedia.get(target.key);
    if (cached && cached.expires > performance.now() &&
        (!target.id || cached.data.media.some(item => getMediaId(item.id) === target.id))) {
        mdTrace(target.type === 'post' ? 'post.cache' : 'story.cache');
        return cached.data;
    }
    recentMedia.delete(target.key);
    const done = mdTrace.time('media.load', { post: target.type === 'post', message: target.type === 'message' });
    try {
        const data = target.type === 'message' ? (target === messageControls.target() ? target.data : null)
            : target.type === 'post' ? await downloadPostPhotos(target, signal) : await downloadStoryPhotos(target, signal);
        signal?.throwIfAborted();
        if (target.key && target.type !== 'message' && data?.media.length && data.media.length <= 20 &&
            !data.partial && !data.rendered && !(data.total > data.media.length)) {
            if (recentMedia.size >= 8) recentMedia.delete(recentMedia.keys().next().value);
            const ttl = target.type === 'post' ? 30000 : 10000;
            recentMedia.set(target.key, { data, expires: performance.now() + ttl });
        }
        done({ count: data?.media.length ?? 0, partial: !!data?.partial, rendered: !!data?.rendered }, null, data?.media.length ? 'info' : 'warn');
        return data;
    } catch (error) {
        done({ cancelled: !!signal?.aborted }, error, signal?.aborted ? 'info' : 'error');
        throw error;
    }
}

function getMediaId(value) {
    return String(value ?? '').match(/^\d+/)?.[0] ?? '';
}

function getMediaCacheId(mediaUrl) {
    if (!mediaUrl || mediaUrl.startsWith('blob:')) return '';
    try {
        let cacheKey = new URL(mediaUrl).searchParams.get('ig_cache_key') || '';
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                cacheKey = decodeURIComponent(cacheKey);
            } catch {
                break;
            }
        }
        return atob(cacheKey.split('.')[0]).match(/\d{10,}/)?.[0] ?? '';
    } catch {
        return '';
    }
}

function getMediaUrlPath(mediaUrl) {
    if (!mediaUrl || mediaUrl.startsWith('blob:')) return '';
    try {
        return new URL(mediaUrl).pathname;
    } catch {
        return '';
    }
}

function findMediaByRenderedUrl(data, mediaUrl) {
    const selectedCacheId = getMediaCacheId(mediaUrl);
    if (selectedCacheId) {
        const mediaByCacheId = data.media.find(item => getMediaId(item.id) === selectedCacheId ||
            [item.url, item.previewUrl].some(url => getMediaCacheId(url) === selectedCacheId));
        if (mediaByCacheId) return mediaByCacheId;
    }

    const selectedPath = getMediaUrlPath(mediaUrl);
    if (!selectedPath) return null;
    // Some CDN paths are shared. Different cache keys identify different slides.
    return data.media.find(item => [item.url, item.previewUrl].some(url =>
        getMediaUrlPath(url) === selectedPath && (!selectedCacheId || !getMediaCacheId(url)),
    )) ?? null;
}

function resolveSelectedStoryMedia(data, selection) {
    if (!selection) return null;

    const selectedMediaId = getMediaId(selection.mediaId);
    if (selectedMediaId) {
        const mediaById = data.media.find((item) => getMediaId(item.id) === selectedMediaId);
        if (mediaById) return mediaById;
    }

    const mediaBySource = findMediaByRenderedUrl(data, selection.sourceUrl);
    if (mediaBySource) return mediaBySource;

    const mediaByPoster = findMediaByRenderedUrl(data, selection.posterUrl);
    if (mediaByPoster) return mediaByPoster;

    // A lone story needs no index, unless the player names a different file.
    const named = selectedMediaId || [selection.sourceUrl, selection.posterUrl].some(url => getMediaCacheId(url));
    if (!named && !data.partial && data.media.length === 1) return data.media[0];
    if (!selection.stable) return null;

    const index = Number(selection.index);
    const itemCount = Number(selection.itemCount);
    if (
        selection.indexConfident &&
        Number.isInteger(index) &&
        index >= 0 &&
        index < data.media.length &&
        itemCount === data.media.length
    ) {
        return data.media[index];
    }

    return null;
}

function resolveSelectedPostMedia(data, selection, shortcode) {
    if (!selection || selection.shortcode !== shortcode) return null;

    const mediaBySource =
        findMediaByRenderedUrl(data, selection.sourceUrl) ?? findMediaByRenderedUrl(data, selection.posterUrl);
    if (mediaBySource) return mediaBySource;

    // A partial list can start in the middle of the original carousel.
    if (data.partial || !selection.stable) return null;

    const index = Number(selection.index);
    const itemCount = Number(selection.itemCount);
    const indexMatchesMedia = selection.indexSource === 'track' || itemCount === data.media.length;
    const mediaByIndex =
        selection.indexConfident &&
        Number.isInteger(index) &&
        index >= 0 &&
        index < data.media.length &&
        indexMatchesMedia
            ? data.media[index]
            : null;

    return mediaByIndex;
}

function selectionsMatch(previous, current) {
    return Boolean(previous) && ['mediaId', 'shortcode', 'sourceUrl', 'posterUrl', 'index', 'itemCount', 'indexSource']
        .every(key => previous[key] === current[key]);
}

// The URL, carousel indicators and media can settle in different frames.
async function readStableSelection(read) {
    let previous = read();
    for (let attempt = 0; attempt < 5; attempt++) {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const current = read();
        if (selectionsMatch(previous, current)) {
            return { ...current, stable: true, indexConfident: previous.indexConfident && current.indexConfident };
        }
        previous = current;
    }
    return { ...previous, stable: false, indexConfident: false };
}

async function saveArchive(data, items, progress = () => {}) {
    await loadInstagramFeature('zip');
    const files = [];
    const usedNames = new Set();
    let bytes = 0;
    for (const [index, item] of items.entries()) {
        const blob = await fetchBestMediaBlob(item, ({ percent }) => progress((index + percent / 100) * 95 / items.length));
        bytes += blob.size;
        MediaDownloaderZip.checkSize(bytes);
        const title = MediaDownloaderZip.uniqueName(getMediaFileName(data, item, blob), usedNames, 'underscore');
        files.push({ title, data: blob });
        progress((index + 1) * 95 / items.length);
    }
    progress(96);
    const zip = await MediaDownloaderZip.createZip(files);
    saveFile(zip, getArchiveFileName(data, items[0]));
    progress(100);
}

async function saveMediaFile(data, item, progress = () => {}) {
    await loadInstagramFeature('download');
    const done = mdTrace.time('file.save', { video: !!item.isVideo, audio: !!item.isAudio, message: data.type === 'message' });
    try {
        const blob = await fetchBestMediaBlob(item, ({ percent }) => progress(percent));
        saveFile(blob, getMediaFileName(data, item, blob));
        done({ bytes: blob.size, submitted: true });
        progress(100);
    } catch (error) {
        done({}, error, error.code === 'MESSAGE_VIDEO_UNAVAILABLE' ? 'warn' : 'error');
        throw error;
    }
}

async function downloadInlineMedia({ button, target, downloadAll, selection, operationKey = '' }) {
    if (button.disabled) return;
    clearDownloadNotice();
    const progress = percent => setInlineDownloadProgress(button, percent, operationKey);
    progress(0);
    try {
        if (target.type !== 'message') await loadInstagramFeature('metadata');
        const openCollection = mediaPanel?.collection(target);
        const loaded = await (openCollection ?? loadInstagramMedia(target));
        const data = openCollection && target.type === 'post' && loaded?.partial ? readRenderedPost(target, loaded) : loaded;
        if (!data?.media?.length) throw new Error('No downloadable media found');
        if (target.type === 'message') {
            await saveMediaFile(data, data.media[0], progress);
        } else if (downloadAll) {
            // Let the user review a partial carousel before creating its ZIP.
            if (data.partial) {
                await loadInstagramFeature('panel');
                return mediaPanel.reviewArchive(target, data);
            }
            await saveArchive(data, data.media, progress);
        } else {
            const item = target.type === 'post'
                ? resolveSelectedPostMedia(data, selection, target.shortcode)
                : resolveSelectedStoryMedia(data, selection);
            if (!item) throw new Error('Cannot identify the displayed media');
            await saveMediaFile(data, item, progress);
        }
    } catch (error) {
        reportDownloadFailure(error, target.type === 'message' &&
            instagramText('No se pudo guardar el adjunto. Ábrelo y vuelve a intentarlo.', 'Could not save the attachment. Open it and try again.'));
    } finally {
        setTimeout(() => resetInlineDownloadProgress(button, operationKey), 300);
    }
}

function updateButtonVisibility() {
    const DISPLAY_CONTAINER = document.querySelector('.md-ig-display-container');
    const GROUP_DOWNLOAD_MEDIA = document.querySelector('.md-ig-group-download-media');
    const DOWNLOAD_BUTTON = document.querySelector('.md-ig-download-button');
    const panelHidden = DISPLAY_CONTAINER.classList.contains('hide');
    DOWNLOAD_BUTTON.setAttribute('aria-expanded', String(!panelHidden));
    const panelDisabled = !downloadUiPreferences.shows('panel');
    const isZipSelecting = appState.isSelecting && appState.selected.size > 0 && !panelHidden;
    GROUP_DOWNLOAD_MEDIA.classList.toggle('hide', appState.extensionHidden || !isZipSelecting);
    // Keep the floating button clear of the hovered bubble in a full thread.
    const compact = panelHidden && Boolean(messageControls?.inlineOnly());
    DOWNLOAD_BUTTON.classList.toggle('hide', appState.extensionHidden || panelDisabled || isZipSelecting || compact);
}

function updateSelectedMedia() {
    const TITLE_CONTAINER = document.querySelector('.md-ig-title-container').firstElementChild;
    const DISPLAY_CONTAINER = document.querySelector('.md-ig-display-container');
    if (appState.isSelecting) {
        TITLE_CONTAINER.textContent = `${instagramText('Selección', 'Selected')} ${appState.selected.size} / ${appState.data?.media.length ?? 0}`;
    }
    updateButtonVisibility();
    DISPLAY_CONTAINER.querySelectorAll('.md-ig-media-item').forEach((media, index) => {
        const checked = appState.selected.has(index);
        media.parentElement.querySelector('.overlay').classList.toggle('checked', checked);
        if (!appState.isSelecting) media.removeAttribute('aria-pressed');
        else if (!(media instanceof HTMLVideoElement)) media.setAttribute('aria-pressed', checked);
    });
}

function setSelectMode(active, selectAll = false) {
    if (active && !appState.data) return;
    if (!active && !appState.isSelecting && !appState.selected.size) return;
    const panel = document.querySelector('.md-ig-display-container');
    const title = panel.querySelector('.md-ig-title-container').firstElementChild;
    appState.isSelecting = active;
    if (active) {
        title.title = instagramText('Mantén pulsado para marcar o desmarcar todo', 'Hold to select / deselect all');
        if (selectAll) {
            appState.selected.clear();
            appState.selectAll();
        }
    } else {
        appState.selected.clear();
        title.textContent = instagramText('Fotos y videos', 'Media');
        title.title = APP_NAME;
    }
    for (const overlay of panel.querySelectorAll('.overlay')) overlay.classList.toggle('show', active);
    updateSelectedMedia();
    if (!active) mediaPanel.queueUpdate();
}

function currentMediaIndex(list) {
    if (!list.scrollHeight || !list.childElementCount) return 0;
    return Math.min(list.childElementCount - 1, Math.max(0, Math.round(list.scrollTop * list.childElementCount / list.scrollHeight)));
}

function updateMediaPosition(list) {
    const total = list.childElementCount;
    const counter = list.parentElement.querySelector('.md-ig-media-position');
    const position = total > 1 ? `${currentMediaIndex(list) + 1} / ${total}` : '';
    const label = list.dataset.partial
        ? [position, instagramText('En página', 'On page')].filter(Boolean).join(' · ')
        : position;
    if (counter.textContent !== label) counter.textContent = label;
}

function handleLongClick(element, shortClickHandler, longClickHandler, delay = 400) {
    let timer;
    function cancel() {
        clearTimeout(timer);
        timer = undefined;
    }
    element.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0) return;
        cancel();
        timer = setTimeout(() => {
            cancel();
            longClickHandler();
        }, delay);
    });
    element.addEventListener('pointerup', event => {
        if (!event.isPrimary || event.button !== 0 || !timer) return;
        cancel();
        shortClickHandler();
    });
    element.addEventListener('pointerleave', cancel);
    element.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
}

function resolveMediaFormat(mediaUrl) {
    try {
        const pathname = new URL(mediaUrl).pathname;
        const filename = pathname.split('/').pop() || '';
        const match = filename.match(/\.([a-z0-9]+)$/i);
        return match ? match[1].toLowerCase() : null;
    } catch {
        return null;
    }
}

// Re-read only the matching script on subsequent requests. The token itself
// is never cached and a removed script is discarded on the next lookup.
let relaySource;
function getRelayToken() {
    if (!relaySource?.isConnected) relaySource = null;
    const scripts = relaySource ? [relaySource] : document.scripts;
    for (const script of scripts) {
        if (script.src) continue;
        const text = script.textContent || '';

        const match =
            text.match(/"DTSGInitialData",\[\],\{"token":"([^"]+)"/) || text.match(/"dtsg":\s*\{\s*"token":"([^"]+)"/);

        if (match) {
            relaySource = script;
            return { fb_dtsg: match[1] };
        }
    }
    if (relaySource) {
        relaySource = null;
        return getRelayToken();
    }
    return {};
}
