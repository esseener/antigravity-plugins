/**
 * [INPUT]: depends on sidecar_sdk (SidecarApp, Response), createConfigStore, startCdpInjector, startSelfReloadWatcher, renderPanelHtml
 * [OUTPUT]: runs the Sidecar HTTP UI, REST APIs, native Windows file/folder dialogs, rotation timer, self-reload watcher, and CDP bridge
 * [POS]: entry point of wallpaper_studio sidecar managed by Antigravity 2.0
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';
import { startCdpInjector } from './cdp_injector.mjs';
import { createConfigStore, isSafeLocalPath } from './config_store.mjs';
import { renderPanelHtml } from './panel_ui.mjs';
import { startSelfReloadWatcher } from './reload.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const POWERSHELL_EXE = `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
const JSON_MARKER = 'ORZIC_WP_JSON:';

const store = createConfigStore();
let lastGallerySeenAt = 0;
let lastRotatedAt = Date.now();

function runPowerShellDialog(script) {
  return new Promise((resolvePromise) => {
    const full = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${script}`;
    const encoded = Buffer.from(full, 'utf16le').toString('base64');
    execFile(
      POWERSHELL_EXE,
      ['-NoProfile', '-NonInteractive', '-Sta', '-EncodedCommand', encoded],
      { encoding: 'utf8', timeout: 60000, windowsHide: true },
      (err, stdout) => {
        if (err) return resolvePromise({ canceled: true, error: '系统文件选择窗口调用失败，请改用「手动填路径」或「上传/导入图片」' });
        try {
          const line = String(stdout || '')
            .split(/\r?\n/)
            .find((item) => item.startsWith(JSON_MARKER));
          if (!line) return resolvePromise({ canceled: true });
          const parsed = JSON.parse(line.slice(JSON_MARKER.length));
          if (parsed && typeof parsed === 'object' && parsed.files !== undefined) {
            parsed.files = Array.isArray(parsed.files)
              ? parsed.files.filter(Boolean)
              : (parsed.files ? [String(parsed.files)] : []);
          }
          resolvePromise(parsed);
        } catch {
          resolvePromise({ canceled: true });
        }
      }
    );
  });
}

async function pickFolderDialog() {
  if (process.platform !== 'win32') {
    return { canceled: true, unsupported: true, error: '当前系统请使用手动填写路径添加文件夹' };
  }
  return runPowerShellDialog(`
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedToolWindow
$owner.Opacity = 0
$owner.Width = 1
$owner.Height = 1
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = '选择壁纸文件夹'
try {
  $owner.Show()
  $owner.Activate()
  if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK -and $d.SelectedPath) {
    $json = @{ canceled = $false; path = $d.SelectedPath } | ConvertTo-Json -Compress
  } else {
    $json = @{ canceled = $true } | ConvertTo-Json -Compress
  }
  Write-Output ('ORZIC_WP_JSON:' + $json)
} finally {
  $d.Dispose()
  $owner.Dispose()
}`);
}

async function pickFilesDialog() {
  if (process.platform !== 'win32') {
    return { canceled: true, unsupported: true, error: '当前系统请使用「上传/导入图片」按钮选择图片' };
  }
  return runPowerShellDialog(`
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedToolWindow
$owner.Opacity = 0
$owner.Width = 1
$owner.Height = 1
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Title = '选择壁纸图片'
$d.Multiselect = $true
$d.Filter = 'Image Files|*.png;*.jpg;*.jpeg;*.jfif;*.webp;*.gif;*.bmp'
try {
  $owner.Show()
  $owner.Activate()
  if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK -and $d.FileNames.Count -gt 0) {
    $json = @{ canceled = $false; files = [string[]]@($d.FileNames) } | ConvertTo-Json -Compress -Depth 3
  } else {
    $json = @{ canceled = $true } | ConvertTo-Json -Compress
  }
  Write-Output ('ORZIC_WP_JSON:' + $json)
} finally {
  $d.Dispose()
  $owner.Dispose()
}`);
}

const app = new SidecarApp();
let injector = null;

function buildStateResponse() {
  return {
    ...store.getSnapshot(),
    cdp: injector ? injector.getStatus() : { cdpState: 'starting', attachedCount: 0, lastError: '' },
  };
}

injector = startCdpInjector({
  store,
  onStateChanged: () => { lastRotatedAt = Date.now(); },
});

app.page('/', () => renderPanelHtml());

app.api('/api/state', () => buildStateResponse(), 'GET');

app.api('/api/config', (data) => {
  const snap = store.updateConfig(data || {});
  injector?.triggerPush();
  return { ...snap, cdp: injector.getStatus() };
});

app.api('/api/step', (data) => {
  const res = store.stepSelection(Number(data?.delta ?? 1));
  lastRotatedAt = Date.now();
  injector?.triggerPush();
  return { ...res.snapshot, cdp: injector.getStatus() };
});

app.api('/api/scan', () => {
  store.scanLibrary();
  injector?.triggerPush();
  return buildStateResponse();
});

app.api('/api/import-iqpi', () => {
  const res = store.importFromIqpi();
  if (!res.ok) return { error: res.error };
  injector?.triggerPush();
  return { ...res.snapshot, cdp: injector.getStatus() };
});

app.api('/api/folders/add-dialog', async () => {
  const picked = await pickFolderDialog();
  if (picked.canceled || !picked.path) return { canceled: true, unsupported: Boolean(picked.unsupported), error: picked.error };
  const snap = store.addFolders([picked.path]);
  injector?.triggerPush();
  return { ...snap, cdp: injector.getStatus() };
});

function stripMatchingQuotes(value) {
  const trimmed = String(value || '').trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1).trim();
    }
  }
  return trimmed;
}

app.api('/api/folders/add-path', (data) => {
  const rawPath = stripMatchingQuotes(data?.path);
  if (!rawPath) return { error: '请输入本机图片文件夹路径' };
  if (!isSafeLocalPath(rawPath)) {
    return { error: '请输入有效的本机绝对文件夹路径（不支持相对路径或网络/设备路径）' };
  }
  const dirPath = resolvePath(rawPath);
  let st;
  try {
    st = statSync(dirPath);
  } catch {
    return { error: '文件夹不存在或无法访问，请检查路径后重试' };
  }
  if (!st.isDirectory()) {
    return { error: '所填路径不是文件夹，请填写图片所在目录' };
  }
  const snap = store.addFolders([dirPath]);
  injector?.triggerPush();
  return { ...snap, cdp: injector.getStatus() };
});

app.api('/api/folders/remove', (data) => {
  const snap = store.removeFolder(String(data?.folder || ''));
  injector?.triggerPush();
  return { ...snap, cdp: injector.getStatus() };
});

app.api('/api/files/add-dialog', async () => {
  const picked = await pickFilesDialog();
  if (picked.canceled || !Array.isArray(picked.files) || picked.files.length === 0) {
    return { canceled: true, unsupported: Boolean(picked.unsupported), error: picked.error };
  }
  const snap = store.addDirectFiles(picked.files);
  injector?.triggerPush();
  return { ...snap, cdp: injector.getStatus() };
});

app.api('/api/files/upload', (data) => {
  const files = Array.isArray(data?.files) ? data.files : [];
  if (files.length === 0) {
    return { error: '请选择至少一张图片文件' };
  }
  const res = store.saveUploadedImages(files);
  if (res.uploadedCount > 0) {
    injector?.triggerPush();
  }
  if (res.uploadedCount === 0) {
    return {
      ...res.snapshot,
      uploadedCount: 0,
      skippedCount: res.skippedCount,
      error: '所选文件不是有效的图片格式（或超过 20MB 限制）',
      cdp: injector.getStatus(),
    };
  }
  return {
    ...res.snapshot,
    uploadedCount: res.uploadedCount,
    skippedCount: res.skippedCount,
    cdp: injector.getStatus(),
  };
});

app.api('/api/files/remove', (data) => {
  const snap = store.removeDirectFile(String(data?.file || ''));
  injector?.triggerPush();
  return { ...snap, cdp: injector.getStatus() };
});

app.api('/api/gallery-heartbeat', () => {
  lastGallerySeenAt = Date.now();
  return { ok: true };
});

app.api('/api/image', (data) => {
  try {
    const record = store.getImageRecordById(data?.id);
    if (!record) return new Response('Not found', { status: 404, contentType: 'text/plain; charset=utf-8' });
    const payload = store.readWallpaperBuffer(record.path);
    if (!payload) return new Response('Invalid image', { status: 404, contentType: 'text/plain; charset=utf-8' });
    return new Response(payload.buffer, {
      status: 200,
      contentType: payload.mime,
      headers: {
        'Cache-Control': 'private, max-age=120',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new Response('Failed to load image', { status: 500, contentType: 'text/plain; charset=utf-8' });
  }
}, 'GET');

const rotationTimer = setInterval(() => {
  const snap = store.getSnapshot();
  const cfg = snap.config;
  if (cfg.mode !== 'wallpaper' || !cfg.rotation?.enabled || snap.library.length < 2) return;
  if (Date.now() - lastGallerySeenAt < 25_000) return;
  const intervalMs = Math.max(1, cfg.rotation.minutes) * 60_000;
  if (Date.now() - lastRotatedAt >= intervalMs) {
    lastRotatedAt = Date.now();
    store.stepSelection(1);
    injector?.triggerPush();
  }
}, 15_000);

const stopSelfReload = startSelfReloadWatcher(HERE, () => shutdown());

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  stopSelfReload();
  clearInterval(rotationTimer);
  injector?.stop();
  void app.close().finally(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.run();
