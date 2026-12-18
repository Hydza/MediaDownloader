// Runs in Instagram's isolated world, alongside the inline controls.
(() => {
    const t = globalThis.mediaDownloaderLanguage.text;
    let snapshot;
    let saving = false;
    let pendingScan;

    function describe({ token, data }) {
        return {
            token, username: data.user.username, partial: Boolean(data.partial),
            items: data.media.map(({ previewUrl, isVideo, isAudio, width, height }) => ({
                previewUrl: previewUrl?.startsWith('blob:') ? '' : previewUrl, isVideo, isAudio, width, height,
            })),
        };
    }

    async function scan(resumeToken) {
        pendingScan?.abort();
        const request = new AbortController();
        pendingScan = request;
        await prepareInstagramPanel();
        request.signal.throwIfAborted();
        const target = currentMediaTarget();
        if (snapshot?.data && snapshot.token === resumeToken && snapshot.key === target?.key) return describe(snapshot);
        snapshot = null;
        if (!target) throw new Error(t('Abre una publicación, una historia o un adjunto de Mensajes y vuelve a detectar.', 'Open a post, story or message attachment and scan again.'));
        let data;
        let failure;
        try {
            data = await (mediaPanel.collection(target) ?? loadInstagramMedia(target, request.signal));
        } catch (error) {
            failure = error;
        }
        request.signal.throwIfAborted();
        if (currentMediaTarget()?.key !== target.key) throw new Error(t('Cambió la página. Vuelve a detectar.', 'The page changed. Scan again.'));
        if (!data?.media?.length) {
            const error = failure ? instagramRequestMessage(failure, t) || failure.message
                : t('Instagram no entregó archivos. Abre el contenido y vuelve a intentarlo.', 'Instagram returned no files. Open the media and try again.');
            // The article can mount after a failed lookup. Keep the scan ID so
            // only this window can accept the first batch of rendered slides.
            if (target.type === 'post') snapshot = { token: crypto.randomUUID(), key: target.key, data: null };
            return { error, token: snapshot?.token };
        }
        snapshot = { token: crypto.randomUUID(), data, key: target.key };
        return describe(snapshot);
    }

    async function download({ token, indices, zip }) {
        if (!snapshot?.data || snapshot.token !== token || snapshot.key !== currentMediaTarget()?.key)
            throw new Error(t('La selección caducó. Vuelve a detectar.', 'The selection expired. Scan again.'));
        const { data } = snapshot;
        if (!Array.isArray(indices) || !indices.length || indices.some(i => !Number.isInteger(i) || !data.media[i]))
            throw new Error(t('Selección inválida.', 'Invalid selection.'));

        const items = Array.from(new Set(indices), index => data.media[index]);
        let started = 0;
        try {
            if (zip) {
                await saveArchive(data, items);
                started++;
            } else {
                for (const item of items) {
                    await saveMediaFile(data, item);
                    started++;
                }
            }
        } catch (error) {
            if (error.code === 'MESSAGE_VIDEO_UNAVAILABLE' || error.code === 'ZIP_TOO_LARGE') throw error;
            throw new Error(zip ? t('No se pudo completar el ZIP.', 'Could not finish the ZIP.') : t('Falló la descarga. Archivos enviados al navegador: ', 'Download failed. Files sent to the browser: ') + started);
        }
        return { started };
    }

    function isPanel(sender) {
        return chrome.runtime?.id && sender?.id === chrome.runtime.id &&
            sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL('panel/index.html');
    }

    function refreshSlides(target) {
        if (!snapshot || target?.key !== snapshot.key || (snapshot.data && !snapshot.data.partial)) return;
        const updated = readRenderedPost(target, snapshot.data);
        if (updated === snapshot.data) return;
        snapshot.data = updated;
        return describe(snapshot);
    }

    chrome.runtime.onConnect.addListener(port => {
        if (port.name === 'mediadownloader-instagram' && isPanel(port.sender)) mediaPanel?.follow(port, refreshSlides);
    });
    chrome.runtime.onMessage.addListener((message, sender, respond) => {
        if (!isPanel(sender)) return;
        if (message?.type === globalThis.mdMessages.instagram.PING) {
            respond({ ready: true });
            return;
        }
        const types = globalThis.mdMessages.instagram;
        if (message?.type === types.PANEL || message?.type === types.SETTINGS) {
            const job = message.type === types.PANEL ? openInstagramPanel() : openInstagramSettings();
            job.then(result => respond({ ok: result !== false }), error => respond({ error: error.message }));
            return true;
        }
        if (![globalThis.mdMessages.instagram.SCAN, globalThis.mdMessages.instagram.SAVE].includes(message?.type)) return;
        const save = message.type === globalThis.mdMessages.instagram.SAVE;
        if (save && saving) {
            respond({ error: t('Hay una operación en curso en esta pestaña.', 'An operation is in progress in this tab.') });
            return;
        }
        if (save) saving = true;
        const job = save ? download(message) : scan(message.resumeToken);
        job.then(respond, error => {
            const fallback = t('No se pudo completar la operación.', 'Could not complete the operation.');
            const message = instagramRequestMessage(error, t) || error.message;
            respond({ error: message || fallback });
        }).finally(() => {
            if (save) saving = false;
        });
        return true;
    });
    globalThis.instagramBridgeReady = true;
})();
