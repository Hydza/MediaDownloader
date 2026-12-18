// @ts-check
import html, { t } from '../html.js';
import { Icon } from './Icon.js';

export function DownloadButton(
	/** @type {{ count: number, disabled: boolean; loading: boolean; loadingLabel?: string; zip?: boolean }} */ {
		count,
		disabled,
		loading,
		loadingLabel = '',
		zip = false,
		...props
	}
) {
	const tooltip = loading
		? zip
			? t('Mantén abierta esta ventana hasta guardar el ZIP.', 'Keep this window open until the ZIP is saved.')
			: t('Puedes cerrar la ventana durante la descarga.', 'You can close this window during the download.')
		: disabled
			? t('Elige las imágenes para descargar', 'Select images to download')
			: zip
				? t('Guardar en ZIP (Ctrl+Enter)', 'Save as ZIP (Ctrl+Enter)')
				: t('Descargar selección (Ctrl+Enter)', 'Download selection (Ctrl+Enter)');

	const label = zip ? t('Descargar ZIP', 'Download ZIP') : t('Descargar', 'Download');
	const countLabel = `${count} ${count === 1 ? t('imagen', 'image') : t('imágenes', 'images')}`;
	return html`
		<button
			class="flex h-11 min-w-0 items-center justify-center gap-1.5 bg-cobalt px-2 font-semibold text-nowrap text-white tabular-nums
				enabled:hover:bg-cobalt-strong enabled:active:bg-cobalt-strong disabled:hover:bg-cobalt min-[460px]:min-w-[164px] min-[460px]:gap-2 min-[460px]:px-5
				dark:bg-cobalt dark:enabled:hover:bg-cobalt-strong dark:disabled:hover:bg-cobalt"
			type="button"
			disabled=${disabled || loading}
			title=${tooltip}
			aria-busy=${loading}
			aria-label=${loading ? loadingLabel || t('Iniciando…', 'Starting…') : count ? `${label} (${countLabel})` : label}
			...${props}
		>
			<${Icon} name=${zip ? 'archive' : 'download'} />
			${loading
				? loadingLabel || t('Iniciando…', 'Starting…')
				: `${t('Descargar', 'Download')} (${count})`}
		</button>
	`;
}
