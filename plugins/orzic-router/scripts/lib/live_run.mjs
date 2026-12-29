import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  collectSecretKeys,
  getProviderById,
  loadConfig,
  redactSensitiveText,
  scrubSecrets,
  sleepSync,
  writeJsonAtomic,
} from './config.mjs';
import {
  BUILTIN_AGY_MODELS,
  resolveReviewSubagentModelString,
  resolveSubagentModelString,
} from './catalog.mjs';

export const LIVE_RUN_ROLES = ['scout', 'sonic', 'task', 'reviewer', 'security', 'architect'];
export const MAX_LIVE_RUN_FILES = 12;
export const MAX_LIVE_RUN_AGE_MS = 24 * 60 * 60 * 1000;
export const STALE_RUNNING_MS = 10 * 60 * 1000;
export const MAX_LIVE_EVENTS = 16;
export const MAX_PENDING_SUBAGENTS = 16;
export const MAX_SUBAGENT_ROLES = 32;
export const DEFAULT_TRANSCRIPT_TAIL_BYTES = 24576;

const ROLE_DEFAULT_LABELS = {
  scout: '代码侦察兵',
  sonic: '极速修改员',
  task: '主力执行员',
  reviewer: '代码验收员',
  security: '安全审计员',
  architect: '架构顾问',
  supervisor: '子代理',
};

const ROLE_STAGE = {
  scout: 1,
  architect: 1,
  sonic: 2,
  task: 2,
  reviewer: 3,
  security: 3,
};

const VALID_ROLE_STATES = new Set(['off', 'idle', 'running', 'done', 'rework', 'error']);
const VALID_RUN_STATES = new Set(['idle', 'running', 'done', 'rework']);

const MAX_SANITIZE_WINDOW = 4096;
const MAX_LIVE_RUN_BYTES = 512 * 1024;
const LIVE_RUN_LOCK_TIMEOUT_MS = 800;
const LIVE_RUN_LOCK_STALE_MS = 5000;
const LIVE_RUN_READ_RETRIES = 3;
const LIVE_RUN_READ_RETRY_MS = 15;
const MIN_SYNC_INTERVAL_MS = 500;
const SILENT_EXIT_GRACE_MS = 4000;
const ORPHAN_LOCK_AGE_MS = 60 * 1000;

const lastSyncByConv = new Map();

function sanitizeDisplayMetadata(text, maxLen = 96) {
  const windowed = String(text ?? '').slice(0, MAX_SANITIZE_WINDOW);
  const redacted = redactSensitiveText(windowed);
  const singleLine = redacted.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return singleLine.slice(0, maxLen);
}

function sanitizeText(text, maxLen = 140, secretKeys = []) {
  if (!Array.isArray(secretKeys) || secretKeys.length === 0) {
    return sanitizeDisplayMetadata(text, maxLen);
  }
  const windowed = String(text ?? '').slice(0, MAX_SANITIZE_WINDOW);
  const redacted = scrubSecrets(windowed, secretKeys);
  const singleLine = redacted.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return singleLine.slice(0, maxLen);
}

function normalizeRawConvId(conversationId) {
  const raw = String(conversationId ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 200);
  return raw || 'default';
}

function normalizeConvId(conversationId, secretKeys = []) {
  const clean = sanitizeText(normalizeRawConvId(conversationId), 120, secretKeys);
  return clean || 'default';
}

const TRANSCRIPT_CONV_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;

function safeRealpathSync(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return '';
  }
}

function normForRootCompare(p) {
  const s = String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? s.toLowerCase() : s;
}

function getAllowedBrainRoots(useRealRoots = false) {
  const home = os.homedir();
  const prodCandidates = [
    path.resolve(home, '.gemini', 'antigravity', 'brain'),
    path.resolve(home, '.gemini', 'antigravity-cli', 'brain'),
    path.resolve(home, '.gemini', 'antigravity-ide', 'brain'),
  ];
  const prodRoots = [];
  for (const r of prodCandidates) {
    prodRoots.push(r);
    if (useRealRoots) {
      const real = safeRealpathSync(r);
      if (real && normForRootCompare(real) !== normForRootCompare(r)) {
        prodRoots.push(real);
      }
    }
  }
  const tmpResolved = path.resolve(os.tmpdir());
  const tmpRoots = [tmpResolved];
  if (useRealRoots) {
    const tmpReal = safeRealpathSync(tmpResolved);
    if (tmpReal && normForRootCompare(tmpReal) !== normForRootCompare(tmpResolved)) {
      tmpRoots.push(tmpReal);
    }
  }
  return { prodRoots, tmpRoots };
}

function isRelativePartsUnderBrainTail(parts) {
  // Expect exactly: [convId, '.system_generated', 'logs', 'transcript.jsonl']
  if (parts.length !== 4) return false;
  const [convId, sysGen, logs, file] = parts;
  if (!TRANSCRIPT_CONV_ID_RE.test(convId)) return false;
  const cmp = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b : a === b);
  return sysGen === '.system_generated' && logs === 'logs' && cmp(file, 'transcript.jsonl');
}

function matchesAnchoredBrainRoot(candidatePath, useRealRoots = false) {
  const normCand = normForRootCompare(path.resolve(candidatePath));
  const { prodRoots, tmpRoots } = getAllowedBrainRoots(useRealRoots);

  for (const root of prodRoots) {
    const normRoot = normForRootCompare(root);
    if (normCand.startsWith(`${normRoot}/`)) {
      const rel = normCand.slice(normRoot.length + 1).split('/');
      if (isRelativePartsUnderBrainTail(rel)) return true;
    }
  }

  for (const tmpRoot of tmpRoots) {
    const normTmp = normForRootCompare(tmpRoot);
    if (normCand.startsWith(`${normTmp}/`)) {
      const parts = normCand.slice(normTmp.length + 1).split('/');
      // Must be <anyTempSubdir>/brain/<convId>/.system_generated/logs/transcript.jsonl
      if (parts.length >= 6) {
        const tailIdx = parts.length - 4;
        const brainSeg = parts[tailIdx - 1];
        const cmpBrain = process.platform === 'win32' ? brainSeg.toLowerCase() === 'brain' : brainSeg === 'brain';
        if (cmpBrain && parts.slice(0, tailIdx - 1).every(Boolean) && isRelativePartsUnderBrainTail(parts.slice(tailIdx))) {
          return true;
        }
      }
    }
  }

  return false;
}

export function isAllowedTranscriptPath(filePath) {
  const raw = String(filePath ?? '').trim();
  if (!raw || /[\u0000-\u001f\u007f]/.test(raw)) return false;
  if (/^(?:\\\\|\/\/)/.test(raw)) return false;
  if (/^[a-zA-Z]:(?![\\/])/.test(raw)) return false;
  const rawParts = raw.replace(/\\/g, '/').split('/');
  if (rawParts.includes('..')) return false;

  const resolved = path.resolve(raw);
  if (/[\u0000-\u001f\u007f]/.test(resolved)) return false;
  if (!matchesAnchoredBrainRoot(resolved, true)) return false;

  try {
    const lst = fs.lstatSync(resolved);
    if (lst.isSymbolicLink() || !lst.isFile()) return false;
    const real = fs.realpathSync(resolved);
    return matchesAnchoredBrainRoot(real, true);
  } catch (err) {
    if (err?.code !== 'ENOENT') return false;
    // File not yet flushed: verify no existing parent directory up to brain/ is a symlink escaping root
    let cur = path.dirname(resolved);
    for (let depth = 0; depth < 4; depth += 1) {
      try {
        const ancLst = fs.lstatSync(cur);
        if (ancLst.isSymbolicLink()) return false;
        const realAnc = fs.realpathSync(cur);
        if (depth === 0 && !matchesAnchoredBrainRoot(path.join(realAnc, 'transcript.jsonl'), true)) {
          return false;
        }
        break;
      } catch (ancErr) {
        if (ancErr?.code !== 'ENOENT') return false;
      }
      const next = path.dirname(cur);
      if (next === cur) break;
      cur = next;
    }
    return true;
  }
}

function normalizeTranscriptPath(filePath) {
  if (!isAllowedTranscriptPath(filePath)) return '';
  const resolved = path.resolve(String(filePath).trim());
  if (/[\u0000-\u001f\u007f]/.test(resolved)) return '';
  return resolved;
}

function deriveSiblingTranscriptPath(parentTranscriptPath, subagentId) {
  const normParent = normalizeTranscriptPath(parentTranscriptPath);
  const cleanId = String(subagentId ?? '').trim();
  if (!normParent || !TRANSCRIPT_CONV_ID_RE.test(cleanId)) return '';
  // parent: <brainDir>/<parentConvId>/.system_generated/logs/transcript.jsonl
  const brainDir = path.dirname(path.dirname(path.dirname(path.dirname(normParent))));
  const candidate = path.join(brainDir, cleanId, '.system_generated', 'logs', 'transcript.jsonl');
  return normalizeTranscriptPath(candidate);
}

function readJsonlTailWithStat(filePath, maxBytes = DEFAULT_TRANSCRIPT_TAIL_BYTES) {
  const resolved = normalizeTranscriptPath(filePath);
  if (!resolved) {
    return { exists: false, mtimeMs: 0, entries: [] };
  }
  const safeMax = Number.isFinite(Number(maxBytes)) && Number(maxBytes) > 0
    ? Math.min(262144, Math.floor(Number(maxBytes)))
    : DEFAULT_TRANSCRIPT_TAIL_BYTES;
  let fd;
  try {
    const lst = fs.lstatSync(resolved);
    if (lst.isSymbolicLink() || !lst.isFile()) {
      return { exists: false, mtimeMs: 0, entries: [] };
    }
    const real = fs.realpathSync(resolved);
    if (!matchesAnchoredBrainRoot(real, true)) {
      return { exists: false, mtimeMs: 0, entries: [] };
    }
    fd = fs.openSync(resolved, 'r');
    const st = fs.fstatSync(fd);
    if (!st.isFile() || (lst.ino && st.ino && lst.ino !== st.ino)) {
      return { exists: false, mtimeMs: 0, entries: [] };
    }
    if (st.size <= 0) {
      return { exists: true, mtimeMs: st.mtimeMs || 0, entries: [] };
    }
    const start = Math.max(0, st.size - safeMax);
    const len = st.size - start;
    const buf = Buffer.allocUnsafe(len);
    let offset = 0;
    while (offset < len) {
      const n = fs.readSync(fd, buf, offset, len - offset, start + offset);
      if (n <= 0) break;
      offset += n;
    }
    let text = buf.subarray(0, offset).toString('utf8');
    if (start > 0) {
      const nlIdx = text.indexOf('\n');
      if (nlIdx === -1) {
        return { exists: true, mtimeMs: st.mtimeMs || 0, entries: [] };
      }
      text = text.slice(nlIdx + 1);
    }
    const entries = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          entries.push(parsed);
        }
      } catch {
        // Ignore partial or malformed JSONL line
      }
    }
    return { exists: true, mtimeMs: st.mtimeMs || 0, entries };
  } catch {
    return { exists: false, mtimeMs: 0, entries: [] };
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close failure
      }
    }
  }
}

export function readJsonlTail(filePath, maxBytes = DEFAULT_TRANSCRIPT_TAIL_BYTES) {
  return readJsonlTailWithStat(filePath, maxBytes).entries;
}

export function inspectParentTranscript(transcriptPath, { parentConversationId = '' } = {}) {
  const tailRes = readJsonlTailWithStat(transcriptPath);
  const entries = tailRes.entries;
  let latestUserStepIndex = -1;
  let latestMeaningfulSource = '';
  let maxStepIndex = -1;

  for (let i = 0; i < entries.length; i += 1) {
    const step = entries[i];
    const stepIndex = Number.isFinite(Number(step?.step_index)) ? Math.floor(Number(step.step_index)) : i;
    if (stepIndex > maxStepIndex) {
      maxStepIndex = stepIndex;
    }
    const src = String(step?.source ?? '').trim();
    if (src === 'USER_EXPLICIT') {
      if (stepIndex >= latestUserStepIndex) {
        latestUserStepIndex = stepIndex;
      }
      latestMeaningfulSource = 'USER_EXPLICIT';
    } else if (src === 'SYSTEM') {
      latestMeaningfulSource = 'SYSTEM';
    }
  }

  const completedSenders = new Map();
  const completedSenderIds = new Set();
  const spawnedSubagents = [];
  const parentIdClean = String(parentConversationId ?? '').trim().toLowerCase();

  for (let i = 0; i < entries.length; i += 1) {
    const step = entries[i];
    const stepIndex = Number.isFinite(Number(step?.step_index)) ? Math.floor(Number(step.step_index)) : i;
    if (stepIndex <= latestUserStepIndex) continue;

    const src = String(step?.source ?? '').trim();
    const content = String(step?.content ?? '');

    if (src === 'SYSTEM') {
      const senderRe = /^\[Message\] timestamp=\S+\s+sender=([0-9a-fA-F-]{8,64})(?=\s|$)/gm;
      let m;
      while ((m = senderRe.exec(content)) !== null) {
        const senderId = m[1];
        const prev = completedSenders.get(senderId);
        if (prev === undefined || stepIndex > prev) {
          completedSenders.set(senderId, stepIndex);
        }
        completedSenderIds.add(senderId);
      }
    }

    if (step?.type === 'GENERIC' && content && content.includes('Created the following subagent')) {
      const convRe = /"conversationId"\s*:\s*"([0-9a-fA-F-]{8,64})"/g;
      let cm;
      while ((cm = convRe.exec(content)) !== null) {
        const foundId = cm[1];
        if (parentIdClean && foundId.toLowerCase() === parentIdClean) continue;
        spawnedSubagents.push({ stepIndex, subagentId: foundId });
      }
    }
  }

  return {
    exists: tailRes.exists,
    latestUserStepIndex,
    latestMeaningfulSource,
    maxStepIndex,
    completedSenders,
    completedSenderIds,
    spawnedSubagents,
  };
}

export function formatSubagentToolLabel(toolCall, secretKeys = []) {
  const name = String(toolCall?.name ?? '').trim().toLowerCase();
  const args = toolCall?.args && typeof toolCall.args === 'object' ? toolCall.args : {};
  switch (name) {
    case 'read_file':
      return '阅读代码';
    case 'edit_file':
    case 'write_file':
      return '修改文件';
    case 'run_command': {
      const rawSummary = String(args.toolSummary ?? args.ToolSummary ?? '').slice(0, MAX_SANITIZE_WINDOW);
      const scrubbed = Array.isArray(secretKeys) && secretKeys.length > 0
        ? scrubSecrets(rawSummary, secretKeys)
        : redactSensitiveText(rawSummary);
      const clean = scrubbed
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^['"`]+|['"`]+$/g, '')
        .trim();
      if (clean) {
        return `运行：${clean}`.slice(0, 26);
      }
      return '运行命令';
    }
    case 'search_web':
      return '检索资料';
    case 'call_mcp_tool':
      return '调用工具';
    case 'send_message':
      return '回报结果';
    case 'invoke_subagent':
      return '协同派工';
    default:
      return '执行操作';
  }
}

export function inspectSubagentTranscript(transcriptPath, parentConversationId = '', secretKeys = []) {
  const { exists, mtimeMs, entries } = readJsonlTailWithStat(transcriptPath);
  if (!exists) {
    return {
      exists: false,
      mtimeMs: 0,
      stepIndex: -1,
      activityText: '',
      sentReportToParent: false,
      sentReportStepIndex: -1,
      finishedIdle: false,
    };
  }

  const parentId = String(parentConversationId ?? '').trim();
  let sentReportToParent = false;
  let sentReportStepIndex = -1;
  for (let i = 0; i < entries.length; i += 1) {
    const step = entries[i];
    if (step?.type !== 'PLANNER_RESPONSE' || !Array.isArray(step.tool_calls)) continue;
    const sIdx = Number.isFinite(Number(step?.step_index)) ? Math.floor(Number(step.step_index)) : i;
    for (const tc of step.tool_calls) {
      if (String(tc?.name ?? '').trim().toLowerCase() !== 'send_message') continue;
      let recipient = String(tc?.args?.Recipient ?? tc?.args?.recipient ?? '').trim();
      if (recipient.startsWith('"') && recipient.endsWith('"') && recipient.length >= 2) {
        try {
          const parsed = JSON.parse(recipient);
          recipient = typeof parsed === 'string'
            ? parsed.trim()
            : recipient.replace(/^"+|"+$/g, '').trim();
        } catch {
          recipient = recipient.replace(/^"+|"+$/g, '').trim();
        }
      }
      if (parentId && recipient === parentId) {
        sentReportToParent = true;
        if (sIdx > sentReportStepIndex) {
          sentReportStepIndex = sIdx;
        }
      }
    }
  }

  if (entries.length === 0) {
    return {
      exists: true,
      mtimeMs,
      stepIndex: -1,
      activityText: '已启动待命',
      sentReportToParent,
      sentReportStepIndex,
      finishedIdle: false,
    };
  }

  const latest = entries[entries.length - 1];
  const stepIndex = Number.isFinite(Number(latest?.step_index))
    ? Math.floor(Number(latest.step_index))
    : entries.length - 1;

  let activityText = '';
  let finishedIdle = false;

  if (latest?.type === 'PLANNER_RESPONSE') {
    const toolCalls = Array.isArray(latest.tool_calls) ? latest.tool_calls : [];
    if (toolCalls.length > 0) {
      const label = formatSubagentToolLabel(toolCalls[toolCalls.length - 1], secretKeys);
      activityText = stepIndex >= 0 ? `${label} · 第 ${stepIndex} 步` : label;
    } else {
      finishedIdle = true;
      const base = sentReportToParent ? '已回报' : '整理输出';
      activityText = stepIndex >= 0 ? `${base} · 第 ${stepIndex} 步` : base;
    }
  } else if (latest?.type === 'GENERIC') {
    activityText = stepIndex >= 0 ? `分析思考 · 第 ${stepIndex} 步` : '分析思考';
  } else {
    activityText = stepIndex >= 0 ? `理解任务 · 第 ${stepIndex} 步` : '理解任务';
  }

  return {
    exists: true,
    mtimeMs,
    stepIndex,
    activityText,
    sentReportToParent,
    sentReportStepIndex,
    finishedIdle,
  };
}

export function liveRunHash(conversationId) {
  return crypto.createHash('sha256').update(normalizeRawConvId(conversationId)).digest('hex').slice(0, 16);
}

export function liveRunsDirPath(dataDir) {
  return path.join(String(dataDir || ''), 'live_runs');
}

export function liveRunFilePath(dataDir, conversationId) {
  return path.join(liveRunsDirPath(dataDir), `${liveRunHash(conversationId)}.json`);
}

function stripForbiddenKeys(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(stripForbiddenKeys);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'apiKey' || k === 'apiKeyMasked' || k === 'apiKeyEnv') continue;
    out[k] = stripForbiddenKeys(v);
  }
  return out;
}

function resolveRoleSnapshotFromConfig(roleKey, config) {
  const roleCfg = config?.roles?.[roleKey];
  const enabled = Boolean(roleCfg && roleCfg.enabled !== false && roleCfg.backend !== 'off');
  const backend = !enabled
    ? 'off'
    : (roleCfg.backend === 'external' ? 'external' : 'subagent');
  const zeroQuota = backend === 'external';

  let providerName = '';
  let model = '';
  let effort = '';

  if (enabled && backend === 'external') {
    const prov = getProviderById(config, roleCfg.providerId);
    providerName = sanitizeDisplayMetadata(prov?.name || roleCfg.providerId || 'external', 48);
    model = sanitizeDisplayMetadata(
      roleCfg.model || prov?.defaultModel || prov?.cachedModels?.[0] || 'external',
      96,
    );
    effort = sanitizeDisplayMetadata(
      roleCfg.reasoningEffort || (roleCfg.effort && roleCfg.effort !== 'off' ? roleCfg.effort : ''),
      24,
    );
  } else if (enabled) {
    providerName = 'AGY';
    const isGate = roleKey === 'reviewer' || roleKey === 'security';
    model = sanitizeDisplayMetadata(
      isGate
        ? resolveReviewSubagentModelString(roleCfg, BUILTIN_AGY_MODELS)
        : resolveSubagentModelString(roleCfg, BUILTIN_AGY_MODELS),
      96,
    );
    effort = sanitizeDisplayMetadata(
      isGate ? (roleCfg.agyEffort || 'Medium') : (roleCfg.effort || ''),
      24,
    );
  }

  return {
    enabled,
    backend,
    providerName,
    model,
    effort,
    zeroQuota,
    status: enabled ? 'idle' : 'off',
    startedAt: 0,
    finishedAt: 0,
    durationMs: 0,
    runs: 0,
    note: '',
  };
}

export function buildStandbyRun({
  conversationId = 'default',
  config = null,
  mode = 'normal',
  supervisor = '当前主模型',
  phaseLabel = '待命中',
  taskTitle = '',
} = {}) {
  try {
    const safeCfg = config && typeof config === 'object' ? config : null;
    const secretKeys = collectSecretKeys(safeCfg);
    const roles = {};
    for (const roleKey of LIVE_RUN_ROLES) {
      roles[roleKey] = resolveRoleSnapshotFromConfig(roleKey, safeCfg);
    }
    return {
      version: 1,
      conversationId: normalizeConvId(conversationId, secretKeys),
      status: 'idle',
      mode: sanitizeText(mode || 'normal', 24, secretKeys) || 'normal',
      supervisor: sanitizeText(supervisor || '当前主模型', 80, secretKeys) || '当前主模型',
      taskTitle: sanitizeText(taskTitle || '', 80, secretKeys),
      phaseLabel: sanitizeText(phaseLabel || '待命中', 100, secretKeys) || '待命中',
      activeRole: '',
      hudSeq: 0,
      startedAt: 0,
      updatedAt: Date.now(),
      finishedAt: 0,
      parentTranscriptPath: '',
      lastUserStepIndex: -1,
      pendingSubagents: [],
      subagentRoles: {},
      roles,
      events: [],
    };
  } catch {
    const roles = {};
    for (const roleKey of LIVE_RUN_ROLES) {
      roles[roleKey] = {
        enabled: true,
        backend: 'subagent',
        providerName: 'AGY',
        model: '',
        effort: '',
        zeroQuota: false,
        status: 'idle',
        startedAt: 0,
        finishedAt: 0,
        durationMs: 0,
        runs: 0,
        note: '',
      };
    }
    return {
      version: 1,
      conversationId: 'default',
      status: 'idle',
      mode: 'normal',
      supervisor: '当前主模型',
      taskTitle: '',
      phaseLabel: '待命中',
      activeRole: '',
      hudSeq: 0,
      startedAt: 0,
      updatedAt: Date.now(),
      finishedAt: 0,
      parentTranscriptPath: '',
      lastUserStepIndex: -1,
      pendingSubagents: [],
      subagentRoles: {},
      roles,
      events: [],
    };
  }
}

function pruneLiveRuns(dirPath, now = Date.now()) {
  try {
    if (!dirPath || !fs.existsSync(dirPath)) return;
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!entry.name.endsWith('.json')) {
        // Remove orphaned stale temp files (>5m) and orphaned lock files (>60s)
        if (entry.name.endsWith('.tmp') || entry.name.endsWith('.lock')) {
          try {
            const p = path.join(dirPath, entry.name);
            const st = fs.statSync(p);
            const maxAge = entry.name.endsWith('.lock') ? ORPHAN_LOCK_AGE_MS : 5 * 60 * 1000;
            if (now - st.mtimeMs > maxAge) fs.unlinkSync(p);
          } catch {
            // ignore
          }
        }
        continue;
      }
      const fullPath = path.join(dirPath, entry.name);
      try {
        const st = fs.statSync(fullPath);
        if (now - st.mtimeMs > MAX_LIVE_RUN_AGE_MS) {
          fs.unlinkSync(fullPath);
        } else {
          files.push({ fullPath, mtimeMs: st.mtimeMs });
        }
      } catch {
        // ignore individual stat/unlink failure
      }
    }
    if (files.length > MAX_LIVE_RUN_FILES) {
      files.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const old of files.slice(MAX_LIVE_RUN_FILES)) {
        try {
          fs.unlinkSync(old.fullPath);
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // fail-safe
  }
}

function writeLiveRunSafe(dataDir, conversationId, snapshot) {
  if (!dataDir) return snapshot;
  const clean = stripForbiddenKeys(snapshot);
  const filePath = liveRunFilePath(dataDir, conversationId);
  writeJsonAtomic(filePath, clean);
  pruneLiveRuns(path.dirname(filePath), Date.now());
  return clean;
}

export function normalizeSnapshot(raw, { conversationId, config } = {}) {
  const secretKeys = collectSecretKeys(config);
  const base = buildStandbyRun({ conversationId, config });
  if (!raw || typeof raw !== 'object') return base;

  const status = VALID_RUN_STATES.has(raw.status) ? raw.status : base.status;
  const roles = {};
  const rawRoles = raw.roles && typeof raw.roles === 'object' ? raw.roles : {};

  for (const roleKey of LIVE_RUN_ROLES) {
    const def = base.roles[roleKey];
    const r = rawRoles[roleKey] && typeof rawRoles[roleKey] === 'object' ? rawRoles[roleKey] : {};
    const enabled = typeof r.enabled === 'boolean' ? r.enabled : def.enabled;
    const backend = r.backend === 'external' || r.backend === 'subagent' || r.backend === 'off'
      ? r.backend
      : def.backend;
    let roleStatus = VALID_ROLE_STATES.has(r.status) ? r.status : (enabled ? 'idle' : 'off');
    if (!enabled && roleStatus === 'idle') roleStatus = 'off';

    const providerCandidate = (r.providerName === undefined || String(r.providerName).includes('[REDACTED]'))
      ? def.providerName
      : r.providerName;
    const modelCandidate = (r.model === undefined || String(r.model).includes('[REDACTED]'))
      ? def.model
      : r.model;
    const effortCandidate = r.effort !== undefined ? r.effort : def.effort;

    roles[roleKey] = {
      enabled,
      backend,
      providerName: sanitizeDisplayMetadata(providerCandidate, 48),
      model: sanitizeDisplayMetadata(modelCandidate, 96),
      effort: sanitizeDisplayMetadata(effortCandidate, 24),
      zeroQuota: typeof r.zeroQuota === 'boolean' ? r.zeroQuota : backend === 'external',
      status: roleStatus,
      startedAt: Number.isFinite(Number(r.startedAt)) ? Math.max(0, Number(r.startedAt)) : 0,
      finishedAt: Number.isFinite(Number(r.finishedAt)) ? Math.max(0, Number(r.finishedAt)) : 0,
      durationMs: Number.isFinite(Number(r.durationMs)) ? Math.max(0, Math.round(Number(r.durationMs))) : 0,
      runs: Number.isFinite(Number(r.runs)) ? Math.max(0, Math.round(Number(r.runs))) : 0,
      note: sanitizeText(r.note || '', 120, secretKeys),
    };
  }

  const events = Array.isArray(raw.events)
    ? raw.events
        .slice(-MAX_LIVE_EVENTS)
        .map((ev) => ({
          ts: Number.isFinite(Number(ev?.ts)) ? Number(ev.ts) : Date.now(),
          role: sanitizeText(ev?.role || 'supervisor', 24, secretKeys),
          state: sanitizeText(ev?.state || 'info', 16, secretKeys),
          detail: sanitizeText(ev?.detail || '', 140, secretKeys),
        }))
    : [];

  const pendingSubagents = Array.isArray(raw.pendingSubagents)
    ? raw.pendingSubagents
        .slice(-MAX_PENDING_SUBAGENTS)
        .filter((item) => item && typeof item === 'object')
        .map((item) => {
          const role = LIVE_RUN_ROLES.includes(item.role) ? item.role : 'supervisor';
          const fallbackLabel = ROLE_DEFAULT_LABELS[role] || '子代理';
          return {
            subagentId: sanitizeText(item.subagentId || '', 64, secretKeys),
            role,
            roleLabel: sanitizeText(item.roleLabel || fallbackLabel, 48, secretKeys) || fallbackLabel,
            toolCallId: sanitizeText(item.toolCallId || '', 128, secretKeys),
            startedAt: Number.isFinite(Number(item.startedAt)) ? Math.max(0, Number(item.startedAt)) : 0,
            transcriptPath: normalizeTranscriptPath(item.transcriptPath),
            lastStepIndex: Number.isFinite(Number(item.lastStepIndex)) ? Math.max(-1, Math.floor(Number(item.lastStepIndex))) : -1,
            replyAfterStepIndex: Number.isFinite(Number(item.replyAfterStepIndex)) ? Math.max(-1, Math.floor(Number(item.replyAfterStepIndex))) : -1,
            reattachedAt: Number.isFinite(Number(item.reattachedAt)) ? Math.max(0, Number(item.reattachedAt)) : 0,
            subReplyAfterStepIndex: Number.isFinite(Number(item.subReplyAfterStepIndex)) ? Math.max(-1, Math.floor(Number(item.subReplyAfterStepIndex))) : -1,
            lastActivity: sanitizeText(item.lastActivity || '', 100, secretKeys),
            lastActivityAt: Number.isFinite(Number(item.lastActivityAt)) ? Math.max(0, Number(item.lastActivityAt)) : 0,
          };
        })
    : [];

  const subagentRoles = {};
  if (raw.subagentRoles && typeof raw.subagentRoles === 'object' && !Array.isArray(raw.subagentRoles)) {
    const entries = Object.entries(raw.subagentRoles).slice(-MAX_SUBAGENT_ROLES);
    for (const [rawId, val] of entries) {
      const subId = sanitizeText(rawId, 64, secretKeys);
      if (!subId || !val || typeof val !== 'object') continue;
      const role = LIVE_RUN_ROLES.includes(val.role) ? val.role : 'supervisor';
      const fallbackLabel = ROLE_DEFAULT_LABELS[role] || '子代理';
      subagentRoles[subId] = {
        role,
        roleLabel: sanitizeText(val.roleLabel || fallbackLabel, 48, secretKeys) || fallbackLabel,
        transcriptPath: normalizeTranscriptPath(val.transcriptPath),
      };
    }
  }

  return {
    version: 1,
    conversationId: normalizeConvId(raw.conversationId || conversationId, secretKeys),
    status,
    mode: sanitizeText(raw.mode || base.mode, 24, secretKeys) || 'normal',
    supervisor: sanitizeText(raw.supervisor || base.supervisor, 80, secretKeys) || '当前主模型',
    taskTitle: sanitizeText(raw.taskTitle || '', 80, secretKeys),
    phaseLabel: sanitizeText(raw.phaseLabel || base.phaseLabel, 100, secretKeys) || '待命中',
    activeRole: sanitizeText(raw.activeRole || '', 24, secretKeys),
    hudSeq: Number.isFinite(Number(raw.hudSeq)) ? Math.max(0, Math.floor(Number(raw.hudSeq))) : 0,
    startedAt: Number.isFinite(Number(raw.startedAt)) ? Math.max(0, Number(raw.startedAt)) : 0,
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Math.max(0, Number(raw.updatedAt)) : Date.now(),
    finishedAt: Number.isFinite(Number(raw.finishedAt)) ? Math.max(0, Number(raw.finishedAt)) : 0,
    parentTranscriptPath: normalizeTranscriptPath(raw.parentTranscriptPath),
    lastUserStepIndex: Number.isFinite(Number(raw.lastUserStepIndex))
      ? Math.max(-1, Math.floor(Number(raw.lastUserStepIndex)))
      : -1,
    pendingSubagents,
    subagentRoles,
    roles,
    events,
  };
}

function resolveEffectiveConfig(dataDir, config) {
  if (config && typeof config === 'object') return config;
  if (dataDir) {
    try {
      return loadConfig(dataDir);
    } catch {
      return null;
    }
  }
  return null;
}

function withLiveRunLock(dataDir, conversationId, fn) {
  if (!dataDir) return fn();
  const lockPath = `${liveRunFilePath(dataDir, conversationId)}.lock`;
  fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: 0o700 });

  const ownerToken = `${process.pid}:${Date.now()}:${crypto.randomBytes(6).toString('hex')}`;
  const deadline = Date.now() + LIVE_RUN_LOCK_TIMEOUT_MS;
  let acquired = false;
  let waitMs = 10;

  while (true) {
    try {
      const fd = fs.openSync(lockPath, 'wx', 0o600);
      acquired = true;
      try {
        fs.writeSync(fd, ownerToken, 0, 'utf8');
      } finally {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore close failure
        }
      }
      break;
    } catch (err) {
      const code = err?.code;
      if (code === 'EEXIST') {
        try {
          const st = fs.statSync(lockPath);
          if (Date.now() - st.mtimeMs > LIVE_RUN_LOCK_STALE_MS) {
            try {
              fs.unlinkSync(lockPath);
            } catch {
              // ignore concurrent unlink
            }
            continue;
          }
        } catch (statErr) {
          if (statErr?.code === 'ENOENT') {
            continue;
          }
        }
      } else if (code !== 'EPERM' && code !== 'EACCES') {
        throw err;
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(`Timed out acquiring live_run lock: ${lockPath}`);
      }
      sleepSync(Math.min(waitMs, remaining));
      waitMs = Math.min(40, waitMs + 5);
    }
  }

  try {
    return fn();
  } finally {
    if (acquired) {
      try {
        const currentOwner = fs.readFileSync(lockPath, 'utf8');
        if (currentOwner === ownerToken) {
          fs.unlinkSync(lockPath);
        }
      } catch {
        // ignore unlock failure
      }
    }
  }
}

export function startLiveRun({
  dataDir,
  conversationId = 'default',
  config = null,
  mode = 'normal',
  supervisor = '当前主模型',
  phaseLabel = '主管拆解与派工',
  taskTitle = '',
  parentTranscriptPath = '',
  lastUserStepIndex = -1,
} = {}) {
  try {
    const effCfg = resolveEffectiveConfig(dataDir, config);
    const secretKeys = collectSecretKeys(effCfg);
    return withLiveRunLock(dataDir, conversationId, () => {
      const now = Date.now();
      const run = buildStandbyRun({
        conversationId,
        config: effCfg,
        mode,
        supervisor,
        phaseLabel: phaseLabel || '主管拆解与派工',
        taskTitle: sanitizeText(taskTitle || '', 48, secretKeys),
      });
      run.status = 'running';
      run.activeRole = 'supervisor';
      run.hudSeq = 0;
      run.startedAt = now;
      run.updatedAt = now;
      run.finishedAt = 0;
      run.parentTranscriptPath = normalizeTranscriptPath(parentTranscriptPath);
      run.lastUserStepIndex = Number.isFinite(Number(lastUserStepIndex))
        ? Math.max(-1, Math.floor(Number(lastUserStepIndex)))
        : -1;
      run.pendingSubagents = [];
      run.subagentRoles = {};
      run.events = [{
        ts: now,
        role: 'supervisor',
        state: 'running',
        detail: sanitizeText(phaseLabel || '进入主管编排态', 140, secretKeys),
      }];
      return writeLiveRunSafe(dataDir, conversationId, run);
    });
  } catch {
    return buildStandbyRun({ conversationId, config, mode, supervisor, phaseLabel, taskTitle });
  }
}

function isStaleRunningSnapshot(run, now = Date.now()) {
  if (!run || run.status !== 'running') return false;
  const refTime = run.updatedAt || run.startedAt || 0;
  return refTime > 0 && now - refTime > STALE_RUNNING_MS;
}

function settleStaleSnapshot(run, now = Date.now()) {
  if (isStaleRunningSnapshot(run, now)) {
    const settleAt = run.updatedAt || now;
    run.status = 'done';
    run.finishedAt = settleAt;
    run.activeRole = '';
    run.pendingSubagents = [];
    for (const rk of LIVE_RUN_ROLES) {
      const r = run.roles[rk];
      if (r && r.status === 'running') {
        r.status = 'done';
        r.finishedAt = settleAt;
        r.durationMs = r.startedAt > 0 ? Math.max(0, settleAt - r.startedAt) : r.durationMs;
      }
    }
  }
  return stripForbiddenKeys(run);
}

function readLiveRunRaw(filePath, { conversationId, config } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const st = fs.statSync(filePath);
      if (!st.isFile() || st.size > MAX_LIVE_RUN_BYTES) {
        throw new Error('Invalid live_run file size or type');
      }
      const content = fs.readFileSync(filePath, 'utf8');
      const raw = JSON.parse(content);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('Invalid live_run JSON shape');
      }
      const run = normalizeSnapshot(raw, { conversationId, config });
      return {
        liveRun: run,
        notFound: false,
        readError: false,
      };
    } catch (err) {
      if (err?.code === 'ENOENT') {
        return {
          liveRun: buildStandbyRun({ conversationId, config }),
          notFound: true,
          readError: false,
        };
      }
      if (attempt < LIVE_RUN_READ_RETRIES) {
        sleepSync(LIVE_RUN_READ_RETRY_MS);
        continue;
      }
      return {
        liveRun: buildStandbyRun({ conversationId, config }),
        notFound: false,
        readError: true,
      };
    }
  }
}

export function readLiveRunWithMeta({ dataDir, conversationId = 'default', config = null } = {}) {
  const effCfg = resolveEffectiveConfig(dataDir, config);
  try {
    if (!dataDir) {
      return { liveRun: buildStandbyRun({ conversationId, config: effCfg }), notFound: true, readError: false };
    }
    const filePath = liveRunFilePath(dataDir, conversationId);
    const res = readLiveRunRaw(filePath, { conversationId, config: effCfg });
    if (res.notFound || res.readError) {
      return res;
    }
    const now = Date.now();
    if (isStaleRunningSnapshot(res.liveRun, now)) {
      const settled = withLiveRunLock(dataDir, conversationId, () => {
        const locked = readLiveRunRaw(filePath, { conversationId, config: effCfg });
        if (locked.notFound || locked.readError) return locked;
        const lockedNow = Date.now();
        const wasStale = isStaleRunningSnapshot(locked.liveRun, lockedNow);
        const clean = settleStaleSnapshot(locked.liveRun, lockedNow);
        if (wasStale) {
          try {
            writeJsonAtomic(filePath, clean);
          } catch {
            // ignore write-back failure on read
          }
        }
        return { liveRun: clean, notFound: false, readError: false };
      });
      return settled;
    }
    return {
      liveRun: stripForbiddenKeys(res.liveRun),
      notFound: false,
      readError: false,
    };
  } catch {
    return { liveRun: buildStandbyRun({ conversationId, config: effCfg }), notFound: false, readError: true };
  }
}

export function readLiveRun({ dataDir, conversationId = 'default', config = null } = {}) {
  return readLiveRunWithMeta({ dataDir, conversationId, config }).liveRun;
}

export function updateLiveRole({
  dataDir,
  conversationId = 'default',
  config = null,
  role = 'supervisor',
  state = 'running',
  detail = '',
  durationMs = undefined,
  model = undefined,
  providerName = undefined,
  zeroQuota = undefined,
  phaseLabel = undefined,
  taskTitle = undefined,
  mode = undefined,
  supervisor = undefined,
  bumpHudSeq = false,
} = {}) {
  const effCfg = resolveEffectiveConfig(dataDir, config);
  const secretKeys = collectSecretKeys(effCfg);
  try {
    return withLiveRunLock(dataDir, conversationId, () => {
      const now = Date.now();
      const filePath = dataDir ? liveRunFilePath(dataDir, conversationId) : '';
      const readRes = filePath
        ? readLiveRunRaw(filePath, { conversationId, config: effCfg })
        : { liveRun: buildStandbyRun({ conversationId, config: effCfg }), notFound: true, readError: false };
      const run = settleStaleSnapshot(readRes.liveRun, now);
      const prevHudSeq = Number.isFinite(Number(run.hudSeq)) ? Math.max(0, Math.floor(Number(run.hudSeq))) : 0;
      const safeRole = LIVE_RUN_ROLES.includes(role) ? role : 'supervisor';
      const safeState = VALID_ROLE_STATES.has(state) ? state : 'running';

      if (bumpHudSeq === true) {
        run.hudSeq = prevHudSeq + 1;
      } else {
        run.hudSeq = prevHudSeq;
      }

      if (run.status === 'idle' && safeState !== 'done') {
        run.status = 'running';
        if (!run.startedAt) run.startedAt = now;
      }
      if ((bumpHudSeq === true || safeState === 'running') && !run.startedAt) {
        run.startedAt = now;
      }

      if (mode !== undefined && String(mode).trim()) {
        run.mode = sanitizeText(mode, 24, secretKeys) || run.mode;
      }
      if (supervisor !== undefined && String(supervisor).trim()) {
        run.supervisor = sanitizeText(supervisor, 80, secretKeys) || run.supervisor;
      }
      if (taskTitle !== undefined && String(taskTitle).trim()) {
        run.taskTitle = sanitizeText(taskTitle, 80, secretKeys);
      }
      if (phaseLabel !== undefined && String(phaseLabel).trim()) {
        run.phaseLabel = sanitizeText(phaseLabel, 100, secretKeys);
      }

      const cleanDetail = sanitizeText(detail, 140, secretKeys);

      if (safeRole !== 'supervisor') {
        const target = run.roles[safeRole];
        if (model !== undefined && String(model).trim()) {
          target.model = sanitizeDisplayMetadata(model, 96);
        }
        if (providerName !== undefined && String(providerName).trim()) {
          target.providerName = sanitizeDisplayMetadata(providerName, 48);
        }
        if (typeof zeroQuota === 'boolean') {
          target.zeroQuota = zeroQuota;
        }
        if (cleanDetail) {
          target.note = sanitizeText(cleanDetail, 120, secretKeys);
        }

        if (safeState === 'running') {
          settleEarlierStageRolesExcludingPending(run, safeRole, now);
          target.enabled = true;
          if (target.status !== 'running') {
            target.startedAt = now;
            target.finishedAt = 0;
            target.runs = (target.runs || 0) + 1;
          }
          target.status = 'running';
          run.activeRole = safeRole;
          run.status = 'running';
          run.finishedAt = 0;
        } else if (safeState === 'done' || safeState === 'rework' || safeState === 'error') {
          target.enabled = true;
          target.status = safeState;
          target.finishedAt = now;
          if (Number.isFinite(Number(durationMs)) && Number(durationMs) >= 0) {
            target.durationMs = Math.round(Number(durationMs));
          } else if (target.startedAt > 0) {
            target.durationMs = Math.max(0, now - target.startedAt);
          }
          if (!target.runs) target.runs = 1;
          if (safeState === 'rework') {
            run.activeRole = safeRole;
          }
        } else if (safeState === 'idle') {
          target.status = target.enabled ? 'idle' : 'off';
        }
      } else {
        if (safeState === 'running') {
          run.activeRole = 'supervisor';
          run.status = 'running';
          run.finishedAt = 0;
        }
      }

      run.hudSeq = Math.max(prevHudSeq, Number.isFinite(Number(run.hudSeq)) ? Math.max(0, Math.floor(Number(run.hudSeq))) : 0);
      run.updatedAt = now;
      if (cleanDetail || safeRole !== 'supervisor') {
        run.events = [
          ...(Array.isArray(run.events) ? run.events : []),
          {
            ts: now,
            role: safeRole,
            state: safeState,
            detail: cleanDetail || `${safeRole} → ${safeState}`,
          },
        ].slice(-MAX_LIVE_EVENTS);
      }

      return writeLiveRunSafe(dataDir, conversationId, run);
    });
  } catch {
    return buildStandbyRun({ conversationId, config: effCfg });
  }
}

export function finishLiveRun({
  dataDir,
  conversationId = 'default',
  status = 'done',
  detail = '',
  config = null,
} = {}) {
  const effCfg = resolveEffectiveConfig(dataDir, config);
  const secretKeys = collectSecretKeys(effCfg);
  try {
    return withLiveRunLock(dataDir, conversationId, () => {
      const now = Date.now();
      const filePath = dataDir ? liveRunFilePath(dataDir, conversationId) : '';
      const readRes = filePath
        ? readLiveRunRaw(filePath, { conversationId, config: effCfg })
        : { liveRun: buildStandbyRun({ conversationId, config: effCfg }), notFound: true, readError: false };
      const run = settleStaleSnapshot(readRes.liveRun, now);
      const finalStatus = status === 'rework' ? 'rework' : 'done';
      const cleanDetail = sanitizeText(detail, 140, secretKeys);

      run.status = finalStatus;
      run.updatedAt = now;
      run.finishedAt = now;
      if (cleanDetail) {
        run.phaseLabel = sanitizeText(cleanDetail, 100, secretKeys);
      } else if (finalStatus === 'done' && (!run.phaseLabel || run.phaseLabel === '待命中')) {
        run.phaseLabel = '编排已完成';
      }

      if (finalStatus === 'done') {
        run.pendingSubagents = [];
        for (const roleKey of LIVE_RUN_ROLES) {
          const r = run.roles[roleKey];
          if (r && r.status === 'running') {
            r.status = 'done';
            r.finishedAt = now;
            r.durationMs = r.startedAt > 0 ? Math.max(0, now - r.startedAt) : r.durationMs;
          }
        }
        run.activeRole = '';
      }

      if (cleanDetail) {
        run.events = [
          ...(Array.isArray(run.events) ? run.events : []),
          {
            ts: now,
            role: 'supervisor',
            state: finalStatus,
            detail: cleanDetail,
          },
        ].slice(-MAX_LIVE_EVENTS);
      }

      return writeLiveRunSafe(dataDir, conversationId, run);
    });
  } catch {
    return buildStandbyRun({ conversationId, config: effCfg });
  }
}

function trimSubagentRolesMap(mapObj) {
  const entries = Object.entries(mapObj || {});
  if (entries.length <= MAX_SUBAGENT_ROLES) return mapObj || {};
  return Object.fromEntries(entries.slice(-MAX_SUBAGENT_ROLES));
}

function settleEarlierStageRolesExcludingPending(run, nextRole, now) {
  const nextStage = ROLE_STAGE[nextRole] || 0;
  const pendingRoleSet = new Set(
    (Array.isArray(run.pendingSubagents) ? run.pendingSubagents : [])
      .map((p) => p.role)
      .filter((r) => r && r !== 'supervisor'),
  );
  for (const otherKey of LIVE_RUN_ROLES) {
    if (otherKey === nextRole || pendingRoleSet.has(otherKey)) continue;
    const other = run.roles[otherKey];
    const otherStage = ROLE_STAGE[otherKey] || 0;
    if (other && other.status === 'running' && otherStage < nextStage) {
      other.status = 'done';
      other.finishedAt = now;
      other.durationMs = other.startedAt > 0 ? Math.max(0, now - other.startedAt) : other.durationMs;
    }
  }
}

export function registerPendingSubagent({
  dataDir,
  conversationId = 'default',
  config = null,
  role = 'supervisor',
  roleLabel = '',
  toolCallId = '',
  subagentId = '',
  parentTranscriptPath = '',
  detail = '',
} = {}) {
  const effCfg = resolveEffectiveConfig(dataDir, config);
  const secretKeys = collectSecretKeys(effCfg);
  try {
    return withLiveRunLock(dataDir, conversationId, () => {
      const now = Date.now();
      const filePath = dataDir ? liveRunFilePath(dataDir, conversationId) : '';
      const readRes = filePath
        ? readLiveRunRaw(filePath, { conversationId, config: effCfg })
        : { liveRun: buildStandbyRun({ conversationId, config: effCfg }), notFound: true, readError: false };
      const run = settleStaleSnapshot(readRes.liveRun, now);

      const safeParentPath = normalizeTranscriptPath(parentTranscriptPath);
      if (safeParentPath) {
        run.parentTranscriptPath = safeParentPath;
      }
      const effectiveParentPath = run.parentTranscriptPath;

      const safeRole = LIVE_RUN_ROLES.includes(role) ? role : 'supervisor';
      const fallbackLabel = ROLE_DEFAULT_LABELS[safeRole] || '子代理';
      const safeRoleLabel = sanitizeText(roleLabel || fallbackLabel, 48, secretKeys) || fallbackLabel;
      const cleanSubId = sanitizeText(subagentId, 64, secretKeys);
      const cleanToolCallId = sanitizeText(toolCallId, 128, secretKeys);
      const derivedSubPath = (cleanSubId && effectiveParentPath)
        ? deriveSiblingTranscriptPath(effectiveParentPath, cleanSubId)
        : '';

      if (!Array.isArray(run.pendingSubagents)) run.pendingSubagents = [];
      if (!run.subagentRoles || typeof run.subagentRoles !== 'object') run.subagentRoles = {};

      let existingIdx = -1;
      if (cleanSubId) {
        existingIdx = run.pendingSubagents.findIndex((p) => p.subagentId === cleanSubId);
      }
      if (existingIdx === -1 && cleanToolCallId) {
        existingIdx = run.pendingSubagents.findIndex((p) => p.toolCallId === cleanToolCallId);
      }
      if (existingIdx === -1 && !cleanToolCallId) {
        for (let i = run.pendingSubagents.length - 1; i >= 0; i -= 1) {
          if (!run.pendingSubagents[i].subagentId && run.pendingSubagents[i].role === safeRole) {
            existingIdx = i;
            break;
          }
        }
      }

      const prevEntry = existingIdx >= 0 ? run.pendingSubagents[existingIdx] : null;
      const parentMaxStepIndex = (!prevEntry && effectiveParentPath)
        ? inspectParentTranscript(effectiveParentPath, { parentConversationId: conversationId }).maxStepIndex
        : -1;
      const replyAfterStepIndex = prevEntry
        ? (Number.isFinite(Number(prevEntry.replyAfterStepIndex)) ? Math.max(-1, Math.floor(Number(prevEntry.replyAfterStepIndex))) : -1)
        : parentMaxStepIndex;

      const nextEntry = {
        subagentId: cleanSubId || prevEntry?.subagentId || '',
        role: safeRole,
        roleLabel: safeRoleLabel,
        toolCallId: cleanToolCallId || prevEntry?.toolCallId || '',
        startedAt: prevEntry?.startedAt || now,
        transcriptPath: derivedSubPath || prevEntry?.transcriptPath || '',
        lastStepIndex: prevEntry?.lastStepIndex ?? -1,
        replyAfterStepIndex,
        reattachedAt: prevEntry?.reattachedAt ?? 0,
        subReplyAfterStepIndex: prevEntry?.subReplyAfterStepIndex ?? -1,
        lastActivity: prevEntry?.lastActivity || '已启动',
        lastActivityAt: prevEntry?.lastActivityAt || now,
      };

      if (existingIdx >= 0) {
        run.pendingSubagents[existingIdx] = nextEntry;
      } else {
        run.pendingSubagents = [...run.pendingSubagents, nextEntry].slice(-MAX_PENDING_SUBAGENTS);
      }

      if (nextEntry.subagentId) {
        run.subagentRoles[nextEntry.subagentId] = {
          role: safeRole,
          roleLabel: safeRoleLabel,
          transcriptPath: nextEntry.transcriptPath,
        };
        run.subagentRoles = trimSubagentRolesMap(run.subagentRoles);
      }

      if (safeRole !== 'supervisor') {
        settleEarlierStageRolesExcludingPending(run, safeRole, now);
        const target = run.roles[safeRole];
        target.enabled = true;
        if (target.status !== 'running') {
          target.startedAt = now;
          target.finishedAt = 0;
          target.runs = (target.runs || 0) + 1;
        }
        target.status = 'running';
        target.note = sanitizeText(`子代理运行中：${safeRoleLabel}`, 120, secretKeys);
      }

      run.status = 'running';
      run.activeRole = safeRole;
      run.finishedAt = 0;
      if (!run.startedAt) run.startedAt = now;
      run.updatedAt = now;

      const cleanDetail = sanitizeText(detail, 140, secretKeys);
      if (!prevEntry || cleanDetail) {
        run.events = [
          ...(Array.isArray(run.events) ? run.events : []),
          {
            ts: now,
            role: safeRole,
            state: 'running',
            detail: cleanDetail || sanitizeText(`子代理已启动：${safeRoleLabel}`, 140, secretKeys),
          },
        ].slice(-MAX_LIVE_EVENTS);
      }

      return writeLiveRunSafe(dataDir, conversationId, run);
    });
  } catch {
    return buildStandbyRun({ conversationId, config: effCfg });
  }
}

export function reattachPendingSubagent({
  dataDir,
  conversationId = 'default',
  config = null,
  subagentId = '',
  detail = '',
  parentTranscriptPath = '',
} = {}) {
  const effCfg = resolveEffectiveConfig(dataDir, config);
  const secretKeys = collectSecretKeys(effCfg);
  try {
    return withLiveRunLock(dataDir, conversationId, () => {
      const now = Date.now();
      const filePath = dataDir ? liveRunFilePath(dataDir, conversationId) : '';
      const readRes = filePath
        ? readLiveRunRaw(filePath, { conversationId, config: effCfg })
        : { liveRun: buildStandbyRun({ conversationId, config: effCfg }), notFound: true, readError: false };
      const run = settleStaleSnapshot(readRes.liveRun, now);

      const cleanSubId = sanitizeText(subagentId, 64, secretKeys);
      if (!cleanSubId) return stripForbiddenKeys(run);

      const safeParentPath = normalizeTranscriptPath(parentTranscriptPath);
      if (safeParentPath) {
        run.parentTranscriptPath = safeParentPath;
      }

      const known = run.subagentRoles?.[cleanSubId];
      const derivedSubPath = run.parentTranscriptPath
        ? deriveSiblingTranscriptPath(run.parentTranscriptPath, cleanSubId)
        : '';
      const hasSiblingFile = Boolean(derivedSubPath && fs.existsSync(derivedSubPath));
      if (!known && !hasSiblingFile) {
        return stripForbiddenKeys(run);
      }

      const role = known && LIVE_RUN_ROLES.includes(known.role) ? known.role : 'supervisor';
      const fallbackLabel = ROLE_DEFAULT_LABELS[role] || '子代理';
      const roleLabel = sanitizeText(known?.roleLabel || fallbackLabel, 48, secretKeys) || fallbackLabel;
      const transcriptPath = known?.transcriptPath || derivedSubPath || '';
      const activityText = sanitizeText(detail || '继续执行中', 100, secretKeys);

      const parentMaxStepIndex = run.parentTranscriptPath
        ? inspectParentTranscript(run.parentTranscriptPath, { parentConversationId: conversationId }).maxStepIndex
        : -1;
      const subInspect = transcriptPath
        ? inspectSubagentTranscript(transcriptPath, conversationId, secretKeys)
        : null;
      const subReplyAfterStepIndex = subInspect?.exists ? Math.max(-1, subInspect.stepIndex) : -1;

      if (!Array.isArray(run.pendingSubagents)) run.pendingSubagents = [];
      const existingIdx = run.pendingSubagents.findIndex((p) => p.subagentId === cleanSubId);
      const prevEntry = existingIdx >= 0 ? run.pendingSubagents[existingIdx] : null;
      const nextEntry = {
        subagentId: cleanSubId,
        role,
        roleLabel,
        toolCallId: prevEntry?.toolCallId || '',
        startedAt: prevEntry ? (prevEntry.startedAt || now) : now,
        transcriptPath,
        lastStepIndex: prevEntry?.lastStepIndex ?? -1,
        replyAfterStepIndex: parentMaxStepIndex,
        reattachedAt: now,
        subReplyAfterStepIndex,
        lastActivity: activityText,
        lastActivityAt: now,
      };
      if (existingIdx >= 0) {
        run.pendingSubagents[existingIdx] = nextEntry;
      } else {
        run.pendingSubagents = [...run.pendingSubagents, nextEntry].slice(-MAX_PENDING_SUBAGENTS);
      }

      if (!run.subagentRoles || typeof run.subagentRoles !== 'object') run.subagentRoles = {};
      run.subagentRoles[cleanSubId] = { role, roleLabel, transcriptPath };
      run.subagentRoles = trimSubagentRolesMap(run.subagentRoles);

      if (role !== 'supervisor' && run.roles[role]) {
        const target = run.roles[role];
        target.enabled = true;
        if (!prevEntry && target.status !== 'running') {
          target.startedAt = now;
          target.finishedAt = 0;
          target.runs = (target.runs || 0) + 1;
        }
        target.status = 'running';
        target.note = sanitizeText(activityText, 120, secretKeys);
      }

      run.status = 'running';
      run.activeRole = role;
      run.finishedAt = 0;
      if (!run.startedAt) run.startedAt = now;
      run.updatedAt = now;

      return writeLiveRunSafe(dataDir, conversationId, run);
    });
  } catch {
    return buildStandbyRun({ conversationId, config: effCfg });
  }
}

export function clearPendingSubagents({
  dataDir,
  conversationId = 'default',
  config = null,
  subagentIds = [],
  toolCallIds = [],
  killAll = false,
  reason = '已中止',
} = {}) {
  const effCfg = resolveEffectiveConfig(dataDir, config);
  const secretKeys = collectSecretKeys(effCfg);
  try {
    return withLiveRunLock(dataDir, conversationId, () => {
      const now = Date.now();
      const filePath = dataDir ? liveRunFilePath(dataDir, conversationId) : '';
      const readRes = filePath
        ? readLiveRunRaw(filePath, { conversationId, config: effCfg })
        : { liveRun: buildStandbyRun({ conversationId, config: effCfg }), notFound: true, readError: false };
      if (readRes.notFound || readRes.readError) {
        return readRes.liveRun;
      }
      const run = settleStaleSnapshot(readRes.liveRun, now);
      const pendingList = Array.isArray(run.pendingSubagents) ? run.pendingSubagents : [];
      if (pendingList.length === 0) {
        return stripForbiddenKeys(run);
      }

      const subIdSet = new Set((Array.isArray(subagentIds) ? subagentIds : []).map((s) => String(s || '').trim()).filter(Boolean));
      const tcIdSet = new Set((Array.isArray(toolCallIds) ? toolCallIds : []).map((s) => String(s || '').trim()).filter(Boolean));
      const cleanReason = sanitizeText(reason || '已中止', 120, secretKeys);

      const removed = [];
      const kept = [];
      for (const entry of pendingList) {
        const shouldRemove = Boolean(
          killAll ||
          (entry.subagentId && subIdSet.has(entry.subagentId)) ||
          (entry.toolCallId && tcIdSet.has(entry.toolCallId)),
        );
        if (shouldRemove) removed.push(entry);
        else kept.push(entry);
      }

      if (removed.length === 0) {
        return stripForbiddenKeys(run);
      }

      run.pendingSubagents = kept;
      const remainingRoles = new Set(kept.map((p) => p.role));
      for (const entry of removed) {
        if (entry.role !== 'supervisor' && !remainingRoles.has(entry.role) && run.roles[entry.role]) {
          const target = run.roles[entry.role];
          if (target.status === 'running') {
            target.status = 'done';
            target.finishedAt = now;
            target.durationMs = target.startedAt > 0 ? Math.max(0, now - target.startedAt) : target.durationMs;
            if (cleanReason) target.note = cleanReason;
          }
        }
      }

      if (kept.length === 0 && removed.some((e) => e.role === run.activeRole)) {
        run.activeRole = '';
      }
      run.updatedAt = now;

      return writeLiveRunSafe(dataDir, conversationId, run);
    });
  } catch {
    return buildStandbyRun({ conversationId, config: effCfg });
  }
}

function getTranscriptStatSig(paths) {
  const parts = [];
  for (const p of paths) {
    if (!p) continue;
    try {
      const st = fs.statSync(p);
      parts.push(`${p}:${st.size}:${Math.floor(st.mtimeMs)}`);
    } catch {
      parts.push(`${p}:missing`);
    }
  }
  return parts.join('|');
}

function recordSyncCooldown(key, val) {
  if (lastSyncByConv.size >= 200) {
    const oldest = lastSyncByConv.keys().next().value;
    if (oldest !== undefined) lastSyncByConv.delete(oldest);
  }
  lastSyncByConv.set(key, val);
}

function applyTranscriptStateToRun(run, {
  now,
  conversationId,
  secretKeys,
  effectiveParentPath,
  parentInfo,
  subInspectMap,
}) {
  let changed = false;
  let pendingGraceAt = 0;

  if (effectiveParentPath && effectiveParentPath !== run.parentTranscriptPath) {
    run.parentTranscriptPath = effectiveParentPath;
    changed = true;
  }
  const activeParentPath = run.parentTranscriptPath;

  const completedSenders = parentInfo?.completedSenders instanceof Map
    ? parentInfo.completedSenders
    : new Map();

  if (activeParentPath && parentInfo) {
    const knownIds = new Set([
      ...Object.keys(run.subagentRoles || {}),
      ...run.pendingSubagents.map((p) => p.subagentId).filter(Boolean),
    ]);
    const unboundSpawned = parentInfo.spawnedSubagents.filter((s) => !knownIds.has(s.subagentId));

    if (unboundSpawned.length > 0) {
      for (const entry of run.pendingSubagents) {
        if (entry.subagentId) continue;
        const nextSpawn = unboundSpawned.shift();
        if (!nextSpawn) break;
        entry.subagentId = nextSpawn.subagentId;
        entry.transcriptPath = deriveSiblingTranscriptPath(activeParentPath, nextSpawn.subagentId);
        if (!run.subagentRoles || typeof run.subagentRoles !== 'object') run.subagentRoles = {};
        run.subagentRoles[nextSpawn.subagentId] = {
          role: entry.role,
          roleLabel: entry.roleLabel,
          transcriptPath: entry.transcriptPath,
        };
        run.subagentRoles = trimSubagentRolesMap(run.subagentRoles);
        knownIds.add(nextSpawn.subagentId);
        changed = true;
      }
    }
  }

  const completedEntries = [];
  const activeEntries = [];

  for (const entry of run.pendingSubagents) {
    if (!entry.transcriptPath && entry.subagentId && activeParentPath) {
      const derived = deriveSiblingTranscriptPath(activeParentPath, entry.subagentId);
      if (derived) {
        entry.transcriptPath = derived;
        changed = true;
      }
    }

    const replyStep = entry.subagentId ? completedSenders.get(entry.subagentId) : undefined;
    const afterParentStep = Number.isFinite(Number(entry.replyAfterStepIndex)) ? entry.replyAfterStepIndex : -1;
    if (replyStep !== undefined && replyStep > afterParentStep) {
      completedEntries.push({ entry, reason: '已回报' });
      continue;
    }

    const subInfo = entry.transcriptPath ? subInspectMap.get(entry.transcriptPath) : null;
    if (subInfo && subInfo.exists) {
      const minTs = entry.reattachedAt || entry.startedAt || 0;
      const afterSubStep = Number.isFinite(Number(entry.subReplyAfterStepIndex)) ? entry.subReplyAfterStepIndex : -1;
      const reportedViaSubTranscript = Boolean(
        subInfo.sentReportToParent &&
        subInfo.mtimeMs >= minTs &&
        subInfo.sentReportStepIndex > afterSubStep,
      );
      if (reportedViaSubTranscript) {
        completedEntries.push({ entry, reason: '已回报' });
        continue;
      }
      if (subInfo.finishedIdle && subInfo.mtimeMs >= minTs) {
        if (now - subInfo.mtimeMs > SILENT_EXIT_GRACE_MS) {
          completedEntries.push({ entry, reason: '已结束' });
          continue;
        }
        const dueAt = subInfo.mtimeMs + SILENT_EXIT_GRACE_MS + 1;
        if (!pendingGraceAt || dueAt < pendingGraceAt) pendingGraceAt = dueAt;
      }
    }

    activeEntries.push(entry);
  }

  if (completedEntries.length > 0) {
    changed = true;
    const stillPendingRoles = new Set(activeEntries.map((p) => p.role));
    for (const { entry, reason } of completedEntries) {
      const doneMsg = sanitizeText(`${entry.roleLabel} ${reason}`, 120, secretKeys);
      if (entry.role !== 'supervisor' && !stillPendingRoles.has(entry.role) && run.roles[entry.role]) {
        const target = run.roles[entry.role];
        target.enabled = true;
        target.status = 'done';
        target.finishedAt = now;
        target.durationMs = entry.startedAt > 0 ? Math.max(0, now - entry.startedAt) : target.durationMs;
        if (!target.runs) target.runs = 1;
        target.note = doneMsg;
      }
      run.events = [
        ...(Array.isArray(run.events) ? run.events : []),
        { ts: now, role: entry.role, state: 'done', detail: doneMsg },
      ].slice(-MAX_LIVE_EVENTS);
    }
  }

  const finalActiveEntries = [];
  let timedOutCount = 0;
  for (const entry of activeEntries) {
    const subInfo = entry.transcriptPath ? subInspectMap.get(entry.transcriptPath) : null;
    if (subInfo && subInfo.exists) {
      if (subInfo.activityText && (subInfo.activityText !== entry.lastActivity || subInfo.stepIndex > entry.lastStepIndex)) {
        entry.lastStepIndex = subInfo.stepIndex;
        entry.lastActivity = sanitizeText(subInfo.activityText, 100, secretKeys);
        entry.lastActivityAt = now;
        if (entry.role !== 'supervisor' && run.roles[entry.role]) {
          run.roles[entry.role].note = sanitizeText(subInfo.activityText, 120, secretKeys);
        }
        run.phaseLabel = sanitizeText(`${entry.roleLabel} · ${subInfo.activityText}`, 100, secretKeys);
        run.updatedAt = now;
        changed = true;
      } else if (now - (run.updatedAt || 0) >= 2000 && subInfo.mtimeMs > entry.lastActivityAt) {
        entry.lastActivityAt = Math.max(entry.lastActivityAt, subInfo.mtimeMs);
        run.updatedAt = now;
        changed = true;
      }
    }

    const lastRef = Math.max(entry.lastActivityAt || 0, entry.startedAt || 0);
    if (lastRef > 0 && now - lastRef > STALE_RUNNING_MS) {
      changed = true;
      timedOutCount += 1;
      const timeoutMsg = sanitizeText(`${entry.roleLabel} 超时自动收尾`, 120, secretKeys);
      if (entry.role !== 'supervisor' && run.roles[entry.role]) {
        const target = run.roles[entry.role];
        target.status = 'done';
        target.finishedAt = now;
        target.durationMs = entry.startedAt > 0 ? Math.max(0, now - entry.startedAt) : target.durationMs;
        target.note = timeoutMsg;
      }
      run.events = [
        ...(Array.isArray(run.events) ? run.events : []),
        { ts: now, role: entry.role, state: 'done', detail: timeoutMsg },
      ].slice(-MAX_LIVE_EVENTS);
    } else {
      finalActiveEntries.push(entry);
    }
  }

  run.pendingSubagents = finalActiveEntries;
  if (completedEntries.length > 0 || timedOutCount > 0) {
    if (finalActiveEntries.length > 0) {
      const latestActive = finalActiveEntries[finalActiveEntries.length - 1];
      run.activeRole = latestActive.role;
      if (latestActive.lastActivity) {
        run.phaseLabel = sanitizeText(`${latestActive.roleLabel} · ${latestActive.lastActivity}`, 100, secretKeys);
      }
    } else {
      run.activeRole = 'supervisor';
      run.phaseLabel = completedEntries.length > 0 ? '主管整合回报中' : '子代理超时自动收尾';
    }
    run.updatedAt = now;
  }

  return { changed, pendingGraceAt };
}

export function syncLiveRunFromTranscriptsWithMeta({
  dataDir,
  conversationId = 'default',
  config = null,
  parentTranscriptPath = '',
} = {}) {
  const effCfg = resolveEffectiveConfig(dataDir, config);
  const secretKeys = collectSecretKeys(effCfg);
  let lastGoodRun = null;
  try {
    if (!dataDir) {
      return {
        liveRun: buildStandbyRun({ conversationId, config: effCfg }),
        notFound: true,
        readError: false,
        syncError: false,
      };
    }

    const fastRead = readLiveRunWithMeta({ dataDir, conversationId, config: effCfg });
    if (fastRead.notFound || fastRead.readError || !Array.isArray(fastRead.liveRun.pendingSubagents) || fastRead.liveRun.pendingSubagents.length === 0) {
      return {
        liveRun: stripForbiddenKeys(fastRead.liveRun),
        notFound: fastRead.notFound,
        readError: fastRead.readError,
        syncError: false,
      };
    }

    lastGoodRun = fastRead.liveRun;
    const now = Date.now();
    const safeParentPath = normalizeTranscriptPath(parentTranscriptPath);
    const effectiveParentPath = safeParentPath || fastRead.liveRun.parentTranscriptPath;

    const watchedPaths = [
      effectiveParentPath,
      ...fastRead.liveRun.pendingSubagents.map((e) => e.transcriptPath || (e.subagentId && effectiveParentPath ? deriveSiblingTranscriptPath(effectiveParentPath, e.subagentId) : '')),
    ];
    const statSig = getTranscriptStatSig(watchedPaths);
    const syncKey = `${path.resolve(String(dataDir))}::${normalizeRawConvId(conversationId)}`;
    const prevCooldown = lastSyncByConv.get(syncKey);
    const anyTimeoutDue = fastRead.liveRun.pendingSubagents.some((e) => {
      const ref = Math.max(e.lastActivityAt || 0, e.startedAt || 0);
      return ref > 0 && now - ref > STALE_RUNNING_MS;
    });
    const graceElapsed = Boolean(prevCooldown?.pendingGraceAt && now >= prevCooldown.pendingGraceAt);

    if (
      prevCooldown &&
      now - prevCooldown.ts < MIN_SYNC_INTERVAL_MS &&
      prevCooldown.sig === statSig &&
      prevCooldown.parentPath === effectiveParentPath &&
      !anyTimeoutDue &&
      !graceElapsed
    ) {
      return {
        liveRun: stripForbiddenKeys(fastRead.liveRun),
        notFound: false,
        readError: false,
        syncError: false,
      };
    }

    // Perform ALL transcript tail reads OUTSIDE withLiveRunLock
    const parentInfo = effectiveParentPath
      ? inspectParentTranscript(effectiveParentPath, { parentConversationId: conversationId })
      : null;

    const subInspectMap = new Map();
    const prospectiveSubPaths = new Set();
    for (const e of fastRead.liveRun.pendingSubagents) {
      if (e.transcriptPath) prospectiveSubPaths.add(e.transcriptPath);
      else if (e.subagentId && effectiveParentPath) {
        const d = deriveSiblingTranscriptPath(effectiveParentPath, e.subagentId);
        if (d) prospectiveSubPaths.add(d);
      }
    }
    if (effectiveParentPath && parentInfo) {
      const known = new Set([
        ...Object.keys(fastRead.liveRun.subagentRoles || {}),
        ...fastRead.liveRun.pendingSubagents.map((p) => p.subagentId).filter(Boolean),
      ]);
      for (const s of parentInfo.spawnedSubagents) {
        if (!known.has(s.subagentId)) {
          const d = deriveSiblingTranscriptPath(effectiveParentPath, s.subagentId);
          if (d) prospectiveSubPaths.add(d);
        }
      }
    }
    for (const subPath of prospectiveSubPaths) {
      subInspectMap.set(subPath, inspectSubagentTranscript(subPath, conversationId, secretKeys));
    }

    const dryClone = JSON.parse(JSON.stringify(fastRead.liveRun));
    const dryRes = applyTranscriptStateToRun(dryClone, {
      now,
      conversationId,
      secretKeys,
      effectiveParentPath: safeParentPath,
      parentInfo,
      subInspectMap,
    });

    recordSyncCooldown(syncKey, {
      ts: now,
      sig: statSig,
      parentPath: effectiveParentPath,
      pendingGraceAt: dryRes.pendingGraceAt,
    });

    if (!dryRes.changed) {
      return {
        liveRun: stripForbiddenKeys(fastRead.liveRun),
        notFound: false,
        readError: false,
        syncError: false,
      };
    }

    const filePath = liveRunFilePath(dataDir, conversationId);
    return withLiveRunLock(dataDir, conversationId, () => {
      const locked = readLiveRunRaw(filePath, { conversationId, config: effCfg });
      if (locked.notFound || locked.readError) {
        return {
          liveRun: stripForbiddenKeys(lastGoodRun),
          notFound: locked.notFound,
          readError: locked.readError,
          syncError: Boolean(locked.readError),
        };
      }
      const run = settleStaleSnapshot(locked.liveRun, Date.now());
      if (!Array.isArray(run.pendingSubagents) || run.pendingSubagents.length === 0) {
        return {
          liveRun: stripForbiddenKeys(run),
          notFound: false,
          readError: false,
          syncError: false,
        };
      }

      const lockedRes = applyTranscriptStateToRun(run, {
        now: Date.now(),
        conversationId,
        secretKeys,
        effectiveParentPath: safeParentPath,
        parentInfo,
        subInspectMap,
      });

      if (!lockedRes.changed) {
        return {
          liveRun: stripForbiddenKeys(run),
          notFound: false,
          readError: false,
          syncError: false,
        };
      }
      const written = writeLiveRunSafe(dataDir, conversationId, run);
      return {
        liveRun: written,
        notFound: false,
        readError: false,
        syncError: false,
      };
    });
  } catch {
    if (lastGoodRun) {
      return {
        liveRun: stripForbiddenKeys(lastGoodRun),
        notFound: false,
        readError: false,
        syncError: true,
      };
    }
    return {
      liveRun: buildStandbyRun({ conversationId, config: effCfg }),
      notFound: false,
      readError: true,
      syncError: true,
    };
  }
}

export function syncLiveRunFromTranscripts(opts = {}) {
  return syncLiveRunFromTranscriptsWithMeta(opts).liveRun;
}
