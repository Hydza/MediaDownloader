// Controls load with Facebook. Detection starts only after the user opts in.
(() => {
  if (globalThis.mediaDownloaderFacebook) return;
  globalThis.mediaDownloaderFacebook = true;

  function connected() {
    try { return Boolean(chrome.runtime?.id); } catch { return false; }
  }
  let prefs = {};
  const controlsEnabled = () => prefs.inPageButton !== false && !/^\/messages(?:\/|$)/.test(location.pathname);
  let updateControls, syncDetection;
  function changed(changes, area) {
    if (area !== 'local') return;
    if (changes.privacyConsent) syncDetection?.();
    if (!changes.settings) return;
    const previous = prefs;
    prefs = changes.settings.newValue || {};
    updateControls?.(previous);
  }
  chrome.storage.onChanged.addListener(changed);
  const initial = prefs;
  const ready = chrome.storage.local.get('settings').then(({settings}) => {
    if (prefs === initial) prefs = settings || {};
  }).catch(error => {
    if (connected() && !/context invalidated/i.test(error.message)) console.error('[MediaDownloader]', error);
  });

  const start = async () => {
    await ready;
    if (!connected()) return;
    const host = document.createElement('div');
    host.id = 'mediadownloader-facebook';
    const navHost = document.createElement('div');
    navHost.id = 'mediadownloader-facebook-nav';
    const root = host.attachShadow({ mode: 'closed' });
    const nav = navHost.attachShadow({ mode: 'closed' });
    const $ = selector => root.querySelector(selector);
    const t = globalThis.mediaDownloaderLanguage.pageText;
    const settingsText = t('Ajustes de descarga', 'Downloader settings');
    const fileTitle = t('Nombres de archivo','File names');
    const downloadText = t('Descargar', 'Download');
    const downloads = t('Descargas','Downloads');
    const glyphs = {
      downloadDock: '<path d="M4 11v6a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-6"/><path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5" stroke-width="2.25"/>',
      downloads: '<path fill="currentColor" stroke="none" d="M10 2.5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1V10h3.4a1 1 0 0 1 .7 1.7l-5.4 5.4a1 1 0 0 1-1.4 0l-5.4-5.4a1 1 0 0 1 .7-1.7H10z"/><path d="M3 15.5V19a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3.5" stroke-width="2.5"/>',
    };
    const icon = key => glyphs[key] ? `<svg viewBox="0 0 24 24" aria-hidden="true">${glyphs[key]}</svg>` : mediaDownloaderIcons.svg(key);
    const common = `
      :host{--ink:var(--primary-text,#080809);--muted:var(--secondary-text,#65686c);
        --base:var(--card-background,#fff);--soft:var(--secondary-button-background,#e2e5e9);
        --hover:var(--hover-overlay,rgba(0,0,0,.06));--line:var(--divider,#dddfe2);
        --blue:var(--primary-button-background,#0866ff);--accent:var(--accent-fb,#0866ff);
        font:normal 15px/1.34 var(--font-family-default,"Segoe UI Historic","Segoe UI",Helvetica,Arial,sans-serif);
        text-align:start;color:var(--ink);color-scheme:light}
      :host([dark]){--ink:var(--primary-text,#e4e6eb);--muted:var(--secondary-text,#b0b3b8);
        --base:var(--card-background,#252728);--soft:var(--secondary-button-background,#3b3d3e);
        --hover:var(--hover-overlay,rgba(255,255,255,.08));--line:var(--divider,#484a4c);
        --accent:var(--accent-fb,#75b6ff);color-scheme:dark}
      *{box-sizing:border-box} [hidden]{display:none!important}
      svg{width:20px;height:20px;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;fill:none;flex:none;pointer-events:none}
      button,input,select{font:inherit;color:inherit;accent-color:var(--blue)}
      button{border:0;background:none;padding:0;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;font-weight:600;border-radius:8px;min-height:34px}
      button:hover{background:var(--hover)} button:active{transform:scale(.98)}
      button:disabled{opacity:.52;cursor:default} :focus-visible{outline:2px solid var(--accent);outline-offset:1px}
    `;
    nav.innerHTML = `<style>${common}
      :host{display:block;margin:0 8px;container-type:inline-size}
      button{width:100%;justify-content:flex-start;padding:8px;gap:12px;min-height:48px;
        font-family:var(--row-font,inherit);font-size:var(--row-size,15px);font-weight:var(--row-weight,600);text-align:start}
      svg{width:32px;height:32px;padding:2px;color:var(--blue)}
      :host([dark]) svg{color:color-mix(in srgb,var(--blue) 76%,var(--ink))}
      span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      @container (max-width:140px){button{justify-content:center}span{display:none}}
    </style><button title="${settingsText}" aria-label="${downloads}">${icon('downloads')}<span>${downloads}</span></button>`;
    const iconButton = (id, glyph, title) => `<button id="${id}" class="round" title="${title}" aria-label="${title}">${icon(glyph)}</button>`;
    const close = t('Cerrar','Close');
    root.innerHTML = `<style>${common}
      :host{--gap:16px;--offset:76px;--fab:var(--base)}
      :host([dark]){--fab:#45484b}
      .dock{position:fixed;z-index:1001;inset-inline-end:var(--gap);bottom:var(--offset)}
      :host([start]) .dock{inset-inline-start:var(--gap);inset-inline-end:auto}
      #trigger{width:48px;height:48px;border-radius:50%;background:var(--fab);color:var(--ink);
        box-shadow:0 2px 4px var(--shadow-2,rgba(0,0,0,.12)),0 8px 16px rgb(0 0 0 / 12%)}
      #trigger svg{width:24px;height:24px;stroke-width:2}
      #trigger:hover,#trigger[aria-expanded="true"]{background:color-mix(in srgb,var(--ink) 8%,var(--fab))}
      #trigger:active{transform:scale(.95)}
      .primary,.primary:hover{background:var(--blue);color:white;padding:0 15px}
      .primary:hover{filter:brightness(.94)}
      .round{border-radius:50%;width:34px;flex:none}
      #list,dialog{color:var(--ink);background:var(--base);border-radius:14px;border:1px solid var(--line);box-shadow:0 8px 30px #0003;overflow:hidden;padding:0}
      #list{bottom:calc(var(--offset) + 60px);width:min(376px,100vw - 2 * var(--gap));max-height:min(70vh,100dvh - var(--offset) - 74px);display:flex;flex-direction:column}
      header,footer,.row,.tools,.item{display:flex;align-items:center;gap:10px}
      header{padding:11px 14px;border-bottom:1px solid var(--line);gap:4px}
      h2,h3,p{margin:0}h2{font-size:18px;flex:1;padding-inline:4px;letter-spacing:-.25px}
      .tools{font-size:14px;padding:6px 16px;color:var(--muted);justify-content:space-between;flex-wrap:wrap}
      #all,.token,#reset{color:var(--accent);padding:0 6px;font-weight:600;font-size:14px}
      #rows,dialog{overflow:auto;overscroll-behavior:contain;scrollbar-width:none;min-height:0}
      .item{height:92px;margin:0 8px;padding:8px;border-radius:10px;cursor:pointer}
      .item:hover{background:var(--hover)}
      .item:has(:checked){background:color-mix(in srgb,var(--blue) 10%,transparent)}
      .thumb{position:relative;width:66px;height:66px;flex:none;display:grid;place-items:center;background:var(--soft);border-radius:8px;overflow:hidden}
      .thumb img{width:100%;height:100%;position:absolute;inset:0;object-fit:cover}
      .copy{min-width:0;flex:1;font-weight:600;overflow-wrap:anywhere}
      input[type=checkbox],input[type=radio]{width:18px;height:18px;margin:0;flex:none;cursor:pointer}
      small{display:block;color:var(--muted);font-size:13px;font-weight:400;margin-top:3px}
      footer{justify-content:flex-end;padding:12px 16px;border-top:1px solid var(--line)}
      footer svg{width:17px;height:17px}footer button{gap:6px;white-space:nowrap}
      @media(max-width:370px){footer svg{display:none}}
      .secondary,header .close{background:var(--soft);padding:0 14px}
      #message:not(:empty){font-size:14px;text-align:center;color:var(--muted);padding:12px 20px;overflow-wrap:anywhere}
      dialog{margin:auto;width:min(490px,100vw - 24px);max-height:calc(100dvh - 32px)}
      dialog::backdrop{background:rgba(0,0,0,.52)}
      dialog header{position:sticky;top:0;background:var(--base);z-index:1;padding:12px 16px;justify-content:center}
      dialog h2{text-align:center;font-size:19px;padding-inline:36px}
      dialog .round{position:absolute;background:var(--soft)}
      #dismiss{inset-inline-end:14px}#back{inset-inline-start:14px}
      .content{padding:18px 20px 8px}h3{font-size:16px;margin-bottom:12px}
      #activation{margin-bottom:18px;padding:14px;background:color-mix(in srgb,var(--blue) 9%,transparent);border-radius:12px}
      #activation p,#activation details{font-size:13px;color:var(--muted);margin-top:5px}
      #activation summary{color:var(--accent);cursor:pointer;font-weight:600}
      #activate{font-size:14px;width:100%;margin-top:12px;min-height:38px}
      #activation-error:not(:empty),#error:not(:empty){margin-top:8px;color:var(--negative,#e41e3f);font-size:14px}
      .quality{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:8px}
      label{cursor:pointer}
      .quality label{position:relative;display:grid;place-items:center;text-align:center;gap:5px;font-size:14px;font-weight:600}
      .quality label:hover,dialog select:hover{background:var(--hover)}
      dialog input[type=radio]{position:absolute;width:1px;height:1px;opacity:0}
      dialog label:has(input[type=radio]:focus-visible){outline:2px solid var(--accent);outline-offset:2px}
      .row{justify-content:space-between;min-height:46px;padding:8px 0}
      .quality{background:var(--soft);padding:4px;border-radius:10px;gap:2px}
      .quality label{border:0;border-radius:7px;padding:8px 2px;color:var(--muted)}
      .quality label:has(:checked){color:var(--ink);background:var(--base);box-shadow:0 1px 3px #0002}
      input[role=switch]{appearance:none;width:40px;height:24px;padding:3px;background:var(--soft);border:0;border-radius:20px}
      input[role=switch]::before{display:block;content:'';width:18px;height:18px;border-radius:50%;background:var(--muted)}
      input[role=switch]:checked{background:var(--blue)}
      input[role=switch]:checked::before{transform:translateX(16px);background:white}
      :host(:dir(rtl)) input[role=switch]:checked::before{transform:translateX(-16px)}
      select,input[type=text]{background:var(--base);border:1px solid var(--line);padding:7px 9px;border-radius:8px;max-width:100%}
      dialog select{border:0;font-size:14px;padding-inline:6px}option{background:var(--base)}
      .item small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.item select{max-width:100%;font-size:13px;margin-top:4px;padding:3px}
      hr{border:none;border-top:1px solid var(--line);margin:10px 0 16px}
      #filenames{justify-content:start;width:100%;padding:14px 0;font-weight:400;margin-top:6px;border-top:1px solid var(--line);border-radius:0}
      #filenames svg:last-child{margin-inline-start:auto;color:var(--muted)}
      #files{padding-bottom:12px}
      #pattern{width:100%;font-family:ui-monospace,monospace;font-size:14px;padding:12px}
      .tokens{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 18px}
      .tokens .token{background:var(--soft);padding:0 10px;color:var(--ink)}
      #reset{margin-inline-start:auto}#preview{overflow-wrap:anywhere;font-family:ui-monospace,monospace;margin-top:6px}
      @media(max-width:420px){.content{padding:16px 14px 6px}.quality label{font-size:13px}.row{font-size:14px}}
      @media(prefers-reduced-motion:no-preference){#list,dialog[open]{animation:in .14s ease-out}@keyframes in{from{opacity:0;transform:translateY(5px)}}}
    </style>
    <button class="dock" id="trigger" title="${downloadText}" aria-label="${downloadText}" aria-expanded="false" aria-controls="list" hidden>${icon('downloadDock')}</button>
    <section class="dock" id="list" aria-label="${downloadText}" hidden>
      <header><h2>${t('Fotos y videos','Photos and videos')}</h2>
        ${iconButton('refresh','refresh',t('Actualizar','Refresh'))}${iconButton('settings','settings',settingsText)}${iconButton('close','close',close)}
      </header>
      <div class="tools" hidden><span id="count"></span><button id="all"></button></div>
      <div id="rows" role="list" aria-label="${t('Fotos y videos','Photos and videos')}"></div>
      <p id="message" role="status"></p>
      <footer hidden><button class="secondary" id="zip">${icon("archive")}${t('Guardar ZIP','Save as ZIP')}</button><button class="primary" id="save">${icon("download")}${downloadText}</button></footer>
    </section>
    <dialog aria-labelledby="heading">
      <header>${iconButton('back','back',t('Volver','Back'))}<h2 id="heading">${settingsText}</h2>${iconButton('dismiss','close',close)}</header>
      <div class="content">
        <section id="general">
          <section id="activation" hidden>
            <strong>${t('Detectar fotos y videos','Detect photos and videos')}</strong>
            <p>${t('MediaDownloader revisa el contenido y las solicitudes multimedia de Facebook en tu navegador. Tú eliges qué guardar.', 'MediaDownloader checks Facebook content and media requests in your browser. You choose what to save.')}</p>
            <details><summary>${t('Cómo se usan tus datos','How your data is used')}</summary>
              <p>${t('Las vistas previas y las descargas se conectan a Facebook y a su red de distribución. Los enlaces y registros de descarga duran una sesión. Los ajustes y diagnósticos se guardan en tu dispositivo. La detección continúa en las páginas permitidas hasta que deshabilites o elimines la extensión.', 'Previews and downloads contact Facebook and its CDN. Links and download records last for the session. Settings and diagnostics stay on this device. Detection continues on allowed pages until you disable or remove the extension.')}</p>
            </details>
            <button class="primary" id="activate">${t('Aceptar y activar detección','Agree and enable detection')}</button>
            <p id="activation-error" role="alert"></p>
          </section>
          <h3>${t('Botón de descarga','Download button')}</h3>
          <label class="row">${t('Posición del botón flotante','Floating button position')}
            <select name="pageSide"><option value="end">${t('Derecha','Right')}</option><option value="start">${t('Izquierda','Left')}</option></select></label>
          <label class="row"><span>${t('Mostrar también sobre videos','Also show on videos')}<small>${t('Las fotos se descargan desde el panel flotante.', 'Download photos from the floating panel.')}</small></span><input type="checkbox" role="switch" name="pageMode"></label>
          <hr>
          <h3 id="quality-label">${t('Calidad de video','Video quality')}</h3>
          <div class="quality" role="radiogroup" aria-labelledby="quality-label">
            <label><input type="radio" name="defaultQuality" value="highest">${t('Más alta','Highest')}</label>
            <label><input type="radio" name="defaultQuality" value="lowest">${t('Más baja','Lowest')}</label>
            <label><input type="radio" name="defaultQuality" value="ask">${t('Preguntar','Ask')}</label>
          </div>
          <label class="row"><span>${t('Combinar video y audio','Merge video and audio')}<small>${t('Une las pistas compatibles en un MP4.','Combine compatible tracks into one MP4.')}</small></span><input type="checkbox" role="switch" name="directDownload"></label>
          <label class="row"><span>${t('Guardar en la carpeta MediaDownloader','Save in the MediaDownloader folder')}</span><input type="checkbox" role="switch" name="subfolder"></label>
          <button id="filenames">${icon('file')}${fileTitle}${icon('next')}</button>
        </section>
        <section id="files" hidden>
          <h3><label for="pattern">${t('Plantilla','Template')}</label></h3>
          <input type="text" maxlength="200" id="pattern" name="filenameTemplate" spellcheck="false">
          <div class="tokens">${['source','date','id'].map(k=>'<button class="token">{'+k+'}</button>').join('')}<button id="reset">${t('Restablecer','Reset')}</button></div>
          <strong>${t('Vista previa','Preview')}</strong>
          <small id="preview"></small>
        </section>
        <p id="error" role="alert"></p>
      </div>
    </dialog>`;
    const modal = $('dialog');
    const list = $('#list');
    const trigger = $('#trigger');
    const pattern = $('#pattern');
    const rows = $('#rows');
    const rowList = createMediaDownloaderList(rows);
    let entries = [];
    const message = $('#message');
    const defaultPattern = '{source}-{date}-{id}';
    let busy = false;
    let revision = 0;
    let previousUrl = location.href;
    let manualSelection = false;
    let refreshPending = false;
    let refreshTimer;
    let visibility;
    let viewport;
    let viewportKey = '';
    let mediaChanged = false;
    let storyRetry;
    function resetStoryRetry() {
      clearTimeout(storyRetry);
      storyRetry = undefined;
    }
    const inView = new Set();
    const detector = () => globalThis.__mediaDownloaderFacebookContentInstance;
    let frame;
    let navRetry;
    let navDirty = false;
    let saveTimer;
    let writing = Promise.resolve();
    const listeners = new AbortController();
    const observer = new MutationObserver(records => {
      if (!connected()) return dispose();
      if (visibility) {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (node.nodeType === 1) observeMedia(node);
          }
        }
      }
      if (previousUrl !== location.href ||
          records.some(r => r.target === document.documentElement || r.target === document.body)) return schedule();
      if (!controlsEnabled() || (host.isConnected && navHost.isConnected)) return;
      // Views without a side menu never mount the row. Look for it once per second at most.
      if (host.isConnected && navRetry) navDirty = true;
      else schedule();
    });
    // Limit geometry and occlusion checks to intersecting elements. While
    // closed or hidden the picker releases its viewport observer and targets.
    function observeMedia(node) {
      if (node.matches('img,video')) visibility.observe(node);
      else if (node.firstElementChild) {
        for (const el of node.querySelectorAll('img,video')) visibility.observe(el);
      }
    }
    function stopWatching() {
      resetStoryRetry();
      visibility?.disconnect();
      visibility = null;
      inView.clear();
      viewportKey = '';
      if (detector()) detector().watching = false;
    }
    function watchMedia() {
      if (list.hidden || document.hidden || visibility) return;
      if (detector()) detector().watching = true;
      visibility = new IntersectionObserver((changes, source) => {
        if (source !== visibility) return;
        let changed = false;
        for (const {target, isIntersecting} of changes) {
          if (!target.isConnected) source.unobserve(target);
          if (isIntersecting && target.isConnected) {
            inView.add(target);
            changed = true;
          } else if (inView.delete(target)) changed = true;
        }
        if (changed) scheduleRefresh();
      }, {threshold: [0, 0.25, 0.75]});
      observeMedia(document.body);
    }
    function closeList() {
      const focused = list.contains(root.activeElement);
      stopWatching();
      revision++;
      viewport = null;
      entries = [];
      rowList.set([]);
      manualSelection = false;
      clearTimeout(refreshTimer);
      refreshTimer = null;
      refreshPending = false;
      list.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (focused) trigger.focus({preventScroll:true});
    }
    function scheduleRefresh() {
      if (list.hidden) return;
      refreshPending = true;
      if (document.hidden || busy || refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        if (refreshPending && !list.hidden && !document.hidden) void refresh();
      }, 90);
    }
    function finishOperation() {
      busy = false;
      controls();
      if (refreshPending) scheduleRefresh();
    }
    function syncPage() {
      frame = 0;
      if (!connected()) return dispose();
      if (location.href !== previousUrl) {
        previousUrl = location.href;
        resetStoryRetry();
        viewportKey = '';
        viewport = null;
        manualSelection = false;
        entries = [];
        rowList.set([]);
        revision++;
        controls();
        message.textContent = t('Buscando…','Looking for media…');
        scheduleRefresh();
      }
      if (!controlsEnabled()) {
        closeList();
        modal.close();
        navHost.remove();
        host.remove();
        return;
      }
      if (!host.isConnected) document.body.append(host);
      const fullscreen = !!document.fullscreenElement;
      const dark = document.documentElement.classList.contains('__fb-dark-mode') ||
        getComputedStyle(document.documentElement).colorScheme === 'dark' ||
        (!document.documentElement.classList.contains('__fb-light-mode') &&
          (getComputedStyle(document.body).backgroundColor.match(/^rgb\((\d+)/)?.[1] < 110 ||
           (getComputedStyle(document.body).backgroundColor === 'rgba(0, 0, 0, 0)' && matchMedia('(prefers-color-scheme: dark)').matches)));
      for (const node of [host,navHost]) node.toggleAttribute('dark', dark);
      host.toggleAttribute('start', prefs.pageSide === 'start');
      trigger.hidden = fullscreen;
      if (fullscreen) closeList();
      if (navHost.isConnected && navHost.getBoundingClientRect().width > 0) return;
      // Prefer the profile row of the left navigation, never the horizontal top bar.
      const menus = document.querySelectorAll('[role="navigation"],nav,[data-pagelet="LeftRail"]');
      for (const menu of menus) {
        const box = menu.getBoundingClientRect();
        if (box.width < 44 || box.width > 490 || box.height < 150 ||
            (box.left > 80 && document.dir !== 'rtl') || menu.closest('header,[role="banner"],[role="dialog"]')) continue;
        const links = [...menu.querySelectorAll('a[href]')].filter(a => a.offsetHeight >= 28);
        const profile = links.find(a => a.querySelector('img,svg image') && !a.closest('[role=main]')) || links[0];
        if (!profile) continue;
        let row = profile;
        while (row.parentElement && row.parentElement !== menu && row.parentElement.children.length === 1)
          row = row.parentElement;
        if (row.parentElement?.closest('a,button,[role=button]')) continue;
        const font = getComputedStyle(profile.querySelector('span[dir],span') || profile);
        navHost.style.setProperty('--row-font',font.fontFamily);
        navHost.style.setProperty('--row-size',font.fontSize);
        navHost.style.setProperty('--row-weight',font.fontWeight);
        if (row.nextElementSibling !== navHost) row.after(navHost);
        break;
      }
      if (!navHost.isConnected) navRetry ??= setTimeout(() => {
        navRetry = undefined;
        if (navDirty) schedule();
        navDirty = false;
      }, 1000);
    }
    function schedule() {
      if (!document.hidden && !frame) frame = requestAnimationFrame(syncPage);
    }
    function dispose() {
      if (listeners.signal.aborted) return;
      observer.disconnect();
      closeList();
      rowList.dispose();
      listeners.abort();
      navHost.remove();
      host.remove();
      clearTimeout(saveTimer);
      clearTimeout(refreshTimer);
      clearTimeout(navRetry);
      cancelAnimationFrame(frame);
      try {
        chrome.storage.onChanged.removeListener(changed);
        chrome.runtime.onMessage.removeListener(command);
      } catch {}
      delete globalThis.mediaDownloaderFacebook;
    }
    updateControls = previous => {
      const scopeChanged = (previous.libraryScope || 'tab') !== (prefs.libraryScope || 'tab');
      if (scopeChanged) {
        entries = [];
        rowList.set([]);
        closeList();
        revision++;
      }
      if (modal.open) reflect();
      schedule();
    };
    async function send(name, data = {}) {
      const response = await chrome.runtime.sendMessage({ type:'MEDIADOWNLOADER_FB_PAGE_' + name, ...data });
      if (!response?.ok) {
        const error = response?.error;
        if (!error) throw new Error(t('Recarga Facebook.','Reload Facebook.'));
        throw new Error(t(globalThis.mediaDownloaderFacebookError(error) || 'No se pudo completar la operación. Actualiza la publicación e inténtalo de nuevo.', error));
      }
      return response;
    }
    function patch(data) {
      $('#error').textContent = '';
      writing = writing.then(() => send('SETTINGS',{patch:data})).catch(error => {
        $('#error').textContent = error.message;
        reflect();
      });
    }
    function preview() {
      const date = new Date().toISOString().slice(0,19).replaceAll(':','-');
      const base = (pattern.value || defaultPattern).replaceAll('{date}',date).replaceAll('{source}','reel')
        .replaceAll('{id}','13452890').replace(/[^a-z0-9._-]+/gi,'-').replace(/^[-.]+|[-.]+$/g,'').slice(0,120);
      $('#preview').textContent = (base || 'mediadownloader') + '.mp4';
    }
    function reflect() {
      for (const el of modal.querySelectorAll('[name]')) {
        const key = el.name;
        if (key === 'pageMode') el.checked = ['both','inline'].includes(prefs.pageMode);
        else if (el.type === 'radio') el.checked = el.value === (prefs[key] || 'highest');
        else if (el.type === 'checkbox') el.checked = key === 'directDownload' ? !prefs[key] : prefs[key] !== false;
        else if (el === pattern) {
          if (root.activeElement !== el && !saveTimer) el.value = prefs.filenameTemplate || defaultPattern;
        } else el.value = prefs[key] || (key === 'pageSide' ? 'end' : 'highest');
      }
      preview();
    }
    function showFiles(show) {
      $('#general').hidden = show;
      $('#files').hidden = $('#back').hidden = !show;
      $('#heading').textContent = show ? fileTitle : settingsText;
      if (modal.open) (show ? $('#back') : $('#filenames')).focus({preventScroll:true});
      modal.scrollTop = 0;
    }
    $('#filenames').onclick = () => showFiles(true);
    $('#back').onclick = () => showFiles(false);
    modal.addEventListener('cancel', event => {
      if ($('#files').hidden) return;
      event.preventDefault();
      showFiles(false);
    });
    const activate = $('#activate');
    const activation = $('#activation');
    let enabled = false;
    let downloadAfterActivation = false;
    let requestId = 0;
    async function checkDetection(action = 'STATUS') {
      const id = ++requestId;
      let status;
      try {
        status = await chrome.runtime.sendMessage({type:'MEDIADOWNLOADER_FB_CONSENT_' + action});
      } catch {
        if (!connected()) {
          dispose();
          return false;
        }
      }
      if (id !== requestId) return enabled;
      enabled = status?.enabled === true;
      activation.hidden = enabled;
      const error = $('#activation-error');
      if (status?.error === 'storage') error.textContent = t('No se pudo guardar tu elección. Revisa el almacenamiento del navegador.', 'Could not save your choice. Check browser storage.');
      else if (status?.error === 'scripts') error.textContent = t('Revisa el acceso a Facebook en los permisos de la extensión y vuelve a intentarlo.', 'Check Facebook site access in extension permissions and retry.');
      else if (status?.error || !status) error.textContent = t('Recarga la extensión y vuelve a abrir Facebook.', 'Reload the extension and reopen Facebook.');
      else error.textContent = '';
      return enabled;
    }
    function openSettings() {
      reflect();
      if (!modal.open) {
        showFiles(false);
        modal.showModal();
      }
      if (!enabled && !activate.disabled && !downloadAfterActivation) void checkDetection();
    }
    activate.onclick = async event => {
      if (!event.isTrusted || activate.disabled || !modal.open) return;
      activate.disabled = true;
      activate.textContent = t('Activando…','Enabling…');
      const active = await checkDetection('ACCEPT');
      activate.disabled = false;
      activate.textContent = t('Aceptar y activar detección','Agree and enable detection');
      if (!active || !modal.open) return;
      if (downloadAfterActivation && !trigger.hidden) {
        modal.close();
        toggle();
      } else {
        modal.scrollTop = 0;
        $('#dismiss').focus({preventScroll:true});
      }
    };
    syncDetection = () => {
      if (modal.open && !activate.disabled) void checkDetection();
    };
    function savePattern() {
      clearTimeout(saveTimer);
      saveTimer = 0;
      if (!pattern.value.trim()) pattern.value = defaultPattern;
      patch({filenameTemplate:pattern.value});
    }
    function typePattern() {
      preview();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(savePattern,500);
    }
    pattern.addEventListener('input',typePattern);
    modal.addEventListener('close',() => { downloadAfterActivation = false; if (saveTimer) savePattern(); });
    for (const token of root.querySelectorAll('.token')) token.onclick = () => {
      if (pattern.value.length + token.textContent.length > 200) return;
      pattern.setRangeText(token.textContent,pattern.selectionStart,pattern.selectionEnd,'end');
      pattern.focus();
      typePattern();
    };
    $('#reset').onclick = () => { pattern.value = defaultPattern; preview(); savePattern(); };
    modal.onchange = event => {
      const el = event.target;
      if (!el.name || el === pattern) return;
      if (el.name === 'pageMode') return patch({pageMode: el.checked ? 'both' : 'panel'});
      patch({[el.name]: el.type === 'checkbox' ? (el.name === 'directDownload' ? !el.checked : el.checked) : el.value});
    };
    $('#dismiss').onclick = () => modal.close();
    modal.onclick = event => {
      if (event.target !== modal) return;
      const r = modal.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) modal.close();
    };
    nav.querySelector('button').onclick = openSettings;
    $('#settings').onclick = openSettings;
    $('#close').onclick = closeList;
    const selected = () => entries.filter(entry => entry.checked).map(entry => entry.value);
    function controls() {
      const count = selected().length;
      const total = entries.length;
      $('#count').textContent = count + ' / ' + total + t(' seleccionados',' selected');
      $('#all').textContent = count === total ? t('Desmarcar','Deselect') : t('Seleccionar todo','Select all');
      $('footer').hidden = $('.tools').hidden = !total;
      for (const el of list.querySelectorAll('button:not(#close),input,select')) el.disabled = busy;
      $('#save').disabled = $('#zip').disabled = !count || busy;
    }
    function mediaRow(entry) {
      const {card} = entry;
      const row = document.createElement('div');
      row.setAttribute('role', 'listitem');
      const label = document.createElement('label');
      label.className = 'item';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.value = entry.value;
      check.checked = entry.checked;
      check.onchange = () => {
        manualSelection = true;
        entry.checked = check.checked;
        controls();
      };
      const thumb = document.createElement('span');
      thumb.className = 'thumb';
      thumb.innerHTML = icon(card.kind === 'video' ? 'play' : 'image');
      if (card.thumb) {
        const img = new Image();
        img.loading = 'lazy';
        img.alt = '';
        img.onerror = () => img.remove();
        img.src = card.thumb;
        thumb.append(img);
      }
      const copy = document.createElement('span');
      copy.className = 'copy';
      const title = card.kind === 'video' ? 'Video' : t('Foto','Photo');
      copy.textContent = title + (card.now ? t(' · Actual',' · Current') : '');
      const detail = document.createElement('small');
      const source = { page:t('Publicación','Post'), story:t('Historia','Story'), reel:'Reel', highlight:t('Destacada','Highlight') };
      detail.textContent = [source[card.source],card.kind === 'video' && card.options.length === 1 && card.options[0].label,
        card.durationSec && Math.round(card.durationSec) + ' s'].filter(Boolean).join(' · ');
      copy.append(detail);
      if (card.options.length > 1) {
        const quality = document.createElement('select');
        quality.setAttribute('aria-label',t('Calidad','Quality'));
        for (const opt of card.options) quality.add(new Option(opt.label,opt.id));
        quality.value = check.value;
        quality.onchange = () => { manualSelection = true; entry.value = check.value = quality.value; entry.checked = check.checked = true; controls(); };
        copy.append(quality);
      }
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'round';
      save.setAttribute('aria-label',downloadText + ' ' + title);
      save.innerHTML = icon('download');
      save.onclick = () => download([check.value],false);
      label.append(check,thumb,copy,save);
      for (const el of label.querySelectorAll('input,select,button')) el.disabled = Boolean(busy);
      row.append(label);
      return row;
    }
    function sameCard(card, previous) {
      return card.key === previous.key && card.now === previous.now && card.thumb === previous.thumb &&
        card.source === previous.source && card.durationSec === previous.durationSec &&
        card.preferred === previous.preferred && card.options.length === previous.options.length &&
        card.options.every((opt, i) => opt.id === previous.options[i].id && opt.label === previous.options[i].label);
    }
    async function refresh(force = false) {
      if (busy) return scheduleRefresh();
      refreshPending = false;
      clearTimeout(refreshTimer);
      refreshTimer = null;
      const content = detector();
      if (!content?.active || !content.readViewport) {
        message.textContent = t('Esperando la detección. Si tarda, recarga Facebook.', 'Waiting for detection. Reload Facebook if it takes too long.');
        return;
      }
      content.watching = true;
      const startedAt = performance.now();
      const next = content.readViewport(inView);
      const key = JSON.stringify(next);
      if (key !== viewportKey) resetStoryRetry();
      if (!force && key === viewportKey && (!mediaChanged ||
          (!next.story && !next.hasVideo && !next.videos.length && entries.length === next.images.length))) {
        mediaChanged = false;
        return;
      }
      mediaChanged = false;
      const current = ++revision;
      const previous = new Set(manualSelection ? selected() : []);
      if (!entries.length) message.textContent = t('Buscando…','Looking for media…');
      busy = true;
      controls();
      try {
        await writing;
        const {cards} = next.images.length || next.videos.length || next.hasVideo || (next.story && next.mark)
          ? await send('LIST', {viewport: next}) : {cards: []};
        if (current !== revision || list.hidden || previousUrl !== location.href) return;
        // Clear stale actions immediately, but give a transitioning story one
        // chance to mount even when Facebook emits no further media events.
        if (cards.length || !next.story) resetStoryRetry();
        else if (storyRetry === undefined && !document.hidden) {
          storyRetry = setTimeout(() => {
            storyRetry = null;
            if (list.hidden || document.hidden) return;
            mediaChanged = true;
            void refresh();
          }, 450);
        }
        const waiting = Boolean(storyRetry);
        mdTrace('picker.list', { ms: performance.now() - startedAt, count: cards.length, story: !!next.story,
          images: next.images.length, videos: next.videos.length, player: next.hasVideo, marked: !!next.mark },
          null, next.story && !cards.length && !waiting ? 'warn' : 'info');
        viewport = next;
        viewportKey = key;
        // A new GraphQL batch may add only off-screen assets. Keep mounted
        // thumbnails and keyboard focus if none of the visible cards changed.
        if (!force && cards.length && cards.length === entries.length &&
            cards.every((card, index) => sameCard(card, entries[index].card))) return;
        if (manualSelection) {
          const before = new Set(entries.map(entry => entry.card.key));
          if (!cards.some(card => before.has(card.key))) manualSelection = false;
        }
        entries = cards.map(card => {
          const value = card.options.find(o => previous.has(o.id))?.id || card.preferred;
          return {id: card.key, card, value, checked: manualSelection ? previous.has(value) : card.now};
        });
        rowList.set(entries, mediaRow, !manualSelection);
        message.textContent = cards.length ? '' : waiting ? t('Buscando…','Looking for media…')
          : t('No hay fotos ni videos visibles.', 'No visible photos or videos.');
      } catch (error) {
        mdTrace('picker.list', { ms: performance.now() - startedAt }, error);
        if (current === revision) message.textContent = error.message;
      } finally {
        finishOperation();
      }
    }
    async function download(ids,zip) {
      if (busy || !ids.length) return;
      busy = true;
      controls();
      const current = revision;
      const scope = viewport;
      const done = mdTrace.time('picker.save', { count: ids.length, zip });
      try {
        // Stories can auto-advance between painting the list and pressing Save.
        if (scope?.story && JSON.stringify(detector()?.readViewport(inView)) !== viewportKey) {
          scheduleRefresh();
          return;
        }
        if (zip) {
          message.textContent = t('Preparando ZIP…','Preparing ZIP…');
          await send('SAVE',{ids,zip,viewport:scope});
        } else {
          // One unavailable file must not cancel the rest of the selection.
          let failed = 0, reason;
          for (const [i,id] of ids.entries()) {
            if (current === revision) message.textContent = t('Guardando ','Saving ') + (i+1) + ' / ' + ids.length;
            try {
              await send('SAVE',{ids:[id],viewport:scope});
            } catch (error) {
              if (!connected()) throw error;
              failed++;
              reason = error;
            }
          }
          if (failed) {
            if (ids.length > 1) reason.message = t('Fallaron ','Failed: ') + failed + ' / ' + ids.length + '. ' + reason.message;
            throw reason;
          }
        }
        done({ submitted: true });
        if (current === revision) message.textContent = t('Descarga completada','Download complete');
      } catch (error) {
        done({}, error);
        if (current === revision) message.textContent = error.message;
      } finally {
        finishOperation();
      }
    }
    $('#all').onclick = () => {
      manualSelection = true;
      const choose = selected().length < entries.length;
      for (const entry of entries) entry.checked = choose;
      for (const input of rows.querySelectorAll('input')) input.checked = choose;
      controls();
    };
    $('#refresh').onclick = () => refresh(true);
    $('#save').onclick = () => download(selected(),false);
    $('#zip').onclick = () => download(selected(),true);
    async function toggle() {
      if (!list.hidden) return closeList();
      if (!enabled && !await checkDetection()) {
        if (listeners.signal.aborted) return;
        downloadAfterActivation = true;
        openSettings();
        return;
      }
      list.hidden = false;
      trigger.setAttribute('aria-expanded','true');
      watchMedia();
      void refresh(true);
    }
    trigger.onclick = () => toggle();
    function command(msg,sender,respond) {
      if (sender.id !== chrome.runtime.id || msg?.type !== globalThis.mdMessages.FB_SETTINGS) return;
      if (host.isConnected) openSettings();
      respond({ok:host.isConnected});
    }
    for (const container of [root,nav]) {
      for (const name of ['click','pointerdown','keydown']) container.addEventListener(name,e=>e.stopPropagation());
    }
    root.addEventListener('keydown',e=>{
      if (e.key === 'Escape' && !modal.open) closeList();
    });
    document.addEventListener('keydown',event=>{
      if (!host.isConnected || modal.open || event.defaultPrevented || event.repeat ||
          event.target?.isContentEditable || event.target?.closest?.('input,textarea,select,[role=textbox]') ||
          event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.key === 'Escape') closeList();
      if (prefs.keysEnabled !== false && event.key === 'D' && event.shiftKey && !document.fullscreenElement) toggle();
    },{signal:listeners.signal});
    chrome.runtime.onMessage.addListener(command);
    function onMediaChanged(event) {
      if (list.hidden || document.hidden) return;
      if (event.type === 'mediaDownloaderMediaReady' && viewport) {
        if (!viewport.story && viewport.images.length === entries.length &&
            !viewport.hasVideo && !viewport.videos.length) return;
        // A photo-only batch cannot resolve an active video without visible photos.
        if (event.detail?.hasVideo === false && viewport.hasVideo && !viewport.images.length) return;
      }
      mediaChanged = true;
      scheduleRefresh();
    }
    for (const name of ['mediaDownloaderPlayingChanged','mediaDownloaderMediaReady','mediaDownloaderDetectorReady']) {
      document.addEventListener(name, onMediaChanged, {signal:listeners.signal});
    }
    // Facebook sometimes recycles an image without moving its bounding box.
    for (const type of ['load','loadedmetadata']) {
      document.addEventListener(type, event => {
        if (inView.has(event.target)) scheduleRefresh();
      }, {capture:true, signal:listeners.signal});
    }
    document.addEventListener('scrollend', scheduleRefresh, {capture:true, signal:listeners.signal});
    window.addEventListener('resize', scheduleRefresh, {signal:listeners.signal});
    document.addEventListener('visibilitychange', () => {
      schedule();
      if (document.hidden) stopWatching();
      else {
        watchMedia();
        scheduleRefresh();
      }
    }, {signal:listeners.signal});
    observer.observe(document.body,{childList:true,subtree:true});
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['class','style','dir']});
    window.navigation?.addEventListener('currententrychange',schedule,{signal:listeners.signal});
    for (const type of ['resize','popstate','pageshow','fullscreenchange']) window.addEventListener(type,schedule,{signal:listeners.signal});
    syncPage();
  };
  if (document.body) void start();
  else {
    const bodyReady = new MutationObserver(() => {
      if (!document.body) return;
      bodyReady.disconnect();
      void start();
    });
    bodyReady.observe(document, {childList:true, subtree:true});
  }
})();
