/**
 * [INPUT]: depends on getBrowserMathSource from ./glass_math.mjs
 * [OUTPUT]: exports buildInjectedScript(instanceTs) to mount pure full-window sharp wallpaper (no image blur), dimming scrim, translucent shells with frosted side panels, frosted secondary modals/overlays/popovers with dynamic fixed & absolute overlay tagging (including CSS Color 4 & Tailwind v4), light/dark theme consistency, fine scrollbars, inverted control background color preservation, and keyboard shortcuts in Antigravity
 * [POS]: browser-side runtime builder within wallpaper_studio, evaluated in Antigravity main window by cdp_injector.mjs
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { getBrowserMathSource } from './glass_math.mjs';

function iqpiBrowserMain(INSTANCE_TS) {
  const GLOBAL_KEY = '__iqpiWallpaperRuntime';
  const BACKDROP_ID = 'iqpi-wp-backdrop';
  const IMG_ID = 'iqpi-wp-img';
  const SCRIM_ID = 'iqpi-wp-scrim';
  const STYLE_ID = 'iqpi-wp-style';
  const TOAST_ID = 'iqpi-wp-toast';
  const MODAL_BACKDROP_ATTR = 'data-iqpi-modal-backdrop';
  const MODAL_SURFACE_ATTR = 'data-iqpi-modal-surface';
  const POPOVER_SURFACE_ATTR = 'data-iqpi-popover-surface';
  const PREV = globalThis[GLOBAL_KEY];
  if (PREV && PREV.instanceTs > INSTANCE_TS) return 'superseded';
  if (PREV && typeof PREV.cleanup === 'function') {
    try { PREV.cleanup(); } catch {}
  }

  let currentImageKey = '';
  let currentImageUrl = '';
  let lastPayload = null;
  let toastTimer = 0;
  let overlayObserver = null;
  let overlayTimer = 0;
  let overlayRafId = 0;
  let overlayWaitStartAt = 0;
  const pendingActions = [];
  let cachedNativeBg = { isDark: true, color: '' };

  function detectIsDarkTheme() {
    const root = document.documentElement;
    const body = document.body;
    if (root?.classList?.contains('dark') || body?.classList?.contains('dark')) return true;
    if (root?.classList?.contains('light') || body?.classList?.contains('light')) return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;
  }

  function readNativeBackground() {
    const isDark = detectIsDarkTheme();
    const fallback = isDark ? '#101010' : '#ffffff';
    if (!document.documentElement.hasAttribute('data-iqpi-mode')) {
      try {
        const target = document.body || document.documentElement;
        const raw = getComputedStyle(target).getPropertyValue('--background').trim();
        const lowered = raw.toLowerCase().replace(/\s+/g, '');
        if (raw && !/[;{}]/.test(raw) && lowered !== 'transparent' && lowered !== 'rgba(0,0,0,0)') {
          cachedNativeBg = { isDark, color: raw };
          return raw;
        }
      } catch {}
    }
    if (cachedNativeBg.color && cachedNativeBg.isDark === isDark) {
      return cachedNativeBg.color;
    }
    return fallback;
  }
  readNativeBackground();

  function showToast(text) {
    let el = document.getElementById(TOAST_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = TOAST_ID;
      document.body.appendChild(el);
    }
    el.textContent = String(text || '');
    el.style.opacity = '1';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      const node = document.getElementById(TOAST_ID);
      if (node) node.style.opacity = '0';
    }, 1800);
  }

  function onKeyDown(ev) {
    if (!ev.altKey || !ev.shiftKey || ev.ctrlKey || ev.metaKey) return;
    const code = ev.code || '';
    if (code === 'KeyW') {
      ev.preventDefault();
      pendingActions.push({ type: 'cycle_mode' });
      showToast('切换壁纸模式…');
    } else if (code === 'ArrowRight' || code === 'BracketRight') {
      ev.preventDefault();
      pendingActions.push({ type: 'step_wallpaper', delta: 1 });
      showToast('下一张壁纸');
    } else if (code === 'ArrowLeft' || code === 'BracketLeft') {
      ev.preventDefault();
      pendingActions.push({ type: 'step_wallpaper', delta: -1 });
      showToast('上一张壁纸');
    }
  }

  window.addEventListener('keydown', onKeyDown, true);

  function ensureStyleElement() {
    let styleEl = document.getElementById(STYLE_ID);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = STYLE_ID;
      (document.head || document.documentElement).appendChild(styleEl);
    }
    return styleEl;
  }

  function ensureBackdrop(imageUrl, fit, posX, posY, zoom, layers) {
    let backdrop = document.getElementById(BACKDROP_ID);
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = BACKDROP_ID;
      document.body.insertBefore(backdrop, document.body.firstChild);
    }
    let img = document.getElementById(IMG_ID);
    if (!img) {
      img = document.createElement('img');
      img.id = IMG_ID;
      img.alt = '';
      backdrop.appendChild(img);
    }
    let scrim = document.getElementById(SCRIM_ID);
    if (!scrim) {
      scrim = document.createElement('div');
      scrim.id = SCRIM_ID;
      backdrop.appendChild(scrim);
    }

    if (imageUrl && img.getAttribute('data-iqpi-src') !== imageUrl) {
      img.src = imageUrl;
      img.setAttribute('data-iqpi-src', imageUrl);
    }
    const objectFit = fit === 'stretch' ? 'fill' : (fit === 'contain' ? 'contain' : 'cover');
    img.style.objectFit = objectFit;
    img.style.objectPosition = `${posX}% ${posY}%`;
    img.style.transformOrigin = `${posX}% ${posY}%`;
    img.style.filter = 'none';
    img.style.transform = zoom !== 100 ? `scale(${(zoom / 100).toFixed(4)})` : 'none';
    scrim.style.background = `rgba(8, 9, 12, ${layers?.scrimAlpha ?? 0.65})`;
  }

  function removeBackdrop() {
    document.getElementById(BACKDROP_ID)?.remove();
  }

  function safeMatches(el, selector) {
    if (!el || typeof el.matches !== 'function') return false;
    try { return Boolean(el.matches(selector)); } catch { return false; }
  }

  function safeClosest(el, selector) {
    if (!el || typeof el.closest !== 'function') return null;
    try { return el.closest(selector); } catch { return null; }
  }

  function safeContains(container, target) {
    if (!container || !target || typeof container.contains !== 'function') return false;
    try { return Boolean(container.contains(target)); } catch { return false; }
  }

  const EXCLUDED_OVERLAY_TAGS = /^(HTML|BODY|STYLE|SCRIPT|LINK|META|HEADER|NAV|ASIDE|SPAN|P|CODE|PRE|SVG|PATH|IMG|BR|HR|INPUT|TEXTAREA|LABEL|STRONG|EM|B|I|LI|TR|TD|TH)$/;
  const EXCLUDED_OVERLAY_ROLES = new Set(['region', 'alert', 'log', 'tooltip', 'status', 'navigation', 'banner']);
  const FLOATING_PORTAL_SELECTOR = '[data-radix-popper-content-wrapper], [data-floating-ui-portal], [data-base-ui-portal], [data-headlessui-portal]';
  const OVERLAY_MUTATION_SELECTOR = '[role="menu"], [role="listbox"], [role="dialog"], [popover], [data-radix-popper-content-wrapper], [data-floating-ui-portal], [data-base-ui-portal], [data-headlessui-portal], [data-side], [data-slot*="content"], [cmdk-root]';
  const MENU_SEMANTICS_SELECTOR = '[role="listbox"], [role="menu"], [role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [cmdk-list], [cmdk-item], [data-radix-collection-item]';
  const INTERACTIVE_CHILD_SELECTOR = 'button, a, [role="button"], [role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [cmdk-item], [data-radix-collection-item]';
  const RADIX_POPUP_CONTENT_ATTRS = [
    'data-radix-menu-content',
    'data-radix-select-content',
    'data-radix-popover-content',
    'data-radix-hover-card-content',
    'data-radix-dropdown-menu-content',
    'data-radix-context-menu-content',
    'data-radix-menubar-content',
    'data-radix-combobox-content',
  ];
  const OVERLAY_CANDIDATE_SELECTORS = [
    'body > *',
    'body > * > *',
    '#root > *',
    '[class*="fixed"]',
    '[class*="absolute"]',
    '[style*="fixed"]',
    '[style*="absolute"]',
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[role="menu"]',
    '[role="listbox"]',
    'dialog',
    '[popover]',
    '[data-radix-popper-content-wrapper]',
    '[data-radix-popper-content-wrapper] > *',
    '[data-floating-ui-portal] > *',
    '[data-base-ui-portal] > *',
    '[data-headlessui-portal] > *',
    '[data-side]',
    '[cmdk-root]',
    '[cmdk-dialog]',
    '[data-state="open"]',
    '[data-slot*="overlay"]',
    '[data-slot*="content"]',
  ];
  const OVERLAY_CANDIDATE_SELECTOR = OVERLAY_CANDIDATE_SELECTORS.join(', ');

  function isExcludedOverlayNode(el, rootEl, shellEl) {
    if (!el || el.nodeType !== 1) return true;
    const tag = String(el.tagName || '').toUpperCase();
    if (EXCLUDED_OVERLAY_TAGS.test(tag)) return true;
    if (
      el.id === 'root' ||
      el.id === BACKDROP_ID ||
      el.id === IMG_ID ||
      el.id === SCRIM_ID ||
      el.id === TOAST_ID ||
      el.id === 'agy-capsule-host'
    ) {
      return true;
    }
    const role = (typeof el.getAttribute === 'function' ? (el.getAttribute('role') || '') : '').trim().toLowerCase();
    if (role && EXCLUDED_OVERLAY_ROLES.has(role)) return true;
    if (safeMatches(el, '.agy-shell, .agy-inset-shell, .agy-sheet, .bg-sidebar, .surface-composer-card, [data-side-panel-body], [data-testid="conversation-view"], [data-testid="project-header"], [data-agy-capsule-main], [data-agy-capsule-subagent]')) {
      return true;
    }
    if (safeClosest(el, '#iqpi-wp-backdrop, #agy-capsule-host')) return true;
    if (safeContains(el, rootEl) || safeContains(el, shellEl)) return true;
    return false;
  }

  function isExcludedPopoverNode(el, rootEl, shellEl, composerEl = null) {
    if (isExcludedOverlayNode(el, rootEl, shellEl)) return true;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'BUTTON' || tag === 'A') return true;
    const getAttr = (k) => (typeof el.getAttribute === 'function' ? (el.getAttribute(k) || '') : '');
    const hasAttr = (k) => (typeof el.hasAttribute === 'function' ? Boolean(el.hasAttribute(k)) : false);
    if (getAttr('data-slot').trim().toLowerCase() === 'tooltip-content' || hasAttr('data-radix-tooltip-content')) {
      return true;
    }
    if (
      safeMatches(
        el,
        '.bg-foreground, .agy-user-bubble, [data-sidebar], [data-slot*="sidebar"], [data-slot*="sheet"], [data-slot*="drawer"]'
      ) ||
      safeClosest(el, 'pre, code, .agy-user-bubble')
    ) {
      return true;
    }
    if (composerEl && el !== composerEl && safeContains(el, composerEl)) {
      return true;
    }
    return false;
  }

  function isVisibleStyle(cs) {
    if (!cs) return false;
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  }

  function parseAlphaToken(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s || s === 'none') return 0;
    const a = s.endsWith('%') ? Number.parseFloat(s) / 100 : Number.parseFloat(s);
    return Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 0;
  }

  function splitTopLevelCommas(str) {
    const args = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        args.push(str.slice(start, i).trim());
        start = i + 1;
      }
    }
    args.push(str.slice(start).trim());
    return args;
  }

  function splitTopLevelSpaces(str) {
    const tokens = [];
    let depth = 0;
    let start = -1;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === '(') {
        if (start < 0) start = i;
        depth++;
      } else if (ch === ')') {
        depth = Math.max(0, depth - 1);
      } else if (/\s/.test(ch) && depth === 0) {
        if (start >= 0) {
          tokens.push(str.slice(start, i));
          start = -1;
        }
      } else if (start < 0) {
        start = i;
      }
    }
    if (start >= 0) tokens.push(str.slice(start));
    return tokens;
  }

  function parseColorMixItem(rawItem) {
    const tokens = splitTopLevelSpaces(rawItem);
    let pct = null;
    const colorParts = [];
    for (const tok of tokens) {
      if (pct === null && /^[0-9]+(?:\.[0-9]+)?%$/.test(tok)) {
        const val = Number.parseFloat(tok) / 100;
        if (Number.isFinite(val)) {
          pct = Math.max(0, Math.min(1, val));
          continue;
        }
      }
      colorParts.push(tok);
    }
    const colorStr = colorParts.join(' ');
    return { pct, alpha: parseAlpha(colorStr) };
  }

  function parseAlpha(color) {
    if (typeof color !== 'string') return 0;
    const c = color.trim().toLowerCase();
    if (!c || c === 'transparent' || c === 'none') return 0;
    if (c === 'currentcolor' || c === 'white' || c === 'black') return 1;
    if (c.startsWith('color-mix(')) {
      const openIdx = c.indexOf('(');
      const closeIdx = c.lastIndexOf(')');
      if (openIdx < 0 || closeIdx <= openIdx) return 0;
      const inner = c.slice(openIdx + 1, closeIdx);
      const args = splitTopLevelCommas(inner);
      if (args.length < 3) return 0;
      const items = args.slice(1).map(parseColorMixItem);
      if (items.length === 2) {
        let p1 = items[0].pct;
        let p2 = items[1].pct;
        if (p1 === null && p2 === null) {
          p1 = 0.5;
          p2 = 0.5;
        } else if (p1 === null) {
          p1 = Math.max(0, 1 - p2);
        } else if (p2 === null) {
          p2 = Math.max(0, 1 - p1);
        }
        const sum = p1 + p2;
        if (sum <= 0) return 0;
        const scale = sum > 1 ? 1 / sum : 1;
        const effective = (p1 * items[0].alpha + p2 * items[1].alpha) * scale;
        return Math.max(0, Math.min(1, effective));
      }
      let totalWeight = 0;
      let weightedAlpha = 0;
      for (const item of items) {
        const w = item.pct === null ? 1 / items.length : item.pct;
        if (w <= 0) continue;
        totalWeight += w;
        weightedAlpha += w * item.alpha;
      }
      if (totalWeight <= 0) return 0;
      const scale = totalWeight > 1 ? 1 / totalWeight : 1;
      return Math.max(0, Math.min(1, weightedAlpha * scale));
    }
    const isColorFn =
      c.startsWith('rgba(') ||
      c.startsWith('rgb(') ||
      c.startsWith('hsla(') ||
      c.startsWith('hsl(') ||
      c.startsWith('hwb(') ||
      c.startsWith('oklch(') ||
      c.startsWith('oklab(') ||
      c.startsWith('lab(') ||
      c.startsWith('lch(') ||
      c.startsWith('color(');
    if (isColorFn) {
      const openIdx = c.indexOf('(');
      const closeIdx = c.lastIndexOf(')');
      if (openIdx < 0 || closeIdx <= openIdx) return 0;
      const inner = c.slice(openIdx + 1, closeIdx);
      if (inner.includes('/')) {
        return parseAlphaToken(inner.split('/')[1]);
      }
      if (c.startsWith('rgba(') || c.startsWith('rgb(') || c.startsWith('hsla(') || c.startsWith('hsl(')) {
        if (inner.includes(',')) {
          const parts = inner.split(',').map((s) => s.trim());
          if (parts.length >= 4) return parseAlphaToken(parts[3]);
          return parts.length === 3 ? 1 : 0;
        }
      }
      return 1;
    }
    if (c.startsWith('#')) {
      if (c.length === 5) {
        const a = Number.parseInt(c[4] + c[4], 16) / 255;
        return Number.isFinite(a) ? a : 0;
      }
      if (c.length === 9) {
        const a = Number.parseInt(c.slice(7, 9), 16) / 255;
        return Number.isFinite(a) ? a : 0;
      }
      return 1;
    }
    return 0;
  }

  function hasBoxShadow(cs) {
    return Boolean(cs?.boxShadow && cs.boxShadow !== 'none');
  }

  function countVisibleBorders(cs) {
    if (!cs) return 0;
    let count = 0;
    const borderSides = [
      ['borderTopWidth', 'borderTopColor'],
      ['borderRightWidth', 'borderRightColor'],
      ['borderBottomWidth', 'borderBottomColor'],
      ['borderLeftWidth', 'borderLeftColor'],
    ];
    for (const [wKey, cKey] of borderSides) {
      const width = Number.parseFloat(cs[wKey]);
      if (Number.isFinite(width) && width > 0 && parseAlpha(cs[cKey]) > 0.01) {
        count++;
      }
    }
    return count;
  }

  function hasVisibleBorder(cs) {
    return countVisibleBorders(cs) > 0;
  }

  function hasMinBorderRadius(cs, minRadius = 6) {
    if (!cs) return false;
    for (const rKey of [
      'borderTopLeftRadius',
      'borderTopRightRadius',
      'borderBottomRightRadius',
      'borderBottomLeftRadius',
    ]) {
      const radius = Number.parseFloat(cs[rKey]);
      if (Number.isFinite(radius) && radius >= minRadius) return true;
    }
    return false;
  }

  function hasMenuBorder(cs, minRadius = 6) {
    const count = countVisibleBorders(cs);
    if (count >= 2) return true;
    return count === 1 && hasMinBorderRadius(cs, minRadius);
  }

  function hasBorderOrShadow(cs, minRadius = 6) {
    return hasBoxShadow(cs) || hasVisibleBorder(cs) || hasMinBorderRadius(cs, minRadius);
  }

  function hasPaintedSurface(el, cs, minRadius = 8) {
    if (!cs) return false;
    if (parseAlpha(cs.backgroundColor) > 0.01) return true;
    return hasBorderOrShadow(cs, minRadius);
  }

  function isActiveSurfaceToken(tok, isDark) {
    const m = /^(?:(dark|light):)?bg-(?:background|popover|card)(?:\/(?:\[([^\]]+)\]|([^\s]+)))?$/.exec(tok);
    if (!m) return false;
    const variant = m[1] || '';
    if (variant === 'dark' && !isDark) return false;
    if (variant === 'light' && isDark) return false;
    const rawAlpha = m[2] !== undefined ? m[2] : m[3];
    if (rawAlpha !== undefined) {
      const a = Number.parseFloat(rawAlpha);
      if (!Number.isFinite(a) || a <= 0) return false;
    }
    return true;
  }

  function hasSurfaceUtilityClass(el, isDark = detectIsDarkTheme()) {
    if (!el || el.nodeType !== 1) return false;
    const clsAttr = typeof el.getAttribute === 'function' ? (el.getAttribute('class') || '') : '';
    if (clsAttr) {
      for (const tok of clsAttr.trim().split(/\s+/)) {
        if (isActiveSurfaceToken(tok, isDark)) return true;
      }
      return false;
    }
    if (
      el.classList?.contains?.('bg-background') ||
      el.classList?.contains?.('bg-popover') ||
      el.classList?.contains?.('bg-card')
    ) {
      return true;
    }
    return safeMatches(el, '.bg-background, .bg-popover, .bg-card');
  }

  function hasPopoverSurface(el, cs, isDark = detectIsDarkTheme()) {
    if (!cs) return false;
    if (parseAlpha(cs.backgroundColor) > 0.01) return true;
    if (hasMenuBorder(cs, 6)) return true;
    if (hasBoxShadow(cs)) return true;
    return hasSurfaceUtilityClass(el, isDark);
  }

  function isInFloatingPortal(el) {
    return Boolean(el?.parentNode && safeMatches(el.parentNode, FLOATING_PORTAL_SELECTOR));
  }

  function isSemanticPopupNode(el) {
    if (!el || el.nodeType !== 1) return false;
    const getAttr = (k) => (typeof el.getAttribute === 'function' ? (el.getAttribute(k) || '') : '');
    const hasAttr = (k) => (typeof el.hasAttribute === 'function' ? Boolean(el.hasAttribute(k)) : false);
    const role = getAttr('role').trim().toLowerCase();
    const slot = getAttr('data-slot').trim().toLowerCase();
    if (role === 'tooltip' || slot === 'tooltip-content' || hasAttr('data-radix-tooltip-content')) {
      return false;
    }
    if (role === 'menu' || role === 'listbox') return true;
    if (hasAttr('popover') || hasAttr('cmdk-root') || hasAttr('cmdk-dialog')) return true;
    const side = getAttr('data-side').trim().toLowerCase();
    if (side === 'top' || side === 'bottom' || side === 'left' || side === 'right') {
      const inAnyPortal = Boolean(safeClosest(el, FLOATING_PORTAL_SELECTOR));
      const hasAlign = hasAttr('data-align');
      const isSidebarOrDrawer = safeMatches(
        el,
        '[data-sidebar], [data-slot*="sidebar"], [data-slot*="sheet"], [data-slot*="drawer"]'
      );
      if ((inAnyPortal || hasAlign) && !isSemanticModalNode(el) && !isSidebarOrDrawer) {
        return true;
      }
    }
    if (
      /(popover|dropdown-menu|select|context-menu|menubar|hover-card|combobox|command|autocomplete|menu).*content/i.test(slot) ||
      slot === 'command-dialog'
    ) {
      return true;
    }
    for (const attr of RADIX_POPUP_CONTENT_ATTRS) {
      if (hasAttr(attr)) return true;
    }
    return isInFloatingPortal(el);
  }

  function containsMenuSemantics(el) {
    if (!el || el.nodeType !== 1) return false;
    if (safeMatches(el, MENU_SEMANTICS_SELECTOR)) return true;
    if (typeof el.querySelector === 'function') {
      try {
        if (el.querySelector(MENU_SEMANTICS_SELECTOR)) return true;
        return false;
      } catch {}
    }
    const queue = Array.from(el.children || []).map((child) => ({ node: child, depth: 1 }));
    while (queue.length > 0) {
      const { node, depth } = queue.shift();
      if (!node || depth > 5) continue;
      if (safeMatches(node, MENU_SEMANTICS_SELECTOR)) return true;
      if (depth < 5 && node.children?.length) {
        for (const child of Array.from(node.children)) {
          queue.push({ node: child, depth: depth + 1 });
        }
      }
    }
    return false;
  }

  function countInteractiveChildren(el) {
    if (!el || el.nodeType !== 1) return 0;
    if (typeof el.querySelectorAll === 'function') {
      try {
        return el.querySelectorAll(INTERACTIVE_CHILD_SELECTOR).length;
      } catch {}
    }
    let count = 0;
    const queue = Array.from(el.children || []).map((child) => ({ node: child, depth: 1 }));
    while (queue.length > 0) {
      const { node, depth } = queue.shift();
      if (!node || depth > 4) continue;
      if (safeMatches(node, INTERACTIVE_CHILD_SELECTOR)) count++;
      if (depth < 4 && node.children?.length) {
        for (const child of Array.from(node.children)) {
          queue.push({ node: child, depth: depth + 1 });
        }
      }
    }
    return count;
  }

  function isSemanticModalNode(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'DIALOG') return true;
    const getAttr = (k) => (typeof el.getAttribute === 'function' ? (el.getAttribute(k) || '') : '');
    const hasAttr = (k) => (typeof el.hasAttribute === 'function' ? Boolean(el.hasAttribute(k)) : false);
    const role = getAttr('role').trim().toLowerCase();
    if (role === 'dialog' || role === 'alertdialog') return true;
    const slot = getAttr('data-slot').trim().toLowerCase();
    if (
      slot === 'dialog-content' ||
      slot === 'alert-dialog-content' ||
      slot === 'sheet-content' ||
      slot === 'drawer-content'
    ) {
      return true;
    }
    return hasAttr('data-radix-dialog-content') || hasAttr('data-radix-alert-dialog-content');
  }

  function isSemanticOverlayNode(el) {
    if (!el || el.nodeType !== 1) return false;
    const getAttr = (k) => (typeof el.getAttribute === 'function' ? (el.getAttribute(k) || '') : '');
    const hasAttr = (k) => (typeof el.hasAttribute === 'function' ? Boolean(el.hasAttribute(k)) : false);
    const slot = getAttr('data-slot').trim().toLowerCase();
    if (
      slot === 'dialog-overlay' ||
      slot === 'alert-dialog-overlay' ||
      slot === 'sheet-overlay' ||
      slot === 'drawer-overlay'
    ) {
      return true;
    }
    return hasAttr('data-radix-dialog-overlay') || hasAttr('data-radix-alert-dialog-overlay');
  }

  function findAncestorInSets(el, ...sets) {
    let cur = el?.parentNode || null;
    while (cur) {
      for (const s of sets) {
        if (s.has(cur)) return cur;
      }
      cur = cur.parentNode || null;
    }
    return null;
  }

  function hasAncestorInSet(el, nodeSet) {
    return Boolean(findAncestorInSets(el, nodeSet));
  }

  function collectOverlayCandidates(rootEl) {
    const out = new Set();
    try {
      for (const node of document.querySelectorAll(OVERLAY_CANDIDATE_SELECTOR)) {
        if (node) out.add(node);
      }
    } catch {
      for (const sel of OVERLAY_CANDIDATE_SELECTORS) {
        try {
          for (const node of document.querySelectorAll(sel)) {
            if (node) out.add(node);
          }
        } catch {}
      }
    }
    if (out.size === 0) {
      if (document?.body?.children) {
        for (const child of Array.from(document.body.children)) {
          if (child) out.add(child);
        }
      }
      if (rootEl?.children) {
        for (const child of Array.from(rootEl.children)) {
          if (child) out.add(child);
        }
      }
    }
    return out;
  }

  function clearFloatingOverlayTags() {
    if (typeof document?.querySelectorAll !== 'function') return;
    for (const attr of [MODAL_BACKDROP_ATTR, MODAL_SURFACE_ATTR, POPOVER_SURFACE_ATTR]) {
      let nodes = [];
      try { nodes = Array.from(document.querySelectorAll(`[${attr}]`)); } catch { nodes = []; }
      for (const node of nodes) {
        try { node?.removeAttribute?.(attr); } catch {}
      }
    }
  }

  function syncAttrSet(attr, nextSet) {
    let existing = [];
    try { existing = Array.from(document.querySelectorAll(`[${attr}]`)); } catch { existing = []; }
    for (const node of existing) {
      if (!nextSet.has(node)) {
        try { node.removeAttribute(attr); } catch {}
      }
    }
    for (const node of nextSet) {
      try {
        if (node.getAttribute?.(attr) !== '1') {
          node.setAttribute(attr, '1');
        }
      } catch {}
    }
  }

  function syncFloatingOverlays() {
    overlayWaitStartAt = 0;
    if (
      !lastPayload ||
      lastPayload.mode !== 'wallpaper' ||
      typeof document?.querySelectorAll !== 'function' ||
      typeof window?.getComputedStyle !== 'function'
    ) {
      clearFloatingOverlayTags();
      return;
    }
    const vw = Number(window.innerWidth) || Number(document.documentElement?.clientWidth) || 0;
    const vh = Number(window.innerHeight) || Number(document.documentElement?.clientHeight) || 0;
    if (vw <= 0 || vh <= 0) return;

    const isDark = detectIsDarkTheme();
    const rootEl = typeof document.getElementById === 'function' ? document.getElementById('root') : null;
    let shellEl = null;
    let composerEl = null;
    if (typeof document.querySelector === 'function') {
      try { shellEl = document.querySelector('.agy-shell'); } catch { shellEl = null; }
      try { composerEl = document.querySelector('.surface-composer-card'); } catch { composerEl = null; }
    }
    const nextBackdrops = new Set();
    const nextSurfaces = new Set();
    const nextPopovers = new Set();
    const popoverCsCache = new Map();

    function findBackdropCards(backdropEl) {
      let found = false;
      const queue = Array.from(backdropEl?.children || []).map((child) => ({ node: child, depth: 1 }));
      while (queue.length > 0) {
        const { node, depth } = queue.shift();
        if (!node || depth > 4 || isExcludedOverlayNode(node, rootEl, shellEl)) continue;
        let nodeCs = null;
        try { nodeCs = window.getComputedStyle(node); } catch { nodeCs = null; }
        if (!isVisibleStyle(nodeCs)) continue;

        if (nodeCs.pointerEvents !== 'none') {
          let nodeRect = null;
          try { nodeRect = typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null; } catch { nodeRect = null; }
          if (
            nodeRect &&
            nodeRect.width >= 180 &&
            nodeRect.height >= 80 &&
            nodeRect.width < vw * 0.95 &&
            nodeRect.height < vh * 0.95 &&
            (isSemanticModalNode(node) || (hasPaintedSurface(node, nodeCs) && nodeRect.width < vw * 0.92))
          ) {
            nextSurfaces.add(node);
            found = true;
            continue;
          }
        }

        if (depth < 4 && node.children?.length) {
          for (const child of Array.from(node.children)) {
            queue.push({ node: child, depth: depth + 1 });
          }
        }
      }
      return found;
    }

    function findPositionedPopupCard(wrapperEl) {
      const queue = Array.from(wrapperEl?.children || []).map((child) => ({ node: child, depth: 1 }));
      while (queue.length > 0) {
        const { node, depth } = queue.shift();
        if (!node || depth > 3 || isExcludedPopoverNode(node, rootEl, shellEl, composerEl)) continue;
        let nodeCs = null;
        try { nodeCs = window.getComputedStyle(node); } catch { nodeCs = null; }
        if (!isVisibleStyle(nodeCs)) continue;

        if (nodeCs.pointerEvents !== 'none') {
          let nodeRect = null;
          try { nodeRect = typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null; } catch { nodeRect = null; }
          if (
            nodeRect &&
            nodeRect.width >= 96 &&
            nodeRect.height >= 36 &&
            nodeRect.width < vw * 0.92 &&
            nodeRect.height < vh * 0.9 &&
            (isSemanticPopupNode(node) || hasPopoverSurface(node, nodeCs, isDark))
          ) {
            nextPopovers.add(node);
            popoverCsCache.set(node, nodeCs);
            continue;
          }
        }

        if (depth < 3 && node.children?.length) {
          for (const child of Array.from(node.children)) {
            queue.push({ node: child, depth: depth + 1 });
          }
        }
      }
    }

    const candidates = collectOverlayCandidates(rootEl);

    for (const el of candidates) {
      if (isExcludedOverlayNode(el, rootEl, shellEl)) continue;
      let cs = null;
      try { cs = window.getComputedStyle(el); } catch { cs = null; }
      if (!isVisibleStyle(cs)) continue;

      const pos = cs.position;
      const inPortalDirect = isInFloatingPortal(el);
      if (pos !== 'fixed' && pos !== 'absolute' && !inPortalDirect) continue;

      let rect = null;
      try { rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null; } catch { rect = null; }
      if (!rect) continue;

      const parsedZ = Number.parseInt(cs.zIndex, 10);
      const zVal = Number.isFinite(parsedZ) ? parsedZ : 0;

      if (pos === 'fixed') {
        if (zVal >= 20 && rect.width >= vw * 0.9 && rect.height >= vh * 0.9 && cs.pointerEvents !== 'none') {
          const hasCard = findBackdropCards(el);
          if (
            !hasAncestorInSet(el, nextBackdrops) &&
            (parseAlpha(cs.backgroundColor) > 0.01 || isSemanticOverlayNode(el) || hasCard)
          ) {
            nextBackdrops.add(el);
          }
          continue;
        }
        if (
          zVal >= 30 &&
          cs.pointerEvents !== 'none' &&
          rect.width >= 220 &&
          rect.height >= 90 &&
          rect.width < vw * 0.92 &&
          rect.height < vh * 0.95 &&
          (isSemanticModalNode(el) ||
            (!isSemanticPopupNode(el) &&
              !containsMenuSemantics(el) &&
              !safeClosest(el, FLOATING_PORTAL_SELECTOR) &&
              hasPaintedSurface(el, cs)))
        ) {
          nextSurfaces.add(el);
          continue;
        }
      }

      if (isExcludedPopoverNode(el, rootEl, shellEl, composerEl)) continue;

      const isFloatingPos = pos === 'fixed' || pos === 'absolute';
      if (
        isSemanticPopupNode(el) &&
        cs.pointerEvents !== 'none' &&
        rect.width >= 96 &&
        rect.height >= 36 &&
        rect.width < vw * 0.92 &&
        rect.height < vh * 0.9
      ) {
        nextPopovers.add(el);
        popoverCsCache.set(el, cs);
        continue;
      }

      const hasPopSurface = hasPopoverSurface(el, cs, isDark);
      if (
        isFloatingPos &&
        cs.pointerEvents !== 'none' &&
        rect.width >= 110 &&
        rect.height >= 36 &&
        rect.width < vw * 0.92 &&
        rect.height < vh * 0.9 &&
        hasPopSurface
      ) {
        const shadow = hasBoxShadow(cs);
        const radius6 = hasMinBorderRadius(cs, 6);
        const borderMenu = hasMenuBorder(cs, 6);
        const hasUtility = hasSurfaceUtilityClass(el, isDark);
        const menuSem = containsMenuSemantics(el);
        const paintedBg = parseAlpha(cs.backgroundColor) > 0.01;
        if (
          (pos === 'fixed' && zVal >= 10) ||
          (pos === 'absolute' && zVal >= 10 && (shadow || borderMenu || hasUtility || menuSem || (paintedBg && radius6))) ||
          (pos === 'absolute' && menuSem) ||
          (pos === 'absolute' && shadow && radius6 && rect.height < vh * 0.88)
        ) {
          nextPopovers.add(el);
          popoverCsCache.set(el, cs);
          continue;
        }
      }

      const inAnyPortal = Boolean(safeClosest(el, FLOATING_PORTAL_SELECTOR));
      if (
        isFloatingPos &&
        (zVal >= 10 || inAnyPortal) &&
        rect.width >= 110 &&
        rect.height >= 36 &&
        rect.width < vw * 0.92 &&
        rect.height < vh * 0.9 &&
        !hasPopSurface
      ) {
        findPositionedPopupCard(el);
      }
    }

    for (const bd of nextBackdrops) {
      nextSurfaces.delete(bd);
      nextPopovers.delete(bd);
    }
    for (const sf of nextSurfaces) {
      nextPopovers.delete(sf);
    }

    const dedupedPopovers = new Set();
    for (const p of nextPopovers) {
      const anc = findAncestorInSets(p, nextPopovers, nextSurfaces);
      if (!anc) {
        dedupedPopovers.add(p);
        continue;
      }
      const pCs = popoverCsCache.get(p);
      const pSlot = (typeof p.getAttribute === 'function' ? (p.getAttribute('data-slot') || '') : '').toLowerCase();
      const pHasPopoverAttr = typeof p.hasAttribute === 'function' && Boolean(p.hasAttribute('popover'));
      const pWrapper = safeClosest(p, '[data-radix-popper-content-wrapper]');
      const ancWrapper = safeClosest(anc, '[data-radix-popper-content-wrapper]');
      const isIndependentSubmenu =
        pCs?.position === 'fixed' ||
        pHasPopoverAttr ||
        pSlot.includes('sub-content') ||
        Boolean(pWrapper && pWrapper !== ancWrapper);

      if (nextSurfaces.has(anc)) {
        const parsedZ = Number.parseInt(pCs?.zIndex, 10);
        const pZ = Number.isFinite(parsedZ) ? parsedZ : 0;
        const pos = pCs?.position;
        if (
          isIndependentSubmenu ||
          isSemanticPopupNode(p) ||
          ((pos === 'absolute' || pos === 'fixed') && (pZ >= 10 || hasBoxShadow(pCs)))
        ) {
          dedupedPopovers.add(p);
        }
      } else if (isIndependentSubmenu) {
        dedupedPopovers.add(p);
      }
    }

    syncAttrSet(MODAL_BACKDROP_ATTR, nextBackdrops);
    syncAttrSet(MODAL_SURFACE_ATTR, nextSurfaces);
    syncAttrSet(POPOVER_SURFACE_ATTR, dedupedPopovers);
  }

  function nodeLooksLikeOverlay(el) {
    if (!el || el.nodeType !== 1) return false;
    if (safeMatches(el, OVERLAY_MUTATION_SELECTOR)) return true;
    const cls = typeof el.getAttribute === 'function' ? (el.getAttribute('class') || '') : '';
    if (cls && /(?:^|\s)(?:fixed|absolute|popover|z-[^\s]+)/.test(cls)) return true;
    const inlinePos = String(el.style?.position || '').toLowerCase();
    if (inlinePos === 'fixed' || inlinePos === 'absolute') return true;
    const styleAttr = typeof el.getAttribute === 'function' ? (el.getAttribute('style') || '') : '';
    if (styleAttr && /position\s*:\s*(?:fixed|absolute)/i.test(styleAttr)) return true;
    return false;
  }

  function isLikelyOverlayMutationNode(node) {
    if (!node || node.nodeType !== 1) return false;
    const tag = String(node.tagName || '').toUpperCase();
    if (EXCLUDED_OVERLAY_TAGS.test(tag)) return false;
    if (
      node.id === BACKDROP_ID ||
      node.id === TOAST_ID ||
      node.id === 'agy-capsule-host' ||
      safeClosest(node, '#iqpi-wp-backdrop, #iqpi-wp-toast, #agy-capsule-host')
    ) {
      return false;
    }
    if (nodeLooksLikeOverlay(node)) return true;
    const children = node.children || [];
    for (let i = 0; i < children.length; i++) {
      if (nodeLooksLikeOverlay(children[i])) return true;
    }
    return false;
  }

  function scheduleImmediateOverlaySync() {
    if (typeof window?.requestAnimationFrame !== 'function') {
      scheduleFloatingOverlaySync();
      return;
    }
    if (overlayTimer) {
      clearTimeout(overlayTimer);
      overlayTimer = 0;
    }
    overlayWaitStartAt = 0;
    if (overlayRafId) return;
    overlayRafId = window.requestAnimationFrame(() => {
      overlayRafId = 0;
      overlayWaitStartAt = 0;
      syncFloatingOverlays();
    });
  }

  function scheduleFloatingOverlaySync() {
    const now = Date.now();
    if (!overlayWaitStartAt) {
      overlayWaitStartAt = now;
    } else if (now - overlayWaitStartAt >= 320) {
      if (overlayTimer) {
        clearTimeout(overlayTimer);
        overlayTimer = 0;
      }
      overlayWaitStartAt = 0;
      syncFloatingOverlays();
      return;
    }
    if (overlayTimer) {
      clearTimeout(overlayTimer);
      overlayTimer = 0;
    }
    overlayTimer = setTimeout(() => {
      overlayTimer = 0;
      overlayWaitStartAt = 0;
      syncFloatingOverlays();
    }, 120);
  }

  function ensureOverlayObserver() {
    if (overlayObserver || typeof MutationObserver !== 'function' || !document?.body) return;
    try {
      overlayObserver = new MutationObserver((mutations) => {
        if (!Array.isArray(mutations) || mutations.length === 0) return;
        let needsSync = false;
        let needsImmediate = false;
        for (const mutation of mutations) {
          const target = mutation?.target;
          if (
            target &&
            (target.id === BACKDROP_ID ||
              target.id === TOAST_ID ||
              target.id === 'agy-capsule-host' ||
              safeClosest(target, '#iqpi-wp-backdrop, #iqpi-wp-toast, #agy-capsule-host'))
          ) {
            continue;
          }
          if (mutation?.type === 'attributes') {
            if (target?.nodeType === 1) {
              const attrName = String(mutation.attributeName || '');
              if (attrName.startsWith('data-iqpi-')) continue;
              if (attrName === 'style' || attrName === 'class') {
                const tag = String(target.tagName || '').toUpperCase();
                if (EXCLUDED_OVERLAY_TAGS.test(tag)) continue;
              }
              needsSync = true;
              if (
                (attrName === 'data-state' ||
                  attrName === 'open' ||
                  attrName === 'hidden' ||
                  attrName === 'aria-expanded') &&
                isLikelyOverlayMutationNode(target)
              ) {
                needsImmediate = true;
                break;
              }
            }
            continue;
          }
          if (mutation?.type !== 'childList') continue;
          const added = mutation.addedNodes || [];
          const removed = mutation.removedNodes || [];
          for (let i = 0; i < added.length; i++) {
            if (added[i]?.nodeType === 1) {
              needsSync = true;
              if (isLikelyOverlayMutationNode(added[i])) {
                needsImmediate = true;
                break;
              }
            }
          }
          if (needsImmediate) break;
          for (let i = 0; i < removed.length; i++) {
            if (removed[i]?.nodeType === 1) {
              needsSync = true;
              break;
            }
          }
        }
        if (needsImmediate) {
          scheduleImmediateOverlaySync();
        } else if (needsSync) {
          scheduleFloatingOverlaySync();
        }
      });
      overlayObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'data-state', 'open', 'hidden', 'aria-expanded', 'aria-hidden'],
      });
    } catch {
      overlayObserver = null;
    }
  }

  function stopOverlayObserver() {
    if (overlayRafId && typeof window?.cancelAnimationFrame === 'function') {
      try { window.cancelAnimationFrame(overlayRafId); } catch {}
    }
    overlayRafId = 0;
    if (overlayTimer) {
      clearTimeout(overlayTimer);
      overlayTimer = 0;
    }
    overlayWaitStartAt = 0;
    if (overlayObserver) {
      try { overlayObserver.disconnect(); } catch {}
      overlayObserver = null;
    }
  }

  function buildStylesheet(state, layers, nativeBg = '#101010', isDark = true) {
    const mode = state.mode || 'normal';
    const toastCss = `
      #${TOAST_ID} {
        position: fixed;
        top: 14px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 2147483646;
        padding: 6px 14px;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 500;
        color: #f4f4f6;
        background: rgba(16, 17, 22, 0.86);
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.2s ease;
      }
    `;
    if (mode === 'normal') return toastCss;

    if (mode === 'solid_black') {
      return `
        ${toastCss}
        html[data-iqpi-mode="solid_black"],
        html[data-iqpi-mode="solid_black"] body,
        html[data-iqpi-mode="solid_black"] body[data-agy-theme],
        html[data-iqpi-mode="solid_black"] .dark,
        html[data-iqpi-mode="solid_black"] .agy-shell,
        html[data-iqpi-mode="solid_black"] .agy-inset-shell,
        html[data-iqpi-mode="solid_black"] .bg-sidebar {
          --background: #000000 !important;
          --body-background: #000000 !important;
          --shell: #000000 !important;
          --shell-canvas: #000000 !important;
          --sidebar: #000000 !important;
          --color-background: #000000 !important;
          --color-sidebar: #000000 !important;
        }
        html[data-iqpi-mode="solid_black"],
        html[data-iqpi-mode="solid_black"] body,
        html[data-iqpi-mode="solid_black"] body[data-agy-theme],
        html[data-iqpi-mode="solid_black"] #root,
        html[data-iqpi-mode="solid_black"] #root > div,
        html[data-iqpi-mode="solid_black"] body[data-agy-theme] .agy-shell,
        html[data-iqpi-mode="solid_black"] body[data-agy-theme] .agy-inset-shell,
        html[data-iqpi-mode="solid_black"] body[data-agy-theme] .agy-sheet,
        html[data-iqpi-mode="solid_black"] .agy-shell,
        html[data-iqpi-mode="solid_black"] .agy-inset-shell,
        html[data-iqpi-mode="solid_black"] .agy-sheet,
        html[data-iqpi-mode="solid_black"] .agy-sheet[data-sheet-inset] [data-main-content-body],
        html[data-iqpi-mode="solid_black"] .agy-inset-shell [data-side-panel-body],
        html[data-iqpi-mode="solid_black"] .bg-background,
        html[data-iqpi-mode="solid_black"] .bg-sidebar {
          background: #000000 !important;
          background-color: #000000 !important;
        }
      `;
    }

    const panelBlurCss = layers.panelBlurPx > 0
      ? `backdrop-filter: blur(${layers.panelBlurPx}px) !important; -webkit-backdrop-filter: blur(${layers.panelBlurPx}px) !important;`
      : '';
    const transparency = Number(state.glass?.transparency ?? 50);
    const modalAlpha = Number(layers.popoverAlpha.toFixed(4));
    const modalBlurPx = transparency > 0 ? Math.max(layers.panelBlurPx, 16) : 0;
    const backdropBlurPx = transparency > 0 ? Math.max(Math.min(layers.panelBlurPx, 8), 5) : 0;
    const modalBg = isDark
      ? `rgba(16, 17, 22, ${modalAlpha})`
      : `rgba(248, 248, 250, ${Number(Math.min(modalAlpha + 0.08, 0.96).toFixed(4))})`;
    const modalCardBg = isDark
      ? `rgba(24, 26, 33, ${Number(Math.min(modalAlpha + 0.06, 0.96).toFixed(4))})`
      : `rgba(255, 255, 255, ${Number(Math.min(modalAlpha + 0.10, 0.98).toFixed(4))})`;
    const modalBorder = isDark ? 'rgba(255, 255, 255, 0.13)' : 'rgba(15, 23, 42, 0.12)';
    const modalShadow = isDark ? '0 24px 64px rgba(0, 0, 0, 0.56)' : '0 20px 56px rgba(15, 23, 42, 0.18)';
    const backdropScrimBg = isDark ? 'rgba(6, 7, 10, 0.44)' : 'rgba(15, 23, 42, 0.24)';
    const modalBlurCss = modalBlurPx > 0
      ? `backdrop-filter: blur(${modalBlurPx}px) saturate(140%) !important; -webkit-backdrop-filter: blur(${modalBlurPx}px) saturate(140%) !important;`
      : 'backdrop-filter: none !important; -webkit-backdrop-filter: none !important;';
    const backdropBlurCss = backdropBlurPx > 0
      ? `backdrop-filter: blur(${backdropBlurPx}px) !important; -webkit-backdrop-filter: blur(${backdropBlurPx}px) !important;`
      : 'backdrop-filter: none !important; -webkit-backdrop-filter: none !important;';

    const overlayBackdropRule = `
      html[data-iqpi-mode="wallpaper"] [data-iqpi-modal-backdrop="1"],
      html[data-iqpi-mode="wallpaper"] [data-slot="dialog-overlay"],
      html[data-iqpi-mode="wallpaper"] [data-slot="alert-dialog-overlay"],
      html[data-iqpi-mode="wallpaper"] [data-slot="sheet-overlay"],
      html[data-iqpi-mode="wallpaper"] [data-slot="drawer-overlay"],
      html[data-iqpi-mode="wallpaper"] [data-radix-dialog-overlay],
      html[data-iqpi-mode="wallpaper"] [data-radix-alert-dialog-overlay],
      html[data-iqpi-mode="wallpaper"] dialog::backdrop {
        background: ${backdropScrimBg} !important;
        background-color: ${backdropScrimBg} !important;
        ${backdropBlurCss}
      }
    `;
    const overlaySurfaceRule = `
      html[data-iqpi-mode="wallpaper"] [data-iqpi-modal-surface="1"],
      html[data-iqpi-mode="wallpaper"] [role="dialog"]:not([${MODAL_BACKDROP_ATTR}="1"]),
      html[data-iqpi-mode="wallpaper"] [role="alertdialog"]:not([${MODAL_BACKDROP_ATTR}="1"]),
      html[data-iqpi-mode="wallpaper"] dialog:not([${MODAL_BACKDROP_ATTR}="1"]),
      html[data-iqpi-mode="wallpaper"] [data-slot="dialog-content"]:not([${MODAL_BACKDROP_ATTR}="1"]),
      html[data-iqpi-mode="wallpaper"] [data-slot="alert-dialog-content"]:not([${MODAL_BACKDROP_ATTR}="1"]),
      html[data-iqpi-mode="wallpaper"] [data-slot="sheet-content"]:not([${MODAL_BACKDROP_ATTR}="1"]),
      html[data-iqpi-mode="wallpaper"] [data-slot="drawer-content"]:not([${MODAL_BACKDROP_ATTR}="1"]),
      html[data-iqpi-mode="wallpaper"] [data-radix-dialog-content]:not([${MODAL_BACKDROP_ATTR}="1"]),
      html[data-iqpi-mode="wallpaper"] [data-radix-alert-dialog-content]:not([${MODAL_BACKDROP_ATTR}="1"]),
      html[data-iqpi-mode="wallpaper"] [data-radix-popper-content-wrapper] > [role="menu"],
      html[data-iqpi-mode="wallpaper"] [data-radix-popper-content-wrapper] > [role="listbox"],
      html[data-iqpi-mode="wallpaper"] [popover]:not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="popover-content"]:not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="dropdown-menu-content"]:not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="select-content"]:not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="context-menu-content"]:not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="hover-card-content"]:not(.bg-foreground) {
        --background: ${modalBg} !important;
        --color-background: ${modalBg} !important;
        --card: ${modalCardBg} !important;
        --color-card: ${modalCardBg} !important;
        --popover: ${modalBg} !important;
        --color-popover: ${modalBg} !important;
        background: ${modalBg} !important;
        background-color: ${modalBg} !important;
        border-color: ${modalBorder} !important;
        box-shadow: ${modalShadow} !important;
        ${modalBlurCss}
      }
    `;
    const popoverMenuAlpha = Number(Math.min(layers.cardAlpha + (isDark ? 0.04 : 0.12), isDark ? 0.88 : 0.94).toFixed(4));
    const popoverBlurPx = transparency > 0 ? Math.max(layers.panelBlurPx, 24) : 0;
    const popoverMenuBg = isDark
      ? `rgba(24, 26, 34, ${popoverMenuAlpha})`
      : `rgba(255, 255, 255, ${popoverMenuAlpha})`;
    const popoverCardBg = isDark
      ? `rgba(32, 35, 45, ${Number(Math.min(popoverMenuAlpha + 0.08, 0.94).toFixed(4))})`
      : `rgba(255, 255, 255, ${Number(Math.min(popoverMenuAlpha + 0.08, 0.96).toFixed(4))})`;
    const popoverBorder = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.12)';
    const popoverShadow = isDark
      ? '0 12px 36px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.09)'
      : '0 10px 30px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.65)';
    const popoverBlurCss = popoverBlurPx > 0
      ? `backdrop-filter: blur(${popoverBlurPx}px) saturate(165%) !important; -webkit-backdrop-filter: blur(${popoverBlurPx}px) saturate(165%) !important;`
      : 'backdrop-filter: none !important; -webkit-backdrop-filter: none !important;';

    const popoverSurfaceRule = `
      html[data-iqpi-mode="wallpaper"] [${POPOVER_SURFACE_ATTR}="1"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] .bg-popover:where(:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground):not(svg):not([data-slot*="arrow"]):not([data-radix-arrow])),
      html[data-iqpi-mode="wallpaper"] [popover]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="popover-content"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="dropdown-menu-content"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="select-content"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="context-menu-content"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="hover-card-content"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-radix-popper-content-wrapper] > [data-side]:not([role="tooltip"]):not([data-slot="tooltip-content"]):not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-radix-popper-content-wrapper] > [role="menu"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-radix-popper-content-wrapper] > [role="listbox"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-floating-ui-portal] > [role="menu"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-floating-ui-portal] > [role="listbox"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-base-ui-portal] > [role="menu"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-base-ui-portal] > [role="listbox"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-headlessui-portal] > [role="menu"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-headlessui-portal] > [role="listbox"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="dropdown-menu-sub-content"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="context-menu-sub-content"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="menubar-content"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="menubar-sub-content"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="combobox-content"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="command-dialog"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-slot="autocomplete-content"]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-radix-menu-content]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-radix-select-content]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-radix-popover-content]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-radix-hover-card-content]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-radix-dropdown-menu-content]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-radix-context-menu-content]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-radix-menubar-content]:not([${MODAL_BACKDROP_ATTR}="1"]):not(.bg-foreground) {
        --background: ${popoverMenuBg} !important;
        --color-background: ${popoverMenuBg} !important;
        --card: ${popoverCardBg} !important;
        --color-card: ${popoverCardBg} !important;
        --popover: ${popoverMenuBg} !important;
        --color-popover: ${popoverMenuBg} !important;
        background: ${popoverMenuBg} !important;
        background-color: ${popoverMenuBg} !important;
        border-color: ${popoverBorder} !important;
        box-shadow: ${popoverShadow} !important;
        ${popoverBlurCss}
      }
    `;
    const popoverInnerResetRule = `
      html[data-iqpi-mode="wallpaper"] [data-iqpi-modal-surface="1"] .bg-popover:not([${POPOVER_SURFACE_ATTR}="1"]):not([popover]):not([data-slot*="sub-content"]):not([role="menu"]):not([role="listbox"]):not([data-slot*="content"]):not([data-radix-menu-content]):not([data-radix-select-content]):not([data-radix-popover-content]),
      html[data-iqpi-mode="wallpaper"] [${POPOVER_SURFACE_ATTR}="1"] .bg-popover:not([${POPOVER_SURFACE_ATTR}="1"]):not([popover]):not([data-slot*="sub-content"]):not([role="menu"]):not([role="listbox"]):not([data-slot*="content"]):not([data-radix-menu-content]):not([data-radix-select-content]):not([data-radix-popover-content]),
      html[data-iqpi-mode="wallpaper"] [role="dialog"] .bg-popover:not([${POPOVER_SURFACE_ATTR}="1"]):not([popover]):not([data-slot*="sub-content"]):not([role="menu"]):not([role="listbox"]):not([data-slot*="content"]):not([data-radix-menu-content]):not([data-radix-select-content]):not([data-radix-popover-content]),
      html[data-iqpi-mode="wallpaper"] [data-slot="popover-content"] .bg-popover:not([${POPOVER_SURFACE_ATTR}="1"]):not([popover]):not([data-slot*="sub-content"]):not([role="menu"]):not([role="listbox"]):not([data-slot*="content"]):not([data-radix-menu-content]):not([data-radix-select-content]):not([data-radix-popover-content]),
      html[data-iqpi-mode="wallpaper"] [data-slot="dropdown-menu-content"] .bg-popover:not([${POPOVER_SURFACE_ATTR}="1"]):not([popover]):not([data-slot*="sub-content"]):not([role="menu"]):not([role="listbox"]):not([data-slot*="content"]):not([data-radix-menu-content]):not([data-radix-select-content]):not([data-radix-popover-content]),
      html[data-iqpi-mode="wallpaper"] [data-slot="select-content"] .bg-popover:not([${POPOVER_SURFACE_ATTR}="1"]):not([popover]):not([data-slot*="sub-content"]):not([role="menu"]):not([role="listbox"]):not([data-slot*="content"]):not([data-radix-menu-content]):not([data-radix-select-content]):not([data-radix-popover-content]),
      html[data-iqpi-mode="wallpaper"] [data-slot="context-menu-content"] .bg-popover:not([${POPOVER_SURFACE_ATTR}="1"]):not([popover]):not([data-slot*="sub-content"]):not([role="menu"]):not([role="listbox"]):not([data-slot*="content"]):not([data-radix-menu-content]):not([data-radix-select-content]):not([data-radix-popover-content]),
      html[data-iqpi-mode="wallpaper"] [data-radix-popper-content-wrapper] > [data-side] .bg-popover:not([${POPOVER_SURFACE_ATTR}="1"]):not([popover]):not([data-slot*="sub-content"]):not([role="menu"]):not([role="listbox"]):not([data-slot*="content"]):not([data-radix-menu-content]):not([data-radix-select-content]):not([data-radix-popover-content]) {
        background: transparent !important;
        background-color: transparent !important;
        box-shadow: none !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }
    `;
    const tooltipToastRule = `
      html[data-iqpi-mode="wallpaper"] [data-slot="tooltip-content"]:not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-radix-tooltip-content]:not(.bg-foreground),
      html[data-iqpi-mode="wallpaper"] [data-sonner-toast]:not(.bg-foreground) {
        --background: ${popoverMenuBg} !important;
        --color-background: ${popoverMenuBg} !important;
        background: ${popoverMenuBg} !important;
        background-color: ${popoverMenuBg} !important;
        border-color: ${popoverBorder} !important;
        ${popoverBlurCss}
      }
    `;
    const stickyPopupBgRule = `
      html[data-iqpi-mode="wallpaper"] [data-iqpi-modal-surface="1"] .sticky.bg-background,
      html[data-iqpi-mode="wallpaper"] [role="dialog"] .sticky.bg-background {
        background-color: ${modalCardBg} !important;
      }
    `;
    const sidePanelBlurRule = layers.panelBlurPx > 0
      ? `
        html[data-iqpi-mode="wallpaper"] .agy-inset-shell [data-side-panel-body] {
          ${panelBlurCss}
        }
      `
      : '';

    const themeCardBg = isDark
      ? `rgba(18, 19, 24, ${layers.cardAlpha})`
      : `rgba(255, 255, 255, ${layers.cardAlpha})`;
    const themePopoverBg = isDark
      ? `rgba(16, 17, 22, ${layers.popoverAlpha})`
      : `rgba(248, 248, 250, ${layers.popoverAlpha})`;
    const themeCardBorder = isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(15, 23, 42, 0.10)';
    const themeSidebarBg = isDark
      ? `rgba(8, 10, 14, ${layers.sidebarAlpha})`
      : `rgba(244, 245, 248, ${layers.sidebarAlpha})`;
    const themeComposerBg = isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(15, 23, 42, 0.06)';
    const themeUserBubbleBg = isDark
      ? `rgba(28, 30, 38, ${layers.cardAlpha})`
      : `rgba(240, 242, 247, ${layers.cardAlpha})`;

    const capsuleCardAlpha = Math.max(layers.popoverAlpha, isDark ? 0.88 : 0.92).toFixed(4);
    const capsuleCardBg = isDark
      ? `rgba(16, 17, 22, ${capsuleCardAlpha})`
      : `rgba(248, 248, 250, ${capsuleCardAlpha})`;

    return `
      ${toastCss}
      #${BACKDROP_ID} {
        position: fixed;
        inset: 0;
        z-index: 0;
        pointer-events: none;
        overflow: hidden;
        background: #000000;
      }
      #${BACKDROP_ID} #${IMG_ID} {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        display: block;
        pointer-events: none;
        user-select: none;
      }
      #${BACKDROP_ID} #${SCRIM_ID} {
        position: absolute;
        inset: 0;
        pointer-events: none;
        background: rgba(8, 9, 12, ${layers.scrimAlpha});
      }
      html[data-iqpi-mode="wallpaper"],
      html[data-iqpi-mode="wallpaper"] body,
      html[data-iqpi-mode="wallpaper"] body[data-agy-theme],
      html[data-iqpi-mode="wallpaper"] .dark,
      html[data-iqpi-mode="wallpaper"] .light,
      html[data-iqpi-mode="wallpaper"] .agy-shell,
      html[data-iqpi-mode="wallpaper"] .agy-inset-shell,
      html[data-iqpi-mode="wallpaper"] .bg-sidebar {
        --background: transparent !important;
        --body-background: transparent !important;
        --shell: transparent !important;
        --shell-canvas: transparent !important;
        --sidebar: transparent !important;
        --color-background: transparent !important;
        --color-sidebar: transparent !important;
        --card: ${themeCardBg} !important;
        --color-card: ${themeCardBg} !important;
        --popover: ${themePopoverBg} !important;
        --color-popover: ${themePopoverBg} !important;
        --card-border: ${themeCardBorder} !important;
        --color-card-border: ${themeCardBorder} !important;
      }
      html[data-iqpi-mode="wallpaper"],
      html[data-iqpi-mode="wallpaper"] body,
      html[data-iqpi-mode="wallpaper"] body[data-agy-theme],
      html[data-iqpi-mode="wallpaper"] #root,
      html[data-iqpi-mode="wallpaper"] #root > div,
      html[data-iqpi-mode="wallpaper"] body[data-agy-theme] .agy-shell,
      html[data-iqpi-mode="wallpaper"] body[data-agy-theme] .agy-inset-shell,
      html[data-iqpi-mode="wallpaper"] body[data-agy-theme] .agy-sheet,
      html[data-iqpi-mode="wallpaper"] .agy-shell,
      html[data-iqpi-mode="wallpaper"] .agy-inset-shell,
      html[data-iqpi-mode="wallpaper"] .agy-sheet,
      html[data-iqpi-mode="wallpaper"] .agy-sheet[data-sheet-inset] [data-main-content-body],
      html[data-iqpi-mode="wallpaper"] .agy-inset-shell [data-side-panel-body],
      html[data-iqpi-mode="wallpaper"] .bg-background,
      html[data-iqpi-mode="wallpaper"] [data-testid="conversation-view"] {
        background: transparent !important;
        background-color: transparent !important;
      }
      html[data-iqpi-mode="wallpaper"] #root {
        position: relative;
        z-index: 1;
      }
      html[data-iqpi-mode="wallpaper"] .bg-sidebar.h-full {
        background-color: ${themeSidebarBg} !important;
        ${panelBlurCss}
      }
      html[data-iqpi-mode="wallpaper"] .bg-sidebar:not(.h-full),
      html[data-iqpi-mode="wallpaper"] [data-testid="project-header"] {
        background-color: transparent !important;
      }
      html[data-iqpi-mode="wallpaper"] .surface-composer-card {
        background-color: ${themeCardBg} !important;
        ${panelBlurCss}
      }
      html[data-iqpi-mode="wallpaper"] .surface-composer {
        background-color: ${themeComposerBg} !important;
      }
      html[data-iqpi-mode="wallpaper"] .agy-user-bubble {
        background-color: ${themeUserBubbleBg} !important;
      }
      html[data-iqpi-mode="wallpaper"] [data-native-scrollbar]::-webkit-scrollbar { width: 6px; height: 6px; }
      html[data-iqpi-mode="wallpaper"] [data-native-scrollbar]::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
      html[data-iqpi-mode="wallpaper"] [data-native-scrollbar]::-webkit-scrollbar-track,
      html[data-iqpi-mode="wallpaper"] [data-native-scrollbar]::-webkit-scrollbar-corner { background: transparent; }
      html[data-iqpi-mode="wallpaper"] [data-native-scrollbar]::-webkit-scrollbar-thumb {
        background-color: rgba(255, 255, 255, 0.16);
        border: 1.5px solid transparent;
        background-clip: content-box;
        border-radius: 999px;
      }
      html[data-iqpi-mode="wallpaper"] [data-native-scrollbar]::-webkit-scrollbar-thumb:hover {
        background-color: rgba(255, 255, 255, 0.34);
      }
      ${overlayBackdropRule}
      ${overlaySurfaceRule}
      ${popoverSurfaceRule}
      ${popoverInnerResetRule}
      ${tooltipToastRule}
      ${stickyPopupBgRule}
      ${sidePanelBlurRule}
      html[data-iqpi-mode="wallpaper"] .bg-foreground,
      html[data-iqpi-mode="wallpaper"] .text-background,
      html[data-iqpi-mode="wallpaper"] .group\\/option:hover .group-hover\\/option\\:text-background,
      html[data-iqpi-mode="wallpaper"] .group\\/option:focus-within .group-focus-within\\/option\\:text-background,
      html[data-iqpi-mode="wallpaper"] .group\\/option:focus-visible .group-focus-visible\\/option\\:text-background {
        --background: ${nativeBg} !important;
        --color-background: ${nativeBg} !important;
      }
      html[data-iqpi-mode="wallpaper"] [data-radix-popper-content-wrapper] > .bg-foreground:is([role="menu"], [role="listbox"]) {
        background: var(--foreground) !important;
        background-color: var(--foreground) !important;
      }
      html[data-iqpi-mode="wallpaper"] #agy-capsule-host,
      html[data-iqpi-mode="wallpaper"] [data-agy-capsule-main],
      html[data-iqpi-mode="wallpaper"] [data-agy-capsule-subagent] {
        --background: ${nativeBg} !important;
        --color-background: ${nativeBg} !important;
        --card: ${capsuleCardBg} !important;
        --color-card: ${capsuleCardBg} !important;
      }
    `;
  }

  function applyCssVarsAndRules() {
    if (!lastPayload) return;
    const mode = lastPayload.mode || 'normal';
    const isDark = detectIsDarkTheme();
    const nativeBg = readNativeBackground();
    const styleEl = ensureStyleElement();
    const layers = computeWallpaperLayers(
      lastPayload.effectiveDim ?? 70,
      lastPayload.glass?.transparency ?? 50,
      lastPayload.glass?.blur ?? 50
    );

    if (mode === 'normal') {
      stopOverlayObserver();
      clearFloatingOverlayTags();
      document.documentElement.removeAttribute('data-iqpi-mode');
      removeBackdrop();
      styleEl.textContent = buildStylesheet(lastPayload, layers, nativeBg, isDark);
      return;
    }

    document.documentElement.setAttribute('data-iqpi-mode', mode);
    if (mode === 'solid_black') {
      stopOverlayObserver();
      clearFloatingOverlayTags();
      removeBackdrop();
      styleEl.textContent = buildStylesheet(lastPayload, layers, nativeBg, isDark);
      return;
    }

    if (currentImageUrl) {
      ensureBackdrop(
        currentImageUrl,
        lastPayload.fit || 'cover',
        lastPayload.effectivePosition?.x ?? 50,
        lastPayload.effectivePosition?.y ?? 50,
        lastPayload.zoom ?? 100,
        layers
      );
    } else {
      removeBackdrop();
    }
    styleEl.textContent = buildStylesheet(lastPayload, layers, nativeBg, isDark);
    ensureOverlayObserver();
    syncFloatingOverlays();
  }

  function applyState(payload) {
    if (!payload || typeof payload !== 'object') {
      return { hasImage: Boolean(currentImageUrl), actions: [] };
    }
    lastPayload = payload;
    if (payload.imageDataUrl && payload.imageKey && payload.imageKey !== currentImageKey) {
      currentImageKey = payload.imageKey;
      currentImageUrl = payload.imageDataUrl;
    } else if (payload.hasImage === false) {
      currentImageKey = '';
      currentImageUrl = '';
    }
    applyCssVarsAndRules();
    return {
      hasImage: Boolean(currentImageUrl),
      actions: pendingActions.splice(0, pendingActions.length),
    };
  }

  function pollStatus() {
    return {
      hasImage: Boolean(currentImageUrl),
      actions: pendingActions.splice(0, pendingActions.length),
    };
  }

  function cleanup() {
    window.removeEventListener('keydown', onKeyDown, true);
    if (toastTimer) clearTimeout(toastTimer);
    stopOverlayObserver();
    clearFloatingOverlayTags();
    document.documentElement.removeAttribute('data-iqpi-mode');
    removeBackdrop();
    document.getElementById(STYLE_ID)?.remove();
    document.getElementById(TOAST_ID)?.remove();
    if (globalThis[GLOBAL_KEY]?.instanceTs === INSTANCE_TS) {
      delete globalThis[GLOBAL_KEY];
    }
  }

  globalThis[GLOBAL_KEY] = {
    instanceTs: INSTANCE_TS,
    applyState,
    pollStatus,
    cleanup,
  };
  return 'installed';
}

/** Build the self-contained script evaluated inside Antigravity main window contexts. */
export function buildInjectedScript(instanceTs = Date.now()) {
  return `(() => {\n${getBrowserMathSource()}\n${iqpiBrowserMain.toString()}\nreturn iqpiBrowserMain(${Number(instanceTs)});\n})()`;
}
