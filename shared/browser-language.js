// Extension pages and isolated content scripts share the same browser UI language.
(() => {
    const locale = chrome.i18n?.getUILanguage?.() || navigator.language;
    const supported = value => /^(es|en)(?:[-_]|$)/i.exec(value)?.[1].toLowerCase();
    const language = supported(locale) || 'en';
    // At document_start the site may not have parsed its <html lang> yet.
    const pageLanguage = () => supported(document.documentElement?.lang) || language;
    globalThis.mediaDownloaderLanguage = {
        language,
        pageLanguage,
        pageText: (es, en) => pageLanguage() === 'es' ? es : en,
        text: (es, en) => language === 'es' ? es : en,
    };
})();
