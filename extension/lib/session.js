(function (root) {
  'use strict';

  const CONFIG = root.IGCM_CONFIG;

  function uuid() {
    return crypto.randomUUID();
  }

  function androidDeviceId() {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    let hex = '';
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
    return 'android-' + hex;
  }

  function createDeviceProfile() {
    return {
      uuid: uuid(),
      phone_id: uuid(),
      client_session_id: uuid(),
      advertising_id: uuid(),
      android_device_id: androidDeviceId(),
      user_agent: CONFIG.USER_AGENT,
      app_id: CONFIG.ANDROID_IG_APP_ID,
      bloks_versioning_id: CONFIG.BLOKS_VERSION_ID,
      mid: '',
      created_at: Date.now(),
    };
  }

  async function loadLocal(key, fallback) {
    const data = await chrome.storage.local.get(key);
    return data[key] == null ? fallback : data[key];
  }

  async function saveLocal(key, value) {
    await chrome.storage.local.set({ [key]: value });
  }

  async function loadSessionState() {
    const stored = await loadLocal(CONFIG.STORAGE_LOCAL_SESSION, null);
    if (stored && stored.device) {
      if (stored.device.user_agent !== CONFIG.USER_AGENT) {
        stored.device.user_agent = CONFIG.USER_AGENT;
        stored.device.bloks_versioning_id = CONFIG.BLOKS_VERSION_ID;
        stored.device.app_id = CONFIG.ANDROID_IG_APP_ID;
        await saveLocal(CONFIG.STORAGE_LOCAL_SESSION, stored);
      }
      return stored;
    }
    const fresh = {
      device: createDeviceProfile(),
      auth: null,
      username: '',
    };
    await saveLocal(CONFIG.STORAGE_LOCAL_SESSION, fresh);
    return fresh;
  }

  async function saveSessionState(state) {
    await saveLocal(CONFIG.STORAGE_LOCAL_SESSION, state);
  }

  async function loadSettings() {
    const stored = await loadLocal(CONFIG.STORAGE_LOCAL_SETTINGS, null);
    return Object.assign(
      {
        lang: 'en',
        onboarded: false,
        lastUpdateCheck: 0,
        skippedVersion: '',
        lastUpdateResult: null,
        paused: false,
      },
      stored || {}
    );
  }

  async function saveSettings(settings) {
    await saveLocal(CONFIG.STORAGE_LOCAL_SETTINGS, settings);
  }

  async function loadRuntime() {
    const data = await chrome.storage.session.get(CONFIG.STORAGE_SESSION_RUNTIME);
    return (
      data[CONFIG.STORAGE_SESSION_RUNTIME] || {
        rateLimitUntil: 0,
        consecutiveFailures: 0,
        blockedReason: '',
        lastRequestAt: 0,
        twoStepContext: '',
        twoStepChallenge: '',
        commentCache: {},
      }
    );
  }

  async function saveRuntime(runtime) {
    const cache = runtime.commentCache || {};
    const keys = Object.keys(cache);
    if (keys.length > CONFIG.MAX_CACHE_SIZE) {
      for (const key of keys.slice(0, keys.length - CONFIG.MAX_CACHE_SIZE)) delete cache[key];
    }
    runtime.commentCache = cache;
    await chrome.storage.session.set({ [CONFIG.STORAGE_SESSION_RUNTIME]: runtime });
  }

  function parseBearerMeta(bearer) {
    if (!bearer || !/^Bearer IGT:2:/i.test(bearer)) {
      return { validFormat: false, dsUserId: '', sessionClientType: null, sessionid: '' };
    }
    try {
      const parsed = JSON.parse(decodeBase64(bearer.slice('Bearer IGT:2:'.length).trim()));
      const dsUserId = parsed && parsed.ds_user_id ? String(parsed.ds_user_id) : '';
      const sessionid = typeof parsed.sessionid === 'string' ? parsed.sessionid : '';
      let sessionClientType = null;
      if (sessionid) {
        const parts = decodeURIComponent(sessionid).split(':');
        if (parts.length >= 3 && /^\d+$/.test(parts[2])) sessionClientType = parts[2];
      }
      return {
        validFormat: Boolean(dsUserId && sessionid),
        dsUserId,
        sessionClientType,
        sessionid,
      };
    } catch {
      return { validFormat: false, dsUserId: '', sessionClientType: null, sessionid: '' };
    }
  }

  function decodeBase64(value) {
    const normalized = String(value || '')
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    const padded = normalized + '==='.slice((normalized.length + 3) % 4);
    return atob(padded);
  }

  function isAcceptedSession(meta) {
    if (!meta || !meta.validFormat) return false;
    // Browser cookie sessions use client type :10: and are rejected by i.instagram.com.
    return meta.sessionClientType !== '10';
  }

  function normalizeBearer(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let s = raw.trim().replace(/^authorization\s*:\s*/i, '').trim();
    if (/^IGT:2:/i.test(s)) s = 'Bearer ' + s;
    if (/^bearer\s+igt:2:/i.test(s)) s = 'Bearer IGT:2:' + s.replace(/^bearer\s+igt:2:/i, '').trim();
    return s;
  }

  function buildBearer(dsUserId, sessionid) {
    const payload = btoa(JSON.stringify({ ds_user_id: String(dsUserId), sessionid: String(sessionid) }));
    return 'Bearer IGT:2:' + payload;
  }

  root.IGCMSession = {
    createDeviceProfile,
    loadSessionState,
    saveSessionState,
    loadSettings,
    saveSettings,
    loadRuntime,
    saveRuntime,
    parseBearerMeta,
    normalizeBearer,
    buildBearer,
    isAcceptedSession,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
