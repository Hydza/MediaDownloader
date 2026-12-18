// @ts-check
import html, { t } from '../html.js';
import { useImageStats } from '../hooks/useImageStats.js';
import { downloadImages } from '../state/actions.js';
import { imageErrored, imageLoaded, selectedPositions } from '../state/data.js';
import { Icon } from './Icon.js';
import { ImageLinks, imageLabel } from './ImageLinks.js';

/** @param {{ url: string, onToggle: (event: MouseEvent | KeyboardEvent) => void, onPreview: () => void }} props */
export function ImageCard({ url, onToggle, onPreview }) {
	const stats = useImageStats(url);
	const info = stats.data.value;
	const position = selectedPositions.value.get(url);
	const label = imageLabel(url);

	function onKeyDown(/** @type {KeyboardEvent} */ e) {
		if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
		if (e.key === ' ' || e.key === 'Enter') {
			e.preventDefault();
			if (e.key === ' ') onToggle(e);
			else onPreview();
		}
	}

	return html`
		<div class="image-card">
			<div role="checkbox" tabindex="0" aria-checked=${Boolean(position)} aria-label=${label}
				aria-keyshortcuts="Space Enter" onClick=${onToggle} onKeyDown=${onKeyDown}
				title=${label + '\n' + t('Clic para elegir · Mayús+clic para marcar un rango · Enter para ampliar', 'Click to select · Shift+click to select a range · Enter to enlarge')}>
				<div class="image-mat">
					${info.status !== 'error' && html`
						<img alt="" loading="lazy" decoding="async" src=${url}
							onLoad=${(/** @type {Event} */ e) => {
								imageLoaded(url, /** @type {HTMLImageElement} */ (e.currentTarget));
								stats.onLoad(e);
							}}
							onError=${() => {
								imageErrored(url);
								stats.onError();
							}} />
					`}
					<span class="selection-number" aria-hidden="true">${position ? '✓' : ''}</span>
				</div>
				<div class="card-meta">
					${info.status === 'loaded' ? html`
						<span>${info.width} × ${info.height}</span>
						${info.size && html`<span class="file-size">${info.size.formatted}</span>`}
						${info.extension && html`<span class="file-type">${info.extension}</span>`}
					` : info.status === 'error' ? t('No disponible', 'Unavailable') : t('Cargando…', 'Loading…')}
				</div>
			</div>

			${info.status === 'error' && html`
				<button type="button" class="retry-image" title=${t('Volver a cargar', 'Reload')} onClick=${stats.reset}>${t('Reintentar', 'Retry')}</button>
			`}
			<button class="quick-download" type="button" aria-label=${t('Descargar', 'Download')} title=${t('Descargar', 'Download')} onClick=${() => downloadImages([url])}>
				<${Icon} name="download" size=${16} />
			</button>
			<div class="card-actions">
				<button type="button" aria-label=${t('Ampliar imagen', 'Enlarge image')} title=${t('Ampliar imagen (Enter)', 'Enlarge image (Enter)')} onClick=${onPreview}>
					<${Icon} name="preview" size=${16} />
				</button>
				<${ImageLinks} url=${url} />
			</div>
		</div>
	`;
}
