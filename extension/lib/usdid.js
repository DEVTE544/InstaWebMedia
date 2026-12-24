(function (root) {
  'use strict';

  function b64u(bytes) {
    let s = '';
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function b64(bytes) {
    let s = '';
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
    return btoa(s);
  }

  function derFromRawEcdsa(raw) {
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    const r = trimInt(bytes.slice(0, 32));
    const s = trimInt(bytes.slice(32));
    const body = new Uint8Array(2 + r.length + 2 + s.length);
    body[0] = 0x02;
    body[1] = r.length;
    body.set(r, 2);
    body[2 + r.length] = 0x02;
    body[3 + r.length] = s.length;
    body.set(s, 4 + r.length);
    const out = new Uint8Array(2 + body.length);
    out[0] = 0x30;
    out[1] = body.length;
    out.set(body, 2);
    return out;
  }

  function trimInt(bytes) {
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i++;
    let out = bytes.slice(i);
    if (out[0] & 0x80) {
      const padded = new Uint8Array(out.length + 1);
      padded.set(out, 1);
      out = padded;
    }
    return out;
  }

  async function sha256(bytes) {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  }

  async function ensureIdentity(state) {
    if (state.device.usdid && state.device.usdidJwk) return state.device;
    const key = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', key.privateKey);
    const spki = new Uint8Array(await crypto.subtle.exportKey('spki', key.publicKey));
    const kid = b64u(await sha256(new TextEncoder().encode(b64(spki))));
    state.device.usdid = crypto.randomUUID();
    state.device.usdidJwk = jwk;
    state.device.usdidSpki = b64(spki);
    state.device.usdidKid = kid;
    state.device.usdidRegistered = false;
    await root.IGCMSession.saveSessionState(state);
    return state.device;
  }

  async function signDer(state, message) {
    const key = await crypto.subtle.importKey(
      'jwk',
      state.device.usdidJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign']
    );
    const raw = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(message));
    return derFromRawEcdsa(raw);
  }

  async function registrationToken(state) {
    await ensureIdentity(state);
    const now = Math.floor(Date.now() / 1000);
    const payloadObj = {
      sub: state.device.usdid,
      iat: now,
      aud: root.IGCM_CONFIG.ANDROID_IG_APP_ID,
      exp: now + 3600,
      pub: state.device.usdidSpki,
      alg: 'ES256',
    };
    const protectedObj = {
      typ: 'JWT',
      alg: 'ES256',
      kid: state.device.usdidKid,
      aid: root.IGCM_CONFIG.ANDROID_IG_APP_ID,
      ver: '1',
    };
    const payload = b64u(new TextEncoder().encode(JSON.stringify(payloadObj)));
    const protectedHeader = b64u(new TextEncoder().encode(JSON.stringify(protectedObj)));
    const signature = b64u(await signDer(state, protectedHeader + '.' + payload));
    const token = {
      payload,
      signatures: [{ protected: protectedHeader, signature }],
    };
    return b64u(new TextEncoder().encode(JSON.stringify(token)));
  }

  async function register(state) {
    await ensureIdentity(state);
    if (state.device.usdidRegistered) return true;
    const token = await registrationToken(state);
    const body = {
      method: 'post',
      pretty: 'false',
      format: 'json',
      server_timestamps: 'true',
      locale: 'user',
      fb_api_req_friendly_name: 'IGUSDIDRegistrationMutation',
      enable_canonical_naming: 'true',
      enable_canonical_variable_overrides: 'true',
      enable_canonical_naming_ambiguous_type_prefixing: 'true',
      variables: JSON.stringify({
        input: {
          usdid_token: { sensitive_string_value: token },
          fdid: { sensitive_string_value: state.device.phone_id },
        },
      }),
      purpose: 'fetch',
      client_doc_id: '124930351917786857261002920888',
    };
    const res = await root.IGCMApi.request('https://b.i.instagram.com/graphql_www', {
      method: 'POST',
      body,
      unsigned: true,
      headers: {
        'X-FB-Friendly-Name': 'IGUSDIDRegistrationMutation',
        'X-Client-Doc-Id': '124930351917786857261002920888',
        'X-Root-Field-Name': 'usdid_registration',
        'X-Graphql-Client-Library': 'pando',
      },
      state,
    });
    const data = (res.json && res.json.data) || {};
    const registration = Object.keys(data)
      .filter((key) => key.includes('usdid_registration'))
      .map((key) => data[key])
      .find((value) => value && typeof value === 'object');
    state.device.usdidRegistered = Boolean(registration && registration.success);
    await root.IGCMSession.saveSessionState(state);
    return state.device.usdidRegistered;
  }

  root.IGCMUsdid = { ensureIdentity, register };
})(typeof globalThis !== 'undefined' ? globalThis : self);
