// @ts-check
import { unique } from '../utils.js';

const priorities = ['png', 'jpg', 'jpeg', 'bmp', 'webp', 'avif'];

/** Returns the best version of each image and, for every other version, the one that replaces it. */
export function deduplicateImages(
	/** @type {string[]} */ urls,
	/** @type {ReadonlyMap<string, { naturalWidth: number, naturalHeight: number }>} */ imagesByUrl
) {
	const keysByUrl = new Map(urls.map((url) => [url, getNormalizedBaseKey(url)]));
	const keys = new Set(keysByUrl.values());

	const groups = new Map();
	for (const url of urls) {
		const key = removeWidthSuffix(/** @type {string} */ (keysByUrl.get(url)), keys);
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key).push(url);
	}

	const images = [];
	const replacements = /** @type {Map<string, string>} */ (new Map());
	for (const groupUrls of groups.values()) {
		// Most images have a single version. Skip parsing it, data URLs above all.
		const best = groupUrls.length === 1 ? groupUrls[0] : pickBestImageUrl(groupUrls, imagesByUrl);
		if (!best) continue;
		images.push(best);
		for (const url of groupUrls) if (url !== best) replacements.set(url, best);
	}
	return { images, replacements };
}

// A bare `-<3-4 digits>` suffix (`banner-1920`; `slide-2` is a counter) is a width only when the unsuffixed image
// is on the page too; otherwise it is likely part of the name (`report-2026`).
function removeWidthSuffix(/** @type {string} */ key, /** @type {Set<string>} */ keys) {
	if (key.startsWith('data:')) return key;
	const query = key.indexOf('?');
	const path = query === -1 ? key : key.slice(0, query);
	const unsuffixedKey = path.replace(/-\d{3,4}$/, '') + (query === -1 ? '' : key.slice(query));
	return keys.has(unsuffixedKey) ? unsuffixedKey : key;
}

// Common country suffixes like .co.uk and .com.au, so sites under them aren't treated as one domain.
const secondLevelLabels = ['co', 'com', 'net', 'org', 'gov', 'ac', 'edu', 'ne', 'or'];

function hasTwoPartSuffix(/** @type {string[]} */ hostnameParts) {
	const [secondLevel, topLevel] = hostnameParts.slice(-2);
	return hostnameParts.length > 2 && topLevel.length === 2 && secondLevelLabels.includes(secondLevel);
}

// Not `name`: X/Twitter uses `?name=small|large|orig` for sizes of one image
const identifyingParams = ['id', 'file', 'key', 'img', 'image'];
// On endpoints such as `timthumb.php` or `/images?q=…` the query names the image. Only these change its version.
const variantParams = /^(?:w|h|s|sz|dpr|width|height|size|name|format|fm|fmt|ext|output|quality|auto|fit|crop|resize|v|ver|t|ts|sig|signature|expires)$/i;

/** @returns {string} */
function getNormalizedBaseKey(/** @type {string} */ url) {
	if (url.startsWith('data:')) return url;

	try {
		const parsed = new URL(url);

		const parts = parsed.pathname.split('.');
		const nameWithoutExtension =
			parts.length > 1 && priorities.includes(/** @type {string} */ (parts.at(-1)).toLowerCase())
				? parts.slice(0, -1).join('.')
				: parsed.pathname;

		// Get base name without resolution suffixes
		const basename = nameWithoutExtension.replace(
			/(?:[-_](?:\d{2,4}x\d{2,4}|\d{2,4}w)|@\d+x|@._V1_(FMjpg_UY\d+_?)?)$/i,
			''
		);

		// Extract identifier: look for hash-like pattern at end (e.g., 7qulxnmlw8sg1 from longer names).
		// Shorter names like photo01 recur across folders for different images.
		const identifierMatch = basename.match(/((?=[a-zA-Z0-9]*\d)(?=[a-zA-Z0-9]*[a-zA-Z])[a-zA-Z0-9]{10,})$/);
		// Camera and page counters (IMG20240115, image00001) are not hashes either.
		const identifier = identifierMatch && !/^[a-z]+\d+$/i.test(identifierMatch[1]) ? identifierMatch[1] : basename;

		// Extract special query params
		const urlParamKeys = ['url', 'domain'];
		for (const key of urlParamKeys) {
			const value = parsed.searchParams.get(key);
			if (value) {
				const decodedUrl = decodeURIComponent(value);

				if (decodedUrl.startsWith('http:') || decodedUrl.startsWith('https:')) {
					const ampIndex = decodedUrl.indexOf('&');
					return ampIndex !== -1
						? getNormalizedBaseKey(decodedUrl.slice(0, ampIndex) + '?' + decodedUrl.slice(ampIndex + 1))
						: getNormalizedBaseKey(decodedUrl);
				}

				if (decodedUrl.startsWith('/')) {
					const ampIndex = decodedUrl.indexOf('&');
					if (ampIndex !== -1) {
						return getNormalizedBaseKey(
							parsed.origin + decodedUrl.slice(0, ampIndex) + '?' + decodedUrl.slice(ampIndex + 1)
						);
					}
					return getNormalizedBaseKey(parsed.origin + decodedUrl);
				}

				// Attempt to add a protocol and parse the value
				try {
					return new URL(`https://${value}`).href;
				} catch (error) {
					// ignore
				}
			}
		}

		// Normalize subdomain: use hostname without subdomain for deduplication
		const hostnameParts = parsed.hostname.split('.');
		const domainPartCount = hasTwoPartSuffix(hostnameParts) ? 3 : 2;
		const domain = hostnameParts.slice(-domainPartCount).join('.');

		// Use filename for cross-subdomain matching, full path otherwise
		const normalizedPath = identifier || basename;

		// Query params that identify the file (`?id=file_A`) keep otherwise equal paths apart.
		const staticFile = nameWithoutExtension !== parsed.pathname;
		const identity = new URLSearchParams();
		for (const [name, value] of parsed.searchParams) {
			const identifies = staticFile ? identifyingParams.includes(name)
				: !variantParams.test(name) && !(name === 'q' && /^\d+$/.test(value));
			if (identifies) identity.append(name, value);
		}
		identity.sort();

		return domain + normalizedPath + (identity.size ? `?${identity}` : '');
	} catch {
		return url;
	}
}

function pickBestImageUrl(
	/** @type {string[]} */ urlStrings,
	/** @type {ReadonlyMap<string, { naturalWidth: number, naturalHeight: number }>} */ imagesByUrl
) {
	const uniqueUrlStrings = unique(urlStrings);

	const realUrls = /** @type {URL[]} */ ([]);
	for (const urlString of uniqueUrlStrings) {
		try {
			realUrls.push(new URL(urlString));
		} catch {
			// skip invalid URLs
		}
	}

	if (realUrls.length === 0) return undefined;

	const getResolution = (/** @type {URL} */ url) => {
		const img = imagesByUrl.get(url.href);
		return img ? { width: img.naturalWidth, height: img.naturalHeight } : { width: 0, height: 0 };
	};

	const bestResolutionUrls = realUrls.slice(1).reduce(
		(/** @type {URL[]} */ bestUrls, /** @type {URL} */ currentUrl) => {
			const bestResolution = getResolution(bestUrls[0]);
			const currentResolution = getResolution(currentUrl);

			if (currentResolution.width > bestResolution.width && currentResolution.height > bestResolution.height) {
				return [currentUrl];
			}

			if (currentResolution.width === bestResolution.width && currentResolution.height === bestResolution.height) {
				return [...bestUrls, currentUrl];
			}

			return bestUrls;
		},
		[realUrls[0]]
	);

	const bestResolutionUrl = bestResolutionUrls.reduce((/** @type {URL} */ bestUrl, /** @type {URL} */ currentUrl) => {
		const bestPriority = priorities.indexOf(getExtension(bestUrl));
		const currentPriority = priorities.indexOf(getExtension(currentUrl));

		if (currentPriority < 0) return bestUrl;
		if (bestPriority < 0) return currentUrl;
		return currentPriority < bestPriority ? currentUrl : bestUrl;
	}, bestResolutionUrls[0]);

	return bestResolutionUrl.href;
}

function getExtension(/** @type {URL} */ url) {
	return /** @type {string} */ (url.pathname.split('.').at(-1)).toLowerCase();
}
