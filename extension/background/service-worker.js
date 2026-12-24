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

async function boot() {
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

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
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
    await IGCMAuth.clearAuth();
    return { ok: true };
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
  if (type === 'PROBE_KEYS') {
    const state = await IGCMSession.loadSessionState();
    const keys = await IGCMAuth.fetchPasswordKeys(state);
    return { ok: keys.ok, status: keys.status || 0, hasKey: Boolean(keys.keyId && keys.pub), error: keys.error || '' };
  }
  if (type === 'PROBE_USDID') {
    const state = await IGCMSession.loadSessionState();
    let registered = false;
    let error = '';
    try {
      registered = await IGCMUsdid.register(state);
    } catch (err) {
      error = String(err && err.message ? err.message : err);
    }
    const next = await IGCMSession.loadSessionState();
    return {
      registered,
      stored: Boolean(next.device && next.device.usdidRegistered),
      hasKey: Boolean(next.device && next.device.usdidJwk),
      error,
    };
  }
  if (type === 'PROBE_CAA_SEND') {
    const state = await IGCMSession.loadSessionState();
    const keys = await IGCMAuth.fetchPasswordKeys(state);
    if (!keys.ok) return { ok: false, error: keys.error || 'missing_password_key' };
    const prepared = await IGCMAuth.caaPrepare('iwm_probe_user_does_not_exist', keys.state);
    const enc = await IGCMPassword.encryptPassword('not-a-real-password', keys.keyId, keys.pub);
    const aac =
      (prepared && prepared.aac) ||
      JSON.stringify({ aac_init_timestamp: Math.floor(Date.now() / 1000), aacjid: crypto.randomUUID(), aaccs: '' });
    const sent = await IGCMAuth.caaSendLogin(
      'iwm_probe_user_does_not_exist',
      'not-a-real-password',
      enc,
      keys.state,
      aac,
      prepared.waterfall
    );
    const blob = [];
    const collect = (value) => {
      if (typeof value === 'string') blob.push(value);
      else if (Array.isArray(value)) value.forEach(collect);
      else if (value && typeof value === 'object') Object.values(value).forEach(collect);
    };
    collect(sent.json || sent.text || '');
    const text = blob.join('\n');
    return {
      status: sent.status || 0,
      fallback: /CAA_LOGIN_FALLBACK/i.test(text),
      twoFactor: /two_step|two_factor/i.test(text),
      invalid: /invalid|incorrect|password|user/i.test(text),
      hasLoginResponse: /login_response/i.test(text),
    };
  }
  if (type === 'PROBE_CAA') {
    const state = await IGCMSession.loadSessionState();
    const prepared = await IGCMAuth.caaPrepare('iwm_probe_user_does_not_exist', state);
    const json = prepared && prepared.res && prepared.res.json;
    return {
      ok: Boolean(prepared && prepared.res && prepared.res.ok),
      status: prepared && prepared.res && prepared.res.status,
      aac: Boolean(prepared && prepared.aac),
      topKeys: json && typeof json === 'object' ? Object.keys(json).slice(0, 12) : [],
      hasLayout: Boolean(json && json.layout),
      payloadKeys: json && json.layout && json.layout.bloks_payload ? Object.keys(json.layout.bloks_payload).slice(0, 12) : [],
      dataCount: json && json.layout && json.layout.bloks_payload && Array.isArray(json.layout.bloks_payload.data)
        ? json.layout.bloks_payload.data.length
        : 0,
      dataKeys: json && json.layout && json.layout.bloks_payload && Array.isArray(json.layout.bloks_payload.data)
        ? json.layout.bloks_payload.data
            .map((node) => (node && node.data && node.data.key) || (node && node.type) || '')
            .filter((key) => /AAC|aac|ACCESS|CONTEXT/i.test(key))
            .slice(0, 30)
        : [],
      aacShape: (() => {
        const nodes = json && json.layout && json.layout.bloks_payload && json.layout.bloks_payload.data;
        if (!Array.isArray(nodes)) return null;
        const node = nodes.find((item) => item && item.data && item.data.key === 'CAA_ACCOUNT_ACCESS_CONTEXT:aac');
        if (!node) return null;
        const payload = node.data;
        return {
          keys: Object.keys(payload),
          initialType: typeof payload.initial,
          initialLen: typeof payload.initial === 'string' ? payload.initial.length : 0,
          lispyType: typeof payload.initial_lispy,
          lispyLen: typeof payload.initial_lispy === 'string' ? payload.initial_lispy.length : 0,
          lispyKind: typeof payload.initial_lispy === 'string'
            ? (/^"/.test(payload.initial_lispy) ? 'quoted' : /^\(/.test(payload.initial_lispy) ? 'list' : 'other')
            : 'none',
          lispyCodes: typeof payload.initial_lispy === 'string' && payload.initial_lispy.length <= 16
            ? Array.from(payload.initial_lispy).map((ch) => ch.charCodeAt(0))
            : [],
        };
      })(),
    };
  }
  return { ok: false, error: 'unknown_message' };
}

function sanitizeAuthResult(result) {
  if (!result) return { ok: false, error: 'login_failed' };
  return {
    ok: Boolean(result.ok),
    error: result.error || '',
    needsTwoFactor: Boolean(result.needsTwoFactor),
    needsChallenge: Boolean(result.needsChallenge),
    needsApproval: Boolean(result.needsApproval),
    twoFactor: result.needsTwoFactor
      ? {
          two_factor_identifier: result.twoFactor && result.twoFactor.two_factor_identifier,
          totp_two_factor_on: Boolean(result.twoFactor && result.twoFactor.totp_two_factor_on),
          two_step_verification_context: (result.twoFactor && result.twoFactor.two_step_verification_context) || '',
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
