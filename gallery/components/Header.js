// @ts-check
import html, { t, Show, useLayoutEffect, useRef } from '../html.js';

import { toggle } from '../utils.js';
import { AdvancedFilters } from './AdvancedFilters.js';
import { Icon } from './Icon.js';
import {
	excludeNoise,
	filterMaxHeightEnabled,
	filterMaxWidthEnabled,
	filterMinHeightEnabled,
	filterMinWidthEnabled,
	filterUrl,
	filterUrlMode,
	hideErroredImages,
	invalidRegex,
	liveScan,
	loadImagesFromActiveTab,
	onlyImagesFromLinks,
	onlyUniqueImages,
	orientation,
	scanStatus,
	scriptError,
	showAdvancedFilters,
	tab,
	theme,
} from '../state/data.js';

export function Header(/** @type {Object} */ props) {
	// Keep the status tabs below the sticky toolbar as filters expand or wrap.
	const header = useRef(/** @type {HTMLElement | null} */ (null));
	useLayoutEffect(() => {
		const element = header.current;
		if (!element) return;
		const observer = new ResizeObserver(() => {
			document.documentElement.style.setProperty('--toolbar-height', element.offsetHeight + 'px');
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	const activeFilterCount = [
		filterMinWidthEnabled,
		filterMaxWidthEnabled,
		filterMinHeightEnabled,
		filterMaxHeightEnabled,
		excludeNoise,
		onlyUniqueImages,
		onlyImagesFromLinks,
		hideErroredImages,
	].filter((s) => s.value).length + Number(orientation.value !== 'any') + Number(Boolean(filterUrl.value.trim()));

	const themeLabel = { system: t('Tema del sistema', 'System theme'), dark: t('Tema oscuro', 'Dark theme'), light: t('Tema claro', 'Light theme') }[theme.value];

	return html`
		<header ref=${header} ...${props}>
			<div class="app-toolbar flex items-center gap-1 px-4 py-3">
				<img class="size-8 shrink-0" src="/assets/brand/icon_128.png" alt="" title="MediaDownloader" />
				<h1 class="ml-1.5 truncate text-[17px] font-bold tracking-tight">MediaDownloader</h1>

				<button
					class="live-button ml-2 flex shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-semibold"
					aria-pressed=${liveScan.value}
					aria-label=${liveScan.value ? t('Escaneo continuo activo', 'Live scan on') : t('Escaneo continuo en pausa', 'Live scan paused')}
					title=${liveScan.value ? t('Se agregan imágenes al aparecer. Pulsa para pausar.', 'Images are added as they appear. Click to pause.') : t('Escaneo en pausa. Pulsa para reanudar.', 'Scan paused. Click to resume.')}
					onClick=${toggle(liveScan)}
				>
					<span class="size-2 rounded-full bg-current"></span>
					${liveScan.value ? t('En vivo', 'Live') : t('Pausa', 'Paused')}
				</button>

				<button
					class="toolbar-icon ml-auto"
					aria-label=${t('Volver a buscar', 'Scan again')}
					title=${scanStatus.value === 'scanning' ? t('Buscando imágenes…', 'Scanning for images…') : t('Volver a escanear', 'Scan again')}
					onClick=${() => loadImagesFromActiveTab()}
				>
					<${Icon} name="refresh" class=${scanStatus.value === 'scanning' ? 'animate-spin' : ''} />
				</button>

				<span class="mx-1 h-5 border-l border-slate-200 dark:border-edge"></span>
				<button
					class="toolbar-icon"
					title=${themeLabel + t('. Pulsa para cambiar.', '. Click to change.')}
					aria-label=${themeLabel}
					onClick=${() => {
						theme.value = theme.value === 'system' ? 'light' : theme.value === 'light' ? 'dark' : 'system';
					}}
				>
					<${Icon} name=${theme.value} />
				</button>

				<button class="toolbar-icon" title=${t('Cerrar', 'Close')} aria-label=${t('Cerrar', 'Close')} onClick=${() => window.parent.close()}>
					<${Icon} name="close" />
				</button>
			</div>

			<${Show} when=${scriptError}>
				<div class="flex flex-wrap items-center gap-2 bg-amber-100 px-4 py-2 text-amber-900 dark:bg-amber-950 dark:text-amber-100">
					<span class="text-sm">${t('Permite el acceso para explorar esta página y otras pestañas.', 'Allow access to scan this page and other tabs.')}</span>
					<button class="ml-auto shrink-0 px-3 font-semibold" onClick=${allowAccessAndRetry}>${t('Permitir y reintentar', 'Allow and retry')}</button>
				</div>
			<//>

			<div class="flex items-center gap-2 px-4 pb-1">
				<div class="search-bar flex min-w-0 flex-1 items-center pl-3 text-slate-500 dark:text-slate-400">
					<${Icon} name="search" />
					<input
						id="filter_by_url_input"
						type="search"
						placeholder=${filterUrlMode.value === 'regex' ? t('Patrón', 'Pattern') : filterUrlMode.value === 'wildcard' ? t('Ej. *.png', 'e.g. *.png') : t('Buscar URL', 'Search URLs')}
						title=${t('Busca por URL. Usa el signo menos para excluir términos, como jpg -icon.', 'Search by URL. Use a minus sign to exclude terms, like jpg -icon.')}
						aria-label=${t('Filtrar por URL', 'Filter by URL')}
						aria-invalid=${invalidRegex.value}
						aria-describedby=${invalidRegex.value ? 'regex_error' : undefined}
						value=${filterUrl}
						class="min-w-0 flex-1"
						onInput=${(/** @type {Event} */ e) => {
							filterUrl.value = /** @type {HTMLInputElement} */ (e.currentTarget).value;
							if (tab.value === 'selected') tab.value = 'matching';
						}}
					/>
					<select
						id="url_filter_mode_select"
						aria-label=${t('Modo de búsqueda', 'Search mode')}
						value=${filterUrlMode}
						onChange=${(/** @type {Event} */ e) => {
							filterUrlMode.value = /** @type {HTMLSelectElement} */ (e.currentTarget).value;
							if (tab.value === 'selected') tab.value = 'matching';
						}}
					>
						<option value="normal" title=${t('Escribe palabras y usa - para excluirlas.', 'Type words and use - to exclude them.')}>${t('Texto', 'Text')}</option>
						<option value="wildcard" title=${t('Usa * para varios caracteres y ? para uno.', 'Use * for multiple characters and ? for one.')}>${t('Comodín', 'Wildcard')}</option>
						<option value="regex" title=${t('Expresión regular, por ejemplo (png|jpg)$', 'Regular expression, e.g. (png|jpg)$')}>Regex</option>
					</select>
				</div>

				<button
					id="filters_button"
					class="flex shrink-0 items-center gap-2 rounded-lg border-slate-200 bg-white px-3 text-[13px] font-semibold dark:border-edge dark:bg-graphite-2"
					aria-expanded=${showAdvancedFilters.value}
					title=${t('Tamaño, orientación y otros filtros', 'Size, orientation and other filters')}
					onClick=${toggle(showAdvancedFilters)}
				>
					<${Icon} name="settings" />
					${t('Filtros', 'Filters')}
					${activeFilterCount > 0 &&
					html`<span class="filter-count rounded-md bg-cobalt/10 px-1.5 py-0.5 text-xs text-cobalt tabular-nums dark:text-cobalt-soft">(${activeFilterCount})</span>`}
				</button>
			</div>
			${invalidRegex.value && html`<div id="regex_error" class="px-4 py-1 text-sm text-red-700 dark:text-red-300" role="alert">
				${t('Expresión incorrecta. Revisa el patrón o elige Texto.', 'Invalid expression. Check the pattern or choose Text.')}
			</div>`}
			<${Show} when=${showAdvancedFilters}>
				<${AdvancedFilters} />
			<//>
		</header>
	`;
}

// `activeTab` only covers the tab where the toolbar icon was clicked; site access keeps Live and other tabs working
async function allowAccessAndRetry() {
	try {
		// Must be the first await: Chrome only shows the prompt during the click
		if (await chrome.permissions.request({ origins: ['<all_urls>'] })) {
			await loadImagesFromActiveTab();
		}
	} catch (error) {
		console.error('Error requesting site access:', error);
	}
}
