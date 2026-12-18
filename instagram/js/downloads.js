function saveFile(blob, fileName) {
    const a = document.createElement('a');
    a.download = fileName;
    a.href = URL.createObjectURL(blob);
    try {
        a.click();
    } finally {
        URL.revokeObjectURL(a.href);
    }
}

async function fetchProgressiveMediaBlob(url, onProgress, { signal, requireComplete = false } = {}) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`Media download failed (${response.status})`);
    if (requireComplete && response.status === 206) {
        const range = response.headers.get('content-range')?.match(/^bytes 0-(\d+)\/(\d+)$/);
        if (!range || Number(range[1]) + 1 !== Number(range[2])) throw new Error('Incomplete media response');
    }
    if (/^(?:text\/html|application\/(?:xhtml\+xml|json))\b/i.test(response.headers.get('content-type') || '')) {
        throw new Error('Instagram returned a document instead of a media file');
    }
    const total = Number(response.headers.get('content-length') || 0);
    // Let the browser spool the blob instead of retaining every chunk in JS.
    let source = response;
    if (total && response.body && onProgress) {
        let loaded = 0;
        let lastPercent = -1;
        const stream = response.body.pipeThrough(new TransformStream({
            transform(chunk, controller) {
                controller.enqueue(chunk);
                loaded += chunk.byteLength;
                const percent = Math.min(99, Math.round(loaded * 100 / total));
                if (percent !== lastPercent) onProgress({ stage: 'Downloading', percent });
                lastPercent = percent;
            },
        }));
        source = new Response(stream, { headers: response.headers });
    }
    const blob = await source.blob();
    onProgress?.({ stage: 'Downloading', percent: 100 });
    return blob;
}

// Track fallback metadata per download without changing the cached DASH item.
const progressiveFallbackBlobs = new WeakSet();

async function muxInstagramVideo(dash, progress) {
    await loadInstagramFeature('muxer');
    return muxDashMedia(dash, progress);
}

async function fetchBestMediaBlob(item, onProgress) {
    if (item.messageVideo) return messageVideo.fetchFile(item, onProgress);
    if (item.isVideo && videoDownloadPreferences.usesProgressive()) {
        return fetchProgressiveMediaBlob(item.url, onProgress);
    }
    if (item.isVideo && item.dash) {
        const allowFallback = videoDownloadPreferences.fallbackEnabled;
        try {
            return await muxInstagramVideo(item.dash, onProgress);
        } catch (error) {
            // Do not continue after cancellation or make another request on rate limits.
            if (
                !allowFallback ||
                error.name === 'AbortError' ||
                error.status === 429 ||
                /\(429\)/.test(error.message || '')
            ) {
                throw error;
            }
            onProgress?.({ stage: 'Downloading progressive fallback', percent: 0 });
            const blob = await fetchProgressiveMediaBlob(item.url, onProgress);
            progressiveFallbackBlobs.add(blob);
            return blob;
        }
    }
    return fetchProgressiveMediaBlob(item.url, onProgress);
}

function getDownloadFilenameScope(data) {
    if (Object.values(DOWNLOAD_FILENAME_SCOPES).includes(data?.type)) return data.type;
    return DOWNLOAD_FILENAME_SCOPES.POST;
}

function getDownloadFilenameValues(data, item, useContainerId = false) {
    const timestamp = item?.takenAt ?? data?.date;
    const usesProgressive = item?.isVideo && videoDownloadPreferences.usesProgressive();
    const width = Number((usesProgressive ? item?.progressiveWidth : item?.width) || 0);
    const height = Number((usesProgressive ? item?.progressiveHeight : item?.height) || 0);
    const bitrate = Number(usesProgressive ? 0 : item?.videoBitrate || 0);
    const codec = String(usesProgressive ? 'h264' : item?.videoCodec || '').toLowerCase();
    let friendlyCodec = '';
    if (codec.startsWith('vp09') || codec.startsWith('vp9')) friendlyCodec = 'VP9';
    else if (codec.startsWith('av01') || codec.startsWith('av1')) friendlyCodec = 'AV1';
    else if (codec.startsWith('avc1') || codec.startsWith('avc3') || codec.startsWith('h264')) friendlyCodec = 'H264';
    else if (codec.startsWith('hev1') || codec.startsWith('hvc1') || codec.startsWith('hevc')) friendlyCodec = 'HEVC';
    else if (codec) friendlyCodec = codec.split('.')[0].toUpperCase();

    return {
        original_filename: item?.originalFilename || data?.media?.[0]?.originalFilename || '',
        username: data?.user?.username || '',
        date: downloadFilenamePreferences.formatDate(timestamp),
        title: data?.title || '',
        id: String((useContainerId ? data?.id : item?.id) || data?.id || ''),
        resolution: width && height ? `${width}x${height}` : '',
        video_bitrate:
            bitrate >= 1000000
                ? `${Number((bitrate / 1000000).toFixed(1))}Mbps`
                : bitrate
                  ? `${Math.round(bitrate / 1000)}kbps`
                  : '',
        video_codec: friendlyCodec,
    };
}

function resolveMediaFormatFromContentType(contentType) {
    const mimeType = String(contentType || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
    const formats = {
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
        'image/pjpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
        'image/avif': 'avif',
        'image/heic': 'heic',
        'image/heif': 'heif',
        'image/gif': 'gif',
        'video/mp4': 'mp4',
        'video/quicktime': 'mov',
        'video/webm': 'webm',
        'audio/mp4': 'm4a',
        'audio/x-m4a': 'm4a',
        'audio/mpeg': 'mp3',
        'audio/ogg': 'ogg',
        'audio/webm': 'webm',
        'audio/wav': 'wav',
        'audio/aac': 'aac',
    };
    return formats[mimeType] || null;
}

function getMediaFileName(data, item, blob) {
    if (progressiveFallbackBlobs.has(blob)) {
        item = {
            ...item,
            width: item.progressiveWidth || 0,
            height: item.progressiveHeight || 0,
            videoBitrate: 0,
            videoCodec: '',
        };
    }
    const format = resolveMediaFormatFromContentType(blob?.type) || item.format;
    if (data.type === 'message') return item.originalFilename + '.' + format;
    const scope = getDownloadFilenameScope(data);
    const values = getDownloadFilenameValues(data, item);
    const baseName = downloadFilenamePreferences.formatMedia(scope, values);
    return `${baseName}.${format}`;
}

function getArchiveFileName(data, item = data?.media?.[0]) {
    const baseName = downloadFilenamePreferences.formatArchive(
        getDownloadFilenameScope(data),
        getDownloadFilenameValues(data, item, true),
    );
    return `${baseName}.zip`;
}
