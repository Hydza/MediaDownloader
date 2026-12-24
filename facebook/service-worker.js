import { downloadNamed } from "../shared/download-names.js";
import { syncOffscreenTrace } from "../shared/diagnostic-store.js";
import {
  ACCENTS, DEFAULT_ACCENT, PANEL_TINTS, DEFAULT_TINT,
  BACKDROPS, CORNERS,
} from "./appearance.js";
import {
  isNumericMediaId, storyDomIdFromMark, durableStoryMarkPortion, durableStoryCardKey,
  isProvisionalStoryMark, isFbcdn, isStaticFbAsset, DASH_BYTE_RANGE_PARAMS,
  widenDashUrl, fileExtensionFor, identityHash, MEDIA_ID_MAX_LEN,
  mediaId, historicalAliasOwners, activeMediaIds, matchesActiveMediaId,
  trackKey, isMp4RemuxUrl, fbAssetKeys, resolutionOf,
  videoGroupKey, makeItem, MEDIA_KINDS, MEDIA_SOURCES,
  MAX_MEDIA_URL_LEN, MAX_MEDIA_ITEM_BYTES, imagePixelArea, mediaItemWeight,
  normalizeStoryIds, mergeStoryIds, normalizeMediaCandidate, normalizeMergeCandidate,
  isNewerSignedMediaUrl, playingTimestampIsFutureEpoch, belowMinResolution, isDownloadable,
  bitrate, willHaveAudio, defaultTarget,
} from "./media.js";

(() => {
  var REASONS = {
    graphqlBodyTooLarge: true,
    scanQueueEvicted: true,
    jsonLineTooLarge: true,
    jsonLineParseError: true,
    harvestDepthExceeded: true,
    scanOutputCapped: true,
    documentScanCapped: true,
    mediaIngressRejected: true,
    unknownCodec: true,
    mpdParseError: true,
    drmSkipped: true,
    repNoFbcdnBase: true,
    storageMaxItemsEvicted: true,
    storageQuotaEvicted: true,
    playingAmbiguous: true,
    playingNoTrackMatch: true,
    playingUnanchored: true,
    playingCaptureWait: true,
    captureGraphql: true,
    captureDom: true,
    captureNetwork: true,
    buttonOffered: true,
    buttonHidden: true,
    overlayQueryFailed: true
  };
  var DIAG_REASONS = Object.keys(REASONS);
  var counters = new Map();
  function diagBump(reason, n = 1) {
    counters.set(reason, (counters.get(reason) ?? 0) + n);
  }
  function diagSnapshot() {
    return Object.fromEntries(counters);
  }
  function diagDrain() {
    const out = diagSnapshot();
    counters.clear();
    return out;
  }
  function sanitizeDiagCounters(raw) {
    if (!raw || typeof raw !== "object") return {};
    const out = {};
    const record = raw;
    for (const key of DIAG_REASONS) {
      const value = record[key];
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) continue;
      out[key] = value;
    }
    return out;
  }
  function addBoundedCounters(target, source, keys, max) {
    for (const key of keys) {
      const value = source[key];
      if (value === void 0 || value <= 0 || !Number.isSafeInteger(value)) continue;
      target[key] = Math.min(max, (target[key] ?? 0) + value);
    }
  }

  var CONTEXTS = {
    hook: true,
    content: true,
    worker: true,
    panel: true,
    offscreen: true
  };
  var DIAG_EVENT_MAX = 400;
  var MAX_DATA_KEYS = 12;
  var MAX_STRING = 200;
  var MAX_EV_NAME = 48;
  function createEventRing(max) {
    const events = [];
    let dropped = 0;
    return {
      get length() {
        return events.length;
      },
      push(event) {
        events.push(event);
        if (events.length > max) {
          events.shift();
          dropped += 1;
        }
      },
      clear() {
        events.length = 0;
        dropped = 0;
      },
      drain(ctx, extra) {
        const out = events.splice(0, events.length);
        if (dropped > 0) {
          out.unshift({ at: Date.now(), ctx, ev: "logOverflow", lvl: "warn", data: { dropped, ...extra } });
          dropped = 0;
        }
        return out;
      }
    };
  }
  var context = "content";
  var ring = createEventRing(DIAG_EVENT_MAX);
  function setDiagContext(ctx) {
    context = ctx;
  }
  function clampString(value, max) {
    return value.length <= max ? value : `${value.slice(0, max - 1)}\u2026`;
  }
  function redactUrl(raw) {
    if (typeof raw !== "string" || raw.length === 0) return "";
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return clampString(parsed.protocol + "…", 160);
      // The origin is useful for diagnostics; paths, query tokens and fragments
      // can identify a profile or grant access to a signed media URL.
      return clampString(parsed.protocol + "//" + parsed.host + (parsed.pathname === "/" ? "/" : "/…"), 160);
    } catch {
      return raw.startsWith("/") ? "/…" : "[url]";
    }
  }
  // The log can be exported. Text never enters it: only sizes, times, states and flags.
  function clampData(raw) {
    if (raw == null) return void 0;
    const out = {};
    let keys = 0;
    for (const [key, value] of Object.entries(raw)) {
      if (keys >= MAX_DATA_KEYS) break;
      if (!Number.isFinite(value) && typeof value !== "boolean") continue;
      out[clampString(key, 32)] = value;
      keys += 1;
    }
    return keys > 0 ? out : void 0;
  }
  function diagLog(ev, data, lvl) {
    const event = { at: Date.now(), ctx: context, ev: clampString(ev, MAX_EV_NAME) };
    if (lvl != null) event.lvl = lvl;
    const clean = clampData(data);
    if (clean != null) event.data = clean;
    ring.push(event);
  }
  var EMBEDDED_URL = /https?:\/\/[^\s"'<>)\]]+/g;
  function errorText(error) {
    const redactEmbedded = (text) => clampString(text.replace(EMBEDDED_URL, (url) => redactUrl(url)), MAX_STRING);
    if (error instanceof Error) return redactEmbedded(`${error.name}: ${error.message}`);
    if (typeof error === "string") return redactEmbedded(error);
    try {
      return redactEmbedded(String(error));
    } catch {
      return "unknown error";
    }
  }
  function diagError(ev, error, data) {
    console.error(`[MediaDownloader] ${ev}`, errorText(error));
    diagLog(ev, data, "error");
  }
  function diagLogDrain() {
    return ring.drain(context);
  }
  function sanitizeDiagEvents(raw, max = DIAG_EVENT_MAX) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const entry of raw) {
      if (out.length >= max) break;
      if (entry == null || typeof entry !== "object") continue;
      const candidate = entry;
      if (typeof candidate.at !== "number" || !Number.isFinite(candidate.at) || candidate.at < 0 || candidate.at > 864e13) continue;
      if (typeof candidate.ctx !== "string" || !Object.prototype.hasOwnProperty.call(CONTEXTS, candidate.ctx)) continue;
      if (typeof candidate.ev !== "string" || candidate.ev.length === 0) continue;
      const event = {
        at: Math.floor(candidate.at),
        ctx: candidate.ctx,
        ev: clampString(candidate.ev, MAX_EV_NAME)
      };
      if (candidate.lvl === "warn" || candidate.lvl === "error") event.lvl = candidate.lvl;
      const data = candidate.data != null && typeof candidate.data === "object" && !Array.isArray(candidate.data) ? clampData(candidate.data) : void 0;
      if (data != null) event.data = data;
      out.push(event);
    }
    return out;
  }
  function withHeartbeat(work, idleMs, hardCapMs, message) {
    let settled = false;
    let idleTimer;
    let hardTimer;
    let fail = () => {
    };
    const guard = new Promise((_, reject) => {
      fail = reject;
    });
    const armIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => fail(new Error(message)), idleMs);
    };
    const armHard = () => {
      clearTimeout(hardTimer);
      hardTimer = setTimeout(() => fail(new Error(message)), hardCapMs);
    };
    armIdle();
    armHard();
    const promise = Promise.race([work, guard]).finally(() => {
      settled = true;
      clearTimeout(idleTimer);
      clearTimeout(hardTimer);
    });
    return {
      promise,
      // Guarded: a progress report that races the final answer must not leave a
      // timer armed against an already-settled promise (an unhandled rejection).
      beat: () => {
        if (!settled) armIdle();
      }
    };
  }
  function createChainLock() {
    let chain = Promise.resolve();
    return function withLock(task) {
      const run = chain.then(task);
      chain = run.then(
        () => void 0,
        () => void 0
      );
      return run;
    };
  }
  function keyedSerialQueue() {
    const chains = new Map();
    return (key, task, onError) => {
      const run = (chains.get(key) ?? Promise.resolve()).then(task);
      const settled = run.catch(onError);
      chains.set(key, settled);
      void settled.then(() => {
        if (chains.get(key) === settled) chains.delete(key);
      });
      return settled;
    };
  }
  function serialQueue() {
    const lane = keyedSerialQueue();
    return (task, onError) => lane(0, task, onError);
  }

  var DASH_BYTE_RANGE_RE = new RegExp(`[?&](?:${DASH_BYTE_RANGE_PARAMS.join("|")})=`);
  var HIGHLIGHT_SEGMENT_RE = /(?:^|\/)highlights?(?:\/|$)/i;
  var HIGHLIGHT_SOURCE_PARAM_RE = /(?:^|_)highlights?(?:_|$)/i;
  function isHighlightQuery(search) {
    const source = new URLSearchParams(search).get("source");
    return source != null && HIGHLIGHT_SOURCE_PARAM_RE.test(source);
  }
  function mediaSourceFromLocation(pathname, search) {
    if (HIGHLIGHT_SEGMENT_RE.test(pathname) || isHighlightQuery(search)) return "highlight";
    if (/\/stories\//.test(pathname)) return "story";
    if (/\/reels?\/|^\/share\/r\//.test(pathname)) return "reel";
    return "video";
  }
  var MAX_ITEMS_PER_MESSAGE = 500;
  var MAX_MEDIA_BATCH_BYTES = 512 * 1024;
  const validatedItems = new WeakSet();
  function sanitizeIncomingItems(raw, maxTotalBytes = Number.POSITIVE_INFINITY, now = Date.now()) {
    if (!Array.isArray(raw)) return [];
    if (!(maxTotalBytes > 0)) return [];
    const out = [];
    let totalBytes = 0;
    for (const r of raw.slice(0, MAX_ITEMS_PER_MESSAGE)) {
      const clean = normalizeMediaCandidate(r, now, false);
      if (clean == null) continue;
      const itemBytes = mediaItemWeight(clean);
      if (itemBytes > MAX_MEDIA_ITEM_BYTES) continue;
      if (totalBytes + itemBytes > maxTotalBytes) break;
      totalBytes += itemBytes;
      validatedItems.add(clean);
      out.push(clean);
    }
    return out;
  }
  function classifyNetworkRequest(url, now, source = "video") {
    if (url.length > MAX_MEDIA_URL_LEN || !isFbcdn(url)) return null;
    const isDash = DASH_BYTE_RANGE_RE.test(url);
    return makeItem(widenDashUrl(url), "video", source, "network", now, isDash);
  }
  // Heuristic for Facebook's observed hexadecimal oe expiry, not a public API.
  // Keep the same representation; equal/unknown expiries cannot order signatures.
  function mergeMedia(existing, incoming, now = Date.now()) {
    const byId = new Map();
    let changed = false;
    const insert = (raw, allowHistorical, isIncoming) => {
      // Reuse the normalized input already checked against the item and batch
      // limits. Network and restored items still require validation.
      const cached = isIncoming ? validatedItems.has(raw) : rowSizes.has(raw);
      // The page token counts against shared storage, not the media item limit.
      if (!isIncoming && !cached && raw?.page) {
        const { page, ...item } = raw;
        raw = item;
      }
      const it = cached ? raw : normalizeMergeCandidate(raw, now, allowHistorical);
      if (!it) {
        if (!isIncoming) changed = true;
        return;
      }
      if (!cached && !isIncoming && (raw.id !== it.id || raw.addedAt !== it.addedAt || mediaItemWeight(raw) !== mediaItemWeight(it))) {
        changed = true;
      }
      const prev = byId.get(it.id);
      if (!prev) {
        byId.set(it.id, it);
        if (isIncoming) changed = true;
        return;
      }
      if (!isIncoming) changed = true;
      const gainsThumb = Boolean(it.thumbUrl) && (!prev.thumbUrl || isNewerSignedMediaUrl(prev.thumbUrl, it.thumbUrl));
      const gainsTracks = Boolean(it.trackIds?.length) && !prev.trackIds?.length;
      const previousStoryIds = normalizeStoryIds(prev.storyIds);
      const mergedStoryIds = mergeStoryIds(previousStoryIds, it.storyIds);
      const storyOrderChanged = mergedStoryIds.length !== previousStoryIds.length || mergedStoryIds.some((id, index) => id !== previousStoryIds[index]);
      // Page metadata belongs to the library, outside the per-item input limit.
      const { page: ignoredPage, ...baseItem } = prev;
      let enriched = baseItem;
      let enrichedChanged = false;
      const accept = (candidate) => {
        if (mediaItemWeight(candidate) > MAX_MEDIA_ITEM_BYTES) return false;
        enriched = candidate;
        enrichedChanged = true;
        return true;
      };
      const lowerImageResolution = prev.kind === "image" && imagePixelArea(it) > 0 && imagePixelArea(it) < imagePixelArea(prev);
      if (prev.kind === it.kind && !lowerImageResolution && isNewerSignedMediaUrl(prev.url, it.url)) {
        accept({ ...enriched, url: it.url });
      }
      if (storyOrderChanged) {
        const candidate = { ...enriched };
        if (mergedStoryIds.length > 0) candidate.storyIds = mergedStoryIds;
        else delete candidate.storyIds;
        accept(candidate);
      }
      if (enriched.audioUrl != null && !isMp4RemuxUrl(enriched.url, "video")) {
        const { audioUrl, audioOrigin, ...direct } = enriched;
        accept(direct);
      }
      if (it.audioUrl != null && enriched.kind === "video" && isMp4RemuxUrl(enriched.url, "video")) {
        const audioOrigin = it.audioOrigin ?? it.origin;
        const preferGraphql = audioOrigin === "graphql" && (enriched.audioOrigin ?? enriched.origin) === "network";
        if (!enriched.audioUrl || preferGraphql || isNewerSignedMediaUrl(enriched.audioUrl, it.audioUrl)) {
          accept({ ...enriched, audioUrl: it.audioUrl, audioOrigin: preferGraphql ? audioOrigin : enriched.audioOrigin ?? audioOrigin, dash: true });
        }
      }
      if (gainsTracks && it.trackIds != null) {
        const base = enriched;
        let low = 1;
        let high = it.trackIds.length;
        let best = null;
        while (low <= high) {
          const count = Math.floor((low + high) / 2);
          const candidate = { ...base, trackIds: it.trackIds.slice(0, count) };
          if (mediaItemWeight(candidate) <= MAX_MEDIA_ITEM_BYTES) {
            best = candidate;
            low = count + 1;
          } else {
            high = count - 1;
          }
        }
        if (best != null) accept(best);
      }
      if (gainsThumb && it.thumbUrl != null) {
        accept({ ...enriched, thumbUrl: it.thumbUrl });
      }
      if (it.height != null && enriched.height == null || it.width != null && enriched.width == null) {
        const candidate = { ...enriched };
        if (it.height != null && candidate.height == null) candidate.height = it.height;
        if (it.width != null && candidate.width == null) candidate.width = it.width;
        accept(candidate);
      }
      if (prev.kind === "image" && it.kind === "image") {
        const previousArea = imagePixelArea(prev);
        const incomingArea = imagePixelArea(it);
        const promotesVariant = incomingArea > previousArea;
        if (promotesVariant) {
          accept({
            ...enriched,
            url: it.url,
            width: it.width,
            height: it.height
          });
        }
      }
      if (enrichedChanged) {
        byId.set(it.id, enriched);
        changed = true;
      }
    };
    for (const raw of existing) insert(raw, true, false);
    for (const raw of incoming) insert(raw, false, true);
    return [Array.from(byId.values()), changed];
  }

  var MAX_PLAYING_MESSAGE_DELAY_MS = 3e4;
  function normalizePlayingDetectedAt(raw, receivedAt) {
    if (raw === void 0) return receivedAt;
    if (typeof raw !== "number" || !Number.isFinite(raw)) return void 0;
    if (playingTimestampIsFutureEpoch(raw, receivedAt)) return void 0;
    if (receivedAt - raw > MAX_PLAYING_MESSAGE_DELAY_MS) return void 0;
    return raw;
  }

  var CONTROL_HEADROOM_KEY = "capture_control_headroom_v1";
  var CONTROL_HEADROOM_BYTES = 512 * 1024;
  var CONTROL_HEADROOM_MIN_BYTES = 128 * 1024;
  var CONTROL_HEADROOM = "0".repeat(CONTROL_HEADROOM_BYTES);
  var CONTROL_HEADROOM_MIN = "0".repeat(CONTROL_HEADROOM_MIN_BYTES);
  var readKey = async (key, fallback) => (await chrome.storage.session.get(key))[key] ?? fallback;
  let fullReserve = false;
  // Writes must not borrow space temporarily released for a control update.
  // Keep the reserve in session storage instead of resending 512 KiB per batch.
  function writeLibraryData(values) {
    return withHeadroomLock(async () => {
      await chrome.storage.session.set(fullReserve ? values : { [CONTROL_HEADROOM_KEY]: CONTROL_HEADROOM, ...values });
      fullReserve = true;
    });
  }
  var logWriteError = (label) => (err) => {
    console.error(`[MediaDownloader] ${label} write failed`, err);
  };
  function isStorageQuotaError(err) {
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return /quota|QUOTA_BYTES|MAX_(?:WRITE|SUSTAINED_WRITE|ITEMS)/i.test(detail);
  }
  var withHeadroomLock = createChainLock();
  async function restoreControlHeadroom() {
    try {
      await chrome.storage.session.set({ [CONTROL_HEADROOM_KEY]: CONTROL_HEADROOM });
      fullReserve = true;
      return;
    } catch {
    }
    try {
      await chrome.storage.session.set({ [CONTROL_HEADROOM_KEY]: CONTROL_HEADROOM_MIN });
    } catch {
    }
  }
  function ensureCaptureHeadroom() {
    return withHeadroomLock(async () => {
      let current = 0;
      try {
        current = await chrome.storage.session.getBytesInUse(CONTROL_HEADROOM_KEY);
      } catch (err) {
        console.warn("[MediaDownloader] control headroom read failed; re-establishing reserve", err);
      }
      fullReserve = current >= CONTROL_HEADROOM_BYTES;
      if (current >= CONTROL_HEADROOM_MIN_BYTES) return true;
      try {
        await chrome.storage.session.set({ [CONTROL_HEADROOM_KEY]: CONTROL_HEADROOM });
        fullReserve = true;
        return true;
      } catch {
        try {
          await chrome.storage.session.set({ [CONTROL_HEADROOM_KEY]: CONTROL_HEADROOM_MIN });
          return true;
        } catch (err) {
          console.error("[MediaDownloader] control headroom initialization failed", err);
          return false;
        }
      }
    });
  }
  async function writeCaptureState(values, options = {}) {
    let failure;
    try {
      await chrome.storage.session.set(values);
      return;
    } catch (err) {
      failure = err;
    }
    if (!isStorageQuotaError(failure) && options.retryTransient !== false) {
      try {
        await chrome.storage.session.set(values);
        return;
      } catch (err) {
        failure = err;
      }
    }
    if (!isStorageQuotaError(failure)) throw failure;
    if (options.compactValues != null) {
      try {
        await chrome.storage.session.set(options.compactValues);
        return;
      } catch (err) {
        failure = err;
        if (!isStorageQuotaError(failure)) throw failure;
      }
    }
    const criticalValues = options.compactValues ?? values;
    try {
      await withHeadroomLock(async () => {
        fullReserve = false;
        await chrome.storage.session.set({ [CONTROL_HEADROOM_KEY]: "", ...criticalValues });
        await restoreControlHeadroom();
      });
      return;
    } catch (err) {
      failure = err;
    }
    throw failure;
  }

  var savedKey = (tabId) => `saved_${tabId}`;
  var SAVED_MAX = 2e3;
  var SAVED_BYTE_BUDGET = 262144;
  var SAVED_THUMB_MAX = 1024;
  var SAVED_LABEL_MAX = 16;
  var SAVED_ID_MAX = MEDIA_ID_MAX_LEN + 2;
  var enqueueSaved = serialQueue();
  function isSavedEntry(x) {
    if (x == null || typeof x !== "object") return false;
    const e = x;
    return typeof e.id === "string" && e.id.length > 0 && typeof e.kind === "string" && MEDIA_KINDS.has(e.kind) && typeof e.source === "string" && MEDIA_SOURCES.has(e.source) && typeof e.savedAt === "number" && Number.isFinite(e.savedAt);
  }
  function sanitizeEntry(e) {
    const out = {
      // Never below SAVED_ID_MAX: a truncated receipt can never re-link to its live card.
      id: e.id.slice(0, SAVED_ID_MAX),
      kind: e.kind,
      source: e.source,
      savedAt: e.savedAt
    };
    if (typeof e.thumbUrl === "string" && e.thumbUrl.length <= SAVED_THUMB_MAX && isFbcdn(e.thumbUrl)) {
      out.thumbUrl = e.thumbUrl;
    }
    if (typeof e.resLabel === "string") out.resLabel = e.resLabel.slice(0, SAVED_LABEL_MAX);
    if (typeof e.durationSec === "number" && Number.isFinite(e.durationSec)) out.durationSec = e.durationSec;
    return out;
  }
  async function readSaved(key) {
    const raw = await readKey(key, []);
    return Array.isArray(raw) ? raw.filter(isSavedEntry).map(sanitizeEntry) : [];
  }
  function shedThumbs(key, entries) {
    let bytes = key.length + JSON.stringify(entries).length;
    for (const e of entries) {
      if (bytes <= SAVED_BYTE_BUDGET) return;
      if (e.thumbUrl == null) continue;
      bytes -= `"thumbUrl":${JSON.stringify(e.thumbUrl)},`.length;
      delete e.thumbUrl;
    }
  }
  function addSaved(tabId, entry) {
    sessionTabs.add(tabId);
    let failure;
    return enqueueSaved(
      async () => {
        const key = savedKey(tabId);
        const cur = await readSaved(key);
        const e = sanitizeEntry(entry);
        const kept = cur.find((x) => x.id === e.id);
        if (kept) Object.assign(kept, e, { savedAt: kept.savedAt });
        else cur.push(e);
        if (cur.length > SAVED_MAX) cur.splice(0, cur.length - SAVED_MAX);
        shedThumbs(key, cur);
        try {
          await writeLibraryData({ [key]: cur });
        } catch (err) {
          if (!isStorageQuotaError(err)) {
            await writeLibraryData({ [key]: cur });
            return;
          }
          try {
            await writeCaptureState({ [key]: cur }, { retryTransient: false });
            return;
          } catch (recoveryError) {
            if (!isStorageQuotaError(recoveryError)) throw recoveryError;
          }
          cur.splice(0, Math.ceil(cur.length / 2));
          if (!cur.some((x) => x.id === e.id)) cur.push(kept ?? e);
          await writeCaptureState({ [key]: cur }, { retryTransient: false });
        }
      },
      (err) => {
        failure = err;
        console.error("[MediaDownloader] saved write failed", err);
      }
    ).then(() => {
      if (failure !== void 0) throw failure;
    });
  }
  function dropSaved(tabId) {
    return enqueueSaved(
      () => chrome.storage.session.remove(savedKey(tabId)),
      (err) => console.error("[MediaDownloader] storage clear failed", err)
    );
  }

  var KEY_ACTIONS = [
    "togglePick",
    "downloadCard",
    "selectAll",
    "downloadPicks",
    "viewNow",
    "viewLibrary",
    "viewSaved",
    "cycleFilter",
    "openSettings"
  ];
  function isAssignableKey(key) {
    return typeof key === "string" && key.length === 1 && key.trim().length === 1;
  }
  var DEFAULT_KEYMAP = {
    togglePick: "s",
    downloadCard: "d",
    selectAll: "a",
    downloadPicks: "q",
    viewNow: "1",
    viewLibrary: "2",
    viewSaved: "3",
    cycleFilter: "f",
    openSettings: ","
  };
  function normalizeKeymap(raw) {
    const stored = raw ?? {};
    const map = {};
    const taken = new Set();
    for (const action of KEY_ACTIONS) {
      const value = stored[action];
      const wanted = typeof value === "string" ? value.toLowerCase() : void 0;
      if (wanted === "") {
        map[action] = "";
        continue;
      }
      const fallback = DEFAULT_KEYMAP[action];
      const key = wanted != null && isAssignableKey(wanted) && !taken.has(wanted) ? wanted : taken.has(fallback) ? "" : fallback;
      map[action] = key;
      if (key !== "") taken.add(key);
    }
    return map;
  }
  var DEFAULT_SETTINGS = {
    filenameTemplate: "{source}-{date}-{id}",
    subfolder: true,
    defaultQuality: "highest",
    directDownload: false,
    inPageButton: true,
    pageMode: "panel",
    pageSide: "end",
    followBrowserLang: true,
    theme: "auto",
    listOrder: "newest",
    columns: 2,
    accent: DEFAULT_ACCENT,
    panelTint: DEFAULT_TINT,
    siteTintMigrated: true,
    panelBackdrop: "solid",
    panelCorners: "soft",
    keysEnabled: true,
    // A copy: loadSettings' error path spreads DEFAULT_SETTINGS shallowly, and a shared
    // map would let one panel's edit rewrite the defaults for every later reader.
    keymap: { ...DEFAULT_KEYMAP },
    confirmClear: false,
    videosOnly: false,
    minResolution: 0,
    maxItems: 500,
    captureBudgetMiB: 5,
    captureAgeHours: 24,
    libraryScope: "tab"
  };
  var SETTINGS_KEY = "settings";
  var QUALITY = ["highest", "lowest", "ask"];
  var ORDER = ["newest", "oldest"];
  var COLUMN_CHOICES = [1, 2, 3, 4];
  var THEME = ["auto", "light", "dark"];
  var SETTINGS_FIELDS = Object.keys(DEFAULT_SETTINGS);
  var isNonNegativeSafeInteger = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  function normalizeSettings(raw) {
    const r = raw ?? {};
    const bool = (v, d) => typeof v === "boolean" ? v : d;
    const num = (v, d) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : d;
    return {
      filenameTemplate: typeof r.filenameTemplate === "string" && r.filenameTemplate.length > 0 && r.filenameTemplate.length <= 200 ? r.filenameTemplate : DEFAULT_SETTINGS.filenameTemplate,
      subfolder: bool(r.subfolder, DEFAULT_SETTINGS.subfolder),
      defaultQuality: QUALITY.includes(r.defaultQuality) ? r.defaultQuality : DEFAULT_SETTINGS.defaultQuality,
      directDownload: bool(r.directDownload, DEFAULT_SETTINGS.directDownload),
      inPageButton: bool(r.inPageButton, DEFAULT_SETTINGS.inPageButton),
      pageMode: ["inline", "panel", "both"].includes(r.pageMode) ? r.pageMode : "panel",
      pageSide: r.pageSide === "start" ? "start" : "end",
      followBrowserLang: bool(r.followBrowserLang, DEFAULT_SETTINGS.followBrowserLang),
      theme: THEME.includes(r.theme) ? r.theme : DEFAULT_SETTINGS.theme,
      listOrder: ORDER.includes(r.listOrder) ? r.listOrder : DEFAULT_SETTINGS.listOrder,
      columns: COLUMN_CHOICES.includes(r.columns) ? r.columns : DEFAULT_SETTINGS.columns,
      accent: ACCENTS.some((a) => a.id === r.accent) ? r.accent : DEFAULT_SETTINGS.accent,
      siteTintMigrated: true,
      panelTint: PANEL_TINTS.some((tint) => tint.id === r.panelTint) ? r.panelTint : DEFAULT_SETTINGS.panelTint,
      panelBackdrop: BACKDROPS.includes(r.panelBackdrop) ? r.panelBackdrop : DEFAULT_SETTINGS.panelBackdrop,
      panelCorners: CORNERS.includes(r.panelCorners) ? r.panelCorners : DEFAULT_SETTINGS.panelCorners,
      keysEnabled: bool(r.keysEnabled, DEFAULT_SETTINGS.keysEnabled),
      keymap: normalizeKeymap(r.keymap),
      confirmClear: bool(r.confirmClear, DEFAULT_SETTINGS.confirmClear),
      videosOnly: bool(r.videosOnly, DEFAULT_SETTINGS.videosOnly),
      minResolution: num(r.minResolution, DEFAULT_SETTINGS.minResolution),
      maxItems: isNonNegativeSafeInteger(r.maxItems) ? r.maxItems : DEFAULT_SETTINGS.maxItems,
      captureBudgetMiB: Number.isInteger(r.captureBudgetMiB) && r.captureBudgetMiB >= 1 && r.captureBudgetMiB <= 8 ? r.captureBudgetMiB : DEFAULT_SETTINGS.captureBudgetMiB,
      captureAgeHours: [0, 1, 6, 12, 24, 48, 168].includes(r.captureAgeHours) ? r.captureAgeHours : DEFAULT_SETTINGS.captureAgeHours,
      libraryScope: r.libraryScope === "page" ? "page" : "tab"
    };
  }
  async function loadSettings() {
    try {
      const raw = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY];
      return normalizeSettings(raw);
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }
  function applyPatch(base, patch) {
    return normalizeSettings({ ...base, ...patch, keymap: { ...base.keymap, ...patch.keymap } });
  }
  function createSettingsPatchWriter(storage) {
    const serialize = createChainLock();
    let batch;
    function flush() {
      const current = batch;
      batch = undefined;
      clearTimeout(current.delay);
      clearTimeout(current.deadline);
      serialize(async () => {
        const area = storage ?? chrome.storage.local;
        const raw = (await area.get(SETTINGS_KEY))[SETTINGS_KEY];
        const next = applyPatch(normalizeSettings(raw), current.patch);
        await area.set({ [SETTINGS_KEY]: next });
        return next;
      }).then(current.resolve, current.reject);
    }
    return patch => {
      if (!batch) {
        const pending = { patch: {}, deadline: setTimeout(flush, 400) };
        pending.promise = new Promise((resolve, reject) => Object.assign(pending, { resolve, reject }));
        batch = pending;
      }
      const keymap = { ...batch.patch.keymap, ...patch.keymap };
      Object.assign(batch.patch, patch, { keymap });
      clearTimeout(batch.delay);
      batch.delay = setTimeout(flush, 75);
      return batch.promise;
    };
  }
  var settingsPatchWriter = createSettingsPatchWriter();
  function sanitizeKeymapPatch(raw) {
    if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return void 0;
    const record = raw;
    const patch = {};
    for (const action of KEY_ACTIONS) {
      const value = record[action];
      if (typeof value !== "string") continue;
      const key = value.toLowerCase();
      if (key === "" || isAssignableKey(key)) patch[action] = key;
    }
    return Object.keys(patch).length > 0 ? patch : void 0;
  }
  function sanitizeSettingsPatch(raw) {
    if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return void 0;
    const normalized = normalizeSettings(raw);
    const patch = {};
    const record = raw;
    for (const field of SETTINGS_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(record, field)) continue;
      if (field === "keymap") patch.keymap = sanitizeKeymapPatch(record.keymap);
      else patch[field] = normalized[field];
    }
    if (patch.keymap === void 0) delete patch.keymap;
    return patch;
  }
  function extensionPageUrl(url, runtime) {
    if (typeof url !== "string") return false;
    const root = runtime.getURL("");
    const origin = root.endsWith("/") ? root.slice(0, -1) : root;
    return url === origin || url.startsWith(root);
  }
  function authorizedSettingsSender(sender, runtime) {
    if (sender.id !== runtime.id) return false;
    const origin = sender.origin;
    return extensionPageUrl(sender.url, runtime) || extensionPageUrl(origin, runtime);
  }
  function createSettingsMessageHandler(writePatch = settingsPatchWriter, runtime = chrome.runtime) {
    return (message, sender, sendResponse) => {
      const candidate = message;
      if (candidate?.type !== "MEDIADOWNLOADER_FB_UPDATE_SETTINGS") return false;
      if (!authorizedSettingsSender(sender, runtime)) {
        sendResponse({ ok: false, error: "Unauthorized request." });
        return true;
      }
      const patch = sanitizeSettingsPatch(candidate.patch);
      if (patch == null) {
        sendResponse({ ok: false, error: "Invalid settings update." });
        return true;
      }
      void (async () => {
        try {
          await writePatch(patch);
          sendResponse({ ok: true });
        } catch (error) {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      })();
      return true;
    };
  }

  function facebookThemeKey(tabId) {
    return `facebook_theme_${tabId}`;
  }
  function normalizeFacebookThemeRef(raw) {
    if (raw == null || typeof raw !== "object") return void 0;
    const candidate = raw;
    if (candidate.theme !== "light" && candidate.theme !== "dark") return void 0;
    if (typeof candidate.at !== "number" || !Number.isFinite(candidate.at) || candidate.at < 0) return void 0;
    return { theme: candidate.theme, at: candidate.at };
  }
  function facebookThemeRefAtReceipt(raw, receivedAt) {
    if (!Number.isFinite(receivedAt) || receivedAt < 0) return void 0;
    const candidate = normalizeFacebookThemeRef(raw);
    return candidate == null ? void 0 : { theme: candidate.theme, at: receivedAt };
  }

  var keyFor = (tabId) => `media_${tabId}`;
  function boundPlayingMark(mark) {
    if (mark.length <= 256) return mark;
    const i = mark.lastIndexOf("#");
    if (i < 0) return mark.slice(0, 256);
    return mark.slice(0, Math.min(i, 200)) + mark.slice(i).slice(-56);
  }
  var playingKey = (tabId) => `playing_${tabId}`;
  async function getPlaying(tabId) {
    return readKey(playingKey(tabId), null);
  }
  var recentKey = (tabId) => `recent_${tabId}`;
  async function getRecent(tabId) {
    const key = recentKey(tabId);
    const raw = (await chrome.storage.session.get(key))[key];
    return raw && Array.isArray(raw.tracks) ? raw : null;
  }
  var RECENT_STEADY_MAX = 24;
  var RECENT_BURST_MAX = 96;
  var RECENT_BURST_MS = 4e3;
  var RECENT_BOUNDARY_MS = 12e3;
  var RECENT_PER_BOUNDARY_GROUP_MAX = 8;
  var RECENT_BOUNDARY_GROUPS = 2;
  function recentGroupKey(track) {
    return fbAssetKeys(track.url)[0] ?? mediaId(track.url);
  }
  function boundaryRecentGroups(tracks, ref) {
    if (ref?.hasVideo !== true || tracks == null) return new Map();
    const distanceByGroup = new Map();
    for (const track of tracks) {
      const distance = Math.abs(track.at - ref.at);
      if (distance > RECENT_BOUNDARY_MS) continue;
      const group = recentGroupKey(track);
      distanceByGroup.set(group, Math.min(distance, distanceByGroup.get(group) ?? Infinity));
    }
    return new Map([...distanceByGroup].sort((a, b) => a[1] - b[1]).slice(0, RECENT_BOUNDARY_GROUPS));
  }
  function retainRecentTracks(tracks, at, ref) {
    if (tracks.length <= RECENT_STEADY_MAX) return tracks;
    const boundary = boundaryRecentGroups(tracks, ref);
    const chosen = new Set();
    for (const group of boundary.keys()) {
      const indices = [];
      tracks.forEach((track, index) => {
        if (recentGroupKey(track) === group) indices.push(index);
      });
      for (const index of indices.slice(-RECENT_PER_BOUNDARY_GROUP_MAX)) chosen.add(index);
    }
    for (let index = tracks.length - 1; index >= 0 && chosen.size < RECENT_BURST_MAX; index--) {
      if (at - tracks[index].at <= RECENT_BURST_MS) chosen.add(index);
    }
    for (let index = tracks.length - 1; index >= 0 && chosen.size < RECENT_STEADY_MAX; index--) {
      chosen.add(index);
    }
    return tracks.filter((_track, index) => chosen.has(index));
  }
  function playingIdentity(ref) {
    if (ref == null) return "";
    const story = durableStoryMarkPortion(ref.mark);
    if (story != null) return `story:${story}`;
    if (ref.vid != null) return `video:${ref.vid}`;
    return `${ref.hasVideo ? "video" : "media"}|${[...ref.ids].sort().join(",")}|${ref.mark ?? ""}`;
  }
  function playingRetentionIdentity(ref) {
    const story = durableStoryMarkPortion(ref?.mark);
    return ref?.hasVideo === true && story != null ? `story:${story}` : void 0;
  }
  var PLAYING_PIN_GROUP_MAX = 8;
  var playingPinKey = (tabId) => `playing_pin_${tabId}`;
  function sanitizePlayingMediaPin(value) {
    if (value == null || typeof value !== "object") return null;
    const pin = value;
    if (typeof pin.identity !== "string" || pin.identity.length === 0 || pin.identity.length > 8192) return null;
    if (!Array.isArray(pin.groups)) return null;
    if (typeof pin.playingAt !== "number" || !Number.isFinite(pin.playingAt) || pin.playingAt < 0) return null;
    const groups = [...new Set(pin.groups.filter((group) => typeof group === "string" && group.length <= 512))].slice(0, PLAYING_PIN_GROUP_MAX);
    return groups.length > 0 ? { identity: pin.identity, groups, playingAt: pin.playingAt } : null;
  }
  async function getPlayingMediaPin(tabId) {
    return sanitizePlayingMediaPin(await readKey(playingPinKey(tabId), null));
  }
  function isExactPlayingItem(item, ref, active, owners) {
    if (ref == null) return false;
    if (matchesActiveMediaId(item, active, owners)) return true;
    if (item.thumbUrl != null && active.has(mediaId(item.thumbUrl))) return true;
    const storyId = storyDomIdFromMark(ref.mark);
    if (storyId != null && item.kind === "video" && item.storyIds?.includes(storyId) === true) return true;
    if (ref.vid == null || item.kind !== "video") return false;
    const wanted = `vid:${ref.vid}`;
    return fbAssetKeys(item.url).includes(wanted) || item.audioUrl != null && fbAssetKeys(item.audioUrl).includes(wanted);
  }
  async function partitionMediaForRetention(tabId, items, overrides = {}) {
    const [storedRef, storedRecent, storedPin] = await Promise.all([
      overrides.ref === void 0 ? getPlaying(tabId) : Promise.resolve(null),
      overrides.recent === void 0 ? getRecent(tabId) : Promise.resolve(null),
      overrides.pin === void 0 ? getPlayingMediaPin(tabId) : Promise.resolve(null)
    ]);
    const ref = overrides.ref === void 0 ? storedRef : overrides.ref;
    const recent = overrides.recent === void 0 ? storedRecent : overrides.recent;
    const pin = overrides.pin === void 0 ? storedPin : overrides.pin;
    const boundary = boundaryRecentGroups(recent?.tracks, ref);
    const retentionIdentity = playingRetentionIdentity(ref);
    const pinnedGroups = pin != null && pin.identity === retentionIdentity ? new Set(pin.groups) : new Set();
    const aliasOwners = historicalAliasOwners(items);
    const activeIds = activeMediaIds(ref?.ids);
    const ordinary = [];
    const protectedItems = [];
    for (const item of items) {
      const group = item.kind === "video" ? videoGroupKey(item) : void 0;
      const distance = group == null ? void 0 : boundary.get(group);
      const priority = isExactPlayingItem(item, ref, activeIds, aliasOwners) ? 3e6 : group != null && pinnedGroups.has(group) ? 2e6 : distance == null ? 0 : 1e6 - distance;
      if (priority > 0) protectedItems.push({ item, priority });
      else ordinary.push(item);
    }
    protectedItems.sort((a, b) => a.priority - b.priority);
    return { ordinary, reserved: protectedItems.map(({ item }) => item) };
  }
  var enqueueCaptureState = keyedSerialQueue();
  async function getFacebookTheme(tabId) {
    return normalizeFacebookThemeRef(await readKey(facebookThemeKey(tabId), null)) ?? null;
  }
  function setFacebookTheme(tabId, raw) {
    const next = normalizeFacebookThemeRef(raw);
    if (next == null) return Promise.resolve(false);
    let completed = false;
    return enqueueCaptureState(
      tabId,
      async () => {
        const current = await getFacebookTheme(tabId);
        const resetClockEpoch = current != null && playingTimestampIsFutureEpoch(current.at, Date.now());
        if (current != null && current.at > next.at && !resetClockEpoch) {
          completed = true;
          return;
        }
        if (current?.theme === next.theme && current.at === next.at) {
          completed = true;
          return;
        }
        await writeCaptureState({ [facebookThemeKey(tabId)]: next });
        completed = true;
      },
      logWriteError("Facebook theme")
    ).then(() => completed);
  }
  var withMediaGlobalLock = createChainLock();
  var withRetentionSnapshotLock = createChainLock();
  function setPlayingMediaPin(tabId, identity, groups, playingAt, receivedAt) {
    if (receivedAt !== void 0 && (!Number.isFinite(receivedAt) || playingTimestampIsFutureEpoch(playingAt, receivedAt))) {
      return Promise.resolve(false);
    }
    const pin = sanitizePlayingMediaPin({ identity, groups: [...groups], playingAt });
    if (pin == null) return Promise.resolve(false);
    let completed = false;
    return enqueueCaptureState(
      tabId,
      async () => {
        if (receivedAt !== void 0 && playingTimestampIsFutureEpoch(pin.playingAt, Date.now())) return;
        await withRetentionSnapshotLock(async () => {
          if (playingRetentionIdentity(await getPlaying(tabId)) !== pin.identity) {
            completed = true;
            return;
          }
          const current = await getPlayingMediaPin(tabId);
          if (current != null && current.playingAt > pin.playingAt) {
            completed = true;
            return;
          }
          if (current?.identity === pin.identity && current.playingAt === pin.playingAt && current.groups.length === pin.groups.length && current.groups.every((group, index) => group === pin.groups[index])) {
            completed = true;
            return;
          }
          await writeCaptureState({ [playingPinKey(tabId)]: pin }, { retryTransient: false });
          completed = true;
        });
      },
      logWriteError("playing pin")
    ).then(() => completed);
  }
  // Only the page token is retained, never its URL or tracking parameters.
  function pageToken(url) {
    const parsed = new URL(url);
    const [root = "home", id = "", third = ""] = parsed.pathname.toLowerCase().split("/").filter(Boolean);
    let route = root;
    if (root === "groups") route += "/" + id;
    else if (root === "profile.php") route += "/" + (parsed.searchParams.get("id") || "");
    else if (root === "people" || root === "pages") route += "/" + (third || id);
    else if (root === "stories" || root === "events") route += "/" + id;
    else if (root === "search") route += "/" + (parsed.searchParams.get("q") || "");
    else if (root === "photo" || root === "photo.php") route += "/" + (parsed.searchParams.get("fbid") || id);
    else if (root === "permalink.php" || root === "story.php") route += "/" + (parsed.searchParams.get("id") || "");
    return identityHash(route);
  }
  var pageKey = id => "scope_" + id;
  // Session storage remains authoritative across worker restarts. Only this
  // worker writes media_* under withMediaGlobalLock. Keep immutable row identities
  // until the next write so unchanged items never need encoding again.
  const libraryRows = new Map();
  const restoredTabs = new Set();
  const sessionTabs = new Set();
  const rowSizes = new WeakMap();
  const mediaStats = new Map();
  let libraryBytes = 0;
  let librariesLoaded = false;
  var capturePolicy = DEFAULT_SETTINGS;
  var cleanupAlarm = "mediadownloader-capture-expiry";
  function policyChanged(a, b) {
    return ["maxItems", "captureBudgetMiB", "captureAgeHours", "libraryScope"].some(k => a[k] !== b[k]);
  }
  function activeRows(rows, page) {
    return capturePolicy.libraryScope === "page" ? rows.filter(row => row.page === page) : rows;
  }
  function uniqueCount(rows) {
    const images = new Set(), videos = new Set(), covers = new Set();
    for (const row of rows) {
      if (row.kind === "image") images.add(row.id);
      if (row.kind !== "video") continue;
      videos.add(videoGroupKey(row));
      if (row.thumbUrl) covers.add(mediaId(row.thumbUrl));
    }
    for (const id of covers) images.delete(id);
    return images.size + videos.size;
  }
  function libraryRow(item, page) {
    if (rowSizes.has(item) && item.page === page) return item;
    const row = { ...item, page };
    // pageToken is always 16 ASCII hex digits. The added JSON is ,"page":"<token>".
    rowSizes.set(row, mediaItemWeight(item) + (item.page ? 0 : ',"page":""'.length + page.length));
    return row;
  }
  function byteSize(row) {
    // mediaItemWeight memoizes restored rows in a WeakMap as well.
    return rowSizes.get(row) ?? mediaItemWeight(row);
  }
  function projectedBytes(id, rows) {
    if (!rows.length) return 0;
    const old = libraryRows.get(id) ?? [];
    const previous = mediaStats.get(id)?.bytes ?? 0;
    if (old === rows) return previous;
    // Nonempty arrays include two brackets and (n - 1) commas.
    let bytes = previous + rows.length + 1 - (old.length ? old.length + 1 : 0);
    const removed = new Set(old);
    for (const row of rows) if (!removed.delete(row)) bytes += byteSize(row);
    for (const row of removed) bytes -= byteSize(row);
    return bytes;
  }
  function forgetLibrary(id) {
    libraryBytes -= mediaStats.get(id)?.bytes ?? 0;
    libraryRows.delete(id);
    mediaStats.delete(id);
  }
  function updateStats(id, rows, page, bytes = projectedBytes(id, rows)) {
    const count = uniqueCount(activeRows(rows, page));
    forgetLibrary(id);
    if (rows.length) {
      libraryRows.set(id, rows);
      libraryBytes += bytes;
      mediaStats.set(id, { bytes, records: rows.length, count });
    }
    void setBadge(id, count).catch(() => {});
    scheduleCleanup();
    return count;
  }
  const withAlarmLock = createChainLock();
  let cleanupWanted;
  // The alarm wakes the worker, so it only exists while there is something to expire.
  function scheduleCleanup() {
    const wanted = Boolean(capturePolicy.captureAgeHours && libraryRows.size);
    if (wanted === cleanupWanted) return;
    cleanupWanted = wanted;
    void withAlarmLock(async () => {
      if (!wanted) await chrome.alarms.clear(cleanupAlarm);
      else if (!await chrome.alarms.get(cleanupAlarm)) await chrome.alarms.create(cleanupAlarm, {periodInMinutes: 5});
    }).catch(logWriteError("capture expiry"));
  }
  async function resourceUsage() {
    const tabs = await chrome.tabs.query({url: "https://*.facebook.com/*"});
    let records = 0;
    for (const stat of mediaStats.values()) records += stat.records;
    return { tabs: tabs.length, active: tabs.filter(tab => tab.active).length,
      records, bytes: libraryBytes, byTab: Object.fromEntries(mediaStats) };
  }
  async function expireRows(id, rows, overrides) {
    if (!capturePolicy.captureAgeHours) return rows;
    const cutoff = Date.now() - capturePolicy.captureAgeHours * 3600000;
    if (rows.every(row => row.addedAt >= cutoff)) return rows;
    // A prefetched file may have just started playing. Expire the playback
    // reference on the same schedule so an idle tab cannot pin it forever.
    const ref = overrides ? overrides.ref : await getPlaying(id);
    if (!(ref?.at >= cutoff)) return rows.filter(row => row.addedAt >= cutoff);
    const { reserved } = await partitionMediaForRetention(id, rows, overrides ?? { ref });
    const keep = new Set(reserved);
    return rows.filter(row => row.addedAt >= cutoff || keep.has(row));
  }
  async function limitRows(id, rows, overrides) {
    const limit = capturePolicy.maxItems;
    if (!limit || rows.length <= limit) return rows;
    const { ordinary, reserved } = await partitionMediaForRetention(id, rows, overrides);
    ordinary.sort((a,b) => a.addedAt - b.addedAt);
    diagBump("storageMaxItemsEvicted", rows.length - limit);
    return ordinary.concat(reserved).slice(-limit);
  }

  // Called with the global media lock. A global scan is only needed on worker
  // startup, periodic cleanup, policy changes, or pressure on the byte budget.
  async function compactLibraries(incoming) {
    // Restore once. Later sweeps only need the current playback and page keys.
    const source = new Map(libraryRows);
    let snapshot;
    if (!librariesLoaded) {
      snapshot = await chrome.storage.session.get(null);
      for (const [key, value] of Object.entries(snapshot)) {
        const match = /^media_(\d+)$/.exec(key);
        if (match && Array.isArray(value)) source.set(Number(match[1]), value);
        const tab = /^(?:scope|playing|recent|playing_pin|facebook_theme|bind)_(\d+)$/.exec(key);
        if (tab) restoredTabs.add(Number(tab[1]));
        const saved = /^saved_(\d+)$/.exec(key);
        if (saved) sessionTabs.add(Number(saved[1]));
      }
    }
    if (incoming) source.set(incoming.id, incoming.rows);
    snapshot ??= await chrome.storage.session.get([...source.keys()].flatMap(id =>
      [playingKey(id), recentKey(id), playingPinKey(id), pageKey(id)]));
    const buckets = new Map(), changes = {}, candidates = [];
    let size = 0;
    for (const [id, value] of source) {
      const key = keyFor(id);
      const overrides = {
        ref: snapshot[playingKey(id)] ?? null,
        recent: snapshot[recentKey(id)] ?? null,
        pin: sanitizePlayingMediaPin(snapshot[playingPinKey(id)] ?? null)
      };
      const rows = await limitRows(id, await expireRows(id, value, overrides), overrides);
      const bytes = projectedBytes(id, rows);
      buckets.set(id, { rows, bytes, overrides });
      size += bytes;
      if (id === incoming?.id || value.length !== rows.length) {
        changes[key] = rows;
        if (value.length !== rows.length) forgetNetworkCaptureMemory(id);
      }
    }
    const budget = capturePolicy.captureBudgetMiB * 1048576;
    let evicted = 0;
    async function trimTo(target) {
      if (size <= target) return;
      // Most wakeups and expiry alarms need no global eviction. Only pay for
      // resolving track aliases and playback priority when space is tight.
      if (!candidates.length) {
        for (const [id, { rows, overrides }] of buckets) {
          const { reserved } = await partitionMediaForRetention(id, rows, overrides);
          const pinned = new Set(reserved);
          const newest = rows.reduce((a,b) => a && a.addedAt > b.addedAt ? a : b, null);
          for (const row of rows) {
            const priority = pinned.has(row) ? 2 : row === newest ? 1 : 0;
            candidates.push({ id, row, priority });
          }
        }
        candidates.sort((a,b) => a.priority - b.priority || a.row.addedAt - b.row.addedAt);
      }
      const removed = new Map();
      while (size > target && evicted < candidates.length) {
        const {id, row} = candidates[evicted++];
        if (!removed.has(id)) removed.set(id, new Set());
        const gone = removed.get(id);
        gone.add(row);
        const bucket = buckets.get(id);
        const delta = byteSize(row) + (bucket.rows.length === gone.size ? 2 : 1);
        bucket.bytes -= delta;
        size -= delta;
      }
      for (const [id, gone] of removed) {
        const bucket = buckets.get(id);
        const kept = bucket.rows.filter(row => !gone.has(row));
        forgetNetworkCaptureMemory(id);
        bucket.rows = kept;
        changes[keyFor(id)] = kept;
      }
    }
    // Leave a little space for the next batch, to avoid sweeping every insert.
    if (size > budget) await trimTo(budget * 0.95);
    while (Object.keys(changes).length) {
      try {
        await writeLibraryData(changes);
        break;
      } catch (error) {
        if (!isStorageQuotaError(error) || !size) throw error;
        await trimTo(Math.max(0, size - Math.max(65536, size * 0.15)));
      }
    }
    if (evicted) diagBump("storageQuotaEvicted", evicted);
    for (const [id, {rows, bytes}] of buckets) updateStats(id, rows, snapshot[pageKey(id)], bytes);
    librariesLoaded = true;
  }
  function maintainLibraries() {
    return withMediaGlobalLock(() => withRetentionSnapshotLock(() => compactLibraries()));
  }

  async function configureCaptures(settings) {
    capturePolicy = settings;
    if (!privacyConsent.enabled) {
      await chrome.alarms.clear(cleanupAlarm);
      return;
    }
    await maintainLibraries();
    scheduleCleanup();
  }
  function selectPage(id, url) {
    const page = pageToken(url);
    waitingMedia.delete(id);
    return enqueueCaptureState(id, () => withMediaGlobalLock(async () => {
      if (tabLifecycle.isDead(id)) return;
      const key = pageKey(id);
      if (await readKey(key, "") === page) return;
      forgetNetworkCaptureMemory(id);
      await chrome.storage.session.set({[key]: page});
      if (capturePolicy.libraryScope === "page") updateStats(id, libraryRows.get(id) ?? [], page);
    }), logWriteError("page change"));
  }
  const waitingMedia = new Map();
  function addMedia(tabId, items) {
    const waiting = waitingMedia.get(tabId);
    if (waiting) {
      waiting.items.push(...items);
      return waiting.done;
    }
    let failure;
    const batch = { items: [...items] };
    waitingMedia.set(tabId, batch);
    batch.done = enqueueCaptureState(tabId, () => withMediaGlobalLock(async () => {
      if (waitingMedia.get(tabId) === batch) waitingMedia.delete(tabId);
      items = batch.items;
      const key = keyFor(tabId), scope = pageKey(tabId);
      if (!librariesLoaded) await withRetentionSnapshotLock(() => compactLibraries());
      const rows = libraryRows.get(tabId) ?? [];
      let page = await readKey(scope, "");
      if (!page) {
        const tab = await chrome.tabs.get(tabId);
        if (!FB_URL.test(tab.url ?? "")) return;
        page = pageToken(tab.url);
        await chrome.storage.session.set({[scope]: page});
      }
      const current = [], others = [], pages = new Map();
      // By tab, one record per file is enough. By page, each page keeps its own.
      const foreign = row => capturePolicy.libraryScope === "page" && row.page && row.page !== page;
      let restored = false;
      for (const row of await expireRows(tabId, rows)) {
        if (!foreign(row) && !pages.has(row.id)) pages.set(row.id, row.page || page);
        if (foreign(row)) others.push(row);
        else if (rowSizes.has(row)) current.push(row);
        else {
          restored = true;
          const {page: ignored, ...item} = row;
          current.push(item);
        }
      }
      const [merged, changed] = mergeMedia(current, items);
      // If the library is later split by page, a file belongs to the last page that showed it.
      let moved = false;
      for (const { id } of items) {
        if (!pages.has(id) || pages.get(id) === page) continue;
        pages.set(id, page);
        moved = true;
      }
      if (!changed && !moved && current.length + others.length === rows.length) {
        // A duplicate can be the first message after a worker restart. Keep the
        // validated identities even though there is nothing to write to storage.
        if (restored && rows.every(row => row.page)) {
          let index = 0;
          libraryRows.set(tabId, rows.map(row => foreign(row)
            ? row : libraryRow(merged[index++], row.page)));
        }
        return;
      }
      const all = others.concat(merged.map(row => libraryRow(row, pages.get(row.id) || page)));
      const next = await limitRows(tabId, all);
      if (next !== all) {
        const kept = new Set(next);
        for (const row of all) if (!kept.has(row)) networkTracksSeen.delete(`${tabId}|${row.url}`);
      }
      const bytes = projectedBytes(tabId, next);
      const projected = libraryBytes - (mediaStats.get(tabId)?.bytes || 0) + bytes;
      if (projected <= capturePolicy.captureBudgetMiB * 1048576) {
        try {
          await writeLibraryData({[key]: next});
          updateStats(tabId, next, page, bytes);
          return;
        } catch (error) {
          if (!isStorageQuotaError(error)) throw error;
        }
      }
      await withRetentionSnapshotLock(() => compactLibraries({id: tabId, rows: next}));
    }), error => { failure = error; }).then(() => {
      if (failure) throw failure;
    });
    return batch.done;
  }
  function mediaFromMemory(tabId, page, include) {
    const rows = activeRows(libraryRows.get(tabId) ?? [], page);
    return mergeMedia(include ? rows.filter(include) : rows, [])[0];
  }
  async function getMedia(tabId) {
    await captureStorageReady;
    if (!librariesLoaded) await maintainLibraries();
    return mediaFromMemory(tabId, await readKey(pageKey(tabId), ""));
  }
  function playingSlideIdentity(ref) {
    const identity = `${ref.mark ?? ""}|${ref.vid ?? ""}`;
    return identity === "|" ? "" : identity;
  }
  function setPlaying(tabId, ref, receivedAt) {
    let completed = false;
    return enqueueCaptureState(
      tabId,
      async () => {
        await withRetentionSnapshotLock(async () => {
          const key = playingKey(tabId);
          const current = await getPlaying(tabId);
          const resetClockEpoch = current != null && receivedAt !== void 0 && playingTimestampIsFutureEpoch(current.at, receivedAt);
          if (current != null && current.at > ref.at && !resetClockEpoch) {
            completed = true;
            return;
          }
          const identity = playingSlideIdentity(ref);
          const stamped = current != null && identity !== "" && identity === playingSlideIdentity(current) ? { ...ref, at: current.at } : ref;
          if (!resetClockEpoch) {
            await writeCaptureState({ [key]: stamped });
            completed = true;
            return;
          }
          const storedRecent = await getRecent(tabId);
          const repairedRecent = storedRecent == null ? null : {
            tracks: storedRecent.tracks.filter(
              (track) => track != null && typeof track.url === "string" && typeof track.at === "number" && !playingTimestampIsFutureEpoch(track.at, receivedAt)
            )
          };
          const values = {
            [key]: ref,
            [playingPinKey(tabId)]: null
          };
          if (repairedRecent != null) values[recentKey(tabId)] = repairedRecent;
          await writeCaptureState(values);
          completed = true;
        });
      },
      logWriteError("playing")
    ).then(() => completed);
  }
  function setRecent(tabId, url, at, receivedAt) {
    if (url.length > MAX_MEDIA_URL_LEN || !isFbcdn(url) || !Number.isFinite(at) || at < 0 || receivedAt !== void 0 && (!Number.isFinite(receivedAt) || playingTimestampIsFutureEpoch(at, receivedAt))) {
      return Promise.resolve(false);
    }
    let completed = false;
    return enqueueCaptureState(
      tabId,
      async () => {
        if (receivedAt !== void 0 && playingTimestampIsFutureEpoch(at, Date.now())) return;
        await withRetentionSnapshotLock(async () => {
          const key = recentKey(tabId);
          const cur = [...(await getRecent(tabId))?.tracks ?? []];
          if (!cur.some((track) => track.url === url && track.at === at)) cur.push({ url, at });
          const ref = await getPlaying(tabId);
          const retained = retainRecentTracks(cur, at, ref);
          const compact = retained.slice(-RECENT_STEADY_MAX);
          const value = { tracks: retained };
          const compactValue = { tracks: compact };
          await writeCaptureState({ [key]: value }, { compactValues: { [key]: compactValue } });
          completed = true;
        });
      },
      logWriteError("recent")
    ).then(() => completed);
  }
  var BIND_VERSION = 1;
  var BIND_MAX_ENTRIES = 300;
  var BIND_MAX_BYTES = 96 * 1024;
  var BIND_TEXT_MAX = 8 * 1024;
  var bindKey = (tabId) => `bind_${tabId}`;
  function sanitizeBindEntries(raw, provisionalMarks = false) {
    if (!Array.isArray(raw)) return [];
    const deduped = new Map();
    for (const entry of raw) {
      if (!Array.isArray(entry) || entry.length !== 2) continue;
      const [key, value] = entry;
      if (typeof key !== "string" || typeof value !== "string" || key.length === 0 || value.length === 0 || key.length > BIND_TEXT_MAX || value.length > BIND_TEXT_MAX || provisionalMarks && isProvisionalStoryMark(key)) {
        continue;
      }
      if (deduped.has(key)) deduped.delete(key);
      deduped.set(key, value);
    }
    return [...deduped.entries()].slice(-BIND_MAX_ENTRIES);
  }
  function bindBytes(state) {
    return new TextEncoder().encode(JSON.stringify(state)).byteLength;
  }
  function sanitizeBindState(raw) {
    if (raw == null || typeof raw !== "object") return null;
    const candidate = raw;
    const state = {
      coverBind: sanitizeBindEntries(candidate.coverBind),
      groupCover: sanitizeBindEntries(candidate.groupCover),
      markBind: sanitizeBindEntries(candidate.markBind, true)
    };
    while (bindBytes(state) > BIND_MAX_BYTES) {
      if (state.groupCover.length > 0) state.groupCover.shift();
      else if (state.coverBind.length > 0) state.coverBind.shift();
      else if (state.markBind.length > 0) state.markBind.shift();
      else return null;
    }
    return state;
  }
  function isCounter(value) {
    return Number.isSafeInteger(value) && value >= 0;
  }
  var EMPTY_BIND_RECORD = { version: BIND_VERSION, generation: 0, revision: 0, state: null };
  function parseBindRecord(raw) {
    if (raw == null || typeof raw !== "object") return EMPTY_BIND_RECORD;
    const record = raw;
    if (record.version === BIND_VERSION && isCounter(record.generation) && isCounter(record.revision)) {
      const state = record.state === null ? null : sanitizeBindState(record.state);
      if (record.state === null || state != null) {
        return { version: BIND_VERSION, generation: record.generation, revision: record.revision, state };
      }
    }
    const legacy = sanitizeBindState(raw);
    return legacy != null ? { version: BIND_VERSION, generation: 0, revision: 0, state: legacy } : EMPTY_BIND_RECORD;
  }
  async function readBindRecord(tabId) {
    return parseBindRecord(await readKey(bindKey(tabId), null));
  }
  function sameBindState(left, right) {
    return left != null && JSON.stringify(left) === JSON.stringify(right);
  }
  function persistBindings(tabId, request) {
    const state = sanitizeBindState(request.state);
    if (!isCounter(request.generation) || !isCounter(request.baseRevision) || state == null) {
      return Promise.reject(new TypeError("Invalid binding persistence request."));
    }
    let result;
    let failure;
    return enqueueCaptureState(
      tabId,
      async () => {
        const current = await readBindRecord(tabId);
        if (current.generation !== request.generation) {
          result = { ok: false, conflict: true, record: current };
          return;
        }
        if (current.revision === request.baseRevision + 1 && sameBindState(current.state, state)) {
          result = { ok: true, generation: current.generation, revision: current.revision };
          return;
        }
        if (current.revision !== request.baseRevision) {
          result = { ok: false, conflict: true, record: current };
          return;
        }
        const next = {
          version: BIND_VERSION,
          generation: current.generation,
          revision: current.revision + 1,
          state
        };
        await writeCaptureState({ [bindKey(tabId)]: next });
        result = { ok: true, generation: next.generation, revision: next.revision };
      },
      (error) => {
        failure = error;
      }
    ).then(() => {
      if (failure !== void 0) throw failure;
      return result;
    });
  }
  async function getBind(tabId) {
    return (await readBindRecord(tabId)).state;
  }
  function clearTab(tabId, { preserveFacebookTheme = false, keepLibrary = false } = {}) {
    let failure;
    waitingMedia.delete(tabId);
    return enqueueCaptureState(
      tabId,
      async () => {
        forgetNetworkCaptureMemory(tabId);
        forgetVideoGroupMemory(tabId);
        const current = await readBindRecord(tabId);
        const tombstone = {
          version: BIND_VERSION,
          generation: current.generation + 1,
          revision: 0,
          state: null
        };
        await writeCaptureState({ [bindKey(tabId)]: tombstone });
        const captureKeys = [playingKey(tabId), recentKey(tabId), playingPinKey(tabId)];
        if (!keepLibrary) captureKeys.push(keyFor(tabId), pageKey(tabId));
        if (!preserveFacebookTheme) captureKeys.push(facebookThemeKey(tabId));
        await withMediaGlobalLock(async () => {
          await chrome.storage.session.remove(captureKeys);
          if (!keepLibrary) {
            forgetLibrary(tabId);
            scheduleCleanup();
            if (!tabLifecycle.isDead(tabId)) void setBadge(tabId, 0).catch(() => {});
          }
        });
      },
      (error) => {
        failure = error;
      }
    ).then(() => {
      if (failure !== void 0) throw failure;
    });
  }
  function purgeTab(tabId) {
    const removeBindRecord = () => {
      let failure;
      return enqueueCaptureState(
        tabId,
        () => chrome.storage.session.remove(bindKey(tabId)),
        (error) => {
          failure = error;
        }
      ).then(() => {
        if (failure !== void 0) throw failure;
      });
    };
    return Promise.all([
      clearTab(tabId).then(removeBindRecord),
      dropSaved(tabId)
    ]).then(() => void 0);
  }
  var CAPS_KEY = "caps";
  async function setCaps(caps) {
    await writeCaptureState({ [CAPS_KEY]: caps });
  }

  var DIAG_KEY = "diag_counters";
  var enqueueDiag = serialQueue();
  var enqueueLog = serialQueue();
  var DIAG_LOG_MAX_EVENTS = 2e3;
  function addDiagCounters(delta) {
    return enqueueDiag(
      async () => {
        const clean = sanitizeDiagCounters(delta);
        if (Object.keys(clean).length === 0) return;
        const stored = sanitizeDiagCounters((await chrome.storage.local.get(DIAG_KEY))[DIAG_KEY]);
        for (const [reason, n] of Object.entries(clean)) {
          const key = reason;
          stored[key] = (stored[key] ?? 0) + n;
        }
        await chrome.storage.local.set({ [DIAG_KEY]: stored });
      },
      (err) => console.error("[MediaDownloader] diag write failed", err)
    );
  }
  // 16 blocks of 125 events used as a ring. A flush rewrites one block, not the whole log.
  var LOG_HEAD = "diag_log_head";
  var LOG_BLOCK_EVENTS = 125;
  var logKeys = Array.from({ length: DIAG_LOG_MAX_EVENTS / LOG_BLOCK_EVENTS }, (_, i) => "diag_log_" + i);
  let logBlock;
  function addDiagEvents(events) {
    return enqueueLog(
      async () => {
        const clean = sanitizeDiagEvents(events, DIAG_LOG_MAX_EVENTS);
        if (clean.length === 0) return;
        let previous;
        if (!logBlock) {
          // Earlier versions kept every event under a single key.
          const { [LOG_HEAD]: index = 0, diag_log } = await chrome.storage.local.get([LOG_HEAD, "diag_log"]);
          const key = logKeys[index % logKeys.length];
          const stored = (await chrome.storage.local.get(key))[key];
          logBlock = { index, rows: stored?.index === index ? stored.rows : [] };
          previous = diag_log;
        }
        const changes = {};
        for (const event of [...sanitizeDiagEvents(previous, DIAG_LOG_MAX_EVENTS), ...clean]) {
          if (logBlock.rows.length >= LOG_BLOCK_EVENTS) {
            logBlock = { index: logBlock.index + 1, rows: [] };
            changes[LOG_HEAD] = logBlock.index;
          }
          logBlock.rows.push(event);
          changes[logKeys[logBlock.index % logKeys.length]] = logBlock;
        }
        await chrome.storage.local.set(changes);
        if (previous) await chrome.storage.local.remove("diag_log");
      },
      (err) => console.error("[MediaDownloader] diag log write failed", err)
    );
  }
  var PLAYING_GRACE_MS = 5 * 60 * 1e3;
  var TRACK_MATCH_WINDOW_MS = 12e4;
  var FETCH_FRESH_MS = 12 * 1e3;
  var SLIDE_DETECTION_SKEW_MS = 1200;
  var POST_SLIDE_STREAM_MIN_TRACKS = 3;
  var POST_SLIDE_STREAM_MIN_SPAN_MS = 500;
  function atOrAfterDetectedSlide(trackAt, slideAt) {
    return trackAt >= slideAt - SLIDE_DETECTION_SKEW_MS;
  }
  function anchoredToSlide(trackAt, slideAt) {
    return atOrAfterDetectedSlide(trackAt, slideAt) && trackAt - slideAt < FETCH_FRESH_MS;
  }
  function anchoredAfterSlide(trackAt, slideAt) {
    return trackAt >= slideAt && trackAt - slideAt < FETCH_FRESH_MS;
  }
  var CAPTURE_WAIT_MS = 4e3;
  var ITEM_KEYS_CACHE_MAX = DEFAULT_SETTINGS.maxItems * 2;
  var itemKeysCache = new Map();
  function keysOf(tid, i) {
    const cacheKey = `${tid}:${i.id}`;
    const cached = itemKeysCache.get(cacheKey);
    if (cached != null && cached.url === i.url && cached.audioUrl === i.audioUrl) return cached.keys;
    const keys = {
      keys: fbAssetKeys(i.url),
      audioKeys: i.audioUrl != null ? fbAssetKeys(i.audioUrl) : [],
      audioMid: i.audioUrl != null ? mediaId(i.audioUrl) : null
    };
    if (itemKeysCache.has(cacheKey)) itemKeysCache.delete(cacheKey);
    itemKeysCache.set(cacheKey, { url: i.url, audioUrl: i.audioUrl, keys });
    if (itemKeysCache.size > ITEM_KEYS_CACHE_MAX) itemKeysCache.delete(itemKeysCache.keys().next().value);
    return keys;
  }
  function playingEvidence(tid, items, ref, recent, now, coverBind, markBind) {
    const active = activeMediaIds(ref?.ids);
    const historicalOwners = historicalAliasOwners(items);
    const tracks = ref?.hasVideo && recent ? recent.tracks.filter(
      (t) => !playingTimestampIsFutureEpoch(t.at, now) && now - t.at < TRACK_MATCH_WINDOW_MS
    ) : [];
    const trackSigs = tracks.map((t) => ({
      assets: fbAssetKeys(t.url),
      mid: mediaId(t.url),
      tk: trackKey(t.url)
    }));
    const slideAt = ref?.at ?? 0;
    const matchesTrack = (i, k, s) => {
      if (s.assets.length > 0) {
        if (k.keys.some((x) => s.assets.includes(x))) return true;
        if (k.audioKeys.some((x) => s.assets.includes(x))) return true;
      }
      if (i.id === s.mid || k.audioMid != null && k.audioMid === s.mid) return true;
      if (i.trackIds != null && i.trackIds.includes(s.tk)) return true;
      return false;
    };
    const urlVid = ref?.vid != null ? `vid:${ref.vid}` : void 0;
    const storyDomId = storyDomIdFromMark(ref?.mark);
    const domMatchFresh = (i, k) => {
      if (matchesActiveMediaId(i, active, historicalOwners)) return true;
      if (i.thumbUrl != null && active.has(mediaId(i.thumbUrl))) return true;
      if (storyDomId != null && i.kind === "video" && i.storyIds?.includes(storyDomId) === true) return true;
      if (urlVid != null && i.kind === "video") {
        if (k.keys.includes(urlVid)) return true;
        if (k.audioKeys.includes(urlVid)) return true;
      }
      return false;
    };
    const coverBindMatch = (g) => {
      for (const id of active) {
        if (coverBind.get(`${tid}:${id}`) === g) return true;
      }
      return false;
    };
    const domMatch = (i, g, k) => domMatchFresh(i, k) || coverBindMatch(g);
    const domLive = new Set();
    const fetchScore = new Map();
    const fetchNewest = new Map();
    const fetchClosestToSlide = new Map();
    const fetchOldestNear = new Map();
    const fetchOldestSince = new Map();
    const fetchSustainedAt = new Map();
    const freshGroups = new Set();
    const bindGroups = new Set();
    const trackMatched = new Array(trackSigs.length).fill(false);
    for (const i of items) {
      if (i.kind !== "video") continue;
      const k = keysOf(tid, i);
      const g = k.keys[0] ?? i.id;
      if (domMatchFresh(i, k)) {
        domLive.add(g);
        freshGroups.add(g);
        continue;
      }
      if (coverBindMatch(g)) {
        domLive.add(g);
        bindGroups.add(g);
        continue;
      }
      let score = 0;
      let newest = 0;
      let closestToSlide = Infinity;
      let oldestNear = Infinity;
      let oldestSince = Infinity;
      const postTimes = [];
      for (let ti = 0; ti < trackSigs.length; ti++) {
        if (matchesTrack(i, k, trackSigs[ti])) {
          trackMatched[ti] = true;
          score++;
          newest = Math.max(newest, tracks[ti].at);
          if (Math.abs(tracks[ti].at - slideAt) < Math.abs(closestToSlide - slideAt)) {
            closestToSlide = tracks[ti].at;
          }
          if (atOrAfterDetectedSlide(tracks[ti].at, slideAt)) {
            oldestNear = Math.min(oldestNear, tracks[ti].at);
          }
          if (tracks[ti].at >= slideAt) {
            oldestSince = Math.min(oldestSince, tracks[ti].at);
            postTimes.push(tracks[ti].at);
          }
        }
      }
      if (score > 0) {
        fetchScore.set(g, Math.max(score, fetchScore.get(g) ?? 0));
        fetchNewest.set(g, Math.max(newest, fetchNewest.get(g) ?? 0));
        const previousClosest = fetchClosestToSlide.get(g) ?? Infinity;
        if (Math.abs(closestToSlide - slideAt) < Math.abs(previousClosest - slideAt)) {
          fetchClosestToSlide.set(g, closestToSlide);
        }
        if (oldestNear !== Infinity) {
          fetchOldestNear.set(g, Math.min(oldestNear, fetchOldestNear.get(g) ?? Infinity));
        }
        if (oldestSince !== Infinity) {
          fetchOldestSince.set(g, Math.min(oldestSince, fetchOldestSince.get(g) ?? Infinity));
          postTimes.sort((a, b) => a - b);
          const sustainedAt = postTimes.find(
            (at, index) => index + 1 >= POST_SLIDE_STREAM_MIN_TRACKS && at - oldestSince >= POST_SLIDE_STREAM_MIN_SPAN_MS
          );
          if (sustainedAt != null && anchoredAfterSlide(oldestSince, slideAt) && oldestSince - slideAt <= SLIDE_DETECTION_SKEW_MS) {
            fetchSustainedAt.set(g, Math.min(sustainedAt, fetchSustainedAt.get(g) ?? Infinity));
          }
        }
      }
    }
    const hasSustainedAfterBoundary = (g) => {
      const newest = fetchNewest.get(g) ?? -Infinity;
      return fetchSustainedAt.has(g) && now - newest < FETCH_FRESH_MS;
    };
    const hasSlideStreamEvidence = (g) => {
      const near = fetchOldestNear.get(g) ?? Infinity;
      const newest = fetchNewest.get(g) ?? -Infinity;
      const crossedBoundary = near < slideAt && anchoredToSlide(near, slideAt) && newest >= slideAt && now - newest < FETCH_FRESH_MS;
      return crossedBoundary || hasSustainedAfterBoundary(g);
    };
    const fullMark = ref?.mark;
    if (ref?.hasVideo === true && fullMark != null && !isProvisionalStoryMark(fullMark)) {
      const mg = markBind.get(`${tid}:${fullMark}`);
      if (mg != null) domLive.add(mg);
    }
    const storyPortion = durableStoryCardKey(ref?.mark);
    const boundGroup = ref?.hasVideo === true && storyPortion != null ? markBind.get(`${tid}:${storyPortion}`) : void 0;
    if (boundGroup != null) {
      const otherStreamingFresh = [...fetchNewest].some(
        ([g, at]) => g !== boundGroup && hasSlideStreamEvidence(g) && now - at < FETCH_FRESH_MS
      );
      if (!otherStreamingFresh) domLive.add(boundGroup);
    }
    let firstUnmatchedTrackAt = Infinity;
    for (let ti = 0; ti < tracks.length; ti++) {
      const track = tracks[ti];
      if (!trackMatched[ti] && atOrAfterDetectedSlide(track.at, slideAt) && now - track.at < FETCH_FRESH_MS) {
        firstUnmatchedTrackAt = Math.min(firstUnmatchedTrackAt, track.at);
      }
    }
    const captureWait = now - slideAt < CAPTURE_WAIT_MS && firstUnmatchedTrackAt !== Infinity;
    const ranked = [...fetchScore.entries()].sort(
      (a, b) => (fetchNewest.get(b[0]) ?? 0) - (fetchNewest.get(a[0]) ?? 0) || b[1] - a[1]
    );
    const bestFetch = ranked[0]?.[0];
    const activeSig = playingIdentity(ref);
    const blind = active.size === 0 && (ref?.mark ?? "") === "";
    const relayable = (g) => {
      const newest = fetchNewest.get(g) ?? -Infinity;
      return hasSlideStreamEvidence(g) || blind && now - newest < FETCH_FRESH_MS;
    };
    return {
      active,
      slideAt,
      domMatch,
      domLive,
      fetchNewest,
      fetchClosestToSlide,
      fetchOldestNear,
      fetchOldestSince,
      fetchSustainedAt,
      freshGroups,
      bindGroups,
      hasSlideStreamEvidence,
      storyPortion,
      firstUnmatchedTrackAt,
      captureWait,
      ranked,
      bestFetch,
      activeSig,
      blind,
      relayable
    };
  }
  function playingVideoGroup(tid, items, ref, recent, now, bindings) {
    const keyed = (rows, durableOnly = false) => new Map(
      rows.filter(([k]) => !durableOnly || !isProvisionalStoryMark(k)).map(([k, v]) => [`${tid}:${k}`, v])
    );
    const evidence = playingEvidence(
      tid,
      items,
      ref,
      recent,
      now,
      keyed(bindings?.coverBind ?? []),
      keyed(bindings?.markBind ?? [], true)
    );
    if (evidence.domLive.size > 0) {
      if (evidence.domLive.size === 1) return [...evidence.domLive][0];
      diagBump("playingAmbiguous");
      return void 0;
    }
    if (evidence.captureWait) {
      diagBump("playingCaptureWait");
      return void 0;
    }
    if (evidence.bestFetch == null) {
      diagBump("playingNoTrackMatch");
      return void 0;
    }
    if (!evidence.relayable(evidence.bestFetch)) {
      diagBump("playingUnanchored");
      return void 0;
    }
    return evidence.bestFetch;
  }
  var buttonMemory = new Map();
  function rememberedVideoGroup(tid, sig, found, now) {
    if (found != null) {
      buttonMemory.set(tid, { group: found, sig, at: now });
      return found;
    }
    if (sig === "") return void 0;
    const held = buttonMemory.get(tid);
    if (held == null || held.sig !== sig || now - held.at > PLAYING_GRACE_MS) return void 0;
    return held.group;
  }
  function forgetVideoGroupMemory(tid) {
    buttonMemory.delete(tid);
  }

  var MUX_HARD_CAP_MS = 30 * 6e4;
  var SETTLE_CAP_MS = 5 * 6e4;
  var MUX_PORT = "mediadownloader-fb-mux";

  function hasOffscreen() {
    return typeof chrome !== "undefined" && "offscreen" in chrome && typeof chrome.offscreen?.createDocument === "function" && typeof chrome.runtime?.getContexts === "function" && typeof chrome.runtime?.ContextType?.OFFSCREEN_DOCUMENT === "string";
  }

  var HOOK_ALIVE_ATTR = "data-vp-init";

  var DEFAULT_INTERVAL_MS = 5e3;
  var DEFAULT_MAX_TABS = 128;
  var DEFAULT_MAX_COUNT = 1e6;
  var DEFAULT_MAX_PENDING_EVENTS = 1e3;
  function addBounded(target, source, max) {
    addBoundedCounters(target, source, DIAG_REASONS, max);
  }
  function createDiagObserver(options) {
    const intervalMs = Math.max(100, options.intervalMs ?? DEFAULT_INTERVAL_MS);
    const maxTabs = Math.max(1, options.maxTabs ?? DEFAULT_MAX_TABS);
    const maxCount = Math.max(1, options.maxCountPerReason ?? DEFAULT_MAX_COUNT);
    const maxEvents = Math.max(1, options.maxPendingEvents ?? DEFAULT_MAX_PENDING_EVENTS);
    const schedule = options.schedule ?? ((task, delay) => setTimeout(task, delay));
    const cancel = options.cancel ?? ((handle) => clearTimeout(handle));
    const pending = new Map();
    const pendingEvents = createEventRing(maxEvents);
    let timer;
    let flushChain = Promise.resolve();
    const clearTimer = () => {
      if (timer === void 0) return;
      cancel(timer);
      timer = void 0;
    };
    const scheduleFlush = () => {
      if (timer !== void 0) return;
      timer = schedule(() => {
        timer = void 0;
        void api.flush().catch((error) => options.onError?.(error));
      }, intervalMs);
    };
    const queueEvents = (events) => {
      for (const event of events) pendingEvents.push(event);
    };
    const flushOnce = async () => {
      clearTimer();
      const aggregate = {};
      for (const counters2 of pending.values()) addBounded(aggregate, counters2, maxCount);
      pending.clear();
      addBounded(aggregate, sanitizeDiagCounters(options.workerCounters?.drain()), maxCount);
      queueEvents(sanitizeDiagEvents(options.workerEvents?.drain(), maxEvents));
      const events = pendingEvents.drain("worker", { where: "observer" });
      if (events.length > 0) await options.writeEvents?.(events);
      if (Object.keys(aggregate).length > 0) {
        try {
          await options.write(aggregate);
        } catch (error) {
          const retry = pending.get(-1) ?? {};
          addBounded(retry, aggregate, maxCount);
          pending.set(-1, retry);
          scheduleFlush();
          throw error;
        }
      }
      if (pending.size > 0 || pendingEvents.length > 0) scheduleFlush();
    };
    const api = {
      report(tabId, counters2, events) {
        if (!Number.isInteger(tabId) || tabId < 0) return false;
        const clean = sanitizeDiagCounters(counters2);
        const cleanEvents = sanitizeDiagEvents(events, maxEvents).map((event) => ({
          ...event,
          ctx: event.ctx === "hook" ? "hook" : "content",
          data: { ...event.data, tab: tabId }
        }));
        if (Object.keys(clean).length === 0 && cleanEvents.length === 0) return false;
        if (mdTrace.active()) for (const event of cleanEvents) {
          if (['graphql', 'graphqlHttp', 'graphqlDropped', 'graphqlFailed', 'scanFailed', 'documentScanFailed'].includes(event.ev)) {
            const { bytes, items, videos, status } = event.data;
            mdTrace('facebook.' + event.ev, { bytes, items, videos, status }, null, event.lvl);
          }
        }
        queueEvents(cleanEvents);
        if (Object.keys(clean).length > 0) {
          let tabCounters = pending.get(tabId);
          if (!tabCounters) {
            if (pending.size >= maxTabs) {
              scheduleFlush();
              return cleanEvents.length > 0;
            }
            tabCounters = {};
            pending.set(tabId, tabCounters);
          }
          addBounded(tabCounters, clean, maxCount);
        }
        scheduleFlush();
        return true;
      },
      removeTab(tabId) {
        pending.delete(tabId);
        if (pending.size === 0 && pendingEvents.length === 0) clearTimer();
      },
      flush() {
        flushChain = flushChain.then(flushOnce, flushOnce);
        return flushChain;
      }
    };
    return api;
  }

  var ClosedTabError = class extends Error {
    constructor() {
      super("Invalid or closed sender tab.");
      this.name = "ClosedTabError";
    }
  };
  var StaleTabEpochError = class extends Error {
    constructor() {
      super("Capture belongs to an earlier tab navigation generation.");
      this.name = "StaleTabEpochError";
    }
  };
  var StaleDocumentError = class extends Error {
    constructor() {
      super("Capture belongs to a stale tab document.");
      this.name = "StaleDocumentError";
    }
  };
  var NavigationPendingError = class extends Error {
    constructor() {
      super("The tab is committing a new document.");
      this.name = "NavigationPendingError";
    }
  };
  function createTabLifecycle(ready, maxDeadTabs = 4096) {
    const deadTabs = new Set();
    const contexts = new Map();
    const boundedMax = Math.max(1, Math.floor(maxDeadTabs));
    function markDeadInternal(tabId) {
      deadTabs.add(tabId);
      contexts.delete(tabId);
      while (deadTabs.size > boundedMax) {
        const oldest = deadTabs.values().next().value;
        if (oldest == null) break;
        deadTabs.delete(oldest);
      }
    }
    function canVerifyLiveness() {
      return typeof chrome !== "undefined" && typeof chrome.tabs?.get === "function";
    }
    async function verifiedStillOpen(tabId) {
      try {
        await chrome.tabs.get(tabId);
        return true;
      } catch {
        return false;
      }
    }
    const contextFor = (tabId) => {
      let context2 = contexts.get(tabId);
      if (context2 == null) {
        context2 = { epoch: 0, navigationPending: false, staleDocuments: [] };
        contexts.set(tabId, context2);
      }
      return context2;
    };
    const claimDocument = (context2, documentId) => {
      if (documentId == null) return true;
      if (context2.navigationPending) throw new NavigationPendingError();
      if (context2.documentId === documentId) return true;
      if (context2.documentId != null || context2.staleDocuments.includes(documentId)) return false;
      context2.documentId = documentId;
      return true;
    };
    const retireDocument = (context2) => {
      if (context2.documentId == null) return;
      context2.staleDocuments.push(context2.documentId);
      if (context2.staleDocuments.length > 8) context2.staleDocuments.shift();
      context2.documentId = void 0;
    };
    return {
      tracked(tabId) {
        const context = contexts.get(tabId);
        return context?.documentId != null || context?.navigationPending;
      },
      isDead(tabId) {
        return deadTabs.has(tabId);
      },
      markDead(tabId) {
        markDeadInternal(tabId);
      },
      invalidate(tabId, replaceDocument) {
        if (deadTabs.has(tabId)) return;
        const context2 = contextFor(tabId);
        context2.epoch++;
        if (replaceDocument) retireDocument(context2);
      },
      beginNavigation(tabId, cancelAcceptedWork) {
        if (deadTabs.has(tabId)) return;
        const context2 = contextFor(tabId);
        if (!context2.navigationPending) context2.previousDocumentId = context2.documentId;
        if (cancelAcceptedWork) context2.epoch++;
        retireDocument(context2);
        context2.navigationPending = true;
      },
      commitDocument(tabId, documentId) {
        if (deadTabs.has(tabId)) return;
        const context2 = contextFor(tabId);
        context2.navigationPending = false;
        context2.previousDocumentId = void 0;
        if (documentId == null) return;
        context2.staleDocuments = context2.staleDocuments.filter((id) => id !== documentId);
        context2.documentId = documentId;
      },
      abortNavigation(tabId) {
        if (deadTabs.has(tabId)) return;
        const context2 = contextFor(tabId);
        context2.navigationPending = false;
        if (context2.previousDocumentId != null) {
          context2.staleDocuments = context2.staleDocuments.filter((id) => id !== context2.previousDocumentId);
          context2.documentId = context2.previousDocumentId;
        }
        context2.previousDocumentId = void 0;
      },
      acceptDocument(tabId, documentId) {
        if (deadTabs.has(tabId)) return false;
        try {
          return claimDocument(contextFor(tabId), documentId);
        } catch {
          return false;
        }
      },
      async runIfLive(tabId, task, documentId, { verifyTab = true, cancelOnNavigation = true } = {}) {
        if (deadTabs.has(tabId)) throw new ClosedTabError();
        if (verifyTab && documentId == null && canVerifyLiveness() && !await verifiedStillOpen(tabId)) {
          markDeadInternal(tabId);
          throw new ClosedTabError();
        }
        const context2 = contextFor(tabId);
        if (!claimDocument(context2, documentId)) throw new StaleDocumentError();
        const epoch = context2.epoch;
        await ready;
        if (deadTabs.has(tabId)) throw new ClosedTabError();
        const current = contexts.get(tabId);
        if (current !== context2 || cancelOnNavigation && current.epoch !== epoch) throw new StaleTabEpochError();
        return task();
      }
    };
  }

  function validCounter(value) {
    return Number.isSafeInteger(value) && value >= 0;
  }
  function createBindingMessageHandler(tabLifecycle2, persist = persistBindings) {
    return (message, sender, sendResponse) => {
      const raw = message;
      if (raw?.type !== "MEDIADOWNLOADER_FB_PERSIST_BINDINGS") return void 0;
      if (sender.tab && !authorizedSettingsSender(sender, chrome.runtime)) {
        sendResponse({ ok: false, retryable: false, error: "Unauthorized request." });
        return true;
      }
      if (!validCounter(raw.tabId) || !validCounter(raw.generation) || !validCounter(raw.baseRevision) || sanitizeBindState(raw.state) == null || tabLifecycle2.isDead(raw.tabId)) {
        sendResponse({ ok: false, retryable: false, error: "Invalid or closed binding request." });
        return true;
      }
      const request = {
        generation: raw.generation,
        baseRevision: raw.baseRevision,
        state: raw.state
      };
      tabLifecycle2.runIfLive(raw.tabId, () => persist(raw.tabId, request)).then(
        (result) => {
          if (result.ok) {
            sendResponse(result);
          } else {
            sendResponse({
              ok: false,
              retryable: true,
              error: "Binding revision conflict.",
              conflict: result.record
            });
          }
        },
        (error) => {
          sendResponse({
            ok: false,
            retryable: !(error instanceof ClosedTabError),
            error: error instanceof Error ? error.message : String(error)
          });
        }
      );
      return true;
    };
  }

  function dashDownloadKey(identity) {
    return JSON.stringify([
      identity.tabId,
      identity.receiptId,
      identity.videoUrl,
      identity.audioUrl,
      identity.filename,
      identity.saveAs
    ]);
  }
  var DownloadInterruptedError = class extends Error {
    constructor(reason) {
      super(reason ? `Download interrupted: ${reason}` : "Download interrupted.");
      this.name = "DownloadInterruptedError";
    }
  };
  function terminalError(state, reason) {
    if (state === "complete") return null;
    if (state === "interrupted") return new DownloadInterruptedError(reason);
    return void 0;
  }
  var REGISTRATION_RACE_RETRIES = 3;
  var REGISTRATION_RACE_DELAY_MS = 150;
  const downloadObservers = new Map();
  function waitForDownloadSettlement(api, downloadId, options = {}) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer;
      let raceTimer;
      let paused = false;
      let pauseVersion = 0;
      let timeoutRemaining = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : void 0;
      let timeoutStarted = 0;
      let lastBytes = -1;
      let idleMs = 0;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        downloadObservers.delete(downloadId);
        if (timer !== void 0) clearTimeout(timer);
        if (raceTimer !== void 0) clearTimeout(raceTimer);
        if (stallTimer !== void 0) clearInterval(stallTimer);
        if (error == null) resolve();
        else reject(error);
      };
      const inspect = (item, updatePause = true) => {
        const result = terminalError(item?.state, item?.error);
        if (result === void 0) {
          if (item != null && updatePause) setPaused(item.paused === true);
          return false;
        }
        finish(result);
        return true;
      };
      let stallTimer;
      const startStallWatch = () => {
        const stallMs = options.stallMs;
        if (settled || paused || stallTimer !== void 0 || stallMs == null || !Number.isFinite(stallMs) || stallMs <= 0) return;
        const tickMs = Math.max(250, Math.min(stallMs / 3, 3e4));
        stallTimer = setInterval(() => {
          const version = pauseVersion;
          void api.search({ id: downloadId }).then(
            (items) => {
              if (settled) return;
              const item = items[0];
              if (item === void 0) return;
              if (inspect(item, version === pauseVersion) || paused || version !== pauseVersion) return;
              // Without a filename the Save As dialog is still open.
              if (item.bytesReceived !== lastBytes || !item.filename) {
                lastBytes = item.bytesReceived;
                idleMs = 0;
                return;
              }
              idleMs += tickMs;
              if (idleMs >= stallMs) {
                finish(new Error("The download stopped making progress."));
                if (options.cancelOnStall && item.state === "in_progress") void api.cancel(downloadId).catch(() => {});
              }
            },
            () => {
            }
            // a failed sample is not evidence of a stall
          );
        }, tickMs);
      };
      const armTimeout = () => {
        if (settled || paused || timer !== void 0 || timeoutRemaining === void 0) return;
        timeoutStarted = Date.now();
        timer = setTimeout(() => {
          timer = void 0;
          timeoutRemaining = 0;
          const version = pauseVersion;
          void api.search({ id: downloadId }).then(
            async (items) => {
              if (inspect(items[0], version === pauseVersion) || settled || paused || version !== pauseVersion) return;
              if (items[0]?.state === "in_progress" && !items[0].filename) {
                timeoutRemaining = options.timeoutMs;
                armTimeout();
                return;
              }
              const shouldCancel = options.cancelOnTimeout && items[0]?.state === "in_progress";
              finish(new Error("Download settlement timed out."));
              if (shouldCancel) await api.cancel(downloadId).catch(() => {});
            },
            () => {
              if (!settled && !paused && version === pauseVersion) finish(new Error("Download settlement timed out."));
            }
          );
        }, timeoutRemaining);
      };
      const setPaused = (value) => {
        if (settled || value === paused) return;
        paused = value;
        pauseVersion++;
        lastBytes = -1;
        idleMs = 0;
        if (paused) {
          if (stallTimer !== void 0) {
            clearInterval(stallTimer);
            stallTimer = void 0;
          }
          if (timer !== void 0) {
            timeoutRemaining = Math.max(0, timeoutRemaining - Math.max(0, Date.now() - timeoutStarted));
            clearTimeout(timer);
            timer = void 0;
          }
        } else {
          startStallWatch();
          armTimeout();
        }
      };
      const onChanged = (delta) => {
        if (delta.id !== downloadId) return;
        const result = terminalError(delta.state?.current, delta.error?.current);
        if (result !== void 0) {
          finish(result);
          return;
        }
        if (typeof delta.paused?.current === "boolean") setPaused(delta.paused.current);
      };
      const onErased = (id) => {
        if (id === downloadId) finish(new Error("The download was removed from the browser history before completion could be confirmed."));
      };
      downloadObservers.set(downloadId, { onChanged, onErased });
      startStallWatch();
      let raceAttempt = 0;
      const closeRegistrationRace = () => {
        const version = pauseVersion;
        void api.search({ id: downloadId }).then(
          (items) => {
            if (settled) return;
            if (items[0] !== void 0) {
              inspect(items[0], version === pauseVersion);
              return;
            }
            retryOrFailRace();
          },
          () => {
            if (!settled) retryOrFailRace();
          }
        );
      };
      const retryOrFailRace = () => {
        if (raceAttempt >= REGISTRATION_RACE_RETRIES) {
          finish(new Error("Could not confirm the download state."));
          return;
        }
        raceAttempt += 1;
        raceTimer = setTimeout(closeRegistrationRace, REGISTRATION_RACE_DELAY_MS);
      };
      closeRegistrationRace();
      armTimeout();
    });
  }

  var STALL_MS = 6e4;
  var ATTEMPTS = 3;
  var RETRY_DELAY_MS = 1e3;
  var WORST_CASE_SILENCE_MS = STALL_MS * ATTEMPTS + RETRY_DELAY_MS * (ATTEMPTS * (ATTEMPTS - 1)) / 2;

  var creatingOffscreen = null;
  var offscreenClosing = null;
  var cancelPendingOffscreenIdleClose = null;
  var offscreenIsOurs = false;
  async function ensureOffscreen() {
    await privacyConsent.settled;
    if (!hasOffscreen()) throw new Error("This browser can't merge audio and video (no offscreen API).");
    const closing = offscreenClosing;
    if (closing) await closing;
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT]
    });
    if (contexts.some((context) => context.documentUrl === chrome.runtime.getURL("facebook/offscreen/offscreen.html"))) {
      offscreenIsOurs = true;
      return;
    }
    if (contexts.length > 0) {
      offscreenClosing = chrome.offscreen.closeDocument().catch(() => {
      });
      await offscreenClosing;
      offscreenClosing = null;
    }
    if (!creatingOffscreen) {
      creatingOffscreen = chrome.offscreen.createDocument({
        url: "facebook/offscreen/offscreen.html",
        reasons: [chrome.offscreen.Reason.BLOBS],
        justification: "Prepare local MP4 and ZIP downloads from selected Facebook media."
      }).then(() => {
        offscreenIsOurs = true;
        if (mdTrace.active()) return syncOffscreenTrace();
      }).finally(() => {
        creatingOffscreen = null;
      });
    }
    await creatingOffscreen;
  }
  function startKeepalive() {
    const id = setInterval(() => void chrome.runtime.getPlatformInfo().catch(() => {
    }), 2e4);
    return () => clearInterval(id);
  }
  var OFFSCREEN_IDLE_MS = 6e4;
  var DIRECT_STALL_MS = 3 * 6e4;
  var MUX_IDLE_MS = WORST_CASE_SILENCE_MS + 3e4;
  var DASH_DEDUP_STORAGE_KEY = "dash_dedup_completed_v1";
  var activeBeat = null;
  var activeDashDownloads = new Map();
  function reportMuxProgress(progress) {
    void privacyConsent.ready.then(() => {
      if (privacyConsent.enabled) return chrome.runtime.sendMessage({ type: "MEDIADOWNLOADER_FB_MUX_PROGRESS", ...progress });
    }).catch(() => {});
  }
  var dashChain = createChainLock();
  async function downloadDash(request) {
    const key = dashDownloadKey(request);
    const existing = activeDashDownloads.get(key);
    if (existing && !existing.signal.aborted) {
      existing.jobs.add(request.job);
      if (existing.id != null && !request.job.signal.aborted) await request.job.register(existing.id, { deduped: true });
      await existing.promise;
      return false;
    }
    const transfer = { jobs: new Set([request.job]), signal: request.job.signal };
    activeDashDownloads.set(key, transfer);
    transfer.promise = dashChain(async () => {
      transfer.signal.throwIfAborted();
      await runDownloadDash(request.videoUrl, request.audioUrl, request.filename, request.saveAs, {
        signal: transfer.signal,
        register: async (id, metadata) => {
          await request.job.register(id, metadata);
          transfer.id = id;
          await Promise.all([...transfer.jobs].filter((job) => job !== request.job && !job.signal.aborted).map((job) => job.register(id, { deduped: true }).catch((error) => {
            diagError("Download journal registration failed", error, { tab: request.tabId });
          })));
        },
        report: (progress) => {
          for (const job of transfer.jobs) {
            if (!job.signal.aborted) job.progress(progress);
          }
        }
      });
    }).finally(() => {
      if (activeDashDownloads.get(key) === transfer) activeDashDownloads.delete(key);
    });
    await transfer.promise;
    return true;
  }
  let activeArchives = 0;
  function closeOffscreenIfIdle() {
    const idle = () => activeArchives === 0 && activeDashDownloads.size === 0;
    if (!offscreenIsOurs || offscreenClosing || !idle()) return;
    offscreenClosing = chrome.runtime.sendMessage({ type: "MEDIADOWNLOADER_FB_OFFSCREEN_IDLE" }).then(async (status) => {
      if (status?.idle && idle()) {
        offscreenIsOurs = false;
        await chrome.offscreen.closeDocument();
      }
    }).catch(() => {}).finally(() => { offscreenClosing = null; });
  }
  async function runDownloadDash(videoUrl, audioUrl, filename, saveAs, job) {
    if (!isMp4RemuxUrl(videoUrl, "video") || !isMp4RemuxUrl(audioUrl, "audio")) {
      throw new Error("Both tracks must use an MP4 container to merge them.");
    }
    cancelPendingOffscreenIdleClose?.();
    const stopKeepalive = startKeepalive();
    let keepaliveStopped = false;
    const stopOnce = () => {
      if (keepaliveStopped) return;
      keepaliveStopped = true;
      stopKeepalive();
    };
    let idleCloseScheduled = false;
    const scheduleIdleClose = () => {
      if (idleCloseScheduled) return;
      idleCloseScheduled = true;
      const timer = setTimeout(() => {
        cancelPendingOffscreenIdleClose = null;
        closeOffscreenIfIdle();
        stopOnce();
      }, OFFSCREEN_IDLE_MS);
      cancelPendingOffscreenIdleClose = () => {
        clearTimeout(timer);
        cancelPendingOffscreenIdleClose = null;
        stopOnce();
      };
    };
    try {
      await ensureOffscreen();
      job?.signal.throwIfAborted();
      let res;
      const port = chrome.runtime.connect({ name: MUX_PORT });
      let onAbort;
      try {
        const response = new Promise((resolve, reject) => {
          onAbort = () => {
            reject(job.signal.reason);
            port.disconnect();
          };
          port.onDisconnect.addListener(() => reject(job?.signal.reason ?? new Error(chrome.runtime.lastError?.message || "The merge connection closed.")));
          port.onMessage.addListener((message) => {
            if (message?.type === "MEDIADOWNLOADER_FB_MUX_RESULT") resolve(message);
            else if (message?.type === "MEDIADOWNLOADER_FB_MUX_PROGRESS") {
              activeBeat?.();
              job?.report({ phase: message.phase, bytes: message.bytes });
            }
          });
          port.postMessage({ type: "MEDIADOWNLOADER_FB_MUX", videoUrl, audioUrl });
        });
        const guarded = withHeartbeat(response, MUX_IDLE_MS, MUX_HARD_CAP_MS, "The merge timed out.");
        activeBeat = guarded.beat;
        job?.signal.addEventListener("abort", onAbort, { once: true });
        res = await guarded.promise;
        if (res?.events != null) void addDiagEvents(res.events).catch(() => {
        });
      } finally {
        activeBeat = null;
        job?.signal.removeEventListener("abort", onAbort);
        port.disconnect();
      }
      if (res?.ok !== true || !res.blobUrl) {
        throw new Error((res?.ok === false ? res.error : void 0) || "Could not merge audio and video.");
      }
      const blobUrl = res.blobUrl;
      let downloadId;
      try {
        job?.signal.throwIfAborted();
        downloadId = await downloadNamed({ url: blobUrl, filename, saveAs, conflictAction: "uniquify" });
      } catch (e) {
        chrome.runtime.sendMessage({ type: "MEDIADOWNLOADER_FB_REVOKE", blobUrl }).catch(() => {
        });
        throw e;
      }
      try {
        await registerDownload(job, downloadId, { blobUrl });
        if (job) await chrome.runtime.sendMessage({ type: "MEDIADOWNLOADER_FB_RETAIN_BLOB", blobUrl }).catch(() => {});
        await waitForDownloadSettlement(chrome.downloads, downloadId, {
          timeoutMs: SETTLE_CAP_MS,
          cancelOnTimeout: true
        });
      } finally {
        chrome.runtime.sendMessage({ type: "MEDIADOWNLOADER_FB_REVOKE", blobUrl }).catch(() => {
        });
      }
      scheduleIdleClose();
    } catch (e) {
      scheduleIdleClose();
      throw e;
    }
  }
  async function downloadDirect(url, filename, saveAs, job) {
    const stopKeepalive = startKeepalive();
    try {
      job?.signal.throwIfAborted();
      const downloadId = await downloadNamed({
        url,
        filename,
        conflictAction: "uniquify",
        saveAs
      });
      if (job) await registerDownload(job, downloadId);
      await waitForDownloadSettlement(chrome.downloads, downloadId, { stallMs: DIRECT_STALL_MS, cancelOnStall: true });
    } finally {
      stopKeepalive();
    }
  }
  async function registerDownload(job, downloadId, metadata) {
    if (!job) return;
    try {
      await job.register(downloadId, metadata);
    } catch (error) {
      await chrome.downloads.cancel(downloadId).catch(() => {});
      throw error;
    }
  }

  function sanitizeDownloadFilename(raw) {
    if (typeof raw !== "string" || raw.length === 0 || raw.length > 240 || /[\\:*?"<>|\x00-\x1f]/.test(raw)) return void 0;
    const parts = raw.split("/");
    return parts.some((part) => !part || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(part)) ? void 0 : raw;
  }
  function sanitizeDownloadReceipt(raw) {
    if (raw == null || typeof raw !== "object") return void 0;
    const receipt = raw;
    if (typeof receipt.id !== "string" || receipt.id.length === 0 || receipt.id.length > SAVED_ID_MAX || typeof receipt.kind !== "string" || !MEDIA_KINDS.has(receipt.kind) || typeof receipt.source !== "string" || !MEDIA_SOURCES.has(receipt.source)) {
      return void 0;
    }
    const clean = {
      id: receipt.id,
      kind: receipt.kind,
      source: receipt.source,
      // The durable receipt is minted only after Chrome confirms `complete`.
      savedAt: Date.now()
    };
    if (typeof receipt.thumbUrl === "string" && receipt.thumbUrl.length <= SAVED_THUMB_MAX && isFbcdn(receipt.thumbUrl)) {
      clean.thumbUrl = receipt.thumbUrl;
    }
    if (typeof receipt.resLabel === "string") clean.resLabel = receipt.resLabel.slice(0, SAVED_LABEL_MAX);
    if (typeof receipt.durationSec === "number" && Number.isFinite(receipt.durationSec)) {
      clean.durationSec = receipt.durationSec;
    }
    return clean;
  }
  function createDownloadHandler(deps) {
    const persistCompletedDownload = async (tabId, receipt) => {
      if (deps.isDead(tabId)) return;
      try {
        await addSaved(tabId, { ...receipt, savedAt: Date.now() });
      } catch (err) {
        diagError("Saved receipt write failed after a successful download", err, { tab: tabId });
      }
    };
    const settle = (mode, tabId, startedAt, sendResponse) => ({
      // `downloaded === false` means the request was collapsed into one that had
      // already completed. It still succeeded from the caller's point of view, but
      // nothing was written, and saying so is the difference between "saved" and
      // "you already have this".
      done: (downloaded = true) => {
        mdTrace('facebook.download', { ms: Date.now() - startedAt, deduped: !downloaded });
        diagLog("downloadDone", { dash: mode === "dash", tab: tabId, ms: Date.now() - startedAt, deduped: !downloaded });
        sendResponse(downloaded ? { ok: true } : { ok: true, deduped: true });
      },
      failed: (error) => {
        mdTrace('facebook.download', { ms: Date.now() - startedAt }, error);
        diagLog("downloadFailed", { dash: mode === "dash", tab: tabId, ms: Date.now() - startedAt }, "error");
        sendResponse({ ok: false, error: String(error?.message ?? error) });
      }
    });
    async function run(mode, tabId, receipt, requestId, sendResponse, task) {
      try {
        const job = await deps.startJob(tabId, null, receipt, requestId, sendResponse);
        if (!job) return;
        const reply = (result) => void job.finish(result).catch((error) => diagError("Download settlement write failed", error, { tab: tabId }));
        const outcome = settle(mode, tabId, Date.now(), reply);
        try {
          const downloaded = await task(job);
          outcome.done(downloaded);
        } catch (error) {
          outcome.failed(error);
        }
      } catch (error) {
        sendResponse({ ok: false, error: String(error?.message ?? error) });
      }
    }
    const handle = (message, sender, sendResponse) => {
      const m = message;
      if (m?.type === globalThis.mdMessages.FB_DOWNLOAD_DASH) {
        if (sender.tab && !authorizedSettingsSender(sender, chrome.runtime)) {
          sendResponse({ ok: false, error: "Unauthorized request." });
          return true;
        }
        const { tabId, videoUrl, audioUrl, filename: rawFilename, saveAs, receipt: rawReceipt } = message;
        const filename = sanitizeDownloadFilename(rawFilename);
        const receipt = sanitizeDownloadReceipt(rawReceipt);
        if (typeof tabId !== "number" || !Number.isInteger(tabId) || tabId < 0 || deps.isDead(tabId) || typeof videoUrl !== "string" || typeof audioUrl !== "string" || filename == null || receipt == null || !isFbcdn(videoUrl) || !isFbcdn(audioUrl)) {
          sendResponse({ ok: false, error: "Invalid download request." });
          return true;
        }
        if (!hasOffscreen()) {
          sendResponse({
            ok: false,
            error: "This browser can't merge audio and video (no offscreen API). Download the direct version."
          });
          return true;
        }
        diagLog("downloadStart", { dash: true, tab: tabId });
        void run("dash", tabId, receipt, m.requestId, sendResponse, (job) =>
          downloadDash({ tabId, receiptId: receipt.id, videoUrl, audioUrl, filename, saveAs: saveAs === true, job }));
        return true;
      }
      if (m?.type === globalThis.mdMessages.FB_DOWNLOAD_DIRECT) {
        if (sender.tab && !authorizedSettingsSender(sender, chrome.runtime)) {
          sendResponse({ ok: false, error: "Unauthorized request." });
          return true;
        }
        const request = message;
        const filename = sanitizeDownloadFilename(request.filename);
        const receipt = sanitizeDownloadReceipt(request.receipt);
        if (!Number.isInteger(request.tabId) || (request.tabId ?? -1) < 0 || deps.isDead(request.tabId) || typeof request.url !== "string" || !isFbcdn(request.url) || filename == null || receipt == null) {
          sendResponse({ ok: false, error: "Invalid download request." });
          return true;
        }
        const tabId = request.tabId;
        diagLog("downloadStart", { dash: false, tab: tabId });
        void run("direct", tabId, receipt, m.requestId, sendResponse, async (job) => {
          await downloadDirect(request.url, filename, request.saveAs === true, job);
          return true;
        });
        return true;
      }
      return false;
    };
    return { handle, persistCompletedDownload };
  }

  function createDownloadJobs(deps) {
    const key = "download_jobs_v1";
    const validId = (value) => typeof value === "string" && /^[a-f0-9-]{36}$/i.test(value);
    const serial = createChainLock();
    const active = new Map();
    const read = async () => await deps.read(key) ?? {};
    const write = (jobs) => deps.write({ [key]: jobs });
    const unavailable = { ok: false, error: "This download job is unavailable." };
    const stopped = { ok: false, error: "The download stopped before it reached the browser. Try again." };
    async function complete(record, result) {
      if (record.blobUrl) deps.releaseBlob?.(record.blobUrl);
      if (result.ok) {
        if (record.deduped || result.deduped) result = { ok: true, deduped: true };
        else if (record.receipt) await deps.persistReceipt(record.tabId, record.receipt);
      }
      return { tabId: record.tabId, ownerTabId: record.ownerTabId, result, endedAt: Date.now() };
    }
    async function finish(id, result) {
      try {
        await serial(async () => {
          const jobs = await read();
          if (!jobs[id] || jobs[id].result) return;
          jobs[id] = await complete(jobs[id], result);
          await write(jobs);
        });
      } finally {
        active.delete(id);
      }
    }
    async function reconcile(downloadId, result) {
      await serial(async () => {
        const jobs = await read();
        let changed = false;
        for (const [id, record] of Object.entries(jobs)) {
          if (record.result || active.has(id) || downloadId != null && record.downloadId !== downloadId) continue;
          let outcome = result;
          if (outcome == null) {
            if (record.downloadId == null) outcome = stopped;
            else {
              const [item] = await deps.search({ id: record.downloadId });
              if (item?.state === "in_progress") continue;
              outcome = item?.state === "complete" ? { ok: true } : { ok: false, error: item?.error || "The browser download did not complete." };
            }
          }
          jobs[id] = await complete(record, outcome);
          changed = true;
        }
        if (changed) await write(jobs);
      });
    }
    return {
      async start(tabId, ownerTabId, receipt, requestId, acknowledge) {
        const id = validId(requestId) ? requestId : crypto.randomUUID();
        const controller = new AbortController();
        const started = await serial(async () => {
          if (deps.isDead?.(tabId)) throw new Error("The source tab was closed.");
          const jobs = await read();
          if (jobs[id]) {
            if (jobs[id].tabId !== tabId || jobs[id].ownerTabId !== ownerTabId) throw new Error(unavailable.error);
            return false;
          }
          const finished = Object.keys(jobs).filter((entry) => jobs[entry].result).sort((a, b) => jobs[b].endedAt - jobs[a].endedAt);
          const expired = Date.now() - 2 * 60 * 60e3;
          finished.forEach((entry, index) => {
            if (index >= 96 || jobs[entry].endedAt < expired) delete jobs[entry];
          });
          if (Object.keys(jobs).length >= 192) throw new Error("Too many downloads are pending.");
          jobs[id] = { tabId, ownerTabId, receipt };
          active.set(id, { tabId, controller });
          try {
            await write(jobs);
          } catch (error) {
            active.delete(id);
            throw error;
          }
          return true;
        });
        acknowledge({ ok: true, jobId: id });
        if (!started) return;
        return {
          id,
          signal: controller.signal,
          async register(downloadId, metadata) {
            await serial(async () => {
              const jobs = await read();
              jobs[id] = { ...jobs[id], downloadId, ...metadata };
              await write(jobs);
            });
            active.get(id).registered = true;
          },
          progress(progress) {
            active.get(id).progress = progress;
            deps.reportProgress?.({ ...progress, key: id, tabId });
          },
          finish: (result) => finish(id, result)
        };
      },
      async status(id, ownerTabId) {
        if (!validId(id)) return unavailable;
        const record = (await read())[id];
        if (!record || record.ownerTabId !== ownerTabId) return unavailable;
        if (record.result) return record.result;
        const current = active.get(id);
        if (current) return { pending: true, progress: current.progress };
        await reconcile();
        return (await read())[id]?.result ?? { pending: true };
      },
      cancelTab(tabId) {
        for (const current of active.values()) {
          if (current.tabId === tabId && !current.registered) current.controller.abort(new Error("The source tab was closed."));
        }
      },
      recover: () => reconcile(),
      onTerminal(downloadId, state, error) {
        return reconcile(downloadId, state === "complete" ? { ok: true } : { ok: false, error: error || "The browser download did not complete." });
      }
    };
  }

  function createContentScriptRecoveryCoordinator(dependencies) {
    async function ensurePageHook(tabId, documentId) {
      let probe;
      try {
        probe = await dependencies.hasPageHook(tabId, documentId);
      } catch {
        probe = { hooked: false };
      }
      if (probe.hooked) return;
      try {
        await dependencies.installPageHook(tabId, probe.documentId ?? documentId);
      } catch (error) {
        dependencies.onError?.(tabId, error);
      }
    }
    return {
      async recover(force = false) {
        const tabs = await dependencies.queryFacebookTabs();
        let checked = 0;
        let injected = 0;
        for (const tab of tabs) {
          if (typeof tab.id !== "number" || tab.discarded || tab.pendingUrl && !FB_URL.test(tab.pendingUrl)) continue;
          const tabId = tab.id;
          checked++;
          let documentId;
          try {
            if (!await dependencies.ping(tabId)) {
              documentId = await dependencies.inject(tabId, force);
              injected++;
            }
          } catch (error) {
            dependencies.onError?.(tabId, error);
            continue;
          }
          await ensurePageHook(tabId, documentId);
        }
        return { checked, injected };
      }
    };
  }

  function playingItems(ref, items) {
    const active = activeMediaIds(ref?.ids);
    const owners = historicalAliasOwners(items);
    return items.filter((item) => isExactPlayingItem(item, ref, active, owners));
  }
  function videoGroupOf(video, items) {
    const key = videoGroupKey(video);
    return items.filter((i) => i.kind === "video" && videoGroupKey(i) === key);
  }
  function videoOptions(group, context2) {
    const src = context2.stripAudio ? group.map((i) => i.audioUrl != null ? { ...i, audioUrl: void 0 } : i) : group;
    const downloadable = src.filter(isDownloadable);
    const score = (i) => (willHaveAudio(i) ? 4 : 0) + (i.width != null && i.width > 0 && i.height != null && i.height > 0 ? 2 : 0) + (i.audioUrl == null ? 1 : 0);
    const byRes = new Map();
    for (const i of downloadable) {
      const { label } = resolutionOf(i);
      if (label === "Video") {
        byRes.set(`Video:${i.id}`, i);
        continue;
      }
      const prev = byRes.get(label);
      if (!prev) {
        byRes.set(label, i);
        continue;
      }
      const ds = score(i) - score(prev);
      if (ds > 0 || ds === 0 && bitrate(i.url) > bitrate(prev.url)) byRes.set(label, i);
    }
    const options = [...byRes.values()].sort(
      (a, b) => resolutionOf(b).rank - resolutionOf(a).rank || bitrate(b.url) - bitrate(a.url)
    );
    const gkey = src.length > 0 ? videoGroupKey(src[0]) : "";
    return {
      options,
      gkey,
      // Captured poster first; else the on-screen cover learned while it played.
      thumbUrl: src.find((i) => i.thumbUrl != null)?.thumbUrl ?? context2.groupCover?.(gkey),
      durationSec: src.find((i) => i.durationSec != null)?.durationSec
    };
  }
  function optionForLabel(options, label, defaultQuality) {
    if (label != null) {
      const match = options.find((i) => resolutionOf(i).label === label);
      if (match) return match;
    }
    return defaultTarget(options, defaultQuality);
  }

  var videoCardId = (gkey) => `v:${gkey}`;
  var itemCardId = (itemId) => `i:${itemId}`;
  function downloadFilename(item, settings) {
    const stamp = new Date(item.addedAt).toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const id = item.id.replace(/[^a-z0-9]/gi, "").slice(-8) || "file";
    let base = (settings.filenameTemplate || DEFAULT_SETTINGS.filenameTemplate).replace(/\{source\}/g, item.source).replace(/\{date\}/g, stamp).replace(/\{id\}/g, id).replace(/[^a-z0-9._-]+/gi, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 120).replace(/[-.]+$/, "") || "mediadownloader";
    if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base)) base = "_" + base;
    const extension = item.kind === "video" && item.audioUrl != null ? "mp4" : fileExtensionFor(item);
    const name = `${base}.${extension}`;
    return settings.subfolder ? `MediaDownloader/${name}` : name;
  }
  function savedEntryForItem(cardId, item, hints = {}, now = Date.now()) {
    return {
      id: cardId,
      kind: item.kind,
      source: item.source,
      savedAt: now,
      thumbUrl: hints.thumbUrl ?? (item.kind === "image" ? item.url : item.thumbUrl),
      resLabel: item.kind === "video" ? resolutionOf(item).label : void 0,
      durationSec: hints.durationSec ?? item.durationSec
    };
  }

  function playingAnchorMatches(anchor, ref) {
    if (anchor == null || typeof anchor !== "object" || !ref) return false;
    if (anchor.kind !== "video" && anchor.kind !== "image") return false;
    if (typeof anchor.url !== "string" || anchor.url.length > MAX_MEDIA_URL_LEN || typeof anchor.mark !== "string" || anchor.mark.length > 1024 || typeof anchor.vid !== "string" || anchor.vid.length > 20) return false;
    if ((anchor.kind === "video") !== (ref.hasVideo === true)) return false;
    if (anchor.url !== "" && !anchor.url.startsWith("blob:")) {
      return isFbcdn(anchor.url) && !isStaticFbAsset(anchor.url) && Array.isArray(ref.ids) && ref.ids.includes(mediaId(anchor.url));
    }
    // MSE players expose a blob/no URL. The content selector and overlay share
    // the same element/stream mark factory, so a poster is not required.
    return anchor.kind === "video" && anchor.mark !== "" && anchor.mark === ref.mark && (anchor.vid === "" || anchor.vid === ref.vid);
  }
  function createPlayingDownloadHandler(deps) {
    return (message, sender, sendResponse, internal = false) => {
      const m = message;
      if (m?.type !== "MEDIADOWNLOADER_FB_PLAYING_DOWNLOAD_OPTIONS" && m?.type !== "MEDIADOWNLOADER_FB_REQUEST_PLAYING_DOWNLOAD") {
        return void 0;
      }
      const senderTab = sender.tab;
      if (senderTab?.id == null || !Number.isInteger(senderTab.id) || !deps.isFacebookUrl(senderTab.url) || deps.isDead(senderTab.id)) {
        sendResponse({ ok: false, error: "Unauthorized request." });
        return true;
      }
      const tid = senderTab.id;
      const wantsDownload = m.type === "MEDIADOWNLOADER_FB_REQUEST_PLAYING_DOWNLOAD";
      const requestedLabel = wantsDownload ? message.label : void 0;
      async function execute(receipt, task) {
        const job = await deps.startJob(tid, tid, receipt, m.requestId, internal ? () => {} : sendResponse);
        if (!job) return;
        let result;
        try {
          const wrote = await task(job);
          result = wrote ? { ok: true } : { ok: true, deduped: true };
        } catch (error) {
          result = { ok: false, error: String(error?.message ?? error) };
        }
        await job.finish(result);
        if (internal) sendResponse(result);
      }
      const answerOptions = (media) => {
        diagBump(media != null ? "buttonOffered" : "buttonHidden");
        sendResponse({ ok: true, media, anchor: m.anchor });
      };
      void (async () => {
        try {
          const settings = await loadSettings();
          if ((!settings.inPageButton || settings.pageMode === "panel") && !wantsDownload) {
            sendResponse({ ok: true, media: void 0 });
            return;
          }
          const [items, ref, bind, recent] = await Promise.all([
            getMedia(tid),
            getPlaying(tid),
            // The panel's learned bindings and the tracks fbcdn actually streamed.
            // Both read, neither written: together they are what identifies an MSE
            // video, whose only id in the ref is its cover — see playingVideoGroup.
            getBind(tid),
            getRecent(tid)
          ]);
          if (m.anchor != null && !playingAnchorMatches(m.anchor, ref)) {
            sendResponse({ ok: false, error: "The visible media changed. Try again." });
            return;
          }
          const playing = playingItems(ref, items);
          const at = Date.now();
          const liveGroup = rememberedVideoGroup(
            tid,
            playingIdentity(ref),
            playingVideoGroup(tid, items, ref, recent, at, bind),
            at
          );
          const context2 = {
            stripAudio: !hasOffscreen() || settings.directDownload,
            groupCover: (key) => bind?.groupCover?.find(([group]) => group === key)?.[1]
          };
          const video = playing.find((i) => i.kind === "video") ?? (liveGroup != null ? items.find((i) => i.kind === "video" && videoGroupKey(i) === liveGroup) : void 0);
          const image = video || settings.videosOnly ? void 0 : playing.find((i) => i.kind === "image" && isDownloadable(i));
          if (video) {
            const group = videoGroupOf(video, items);
            const { options, gkey, thumbUrl, durationSec } = videoOptions(group, context2);
            if (options.length === 0 || belowMinResolution(group, settings.minResolution)) {
              if (wantsDownload) sendResponse({ ok: false, error: "Nothing downloadable is playing." });
              else answerOptions(void 0);
              return;
            }
            if (!wantsDownload) {
              answerOptions({ kind: "video", labels: [...new Set(options.map((i) => resolutionOf(i).label))] });
              return;
            }
            const target = requestedLabel != null ? options.find((i) => resolutionOf(i).label === requestedLabel) : optionForLabel(options, requestedLabel, settings.defaultQuality);
            if (!target) {
              sendResponse({ ok: false, error: "Nothing downloadable is playing." });
              return;
            }
            const cardId = videoCardId(gkey);
            const receipt = savedEntryForItem(cardId, target, { thumbUrl, durationSec });
            const filename = downloadFilename(target, settings);
            const saveAs = settings.defaultQuality === "ask";
            await execute(receipt, async (job) => {
              if (target.audioUrl != null) {
                return downloadDash({
                  tabId: tid,
                  receiptId: receipt.id,
                  videoUrl: target.url,
                  audioUrl: target.audioUrl,
                  filename,
                  saveAs,
                  job
                });
              }
              await downloadDirect(target.url, filename, saveAs, job);
              return true;
            });
            return;
          }
          if (image) {
            if (!wantsDownload) {
              answerOptions({ kind: "image", labels: [] });
              return;
            }
            const cardId = itemCardId(image.id);
            const receipt = savedEntryForItem(cardId, image);
            await execute(receipt, async (job) => {
              await downloadDirect(image.url, downloadFilename(image, settings), settings.defaultQuality === "ask", job);
              return true;
            });
            return;
          }
          if (wantsDownload) sendResponse({ ok: false, error: "Nothing downloadable is playing." });
          else answerOptions(void 0);
        } catch (error) {
          sendResponse({ ok: false, error: String(error?.message ?? error) });
        }
      })();
      return true;
    };
  }

  var DOWNLOAD_PLAYING_COMMAND = "download-playing";
  function createShortcutHandler(deps) {
    return (command) => {
      if (command !== DOWNLOAD_PLAYING_COMMAND) return;
      void (async () => {
        const tab = await deps.activeTab();
        if (tab?.id == null || !FB_URL.test(tab.url ?? "")) return;
        const tabId = tab.id;
        deps.run({ type: "MEDIADOWNLOADER_FB_REQUEST_PLAYING_DOWNLOAD" }, { tab }, (response) => {
          const answer = response;
          const ok = answer?.ok === true;
          if (!ok) deps.onError?.(answer?.error);
          deps.report(tabId, { type: "MEDIADOWNLOADER_FB_SHORTCUT_RESULT", ok });
        }, true);
      })();
    };
  }

  async function persistNowPlayingMessage(tabId, message, receivedAt = Date.now()) {
    const detectedAt = normalizePlayingDetectedAt(message.detectedAt, receivedAt);
    if (detectedAt == null) {
      return { ok: false, retryable: false, error: "Invalid or expired playing observation." };
    }
    const ids = Array.isArray(message.ids) ? message.ids.slice(0, 24).map((value) => String(value).slice(0, MEDIA_ID_MAX_LEN)) : [];
    const coverUrls = Array.isArray(message.covers) ? message.covers.filter((cover) => typeof cover === "string" && cover.length <= MAX_MEDIA_URL_LEN && isFbcdn(cover)).slice(0, 3) : void 0;
    try {
      const ok = await setPlaying(tabId, {
        ids,
        hasVideo: Boolean(message.hasVideo),
        vid: isNumericMediaId(message.vid) ? message.vid : void 0,
        coverUrls,
        mark: typeof message.mark === "string" && message.mark.length > 0 ? boundPlayingMark(message.mark) : void 0,
        at: detectedAt
      }, receivedAt);
      return ok ? { ok: true } : { ok: false, retryable: true, error: "Playing state storage failed." };
    } catch (err) {
      return {
        ok: false,
        retryable: true,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }

  var ALT_CONFIRM_REFRESH_MS = 60 * 1e3;
  function createRecentObserver(write, options = {}) {
    const now = options.now ?? Date.now;
    const isDead = options.isDead ?? (() => false);
    const stateByTab = new Map();
    function stateFor(tabId) {
      let state = stateByTab.get(tabId);
      if (state == null) {
        state = { epoch: 0, nextGeneration: 0, activeByGeneration: new Map(), altConfirmed: false };
        stateByTab.set(tabId, state);
      }
      return state;
    }
    function activeCount(state, generation) {
      return state.activeByGeneration.get(generation) ?? 0;
    }
    function schedule(tabId, state, epoch, observation) {
      state.activeByGeneration.set(observation.generation, activeCount(state, observation.generation) + 1);
      return (async () => {
        let ok = false;
        try {
          ok = await write(tabId, observation.url, observation.at, observation.documentId);
        } catch (err) {
          options.onError?.(err);
        }
        const remaining = activeCount(state, observation.generation) - 1;
        if (remaining > 0) state.activeByGeneration.set(observation.generation, remaining);
        else state.activeByGeneration.delete(observation.generation);
        if (state.epoch !== epoch || isDead(tabId)) return ok;
        const latest = state.latest;
        if (latest == null) return ok;
        if (!ok) {
          if (latest.generation === observation.generation && activeCount(state, latest.generation) === 0) {
            state.latest = void 0;
          }
          return false;
        }
        if (latest.generation !== observation.generation && activeCount(state, latest.generation) === 0) {
          void schedule(tabId, state, epoch, latest);
        }
        return true;
      })();
    }
    return {
      bump(tabId, url, documentId) {
        if (isDead(tabId)) return void 0;
        const widened = widenDashUrl(url);
        const state = stateFor(tabId);
        const nowTs = now();
        const priorUrl = state.latest?.url;
        // One long track can be the only evidence of what is playing: renew it before it expires.
        if (priorUrl === widened && nowTs - state.latest.at < ALT_CONFIRM_REFRESH_MS) return void 0;
        if (state.altConfirmed && widened === state.altPartner && state.latest != null && nowTs - state.latest.at < ALT_CONFIRM_REFRESH_MS) {
          return void 0;
        }
        state.altConfirmed = priorUrl != null && widened === state.altPartner;
        state.altPartner = priorUrl;
        const observation = {
          generation: ++state.nextGeneration,
          url: widened,
          at: nowTs,
          documentId
        };
        state.latest = observation;
        return schedule(tabId, state, state.epoch, observation);
      },
      reset(tabId) {
        const state = stateFor(tabId);
        state.epoch++;
        state.latest = void 0;
        state.altPartner = void 0;
        state.altConfirmed = false;
      },
      dispose(tabId) {
        stateByTab.delete(tabId);
      }
    };
  }

  // The manifest loads the controls independently. Only detection requires opt-in.
  const FACEBOOK_SCRIPTS = ["shared/browser-language.js", "facebook/content.js"];
  const FACEBOOK_HOOK = ["facebook/page-hook.js"];

  function createPrivacyConsentController(api = chrome) {
    const key = "privacyConsent";
    const scripts = [
      { id: "mediadownloader-fb-content", matches: ["https://*.facebook.com/*"], js: FACEBOOK_SCRIPTS, runAt: "document_start", world: "ISOLATED", persistAcrossSessions: true },
      { id: "mediadownloader-fb-hook", matches: ["https://*.facebook.com/*"], js: FACEBOOK_HOOK, runAt: "document_start", world: "MAIN", persistAcrossSessions: true }
    ];
    // Include earlier registrations of the same scripts when refreshing an installation.
    async function registeredScripts() {
      const registered = await api.scripting.getRegisteredContentScripts();
      return registered.filter(({ id, js }) => scripts.some(script =>
        id === script.id || js?.includes(script.js[0]) && js.includes(script.js.at(-1))
      ));
    }
    let enabled = false;
    let accepting = null;
    let mediaRulesReady = false;
    let failure;
    let cleanupPending = false;
    async function clearFacebookSession(area) {
      fullReserve = false;
      const keys = Object.keys(await area.get(null)).filter((name) =>
        [CONTROL_HEADROOM_KEY, CAPS_KEY, DASH_DEDUP_STORAGE_KEY, "download_jobs_v1"].includes(name) ||
        /^(scope|media|saved|recent|playing|playing_pin|facebook_theme|bind)_\d+$/.test(name));
      if (keys.length) await area.remove(keys);
    }
    async function disable(clear) {
      enabled = false;
      mediaRulesReady = false;
      const results = await Promise.allSettled([
        (async () => {
          const registered = await registeredScripts();
          if (registered.length) await api.scripting.unregisterContentScripts({ ids: registered.map((script) => script.id) });
        })(),
        (async () => {
          const rules = api.declarativeNetRequest;
          if (!rules) return;
          await Promise.all([
            rules.updateSessionRules({ removeRuleIds: [2] }),
            rules.updateEnabledRulesets({ disableRulesetIds: ["fbcdn_referer"] })
          ]);
        })().catch(error => console.warn("[MediaDownloader] Facebook rule cleanup", error)),
        ...(clear ? [clearFacebookSession(api.storage.session), api.storage.local.remove(["diag_log", "diag_log_panel", "diag_counters", LOG_HEAD, ...logKeys])] : [])
      ]);
      const failed = results.find(result => result.status === "rejected");
      cleanupPending = clear && Boolean(failed);
      if (failed) throw failed.reason;
    }
    async function registerScripts() {
      const registered = await registeredScripts();
      const stale = registered.filter(old => !scripts.some(script => script.id === old.id));
      if (stale.length) await api.scripting.unregisterContentScripts({ ids: stale.map(script => script.id) });
      const existing = new Set(registered.map((script) => script.id));
      const updates = scripts.filter(script => {
        const old = registered.find(entry => entry.id === script.id);
        return old && (old.runAt !== script.runAt || old.world !== script.world ||
          old.persistAcrossSessions === false || old.allFrames || old.js?.join("|") !== script.js.join("|") ||
          old.matches?.join("|") !== script.matches.join("|"));
      });
      const missing = scripts.filter((script) => !existing.has(script.id));
      if (updates.length) {
        try {
          await api.scripting.updateContentScripts(updates);
        } catch {
          // Replace registrations left in an incompatible state by an extension update.
          await api.scripting.unregisterContentScripts({ ids: updates.map(script => script.id) });
          missing.push(...updates);
        }
      }
      if (missing.length) await api.scripting.registerContentScripts(missing);
    }
    async function configureMediaRules() {
      await api.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: ["fbcdn_referer"] });
      // Facebook's panel and offscreen requests have no tab. Instagram's muxer runs inside a tab.
      await api.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [2],
        addRules: [{
          id: 2, priority: 1,
          action: { type: "modifyHeaders", requestHeaders: [
            { header: "referer", operation: "set", value: "https://www.facebook.com/" }
          ] },
          condition: {
            initiatorDomains: [api.runtime.id], requestDomains: ["fbcdn.net"],
            tabIds: [api.tabs.TAB_ID_NONE], resourceTypes: ["media", "image", "xmlhttprequest", "other"]
          }
        }]
      });
    }
    let mediaRules;
    async function activate() {
      failure = "scripts";
      await registerScripts();
      failure = undefined;
      enabled = true;
      // Header rules assist media requests. Detection does not wait for them.
      mediaRules = configureMediaRules().then(() => { mediaRulesReady = true; }, error => {
        console.warn("[MediaDownloader] Facebook media rules", error);
      });
      return true;
    }
    const ready = Promise.resolve().then(async () => {
      failure = "storage";
      const stored = (await api.storage.local.get(key))[key];
      if (stored?.version !== 1 || !Number.isSafeInteger(stored.acceptedAt) || stored.acceptedAt <= 0) {
        failure = undefined;
        const [registered, rulesets] = await Promise.all([registeredScripts(), api.declarativeNetRequest?.getEnabledRulesets()]);
        if (registered.length || rulesets?.includes("fbcdn_referer")) {
          await disable(true).catch(error => console.warn("[MediaDownloader] Facebook cleanup", error));
        }
        return false;
      }
      return await activate();
    }).catch(async (error) => {
      console.warn("[MediaDownloader] Facebook startup", error);
      await disable(false).catch(() => {});
      return false;
    });
    return {
      ready,
      get enabled() { return enabled; },
      get settled() { return (accepting || ready).then(() => mediaRules); },
      status() { return { enabled, error: failure, mediaRulesReady }; },
      accept() {
        if (accepting) return accepting;
        accepting = (async () => {
          await ready;
          if (enabled) return true;
          failure = "storage";
          if (cleanupPending) await disable(true);
          await api.storage.local.set({ [key]: { version: 1, acceptedAt: Date.now() } });
          try {
            await activate();
            await mediaRules;
            return true;
          } catch (error) {
            await disable(false).catch(() => {});
            throw error;
          }
        })().finally(() => { accepting = null; });
        return accepting;
      }
    };
  }

  var privacyConsent = createPrivacyConsentController();
  async function prepareCaptureStorage() {
    if (!await ensureCaptureHeadroom()) console.error("[MediaDownloader] capture storage started without guaranteed control headroom");
    const offscreen = hasOffscreen();
    if ((await readKey(CAPS_KEY, null))?.offscreen !== offscreen) await setCaps({ offscreen });
  }
  var captureStorageReady = privacyConsent.ready.then(async () => {
    if (privacyConsent.enabled) await prepareCaptureStorage();
    // Prior versions wrote the old default alongside unrelated preference edits.
    const old = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY];
    const migration = {};
    if (old?.maxItems === 1500 && old.captureBudgetMiB === undefined) migration.maxItems = DEFAULT_SETTINGS.maxItems;
    if (old?.panelTint === "slate" && old.theme === "auto" && !old.siteTintMigrated) migration.panelTint = DEFAULT_TINT;
    const settings = Object.keys(migration).length ? await settingsPatchWriter(migration) : normalizeSettings(old);
    await configureCaptures(settings);
  }).catch(logWriteError("capture setup"));
  chrome.storage.local.onChanged.addListener(changes => {
    if (!changes.settings) return;
    const next = normalizeSettings(changes.settings.newValue);
    void captureStorageReady.then(() => {
      if (policyChanged(capturePolicy, next)) return configureCaptures(next);
    }).catch(logWriteError("capture policy"));
  });
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name !== cleanupAlarm) {
      if (alarm.name.endsWith("-capture-expiry")) void chrome.alarms.clear(alarm.name);
      return;
    }
    void captureStorageReady.then(() => {
      if (privacyConsent.enabled && capturePolicy.captureAgeHours) return maintainLibraries();
    }).catch(logWriteError("capture expiry"));
  });
  setDiagContext("worker");
  var diagObserver = createDiagObserver({
    write: (counters2) => privacyConsent.enabled ? addDiagCounters(counters2) : Promise.resolve(),
    writeEvents: (events) => privacyConsent.enabled ? addDiagEvents(events) : Promise.resolve(),
    workerCounters: { drain: diagDrain },
    workerEvents: { drain: diagLogDrain },
    onError: (error) => console.error("[MediaDownloader] diagnostic flush failed", error)
  });
  var workerScope = globalThis;
  workerScope.addEventListener?.("error", (e) => {
    if (!privacyConsent.enabled) return;
    diagLog("workerError", { line: e.lineno ?? 0 }, "error");
    void diagObserver.flush().catch(() => {
    });
  });
  workerScope.addEventListener?.("unhandledrejection", (e) => {
    if (!privacyConsent.enabled) return;
    diagLog("workerRejection", null, "error");
    void diagObserver.flush().catch(() => {
    });
  });
  var FB_URL = /^https:\/\/([^/]+\.)?facebook\.com(?:[/?#]|$)/i;
  var tabSurface = new Map();
  function hookTarget(tabId, documentId) {
    return documentId != null ? { tabId, documentIds: [documentId] } : { tabId, frameIds: [0] };
  }
  var contentScriptRecovery = createContentScriptRecoveryCoordinator({
    queryFacebookTabs: () => privacyConsent.enabled ? chrome.tabs.query({ url: ["https://*.facebook.com/*"] }) : Promise.resolve([]),
    ping: async (tabId) => {
      try {
        const response = await chrome.tabs.sendMessage(
          tabId,
          { type: "MEDIADOWNLOADER_FB_CONTENT_PING" },
          { frameId: 0 }
        );
        return response?.ok === true;
      } catch {
        return false;
      }
    },
    // frameIds: [0] mirrors the declarative entries, which carry no all_frames — and this
    // is the one step with no document to aim at yet. The result reports which one it hit,
    // and every step after this is pinned to that.
    inject: async (tabId, force) => {
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        files: force ? ["facebook/force-recovery.js", ...FACEBOOK_SCRIPTS] : FACEBOOK_SCRIPTS
      });
      return frame?.documentId;
    },
    // Both worlds share the DOM, so the hook's own <html> stamp reads fine from the
    // cheaper ISOLATED world. Handed in as an argument, never closed over: executeScript
    // serializes this function, so it arrives in the page without its module scope.
    hasPageHook: async (tabId, documentId) => {
      const [frame] = await chrome.scripting.executeScript({
        target: hookTarget(tabId, documentId),
        func: (attr) => document.documentElement.hasAttribute(attr),
        args: [HOOK_ALIVE_ATTR]
      });
      return { hooked: frame?.result === true, documentId: frame?.documentId };
    },
    // Inject the packaged hook directly into the probed document's MAIN world. This
    // keeps extension URLs out of the page DOM and rejects if the document navigates.
    installPageHook: async (tabId, documentId) => {
      await chrome.scripting.executeScript({
        target: hookTarget(tabId, documentId),
        files: FACEBOOK_HOOK,
        world: "MAIN"
      });
    },
    // diagError, not console.warn: a sweep that half-failed is only ever diagnosed later,
    // from a tab that captures nothing, and the console of a worker that has since been
    // reaped is gone. This writes live AND into the exported trace.
    onError: (tabId, error) => diagError("content recovery failed", error, { tab: tabId })
  });
  var contentRecoveryFlight = null;
  async function recoverConsentedContent(force = false) {
    await privacyConsent.ready;
    if (!privacyConsent.enabled) return;
    await captureStorageReady;
    if (!contentRecoveryFlight) {
      contentRecoveryFlight = contentScriptRecovery.recover(force).finally(() => { contentRecoveryFlight = null; });
    }
    return contentRecoveryFlight;
  }
  chrome.runtime.onInstalled.addListener((details) => {
    // Declarative scripts only run on new documents. Cover tabs open during installation, too.
    const ui = chrome.runtime.getManifest().content_scripts.find(entry => entry.js?.includes("facebook/page-ui.js"));
    void chrome.tabs.query({ url: ui.matches }).then(tabs => {
      for (const tab of tabs) {
        if (tab.id == null || tab.discarded) continue;
        void chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ui.js }).catch(() => {});
      }
    });
    void recoverConsentedContent(details.reason === "update").catch((error) => {
      if (privacyConsent.enabled) diagError("content recovery failed", error);
    });
  });
  function surfaceOf(url) {
    if (url == null || !FB_URL.test(url)) return "video";
    try {
      const parsed = new URL(url);
      return mediaSourceFromLocation(parsed.pathname, parsed.search);
    } catch {
      return "video";
    }
  }
  function gateTab(tabId, url) {
    if (privacyConsent.enabled && FB_URL.test(url ?? "")) {
      sessionTabs.add(tabId);
      tabSurface.set(tabId, surfaceOf(url));
    } else tabSurface.delete(tabId);
  }
  const activeByWindow = new Map();
  function gateAllTabs() {
    return Promise.all([
      chrome.tabs.query({ active: true }),
      chrome.tabs.query({ active: false, url: "https://*.facebook.com/*" })
    ]).then((tabs) => {
      activeByWindow.clear();
      for (const t of tabs.flat()) {
        if (typeof t.id !== "number") continue;
        if (t.active) activeByWindow.set(t.windowId, t.id);
        gateTab(t.id, t.url);
      }
    }).catch(() => {
    });
  }
  var surfacesReady = privacyConsent.ready.then(() => privacyConsent.enabled ? gateAllTabs() : void 0).catch(() => {
  });
  chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
    activeByWindow.set(windowId, tabId);
    void privacyConsent.ready.then(async () => {
      if (privacyConsent.enabled) gateTab(tabId, (await chrome.tabs.get(tabId)).url);
    }).catch(() => {});
  });
  chrome.tabs.onCreated.addListener(tab => {
    if (tab.active && tab.id != null) activeByWindow.set(tab.windowId, tab.id);
  });
  chrome.tabs.onAttached.addListener(() => { if (privacyConsent.enabled) void gateAllTabs(); });
  var tabLifecycle = createTabLifecycle(captureStorageReady);
  var handleBindingMessage = createBindingMessageHandler(tabLifecycle);
  var handleSettingsMessage = createSettingsMessageHandler();
  var downloadJobs = createDownloadJobs({
    read: async (key) => (await chrome.storage.session.get(key))[key],
    write: writeCaptureState,
    search: (query) => chrome.downloads.search(query),
    // A recovered download can outlive the worker that scheduled the idle close.
    releaseBlob: (blobUrl) => void chrome.runtime.sendMessage({ type: "MEDIADOWNLOADER_FB_REVOKE", blobUrl }).then(async status => {
      if (!status?.revoked) return;
      offscreenIsOurs = true;
      if (offscreenClosing) await offscreenClosing;
      closeOffscreenIfIdle();
    }).catch(() => {}),
    isDead: (tabId) => tabLifecycle.isDead(tabId),
    persistReceipt: async (tabId, receipt) => {
      if (tabLifecycle.isDead(tabId) || !await chrome.tabs.get(tabId).catch(() => null) || tabLifecycle.isDead(tabId)) return;
      // The file is already on disk. A full session store must not leave its job pending.
      await addSaved(tabId, { ...receipt, savedAt: Date.now() }).catch((error) => {
        diagError("Saved receipt write failed after a successful download", error, { tab: tabId });
      });
    },
    reportProgress: reportMuxProgress
  });
  function restoreDownloads(task) {
    void privacyConsent.ready.then(() => privacyConsent.enabled && task()).catch((error) => diagError("Download settlement recovery failed", error));
  }
  chrome.downloads.onChanged.addListener((delta) => {
    downloadObservers.get(delta.id)?.onChanged(delta);
    const state = delta.state?.current;
    if (state === "complete" || state === "interrupted") restoreDownloads(() => downloadJobs.onTerminal(delta.id, state, delta.error?.current));
  });
  chrome.downloads.onErased?.addListener((id) => {
    downloadObservers.get(id)?.onErased(id);
    restoreDownloads(() => downloadJobs.onTerminal(id, "erased", "The download was removed from browser history."));
  });
  restoreDownloads(downloadJobs.recover);
  var downloads = createDownloadHandler({ isDead: (tabId) => tabLifecycle.isDead(tabId), startJob: downloadJobs.start });
  var handlePlayingDownload = createPlayingDownloadHandler({
    isDead: (tabId) => tabLifecycle.isDead(tabId),
    isFacebookUrl: (url) => FB_URL.test(url ?? ""),
    startJob: downloadJobs.start
  });
  chrome.commands?.onCommand?.addListener?.(
    createShortcutHandler({
      // tabs.query rejects when there is no last-focused window — every window minimised, or the
      // shortcut arriving as the last one closes.
      activeTab: async () => {
        await privacyConsent.ready;
        return privacyConsent.enabled ? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []))[0] : void 0;
      },
      run: handlePlayingDownload,
      report: (tabId, message) => void chrome.tabs.sendMessage(tabId, message).catch(() => {
      }),
      onError: (error) => console.warn("[MediaDownloader] shortcut download failed", error)
    })
  );
  function chromeDocumentIdentity(raw) {
    return typeof raw === "string" && raw.length > 0 && raw.length <= 128 ? `chrome:${raw}` : void 0;
  }
  function contentDocumentIdentity(sender, token) {
    if (sender.frameId != null && sender.frameId !== 0) return void 0;
    if (sender.documentLifecycle != null && sender.documentLifecycle !== "active" && sender.documentLifecycle !== "prerender") {
      return void 0;
    }
    const browserIdentity = chromeDocumentIdentity(sender.documentId);
    if (browserIdentity != null) return browserIdentity;
    return typeof token === "string" && token.length >= 8 && token.length <= 128 ? `content:${token}` : void 0;
  }
  function isExpectedLifecycleStop(error) {
    return error instanceof ClosedTabError || error instanceof StaleDocumentError || error instanceof StaleTabEpochError;
  }
  var INVALID_SENDER = { ok: false, retryable: false, error: "Invalid or closed sender tab." };
  function lifecycleAck(err) {
    if (err instanceof StaleTabEpochError) return { ok: true };
    return {
      ok: false,
      retryable: err instanceof NavigationPendingError || !(err instanceof ClosedTabError || err instanceof StaleDocumentError),
      error: err instanceof Error ? err.message : String(err)
    };
  }
  var recentObserver = createRecentObserver(async (tabId, url, at, documentId) => {
    try {
      return await tabLifecycle.runIfLive(tabId, () => setRecent(tabId, url, at, Date.now()), documentId);
    } catch (err) {
      if (isExpectedLifecycleStop(err) || err instanceof NavigationPendingError) return false;
      throw err;
    }
  }, {
    isDead: (tabId) => tabLifecycle.isDead(tabId),
    onError: (err) => diagError("recent observation failed", err)
  });
  function bumpRecent(tabId, url, documentId) {
    void recentObserver.bump(tabId, url, documentId);
  }
  // MSE players (reels, stories, highlights) fetch DASH tracks by XHR, one request per
  // segment. Remember widened tracks already captured so each track is written once.
  var networkTracksSeen = new Set();
  var NETWORK_TRACKS_SEEN_MAX = 600;
  function firstNetworkTrack(tabId, url) {
    const key = `${tabId}|${url}`;
    if (networkTracksSeen.has(key)) return false;
    networkTracksSeen.add(key);
    if (networkTracksSeen.size > NETWORK_TRACKS_SEEN_MAX) networkTracksSeen.delete(networkTracksSeen.values().next().value);
    return true;
  }
  // Separate DASH video and audio tracks of one video share its vid/xpv key: join them so
  // a capture seen only on the network still downloads with sound. Paired synchronously in
  // memory: both tracks arrive together, before either reaches storage.
  var networkDashGroups = new Map();
  var NETWORK_DASH_GROUPS_MAX = 200;
  function forgetNetworkCaptureMemory(tabId) {
    const prefix = `${tabId}|`;
    for (const key of networkTracksSeen) if (key.startsWith(prefix)) networkTracksSeen.delete(key);
    for (const key of networkDashGroups.keys()) if (key.startsWith(prefix)) networkDashGroups.delete(key);
  }
  function pairNetworkDash(tabId, item) {
    if (!item.dash || item.kind !== "video" && item.kind !== "audio" || !isMp4RemuxUrl(item.url, item.kind)) return [item];
    const group = videoGroupKey(item);
    if (group === item.id) return [item];
    const key = `${tabId}|${group}`;
    const entry = networkDashGroups.get(key) ?? { audioUrl: void 0, videos: [] };
    networkDashGroups.delete(key);
    networkDashGroups.set(key, entry);
    if (networkDashGroups.size > NETWORK_DASH_GROUPS_MAX) networkDashGroups.delete(networkDashGroups.keys().next().value);
    if (item.kind === "audio") {
      entry.audioUrl = item.url;
      return [item, ...entry.videos.map((v) => ({ ...v, audioUrl: item.url }))];
    }
    if (entry.videos.length < 16 && !entry.videos.some((v) => v.id === item.id)) entry.videos.push(item);
    return [entry.audioUrl != null && item.audioUrl == null ? { ...item, audioUrl: entry.audioUrl } : item];
  }
  let surfacesLoaded = false;
  void surfacesReady.then(() => { surfacesLoaded = true; });
  function beforeRequest(details) {
    if (details.tabId < 0 || details.frameId !== 0 || !FB_URL.test(details.initiator ?? "")) return;
    if (!privacyConsent.enabled || !surfacesLoaded) {
      void privacyConsent.ready?.then(() => surfacesReady).then(() => {
        if (privacyConsent.enabled) beforeRequest(details);
      }).catch(() => {});
      return;
    }
    if (![...activeByWindow.values()].includes(details.tabId)) return;
    const url = details.url;
    const isDashSegment = DASH_BYTE_RANGE_RE.test(url);
    if (isDashSegment || /\.mp4(\?|$)/i.test(url)) {
      bumpRecent(details.tabId, url, chromeDocumentIdentity(details.documentId));
    }
    const capturable = details.type === "media" || details.type === "xmlhttprequest" && isDashSegment;
    if (capturable && !tabLifecycle.isDead(details.tabId)) {
      const item = classifyNetworkRequest(url, Date.now(), tabSurface.get(details.tabId) ?? "video");
      if (item) {
        void tabLifecycle.runIfLive(details.tabId, () => {
          if (details.type !== "media" && !firstNetworkTrack(details.tabId, item.url)) return;
          diagBump("captureNetwork");
          diagLog("net", { tab: details.tabId, audio: item.kind === "audio" });
          return addMedia(details.tabId, pairNetworkDash(details.tabId, item)).catch((error) => {
            networkTracksSeen.delete(`${details.tabId}|${item.url}`);
            throw error;
          });
        }, chromeDocumentIdentity(details.documentId)).catch((err) => {
          if (!isExpectedLifecycleStop(err) && !(err instanceof NavigationPendingError)) {
            diagError("network capture write failed", err, { tab: details.tabId });
          }
        });
      }
    }
  }
  // Media URLs need not have an extension. XHR only contributes range segments
  // or MP4 playback evidence. Match patterns include the query string.
  const cdn = "https://*.fbcdn.net/*";
  chrome.webRequest.onBeforeRequest.addListener(beforeRequest, { urls: [cdn], types: ["media"] });
  chrome.webRequest.onBeforeRequest.addListener(details => beforeRequest(details), {
    urls: [
      ...DASH_BYTE_RANGE_PARAMS.flatMap(param => [cdn + "?" + param + "=*", cdn + "&" + param + "=*"]),
      ...["mp4", "Mp4", "mP4", "MP4"].flatMap(ext => [cdn + "." + ext, cdn + "." + ext + "?*"])
    ],
    types: ["xmlhttprequest"]
  });
  function isViewerContinuation(url) {
    if (!FB_URL.test(url)) return false;
    try {
      return /^\/(?:reel\/|stories\/|watch(?:\/|$)|videos\/)/.test(new URL(url).pathname);
    } catch {
      return false;
    }
  }
  const facebookNavigation = { url: [
    { schemes: ["https"], hostEquals: "facebook.com" },
    { schemes: ["https"], hostSuffix: ".facebook.com" }
  ] };
  chrome.webNavigation.onBeforeNavigate.addListener(
    function beforeNavigate(details) {
      if (details.tabId < 0 || details.frameId !== 0) return;
      if (!privacyConsent.enabled) {
        void privacyConsent.ready?.then(() => {
          if (privacyConsent.enabled) beforeNavigate(details);
        }).catch(() => {});
        return;
      }
      if (tabLifecycle.isDead(details.tabId)) return;
      tabSurface.set(details.tabId, surfaceOf(details.url));
      recentObserver.reset(details.tabId);
      tabLifecycle.beginNavigation(details.tabId, !isViewerContinuation(details.url));
    }, facebookNavigation
  );
  chrome.webNavigation.onCommitted.addListener(function committedNavigation(details) {
    if (details.tabId < 0 || details.frameId !== 0) return;
    if (!privacyConsent.enabled) {
      void privacyConsent.ready?.then(() => {
        if (privacyConsent.enabled) committedNavigation(details);
      }).catch(() => {});
      return;
    }
    if (tabLifecycle.isDead(details.tabId)) return;
    // Chrome drops the badge of a tab when it navigates.
    badges.delete(details.tabId);
    gateTab(details.tabId, details.url);
    tabLifecycle.commitDocument(details.tabId, chromeDocumentIdentity(details.documentId));
    const continuation = isViewerContinuation(details.url);
    diagLog("navCommit", { tab: details.tabId, kept: continuation });
    void tabLifecycle.runIfLive(details.tabId, () => {
      const keepLibrary = capturePolicy.libraryScope === "page";
      const reset = continuation ? Promise.resolve() : clearTab(details.tabId, { keepLibrary });
      return Promise.all([reset, selectPage(details.tabId, details.url)]);
    }, chromeDocumentIdentity(details.documentId), { verifyTab: false, cancelOnNavigation: false }).catch(error => {
      if (!isExpectedLifecycleStop(error)) diagError("navigation reset failed", error, { tab: details.tabId });
    });
  }, facebookNavigation);
  chrome.webNavigation.onHistoryStateUpdated.addListener(details => {
    if (details.frameId !== 0 || !FB_URL.test(details.url)) return;
    void captureStorageReady.then(() => {
      if (!privacyConsent.enabled || tabLifecycle.isDead(details.tabId)) return;
      return selectPage(details.tabId, details.url);
    }).catch(logWriteError("page navigation"));
  }, facebookNavigation);
  chrome.webNavigation.onErrorOccurred.addListener(function failedNavigation(details) {
    if (details.tabId < 0 || details.frameId !== 0) return;
    if (!privacyConsent.enabled) {
      void privacyConsent.ready?.then(() => {
        if (privacyConsent.enabled) failedNavigation(details);
      }).catch(() => {});
      return;
    }
    if (!tabLifecycle.isDead(details.tabId)) tabLifecycle.abortNavigation(details.tabId);
  }, facebookNavigation);
  // The page only chooses IDs. Resolve URLs, tracks and filenames again from
  // the sender's own tab before starting any download.
  async function pageLibrary(tid, settings, viewport) {
    // Project only visible items from the tab library.
    // Filter photos before normalizing stored URLs or resolving video tracks.
    const ids = values => new Set(Array.isArray(values)
      ? values.filter(id => typeof id === 'string' && id.length <= MEDIA_ID_MAX_LEN) : []);
    const images = ids(viewport?.images);
    const videos = ids(viewport?.videos);
    const hasVideo = viewport?.hasVideo === true;
    // Only the active card may supply a fallback for a canvas or blob.
    // The numeric bucket in /stories/<owner>/ includes unrelated preloads.
    const storyId = viewport?.story ? storyDomIdFromMark(viewport.mark) : undefined;
    const onCard = item => storyId && item.storyIds?.includes(storyId);
    const needVideos = hasVideo || videos.size > 0;
    if (!needVideos && !storyId && (settings.videosOnly || !images.size)) return [];
    const include = item => item?.kind === 'video' ? needVideos || onCard(item)
      : item?.kind === 'image' && !(viewport?.story && hasVideo) && !settings.videosOnly && (images.has(item.id) || onCard(item));
    // Read the library and player evidence together so a slide change cannot mix snapshots.
    await captureStorageReady;
    if (!librariesLoaded) await maintainLibraries();
    const keys = [pageKey(tid)];
    if (needVideos) keys.push(bindKey(tid));
    if (hasVideo) keys.push(playingKey(tid), recentKey(tid));
    const snapshot = await chrome.storage.session.get(keys);
    const items = mediaFromMemory(tid, snapshot[pageKey(tid)], include);
    const ref = snapshot[playingKey(tid)];
    const bind = needVideos ? parseBindRecord(snapshot[bindKey(tid)]).state : null;
    const tracks = snapshot[recentKey(tid)];
    const recent = Array.isArray(tracks?.tracks) ? tracks : null;
    // A blob player needs the GraphQL/stream association. Never use a pin
    // belonging to a video that has already scrolled out of view.
    const currentPlayer = ref?.hasVideo && (ref.mark && typeof viewport.mark === 'string' &&
      ref.mark === boundPlayingMark(viewport.mark) || ref.vid && ref.vid === viewport.vid);
    const currentVideo = currentPlayer ? playingVideoGroup(tid, items, ref, recent, Date.now(), bind) : undefined;
    const groups = new Map();
    for (const item of items) {
      if (!isDownloadable(item) || !['image', 'video'].includes(item.kind)) continue;
      if (item.kind === 'image' && settings.videosOnly) continue;
      const key = item.kind === 'video' ? videoCardId(videoGroupKey(item)) : itemCardId(item.id);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    const covers = new Map(bind?.groupCover ?? []);
    const cards = [];
    for (const [key, group] of groups) {
      const item = group[0];
      const video = item.kind === 'video';
      let now = !hasVideo && item.id === viewport.current;
      if (video) {
        const groupKey = videoGroupKey(item);
        const matches = id => videos.has(id) && id === viewport.current;
        const cover = covers.get(groupKey);
        const coverId = cover && mediaId(cover);
        const direct = group.some(i => matches(i.id) || (i.thumbUrl && matches(mediaId(i.thumbUrl))));
        now = (hasVideo && (groupKey === currentVideo || direct || matches(coverId))) ||
          Boolean(storyId && group.some(onCard));
        if (!now && !videos.has(coverId) && !group.some(i => videos.has(i.id) ||
            (i.thumbUrl && videos.has(mediaId(i.thumbUrl))))) continue;
        if (belowMinResolution(group, settings.minResolution)) continue;
      }
      const info = video ? videoOptions(group, {
        stripAudio: settings.directDownload || !hasOffscreen(), groupCover: id => covers.get(id)
      }) : { options: group, thumbUrl: item.url };
      if (!info.options.length) continue;
      cards.push({
        key, kind: item.kind, at: item.addedAt, source: item.source,
        now,
        thumb: info.thumbUrl && isFbcdn(info.thumbUrl) ? info.thumbUrl : '',
        durationSec: info.durationSec, options: info.options,
        preferred: defaultTarget(info.options, settings.defaultQuality).id
      });
    }
    if (viewport?.story && cards.length) {
      // Prefer the actual video over its cover and a full photo over its thumbnail.
      const video = cards.find(card => card.kind === 'video' && card.options.some(item => item.id === viewport.current)) ??
        cards.find(card => card.kind === 'video' && card.now);
      const best = video ?? cards.reduce((a, b) => {
        const delta = imagePixelArea(b.options[0]) - imagePixelArea(a.options[0]);
        return delta > 0 || (!delta && b.now) ? b : a;
      });
      return [{ ...best, now: true }];
    }
    return cards.sort((a,b) => Number(b.now) - Number(a.now) ||
      (settings.listOrder === 'oldest' ? a.at - b.at : b.at - a.at));
  }

  async function savePageZip(tid, files, settings) {
    const stop = startKeepalive();
    activeArchives++;
    let blobUrl;
    try {
      cancelPendingOffscreenIdleClose?.();
      await ensureOffscreen();
      const result = await chrome.runtime.sendMessage({
        type: 'MEDIADOWNLOADER_BUILD_ZIP',
        entries: files.map(({ item, filename }) => ({
          url: item.url, audio: item.audioUrl, name: filename.split('/').pop()
        }))
      });
      if (!result?.blobUrl) throw new Error(result?.error || 'Could not prepare the ZIP.');
      blobUrl = result.blobUrl;
      const folder = settings.subfolder ? 'MediaDownloader/' : '';
      await downloadDirect(blobUrl, folder + 'Facebook-' + Date.now() + '.zip', settings.defaultQuality === 'ask');
      for (const file of files) await downloads.persistCompletedDownload(tid, file.receipt);
      return { ok: true };
    } finally {
      if (blobUrl) await chrome.runtime.sendMessage({ type: 'MEDIADOWNLOADER_FB_REVOKE', blobUrl }).catch(() => {});
      activeArchives--;
      closeOffscreenIfIdle();
      stop();
    }
  }

  function isFacebookPage(sender) {
    const tid = sender.tab?.id;
    return Number.isInteger(tid) && sender.frameId === 0 && sender.id === chrome.runtime.id &&
      FB_URL.test(sender.url ?? '') && FB_URL.test(sender.tab.url ?? '') && !tabLifecycle.isDead(tid);
  }
  async function facebookPageRequest(msg, sender) {
    if (!isFacebookPage(sender)) throw new Error('Invalid request.');
    const tid = sender.tab.id;
    if (msg.type === 'MEDIADOWNLOADER_FB_PAGE_SETTINGS') {
      const allowed = ['pageMode', 'pageSide', 'defaultQuality', 'directDownload', 'subfolder', 'filenameTemplate'];
      const patch = sanitizeSettingsPatch(msg.patch);
      if (!patch || Object.keys(patch).some(key => !allowed.includes(key))) throw new Error('Invalid settings.');
      await settingsPatchWriter(patch);
      return { ok: true };
    }
    const settings = await loadSettings();
    if (!settings.inPageButton) throw new Error('Enable the Facebook controls.');
    const cards = await pageLibrary(tid, settings, msg.viewport);
    if (msg.type === 'MEDIADOWNLOADER_FB_PAGE_LIST') {
      return { ok: true, cards: cards.map(({options, ...card}) => ({
        ...card, options: options.map(i => ({ id: i.id, label: resolutionOf(i).label }))
      })) };
    }
    if (!Array.isArray(msg.ids) || !msg.ids.length) throw new Error('Select at least one file.');
    const byId = new Map();
    for (const card of cards) for (const item of card.options) byId.set(item.id, { item, card });
    const files = [...new Set(msg.ids)].map(id => {
      const pair = byId.get(id);
      if (!pair) throw new Error('The post changed. Refresh the list.');
      const { item, card } = pair;
      const receipt = savedEntryForItem(card.key, item, { thumbUrl: card.thumb, durationSec: card.durationSec });
      return { item, receipt, filename: downloadFilename(item, settings) };
    });
    if (msg.zip === true) return savePageZip(tid, files, settings);
    if (files.length !== 1) throw new Error('Invalid selection.');
    const { item, receipt, filename } = files[0];
    const saveAs = settings.defaultQuality === 'ask';
    const job = await downloadJobs.start(tid, tid, receipt, undefined, () => {});
    try {
      let saved = true;
      if (item.audioUrl) saved = await downloadDash({ tabId: tid, receiptId: receipt.id,
        videoUrl: item.url, audioUrl: item.audioUrl, filename, saveAs, job });
      else await downloadDirect(item.url, filename, saveAs, job);
      await job.finish({ ok: true, deduped: !saved });
      return { ok: true };
    } catch (error) {
      await job.finish({ ok: false, error: error.message });
      throw error;
    }
  }
  function handleConsentedMessage(msg, sender, sendResponse) {
    if (['MEDIADOWNLOADER_FB_PAGE_LIST', 'MEDIADOWNLOADER_FB_PAGE_SAVE'].includes(msg?.type)) {
      facebookPageRequest(msg, sender).then(sendResponse, error => sendResponse({ ok: false, error: error.message }));
      return true;
    }
    if (msg?.type === globalThis.mdMessages.FB_RESOURCES && authorizedSettingsSender(sender, chrome.runtime)) {
      captureStorageReady.then(resourceUsage).then(sendResponse, () => sendResponse(null));
      return true;
    }
    if (msg?.type === "MEDIADOWNLOADER_FB_DOWNLOAD_JOB_STATUS") {
      const panel = authorizedSettingsSender(sender, chrome.runtime);
      const owner = panel ? null : sender.tab?.id;
      if (!panel && (!Number.isInteger(owner) || !FB_URL.test(sender.tab?.url ?? ""))) {
        sendResponse({ ok: false, error: "Unauthorized request." });
      } else {
        downloadJobs.status(msg.jobId, owner).then(sendResponse, (error) => sendResponse({ ok: false, error: String(error?.message ?? error) }));
      }
      return true;
    }
    if (handleBindingMessage(msg, sender, sendResponse)) return true;
    if (handleSettingsMessage(msg, sender, sendResponse)) return true;
    if (handlePlayingDownload(msg, sender, sendResponse)) return true;
    if (downloads.handle(msg, sender, sendResponse)) return true;
    const tabId = sender.tab?.id;
    const m = msg;
    if (m?.type === "FACEBOOK_THEME") {
      const documentId = contentDocumentIdentity(sender, m.documentToken);
      const signal = facebookThemeRefAtReceipt(m, Date.now());
      if (typeof tabId !== "number" || tabLifecycle.isDead(tabId) || documentId == null || signal == null) {
        sendResponse(INVALID_SENDER);
        return true;
      }
      tabLifecycle.runIfLive(tabId, () => setFacebookTheme(tabId, signal), documentId).then(
        (stored) => sendResponse(
          stored ? { ok: true } : { ok: false, retryable: true, error: "Facebook theme storage failed." }
        ),
        (err) => sendResponse(lifecycleAck(err))
      );
      return true;
    }
    if (m?.type === "MEDIA_FOUND") {
      const documentId = contentDocumentIdentity(sender, m.documentToken);
      if (typeof tabId !== "number" || tabLifecycle.isDead(tabId) || documentId == null || !Array.isArray(m.items)) {
        sendResponse(INVALID_SENDER);
        return true;
      }
      tabLifecycle.runIfLive(tabId, () => addMedia(tabId, sanitizeIncomingItems(m.items, MAX_MEDIA_BATCH_BYTES)), documentId).then(
        () => sendResponse({ ok: true }),
        (err) => sendResponse(lifecycleAck(err))
      );
      return true;
    }
    if (m?.type === "NOW_PLAYING") {
      const documentId = contentDocumentIdentity(sender, m.documentToken);
      if (typeof tabId !== "number" || tabLifecycle.isDead(tabId) || documentId == null) {
        sendResponse(INVALID_SENDER);
        return true;
      }
      tabLifecycle.runIfLive(tabId, () => persistNowPlayingMessage(tabId, m, Date.now()), documentId).then(
        (ack) => sendResponse(ack),
        (err) => sendResponse(lifecycleAck(err))
      );
      return true;
    }
    if (m?.type === "DIAG_REPORT") {
      const documentId = contentDocumentIdentity(sender, m.documentToken);
      if (typeof tabId === "number" && documentId != null && tabLifecycle.acceptDocument(tabId, documentId)) {
        diagObserver.report(tabId, m.counters, m.events);
      }
      return void 0;
    }
    if (m?.type === "MEDIADOWNLOADER_FB_PIN_PLAYING_MEDIA") {
      if (sender.tab && !authorizedSettingsSender(sender, chrome.runtime)) {
        sendResponse({ ok: false, error: "Unauthorized request." });
        return true;
      }
      if (!Number.isInteger(m.tabId) || m.tabId < 0 || tabLifecycle.isDead(m.tabId) || typeof m.identity !== "string" || !Array.isArray(m.groups) || typeof m.playingAt !== "number" || !Number.isFinite(m.playingAt)) {
        sendResponse({ ok: false, error: "Invalid playing pin." });
        return true;
      }
      const receivedAt = Date.now();
      tabLifecycle.runIfLive(m.tabId, () => setPlayingMediaPin(m.tabId, m.identity, m.groups, m.playingAt, receivedAt)).then(
        (ok) => sendResponse({ ok, error: ok ? void 0 : "Playing pin storage failed." }),
        (err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
      );
      return true;
    }
    if (m?.type === globalThis.mdMessages.FB_CLEAR_TAB) {
      if (sender.tab && !authorizedSettingsSender(sender, chrome.runtime)) {
        sendResponse({ ok: false, error: "Unauthorized request." });
        return true;
      }
      const wanted = msg.tabId;
      if (typeof wanted !== "number") {
        sendResponse({ ok: false, error: "Invalid clear request." });
        return true;
      }
      recentObserver.reset(wanted);
      tabLifecycle.invalidate(wanted, false);
      tabLifecycle.runIfLive(wanted, () => clearTab(wanted, { preserveFacebookTheme: true })).then(
        () => {
          sendResponse({ ok: true });
        },
        (e) => sendResponse({ ok: false, error: String(e?.message ?? e) })
      );
      return true;
    }
    return void 0;
  }
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    const capture = ["FACEBOOK_THEME", "MEDIA_FOUND", "NOW_PLAYING", "DIAG_REPORT"].includes(msg?.type);
    if (!/^MEDIADOWNLOADER_FB_/.test(msg?.type) && !capture) return;
    if (msg.type === globalThis.mdMessages.FB_FLUSH_LOGS) {
      if (sender.id !== chrome.runtime.id || sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL("panel/logs.html")) return;
      privacyConsent.ready.then(() => privacyConsent.enabled ? diagObserver.flush() : undefined)
        .then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
      return true;
    }
    if (capture && !isFacebookPage(sender)) {
      sendResponse(INVALID_SENDER);
      return;
    }
    if (msg.type === "MEDIADOWNLOADER_FB_PAGE_SETTINGS") {
      facebookPageRequest(msg, sender).then(sendResponse, error => sendResponse({ ok: false, error: error.message }));
      return true;
    }
    if (msg?.type === "MEDIADOWNLOADER_FB_CONSENT_STATUS" || msg?.type === "MEDIADOWNLOADER_FB_CONSENT_ACCEPT") {
      if (!authorizedSettingsSender(sender, chrome.runtime) && !isFacebookPage(sender)) {
        sendResponse({ enabled: false, error: "connection" });
        return true;
      }
      const accepting = msg.type === "MEDIADOWNLOADER_FB_CONSENT_ACCEPT";
      void (accepting ? privacyConsent.accept() : privacyConsent.settled).then(async () => {
        if (accepting && privacyConsent.enabled) {
          // Finish the sweep before the UI asks the newly enabled tabs for media.
          await captureStorageReady;
          await Promise.all([gateAllTabs(), prepareCaptureStorage().then(loadSettings)
            .then(configureCaptures).catch(logWriteError("capture setup"))]);
          await recoverConsentedContent().catch(error => diagError("content recovery failed", error));
        }
        sendResponse(privacyConsent.status());
      }, error => {
        console.warn("[MediaDownloader] Facebook activation", error);
        sendResponse(privacyConsent.status());
      });
      return true;
    }
    if (privacyConsent.enabled) return handleConsentedMessage(msg, sender, sendResponse);
    void privacyConsent.ready.then(() => {
      if (!privacyConsent.enabled) {
        sendResponse({ ok: false, retryable: false, error: "Activate detection in MediaDownloader before continuing." });
      } else if (handleConsentedMessage(msg, sender, sendResponse) !== true) sendResponse();
    }).catch(() => sendResponse({ ok: false, retryable: false, error: "Detection is unavailable." }));
    return true;
  });
  var badgeColorReady = chrome.action.setBadgeBackgroundColor({ color: "#1877F2" }).catch((err) => {
    console.error("[MediaDownloader] setBadgeBackgroundColor failed", err);
  });
  const badges = new Map();
  async function setBadge(tabId, n) {
    if (badges.get(tabId) === n) return;
    badges.set(tabId, n);
    await badgeColorReady;
    const text = n > 99 ? "99+" : n > 0 ? String(n) : "";
    const title = n ? "MediaDownloader · " + chrome.i18n.getMessage(n === 1 ? "facebookItem" : "facebookItems", String(n))
                    : chrome.i18n.getMessage("openExtension");
    await Promise.all([
      chrome.action.setBadgeText({ tabId, text }),
      chrome.action.setTitle({ tabId, title })
    ]);
  }
  chrome.tabs.onRemoved.addListener((tabId, info) => {
    if (activeByWindow.get(info.windowId) === tabId) activeByWindow.delete(info.windowId);
    forgetTab(tabId);
  });
  // A discarded or prerendered tab can come back under another ID.
  chrome.tabs.onReplaced.addListener((added, removed) => {
    for (const [windowId, tabId] of activeByWindow) if (tabId === removed) activeByWindow.set(windowId, added);
    forgetTab(removed);
  });
  function forgetTab(tabId) {
    // A removal event may be the event that wakes this worker. Block writes
    // immediately, then wait for the stored consent decision before cleanup.
    badges.delete(tabId);
    const tracked = tabLifecycle.tracked(tabId);
    tabLifecycle.markDead(tabId);
    downloadJobs.cancelTab(tabId);
    void captureStorageReady.then(async () => {
      if (!privacyConsent.enabled) return;
      const owned = sessionTabs.delete(tabId);
      const restored = restoredTabs.delete(tabId);
      if (!tracked && !owned && !restored && !libraryRows.has(tabId) && !tabSurface.has(tabId)) return;
      diagObserver.removeTab(tabId);
      recentObserver.dispose(tabId);
      tabSurface.delete(tabId);
      await purgeTab(tabId);
    }).catch((error) => {
      if (!isExpectedLifecycleStop(error)) diagError("tab purge failed", error, { tab: tabId });
    });
  }
  // A filtered webNavigation listener cannot see a departure from Facebook.
  // tabs.onUpdated supplies the committed URL (possibly hidden without host access).
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (!changeInfo.url && changeInfo.status !== "complete") return;
    const url = changeInfo.url ?? tab.url;
    void captureStorageReady.then(() => {
      if (!privacyConsent.enabled || tabLifecycle.isDead(tabId)) return;
      if (FB_URL.test(url ?? "")) return gateTab(tabId, url);
      const restored = restoredTabs.delete(tabId);
      if (tabSurface.delete(tabId) || restored || libraryRows.has(tabId) || tabLifecycle.tracked(tabId)) {
        recentObserver.reset(tabId);
        tabLifecycle.abortNavigation(tabId);
        tabLifecycle.invalidate(tabId, true);
        void tabLifecycle.runIfLive(tabId, () => clearTab(tabId), undefined, { verifyTab: false }).catch((error) => {
          if (!isExpectedLifecycleStop(error)) diagError("off-site clear failed", error, { tab: tabId });
        });
      }
    }).catch(() => {
    });
  });
})();
