// @ts-check
import { cleanFolder, extensionFor, slugify } from './lib/naming.js';
import { downloadNamed } from '../shared/download-names.js';

/** @typedef {{ folder: string, name: string }} FilenameRequest */
const trackedDownloads = new Map();
const galleryPage = chrome.runtime.getURL('gallery/index.html');

chrome.runtime.onMessage.addListener((message, sender, respond) => {
	if (sender.id !== chrome.runtime.id || sender.url?.split(/[?#]/)[0] !== galleryPage) return;
	if (message?.type === globalThis.mdMessages.GALLERY_SAVE_ZIP) {
		if (typeof message.url !== 'string' || !message.url.startsWith('blob:' + chrome.runtime.getURL('')) ||
			typeof message.filename !== 'string' || !message.filename.endsWith('.zip') ||
			cleanFolder(message.filename) !== message.filename) return;
		downloadNamed({ url: message.url, filename: message.filename, conflictAction: 'uniquify' })
			.then(() => respond({ ok: true }), () => respond({ ok: false }));
		return true;
	}
	if (message?.type !== globalThis.mdMessages.GALLERY_DOWNLOAD || !Array.isArray(message.items)) return;

	const folder = typeof message.folder === 'string' ? cleanFolder(message.folder) : '';
	/** @type {{ url: string, name: string }[]} */
	const items = message.items.map((/** @type {any} */ item) => ({
		url: typeof item?.url === 'string' ? item.url : '',
		name: typeof item?.name === 'string' ? slugify(item.name, 120) : '',
	}));
	const done = mdTrace.time('images.download', { count: items.length });
	downloadImages(items, folder).then(result => {
		done({ started: result.started, failed: result.failed }, null, result.failed ? 'warn' : 'info');
		respond(result);
	}, (error) => {
		done({}, error);
		console.warn('Could not start the downloads:', error);
		respond({ started: 0, failed: items.length });
	});
	return true;
});

chrome.downloads.onChanged.addListener((delta) => {
	if (delta.state?.current === 'complete' || delta.state?.current === 'interrupted') {
		const done = trackedDownloads.get(delta.id);
		if (done) {
			trackedDownloads.delete(delta.id);
			const complete = delta.state.current === 'complete';
			done({ complete }, null, complete ? 'info' : 'error');
		}
	}
});

async function downloadImages(/** @type {{ url: string, name: string }[]} */ items, /** @type {string} */ folder) {
	const results = await Promise.all(items.map(({ url, name }) => startDownload(url, { folder, name })));
	const started = results.filter(Boolean).length;
	return { started, failed: items.length - started };
}

/** Starts one download, named `folder/name.ext` when either is set. Resolves to whether it started. */
async function startDownload(/** @type {string} */ url, /** @type {FilenameRequest} */ request) {
	if (!/^(https?:|file:|blob:|data:image\/)/i.test(url)) return false;

	const customize = Boolean(request.folder || request.name);
	const extension = extensionFor(url);
	// The browser knows the server's file name and type only once the download starts
	const suggestFilename = customize && !(request.name && extension) && Boolean(chrome.downloads.onDeterminingFilename);
	try {
		const id = !customize ? await chrome.downloads.download({ url })
			: suggestFilename ? await downloadNamed({ url }, item => makeFilename(request, item.filename, item.mime))
			: await downloadNamed({
				url,
				filename: makeFilename(request, urlFilename(url), /^data:/i.test(url) ? url.slice(5).split(/[;,]/, 1)[0] : ''),
				conflictAction: 'uniquify',
			});
		if (id == null) return false;
		if (mdTrace.active() && trackedDownloads.size < 256) trackedDownloads.set(id, mdTrace.time('images.result'));
		return true;
	} catch (error) {
		console.warn('Could not start a download:', error);
		return false;
	}
}

function urlFilename(/** @type {string} */ url) {
	if (/^data:/i.test(url)) return '';
	let filename = new URL(url).pathname.split('/').pop() ?? '';
	try {
		filename = decodeURIComponent(filename);
	} catch {
		// Keep the URL spelling when percent escapes are incomplete.
	}
	return filename;
}

function makeFilename(
	/** @type {FilenameRequest} */ request,
	/** @type {string} */ sourceFilename,
	/** @type {string} */ mime = ''
) {
	const source = slugify(sourceFilename.split(/[\\/]/).pop() ?? '', Infinity);
	// An image extension in the name wins; `image.php` serving a PNG gets `.png` from the MIME type
	const sourceExtension = source.match(/\.([a-z\d]{2,5})$/i)?.[1];
	const extension = extensionFor(`https://x/${source}`, mime) || sourceExtension;
	const suffix = extension ? `.${extension}` : '';
	// Shorten the base alone, so a long name keeps its extension.
	const original = sourceExtension
		? `${slugify(source.slice(0, -sourceExtension.length - 1), 120) || 'image'}.${sourceExtension}`
		: slugify(source, 120);
	const filename = request.name ? `${request.name}${suffix}` : original || `image${suffix}`;
	return request.folder ? `${request.folder}/${filename}` : filename;
}
