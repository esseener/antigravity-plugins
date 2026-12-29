/**
 * [INPUT]: depends on runtime state payload passed by server.mjs and the sidecar_sdk /preload.js host bridge
 * [OUTPUT]: exports renderPanelHtml() returning the self-contained Sidecar Web UI (native neutral style, fine scrollbars, custom sliders and switches)
 * [POS]: Sidecar presentation layer within wallpaper_studio; mirrors the translucent wallpaper surface of the host and talks to server.mjs REST APIs via x-sidecar-token
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */

/** Render the self-contained HTML control panel for Antigravity auxiliary side pane. */
export function renderPanelHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>壁纸</title>
<script src="/preload.js"></script>
<style>
  :root {
    --wp-bg-fallback: #ffffff;
    --wp-fg: var(--foreground, #14151a);
    --wp-fg-strong: var(--foreground, #111217);
    --wp-muted: var(--secondary-foreground, #525560);
    --wp-hint: rgba(20, 21, 26, 0.66);
    --wp-surface: rgba(15, 23, 42, 0.055);
    --wp-surface-hover: rgba(15, 23, 42, 0.10);
    --wp-hairline: rgba(15, 23, 42, 0.11);
    --wp-active-bg: rgba(15, 23, 42, 0.13);
    --wp-active-border: rgba(15, 23, 42, 0.24);
    --wp-seg-bg: rgba(15, 23, 42, 0.06);
    --wp-input-bg: rgba(15, 23, 42, 0.05);
    --wp-track-fill: rgba(20, 21, 26, 0.70);
    --wp-track-bg: rgba(20, 21, 26, 0.16);
    --wp-thumb-bg: #18181b;
    --wp-thumb-shadow: 0 1px 4px rgba(0, 0, 0, 0.24);
    --wp-sw-bg: rgba(15, 23, 42, 0.20);
    --wp-sw-knob: #ffffff;
    --wp-sw-checked-bg: rgba(20, 21, 26, 0.84);
    --wp-sw-checked-knob: #ffffff;
    --wp-scroll-thumb: rgba(15, 23, 42, 0.22);
    --wp-scroll-thumb-hover: rgba(15, 23, 42, 0.38);
    --wp-scroll-thumb-active: rgba(15, 23, 42, 0.54);
    --wp-focus-ring: rgba(15, 23, 42, 0.22);
    --wp-card-bg: rgba(15, 23, 42, 0.05);
    --wp-card-active: rgba(15, 23, 42, 0.78);
    --wp-danger: #c93b32;
    --wp-ok: #2e8555;
    --wp-warn: #a66f14;
    --wp-ease: cubic-bezier(0.16, 1, 0.3, 1);
    --wp-panel-bg-alpha: 0.16;
  }
  @media (prefers-color-scheme: light) {
    :root {
      color-scheme: light;
      --wp-bg-fallback: #ffffff;
      --wp-fg: var(--foreground, #14151a);
      --wp-fg-strong: var(--foreground, #111217);
      --wp-muted: var(--secondary-foreground, #525560);
      --wp-hint: rgba(20, 21, 26, 0.66);
      --wp-surface: rgba(15, 23, 42, 0.055);
      --wp-surface-hover: rgba(15, 23, 42, 0.10);
      --wp-hairline: rgba(15, 23, 42, 0.11);
      --wp-active-bg: rgba(15, 23, 42, 0.13);
      --wp-active-border: rgba(15, 23, 42, 0.24);
    }
  }
  @media (prefers-color-scheme: dark) {
    :root {
      color-scheme: dark;
      --wp-bg-fallback: #121316;
      --wp-fg: var(--foreground, #f2f2f5);
      --wp-fg-strong: var(--foreground, #f2f2f5);
      --wp-muted: var(--secondary-foreground, #c2c4ce);
      --wp-hint: rgba(224, 226, 235, 0.72);
      --wp-surface: rgba(255, 255, 255, 0.045);
      --wp-surface-hover: rgba(255, 255, 255, 0.09);
      --wp-hairline: rgba(255, 255, 255, 0.08);
      --wp-active-bg: rgba(255, 255, 255, 0.14);
      --wp-active-border: rgba(255, 255, 255, 0.24);
      --wp-seg-bg: rgba(0, 0, 0, 0.28);
      --wp-input-bg: rgba(0, 0, 0, 0.25);
      --wp-track-fill: rgba(255, 255, 255, 0.68);
      --wp-track-bg: rgba(255, 255, 255, 0.14);
      --wp-thumb-bg: #f4f4f5;
      --wp-thumb-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
      --wp-sw-bg: rgba(255, 255, 255, 0.16);
      --wp-sw-knob: #d4d4d8;
      --wp-sw-checked-bg: rgba(255, 255, 255, 0.78);
      --wp-sw-checked-knob: #18181b;
      --wp-scroll-thumb: rgba(255, 255, 255, 0.15);
      --wp-scroll-thumb-hover: rgba(255, 255, 255, 0.32);
      --wp-scroll-thumb-active: rgba(255, 255, 255, 0.48);
      --wp-focus-ring: rgba(255, 255, 255, 0.25);
      --wp-card-bg: rgba(255, 255, 255, 0.05);
      --wp-card-active: rgba(255, 255, 255, 0.85);
      --wp-danger: #e5736b;
      --wp-ok: #6fbf8b;
      --wp-warn: #d9a74f;
    }
  }
  * { box-sizing: border-box; }
  html { background: transparent !important; }
  html, body { margin: 0; padding: 0; }
  body {
    background: transparent !important;
    color: var(--wp-fg) !important;
    font-family: var(--agy-font-family, var(--font-sans, "Google Sans Flex", "Google Sans", system-ui, -apple-system, "Segoe UI", "Microsoft YaHei UI", sans-serif)) !important;
    font-size: 12.5px;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
    user-select: none;
  }
  body[data-wp-mode="wallpaper"],
  body[data-wp-mode="solid_black"] {
    color-scheme: dark;
    --wp-fg: #f2f2f5;
    --wp-fg-strong: #f2f2f5;
    --wp-muted: #c2c4ce;
    --wp-hint: rgba(224, 226, 235, 0.72);
    --wp-surface: rgba(255, 255, 255, 0.045);
    --wp-surface-hover: rgba(255, 255, 255, 0.09);
    --wp-hairline: rgba(255, 255, 255, 0.08);
    --wp-active-bg: rgba(255, 255, 255, 0.14);
    --wp-active-border: rgba(255, 255, 255, 0.24);
    --wp-seg-bg: rgba(0, 0, 0, 0.28);
    --wp-input-bg: rgba(0, 0, 0, 0.25);
    --wp-track-fill: rgba(255, 255, 255, 0.68);
    --wp-track-bg: rgba(255, 255, 255, 0.14);
    --wp-thumb-bg: #f4f4f5;
    --wp-thumb-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
    --wp-sw-bg: rgba(255, 255, 255, 0.16);
    --wp-sw-knob: #d4d4d8;
    --wp-sw-checked-bg: rgba(255, 255, 255, 0.78);
    --wp-sw-checked-knob: #18181b;
    --wp-scroll-thumb: rgba(255, 255, 255, 0.15);
    --wp-scroll-thumb-hover: rgba(255, 255, 255, 0.32);
    --wp-scroll-thumb-active: rgba(255, 255, 255, 0.48);
    --wp-focus-ring: rgba(255, 255, 255, 0.25);
    --wp-card-bg: rgba(255, 255, 255, 0.05);
    --wp-card-active: rgba(255, 255, 255, 0.85);
    --wp-danger: #e5736b;
    --wp-ok: #6fbf8b;
    --wp-warn: #d9a74f;
  }
  body[data-wp-mode="wallpaper"] {
    background: rgba(8, 10, 14, var(--wp-panel-bg-alpha)) !important;
  }
  body[data-wp-mode="normal"] { background: var(--background, var(--wp-bg-fallback)) !important; }
  body[data-wp-mode="solid_black"] {
    background: #000000 !important;
  }

  /* ---- fine scrollbars ---- */
  html::-webkit-scrollbar, body::-webkit-scrollbar, .gallery::-webkit-scrollbar { width: 6px; height: 6px; }
  html::-webkit-scrollbar-button, body::-webkit-scrollbar-button, .gallery::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
  html::-webkit-scrollbar-track, body::-webkit-scrollbar-track, .gallery::-webkit-scrollbar-track,
  html::-webkit-scrollbar-corner, body::-webkit-scrollbar-corner, .gallery::-webkit-scrollbar-corner { background: transparent; }
  html::-webkit-scrollbar-thumb, body::-webkit-scrollbar-thumb, .gallery::-webkit-scrollbar-thumb {
    background: var(--wp-scroll-thumb);
    border: 1.5px solid transparent;
    background-clip: content-box;
    border-radius: 999px;
  }
  html::-webkit-scrollbar-thumb:hover, body::-webkit-scrollbar-thumb:hover, .gallery::-webkit-scrollbar-thumb:hover {
    background: var(--wp-scroll-thumb-hover);
    border: 1px solid transparent;
    background-clip: content-box;
  }
  html::-webkit-scrollbar-thumb:active, body::-webkit-scrollbar-thumb:active, .gallery::-webkit-scrollbar-thumb:active { background: var(--wp-scroll-thumb-active); background-clip: content-box; }

  .wrap { padding: 10px 12px 18px; display: flex; flex-direction: column; gap: 0; max-width: 640px; margin: 0 auto; }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 0 10px; }
  .title-box { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .title { font-size: 13.5px; font-weight: 600; color: var(--wp-fg-strong); }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--wp-muted); flex: none; transition: background 0.2s; }
  .dot.ok { background: var(--wp-ok); }
  .dot.warn { background: var(--wp-warn); }
  .cdp-text { font-size: 11px; color: var(--wp-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .actions { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; }
  .sec { padding: 11px 0; border-top: 1px solid var(--wp-hairline); display: flex; flex-direction: column; gap: 9px; }
  .sec-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 22px; }
  .sec-title { font-size: 11.5px; font-weight: 600; letter-spacing: 0.3px; color: var(--wp-muted); }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .hint { font-size: 11px; color: var(--wp-hint); }
  .err { color: var(--wp-danger); font-size: 11.5px; }
  .diag-banner {
    display: none; padding: 7px 9px; margin-bottom: 8px; border-radius: 7px;
    background: var(--wp-surface); border: 1px solid var(--wp-hairline);
    font-size: 11px; color: var(--wp-hint); line-height: 1.5;
  }
  .manual-row {
    display: none; align-items: center; gap: 6px;
  }
  .manual-row.open { display: flex; }
  input[type="text"] {
    flex: 1; min-width: 0; padding: 4px 8px; border-radius: 6px; border: 1px solid var(--wp-hairline);
    background: var(--wp-input-bg); color: var(--wp-fg-strong); font: inherit; font-size: 11.5px; outline: none;
  }
  input[type="text"]:focus { border-color: var(--wp-active-border); }

  button {
    font: inherit; color: var(--wp-fg); background: var(--wp-surface);
    border: 1px solid transparent; border-radius: 6px; padding: 3px 9px; cursor: pointer;
    display: inline-flex; align-items: center; gap: 5px; line-height: 1.5;
    transition: background 0.15s var(--wp-ease), border-color 0.15s var(--wp-ease), color 0.15s;
  }
  button:hover { background: var(--wp-surface-hover); color: var(--wp-fg-strong); }
  button:active { background: var(--wp-active-bg); }
  button:disabled { opacity: 0.4; cursor: not-allowed; }
  button svg { width: 13px; height: 13px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .ghost { background: transparent; }

  .seg { display: flex; width: 100%; gap: 2px; padding: 2px; background: var(--wp-seg-bg); border: 1px solid var(--wp-hairline); border-radius: 8px; }
  .mini-btn { padding: 0 6px; font-size: 11px; background: transparent; color: var(--wp-hint); }
  .seg button { flex: 1; justify-content: center; background: transparent; border-radius: 6px; padding: 4px 6px; color: var(--wp-muted); }
  .seg button:hover { color: var(--wp-fg-strong); background: var(--wp-surface-hover); }
  .seg button.active { background: var(--wp-active-bg); color: var(--wp-fg-strong); border-color: var(--wp-active-border); }

  /* ---- sliders ---- */
  .slider-item { display: flex; flex-direction: column; gap: 5px; }
  .slider-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .slider-val { color: var(--wp-fg-strong); font-variant-numeric: tabular-nums; min-width: 36px; text-align: right; }
  .slider-row { display: flex; align-items: center; gap: 8px; }
  input[type="range"] {
    -webkit-appearance: none; appearance: none; flex: 1; height: 14px; margin: 0; background: transparent; cursor: pointer;
  }
  input[type="range"]::-webkit-slider-runnable-track {
    height: 3px; border-radius: 999px;
    background: linear-gradient(to right, var(--wp-track-fill) 0%, var(--wp-track-fill) var(--pct, 50%), var(--wp-track-bg) var(--pct, 50%), var(--wp-track-bg) 100%);
  }
  input[type="range"]::-webkit-slider-thumb {
    -webkit-appearance: none; appearance: none; width: 12px; height: 12px; margin-top: -4.5px; border-radius: 50%;
    background: var(--wp-thumb-bg); border: none; box-shadow: var(--wp-thumb-shadow); transition: transform 0.15s var(--wp-ease);
  }
  input[type="range"]:hover::-webkit-slider-thumb { transform: scale(1.15); }
  input[type="range"]:active::-webkit-slider-thumb { transform: scale(1.05); }
  input[type="range"]:disabled { opacity: 0.4; cursor: not-allowed; }
  input[type="range"]:focus-visible { outline: none; }
  input[type="range"]:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 3px var(--wp-focus-ring); }

  /* ---- switches ---- */
  label.toggle { display: inline-flex; align-items: center; gap: 7px; cursor: pointer; color: var(--wp-fg); }
  input.sw {
    -webkit-appearance: none; appearance: none; position: relative; width: 28px; height: 16px; margin: 0; flex: none;
    border-radius: 999px; background: var(--wp-sw-bg); cursor: pointer; transition: background 0.2s var(--wp-ease);
  }
  input.sw::after {
    content: ""; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%;
    background: var(--wp-sw-knob); transition: transform 0.2s var(--wp-ease), background 0.2s;
  }
  input.sw:checked { background: var(--wp-sw-checked-bg); }
  input.sw:checked::after { transform: translateX(12px); background: var(--wp-sw-checked-knob); }
  input.sw:disabled { opacity: 0.4; cursor: not-allowed; }
  input[type="number"] {
    width: 56px; padding: 3px 6px; border-radius: 6px; border: 1px solid var(--wp-hairline);
    background: var(--wp-input-bg); color: var(--wp-fg-strong); font: inherit; outline: none;
  }
  input[type="number"]:focus { border-color: var(--wp-active-border); }

  /* ---- library ---- */
  .folder-list { display: flex; flex-direction: column; gap: 4px; }
  .folder-list:empty { display: none; }
  .folder-pill {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 3px 4px 3px 8px; border-radius: 6px; background: var(--wp-surface); font-size: 11.5px; word-break: break-all;
  }
  .gallery {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 6px;
    max-height: 260px; overflow-y: auto; scrollbar-gutter: stable; padding: 2px;
  }
  .thumb-card {
    position: relative; border-radius: 6px; overflow: hidden; aspect-ratio: 16 / 10;
    border: 1px solid transparent; background: var(--wp-card-bg); cursor: pointer;
    transition: transform 0.18s var(--wp-ease), outline-color 0.15s;
    outline: 1.5px solid transparent; outline-offset: 1px;
  }
  .thumb-card:hover { transform: scale(1.025); }
  .thumb-card.active { outline-color: var(--wp-card-active); }
  .thumb-card img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .thumb-broken {
    position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
    font-size: 10.5px; color: var(--wp-hint); background: var(--wp-surface); padding-bottom: 14px;
  }
  .thumb-dim { position: absolute; top: 4px; right: 4px; padding: 0 5px; border-radius: 4px; font-size: 10px; background: rgba(0, 0, 0, 0.7); color: #f2f2f5; }
  .thumb-name {
    position: absolute; left: 0; right: 0; bottom: 0; padding: 8px 5px 2px; font-size: 10px;
    background: linear-gradient(180deg, transparent, rgba(0, 0, 0, 0.8)); color: #e6e8ee;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .sel-card { display: none; flex-direction: column; gap: 8px; padding: 8px 10px; border-radius: 8px; background: var(--wp-surface); }
  .sel-name { font-weight: 500; max-width: 58%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--wp-fg-strong); }
</style>
</head>
<body data-wp-mode="">
<div class="wrap">
  <div class="top">
    <div class="title-box">
      <span id="cdpDot" class="dot"></span>
      <span class="title">壁纸</span>
      <span id="cdpText" class="cdp-text">检测中…</span>
    </div>
    <div class="actions">
      <button id="btnImportIqpi" class="ghost" title="从 iqpi 的 wallpaper.json 只读导入配置与图库">
        <svg viewBox="0 0 16 16"><path d="M8 2v8M5 7l3 3 3-3M3 13h10"/></svg>导入 iqpi
      </button>
      <button id="btnScan" class="ghost" title="重新扫描图库">
        <svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.5-3.5M13 3v3h-3"/></svg>刷新
      </button>
    </div>
  </div>
  <div id="statusMsg" class="hint" style="display:none;padding-bottom:8px"></div>
  <div id="cdpHintBanner" class="diag-banner"></div>

  <div class="sec" style="border-top:none;padding-top:2px">
    <div class="seg" id="modeSeg">
      <button data-mode="normal">默认</button>
      <button data-mode="wallpaper">壁纸</button>
      <button data-mode="solid_black">纯黑</button>
    </div>
    <div class="hint">快捷键：Alt+Shift+W 切换模式 · Alt+Shift+←/→ 换图</div>
  </div>

  <div class="sec">
    <div class="sec-head">
      <span class="sec-title">图库（<span id="libCount">0</span>）</span>
      <div class="actions">
        <button id="btnAddFolder"><svg viewBox="0 0 16 16"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.4 1.5h5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"/></svg>文件夹</button>
        <button id="btnAddFile"><svg viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="6" cy="7" r="1.2"/><path d="M2.5 12l3.5-3.2 2.5 2 2-1.6 3 2.8"/></svg>图片</button>
        <button id="btnUploadFiles" title="跨平台直接上传/导入本地图片（安全保存到插件数据目录）"><svg viewBox="0 0 16 16"><path d="M8 10V2.5M5 5.5L8 2.5l3 3M3 12.5h10"/></svg>上传/导入图片</button>
        <button id="btnToggleManualPath" class="ghost" title="手动输入本地图片文件夹路径">手动填路径</button>
      </div>
    </div>
    <input type="file" id="inpUploadFiles" accept="image/*" multiple hidden />
    <div id="manualFolderRow" class="manual-row">
      <input type="text" id="inpManualFolder" placeholder="输入本机图片文件夹路径，按回车添加" />
      <button id="btnManualFolderAdd">添加</button>
    </div>
    <div id="folderList" class="folder-list"></div>
    <div id="gallery" class="gallery"></div>
    <div id="selectedCard" class="sel-card">
      <div class="row">
        <span id="selName" class="sel-name"></span>
        <label class="toggle"><input type="checkbox" class="sw" id="chkSelDim" /><span>独立压暗</span></label>
      </div>
      <div class="slider-item">
        <div class="slider-top"><span>当前壁纸压暗</span><span id="valSelDim" class="slider-val">70%</span></div>
        <div class="slider-row"><input id="rngSelDim" type="range" min="0" max="100" /></div>
      </div>
    </div>
  </div>

  <div class="sec">
    <div class="sec-head">
      <span class="sec-title">观感</span>
      <label class="toggle"><input type="checkbox" class="sw" id="chkUniformDim" /><span>统一全部</span></label>
    </div>
    <div class="slider-item">
      <div class="slider-top"><span>全局压暗</span><span id="valDim" class="slider-val">70%</span></div>
      <div class="slider-row"><input id="rngDim" type="range" min="0" max="100" /></div>
    </div>
    <div class="slider-item">
      <div class="slider-top"><span>界面透明度</span><span class="actions"><button id="btnResetTrans" class="mini-btn">重置</button><span id="valTrans" class="slider-val">50%</span></span></div>
      <div class="slider-row"><input id="rngTrans" type="range" min="0" max="100" /></div>
    </div>
    <div class="slider-item">
      <div class="slider-top"><span>控件磨砂模糊</span><span class="actions"><button id="btnResetBlur" class="mini-btn">清零</button><span id="valBlur" class="slider-val">50%</span></span></div>
      <div class="slider-row"><input id="rngBlur" type="range" min="0" max="100" /></div>
      <div class="hint">仅作用于侧栏、输入框与面板，壁纸本身保持清晰</div>
    </div>
  </div>

  <div class="sec">
    <div class="sec-head">
      <span class="sec-title">构图</span>
      <button id="btnCenterPos" class="ghost">居中重置</button>
    </div>
    <div class="seg" id="fitSeg">
      <button data-fit="cover">覆盖</button>
      <button data-fit="contain">完整</button>
      <button data-fit="stretch">拉伸</button>
    </div>
    <div class="slider-item">
      <div class="slider-top"><span>水平位置 X</span><span id="valPosX" class="slider-val">50%</span></div>
      <div class="slider-row"><input id="rngPosX" type="range" min="0" max="100" /></div>
    </div>
    <div class="slider-item">
      <div class="slider-top"><span>垂直位置 Y</span><span id="valPosY" class="slider-val">50%</span></div>
      <div class="slider-row"><input id="rngPosY" type="range" min="0" max="100" /></div>
    </div>
    <div class="slider-item">
      <div class="slider-top"><span>画面缩放</span><span id="valZoom" class="slider-val">100%</span></div>
      <div class="slider-row"><input id="rngZoom" type="range" min="100" max="200" /></div>
    </div>
  </div>

  <div class="sec">
    <div class="sec-head"><span class="sec-title">轮换</span></div>
    <div class="row">
      <label class="toggle"><input type="checkbox" class="sw" id="chkRot" /><span>定时轮换</span></label>
      <div class="actions">
        <input type="number" id="numRotMin" min="1" max="1440" />
        <span class="hint">分钟</span>
        <button id="btnPrev"><svg viewBox="0 0 16 16"><path d="M10 3L5 8l5 5"/></svg>上一张</button>
        <button id="btnNext">下一张<svg viewBox="0 0 16 16"><path d="M6 3l5 5-5 5"/></svg></button>
      </div>
    </div>
  </div>
</div>

<script>
(() => {
  const token = new URLSearchParams(location.search).get('token') || '';
  const apiHeaders = token ? { 'x-sidecar-token': token, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
  const withToken = (path) => token ? path + (path.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token) : path;
  const $ = (id) => document.getElementById(id);
  let state = null;
  let pushTimer = 0;
  let pendingPatch = null;

  async function api(path, method = 'GET', body) {
    const res = await fetch(withToken(path), {
      method,
      headers: apiHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!res.ok) {
      if (res.status === 413) {
        throw new Error('请求内容过大（413），请分批或压缩图片后重试');
      }
      const msg = (parsed && typeof parsed.error === 'string' && parsed.error) || ('请求失败（HTTP ' + res.status + '）');
      throw new Error(msg);
    }
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('服务端返回了无效响应格式');
    }
    return parsed;
  }

  function showMsg(text, isErr = false) {
    const el = $('statusMsg');
    if (!text) { el.style.display = 'none'; return; }
    el.textContent = text;
    el.className = isErr ? 'err' : 'hint';
    el.style.display = 'block';
  }

  function setPct(el) {
    const min = Number(el.min) || 0;
    const max = Number(el.max) || 100;
    const pct = ((Number(el.value) - min) / (max - min)) * 100;
    el.style.setProperty('--pct', Math.max(0, Math.min(100, pct)) + '%');
  }

  function setRange(id, value) {
    const el = $(id);
    el.value = value;
    setPct(el);
  }

  function mergePatch(target, src) {
    const out = { ...target };
    for (const [k, v] of Object.entries(src || {})) {
      if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
        out[k] = mergePatch(out[k], v);
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  function schedulePatch(patch) {
    pendingPatch = mergePatch(pendingPatch || {}, patch);
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(async () => {
      const toSend = pendingPatch;
      pendingPatch = null;
      pushTimer = 0;
      if (!toSend) return;
      try {
        state = await api('/api/config', 'POST', toSend);
        render();
      } catch (e) { showMsg(e.message, true); }
    }, 60);
  }

  function bindRange(id, valId, suffix, toPatch) {
    const el = $(id);
    el.addEventListener('input', () => {
      setPct(el);
      $(valId).textContent = el.value + suffix;
      schedulePatch(toPatch(Number(el.value)));
    });
  }

  function render() {
    if (!state) return;
    const cfg = state.config;
    const cdp = state.cdp || {};
    document.body.dataset.wpMode = cfg.mode;
    document.documentElement.style.setProperty('--wp-panel-bg-alpha', (0.26 + (1 - cfg.glass.transparency / 100) * 0.48).toFixed(3));

    const dot = $('cdpDot');
    const text = $('cdpText');
    const isAttached = cdp.cdpState === 'ok' && cdp.attachedCount > 0;
    if (isAttached) {
      dot.className = 'dot ok';
      text.textContent = '已连接主窗口';
      text.title = '';
    } else if (cdp.cdpState === 'missing') {
      dot.className = 'dot warn';
      text.textContent = '未连接显示层';
      text.title = '当前尚未连接主窗口显示层，请确认以支持连接的方式重启 Antigravity';
    } else {
      dot.className = 'dot';
      text.textContent = cdp.lastError || '连接主窗口中…';
      text.title = '';
    }

    const hintBanner = $('cdpHintBanner');
    const shouldShowDiag = cdp.cdpState === 'missing' || ((state.library || []).length > 0 && cfg.mode === 'wallpaper' && !isAttached);
    if (shouldShowDiag) {
      hintBanner.textContent = '当前尚未连接主窗口显示层（图片已保存到图库并可预览）；请确认以支持连接的方式重启 Antigravity 后生效。';
      hintBanner.style.display = 'block';
    } else {
      hintBanner.style.display = 'none';
    }

    $('btnImportIqpi').style.display = state.iqpiAvailable ? '' : 'none';
    for (const btn of document.querySelectorAll('#modeSeg button')) {
      btn.classList.toggle('active', btn.dataset.mode === cfg.mode);
    }
    for (const btn of document.querySelectorAll('#fitSeg button')) {
      btn.classList.toggle('active', btn.dataset.fit === cfg.fit);
    }

    $('chkUniformDim').checked = Boolean(cfg.uniformDim);
    setRange('rngDim', cfg.dim);
    $('valDim').textContent = cfg.dim + '%';
    setRange('rngTrans', cfg.glass.transparency);
    $('valTrans').textContent = cfg.glass.transparency + '%';
    setRange('rngBlur', cfg.glass.blur);
    $('valBlur').textContent = cfg.glass.blur + '%';

    const pos = state.effectivePosition || cfg.position;
    setRange('rngPosX', pos.x);
    $('valPosX').textContent = pos.x + '%';
    setRange('rngPosY', pos.y);
    $('valPosY').textContent = pos.y + '%';
    setRange('rngZoom', cfg.zoom);
    $('valZoom').textContent = cfg.zoom + '%';

    $('chkRot').checked = Boolean(cfg.rotation.enabled);
    if (document.activeElement !== $('numRotMin')) $('numRotMin').value = cfg.rotation.minutes;

    const folderList = $('folderList');
    folderList.innerHTML = '';
    for (const dir of cfg.folders) {
      const row = document.createElement('div');
      row.className = 'folder-pill';
      const span = document.createElement('span');
      span.textContent = dir;
      const rm = document.createElement('button');
      rm.className = 'ghost';
      rm.textContent = '移除';
      rm.onclick = async () => {
        try {
          state = await api('/api/folders/remove', 'POST', { folder: dir });
          render();
        } catch (e) { showMsg(e.message, true); }
      };
      row.appendChild(span);
      row.appendChild(rm);
      folderList.appendChild(row);
    }

    const selItem = (state.library || []).find((x) => x.id === state.selectedId);
    const selCard = $('selectedCard');
    if (selItem) {
      selCard.style.display = 'flex';
      $('selName').textContent = selItem.name;
      $('chkSelDim').checked = Boolean(state.selectedDim?.enabled);
      $('chkSelDim').disabled = Boolean(cfg.uniformDim);
      const sdVal = state.selectedDim?.percent ?? cfg.dim;
      setRange('rngSelDim', sdVal);
      $('rngSelDim').disabled = Boolean(cfg.uniformDim);
      $('valSelDim').textContent = sdVal + '%';
    } else {
      selCard.style.display = 'none';
    }

    $('libCount').textContent = String((state.library || []).length);
    const gallery = $('gallery');
    const prevScroll = gallery.scrollTop;
    gallery.innerHTML = '';
    for (const item of state.library || []) {
      const card = document.createElement('div');
      card.className = 'thumb-card' + (item.id === state.selectedId ? ' active' : '');
      card.onclick = async () => {
        try {
          state = await api('/api/config', 'POST', { selectedId: item.id, mode: 'wallpaper' });
          render();
        } catch (e) { showMsg(e.message, true); }
      };
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.src = withToken('/api/image?id=' + encodeURIComponent(item.id) + '&v=' + encodeURIComponent(String(item.mtimeMs || 0)));
      img.alt = item.name;
      img.onerror = () => {
        img.style.display = 'none';
        if (!card.querySelector('.thumb-broken')) {
          const broken = document.createElement('div');
          broken.className = 'thumb-broken';
          broken.textContent = '无法读取';
          card.insertBefore(broken, img.nextSibling);
        }
      };
      card.appendChild(img);
      if (item.dimEnabled && !cfg.uniformDim) {
        const dBadge = document.createElement('span');
        dBadge.className = 'thumb-dim';
        dBadge.textContent = item.dimPercent + '%';
        card.appendChild(dBadge);
      }
      const name = document.createElement('div');
      name.className = 'thumb-name';
      name.textContent = item.name;
      card.appendChild(name);
      gallery.appendChild(card);
    }
    gallery.scrollTop = prevScroll;
  }

  $('modeSeg').addEventListener('click', (e) => {
    const mode = e.target?.dataset?.mode;
    if (mode) schedulePatch({ mode });
  });
  $('fitSeg').addEventListener('click', (e) => {
    const fit = e.target?.dataset?.fit;
    if (fit) schedulePatch({ fit });
  });

  $('chkUniformDim').addEventListener('change', (e) => schedulePatch({ uniformDim: e.target.checked }));
  bindRange('rngDim', 'valDim', '%', (v) => ({ dim: v }));
  bindRange('rngTrans', 'valTrans', '%', (v) => ({ glass: { transparency: v } }));
  bindRange('rngBlur', 'valBlur', '%', (v) => ({ glass: { blur: v } }));
  $('btnResetTrans').onclick = () => schedulePatch({ glass: { transparency: 50 } });
  $('btnResetBlur').onclick = () => schedulePatch({ glass: { blur: 0 } });

  const pushPos = () => {
    const x = Number($('rngPosX').value);
    const y = Number($('rngPosY').value);
    setPct($('rngPosX'));
    setPct($('rngPosY'));
    $('valPosX').textContent = x + '%';
    $('valPosY').textContent = y + '%';
    schedulePatch({ position: { x, y } });
  };
  $('rngPosX').addEventListener('input', pushPos);
  $('rngPosY').addEventListener('input', pushPos);
  $('btnCenterPos').onclick = () => schedulePatch({ position: { x: 50, y: 50 }, zoom: 100 });
  bindRange('rngZoom', 'valZoom', '%', (v) => ({ zoom: v }));

  $('chkRot').addEventListener('change', (e) => schedulePatch({ rotation: { enabled: e.target.checked } }));
  $('numRotMin').addEventListener('change', (e) => schedulePatch({ rotation: { minutes: Number(e.target.value) || 30 } }));
  $('btnPrev').onclick = async () => {
    try { state = await api('/api/step', 'POST', { delta: -1 }); render(); } catch (e) { showMsg(e.message, true); }
  };
  $('btnNext').onclick = async () => {
    try { state = await api('/api/step', 'POST', { delta: 1 }); render(); } catch (e) { showMsg(e.message, true); }
  };

  $('chkSelDim').addEventListener('change', (e) => schedulePatch({ selectedDim: { enabled: e.target.checked } }));
  bindRange('rngSelDim', 'valSelDim', '%', (v) => ({ selectedDim: { enabled: true, percent: v } }));

  $('btnScan').onclick = async () => {
    try { state = await api('/api/scan', 'POST', {}); render(); } catch (e) { showMsg(e.message, true); }
  };
  $('btnImportIqpi').onclick = async () => {
    try {
      const res = await api('/api/import-iqpi', 'POST', {});
      if (res.error) showMsg(res.error, true);
      else { state = res; showMsg('已从 iqpi 导入配置'); render(); }
    } catch (e) { showMsg(e.message, true); }
  };
  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const idx = result.indexOf(',');
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      reader.onerror = () => reject(new Error('读取文件失败'));
      reader.readAsDataURL(file);
    });
  }

  async function uploadSelectedFiles(fileList) {
    const picked = Array.from(fileList || []);
    if (picked.length === 0) return;
    const batch = picked.slice(0, 10);
    const overflowSkipped = Math.max(0, picked.length - batch.length);
    let uploadedCount = 0;
    let skippedCount = overflowSkipped;
    let lastErr = '';
    let latestState = null;

    try {
      for (let i = 0; i < batch.length; i += 1) {
        const f = batch[i];
        showMsg('正在导入 ' + (i + 1) + '/' + batch.length + (overflowSkipped > 0 ? '（单次最多 10 张）' : '') + '…');
        if (f.size <= 0 || f.size > 20 * 1024 * 1024) {
          skippedCount += 1;
          continue;
        }
        let dataBase64 = '';
        try {
          dataBase64 = await readFileAsBase64(f);
        } catch {
          skippedCount += 1;
          continue;
        }
        try {
          const res = await api('/api/files/upload', 'POST', {
            files: [{ name: f.name, dataBase64 }],
          });
          if (res.library) latestState = res;
          if (res.uploadedCount > 0) {
            uploadedCount += res.uploadedCount;
            skippedCount += res.skippedCount || 0;
          } else {
            skippedCount += Math.max(1, res.skippedCount || 0);
            if (res.error) lastErr = res.error;
          }
        } catch (err) {
          skippedCount += 1;
          lastErr = err?.message || '上传失败';
        }
      }

      if (latestState) {
        state = latestState;
        render();
      }

      if (uploadedCount === 0) {
        showMsg(lastErr || '所选文件超过 20MB 限制或不是有效的图片格式', true);
        return;
      }
      const modeNote = state?.config?.mode === 'wallpaper' ? '并设为当前显示' : '（已加入图库）';
      const skipNote = skippedCount > 0 ? '（已跳过 ' + skippedCount + ' 个无效文件）' : '';
      showMsg('已添加 ' + uploadedCount + ' 张壁纸' + modeNote + skipNote);
    } catch (err) {
      showMsg(err?.message || '导入图片失败', true);
    }
  }

  async function submitManualFolder() {
    const raw = ($('inpManualFolder').value || '').trim();
    if (!raw) {
      showMsg('请输入本机图片文件夹路径', true);
      return;
    }
    try {
      const res = await api('/api/folders/add-path', 'POST', { path: raw });
      if (res.error) {
        showMsg(res.error, true);
        return;
      }
      $('inpManualFolder').value = '';
      state = res;
      render();
      if (res.addedCount === 0) {
        const atLimit = (res.config?.folders || []).length >= 8;
        showMsg(atLimit ? '已达文件夹上限（最多 8 个），未新增文件夹' : '该文件夹已在图库中');
        return;
      }
      const count = (res.library || []).length;
      showMsg(count > 0 ? '已添加壁纸文件夹（当前图库共 ' + count + ' 张）' : '已添加文件夹，但暂未扫描到支持的图片');
    } catch (e) {
      showMsg(e.message, true);
    }
  }

  $('btnAddFolder').onclick = async () => {
    const prevCount = (state?.library || []).length;
    showMsg('请在弹出的系统窗口选择壁纸文件夹…');
    try {
      const res = await api('/api/folders/add-dialog', 'POST', {});
      if (res.unsupported) {
        $('manualFolderRow').classList.add('open');
        $('inpManualFolder').focus();
        showMsg('当前系统不支持原生弹窗，请在下方输入文件夹路径后按回车添加');
        return;
      }
      if (res.canceled) {
        showMsg(res.error || '', Boolean(res.error));
        return;
      }
      if (res.error) {
        showMsg(res.error, true);
        return;
      }
      state = res;
      render();
      if (res.addedCount === 0) {
        const atLimit = (res.config?.folders || []).length >= 8;
        showMsg(atLimit ? '已达文件夹上限（最多 8 个），未新增文件夹' : '该文件夹已在图库中');
        return;
      }
      const curCount = (res.library || []).length;
      showMsg(curCount > prevCount ? '已添加壁纸文件夹并设为当前显示' : '已添加壁纸文件夹（图库共 ' + curCount + ' 张）');
    } catch (e) {
      showMsg(e.message, true);
    }
  };
  $('btnAddFile').onclick = async () => {
    showMsg('请在弹出的系统窗口选择壁纸图片…');
    try {
      const res = await api('/api/files/add-dialog', 'POST', {});
      if (res.unsupported) {
        showMsg('');
        $('inpUploadFiles').click();
        return;
      }
      if (res.canceled) {
        showMsg(res.error || '', Boolean(res.error));
        return;
      }
      if (res.error) {
        showMsg(res.error, true);
        return;
      }
      state = res;
      render();
      showMsg('已添加壁纸并设为当前显示');
    } catch (e) {
      showMsg(e.message, true);
    }
  };
  $('btnUploadFiles').onclick = () => $('inpUploadFiles').click();
  $('inpUploadFiles').addEventListener('change', async (e) => {
    const files = e.target.files;
    try {
      await uploadSelectedFiles(files);
    } finally {
      e.target.value = '';
    }
  });
  $('btnToggleManualPath').onclick = () => {
    const row = $('manualFolderRow');
    row.classList.toggle('open');
    if (row.classList.contains('open')) $('inpManualFolder').focus();
  };
  $('btnManualFolderAdd').onclick = () => { void submitManualFolder(); };
  $('inpManualFolder').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void submitManualFolder();
    }
  });

  async function refreshLoop() {
    try {
      await api('/api/gallery-heartbeat', 'POST', {});
      state = await api('/api/state', 'GET');
      render();
    } catch {}
  }

  refreshLoop();
  setInterval(refreshLoop, 10000);
})();
</script>
</body>
</html>`;
}
