// @ts-check
import html, { t, effect, useEffect } from '../html.js';

import {
	activePage,
	initialize,
	initialized,
	liveScan,
	pauseLiveScan,
	loadImagesFromActiveTab,
	reloadImagesWhenPageLoads,
	scanStatus,
} from '../state/data.js';
import { ErrorBoundary } from './ErrorBoundary.js';
import { Footer } from './Footer.js';
import { Header } from './Header.js';
import { Images } from './Images.js';
import { sourceWindowId } from '../../shared/source-window.js';
import { useTheme } from '../hooks/useTheme.js';

export function App() {
	return html`<${ErrorBoundary}><${AppWithoutErrorBoundary} /><//>`;
}

function AppWithoutErrorBoundary() {
	useTheme();

	useEffect(() => {
		let disposed = false;
		function loadActivatedTab(/** @type {{ windowId: number, tabId: number }} */ { windowId, tabId }) {
			if (windowId !== sourceWindowId) return;
			if (activePage.peek().tabId !== tabId) pauseLiveScan();
			void loadImagesFromActiveTab();
		}

		// Unchanged frames return immediately without reading layout or CSS.
		let liveScanRunning = false;
		let liveTimer = 0;
		async function tick() {
			if (document.hidden || window.frameElement?.hidden || !liveScan.peek() || liveScanRunning) return;
			liveScanRunning = true;
			try {
				await loadImagesFromActiveTab({ live: true });
			} finally {
				liveScanRunning = false;
			}
		}
		function pause() {
			clearInterval(liveTimer);
			liveTimer = 0;
			pauseLiveScan();
		}
		function syncTimer() {
			if (document.hidden || window.frameElement?.hidden || !liveScan.peek()) return pause();
			if (!liveTimer) liveTimer = window.setInterval(tick, 2000);
		}
		const stop = effect(() => {
			if (!initialized.value) return;
			if (liveScan.value) syncTimer();
			else pause();
		});
		document.addEventListener('visibilitychange', resumeGallery);
		window.addEventListener('mediadownloader-pause', pause);
		window.addEventListener('pagehide', pause);

		void initialize().then(() => {
			if (disposed) return;
			window.addEventListener('mediadownloader-resume', resumeGallery);
			chrome.tabs.onUpdated.addListener(reloadImagesWhenPageLoads);
			chrome.tabs.onActivated.addListener(loadActivatedTab);
			void loadImagesFromActiveTab();
		});

		function resumeGallery() {
			if (!initialized.peek()) return;
			syncTimer();
			if (!document.hidden && !window.frameElement?.hidden) {
				// Two live scans must not overlap: the second would find nothing new and discard the first.
				if (liveScan.peek() && scanStatus.peek() === 'done') void tick();
				else void loadImagesFromActiveTab();
			}
		}

		return () => {
			window.removeEventListener('mediadownloader-resume', resumeGallery);
			disposed = true;
			stop();
			pause();
			document.removeEventListener('visibilitychange', resumeGallery);
			window.removeEventListener('mediadownloader-pause', pause);
			window.removeEventListener('pagehide', pause);
			chrome.tabs.onUpdated.removeListener(reloadImagesWhenPageLoads);
			chrome.tabs.onActivated.removeListener(loadActivatedTab);
		};
	}, []);

	if (!initialized.value) {
		return html`<div class="p-4">${t('Iniciando…', 'Starting…')}</div>`;
	}

	return html`
		<${Header} class="sticky top-0 z-10 bg-white dark:bg-graphite-2" />

		<${Images} />

		<${Footer}
			class="sticky bottom-0 z-10 mt-auto border-t border-slate-200 bg-white px-4 py-3 dark:border-edge dark:bg-graphite-2"
		/>
	`;
}
