// Placement and the sidebar trigger are needed even before the dialog is loaded.
function placeInstagramControls() {
    const left = localStorage.getItem('igdButtonSide') === 'start';
    document.querySelector('.md-ig-media-container')?.classList.toggle('md-ig-free-scroll', localStorage.getItem('igdPanelScroll') === 'free');
    for (const element of document.querySelectorAll('.md-ig-display-container,.md-ig-download-button,.md-ig-group-download-media')) {
        element.classList.toggle('md-ig-start',left);
    }
}

async function openInstagramSettings() {
    await loadInstagramFeature('settings');
    showInstagramPreferences();
}

(() => {
    const { svg: icon } = mediaDownloaderIcons;
    const NAV_ITEM_CLASS = 'md-ig-settings-nav-item';
    const RESERVED_SIDEBAR_PATHS = new Set([
        '/',
        '/search/',
        '/explore/',
        '/explore/tags/',
        '/reels/',
        '/reels/tv/',
        '/direct/',
        '/direct/inbox/',
        '/accounts/',
        '/about/',
        '/developer/',
        '/legal/',
        '/challenge/',
    ]);
    let updateQueued = false;

    function isSidebarProfileCandidate(link) {
        if (link.origin !== location.origin || RESERVED_SIDEBAR_PATHS.has(link.pathname) ||
            !/^\/[\w.]+\/?$/.test(link.pathname)) return false;
        const rect = link.getBoundingClientRect();
        const nearViewportEdge = rect.left < 100 || window.innerWidth - rect.right < 100;
        return nearViewportEdge && rect.width >= 40 && rect.height >= 48;
    }

    function findSidebarProfileLink() {
        const candidates = [...document.querySelectorAll('a[href]')].filter(isSidebarProfileCandidate);
        return candidates.find((link) => link.querySelector('img')) ?? candidates[0] ?? null;
    }

    function findNavigationContainer(profileLink) {
        let container = profileLink.parentElement;
        while (container && container !== document.body) {
            const rect = container.getBoundingClientRect();
            const nearViewportEdge = rect.left < 100 || window.innerWidth - rect.right < 100;
            if (container.children.length >= 5 && rect.height > 300 && nearViewportEdge) return container;
            container = container.parentElement;
        }
        return null;
    }

    function createSettingsNavItem() {
        const item = document.createElement('div');
        item.className = NAV_ITEM_CLASS;
        item.innerHTML = `
            <button type="button" class="md-ig-settings-nav-button" aria-label="${instagramText("Ajustes de descarga", "Downloader settings")}" title="${instagramText("Ajustes de descarga", "Downloader settings")}">
                ${icon('instagramDownload')}
                <span>${instagramText("Descargas", "Downloads")}</span>
            </button>`;
        item.querySelector('button').addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            openInstagramSettings().catch(reportInstagramLoadError);
        });
        return item;
    }

    function syncSettingsNavItem() {
        const existing = document.querySelector(`.${NAV_ITEM_CLASS}`);
        const profileLink = findSidebarProfileLink();
        const navigation = profileLink && findNavigationContainer(profileLink);
        const profileItem = navigation && findDirectChild(navigation, profileLink);
        if (!profileItem || !navigation) return;

        if (existing?.parentElement === navigation && profileItem.nextElementSibling === existing) return;
        existing?.remove();
        const item = createSettingsNavItem();
        const label = [...profileLink.querySelectorAll('span')].find(node =>
            !node.childElementCount && node.textContent.trim() && node.offsetWidth);
        if (label) matchInstagramType(item.querySelector('span'), label);
        profileItem.insertAdjacentElement('afterend', item);
    }

    function queueUpdate() {
        if (updateQueued || !chrome.runtime?.id) return;
        updateQueued = true;
        requestAnimationFrame(() => {
            updateQueued = false;
            syncSettingsNavItem();
        });
    }

    // The UI is injected at document_end. Build settings only on first use.
    const observer = new MutationObserver(() => {
        if (!document.querySelector('.' + NAV_ITEM_CLASS)) queueUpdate();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    navigation.addEventListener('currententrychange', queueUpdate);
    queueUpdate();
})();
