// @ts-check
import '../../shared/message-types.js';
import { t, signal } from '../html.js';
import { sourceWindowId } from '../../shared/source-window.js';
import { activePage, folderName, newFileName } from './data.js';
import { extensionFor, formatDate, originalName, planNames, slugify } from '../lib/naming.js';
import '../../shared/zip.js';

const { createZip, uniqueName, maxBytes } = globalThis.MediaDownloaderZip;

export const downloadError = signal('');
export const downloadNotice = signal('');
let noticeTimer = 0;
let errorTimer = 0;

/** Shows a download error, which clears itself after a while like the success notice. */
export function showDownloadError(/** @type {string} */ message) {
	downloadError.value = message;
	clearTimeout(errorTimer);
	errorTimer = setTimeout(() => (downloadError.value = ''), 8000);
}

/** Names each download from the Subfolder and Rename fields. */
const planDownloads = (/** @type {string[]} */ urls) =>
	planNames(urls, { folder: folderName.value, rename: newFileName.value, page: activePage.value });

// Chrome limits a message to 64 MiB and embedded images travel inside it.
const maxMessageLength = 32 * 1024 ** 2;

/** @type {<Item extends { url: string }>(items: Item[]) => Item[][]} */
function splitIntoMessages(items) {
	const batches = [];
	let length = Infinity;
	for (const item of items) {
		if (length + item.url.length > maxMessageLength) {
			batches.push([]);
			length = 0;
		}
		batches.at(-1).push(item);
		length += item.url.length;
	}
	return batches;
}

export async function downloadImages(/** @type {string[]} */ imagesToDownload) {
	downloadError.value = '';
	clearTimeout(errorTimer);
	downloadNotice.value = '';
	try {
		const { folder, items } = planDownloads(imagesToDownload);
		let started = 0, failed = 0;
		for (const batch of splitIntoMessages(items)) {
			const result = await chrome.runtime.sendMessage({ type: globalThis.mdMessages.GALLERY_DOWNLOAD, folder, items: batch });
			if (!result || typeof result.failed !== 'number') throw new Error('Missing download response');
			started += result.started;
			failed += result.failed;
		}
		if (failed > 0) {
			showDownloadError(t(`Descargas fallidas: ${failed} de ${items.length}.`,
				`Failed downloads: ${failed} of ${items.length}.`));
		}
		if (started > 0) {
			downloadNotice.value = `✓ ${started} ${started === 1 ? t('descarga iniciada', 'download started') : t('descargas iniciadas', 'downloads started')}`;
			clearTimeout(noticeTimer);
			noticeTimer = setTimeout(() => (downloadNotice.value = ''), 3000);
		}
	} catch (error) {
		showDownloadError(t('Recarga la extensión para volver a intentar la descarga.', 'Reload the extension to retry the download.'));
		console.warn('Could not send the download request:', error);
	}
}

/** Reading other sites' files needs access to them; ask during the click, before any other await. */
async function requestZipAccess(/** @type {string[]} */ urls) {
	if (!urls.some((url) => /^https?:/i.test(url))) return true;
	try {
		return await chrome.permissions.request({ origins: ['<all_urls>'] });
	} catch (error) {
		console.warn('Could not request site access:', error);
		return false;
	}
}

/** Fetches the images and saves them as one stored ZIP file. */
export async function downloadZip(
	/** @type {string[]} */ urls,
	/** @type {{ onProgress?: (done: number, total: number) => void }} */ { onProgress } = {}
) {
	downloadError.value = '';
	clearTimeout(errorTimer);
	downloadNotice.value = '';
	// The active tab can change while the permission prompt is open or images are loading.
	const { folder, items } = planDownloads(urls);
	const zipName = `${slugify(activePage.value.title) || 'images'}-${formatDate(new Date())}.zip`;
	if (!(await requestZipAccess(urls))) {
		showDownloadError(t('Se necesita acceso a los sitios de origen para preparar el ZIP.', 'Access to the source sites is required to prepare the ZIP.'));
		return;
	}

	/** @type {(Blob | undefined)[]} */
	const blobs = new Array(items.length);
	let next = 0;
	let done = 0;
	let bytes = 0;
	const controller = new AbortController();
	// One server that never finishes must not hold the rest of the archive.
	const deadline = 300_000;
	const tooLarge = () => showDownloadError(t(
		'El ZIP supera los 640 MiB. Divide la selección en varios archivos.',
		'The ZIP exceeds 640 MiB. Split the selection into smaller archives.',
	));

	async function worker() {
		while (!controller.signal.aborted && next < items.length) {
			const index = next++;
			try {
				const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(deadline)]);
				const response = await fetch(items[index].url, { credentials: 'include', signal });
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				// Expired links can return a login page with HTTP 200. Some image hosts omit the type.
				const type = response.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
				if (type && !type.startsWith('image/') && type !== 'application/octet-stream' && type !== 'binary/octet-stream') {
					throw new Error(`Unexpected image type: ${type}`);
				}
				const blob = await response.blob();
				if (blob.size === 0) throw new Error('Empty image');
				bytes += blob.size;
				if (bytes > maxBytes) {
					controller.abort();
					return;
				}
				blobs[index] = blob;
			} catch (error) {
				if (controller.signal.aborted) return;
				console.debug('Could not add an image to the ZIP:', index, error);
			}
			onProgress?.(++done, items.length);
		}
	}
	await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
	if (controller.signal.aborted) return tooLarge();

	const taken = new Set();
	const files = [];
	for (const [index, blob] of blobs.entries()) {
		if (!blob) continue;
		const { url, name } = items[index];
		// A decoded URL segment may contain path separators.
		const base = name || slugify(originalName(url), 120) || 'image';
		const extension = extensionFor(url, blob.type);
		files.push({ title: uniqueName(extension ? `${base}.${extension}` : base, taken), data: blob });
	}
	const failed = items.length - files.length;
	if (files.length === 0) {
		showDownloadError(t('No se pudo leer ninguna imagen para el ZIP.', 'Could not read any images for the ZIP.'));
		return;
	}

	// Final size includes headers and filenames, unlike the image estimate.
	let archive;
	try {
		archive = await createZip(files);
	} catch (error) {
		if (error instanceof RangeError && 'code' in error && error.code === 'ZIP_TOO_LARGE') return tooLarge();
		throw error;
	}
	const objectUrl = URL.createObjectURL(archive);
	try {
		const filename = folder ? `${folder}/${zipName}` : zipName;
		const saved = await chrome.runtime.sendMessage({ type: globalThis.mdMessages.GALLERY_SAVE_ZIP, url: objectUrl, filename });
		if (!saved?.ok) throw new Error('ZIP download failed');
		downloadNotice.value = `✓ ${files.length} ${files.length === 1 ? t('imagen', 'image') : t('imágenes', 'images')} ${t('en', 'in')} ${zipName}`;
		clearTimeout(noticeTimer);
		noticeTimer = setTimeout(() => (downloadNotice.value = ''), 4000);
		if (failed > 0) showDownloadError(t(`El ZIP omitió ${failed} de ${items.length} imágenes por errores de lectura.`,
			`The ZIP skipped ${failed} of ${items.length} images due to read errors.`));
	} catch (error) {
		showDownloadError(t('No se pudo guardar el ZIP.', 'Could not save the ZIP.'));
		console.warn('Could not save the ZIP file:', error);
	} finally {
		// The download reads the blob after it starts
		setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
	}
}

export const openImage = async (/** @type {string} */ url) => {
	let tabUrl = url;
	try {
		// Browsers refuse to open `data:` URLs in a tab, but open a blob from the extension's own origin
		if (url.startsWith('data:')) {
			const image = await (await fetch(url)).blob();
			if (!image.type.startsWith('image/')) return;
			// Render SVG as an image, never as an active extension-origin document.
			if (image.type.startsWith('image/svg')) {
				const preview = new Image();
				preview.src = url;
				tabUrl = URL.createObjectURL(new Blob([
					`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:">`,
					preview.outerHTML,
				], { type: 'text/html' }));
			} else tabUrl = URL.createObjectURL(image);
		}
		await chrome.tabs.create({ windowId: sourceWindowId, url: tabUrl, active: false });
		// The new tab has read the blob by then
		if (tabUrl !== url) setTimeout(() => URL.revokeObjectURL(tabUrl), 60_000);
	} catch (error) {
		if (tabUrl !== url) URL.revokeObjectURL(tabUrl);
		console.warn('Could not open the image:', error);
	}
};
