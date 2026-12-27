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

  let processed = new WeakSet();
  let scanTimer = null;
  let lang = 'en';
  let status = { loggedIn: false, blockedReason: '' };
  let reloadHintShown = false;
  let observer = null;
  let listenersBound = false;

  function t(key) {
    const en = {
      enable: 'Enable Photos',
      expired: 'Update Session',
      reload: 'Refresh page',
      updateAvailable: 'Extension update available',
      openRelease: 'Open',
      dismissUpdate: 'Dismiss',
    };
    const ar = {
      enable: 'تفعيل الصور',
      expired: 'تحديث الجلسة',
      reload: 'حدّث الصفحة',
      updateAvailable: 'يتوفر تحديث للإضافة',
      openRelease: 'فتح',
      dismissUpdate: 'تجاهل',
    };
    return (lang === 'ar' ? ar : en)[key];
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

  function injectStyles() {
    if (document.getElementById('igcm-styles')) return;
    const style = document.createElement('style');
    style.id = 'igcm-styles';
    style.textContent = `
      .igcm-wrapper { display:inline-flex; flex-direction:column; gap:4px; margin-top:6px; margin-bottom:4px; max-width:240px; }
      .igcm-media-box { display:inline-block; border-radius:8px; overflow:hidden; border:1px solid #323846; background:#1a1d24; line-height:0; cursor:zoom-in; }
      .igcm-media-box img, .igcm-media-box video { display:block; max-width:240px; max-height:280px; width:auto; height:auto; object-fit:cover; }
      .igcm-skeleton { width:180px; height:140px; border-radius:8px; background:#232833; }
      .igcm-auth-pill { display:inline-flex; margin-inline-start:8px; padding:3px 8px; border-radius:8px; border:0; background:#0095f6; color:#fff; font-size:11px; font-weight:600; cursor:pointer; }
      .igcm-auth-pill.igcm-expired { background:#ed4956; color:#fff; }
      .igcm-lightbox { position:fixed; inset:0; background:#0b0d11; z-index:2147483646; display:flex; align-items:center; justify-content:center; }
      .igcm-lightbox img { max-width:92vw; max-height:88vh; border-radius:8px; }
      .igcm-update-banner { position:fixed; bottom:16px; inset-inline-end:16px; z-index:2147483646; display:flex; gap:8px; align-items:center; max-width:320px; padding:10px 12px; border-radius:8px; background:#1a1d24; color:#f4f6f8; border:1px solid #323846; font:600 12px/1.4 "Segoe UI", Tahoma, sans-serif; }
      .igcm-update-banner button { border:0; border-radius:8px; padding:6px 8px; background:#0095f6; color:#fff; cursor:pointer; font:inherit; }
      .igcm-update-banner button.igcm-dismiss { background:#232833; }
    `;
    document.documentElement.appendChild(style);
  }

  function isPlaceholderText(text) {
    if (!text) return false;
    const normalized = text.trim();
    if (!normalized || normalized.length > 60) return false;
    return PLACEHOLDER_TEXTS.has(normalized.toLowerCase()) || PLACEHOLDER_TEXTS.has(normalized) || PLACEHOLDER_REGEX.test(normalized);
  }

  function shortcodeToId(shortcode) {
    let id = 0n;
    for (const ch of shortcode) {
      const idx = SHORTCODE_ALPHABET.indexOf(ch);
      if (idx < 0) return null;
      id = id * 64n + BigInt(idx);
    }
    return id.toString();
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
    if (!shortcode) {
      const urlMatch = location.pathname.match(/\/(?:p|reel|tv)\/([^/]+)/);
      if (urlMatch) shortcode = urlMatch[1];
    }
    if (!mediaId && shortcode) mediaId = shortcodeToId(shortcode);
    return { commentId, mediaId, parentCommentId };
  }

  function showReloadHint() {
    if (reloadHintShown) return;
    reloadHintShown = true;
    const hint = document.createElement('div');
    hint.className = 'igcm-auth-pill igcm-expired';
    hint.textContent = t('reload');
    hint.style.position = 'fixed';
    hint.style.bottom = '16px';
    hint.style.insetInlineEnd = '16px';
    hint.style.zIndex = '2147483646';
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
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = expired ? 'igcm-auth-pill igcm-expired' : 'igcm-auth-pill';
    btn.textContent = expired ? t('expired') : t('enable');
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openSetup();
    });
    span.insertAdjacentElement('afterend', btn);
  }

  function renderMedia(wrapper, media, originalSpan) {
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
      box.appendChild(video);
    } else {
      const img = document.createElement('img');
      img.src = media.url;
      img.alt = media.alt || 'Comment image';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('click', () => {
        const overlay = document.createElement('div');
        overlay.className = 'igcm-lightbox';
        const full = document.createElement('img');
        full.src = media.url;
        overlay.appendChild(full);
        overlay.addEventListener('click', () => overlay.remove());
        document.body.appendChild(overlay);
      });
      img.addEventListener('error', () => {
        wrapper.remove();
        if (originalSpan) originalSpan.style.display = '';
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
    if (status.paused) return;
    processed.add(span);
    if (!status.loggedIn) {
      attachAuthPill(span, status.blockedReason === 'token_expired');
      return;
    }
    const wrapper = document.createElement('div');
    wrapper.className = 'igcm-wrapper';
    span.insertAdjacentElement('afterend', wrapper);
    span.style.display = 'none';
    wrapper.innerHTML = '<div class="igcm-skeleton"></div>';
    const result = await send({
      type: 'GET_COMMENT_MEDIA',
      mediaId: ctx.mediaId,
      commentId: ctx.commentId,
      parentCommentId: ctx.parentCommentId,
    });
    if (!result) {
      wrapper.remove();
      span.style.display = '';
      showReloadHint();
      return;
    }
    if (result.ok && result.media) {
      renderMedia(wrapper, result.media, span);
    } else {
      wrapper.remove();
      span.style.display = '';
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
    document.querySelectorAll('span[dir="auto"]').forEach((span) => {
      if (isPlaceholderText(span.textContent)) span.style.display = '';
    });
  }

  async function scan() {
    injectStyles();
    await refreshStatus();
    if (!extensionAlive()) {
      showReloadHint();
      return;
    }
    const spans = document.querySelectorAll('span[dir="auto"]');
    for (const span of spans) {
      if (span.childElementCount === 0 && isPlaceholderText(span.textContent)) processPlaceholder(span);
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
    const photosWereOn = Boolean(status.loggedIn && !status.paused);
    const photosAreOn = Boolean(next.loggedIn && !next.paused);
    status = next;
    lang = status.lang || 'en';
    if (photosWereOn !== photosAreOn) resetProcessedPlaceholders();
  }

  async function maybeShowUpdateNotice() {
    const info = await send({ type: 'CHECK_UPDATES', force: false });
    if (!info || !info.showNotice || document.getElementById('igcm-update-banner')) return;
    const banner = document.createElement('div');
    banner.id = 'igcm-update-banner';
    banner.className = 'igcm-update-banner';
    const text = document.createElement('span');
    text.textContent = t('updateAvailable');
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.textContent = t('openRelease');
    openBtn.addEventListener('click', () => {
      send({ type: 'OPEN_RELEASE', url: info.releaseUrl || '' });
    });
    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'igcm-dismiss';
    dismissBtn.textContent = t('dismissUpdate');
    dismissBtn.addEventListener('click', () => {
      send({ type: 'SKIP_UPDATE', version: info.latest || '' });
      banner.remove();
    });
    banner.appendChild(text);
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

  function bindWakeListeners() {
    if (listenersBound) return;
    listenersBound = true;
    // Storage is not readable from this page, so re-check status when the tab is used again.
    window.addEventListener('focus', handleTabWake);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) handleTabWake();
    });
  }

  async function boot() {
    bindWakeListeners();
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
