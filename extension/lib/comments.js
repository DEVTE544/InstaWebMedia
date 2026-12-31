(function (root) {
  'use strict';

  const CONFIG = root.IGCM_CONFIG;
  const Session = root.IGCMSession;
  const Api = root.IGCMApi;
  const Media = root.IGCMMedia;

  function harvestOwnerId(mediaId, objs, runtime) {
    if (!mediaId || !Array.isArray(objs)) return;
    if (!runtime.mediaOwnerCache) runtime.mediaOwnerCache = {};
    if (runtime.mediaOwnerCache[mediaId]) return;
    for (const obj of objs) {
      if (!obj || typeof obj !== 'object') continue;
      const captionUser = obj.caption && obj.caption.user && (obj.caption.user.pk_id || obj.caption.user.strong_id__ || obj.caption.user.pk);
      if (captionUser && /^\d+$/.test(String(captionUser))) {
        runtime.mediaOwnerCache[mediaId] = String(captionUser);
        return;
      }
      const mediaUser = obj.media && obj.media.user && (obj.media.user.pk_id || obj.media.user.strong_id__ || obj.media.user.pk);
      if (mediaUser && /^\d+$/.test(String(mediaUser))) {
        runtime.mediaOwnerCache[mediaId] = String(mediaUser);
        return;
      }
    }
  }

  function extractCapabilityPatchFromMediaObj(mediaObj) {
    if (!mediaObj || typeof mediaObj !== 'object') return null;
    const patch = {};
    let found = false;
    if (mediaObj.comments_disabled === true || mediaObj.disable_caption_and_comment === true) {
      patch.commentsDisabled = true;
      patch.reason = 'comments_disabled';
      found = true;
    } else if (mediaObj.comments_disabled === false) {
      patch.commentsDisabled = false;
      found = true;
    }
    if (typeof mediaObj.commenting_disabled_for_viewer === 'boolean') {
      patch.commentingDisabledForViewer = mediaObj.commenting_disabled_for_viewer;
      if (mediaObj.commenting_disabled_for_viewer) patch.reason = 'comments_disabled';
      found = true;
    }
    if (typeof mediaObj.is_comments_gif_composer_enabled === 'boolean') {
      patch.gifDisabled = !mediaObj.is_comments_gif_composer_enabled;
      found = true;
    }
    // Intentionally ignore is_photo_comments_composer_enabled_for_author:
    // it reflects author eligibility and falsely disables Photo for viewers.
    return found ? patch : null;
  }

  // Opportunistically harvest unambiguous per-media capability flags without making extra requests.
  // Explicitly ignores comment.is_photo_comments_enabled_for_comment_author and
  // media.is_photo_comments_composer_enabled_for_author.
  function harvestMediaCapabilities(mediaId, objs, runtime, accountId) {
    const cleanId = String(mediaId || '').trim();
    if (!/^\d{10,25}$/.test(cleanId) || !Array.isArray(objs) || !runtime) return null;
    let latest = null;
    for (const obj of objs) {
      if (!obj || typeof obj !== 'object') continue;
      const candidates = [obj];
      if (obj.media && typeof obj.media === 'object') candidates.push(obj.media);
      if (Array.isArray(obj.items) && obj.items[0] && typeof obj.items[0] === 'object') {
        candidates.push(obj.items[0]);
      }
      if (Array.isArray(obj.medias) && obj.medias[0] && obj.medias[0].media_dict && typeof obj.medias[0].media_dict === 'object') {
        candidates.push(obj.medias[0].media_dict);
      }
      for (const candidate of candidates) {
        const patch = extractCapabilityPatchFromMediaObj(candidate);
        if (patch && typeof Session.applyMediaCapabilitiesPatch === 'function') {
          latest = Session.applyMediaCapabilitiesPatch(runtime, cleanId, patch, accountId);
        }
      }
    }
    return latest;
  }

  async function ingest(mediaId, payloadText, accountId) {
    const objs = Media.parseNdjson(payloadText);
    let found = 0;
    await Session.updateRuntime((runtime) => {
      for (const obj of objs) found += Media.harvestComments(obj, runtime.commentCache);
      harvestOwnerId(mediaId, objs, runtime);
      harvestMediaCapabilities(mediaId, objs, runtime, accountId);
    });
    return { objs, found };
  }

  async function fetchPath(accountId, mediaId, path) {
    const res = await Api.request(path, { method: 'GET', accountId });
    if (!res.ok && !res.text) return res;
    if (res.error === 'token_expired' || res.error === 'rate_limited') return res;
    await ingest(mediaId, res.text || '', accountId);
    return res;
  }

  async function fetchInlineChildComments(accountId, mediaId, commentId, parentCommentId) {
    const basePath =
      '/api/v1/media/' +
      encodeURIComponent(mediaId) +
      '/comments/' +
      encodeURIComponent(parentCommentId) +
      '/inline_child_comments/';
    const maxReplyPages = Number(CONFIG.MAX_REPLY_PAGES) > 0 ? Number(CONFIG.MAX_REPLY_PAGES) : 3;
    const seenCursors = new Set();

    let res = await fetchPath(accountId, mediaId, basePath);
    let latest = await Session.loadRuntime();
    if (latest.commentCache[commentId]) return { ok: true, media: latest.commentCache[commentId] };
    if (res && (res.error === 'token_expired' || res.error === 'rate_limited')) return res;

    let replyPages = 0;
    while (replyPages < maxReplyPages) {
      const json = res && res.json;
      const hasMore = Boolean(json && json.has_more_head_child_comments);
      const rawCursor = json && json.next_min_child_cursor;
      if (!hasMore || !rawCursor) break;
      const cursorStr = typeof rawCursor === 'string' ? rawCursor : JSON.stringify(rawCursor);
      if (!cursorStr || seenCursors.has(cursorStr)) break;
      seenCursors.add(cursorStr);
      replyPages += 1;

      res = await fetchPath(
        accountId,
        mediaId,
        basePath + '?min_id=' + encodeURIComponent(cursorStr)
      );
      latest = await Session.loadRuntime();
      if (latest.commentCache[commentId]) return { ok: true, media: latest.commentCache[commentId] };
      if (res && (res.error === 'token_expired' || res.error === 'rate_limited')) return res;
    }

    return null;
  }

  async function getCommentMedia(mediaId, commentId, parentCommentId) {
    const runtime = await Session.loadRuntime();
    if (runtime.commentCache[commentId]) return { ok: true, media: runtime.commentCache[commentId] };
    const viewer = await Session.resolveFeatureState('viewer');
    if (!viewer.active) {
      const errMap = {
        paused: 'paused',
        feature_disabled: 'feature_disabled',
        unassigned: 'missing_token',
        token_expired: 'token_expired',
        rate_limited: 'rate_limited',
      };
      return { ok: false, error: errMap[viewer.reason] || viewer.reason || 'missing_token' };
    }

    const accountId = viewer.accountId;
    const paths = [];
    if (parentCommentId && parentCommentId !== commentId) {
      const replyResult = await fetchInlineChildComments(accountId, mediaId, commentId, parentCommentId);
      if (replyResult) return replyResult;
      paths.push(
        '/api/v1/media/' +
          encodeURIComponent(mediaId) +
          '/comments/' +
          encodeURIComponent(parentCommentId) +
          '/child_comments/?can_support_threading=true&target_comment_id=' +
          encodeURIComponent(commentId)
      );
    }
    paths.push(
      '/api/v1/media/' +
        encodeURIComponent(mediaId) +
        '/comments/?can_support_threading=true&permalink_enabled=true&target_comment_id=' +
        encodeURIComponent(commentId)
    );
    paths.push(
      '/api/v1/media/' +
        encodeURIComponent(mediaId) +
        '/stream_comments/?can_support_threading=true'
    );

    for (const path of paths) {
      const res = await fetchPath(accountId, mediaId, path);
      const latest = await Session.loadRuntime();
      if (latest.commentCache[commentId]) return { ok: true, media: latest.commentCache[commentId] };
      if (res && (res.error === 'token_expired' || res.error === 'rate_limited')) return res;
    }

    let pages = 0;
    let nextMinId = null;
    const first = await fetchPath(
      accountId,
      mediaId,
      '/api/v1/media/' + encodeURIComponent(mediaId) + '/comments/?can_support_threading=true&permalink_enabled=true'
    );
    if (first && (first.error === 'token_expired' || first.error === 'rate_limited')) return first;
    const firstJson = first && first.json;
    nextMinId = firstJson && (firstJson.next_min_id || firstJson.min_id);
    while (nextMinId && pages < CONFIG.MAX_PAGES_PER_POST) {
      pages += 1;
      const page = await fetchPath(
        accountId,
        mediaId,
        '/api/v1/media/' +
          encodeURIComponent(mediaId) +
          '/comments/?can_support_threading=true&permalink_enabled=true&min_id=' +
          encodeURIComponent(typeof nextMinId === 'string' ? nextMinId : JSON.stringify(nextMinId))
      );
      const latest = await Session.loadRuntime();
      if (latest.commentCache[commentId]) return { ok: true, media: latest.commentCache[commentId] };
      if (page && (page.error === 'token_expired' || page.error === 'rate_limited')) return page;
      nextMinId = page && page.json && (page.json.next_min_id || page.json.min_id);
      if (!nextMinId) break;
    }

    return { ok: false, error: 'not_found' };
  }

  root.IGCMComments = {
    getCommentMedia,
    harvestMediaCapabilities,
    extractCapabilityPatchFromMediaObj,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
