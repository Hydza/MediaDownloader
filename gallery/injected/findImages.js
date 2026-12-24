// @ts-check
// Executed via `chrome.scripting.executeScript` - cannot have imports!

export async function findImages(
	/** @type {{ gallery?: string; onlyIfChanged?: boolean; watch?: boolean; includeLoadedResources?: boolean; includeCanvas?: boolean }} */ {
		gallery = '', onlyIfChanged = false, watch = false, includeLoadedResources = false, includeCanvas = false,
	} = {}
) {
	const imageUrlRegex = /\.(?:bmp|gif|ico|jfif|jpe?g|png|svg|tiff?|webp|avif)$/i;
	// Image CDNs often serve extensionless paths and name the format in the query
	const imageQueryRegex = /[?&](?:format|fm|ext|output)=(?:bmp|gif|jfif|jpe?g|png|tiff?|webp|avif)(?:&|$)/i;
	/** Attributes where lazy-loading scripts keep the real image until it scrolls into view */
	const lazySrcAttributes = ['data-src', 'data-lazy-src', 'data-original', 'data-lazy', 'data-original-src', 'data-hi-res-src', 'data-full-src', 'data-large-src', 'data-zoom-image', 'data-large_image'];
	const lazySrcsetAttributes = ['data-srcset', 'data-lazy-srcset'];
	const lazyBackgroundAttributes = ['data-bg', 'data-background', 'data-background-image', 'data-bg-src', 'data-bg-image'];
	/** CSS properties that can draw an image */
	const imageStyleProperties = /** @type {const} */ (['backgroundImage', 'content', 'borderImageSource', 'listStyleImage']);
	/** Elements the page never draws */
	const hiddenTags = new Set(['head', 'title', 'base', 'meta', 'link', 'script', 'style', 'template', 'noscript', 'source', 'track', 'param']);
	const svgNamespace = 'http://www.w3.org/2000/svg';

	// One observer per gallery and frame. A mutation invalidates the snapshot and
	// releases the observer, even if the gallery has since closed.
	const scope = /** @type {typeof globalThis & { __mediaDownloaderScans?: Map<string, { watching: boolean, stop: () => void, url: string, resources: string, next: number }> }} */ (globalThis);
	const scans = scope.__mediaDownloaderScans ??= new Map();
	const previous = scans.get(gallery);
	if (onlyIfChanged && document.hidden) {
		previous?.stop();
		return null;
	}
	const resources = includeLoadedResources
		? /** @type {PerformanceResourceTiming[]} */ (performance.getEntriesByType('resource')).filter(isImageResource) : [];
	// An older request can finish after a newer one, so the last start time alone is not enough.
	const resourceMark = `${resources.length}:${resources.at(-1)?.startTime}`;
	if (onlyIfChanged && previous?.url === location.href) {
		if (previous.watching && previous.resources === resourceMark) return null;
		// Heavy pages mutate constantly. Spend at most a fifth of their time looking.
		if (performance.now() < previous.next) return null;
	}
	previous?.stop();

	// Watch before reading: a change during a pause must also invalidate the snapshot.
	const scan = { watching: watch && !document.hidden, stop: () => {}, url: location.href, resources: resourceMark, next: 0 };
	scans.set(gallery, scan);
	const observer = new MutationObserver(() => scan.stop());
	scan.stop = () => {
		scan.watching = false;
		observer.disconnect();
		document.removeEventListener('visibilitychange', scan.stop);
	};
	if (scan.watching) document.addEventListener('visibilitychange', scan.stop);
	const attributeFilter = [
		'src', 'srcset', 'href', 'style', 'class', 'id', 'type', 'poster', 'content', 'property', 'name', 'rel',
		...lazySrcAttributes, ...lazySrcsetAttributes, ...lazyBackgroundAttributes,
	];

	// Hand the page back every few milliseconds, so a long document does not freeze.
	// Once the page is leaving, finish at once: its tasks may never run again.
	let leaving = false;
	let resume = () => {};
	let busy = 0;
	let waited = 0;
	let sliceStart = performance.now();
	const leave = () => {
		leaving = true;
		resume();
	};
	window.addEventListener('pagehide', leave);
	async function yieldToPage() {
		const paused = performance.now();
		busy += paused - sliceStart;
		if (!leaving) await new Promise((/** @type {(value?: unknown) => void} */ resolve) => {
			resume = resolve;
			// Take turns with the page. If it is busy, go ahead of its queue: each pause would cost one of its long tasks.
			void scheduler.postTask(resolve, { priority: waited > 50 ? 'user-blocking' : 'user-visible' });
		});
		sliceStart = performance.now();
		waited = Math.max(waited, sliceStart - paused);
	}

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
	async function collectImages() {
		/** @type {(Document | ShadowRoot)[]} */
		const roots = [document];
		const images = /** @type {Set<string>} */ (new Set());
		// Images that links point to, in page order; not the icons or backgrounds drawn on the links
		const linkedImages = /** @type {Set<string>} */ (new Set());
		let visited = 0;
		for (const root of roots) {
			if (scan.watching) observer.observe(root, { childList: true, subtree: true, attributeFilter });
			for (const element of root.querySelectorAll('*')) {
				if (++visited % 32 === 0 && performance.now() - sliceStart > 10) await yieldToPage();
				const shadow = shadowRootOf(element);
				if (shadow) roots.push(shadow);
				const linked = element.localName === 'a' && linkedImageOf(element);
				if (linked) {
					images.add(linked);
					linkedImages.add(linked);
				}
				for (const source of extractImageUrlsFromElement(element)) {
					const url = resolveImageUrl(source);
					if (url) images.add(url);
				}
			}
		}
		return { roots, images, linkedImages };
	}

	/** Whether a resolved URL names an image by its extension or its query */
	function looksLikeImage(/** @type {string} */ href) {
		if (/^data:image\//i.test(href)) return true;
		try {
			const { pathname, search } = new URL(href);
			// On a wiki, `/wiki/File:Cat.jpg` is the page about the image.
			return (imageUrlRegex.test(pathname) && !/\/wiki\/[^/]+:[^/]+$/.test(pathname)) || imageQueryRegex.test(search);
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

	/** @returns {string[]} */
	function extractImageUrlsFromElement(/** @type {Element} */ element) {
		const tag = element.tagName.toLowerCase();
		const attribute = (/** @type {string} */ name) => element.getAttribute(name);
		/** @type {string[]} */
		const urls = [];

		// Lazy sources on <video> and <audio> point to media files. Only <picture> supplies images.
		if (tag === 'source' && element.parentElement?.localName !== 'picture') return urls;
		const hasAttributes = element.hasAttributes();

		if (tag === 'img' || tag === 'source' || (tag === 'input' && attribute('type')?.toLowerCase() === 'image')) {
			if (tag !== 'source') {
				const src = /** @type {HTMLImageElement} */ (element).src;
				if (src) urls.push(src);
			}
			for (const name of lazySrcAttributes) {
				const value = attribute(name);
				if (value && looksLikeUrl(value)) urls.push(value);
			}
			for (const name of ['srcset', ...lazySrcsetAttributes]) {
				const value = attribute(name);
				if (value) urls.push(...extractSrcsetURLs(value));
			}
		} else if (tag === 'image' || tag === 'use') {
			const href = attribute('href') || attribute('xlink:href');
			// `<use href="icons.svg#name">` draws one icon of a sprite sheet; the sheet is not an image anyone wants
			if (href && (tag === 'image' || !href.includes('#'))) urls.push(href);
		} else if (hasAttributes) {
			for (const candidate of lazySrcAttributes.map(attribute)) {
				const url = candidate && resolveImageUrl(candidate);
				if (url && looksLikeImage(url)) urls.push(url);
			}
		}

		if (hasAttributes) for (const name of lazyBackgroundAttributes) {
			const value = attribute(name)?.trim();
			if (value) urls.push(...(/^[\w-]+\(/.test(value) ? extractURLsFromStyle(value) : looksLikeUrl(value) ? [value] : []));
		}

		// Shapes inside an SVG have no backgrounds or pseudo-elements of their own.
		if (hiddenTags.has(tag) || (element.namespaceURI === svgNamespace && tag !== 'svg')) return urls;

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

	/** Flags such as `data-lazy="true"` or `data-bg="dark"` are not addresses */
	function looksLikeUrl(/** @type {string} */ value) {
		return /[./]/.test(value);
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
		// The browser escapes quotes inside embedded SVG
		const urlRegex = /url\(\s*(?:"((?:[^"\\]|\\[^])*)"|'((?:[^'\\]|\\[^])*)'|([^)]*?))\s*\)/gi;
		let match;
		while ((match = urlRegex.exec(style)) !== null) {
			urls.push((match[1] ?? match[2] ?? match[3]).replace(/\\([^\da-f])/gi, '$1'));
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

	function isImageResource(/** @type {PerformanceResourceTiming} */ { initiatorType, name }) {
		if (initiatorType === 'img' || initiatorType === 'image') return true;
		return ['css', 'link', 'other', 'fetch', 'xmlhttprequest', 'beacon'].includes(initiatorType) && looksLikeImage(name);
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

	const { roots, images, linkedImages } = await collectImages();
	window.removeEventListener('pagehide', leave);
	const now = performance.now();
	scan.next = now + (busy + now - sliceStart) * 4;
	for (const url of extractPageImages(roots)) images.add(url);
	// Images the page downloaded, including ones no longer in the DOM (removed slides, preloads, CSS)
	for (const { name } of resources) {
		const url = resolveImageUrl(name);
		if (url) images.add(url);
	}
	if (includeCanvas) for (const url of extractCanvases(roots)) images.add(url);
	return { allImages: [...images], linkedImages: [...linkedImages] };
}
