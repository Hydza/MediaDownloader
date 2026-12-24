// Memoize successful requests in this document. Failed loads remain retryable.
const instagramFeatures = new Map();
function loadInstagramFeature(group) {
    if (!chrome.runtime?.id) return Promise.reject(new DOMException('Extension reloaded', 'AbortError'));
    if (!instagramFeatures.has(group)) {
        const request = Promise.resolve().then(async () => {
            const reply = await chrome.runtime.sendMessage({ type: globalThis.mdMessages.instagram.LOAD, group });
            if (!reply?.ok) throw new Error('Instagram feature unavailable');
        }).catch(error => {
            instagramFeatures.delete(group);
            if (!chrome.runtime?.id || /context invalidated/i.test(error.message)) {
                throw new DOMException('Extension reloaded', 'AbortError');
            }
            throw new Error(instagramText('No se pudo cargar la herramienta. Vuelve a intentarlo.',
                'Could not load the tool. Try again.'));
        });
        instagramFeatures.set(group, request);
    }
    return instagramFeatures.get(group);
}

function reportInstagramLoadError(error) {
    if (error.name !== 'AbortError' && chrome.runtime?.id) console.warn('[MediaDownloader]', error);
}

const instagramChatRoot = '[data-pagelet^="IGDChatTabsRoot"]';
const instagramChatModal = '[role="dialog"], [aria-modal="true"], dialog[open]';
const insideInstagramChat = instagramChatRoot + ' [style*="--x-height"][style*="--x-width"]';
const isInstagramDirect = () => /^\/direct(?:\/|$)/.test(location.pathname);
let messageControls;
let ensureInstagramMessages;
let mediaPanel;
let panelRequest = 0;

async function prepareInstagramPanel() {
    if (isInstagramDirect() || document.querySelector(insideInstagramChat)) await ensureInstagramMessages();
    await loadInstagramFeature('panel');
}

async function openInstagramPanel() {
    const request = ++panelRequest;
    await prepareInstagramPanel();
    if (request !== panelRequest || appState.extensionHidden) return false;
    mediaPanel.open();
    return true;
}

function closeInstagramPanel() {
    ++panelRequest;
    mediaPanel?.close();
}

const APP_NAME = `${chrome.runtime.getManifest().name} v${chrome.runtime.getManifest().version}`;

const appState = {
    data: null,
    extensionHidden: false,
    isSelecting: false,
    selected: new Set(),
    toggleSelected(index) {
        if (!this.selected.delete(index)) this.selected.add(index);
    },
    selectAll() {
        if (!this.data) return;
        if (this.selected.size === this.data.media.length) this.selected.clear();
        else this.data.media.forEach((_, index) => this.selected.add(index));
    },
};

(() => {
    function initUI() {
        const download = instagramText('Descargar', 'Download');
        const zip = instagramText('Guardar ZIP', 'Save as ZIP');
        const saveAll = instagramText('Guardar todo', 'Save all');
        const settings = instagramText('Ajustes de descarga', 'Downloader settings');
        const close = instagramText('Cerrar', 'Close');
        document.body.insertAdjacentHTML('beforeend',
            `<div class="md-ig-display-container hide">
                <div class="md-ig-title-container">
                    <span title="${APP_NAME}">${instagramText("Fotos y videos", "Media")}</span>
                    <span class="md-ig-media-position" dir="ltr"></span>
                    <button type="button" class="md-ig-gear" aria-label="${settings}" title="${settings}">
                        ${mediaDownloaderIcons.svg('settings')}
                    </button>
                    <button type="button" class="md-ig-esc-button" aria-label="${close}" title="${close} (Esc)">
                        ${mediaDownloaderIcons.svg('close')}
                    </button>
                </div>
                <div class="md-ig-media-container">
                    <p>
                        ${instagramText("No hay contenido para descargar", "Nothing to download")}
                    </p>
                </div>
            </div>
            <button type="button" title="${download} (Shift+D)" class="md-ig-download-button" data-default-label="${download}">
                ${mediaDownloaderIcons.svg('instagramDownload')}
                <span class="md-ig-button-label">${download}</span>
            </button>
            <div class="md-ig-group-download-media hide">
                <button type="button" class="md-ig-zip-download-button" data-default-label="${zip}">
                    ${mediaDownloaderIcons.svg('archive')}<span class="md-ig-button-label">${zip}</span>
                </button>
                <button type="button" class="md-ig-all-download-button" data-default-label="${saveAll}">
                    ${mediaDownloaderIcons.svg('download')}<span class="md-ig-button-label">${saveAll}</span>
                </button>
            </div>`,
        );
    }
    function bindMediaScrolling(list) {
        list.addEventListener('scroll', () => updateMediaPosition(list));
        // Group touchpad inertia and wheel ticks into a single move.
        let lastWheel = -Infinity;
        let distance = 0;
        let moved = false;
        list.addEventListener('wheel', (event) => {
            if (event.ctrlKey || !event.deltaY || list.childElementCount < 2 ||
                list.classList.contains('md-ig-free-scroll') || !event.cancelable) return;
            event.preventDefault();
            if (event.timeStamp - lastWheel > 180 || distance * event.deltaY < 0) {
                distance = 0;
                moved = false;
            }
            lastWheel = event.timeStamp;
            if (moved) return;
            distance += event.deltaY;
            if (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL && Math.abs(distance) < 16) return;
            moved = true;
            const next = list.children[currentMediaIndex(list) + Math.sign(distance)];
            if (next) list.scrollTo({
                top: next.offsetTop,
                behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
            });
        }, { passive: false });
    }
    function handleEvents() {
        const ESC_BUTTON = document.querySelector('.md-ig-esc-button');
        const TITLE_CONTAINER = document.querySelector('.md-ig-title-container').firstElementChild;
        const DISPLAY_CONTAINER = document.querySelector('.md-ig-display-container');
        const DOWNLOAD_BUTTON = document.querySelector('.md-ig-download-button');
        const GROUP_DOWNLOAD_MEDIA = document.querySelector('.md-ig-group-download-media');
        DISPLAY_CONTAINER.querySelector('.md-ig-gear').onclick = () => openInstagramSettings().catch(reportInstagramLoadError);
        bindMediaScrolling(DISPLAY_CONTAINER.querySelector('.md-ig-media-container'));
        placeInstagramControls();
        const IGNORE_FOCUS_ELEMENTS = ['INPUT', 'TEXTAREA'];
        const ESC_EVENT_KEYS = ['Escape', 'C'];
        const DOWNLOAD_EVENT_KEYS = ['D'];
        const SELECT_EVENT_KEYS = ['S'];
        const SELECT_ALL_EVENT_KEYS = ['A'];
        function setTheme() {
            const isDarkMode =
                localStorage.getItem('igt') === null
                    ? window.matchMedia('(prefers-color-scheme: dark)').matches
                    : localStorage.getItem('igt') === 'dark';
            for (const element of [DISPLAY_CONTAINER, DISPLAY_CONTAINER.firstElementChild, DOWNLOAD_BUTTON, GROUP_DOWNLOAD_MEDIA]) {
                element.classList.toggle('dark', isDarkMode);
            }
        }
        function toggleSelectMode() {
            setSelectMode(!appState.isSelecting);
        }
        function handleSelectAll() {
            if (!appState.isSelecting) return;
            appState.selectAll();
            updateSelectedMedia();
        }
        function hideExtension() {
            appState.extensionHidden = true;
            closeInstagramPanel();
            updateButtonVisibility();
        }
        function showExtension() {
            appState.extensionHidden = false;
            updateButtonVisibility();
        }
        function handleChatTab() {
            const chatRoot = instagramChatRoot;
            const observedWrappers = new Set();
            const resizeObserver = new ResizeObserver(() => scheduleCheck());
            const selectButtons = [...GROUP_DOWNLOAD_MEDIA.children];
            const controls = [DOWNLOAD_BUTTON, ...selectButtons];
            let pendingCheckFrameId = 0;

            // Use the floating Messages control, not the inbox link in the sidebar.
            function matchMessages() {
                const selector = 'button, [role="button"], a[href^="/direct/"]';
                const x = document.dir === 'rtl' ? 110 : innerWidth - 110;
                const candidates = new Set(document.elementsFromPoint(x, innerHeight - 44)
                    .map(node => node.closest(selector)).filter(Boolean));
                for (const el of document.querySelectorAll(chatRoot + ' :is(' + selector + ')')) candidates.add(el);
                for (const el of candidates) {
                    const box = el.getBoundingClientRect();
                    if (box.width < 130 || box.width > 360 || box.height < 44 || box.height > 64 ||
                        box.bottom < innerHeight - 80 || el.closest('nav, .md-ig-video-notice, .md-ig-display-container') ||
                        controls.includes(el) || !(el.closest(chatRoot) || el.matches('a[href^="/direct/"]') || el.querySelector('img'))) continue;
                    const label = [...el.querySelectorAll('span, [dir="auto"]')].find(node =>
                        node.childElementCount === 0 && node.textContent.trim().length > 2 && node.offsetWidth > 28);
                    const iconSize = el.querySelector('svg')?.getBoundingClientRect().width;
                    if (!label || !iconSize) continue;
                    matchInstagramType(DOWNLOAD_BUTTON.querySelector('.md-ig-button-label'), label);
                    DOWNLOAD_BUTTON.style.height = box.height + 'px';
                    if (iconSize >= 18 && iconSize <= 28) DOWNLOAD_BUTTON.style.setProperty('--md-ig-icon-size', iconSize + 'px');
                    break;
                }
            }

            function avoidChats(wrappers) {
                const left = DOWNLOAD_BUTTON.classList.contains('md-ig-start') !== DOWNLOAD_BUTTON.matches(':dir(rtl)');
                let space = 0;
                let top = innerHeight;
                for (const chat of wrappers) {
                    if (!chat.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
                    const rect = chat.getBoundingClientRect();
                    if (rect.width <= 1 || rect.height <= 1 || rect.bottom <= 0 || rect.top >= innerHeight - 76 ||
                        rect.right <= 0 || rect.left >= innerWidth) continue;
                    if (left ? rect.left < innerWidth / 2 : rect.right > innerWidth / 2) {
                        space = Math.max(space, left ? rect.right : innerWidth - rect.left);
                        top = Math.min(top, rect.top);
                    }
                }
                // Layout offsets ignore the previous translation and the panel's scale animation.
                const buttons = GROUP_DOWNLOAD_MEDIA.classList.contains('hide') ? [DOWNLOAD_BUTTON] : selectButtons;
                const anchor = buttons[0];
                const above = space && top >= 180 && space + 24 + anchor.offsetWidth * buttons.length > innerWidth;
                const dy = above ? Math.min(0, top - 12 - anchor.offsetTop - anchor.offsetHeight) : 0;
                function placement(elements) {
                    if (!space || !elements[0].offsetWidth) return '';
                    if (dy) return `0px ${dy}px`;
                    const start = Math.min(...elements.map(el => el.offsetLeft));
                    const end = Math.max(...elements.map(el => el.offsetLeft + el.offsetWidth));
                    const inset = left ? start : innerWidth - end;
                    const room = innerWidth - (end - start) - 12;
                    const offset = Math.max(0, Math.min(space + 12, room) - inset);
                    return offset ? (left ? offset : -offset) + 'px' : '';
                }
                const panelShift = placement([DISPLAY_CONTAINER]);
                const buttonShift = placement(buttons);
                // When the buttons move above the chat, keep the panel above them.
                const maxHeight = dy ? (anchor.offsetTop + dy - 24) + 'px' : '';
                if (DISPLAY_CONTAINER.style.maxHeight !== maxHeight) DISPLAY_CONTAINER.style.maxHeight = maxHeight;
                if (DISPLAY_CONTAINER.style.translate !== panelShift) DISPLAY_CONTAINER.style.translate = panelShift;
                for (const button of controls) {
                    if (button.style.translate !== buttonShift) button.style.translate = buttonShift;
                    button.classList.toggle('md-ig-chat-open', space > 0);
                }
            }
            function check() {
                messageControls?.refresh();
                syncLocation();
                const wrappers = new Set(document.querySelectorAll(insideInstagramChat));
                if (!wrappers.size && !isInstagramDirect()) matchMessages();
                if (!wrappers.size && !observedWrappers.size) return;
                for (const element of observedWrappers) {
                    if (!wrappers.has(element)) {
                        resizeObserver.unobserve(element);
                        observedWrappers.delete(element);
                    }
                }
                for (const element of wrappers) {
                    if (!observedWrappers.has(element)) {
                        resizeObserver.observe(element);
                        observedWrappers.add(element);
                    }
                }
                avoidChats(wrappers);
            }
            function scheduleCheck() {
                if (pendingCheckFrameId || !chrome.runtime?.id) return;
                pendingCheckFrameId = requestAnimationFrame(() => {
                    pendingCheckFrameId = 0;
                    check();
                });
            }

            // Direct also opens through SPA navigation. Outside Direct, wait for
            // a chat interaction and replay the first event after injection.
            const triggers = new AbortController();
            ensureInstagramMessages = async () => {
                if (messageControls) return;
                await loadInstagramFeature('messages');
                if (messageControls) return;
                triggers.abort();
                messageControls = instagramMessages;
                messageControls.start(scheduleCheck);
                messageControls.refresh();
                syncLocation();
            };
            function enterDirect() {
                if (isInstagramDirect()) ensureInstagramMessages().catch(reportInstagramLoadError);
            }
            navigation.addEventListener('currententrychange', enterDirect, { signal: triggers.signal });
            enterDirect();
            for (const name of ['pointerover', 'focusin', 'play', 'loadedmetadata', 'load']) {
                document.addEventListener(name, event => {
                    const node = event.target;
                    if (!node.closest) return;
                    const loaded = name === 'load' || name === 'loadedmetadata';
                    if (loaded && !node.matches('img, video')) return;
                    if (!isInstagramDirect()) {
                        const inChat = !loaded && node.closest(chatRoot);
                        const viewer = node.matches('img, video') && node.closest(instagramChatModal);
                        if (!inChat && !(viewer && document.querySelector(chatRoot))) return;
                    }
                    ensureInstagramMessages().then(() => {
                        if (!node.isConnected) return;
                        if (loaded) messageControls.noteViewer(node);
                        else messageControls.inspect(node);
                    }).catch(reportInstagramLoadError);
                }, { capture: true, signal: triggers.signal });
            }
            function affectsChat(record) {
                if (record.target.closest?.(chatRoot)) return true;
                return record.type === 'childList' && [...record.addedNodes, ...record.removedNodes]
                    .some(node => node.matches?.(chatRoot) || node.querySelector?.(chatRoot));
            }
            new MutationObserver(records => {
                if (records.some(messageControls?.changed ?? affectsChat)) scheduleCheck();
            }).observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['style', 'class', 'hidden', 'src', 'srcset', 'poster', 'aria-hidden'],
            });
            document.body.addEventListener('transitionend', event => {
                if (event.target.closest?.(chatRoot + ', ' + instagramChatModal)) scheduleCheck();
            });
            new MutationObserver(scheduleCheck).observe(GROUP_DOWNLOAD_MEDIA, { attributeFilter: ['class'] });
            window.addEventListener('resize', scheduleCheck);
            navigation.addEventListener('navigatesuccess', scheduleCheck);
            scheduleCheck();
        }
        const handleTheme = new MutationObserver(setTheme);
        handleTheme.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['class'],
        });
        ESC_BUTTON.addEventListener('click', closeInstagramPanel);
        window.addEventListener('keydown', (e) => {
            if (!chrome.runtime?.id || appState.extensionHidden) return;
            if (IGNORE_FOCUS_ELEMENTS.includes(e.target.tagName)) return;
            if (e.target.role === 'textbox') return;
            if (e.ctrlKey || e.metaKey || e.altKey || e.target.isContentEditable || document.querySelector('.md-ig-settings-modal:not([hidden])')) return;
            if (DOWNLOAD_EVENT_KEYS.includes(e.key)) {
                return DOWNLOAD_BUTTON.click();
            }
            if (ESC_EVENT_KEYS.includes(e.key)) {
                return ESC_BUTTON.click();
            }
            if (SELECT_EVENT_KEYS.includes(e.key) && !DISPLAY_CONTAINER.classList.contains('hide')) {
                return toggleSelectMode();
            }
            if (SELECT_ALL_EVENT_KEYS.includes(e.key)) handleSelectAll();
        });
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') {
                DISPLAY_CONTAINER.querySelectorAll('video').forEach((video) => {
                    video.pause();
                });
            }
        });
        handleLongClick(TITLE_CONTAINER, () => toggleSelectMode(), handleSelectAll);
        DOWNLOAD_BUTTON.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            openInstagramPanel().catch(reportInstagramLoadError);
        });
        GROUP_DOWNLOAD_MEDIA.addEventListener('click', event => {
            const button = event.target.closest('button');
            if (button && appState.isSelecting && appState.selected.size) {
                saveSelectedMedia(button, button.classList.contains('md-ig-zip-download-button'));
            }
        });
        window.addEventListener('online', () => mediaPanel?.retry());
        window.addEventListener('downloadUiModeChange', () => {
            if (!downloadUiPreferences.shows('panel')) ESC_BUTTON.click();
            updateButtonVisibility();
        });
        function syncLocation() {
            if (!chrome.runtime?.id) return;
            const path = location.pathname;
            const message = messageControls?.target();
            const hidden = isInstagramDirect() && !message;
            if (hidden !== appState.extensionHidden) hidden ? hideExtension() : showExtension();
            else if (message) updateButtonVisibility();
            const zIndex = message || IG_POST_REGEX.test(path) || storyControls.route() ? '1000000' : '';
            for (const button of [DOWNLOAD_BUTTON, ...GROUP_DOWNLOAD_MEDIA.children]) {
                button.style.zIndex = zIndex;
            }
        }
        navigation.addEventListener('currententrychange', syncLocation);
        syncLocation();
        setTheme();
        handleChatTab();
        updateButtonVisibility();
    }
    // An extension update can leave controls owned by the old isolated world.
    document.querySelectorAll('.md-ig-display-container, .md-ig-download-button, .md-ig-group-download-media, .md-ig-message-download, ' +
        '.md-ig-video-notice, .md-ig-settings-modal, .md-ig-settings-nav-item, .md-ig-post-inline-download, ' +
        '.md-ig-post-inline-download-all, .md-ig-story-inline-download, .md-ig-story-inline-download-all')
        .forEach(node => node.remove());
    initUI();
    handleEvents();
})();
