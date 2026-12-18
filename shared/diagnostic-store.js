import { downloadNamed } from "./download-names.js";
import './diagnostics.js';

// Rotate small blocks so a long run never rewrites the entire history on each event.
const blockSize = 64;
const keys = Array.from({ length: 16 }, (_, i) => 'mdTraceBlock' + i);
const logsPage = chrome.runtime.getURL('panel/logs.html');
let run, block, timer;
let queue = Promise.resolve();
function enqueue(task) {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
}
async function readBlocks(id) {
    const data = await chrome.storage.local.get(keys);
    return Object.values(data).filter(part => part?.id === id).sort((a, b) => a.index - b.index);
}
export function syncOffscreenTrace() {
    return chrome.runtime.sendMessage({ type: 'MD_TRACE_STATE', run: run ? { started: run } : false })
        .catch(() => {});
}
function setRecording(id) {
    run = id;
    mdTrace.activate(run ? { started: run } : false);
    return syncOffscreenTrace();
}
async function restore() {
    const state = await chrome.storage.local.get('mdTraceRun');
    // Freeze the previous test until a new one is explicitly started.
    if (typeof state.mdTraceRun === 'number') {
        await chrome.storage.local.set({ mdTraceLast: { started: state.mdTraceRun, ended: Date.now() }, mdTraceRun: false });
    }
    run = state.mdTraceRun?.started || false;
    if (run) {
        block = (await readBlocks(run)).at(-1) || { id: run, index: 0, rows: [] };
        mdTrace.activate({ started: run });
    }
}
enqueue(restore);
function flush() {
    clearTimeout(timer);
    timer = null;
    if (block) return chrome.storage.local.set({ [keys[block.index % keys.length]]: block });
}
async function append(row, id) {
    if (run === undefined) await restore();
    if (!run || id !== run || row.at < run) return;
    if (block.rows.length >= blockSize) {
        await flush();
        block = { id: run, index: block.index + 1, rows: [] };
    }
    block.rows.push(row);
    if (!timer) timer = setTimeout(() => enqueue(flush), 900);
}
mdTrace.receive = (row, id) => enqueue(() => append(row, id));

async function command(action) {
    if (run === undefined) await restore();
    if ((action === 'start' && !run) || action === 'clear') {
        clearTimeout(timer);
        timer = null;
        if (run) await setRecording(false);
        block = null;
        await chrome.storage.local.remove([...keys, 'mdTraceRun', 'mdTraceLast']);
        if (action === 'start') {
            const started = Date.now();
            block = { id: started, index: 0, rows: [] };
            await chrome.storage.local.set({ mdTraceRun: { started } });
            await setRecording(started);
        }
    }
    if (action === 'save' && run) {
        await flush();
        await chrome.storage.local.set({ mdTraceLast: { started: run, ended: Date.now() }, mdTraceRun: false });
        await setRecording(false);
        block = null;
    }
    const { mdTraceLast: last } = await chrome.storage.local.get('mdTraceLast');
    if (action === 'save' && last) {
        const parts = await readBlocks(last.started);
        const events = parts.flatMap(part => part.rows).sort((a, b) => a.at - b.at);
        const summary = {};
        for (const row of events) {
            const key = row.context + '/' + row.event;
            const stat = summary[key] ??= { calls: 0, warnings: 0, errors: 0 };
            stat.calls++;
            if (row.level === 'warn') stat.warnings++;
            if (row.level === 'error') stat.errors++;
            if (row.ms != null) {
                stat.samples = (stat.samples || 0) + 1;
                stat.totalMs = (stat.totalMs || 0) + row.ms;
                stat.maxMs = Math.max(stat.maxMs || 0, row.ms);
            }
        }
        for (const stat of Object.values(summary)) {
            if (stat.samples) stat.meanMs = Math.round(stat.totalMs / stat.samples);
        }
        const report = {
            version: chrome.runtime.getManifest().version,
            chromium: navigator.userAgent.match(/Chrome\/(\d+)/)?.[1],
            ...last, dropped: (parts[0]?.index || 0) * blockSize, summary, events,
        };
        const stamp = new Date(last.started).toISOString().replace(/[:.]/g, '-');
        const url = 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(report));
        await downloadNamed({ url, filename: 'MediaDownloader/logs-' + stamp + '.json',
            conflictAction: 'uniquify', saveAs: false });
    }
    return { active: Boolean(run), saved: Boolean(last) };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === 'MD_TRACE') {
        if (run === false) return;
        // A message can wake the worker before restore finishes. Validate it
        // after restore, and never stringify a row from an inactive or stale run.
        enqueue(() => {
            if (!run || message.run !== run) return;
            const row = message.row;
            if (row && typeof row.event === 'string' && typeof row.context === 'string' && Number.isFinite(row.at) &&
                JSON.stringify(row).length < 700) return append(row, message.run);
        });
        return;
    }
    if (message?.type !== globalThis.mdMessages.TRACE_CONTROL || sender.url?.split(/[?#]/)[0] !== logsPage) return;
    enqueue(() => command(message.action)).then(respond, () => respond({ error: true }));
    return true;
});
