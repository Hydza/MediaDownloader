const NUMERIC_MEDIA_ID_SOURCE = "\\d{5,20}";

const NUMERIC_MEDIA_ID_RE = new RegExp(`^${NUMERIC_MEDIA_ID_SOURCE}$`);

export function isNumericMediaId(value) {
  return typeof value === "string" && NUMERIC_MEDIA_ID_RE.test(value);
}

const STORY_DOM_ID = /^Uz[A-Za-z0-9_-]{10,252}={0,2}$/;

const DECODED_STORY_DOM_ID_PREFIXES = ["S:_ISC:", "S3:"];

function isDecodedStoryDomId(decoded) {
  for (const prefix of DECODED_STORY_DOM_ID_PREFIXES) {
    if (decoded.startsWith(prefix) && isNumericMediaId(decoded.slice(prefix.length))) return true;
  }
  return false;
}

function isStoryDomId(value) {
  if (typeof value !== "string" || !STORY_DOM_ID.test(value)) return false;
  const decoded = decodeStoryDomId(value);
  return decoded != null && isDecodedStoryDomId(decoded);
}

function decodeStoryDomId(value) {
  try {
    let encoded = value.replace(/-/g, "+").replace(/_/g, "/");
    while (encoded.length % 4 !== 0) encoded += "=";
    return atob(encoded);
  } catch {
    return null;
  }
}

export function storyDomIdFromMark(mark) {
  const story = durableStoryMarkPortion(mark);
  if (story == null) return void 0;
  const slash = story.lastIndexOf("/");
  if (slash < 0) return void 0;
  const domId = story.slice(slash + 1);
  return isStoryDomId(domId) ? domId : void 0;
}

export function durableStoryMarkPortion(mark) {
  if (typeof mark !== "string" || !mark.startsWith("u:")) return void 0;
  const separator = mark.indexOf("#");
  const story = separator >= 0 ? mark.slice(0, separator) : mark;
  const match = story.match(/^u:([^/#]+)\/([^/#]+)$/);
  if (match == null || !isStoryDomId(match[2])) return void 0;
  return story;
}

export function durableStoryCardKey(mark) {
  const domId = storyDomIdFromMark(mark);
  return domId != null ? `u:${domId}` : void 0;
}

export function isProvisionalStoryMark(mark) {
  return mark?.startsWith("p:") === true;
}

export function isFbcdn(url) {
  if (!/fbcdn\.net/i.test(url)) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return h === "fbcdn.net" || h.endsWith(".fbcdn.net");
  } catch {
    return false;
  }
}

export function isStaticFbAsset(url) {
  try {
    const u = new URL(url);
    return u.pathname.startsWith("/rsrc.php/") || u.hostname.startsWith("static.");
  } catch {
    return false;
  }
}

export const DASH_BYTE_RANGE_PARAMS = ["bytestart", "byteend"];

export function widenDashUrl(url) {
  try {
    const u = new URL(url);
    const wasSegment = DASH_BYTE_RANGE_PARAMS.some((param) => u.searchParams.has(param));
    for (const param of DASH_BYTE_RANGE_PARAMS) u.searchParams.delete(param);
    return wasSegment ? u.toString() : url;
  } catch {
    return url;
  }
}

const IMAGE_EXTENSIONS = "avif|gif|jpe?g|png|webp";

const AUDIO_EXTENSIONS = "aac|m4a|mp3|ogg|opus|wav";

const VIDEO_EXTENSIONS = "m4v|mov|mp4|webm";

const IMAGE_EXTENSION_RE = new RegExp(`\\.(?:${IMAGE_EXTENSIONS})$`, "i");

const AUDIO_EXTENSION_RE = new RegExp(`\\.(?:${AUDIO_EXTENSIONS})$`, "i");

const VIDEO_EXTENSION_RE = new RegExp(`\\.(?:${VIDEO_EXTENSIONS})$`, "i");

const KNOWN_MEDIA_EXTENSION_RE = new RegExp(
  `\\.(?:${IMAGE_EXTENSIONS}|${AUDIO_EXTENSIONS}|${VIDEO_EXTENSIONS})$`,
  "i"
);

const AUDIO_ENCODE_TAG_RE = /(?:^|[._-])audio(?:$|[._-])/i;

function mediaKindFromUrl(url, hint) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.toLowerCase();
    if (IMAGE_EXTENSION_RE.test(path) || /\/safe_image\.php$/i.test(path)) return "image";
    if (AUDIO_EXTENSION_RE.test(path)) return "audio";
    const mime = parsed.searchParams.get("mime") ?? parsed.searchParams.get("mime_type");
    const mimeKind = mime?.toLowerCase().startsWith("image/") ? "image" : mime?.toLowerCase().startsWith("audio/") ? "audio" : mime?.toLowerCase().startsWith("video/") ? "video" : void 0;
    let efgKind;
    const encodedEfg = decodeEfg(url);
    if (encodedEfg != null) {
      try {
        const efg = JSON.parse(encodedEfg);
        const efgMime = typeof efg.mime === "string" ? efg.mime : typeof efg.mime_type === "string" ? efg.mime_type : void 0;
        if (efgMime?.toLowerCase().startsWith("image/")) efgKind = "image";
        else if (efgMime?.toLowerCase().startsWith("audio/")) efgKind = "audio";
        else if (efgMime?.toLowerCase().startsWith("video/")) efgKind = "video";
        if (efg.is_audio === true || efg.is_audio === 1 || efg.is_audio === "true" || efg.is_audio === "1") {
          efgKind = "audio";
        } else if (typeof efg.vencode_tag === "string" && AUDIO_ENCODE_TAG_RE.test(efg.vencode_tag)) {
          efgKind = "audio";
        }
      } catch {
      }
    }
    if (VIDEO_EXTENSION_RE.test(path)) {
      return hint === "audio" || mimeKind === "audio" || efgKind === "audio" ? "audio" : "video";
    }
    return mimeKind ?? efgKind;
  } catch {
    return void 0;
  }
}

const DEFAULT_EXTENSION = { image: "jpg", audio: "m4a", video: "mp4" };

const KIND_EXTENSION_RE = {
  image: IMAGE_EXTENSION_RE,
  audio: AUDIO_EXTENSION_RE,
  video: VIDEO_EXTENSION_RE
};

export function fileExtensionFor(item) {
  try {
    const path = new URL(item.url).pathname.toLowerCase();
    if (KIND_EXTENSION_RE[item.kind].test(path)) {
      const ext = /\.([a-z0-9]+)$/.exec(path)?.[1];
      if (ext != null) return ext;
    }
  } catch {
  }
  return DEFAULT_EXTENSION[item.kind];
}

export function identityHash(value) {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let index = 0; index < value.length; index++) {
    hash ^= BigInt(value.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * prime);
  }
  return hash.toString(16).padStart(16, "0");
}

const REPRESENTATION_FIELDS = [
  "audio_bitrate",
  "bitrate",
  "codec",
  "codecs",
  "height",
  "is_audio",
  "mime",
  "mime_type",
  "quality",
  "quality_label",
  "stream_type",
  "tag",
  "vencode_tag",
  "width"
];

function representationValue(value) {
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.length > 0 && value.length <= 128 ? value : void 0;
}

function genericRepresentationKey(url, parsed) {
  const fields = [];
  for (const key of REPRESENTATION_FIELDS) {
    const value = parsed.searchParams.get(key);
    if (value != null && value !== "") fields.push([`q:${key}`, value]);
  }
  const encodedEfg = decodeEfg(url);
  if (encodedEfg != null) {
    try {
      const efg = JSON.parse(encodedEfg);
      for (const key of REPRESENTATION_FIELDS) {
        const value = representationValue(efg[key]);
        if (value != null) fields.push([`e:${key}`, value]);
      }
    } catch {
    }
  }
  if (fields.length === 0) return void 0;
  fields.sort(([leftKey, leftValue], [rightKey, rightValue]) => leftKey.localeCompare(rightKey) || leftValue.localeCompare(rightValue));
  return identityHash(JSON.stringify(fields));
}

export const MEDIA_ID_MAX_LEN = 256;

function boundMediaId(candidate) {
  return candidate.length <= MEDIA_ID_MAX_LEN ? candidate : `asset:q=${identityHash(candidate)}`;
}

function genericEndpointId(url, parsed, path) {
  const asset = fbAssetKeys(url)[0];
  if (asset != null) {
    const representation = genericRepresentationKey(url, parsed);
    return `asset:${path}?${asset}${representation == null ? "" : `&rep=${representation}`}`;
  }
  const nestedUrl = parsed.searchParams.get("url");
  if (nestedUrl != null && nestedUrl !== "") {
    let resourceIdentity = nestedUrl;
    if (isFbcdn(nestedUrl)) {
      resourceIdentity = mediaIdCandidate(nestedUrl);
    }
    return `asset:${path}?resource=${identityHash(resourceIdentity)}`;
  }
  const query = new URLSearchParams(parsed.search);
  query.sort();
  const serialized = query.toString();
  return `asset:${path}${serialized === "" ? "" : `?${serialized}`}`;
}

function mediaIdCandidate(url) {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/o\d+\/(?=v\/)/, "/");
    const tag = u.searchParams.get("tag");
    const simpleVideo = path.match(/^\/v\/t42\/([^/]+)\.mp4$/);
    if (simpleVideo) return `video-${simpleVideo[1]}${tag == null ? "" : `?tag=${encodeURIComponent(tag)}`}`;
    if (!path.startsWith("/v/") && !KNOWN_MEDIA_EXTENSION_RE.test(path)) {
      return genericEndpointId(url, u, path);
    }
    return `asset:${path}${tag == null ? "" : `?tag=${encodeURIComponent(tag)}`}`;
  } catch {
    return `invalid:${url}`;
  }
}

export function mediaId(url) {
  return boundMediaId(mediaIdCandidate(url));
}

function historicalMediaIds(url) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/^\/o\d+\/(?=v\/)/, "/");
    const pathOnly = `asset:${path}`;
    const current = mediaId(url);
    if (!current.startsWith("asset:")) return [];
    return pathOnly === current ? [] : [pathOnly];
  } catch {
    return [];
  }
}

function canonicalizeHistoricalMediaId(id) {
  if (!id.startsWith("asset:/")) return void 0;
  const resource = id.slice("asset:".length);
  try {
    return mediaId(`https://identity.invalid.fbcdn.net${resource}`);
  } catch {
    return void 0;
  }
}

export function legacyMediaId(url) {
  try {
    const pathname = new URL(url).pathname;
    const numeric = pathname.match(/(\d{8,})/);
    return boundMediaId(numeric ? `fb:${numeric[1]}` : `path:${pathname}`);
  } catch {
    return void 0;
  }
}

// Each id parses the URL several times, and every refresh asks again for the same rows.
const derivedIds = new WeakMap();

function idsOf(item) {
  let ids = derivedIds.get(item);
  if (ids?.url !== item.url) {
    ids = { url: item.url, current: mediaId(item.url), legacy: legacyMediaId(item.url), historical: historicalMediaIds(item.url) };
    derivedIds.set(item, ids);
  }
  return ids;
}

export function historicalAliasOwners(items) {
  const owners = new Map();
  for (const item of items) {
    for (const alias of idsOf(item).historical) {
      const owned = owners.get(alias) ?? new Set();
      owned.add(item.id);
      owners.set(alias, owned);
    }
  }
  return owners;
}

export function activeMediaIds(ids) {
  const active = new Set(ids ?? []);
  for (const id of [...active]) {
    const canonical = canonicalizeHistoricalMediaId(id);
    if (canonical != null) active.add(canonical);
  }
  return active;
}

export function matchesActiveMediaId(item, active, owners) {
  if (active.size === 0) return false;
  if (active.has(item.id)) return true;
  const { current, legacy, historical } = idsOf(item);
  if (active.has(current)) return true;
  if (legacy != null && active.has(legacy)) return true;
  return historical.some((alias) => active.has(alias) && owners.get(alias)?.size === 1);
}

export function trackKey(url) {
  try {
    const u = new URL(url);
    const seg = u.pathname.split("/").filter(Boolean).pop();
    return seg ?? u.pathname;
  } catch {
    return url;
  }
}

let lastEfgUrl;

let lastEfgValue = null;

function decodeEfg(url) {
  if (url === lastEfgUrl) return lastEfgValue;
  lastEfgUrl = url;
  lastEfgValue = decodeEfgUncached(url);
  return lastEfgValue;
}

function decodeEfgUncached(url) {
  const m = url.match(/[?&]efg=([^&]+)/);
  if (!m) return null;
  try {
    let b64 = decodeURIComponent(m[1]).replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4 !== 0) b64 += "=";
    return atob(b64);
  } catch {
    return null;
  }
}

export function isMp4RemuxUrl(url, kind) {
  try {
    const parsed = new URL(url);
    if (/\.(?:webm|ogg|ogv|oga|opus|mkv|mp3|aac|wav|ts)$/i.test(parsed.pathname)) return false;
    let metadata;
    try {
      metadata = JSON.parse(decodeEfg(url) ?? "null");
    } catch {
    }
    const types = [parsed.searchParams.get("mime"), parsed.searchParams.get("mime_type"), metadata?.mime, metadata?.mime_type]
      .filter((value) => typeof value === "string")
      .map((value) => value.toLowerCase().split(";", 1)[0].trim());
    const mp4Types = [kind + "/mp4", "application/mp4", "video/quicktime", "audio/x-m4a", "video/x-m4v"];
    if (types.some((value) => /^(?:video|audio)\//.test(value) && !mp4Types.includes(value))) return false;
    const tag = typeof metadata?.vencode_tag === "string" ? metadata.vencode_tag : "";
    if (/webm|(?:^|[._-])vorbis(?:$|[._-])/i.test(tag)) return false;
    const explicitMp4 = types.some((value) => mp4Types.includes(value));
    if (!explicitMp4 && /(?:^|[._-])opus(?:$|[._-])/i.test(tag)) return false;
    return explicitMp4 || /\.(?:mp4|m4a|m4v|mov)$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function fbAssetKeys(url) {
  const json = decodeEfg(url);
  if (json == null) return [];
  const keys = [];
  const xpv = json.match(/"xpv_asset_id":\s*"?(\d+)/);
  if (xpv) keys.push(`xpv:${xpv[1]}`);
  const vid = json.match(/"video_id":\s*"?(\d+)/);
  if (vid) keys.push(`vid:${vid[1]}`);
  return keys;
}

export function resolutionOf(item) {
  const tag = item.url.match(/[?&]tag=[^&]*?(\d{3,4})p/i);
  if (tag) return { label: `${tag[1]}p`, rank: Number(tag[1]) };
  const short = item.width != null && item.width > 0 && item.height != null && item.height > 0 ? Math.min(item.width, item.height) : item.height;
  if (short != null && short > 0) return { label: `${short}p`, rank: short };
  const json = decodeEfg(item.url);
  if (json != null) {
    const vt = json.match(/"vencode_tag":"[^"]*?[._](\d{3,4})(?:p(?=["._])|\.)/);
    if (vt) return { label: `${vt[1]}p`, rank: Number(vt[1]) };
  }
  return { label: "Video", rank: 0 };
}

export function videoGroupKey(item) {
  return fbAssetKeys(item.url)[0] ?? item.id;
}

export function makeItem(url, kind, source, origin, now, dash = false) {
  return { id: mediaId(url), url, kind: mediaKindFromUrl(url, kind) ?? kind, source, origin, dash, addedAt: now };
}

export const MEDIA_KINDS = new Set(["video", "image", "audio"]);

export const MEDIA_SOURCES = new Set(["reel", "story", "highlight", "video", "page"]);

const ORIGINS = new Set(["network", "graphql", "dom"]);

export const MAX_MEDIA_URL_LEN = 8192;

const MAX_TRACK_IDS = 64;

export const MAX_MEDIA_ITEM_BYTES = 64 * 1024;

const MAX_STORY_IDS = 8;

const MAX_MEDIA_DIMENSION = 1e5;

const MAX_TIME = 864e13;

const MAX_CAPTURE_AGE_MS = 10 * 60 * 1e3;

const MAX_CAPTURE_FUTURE_SKEW_MS = 2 * 60 * 1e3;

function normalizeAddedAt(raw, now, allowHistorical) {
  const safeNow = Number.isFinite(now) && Math.abs(now) <= MAX_TIME ? now : Date.now();
  if (typeof raw !== "number" || !Number.isFinite(raw) || Math.abs(raw) > MAX_TIME) return safeNow;
  if (raw <= 0 || raw > safeNow + MAX_CAPTURE_FUTURE_SKEW_MS) return safeNow;
  if (!allowHistorical && raw < safeNow - MAX_CAPTURE_AGE_MS) return safeNow;
  return raw;
}

function normalizeMediaDimension(raw) {
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0 && raw <= MAX_MEDIA_DIMENSION ? raw : void 0;
}

export function imagePixelArea(item) {
  if (item.kind !== "image") return 0;
  const width = normalizeMediaDimension(item.width);
  const height = normalizeMediaDimension(item.height);
  return width != null && height != null ? width * height : 0;
}

const mediaItemWeightEncoder = new TextEncoder();

const mediaItemWeightCache = new WeakMap();

export function mediaItemWeight(value) {
  const cacheable = value != null && typeof value === "object";
  if (cacheable) {
    const cached = mediaItemWeightCache.get(value);
    if (cached !== void 0) return cached;
  }
  let weight;
  try {
    const serialized = JSON.stringify(value);
    weight = typeof serialized === "string" ? mediaItemWeightEncoder.encode(serialized).byteLength : Number.POSITIVE_INFINITY;
  } catch {
    weight = Number.POSITIVE_INFINITY;
  }
  if (cacheable) mediaItemWeightCache.set(value, weight);
  return weight;
}

function normalizeTrackIds(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const track of raw.slice(0, MAX_TRACK_IDS)) {
    if (typeof track === "string" && track.length <= 512) out.push(track);
  }
  return out;
}

export function normalizeStoryIds(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const value of raw.slice(0, MAX_STORY_IDS * 4)) {
    if (!isStoryDomId(value) || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
    if (out.length === MAX_STORY_IDS) break;
  }
  return out;
}

export function mergeStoryIds(older, newer) {
  const out = [];
  for (const id of [...normalizeStoryIds(older), ...normalizeStoryIds(newer)]) {
    const previous = out.indexOf(id);
    if (previous >= 0) out.splice(previous, 1);
    out.push(id);
  }
  if (out.length > MAX_STORY_IDS) out.splice(0, out.length - MAX_STORY_IDS);
  return out;
}

export function normalizeMediaCandidate(raw, now, allowHistorical) {
  if (!raw || typeof raw !== "object") return null;
  const it = raw;
  if (typeof it.url !== "string" || it.url.length > MAX_MEDIA_URL_LEN || !isFbcdn(it.url)) return null;
  if (isStaticFbAsset(it.url)) return null;
  if (typeof it.kind !== "string" || !MEDIA_KINDS.has(it.kind)) return null;
  if (typeof it.source !== "string" || !MEDIA_SOURCES.has(it.source)) return null;
  if (typeof it.origin !== "string" || !ORIGINS.has(it.origin)) return null;
  if (it.audioUrl !== void 0 && (typeof it.audioUrl !== "string" || it.audioUrl.length > MAX_MEDIA_URL_LEN || !isFbcdn(it.audioUrl))) {
    return null;
  }
  if (it.thumbUrl !== void 0 && (typeof it.thumbUrl !== "string" || it.thumbUrl.length > MAX_MEDIA_URL_LEN || !isFbcdn(it.thumbUrl))) {
    return null;
  }
  const clean = {
    id: mediaId(it.url),
    url: it.url,
    kind: mediaKindFromUrl(it.url, it.kind) ?? it.kind,
    source: it.source,
    origin: it.origin,
    addedAt: normalizeAddedAt(it.addedAt, now, allowHistorical)
  };
  if (typeof it.dash === "boolean") clean.dash = it.dash;
  if (typeof it.audioUrl === "string" && clean.kind === "video" && isMp4RemuxUrl(clean.url, "video") && isMp4RemuxUrl(it.audioUrl, "audio")) {
    clean.audioUrl = it.audioUrl;
    if (ORIGINS.has(it.audioOrigin)) clean.audioOrigin = it.audioOrigin;
    else if (!allowHistorical) clean.audioOrigin = it.origin;
  }
  if (typeof it.thumbUrl === "string") clean.thumbUrl = it.thumbUrl;
  const width = normalizeMediaDimension(it.width);
  const height = normalizeMediaDimension(it.height);
  if (width != null) clean.width = width;
  if (height != null) clean.height = height;
  if (typeof it.durationSec === "number" && Number.isFinite(it.durationSec)) clean.durationSec = it.durationSec;
  const trackIds = normalizeTrackIds(it.trackIds);
  if (trackIds.length > 0) clean.trackIds = trackIds;
  const storyIds = normalizeStoryIds(it.storyIds);
  if (storyIds.length > 0) clean.storyIds = storyIds;
  return clean;
}

export function normalizeMergeCandidate(raw, now, allowHistorical) {
  if (mediaItemWeight(raw) > MAX_MEDIA_ITEM_BYTES) return null;
  const it = normalizeMediaCandidate(raw, now, allowHistorical);
  return it != null && mediaItemWeight(it) <= MAX_MEDIA_ITEM_BYTES ? it : null;
}

export function isNewerSignedMediaUrl(previousUrl, incomingUrl) {
  if (previousUrl === incomingUrl || !isFbcdn(previousUrl) || !isFbcdn(incomingUrl)) return false;
  if (mediaId(previousUrl) !== mediaId(incomingUrl)) return false;
  try {
    const previous = new URL(previousUrl);
    const incoming = new URL(incomingUrl);
    if (previous.pathname !== incoming.pathname) return false;
    const before = previous.searchParams.get("oe");
    const after = incoming.searchParams.get("oe");
    if (!/^[0-9a-f]{1,12}$/i.test(before ?? "") || !/^[0-9a-f]{1,12}$/i.test(after ?? "")) return false;
    if (parseInt(after, 16) <= parseInt(before, 16)) return false;
    for (const key of ["oe", "oh", "_nc_ohc", "_nc_ht", "_nc_gid"]) {
      previous.searchParams.delete(key);
      incoming.searchParams.delete(key);
    }
    previous.searchParams.sort();
    incoming.searchParams.sort();
    return previous.searchParams.toString() === incoming.searchParams.toString();
  } catch {
    return false;
  }
}

const MAX_PLAYING_FUTURE_SKEW_MS = 1e3;

export function playingTimestampIsFutureEpoch(storedAt, receivedAt) {
  return Number.isFinite(storedAt) && Number.isFinite(receivedAt) && storedAt > receivedAt + MAX_PLAYING_FUTURE_SKEW_MS;
}

export function belowMinResolution(group, minResolution) {
  if (minResolution <= 0) return false;
  const maxHeight = Math.max(0, ...group.map((i) => i.height ?? 0));
  return maxHeight > 0 && maxHeight < minResolution;
}

export function isDownloadable(item) {
  return isFbcdn(item.url);
}

export function bitrate(url) {
  const m = url.match(/[?&]bitrate=(\d+)/);
  return m ? Number(m[1]) : 0;
}

export function willHaveAudio(i) {
  return i.audioUrl != null || !i.dash;
}

export function defaultTarget(options, defaultQuality) {
  return defaultQuality === "lowest" ? options[options.length - 1] : options[0];
}
