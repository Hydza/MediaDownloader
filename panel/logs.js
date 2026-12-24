import '../shared/browser-language.js';
import '../shared/message-types.js';

const { language, text: t } = globalThis.mediaDownloaderLanguage;
const byId = id => document.getElementById(id);
document.documentElement.lang = language;
document.title = byId('title').textContent = t('Registros de MediaDownloader', 'MediaDownloader logs');
byId('intro').textContent = t(
    'Inicia el registro, reproduce el problema y vuelve aquí para descargar el JSON. Se guardan localmente hasta 1024 eventos técnicos de la extensión. Puedes cerrar esta pestaña mientras navegas.',
    'Start logging, reproduce the issue and return here to download the JSON file. Up to 1,024 technical extension events are stored locally. You can close this tab while browsing.',
);
byId('history').textContent = t(
    'Descarga los eventos y contadores que Facebook ya tiene guardados en la extensión. Este archivo es independiente del registro anterior.',
    'Download the Facebook events and counters already stored by the extension. This file is separate from the log above.',
);
byId('facebook-log').textContent = t('Descargar registros de Facebook', 'Download Facebook logs');
byId('save').textContent = t('Descargar JSON', 'Download JSON');
byId('clear').textContent = t('Borrar registro local', 'Clear local log');
const notice = byId('notice');
const toggle = byId('toggle');
const failed = t('No se pudo completar la operación. Vuelve a intentarlo.', 'Could not complete the operation. Try again.');

async function control(action) {
    const buttons = document.querySelectorAll('main div button');
    for (const button of buttons) button.disabled = true;
    try {
        const state = await chrome.runtime.sendMessage({ type: globalThis.mdMessages.TRACE_CONTROL, action });
        if (!state || state.error) throw new Error();
        toggle.textContent = state.active ? t('Detener y descargar JSON', 'Stop and download JSON') : t('Iniciar registro', 'Start logging');
        toggle.dataset.action = state.active ? 'save' : 'start';
        byId('save').hidden = !state.saved;
        byId('clear').hidden = !state.saved && !state.active;
        byId('state').textContent = state.active ? t('Registro activo', 'Logging active')
            : state.saved ? t('Iniciar otro registro reemplazará la copia local.', 'Starting a new log replaces the local copy.')
            : t('Sin registro general guardado.', 'No general log saved.');
        if (action !== 'status') notice.textContent = action === 'save'
            ? t('Descarga iniciada en Descargas/MediaDownloader.', 'Download started in Downloads/MediaDownloader.') : '';
    } catch {
        notice.textContent = failed;
    } finally {
        for (const button of buttons) button.disabled = false;
    }
}
toggle.onclick = () => control(toggle.dataset.action || 'status');
byId('save').onclick = () => control('save');
byId('clear').onclick = () => control('clear');
chrome.storage.local.onChanged.addListener(changes => {
    if (changes.mdTraceRun || changes.mdTraceLast) void control('status');
});
void control('status');

// Export numeric measurements only. Logs from earlier versions can also
// contain URLs, filenames and free-form error descriptions.
function measurements(data) {
    return Object.fromEntries(Object.entries(data ?? {}).filter(([key, value]) =>
        /^[a-z][a-z0-9_]{0,47}$/i.test(key) && key !== 'tab' && (Number.isFinite(value) || typeof value === 'boolean')));
}
byId('facebook-log').onclick = async () => {
    try {
        // Include the worker's pending batch even when exporting immediately after an error.
        const result = await chrome.runtime.sendMessage({ type: globalThis.mdMessages.FB_FLUSH_LOGS });
        if (!result?.ok) throw new Error();
        const blocks = Array.from({ length: 16 }, (_, i) => 'diag_log_' + i);
        const stored = await chrome.storage.local.get([...blocks, 'diag_log', 'diag_log_panel', 'diag_counters']);
        // diag_log is the single list that earlier versions wrote.
        const rows = [stored.diag_log, stored.diag_log_panel, ...blocks.map(key => stored[key]?.rows)]
            .flatMap(list => Array.isArray(list) ? list : []).sort((a, b) => a?.at - b?.at);
        const counts = stored.diag_counters;
        const events = rows.filter(row => Number.isFinite(row?.at) &&
            ['worker', 'panel', 'hook', 'content', 'offscreen'].includes(row.ctx) && /^[\w .-]{1,48}$/.test(row.ev))
            .map(({ at, ctx, ev, lvl, data }) => ({
                at, context: ctx, event: ev, level: ['warn', 'error'].includes(lvl) ? lvl : 'info', ...measurements(data),
            }));
        const counters = measurements(counts);
        if (!events.length && !Object.keys(counters).length) {
            notice.textContent = t('Aún no hay registros de Facebook.', 'No Facebook logs yet.');
            return;
        }
        const report = { version: chrome.runtime.getManifest().version, counters, events };
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([JSON.stringify(report)], { type: 'application/json' }));
        link.download = 'MediaDownloader-facebook-' + Date.now() + '.json';
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        link.click();
        notice.textContent = t('Descarga de Facebook iniciada.', 'Facebook log download started.');
    } catch {
        notice.textContent = failed;
    }
};
