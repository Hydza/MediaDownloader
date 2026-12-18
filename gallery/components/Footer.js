// @ts-check
import html, { t, useEffect, useRef, useSignal } from '../html.js';
import { Icon } from './Icon.js';

import { setToCheckboxValue, setToInvertedCheckboxValue, toggle } from '../utils.js';
import * as actions from '../state/actions.js';
import { Checkbox } from './Checkbox.js';
import { selectionSize, downloadAsZip, folderName, newFileName, selectedImages, showDownloadConfirmation } from '../state/data.js';
import { DownloadButton } from './DownloadButton.js';
import { DownloadConfirmation } from './DownloadConfirmation.js';
import { DownloadOptions } from './DownloadOptions.js';

const MiB = 1024 ** 2;
const zipWarningBytes = 0.9 * globalThis.MediaDownloaderZip.maxBytes;

export function Footer(/** @type {Object} */ props) {
	const optionsOpen = useSignal(false);
	const optionsButton = useRef(/** @type {HTMLButtonElement | null} */ (null));
	const downloadIsInProgress = useSignal(false);
	const downloadConfirmationIsShown = useSignal(false);
	const zipProgress = useSignal('');
	const count = selectedImages.value.length;
	const { bytes, unknown } = selectionSize.value;
	const mb = (bytes / MiB).toLocaleString(document.documentElement.lang, { maximumFractionDigits: 2 });
	const estimate = bytes ? (bytes < 0.01 * MiB ? t('< 0,01', '< 0.01') : mb) + ' MiB' : unknown ? '—' : '0 MiB';
	const nearLimit = downloadAsZip.value && bytes >= zipWarningBytes;
	const customNames = Boolean(folderName.value || newFileName.value);

	useEffect(() => {
		if (count < 2) downloadConfirmationIsShown.value = false;
	}, [count]);

	function maybeDownloadImages() {
		if (downloadAsZip.value) {
			void zipImages();
		} else if (showDownloadConfirmation.value && selectedImages.value.length > 1) {
			downloadConfirmationIsShown.value = true;
		} else {
			downloadImages();
		}
	}

	async function downloadImages() {
		downloadIsInProgress.value = true;
		try {
			await actions.downloadImages(selectedImages.value);
		} finally {
			downloadIsInProgress.value = false;
		}
	}

	async function zipImages() {
		const images = selectedImages.value;
		// Set before the first await so a second click cannot start another ZIP while the prompt is open
		downloadIsInProgress.value = true;
		try {
			zipProgress.value = `ZIP 0/${images.length}…`;
			await actions.downloadZip(images, { onProgress: (done, total) => (zipProgress.value = `ZIP ${done}/${total}…`) });
		} catch (error) {
			actions.showDownloadError(t('No se pudo crear el ZIP.', 'Could not create the ZIP.'));
			console.warn('Could not create the ZIP file:', error);
		} finally {
			downloadIsInProgress.value = false;
			zipProgress.value = '';
		}
	}

	useEffect(() => {
		function onKeyDown(/** @type {KeyboardEvent} */ e) {
			if (!(e.ctrlKey || e.metaKey) || e.key !== 'Enter' || e.defaultPrevented || e.isComposing) return;
			if (document.querySelector('dialog[open]')) return;
			e.preventDefault();
			if (e.repeat || !selectedImages.value.length || downloadIsInProgress.value || downloadConfirmationIsShown.value) return;
			maybeDownloadImages();
		}
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, []);

	function closeOnEscape(/** @type {KeyboardEvent} */ event) {
		if (event.key !== 'Escape' || event.isComposing || (!optionsOpen.value && !downloadConfirmationIsShown.value)) return;
		event.stopPropagation();
		event.preventDefault();
		if (downloadConfirmationIsShown.value) {
			downloadConfirmationIsShown.value = false;
		} else {
			optionsOpen.value = false;
			optionsButton.current?.focus();
		}
	}

	return html`
		<footer ...${props} onKeyDown=${closeOnEscape}>
			${actions.downloadError.value && html`
				<p class="mt-0 mb-2 text-sm text-red-700 dark:text-red-300" role="alert">${actions.downloadError}</p>
			`}
			${actions.downloadNotice.value && html`
				<p class="mt-0 mb-2 text-sm text-green-700 dark:text-green-400" role="status">${actions.downloadNotice}</p>
			`}
			${
				downloadConfirmationIsShown.value
					? html`
							<${DownloadConfirmation}
								numberOfImages=${count}
								onCheckboxChange=${setToInvertedCheckboxValue(showDownloadConfirmation)}
								onClose=${() => (downloadConfirmationIsShown.value = false)}
								onConfirm=${downloadImages}
							/>
						`
					: html`
							${optionsOpen.value && html`<${DownloadOptions} />`}
							<div class="download-row">
								<div class="estimate" role="status">
									${t('Tamaño estimado', 'Estimated size')}: <strong>${estimate}</strong>
									${unknown > 0 && html`<span> · ${unknown} ${t('sin peso conocido', 'unknown size')}</span>`}
								</div>
								${nearLimit && html`<div class="zip-warning" role="status">${t('ZIP de gran tamaño. Divide la selección para mantener cada archivo por debajo de 640 MiB.', 'Large ZIP. Split your selection to keep each archive under 640 MiB.')}</div>`}
								<button
									ref=${optionsButton}
									type="button"
									class="mr-auto flex h-11 shrink-0 items-center gap-1.5 px-2 font-medium min-[460px]:px-3 ${optionsOpen.value || customNames
										? 'bg-cobalt/10 text-cobalt dark:bg-cobalt-soft/15 dark:text-cobalt-soft'
										: 'bg-transparent text-slate-600 dark:bg-transparent dark:text-slate-300'}"
									title=${t('Opciones', 'Options')}
									aria-label=${t('Opciones', 'Options')}
									aria-expanded=${optionsOpen.value}
									aria-controls=${optionsOpen.value ? 'save_options' : undefined}
									onClick=${toggle(optionsOpen)}
								>
									<${Icon} name="folder" />
									<span class="hidden min-[460px]:inline">${t('Opciones', 'Options')}</span>
									<${Icon} name="up" size=${14} class=${optionsOpen.value ? 'rotate-180' : ''} />
								</button>
								<${Checkbox}
									id="download_as_zip"
									class="h-11 shrink-0 gap-1.5 text-sm font-medium"
									title=${t('Guarda la selección en un ZIP. Mantén abierta la ventana hasta terminar.', 'Save the selection as a ZIP. Keep the window open until it finishes.')}
									checked=${downloadAsZip.value}
									disabled=${downloadIsInProgress.value}
									onChange=${setToCheckboxValue(downloadAsZip)}
								>
									ZIP
								<//>
								<${DownloadButton}
									id="download_button"
									count=${count}
									disabled=${count === 0}
									loading=${downloadIsInProgress.value}
									loadingLabel=${zipProgress.value}
									zip=${downloadIsInProgress.value ? Boolean(zipProgress.value) : downloadAsZip.value}
									onClick=${maybeDownloadImages}
								/>
							</div>
						`
			}
		</footer>
	`;
}
