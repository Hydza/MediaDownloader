// Read post, cover and story owner data from the page only on demand.
(() => {
    if (window.__mediaDownloaderPageData) return;
    window.__mediaDownloaderPageData = true;
    function* componentProps(target) {
        const key = Object.keys(target).find(name => name.startsWith('__reactFiber$'));
        let fiber = key && target[key];
        for (let depth = 0; fiber && depth < 18; depth++, fiber = fiber.return) {
            if (fiber.memoizedProps) yield fiber.memoizedProps;
        }
    }

    // A MediaSource URL belongs to the original player. Only return media
    // fields from that player's component, never messages or sibling players.
    document.addEventListener('mediaDownloaderRequestVideo', ({ target }) => {
        if (!(target instanceof HTMLVideoElement)) return;
        for (const props of componentProps(target)) {
            for (const video of [props, props.video, props.videoData, props.media, props.attachment,
                props.attachment?.media, props.item?.media]) {
                if (!video) continue;
                const versions = Array.isArray(video.video_versions) ? video.video_versions : [];
                const urls = [video.video_url, video.browser_native_hd_url, video.playable_url_quality_hd,
                    video.browser_native_sd_url, video.playable_url];
                const manifest = video.video_dash_manifest || video.dash_manifest;
                if (!versions.length && !urls.some(Boolean) && !manifest) continue;
                const detail = {
                    versions: versions.slice(0, 12).filter(Boolean).map(({ url, width, height }) => ({ url, width, height })),
                    urls: urls.filter(url => typeof url === 'string'),
                    manifest: typeof manifest === 'string' && manifest.length <= 512000 ? manifest : '',
                    hasAudio: video.has_audio,
                };
                target.dispatchEvent(new CustomEvent('mediaDownloaderVideo', { detail }));
                return;
            }
        }
    });

    // Feed articles may have no permalink. Look only at the requested
    // component's ancestors to avoid pulling a neighboring post from React.
    document.addEventListener('mediaDownloaderRequestPost', ({ target }) => {
        if (!(target instanceof HTMLElement)) return;
        for (const props of componentProps(target)) {
            const code = props?.queryReference?.code ?? props?.post?.code ?? props?.media?.code;
            if (typeof code !== 'string' || !/^[\w-]+$/.test(code)) continue;
            target.dispatchEvent(new CustomEvent('mediaDownloaderPost', { detail: code }));
            return;
        }
    });

    // Read only the requested post, never the surrounding feed or React tree.
    document.addEventListener('mediaDownloaderRequestPostData', ({ target, detail }) => {
        if (!(target instanceof HTMLElement) || typeof detail !== 'string') return;
        for (const props of componentProps(target)) {
            for (const post of [props.post, props.media, props.queryReference, props.node, props.item, props.data?.shortcode_media]) {
                if ((post?.code ?? post?.shortcode) !== detail) continue;
                if (!(post.carousel_media || post.image_versions2 || post.video_versions ||
                    post.edge_sidecar_to_children || post.display_url || post.video_url)) continue;
                target.dispatchEvent(new CustomEvent('mediaDownloaderPostData', { detail: post }));
            }
        }
    });

    // Some profile layouts use a button with no link. Only inspect its own
    // component ancestry, never a sibling or a list of other highlights.
    document.addEventListener('mediaDownloaderRequestCover', ({ target }) => {
        if (!(target instanceof HTMLImageElement)) return;
        for (const props of componentProps(target)) {
            for (const reel of [props, props.reel, props.highlight, props.highlightReel, props.node, props.data]) {
                if (!reel) continue;
                const raw = String(reel.id ?? reel.pk ?? '');
                if (!raw.startsWith('highlight:') && !reel.cover_media && reel.reel_type !== 'highlight_reel') continue;
                const id = raw.replace(/^highlight:/, '');
                if (!/^\d+$/.test(id)) continue;
                const cover = reel.cover_media;
                const urls = [cover?.cropped_image_version?.url, cover?.thumbnail_src,
                    reel.cover_media_cropped_thumbnail?.url, cover?.image_versions2?.candidates?.[0]?.url];
                target.dispatchEvent(new CustomEvent('mediaDownloaderCover', { detail: { id, urls } }));
                return;
            }
        }
    });

    function findOwner(username) {
        const ids = new Set();
        const visited = new Set();
        const stack = [];
        const roots = new Set(document.querySelectorAll('section, main, video'));
        const anchor = [...document.querySelectorAll('a[href]')].find((link) => {
            try {
                return new URL(link.href, location.origin).pathname.toLowerCase() === `/${username}/`;
            } catch {
                return false;
            }
        });
        let parent = anchor;
        for (let i = 0; parent && i < 10; i++, parent = parent.parentElement) roots.add(parent);
        for (const element of roots) {
            for (const key of Object.keys(element)) {
                if (key.startsWith('__reactFiber$') || key.startsWith('__reactProps$')) stack.push(element[key]);
            }
        }
        for (const script of document.querySelectorAll('script[type="application/json"]')) {
            const text = script.textContent || '';
            if (text.length > 1000000 || !text.toLowerCase().includes(username)) continue;
            try {
                stack.push(JSON.parse(text));
            } catch {}
        }
        while (stack.length && visited.size < 5000) {
            const node = stack.pop();
            if (!node || typeof node !== 'object' || visited.has(node) || node.nodeType) continue;
            visited.add(node);
            try {
                // Validate both values on the same object, including when ads are present.
                if (typeof node.username === 'string' && node.username.toLowerCase() === username) {
                    const id = String(node.pk ?? node.id ?? node.userId ?? '');
                    if (/^\d+$/.test(id)) ids.add(id);
                }
                const keys =
                    typeof node.tag === 'number' && 'memoizedProps' in node
                        ? ['memoizedProps', 'pendingProps', 'memoizedState', 'child', 'sibling', 'return']
                        : Object.keys(node);
                for (const key of keys) {
                    const value = node[key];
                    if (value && typeof value === 'object') stack.push(value);
                }
            } catch {}
        }
        // Conflicting identities must fall back to the existing lookup rather than guess.
        return ids.size === 1 ? [...ids][0] : '';
    }
    window.addEventListener('mediaDownloaderRequestStoryOwner', (event) => {
        const { username, requestId } = event.detail ?? {};
        if (typeof username !== 'string' || typeof requestId !== 'string') return;
        const expected = username.toLowerCase();
        function respond(attempt) {
            const parts = location.pathname.split('/').filter(Boolean);
            if (parts[0] !== 'stories' || parts[1]?.toLowerCase() !== expected || expected === 'highlights') return;
            const id = findOwner(expected);
            if (!id && attempt < 2) return setTimeout(() => respond(attempt + 1), 150);
            window.dispatchEvent(new CustomEvent('mediaDownloaderStoryOwnerResult', { detail: { username, requestId, id } }));
        }
        respond(0);
    });
})();
