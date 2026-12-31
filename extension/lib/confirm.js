(function (root) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  let activeClose = null;

  const TONE_ICONS = {
    danger: [
      ['path', { d: 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z' }],
      ['line', { x1: 12, y1: 9, x2: 12, y2: 13 }],
      ['line', { x1: 12, y1: 17, x2: 12.01, y2: 17 }],
    ],
    warn: [
      ['circle', { cx: 12, cy: 12, r: 10 }],
      ['line', { x1: 12, y1: 8, x2: 12, y2: 12 }],
      ['line', { x1: 12, y1: 16, x2: 12.01, y2: 16 }],
    ],
    default: [
      ['circle', { cx: 12, cy: 12, r: 10 }],
      ['line', { x1: 12, y1: 16, x2: 12, y2: 12 }],
      ['line', { x1: 12, y1: 8, x2: 12.01, y2: 8 }],
    ],
  };

  function makeSvg(paths, size) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    const s = String(size || 16);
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

  function isOpen() {
    return typeof activeClose === 'function';
  }

  function open(options) {
    if (typeof activeClose === 'function') {
      activeClose(false);
    }
    const opts = options && typeof options === 'object' ? options : {};
    const tone = opts.tone === 'danger' || opts.tone === 'warn' ? opts.tone : 'default';
    const titleText = String(opts.title || '').trim();
    const messageText = String(opts.message || '').trim();
    const confirmLabel = String(opts.confirmText || 'Confirm').trim();
    const cancelLabel = String(opts.cancelText || 'Cancel').trim();
    const prevFocus = document.activeElement;

    return new Promise((resolve) => {
      let settled = false;

      const overlay = document.createElement('div');
      overlay.className = 'confirm-overlay';
      overlay.setAttribute('role', 'presentation');

      const dialog = document.createElement('div');
      dialog.className = 'confirm-dialog glass-panel';
      dialog.setAttribute('role', 'alertdialog');
      dialog.setAttribute('aria-modal', 'true');

      const titleId = 'iwm-confirm-title-' + Date.now();
      const descId = 'iwm-confirm-desc-' + Date.now();
      if (titleText) dialog.setAttribute('aria-labelledby', titleId);
      if (messageText) dialog.setAttribute('aria-describedby', descId);

      const head = document.createElement('div');
      head.className = 'confirm-head';

      const headMain = document.createElement('div');
      headMain.className = 'confirm-head-main';

      const iconWrap = document.createElement('span');
      iconWrap.className = 'confirm-icon tone-' + tone;
      iconWrap.appendChild(makeSvg(TONE_ICONS[tone] || TONE_ICONS.default, 16));
      headMain.appendChild(iconWrap);

      const titleEl = document.createElement('h3');
      titleEl.id = titleId;
      titleEl.className = 'confirm-title';
      titleEl.textContent = titleText || confirmLabel;
      headMain.appendChild(titleEl);
      head.appendChild(headMain);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'icon-btn round';
      closeBtn.setAttribute('aria-label', cancelLabel);
      closeBtn.appendChild(
        makeSvg(
          [
            ['line', { x1: 18, y1: 6, x2: 6, y2: 18 }],
            ['line', { x1: 6, y1: 6, x2: 18, y2: 18 }],
          ],
          14
        )
      );
      head.appendChild(closeBtn);
      dialog.appendChild(head);

      const body = document.createElement('div');
      body.className = 'confirm-body';
      const msgEl = document.createElement('p');
      msgEl.id = descId;
      msgEl.className = 'confirm-message';
      msgEl.textContent = messageText;
      body.appendChild(msgEl);
      dialog.appendChild(body);

      const foot = document.createElement('div');
      foot.className = 'confirm-foot';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-glass btn-sm';
      cancelBtn.textContent = cancelLabel;

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className =
        tone === 'danger' ? 'btn btn-danger btn-sm' : 'btn btn-ig btn-sm';
      confirmBtn.textContent = confirmLabel;

      foot.appendChild(cancelBtn);
      foot.appendChild(confirmBtn);
      dialog.appendChild(foot);
      overlay.appendChild(dialog);

      function cleanup(result) {
        if (settled) return;
        settled = true;
        if (activeClose === cleanup) activeClose = null;
        document.removeEventListener('keydown', onKeyDown, true);
        if (overlay.parentNode) overlay.remove();
        if (prevFocus && typeof prevFocus.focus === 'function' && prevFocus.isConnected) {
          prevFocus.focus();
        }
        resolve(Boolean(result));
      }

      function onKeyDown(e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cleanup(false);
        }
      }

      activeClose = cleanup;

      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) cleanup(false);
      });
      closeBtn.addEventListener('click', () => cleanup(false));
      cancelBtn.addEventListener('click', () => cleanup(false));
      confirmBtn.addEventListener('click', () => cleanup(true));
      document.addEventListener('keydown', onKeyDown, true);

      document.body.appendChild(overlay);
      cancelBtn.focus();
    });
  }

  root.IGCMConfirm = { open, isOpen };
})(typeof globalThis !== 'undefined' ? globalThis : self);
