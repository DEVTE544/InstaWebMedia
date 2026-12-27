/* global IGCM_CONFIG, IGCMSession, IGCMDnr, IGCMAuth, IGCMComments */
'use strict';

importScripts(
  '../lib/config.js',
  '../lib/vendor/rsa-pkcs1.js',
  '../lib/password.js',
  '../lib/session.js',
  '../lib/dnr.js',
  '../lib/api.js',
  '../lib/auth.js',
  '../lib/usdid.js',
  '../lib/media.js',
  '../lib/comments.js'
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
  'OPEN_SETUP',
  'CHECK_UPDATES',
  'SKIP_UPDATE',
  'OPEN_RELEASE',
]);

function isAllowedSender(message, sender) {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  if (String(sender.url || '').startsWith(chrome.runtime.getURL(''))) return true;
  return CONTENT_MESSAGES.has(message && message.type);
}

async function boot() {
  await storageLocked;
  const state = await IGCMSession.loadSessionState();
  await IGCMDnr.applyAndroidHeaderRules(state.device.user_agent);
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
    if (!username || !password) return { ok: false, error: 'missing_credentials' };
    const result = await IGCMAuth.login(username, password);
    return sanitizeAuthResult(result);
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
  if (type === 'SAVE_BEARER') return IGCMAuth.saveBearer(message.bearer || '');
  if (type === 'LOGOUT') {
    let revoked = false;
    try {
      revoked = await IGCMAuth.revokeSession();
    } finally {
      await IGCMAuth.clearAuth();
    }
    return { ok: true, revoked };
  }
  if (type === 'PAUSE') return IGCMAuth.setPaused(true);
  if (type === 'RESUME') return IGCMAuth.setPaused(false);
  if (type === 'GET_COMMENT_MEDIA') {
    return IGCMComments.getCommentMedia(message.mediaId, message.commentId, message.parentCommentId);
  }
  if (type === 'OPEN_SETUP') {
    await chrome.tabs.create({ url: chrome.runtime.getURL('setup/setup.html') });
    return { ok: true };
  }
  if (type === 'SET_LANG') {
    const settings = await IGCMSession.loadSettings();
    settings.lang = message.lang === 'ar' ? 'ar' : 'en';
    await IGCMSession.saveSettings(settings);
    return { ok: true, lang: settings.lang };
  }
  if (type === 'CHECK_UPDATES') return checkUpdates(Boolean(message.force));
  if (type === 'SKIP_UPDATE') {
    const settings = await IGCMSession.loadSettings();
    settings.skippedVersion = String(message.version || '');
    await IGCMSession.saveSettings(settings);
    return { ok: true, skippedVersion: settings.skippedVersion };
  }
  if (type === 'OPEN_RELEASE') {
    const url = String(message.url || IGCM_CONFIG.RELEASES_URL);
    if (!/^https:\/\/github\.com\/DEVTE544\/InstaWebMedia\//i.test(url)) {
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
    const result = {
      ok: true,
      latest,
      current: IGCM_CONFIG.VERSION,
      updateAvailable: Boolean(latest && compareSemver(latest, IGCM_CONFIG.VERSION) > 0),
      releaseUrl: json.html_url || IGCM_CONFIG.RELEASES_URL,
      downloadUrl: (zip && zip.browser_download_url) || '',
    };
    settings.lastUpdateCheck = now;
    settings.lastUpdateResult = result;
    await IGCMSession.saveSettings(settings);
    return decorateUpdateResult(result, settings);
  } catch {
    return { ok: false, error: 'update_check_failed', current: IGCM_CONFIG.VERSION, updateAvailable: false, showNotice: false };
  }
}
