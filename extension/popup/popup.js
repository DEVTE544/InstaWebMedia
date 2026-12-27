(function () {
  'use strict';

  const els = {
    title: document.getElementById('title'),
    version: document.getElementById('version'),
    status: document.getElementById('status'),
    account: document.getElementById('account'),
    openSetup: document.getElementById('openSetup'),
    pauseBtn: document.getElementById('pauseBtn'),
    logoutBtn: document.getElementById('logoutBtn'),
    message: document.getElementById('message'),
    updateBanner: document.getElementById('updateBanner'),
    updateBannerText: document.getElementById('updateBannerText'),
    openReleaseBtn: document.getElementById('openReleaseBtn'),
    dismissUpdateBtn: document.getElementById('dismissUpdateBtn'),
  };

  let lang = 'en';
  let lastUpdate = null;

  function t(key, vars) {
    return IGCMI18n.t(lang, key, vars);
  }

  function accountLabel(status) {
    const username = String((status && status.username) || '').replace(/^@/, '').trim();
    if (username) return t('accountNamed', { account: username });
    if (status && status.dsUserId) return t('accountId', { id: status.dsUserId });
    return t('accountUnknown');
  }

  function render(status) {
    lang = (status && status.lang) || 'en';
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    els.title.textContent = t('appName');
    els.version.textContent = t('versionLabel', { version: (status && status.version) || '' });
    els.openSetup.textContent = t('setup');
    els.logoutBtn.textContent = t('logout');
    els.openReleaseBtn.textContent = t('openRelease');
    els.dismissUpdateBtn.textContent = t('dismissUpdate');
    if (status && status.loggedIn) {
      const paused = Boolean(status.paused);
      els.status.classList.toggle('ok', !paused);
      els.status.classList.toggle('warn', paused);
      els.status.textContent = paused ? t('statusPaused') : t('statusReady');
      els.account.hidden = false;
      els.account.textContent = accountLabel(status);
      els.pauseBtn.hidden = false;
      els.pauseBtn.textContent = paused ? t('resume') : t('pause');
      els.logoutBtn.hidden = false;
    } else {
      els.status.classList.remove('ok');
      els.status.classList.add('warn');
      els.status.textContent = t('statusNeedLogin');
      els.account.hidden = true;
      els.account.textContent = '';
      els.pauseBtn.hidden = true;
      els.logoutBtn.hidden = true;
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
    els.pauseBtn.disabled = true;
    try {
      const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
      await chrome.runtime.sendMessage({ type: status && status.paused ? 'RESUME' : 'PAUSE' });
      await refresh();
    } finally {
      els.pauseBtn.disabled = false;
    }
  });

  els.logoutBtn.addEventListener('click', async () => {
    if (!window.confirm(t('confirmDisconnect'))) return;
    clearMessage();
    els.logoutBtn.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ type: 'LOGOUT' });
      await refresh();
      if (!result || !result.revoked) showMessage(t('disconnectedUnconfirmed'));
    } finally {
      els.logoutBtn.disabled = false;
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
  });

  refresh().catch(() => {
    els.status.textContent = 'Reload this popup after updating the extension.';
  });
})();
