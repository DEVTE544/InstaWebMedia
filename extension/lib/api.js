(function (root) {
  'use strict';

  const CONFIG = root.IGCM_CONFIG;
  const Session = root.IGCMSession;

  function dumps(data) {
    return JSON.stringify(data);
  }

  function signedBody(data) {
    return 'signed_body=SIGNATURE.' + encodeURIComponent(dumps(data));
  }

  function jazoest(phoneId) {
    let amount = 0;
    for (const ch of String(phoneId || '')) amount += ch.charCodeAt(0);
    return '2' + amount;
  }

  async function waitTurn() {
    const runtime = await Session.loadRuntime();
    const now = Date.now();
    if (runtime.rateLimitUntil && now < runtime.rateLimitUntil) {
      return { blocked: true, reason: 'rate_limited', runtime };
    }
    const wait = Math.max(0, CONFIG.REQUEST_DELAY_MS - (now - (runtime.lastRequestAt || 0)));
    if (wait) await new Promise((r) => setTimeout(r, wait));
    runtime.lastRequestAt = Date.now();
    await Session.saveRuntime(runtime);
    return { blocked: false, runtime };
  }

  function buildHeaders(state, extra) {
    const device = state.device;
    const headers = {
      Accept: '*/*',
      'Accept-Language': 'en-US',
      'X-IG-App-ID': CONFIG.ANDROID_IG_APP_ID,
      'X-IG-Capabilities': CONFIG.ANDROID_CAPABILITIES,
      'X-IG-Android-ID': device.android_device_id,
      'X-IG-Device-ID': device.uuid,
      'X-IG-Family-Device-ID': device.phone_id,
      'X-Bloks-Version-Id': device.bloks_versioning_id,
      'X-IG-App-Locale': 'en_US',
      'X-IG-Device-Locale': 'en_US',
      'X-IG-Mapped-Locale': 'en_US',
      'X-IG-Connection-Type': 'WIFI',
      'X-FB-HTTP-Engine': 'Tigon/MNS/TCP',
    };
    if (device.mid) headers['X-MID'] = device.mid;
    if (state.auth && state.auth.bearer) {
      headers.Authorization = state.auth.bearer;
      headers['X-IG-WWW-Claim'] = state.auth.wwwClaim || '0';
      if (state.auth.dsUserId) {
        headers['IG-Intended-User-Id'] = state.auth.dsUserId;
        headers['IG-U-DS-User-Id'] = state.auth.dsUserId;
      }
      if (state.auth.rur) headers['IG-U-RUR'] = state.auth.rur;
    } else {
      headers['IG-Intended-User-Id'] = '0';
    }
    return Object.assign(headers, extra || {});
  }

  function isAllowedUrl(url) {
    try {
      return [CONFIG.ANDROID_ORIGIN, CONFIG.CAA_ORIGIN].includes(new URL(url).origin);
    } catch {
      return false;
    }
  }

  async function captureMeta(state, response, hadAuth) {
    if (hadAuth) {
      // Disconnected or switched accounts while this request was in flight: do not overwrite the current session.
      const stored = await Session.loadSessionState();
      if (!stored.auth || !state.auth || stored.auth.bearer !== state.auth.bearer) return;
    }
    const mid = response.headers.get('ig-set-x-mid');
    if (mid) state.device.mid = mid;
    const auth = response.headers.get('ig-set-authorization');
    if (auth) {
      const meta = Session.parseBearerMeta(Session.normalizeBearer(auth));
      if (meta.validFormat) {
        state.auth = {
          bearer: Session.normalizeBearer(auth),
          dsUserId: meta.dsUserId,
          sessionClientType: meta.sessionClientType,
          rur: (state.auth && state.auth.rur) || '',
          wwwClaim: (state.auth && state.auth.wwwClaim) || '',
        };
      }
    }
    if (state.auth) {
      const rur = response.headers.get('ig-set-ig-u-rur');
      const claim = response.headers.get('x-ig-set-www-claim');
      if (rur) state.auth.rur = rur;
      if (claim) state.auth.wwwClaim = claim;
    }
    await Session.saveSessionState(state);
  }

  async function request(path, options) {
    const opts = options || {};
    const origin = opts.origin || CONFIG.ANDROID_ORIGIN;
    const url = path.startsWith('http') ? path : origin + path;
    // Credentials may only ever be sent to Instagram's API hosts.
    if (!isAllowedUrl(url)) return { ok: false, error: 'blocked_destination', status: 0 };
    const turn = await waitTurn();
    if (turn.blocked) return { ok: false, error: turn.reason, status: 429 };
    const state = opts.state || (await Session.loadSessionState());
    await root.IGCMDnr.applyAndroidHeaderRules(state.device.user_agent);
    const hadAuth = Boolean(state.auth && state.auth.bearer);
    const headers = buildHeaders(state, opts.headers);
    const init = {
      method: opts.method || (opts.body ? 'POST' : 'GET'),
      headers,
      credentials: 'omit',
    };
    if (opts.body) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
      if (typeof opts.body === 'string') {
        init.body = opts.body;
      } else if (opts.unsigned) {
        init.body = new URLSearchParams(opts.body).toString();
      } else {
        init.body = signedBody(opts.body);
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CONFIG.REQUEST_TIMEOUT_MS);
    init.signal = controller.signal;
    try {
      const response = await fetch(url, init);
      clearTimeout(timer);
      await captureMeta(state, response, hadAuth);
      const text = await response.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      const runtime = await Session.loadRuntime();
      if (response.status === 429) {
        runtime.rateLimitUntil = Date.now() + CONFIG.RATE_LIMIT_COOLDOWN_MS;
        runtime.blockedReason = 'rate_limited';
        await Session.saveRuntime(runtime);
        return { ok: false, error: 'rate_limited', status: 429, json, text, headers: response.headers, state };
      }
      if (response.status === 401 || response.status === 403) {
        runtime.blockedReason = 'token_expired';
        await Session.saveRuntime(runtime);
      }
      return {
        ok: response.ok,
        status: response.status,
        json,
        text,
        headers: response.headers,
        state,
      };
    } catch (err) {
      clearTimeout(timer);
      return { ok: false, error: err && err.name === 'AbortError' ? 'timeout' : 'network_error' };
    }
  }

  root.IGCMApi = { request, signedBody, dumps, jazoest, buildHeaders };
})(typeof globalThis !== 'undefined' ? globalThis : self);
