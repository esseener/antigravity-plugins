import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  acquireTaskLock,
  buildTrimScriptArgs,
  buildTrimScriptEnv,
  evaluateCompactNudge,
  isLockReady,
  isValidLoopbackAddr,
  normalizeConfig,
  readJsonSafe,
  readLatestContextUsage,
  releaseTaskLock,
  round2,
  runPsScript,
  sleepSync,
  writeJsonAtomic,
} from './lib/core.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TRIM_SCRIPT_PATH = path.join(__dirname, 'antigravity-memory-trim.ps1');

const MAX_HISTORY_ITEMS = 200;
const MAX_NUDGE_RECORDS = 50;
const MAX_ARCHIVE_BATCH = 30;
const MAX_STDIN_BYTES = 256 * 1024;
const STOP_TRIM_COOLDOWN_MS = 5 * 60_000;
const ARCHIVE_INTERVAL_MS = 24 * 3600_000;
const CONV_ID_RE = /^[a-zA-Z0-9._-]{1,128}$/;

function resolveDataDir() {
  if (process.env.PLUGIN_DATA && process.env.PLUGIN_DATA.trim()) {
    return path.resolve(process.env.PLUGIN_DATA.trim());
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'antigravity-housekeeper');
}

const DATA_DIR = resolveDataDir();
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const HISTORY_PATH = path.join(DATA_DIR, 'history.json');
const NUDGE_STATE_PATH = path.join(DATA_DIR, 'nudge-state.json');
const NUDGE_LOCK_PATH = path.join(DATA_DIR, 'nudge.lock');
const TRIM_LOCK_PATH = path.join(DATA_DIR, 'trim.lock');
const STOP_TRIM_LOCK_PATH = path.join(DATA_DIR, 'stop-trim.lock');
const ARCHIVE_LOCK_PATH = path.join(DATA_DIR, 'archive.lock');
const LOG_PATH = path.join(DATA_DIR, 'housekeeper.log');

function loadConfig() {
  const existing = readJsonSafe(CONFIG_PATH, null);
  return normalizeConfig(existing || DEFAULT_CONFIG, DEFAULT_CONFIG);
}

function saveConfigPatch(patch) {
  const current = loadConfig();
  const merged = normalizeConfig(patch, current);
  writeJsonAtomic(CONFIG_PATH, merged);
  return merged;
}

function appendHistory(entry) {
  const parsed = readJsonSafe(HISTORY_PATH, []);
  const list = Array.isArray(parsed) ? parsed : [];
  const item = {
    id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    ...entry,
  };
  writeJsonAtomic(HISTORY_PATH, [item, ...list].slice(0, MAX_HISTORY_ITEMS));
}

function readStdin(timeoutMs = 2000) {
  return new Promise((resolve) => {
    let raw = '';
    let totalBytes = 0;
    let settled = false;
    let timer = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      process.stdin.off('data', onData);
      process.stdin.off('end', onEnd);
      process.stdin.off('error', onError);
      try {
        process.stdin.destroy();
      } catch {
        // ignore
      }
      process.stdin.unref?.();
    };

    const done = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const onData = (chunk) => {
      if (settled) return;
      totalBytes += Buffer.byteLength(chunk, 'utf8');
      if (totalBytes > MAX_STDIN_BYTES) {
        raw = '';
        done('');
        return;
      }
      raw += chunk;
    };

    const onEnd = () => done(raw);
    const onError = () => done('');

    timer = setTimeout(() => done(raw), timeoutMs);
    timer.unref?.();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', onData);
    process.stdin.on('end', onEnd);
    process.stdin.on('error', onError);
  });
}

function getNudgeEntryTs(entry) {
  const ts = Number(entry?.updatedAt || entry?.remindedAt || 0);
  return Number.isFinite(ts) ? ts : 0;
}

function readNudgeMapSafe() {
  const parsed = readJsonSafe(NUDGE_STATE_PATH, null);
  const safeMap = Object.create(null);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    for (const key of Object.keys(parsed)) {
      if (CONV_ID_RE.test(key) && parsed[key] && typeof parsed[key] === 'object' && !Array.isArray(parsed[key])) {
        safeMap[key] = parsed[key];
      }
    }
  }
  return safeMap;
}

async function handlePreInvocation() {
  const raw = await readStdin();
  if (!raw.trim()) {
    process.stdout.write('{}\n');
    return;
  }
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    process.stdout.write('{}\n');
    return;
  }

  if (payload?.invocationNum !== 0) {
    process.stdout.write('{}\n');
    return;
  }

  const cfg = loadConfig();
  if (!cfg.compactNudgeEnabled) {
    process.stdout.write('{}\n');
    return;
  }

  const usage = readLatestContextUsage(payload?.transcriptPath, payload?.modelName);
  const rawConvId = typeof payload?.conversationId === 'string' ? payload.conversationId.trim() : '';
  const convId = CONV_ID_RE.test(rawConvId) ? rawConvId : 'default';
  const safeMap = readNudgeMapSafe();
  const prev = Object.hasOwn(safeMap, convId) ? safeMap[convId] : null;

  const decision = evaluateCompactNudge({ cfg, usage, prevState: prev, now: Date.now() });
  if (decision.nextState !== null) {
    let lock = { acquired: false };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      lock = acquireTaskLock(NUDGE_LOCK_PATH, 3000, 0);
      if (lock.acquired) break;
      sleepSync(20);
    }
    try {
      if (lock.acquired) {
        const latestMap = readNudgeMapSafe();
        latestMap[convId] = decision.nextState;
        const prunedEntries = Object.entries(latestMap)
          .sort((a, b) => getNudgeEntryTs(b[1]) - getNudgeEntryTs(a[1]))
          .slice(0, MAX_NUDGE_RECORDS);
        const nextMap = Object.create(null);
        for (const [k, v] of prunedEntries) {
          nextMap[k] = v;
        }
        writeJsonAtomic(NUDGE_STATE_PATH, nextMap);
      }
    } finally {
      if (lock.acquired) {
        releaseTaskLock(NUDGE_LOCK_PATH, { markCompleted: false, cooldownMs: 0 });
      }
    }
  }

  if (!decision.shouldNudge || !usage) {
    process.stdout.write('{}\n');
    return;
  }

  const userMarkdown = `> 🧹 **自动保洁提醒**：当前对话上下文已达约 **${usage.percent}%**（${Math.round(usage.usedTokens / 1000)}k / ${Math.round(usage.maxTokens / 1000)}k tokens），建议顺手输入 \`/compact\` 压缩上下文以保持响应丝滑。`;

  process.stdout.write(`${JSON.stringify({
    injectSteps: [
      {
        systemMessage: {
          systemMessage: '',
          metadata: {
            user_markdown: userMarkdown,
          },
        },
      },
    ],
  })}\n`);
}

function isArchiveDue(cfg) {
  if (!cfg.lastArchiveAt) return true;
  const lastTs = Date.parse(cfg.lastArchiveAt);
  if (!Number.isFinite(lastTs)) return true;
  return (Date.now() - lastTs) >= ARCHIVE_INTERVAL_MS;
}

async function handleStop() {
  const raw = await readStdin();
  if (!raw.trim()) {
    process.stdout.write('{}\n');
    return;
  }
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    process.stdout.write('{}\n');
    return;
  }

  if (
    payload?.fullyIdle === false ||
    payload?.continuationActive === true ||
    payload?.terminationReason === 'ERROR'
  ) {
    process.stdout.write('{}\n');
    return;
  }

  const cfg = loadConfig();
  const needStopTrim = Boolean(
    process.platform === 'win32' &&
    cfg.stopAutoTrimEnabled &&
    isLockReady(STOP_TRIM_LOCK_PATH, STOP_TRIM_COOLDOWN_MS) &&
    isLockReady(TRIM_LOCK_PATH, 60_000),
  );
  const needArchive = Boolean(
    cfg.autoArchiveEnabled &&
    isValidLoopbackAddr(process.env.ANTIGRAVITY_LS_ADDRESS) &&
    process.env.ANTIGRAVITY_CSRF_TOKEN &&
    isArchiveDue(cfg) &&
    isLockReady(ARCHIVE_LOCK_PATH, ARCHIVE_INTERVAL_MS),
  );

  if (needStopTrim || needArchive) {
    const flags = ['--bg-worker'];
    if (needStopTrim) flags.push('--do-trim');
    if (needArchive) flags.push('--do-archive');
    const childEnv = {
      ...process.env,
      HK_CURRENT_CONV_ID: String(payload?.conversationId || ''),
    };
    if (!needArchive) {
      delete childEnv.ANTIGRAVITY_CSRF_TOKEN;
      delete childEnv.ANTIGRAVITY_LS_ADDRESS;
    }
    const child = spawn(process.execPath, [__filename, ...flags], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: childEnv,
    });
    child.unref();
  }

  process.stdout.write('{}\n');
}

async function runStopTrimWorker() {
  if (process.platform !== 'win32') return;
  const cfg = loadConfig();
  if (!cfg.stopAutoTrimEnabled) return;

  const stopLock = acquireTaskLock(STOP_TRIM_LOCK_PATH, 90_000, STOP_TRIM_COOLDOWN_MS);
  if (!stopLock.acquired) return;

  const trimLock = acquireTaskLock(TRIM_LOCK_PATH, 90_000, 60_000);
  if (!trimLock.acquired) {
    releaseTaskLock(STOP_TRIM_LOCK_PATH, { markCompleted: false });
    return;
  }

  try {
    const stopTargetMB = Math.max(1024, Math.round(cfg.thresholdMB * 0.85));
    const args = buildTrimScriptArgs({
      cfg,
      adaptiveIdle: true,
      overrideThresholdMB: stopTargetMB,
      overrideIdleThresholdPercent: 100,
      logPath: LOG_PATH,
    });
    const res = await runPsScript(TRIM_SCRIPT_PATH, args, {
      timeoutMs: 30_000,
      extraEnv: buildTrimScriptEnv(cfg),
    });

    if (String(res.action || '').toUpperCase() === 'TRIM') {
      const reclaimed = round2(Math.max(0, Number(res.reclaimedMB || 0)));
      const latest = loadConfig();
      saveConfigPatch({
        lastTrimAt: new Date().toISOString(),
        totalReclaimedMB: round2((latest.totalReclaimedMB || 0) + reclaimed),
      });
      appendHistory({
        kind: 'stop_trim',
        action: 'TRIM',
        source: 'stop',
        mode: res.mode || 'active_gentle',
        beforeMB: round2(res.beforeMB),
        afterMB: round2(res.afterMB),
        reclaimedMB: reclaimed,
        count: Number(res.count || 0),
        trimmed: Number(res.trimmed || 0),
        failed: Number(res.failed || 0),
        thresholdMB: stopTargetMB,
        protectedSafe: res.protectedSafe !== false,
        protectedCount: Number(res.protectedCount || 0),
        message: `收尾秒清 ${res.trimmed ?? 0}/${res.count ?? 0} 个进程：${round2(res.beforeMB)} → ${round2(res.afterMB)} MB（释放 ${reclaimed} MB）`,
      });
      const cooldownMinutes = reclaimed < 120
        ? Math.max(45, cfg.trimIntervalMinutes)
        : Math.max(15, cfg.trimIntervalMinutes);
      releaseTaskLock(TRIM_LOCK_PATH, { markCompleted: true, cooldownMs: cooldownMinutes * 60_000 });
    } else {
      releaseTaskLock(TRIM_LOCK_PATH, { markCompleted: false, cooldownMs: 60_000 });
    }
    releaseTaskLock(STOP_TRIM_LOCK_PATH, { markCompleted: true, cooldownMs: STOP_TRIM_COOLDOWN_MS });
  } catch (err) {
    releaseTaskLock(TRIM_LOCK_PATH, { markCompleted: false });
    releaseTaskLock(STOP_TRIM_LOCK_PATH, { markCompleted: false });
    appendHistory({
      kind: 'error',
      source: 'stop',
      message: `收尾秒清异常：${String(err?.message || err).slice(0, 200)}`,
    });
  }
}

async function callConversationService(addr, csrf, method, bodyObj) {
  const res = await fetch(`http://${addr}/product.v1.ConversationService/${method}`, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-codeium-csrf-token': csrf,
      'x-antigravity-csrf-token': csrf,
    },
    body: JSON.stringify(bodyObj),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`ConversationService/${method} HTTP ${res.status}`);
  }
  return await res.json();
}

async function runArchiveWorker({ dryRun = false } = {}) {
  const cfg = loadConfig();
  if (!dryRun && !cfg.autoArchiveEnabled) return null;

  const rawAddr = String(process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrf = String(process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  if (!isValidLoopbackAddr(rawAddr) || !csrf) {
    return { ok: false, reason: 'missing_or_invalid_ls_env' };
  }

  let archiveLockAcquired = false;
  if (!dryRun) {
    if (!isArchiveDue(cfg)) return null;
    const lock = acquireTaskLock(ARCHIVE_LOCK_PATH, 120_000, ARCHIVE_INTERVAL_MS);
    if (!lock.acquired) return null;
    archiveLockAcquired = true;
  }

  try {
    const currentConvId = String(process.env.HK_CURRENT_CONV_ID || '').trim();
    if (!dryRun && !currentConvId) {
      releaseTaskLock(ARCHIVE_LOCK_PATH, { markCompleted: false });
      return null;
    }
    const cutoffMs = Date.now() - cfg.archiveInactiveDays * 86_400_000;
    const listData = await callConversationService(rawAddr, csrf, 'ListConversations', {
      pageSize: 100,
      includeArchived: false,
    });
    const conversations = Array.isArray(listData?.conversations) ? listData.conversations : [];

    const eligible = [];
    for (const c of conversations) {
      if (!c || typeof c !== 'object') continue;
      const id = String(c.id || '').trim();
      if (!id || (currentConvId && id === currentConvId)) continue;
      if (c.state?.runState !== 'RUN_STATE_IDLE') continue;
      if (c.annotations?.pinned === true) continue;
      if (c.annotations?.starred === true) continue;
      if (c.annotations?.archived === true) continue;

      const rawTime = c.state?.updateTime || c.metadata?.createTime || '';
      const ts = Date.parse(rawTime);
      if (!Number.isFinite(ts) || ts >= cutoffMs) continue;

      eligible.push({
        id,
        title: String(c.annotations?.title || c.state?.summary || id).slice(0, 60),
        updateTime: rawTime,
      });
      if (eligible.length >= MAX_ARCHIVE_BATCH) break;
    }

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        archiveInactiveDays: cfg.archiveInactiveDays,
        totalListed: conversations.length,
        eligibleCount: eligible.length,
        eligible,
      };
    }

    let archivedCount = 0;
    for (const item of eligible) {
      try {
        await callConversationService(rawAddr, csrf, 'UpdateConversation', {
          conversationId: item.id,
          annotations: { archived: true },
        });
        archivedCount += 1;
      } catch {
        // Skip failed single conversation and continue safely
      }
    }

    const latest = loadConfig();
    saveConfigPatch({
      lastArchiveAt: new Date().toISOString(),
      totalArchivedCount: (latest.totalArchivedCount || 0) + archivedCount,
    });

    if (archivedCount > 0) {
      appendHistory({
        kind: 'auto_archive',
        action: 'ARCHIVE',
        source: 'auto',
        archivedCount,
        archiveInactiveDays: cfg.archiveInactiveDays,
        message: `自动归档 ${archivedCount} 个超过 ${cfg.archiveInactiveDays} 天未活跃且未星标/未置顶的闲置对话`,
      });
    }

    releaseTaskLock(ARCHIVE_LOCK_PATH, { markCompleted: true, cooldownMs: ARCHIVE_INTERVAL_MS });
    return { ok: true, archivedCount };
  } catch (err) {
    if (archiveLockAcquired) {
      releaseTaskLock(ARCHIVE_LOCK_PATH, { markCompleted: false });
    }
    if (dryRun) {
      return { ok: false, error: err?.message || String(err) };
    }
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || '';

  if (cmd === 'pre-invocation') {
    await handlePreInvocation();
    return;
  }
  if (cmd === 'stop') {
    await handleStop();
    return;
  }
  if (cmd === '--dry-run-archive') {
    const result = await runArchiveWorker({ dryRun: true });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (cmd === '--bg-worker') {
    const doTrim = args.includes('--do-trim');
    const doArchive = args.includes('--do-archive');
    if (doTrim) await runStopTrimWorker();
    if (doArchive) await runArchiveWorker({ dryRun: false });
    return;
  }

  process.stdout.write('{}\n');
}

main().catch(() => {
  try {
    process.stdout.write('{}\n');
  } catch {
    // ignore
  }
  process.exit(0);
});
