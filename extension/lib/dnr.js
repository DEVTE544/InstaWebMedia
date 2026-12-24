(function (root) {
  'use strict';

  const RULE_IDS = [41001, 41002];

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

  async function applyAndroidHeaderRules(userAgent) {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: RULE_IDS,
      addRules: headerRules(userAgent),
    });
  }

  root.IGCMDnr = { applyAndroidHeaderRules, RULE_IDS };
})(typeof globalThis !== 'undefined' ? globalThis : self);
