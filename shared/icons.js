// One 24-unit grid for the content scripts, panel and Preact gallery.
(() => {
    const paths = Object.freeze({
        instagramDownload: 'M12 2v13.5m-5.5-5.4L12 15.6l5.5-5.5M2 14.5V18a4 4 0 0 0 4 4h12a4 4 0 0 0 4-4v-3.5',
        download: 'M12 3v12m-5-5 5 5 5-5M3 14v4a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3v-4',
        archive: 'M4 3h16a1.5 1.5 0 0 1 1.5 1.5V7H2.5V4.5A1.5 1.5 0 0 1 4 3ZM4 7v11a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V7m-8 3.5V17m-3-3 3 3 3-3',
        settings: 'M3 7h10m5 0h3M3 17h3m5 0h10M18 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM11 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
        file: 'M14 2.5H7A2.5 2.5 0 0 0 4.5 5v14A2.5 2.5 0 0 0 7 21.5h10a2.5 2.5 0 0 0 2.5-2.5V8L14 2.5ZM13.5 3v4a1.5 1.5 0 0 0 1.5 1.5h4M8.5 12.5h7m-7 4h4',
        folder: 'M2.5 7A2.5 2.5 0 0 1 5 4.5h4l3 3h7a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 19 19.5H5A2.5 2.5 0 0 1 2.5 17Z',
        detach: 'M14 3h7v7m0-7L10 14M9 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-3',
        close: 'M5.5 5.5l13 13m0-13-13 13',
        back: 'M15 5.5 8.5 12l6.5 6.5',
        next: 'M9 5.5l6.5 6.5L9 18.5',
        check: 'm4 12 5.25 5.25L20 6.5',
        refresh: 'M20.5 4.5V10H15m5.25-.75a8.5 8.5 0 1 0-.75 7',
        search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Zm-2.2 5.3L21 21',
        image: 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4ZM3.5 18l4.25-4.25a1.4 1.4 0 0 1 2 0L12 16l4.25-5.25a1.4 1.4 0 0 1 2.1-.1L21 13.5M10 8.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Z',
        audio: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
        play: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM10 8.5l5.5 3.5-5.5 3.5Z',
    });
    function svg(name) {
        return `<svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
    }
    globalThis.mediaDownloaderIcons = Object.freeze({ paths, svg });
})();
