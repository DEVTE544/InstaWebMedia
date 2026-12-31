(function (root) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const MAX_VISIBLE = 3;

  const TONE_ICONS = {
    success: [
      ['circle', { cx: 12, cy: 12, r: 9 }],
      ['path', { d: 'M8.5 12.2l2.3 2.3 4.7-5' }],
    ],
    info: [
      ['circle', { cx: 12, cy: 12, r: 9 }],
      ['line', { x1: 12, y1: 11, x2: 12, y2: 16 }],
      ['line', { x1: 12, y1: 8, x2: 12.01, y2: 8 }],
    ],
    warn: [
      ['path', { d: 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z' }],
      ['line', { x1: 12, y1: 9, x2: 12, y2: 13 }],
      ['line', { x1: 12, y1: 17, x2: 12.01, y2: 17 }],
    ],
    error: [
      ['circle', { cx: 12, cy: 12, r: 9 }],
      ['line', { x1: 15, y1: 9, x2: 9, y2: 15 }],
      ['line', { x1: 9, y1: 9, x2: 15, y2: 15 }],
    ],
  };

  function ensureStack() {
    let stack = document.getElementById('toastStack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'toastStack';
      stack.className = 'toast-stack';
      stack.setAttribute('aria-live', 'polite');
      document.body.appendChild(stack);
    }
    return stack;
  }

  function makeToneIcon(tone) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.1');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const paths = TONE_ICONS[tone] || TONE_ICONS.info;
    for (const def of paths) {
      const node = document.createElementNS(SVG_NS, def[0]);
      for (const [k, v] of Object.entries(def[1])) node.setAttribute(k, String(v));
      svg.appendChild(node);
    }
    return svg;
  }

  function dismissToast(el) {
    if (!el || el.dataset.dismissed === '1') return;
    el.dataset.dismissed = '1';
    el.classList.remove('show');
    const noMotion = document.documentElement.classList.contains('no-motion');
    setTimeout(() => {
      if (el.parentNode) el.remove();
    }, noMotion ? 0 : 220);
  }

  function show(message, tone, options) {
    const text = String(message || '').trim();
    if (!text) return null;
    const safeTone = TONE_ICONS[tone] ? tone : 'info';
    const opts = options && typeof options === 'object' ? options : {};
    const duration = Number(opts.duration) > 0 ? Number(opts.duration) : safeTone === 'error' ? 3400 : 2600;
    const stack = ensureStack();

    while (stack.children.length >= MAX_VISIBLE) {
      stack.firstElementChild.remove();
    }

    const item = document.createElement('div');
    item.className = 'toast toast-' + safeTone;
    item.setAttribute('role', safeTone === 'error' ? 'alert' : 'status');
    item.setAttribute('aria-live', safeTone === 'error' ? 'assertive' : 'polite');

    const iconWrap = document.createElement('span');
    iconWrap.className = 'toast-icon';
    iconWrap.appendChild(makeToneIcon(safeTone));
    item.appendChild(iconWrap);

    const textEl = document.createElement('span');
    textEl.className = 'toast-text';
    textEl.textContent = text;
    item.appendChild(textEl);

    let timer = null;
    const startTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => dismissToast(item), duration);
    };

    item.addEventListener('click', () => {
      clearTimeout(timer);
      dismissToast(item);
    });
    item.addEventListener('mouseenter', () => clearTimeout(timer));
    item.addEventListener('mouseleave', startTimer);

    stack.appendChild(item);

    if (document.documentElement.classList.contains('no-motion')) {
      item.classList.add('show');
    } else {
      requestAnimationFrame(() => item.classList.add('show'));
    }
    startTimer();
    return item;
  }

  root.IGCMToast = { show };
})(typeof globalThis !== 'undefined' ? globalThis : self);
