(function (root) {
  'use strict';

  const CONFIG = root.IGCM_CONFIG || {};
  const DB_NAME = CONFIG.FAVORITES_DB_NAME || 'iwm_favorites_v1';
  const DB_VERSION = 1;
  const STORE_GIFS = 'gifs';
  const STORE_IMAGES = 'images';

  const MAX_GIFS = CONFIG.MAX_FAVORITE_GIFS || 100;
  const MAX_IMAGES = CONFIG.MAX_FAVORITE_IMAGES || 100;
  const MAX_IMAGE_BYTES = CONFIG.MAX_FAVORITE_IMAGE_BYTES || 4 * 1024 * 1024;
  const MAX_THUMB_BYTES = 1 * 1024 * 1024;
  const GIF_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
  const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const ALLOWED_THUMB_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
  const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

  let dbPromise = null;

  function bytesToBase64(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < arr.length; i += chunk) {
      binary += String.fromCharCode.apply(null, arr.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function decodeBase64(base64, maxBytes) {
    if (typeof base64 !== 'string' || !base64.length) {
      return { ok: false, error: 'invalid_image_data' };
    }
    const maxLen = Math.ceil(maxBytes / 3) * 4;
    if (base64.length > maxLen) {
      return { ok: false, error: 'image_too_large' };
    }
    if (base64.length % 4 !== 0 || !BASE64_RE.test(base64)) {
      return { ok: false, error: 'invalid_image_data' };
    }
    let binary = '';
    try {
      binary = atob(base64);
    } catch {
      return { ok: false, error: 'invalid_image_data' };
    }
    if (binary.length === 0 || binary.length > maxBytes) {
      return { ok: false, error: binary.length > maxBytes ? 'image_too_large' : 'invalid_image_data' };
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return { ok: true, bytes };
  }

  function sniffImageMime(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 12) return '';
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    if (
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
    return '';
  }

  function normalizeSourceKey(url) {
    if (root.IGCMMedia && typeof root.IGCMMedia.normalizeMediaSourceKey === 'function') {
      return root.IGCMMedia.normalizeMediaSourceKey(url);
    }
    if (typeof url !== 'string' || !url.trim()) return '';
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== 'https:') return '';
      return parsed.origin + parsed.pathname;
    } catch {
      return '';
    }
  }

  function isValidCdnUrl(url) {
    if (!url || typeof url !== 'string') return false;
    if (root.IGCMMedia && typeof root.IGCMMedia.isLikelyCommentMediaCdnUrl === 'function') {
      return root.IGCMMedia.isLikelyCommentMediaCdnUrl(url);
    }
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('indexeddb_unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_GIFS)) {
          const gifStore = db.createObjectStore(STORE_GIFS, { keyPath: 'id' });
          gifStore.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_IMAGES)) {
          const imgStore = db.createObjectStore(STORE_IMAGES, { keyPath: 'id' });
          imgStore.createIndex('createdAt', 'createdAt', { unique: false });
          imgStore.createIndex('sourceKey', 'sourceKey', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error('indexeddb_open_failed'));
      };
    });
    return dbPromise;
  }

  function idbReq(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('indexeddb_request_failed'));
    });
  }

  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('indexeddb_tx_failed'));
      tx.onabort = () => reject(tx.error || new Error('indexeddb_tx_aborted'));
    });
  }

  async function serializeGifRecord(rec) {
    let thumbBase64 = '';
    let thumbMime = '';
    if (rec && rec.thumbBlob && rec.thumbBlob.size > 0 && rec.thumbBlob.size <= MAX_THUMB_BYTES) {
      const buf = new Uint8Array(await rec.thumbBlob.arrayBuffer());
      thumbBase64 = bytesToBase64(buf);
      thumbMime = rec.thumbBlob.type || 'image/webp';
    }
    return {
      id: rec.id,
      title: rec.title || '',
      altText: rec.altText || '',
      width: Number(rec.width) || 0,
      height: Number(rec.height) || 0,
      isSticker: Boolean(rec.isSticker),
      gifUrl: rec.gifUrl || '',
      webpUrl: rec.webpUrl || '',
      mp4Url: rec.mp4Url || '',
      thumbBase64,
      thumbMime,
      createdAt: Number(rec.createdAt) || 0,
    };
  }

  async function serializeImageRecord(rec, includeData) {
    let base64 = '';
    if (includeData && rec && rec.blob && rec.blob.size > 0) {
      const buf = new Uint8Array(await rec.blob.arrayBuffer());
      base64 = bytesToBase64(buf);
    }
    return {
      id: rec.id,
      mimeType: rec.mimeType || (rec.blob && rec.blob.type) || 'image/jpeg',
      width: Number(rec.width) || 0,
      height: Number(rec.height) || 0,
      byteLength: Number(rec.byteLength) || (rec.blob ? rec.blob.size : 0),
      sourceUrl: rec.sourceUrl || '',
      sourceKey: rec.sourceKey || '',
      createdAt: Number(rec.createdAt) || 0,
      base64,
    };
  }

  function isValidGiphyId(id) {
    if (root.IGCMMedia && typeof root.IGCMMedia.isValidGiphyMediaId === 'function') {
      return root.IGCMMedia.isValidGiphyMediaId(id);
    }
    if (typeof id !== 'string') return false;
    const clean = id.trim();
    return GIF_ID_RE.test(clean) && !/^\d{12,25}$/.test(clean);
  }

  async function listGifs() {
    const db = await openDb();
    const tx = db.transaction(STORE_GIFS, 'readwrite');
    const store = tx.objectStore(STORE_GIFS);
    const all = (await idbReq(store.getAll())) || [];
    const valid = [];
    const invalidIds = [];
    for (const rec of all) {
      if (rec && isValidGiphyId(rec.id)) {
        valid.push(rec);
      } else if (rec && rec.id) {
        invalidIds.push(rec.id);
      }
    }
    for (const badId of invalidIds) {
      store.delete(badId);
    }
    await txDone(tx);
    valid.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const items = [];
    for (const rec of valid) items.push(await serializeGifRecord(rec));
    return { ok: true, items, cleanedInvalid: invalidIds.length };
  }

  async function hasGif(id) {
    const cleanId = String(id || '').trim();
    if (!isValidGiphyId(cleanId)) return { ok: true, favorited: false, id: '' };
    const db = await openDb();
    const tx = db.transaction(STORE_GIFS, 'readonly');
    const rec = await idbReq(tx.objectStore(STORE_GIFS).get(cleanId));
    return { ok: true, favorited: Boolean(rec), id: rec ? rec.id : '' };
  }

  async function saveGif(rawItem, thumbBase64, thumbMime) {
    const item = rawItem && typeof rawItem === 'object' ? rawItem : {};
    const id = String(item.id || item.giphyMediaId || '').trim();
    if (!isValidGiphyId(id)) return { ok: false, error: 'invalid_gif_id' };

    const gifUrl = isValidCdnUrl(item.gifUrl) ? item.gifUrl : '';
    const webpUrl = isValidCdnUrl(item.webpUrl) ? item.webpUrl : '';
    const mp4Url = isValidCdnUrl(item.mp4Url) ? item.mp4Url : '';
    if (!gifUrl && !webpUrl && !mp4Url) return { ok: false, error: 'invalid_media_url' };

    let thumbBlob = null;
    if (typeof thumbBase64 === 'string' && thumbBase64.length > 0) {
      const dec = decodeBase64(thumbBase64, MAX_THUMB_BYTES);
      if (dec.ok) {
        const sniffed = sniffImageMime(dec.bytes);
        const finalMime = ALLOWED_THUMB_MIMES.has(sniffed)
          ? sniffed
          : ALLOWED_THUMB_MIMES.has(String(thumbMime || '').toLowerCase())
            ? String(thumbMime).toLowerCase()
            : '';
        if (finalMime) thumbBlob = new Blob([dec.bytes], { type: finalMime });
      }
    }

    const db = await openDb();
    const tx = db.transaction(STORE_GIFS, 'readwrite');
    const store = tx.objectStore(STORE_GIFS);
    const existing = await idbReq(store.get(id));
    if (!existing) {
      const count = await idbReq(store.count());
      if (count >= MAX_GIFS) {
        tx.abort();
        return { ok: false, error: 'favorites_full' };
      }
    }
    const record = {
      id,
      title: String(item.title || '').trim().slice(0, 120),
      altText: String(item.altText || '').trim().slice(0, 120),
      width: Math.max(0, parseInt(item.width, 10) || 0),
      height: Math.max(0, parseInt(item.height, 10) || 0),
      isSticker: Boolean(item.isSticker),
      gifUrl,
      webpUrl,
      mp4Url,
      thumbBlob: thumbBlob || (existing && existing.thumbBlob) || null,
      createdAt: (existing && existing.createdAt) || Date.now(),
    };
    await idbReq(store.put(record));
    await txDone(tx);
    return { ok: true, item: await serializeGifRecord(record), countChanged: !existing };
  }

  async function deleteGif(id) {
    const cleanId = String(id || '').trim();
    if (!GIF_ID_RE.test(cleanId)) return { ok: false, error: 'invalid_gif_id' };
    const db = await openDb();
    const tx = db.transaction(STORE_GIFS, 'readwrite');
    await idbReq(tx.objectStore(STORE_GIFS).delete(cleanId));
    await txDone(tx);
    return { ok: true, id: cleanId };
  }

  async function listImages() {
    const db = await openDb();
    const tx = db.transaction(STORE_IMAGES, 'readonly');
    const all = (await idbReq(tx.objectStore(STORE_IMAGES).getAll())) || [];
    all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const items = [];
    for (const rec of all) items.push(await serializeImageRecord(rec, true));
    return { ok: true, items };
  }

  async function getImage(id) {
    const cleanId = String(id || '').trim();
    if (!cleanId) return { ok: false, error: 'not_found' };
    const db = await openDb();
    const tx = db.transaction(STORE_IMAGES, 'readonly');
    const rec = await idbReq(tx.objectStore(STORE_IMAGES).get(cleanId));
    if (!rec) return { ok: false, error: 'not_found' };
    return { ok: true, item: await serializeImageRecord(rec, true) };
  }

  async function hasImage(id, sourceUrl) {
    const db = await openDb();
    const tx = db.transaction(STORE_IMAGES, 'readonly');
    const store = tx.objectStore(STORE_IMAGES);
    if (id) {
      const byId = await idbReq(store.get(String(id).trim()));
      if (byId) return { ok: true, favorited: true, id: byId.id };
    }
    const key = normalizeSourceKey(sourceUrl);
    if (key) {
      const idx = store.index('sourceKey');
      const byKey = await idbReq(idx.get(key));
      if (byKey) return { ok: true, favorited: true, id: byKey.id };
    }
    return { ok: true, favorited: false, id: '' };
  }

  async function saveImage(payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    let bytes = null;
    let mimeType = '';
    if (typeof p.base64 === 'string' && p.base64.length > 0) {
      const dec = decodeBase64(p.base64, MAX_IMAGE_BYTES);
      if (!dec.ok) return dec;
      bytes = dec.bytes;
    } else if (p.bytes instanceof Uint8Array) {
      if (p.bytes.byteLength > MAX_IMAGE_BYTES) return { ok: false, error: 'image_too_large' };
      bytes = p.bytes;
    } else {
      return { ok: false, error: 'invalid_image_data' };
    }
    if (bytes.byteLength < 64) return { ok: false, error: 'invalid_image_data' };

    const sniffed = sniffImageMime(bytes);
    mimeType = ALLOWED_IMAGE_MIMES.has(sniffed)
      ? sniffed
      : ALLOWED_IMAGE_MIMES.has(String(p.mimeType || '').toLowerCase())
        ? String(p.mimeType).toLowerCase()
        : '';
    if (!mimeType) return { ok: false, error: 'invalid_image_type' };

    const sourceUrl = isValidCdnUrl(p.sourceUrl) ? p.sourceUrl : '';
    const sourceKey = normalizeSourceKey(sourceUrl);
    const db = await openDb();
    const tx = db.transaction(STORE_IMAGES, 'readwrite');
    const store = tx.objectStore(STORE_IMAGES);

    let existing = null;
    if (sourceKey) {
      existing = await idbReq(store.index('sourceKey').get(sourceKey));
    }
    if (!existing) {
      const count = await idbReq(store.count());
      if (count >= MAX_IMAGES) {
        tx.abort();
        return { ok: false, error: 'favorites_full' };
      }
    }

    const id = (existing && existing.id) || 'img_' + (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Date.now() + '_' + Math.random().toString(36).slice(2, 10));
    const blob = new Blob([bytes], { type: mimeType });
    const record = {
      id,
      blob,
      mimeType,
      width: Math.max(0, parseInt(p.width, 10) || (existing && existing.width) || 0),
      height: Math.max(0, parseInt(p.height, 10) || (existing && existing.height) || 0),
      byteLength: bytes.byteLength,
      sourceUrl: sourceUrl || (existing && existing.sourceUrl) || '',
      sourceKey,
      createdAt: (existing && existing.createdAt) || Date.now(),
    };
    await idbReq(store.put(record));
    await txDone(tx);
    return { ok: true, item: await serializeImageRecord(record, false), countChanged: !existing };
  }

  async function deleteImage(id) {
    const cleanId = String(id || '').trim();
    if (!cleanId) return { ok: false, error: 'not_found' };
    const db = await openDb();
    const tx = db.transaction(STORE_IMAGES, 'readwrite');
    await idbReq(tx.objectStore(STORE_IMAGES).delete(cleanId));
    await txDone(tx);
    return { ok: true, id: cleanId };
  }

  async function clearFavorites(scope) {
    const target = scope === 'gif' || scope === 'image' ? scope : 'all';
    const stores =
      target === 'gif' ? [STORE_GIFS] : target === 'image' ? [STORE_IMAGES] : [STORE_GIFS, STORE_IMAGES];
    const db = await openDb();
    const tx = db.transaction(stores, 'readwrite');
    for (const storeName of stores) {
      await idbReq(tx.objectStore(storeName).clear());
    }
    await txDone(tx);
    return { ok: true, scope: target };
  }

  root.IGCMFavorites = {
    DB_NAME,
    MAX_GIFS,
    MAX_IMAGES,
    MAX_IMAGE_BYTES,
    bytesToBase64,
    decodeBase64,
    sniffImageMime,
    listGifs,
    hasGif,
    saveGif,
    deleteGif,
    listImages,
    getImage,
    hasImage,
    saveImage,
    deleteImage,
    clearFavorites,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
