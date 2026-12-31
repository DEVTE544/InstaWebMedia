(function (root) {
  'use strict';

  const SKIP = new Set([
    'user',
    'caption',
    'owner',
    'profile_pic_url',
  ]);

  function pickBestCandidate(candidates) {
    if (!Array.isArray(candidates) || !candidates.length) return null;
    let best = candidates[0];
    let bestScore = (best.width || 0) * (best.height || 0);
    for (let i = 1; i < candidates.length; i++) {
      const score = (candidates[i].width || 0) * (candidates[i].height || 0);
      if (score > bestScore) {
        best = candidates[i];
        bestScore = score;
      }
    }
    return best && best.url ? best : null;
  }

  const ALLOWED_COMMENT_MEDIA_HOSTS = [
    'cdninstagram.com',
    'fbcdn.net',
    'fbsbx.com',
    'giphy.com',
  ];

  function isLikelyCommentMediaCdnUrl(url) {
    if (typeof url !== 'string' || !url.trim()) return false;
    if (/t51\.(?:2885|82787)-19|profile_pic/i.test(url)) return false;
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      return ALLOWED_COMMENT_MEDIA_HOSTS.some((d) => host === d || host.endsWith('.' + d));
    } catch {
      return false;
    }
  }

  function isValidProfilePicUrl(url) {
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

  function fromMediaObject(media) {
    if (!media || typeof media !== 'object') return null;
    if (Array.isArray(media.video_versions) && media.video_versions.length) {
      const bestVid = pickBestCandidate(media.video_versions);
      const bestImg = pickBestCandidate(media.image_versions2 && media.image_versions2.candidates);
      if (bestVid) {
        return {
          type: 'video',
          url: bestVid.url,
          poster: bestImg && bestImg.url,
          width: bestVid.width,
          height: bestVid.height,
        };
      }
    }
    const bestImg = pickBestCandidate(media.image_versions2 && media.image_versions2.candidates);
    if (bestImg && isLikelyCommentMediaCdnUrl(bestImg.url)) {
      return { type: 'image', url: bestImg.url, width: bestImg.width, height: bestImg.height };
    }
    return null;
  }

  function isValidGiphyMediaId(id) {
    if (typeof id !== 'string') return false;
    const clean = id.trim();
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(clean)) return false;
    // Reject Meta's internal numeric-only 12-25 digit giphy_media_info.id values.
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

  function normalizeMediaSourceKey(url) {
    if (typeof url !== 'string' || !url.trim()) return '';
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== 'https:') return '';
      return parsed.origin + parsed.pathname;
    } catch {
      return '';
    }
  }

  function extractMediaFromCommentObj(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const primary = fromMediaObject(obj.media_comment_info && obj.media_comment_info.media);
    if (primary) return primary;
    const giphyInfo = obj.giphy_media_info;
    const giphy = giphyInfo && giphyInfo.images;
    if (giphy) {
      const slot = giphy.original || giphy.fixed_height || giphy.downsized;
      const rawGifMediaId = typeof giphyInfo.gif_media_id === 'string' ? giphyInfo.gif_media_id.trim() : '';
      const rawFallbackId = typeof giphyInfo.id === 'string' ? giphyInfo.id.trim() : '';
      const gifUrl = (giphy.original && giphy.original.url) || (slot && slot.url) || '';
      const webpUrl = (slot && slot.webp) || '';
      const mp4Url = (slot && slot.mp4) || '';
      const resolvedGiphyId = isValidGiphyMediaId(rawGifMediaId)
        ? rawGifMediaId
        : isValidGiphyMediaId(rawFallbackId)
          ? rawFallbackId
          : extractGiphyIdFromUrl(gifUrl || webpUrl || mp4Url);
      const base = {
        kind: 'gif',
        alt: 'GIF',
        title: typeof giphyInfo.title === 'string' ? giphyInfo.title.trim().slice(0, 120) : '',
        giphyMediaId: resolvedGiphyId,
        gifUrl,
        webpUrl,
        mp4Url,
        width: Math.max(0, parseInt(slot && slot.width, 10) || 0),
        height: Math.max(0, parseInt(slot && slot.height, 10) || 0),
      };
      if (slot && slot.url) return Object.assign(base, { type: 'image', url: slot.webp || slot.url });
      if (slot && slot.mp4) return Object.assign(base, { type: 'video', url: slot.mp4 });
    }
    const sticker = (obj.sticker_info && obj.sticker_info.url) || (obj.avatar_sticker_info && obj.avatar_sticker_info.url);
    if (sticker) return { type: 'image', url: sticker, alt: 'Sticker' };
    return fromMediaObject(obj);
  }

  function commentIdOf(obj) {
    const raw = obj && (obj.pk || obj.strong_id__ || obj.id);
    return raw ? String(raw).split('_')[0] : '';
  }

  function harvestComments(root, cache) {
    const stack = [root];
    let found = 0;
    while (stack.length) {
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object') continue;
      if (Array.isArray(cur)) {
        for (const item of cur) stack.push(item);
        continue;
      }
      const id = commentIdOf(cur);
      if (id && (cur.media_comment_info || cur.giphy_media_info || cur.text !== undefined)) {
        const media = extractMediaFromCommentObj(cur);
        if (media) {
          cache[id] = media;
          found += 1;
        }
      }
      for (const key of Object.keys(cur)) {
        if (SKIP.has(key)) continue;
        const val = cur[key];
        if (val && typeof val === 'object') stack.push(val);
      }
    }
    return found;
  }

  function parseNdjson(text) {
    const objs = [];
    if (!text) return objs;
    try {
      objs.push(JSON.parse(text));
      return objs;
    } catch {
      // NDJSON stream_comments
    }
    for (const line of String(text).split(/\n+/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        objs.push(JSON.parse(trimmed));
      } catch {
        // ignore partial lines
      }
    }
    return objs;
  }

  root.IGCMMedia = {
    extractMediaFromCommentObj,
    harvestComments,
    parseNdjson,
    commentIdOf,
    pickBestCandidate,
    isLikelyCommentMediaCdnUrl,
    isValidProfilePicUrl,
    normalizeMediaSourceKey,
    isValidGiphyMediaId,
    extractGiphyIdFromUrl,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
