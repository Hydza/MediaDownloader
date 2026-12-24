const postControls = (() => {
    const BUTTON_CLASS = 'md-ig-post-inline-download';
    const DOWNLOAD_ALL_BUTTON_CLASS = 'md-ig-post-inline-download-all';
    const OWN_BUTTONS = `.${BUTTON_CLASS}, .${DOWNLOAD_ALL_BUTTON_CLASS}`;
    let updateQueued = false;
    let confirmedPath = '';
    const slideOwners = new WeakMap();
    const modalArticle = '[role="dialog"] article, dialog article';
    navigation.addEventListener('currententrychange', () => {
        if (confirmedPath !== location.pathname) confirmedPath = '';
    });

    function isSupportedView() {
        return location.pathname === '/' || location.pathname === '/reels/' || IG_POST_REGEX.test(location.pathname) ||
            (!location.pathname.startsWith('/stories/') && Boolean(document.querySelector(modalArticle)));
    }

    const { isReelsFeed, isVisible } = postActionTargets;

    function articleCode(root) {
        const permalink = root.querySelector('a[href] time')?.closest('a');
        return permalink?.origin === location.origin ? permalink.pathname.match(IG_POST_REGEX)?.[2] : '';
    }

    function getPostShortcode(root) {
        const code = location.pathname.match(IG_POST_REGEX)?.[2];
        if (!root || root === document) return code || '';
        // The route can change before React replaces the previous article.
        // Only follow a changing permalink after it agreed with this path.
        const displayed = articleCode(root);
        if (code) {
            if (matchesPostCode(displayed, code)) {
                confirmedPath = location.pathname;
                return code;
            }
            return confirmedPath === location.pathname && displayed ? displayed : code;
        }
        if (displayed) return displayed;
        for (const link of root.querySelectorAll('a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"], a[href*="/tv/"]')) {
            if (link.origin !== location.origin) continue;
            const match = link.pathname.match(IG_POST_REGEX);
            if (match) return match[2];
        }
        let fallback = '';
        const receive = event => {
            if (typeof event.detail === 'string' && /^[\w-]+$/.test(event.detail)) fallback = event.detail;
        };
        root.addEventListener('mediaDownloaderPost', receive);
        root.dispatchEvent(new Event('mediaDownloaderRequestPost', { bubbles: true }));
        root.removeEventListener('mediaDownloaderPost', receive);
        return fallback;
    }

    function activeRoot() {
        const dialog = [...document.querySelectorAll('[role="dialog"], dialog')].reverse()
            .find(node => node.querySelector('article, video, img') && isVisible(node));
        const scope = dialog || document.querySelector('main') || document;
        let bestRoot = null;
        let bestArea = 0;
        for (const article of scope.querySelectorAll('article')) {
            const rect = article.getBoundingClientRect();
            const height = Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top);
            const width = Math.min(innerWidth, rect.right) - Math.max(0, rect.left);
            if (width <= 0 || height <= 0 || width * height <= bestArea || !isVisible(article)) continue;
            bestRoot = article;
            bestArea = width * height;
        }
        if (bestRoot || dialog) return bestRoot || dialog;
        if (isReelsFeed()) {
            const video = getVisiblePostMedia(scope);
            return video?.closest('section') || video?.parentElement || scope;
        }
        return location.pathname === '/' ? null : scope;
    }

    function target() {
        if (!isSupportedView()) return null;
        const root = activeRoot();
        const shortcode = getPostShortcode(root);
        return shortcode ? { type: 'post', key: 'post/' + shortcode, shortcode, root } : null;
    }

    function isCarouselPost(root) {
        const activeSlide = root.querySelector('button[aria-current="step"]');
        if (getSlideButtons(activeSlide).length > 1) return true;

        const media = getVisiblePostMedia(root);
        if (!media) return false;
        const slide = media.closest('li, [role="listitem"]');
        if (slide && root.contains(slide) && getUrlCarouselIndex(getPostShortcode(root)) >= 0) return true;

        // Check controls against the visible media once. Comment avatars and
        // buttons outside this rectangle cannot be carousel arrows.
        const bounds = media.getBoundingClientRect();
        const midY = bounds.top + bounds.height / 2;
        for (const button of root.querySelectorAll('button, [role="button"]')) {
            const rect = button.getBoundingClientRect();
            if (!rect.width || !rect.height || rect.width > 64 || rect.height > 64) continue;
            const x = rect.left + rect.width / 2;
            if (x < bounds.left || x > bounds.right || Math.min(x - bounds.left, bounds.right - x) > 48) continue;
            if (Math.abs(rect.top + rect.height / 2 - midY) > bounds.height * 0.25) continue;
            if (!button.closest(OWN_BUTTONS) && getComputedStyle(button).visibility !== 'hidden') return true;
        }
        return false;
    }

    function getSlideButtons(activeSlide) {
        if (!activeSlide) return [];
        let container = activeSlide.parentElement;
        while (container && container !== document.body) {
            const buttons = [...container.querySelectorAll('button')].filter((button) => {
                const rect = button.getBoundingClientRect();
                return isVisible(button) && rect.width <= 32 && rect.height <= 32;
            });
            if (buttons.length > 1 && buttons.length <= 20 && buttons.includes(activeSlide)) return buttons;
            container = container.parentElement;
        }
        return [];
    }

    function getUrlCarouselIndex(shortcode) {
        const match = window.location.pathname.match(IG_POST_REGEX);
        if (!match || match[2] !== shortcode) return -1;
        const value = Number(new URL(window.location.href).searchParams.get('img_index'));
        return Number.isInteger(value) && value > 0 ? value - 1 : -1;
    }

    function getCarouselTrackIndex(media, shortcode) {
        const slide = media?.closest('li');
        if (!slide) return -1;

        const match = slide.style.transform.match(/translateX\((-?[\d.]+)px\)/);
        const slideWidth =
            slide.firstElementChild?.getBoundingClientRect().width || slide.getBoundingClientRect().width;
        if (!match || !Number.isFinite(slideWidth) || slideWidth <= 0) return -1;

        const position = Math.abs(Number(match[1])) / slideWidth;
        const index = Math.round(position);
        if (!Number.isFinite(position) || Math.abs(position - index) > 0.01) return -1;

        // The URL alone may be stale after SPA navigation, so only trust it when
        // the rendered carousel track independently reports the same index.
        return getUrlCarouselIndex(shortcode) === index ? index : -1;
    }

    function getCurrentPostMediaState(root, currentMedia, shortcode, panel) {
        const activeSlide = root.querySelector('button[aria-current="step"]');
        const slideButtons = getSlideButtons(activeSlide);
        const activeIndex = slideButtons.indexOf(activeSlide);
        if (activeIndex >= 0) {
            return { index: activeIndex, itemCount: slideButtons.length, indexConfident: true, indexSource: 'steps' };
        }

        if (panel) {
            const index = getUrlCarouselIndex(shortcode);
            return { index, indexConfident: index >= 0, indexSource: 'url' };
        }
        if (!isCarouselPost(root)) {
            return { index: 0, itemCount: 1, indexConfident: true, indexSource: 'single' };
        }

        const trackIndex = getCarouselTrackIndex(currentMedia, shortcode);
        if (trackIndex >= 0) {
            return { index: trackIndex, itemCount: 0, indexConfident: true, indexSource: 'track' };
        }

        return { index: -1, itemCount: 0, indexConfident: false, indexSource: 'none' };
    }

    function getVisiblePostMedia(root) {
        const getClippedVisibleArea = (media, rect) => {
            let left = Math.max(rect.left, 0);
            let top = Math.max(rect.top, 0);
            let right = Math.min(rect.right, innerWidth);
            let bottom = Math.min(rect.bottom, innerHeight);

            let container = media.parentElement;
            while (container && root.contains(container)) {
                const style = getComputedStyle(container);
                const clipX = style.overflowX !== 'visible';
                const clipY = style.overflowY !== 'visible';
                const containerRect = clipX || clipY ? container.getBoundingClientRect() : null;
                if (clipX) {
                    left = Math.max(left, containerRect.left);
                    right = Math.min(right, containerRect.right);
                }
                if (clipY) {
                    top = Math.max(top, containerRect.top);
                    bottom = Math.min(bottom, containerRect.bottom);
                }
                if (right <= left || bottom <= top) return 0;
                if (container === root) break;
                container = container.parentElement;
            }

            return Math.max(0, right - left) * Math.max(0, bottom - top);
        };

        let best = null;
        let area = 0;
        for (const media of root.querySelectorAll('img, video')) {
            const rect = media.getBoundingClientRect();
            if (rect.width < 200 || rect.height < 200 || rect.bottom <= 0 || rect.top >= innerHeight ||
                rect.right <= 0 || rect.left >= innerWidth || rect.width * rect.height < area) continue;
            if (media.closest('.md-ig-display-container, header') || getComputedStyle(media).visibility === 'hidden') continue;
            const visible = getClippedVisibleArea(media, rect);
            if (visible > area || (visible && visible === area && media instanceof HTMLVideoElement)) {
                area = visible;
                best = media;
            }
        }
        return best;
    }

    // A slide has its own media ID. Confirm the parent article and restrict
    // recovery to the active slide's siblings, excluding comments and the feed.
    function renderedSlides({ root, shortcode }) {
        if (!root?.isConnected || root === document || getPostShortcode(root) !== shortcode) return null;
        const code = articleCode(root);
        if (code && !matchesPostCode(code, shortcode)) return null;
        const visible = getVisiblePostMedia(root);
        if (!visible) return null;
        const linked = visible.closest('a[href]')?.pathname?.match(IG_POST_REGEX)?.[2];
        if (linked && !matchesPostCode(linked, shortcode)) return null;

        const slide = visible.closest('li, [role="listitem"]');
        const track = slide?.parentElement;
        const hasIndex = getUrlCarouselIndex(shortcode) >= 0;
        const url = visible.currentSrc || visible.src;
        const matchesImage = visible instanceof HTMLImageElement && getMediaCacheId(url) === convertToPostId(shortcode);
        if (!matchesImage && !code && !linked &&
            !(hasIndex && root.matches('article, [role="dialog"], dialog, main'))) return null;

        const steps = getSlideButtons(root.querySelector('button[aria-current="step"]'));
        const elements = [];
        if (track && root.contains(track) && !slide.querySelector('article') &&
            (hasIndex || steps.length > 1 || isCarouselPost(root))) {
            for (const cell of track.children) {
                if (!cell.matches('li, [role="listitem"]')) continue;
                const media = cell.querySelector('video') || cell.querySelector('img');
                if (media && (cell === slide || media.clientWidth >= 200 || media.naturalWidth >= 200)) elements.push(media);
            }
        }
        // A route or timestamp can change one render before the old images
        // disappear. Wait for each reused element to actually change source.
        const owned = (elements.length ? elements : [visible]).filter(element => {
            const src = element.currentSrc || element.src;
            const owner = slideOwners.get(element);
            if (owner?.src === src) return owner.shortcode === shortcode;
            slideOwners.set(element, { src, shortcode });
            return true;
        });
        const count = Number(slide?.getAttribute('aria-setsize'));
        return {
            elements: owned,
            total: steps.length || (count > 0 ? count : matchesImage && !hasIndex && !slide ? 1 : 0),
            username: root.querySelector('header a[href^="/"]')?.pathname?.split('/')[1] || '',
            timestamp: Date.parse(root.querySelector('time[datetime]')?.dateTime) / 1000,
        };
    }

    function readPostSelection(root, panel = false, shortcode = getPostShortcode(root)) {
        const currentMedia = getVisiblePostMedia(root);
        const mediaState = getCurrentPostMediaState(root, currentMedia, shortcode, panel);
        return {
            shortcode,
            sourceUrl: currentMedia?.currentSrc || currentMedia?.src || '',
            posterUrl: currentMedia instanceof HTMLVideoElement ? currentMedia.poster || '' : '',
            ...mediaState,
        };
    }

    function selectedItem(data, { root, shortcode }) {
        if (data.media.length === 1) return data.media[0];
        if (!root) return null;
        const selection = readPostSelection(root, true, shortcode);
        // A URL index is a preview hint only. Downloads require a matching
        // source or an independently confirmed carousel position.
        return resolveSelectedPostMedia(data, { ...selection, stable: true }, shortcode)
            ?? (!data.partial && selection.indexSource === 'url' ? data.media[selection.index] : null);
    }

    function createPostDownloadButton({ downloadAll, root, shortcode }) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = downloadAll ? DOWNLOAD_ALL_BUTTON_CLASS : BUTTON_CLASS;
        button.dataset.postShortcode = shortcode;
        button.title = downloadAll ? instagramText('Guardar toda la publicación en ZIP', 'Download all post media as ZIP') : instagramText('Descargar este archivo', 'Download current post media');
        button.setAttribute('aria-label', button.title);
        button.innerHTML = mediaDownloaderIcons.svg(downloadAll ? 'archive' : 'download');
        // Instagram can replace the row mid-download. The new button takes over its progress.
        const operationKey = 'post/' + shortcode + (downloadAll ? ':all' : ':single');
        button.dataset.downloadOperationKey = operationKey;
        restoreInlineDownloadProgress(button);
        button.addEventListener('click', async (event) => {
            event.preventDefault();
            event.stopPropagation();
            const selection = downloadAll ? null : await readStableSelection(() => readPostSelection(root));
            if (!root.isConnected || getPostShortcode(root) !== shortcode || selection && selection.shortcode !== shortcode) return;
            const target = { type: 'post', key: 'post/' + shortcode, shortcode, root };
            downloadInlineMedia({ button, target, downloadAll, selection, operationKey });
        });
        return button;
    }

    function findOwnButton(container, className) {
        return [...container.children].find((element) => element.classList.contains(className)) ?? null;
    }

    function syncPostDownloadButtons() {
        const activeButtons = new Set();
        const existingButtons = document.querySelectorAll(`.${BUTTON_CLASS}, .${DOWNLOAD_ALL_BUTTON_CLASS}`);
        if (!isSupportedView() || !downloadUiPreferences.shows('inline')) {
            existingButtons.forEach((button) => {
                button.remove();
            });
            return;
        }

        const handledContainers = new Set();
        for (const { actionsContainer, anchorButton, root } of postActionTargets.find()) {
            if (!actionsContainer || handledContainers.has(actionsContainer)) continue;
            handledContainers.add(actionsContainer);

            const anchorItem = findDirectChild(actionsContainer, anchorButton);
            const shortcode = getPostShortcode(root);
            if (!anchorItem || !shortcode) continue;

            let singleButton = findOwnButton(actionsContainer, BUTTON_CLASS);
            if (!singleButton || singleButton.dataset.postShortcode !== shortcode) {
                singleButton?.remove();
                singleButton = createPostDownloadButton({ downloadAll: false, root, shortcode });
            }
            activeButtons.add(singleButton);
            singleButton.classList.toggle('md-ig-post-inline-download-reel', isReelsFeed());

            let downloadAllButton = findOwnButton(actionsContainer, DOWNLOAD_ALL_BUTTON_CLASS);
            if (isCarouselPost(root)) {
                if (!downloadAllButton || downloadAllButton.dataset.postShortcode !== shortcode) {
                    downloadAllButton?.remove();
                    downloadAllButton = createPostDownloadButton({ downloadAll: true, root, shortcode });
                }
                activeButtons.add(downloadAllButton);
                if (anchorItem.nextElementSibling !== downloadAllButton) {
                    anchorItem.insertAdjacentElement('afterend', downloadAllButton);
                }
                if (downloadAllButton.nextElementSibling !== singleButton) {
                    downloadAllButton.insertAdjacentElement('afterend', singleButton);
                }
            } else {
                downloadAllButton?.remove();
                if (anchorItem.nextElementSibling !== singleButton) {
                    anchorItem.insertAdjacentElement('afterend', singleButton);
                }
            }
        }

        existingButtons.forEach((button) => {
            if (!activeButtons.has(button)) button.remove();
        });
    }

    function queueUpdate() {
        if (updateQueued || document.hidden || !chrome.runtime?.id) return;
        updateQueued = true;
        requestAnimationFrame(() => {
            updateQueued = false;
            // Our insertions must not schedule another layout pass.
            observer.disconnect();
            try {
                storyControls.syncButtons();
                syncPostDownloadButtons();
            } finally {
                observePage();
            }
        });
    }

    const observer = new MutationObserver((records) => {
        if (!downloadUiPreferences.shows('inline')) return;
        if (records.some(record => !record.target.closest?.(OWN_BUTTONS + ', .md-ig-display-container, .md-ig-download-button, .md-ig-group-download-media, .md-ig-message-download, .md-ig-video-notice, [data-pagelet^="IGDChatTabsRoot"]'))) queueUpdate();
    });
    function observePage() {
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['aria-current', 'href'],
        });
    }
    observePage();
    document.addEventListener('visibilitychange', queueUpdate);
    window.addEventListener('downloadUiModeChange', queueUpdate);
    navigation.addEventListener('currententrychange', queueUpdate);
    window.addEventListener('resize', queueUpdate);
    // The reels feed scrolls inside a nested container; the active reel changes without a URL change until it settles.
    document.addEventListener('scrollend', event => {
        if (!event.target.closest?.('.md-ig-display-container')) queueUpdate();
    }, true);
    queueUpdate();
    return { target, selectedItem, getVisiblePostMedia, renderedSlides };
})();
