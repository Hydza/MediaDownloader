const IG_SEARCHBOX_REFETCHABLE_QUERY_DOC_ID = '27706427925724183';
const IG_STORIES_REELS_QUERY_DOC_ID = '28262315486766731';
const IG_STORIES_HIGHLIGHTS_QUERY_DOC_ID = '28325328583775973';

function getUserIdFromLoadedStory(username, signal) {
    signal?.throwIfAborted();
    return new Promise((resolve) => {
        const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const timer = setTimeout(() => finish(''), 800);
        const cancel = () => finish('');
        signal?.addEventListener('abort', cancel, { once: true });
        function finish(id) {
            signal?.removeEventListener('abort', cancel);
            clearTimeout(timer);
            window.removeEventListener('mediaDownloaderStoryOwnerResult', onResult);
            resolve(id);
        }
        function onResult(event) {
            const detail = event.detail;
            if (detail?.requestId !== requestId || detail.username !== username) return;
            const id = String(detail.id ?? '');
            finish(/^\d+$/.test(id) ? id : '');
        }
        window.addEventListener('mediaDownloaderStoryOwnerResult', onResult);
        window.dispatchEvent(new CustomEvent('mediaDownloaderRequestStoryOwner', { detail: { username, requestId } }));
    });
}

const storyOwnerIds = new Map();
window.addEventListener('pagehide', () => storyOwnerIds.clear());

async function getStoryOwnerId(username, signal) {
    if (storyOwnerIds.has(username)) return storyOwnerIds.get(username);
    let id = await getUserIdFromLoadedStory(username, signal);
    signal?.throwIfAborted();
    if (!id) {
        const result = await queryInstagram('PolarisSearchBoxRefetchableQuery', IG_SEARCHBOX_REFETCHABLE_QUERY_DOC_ID, {
            data: {
                context: 'blended',
                include_reel: 'true',
                query: username,
                rank_token: '',
                search_surface: 'web_top_search',
            },
            hasQuery: true,
        }, { signal, fullResolution: false });
        const users = result?.xdt_api__v1__fbsearch__topsearch_connection?.users ?? [];
        const ids = new Set(users
            .filter(item => item?.user?.username?.toLowerCase() === username)
            .map(({ user }) => String(user.id ?? user.pk ?? ''))
            .filter(value => /^\d+$/.test(value)));
        if (ids.size !== 1) return '';
        [id] = ids;
    }
    if (storyOwnerIds.size >= 32) storyOwnerIds.delete(storyOwnerIds.keys().next().value);
    storyOwnerIds.set(username, id);
    return id;
}

async function getReels(reelIds, highlights, { previews = false, signal } = {}) {
    const name = highlights ? 'PolarisStoriesV3HighlightsPageQuery' : 'PolarisStoriesV3ReelPageGalleryQuery';
    const docId = highlights ? IG_STORIES_HIGHLIGHTS_QUERY_DOC_ID : IG_STORIES_REELS_QUERY_DOC_ID;
    // Cover repairs use normal resolution and never change display cookies.
    const result = await queryInstagram(name, docId, {
        initial_reel_id: reelIds[0],
        reel_ids: reelIds,
        first: Math.max(3, reelIds.length),
        last: 2,
        __relay_internal__pv__PolarisCommunityNoteStoriesLabelEnabledrelayprovider: true,
    }, { signal, fullResolution: !previews });
    const edges = result?.xdt_api__v1__feed__reels_media__connection?.edges ?? [];
    return edges.map(edge => edge?.node).filter(Boolean);
}

function getHighlightReels(ids, options) {
    return getReels(ids.map(id => 'highlight:' + id), true, options);
}

async function downloadStoryPhotos({ type, owner }, signal) {
    const highlights = type === 'highlights';
    let reel;
    if (highlights) {
        const reels = await getHighlightReels([owner], { signal });
        reel = reels.find(node => String(node.id ?? node.pk).replace(/^highlight:/, '') === owner);
    } else {
        const userId = await getStoryOwnerId(owner, signal);
        if (!userId) return null;
        const reels = await getReels([userId], false, { signal });
        reel = reels.find(node => node.user?.username?.toLowerCase() === owner);
    }
    if (!reel?.items?.length) return null;
    return {
        type: highlights ? DOWNLOAD_FILENAME_SCOPES.HIGHLIGHTS : DOWNLOAD_FILENAME_SCOPES.STORIES,
        id: String(highlights ? owner : reel.id ?? reel.user?.pk ?? reel.user?.pk_id ?? ''),
        date: reel.items[0]?.taken_at,
        title: highlights ? reel.title || reel.reel_title || '' : '',
        user: { username: reel.user?.username || '' },
        total: reel.items.length,
        media: reel.items.map(extractMediaData).filter(Boolean),
    };
}
