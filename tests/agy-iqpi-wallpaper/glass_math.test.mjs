/**
 * [INPUT]: depends on node:test, node:assert/strict, glass_math.mjs, page_runtime.mjs, and panel_ui.mjs of wallpaper_studio
 * [OUTPUT]: verifies wallpaper layer alpha math, sharp-wallpaper contract (no image blur), injected CSS/DOM contract (modals, secondary popovers/menus, CSS Color 4, light/dark themes), and panel HTML contract (host bridge, fine scrollbars, custom sliders)
 * [POS]: unit and contract test suite in tests/
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBackdropBlurPx,
  computeWallpaperLayers,
} from '../../plugins/agy-iqpi-wallpaper/sidecars/wallpaper_studio/glass_math.mjs';
import { buildInjectedScript } from '../../plugins/agy-iqpi-wallpaper/sidecars/wallpaper_studio/page_runtime.mjs';
import { renderPanelHtml } from '../../plugins/agy-iqpi-wallpaper/sidecars/wallpaper_studio/panel_ui.mjs';

test('computeWallpaperLayers handles extremes and returns no wallpaper-image blur fields', () => {
  const clearMax = computeWallpaperLayers(0, 100, 0);
  assert.equal(clearMax.scrimAlpha, 0);
  assert.equal(clearMax.panelBlurPx, 0);
  assert.deepEqual(Object.keys(clearMax).sort(), ['cardAlpha', 'panelBlurPx', 'popoverAlpha', 'scrimAlpha', 'sidebarAlpha']);
  assert.equal('bgBlurPx' in clearMax, false);
  assert.equal('edgeScale' in clearMax, false);

  const typical = computeWallpaperLayers(70, 80, 15);
  assert.ok(Math.abs(typical.scrimAlpha - 0.6882) < 1e-4);
  assert.ok(Math.abs(typical.sidebarAlpha - 0.164) < 1e-4);
  assert.ok(Math.abs(typical.panelBlurPx - 4.3) < 1e-6);

  const opaque = computeWallpaperLayers(70, 0, 50);
  assert.ok(opaque.scrimAlpha > 0.95 && opaque.scrimAlpha <= 1);
  assert.equal(opaque.panelBlurPx, 0);

  let prevScrim = -1;
  for (let dim = 0; dim <= 100; dim += 5) {
    const cur = computeWallpaperLayers(dim, 80, 15);
    assert.ok(cur.scrimAlpha >= prevScrim);
    prevScrim = cur.scrimAlpha;
  }

  let prevTransScrim = 2;
  for (let trans = 0; trans <= 100; trans += 5) {
    const cur = computeWallpaperLayers(50, trans, 15);
    assert.ok(cur.scrimAlpha <= prevTransScrim);
    prevTransScrim = cur.scrimAlpha;
  }
});

test('panel blur curve maps expected breakpoints cleanly', () => {
  assert.equal(computeBackdropBlurPx(50, 0), 0);
  assert.equal(computeBackdropBlurPx(0, 50), 0);
  assert.equal(computeBackdropBlurPx(50, 50), 12);
  assert.equal(computeBackdropBlurPx(100, 80), 28);
});

test('injected runtime targets Antigravity 2.41 opaque layers, keeps wallpaper sharp, and omits decorative box rules', () => {
  const script = buildInjectedScript(123456);
  for (const required of ['.agy-shell', '.agy-inset-shell', '.bg-sidebar.h-full', '--shell-canvas', 'iqpi-wp-scrim', "img.style.filter = 'none'", '[data-side-panel-body]']) {
    assert.ok(script.includes(required), `missing required selector/token: ${required}`);
  }
  for (const forbidden of ['[data-testid="agent-response"]', 'gold-leaf', 'panelGap', '[role="banner"]', 'bgBlurPx', 'edgeScale']) {
    assert.ok(!script.includes(forbidden), `unexpected rule found: ${forbidden}`);
  }
});

test('panel html uses host bridge, fine scrollbars, custom sliders, light/dark normal mode tokens, and no legacy gold palette', () => {
  const html = renderPanelHtml();
  for (const required of ['/preload.js', '::-webkit-scrollbar-thumb', '::-webkit-scrollbar-button', '::-webkit-slider-thumb', 'data-wp-mode']) {
    assert.ok(html.includes(required), `missing panel token: ${required}`);
  }
  for (const required of ['--wp-muted', '--wp-hint', 'var(--secondary-foreground', 'var(--foreground', 'var(--foreground, #f2f2f5)', '--wp-bg-fallback', '@media (prefers-color-scheme: light)', '@media (prefers-color-scheme: dark)']) {
    assert.ok(html.includes(required), `missing namespaced token: ${required}`);
  }
  assert.ok(!/^\s*color-scheme:\s*dark;/m.test(html.split('@media')[0]), ':root must not hardcode color-scheme: dark');
  for (const forbidden of ['#d7a74f', '#e5bf74', 'chkGold', 'rngGap', 'accentSeg', '--muted:', 'var(--muted)']) {
    assert.ok(!html.includes(forbidden), `unexpected legacy token: ${forbidden}`);
  }
  for (const crossOsToken of ['inpUploadFiles', 'manualFolderRow', 'cdpHintBanner', '无法读取']) {
    assert.ok(html.includes(crossOsToken), `missing cross-platform panel token: ${crossOsToken}`);
  }
});

test('injected runtime preserves transparent shells while restoring native background color for inverted controls', () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevGetComputedStyle = globalThis.getComputedStyle;

  const elements = new Map();
  const makeNode = (id = '') => ({
    id,
    textContent: '',
    style: {},
    attrs: new Map(),
    classList: { contains: (cls) => cls === 'dark' },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    removeAttribute(k) { this.attrs.delete(k); },
    hasAttribute(k) { return this.attrs.has(k); },
    getAttribute(k) { return this.attrs.get(k) ?? null; },
    appendChild(child) {
      if (child?.id) elements.set(child.id, child);
      return child;
    },
    insertBefore(child) {
      if (child?.id) elements.set(child.id, child);
      return child;
    },
    remove() {
      if (this.id) elements.delete(this.id);
    },
  });

  const htmlEl = makeNode('__html');
  const bodyEl = makeNode('__body');
  const headEl = makeNode('__head');

  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: true }),
  };
  globalThis.document = {
    documentElement: htmlEl,
    body: bodyEl,
    head: headEl,
    createElement: () => makeNode(),
    getElementById: (id) => elements.get(id) ?? null,
  };
  globalThis.getComputedStyle = () => ({
    getPropertyValue: (name) => (name === '--background' ? '#121316' : ''),
  });

  try {
    const status = new Function(`return ${buildInjectedScript(999999)}`)();
    assert.equal(status, 'installed');
    globalThis.__iqpiWallpaperRuntime.applyState({
      mode: 'wallpaper',
      effectiveDim: 70,
      glass: { transparency: 80, blur: 15 },
    });
    const styleEl = elements.get('iqpi-wp-style');
    assert.ok(styleEl, 'expected iqpi-wp-style element');
    const css = styleEl.textContent;
    assert.ok(css.includes('.agy-shell') && css.includes('--background: transparent !important;'));
    assert.ok(css.includes('html[data-iqpi-mode="wallpaper"] .bg-foreground,'));
    assert.ok(css.includes('html[data-iqpi-mode="wallpaper"] .text-background,'));
    assert.ok(css.includes('html[data-iqpi-mode="wallpaper"] .group\\/option:hover .group-hover\\/option\\:text-background,'));
    assert.ok(css.includes('--background: #121316 !important;'));
    assert.ok(css.includes('--color-background: #121316 !important;'));
    assert.ok(css.includes('html[data-iqpi-mode="wallpaper"] #agy-capsule-host,'));
    assert.ok(css.includes('html[data-iqpi-mode="wallpaper"] [data-agy-capsule-main],'));
    assert.ok(css.includes('html[data-iqpi-mode="wallpaper"] [data-agy-capsule-subagent]'));
    assert.ok(css.includes('--card: rgba(16, 17, 22, 0.8800) !important;'));
  } finally {
    try { globalThis.__iqpiWallpaperRuntime?.cleanup?.(); } catch {}
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.getComputedStyle = prevGetComputedStyle;
  }
});

test('injected runtime renders balanced frosted secondary modals in dark and light modes with inverted-control rule after overlays', () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevGetComputedStyle = globalThis.getComputedStyle;

  let isDarkTheme = true;
  const elements = new Map();
  const makeNode = (id = '') => ({
    id,
    textContent: '',
    style: {},
    attrs: new Map(),
    classList: {
      contains: (cls) => (isDarkTheme ? cls === 'dark' : cls === 'light'),
    },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    removeAttribute(k) { this.attrs.delete(k); },
    hasAttribute(k) { return this.attrs.has(k); },
    getAttribute(k) { return this.attrs.get(k) ?? null; },
    appendChild(child) {
      if (child?.id) elements.set(child.id, child);
      return child;
    },
    insertBefore(child) {
      if (child?.id) elements.set(child.id, child);
      return child;
    },
    remove() {
      if (this.id) elements.delete(this.id);
    },
  });

  const htmlEl = makeNode('__html');
  const bodyEl = makeNode('__body');
  const headEl = makeNode('__head');

  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: isDarkTheme }),
  };
  globalThis.document = {
    documentElement: htmlEl,
    body: bodyEl,
    head: headEl,
    createElement: () => makeNode(),
    getElementById: (id) => elements.get(id) ?? null,
  };
  globalThis.getComputedStyle = () => ({
    getPropertyValue: (name) => (name === '--background' ? (isDarkTheme ? '#121316' : '#ffffff') : ''),
  });

  try {
    const status = new Function(`return ${buildInjectedScript(999997)}`)();
    assert.equal(status, 'installed');

    // Dark mode (transparency=80, blur=15)
    isDarkTheme = true;
    globalThis.__iqpiWallpaperRuntime.applyState({
      mode: 'wallpaper',
      effectiveDim: 70,
      glass: { transparency: 80, blur: 15 },
    });
    const darkCss = elements.get('iqpi-wp-style')?.textContent || '';
    assert.ok(darkCss.includes('rgba(16, 17, 22, 0.768)'));
    assert.ok(darkCss.includes('blur(16px) saturate(140%) !important;'));
    assert.ok(darkCss.includes('rgba(6, 7, 10, 0.44)'));
    assert.ok(darkCss.includes('blur(5px) !important;'));
    assert.ok(darkCss.includes('[data-slot="dialog-content"]:not([data-iqpi-modal-backdrop="1"])'));
    assert.ok(darkCss.includes('[data-radix-dialog-content]:not([data-iqpi-modal-backdrop="1"])'));
    assert.ok(darkCss.includes('dialog::backdrop'));
    assert.ok(!darkCss.includes('html[data-iqpi-mode="wallpaper"] [role="menu"],'));
    assert.ok(!darkCss.includes('html[data-iqpi-mode="wallpaper"] [role="listbox"],'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-radix-popper-content-wrapper] > [role="menu"],'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-radix-popper-content-wrapper] > [role="listbox"],'));

    const bgIdx = darkCss.indexOf('html[data-iqpi-mode="wallpaper"] .bg-background,');
    const bdIdx = darkCss.indexOf('html[data-iqpi-mode="wallpaper"] [data-iqpi-modal-backdrop="1"],');
    const sfIdx = darkCss.indexOf('html[data-iqpi-mode="wallpaper"] [data-iqpi-modal-surface="1"],');
    const fgIdx = darkCss.indexOf('html[data-iqpi-mode="wallpaper"] .bg-foreground,');
    const capIdx = darkCss.indexOf('html[data-iqpi-mode="wallpaper"] #agy-capsule-host,');
    assert.ok(bgIdx >= 0 && bdIdx >= 0 && sfIdx >= 0 && fgIdx >= 0 && capIdx >= 0);
    assert.ok(bgIdx < bdIdx && bdIdx < sfIdx && sfIdx < fgIdx && fgIdx < capIdx);

    // Light mode (transparency=80, blur=15)
    isDarkTheme = false;
    htmlEl.removeAttribute('data-iqpi-mode');
    globalThis.__iqpiWallpaperRuntime.applyState({
      mode: 'wallpaper',
      effectiveDim: 70,
      glass: { transparency: 80, blur: 15 },
    });
    const lightCss = elements.get('iqpi-wp-style')?.textContent || '';
    assert.ok(lightCss.includes('rgba(248, 248, 250, 0.848)'));
    assert.ok(lightCss.includes('rgba(15, 23, 42, 0.24)'));
    assert.ok(lightCss.includes('--card: rgba(255, 255, 255, 0.416) !important;'));
    assert.ok(lightCss.includes('--popover: rgba(248, 248, 250, 0.768) !important;'));
    assert.ok(lightCss.includes('--card-border: rgba(15, 23, 42, 0.10) !important;'));
    assert.ok(lightCss.includes('background-color: rgba(244, 245, 248, 0.164) !important;'));
    assert.ok(lightCss.includes('background-color: rgba(240, 242, 247, 0.416) !important;'));
    assert.ok(lightCss.includes('rgba(255, 255, 255, 0.536)'));
    assert.ok(lightCss.includes('blur(24px) saturate(165%) !important;'));

    // Secondary popover (airy composer-matched glass), overlay .bg-foreground protection, inner .bg-popover reset, tooltip/toast, sticky .bg-background rules in dark mode
    assert.ok(darkCss.includes('rgba(24, 26, 34, 0.456)'));
    assert.ok(darkCss.includes('blur(24px) saturate(165%) !important;'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [popover]:not(.bg-foreground),'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-slot="popover-content"]:not(.bg-foreground),'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-slot="dropdown-menu-content"]:not(.bg-foreground),'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-slot="select-content"]:not(.bg-foreground),'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-slot="context-menu-content"]:not(.bg-foreground),'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-slot="hover-card-content"]:not(.bg-foreground)'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-radix-popper-content-wrapper] > .bg-foreground:is([role="menu"], [role="listbox"])'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-iqpi-popover-surface="1"]:not([data-iqpi-modal-backdrop="1"]):not(.bg-foreground),'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] .bg-popover:where(:not([data-iqpi-modal-backdrop="1"]):not(.bg-foreground):not(svg):not([data-slot*="arrow"]):not([data-radix-arrow])),'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-radix-popper-content-wrapper] > [data-side]:not([role="tooltip"]):not([data-slot="tooltip-content"]):not([data-iqpi-modal-backdrop="1"]):not(.bg-foreground),'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-floating-ui-portal] > [role="menu"]:not([data-iqpi-modal-backdrop="1"]):not(.bg-foreground),'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-floating-ui-portal] > [role="listbox"]:not([data-iqpi-modal-backdrop="1"]):not(.bg-foreground),'));
    assert.ok(!darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-floating-ui-portal] [role="menu"]'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-slot="dropdown-menu-sub-content"]:not([data-iqpi-modal-backdrop="1"]):not(.bg-foreground),'));
    const modalSlotIdx = darkCss.indexOf('html[data-iqpi-mode="wallpaper"] [data-slot="dialog-content"]:not([data-iqpi-modal-backdrop="1"]),');
    const popSlotIdx = darkCss.indexOf('html[data-iqpi-mode="wallpaper"] [data-slot="popover-content"]:not([data-iqpi-modal-backdrop="1"]):not(.bg-foreground),');
    const popSurfIdx = darkCss.indexOf('html[data-iqpi-mode="wallpaper"] .bg-popover:where(');
    const popResetNeedle = 'html[data-iqpi-mode="wallpaper"] [data-iqpi-popover-surface="1"] .bg-popover:not([data-iqpi-popover-surface="1"]):not([popover]):not([data-slot*="sub-content"]):not([role="menu"]):not([role="listbox"]):not([data-slot*="content"]):not([data-radix-menu-content]):not([data-radix-select-content]):not([data-radix-popover-content]),';
    const popResetIdx = darkCss.indexOf(popResetNeedle);
    assert.ok(modalSlotIdx >= 0 && popSlotIdx > modalSlotIdx && popSurfIdx >= 0 && popResetIdx > popSurfIdx);
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-slot="tooltip-content"]:not(.bg-foreground),'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-sonner-toast]:not(.bg-foreground)'));
    assert.ok(!darkCss.includes('[data-iqpi-popover-surface="1"] .sticky.bg-background'));
    assert.ok(darkCss.includes('html[data-iqpi-mode="wallpaper"] [data-iqpi-modal-surface="1"] .sticky.bg-background,'));

    // Opaque mode (transparency=0, blur=50)
    isDarkTheme = true;
    globalThis.__iqpiWallpaperRuntime.applyState({
      mode: 'wallpaper',
      effectiveDim: 70,
      glass: { transparency: 0, blur: 50 },
    });
    const opaqueCss = elements.get('iqpi-wp-style')?.textContent || '';
    assert.ok(opaqueCss.includes('backdrop-filter: none !important;'));
    assert.ok(opaqueCss.includes('-webkit-backdrop-filter: none !important;'));
    assert.ok(!opaqueCss.includes('blur('));
  } finally {
    try { globalThis.__iqpiWallpaperRuntime?.cleanup?.(); } catch {}
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.getComputedStyle = prevGetComputedStyle;
  }
});

test('floating overlay tagger handles wrappers, nested/transparent backdrops, excluded roles, fade-in modals, and observer debounce', () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevMutationObserver = globalThis.MutationObserver;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;

  const elementsById = new Map();
  let observerDisconnected = false;
  let observerInstance = null;
  let nextTimerId = 1;
  const activeTimers = new Map();
  const scheduledDelays = [];

  globalThis.setTimeout = (fn, delay = 0) => {
    const id = nextTimerId++;
    scheduledDelays.push(delay);
    activeTimers.set(id, { fn, delay });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    activeTimers.delete(id);
  };

  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
      observerInstance = this;
    }
    observe() {
      observerDisconnected = false;
    }
    disconnect() {
      observerDisconnected = true;
    }
  }

  const makeMockEl = ({
    id = '',
    tagName = 'DIV',
    classes = [],
    attrs = {},
    cs = {},
    rect = { width: 0, height: 0 },
  } = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    if (classes.length > 0 && !attrMap.has('class')) {
      attrMap.set('class', classes.join(' '));
    }
    const el = {
      nodeType: 1,
      id,
      tagName,
      classList: { contains: (c) => classes.includes(c) },
      children: [],
      parentNode: null,
      textContent: '',
      style: {},
      _cs: {
        display: 'block',
        visibility: 'visible',
        pointerEvents: 'auto',
        opacity: '1',
        position: 'static',
        zIndex: '0',
        backgroundColor: 'transparent',
        borderTopWidth: '0px',
        borderTopColor: 'transparent',
        borderRightWidth: '0px',
        borderRightColor: 'transparent',
        borderBottomWidth: '0px',
        borderBottomColor: 'transparent',
        borderLeftWidth: '0px',
        borderLeftColor: 'transparent',
        boxShadow: 'none',
        borderTopLeftRadius: '0px',
        borderTopRightRadius: '0px',
        borderBottomRightRadius: '0px',
        borderBottomLeftRadius: '0px',
        ...cs,
      },
      _rect: rect,
      setAttribute(k, v) { attrMap.set(k, String(v)); },
      removeAttribute(k) { attrMap.delete(k); },
      hasAttribute(k) { return attrMap.has(k); },
      getAttribute(k) { return attrMap.get(k) ?? null; },
      appendChild(child) {
        child.parentNode = el;
        el.children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      insertBefore(child) {
        child.parentNode = el;
        el.children.unshift(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      remove() {
        if (el.id) elementsById.delete(el.id);
        if (el.parentNode) {
          el.parentNode.children = el.parentNode.children.filter((c) => c !== el);
        }
      },
      getBoundingClientRect() {
        return el._rect;
      },
      contains(target) {
        if (!target) return false;
        let cur = target;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      matches(selector) {
        return selector.split(',').map((s) => s.trim()).some((part) => {
          if (!part) return false;
          if (part.includes('>')) {
            const [parentSel, childSel] = part.split('>').map((s) => s.trim());
            return Boolean(el.parentNode?.matches(parentSel)) && el.matches(childSel);
          }
          if (part === '*') return true;
          if (part.startsWith('.')) return classes.includes(part.slice(1));
          if (part.startsWith('#')) return el.id === part.slice(1);
          const m = /^\[([^=\]*]+)(\*)?(?:="([^"]*)")?\]$/.exec(part);
          if (m) {
            const val = el.getAttribute(m[1]);
            if (m[3] === undefined) return val !== null;
            if (val === null) return false;
            return m[2] === '*' ? val.includes(m[3]) : val === m[3];
          }
          return String(el.tagName || '').toUpperCase() === part.toUpperCase();
        });
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (cur.matches(selector)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
    };
    if (id) elementsById.set(id, el);
    return el;
  };

  const htmlEl = makeMockEl({ id: '__html', tagName: 'HTML', classes: ['dark'] });
  const headEl = makeMockEl({ id: '__head', tagName: 'HEAD' });
  const bodyEl = makeMockEl({ id: '__body', tagName: 'BODY' });

  const outerAncestor = makeMockEl({
    classes: ['fixed'],
    cs: { position: 'fixed', zIndex: '10', backgroundColor: 'rgb(16, 17, 22)' },
    rect: { width: 1400, height: 900 },
  });
  const rootEl = makeMockEl({
    id: 'root',
    cs: { position: 'relative', zIndex: '1' },
    rect: { width: 1400, height: 900 },
  });
  const shellEl = makeMockEl({
    classes: ['agy-shell', 'fixed'],
    cs: { position: 'fixed', zIndex: '40', backgroundColor: 'rgb(16, 17, 22)' },
    rect: { width: 600, height: 500 },
  });
  rootEl.appendChild(shellEl);
  outerAncestor.appendChild(rootEl);

  const wpBackdrop = makeMockEl({
    id: 'iqpi-wp-backdrop',
    classes: ['fixed'],
    cs: { position: 'fixed', zIndex: '0', pointerEvents: 'none' },
    rect: { width: 1400, height: 900 },
  });

  // 1. Transparent horizontal wrapper (1350x380) around rounded/bordered modal card
  const modalBackdrop1 = makeMockEl({
    classes: ['fixed', 'inset-0'],
    cs: { position: 'fixed', zIndex: '50', backgroundColor: 'rgba(0, 0, 0, 0.45)' },
    rect: { width: 1400, height: 900 },
  });
  const transparentHorizontalWrap = makeMockEl({
    cs: { position: 'relative', backgroundColor: 'transparent' },
    rect: { width: 1350, height: 380 },
  });
  const roundedModalCard = makeMockEl({
    classes: ['bg-background'],
    cs: {
      position: 'relative',
      backgroundColor: 'transparent',
      borderTopLeftRadius: '12px',
      borderTopWidth: '1px',
      borderTopColor: 'rgba(255, 255, 255, 0.14)',
      boxShadow: '0 24px 48px rgba(0, 0, 0, 0.5)',
    },
    rect: { width: 480, height: 320 },
  });
  transparentHorizontalWrap.appendChild(roundedModalCard);
  modalBackdrop1.appendChild(transparentHorizontalWrap);

  // 2. pointer-events: none centering wrapper must not block BFS to inner card
  const modalBackdrop2 = makeMockEl({
    classes: ['fixed', 'inset-0'],
    cs: { position: 'fixed', zIndex: '52', backgroundColor: 'rgba(0, 0, 0, 0.4)' },
    rect: { width: 1400, height: 900 },
  });
  const peNoneCenterWrap = makeMockEl({
    cs: { position: 'relative', pointerEvents: 'none', backgroundColor: 'rgba(20, 20, 24, 0.9)' },
    rect: { width: 460, height: 300 },
  });
  const innerPeAutoCard = makeMockEl({
    cs: { position: 'relative', pointerEvents: 'auto', borderTopLeftRadius: '10px' },
    rect: { width: 440, height: 280 },
  });
  peNoneCenterWrap.appendChild(innerPeAutoCard);
  modalBackdrop2.appendChild(peNoneCenterWrap);

  // 3. Nested full-viewport fixed inset-0 layers must not double-tag backdrop
  const nestedOuterBackdrop = makeMockEl({
    classes: ['fixed', 'inset-0'],
    cs: { position: 'fixed', zIndex: '54', backgroundColor: 'rgba(0, 0, 0, 0.4)' },
    rect: { width: 1400, height: 900 },
  });
  const nestedInnerBackdrop = makeMockEl({
    classes: ['fixed', 'inset-0'],
    cs: { position: 'fixed', zIndex: '55', backgroundColor: 'rgba(0, 0, 0, 0.3)' },
    rect: { width: 1400, height: 900 },
  });
  const nestedInnerCard = makeMockEl({
    cs: { position: 'relative', backgroundColor: 'rgb(28, 30, 36)' },
    rect: { width: 400, height: 260 },
  });
  nestedInnerBackdrop.appendChild(nestedInnerCard);
  nestedOuterBackdrop.appendChild(nestedInnerBackdrop);

  // 4. Transparent click-away full-viewport layer with no painted bg and no modal card
  const clickAwayLayer = makeMockEl({
    classes: ['fixed', 'inset-0'],
    cs: { position: 'fixed', zIndex: '48', backgroundColor: 'transparent' },
    rect: { width: 1400, height: 900 },
  });
  const tinyPopover = makeMockEl({
    cs: { position: 'relative', backgroundColor: 'rgb(30, 32, 38)' },
    rect: { width: 120, height: 40 },
  });
  clickAwayLayer.appendChild(tinyPopover);

  // 5. Excluded nodes with painted surfaces & fixed positioning must stay untagged
  const excludedFixedSpecs = [
    { classes: ['bg-sidebar', 'fixed'] },
    { classes: ['fixed'], attrs: { 'data-side-panel-body': '' } },
    { classes: ['surface-composer-card', 'fixed'] },
    { classes: ['fixed'], attrs: { role: 'alert' } },
    { classes: ['fixed'], attrs: { role: 'region' } },
    { classes: ['fixed'], attrs: { role: 'tooltip' } },
    { classes: ['fixed'], attrs: { role: 'status' } },
  ].map((spec) =>
    makeMockEl({
      classes: spec.classes,
      attrs: spec.attrs || {},
      cs: { position: 'fixed', zIndex: '80', backgroundColor: 'rgb(24, 26, 32)', borderTopLeftRadius: '10px' },
      rect: { width: 320, height: 140 },
    })
  );

  // 6. opacity: 0 fade-in modal must still be tagged on mount
  const fadeInModal = makeMockEl({
    classes: ['fixed'],
    cs: { position: 'fixed', zIndex: '60', opacity: '0', borderTopLeftRadius: '12px' },
    rect: { width: 420, height: 240 },
  });

  // 7. Full-viewport element matching both backdrop & semantic dialog keeps backdrop only
  const fullScreenDialogBackdrop = makeMockEl({
    classes: ['fixed', 'inset-0'],
    attrs: { role: 'dialog' },
    cs: { position: 'fixed', zIndex: '65', backgroundColor: 'rgba(10, 12, 16, 0.5)' },
    rect: { width: 1400, height: 900 },
  });

  bodyEl.appendChild(wpBackdrop);
  bodyEl.appendChild(outerAncestor);
  bodyEl.appendChild(modalBackdrop1);
  bodyEl.appendChild(modalBackdrop2);
  bodyEl.appendChild(nestedOuterBackdrop);
  bodyEl.appendChild(clickAwayLayer);
  for (const excluded of excludedFixedSpecs) {
    bodyEl.appendChild(excluded);
  }
  bodyEl.appendChild(fadeInModal);
  bodyEl.appendChild(fullScreenDialogBackdrop);

  const walkDescendants = (root) => {
    const out = [];
    const visit = (node) => {
      for (const child of node.children) {
        out.push(child);
        visit(child);
      }
    };
    visit(root);
    return out;
  };

  globalThis.MutationObserver = MockMutationObserver;
  globalThis.window = {
    innerWidth: 1400,
    innerHeight: 900,
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: true }),
    getComputedStyle: (el) => el?._cs || { display: 'block', visibility: 'visible', pointerEvents: 'auto', opacity: '1', position: 'static', zIndex: '0' },
  };
  globalThis.document = {
    documentElement: htmlEl,
    body: bodyEl,
    head: headEl,
    createElement: (tag) => makeMockEl({ tagName: String(tag || 'DIV').toUpperCase() }),
    getElementById: (id) => elementsById.get(id) ?? null,
    querySelector: (selector) => walkDescendants(bodyEl).find((n) => n.matches(selector)) ?? null,
    querySelectorAll: (selector) => walkDescendants(bodyEl).filter((n) => n.matches(selector)),
  };
  globalThis.getComputedStyle = globalThis.window.getComputedStyle;

  try {
    const status = new Function(`return ${buildInjectedScript(999998)}`)();
    assert.equal(status, 'installed');

    globalThis.__iqpiWallpaperRuntime.applyState({
      mode: 'wallpaper',
      effectiveDim: 70,
      glass: { transparency: 80, blur: 15 },
    });

    assert.ok(observerInstance, 'expected MutationObserver to be initialized');
    assert.equal(observerDisconnected, false);

    // 1. Transparent wrapper skipped, inner rounded/bordered modal card tagged
    assert.equal(modalBackdrop1.getAttribute('data-iqpi-modal-backdrop'), '1');
    assert.equal(transparentHorizontalWrap.getAttribute('data-iqpi-modal-surface'), null);
    assert.equal(roundedModalCard.getAttribute('data-iqpi-modal-surface'), '1');

    // 2. pointer-events: none wrapper skipped, inner card tagged
    assert.equal(modalBackdrop2.getAttribute('data-iqpi-modal-backdrop'), '1');
    assert.equal(peNoneCenterWrap.getAttribute('data-iqpi-modal-surface'), null);
    assert.equal(innerPeAutoCard.getAttribute('data-iqpi-modal-surface'), '1');

    // 3. Nested full-viewport backdrop not double-tagged, inner card tagged
    assert.equal(nestedOuterBackdrop.getAttribute('data-iqpi-modal-backdrop'), '1');
    assert.equal(nestedInnerBackdrop.getAttribute('data-iqpi-modal-backdrop'), null);
    assert.equal(nestedInnerCard.getAttribute('data-iqpi-modal-surface'), '1');

    // 4. Transparent click-away full-viewport layer not tagged
    assert.equal(clickAwayLayer.getAttribute('data-iqpi-modal-backdrop'), null);
    assert.equal(clickAwayLayer.getAttribute('data-iqpi-modal-surface'), null);

    // 5. Excluded nodes & shells stay untagged
    for (const protectedNode of [outerAncestor, rootEl, shellEl, wpBackdrop, ...excludedFixedSpecs]) {
      assert.equal(protectedNode.getAttribute('data-iqpi-modal-backdrop'), null);
      assert.equal(protectedNode.getAttribute('data-iqpi-modal-surface'), null);
    }

    // 6. opacity: 0 fade-in modal tagged on mount
    assert.equal(fadeInModal.getAttribute('data-iqpi-modal-surface'), '1');

    // 7. Same element matching backdrop & surface keeps backdrop only
    assert.equal(fullScreenDialogBackdrop.getAttribute('data-iqpi-modal-backdrop'), '1');
    assert.equal(fullScreenDialogBackdrop.getAttribute('data-iqpi-modal-surface'), null);

    // 8. MutationObserver ignores text-node mutations and debounces 120ms on element additions
    const timerCountBefore = scheduledDelays.length;
    observerInstance.cb([{ type: 'childList', addedNodes: [{ nodeType: 3 }], removedNodes: [] }]);
    assert.equal(scheduledDelays.length, timerCountBefore);

    const lateMountedModal = makeMockEl({
      classes: ['fixed'],
      cs: { position: 'fixed', zIndex: '72', backgroundColor: 'rgb(28, 30, 36)' },
      rect: { width: 340, height: 210 },
    });
    bodyEl.appendChild(lateMountedModal);
    observerInstance.cb([{ type: 'childList', addedNodes: [lateMountedModal], removedNodes: [] }]);
    assert.equal(scheduledDelays.length, timerCountBefore + 1);
    assert.equal(scheduledDelays.at(-1), 120);
    assert.equal(lateMountedModal.getAttribute('data-iqpi-modal-surface'), null);
    for (const [, entry] of Array.from(activeTimers.entries())) {
      entry.fn();
    }
    activeTimers.clear();
    assert.equal(lateMountedModal.getAttribute('data-iqpi-modal-surface'), '1');

    // solid_black clears tags and disconnects observer
    globalThis.__iqpiWallpaperRuntime.applyState({
      mode: 'solid_black',
      effectiveDim: 70,
      glass: { transparency: 80, blur: 15 },
    });
    assert.equal(observerDisconnected, true);
    assert.equal(modalBackdrop1.getAttribute('data-iqpi-modal-backdrop'), null);
    assert.equal(roundedModalCard.getAttribute('data-iqpi-modal-surface'), null);
    assert.equal(fadeInModal.getAttribute('data-iqpi-modal-surface'), null);
    assert.equal(lateMountedModal.getAttribute('data-iqpi-modal-surface'), null);

    // Re-enter wallpaper mode and verify cleanup() also clears tags and disconnects observer
    globalThis.__iqpiWallpaperRuntime.applyState({
      mode: 'wallpaper',
      effectiveDim: 70,
      glass: { transparency: 80, blur: 15 },
    });
    assert.equal(observerDisconnected, false);
    assert.equal(fadeInModal.getAttribute('data-iqpi-modal-surface'), '1');

    globalThis.__iqpiWallpaperRuntime.cleanup();
    assert.equal(observerDisconnected, true);
    assert.equal(fadeInModal.getAttribute('data-iqpi-modal-surface'), null);
    assert.equal(modalBackdrop1.getAttribute('data-iqpi-modal-backdrop'), null);
  } finally {
    try { globalThis.__iqpiWallpaperRuntime?.cleanup?.(); } catch {}
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.getComputedStyle = prevGetComputedStyle;
    globalThis.MutationObserver = prevMutationObserver;
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  }
});

test('floating popover tagger covers slash menus, CSS Color 4, small menus, non-Radix portals, nested deduplication, attribute observer, false-positive boundaries, and cleanup', () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevMutationObserver = globalThis.MutationObserver;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  const prevDateNow = Date.now;

  const elementsById = new Map();
  let observerInstance = null;
  let observeOptions = null;
  let nextTimerId = 1;
  let mockNow = 1000;
  const activeTimers = new Map();
  const scheduledDelays = [];

  Date.now = () => mockNow;
  globalThis.setTimeout = (fn, delay = 0) => {
    const id = nextTimerId++;
    scheduledDelays.push(delay);
    activeTimers.set(id, { fn, delay });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    activeTimers.delete(id);
  };

  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
      observerInstance = this;
    }
    observe(_target, options) {
      observeOptions = options;
    }
    disconnect() {}
  }

  const makeMockEl = ({
    id = '',
    tagName = 'DIV',
    classes = [],
    attrs = {},
    cs = {},
    rect = { width: 0, height: 0 },
  } = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    if (classes.length > 0 && !attrMap.has('class')) {
      attrMap.set('class', classes.join(' '));
    }
    const el = {
      nodeType: 1,
      id,
      tagName,
      classList: { contains: (c) => classes.includes(c) },
      get attributes() {
        return Array.from(attrMap, ([name, value]) => ({ name, value }));
      },
      children: [],
      parentNode: null,
      textContent: '',
      style: {},
      _cs: {
        display: 'block',
        visibility: 'visible',
        pointerEvents: 'auto',
        opacity: '1',
        position: 'static',
        zIndex: '0',
        backgroundColor: 'transparent',
        borderTopWidth: '0px',
        borderTopColor: 'transparent',
        borderRightWidth: '0px',
        borderRightColor: 'transparent',
        borderBottomWidth: '0px',
        borderBottomColor: 'transparent',
        borderLeftWidth: '0px',
        borderLeftColor: 'transparent',
        boxShadow: 'none',
        borderTopLeftRadius: '0px',
        borderTopRightRadius: '0px',
        borderBottomRightRadius: '0px',
        borderBottomLeftRadius: '0px',
        ...cs,
      },
      _rect: rect,
      setAttribute(k, v) { attrMap.set(k, String(v)); },
      removeAttribute(k) { attrMap.delete(k); },
      hasAttribute(k) { return attrMap.has(k); },
      getAttribute(k) { return attrMap.get(k) ?? null; },
      appendChild(child) {
        child.parentNode = el;
        el.children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      insertBefore(child) {
        child.parentNode = el;
        el.children.unshift(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      remove() {
        if (el.id) elementsById.delete(el.id);
        if (el.parentNode) {
          el.parentNode.children = el.parentNode.children.filter((c) => c !== el);
        }
      },
      getBoundingClientRect() {
        return el._rect;
      },
      contains(target) {
        if (!target) return false;
        let cur = target;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      matches(selector) {
        return selector.split(',').map((s) => s.trim()).some((part) => {
          if (!part) return false;
          if (part.includes('>')) {
            const segments = part.split('>').map((s) => s.trim());
            let cur = el;
            for (let i = segments.length - 1; i >= 0; i--) {
              if (!cur || !cur.matches(segments[i])) return false;
              cur = cur.parentNode;
            }
            return true;
          }
          if (part === '*') return true;
          if (part.startsWith('.')) return classes.includes(part.slice(1));
          if (part.startsWith('#')) return el.id === part.slice(1);
          const m = /^\[([^=\]*]+)(\*)?(?:="([^"]*)")?\]$/.exec(part);
          if (m) {
            const val = el.getAttribute(m[1]);
            if (m[3] === undefined) return val !== null;
            if (val === null) return false;
            return m[2] === '*' ? val.includes(m[3]) : val === m[3];
          }
          return String(el.tagName || '').toUpperCase() === part.toUpperCase();
        });
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (cur.matches(selector)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
    };
    if (id) elementsById.set(id, el);
    return el;
  };

  const htmlEl = makeMockEl({ id: '__html', tagName: 'HTML', classes: ['dark'] });
  const headEl = makeMockEl({ id: '__head', tagName: 'HEAD' });
  const bodyEl = makeMockEl({ id: '__body', tagName: 'BODY' });

  const rootEl = makeMockEl({ id: 'root', cs: { position: 'relative' }, rect: { width: 1400, height: 900 } });
  const shellEl = makeMockEl({ classes: ['agy-shell'], cs: { position: 'relative' }, rect: { width: 1400, height: 900 } });
  const composerForm = makeMockEl({
    tagName: 'FORM',
    classes: ['absolute', 'bg-background', 'rounded-xl'],
    cs: { position: 'absolute', zIndex: '20', backgroundColor: 'rgb(20, 22, 28)', borderTopLeftRadius: '12px' },
    rect: { width: 680, height: 120 },
  });
  const composerCard = makeMockEl({
    classes: ['surface-composer-card'],
    cs: { position: 'relative', backgroundColor: 'rgb(18, 19, 24)' },
    rect: { width: 680, height: 120 },
  });
  const composerBox = makeMockEl({ classes: ['relative'], cs: { position: 'relative' }, rect: { width: 680, height: 120 } });
  composerForm.appendChild(composerCard);
  composerForm.appendChild(composerBox);
  shellEl.appendChild(composerForm);
  rootEl.appendChild(shellEl);
  bodyEl.appendChild(rootEl);

  // 1a. Direct absolute slash menu with .bg-background + rounded-md (6px) + oklch border
  const slashMenuDirect = makeMockEl({
    classes: ['absolute', 'bg-background', 'rounded-md'],
    cs: {
      position: 'absolute',
      zIndex: '50',
      backgroundColor: 'transparent',
      borderTopWidth: '1px',
      borderTopColor: 'oklch(0.92 0.01 250 / 0.14)',
      borderTopLeftRadius: '6px',
    },
    rect: { width: 280, height: 180 },
  });
  composerBox.appendChild(slashMenuDirect);

  // 1b. Transparent absolute pb-2 wrapper (depth 3 penetration) + inner .bg-background card
  const slashMenuOuterWrap = makeMockEl({
    classes: ['absolute', 'pb-2'],
    cs: { position: 'absolute', zIndex: '50', backgroundColor: 'transparent' },
    rect: { width: 320, height: 170 },
  });
  const slashMenuDepth1 = makeMockEl({ cs: { position: 'relative' }, rect: { width: 320, height: 162 } });
  const slashMenuDepth2 = makeMockEl({ cs: { position: 'relative' }, rect: { width: 320, height: 162 } });
  const slashMenuInnerCard = makeMockEl({
    classes: ['bg-background', 'rounded-xl'],
    cs: {
      position: 'relative',
      backgroundColor: 'transparent',
      borderTopWidth: '1px',
      borderTopColor: 'color(srgb 1 1 1 / 0.16)',
      borderTopLeftRadius: '12px',
    },
    rect: { width: 320, height: 162 },
  });
  slashMenuDepth2.appendChild(slashMenuInnerCard);
  slashMenuDepth1.appendChild(slashMenuDepth2);
  slashMenuOuterWrap.appendChild(slashMenuDepth1);
  composerBox.appendChild(slashMenuOuterWrap);

  // 1c. Shadow-only absolute menus with z-index: auto (1 item & 0 items)
  const shadowSingleItemMenu = makeMockEl({
    classes: ['absolute'],
    cs: {
      position: 'absolute',
      zIndex: 'auto',
      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
      borderTopLeftRadius: '8px',
    },
    rect: { width: 240, height: 42 },
  });
  shadowSingleItemMenu.appendChild(makeMockEl({ attrs: { role: 'option' }, rect: { width: 220, height: 30 } }));
  const shadowEmptyStateMenu = makeMockEl({
    classes: ['absolute'],
    cs: {
      position: 'absolute',
      zIndex: 'auto',
      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
      borderTopLeftRadius: '8px',
    },
    rect: { width: 240, height: 40 },
  });
  composerBox.appendChild(shadowSingleItemMenu);
  composerBox.appendChild(shadowEmptyStateMenu);

  // 2. CSS Color 4 transparent vs nested color-mix & utility alpha/theme checks
  const transparentColor4Box = makeMockEl({
    classes: ['absolute'],
    cs: {
      position: 'absolute',
      zIndex: '30',
      backgroundColor: 'color-mix(in oklab, rgb(0 0 0 / 0) 100%, transparent)',
      borderTopWidth: '1px',
      borderTopColor: 'oklch(0.9 0 0 / 0%)',
    },
    rect: { width: 240, height: 100 },
  });
  const nestedColorMixMenu = makeMockEl({
    classes: ['absolute'],
    cs: {
      position: 'absolute',
      zIndex: '30',
      backgroundColor: 'color-mix(in oklab, color-mix(in srgb, white 50%, transparent) 40%, transparent)',
      borderTopLeftRadius: '8px',
    },
    rect: { width: 220, height: 90 },
  });
  const zeroOpacityUtilityBox = makeMockEl({
    classes: ['absolute', 'bg-background/0', 'bg-popover/0.0'],
    cs: { position: 'absolute', zIndex: '30', backgroundColor: 'transparent' },
    rect: { width: 220, height: 90 },
  });
  const lightOnlyUtilityBox = makeMockEl({
    classes: ['absolute', 'light:bg-background'],
    cs: { position: 'absolute', zIndex: '30', backgroundColor: 'transparent' },
    rect: { width: 220, height: 90 },
  });
  const darkOnlyUtilityBox = makeMockEl({
    classes: ['absolute', 'dark:bg-background'],
    cs: { position: 'absolute', zIndex: '30', backgroundColor: 'transparent' },
    rect: { width: 220, height: 90 },
  });
  const radiusOnlyTransparentFixed = makeMockEl({
    classes: ['fixed'],
    cs: { position: 'fixed', zIndex: '25', backgroundColor: 'transparent', borderTopLeftRadius: '10px' },
    rect: { width: 200, height: 80 },
  });
  composerBox.appendChild(transparentColor4Box);
  composerBox.appendChild(nestedColorMixMenu);
  composerBox.appendChild(zeroOpacityUtilityBox);
  composerBox.appendChild(lightOnlyUtilityBox);
  composerBox.appendChild(darkOnlyUtilityBox);
  bodyEl.appendChild(radiusOnlyTransparentFixed);

  // 3. Small fixed dropdown menu (160x72, z-index: 20) & larger fixed `/` menu with [role="option"] (must be popover, not modal)
  const smallFixedDropdown = makeMockEl({
    classes: ['fixed'],
    cs: {
      position: 'fixed',
      zIndex: '20',
      backgroundColor: 'oklch(0.2 0.01 250 / 0.92)',
      borderTopLeftRadius: '8px',
    },
    rect: { width: 160, height: 72 },
  });
  const fixedSlashMenuWithOption = makeMockEl({
    classes: ['fixed', 'bg-background'],
    cs: {
      position: 'fixed',
      zIndex: '50',
      backgroundColor: 'rgb(20, 22, 28)',
      borderTopLeftRadius: '10px',
    },
    rect: { width: 420, height: 220 },
  });
  fixedSlashMenuWithOption.appendChild(makeMockEl({ attrs: { role: 'option' }, rect: { width: 400, height: 34 } }));
  bodyEl.appendChild(smallFixedDropdown);
  bodyEl.appendChild(fixedSlashMenuWithOption);

  // 4. Non-Radix portals, data-side, sub-content, .bg-popover, and Dialog with inner absolute slash menu
  const floatingUiPortal = makeMockEl({ attrs: { 'data-floating-ui-portal': '' } });
  const floatingUiMenu = makeMockEl({
    attrs: { role: 'menu' },
    cs: { position: 'relative', backgroundColor: 'transparent' },
    rect: { width: 200, height: 140 },
  });
  const floatingUiNonMenuCard = makeMockEl({
    classes: ['fixed'],
    cs: { position: 'fixed', zIndex: '50', backgroundColor: 'rgb(22, 24, 30)', borderTopLeftRadius: '10px' },
    rect: { width: 320, height: 180 },
  });
  floatingUiPortal.appendChild(floatingUiMenu);
  floatingUiPortal.appendChild(floatingUiNonMenuCard);
  bodyEl.appendChild(floatingUiPortal);

  const popperWrapper = makeMockEl({
    attrs: { 'data-radix-popper-content-wrapper': '' },
    cs: { position: 'fixed', zIndex: '50' },
    rect: { width: 220, height: 150 },
  });
  const popperSideCard = makeMockEl({
    classes: ['bg-popover'],
    attrs: { 'data-side': 'bottom' },
    cs: { position: 'relative', backgroundColor: 'transparent' },
    rect: { width: 220, height: 150 },
  });
  const nestedInnerBg = makeMockEl({
    classes: ['absolute', 'bg-background'],
    cs: { position: 'absolute', zIndex: '10', backgroundColor: 'oklch(0.22 0 0)' },
    rect: { width: 180, height: 90 },
  });
  const nestedInnerListbox = makeMockEl({
    classes: ['bg-popover'],
    attrs: { role: 'listbox' },
    cs: { position: 'relative', backgroundColor: 'transparent' },
    rect: { width: 180, height: 80 },
  });
  const nestedSubMenu = makeMockEl({
    classes: ['absolute', 'bg-popover'],
    attrs: { 'data-slot': 'dropdown-menu-sub-content' },
    cs: { position: 'absolute', zIndex: '60', backgroundColor: 'oklch(0.22 0 0)' },
    rect: { width: 170, height: 110 },
  });
  popperSideCard.appendChild(nestedInnerBg);
  popperSideCard.appendChild(nestedInnerListbox);
  popperSideCard.appendChild(nestedSubMenu);
  popperWrapper.appendChild(popperSideCard);
  bodyEl.appendChild(popperWrapper);

  const modalWithMenu = makeMockEl({
    classes: ['fixed'],
    attrs: { role: 'dialog' },
    cs: { position: 'fixed', zIndex: '55', backgroundColor: 'rgb(20, 22, 28)', borderTopLeftRadius: '12px' },
    rect: { width: 520, height: 420 },
  });
  const dialogSlashMenu = makeMockEl({
    classes: ['absolute', 'bg-background'],
    cs: { position: 'absolute', zIndex: '30', backgroundColor: 'oklch(0.2 0 0)' },
    rect: { width: 240, height: 130 },
  });
  const dialogShadowMenu = makeMockEl({
    classes: ['absolute'],
    cs: { position: 'absolute', zIndex: 'auto', boxShadow: '0 8px 20px rgba(0, 0, 0, 0.45)', borderTopLeftRadius: '8px' },
    rect: { width: 210, height: 90 },
  });
  modalWithMenu.appendChild(dialogSlashMenu);
  modalWithMenu.appendChild(dialogShadowMenu);
  bodyEl.appendChild(modalWithMenu);

  // 5. Inverted tooltip (.bg-foreground.text-background), standard tooltip, sidebar data-side, collapsible/accordion/tabs
  const invertedTooltip = makeMockEl({
    classes: ['fixed', 'bg-foreground', 'text-background'],
    attrs: { 'data-side': 'top', 'data-align': 'center', 'data-slot': 'popover-content' },
    cs: { position: 'fixed', zIndex: '80', backgroundColor: 'rgb(245, 245, 247)' },
    rect: { width: 150, height: 40 },
  });
  const sidebarDataSide = makeMockEl({
    classes: ['fixed'],
    attrs: { 'data-side': 'left', 'data-slot': 'sidebar' },
    cs: { position: 'fixed', zIndex: '20', backgroundColor: 'rgb(16, 17, 22)' },
    rect: { width: 260, height: 700 },
  });
  const radixCollapsible = makeMockEl({
    classes: ['absolute'],
    attrs: { 'data-radix-collapsible-content': '' },
    cs: { position: 'absolute', zIndex: '20', backgroundColor: 'transparent' },
    rect: { width: 260, height: 120 },
  });
  const radixAccordion = makeMockEl({
    classes: ['absolute'],
    attrs: { 'data-radix-accordion-content': '' },
    cs: { position: 'absolute', zIndex: '20', backgroundColor: 'transparent' },
    rect: { width: 260, height: 120 },
  });
  const radixTabs = makeMockEl({
    classes: ['absolute'],
    attrs: { 'data-radix-tabs-content': '' },
    cs: { position: 'absolute', zIndex: '20', backgroundColor: 'transparent' },
    rect: { width: 260, height: 120 },
  });
  const toastNode = makeMockEl({
    id: 'iqpi-wp-toast',
    tagName: 'DIV',
    cs: { position: 'fixed', zIndex: '2147483646' },
    rect: { width: 140, height: 32 },
  });
  const streamingSpan = makeMockEl({ tagName: 'SPAN', rect: { width: 80, height: 20 } });
  shellEl.appendChild(streamingSpan);
  bodyEl.appendChild(invertedTooltip);
  bodyEl.appendChild(sidebarDataSide);
  bodyEl.appendChild(radixCollapsible);
  bodyEl.appendChild(radixAccordion);
  bodyEl.appendChild(radixTabs);
  bodyEl.appendChild(toastNode);

  // 5. Tooltip inside popper wrapper must stay untagged
  const tooltipWrapper = makeMockEl({
    attrs: { 'data-radix-popper-content-wrapper': '' },
    cs: { position: 'fixed', zIndex: '70' },
    rect: { width: 130, height: 40 },
  });
  const tooltipNode = makeMockEl({
    attrs: { role: 'tooltip', 'data-side': 'top', 'data-slot': 'tooltip-content' },
    cs: { position: 'relative', backgroundColor: 'rgb(24, 24, 28)' },
    rect: { width: 130, height: 40 },
  });
  tooltipWrapper.appendChild(tooltipNode);
  bodyEl.appendChild(tooltipWrapper);

  // 6. False-positive boundaries (must remain untagged)
  const inlineListbox = makeMockEl({
    attrs: { role: 'listbox' },
    cs: { position: 'relative', backgroundColor: 'rgb(24, 26, 32)' },
    rect: { width: 280, height: 160 },
  });
  const floatingScrollBtn = makeMockEl({
    tagName: 'BUTTON',
    classes: ['fixed'],
    cs: { position: 'fixed', zIndex: '40', backgroundColor: 'rgb(30, 32, 38)', borderTopLeftRadius: '18px' },
    rect: { width: 36, height: 36 },
  });
  const floatingSingleBtnWrap = makeMockEl({
    classes: ['fixed'],
    cs: { position: 'fixed', zIndex: '40', backgroundColor: 'rgb(30, 32, 38)', borderTopLeftRadius: '18px' },
    rect: { width: 36, height: 36 },
  });
  const preBlock = makeMockEl({ tagName: 'PRE', rect: { width: 600, height: 220 } });
  const codeToolbar = makeMockEl({
    classes: ['absolute'],
    cs: { position: 'absolute', zIndex: '20', backgroundColor: 'rgb(28, 30, 36)', borderTopLeftRadius: '8px' },
    rect: { width: 140, height: 42 },
  });
  preBlock.appendChild(codeToolbar);
  const resizeHandle = makeMockEl({
    classes: ['absolute'],
    cs: { position: 'absolute', zIndex: '30', backgroundColor: 'rgba(255, 255, 255, 0.1)' },
    rect: { width: 6, height: 480 },
  });
  const fullScreenAbsoluteLayout = makeMockEl({
    classes: ['absolute', 'inset-0'],
    cs: { position: 'absolute', zIndex: '10', backgroundColor: 'rgb(18, 20, 26)' },
    rect: { width: 1400, height: 900 },
  });

  shellEl.appendChild(inlineListbox);
  shellEl.appendChild(floatingScrollBtn);
  shellEl.appendChild(floatingSingleBtnWrap);
  shellEl.appendChild(preBlock);
  shellEl.appendChild(resizeHandle);
  shellEl.appendChild(fullScreenAbsoluteLayout);

  // 7. Attribute-triggered late menu (initially display: none, later opened via data-state="open")
  const attrOpenedMenu = makeMockEl({
    classes: ['absolute', 'bg-background'],
    attrs: { 'data-state': 'closed', role: 'menu' },
    cs: { display: 'none', position: 'absolute', zIndex: '50', backgroundColor: 'oklch(0.2 0 0)' },
    rect: { width: 220, height: 140 },
  });
  composerBox.appendChild(attrOpenedMenu);

  const walkDescendants = (root) => {
    const out = [];
    const visit = (node) => {
      for (const child of node.children) {
        out.push(child);
        visit(child);
      }
    };
    visit(root);
    return out;
  };

  globalThis.MutationObserver = MockMutationObserver;
  globalThis.window = {
    innerWidth: 1400,
    innerHeight: 900,
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: true }),
    getComputedStyle: (el) => el?._cs || { display: 'block', visibility: 'visible', pointerEvents: 'auto', opacity: '1', position: 'static', zIndex: '0' },
  };
  globalThis.document = {
    documentElement: htmlEl,
    body: bodyEl,
    head: headEl,
    createElement: (tag) => makeMockEl({ tagName: String(tag || 'DIV').toUpperCase() }),
    getElementById: (id) => elementsById.get(id) ?? null,
    querySelector: (selector) => walkDescendants(bodyEl).find((n) => n.matches(selector)) ?? null,
    querySelectorAll: (selector) => walkDescendants(bodyEl).filter((n) => n.matches(selector)),
  };
  globalThis.getComputedStyle = globalThis.window.getComputedStyle;

  try {
    const status = new Function(`return ${buildInjectedScript(999996)}`)();
    assert.equal(status, 'installed');

    globalThis.__iqpiWallpaperRuntime.applyState({
      mode: 'wallpaper',
      effectiveDim: 70,
      glass: { transparency: 80, blur: 15 },
    });

    // Slash menus, depth-3 penetration, shadow-only 1/0-item menus, CSS Color 4 & portals
    assert.equal(slashMenuDirect.getAttribute('data-iqpi-popover-surface'), '1');
    assert.equal(slashMenuOuterWrap.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(slashMenuInnerCard.getAttribute('data-iqpi-popover-surface'), '1');
    assert.equal(shadowSingleItemMenu.getAttribute('data-iqpi-popover-surface'), '1');
    assert.equal(shadowEmptyStateMenu.getAttribute('data-iqpi-popover-surface'), '1');
    assert.equal(transparentColor4Box.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(nestedColorMixMenu.getAttribute('data-iqpi-popover-surface'), '1');
    assert.equal(zeroOpacityUtilityBox.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(lightOnlyUtilityBox.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(darkOnlyUtilityBox.getAttribute('data-iqpi-popover-surface'), '1');
    assert.equal(radiusOnlyTransparentFixed.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(composerForm.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(smallFixedDropdown.getAttribute('data-iqpi-popover-surface'), '1');
    assert.equal(fixedSlashMenuWithOption.getAttribute('data-iqpi-modal-surface'), null);
    assert.equal(fixedSlashMenuWithOption.getAttribute('data-iqpi-popover-surface'), '1');
    assert.equal(floatingUiMenu.getAttribute('data-iqpi-popover-surface'), '1');
    assert.equal(floatingUiNonMenuCard.getAttribute('data-iqpi-modal-surface'), null);
    assert.equal(floatingUiNonMenuCard.getAttribute('data-iqpi-popover-surface'), '1');
    assert.equal(popperWrapper.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(popperSideCard.getAttribute('data-iqpi-popover-surface'), '1');

    // Nested deduplication vs independent sub-menu vs Dialog inner absolute menus
    assert.equal(nestedInnerBg.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(nestedInnerListbox.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(nestedSubMenu.getAttribute('data-iqpi-popover-surface'), '1');
    assert.equal(modalWithMenu.getAttribute('data-iqpi-modal-surface'), '1');
    assert.equal(dialogSlashMenu.getAttribute('data-iqpi-popover-surface'), '1');
    assert.equal(dialogShadowMenu.getAttribute('data-iqpi-popover-surface'), '1');

    // Inverted tooltip, sidebar data-side, collapsible/accordion/tabs & false-positive boundaries stay untagged
    assert.equal(invertedTooltip.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(sidebarDataSide.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(radixCollapsible.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(radixAccordion.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(radixTabs.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(tooltipWrapper.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(tooltipNode.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(inlineListbox.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(floatingScrollBtn.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(floatingSingleBtnWrap.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(codeToolbar.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(resizeHandle.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(fullScreenAbsoluteLayout.getAttribute('data-iqpi-popover-surface'), null);

    // Observer ignores data-iqpi-*, #iqpi-wp-toast, and SPAN style/class mutations; maxWait=320ms prevents starvation
    assert.equal(observeOptions?.attributes, true);
    assert.ok(Array.isArray(observeOptions?.attributeFilter));
    assert.ok(observeOptions.attributeFilter.includes('data-state'));
    assert.equal(observeOptions.attributeFilter.some((a) => a.startsWith('data-iqpi-')), false);

    const timersBeforeIgnored = scheduledDelays.length;
    observerInstance.cb([{ type: 'attributes', target: slashMenuDirect, attributeName: 'data-iqpi-popover-surface' }]);
    observerInstance.cb([{ type: 'attributes', target: toastNode, attributeName: 'style' }]);
    observerInstance.cb([{ type: 'attributes', target: streamingSpan, attributeName: 'class' }]);
    assert.equal(scheduledDelays.length, timersBeforeIgnored);

    // Open menu via attribute mutation and test 120ms debounce + 320ms maxWait anti-starvation
    assert.equal(attrOpenedMenu.getAttribute('data-iqpi-popover-surface'), null);
    attrOpenedMenu._cs.display = 'block';
    attrOpenedMenu.setAttribute('data-state', 'open');
    mockNow = 1000;
    observerInstance.cb([{ type: 'attributes', target: attrOpenedMenu, attributeName: 'data-state' }]);
    assert.equal(scheduledDelays.length, timersBeforeIgnored + 1);
    assert.equal(scheduledDelays.at(-1), 120);
    assert.equal(attrOpenedMenu.getAttribute('data-iqpi-popover-surface'), null);

    mockNow = 1100;
    observerInstance.cb([{ type: 'attributes', target: attrOpenedMenu, attributeName: 'style' }]);
    assert.equal(attrOpenedMenu.getAttribute('data-iqpi-popover-surface'), null);

    mockNow = 1330; // >= 320ms since wait started at 1000ms -> forces immediate sync
    observerInstance.cb([{ type: 'attributes', target: attrOpenedMenu, attributeName: 'style' }]);
    assert.equal(attrOpenedMenu.getAttribute('data-iqpi-popover-surface'), '1');
    activeTimers.clear();

    // Light mode utility variant check: light:bg-background tagged, dark:bg-background untagged
    htmlEl.classList = { contains: (c) => c === 'light' };
    globalThis.__iqpiWallpaperRuntime.applyState({
      mode: 'wallpaper',
      effectiveDim: 70,
      glass: { transparency: 80, blur: 15 },
    });
    assert.equal(lightOnlyUtilityBox.getAttribute('data-iqpi-popover-surface'), '1');
    assert.equal(darkOnlyUtilityBox.getAttribute('data-iqpi-popover-surface'), null);
    htmlEl.classList = { contains: (c) => c === 'dark' };

    // solid_black clears popover tags
    globalThis.__iqpiWallpaperRuntime.applyState({
      mode: 'solid_black',
      effectiveDim: 70,
      glass: { transparency: 80, blur: 15 },
    });
    assert.equal(slashMenuDirect.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(slashMenuInnerCard.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(attrOpenedMenu.getAttribute('data-iqpi-popover-surface'), null);

    // normal mode clears popover tags
    globalThis.__iqpiWallpaperRuntime.applyState({
      mode: 'wallpaper',
      effectiveDim: 70,
      glass: { transparency: 80, blur: 15 },
    });
    assert.equal(slashMenuDirect.getAttribute('data-iqpi-popover-surface'), '1');
    globalThis.__iqpiWallpaperRuntime.applyState({
      mode: 'normal',
      effectiveDim: 70,
      glass: { transparency: 80, blur: 15 },
    });
    assert.equal(slashMenuDirect.getAttribute('data-iqpi-popover-surface'), null);

    // cleanup() clears popover tags
    globalThis.__iqpiWallpaperRuntime.applyState({
      mode: 'wallpaper',
      effectiveDim: 70,
      glass: { transparency: 80, blur: 15 },
    });
    assert.equal(slashMenuDirect.getAttribute('data-iqpi-popover-surface'), '1');
    globalThis.__iqpiWallpaperRuntime.cleanup();
    assert.equal(slashMenuDirect.getAttribute('data-iqpi-popover-surface'), null);
    assert.equal(nestedSubMenu.getAttribute('data-iqpi-popover-surface'), null);
  } finally {
    try { globalThis.__iqpiWallpaperRuntime?.cleanup?.(); } catch {}
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.getComputedStyle = prevGetComputedStyle;
    globalThis.MutationObserver = prevMutationObserver;
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
    Date.now = prevDateNow;
  }
});

test('MutationObserver fast-path schedules a single requestAnimationFrame before first paint for overlay menus and skips rAF for streaming spans', () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevMutationObserver = globalThis.MutationObserver;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;

  const elementsById = new Map();
  let observerInstance = null;
  let nextRafId = 1;
  const rafQueue = new Map();
  const timerCalls = [];

  globalThis.setTimeout = (fn, delay = 0) => {
    timerCalls.push(delay);
    return timerCalls.length;
  };
  globalThis.clearTimeout = () => {};

  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
      observerInstance = this;
    }
    observe() {}
    disconnect() {}
  }

  const makeMockEl = ({
    id = '',
    tagName = 'DIV',
    classes = [],
    attrs = {},
    cs = {},
    rect = { width: 0, height: 0 },
  } = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    if (classes.length > 0 && !attrMap.has('class')) {
      attrMap.set('class', classes.join(' '));
    }
    const el = {
      nodeType: 1,
      id,
      tagName,
      classList: { contains: (c) => classes.includes(c) },
      get attributes() {
        return Array.from(attrMap, ([name, value]) => ({ name, value }));
      },
      children: [],
      parentNode: null,
      textContent: '',
      style: {},
      _cs: {
        display: 'block',
        visibility: 'visible',
        pointerEvents: 'auto',
        opacity: '1',
        position: 'static',
        zIndex: '0',
        backgroundColor: 'transparent',
        borderTopWidth: '0px',
        borderTopColor: 'transparent',
        borderRightWidth: '0px',
        borderRightColor: 'transparent',
        borderBottomWidth: '0px',
        borderBottomColor: 'transparent',
        borderLeftWidth: '0px',
        borderLeftColor: 'transparent',
        boxShadow: 'none',
        borderTopLeftRadius: '0px',
        borderTopRightRadius: '0px',
        borderBottomRightRadius: '0px',
        borderBottomLeftRadius: '0px',
        ...cs,
      },
      _rect: rect,
      setAttribute(k, v) { attrMap.set(k, String(v)); },
      removeAttribute(k) { attrMap.delete(k); },
      hasAttribute(k) { return attrMap.has(k); },
      getAttribute(k) { return attrMap.get(k) ?? null; },
      appendChild(child) {
        child.parentNode = el;
        el.children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      insertBefore(child) {
        child.parentNode = el;
        el.children.unshift(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      remove() {
        if (el.id) elementsById.delete(el.id);
        if (el.parentNode) {
          el.parentNode.children = el.parentNode.children.filter((c) => c !== el);
        }
      },
      getBoundingClientRect() {
        return el._rect;
      },
      contains(target) {
        if (!target) return false;
        let cur = target;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      matches(selector) {
        return selector.split(',').map((s) => s.trim()).some((part) => {
          if (!part) return false;
          if (part.startsWith('.')) return classes.includes(part.slice(1));
          if (part.startsWith('#')) return el.id === part.slice(1);
          const m = /^\[([^=\]*]+)(\*)?(?:="([^"]*)")?\]$/.exec(part);
          if (m) {
            const val = el.getAttribute(m[1]);
            if (m[3] === undefined) return val !== null;
            if (val === null) return false;
            return m[2] === '*' ? val.includes(m[3]) : val === m[3];
          }
          return String(el.tagName || '').toUpperCase() === part.toUpperCase();
        });
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (cur.matches(selector)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
    };
    if (id) elementsById.set(id, el);
    return el;
  };

  const htmlEl = makeMockEl({ id: '__html', tagName: 'HTML', classes: ['dark'] });
  const headEl = makeMockEl({ id: '__head', tagName: 'HEAD' });
  const bodyEl = makeMockEl({ id: '__body', tagName: 'BODY' });
  const rootEl = makeMockEl({ id: 'root', cs: { position: 'relative' }, rect: { width: 1400, height: 900 } });
  const shellEl = makeMockEl({ classes: ['agy-shell'], cs: { position: 'relative' }, rect: { width: 1400, height: 900 } });
  rootEl.appendChild(shellEl);
  bodyEl.appendChild(rootEl);

  const walkDescendants = (root) => {
    const out = [];
    const visit = (node) => {
      for (const child of node.children) {
        out.push(child);
        visit(child);
      }
    };
    visit(root);
    return out;
  };

  globalThis.MutationObserver = MockMutationObserver;
  globalThis.window = {
    innerWidth: 1400,
    innerHeight: 900,
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame(cb) {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      rafQueue.delete(id);
    },
    getComputedStyle: (el) => el?._cs || { display: 'block', visibility: 'visible', pointerEvents: 'auto', opacity: '1', position: 'static', zIndex: '0' },
  };
  globalThis.document = {
    documentElement: htmlEl,
    body: bodyEl,
    head: headEl,
    createElement: (tag) => makeMockEl({ tagName: String(tag || 'DIV').toUpperCase() }),
    getElementById: (id) => elementsById.get(id) ?? null,
    querySelector: (selector) => walkDescendants(bodyEl).find((n) => n.matches(selector)) ?? null,
    querySelectorAll: (selector) => walkDescendants(bodyEl).filter((n) => n.matches(selector)),
  };
  globalThis.getComputedStyle = globalThis.window.getComputedStyle;

  try {
    const status = new Function(`return ${buildInjectedScript(999995)}`)();
    assert.equal(status, 'installed');

    globalThis.__iqpiWallpaperRuntime.applyState({
      mode: 'wallpaper',
      effectiveDim: 70,
      glass: { transparency: 80, blur: 15 },
    });

    // Streaming <span> addition must NOT schedule rAF
    const streamSpan = makeMockEl({ tagName: 'SPAN', rect: { width: 120, height: 24 } });
    shellEl.appendChild(streamSpan);
    observerInstance.cb([{ type: 'childList', addedNodes: [streamSpan], removedNodes: [] }]);
    assert.equal(rafQueue.size, 0);
    assert.equal(timerCalls.length, 1);
    timerCalls.length = 0;

    // Mounting an overlay menu schedules exactly ONE pre-first-paint rAF (deduped across same-frame mutations)
    const slashPopup = makeMockEl({
      classes: ['absolute', 'bg-background', 'z-50'],
      cs: { position: 'absolute', zIndex: '50', backgroundColor: 'transparent', borderTopLeftRadius: '10px' },
      rect: { width: 300, height: 180 },
    });
    const secondPopup = makeMockEl({
      classes: ['absolute', 'bg-background'],
      attrs: { role: 'listbox' },
      cs: { position: 'absolute', zIndex: '50', backgroundColor: 'transparent', borderTopLeftRadius: '10px' },
      rect: { width: 240, height: 120 },
    });
    shellEl.appendChild(slashPopup);
    shellEl.appendChild(secondPopup);
    observerInstance.cb([
      { type: 'childList', addedNodes: [slashPopup], removedNodes: [] },
      { type: 'childList', addedNodes: [secondPopup], removedNodes: [] },
    ]);
    assert.equal(rafQueue.size, 1);
    assert.equal(timerCalls.length, 0);

    // Run rAF callback -> both popovers tagged before first paint without waiting 120ms
    for (const [id, cb] of Array.from(rafQueue.entries())) {
      rafQueue.delete(id);
      cb();
    }
    assert.equal(slashPopup.getAttribute('data-iqpi-popover-surface'), '1');
    assert.equal(secondPopup.getAttribute('data-iqpi-popover-surface'), '1');
  } finally {
    try { globalThis.__iqpiWallpaperRuntime?.cleanup?.(); } catch {}
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.getComputedStyle = prevGetComputedStyle;
    globalThis.MutationObserver = prevMutationObserver;
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  }
});
