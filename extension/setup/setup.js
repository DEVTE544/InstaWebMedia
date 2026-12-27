(function () {
  'use strict';

  const ERROR_KEY_MAP = {
    bad_password: 'errBadPassword',
    user_not_found_or_ip_blocked: 'errUserNotFoundOrIp',
    challenge_required: 'errChallengeRequired',
    account_suspended: 'errAccountSuspended',
    rate_limited: 'errRateLimited',
    timeout: 'errTimeout',
    network_error: 'errNetworkError',
    needs_upgrade: 'errNeedsUpgrade',
    wrong_session_type: 'errWrongSessionType',
    session_extract_failed: 'errSessionExtractFailed',
    approval_denied: 'errApprovalDenied',
    no_pending_approval: 'errNoPendingApproval',
    two_factor_invalid_code: 'errTwoFactorInvalidCode',
    two_factor_expired: 'errTwoFactorExpired',
    two_factor_rate_limited: 'errTwoFactorRateLimited',
    method_send_failed: 'errMethodSendFailed',
    method_picker_failed: 'methodLoadFailed',
    missing_password_key: 'errMissingPasswordKey',
    invalid_token: 'tokenInvalid',
  };
  const UNCLASSIFIED_DETAIL_CODES = new Set(['login_failed', 'two_factor_failed', 'method_send_failed']);
  const POLL_BACKOFF_MS = [7500, 7500, 10000, 12000, 15000];
  const APPROVAL_DELAY_NOTICE_MS = 25000;

  let lang = 'en';
  let pendingTwoFactor = null;
  let pendingUsername = '';
  let pendingPassword = '';
  let waitingApproval = false;
  let selectedTwoStepMethod = '';
  let approvalTimer = null;
  let approvalInFlight = false;
  let pollGen = 0;
  let pollAttempt = 0;
  let approvalStartedAt = 0;
  let approvalDelayVisible = false;
  let methodPickerItems = [];
  let methodPickerFallback = null;
  let lastMessageState = null;
  let busy = false;
  let currentStatus = { loggedIn: false };

  function t(key, vars) {
    return IGCMI18n.t(lang, key, vars);
  }

  function clearMessage() {
    lastMessageState = null;
    els.message.classList.remove('ok', 'warn', 'error');
    els.message.textContent = '';
    els.messageDetail.textContent = '';
    els.messageDetail.hidden = true;
  }

  function renderLastMessage() {
    els.message.classList.remove('ok', 'warn', 'error');
    els.messageDetail.textContent = '';
    els.messageDetail.hidden = true;
    if (!lastMessageState) {
      els.message.textContent = '';
      return;
    }
    if (lastMessageState.tone) els.message.classList.add(lastMessageState.tone);
    els.message.textContent = t(lastMessageState.key, lastMessageState.vars);
    if (lastMessageState.detail) {
      els.messageDetail.textContent = lastMessageState.detail;
      els.messageDetail.hidden = false;
    }
  }

  function showMessage(key, tone, detail, vars) {
    lastMessageState = {
      key,
      tone: tone || '',
      detail: detail ? String(detail) : '',
      vars: vars || null,
    };
    renderLastMessage();
  }

  function resolveErrorMessage(result, fallbackKey) {
    const code = (result && (result.errorCode || result.error)) || '';
    const key = ERROR_KEY_MAP[code] || fallbackKey || 'loginFailed';
    const rawDetail = result && typeof result.detail === 'string' ? result.detail.trim() : '';
    const detail = UNCLASSIFIED_DETAIL_CODES.has(code) ? rawDetail : '';
    const tone =
      code === 'rate_limited' ||
      code === 'two_factor_rate_limited' ||
      code === 'timeout' ||
      code === 'network_error'
        ? 'warn'
        : 'error';
    return { code, key, detail, tone };
  }

  function showError(result, fallbackKey) {
    const resolved = resolveErrorMessage(result, fallbackKey);
    showMessage(resolved.key, resolved.tone, resolved.detail);
    return resolved;
  }

  function updateMethodNotice() {
    if (methodPickerFallback === null) {
      els.methodNotice.hidden = true;
      els.methodNotice.classList.remove('fallback');
      els.methodNotice.textContent = '';
      return;
    }
    els.methodNotice.hidden = false;
    els.methodNotice.classList.toggle('fallback', Boolean(methodPickerFallback));
    els.methodNotice.textContent = t(methodPickerFallback ? 'methodsFallbackNotice' : 'methodsConfirmedNotice');
  }

  function updateApprovalDelayNotice() {
    els.approvalDelayNotice.hidden = !approvalDelayVisible;
    els.approvalDelayNotice.textContent = approvalDelayVisible ? t('approvalDelayedHint') : '';
  }

  function stopApprovalPoll() {
    if (approvalTimer) {
      clearTimeout(approvalTimer);
      approvalTimer = null;
    }
  }

  function finishApprovalWait() {
    pollGen++;
    stopApprovalPoll();
    pollAttempt = 0;
    approvalStartedAt = 0;
    approvalDelayVisible = false;
    pendingPassword = '';
    waitingApproval = false;
    pendingTwoFactor = null;
    selectedTwoStepMethod = '';
    methodPickerItems = [];
    methodPickerFallback = null;
    els.approvedBtn.hidden = true;
    els.approvalHint.hidden = true;
    els.twoFactorWrap.hidden = true;
    els.tryAnotherWayBtn.hidden = true;
    els.methodPicker.hidden = true;
    els.methodPicker.replaceChildren();
    updateMethodNotice();
    updateApprovalDelayNotice();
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

  function renderMethodPicker(methods, isFallback) {
    methodPickerItems = Array.isArray(methods) ? methods.slice() : [];
    methodPickerFallback = Boolean(isFallback);
    els.methodPicker.replaceChildren();
    const title = document.createElement('p');
    title.className = 'method-picker-title';
    title.textContent = t('chooseMethod');
    els.methodPicker.appendChild(title);
    for (const item of methodPickerItems) {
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
    updateMethodNotice();
  }

  async function selectMethod(method) {
    if (busy) return;
    clearMessage();
    // Stop approval polling and invalidate any in-flight poll response before switching methods.
    pollGen++;
    stopApprovalPoll();
    const prevWaiting = waitingApproval;
    setBusy(true);
    try {
      const result = await chrome.runtime.sendMessage({
        type: 'TWO_STEP_SELECT_METHOD',
        method,
      });
      if (!result || !result.ok) {
        const code = (result && (result.errorCode || result.error)) || '';
        if (code === 'two_factor_expired' || code === 'no_pending_approval') {
          finishApprovalWait();
          showError(result, 'errNoPendingApproval');
          return;
        }
        // Keep picker open; if no code method is selected yet, keep manual phone approval button visible.
        els.methodPicker.hidden = false;
        if (!selectedTwoStepMethod && prevWaiting) {
          waitingApproval = true;
          els.approvedBtn.hidden = false;
        }
        showError(result, 'errMethodSendFailed');
        return;
      }
      approvalDelayVisible = false;
      updateApprovalDelayNotice();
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
      showMessage(successMessage, 'ok');
    }
  }

  function maybeShowDelayNotice() {
    if (waitingApproval && approvalStartedAt && Date.now() - approvalStartedAt >= APPROVAL_DELAY_NOTICE_MS) {
      approvalDelayVisible = true;
      updateApprovalDelayNotice();
    }
  }

  function scheduleNextPoll(delayMs, gen) {
    stopApprovalPoll();
    if (!waitingApproval || gen !== pollGen) return;
    approvalTimer = setTimeout(async () => {
      if (!waitingApproval || gen !== pollGen) return;
      const outcome = await checkApprovalOnce().catch(() => ({ done: false, retryAfterMs: 0 }));
      if (!waitingApproval || gen !== pollGen || (outcome && outcome.done)) return;
      pollAttempt++;
      maybeShowDelayNotice();
      const backoff = POLL_BACKOFF_MS[Math.min(pollAttempt, POLL_BACKOFF_MS.length - 1)];
      const nextDelay = (outcome && outcome.retryAfterMs) || backoff;
      scheduleNextPoll(nextDelay, gen);
    }, delayMs);
  }

  async function checkApprovalOnce() {
    if (approvalInFlight) return { done: false, retryAfterMs: 0 };
    const gen = pollGen;
    approvalInFlight = true;
    try {
      const result = await chrome.runtime.sendMessage({
        type: 'CHECK_APPROVAL',
        username: pendingUsername,
      });
      if (gen !== pollGen) return { done: true, stale: true, retryAfterMs: 0 };
      if (result && result.ok) {
        finishApprovalWait();
        await refresh('loginSuccess');
        return { done: true, ok: true, retryAfterMs: 0 };
      }
      const code = (result && (result.errorCode || result.error)) || '';
      if (
        code === 'approval_denied' ||
        code === 'no_pending_approval' ||
        code === 'two_factor_expired' ||
        code === 'session_extract_failed' ||
        code === 'wrong_session_type'
      ) {
        finishApprovalWait();
        showError(result, 'errApprovalDenied');
        return { done: true, retryAfterMs: 0 };
      }
      if (
        result &&
        result.retryable &&
        (code === 'rate_limited' || code === 'timeout' || code === 'network_error')
      ) {
        showMessage(code === 'rate_limited' ? 'errRateLimited' : 'pollPausedTransient', 'warn');
        return { done: false, retryAfterMs: Number(result.retryAfterMs) || 0 };
      }
      maybeShowDelayNotice();
      return { done: false, retryAfterMs: 0 };
    } finally {
      approvalInFlight = false;
    }
  }

  function startApprovalPoll() {
    pollGen++;
    stopApprovalPoll();
    pollAttempt = 0;
    approvalStartedAt = Date.now();
    approvalDelayVisible = false;
    updateApprovalDelayNotice();
    scheduleNextPoll(POLL_BACKOFF_MS[0], pollGen);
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
    methodNotice: document.getElementById('methodNotice'),
    approvalHint: document.getElementById('approvalHint'),
    approvalDelayNotice: document.getElementById('approvalDelayNotice'),
    approvedBtn: document.getElementById('approvedBtn'),
    bearer: document.getElementById('bearer'),
    message: document.getElementById('message'),
    messageDetail: document.getElementById('messageDetail'),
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
    els.version.textContent = t('versionLabel', { version: (currentStatus && currentStatus.version) || '4.2.0' });
    if (methodPickerItems.length && !els.methodPicker.hidden) {
      renderMethodPicker(methodPickerItems, methodPickerFallback);
    } else {
      updateMethodNotice();
    }
    updateApprovalDelayNotice();
    renderLastMessage();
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

  async function refresh(successMessageKey) {
    const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    lang = (status && status.lang) || 'en';
    currentStatus = status || { loggedIn: false };
    applyLang();
    if (successMessageKey) {
      showMessage(successMessageKey, 'ok');
    }
  }

  async function disconnectAccount(confirmKey) {
    if (!window.confirm(t(confirmKey))) return false;
    setBusy(true);
    try {
      const result = await chrome.runtime.sendMessage({ type: 'LOGOUT' });
      finishApprovalWait();
      pendingUsername = '';
      await refresh();
      showMessage(result && result.revoked ? 'disconnected' : 'disconnectedUnconfirmed', 'warn');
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
    clearMessage();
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
            await refresh('loginSuccess');
          } else {
            const code = (result && (result.errorCode || result.error)) || '';
            if (
              code === 'wrong_session_type' ||
              code === 'session_extract_failed' ||
              code === 'two_factor_expired' ||
              code === 'no_pending_approval'
            ) {
              finishApprovalWait();
            } else if (result && result.twoFactor) {
              pendingTwoFactor = result.twoFactor;
            }
            showError(result, 'twoFactorFailed');
          }
        } finally {
          setBusy(false);
        }
        return;
      }
      setBusy(true);
      try {
        const outcome = await checkApprovalOnce();
        if (!waitingApproval || (outcome && outcome.done)) return;
        if (!lastMessageState) showMessage('approvalNeeded', '');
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
      if (result && result.needsChallenge && !result.needsApproval) {
        finishApprovalWait();
        showError(result, 'errChallengeRequired');
        return;
      }
      if (result && (result.needsTwoFactor || result.needsApproval)) {
        pollGen++;
        stopApprovalPoll();
        pendingTwoFactor = result.twoFactor || {};
        selectedTwoStepMethod = '';
        methodPickerItems = [];
        methodPickerFallback = null;
        approvalDelayVisible = false;
        const hasContext = Boolean(pendingTwoFactor.two_step_verification_context);
        waitingApproval = Boolean(result.needsApproval && hasContext);
        els.twoFactorWrap.hidden = false;
        els.tryAnotherWayBtn.hidden = !hasContext;
        els.methodPicker.hidden = true;
        els.methodPicker.replaceChildren();
        updateMethodNotice();
        updateApprovalDelayNotice();
        els.approvalHint.hidden = !waitingApproval;
        els.approvalHint.textContent = t('approvalNeeded');
        els.approvedBtn.hidden = !waitingApproval;
        if (waitingApproval) {
          showMessage('approvalNeeded', '');
          startApprovalPoll();
        }
        return;
      }
      if (result && result.ok) {
        finishApprovalWait();
        await refresh('loginSuccess');
      } else {
        showError(result, 'loginFailed');
      }
    } finally {
      setBusy(false);
    }
  });

  els.approvedBtn.addEventListener('click', async () => {
    if (busy) return;
    clearMessage();
    setBusy(true);
    try {
      const outcome = await checkApprovalOnce();
      if (waitingApproval && (!outcome || !outcome.done) && !lastMessageState) {
        showMessage('approvalNeeded', '');
      }
    } finally {
      setBusy(false);
    }
  });

  els.tryAnotherWayBtn.addEventListener('click', async () => {
    if (busy) return;
    showMessage('loadingMethods', '');
    setBusy(true);
    try {
      const result = await chrome.runtime.sendMessage({ type: 'TWO_STEP_METHODS' });
      if (!result || !result.ok || !Array.isArray(result.methods) || !result.methods.length) {
        const code = (result && (result.errorCode || result.error)) || '';
        if (code === 'no_pending_approval' || code === 'two_factor_expired') {
          finishApprovalWait();
        }
        showError(result, 'methodLoadFailed');
        return;
      }
      clearMessage();
      renderMethodPicker(result.methods, Boolean(result.fallback));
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
      if (result && result.ok) await refresh('loginSuccess');
      else showError(result, 'tokenInvalid');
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
