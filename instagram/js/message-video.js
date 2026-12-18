// Message videos can use a single-use MediaSource instead of a file URL.
const messageVideo = (() => {
    let current;
    let notice;

    function bind(player, item) {
        item.messageVideo = true;
        current = { player, item, controller: new AbortController() };
        mdTrace('dm.video', { blob: item.url.startsWith('blob:'), ready: player.readyState, durationMs: player.duration * 1000,
            width: player.videoWidth, height: player.videoHeight, loop: player.loop, muted: player.muted });
    }

    function clear() {
        current?.controller.abort();
        current = null;
        notice?.remove();
        notice = null;
    }

    function matches(item) {
        return current?.item === item && messageControls.target()?.data.media[0] === item;
    }

    // A single decoded frame avoids a second decoder and works even after
    // Instagram revokes the URL. The canvas is only used for display.
    function preview(button, item) {
        if (!matches(item)) return;
        const { player, controller } = current;
        button.type = 'button';
        button.classList.add('md-ig-video-preview');
        button.title = instagramText('Descargar video', 'Download video');
        const caption = document.createElement('span');
        caption.innerHTML = mediaDownloaderIcons.svg('download');
        caption.append(button.title);
        button.append(caption);
        function draw() {
            if (!matches(item) || !player.videoWidth || !player.videoHeight) return;
            const frame = document.createElement('canvas');
            const scale = Math.min(1, 720 / player.videoWidth, 1000 / player.videoHeight);
            frame.width = Math.round(player.videoWidth * scale);
            frame.height = Math.round(player.videoHeight * scale);
            frame.getContext('2d')?.drawImage(player, 0, 0, frame.width, frame.height);
            button.prepend(frame);
        }
        if (player.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) draw();
        else player.addEventListener('loadeddata', draw, { once: true, signal: controller.signal });
    }

    function playerSources(player) {
        let data;
        const receive = event => { data = event.detail; };
        player.addEventListener('mediaDownloaderVideo', receive, { once: true });
        player.dispatchEvent(new Event('mediaDownloaderRequestVideo', { bubbles: true }));
        player.removeEventListener('mediaDownloaderVideo', receive);
        const urls = [...player.querySelectorAll('source[src]')].map(source => source.src);
        if (player.currentSrc) urls.push(player.currentSrc);
        const best = selectLargestProgressive(data?.versions?.filter(v => POST_CDN.test(v.url)));
        if (best) urls.unshift(best.url);
        if (data?.urls) urls.push(...data.urls);
        const dash = getBestDashMedia({ video_dash_manifest: data?.manifest, has_audio: data?.hasAudio });
        return {
            urls: urls.filter(url => POST_CDN.test(url)),
            dash: dash && POST_CDN.test(dash.videoUrl) && (!dash.audioUrl || POST_CDN.test(dash.audioUrl)) ? dash : null,
        };
    }

    function showNotice(text, action, run, dismissible = false) {
        notice?.remove();
        notice = document.createElement('div');
        notice.className = 'md-ig-video-notice';
        notice.setAttribute('role', 'status');
        notice.append(text);
        const control = document.createElement('button');
        control.type = 'button';
        control.textContent = action || instagramText('Cerrar', 'Close');
        control.onclick = () => {
            notice.remove();
            run?.();
        };
        notice.append(control);
        if (dismissible) {
            const close = document.createElement('button');
            close.setAttribute('aria-label', instagramText('Cerrar', 'Close'));
            close.innerHTML = mediaDownloaderIcons.svg('close');
            close.onclick = () => notice.remove();
            notice.append(close);
        }
        document.body.append(notice);
    }

    // Only after an explicit second click, save the visible player's own tracks.
    // Never request tab, microphone or desktop capture.
    async function savePlayback(session) {
        const { player, item, controller } = session;
        if (!matches(item) || session.recording) return;
        const stop = new AbortController();
        session.recording = true;
        const done = mdTrace.time('dm.recording');
        const { signal } = stop;
        const cancel = () => stop.abort();
        controller.signal.addEventListener('abort', cancel, { once: true });
        const previous = { source: player.currentSrc, loop: player.loop, paused: player.paused, time: player.currentTime, rate: player.playbackRate };
        let stream, recorder;
        try {
            const duration = player.duration;
            if (!player.readyState || duration <= 0) throw new Error('not-ready');
            showNotice(instagramText('Guardando reproducción…', 'Saving playback…'), instagramText('Cancelar', 'Cancel'), cancel);
            player.pause();
            player.loop = false;
            player.playbackRate = 1;
            const file = await new Promise((resolve, reject) => {
                const parts = [];
                const fail = reason => reject(new Error(reason));
                let lastTime = 0;
                let complete = false;
                let lastProgress = performance.now();
                function checkStall() {
                    const remaining = 20000 - (performance.now() - lastProgress);
                    if (remaining <= 0) fail('stalled');
                    else timeout = setTimeout(checkStall, remaining);
                }
                let timeout = setTimeout(checkStall, 20000);
                signal.addEventListener('abort', () => { clearTimeout(timeout); fail('cancelled'); }, { once: true });
                for (const event of ['emptied', 'error', 'abort']) {
                    player.addEventListener(event, () => { if (!complete) fail(event); }, { signal });
                }
                // The site can rewind before MediaRecorder delivers the final bytes.
                // Commit completion on the player event, never from the later playhead.
                const finish = () => {
                    if (!complete) mdTrace('dm.end', { ended: player.ended, positionMs: player.currentTime * 1000,
                        lastMs: lastTime * 1000, durationMs: player.duration * 1000 });
                    if (complete) return;
                    complete = true;
                    if (recorder.state === 'recording') recorder.stop();
                };
                const progress = () => {
                    if (complete) return;
                    if (!matches(item)) return fail('changed');
                    const time = player.currentTime;
                    const length = player.duration;
                    if (player.ended) return finish();
                    if (player.seeking || time < lastTime - 0.1) {
                        const wrapped = time < 0.3 && lastTime > length * 0.7 && length - lastTime < 0.35;
                        if (wrapped) return finish();
                        if (Math.abs(lastTime - time) > 0.15) return fail('seek');
                        return;
                    }
                    if (time > lastTime) lastProgress = performance.now();
                    lastTime = time;
                    const label = instagramText('Guardando ', 'Saving ') +
                        (Number.isFinite(length) ? Math.round(100 * time / length) + '%' : Math.floor(time) + ' s');
                    if (notice.firstChild.textContent !== label) notice.firstChild.textContent = label;
                };
                const start = () => {
                    try {
                        if (!matches(item)) return fail('changed');
                        stream = player.captureStream();
                        mdTrace('dm.tracks', { video: stream.getVideoTracks().length, audio: stream.getAudioTracks().length,
                            ready: player.readyState, paused: player.paused });
                        const record = () => {
                            if (signal.aborted || recorder || !stream.getVideoTracks().length) return;
                            try {
                                recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
                                recorder.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
                                recorder.onerror = event => fail(event.error?.name || 'encoder');
                                recorder.onstop = () => {
                                    if (!(complete || player.ended) || !parts.length) return fail('tracks-ended');
                                    resolve(new Blob(parts, { type: recorder.mimeType }));
                                };
                                player.addEventListener('timeupdate', progress, { signal });
                                player.addEventListener('seeking', progress, { signal });
                                player.addEventListener('ended', finish, { signal, capture: true });
                                recorder.start(1000);
                            } catch (error) { fail(error.name); }
                        };
                        stream.addEventListener('addtrack', record, { signal });
                        record();
                        player.play().catch(error => { if (!complete) fail(error.name); });
                    } catch (error) { fail(error.name); }
                };
                if (player.currentTime || player.seeking) {
                    player.addEventListener('seeked', start, { signal, once: true });
                    player.currentTime = 0;
                } else start();
            });
            if (matches(item) && !signal.aborted) {
                saveFile(file, getMediaFileName({ type: 'message' }, item, file));
                done({ bytes: file.size, submitted: true });
                notice.remove();
            }
        } catch (error) {
            done({ positionMs: player.currentTime * 1000, durationMs: player.duration * 1000, ready: player.readyState,
                ended: player.ended, paused: player.paused, seeking: player.seeking, cancelled: signal.aborted,
                mediaError: player.error?.code }, error, signal.aborted ? 'info' : 'error');
            if (matches(item) && !signal.aborted) {
                const reason = error.message;
                const detail = reason === 'seek' ? instagramText('Se adelantó el video.', 'The video was skipped.')
                    : reason === 'stalled' ? instagramText('La reproducción se detuvo.', 'Playback stalled.')
                    : reason === 'SecurityError' ? instagramText('El navegador bloqueó la captura.', 'The browser blocked capture.')
                    : instagramText('No se pudo guardar el video.', 'Could not save the video.') + ' (' + reason + ')';
                showNotice(detail, instagramText('Reintentar', 'Retry'), () => savePlayback(session), true);
            }
        } finally {
            cancel();
            controller.signal.removeEventListener('abort', cancel);
            if (recorder?.state === 'recording') recorder.stop();
            stream?.getTracks().forEach(track => track.stop());
            session.recording = false;
            if (player.currentSrc === previous.source) {
                player.loop = previous.loop;
                player.playbackRate = previous.rate;
            }
            if (matches(item) && player.readyState) {
                player.currentTime = previous.time;
                if (previous.paused) player.pause();
                else player.play().catch(() => {});
            }
        }
    }

    async function fetchFile(item, progress) {
        if (!matches(item) || current.recording) throw new DOMException('Attachment unavailable', 'AbortError');
        const session = current;
        const { player } = session;
        notice?.remove();
        const sources = playerSources(player);
        const urls = new Set(item.url.startsWith('blob:') ? [...sources.urls, item.url] : [item.url, ...sources.urls]);
        // A revoked object URL cannot become readable again. Still check for new CDN sources.
        if (session.unreadableBlob) urls.delete(session.unreadableBlob);
        mdTrace('dm.sources', { candidates: urls.size, dash: Boolean(sources.dash), blob: item.url.startsWith('blob:') });
        for (const url of urls) {
            if (!matches(item)) throw new DOMException('Attachment changed', 'AbortError');
            const done = mdTrace.time('dm.file', { blob: url.startsWith('blob:') });
            try {
                const file = await fetchProgressiveMediaBlob(url, progress, { signal: session.controller.signal, requireComplete: true });
                // Reject broken temporary URLs, posters and raw stream fragments.
                const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
                if (head.length < 12 || /^(image|text|audio)\//i.test(file.type)) {
                    done({ bytes: file.size, valid: false }, null, 'warn');
                    continue;
                }
                const format = String.fromCharCode(...head.slice(4, 8));
                if (format === 'ftyp' || format === 'moov' || format === 'mdat') {
                    done({ bytes: file.size, valid: true });
                    return file;
                }
                if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
                    done({ bytes: file.size, valid: true, webm: true });
                    return file.slice(0, file.size, 'video/webm');
                }
                done({ bytes: file.size, valid: false }, null, 'warn');
            } catch (error) {
                if (url.startsWith('blob:') && error.name === 'TypeError') session.unreadableBlob = url;
                done({}, error, 'warn');
                if (error.name === 'AbortError') throw error;
            }
        }
        if (sources.dash && matches(item)) {
            try { return await muxInstagramVideo(sources.dash, progress); } catch (error) { mdTrace('dm.dash', {}, error, 'warn'); }
        }
        if (!matches(item)) throw new DOMException('Attachment changed', 'AbortError');
        if (!player.mediaKeys && player.captureStream && window.MediaRecorder?.isTypeSupported('video/webm')) {
            showNotice(instagramText('Sin archivo directo. Puedes guardar el video en WebM mientras se reproduce desde el inicio.',
                'No direct file. Save as WebM while the video plays from the beginning.'),
                instagramText('Guardar reproducción', 'Save playback'), () => savePlayback(session), true);
        } else {
            showNotice(instagramText('Instagram no ofreció un archivo descargable.', 'Instagram did not provide a downloadable file.'));
        }
        const error = new Error(instagramText('Revisa el aviso en Instagram.', 'See the notice on Instagram.'));
        error.code = 'MESSAGE_VIDEO_UNAVAILABLE';
        throw error;
    }

    return { bind, clear, preview, fetchFile };
})();
