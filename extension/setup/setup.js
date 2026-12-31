/* global IGCMI18n, IGCMApiProfiles, IGCMConfirm */
(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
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
    max_accounts_reached: 'maxAccountsReached',
    cannot_delete_default: 'errCannotDeleteDefault',
  };
  const UNCLASSIFIED_DETAIL_CODES = new Set(['login_failed', 'two_factor_failed', 'method_send_failed']);
  const POLL_BACKOFF_MS = [7500, 7500, 10000, 12000, 15000];
  const APPROVAL_DELAY_NOTICE_MS = 25000;
  const FEATURE_META = [
    { key: 'viewer', titleKey: 'featureViewerTitle', descKey: 'featureViewerDesc', warnKey: '' },
    { key: 'poster', titleKey: 'featurePosterTitle', descKey: 'featurePosterDesc', warnKey: 'posterAccountWarning' },
  ];
  const REPO_URL = 'https://github.com/DEVTE544/InstaWebMedia';
  const RELEASES_URL = REPO_URL + '/releases/latest';

  let lang = 'en';
  let activePage = 'accounts';
  let activeLoginTab = 'credentials';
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
  let loginPanelOpen = false;
  let reauthTarget = null;
  let editingProfileAcctId = '';
  const avatarRefreshDone = new Set();
  const avatarForceDone = new Set();
  let savedMediaState = { images: [], gifs: [], filter: 'all', query: '', loaded: false };
  let savedObjectUrls = [];

  let currentStatus = {
    accounts: [],
    features: {},
    paused: false,
    version: '5.0.0',
    theme: 'dark',
    animationsEnabled: true,
    requestDelayMs: 350,
    maxAccounts: 10,
  };
  let profilesState = { profiles: {}, order: ['default'], selectedId: 'default' };
  let diagnosticsList = [];
  let cacheStats = { commentCount: 0, ownerCount: 0, capabilitiesCount: 0 };
  let lastUpdate = null;

  const $ = (id) => document.getElementById(id);
  const els = {
    version: $('version'),
    status: $('status'),
    navTabs: document.querySelectorAll('.nav-tab'),
    pageViews: document.querySelectorAll('.page-view'),
    // Nav labels
    navAccountsLabel: $('navAccountsLabel'),
    navFeaturesLabel: $('navFeaturesLabel'),
    navProfilesLabel: $('navProfilesLabel'),
    navSavedLabel: $('navSavedLabel'),
    navSettingsLabel: $('navSettingsLabel'),
    navAboutLabel: $('navAboutLabel'),
    // Saved Media
    savedTitle: $('savedTitle'),
    savedSummaryText: $('savedSummaryText'),
    clearSavedBtn: $('clearSavedBtn'),
    clearSavedLabel: $('clearSavedLabel'),
    savedTabAllLabel: $('savedTabAllLabel'),
    savedTabImagesLabel: $('savedTabImagesLabel'),
    savedTabGifsLabel: $('savedTabGifsLabel'),
    savedCountAll: $('savedCountAll'),
    savedCountImages: $('savedCountImages'),
    savedCountGifs: $('savedCountGifs'),
    savedSearchInput: $('savedSearchInput'),
    savedEmptyMsg: $('savedEmptyMsg'),
    savedMediaGrid: $('savedMediaGrid'),
    // Accounts
    accountsTitle: $('accountsTitle'),
    addAccountBtn: $('addAccountBtn'),
    noAccountsMsg: $('noAccountsMsg'),
    accountsList: $('accountsList'),
    // Features
    masterTitle: $('masterTitle'),
    masterDesc: $('masterDesc'),
    masterToggle: $('masterToggle'),
    featuresList: $('featuresList'),
    // API Profiles
    profileChips: $('profileChips'),
    openSmartImportBtn: $('openSmartImportBtn'),
    newProfileBtn: $('newProfileBtn'),
    dupProfileBtn: $('dupProfileBtn'),
    exportSafeBtn: $('exportSafeBtn'),
    resetDefaultProfileBtn: $('resetDefaultProfileBtn'),
    delProfileBtn: $('delProfileBtn'),
    profileNameLabel: $('profileNameLabel'),
    profNameInput: $('profNameInput'),
    saveProfileBtn: $('saveProfileBtn'),
    uaLivePreview: $('uaLivePreview'),
    copyUaBtn: $('copyUaBtn'),
    uaBuilderTitle: $('uaBuilderTitle'),
    uaGroupAppSystem: $('uaGroupAppSystem'),
    uaGroupHardwareLocale: $('uaGroupHardwareLocale'),
    devicePresetSelect: $('devicePresetSelect'),
    uaAppVer: $('uaAppVer'),
    uaVerCode: $('uaVerCode'),
    uaAndroid: $('uaAndroid'),
    uaDpi: $('uaDpi'),
    uaRes: $('uaRes'),
    uaManuf: $('uaManuf'),
    uaModel: $('uaModel'),
    uaDevice: $('uaDevice'),
    uaChipset: $('uaChipset'),
    uaLocale: $('uaLocale'),
    headersTitle: $('headersTitle'),
    headersCoreTitle: $('headersCoreTitle'),
    headersDeviceIdsTitle: $('headersDeviceIdsTitle'),
    headersSecretsTitle: $('headersSecretsTitle'),
    acceptLanguageLabel: $('acceptLanguageLabel'),
    requestDelayLabel: $('requestDelayLabel'),
    hdrAppId: $('hdrAppId'),
    hdrBloks: $('hdrBloks'),
    hdrConn: $('hdrConn'),
    hdrAndroidId: $('hdrAndroidId'),
    hdrDeviceId: $('hdrDeviceId'),
    hdrFamilyId: $('hdrFamilyId'),
    hdrMid: $('hdrMid'),
    hdrRur: $('hdrRur'),
    hdrClaim: $('hdrClaim'),
    hdrLang: $('hdrLang'),
    hdrDelay: $('hdrDelay'),
    diagTitle: $('diagTitle'),
    diagCountBadge: $('diagCountBadge'),
    diagList: $('diagList'),
    copyDiagBtn: $('copyDiagBtn'),
    clearDiagBtn: $('clearDiagBtn'),
    // Settings
    setLangTitle: $('setLangTitle'),
    setLangDesc: $('setLangDesc'),
    setThemeTitle: $('setThemeTitle'),
    setThemeDesc: $('setThemeDesc'),
    themeAutoBtn: $('themeAutoBtn'),
    themeDarkBtn: $('themeDarkBtn'),
    themeLightBtn: $('themeLightBtn'),
    setMotionTitle: $('setMotionTitle'),
    setMotionDesc: $('setMotionDesc'),
    motionToggle: $('motionToggle'),
    setPacingTitle: $('setPacingTitle'),
    setPacingDesc: $('setPacingDesc'),
    paceNormalBtn: $('paceNormalBtn'),
    paceSafeBtn: $('paceSafeBtn'),
    paceConsBtn: $('paceConsBtn'),
    setCacheTitle: $('setCacheTitle'),
    cacheCountText: $('cacheCountText'),
    clearCacheBtn: $('clearCacheBtn'),
    setBackupTitle: $('setBackupTitle'),
    setBackupDesc: $('setBackupDesc'),
    exportSettingsBtn: $('exportSettingsBtn'),
    importSettingsBtn: $('importSettingsBtn'),
    importSettingsInput: $('importSettingsInput'),
    // About & Updates
    aboutDesc: $('aboutDesc'),
    specialThanksTitle: $('specialThanksTitle'),
    specialThanksList: $('specialThanksList'),
    openGithubBtn: $('openGithubBtn'),
    openGithubLabel: $('openGithubLabel'),
    openIssuesBtn: $('openIssuesBtn'),
    openIssuesLabel: $('openIssuesLabel'),
    openLicenseBtn: $('openLicenseBtn'),
    openLicenseLabel: $('openLicenseLabel'),
    updTitle: $('updTitle'),
    updVersionChip: $('updVersionChip'),
    updateStatus: $('updateStatus'),
    checkUpdatesBtn: $('checkUpdatesBtn'),
    checkUpdatesLabel: $('checkUpdatesLabel'),
    updateBanner: $('updateBanner'),
    downloadReleaseBtn: $('downloadReleaseBtn'),
    downloadReleaseLabel: $('downloadReleaseLabel'),
    openReleaseBtn: $('openReleaseBtn'),
    openReleaseLabel: $('openReleaseLabel'),
    dismissUpdateBtn: $('dismissUpdateBtn'),
    // Messages & Modals
    messageWrap: $('messageWrap'),
    message: $('message'),
    messageDetail: $('messageDetail'),
    setupCanvas: document.querySelector('.setup-canvas'),
    loginModalBody: document.querySelector('#loginPanel .modal-body'),
    loginPanel: $('loginPanel'),
    loginPanelTitle: $('loginPanelTitle'),
    cancelAddBtn: $('cancelAddBtn'),
    loginTabCredentials: $('loginTabCredentials'),
    loginTabToken: $('loginTabToken'),
    credentialsPanel: $('credentialsPanel'),
    tokenPanel: $('tokenPanel'),
    hint: $('hint'),
    form: $('loginForm'),
    userLabel: $('userLabel'),
    passLabel: $('passLabel'),
    codeLabel: $('codeLabel'),
    username: $('username'),
    password: $('password'),
    code: $('code'),
    twoFactorWrap: $('twoFactorWrap'),
    tryAnotherWayBtn: $('tryAnotherWayBtn'),
    methodPicker: $('methodPicker'),
    methodNotice: $('methodNotice'),
    approvalHint: $('approvalHint'),
    approvalDelayNotice: $('approvalDelayNotice'),
    loginBtn: $('loginBtn'),
    approvedBtn: $('approvedBtn'),
    advancedLabel: $('advancedLabel'),
    bearer: $('bearer'),
    lblBindProfile: $('lblBindProfile'),
    bearerProfileSelect: $('bearerProfileSelect'),
    lblLoginBindProfile: $('lblLoginBindProfile'),
    loginProfileSelect: $('loginProfileSelect'),
    saveTokenBtn: $('saveTokenBtn'),
    // Smart Import Modal
    smartImportOverlay: $('smartImportOverlay'),
    smartImportTitle: $('smartImportTitle'),
    smartImportDesc: $('smartImportDesc'),
    smartImportInput: $('smartImportInput'),
    smartImportStatus: $('smartImportStatus'),
    closeSmartImportBtn: $('closeSmartImportBtn'),
    cancelSmartImportBtn: $('cancelSmartImportBtn'),
    loadSampleBtn: $('loadSampleBtn'),
    parseImportBtn: $('parseImportBtn'),
  };

  function t(key, vars) {
    return IGCMI18n.t(lang, key, vars);
  }

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }

  function svgIcon(paths, size) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    const s = String(size || 15);
    svg.setAttribute('width', s);
    svg.setAttribute('height', s);
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const def of paths) {
      const node = document.createElementNS(SVG_NS, def[0]);
      for (const [k, v] of Object.entries(def[1])) node.setAttribute(k, String(v));
      svg.appendChild(node);
    }
    return svg;
  }

  function showToast(text, tone) {
    if (window.IGCMToast && typeof window.IGCMToast.show === 'function') {
      window.IGCMToast.show(text, tone || 'info');
    }
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        showToast(t('toastCopied'), 'success');
        return;
      }
    } catch {
      // Fallback below
    }
    const ta = makeEl('textarea', 'clipboard-sink');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
    } catch {
      // ignore
    }
    ta.remove();
    showToast(t('toastCopied'), 'success');
  }

  async function saveJsonFile(filename, dataObj) {
    const jsonText = JSON.stringify(dataObj, null, 2);
    if (typeof window.showSaveFilePicker === 'function') {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: [
            {
              description: 'JSON Files',
              accept: { 'application/json': ['.json'] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(jsonText);
        await writable.close();
        return { ok: true, cancelled: false, method: 'picker' };
      } catch (err) {
        if (err && err.name === 'AbortError') {
          return { ok: false, cancelled: true };
        }
        return { ok: false, cancelled: false, error: err };
      }
    }
    try {
      const blob = new Blob([jsonText], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { ok: true, cancelled: false, method: 'fallback' };
    } catch (err) {
      return { ok: false, cancelled: false, error: err };
    }
  }

  function sanitizeAsciiDigits(raw) {
    return String(raw || '')
      .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
      .replace(/[^\d]/g, '');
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
      const accounts = Array.isArray(currentStatus.accounts) ? currentStatus.accounts : [];
      const target = accounts.find((a) => a.id === accountId);
      if (target && target.profilePicUrl !== res.profilePicUrl) {
        target.profilePicUrl = res.profilePicUrl;
        if (res.username && !target.username) target.username = res.username;
        if (!editingProfileAcctId) renderAccounts();
      }
    } catch {
      // Non-fatal: fallback initial remains visible.
    }
  }

  function createAccountAvatar(acct) {
    const ring = makeEl('span', 'avatar-ring');
    ring.setAttribute('aria-hidden', 'true');
    const inner = makeEl('span', 'avatar-inner', avatarInitial(acct));
    ring.appendChild(inner);

    const picUrl = acct && typeof acct.profilePicUrl === 'string' ? acct.profilePicUrl.trim() : '';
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
        if (acct.health === 'ok') requestAvatarRefresh(acct.id, true);
      });
      img.src = picUrl;
      inner.appendChild(img);
    } else if (acct && acct.id && acct.health === 'ok') {
      requestAvatarRefresh(acct.id, false);
    }
    return ring;
  }

  function accountLabel(acct) {
    const username = String((acct && acct.username) || '').replace(/^@/, '').trim();
    if (username) return t('accountNamed', { account: username });
    if (acct && acct.dsUserId) return t('accountId', { id: acct.dsUserId });
    return t('accountUnknown');
  }

  function formatSelectHandle(acct) {
    const username = String((acct && acct.username) || '').replace(/^@/, '').trim();
    if (username) return '\u2066@' + username + '\u2069';
    return accountLabel(acct);
  }

  function avatarInitial(acct) {
    const username = String((acct && acct.username) || '').replace(/^@/, '').trim();
    const match = username.match(/[A-Za-z0-9]/);
    return match ? match[0].toUpperCase() : 'IG';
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

  function base64ToBlob(base64, mimeType) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
  }

  function revokeSavedObjectUrls() {
    if (savedObjectUrls.length) {
      for (const u of savedObjectUrls) URL.revokeObjectURL(u);
      savedObjectUrls = [];
    }
  }

  function formatBytesCompact(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return Math.max(1, Math.round(b / 1024)) + ' KB';
    return (b / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function guessFileExt(mimeType, url) {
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

  function setActivePage(page) {
    if (activePage === 'saved' && page !== 'saved') {
      revokeSavedObjectUrls();
    }
    activePage = page;
    els.navTabs.forEach((tab) => {
      const on = tab.getAttribute('data-page') === page;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', String(on));
    });
    els.pageViews.forEach((view) => {
      view.classList.toggle('hidden', view.getAttribute('data-view') !== page);
    });
    if (page === 'saved') loadSavedMedia().catch(() => {});
    if (page === 'profiles') loadDiagnostics().catch(() => {});
    if (page === 'settings') loadCacheStats().catch(() => {});
  }

  function setLoginTab(tab) {
    activeLoginTab = tab === 'token' ? 'token' : 'credentials';
    const isCreds = activeLoginTab === 'credentials';
    els.loginTabCredentials.classList.toggle('active', isCreds);
    els.loginTabCredentials.setAttribute('aria-selected', String(isCreds));
    els.loginTabToken.classList.toggle('active', !isCreds);
    els.loginTabToken.setAttribute('aria-selected', String(!isCreds));
    els.credentialsPanel.hidden = !isCreds;
    els.tokenPanel.hidden = isCreds;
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

  function setBusy(nextBusy) {
    busy = Boolean(nextBusy);
    els.loginBtn.disabled = busy;
    els.approvedBtn.disabled = busy;
    els.saveTokenBtn.disabled = busy;
    els.bearerProfileSelect.disabled = busy;
    els.loginProfileSelect.disabled = busy;
    els.addAccountBtn.disabled = busy;
    els.cancelAddBtn.disabled = busy;
    els.loginTabCredentials.disabled = busy;
    els.loginTabToken.disabled = busy;
    els.masterToggle.disabled = busy;
    els.tryAnotherWayBtn.disabled = busy;
    els.methodPicker.querySelectorAll('button').forEach((b) => { b.disabled = busy; });
    els.accountsList.querySelectorAll('button, select').forEach((el) => { el.disabled = busy; });
    els.featuresList.querySelectorAll('input, select').forEach((el) => { el.disabled = busy; });
    els.loginBtn.textContent = busy ? t('connecting') : t('login');
  }

  function renderMethodPicker(methods, isFallback) {
    methodPickerItems = Array.isArray(methods) ? methods.slice() : [];
    methodPickerFallback = Boolean(isFallback);
    els.methodPicker.replaceChildren();
    els.methodPicker.appendChild(makeEl('p', 'method-picker-title', t('chooseMethod')));
    for (const item of methodPickerItems) {
      const btn = makeEl('button', item.id === selectedTwoStepMethod ? 'active' : '', methodLabel(item));
      btn.type = 'button';
      btn.dataset.method = item.id;
      btn.addEventListener('click', () => selectMethod(item.id));
      els.methodPicker.appendChild(btn);
    }
    els.methodPicker.hidden = false;
    updateMethodNotice();
  }

  async function selectMethod(method) {
    if (busy) return;
    clearMessage();
    pollGen++;
    stopApprovalPoll();
    const prevWaiting = waitingApproval;
    setBusy(true);
    try {
      const result = await chrome.runtime.sendMessage({ type: 'TWO_STEP_SELECT_METHOD', method });
      if (!result || !result.ok) {
        const code = (result && (result.errorCode || result.error)) || '';
        if (code === 'two_factor_expired' || code === 'no_pending_approval') {
          finishApprovalWait();
          showError(result, 'errNoPendingApproval');
          return;
        }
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

  // =========================================================================
  // Page 1: Accounts (No client:22 tag, inline profile rebind, bearer warning)
  // =========================================================================
  function renderAccounts() {
    const accounts = Array.isArray(currentStatus.accounts) ? currentStatus.accounts : [];
    const features = currentStatus.features || {};
    const maxAccounts = Number(currentStatus.maxAccounts) || 10;
    els.accountsTitle.textContent = t('accountsTitle');
    els.addAccountBtn.hidden = accounts.length >= maxAccounts;
    els.addAccountBtn.title = t('addAccount');
    els.addAccountBtn.setAttribute('aria-label', t('addAccount'));
    els.noAccountsMsg.textContent = t('noAccounts');
    els.noAccountsMsg.hidden = accounts.length > 0;
    els.accountsList.replaceChildren();

    for (const acct of accounts) {
      const row = makeEl('article', 'flat-row account-row');
      const main = makeEl('div', 'account-main');
      main.appendChild(createAccountAvatar(acct));

      const meta = makeEl('div', 'account-meta');
      const topLine = makeEl('div', 'account-top-line');
      topLine.appendChild(makeEl('bdi', 'account-handle ltr', accountLabel(acct)));

      const dotCls =
        acct.health === 'ok'
          ? acct.authSource === 'bearer' && acct.apiProfileId === 'default'
            ? 'dot-sm warn'
            : 'dot-sm'
          : acct.health === 'rate_limited'
            ? 'dot-sm warn'
            : 'dot-sm danger';
      const healthTitle =
        acct.health === 'ok'
          ? t('accountHealthy')
          : acct.health === 'rate_limited'
            ? t('accountRateLimited')
            : t('accountExpired');
      const hDot = makeEl('span', dotCls);
      hDot.title = healthTitle;
      topLine.appendChild(hDot);

      if (features.viewer && features.viewer.accountId === acct.id) {
        topLine.appendChild(makeEl('span', 'pill-tag', t('usedByViewer')));
      }
      if (features.poster && features.poster.accountId === acct.id) {
        topLine.appendChild(makeEl('span', 'pill-tag', t('usedByPoster')));
      }

      // Bound API profile pill (click to open inline selector — Q1)
      if (editingProfileAcctId === acct.id) {
        const sel = document.createElement('select');
        sel.className = 'glass-select inline-profile-select';
        sel.disabled = busy;
        for (const pId of profilesState.order) {
          const prof = profilesState.profiles[pId];
          if (!prof) continue;
          const opt = makeEl('option', '', prof.name);
          opt.value = prof.id;
          if (prof.id === acct.apiProfileId) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.addEventListener('change', async () => {
          editingProfileAcctId = '';
          await bindAccountProfile(acct.id, sel.value);
        });
        sel.addEventListener('blur', () => {
          if (editingProfileAcctId === acct.id) {
            editingProfileAcctId = '';
            renderAccounts();
          }
        });
        topLine.appendChild(sel);
        setTimeout(() => sel.focus(), 0);
      } else {
        const profBtn = makeEl(
          'button',
          acct.apiProfileId && acct.apiProfileId !== 'default' ? 'pill-tag accent' : 'pill-tag',
          acct.apiProfileName || 'Default'
        );
        profBtn.type = 'button';
        profBtn.title = t('tipBindProfile');
        profBtn.addEventListener('click', () => {
          editingProfileAcctId = acct.id;
          renderAccounts();
        });
        topLine.appendChild(profBtn);
      }
      meta.appendChild(topLine);

      // Q3: Show calm amber warning ONLY for Bearer-token accounts bound to Default profile
      if (acct.authSource === 'bearer' && acct.apiProfileId === 'default') {
        const warnRow = makeEl('span', 'inline-warn');
        warnRow.appendChild(
          svgIcon(
            [
              ['path', { d: 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z' }],
              ['line', { x1: 12, y1: 9, x2: 12, y2: 13 }],
              ['line', { x1: 12, y1: 17, x2: 12.01, y2: 17 }],
            ],
            13
          )
        );
        warnRow.appendChild(makeEl('span', '', t('tokenMismatchHint')));
        meta.appendChild(warnRow);
      }

      main.appendChild(meta);
      row.appendChild(main);

      const actions = makeEl('div', 'row-actions');
      if (acct.health === 'rate_limited') {
        const clrBtn = makeEl('button', 'icon-btn');
        clrBtn.type = 'button';
        clrBtn.disabled = busy;
        clrBtn.title = t('tipClearBlock');
        clrBtn.setAttribute('aria-label', t('tipClearBlock'));
        clrBtn.appendChild(svgIcon([['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M9 12l2 2 4-4' }]], 15));
        clrBtn.addEventListener('click', () => clearAccountBlock(acct.id));
        actions.appendChild(clrBtn);
      }

      const reauthBtn = makeEl('button', 'icon-btn');
      reauthBtn.type = 'button';
      reauthBtn.disabled = busy;
      reauthBtn.title = t('tipReconnect');
      reauthBtn.setAttribute('aria-label', t('tipReconnect'));
      reauthBtn.appendChild(
        svgIcon(
          [
            ['polyline', { points: '23 4 23 10 17 10' }],
            ['path', { d: 'M20.49 15a9 9 0 1 1-2.12-9.36L23 10' }],
          ],
          15
        )
      );
      reauthBtn.addEventListener('click', () => startReauthFlow(acct));
      actions.appendChild(reauthBtn);

      const discBtn = makeEl('button', 'icon-btn danger');
      discBtn.type = 'button';
      discBtn.disabled = busy;
      discBtn.title = t('tipDisconnect');
      discBtn.setAttribute('aria-label', t('tipDisconnect'));
      discBtn.appendChild(
        svgIcon(
          [
            ['path', { d: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4' }],
            ['polyline', { points: '16 17 21 12 16 7' }],
            ['line', { x1: 21, y1: 12, x2: 9, y2: 12 }],
          ],
          15
        )
      );
      discBtn.addEventListener('click', () => disconnectAccount(acct));
      actions.appendChild(discBtn);

      row.appendChild(actions);
      els.accountsList.appendChild(row);
    }
  }

  // =========================================================================
  // Page 2: Features (Master toggle + 2-column feature tiles)
  // =========================================================================
  function renderFeatures() {
    const accounts = Array.isArray(currentStatus.accounts) ? currentStatus.accounts : [];
    const features = currentStatus.features || {};
    els.masterTitle.textContent = t('masterTitle');
    els.masterDesc.textContent = t('masterDesc');
    els.masterToggle.checked = !currentStatus.paused;
    els.masterToggle.disabled = busy;

    els.featuresList.replaceChildren();
    for (const meta of FEATURE_META) {
      const fState = features[meta.key] || { enabled: false, accountId: '', active: false, reason: 'unassigned' };
      const tile = makeEl('article', 'feature-tile');

      const top = makeEl('div', 'feature-top');
      const copy = makeEl('div');
      copy.appendChild(makeEl('h4', 'feature-title', t(meta.titleKey)));
      copy.appendChild(makeEl('p', 'feature-desc', t(meta.descKey)));
      top.appendChild(copy);

      const switchLabel = makeEl('label', 'switch');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = Boolean(fState.enabled);
      checkbox.disabled = busy;
      checkbox.setAttribute('aria-label', t(meta.titleKey));
      checkbox.addEventListener('change', () => updateFeatureConfig(meta.key, { enabled: checkbox.checked }));
      switchLabel.appendChild(checkbox);
      switchLabel.appendChild(makeEl('span', 'switch-track'));
      top.appendChild(switchLabel);
      tile.appendChild(top);

      const selectWrap = makeEl('div', 'feature-select-wrap');
      const select = document.createElement('select');
      select.className = 'glass-select';
      select.disabled = busy;
      select.setAttribute('aria-label', t(meta.titleKey) + ' — ' + t('assignedAccount'));
      const noneOpt = makeEl('option', '', '— ' + t('unassigned') + ' —');
      noneOpt.value = '';
      select.appendChild(noneOpt);
      for (const acct of accounts) {
        const opt = makeEl('option', '', formatSelectHandle(acct));
        opt.value = acct.id;
        if (acct.id === fState.accountId) opt.selected = true;
        select.appendChild(opt);
      }
      if (!fState.accountId) select.value = '';
      select.addEventListener('change', () => updateFeatureConfig(meta.key, { accountId: select.value }));
      selectWrap.appendChild(select);
      tile.appendChild(selectWrap);

      const foot = makeEl('div', 'feature-foot');
      if (meta.warnKey) {
        const note = makeEl('div', 'quiet-hint');
        note.appendChild(
          svgIcon(
            [
              ['circle', { cx: 12, cy: 12, r: 10 }],
              ['line', { x1: 12, y1: 16, x2: 12, y2: 12 }],
              ['line', { x1: 12, y1: 8, x2: 12.01, y2: 8 }],
            ],
            13
          )
        );
        note.appendChild(makeEl('span', '', t(meta.warnKey)));
        foot.appendChild(note);
      }
      tile.appendChild(foot);
      els.featuresList.appendChild(tile);
    }
  }

  // =========================================================================
  // Page 3: API Profiles & 10-Field User-Agent Builder + Diagnostics
  // =========================================================================
  function populateProfileSelectors() {
    const targets = [els.bearerProfileSelect, els.loginProfileSelect].filter(Boolean);
    for (const select of targets) {
      const prev = select.value;
      select.replaceChildren();
      for (const id of profilesState.order) {
        const prof = profilesState.profiles[id];
        if (!prof) continue;
        const opt = makeEl('option', '', prof.name);
        opt.value = prof.id;
        select.appendChild(opt);
      }
      select.value = profilesState.profiles[prev] ? prev : 'default';
    }
  }

  function populateDevicePresets() {
    els.devicePresetSelect.replaceChildren();
    const custom = makeEl('option', '', t('presetCustom'));
    custom.value = '';
    els.devicePresetSelect.appendChild(custom);
    for (const [key, preset] of Object.entries(IGCMApiProfiles.DEVICE_PRESETS)) {
      const opt = makeEl('option', '', preset.label);
      opt.value = key;
      els.devicePresetSelect.appendChild(opt);
    }
  }

  function readUaPartsFromForm() {
    return {
      app_version: els.uaAppVer.value.trim(),
      version_code: els.uaVerCode.value.trim(),
      android_api_release: els.uaAndroid.value.trim(),
      dpi: els.uaDpi.value.trim(),
      resolution: els.uaRes.value.trim(),
      manufacturer: els.uaManuf.value.trim(),
      model: els.uaModel.value.trim(),
      device: els.uaDevice.value.trim(),
      chipset: els.uaChipset.value.trim(),
      locale: els.uaLocale.value.trim(),
    };
  }

  function updateUaPreview() {
    const ua = IGCMApiProfiles.assembleUserAgent(readUaPartsFromForm());
    els.uaLivePreview.textContent = ua;
    return ua;
  }

  function fillProfileForm(prof) {
    const p = IGCMApiProfiles.normalizeProfile(prof, prof && prof.id);
    const isDef = p.id === 'default';
    els.profNameInput.value = p.name;
    els.profNameInput.disabled = isDef;
    els.delProfileBtn.hidden = isDef;
    els.resetDefaultProfileBtn.hidden = !isDef;

    els.uaAppVer.value = p.uaParts.app_version;
    els.uaVerCode.value = p.uaParts.version_code;
    els.uaAndroid.value = p.uaParts.android_api_release;
    els.uaDpi.value = p.uaParts.dpi;
    els.uaRes.value = p.uaParts.resolution;
    els.uaManuf.value = p.uaParts.manufacturer;
    els.uaModel.value = p.uaParts.model;
    els.uaDevice.value = p.uaParts.device;
    els.uaChipset.value = p.uaParts.chipset;
    els.uaLocale.value = p.uaParts.locale;

    els.hdrAppId.value = p.headers.x_ig_app_id;
    els.hdrBloks.value = p.headers.bloks_version_id;
    els.hdrConn.value = p.headers.connection_type;
    els.hdrAndroidId.value = p.ids.android_id;
    els.hdrDeviceId.value = p.ids.device_id;
    els.hdrFamilyId.value = p.ids.family_device_id;
    els.hdrMid.value = p.headers.mid;
    els.hdrRur.value = p.headers.rur;
    els.hdrClaim.value = p.headers.www_claim;
    els.hdrLang.value = p.headers.accept_language;
    els.hdrDelay.value = sanitizeAsciiDigits(p.requestDelayMs || 350);

    els.devicePresetSelect.value = '';
    updateUaPreview();
  }

  function collectProfileFromForm() {
    const selectedId = profilesState.selectedId || 'default';
    return IGCMApiProfiles.normalizeProfile(
      {
        id: selectedId,
        name: selectedId === 'default' ? 'Default' : els.profNameInput.value.trim(),
        uaParts: readUaPartsFromForm(),
        headers: {
          x_ig_app_id: els.hdrAppId.value.trim(),
          bloks_version_id: els.hdrBloks.value.trim(),
          connection_type: els.hdrConn.value.trim(),
          accept_language: els.hdrLang.value.trim(),
          mid: els.hdrMid.value.trim(),
          rur: els.hdrRur.value.trim(),
          www_claim: els.hdrClaim.value.trim(),
        },
        ids: {
          android_id: els.hdrAndroidId.value.trim(),
          device_id: els.hdrDeviceId.value.trim(),
          family_device_id: els.hdrFamilyId.value.trim(),
        },
        requestDelayMs: IGCMApiProfiles.clampDelay(sanitizeAsciiDigits(els.hdrDelay.value), 350),
      },
      selectedId
    );
  }

  function renderProfileChips() {
    els.profileChips.replaceChildren();
    for (const id of profilesState.order) {
      const prof = profilesState.profiles[id];
      if (!prof) continue;
      const chip = makeEl('button', id === profilesState.selectedId ? 'profile-chip active' : 'profile-chip', prof.name);
      chip.type = 'button';
      chip.addEventListener('click', () => {
        profilesState.selectedId = id;
        renderProfileChips();
        fillProfileForm(prof);
      });
      els.profileChips.appendChild(chip);
    }
  }

  async function loadProfiles() {
    const res = await chrome.runtime.sendMessage({ type: 'GET_API_PROFILES' });
    if (res && res.ok && res.profiles) {
      profilesState.profiles = res.profiles;
      profilesState.order = Array.isArray(res.order) && res.order.length ? res.order : ['default'];
      if (!profilesState.profiles[profilesState.selectedId]) {
        profilesState.selectedId = profilesState.order[0] || 'default';
      }
      renderProfileChips();
      fillProfileForm(profilesState.profiles[profilesState.selectedId]);
      populateProfileSelectors();
    }
  }

  function renderDiagnostics() {
    if (els.diagCountBadge) els.diagCountBadge.textContent = String(diagnosticsList.length);
    els.diagList.replaceChildren();
    if (!diagnosticsList.length) {
      els.diagList.appendChild(makeEl('span', 'diag-pill', t('diagEmpty')));
      return;
    }
    for (const e of diagnosticsList.slice(-8).reverse()) {
      const pill = makeEl('span', 'diag-pill');
      const dotCls = e.status >= 200 && e.status < 300 ? 'dot-sm' : e.status === 429 || e.masked404 ? 'dot-sm warn' : 'dot-sm danger';
      pill.appendChild(makeEl('span', dotCls));
      const safePath = IGCMApiProfiles.sanitizeDiagPath(e.path || '/');
      const label =
        (e.status || 'ERR') +
        (e.masked404 ? ' Masked' : e.error ? ' ' + e.error : ' OK') +
        ' · ' +
        (safePath || '/');
      pill.appendChild(document.createTextNode(label));
      els.diagList.appendChild(pill);
    }
  }

  async function loadDiagnostics() {
    const res = await chrome.runtime.sendMessage({ type: 'GET_DIAGNOSTICS' });
    if (res && res.ok) {
      diagnosticsList = Array.isArray(res.entries) ? res.entries : [];
      renderDiagnostics();
    }
  }

  async function loadCacheStats() {
    const res = await chrome.runtime.sendMessage({ type: 'GET_CACHE_STATS' });
    if (res && res.ok) {
      cacheStats = res;
      els.cacheCountText.textContent = t('cacheCounts', {
        media: res.commentCount || 0,
        caps: res.capabilitiesCount || 0,
      });
    }
  }

  async function loadSavedMedia() {
    const [imgRes, gifRes] = await Promise.all([
      chrome.runtime.sendMessage({ type: 'FAVORITES_LIST', kind: 'image' }),
      chrome.runtime.sendMessage({ type: 'FAVORITES_LIST', kind: 'gif' }),
    ]);
    savedMediaState.images = imgRes && imgRes.ok && Array.isArray(imgRes.items) ? imgRes.items : [];
    savedMediaState.gifs = gifRes && gifRes.ok && Array.isArray(gifRes.items) ? gifRes.items : [];
    savedMediaState.loaded = true;
    renderSavedMedia();
  }

  function renderSavedMedia() {
    if (!els.savedMediaGrid) return;
    revokeSavedObjectUrls();

    const imgs = savedMediaState.images;
    const gifs = savedMediaState.gifs;
    const totalCount = imgs.length + gifs.length;
    const imgBytes = imgs.reduce((sum, x) => sum + (Number(x.byteLength) || 0), 0);
    const gifThumbBytes = gifs.reduce(
      (sum, x) => sum + (x.thumbBase64 ? Math.floor((x.thumbBase64.length * 3) / 4) : 0),
      0
    );

    els.savedCountAll.textContent = String(totalCount);
    els.savedCountImages.textContent = String(imgs.length);
    els.savedCountGifs.textContent = String(gifs.length);
    els.savedSummaryText.textContent = t('savedSummary', {
      count: totalCount,
      size: formatBytesCompact(imgBytes + gifThumbBytes),
    });

    const scopeCount =
      savedMediaState.filter === 'image'
        ? imgs.length
        : savedMediaState.filter === 'gif'
          ? gifs.length
          : totalCount;
    els.clearSavedBtn.disabled = scopeCount === 0;

    document.querySelectorAll('#savedFilterSeg .seg-opt').forEach((btn) => {
      const active = btn.getAttribute('data-saved-filter') === savedMediaState.filter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    const q = savedMediaState.query.trim().toLowerCase();
    const combined = [];
    if (savedMediaState.filter === 'all' || savedMediaState.filter === 'image') {
      for (const item of imgs) combined.push({ kind: 'image', item, createdAt: Number(item.createdAt) || 0 });
    }
    if (savedMediaState.filter === 'all' || savedMediaState.filter === 'gif') {
      for (const item of gifs) combined.push({ kind: 'gif', item, createdAt: Number(item.createdAt) || 0 });
    }
    combined.sort((a, b) => b.createdAt - a.createdAt);

    const filtered = q
      ? combined.filter(({ kind, item }) => {
          if (kind === 'gif') {
            return (
              String(item.title || '').toLowerCase().includes(q) ||
              String(item.altText || '').toLowerCase().includes(q) ||
              String(item.id || '').toLowerCase().includes(q) ||
              'gif'.includes(q)
            );
          }
          const mime = String(item.mimeType || '').toLowerCase();
          const dims = (item.width || 0) + 'x' + (item.height || 0);
          return (
            mime.includes(q) ||
            dims.includes(q) ||
            'image'.includes(q) ||
            'img'.includes(q)
          );
        })
      : combined;

    els.savedMediaGrid.replaceChildren();
    if (!filtered.length) {
      els.savedEmptyMsg.hidden = false;
      els.savedEmptyMsg.textContent = scopeCount === 0 ? t('savedEmpty') : t('savedNoMatches');
      return;
    }
    els.savedEmptyMsg.hidden = true;

    for (const entry of filtered) {
      const { kind, item } = entry;
      const card = makeEl('article', 'saved-card');
      const thumb = makeEl('div', 'saved-thumb');

      const badge = makeEl('span', 'saved-type-badge', kind === 'gif' ? 'GIF' : 'IMG');
      thumb.appendChild(badge);

      let localBlob = null;
      let previewUrl = '';
      if (kind === 'image' && item.base64) {
        try {
          localBlob = base64ToBlob(item.base64, item.mimeType || 'image/jpeg');
          previewUrl = URL.createObjectURL(localBlob);
          savedObjectUrls.push(previewUrl);
        } catch {
          previewUrl = '';
        }
      } else if (kind === 'gif') {
        if (item.thumbBase64) {
          try {
            localBlob = base64ToBlob(item.thumbBase64, item.thumbMime || 'image/webp');
            previewUrl = URL.createObjectURL(localBlob);
            savedObjectUrls.push(previewUrl);
          } catch {
            previewUrl = '';
          }
        }
        if (!previewUrl) previewUrl = item.webpUrl || item.gifUrl || '';
      }

      if (previewUrl) {
        const img = document.createElement('img');
        img.src = previewUrl;
        img.alt = kind === 'gif' ? item.title || item.altText || 'GIF' : 'Saved image';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        thumb.appendChild(img);
      }
      card.appendChild(thumb);

      const foot = makeEl('div', 'saved-card-foot');
      const labelText =
        kind === 'gif'
          ? item.title || item.altText || item.id
          : (item.width && item.height ? item.width + '×' + item.height + ' · ' : '') +
            formatBytesCompact(item.byteLength || 0);
      const labelEl = makeEl('p', 'saved-card-label', labelText);
      labelEl.title = kind === 'gif' ? item.title || item.id : labelText;
      if (kind === 'gif' && !item.title && !item.altText) labelEl.classList.add('ltr', 'mono');
      foot.appendChild(labelEl);

      const actions = makeEl('div', 'saved-card-actions');

      // Copy Link (when URL exists)
      const linkUrl = kind === 'gif' ? item.gifUrl || item.webpUrl || '' : item.sourceUrl || '';
      if (linkUrl) {
        const copyBtn = makeEl('button', 'icon-btn');
        copyBtn.type = 'button';
        copyBtn.title = t('savedCopyLink');
        copyBtn.setAttribute('aria-label', t('savedCopyLink'));
        copyBtn.appendChild(
          svgIcon(
            [
              ['path', { d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' }],
              ['path', { d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' }],
            ],
            13
          )
        );
        copyBtn.addEventListener('click', () => copyText(linkUrl));
        actions.appendChild(copyBtn);
      }

      // Download (Images strictly from local IndexedDB Blob — offline resilient!)
      const dlBtn = makeEl('button', 'icon-btn');
      dlBtn.type = 'button';
      dlBtn.title = t('savedDownload');
      dlBtn.setAttribute('aria-label', t('savedDownload'));
      dlBtn.appendChild(
        svgIcon(
          [
            ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
            ['polyline', { points: '7 10 12 15 17 10' }],
            ['line', { x1: 12, y1: 15, x2: 12, y2: 3 }],
          ],
          13
        )
      );
      dlBtn.addEventListener('click', async () => {
        if (kind === 'image') {
          if (!localBlob) {
            showToast(t('downloadFailed'), 'error');
            return;
          }
          const ext = guessFileExt(item.mimeType || localBlob.type, '');
          triggerBlobDownload(localBlob, 'instawebmedia-' + item.id + '.' + ext);
          showToast(t('mediaDownloaded'), 'success');
          return;
        }
        const dlUrl = item.gifUrl || item.webpUrl || '';
        if (dlUrl) {
          const fetched = await chrome.runtime.sendMessage({
            type: 'FETCH_MEDIA_DATA',
            url: dlUrl,
            maxBytes: 10 * 1024 * 1024,
          });
          if (fetched && fetched.ok && fetched.base64) {
            const blob = base64ToBlob(fetched.base64, fetched.mimeType);
            const ext = guessFileExt(fetched.mimeType, dlUrl);
            triggerBlobDownload(blob, 'instawebmedia-' + item.id + '.' + ext);
            showToast(t('mediaDownloaded'), 'success');
            return;
          }
        }
        if (localBlob) {
          const ext = guessFileExt(item.thumbMime || localBlob.type, '');
          triggerBlobDownload(localBlob, 'instawebmedia-' + item.id + '.' + ext);
          showToast(t('mediaDownloaded'), 'success');
          return;
        }
        showToast(t('downloadFailed'), 'error');
      });
      actions.appendChild(dlBtn);

      // Delete item
      const delBtn = makeEl('button', 'icon-btn danger');
      delBtn.type = 'button';
      delBtn.title = t('removeSavedImage');
      delBtn.setAttribute('aria-label', t('removeSavedImage'));
      delBtn.appendChild(
        svgIcon(
          [
            ['polyline', { points: '3 6 5 6 21 6' }],
            ['path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }],
          ],
          13
        )
      );
      delBtn.addEventListener('click', async () => {
        const confirmed = await IGCMConfirm.open({
          title: t('savedDeleteTitle'),
          message: t(kind === 'gif' ? 'savedDeleteGifMsg' : 'savedDeleteImageMsg'),
          confirmText: t('btnDelete'),
          cancelText: t('cancel'),
          tone: 'danger',
        });
        if (!confirmed) return;
        delBtn.disabled = true;
        const res = await chrome.runtime.sendMessage({ type: 'FAVORITES_DELETE', kind, id: item.id });
        if (res && res.ok) {
          if (kind === 'image') {
            savedMediaState.images = savedMediaState.images.filter((x) => x.id !== item.id);
          } else {
            savedMediaState.gifs = savedMediaState.gifs.filter((x) => x.id !== item.id);
          }
          renderSavedMedia();
          showToast(t('savedDeletedToast'), 'info');
        } else {
          delBtn.disabled = false;
        }
      });
      actions.appendChild(delBtn);

      foot.appendChild(actions);
      card.appendChild(foot);
      els.savedMediaGrid.appendChild(card);
    }
  }

  // =========================================================================
  // Settings Sync & Status
  // =========================================================================
  function syncSettingsUI() {
    document.querySelectorAll('#langSeg .seg-opt').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-lang') === lang);
    });
    const theme = currentStatus.theme || 'dark';
    document.querySelectorAll('#themeSeg .seg-opt').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-theme') === theme);
    });
    els.motionToggle.checked = currentStatus.animationsEnabled !== false;
    document.documentElement.classList.toggle('no-motion', currentStatus.animationsEnabled === false);
    const delay = String(currentStatus.requestDelayMs || 350);
    document.querySelectorAll('#pacingSeg .seg-opt').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-pacing') === delay);
    });
    applyTheme(theme);
  }

  function renderStatus() {
    const accounts = Array.isArray(currentStatus.accounts) ? currentStatus.accounts : [];
    const hasAccounts = accounts.length > 0;
    const paused = Boolean(currentStatus.paused && hasAccounts);
    const viewer = (currentStatus.features && currentStatus.features.viewer) || null;
    const poster = (currentStatus.features && currentStatus.features.poster) || null;
    const anyActive = Boolean((viewer && viewer.active) || (poster && poster.active));
    const hasIssue = accounts.some((a) => a.health !== 'ok');

    if (!hasAccounts) setRadarStatus('warn', t('statusNeedLogin'));
    else if (paused) setRadarStatus('paused', t('statusShortPaused'));
    else if (hasIssue && !anyActive) setRadarStatus('warn', t('accountExpired'));
    else if (anyActive) setRadarStatus(hasIssue ? 'warn' : 'ok', t('statusShortActive'));
    else setRadarStatus('paused', t('statusShortPaused'));

    const showLogin = !hasAccounts || loginPanelOpen;
    els.loginPanel.hidden = !showLogin;
    els.cancelAddBtn.hidden = !hasAccounts;
    els.loginPanelTitle.textContent = reauthTarget
      ? t('reauthTitle', { account: formatSelectHandle(reauthTarget) })
      : t('addAccountTitle');

    if (showLogin) {
      if (els.messageWrap.parentElement !== els.loginModalBody) els.loginModalBody.appendChild(els.messageWrap);
    } else if (els.messageWrap.parentElement !== els.setupCanvas) {
      els.setupCanvas.appendChild(els.messageWrap);
    }

    setLoginTab(activeLoginTab);
    syncSettingsUI();
    renderAccounts();
    renderFeatures();
  }

  function isSafeExternalHttpsUrl(url) {
    if (typeof url !== 'string' || !url.trim()) return false;
    try {
      const parsed = new URL(url.trim());
      return parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function renderSpecialThanks() {
    if (!els.specialThanksList) return;
    els.specialThanksList.replaceChildren();
    const list =
      window.IGCM_CONFIG && Array.isArray(window.IGCM_CONFIG.SPECIAL_THANKS)
        ? window.IGCM_CONFIG.SPECIAL_THANKS
        : [];
    const roleFallbackKey = {
      project: 'thanksRoleProject',
      contributor: 'thanksRoleContributor',
      tester: 'thanksRoleTester',
    };
    const typeIcons = {
      project: [
        ['path', { d: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20' }],
        ['path', { d: 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z' }],
      ],
      contributor: [
        ['path', { d: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2' }],
        ['circle', { cx: 12, cy: 7, r: 4 }],
      ],
      tester: [
        ['path', { d: 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z' }],
      ],
    };
    for (const entry of list) {
      if (!entry || !entry.name) continue;
      const safeUrl = isSafeExternalHttpsUrl(entry.url) ? entry.url.trim() : '';
      const pill = document.createElement(safeUrl ? 'a' : 'span');
      pill.className = safeUrl ? 'thanks-pill' : 'thanks-pill static';
      if (safeUrl) {
        pill.href = safeUrl;
        pill.target = '_blank';
        pill.rel = 'noopener noreferrer';
      }
      const iconDef = typeIcons[entry.type] || typeIcons.contributor;
      pill.appendChild(svgIcon(iconDef, 13));
      pill.appendChild(makeEl('span', 'thanks-name', String(entry.name)));
      const roleText =
        typeof entry.role === 'string' && entry.role.trim()
          ? entry.role.trim()
          : roleFallbackKey[entry.type]
            ? t(roleFallbackKey[entry.type])
            : '';
      if (roleText) pill.appendChild(makeEl('span', 'thanks-role', '· ' + roleText));
      if (safeUrl) {
        const ext = svgIcon(
          [
            ['path', { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }],
            ['polyline', { points: '15 3 21 3 21 9' }],
            ['line', { x1: 10, y1: 14, x2: 21, y2: 3 }],
          ],
          11
        );
        ext.classList.add('thanks-ext');
        pill.appendChild(ext);
      }
      els.specialThanksList.appendChild(pill);
    }
  }

  function applyLang() {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    const ver = (currentStatus && currentStatus.version) || '5.0.0';
    els.version.textContent = t('versionLabel', { version: ver });
    els.updVersionChip.textContent = t('versionLabel', { version: ver });

    // Nav labels
    els.navAccountsLabel.textContent = t('navAccounts');
    els.navFeaturesLabel.textContent = t('navFeatures');
    els.navProfilesLabel.textContent = t('navProfiles');
    els.navSavedLabel.textContent = t('navSaved');
    els.navSettingsLabel.textContent = t('navSettings');
    els.navAboutLabel.textContent = t('navAbout');

    // Saved Media
    els.savedTitle.textContent = t('savedTitle');
    els.clearSavedLabel.textContent = t('savedClearAll');
    els.savedTabAllLabel.textContent = t('savedTabAll');
    els.savedTabImagesLabel.textContent = t('savedTabImages');
    els.savedTabGifsLabel.textContent = t('savedTabGifs');
    els.savedSearchInput.placeholder = t('savedSearchPlaceholder');
    if (savedMediaState.loaded) renderSavedMedia();

    // Profiles tooltips & labels
    els.openSmartImportBtn.title = t('tipSmartImport');
    els.openSmartImportBtn.setAttribute('aria-label', t('tipSmartImport'));
    els.newProfileBtn.title = t('tipNewProfile');
    els.newProfileBtn.setAttribute('aria-label', t('tipNewProfile'));
    els.dupProfileBtn.title = t('tipDupProfile');
    els.dupProfileBtn.setAttribute('aria-label', t('tipDupProfile'));
    els.exportSafeBtn.title = t('tipExportSafe');
    els.exportSafeBtn.setAttribute('aria-label', t('tipExportSafe'));
    els.resetDefaultProfileBtn.title = t('tipResetDefault');
    els.resetDefaultProfileBtn.setAttribute('aria-label', t('tipResetDefault'));
    els.delProfileBtn.title = t('tipDelProfile');
    els.delProfileBtn.setAttribute('aria-label', t('tipDelProfile'));
    els.copyUaBtn.title = t('tipCopyUa');
    els.copyUaBtn.setAttribute('aria-label', t('tipCopyUa'));
    els.profileNameLabel.textContent = t('profileNameLabel');
    els.saveProfileBtn.textContent = t('btnSaveProfile');
    els.uaBuilderTitle.textContent = t('uaBuilderTitle');
    els.uaGroupAppSystem.textContent = t('uaGroupAppSystem');
    els.uaGroupHardwareLocale.textContent = t('uaGroupHardwareLocale');
    els.headersTitle.textContent = t('headersTitle');
    els.headersCoreTitle.textContent = t('headersCoreTitle');
    els.headersDeviceIdsTitle.textContent = t('headersDeviceIdsTitle');
    els.headersSecretsTitle.textContent = t('headersSecretsTitle');
    els.acceptLanguageLabel.textContent = t('acceptLanguageLabel');
    els.requestDelayLabel.textContent = t('requestDelayLabel');
    els.diagTitle.textContent = t('diagTitle');
    els.copyDiagBtn.title = t('tipCopyDiag');
    els.clearDiagBtn.title = t('tipClearDiag');

    // Settings
    els.setLangTitle.textContent = t('setLang');
    els.setLangDesc.textContent = t('setLangDesc');
    els.setThemeTitle.textContent = t('setTheme');
    els.setThemeDesc.textContent = t('setThemeDesc');
    els.themeAutoBtn.textContent = t('themeAuto');
    els.themeDarkBtn.textContent = t('themeDark');
    els.themeLightBtn.textContent = t('themeLight');
    els.setMotionTitle.textContent = t('setMotion');
    els.setMotionDesc.textContent = t('setMotionDesc');
    els.setPacingTitle.textContent = t('setPacing');
    els.setPacingDesc.textContent = t('setPacingDesc');
    els.paceNormalBtn.textContent = t('paceNormal');
    els.paceSafeBtn.textContent = t('paceSafe');
    els.paceConsBtn.textContent = t('paceCons');
    els.setCacheTitle.textContent = t('setCache');
    els.clearCacheBtn.title = t('tipClearCache');
    els.setBackupTitle.textContent = t('setSafeBackup');
    els.setBackupDesc.textContent = t('setSafeBackupDesc');
    els.exportSettingsBtn.title = t('tipExportSettings');
    els.importSettingsBtn.title = t('tipImportSettings');
    els.cacheCountText.textContent = t('cacheCounts', {
      media: cacheStats.commentCount || 0,
      caps: cacheStats.capabilitiesCount || 0,
    });

    // About & Updates
    els.aboutDesc.textContent = t('aboutDesc');
    els.specialThanksTitle.textContent = t('specialThanksTitle');
    els.openGithubBtn.title = t('tipGithub');
    els.openGithubBtn.setAttribute('aria-label', t('tipGithub'));
    els.openGithubLabel.textContent = t('btnGithub');
    els.openIssuesBtn.title = t('tipIssue');
    els.openIssuesBtn.setAttribute('aria-label', t('tipIssue'));
    els.openIssuesLabel.textContent = t('btnReportIssue');
    els.openLicenseBtn.title = t('tipLicense');
    els.openLicenseBtn.setAttribute('aria-label', t('tipLicense'));
    els.openLicenseLabel.textContent = t('btnLicense');
    els.updTitle.textContent = t('updTitle');
    els.checkUpdatesLabel.textContent = t('checkUpdates');
    els.downloadReleaseLabel.textContent = t('btnDownloadUpdate');
    els.openReleaseLabel.textContent = t('btnGithubRelease');
    els.dismissUpdateBtn.textContent = t('dismissUpdate');

    // Modals
    els.hint.textContent = t('secondaryHint');
    els.userLabel.textContent = t('username');
    els.passLabel.textContent = t('password');
    els.codeLabel.textContent = t('twoFactor');
    els.loginBtn.textContent = busy ? t('connecting') : t('login');
    els.tryAnotherWayBtn.textContent = t('tryAnotherWay');
    els.approvalHint.textContent = selectedTwoStepMethod ? methodHintText(selectedTwoStepMethod) : t('approvalNeeded');
    els.approvedBtn.textContent = t('approvedContinue');
    els.loginTabCredentials.textContent = t('loginTabCredentials');
    els.loginTabToken.textContent = t('loginTabToken');
    els.advancedLabel.textContent = t('advanced');
    els.lblBindProfile.textContent = t('lblBindProfile');
    els.lblLoginBindProfile.textContent = t('lblBindProfile');
    els.saveTokenBtn.textContent = t('saveToken');

    els.smartImportTitle.textContent = t('smartImportTitle');
    els.smartImportDesc.textContent = t('smartImportDesc');
    els.loadSampleBtn.textContent = t('btnLoadSample');
    els.cancelSmartImportBtn.textContent = t('cancel');
    els.parseImportBtn.textContent = t('btnParseFill');

    populateDevicePresets();
    if (methodPickerItems.length && !els.methodPicker.hidden) {
      renderMethodPicker(methodPickerItems, methodPickerFallback);
    } else {
      updateMethodNotice();
    }
    updateApprovalDelayNotice();
    renderLastMessage();
    renderStatus();
    renderUpdate(lastUpdate);
    renderDiagnostics();
    renderSpecialThanks();
  }

  function renderUpdate(info) {
    lastUpdate = info || lastUpdate;
    els.updateStatus.classList.remove('update-ok');
    if (!lastUpdate) {
      els.updateStatus.textContent = t('updIdle');
      els.updateBanner.hidden = true;
      return;
    }
    const show = Boolean(lastUpdate.showNotice || lastUpdate.updateAvailable);
    els.updateBanner.hidden = !show;
    if (show) {
      els.updateStatus.textContent = t('updateAvailable', { version: lastUpdate.latest });
      els.downloadReleaseBtn.hidden = !lastUpdate.downloadUrl;
    } else if (lastUpdate.ok) {
      els.updateStatus.textContent = t('upToDate', { version: lastUpdate.current || currentStatus.version || '5.0.0' });
      els.updateStatus.classList.add('update-ok');
    } else {
      els.updateStatus.textContent = t('updIdle');
    }
  }

  async function refreshUpdates(force) {
    els.updateStatus.classList.remove('update-ok');
    if (force) {
      els.checkUpdatesBtn.disabled = true;
      els.checkUpdatesLabel.textContent = t('checkingUpdates');
    }
    try {
      const info = await chrome.runtime.sendMessage({ type: 'CHECK_UPDATES', force: Boolean(force) });
      renderUpdate(info);
      if (force && (!info || !info.ok)) els.updateStatus.textContent = t('updateCheckFailed');
      return info;
    } finally {
      if (force) {
        els.checkUpdatesBtn.disabled = false;
        els.checkUpdatesLabel.textContent = t('checkUpdates');
      }
    }
  }

  async function refresh(successMessageKey) {
    const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    lang = (status && status.lang) || 'en';
    currentStatus = status || currentStatus;
    await loadProfiles();
    applyLang();
    if (successMessageKey) {
      showMessage(successMessageKey, 'ok');
      showToast(t(successMessageKey), 'success');
    }
  }

  // =========================================================================
  // Account & Polling Flows
  // =========================================================================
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
      scheduleNextPoll((outcome && outcome.retryAfterMs) || backoff, gen);
    }, delayMs);
  }

  async function checkApprovalOnce() {
    if (approvalInFlight) return { done: false, retryAfterMs: 0 };
    const gen = pollGen;
    approvalInFlight = true;
    try {
      const result = await chrome.runtime.sendMessage({ type: 'CHECK_APPROVAL', username: pendingUsername });
      if (gen !== pollGen) return { done: true, stale: true, retryAfterMs: 0 };
      if (result && result.ok) {
        const msgKey = result.isUpdate ? 'accountUpdated' : 'accountAdded';
        finishApprovalWait();
        loginPanelOpen = false;
        reauthTarget = null;
        els.username.value = '';
        els.password.value = '';
        await refresh(msgKey);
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
      if (result && result.retryable && (code === 'rate_limited' || code === 'timeout' || code === 'network_error')) {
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

  async function startAddFlow() {
    if (busy) return;
    clearMessage();
    finishApprovalWait();
    setBusy(true);
    try {
      await chrome.runtime.sendMessage({ type: 'START_ADD_ACCOUNT' });
      reauthTarget = null;
      pendingUsername = '';
      els.username.value = '';
      els.password.value = '';
      els.bearer.value = '';
      const initialProfile = profilesState.selectedId || 'default';
      els.bearerProfileSelect.value = initialProfile;
      els.loginProfileSelect.value = initialProfile;
      loginPanelOpen = true;
      setLoginTab('credentials');
      renderStatus();
      els.username.focus();
    } finally {
      setBusy(false);
    }
  }

  async function startReauthFlow(acct) {
    if (busy) return;
    clearMessage();
    finishApprovalWait();
    setBusy(true);
    try {
      const res = await chrome.runtime.sendMessage({ type: 'START_REAUTH_ACCOUNT', accountId: acct.id });
      if (!res || !res.ok) {
        showError(res, 'loginFailed');
        return;
      }
      reauthTarget = acct;
      pendingUsername = String(acct.username || '');
      els.username.value = pendingUsername;
      els.password.value = '';
      els.bearer.value = '';
      const targetProfile = acct.apiProfileId || 'default';
      els.bearerProfileSelect.value = targetProfile;
      els.loginProfileSelect.value = targetProfile;
      loginPanelOpen = true;
      setLoginTab(acct.authSource === 'bearer' ? 'token' : 'credentials');
      renderStatus();
      if (activeLoginTab === 'token') els.bearer.focus();
      else els.password.focus();
    } finally {
      setBusy(false);
    }
  }

  function closeLoginModal() {
    const accounts = Array.isArray(currentStatus.accounts) ? currentStatus.accounts : [];
    if (busy || !accounts.length) return;
    clearMessage();
    finishApprovalWait();
    loginPanelOpen = false;
    reauthTarget = null;
    els.username.value = '';
    els.password.value = '';
    els.bearer.value = '';
    renderStatus();
  }

  async function bindAccountProfile(accountId, apiProfileId) {
    const res = await chrome.runtime.sendMessage({
      type: 'SET_ACCOUNT_PROFILE',
      accountId,
      apiProfileId,
    });
    if (res && res.ok) {
      await refresh();
      showToast(t('toastProfileBound'), 'success');
    }
  }

  async function clearAccountBlock(accountId) {
    if (busy) return;
    clearMessage();
    setBusy(true);
    try {
      await chrome.runtime.sendMessage({ type: 'CLEAR_ACCOUNT_BLOCK', accountId });
      await refresh();
      showToast(t('toastBlockCleared'), 'success');
    } finally {
      setBusy(false);
    }
  }

  async function disconnectAccount(acct) {
    const features = currentStatus.features || {};
    const assigned =
      (features.viewer && features.viewer.accountId === acct.id) ||
      (features.poster && features.poster.accountId === acct.id);
    const confirmed = await IGCMConfirm.open({
      title: t('confirmDisconnectTitle'),
      message: t(assigned ? 'confirmDisconnectAccount' : 'confirmDisconnectUnassigned', {
        account: formatSelectHandle(acct),
      }),
      confirmText: t('btnDisconnect'),
      cancelText: t('cancel'),
      tone: 'danger',
    });
    if (!confirmed) return;
    setBusy(true);
    try {
      const result = await chrome.runtime.sendMessage({ type: 'DISCONNECT_ACCOUNT', accountId: acct.id });
      if (reauthTarget && reauthTarget.id === acct.id) {
        reauthTarget = null;
        loginPanelOpen = false;
      }
      finishApprovalWait();
      pendingUsername = '';
      await refresh();
      const revoked = Boolean(result && result.revoked);
      showMessage(revoked ? 'disconnected' : 'disconnectedUnconfirmed', 'warn');
      showToast(
        t(revoked ? 'toastAccountDisconnected' : 'toastAccountDisconnectedUnconfirmed'),
        revoked ? 'success' : 'warn'
      );
    } finally {
      setBusy(false);
    }
  }

  async function updateFeatureConfig(featureKey, patch) {
    if (busy) return;
    clearMessage();
    setBusy(true);
    try {
      const result = await chrome.runtime.sendMessage(Object.assign({ type: 'SET_FEATURE_CONFIG', feature: featureKey }, patch));
      if (!result || !result.ok) {
        showError(result, 'loginFailed');
        showToast(t('loginFailed'), 'error');
      } else {
        showToast(t('toastFeatureUpdated'), 'success');
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function savePreferences(patch) {
    const res = await chrome.runtime.sendMessage(Object.assign({ type: 'SET_PREFERENCES' }, patch));
    if (res && res.ok) {
      lang = res.lang || lang;
      currentStatus.lang = lang;
      currentStatus.theme = res.theme || currentStatus.theme;
      currentStatus.animationsEnabled = res.animationsEnabled !== false;
      currentStatus.requestDelayMs = res.requestDelayMs || currentStatus.requestDelayMs;
      applyLang();
      showToast(t('toastSettingsSaved'), 'success');
    }
  }

  // =========================================================================
  // Event Wiring
  // =========================================================================
  els.navTabs.forEach((tab) => {
    tab.addEventListener('click', () => setActivePage(tab.getAttribute('data-page')));
  });

  els.addAccountBtn.addEventListener('click', startAddFlow);
  els.cancelAddBtn.addEventListener('click', closeLoginModal);
  els.loginPanel.addEventListener('click', (e) => { if (e.target === els.loginPanel) closeLoginModal(); });

  els.loginTabCredentials.addEventListener('click', () => setLoginTab('credentials'));
  els.loginTabToken.addEventListener('click', () => { setLoginTab('token'); els.bearer.focus(); });

  els.masterToggle.addEventListener('change', async () => {
    if (busy) return;
    const enable = els.masterToggle.checked;
    setBusy(true);
    try {
      await chrome.runtime.sendMessage({ type: enable ? 'RESUME' : 'PAUSE' });
      await refresh();
      showToast(t(enable ? 'toastMasterResumed' : 'toastMasterPaused'), enable ? 'success' : 'info');
    } finally {
      setBusy(false);
    }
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
            const msgKey = result.isUpdate ? 'accountUpdated' : 'accountAdded';
            finishApprovalWait();
            loginPanelOpen = false;
            reauthTarget = null;
            els.username.value = '';
            els.password.value = '';
            await refresh(msgKey);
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
        apiProfileId: els.loginProfileSelect.value || 'default',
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
        const msgKey = result.isUpdate ? 'accountUpdated' : 'accountAdded';
        finishApprovalWait();
        loginPanelOpen = false;
        reauthTarget = null;
        els.username.value = '';
        await refresh(msgKey);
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
      if (waitingApproval && (!outcome || !outcome.done) && !lastMessageState) showMessage('approvalNeeded', '');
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
        if (code === 'no_pending_approval' || code === 'two_factor_expired') finishApprovalWait();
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
      const result = await chrome.runtime.sendMessage({
        type: 'SAVE_BEARER',
        bearer: els.bearer.value,
        targetAccountId: reauthTarget ? reauthTarget.id : '',
        apiProfileId: els.bearerProfileSelect.value || 'default',
      });
      els.bearer.value = '';
      if (result && result.ok) {
        const msgKey = result.isUpdate ? 'accountUpdated' : 'accountAdded';
        finishApprovalWait();
        loginPanelOpen = false;
        reauthTarget = null;
        await refresh(msgKey);
      } else {
        showError(result, 'tokenInvalid');
      }
    } finally {
      setBusy(false);
    }
  });

  // API Profiles Builder Events
  [
    els.uaAppVer, els.uaVerCode, els.uaAndroid, els.uaDpi, els.uaRes,
    els.uaManuf, els.uaModel, els.uaDevice, els.uaChipset, els.uaLocale,
  ].forEach((inp) => inp.addEventListener('input', updateUaPreview));

  els.devicePresetSelect.addEventListener('change', () => {
    const p = IGCMApiProfiles.DEVICE_PRESETS[els.devicePresetSelect.value];
    if (!p) return;
    els.uaAndroid.value = p.android_api_release;
    els.uaDpi.value = p.dpi;
    els.uaRes.value = p.resolution;
    els.uaManuf.value = p.manufacturer;
    els.uaModel.value = p.model;
    els.uaDevice.value = p.device;
    els.uaChipset.value = p.chipset;
    els.uaLocale.value = p.locale;
    updateUaPreview();
  });

  document.querySelectorAll('[data-eye]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inp = $(btn.getAttribute('data-eye'));
      if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  });

  els.hdrDelay.addEventListener('input', () => {
    const cleaned = sanitizeAsciiDigits(els.hdrDelay.value).slice(0, 4);
    if (els.hdrDelay.value !== cleaned) els.hdrDelay.value = cleaned;
  });
  els.hdrDelay.addEventListener('blur', () => {
    els.hdrDelay.value = String(IGCMApiProfiles.clampDelay(sanitizeAsciiDigits(els.hdrDelay.value), 350));
  });

  els.copyUaBtn.addEventListener('click', () => copyText(updateUaPreview()));

  els.saveProfileBtn.addEventListener('click', async () => {
    const profile = collectProfileFromForm();
    const res = await chrome.runtime.sendMessage({ type: 'SAVE_API_PROFILE', profile });
    if (res && res.ok) {
      profilesState.profiles = res.profiles;
      profilesState.order = res.order;
      profilesState.selectedId = res.profile.id;
      renderProfileChips();
      fillProfileForm(res.profile);
      populateProfileSelectors();
      await refresh();
      showToast(t('toastProfileSaved'), 'success');
    }
  });

  els.newProfileBtn.addEventListener('click', async () => {
    const fresh = IGCMApiProfiles.normalizeProfile({ name: 'New Profile' }, '');
    const res = await chrome.runtime.sendMessage({ type: 'SAVE_API_PROFILE', profile: fresh });
    if (res && res.ok) {
      profilesState.profiles = res.profiles;
      profilesState.order = res.order;
      profilesState.selectedId = res.profile.id;
      renderProfileChips();
      fillProfileForm(res.profile);
      populateProfileSelectors();
      els.profNameInput.focus();
      showToast(t('toastProfileCreated'), 'success');
    }
  });

  els.dupProfileBtn.addEventListener('click', async () => {
    const res = await chrome.runtime.sendMessage({ type: 'DUPLICATE_API_PROFILE', profileId: profilesState.selectedId });
    if (res && res.ok) {
      profilesState.profiles = res.profiles;
      profilesState.order = res.order;
      profilesState.selectedId = res.profile.id;
      renderProfileChips();
      fillProfileForm(res.profile);
      populateProfileSelectors();
      showToast(t('toastProfileDuplicated'), 'success');
    }
  });

  els.exportSafeBtn.addEventListener('click', async () => {
    const safe = IGCMApiProfiles.exportSafeTemplate(collectProfileFromForm());
    const saved = await saveJsonFile('instawebmedia-profile-template.json', safe);
    if (saved.cancelled) return;
    if (saved.ok) showToast(t('toastExportedSafe'), 'success');
    else showToast(t('toastExportFailed'), 'error');
  });

  els.resetDefaultProfileBtn.addEventListener('click', async () => {
    const res = await chrome.runtime.sendMessage({ type: 'RESET_DEFAULT_PROFILE' });
    if (res && res.ok) {
      profilesState.profiles = res.profiles;
      profilesState.order = res.order;
      fillProfileForm(res.profile);
      showToast(t('toastProfileReset'), 'info');
    }
  });

  els.delProfileBtn.addEventListener('click', async () => {
    const id = profilesState.selectedId;
    if (!id || id === 'default') return;
    const prof = profilesState.profiles[id];
    const confirmed = await IGCMConfirm.open({
      title: t('confirmDeleteProfileTitle'),
      message: t('confirmDeleteProfile', { name: (prof && prof.name) || id }),
      confirmText: t('btnDelete'),
      cancelText: t('cancel'),
      tone: 'danger',
    });
    if (!confirmed) return;
    const res = await chrome.runtime.sendMessage({ type: 'DELETE_API_PROFILE', profileId: id });
    if (res && res.ok) {
      profilesState.profiles = res.profiles;
      profilesState.order = res.order;
      profilesState.selectedId = 'default';
      renderProfileChips();
      fillProfileForm(profilesState.profiles.default);
      populateProfileSelectors();
      await refresh();
      showToast(t('toastProfileDeleted'), 'success');
    }
  });

  // Smart Import Modal
  function setSmartImportOpen(open) {
    els.smartImportOverlay.hidden = !open;
    if (open) {
      els.smartImportStatus.hidden = true;
      els.smartImportStatus.textContent = '';
      els.smartImportInput.focus();
    }
  }

  els.openSmartImportBtn.addEventListener('click', () => setSmartImportOpen(true));
  els.closeSmartImportBtn.addEventListener('click', () => setSmartImportOpen(false));
  els.cancelSmartImportBtn.addEventListener('click', () => setSmartImportOpen(false));
  els.smartImportOverlay.addEventListener('click', (e) => {
    if (e.target === els.smartImportOverlay) setSmartImportOpen(false);
  });

  els.loadSampleBtn.addEventListener('click', () => {
    els.smartImportInput.value =
      'User-Agent: Instagram 460.0.0.41.89 Android (35/15; 480dpi; 1440x3120; Samsung; SM-S928B; e3q; qcom; en_US; 1150023110)\n' +
      'X-IG-App-ID: 567067343352427\n' +
      'X-IG-Connection-Type: WIFI\n' +
      'Accept-Language: en-US';
  });

  els.parseImportBtn.addEventListener('click', () => {
    const parsed = IGCMApiProfiles.parseSmartImport(els.smartImportInput.value);
    if (!parsed.ok) {
      els.smartImportStatus.hidden = false;
      els.smartImportStatus.className = 'quiet-hint warn';
      els.smartImportStatus.textContent = t('importNothingParsed');
      return;
    }
    if (parsed.uaParts) {
      if (parsed.uaParts.app_version) els.uaAppVer.value = parsed.uaParts.app_version;
      if (parsed.uaParts.version_code) els.uaVerCode.value = parsed.uaParts.version_code;
      if (parsed.uaParts.android_api_release) els.uaAndroid.value = parsed.uaParts.android_api_release;
      if (parsed.uaParts.dpi) els.uaDpi.value = parsed.uaParts.dpi;
      if (parsed.uaParts.resolution) els.uaRes.value = parsed.uaParts.resolution;
      if (parsed.uaParts.manufacturer) els.uaManuf.value = parsed.uaParts.manufacturer;
      if (parsed.uaParts.model) els.uaModel.value = parsed.uaParts.model;
      if (parsed.uaParts.device) els.uaDevice.value = parsed.uaParts.device;
      if (parsed.uaParts.chipset) els.uaChipset.value = parsed.uaParts.chipset;
      if (parsed.uaParts.locale) els.uaLocale.value = parsed.uaParts.locale;
      updateUaPreview();
    }
    if (parsed.headers.x_ig_app_id) els.hdrAppId.value = parsed.headers.x_ig_app_id;
    if (parsed.headers.bloks_version_id) els.hdrBloks.value = parsed.headers.bloks_version_id;
    if (parsed.headers.connection_type) els.hdrConn.value = parsed.headers.connection_type;
    if (parsed.headers.accept_language) els.hdrLang.value = parsed.headers.accept_language;
    if (parsed.headers.mid) els.hdrMid.value = parsed.headers.mid;
    if (parsed.headers.rur) els.hdrRur.value = parsed.headers.rur;
    if (parsed.headers.www_claim) els.hdrClaim.value = parsed.headers.www_claim;
    if (parsed.ids.android_id) els.hdrAndroidId.value = parsed.ids.android_id;
    if (parsed.ids.device_id) els.hdrDeviceId.value = parsed.ids.device_id;
    if (parsed.ids.family_device_id) els.hdrFamilyId.value = parsed.ids.family_device_id;
    if (parsed.requestDelayMs) els.hdrDelay.value = String(parsed.requestDelayMs);
    if (parsed.name && profilesState.selectedId !== 'default') {
      els.profNameInput.value = parsed.name;
    }

    if (parsed.detectedBearer) {
      els.smartImportStatus.hidden = false;
      els.smartImportStatus.className = 'quiet-hint warn';
      els.smartImportStatus.textContent = t('bearerDetectedNotice');
      showToast(t('bearerDetectedNotice'), 'warn');
    } else {
      setSmartImportOpen(false);
      showToast(t('toastParsed'), 'success');
    }
  });

  // Diagnostics
  els.copyDiagBtn.addEventListener('click', () => {
    const report = IGCMApiProfiles.formatSanitizedDiagnostics(diagnosticsList, {
      version: currentStatus.version || '5.0.0',
      accountCount: (currentStatus.accounts || []).length,
      profileCount: profilesState.order.length,
    });
    copyText(JSON.stringify(report, null, 2));
  });

  els.clearDiagBtn.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'CLEAR_DIAGNOSTICS' });
    diagnosticsList = [];
    renderDiagnostics();
    showToast(t('toastDiagCleared'), 'info');
  });

  // Saved Media Events
  document.querySelectorAll('#savedFilterSeg .seg-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      savedMediaState.filter = btn.getAttribute('data-saved-filter') || 'all';
      renderSavedMedia();
    });
  });

  els.savedSearchInput.addEventListener('input', () => {
    savedMediaState.query = els.savedSearchInput.value;
    renderSavedMedia();
  });

  els.savedSearchInput.addEventListener('search', () => {
    savedMediaState.query = els.savedSearchInput.value;
    renderSavedMedia();
  });

  els.clearSavedBtn.addEventListener('click', async () => {
    if (els.clearSavedBtn.disabled) return;
    const scope = savedMediaState.filter;
    const msgKey =
      scope === 'image' ? 'savedClearImagesMsg' : scope === 'gif' ? 'savedClearGifsMsg' : 'savedClearAllMsg';
    const confirmed = await IGCMConfirm.open({
      title: t('savedClearTitle'),
      message: t(msgKey),
      confirmText: t('savedClearAll'),
      cancelText: t('cancel'),
      tone: 'danger',
    });
    if (!confirmed) return;
    const res = await chrome.runtime.sendMessage({ type: 'FAVORITES_CLEAR', scope });
    if (res && res.ok) {
      if (scope === 'all' || scope === 'image') savedMediaState.images = [];
      if (scope === 'all' || scope === 'gif') savedMediaState.gifs = [];
      renderSavedMedia();
      showToast(t('savedClearedToast'), 'success');
    }
  });

  window.addEventListener('beforeunload', revokeSavedObjectUrls);

  // Settings Events
  document.querySelectorAll('#langSeg .seg-opt').forEach((b) => {
    b.addEventListener('click', () => savePreferences({ lang: b.getAttribute('data-lang') }));
  });
  document.querySelectorAll('#themeSeg .seg-opt').forEach((b) => {
    b.addEventListener('click', () => savePreferences({ theme: b.getAttribute('data-theme') }));
  });
  els.motionToggle.addEventListener('change', () => {
    savePreferences({ animationsEnabled: els.motionToggle.checked });
  });
  document.querySelectorAll('#pacingSeg .seg-opt').forEach((b) => {
    b.addEventListener('click', () => savePreferences({ requestDelayMs: Number(b.getAttribute('data-pacing')) }));
  });
  els.clearCacheBtn.addEventListener('click', async () => {
    const res = await chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' });
    if (res && res.ok) {
      cacheStats = res;
      els.cacheCountText.textContent = t('cacheCounts', { media: 0, caps: 0 });
      showToast(t('toastCacheCleared'), 'success');
    }
  });

  els.exportSettingsBtn.addEventListener('click', async () => {
    const res = await chrome.runtime.sendMessage({ type: 'EXPORT_SAFE_SETTINGS' });
    if (res && res.ok && res.data) {
      const saved = await saveJsonFile('instawebmedia-settings-safe.json', res.data);
      if (saved.cancelled) return;
      if (saved.ok) showToast(t('settingsExported'), 'success');
      else showToast(t('toastExportFailed'), 'error');
    }
  });
  els.importSettingsBtn.addEventListener('click', () => els.importSettingsInput.click());
  els.importSettingsInput.addEventListener('change', async () => {
    const file = els.importSettingsInput.files && els.importSettingsInput.files[0];
    els.importSettingsInput.value = '';
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      const res = await chrome.runtime.sendMessage({ type: 'IMPORT_SAFE_SETTINGS', data: json });
      if (res && res.ok) {
        await refresh();
        showToast(t('settingsImported', { count: res.importedProfiles || 0 }), 'success');
      } else {
        showToast(t('settingsImportFailed'), 'error');
      }
    } catch {
      showToast(t('settingsImportFailed'), 'error');
    }
  });

  // About & Simple Update Card
  els.openGithubBtn.addEventListener('click', () => chrome.tabs.create({ url: REPO_URL }));
  els.openIssuesBtn.addEventListener('click', () => chrome.tabs.create({ url: REPO_URL + '/issues' }));
  els.openLicenseBtn.addEventListener('click', () => chrome.tabs.create({ url: REPO_URL + '/blob/main/LICENSE' }));

  els.checkUpdatesBtn.addEventListener('click', () => {
    refreshUpdates(true).catch(() => {
      els.updateStatus.textContent = t('updateCheckFailed');
    });
  });

  els.downloadReleaseBtn.addEventListener('click', () => {
    if (lastUpdate && lastUpdate.downloadUrl) {
      chrome.runtime.sendMessage({ type: 'OPEN_RELEASE', url: lastUpdate.downloadUrl });
    }
  });
  els.openReleaseBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'OPEN_RELEASE', url: (lastUpdate && lastUpdate.releaseUrl) || RELEASES_URL });
  });
  els.dismissUpdateBtn.addEventListener('click', async () => {
    if (lastUpdate && lastUpdate.latest) {
      await chrome.runtime.sendMessage({ type: 'SKIP_UPDATE', version: lastUpdate.latest });
    }
    els.updateBanner.hidden = true;
    if (lastUpdate) lastUpdate.showNotice = false;
    showToast(t('toastUpdateDismissed'), 'info');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (window.IGCMConfirm && typeof window.IGCMConfirm.isOpen === 'function' && window.IGCMConfirm.isOpen()) return;
      if (!els.smartImportOverlay.hidden) setSmartImportOpen(false);
      else if (!els.loginPanel.hidden) closeLoginModal();
    }
  });

  refresh()
    .then(() => Promise.all([refreshUpdates(false), loadDiagnostics(), loadCacheStats()]))
    .catch(() => {});
})();
