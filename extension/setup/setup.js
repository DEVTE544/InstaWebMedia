(function () {
  'use strict';

  let lang = 'en';
  let pendingTwoFactor = null;
  let pendingUsername = '';
  let pendingPassword = '';
  let waitingApproval = false;
  let selectedTwoStepMethod = '';
  let approvalTimer = null;
  let approvalInFlight = false;
  let busy = false;
  let currentStatus = { loggedIn: false };

  function t(key, vars) {
    return IGCMI18n.t(lang, key, vars);
  }

  function stopApprovalPoll() {
    if (approvalTimer) {
      clearInterval(approvalTimer);
      approvalTimer = null;
    }
  }

  function finishApprovalWait() {
    stopApprovalPoll();
    pendingPassword = '';
    waitingApproval = false;
    pendingTwoFactor = null;
    selectedTwoStepMethod = '';
    els.approvedBtn.hidden = true;
    els.approvalHint.hidden = true;
    els.twoFactorWrap.hidden = true;
    els.tryAnotherWayBtn.hidden = true;
    els.methodPicker.hidden = true;
    els.methodPicker.replaceChildren();
    els.code.value = '';
  }

  function methodLabel(item) {
    const map = {
      totp: 'methodTotp',
      sms: 'methodSms',
      whatsapp: 'methodWhatsapp',
      backup_codes: 'methodBackupCodes',
    };
    const base = t(map[item.id] || 'methodTotp');
    return item.hint ? base + ' (' + item.hint + ')' : base;
  }

  function methodHintText(method) {
    const map = {
      totp: 'codeHintTotp',
      sms: 'codeHintSms',
      whatsapp: 'codeHintWhatsapp',
      backup_codes: 'codeHintBackupCodes',
    };
    return t(map[method] || 'codeHintTotp');
  }

  function setMethodButtonsDisabled(disabled) {
    els.tryAnotherWayBtn.disabled = Boolean(disabled);
    els.methodPicker.querySelectorAll('button').forEach((btn) => {
      btn.disabled = Boolean(disabled);
    });
  }

  function renderMethodPicker(methods) {
    els.methodPicker.replaceChildren();
    const title = document.createElement('p');
    title.className = 'method-picker-title';
    title.textContent = t('chooseMethod');
    els.methodPicker.appendChild(title);
    for (const item of methods) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.method = item.id;
      btn.textContent = methodLabel(item);
      if (item.id === selectedTwoStepMethod) btn.classList.add('active');
      btn.addEventListener('click', () => {
        selectMethod(item.id);
      });
      els.methodPicker.appendChild(btn);
    }
    els.methodPicker.hidden = false;
  }

  async function selectMethod(method) {
    if (busy) return;
    els.message.classList.remove('ok');
    els.message.textContent = '';
    setBusy(true);
    try {
      const result = await chrome.runtime.sendMessage({
        type: 'TWO_STEP_SELECT_METHOD',
        method,
      });
      if (!result || !result.ok) {
        els.message.textContent = t('methodSelectFailed');
        return;
      }
      stopApprovalPoll();
      waitingApproval = false;
      selectedTwoStepMethod = result.method || method;
      if (pendingTwoFactor) pendingTwoFactor.selected_method = selectedTwoStepMethod;
      els.approvedBtn.hidden = true;
      els.approvalHint.hidden = false;
      els.approvalHint.textContent = methodHintText(selectedTwoStepMethod);
      els.methodPicker.querySelectorAll('button').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.method === selectedTwoStepMethod);
      });
      els.code.focus();
    } finally {
      setBusy(false);
    }
  }

  function accountLabel(status) {
    const username = String((status && status.username) || '').replace(/^@/, '').trim();
    if (username) return t('accountNamed', { account: username });
    if (status && status.dsUserId) return t('accountId', { id: status.dsUserId });
    return t('accountUnknown');
  }

  function setBusy(nextBusy) {
    busy = Boolean(nextBusy);
    els.loginBtn.disabled = busy;
    els.approvedBtn.disabled = busy;
    els.saveTokenBtn.disabled = busy;
    els.replaceBtn.disabled = busy;
    els.pauseBtn.disabled = busy;
    els.logoutBtn.disabled = busy;
    setMethodButtonsDisabled(busy);
    els.loginBtn.textContent = busy ? t('connecting') : t('login');
  }

  function renderStatus(status, successMessage) {
    currentStatus = status || { loggedIn: false };
    const loggedIn = Boolean(currentStatus.loggedIn);
    els.connectedPanel.hidden = !loggedIn;
    els.loginPanel.hidden = loggedIn;
    const paused = Boolean(loggedIn && currentStatus.paused);
    els.status.classList.toggle('ok', loggedIn && !paused);
    els.status.classList.toggle('warn', paused);
    els.status.textContent = !loggedIn ? t('statusNeedLogin') : paused ? t('statusPaused') : t('statusReady');
    if (loggedIn) {
      els.connectedTitle.textContent = t('connectedTitle');
      els.connectedAccount.textContent = accountLabel(currentStatus);
      els.connectedNote.textContent = t('connectedNote');
      els.pauseBtn.textContent = paused ? t('resume') : t('pause');
      els.username.value = '';
      els.password.value = '';
    }
    if (successMessage) {
      els.message.classList.add('ok');
      els.message.textContent = successMessage;
    }
  }

  async function checkApprovalOnce() {
    if (approvalInFlight) return false;
    approvalInFlight = true;
    try {
      const result = await chrome.runtime.sendMessage({
        type: 'CHECK_APPROVAL',
        username: pendingUsername,
      });
      if (result && result.ok) {
        finishApprovalWait();
        await refresh(t('loginSuccess'));
        return true;
      }
      if (result && (result.error === 'approval_denied' || result.error === 'no_pending_approval')) {
        finishApprovalWait();
        els.message.classList.remove('ok');
        els.message.textContent = t('approvalDenied');
        return false;
      }
      if (result && (result.error === 'session_extract_failed' || result.error === 'wrong_session_type')) {
        finishApprovalWait();
        els.message.classList.remove('ok');
        els.message.textContent = t('sessionSaveFailed');
        return false;
      }
      return false;
    } finally {
      approvalInFlight = false;
    }
  }

  function startApprovalPoll() {
    stopApprovalPoll();
    approvalTimer = setInterval(() => {
      checkApprovalOnce().catch(() => {});
    }, 7500);
  }

  const els = {
    title: document.getElementById('title'),
    desc: document.getElementById('desc'),
    hint: document.getElementById('hint'),
    status: document.getElementById('status'),
    userLabel: document.getElementById('userLabel'),
    passLabel: document.getElementById('passLabel'),
    codeLabel: document.getElementById('codeLabel'),
    loginBtn: document.getElementById('loginBtn'),
    advancedLabel: document.getElementById('advancedLabel'),
    saveTokenBtn: document.getElementById('saveTokenBtn'),
    logoutBtn: document.getElementById('logoutBtn'),
    pauseBtn: document.getElementById('pauseBtn'),
    replaceBtn: document.getElementById('replaceBtn'),
    langBtn: document.getElementById('langBtn'),
    username: document.getElementById('username'),
    password: document.getElementById('password'),
    code: document.getElementById('code'),
    twoFactorWrap: document.getElementById('twoFactorWrap'),
    tryAnotherWayBtn: document.getElementById('tryAnotherWayBtn'),
    methodPicker: document.getElementById('methodPicker'),
    approvalHint: document.getElementById('approvalHint'),
    approvedBtn: document.getElementById('approvedBtn'),
    bearer: document.getElementById('bearer'),
    message: document.getElementById('message'),
    form: document.getElementById('loginForm'),
    connectedPanel: document.getElementById('connectedPanel'),
    loginPanel: document.getElementById('loginPanel'),
    connectedTitle: document.getElementById('connectedTitle'),
    connectedAccount: document.getElementById('connectedAccount'),
    connectedNote: document.getElementById('connectedNote'),
    version: document.getElementById('version'),
    updateBanner: document.getElementById('updateBanner'),
    updateBannerText: document.getElementById('updateBannerText'),
    openReleaseBtn: document.getElementById('openReleaseBtn'),
    dismissUpdateBtn: document.getElementById('dismissUpdateBtn'),
    checkUpdatesBtn: document.getElementById('checkUpdatesBtn'),
    updateStatus: document.getElementById('updateStatus'),
  };

  let lastUpdate = null;

  function applyLang() {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    els.title.textContent = t('setupTitle');
    els.desc.textContent = t('setupDesc');
    els.hint.textContent = t('secondaryHint');
    els.userLabel.textContent = t('username');
    els.passLabel.textContent = t('password');
    els.codeLabel.textContent = t('twoFactor');
    els.loginBtn.textContent = busy ? t('connecting') : t('login');
    els.tryAnotherWayBtn.textContent = t('tryAnotherWay');
    els.approvalHint.textContent = selectedTwoStepMethod ? methodHintText(selectedTwoStepMethod) : t('approvalNeeded');
    els.approvedBtn.textContent = t('approvedContinue');
    els.advancedLabel.textContent = t('advanced');
    els.saveTokenBtn.textContent = t('saveToken');
    els.logoutBtn.textContent = t('logout');
    els.pauseBtn.textContent = currentStatus && currentStatus.paused ? t('resume') : t('pause');
    els.replaceBtn.textContent = t('replaceAccount');
    els.langBtn.textContent = t('langToggle');
    els.checkUpdatesBtn.textContent = t('checkUpdates');
    els.openReleaseBtn.textContent = t('openRelease');
    els.dismissUpdateBtn.textContent = t('dismissUpdate');
    els.version.textContent = t('versionLabel', { version: (currentStatus && currentStatus.version) || '4.1.0' });
    renderStatus(currentStatus);
    renderUpdate(lastUpdate);
  }

  function renderUpdate(info) {
    lastUpdate = info || lastUpdate;
    const show = Boolean(lastUpdate && lastUpdate.showNotice);
    els.updateBanner.hidden = !show;
    if (show) els.updateBannerText.textContent = t('updateAvailable', { version: lastUpdate.latest });
  }

  async function refreshUpdates(force) {
    els.updateStatus.textContent = force ? t('checkingUpdates') : '';
    const info = await chrome.runtime.sendMessage({ type: 'CHECK_UPDATES', force: Boolean(force) });
    renderUpdate(info);
    if (!force) return info;
    if (!info || !info.ok) els.updateStatus.textContent = t('updateCheckFailed');
    else if (info.updateAvailable) els.updateStatus.textContent = t('updateAvailable', { version: info.latest });
    else els.updateStatus.textContent = t('upToDate', { version: info.current || currentStatus.version || '' });
    return info;
  }

  async function refresh(successMessage) {
    const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    lang = (status && status.lang) || 'en';
    currentStatus = status || { loggedIn: false };
    applyLang();
    if (successMessage) {
      els.message.classList.add('ok');
      els.message.textContent = successMessage;
    }
  }

  async function disconnectAccount(confirmKey) {
    if (!window.confirm(t(confirmKey))) return false;
    setBusy(true);
    try {
      const result = await chrome.runtime.sendMessage({ type: 'LOGOUT' });
      finishApprovalWait();
      pendingUsername = '';
      els.message.classList.remove('ok');
      await refresh();
      els.message.textContent = t(result && result.revoked ? 'disconnected' : 'disconnectedUnconfirmed');
      return true;
    } finally {
      setBusy(false);
    }
  }

  els.langBtn.addEventListener('click', async () => {
    lang = lang === 'ar' ? 'en' : 'ar';
    await chrome.runtime.sendMessage({ type: 'SET_LANG', lang });
    applyLang();
  });

  els.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    els.message.classList.remove('ok');
    els.message.textContent = '';
    if (pendingTwoFactor || waitingApproval) {
      if (els.code.value.trim()) {
        setBusy(true);
        try {
          const payload = Object.assign({}, pendingTwoFactor || {});
          if (selectedTwoStepMethod) payload.selected_method = selectedTwoStepMethod;
          const result = await chrome.runtime.sendMessage({
            type: 'LOGIN_2FA',
            username: pendingUsername,
            code: els.code.value,
            twoFactor: payload,
          });
          if (result && result.ok) {
            finishApprovalWait();
            await refresh(t('loginSuccess'));
          } else if (result && result.error === 'wrong_session_type') {
            finishApprovalWait();
            els.message.textContent = t('sessionSaveFailed');
          } else {
            if (result && result.twoFactor) pendingTwoFactor = result.twoFactor;
            els.message.textContent = t('twoFactorFailed');
          }
        } finally {
          setBusy(false);
        }
        return;
      }
      setBusy(true);
      try {
        await checkApprovalOnce();
        if (!waitingApproval) return;
        els.message.textContent = t('approvalNeeded');
      } finally {
        setBusy(false);
      }
      return;
    }
    pendingUsername = els.username.value.trim() || pendingUsername;
    pendingPassword = els.password.value || pendingPassword;
    setBusy(true);
    try {
      const result = await chrome.runtime.sendMessage({
        type: 'LOGIN',
        username: pendingUsername,
        password: pendingPassword,
      });
      els.password.value = '';
      pendingPassword = '';
      if (result && (result.needsTwoFactor || result.needsApproval || result.needsChallenge)) {
        pendingTwoFactor = result.twoFactor || {};
        selectedTwoStepMethod = '';
        waitingApproval = Boolean(result.needsApproval || result.needsChallenge);
        els.twoFactorWrap.hidden = false;
        els.tryAnotherWayBtn.hidden = !Boolean(pendingTwoFactor.two_step_verification_context);
        els.methodPicker.hidden = true;
        els.methodPicker.replaceChildren();
        els.approvalHint.hidden = !waitingApproval;
        els.approvalHint.textContent = t('approvalNeeded');
        els.approvedBtn.hidden = !waitingApproval;
        els.message.textContent = waitingApproval ? t('approvalNeeded') : '';
        if (waitingApproval) startApprovalPoll();
        return;
      }
      if (result && result.ok) {
        finishApprovalWait();
        await refresh(t('loginSuccess'));
      } else {
        els.message.textContent = t('loginFailed');
      }
    } finally {
      setBusy(false);
    }
  });

  els.approvedBtn.addEventListener('click', async () => {
    if (busy) return;
    els.message.classList.remove('ok');
    els.message.textContent = '';
    setBusy(true);
    try {
      const approved = await checkApprovalOnce();
      if (!approved && waitingApproval) els.message.textContent = t('approvalNeeded');
    } finally {
      setBusy(false);
    }
  });

  els.tryAnotherWayBtn.addEventListener('click', async () => {
    if (busy) return;
    els.message.classList.remove('ok');
    els.message.textContent = t('loadingMethods');
    setBusy(true);
    try {
      const result = await chrome.runtime.sendMessage({ type: 'TWO_STEP_METHODS' });
      if (!result || !result.ok || !Array.isArray(result.methods) || !result.methods.length) {
        els.message.textContent = t('methodLoadFailed');
        return;
      }
      els.message.textContent = '';
      renderMethodPicker(result.methods);
    } finally {
      setBusy(false);
    }
  });

  els.saveTokenBtn.addEventListener('click', async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await chrome.runtime.sendMessage({ type: 'SAVE_BEARER', bearer: els.bearer.value });
      els.bearer.value = '';
      if (result && result.ok) await refresh(t('loginSuccess'));
      else {
        els.message.classList.remove('ok');
        els.message.textContent = t('tokenInvalid');
      }
    } finally {
      setBusy(false);
    }
  });

  els.pauseBtn.addEventListener('click', async () => {
    if (busy) return;
    setBusy(true);
    try {
      await chrome.runtime.sendMessage({ type: currentStatus && currentStatus.paused ? 'RESUME' : 'PAUSE' });
      await refresh();
    } finally {
      setBusy(false);
    }
  });

  els.logoutBtn.addEventListener('click', async () => {
    if (busy) return;
    await disconnectAccount('confirmDisconnect');
  });

  els.replaceBtn.addEventListener('click', async () => {
    if (busy) return;
    await disconnectAccount('confirmReplace');
  });

  els.checkUpdatesBtn.addEventListener('click', () => {
    refreshUpdates(true).catch(() => {
      els.updateStatus.textContent = t('updateCheckFailed');
    });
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
    if (lastUpdate) lastUpdate.showNotice = false;
  });

  refresh().then(() => refreshUpdates(false)).catch(() => {});
})();
