/* global IGCMI18n */
(function () {
  'use strict';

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
    'media available on the app',
    'video available on the app',
  ]);
  const PLACEHOLDER_REGEX =
    /^(?:الصور[ةه]|الفيديو|الوسائط)\s+(?:متوفر[ةه]?\s+(?:على|في)\s+التطبيق|غير\s+متوفر[ةه]?)$|^(?:photo|image|media|video)\s+(?:available\s+(?:on|in)\s+(?:the\s+)?app|unavailable)\.?$/i;
  const SHORTCODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const RESERVED_PATHS = new Set([
    'explore',
    'reels',
    'reel',
    'direct',
    'accounts',
    'stories',
    'p',
    'tv',
    'create',
    'notifications',
    'settings',
    'about',
    'legal',
    'privacy',
  ]);
  const MAX_RAW_IMAGE_BYTES = 20 * 1024 * 1024;
  const STEP_DOWN_BYTES = 4 * 1024 * 1024;
  const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
  const MAX_IMAGE_DIM = 1440;
  const GIF_DEBOUNCE_MS = 350;
  const GIF_BATCH_SIZE = 12;
  const CAP_DEBOUNCE_MS = 300;
  const MAX_FAVORITE_IMAGE_BYTES = 4 * 1024 * 1024;

  let processed = new WeakSet();
  let injectedInputs = new WeakSet();
  let composerMeta = new WeakMap();
  const activeBusyLocks = new Set();
  let capDebounceTimers = new WeakMap();
  let mediaCapCache = new Map();
  let queriedCapIds = new Set();
  let lastPosterAccountId = '';
  let scanTimer = null;
  let lang = 'en';
  let animationsEnabled = true;
  let status = { loggedIn: false, blockedReason: '', features: {} };
  let reloadHintShown = false;
  let observer = null;
  let listenersBound = false;
  let lastPathname = location.pathname;
  let replyContext = null;
  let activeModal = null;
  let activeLightbox = null;
  let lastFocusedEl = null;
  let lastLightboxFocusedEl = null;
  let activePreviewObjectUrl = '';
  let modalObjectUrls = [];
  let lightboxMetaMap = new WeakMap();
  let liveCardBlobUrls = new WeakMap();
  let toastTimer = null;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  let gifDebounceTimer = null;
  let gifRequestGen = 0;
  let activeHostDialog = null;

  function t(key, vars) {
    return IGCMI18n.t(lang, key, vars);
  }

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }

  function svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    }
    return el;
  }

  function createGifIconSvg() {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', width: 24, height: 24, 'aria-hidden': 'true' });
    svg.appendChild(
      svgEl('rect', {
        x: 2,
        y: 2,
        width: 20,
        height: 20,
        rx: 5.5,
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 2,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      })
    );
    const label = svgEl('text', {
      x: 12,
      y: 12.15,
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
      fill: 'currentColor',
      'font-size': 8.4,
      'font-weight': 800,
      'font-family': 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
      'letter-spacing': 0.2,
    });
    label.textContent = 'GIF';
    svg.appendChild(label);
    return svg;
  }

  function createPhotoIconSvg() {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', width: 24, height: 24, 'aria-hidden': 'true' });
    svg.appendChild(
      svgEl('rect', {
        x: 2,
        y: 2,
        width: 20,
        height: 20,
        rx: 5.5,
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 2,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      })
    );
    svg.appendChild(svgEl('circle', { cx: 8.1, cy: 8.1, r: 1.85, fill: 'currentColor' }));
    svg.appendChild(
      svgEl('polyline', {
        points: '4.6,18 9.4,12.7 13,16.4 16,13.1 19.4,18',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 1.9,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      })
    );
    return svg;
  }

  function createStarIconSvg(filled) {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', width: 15, height: 15, 'aria-hidden': 'true' });
    svg.appendChild(
      svgEl('polygon', {
        points: '12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2',
        fill: filled ? 'currentColor' : 'none',
        stroke: 'currentColor',
        'stroke-width': 2,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      })
    );
    return svg;
  }

  function createDownloadIconSvg() {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': 'true' });
    svg.appendChild(svgEl('path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    svg.appendChild(svgEl('polyline', { points: '7 10 12 15 17 10', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    svg.appendChild(svgEl('line', { x1: 12, y1: 15, x2: 12, y2: 3, stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }));
    return svg;
  }

  function createCopyMediaIconSvg() {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': 'true' });
    svg.appendChild(svgEl('rect', { x: 9, y: 9, width: 13, height: 13, rx: 2, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }));
    svg.appendChild(svgEl('path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }));
    return svg;
  }

  function createLinkIconSvg() {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': 'true' });
    svg.appendChild(svgEl('path', { d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }));
    svg.appendChild(svgEl('path', { d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }));
    return svg;
  }

  function createCheckIconSvg() {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': 'true' });
    svg.appendChild(svgEl('polyline', { points: '20 6 9 17 4 12', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    return svg;
  }

  function createUploadIconSvg() {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', width: 14, height: 14, 'aria-hidden': 'true' });
    svg.appendChild(svgEl('path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    svg.appendChild(svgEl('polyline', { points: '17 8 12 3 7 8', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    svg.appendChild(svgEl('line', { x1: 12, y1: 3, x2: 12, y2: 15, stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }));
    return svg;
  }

  function createTrashIconSvg() {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', width: 13, height: 13, 'aria-hidden': 'true' });
    svg.appendChild(svgEl('polyline', { points: '3 6 5 6 21 6', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    svg.appendChild(svgEl('path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    return svg;
  }

  function createExpandIconSvg() {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', width: 13, height: 13, 'aria-hidden': 'true' });
    svg.appendChild(svgEl('polyline', { points: '15 3 21 3 21 9', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    svg.appendChild(svgEl('polyline', { points: '9 21 3 21 3 15', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    svg.appendChild(svgEl('line', { x1: 21, y1: 3, x2: 14, y2: 10, stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round' }));
    svg.appendChild(svgEl('line', { x1: 3, y1: 21, x2: 10, y2: 14, stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round' }));
    return svg;
  }

  function isValidGiphyMediaId(id) {
    if (typeof id !== 'string') return false;
    const clean = id.trim();
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(clean)) return false;
    if (/^\d{12,25}$/.test(clean)) return false;
    return true;
  }

  function extractGiphyIdFromUrl(url) {
    if (typeof url !== 'string' || !url.trim()) return '';
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== 'https:') return '';
      const host = parsed.hostname.toLowerCase();
      if (!(host === 'giphy.com' || host.endsWith('.giphy.com'))) return '';
      const m = parsed.pathname.match(/^\/media\/(?:v1\.[^/]+\/)?([A-Za-z0-9_-]{4,64})(?:\/|$)/);
      return m && isValidGiphyMediaId(m[1]) ? m[1] : '';
    } catch {
      return '';
    }
  }

  function base64ToBlob(base64, mimeType) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
  }

  function stopReelsEventPropagation(container) {
    const stopEvents = [
      'pointerdown',
      'mousedown',
      'pointerup',
      'mouseup',
      'touchstart',
      'touchend',
      'contextmenu',
      'keydown',
      'focusin',
      'focusout',
    ];
    for (const evName of stopEvents) {
      const opts = evName === 'touchstart' || evName === 'touchend' ? { passive: true } : false;
      container.addEventListener(evName, (e) => e.stopPropagation(), opts);
    }
  }

  function isGifLikeMedia(media) {
    if (!media) return false;
    if (media.kind === 'gif' || media.type === 'video') return true;
    const url = String(media.gifUrl || media.url || '');
    return /\.gif(?:$|[?#])/i.test(url) || String(media.alt || '').toUpperCase() === 'GIF';
  }

  function guessMediaExtension(mimeType, url) {
    const m = String(mimeType || '').toLowerCase();
    if (m === 'image/gif') return 'gif';
    if (m === 'image/webp') return 'webp';
    if (m === 'image/png') return 'png';
    if (m === 'image/jpeg') return 'jpg';
    if (m === 'video/mp4') return 'mp4';
    const match = String(url || '').match(/\.(gif|webp|png|jpe?g|mp4)(?:$|[?#])/i);
    if (match) return match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
    return 'jpg';
  }

  function isAllowedCommentMediaUrl(url) {
    if (typeof url !== 'string' || !url.trim()) return false;
    if (/t51\.(?:2885|82787)-19|profile_pic/i.test(url)) return false;
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      return ['cdninstagram.com', 'fbcdn.net', 'fbsbx.com', 'giphy.com'].some(
        (d) => host === d || host.endsWith('.' + d)
      );
    } catch {
      return false;
    }
  }

  async function fetchMediaBlobSafe(url, maxBytes) {
    if (!url || typeof url !== 'string') return { ok: false, error: 'invalid_url' };
    if (url.startsWith('blob:')) {
      try {
        const res = await fetch(url);
        const blob = await res.blob();
        return { ok: true, blob, mimeType: blob.type || 'image/jpeg' };
      } catch {
        return { ok: false, error: 'fetch_failed' };
      }
    }
    if (!isAllowedCommentMediaUrl(url)) {
      return { ok: false, error: 'invalid_media_url' };
    }
    const bg = await send({ type: 'FETCH_MEDIA_DATA', url, maxBytes: maxBytes || 8 * 1024 * 1024 });
    if (bg && bg.ok && bg.base64) {
      try {
        const blob = base64ToBlob(bg.base64, bg.mimeType);
        return { ok: true, blob, mimeType: bg.mimeType || blob.type, base64: bg.base64 };
      } catch {
        // Fall through to content-script fetch
      }
    }
    if (bg && (bg.error === 'invalid_media_url' || bg.error === 'media_too_large')) {
      return { ok: false, error: bg.error };
    }
    try {
      const res = await fetch(url, { credentials: 'omit', mode: 'cors' });
      if (!res || !res.ok) return { ok: false, error: 'fetch_failed' };
      if (res.redirected && res.url && !isAllowedCommentMediaUrl(res.url)) {
        return { ok: false, error: 'invalid_media_url' };
      }
      const blob = await res.blob();
      if (!blob || blob.size === 0 || (maxBytes && blob.size > maxBytes)) {
        return { ok: false, error: blob && blob.size > maxBytes ? 'image_too_large' : 'fetch_failed' };
      }
      return { ok: true, blob, mimeType: blob.type || 'application/octet-stream' };
    } catch {
      return { ok: false, error: 'fetch_failed' };
    }
  }

  function triggerBlobDownload(blob, filename) {
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 1500);
  }

  async function copyTextToClipboard(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.className = 'igcm-hidden';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }

  async function copyStaticImageBlobAsPng(blob) {
    if (!navigator.clipboard || typeof navigator.clipboard.write !== 'function' || typeof ClipboardItem !== 'function') {
      return false;
    }
    let pngBlob = blob && blob.type === 'image/png' ? blob : null;
    if (!pngBlob) {
      const objUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('decode_failed'));
          el.src = objUrl;
        });
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 1;
        canvas.height = img.naturalHeight || 1;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    }
    if (!pngBlob) return false;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    return true;
  }

  function openIgConfirmDialog({ title, message, confirmText, cancelText }) {
    const prevFocus = document.activeElement;
    return new Promise((resolve) => {
      let settled = false;
      const overlay = makeEl('div', 'igcm-confirm-overlay');
      applyIgThemeClass(overlay);
      overlay.dir = lang === 'ar' ? 'rtl' : 'ltr';
      stopReelsEventPropagation(overlay);

      const dialog = makeEl('div', 'igcm-confirm-dialog');
      dialog.setAttribute('role', 'alertdialog');
      dialog.setAttribute('aria-modal', 'true');

      const head = makeEl('div', 'igcm-confirm-head');
      head.appendChild(makeEl('h3', 'igcm-confirm-title', title));
      const closeBtn = makeEl('button', 'igcm-modal-close');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', cancelText || t('cancel'));
      closeBtn.appendChild(createCloseIconSvg());
      head.appendChild(closeBtn);
      dialog.appendChild(head);

      const bodyEl = makeEl('div', 'igcm-confirm-body');
      bodyEl.appendChild(makeEl('p', 'igcm-confirm-message', message));
      dialog.appendChild(bodyEl);

      const foot = makeEl('div', 'igcm-confirm-foot');
      const cancelBtn = makeEl('button', 'igcm-btn-secondary', cancelText || t('cancel'));
      cancelBtn.type = 'button';
      const confirmBtn = makeEl('button', 'igcm-btn-danger', confirmText || t('btnDelete'));
      confirmBtn.type = 'button';
      foot.appendChild(cancelBtn);
      foot.appendChild(confirmBtn);
      dialog.appendChild(foot);
      overlay.appendChild(dialog);

      const cleanup = (result) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('keydown', onKeyDown, true);
        overlay.remove();
        if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
          try {
            prevFocus.focus({ preventScroll: true });
          } catch {
            // ignore
          }
        }
        resolve(Boolean(result));
      };
      const onKeyDown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cleanup(false);
        }
      };

      overlay.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target === overlay) cleanup(false);
      });
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        cleanup(false);
      });
      cancelBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        cleanup(false);
      });
      confirmBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        cleanup(true);
      });
      window.addEventListener('keydown', onKeyDown, true);
      document.body.appendChild(overlay);
      cancelBtn.focus({ preventScroll: true });
    });
  }

  function closeActiveLightbox() {
    if (!activeLightbox) return;
    const prev = lastLightboxFocusedEl;
    lastLightboxFocusedEl = null;
    activeLightbox.remove();
    activeLightbox = null;
    if (prev && prev.isConnected && typeof prev.focus === 'function') {
      try {
        prev.focus({ preventScroll: true });
      } catch {
        // Ignore
      }
    }
  }

  function flashLightboxButtonCheck(btn, origIconFn) {
    btn.classList.add('igcm-is-done');
    btn.replaceChildren(createCheckIconSvg());
    setTimeout(() => {
      if (!btn.isConnected) return;
      btn.classList.remove('igcm-is-done');
      btn.replaceChildren(origIconFn());
    }, 1200);
  }

  function openLightbox(media) {
    if (!media || !media.url) return;
    closeActiveLightbox();
    lastLightboxFocusedEl =
      document.activeElement && document.activeElement !== document.body ? document.activeElement : null;

    const isGif = isGifLikeMedia(media);
    const isVideo = media.type === 'video';
    let giphyId = isValidGiphyMediaId(media.giphyMediaId)
      ? media.giphyMediaId.trim()
      : isGif
        ? extractGiphyIdFromUrl(media.gifUrl || media.url || media.webpUrl || '')
        : '';
    let linkUrl = media.gifUrl || media.url || media.mp4Url || '';
    let downloadUrl = media.gifUrl || media.mp4Url || media.url || '';

    const overlay = makeEl('div', 'igcm-lightbox');
    applyIgThemeClass(overlay);
    overlay.dir = lang === 'ar' ? 'rtl' : 'ltr';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    stopReelsEventPropagation(overlay);

    const closeBtn = makeEl('button', 'igcm-lightbox-close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', t('close'));
    closeBtn.title = t('close');
    closeBtn.appendChild(createCloseIconSvg());
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeActiveLightbox();
    });
    overlay.appendChild(closeBtn);

    const stage = makeEl('div', 'igcm-lightbox-stage');
    stage.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === stage) closeActiveLightbox();
    });

    if (isVideo) {
      const vid = document.createElement('video');
      vid.src = media.url;
      if (media.poster) vid.poster = media.poster;
      vid.controls = true;
      vid.autoplay = true;
      vid.muted = true;
      vid.loop = true;
      vid.playsInline = true;
      stage.appendChild(vid);
    } else {
      const full = document.createElement('img');
      full.src = media.url;
      full.alt = media.alt || media.title || 'Comment media';
      full.referrerPolicy = 'no-referrer';
      stage.appendChild(full);
    }
    overlay.appendChild(stage);

    const actionBar = makeEl('div', 'igcm-lightbox-bar');
    actionBar.addEventListener('click', (e) => e.stopPropagation());

    // 1. Favorite button
    const favBtn = makeEl('button', 'igcm-lb-btn');
    favBtn.type = 'button';
    let isFav = false;
    let savedFavId = giphyId || '';
    let resolvedGifMeta = {
      title: media.title || '',
      altText: media.alt || 'GIF',
      width: media.width || 0,
      height: media.height || 0,
      isSticker: Boolean(media.isSticker),
      gifUrl: media.gifUrl || media.url || '',
      webpUrl: media.webpUrl || '',
      mp4Url: media.mp4Url || (isVideo ? media.url : ''),
    };
    const canFavNow = () => Boolean(!isGif || giphyId);

    const syncFavBtn = () => {
      favBtn.replaceChildren(createStarIconSvg(isFav));
      favBtn.classList.toggle('igcm-is-fav', isFav);
      if (!canFavNow()) {
        favBtn.disabled = true;
        favBtn.title = t('favoriteGifUnavailable');
        favBtn.setAttribute('aria-label', t('favoriteGifUnavailable'));
      } else {
        favBtn.disabled = false;
        const label = isFav ? t('actionUnfavorite') : t('actionFavorite');
        favBtn.title = label;
        favBtn.setAttribute('aria-label', label);
      }
    };

    const hydrateFavCheck = () => {
      if (!canFavNow()) return;
      send(
        isGif
          ? { type: 'FAVORITES_CHECK', kind: 'gif', id: giphyId }
          : { type: 'FAVORITES_CHECK', kind: 'image', sourceUrl: media.url }
      ).then((chk) => {
        if (!overlay.isConnected || !chk || !chk.ok) return;
        isFav = Boolean(chk.favorited);
        if (chk.id) savedFavId = chk.id;
        syncFavBtn();
      });
    };

    syncFavBtn();
    if (canFavNow()) {
      hydrateFavCheck();
    } else if (isGif && media.commentId && /^\d{5,25}$/.test(String(media.commentId))) {
      // Cache-only lookup (0 API calls) to recover giphy_media_info.id if already harvested.
      send({ type: 'LOOKUP_COMMENT_MEDIA_CACHE', commentId: String(media.commentId) }).then((cachedRes) => {
        if (!overlay.isConnected || !cachedRes || !cachedRes.ok || !cachedRes.media) return;
        const cm = cachedRes.media;
        const candidateId =
          (isValidGiphyMediaId(cm.giphyMediaId) && cm.giphyMediaId.trim()) ||
          extractGiphyIdFromUrl(cm.gifUrl || cm.url || cm.webpUrl || '');
        if (!candidateId) return;
        giphyId = candidateId;
        savedFavId = candidateId;
        resolvedGifMeta = {
          title: cm.title || resolvedGifMeta.title,
          altText: cm.alt || resolvedGifMeta.altText,
          width: cm.width || resolvedGifMeta.width,
          height: cm.height || resolvedGifMeta.height,
          isSticker: Boolean(cm.isSticker || resolvedGifMeta.isSticker),
          gifUrl: cm.gifUrl || resolvedGifMeta.gifUrl,
          webpUrl: cm.webpUrl || resolvedGifMeta.webpUrl,
          mp4Url: cm.mp4Url || resolvedGifMeta.mp4Url,
        };
        if (resolvedGifMeta.gifUrl) {
          linkUrl = resolvedGifMeta.gifUrl;
          downloadUrl = resolvedGifMeta.gifUrl;
        }
        syncFavBtn();
        hydrateFavCheck();
      });
    }

    favBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (favBtn.disabled || !canFavNow()) return;
      favBtn.disabled = true;
      try {
        if (isFav && savedFavId) {
          const del = await send({ type: 'FAVORITES_DELETE', kind: isGif ? 'gif' : 'image', id: savedFavId });
          if (del && del.ok) {
            isFav = false;
            if (!isGif) savedFavId = '';
            showToast(t('removedFromFavorites'), false);
          }
        } else if (isGif) {
          let thumbBase64 = '';
          let thumbMime = '';
          const thumbUrl = resolvedGifMeta.webpUrl || media.url;
          if (thumbUrl && !isVideo) {
            const fetched = await fetchMediaBlobSafe(thumbUrl, 1024 * 1024);
            if (fetched.ok && fetched.blob) {
              thumbBase64 = fetched.base64 || bytesToBase64(new Uint8Array(await fetched.blob.arrayBuffer()));
              thumbMime = fetched.mimeType || fetched.blob.type || 'image/webp';
            }
          }
          const saved = await send({
            type: 'FAVORITES_SAVE_GIF',
            item: Object.assign({ id: giphyId }, resolvedGifMeta),
            thumbBase64,
            thumbMime,
          });
          if (saved && saved.ok) {
            isFav = true;
            savedFavId = giphyId;
            showToast(t('addedToFavorites'), false);
          } else {
            showToast(saved && saved.error === 'favorites_full' ? t('favoritesFull') : t('favoriteSaveFailed'), true);
          }
        } else {
          const fetched = await fetchMediaBlobSafe(media.url, MAX_FAVORITE_IMAGE_BYTES);
          if (!fetched.ok || !fetched.blob) {
            showToast(t('favoriteSaveFailed'), true);
          } else {
            const bytes = new Uint8Array(await fetched.blob.arrayBuffer());
            const saved = await send({
              type: 'FAVORITES_SAVE_IMAGE',
              base64: fetched.base64 || bytesToBase64(bytes),
              mimeType: fetched.mimeType || fetched.blob.type || 'image/jpeg',
              width: media.width || 0,
              height: media.height || 0,
              sourceUrl: media.url,
            });
            if (saved && saved.ok && saved.item) {
              isFav = true;
              savedFavId = saved.item.id;
              showToast(t('addedToFavorites'), false);
            } else {
              showToast(saved && saved.error === 'favorites_full' ? t('favoritesFull') : t('favoriteSaveFailed'), true);
            }
          }
        }
      } finally {
        syncFavBtn();
      }
    });
    actionBar.appendChild(favBtn);

    // 2. Download button
    const dlBtn = makeEl('button', 'igcm-lb-btn');
    dlBtn.type = 'button';
    dlBtn.title = t('actionDownload');
    dlBtn.setAttribute('aria-label', t('actionDownload'));
    dlBtn.appendChild(createDownloadIconSvg());
    dlBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const fetched = await fetchMediaBlobSafe(downloadUrl, 10 * 1024 * 1024);
      if (!fetched.ok || !fetched.blob) {
        showToast(t('downloadFailed'), true);
        return;
      }
      const ext = guessMediaExtension(fetched.mimeType || fetched.blob.type, downloadUrl);
      triggerBlobDownload(fetched.blob, 'instawebmedia-' + Date.now() + '.' + ext);
      flashLightboxButtonCheck(dlBtn, createDownloadIconSvg);
      showToast(t('mediaDownloaded'), false);
    });
    actionBar.appendChild(dlBtn);

    // 3. Copy Media button (static images only; hidden for GIFs and videos)
    if (!isGif && !isVideo) {
      const copyMediaBtn = makeEl('button', 'igcm-lb-btn');
      copyMediaBtn.type = 'button';
      copyMediaBtn.title = t('actionCopyMedia');
      copyMediaBtn.setAttribute('aria-label', t('actionCopyMedia'));
      copyMediaBtn.appendChild(createCopyMediaIconSvg());
      copyMediaBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const fetched = await fetchMediaBlobSafe(media.url, 8 * 1024 * 1024);
        if (!fetched.ok || !fetched.blob) {
          showToast(t('copyMediaFailed'), true);
          return;
        }
        try {
          const ok = await copyStaticImageBlobAsPng(fetched.blob);
          if (ok) {
            flashLightboxButtonCheck(copyMediaBtn, createCopyMediaIconSvg);
            showToast(t('mediaCopied'), false);
          } else {
            showToast(t('copyMediaFailed'), true);
          }
        } catch {
          showToast(t('copyMediaFailed'), true);
        }
      });
      actionBar.appendChild(copyMediaBtn);
    }

    // 4. Copy Link button
    const copyLinkBtn = makeEl('button', 'igcm-lb-btn');
    copyLinkBtn.type = 'button';
    copyLinkBtn.title = t('actionCopyLink');
    copyLinkBtn.setAttribute('aria-label', t('actionCopyLink'));
    copyLinkBtn.disabled = !linkUrl;
    copyLinkBtn.appendChild(createLinkIconSvg());
    copyLinkBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const ok = await copyTextToClipboard(linkUrl);
      if (ok) {
        flashLightboxButtonCheck(copyLinkBtn, createLinkIconSvg);
        showToast(t('linkCopied'), false);
      }
    });
    actionBar.appendChild(copyLinkBtn);

    overlay.appendChild(actionBar);
    overlay.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === overlay) closeActiveLightbox();
    });

    document.body.appendChild(overlay);
    activeLightbox = overlay;
    closeBtn.focus({ preventScroll: true });
  }

  function createAvatarIconSvg() {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', width: 18, height: 18, 'aria-hidden': 'true' });
    svg.appendChild(svgEl('circle', { cx: 12, cy: 9, r: 4, fill: 'currentColor' }));
    svg.appendChild(
      svgEl('path', {
        d: 'M4.5 20c0-3.6 3.4-6 7.5-6s7.5 2.4 7.5 6',
        fill: 'currentColor',
      })
    );
    return svg;
  }

  // Wrap @username in <bdi> so Arabic RTL reads naturally right-to-left while keeping @handle LTR.
  function appendBidiTemplate(container, templateKey, tokenName, handle) {
    const raw = t(templateKey, { [tokenName]: '\u0000' });
    const parts = raw.split('\u0000');
    if (parts[0]) container.appendChild(document.createTextNode(parts[0]));
    const bdi = makeEl('bdi', 'igcm-bidi-handle', handle);
    container.appendChild(bdi);
    if (parts[1]) container.appendChild(document.createTextNode(parts[1]));
  }

  function extensionAlive() {
    try {
      return Boolean(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  async function send(message) {
    if (!extensionAlive()) return null;
    try {
      return await chrome.runtime.sendMessage(message);
    } catch {
      return null;
    }
  }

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

  function shortcodeToId(shortcode) {
    let id = 0n;
    for (const ch of shortcode) {
      const idx = SHORTCODE_ALPHABET.indexOf(ch);
      if (idx < 0) return null;
      id = id * 64n + BigInt(idx);
    }
    return id > 0n ? id.toString() : null;
  }

  function mediaIdToShortcode(mediaId) {
    const clean = String(mediaId || '').split('_')[0].replace(/[^0-9]/g, '');
    if (!clean) return '';
    let n = 0n;
    try {
      n = BigInt(clean);
    } catch {
      return '';
    }
    if (n <= 0n) return '';
    let out = '';
    while (n > 0n) {
      out = SHORTCODE_ALPHABET[Number(n % 64n)] + out;
      n = n / 64n;
    }
    return out;
  }

  function isDirectRoute() {
    return /^\/direct(?:\/|$)/i.test(location.pathname);
  }

  function isReelsRoute() {
    return /^\/reels?(?:\/|$)/i.test(location.pathname);
  }

  function isValidAvatarUrl(url) {
    if (typeof url !== 'string' || !url || url.length > 2048) return false;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      return (
        host === 'cdninstagram.com' ||
        host.endsWith('.cdninstagram.com') ||
        host === 'fbcdn.net' ||
        host.endsWith('.fbcdn.net')
      );
    } catch {
      return false;
    }
  }

  function cleanHandle(raw) {
    return String(raw || '').replace(/^@/, '').trim();
  }

  function extractUrlShortcode() {
    const urlMatch = location.pathname.match(/^\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
    return urlMatch ? urlMatch[1] : null;
  }

  function extractShortcodeStrictlyInside(container) {
    if (!container || !container.querySelectorAll) return null;
    const commentLinks = container.querySelectorAll('a[href*="/c/"]');
    for (const a of commentLinks) {
      const href = a.getAttribute('href') || '';
      const match = href.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)\/c\/\d+/);
      if (match) return match[1];
    }
    const links = container.querySelectorAll('a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"], a[href*="/tv/"]');
    for (const a of links) {
      if (a.closest('nav, header')) continue;
      const href = a.getAttribute('href') || '';
      const match = href.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
      if (match) return match[1];
    }
    return null;
  }

  function extractShortcodeFromNode(node) {
    let el = node;
    for (let depth = 0; depth < 14 && el && el !== document.body; depth++) {
      const sc = extractShortcodeStrictlyInside(el);
      if (sc) return sc;
      el = el.parentElement;
    }
    return extractUrlShortcode();
  }

  function extractViewportActiveReelShortcode() {
    const videos = document.querySelectorAll('video');
    const vh = window.innerHeight || 0;
    const vw = window.innerWidth || 0;
    if (!videos.length || !vh || !vw) return null;
    let bestVideo = null;
    let bestArea = 0;
    for (const v of videos) {
      const rect = v.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 80) continue;
      const ix = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
      const iy = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
      const area = ix * iy;
      if (area > bestArea) {
        bestArea = area;
        bestVideo = v;
      }
    }
    if (!bestVideo) return null;
    let cur = bestVideo;
    for (let depth = 0; depth < 8 && cur && cur !== document.body && cur.tagName !== 'MAIN'; depth++) {
      const links = cur.querySelectorAll ? cur.querySelectorAll('a[href*="/reel/"], a[href*="/p/"]') : [];
      const unique = new Set();
      for (const a of links) {
        const m = (a.getAttribute('href') || '').match(/\/(?:reel|p)\/([A-Za-z0-9_-]+)/);
        if (m) unique.add(m[1]);
      }
      if (unique.size === 1) return [...unique][0];
      if (unique.size > 1) break;
      cur = cur.parentElement;
    }
    return null;
  }

  function extractComposerShortcode(descriptor) {
    const anchorEl = descriptor && descriptor.anchorEl ? descriptor.anchorEl : descriptor;
    const urlSc = extractUrlShortcode();
    const scopedDialog = anchorEl && anchorEl.closest ? anchorEl.closest('[role="dialog"], article') : null;
    const hasOwnPermalink = scopedDialog ? Boolean(extractShortcodeStrictlyInside(scopedDialog)) : false;

    // Separate Post modal/article with its own permalink (e.g. opened from feed/profile) wins.
    if (scopedDialog && hasOwnPermalink && !isReelsRoute()) {
      const dialogSc = extractShortcodeStrictlyInside(scopedDialog);
      if (dialogSc) return dialogSc;
    }

    // Explicit /p/, /reel/, /reels/<sc>/, or /tv/<sc>/ URL wins over loose ancestor scans
    // (protects against Reels drawer portals scanning a background Reel).
    if (urlSc) return urlSc;

    if (scopedDialog && hasOwnPermalink) {
      const dialogSc = extractShortcodeStrictlyInside(scopedDialog);
      if (dialogSc) return dialogSc;
    }

    const vpSc = extractViewportActiveReelShortcode();
    if (vpSc) return vpSc;

    // On bare /reels/ (no shortcode in URL), never fall back to a loose 14-ancestor scan
    // that could grab an adjacent Reel's link. Return null so missingPostId fires safely.
    if (isReelsRoute()) return null;

    return extractShortcodeFromNode(anchorEl);
  }

  function extractComposerMediaId(descriptor) {
    const sc = extractComposerShortcode(descriptor);
    return sc ? shortcodeToId(sc) : null;
  }

  function extractCommentContext(node) {
    let commentId = null;
    let shortcode = null;
    let mediaId = null;
    let parentCommentId = null;
    let username = '';
    let el = node;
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
      if (commentId) {
        const userLinks = el.querySelectorAll ? el.querySelectorAll('a[href^="/"]') : [];
        for (const uLink of userLinks) {
          const m = (uLink.getAttribute('href') || '').match(/^\/([A-Za-z0-9._]{1,30})\/?$/);
          if (m && !RESERVED_PATHS.has(m[1].toLowerCase())) {
            username = m[1];
            break;
          }
        }
        break;
      }
      el = el.parentElement;
    }
    if (!shortcode) shortcode = extractShortcodeFromNode(node);
    if (shortcode) mediaId = shortcodeToId(shortcode);
    return { commentId, mediaId, parentCommentId, username };
  }

  function detectActiveWebUsername() {
    const profileLabels = new Set(['profile', 'الملف الشخصي']);
    const navLinks = document.querySelectorAll('nav a[href^="/"], a[role="link"][href^="/"]');
    for (const a of navLinks) {
      const href = a.getAttribute('href') || '';
      const m = href.match(/^\/([A-Za-z0-9._]{1,30})\/$/);
      if (!m || RESERVED_PATHS.has(m[1].toLowerCase())) continue;
      const aria = String(a.getAttribute('aria-label') || '').trim().toLowerCase();
      const text = String(a.textContent || '').trim().toLowerCase();
      const img = a.querySelector('img[alt]');
      const imgAlt = img ? String(img.getAttribute('alt') || '').toLowerCase() : '';
      if (
        profileLabels.has(aria) ||
        profileLabels.has(text) ||
        imgAlt.includes('profile picture') ||
        imgAlt.includes('صورة الملف الشخصي')
      ) {
        return m[1];
      }
    }
    return '';
  }

  function posterState() {
    return (
      (status && status.features && status.features.poster) || {
        active: false,
        enabled: false,
        username: '',
        dsUserId: '',
        profilePicUrl: '',
      }
    );
  }

  function posterDisplayName() {
    const p = posterState();
    const clean = cleanHandle(p.username);
    if (clean) return '@' + clean;
    if (p.dsUserId) return 'ID ' + p.dsUserId;
    return t('accountUnknown');
  }

  function posterPlainName(overrideUsername) {
    const handle = cleanHandle(overrideUsername || posterState().username);
    if (handle) return handle;
    const p = posterState();
    if (p.dsUserId) return 'ID ' + p.dsUserId;
    return t('accountUnknown');
  }

  // Cold-start helper: only read the 32x32 avatar adjacent to the composer when the
  // active web username matches the Poster account username (case-insensitive).
  function findAdjacentComposerAvatarUrl(descriptor) {
    const p = posterState();
    if (p.profilePicUrl && isValidAvatarUrl(p.profilePicUrl)) return p.profilePicUrl;
    const posterClean = cleanHandle(p.username);
    const webUser = cleanHandle(detectActiveWebUsername());
    if (!posterClean || !webUser || webUser.toLowerCase() !== posterClean.toLowerCase()) {
      return '';
    }
    const start = (descriptor && (descriptor.outerRow || descriptor.anchorEl)) || null;
    let cur = start;
    for (let depth = 0; depth < 3 && cur && cur !== document.body; depth++) {
      const imgs = cur.querySelectorAll ? cur.querySelectorAll('img') : [];
      for (const img of imgs) {
        if (img.closest('.igcm-live-comment, .igcm-modal-backdrop')) continue;
        const rect = img.getBoundingClientRect();
        const attrW = Number(img.getAttribute('width')) || 0;
        const sizeOk =
          (rect.width >= 20 && rect.width <= 48 && rect.height >= 20 && rect.height <= 48) ||
          (attrW >= 20 && attrW <= 48);
        if (!sizeOk) continue;
        const src = img.currentSrc || img.getAttribute('src') || '';
        if (isValidAvatarUrl(src)) return src;
      }
      cur = cur.parentElement;
    }
    return '';
  }

  function isInstagramLightMode() {
    const html = document.documentElement;
    if (html.classList.contains('__ig-light-mode')) return true;
    if (html.classList.contains('__ig-dark-mode')) return false;
    try {
      const bg = getComputedStyle(document.body || html).backgroundColor || '';
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        return (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255 > 0.6;
      }
    } catch {
      // ignore
    }
    return false;
  }

  function applyIgThemeClass(el) {
    if (el && el.classList) {
      el.classList.toggle('igcm-theme-light', isInstagramLightMode());
      el.classList.toggle('igcm-no-motion', !animationsEnabled);
    }
  }

  function createCloseIconSvg() {
    const svg = svgEl('svg', {
      viewBox: '0 0 24 24',
      width: 15,
      height: 15,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'aria-hidden': 'true',
    });
    svg.appendChild(svgEl('line', { x1: 18, y1: 6, x2: 6, y2: 18 }));
    svg.appendChild(svgEl('line', { x1: 6, y1: 6, x2: 18, y2: 18 }));
    return svg;
  }

  function createSearchIconSvg() {
    const svg = svgEl('svg', {
      viewBox: '0 0 24 24',
      width: 15,
      height: 15,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    svg.appendChild(svgEl('circle', { cx: 11, cy: 11, r: 8 }));
    svg.appendChild(svgEl('line', { x1: 21, y1: 21, x2: 16.65, y2: 16.65 }));
    return svg;
  }

  function showToast(text, isError) {
    document.querySelectorAll('.igcm-toast').forEach((el) => el.remove());
    clearTimeout(toastTimer);
    const toast = makeEl('div', isError ? 'igcm-toast igcm-toast-error' : 'igcm-toast');
    applyIgThemeClass(toast);
    toast.dir = lang === 'ar' ? 'rtl' : 'ltr';
    if (!isError) {
      const dot = makeEl('span', 'igcm-status-dot');
      dot.setAttribute('aria-hidden', 'true');
      toast.appendChild(dot);
    }
    toast.appendChild(makeEl('span', '', text));
    document.body.appendChild(toast);
    toastTimer = setTimeout(() => {
      toast.remove();
    }, 3200);
  }

  function showReloadHint() {
    if (reloadHintShown) return;
    reloadHintShown = true;
    const hint = makeEl('div', 'igcm-auth-pill igcm-expired igcm-reload-hint', t('reloadPage'));
    applyIgThemeClass(hint);
    hint.addEventListener('click', () => location.reload());
    document.documentElement.appendChild(hint);
  }

  async function openSetup() {
    const opened = await send({ type: 'OPEN_SETUP' });
    if (opened && opened.ok) return;
    if (!extensionAlive()) {
      showReloadHint();
      return;
    }
    try {
      window.open(chrome.runtime.getURL('setup/setup.html'), '_blank', 'noopener');
    } catch {
      showReloadHint();
    }
  }

  function attachAuthPill(span, expired) {
    if (span.nextElementSibling && span.nextElementSibling.classList.contains('igcm-auth-pill')) return;
    const btn = makeEl('button', expired ? 'igcm-auth-pill igcm-expired' : 'igcm-auth-pill', expired ? t('updateSession') : t('enablePhotos'));
    applyIgThemeClass(btn);
    btn.type = 'button';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openSetup();
    });
    span.insertAdjacentElement('afterend', btn);
  }

  function renderMedia(wrapper, media, originalSpan) {
    wrapper.replaceChildren();
    const box = makeEl('div', 'igcm-media-box');
    if (media.type === 'video') {
      const video = document.createElement('video');
      video.src = media.url;
      if (media.poster) video.poster = media.poster;
      video.autoplay = true;
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      box.appendChild(video);

      const hit = makeEl('button', 'igcm-video-hit');
      hit.type = 'button';
      hit.setAttribute('aria-label', media.alt || 'Open GIF preview');
      hit.title = media.alt || 'GIF';
      const badge = makeEl('span', 'igcm-video-badge');
      badge.setAttribute('aria-hidden', 'true');
      badge.appendChild(createExpandIconSvg());
      hit.appendChild(badge);
      hit.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openLightbox(media);
      });
      box.appendChild(hit);
    } else {
      const img = document.createElement('img');
      img.src = media.url;
      img.alt = media.alt || 'Comment image';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openLightbox(media);
      });
      img.addEventListener('error', () => {
        wrapper.remove();
        if (originalSpan) originalSpan.classList.remove('igcm-hidden');
      });
      box.appendChild(img);
    }
    wrapper.appendChild(box);
  }

  async function processPlaceholder(span) {
    if (processed.has(span) || !isPlaceholderText(span.textContent)) return;
    const ctx = extractCommentContext(span);
    if (!ctx.commentId) return;
    if (!extensionAlive()) {
      showReloadHint();
      return;
    }
    const viewer = status && status.features && status.features.viewer;
    if (status.paused || (viewer && !viewer.enabled)) return;
    processed.add(span);
    if (!status.loggedIn) {
      attachAuthPill(span, status.blockedReason === 'token_expired');
      return;
    }
    if (viewer && !viewer.active && viewer.reason === 'token_expired') {
      attachAuthPill(span, true);
      return;
    }
    const wrapper = makeEl('div', 'igcm-wrapper');
    applyIgThemeClass(wrapper);
    wrapper.appendChild(makeEl('div', 'igcm-skeleton'));
    span.insertAdjacentElement('afterend', wrapper);
    span.classList.add('igcm-hidden');
    const result = await send({
      type: 'GET_COMMENT_MEDIA',
      mediaId: ctx.mediaId,
      commentId: ctx.commentId,
      parentCommentId: ctx.parentCommentId,
    });
    if (!result) {
      wrapper.remove();
      span.classList.remove('igcm-hidden');
      showReloadHint();
      return;
    }
    if (result.ok && result.media) {
      renderMedia(wrapper, result.media, span);
    } else {
      wrapper.remove();
      span.classList.remove('igcm-hidden');
      if (result.error === 'missing_token' || result.error === 'token_expired') {
        status.loggedIn = false;
        status.blockedReason = result.error;
        attachAuthPill(span, result.error === 'token_expired');
      }
    }
  }

  function resetProcessedPlaceholders() {
    processed = new WeakSet();
    document.querySelectorAll('.igcm-auth-pill').forEach((el) => el.remove());
    document.querySelectorAll('.igcm-wrapper').forEach((el) => el.remove());
    document.querySelectorAll('span.igcm-hidden').forEach((span) => {
      if (isPlaceholderText(span.textContent)) span.classList.remove('igcm-hidden');
    });
  }

  function resetComposerControls() {
    releaseAllComposerBusyLocks();
    injectedInputs = new WeakSet();
    composerMeta = new WeakMap();
    queriedCapIds.clear();
    document.querySelectorAll('.igcm-composer-bar, .igcm-reply-banner').forEach((el) => el.remove());
    closeActiveModal();
  }

  function revokePreviewObjectUrl() {
    if (activePreviewObjectUrl) {
      URL.revokeObjectURL(activePreviewObjectUrl);
      activePreviewObjectUrl = '';
    }
    if (modalObjectUrls.length) {
      for (const u of modalObjectUrls) URL.revokeObjectURL(u);
      modalObjectUrls = [];
    }
  }

  function closeActiveModal() {
    gifRequestGen++;
    clearTimeout(gifDebounceTimer);
    revokePreviewObjectUrl();
    const hadModal = Boolean(activeModal);
    if (activeModal) {
      activeModal.remove();
      activeModal = null;
    }
    if (hadModal && lastFocusedEl && lastFocusedEl.isConnected && typeof lastFocusedEl.focus === 'function') {
      try {
        lastFocusedEl.focus({ preventScroll: true });
      } catch {
        // Ignore focus restoration errors
      }
    }
    lastFocusedEl = null;
  }

  function clearLiveComments() {
    document.querySelectorAll('.igcm-live-comment').forEach((el) => {
      const blobUrl = liveCardBlobUrls.get(el);
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
        liveCardBlobUrls.delete(el);
      }
      el.remove();
    });
    activeHostDialog = null;
  }

  function isReplyButtonEl(el) {
    if (!el) return false;
    const text = String(el.textContent || '').trim();
    return /^(?:reply|رد)$/i.test(text);
  }

  function isFlexColumn(el) {
    if (!el || el.nodeType !== 1) return false;
    const cs = window.getComputedStyle(el);
    return Boolean(cs && String(cs.display || '').includes('flex') && String(cs.flexDirection || '').startsWith('column'));
  }

  function isScrollableY(el) {
    if (!el || el.nodeType !== 1) return false;
    const cs = window.getComputedStyle(el);
    const oy = cs && cs.overflowY;
    return oy === 'auto' || oy === 'scroll';
  }

  function isUnsafeComposerContainer(el, anchorEl) {
    if (!el || !anchorEl) return false;
    const composerSection = anchorEl.closest('section');
    const composerRow = anchorEl.parentElement;
    if (el === anchorEl || anchorEl.contains(el) || el.contains(anchorEl)) return true;
    if (composerSection && (el === composerSection || composerSection.contains(el))) return true;
    if (composerRow && (el === composerRow || composerRow.contains(el))) return true;
    return false;
  }

  function collectCommentMarkers(root) {
    const out = [];
    if (!root || !root.querySelectorAll) return out;
    const seen = new Set();
    const push = (el) => {
      if (el && !seen.has(el)) {
        seen.add(el);
        out.push(el);
      }
    };
    root.querySelectorAll('button, [role="button"]').forEach((btn) => {
      if (isReplyButtonEl(btn)) push(btn);
    });
    root.querySelectorAll('a[href*="/c/"]').forEach(push);
    root
      .querySelectorAll('svg[aria-label="Comment Options"], svg[aria-label="خيارات التعليقات"]')
      .forEach(push);
    return out;
  }

  function findCommentsScrollPane(anchorForm) {
    if (!anchorForm) return null;
    const composerSection = anchorForm.closest('section');
    const formRect = anchorForm.getBoundingClientRect();

    const searchInScope = (scope) => {
      if (!scope || !scope.querySelectorAll) return null;
      const candidates = [];
      scope.querySelectorAll('div, section, ul').forEach((el) => {
        if (!isScrollableY(el)) return;
        if (el.contains(anchorForm) || anchorForm.contains(el)) return;
        if (composerSection && composerSection.contains(el)) return;
        const rect = el.getBoundingClientRect();
        if (rect.height < 40) return;
        const domBefore = Boolean(el.compareDocumentPosition(anchorForm) & Node.DOCUMENT_POSITION_FOLLOWING);
        const visuallyAbove = formRect.height > 0 && rect.bottom <= formRect.top + 16;
        if (!domBefore && !visuallyAbove) return;
        const markerCount = collectCommentMarkers(el).length;
        candidates.push({ el, markerCount, area: rect.width * rect.height });
      });
      if (!candidates.length) return null;
      candidates.sort((a, b) => {
        if (b.markerCount !== a.markerCount) return b.markerCount - a.markerCount;
        return b.area - a.area;
      });
      return candidates[0].el;
    };

    const explicitScope = anchorForm.closest('[role="dialog"], article');
    if (explicitScope) {
      const found = searchInScope(explicitScope);
      if (found) return found;
    }
    let ancestor = anchorForm.parentElement;
    for (let depth = 0; depth < 10 && ancestor && ancestor !== document.body; depth++) {
      const found = searchInScope(ancestor);
      if (found) return found;
      ancestor = ancestor.parentElement;
    }
    return null;
  }

  function lowestCommonAncestor(a, b, boundary) {
    const ancestors = new Set();
    let cur = a;
    while (cur && cur !== boundary.parentElement) {
      ancestors.add(cur);
      cur = cur.parentElement;
    }
    cur = b;
    while (cur && cur !== boundary.parentElement) {
      if (ancestors.has(cur)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function findCommentsListContainer(anchorForm) {
    const scrollPane = findCommentsScrollPane(anchorForm);
    if (!scrollPane) return null;

    const replyBtns = [];
    scrollPane.querySelectorAll('button, [role="button"]').forEach((btn) => {
      if (isReplyButtonEl(btn)) replyBtns.push(btn);
    });
    const markers = replyBtns.length >= 2 ? replyBtns : collectCommentMarkers(scrollPane);

    if (markers.length >= 2) {
      // Walk common ancestors of the first & last comment markers to find the flex-column comments list container.
      let lca = lowestCommonAncestor(markers[0], markers[markers.length - 1], scrollPane);
      while (lca && lca !== scrollPane) {
        if (lca.tagName === 'UL' || (isFlexColumn(lca) && lca.children.length >= 2)) {
          return lca;
        }
        lca = lca.parentElement;
      }
    } else if (markers.length === 1) {
      // Single comment on post: locate its flex-column list wrapper inside scrollPane.
      let cur = markers[0];
      while (cur && cur !== scrollPane) {
        const parent = cur.parentElement;
        if (parent && (parent.tagName === 'UL' || isFlexColumn(parent))) {
          if (parent !== scrollPane && parent.previousElementSibling) {
            return parent;
          }
        }
        cur = parent;
      }
    }

    // 0 comments yet (or single comment fallback): insert into scrollPane's inner flex-column wrapper (after caption).
    const firstChild = scrollPane.firstElementChild;
    if (firstChild && isFlexColumn(firstChild)) return firstChild;
    return scrollPane;
  }

  function findCommentThreadWrapper(replyBtn) {
    if (!replyBtn) return null;
    const scrollPane =
      replyBtn.closest('[role="dialog"], article') ||
      (() => {
        let p = replyBtn.parentElement;
        for (let i = 0; i < 12 && p; i++) {
          if (isScrollableY(p)) return p;
          p = p.parentElement;
        }
        return document.body;
      })();

    // Prefer walking up to the direct child of a flex-column comments list container
    // that contains multiple comment thread siblings (each holding a Reply/"رد" button).
    let cur = replyBtn;
    while (cur && cur.parentElement && cur.parentElement !== scrollPane) {
      const parent = cur.parentElement;
      if (parent.tagName === 'UL') return cur;
      if (isFlexColumn(parent) && parent.children.length >= 2) {
        let siblingThreads = 0;
        for (const child of parent.children) {
          if (child.querySelector && collectCommentMarkers(child).length > 0) {
            siblingThreads++;
          }
        }
        if (siblingThreads >= 2) return cur;
      }
      cur = parent;
    }

    // Single-comment fallback: nearest ancestor containing both an avatar image and the Reply button.
    cur = replyBtn;
    for (let depth = 0; depth < 10 && cur && cur !== scrollPane; depth++) {
      if (cur.querySelector && cur.querySelector('img')) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return replyBtn.closest('li, [role="article"]') || null;
  }

  function findCommentAnchorElement(commentId) {
    if (!commentId) return null;
    const links = document.querySelectorAll('a[href*="/c/"]');
    for (const a of links) {
      const href = a.getAttribute('href') || '';
      if (href.includes('/r/' + commentId) || href.includes('/c/' + commentId)) {
        return findCommentThreadWrapper(a) || a.closest('li, [role="article"]') || a.parentElement;
      }
    }
    return null;
  }

  function renderAvatarContent(container, avatarUrl, handle) {
    container.replaceChildren();
    if (avatarUrl && isValidAvatarUrl(avatarUrl)) {
      const img = document.createElement('img');
      // Set CORS/CORP attributes BEFORE src so fbcdn/cdninstagram do not fail with
      // ERR_BLOCKED_BY_RESPONSE.NotSameOrigin; retry once without crossorigin on error.
      img.crossOrigin = 'anonymous';
      img.referrerPolicy = 'origin-when-cross-origin';
      let retriedWithoutCors = false;
      img.addEventListener('error', () => {
        if (!retriedWithoutCors) {
          retriedWithoutCors = true;
          img.removeAttribute('crossorigin');
          img.src = avatarUrl;
          return;
        }
        container.replaceChildren(createAvatarIconSvg());
      });
      img.alt = handle ? handle : 'Profile picture';
      img.src = avatarUrl;
      container.appendChild(img);
      return;
    }
    container.appendChild(createAvatarIconSvg());
  }

  function findFirstCommentDirectChild(listContainer) {
    if (!listContainer || !listContainer.children) return null;
    for (const child of listContainer.children) {
      if (child.classList && child.classList.contains('igcm-live-comment')) {
        return child;
      }
      if (child.querySelector && collectCommentMarkers(child).length > 0) {
        return child;
      }
    }
    return null;
  }

  function placeLiveCommentCard(card, { isReply, repliedToCommentId, activeReply, anchorEl }) {
    const dialog = anchorEl && anchorEl.closest ? anchorEl.closest('[role="dialog"]') : null;
    if (dialog) activeHostDialog = dialog;

    let inserted = false;
    if (isReply) {
      const directThread =
        activeReply && activeReply.parentThreadEl && activeReply.parentThreadEl.isConnected
          ? activeReply.parentThreadEl
          : null;
      const parentThread = directThread || findCommentAnchorElement(repliedToCommentId);
      if (parentThread && !isUnsafeComposerContainer(parentThread, anchorEl)) {
        if (parentThread.classList && parentThread.classList.contains('igcm-live-comment')) {
          parentThread.insertAdjacentElement('afterend', card);
          inserted = true;
        } else if (isFlexColumn(parentThread)) {
          parentThread.appendChild(card);
          inserted = true;
        } else if (parentThread.parentElement && !isUnsafeComposerContainer(parentThread.parentElement, anchorEl)) {
          parentThread.insertAdjacentElement('afterend', card);
          inserted = true;
        }
      }
    }

    if (!inserted) {
      const listContainer = findCommentsListContainer(anchorEl);
      if (listContainer && !isUnsafeComposerContainer(listContainer, anchorEl)) {
        // Prepend top-level cards at the top of the comments list (below any caption/header)
        // so new comments are immediately visible in Reels drawers and busy posts.
        const firstComment = findFirstCommentDirectChild(listContainer);
        if (firstComment) {
          listContainer.insertBefore(card, firstComment);
        } else if (typeof listContainer.prepend === 'function') {
          listContainer.prepend(card);
        } else {
          listContainer.appendChild(card);
        }
        inserted = true;
      }
    }

    if (inserted) {
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    return inserted;
  }

  function attachLightbox(img, url, extraMeta) {
    img.dataset.igcmMediaUrl = url || '';
    const existing = lightboxMetaMap.get(img);
    const merged = Object.assign({ type: 'image', alt: img.alt || 'Comment media' }, existing || {}, extraMeta || {}, {
      url: url || '',
    });
    lightboxMetaMap.set(img, merged);
    if (img.dataset.igcmLightboxBound === '1') return;
    img.dataset.igcmLightboxBound = '1';
    img.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const activeUrl = img.dataset.igcmMediaUrl || img.currentSrc || img.src;
      if (!activeUrl) return;
      const meta = Object.assign({}, lightboxMetaMap.get(img) || { type: 'image', alt: img.alt || 'Comment media' }, {
        url: activeUrl,
      });
      openLightbox(meta);
    });
  }

  function isClassicCommentLayout(container) {
    if (!container || container.nodeType !== 1) return false;
    if (container.tagName === 'UL') return true;
    if (container.closest && container.closest('ul')) return true;
    if (container.querySelector && container.querySelector('ul._a9ym, li._a9zj')) return true;
    return false;
  }

  function insertPendingComment({ accountUsername, profilePicUrl, mediaUrl, alt, isReply, repliedToCommentId, activeReply, anchorEl }) {
    const preTarget =
      (isReply && activeReply && activeReply.parentThreadEl && activeReply.parentThreadEl.isConnected
        ? activeReply.parentThreadEl
        : null) ||
      (isReply ? findCommentAnchorElement(repliedToCommentId) : null) ||
      findCommentsListContainer(anchorEl);
    const isClassic = isClassicCommentLayout(preTarget);

    const classList = ['igcm-live-comment', 'igcm-live-pending'];
    if (isReply) classList.push('igcm-live-reply');
    if (isClassic) classList.push('igcm-live-classic');
    const card = makeEl('div', classList.join(' '));
    card.dir = lang === 'ar' ? 'rtl' : 'ltr';

    const handle = cleanHandle(accountUsername || posterState().username);
    const avatarWrap = makeEl('span', 'igcm-live-avatar');
    renderAvatarContent(avatarWrap, profilePicUrl, handle);
    card.appendChild(avatarWrap);

    const body = makeEl('div', 'igcm-live-body');
    const meta = makeEl('div', 'igcm-live-meta');
    const nameEl = makeEl('bdi', 'igcm-live-user igcm-bidi-handle', handle || posterPlainName(''));
    meta.appendChild(nameEl);

    const statusEl = makeEl('span', 'igcm-live-status');
    statusEl.appendChild(makeEl('span', 'igcm-spinner'));
    statusEl.appendChild(document.createTextNode(t('sending')));
    if (!isClassic) meta.appendChild(statusEl);
    body.appendChild(meta);

    let imgEl = null;
    if (mediaUrl) {
      const box = makeEl('div', 'igcm-media-box');
      imgEl = document.createElement('img');
      imgEl.referrerPolicy = 'origin-when-cross-origin';
      imgEl.src = mediaUrl;
      imgEl.alt = alt || 'Comment media';
      attachLightbox(imgEl, mediaUrl);
      box.appendChild(imgEl);
      body.appendChild(box);
    }

    if (isClassic) {
      const actions = makeEl('div', 'igcm-live-actions');
      actions.appendChild(statusEl);
      body.appendChild(actions);
    }

    card.appendChild(body);
    placeLiveCommentCard(card, { isReply, repliedToCommentId, activeReply, anchorEl });
    if (card.parentElement && isClassicCommentLayout(card.parentElement)) {
      card.classList.add('igcm-live-classic');
    }
    return { card, avatarWrap, meta, body, statusEl, imgEl };
  }

  function finalizeLiveComment(
    pending,
    {
      commentPk,
      accountUsername,
      profilePicUrl,
      mediaUrl,
      alt,
      isReply,
      repliedToCommentId,
      parentCommentId,
      createdAtUtc,
      mediaCode,
      shortcode,
      mediaId,
      activeReply,
      anchorEl,
      descriptor,
      tempObjectUrl,
    }
  ) {
    const pkStr = String(commentPk || '').trim();
    const numericPk = pkStr.replace(/[^0-9]/g, '');
    const handle = cleanHandle(accountUsername || posterState().username);
    const finalAvatarUrl = isValidAvatarUrl(profilePicUrl) ? profilePicUrl : '';

    // Update in-memory poster metadata so subsequent pending rows stay warm.
    if (status && status.features && status.features.poster) {
      if (finalAvatarUrl) status.features.poster.profilePicUrl = finalAvatarUrl;
      if (handle && !cleanHandle(status.features.poster.username)) {
        status.features.poster.username = handle;
      }
    }

    if (numericPk) {
      const existingLive = document.querySelector('.igcm-live-comment[data-igcm-comment-pk="' + numericPk + '"]');
      const existingNative = document.querySelector('a[href*="/c/' + numericPk + '"], a[href*="/r/' + numericPk + '"]');
      if ((existingLive && existingLive !== (pending && pending.card)) || existingNative) {
        if (pending && pending.card) pending.card.remove();
        if (tempObjectUrl) URL.revokeObjectURL(tempObjectUrl);
        return;
      }
    }

    let card = pending && pending.card;
    let body = pending && pending.body;
    let meta = pending && pending.meta;
    let avatarWrap = pending && pending.avatarWrap;
    let imgEl = pending && pending.imgEl;

    if (!card || !card.isConnected) {
      const rebuilt = insertPendingComment({
        accountUsername: handle,
        profilePicUrl: finalAvatarUrl,
        mediaUrl: mediaUrl || tempObjectUrl || '',
        alt,
        isReply,
        repliedToCommentId,
        activeReply,
        anchorEl,
      });
      card = rebuilt.card;
      body = rebuilt.body;
      meta = rebuilt.meta;
      avatarWrap = rebuilt.avatarWrap;
      imgEl = rebuilt.imgEl;
    }

    card.classList.remove('igcm-live-pending');
    if (numericPk) card.dataset.igcmCommentPk = numericPk;

    // Upgrade avatar to a same-tab profile link when username is known.
    const avatarNode = handle ? makeEl('a', 'igcm-live-avatar') : makeEl('span', 'igcm-live-avatar');
    if (handle) avatarNode.href = '/' + encodeURIComponent(handle) + '/';
    const chosenAvatar = finalAvatarUrl || (avatarWrap && avatarWrap.querySelector('img') ? avatarWrap.querySelector('img').getAttribute('src') : '');
    renderAvatarContent(avatarNode, chosenAvatar, handle);
    if (avatarWrap && avatarWrap.parentNode === card) {
      card.replaceChild(avatarNode, avatarWrap);
    }

    const isClassic =
      card.classList.contains('igcm-live-classic') ||
      (card.parentElement && isClassicCommentLayout(card.parentElement));
    if (isClassic) card.classList.add('igcm-live-classic');

    // Upgrade header meta: classic shows username only; modern shows username + timestamp.
    meta.replaceChildren();
    if (handle) {
      const userLink = makeEl('a', 'igcm-live-user');
      userLink.href = '/' + encodeURIComponent(handle) + '/';
      userLink.appendChild(makeEl('bdi', 'igcm-bidi-handle', handle));
      meta.appendChild(userLink);
    } else {
      meta.appendChild(makeEl('bdi', 'igcm-live-user igcm-bidi-handle', posterPlainName('')));
    }

    const tsMs = Number(createdAtUtc) > 0 ? Number(createdAtUtc) * 1000 : Date.now();
    const dateObj = new Date(tsMs);
    const timeEl = makeEl('time', 'igcm-live-time', t('justNow'));
    if (!Number.isNaN(dateObj.getTime())) {
      timeEl.setAttribute('datetime', dateObj.toISOString());
      timeEl.title = dateObj.toLocaleString(lang === 'ar' ? 'ar' : 'en');
    }

    const rawCode = String(mediaCode || shortcode || '').trim();
    const safeShortcode = /^[A-Za-z0-9_-]{4,30}$/.test(rawCode) ? rawCode : mediaIdToShortcode(mediaId);
    const rootParentId = String(
      parentCommentId || (activeReply && activeReply.parentCommentId) || repliedToCommentId || ''
    ).replace(/[^0-9]/g, '');

    let timeNode = timeEl;
    if (safeShortcode && numericPk) {
      const timeLink = makeEl('a', 'igcm-live-time-link');
      timeLink.setAttribute('role', 'link');
      timeLink.setAttribute('tabindex', '0');
      timeLink.href =
        isReply && rootParentId && rootParentId !== numericPk
          ? '/p/' + safeShortcode + '/c/' + rootParentId + '/r/' + numericPk + '/'
          : '/p/' + safeShortcode + '/c/' + numericPk + '/';
      timeLink.appendChild(timeEl);
      timeNode = timeLink;
    }

    if (!isClassic) {
      meta.appendChild(timeNode);
    }

    // Swap photo preview to CDN URL if returned; keep temp blob until loaded (or until card removal).
    if (mediaUrl && imgEl) {
      if (tempObjectUrl && mediaUrl !== tempObjectUrl) {
        const nextSrc = mediaUrl;
        liveCardBlobUrls.set(card, tempObjectUrl);
        const cleanupSwapBlob = () => {
          imgEl.removeEventListener('load', cleanupSwapBlob);
          imgEl.removeEventListener('error', cleanupSwapBlob);
          if (liveCardBlobUrls.get(card) === tempObjectUrl) {
            URL.revokeObjectURL(tempObjectUrl);
            liveCardBlobUrls.delete(card);
          }
        };
        imgEl.addEventListener('load', cleanupSwapBlob);
        imgEl.addEventListener('error', cleanupSwapBlob);
        imgEl.src = nextSrc;
        attachLightbox(imgEl, nextSrc);
      } else if (tempObjectUrl) {
        liveCardBlobUrls.set(card, tempObjectUrl);
      }
    } else if (mediaUrl && !imgEl) {
      const box = makeEl('div', 'igcm-media-box');
      const img = document.createElement('img');
      img.referrerPolicy = 'origin-when-cross-origin';
      img.src = mediaUrl;
      img.alt = alt || 'Posted comment media';
      attachLightbox(img, mediaUrl);
      box.appendChild(img);
      body.appendChild(box);
    }

    // Bottom action row: classic places timestamp + Reply side-by-side; modern places Reply only.
    const oldActions = body.querySelector('.igcm-live-actions');
    if (oldActions) oldActions.remove();
    const actions = makeEl('div', 'igcm-live-actions');
    if (isClassic) {
      actions.appendChild(timeNode);
    }
    if (numericPk && mediaId) {
      const replyBtn = makeEl('button', 'igcm-live-reply-btn', t('replyBtn'));
      replyBtn.type = 'button';
      replyBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const rootThread =
          isReply && activeReply && activeReply.parentThreadEl && activeReply.parentThreadEl.isConnected
            ? activeReply.parentThreadEl
            : card;
        replyContext = {
          mediaId,
          commentId: numericPk,
          parentCommentId: isReply && rootParentId ? rootParentId : numericPk,
          username: handle,
          parentThreadEl: rootThread,
        };
        refreshReplyChips();
        if (descriptor && descriptor.inputEl && descriptor.inputEl.isConnected) {
          descriptor.inputEl.focus();
        }
      });
      actions.appendChild(replyBtn);
    }
    if (actions.childElementCount > 0) {
      body.appendChild(actions);
    }
  }

  function clearReplyContext() {
    replyContext = null;
    refreshReplyChips();
  }

  function refreshReplyChips() {
    document.querySelectorAll('.igcm-reply-banner, .igcm-composer-bar .igcm-composer-reply-chip').forEach((el) => el.remove());
    if (!replyContext || !replyContext.commentId) return;
    document.querySelectorAll('.igcm-composer-bar').forEach((bar) => {
      const meta = composerMeta.get(bar);
      const chip = makeEl('span', 'igcm-composer-reply-chip');
      const labelSpan = makeEl('span');
      if (replyContext.username) {
        appendBidiTemplate(labelSpan, 'replyingTo', 'user', '@' + replyContext.username);
      } else {
        labelSpan.textContent = t('replyingToComment');
      }
      chip.appendChild(labelSpan);
      const cancelBtn = makeEl('button', 'igcm-reply-clear', '×');
      cancelBtn.type = 'button';
      cancelBtn.setAttribute('aria-label', t('cancelReply'));
      cancelBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        clearReplyContext();
      });
      chip.appendChild(cancelBtn);
      const bannerTarget =
        meta && meta.kind === 'pill' && meta.outerRow && meta.outerRow.parentElement
          ? meta.outerRow
          : (meta && meta.anchorEl) || bar.closest('form') || bar.previousElementSibling;
      if (bannerTarget && bannerTarget.parentElement) {
        const banner = makeEl('div', 'igcm-reply-banner');
        applyIgThemeClass(banner);
        banner.dir = lang === 'ar' ? 'rtl' : 'ltr';
        banner.appendChild(chip);
        bannerTarget.insertAdjacentElement('beforebegin', banner);
      } else {
        bar.appendChild(chip);
      }
    });
  }

  function mapPostError(code) {
    switch (code) {
      case 'comments_disabled':
        return t('commentsDisabled');
      case 'gif_disabled':
        return t('gifCommentsDisabled');
      case 'photo_disabled':
        return t('photoCommentsDisabled');
      case 'feedback_required':
        return t('feedbackRequired');
      case 'spam':
        return t('spamBlocked');
      case 'not_authorized':
        return t('notAuthorized');
      case 'rate_limited':
        return t('errRateLimited');
      case 'token_expired':
        return t('featureExpired');
      case 'image_too_large':
        return t('imageTooLarge');
      case 'invalid_image_type':
        return t('invalidImageType');
      case 'invalid_dimensions':
        return t('invalidDimensions');
      case 'paused':
        return t('featurePaused');
      case 'feature_disabled':
        return t('featureDisabled');
      case 'unassigned':
        return t('featureUnassigned');
      default:
        return t('postFailed');
    }
  }

  function buildModalShell(titleText) {
    closeActiveModal();
    lastFocusedEl = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    const backdrop = makeEl('div', 'igcm-modal-backdrop');
    applyIgThemeClass(backdrop);
    backdrop.dir = lang === 'ar' ? 'rtl' : 'ltr';
    const modal = makeEl('div', 'igcm-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const header = makeEl('div', 'igcm-modal-header');
    const headInfo = makeEl('div', 'igcm-modal-head-info');
    headInfo.appendChild(makeEl('h2', 'igcm-modal-title', titleText));

    const badgeStrip = makeEl('div', 'igcm-badge-strip');
    const postingBadge = makeEl('span', 'igcm-posting-as');
    const postingDot = makeEl('span', 'igcm-status-dot');
    postingDot.setAttribute('aria-hidden', 'true');
    postingBadge.appendChild(postingDot);
    appendBidiTemplate(postingBadge, 'postingAs', 'account', posterDisplayName());
    badgeStrip.appendChild(postingBadge);

    if (replyContext && replyContext.commentId) {
      const rChip = makeEl('span', 'igcm-composer-reply-chip');
      const rSpan = makeEl('span');
      if (replyContext.username) {
        appendBidiTemplate(rSpan, 'replyingTo', 'user', '@' + replyContext.username);
      } else {
        rSpan.textContent = t('replyingToComment');
      }
      rChip.appendChild(rSpan);
      const clearBtn = makeEl('button', 'igcm-reply-clear', '×');
      clearBtn.type = 'button';
      clearBtn.setAttribute('aria-label', t('cancelReply'));
      clearBtn.addEventListener('click', () => {
        clearReplyContext();
        rChip.remove();
      });
      rChip.appendChild(clearBtn);
      badgeStrip.appendChild(rChip);
    }
    headInfo.appendChild(badgeStrip);
    header.appendChild(headInfo);

    const closeBtn = makeEl('button', 'igcm-modal-close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', t('close'));
    closeBtn.appendChild(createCloseIconSvg());
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeActiveModal();
    });
    header.appendChild(closeBtn);
    modal.appendChild(header);

    const body = makeEl('div', 'igcm-modal-body');

    const posterClean = String(posterState().username || '').replace(/^@/, '').trim();
    const webUser = detectActiveWebUsername();
    if (webUser && posterClean && webUser.toLowerCase() !== posterClean.toLowerCase()) {
      body.appendChild(
        makeEl('p', 'igcm-mismatch-banner', t('accountMismatchWarning', { web: webUser, poster: posterClean }))
      );
    }

    const errorBox = makeEl('p', 'igcm-modal-error igcm-hidden');
    body.appendChild(errorBox);
    modal.appendChild(body);

    backdrop.appendChild(modal);
    // Stop bubble-phase propagation for interaction/focus events so Instagram's floating
    // Reels comments popover does not interpret modal clicks as outside-clicks and close.
    const modalStopEvents = [
      'pointerdown',
      'mousedown',
      'pointerup',
      'mouseup',
      'touchstart',
      'touchend',
      'contextmenu',
      'keydown',
      'focusin',
      'focusout',
    ];
    for (const evName of modalStopEvents) {
      const opts = evName === 'touchstart' || evName === 'touchend' ? { passive: true } : false;
      backdrop.addEventListener(
        evName,
        (e) => {
          e.stopPropagation();
        },
        opts
      );
    }
    backdrop.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === backdrop) closeActiveModal();
    });
    document.body.appendChild(backdrop);
    activeModal = backdrop;

    const showError = (msg) => {
      if (!msg) {
        errorBox.textContent = '';
        errorBox.classList.add('igcm-hidden');
        return;
      }
      errorBox.textContent = msg;
      errorBox.classList.remove('igcm-hidden');
    };

    return { modal, body, closeBtn, showError };
  }

  function isBarBusy(bar) {
    if (!bar) return false;
    const meta = composerMeta.get(bar);
    return Boolean(meta && (meta.inFlightCount || 0) > 0);
  }

  function createComposerBusyLock(meta) {
    const host = meta && meta.root;
    if (!host || !host.isConnected) return null;

    let addedBusyClass = false;
    try {
      if (getComputedStyle(host).position === 'static') {
        host.classList.add('igcm-composer-busy');
        addedBusyClass = true;
      }
    } catch {
      host.classList.add('igcm-composer-busy');
      addedBusyClass = true;
    }

    const hadAriaBusy = host.hasAttribute('aria-busy');
    const prevAriaBusy = hadAriaBusy ? host.getAttribute('aria-busy') : null;
    host.setAttribute('aria-busy', 'true');

    if (
      document.activeElement instanceof HTMLElement &&
      host.contains(document.activeElement)
    ) {
      document.activeElement.blur();
    }

    const overlay = makeEl('div', 'igcm-composer-overlay');
    overlay.setAttribute('role', 'status');
    overlay.setAttribute('aria-live', 'polite');
    overlay.setAttribute('aria-label', t('sending'));
    applyIgThemeClass(overlay);

    const spinner = makeEl('span', 'igcm-spinner igcm-composer-overlay-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    overlay.appendChild(spinner);
    host.appendChild(overlay);

    const blockInteraction = (e) => {
      if (e.type === 'keydown' && e.key === 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
    };

    const blockFocusIn = (e) => {
      if (e.target instanceof HTMLElement && host.contains(e.target) && e.target !== overlay) {
        e.target.blur();
      }
    };

    const blockedEvents = [
      'keydown',
      'beforeinput',
      'input',
      'paste',
      'submit',
      'click',
      'pointerdown',
      'mousedown',
      'touchstart',
    ];
    for (const evt of blockedEvents) {
      host.addEventListener(evt, blockInteraction, true);
    }
    host.addEventListener('focusin', blockFocusIn, true);

    let released = false;
    const lock = {
      host,
      overlay,
      release() {
        if (released) return;
        released = true;
        activeBusyLocks.delete(lock);
        for (const evt of blockedEvents) {
          host.removeEventListener(evt, blockInteraction, true);
        }
        host.removeEventListener('focusin', blockFocusIn, true);
        if (overlay.parentNode) overlay.remove();
        if (addedBusyClass) host.classList.remove('igcm-composer-busy');
        if (hadAriaBusy) host.setAttribute('aria-busy', prevAriaBusy);
        else host.removeAttribute('aria-busy');
      },
    };
    activeBusyLocks.add(lock);
    return lock;
  }

  function releaseAllComposerBusyLocks() {
    for (const lock of [...activeBusyLocks]) {
      lock.release();
    }
  }

  function setBarPosting(bar, delta) {
    if (!bar) return;
    const meta = composerMeta.get(bar);
    if (!meta) return;
    const prev = meta.inFlightCount || 0;
    meta.inFlightCount = Math.max(0, prev + delta);
    if (meta.inFlightCount > 0) {
      bar.classList.add('igcm-is-posting');
      if (!meta.busyLock) {
        meta.busyLock = createComposerBusyLock(meta);
      }
    } else {
      bar.classList.remove('igcm-is-posting');
      if (meta.busyLock) {
        meta.busyLock.release();
        meta.busyLock = null;
      }
    }
    applyComposerCapabilities(bar, meta.lastMediaId || '');
  }

  function applyComposerCapabilities(bar, mediaId) {
    const meta = composerMeta.get(bar);
    if (!meta) return;
    const caps = (mediaId && mediaCapCache.get(mediaId)) || null;
    const busy = (meta.inFlightCount || 0) > 0;
    const commentsOff = Boolean(caps && caps.commentsDisabled);
    const gifOff = Boolean(commentsOff || (caps && caps.gifDisabled));
    const photoOff = Boolean(commentsOff || (caps && caps.photoDisabled));

    meta.gifBtn.disabled = busy || gifOff;
    meta.gifBtn.setAttribute('aria-disabled', meta.gifBtn.disabled ? 'true' : 'false');
    meta.gifBtn.title = commentsOff ? t('commentsDisabled') : gifOff ? t('gifCommentsDisabled') : t('postGifLabel');

    meta.photoBtn.disabled = busy || photoOff;
    meta.photoBtn.setAttribute('aria-disabled', meta.photoBtn.disabled ? 'true' : 'false');
    meta.photoBtn.title = commentsOff ? t('commentsDisabled') : photoOff ? t('photoCommentsDisabled') : t('postPhotoLabel');
  }

  function updateAllComposersForMedia(mediaId) {
    if (!mediaId) return;
    document.querySelectorAll('.igcm-composer-bar').forEach((bar) => {
      const meta = composerMeta.get(bar);
      if (meta && meta.lastMediaId === mediaId) {
        applyComposerCapabilities(bar, mediaId);
      }
    });
  }

  function syncComposerCapabilities(bar) {
    const meta = composerMeta.get(bar);
    if (!meta || !posterState().active) return;
    const mediaId = extractComposerMediaId(meta) || '';
    if (meta.lastMediaId && meta.lastMediaId !== mediaId && replyContext && replyContext.mediaId === meta.lastMediaId) {
      clearReplyContext();
    }
    meta.lastMediaId = mediaId;
    applyComposerCapabilities(bar, mediaId);
    if (!mediaId || queriedCapIds.has(mediaId)) return;

    const prevTimer = capDebounceTimers.get(bar);
    if (prevTimer) clearTimeout(prevTimer);
    const timer = setTimeout(async () => {
      capDebounceTimers.delete(bar);
      if (!bar.isConnected || !posterState().active) return;
      const currentMeta = composerMeta.get(bar);
      if (!currentMeta || currentMeta.lastMediaId !== mediaId || queriedCapIds.has(mediaId)) return;
      queriedCapIds.add(mediaId);
      const res = await send({ type: 'GET_MEDIA_CAPABILITIES', mediaId, fetch: true });
      if (res && res.ok && res.capabilities) {
        mediaCapCache.set(mediaId, res.capabilities);
        updateAllComposersForMedia(mediaId);
      } else if (res && (res.error === 'token_expired' || res.error === 'paused' || res.error === 'feature_disabled')) {
        queriedCapIds.delete(mediaId);
      }
    }, CAP_DEBOUNCE_MS);
    capDebounceTimers.set(bar, timer);
  }

  function recordLocalRejectionCapability(mediaId, errCode, returnedCap) {
    if (!mediaId) return;
    if (returnedCap && typeof returnedCap === 'object') {
      mediaCapCache.set(mediaId, returnedCap);
      updateAllComposersForMedia(mediaId);
      return;
    }
    if (errCode !== 'comments_disabled' && errCode !== 'gif_disabled' && errCode !== 'photo_disabled') return;
    const prev = mediaCapCache.get(mediaId) || { commentsDisabled: false, gifDisabled: false, photoDisabled: false, reason: '' };
    const next = Object.assign({}, prev);
    if (errCode === 'comments_disabled') next.commentsDisabled = true;
    if (errCode === 'gif_disabled') next.gifDisabled = true;
    if (errCode === 'photo_disabled') next.photoDisabled = true;
    next.reason = errCode;
    mediaCapCache.set(mediaId, next);
    updateAllComposersForMedia(mediaId);
  }

  function openGifPicker(mediaId, descriptor, bar) {
    if (isBarBusy(bar)) return;
    if (!mediaId) {
      showToast(t('missingPostId'), true);
      return;
    }
    const anchorEl = (descriptor && descriptor.anchorEl) || descriptor;
    const { body, showError } = buildModalShell(t('gifPickerTitle'));

    // Segmented Tabs: Trending & Search vs Favorites
    const tabs = makeEl('div', 'igcm-modal-tabs');
    tabs.setAttribute('role', 'tablist');
    const searchTabBtn = makeEl('button', 'igcm-modal-tab active', t('tabTrendingSearch'));
    searchTabBtn.type = 'button';
    searchTabBtn.setAttribute('role', 'tab');
    searchTabBtn.setAttribute('aria-selected', 'true');
    const favTabBtn = makeEl('button', 'igcm-modal-tab');
    favTabBtn.type = 'button';
    favTabBtn.setAttribute('role', 'tab');
    favTabBtn.setAttribute('aria-selected', 'false');
    favTabBtn.appendChild(createStarIconSvg(true));
    favTabBtn.appendChild(makeEl('span', '', t('tabFavorites')));
    const favCountBadge = makeEl('span', 'igcm-tab-count', '0');
    favTabBtn.appendChild(favCountBadge);
    tabs.appendChild(searchTabBtn);
    tabs.appendChild(favTabBtn);
    body.appendChild(tabs);

    const searchWrap = makeEl('div', 'igcm-search-wrap');
    const searchIcon = makeEl('span', 'igcm-search-icon');
    searchIcon.setAttribute('aria-hidden', 'true');
    searchIcon.appendChild(createSearchIconSvg());
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'igcm-gif-search';
    searchInput.placeholder = t('searchGifsPlaceholder');
    searchInput.maxLength = 80;
    searchWrap.appendChild(searchIcon);
    searchWrap.appendChild(searchInput);
    body.appendChild(searchWrap);

    const sectionLabel = makeEl('p', 'igcm-gif-section-label', t('trendingGifs'));
    body.appendChild(sectionLabel);

    const grid = makeEl('div', 'igcm-gif-grid');
    body.appendChild(grid);

    let sending = false;
    let cspBlockedCdn = false;
    let activeTab = 'search';
    let lastLoadedQuery = null;
    let favoriteItems = [];
    const favoriteIds = new Set();
    let imgObserver = null;
    let sentinelObserver = null;

    const disconnectObservers = () => {
      if (imgObserver) {
        imgObserver.disconnect();
        imgObserver = null;
      }
      if (sentinelObserver) {
        sentinelObserver.disconnect();
        sentinelObserver = null;
      }
    };

    const onCspViolation = (e) => {
      if (e && /fbsbx\.com/i.test(String(e.blockedURI || ''))) {
        cspBlockedCdn = true;
      }
    };
    document.addEventListener('securitypolicyviolation', onCspViolation);

    const updateFavCount = () => {
      favCountBadge.textContent = String(favoriteIds.size);
    };

    const loadFavoritesList = async () => {
      const res = await send({ type: 'FAVORITES_LIST', kind: 'gif' });
      if (!activeModal || !res || !res.ok || !Array.isArray(res.items)) return;
      favoriteItems = res.items;
      favoriteIds.clear();
      for (const it of favoriteItems) favoriteIds.add(it.id);
      updateFavCount();
      if (activeTab === 'favorites') {
        renderFavoritesGrid();
      } else {
        grid.querySelectorAll('.igcm-tile-star').forEach((btn) => {
          const isFav = favoriteIds.has(btn.dataset.gifId);
          btn.classList.toggle('igcm-is-fav', isFav);
          btn.replaceChildren(createStarIconSvg(isFav));
          btn.title = isFav ? t('unfavoriteGifBtn') : t('favoriteGifBtn');
          btn.setAttribute('aria-label', btn.title);
        });
      }
    };

    const renderFallbackTile = (tile, item) => {
      tile.replaceChildren();
      const box = makeEl('div', 'igcm-gif-fallback');
      box.appendChild(makeEl('span', '', item.title || item.altText || t('gifPreviewBlocked')));
      const previewUrl = item.gifUrl || item.webpUrl;
      if (previewUrl) {
        const link = makeEl('a', '', t('openGifPreview'));
        link.href = previewUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.addEventListener('click', (e) => e.stopPropagation());
        box.appendChild(link);
      }
      tile.appendChild(box);
    };

    const submitGif = async (item) => {
      if (sending || isBarBusy(bar)) return;
      sending = true;
      showError('');
      const activeReply =
        replyContext && replyContext.mediaId === mediaId ? Object.assign({}, replyContext) : null;
      const repliedToId = activeReply ? activeReply.commentId : undefined;
      const mediaUrl = item.gifUrl || item.webpUrl || '';
      const initialAvatar = findAdjacentComposerAvatarUrl(descriptor);
      const initialUser = cleanHandle(posterState().username);
      const composerShortcode = extractComposerShortcode(descriptor) || '';

      disconnectObservers();
      document.removeEventListener('securitypolicyviolation', onCspViolation);
      clearReplyContext();
      closeActiveModal();
      setBarPosting(bar, 1);

      let pending = null;
      let res = null;
      try {
        pending = insertPendingComment({
          accountUsername: initialUser,
          profilePicUrl: initialAvatar,
          mediaUrl,
          alt: item.altText || item.title || 'GIF',
          isReply: Boolean(repliedToId),
          repliedToCommentId: repliedToId,
          activeReply,
          anchorEl,
        });
        if (pending && pending.imgEl) {
          lightboxMetaMap.set(pending.imgEl, {
            type: 'image',
            kind: 'gif',
            url: mediaUrl,
            giphyMediaId: item.id,
            gifUrl: item.gifUrl || '',
            webpUrl: item.webpUrl || '',
            mp4Url: item.mp4Url || '',
            width: item.width || 0,
            height: item.height || 0,
            title: item.title || '',
            alt: item.altText || item.title || 'GIF',
          });
        }

        res = await send({
          type: 'POST_GIF_COMMENT',
          mediaId,
          gifMediaId: item.id,
          repliedToCommentId: repliedToId,
        });
      } catch {
        res = { ok: false, error: 'post_failed' };
      } finally {
        setBarPosting(bar, -1);
      }

      if (res && res.ok) {
        const who = res.accountUsername ? '@' + cleanHandle(res.accountUsername) : posterDisplayName();
        finalizeLiveComment(pending, {
          commentPk: res.commentPk,
          accountUsername: res.accountUsername || initialUser,
          profilePicUrl: res.profilePicUrl || initialAvatar,
          mediaUrl,
          alt: item.altText || item.title || 'GIF',
          isReply: Boolean(repliedToId),
          repliedToCommentId: repliedToId,
          parentCommentId: res.parentCommentId || '',
          createdAtUtc: res.createdAtUtc || 0,
          mediaCode: res.mediaCode || '',
          shortcode: composerShortcode,
          mediaId,
          activeReply,
          anchorEl,
          descriptor,
          tempObjectUrl: '',
        });
        return;
      }

      if (pending && pending.card) pending.card.remove();
      if (!replyContext && activeReply && extractComposerMediaId(descriptor) === activeReply.mediaId) {
        replyContext = activeReply;
        refreshReplyChips();
      }
      const errCode = (res && (res.error || res.errorCode)) || 'post_failed';
      recordLocalRejectionCapability(mediaId, errCode, res && res.mediaCapability);
      showToast(mapPostError(errCode), true);
      if (errCode === 'token_expired' || errCode === 'paused' || errCode === 'feature_disabled') {
        await refreshStatus();
      }
    };

    const toggleGifFavorite = async (item, starBtn) => {
      const currentlyFav = favoriteIds.has(item.id);
      starBtn.disabled = true;
      try {
        if (currentlyFav) {
          const del = await send({ type: 'FAVORITES_DELETE', kind: 'gif', id: item.id });
          if (del && del.ok) {
            favoriteIds.delete(item.id);
            favoriteItems = favoriteItems.filter((x) => x.id !== item.id);
            updateFavCount();
            showToast(t('removedFromFavorites'), false);
            if (activeTab === 'favorites') {
              renderFavoritesGrid();
              return;
            }
          }
        } else {
          let thumbBase64 = '';
          let thumbMime = '';
          const thumbUrl = item.webpUrl || item.gifUrl;
          if (thumbUrl) {
            const fetched = await fetchMediaBlobSafe(thumbUrl, 1024 * 1024);
            if (fetched.ok && fetched.blob) {
              thumbBase64 = fetched.base64 || bytesToBase64(new Uint8Array(await fetched.blob.arrayBuffer()));
              thumbMime = fetched.mimeType || fetched.blob.type || 'image/webp';
            }
          }
          const saved = await send({
            type: 'FAVORITES_SAVE_GIF',
            item: {
              id: item.id,
              title: item.title || '',
              altText: item.altText || 'GIF',
              width: item.width || 0,
              height: item.height || 0,
              isSticker: Boolean(item.isSticker),
              gifUrl: item.gifUrl || '',
              webpUrl: item.webpUrl || '',
              mp4Url: item.mp4Url || '',
            },
            thumbBase64,
            thumbMime,
          });
          if (saved && saved.ok && saved.item) {
            favoriteIds.add(item.id);
            favoriteItems.unshift(saved.item);
            updateFavCount();
            showToast(t('addedToFavorites'), false);
          } else {
            showToast(saved && saved.error === 'favorites_full' ? t('favoritesFull') : t('favoriteSaveFailed'), true);
          }
        }
        const nowFav = favoriteIds.has(item.id);
        starBtn.classList.toggle('igcm-is-fav', nowFav);
        starBtn.replaceChildren(createStarIconSvg(nowFav));
        starBtn.title = nowFav ? t('unfavoriteGifBtn') : t('favoriteGifBtn');
        starBtn.setAttribute('aria-label', starBtn.title);
      } finally {
        starBtn.disabled = false;
      }
    };

    const ensureImgObserver = () => {
      if (imgObserver) return imgObserver;
      if (typeof IntersectionObserver !== 'function') return null;
      imgObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const img = entry.target;
            const deferred = img.dataset.src;
            if (deferred) {
              img.src = deferred;
              delete img.dataset.src;
            }
            imgObserver.unobserve(img);
          }
        },
        { root: grid, rootMargin: '120px' }
      );
      return imgObserver;
    };

    const createGifTileWrap = (item, useCachedThumb) => {
      const wrap = makeEl('div', 'igcm-gif-tile-wrap');
      const tile = makeEl('button', 'igcm-gif-tile');
      tile.type = 'button';
      tile.title = item.title || item.altText || 'GIF';

      let thumbUrl = '';
      if (useCachedThumb && item.thumbBase64) {
        try {
          const blob = base64ToBlob(item.thumbBase64, item.thumbMime || 'image/webp');
          thumbUrl = URL.createObjectURL(blob);
          modalObjectUrls.push(thumbUrl);
        } catch {
          thumbUrl = '';
        }
      }
      if (!thumbUrl) thumbUrl = item.webpUrl || item.gifUrl;

      if (!thumbUrl || (cspBlockedCdn && !thumbUrl.startsWith('blob:'))) {
        renderFallbackTile(tile, item);
      } else {
        const img = document.createElement('img');
        img.alt = item.altText || item.title || 'GIF';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => renderFallbackTile(tile, item));
        const obs = ensureImgObserver();
        if (obs && !thumbUrl.startsWith('blob:')) {
          img.dataset.src = thumbUrl;
          obs.observe(img);
        } else {
          img.src = thumbUrl;
        }
        tile.appendChild(img);
      }
      tile.addEventListener('click', (e) => {
        e.stopPropagation();
        submitGif(item);
      });
      wrap.appendChild(tile);

      const isFav = favoriteIds.has(item.id);
      const starBtn = makeEl('button', isFav ? 'igcm-tile-star igcm-is-fav' : 'igcm-tile-star');
      starBtn.type = 'button';
      starBtn.dataset.gifId = item.id;
      starBtn.title = isFav ? t('unfavoriteGifBtn') : t('favoriteGifBtn');
      starBtn.setAttribute('aria-label', starBtn.title);
      starBtn.appendChild(createStarIconSvg(isFav));
      starBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleGifFavorite(item, starBtn);
      });
      wrap.appendChild(starBtn);

      return wrap;
    };

    const renderBatchedGifs = (items, useCachedThumb) => {
      disconnectObservers();
      grid.replaceChildren();
      let rendered = 0;

      const appendNextBatch = () => {
        const oldSentinel = grid.querySelector('.igcm-lazy-sentinel');
        if (oldSentinel) oldSentinel.remove();
        const slice = items.slice(rendered, rendered + GIF_BATCH_SIZE);
        for (const item of slice) {
          grid.appendChild(createGifTileWrap(item, useCachedThumb));
        }
        rendered += slice.length;
        if (rendered < items.length) {
          const sentinel = makeEl('div', 'igcm-lazy-sentinel');
          grid.appendChild(sentinel);
          if (typeof IntersectionObserver === 'function') {
            if (!sentinelObserver) {
              sentinelObserver = new IntersectionObserver(
                (entries) => {
                  if (entries.some((e) => e.isIntersecting)) {
                    appendNextBatch();
                  }
                },
                { root: grid, rootMargin: '120px' }
              );
            }
            sentinelObserver.observe(sentinel);
          } else {
            appendNextBatch();
          }
        }
      };

      appendNextBatch();
    };

    const renderFavoritesGrid = () => {
      showError('');
      sectionLabel.textContent = t('tabFavorites');
      if (!favoriteItems.length) {
        disconnectObservers();
        grid.replaceChildren(makeEl('p', 'igcm-empty-msg', t('noFavoriteGifs')));
        return;
      }
      renderBatchedGifs(favoriteItems, true);
    };

    const loadGifs = async (query, forceReload) => {
      const normalized = String(query || '').trim();
      if (!forceReload && lastLoadedQuery === normalized) return;
      lastLoadedQuery = normalized;
      const gen = ++gifRequestGen;
      showError('');
      sectionLabel.textContent = normalized ? t('loadingGifs') : t('trendingGifs');
      disconnectObservers();
      grid.replaceChildren();
      for (let i = 0; i < 6; i++) {
        grid.appendChild(makeEl('div', 'igcm-gif-skeleton'));
      }
      const res = await send({ type: 'SEARCH_COMMENT_GIFS', query: normalized });
      if (gen !== gifRequestGen || !activeModal || activeTab !== 'search') return;
      sectionLabel.textContent = normalized ? normalized : t('trendingGifs');
      if (!res || !res.ok || !Array.isArray(res.items)) {
        lastLoadedQuery = null;
        grid.replaceChildren();
        showError(mapPostError((res && res.error) || 'gifSearchFailed'));
        return;
      }
      if (!res.items.length) {
        grid.replaceChildren(makeEl('p', 'igcm-empty-msg', t('noGifsFound')));
        return;
      }
      renderBatchedGifs(res.items, false);
    };

    const setTab = (tab) => {
      activeTab = tab === 'favorites' ? 'favorites' : 'search';
      const isFavTab = activeTab === 'favorites';
      searchTabBtn.classList.toggle('active', !isFavTab);
      searchTabBtn.setAttribute('aria-selected', String(!isFavTab));
      favTabBtn.classList.toggle('active', isFavTab);
      favTabBtn.setAttribute('aria-selected', String(isFavTab));
      searchWrap.classList.toggle('igcm-hidden', isFavTab);
      if (isFavTab) {
        renderFavoritesGrid();
      } else {
        loadGifs(searchInput.value.trim(), true);
      }
    };

    searchTabBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setTab('search');
    });
    favTabBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setTab('favorites');
    });

    searchInput.addEventListener('input', () => {
      clearTimeout(gifDebounceTimer);
      const q = searchInput.value.trim();
      gifDebounceTimer = setTimeout(() => {
        if (activeTab === 'search') loadGifs(q, false);
      }, GIF_DEBOUNCE_MS);
    });
    searchInput.addEventListener('search', () => {
      clearTimeout(gifDebounceTimer);
      if (activeTab === 'search') loadGifs(searchInput.value.trim(), false);
    });

    const origRemove = activeModal.remove.bind(activeModal);
    activeModal.remove = () => {
      disconnectObservers();
      document.removeEventListener('securitypolicyviolation', onCspViolation);
      origRemove();
    };

    searchInput.focus();
    loadFavoritesList().catch(() => {});
    loadGifs('', false);
  }

  function bytesToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  async function decodeImageFile(file) {
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file);
        return { source: bitmap, width: bitmap.width, height: bitmap.height, cleanup: () => bitmap.close() };
      } catch {
        // Fallback below
      }
    }
    const objUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('decode_failed'));
        el.src = objUrl;
      });
      return {
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        cleanup: () => URL.revokeObjectURL(objUrl),
      };
    } catch (err) {
      URL.revokeObjectURL(objUrl);
      throw err;
    }
  }

  async function prepareJpegBlob(file) {
    if (!file || !/^image\/(?:jpeg|png|webp)$/i.test(file.type)) {
      return { ok: false, error: 'invalid_image_type' };
    }
    if (file.size > MAX_RAW_IMAGE_BYTES) {
      return { ok: false, error: 'image_too_large' };
    }
    let decoded = null;
    try {
      decoded = await decodeImageFile(file);
      const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(decoded.width, decoded.height));
      const width = Math.max(1, Math.round(decoded.width * scale));
      const height = Math.max(1, Math.round(decoded.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      // Fill white background so PNG/WebP transparency does not turn black in JPEG,
      // and Canvas re-encode automatically strips EXIF/GPS metadata.
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(decoded.source, 0, 0, width, height);

      let blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
      if (!blob) return { ok: false, error: 'prepare_failed' };
      if (blob.size > STEP_DOWN_BYTES) {
        const smaller = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.72));
        if (smaller) blob = smaller;
      }
      if (blob.size > MAX_UPLOAD_BYTES) return { ok: false, error: 'image_too_large' };
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { ok: true, blob, bytes, width, height };
    } catch {
      return { ok: false, error: 'prepare_failed' };
    } finally {
      if (decoded && decoded.cleanup) decoded.cleanup();
    }
  }

  function openPhotoComposer(mediaId, descriptor, bar) {
    if (isBarBusy(bar)) return;
    if (!mediaId) {
      showToast(t('missingPostId'), true);
      return;
    }
    const anchorEl = (descriptor && descriptor.anchorEl) || descriptor;
    const { modal, body, showError } = buildModalShell(t('photoComposerTitle'));

    const toolbar = makeEl('div', 'igcm-photo-toolbar');

    const uploadInput = document.createElement('input');
    uploadInput.type = 'file';
    uploadInput.accept = 'image/jpeg,image/png,image/webp';
    uploadInput.className = 'igcm-hidden';
    uploadInput.addEventListener('click', (e) => e.stopPropagation());

    const addLibInput = document.createElement('input');
    addLibInput.type = 'file';
    addLibInput.accept = 'image/jpeg,image/png,image/webp';
    addLibInput.className = 'igcm-hidden';
    addLibInput.addEventListener('click', (e) => e.stopPropagation());

    const uploadBtn = makeEl('button', 'igcm-btn-primary');
    uploadBtn.type = 'button';
    uploadBtn.appendChild(createUploadIconSvg());
    uploadBtn.appendChild(makeEl('span', '', t('uploadFromDevice')));
    uploadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      uploadInput.click();
    });

    const addLibBtn = makeEl('button', 'igcm-btn-secondary');
    addLibBtn.type = 'button';
    addLibBtn.appendChild(createStarIconSvg(false));
    addLibBtn.appendChild(makeEl('span', '', t('addToLibrary')));
    addLibBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      addLibInput.click();
    });

    toolbar.appendChild(uploadBtn);
    toolbar.appendChild(addLibBtn);
    toolbar.appendChild(uploadInput);
    toolbar.appendChild(addLibInput);

    const sectionLabel = makeEl('p', 'igcm-gif-section-label', t('savedImagesHeading'));
    const grid = makeEl('div', 'igcm-photo-grid');

    body.appendChild(toolbar);
    body.appendChild(sectionLabel);
    body.appendChild(grid);

    let savedImages = [];

    const clearPreviewSection = () => {
      const oldPreview = body.querySelector('.igcm-photo-preview-stage');
      if (oldPreview) oldPreview.remove();
      const oldActions = modal.querySelector('.igcm-modal-actions');
      if (oldActions) oldActions.remove();
    };

    const showLibraryView = () => {
      clearPreviewSection();
      showError('');
      toolbar.classList.remove('igcm-hidden');
      sectionLabel.classList.remove('igcm-hidden');
      grid.classList.remove('igcm-hidden');
    };

    const submitPreparedPhoto = async (prepared, saveToLibraryFirst) => {
      if (isBarBusy(bar)) return;
      const activeReply =
        replyContext && replyContext.mediaId === mediaId ? Object.assign({}, replyContext) : null;
      const repliedToId = activeReply ? activeReply.commentId : undefined;
      const cardBlobUrl = URL.createObjectURL(prepared.blob);
      const initialAvatar = findAdjacentComposerAvatarUrl(descriptor);
      const initialUser = cleanHandle(posterState().username);
      const composerShortcode = extractComposerShortcode(descriptor) || '';
      const b64 = bytesToBase64(prepared.bytes);

      if (saveToLibraryFirst && prepared.bytes.byteLength <= MAX_FAVORITE_IMAGE_BYTES) {
        send({
          type: 'FAVORITES_SAVE_IMAGE',
          base64: b64,
          mimeType: 'image/jpeg',
          width: prepared.width,
          height: prepared.height,
        }).then((saved) => {
          if (saved && saved.ok) showToast(t('savedToLibrary'), false);
        });
      }

      clearReplyContext();
      closeActiveModal();
      setBarPosting(bar, 1);

      let pending = null;
      let res = null;
      try {
        pending = insertPendingComment({
          accountUsername: initialUser,
          profilePicUrl: initialAvatar,
          mediaUrl: cardBlobUrl,
          alt: 'Comment photo',
          isReply: Boolean(repliedToId),
          repliedToCommentId: repliedToId,
          activeReply,
          anchorEl,
        });

        res = await send({
          type: 'POST_PHOTO_COMMENT',
          mediaId,
          mimeType: 'image/jpeg',
          width: prepared.width,
          height: prepared.height,
          base64: b64,
          repliedToCommentId: repliedToId,
        });
      } catch {
        res = { ok: false, error: 'post_failed' };
      } finally {
        setBarPosting(bar, -1);
      }

      if (res && res.ok) {
        const mediaUrl = res.imageUrl || cardBlobUrl;
        finalizeLiveComment(pending, {
          commentPk: res.commentPk,
          accountUsername: res.accountUsername || initialUser,
          profilePicUrl: res.profilePicUrl || initialAvatar,
          mediaUrl,
          alt: 'Comment photo',
          isReply: Boolean(repliedToId),
          repliedToCommentId: repliedToId,
          parentCommentId: res.parentCommentId || '',
          createdAtUtc: res.createdAtUtc || 0,
          mediaCode: res.mediaCode || '',
          shortcode: composerShortcode,
          mediaId,
          activeReply,
          anchorEl,
          descriptor,
          tempObjectUrl: cardBlobUrl,
        });
        return;
      }

      if (pending && pending.card) pending.card.remove();
      URL.revokeObjectURL(cardBlobUrl);
      if (!replyContext && activeReply && extractComposerMediaId(descriptor) === activeReply.mediaId) {
        replyContext = activeReply;
        refreshReplyChips();
      }
      const errCode = (res && (res.error || res.errorCode)) || 'post_failed';
      recordLocalRejectionCapability(mediaId, errCode, res && res.mediaCapability);
      showToast(mapPostError(errCode), true);
      if (errCode === 'token_expired' || errCode === 'paused' || errCode === 'feature_disabled') {
        await refreshStatus();
      }
    };

    const showPreparedPreview = (prepared, allowSaveToggle) => {
      clearPreviewSection();
      showError('');
      toolbar.classList.add('igcm-hidden');
      sectionLabel.classList.add('igcm-hidden');
      grid.classList.add('igcm-hidden');

      const previewStage = makeEl('div', 'igcm-photo-preview-stage');
      if (activePreviewObjectUrl) {
        URL.revokeObjectURL(activePreviewObjectUrl);
        activePreviewObjectUrl = '';
      }
      activePreviewObjectUrl = URL.createObjectURL(prepared.blob);

      const previewBox = makeEl('div', 'igcm-photo-preview-box');
      const previewImg = document.createElement('img');
      previewImg.src = activePreviewObjectUrl;
      previewImg.alt = 'Prepared photo preview';
      previewBox.appendChild(previewImg);
      previewStage.appendChild(previewBox);

      const kb = Math.max(1, Math.round(prepared.bytes.byteLength / 1024));
      const metaRow = makeEl('p', 'igcm-photo-meta');
      metaRow.appendChild(makeEl('span', 'igcm-bidi-handle', prepared.width + '×' + prepared.height + ' · JPEG'));
      metaRow.appendChild(makeEl('span', 'igcm-bidi-handle', kb + ' KB'));
      previewStage.appendChild(metaRow);

      let saveCheckbox = null;
      if (allowSaveToggle && prepared.bytes.byteLength <= MAX_FAVORITE_IMAGE_BYTES) {
        const label = makeEl('label', 'igcm-save-lib-row');
        saveCheckbox = document.createElement('input');
        saveCheckbox.type = 'checkbox';
        saveCheckbox.checked = false;
        label.appendChild(saveCheckbox);
        label.appendChild(makeEl('span', '', t('saveToLibraryToggle')));
        previewStage.appendChild(label);
      }

      body.appendChild(previewStage);

      const actions = makeEl('div', 'igcm-modal-actions igcm-split-actions');
      const backBtn = makeEl('button', 'igcm-btn-secondary', t('backToLibrary'));
      backBtn.type = 'button';
      backBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        showLibraryView();
      });

      const right = makeEl('div', 'igcm-actions-right');
      const cancelBtn = makeEl('button', 'igcm-btn-secondary', t('cancel'));
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeActiveModal();
      });
      const sendBtn = makeEl('button', 'igcm-btn-primary', t('send'));
      sendBtn.type = 'button';
      let sending = false;
      sendBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (sending) return;
        sending = true;
        await submitPreparedPhoto(prepared, Boolean(saveCheckbox && saveCheckbox.checked));
      });
      right.appendChild(cancelBtn);
      right.appendChild(sendBtn);
      actions.appendChild(backBtn);
      actions.appendChild(right);
      modal.appendChild(actions);
    };

    const renderSavedGrid = () => {
      grid.replaceChildren();
      if (!savedImages.length) {
        grid.appendChild(makeEl('p', 'igcm-empty-msg', t('noSavedImages')));
        return;
      }
      for (const item of savedImages) {
        let objUrl = '';
        try {
          const blob = base64ToBlob(item.base64, item.mimeType || 'image/jpeg');
          objUrl = URL.createObjectURL(blob);
          modalObjectUrls.push(objUrl);
        } catch {
          continue;
        }
        const wrap = makeEl('div', 'igcm-photo-tile-wrap');
        const tile = makeEl('button', 'igcm-photo-tile');
        tile.type = 'button';
        const img = document.createElement('img');
        img.src = objUrl;
        img.alt = 'Saved image';
        img.loading = 'lazy';
        img.decoding = 'async';
        tile.appendChild(img);
        tile.addEventListener('click', async (e) => {
          e.stopPropagation();
          try {
            const blob = base64ToBlob(item.base64, item.mimeType || 'image/jpeg');
            const file = new File([blob], 'saved.' + guessMediaExtension(item.mimeType, ''), {
              type: item.mimeType || 'image/jpeg',
            });
            const prepared = await prepareJpegBlob(file);
            if (!prepared.ok) {
              showError(prepared.error === 'prepare_failed' ? t('prepareImageFailed') : mapPostError(prepared.error));
              return;
            }
            showPreparedPreview(prepared, false);
          } catch {
            showError(t('prepareImageFailed'));
          }
        });
        wrap.appendChild(tile);

        const delBtn = makeEl('button', 'igcm-tile-del');
        delBtn.type = 'button';
        delBtn.title = t('removeSavedImage');
        delBtn.setAttribute('aria-label', t('removeSavedImage'));
        delBtn.appendChild(createTrashIconSvg());
        delBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const confirmed = await openIgConfirmDialog({
            title: t('savedDeleteTitle'),
            message: t('savedDeleteImageMsg'),
            confirmText: t('btnDelete'),
            cancelText: t('cancel'),
          });
          if (!confirmed) return;
          delBtn.disabled = true;
          const res = await send({ type: 'FAVORITES_DELETE', kind: 'image', id: item.id });
          if (res && res.ok) {
            savedImages = savedImages.filter((x) => x.id !== item.id);
            renderSavedGrid();
            showToast(t('removedFromFavorites'), false);
          } else {
            delBtn.disabled = false;
          }
        });
        wrap.appendChild(delBtn);
        grid.appendChild(wrap);
      }
    };

    const loadSavedImages = async () => {
      const res = await send({ type: 'FAVORITES_LIST', kind: 'image' });
      if (!activeModal || !res || !res.ok || !Array.isArray(res.items)) return;
      savedImages = res.items;
      renderSavedGrid();
    };

    uploadInput.addEventListener('change', async (e) => {
      e.stopPropagation();
      const file = uploadInput.files && uploadInput.files[0];
      uploadInput.value = '';
      if (!file) return;
      const prepared = await prepareJpegBlob(file);
      if (!prepared.ok) {
        showError(prepared.error === 'prepare_failed' ? t('prepareImageFailed') : mapPostError(prepared.error));
        return;
      }
      showPreparedPreview(prepared, true);
    });

    addLibInput.addEventListener('change', async (e) => {
      e.stopPropagation();
      const file = addLibInput.files && addLibInput.files[0];
      addLibInput.value = '';
      if (!file) return;
      const prepared = await prepareJpegBlob(file);
      if (!prepared.ok) {
        showError(prepared.error === 'prepare_failed' ? t('prepareImageFailed') : mapPostError(prepared.error));
        return;
      }
      if (prepared.bytes.byteLength > MAX_FAVORITE_IMAGE_BYTES) {
        showError(t('imageTooLarge'));
        return;
      }
      const saved = await send({
        type: 'FAVORITES_SAVE_IMAGE',
        base64: bytesToBase64(prepared.bytes),
        mimeType: 'image/jpeg',
        width: prepared.width,
        height: prepared.height,
      });
      if (saved && saved.ok) {
        showToast(t('savedToLibrary'), false);
        await loadSavedImages();
      } else {
        showError(saved && saved.error === 'favorites_full' ? t('favoritesFull') : t('favoriteSaveFailed'));
      }
    });

    grid.replaceChildren(makeEl('p', 'igcm-empty-msg', '...'));
    loadSavedImages().catch(() => {
      grid.replaceChildren(makeEl('p', 'igcm-empty-msg', t('noSavedImages')));
    });
  }

  function isFlexRow(el) {
    if (!el || el.nodeType !== 1) return false;
    const cs = window.getComputedStyle(el);
    return Boolean(cs && String(cs.display || '').includes('flex') && String(cs.flexDirection || '').startsWith('row'));
  }

  function isAllowedComposerInput(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.isContentEditable) return false;
    const tag = el.tagName;
    if (tag === 'TEXTAREA') return true;
    if (tag !== 'INPUT') return false;
    const rawType = el.getAttribute('type');
    if (rawType !== null && rawType !== '' && rawType.toLowerCase() !== 'text') return false;
    if (el.type !== 'text') return false;
    const role = String(el.getAttribute('role') || '').toLowerCase();
    if (role === 'searchbox' || role === 'combobox') return false;
    if (el.hasAttribute('aria-autocomplete')) return false;
    return true;
  }

  function isExcludedComposerContext(el) {
    if (!el || !el.closest) return true;
    if (el.closest('.igcm-modal-backdrop, nav, [role="search"], header[role="banner"]')) return true;
    let cur = el;
    for (let depth = 0; depth < 10 && cur && cur !== document.body; depth++) {
      if (cur.tagName === 'MAIN' || cur.tagName === 'BODY') break;
      if (cur.querySelector && cur.querySelector('a[href*="/direct"]')) {
        const tag = cur.tagName;
        const role = cur.getAttribute ? cur.getAttribute('role') : '';
        if (tag === 'SECTION' || role === 'dialog' || role === 'complementary' || depth <= 6) {
          return true;
        }
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function isEmojiTriggerButton(btn) {
    if (!btn || btn.nodeType !== 1) return false;
    if (btn.closest('.igcm-composer-bar')) return false;
    if (btn.getAttribute('aria-haspopup') !== 'dialog') return false;
    const svg = btn.querySelector('svg');
    if (!svg) return false;
    const attrW = Number(svg.getAttribute('width')) || 0;
    const attrH = Number(svg.getAttribute('height')) || 0;
    if (attrW >= 18 && attrW <= 28 && attrH >= 18 && attrH <= 28) return true;
    const rect = svg.getBoundingClientRect();
    return rect.width >= 18 && rect.width <= 28 && rect.height >= 18 && rect.height <= 28;
  }

  function countEditableInputs(container) {
    if (!container || !container.querySelectorAll) return 0;
    let count = 0;
    container.querySelectorAll('textarea, input').forEach((el) => {
      if (isAllowedComposerInput(el)) count++;
    });
    return count;
  }

  function findEmojiMountPoint(root, inputEl, emojiBtn, inForm) {
    // Walk up from emojiBtn to the nearest flex-row actionsRow (not wrapping inputEl if possible),
    // keeping track of emojiBtn's direct wrapper child so we insert horizontally inside actionsRow.
    let child = emojiBtn;
    let parent = child.parentElement;
    let fallbackRow = null;
    let fallbackAfter = null;
    while (parent && parent !== root.parentElement) {
      if (isFlexRow(parent)) {
        if (!parent.contains(inputEl)) {
          return { actionsRow: parent, insertAfter: child, placement: 'pill' };
        }
        if (!fallbackRow) {
          fallbackRow = parent;
          fallbackAfter = child;
        }
      }
      child = parent;
      parent = child.parentElement;
    }
    if (inForm && fallbackRow && fallbackAfter) {
      let inputChild = inputEl;
      while (inputChild && inputChild.parentElement !== fallbackRow) {
        inputChild = inputChild.parentElement;
      }
      const emojiBeforeInput = Boolean(
        inputChild &&
          fallbackAfter !== inputChild &&
          (fallbackAfter.compareDocumentPosition(inputChild) & Node.DOCUMENT_POSITION_FOLLOWING)
      );
      if (emojiBeforeInput) {
        return { actionsRow: fallbackRow, insertAfter: fallbackAfter, placement: 'modal-start' };
      }
    }
    return { actionsRow: fallbackRow, insertAfter: fallbackAfter, placement: 'pill' };
  }

  function findCommentComposers() {
    if (isDirectRoute()) return [];
    const results = [];
    const seenRoots = new WeakSet();
    const candidates = document.querySelectorAll('textarea, input');
    for (const inputEl of candidates) {
      if (injectedInputs.has(inputEl)) continue;
      if (!isAllowedComposerInput(inputEl)) continue;
      if (isExcludedComposerContext(inputEl)) continue;

      let cur = inputEl.parentElement;
      for (let depth = 0; depth < 6 && cur && cur !== document.body; depth++) {
        if (cur.querySelector && cur.querySelector('nav, [role="search"], header[role="banner"]')) break;
        const rect = cur.getBoundingClientRect();
        if (rect.height > 180) break;
        if (countEditableInputs(cur) > 1) break;
        const triggers = cur.querySelectorAll('[role="button"][aria-haspopup="dialog"], button[aria-haspopup="dialog"]');
        let emojiBtn = null;
        for (const tr of triggers) {
          if (isEmojiTriggerButton(tr)) {
            emojiBtn = tr;
            break;
          }
        }
        if (emojiBtn) {
          const form = cur.tagName === 'FORM' ? cur : cur.closest('form');
          const kind = form && cur === form ? 'form' : 'pill';
          const root = kind === 'form' ? form : cur;
          if (!seenRoots.has(root) && !root.querySelector('.igcm-composer-bar')) {
            seenRoots.add(root);
            const computedMount = findEmojiMountPoint(root, inputEl, emojiBtn, Boolean(form));
            const mount =
              kind === 'pill' || computedMount.placement === 'modal-start'
                ? computedMount
                : { actionsRow: null, insertAfter: null, placement: 'form' };
            results.push({
              root,
              anchorEl: root,
              outerRow: kind === 'pill' && root.parentElement ? root.parentElement : root,
              inputEl,
              emojiBtn,
              actionsRow: mount.actionsRow,
              insertAfter: mount.insertAfter,
              placement: mount.placement,
              kind,
            });
          }
          break;
        }
        cur = cur.parentElement;
      }
    }
    return results;
  }

  function injectComposerBar(descriptor) {
    if (!posterState().active || !descriptor || !descriptor.inputEl) return;
    if (injectedInputs.has(descriptor.inputEl) || descriptor.root.querySelector('.igcm-composer-bar')) return;
    injectedInputs.add(descriptor.inputEl);

    const barClass =
      descriptor.placement === 'modal-start'
        ? 'igcm-composer-bar igcm-composer-bar-modal-start'
        : descriptor.kind === 'pill'
          ? 'igcm-composer-bar igcm-composer-bar-pill'
          : 'igcm-composer-bar';
    const bar = makeEl('div', barClass);
    const gifBtn = makeEl('button', 'igcm-composer-btn');
    gifBtn.type = 'button';
    gifBtn.setAttribute('aria-label', t('postGifLabel'));
    gifBtn.title = t('postGifLabel');
    gifBtn.appendChild(createGifIconSvg());
    gifBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const mid = extractComposerMediaId(descriptor);
      openGifPicker(mid, descriptor, bar);
    });

    const photoBtn = makeEl('button', 'igcm-composer-btn');
    photoBtn.type = 'button';
    photoBtn.setAttribute('aria-label', t('postPhotoLabel'));
    photoBtn.title = t('postPhotoLabel');
    photoBtn.appendChild(createPhotoIconSvg());
    photoBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const mid = extractComposerMediaId(descriptor);
      openPhotoComposer(mid, descriptor, bar);
    });

    bar.appendChild(gifBtn);
    bar.appendChild(photoBtn);

    const meta = Object.assign({}, descriptor, {
      gifBtn,
      photoBtn,
      inFlightCount: 0,
      busyLock: null,
      lastMediaId: '',
    });
    composerMeta.set(bar, meta);

    if (descriptor.actionsRow && descriptor.insertAfter && (descriptor.placement === 'modal-start' || descriptor.kind === 'pill')) {
      // Insert inside the flex-row actionsRow right after emojiBtn's direct wrapper child
      // so icons stay anchored beside Emoji even if React re-mounts textarea before Post.
      descriptor.insertAfter.insertAdjacentElement('afterend', bar);
    } else if (isFlexRow(descriptor.root)) {
      descriptor.root.appendChild(bar);
    } else {
      bar.classList.add('igcm-composer-bar-fallback');
      descriptor.root.insertAdjacentElement('afterend', bar);
    }

    syncComposerCapabilities(bar);
    if (replyContext) refreshReplyChips();
  }

  function checkSpaNavigation() {
    if (activeHostDialog && !activeHostDialog.isConnected) {
      clearLiveComments();
    }
    if (location.pathname !== lastPathname) {
      lastPathname = location.pathname;
      clearReplyContext();
      clearLiveComments();
      closeActiveModal();
    }
  }

  function findTightCommentContainer(el) {
    let cur = el ? el.parentElement : null;
    for (let depth = 0; depth < 6 && cur && cur !== document.body; depth++) {
      if (cur.tagName === 'ARTICLE' || cur.tagName === 'MAIN' || cur.getAttribute('role') === 'dialog') {
        return null;
      }
      if (cur.querySelector('form, textarea')) return null;
      const commentLinks = cur.querySelectorAll('a[href*="/c/"]');
      const distinctIds = new Set();
      for (const a of commentLinks) {
        const href = a.getAttribute('href') || '';
        const rm = href.match(/\/r\/(\d+)/);
        const cm = href.match(/\/c\/(\d+)/);
        if (rm) distinctIds.add('r:' + rm[1]);
        else if (cm) distinctIds.add('c:' + cm[1]);
        if (distinctIds.size > 1) return null;
      }
      if (distinctIds.size === 1) {
        return cur;
      }
      // Also accept a tight single-comment row containing one Reply / رد button.
      let replyCount = 0;
      const btns = cur.querySelectorAll('button, [role="button"]');
      for (const b of btns) {
        if (/^(?:reply|رد)$/i.test(String(b.textContent || '').trim())) replyCount++;
      }
      if (replyCount === 1) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function isNativeCommentGifCandidate(el) {
    if (!el || (el.tagName !== 'IMG' && el.tagName !== 'VIDEO')) return false;
    if (el.dataset.igcmNativeGifBound === '1') return false;
    if (el.closest('.igcm-wrapper, .igcm-live-comment, .igcm-modal-backdrop, .igcm-lightbox, .igcm-composer-bar, header, nav')) {
      return false;
    }
    // Exclude profile links / author avatars / UI icon buttons
    const parentLink = el.closest('a[href]');
    if (parentLink) {
      const href = parentLink.getAttribute('href') || '';
      if (/^\/[A-Za-z0-9._]{1,30}\/?$/.test(href) && !/^\/(?:p|reel|tv)\//.test(href)) {
        return false;
      }
    }
    const src = el.currentSrc || el.getAttribute('src') || '';
    if (!src || !/^https:\/\//i.test(src)) return false;
    if (/t51\.(?:2885|82787)-19|profile_pic|static\.cdninstagram\.com\/rsrc\.php|\/emoji\//i.test(src)) {
      return false;
    }
    const alt = String(el.getAttribute('alt') || '').trim();
    if (/profile picture|صورة الملف الشخصي/i.test(alt)) return false;

    const rect = el.getBoundingClientRect();
    const w = rect.width || Number(el.getAttribute('width')) || el.naturalWidth || 0;
    const h = rect.height || Number(el.getAttribute('height')) || el.naturalHeight || 0;
    if (w < 48 || h < 40 || w > 360 || h > 360) return false;

    const row = findTightCommentContainer(el);
    if (!row) return false;

    if (el.tagName === 'VIDEO') return true;
    const isGifHint =
      /(?:giphy\.com|fbsbx\.com)/i.test(src) ||
      /\.gif(?:$|[?#])/i.test(src) ||
      /\bgif\b|صورة متحركة/i.test(alt);
    if (isGifHint) return true;
    // Comment-sized non-avatar IG CDN images inside a tight single-comment row are comment media (GIF/photo).
    return /(?:cdninstagram\.com|fbcdn\.net)/i.test(src);
  }

  function bindNativeCommentGifs() {
    const candidates = document.querySelectorAll('img, video');
    for (const el of candidates) {
      if (!isNativeCommentGifCandidate(el)) continue;
      el.dataset.igcmNativeGifBound = '1';
      el.classList.add('igcm-native-gif');
      el.addEventListener('click', (e) => {
        if (el.closest('.igcm-lightbox, .igcm-modal-backdrop')) return;
        const src = el.currentSrc || el.getAttribute('src') || '';
        if (!src) return;
        e.preventDefault();
        e.stopPropagation();
        const isVideo = el.tagName === 'VIDEO';
        const alt = String(el.getAttribute('alt') || '').trim();
        const giphyId = extractGiphyIdFromUrl(src);
        const ctx = extractCommentContext(el);
        const looksLikeGif =
          isVideo ||
          Boolean(giphyId) ||
          /(?:giphy\.com|fbsbx\.com)/i.test(src) ||
          /\.gif(?:$|[?#])/i.test(src) ||
          /\bgif\b|صورة متحركة/i.test(alt);
        const rect = el.getBoundingClientRect();
        openLightbox({
          type: isVideo ? 'video' : 'image',
          kind: looksLikeGif ? 'gif' : 'image',
          url: src,
          poster: isVideo ? el.getAttribute('poster') || '' : '',
          gifUrl: looksLikeGif && !isVideo ? src : '',
          mp4Url: isVideo ? src : '',
          giphyMediaId: giphyId,
          commentId: ctx && ctx.commentId ? String(ctx.commentId) : '',
          title: alt,
          alt: alt || (looksLikeGif ? 'GIF' : 'Comment image'),
          width: Math.round(rect.width || el.naturalWidth || 0),
          height: Math.round(rect.height || el.naturalHeight || 0),
        });
      });
    }
  }

  async function scan() {
    checkSpaNavigation();
    await refreshStatus();
    if (!extensionAlive()) {
      showReloadHint();
      return;
    }
    const spans = document.querySelectorAll('span[dir="auto"]');
    for (const span of spans) {
      if (span.childElementCount === 0 && isPlaceholderText(span.textContent)) processPlaceholder(span);
    }
    bindNativeCommentGifs();
    if (posterState().active) {
      const composers = findCommentComposers();
      for (const comp of composers) injectComposerBar(comp);
      document.querySelectorAll('.igcm-composer-bar').forEach((bar) => {
        syncComposerCapabilities(bar);
      });
    }
  }

  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, 150);
  }

  function pageLooksLoggedIn() {
    return Boolean(
      document.querySelector('svg[aria-label="Home"], svg[aria-label="الرئيسية"], a[href="/direct/inbox/"]') ||
        !document.querySelector('input[name="username"]')
    );
  }

  async function refreshStatus() {
    const next = await send({ type: 'GET_STATUS' });
    if (!next) {
      if (!extensionAlive()) showReloadHint();
      return;
    }
    const viewerWasOn = Boolean(
      status.loggedIn && !status.paused && (!status.features || !status.features.viewer || status.features.viewer.active)
    );
    const viewerIsOn = Boolean(
      next.loggedIn && !next.paused && (!next.features || !next.features.viewer || next.features.viewer.active)
    );
    const posterWasOn = Boolean(posterState().active);
    status = next;
    lang = status.lang || 'en';
    animationsEnabled = status.animationsEnabled !== false;
    const nextPoster = posterState();
    const posterIsOn = Boolean(nextPoster.active);
    const nextPosterAccountId = String(nextPoster.accountId || '');
    if (nextPosterAccountId !== lastPosterAccountId) {
      lastPosterAccountId = nextPosterAccountId;
      mediaCapCache.clear();
      queriedCapIds.clear();
    }
    if (viewerWasOn !== viewerIsOn) resetProcessedPlaceholders();
    if (posterWasOn && !posterIsOn) resetComposerControls();
  }

  async function maybeShowUpdateNotice() {
    const info = await send({ type: 'CHECK_UPDATES', force: false });
    if (!info || !info.showNotice || document.getElementById('igcm-update-banner')) return;
    const banner = makeEl('div', 'igcm-update-banner');
    applyIgThemeClass(banner);
    banner.id = 'igcm-update-banner';
    banner.appendChild(makeEl('span', '', t('updateAvailableShort')));
    const openBtn = makeEl('button', '', t('openShort'));
    openBtn.type = 'button';
    openBtn.addEventListener('click', () => {
      send({ type: 'OPEN_RELEASE', url: info.releaseUrl || '' });
    });
    const dismissBtn = makeEl('button', 'igcm-dismiss', t('dismissUpdate'));
    dismissBtn.type = 'button';
    dismissBtn.addEventListener('click', () => {
      send({ type: 'SKIP_UPDATE', version: info.latest || '' });
      banner.remove();
    });
    banner.appendChild(openBtn);
    banner.appendChild(dismissBtn);
    document.documentElement.appendChild(banner);
  }

  function startObserver() {
    if (observer) return;
    observer = new MutationObserver(scheduleScan);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  async function handleTabWake() {
    if (observer) {
      scheduleScan();
      return;
    }
    await refreshStatus();
    if (!pageLooksLoggedIn() && !status.loggedIn) return;
    startObserver();
    scheduleScan();
  }

  function bindGlobalListeners() {
    if (listenersBound) return;
    listenersBound = true;
    window.addEventListener('focus', handleTabWake);
    window.addEventListener('popstate', checkSpaNavigation);
    window.addEventListener('hashchange', checkSpaNavigation);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) handleTabWake();
    });
    // Capture Escape on window so closing our lightbox/modal does not dismiss Instagram's Reels popover.
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && activeLightbox) {
          e.preventDefault();
          e.stopPropagation();
          closeActiveLightbox();
          return;
        }
        if (e.key === 'Escape' && activeModal) {
          e.preventDefault();
          e.stopPropagation();
          closeActiveModal();
        }
      },
      true
    );
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !activeLightbox && !activeModal && replyContext) {
        clearReplyContext();
      }
    });
    // Track Reply / رد clicks and native reply cancellations cleanly.
    document.addEventListener(
      'click',
      (e) => {
        const target = e.target && e.target.closest ? e.target.closest('button, [role="button"]') : null;
        if (!target || target.closest('.igcm-composer-bar') || target.closest('.igcm-modal-backdrop')) return;
        const text = String(target.textContent || '').trim();
        const aria = String(target.getAttribute('aria-label') || '').trim();
        if (/^(?:reply|رد)$/i.test(text)) {
          const ctx = extractCommentContext(target);
          const parentThreadEl = findCommentThreadWrapper(target);
          if (ctx.commentId && ctx.mediaId) {
            replyContext = {
              mediaId: ctx.mediaId,
              commentId: ctx.commentId,
              username: ctx.username || '',
              parentThreadEl,
            };
            refreshReplyChips();
          }
          return;
        }
        if (replyContext && /^(?:close|cancel|إغلاق|إلغاء)$/i.test(aria)) {
          const inComposer =
            target.closest('form') ||
            Array.from(document.querySelectorAll('.igcm-composer-bar')).some((bar) => {
              const meta = composerMeta.get(bar);
              return meta && meta.outerRow && meta.outerRow.contains(target);
            });
          if (inComposer) clearReplyContext();
        }
      },
      true
    );
  }

  async function boot() {
    bindGlobalListeners();
    await refreshStatus();
    maybeShowUpdateNotice().catch(() => {});
    if (!pageLooksLoggedIn() && !status.loggedIn) return;
    startObserver();
    scan();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
