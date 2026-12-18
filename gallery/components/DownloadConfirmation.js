// @ts-check
import html, { t, useLayoutEffect, useRef } from '../html.js';
import { Checkbox } from './Checkbox.js';

export function DownloadConfirmation(
	/** @type {{ numberOfImages: number; onCheckboxChange: (e: Event) => void; onClose: () => void; onConfirm: () => void; }} */ {
		numberOfImages,
		onCheckboxChange,
		onClose,
		onConfirm,
		...props
	}
) {
	const cancel = useRef(/** @type {HTMLButtonElement | null} */ (null));
	useLayoutEffect(() => cancel.current?.focus({ preventScroll: true }), []);

	return html`
		<div role="group" aria-labelledby="confirm_download" aria-describedby="download_hint" ...${props}>
			<strong id="confirm_download">${t(`¿Descargar ${numberOfImages} archivos individuales?`, `Download ${numberOfImages} individual files?`)}</strong>
			<p id="download_hint" class="mt-1 mb-3 text-sm text-slate-600 dark:text-slate-300">
				${t('El navegador puede pedirte una ubicación para cada archivo. Para guardarlos juntos, cancela y elige ZIP.', 'Your browser may ask where to save each file. To save them together, cancel and choose ZIP.')}
			</p>
			<div class="flex flex-wrap items-center justify-end gap-2">
				<${Checkbox} class="mr-auto text-sm" onChange=${onCheckboxChange}>${t('No preguntar de nuevo', 'Do not ask again')}<//>

				<button ref=${cancel} type="button" class="h-10 px-3" value="Cancel" onClick=${onClose}>${t('Cancelar', 'Cancel')}</button>

				<button
					id="confirm_download_button"
					type="button"
					class="h-10 bg-cobalt px-3 font-semibold text-white hover:bg-cobalt-strong dark:bg-cobalt dark:hover:bg-cobalt-strong"
					onClick=${() => {
						onClose();
						onConfirm();
					}}
				>
					${t('Descargar archivos', 'Download files')}
				</button>
			</div>
		</div>
	`;
}
