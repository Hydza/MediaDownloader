import '../shared/message-types.js';
import '../shared/browser-language.js';
import '../shared/icons.js';
import { floating, sourceWindowId as windowId } from '../shared/source-window.js';

const { language, text: t } = globalThis.mediaDownloaderLanguage;
document.documentElement.lang = language;
if (language === 'en') {
    for (const el of document.querySelectorAll('[data-en]')) el.textContent = el.dataset.en;
    for (const el of document.querySelectorAll('[data-en-title]')) el.title = el.dataset.enTitle;
    for (const el of document.querySelectorAll('[data-en-aria]')) el.setAttribute('aria-label', el.dataset.enAria);
}

const { svg } = globalThis.mediaDownloaderIcons;
for (const button of document.querySelectorAll('button[data-icon]')) {
    button.insertAdjacentHTML('afterbegin', svg(button.dataset.icon));
}

const byId = id => document.getElementById(id);
const nav = [...document.querySelectorAll('nav [data-view]')];
const sites = {
    facebook: { name: 'Facebook', url: 'https://www.facebook.com/', match: 'https://*.facebook.com/*' },
    instagram: { name: 'Instagram', url: 'https://www.instagram.com/', match: 'https://www.instagram.com/*' },
};
const params = new URLSearchParams(location.search);
byId('detach').hidden = floating;
let activeTab;
let selectedView;
let site;
let revision = 0;
let token;
let busy = false;

let mediaPort;
let scanTimer;
let colorPort;
let palette;
function paintPalette() {
    const facebook = byId('facebook');
    const frameRoot = facebook.contentDocument?.documentElement;
    const colors = selectedView === site ? palette : null;
    const root = document.documentElement;
    if (selectedView === site && site !== 'images') root.dataset.site = site;
    else delete root.dataset.site;
    for (const element of [root, frameRoot]) {
        if (!element) continue;
        const values = element === root || site === 'facebook' ? colors : null;
        if (values) element.dataset.siteTheme = values.theme;
        else delete element.dataset.siteTheme;
        for (const key of ['background', 'surface', 'control', 'border']) {
            if (values?.[key]) element.style.setProperty('--site-' + key, values[key]);
            else element.style.removeProperty('--site-' + key);
        }
    }
    facebook.contentWindow?.dispatchEvent(new Event('mediadownloader-colors'));
}

function followPalette() {
    colorPort?.disconnect();
    colorPort = null;
    palette = null;
    paintPalette();
    if (site === 'images' || !activeTab?.id) return;
    const port = chrome.tabs.connect(activeTab.id, {name:'mediadownloader-colors', frameId:0});
    colorPort = port;
    port.onMessage.addListener(colors => {
        if (colorPort !== port) return;
        palette = colors;
        paintPalette();
    });
    port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        if (colorPort === port) colorPort = null;
    });
}
byId('facebook').addEventListener('load', () => {
    paintPalette();
    const frame = byId('facebook');
    if (!frame.hasAttribute('src')) return;
    setTimeout(() => {
        if (frame.contentDocument?.documentElement.dataset.boot === 'pending') {
            mdTrace('facebook.boot.pending', { ms: 2500 }, null, 'warn');
        }
    }, 2500);
});
chrome.runtime.onMessage.addListener((message, sender) => {
    if (message?.type === globalThis.mdMessages.COLORS_READY && sender.tab?.id === activeTab?.id &&
        sender.frameId === 0) followPalette();
});

function detectSite(url = '') {
    if (/^https:\/\/([\w-]+\.)*facebook\.com\//i.test(url)) return 'facebook';
    if (url.startsWith(sites.instagram.url)) return 'instagram';
    return 'images';
}

function show(view) {
    if (view !== 'instagram' && (mediaPort || busy)) stopFollowingMedia();
    selectedView = view;
    mdTrace('view.' + view);
    paintPalette();
    for (const button of nav) button.setAttribute('aria-pressed', String(button.dataset.view === view));
    const destination = view === 'images' || view === site ? view : 'switch';
    const panel = byId(destination);
    const resume = panel.hidden && panel.hasAttribute('src');
    for (const child of document.querySelectorAll('body > iframe, body > section')) {
        child.hidden = child !== panel;
    }
    const images = byId('images');
    if (images.hidden && images.hasAttribute('src')) images.contentWindow.dispatchEvent(new Event('mediadownloader-pause'));
    const facebook = byId('facebook');
    if (facebook.hidden && facebook.hasAttribute('src')) facebook.contentWindow.dispatchEvent(new Event('mediadownloader-pause'));
    if (destination === 'switch') {
        const { name } = sites[view];
        panel.querySelector('h1').textContent = t('Abrir ', 'Open ') + name;
        panel.querySelector('p').textContent = t(
            `Cambia a una pestaña de ${name} para usar sus controles. También puedes explorar las imágenes de la página actual.`,
            `Switch to a ${name} tab to use its controls. You can also browse images on the current page.`);
        byId('open').textContent = t('Ir a ', 'Go to ') + name;
    } else if (destination === 'images') {
        if (!panel.hasAttribute('src')) panel.src = '../gallery/index.html';
        else if (resume) panel.contentWindow.dispatchEvent(new Event('mediadownloader-resume'));
    } else if (destination === 'facebook') {
        if (!panel.hasAttribute('src')) panel.src = '../facebook/panel/index.html';
        else if (resume) panel.contentWindow.dispatchEvent(new Event('mediadownloader-resume'));
    }
}

nav.forEach(button => button.onclick = () => show(button.dataset.view));
byId('open').onclick = async () => {
    const target = sites[selectedView];
    const [tab] = await chrome.tabs.query({ windowId, url: target.match });
    if (tab) await chrome.tabs.update(tab.id, { active: true });
    else await chrome.tabs.create({ windowId, url: target.url });
};

function clearInstagram() {
    revision++;
    token = undefined;
    busy = false;
    byId('grid').replaceChildren();
    byId('results').hidden = true;
    byId('guide').hidden = false;
    status('');
    controls();
}

function stopFollowingMedia() {
    clearTimeout(scanTimer);
    mediaPort?.disconnect();
    mediaPort = null;
    clearInstagram();
}

function followMedia() {
    if (mediaPort) return;
    const port = chrome.tabs.connect(activeTab.id, { name: 'mediadownloader-instagram', frameId: 0 });
    mediaPort = port;
    port.onMessage.addListener(message => {
        if (port !== mediaPort) return;
        if (message.items) {
            if (message.token !== token) return;
            if (byId('results').hidden) status('');
            const selected = selection();
            const all = selected.length === byId('grid').childElementCount;
            render(message, all ? null : new Set(selected.map(String)));
            controls();
            return;
        }
        clearTimeout(scanTimer);
        clearInstagram();
        // Coalesce rapid swipes. A slide change within the same post keeps the selection.
        if (message.available) scanTimer = setTimeout(() => instagram('SCAN'), 140);
    });
    port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        if (mediaPort === port) {
            mediaPort = null;
            clearTimeout(scanTimer);
            clearInstagram();
        }
    });
}

function updateTab(tab) {
    const next = detectSite(tab.url);
    const changed = tab.id !== activeTab?.id || next !== site;
    if (changed || (!mediaPort && tab.url !== activeTab?.url)) stopFollowingMedia();
    activeTab = tab;
    site = next;
    if (changed || (!colorPort && tab.status === "complete")) followPalette();
    if (changed) {
        const view = !selectedView && floating ? params.get('view') : site;
        show(nav.some(button => button.dataset.view === view) ? view : site);
    }
}

function status(text, error = false) {
    byId('status').textContent = text;
    byId('status').dataset.error = String(error);
}

function selection() {
    return [...byId('grid').children].flatMap((button, i) => button.ariaPressed === 'true' ? [i] : []);
}

function controls() {
    const n = selection().length;
    const total = byId('grid').childElementCount;
    byId('all').textContent = n === total ? t('Deseleccionar', 'Deselect all') : t('Seleccionar todo', 'Select all');
    byId('count').textContent = n + ' / ' + total;
    byId('instagram').querySelectorAll('button').forEach(button => button.disabled = busy);
    byId('save').disabled = byId('zip').disabled = busy || !n;
}

function render({ items, username, token: id, partial }, selected) {
    const grid = byId('grid');
    // A snapshot only grows. Keep existing thumbnails, focus and selection.
    if (id !== token) grid.replaceChildren();
    const start = grid.childElementCount;
    token = id;
    const author = byId('author');
    author.textContent = (username ? '@' + username : 'Instagram') + (partial ? t(' · En página', ' · On page') : '');
    author.title = partial ? t('Avanza en Instagram para cargar más archivos.', 'Advance on Instagram to load more files.') : '';
    byId('guide').hidden = true;
    byId('results').hidden = false;
    grid.append(...items.slice(start).map((item, offset) => {
        const index = start + offset;
        const button = document.createElement('button');
        const label = (item.isAudio ? 'Audio' : item.isVideo ? t('Vídeo', 'Video') : t('Foto', 'Photo')) + ' ' + (index + 1);
        button.ariaPressed = String(!selected || selected.has(String(index)));
        button.setAttribute('aria-label', label);
        const img = new Image();
        img.alt = label;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        if (/^https:\/\/[\w.-]+\.(fbcdn\.net|cdninstagram\.com)\//i.test(item.previewUrl)) img.src = item.previewUrl;
        if (img.hasAttribute('src')) button.append(img);
        else button.insertAdjacentHTML('beforeend', '<span class="file-icon">' +
            svg(item.isAudio ? 'audio' : item.isVideo ? 'play' : 'image') + '</span>');
        button.append(item.width && item.height ? label + ' · ' + item.width + '×' + item.height : label);
        button.insertAdjacentHTML('beforeend', svg('check'));
        button.onclick = () => {
            button.ariaPressed = String(button.ariaPressed !== 'true');
            controls();
        };
        return button;
    }));
}

byId('all').onclick = () => {
    const choose = selection().length !== byId('grid').childElementCount;
    for (const button of byId('grid').children) button.ariaPressed = String(choose);
    controls();
};

// A tab opened before an extension reload can retain its buttons but lose
// the listener. Restore missing scripts only in the original document.
async function reconnectInstagram(tabId) {
    const frame = await chrome.webNavigation.getFrame({ tabId, frameId: 0 });
    if (!frame?.documentId || !frame.url.startsWith(sites.instagram.url)) return false;
    const target = { tabId, documentIds: [frame.documentId] };
    const [{ result }] = await chrome.scripting.executeScript({
        target,
        func: () => ({
            start: typeof loadInstagramMedia === 'function',
            end: globalThis.instagramBridgeReady === true,
        }),
    });
    const scripts = chrome.runtime.getManifest().content_scripts.filter(group =>
        group.matches.includes('https://www.instagram.com/*') && group.world !== 'MAIN');
    if (!result.start) {
        const initial = scripts.find(group => group.run_at === 'document_start');
        await chrome.scripting.executeScript({ target, world: 'MAIN', files: ['instagram/js/global/page-data.js'] });
        await chrome.scripting.insertCSS({ target, files: initial.css });
        await chrome.scripting.executeScript({ target, files: initial.js });
    }
    if (!result.end) {
        const controls = scripts.find(group => group.run_at === 'document_end');
        await chrome.scripting.executeScript({ target, files: controls.js });
    }
    const reply = await chrome.tabs.sendMessage(tabId, { type: globalThis.mdMessages.instagram.PING }, { documentId: frame.documentId });
    return reply?.ready;
}

async function sendInstagram(tabId, message, request) {
    const send = () => chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
    try {
        const response = await send();
        if (response !== undefined) return response;
    } catch (error) {
        if (!/receiving end does not exist|could not establish connection|message (port|channel) closed/i.test(error.message)) throw error;
    }
    // Never replay a save after losing its acknowledgement.
    if (message.type === globalThis.mdMessages.instagram.SAVE) {
        return { error: t('Comprueba tus descargas y vuelve a detectar el archivo.', 'Check your downloads and scan again.') };
    }
    if (request !== revision || tabId !== activeTab.id) return;
    status(t('Reconectando con Instagram…', 'Reconnecting to Instagram…'));
    const ready = await reconnectInstagram(tabId);
    if (!ready || request !== revision || tabId !== activeTab.id) return;
    return send();
}

async function instagram(action, zip = false, resume) {
    if (busy || site !== 'instagram') return;
    if (action === 'SCAN') {
        clearTimeout(scanTimer);
        token = undefined;
    }
    const request = revision;
    const done = mdTrace.time('instagram.' + action.toLowerCase(), { zip });
    busy = true;
    controls();
    status(action === 'SCAN' ? t('Buscando archivos…', 'Looking for files…') : action === 'SAVE' ? t('Preparando la descarga…', 'Preparing download…') : '');
    try {
        const response = await sendInstagram(activeTab.id, {
            type: globalThis.mdMessages.instagram[action], token, indices: selection(), zip, resumeToken: resume?.get('token'),
        }, request);
        done({ stale: request !== revision, count: response?.items?.length, started: response?.started },
            null, response?.error || response?.ok === false ? 'warn' : 'info');
        if (request !== revision) return;
        if (action === 'SCAN' && response) followMedia();
        if (response?.error) {
            if (action === 'SCAN') token = response.token;
            status(response.error, true);
        } else if (response?.items) {
            render(response, resume && resume.get('token') === response.token ? new Set(resume.getAll('item')) : null);
            status('');
        } else if (response?.started) {
            status(zip ? t('ZIP enviado al navegador.', 'ZIP sent to the browser.') : t('Archivos enviados al navegador: ', 'Files sent to the browser: ') + response.started);
        } else if (!response?.ok) status(t('Abre una publicación o historia para continuar.', 'Open a post or story to continue.'), true);
    } catch (error) {
        done({}, error);
        if (request === revision) status(t('No se pudo conectar. Recarga Instagram e inténtalo de nuevo.', 'Could not connect. Reload Instagram and try again.'), true);
    } finally {
        if (request === revision) {
            busy = false;
            if (action === 'SCAN' && byId('status').textContent) {
                byId('results').hidden = true;
                byId('grid').replaceChildren();
                byId('guide').hidden = false;
            }
            controls();
        }
    }
}
byId('scan').onclick = () => instagram('SCAN');
byId('settings').onclick = () => instagram('SETTINGS');
byId('on-page').onclick = () => instagram('PANEL');
byId('save').onclick = () => instagram('SAVE');
byId('zip').onclick = () => instagram('SAVE', true);

byId('detach').onclick = async () => {
    if (byId('facebook').contentDocument?.documentElement.dataset.bulk !== undefined && !confirm(t(
        'Hay una descarga de Facebook en curso. Si separas la ventana, se detendrán los archivos pendientes. ¿Continuar?',
        'A Facebook download is running. Moving the panel to a window stops the remaining files. Continue?'))) return;
    const url = new URL(chrome.runtime.getURL('panel/index.html'));
    url.searchParams.set('source', windowId);
    url.searchParams.set('view', selectedView);
    if (token && selectedView === 'instagram') {
        // Transfer only the local snapshot ID and selected positions, never CDN URLs.
        const resume = new URLSearchParams({ token, tab: activeTab.id });
        for (const index of selection()) resume.append('item', index);
        url.hash = resume.toString();
    }
    try {
        await chrome.windows.create({ type: 'popup', url: url.href, width: 700, height: 720 });
        if (chrome.sidePanel?.close) await chrome.sidePanel.close({ windowId });
        else window.close();
    } catch (error) {
        console.warn('Could not open the floating window', error);
    }
};

let tabRead = 0;
async function followTab() {
    const read = ++tabRead;
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    if (tab && read === tabRead) updateTab(tab);
}
chrome.tabs.onActivated.addListener(info => {
    if (info.windowId === windowId) void followTab();
});
chrome.tabs.onUpdated.addListener((id, change, tab) => {
    if (tab.active && tab.windowId === windowId && (change.url || change.status)) {
        tabRead++;
        updateTab(tab);
    }
});
await followTab();
if (floating && location.hash) {
    const resume = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname + location.search);
    if (selectedView === 'instagram' && resume.get('tab') === String(activeTab?.id)) {
        void instagram('SCAN', false, resume);
    }
}
