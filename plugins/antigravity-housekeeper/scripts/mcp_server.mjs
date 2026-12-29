import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  PLATFORM_UNSUPPORTED_MSG,
  acquireTaskLock,
  buildTrimScriptArgs,
  buildTrimScriptEnv,
  ensureDir,
  normalizeConfig,
  readJsonSafe,
  releaseTaskLock,
  round2,
  runNodeDiskClean,
  runPsScript,
  sanitizeRuleList,
  writeJsonAtomic,
} from './lib/core.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TRIM_SCRIPT_PATH = path.join(__dirname, 'antigravity-memory-trim.ps1');
const CLEAN_SCRIPT_PATH = path.join(__dirname, 'antigravity-disk-clean.ps1');
const UI_HTML_PATH = path.join(__dirname, 'ui', 'panel.html');
const PANEL_URI = 'ui://antigravity-housekeeper/panel.html';
const PROTOCOL_VERSION = '2025-03-26';

const MAX_HISTORY_ITEMS = 200;
const UI_HISTORY_LIMIT = 30;
const STARTUP_TRIM_DELAY_MS = 45_000;
const STARTUP_DISK_DELAY_MS = 120_000;
const DISK_CHECK_INTERVAL_MS = 6 * 3600_000;
const DISK_CACHE_TTL_MS = 5 * 60_000;

function parseDataDirFromArgv(argv = process.argv.slice(2)) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--data-dir' && i + 1 < argv.length) {
      return argv[i + 1];
    }
    if (arg.startsWith('--data-dir=')) {
      return arg.slice('--data-dir='.length);
    }
  }
  return '';
}

function resolveDataDir(cliDataDir = '') {
  if (cliDataDir && cliDataDir.trim()) return path.resolve(cliDataDir.trim());
  if (process.env.PLUGIN_DATA && process.env.PLUGIN_DATA.trim()) {
    return path.resolve(process.env.PLUGIN_DATA.trim());
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'antigravity-housekeeper');
}

const DATA_DIR = resolveDataDir(parseDataDirFromArgv());
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const HISTORY_PATH = path.join(DATA_DIR, 'history.json');
const DISK_CACHE_PATH = path.join(DATA_DIR, 'disk-cache.json');
const TRIM_LOCK_PATH = path.join(DATA_DIR, 'trim.lock');
const DISK_LOCK_PATH = path.join(DATA_DIR, 'disk.lock');
const LOG_PATH = path.join(DATA_DIR, 'housekeeper.log');

function loadConfig() {
  const existing = readJsonSafe(CONFIG_PATH, null);
  if (!existing || typeof existing !== 'object') {
    const initial = normalizeConfig(DEFAULT_CONFIG, DEFAULT_CONFIG);
    writeJsonAtomic(CONFIG_PATH, initial);
    return initial;
  }
  const normalized = normalizeConfig(existing, DEFAULT_CONFIG);
  if (
    !('idleThresholdPercent' in existing) ||
    !('compactNudgeEnabled' in existing) ||
    !('compactNudgePercent' in existing) ||
    !('backgroundThresholdPercent' in existing) ||
    !('protectedProcesses' in existing) ||
    !('protectedKeywords' in existing) ||
    Number(existing.thresholdMB) < 1024
  ) {
    writeJsonAtomic(CONFIG_PATH, normalized);
  }
  return normalized;
}

function saveConfig(nextConfig) {
  const current = loadConfig();
  const merged = normalizeConfig(nextConfig, current);
  writeJsonAtomic(CONFIG_PATH, merged);
  return merged;
}

function loadHistory() {
  const parsed = readJsonSafe(HISTORY_PATH, []);
  return Array.isArray(parsed) ? parsed : [];
}

function appendHistory(entry) {
  const list = loadHistory();
  const item = {
    id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    ...entry,
  };
  const updated = [item, ...list].slice(0, MAX_HISTORY_ITEMS);
  writeJsonAtomic(HISTORY_PATH, updated);
  return updated;
}

function loadDiskCache() {
  const cached = readJsonSafe(DISK_CACHE_PATH, null);
  if (!cached || typeof cached !== 'object') return null;
  return {
    brainTotalMB: round2(cached.brainTotalMB ?? 0),
    cacheTotalMB: round2(cached.cacheTotalMB ?? 0),
    measuredAt: typeof cached.measuredAt === 'string' ? cached.measuredAt : null,
  };
}

function saveDiskCache(brainTotalMB, cacheTotalMB) {
  const entry = {
    brainTotalMB: round2(brainTotalMB),
    cacheTotalMB: round2(cacheTotalMB),
    measuredAt: new Date().toISOString(),
  };
  writeJsonAtomic(DISK_CACHE_PATH, entry);
  return entry;
}

let trimRunning = false;
let diskRunning = false;
let diskInspectRunning = false;
let trimStartupTimer = null;
let trimIntervalTimer = null;
let diskStartupTimer = null;
let diskIntervalTimer = null;
let nextTrimCheckAt = null;
let nextDiskCheckAt = null;
let lastMemorySnapshot = null;
let unfocusedSince = null;

function updateFocusTracker(isAppFocused) {
  if (isAppFocused === true) {
    unfocusedSince = null;
  } else if (isAppFocused === false && unfocusedSince === null) {
    unfocusedSince = Date.now();
  }
}

function buildUnsupportedMemorySnapshot() {
  return {
    action: 'UNSUPPORTED',
    platformUnsupported: true,
    platform: process.platform,
    message: PLATFORM_UNSUPPORTED_MSG,
    beforeMB: 0,
    afterMB: 0,
    reclaimedMB: 0,
    count: 0,
    trimmed: 0,
    failed: 0,
    idleSeconds: 0,
    isIdle: false,
    isAppFocused: true,
    systemMemUsedPct: 0,
    systemPressureBoost: false,
    mode: 'unsupported',
    effectiveThresholdMB: 0,
    protectedSafe: true,
    protectedCount: 0,
    topProcesses: [],
    measuredAt: new Date().toISOString(),
  };
}

async function inspectMemoryLive() {
  if (process.platform !== 'win32') {
    lastMemorySnapshot = buildUnsupportedMemorySnapshot();
    return lastMemorySnapshot;
  }
  const cfg = loadConfig();
  const isBgUnfocused = Boolean(
    cfg.idleDeepTrimEnabled &&
    unfocusedSince !== null &&
    (Date.now() - unfocusedSince) >= cfg.idleMinutes * 60_000,
  );
  const args = buildTrimScriptArgs({
    cfg,
    inspectOnly: true,
    adaptiveIdle: Boolean(cfg.idleDeepTrimEnabled),
    backgroundUnfocused: isBgUnfocused,
    logPath: LOG_PATH,
  });
  const res = await runPsScript(TRIM_SCRIPT_PATH, args, {
    timeoutMs: 20_000,
    extraEnv: buildTrimScriptEnv(cfg),
  });
  updateFocusTracker(res.isAppFocused);
  lastMemorySnapshot = {
    ...res,
    topProcesses: Array.isArray(res.topProcesses) ? res.topProcesses : [],
    measuredAt: new Date().toISOString(),
  };
  return lastMemorySnapshot;
}

async function refreshDiskUsageBackground(force = false) {
  if (diskInspectRunning || diskRunning) return loadDiskCache();
  const cached = loadDiskCache();
  if (!force && cached?.measuredAt) {
    const ageMs = Date.now() - Date.parse(cached.measuredAt);
    if (Number.isFinite(ageMs) && ageMs < DISK_CACHE_TTL_MS) {
      return cached;
    }
  }
  diskInspectRunning = true;
  try {
    const res = process.platform === 'win32'
      ? await runPsScript(CLEAN_SCRIPT_PATH, ['-InspectOnly', '-JsonOutput', '-LogPath', LOG_PATH], { timeoutMs: 45_000 })
      : runNodeDiskClean({ inspectOnly: true });
    return saveDiskCache(res.brainTotalMB ?? 0, res.cacheTotalMB ?? 0);
  } catch {
    return cached;
  } finally {
    diskInspectRunning = false;
  }
}

async function executeMemoryTrim({ force = false, source = 'manual', adaptiveIdle = false, backgroundUnfocused = false } = {}) {
  if (process.platform !== 'win32') {
    const snapshot = buildUnsupportedMemorySnapshot();
    lastMemorySnapshot = snapshot;
    return { result: snapshot, message: PLATFORM_UNSUPPORTED_MSG };
  }
  if (trimRunning) {
    throw new Error('内存瘦身任务正在执行中，请稍候');
  }
  trimRunning = true;
  try {
    const cfg = loadConfig();
    const args = buildTrimScriptArgs({
      cfg,
      force,
      adaptiveIdle,
      backgroundUnfocused,
      logPath: LOG_PATH,
    });
    const res = await runPsScript(TRIM_SCRIPT_PATH, args, {
      timeoutMs: 35_000,
      extraEnv: buildTrimScriptEnv(cfg),
    });
    updateFocusTracker(res.isAppFocused);
    lastMemorySnapshot = {
      ...res,
      topProcesses: Array.isArray(res.topProcesses) ? res.topProcesses : [],
      measuredAt: new Date().toISOString(),
    };

    const action = String(res.action || '').toUpperCase();
    const mode = String(res.mode || (force ? 'manual_full' : 'active_gentle'));
    const effThreshold = Number(res.effectiveThresholdMB ?? cfg.thresholdMB);
    const reclaimed = action === 'TRIM' ? round2(Math.max(0, Number(res.reclaimedMB || 0))) : 0;
    const nowIso = new Date().toISOString();

    if (action === 'TRIM') {
      const latest = loadConfig();
      saveConfig({
        lastTrimAt: nowIso,
        totalReclaimedMB: round2((latest.totalReclaimedMB || 0) + reclaimed),
      });
    }

    const kind = action === 'SKIP'
      ? 'skip_trim'
      : source === 'auto'
        ? (mode === 'idle_deep' ? 'idle_trim' : mode === 'bg_unfocused' ? 'bg_trim' : 'auto_trim')
        : 'manual_trim';

    const modeTag = mode === 'idle_deep'
      ? '空闲两段深压'
      : mode === 'bg_unfocused'
        ? '后台防空烧'
        : source === 'auto'
          ? (res.systemPressureBoost ? '系统减负护航' : '自动护航修剪')
          : '手动深度修剪';

    const message = action === 'SKIP'
      ? `内存 ${round2(res.beforeMB)} MB 低于${mode === 'idle_deep' ? '空闲' : mode === 'bg_unfocused' ? '后台' : '常规'}阈值 ${effThreshold} MB，已跳过修剪`
      : `${modeTag} ${res.trimmed ?? 0}/${res.count ?? 0} 个进程：${round2(res.beforeMB)} → ${round2(res.afterMB)} MB（释放 ${reclaimed} MB）`;

    appendHistory({
      kind,
      action,
      mode,
      source,
      beforeMB: round2(res.beforeMB),
      afterMB: round2(res.afterMB),
      reclaimedMB: reclaimed,
      count: Number(res.count || 0),
      trimmed: Number(res.trimmed || 0),
      failed: Number(res.failed || 0),
      thresholdMB: effThreshold,
      idleSeconds: Number(res.idleSeconds || 0),
      isIdle: Boolean(res.isIdle),
      isAppFocused: Boolean(res.isAppFocused),
      systemMemUsedPct: Number(res.systemMemUsedPct || 0),
      systemPressureBoost: Boolean(res.systemPressureBoost),
      protectedSafe: res.protectedSafe !== false,
      protectedCount: Number(res.protectedCount || 0),
      message,
    });

    return { result: res, message };
  } finally {
    trimRunning = false;
  }
}

async function executeDiskClean({ dryRun = false, source = 'manual' } = {}) {
  if (diskRunning) {
    throw new Error('磁盘清理任务正在执行中，请稍候');
  }
  diskRunning = true;
  try {
    const cfg = loadConfig();
    let res;
    if (process.platform === 'win32') {
      const args = [
        '-RetentionDays',
        String(cfg.retentionDays),
        '-JsonOutput',
        '-LogPath',
        LOG_PATH,
      ];
      if (dryRun) args.push('-DryRun');
      res = await runPsScript(CLEAN_SCRIPT_PATH, args, { timeoutMs: 120_000 });
    } else {
      res = runNodeDiskClean({
        retentionDays: cfg.retentionDays,
        dryRun,
      });
    }

    const freedMB = round2(Math.max(0, Number(res.freedMB || 0)));
    saveDiskCache(res.brainTotalMB ?? 0, res.cacheTotalMB ?? 0);

    if (!dryRun) {
      const latest = loadConfig();
      saveConfig({
        lastDiskCleanAt: new Date().toISOString(),
        totalFreedDiskMB: round2((latest.totalFreedDiskMB || 0) + freedMB),
      });
    }

    const kind = dryRun ? 'disk_dryrun' : 'disk_clean';
    const message = dryRun
      ? `[演练] 保留 ${cfg.retentionDays} 天：命中 ${res.eligibleConv ?? 0} 个过期会话，预计清理 ${res.files ?? 0} 个文件（${freedMB} MB）`
      : `${source === 'auto' ? '自动' : '手动'}磁盘保洁：命中 ${res.eligibleConv ?? 0} 个过期会话，清理 ${res.files ?? 0} 个文件（释放 ${freedMB} MB）`;

    appendHistory({
      kind,
      action: String(res.action || (dryRun ? 'DRYRUN' : 'CLEAN')),
      source,
      retentionDays: cfg.retentionDays,
      eligibleConv: Number(res.eligibleConv || 0),
      files: Number(res.files || 0),
      cacheFiles: Number(res.cacheFiles || 0),
      freedMB,
      skipped: Number(res.skipped || 0),
      reparseSkipped: Number(res.reparseSkipped || 0),
      brainTotalMB: round2(res.brainTotalMB ?? 0),
      cacheTotalMB: round2(res.cacheTotalMB ?? 0),
      message,
    });

    return { result: res, message };
  } finally {
    diskRunning = false;
  }
}

async function runAutoTrimCycle() {
  if (process.platform !== 'win32') return;
  const cfg = loadConfig();
  if (!cfg.autoTrimEnabled || trimRunning) return;

  const lock = acquireTaskLock(TRIM_LOCK_PATH, 90_000, 60_000);
  if (!lock.acquired) return;

  try {
    const isBgUnfocused = Boolean(
      cfg.idleDeepTrimEnabled &&
      unfocusedSince !== null &&
      (Date.now() - unfocusedSince) >= cfg.idleMinutes * 60_000,
    );
    const { result } = await executeMemoryTrim({
      force: false,
      source: 'auto',
      adaptiveIdle: Boolean(cfg.idleDeepTrimEnabled),
      backgroundUnfocused: isBgUnfocused,
    });
    const didTrim = String(result?.action || '').toUpperCase() === 'TRIM';
    const reclaimed = didTrim ? round2(Math.max(0, Number(result?.reclaimedMB || 0))) : 0;
    const cooldownMs = didTrim
      ? (reclaimed < 120 ? Math.max(45, cfg.trimIntervalMinutes) : Math.max(15, cfg.trimIntervalMinutes)) * 60_000
      : 60_000;
    releaseTaskLock(TRIM_LOCK_PATH, { markCompleted: didTrim, cooldownMs });
  } catch (err) {
    releaseTaskLock(TRIM_LOCK_PATH, { markCompleted: false });
    appendHistory({
      kind: 'error',
      source: 'auto',
      message: `自动内存巡检异常：${err?.message || String(err)}`,
    });
  }
}

async function runAutoDiskCycle() {
  const cfg = loadConfig();
  if (!cfg.autoDiskCleanEnabled || diskRunning) return;

  const now = Date.now();
  const intervalMs = cfg.diskCleanIntervalDays * 86_400_000;
  if (cfg.lastDiskCleanAt) {
    const lastTs = Date.parse(cfg.lastDiskCleanAt);
    if (Number.isFinite(lastTs) && now - lastTs < intervalMs) {
      return;
    }
  }

  const lock = acquireTaskLock(DISK_LOCK_PATH, 180_000, intervalMs);
  if (!lock.acquired) return;

  try {
    await executeDiskClean({ dryRun: false, source: 'auto' });
    releaseTaskLock(DISK_LOCK_PATH, { markCompleted: true });
  } catch (err) {
    releaseTaskLock(DISK_LOCK_PATH, { markCompleted: false });
    appendHistory({
      kind: 'error',
      source: 'auto',
      message: `自动磁盘保洁异常：${err?.message || String(err)}`,
    });
  }
}

function clearSchedulerTimers() {
  if (trimStartupTimer) { clearTimeout(trimStartupTimer); trimStartupTimer = null; }
  if (trimIntervalTimer) { clearInterval(trimIntervalTimer); trimIntervalTimer = null; }
  if (diskStartupTimer) { clearTimeout(diskStartupTimer); diskStartupTimer = null; }
  if (diskIntervalTimer) { clearInterval(diskIntervalTimer); diskIntervalTimer = null; }
}

function startScheduler({ initialBoot = false } = {}) {
  clearSchedulerTimers();
  const cfg = loadConfig();

  if (cfg.autoTrimEnabled && process.platform === 'win32') {
    const probeMinutes = cfg.idleDeepTrimEnabled
      ? Math.min(cfg.trimIntervalMinutes, Math.max(3, cfg.idleMinutes))
      : cfg.trimIntervalMinutes;
    const trimPeriodMs = probeMinutes * 60_000;
    const firstDelayMs = initialBoot ? STARTUP_TRIM_DELAY_MS : trimPeriodMs;
    nextTrimCheckAt = new Date(Date.now() + firstDelayMs).toISOString();

    trimStartupTimer = setTimeout(() => {
      trimStartupTimer = null;
      void runAutoTrimCycle();
      nextTrimCheckAt = new Date(Date.now() + trimPeriodMs).toISOString();
      trimIntervalTimer = setInterval(() => {
        nextTrimCheckAt = new Date(Date.now() + trimPeriodMs).toISOString();
        void runAutoTrimCycle();
      }, trimPeriodMs);
      trimIntervalTimer.unref?.();
    }, firstDelayMs);
    trimStartupTimer.unref?.();
  } else {
    nextTrimCheckAt = null;
  }

  if (cfg.autoDiskCleanEnabled) {
    const firstDiskDelayMs = initialBoot ? STARTUP_DISK_DELAY_MS : DISK_CHECK_INTERVAL_MS;
    nextDiskCheckAt = new Date(Date.now() + firstDiskDelayMs).toISOString();

    diskStartupTimer = setTimeout(() => {
      diskStartupTimer = null;
      void runAutoDiskCycle();
      nextDiskCheckAt = new Date(Date.now() + DISK_CHECK_INTERVAL_MS).toISOString();
      diskIntervalTimer = setInterval(() => {
        nextDiskCheckAt = new Date(Date.now() + DISK_CHECK_INTERVAL_MS).toISOString();
        void runAutoDiskCycle();
      }, DISK_CHECK_INTERVAL_MS);
      diskIntervalTimer.unref?.();
    }, firstDiskDelayMs);
    diskStartupTimer.unref?.();
  } else {
    nextDiskCheckAt = null;
  }
}

async function buildFullState({ includeLiveMemory = true, forceDiskRefresh = false } = {}) {
  const config = loadConfig();
  let memory = lastMemorySnapshot;
  if (includeLiveMemory) {
    try {
      memory = await inspectMemoryLive();
    } catch (err) {
      memory = lastMemorySnapshot || {
        action: 'INSPECT',
        beforeMB: 0,
        afterMB: 0,
        reclaimedMB: 0,
        count: 0,
        trimmed: 0,
        failed: 0,
        protectedSafe: true,
        protectedCount: 0,
        topProcesses: [],
        error: err?.message || String(err),
      };
    }
  }

  let disk = loadDiskCache();
  if (forceDiskRefresh) {
    disk = await refreshDiskUsageBackground(true);
  } else if (!disk || !disk.measuredAt || (Date.now() - Date.parse(disk.measuredAt)) >= DISK_CACHE_TTL_MS) {
    void refreshDiskUsageBackground(false);
  }

  const history = loadHistory().slice(0, UI_HISTORY_LIMIT);
  return {
    dataDir: DATA_DIR,
    platform: process.platform,
    config,
    memory,
    disk: disk || { brainTotalMB: null, cacheTotalMB: null, measuredAt: null },
    scheduler: {
      active: Boolean((config.autoTrimEnabled && process.platform === 'win32') || config.autoDiskCleanEnabled),
      autoTrimEnabled: config.autoTrimEnabled,
      autoDiskCleanEnabled: config.autoDiskCleanEnabled,
      trimRunning,
      diskRunning,
      nextTrimCheckAt,
      nextDiskCheckAt,
    },
    history,
  };
}

function formatStatusText(state) {
  const { config, memory, disk, scheduler, history } = state;
  const memMB = memory ? round2(memory.afterMB ?? memory.beforeMB ?? 0) : 0;
  const protectedText = memory?.protectedSafe !== false
    ? `保护规则已生效 · 当前保护 ${memory?.protectedCount ?? 0} 个活跃业务进程`
    : '隔离规则异常告警';
  const diskText = disk?.brainTotalMB !== null && disk?.cacheTotalMB !== null
    ? `脑区 ${disk.brainTotalMB} MB · 缓存 ${disk.cacheTotalMB} MB`
    : '后台统计中';
  const nextTrimText = process.platform !== 'win32'
    ? '非 Windows 平台跳过'
    : scheduler.nextTrimCheckAt
      ? new Date(scheduler.nextTrimCheckAt).toLocaleTimeString('zh-CN', { hour12: false })
      : '已关闭';
  const idleTargetMB = Math.max(512, Math.round(config.thresholdMB * config.idleThresholdPercent / 100));
  const bgTargetMB = Math.max(512, Math.round(config.thresholdMB * (config.backgroundThresholdPercent ?? 50) / 100));
  const sysPct = Number(memory?.systemMemUsedPct ?? 0);

  const memLine = memory?.platformUnsupported
    ? `- 内存修剪：${PLATFORM_UNSUPPORTED_MSG}`
    : `- 当前白名单内存：${memMB} MB / 常规阈值 ${config.thresholdMB} MB${config.idleDeepTrimEnabled ? `（后台 ${bgTargetMB} · 空闲 ${idleTargetMB} MB）` : ''}（${memory?.count ?? 0} 个进程 · 系统内存 ${sysPct}%）`;

  const lines = [
    `Antigravity 自动保洁 v2.1.0 · 守护状态：${scheduler.active ? '自动运行中' : '已暂停'}`,
    memLine,
    `- 累计释放：内存 ${config.totalReclaimedMB} MB · 磁盘 ${config.totalFreedDiskMB} MB · 已归档 ${config.totalArchivedCount ?? 0} 个旧对话`,
    `- 磁盘占用：${diskText}`,
    `- 业务进程安全隔离：${protectedText}`,
    `- 调度策略：内存每 ${config.trimIntervalMinutes} 分钟巡检（${nextTrimText}）｜磁盘保留 ${config.retentionDays} 天 / 每 ${config.diskCleanIntervalDays} 天自动清理`,
  ];

  if (history.length > 0) {
    lines.push('- 最近记录：');
    for (const item of history.slice(0, 5)) {
      lines.push(`  • [${item.at}] ${item.message}`);
    }
  } else {
    lines.push('- 最近记录：暂无');
  }
  return lines.join('\n');
}

const TOOLS = [
  {
    name: 'housekeeper_open_panel',
    title: '自动保洁',
    description: '打开 Antigravity 自动保洁可视化面板，查看实时内存占用、脑区/缓存磁盘占用、业务进程安全隔离状态、保洁历史并调节自动保洁与豁免保护参数。',
    inputSchema: { type: 'object', properties: {} },
    _meta: {
      ui: { resourceUri: PANEL_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '自动保洁' },
          { type: 'global', title: '自动保洁' },
        ],
      },
    },
  },
  {
    name: 'housekeeper_status',
    title: 'Housekeeper Status',
    description: '只读查看当前 Antigravity 白名单进程内存占用、磁盘空间、受保护业务进程隔离状态、自动调度配置与最近保洁记录。',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'hk_get_state',
    title: 'Get Housekeeper State',
    description: 'App-only: refresh live Antigravity memory snapshot, disk usage, config, scheduler countdown, and recent history.',
    inputSchema: {
      type: 'object',
      properties: {
        refreshDisk: { type: 'boolean' },
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'hk_save_config',
    title: 'Save Housekeeper Config',
    description: 'App-only: validate and persist housekeeper thresholds/intervals and protected process/keyword rules, and reset background scheduler timers.',
    inputSchema: {
      type: 'object',
      properties: {
        config: { type: 'object' },
        autoTrimEnabled: { type: 'boolean' },
        thresholdMB: { type: 'number' },
        trimIntervalMinutes: { type: 'number' },
        idleDeepTrimEnabled: { type: 'boolean' },
        idleMinutes: { type: 'number' },
        idleThresholdPercent: { type: 'number' },
        backgroundThresholdPercent: { type: 'number' },
        stopAutoTrimEnabled: { type: 'boolean' },
        autoArchiveEnabled: { type: 'boolean' },
        archiveInactiveDays: { type: 'number' },
        compactNudgeEnabled: { type: 'boolean' },
        compactNudgePercent: { type: 'number', minimum: 50, maximum: 95, multipleOf: 1 },
        compactNudgeSteps: { type: 'number' },
        compactNudgeMB: { type: 'number' },
        autoDiskCleanEnabled: { type: 'boolean' },
        retentionDays: { type: 'number' },
        diskCleanIntervalDays: { type: 'number' },
        protectedProcesses: { type: 'array', items: { type: 'string' } },
        protectedKeywords: { type: 'array', items: { type: 'string' } },
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'hk_run_trim',
    title: 'Run Memory Trim Now',
    description: 'App-only: immediately run forced memory trim on whitelisted Antigravity processes while strictly protecting configured business and system processes.',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'hk_run_clean',
    title: 'Run Disk Clean Now',
    description: 'App-only: clean expired Antigravity scratch/cache files older than retentionDays (supports dryRun).',
    inputSchema: {
      type: 'object',
      properties: {
        dryRun: { type: 'boolean' },
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
];

function okResult(text, structuredContent = undefined) {
  const res = { content: [{ type: 'text', text }] };
  if (structuredContent !== undefined) res.structuredContent = structuredContent;
  return res;
}

function errResult(message) {
  return { isError: true, content: [{ type: 'text', text: String(message) }] };
}

async function handleToolCall(name, args = {}) {
  switch (name) {
    case 'housekeeper_open_panel':
    case 'housekeeper_status': {
      const state = await buildFullState({ includeLiveMemory: true });
      return okResult(formatStatusText(state), state);
    }
    case 'hk_get_state': {
      const state = await buildFullState({
        includeLiveMemory: true,
        forceDiskRefresh: args?.refreshDisk === true,
      });
      return okResult('ok', state);
    }
    case 'hk_save_config': {
      const input = args?.config && typeof args.config === 'object' ? args.config : args;
      const patch = {};
      if (typeof input?.autoTrimEnabled === 'boolean') patch.autoTrimEnabled = input.autoTrimEnabled;
      if (input?.thresholdMB !== undefined) patch.thresholdMB = input.thresholdMB;
      if (input?.trimIntervalMinutes !== undefined) patch.trimIntervalMinutes = input.trimIntervalMinutes;
      if (typeof input?.idleDeepTrimEnabled === 'boolean') patch.idleDeepTrimEnabled = input.idleDeepTrimEnabled;
      if (input?.idleMinutes !== undefined) patch.idleMinutes = input.idleMinutes;
      if (input?.idleThresholdPercent !== undefined) patch.idleThresholdPercent = input.idleThresholdPercent;
      if (input?.backgroundThresholdPercent !== undefined) patch.backgroundThresholdPercent = input.backgroundThresholdPercent;
      if (typeof input?.stopAutoTrimEnabled === 'boolean') patch.stopAutoTrimEnabled = input.stopAutoTrimEnabled;
      if (typeof input?.autoArchiveEnabled === 'boolean') patch.autoArchiveEnabled = input.autoArchiveEnabled;
      if (input?.archiveInactiveDays !== undefined) patch.archiveInactiveDays = input.archiveInactiveDays;
      if (typeof input?.compactNudgeEnabled === 'boolean') patch.compactNudgeEnabled = input.compactNudgeEnabled;
      if (typeof input?.compactNudgePercent === 'number' && Number.isFinite(input.compactNudgePercent)) patch.compactNudgePercent = input.compactNudgePercent;
      if (input?.compactNudgeSteps !== undefined) patch.compactNudgeSteps = input.compactNudgeSteps;
      if (input?.compactNudgeMB !== undefined) patch.compactNudgeMB = input.compactNudgeMB;
      if (typeof input?.autoDiskCleanEnabled === 'boolean') patch.autoDiskCleanEnabled = input.autoDiskCleanEnabled;
      if (input?.retentionDays !== undefined) patch.retentionDays = input.retentionDays;
      if (input?.diskCleanIntervalDays !== undefined) patch.diskCleanIntervalDays = input.diskCleanIntervalDays;
      if (input?.protectedProcesses !== undefined) {
        patch.protectedProcesses = sanitizeRuleList(input.protectedProcesses, []);
      }
      if (input?.protectedKeywords !== undefined) {
        patch.protectedKeywords = sanitizeRuleList(input.protectedKeywords, []);
      }

      const saved = saveConfig(patch);
      startScheduler({ initialBoot: false });

      if (saved.autoTrimEnabled && process.platform === 'win32') {
        if (!trimRunning) {
          const { result } = await executeMemoryTrim({
            force: false,
            source: 'auto',
            adaptiveIdle: Boolean(saved.idleDeepTrimEnabled),
          });
          if (String(result.action || '').toUpperCase() === 'TRIM') {
            const reclaimed = round2(Math.max(0, Number(result.reclaimedMB || 0)));
            const cooldownMin = reclaimed < 120
              ? Math.max(45, saved.trimIntervalMinutes)
              : Math.max(15, saved.trimIntervalMinutes);
            releaseTaskLock(TRIM_LOCK_PATH, {
              markCompleted: true,
              cooldownMs: cooldownMin * 60_000,
            });
          }
          const state = await buildFullState({ includeLiveMemory: false });
          const currentMB = round2(result.afterMB ?? result.beforeMB ?? 0);
          const effThreshold = Number(result.effectiveThresholdMB ?? saved.thresholdMB);
          const actionMessage = String(result.action || '').toUpperCase() === 'TRIM'
            ? `配置已保存并自动瘦身：${round2(result.beforeMB)} → ${round2(result.afterMB)} MB（释放 ${round2(Math.max(0, result.reclaimedMB))} MB）`
            : `配置已保存并立即生效（当前 ${currentMB} MB，低于阈值 ${effThreshold} MB）`;
          return okResult(actionMessage, { ...state, lastResult: result, actionMessage });
        }
        const state = await buildFullState({ includeLiveMemory: false });
        const actionMessage = '配置已保存，后台正在执行内存巡检';
        return okResult(actionMessage, { ...state, actionMessage });
      }

      const state = await buildFullState({ includeLiveMemory: true });
      const actionMessage = process.platform !== 'win32'
        ? '配置已保存（非 Windows 平台自动跳过内存修剪，磁盘/归档/提醒正常生效）'
        : '配置已保存并立即生效';
      return okResult(actionMessage, { ...state, actionMessage });
    }
    case 'hk_run_trim': {
      const { result, message } = await executeMemoryTrim({ force: true, source: 'manual' });
      const state = await buildFullState({ includeLiveMemory: false });
      return okResult(message, { ...state, lastResult: result, actionMessage: message });
    }
    case 'hk_run_clean': {
      const dryRun = args?.dryRun === true;
      const { result, message } = await executeDiskClean({ dryRun, source: 'manual' });
      const state = await buildFullState({ includeLiveMemory: false });
      return okResult(message, { ...state, lastResult: result, actionMessage: message });
    }
    default:
      return errResult(`未知工具：${name}`);
  }
}

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}
function reply(id, result) {
  send({ jsonrpc: '2.0', id, result });
}
function replyError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;
  if (id === undefined || id === null) return;
  try {
    switch (method) {
      case 'initialize': {
        const clientVersion = typeof params?.protocolVersion === 'string' ? params.protocolVersion : PROTOCOL_VERSION;
        reply(id, {
          protocolVersion: clientVersion,
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: 'antigravity-housekeeper', version: '2.1.0' },
        });
        return;
      }
      case 'ping':
        reply(id, {});
        return;
      case 'tools/list':
        reply(id, { tools: TOOLS });
        return;
      case 'tools/call': {
        const result = await handleToolCall(
          params?.name,
          params?.arguments && typeof params.arguments === 'object' ? params.arguments : {},
        );
        reply(id, result);
        return;
      }
      case 'resources/list':
        reply(id, {
          resources: [
            {
              uri: PANEL_URI,
              name: 'Antigravity 自动保洁',
              description: 'Visual status & configuration panel for Antigravity Housekeeper.',
              mimeType: 'text/html;profile=mcp-app',
              _meta: { ui: { prefersBorder: false } },
            },
          ],
        });
        return;
      case 'resources/read': {
        if (params?.uri !== PANEL_URI) {
          replyError(id, -32002, `Resource not found: ${params?.uri}`);
          return;
        }
        const html = fs.readFileSync(UI_HTML_PATH, 'utf8');
        reply(id, {
          contents: [
            {
              uri: PANEL_URI,
              mimeType: 'text/html;profile=mcp-app',
              text: html,
              _meta: { ui: { prefersBorder: false } },
            },
          ],
        });
        return;
      }
      default:
        replyError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    const safeMsg = err?.message || String(err);
    if (method === 'tools/call') reply(id, errResult(safeMsg));
    else replyError(id, -32603, safeMsg);
  }
}

ensureDir(DATA_DIR);
loadConfig();
startScheduler({ initialBoot: true });

// Warm up disk usage cache shortly after boot without blocking startup or RPCs
const warmupTimer = setTimeout(() => {
  void refreshDiskUsageBackground(false);
}, 5000);
warmupTimer.unref?.();

function shutdown() {
  clearTimeout(warmupTimer);
  clearSchedulerTimers();
  process.exit(0);
}

for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.('error', (err) => {
    if (err?.code === 'EPIPE') shutdown();
  });
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return;
  }
  void handleMessage(parsed);
});

process.stdin.on('end', shutdown);
process.stdin.on('close', shutdown);
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
