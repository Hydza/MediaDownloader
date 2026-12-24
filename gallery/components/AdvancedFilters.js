// @ts-check
import html, { t, useEffect, useRef } from '../html.js';
import { setToCheckboxValue } from '../utils.js';

import noUiSlider from '/lib/nouislider.mjs';
import { Checkbox } from './Checkbox.js';
import {
	excludeNoise,
	clearFilters,
	defaults,
	filterMaxHeight,
	filterMaxHeightEnabled,
	filterMaxWidth,
	filterMaxWidthEnabled,
	filterMinHeight,
	filterMinHeightEnabled,
	filterMinWidth,
	filterMinWidthEnabled,
	hideErroredImages,
	includeCanvas,
	includeLoadedResources,
	loadImagesFromActiveTab,
	onlyImagesFromLinks,
	onlyUniqueImages,
	orientation,
	tab,
} from '../state/data.js';

const dimensions = {
	width: { min: filterMinWidth, max: filterMaxWidth, minEnabled: filterMinWidthEnabled, maxEnabled: filterMaxWidthEnabled },
	height: { min: filterMinHeight, max: filterMaxHeight, minEnabled: filterMinHeightEnabled, maxEnabled: filterMaxHeightEnabled },
};

function showFilterResults() {
	if (tab.value === 'selected') tab.value = 'matching';
}

export function AdvancedFilters() {
	return html`
		<div class="advanced-filters mx-4 mt-2 overflow-y-auto rounded-xl bg-paper px-3 py-2.5 text-[13px] dark:bg-graphite"
			onChange=${showFilterResults}>
			<div class="mb-2 flex flex-wrap items-center gap-1.5">
				<div role="radiogroup" aria-label=${t('Orientación', 'Orientation')} class="flex flex-wrap gap-1">
					${['any', 'landscape', 'portrait', 'square'].map((shape) => html`
						<label class="shape-filter">
							<input class="sr-only" type="radio" name="orientation" value=${shape}
								checked=${orientation.value === shape}
								onChange=${() => {
									orientation.value = shape;
									tab.value = 'matching';
								}} />
							${shape !== 'any' && html`<span aria-hidden="true" class=${shape}></span>`}
							${({any:t('Todas', 'All'),landscape:t('Horizontal', 'Landscape'),portrait:t('Vertical', 'Portrait'),square:t('Cuadrada', 'Square')})[shape]}
						</label>
					`)}
				</div>
				<button type="button" class="ml-auto bg-transparent px-2 font-semibold text-cobalt dark:bg-transparent dark:text-cobalt-soft"
					onClick=${clearFilters}>${t('Limpiar filtros', 'Clear filters')}</button>
			</div>
			<${Checkbox} id="exclude_noise" class="py-1 gap-2" checked=${excludeNoise.value} onChange=${setToCheckboxValue(excludeNoise)}>
				${t('Excluir imágenes pequeñas y tiras', 'Exclude small images and strips')}
			<//>
			<p class="noise-detail">${t('Lado menor de 48 px, peso conocido inferior a 1 KB o proporción superior a 6:1 en cualquier dirección.',
				'Side under 48 px, known size under 1 KB or aspect ratio over 6:1 in either direction.')}</p>
			<table class="w-full tabular-nums">
				<colgroup>
					<col class="w-10" />
					<col class="w-22" />
					<col />
					<col class="w-18" />
				</colgroup>

				<tbody>
					<${DimensionFilter} dimension="width" />
					<${DimensionFilter} dimension="height" />
				</tbody>
			</table>

			<div class="mt-1 flex flex-wrap gap-x-3">
				<${Checkbox}
					class="py-1"
					title=${t('Conservar la versión con mejor resolución y formato', 'Keep the version with the best resolution and format')}
					checked=${onlyUniqueImages.value}
					onChange=${setToCheckboxValue(onlyUniqueImages)}
				>
					${t('Sin duplicados', 'No duplicates')}
				<//>

				<${Checkbox}
					class="py-1"
					title=${t('Mostrar solo imágenes enlazadas directamente', 'Show only directly linked images')}
					checked=${onlyImagesFromLinks.value}
					onChange=${setToCheckboxValue(onlyImagesFromLinks)}
				>
					${t('Solo enlaces', 'Links only')}
				<//>

				<${Checkbox}
					class="py-1"
					title=${t('Ocultar las imágenes que no cargaron', 'Hide images that failed to load')}
					checked=${hideErroredImages.value}
					onChange=${setToCheckboxValue(hideErroredImages)}
				>
					${t('Ocultar errores', 'Hide errors')}
				<//>
			</div>

			<div class="flex flex-wrap gap-x-3">
				<${Checkbox}
					class="py-1"
					title=${t('Incluir imágenes precargadas, ocultas y de fondos CSS', 'Include preloaded, hidden and CSS background images')}
					checked=${includeLoadedResources.value}
					onChange=${rescanWith(includeLoadedResources)}
				>
					${t('Recursos cargados', 'Loaded resources')}
				<//>

				<${Checkbox}
					class="py-1"
					title=${t('Capturar el contenido de canvas en PNG al buscar manualmente.', 'Capture canvas content as PNG during manual scans.')}
					checked=${includeCanvas.value}
					onChange=${rescanWith(includeCanvas)}
				>
					${t('Capturar canvas', 'Capture canvas')}
				<//>
			</div>
		</div>
	`;
}

const rescanWith = (/** @type {{ value: boolean }} */ option) => (/** @type {Event} */ e) => {
	setToCheckboxValue(option)(e);
	void loadImagesFromActiveTab();
};

function DimensionFilter(/** @type {{ dimension: keyof typeof dimensions }} */ { dimension }) {
	const { min, max, minEnabled, maxEnabled } = dimensions[dimension];
	const sliderRef = useRef(/** @type {import('/lib/nouislider.mjs').target | null} */ (null));
	const minLabel = t(dimension === 'width' ? 'Ancho mínimo' : 'Alto mínimo', `Minimum ${dimension}`);
	const maxLabel = t(dimension === 'width' ? 'Ancho máximo' : 'Alto máximo', `Maximum ${dimension}`);

	useEffect(() => {
		if (!sliderRef.current) return;
		const slider = noUiSlider.create(sliderRef.current, {
			behaviour: 'extend-tap',
			connect: true,
			range: { min: defaults[`filter_min_${dimension}`], max: defaults[`filter_max_${dimension}`] },
			step: 10,
			start: [min.value, max.value],
			handleAttributes: [
				{ 'aria-label': minLabel },
				{ 'aria-label': maxLabel },
			],
		});
		slider.on('update', (_values, _handle, [low, high]) => {
			min.value = Math.trunc(low);
			max.value = Math.trunc(high);
		});
		slider.on('change', showFilterResults);
		return () => slider.destroy();
	}, [dimension]);

	useEffect(() => {
		const slider = sliderRef.current?.noUiSlider;
		if (!slider) return;
		slider.enable();
		if (!minEnabled.value) slider.disable(0);
		if (!maxEnabled.value) slider.disable(1);
		if (!minEnabled.value && !maxEnabled.value) slider.disable();
	}, [minEnabled.value, maxEnabled.value]);

	return html`
		<tr>
			<td class="pb-0.5">${dimension === 'width' ? t('Ancho', 'Width') : t('Alto', 'Height')}:</td>
			<td>
				<label class="flex justify-end text-nowrap" title=${t('Valor mínimo', 'Minimum value')}>
					<small>${min}px ≤</small>
					<input type="checkbox" aria-label="${minLabel}: ${min.value} px" checked=${minEnabled} onChange=${setToCheckboxValue(minEnabled)} />
				</label>
			</td>
			<td class="px-4 py-1.5"><div ref=${sliderRef}></div></td>
			<td>
				<label class="flex text-nowrap" title=${t('Valor máximo', 'Maximum value')}>
					<input type="checkbox" aria-label="${maxLabel}: ${max.value} px" checked=${maxEnabled} onChange=${setToCheckboxValue(maxEnabled)} />
					<small>≤ ${max}px</small>
				</label>
			</td>
		</tr>
	`;
}
