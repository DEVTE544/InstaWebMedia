(function (root) {
  'use strict';

  const CONFIG = root.IGCM_CONFIG;
  const Session = root.IGCMSession;
  const Api = root.IGCMApi;

  function collectStrings(value, out) {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, out));
    else if (value && typeof value === 'object') Object.values(value).forEach((v) => collectStrings(v, out));
  }

  function extractSessionFromText(text) {
    if (!text) return null;
    const bearerMatch = text.match(/Bearer IGT:2:[A-Za-z0-9+/=_-]+/);
    if (bearerMatch) {
      const bearer = Session.normalizeBearer(bearerMatch[0]);
      const meta = Session.parseBearerMeta(bearer);
      if (meta.validFormat) return { bearer, ...meta };
    }
    const sidMatch = text.match(/sessionid[=:]["']?([0-9]+(?:%3A|:)[^"'\\\s]+)/i);
    const uidMatch = text.match(/ds_user_id[=:]["']?(\d+)/i) || text.match(/"pk"\s*:\s*"?(\d+)/);
    if (sidMatch && uidMatch) {
      const sessionid = sidMatch[1];
      const bearer = Session.buildBearer(uidMatch[1], sessionid);
      return { bearer, ...Session.parseBearerMeta(bearer) };
    }
    return null;
  }

  const UNCLASSIFIED_ERROR_CODES = new Set(['login_failed', 'two_factor_failed', 'method_send_failed']);
  const TECHNICAL_TEXT_RE =
    /(?:bk\.action|com\.bloks|client_error_message|trait:|optimistic vf|tr62rb|https?:\/\/|\((?:f4i|dkc|dqa|fom|dq8|e2f|e2a|e24)\b)/i;

  function cleanBloksErrorText(raw) {
    if (typeof raw !== 'string') return '';
    let text = raw.replace(/\s+/g, ' ').trim();
    if (!text || text.length > 240) return '';
    if (/^[{[(]/.test(text)) return '';
    if (TECHNICAL_TEXT_RE.test(text)) return '';
    if (/Bearer\s+IGT:2:|sessionid=|csrftoken=|ds_user_id=/i.test(text)) return '';
    text = text
      .replace(/\+[*•\d]{3,}/g, '[redacted]')
      .replace(/\b\d{5,}\b/g, '[redacted]')
      .trim();
    return text.slice(0, 180);
  }

  function bloksParenthesizedExpression(value, start) {
    if (typeof value !== 'string' || value[start] !== '(') return '';
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < value.length; i++) {
      const ch = value[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) return value.slice(start, i + 1);
      }
    }
    return '';
  }

  function readJsonStringToken(value, start) {
    if (value[start] !== '"') return null;
    let i = start + 1;
    let escaped = false;
    while (i < value.length) {
      const ch = value[i];
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') {
        const raw = value.slice(start, i + 1);
        return { raw, end: i + 1 };
      }
      i++;
    }
    return null;
  }

  function decodeJsonStringLiteral(literal) {
    if (typeof literal !== 'string' || literal[0] !== '"') return '';
    try {
      const parsed = JSON.parse(literal);
      return typeof parsed === 'string' ? parsed : '';
    } catch {
      return '';
    }
  }

  function bloksExpressionItems(value) {
    if (typeof value !== 'string' || value[0] !== '(' || value[value.length - 1] !== ')') return [];
    const items = [];
    let i = 1;
    while (i < value.length - 1) {
      while (i < value.length - 1 && /\s/.test(value[i])) i++;
      if (i >= value.length - 1) break;
      const ch = value[i];
      if (ch === '(') {
        const expr = bloksParenthesizedExpression(value, i);
        if (!expr) return [];
        items.push(expr);
        i += expr.length;
      } else if (ch === '"') {
        const tok = readJsonStringToken(value, i);
        if (!tok) return [];
        items.push(tok.raw);
        i = tok.end;
      } else {
        const match = value.slice(i).match(/^[^()\s"]+/);
        if (!match) return [];
        items.push(match[0]);
        i += match[0].length;
      }
    }
    return items;
  }

  function findBloksValue(data, key, depth) {
    const level = depth || 0;
    if (level > 16 || data == null) return null;
    if (Array.isArray(data)) {
      for (const child of data) {
        const found = findBloksValue(child, key, level + 1);
        if (found) return found;
      }
      return null;
    }
    if (typeof data === 'object') {
      if (Object.prototype.hasOwnProperty.call(data, key) && data[key]) return data[key];
      for (const child of Object.values(data)) {
        const found = findBloksValue(child, key, level + 1);
        if (found) return found;
      }
      return null;
    }
    if (typeof data === 'string' && data.length < 10000 && data.includes(key)) {
      try {
        const parsed = JSON.parse(data);
        return findBloksValue(parsed, key, level + 1);
      } catch {
        return null;
      }
    }
    return null;
  }

  function extractBloksContextValue(result, appId, contextKey) {
    const payload = result && result.layout && result.layout.bloks_payload;
    const action = payload && typeof payload.action === 'string' ? payload.action : '';
    const sources = action ? [action] : [];
    if (!sources.length) {
      const blob = [];
      collectStrings(payload || result || {}, blob);
      sources.push(...blob);
    }
    const anchorStr = JSON.stringify(appId);
    const appRefRe = /(?<![_a-zA-Z0-9])com\.bloks\.[_a-zA-Z0-9.]+/;
    for (const text of sources) {
      if (typeof text !== 'string' || !text.includes(anchorStr)) continue;
      let searchFrom = 0;
      while (searchFrom < text.length) {
        const found = text.indexOf(anchorStr, searchFrom);
        if (found < 0) break;
        const afterAnchor = found + anchorStr.length;
        searchFrom = afterAnchor;
        const mapStart = text.indexOf('(f4i', afterAnchor);
        if (mapStart < 0) continue;
        const between = text.slice(afterAnchor, mapStart);
        if (appRefRe.test(between)) continue;
        let expr = bloksParenthesizedExpression(text, mapStart);
        while (expr) {
          const items = bloksExpressionItems(expr);
          if (items.length !== 3 || items[0] !== 'f4i') break;
          const keys = bloksExpressionItems(items[1]);
          const vals = bloksExpressionItems(items[2]);
          if (keys[0] !== 'dkc' || vals[0] !== 'dkc' || keys.length !== vals.length) break;
          expr = '';
          for (let i = 1; i < keys.length; i++) {
            if (keys[i][0] !== '"') continue;
            const name = decodeJsonStringLiteral(keys[i]);
            if (name === contextKey) {
              return vals[i][0] === '"' ? decodeJsonStringLiteral(vals[i]).trim() : '';
            }
            if (name === 'server_params') {
              expr = vals[i];
            }
          }
        }
      }
    }
    return '';
  }

  function findBloksStateNodes(result, keyMatcher) {
    const data = result && result.layout && result.layout.bloks_payload && result.layout.bloks_payload.data;
    const out = [];
    if (!Array.isArray(data)) return out;
    for (const node of data) {
      if (!node || node.type !== 'gs' || !node.data || typeof node.data.key !== 'string') continue;
      if (keyMatcher(node.data.key)) out.push(node);
    }
    return out;
  }

  function isExplicitCaaFallback(result) {
    const nodes = findBloksStateNodes(result, (key) => key === 'CAA_LOGIN_FALLBACK:fallback_triggered');
    const stateIds = new Set();
    for (const node of nodes) {
      if (node.data.initial === true) return true;
      if (node.id) stateIds.add(String(node.id));
    }
    if (!stateIds.size) return false;
    const action = result && result.layout && result.layout.bloks_payload && result.layout.bloks_payload.action;
    if (typeof action !== 'string' || !action) return false;
    // Only inspect explicit (dqa "<fallbackStateId>" true ...) writes; ignore (f6m 6 "fallback_triggered" true).
    let idx = 0;
    while ((idx = action.indexOf('(dqa', idx)) !== -1) {
      const expr = bloksParenthesizedExpression(action, idx);
      if (expr) {
        const items = bloksExpressionItems(expr);
        if (items.length >= 3 && items[0] === 'dqa' && items[1][0] === '"') {
          const targetId = decodeJsonStringLiteral(items[1]);
          if (stateIds.has(targetId) && items[2] === 'true') return true;
        }
        idx += expr.length;
      } else {
        idx += 4;
      }
    }
    return false;
  }

  function extractBloksActionError(result, stage) {
    if (!result || typeof result !== 'object') return null;
    const bp = result.layout && result.layout.bloks_payload;
    const action = bp && typeof bp.action === 'string' ? bp.action : '';

    // 1. Explicit approval-denied route inside action only.
    if (action && /com\.bloks\.www\.approve_from_another_device\.xmds\.challenged_device_denied/i.test(action)) {
      return { kind: 'approval_denied', detail: '' };
    }

    // 2. Non-empty initial error_message gs state (ignore "" and false).
    const errorNodes = findBloksStateNodes(result, (key) => /:error_message$/i.test(key));
    const errorStateIds = new Set();
    for (const node of errorNodes) {
      if (node.id) errorStateIds.add(String(node.id));
      if (typeof node.data.initial === 'string' && node.data.initial.trim()) {
        const cleaned = cleanBloksErrorText(node.data.initial);
        if (cleaned) return { kind: 'action_error', detail: cleaned };
      }
    }

    if (!action) return null;

    // 3. Explicit state writes (dqa "<errorStateId>" "<msg>" ...) or (dq8 "...:error_message" "<msg>") inside action only.
    const writeTokens = ['(dqa', '(dq8'];
    for (const tok of writeTokens) {
      let idx = 0;
      while ((idx = action.indexOf(tok, idx)) !== -1) {
        const expr = bloksParenthesizedExpression(action, idx);
        if (expr) {
          const items = bloksExpressionItems(expr);
          if (items.length >= 3 && items[1][0] === '"' && items[2][0] === '"') {
            const target = decodeJsonStringLiteral(items[1]);
            const isTarget =
              items[0] === 'dqa' ? errorStateIds.has(target) : items[0] === 'dq8' && /:error_message$/i.test(target);
            if (isTarget) {
              const cleaned = cleanBloksErrorText(decodeJsonStringLiteral(items[2]));
              if (cleaned) return { kind: 'action_error', detail: cleaned };
            }
          }
          idx += expr.length;
        } else {
          idx += tok.length;
        }
      }
    }

    // 4. Explicit Bloks dialog node (fom 13799 ... 40 "<title>" 35 "<body>") inside action only.
    let dIdx = 0;
    while ((dIdx = action.indexOf('(fom 13799', dIdx)) !== -1) {
      const expr = bloksParenthesizedExpression(action, dIdx);
      if (expr) {
        const items = bloksExpressionItems(expr);
        if (items[0] === 'fom' && items[1] === '13799') {
          let title = '';
          let body = '';
          for (let i = 2; i < items.length - 1; i += 2) {
            if (items[i] === '40' && items[i + 1][0] === '"') title = decodeJsonStringLiteral(items[i + 1]);
            if (items[i] === '35' && items[i + 1][0] === '"') body = decodeJsonStringLiteral(items[i + 1]);
          }
          const combined = cleanBloksErrorText(body || title);
          if (combined) return { kind: 'action_error', detail: combined, stage: stage || '' };
        }
        dIdx += expr.length;
      } else {
        dIdx += 10;
      }
    }

    return null;
  }

  function classifyError({ res, json, text, bloksError, stage } = {}) {
    const safeRes = res || {};
    const safeJson = json || safeRes.json || {};
    const rawText = typeof text === 'string' ? text : safeRes.text || '';
    const status = Number(safeRes.status) || 0;
    const resErr = String(safeRes.error || '').trim().toLowerCase();
    const message = typeof safeJson.message === 'string' ? safeJson.message.trim() : '';
    const errorType = typeof safeJson.error_type === 'string' ? safeJson.error_type.trim().toLowerCase() : '';
    const bloksDetail = (bloksError && typeof bloksError.detail === 'string' ? bloksError.detail : '').trim();
    const combinedLow = (message + ' ' + bloksDetail).replace(/[\u2018\u2019]/g, "'").toLowerCase();
    const currentStage = stage || 'login';
    const isCodeStage =
      currentStage === 'verify_code' || currentStage === 'method_select' || currentStage === 'code_entry';

    let errorCode = '';
    let retryAfterMs = 0;

    if (resErr === 'blocked_destination' || resErr === 'network_error') {
      errorCode = 'network_error';
    } else if (resErr === 'timeout' || status === 408) {
      errorCode = 'timeout';
    } else if (
      resErr === 'rate_limited' ||
      status === 429 ||
      errorType === 'rate_limit_error' ||
      /please wait a few minutes|too many requests|too many attempts|try again later|cooldown/i.test(combinedLow)
    ) {
      errorCode = isCodeStage ? 'two_factor_rate_limited' : 'rate_limited';
      retryAfterMs = CONFIG.RATE_LIMIT_COOLDOWN_MS || 60000;
    } else if (bloksError && bloksError.kind === 'approval_denied') {
      errorCode = 'approval_denied';
    } else if (
      (status === 400 && message === 'challenge_required') ||
      (status === 404 && rawText.trim() === 'Not Found') ||
      Boolean(safeJson.challenge)
    ) {
      const challengeUrl = (safeJson.challenge && String(safeJson.challenge.url || '')) || '';
      errorCode =
        /\/suspended\//i.test(challengeUrl) ||
        /account.{0,25}(?:suspended|disabled|banned)/i.test(combinedLow)
          ? 'account_suspended'
          : 'challenge_required';
    } else if (/account.{0,25}(?:has been suspended|is suspended|has been disabled|was disabled)/i.test(combinedLow)) {
      errorCode = 'account_suspended';
    } else if (errorType === 'needs_upgrade') {
      errorCode = 'needs_upgrade';
    } else if (
      errorType === 'bad_password' ||
      /incorrect password|wrong password|password you entered is incorrect|bad_password/i.test(combinedLow)
    ) {
      errorCode = 'bad_password';
    } else if (
      /the username you entered|doesn't appear to belong|unable to fetch followers|user not found|account doesn't exist|no account found/i.test(
        combinedLow
      )
    ) {
      errorCode = 'user_not_found_or_ip_blocked';
    } else if (
      (isCodeStage || currentStage === 'approval') &&
      /expired|no longer valid|request a new|timed out|context.{0,20}(?:invalid|expired)/i.test(combinedLow)
    ) {
      errorCode = 'two_factor_expired';
    } else if (
      currentStage === 'verify_code' &&
      /invalid|incorrect|wrong|didn't match|doesn't match|doesn't work|does not work|check it's correct|check that it's correct|check the (?:security )?code|try entering/i.test(
        combinedLow
      )
    ) {
      errorCode = 'two_factor_invalid_code';
    } else if (currentStage === 'method_select' || currentStage === 'code_entry') {
      errorCode = 'method_send_failed';
    } else if (currentStage === 'keys') {
      errorCode = 'missing_password_key';
    } else if (currentStage === 'method_picker') {
      errorCode = 'method_picker_failed';
    } else if (currentStage === 'verify_code') {
      errorCode = 'two_factor_failed';
    } else {
      errorCode = 'login_failed';
    }

    const rawDetail = bloksDetail || cleanBloksErrorText(message) || '';
    const detail = UNCLASSIFIED_ERROR_CODES.has(errorCode) ? rawDetail : '';

    return {
      ok: false,
      error: errorCode,
      errorCode,
      detail,
      status,
      stage: currentStage,
      retryAfterMs,
    };
  }

  async function fetchPasswordKeys(state) {
    const res = await Api.request('/api/v1/launcher/sync/', {
      method: 'POST',
      body: { id: state.device.uuid, server_config_retrieval: '1' },
      state,
    });
    const keyId = res.headers && res.headers.get('ig-set-password-encryption-key-id');
    const pub = res.headers && res.headers.get('ig-set-password-encryption-pub-key');
    if (!keyId || !pub) {
      const classified = classifyError({ res, json: res.json, text: res.text, stage: 'keys' });
      return Object.assign({}, classified, { json: res.json });
    }
    return { ok: true, keyId, pub, state: res.state };
  }

  async function loginLegacy(username, password, encPassword, state) {
    const body = {
      jazoest: Api.jazoest(state.device.phone_id),
      country_codes: '[{"country_code":"1","source":["default"]}]',
      phone_id: state.device.phone_id,
      enc_password: encPassword,
      username,
      adid: state.device.advertising_id,
      guid: state.device.uuid,
      device_id: state.device.android_device_id,
      google_tokens: '[]',
      login_attempt_count: '0',
    };
    const res = await Api.request('/api/v1/accounts/login/', {
      method: 'POST',
      body,
      state,
    });
    return finishLoginResponse(res, state);
  }

  function finishLoginResponse(res, state) {
    const json = (res && res.json) || {};
    if (json.two_factor_required || json.two_factor_info) {
      return {
        ok: false,
        needsTwoFactor: true,
        needsApproval: false,
        twoFactor: json.two_factor_info || {},
        error: 'two_factor_required',
        errorCode: 'two_factor_required',
        json,
      };
    }
    if (
      json.challenge ||
      json.message === 'challenge_required' ||
      (res && res.status === 404 && String(res.text || '').trim() === 'Not Found')
    ) {
      const classified = classifyError({ res, json, text: res && res.text, stage: 'legacy_login' });
      return {
        ok: false,
        needsChallenge: true,
        needsApproval: false,
        error: classified.errorCode,
        errorCode: classified.errorCode,
        status: classified.status,
        json,
      };
    }
    const logged = json.logged_in_user || {};
    const headerAuth = res && res.state && res.state.auth;
    const extracted =
      headerAuth && headerAuth.bearer
        ? Session.parseBearerMeta(headerAuth.bearer)
        : extractSessionFromText((res && res.text) || '');
    const dsUserId = (headerAuth && headerAuth.dsUserId) || (extracted && extracted.dsUserId) || (logged.pk && String(logged.pk));
    const sessionid = (extracted && extracted.sessionid) || '';
    if (dsUserId && (headerAuth || sessionid)) {
      const bearer = (headerAuth && headerAuth.bearer) || Session.buildBearer(dsUserId, sessionid);
      const meta = Session.parseBearerMeta(bearer);
      const accepted = Session.isAcceptedSession(meta);
      const rawPic = typeof logged.profile_pic_url === 'string' ? logged.profile_pic_url.trim() : '';
      const picValidator = root.IGCMMedia && root.IGCMMedia.isValidProfilePicUrl;
      const profilePicUrl =
        rawPic && (typeof picValidator !== 'function' || picValidator(rawPic)) ? rawPic : '';
      return {
        ok: accepted,
        bearer,
        dsUserId: meta.dsUserId,
        sessionClientType: meta.sessionClientType,
        profilePicUrl,
        error: accepted ? '' : 'wrong_session_type',
        errorCode: accepted ? '' : 'wrong_session_type',
        json,
      };
    }
    const classified = classifyError({ res, json, text: res && res.text, stage: 'legacy_login' });
    return Object.assign({}, classified, { json });
  }

  async function caaPrepare(username, state) {
    if (root.IGCMUsdid) {
      try {
        await root.IGCMUsdid.register(state);
      } catch {
        // Continue; AAC probe will show whether registration was required.
      }
    }
    const waterfall = crypto.randomUUID();
    const params = {
      is_from_logged_out: false,
      logged_out_user: '',
      qpl_join_id: null,
      family_device_id: state.device.phone_id,
      device_id: state.device.android_device_id,
      offline_experiment_group: 'caa_iteration_v3_perf_ig_4',
      waterfall_id: waterfall,
      logout_source: '',
      show_internal_settings: false,
      last_auto_login_time: 0,
      disable_auto_login: false,
      qe_device_id: state.device.uuid,
      use_auto_login_interstitial: true,
      disable_recursive_auto_login_interstitial: true,
      auto_login_interstitial_experiment_group_name: '',
      is_from_logged_in_switcher: false,
      switcher_logged_in_uid: '',
      account_list: [],
      blocked_uid: [],
      INTERNAL_INFRA_THEME: 'THREE_NEUTRAL_GRAY',
      layered_homepage_experiment_group: 'Deploy: Not in Experiment',
      launched_url: '',
      sim_phone_numbers: [],
      is_from_registration_reminder: false,
    };
    const payload = {
      params: Api.dumps(params),
      _uuid: state.device.uuid,
      bk_client_context: Api.dumps({
        bloks_version: state.device.bloks_versioning_id,
        styles_id: 'instagram',
      }),
      bloks_versioning_id: state.device.bloks_versioning_id,
    };
    const res = await Api.request('/api/v1/bloks/async_action/com.bloks.www.bloks.caa.login.process_client_data_and_redirect/', {
      method: 'POST',
      origin: CONFIG.CAA_ORIGIN,
      body: payload,
      unsigned: true,
      headers: { 'X-FB-Friendly-Name': 'IgApi: bloks/async_action/com.bloks.www.bloks.caa.login.process_client_data_and_redirect/' },
      state,
    });
    try {
      await Api.request('/api/v1/attestation/create_android_keystore/', {
        method: 'POST',
        origin: CONFIG.CAA_ORIGIN,
        body: { app_scoped_device_id: state.device.uuid, key_hash: '' },
        unsigned: true,
        headers: { 'X-FB-Friendly-Name': 'IgApi: attestation/create_android_keystore/' },
        state,
      });
    } catch {
      // Attestation nonce is optional for the first probe.
    }
    const aac = extractAac(res.json);
    if (aac) {
      state.device.caa_aac = aac;
      await Session.saveAccountState(state);
    }
    return { res, aac, aacFound: Boolean(aac), waterfall };
  }

  function bloksActionText(result) {
    const action = result && result.layout && result.layout.bloks_payload && result.layout.bloks_payload.action;
    const blob = [];
    collectStrings(result || {}, blob);
    return (typeof action === 'string' ? action + '\n' : '') + blob.join('\n');
  }

  function extractTwoStepContext(result) {
    if (!result || typeof result !== 'object') return '';
    const direct = findBloksValue(result, 'two_step_verification_context', 0);
    if (typeof direct === 'string' && direct.trim()) return direct.trim();
    return extractBloksContextValue(
      result,
      'com.bloks.www.two_step_verification.entrypoint',
      'two_step_verification_context'
    );
  }

  function isTwoFactorRedirect(result) {
    return /redirect_two_fac|error_2fa_bloks|two_step_verification|two_fac_redirect/i.test(bloksActionText(result));
  }

  async function openTwoStepEntrypoint(state, context) {
    if (!context) return null;
    const payload = {
      client_input_params: {
        device_id: state.device.android_device_id,
        is_whatsapp_installed: 0,
        machine_id: state.device.mid || '',
      },
      server_params: {
        should_fallback_to_sms: 0,
        family_device_id: state.device.phone_id,
        device_id: state.device.android_device_id,
        two_step_verification_context: context,
        flow_source: 'two_factor_login',
      },
    };
    return Api.request('/api/v1/bloks/apps/com.bloks.www.two_step_verification.entrypoint/', {
      method: 'POST',
      body: {
        params: Api.dumps(payload),
        _uuid: state.device.uuid,
        bk_client_context: Api.dumps({
          bloks_version: state.device.bloks_versioning_id,
          styles_id: 'instagram',
        }),
        bloks_versioning_id: state.device.bloks_versioning_id,
      },
      unsigned: true,
      headers: { 'X-FB-Friendly-Name': 'IgApi: bloks/apps/com.bloks.www.two_step_verification.entrypoint/' },
      state,
    });
  }

  async function pollHasBeenAllowed(state, context) {
    const payload = {
      client_input_params: {
        auth_secure_device_id: '',
        block_store_machine_id: '',
        should_trust_device: 1,
        family_device_id: state.device.phone_id,
        device_id: state.device.android_device_id,
        cloud_trust_token: null,
        network_bssid: null,
        machine_id: state.device.mid || '',
      },
      server_params: {
        two_step_verification_context: context,
        flow_source: 'two_factor_login',
        device_id: state.device.android_device_id,
        spectra_reg_login_data: null,
      },
    };
    return Api.request('/api/v1/bloks/async_action/com.bloks.www.two_step_verification.has_been_allowed.async/', {
      method: 'POST',
      body: {
        params: Api.dumps(payload),
        _uuid: state.device.uuid,
        bk_client_context: Api.dumps({
          bloks_version: state.device.bloks_versioning_id,
          styles_id: 'instagram',
        }),
        bloks_versioning_id: state.device.bloks_versioning_id,
      },
      unsigned: true,
      headers: {
        'X-FB-Friendly-Name':
          'IgApi: bloks/async_action/com.bloks.www.two_step_verification.has_been_allowed.async/',
      },
      state,
    });
  }

  const SELECTABLE_TWO_STEP_METHODS = ['totp', 'sms', 'whatsapp', 'backup_codes'];
  const SELECTABLE_TWO_STEP_SET = new Set(SELECTABLE_TWO_STEP_METHODS);
  const FALLBACK_TWO_STEP_METHODS = ['totp', 'sms', 'backup_codes'];
  const METHOD_ALIASES = {
    totp: 'totp',
    authenticator: 'totp',
    authentication_app: 'totp',
    sms: 'sms',
    whatsapp: 'whatsapp',
    backup_codes: 'backup_codes',
    backup_code: 'backup_codes',
    recovery_codes: 'backup_codes',
  };

  function normalizeTwoStepMethod(raw) {
    const key = String(raw || '').trim().toLowerCase();
    const mapped = METHOD_ALIASES[key] || '';
    return SELECTABLE_TWO_STEP_SET.has(mapped) ? mapped : '';
  }

  function extractMaskedHintToken(text) {
    const value = String(text || '').trim();
    if (!value || value.length > 120) return '';
    if (/[(){}\[\]"\\]|com\.bloks|https?:\/\//i.test(value)) return '';
    const match = value.match(/(?:\+[*•\d]{2,}|[A-Za-z0-9._%+-]*[*•]{2,}[A-Za-z0-9._%+-]*(?:@[A-Za-z0-9.*•-]+\.[A-Za-z]{2,})?)/);
    if (!match) return '';
    const token = match[0].trim();
    if (!/[*•]{2,}/.test(token) || token.length > 40) return '';
    // Never leak long unmasked digit sequences.
    if (/\d{5,}/.test(token)) return '';
    return token;
  }

  function extractTwoStepMethods(result) {
    const blob = [];
    collectStrings(result || {}, blob);
    const found = new Map();
    const decoded = blob.map((s) => decodeBloksEscapes(s).trim());

    // Primary: authoritative Bloks method_picker row bindings: (dqa "<id>" "<method>" 0).
    for (let i = 0; i < decoded.length; i++) {
      const item = decoded[i];
      if (!item) continue;
      for (const m of item.matchAll(/\(dqa\s+"[^"]+"\s+"([^"]+)"\s+0\)/g)) {
        const id = normalizeTwoStepMethod(m[1]);
        if (id && !found.has(id)) found.set(id, { id, hint: '' });
      }
    }

    // Fallback: previous standalone token matching if Bloks format changes in the future.
    if (!found.size) {
      for (let i = 0; i < decoded.length; i++) {
        const item = decoded[i];
        if (!item) continue;
        let id = '';
        if (/^(?:totp|sms|whatsapp|backup_codes|backup_code|recovery_codes|authenticator|authentication_app)$/i.test(item)) {
          id = normalizeTwoStepMethod(item);
        } else if (/^com\.bloks\.www\.two_factor_login\.enter_totp_code$/i.test(item)) {
          id = 'totp';
        } else if (/^com\.bloks\.www\.two_factor_login\.enter_backup_code$/i.test(item)) {
          id = 'backup_codes';
        } else {
          const quoted = item.match(/(?:selected_method|method_type|challenge)"?\s*[:=,\s]+\s*"(totp|sms|whatsapp|backup_codes|backup_code|recovery_codes)"/i);
          if (quoted) id = normalizeTwoStepMethod(quoted[1]);
        }
        if (id && !found.has(id)) found.set(id, { id, hint: '' });
      }
    }

    // Attach genuinely masked contact hints (e.g. "+**********35") to sms/whatsapp rows only.
    for (let i = 0; i < decoded.length; i++) {
      const item = decoded[i];
      if (!item) continue;
      const hint = extractMaskedHintToken(item);
      if (!hint) continue;
      if (/^sms\b/i.test(item) && found.has('sms') && !found.get('sms').hint) {
        found.get('sms').hint = hint;
      } else if (/^whatsapp\b/i.test(item) && found.has('whatsapp') && !found.get('whatsapp').hint) {
        found.get('whatsapp').hint = hint;
      } else if (i > 0) {
        // Fallback check on immediately adjacent label (e.g. "SMS" -> "We'll send a code to +**********35").
        for (let j = i - 1; j >= i - 4 && j >= 0; j--) {
          if (/^sms$/i.test(decoded[j]) && found.has('sms') && !found.get('sms').hint) {
            found.get('sms').hint = hint;
            break;
          }
          if (/^whatsapp$/i.test(decoded[j]) && found.has('whatsapp') && !found.get('whatsapp').hint) {
            found.get('whatsapp').hint = hint;
            break;
          }
        }
      }
    }

    if (!found.size) {
      return {
        methods: FALLBACK_TWO_STEP_METHODS.map((id) => ({ id, hint: '' })),
        fallback: true,
      };
    }
    const ordered = SELECTABLE_TWO_STEP_METHODS.filter((id) => found.has(id)).map((id) => found.get(id));
    return { methods: ordered, fallback: false };
  }

  async function openTwoStepMethodPicker(state, context) {
    if (!context) return null;
    const payload = {
      client_input_params: {
        is_whatsapp_installed: 0,
        cloud_trust_token: null,
      },
      server_params: {
        should_fallback_to_sms: 0,
        device_id: state.device.android_device_id,
        two_step_verification_context: context,
        flow_source: 'two_factor_login',
      },
    };
    return Api.request('/api/v1/bloks/apps/com.bloks.www.two_step_verification.method_picker/', {
      method: 'POST',
      body: {
        params: Api.dumps(payload),
        _uuid: state.device.uuid,
        bk_client_context: Api.dumps({
          bloks_version: state.device.bloks_versioning_id,
          styles_id: 'instagram',
        }),
        bloks_versioning_id: state.device.bloks_versioning_id,
      },
      unsigned: true,
      headers: { 'X-FB-Friendly-Name': 'IgApi: bloks/apps/com.bloks.www.two_step_verification.method_picker/' },
      state,
    });
  }

  async function selectTwoStepMethodRequest(state, context, selectedMethod) {
    const payload = {
      client_input_params: {
        selected_method: selectedMethod,
        cloud_trust_token: null,
        network_bssid: null,
      },
      server_params: {
        should_fallback_to_sms: 0,
        device_id: state.device.android_device_id,
        spectra_reg_login_data: null,
        two_step_verification_context: context,
        flow_source: 'two_factor_login',
      },
    };
    return Api.request('/api/v1/bloks/async_action/com.bloks.www.two_step_verification.method_picker.navigation.async/', {
      method: 'POST',
      body: {
        params: Api.dumps(payload),
        _uuid: state.device.uuid,
        bk_client_context: Api.dumps({
          bloks_version: state.device.bloks_versioning_id,
          styles_id: 'instagram',
        }),
        bloks_versioning_id: state.device.bloks_versioning_id,
      },
      unsigned: true,
      headers: {
        'X-FB-Friendly-Name':
          'IgApi: bloks/async_action/com.bloks.www.two_step_verification.method_picker.navigation.async/',
      },
      state,
    });
  }

  function extractScreenIdForApp(result, appName) {
    const text = bloksActionText(result || {});
    if (!text) return '';
    const escaped = String(appName || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = text.match(new RegExp(escaped + '"\\s+\\d+\\s+\\d+\\s+\\d+\\s+"([^"]+)"'));
    return match ? match[1] : '';
  }

  async function openTwoStepCodeEntry(state, context, method, navResult) {
    const app =
      method === 'backup_codes'
        ? 'com.bloks.www.two_factor_login.enter_backup_code'
        : method === 'totp'
          ? 'com.bloks.www.two_factor_login.enter_totp_code'
          : method === 'sms'
            ? 'com.bloks.www.two_step_verification.enter_sms_code'
            : '';
    if (!app) return null;
    const serverParams = {
      two_step_verification_context: context,
      flow_source: 'two_factor_login',
      device_id: state.device.android_device_id,
    };
    const payload = { server_params: serverParams };
    if (method === 'sms') {
      serverParams.opened_from_method_picker = false;
      const screenId = extractScreenIdForApp(navResult, app);
      if (screenId) serverParams.INTERNAL_INFRA_screen_id = screenId;
      payload.client_input_params = { cloud_trust_token: null };
    }
    return Api.request('/api/v1/bloks/apps/' + app + '/', {
      method: 'POST',
      body: {
        params: Api.dumps(payload),
        _uuid: state.device.uuid,
        bk_client_context: Api.dumps({
          bloks_version: state.device.bloks_versioning_id,
          styles_id: 'instagram',
        }),
        bloks_versioning_id: state.device.bloks_versioning_id,
      },
      unsigned: true,
      headers: { 'X-FB-Friendly-Name': 'IgApi: bloks/apps/' + app + '/' },
      state,
    });
  }

  async function getTwoStepMethods() {
    const state = await Session.getOrCreatePendingState();
    const runtime = await Session.loadRuntime();
    const context = (runtime.pending && runtime.pending.twoStepContext) || '';
    if (!context) {
      return {
        ok: false,
        error: 'no_pending_approval',
        errorCode: 'no_pending_approval',
        detail: '',
        methods: [],
      };
    }
    const res = await openTwoStepMethodPicker(state, context);
    if (!res || !res.ok) {
      const bloksError = res && res.json ? extractBloksActionError(res.json, 'method_picker') : null;
      const classified = classifyError({ res, bloksError, stage: 'method_picker' });
      return Object.assign({}, classified, { methods: [] });
    }
    const pickerError = extractBloksActionError(res.json, 'method_picker');
    const extracted = extractTwoStepMethods(res.json || res.text || '');
    if (pickerError && extracted.fallback) {
      const classified = classifyError({ res, bloksError: pickerError, stage: 'method_picker' });
      return Object.assign({}, classified, { methods: [] });
    }
    return {
      ok: true,
      methods: extracted.methods,
      fallback: extracted.fallback,
      status: res.status || 0,
    };
  }

  async function selectTwoStepMethod(rawMethod) {
    const method = normalizeTwoStepMethod(rawMethod);
    if (!method) {
      return {
        ok: false,
        error: 'method_send_failed',
        errorCode: 'method_send_failed',
        detail: '',
      };
    }
    const state = await Session.getOrCreatePendingState();
    const runtime = await Session.loadRuntime();
    const context = (runtime.pending && runtime.pending.twoStepContext) || '';
    if (!context) {
      return {
        ok: false,
        error: 'no_pending_approval',
        errorCode: 'no_pending_approval',
        detail: '',
      };
    }
    const res = await selectTwoStepMethodRequest(state, context, method);
    if (!res || !res.ok) {
      const bloksError = res && res.json ? extractBloksActionError(res.json, 'method_select') : null;
      const classified = classifyError({ res, bloksError, stage: 'method_select' });
      return Object.assign({}, classified, { method });
    }
    const navError = extractBloksActionError(res.json, 'method_select');
    if (navError) {
      const classified = classifyError({ res, bloksError: navError, stage: 'method_select' });
      return Object.assign({}, classified, { method });
    }
    // WhatsApp completes via navigation.async without opening a separate code entry screen.
    if (method === 'backup_codes' || method === 'totp' || method === 'sms') {
      let entryRes = null;
      try {
        entryRes = await openTwoStepCodeEntry(state, context, method, res.json || res.text || '');
      } catch {
        return {
          ok: false,
          error: 'method_send_failed',
          errorCode: 'method_send_failed',
          detail: '',
          method,
        };
      }
      if (!entryRes || !entryRes.ok) {
        const entryBloksError =
          entryRes && entryRes.json ? extractBloksActionError(entryRes.json, 'code_entry') : null;
        const classified = classifyError({ res: entryRes, bloksError: entryBloksError, stage: 'code_entry' });
        return Object.assign({}, classified, { method });
      }
      const entryActionError = extractBloksActionError(entryRes.json, 'code_entry');
      if (entryActionError) {
        const classified = classifyError({ res: entryRes, bloksError: entryActionError, stage: 'code_entry' });
        return Object.assign({}, classified, { method });
      }
    }
    await Session.updateRuntime((latest) => {
      if (!latest.pending) latest.pending = Session.createPendingRuntime();
      latest.pending.twoStepChallenge = method;
    });
    return {
      ok: true,
      method,
      status: res.status || 0,
    };
  }

  async function verifyTwoStepCode(state, context, code, challenge) {
    const normalizedCode = String(code || '').replace(/[\s-]+/g, '');
    const resolvedChallenge =
      normalizeTwoStepMethod(challenge) || (/^\d{8}$/.test(normalizedCode) ? 'backup_codes' : 'totp');
    const payload = {
      client_input_params: {
        auth_secure_device_id: '',
        block_store_machine_id: '',
        code: normalizedCode,
        should_trust_device: 1,
        family_device_id: state.device.phone_id,
        device_id: state.device.android_device_id,
        cloud_trust_token: null,
        network_bssid: null,
        machine_id: state.device.mid || '',
      },
      server_params: {
        should_fallback_to_sms: 0,
        device_id: state.device.android_device_id,
        challenge: resolvedChallenge,
        two_step_verification_context: context,
        flow_source: 'two_factor_login',
      },
    };
    return Api.request('/api/v1/bloks/async_action/com.bloks.www.two_step_verification.verify_code.async/', {
      method: 'POST',
      body: {
        params: Api.dumps(payload),
        _uuid: state.device.uuid,
        bk_client_context: Api.dumps({
          bloks_version: state.device.bloks_versioning_id,
          styles_id: 'instagram',
        }),
        bloks_versioning_id: state.device.bloks_versioning_id,
      },
      unsigned: true,
      headers: {
        'X-FB-Friendly-Name': 'IgApi: bloks/async_action/com.bloks.www.two_step_verification.verify_code.async/',
      },
      state,
    });
  }

  function extractAac(result) {
    const data = result && result.layout && result.layout.bloks_payload && result.layout.bloks_payload.data;
    if (!Array.isArray(data)) return '';
    for (const node of data) {
      const payload = node && node.data;
      if (!payload || payload.key !== 'CAA_ACCOUNT_ACCESS_CONTEXT:aac') continue;
      if (typeof payload.initial === 'string' && payload.initial.trim()) return payload.initial;
      if (typeof payload.initial_lispy === 'string' && payload.initial_lispy) {
        const match = payload.initial_lispy.match(/"((?:\\.|[^"\\])*)"/);
        if (match && match[1]) {
          try {
            const decoded = JSON.parse('"' + match[1] + '"');
            if (decoded) return decoded;
          } catch {
            return match[1];
          }
        }
      }
    }
    const blob = [];
    collectStrings(result, blob);
    const joined = blob.join('\n');
    const marker = joined.match(/CAA_ACCOUNT_ACCESS_CONTEXT:aac[\s\S]{0,400}/);
    if (marker) {
      const jsonMatch = marker[0].match(/\{[^{}]*aac_init_timestamp[^{}]*\}/);
      if (jsonMatch) return jsonMatch[0];
    }
    return '';
  }

  function decodeBloksEscapes(text) {
    return String(text || '')
      .replace(/\\u0025/gi, '%')
      .replace(/\\u003A/gi, ':')
      .replace(/\\\//g, '/');
  }

  function extractBloksLogin(result) {
    const blob = [];
    collectStrings(result || {}, blob);
    const text = decodeBloksEscapes(blob.join('\n'));
    const bearer = extractSessionFromText(text);
    if (bearer && bearer.validFormat) return bearer;
    const sid = text.match(/sessionid=([^;\\"'\s]+)/i);
    const uid = text.match(/ds_user_id=([^;\\"'\s]+)/i) || text.match(/"pk"\s*:\s*"?(\d+)/);
    if (sid && uid) {
      const built = Session.buildBearer(uid[1], sid[1]);
      const meta = Session.parseBearerMeta(built);
      if (meta.validFormat) return Object.assign({ bearer: built }, meta);
    }
    return null;
  }

  function isApprovalDenied(result) {
    const action = result && result.layout && result.layout.bloks_payload && result.layout.bloks_payload.action;
    if (typeof action !== 'string') return false;
    return /com\.bloks\.www\.approve_from_another_device\.xmds\.challenged_device_denied/i.test(action);
  }

  function hasLoginSuccessPayload(result) {
    const action = result && result.layout && result.layout.bloks_payload && result.layout.bloks_payload.action;
    if (typeof action === 'string' && /login_response|IG-Set-Authorization/i.test(action)) return true;
    return /login_response|login_success|IG-Set-Authorization/i.test(bloksActionText(result));
  }

  function extractLoginRouting(result) {
    const blob = [];
    collectStrings(result || {}, blob);
    const text = decodeBloksEscapes(blob.join('\n'));
    const rur = text.match(/ig-set-ig-u-rur[^A-Za-z0-9]{0,16}([A-Za-z0-9,_-]{2,80})/i);
    const claim = text.match(/x-ig-set-www-claim[^h]{0,16}(hmac\.[A-Za-z0-9._-]+)/i);
    return {
      rur: rur ? rur[1] : '',
      wwwClaim: claim ? claim[1] : '',
    };
  }

  function finishExtractedLogin(extracted, source) {
    if (!extracted || !extracted.validFormat) return null;
    if (!Session.isAcceptedSession(extracted)) {
      return {
        ok: false,
        error: 'wrong_session_type',
        sessionClientType: extracted.sessionClientType || null,
      };
    }
    return Object.assign(
      {
        ok: true,
        bearer: extracted.bearer,
        dsUserId: extracted.dsUserId,
        sessionClientType: extracted.sessionClientType,
      },
      extractLoginRouting(source)
    );
  }

  async function caaSendLogin(username, password, encPassword, state, aac, waterfall) {
    const textInputId = crypto.randomUUID().replace(/-/g, '').slice(0, 4) + 'ig';
    const params = {
      client_input_params: {
        blocked_uids: [],
        aac: aac,
        sim_phones: [],
        aymh_accounts: [],
        network_bssid: null,
        secure_family_device_id: '',
        has_granted_read_contacts_permissions: 0,
        auth_secure_device_id: '',
        has_whatsapp_installed: 0,
        password: encPassword,
        sso_token_map_json_string: '',
        block_store_machine_id: '',
        ig_vetted_device_nonces: null,
        cloud_trust_token: null,
        event_flow: 'login_manual',
        password_contains_non_ascii: String(!/^[\x00-\x7F]*$/.test(password)).toLowerCase(),
        client_known_key_hash: '',
        sso_accounts_auth_data: [],
        encrypted_msisdn: '',
        has_granted_read_phone_permissions: 0,
        app_manager_id: '',
        should_show_nested_nta_from_aymh: 0,
        device_id: state.device.android_device_id,
        zero_balance_state: '',
        login_attempt_count: 1,
        machine_id: state.device.mid || '',
        accounts_list: [],
        family_device_id: state.device.phone_id,
        fb_ig_device_id: [],
        device_emails: [],
        try_num: 1,
        lois_settings: { lois_token: '' },
        event_step: 'home_page',
        headers_infra_flow_id: '',
        openid_tokens: {},
        contact_point: username,
      },
      server_params: {
        should_trigger_override_login_2fa_action: 0,
        is_from_logged_out: 0,
        should_trigger_override_login_success_action: 0,
        login_credential_type: 'none',
        server_login_source: 'login',
        waterfall_id: waterfall,
        two_step_login_type: 'one_step_login',
        login_source: 'Login',
        is_platform_login: 0,
        login_entry_point: 'logged_out',
        INTERNAL__latency_qpl_marker_id: 36707139,
        is_from_aymh: 0,
        offline_experiment_group: 'caa_iteration_v3_perf_ig_4',
        is_from_landing_page: 0,
        left_nav_button_action: 'NONE',
        password_text_input_id: textInputId + ':82',
        is_from_empty_password: 0,
        is_from_msplit_fallback: 0,
        ar_event_source: 'login_home_page',
        qe_device_id: state.device.uuid,
        username_text_input_id: textInputId + ':81',
        layered_homepage_experiment_group: 'Deploy: Not in Experiment',
        device_id: state.device.android_device_id,
        login_surface: 'login_home',
        INTERNAL__latency_qpl_instance_id: Date.now(),
        reg_flow_source: 'login_home_native_integration_point',
        is_caa_perf_enabled: 1,
        credential_type: 'password',
        is_from_password_entry_page: 0,
        caller: 'gslr',
        family_device_id: state.device.phone_id,
        is_from_assistive_id: 0,
        access_flow_version: 'pre_mt_behavior',
        is_from_logged_in_switcher: 0,
      },
    };
    const payload = {
      params: Api.dumps(params),
      _uuid: state.device.uuid,
      bk_client_context: Api.dumps({
        bloks_version: state.device.bloks_versioning_id,
        styles_id: 'instagram',
      }),
      bloks_versioning_id: state.device.bloks_versioning_id,
    };
    return Api.request('/api/v1/bloks/async_action/com.bloks.www.bloks.caa.login.async.send_login_request/', {
      method: 'POST',
      origin: CONFIG.CAA_ORIGIN,
      body: payload,
      unsigned: true,
      headers: {
        'X-FB-Friendly-Name':
          'IgApi: bloks/async_action/com.bloks.www.bloks.caa.login.async.send_login_request/',
      },
      state,
    });
  }

  async function clearPendingTwoStep() {
    await Session.updateRuntime((latest) => {
      if (!latest.pending) latest.pending = Session.createPendingRuntime();
      latest.pending.twoStepContext = '';
      latest.pending.twoStepChallenge = '';
    });
  }

  const AVATAR_REFRESH_COOLDOWN_MS = 10 * 60 * 1000;
  const AVATAR_FORCED_COOLDOWN_MS = 60 * 1000;
  const avatarFetchAttempts = new Map();

  async function fetchAccountProfile(accountId, opts) {
    const cleanId = typeof accountId === 'string' ? accountId.trim() : '';
    if (!cleanId) return { ok: false, error: 'account_not_found' };
    const options = opts && typeof opts === 'object' ? opts : {};
    const now = Date.now();
    const lastAttempt = avatarFetchAttempts.get(cleanId) || 0;
    const cooldown = options.force ? AVATAR_FORCED_COOLDOWN_MS : AVATAR_REFRESH_COOLDOWN_MS;
    if (lastAttempt && now - lastAttempt < cooldown) {
      return { ok: false, error: 'cooldown', skipped: true };
    }
    const state = await Session.getAccountState(cleanId);
    if (!state || !state.auth || !state.auth.bearer || !state.auth.dsUserId) {
      return { ok: false, error: 'account_not_found' };
    }
    if (state.health && state.health.blockedReason === 'token_expired') {
      return { ok: false, error: 'token_expired' };
    }
    avatarFetchAttempts.set(cleanId, now);
    try {
      const path =
        '/api/v1/users/' +
        encodeURIComponent(String(state.auth.dsUserId)) +
        '/info/?entry_point=self_profile&from_module=self_profile';
      const res = await Api.request(path, { method: 'GET', accountId: cleanId });
      if (!res || !res.ok || !res.json || typeof res.json.user !== 'object' || !res.json.user) {
        return { ok: false, error: (res && res.error) || 'profile_fetch_failed' };
      }
      const user = res.json.user;
      const rawPic = typeof user.profile_pic_url === 'string' ? user.profile_pic_url.trim() : '';
      const picValidator = root.IGCMMedia && root.IGCMMedia.isValidProfilePicUrl;
      const profilePicUrl =
        rawPic && (typeof picValidator !== 'function' || picValidator(rawPic)) ? rawPic : '';
      if (profilePicUrl && typeof Session.setAccountProfilePic === 'function') {
        await Session.setAccountProfilePic(cleanId, profilePicUrl);
      }
      const returnedUser = typeof user.username === 'string' ? user.username.trim() : '';
      if (returnedUser && !state.username && typeof Session.backfillAccountUsername === 'function') {
        await Session.backfillAccountUsername(cleanId, returnedUser);
      }
      return { ok: true, profilePicUrl, username: returnedUser || state.username || '' };
    } catch {
      return { ok: false, error: 'profile_fetch_failed' };
    }
  }

  async function persistLogin(username, finished) {
    const runtime = await Session.loadRuntime();
    const pendingState = await Session.getOrCreatePendingState();
    const targetAccountId = (runtime.pending && runtime.pending.targetAccountId) || '';
    const apiProfileId =
      (pendingState && typeof pendingState.apiProfileId === 'string' && pendingState.apiProfileId.trim()) || 'default';
    const saved = await Session.promotePendingToAccount(username, finished, targetAccountId, {
      authSource: 'credentials',
      apiProfileId,
    });
    if (!saved || !saved.ok) {
      return saved || { ok: false, error: 'session_save_failed', errorCode: 'session_save_failed' };
    }
    await clearPendingTwoStep();
    fetchAccountProfile(saved.id, { force: true }).catch(() => {});
    return saved;
  }

  async function login(username, password, apiProfileId) {
    await Session.updateRuntime((initialRuntime) => {
      if (!initialRuntime.pending) initialRuntime.pending = Session.createPendingRuntime();
      initialRuntime.pending.twoStepChallenge = '';
    });
    if (typeof Session.setPendingProfile === 'function') {
      await Session.setPendingProfile(apiProfileId || 'default');
    }
    const state = await Session.getOrCreatePendingState();
    const keys = await fetchPasswordKeys(state);
    if (!keys.ok) return keys;
    const encPassword = await root.IGCMPassword.encryptPassword(password, keys.keyId, keys.pub);
    let caa = null;
    try {
      caa = await caaPrepare(username, keys.state);
    } catch {
      caa = null;
    }
    const aac = (caa && caa.aac) || (keys.state.device && keys.state.device.caa_aac) || '';
    if (caa && aac) {
      const sent = await caaSendLogin(username, password, encPassword, keys.state, aac, caa.waterfall);
      const extracted =
        extractBloksLogin(sent.json) ||
        (sent.state && sent.state.auth
          ? Object.assign({ bearer: sent.state.auth.bearer }, Session.parseBearerMeta(sent.state.auth.bearer))
          : null);
      const finished = finishExtractedLogin(extracted, sent.json || sent);
      if (finished && finished.ok) {
        const saved = await persistLogin(username, finished);
        if (!saved || !saved.ok) {
          return Object.assign(
            { ok: false, error: (saved && saved.error) || 'session_save_failed', errorCode: (saved && saved.error) || 'session_save_failed' },
            { caaAttempted: true, caaStatus: sent.status }
          );
        }
        return Object.assign({ caaAttempted: true, caaStatus: sent.status, accountId: saved.id, isUpdate: Boolean(saved.isUpdate) }, finished);
      }
      if (finished && finished.error === 'wrong_session_type') {
        return Object.assign(
          { errorCode: 'wrong_session_type', caaAttempted: true, caaStatus: sent.status },
          finished
        );
      }
      const context = extractTwoStepContext(sent.json || sent);
      if (context || isTwoFactorRedirect(sent.json || sent)) {
        if (context) {
          await Session.updateRuntime((runtime) => {
            if (!runtime.pending) runtime.pending = Session.createPendingRuntime();
            runtime.pending.twoStepContext = context;
            runtime.pending.twoStepChallenge = '';
          });
          try {
            await openTwoStepEntrypoint(keys.state, context);
          } catch {
            // The setup page still asks the user to approve the phone prompt.
          }
        }
        return {
          ok: false,
          needsTwoFactor: true,
          needsApproval: Boolean(context),
          twoFactor: { two_step_verification_context: context || '' },
          error: 'two_factor_required',
          errorCode: 'two_factor_required',
          status: sent.status,
          caaAttempted: true,
          caaSendStatus: sent.status,
        };
      }
      // Stop immediately on transport errors, HTTP failures, or explicit Bloks errors — never double-hit legacy login.
      const bloksError = extractBloksActionError(sent.json, 'login');
      const explicitFallback = isExplicitCaaFallback(sent.json);
      if (!sent.ok || sent.error || bloksError || !explicitFallback) {
        const classified = classifyError({
          res: sent,
          json: sent.json,
          text: sent.text,
          bloksError,
          stage: 'login',
        });
        return Object.assign({}, classified, {
          caaAttempted: true,
          caaStatus: caa && caa.res && caa.res.status,
          caaSendStatus: sent.status || 0,
          caaAac: true,
          caaFallback: explicitFallback,
        });
      }
    }
    const legacy = await loginLegacy(username, password, encPassword, keys.state);
    if (legacy.ok) {
      const saved = await persistLogin(username, legacy);
      if (!saved || !saved.ok) {
        return { ok: false, error: (saved && saved.error) || 'session_save_failed', errorCode: (saved && saved.error) || 'session_save_failed' };
      }
      return Object.assign({ accountId: saved.id, isUpdate: Boolean(saved.isUpdate) }, legacy);
    }
    if (legacy.needsTwoFactor || legacy.needsChallenge) {
      return Object.assign({ needsApproval: false }, legacy);
    }
    return Object.assign(
      {
        caaAttempted: Boolean(caa),
        caaStatus: caa && caa.res && caa.res.status,
        caaAac: Boolean(caa && caa.aac),
      },
      legacy
    );
  }

  async function checkApproval(username) {
    const state = await Session.getOrCreatePendingState();
    const runtime = await Session.loadRuntime();
    const context = (runtime.pending && runtime.pending.twoStepContext) || '';
    if (!context) {
      return {
        ok: false,
        needsApproval: false,
        error: 'no_pending_approval',
        errorCode: 'no_pending_approval',
        detail: '',
      };
    }
    const polled = await pollHasBeenAllowed(state, context);
    const extracted =
      extractBloksLogin(polled.json || polled.text) ||
      (polled.state && polled.state.auth
        ? Object.assign({ bearer: polled.state.auth.bearer }, Session.parseBearerMeta(polled.state.auth.bearer))
        : null);
    const finished = finishExtractedLogin(extracted, polled.json || polled);
    if (finished && finished.ok) {
      const saved = await persistLogin(username, finished);
      await clearPendingTwoStep();
      if (!saved || !saved.ok) {
        return { ok: false, error: (saved && saved.error) || 'session_save_failed', errorCode: (saved && saved.error) || 'session_save_failed' };
      }
      return Object.assign({ accountId: saved.id, isUpdate: Boolean(saved.isUpdate) }, finished);
    }
    if (finished && finished.error === 'wrong_session_type') {
      await clearPendingTwoStep();
      return Object.assign({ errorCode: 'wrong_session_type' }, finished);
    }
    if (hasLoginSuccessPayload(polled.json || polled)) {
      await clearPendingTwoStep();
      return {
        ok: false,
        error: 'session_extract_failed',
        errorCode: 'session_extract_failed',
        detail: '',
        status: polled.status || 0,
      };
    }
    if (isApprovalDenied(polled.json || polled)) {
      await clearPendingTwoStep();
      return {
        ok: false,
        error: 'approval_denied',
        errorCode: 'approval_denied',
        detail: '',
        status: polled.status || 0,
      };
    }
    if (!polled || !polled.ok || polled.error) {
      const classified = classifyError({ res: polled, stage: 'approval' });
      const retryable =
        classified.errorCode === 'rate_limited' ||
        classified.errorCode === 'timeout' ||
        classified.errorCode === 'network_error';
      return Object.assign({}, classified, {
        needsApproval: true,
        needsTwoFactor: true,
        retryable,
      });
    }
    const bloksError = extractBloksActionError(polled.json, 'approval');
    if (bloksError) {
      const classified = classifyError({ res: polled, bloksError, stage: 'approval' });
      if (classified.errorCode === 'two_factor_expired' || classified.errorCode === 'approval_denied') {
        await clearPendingTwoStep();
        return Object.assign({}, classified, { needsApproval: false, needsTwoFactor: false });
      }
      return Object.assign({}, classified, {
        needsApproval: true,
        needsTwoFactor: true,
        retryable: false,
      });
    }
    return {
      ok: false,
      needsApproval: true,
      needsTwoFactor: true,
      error: 'approval_pending',
      errorCode: 'approval_pending',
      detail: '',
      status: polled.status || 0,
    };
  }

  async function loginTwoFactor(username, verificationCode, twoFactor) {
    const state = await Session.getOrCreatePendingState();
    const runtime = await Session.loadRuntime();
    const pendingRt = runtime.pending || Session.createPendingRuntime();
    const context = (twoFactor && twoFactor.two_step_verification_context) || pendingRt.twoStepContext || '';
    if (context && verificationCode) {
      const normalizedCode = String(verificationCode).replace(/[\s-]+/g, '');
      const selected =
        normalizeTwoStepMethod((twoFactor && (twoFactor.selected_method || twoFactor.challenge)) || '') ||
        normalizeTwoStepMethod(pendingRt.twoStepChallenge || '') ||
        (/^\d{8}$/.test(normalizedCode) ? 'backup_codes' : 'totp');
      const verified = await verifyTwoStepCode(state, context, normalizedCode, selected);
      const extracted =
        extractBloksLogin(verified.json || verified.text) ||
        (verified.state && verified.state.auth
          ? Object.assign({ bearer: verified.state.auth.bearer }, Session.parseBearerMeta(verified.state.auth.bearer))
          : null);
      const finished = finishExtractedLogin(extracted, verified.json || verified);
      if (finished && finished.ok) {
        const saved = await persistLogin(username, finished);
        if (!saved || !saved.ok) {
          return { ok: false, error: (saved && saved.error) || 'session_save_failed', errorCode: (saved && saved.error) || 'session_save_failed' };
        }
        return Object.assign({ accountId: saved.id, isUpdate: Boolean(saved.isUpdate) }, finished);
      }
      if (finished && finished.error === 'wrong_session_type') {
        await clearPendingTwoStep();
        return {
          ok: false,
          error: 'wrong_session_type',
          errorCode: 'wrong_session_type',
          detail: '',
          needsTwoFactor: false,
          needsApproval: false,
          sessionClientType: finished.sessionClientType || null,
          status: verified.status || 0,
        };
      }
      if (hasLoginSuccessPayload(verified.json || verified)) {
        await clearPendingTwoStep();
        return {
          ok: false,
          error: 'session_extract_failed',
          errorCode: 'session_extract_failed',
          detail: '',
          needsTwoFactor: false,
          needsApproval: false,
          status: verified.status || 0,
        };
      }
      const bloksError = extractBloksActionError(verified.json, 'verify_code');
      const classified = classifyError({
        res: verified,
        json: verified.json,
        text: verified.text,
        bloksError,
        stage: 'verify_code',
      });
      const expired = classified.errorCode === 'two_factor_expired';
      if (expired) {
        await clearPendingTwoStep();
      }
      // Stay in the Bloks flow — never fall through to legacy accounts/two_factor_login without two_factor_identifier.
      return Object.assign({}, classified, {
        needsTwoFactor: !expired,
        needsApproval: false,
        sessionClientType: (finished && finished.sessionClientType) || null,
        twoFactor: expired
          ? null
          : {
              two_step_verification_context: context,
              selected_method: selected,
            },
      });
    }
    if (!verificationCode) {
      return checkApproval(username);
    }
    const body = {
      verification_code: verificationCode,
      phone_id: state.device.phone_id,
      _csrftoken: 'missing',
      two_factor_identifier: twoFactor.two_factor_identifier,
      username,
      trust_this_device: '1',
      guid: state.device.uuid,
      device_id: state.device.android_device_id,
      waterfall_id: crypto.randomUUID(),
      verification_method: twoFactor.totp_two_factor_on ? '3' : '1',
    };
    const res = await Api.request('/api/v1/accounts/two_factor_login/', {
      method: 'POST',
      body,
      state,
    });
    const finished = finishLoginResponse(res, state);
    if (finished.ok) {
      const saved = await persistLogin(username, finished);
      if (!saved || !saved.ok) {
        return { ok: false, error: (saved && saved.error) || 'session_save_failed', errorCode: (saved && saved.error) || 'session_save_failed' };
      }
      return Object.assign({ accountId: saved.id, isUpdate: Boolean(saved.isUpdate) }, finished);
    }
    return finished;
  }

  async function saveBearer(raw, targetAccountId, apiProfileId) {
    const bearer = Session.normalizeBearer(raw);
    const meta = Session.parseBearerMeta(bearer);
    if (!meta.validFormat) return { ok: false, error: 'invalid_token' };
    if (!Session.isAcceptedSession(meta)) return { ok: false, error: 'wrong_session_type' };
    const runtime = await Session.loadRuntime();
    const resolvedTarget = targetAccountId || (runtime.pending && runtime.pending.targetAccountId) || '';
    const saved = await Session.promotePendingToAccount(
      '',
      { bearer, dsUserId: meta.dsUserId, sessionClientType: meta.sessionClientType, rur: '', wwwClaim: '' },
      resolvedTarget,
      { authSource: 'bearer', apiProfileId: apiProfileId || 'default' }
    );
    if (!saved || !saved.ok) return { ok: false, error: (saved && saved.error) || 'session_save_failed' };
    fetchAccountProfile(saved.id, { force: true }).catch(() => {});
    return { ok: true, accountId: saved.id, isUpdate: Boolean(saved.isUpdate), apiProfileId: saved.apiProfileId || 'default', ...meta };
  }

  // Ask Instagram to end the selected account's session. Returns false when not confirmed.
  async function revokeSession(accountId) {
    let targetId = accountId;
    if (!targetId) {
      const summary = await Session.listAccountsSummary();
      targetId = (summary.features.viewer && summary.features.viewer.accountId) || (summary.accounts[0] && summary.accounts[0].id) || '';
    }
    if (!targetId) return true;
    const state = await Session.getAccountState(targetId);
    if (!state || !state.auth || !state.auth.bearer) return true;
    try {
      const res = await Api.request('/api/v1/accounts/logout/', {
        method: 'POST',
        body: {
          phone_id: state.device.phone_id,
          guid: state.device.uuid,
          device_id: state.device.android_device_id,
          _uuid: state.device.uuid,
        },
        accountId: targetId,
      });
      const json = res.json || {};
      return Boolean((res.ok && json.status === 'ok') || json.message === 'login_required');
    } catch {
      return false;
    }
  }

  async function clearAuth(accountId) {
    let targetId = accountId;
    if (!targetId) {
      const summary = await Session.listAccountsSummary();
      targetId = (summary.features.viewer && summary.features.viewer.accountId) || (summary.accounts[0] && summary.accounts[0].id) || '';
    }
    if (!targetId) return { ok: true, removed: false, remaining: 0 };
    return Session.removeAccount(targetId);
  }

  async function setPaused(paused) {
    await Session.updateSettings((settings) => {
      settings.paused = Boolean(paused);
    });
    const settings = await Session.loadSettings();
    return { ok: true, paused: settings.paused };
  }

  async function startAddAccount() {
    await Session.resetPendingState('');
    return { ok: true };
  }

  async function startReauthAccount(accountId) {
    const state = await Session.getAccountState(accountId);
    if (!state) return { ok: false, error: 'account_not_found' };
    await Session.resetPendingState(accountId);
    return { ok: true, accountId, username: state.username || '' };
  }

  async function getStatus() {
    const summary = await Session.listAccountsSummary();
    const viewer = summary.features.viewer || { enabled: false, accountId: '', active: false, reason: 'unassigned' };
    const viewerAcct = summary.accounts.find((a) => a.id === viewer.accountId) || null;
    const loggedIn = Boolean(viewerAcct && viewerAcct.valid);
    return {
      version: CONFIG.VERSION,
      loggedIn,
      username: loggedIn ? viewerAcct.username : '',
      sessionClientType: viewerAcct ? viewerAcct.sessionClientType : null,
      dsUserId: loggedIn ? viewerAcct.dsUserId : '',
      blockedReason: viewerAcct ? viewerAcct.blockedReason : '',
      lang: summary.lang || 'en',
      theme: summary.theme || 'dark',
      animationsEnabled: summary.animationsEnabled !== false,
      requestDelayMs: summary.requestDelayMs || CONFIG.REQUEST_DELAY_MS || 350,
      paused: Boolean(summary.paused),
      accounts: summary.accounts,
      features: summary.features,
      maxAccounts: summary.maxAccounts,
    };
  }

  root.IGCMAuth = {
    login,
    loginTwoFactor,
    saveBearer,
    clearAuth,
    revokeSession,
    setPaused,
    startAddAccount,
    startReauthAccount,
    getStatus,
    fetchAccountProfile,
    fetchPasswordKeys,
    extractSessionFromText,
    caaPrepare,
    caaSendLogin,
    extractTwoStepContext,
    extractTwoStepMethods,
    extractBloksLogin,
    extractBloksActionError,
    isExplicitCaaFallback,
    cleanBloksErrorText,
    classifyError,
    checkApproval,
    getTwoStepMethods,
    selectTwoStepMethod,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
