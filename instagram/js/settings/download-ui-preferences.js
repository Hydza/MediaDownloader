const instagramText = globalThis.mediaDownloaderLanguage.pageText;
const DOWNLOAD_UI_MODES = Object.freeze({
    PANEL: 'panel',
    INLINE: 'inline',
    BOTH: 'both',
});
// Older versions stored these preferences under the site's name.
function readDownloadPreference(key) {
    const current = localStorage.getItem(key);
    if (current !== null) return current;
    const site = location.hostname.split('.').at(-2);
    const previous = localStorage.getItem(key.replace(/^media/, site));
    if (previous !== null) {
        try {
            localStorage.setItem(key, previous);
        } catch {
            // The previous value is still usable when storage is full.
        }
    }
    return previous;
}

const DOWNLOAD_UI_MODE_STORAGE_KEY = 'mediaDownloaderUiMode';

/**
 * Central display preference for download controls.
 *
 * The settings screen can call setMode() later without changing the
 * individual post, Reel, or Story button implementations.
 */
const downloadUiPreferences = Object.freeze(
    (() => {
        function getSavedMode() {
            try {
                const savedMode = readDownloadPreference(DOWNLOAD_UI_MODE_STORAGE_KEY);
                return Object.values(DOWNLOAD_UI_MODES).includes(savedMode) ? savedMode : DOWNLOAD_UI_MODES.BOTH;
            } catch (error) {
                return DOWNLOAD_UI_MODES.BOTH;
            }
        }

        let mode = getSavedMode();

        return {
            get mode() {
                return mode;
            },
            setMode(value) {
                if (!Object.values(DOWNLOAD_UI_MODES).includes(value) || value === mode) return;
                mode = value;
                try {
                    localStorage.setItem(DOWNLOAD_UI_MODE_STORAGE_KEY, mode);
                } catch (error) {
                    console.log(error);
                }
                window.dispatchEvent(new CustomEvent('downloadUiModeChange', { detail: { mode } }));
            },
            shows(surface) {
                if (surface === 'panel') return mode === DOWNLOAD_UI_MODES.PANEL || mode === DOWNLOAD_UI_MODES.BOTH;
                if (surface === 'inline') return mode === DOWNLOAD_UI_MODES.INLINE || mode === DOWNLOAD_UI_MODES.BOTH;
                return false;
            },
        };
    })(),
);
