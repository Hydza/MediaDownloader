// Runs only in extension contexts and isolated worlds. Never forward raw errors,
// console arguments, media URLs, DOM text, request bodies or storage values.
(() => {
    if (globalThis.mdTrace) return;
    const worker = typeof document === 'undefined';
    const internal = location.protocol === 'chrome-extension:';
    const context = worker ? 'worker' : !internal ? (location.hostname.endsWith('.facebook.com') || location.hostname === 'facebook.com' ? 'facebook' : 'instagram')
        : location.pathname.split('/').slice(1, -1).join('.');
    const root = chrome.runtime.getURL('');
    let run = false;
    const codes = new Set(['SESSION_REQUIRED', 'INVALID_RESPONSE', 'MESSAGE_VIDEO_UNAVAILABLE',
        'seek', 'changed', 'stalled', 'emptied', 'error', 'abort', 'encoder', 'tracks-ended', 'not-ready', 'cancelled']);
    function classify(error) {
        const reason = error?.code || error?.message;
        if (codes.has(reason)) return reason;
        const value = String(error?.message ?? error ?? '');
        const type = /^(?:Type|Syntax|Range|Reference|Security|Network|InvalidState|NotSupported|NotAllowed|Abort|Timeout|QuotaExceeded|Encoding|Unknown)Error$/;
        if (type.test(value)) return value;
        if (/failed to fetch|networkerror/i.test(value)) return 'network';
        if (/context invalidated|receiving end|message port/i.test(value)) return 'disconnected';
        if (/permission|cannot access/i.test(value)) return 'access';
        if (/quota/i.test(value)) return 'quota';
        if (/timeout|timed out/i.test(value)) return 'timeout';
        if (/no downloadable|no media/i.test(value)) return 'empty';
        if (/incomplete media/i.test(value)) return 'partial';
        if (/returned a document/i.test(value)) return 'document';
        return type.test(error?.name) ? error.name : 'Error';
    }
    function frame(stack) {
        for (const line of String(stack || '').split('\n').slice(0, 10)) {
            const start = line.indexOf(root);
            if (start < 0) continue;
            const file = line.slice(start + root.length).match(/^[\w./-]{1,95}\.m?js:\d+:\d+/)?.[0];
            if (file && !file.startsWith('shared/diagnostics')) return file;
        }
    }
    function emit(event, metrics, error, level = error ? 'error' : 'info') {
        if (!run) return;
        try {
            const row = { at: Date.now(), context, event, level };
            for (const [key, value] of Object.entries(metrics ?? {})) {
                if (Number.isFinite(value)) row[key] = Math.round(value);
                else if (typeof value === 'boolean') row[key] = value;
            }
            if (error) {
                row.reason = classify(error);
                row.file = frame(error.stack || new Error().stack);
                if (Number.isInteger(error.status)) row.status = error.status;
            }
            send(row);
        } catch {}
    }
    function send(row) {
        try {
            if (worker) emit.receive?.(row, run);
            else if (chrome.runtime?.id) chrome.runtime.sendMessage({ type: 'MD_TRACE', run, row }).catch(() => {});
        } catch {}
    }
    emit.active = () => Boolean(run);
    const noop = () => {};
    emit.time = (event, fields) => {
        if (!run) return noop;
        const start = performance.now();
        const id = run;
        return (metrics, error, level) => {
            if (id !== run) return;
            emit(event, { ...fields, ...metrics, ms: performance.now() - start }, error, level);
        };
    };
    function activate(id) {
        const next = id?.started || false;
        if (run === next) return;
        run = next;
        watchConsole(Boolean(run));
        if (run) emit('context.ready');
    }
    globalThis.mdTrace = emit;
    if (worker) {
        // The store owns the single startup read and all recording transitions.
        emit.activate = activate;
    } else if (chrome.storage?.local) {
        let changed = false;
        chrome.storage.local.onChanged.addListener(changes => {
            if (!changes.mdTraceRun) return;
            changed = true;
            activate(changes.mdTraceRun.newValue);
        });
        chrome.storage.local.get('mdTraceRun').then(({ mdTraceRun }) => {
            if (!changed) activate(mdTraceRun);
        }).catch(() => {});
    } else {
        // Offscreen documents have no storage API. Stay idle until the worker
        // explicitly enables the current run, including for a newly opened document.
        chrome.runtime.onMessage.addListener((message, sender) => {
            if (message?.type === 'MD_TRACE_STATE' && sender.id === chrome.runtime.id &&
                !sender.tab && sender.url === root + 'background.js') activate(message.run);
        });
    }
    globalThis.addEventListener('error', e => {
        if (!run) return;
        if (internal || e.filename?.startsWith(root) || frame(e.error?.stack)) {
            emit('runtime.exception', { line: e.lineno, column: e.colno }, e.error || new Error());
        }
    });
    globalThis.addEventListener('unhandledrejection', e => {
        if (!run) return;
        if (internal || frame(e.reason?.stack)) emit('runtime.rejection', {}, e.reason || new Error());
    });
    const original = { warn: console.warn, error: console.error };
    const wrappers = {};
    function watchConsole(enabled) {
        for (const level of ['warn', 'error']) {
            if (enabled && !wrappers[level]) {
                wrappers[level] = (...args) => {
                    emit('console.' + level, {}, args.find(a => a instanceof Error) || new Error(), level);
                    original[level].apply(console, args);
                };
                console[level] = wrappers[level];
            } else if (!enabled && wrappers[level]) {
                if (console[level] === wrappers[level]) console[level] = original[level];
                delete wrappers[level];
            }
        }
    }
})();
