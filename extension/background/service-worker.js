/* global IGCM_CONFIG, IGCMSession, IGCMDnr, IGCMAuth, IGCMComments, IGCMCommentPost, IGCMMedia, IGCMFavorites */
'use strict';

importScripts(
  '../lib/config.js',
  '../lib/api-profiles.js',
  '../lib/vendor/rsa-pkcs1.js',
  '../lib/password.js',
  '../lib/session.js',
  '../lib/dnr.js',
  '../lib/api.js',
  '../lib/auth.js',
  '../lib/usdid.js',
  '../lib/media.js',
  '../lib/comments.js',
  '../lib/comment-post.js',
  '../lib/favorites.js'
);

// Keep the saved token out of reach of scripts running in web pages.
const storageLocked = (
  typeof chrome.storage.local.setAccessLevel === 'function'
    ? chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
    : Promise.resolve()
).catch((err) => console.warn('Could not restrict storage access', err));

// The only messages the script on instagram.com may send.
const CONTENT_MESSAGES = new Set([
  'GET_STATUS',
  'GET_COMMENT_MEDIA',
  'LOOKUP_COMMENT_MEDIA_CACHE',
  'SEARCH_COMMENT_GIFS',
  'POST_GIF_COMMENT',
  'POST_PHOTO_COMMENT',
  'GET_MEDIA_CAPABILITIES',
  'FETCH_MEDIA_DATA',
  'FAVORITES_LIST',
  'FAVORITES_CHECK',
  'FAVORITES_SAVE_GIF',
  'FAVORITES_SAVE_IMAGE',
  'FAVORITES_GET_IMAGE',
  'FAVORITES_DELETE',
  'OPEN_SETUP',
  'CHECK_UPDATES',
  'SKIP_UPDATE',
  'OPEN_RELEASE',
]);

const POSTER_CONTENT_MESSAGES = new Set([
  'SEARCH_COMMENT_GIFS',
  'POST_GIF_COMMENT',
  'POST_PHOTO_COMMENT',
  'GET_MEDIA_CAPABILITIES',
  'FETCH_MEDIA_DATA',
  'FAVORITES_LIST',
  'FAVORITES_CHECK',
  'FAVORITES_SAVE_GIF',
  'FAVORITES_SAVE_IMAGE',
  'FAVORITES_GET_IMAGE',
  'FAVORITES_DELETE',
]);

function isAllowedSender(message, sender) {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  const senderUrl = String(sender.url || '');
  if (senderUrl.startsWith(chrome.runtime.getURL(''))) return true;
  const type = message && message.type;
  if (!CONTENT_MESSAGES.has(type)) return false;
  return /^https:\/\/(?:www\.)?instagram\.com\//i.test(senderUrl);
}

function isSafeReleaseUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'github.com' &&
      parsed.pathname.startsWith('/DEVTE544/InstaWebMedia/')
    );
  } catch {
    return false;
  }
}

async function boot() {
  await storageLocked;
  await IGCMSession.migrateIfNeeded();
  await IGCMDnr.applyAndroidHeaderRules(IGCM_CONFIG.USER_AGENT);
  checkUpdates(false).catch(() => {});
}

chrome.runtime.onInstalled.addListener(() => {
  boot();
});

chrome.runtime.onStartup.addListener(() => {
  boot();
});

boot();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!isAllowedSender(message, sender)) {
    sendResponse({ ok: false, error: 'forbidden' });
    return false;
  }
  handleMessage(message)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }));
  return true;
});

async function handleMessage(message) {
  const type = message && message.type;
  if (type === 'GET_STATUS') return IGCMAuth.getStatus();
  if (type === 'LOGIN') {
    const username = String(message.username || '').trim();
    const password = String(message.password || '');
    const apiProfileId = typeof message.apiProfileId === 'string' && message.apiProfileId.trim() ? message.apiProfileId.trim() : 'default';
    if (!username || !password) return { ok: false, error: 'missing_credentials' };
    const result = await IGCMAuth.login(username, password, apiProfileId);
    return sanitizeAuthResult(result);
  }
  if (type === 'REFRESH_ACCOUNT_AVATAR') {
    const accountId = typeof message.accountId === 'string' ? message.accountId.trim() : '';
    if (!accountId) return { ok: false, error: 'account_not_found' };
    return IGCMAuth.fetchAccountProfile(accountId, { force: Boolean(message.force) });
  }
  if (type === 'CHECK_APPROVAL') {
    const result = await IGCMAuth.checkApproval(String(message.username || '').trim());
    return sanitizeAuthResult(result);
  }
  if (type === 'TWO_STEP_METHODS') {
    const result = await IGCMAuth.getTwoStepMethods();
    return sanitizeMethodsResult(result);
  }
  if (type === 'TWO_STEP_SELECT_METHOD') {
    const result = await IGCMAuth.selectTwoStepMethod(String(message.method || '').trim());
    return sanitizeMethodSelectResult(result);
  }
  if (type === 'LOGIN_2FA') {
    const result = await IGCMAuth.loginTwoFactor(
      String(message.username || '').trim(),
      String(message.code || '').trim(),
      message.twoFactor || {}
    );
    if (!String(message.code || '').trim() && result && result.error === 'approval_pending') {
      return sanitizeAuthResult(result);
    }
    return sanitizeAuthResult(result);
  }
  if (type === 'GET_ACCOUNTS') return IGCMSession.listAccountsSummary();
  if (type === 'START_ADD_ACCOUNT') return IGCMAuth.startAddAccount();
  if (type === 'START_REAUTH_ACCOUNT') {
    const accountId = String(message.accountId || '').trim();
    if (!accountId) return { ok: false, error: 'account_not_found' };
    return IGCMAuth.startReauthAccount(accountId);
  }
  if (type === 'SAVE_BEARER') {
    const targetAccountId = typeof message.targetAccountId === 'string' ? message.targetAccountId.trim() : '';
    const apiProfileId = typeof message.apiProfileId === 'string' ? message.apiProfileId.trim() : 'default';
    return IGCMAuth.saveBearer(message.bearer || '', targetAccountId, apiProfileId);
  }
  if (type === 'GET_API_PROFILES') {
    const data = await IGCMSession.loadProfiles();
    return { ok: true, profiles: data.profiles, order: data.order };
  }
  if (type === 'SAVE_API_PROFILE') {
    return IGCMSession.saveProfile(message.profile || {});
  }
  if (type === 'DUPLICATE_API_PROFILE') {
    return IGCMSession.duplicateProfile(String(message.profileId || '').trim());
  }
  if (type === 'DELETE_API_PROFILE') {
    return IGCMSession.deleteProfile(String(message.profileId || '').trim());
  }
  if (type === 'RESET_DEFAULT_PROFILE') {
    return IGCMSession.resetDefaultProfile();
  }
  if (type === 'SET_ACCOUNT_PROFILE') {
    return IGCMSession.setAccountProfile(
      String(message.accountId || '').trim(),
      String(message.apiProfileId || 'default').trim()
    );
  }
  if (type === 'SET_PREFERENCES') {
    const next = {};
    await IGCMSession.updateSettings((settings) => {
      if (message.lang === 'ar' || message.lang === 'en') settings.lang = message.lang;
      if (message.theme === 'auto' || message.theme === 'dark' || message.theme === 'light') {
        settings.theme = message.theme;
      }
      if (typeof message.animationsEnabled === 'boolean') {
        settings.animationsEnabled = message.animationsEnabled;
      }
      if (message.requestDelayMs !== undefined) {
        settings.requestDelayMs = IGCMApiProfiles.clampDelay(
          message.requestDelayMs,
          IGCM_CONFIG.REQUEST_DELAY_MS || 350
        );
      }
      next.lang = settings.lang;
      next.theme = settings.theme;
      next.animationsEnabled = settings.animationsEnabled;
      next.requestDelayMs = settings.requestDelayMs;
    });
    return Object.assign({ ok: true }, next);
  }
  if (type === 'GET_DIAGNOSTICS') {
    const entries = await IGCMSession.getDiagnostics();
    return { ok: true, entries };
  }
  if (type === 'CLEAR_DIAGNOSTICS') {
    return IGCMSession.clearDiagnostics();
  }
  if (type === 'GET_CACHE_STATS') {
    return IGCMSession.getCacheStats();
  }
  if (type === 'CLEAR_CACHE') {
    IGCMCommentPost.clearGifCache();
    return IGCMSession.clearCaches();
  }
  if (type === 'EXPORT_SAFE_SETTINGS') {
    const settings = await IGCMSession.loadSettings();
    const profData = await IGCMSession.loadProfiles();
    const safeProfiles = profData.order
      .map((id) => profData.profiles[id])
      .filter((p) => p && p.id !== 'default')
      .map((p) => IGCMApiProfiles.exportSafeTemplate(p));
    return {
      ok: true,
      data: {
        format: 'iwm_settings_export',
        version: 1,
        lang: settings.lang || 'en',
        theme: settings.theme || 'dark',
        animationsEnabled: settings.animationsEnabled !== false,
        requestDelayMs: settings.requestDelayMs || IGCM_CONFIG.REQUEST_DELAY_MS || 350,
        safeApiProfiles: safeProfiles,
      },
    };
  }
  if (type === 'IMPORT_SAFE_SETTINGS') {
    const raw = message.data && typeof message.data === 'object' ? message.data : null;
    if (!raw || raw.format !== 'iwm_settings_export') {
      return { ok: false, error: 'invalid_settings_file' };
    }
    await IGCMSession.updateSettings((settings) => {
      if (raw.lang === 'ar' || raw.lang === 'en') settings.lang = raw.lang;
      if (raw.theme === 'auto' || raw.theme === 'dark' || raw.theme === 'light') settings.theme = raw.theme;
      if (typeof raw.animationsEnabled === 'boolean') settings.animationsEnabled = raw.animationsEnabled;
      if (raw.requestDelayMs !== undefined) {
        settings.requestDelayMs = IGCMApiProfiles.clampDelay(
          raw.requestDelayMs,
          IGCM_CONFIG.REQUEST_DELAY_MS || 350
        );
      }
    });
    let importedProfiles = 0;
    if (Array.isArray(raw.safeApiProfiles)) {
      for (const tpl of raw.safeApiProfiles.slice(0, 20)) {
        if (!tpl || typeof tpl !== 'object') continue;
        // Strip any unexpected sensitive keys before saving.
        const cleanTpl = IGCMApiProfiles.exportSafeTemplate(tpl);
        const res = await IGCMSession.saveProfile(Object.assign({}, cleanTpl, { id: '' }));
        if (res && res.ok) importedProfiles++;
      }
    }
    return { ok: true, importedProfiles };
  }
  if (type === 'LOGOUT' || type === 'DISCONNECT_ACCOUNT') {
    const accountId = typeof message.accountId === 'string' ? message.accountId.trim() : '';
    let revoked = false;
    try {
      revoked = await IGCMAuth.revokeSession(accountId);
    } finally {
      await IGCMAuth.clearAuth(accountId);
      IGCMCommentPost.clearGifCache();
    }
    return { ok: true, revoked, accountId };
  }
  if (type === 'SET_FEATURE_CONFIG') {
    const feature = String(message.feature || '').trim();
    const patch = {};
    if (typeof message.enabled === 'boolean') patch.enabled = message.enabled;
    if (message.accountId !== undefined) patch.accountId = String(message.accountId || '').trim();
    const res = await IGCMSession.setFeatureConfig(feature, patch);
    if (feature === 'poster') IGCMCommentPost.clearGifCache();
    return res;
  }
  if (type === 'CLEAR_ACCOUNT_BLOCK') {
    const accountId = String(message.accountId || '').trim();
    return IGCMSession.clearAccountBlock(accountId);
  }
  if (type === 'PAUSE') return IGCMAuth.setPaused(true);
  if (type === 'RESUME') return IGCMAuth.setPaused(false);
  if (type === 'GET_COMMENT_MEDIA') {
    return IGCMComments.getCommentMedia(message.mediaId, message.commentId, message.parentCommentId);
  }
  if (type === 'LOOKUP_COMMENT_MEDIA_CACHE') {
    const commentId = String(message.commentId || '').trim();
    if (!/^\d{5,25}$/.test(commentId)) return { ok: false, error: 'invalid_comment_id' };
    const runtime = await IGCMSession.loadRuntime();
    const cached = runtime && runtime.commentCache ? runtime.commentCache[commentId] : null;
    if (!cached) return { ok: false, found: false };
    return { ok: true, found: true, media: cached };
  }
  if (type === 'GET_MEDIA_CAPABILITIES') {
    const mediaId = String(message.mediaId || '').trim();
    if (!/^\d{10,25}$/.test(mediaId)) return { ok: false, error: 'invalid_media_id' };
    if (message.fetch === true) {
      return IGCMCommentPost.fetchMediaCapabilities(mediaId);
    }
    const poster = await IGCMSession.resolveFeatureState('poster');
    const capabilities = await IGCMSession.getMediaCapabilities(mediaId, poster && poster.accountId);
    return { ok: true, mediaId, capabilities };
  }
  if (type === 'SEARCH_COMMENT_GIFS') {
    const query = message.query === undefined || message.query === null ? '' : message.query;
    if (typeof query !== 'string') return { ok: false, error: 'invalid_query' };
    if (query.trim().length > 80) return { ok: false, error: 'query_too_long' };
    return IGCMCommentPost.searchCommentGifs(query);
  }
  if (type === 'FETCH_MEDIA_DATA') {
    const url = typeof message.url === 'string' ? message.url.trim() : '';
    if (!url || !/^https:\/\//i.test(url) || !IGCMMedia.isLikelyCommentMediaCdnUrl(url)) {
      return { ok: false, error: 'invalid_media_url' };
    }
    const maxBytes = Math.min(
      Number(message.maxBytes) > 0 ? Number(message.maxBytes) : 8 * 1024 * 1024,
      10 * 1024 * 1024
    );
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(url, { credentials: 'omit', mode: 'cors', signal: controller.signal });
      if (!res || !res.ok) return { ok: false, error: 'fetch_failed', status: (res && res.status) || 0 };
      if (res.redirected && res.url && !IGCMMedia.isLikelyCommentMediaCdnUrl(res.url)) {
        return { ok: false, error: 'invalid_media_url' };
      }
      const contentLen = Number(res.headers.get('content-length') || 0);
      if (contentLen > maxBytes) return { ok: false, error: 'media_too_large' };
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > maxBytes) {
        return { ok: false, error: buf.byteLength > maxBytes ? 'media_too_large' : 'fetch_failed' };
      }
      const rawMime = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      return {
        ok: true,
        base64: IGCMFavorites.bytesToBase64(buf),
        mimeType: rawMime || IGCMFavorites.sniffImageMime(buf) || 'application/octet-stream',
        byteLength: buf.byteLength,
      };
    } catch {
      return { ok: false, error: 'fetch_failed' };
    } finally {
      clearTimeout(timer);
    }
  }
  if (type === 'FAVORITES_LIST') {
    if (message.kind === 'gif') return IGCMFavorites.listGifs();
    if (message.kind === 'image') return IGCMFavorites.listImages();
    return { ok: false, error: 'invalid_kind' };
  }
  if (type === 'FAVORITES_CHECK') {
    if (message.kind === 'gif') return IGCMFavorites.hasGif(message.id);
    if (message.kind === 'image') return IGCMFavorites.hasImage(message.id, message.sourceUrl);
    return { ok: false, error: 'invalid_kind' };
  }
  if (type === 'FAVORITES_SAVE_GIF') {
    return IGCMFavorites.saveGif(message.item || {}, message.thumbBase64 || '', message.thumbMime || '');
  }
  if (type === 'FAVORITES_SAVE_IMAGE') {
    return IGCMFavorites.saveImage({
      base64: message.base64 || '',
      mimeType: message.mimeType || '',
      width: message.width,
      height: message.height,
      sourceUrl: message.sourceUrl || '',
    });
  }
  if (type === 'FAVORITES_GET_IMAGE') {
    return IGCMFavorites.getImage(message.id);
  }
  if (type === 'FAVORITES_DELETE') {
    if (message.kind === 'gif') return IGCMFavorites.deleteGif(message.id);
    if (message.kind === 'image') return IGCMFavorites.deleteImage(message.id);
    return { ok: false, error: 'invalid_kind' };
  }
  if (type === 'FAVORITES_CLEAR') {
    const scope = message.scope === 'gif' || message.scope === 'image' ? message.scope : 'all';
    return IGCMFavorites.clearFavorites(scope);
  }
  if (type === 'POST_GIF_COMMENT') {
    return IGCMCommentPost.postGifComment({
      mediaId: message.mediaId,
      ownerId: message.ownerId,
      gifMediaId: message.gifMediaId,
      repliedToCommentId: message.repliedToCommentId,
      commentText: message.commentText,
    });
  }
  if (type === 'POST_PHOTO_COMMENT') {
    if (message.mimeType !== 'image/jpeg') {
      return { ok: false, error: 'invalid_image_type' };
    }
    const maxDim = IGCM_CONFIG.MAX_UPLOAD_DIMENSION || 2048;
    const width = Number(message.width);
    const height = Number(message.height);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > maxDim || height > maxDim) {
      return { ok: false, error: 'invalid_dimensions' };
    }
    const decoded = IGCMCommentPost.decodeBase64Jpeg(message.base64, IGCM_CONFIG.MAX_UPLOAD_BYTES);
    if (!decoded.ok) return decoded;
    return IGCMCommentPost.postPhotoComment({
      mediaId: message.mediaId,
      ownerId: message.ownerId,
      jpegBytes: decoded.bytes,
      width,
      height,
      repliedToCommentId: message.repliedToCommentId,
      commentText: message.commentText,
    });
  }
  if (type === 'OPEN_SETUP') {
    await chrome.tabs.create({ url: chrome.runtime.getURL('setup/setup.html') });
    return { ok: true };
  }
  if (type === 'SET_LANG') {
    const nextLang = message.lang === 'ar' ? 'ar' : 'en';
    await IGCMSession.updateSettings((settings) => {
      settings.lang = nextLang;
    });
    return { ok: true, lang: nextLang };
  }
  if (type === 'CHECK_UPDATES') return checkUpdates(Boolean(message.force));
  if (type === 'SKIP_UPDATE') {
    const skippedVersion = String(message.version || '');
    await IGCMSession.updateSettings((settings) => {
      settings.skippedVersion = skippedVersion;
    });
    return { ok: true, skippedVersion };
  }
  if (type === 'OPEN_RELEASE') {
    const url = String(message.url || IGCM_CONFIG.RELEASES_URL);
    if (!isSafeReleaseUrl(url)) {
      return { ok: false, error: 'invalid_release_url' };
    }
    await chrome.tabs.create({ url });
    return { ok: true };
  }
  return { ok: false, error: 'unknown_message' };
}

function sanitizeMethodsResult(result) {
  if (!result) {
    return { ok: false, error: 'method_picker_failed', errorCode: 'method_picker_failed', detail: '', methods: [] };
  }
  const errorCode = result.errorCode || result.error || '';
  return {
    ok: Boolean(result.ok),
    error: errorCode,
    errorCode,
    detail: typeof result.detail === 'string' ? result.detail.slice(0, 180) : '',
    retryAfterMs: Number(result.retryAfterMs) || 0,
    status: result.status || 0,
    fallback: Boolean(result.fallback),
    methods: Array.isArray(result.methods)
      ? result.methods.map((m) => ({
          id: String((m && m.id) || ''),
          hint: String((m && m.hint) || '').slice(0, 40),
        }))
      : [],
  };
}

function sanitizeMethodSelectResult(result) {
  if (!result) {
    return { ok: false, error: 'method_send_failed', errorCode: 'method_send_failed', detail: '' };
  }
  const errorCode = result.errorCode || result.error || '';
  return {
    ok: Boolean(result.ok),
    error: errorCode,
    errorCode,
    detail: typeof result.detail === 'string' ? result.detail.slice(0, 180) : '',
    retryAfterMs: Number(result.retryAfterMs) || 0,
    status: result.status || 0,
    method: result.method ? String(result.method) : '',
  };
}

function sanitizeAuthResult(result) {
  if (!result) return { ok: false, error: 'login_failed', errorCode: 'login_failed', detail: '' };
  const errorCode = result.errorCode || result.error || '';
  return {
    ok: Boolean(result.ok),
    error: errorCode,
    errorCode,
    detail: typeof result.detail === 'string' ? result.detail.slice(0, 180) : '',
    retryable: Boolean(result.retryable),
    retryAfterMs: Number(result.retryAfterMs) || 0,
    needsTwoFactor: Boolean(result.needsTwoFactor),
    needsChallenge: Boolean(result.needsChallenge),
    needsApproval: Boolean(result.needsApproval),
    twoFactor: result.needsTwoFactor
      ? {
          two_factor_identifier: result.twoFactor && result.twoFactor.two_factor_identifier,
          totp_two_factor_on: Boolean(result.twoFactor && result.twoFactor.totp_two_factor_on),
          two_step_verification_context: (result.twoFactor && result.twoFactor.two_step_verification_context) || '',
          selected_method: (result.twoFactor && result.twoFactor.selected_method) || '',
        }
      : null,
    sessionClientType: result.sessionClientType || null,
    status: result.status || 0,
    caaAttempted: Boolean(result.caaAttempted),
    caaStatus: result.caaStatus || 0,
    caaAac: Boolean(result.caaAac),
    caaSendStatus: result.caaSendStatus || 0,
  };
}

function parseVersion(value) {
  return String(value || '')
    .replace(/^v/i, '')
    .split('.')
    .map((part) => parseInt(part, 10) || 0);
}

function compareSemver(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const da = a[i] || 0;
    const db = b[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function decorateUpdateResult(result, settings) {
  const latest = result && result.latest ? String(result.latest) : '';
  const skippedVersion = (settings && settings.skippedVersion) || '';
  return Object.assign({}, result, {
    skippedVersion,
    showNotice: Boolean(result && result.updateAvailable && latest && skippedVersion !== latest),
  });
}

async function checkUpdates(force) {
  const settings = await IGCMSession.loadSettings();
  const now = Date.now();
  if (!force && settings.lastUpdateCheck && now - settings.lastUpdateCheck < IGCM_CONFIG.UPDATE_CHECK_INTERVAL_MS) {
    if (settings.lastUpdateResult) return decorateUpdateResult(settings.lastUpdateResult, settings);
    return { ok: true, skipped: true, current: IGCM_CONFIG.VERSION, updateAvailable: false, showNotice: false };
  }
  try {
    const res = await fetch(IGCM_CONFIG.GITHUB_LATEST_API, {
      credentials: 'omit',
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) throw new Error('update_check_failed');
    const json = await res.json();
    const latest = String(json.tag_name || json.name || '').replace(/^v/i, '');
    const assets = Array.isArray(json.assets) ? json.assets : [];
    const zip = assets.find((asset) => asset && asset.name === 'InstaWebMedia-extension.zip');
    const rawReleaseUrl = json.html_url || '';
    const rawDownloadUrl = (zip && zip.browser_download_url) || '';
    const result = {
      ok: true,
      latest,
      current: IGCM_CONFIG.VERSION,
      updateAvailable: Boolean(latest && compareSemver(latest, IGCM_CONFIG.VERSION) > 0),
      releaseUrl: isSafeReleaseUrl(rawReleaseUrl) ? rawReleaseUrl : IGCM_CONFIG.RELEASES_URL,
      downloadUrl: isSafeReleaseUrl(rawDownloadUrl) ? rawDownloadUrl : '',
    };
    await IGCMSession.updateSettings((s) => {
      s.lastUpdateCheck = now;
      s.lastUpdateResult = result;
    });
    const updatedSettings = await IGCMSession.loadSettings();
    return decorateUpdateResult(result, updatedSettings);
  } catch {
    return { ok: false, error: 'update_check_failed', current: IGCM_CONFIG.VERSION, updateAvailable: false, showNotice: false };
  }
}
