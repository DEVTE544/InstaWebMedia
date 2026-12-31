(function () {
  'use strict';

  const FEATURE_META = [
    { key: 'viewer', titleKey: 'featureViewerTitle' },
    { key: 'poster', titleKey: 'featurePosterTitle' },
  ];

  const els = {
    title: document.getElementById('title'),
    version: document.getElementById('version'),
    status: document.getElementById('status'),
    featuresWrap: document.getElementById('featuresWrap'),
    emptyNote: document.getElementById('emptyNote'),
    openSetup: document.getElementById('openSetup'),
    pauseBtn: document.getElementById('pauseBtn'),
    message: document.getElementById('message'),
    updateBanner: document.getElementById('updateBanner'),
    updateBannerText: document.getElementById('updateBannerText'),
    openReleaseBtn: document.getElementById('openReleaseBtn'),
    dismissUpdateBtn: document.getElementById('dismissUpdateBtn'),
  };

  let lang = 'en';
  let lastUpdate = null;
  let busy = false;
  let currentStatus = null;
  const avatarRefreshDone = new Set();
  const avatarForceDone = new Set();

  function t(key, vars) {
    return IGCMI18n.t(lang, key, vars);
  }

  function showToast(text, tone) {
    if (window.IGCMToast && typeof window.IGCMToast.show === 'function') {
      window.IGCMToast.show(text, tone || 'info');
    }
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

  function avatarInitial(fState) {
    const username = String((fState && fState.username) || '').replace(/^@/, '').trim();
    const match = username.match(/[A-Za-z0-9]/);
    return match ? match[0].toUpperCase() : 'IG';
  }

  async function requestAvatarRefresh(accountId, force) {
    if (!accountId) return;
    const tracker = force ? avatarForceDone : avatarRefreshDone;
    if (tracker.has(accountId)) return;
    tracker.add(accountId);
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'REFRESH_ACCOUNT_AVATAR',
        accountId,
        force: Boolean(force),
      });
      if (!res || !res.ok || !res.profilePicUrl) return;
      if (currentStatus && currentStatus.features) {
        let updated = false;
        for (const key of Object.keys(currentStatus.features)) {
          const f = currentStatus.features[key];
          if (f && f.accountId === accountId && f.profilePicUrl !== res.profilePicUrl) {
            f.profilePicUrl = res.profilePicUrl;
            updated = true;
          }
        }
        if (updated) renderFeatures(currentStatus);
      }
    } catch {
      // Non-fatal: keep initial letter fallback.
    }
  }

  function createFeatureAvatar(fState) {
    const ring = makeEl('span', 'avatar-ring');
    ring.setAttribute('aria-hidden', 'true');
    const inner = makeEl('span', 'avatar-inner', avatarInitial(fState));
    ring.appendChild(inner);

    const picUrl = fState && typeof fState.profilePicUrl === 'string' ? fState.profilePicUrl.trim() : '';
    if (picUrl && isValidAvatarUrl(picUrl)) {
      const img = document.createElement('img');
      img.className = 'avatar-img';
      img.alt = '';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('load', () => {
        ring.classList.add('has-avatar');
      });
      img.addEventListener('error', () => {
        ring.classList.remove('has-avatar');
        img.remove();
        if (fState.reason !== 'token_expired') requestAvatarRefresh(fState.accountId, true);
      });
      img.src = picUrl;
      inner.appendChild(img);
    } else if (fState && fState.accountId && fState.reason !== 'token_expired') {
      requestAvatarRefresh(fState.accountId, false);
    }
    return ring;
  }

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }

  function applyTheme(mode) {
    const resolved =
      mode === 'auto'
        ? window.matchMedia('(prefers-color-scheme: light)').matches
          ? 'light'
          : 'dark'
        : mode === 'light'
          ? 'light'
          : 'dark';
    document.documentElement.setAttribute('data-mode', resolved);
  }

  function setRadarStatus(state, tooltip) {
    els.status.classList.remove('is-paused', 'is-warn', 'is-error');
    if (state === 'paused') els.status.classList.add('is-paused');
    else if (state === 'warn') els.status.classList.add('is-warn');
    else if (state === 'error') els.status.classList.add('is-error');
    els.status.setAttribute('title', tooltip);
    els.status.setAttribute('aria-label', tooltip);
  }

  function buildFeatureSubtext(fState) {
    const sub = makeEl('span', 'popup-row-sub');
    if (!fState || !fState.accountId) {
      sub.appendChild(makeEl('span', 'popup-sub-state warn', t('featureUnassigned')));
      return sub;
    }
    const name = String(fState.username || '').replace(/^@/, '').trim();
    const acctText = name ? t('accountNamed', { account: name }) : t('accountId', { id: fState.dsUserId || '' });
    sub.appendChild(makeEl('bdi', 'ltr', acctText));

    let tone = '';
    let suffix = '';
    if (fState.reason === 'paused') {
      tone = 'warn';
      suffix = t('featurePaused');
    } else if (fState.reason === 'token_expired') {
      tone = 'error';
      suffix = t('featureExpired');
    } else if (fState.reason === 'rate_limited') {
      tone = 'warn';
      suffix = t('featureRateLimited');
    } else if (!fState.enabled) {
      suffix = t('featureDisabled');
    }
    if (suffix) {
      sub.appendChild(makeEl('span', '', '·'));
      sub.appendChild(makeEl('span', tone ? 'popup-sub-state ' + tone : 'popup-sub-state', suffix));
    }
    return sub;
  }

  function renderFeatures(status) {
    const features = (status && status.features) || {};
    els.featuresWrap.replaceChildren();
    for (const meta of FEATURE_META) {
      const fState = features[meta.key] || { enabled: false, accountId: '', active: false, reason: 'unassigned' };
      const row = makeEl('div', 'popup-row');

      const main = makeEl('div', 'popup-row-main');
      if (fState && fState.accountId) {
        main.appendChild(createFeatureAvatar(fState));
      }
      const textWrap = makeEl('div', 'popup-row-text');
      textWrap.appendChild(makeEl('span', 'popup-row-title', t(meta.titleKey)));
      textWrap.appendChild(buildFeatureSubtext(fState));
      main.appendChild(textWrap);
      row.appendChild(main);

      const switchLabel = makeEl('label', 'switch');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = Boolean(fState.enabled);
      checkbox.disabled = busy;
      checkbox.setAttribute('aria-label', t(meta.titleKey));
      checkbox.addEventListener('click', () => {
        toggleFeature(meta.key, checkbox.checked);
      });
      switchLabel.appendChild(checkbox);
      switchLabel.appendChild(makeEl('span', 'switch-track'));
      row.appendChild(switchLabel);
      els.featuresWrap.appendChild(row);
    }
  }

  function render(status) {
    currentStatus = status || {};
    lang = currentStatus.lang || 'en';
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    applyTheme(currentStatus.theme || 'dark');
    document.documentElement.classList.toggle('no-motion', currentStatus.animationsEnabled === false);

    // Brand name is always English.
    els.title.textContent = 'InstaWebMedia';
    els.version.textContent = t('versionLabel', { version: currentStatus.version || '5.0.0' });
    els.openSetup.textContent = t('manageAccounts');
    els.openReleaseBtn.textContent = t('openRelease');
    els.dismissUpdateBtn.textContent = t('dismissUpdate');

    const accounts = Array.isArray(currentStatus.accounts) ? currentStatus.accounts : [];
    const hasAccounts = accounts.length > 0;
    const paused = Boolean(currentStatus.paused && hasAccounts);
    const viewer = (currentStatus.features && currentStatus.features.viewer) || null;
    const poster = (currentStatus.features && currentStatus.features.poster) || null;
    const anyActive = Boolean((viewer && viewer.active) || (poster && poster.active));
    const hasIssue = accounts.some((a) => a.health !== 'ok');

    if (!hasAccounts) {
      setRadarStatus('warn', t('statusNeedLogin'));
      els.featuresWrap.hidden = true;
      els.emptyNote.hidden = false;
      els.emptyNote.textContent = t('statusNeedLogin');
      els.pauseBtn.hidden = true;
    } else {
      els.featuresWrap.hidden = false;
      els.emptyNote.hidden = true;
      els.pauseBtn.hidden = false;
      els.pauseBtn.textContent = paused ? t('globalResumeBtn') : t('globalPauseBtn');
      if (paused) {
        setRadarStatus('paused', t('statusShortPaused'));
      } else if (hasIssue && !anyActive) {
        setRadarStatus('warn', t('accountExpired'));
      } else if (anyActive) {
        setRadarStatus(hasIssue ? 'warn' : 'ok', t('statusShortActive'));
      } else {
        setRadarStatus('paused', t('statusShortPaused'));
      }
      renderFeatures(currentStatus);
    }
  }

  function renderUpdate(info) {
    lastUpdate = info || lastUpdate;
    const show = Boolean(lastUpdate && lastUpdate.showNotice);
    els.updateBanner.hidden = !show;
    if (show) els.updateBannerText.textContent = t('updateAvailable', { version: lastUpdate.latest });
  }

  function clearMessage() {
    els.message.textContent = '';
    els.message.hidden = true;
  }

  function showMessage(text) {
    els.message.textContent = text;
    els.message.hidden = !text;
  }

  async function toggleFeature(featureKey, enabled) {
    if (busy) return;
    busy = true;
    clearMessage();
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'SET_FEATURE_CONFIG',
        feature: featureKey,
        enabled: Boolean(enabled),
      });
      if (!res || !res.ok) {
        showMessage(t('loginFailed'));
        showToast(t('loginFailed'), 'error');
      } else {
        showToast(t('toastFeatureUpdated'), 'success');
      }
      await refresh();
    } finally {
      busy = false;
    }
  }

  async function refresh() {
    clearMessage();
    const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    render(status);
    const info = await chrome.runtime.sendMessage({ type: 'CHECK_UPDATES', force: false });
    renderUpdate(info);
  }

  els.openSetup.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('setup/setup.html') });
  });

  els.pauseBtn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    els.pauseBtn.disabled = true;
    try {
      const nextPaused = !(currentStatus && currentStatus.paused);
      await chrome.runtime.sendMessage({ type: nextPaused ? 'PAUSE' : 'RESUME' });
      await refresh();
      showToast(t(nextPaused ? 'toastMasterPaused' : 'toastMasterResumed'), nextPaused ? 'info' : 'success');
    } finally {
      busy = false;
      els.pauseBtn.disabled = false;
    }
  });

  els.openReleaseBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({
      type: 'OPEN_RELEASE',
      url: (lastUpdate && lastUpdate.releaseUrl) || '',
    });
  });

  els.dismissUpdateBtn.addEventListener('click', async () => {
    if (lastUpdate && lastUpdate.latest) {
      await chrome.runtime.sendMessage({ type: 'SKIP_UPDATE', version: lastUpdate.latest });
    }
    els.updateBanner.hidden = true;
    showToast(t('toastUpdateDismissed'), 'info');
  });

  refresh().catch(() => {
    setRadarStatus('error', 'Reload popup');
  });
})();
