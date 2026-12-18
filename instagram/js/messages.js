// Track one visible attachment. Do not walk the conversation or cache its contents.
const instagramMessages = (() => {
    const chat = instagramChatRoot;
    const modal = instagramChatModal;
    const media = 'video, audio, img, a[download], a[href*=".cdninstagram.com/"], a[href*=".fbcdn.net/"]';
    const ownUI = '.md-ig-video-notice, .md-ig-display-container, .md-ig-message-download, .md-ig-download-button, .md-ig-group-download-media';
    const excluded = 'nav, header, article, [role="navigation"], [inert], a[href^="/direct/"], a[href^="/p/"], a[href^="/reel/"]';
    const direct = isInstagramDirect;
    const inlineOnly = () => direct() && active && !active.viewer && downloadUiPreferences.shows('inline');
    let portal;
    let chatPresent = false;
    let active;
    let button;
    let schedule;
    let sequence = 0;

    function source(el) {
        if (el instanceof HTMLAnchorElement) return el.href;
        if (el instanceof HTMLImageElement) return el.currentSrc || el.src;
        return el.src || el.currentSrc || el.querySelector('source[src]')?.src;
    }

    function attachment(el, viewer) {
        if (!el?.isConnected || el.closest(excluded + ', ' + ownUI)) return;
        const url = source(el);
        if (!url || !(POST_CDN.test(url) || url.startsWith('blob:' + location.origin + '/'))) return;
        const link = el instanceof HTMLAnchorElement;
        const suffix = resolveMediaFormat(url);
        const extension = /^(jpe?g|png|gif|webp|avif|mp4|mov|webm|m4a|mp3|ogg|wav|aac)$/.test(suffix) ? suffix : '';
        if (link && !extension) return;
        const isAudio = el instanceof HTMLAudioElement || (link && /^(m4a|mp3|ogg|wav|aac)$/.test(extension));
        const isVideo = el instanceof HTMLVideoElement || (link && /^(mp4|mov|webm)$/.test(extension));
        const anchor = isAudio && !el.clientWidth ? el.closest('[role="button"], [role="row"]') : el;
        if (!anchor?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return;
        const r = anchor.getBoundingClientRect();
        const width = Math.min(innerWidth, r.right) - Math.max(0, r.left);
        const height = Math.min(innerHeight, r.bottom) - Math.max(0, r.top);
        if (width < 80 || height < (isAudio || link ? 32 : 72)) return;
        if (viewer && (width < 150 || height < Math.min(200, innerHeight * 0.45))) return;
        return { el, url, isAudio, isVideo, viewer, extension, r, area: width * height };
    }

    // The enlarged viewer can be a sibling of the floating chat on a profile.
    // Ignore articles and grid links behind it, even when they contain a larger photo.
    function viewerMedia() {
        if (!direct() && !chatPresent) return;
        if (!portal?.isConnected) portal = null;
        const roots = new Set(document.querySelectorAll(modal));
        if (portal) roots.add(portal);
        let best;
        for (const root of roots) {
            if (root.querySelector('article, [contenteditable="true"]')) continue;
            for (const el of root.querySelectorAll('video, img')) {
                if (el.closest('a[href], [role="row"], [role="gridcell"], [aria-hidden="true"]')) continue;
                const candidate = attachment(el, true);
                if (!candidate) continue;
                const score = candidate.area * (candidate.isVideo ? 1.25 : 1);
                if (!best || score > best.score) best = { ...candidate, score };
            }
        }
        return best;
    }

    // Some desktop viewers use a fixed layer with no dialog role. Inspect
    // only the loaded or pointed-at element, never every photo on the page.
    function noteViewer(el) {
        if ((!direct() && !chatPresent) || !el.matches('img, video') ||
            el.closest('article, a[href], [role="row"], [role="gridcell"]')) return;
        if (el.closest(modal)) return schedule();
        if (el.clientWidth < 150 || el.clientHeight < 160 || location.pathname.startsWith('/stories/')) return;
        for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
            if (node.clientHeight < innerHeight * 0.6 || getComputedStyle(node).position !== 'fixed') continue;
            portal = node;
            schedule();
            return;
        }
    }

    function target() {
        if (!active || active.path !== location.pathname || !active.el.isConnected || source(active.el) !== active.url) return null;
        if (!active.target.data.media[0].isAudio && !active.el.checkVisibility({ checkVisibilityCSS: true })) return null;
        return active.target;
    }

    function position(candidate) {
        if (!downloadUiPreferences.shows('inline')) {
            button?.remove();
            return;
        }
        if (!button) {
            button = document.createElement('button');
            button.type = 'button';
            button.className = 'md-ig-message-download';
            button.title = instagramText('Descargar adjunto', 'Download attachment');
            button.setAttribute('aria-label', button.title);
            button.innerHTML = mediaDownloaderIcons.svg('instagramDownload');
            button.addEventListener('click', event => {
                event.stopPropagation();
                event.preventDefault();
                const current = target();
                if (!current || !attachment(active.el, active.viewer)) return schedule();
                void downloadInlineMedia({ button, target: current });
            });
        }
        const { r, el } = candidate;
        // Instagram letterboxes portrait videos inside a wider player.
        const inset = el.videoHeight ? Math.max(0, (r.width - r.height * el.videoWidth / el.videoHeight) / 2) : 0;
        const left = Math.max(8, Math.min(innerWidth, r.right - inset) - 40);
        const top = Math.max(0, r.top) + Math.min(8, (r.height - 32) / 2);
        button.style.transform = 'translate(' + Math.round(left) + 'px,' + Math.round(top) + 'px)';
        if (!button.isConnected) document.body.append(button);
    }

    function update(candidate) {
        if (candidate && target() && active.el === candidate.el && active.url === candidate.url) {
            active.viewer = candidate.viewer;
            position(candidate);
            return;
        }
        if (!candidate && !active) return;
        messageVideo.clear();
        button?.remove();
        button = active = null;
        if (candidate) {
            const { el, url, isAudio, isVideo, extension, viewer } = candidate;
            const id = getMediaCacheId(url) || String(Date.now());
            const item = {
                id, url, isVideo, isAudio, originalFilename: 'instagram_message_' + id,
                format: extension || (isVideo ? 'mp4' : isAudio ? 'm4a' : 'jpg'),
                width: el.videoWidth || el.naturalWidth, height: el.videoHeight || el.naturalHeight,
                previewUrl: isVideo ? el.poster || '' : isAudio ? '' : url,
            };
            const data = { type: 'message', id, user: { username: '' }, media: [item] };
            const target = { type: 'message', key: 'message/' + ++sequence, data };
            active = { el, url, viewer, path: location.pathname, target };
            if (el instanceof HTMLVideoElement) messageVideo.bind(el, item);
            position(candidate);
        }
        schedule();
        mediaPanel?.queueUpdate();
    }

    function refresh() {
        if (document.hidden) return;
        chatPresent = Boolean(document.querySelector(chat));
        if (!chatPresent && !direct()) portal = null;
        const viewer = viewerMedia();
        if (viewer) return update(viewer);
        if (active) update(!active.viewer && active.path === location.pathname &&
            (direct() || active.el.closest(chat)) && attachment(active.el, false));
    }

    function inspect(node) {
        if (!node.closest || active?.viewer || (!direct() && !chatPresent) || node.closest(ownUI)) return;
        const inChat = node.closest(chat);
        if (!inChat) noteViewer(node);
        if (!inChat && !direct()) {
            if (active && node.closest('article, main, [role="main"]')) update(null);
            return;
        }
        const el = node.closest(media);
        const bubble = node.closest('[role="button"], [role="row"], button');
        // A play control may intercept the pointer over an attachment.
        const candidate = attachment(el || bubble?.querySelector('video, audio') || bubble?.querySelector(media), false);
        if (candidate) update(candidate);
        else if (active && !active.viewer && downloadUiPreferences.shows('inline') &&
            !node.contains(active.el) && !bubble?.contains(active.el)) update(null);
    }

    function start(requestCheck) {
        schedule = requestCheck;
        for (const name of ['pointerover', 'focusin', 'play']) document.addEventListener(name, event => inspect(event.target), true);
        for (const name of ['load', 'loadedmetadata']) document.addEventListener(name, event => {
            const el = event.target;
            if (!el.matches?.('img,video,audio') || el.closest(ownUI)) return;
            if (el === active?.el) schedule();
            else noteViewer(el);
        }, true);
        document.addEventListener('scroll', event => {
            if (active && !active.viewer && !event.target.closest?.(ownUI)) update(null);
        }, true);
        document.addEventListener('visibilitychange', schedule);
        window.addEventListener('downloadUiModeChange', schedule);
    }

    function changed(record) {
        const node = record.target;
        if (active && (!active.el.isConnected || node === active.el || node === portal ||
            (record.type === 'attributes' && node.contains(active.el)))) return true;
        // Ignore animated progress bars and unrelated style changes inside chats.
        if (record.attributeName === 'style' && !node.matches(chat + ', ' + modal + ', [style*="--x-height"][style*="--x-width"], video, img, audio')) return false;
        if (node.closest?.(chat)) return true;
        if (record.type === 'attributes') return node.matches?.(modal);
        if (node.closest?.(ownUI)) return false;
        if ((direct() || chatPresent) && node.closest?.(modal)) return true;
        return [...record.addedNodes, ...record.removedNodes].some(el =>
            el.matches?.(chat + ', ' + modal) || el.querySelector?.(chat + ', ' + modal));
    }

    return { start, changed, refresh, target, inspect, noteViewer, inlineOnly };
})();
