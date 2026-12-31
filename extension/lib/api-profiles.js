(function (root) {
  'use strict';

  const CONFIG = root.IGCM_CONFIG || {};
  const DEFAULT_PROFILE_ID = 'default';
  const MIN_DELAY_MS = 150;
  const MAX_DELAY_MS = 5000;

  const DEVICE_PRESETS = {
    pixel7: {
      label: 'Pixel 7 (Android 14)',
      android_api_release: '34/14',
      dpi: '420dpi',
      resolution: '1080x2400',
      manufacturer: 'Google',
      model: 'Pixel 7',
      device: 'panther',
      chipset: 'panther',
      locale: 'en_US',
    },
    pixel8: {
      label: 'Pixel 8 (Android 14)',
      android_api_release: '34/14',
      dpi: '420dpi',
      resolution: '1080x2400',
      manufacturer: 'Google',
      model: 'Pixel 8',
      device: 'shiba',
      chipset: 'shiba',
      locale: 'en_US',
    },
    s24u: {
      label: 'Galaxy S24 Ultra (Android 14)',
      android_api_release: '34/14',
      dpi: '480dpi',
      resolution: '1440x3120',
      manufacturer: 'Samsung',
      model: 'SM-S928B',
      device: 'e3q',
      chipset: 'qcom',
      locale: 'en_US',
    },
    op12: {
      label: 'OnePlus 12 (Android 14)',
      android_api_release: '34/14',
      dpi: '560dpi',
      resolution: '1440x3168',
      manufacturer: 'OnePlus',
      model: 'CPH2581',
      device: 'OP5929L1',
      chipset: 'qcom',
      locale: 'en_US',
    },
    mi14: {
      label: 'Xiaomi 14 (Android 14)',
      android_api_release: '34/14',
      dpi: '440dpi',
      resolution: '1200x2670',
      manufacturer: 'Xiaomi',
      model: '23127PN0CG',
      device: 'houji',
      chipset: 'qcom',
      locale: 'en_US',
    },
  };

  function cleanStr(val, maxLen) {
    if (val === undefined || val === null) return '';
    const s = String(val).replace(/[\r\n]+/g, ' ').trim();
    return maxLen ? s.slice(0, maxLen) : s;
  }

  function clampDelay(val, fallback) {
    const num = Number(val);
    const base = Number.isFinite(fallback) ? fallback : CONFIG.REQUEST_DELAY_MS || 350;
    if (!Number.isFinite(num) || num <= 0) return Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, Math.round(base)));
    return Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, Math.round(num)));
  }

  function parseUserAgent(uaString) {
    const raw = cleanStr(uaString, 600);
    if (!raw) return null;
    const match = raw.match(
      /Instagram\s+([^\s]+)\s+Android\s+\(([^;]+);\s*([^;]+);\s*([^;]+);\s*([^;]+);\s*([^;]+);\s*([^;]+);\s*([^;]+);\s*([^;]+);\s*([^)]+)\)/i
    );
    if (!match) return null;
    return {
      app_version: cleanStr(match[1], 40),
      android_api_release: cleanStr(match[2], 32),
      dpi: cleanStr(match[3], 24),
      resolution: cleanStr(match[4], 32),
      manufacturer: cleanStr(match[5], 48),
      model: cleanStr(match[6], 64),
      device: cleanStr(match[7], 48),
      chipset: cleanStr(match[8], 48),
      locale: cleanStr(match[9], 24),
      version_code: cleanStr(match[10], 24),
    };
  }

  function assembleUserAgent(parts) {
    const p = parts && typeof parts === 'object' ? parts : {};
    const def = getDefaultUaParts();
    const appVer = cleanStr(p.app_version, 40) || def.app_version;
    const androidRel = cleanStr(p.android_api_release, 32) || def.android_api_release;
    const dpi = cleanStr(p.dpi, 24) || def.dpi;
    const res = cleanStr(p.resolution, 32) || def.resolution;
    const manuf = cleanStr(p.manufacturer, 48) || def.manufacturer;
    const model = cleanStr(p.model, 64) || def.model;
    const device = cleanStr(p.device, 48) || def.device;
    const chipset = cleanStr(p.chipset, 48) || def.chipset;
    const locale = cleanStr(p.locale, 24) || def.locale;
    const verCode = cleanStr(p.version_code, 24) || def.version_code;
    return (
      'Instagram ' +
      appVer +
      ' Android (' +
      androidRel +
      '; ' +
      dpi +
      '; ' +
      res +
      '; ' +
      manuf +
      '; ' +
      model +
      '; ' +
      device +
      '; ' +
      chipset +
      '; ' +
      locale +
      '; ' +
      verCode +
      ')'
    );
  }

  function getDefaultUaParts() {
    const parsed = CONFIG.USER_AGENT ? parseUserAgent(CONFIG.USER_AGENT) : null;
    if (parsed) return parsed;
    const dev = CONFIG.DEVICE || {};
    return {
      app_version: cleanStr(CONFIG.APP_VERSION, 40) || '459.1.0.56.68',
      version_code: cleanStr(CONFIG.VERSION_CODE, 24) || '1141577496',
      android_api_release:
        (dev.android_version && dev.android_release
          ? dev.android_version + '/' + dev.android_release
          : '34/14'),
      dpi: cleanStr(dev.dpi, 24) || '420dpi',
      resolution: cleanStr(dev.resolution, 32) || '1080x2400',
      manufacturer: cleanStr(dev.manufacturer, 48) || 'Google',
      model: cleanStr(dev.model, 64) || 'Pixel 8',
      device: cleanStr(dev.device, 48) || 'shiba',
      chipset: cleanStr(dev.cpu, 48) || 'shiba',
      locale: cleanStr(dev.locale, 24) || 'en_US',
    };
  }

  function createDefaultProfile() {
    return {
      id: DEFAULT_PROFILE_ID,
      name: 'Default',
      isBuiltin: true,
      uaParts: getDefaultUaParts(),
      headers: {
        x_ig_app_id: cleanStr(CONFIG.ANDROID_IG_APP_ID, 40) || '567067343352427',
        bloks_version_id: cleanStr(CONFIG.BLOKS_VERSION_ID, 128),
        accept_language: 'en-US',
        connection_type: 'WIFI',
        mid: '',
        rur: '',
        www_claim: '',
      },
      ids: {
        android_id: '',
        device_id: '',
        family_device_id: '',
      },
      requestDelayMs: clampDelay(CONFIG.REQUEST_DELAY_MS, 350),
      updatedAt: 0,
    };
  }

  function normalizeProfile(raw, existingId) {
    const def = createDefaultProfile();
    const src = raw && typeof raw === 'object' ? raw : {};
    const idCandidate = cleanStr(existingId || src.id, 80);
    const id = idCandidate === DEFAULT_PROFILE_ID ? DEFAULT_PROFILE_ID : idCandidate || 'prof_' + generateShortId();
    const isBuiltin = id === DEFAULT_PROFILE_ID;
    const rawUa = src.uaParts && typeof src.uaParts === 'object' ? src.uaParts : {};
    const rawHdr = src.headers && typeof src.headers === 'object' ? src.headers : {};
    const rawIds = src.ids && typeof src.ids === 'object' ? src.ids : {};

    const uaParts = {
      app_version: cleanStr(rawUa.app_version, 40) || def.uaParts.app_version,
      version_code: cleanStr(rawUa.version_code, 24) || def.uaParts.version_code,
      android_api_release: cleanStr(rawUa.android_api_release, 32) || def.uaParts.android_api_release,
      dpi: cleanStr(rawUa.dpi, 24) || def.uaParts.dpi,
      resolution: cleanStr(rawUa.resolution, 32) || def.uaParts.resolution,
      manufacturer: cleanStr(rawUa.manufacturer, 48) || def.uaParts.manufacturer,
      model: cleanStr(rawUa.model, 64) || def.uaParts.model,
      device: cleanStr(rawUa.device, 48) || def.uaParts.device,
      chipset: cleanStr(rawUa.chipset, 48) || def.uaParts.chipset,
      locale: cleanStr(rawUa.locale, 24) || def.uaParts.locale,
    };

    return {
      id,
      name: isBuiltin ? 'Default' : cleanStr(src.name, 48) || uaParts.model || 'Custom Profile',
      isBuiltin,
      uaParts,
      headers: {
        x_ig_app_id: cleanStr(rawHdr.x_ig_app_id, 40) || def.headers.x_ig_app_id,
        bloks_version_id: cleanStr(rawHdr.bloks_version_id, 128) || def.headers.bloks_version_id,
        accept_language: cleanStr(rawHdr.accept_language, 32) || def.headers.accept_language,
        connection_type: cleanStr(rawHdr.connection_type, 24) || def.headers.connection_type,
        mid: cleanStr(rawHdr.mid, 128),
        rur: cleanStr(rawHdr.rur, 256),
        www_claim: cleanStr(rawHdr.www_claim, 256),
      },
      ids: {
        android_id: cleanStr(rawIds.android_id, 64),
        device_id: cleanStr(rawIds.device_id, 80),
        family_device_id: cleanStr(rawIds.family_device_id, 80),
      },
      requestDelayMs: clampDelay(src.requestDelayMs, def.requestDelayMs),
      updatedAt: Number(src.updatedAt) || 0,
    };
  }

  function generateShortId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  }

  function unquoteShell(str) {
    const s = String(str || '').trim();
    if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) {
      return s.slice(1, -1);
    }
    return s;
  }

  function extractHeaderMapFromCurl(raw) {
    const headers = {};
    let ua = '';
    const hdrRe = /(?:-H|--header)\s+('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|\S+)/gi;
    let m;
    while ((m = hdrRe.exec(raw)) !== null) {
      const pair = unquoteShell(m[1]).replace(/\\"/g, '"').replace(/\\'/g, "'");
      const colon = pair.indexOf(':');
      if (colon <= 0) continue;
      const key = pair.slice(0, colon).trim().toLowerCase();
      const val = pair.slice(colon + 1).trim();
      if (!key) continue;
      headers[key] = val;
      if (key === 'user-agent') ua = val;
    }
    const uaRe = /(?:-A|--user-agent)\s+('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|\S+)/i;
    const uaFlag = raw.match(uaRe);
    if (uaFlag && !ua) {
      ua = unquoteShell(uaFlag[1]).replace(/\\"/g, '"').replace(/\\'/g, "'");
    }
    return { headers, ua };
  }

  function extractHeaderMapFromRawText(raw) {
    const headers = {};
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(':') || /^(?:GET|POST|PUT|DELETE|HEAD|OPTIONS|PATCH)\s+/i.test(trimmed)) {
        continue;
      }
      const colon = trimmed.indexOf(':');
      if (colon <= 0) continue;
      const key = trimmed.slice(0, colon).trim().toLowerCase();
      if (!/^[a-z0-9-]+$/.test(key)) continue;
      headers[key] = trimmed.slice(colon + 1).trim();
    }
    return headers;
  }

  function parseSmartImport(rawInput) {
    const raw = typeof rawInput === 'string' ? rawInput.trim() : '';
    if (!raw) {
      return { ok: false, error: 'empty_input', format: '', uaParts: null, headers: {}, ids: {}, detectedBearer: false };
    }

    const detectedBearer = /Bearer\s+IGT:2:[A-Za-z0-9+/=_-]+/i.test(raw) || /\bIGT:2:[A-Za-z0-9+/=_-]+/i.test(raw);
    let format = 'headers';
    let uaString = '';
    const hdr = {};
    const ids = {};
    let parsedCount = 0;

    // 1. Check JSON (instagrapi settings.json or our own safe template)
    if (raw.startsWith('{') && raw.endsWith('}')) {
      try {
        const json = JSON.parse(raw);
        if (json && typeof json === 'object') {
          format = json.format === 'iwm_api_profile_template' ? 'template' : 'instagrapi_json';
          const outUa = {};

          if (json.uaParts && typeof json.uaParts === 'object') {
            Object.assign(outUa, json.uaParts);
            parsedCount += Object.keys(json.uaParts).length;
          }
          if (typeof json.user_agent === 'string') {
            uaString = json.user_agent;
          } else if (json.device_settings && typeof json.device_settings === 'object') {
            const ds = json.device_settings;
            if (ds.app_version) outUa.app_version = cleanStr(ds.app_version, 40);
            if (ds.version_code) outUa.version_code = cleanStr(ds.version_code, 24);
            if (ds.android_version && ds.android_release) {
              outUa.android_api_release = cleanStr(ds.android_version + '/' + ds.android_release, 32);
            }
            if (ds.dpi) outUa.dpi = cleanStr(ds.dpi, 24);
            if (ds.resolution) outUa.resolution = cleanStr(ds.resolution, 32);
            if (ds.manufacturer) outUa.manufacturer = cleanStr(ds.manufacturer, 48);
            if (ds.model) outUa.model = cleanStr(ds.model, 64);
            if (ds.device) outUa.device = cleanStr(ds.device, 48);
            if (ds.cpu) outUa.chipset = cleanStr(ds.cpu, 48);
            if (json.locale) outUa.locale = cleanStr(json.locale, 24);
            parsedCount += Object.keys(outUa).length;
          }
          const parsedUa = uaString ? parseUserAgent(uaString) : null;
          const uaParts = Object.assign({}, parsedUa || {}, outUa);
          if (parsedUa) parsedCount += 10;

          if (json.uuids && typeof json.uuids === 'object') {
            if (json.uuids.android_device_id) {
              ids.android_id = cleanStr(json.uuids.android_device_id, 64);
              parsedCount++;
            }
            if (json.uuids.uuid) {
              ids.device_id = cleanStr(json.uuids.uuid, 80);
              parsedCount++;
            }
            if (json.uuids.phone_id) {
              ids.family_device_id = cleanStr(json.uuids.phone_id, 80);
              parsedCount++;
            }
          }
          if (json.headers && typeof json.headers === 'object') {
            const jh = json.headers;
            if (jh.x_ig_app_id) { hdr.x_ig_app_id = cleanStr(jh.x_ig_app_id, 40); parsedCount++; }
            if (jh.bloks_version_id) { hdr.bloks_version_id = cleanStr(jh.bloks_version_id, 128); parsedCount++; }
            if (jh.accept_language) { hdr.accept_language = cleanStr(jh.accept_language, 32); parsedCount++; }
            if (jh.connection_type) { hdr.connection_type = cleanStr(jh.connection_type, 24); parsedCount++; }
          }
          if (json.bloks_versioning_id) { hdr.bloks_version_id = cleanStr(json.bloks_versioning_id, 128); parsedCount++; }
          if (json.mid) { hdr.mid = cleanStr(json.mid, 128); parsedCount++; }
          if (json.ig_u_rur) { hdr.rur = cleanStr(json.ig_u_rur, 256); parsedCount++; }
          if (json.ig_www_claim) { hdr.www_claim = cleanStr(json.ig_www_claim, 256); parsedCount++; }
          if (json.accept_language) { hdr.accept_language = cleanStr(json.accept_language, 32); parsedCount++; }

          const delayRaw = json.requestDelayMs !== undefined ? json.requestDelayMs : json.delay_ms;
          const requestDelayMs = delayRaw !== undefined ? clampDelay(delayRaw, 350) : null;

          // Explicitly ignore cookies, sessionid, csrftoken, authorization_data tokens.
          const hasUa = Object.keys(uaParts).length > 0;
          if (!parsedCount && !hasUa) {
            return { ok: false, error: 'nothing_parsed', format, uaParts: null, headers: {}, ids: {}, detectedBearer };
          }
          return {
            ok: true,
            format,
            name: cleanStr(json.name, 48) || (uaParts.model ? cleanStr(uaParts.model, 48) : ''),
            uaParts: hasUa ? uaParts : null,
            headers: hdr,
            ids,
            requestDelayMs,
            detectedBearer,
            parsedCount,
          };
        }
      } catch {
        // Fall through to header/cURL parsing.
      }
    }

    // 2. cURL command vs Raw HTTP headers
    let map;
    if (/^\s*curl\b/i.test(raw) || /(?:-H|--header)\s+['"]/i.test(raw)) {
      format = 'curl';
      const extracted = extractHeaderMapFromCurl(raw);
      map = extracted.headers;
      uaString = extracted.ua || map['user-agent'] || '';
    } else {
      format = 'headers';
      map = extractHeaderMapFromRawText(raw);
      uaString = map['user-agent'] || '';
    }

    const uaParts = uaString ? parseUserAgent(uaString) : null;
    if (uaParts) parsedCount += 10;

    // Never import cookies, authorization/Bearer tokens, or ds_user_id into an API profile.
    const mapHeader = (rawKey, targetObj, targetKey, maxLen) => {
      if (map[rawKey]) {
        targetObj[targetKey] = cleanStr(map[rawKey], maxLen);
        parsedCount++;
      }
    };
    mapHeader('x-ig-app-id', hdr, 'x_ig_app_id', 40);
    mapHeader('x-bloks-version-id', hdr, 'bloks_version_id', 128);
    mapHeader('accept-language', hdr, 'accept_language', 32);
    mapHeader('x-ig-connection-type', hdr, 'connection_type', 24);
    mapHeader('x-mid', hdr, 'mid', 128);
    mapHeader('ig-u-rur', hdr, 'rur', 256);
    mapHeader('x-ig-www-claim', hdr, 'www_claim', 256);
    mapHeader('x-ig-android-id', ids, 'android_id', 64);
    mapHeader('x-ig-device-id', ids, 'device_id', 80);
    mapHeader('x-ig-family-device-id', ids, 'family_device_id', 80);

    // Also allow bare User-Agent line without header name.
    if (!uaParts && !parsedCount) {
      const bareUa = parseUserAgent(raw);
      if (bareUa) {
        return {
          ok: true,
          format: 'user_agent',
          name: bareUa.model || '',
          uaParts: bareUa,
          headers: {},
          ids: {},
          requestDelayMs: null,
          detectedBearer,
          parsedCount: 10,
        };
      }
      return { ok: false, error: 'nothing_parsed', format, uaParts: null, headers: {}, ids: {}, detectedBearer };
    }

    return {
      ok: true,
      format,
      name: (uaParts && uaParts.model) || '',
      uaParts,
      headers: hdr,
      ids,
      requestDelayMs: null,
      detectedBearer,
      parsedCount,
    };
  }

  // Strictly strips mid, rur, www_claim, android_id, device_id, family_device_id, cookies, tokens.
  function exportSafeTemplate(profile) {
    const p = normalizeProfile(profile, profile && profile.id);
    return {
      format: 'iwm_api_profile_template',
      version: 1,
      name: p.isBuiltin ? 'Default' : p.name,
      uaParts: Object.assign({}, p.uaParts),
      user_agent: assembleUserAgent(p.uaParts),
      headers: {
        x_ig_app_id: p.headers.x_ig_app_id,
        bloks_version_id: p.headers.bloks_version_id,
        accept_language: p.headers.accept_language,
        connection_type: p.headers.connection_type,
      },
      requestDelayMs: p.requestDelayMs,
    };
  }

  function sanitizeDiagPath(rawPath) {
    const s = String(rawPath || '');
    const noQuery = s.split('?')[0].split('#')[0];
    let pathname = noQuery;
    try {
      if (/^https?:/i.test(noQuery)) {
        pathname = new URL(noQuery).pathname;
      }
    } catch {
      // fall through
    }
    // Redact composite IDs (mediaId_ownerId) and standalone numeric IDs (6+ digits).
    return pathname.replace(/\/(?:\d+(?:_\d+)+|\d{6,})(?=\/|$)/g, '/{id}').slice(0, 80);
  }

  function formatSanitizedDiagnostics(entries, meta) {
    const list = Array.isArray(entries) ? entries : [];
    const safeRecent = list.slice(-60).map((e) => ({
      ts: Number(e && e.ts) || 0,
      role: cleanStr(e && e.role, 16) || 'api',
      method: cleanStr(e && e.method, 8) || 'GET',
      path: sanitizeDiagPath(e && e.path),
      status: Number(e && e.status) || 0,
      error: cleanStr(e && e.error, 40),
      masked404: Boolean(e && e.masked404),
      cooldownMs: Number(e && e.cooldownMs) || 0,
    }));
    return {
      version: cleanStr(meta && meta.version, 24) || CONFIG.VERSION || '5.0.0',
      exportedAt: new Date().toISOString(),
      accountCount: Number(meta && meta.accountCount) || 0,
      profileCount: Number(meta && meta.profileCount) || 1,
      recent: safeRecent,
    };
  }

  root.IGCMApiProfiles = {
    DEFAULT_PROFILE_ID,
    MIN_DELAY_MS,
    MAX_DELAY_MS,
    DEVICE_PRESETS,
    clampDelay,
    parseUserAgent,
    assembleUserAgent,
    getDefaultUaParts,
    createDefaultProfile,
    normalizeProfile,
    parseSmartImport,
    exportSafeTemplate,
    sanitizeDiagPath,
    formatSanitizedDiagnostics,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
