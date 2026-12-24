(function (root) {
  'use strict';

  const SKIP = new Set([
    'user',
    'preview_child_comments',
    'child_comments',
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

  function isLikelyCommentMediaCdnUrl(url) {
    if (typeof url !== 'string' || !url.startsWith('http')) return false;
    if (/t51\.(?:2885|82787)-19|profile_pic/i.test(url)) return false;
    return /(?:cdninstagram\.com|fbcdn\.net|fbsbx\.com|giphy\.com)/i.test(url);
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

  function extractMediaFromCommentObj(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const primary = fromMediaObject(obj.media_comment_info && obj.media_comment_info.media);
    if (primary) return primary;
    const giphy = obj.giphy_media_info && obj.giphy_media_info.images;
    if (giphy) {
      const slot = giphy.original || giphy.fixed_height || giphy.downsized;
      if (slot && slot.url) return { type: 'image', url: slot.webp || slot.url, alt: 'GIF' };
      if (slot && slot.mp4) return { type: 'video', url: slot.mp4 };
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

  root.IGCMMedia = { extractMediaFromCommentObj, harvestComments, parseNdjson, commentIdOf };
})(typeof globalThis !== 'undefined' ? globalThis : self);
