// @ts-check
// Executed via `chrome.scripting.executeScript` - cannot have imports!

export function findImages(
	/** @type {{ onlyIfChanged?: boolean; watch?: boolean; includeLoadedResources?: boolean; includeCanvas?: boolean }} */ {
		onlyIfChanged = false, watch = false, includeLoadedResources = false, includeCanvas = false,
	} = {}
) {
	// One observer per frame. A mutation invalidates the snapshot and releases
	// the observer, even if the gallery has since closed.
	const scope = /** @type {typeof globalThis & { __mediaDownloaderDomChanges?: { stop: () => void, url: string, resources: number } }} */ (globalThis);
	const previous = scope.__mediaDownloaderDomChanges;
	if (onlyIfChanged && document.hidden) {
		previous?.stop();
		return null;
	}
	const resources = includeLoadedResources ? performance.getEntriesByType('resource') : [];
	const lastResource = resources.at(-1)?.startTime ?? -1;
	if (onlyIfChanged && previous?.url === location.href && previous.resources === lastResource) return null;
	previous?.stop();
	delete scope.__mediaDownloaderDomChanges;

	const imageUrlRegex = /\.(?:bmp|gif|ico|jfif|jpe?g|png|svg|tiff?|webp|avif)$/i;
	// Image CDNs often serve extensionless paths and name the format in the query
	const imageQueryRegex = /[?&](?:format|fm|ext|output)=(?:bmp|gif|jfif|jpe?g|png|tiff?|webp|avif)(?:&|$)/i;
	/** Attributes where lazy-loading scripts keep the real image until it scrolls into view */
	const lazySrcAttributes = ['data-src', 'data-lazy-src', 'data-original', 'data-lazy', 'data-original-src', 'data-hi-res-src', 'data-full-src', 'data-large-src', 'data-zoom-image', 'data-large_image'];
	const lazySrcsetAttributes = ['data-srcset', 'data-lazy-srcset'];
	const lazyBackgroundAttributes = ['data-bg', 'data-background', 'data-background-image', 'data-bg-src', 'data-bg-image'];
	/** CSS properties that can draw an image */
	const imageStyleProperties = /** @type {const} */ (['backgroundImage', 'content', 'borderImageSource', 'listStyleImage']);

	/** Open shadow roots, and closed ones where the extension can reach them (Chrome's `chrome.dom`, Firefox's `openOrClosedShadowRoot`) */
	function shadowRootOf(/** @type {Element} */ element) {
		if (element.shadowRoot) return element.shadowRoot;
		try {
			const scope = /** @type {any} */ (globalThis);
			return scope.chrome?.dom?.openOrClosedShadowRoot?.(element) ?? /** @type {any} */ (element).openOrClosedShadowRoot ?? null;
		} catch {
			return null; // Not an HTML element
		}
	}

	// Discover shadow trees and image sources in the same traversal.
	function collectImages() {
		/** @type {(Document | ShadowRoot)[]} */
		const roots = [document];
		const images = /** @type {Set<string>} */ (new Set());
		for (const root of roots) {
			for (const element of root.querySelectorAll('*')) {
				const shadow = shadowRootOf(element);
				if (shadow) roots.push(shadow);
				for (const source of extractImageUrlsFromElement(element)) {
					const url = resolveImageUrl(source);
					if (url) images.add(url);
				}
			}
		}
		return { roots, images };
	}

	/** Whether a resolved URL names an image by its extension or its query */
	function looksLikeImage(/** @type {string} */ href) {
		if (/^data:image\//i.test(href)) return true;
		try {
			const { pathname, search } = new URL(href);
			return imageUrlRegex.test(pathname) || imageQueryRegex.test(search);
		} catch {
			return false;
		}
	}

	/** The image a link points to, if it points to one */
	function linkedImageOf(/** @type {Element} */ link) {
		// SVG links keep their target in an attribute, not in a string `href` property
		const href = link.getAttribute('href') || link.getAttribute('xlink:href');
		const url = href && resolveImageUrl(href);
		return url && looksLikeImage(url) ? url : undefined;
	}

	/** Images that links point to, in page order; not the icons or backgrounds drawn on the links */
	function extractLinkedImages(/** @type {(Document | ShadowRoot)[]} */ roots) {
		const images = /** @type {Set<string>} */ (new Set());
		for (const root of roots) {
			for (const link of root.querySelectorAll('a')) {
				const url = linkedImageOf(link);
				if (url) images.add(url);
			}
		}
		return [...images];
	}

	/** @returns {string[]} */
	function extractImageUrlsFromElement(/** @type {Element} */ element) {
		const tag = element.tagName.toLowerCase();
		const attribute = (/** @type {string} */ name) => element.getAttribute(name);
		/** @type {string[]} */
		const urls = [];

		// Lazy sources on <video> and <audio> point to media files. Only <picture> supplies images.
		if (tag === 'source' && element.parentElement?.localName !== 'picture') return urls;

		if (tag === 'img' || tag === 'source' || (tag === 'input' && attribute('type')?.toLowerCase() === 'image')) {
			if (tag !== 'source') {
				const src = /** @type {HTMLImageElement} */ (element).src;
				if (src) urls.push(src);
			}
			for (const name of lazySrcAttributes) {
				const value = attribute(name);
				if (value) urls.push(value);
			}
			for (const name of ['srcset', ...lazySrcsetAttributes]) {
				const value = attribute(name);
				if (value) urls.push(...extractSrcsetURLs(value));
			}
		} else if (tag === 'image' || tag === 'use') {
			const href = attribute('href') || attribute('xlink:href');
			// `<use href="icons.svg#name">` draws one icon of a sprite sheet; the sheet is not an image anyone wants
			if (href && (tag === 'image' || !href.includes('#'))) urls.push(href);
		} else {
			const linked = tag === 'a' ? linkedImageOf(element) : undefined;
			if (linked) urls.push(linked);
			for (const candidate of lazySrcAttributes.map(attribute)) {
				const url = candidate && resolveImageUrl(candidate);
				if (url && looksLikeImage(url)) urls.push(url);
			}
		}

		for (const name of lazyBackgroundAttributes) {
			const value = attribute(name)?.trim();
			if (value) urls.push(...(/^[\w-]+\(/.test(value) ? extractURLsFromStyle(value) : [value]));
		}

		const style = getComputedStyle(element);
		for (const property of imageStyleProperties) urls.push(...extractURLsFromStyle(style[property] ?? ''));
		for (const pseudo of ['::before', '::after']) {
			const pseudoStyle = getComputedStyle(element, pseudo);
			// No content means the pseudo-element is not drawn at all
			if (pseudoStyle.content === 'none' || pseudoStyle.content === 'normal') continue;
			for (const property of imageStyleProperties) urls.push(...extractURLsFromStyle(pseudoStyle[property] ?? ''));
		}

		return urls;
	}

	function extractSrcsetURLs(/** @type {string} */ srcset) {
		// Follows the HTML spec: a URL is a run of non-whitespace, so commas inside it
		// (Cloudinary `w_300,h_200`) stay; trailing commas end the candidate.
		const urls = [];
		let remaining = srcset.replace(/^[,\s]+/, '');
		while (remaining) {
			const url = /^\S+/.exec(remaining)?.[0];
			if (!url) break;
			urls.push(url.replace(/,+$/, ''));
			remaining = remaining.slice(url.length);
			if (!url.endsWith(',')) {
				const separator = remaining.indexOf(',');
				if (separator === -1) break;
				remaining = remaining.slice(separator + 1);
			}
			remaining = remaining.replace(/^[,\s]+/, '');
		}
		return urls;
	}

	function extractURLsFromStyle(/** @type {string} */ style) {
		if (!style.includes('url(')) return [];
		const urls = [];
		const urlRegex = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi;
		let match;
		while ((match = urlRegex.exec(style)) !== null) {
			urls.push(match[1] ?? match[2] ?? match[3]);
		}
		return urls;
	}

	function resolveImageUrl(/** @type {string} */ url) {
		const candidate = url.trim();
		if (!candidate || candidate.startsWith('#')) return;
		try {
			const url = new URL(candidate, document.baseURI);
			// The fragment does not change the image (but `#` can be part of a data URL's SVG)
			if (url.protocol !== 'data:') url.hash = '';
			if (/^(https?:|file:|blob:|data:image\/)/i.test(url.href)) return url.href;
		} catch {
			// Skip malformed URLs.
		}
	}

	/** Share images (`og:image`…) and video posters, which are not drawn as images */
	function extractPageImages(/** @type {(Document | ShadowRoot)[]} */ roots) {
		const urls = [];
		for (const root of roots) {
			for (const element of root.querySelectorAll(
				'meta[property="og:image"], meta[property="og:image:url"], meta[property="og:image:secure_url"], meta[name="twitter:image"], meta[name="twitter:image:src"], link[rel~="image_src"], video[poster]'
			)) {
				const value = element.getAttribute('content') ?? element.getAttribute('href') ?? element.getAttribute('poster');
				const url = value && resolveImageUrl(value);
				if (url) urls.push(url);
			}
		}
		return urls;
	}

	/** Images the page downloaded, including ones no longer in the DOM (removed slides, preloads, CSS) */
	function extractLoadedResources() {
		const urls = [];
		for (const entry of /** @type {PerformanceResourceTiming[]} */ (resources)) {
			let isImage = entry.initiatorType === 'img' || entry.initiatorType === 'image';
			if (!isImage && ['css', 'link', 'other', 'fetch', 'xmlhttprequest', 'beacon'].includes(entry.initiatorType)) {
				isImage = looksLikeImage(entry.name);
			}
			const url = isImage && resolveImageUrl(entry.name);
			if (url) urls.push(url);
		}
		return urls;
	}

	/** Snapshots of drawn canvases; tainted (cross-origin) canvases throw and are skipped */
	function extractCanvases(/** @type {(Document | ShadowRoot)[]} */ roots) {
		const urls = [];
		for (const root of roots) {
			for (const canvas of root.querySelectorAll('canvas')) {
				if (canvas.width < 32 || canvas.height < 32) continue;
				try {
					const url = canvas.toDataURL('image/png');
					if (url.startsWith('data:image/png')) urls.push(url);
				} catch {
					// Tainted by cross-origin content.
				}
			}
		}
		return urls;
	}

	const { roots, images } = collectImages();
	if (watch && !document.hidden) {
		const stop = () => {
			observer.disconnect();
			document.removeEventListener('visibilitychange', stop);
			if (scope.__mediaDownloaderDomChanges?.stop === stop) delete scope.__mediaDownloaderDomChanges;
		};
		const observer = new MutationObserver(stop);
		document.addEventListener('visibilitychange', stop);
		scope.__mediaDownloaderDomChanges = { stop, url: location.href, resources: lastResource };
		const attributeFilter = [
			'src', 'srcset', 'href', 'style', 'class', 'id', 'type', 'poster', 'content', 'property', 'name', 'rel',
			...lazySrcAttributes, ...lazySrcsetAttributes, ...lazyBackgroundAttributes,
		];
		for (const root of roots) observer.observe(root, { childList: true, subtree: true, attributeFilter });
	}
	for (const url of extractPageImages(roots)) images.add(url);
	if (includeLoadedResources) for (const url of extractLoadedResources()) images.add(url);
	if (includeCanvas) for (const url of extractCanvases(roots)) images.add(url);
	return { allImages: [...images], linkedImages: extractLinkedImages(roots) };
}
