// Recover only broken profile covers. Keep the original image, link and accessible label.
(() => {
    const attempts = new WeakMap();
    const pending = new Set();
    const missing = new Set();
    const recent = new Map();

    function coverUrl(value) {
        if (typeof value !== 'string' || !value) return '';
        try {
            const url = new URL(value, location.origin);
            if (url.protocol === 'https:' && /(^|\.)(cdninstagram\.com|fbcdn\.net)$/.test(url.hostname)) {
                return url.href;
            }
        } catch {}
        return '';
    }

    function linkId(img) {
        const link = img.closest('a[href*="/stories/highlights/"]');
        return link?.pathname?.match(/^\/stories\/highlights\/(\d+)(?:\/|$)/)?.[1] || '';
    }

    function queue(img) {
        if (!img.isConnected || !img.complete || img.naturalWidth) return;
        if (!linkId(img) && !/historias? destacadas?|highlights? (?:cover|photo|story)|story highlight/i.test(img.alt)) return;
        if (!img.currentSrc && !img.src && !img.dataset.src && !img.dataset.srcset) return;
        img.dataset.mdIgCover = 'pending';
        // Parse the profile metadata once it is available, before document_idle.
        if (!pending.size) {
            if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', repair, { once: true });
            else requestAnimationFrame(repair);
        }
        pending.add(img);
    }

    function componentCover(img) {
        let detail;
        const receive = event => { detail = event.detail; };
        img.addEventListener('mediaDownloaderCover', receive);
        img.dispatchEvent(new Event('mediaDownloaderRequestCover', { bubbles: true }));
        img.removeEventListener('mediaDownloaderCover', receive);
        return typeof detail?.id === 'string' && /^\d+$/.test(detail.id) ? detail : null;
    }

    function identify(img) {
        if (!img.isConnected || !img.complete || img.naturalWidth) return;
        const link = linkId(img);
        const failed = img.currentSrc || img.src;
        const detail = componentCover(img);
        const id = link || detail?.id || '';
        const last = attempts.get(img);
        if (last && last.failed === failed && last.id === id) return;
        const srcset = img.srcset || img.dataset.srcset || '';
        const cached = recent.get(id);
        const sources = [img.src, img.dataset.src, ...srcset.split(',').map(s => s.trim().split(/\s/)[0])];
        if (cached?.failed === failed) sources.unshift(cached.url);
        if (id && detail?.id === id && Array.isArray(detail.urls)) sources.push(...detail.urls);
        const job = { img, link, id, failed, sources, path: location.pathname, tried: new Set() };
        attempts.set(img, job);
        return job;
    }

    function stillBroken(job) {
        const { img, link, failed } = job;
        return location.pathname === job.path && attempts.get(img) === job && img.isConnected && img.complete && !img.naturalWidth &&
            linkId(img) === link && (img.currentSrc || img.src) === failed;
    }

    function imageSources(media) {
        // The shorter edge determines the detail left after a square crop.
        const target = Math.ceil(80 * Math.max(2, devicePixelRatio));
        const edge = image => Math.min(image.width, image.height) || 0;
        return [...(media?.image_versions2?.candidates || [])]
            .sort((a, b) => {
                const x = edge(a), y = edge(b);
                return x >= target && y >= target ? x - y : y - x;
            })
            .map(image => image.url);
    }

    function coverSources(reel) {
        const cover = reel.cover_media;
        return [cover?.cropped_image_version?.url, cover?.thumbnail_src, reel.cover_media_cropped_thumbnail?.url,
            cover?.url, ...imageSources(cover)];
    }

    // The initial profile can already contain a second signed URL for this cover.
    function addPageSources(jobs) {
        const byId = new Map(jobs.filter(job => job.id).map(job => [job.id, job]));
        for (const script of document.querySelectorAll('script[type="application/json"]')) {
            const text = script.textContent;
            if (!text.includes('"cover_media') || text.length > 4000000) continue;
            let data;
            try { data = JSON.parse(text); } catch { continue; }
            const stack = [data];
            while (stack.length) {
                const node = stack.pop();
                if (!node || typeof node !== 'object') continue;
                if (node.cover_media || node.cover_media_cropped_thumbnail) {
                    const id = String(node.id ?? node.pk ?? '').replace(/^highlight:/, '');
                    if (!/^\d+$/.test(id)) continue;
                    const urls = coverSources(node);
                    const job = byId.get(id) || jobs.find(j => !j.id && j.failed && urls.includes(j.failed));
                    if (job) {
                        job.id = id;
                        job.sources.push(...urls);
                    }
                } else {
                    for (const value of Object.values(node)) if (value && typeof value === 'object') stack.push(value);
                }
            }
        }
    }

    async function restore(job, sources, lookup = false) {
        const { img } = job;
        for (const source of sources) {
            if (!stillBroken(job)) return;
            const url = coverUrl(source);
            if (!url || job.tried.has(url)) continue;
            job.tried.add(url);
            const probe = new Image();
            probe.referrerPolicy = img.referrerPolicy;
            probe.src = url;
            try { await probe.decode(); } catch { continue; }
            if (!stillBroken(job)) return;
            const currentId = !job.link && componentCover(img)?.id;
            if (currentId && currentId !== job.id) return;
            // Use the same request mode as the successful probe.
            mdTrace('highlight.restored', { attempts: job.tried.size });
            job.restored = url;
            img.removeAttribute('crossorigin');
            img.removeAttribute('srcset');
            img.src = url;
            return;
        }
        if (lookup && job.id && stillBroken(job)) {
            if (!missing.size) requestAnimationFrame(fetchMissing);
            mdTrace('highlight.missing', { attempts: job.tried.size }, null, 'warn');
            missing.add(job);
        }
    }

    function repair() {
        const jobs = [...pending].map(identify).filter(Boolean);
        pending.clear();
        if (!jobs.length) return;
        addPageSources(jobs);
        for (const job of jobs) {
            const sources = job.sources.filter(url => url && url !== job.failed);
            // Only retry the failed URL with a different request mode or as a last resort.
            if (job.img.hasAttribute('crossorigin') || !job.id) sources.push(job.failed);
            else job.tried.add(job.failed);
            void restore(job, sources, true);
        }
    }

    // Batch only unresolved covers. A slow alternate image must not block its neighbors.
    async function fetchMissing() {
        const jobs = [...missing].filter(stillBroken);
        missing.clear();
        if (!jobs.length || !navigator.onLine) return;
        const ids = [...new Set(jobs.map(job => job.id))];
        const reels = await getHighlightReels(ids, { previews: true }).catch(() => []);
        for (const job of jobs) {
            // The query may return neighboring reels in a different order.
            const reel = reels.find(node => String(node.id ?? node.pk).replace(/^highlight:/, '') === job.id);
            if (!reel) continue;
            const items = reel.items || [];
            const coverId = getMediaId(reel.cover_media?.media_id ?? reel.cover_media?.id);
            const available = items.filter(item => item.image_versions2?.candidates?.length);
            const item = available.find(item => coverId && getMediaId(item.pk ?? item.id) === coverId) || available[0];
            void restore(job, [...coverSources(reel), ...imageSources(item)]);
        }
    }

    function scan() {
        for (const img of document.images) {
            if (!img.complete || img.naturalWidth) continue;
            attempts.delete(img);
            queue(img);
        }
    }
    document.addEventListener('error', ({ target }) => {
        if (target instanceof HTMLImageElement) queue(target);
    }, true);
    document.addEventListener('load', ({ target }) => {
        if (!(target instanceof HTMLImageElement) || !target.hasAttribute('data-md-ig-cover')) return;
        const job = attempts.get(target);
        if (job?.restored && job.restored === (target.currentSrc || target.src)) {
            target.dataset.mdIgCover = 'ready';
            // React can remount the same row. Reuse only a verified URL for the same failed source.
            if (job.id) {
                recent.set(job.id, { failed: job.failed, url: job.restored });
                if (recent.size > 64) recent.delete(recent.keys().next().value);
            }
        } else {
            delete target.dataset.mdIgCover;
        }
        attempts.delete(target);
    }, true);
    window.addEventListener('online', scan);
    window.navigation?.addEventListener('navigatesuccess', () => {
        if (/^\/[\w.]+\/?$/.test(location.pathname)) scan();
    });
    scan();
})();
