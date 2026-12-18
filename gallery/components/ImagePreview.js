// @ts-check
import html, { t, useLayoutEffect, useRef } from '../html.js';
import { useImageStats } from '../hooks/useImageStats.js';
import { downloadImages } from '../state/actions.js';
import { displayedImages, selectedPositions } from '../state/data.js';
import { Icon } from './Icon.js';
import { ImageLinks, imageLabel } from './ImageLinks.js';

/** @param {{ url: string, onToggle: (url: string) => void, onChange: (url: string) => void }} props */
export function ImagePreview({ url, onToggle, onChange }) {
	const ref = useRef(/** @type {HTMLDialogElement | null} */ (null));
	const images = displayedImages.value;
	const index = images.indexOf(url);
	const selected = selectedPositions.value.has(url);
	const close = () => onChange('');
	const move = (/** @type {number} */ step) => onChange(images[(index + step + images.length) % images.length]);

	useLayoutEffect(() => {
		const dialog = ref.current;
		dialog?.showModal();
		return () => dialog?.close();
	}, []);

	// A new scan, tab switch or removal from Selected can invalidate the preview.
	useLayoutEffect(() => {
		if (index < 0) close();
	}, [index]);

	function onKeyDown(/** @type {KeyboardEvent} */ e) {
		if (e.key === 'Escape') {
			e.preventDefault();
			close();
		} else if (!(e.target instanceof HTMLInputElement)) {
			if (e.key === 'ArrowLeft') move(-1);
			if (e.key === 'ArrowRight') move(1);
		}
	}

	return html`
		<dialog ref=${ref} class="image-preview" aria-label=${t('Vista previa', 'Preview')} onCancel=${close}
			onKeyDown=${onKeyDown} onClick=${(/** @type {MouseEvent} */ e) => {
				if (e.target === ref.current) close();
			}}>
			<div class="flex h-full flex-col">
				<div class="flex items-center gap-2 p-3">
					<strong class="truncate" title=${imageLabel(url)}>${imageLabel(url)}</strong>
					<span class="ml-auto shrink-0 text-sm tabular-nums" aria-live="polite">${index + 1} / ${images.length}</span>
					<button class="toolbar-icon" aria-label=${t('Cerrar vista previa', 'Close preview')} title=${t('Cerrar vista previa (Esc)', 'Close preview (Esc)')} onClick=${close}>
						<${Icon} name="close" />
					</button>
				</div>
				<${PreviewImage} key=${url} url=${url} />
				<div class="flex items-center gap-1.5 px-3 pb-3">
					<button aria-label=${t('Anterior', 'Previous')} title=${t('Anterior (←)', 'Previous (←)')} disabled=${images.length < 2} onClick=${() => move(-1)}>
						<${Icon} name="back" />
					</button>
					<button aria-label=${t('Siguiente', 'Next')} title=${t('Siguiente (→)', 'Next (→)')} disabled=${images.length < 2} onClick=${() => move(1)}>
						<${Icon} name="next" />
					</button>
					<button class="ml-auto flex items-center gap-1 px-2 font-semibold" aria-pressed=${selected}
						onClick=${() => onToggle(url)}>
						${selected && html`<${Icon} name="check" size=${15} />`}
						${selected ? t('Elegida', 'Selected') : t('Elegir', 'Select')}
					</button>
					<button class="primary" title=${t('Descargar imagen', 'Download image')} aria-label=${t('Descargar imagen', 'Download image')}
						onClick=${() => {
							close();
							void downloadImages([url]);
						}}>
						<${Icon} name="download" />
					</button>
				</div>
			</div>
		</dialog>
	`;
}

function PreviewImage(/** @type {{ url: string }} */ { url }) {
	const stats = useImageStats(url);
	const info = stats.data.value;
	const input = useRef(/** @type {HTMLInputElement | null} */ (null));
	const browserOnly = /^(data|blob):/i.test(url);

	useLayoutEffect(() => {
		if (input.current) input.current.scrollLeft = input.current.scrollWidth;
	}, [url]);

	return html`
		<div class="image-mat min-h-0 flex-1">
			${info.status === 'error' ? t('Vista previa no disponible', 'Preview unavailable') : html`
				<img src=${url} alt=${imageLabel(url)} onLoad=${stats.onLoad} onError=${stats.onError} />
			`}
		</div>
		<div class="flex items-center gap-2 px-3 pt-2 text-sm text-slate-600 dark:text-slate-300">
			${info.status === 'loaded' && html`
				<strong>${info.width} × ${info.height}</strong>
				<span class="uppercase">${info.extension}</span>
				${info.size?.formatted}
			`}
		</div>
		<div class="flex items-center gap-1.5 px-3 py-2">
			<input type="text" class="flex-1 text-sm" ref=${input} readonly aria-label=${t('URL de la imagen', 'Image URL')} disabled=${browserOnly}
				value=${browserOnly ? t('Imagen incrustada', 'Embedded image') : url} onClick=${() => input.current?.select()} />
			<${ImageLinks} url=${url} />
		</div>
	`;
}
