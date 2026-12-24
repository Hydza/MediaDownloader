// @ts-check
import { language, useSignal } from '../html.js';
import { extensionFor } from '../lib/naming.js';

/**
 * @typedef {Object} ImageSize
 * @property {number} bytes
 * @property {string} formatted
 */

/**
 * @typedef {Object} ImageStatsData
 * @property {number} width
 * @property {number} height
 * @property {ImageSize | null} size
 * @property {string} extension
 * @property {'idle' | 'loaded' | 'error'} status
 */

/** @type {ImageStatsData} */
const empty = { width: 0, height: 0, size: null, extension: '', status: 'idle' };
/** @type {Map<string, ImageStatsData>} */
const cache = new Map();
const MAX_CACHE_SIZE = 500;

export function useImageStats(/** @type {string} */ imageUrl) {
	const data = useSignal(cache.get(imageUrl) ?? empty);

	function onLoad(/** @type {Event} */ e) {
		const img = /** @type {HTMLImageElement} */ (e.currentTarget);
		const url = img.currentSrc || img.src;
		const extension = cache.get(url)?.extension || extensionFor(url) || formatFromQuery(url);
		/** @type {ImageStatsData} */
		const loaded = {
			width: img.naturalWidth,
			height: img.naturalHeight,
			size: getImageResourceSize(img),
			extension,
			status: 'loaded',
		};

		// Embedded URLs hold the entire image. Don't retain them after a scan.
		if (!url.startsWith('data:')) {
			if (!cache.has(url) && cache.size >= MAX_CACHE_SIZE) {
				const oldest = cache.keys().next().value;
				if (oldest !== undefined) cache.delete(oldest);
			}
			cache.set(url, loaded);
		}
		data.value = loaded;

		if (!extension) {
			fetchImageExtension(url).then((type) => {
				if (!type || data.value !== loaded) return;
				data.value = { ...loaded, extension: type };
				// A late response must not put an evicted entry back in the cache.
				if (cache.get(url) === loaded) cache.set(url, data.value);
			});
		}
	}

	return {
		data,
		onLoad,
		onError() {
			data.value = { ...empty, status: 'error' };
		},
		reset() {
			cache.delete(imageUrl);
			data.value = empty;
		},
	};
}

// A CDN's format hint is useful for display, but the download name relies on the file or MIME type.
function formatFromQuery(/** @type {string} */ url) {
	if (!url.includes('?') || url.startsWith('data:') || url.startsWith('blob:')) return '';
	const params = new URLSearchParams(url.slice(url.indexOf('?') + 1).split('#')[0]);
	for (const key of ['format', 'type', 'output', 'ext', 'fmt']) {
		const value = params.get(key);
		if (value && /^[a-zA-Z0-9]{2,8}$/.test(value)) return value.toLowerCase();
	}
	return '';
}

async function fetchImageExtension(/** @type {string} */ url) {
	try {
		const response = await fetch(url, url.startsWith('blob:') ? {} : { method: 'HEAD', cache: 'force-cache' });
		return response.ok ? extensionFor(url, response.headers.get('content-type') ?? '') : '';
	} catch {
		// Cross-origin requests can be blocked.
		return '';
	}
}

// The default buffer holds 250 entries, so later images would report no size.
performance.setResourceTimingBufferSize(10000);
// Sizes are copied as each image loads. Without this, images past the limit would report none.
performance.addEventListener('resourcetimingbufferfull', () => performance.clearResourceTimings());

/** @returns {ImageSize | null} */
export function getImageResourceSize(/** @type {HTMLImageElement} */ img) {
	const url = img.src;
	if (!url) return null;

	if (url.startsWith('data:')) {
		const comma = url.indexOf(',');
		if (comma === -1) return null;
		const payload = url.slice(comma + 1);
		try {
			const bytes = /;\s*base64\s*$/i.test(url.slice(0, comma))
				? Math.floor((payload.includes('%') ? decodeURIComponent(payload) : payload).replace(/=+$/, '').length * 3 / 4)
				: new TextEncoder().encode(payload.replace(/%[a-f\d]{2}/gi, 'x')).length;
			return { bytes, formatted: formatFileSize(bytes) };
		} catch {
			return null;
		}
	}

	const entries = /** @type {PerformanceResourceTiming[]} */ (performance.getEntriesByName(url, 'resource'));
	const entry = entries.findLast((entry) => entry.initiatorType === 'img' && (entry.encodedBodySize || entry.decodedBodySize));
	const bytes = entry?.encodedBodySize || entry?.decodedBodySize;
	return bytes ? { bytes, formatted: formatFileSize(bytes) } : null;
}

/** @returns {string} */
function formatFileSize(/** @type {number} */ bytes) {
	if (bytes === 0 || bytes == null || isNaN(bytes)) return '';

	const units = ['KB', 'MB', 'GB'];
	const i = Math.max(0, Math.floor(Math.log(bytes) / Math.log(1024)) - 1);
	const size = (bytes / Math.pow(1024, i + 1)).toLocaleString(language, { maximumFractionDigits: 1, useGrouping: false });
	return size + units[i];
}
