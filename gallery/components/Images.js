// @ts-check
import html, { t, computed, useEffect, useLayoutEffect, useRef, useSignal } from '../html.js';
import { unique } from '../utils.js';
import { Checkbox } from './Checkbox.js';
import { Icon } from './Icon.js';
import { ImageCard } from './ImageCard.js';
import { ImagePreview } from './ImagePreview.js';
import {
	allImages,
	clearFilters,
	displayedImages,
	filteredOutImages,
	invalidRegex,
	loadImagesFromActiveTab,
	matchingImages,
	scanStatus,
	scriptError,
	selectedFilteredOutImages,
	selectedImages,
	selectedMatchingImages,
	selectedPositions,
	sortBy,
	tab,
	thumbnailSize,
} from '../state/data.js';

/** @type {Array<[number, string, number]>} */
const sizes = [[110, t('Pequeñas', 'Small'), 3], [170, t('Medianas', 'Medium'), 2], [260, t('Grandes', 'Large'), 1]];
// Older versions stored any size from a slider, so highlight the closest preset.
const preset = computed(() => sizes.reduce((best, size) =>
	Math.abs(size[0] - thumbnailSize.value) < Math.abs(best[0] - thumbnailSize.value) ? size : best));

// Same row overscan as the Facebook list. Preact owns the nodes, so reserve
// offscreen rows with padding instead of moving or recycling DOM children.
function useGridWindow(/** @type {number} */ count, /** @type {number} */ size) {
	const grid = useRef(/** @type {HTMLElement | null} */ (null));
	const range = useSignal({ start: 0, end: 30, top: 0, bottom: 0 });
	useLayoutEffect(() => {
		const el = grid.current;
		if (!el) return;
		let frame = 0;
		function measure() {
			frame = 0;
			const card = el?.firstElementChild;
			if (!el || !card || !el.clientWidth) return;
			const css = getComputedStyle(el);
			const columns = css.gridTemplateColumns.split(' ').length;
			const step = card.getBoundingClientRect().height + parseFloat(css.rowGap);
			if (!step) return;
			const rows = Math.ceil(count / columns);
			const offset = -el.getBoundingClientRect().top;
			const first = Math.max(0, Math.min(rows - 1, Math.floor(offset / step) - 2));
			const last = Math.min(rows, Math.max(first + 1, Math.ceil((offset + innerHeight) / step) + 2));
			const next = { start: first * columns, end: last * columns, top: first * step, bottom: (rows - last) * step };
			const old = range.peek();
			if (old.start !== next.start || old.end !== next.end || old.top !== next.top || old.bottom !== next.bottom) range.value = next;
		}
		const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
		const observer = new ResizeObserver(schedule);
		observer.observe(el);
		observer.observe(document.body);
		window.addEventListener('scroll', schedule);
		window.addEventListener('resize', schedule);
		measure();
		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
			window.removeEventListener('scroll', schedule);
			window.removeEventListener('resize', schedule);
		};
	}, [count, size]);
	return { grid, ...range.value };
}

export function Images() {
	const preview = useSignal('');
	const anchor = useRef('');
	const removedIndex = useRef(-1);
	const reviewing = tab.value === 'selected';
	const visibleCount = displayedImages.value.length;
	const { grid, start, end, top, bottom } = useGridWindow(visibleCount, thumbnailSize.value);
	// A filter can shrink the grid before its next layout measurement.
	const reset = start >= visibleCount;
	const first = reset ? 0 : start;
	const mounted = displayedImages.value.slice(first, reset ? 30 : end);
	const matchingCount = matchingImages.value.length;
	useLayoutEffect(() => {
		const counter = window.parent.document.getElementById('image-count');
		if (counter) counter.textContent = ' (' + matchingCount + ')';
	}, [matchingCount]);
	const selectedCount = tab.value === 'matching' ? selectedMatchingImages.value.length : selectedFilteredOutImages.value.length;

	function toggleImage(/** @type {string} */ url, extendRange = false) {
		const images = displayedImages.value;
		const from = extendRange && anchor.current ? images.indexOf(anchor.current) : -1;
		if (tab.value === 'selected') {
			removedIndex.current = images.indexOf(url);
			preview.value = '';
			selectedImages.value = images.filter((image) => image !== url);
		} else if (from !== -1) {
			const to = images.indexOf(url);
			const range = images.slice(Math.min(from, to), Math.max(from, to) + 1);
			selectedImages.value = unique([...selectedImages.value, ...range]);
		} else {
			selectedImages.value = selectedPositions.value.has(url)
				? selectedImages.value.filter((image) => image !== url)
				: [...selectedImages.value, url];
		}
		anchor.current = url;
	}

	// When the original card disappears, the dialog can't return focus to it.
	useLayoutEffect(() => {
		if (removedIndex.current < 0) return;
		const cards = document.querySelectorAll('#images_container [role="checkbox"]');
		const next = cards[Math.max(0, Math.min(removedIndex.current - first, cards.length - 1))];
		const target = next ?? document.getElementById('browse_images');
		if (target instanceof HTMLElement) target.focus();
		removedIndex.current = -1;
	}, [visibleCount]);

	function selectVisible(/** @type {boolean} */ checked) {
		anchor.current = '';
		const visible = new Set(displayedImages.value);
		selectedImages.value = checked
			? unique([...selectedImages.value, ...visible])
			: selectedImages.value.filter((url) => !visible.has(url));
	}

	useEffect(() => {
		function onKeyDown(/** @type {KeyboardEvent} */ e) {
			if (e.defaultPrevented || preview.value || document.querySelector('dialog[open]')) return;
			const target = /** @type {Element | null} */ (e.target);
			if (target?.matches?.('input:not([type=checkbox]):not([type=radio]), select, textarea')) return;
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
				e.preventDefault();
				selectVisible(true);
			} else if (e.key === 'Escape' && selectedImages.value.length > 0) {
				e.preventDefault();
				anchor.current = '';
				selectedImages.value = [];
			}
		}
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, []);

	return html`
		<div class="gallery-tabs flex items-center justify-between border-b border-slate-200 bg-white px-4 dark:border-edge dark:bg-graphite-2">
			<div class="flex items-center" role="radiogroup" aria-label=${t('Imágenes que quieres ver', 'Images to display')}>
				<${Tab} value="matching" label=${t('Visibles', 'Visible')} count=${matchingImages.value.length} />
				<${Tab} value="filtered_out" label=${t('Excluidas', 'Excluded')} count=${filteredOutImages.value.length} />
				<${Tab} value="selected" label=${t('Selección', 'Selection')} count=${selectedImages.value.length + ' / ' + allImages.value.length} />
			</div>
			<${ThumbnailSizes} />
		</div>

		<div class="gallery-tools flex flex-wrap items-center justify-between gap-1 px-4 py-2 text-[13px] font-medium text-slate-600 dark:text-slate-300">
			${reviewing ? html`
				<span>${t('Orden de descarga', 'Download order')}</span>
				<button class="bg-transparent px-2 text-cobalt dark:bg-transparent dark:text-cobalt-soft"
					disabled=${!visibleCount} onClick=${() => selectVisible(false)}>${t('Limpiar selección', 'Clear selection')}</button>
			` : html`
				<${Checkbox}
					id="select_all"
					class="h-8 gap-2"
					checked=${visibleCount > 0 && selectedCount === visibleCount}
					indeterminate=${selectedCount > 0 && selectedCount < visibleCount}
					disabled=${!visibleCount}
					title=${t('Selecciona las imágenes visibles con Ctrl+A. Pulsa Esc para desmarcar todo.', 'Press Ctrl+A to select visible images. Press Esc to clear the selection.')}
					onChange=${(/** @type {Event} */ e) => selectVisible(/** @type {HTMLInputElement} */ (e.currentTarget).checked)}
				>
					${t('Todas', 'All')}
				<//>
				<label class="sort-control ml-auto">
					<${Icon} name="sort" size=${16} />
					<select aria-label=${t('Ordenar imágenes', 'Sort images')} value=${sortBy}
						onChange=${(/** @type {Event} */ e) => (sortBy.value = /** @type {HTMLSelectElement} */ (e.currentTarget).value)}>
						<option value="page">${t('Página', 'Page')}</option>
						<option value="resolution">${t('Resolución ↓', 'Resolution ↓')}</option>
						<option value="size">${t('Peso ↓', 'File size ↓')}</option>
					</select>
				</label>
			`}
			<${ThumbnailSizes} />
		</div>

		${visibleCount === 0 ? html`<${EmptyState} />` : html`
			<div ref=${grid} id="images_container" class="grid gap-3 px-4 pb-4"
				style=${{
					paddingTop: (first ? top : 0) + 'px',
					paddingBottom: ((reset ? 0 : bottom) + 16) + 'px',
					'--thumbnail': `${thumbnailSize.value}px`,
					'--columns': String(preset.value[2]),
				}}>
				${mounted.map(imageUrl => html`
					<${ImageCard} key=${imageUrl} url=${imageUrl}
						onToggle=${(/** @type {MouseEvent | KeyboardEvent} */ e) => toggleImage(imageUrl, e.shiftKey)}
						onPreview=${() => (preview.value = imageUrl)}
					/>
				`)}
			</div>
		`}
		${preview.value && html`
			<${ImagePreview} url=${preview.value} onToggle=${toggleImage}
				onChange=${(/** @type {string} */ url) => (preview.value = url)} />
		`}
	`;
}

function Tab(/** @type {{ value: string, label: string, count: number | string }} */ { value, label, count }) {
	return html`
		<label class="gallery-tab">
			<input class="sr-only" type="radio" name="visibility" value=${value} checked=${tab.value === value}
				onChange=${() => (tab.value = value)} />
			${label}:
			<span class="tabular-nums">${count}</span>
		</label>
	`;
}

function ThumbnailSizes() {
	const nearest = preset.value[0];
	return html`
		<div class="thumbnail-sizes" role="group" aria-label=${t('Tamaño de miniaturas', 'Thumbnail size')}>
			${sizes.map(([size, name, count]) => {
				const cell = 18 / count;
				const label = t('Miniaturas', 'Thumbnails') + ' · ' + name;
				return html`
					<button type="button" title=${label} aria-label=${label} aria-pressed=${size === nearest}
						onClick=${() => (thumbnailSize.value = size)}>
						<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
							${Array.from({ length: count * count }, (_, i) => html`
								<rect x=${(i % count) * cell + 1} y=${Math.floor(i / count) * cell + 1}
									width=${cell - 2} height=${cell - 2} rx=${count === 1 ? 3 : 1} />
							`)}
						</svg>
					</button>
				`;
			})}
		</div>
	`;
}

function EmptyState() {
	const [title, detail, action] = emptyMessage();
	return html`
		<div class="flex flex-1 flex-col items-center justify-center gap-2 px-5 py-7 text-center text-slate-600 dark:text-slate-300" role="status">
			<div class="mb-1 grid size-14 place-items-center rounded-2xl bg-cobalt/10 text-cobalt dark:text-cobalt-soft">
				<${Icon} name=${tab.value === 'selected' ? 'check' : 'image'} size=${27} />
			</div>
			<h2 class="text-base font-semibold text-ink dark:text-slate-100">${title}</h2>
			${detail && html`<p class="m-0 max-w-xs text-[13px]">${detail}</p>`}
			${action}
		</div>
	`;
}

function emptyMessage() {
	if (scanStatus.value === 'unsupported') return [t('Página no compatible', 'Unsupported page'), t('Abre una web para ver sus imágenes.', 'Open a website to see its images.')];
	if (scriptError.value) return [t('Falta acceso a la página', 'Page access required'), t('Pulsa el botón de permisos para reintentar.', 'Click the permissions button to try again.')];
	if (tab.value === 'selected') return [
		t('Sin selección', 'No selection'), t('Selecciona imágenes en la galería para revisarlas aquí.', 'Select images in the gallery to review them here.'),
		html`<button id="browse_images" class="px-3" onClick=${() => (tab.value = 'matching')}>${t('Ver imágenes', 'View images')}</button>`,
	];
	if (scanStatus.value === 'scanning' && !allImages.value.length) return [t('Buscando imágenes…', 'Scanning for images…')];
	if (tab.value === 'filtered_out') return [t('Sin exclusiones', 'No exclusions'), t('Aquí aparecen las imágenes excluidas por los filtros.', 'Images excluded by your filters appear here.')];
	if (allImages.value.length) return [
		t('Sin coincidencias', 'No matches'), invalidRegex.value ? t('Corrige el patrón de búsqueda.', 'Fix the search pattern.') : t('Prueba otros filtros para ver más imágenes.', 'Try other filters to see more images.'),
		html`<button class="px-3" onClick=${clearFilters}>${t('Limpiar filtros', 'Clear filters')}</button>`,
	];
	return [
		t('Sin imágenes', 'No images'), t('Desplázate por la página y vuelve a buscar.', 'Scroll down the page and scan again.'),
		html`<button class="px-3" onClick=${() => loadImagesFromActiveTab()}>${t('Volver a buscar', 'Scan again')}</button>`,
	];
}
