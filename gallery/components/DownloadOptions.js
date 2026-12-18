// @ts-check
import html, { t, useLayoutEffect, useRef } from '../html.js';
import { extensionFor, originalName, planNames, slugify } from '../lib/naming.js';
import { activePage, downloadAsZip, folderName, newFileName, selectedImages } from '../state/data.js';
import { removeSpecialCharacters } from '../utils.js';

const tokens = [
	['{name}', t('Nombre original', 'Original name')],
	['{n}', t('Número en la selección', 'Selection number')],
	['{domain}', t('Dominio', 'Domain')],
	['{date}', t('Fecha de descarga', 'Download date')],
	['{title}', t('Título de página', 'Page title')],
];

function previewName() {
	const [url] = selectedImages.value;
	if (!url) return t('Elige una imagen para ver el nombre', 'Select an image to preview its name');
	const { folder, items } = planNames([url], {
		total: selectedImages.value.length,
		folder: folderName.value,
		rename: newFileName.value,
		page: activePage.value,
	});
	// The subfolder holds the archive, not the images inside it.
	const prefix = folder && !downloadAsZip.value ? `${folder}/` : '';
	const name = items[0].name || (downloadAsZip.value && (slugify(originalName(url), 120) || 'image'));
	if (!name) return prefix + t('Nombre original', 'Original name');
	const extension = extensionFor(url);
	return `${prefix}${name}${extension ? `.${extension}` : ''}`;
}

const editName = (/** @type {{ value: string }} */ field) => (/** @type {Event} */ event) => {
	const input = /** @type {HTMLInputElement} */ (event.currentTarget);
	const value = removeSpecialCharacters(input.value);
	if (input.value !== value) {
		const caret = removeSpecialCharacters(input.value.slice(0, input.selectionStart ?? 0)).length;
		input.value = value;
		input.setSelectionRange(caret, caret);
	}
	field.value = value;
};

export function DownloadOptions() {
	const folder = useRef(/** @type {HTMLInputElement | null} */ (null));
	const rename = useRef(/** @type {HTMLInputElement | null} */ (null));
	// The expanded fields precede the toggle in tab order.
	useLayoutEffect(() => folder.current?.focus({ preventScroll: true }), []);

	function insertToken(/** @type {string} */ token) {
		const input = rename.current;
		if (!input) return;
		input.focus({ preventScroll: true });
		input.setRangeText(token, input.selectionStart ?? 0, input.selectionEnd ?? 0, 'end');
		newFileName.value = input.value;
	}

	const preview = previewName();
	return html`
		<div id="save_options" class="mb-3 grid grid-cols-1 gap-2 border-b border-slate-200 pb-3 text-sm dark:border-edge">
			<div class="grid grid-cols-2 gap-2">
				<label class="flex-col items-stretch font-medium">
					${t('Subcarpeta', 'Subfolder')}
					<input ref=${folder} id="subfolder_name_input" type="text" class="font-normal" placeholder=${t('Descargas', 'Downloads')}
						value=${folderName} onInput=${editName(folderName)} />
				</label>
				<label class="flex-col items-stretch font-medium">
					${t('Renombrar', 'Rename')}
					<input ref=${rename} id="rename_pattern_input" type="text" class="font-normal" placeholder=${t('Nombre original', 'Original name')}
						value=${newFileName} onInput=${editName(newFileName)} />
				</label>
			</div>
			<div class="flex flex-wrap gap-1" role="group" aria-label=${t('Insertar en el nombre', 'Insert into file name')}>
				${tokens.map(([token, title]) => html`
					<button type="button" class="h-7 px-2 font-mono text-xs text-cobalt dark:text-cobalt-soft"
						data-token=${token} title=${title} onClick=${() => insertToken(token)}>${token}</button>
				`)}
			</div>
			<div class="flex gap-2 text-slate-600 dark:text-slate-300">
				<span class="shrink-0">${downloadAsZip.value ? t('En ZIP', 'In ZIP') : t('Vista previa', 'Preview')}</span>
				<output id="filename_preview" class="truncate font-medium text-ink dark:text-slate-100" title=${preview}>${preview}</output>
			</div>
		</div>
	`;
}
