// @ts-check
import html from '../html.js';
import '../../shared/icons.js';

const { paths: common } = globalThis.mediaDownloaderIcons;
const paths = {
	...common,
	system: 'M5 3.5h14A2.5 2.5 0 0 1 21.5 6v8a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 14V6A2.5 2.5 0 0 1 5 3.5ZM12 16.5v4m-4 0h8',
	light: 'M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
	dark: 'M21 13.5A9.25 9.25 0 1 1 10.5 3 7.5 7.5 0 0 0 21 13.5Z',
	up: 'm6 15 6-6 6 6',
	sort: 'M6 4v16m-3-3 3 3 3-3M11 5h10m-10 6h7m-7 6h4',
	preview: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6M7 10h6m-3-3v6',
	open: common.detach,
	copy: 'M11 8.5h7.5A2.5 2.5 0 0 1 21 11v7.5a2.5 2.5 0 0 1-2.5 2.5H11a2.5 2.5 0 0 1-2.5-2.5V11A2.5 2.5 0 0 1 11 8.5ZM5 15a2 2 0 0 1-2-2V5.5A2.5 2.5 0 0 1 5.5 3H13a2 2 0 0 1 2 2',
};

export function Icon(/** @type {{ name: keyof typeof paths, size?: number, class?: string }} */ { name, size = 18, class: className }) {
	return html`
		<svg class=${className} style="flex:none" width=${size} height=${size} viewBox="0 0 24 24" aria-hidden="true" fill="none"
			stroke="currentColor" stroke-width=${size < 18 ? 2.2 : 2} pointer-events="none" stroke-linecap="round" stroke-linejoin="round">
			<path d=${paths[name]} />
		</svg>
	`;
}
