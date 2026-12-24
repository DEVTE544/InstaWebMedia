(function (root) {
  'use strict';

  root.IGCM_CONFIG = {
    VERSION: '4.0.0',
    ANDROID_ORIGIN: 'https://i.instagram.com',
    CAA_ORIGIN: 'https://b.i.instagram.com',
    ANDROID_IG_APP_ID: '567067343352427',
    ANDROID_CAPABILITIES: '3brTv10i',
    APP_VERSION: '459.1.0.56.68',
    VERSION_CODE: '1141577496',
    BLOKS_VERSION_ID: '8bebbc110307073233656fc1020224abeb2ba94dd871ef3e5edcd9b2bceaa62d',
    DEVICE: {
      android_version: 34,
      android_release: '14',
      dpi: '420dpi',
      resolution: '1080x2400',
      manufacturer: 'Google',
      model: 'Pixel 8',
      device: 'shiba',
      cpu: 'shiba',
      locale: 'en_US',
    },
    GITHUB_LATEST_API: 'https://api.github.com/repos/DEVTE544/InstaWebMedia/releases/latest',
    RELEASES_URL: 'https://github.com/DEVTE544/InstaWebMedia/releases/latest',
    UPDATE_CHECK_INTERVAL_MS: 12 * 60 * 60 * 1000,
    MAX_CACHE_SIZE: 3000,
    MAX_PAGES_PER_POST: 6,
    REQUEST_DELAY_MS: 350,
    REQUEST_TIMEOUT_MS: 15000,
    RATE_LIMIT_COOLDOWN_MS: 60000,
    STORAGE_LOCAL_SESSION: 'iwm_session_v4',
    STORAGE_LOCAL_SETTINGS: 'iwm_settings_v4',
    STORAGE_SESSION_RUNTIME: 'iwm_runtime_v4',
  };

  root.IGCM_CONFIG.USER_AGENT =
    'Instagram ' +
    root.IGCM_CONFIG.APP_VERSION +
    ' Android (' +
    root.IGCM_CONFIG.DEVICE.android_version +
    '/' +
    root.IGCM_CONFIG.DEVICE.android_release +
    '; ' +
    root.IGCM_CONFIG.DEVICE.dpi +
    '; ' +
    root.IGCM_CONFIG.DEVICE.resolution +
    '; ' +
    root.IGCM_CONFIG.DEVICE.manufacturer +
    '; ' +
    root.IGCM_CONFIG.DEVICE.model +
    '; ' +
    root.IGCM_CONFIG.DEVICE.device +
    '; ' +
    root.IGCM_CONFIG.DEVICE.cpu +
    '; ' +
    root.IGCM_CONFIG.DEVICE.locale +
    '; ' +
    root.IGCM_CONFIG.VERSION_CODE +
    ')';
})(typeof globalThis !== 'undefined' ? globalThis : self);
