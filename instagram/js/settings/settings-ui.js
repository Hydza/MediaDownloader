let showInstagramPreferences;
(() => {
    const { svg: icon } = mediaDownloaderIcons;
    const MODAL_CLASS = 'md-ig-settings-modal';
    const FILENAME_PREVIEW_VALUES = Object.freeze({
        original_filename: 'instagram_media',
        username: 'username',
        title: 'Summer highlights',
        id: '123456789',
        resolution: '1080x1920',
        video_bitrate: '4.2Mbps',
        video_codec: 'VP9',
    });
    const FILENAME_PREVIEW_TIMESTAMP = Date.UTC(2026, 8, 17) / 1000;
    const DATE_FORMAT_EXAMPLES = Object.freeze({
        'YYYY-MM-DD': '2026-09-17',
        DD_MM_YYYY: '17_09_2026',
        MM_DD_YYYY: '09_17_2026',
        'MMM DD, YYYY': 'Sep 17, 2026',
    });

    function createTemplateToken(token) {
        const chip = document.createElement('div');
        chip.className = 'md-ig-template-token';
        if (DOWNLOAD_FILENAME_SINGLE_ONLY_TOKENS.includes(token)) {
            chip.classList.add('md-ig-template-token-single-only');
            chip.title = instagramText('Solo para archivos individuales', 'Individual files only');
        }
        chip.draggable = true;
        chip.dataset.token = token;
        chip.innerHTML = `<span>#${token}</span><button type="button" aria-label="${instagramText('Quitar', 'Remove')} #${token}">${icon('close')}</button>`;
        return chip;
    }

    function renderFilenameRow(overlay, scope) {
        const row = overlay.querySelector(`.md-ig-template-row[data-scope="${scope}"]`);
        if (!row) return;
        row.replaceChildren(...downloadFilenamePreferences.get(scope).map(createTemplateToken));
        const singlePreview = overlay.querySelector(
            `.md-ig-template-preview[data-scope="${scope}"][data-kind="single"] code`,
        );
        const zipPreview = overlay.querySelector(
            `.md-ig-template-preview[data-scope="${scope}"][data-kind="archive"] code`,
        );
        const previewValues = {
            ...FILENAME_PREVIEW_VALUES,
            date: downloadFilenamePreferences.formatDate(FILENAME_PREVIEW_TIMESTAMP),
        };
        if (singlePreview) {
            singlePreview.textContent = `${downloadFilenamePreferences.formatMedia(scope, previewValues)}.jpg`;
        }
        if (zipPreview) {
            zipPreview.textContent = `${downloadFilenamePreferences.formatArchive(scope, previewValues)}.zip`;
        }
    }

    function bindFilenameBuilder(overlay) {
        let activeScope = DOWNLOAD_FILENAME_SCOPES.POST;
        let dragged = null;

        function selectScope(scope) {
            activeScope = scope;
            overlay.querySelectorAll('.md-ig-template-row').forEach((row) => {
                row.classList.toggle('md-ig-template-row-active', row.dataset.scope === scope);
            });
        }

        function saveTemplate(scope, template) {
            downloadFilenamePreferences.set(scope, template);
            renderFilenameRow(overlay, scope);
            selectScope(scope);
        }

        overlay.querySelectorAll('.md-ig-template-row').forEach((row) => {
            const scope = row.dataset.scope;
            row.addEventListener('pointerdown', () => selectScope(scope));
            row.addEventListener('focusin', () => selectScope(scope));
            row.addEventListener('dragstart', (event) => {
                const chip = event.target.closest('.md-ig-template-token');
                if (!chip) return;
                dragged = {
                    token: chip.dataset.token,
                    scope,
                    index: [...row.querySelectorAll('.md-ig-template-token')].indexOf(chip),
                };
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', chip.dataset.token);
            });
            row.addEventListener('dragover', (event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = dragged?.scope === scope ? 'move' : 'copy';
                row.classList.add('md-ig-template-row-dragover');
            });
            row.addEventListener('dragleave', (event) => {
                if (!row.contains(event.relatedTarget)) row.classList.remove('md-ig-template-row-dragover');
            });
            row.addEventListener('drop', (event) => {
                event.preventDefault();
                row.classList.remove('md-ig-template-row-dragover');
                const token = dragged?.token || event.dataTransfer.getData('text/plain');
                if (!DOWNLOAD_FILENAME_TOKENS.includes(token)) return;

                const template = downloadFilenamePreferences.get(scope);
                const hoveredChip = event.target.closest('.md-ig-template-token');
                let insertAt = hoveredChip
                    ? [...row.querySelectorAll('.md-ig-template-token')].indexOf(hoveredChip)
                    : template.length;
                if (
                    hoveredChip &&
                    event.clientX > hoveredChip.getBoundingClientRect().left + hoveredChip.offsetWidth / 2
                ) {
                    insertAt++;
                }
                const existingIndex = template.indexOf(token);
                if (existingIndex >= 0) {
                    template.splice(existingIndex, 1);
                    if (existingIndex < insertAt) insertAt--;
                }
                template.splice(Math.max(0, insertAt), 0, token);
                saveTemplate(scope, template);
                dragged = null;
            });
            row.addEventListener('dragend', () => {
                dragged = null;
                row.classList.remove('md-ig-template-row-dragover');
            });
            row.addEventListener('click', (event) => {
                const removeButton = event.target.closest('.md-ig-template-token button');
                if (!removeButton) return;
                const token = removeButton.closest('.md-ig-template-token').dataset.token;
                const template = downloadFilenamePreferences.get(scope).filter((item) => item !== token);
                if (template.length) saveTemplate(scope, template);
            });
        });

        overlay.querySelectorAll('.md-ig-template-palette-token').forEach((chip) => {
            chip.addEventListener('dragstart', (event) => {
                dragged = { token: chip.dataset.token, scope: null, index: -1 };
                event.dataTransfer.effectAllowed = 'copy';
                event.dataTransfer.setData('text/plain', chip.dataset.token);
            });
            chip.addEventListener('dragend', () => {
                dragged = null;
            });
            chip.addEventListener('click', () => {
                const template = downloadFilenamePreferences.get(activeScope);
                if (!template.includes(chip.dataset.token)) template.push(chip.dataset.token);
                saveTemplate(activeScope, template);
            });
        });

        overlay.querySelectorAll('.md-ig-template-reset').forEach((button) => {
            button.addEventListener('click', () => {
                downloadFilenamePreferences.reset(button.dataset.scope);
                renderFilenameRow(overlay, button.dataset.scope);
            });
        });

        const dateFormatSelect = overlay.querySelector('.md-ig-date-format-select');
        dateFormatSelect.value = downloadFilenamePreferences.dateFormat;
        dateFormatSelect.addEventListener('change', () => {
            downloadFilenamePreferences.setDateFormat(dateFormatSelect.value);
            Object.values(DOWNLOAD_FILENAME_SCOPES).forEach((scope) => {
                renderFilenameRow(overlay, scope);
            });
        });

        Object.values(DOWNLOAD_FILENAME_SCOPES).forEach((scope) => {
            renderFilenameRow(overlay, scope);
        });
        selectScope(activeScope);
    }

    function createSettingsModal() {
        const scopeLabels = {
            [DOWNLOAD_FILENAME_SCOPES.POST]: instagramText('Publicaciones', 'Posts'),
            [DOWNLOAD_FILENAME_SCOPES.STORIES]: instagramText('Historias', 'Stories'),
            [DOWNLOAD_FILENAME_SCOPES.HIGHLIGHTS]: instagramText('Destacadas', 'Highlights'),
        };
        const overlay = document.createElement('dialog');
        overlay.className = MODAL_CLASS;
        overlay.hidden = true;
        overlay.dir = 'ltr';
        overlay.lang = instagramText('es', 'en');
        overlay.setAttribute('aria-labelledby', 'md-ig-settings-title');
        const title = instagramText('Ajustes de descarga', 'Downloader settings');
        const filenames = instagramText('Nombres de archivo', 'File names');
        overlay.innerHTML = `
            <section class="md-ig-settings-dialog">
                <header class="md-ig-settings-header">
                    <button type="button" class="md-ig-settings-back" aria-label="${instagramText('Volver', 'Back')}" hidden>${icon('back')}</button>
                    <h2 id="md-ig-settings-title">${title}</h2>
                    <button type="button" class="md-ig-settings-close" aria-label="${instagramText('Cerrar', 'Close')}" autofocus>${icon('close')}</button>
                </header>
                <div class="md-ig-settings-content">
                    <section class="md-ig-general-settings">
                        <h3 id="md-ig-layout-label">${instagramText('Botón de descarga', 'Download button')}</h3>
                        <div class="md-ig-layout" role="radiogroup" aria-labelledby="md-ig-layout-label">
                            ${mediaDownloaderButtonLayout('md-ig-download-ui-mode', instagramText,
                                instagramText('Junto a las acciones de publicaciones e historias.', 'Next to post and story actions.'),
                                instagramText('Botones en publicaciones e historias y un panel flotante.', 'Inline buttons on posts and stories plus a floating panel.'))}
                        </div>
                        <label class="md-ig-setting md-ig-button-side">${instagramText('Posición del botón', 'Button position')}
                            <select>
                                <option value="end">${instagramText('Derecha', 'Right')}</option>
                                <option value="start">${instagramText('Izquierda', 'Left')}</option>
                            </select>
                        </label>
                        <label class="md-ig-setting md-ig-panel-scroll">${instagramText('Desplazamiento', 'Scrolling')}
                            <select>
                                <option value="snap">${instagramText('Por elemento', 'One at a time')}</option>
                                <option value="free">${instagramText('Libre', 'Free')}</option>
                            </select>
                        </label>
                        <h3 id="md-ig-quality-label">${instagramText('Calidad de video', 'Video quality')}</h3>
                        <div class="md-ig-quality" role="radiogroup" aria-labelledby="md-ig-quality-label">
                            <label><input type="radio" name="md-ig-video-download-mode" value="highest">${instagramText('Máxima (DASH)', 'Highest (DASH)')}</label>
                            <label><input type="radio" name="md-ig-video-download-mode" value="h264">${instagramText('Compatible (H.264)', 'Compatible (H.264)')}</label>
                        </div>
                        <label class="md-ig-setting md-ig-fallback">
                            <span>${instagramText('Usar H.264 si falla DASH', 'Use H.264 if DASH fails')}
                                <small>${instagramText('La resolución puede ser menor.', 'Resolution may be lower.')}</small>
                            </span>
                            <input type="checkbox" role="switch" name="md-ig-video-download-fallback">
                        </label>
                        <button type="button" class="md-ig-setting md-ig-open-files">
                            ${icon('file')}
                            ${filenames}
                            ${icon('next')}
                        </button>
                    </section>
                    <section class="md-ig-filename-settings" hidden>
                        <p class="md-ig-settings-help">${instagramText('Elige una fila y pulsa una variable para añadirla. Arrastra las variables para cambiar el orden.', 'Select a row and click a variable to add it. Drag variables to reorder them.')}</p>
                        <label class="md-ig-date-format-setting">
                            <span>${instagramText("Formato de fecha", "Date format")}</span>
                            <select class="md-ig-date-format-select" aria-label="${instagramText("Formato de fecha", "Date format")}">
                                ${DOWNLOAD_DATE_FORMATS.map(
                                    (format) =>
                                        `<option value="${format}">${format} — ${DATE_FORMAT_EXAMPLES[format]}</option>`,
                                ).join('')}
                            </select>
                            <small>${instagramText("Usa la fecha de publicación en Instagram", "Uses the Instagram publication date")}</small>
                        </label>
                        <div class="md-ig-template-palette" aria-label="${instagramText("Variables disponibles", "Available file name variables")}">
                            ${DOWNLOAD_FILENAME_TOKENS.map(
                                (token) =>
                                    `<button type="button" class="md-ig-template-palette-token${
                                        DOWNLOAD_FILENAME_SINGLE_ONLY_TOKENS.includes(token)
                                            ? ' md-ig-template-palette-token-single-only'
                                            : ''
                                    }" draggable="true" data-token="${token}" title="${
                                        DOWNLOAD_FILENAME_SINGLE_ONLY_TOKENS.includes(token)
                                            ? instagramText('Solo para archivos individuales', 'Individual files only')
                                            : ''
                                    }">#${token}</button>`,
                            ).join('')}
                        </div>
                        <p class="md-ig-template-scope-note">${instagramText("Las variables con * se omiten en el nombre del ZIP.", "Variables marked with * are skipped in ZIP names.")}</p>
                        <div class="md-ig-template-groups">
                            ${Object.entries(scopeLabels)
                                .map(
                                    ([scope, label]) => `
                                    <div class="md-ig-template-group">
                                        <div class="md-ig-template-label">
                                            <strong>${label}</strong>
                                            <button type="button" class="md-ig-template-reset" data-scope="${scope}">${instagramText("Restablecer", "Reset")}</button>
                                        </div>
                                        <div class="md-ig-template-row" data-scope="${scope}" tabindex="0" aria-label="${label}"></div>
                                        <div class="md-ig-template-previews">
                                            <div class="md-ig-template-preview" data-scope="${scope}" data-kind="single"><span>${instagramText("Archivo", "Single file")}</span><code></code></div>
                                            <div class="md-ig-template-preview" data-scope="${scope}" data-kind="archive"><span>${instagramText("Archivo ZIP", "ZIP archive")}</span><code></code></div>
                                        </div>
                                    </div>`,
                                )
                                .join('')}
                        </div>
                    </section>
                </div>
            </section>`;

        const side = overlay.querySelector('.md-ig-button-side select');
        side.value = localStorage.getItem('igdButtonSide') === 'start' ? 'start' : 'end';
        side.onchange = () => {
            localStorage.setItem('igdButtonSide', side.value);
            placeInstagramControls();
        };
        const scrollMode = overlay.querySelector('.md-ig-panel-scroll select');
        scrollMode.value = localStorage.getItem('igdPanelScroll') === 'free' ? 'free' : 'snap';
        scrollMode.onchange = () => {
            localStorage.setItem('igdPanelScroll', scrollMode.value);
            placeInstagramControls();
        };
        const general = overlay.querySelector('.md-ig-general-settings');
        const files = overlay.querySelector('.md-ig-filename-settings');
        const openFiles = overlay.querySelector('.md-ig-open-files');
        const back = overlay.querySelector('.md-ig-settings-back');
        function showFiles(show) {
            general.hidden = show;
            files.hidden = back.hidden = !show;
            overlay.querySelector('h2').textContent = show ? filenames : title;
            if (overlay.open) (show ? back : openFiles).focus({ preventScroll: true });
            overlay.querySelector('.md-ig-settings-content').scrollTop = 0;
        }
        openFiles.onclick = () => showFiles(true);
        back.onclick = () => showFiles(false);
        overlay.addEventListener('cancel', event => {
            if (files.hidden) return;
            event.preventDefault();
            showFiles(false);
        });
        overlay.addEventListener('close', () => {
            overlay.hidden = true;
            showFiles(false);
        });
        overlay.addEventListener('click', event => {
            if (event.target === overlay) overlay.close();
        });
        overlay.querySelector('.md-ig-settings-close').onclick = () => overlay.close();
        overlay.querySelectorAll('input[name="md-ig-download-ui-mode"]').forEach((input) => {
            input.addEventListener('change', () => downloadUiPreferences.setMode(input.value));
        });
        overlay.querySelectorAll('input[name="md-ig-video-download-mode"]').forEach((input) => {
            input.addEventListener('change', () => videoDownloadPreferences.setMode(input.value));
        });
        overlay.querySelector('input[name="md-ig-video-download-fallback"]').addEventListener('change', (event) => {
            videoDownloadPreferences.setFallbackEnabled(event.target.checked);
        });
        bindFilenameBuilder(overlay);
        document.body.appendChild(overlay);
        return overlay;
    }

    showInstagramPreferences = openSettingsModal;
    function getSettingsModal() {
        return document.querySelector(`.${MODAL_CLASS}`) ?? createSettingsModal();
    }

    function openSettingsModal() {
        const modal = getSettingsModal();
        const selectedUiMode = modal.querySelector(
            `input[name="md-ig-download-ui-mode"][value="${downloadUiPreferences.mode}"]`,
        );
        if (selectedUiMode) selectedUiMode.checked = true;
        const selectedVideoMode = modal.querySelector(
            `input[name="md-ig-video-download-mode"][value="${videoDownloadPreferences.mode}"]`,
        );
        if (selectedVideoMode) selectedVideoMode.checked = true;
        modal.querySelector('input[name="md-ig-video-download-fallback"]').checked =
            videoDownloadPreferences.fallbackEnabled;
        const dateFormatSelect = modal.querySelector('.md-ig-date-format-select');
        if (dateFormatSelect) dateFormatSelect.value = downloadFilenamePreferences.dateFormat;
        Object.values(DOWNLOAD_FILENAME_SCOPES).forEach((scope) => {
            renderFilenameRow(modal, scope);
        });
        modal.hidden = false;
        if (!modal.open) modal.showModal();
    }

    window.addEventListener('downloadUiModeChange', () => {
        const modal = document.querySelector('.' + MODAL_CLASS);
        const selected = modal?.querySelector('input[value="' + downloadUiPreferences.mode + '"]');
        if (selected) selected.checked = true;
    });
})();
