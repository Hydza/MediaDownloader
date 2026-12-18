// Button layout choices for Instagram.
globalThis.mediaDownloaderButtonLayout = (name, t, inlineHint, bothHint) => {
    const layout = (value, label, drawing, hint) => `
        <label>
            <input type="radio" name="${name}" value="${value}" aria-describedby="${name}-hint-${value}">
            <svg viewBox="0 0 48 36" aria-hidden="true">
                <g opacity=".65">
                    <rect x="3" y="2" width="42" height="32" rx="6"/>
                    <path d="M3 22h42M9 28h5m4 0h2"/>
                </g>
                ${drawing}
            </svg>
            ${label}
        </label>
        <small id="${name}-hint-${value}">${hint}</small>`;
    const inline = '<path d="M36 25v6m-3-3 3 3 3-3" stroke-width="2.2"/>';
    const floating = '<rect x="22" y="10" width="18" height="7" rx="3.5" fill="currentColor" stroke="none"/>';
    return [
        layout('inline', t('Integrado', 'Inline'), inline, inlineHint),
        layout('panel', t('Flotante', 'Floating'), floating, t('Un botón flotante abre el panel de descargas.', 'A floating button opens the downloads panel.')),
        layout('both', t('Ambos', 'Both'), inline + floating, bothHint),
    ].join('');
};
