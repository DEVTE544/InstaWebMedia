// Frozen legacy userscript (v3.3.0). New development lives in /extension.
// ==UserScript==
// @name         InstaWebMedia - Show Instagram Comment Images & Media
// @name:ar      InstaWebMedia - إظهار صور ووسائط تعليقات إنستغرام
// @namespace    https://github.com/DEVTE544/InstaWebMedia
// @homepageURL  https://github.com/DEVTE544/InstaWebMedia
// @supportURL   https://github.com/DEVTE544/InstaWebMedia/issues
// @updateURL    https://github.com/DEVTE544/InstaWebMedia/releases/latest/download/InstaWebMedia.user.js
// @downloadURL  https://github.com/DEVTE544/InstaWebMedia/releases/latest/download/InstaWebMedia.user.js
// @version      3.3.0
// @description  Restores and renders comment photos, GIFs, and media on Instagram Web using the Android comments endpoint (i.instagram.com) with isolated Bearer IGT:2 authentication, pagination, and a built-in settings modal.
// @description:ar إظهار الصور والوسائط داخل تعليقات إنستغرام على الويب عبر نقطة تعليقات الأندرويد (i.instagram.com) مع توكن Bearer IGT:2 معزول عن كوكيز المتصفح، ودعم ترقيم الصفحات وواجهة إعدادات محلية.
// @author       Gemini
// @match        https://www.instagram.com/*
// @match        https://instagram.com/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=instagram.com
// @grant        unsafeWindow
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @connect      i.instagram.com
// @connect      www.instagram.com
// @connect      api.github.com
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  const win = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  // ============================================================================
  // 1. CONFIGURATION & CONSTANTS
  // ============================================================================
  const CONFIG = {
    VERSION: '3.3.0',
    DEFAULT_LANG: 'en',
    GITHUB_LATEST_API: 'https://api.github.com/repos/DEVTE544/InstaWebMedia/releases/latest',
    DOWNLOAD_URL: 'https://github.com/DEVTE544/InstaWebMedia/releases/latest/download/InstaWebMedia.user.js',
    RELEASES_URL: 'https://github.com/DEVTE544/InstaWebMedia/releases/latest',
    UPDATE_CHECK_INTERVAL_MS: 12 * 60 * 60 * 1000,
    ANDROID_ORIGIN: 'https://i.instagram.com',
    ANDROID_IG_APP_ID: '567067343352427',
    ANDROID_CAPABILITIES: '3brTv10i',
    ANDROID_USER_AGENT:
      'Instagram 459.1.0.56.68 Android (34/14; 420dpi; 1080x2400; Google; Pixel 8; shiba; shiba; en_US; 1141577496)',
    STORAGE_KEY_BEARER: 'igcm_android_bearer_v1',
    STORAGE_KEY_ONBOARDED: 'igcm_onboarded_v1',
    STORAGE_KEY_LAST_UPDATE_CHECK: 'igcm_last_update_check_v1',
    STORAGE_KEY_SKIPPED_VERSION: 'igcm_skipped_version_v1',
    STORAGE_KEY_LANG: 'igcm_ui_lang_v1',
    MAX_CACHE_SIZE: 3000,
    MAX_PAGES_PER_POST: 6,
    OBSERVER_DEBOUNCE_MS: 150,
    MAX_CONCURRENT_FETCHES: 1,
    REQUEST_DELAY_MS: 350,
    REQUEST_TIMEOUT_MS: 15000,
    RATE_LIMIT_COOLDOWN_MS: 60000,
    DEBUG: true,
  };

  // Multi-language placeholder strings shown by Instagram Web for comment media
  const PLACEHOLDER_TEXTS = new Set([
    'الصورة متوفرة على التطبيق',
    'الصوره متوفرة على التطبيق',
    'الصورة غير متوفرة',
    'الفيديو متوفر على التطبيق',
    'الوسائط متوفرة على التطبيق',
    'photo available on the app',
    'photo available in the app',
    'photo unavailable',
    'image available on the app',
    'image available in the app',
    'media available on the app',
    'media available in the app',
    'video available on the app',
    'video available in the app',
    'foto disponible en la app',
    'photo disponible sur l’application',
    "photo disponible sur l'application",
    'foto in der app verfügbar',
    'foto disponível no app',
    "foto disponibile nell'app",
    'fotoğraf uygulamada mevcut',
    'фото доступно в приложении',
  ]);

  const PLACEHOLDER_REGEX =
    /^(?:الصور[ةه]|الفيديو|الوسائط)\s+(?:متوفر[ةه]?\s+(?:على|في)\s+التطبيق|غير\s+متوفر[ةه]?)$|^(?:photo|image|media|video)\s+(?:available\s+(?:on|in)\s+(?:the\s+)?app|unavailable)\.?$/i;

  const SHORTCODE_ALPHABET =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

  const DEEP_SCAN_SKIP_KEYS = new Set([
    'user',
    'preview_child_comments',
    'child_comments',
    'other_preview_users',
    'fallback_user_info',
    'caption',
    'owner',
    'profile_pic_url',
    'hd_profile_pic_url_info',
    'hd_profile_pic_versions',
  ]);

  // ============================================================================
  // 2. STATE, BOUNDED CACHES & CIRCUIT BREAKER
  // ============================================================================
  /** @type {Map<string, { type: 'image'|'video', url: string, poster?: string, width?: number, height?: number, alt?: string }>} */
  const commentMediaCache = new Map();

  /** @type {Map<string, string>} shortcode -> media_id */
  const shortcodeToMediaId = new Map();

  /** @type {Map<string, Promise<any>>} */
  const pendingCommentFetches = new Map();

  /** @type {Map<string, Promise<any>>} */
  const pendingPostFetches = new Map();

  /**
   * @type {Map<string, { initialFetched: boolean, nextMinId: string|null, pagesFetched: number, exhausted: boolean, seenCommentIds: Set<string>, fetchedChildParents: Set<string> }>}
   */
  const postStateMap = new Map();

  /** @type {Set<string>} */
  const emptyCheckedComments = new Set();

  /** @type {WeakSet<HTMLElement>} */
  const processedNodes = new WeakSet();

  let apiBlockedReason = null; // null | 'missing_token' | 'token_expired' | 'rate_limited' | 'network_error'
  let rateLimitUntil = 0;
  let consecutiveFailures = 0;
  let hasAutoPromptedExpired = false;
  let lastUpdateToastInfo = null;

  let activeFetchCount = 0;
  let lastRequestTimestamp = 0;
  const fetchQueue = [];

  function log(...args) {
    if (CONFIG.DEBUG) {
      console.info('[IG-Comment-Media]', ...args);
    }
  }

  function warnOnce(reason, detail) {
    if (apiBlockedReason === reason) return;
    apiBlockedReason = reason;
    console.warn(`[IG-Comment-Media] API paused (${reason}).`, detail || '');
  }

  function cacheSet(map, key, value) {
    if (!key || !value) return;
    const strKey = String(key);
    if (map.size >= CONFIG.MAX_CACHE_SIZE) {
      const oldestKey = map.keys().next().value;
      map.delete(oldestKey);
    }
    map.set(strKey, value);
  }

  function getPostState(mediaId) {
    const key = String(mediaId);
    let state = postStateMap.get(key);
    if (!state) {
      state = {
        initialFetched: false,
        nextMinId: null,
        pagesFetched: 0,
        exhausted: false,
        seenCommentIds: new Set(),
        fetchedChildParents: new Set(),
      };
      cacheSet(postStateMap, key, state);
    }
    return state;
  }

  // ============================================================================
  // 3. ANDROID BEARER TOKEN STORAGE & PARSING (LOCAL ONLY, NEVER LOGGED)
  // ============================================================================
  function safeGmGet(key, fallback = '') {
    try {
      if (typeof GM_getValue === 'function') {
        const val = GM_getValue(key, fallback);
        return typeof val === 'string' ? val : fallback;
      }
    } catch {
      // Ignore storage errors
    }
    return fallback;
  }

  function safeGmSet(key, value) {
    try {
      if (typeof GM_setValue === 'function') {
        GM_setValue(key, value);
        return true;
      }
    } catch {
      // Ignore storage errors
    }
    return false;
  }

  function safeGmDelete(key) {
    try {
      if (typeof GM_deleteValue === 'function') {
        GM_deleteValue(key);
        return true;
      }
    } catch {
      // Ignore storage errors
    }
    return false;
  }

  function normalizeAndroidBearer(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let s = raw.trim();
    s = s.replace(/^authorization\s*:\s*/i, '').trim();
    if (/^IGT:2:/i.test(s)) {
      s = 'Bearer ' + s;
    }
    if (/^bearer\s+igt:2:/i.test(s)) {
      s = 'Bearer IGT:2:' + s.replace(/^bearer\s+igt:2:/i, '').trim();
    }
    return s;
  }

  function parseAndroidBearerMeta(bearer) {
    if (!bearer || !/^Bearer IGT:2:/i.test(bearer)) {
      return { validFormat: false, dsUserId: '', sessionClientType: null };
    }
    const b64 = bearer.slice('Bearer IGT:2:'.length).trim();
    try {
      const jsonStr = atob(b64);
      const parsed = JSON.parse(jsonStr);
      const dsUserId = parsed?.ds_user_id ? String(parsed.ds_user_id) : '';
      const sid = typeof parsed?.sessionid === 'string' ? parsed.sessionid : '';
      let sessionClientType = null;
      if (sid) {
        const decodedSid = decodeURIComponent(sid);
        const parts = decodedSid.split(':');
        if (parts.length >= 3 && /^\d+$/.test(parts[2])) {
          sessionClientType = parts[2];
        }
      }
      return {
        validFormat: Boolean(dsUserId && sid),
        dsUserId,
        sessionClientType,
      };
    } catch {
      return { validFormat: false, dsUserId: '', sessionClientType: null };
    }
  }

  function getStoredAuth() {
    const bearer = normalizeAndroidBearer(safeGmGet(CONFIG.STORAGE_KEY_BEARER, ''));
    if (!bearer) return null;
    const meta = parseAndroidBearerMeta(bearer);
    return { bearer, ...meta };
  }

  function isApiAvailable() {
    const auth = getStoredAuth();
    if (!auth || !auth.bearer) return false;
    if (apiBlockedReason === 'token_expired') return false;
    if (apiBlockedReason === 'rate_limited') {
      if (Date.now() < rateLimitUntil) return false;
      apiBlockedReason = null;
    }
    return true;
  }

  function resetApiStateAndRescan() {
    apiBlockedReason = null;
    rateLimitUntil = 0;
    consecutiveFailures = 0;
    hasAutoPromptedExpired = false;
    emptyCheckedComments.clear();
    postStateMap.clear();
    pendingCommentFetches.clear();
    pendingPostFetches.clear();

    // Remove old setup badges and allow placeholders to be re-processed
    const oldBadges = document.querySelectorAll('.igcm-auth-pill');
    for (const b of oldBadges) b.remove();

    const spans = document.querySelectorAll('span[dir="auto"][data-igcm-pending="1"]');
    for (const sp of spans) {
      delete sp.dataset.igcmPending;
      processedNodes.delete(sp);
    }

    scheduleScan();
  }

  // ============================================================================
  // 3.5. LOCALIZATION (EN DEFAULT / AR) & DIRECTION HELPERS
  // ============================================================================
  const UI_STRINGS = {
    en: {
      modalTitleFirstRun: 'Welcome to InstaWebMedia (v{version})',
      modalTitleExpired: 'Token Expired — InstaWebMedia',
      modalTitleSettings: 'InstaWebMedia Settings (v{version})',
      modalDesc:
        'Paste the authorization header value from the Instagram Android app (starts with Bearer IGT:2:...). Your token is stored locally in your UserScript manager and sent to i.instagram.com isolated from browser cookies.',
      statusExpired:
        'Your current Android token has expired or was logged out — please paste a new token to resume loading comment photos.',
      statusFirstRun:
        'First-time setup: enter your Android token once to enable automatic comment photo loading.',
      sessionAndroid: 'Android session (:5:)',
      sessionTypeOther: 'Session type :{type}:',
      sessionReady: 'Ready',
      statusActive: 'Status: Active (ID: {id} • {type})',
      statusInactive: 'Status: Inactive — No Android token saved yet.',
      inputPlaceholder: 'Bearer IGT:2:...',
      btnSave: 'Save & Enable',
      btnCheckUpdates: 'Check for Updates',
      btnDelete: 'Delete Token',
      btnLater: 'Later',
      btnClose: 'Close',
      msgEmptyToken: 'Please paste a token first.',
      msgInvalidToken:
        'Invalid token format. Make sure to copy the full value starting with Bearer IGT:2:...',
      msgWrongSessionType:
        'Warning: Session type (:{type}:) is not an Android session (:5:) and may be rejected. Saved anyway.',
      msgCheckingUpdates: 'Checking for updates...',
      msgUpdateCheckFailed: 'Could not connect to GitHub to check for updates.',
      msgUpdateAvailablePrefix: 'New version available (v{version}) — ',
      msgUpdateNow: 'Update Now',
      msgUpToDate: 'You are using the latest version (v{version}).',
      warnTokenExpired:
        'Android token expired or logged out. Update it from the script settings.',
      warnRateLimited: 'Requests temporarily rate-limited (HTTP 429) for 60 seconds.',
      warnConsecutiveFailures: 'Temporarily paused after 3 consecutive errors.',
      lightboxOpenFull: 'Open Full Size',
      lightboxClose: 'Close ✕',
      pillExpired: 'Update Token',
      pillEnable: 'Enable Photos',
      toastTitleAvailable: 'New InstaWebMedia update available (v{version})',
      toastTitleUpToDate: 'InstaWebMedia is up to date (v{version})',
      toastBodyAvailable:
        'You are on v{current}. Click "Update Now" to install the new release via your UserScript manager.',
      toastBodyUpToDate: 'You are running the latest published release on GitHub.',
      toastDetails: 'Details',
      toastDismiss: 'Dismiss',
      menuSettings: 'Comment Media Token Settings',
      menuCheckUpdates: 'Check for Updates',
      langToggleAria: 'Switch interface language',
    },
    ar: {
      modalTitleFirstRun: 'مرحبًا بك في InstaWebMedia (v{version})',
      modalTitleExpired: 'انتهت صلاحية التوكن — InstaWebMedia',
      modalTitleSettings: 'إعدادات InstaWebMedia (v{version})',
      modalDesc:
        'الصق قيمة ترويسة authorization من تطبيق إنستغرام على أندرويد (تبدأ بـ Bearer IGT:2:...). يُحفظ التوكن محليًا داخل مدير السكربتات فقط ويُرسل إلى i.instagram.com بعزل كامل عن كوكيز المتصفح.',
      statusExpired:
        'انتهت صلاحية توكن الأندرويد الحالي أو تم تسجيل الخروج — يرجى لصق توكن جديد لمتابعة عرض الصور.',
      statusFirstRun:
        'الإعداد الأولي: أدخل توكن الأندرويد مرة واحدة لتفعيل عرض صور التعليقات تلقائيًا.',
      sessionAndroid: 'جلسة أندرويد (:5:)',
      sessionTypeOther: 'نوع الجلسة :{type}:',
      sessionReady: 'جاهز',
      statusActive: 'الحالة: مُفعّل (المعرّف: {id} • {type})',
      statusInactive: 'الحالة: غير مُفعّل — لم يتم حفظ توكن أندرويد بعد.',
      inputPlaceholder: 'Bearer IGT:2:...',
      btnSave: 'حفظ وتفعيل',
      btnCheckUpdates: 'فحص التحديثات',
      btnDelete: 'حذف التوكن',
      btnLater: 'لاحقًا',
      btnClose: 'إغلاق',
      msgEmptyToken: 'يرجى لصق التوكن أولاً.',
      msgInvalidToken:
        'صيغة التوكن غير صالحة. تأكد من نسخ القيمة الكاملة التي تبدأ بـ Bearer IGT:2:...',
      msgWrongSessionType:
        'تنبيه: نوع الجلسة (:{type}:) ليس جلسة أندرويد (:5:) وقد يرفضه الخادم. تم الحفظ على أي حال.',
      msgCheckingUpdates: 'جارٍ التحقق من وجود تحديثات...',
      msgUpdateCheckFailed: 'تعذّر الاتصال بـ GitHub للتحقق من التحديثات.',
      msgUpdateAvailablePrefix: 'يتوفر إصدار جديد (v{version}) — ',
      msgUpdateNow: 'تحديث الآن',
      msgUpToDate: 'أنت تستخدم أحدث إصدار (v{version}).',
      warnTokenExpired:
        'انتهت صلاحية توكن الأندرويد أو تم تسجيل الخروج. حدّثه من إعدادات الإضافة.',
      warnRateLimited: 'تم تقييد الطلبات مؤقتًا (HTTP 429) لمدة 60 ثانية.',
      warnConsecutiveFailures: 'توقف مؤقت بعد 3 أخطاء متتالية.',
      lightboxOpenFull: 'فتح بالحجم الكامل',
      lightboxClose: 'إغلاق ✕',
      pillExpired: 'تحديث التوكن',
      pillEnable: 'تفعيل الصور',
      toastTitleAvailable: 'تحديث جديد متوفر لـ InstaWebMedia (v{version})',
      toastTitleUpToDate: 'InstaWebMedia محدّث بالكامل (v{version})',
      toastBodyAvailable:
        'إصدارك الحالي v{current}. اضغط «تحديث الآن» لتثبيت الإصدار الجديد عبر مدير السكربتات.',
      toastBodyUpToDate: 'أنت تستخدم أحدث إصدار منشور على GitHub حاليًا.',
      toastDetails: 'التفاصيل',
      toastDismiss: 'تجاهل',
      menuSettings: 'إعدادات توكن صور التعليقات',
      menuCheckUpdates: 'التحقق من وجود تحديثات',
      langToggleAria: 'تبديل لغة الواجهة',
    },
  };

  function getUiLang() {
    const saved = safeGmGet(CONFIG.STORAGE_KEY_LANG, CONFIG.DEFAULT_LANG);
    return saved === 'ar' ? 'ar' : 'en';
  }

  function getUiDir(lang = getUiLang()) {
    return lang === 'ar' ? 'rtl' : 'ltr';
  }

  function setUiLang(lang) {
    const next = lang === 'ar' ? 'ar' : 'en';
    safeGmSet(CONFIG.STORAGE_KEY_LANG, next);
    return next;
  }

  function t(key, vars = {}) {
    const lang = getUiLang();
    const dict = UI_STRINGS[lang] || UI_STRINGS.en;
    let str = dict[key] ?? UI_STRINGS.en[key] ?? key;
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
    return str;
  }

  function syncLocalizedUi() {
    const lang = getUiLang();
    const dir = getUiDir(lang);

    const pills = document.querySelectorAll('.igcm-auth-pill');
    for (const pill of pills) {
      const expired = pill.dataset.igcmExpired === '1' || pill.classList.contains('igcm-expired');
      pill.dir = dir;
      pill.lang = lang;
      pill.textContent = expired ? t('pillExpired') : t('pillEnable');
    }

    if (lastUpdateToastInfo && document.querySelector('.igcm-update-toast')) {
      showUpdateToast(lastUpdateToastInfo);
    }

    const lightbox = document.querySelector('.igcm-lightbox');
    if (lightbox) {
      lightbox.dir = dir;
      lightbox.lang = lang;
      const openLink = lightbox.querySelector('.igcm-lightbox-bar a.igcm-lb-btn');
      const closeBtn = lightbox.querySelector('.igcm-lightbox-bar button.igcm-lb-btn');
      if (openLink) openLink.textContent = t('lightboxOpenFull');
      if (closeBtn) closeBtn.textContent = t('lightboxClose');
    }
  }

  // ============================================================================
  // 4. UTILITIES (SHORTCODE -> MEDIA ID, DEEP MEDIA EXTRACTION)
  // ============================================================================
  function shortcodeToId(shortcode) {
    if (!shortcode) return null;
    if (shortcodeToMediaId.has(shortcode)) {
      return shortcodeToMediaId.get(shortcode);
    }
    try {
      const clean = shortcode.trim().slice(0, 11);
      let id = 0n;
      for (let i = 0; i < clean.length; i++) {
        const idx = SHORTCODE_ALPHABET.indexOf(clean[i]);
        if (idx === -1) return null;
        id = id * 64n + BigInt(idx);
      }
      const strId = id.toString();
      cacheSet(shortcodeToMediaId, shortcode, strId);
      return strId;
    } catch {
      return null;
    }
  }

  function pickBestCandidate(candidates) {
    if (!Array.isArray(candidates) || candidates.length === 0) return null;
    let best = null;
    let bestScore = -1;
    for (const c of candidates) {
      if (!c || typeof c.url !== 'string' || !c.url.startsWith('http')) continue;
      const w = Number(c.width) || 0;
      const h = Number(c.height) || 0;
      const score = w * h;
      if (!best || score > bestScore) {
        best = c;
        bestScore = score;
      }
    }
    return best;
  }

  function isLikelyCommentMediaCdnUrl(url) {
    if (typeof url !== 'string' || !url.startsWith('http')) return false;
    // Exclude profile avatars (t51.2885-19, t51.82787-19, profile_pic)
    if (/t51\.(?:2885|82787)-19|profile_pic/i.test(url)) return false;
    const isMetaCdn = /(?:cdninstagram\.com|fbcdn\.net|fbsbx\.com|giphy\.com)/i.test(url);
    if (!isMetaCdn) return false;
    return /\.(?:jpe?g|png|webp|gif|mp4)(?:\?|$)|\/v\/t5[019]\./i.test(url);
  }

  function deepExtractMediaFromComment(commentObj) {
    const stack = [commentObj];
    const visited = new WeakSet();
    let fallbackImageUrl = null;
    let fallbackVideoUrl = null;

    while (stack.length > 0) {
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
      visited.add(cur);

      if (Array.isArray(cur)) {
        if (cur.length > 0 && cur[0] && typeof cur[0].url === 'string') {
          const best = pickBestCandidate(cur);
          if (best && isLikelyCommentMediaCdnUrl(best.url)) {
            const isVid = /\.mp4(?:\?|$)/i.test(best.url);
            return {
              type: isVid ? 'video' : 'image',
              url: best.url,
              width: best.width,
              height: best.height,
            };
          }
        }
        for (let i = 0; i < cur.length; i++) {
          if (cur[i] && typeof cur[i] === 'object') stack.push(cur[i]);
        }
        continue;
      }

      if (Array.isArray(cur.video_versions) && cur.video_versions.length > 0) {
        const bestVid = pickBestCandidate(cur.video_versions);
        const bestImg = pickBestCandidate(cur.image_versions2?.candidates);
        if (bestVid) {
          return {
            type: 'video',
            url: bestVid.url,
            poster: bestImg?.url || undefined,
            width: bestVid.width || bestImg?.width,
            height: bestVid.height || bestImg?.height,
          };
        }
      }

      if (Array.isArray(cur.image_versions2?.candidates)) {
        const bestImg = pickBestCandidate(cur.image_versions2.candidates);
        if (bestImg && isLikelyCommentMediaCdnUrl(bestImg.url)) {
          return {
            type: 'image',
            url: bestImg.url,
            width: bestImg.width,
            height: bestImg.height,
          };
        }
      }

      for (const key in cur) {
        if (DEEP_SCAN_SKIP_KEYS.has(key)) continue;
        const val = cur[key];
        if (typeof val === 'string') {
          if (isLikelyCommentMediaCdnUrl(val)) {
            if (/\.mp4(?:\?|$)/i.test(val)) {
              if (!fallbackVideoUrl) fallbackVideoUrl = val;
            } else if (!fallbackImageUrl) {
              fallbackImageUrl = val;
            }
          }
        } else if (val && typeof val === 'object') {
          stack.push(val);
        }
      }
    }

    if (fallbackVideoUrl) {
      return { type: 'video', url: fallbackVideoUrl, poster: fallbackImageUrl || undefined };
    }
    if (fallbackImageUrl) {
      return { type: 'image', url: fallbackImageUrl };
    }
    return null;
  }

  function extractMediaFromCommentObj(obj) {
    if (!obj || typeof obj !== 'object') return null;

    // Primary verified Android path: comment.media_comment_info.media.image_versions2.candidates
    const mediaContainers = [
      obj.media_comment_info?.media,
      obj.media_comment_info,
      obj.comment_media_info?.media,
      obj.comment_media_info,
      obj.comment_media?.media,
      obj.comment_media,
      obj.media_info?.media,
      obj.media_info,
      obj.attached_media?.media,
      obj.attached_media,
      obj.media_attachment?.media,
      obj.media_attachment,
      obj.media_attachment_info?.media,
      obj.media_attachment_info,
      obj.photo_comment_info?.media,
      obj.photo_comment_info,
      obj.image_info,
      obj.photo_info,
      obj.media,
    ].filter((m) => m && typeof m === 'object');

    for (const media of mediaContainers) {
      if (Array.isArray(media.video_versions) && media.video_versions.length > 0) {
        const bestVid = pickBestCandidate(media.video_versions);
        const bestImg = pickBestCandidate(media.image_versions2?.candidates);
        if (bestVid) {
          return {
            type: 'video',
            url: bestVid.url,
            poster: bestImg?.url || undefined,
            width: bestVid.width || bestImg?.width,
            height: bestVid.height || bestImg?.height,
          };
        }
      }

      if (Array.isArray(media.image_versions2?.candidates)) {
        const bestImg = pickBestCandidate(media.image_versions2.candidates);
        if (bestImg) {
          return {
            type: 'image',
            url: bestImg.url,
            width: bestImg.width,
            height: bestImg.height,
          };
        }
      }

      const directUrl =
        media.display_url || media.image_url || media.thumbnail_url || media.cdn_url || media.url;
      if (typeof directUrl === 'string' && directUrl.startsWith('http')) {
        return {
          type: 'image',
          url: directUrl,
          width: media.original_width || media.width,
          height: media.original_height || media.height,
        };
      }
    }

    if (Array.isArray(obj.video_versions) && obj.video_versions.length > 0) {
      const bestVid = pickBestCandidate(obj.video_versions);
      if (bestVid) {
        return {
          type: 'video',
          url: bestVid.url,
          width: bestVid.width,
          height: bestVid.height,
        };
      }
    }

    if (Array.isArray(obj.image_versions2?.candidates)) {
      const bestImg = pickBestCandidate(obj.image_versions2.candidates);
      if (bestImg) {
        return {
          type: 'image',
          url: bestImg.url,
          width: bestImg.width,
          height: bestImg.height,
        };
      }
    }

    const giphy = obj.giphy_media_info?.images;
    if (giphy && typeof giphy === 'object') {
      const slot =
        giphy.original || giphy.fixed_height || giphy.downsized || Object.values(giphy)[0];
      if (slot) {
        if (typeof slot.webp === 'string' && slot.webp.startsWith('http')) {
          return {
            type: 'image',
            url: slot.webp,
            width: Number(slot.width) || undefined,
            height: Number(slot.height) || undefined,
            alt: obj.giphy_media_info.title || 'GIF',
          };
        }
        if (typeof slot.url === 'string' && slot.url.startsWith('http')) {
          return {
            type: 'image',
            url: slot.url,
            width: Number(slot.width) || undefined,
            height: Number(slot.height) || undefined,
            alt: obj.giphy_media_info.title || 'GIF',
          };
        }
        if (typeof slot.mp4 === 'string' && slot.mp4.startsWith('http')) {
          return {
            type: 'video',
            url: slot.mp4,
            width: Number(slot.width) || undefined,
            height: Number(slot.height) || undefined,
          };
        }
      }
    }

    const stickerUrl =
      obj.sticker_info?.url ||
      obj.avatar_sticker_info?.cdn_url ||
      obj.avatar_sticker_info?.url;
    if (typeof stickerUrl === 'string' && stickerUrl.startsWith('http')) {
      return { type: 'image', url: stickerUrl, alt: 'Sticker' };
    }

    return deepExtractMediaFromComment(obj);
  }

  function harvestCommentsFromPayload(root, trackSeenSet) {
    const stats = {
      foundMedia: 0,
      totalComments: 0,
      nextMinId: null,
    };
    if (!root || typeof root !== 'object') return stats;

    if (typeof root.next_min_id === 'string' && root.next_min_id) {
      stats.nextMinId = root.next_min_id;
    } else if (typeof root.next_max_id === 'string' && root.next_max_id) {
      stats.nextMinId = root.next_max_id;
    }

    const stack = [root];
    const visited = new WeakSet();

    while (stack.length > 0) {
      const node = stack.pop();
      if (!node || typeof node !== 'object' || visited.has(node)) continue;
      visited.add(node);

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          if (node[i] && typeof node[i] === 'object') stack.push(node[i]);
        }
        continue;
      }

      if (typeof node.code === 'string' && (node.pk || node.id)) {
        const rawId = String(node.pk || node.id).split('_')[0];
        if (/^\d+$/.test(rawId)) {
          cacheSet(shortcodeToMediaId, node.code, rawId);
        }
      }

      const commentId = node.pk || node.strong_id__ || node.id;
      const looksLikeComment =
        commentId &&
        (node.media_comment_info ||
          node.comment_media_info ||
          node.comment_media ||
          node.photo_comment_info ||
          node.giphy_media_info ||
          node.sticker_info ||
          node.avatar_sticker_info ||
          node.attached_media ||
          node.media_attachment ||
          ('text' in node &&
            ('created_at' in node ||
              'created_at_utc' in node ||
              'comment_like_count' in node)));

      if (looksLikeComment) {
        stats.totalComments++;
        const cleanId = String(commentId).split('_')[0];
        if (trackSeenSet && /^\d+$/.test(cleanId)) {
          trackSeenSet.add(cleanId);
        }

        const media = extractMediaFromCommentObj(node);
        if (media) {
          cacheSet(commentMediaCache, cleanId, media);
          if (node.id && String(node.id) !== cleanId) {
            cacheSet(commentMediaCache, String(node.id), media);
          }
          emptyCheckedComments.delete(cleanId);
          stats.foundMedia++;
        }
      }

      for (const key in node) {
        const val = node[key];
        if (val && typeof val === 'object') {
          stack.push(val);
        }
      }
    }

    return stats;
  }

  function parseJsonOrNdjson(text) {
    const objs = [];
    if (!text || typeof text !== 'string') return objs;
    const cleaned = text.replace(/^for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
    if (!cleaned) return objs;
    try {
      objs.push(JSON.parse(cleaned));
      return objs;
    } catch {
      const lines = cleaned.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) continue;
        try {
          objs.push(JSON.parse(trimmed));
        } catch {
          // Ignore non-JSON chunks
        }
      }
    }
    return objs;
  }

  function parseAndHarvestText(text) {
    if (!text || typeof text !== 'string') return 0;
    if (
      !text.includes('comment') &&
      !text.includes('media_comment_info') &&
      !text.includes('image_versions2') &&
      !text.includes('giphy_media_info')
    ) {
      return 0;
    }

    let total = 0;
    const objs = parseJsonOrNdjson(text);
    for (const obj of objs) {
      total += harvestCommentsFromPayload(obj).foundMedia;
    }
    return total;
  }

  // ============================================================================
  // 5. PASSIVE NETWORK INTERCEPTION (FETCH & XHR)
  // ============================================================================
  const RELEVANT_URL_REGEX =
    /\/(?:graphql\/query|api\/graphql|api\/v1\/media\/[^/]+\/comments|api\/v1\/comments)/i;

  function installNetworkHooks() {
    const origFetch = win.fetch;
    if (typeof origFetch === 'function') {
      win.fetch = function (...args) {
        const reqUrl =
          typeof args[0] === 'string'
            ? args[0]
            : args[0] && typeof args[0].url === 'string'
              ? args[0].url
              : '';

        const promise = origFetch.apply(this, args);

        if (RELEVANT_URL_REGEX.test(reqUrl)) {
          promise
            .then((res) => {
              if (!res || !res.ok) return;
              const clone = res.clone();
              clone
                .text()
                .then((txt) => {
                  const count = parseAndHarvestText(txt);
                  if (count > 0) scheduleScan();
                })
                .catch(() => {});
            })
            .catch(() => {});
        }

        return promise;
      };
    }

    const origOpen = win.XMLHttpRequest.prototype.open;
    const origSend = win.XMLHttpRequest.prototype.send;

    win.XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      this.__igcmUrl = typeof url === 'string' ? url : String(url || '');
      return origOpen.call(this, method, url, ...rest);
    };

    win.XMLHttpRequest.prototype.send = function (...args) {
      if (this.__igcmUrl && RELEVANT_URL_REGEX.test(this.__igcmUrl)) {
        this.addEventListener('load', function () {
          try {
            if (
              this.status >= 200 &&
              this.status < 300 &&
              (this.responseType === '' || this.responseType === 'text')
            ) {
              const count = parseAndHarvestText(this.responseText);
              if (count > 0) scheduleScan();
            }
          } catch {
            // Ignore unreadable response types
          }
        });
      }
      return origSend.apply(this, args);
    };
  }

  installNetworkHooks();

  // ============================================================================
  // 6. ANDROID API CLIENT (i.instagram.com + ISOLATED BEARER IGT:2)
  // ============================================================================
  function enqueueFetch(task) {
    return new Promise((resolve, reject) => {
      fetchQueue.push({ task, resolve, reject });
      drainFetchQueue();
    });
  }

  function drainFetchQueue() {
    if (activeFetchCount >= CONFIG.MAX_CONCURRENT_FETCHES || fetchQueue.length === 0) {
      return;
    }
    const now = Date.now();
    const waitMs = Math.max(0, CONFIG.REQUEST_DELAY_MS - (now - lastRequestTimestamp));
    if (waitMs > 0) {
      setTimeout(drainFetchQueue, waitMs);
      return;
    }

    const { task, resolve, reject } = fetchQueue.shift();
    activeFetchCount++;
    lastRequestTimestamp = Date.now();

    Promise.resolve()
      .then(task)
      .then(resolve, reject)
      .finally(() => {
        activeFetchCount--;
        drainFetchQueue();
      });
  }

  function igAndroidGet(path) {
    if (typeof GM_xmlhttpRequest !== 'function') {
      return Promise.resolve({ __error: 'GM_xmlhttpRequest_missing' });
    }
    const auth = getStoredAuth();
    if (!auth || !auth.bearer) {
      return Promise.resolve({ __error: 'missing_token' });
    }

    const url = path.startsWith('http') ? path : `${CONFIG.ANDROID_ORIGIN}${path}`;
    const headers = {
      'User-Agent': CONFIG.ANDROID_USER_AGENT,
      'X-IG-App-ID': CONFIG.ANDROID_IG_APP_ID,
      'X-IG-Capabilities': CONFIG.ANDROID_CAPABILITIES,
      Accept: '*/*',
      Authorization: auth.bearer,
    };
    if (auth.dsUserId) {
      headers['IG-Intended-User-Id'] = auth.dsUserId;
      headers['IG-U-DS-User-Id'] = auth.dsUserId;
    }

    log('Android API GET ->', url);
    return new Promise((resolve) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        headers,
        anonymous: true, // Isolated from browser web cookies
        timeout: CONFIG.REQUEST_TIMEOUT_MS,
        onload(res) {
          const text = res.responseText || '';
          const objs = parseJsonOrNdjson(text);

          if (res.status === 401 || res.status === 403) {
            resolve({ __error: 'token_expired', status: res.status });
            return;
          }
          if (res.status === 429) {
            resolve({ __error: 'rate_limited', status: res.status });
            return;
          }
          if (res.status < 200 || res.status >= 300) {
            resolve({ __error: `HTTP_${res.status}`, status: res.status });
            return;
          }
          if (objs.length === 0) {
            resolve({ __error: 'non_json_response', status: res.status });
            return;
          }

          const first = objs[0];
          if (
            first &&
            (first.message === 'login_required' ||
              first.message === 'challenge_required' ||
              first.require_login === true)
          ) {
            resolve({ __error: 'token_expired', status: res.status });
            return;
          }
          if (first && first.status === 'fail') {
            resolve({ __error: first.message || 'status_fail', status: res.status });
            return;
          }

          resolve({ __ok: true, objs });
        },
        onerror() {
          resolve({ __error: 'network_error' });
        },
        ontimeout() {
          resolve({ __error: 'timeout' });
        },
      });
    });
  }

  async function igCommentsApiGet(path) {
    if (!isApiAvailable()) return null;

    const res = await igAndroidGet(path);
    if (!res || res.__error) {
      const reason = res?.__error || 'unknown_error';
      if (reason === 'token_expired') {
        warnOnce('token_expired', t('warnTokenExpired'));
        if (!hasAutoPromptedExpired && !document.querySelector('.igcm-modal-backdrop')) {
          hasAutoPromptedExpired = true;
          openSettingsModal({ reason: 'token_expired' });
        }
        scheduleScan();
        return null;
      }
      if (reason === 'rate_limited') {
        rateLimitUntil = Date.now() + CONFIG.RATE_LIMIT_COOLDOWN_MS;
        warnOnce('rate_limited', t('warnRateLimited'));
        return null;
      }
      consecutiveFailures++;
      if (consecutiveFailures >= 3) {
        warnOnce(reason, t('warnConsecutiveFailures'));
      }
      return null;
    }

    consecutiveFailures = 0;
    return res.objs;
  }

  function harvestResponseObjects(objs, postState, updateCursor) {
    let totalFound = 0;
    let totalComments = 0;
    let lastNextMinId = null;

    for (const obj of objs) {
      const stats = harvestCommentsFromPayload(obj, postState.seenCommentIds);
      totalFound += stats.foundMedia;
      totalComments += stats.totalComments;
      if (stats.nextMinId) {
        lastNextMinId = stats.nextMinId;
      }
    }

    if (updateCursor) {
      postState.pagesFetched++;
      if (lastNextMinId && lastNextMinId !== postState.nextMinId) {
        postState.nextMinId = lastNextMinId;
      } else {
        postState.nextMinId = null;
        postState.exhausted = true;
      }
    }

    log(
      `Harvest: comments=${totalComments}, foundMedia=${totalFound}, hasNextPage=${Boolean(lastNextMinId)}`
    );
    return { totalFound, totalComments, nextMinId: lastNextMinId };
  }

  function ensureInitialPostCommentsFetched(mediaId) {
    const postState = getPostState(mediaId);
    if (postState.initialFetched || !isApiAvailable()) {
      return Promise.resolve();
    }
    const key = String(mediaId);
    if (pendingPostFetches.has(key)) {
      return pendingPostFetches.get(key);
    }

    const promise = enqueueFetch(async () => {
      try {
        if (postState.initialFetched || !isApiAvailable()) return;
        const url = `/api/v1/media/${encodeURIComponent(mediaId)}/comments/?can_support_threading=true&permalink_enabled=true`;
        const objs = await igCommentsApiGet(url);
        postState.initialFetched = true;
        if (!objs) return;

        const { totalFound } = harvestResponseObjects(objs, postState, true);
        if (totalFound > 0) {
          scheduleScan();
        }
      } finally {
        pendingPostFetches.delete(key);
      }
    });

    pendingPostFetches.set(key, promise);
    return promise;
  }

  async function fetchCommentMediaFallback(mediaId, commentId, parentCommentId) {
    if (!mediaId || !commentId) return null;
    if (commentMediaCache.has(commentId)) return commentMediaCache.get(commentId);
    if (!isApiAvailable()) return null;

    await ensureInitialPostCommentsFetched(mediaId);
    if (commentMediaCache.has(commentId)) return commentMediaCache.get(commentId);

    const postState = getPostState(mediaId);
    if (!isApiAvailable()) return null;
    if (postState.seenCommentIds.has(String(commentId))) {
      emptyCheckedComments.add(commentId);
      return null;
    }

    const cacheKey = `${mediaId}:${commentId}`;
    if (pendingCommentFetches.has(cacheKey)) {
      return pendingCommentFetches.get(cacheKey);
    }

    const promise = enqueueFetch(async () => {
      try {
        if (commentMediaCache.has(commentId)) return commentMediaCache.get(commentId);
        if (!isApiAvailable()) return null;

        // 1) If it is a reply, fetch its parent's child comments
        if (
          parentCommentId &&
          parentCommentId !== commentId &&
          !postState.fetchedChildParents.has(parentCommentId)
        ) {
          postState.fetchedChildParents.add(parentCommentId);
          const childUrl = `/api/v1/media/${encodeURIComponent(mediaId)}/comments/${encodeURIComponent(parentCommentId)}/child_comments/?can_support_threading=true&target_comment_id=${encodeURIComponent(commentId)}`;
          const childObjs = await igCommentsApiGet(childUrl);
          if (childObjs) {
            harvestResponseObjects(childObjs, postState, false);
            if (commentMediaCache.has(commentId)) {
              scheduleScan();
              return commentMediaCache.get(commentId);
            }
          }
        }

        // 2) Try direct target_comment_id jump
        if (isApiAvailable() && !postState.seenCommentIds.has(String(commentId))) {
          const targetUrl = `/api/v1/media/${encodeURIComponent(mediaId)}/comments/?can_support_threading=true&permalink_enabled=true&target_comment_id=${encodeURIComponent(commentId)}`;
          const targetObjs = await igCommentsApiGet(targetUrl);
          if (targetObjs) {
            harvestResponseObjects(targetObjs, postState, false);
            if (commentMediaCache.has(commentId)) {
              scheduleScan();
              return commentMediaCache.get(commentId);
            }
          }
        }

        // 3) Paginate with next_min_id up to MAX_PAGES_PER_POST if still not found
        while (
          isApiAvailable() &&
          !commentMediaCache.has(commentId) &&
          !postState.seenCommentIds.has(String(commentId)) &&
          !postState.exhausted &&
          postState.nextMinId &&
          postState.pagesFetched < CONFIG.MAX_PAGES_PER_POST
        ) {
          const pageUrl = `/api/v1/media/${encodeURIComponent(mediaId)}/comments/?can_support_threading=true&permalink_enabled=true&min_id=${encodeURIComponent(postState.nextMinId)}`;
          const pageObjs = await igCommentsApiGet(pageUrl);
          if (!pageObjs) break;
          const { totalFound } = harvestResponseObjects(pageObjs, postState, true);
          if (totalFound > 0) scheduleScan();
        }

        if (commentMediaCache.has(commentId)) {
          return commentMediaCache.get(commentId);
        }

        emptyCheckedComments.add(commentId);
        return null;
      } finally {
        pendingCommentFetches.delete(cacheKey);
      }
    });

    pendingCommentFetches.set(cacheKey, promise);
    return promise;
  }

  // ============================================================================
  // 7. DOM & REACT FIBER METADATA EXTRACTION
  // ============================================================================
  function isPlaceholderText(text) {
    if (!text) return false;
    const normalized = text.trim();
    if (!normalized || normalized.length > 60) return false;
    return (
      PLACEHOLDER_TEXTS.has(normalized.toLowerCase()) ||
      PLACEHOLDER_TEXTS.has(normalized) ||
      PLACEHOLDER_REGEX.test(normalized)
    );
  }

  function extractCommentContext(placeholderEl) {
    let commentId = null;
    let shortcode = null;
    let mediaId = null;
    let parentCommentId = null;

    let el = placeholderEl;
    for (let depth = 0; depth < 12 && el; depth++) {
      const links = el.querySelectorAll ? el.querySelectorAll('a[href*="/c/"]') : [];
      for (const a of links) {
        const href = a.getAttribute('href') || '';
        const match = href.match(/\/(?:p|reel|tv)\/([^/]+)\/c\/(\d+)/);
        if (match) {
          shortcode = match[1];
          commentId = match[2];
          const replyMatch = href.match(/\/r\/(\d+)/);
          if (replyMatch) {
            parentCommentId = commentId;
            commentId = replyMatch[1];
          }
          break;
        }
      }
      if (commentId) break;
      el = el.parentElement;
    }

    if (!commentId || !mediaId) {
      let cur = placeholderEl;
      for (let depth = 0; depth < 14 && cur; depth++) {
        const fiberKey = Object.keys(cur).find(
          (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactProps$')
        );
        if (fiberKey) {
          let fiber = cur[fiberKey];
          for (let f = 0; f < 10 && fiber; f++) {
            const props = fiber.memoizedProps || fiber;
            const cObj = props?.comment || props?.node || props?.data;
            if (cObj && typeof cObj === 'object') {
              const foundId = cObj.pk || cObj.strong_id__ || cObj.id;
              if (!commentId && foundId && /^\d+$/.test(String(foundId).split('_')[0])) {
                commentId = String(foundId).split('_')[0];
              }
              if (!mediaId && cObj.media_id) {
                mediaId = String(cObj.media_id).split('_')[0];
              }
              if (!parentCommentId && cObj.parent_comment_id) {
                parentCommentId = String(cObj.parent_comment_id).split('_')[0];
              }
              if (commentId && !commentMediaCache.has(commentId)) {
                const fiberMedia = extractMediaFromCommentObj(cObj);
                if (fiberMedia) {
                  cacheSet(commentMediaCache, commentId, fiberMedia);
                }
              }
            }
            fiber = fiber.return;
          }
        }
        if (commentId && mediaId) break;
        cur = cur.parentElement;
      }
    }

    if (!shortcode) {
      const urlMatch = location.pathname.match(/\/(?:p|reel|tv)\/([^/]+)/);
      if (urlMatch) shortcode = urlMatch[1];
    }

    if (!mediaId && shortcode) {
      mediaId = shortcodeToId(shortcode);
    }

    return { commentId, shortcode, mediaId, parentCommentId };
  }

  // ============================================================================
  // 8. STYLES, LIGHTBOX & SETTINGS MODAL UI
  // ============================================================================
  function injectStyles() {
    if (document.getElementById('igcm-styles')) return;
    const style = document.createElement('style');
    style.id = 'igcm-styles';
    style.textContent = `
      .igcm-wrapper {
        display: inline-flex;
        flex-direction: column;
        gap: 4px;
        margin-top: 6px;
        margin-bottom: 4px;
        max-width: 240px;
        position: relative;
      }
      .igcm-media-box {
        position: relative;
        display: inline-block;
        border-radius: 12px;
        overflow: hidden;
        border: 1px solid rgba(128, 128, 128, 0.25);
        background: rgba(128, 128, 128, 0.08);
        line-height: 0;
        cursor: zoom-in;
        transition: transform 0.15s ease, box-shadow 0.15s ease;
      }
      .igcm-media-box:hover {
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.22);
      }
      .igcm-media-box img,
      .igcm-media-box video {
        display: block;
        max-width: 240px;
        max-height: 280px;
        width: auto;
        height: auto;
        object-fit: cover;
        border-radius: 11px;
      }
      .igcm-skeleton {
        width: 180px;
        height: 140px;
        border-radius: 12px;
        background: linear-gradient(
          90deg,
          rgba(128, 128, 128, 0.12) 25%,
          rgba(128, 128, 128, 0.24) 50%,
          rgba(128, 128, 128, 0.12) 75%
        );
        background-size: 200% 100%;
        animation: igcm-shimmer 1.3s infinite linear;
      }
      @keyframes igcm-shimmer {
        0% { background-position: 200% 0; }
        100% { background-position: -200% 0; }
      }
      .igcm-auth-pill {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        margin-inline-start: 8px;
        padding: 2px 8px;
        border-radius: 999px;
        border: 1px solid rgba(0, 149, 246, 0.45);
        background: rgba(0, 149, 246, 0.12);
        color: #0095f6;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        vertical-align: middle;
        transition: background 0.15s ease;
      }
      .igcm-auth-pill:hover {
        background: rgba(0, 149, 246, 0.24);
      }
      .igcm-auth-pill.igcm-expired {
        border-color: rgba(237, 73, 86, 0.5);
        background: rgba(237, 73, 86, 0.12);
        color: #ed4956;
      }
      .igcm-lightbox,
      .igcm-modal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        background: rgba(0, 0, 0, 0.82);
        backdrop-filter: blur(6px);
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: 24px;
        box-sizing: border-box;
        animation: igcm-fadein 0.16s ease;
      }
      @keyframes igcm-fadein {
        from { opacity: 0; }
        to { opacity: 1; }
      }
      .igcm-lightbox-content {
        position: relative;
        max-width: 92vw;
        max-height: 84vh;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .igcm-lightbox-content img,
      .igcm-lightbox-content video {
        max-width: 92vw;
        max-height: 84vh;
        border-radius: 10px;
        box-shadow: 0 12px 48px rgba(0, 0, 0, 0.55);
        object-fit: contain;
      }
      .igcm-lightbox-bar {
        display: flex;
        gap: 10px;
        margin-top: 14px;
      }
      .igcm-lb-btn {
        padding: 8px 14px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.2);
        background: rgba(30, 30, 30, 0.85);
        color: #fff;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        text-decoration: none;
        transition: background 0.15s ease;
      }
      .igcm-lb-btn:hover {
        background: rgba(65, 65, 65, 0.95);
      }
      .igcm-modal {
        width: 100%;
        max-width: 460px;
        background: #1c1e21;
        color: #f5f5f5;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 14px;
        padding: 20px;
        box-sizing: border-box;
        text-align: start;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        box-shadow: 0 16px 48px rgba(0, 0, 0, 0.6);
      }
      .igcm-modal-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 10px;
      }
      .igcm-modal h3 {
        margin: 0;
        font-size: 16px;
        font-weight: 700;
        line-height: 1.35;
        text-align: start;
        unicode-bidi: isolate;
      }
      .igcm-lang-switch {
        display: inline-flex;
        direction: ltr;
        border: 1px solid rgba(255, 255, 255, 0.2);
        border-radius: 8px;
        overflow: hidden;
        flex-shrink: 0;
        background: rgba(255, 255, 255, 0.04);
      }
      .igcm-lang-btn {
        padding: 4px 9px;
        border: none;
        background: transparent;
        color: #c8ccd0;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.3px;
        cursor: pointer;
        transition: background 0.15s ease, color 0.15s ease;
      }
      .igcm-lang-btn:hover {
        color: #fff;
        background: rgba(255, 255, 255, 0.1);
      }
      .igcm-lang-btn.active {
        background: #0095f6;
        color: #fff;
      }
      .igcm-modal p {
        margin: 0 0 12px;
        font-size: 13px;
        line-height: 1.55;
        color: #c8ccd0;
        text-align: start;
      }
      .igcm-modal-status {
        padding: 9px 12px;
        border-radius: 9px;
        font-size: 12.5px;
        line-height: 1.5;
        margin-bottom: 14px;
        text-align: start;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.1);
      }
      .igcm-modal-status.ok {
        background: rgba(46, 204, 113, 0.12);
        border-color: rgba(46, 204, 113, 0.35);
        color: #7bed9f;
      }
      .igcm-modal-status.warn {
        background: rgba(237, 73, 86, 0.12);
        border-color: rgba(237, 73, 86, 0.35);
        color: #ff7f8a;
      }
      .igcm-modal input[type="password"] {
        width: 100%;
        box-sizing: border-box;
        padding: 10px 12px;
        border-radius: 9px;
        border: 1px solid rgba(255, 255, 255, 0.2);
        background: #111315;
        color: #fff;
        font-size: 13px;
        direction: ltr;
        text-align: left;
        unicode-bidi: isolate;
        margin-bottom: 10px;
      }
      .igcm-modal-msg {
        min-height: 18px;
        font-size: 12px;
        line-height: 1.45;
        margin-bottom: 10px;
        text-align: start;
        color: #f39c12;
      }
      .igcm-modal-actions {
        display: flex;
        gap: 8px;
        justify-content: flex-start;
        align-items: center;
        flex-wrap: wrap;
      }
      .igcm-btn-primary {
        padding: 8px 16px;
        border-radius: 8px;
        border: none;
        background: #0095f6;
        color: #fff;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
      }
      .igcm-btn-primary:hover {
        background: #1877f2;
      }
      .igcm-btn-danger {
        padding: 8px 14px;
        border-radius: 8px;
        border: 1px solid rgba(237, 73, 86, 0.45);
        background: transparent;
        color: #ff6b78;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
      }
      .igcm-btn-secondary {
        padding: 8px 14px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.2);
        background: transparent;
        color: #e0e0e0;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        margin-inline-start: auto;
      }
      .igcm-btn-ghost {
        padding: 8px 12px;
        border-radius: 8px;
        border: 1px solid rgba(0, 149, 246, 0.35);
        background: rgba(0, 149, 246, 0.1);
        color: #5ab6ff;
        font-size: 12.5px;
        font-weight: 600;
        cursor: pointer;
      }
      .igcm-btn-ghost:hover {
        background: rgba(0, 149, 246, 0.2);
      }
      .igcm-update-toast {
        position: fixed;
        bottom: 20px;
        right: 20px;
        z-index: 2147483646;
        width: 320px;
        max-width: calc(100vw - 32px);
        background: #1c1e21;
        color: #f5f5f5;
        border: 1px solid rgba(0, 149, 246, 0.45);
        border-radius: 12px;
        padding: 14px 16px;
        box-sizing: border-box;
        text-align: start;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
        animation: igcm-fadein 0.2s ease;
      }
      .igcm-update-toast[dir="rtl"] {
        left: 20px;
        right: auto;
      }
      .igcm-update-toast[dir="ltr"] {
        right: 20px;
        left: auto;
      }
      .igcm-update-toast-title {
        font-size: 13.5px;
        font-weight: 700;
        margin: 0 0 6px;
        color: #fff;
        text-align: start;
      }
      .igcm-update-toast-body {
        font-size: 12.5px;
        line-height: 1.5;
        color: #c8ccd0;
        margin: 0 0 12px;
        text-align: start;
      }
      .igcm-update-toast-actions {
        display: flex;
        gap: 8px;
        align-items: center;
        flex-wrap: wrap;
      }
      .igcm-update-link {
        padding: 6px 12px;
        border-radius: 7px;
        background: #0095f6;
        color: #fff;
        font-size: 12px;
        font-weight: 600;
        text-decoration: none;
      }
      .igcm-update-link:hover {
        background: #1877f2;
      }
      .igcm-update-link-sub {
        padding: 6px 10px;
        border-radius: 7px;
        border: 1px solid rgba(255, 255, 255, 0.2);
        color: #e0e0e0;
        font-size: 12px;
        font-weight: 600;
        text-decoration: none;
      }
      .igcm-update-dismiss {
        margin-inline-start: auto;
        background: transparent;
        border: none;
        color: #9ba1a6;
        font-size: 12px;
        cursor: pointer;
        padding: 4px 6px;
      }
      .igcm-update-dismiss:hover {
        color: #fff;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function openSettingsModal(options = {}) {
    injectStyles();
    const existing = document.querySelector('.igcm-modal-backdrop');
    if (existing) existing.remove();

    const reason = options?.reason || (apiBlockedReason === 'token_expired' ? 'token_expired' : 'manual');
    const auth = getStoredAuth();
    const backdrop = document.createElement('div');
    backdrop.className = 'igcm-modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');

    const modal = document.createElement('div');
    modal.className = 'igcm-modal';

    const header = document.createElement('div');
    header.className = 'igcm-modal-header';

    const title = document.createElement('h3');

    const langSwitch = document.createElement('div');
    langSwitch.className = 'igcm-lang-switch';
    langSwitch.setAttribute('role', 'group');

    const enBtn = document.createElement('button');
    enBtn.type = 'button';
    enBtn.className = 'igcm-lang-btn';
    enBtn.textContent = 'EN';
    enBtn.dataset.lang = 'en';

    const arBtn = document.createElement('button');
    arBtn.type = 'button';
    arBtn.className = 'igcm-lang-btn';
    arBtn.textContent = 'AR';
    arBtn.dataset.lang = 'ar';

    langSwitch.appendChild(enBtn);
    langSwitch.appendChild(arBtn);
    header.appendChild(title);
    header.appendChild(langSwitch);

    const desc = document.createElement('p');

    const statusBox = document.createElement('div');
    statusBox.className = 'igcm-modal-status';

    const input = document.createElement('input');
    input.type = 'password';
    input.dir = 'ltr';
    input.autocomplete = 'off';
    input.spellcheck = false;

    const msg = document.createElement('div');
    msg.className = 'igcm-modal-msg';

    const actions = document.createElement('div');
    actions.className = 'igcm-modal-actions';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'igcm-btn-primary';

    const updateBtn = document.createElement('button');
    updateBtn.type = 'button';
    updateBtn.className = 'igcm-btn-ghost';

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'igcm-btn-danger';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'igcm-btn-secondary';

    let msgState = null;

    function renderModalMsg() {
      msg.innerHTML = '';
      if (!msgState) return;
      msg.style.color = msgState.color || '#f39c12';
      if (msgState.kind === 'update_available') {
        const txt = document.createElement('span');
        txt.textContent = t('msgUpdateAvailablePrefix', { version: msgState.latestVersion });
        const link = document.createElement('a');
        link.href = msgState.downloadUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.style.color = '#5ab6ff';
        link.style.fontWeight = '700';
        link.textContent = t('msgUpdateNow');
        msg.appendChild(txt);
        msg.appendChild(link);
      } else {
        msg.textContent = t(msgState.key, msgState.vars || {});
      }
    }

    function applyModalLanguage() {
      const lang = getUiLang();
      const dir = getUiDir(lang);
      modal.dir = dir;
      modal.lang = lang;
      langSwitch.setAttribute('aria-label', t('langToggleAria'));

      enBtn.classList.toggle('active', lang === 'en');
      enBtn.setAttribute('aria-pressed', String(lang === 'en'));
      arBtn.classList.toggle('active', lang === 'ar');
      arBtn.setAttribute('aria-pressed', String(lang === 'ar'));

      if (reason === 'first_run') {
        title.textContent = t('modalTitleFirstRun', { version: CONFIG.VERSION });
      } else if (reason === 'token_expired') {
        title.textContent = t('modalTitleExpired');
      } else {
        title.textContent = t('modalTitleSettings', { version: CONFIG.VERSION });
      }

      desc.textContent = t('modalDesc');

      statusBox.classList.remove('ok', 'warn');
      if (reason === 'token_expired' || apiBlockedReason === 'token_expired') {
        statusBox.classList.add('warn');
        statusBox.textContent = t('statusExpired');
      } else if (reason === 'first_run') {
        statusBox.classList.add('warn');
        statusBox.textContent = t('statusFirstRun');
      } else if (auth && auth.validFormat) {
        statusBox.classList.add('ok');
        const typeLabel =
          auth.sessionClientType === '5'
            ? t('sessionAndroid')
            : auth.sessionClientType
              ? t('sessionTypeOther', { type: auth.sessionClientType })
              : t('sessionReady');
        statusBox.textContent = t('statusActive', { id: `\u2066${auth.dsUserId}\u2069`, type: typeLabel });
      } else {
        statusBox.classList.add('warn');
        statusBox.textContent = t('statusInactive');
      }

      input.placeholder = t('inputPlaceholder');
      saveBtn.textContent = t('btnSave');
      updateBtn.textContent = t('btnCheckUpdates');
      deleteBtn.textContent = t('btnDelete');
      closeBtn.textContent = reason === 'first_run' ? t('btnLater') : t('btnClose');
      renderModalMsg();
    }

    const switchLanguage = (lang) => {
      if (getUiLang() === lang) return;
      setUiLang(lang);
      applyModalLanguage();
      syncLocalizedUi();
    };

    enBtn.addEventListener('click', () => switchLanguage('en'));
    arBtn.addEventListener('click', () => switchLanguage('ar'));

    const close = () => {
      input.value = '';
      backdrop.remove();
      document.removeEventListener('keydown', onKeyDown);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') close();
    };

    saveBtn.addEventListener('click', () => {
      const normalized = normalizeAndroidBearer(input.value);
      if (!normalized) {
        msgState = { kind: 'text', key: 'msgEmptyToken', color: '#f39c12' };
        renderModalMsg();
        return;
      }
      const meta = parseAndroidBearerMeta(normalized);
      if (!meta.validFormat) {
        msgState = { kind: 'text', key: 'msgInvalidToken', color: '#f39c12' };
        renderModalMsg();
        return;
      }
      if (meta.sessionClientType && meta.sessionClientType !== '5') {
        msgState = {
          kind: 'text',
          key: 'msgWrongSessionType',
          vars: { type: meta.sessionClientType },
          color: '#f39c12',
        };
        renderModalMsg();
      }
      safeGmSet(CONFIG.STORAGE_KEY_BEARER, normalized);
      safeGmSet(CONFIG.STORAGE_KEY_ONBOARDED, '1');
      input.value = '';
      close();
      resetApiStateAndRescan();
    });

    updateBtn.addEventListener('click', async () => {
      updateBtn.disabled = true;
      msgState = { kind: 'text', key: 'msgCheckingUpdates', color: '#5ab6ff' };
      renderModalMsg();
      const result = await checkForUpdates({ force: true, showToast: false });
      updateBtn.disabled = false;
      if (!result) {
        msgState = { kind: 'text', key: 'msgUpdateCheckFailed', color: '#ff7f8a' };
        renderModalMsg();
      } else if (result.hasUpdate) {
        msgState = {
          kind: 'update_available',
          latestVersion: result.latestVersion,
          downloadUrl: result.downloadUrl,
          color: '#7bed9f',
        };
        renderModalMsg();
      } else {
        msgState = {
          kind: 'text',
          key: 'msgUpToDate',
          vars: { version: CONFIG.VERSION },
          color: '#7bed9f',
        };
        renderModalMsg();
      }
    });

    deleteBtn.addEventListener('click', () => {
      safeGmDelete(CONFIG.STORAGE_KEY_BEARER);
      input.value = '';
      close();
      resetApiStateAndRescan();
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') saveBtn.click();
    });

    closeBtn.addEventListener('click', () => {
      if (reason === 'first_run') {
        safeGmSet(CONFIG.STORAGE_KEY_ONBOARDED, '1');
      }
      close();
    });
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    document.addEventListener('keydown', onKeyDown);

    actions.appendChild(saveBtn);
    actions.appendChild(updateBtn);
    if (auth && auth.bearer) actions.appendChild(deleteBtn);
    actions.appendChild(closeBtn);

    modal.appendChild(header);
    modal.appendChild(desc);
    modal.appendChild(statusBox);
    modal.appendChild(input);
    modal.appendChild(msg);
    modal.appendChild(actions);
    backdrop.appendChild(modal);
    applyModalLanguage();
    document.body.appendChild(backdrop);
    input.focus();
  }

  function openLightbox(media) {
    const existing = document.querySelector('.igcm-lightbox');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.className = 'igcm-lightbox';
    overlay.dir = getUiDir();
    overlay.lang = getUiLang();
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');

    const content = document.createElement('div');
    content.className = 'igcm-lightbox-content';

    if (media.type === 'video') {
      const video = document.createElement('video');
      video.src = media.url;
      if (media.poster) video.poster = media.poster;
      video.controls = true;
      video.autoplay = true;
      video.loop = true;
      video.playsInline = true;
      content.appendChild(video);
    } else {
      const img = document.createElement('img');
      img.src = media.url;
      img.alt = media.alt || 'Instagram comment media';
      img.referrerPolicy = 'no-referrer';
      content.appendChild(img);
    }

    const bar = document.createElement('div');
    bar.className = 'igcm-lightbox-bar';

    const openLink = document.createElement('a');
    openLink.className = 'igcm-lb-btn';
    openLink.href = media.url;
    openLink.target = '_blank';
    openLink.rel = 'noopener noreferrer';
    openLink.textContent = t('lightboxOpenFull');

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'igcm-lb-btn';
    closeBtn.textContent = t('lightboxClose');

    const close = () => {
      overlay.remove();
      document.removeEventListener('keydown', onKeyDown);
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') close();
    };

    closeBtn.addEventListener('click', close);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
    document.addEventListener('keydown', onKeyDown);

    bar.appendChild(openLink);
    bar.appendChild(closeBtn);
    overlay.appendChild(content);
    overlay.appendChild(bar);
    document.body.appendChild(overlay);
  }

  // ============================================================================
  // 9. RENDERING COMMENT MEDIA INTO THE DOM
  // ============================================================================
  function renderMediaInWrapper(wrapper, media, originalSpan) {
    wrapper.innerHTML = '';

    const box = document.createElement('div');
    box.className = 'igcm-media-box';

    if (media.type === 'video') {
      const video = document.createElement('video');
      video.src = media.url;
      if (media.poster) video.poster = media.poster;
      video.controls = true;
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.addEventListener('click', (e) => e.stopPropagation());
      box.style.cursor = 'default';
      box.appendChild(video);
    } else {
      const img = document.createElement('img');
      img.src = media.url;
      img.alt = media.alt || 'Comment image';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openLightbox(media);
      });
      img.addEventListener('error', () => {
        wrapper.remove();
        if (originalSpan) originalSpan.style.display = '';
      });
      box.appendChild(img);
    }

    wrapper.appendChild(box);
  }

  function attachAuthPill(span, expired) {
    if (span.nextElementSibling?.classList.contains('igcm-auth-pill')) return;
    span.dataset.igcmPending = '1';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dir = getUiDir();
    btn.lang = getUiLang();
    btn.dataset.igcmExpired = expired ? '1' : '0';
    btn.className = expired ? 'igcm-auth-pill igcm-expired' : 'igcm-auth-pill';
    btn.textContent = expired ? t('pillExpired') : t('pillEnable');
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openSettingsModal();
    });
    span.insertAdjacentElement('afterend', btn);
  }

  async function loadMediaForPlaceholder(wrapper, originalSpan, ctx) {
    if (ctx.commentId && commentMediaCache.has(ctx.commentId)) {
      originalSpan.style.display = 'none';
      renderMediaInWrapper(wrapper, commentMediaCache.get(ctx.commentId), originalSpan);
      return;
    }

    if (!ctx.mediaId || !ctx.commentId || emptyCheckedComments.has(ctx.commentId)) {
      wrapper.remove();
      return;
    }

    if (!isApiAvailable()) {
      wrapper.remove();
      attachAuthPill(originalSpan, apiBlockedReason === 'token_expired');
      return;
    }

    originalSpan.style.display = 'none';
    wrapper.innerHTML = '<div class="igcm-skeleton" aria-label="Loading comment media"></div>';

    try {
      const media = await fetchCommentMediaFallback(
        ctx.mediaId,
        ctx.commentId,
        ctx.parentCommentId
      );
      if (media) {
        renderMediaInWrapper(wrapper, media, originalSpan);
      } else {
        wrapper.remove();
        originalSpan.style.display = '';
        if (apiBlockedReason === 'token_expired') {
          attachAuthPill(originalSpan, true);
        }
      }
    } catch {
      wrapper.remove();
      originalSpan.style.display = '';
    }
  }

  function processPlaceholderSpan(span) {
    if (processedNodes.has(span)) return;
    if (!isPlaceholderText(span.textContent)) return;

    const ctx = extractCommentContext(span);
    if (!ctx.commentId) return;

    if (!commentMediaCache.has(ctx.commentId) && !isApiAvailable()) {
      processedNodes.add(span);
      attachAuthPill(span, apiBlockedReason === 'token_expired');
      return;
    }

    processedNodes.add(span);

    const wrapper = document.createElement('div');
    wrapper.className = 'igcm-wrapper';
    wrapper.dataset.igcmCommentId = ctx.commentId;

    span.insertAdjacentElement('afterend', wrapper);
    loadMediaForPlaceholder(wrapper, span, ctx);
  }

  // ============================================================================
  // 10. SSR HYDRATION SCANNER, MENU REGISTRATION & MUTATION OBSERVER
  // ============================================================================
  function scanInitialSsrScripts() {
    const scripts = document.querySelectorAll('script[type="application/json"]');
    for (const s of scripts) {
      if (s.dataset.igcmScanned) continue;
      s.dataset.igcmScanned = '1';
      parseAndHarvestText(s.textContent);
    }
  }

  function scanDomForPlaceholders() {
    injectStyles();

    const spans = document.querySelectorAll('span[dir="auto"]');
    for (let i = 0; i < spans.length; i++) {
      const span = spans[i];
      if (processedNodes.has(span)) continue;
      if (span.childElementCount === 0) {
        const txt = span.textContent;
        if (txt && txt.length <= 60 && isPlaceholderText(txt)) {
          processPlaceholderSpan(span);
        }
      }
    }

    const waitingWrappers = document.querySelectorAll('.igcm-wrapper[data-igcm-comment-id]');
    for (const wrapper of waitingWrappers) {
      if (wrapper.querySelector('.igcm-media-box')) continue;
      const cid = wrapper.dataset.igcmCommentId;
      if (cid && commentMediaCache.has(cid)) {
        const prevSpan = wrapper.previousElementSibling;
        if (prevSpan) prevSpan.style.display = 'none';
        renderMediaInWrapper(wrapper, commentMediaCache.get(cid), prevSpan);
      }
    }
  }

  let scanTimer = null;
  function scheduleScan() {
    if (scanTimer !== null) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      requestAnimationFrame(scanDomForPlaceholders);
    }, CONFIG.OBSERVER_DEBOUNCE_MS);
  }

  // ============================================================================
  // 10.5. AUTO-UPDATE CHECKER (GITHUB RELEASES API)
  // ============================================================================
  function normalizeVersion(v) {
    return String(v || '').trim().replace(/^v/i, '');
  }

  function compareSemver(a, b) {
    const pa = normalizeVersion(a).split('.').map((n) => parseInt(n, 10) || 0);
    const pb = normalizeVersion(b).split('.').map((n) => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const na = pa[i] || 0;
      const nb = pb[i] || 0;
      if (na > nb) return 1;
      if (na < nb) return -1;
    }
    return 0;
  }

  function showUpdateToast(info) {
    injectStyles();
    const existing = document.querySelector('.igcm-update-toast');
    if (existing) existing.remove();

    lastUpdateToastInfo = info;
    const lang = getUiLang();
    const dir = getUiDir(lang);

    const toast = document.createElement('div');
    toast.className = 'igcm-update-toast';
    toast.dir = dir;
    toast.lang = lang;
    toast.setAttribute('role', 'status');

    const title = document.createElement('div');
    title.className = 'igcm-update-toast-title';
    title.textContent = info.hasUpdate
      ? t('toastTitleAvailable', { version: info.latestVersion })
      : t('toastTitleUpToDate', { version: CONFIG.VERSION });

    const body = document.createElement('div');
    body.className = 'igcm-update-toast-body';
    body.textContent = info.hasUpdate
      ? t('toastBodyAvailable', { current: CONFIG.VERSION })
      : t('toastBodyUpToDate');

    const actions = document.createElement('div');
    actions.className = 'igcm-update-toast-actions';

    if (info.hasUpdate) {
      const installLink = document.createElement('a');
      installLink.className = 'igcm-update-link';
      installLink.href = info.downloadUrl;
      installLink.target = '_blank';
      installLink.rel = 'noopener noreferrer';
      installLink.textContent = t('msgUpdateNow');

      const notesLink = document.createElement('a');
      notesLink.className = 'igcm-update-link-sub';
      notesLink.href = info.releaseUrl;
      notesLink.target = '_blank';
      notesLink.rel = 'noopener noreferrer';
      notesLink.textContent = t('toastDetails');

      actions.appendChild(installLink);
      actions.appendChild(notesLink);
    }

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'igcm-update-dismiss';
    dismissBtn.textContent = info.hasUpdate ? t('toastDismiss') : t('btnClose');
    dismissBtn.addEventListener('click', () => {
      if (info.hasUpdate && info.latestVersion) {
        safeGmSet(CONFIG.STORAGE_KEY_SKIPPED_VERSION, info.latestVersion);
      }
      lastUpdateToastInfo = null;
      toast.remove();
    });

    actions.appendChild(dismissBtn);
    toast.appendChild(title);
    toast.appendChild(body);
    toast.appendChild(actions);
    (document.body || document.documentElement).appendChild(toast);

    if (!info.hasUpdate) {
      setTimeout(() => {
        if (toast.isConnected) {
          lastUpdateToastInfo = null;
          toast.remove();
        }
      }, 4500);
    }
  }

  function checkForUpdates({ force = false, showToast = true, notifyIfUpToDate = false } = {}) {
    if (typeof GM_xmlhttpRequest !== 'function') return Promise.resolve(null);

    if (!force) {
      const lastCheck = parseInt(safeGmGet(CONFIG.STORAGE_KEY_LAST_UPDATE_CHECK, '0'), 10) || 0;
      if (Date.now() - lastCheck < CONFIG.UPDATE_CHECK_INTERVAL_MS) {
        return Promise.resolve(null);
      }
    }

    safeGmSet(CONFIG.STORAGE_KEY_LAST_UPDATE_CHECK, String(Date.now()));

    return new Promise((resolve) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url: CONFIG.GITHUB_LATEST_API,
        headers: {
          Accept: 'application/vnd.github+json',
        },
        anonymous: true,
        timeout: 10000,
        onload(res) {
          if (res.status < 200 || res.status >= 300) {
            resolve(null);
            return;
          }
          try {
            const data = JSON.parse(res.responseText || '{}');
            const latestVersion = normalizeVersion(data.tag_name || data.name || '');
            if (!latestVersion) {
              resolve(null);
              return;
            }
            const hasUpdate = compareSemver(latestVersion, CONFIG.VERSION) > 0;
            const assets = Array.isArray(data.assets) ? data.assets : [];
            const scriptAsset = assets.find(
              (a) => typeof a?.name === 'string' && a.name.endsWith('.user.js')
            );
            const info = {
              hasUpdate,
              latestVersion,
              releaseUrl: data.html_url || CONFIG.RELEASES_URL,
              downloadUrl: scriptAsset?.browser_download_url || CONFIG.DOWNLOAD_URL,
            };

            if (hasUpdate) {
              const skipped = normalizeVersion(safeGmGet(CONFIG.STORAGE_KEY_SKIPPED_VERSION, ''));
              if (showToast && (force || skipped !== latestVersion)) {
                showUpdateToast(info);
              }
            } else if (showToast && notifyIfUpToDate) {
              showUpdateToast(info);
            }

            resolve(info);
          } catch {
            resolve(null);
          }
        },
        onerror() {
          resolve(null);
        },
        ontimeout() {
          resolve(null);
        },
      });
    });
  }

  function registerMenu() {
    try {
      if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand(t('menuSettings'), () => openSettingsModal());
        GM_registerMenuCommand(t('menuCheckUpdates'), () => {
          checkForUpdates({ force: true, showToast: true, notifyIfUpToDate: true });
        });
      }
    } catch {
      // Ignore if unavailable
    }
  }

  function bootstrap() {
    const auth = getStoredAuth();
    log(
      `v${CONFIG.VERSION} active on ${location.pathname} | bearer=${auth?.validFormat ? 'configured' : 'missing'}`
    );
    registerMenu();
    injectStyles();
    scanInitialSsrScripts();
    scanDomForPlaceholders();

    // Auto-open setup modal once on first use if no valid Android token is saved
    if (!auth?.validFormat && !safeGmGet(CONFIG.STORAGE_KEY_ONBOARDED, '')) {
      setTimeout(() => {
        if (!getStoredAuth()?.validFormat && !document.querySelector('.igcm-modal-backdrop')) {
          safeGmSet(CONFIG.STORAGE_KEY_ONBOARDED, '1');
          openSettingsModal({ reason: 'first_run' });
        }
      }, 700);
    }

    // Background GitHub release check (throttled to once every 12 hours)
    setTimeout(() => {
      checkForUpdates({ force: false, showToast: true, notifyIfUpToDate: false });
    }, 3500);

    const observer = new MutationObserver((mutations) => {
      for (let i = 0; i < mutations.length; i++) {
        if (mutations[i].addedNodes.length > 0) {
          scheduleScan();
          break;
        }
      }
    });

    observer.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
  } else {
    bootstrap();
  }
})();
