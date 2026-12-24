// @ts-check
// Shared by the panel and the service worker - keep it free of imports and browser APIs.

const tokenPattern = /\{(title|domain|date|n|name)\}/g;

/** @typedef {{ title: string, domain: string, date: string, n: string, name: string }} TemplateContext */

export const hasTemplate = (/** @type {string} */ value) => /\{(?:title|domain|date|n|name)\}/.test(value);

export function expandTemplate(/** @type {string} */ template, /** @type {TemplateContext} */ context) {
	return template.replace(tokenPattern, (_, /** @type {keyof TemplateContext} */ token) => context[token]);
}

/** Makes text safe as one file or folder name. */
export function slugify(/** @type {string} */ text, max = 60) {
	const clean = (/** @type {string} */ value) => value.replace(/^[. ]+|[. ]+$/g, '');
	// Chrome rejects the whole download if a name holds any of these, starts with
	// a dot or carries invisible format characters.
	let name = clean(
		text
			.replace(/[\p{Cf}\p{Noncharacter_Code_Point}]/gu, '')
			.replace(/[<>:"/\\|?*~\p{Cc}]/gu, ' ')
			.replace(/\s+/g, ' ')
	);
	// Do not cut an emoji in half.
	if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = `_${name}`;
	return name.length > max ? clean(name.slice(0, max).replace(/[\ud800-\udbff]$/, '')) : name;
}

/** Cleans every part of a folder path and drops the empty ones. */
export const cleanFolder = (/** @type {string} */ folder) =>
	folder
		.split(/[\\/]/)
		.map((part) => slugify(part, 120))
		.filter(Boolean)
		.join('/');

export function originalName(/** @type {string} */ url) {
	if (/^(?:data|blob):/i.test(url)) return 'image';
	let segment = '';
	try {
		segment = new URL(url).pathname.split('/').pop() ?? '';
		segment = decodeURIComponent(segment);
	} catch {
		// Keep the URL spelling when percent escapes are incomplete.
	}
	return segment.replace(/\.[a-z\d]{1,5}$/i, '') || 'image';
}

const imageExtensions = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico', 'tif', 'tiff', 'jfif', 'apng', 'heic', 'heif']);

const mimeExtensions = /** @type {Record<string, string>} */ ({
	jpeg: 'jpg',
	pjpeg: 'jpg',
	'svg+xml': 'svg',
	'x-icon': 'ico',
	'vnd.microsoft.icon': 'ico',
});

export function extensionFor(/** @type {string} */ url, mime = '') {
	if (/^data:/i.test(url)) mime ||= url.slice(5).split(/[;,]/, 1)[0];
	else {
		try {
			const fromPath = new URL(url).pathname.match(/\.([a-z\d]{2,5})$/i)?.[1];
			if (fromPath && imageExtensions.has(fromPath.toLowerCase())) return fromPath.toLowerCase();
		} catch {
			// Fall through to the MIME type.
		}
	}
	const subtype = mime.toLowerCase().match(/^image\/([a-z\d.+-]+)/)?.[1];
	return subtype ? mimeExtensions[subtype] ?? subtype : '';
}

const pad = (/** @type {number} */ number) => String(number).padStart(2, '0');
export const formatDate = (/** @type {Date} */ date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

function domainOf(/** @type {string} */ url) {
	try {
		return new URL(url).hostname.replace(/^www\./, '');
	} catch {
		return '';
	}
}

/**
 * Decides the folder and the name (without extension) of each download.
 * An empty name means the browser chooses it.
 * A preview can plan just the first item with the full selection's total.
 */
export function planNames(
	/** @type {string[]} */ urls,
	/** @type {{ folder: string, rename: string, page: { title: string, url: string }, now?: Date, total?: number }} */ {
		folder,
		rename,
		page,
		now = new Date(),
		total = urls.length,
	}
) {
	const base = { title: slugify(page.title ?? ''), domain: domainOf(page.url ?? ''), date: formatDate(now) };
	const width = String(total).length;
	let template = rename.trim();
	if (hasTemplate(template) && !/\{(?:n|name)\}/.test(template)) template += '-{n}';

	return {
		folder: cleanFolder(hasTemplate(folder) ? expandTemplate(folder, { ...base, n: '', name: '' }) : folder),
		items: urls.map((url, index) => {
			const n = String(index + 1).padStart(width, '0');
			if (!template) return { url, name: '' };
			if (!hasTemplate(template)) return { url, name: `${slugify(template, 120)}${n}` };
			const name = slugify(originalName(url), 120);
			const expanded = slugify(expandTemplate(template, { ...base, n, name }), 120).replace(/^[-_. ]+/, '');
			return { url, name: expanded || n };
		}),
	};
}
