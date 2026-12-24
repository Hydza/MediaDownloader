import { BoxParser, createFile } from '../../lib/mp4box/mp4box.all.mjs';

const MESSAGE_SOURCE = 'mediadownloader-ig-muxer';
const INSTAGRAM_ORIGIN = 'https://www.instagram.com';

function isAllowedMediaUrl(value) {
    try {
        const url = new URL(value);
        return (
            url.protocol === 'https:' && !url.username && !url.password &&
            (url.hostname.endsWith('.fbcdn.net') || url.hostname.endsWith('.cdninstagram.com'))
        );
    } catch {
        return false;
    }
}

function extractTrack(sourceBuffer, kind) {
    return new Promise((resolve, reject) => {
        const file = createFile();
        const samples = [];
        let expectedSamples = 0;
        let resolved = false;
        file.onError = reject;
        file.onReady = (info) => {
            const track = info.tracks.find((item) => (kind === 'video' ? item.video : item.audio));
            if (!track) return reject(new Error(`Missing ${kind} track`));
            expectedSamples = track.nb_samples;
            const sourceTrack = file.getTrackById(track.id);
            const sampleEntry = sourceTrack.mdia.minf.stbl.stsd.entries[0];
            file.onSamples = (id, user, batch) => {
                samples.push(...batch);
                if (!resolved && samples.length >= expectedSamples) {
                    resolved = true;
                    resolve({
                        track, sampleEntry, samples,
                        edits: sourceTrack.edts?.elst?.entries,
                        movieTimescale: file.moov.mvhd.timescale,
                    });
                }
            };
            file.setExtractionOptions(track.id, null, { nbSamples: 1000, rapAlignment: false });
            file.start();
        };
        sourceBuffer.fileStart = 0;
        file.appendBuffer(sourceBuffer);
        file.flush();
    });
}

function getMediaDuration(source) {
    const last = source.samples.at(-1);
    return last.dts + last.duration - source.samples[0].dts;
}

function addOutputTrack(output, source, id, movieTimescale) {
    const { track, sampleEntry } = source;
    const isVideo = Boolean(track.video);
    const mediaDuration = getMediaDuration(source);
    const trackId = output.addTrack({
        id,
        type: sampleEntry.type,
        timescale: track.timescale,
        duration: Math.round((mediaDuration * movieTimescale) / track.timescale),
        media_duration: mediaDuration,
        width: track.video?.width,
        height: track.video?.height,
        hdlr: isVideo ? 'vide' : 'soun',
        language: track.language || 'und',
        channel_count: track.audio?.channel_count,
        samplerate: track.audio?.sample_rate,
        samplesize: track.audio?.sample_size,
        description_boxes: sampleEntry.boxes,
    });
    copyEdits(output.getTrackById(trackId), source, movieTimescale);
    return trackId;
}

// Edit lists skip encoder priming and reordering delays. Without them the
// audio and video start at slightly different times.
function copyEdits(outputTrack, { edits, samples, track, movieTimescale: sourceTimescale }, movieTimescale) {
    const entries = edits?.filter((edit) => edit.segment_duration || edit.media_time >= 0);
    if (!entries?.length) return;
    const presentationEnd = samples.reduce((end, sample) => Math.max(end, sample.cts + sample.duration), 0);
    const elst = outputTrack.addBox(new BoxParser.box.edts()).addBox(new BoxParser.box.elst());
    elst.version = elst.flags = 0;
    outputTrack.boxes.splice(1, 0, outputTrack.boxes.pop());
    // Fragmented files may leave the duration at zero: the whole track.
    elst.entries = entries.map((edit) => ({
        ...edit,
        segment_duration: edit.segment_duration
            ? Math.round((edit.segment_duration * movieTimescale) / sourceTimescale)
            : Math.round(((presentationEnd - edit.media_time) * movieTimescale) / track.timescale),
    }));
}

function runLengthEncode(values) {
    const counts = [];
    const entries = [];
    for (const value of values) {
        if (entries.at(-1) === value) counts[counts.length - 1]++;
        else {
            entries.push(value);
            counts.push(1);
        }
    }
    return { counts, entries };
}

function getMediaChunks(trackId, samples, targetDuration = 1) {
    const chunks = [];
    let start = 0;
    let startTime = samples[0].dts / samples[0].timescale;
    for (let index = 1; index < samples.length; index++) {
        const time = samples[index].dts / samples[index].timescale;
        if (time - startTime < targetDuration) continue;
        chunks.push({ trackId, start, end: index - 1, time: startTime });
        start = index;
        startTime = time;
    }
    chunks.push({ trackId, start, end: samples.length - 1, time: startTime });
    return chunks;
}

function configureSampleTable(output, track, chunks) {
    const stbl = output.getTrackById(track.id).mdia.minf.stbl;
    const durations = runLengthEncode(track.samples.map((sample) => sample.duration));
    stbl.stts.sample_counts = durations.counts;
    stbl.stts.sample_deltas = durations.entries;
    stbl.stsz.sample_size = 0;
    stbl.stsz.sample_sizes = track.samples.map((sample) => sample.data.byteLength);
    stbl.stsc.first_chunk = [];
    stbl.stsc.samples_per_chunk = [];
    stbl.stsc.sample_description_index = [];
    let previousSampleCount = -1;
    chunks.forEach((chunk, index) => {
        const sampleCount = chunk.end - chunk.start + 1;
        if (sampleCount === previousSampleCount) return;
        stbl.stsc.first_chunk.push(index + 1);
        stbl.stsc.samples_per_chunk.push(sampleCount);
        stbl.stsc.sample_description_index.push(1);
        previousSampleCount = sampleCount;
    });
    const syncSamples = track.samples.flatMap((sample, index) => (sample.is_sync ? [index + 1] : []));
    if (syncSamples.length && syncSamples.length !== track.samples.length) {
        const stss = stbl.addBox(new BoxParser.box.stss());
        stss.sample_numbers = syncSamples;
    }
    const compositionOffsets = track.samples.map((sample) => sample.cts - sample.dts);
    if (compositionOffsets.some(Boolean)) {
        const values = runLengthEncode(compositionOffsets);
        const ctts = stbl.addBox(new BoxParser.box.ctts());
        ctts.version = compositionOffsets.some((offset) => offset < 0) ? 1 : 0;
        ctts.sample_counts = values.counts;
        ctts.sample_offsets = values.entries;
    }
    stbl.stco.chunk_offsets = chunks.map(() => 0);
}

function createFlatMediaBlob(output, tracks) {
    output.boxes = output.boxes.filter((box) => box.type !== 'moof' && box.type !== 'mdat');
    output.moov.boxes = output.moov.boxes.filter((box) => box.type !== 'mvex');
    delete output.moov.mvex;
    const tracksById = new Map(tracks.map((track) => [track.id, track]));
    const chunks = tracks
        .flatMap((track) => getMediaChunks(track.id, track.samples))
        .sort((a, b) => a.time - b.time || a.trackId - b.trackId);
    const chunksByTrack = new Map(tracks.map((track) => [track.id, []]));
    let mediaSize = 0;
    for (const chunk of chunks) {
        chunk.dataOffset = mediaSize;
        chunksByTrack.get(chunk.trackId).push(chunk);
        const samples = tracksById.get(chunk.trackId).samples;
        for (let index = chunk.start; index <= chunk.end; index++) mediaSize += samples[index].data.byteLength;
    }
    for (const track of tracks) configureSampleTable(output, track, chunksByTrack.get(track.id));
    const mediaDataStart = output.getBuffer().buffer.byteLength + 8;
    for (const track of tracks) {
        const stco = output.getTrackById(track.id).mdia.minf.stbl.stco;
        stco.chunk_offsets = chunksByTrack.get(track.id).map((chunk) => mediaDataStart + chunk.dataOffset);
    }
    output.moofs = [];
    output.mdats = [];
    // Hand the samples straight to the Blob instead of building a second copy.
    const mdat = new DataView(new ArrayBuffer(8));
    mdat.setUint32(0, mediaSize + 8);
    mdat.setUint32(4, 0x6d646174);
    const parts = [output.getBuffer().buffer, mdat];
    for (const chunk of chunks) {
        const samples = tracksById.get(chunk.trackId).samples;
        for (let index = chunk.start; index <= chunk.end; index++) parts.push(samples[index].data);
    }
    return new Blob(parts, { type: 'video/mp4' });
}

async function fetchTrack(url) {
    const response = await fetch(url, { redirect: 'error' });
    if (!response.ok) throw new Error(`Media download failed (${response.status})`);
    return response;
}

async function downloadTrack(response, reportProgress) {
    const total = Number(response.headers.get('content-length') || 0);
    if (!response.body) {
        const buffer = await response.arrayBuffer();
        reportProgress(buffer.byteLength, total || buffer.byteLength, true);
        return buffer;
    }
    const reader = response.body.getReader();
    const chunks = [];
    let loaded = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        reportProgress(loaded, total, false);
    }
    const data = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
        data.set(chunk, offset);
        offset += chunk.byteLength;
    }
    reportProgress(loaded, total || loaded, true);
    return data.buffer;
}

async function createMuxedBlob(videoUrl, audioUrl, reportProgress) {
    const [videoResponse, audioResponse] = await Promise.all([
        fetchTrack(videoUrl),
        audioUrl ? fetchTrack(audioUrl) : Promise.resolve(null),
    ]);
    const responses = [videoResponse, audioResponse].filter(Boolean);
    const downloads = responses.map((response) => ({
        loaded: 0,
        total: Number(response.headers.get('content-length') || 0),
        complete: false,
    }));
    let lastDownloadPercent = -1;
    let lastProgress = 0;
    const updateDownloadProgress = () => {
        const hasAllTotals = downloads.every((download) => download.total > 0);
        const fraction = hasAllTotals
            ? downloads.reduce((sum, download) => sum + download.loaded, 0) /
              downloads.reduce((sum, download) => sum + download.total, 0)
            : downloads.filter((download) => download.complete).length / downloads.length;
        const percent = Math.min(90, Math.round(fraction * 90));
        if (percent === lastDownloadPercent && performance.now() - lastProgress < 30000) return;
        lastDownloadPercent = percent;
        lastProgress = performance.now();
        reportProgress('Downloading', percent);
    };
    reportProgress('Downloading', 0);
    const buffers = await Promise.all(
        responses.map((response, index) =>
            downloadTrack(response, (loaded, total, complete) => {
                downloads[index] = { loaded, total, complete };
                updateDownloadProgress();
            }),
        ),
    );
    const [videoBuffer, audioBuffer = null] = buffers;
    reportProgress('Muxing', 92);
    const videoSource = await extractTrack(videoBuffer, 'video');
    const audioSource = audioBuffer ? await extractTrack(audioBuffer, 'audio') : null;
    const output = createFile();
    const movieTimescale = videoSource.track.timescale;
    const videoId = addOutputTrack(output, videoSource, 1, movieTimescale);
    const audioId = audioSource ? addOutputTrack(output, audioSource, 2, movieTimescale) : null;
    const tracks = [{ id: videoId, samples: videoSource.samples }];
    if (audioSource) tracks.push({ id: audioId, samples: audioSource.samples });
    reportProgress('Finalizing', 98);
    const blob = createFlatMediaBlob(output, tracks);
    reportProgress('Complete', 100);
    return blob;
}

window.addEventListener('message', async (event) => {
    const data = event.data;
    if (event.source !== parent || event.origin !== INSTAGRAM_ORIGIN) return;
    if (data?.source !== MESSAGE_SOURCE || data.type !== 'mux' || !Number.isSafeInteger(data.requestId)) return;
    const reply = (message) =>
        event.source.postMessage({ source: MESSAGE_SOURCE, requestId: data.requestId, ...message }, INSTAGRAM_ORIGIN);
    if (!isAllowedMediaUrl(data.videoUrl) || (data.audioUrl && !isAllowedMediaUrl(data.audioUrl))) {
        return reply({ type: 'error', message: 'Unsupported media URL' });
    }
    const done = mdTrace.time('video.mux', { audio: !!data.audioUrl });
    try {
        const blob = await createMuxedBlob(data.videoUrl, data.audioUrl, (stage, percent) =>
            reply({ type: 'progress', stage, percent }),
        );
        done({ bytes: blob.size });
        reply({ type: 'result', blob });
    } catch (error) {
        done({}, error);
        console.error(error);
        reply({ type: 'error', message: error.message });
    }
});

parent.postMessage({ source: MESSAGE_SOURCE, type: 'ready' }, INSTAGRAM_ORIGIN);
