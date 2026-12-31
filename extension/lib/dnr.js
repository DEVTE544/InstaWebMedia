(function (root) {
  'use strict';

  const RULE_IDS = [41001, 41002];
  let lastAppliedUserAgent = '';
  let dnrMutexTail = Promise.resolve();

  function headerRules(userAgent) {
    const requestHeaders = [
      { header: 'user-agent', operation: 'set', value: userAgent },
      { header: 'origin', operation: 'remove' },
      { header: 'cookie', operation: 'remove' },
      { header: 'sec-ch-ua', operation: 'remove' },
      { header: 'sec-ch-ua-mobile', operation: 'remove' },
      { header: 'sec-ch-ua-platform', operation: 'remove' },
      { header: 'sec-ch-ua-full-version-list', operation: 'remove' },
    ];
    const initiator = chrome.runtime.id;
    return [
      {
        id: RULE_IDS[0],
        priority: 1,
        action: { type: 'modifyHeaders', requestHeaders },
        condition: {
          urlFilter: '||i.instagram.com/',
          resourceTypes: ['xmlhttprequest'],
          initiatorDomains: [initiator],
        },
      },
      {
        id: RULE_IDS[1],
        priority: 1,
        action: { type: 'modifyHeaders', requestHeaders },
        condition: {
          urlFilter: '||b.i.instagram.com/',
          resourceTypes: ['xmlhttprequest'],
          initiatorDomains: [initiator],
        },
      },
    ];
  }

  async function applyHeaderRulesUnlocked(userAgent) {
    const targetUa =
      typeof userAgent === 'string' && userAgent.trim()
        ? userAgent
        : (root.IGCM_CONFIG && root.IGCM_CONFIG.USER_AGENT) || '';
    if (targetUa && targetUa === lastAppliedUserAgent) return;
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: RULE_IDS,
      addRules: headerRules(targetUa),
    });
    lastAppliedUserAgent = targetUa;
  }

  function applyAndroidHeaderRules(userAgent) {
    const next = dnrMutexTail.then(() => applyHeaderRulesUnlocked(userAgent));
    dnrMutexTail = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  // Deadlock-safe mutex guarding dynamic User-Agent rule switch + fetch() dispatch
  // so concurrent accounts bound to different API profiles never race headers.
  function withUserAgent(userAgent, fn) {
    const next = dnrMutexTail.then(async () => {
      try {
        await applyHeaderRulesUnlocked(userAgent);
        return await fn();
      } finally {
        // Keep mutex healthy even if fetch() throws, aborts, or rejects.
      }
    });
    dnrMutexTail = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  function resetCache() {
    lastAppliedUserAgent = '';
  }

  root.IGCMDnr = { applyAndroidHeaderRules, withUserAgent, resetCache, RULE_IDS };
})(typeof globalThis !== 'undefined' ? globalThis : self);
