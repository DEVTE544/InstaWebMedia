(function (root) {
  'use strict';

  const CONFIG = root.IGCM_CONFIG;
  const Session = root.IGCMSession;

  // Per-account serialized promise queues so Account A never delays or blocks Account B.
  const accountQueues = new Map();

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

  function enqueue(queueKey, task) {
    const prev = accountQueues.get(queueKey) || Promise.resolve();
    const run = prev.then(task, task);
    const tail = run.then(
      () => undefined,
      () => undefined
    );
    accountQueues.set(queueKey, tail);
    tail.then(() => {
      if (accountQueues.get(queueKey) === tail) accountQueues.delete(queueKey);
    });
    return run;
  }

  function getRuntimeSlot(runtime, queueKey) {
    if (queueKey === '__pending__') {
      if (!runtime.pending) runtime.pending = Session.createPendingRuntime();
      return runtime.pending;
    }
    if (!runtime.accounts) runtime.accounts = {};
    if (!runtime.accounts[queueKey]) runtime.accounts[queueKey] = Session.createAccountRuntime();
    return runtime.accounts[queueKey];
  }

  async function waitTurn(queueKey, customDelayMs) {
    const check = await Session.updateRuntime((runtime) => {
      const slot = getRuntimeSlot(runtime, queueKey);
      const now = Date.now();
      if (slot.rateLimitUntil && now < slot.rateLimitUntil) {
        return {
          blocked: true,
          reason: 'rate_limited',
          retryAfterMs: slot.rateLimitUntil - now,
        };
      }
      const delayMs =
        Number.isFinite(customDelayMs) && customDelayMs > 0 ? customDelayMs : CONFIG.REQUEST_DELAY_MS;
      const wait = Math.max(0, delayMs - (now - (slot.lastRequestAt || 0)));
      slot.lastRequestAt = now + wait;
      return { blocked: false, wait };
    });
    if (check.blocked) return check;
    if (check.wait > 0) await new Promise((r) => setTimeout(r, check.wait));
    return { blocked: false };
  }

  async function resolveEffectiveProfile(state) {
    const Profiles = root.IGCMApiProfiles;
    const def = Profiles ? Profiles.createDefaultProfile() : null;
    const profileId =
      state && typeof state.apiProfileId === 'string' && state.apiProfileId.trim()
        ? state.apiProfileId.trim()
        : 'default';
    try {
      if (typeof Session.getProfile === 'function') {
        const bound = await Session.getProfile(profileId);
        if (bound) return bound;
      }
    } catch {
      // Fall back to default profile cleanly.
    }
    return def;
  }

  function buildHeaders(state, extra, opts, profile) {
    const device = state.device || {};
    const p = profile && typeof profile === 'object' ? profile : null;
    const pHdr = (p && p.headers) || {};
    const pIds = (p && p.ids) || {};
    const pUa = (p && p.uaParts) || {};
    const appId = pHdr.x_ig_app_id || CONFIG.ANDROID_IG_APP_ID;
    const acceptLang = pHdr.accept_language || 'en-US';
    const connType = pHdr.connection_type || 'WIFI';
    const locale = pUa.locale || 'en_US';
    const androidId = pIds.android_id || device.android_device_id;
    const deviceId = pIds.device_id || device.uuid;
    const familyDeviceId = pIds.family_device_id || device.phone_id;
    const bloksId = pHdr.bloks_version_id || device.bloks_versioning_id;
    const effectiveMid = device.mid || pHdr.mid || '';
    const minimal = Boolean(opts && opts.minimalHeaders);
    const headers = minimal
      ? {
          Accept: '*/*',
          'Accept-Language': acceptLang,
          'X-IG-App-ID': appId,
          'X-IG-Capabilities': CONFIG.ANDROID_CAPABILITIES,
          'X-IG-Connection-Type': connType,
          'X-FB-HTTP-Engine': 'Tigon/MNS/TCP',
        }
      : {
          Accept: '*/*',
          'Accept-Language': acceptLang,
          'X-IG-App-ID': appId,
          'X-IG-Capabilities': CONFIG.ANDROID_CAPABILITIES,
          'X-IG-Android-ID': androidId,
          'X-IG-Device-ID': deviceId,
          'X-IG-Family-Device-ID': familyDeviceId,
          'X-Bloks-Version-Id': bloksId,
          'X-IG-App-Locale': locale,
          'X-IG-Device-Locale': locale,
          'X-IG-Mapped-Locale': locale,
          'X-IG-Connection-Type': connType,
          'X-FB-HTTP-Engine': 'Tigon/MNS/TCP',
        };
    if (effectiveMid) headers['X-MID'] = effectiveMid;
    if (state.auth && state.auth.bearer) {
      headers.Authorization = state.auth.bearer;
      if (!minimal) headers['X-IG-WWW-Claim'] = state.auth.wwwClaim || pHdr.www_claim || '0';
      if (state.auth.dsUserId) {
        headers['IG-Intended-User-Id'] = state.auth.dsUserId;
        headers['IG-U-DS-User-Id'] = state.auth.dsUserId;
      }
      const effectiveRur = state.auth.rur || pHdr.rur || '';
      if (effectiveRur) headers['IG-U-RUR'] = effectiveRur;
    } else if (!minimal) {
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

  // Only treat HTTP 401, or HTTP 403 whose payload explicitly indicates an auth/session failure,
  // or bare plain-text HTTP 404 "Not Found" (masked challenge, matching instagrapi private.py)
  // as token_expired. Per-post/comment 403s and JSON 404s (e.g. "Media not found") must never
  // disable a healthy account.
  function isAuthExpiredResponse(status, json, text) {
    if (status === 401) return true;
    if (status === 404 && !json && typeof text === 'string' && text.trim() === 'Not Found') {
      return true;
    }
    const msg = String((json && json.message) || '').trim().toLowerCase();
    const errType = String((json && json.error_type) || '').trim().toLowerCase();
    const challenge = Boolean(json && json.challenge);
    if (
      msg === 'login_required' ||
      msg === 'challenge_required' ||
      msg === 'checkpoint_required' ||
      errType === 'login_required' ||
      errType === 'checkpoint_required' ||
      (status === 403 && challenge)
    ) {
      return true;
    }
    if (status === 403 && !json && typeof text === 'string') {
      return /\b(?:login_required|challenge_required|checkpoint_required)\b/i.test(text);
    }
    return false;
  }

  async function resolveRequestState(opts) {
    if (opts.state) {
      const state = opts.state;
      const queueKey = state.isPending || state.id === '__pending__' ? '__pending__' : state.id;
      if (!queueKey) return { state: null, queueKey: '', error: 'missing_account' };
      return { state, queueKey, error: '' };
    }
    if (opts.pending) {
      const state = await Session.getOrCreatePendingState();
      return { state, queueKey: '__pending__', error: '' };
    }
    if (opts.accountId) {
      const state = await Session.getAccountState(opts.accountId);
      if (!state) return { state: null, queueKey: '', error: 'account_not_found' };
      return { state, queueKey: state.id, error: '' };
    }
    return { state: null, queueKey: '', error: 'missing_account' };
  }

  async function captureMeta(queueKey, state, response, hadAuth) {
    const mid = response.headers.get('ig-set-x-mid');
    const authHeader = response.headers.get('ig-set-authorization');
    const rur = response.headers.get('ig-set-ig-u-rur');
    const claim = response.headers.get('x-ig-set-www-claim');

    // Update in-memory copy for callers that reuse `res.state` (e.g. login flow).
    if (mid) state.device.mid = mid;
    let nextBearerMeta = null;
    let normalizedAuth = '';
    if (authHeader) {
      normalizedAuth = Session.normalizeBearer(authHeader);
      nextBearerMeta = Session.parseBearerMeta(normalizedAuth);
      if (nextBearerMeta.validFormat) {
        state.auth = {
          bearer: normalizedAuth,
          dsUserId: nextBearerMeta.dsUserId,
          sessionClientType: nextBearerMeta.sessionClientType,
          rur: (state.auth && state.auth.rur) || '',
          wwwClaim: (state.auth && state.auth.wwwClaim) || '',
        };
      }
    }
    if (state.auth) {
      if (rur) state.auth.rur = rur;
      if (claim) state.auth.wwwClaim = claim;
    }

    if (!mid && !authHeader && !rur && !claim) return;

    await Session.updateStore((store) => {
      if (queueKey === '__pending__') {
        if (!store.pending) return false;
        if (mid) store.pending.device.mid = mid;
        // Pending login responses return new bearer tokens in `state.auth` only;
        // never write pending auth into any saved account slot.
        return true;
      }
      const entry = store.accounts[queueKey];
      // Disconnected or re-authenticated while in flight: do not resurrect or overwrite!
      if (!entry) return false;
      if (hadAuth && (!entry.auth || !state.auth || entry.auth.bearer !== state.auth.bearer)) {
        if (!(nextBearerMeta && nextBearerMeta.validFormat && entry.auth && entry.auth.dsUserId === nextBearerMeta.dsUserId)) {
          return false;
        }
      }
      if (mid) entry.device.mid = mid;
      if (nextBearerMeta && nextBearerMeta.validFormat) {
        entry.auth = {
          bearer: normalizedAuth,
          dsUserId: nextBearerMeta.dsUserId,
          sessionClientType: nextBearerMeta.sessionClientType,
          rur: (entry.auth && entry.auth.rur) || '',
          wwwClaim: (entry.auth && entry.auth.wwwClaim) || '',
        };
      }
      if (entry.auth) {
        if (rur) entry.auth.rur = rur;
        if (claim) entry.auth.wwwClaim = claim;
      }
      entry.updatedAt = Date.now();
      return true;
    });
  }

  async function executeRequest(path, opts, state, queueKey) {
    const origin = opts.origin || CONFIG.ANDROID_ORIGIN;
    const url = path.startsWith('http') ? path : origin + path;
    // Credentials may only ever be sent to Instagram's API hosts.
    if (!isAllowedUrl(url)) return { ok: false, error: 'blocked_destination', status: 0 };

    const profile = await resolveEffectiveProfile(state);
    const Profiles = root.IGCMApiProfiles;
    const effectiveUa =
      profile && profile.uaParts && Profiles && Profiles.assembleUserAgent
        ? Profiles.assembleUserAgent(profile.uaParts)
        : CONFIG.USER_AGENT;
    const effectiveDelay =
      profile && Number.isFinite(profile.requestDelayMs) && profile.requestDelayMs > 0
        ? profile.requestDelayMs
        : CONFIG.REQUEST_DELAY_MS;
    const diagRole = queueKey === '__pending__' ? 'auth' : 'api';

    const turn = await waitTurn(queueKey, effectiveDelay);
    if (turn.blocked) {
      if (typeof Session.appendDiagnostic === 'function') {
        Session.appendDiagnostic({
          ts: Date.now(),
          role: diagRole,
          method: opts.method || (opts.body || opts.rawBody ? 'POST' : 'GET'),
          path: url,
          status: 429,
          error: turn.reason,
          cooldownMs: turn.retryAfterMs || CONFIG.RATE_LIMIT_COOLDOWN_MS,
        });
      }
      return {
        ok: false,
        error: turn.reason,
        status: 429,
        retryAfterMs: turn.retryAfterMs || CONFIG.RATE_LIMIT_COOLDOWN_MS,
      };
    }

    const hadAuth = Boolean(state.auth && state.auth.bearer);
    const headers = buildHeaders(state, opts.headers, opts, profile);
    const init = {
      method: opts.method || (opts.body || opts.rawBody ? 'POST' : 'GET'),
      headers,
      credentials: 'omit',
    };

    if (opts.rawBody) {
      if (opts.rawBody instanceof Uint8Array) {
        init.body = opts.rawBody;
      } else if (opts.rawBody instanceof ArrayBuffer) {
        init.body = new Uint8Array(opts.rawBody);
      } else if (ArrayBuffer.isView(opts.rawBody) && opts.rawBody.BYTES_PER_ELEMENT === 1) {
        init.body = new Uint8Array(opts.rawBody.buffer, opts.rawBody.byteOffset, opts.rawBody.byteLength);
      } else {
        return { ok: false, error: 'invalid_binary_body', status: 0 };
      }
      headers['Content-Type'] = opts.contentType || 'application/octet-stream';
    } else if (opts.body) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
      if (typeof opts.body === 'string') {
        init.body = opts.body;
      } else if (opts.unsigned) {
        init.body = new URLSearchParams(opts.body).toString();
      } else {
        init.body = signedBody(opts.body);
      }
    }

    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : CONFIG.REQUEST_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    init.signal = controller.signal;

    try {
      const response =
        typeof root.IGCMDnr.withUserAgent === 'function'
          ? await root.IGCMDnr.withUserAgent(effectiveUa, () => fetch(url, init))
          : await (await root.IGCMDnr.applyAndroidHeaderRules(effectiveUa), fetch(url, init));
      clearTimeout(timer);
      await captureMeta(queueKey, state, response, hadAuth);
      const text = await response.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }

      if (response.status === 429) {
        const until = Date.now() + CONFIG.RATE_LIMIT_COOLDOWN_MS;
        await Session.updateRuntime((runtime) => {
          const slot = getRuntimeSlot(runtime, queueKey);
          slot.rateLimitUntil = until;
          slot.blockedReason = 'rate_limited';
          slot.consecutiveFailures = (slot.consecutiveFailures || 0) + 1;
        });
        if (queueKey !== '__pending__') {
          await Session.setAccountHealth(queueKey, {
            status: 'rate_limited',
            blockedReason: 'rate_limited',
            lastErrorAt: Date.now(),
          });
        }
        if (typeof Session.appendDiagnostic === 'function') {
          Session.appendDiagnostic({
            ts: Date.now(),
            role: diagRole,
            method: init.method,
            path: url,
            status: 429,
            error: 'rate_limited',
            cooldownMs: CONFIG.RATE_LIMIT_COOLDOWN_MS,
          });
        }
        return {
          ok: false,
          error: 'rate_limited',
          status: 429,
          retryAfterMs: CONFIG.RATE_LIMIT_COOLDOWN_MS,
          json,
          text,
          headers: response.headers,
          state,
        };
      }

      if (hadAuth && isAuthExpiredResponse(response.status, json, text)) {
        const masked404 =
          response.status === 404 && !json && typeof text === 'string' && text.trim() === 'Not Found';
        await Session.updateRuntime((runtime) => {
          const slot = getRuntimeSlot(runtime, queueKey);
          slot.blockedReason = 'token_expired';
          slot.consecutiveFailures = (slot.consecutiveFailures || 0) + 1;
        });
        if (queueKey !== '__pending__') {
          await Session.setAccountHealth(queueKey, {
            status: 'expired',
            blockedReason: 'token_expired',
            lastErrorAt: Date.now(),
          });
        }
        if (typeof Session.appendDiagnostic === 'function') {
          Session.appendDiagnostic({
            ts: Date.now(),
            role: diagRole,
            method: init.method,
            path: url,
            status: response.status,
            error: 'token_expired',
            masked404,
          });
        }
        return {
          ok: false,
          error: 'token_expired',
          status: response.status,
          json,
          text,
          headers: response.headers,
          state,
        };
      }

      if (response.ok && queueKey !== '__pending__') {
        await Session.updateRuntime((runtime) => {
          const slot = getRuntimeSlot(runtime, queueKey);
          if (slot.blockedReason === 'rate_limited' && Date.now() >= (slot.rateLimitUntil || 0)) {
            slot.blockedReason = '';
            slot.rateLimitUntil = 0;
          }
          slot.consecutiveFailures = 0;
        });
        await Session.setAccountHealth(queueKey, {
          status: 'ok',
          blockedReason: '',
          lastSuccessAt: Date.now(),
        });
      }

      if (typeof Session.appendDiagnostic === 'function') {
        Session.appendDiagnostic({
          ts: Date.now(),
          role: diagRole,
          method: init.method,
          path: url,
          status: response.status,
          error: response.ok ? '' : 'http_' + response.status,
        });
      }

      const result = {
        ok: response.ok,
        status: response.status,
        json,
        text,
        headers: response.headers,
        state,
      };
      if (opts.includeRawText) result.rawText = text;
      return result;
    } catch (err) {
      clearTimeout(timer);
      const errCode = err && err.name === 'AbortError' ? 'timeout' : 'network_error';
      if (typeof Session.appendDiagnostic === 'function') {
        Session.appendDiagnostic({
          ts: Date.now(),
          role: diagRole,
          method: init.method,
          path: url,
          status: 0,
          error: errCode,
        });
      }
      return { ok: false, error: errCode };
    }
  }

  async function request(path, options) {
    const opts = options || {};
    const resolved = await resolveRequestState(opts);
    if (!resolved.state) return { ok: false, error: resolved.error || 'missing_account', status: 0 };
    return enqueue(resolved.queueKey, () => executeRequest(path, opts, resolved.state, resolved.queueKey));
  }

  root.IGCMApi = {
    request,
    signedBody,
    dumps,
    jazoest,
    buildHeaders,
    isAuthExpiredResponse,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
