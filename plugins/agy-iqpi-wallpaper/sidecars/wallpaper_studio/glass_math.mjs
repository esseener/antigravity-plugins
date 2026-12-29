/**
 * [INPUT]: pure JS math for blur curve and neutral dim/transparency blending
 * [OUTPUT]: exports computeBackdropBlurPx, computeWallpaperLayers, getBrowserMathSource
 * [POS]: pure math core of wallpaper_studio; shared by server-side tests and injected browser runtime; never blurs the wallpaper image itself
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */

function clampNum(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

/** Compute CSS backdrop-filter blur radius for translucent panels (0 when opaque or zero blur; 1..28px otherwise, 12px at 50%). */
export function computeBackdropBlurPx(level, transparency) {
  const t = clampNum(transparency, 0, 100);
  const lv = clampNum(level, 0, 100);
  if (t <= 0 || lv <= 0) return 0;
  const px = lv <= 50
    ? 1 + (11 * lv) / 50
    : 12 + (16 * (lv - 50)) / 50;
  return Math.round(px * 10) / 10;
}

/** Compute neutral scrim, translucent surface alphas, and panel frost blur for Antigravity 2.41 layers. */
export function computeWallpaperLayers(dim, transparency, blur) {
  const d = clampNum(dim, 0, 100);
  const t = clampNum(transparency, 0, 100);
  const b = clampNum(blur, 0, 100);

  const dimBase = (d / 100) * 0.88;
  const opaqueRatio = 1 - t / 100;
  const scrimAlpha = Number((dimBase + (1 - dimBase) * opaqueRatio * 0.94).toFixed(4));
  const sidebarAlpha = Number((0.08 + opaqueRatio * 0.42).toFixed(4));
  const cardAlpha = Number((0.30 + opaqueRatio * 0.58).toFixed(4));
  const popoverAlpha = Number((0.72 + opaqueRatio * 0.24).toFixed(4));
  const panelBlurPx = computeBackdropBlurPx(b, t);

  return {
    scrimAlpha,
    sidebarAlpha,
    cardAlpha,
    popoverAlpha,
    panelBlurPx,
  };
}

/** Serialize math helpers for browser injection without duplicating formulas. */
export function getBrowserMathSource() {
  return [
    clampNum.toString(),
    computeBackdropBlurPx.toString(),
    computeWallpaperLayers.toString(),
  ].join('\n');
}
