import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_PROTECTED_PROCESSES = [
  'WeChat',
  'Weixin',
  'WeChatAppEx',
  'DingTalk',
  'Feishu',
  'Lark',
];

export const DEFAULT_PROTECTED_KEYWORDS = [];

export const MAX_PROTECTED_RULES = 64;
export const MAX_RULE_LENGTH = 64;

export const PLATFORM_UNSUPPORTED_MSG =
  'Windows 专属（当前平台自动跳过内存修剪，仍运行磁盘清理/自动归档/长对话提醒）';

export const DEFAULT_CONFIG = {
  autoTrimEnabled: true,
  thresholdMB: 2560,
  trimIntervalMinutes: 30,
  idleDeepTrimEnabled: true,
  idleMinutes: 5,
  idleThresholdPercent: 30,
  backgroundThresholdPercent: 50,
  stopAutoTrimEnabled: true,
  autoArchiveEnabled: true,
  archiveInactiveDays: 14,
  compactNudgeEnabled: true,
  compactNudgeSteps: 80,
  compactNudgeMB: 3,
  autoDiskCleanEnabled: true,
  retentionDays: 14,
  diskCleanIntervalDays: 7,
  protectedProcesses: [...DEFAULT_PROTECTED_PROCESSES],
  protectedKeywords: [...DEFAULT_PROTECTED_KEYWORDS],
  lastDiskCleanAt: null,
  lastTrimAt: null,
  lastArchiveAt: null,
  totalReclaimedMB: 0,
  totalFreedDiskMB: 0,
  totalArchivedCount: 0,
};

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RENAME_RETRY_DELAYS_MS = [10, 20, 40, 60, 80, 100];
const LOOPBACK_ADDR_RE = /^(localhost|127\.0\.0\.1|\[::1\]):\d{1,5}$/i;

export function sleepSync(delayMs) {
  if (!Number.isFinite(delayMs) || delayMs <= 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.round(delayMs));
}

export function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
}

export function writeJsonAtomic(filePath, value) {
  const dir = path.dirname(filePath);
  ensureDir(dir);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
    flag: 'wx',
  });
  try {
    for (let attempt = 0; ; attempt += 1) {
      try {
        fs.renameSync(tmp, filePath);
        return;
      } catch (err) {
        if (RETRYABLE_RENAME_CODES.has(err?.code) && attempt < RENAME_RETRY_DELAYS_MS.length) {
          sleepSync(RENAME_RETRY_DELAYS_MS[attempt]);
          continue;
        }
        throw err;
      }
    }
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

export function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function clampInt(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function round2(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function sanitizeRuleList(raw, fallback = []) {
  if (raw === undefined || raw === null) {
    return Array.isArray(fallback) ? [...fallback] : [];
  }
  let items;
  if (Array.isArray(raw)) {
    items = raw;
  } else if (typeof raw === 'string') {
    items = raw.split(',');
  } else {
    return Array.isArray(fallback) ? [...fallback] : [];
  }

  const out = [];
  const seen = new Set();
  for (const item of items) {
    if (typeof item !== 'string' && typeof item !== 'number') continue;
    const cleaned = String(item)
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim()
      .slice(0, MAX_RULE_LENGTH)
      .trim();
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(cleaned);
    if (out.length >= MAX_PROTECTED_RULES) break;
  }
  return out;
}

export function normalizeConfig(raw, base = DEFAULT_CONFIG) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const prev = base && typeof base === 'object' ? base : DEFAULT_CONFIG;
  return {
    autoTrimEnabled: typeof src.autoTrimEnabled === 'boolean' ? src.autoTrimEnabled : prev.autoTrimEnabled !== false,
    thresholdMB: clampInt(src.thresholdMB, prev.thresholdMB ?? DEFAULT_CONFIG.thresholdMB, 1024, 32768),
    trimIntervalMinutes: clampInt(src.trimIntervalMinutes, prev.trimIntervalMinutes ?? DEFAULT_CONFIG.trimIntervalMinutes, 5, 1440),
    idleDeepTrimEnabled: typeof src.idleDeepTrimEnabled === 'boolean' ? src.idleDeepTrimEnabled : prev.idleDeepTrimEnabled !== false,
    idleMinutes: clampInt(src.idleMinutes, prev.idleMinutes ?? DEFAULT_CONFIG.idleMinutes, 1, 60),
    idleThresholdPercent: clampInt(src.idleThresholdPercent, prev.idleThresholdPercent ?? DEFAULT_CONFIG.idleThresholdPercent, 15, 95),
    backgroundThresholdPercent: clampInt(src.backgroundThresholdPercent, prev.backgroundThresholdPercent ?? DEFAULT_CONFIG.backgroundThresholdPercent, 30, 90),
    stopAutoTrimEnabled: typeof src.stopAutoTrimEnabled === 'boolean' ? src.stopAutoTrimEnabled : prev.stopAutoTrimEnabled !== false,
    autoArchiveEnabled: typeof src.autoArchiveEnabled === 'boolean' ? src.autoArchiveEnabled : prev.autoArchiveEnabled !== false,
    archiveInactiveDays: clampInt(src.archiveInactiveDays, prev.archiveInactiveDays ?? DEFAULT_CONFIG.archiveInactiveDays, 1, 365),
    compactNudgeEnabled: typeof src.compactNudgeEnabled === 'boolean' ? src.compactNudgeEnabled : prev.compactNudgeEnabled !== false,
    compactNudgeSteps: clampInt(src.compactNudgeSteps, prev.compactNudgeSteps ?? DEFAULT_CONFIG.compactNudgeSteps, 20, 500),
    compactNudgeMB: clampInt(src.compactNudgeMB, prev.compactNudgeMB ?? DEFAULT_CONFIG.compactNudgeMB, 1, 50),
    autoDiskCleanEnabled: typeof src.autoDiskCleanEnabled === 'boolean' ? src.autoDiskCleanEnabled : prev.autoDiskCleanEnabled !== false,
    retentionDays: clampInt(src.retentionDays, prev.retentionDays ?? DEFAULT_CONFIG.retentionDays, 1, 3650),
    diskCleanIntervalDays: clampInt(src.diskCleanIntervalDays, prev.diskCleanIntervalDays ?? DEFAULT_CONFIG.diskCleanIntervalDays, 1, 90),
    protectedProcesses: sanitizeRuleList(
      src.protectedProcesses,
      prev.protectedProcesses ?? DEFAULT_CONFIG.protectedProcesses,
    ),
    protectedKeywords: sanitizeRuleList(
      src.protectedKeywords,
      prev.protectedKeywords ?? DEFAULT_CONFIG.protectedKeywords,
    ),
    lastDiskCleanAt: typeof src.lastDiskCleanAt === 'string' && src.lastDiskCleanAt ? src.lastDiskCleanAt : (prev.lastDiskCleanAt ?? null),
    lastTrimAt: typeof src.lastTrimAt === 'string' && src.lastTrimAt ? src.lastTrimAt : (prev.lastTrimAt ?? null),
    lastArchiveAt: typeof src.lastArchiveAt === 'string' && src.lastArchiveAt ? src.lastArchiveAt : (prev.lastArchiveAt ?? null),
    totalReclaimedMB: Number.isFinite(Number(src.totalReclaimedMB))
      ? round2(Math.max(0, Number(src.totalReclaimedMB)))
      : round2(Math.max(0, Number(prev.totalReclaimedMB || 0))),
    totalFreedDiskMB: Number.isFinite(Number(src.totalFreedDiskMB))
      ? round2(Math.max(0, Number(src.totalFreedDiskMB)))
      : round2(Math.max(0, Number(prev.totalFreedDiskMB || 0))),
    totalArchivedCount: clampInt(src.totalArchivedCount, prev.totalArchivedCount ?? 0, 0, 1_000_000),
  };
}

export function buildTrimScriptArgs({
  cfg,
  force = false,
  inspectOnly = false,
  adaptiveIdle = false,
  backgroundUnfocused = false,
  overrideThresholdMB = null,
  overrideIdleThresholdPercent = null,
  logPath = '',
}) {
  const threshold = overrideThresholdMB !== null ? overrideThresholdMB : cfg.thresholdMB;
  const idlePct = overrideIdleThresholdPercent !== null ? overrideIdleThresholdPercent : cfg.idleThresholdPercent;
  const args = ['-ThresholdMB', String(threshold)];

  if (inspectOnly) args.push('-InspectOnly');
  if (force) {
    args.push('-Force');
  } else if (adaptiveIdle || inspectOnly) {
    args.push(
      '-AdaptiveIdle',
      '-IdleMinutes',
      String(cfg.idleMinutes),
      '-IdleThresholdPercent',
      String(idlePct),
      '-BackgroundThresholdPercent',
      String(cfg.backgroundThresholdPercent),
    );
    if (backgroundUnfocused) {
      args.push('-BackgroundUnfocused');
    }
  }

  args.push('-JsonOutput');
  if (logPath) {
    args.push('-LogPath', logPath);
  }
  return args;
}

export function buildTrimScriptEnv(cfg) {
  const procs = sanitizeRuleList(cfg?.protectedProcesses, []);
  const keywords = sanitizeRuleList(cfg?.protectedKeywords, []);
  return {
    HK_PROTECTED_PROCESSES_JSON: JSON.stringify(procs),
    HK_PROTECTED_KEYWORDS_JSON: JSON.stringify(keywords),
  };
}

export function buildSanitizedPsEnv(extraEnv = {}) {
  const childEnv = { ...process.env };
  delete childEnv.ANTIGRAVITY_CSRF_TOKEN;
  delete childEnv.ANTIGRAVITY_LS_ADDRESS;
  for (const [k, v] of Object.entries(extraEnv || {})) {
    if (v !== undefined && v !== null) {
      childEnv[k] = String(v);
    }
  }
  return childEnv;
}

export function runPsScript(scriptPath, scriptArgs = [], { timeoutMs = 60_000, extraEnv = {} } = {}) {
  const psExe = resolvePowerShellExe();
  const args = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    scriptPath,
    ...scriptArgs,
  ];
  return new Promise((resolve, reject) => {
    execFile(
      psExe,
      args,
      {
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        encoding: 'utf8',
        env: buildSanitizedPsEnv(extraEnv),
      },
      (err, stdout, stderr) => {
        if (err) {
          const detail = String(stderr || stdout || err.message || err).trim();
          reject(new Error(`执行脚本失败 (${path.basename(scriptPath)}): ${detail}`));
          return;
        }
        try {
          resolve(parseLastJsonLine(stdout));
        } catch (parseErr) {
          reject(parseErr);
        }
      },
    );
  });
}

export function isLockReady(lockPath, defaultCooldownMs = 0) {
  const existing = readJsonSafe(lockPath, null);
  if (!existing || typeof existing !== 'object') return true;
  const now = Date.now();
  const busyUntil = Number(existing.busyUntil || 0);
  if (Number.isFinite(busyUntil) && busyUntil > now) return false;
  const cooldownUntil = Number(existing.cooldownUntil || 0);
  if (Number.isFinite(cooldownUntil) && cooldownUntil > now) return false;
  const lastRunAt = Number(existing.lastRunAt || 0);
  if (defaultCooldownMs > 0 && Number.isFinite(lastRunAt) && lastRunAt > 0 && (now - lastRunAt) < defaultCooldownMs) {
    return false;
  }
  return true;
}

export function acquireTaskLock(lockPath, leaseMs, cooldownMs = 0) {
  ensureDir(path.dirname(lockPath));
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const now = Date.now();
    const existing = readJsonSafe(lockPath, null);
    const prevLastRunAt = existing && Number.isFinite(Number(existing.lastRunAt)) ? Number(existing.lastRunAt) : 0;
    const prevCooldownUntil = existing && Number.isFinite(Number(existing.cooldownUntil)) ? Number(existing.cooldownUntil) : 0;
    const busyUntil = existing && Number.isFinite(Number(existing.busyUntil)) ? Number(existing.busyUntil) : 0;

    if (busyUntil > now) return { acquired: false, reason: 'busy' };
    if (prevCooldownUntil > now) return { acquired: false, reason: 'cooldown' };
    if (cooldownMs > 0 && prevLastRunAt > 0 && (now - prevLastRunAt) < cooldownMs) {
      return { acquired: false, reason: 'cooldown' };
    }

    if (existing && attempt === 0) {
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // Another process may have removed or replaced it
      }
    }

    const payload = {
      pid: process.pid,
      busyUntil: now + leaseMs,
      cooldownUntil: prevCooldownUntil,
      lastRunAt: prevLastRunAt,
      updatedAt: new Date(now).toISOString(),
    };
    try {
      fs.writeFileSync(lockPath, `${JSON.stringify(payload, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx',
      });
      return { acquired: true, lastRunAt: prevLastRunAt };
    } catch (err) {
      if (err?.code === 'EEXIST') continue;
      throw err;
    }
  }
  return { acquired: false, reason: 'race' };
}

export function releaseTaskLock(lockPath, { markCompleted = false, cooldownMs = 0 } = {}) {
  const existing = readJsonSafe(lockPath, null);
  const now = Date.now();
  const prevLastRunAt = existing && Number.isFinite(Number(existing.lastRunAt)) ? Number(existing.lastRunAt) : 0;
  const prevCooldownUntil = existing && Number.isFinite(Number(existing.cooldownUntil)) ? Number(existing.cooldownUntil) : 0;
  writeJsonAtomic(lockPath, {
    pid: process.pid,
    busyUntil: 0,
    cooldownUntil: cooldownMs > 0 ? Math.max(prevCooldownUntil, now + cooldownMs) : prevCooldownUntil,
    lastRunAt: markCompleted ? now : prevLastRunAt,
    updatedAt: new Date(now).toISOString(),
  });
}

export function resolvePowerShellExe() {
  const candidates = [
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe'),
    path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  ];
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // ignore inaccessible candidate
    }
  }
  throw new Error('未找到受信任的 PowerShell 可执行文件（pwsh.exe 或 powershell.exe）');
}

export function parseLastJsonLine(stdoutText) {
  const lines = String(stdoutText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (line.startsWith('{') && line.endsWith('}')) {
      try {
        return JSON.parse(line);
      } catch {
        // Not valid JSON; keep scanning upward
      }
    }
  }
  throw new Error(`脚本未返回有效 JSON 输出: ${lines.slice(-3).join(' | ')}`);
}

export function isValidLoopbackAddr(addr) {
  if (typeof addr !== 'string') return false;
  const trimmed = addr.trim();
  if (!LOOPBACK_ADDR_RE.test(trimmed)) return false;
  const port = Number(trimmed.slice(trimmed.lastIndexOf(':') + 1));
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function isSubPath(candidatePath, allowedRoot) {
  let normRoot = path.resolve(allowedRoot).replace(/[/\\]+$/, '') + path.sep;
  let normCand = path.resolve(candidatePath);
  if (process.platform === 'win32') {
    normRoot = normRoot.toLowerCase();
    normCand = normCand.toLowerCase();
  }
  return normCand.startsWith(normRoot);
}

function safeStat(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch {
    return null;
  }
}

function getSafeDirectoryBytes(rootPath, recursive = false) {
  const rootStat = safeStat(rootPath);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) return 0;

  let total = 0;
  const stack = [path.resolve(rootPath)];
  while (stack.length > 0) {
    const curr = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(curr);
    } catch {
      continue;
    }
    for (const name of entries) {
      const full = path.join(curr, name);
      if (!isSubPath(full, rootPath)) continue;
      const st = safeStat(full);
      if (!st || st.isSymbolicLink()) continue;
      if (st.isDirectory() && recursive) {
        stack.push(full);
      } else if (st.isFile()) {
        total += st.size;
      }
    }
    if (!recursive) break;
  }
  return total;
}

function getSafeLatestMtimeMs(convDir) {
  const rootStat = safeStat(convDir);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    return { ok: false, latestMs: 0 };
  }
  let hasFiles = false;
  let maxMs = 0;
  const stack = [path.resolve(convDir)];
  try {
    while (stack.length > 0) {
      const curr = stack.pop();
      const entries = fs.readdirSync(curr);
      for (const name of entries) {
        const full = path.join(curr, name);
        if (!isSubPath(full, convDir)) continue;
        const st = safeStat(full);
        if (!st || st.isSymbolicLink()) continue;
        if (st.isDirectory()) {
          stack.push(full);
        } else if (st.isFile()) {
          hasFiles = true;
          if (st.mtimeMs > maxMs) maxMs = st.mtimeMs;
        }
      }
    }
  } catch {
    return { ok: false, latestMs: rootStat.mtimeMs };
  }
  return { ok: true, latestMs: hasFiles ? maxMs : rootStat.mtimeMs };
}

export function resolveDefaultCacheRoot(platform = process.platform, homeDir = os.homedir(), env = process.env) {
  if (platform === 'win32') {
    return path.join(env.APPDATA || path.join(homeDir, 'AppData', 'Roaming'), 'Antigravity', 'Cache', 'Cache_Data');
  }
  if (platform === 'darwin') {
    return path.join(homeDir, 'Library', 'Application Support', 'Antigravity', 'Cache', 'Cache_Data');
  }
  return path.join(env.XDG_CONFIG_HOME || path.join(homeDir, '.config'), 'Antigravity', 'Cache', 'Cache_Data');
}

export function runNodeDiskClean({
  retentionDays = 14,
  dryRun = false,
  inspectOnly = false,
  brainRoot = path.join(os.homedir(), '.gemini', 'antigravity', 'brain'),
  cacheRoot = resolveDefaultCacheRoot(),
} = {}) {
  if (inspectOnly) {
    return {
      action: 'INSPECT',
      retentionDays,
      eligibleConv: 0,
      files: 0,
      cacheFiles: 0,
      freedMB: 0,
      skipped: 0,
      reparseSkipped: 0,
      brainTotalMB: round2(getSafeDirectoryBytes(brainRoot, true) / 1048576),
      cacheTotalMB: round2(getSafeDirectoryBytes(cacheRoot, false) / 1048576),
    };
  }

  const cutoffMs = Date.now() - retentionDays * 86_400_000;
  const disposableSubDirs = [
    'scratch',
    path.join('.system_generated', 'logs'),
    path.join('.system_generated', 'steps'),
    path.join('.system_generated', 'tasks'),
    path.join('.system_generated', 'messages'),
    'browser_sandbox',
    '.tempmediaStorage',
  ];

  let eligibleConv = 0;
  let files = 0;
  let cacheFiles = 0;
  let cleanedBytes = 0;
  let skipped = 0;
  let reparseSkipped = 0;

  const brainStat = safeStat(brainRoot);
  if (brainStat?.isSymbolicLink()) {
    reparseSkipped += 1;
  } else if (brainStat?.isDirectory()) {
    let convNames = [];
    try {
      convNames = fs.readdirSync(brainRoot);
    } catch {
      convNames = [];
    }
    for (const convName of convNames) {
      const convPath = path.join(brainRoot, convName);
      if (!isSubPath(convPath, brainRoot)) {
        reparseSkipped += 1;
        continue;
      }
      const convStat = safeStat(convPath);
      if (!convStat || convStat.isSymbolicLink()) {
        reparseSkipped += 1;
        continue;
      }
      if (!convStat.isDirectory()) continue;

      const scan = getSafeLatestMtimeMs(convPath);
      if (!scan.ok) {
        skipped += 1;
        continue;
      }
      if (scan.latestMs >= cutoffMs) continue;

      eligibleConv += 1;
      const sysGenPath = path.join(convPath, '.system_generated');
      const sysGenStat = safeStat(sysGenPath);
      const sysGenSafe = !sysGenStat || (!sysGenStat.isSymbolicLink() && sysGenStat.isDirectory() && isSubPath(sysGenPath, convPath));
      if (sysGenStat && !sysGenSafe) reparseSkipped += 1;

      for (const relSub of disposableSubDirs) {
        if (relSub.startsWith('.system_generated') && !sysGenSafe) continue;
        const subPath = path.join(convPath, relSub);
        const subStat = safeStat(subPath);
        if (!subStat) continue;
        if (subStat.isSymbolicLink() || !isSubPath(subPath, convPath)) {
          reparseSkipped += 1;
          continue;
        }
        if (!subStat.isDirectory()) continue;

        const collectedFiles = [];
        const collectedDirs = [];
        const stack = [subPath];
        while (stack.length > 0) {
          const curr = stack.pop();
          let entries = [];
          try {
            entries = fs.readdirSync(curr);
          } catch {
            continue;
          }
          for (const entryName of entries) {
            const full = path.join(curr, entryName);
            if (!isSubPath(full, subPath)) {
              reparseSkipped += 1;
              continue;
            }
            const st = safeStat(full);
            if (!st || st.isSymbolicLink()) {
              reparseSkipped += 1;
              continue;
            }
            if (st.isDirectory()) {
              collectedDirs.push(full);
              stack.push(full);
            } else if (st.isFile()) {
              collectedFiles.push({ path: full, size: st.size });
            }
          }
        }

        for (const f of collectedFiles) {
          if (dryRun) {
            files += 1;
            cleanedBytes += f.size;
          } else {
            try {
              fs.unlinkSync(f.path);
              files += 1;
              cleanedBytes += f.size;
            } catch {
              skipped += 1;
            }
          }
        }

        if (!dryRun) {
          collectedDirs.sort((a, b) => b.length - a.length);
          for (const d of collectedDirs) {
            try {
              const st = safeStat(d);
              if (!st || st.isSymbolicLink() || !isSubPath(d, subPath)) continue;
              if (fs.readdirSync(d).length === 0) {
                fs.rmdirSync(d);
              }
            } catch {
              // ignore non-empty or locked dirs
            }
          }
        }
      }
    }
  }

  const cacheStat = safeStat(cacheRoot);
  if (cacheStat?.isSymbolicLink()) {
    reparseSkipped += 1;
  } else if (cacheStat?.isDirectory()) {
    let entries = [];
    try {
      entries = fs.readdirSync(cacheRoot);
    } catch {
      entries = [];
    }
    for (const entryName of entries) {
      const full = path.join(cacheRoot, entryName);
      if (!isSubPath(full, cacheRoot)) {
        reparseSkipped += 1;
        continue;
      }
      const st = safeStat(full);
      if (!st || st.isSymbolicLink()) {
        reparseSkipped += 1;
        continue;
      }
      if (!st.isFile() || st.mtimeMs >= cutoffMs) continue;
      if (dryRun) {
        cacheFiles += 1;
        files += 1;
        cleanedBytes += st.size;
      } else {
        try {
          fs.unlinkSync(full);
          cacheFiles += 1;
          files += 1;
          cleanedBytes += st.size;
        } catch {
          skipped += 1;
        }
      }
    }
  }

  return {
    action: dryRun ? 'DRYRUN' : 'CLEAN',
    retentionDays,
    eligibleConv,
    files,
    cacheFiles,
    freedMB: round2(cleanedBytes / 1048576),
    skipped,
    reparseSkipped,
    brainTotalMB: round2(getSafeDirectoryBytes(brainRoot, true) / 1048576),
    cacheTotalMB: round2(getSafeDirectoryBytes(cacheRoot, false) / 1048576),
  };
}
