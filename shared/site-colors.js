// Only sample the page while a MediaDownloader panel is following this tab.
(() => {
    if (globalThis.mediaDownloaderColors) return;
    globalThis.mediaDownloaderColors = true;
    const instagram = location.hostname === 'www.instagram.com';
    const channel = 'mediadownloader-colors';

    function readColors() {
        if (!document.documentElement) return;
        const root = getComputedStyle(document.documentElement);
        const body = document.body && getComputedStyle(document.body);
        const main = document.querySelector('main, [role="main"]');
        const surface = main && getComputedStyle(main);
        // Instagram often exposes raw RGB triplets, Facebook uses CSS colors.
        const context = new OffscreenCanvas(1, 1).getContext('2d');
        function color(value) {
            if (!value) return;
            const css = value.trim();
            context.fillStyle = 'transparent';
            context.fillStyle = /^[\d.,\s]+$/.test(css) ? 'rgb(' + css + ')' : css;
            const result = context.fillStyle;
            if (/^#[0-9a-f]{6}$/i.test(result)) return result;
        }
        function token(name) {
            for (const style of [surface, body, root]) {
                const result = color(style?.getPropertyValue(name));
                if (result) return result;
            }
        }
        const background = token(instagram ? '--ig-primary-background' : '--web-wash') ||
            color(body?.backgroundColor) || color(root.backgroundColor) || color(surface?.backgroundColor);
        if (!background) return;
        const [r, g, b] = background.slice(1).match(/../g).map(hex => parseInt(hex, 16));
        const theme = (r * 299 + g * 587 + b * 114) < 140000 ? 'dark' : 'light';
        return {
            theme, background,
            surface: instagram ? background : token('--card-background') || token('--surface-background'),
            control: token(instagram ? '--ig-secondary-background' : '--secondary-button-background'),
            border: token(instagram ? '--ig-separator' : '--divider')
        };
    }

    chrome.runtime.onConnect.addListener(port => {
        if (port.name !== channel || !chrome.runtime?.id || port.sender?.id !== chrome.runtime.id) return;
        const system = matchMedia('(prefers-color-scheme: dark)');
        let saved, timer;
        function send() {
            if (!chrome.runtime?.id) return stop();
            const palette = readColors();
            const signature = JSON.stringify(palette);
            if (!palette || signature === saved) return;
            saved = signature;
            try { port.postMessage(palette); } catch { stop(); }
        }
        function schedule() {
            clearTimeout(timer);
            timer = setTimeout(send, 80);
        }
        const observer = new MutationObserver(schedule);
        function watch() {
            for (const node of [document.documentElement, document.body]) {
                if (node) observer.observe(node, {attributes:true, attributeFilter:['class','style','data-theme']});
            }
            send();
        }
        function stop() {
            clearTimeout(timer);
            observer.disconnect();
            system.removeEventListener('change', schedule);
            window.removeEventListener('pageshow', watch);
            window.removeEventListener('load', watch);
            window.navigation?.removeEventListener('navigatesuccess', schedule);
        }
        port.onDisconnect.addListener(stop);
        system.addEventListener('change', schedule);
        window.addEventListener('pageshow', watch);
        window.addEventListener('load', watch);
        window.navigation?.addEventListener('navigatesuccess', schedule);
        watch();
    });
    // Also covers a first-time Facebook activation on an already loaded page.
    chrome.runtime.sendMessage({type:globalThis.mdMessages.COLORS_READY}).catch(() => {});
})();
