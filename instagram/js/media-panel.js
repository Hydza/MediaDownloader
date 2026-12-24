function currentMediaTarget() {
    const message = messageControls?.target();
    if (message) return message;
    if (appState.extensionHidden || isInstagramDirect()) return null;
    return storyControls.route() || postControls.target();
}

mediaPanel = (() => {
    const followers = new Set();
    let session;
    let frame;
    let panel;
    let list;
    let button;

    function queueUpdate() {
        if ((!panel && !followers.size) || frame || document.hidden || !chrome.runtime?.id) return;
        frame = requestAnimationFrame(() => {
            frame = 0;
            sync();
        });
    }

    function clearCollection() {
        session?.controller.abort();
        session = null;
        setSelectMode(false);
        appState.data = null;
        for (const video of list.querySelectorAll('video')) video.pause();
        delete list.dataset.partial;
        panel.querySelector('.md-ig-media-position').removeAttribute('title');
        list.replaceChildren();
        updateMediaPosition(list);
        if (!button.classList.contains('progressing')) resetButtonProgress(button);
    }

    function showMessage(text) {
        const message = document.createElement('p');
        message.textContent = text;
        list.replaceChildren(message);
        updateMediaPosition(list);
    }

    // Render the same photos Instagram already decoded while the original
    // file URLs are requested. The first frame need not wait for either API.
    function showPageMedia(target) {
        const previous = appState.data;
        const data = readRenderedPost(target, previous);
        if (!data || data === previous) return;
        appState.data = data;
        renderMedia(data, list, Boolean(previous));
        if (button.classList.contains('loading') && !button.classList.contains('progressing')) resetButtonProgress(button);
    }

    function showResult(data) {
        const preview = appState.data;
        if (preview && data.rendered) return;
        if (preview) {
            // Keep displaying the decoded file, even if its download URL is different.
            const media = data.media.map(item => {
                if (item.isVideo) return item;
                const photo = matchingPostItem(preview, item, !data.partial && data.media.length === 1);
                return photo ? { ...item, previewUrl: photo.url } : item;
            });
            data = { ...data, media };
        }
        session.index = undefined;
        appState.data = data;
        renderMedia(data, list);
    }

    // Skip the lookup for posts that only pass by while scrolling.
    function loadSettled(target, signal) {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => resolve(loadInstagramMedia(target, signal)), 150);
            signal.addEventListener('abort', () => {
                clearTimeout(timer);
                reject(signal.reason);
            }, { once: true });
        });
    }

    async function load(target, now) {
        clearCollection();
        const request = { target, key: target.key, id: target.id, controller: new AbortController(), loading: true };
        session = request;
        try {
            if (target.type === 'post') showPageMedia(target);
            if (!appState.data && !button.classList.contains('progressing')) {
                button.disabled = true;
                button.classList.add('loading');
                button.setAttribute('aria-busy', 'true');
                setButtonLabel(button, instagramText('Cargando…', 'Loading…'));
            }
            const { signal } = request.controller;
            request.result = now ? loadInstagramMedia(target, signal) : loadSettled(target, signal);
            if (appState.data) queueUpdate();
            const data = await request.result;
            // React may commit a new URL while the previous response is being decoded.
            if (request !== session) return;
            if (currentMediaTarget()?.key !== request.key) return queueUpdate();
            if (!data?.media.length) throw new Error('No downloadable media');
            // Keep selection indices stable until the user leaves selection mode.
            if (appState.isSelecting) request.deferred = data;
            else showResult(data);
        } catch (error) {
            if (request !== session || appState.data) return;
            if (currentMediaTarget()?.key !== request.key) return queueUpdate();
            const message = instagramRequestMessage(error, instagramText);
            showMessage(message || instagramText('No se pudo cargar. Pulsa Descargar para reintentar.', 'Could not load. Click Download to retry.'));
            if (message) console.debug('[MediaDownloader]', error.message);
            else console.warn('[MediaDownloader]', error.message);
        } finally {
            if (request === session) {
                request.loading = false;
                if (!button.classList.contains('progressing')) resetButtonProgress(button);
                queueUpdate();
            }
        }
    }

    function sync(force = false) {
        if (document.hidden) return;
        // React can replace the viewer before the chat observer's next frame.
        // Resolve the new attachment before considering the viewer closed.
        const reviewingMessage = session?.key.startsWith('message/');
        if (reviewingMessage && !messageControls.target()) messageControls.refresh();
        const target = currentMediaTarget();
        for (const notify of followers) notify(target);
        if (!panel) return;
        if (reviewingMessage && target?.type !== 'message') return close();
        if (!target) {
            if (session || force) {
                clearCollection();
                showMessage(instagramText('Abre una publicación, un reel o una historia.', 'Open a post, reel or story.'));
            }
            return;
        }
        if (target.key !== session?.key) return void load(target, force);
        const post = target.type === 'post';
        if (session.loading && !post) return;
        if (!session.loading && force && list.querySelector('[data-preview-error]')) {
            recentMedia.delete(target.key);
            return void load(target, true);
        }
        if (!session.loading && !appState.data && (force || target.id !== session.id)) return void load(target, force);
        if (appState.isSelecting) return;
        if (session.deferred) {
            showResult(session.deferred);
            session.deferred = null;
        }
        // New slides may mount either before or after the response arrives.
        if (post && (!appState.data || appState.data.partial)) showPageMedia(target);
        const data = appState.data;
        if (!data || target.type === 'message') return;
        let item;
        if (target.type === 'post') {
            item = postControls.selectedItem(data, target);
        } else if (target.id) {
            item = data.media.find(media => getMediaId(media.id) === target.id);
            if (!item && (force || target.id !== session.id)) return void load(target, force);
        }
        if (!item && target.type !== 'post') {
            const selection = storyControls.readSelection(target.type);
            const stable = selectionsMatch(session.selection, selection);
            session.selection = selection;
            item = resolveSelectedStoryMedia(data, { ...selection, stable });
            if (!item && !stable && selection.indexConfident) queueUpdate();
        }
        const index = data.media.indexOf(item);
        if (index < 0 || (!force && index === session.index)) return;
        session.index = index;
        const tile = list.children[index];
        for (const video of list.querySelectorAll('video')) {
            if (!tile.contains(video)) video.pause();
        }
        list.scrollTo({ top: tile.offsetTop, behavior: 'instant' });
        updateMediaPosition(list);
    }

    // Watch only while open. Ignore preview and progress mutations from our own UI.
    const ownUI = '.md-ig-display-container, .md-ig-download-button, .md-ig-group-download-media, .md-ig-message-download, .md-ig-video-notice';
    const changes = new MutationObserver(records => {
        if (records.some(({ target, attributeName }) =>
            !target.closest?.(ownUI) && (attributeName !== 'style' || target.matches('li, ul, [role="list"]')))) queueUpdate();
    });

    function onPageEvent(event) {
        if ((!panel && !followers.size) || event.target.closest?.(ownUI)) return;
        if (event.type === 'load' && !(event.target instanceof HTMLImageElement)) return;
        if (event.type === 'transitionend' && event.propertyName !== 'transform') return;
        queueUpdate();
    }

    function observe() {
        changes.disconnect();
        if (!panel && !followers.size) return;
        const attributeFilter = ['src', 'srcset', 'poster', 'aria-current', 'aria-hidden', 'href'];
        if (panel) attributeFilter.push('style');
        changes.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter });
    }

    // The extension window follows the same target only after an explicit scan.
    function follow(port, refresh) {
        let previous = currentMediaTarget()?.key;
        function notify(target) {
            const key = target?.key;
            const message = previous === key ? refresh(target) : { available: Boolean(key) };
            if (!message) return;
            previous = key;
            try {
                port.postMessage(message);
            } catch {
                followers.delete(notify);
                observe();
            }
        }
        followers.add(notify);
        observe();
        port.onDisconnect.addListener(() => {
            followers.delete(notify);
            observe();
        });
    }

    function show() {
        if (!panel) {
            panel = document.querySelector('.md-ig-display-container');
            list = panel.querySelector('.md-ig-media-container');
            button = document.querySelector('.md-ig-download-button');
            panel.classList.remove('hide');
            observe();
        }
        setSelectMode(false);
        updateButtonVisibility();
    }

    function open() {
        if (appState.extensionHidden) return;
        show();
        sync(true);
    }

    function reviewArchive(target, data) {
        if (currentMediaTarget()?.key !== target.key) return;
        show();
        if (appState.data !== data) {
            clearCollection();
            session = { target, key: target.key, controller: new AbortController() };
            appState.data = data;
            renderMedia(data, list);
        }
        sync(true);
        setSelectMode(true, true);
    }

    function close() {
        if (!panel) return updateButtonVisibility();
        const opener = panel.contains(document.activeElement) && button;
        panel.classList.add('hide');
        clearCollection();
        panel = list = button = null;
        observe();
        updateButtonVisibility();
        if (opener) opener.focus({ preventScroll: true });
    }

    function retry() {
        if (!panel) return;
        if (!appState.data) return sync(true);
        for (const media of list.querySelectorAll('img, video')) {
            if (media.error || (media.complete && !media.naturalWidth)) media.src = media.src;
        }
    }

    for (const name of ['load', 'scrollend', 'transitionend', 'visibilitychange']) {
        document.addEventListener(name, onPageEvent, true);
    }
    navigation.addEventListener('currententrychange', queueUpdate);
    window.addEventListener('pageshow', queueUpdate);
    window.addEventListener('resize', queueUpdate);
    // Reuse an open collection when the extension window scans the very same post.
    function collection(target) {
        if (session?.key !== target.key) return null;
        if (target.id && target.id !== session.id && !appState.data?.media.some(item => getMediaId(item.id) === target.id)) return null;
        const { target: shown } = session;
        // Moving on cancels the panel's lookup, not the download that reuses it.
        if (session.loading) return session.result.catch(error => {
            if (error.name !== 'AbortError') throw error;
            return loadInstagramMedia(shown);
        });
        const data = session.deferred ?? appState.data;
        return data?.rendered ? originalFiles(shown).then(files => files || data) : data;
    }

    // The page's own images are scaled down. They only stand in for a failed lookup.
    async function originalFiles(target) {
        const data = await loadInstagramMedia(target).catch(() => null);
        return data?.rendered ? null : data;
    }

    // A click on a preview must still save the best available version.
    async function downloadSources(data, items) {
        if (data.type === 'message' && messageControls.target()?.data !== data) {
            throw new DOMException('The attachment changed', 'AbortError');
        }
        if (data !== appState.data || !session) return { data, items };
        const { target, result, loading, deferred } = session;
        if (!loading && !deferred && !data.rendered) return { data, items };
        let originals = deferred;
        if (loading) originals = await result.catch(error => error.name === 'AbortError' ? originalFiles(target) : null);
        else if (!deferred || deferred.rendered) originals = await originalFiles(target);
        // If lookup fails, the preview still identifies the user's chosen file.
        if (!originals || originals.rendered) return { data, items };
        return {
            data: originals,
            items: items.map(item => matchingPostItem(originals, item, data.media.length === 1) || item),
        };
    }

    return { open, close, retry, queueUpdate, follow, collection, reviewArchive, downloadSources };
})();

function setButtonLabel(button, label) {
    (button.querySelector('.md-ig-button-label') || button).textContent = label;
}

function setButtonProgress(button, percent) {
    const value = Math.max(0, Math.min(100, Number(percent) || 0));
    if (!button.dataset.defaultLabel) button.dataset.defaultLabel = button.textContent;
    button.classList.add('loading');
    button.classList.add('progressing');
    button.disabled = true;
    button.style.setProperty('--md-ig-download-progress', `${value}%`);
    setButtonLabel(button, `${Math.round(value)}%`);
    button.setAttribute('aria-busy', 'true');
    button.setAttribute('aria-label', `${button.dataset.defaultLabel} ${Math.round(value)}%`);
}

function resetButtonProgress(button) {
    button.classList.remove('loading');
    button.classList.remove('progressing');
    button.disabled = false;
    button.style.removeProperty('--md-ig-download-progress');
    setButtonLabel(button, button.dataset.defaultLabel);
    button.removeAttribute('aria-busy');
    button.removeAttribute('aria-label');
}

function setGroupDownloadProgress(activeButton, percent) {
    document.querySelectorAll('.md-ig-group-download-media > button').forEach((button) => {
        button.disabled = true;
    });
    setButtonProgress(activeButton, percent);
}

function resetGroupDownloadState() {
    document.querySelectorAll('.md-ig-group-download-media > button').forEach(resetButtonProgress);
}

async function saveMedia(data, item) {
    const button = document.querySelector('.md-ig-download-button');
    if (button.disabled) return;
    clearDownloadNotice();
    try {
        setButtonProgress(button, 0);
        const files = await mediaPanel.downloadSources(data, [item]);
        await saveMediaFile(files.data, files.items[0], percent => setButtonProgress(button, percent));
    } catch (error) {
        reportDownloadFailure(error);
    } finally {
        resetButtonProgress(button);
    }
}

async function saveSelectedMedia(button, zip) {
    // Keep the original items and filenames even if navigation replaces the panel.
    const { data } = appState;
    const indices = [...appState.selected];
    const selected = indices.map(index => data.media[index]);
    const progress = percent => setGroupDownloadProgress(button, percent);
    clearDownloadNotice();
    progress(0);
    try {
        const files = await mediaPanel.downloadSources(data, selected);
        const { items } = files;
        if (zip) {
            await saveArchive(files.data, items, progress);
            if (appState.data === data) {
                appState.selected.clear();
                updateSelectedMedia();
            }
        } else {
            const failed = [];
            for (const [index, item] of items.entries()) {
                try {
                    await saveMediaFile(files.data, item, percent => progress((index * 100 + percent) / items.length));
                } catch (error) {
                    if (error.name === 'AbortError') break;
                    reportDownloadFailure(error);
                    failed.push(indices[index]);
                }
            }
            if (failed.length && items.length > 1) {
                if (appState.data === data && appState.isSelecting) {
                    appState.selected = new Set(failed);
                    updateSelectedMedia();
                }
                showDownloadNotice(instagramText('Archivos sin guardar: ', 'Files not saved: ') +
                    failed.length + ' / ' + items.length + instagramText('. Vuelve a intentarlo.', '. Try again.'));
            }
        }
    } catch (error) {
        reportDownloadFailure(error);
    } finally {
        resetGroupDownloadState();
    }
}

function renderMedia(data, list, append = false) {
    const counter = list.parentElement.querySelector('.md-ig-media-position');
    if (data.partial) {
        list.dataset.partial = 'true';
        counter.title = instagramText('Avanza en Instagram para cargar más archivos.', 'Advance on Instagram to load more files.');
    } else {
        delete list.dataset.partial;
        counter.removeAttribute('title');
    }
    const fragment = document.createDocumentFragment();
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.innerHTML = mediaDownloaderIcons.svg('check');
    const start = append ? list.childElementCount : 0;
    data.media.slice(start).forEach((item, offset) => {
        const index = start + offset;
        const tile = document.createElement('div');
        const media = document.createElement(item.isAudio || item.messageVideo ? 'button' : item.isVideo ? 'video' : 'img');
        const date = new Date((item.takenAt ?? data.date ?? NaN) * 1000);
        const day = Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '';
        media.className = 'md-ig-media-item';
        media.dataset.format = item.format;
        const title = [data.user.username, item.id, day].filter(Boolean).join(' | ');
        media.title = title;
        if (item.messageVideo) {
            messageVideo.preview(media, item);
        } else if (item.isAudio) {
            media.type = 'button';
            media.innerHTML = mediaDownloaderIcons.svg('audio');
            media.append(instagramText('Descargar audio', 'Download audio'));
        } else if (item.isVideo) {
            media.controls = true;
            media.controlsList.add('nodownload');
            media.preload = item.previewUrl ? 'none' : 'metadata';
            if (item.previewUrl) media.poster = item.previewUrl;
        } else {
            media.loading = index === 0 ? 'eager' : 'lazy';
            media.decoding = 'async';
            media.alt = instagramText('Descargar foto', 'Download photo') + ' ' + (index + 1);
            media.tabIndex = 0;
            media.setAttribute('role', 'button');
            media.addEventListener('keydown', event => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                if (!event.repeat) media.click();
            });
        }
        media.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            // Existing tiles survive an append, but never a post change.
            if (appState.data?.media[index] !== item) return;
            if (appState.isSelecting) {
                appState.toggleSelected(index);
                updateSelectedMedia();
            } else {
                saveMedia(appState.data, item);
            }
        });
        tile.append(media, overlay.cloneNode(true));
        fragment.append(tile);
        if (media instanceof HTMLButtonElement) return;
        media.addEventListener('error', () => {
            if (!item.isVideo && media.getAttribute('src') !== item.url) {
                media.src = item.url;
                return;
            }
            mdTrace('preview.failed', { video: !!item.isVideo, mediaError: media.error?.code }, null, 'warn');
            media.dataset.previewError = '';
            media.title = instagramText('Pulsa Descargar para actualizar la vista previa.', 'Click Download to refresh this preview.');
        });
        media.addEventListener(item.isVideo ? 'loadedmetadata' : 'load', () => {
            if (media.hasAttribute('data-preview-error')) media.title = title;
            delete media.dataset.previewError;
        });
        media.src = item.isVideo ? item.url : item.previewUrl || item.url;
    });
    if (append) {
        list.append(fragment);
    } else {
        list.replaceChildren(fragment);
        list.scrollTop = 0;
    }
    updateMediaPosition(list);
}
