// @ts-check
import { action, batch, computed, effect, signal } from '../html.js';
import { unique } from '../utils.js';
import { sourceWindowId } from '../../shared/source-window.js';
import { deduplicateImages } from '../lib/deduplicateImages.js';
import { findImages } from '../injected/findImages.js';
import { readBlobUrls } from '../injected/readBlobUrls.js';
import { getImageResourceSize } from '../hooks/useImageStats.js';

// Options
/** @typedef {typeof defaults} Options */
export const defaults = {
	// UI
	theme: 'system',
	// Filters
	filter_url: '',
	filter_url_mode: 'normal',
	// Advanced filters
	show_advanced_filters: false,
	filter_min_width_enabled: false,
	filter_min_width: 0,
	filter_max_width_enabled: false,
	filter_max_width: 3000,
	filter_min_height_enabled: false,
	filter_min_height: 0,
	filter_max_height_enabled: false,
	filter_max_height: 3000,
	exclude_noise: true,
	only_unique_images: true,
	only_images_from_links: false,
	hide_errored_images: false,
	include_loaded_resources: true,
	include_canvas: false,
	// Download
	folder_name: '',
	new_file_name: '',
	show_download_confirmation: true,
	download_as_zip: false,
	// Images
	selected_images: /** @type {string[]} */ ([]),
	thumbnail_size: 170,
	live_scan: true,
	sort_by: 'page',
};

// Each stored signal registers itself for initialization and migration.
/** @type {Map<keyof Options, { value: Options[keyof Options] }>} */
const options = new Map();

/** @template {keyof Options} K */
function storedSignal(/** @type {K} */ key) {
	const setting = signal(defaults[key]);
	options.set(key, setting);

	effect(() => {
		// Embedded images belong to this session, not local preferences.
		const value = Array.isArray(setting.value)
			? setting.value.filter((url) => !url.startsWith('data:'))
			: setting.value;
		if (!initialized.peek()) return;
		unsavedSettings[key] = value;
		saveTimer ||= window.setTimeout(saveSettings, 400);
	});

	return setting;
}

// Every write reaches the worker and the open Facebook and Instagram tabs.
// Group keystrokes, slider steps and selection clicks.
/** @type {Record<string, unknown>} */
let unsavedSettings = {};
let saveTimer = 0;
function saveSettings() {
	clearTimeout(saveTimer);
	saveTimer = 0;
	const changes = unsavedSettings;
	unsavedSettings = {};
	if (Object.keys(changes).length === 0) return;
	chrome.storage.local.set(changes).catch((error) => console.warn('Could not save settings:', error));
}
// The floating window reads these settings right after a click outside this frame.
window.addEventListener('blur', saveSettings);
window.addEventListener('pagehide', saveSettings);

export const initialized = signal(false);

// UI
export const theme = storedSignal('theme');

// Filters
export const filterUrl = storedSignal('filter_url');
export const filterUrlMode = storedSignal('filter_url_mode');
export const orientation = signal('any');

// Advanced filters
export const showAdvancedFilters = storedSignal('show_advanced_filters');
export const filterMinWidthEnabled = storedSignal('filter_min_width_enabled');
export const filterMinWidth = storedSignal('filter_min_width');
export const filterMaxWidthEnabled = storedSignal('filter_max_width_enabled');
export const filterMaxWidth = storedSignal('filter_max_width');
export const filterMinHeightEnabled = storedSignal('filter_min_height_enabled');
export const filterMinHeight = storedSignal('filter_min_height');
export const filterMaxHeightEnabled = storedSignal('filter_max_height_enabled');
export const filterMaxHeight = storedSignal('filter_max_height');
export const excludeNoise = storedSignal('exclude_noise');
export const onlyUniqueImages = storedSignal('only_unique_images');
export const onlyImagesFromLinks = storedSignal('only_images_from_links');
export const hideErroredImages = storedSignal('hide_errored_images');
export const includeLoadedResources = storedSignal('include_loaded_resources');
export const includeCanvas = storedSignal('include_canvas');

// Download
export const folderName = storedSignal('folder_name');
export const newFileName = storedSignal('new_file_name');
export const showDownloadConfirmation = storedSignal('show_download_confirmation');
export const downloadAsZip = storedSignal('download_as_zip');

// Images
/** @type {import('/lib/preact-signals.mjs').Signal<string[]>} */
export const selectedImages = storedSignal('selected_images');
export const thumbnailSize = storedSignal('thumbnail_size');
export const liveScan = storedSignal('live_scan');
export const sortBy = storedSignal('sort_by');

export async function initialize() {
	if (initialized.peek()) return;

	try {
		await migrateFromLocalStorage();
		const stored = await chrome.storage.local.get(Object.keys(defaults));
		batch(() => {
			for (const [key, setting] of options) {
				const defaultValue = defaults[key];
				const value = stored[key];
				if (Array.isArray(defaultValue)) {
					if (Array.isArray(value)) setting.value = value.filter((item) => typeof item === 'string');
				} else if (typeof defaultValue === 'number') {
					const number = typeof value === 'string' && value.trim() ? Number(value) : value;
					if (typeof number === 'number' && Number.isFinite(number)) setting.value = number;
				} else if ((typeof value === 'string' || typeof value === 'boolean') && typeof value === typeof defaultValue) {
					setting.value = value;
				}
			}
		});
	} catch (error) {
		console.warn('Could not load settings:', error);
	} finally {
		initialized.value = true;
	}
}

async function migrateFromLocalStorage() {
	if (localStorage.length === 0) return;

	const existing = await chrome.storage.local.get(Object.keys(defaults));

	/** @type {Record<string, unknown>} */
	const toMigrate = {};
	for (let index = localStorage.length - 1; index >= 0; index--) {
		const key = localStorage.key(index);
		if (key && key in defaults && !(key in existing)) {
			toMigrate[key] = parseLocalStorageValue(localStorage.getItem(key), defaults[/** @type {keyof Options} */ (key)]);
		}
	}

	if (Object.keys(toMigrate).length > 0) {
		await chrome.storage.local.set(toMigrate);
	}

	for (const key of Object.keys(toMigrate)) localStorage.removeItem(key);
}

/** @returns {Options[keyof Options]} */
function parseLocalStorageValue(
	/** @type {string | null} */ value,
	/** @type {Options[keyof Options]} */ defaultValue
) {
	if (value == null) return defaultValue;

	switch (typeof defaultValue) {
		case 'number': {
			const number = parseFloat(value);
			return isNaN(number) ? defaultValue : number;
		}
		case 'boolean':
			return value === 'true';
		case 'object':
			try {
				return JSON.parse(value);
			} catch {
				return defaultValue;
			}
		default:
			return value;
	}
}

// State
const sameList = (/** @type {string[]} */ a, /** @type {string[]} */ b) => a.length === b.length && a.every((url, index) => url === b[index]);

// The scanned tab, for filename templates
export const activePage = signal(/** @type {{ tabId: number | undefined, url: string, title: string }} */ ({ tabId: undefined, url: '', title: '' }));
/** Images found by scanning the page */
export const scannedImages = signal(/** @type {string[]} */ ([]));
export const linkedImages = signal(/** @type {string[]} */ ([]));

export const allImages = scannedImages;

/** @typedef {{ naturalWidth: number, naturalHeight: number, bytes: number }} ImageInfo */
// Each image is measured once with a detached `Image` and only its numbers are kept, so the browser can free the file
/** @type {Map<string, ImageInfo>} */
const imageInfo = new Map();
const maxConcurrentMeasurements = 6;
// Failed measurements wait for an explicit retry on the image card.
/** @type {Set<string>} */
const failedImages = new Set();
/** @type {Map<string, HTMLImageElement>} */
const loading = new Map();
/** @type {Set<string>} */
const waiting = new Set();
const imageInfoRevision = signal(0);
let imageInfoRefreshPending = false;
let imageInfoRefreshDelay = 50;

const imagesByUrl = computed(() => {
	imageInfoRevision.value;
	return new Map(imageInfo);
});

function measureNext() {
	if (document.hidden || window.frameElement?.hidden) return;
	while (loading.size < maxConcurrentMeasurements && waiting.size > 0) {
		const [url] = waiting;
		waiting.delete(url);
		const image = new Image();
		image.decoding = 'async';
		loading.set(url, image);
		image.onload = () => {
			loading.delete(url);
			imageLoaded(url, image);
			measureNext();
		};
		image.onerror = () => {
			loading.delete(url);
			if (!imageInfo.has(url)) {
				failedImages.add(url);
				imageErrored(url);
			}
			measureNext();
		};
		image.src = url;
	}
}

effect(() => {
	const urls = new Set(allImages.value);
	const previousSize = imageInfo.size;
	for (const url of imageInfo.keys()) if (!urls.has(url)) imageInfo.delete(url);
	// Invalidate the snapshot even if none of the new images loads successfully.
	if (imageInfo.size !== previousSize) imageInfoRevision.value = imageInfoRevision.peek() + 1;
	for (const url of failedImages) if (!urls.has(url)) failedImages.delete(url);
	for (const url of waiting) if (!urls.has(url)) waiting.delete(url);
	// Images that left the page free their place
	for (const [url, image] of loading) {
		if (urls.has(url)) continue;
		image.onload = image.onerror = null;
		image.removeAttribute('src');
		loading.delete(url);
	}

	for (const url of urls) {
		if (!imageInfo.has(url) && !loading.has(url) && !failedImages.has(url)) waiting.add(url);
	}
	measureNext();
});

export const imageLoaded = action((/** @type {string} */ url, /** @type {HTMLImageElement} */ image) => {
	if (!url) return;

	if (erroredImages.peek().includes(url)) {
		erroredImages.value = erroredImages.value.filter((image) => image !== url);
	}
	// A visible thumbnail can finish before its queued measurement or recover after a failure.
	if (imageInfo.has(url)) return;
	waiting.delete(url);
	failedImages.delete(url);
	imageInfo.set(url, {
		naturalWidth: image.naturalWidth,
		naturalHeight: image.naturalHeight,
		bytes: getImageResourceSize(image)?.bytes ?? 0,
	});

	if (!imageInfoRefreshPending) {
		imageInfoRefreshPending = true;
		setTimeout(() => {
			imageInfoRefreshPending = false;
			const started = performance.now();
			const before = matchingUrls.peek();
			imageInfoRevision.value++;
			keepSelectionVisible(before);
			// Thousands of images take longer to filter. Leave the panel time to respond.
			imageInfoRefreshDelay = Math.max(50, (performance.now() - started) * 9);
		}, imageInfoRefreshDelay);
	}
});

// Measuring can reveal a larger version of a selected image, or that it is only
// a tracking pixel. The selection must follow what the gallery shows.
function keepSelectionVisible(/** @type {Set<string>} */ before) {
	const selection = selectedImages.peek();
	if (selection.length === 0) return;
	const after = matchingUrls.peek();
	const left = (/** @type {string} */ url) => before.has(url) && !after.has(url);
	if (!selection.some(left)) return;
	const { replacements } = matching.peek();
	selectedImages.value = unique(selection.flatMap((url) => left(url) ? replacements.get(url) ?? [] : url));
}

export const erroredImages = signal(/** @type {string[]} */ ([]));
export const imageErrored = action((/** @type {string | undefined} */ url) => {
	if (!url) return;

	if (!erroredImages.peek().includes(url)) {
		// Keep errors in page order.
		const failed = new Set(erroredImages.peek()).add(url);
		erroredImages.value = allImages.peek().filter((image) => failed.has(image));
	}
});

// Tabs
export const tab = signal('matching');

// Share the compiled pattern between the input's validation and the gallery.
const urlPattern = computed(() => {
	let source = filterUrl.value.trim();
	if (filterUrlMode.value === 'wildcard') {
		// The search is not anchored, so outer asterisks only slow it down.
		source = source.replace(/^\*+|\*+$/g, '')
			.replace(/([.^$[\]\\(){}|+-])/g, '\\$1').replace(/\*+/g, '.*').replace(/\?/g, '.');
	}
	try {
		return new RegExp(source, 'i');
	} catch {
		return null;
	}
});

export const invalidRegex = computed(() => filterUrlMode.value === 'regex' && urlPattern.value === null);

// The payload of an embedded image is noise: any short word appears in it by chance.
const searchable = (/** @type {string} */ url) => url.startsWith('data:') ? url.slice(0, url.indexOf(',') + 1) : url;

const matching = computed(() => {
	let filtered = onlyImagesFromLinks.value
		? linkedImages.value
		: allImages.value;

	// The field keeps what you type; spaces at the ends never count
	const filterValue = filterUrl.value.trim();
	if (filterValue && filterUrlMode.value === 'normal') {
		const terms = filterValue.toLowerCase().split(/\s+/).filter((term) => term !== '-');
		filtered = filtered.filter((url) => {
			const lower = searchable(url).toLowerCase();
			return terms.every((term) => term.startsWith('-') ? !lower.includes(term.slice(1)) : lower.includes(term));
		});
	} else if (filterValue && (filterUrlMode.value === 'wildcard' || filterUrlMode.value === 'regex')) {
		const pattern = urlPattern.value;
		filtered = pattern ? filtered.filter((url) => pattern.test(searchable(url))) : [];
	}

	const minWidth = filterMinWidthEnabled.value ? filterMinWidth.value : 0;
	const maxWidth = filterMaxWidthEnabled.value ? filterMaxWidth.value : Infinity;
	const minHeight = filterMinHeightEnabled.value ? filterMinHeight.value : 0;
	const maxHeight = filterMaxHeightEnabled.value ? filterMaxHeight.value : Infinity;
	const shape = orientation.value;
	const clean = excludeNoise.value;
	if (clean || shape !== 'any' || minWidth > 0 || minHeight > 0 || maxWidth < Infinity || maxHeight < Infinity) {
		const images = imagesByUrl.value;
		filtered = filtered.filter((url) => {
			const image = images.get(url);
			const width = image?.naturalWidth ?? 0;
			const height = image?.naturalHeight ?? 0;
			if (clean && image && (
				(width > 0 && width < 48) || (height > 0 && height < 48) ||
				(image.bytes > 0 && image.bytes < 1024) ||
				(width > 0 && height > 0 && (width > 6 * height || height > 6 * width))
			)) return false;
			if (width < minWidth || width > maxWidth || height < minHeight || height > maxHeight) return false;
			if (shape === 'any') return true;
			if (!width || !height) return false;
			if (shape === 'landscape') return width > height;
			if (shape === 'portrait') return height > width;
			return width === height;
		});
	}

	if (hideErroredImages.value) {
		const errors = new Set(erroredImages.value);
		filtered = filtered.filter((url) => !errors.has(url));
	}
	if (onlyUniqueImages.value) return deduplicateImages(filtered, imagesByUrl.value);
	return { images: filtered, replacements: /** @type {Map<string, string>} */ (new Map()) };
});
export const matchingImages = computed(() => matching.value.images);

const matchingUrls = computed(() => new Set(matchingImages.value));
export const filteredOutImages = computed(() => {
	const matches = matchingUrls.value;
	return allImages.value.filter((url) => !matches.has(url));
});

export const displayedImages = computed(() => {
	// The selection is reviewed in download order, regardless of filters and sort.
	if (tab.value === 'selected') return selectedImages.value;
	const images = tab.value === 'filtered_out' ? filteredOutImages.value : matchingImages.value;
	if (sortBy.value !== 'resolution' && sortBy.value !== 'size') return images;

	// Images still loading score 0 and stay last, in page order
	const byUrl = imagesByUrl.value;
	const score = new Map(images.map((url) => {
		const image = byUrl.get(url);
		if (!image) return [url, 0];
		return [url, sortBy.value === 'size' ? image.bytes : image.naturalWidth * image.naturalHeight];
	}));
	return images.toSorted((a, b) => (score.get(b) ?? 0) - (score.get(a) ?? 0));
});

export const clearFilters = action(() => {
	tab.value = 'matching';
	filterUrl.value = '';
	filterUrlMode.value = defaults.filter_url_mode;
	orientation.value = 'any';
	filterMinWidthEnabled.value = false;
	filterMaxWidthEnabled.value = false;
	filterMinHeightEnabled.value = false;
	filterMaxHeightEnabled.value = false;
	excludeNoise.value = false;
	onlyUniqueImages.value = false;
	onlyImagesFromLinks.value = false;
	hideErroredImages.value = false;
});

// Selection
export const selectionSize = computed(() => {
	const info = imagesByUrl.value;
	let bytes = 0, unknown = 0;
	for (const url of selectedImages.value) {
		const size = info.get(url)?.bytes;
		if (size) bytes += size;
		else unknown++;
	}
	return { bytes, unknown };
});
export const selectedPositions = computed(() => new Map(selectedImages.value.map((url, index) => [url, index + 1])));
export const selectedMatchingImages = computed(() => {
	const matches = matchingUrls.value;
	return selectedImages.value.filter((url) => matches.has(url));
});
const filteredOutUrls = computed(() => new Set(filteredOutImages.value));
export const selectedFilteredOutImages = computed(() => {
	const hidden = filteredOutUrls.value;
	return selectedImages.value.filter((url) => hidden.has(url));
});

// Scanning
export const scriptError = signal('');
export const scanStatus = signal(/** @type {'scanning' | 'done' | 'unsupported'} */ ('scanning'));
const browserPageUrl = /^(about|chrome|chrome-extension|brave|edge|moz-extension|devtools|view-source):/;
let latestScan = 0;
let previousPage = '';
const maxLiveImages = 1000;
// The side panel and a floating window can scan the same tab. Each keeps its own observer.
const galleryId = crypto.randomUUID();
// Keep converted blobs only while their contents are retained by the gallery.
/** @type {Map<string, string>} */
let blobDataUrls = new Map();

export function pauseLiveScan() {
	// Invalidate pending tab lookups and frame reads when the gallery is hidden.
	if (document.hidden || window.frameElement?.hidden) latestScan++;
	const id = activePage.peek().tabId;
	if (id == null) return;
	void injectInAllFrames(id, {
		func: (/** @type {string} */ gallery) => {
			const scope = /** @type {{ __mediaDownloaderScans?: Map<string, { stop: () => void }> }} */ (globalThis);
			scope.__mediaDownloaderScans?.get(gallery)?.stop();
			scope.__mediaDownloaderScans?.delete(gallery);
		},
		args: [galleryId],
	}).catch(() => {});
}

export async function loadImagesFromActiveTab(
	/** @type {{ live?: boolean }} */ { live = false } = {}
) {
	if (document.hidden || window.frameElement?.hidden) return;
	// A live tick must not cancel a scan you started
	if (live && scanStatus.peek() === 'scanning') return;
	const done = mdTrace.time('images.scan', { live });
	const scanId = ++latestScan;
	if (!live) scanStatus.value = 'scanning';
	try {
		const [activeTab] = await chrome.tabs.query({ active: true, windowId: sourceWindowId });
		if (scanId !== latestScan || document.hidden || window.frameElement?.hidden || (live && !liveScan.peek())) return;
		const url = activeTab?.url ?? '';
		const current = activePage.peek();
		if (current.tabId !== activeTab?.id || current.url !== url || current.title !== (activeTab?.title ?? '')) {
			activePage.value = { tabId: activeTab?.id, url, title: activeTab?.title ?? '' };
		}
		if (activeTab?.id == null || browserPageUrl.test(url)) {
			previousPage = '';
			clearImages();
			scriptError.value = '';
			scanStatus.value = 'unsupported';
			done({ unsupported: true });
			return;
		}

		const tabId = activeTab.id;
		// Viewers such as `#slide-3` stay on the same page and keep the selection. `#/album/2` is another page.
		const page = `${tabId}:${url.replace(/#(?![!/]).*$/, '')}`;
		const pageIsNew = previousPage !== page;
		if (previousPage && pageIsNew) clearImages();
		previousPage = page;
		measureNext();

		const incremental = live && !pageIsNew && !scriptError.peek();
		const results = await injectInAllFrames(tabId, {
			func: findImages,
			args: [{
				gallery: galleryId,
				onlyIfChanged: incremental,
				watch: liveScan.peek() && !document.hidden && !window.frameElement?.hidden,
				includeLoadedResources: includeLoadedResources.peek(),
				includeCanvas: includeCanvas.peek() && !live,
			}],
		});
		if (scanId !== latestScan || (incremental && results.every(frame => frame.result === null))) return;

		// Publish conversions only if this scan is still current when all frames finish.
		const currentBlobs = new Map();
		const messages = await Promise.all(results.map((message) => withBlobUrlsRead(tabId, message, currentBlobs, scanId)));
		if (scanId !== latestScan) return;

		batch(() => {
			const onPage = messages.flatMap((message) => message.result?.allImages ?? []);
			// Live scans keep images that left the page, so lazy galleries and carousels only grow, up to a cap.
			// A full scan of the same page still keeps the ones you chose.
			let found = unique(incremental ? [...scannedImages.peek(), ...onPage]
				: pageIsNew ? onPage : [...onPage, ...selectedImages.peek()]);
			if (found.length > maxLiveImages) {
				const keep = new Set([...onPage, ...selectedImages.peek()]);
				const oldest = new Set(found.filter((url) => !keep.has(url)).slice(0, found.length - maxLiveImages));
				found = found.filter((url) => !oldest.has(url));
			}
			const foundSet = new Set(found);
			// Keep at most one old blob URL per retained image and prefer its on-page URLs.
			const cached = new Set(currentBlobs.values());
			for (const [blob, dataUrl] of blobDataUrls) {
				if (!foundSet.has(dataUrl) || cached.has(dataUrl)) continue;
				currentBlobs.set(blob, dataUrl);
				cached.add(dataUrl);
			}
			blobDataUrls = currentBlobs;
			const linked = unique([...(incremental ? linkedImages.peek() : []), ...messages.flatMap((message) => message.result?.linkedImages ?? [])]).filter((url) => foundSet.has(url));
			if (incremental && sameList(found, scannedImages.peek()) && sameList(linked, linkedImages.peek())) return;
			scannedImages.value = found;
			linkedImages.value = linked;
			const previousErrors = new Set(erroredImages.peek());
			const previousSelection = selectedImages.peek();
			erroredImages.value = found.filter((image) => previousErrors.has(image));
			// File numbering follows the user's selection order, independent of page order.
			const selection = previousSelection.filter((url) => foundSet.has(url));
			if (selection.length !== previousSelection.length) selectedImages.value = selection;
		});
		scriptError.value = '';
		scanStatus.value = 'done';
		done({ frames: results.length, count: scannedImages.peek().length, errors: erroredImages.peek().length });
	} catch (error) {
		if (scanId !== latestScan) return;
		done({}, error);
		if (live && scannedImages.peek().length) {
			// A tick can fail while the page navigates; keep what is shown and try again on the next one
			console.warn('Live scan failed:', error);
			return;
		}
		clearImages();
		const message = error instanceof Error ? error.message : String(error);
		if (/^Cannot access a (?:chrome|edge|about):/i.test(message)) {
			scriptError.value = '';
			scanStatus.value = 'unsupported';
		} else {
			scriptError.value = message;
			scanStatus.value = 'done';
		}
	}
}

/** @type {<Args extends any[], Result>(tabId: number, script: { func: (...args: Args) => Result, args?: Args }) => Promise<chrome.scripting.InjectionResult<Awaited<Result>>[]>} */
const injectInAllFrames = (tabId, script) =>
	chrome.scripting
		.executeScript({ ...script, target: { tabId, allFrames: true } })
		// Chromium can reject the entire injection when a cross-origin frame is inaccessible.
		.catch(() => chrome.scripting.executeScript({ ...script, target: { tabId } }));

function clearImages() {
	blobDataUrls.clear();
	batch(() => {
		if (tab.peek() === 'selected') tab.value = 'matching';
		// A new empty list would redraw an unsupported page on every tick.
		for (const list of [scannedImages, linkedImages, erroredImages, selectedImages]) {
			if (list.peek().length > 0) list.value = [];
		}
	});
}

/**
 * Page-owned blob URLs must be read in the frame that created them.
 * @template {{ frameId: number, result?: Awaited<ReturnType<typeof findImages>> }} Message
 */
async function withBlobUrlsRead(
	/** @type {number} */ tabId,
	/** @type {Message} */ message,
	/** @type {Map<string, string>} */ currentBlobs,
	/** @type {number} */ scanId
) {
	const { result } = message;
	if (!result) return message;

	const blobUrls = unique([...result.allImages, ...result.linkedImages].filter((url) => url.startsWith('blob:')));
	if (blobUrls.length === 0) return message;

	const unread = [];
	for (const url of blobUrls) {
		const cached = blobDataUrls.get(url);
		if (cached) currentBlobs.set(url, cached);
		else unread.push(url);
	}
	// Small batches keep a page full of large blobs from being held in memory at once.
	for (let start = 0; start < unread.length && scanId === latestScan; start += 8) {
		const urls = unread.slice(start, start + 8);
		const [injection] = await chrome.scripting
			.executeScript({
				target: { tabId, frameIds: [message.frameId] },
				world: 'MAIN',
				func: readBlobUrls,
				args: [urls],
			})
			.catch(() => []);
		const dataUrls = Array.isArray(injection?.result) ? injection.result : [];
		urls.forEach((url, index) => {
			const dataUrl = dataUrls[index];
			if (typeof dataUrl === 'string' && /^data:image\//i.test(dataUrl)) currentBlobs.set(url, dataUrl);
		});
	}
	const read = (/** @type {string} */ url) => currentBlobs.get(url) ?? url;

	return {
		...message,
		result: { ...result, allImages: result.allImages.map(read), linkedImages: result.linkedImages.map(read) },
	};
}

/** @type {Parameters<typeof chrome.tabs.onUpdated.addListener>[0]} */
export const reloadImagesWhenPageLoads = (_tabId, changeInfo, tab) => {
	if (tab.active && tab.windowId === sourceWindowId && (changeInfo.url || changeInfo.status === 'complete')) {
		void loadImagesFromActiveTab();
	}
};
