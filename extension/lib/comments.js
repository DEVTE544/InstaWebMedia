(function (root) {
  'use strict';

  const CONFIG = root.IGCM_CONFIG;
  const Session = root.IGCMSession;
  const Api = root.IGCMApi;
  const Media = root.IGCMMedia;

  async function ingest(runtime, payloadText) {
    const objs = Media.parseNdjson(payloadText);
    let found = 0;
    for (const obj of objs) found += Media.harvestComments(obj, runtime.commentCache);
    await Session.saveRuntime(runtime);
    return { objs, found };
  }

  async function fetchPath(path) {
    const res = await Api.request(path, { method: 'GET' });
    if (!res.ok && !res.text) return res;
    const runtime = await Session.loadRuntime();
    if (res.json && (res.json.message === 'login_required' || res.json.message === 'challenge_required')) {
      runtime.blockedReason = 'token_expired';
      await Session.saveRuntime(runtime);
      return { ok: false, error: 'token_expired', status: res.status };
    }
    await ingest(runtime, res.text || '');
    return res;
  }

  async function getCommentMedia(mediaId, commentId, parentCommentId) {
    const runtime = await Session.loadRuntime();
    if (runtime.commentCache[commentId]) return { ok: true, media: runtime.commentCache[commentId] };
    const state = await Session.loadSessionState();
    if (!state.auth || !state.auth.bearer) return { ok: false, error: 'missing_token' };
    const settings = await Session.loadSettings();
    if (settings.paused) return { ok: false, error: 'paused' };
    if (runtime.blockedReason === 'token_expired') return { ok: false, error: 'token_expired' };

    const paths = [];
    if (parentCommentId && parentCommentId !== commentId) {
      paths.push(
        '/api/v1/media/' +
          encodeURIComponent(mediaId) +
          '/comments/' +
          encodeURIComponent(parentCommentId) +
          '/inline_child_comments/'
      );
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
      const res = await fetchPath(path);
      const latest = await Session.loadRuntime();
      if (latest.commentCache[commentId]) return { ok: true, media: latest.commentCache[commentId] };
      if (res && res.error === 'token_expired') return res;
      if (res && res.error === 'rate_limited') return res;
    }

    let pages = 0;
    let nextMinId = null;
    const first = await fetchPath(
      '/api/v1/media/' + encodeURIComponent(mediaId) + '/comments/?can_support_threading=true&permalink_enabled=true'
    );
    const firstJson = first && first.json;
    nextMinId = firstJson && (firstJson.next_min_id || firstJson.min_id);
    while (nextMinId && pages < CONFIG.MAX_PAGES_PER_POST) {
      pages += 1;
      const page = await fetchPath(
        '/api/v1/media/' +
          encodeURIComponent(mediaId) +
          '/comments/?can_support_threading=true&permalink_enabled=true&min_id=' +
          encodeURIComponent(typeof nextMinId === 'string' ? nextMinId : JSON.stringify(nextMinId))
      );
      const latest = await Session.loadRuntime();
      if (latest.commentCache[commentId]) return { ok: true, media: latest.commentCache[commentId] };
      nextMinId = page && page.json && (page.json.next_min_id || page.json.min_id);
      if (!nextMinId) break;
    }

    return { ok: false, error: 'not_found' };
  }

  root.IGCMComments = { getCommentMedia };
})(typeof globalThis !== 'undefined' ? globalThis : self);
