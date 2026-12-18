const storyControls = (() => {
    const BUTTON_CLASS = 'md-ig-story-inline-download';
    const DOWNLOAD_ALL_BUTTON_CLASS = 'md-ig-story-inline-download-all';
    const STORY_PATH_PREFIX = '/stories/';

    function isStoryView() {
        return window.location.pathname.startsWith(STORY_PATH_PREFIX);
    }

    function findLabelledStoryPlaybackButton() {
        const playbackIcon = document.querySelector('svg[aria-label="Play"], svg[aria-label="Pause"]');
        return playbackIcon?.closest('[role="button"]') ?? null;
    }

    function getToolbarButtons(toolbar) {
        const buttons = [];
        const seen = new Set();
        for (const icon of toolbar.querySelectorAll('svg[aria-label]')) {
            const button = icon.closest('button, [role="button"]');
            if (!button || seen.has(button) || button.closest(`.${BUTTON_CLASS}, .${DOWNLOAD_ALL_BUTTON_CLASS}`)) {
                continue;
            }
            const rect = button.getBoundingClientRect();
            if (rect.width <= 72 && rect.height <= 72 && rect.width > 0 && rect.height > 0) {
                seen.add(button);
                buttons.push(button);
            }
        }
        return buttons;
    }

    function findStoryControls() {
        const labelledPlaybackButton = findLabelledStoryPlaybackButton();
        const labelledWrapper = labelledPlaybackButton?.parentElement;
        const labelledToolbar = labelledWrapper?.parentElement;
        if (labelledToolbar && getStoryItemCount(labelledToolbar) > 0) {
            return {
                playbackButton: labelledPlaybackButton,
                playbackWrapper: labelledWrapper,
                toolbar: labelledToolbar,
            };
        }

        const nativeButtons = [...document.querySelectorAll('button, [role="button"]')];
        for (const nativeButton of nativeButtons) {
            let toolbar = nativeButton.parentElement;
            while (toolbar && toolbar !== document.body) {
                if (getStoryItemCount(toolbar) > 0) {
                    const toolbarButtons = getToolbarButtons(toolbar);
                    if (toolbarButtons.length >= 2) {
                        const playbackButton = toolbarButtons.at(-2);
                        const playbackWrapper = findDirectChild(toolbar, playbackButton);
                        if (playbackWrapper) return { playbackButton, playbackWrapper, toolbar };
                    }
                }
                toolbar = toolbar.parentElement;
            }
        }

        return { playbackButton: null, playbackWrapper: null, toolbar: null };
    }

    function getCurrentStoryProgress(toolbar) {
        const segments = [...(toolbar?.previousElementSibling?.children ?? [])];
        const activeIndexes = segments.reduce((indexes, segment, index) => {
            if (segment.childElementCount > 0) indexes.push(index);
            return indexes;
        }, []);
        if (activeIndexes.length === 1) {
            return { index: activeIndexes[0], count: segments.length, confident: true };
        }

        const firstPendingIndex = segments.findIndex(
            (segment) => getComputedStyle(segment).backgroundColor !== 'rgb(255, 255, 255)',
        );
        return {
            index: firstPendingIndex >= 0 ? firstPendingIndex : Math.max(segments.length - 1, 0),
            count: segments.length,
            confident: firstPendingIndex >= 0 && segments.length > 0,
        };
    }

    function getStoryMediaIdFromPath(type) {
        if (type !== 'stories') return '';
        const pathParts = window.location.pathname.split('/').filter(Boolean);
        return /^\d+$/.test(pathParts[2] ?? '') ? pathParts[2] : '';
    }

    function getVisibleStoryMedia() {
        const candidates = [...document.querySelectorAll('img, video')]
            .filter(media => !media.closest('.md-ig-display-container'))
            .map((media) => ({ media, rect: media.getBoundingClientRect() }))
            .filter(
                ({ rect }) =>
                    rect.width >= 240 &&
                    rect.height >= 300 &&
                    rect.bottom > 0 &&
                    rect.right > 0 &&
                    rect.top < window.innerHeight &&
                    rect.left < window.innerWidth,
            )
            .sort((first, second) => second.rect.width * second.rect.height - first.rect.width * first.rect.height);
        const currentMedia = candidates[0]?.media;
        return {
            sourceUrl: currentMedia?.currentSrc || currentMedia?.src || '',
            posterUrl: currentMedia instanceof HTMLVideoElement ? currentMedia.poster || '' : '',
        };
    }

    function readStorySelection(toolbar, type) {
        const progress = getCurrentStoryProgress(toolbar);
        const media = getVisibleStoryMedia();
        return {
            mediaId: getStoryMediaIdFromPath(type),
            ...media,
            index: progress.index,
            itemCount: progress.count,
            indexConfident: progress.confident,
        };
    }

    function getStoryDownloadOperationKey(downloadAll) {
        return (route()?.key || 'current') + (downloadAll ? ':all' : ':single');
    }

    function createStoryButton({ className, title, icon, downloadAll }) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = className;
        button.title = title;
        button.setAttribute('aria-label', title);
        button.innerHTML = icon;
        button.dataset.downloadOperationKey = getStoryDownloadOperationKey(downloadAll);
        restoreInlineDownloadProgress(button);
        button.addEventListener('click', async (event) => {
            event.preventDefault();
            event.stopPropagation();
            const target = route();
            if (!target) return;
            const operationKey = getStoryDownloadOperationKey(downloadAll);
            button.dataset.downloadOperationKey = operationKey;
            const selection = downloadAll ? null : await readStableSelection(() => readStorySelection(button.parentElement, target.type));
            if (route()?.key !== target.key) return;
            downloadInlineMedia({ button, target, downloadAll, selection, operationKey });
        });
        return button;
    }

    function createStoryDownloadButton() {
        return createStoryButton({
            className: BUTTON_CLASS,
            title: instagramText('Descargar historia', 'Download story'),
            downloadAll: false,
            icon: `
                <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16">
                    <path d="M8 1v9m-3.5-3.5L8 10l3.5-3.5M1 10.5V13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2.5" />
                </svg>`,
        });
    }

    function createDownloadAllStoriesButton() {
        return createStoryButton({
            className: DOWNLOAD_ALL_BUTTON_CLASS,
            title: instagramText('Guardar historias en ZIP', 'Download all stories as ZIP'),
            downloadAll: true,
            icon: `
                <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16">
                    <path d="M1 4V2a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v2ZM2 4v9a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V4M8 7v5m-2.25-2.25L8 12l2.25-2.25" />
                </svg>`,
        });
    }

    function getStoryItemCount(toolbar) {
        const progressBar = toolbar.previousElementSibling;
        if (!progressBar) return 0;

        const { height } = progressBar.getBoundingClientRect();
        if (height <= 0 || height > 6) return 0;
        return progressBar.children.length;
    }

    function syncStoryDownloadButton() {
        let existingButton = document.querySelector(`.${BUTTON_CLASS}`);
        let existingDownloadAllButton = document.querySelector(`.${DOWNLOAD_ALL_BUTTON_CLASS}`);
        if (!isStoryView() || !downloadUiPreferences.shows('inline')) {
            existingButton?.remove();
            existingDownloadAllButton?.remove();
            return;
        }

        const { playbackButton, playbackWrapper, toolbar } = findStoryControls();
        if (!playbackButton || !playbackWrapper || !toolbar) return;

        if (existingButton?.parentElement !== toolbar) {
            existingButton?.remove();
            existingButton = createStoryDownloadButton();
            playbackWrapper.insertAdjacentElement('beforebegin', existingButton);
        }

        if (getStoryItemCount(toolbar) > 1) {
            if (existingDownloadAllButton?.parentElement !== toolbar) {
                existingDownloadAllButton?.remove();
                existingDownloadAllButton = createDownloadAllStoriesButton();
            }
            if (existingDownloadAllButton.nextElementSibling !== existingButton) {
                existingButton.insertAdjacentElement('beforebegin', existingDownloadAllButton);
            }
        } else {
            existingDownloadAllButton?.remove();
        }

        // Match the playback glyph, keeping the same hit area for both actions.
        const height = playbackButton.querySelector('svg')?.clientHeight;
        const size = height >= 14 && height <= 22 ? height : 16;
        for (const button of [existingButton, existingDownloadAllButton]) {
            if (button) button.style.setProperty('--md-story-icon', size + 'px');
        }
    }

    function route() {
        const match = location.pathname.match(/^\/stories\/(?:highlights\/(\d+)|([\w.]+)(?:\/(\d+))?)\/?$/i);
        if (!match || match[2]?.toLowerCase() === 'highlights') return null;
        const type = match[1] ? 'highlights' : 'stories';
        const owner = match[1] || match[2].toLowerCase();
        return { type, key: type + '/' + owner, owner, id: match[3] || '' };
    }

    function readSelection(type) {
        return readStorySelection(findStoryControls().toolbar, type);
    }

    return { route, readSelection, syncButtons: syncStoryDownloadButton };
})();
