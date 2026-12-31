(function (root) {
  'use strict';

  const CONFIG = root.IGCM_CONFIG;
  const Session = root.IGCMSession;
  const Api = root.IGCMApi;
  const Auth = root.IGCMAuth;
  const Media = root.IGCMMedia;

  const MEDIA_ID_RE = /^\d{10,25}$/;
  const OWNER_ID_RE = /^\d{5,20}$/;
  const COMMENT_ID_RE = /^\d{5,25}$/;
  const GIF_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
  const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
  const BREADCRUMB_KEY = 'iN4$aGr0m';
  const MAX_QUERY_LEN = 80;
  const MAX_GIF_ITEMS = 40;
  const MAX_GIF_CACHE_ENTRIES = CONFIG.MAX_GIF_CACHE_ENTRIES || 25;
  const GIF_CACHE_TTL_MS = CONFIG.GIF_CACHE_TTL_MS || 12 * 60 * 1000;
  const GIF_CACHE_STORAGE_KEY = CONFIG.STORAGE_SESSION_GIF_CACHE || 'iwm_gif_cache_v1';
  const UPLOAD_TIMEOUT_MS = 30000;
  const MAX_COMMENT_TEXT_LEN = 2200;

  const gifSearchCache = new Map();
  let gifCacheHydrated = false;
  const capabilitiesInFlight = new Map();
  let hmacKeyPromise = null;
  const FAILED_COMMENT_STATUS_RE = /^(?:fail|failed|error|deleted|removed|rejected|blocked)$/i;
  const FAILED_MEDIA_ENTRY_STATUSES = new Set(['FAILED', 'ERROR', 'REJECTED', 'CANCELLED', 'CANCELED']);

  function randomInt(min, max) {
    const span = max - min + 1;
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return min + (arr[0] % span);
  }

  function bytesToBase64(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < arr.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, arr.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function asciiToBytes(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
    return out;
  }

  function getBreadcrumbHmacKey() {
    if (!hmacKeyPromise) {
      hmacKeyPromise = crypto.subtle.importKey(
        'raw',
        asciiToBytes(BREADCRUMB_KEY),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      );
    }
    return hmacKeyPromise;
  }

  // Mirrors instagrapi.mixins.auth.gen_user_breadcrumb; for empty comment text
  // (size === 0), Android sends "0 0 0 <ts_ms>" (verified in HAR entry [20]).
  async function genUserBreadcrumb(size) {
    const len = Math.max(0, Math.floor(Number(size) || 0));
    const dt = Date.now();
    const data =
      len === 0
        ? '0 0 0 ' + dt
        : len + ' ' + (randomInt(500, 1500) + len * randomInt(500, 1500)) + ' ' + Math.max(1, Math.floor(len / randomInt(3, 5))) + ' ' + dt;
    const key = await getBreadcrumbHmacKey();
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, asciiToBytes(data)));
    return bytesToBase64(sig) + '\n' + bytesToBase64(asciiToBytes(data)) + '\n';
  }

  function isJpegMagicBytes(bytes) {
    return (
      bytes instanceof Uint8Array &&
      bytes.byteLength >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    );
  }

  // Strictly checks base64 string length against maxBytes BEFORE calling atob().
  function decodeBase64Jpeg(base64, maxBytesOverride) {
    const maxBytes = Number(maxBytesOverride) > 0 ? Number(maxBytesOverride) : CONFIG.MAX_UPLOAD_BYTES || 8 * 1024 * 1024;
    if (typeof base64 !== 'string' || base64.length === 0) {
      return { ok: false, error: 'invalid_image_data' };
    }
    const maxBase64Len = Math.ceil(maxBytes / 3) * 4;
    if (base64.length > maxBase64Len) {
      return { ok: false, error: 'image_too_large' };
    }
    if (base64.length % 4 !== 0 || !BASE64_RE.test(base64)) {
      return { ok: false, error: 'invalid_image_data' };
    }
    let binary = '';
    try {
      binary = atob(base64);
    } catch {
      return { ok: false, error: 'invalid_image_data' };
    }
    if (binary.length < 100 || binary.length > maxBytes) {
      return { ok: false, error: binary.length > maxBytes ? 'image_too_large' : 'invalid_image_data' };
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    if (!isJpegMagicBytes(bytes)) {
      return { ok: false, error: 'invalid_image_type' };
    }
    return { ok: true, bytes };
  }

  function normalizeJpegInput(jpegBytes, maxBytesOverride) {
    const maxBytes = Number(maxBytesOverride) > 0 ? Number(maxBytesOverride) : CONFIG.MAX_UPLOAD_BYTES || 8 * 1024 * 1024;
    let bytes = null;
    if (jpegBytes instanceof Uint8Array) {
      bytes = jpegBytes;
    } else if (jpegBytes instanceof ArrayBuffer) {
      bytes = new Uint8Array(jpegBytes);
    } else if (ArrayBuffer.isView(jpegBytes) && jpegBytes.BYTES_PER_ELEMENT === 1) {
      bytes = new Uint8Array(jpegBytes.buffer, jpegBytes.byteOffset, jpegBytes.byteLength);
    } else {
      return { ok: false, error: 'invalid_image_data' };
    }
    if (bytes.byteLength < 100) return { ok: false, error: 'invalid_image_data' };
    if (bytes.byteLength > maxBytes) return { ok: false, error: 'image_too_large' };
    if (!isJpegMagicBytes(bytes)) return { ok: false, error: 'invalid_image_type' };
    return { ok: true, bytes };
  }

  // Extract a numeric/string ID safely from raw JSON text when string fields are missing
  // so 19-digit Instagram IDs never lose precision via JS Number parsing.
  function extractRawJsonId(rawText, sectionKey, fieldKey) {
    if (typeof rawText !== 'string' || !rawText) return '';
    let slice = rawText;
    if (sectionKey) {
      const idx = rawText.indexOf('"' + sectionKey + '"');
      if (idx < 0) return '';
      slice = rawText.slice(idx);
    }
    const pattern = new RegExp('"' + fieldKey + '"\\s*:\\s*"?(\\d{5,25}(?:_\\d{5,20})?)"?');
    const match = slice.match(pattern);
    return match ? match[1] : '';
  }

  function safeIdString(obj, rawText, sectionKey, stringKeys, numericFallbackKey) {
    if (obj && typeof obj === 'object') {
      for (const key of stringKeys || []) {
        const val = obj[key];
        if (typeof val === 'string' && val.trim()) return val.trim();
      }
    }
    if (numericFallbackKey) {
      const fromRaw = extractRawJsonId(rawText, sectionKey, numericFallbackKey);
      if (fromRaw) return fromRaw;
    }
    if (obj && typeof obj === 'object' && numericFallbackKey && obj[numericFallbackKey] !== undefined && obj[numericFallbackKey] !== null) {
      return String(obj[numericFallbackKey]);
    }
    return '';
  }

  function normalizeCommentText(commentText) {
    if (commentText === undefined || commentText === null) return { ok: true, text: '' };
    if (typeof commentText !== 'string') return { ok: false, error: 'invalid_comment_text' };
    if (commentText.length > MAX_COMMENT_TEXT_LEN) return { ok: false, error: 'comment_text_too_long' };
    return { ok: true, text: commentText };
  }

  const BENIGN_ERROR_INFO_RE = /^(?:no_?error|none|ok|success)$/i;

  function extractMediaErrorInfoText(mediaEntry) {
    if (!mediaEntry || typeof mediaEntry !== 'object') return '';
    const ei = mediaEntry.error_info;
    if (!ei) return '';
    if (typeof ei === 'string') {
      const trimmed = ei.trim();
      return !trimmed || BENIGN_ERROR_INFO_RE.test(trimmed) ? '' : trimmed;
    }
    if (typeof ei === 'object') {
      const parts = [];
      for (const v of [ei.message, ei.detail, ei.title]) {
        if (typeof v === 'string' && v.trim()) parts.push(v.trim());
      }
      if (typeof ei.error_type === 'string') {
        const et = ei.error_type.trim();
        if (et && !BENIGN_ERROR_INFO_RE.test(et)) parts.push(et);
      }
      if (ei.error_code !== undefined && ei.error_code !== null && ei.error_code !== 0) {
        const ec = String(ei.error_code).trim();
        if (ec && ec !== '0' && !BENIGN_ERROR_INFO_RE.test(ec)) parts.push(ec);
      }
      return parts.join(' ');
    }
    return '';
  }

  function classifyPostError(res, stage, mediaEntry) {
    if (res && res.error === 'token_expired') {
      return { ok: false, error: 'token_expired', errorCode: 'token_expired', status: res.status || 401, retryAfterMs: 0, detail: '' };
    }
    if (res && res.error === 'rate_limited') {
      return {
        ok: false,
        error: 'rate_limited',
        errorCode: 'rate_limited',
        status: 429,
        retryAfterMs: Number(res.retryAfterMs) || CONFIG.RATE_LIMIT_COOLDOWN_MS,
        detail: '',
      };
    }
    const json = (res && res.json) || {};
    const eiText = extractMediaErrorInfoText(mediaEntry);
    const msg = String(json.message || '').trim().toLowerCase();
    const errType = String(json.error_type || '').trim().toLowerCase();
    const detail = String(json.detail || '').trim().toLowerCase();
    const combined = (msg + ' ' + errType + ' ' + detail + ' ' + eiText.toLowerCase()).replace(/[\u2018\u2019]/g, "'");
    const status = (res && res.status) || 0;

    if (
      stage === 'post_gif_comment' &&
      (/\bgifs?\b.{0,40}(?:disabled|turned off|not allowed|not supported|not available|unavailable|restricted)/.test(combined) ||
        /(?:does not|doesn't|do not|don't|not|no)\s+allow\b.{0,30}\bgifs?\s+comments?/.test(combined))
    ) {
      return { ok: false, error: 'gif_disabled', errorCode: 'gif_disabled', status, retryAfterMs: 0, detail: '' };
    }
    if (
      (stage === 'configure_to_comment' || stage === 'rupload_igphoto') &&
      (/\b(?:photo|image|media)\b.{0,40}(?:disabled|turned off|not allowed|not supported|not available|unavailable|restricted)/.test(combined) ||
        /(?:does not|doesn't|do not|don't|not|no)\s+allow\b.{0,30}\b(?:photo|image)\s+comments?/.test(combined))
    ) {
      return { ok: false, error: 'photo_disabled', errorCode: 'photo_disabled', status, retryAfterMs: 0, detail: '' };
    }
    if (
      msg === 'comments_disabled' ||
      msg === 'commenting_disabled_for_viewer' ||
      /comment(?:s|ing)\s+(?:are|is|have been)\s+(?:disabled|turned off|limited)/.test(combined) ||
      /commenting_disabled_for_viewer/.test(combined)
    ) {
      return {
        ok: false,
        error: 'comments_disabled',
        errorCode: 'comments_disabled',
        viewerScoped: /commenting_disabled_for_viewer/.test(combined),
        status,
        retryAfterMs: 0,
        detail: '',
      };
    }
    if (
      msg === 'feedback_required' ||
      msg === 'spam' ||
      msg.includes('not authorized') ||
      /\b(?:feedback_required|not authorized)\b/.test(combined)
    ) {
      const code = combined.includes('not authorized')
        ? 'not_authorized'
        : combined.includes('feedback_required')
          ? 'feedback_required'
          : 'spam';
      return { ok: false, error: code, errorCode: code, status, retryAfterMs: 0, detail: '' };
    }
    if (eiText || (mediaEntry && FAILED_MEDIA_ENTRY_STATUSES.has(String(mediaEntry.status || '').trim().toUpperCase()))) {
      return {
        ok: false,
        error: 'post_failed',
        errorCode: 'post_failed',
        status,
        retryAfterMs: 0,
        detail: eiText.slice(0, 180),
      };
    }
    if (Auth && typeof Auth.classifyError === 'function') {
      return Auth.classifyError({ res, json, text: res && res.text, stage });
    }
    return {
      ok: false,
      error: (res && res.error) || 'post_failed',
      errorCode: (res && res.error) || 'post_failed',
      status,
      retryAfterMs: 0,
      detail: '',
    };
  }

  async function recordPostRejectionCapability(mediaId, classified, accountId) {
    const cleanMediaId = String(mediaId || '').trim();
    if (!MEDIA_ID_RE.test(cleanMediaId) || !classified || typeof Session.mergeMediaCapabilities !== 'function') {
      return null;
    }
    const code = classified.errorCode || classified.error || '';
    let patch = null;
    if (code === 'comments_disabled') {
      patch = classified.viewerScoped
        ? { commentingDisabledForViewer: true, reason: 'comments_disabled' }
        : { commentsDisabled: true, reason: 'comments_disabled' };
    } else if (code === 'gif_disabled') {
      patch = { gifDisabled: true, reason: 'gif_disabled' };
    } else if (code === 'photo_disabled') {
      patch = { photoDisabled: true, reason: 'photo_disabled' };
    }
    if (!patch) return null;
    return Session.mergeMediaCapabilities(cleanMediaId, patch, accountId);
  }

  function extractCommentAuthorMeta(commentObj, fallbackUsername) {
    const user = commentObj && typeof commentObj === 'object' ? commentObj.user : null;
    const rawUsername = user && typeof user.username === 'string' ? user.username.replace(/^@/, '').trim() : '';
    const rawPic = user && typeof user.profile_pic_url === 'string' ? user.profile_pic_url.trim() : '';
    const profilePicUrl = rawPic && Media && typeof Media.isValidProfilePicUrl === 'function' && Media.isValidProfilePicUrl(rawPic)
      ? rawPic
      : '';
    return {
      accountUsername: rawUsername || String(fallbackUsername || '').replace(/^@/, '').trim(),
      returnedUsername: rawUsername,
      profilePicUrl,
    };
  }

  async function requireActivePoster() {
    const poster = await Session.resolveFeatureState('poster');
    if (!poster.active || !poster.account) {
      return {
        ok: false,
        error: poster.reason || 'unassigned',
        errorCode: poster.reason || 'unassigned',
        retryAfterMs: poster.retryAfterMs || 0,
      };
    }
    return { ok: true, poster };
  }

  async function fetchMediaCapabilities(mediaId) {
    const cleanMediaId = String(mediaId || '').trim();
    if (!MEDIA_ID_RE.test(cleanMediaId)) return { ok: false, error: 'invalid_media_id' };
    const gate = await requireActivePoster();
    if (!gate.ok) return gate;
    const poster = gate.poster;

    const cached = await Session.getMediaCapabilities(cleanMediaId, poster.accountId);
    if (cached && cached.checked) {
      return { ok: true, mediaId: cleanMediaId, capabilities: cached, cached: true };
    }

    const inFlightKey = poster.accountId + '\0' + cleanMediaId;
    if (capabilitiesInFlight.has(inFlightKey)) {
      return capabilitiesInFlight.get(inFlightKey);
    }

    const promise = (async () => {
      const infoRes = await Api.request('/api/v1/media/' + encodeURIComponent(cleanMediaId) + '/info/', {
        method: 'GET',
        accountId: poster.accountId,
        includeRawText: true,
      });
      if (!infoRes || !infoRes.ok) {
        if (infoRes && (infoRes.error === 'token_expired' || infoRes.error === 'rate_limited')) {
          return classifyPostError(infoRes, 'media_info');
        }
        // Cache negative/non-auth 403/404 lookup so we don't hammer unavailable posts.
        let capabilities = null;
        if (infoRes && (infoRes.status === 403 || infoRes.status === 404)) {
          capabilities = await Session.mergeMediaCapabilities(
            cleanMediaId,
            { accountChecked: true },
            poster.accountId
          );
        }
        return {
          ok: true,
          mediaId: cleanMediaId,
          capabilities,
          cached: false,
          status: (infoRes && infoRes.status) || 0,
        };
      }

      const item = infoRes.json && Array.isArray(infoRes.json.items) ? infoRes.json.items[0] : null;
      const rawText = typeof infoRes.rawText === 'string' ? infoRes.rawText : infoRes.text || '';
      const resolvedOwner = safeIdString(item && item.user, rawText, 'user', ['pk_id', 'strong_id__'], 'pk');
      let capabilities = null;

      await Session.updateRuntime((rt) => {
        if (OWNER_ID_RE.test(resolvedOwner)) {
          if (!rt.mediaOwnerCache) rt.mediaOwnerCache = {};
          rt.mediaOwnerCache[cleanMediaId] = resolvedOwner;
        }
        if (root.IGCMComments && typeof root.IGCMComments.harvestMediaCapabilities === 'function' && item) {
          root.IGCMComments.harvestMediaCapabilities(cleanMediaId, [item], rt, poster.accountId);
        }
        if (typeof Session.applyMediaCapabilitiesPatch === 'function') {
          capabilities = Session.applyMediaCapabilitiesPatch(
            rt,
            cleanMediaId,
            { accountChecked: true },
            poster.accountId
          );
        }
      });

      return {
        ok: true,
        mediaId: cleanMediaId,
        capabilities,
        ownerId: OWNER_ID_RE.test(resolvedOwner) ? resolvedOwner : '',
        cached: false,
        status: infoRes.status || 200,
      };
    })();

    capabilitiesInFlight.set(inFlightKey, promise);
    try {
      return await promise;
    } finally {
      if (capabilitiesInFlight.get(inFlightKey) === promise) {
        capabilitiesInFlight.delete(inFlightKey);
      }
    }
  }

  async function resolveTargetId(mediaId, ownerId, accountId, opts) {
    const cleanMediaId = String(mediaId || '').trim();
    if (!MEDIA_ID_RE.test(cleanMediaId)) {
      return { ok: false, error: 'invalid_media_id' };
    }
    if (opts && opts.forceBareMediaId) {
      return { ok: true, targetId: cleanMediaId, ownerId: '' };
    }
    const cleanOwnerId = ownerId ? String(ownerId).trim() : '';
    if (cleanOwnerId) {
      if (!OWNER_ID_RE.test(cleanOwnerId)) return { ok: false, error: 'invalid_owner_id' };
      return { ok: true, targetId: cleanMediaId + '_' + cleanOwnerId, ownerId: cleanOwnerId };
    }
    const runtime = await Session.loadRuntime();
    const cached = runtime.mediaOwnerCache && runtime.mediaOwnerCache[cleanMediaId];
    if (cached && OWNER_ID_RE.test(String(cached))) {
      return { ok: true, targetId: cleanMediaId + '_' + String(cached), ownerId: String(cached) };
    }
    // T2a confirmed bare mediaId works for GIF comments; avoid extra /info/ round-trip when allowed.
    if (opts && opts.allowBareFallback) {
      return { ok: true, targetId: cleanMediaId, ownerId: '' };
    }
    const infoRes = await Api.request('/api/v1/media/' + encodeURIComponent(cleanMediaId) + '/info/', {
      method: 'GET',
      accountId,
      includeRawText: true,
    });
    if (!infoRes || !infoRes.ok) {
      return classifyPostError(infoRes, 'media_info');
    }
    const item = infoRes.json && Array.isArray(infoRes.json.items) ? infoRes.json.items[0] : null;
    const rawText = typeof infoRes.rawText === 'string' ? infoRes.rawText : infoRes.text || '';
    const resolvedOwner = safeIdString(item && item.user, rawText, 'user', ['pk_id', 'strong_id__'], 'pk');
    if (!OWNER_ID_RE.test(resolvedOwner)) {
      return { ok: false, error: 'owner_id_not_found' };
    }
    await Session.updateRuntime((rt) => {
      if (!rt.mediaOwnerCache) rt.mediaOwnerCache = {};
      rt.mediaOwnerCache[cleanMediaId] = resolvedOwner;
      if (root.IGCMComments && typeof root.IGCMComments.harvestMediaCapabilities === 'function' && item) {
        root.IGCMComments.harvestMediaCapabilities(cleanMediaId, [item], rt, accountId);
      }
    });
    return { ok: true, targetId: cleanMediaId + '_' + resolvedOwner, ownerId: resolvedOwner };
  }

  function sanitizeGifItem(item) {
    if (!item || typeof item !== 'object') return null;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!GIF_ID_RE.test(id)) return null;
    const fh = item.images && item.images.fixed_height;
    if (!fh || typeof fh !== 'object') return null;
    const gifUrl = Media.isLikelyCommentMediaCdnUrl(fh.url) ? fh.url : '';
    const webpUrl = Media.isLikelyCommentMediaCdnUrl(fh.webp) ? fh.webp : '';
    const mp4Url = Media.isLikelyCommentMediaCdnUrl(fh.mp4) ? fh.mp4 : '';
    if (!gifUrl && !webpUrl && !mp4Url) return null;
    return {
      id,
      isSticker: Boolean(item.is_sticker),
      title: typeof item.title === 'string' ? item.title.trim().slice(0, 120) : '',
      altText: typeof item.alt_text === 'string' ? item.alt_text.trim().slice(0, 120) : '',
      width: Math.max(0, parseInt(fh.width, 10) || 0),
      height: Math.max(0, parseInt(fh.height, 10) || 0),
      gifUrl,
      webpUrl,
      mp4Url,
    };
  }

  async function hydrateGifCache() {
    if (gifCacheHydrated) return;
    gifCacheHydrated = true;
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.session) return;
      const stored = await chrome.storage.session.get(GIF_CACHE_STORAGE_KEY);
      const raw = stored && stored[GIF_CACHE_STORAGE_KEY];
      if (!raw || typeof raw !== 'object') return;
      const now = Date.now();
      const entries = Object.entries(raw)
        .filter(([, val]) => val && Array.isArray(val.items) && Number(val.at) > 0 && now - Number(val.at) < GIF_CACHE_TTL_MS)
        .sort((a, b) => Number(a[1].at) - Number(b[1].at))
        .slice(-MAX_GIF_CACHE_ENTRIES);
      for (const [k, v] of entries) {
        if (!gifSearchCache.has(k)) {
          gifSearchCache.set(k, { at: Number(v.at), items: v.items });
        }
      }
    } catch {
      // Ignore session storage hydration errors
    }
  }

  async function persistGifCache() {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.session) return;
      const obj = {};
      for (const [k, v] of gifSearchCache.entries()) obj[k] = v;
      await chrome.storage.session.set({ [GIF_CACHE_STORAGE_KEY]: obj });
    } catch {
      // Ignore quota/transient errors
    }
  }

  function putGifCache(key, items) {
    if (gifSearchCache.has(key)) gifSearchCache.delete(key);
    gifSearchCache.set(key, { at: Date.now(), items });
    while (gifSearchCache.size > MAX_GIF_CACHE_ENTRIES) {
      const oldestKey = gifSearchCache.keys().next().value;
      if (oldestKey === undefined) break;
      gifSearchCache.delete(oldestKey);
    }
    persistGifCache().catch(() => {});
  }

  async function searchCommentGifs(query, opts) {
    if (typeof query !== 'string' && query !== undefined && query !== null) {
      return { ok: false, error: 'invalid_query' };
    }
    const cleanQuery = String(query || '').trim();
    if (cleanQuery.length > MAX_QUERY_LEN) {
      return { ok: false, error: 'query_too_long' };
    }
    const gate = await requireActivePoster();
    if (!gate.ok) return gate;
    const poster = gate.poster;

    await hydrateGifCache();
    const cacheKey = poster.accountId + '\0' + cleanQuery.toLowerCase();
    const cached = !(opts && opts.skipCache) ? gifSearchCache.get(cacheKey) : null;
    if (cached && Date.now() - cached.at < GIF_CACHE_TTL_MS) {
      return {
        ok: true,
        items: cached.items,
        cached: true,
        accountUsername: poster.username || '',
      };
    }

    const mediaTypes = encodeURIComponent(JSON.stringify(['giphy_gifs']));
    const path =
      '/api/v1/creatives/story_media_search_keyed_format/?request_surface=comment&q=' +
      encodeURIComponent(cleanQuery) +
      '&media_types=' +
      mediaTypes;
    const res = await Api.request(path, { method: 'GET', accountId: poster.accountId });
    if (!res || !res.ok || !res.json) {
      return classifyPostError(res, 'gif_search');
    }
    const rawItems = (res.json.results && Array.isArray(res.json.results.giphy_gifs) && res.json.results.giphy_gifs) || [];
    const items = [];
    for (const raw of rawItems) {
      const sanitized = sanitizeGifItem(raw);
      if (sanitized) items.push(sanitized);
      if (items.length >= MAX_GIF_ITEMS) break;
    }
    putGifCache(cacheKey, items);
    return {
      ok: true,
      items,
      cached: false,
      accountUsername: poster.username || '',
    };
  }

  async function postGifComment(params) {
    const p = params && typeof params === 'object' ? params : {};
    const gifMediaId = String(p.gifMediaId || '').trim();
    const isValidGifId =
      Media && typeof Media.isValidGiphyMediaId === 'function'
        ? Media.isValidGiphyMediaId(gifMediaId)
        : GIF_ID_RE.test(gifMediaId) && !/^\d{12,25}$/.test(gifMediaId);
    if (!isValidGifId) return { ok: false, error: 'invalid_gif_id' };
    const repliedTo = p.repliedToCommentId ? String(p.repliedToCommentId).trim() : '';
    if (repliedTo && !COMMENT_ID_RE.test(repliedTo)) return { ok: false, error: 'invalid_reply_id' };
    const textCheck = normalizeCommentText(p.commentText);
    if (!textCheck.ok) return textCheck;

    const gate = await requireActivePoster();
    if (!gate.ok) return gate;
    const poster = gate.poster;

    const target = await resolveTargetId(p.mediaId, p.ownerId, poster.accountId, {
      forceBareMediaId: Boolean(p.forceBareMediaId),
      allowBareFallback: true,
    });
    if (!target.ok) return target;

    const idempotence = crypto.randomUUID();
    const payload = {
      comment_text: textCheck.text,
      gif_params: JSON.stringify({ gif_media_id: gifMediaId, is_sticker: false }),
      idempotence_token: idempotence,
      comment_creation_key: idempotence,
      user_breadcrumb: await genUserBreadcrumb(textCheck.text.length),
      delivery_class: 'organic',
      radio_type: 'wifi-none',
      _uid: poster.account.auth.dsUserId,
      _uuid: poster.account.device.uuid,
      floating_context_items: '[]',
      container_module: 'comments_v2_feed_timeline',
      include_carousel_child_mentions: 'false',
      is_from_carousel_child_thread: 'false',
      is_carousel_bumped_post: 'false',
      is_text_app_xpost_attempt: 'false',
      carousel_index: '-1',
    };
    if (repliedTo) payload.replied_to_comment_id = repliedTo;

    const res = await Api.request('/api/v1/media/' + encodeURIComponent(target.targetId) + '/comment/', {
      method: 'POST',
      accountId: poster.accountId,
      body: payload,
      includeRawText: true,
    });
    if (!res || !res.ok || !res.json || res.json.status !== 'ok') {
      const classified = classifyPostError(res, 'post_gif_comment');
      const mediaCapability = await recordPostRejectionCapability(p.mediaId, classified, poster.accountId);
      return mediaCapability ? Object.assign({}, classified, { mediaCapability }) : classified;
    }
    const rawText = typeof res.rawText === 'string' ? res.rawText : res.text || '';
    const commentPk = safeIdString(res.json.comment, rawText, 'comment', ['strong_id__', 'pk_id', 'pk'], 'pk');
    const commentStatus = String((res.json.comment && res.json.comment.status) || '').trim();
    if (!commentPk || (commentStatus && FAILED_COMMENT_STATUS_RE.test(commentStatus))) {
      const classified = classifyPostError(res, 'post_gif_comment');
      const failure =
        classified && classified.errorCode && classified.errorCode !== 'login_failed'
          ? classified
          : { ok: false, error: 'post_failed', errorCode: 'post_failed', status: res.status || 200, retryAfterMs: 0, detail: '' };
      const mediaCapability = await recordPostRejectionCapability(p.mediaId, failure, poster.accountId);
      return mediaCapability ? Object.assign({}, failure, { mediaCapability }) : failure;
    }
    const author = extractCommentAuthorMeta(res.json.comment, poster.username);
    const createdRaw = res.json.comment && (res.json.comment.created_at_utc || res.json.comment.created_at);
    const createdAtUtc = Number(createdRaw) > 0 ? Number(createdRaw) : 0;
    const rawMediaCode = res.json.comment && typeof res.json.comment.media_code === 'string' ? res.json.comment.media_code.trim() : '';
    const mediaCode = /^[A-Za-z0-9_-]{4,30}$/.test(rawMediaCode) ? rawMediaCode : '';
    const parentCommentId = safeIdString(res.json.comment, rawText, 'comment', ['parent_comment_id', 'reply_root_comment_id'], '');
    if (author.profilePicUrl && typeof Session.setAccountProfilePic === 'function') {
      await Session.setAccountProfilePic(poster.accountId, author.profilePicUrl);
    }
    if (author.returnedUsername && !poster.username && typeof Session.backfillAccountUsername === 'function') {
      await Session.backfillAccountUsername(poster.accountId, author.returnedUsername);
    }
    return {
      ok: true,
      commentPk,
      targetId: target.targetId,
      accountUsername: author.accountUsername,
      profilePicUrl: author.profilePicUrl,
      createdAtUtc,
      mediaCode,
      parentCommentId: parentCommentId.replace(/[^0-9]/g, ''),
      status: res.status || 200,
    };
  }

  async function postPhotoComment(params) {
    const p = params && typeof params === 'object' ? params : {};
    const repliedTo = p.repliedToCommentId ? String(p.repliedToCommentId).trim() : '';
    if (repliedTo && !COMMENT_ID_RE.test(repliedTo)) return { ok: false, error: 'invalid_reply_id' };
    const textCheck = normalizeCommentText(p.commentText);
    if (!textCheck.ok) return textCheck;

    const maxDim = CONFIG.MAX_UPLOAD_DIMENSION || 2048;
    const width = Number(p.width);
    const height = Number(p.height);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > maxDim || height > maxDim) {
      return { ok: false, error: 'invalid_dimensions' };
    }

    const bytesCheck = normalizeJpegInput(p.jpegBytes, CONFIG.MAX_UPLOAD_BYTES);
    if (!bytesCheck.ok) return bytesCheck;
    const bytes = bytesCheck.bytes;

    const gate = await requireActivePoster();
    if (!gate.ok) return gate;
    const poster = gate.poster;

    const target = await resolveTargetId(p.mediaId, p.ownerId, poster.accountId, {
      forceBareMediaId: Boolean(p.forceBareMediaId),
    });
    if (!target.ok) return target;

    const uploadId = String(Date.now());
    const randSuffix = String(randomInt(100000000, 2147483647));
    const entityName = uploadId + '_0_' + randSuffix;
    const waterfallId = crypto.randomUUID();
    const retryContext = JSON.stringify({
      num_reupload: 0,
      cover_photo_re_upload_count: 0,
      num_step_manual_retry: 0,
      num_step_auto_retry: 0,
    });

    const ruploadParams = {
      upload_id: uploadId,
      session_id: uploadId,
      media_type: '1',
      upload_engine_config_enum: '25',
      is_optimistic_upload: 'false',
      image_compression: JSON.stringify({ lib_name: 'moz', lib_version: '5.0.0', quality: '85' }),
      xsharing_user_ids: '[]',
      retry_context: retryContext,
      stella_data: '{}',
    };

    const uploadRes = await Api.request('/rupload_igphoto/' + encodeURIComponent(entityName), {
      method: 'POST',
      accountId: poster.accountId,
      rawBody: bytes,
      contentType: 'application/octet-stream',
      minimalHeaders: true,
      timeoutMs: UPLOAD_TIMEOUT_MS,
      includeRawText: true,
      headers: {
        Offset: '0',
        'X-Entity-Type': 'image/jpeg',
        'X-Entity-Length': String(bytes.byteLength),
        'X-Entity-Name': entityName,
        x_fb_photo_waterfall_id: waterfallId,
        'X-FB-Friendly-Name': 'undefined:media-upload',
        'X-Instagram-Rupload-Params': JSON.stringify(ruploadParams),
      },
    });
    if (!uploadRes || !uploadRes.ok || !uploadRes.json || uploadRes.json.status !== 'ok') {
      const classified = classifyPostError(uploadRes, 'rupload_igphoto');
      const mediaCapability = await recordPostRejectionCapability(p.mediaId, classified, poster.accountId);
      return mediaCapability ? Object.assign({}, classified, { mediaCapability }) : classified;
    }

    const uploadRawText = typeof uploadRes.rawText === 'string' ? uploadRes.rawText : uploadRes.text || '';
    const finalUploadId =
      safeIdString(uploadRes.json, uploadRawText, '', ['upload_id'], 'upload_id') || uploadId;

    const idempotence = crypto.randomUUID();
    const configurePayload = {
      upload_id: finalUploadId,
      media_id: target.targetId,
      comment_text: textCheck.text,
      _uid: poster.account.auth.dsUserId,
      _uuid: poster.account.device.uuid,
      device_id: poster.account.device.android_device_id,
      comment_creation_key: idempotence,
      idempotence_token: idempotence,
      user_breadcrumb: await genUserBreadcrumb(textCheck.text.length),
      delivery_class: 'organic',
      source_type: '4',
      async_publish: '1',
      publish_id: '1',
      original_width: String(width),
      original_height: String(height),
      timezone_offset: String(-new Date().getTimezoneOffset() * 60),
      radio_type: 'wifi-none',
      audience: 'default',
      hide_from_profile_grid: 'false',
      container_module: 'comments_v2_feed_timeline',
      carousel_child_mentions: '[]',
      include_carousel_child_mentions: 'false',
      is_from_carousel_child_thread: 'false',
      is_carousel_bumped_post: 'false',
      is_text_app_xpost_attempt: 'false',
      carousel_index: '-1',
      floating_context_items: '[]',
      device: {
        manufacturer: CONFIG.DEVICE.manufacturer,
        model: CONFIG.DEVICE.model,
        android_version: CONFIG.DEVICE.android_version,
        android_release: CONFIG.DEVICE.android_release,
      },
    };
    if (repliedTo) configurePayload.replied_to_comment_id = repliedTo;

    const configRes = await Api.request('/api/v1/media/configure_to_comment/', {
      method: 'POST',
      accountId: poster.accountId,
      body: configurePayload,
      includeRawText: true,
      headers: {
        retry_context: retryContext,
      },
    });
    if (!configRes || !configRes.ok || !configRes.json || configRes.json.status !== 'ok') {
      const classified = classifyPostError(configRes, 'configure_to_comment');
      const mediaCapability = await recordPostRejectionCapability(p.mediaId, classified, poster.accountId);
      return mediaCapability ? Object.assign({}, classified, { mediaCapability }) : classified;
    }

    const configRawText = typeof configRes.rawText === 'string' ? configRes.rawText : configRes.text || '';
    const commentPk = safeIdString(configRes.json.comment, configRawText, 'comment', ['strong_id__', 'pk_id'], 'pk');
    const commentStatus = String((configRes.json.comment && configRes.json.comment.status) || '').trim();
    const mediaEntry = Array.isArray(configRes.json.medias) ? configRes.json.medias[0] : null;
    const mediaStatus = String((mediaEntry && mediaEntry.status) || '').trim().toUpperCase();
    const mediaErrorInfo = extractMediaErrorInfoText(mediaEntry);
    const mediaFailed =
      !commentPk ||
      (commentStatus && FAILED_COMMENT_STATUS_RE.test(commentStatus)) ||
      (mediaStatus && FAILED_MEDIA_ENTRY_STATUSES.has(mediaStatus)) ||
      Boolean(mediaErrorInfo);
    if (mediaFailed) {
      const classified = classifyPostError(configRes, 'configure_to_comment', mediaEntry);
      const failure =
        classified && classified.errorCode && classified.errorCode !== 'login_failed'
          ? classified
          : { ok: false, error: 'post_failed', errorCode: 'post_failed', status: configRes.status || 200, retryAfterMs: 0, detail: mediaErrorInfo.slice(0, 180) };
      const mediaCapability = await recordPostRejectionCapability(p.mediaId, failure, poster.accountId);
      return mediaCapability ? Object.assign({}, failure, { mediaCapability }) : failure;
    }
    const mediaDict = mediaEntry && mediaEntry.media_dict;
    const mediaStrongId = safeIdString(mediaDict, configRawText, 'media_dict', ['strong_id__', 'id', 'pk_id'], 'pk');
    const candidates =
      (mediaDict && mediaDict.image_versions2 && mediaDict.image_versions2.candidates) || [];
    const best = Media.pickBestCandidate(candidates);
    const imageUrl = best && Media.isLikelyCommentMediaCdnUrl(best.url) ? best.url : '';
    const imageWidth = best && Number(best.width) ? Number(best.width) : width;
    const imageHeight = best && Number(best.height) ? Number(best.height) : height;
    // Strictly read avatar from comment.user (commenter), NOT medias[0].media_dict.user (post owner).
    const author = extractCommentAuthorMeta(configRes.json.comment, poster.username);
    const createdRaw = configRes.json.comment && (configRes.json.comment.created_at_utc || configRes.json.comment.created_at);
    const createdAtUtc = Number(createdRaw) > 0 ? Number(createdRaw) : 0;
    const rawMediaCode = configRes.json.comment && typeof configRes.json.comment.media_code === 'string' ? configRes.json.comment.media_code.trim() : '';
    const mediaCode = /^[A-Za-z0-9_-]{4,30}$/.test(rawMediaCode) ? rawMediaCode : '';
    const parentCommentId = safeIdString(configRes.json.comment, configRawText, 'comment', ['parent_comment_id', 'reply_root_comment_id'], '');

    await Session.updateRuntime((rt) => {
      if (commentPk && imageUrl) {
        if (!rt.commentCache) rt.commentCache = {};
        rt.commentCache[commentPk] = {
          type: 'image',
          url: imageUrl,
          width: imageWidth,
          height: imageHeight,
        };
      }
      if (root.IGCMComments && typeof root.IGCMComments.harvestMediaCapabilities === 'function' && mediaDict) {
        root.IGCMComments.harvestMediaCapabilities(p.mediaId, [mediaDict], rt, poster.accountId);
      }
    });
    if (author.profilePicUrl && typeof Session.setAccountProfilePic === 'function') {
      await Session.setAccountProfilePic(poster.accountId, author.profilePicUrl);
    }
    if (author.returnedUsername && !poster.username && typeof Session.backfillAccountUsername === 'function') {
      await Session.backfillAccountUsername(poster.accountId, author.returnedUsername);
    }

    return {
      ok: true,
      commentPk,
      mediaStrongId,
      imageUrl,
      width: imageWidth,
      height: imageHeight,
      uploadId: finalUploadId,
      targetId: target.targetId,
      accountUsername: author.accountUsername,
      profilePicUrl: author.profilePicUrl,
      createdAtUtc,
      mediaCode,
      parentCommentId: parentCommentId.replace(/[^0-9]/g, ''),
      status: configRes.status || 200,
    };
  }

  function clearGifCache() {
    gifSearchCache.clear();
    gifCacheHydrated = true;
    capabilitiesInFlight.clear();
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.session) {
        chrome.storage.session.remove(GIF_CACHE_STORAGE_KEY).catch(() => {});
      }
    } catch {
      // ignore
    }
  }

  root.IGCMCommentPost = {
    genUserBreadcrumb,
    decodeBase64Jpeg,
    isJpegMagicBytes,
    extractRawJsonId,
    fetchMediaCapabilities,
    resolveTargetId,
    classifyPostError,
    searchCommentGifs,
    postGifComment,
    postPhotoComment,
    clearGifCache,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
