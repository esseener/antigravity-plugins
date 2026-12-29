import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  buildSanitizedEnv,
  GIT_SAFE_ARGS,
  redactSensitiveText,
  writeJsonAtomic,
} from './config.mjs';
import { assertSafeWorkspaceCwd, isSameOrInsidePath } from './external_agent.mjs';

export const MAX_CHECKPOINTS = 8;
export const CHECKPOINT_REF_PREFIX = 'refs/orzic-checkpoints/';
export const CHECKPOINT_ID_RE = /^cp-[a-zA-Z0-9_-]{4,40}$/;
const GIT_SHA_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;

const NON_GIT_REASON = '当前目录不是 Git 仓库，未创建任何副本或备份文件';
const UNBORN_HEAD_REASON = '仓库尚未初始化首个提交，暂无法创建 Git 存档点';

function runGit(cwd, args) {
  return execFileSync('git', [...GIT_SAFE_ARGS, ...args], {
    cwd,
    env: buildSanitizedEnv(),
    encoding: 'utf8',
    timeout: 8000,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function assertValidGitSha(sha, desc = 'commit SHA') {
  const s = String(sha ?? '').trim();
  if (!GIT_SHA_RE.test(s)) {
    throw new Error(`无效的 Git ${desc}`);
  }
  return s;
}

function sanitizeLabel(label) {
  const redacted = redactSensitiveText(String(label ?? ''));
  const cleaned = redacted
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned || '手动存档点';
}

function sanitizeShortIdPreview(rawId) {
  return redactSensitiveText(String(rawId ?? ''))
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
}

function makeCheckpointId(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const y = now.getFullYear();
  const m = pad(now.getMonth() + 1);
  const d = pad(now.getDate());
  const hh = pad(now.getHours());
  const mm = pad(now.getMinutes());
  const ss = pad(now.getSeconds());
  const rnd = crypto.randomBytes(2).toString('hex');
  return `cp-${y}${m}${d}-${hh}${mm}${ss}-${rnd}`;
}

function toCanonicalRealPath(p) {
  return typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(p) : fs.realpathSync(p);
}

function resolveGitRepo(cwd, dataDir = '') {
  const safeCwd = assertSafeWorkspaceCwd(cwd, dataDir);
  const realCwd = toCanonicalRealPath(safeCwd);
  let topLevel = '';
  try {
    const inside = runGit(realCwd, ['rev-parse', '--is-inside-work-tree']).trim();
    if (inside !== 'true') {
      return { isGit: false, realRepoRoot: '', realCwd };
    }
    topLevel = runGit(realCwd, ['rev-parse', '--show-toplevel']).trim();
  } catch {
    return { isGit: false, realRepoRoot: '', realCwd };
  }
  if (!topLevel) {
    return { isGit: false, realRepoRoot: '', realCwd };
  }
  const safeRepoRoot = assertSafeWorkspaceCwd(topLevel, dataDir);
  const realRepoRoot = toCanonicalRealPath(safeRepoRoot);
  if (!isSameOrInsidePath(realRepoRoot, realCwd)) {
    throw new Error('安全策略拒绝工作区位于 Git 仓库根目录之外（疑为异常 core.worktree 配置）');
  }
  return { isGit: true, realRepoRoot, realCwd };
}

function getRepoIndexPath(dataDir, realRepoRoot) {
  if (!dataDir || !String(dataDir).trim()) return '';
  const normKey = process.platform === 'win32' ? realRepoRoot.toLowerCase() : realRepoRoot;
  const repoHash = crypto.createHash('sha256').update(normKey).digest('hex').slice(0, 16);
  return path.join(path.resolve(dataDir), 'checkpoints', `${repoHash}.json`);
}

function readIndex(indexPath) {
  if (!indexPath) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    return Array.isArray(parsed?.checkpoints) ? parsed.checkpoints : [];
  } catch {
    return [];
  }
}

function writeIndex(indexPath, realRepoRoot, checkpoints) {
  if (!indexPath) return;
  writeJsonAtomic(indexPath, {
    repoRoot: realRepoRoot,
    updatedAt: new Date().toISOString(),
    checkpoints,
  });
}

function listLiveGitRefs(realRepoRoot) {
  let raw = '';
  try {
    raw = runGit(realRepoRoot, [
      'for-each-ref',
      '--sort=-creatordate',
      '--format=%(refname)\t%(objectname)\t%(creatordate:iso-strict)',
      CHECKPOINT_REF_PREFIX,
    ]);
  } catch {
    return [];
  }
  const out = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [ref, sha, createdAt] = line.split('\t');
    if (!ref || !ref.startsWith(CHECKPOINT_REF_PREFIX) || !sha) continue;
    const id = ref.slice(CHECKPOINT_REF_PREFIX.length);
    const cleanSha = sha.trim();
    if (!CHECKPOINT_ID_RE.test(id) || !GIT_SHA_RE.test(cleanSha)) continue;
    out.push({ id, ref, sha: cleanSha, createdAt: (createdAt || '').trim() });
  }
  return out;
}

function reconcileCheckpoints(realRepoRoot, indexPath) {
  const liveRefs = listLiveGitRefs(realRepoRoot);
  const liveMap = new Map(liveRefs.map((r) => [r.id, r]));
  const stored = readIndex(indexPath);

  const merged = [];
  const seen = new Set();
  for (const item of stored) {
    const id = String(item?.id || '');
    const live = liveMap.get(id);
    if (!live || seen.has(id)) continue;
    seen.add(id);
    merged.push({
      id,
      ref: live.ref,
      sha: live.sha,
      label: sanitizeLabel(item?.label),
      createdAt: String(item?.createdAt || live.createdAt || new Date().toISOString()),
      kind: item?.kind === 'stash' ? 'stash' : 'head',
    });
  }
  for (const live of liveRefs) {
    if (seen.has(live.id)) continue;
    seen.add(live.id);
    merged.push({
      id: live.id,
      ref: live.ref,
      sha: live.sha,
      label: 'Git 存档点',
      createdAt: live.createdAt || new Date().toISOString(),
      kind: 'head',
    });
  }
  return merged;
}

function deleteRefQuiet(realRepoRoot, ref) {
  try {
    runGit(realRepoRoot, ['update-ref', '-d', ref]);
  } catch {
    // ignore missing or already deleted ref
  }
}

function parseLineList(raw) {
  return String(raw ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function createCheckpoint({ cwd, dataDir = '', label = '', preserveId = '' } = {}) {
  const { isGit, realRepoRoot } = resolveGitRepo(cwd, dataDir);
  if (!isGit) {
    return { ok: false, skipped: true, reason: NON_GIT_REASON };
  }

  let headSha = '';
  try {
    headSha = assertValidGitSha(runGit(realRepoRoot, ['rev-parse', '--verify', 'HEAD']), 'HEAD SHA');
  } catch {
    headSha = '';
  }
  if (!headSha) {
    return { ok: false, skipped: true, reason: UNBORN_HEAD_REASON };
  }

  const cleanLabel = sanitizeLabel(label);
  const rawStash = runGit(realRepoRoot, ['stash', 'create', `orzic-checkpoint: ${cleanLabel}`]).trim();
  const kind = rawStash ? 'stash' : 'head';
  const sha = rawStash ? assertValidGitSha(rawStash, 'stash SHA') : headSha;

  const id = makeCheckpointId();
  const ref = `${CHECKPOINT_REF_PREFIX}${id}`;
  runGit(realRepoRoot, ['update-ref', ref, sha]);

  const indexPath = getRepoIndexPath(dataDir, realRepoRoot);
  const existing = reconcileCheckpoints(realRepoRoot, indexPath).filter((item) => item.id !== id);
  const entry = {
    id,
    ref,
    sha,
    label: cleanLabel,
    createdAt: new Date().toISOString(),
    kind,
  };
  const combined = [entry, ...existing];
  const kept = combined.slice(0, MAX_CHECKPOINTS);
  let dropped = combined.slice(MAX_CHECKPOINTS);

  if (preserveId) {
    const droppedIdx = dropped.findIndex((item) => item.id === preserveId);
    if (droppedIdx !== -1 && kept.length > 0) {
      const targetEntry = dropped[droppedIdx];
      const victim = kept.pop();
      kept.push(targetEntry);
      dropped = [...dropped.slice(0, droppedIdx), ...dropped.slice(droppedIdx + 1)];
      if (victim) dropped.unshift(victim);
    }
  }

  for (const old of dropped) {
    deleteRefQuiet(realRepoRoot, old.ref);
  }
  writeIndex(indexPath, realRepoRoot, kept);

  return {
    ok: true,
    id,
    sha: sha.slice(0, 8),
    kind,
    label: cleanLabel,
    total: kept.length,
  };
}

export function listCheckpoints({ cwd, dataDir = '' } = {}) {
  const { isGit, realRepoRoot } = resolveGitRepo(cwd, dataDir);
  if (!isGit) {
    return { ok: false, skipped: true, reason: NON_GIT_REASON, checkpoints: [] };
  }
  const indexPath = getRepoIndexPath(dataDir, realRepoRoot);
  const items = reconcileCheckpoints(realRepoRoot, indexPath).slice(0, MAX_CHECKPOINTS);
  return {
    ok: true,
    checkpoints: items.map((item) => ({
      id: item.id,
      shortSha: item.sha.slice(0, 8),
      label: item.label,
      createdAt: item.createdAt,
      kind: item.kind,
    })),
  };
}

export function restoreCheckpoint({ cwd, dataDir = '', checkpointId } = {}) {
  const cleanId = String(checkpointId ?? '').trim();
  if (!CHECKPOINT_ID_RE.test(cleanId)) {
    const preview = sanitizeShortIdPreview(cleanId);
    throw new Error(`非法的存档点 ID：${preview || '(空)'}`);
  }

  const { isGit, realRepoRoot, realCwd } = resolveGitRepo(cwd, dataDir);
  if (!isGit) {
    return { ok: false, skipped: true, reason: NON_GIT_REASON };
  }

  const ref = `${CHECKPOINT_REF_PREFIX}${cleanId}`;
  let targetSha = '';
  try {
    runGit(realRepoRoot, ['rev-parse', '--verify', ref]);
    targetSha = assertValidGitSha(runGit(realRepoRoot, ['rev-parse', '--verify', `${ref}^{commit}`]), '存档点 SHA');
  } catch {
    throw new Error(`存档点不存在或已失效：${cleanId}`);
  }

  const rawRel = path.relative(realRepoRoot, realCwd).replace(/\\/g, '/');
  const scopeRel = rawRel && rawRel !== '.' ? rawRel : '.';

  const untrackedFiles = parseLineList(
    runGit(realRepoRoot, ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '--', scopeRel]),
  );
  if (untrackedFiles.length > 0) {
    const targetTreeFiles = new Set(
      parseLineList(
        runGit(realRepoRoot, ['-c', 'core.quotepath=false', 'ls-tree', '-r', '--name-only', targetSha, '--', scopeRel]),
      ),
    );
    const conflicts = untrackedFiles.filter((f) => targetTreeFiles.has(f));
    if (conflicts.length > 0) {
      throw new Error(`拒绝恢复：以下未跟踪文件与存档点存在同名冲突，请先手动备份或移走：${conflicts.slice(0, 5).join(', ')}`);
    }
  }

  const safety = createCheckpoint({
    cwd: realCwd,
    dataDir,
    label: '恢复前自动保护点',
    preserveId: cleanId,
  });
  if (!safety?.ok) {
    throw new Error('恢复前保护点创建失败，已中止恢复');
  }

  runGit(realRepoRoot, ['restore', `--source=${targetSha}`, '--worktree', '--', scopeRel]);

  return {
    ok: true,
    restoredId: cleanId,
    safetyCheckpointId: safety.id,
    shortSha: targetSha.slice(0, 8),
    scope: scopeRel,
    note: '仅还原该目录范围的已跟踪工作区文件，未改动暂存区与未跟踪文件',
  };
}

export function pruneCheckpoints({ cwd, dataDir = '', keep = 0 } = {}) {
  const { isGit, realRepoRoot } = resolveGitRepo(cwd, dataDir);
  if (!isGit) {
    return { ok: false, skipped: true, reason: NON_GIT_REASON, removed: 0, remaining: 0 };
  }

  const keepNum = Number(keep);
  if (!Number.isInteger(keepNum) || keepNum < 0 || keepNum > MAX_CHECKPOINTS) {
    throw new Error(`参数 keep 必须是 0 到 ${MAX_CHECKPOINTS} 之间的整数`);
  }

  const indexPath = getRepoIndexPath(dataDir, realRepoRoot);
  const all = reconcileCheckpoints(realRepoRoot, indexPath);
  const kept = all.slice(0, keepNum);
  const toDelete = all.slice(keepNum);

  for (const item of toDelete) {
    deleteRefQuiet(realRepoRoot, item.ref);
  }
  writeIndex(indexPath, realRepoRoot, kept);

  return {
    ok: true,
    removed: toDelete.length,
    remaining: kept.length,
  };
}
