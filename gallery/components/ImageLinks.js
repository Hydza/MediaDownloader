// @ts-check
import html, { t, useEffect, useRef, useSignal } from '../html.js';
import { openImage } from '../state/actions.js';
import { Icon } from './Icon.js';

export function imageLabel(/** @type {string} */ url) {
	if (/^(data|blob):/i.test(url)) return t('Imagen incrustada', 'Embedded image');
	return url.split(/[?#]/, 1)[0].split('/').pop() || t('Imagen', 'Image');
}

export function ImageLinks(/** @type {{ url: string }} */ { url }) {
	const feedback = useSignal('');
	const timer = useRef(0);
	useEffect(() => () => clearTimeout(timer.current), []);
	// The remaining page-owned blobs couldn't be read outside their original frame.
	const unreadable = url.startsWith('blob:');

	async function copyUrl() {
		try {
			await navigator.clipboard.writeText(url);
			feedback.value = t('URL copiada', 'URL copied');
		} catch {
			feedback.value = t('Error al copiar', 'Copy failed');
		}
		clearTimeout(timer.current);
		timer.current = window.setTimeout(() => (feedback.value = ''), 2000);
	}

	return html`
		<button class="image-link" title=${t('Copiar URL', 'Copy URL')} aria-label=${t('Copiar URL', 'Copy URL')} disabled=${unreadable} onClick=${copyUrl}>
			<${Icon} name=${feedback.value === t('URL copiada', 'URL copied') ? 'check' : 'copy'} size=${16} />
			${feedback.value && html`<span role="status" class="copy-feedback">${feedback.value}</span>`}
		</button>
		<button class="image-link" title=${t('Abrir en otra pestaña', 'Open in another tab')} aria-label=${t('Abrir en otra pestaña', 'Open in another tab')} disabled=${unreadable} onClick=${() => openImage(url)}>
			<${Icon} name="open" size=${16} />
		</button>
	`;
}
