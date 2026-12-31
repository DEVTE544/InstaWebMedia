(function (root) {
  'use strict';

  const CONFIG = root.IGCM_CONFIG;
  const SCHEMA_VERSION = CONFIG.SESSION_SCHEMA_VERSION || 2;
  const FEATURE_KEYS = [
    (CONFIG.FEATURES && CONFIG.FEATURES.VIEWER) || 'viewer',
    (CONFIG.FEATURES && CONFIG.FEATURES.POSTER) || 'poster',
  ];

  // In-memory read-modify-write mutexes so concurrent per-account queues and UI actions
  // never clobber updates across shared storage keys or resurrect disconnected accounts.
  let sessionLockTail = Promise.resolve();
  let runtimeLockTail = Promise.resolve();
  let settingsLockTail = Promise.resolve();
  let profilesLockTail = Promise.resolve();
  let migrationPromise = null;

  function runSerial(getTail, setTail, fn) {
    const prev = getTail();
    const next = prev.then(fn, fn);
    setTail(
      next.then(
        () => undefined,
        () => undefined
      )
    );
    return next;
  }

  function withSessionLock(fn) {
    return runSerial(
      () => sessionLockTail,
      (p) => {
        sessionLockTail = p;
      },
      fn
    );
  }

  function withRuntimeLock(fn) {
    return runSerial(
      () => runtimeLockTail,
      (p) => {
        runtimeLockTail = p;
      },
      fn
    );
  }

  function withSettingsLock(fn) {
    return runSerial(
      () => settingsLockTail,
      (p) => {
        settingsLockTail = p;
      },
      fn
    );
  }

  function withProfilesLock(fn) {
    return runSerial(
      () => profilesLockTail,
      (p) => {
        profilesLockTail = p;
      },
      fn
    );
  }

  function uuid() {
    return crypto.randomUUID();
  }

  function accountId() {
    return 'acct_' + uuid();
  }

  function androidDeviceId() {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    let hex = '';
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
    return 'android-' + hex;
  }

  function createDeviceProfile() {
    return {
      uuid: uuid(),
      phone_id: uuid(),
      client_session_id: uuid(),
      advertising_id: uuid(),
      android_device_id: androidDeviceId(),
      user_agent: CONFIG.USER_AGENT,
      app_id: CONFIG.ANDROID_IG_APP_ID,
      bloks_versioning_id: CONFIG.BLOKS_VERSION_ID,
      mid: '',
      created_at: Date.now(),
    };
  }

  function normalizeDeviceIdentity(device) {
    const target = device && typeof device === 'object' ? device : createDeviceProfile();
    let changed = false;
    if (target.user_agent !== CONFIG.USER_AGENT) {
      target.user_agent = CONFIG.USER_AGENT;
      changed = true;
    }
    if (target.bloks_versioning_id !== CONFIG.BLOKS_VERSION_ID) {
      target.bloks_versioning_id = CONFIG.BLOKS_VERSION_ID;
      changed = true;
    }
    if (target.app_id !== CONFIG.ANDROID_IG_APP_ID) {
      target.app_id = CONFIG.ANDROID_IG_APP_ID;
      changed = true;
    }
    return { device: target, changed };
  }

  function createEmptyHealth() {
    return {
      status: 'ok',
      blockedReason: '',
      lastErrorAt: 0,
      lastSuccessAt: 0,
    };
  }

  function createAccountRuntime() {
    return {
      rateLimitUntil: 0,
      consecutiveFailures: 0,
      blockedReason: '',
      lastRequestAt: 0,
      profilePicUrl: '',
    };
  }

  function createPendingRuntime() {
    return {
      rateLimitUntil: 0,
      consecutiveFailures: 0,
      blockedReason: '',
      lastRequestAt: 0,
      twoStepContext: '',
      twoStepChallenge: '',
      targetAccountId: '',
    };
  }

  function createEmptyRuntime() {
    return {
      accounts: {},
      pending: createPendingRuntime(),
      commentCache: {},
      mediaOwnerCache: {},
      mediaCapabilities: {},
      diagnostics: [],
    };
  }

  function createEmptyStore() {
    return {
      schemaVersion: SCHEMA_VERSION,
      accounts: {},
      accountOrder: [],
      pending: null,
    };
  }

  function defaultFeatures(viewerAccountId) {
    return {
      viewer: {
        enabled: true,
        accountId: viewerAccountId || '',
      },
      poster: {
        enabled: false,
        accountId: '',
      },
    };
  }

  function normalizeSettings(raw, validAccountIds) {
    const base = Object.assign(
      {
        lang: 'en',
        theme: 'dark',
        animationsEnabled: true,
        requestDelayMs: CONFIG.REQUEST_DELAY_MS || 350,
        onboarded: false,
        lastUpdateCheck: 0,
        skippedVersion: '',
        lastUpdateResult: null,
        paused: false,
      },
      raw && typeof raw === 'object' ? raw : {}
    );
    const rawFeatures = raw && raw.features && typeof raw.features === 'object' ? raw.features : {};
    const features = {};
    for (const key of FEATURE_KEYS) {
      const defEnabled = key === 'viewer';
      const entry = rawFeatures[key] && typeof rawFeatures[key] === 'object' ? rawFeatures[key] : {};
      let assigned = typeof entry.accountId === 'string' ? entry.accountId : '';
      if (validAccountIds && assigned && !validAccountIds.has(assigned)) assigned = '';
      features[key] = {
        enabled: typeof entry.enabled === 'boolean' ? entry.enabled : defEnabled,
        accountId: assigned,
      };
    }
    base.features = features;
    base.paused = Boolean(base.paused);
    base.lang = base.lang === 'ar' ? 'ar' : 'en';
    base.theme = base.theme === 'light' || base.theme === 'auto' ? base.theme : 'dark';
    base.animationsEnabled = base.animationsEnabled !== false;
    const Profiles = root.IGCMApiProfiles;
    const delayVal = Number(base.requestDelayMs);
    base.requestDelayMs =
      Profiles && Profiles.clampDelay
        ? Profiles.clampDelay(delayVal, CONFIG.REQUEST_DELAY_MS || 350)
        : Number.isFinite(delayVal) && delayVal >= 150 && delayVal <= 5000
          ? Math.round(delayVal)
          : CONFIG.REQUEST_DELAY_MS || 350;
    return base;
  }

  async function loadLocal(key, fallback) {
    const data = await chrome.storage.local.get(key);
    return data[key] == null ? fallback : data[key];
  }

  async function saveLocal(key, value) {
    await chrome.storage.local.set({ [key]: value });
  }

  function normalizeStoreShape(raw) {
    if (!raw || typeof raw !== 'object' || raw.schemaVersion !== SCHEMA_VERSION) {
      return { store: createEmptyStore(), changed: true };
    }
    let changed = false;
    const accounts = raw.accounts && typeof raw.accounts === 'object' ? raw.accounts : {};
    const rawOrder = Array.isArray(raw.accountOrder) ? raw.accountOrder : [];
    const seen = new Set();
    const order = [];
    for (const id of rawOrder) {
      if (typeof id === 'string' && accounts[id] && !seen.has(id)) {
        seen.add(id);
        order.push(id);
      } else {
        changed = true;
      }
    }
    for (const id of Object.keys(accounts)) {
      if (!seen.has(id)) {
        order.push(id);
        changed = true;
      }
    }
    for (const id of order) {
      const entry = accounts[id];
      if (!entry || typeof entry !== 'object') continue;
      const norm = normalizeDeviceIdentity(entry.device);
      if (norm.changed) {
        entry.device = norm.device;
        changed = true;
      }
      if (!entry.health || typeof entry.health !== 'object') {
        entry.health = createEmptyHealth();
        changed = true;
      }
      if (typeof entry.apiProfileId !== 'string' || !entry.apiProfileId.trim()) {
        entry.apiProfileId = 'default';
        changed = true;
      }
      if (entry.authSource !== 'credentials' && entry.authSource !== 'bearer') {
        entry.authSource = '';
      }
    }
    let pending = raw.pending && typeof raw.pending === 'object' ? raw.pending : null;
    if (pending) {
      const normPending = normalizeDeviceIdentity(pending.device);
      if (normPending.changed) {
        pending.device = normPending.device;
        changed = true;
      }
      if (typeof pending.apiProfileId !== 'string' || !pending.apiProfileId.trim()) {
        pending.apiProfileId = 'default';
        changed = true;
      }
    }
    return {
      store: {
        schemaVersion: SCHEMA_VERSION,
        accounts,
        accountOrder: order,
        pending,
      },
      changed,
    };
  }

  function normalizeRuntimeShape(raw) {
    if (!raw || typeof raw !== 'object') return createEmptyRuntime();
    const accounts = raw.accounts && typeof raw.accounts === 'object' ? raw.accounts : {};
    const pending = Object.assign(createPendingRuntime(), raw.pending && typeof raw.pending === 'object' ? raw.pending : {});
    const commentCache = raw.commentCache && typeof raw.commentCache === 'object' ? raw.commentCache : {};
    const mediaOwnerCache =
      raw.mediaOwnerCache && typeof raw.mediaOwnerCache === 'object' ? raw.mediaOwnerCache : {};
    const mediaCapabilities =
      raw.mediaCapabilities && typeof raw.mediaCapabilities === 'object' ? raw.mediaCapabilities : {};
    const diagnostics = Array.isArray(raw.diagnostics) ? raw.diagnostics.slice(-(CONFIG.MAX_DIAGNOSTICS_ENTRIES || 60)) : [];
    return { accounts, pending, commentCache, mediaOwnerCache, mediaCapabilities, diagnostics };
  }

  function clampRuntimeCaches(runtime) {
    const cache = runtime.commentCache || {};
    const keys = Object.keys(cache);
    if (keys.length > CONFIG.MAX_CACHE_SIZE) {
      for (const key of keys.slice(0, keys.length - CONFIG.MAX_CACHE_SIZE)) delete cache[key];
    }
    runtime.commentCache = cache;

    const maxOwners = CONFIG.MAX_MEDIA_OWNER_CACHE || 500;
    const ownerCache = runtime.mediaOwnerCache || {};
    const ownerKeys = Object.keys(ownerCache);
    if (ownerKeys.length > maxOwners) {
      for (const key of ownerKeys.slice(0, ownerKeys.length - maxOwners)) delete ownerCache[key];
    }
    runtime.mediaOwnerCache = ownerCache;

    const maxCaps = CONFIG.MAX_MEDIA_CAPABILITIES_CACHE || 500;
    const capTtl = CONFIG.MEDIA_CAPABILITIES_TTL_MS || 30 * 60 * 1000;
    const now = Date.now();
    const capCache = runtime.mediaCapabilities || {};
    for (const [id, entry] of Object.entries(capCache)) {
      if (!entry || typeof entry !== 'object') {
        delete capCache[id];
        continue;
      }
      const updatedAt = Number(entry.updatedAt) || 0;
      if (updatedAt && now - updatedAt > capTtl) {
        delete capCache[id];
        continue;
      }
      if (entry.byAccount && typeof entry.byAccount === 'object') {
        for (const [acctId, acctEntry] of Object.entries(entry.byAccount)) {
          const acctAt = acctEntry ? Number(acctEntry.updatedAt) || updatedAt : 0;
          if (!acctEntry || typeof acctEntry !== 'object' || (acctAt && now - acctAt > capTtl)) {
            delete entry.byAccount[acctId];
          }
        }
      }
    }
    const capKeys = Object.keys(capCache);
    if (capKeys.length > maxCaps) {
      for (const key of capKeys.slice(0, capKeys.length - maxCaps)) delete capCache[key];
    }
    runtime.mediaCapabilities = capCache;
    return runtime;
  }

  function applyMediaCapabilitiesPatch(runtime, mediaId, patch, accountId) {
    const cleanId = String(mediaId || '').trim();
    if (!/^\d{10,25}$/.test(cleanId) || !patch || typeof patch !== 'object') return null;
    if (!runtime.mediaCapabilities || typeof runtime.mediaCapabilities !== 'object') {
      runtime.mediaCapabilities = {};
    }
    const now = Date.now();
    const existing =
      runtime.mediaCapabilities[cleanId] && typeof runtime.mediaCapabilities[cleanId] === 'object'
        ? runtime.mediaCapabilities[cleanId]
        : {};
    const entry = {
      commentsDisabled: Boolean(existing.commentsDisabled),
      gifDisabled: Boolean(existing.gifDisabled),
      photoDisabled: Boolean(existing.photoDisabled),
      checked: Boolean(existing.checked),
      reason: typeof existing.reason === 'string' ? existing.reason : '',
      byAccount:
        existing.byAccount && typeof existing.byAccount === 'object'
          ? existing.byAccount
          : {},
      updatedAt: Number(existing.updatedAt) || now,
    };

    let changed = false;
    if (typeof patch.commentsDisabled === 'boolean') {
      entry.commentsDisabled = patch.commentsDisabled;
      changed = true;
    }
    if (typeof patch.gifDisabled === 'boolean') {
      entry.gifDisabled = patch.gifDisabled;
      changed = true;
    }
    if (typeof patch.photoDisabled === 'boolean') {
      entry.photoDisabled = patch.photoDisabled;
      changed = true;
    }
    if (patch.checked === true) {
      entry.checked = true;
      changed = true;
    }
    if (typeof patch.reason === 'string' && patch.reason) {
      entry.reason = patch.reason;
      changed = true;
    }

    const cleanAccountId = typeof accountId === 'string' ? accountId.trim() : '';
    const hasAcctField =
      typeof patch.commentingDisabledForViewer === 'boolean' ||
      typeof patch.accountGifDisabled === 'boolean' ||
      typeof patch.accountPhotoDisabled === 'boolean' ||
      patch.accountChecked === true;
    if (cleanAccountId && hasAcctField) {
      const prevAcct =
        entry.byAccount[cleanAccountId] && typeof entry.byAccount[cleanAccountId] === 'object'
          ? entry.byAccount[cleanAccountId]
          : {};
      const nextAcct = {
        commentingDisabledForViewer: Boolean(prevAcct.commentingDisabledForViewer),
        gifDisabled: Boolean(prevAcct.gifDisabled),
        photoDisabled: Boolean(prevAcct.photoDisabled),
        checked: Boolean(prevAcct.checked),
        reason: typeof prevAcct.reason === 'string' ? prevAcct.reason : '',
        updatedAt: now,
      };
      if (typeof patch.commentingDisabledForViewer === 'boolean') {
        nextAcct.commentingDisabledForViewer = patch.commentingDisabledForViewer;
      }
      if (typeof patch.accountGifDisabled === 'boolean') {
        nextAcct.gifDisabled = patch.accountGifDisabled;
      }
      if (typeof patch.accountPhotoDisabled === 'boolean') {
        nextAcct.photoDisabled = patch.accountPhotoDisabled;
      }
      if (patch.accountChecked === true) {
        nextAcct.checked = true;
      }
      if (typeof patch.reason === 'string' && patch.reason && patch.commentingDisabledForViewer) {
        nextAcct.reason = patch.reason;
      }
      entry.byAccount[cleanAccountId] = nextAcct;
      changed = true;
    }

    if (changed) {
      entry.updatedAt = now;
      runtime.mediaCapabilities[cleanId] = entry;
    }
    return resolveMediaCapabilitiesForAccount(entry, cleanAccountId, now);
  }

  function resolveMediaCapabilitiesForAccount(entry, accountId, now) {
    if (!entry || typeof entry !== 'object') return null;
    const capTtl = CONFIG.MEDIA_CAPABILITIES_TTL_MS || 30 * 60 * 1000;
    const ts = typeof now === 'number' ? now : Date.now();
    const updatedAt = Number(entry.updatedAt) || 0;
    if (updatedAt && ts - updatedAt > capTtl) return null;

    const cleanAccountId = typeof accountId === 'string' ? accountId.trim() : '';
    const rawAcct =
      cleanAccountId && entry.byAccount && typeof entry.byAccount[cleanAccountId] === 'object'
        ? entry.byAccount[cleanAccountId]
        : null;
    const acctAt = rawAcct ? Number(rawAcct.updatedAt) || updatedAt : 0;
    const acct = rawAcct && (!acctAt || ts - acctAt <= capTtl) ? rawAcct : null;

    const commentsDisabled = Boolean(entry.commentsDisabled || (acct && acct.commentingDisabledForViewer));
    const gifDisabled = Boolean(entry.gifDisabled || (acct && acct.gifDisabled));
    const photoDisabled = Boolean(entry.photoDisabled || (acct && acct.photoDisabled));
    const checked = Boolean(acct && acct.checked);
    let reason = '';
    if (entry.commentsDisabled) reason = entry.reason || 'comments_disabled';
    else if (acct && acct.commentingDisabledForViewer) reason = acct.reason || 'comments_disabled';
    else if (entry.gifDisabled) reason = 'gif_disabled';
    else if (entry.photoDisabled) reason = 'photo_disabled';
    else if (acct && acct.gifDisabled) reason = 'gif_disabled';
    else if (acct && acct.photoDisabled) reason = 'photo_disabled';
    return {
      commentsDisabled,
      gifDisabled,
      photoDisabled,
      checked,
      reason,
      updatedAt,
    };
  }

  async function mergeMediaCapabilities(mediaId, patch, accountId) {
    await migrateIfNeeded();
    return updateRuntime((runtime) => applyMediaCapabilitiesPatch(runtime, mediaId, patch, accountId));
  }

  async function getMediaCapabilities(mediaId, accountId) {
    const cleanId = String(mediaId || '').trim();
    if (!/^\d{10,25}$/.test(cleanId)) return null;
    const runtime = await loadRuntime();
    const entry = runtime.mediaCapabilities && runtime.mediaCapabilities[cleanId];
    return resolveMediaCapabilitiesForAccount(entry, accountId, Date.now());
  }

  async function setAccountProfilePic(targetAccountId, url) {
    if (!targetAccountId || targetAccountId === '__pending__' || typeof url !== 'string' || !url) return false;
    const validator = root.IGCMMedia && root.IGCMMedia.isValidProfilePicUrl;
    if (typeof validator === 'function' && !validator(url)) return false;
    await migrateIfNeeded();
    const now = Date.now();
    await updateStore((store) => {
      const entry = store.accounts[targetAccountId];
      if (!entry) return false;
      entry.profilePicUrl = url;
      entry.profilePicUpdatedAt = now;
      return true;
    });
    await updateRuntime((runtime) => {
      const acct = runtime.accounts[targetAccountId] || createAccountRuntime();
      acct.profilePicUrl = url;
      runtime.accounts[targetAccountId] = acct;
    });
    return true;
  }

  async function backfillAccountUsername(targetAccountId, username) {
    if (!targetAccountId || targetAccountId === '__pending__') return false;
    const cleanUser = String(username || '').replace(/^@/, '').trim();
    if (!cleanUser || !/^[A-Za-z0-9._]{1,30}$/.test(cleanUser)) return false;
    await migrateIfNeeded();
    return updateStore((store) => {
      const entry = store.accounts[targetAccountId];
      if (!entry || (typeof entry.username === 'string' && entry.username.trim())) {
        return false;
      }
      entry.username = cleanUser;
      entry.updatedAt = Date.now();
      return true;
    });
  }

  async function runMigration() {
    return withSessionLock(() =>
      withSettingsLock(() =>
        withRuntimeLock(async () => {
          const localData = await chrome.storage.local.get([
            CONFIG.STORAGE_LOCAL_SESSION,
            CONFIG.STORAGE_LOCAL_SETTINGS,
          ]);
          const stored = localData[CONFIG.STORAGE_LOCAL_SESSION] || null;
          const rawSettings = localData[CONFIG.STORAGE_LOCAL_SETTINGS] || null;
          const sessionData = await chrome.storage.session.get(CONFIG.STORAGE_SESSION_RUNTIME);
          const rawRuntime = sessionData[CONFIG.STORAGE_SESSION_RUNTIME] || null;

          // Already on v2 schema: normalize device UAs and ensure settings/runtime shape.
          if (stored && stored.schemaVersion === SCHEMA_VERSION) {
            const { store, changed } = normalizeStoreShape(stored);
            const validIds = new Set(store.accountOrder);
            const nextSettings = normalizeSettings(rawSettings, validIds);
            const writes = {};
            if (changed) writes[CONFIG.STORAGE_LOCAL_SESSION] = store;
            if (
              !rawSettings ||
              !rawSettings.features ||
              JSON.stringify(rawSettings.features) !== JSON.stringify(nextSettings.features)
            ) {
              writes[CONFIG.STORAGE_LOCAL_SETTINGS] = nextSettings;
            }
            if (Object.keys(writes).length) await chrome.storage.local.set(writes);
            return store;
          }

          // Fresh install: no prior session data.
          if (!stored || (!stored.device && !stored.auth)) {
            const freshStore = createEmptyStore();
            const freshSettings = normalizeSettings(
              Object.assign({}, rawSettings || {}, { features: defaultFeatures('') }),
              new Set()
            );
            await chrome.storage.local.set({
              [CONFIG.STORAGE_LOCAL_SESSION]: freshStore,
              [CONFIG.STORAGE_LOCAL_SETTINGS]: freshSettings,
            });
            if (!rawRuntime) {
              await chrome.storage.session.set({ [CONFIG.STORAGE_SESSION_RUNTIME]: createEmptyRuntime() });
            }
            return freshStore;
          }

          // Legacy v4.2.0 single-account format migration.
          const normDevice = normalizeDeviceIdentity(stored.device);
          const meta = stored.auth && stored.auth.bearer ? parseBearerMeta(stored.auth.bearer) : null;
          const hasValidAuth = Boolean(meta && meta.validFormat);
          const now = Date.now();
          let migratedStore;
          let migratedAccountId = '';

          if (hasValidAuth) {
            migratedAccountId = accountId();
            const legacyBlocked = (rawRuntime && rawRuntime.blockedReason) || '';
            migratedStore = {
              schemaVersion: SCHEMA_VERSION,
              accounts: {
                [migratedAccountId]: {
                  id: migratedAccountId,
                  dsUserId: meta.dsUserId,
                  username: typeof stored.username === 'string' ? stored.username : '',
                  auth: {
                    bearer: stored.auth.bearer,
                    dsUserId: meta.dsUserId,
                    sessionClientType: meta.sessionClientType,
                    rur: typeof stored.auth.rur === 'string' ? stored.auth.rur : '',
                    wwwClaim: typeof stored.auth.wwwClaim === 'string' ? stored.auth.wwwClaim : '',
                  },
                  device: normDevice.device,
                  health: {
                    status: legacyBlocked === 'token_expired' ? 'expired' : legacyBlocked === 'rate_limited' ? 'rate_limited' : 'ok',
                    blockedReason: legacyBlocked,
                    lastErrorAt: 0,
                    lastSuccessAt: 0,
                  },
                  addedAt: normDevice.device.created_at || now,
                  updatedAt: now,
                },
              },
              accountOrder: [migratedAccountId],
              pending: null,
            };
          } else {
            migratedStore = {
              schemaVersion: SCHEMA_VERSION,
              accounts: {},
              accountOrder: [],
              pending: {
                device: normDevice.device,
                username: '',
                createdAt: now,
              },
            };
          }

          const nextSettings = normalizeSettings(
            Object.assign({}, rawSettings || {}, {
              features:
                rawSettings && rawSettings.features
                  ? rawSettings.features
                  : defaultFeatures(migratedAccountId),
            }),
            new Set(migratedStore.accountOrder)
          );

          // Migrate runtime cooldown / cache state without losing active 429 cooldowns.
          const nextRuntime = createEmptyRuntime();
          if (rawRuntime && typeof rawRuntime === 'object') {
            if (rawRuntime.commentCache && typeof rawRuntime.commentCache === 'object') {
              nextRuntime.commentCache = rawRuntime.commentCache;
            }
            if (migratedAccountId) {
              nextRuntime.accounts[migratedAccountId] = {
                rateLimitUntil: Number(rawRuntime.rateLimitUntil) || 0,
                consecutiveFailures: Number(rawRuntime.consecutiveFailures) || 0,
                blockedReason: typeof rawRuntime.blockedReason === 'string' ? rawRuntime.blockedReason : '',
                lastRequestAt: Number(rawRuntime.lastRequestAt) || 0,
              };
            }
            nextRuntime.pending.twoStepContext =
              typeof rawRuntime.twoStepContext === 'string' ? rawRuntime.twoStepContext : '';
            nextRuntime.pending.twoStepChallenge =
              typeof rawRuntime.twoStepChallenge === 'string' ? rawRuntime.twoStepChallenge : '';
          }

          await chrome.storage.local.set({
            [CONFIG.STORAGE_LOCAL_SESSION]: migratedStore,
            [CONFIG.STORAGE_LOCAL_SETTINGS]: nextSettings,
          });
          await chrome.storage.session.set({
            [CONFIG.STORAGE_SESSION_RUNTIME]: clampRuntimeCaches(nextRuntime),
          });
          return migratedStore;
        })
      )
    );
  }

  function migrateIfNeeded() {
    if (!migrationPromise) {
      migrationPromise = runMigration().catch((err) => {
        migrationPromise = null;
        throw err;
      });
    }
    return migrationPromise;
  }

  // Test helper: allows resetting memoized migration guard in unit tests.
  function _resetForTests() {
    migrationPromise = null;
    sessionLockTail = Promise.resolve();
    runtimeLockTail = Promise.resolve();
    settingsLockTail = Promise.resolve();
  }

  async function loadStoreUnlocked() {
    const raw = await loadLocal(CONFIG.STORAGE_LOCAL_SESSION, null);
    const { store, changed } = normalizeStoreShape(raw);
    if (changed) await saveLocal(CONFIG.STORAGE_LOCAL_SESSION, store);
    return store;
  }

  async function saveStoreUnlocked(store) {
    store.schemaVersion = SCHEMA_VERSION;
    await saveLocal(CONFIG.STORAGE_LOCAL_SESSION, store);
  }

  async function loadStore() {
    await migrateIfNeeded();
    return withSessionLock(() => loadStoreUnlocked());
  }

  async function updateStore(mutator) {
    await migrateIfNeeded();
    return withSessionLock(async () => {
      const store = await loadStoreUnlocked();
      const result = await mutator(store);
      if (result !== false) await saveStoreUnlocked(store);
      return result;
    });
  }

  async function loadRuntimeUnlocked() {
    const data = await chrome.storage.session.get(CONFIG.STORAGE_SESSION_RUNTIME);
    return normalizeRuntimeShape(data[CONFIG.STORAGE_SESSION_RUNTIME]);
  }

  async function saveRuntimeUnlocked(runtime) {
    await chrome.storage.session.set({
      [CONFIG.STORAGE_SESSION_RUNTIME]: clampRuntimeCaches(normalizeRuntimeShape(runtime)),
    });
  }

  async function loadRuntime() {
    await migrateIfNeeded();
    return withRuntimeLock(() => loadRuntimeUnlocked());
  }

  async function updateRuntime(mutator) {
    await migrateIfNeeded();
    return withRuntimeLock(async () => {
      const runtime = await loadRuntimeUnlocked();
      const result = await mutator(runtime);
      await saveRuntimeUnlocked(runtime);
      return result;
    });
  }

  async function loadSettingsUnlocked(validAccountIds) {
    const raw = await loadLocal(CONFIG.STORAGE_LOCAL_SETTINGS, null);
    return normalizeSettings(raw, validAccountIds);
  }

  async function saveSettingsUnlocked(settings) {
    await saveLocal(CONFIG.STORAGE_LOCAL_SETTINGS, settings);
  }

  async function loadSettings() {
    await migrateIfNeeded();
    const store = await loadStore();
    return withSettingsLock(() => loadSettingsUnlocked(new Set(store.accountOrder)));
  }

  async function saveSettings(settings) {
    await migrateIfNeeded();
    const store = await loadStore();
    return withSettingsLock(() => saveSettingsUnlocked(normalizeSettings(settings, new Set(store.accountOrder))));
  }

  async function updateSettings(mutator) {
    await migrateIfNeeded();
    const store = await loadStore();
    const validIds = new Set(store.accountOrder);
    return withSettingsLock(async () => {
      const settings = await loadSettingsUnlocked(validIds);
      const result = await mutator(settings, store);
      await saveSettingsUnlocked(normalizeSettings(settings, validIds));
      return result;
    });
  }

  function cloneValue(val) {
    return val == null ? val : JSON.parse(JSON.stringify(val));
  }

  function toStateObject(id, entry, isPending) {
    if (!entry) return null;
    return {
      id: isPending ? '__pending__' : id,
      isPending: Boolean(isPending),
      device: cloneValue(entry.device),
      auth: entry.auth ? cloneValue(entry.auth) : null,
      username: typeof entry.username === 'string' ? entry.username : '',
      health: entry.health ? cloneValue(entry.health) : createEmptyHealth(),
      apiProfileId: typeof entry.apiProfileId === 'string' && entry.apiProfileId.trim() ? entry.apiProfileId.trim() : 'default',
      authSource: isPending ? '' : entry.authSource === 'credentials' || entry.authSource === 'bearer' ? entry.authSource : '',
    };
  }

  async function getAccountState(targetAccountId) {
    if (!targetAccountId || typeof targetAccountId !== 'string') return null;
    const store = await loadStore();
    const entry = store.accounts[targetAccountId];
    return entry ? toStateObject(targetAccountId, entry, false) : null;
  }

  async function getOrCreatePendingState() {
    await migrateIfNeeded();
    return withSessionLock(async () => {
      const store = await loadStoreUnlocked();
      if (!store.pending || !store.pending.device) {
        store.pending = {
          device: createDeviceProfile(),
          username: '',
          apiProfileId: 'default',
          createdAt: Date.now(),
        };
        await saveStoreUnlocked(store);
      } else {
        const norm = normalizeDeviceIdentity(store.pending.device);
        let dirty = norm.changed;
        if (norm.changed) store.pending.device = norm.device;
        if (typeof store.pending.apiProfileId !== 'string' || !store.pending.apiProfileId.trim()) {
          store.pending.apiProfileId = 'default';
          dirty = true;
        }
        if (dirty) await saveStoreUnlocked(store);
      }
      return toStateObject('__pending__', store.pending, true);
    });
  }

  async function setPendingProfile(apiProfileId) {
    await migrateIfNeeded();
    const rawId = typeof apiProfileId === 'string' ? apiProfileId.trim() : '';
    let resolvedId = 'default';
    if (rawId && rawId !== 'default') {
      const profData = await loadProfiles();
      if (profData.profiles && profData.profiles[rawId]) resolvedId = rawId;
    }
    await withSessionLock(async () => {
      const store = await loadStoreUnlocked();
      if (!store.pending || !store.pending.device) {
        store.pending = {
          device: createDeviceProfile(),
          username: '',
          apiProfileId: resolvedId,
          createdAt: Date.now(),
        };
      } else {
        store.pending.apiProfileId = resolvedId;
      }
      await saveStoreUnlocked(store);
    });
    return resolvedId;
  }

  async function resetPendingState(targetAccountId) {
    await migrateIfNeeded();
    const targetId = typeof targetAccountId === 'string' ? targetAccountId.trim() : '';
    const existing = await withSessionLock(async () => {
      const store = await loadStoreUnlocked();
      const validTarget = targetId && store.accounts[targetId] ? targetId : '';
      const device = createDeviceProfile();
      const targetProfileId =
        validTarget && typeof store.accounts[validTarget].apiProfileId === 'string' && store.accounts[validTarget].apiProfileId.trim()
          ? store.accounts[validTarget].apiProfileId.trim()
          : 'default';
      store.pending = {
        device,
        username: validTarget ? store.accounts[validTarget].username || '' : '',
        apiProfileId: targetProfileId,
        createdAt: Date.now(),
      };
      await saveStoreUnlocked(store);
      return { validTarget, state: toStateObject('__pending__', store.pending, true) };
    });
    await withRuntimeLock(async () => {
      const runtime = await loadRuntimeUnlocked();
      runtime.pending = Object.assign(createPendingRuntime(), {
        targetAccountId: existing.validTarget,
      });
      await saveRuntimeUnlocked(runtime);
    });
    return existing.state;
  }

  async function saveAccountState(state) {
    if (!state) return false;
    await migrateIfNeeded();
    return withSessionLock(async () => {
      const store = await loadStoreUnlocked();
      if (state.isPending || state.id === '__pending__') {
        if (!store.pending) {
          store.pending = {
            device: createDeviceProfile(),
            username: '',
            createdAt: Date.now(),
          };
        }
        if (state.device) store.pending.device = normalizeDeviceIdentity(state.device).device;
        if (typeof state.username === 'string') store.pending.username = state.username;
        if (state.auth) store.pending.auth = cloneValue(state.auth);
        await saveStoreUnlocked(store);
        return true;
      }
      const id = state.id;
      if (!id || !store.accounts[id]) return false;
      const entry = store.accounts[id];
      if (state.device) entry.device = normalizeDeviceIdentity(state.device).device;
      if (state.auth !== undefined) entry.auth = state.auth ? cloneValue(state.auth) : null;
      if (typeof state.username === 'string') entry.username = state.username;
      if (state.health && typeof state.health === 'object') entry.health = cloneValue(state.health);
      entry.updatedAt = Date.now();
      await saveStoreUnlocked(store);
      return true;
    });
  }

  async function promotePendingToAccount(username, authResult, explicitTargetAccountId, opts) {
    await migrateIfNeeded();
    const meta = parseBearerMeta(authResult && authResult.bearer);
    if (!meta.validFormat) return { ok: false, error: 'invalid_token' };

    const extra = opts && typeof opts === 'object' ? opts : {};
    const now = Date.now();
    const cleanUser = String(username || '').replace(/^@/, '').trim();
    const requestedProfileId =
      typeof extra.apiProfileId === 'string' && extra.apiProfileId.trim() ? extra.apiProfileId.trim() : '';
    const requestedAuthSource =
      extra.authSource === 'bearer' || extra.authSource === 'credentials' ? extra.authSource : '';

    const saved = await withSessionLock(async () => {
      const store = await loadStoreUnlocked();
      const pendingDevice =
        store.pending && store.pending.device
          ? normalizeDeviceIdentity(cloneValue(store.pending.device)).device
          : createDeviceProfile();

      // Deduplicate by dsUserId first (handles re-auth cleanly even across Add Account),
      // then fall back to explicitTargetAccountId if it matches an existing account.
      let existingId = store.accountOrder.find(
        (id) => store.accounts[id] && store.accounts[id].dsUserId === meta.dsUserId
      );
      if (!existingId && explicitTargetAccountId && store.accounts[explicitTargetAccountId]) {
        existingId = explicitTargetAccountId;
      }

      if (!existingId && store.accountOrder.length >= (CONFIG.MAX_ACCOUNTS || 10)) {
        return { ok: false, error: 'max_accounts_reached' };
      }

      const id = existingId || accountId();
      const existing = existingId ? store.accounts[existingId] : null;
      const isUpdate = Boolean(existing);
      const apiProfileId =
        requestedProfileId || (existing && existing.apiProfileId) || (store.pending && store.pending.apiProfileId) || 'default';
      const authSource =
        requestedAuthSource || (existing && existing.authSource) || '';
      const picValidator = root.IGCMMedia && root.IGCMMedia.isValidProfilePicUrl;
      const incomingPic =
        authResult && typeof authResult.profilePicUrl === 'string' ? authResult.profilePicUrl.trim() : '';
      const validIncomingPic =
        incomingPic && (typeof picValidator !== 'function' || picValidator(incomingPic)) ? incomingPic : '';
      const existingPic =
        existing && typeof existing.profilePicUrl === 'string' ? existing.profilePicUrl.trim() : '';
      const nextProfilePicUrl = validIncomingPic || existingPic || '';
      const nextProfilePicUpdatedAt = validIncomingPic
        ? now
        : (existing && Number(existing.profilePicUpdatedAt)) || 0;

      // Replace stored device with pendingDevice because the new bearer token was minted
      // against pendingDevice; preserve existing feature assignments pointing to `id`.
      store.accounts[id] = {
        id,
        dsUserId: meta.dsUserId,
        username: cleanUser || (existing && existing.username) || '',
        profilePicUrl: nextProfilePicUrl,
        profilePicUpdatedAt: nextProfilePicUpdatedAt,
        auth: {
          bearer: authResult.bearer,
          dsUserId: meta.dsUserId,
          sessionClientType: meta.sessionClientType,
          rur: (authResult && authResult.rur) || '',
          wwwClaim: (authResult && authResult.wwwClaim) || '',
        },
        device: pendingDevice,
        apiProfileId,
        authSource,
        health: {
          status: 'ok',
          blockedReason: '',
          lastErrorAt: 0,
          lastSuccessAt: now,
        },
        addedAt: existing ? existing.addedAt : now,
        updatedAt: now,
      };
      if (!existingId) store.accountOrder.push(id);
      store.pending = null;
      await saveStoreUnlocked(store);
      return {
        ok: true,
        id,
        isUpdate,
        totalAccounts: store.accountOrder.length,
        dsUserId: meta.dsUserId,
        apiProfileId,
        profilePicUrl: nextProfilePicUrl,
      };
    });

    if (!saved.ok) return saved;

    await withRuntimeLock(async () => {
      const runtime = await loadRuntimeUnlocked();
      const acctRt = createAccountRuntime();
      if (saved.profilePicUrl) acctRt.profilePicUrl = saved.profilePicUrl;
      runtime.accounts[saved.id] = acctRt;
      runtime.pending = createPendingRuntime();
      await saveRuntimeUnlocked(runtime);
    });

    // Only auto-assign Viewer when adding the very first account (or if no account existed).
    if (saved.totalAccounts === 1) {
      await withSettingsLock(async () => {
        const settings = await loadSettingsUnlocked(new Set([saved.id]));
        if (!settings.features.viewer.accountId) {
          settings.features.viewer = { enabled: true, accountId: saved.id };
          await saveSettingsUnlocked(settings);
        }
      });
    }

    return saved;
  }

  async function removeAccount(targetAccountId) {
    await migrateIfNeeded();
    if (!targetAccountId || typeof targetAccountId !== 'string') return { ok: false, removed: false, remaining: 0 };

    const sessionResult = await withSessionLock(async () => {
      const store = await loadStoreUnlocked();
      if (!store.accounts[targetAccountId]) {
        return { removed: false, remaining: store.accountOrder.length, validIds: new Set(store.accountOrder) };
      }
      delete store.accounts[targetAccountId];
      store.accountOrder = store.accountOrder.filter((id) => id !== targetAccountId);
      await saveStoreUnlocked(store);
      return { removed: true, remaining: store.accountOrder.length, validIds: new Set(store.accountOrder) };
    });

    if (!sessionResult.removed) return { ok: true, removed: false, remaining: sessionResult.remaining };

    let viewerCleared = false;
    await withSettingsLock(async () => {
      const settings = await loadSettingsUnlocked(sessionResult.validIds);
      if (settings.features.viewer.accountId === targetAccountId) {
        settings.features.viewer.accountId = '';
        viewerCleared = true;
      }
      if (settings.features.poster.accountId === targetAccountId) {
        settings.features.poster.accountId = '';
      }
      if (sessionResult.remaining === 0) settings.paused = false;
      await saveSettingsUnlocked(settings);
    });

    await withRuntimeLock(async () => {
      const runtime = await loadRuntimeUnlocked();
      delete runtime.accounts[targetAccountId];
      if (runtime.pending && runtime.pending.targetAccountId === targetAccountId) {
        runtime.pending.targetAccountId = '';
      }
      if (viewerCleared || sessionResult.remaining === 0) {
        runtime.commentCache = {};
      }
      await saveRuntimeUnlocked(runtime);
    });

    return { ok: true, removed: true, remaining: sessionResult.remaining, viewerCleared };
  }

  async function setFeatureConfig(featureKey, patch) {
    await migrateIfNeeded();
    if (!FEATURE_KEYS.includes(featureKey)) return { ok: false, error: 'invalid_feature' };
    const safePatch = patch && typeof patch === 'object' ? patch : {};
    const store = await loadStore();
    const validIds = new Set(store.accountOrder);

    if (safePatch.accountId !== undefined && safePatch.accountId !== '' && !validIds.has(safePatch.accountId)) {
      return { ok: false, error: 'account_not_found' };
    }

    let viewerAccountChanged = false;
    const updated = await withSettingsLock(async () => {
      const settings = await loadSettingsUnlocked(validIds);
      const current = settings.features[featureKey];
      const nextEnabled =
        typeof safePatch.enabled === 'boolean' ? safePatch.enabled : Boolean(current.enabled);
      const nextAccountId =
        safePatch.accountId !== undefined ? String(safePatch.accountId) : String(current.accountId || '');
      if (featureKey === 'viewer' && nextAccountId !== current.accountId) {
        viewerAccountChanged = true;
      }
      settings.features[featureKey] = {
        enabled: nextEnabled,
        accountId: nextAccountId,
      };
      await saveSettingsUnlocked(settings);
      return settings.features[featureKey];
    });

    // Clear stale/private-post cache whenever the Viewer's assigned account changes.
    if (viewerAccountChanged) {
      await withRuntimeLock(async () => {
        const runtime = await loadRuntimeUnlocked();
        runtime.commentCache = {};
        await saveRuntimeUnlocked(runtime);
      });
    }

    return { ok: true, feature: featureKey, config: updated, viewerCacheCleared: viewerAccountChanged };
  }

  async function setAccountHealth(targetAccountId, patch) {
    if (!targetAccountId || targetAccountId === '__pending__') return false;
    await migrateIfNeeded();
    const safe = patch && typeof patch === 'object' ? patch : {};
    return withSessionLock(async () => {
      const store = await loadStoreUnlocked();
      const entry = store.accounts[targetAccountId];
      if (!entry) return false;
      const health = entry.health || createEmptyHealth();
      if (typeof safe.status === 'string') health.status = safe.status;
      if (typeof safe.blockedReason === 'string') health.blockedReason = safe.blockedReason;
      if (typeof safe.lastErrorAt === 'number') health.lastErrorAt = safe.lastErrorAt;
      if (typeof safe.lastSuccessAt === 'number') health.lastSuccessAt = safe.lastSuccessAt;
      entry.health = health;
      entry.updatedAt = Date.now();
      await saveStoreUnlocked(store);
      return true;
    });
  }

  async function clearAccountBlock(targetAccountId) {
    if (!targetAccountId || targetAccountId === '__pending__') return { ok: false, error: 'account_not_found' };
    await migrateIfNeeded();
    const exists = await setAccountHealth(targetAccountId, {
      status: 'ok',
      blockedReason: '',
    });
    if (!exists) return { ok: false, error: 'account_not_found' };
    await withRuntimeLock(async () => {
      const runtime = await loadRuntimeUnlocked();
      const acct = runtime.accounts[targetAccountId] || createAccountRuntime();
      acct.blockedReason = '';
      acct.rateLimitUntil = 0;
      acct.consecutiveFailures = 0;
      runtime.accounts[targetAccountId] = acct;
      await saveRuntimeUnlocked(runtime);
    });
    return { ok: true };
  }

  function summarizeAccount(entry, rt, now, profileMap) {
    const meta = entry && entry.auth ? parseBearerMeta(entry.auth.bearer) : null;
    const valid = Boolean(meta && meta.validFormat);
    const rateLimitUntil = (rt && Number(rt.rateLimitUntil)) || 0;
    const isRateLimited = rateLimitUntil > now;
    const storedBlocked = (entry.health && entry.health.blockedReason) || '';
    const rtBlocked = (rt && rt.blockedReason) || '';
    const blockedReason =
      storedBlocked === 'token_expired' || rtBlocked === 'token_expired'
        ? 'token_expired'
        : isRateLimited
          ? 'rate_limited'
          : '';
    const healthStatus = !valid
      ? 'expired'
      : blockedReason === 'token_expired'
        ? 'expired'
        : blockedReason === 'rate_limited'
          ? 'rate_limited'
          : 'ok';
    const rawProfileId =
      typeof entry.apiProfileId === 'string' && entry.apiProfileId.trim() ? entry.apiProfileId.trim() : 'default';
    const boundProfile = profileMap && profileMap[rawProfileId] ? profileMap[rawProfileId] : null;
    const apiProfileId = boundProfile ? boundProfile.id : 'default';
    const apiProfileName = boundProfile ? boundProfile.name : 'Default';
    const authSource =
      entry.authSource === 'bearer' || entry.authSource === 'credentials' ? entry.authSource : '';
    return {
      id: entry.id,
      username: String(entry.username || ''),
      dsUserId: valid && meta ? meta.dsUserId : String(entry.dsUserId || ''),
      profilePicUrl:
        (rt && typeof rt.profilePicUrl === 'string' && rt.profilePicUrl) ||
        (typeof entry.profilePicUrl === 'string' ? entry.profilePicUrl : ''),
      sessionClientType: (meta && meta.sessionClientType) || null,
      apiProfileId,
      apiProfileName,
      authSource,
      valid,
      health: healthStatus,
      blockedReason,
      rateLimitUntil: isRateLimited ? rateLimitUntil : 0,
      addedAt: Number(entry.addedAt) || 0,
      updatedAt: Number(entry.updatedAt) || 0,
    };
  }

  async function resolveFeatureState(featureKey) {
    await migrateIfNeeded();
    const store = await loadStore();
    const validIds = new Set(store.accountOrder);
    const settings = await withSettingsLock(() => loadSettingsUnlocked(validIds));
    const runtime = await loadRuntime();
    return evaluateFeatureState(featureKey, store, settings, runtime, Date.now());
  }

  function evaluateFeatureState(featureKey, store, settings, runtime, now) {
    const cfg = (settings.features && settings.features[featureKey]) || { enabled: false, accountId: '' };
    const assignedId = cfg.accountId && store.accounts[cfg.accountId] ? cfg.accountId : '';
    const entry = assignedId ? store.accounts[assignedId] : null;
    const rt = assignedId && runtime.accounts ? runtime.accounts[assignedId] : null;
    const summary = entry ? summarizeAccount(entry, rt, now) : null;

    if (settings.paused) {
      return {
        feature: featureKey,
        enabled: Boolean(cfg.enabled),
        accountId: assignedId,
        username: summary ? summary.username : '',
        dsUserId: summary ? summary.dsUserId : '',
        profilePicUrl: summary ? summary.profilePicUrl : '',
        active: false,
        reason: 'paused',
        retryAfterMs: 0,
        account: null,
      };
    }
    if (!cfg.enabled) {
      return {
        feature: featureKey,
        enabled: false,
        accountId: assignedId,
        username: summary ? summary.username : '',
        dsUserId: summary ? summary.dsUserId : '',
        profilePicUrl: summary ? summary.profilePicUrl : '',
        active: false,
        reason: 'feature_disabled',
        retryAfterMs: 0,
        account: null,
      };
    }
    if (!entry || !summary || !summary.valid) {
      return {
        feature: featureKey,
        enabled: true,
        accountId: assignedId,
        username: summary ? summary.username : '',
        dsUserId: summary ? summary.dsUserId : '',
        profilePicUrl: summary ? summary.profilePicUrl : '',
        active: false,
        reason: entry ? 'token_expired' : 'unassigned',
        retryAfterMs: 0,
        account: null,
      };
    }
    if (summary.blockedReason === 'token_expired') {
      return {
        feature: featureKey,
        enabled: true,
        accountId: assignedId,
        username: summary.username,
        dsUserId: summary.dsUserId,
        profilePicUrl: summary.profilePicUrl,
        active: false,
        reason: 'token_expired',
        retryAfterMs: 0,
        account: null,
      };
    }
    if (summary.blockedReason === 'rate_limited' && summary.rateLimitUntil > now) {
      return {
        feature: featureKey,
        enabled: true,
        accountId: assignedId,
        username: summary.username,
        dsUserId: summary.dsUserId,
        profilePicUrl: summary.profilePicUrl,
        active: false,
        reason: 'rate_limited',
        retryAfterMs: summary.rateLimitUntil - now,
        account: null,
      };
    }
    return {
      feature: featureKey,
      enabled: true,
      accountId: assignedId,
      username: summary.username,
      dsUserId: summary.dsUserId,
      profilePicUrl: summary.profilePicUrl,
      active: true,
      reason: '',
      retryAfterMs: 0,
      account: toStateObject(assignedId, entry, false),
    };
  }

  async function listAccountsSummary() {
    await migrateIfNeeded();
    const store = await loadStore();
    const validIds = new Set(store.accountOrder);
    const settings = await withSettingsLock(() => loadSettingsUnlocked(validIds));
    const runtime = await loadRuntime();
    const profilesData = await loadProfiles();
    const profileMap = profilesData.profiles || {};
    const now = Date.now();

    const accounts = store.accountOrder
      .map((id) => store.accounts[id])
      .filter(Boolean)
      .map((entry) => summarizeAccount(entry, runtime.accounts && runtime.accounts[entry.id], now, profileMap));

    const features = {};
    for (const key of FEATURE_KEYS) {
      const state = evaluateFeatureState(key, store, settings, runtime, now);
      features[key] = {
        enabled: state.enabled,
        accountId: state.accountId,
        username: state.username,
        dsUserId: state.dsUserId,
        profilePicUrl: state.profilePicUrl || '',
        active: state.active,
        reason: state.reason,
        retryAfterMs: state.retryAfterMs,
      };
    }

    return {
      accounts,
      features,
      paused: Boolean(settings.paused),
      lang: settings.lang || 'en',
      theme: settings.theme || 'dark',
      animationsEnabled: settings.animationsEnabled !== false,
      requestDelayMs: settings.requestDelayMs || CONFIG.REQUEST_DELAY_MS || 350,
      maxAccounts: CONFIG.MAX_ACCOUNTS || 10,
      profilesCount: profilesData.order.length,
    };
  }

  // =========================================================================
  // API Profiles CRUD (stored separately in chrome.storage.local)
  // =========================================================================
  function profilesStorageKey() {
    return CONFIG.STORAGE_LOCAL_PROFILES || 'iwm_api_profiles_v1';
  }

  function normalizeProfilesStore(raw) {
    const Profiles = root.IGCMApiProfiles;
    const defProfile = Profiles ? Profiles.createDefaultProfile() : { id: 'default', name: 'Default', isBuiltin: true };
    const src = raw && typeof raw === 'object' ? raw : {};
    const rawProfiles = src.profiles && typeof src.profiles === 'object' ? src.profiles : {};
    const profiles = {};
    const order = ['default'];

    profiles.default =
      rawProfiles.default && Profiles
        ? Profiles.normalizeProfile(rawProfiles.default, 'default')
        : defProfile;

    const rawOrder = Array.isArray(src.order) ? src.order : Object.keys(rawProfiles);
    const seen = new Set(['default']);
    for (const id of rawOrder) {
      if (typeof id !== 'string' || !id || seen.has(id) || !rawProfiles[id]) continue;
      seen.add(id);
      const norm = Profiles ? Profiles.normalizeProfile(rawProfiles[id], id) : rawProfiles[id];
      profiles[norm.id] = norm;
      order.push(norm.id);
    }
    for (const id of Object.keys(rawProfiles)) {
      if (seen.has(id) || id === 'default') continue;
      seen.add(id);
      const norm = Profiles ? Profiles.normalizeProfile(rawProfiles[id], id) : rawProfiles[id];
      profiles[norm.id] = norm;
      order.push(norm.id);
    }
    return { profiles, order };
  }

  async function loadProfilesUnlocked() {
    const raw = await loadLocal(profilesStorageKey(), null);
    return normalizeProfilesStore(raw);
  }

  async function saveProfilesUnlocked(store) {
    await saveLocal(profilesStorageKey(), store);
  }

  async function loadProfiles() {
    await migrateIfNeeded();
    return withProfilesLock(() => loadProfilesUnlocked());
  }

  async function getProfile(profileId) {
    const data = await loadProfiles();
    const id = typeof profileId === 'string' && profileId.trim() ? profileId.trim() : 'default';
    return cloneValue(data.profiles[id] || data.profiles.default);
  }

  async function saveProfile(rawProfile) {
    await migrateIfNeeded();
    const Profiles = root.IGCMApiProfiles;
    if (!Profiles) return { ok: false, error: 'profiles_module_missing' };
    return withProfilesLock(async () => {
      const store = await loadProfilesUnlocked();
      const targetId =
        rawProfile && typeof rawProfile.id === 'string' && rawProfile.id.trim()
          ? rawProfile.id.trim()
          : 'prof_' + uuid();
      const norm = Profiles.normalizeProfile(Object.assign({}, rawProfile, { updatedAt: Date.now() }), targetId);
      store.profiles[norm.id] = norm;
      if (!store.order.includes(norm.id)) store.order.push(norm.id);
      await saveProfilesUnlocked(store);
      return { ok: true, profile: cloneValue(norm), profiles: cloneValue(store.profiles), order: store.order.slice() };
    });
  }

  async function duplicateProfile(sourceId) {
    await migrateIfNeeded();
    const Profiles = root.IGCMApiProfiles;
    if (!Profiles) return { ok: false, error: 'profiles_module_missing' };
    return withProfilesLock(async () => {
      const store = await loadProfilesUnlocked();
      const src = store.profiles[sourceId] || store.profiles.default;
      const newId = 'prof_' + uuid();
      const copy = Profiles.normalizeProfile(
        Object.assign({}, cloneValue(src), {
          id: newId,
          name: (src.name || 'Profile') + ' Copy',
          isBuiltin: false,
          updatedAt: Date.now(),
        }),
        newId
      );
      store.profiles[newId] = copy;
      store.order.push(newId);
      await saveProfilesUnlocked(store);
      return { ok: true, profile: cloneValue(copy), profiles: cloneValue(store.profiles), order: store.order.slice() };
    });
  }

  async function deleteProfile(profileId) {
    await migrateIfNeeded();
    const id = String(profileId || '').trim();
    if (!id || id === 'default') return { ok: false, error: 'cannot_delete_default' };
    const deleted = await withProfilesLock(async () => {
      const store = await loadProfilesUnlocked();
      if (!store.profiles[id]) return { ok: false, error: 'profile_not_found' };
      delete store.profiles[id];
      store.order = store.order.filter((x) => x !== id);
      await saveProfilesUnlocked(store);
      return { ok: true, profiles: cloneValue(store.profiles), order: store.order.slice() };
    });
    if (!deleted.ok) return deleted;
    // Rebind any accounts referencing the deleted profile back to 'default'.
    await withSessionLock(async () => {
      const s = await loadStoreUnlocked();
      let dirty = false;
      for (const acctId of s.accountOrder) {
        const entry = s.accounts[acctId];
        if (entry && entry.apiProfileId === id) {
          entry.apiProfileId = 'default';
          entry.updatedAt = Date.now();
          dirty = true;
        }
      }
      if (dirty) await saveStoreUnlocked(s);
    });
    return deleted;
  }

  async function resetDefaultProfile() {
    await migrateIfNeeded();
    const Profiles = root.IGCMApiProfiles;
    if (!Profiles) return { ok: false, error: 'profiles_module_missing' };
    return withProfilesLock(async () => {
      const store = await loadProfilesUnlocked();
      store.profiles.default = Profiles.createDefaultProfile();
      await saveProfilesUnlocked(store);
      return { ok: true, profile: cloneValue(store.profiles.default), profiles: cloneValue(store.profiles), order: store.order.slice() };
    });
  }

  async function setAccountProfile(targetAccountId, profileId) {
    await migrateIfNeeded();
    const acctId = String(targetAccountId || '').trim();
    if (!acctId) return { ok: false, error: 'account_not_found' };
    const profilesData = await loadProfiles();
    const desired = typeof profileId === 'string' && profileId.trim() ? profileId.trim() : 'default';
    const resolvedProfileId = profilesData.profiles[desired] ? desired : 'default';
    return withSessionLock(async () => {
      const store = await loadStoreUnlocked();
      const entry = store.accounts[acctId];
      if (!entry) return { ok: false, error: 'account_not_found' };
      entry.apiProfileId = resolvedProfileId;
      entry.updatedAt = Date.now();
      await saveStoreUnlocked(store);
      return { ok: true, accountId: acctId, apiProfileId: resolvedProfileId };
    });
  }

  // =========================================================================
  // Session-only Sanitized Diagnostics Ring Buffer & Cache Management
  // =========================================================================
  async function appendDiagnostic(entry) {
    if (!entry || typeof entry !== 'object') return;
    const Profiles = root.IGCMApiProfiles;
    const maxLen = CONFIG.MAX_DIAGNOSTICS_ENTRIES || 60;
    const cleanPath =
      Profiles && Profiles.sanitizeDiagPath
        ? Profiles.sanitizeDiagPath(entry.path)
        : String(entry.path || '')
            .split('?')[0]
            .split('#')[0]
            .replace(/\/(?:\d+(?:_\d+)+|\d{6,})(?=\/|$)/g, '/{id}')
            .slice(0, 80);
    const safeEntry = {
      ts: Number(entry.ts) || Date.now(),
      role: String(entry.role || 'api').slice(0, 16),
      method: String(entry.method || 'GET').slice(0, 8),
      path: cleanPath,
      status: Number(entry.status) || 0,
      error: String(entry.error || '').slice(0, 40),
      masked404: Boolean(entry.masked404),
      cooldownMs: Number(entry.cooldownMs) || 0,
    };
    try {
      await updateRuntime((runtime) => {
        if (!Array.isArray(runtime.diagnostics)) runtime.diagnostics = [];
        runtime.diagnostics.push(safeEntry);
        if (runtime.diagnostics.length > maxLen) {
          runtime.diagnostics = runtime.diagnostics.slice(-maxLen);
        }
      });
    } catch {
      // Never fail an API request due to diagnostics logging.
    }
  }

  async function getDiagnostics() {
    const runtime = await loadRuntime();
    return Array.isArray(runtime.diagnostics) ? runtime.diagnostics.slice() : [];
  }

  async function clearDiagnostics() {
    await updateRuntime((runtime) => {
      runtime.diagnostics = [];
    });
    return { ok: true };
  }

  async function getCacheStats() {
    const runtime = await loadRuntime();
    return {
      ok: true,
      commentCount: Object.keys(runtime.commentCache || {}).length,
      ownerCount: Object.keys(runtime.mediaOwnerCache || {}).length,
      capabilitiesCount: Object.keys(runtime.mediaCapabilities || {}).length,
    };
  }

  async function clearCaches() {
    await updateRuntime((runtime) => {
      runtime.commentCache = {};
      runtime.mediaOwnerCache = {};
      runtime.mediaCapabilities = {};
    });
    return { ok: true, commentCount: 0, ownerCount: 0, capabilitiesCount: 0 };
  }

  // Backward-compatible wrappers (prefer explicit accountId APIs for all new code).
  async function loadSessionState() {
    const store = await loadStore();
    const validIds = new Set(store.accountOrder);
    const settings = await withSettingsLock(() => loadSettingsUnlocked(validIds));
    const viewerId = settings.features && settings.features.viewer && settings.features.viewer.accountId;
    if (viewerId && store.accounts[viewerId]) {
      return toStateObject(viewerId, store.accounts[viewerId], false);
    }
    if (store.accountOrder.length > 0) {
      const firstId = store.accountOrder[0];
      return toStateObject(firstId, store.accounts[firstId], false);
    }
    return getOrCreatePendingState();
  }

  async function saveSessionState(state) {
    return saveAccountState(state);
  }

  async function saveRuntime(runtime) {
    await migrateIfNeeded();
    return withRuntimeLock(() => saveRuntimeUnlocked(runtime));
  }

  function parseBearerMeta(bearer) {
    if (!bearer || !/^Bearer IGT:2:/i.test(bearer)) {
      return { validFormat: false, dsUserId: '', sessionClientType: null, sessionid: '' };
    }
    try {
      const parsed = JSON.parse(decodeBase64(bearer.slice('Bearer IGT:2:'.length).trim()));
      const dsUserId = parsed && parsed.ds_user_id ? String(parsed.ds_user_id) : '';
      const sessionid = typeof parsed.sessionid === 'string' ? parsed.sessionid : '';
      let sessionClientType = null;
      if (sessionid) {
        const parts = decodeURIComponent(sessionid).split(':');
        if (parts.length >= 3 && /^\d+$/.test(parts[2])) sessionClientType = parts[2];
      }
      return {
        validFormat: Boolean(dsUserId && sessionid),
        dsUserId,
        sessionClientType,
        sessionid,
      };
    } catch {
      return { validFormat: false, dsUserId: '', sessionClientType: null, sessionid: '' };
    }
  }

  function decodeBase64(value) {
    const normalized = String(value || '')
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    const padded = normalized + '==='.slice((normalized.length + 3) % 4);
    return atob(padded);
  }

  function isAcceptedSession(meta) {
    if (!meta || !meta.validFormat) return false;
    // Browser cookie sessions use client type :10: and are rejected by i.instagram.com.
    return meta.sessionClientType !== '10';
  }

  function normalizeBearer(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let s = raw.trim().replace(/^authorization\s*:\s*/i, '').trim();
    if (/^IGT:2:/i.test(s)) s = 'Bearer ' + s;
    if (/^bearer\s+igt:2:/i.test(s)) s = 'Bearer IGT:2:' + s.replace(/^bearer\s+igt:2:/i, '').trim();
    return s;
  }

  function buildBearer(dsUserId, sessionid) {
    const payload = btoa(JSON.stringify({ ds_user_id: String(dsUserId), sessionid: String(sessionid) }));
    return 'Bearer IGT:2:' + payload;
  }

  root.IGCMSession = {
    SCHEMA_VERSION,
    FEATURE_KEYS,
    withSessionLock,
    withRuntimeLock,
    withSettingsLock,
    migrateIfNeeded,
    createDeviceProfile,
    createAccountRuntime,
    createPendingRuntime,
    loadStore,
    updateStore,
    loadSettings,
    saveSettings,
    updateSettings,
    loadRuntime,
    saveRuntime,
    updateRuntime,
    getAccountState,
    getOrCreatePendingState,
    setPendingProfile,
    resetPendingState,
    saveAccountState,
    promotePendingToAccount,
    removeAccount,
    setFeatureConfig,
    setAccountHealth,
    clearAccountBlock,
    setAccountProfilePic,
    backfillAccountUsername,
    applyMediaCapabilitiesPatch,
    resolveMediaCapabilitiesForAccount,
    mergeMediaCapabilities,
    getMediaCapabilities,
    resolveFeatureState,
    listAccountsSummary,
    // API Profiles
    withProfilesLock,
    loadProfiles,
    getProfile,
    saveProfile,
    duplicateProfile,
    deleteProfile,
    resetDefaultProfile,
    setAccountProfile,
    // Diagnostics & cache
    appendDiagnostic,
    getDiagnostics,
    clearDiagnostics,
    getCacheStats,
    clearCaches,
    // Legacy aliases
    loadSessionState,
    saveSessionState,
    // Token helpers
    parseBearerMeta,
    normalizeBearer,
    buildBearer,
    isAcceptedSession,
    // Test helper
    _resetForTests,
    _clampRuntimeCachesForTests: clampRuntimeCaches,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
