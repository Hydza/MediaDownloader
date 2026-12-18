const IG_POST_ROOT_QUERY_DOC_ID = '27852811784380813';

function convertToPostId(shortcode) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let id = 0n;
    for (const character of canonicalPostCode(shortcode)) id = id * 64n + BigInt(alphabet.indexOf(character));
    return String(id);
}

// A failing post query must not disable the separate story queries.
let retryPostQueryAt = 0;

function extractPostSlide(slide) {
    if (!slide) return null;
    // Embedded GraphQL items sometimes use display_url and video_url instead
    // of the candidate lists returned by the media info endpoint.
    const source = (url) => url ? [{ url, ...slide.dimensions }] : [];
    const media = extractMediaData({
        ...slide,
        pk: slide.pk ?? slide.id,
        media_type: slide.is_video ? 2 : slide.media_type,
        image_versions2: slide.image_versions2 ?? { candidates: source(slide.display_url) },
        video_versions: slide.video_versions ?? source(slide.video_url),
    });
    if (!media || !POST_CDN.test(media.url)) return null;
    // The preview is at most 480 CSS pixels wide. Keep the highest-quality
    // source for downloads without loading it for every tile in a carousel.
    if (!media.isVideo && Array.isArray(slide.image_versions2?.candidates)) {
        let width = media.width;
        for (const candidate of slide.image_versions2.candidates) {
            if (candidate?.width >= 960 && candidate.width < width && POST_CDN.test(candidate.url)) {
                media.previewUrl = candidate.url;
                width = candidate.width;
            }
        }
    }
    if (media.previewUrl && !POST_CDN.test(media.previewUrl)) media.previewUrl = '';
    if (media.dash && (!POST_CDN.test(media.dash.videoUrl) ||
        (media.dash.audioUrl && !POST_CDN.test(media.dash.audioUrl)))) media.dash = null;
    return media;
}

function parsePost(item, shortcode) {
    if (!item) return null;
    const code = item.code ?? item.shortcode;
    // Private permalinks may append a suffix to the canonical media code.
    if (code && code !== shortcode) {
        const id = getMediaId(item.pk ?? item.id);
        if (!matchesPostCode(code, shortcode) || (id && id !== convertToPostId(code))) return null;
    }
    const sidecar = item.edge_sidecar_to_children;
    const children = item.carousel_media ?? (Array.isArray(sidecar?.edges) ? sidecar.edges.map(edge => edge?.node) : null);
    if (!children && (item.media_type === 8 || item.__typename === 'GraphSidecar')) return null;
    const slides = Array.isArray(children) ? children : [item];
    const media = slides.map(extractPostSlide).filter(Boolean);
    if (!media.length) return null;
    const total = Math.max(slides.length, Number(item.carousel_media_count ?? sidecar?.count) || 0);
    return {
        type: DOWNLOAD_FILENAME_SCOPES.POST,
        id: String(item.pk ?? item.id ?? convertToPostId(shortcode)).split('_')[0],
        date: item.taken_at ?? item.taken_at_timestamp,
        title: item.caption?.text?.split('\n')[0] || '',
        user: { username: item.user?.username || item.owner?.username || '' },
        media,
        total,
        partial: media.length < total,
        originals: media.length === total && media.every((file, index) => {
            const slide = slides[index];
            return !file.isVideo && slide.original_width > 0 && slide.original_height > 0 &&
                file.width >= slide.original_width && file.height >= slide.original_height;
        }),
    };
}

function readLoadedPost(root, shortcode, componentsOnly = false) {
    let best = null;
    const canonical = canonicalPostCode(shortcode);
    function consider(item) {
        if (!matchesPostCode(item?.code ?? item?.shortcode, shortcode)) return;
        const post = parsePost(item, shortcode);
        if (post && (!best || post.media.length > best.media.length ||
            (post.media.length === best.media.length && post.originals && !best.originals))) best = post;
    }

    // The post data may be attached to the image component inside the article.
    if (root instanceof HTMLElement && root.isConnected) {
        const receive = event => consider(event.detail);
        for (const anchor of [root, postControls.getVisiblePostMedia(root)]) {
            if (!anchor) continue;
            anchor.addEventListener('mediaDownloaderPostData', receive);
            // MAIN replies synchronously on this element, including after lazy injection.
            for (const detail of new Set([shortcode, canonical])) {
                anchor.dispatchEvent(new CustomEvent('mediaDownloaderRequestPostData', { bubbles: true, detail }));
            }
            anchor.removeEventListener('mediaDownloaderPostData', receive);
            if (best?.originals) break;
        }
    }
    if (componentsOnly || (best && !best.partial)) return best;

    // Direct page loads can include several posts in the same JSON payload.
    for (const script of document.querySelectorAll('script[type="application/json"]')) {
        const text = script.textContent;
        if (!text || text.length > 5000000 ||
            !(text.includes('"' + canonical + '"') || (canonical !== shortcode && text.includes('"' + shortcode + '"')))) continue;
        const stack = [];
        try { stack.push(JSON.parse(text)); } catch { continue; }
        for (let count = 0; stack.length && count < 30000; count++) {
            const node = stack.pop();
            if (!node || typeof node !== 'object') continue;
            consider(node);
            if (best && !best.partial) return best;
            for (const value of Object.values(node)) {
                if (value && typeof value === 'object') stack.push(value);
            }
        }
    }
    return best;
}

// Virtualized carousels replace their slides as the user moves. Keep the
// files already seen in this post, without guessing URLs for unloaded slides.
function readRenderedPost(target, previous = null) {
    const view = postControls.renderedSlides(target);
    if (!view) return previous;
    const media = previous ? [...previous.media] : [];
    for (const element of view.elements) {
        const url = element.currentSrc || element.src;
        if (!POST_CDN.test(url) || findMediaByRenderedUrl({ media }, url)) continue;
        const video = element instanceof HTMLVideoElement;
        const version = {
            url,
            width: video ? element.videoWidth : element.naturalWidth,
            height: video ? element.videoHeight : element.naturalHeight,
        };
        const item = extractMediaData({
            pk: getMediaCacheId(url) || getOriginalMediaFilename(url),
            media_type: video ? 2 : 1,
            video_versions: video ? [version] : [],
            image_versions2: { candidates: video ? (POST_CDN.test(element.poster) ? [{ url: element.poster }] : []) : [version] },
        });
        if (item) media.push(item);
    }
    if (!media.length) return previous;
    const total = Math.max(previous?.total || 0, view.total);
    if (media.length === previous?.media.length && total === previous.total) return previous;
    return {
        type: DOWNLOAD_FILENAME_SCOPES.POST,
        id: convertToPostId(target.shortcode),
        rendered: !previous,
        date: view.timestamp,
        title: '',
        user: { username: view.username },
        ...previous,
        media,
        total,
        partial: !total || media.length < total,
    };
}

// The page and the full resolution response may use different CDN sizes
// and carousel positions. Never translate a partial selection by index.
function matchingPostItem(post, item, single) {
    const match = findMediaByRenderedUrl(post, item.url) ||
        (item.id && post.media.find(candidate => candidate.id === item.id));
    if (match) return match.isVideo === item.isVideo ? match : null;
    if (single && !post.partial && post.media.length === 1 && post.media[0].isVideo === item.isVideo) {
        return post.media[0];
    }
    return null;
}

async function downloadPostPhotos(target, signal) {
    const { shortcode } = target;
    if (typeof shortcode !== 'string' || !/^[\w-]+$/.test(shortcode)) return null;
    // If Instagram's own GraphQL result already includes each original
    // photo, skip the second lookup. Video track selection still uses the API.
    const embedded = readLoadedPost(target.root, shortcode, true);
    if (embedded?.originals) return embedded;

    let failure;
    let best = null;
    function consider(post) {
        if (post && (!best || post.media.length > best.media.length ||
            (best.partial && !post.partial && post.media.length === best.media.length))) best = post;
    }

    // The media endpoint accepts the numeric ID directly. Avoid paying for a
    // second round trip on every post when the web query returns HTML.
    const id = embedded?.id || (canonicalPostCode(shortcode).length <= 11 ? convertToPostId(shortcode) : null);
    if (/^\d{1,20}$/.test(id)) {
        try {
            const details = await fetchInstagramJson('/api/v1/media/' + id + '/info/', { signal });
            consider(parsePost(details?.items?.[0], shortcode));
        } catch (error) {
            failure = error;
        }
        signal?.throwIfAborted();
        if (best && !best.partial) return best;
    }

    consider(embedded);
    if (!best || best.partial) consider(readLoadedPost(target.root, shortcode));
    if (best && !best.partial) return best;

    const canRetry = !failure || failure.code === 'INVALID_RESPONSE' || [400, 404].includes(failure.status);
    if (canRetry && performance.now() >= retryPostQueryAt) {
        try {
            const result = await queryInstagram('PolarisPostRootQuery', IG_POST_ROOT_QUERY_DOC_ID, {
                shortcode,
                __relay_internal__pv__PolarisShortDramaEnabledrelayprovider: false,
                __relay_internal__pv__PolarisMultiCaptionCarouselEnabledrelayprovider: false,
            }, { signal });
            consider(parsePost(result?.xdt_api__v1__media__shortcode__web_info?.items?.[0] ?? result?.shortcode_media, shortcode));
        } catch (error) {
            if (error.code === 'INVALID_RESPONSE') retryPostQueryAt = performance.now() + 60000;
            failure = error;
        }
    }
    signal?.throwIfAborted();
    if (best && !best.partial) return best;

    // React may hydrate the existing article or replace it during the request.
    const current = postControls.target();
    if (current?.shortcode === shortcode) {
        consider(readLoadedPost(current.root, shortcode, current.root === target.root));
        if (!best || best.partial) best = readRenderedPost(current, best);
    }
    if (!best && failure) throw failure;
    return best;
}
