// @ts-check
import { Component } from '/lib/preact.mjs';
import html, { t } from '../html.js';

export class ErrorBoundary extends Component {
	/** @type {{ error: Error | null }} */
	state = { error: null };

	static getDerivedStateFromError(/** @type {Error} */ error) {
		return { error: error instanceof Error ? error : new Error(String(error)) };
	}

	render() {
		const { error } = this.state;
		if (!error) return this.props.children;

		const message = error.message || t('Error desconocido', 'Unknown error');
		const details = error.stack || message;
		return html`
			<section role="alert" class="m-auto w-full max-w-lg p-4">
				<h2 class="text-lg font-semibold text-red-700 dark:text-red-300">${t('Error de MediaDownloader', 'MediaDownloader error')}</h2>
				<p class="break-words">${message}</p>
				<details class="mb-4">
					<summary class="cursor-pointer">${t('Detalles técnicos', 'Technical details')}</summary>
					<pre class="mt-2 max-h-48 overflow-auto rounded-lg bg-white p-3 text-xs whitespace-pre-wrap dark:bg-graphite-2">${details}</pre>
				</details>
				<div class="flex flex-wrap gap-2">
					<button class="bg-cobalt px-3 text-white hover:bg-cobalt-strong dark:bg-cobalt" onClick=${() => location.reload()}>
						${t('Recargar', 'Reload')}
					</button>
					<button class="px-3" onClick=${() => navigator.clipboard.writeText(details).catch(() => {})}>
						${t('Copiar error', 'Copy error')}
					</button>
				</div>
			</section>
		`;
	}
}
