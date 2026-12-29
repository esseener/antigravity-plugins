import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  buildSanitizedEnv,
  getProviderById,
  GIT_SAFE_ARGS,
  isLocalBaseUrl,
  loadSessions,
  resolveProviderApiKey,
  saveSessions,
} from './config.mjs';
import { callChatCompletion, extractJsonObject, redactSensitiveText } from './external_llm.mjs';

const MAX_DIFF_BYTES = 28000;
const MAX_UNTRACKED_FILES = 6;
const MAX_UNTRACKED_FILE_BYTES = 4096;

function runGit(cwd, args, timeoutMs = 5000) {
  return execFileSync('git', [...GIT_SAFE_ARGS, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
    env: buildSanitizedEnv(),
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

function isInsideDirReal(realRoot, candidate) {
  const rel = path.relative(realRoot, candidate);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`));
}

export function collectGitChanges(cwd) {
  if (!cwd || !fs.existsSync(cwd)) {
    return { isGit: false, hasChanges: false, diffHash: '', headSha: '', summary: '', diffText: '' };
  }
  let realCwd;
  try {
    realCwd = fs.realpathSync(cwd);
    const inside = runGit(realCwd, ['rev-parse', '--is-inside-work-tree']).trim();
    if (inside !== 'true') {
      return { isGit: false, hasChanges: false, diffHash: '', headSha: '', summary: '', diffText: '' };
    }
  } catch {
    return { isGit: false, hasChanges: false, diffHash: '', headSha: '', summary: '', diffText: '' };
  }

  let headSha = '';
  try {
    headSha = runGit(realCwd, ['rev-parse', 'HEAD']).trim();
  } catch {
    headSha = '';
  }

  let status = '';
  let stat = '';
  let diff = '';
  let untracked = [];
  try {
    status = runGit(realCwd, ['status', '--porcelain']).trim();
    if (!status) {
      return { isGit: true, hasChanges: false, diffHash: '', headSha, summary: '', diffText: '' };
    }
    stat = runGit(realCwd, ['diff', '--no-ext-diff', '--no-textconv', '--stat', 'HEAD']).trim();
    diff = runGit(realCwd, ['diff', '--no-ext-diff', '--no-textconv', 'HEAD', '--no-color']);
  } catch {
    try {
      stat = runGit(realCwd, ['diff', '--no-ext-diff', '--no-textconv', '--stat']).trim();
      diff = runGit(realCwd, ['diff', '--no-ext-diff', '--no-textconv', '--no-color']);
    } catch {
      diff = '';
    }
  }

  try {
    const rawList = runGit(realCwd, ['ls-files', '--others', '--exclude-standard']).trim();
    untracked = rawList ? rawList.split(/\r?\n/).filter(Boolean) : [];
  } catch {
    untracked = [];
  }

  const untrackedSnippets = [];
  for (const rel of untracked.slice(0, MAX_UNTRACKED_FILES)) {
    const full = path.resolve(realCwd, rel);
    if (!isInsideDirReal(realCwd, full)) continue;
    try {
      const lst = fs.lstatSync(full);
      if (lst.isSymbolicLink() || !lst.isFile() || lst.size > MAX_UNTRACKED_FILE_BYTES * 4) continue;
      const realFull = fs.realpathSync(full);
      if (!isInsideDirReal(realCwd, realFull)) continue;
      const buf = fs.readFileSync(realFull);
      if (buf.includes(0)) continue;
      const text = buf.toString('utf8').slice(0, MAX_UNTRACKED_FILE_BYTES);
      untrackedSnippets.push(`--- NEW FILE: ${rel} ---\n${text}`);
    } catch {
      // ignore unreadable file
    }
  }

  const combinedRaw = [
    status ? `STATUS:\n${status}` : '',
    stat ? `DIFF STAT:\n${stat}` : '',
    diff ? `DIFF:\n${diff}` : '',
    untrackedSnippets.length > 0 ? `UNTRACKED:\n${untrackedSnippets.join('\n\n')}` : '',
  ].filter(Boolean).join('\n\n');

  const diffHash = crypto.createHash('sha1').update(combinedRaw).digest('hex');
  const redacted = redactSensitiveText(combinedRaw);
  const diffText = redacted.length > MAX_DIFF_BYTES
    ? `${redacted.slice(0, MAX_DIFF_BYTES)}\n\n[...diff truncated for review budget...]`
    : redacted;

  return {
    isGit: true,
    hasChanges: true,
    diffHash,
    headSha,
    summary: stat || status,
    diffText,
  };
}

export function markDiffReviewed(dataDir, conversationId, diffHash, kind = 'review', headSha = '') {
  if (!conversationId || !diffHash) return;
  const sessions = loadSessions(dataDir);
  const sess = sessions[conversationId] || {};
  if (kind === 'audit') {
    sess.lastAuditedDiffHash = diffHash;
  } else {
    sess.lastReviewedDiffHash = diffHash;
    sess.lastReviewVerdict = 'PASS';
    if (headSha) sess.lastReviewedHead = headSha;
    sess.reworkRounds = 0;
  }
  sess.updatedAt = Date.now();
  sessions[conversationId] = sess;
  saveSessions(dataDir, sessions);
}

export function shouldTriggerRework(reviewResult, minSeverity = 'P1') {
  if (!reviewResult || reviewResult.verdict !== 'REWORK') return false;
  const findings = Array.isArray(reviewResult.findings) ? reviewResult.findings : [];
  if (minSeverity === 'P0') {
    return findings.some((f) => String(f?.severity || '').toUpperCase() === 'P0');
  }
  return findings.some((f) => {
    const sev = String(f?.severity || '').toUpperCase();
    return sev === 'P0' || sev === 'P1';
  });
}

export function shouldTriggerAuditRework(auditResult, minSeverity = 'high') {
  if (!auditResult || auditResult.verdict !== 'REWORK') return false;
  const findings = Array.isArray(auditResult.findings) ? auditResult.findings : [];
  if (minSeverity === 'critical') {
    return findings.some((f) => String(f?.severity || '').toLowerCase() === 'critical');
  }
  return findings.some((f) => {
    const sev = String(f?.severity || '').toLowerCase();
    return sev === 'critical' || sev === 'high';
  });
}

export async function reviewWithExternal({ prompt, changes, config }) {
  const reviewCfg = config?.roles?.reviewer;
  if (!reviewCfg || reviewCfg.enabled === false || reviewCfg.backend !== 'external') {
    return { skipped: true, reason: 'reviewer backend is not external' };
  }
  const provider = getProviderById(config, reviewCfg.providerId);
  if (!provider || !provider.baseUrl) {
    return { skipped: true, reason: '未找到验收服务商配置' };
  }
  const apiKey = resolveProviderApiKey(provider);
  if (!apiKey && !isLocalBaseUrl(provider.baseUrl)) {
    return {
      skipped: true,
      reason: provider.apiKeyEnv ? `未配置 ${provider.name} API Key（${provider.apiKeyEnv}）` : `未配置 ${provider.name} API Key`,
    };
  }

  const sysPrompt = [
    '你是严格但务实的独立代码验收员。你只看到用户需求与工作区 git diff（已脱敏），看不到聊天过程。',
    '只针对真实、明确、会导致bug/数据丢失/安全问题/跨边界断链/违背需求的缺陷判 REWORK。风格建议只标 nit。',
    '必须只输出一个 JSON 对象：',
    '{"verdict":"PASS|REWORK","summary":"一句话中文结论","findings":[{"severity":"P0|P1|P2|nit","file":"相对路径","message":"具体问题与修法"}]}',
  ].join('\n');

  const userMsg = [
    `用户原始需求：${String(prompt ?? '').slice(0, 1500)}`,
    '以下是当前工作区改动：',
    changes.diffText,
  ].join('\n\n');

  const extEffort = reviewCfg.reasoningEffort || reviewCfg.effort || 'off';
  const resp = await callChatCompletion({
    provider,
    apiKey,
    model: reviewCfg.model || provider.defaultModel,
    effort: extEffort,
    timeoutMs: reviewCfg.timeoutMs || 25000,
    jsonMode: true,
    maxTokens: 750,
    messages: [
      { role: 'system', content: sysPrompt },
      { role: 'user', content: userMsg },
    ],
  });

  const parsed = extractJsonObject(resp.content);
  const verdict = String(parsed?.verdict || '').toUpperCase() === 'REWORK' ? 'REWORK' : 'PASS';
  const findings = Array.isArray(parsed?.findings)
    ? parsed.findings.map((f) => {
        const s = String(f?.severity || 'nit').toUpperCase();
        const sev = s === 'P0' ? 'P0' : s === 'P1' ? 'P1' : s === 'P2' ? 'P2' : 'nit';
        return {
          severity: sev,
          file: String(f?.file || '').trim(),
          message: String(f?.message || '').trim(),
        };
      }).filter((f) => f.message)
    : [];
  const summary = String(parsed?.summary || '').trim() || (verdict === 'PASS' ? '未发现严重问题' : '发现需返工的问题');

  return {
    skipped: false,
    verdict,
    summary,
    findings,
    model: resp.model,
    provider: provider.name,
    effort: extEffort,
    triggerRework: shouldTriggerRework({ verdict, findings }, reviewCfg.minSeverity || 'P1'),
  };
}

export async function auditWithExternal({ prompt, changes, config, scopeHint = '' }) {
  const secCfg = config?.roles?.security;
  if (!secCfg || secCfg.enabled === false || secCfg.backend !== 'external') {
    return { skipped: true, reason: 'security backend is not external' };
  }
  const provider = getProviderById(config, secCfg.providerId);
  if (!provider || !provider.baseUrl) {
    return { skipped: true, reason: '未找到安全审计服务商配置' };
  }
  const apiKey = resolveProviderApiKey(provider);
  if (!apiKey && !isLocalBaseUrl(provider.baseUrl)) {
    return {
      skipped: true,
      reason: provider.apiKeyEnv ? `未配置 ${provider.name} API Key（${provider.apiKeyEnv}）` : `未配置 ${provider.name} API Key`,
    };
  }

  const sysPrompt = [
    '你是严格、基于证据的独立安全审计员。只审计提供的 git diff（已脱敏）中的真实风险：注入、权限绕过、认证缺陷、密钥泄漏、路径穿越、不安全反序列化、竞态与数据丢失。',
    '拒绝无依据的猜测。必须只输出一个 JSON 对象：',
    '{"verdict":"PASS|REWORK","summary":"一句话中文审计结论","findings":[{"severity":"critical|high|medium|low","file":"相对路径","cwe":"可选如CWE-79","message":"根因与影响","remediation":"修复建议"}]}',
  ].join('\n');

  const userMsg = [
    `原始需求：${String(prompt ?? '').slice(0, 1200)}`,
    scopeHint ? `重点审计范围：${String(scopeHint).slice(0, 400)}` : '',
    '以下是待审计改动：',
    changes.diffText,
  ].filter(Boolean).join('\n\n');

  const extEffort = secCfg.reasoningEffort || secCfg.effort || 'off';
  const resp = await callChatCompletion({
    provider,
    apiKey,
    model: secCfg.model || provider.defaultModel,
    effort: extEffort,
    timeoutMs: secCfg.timeoutMs || 25000,
    jsonMode: true,
    maxTokens: 800,
    messages: [
      { role: 'system', content: sysPrompt },
      { role: 'user', content: userMsg },
    ],
  });

  const parsed = extractJsonObject(resp.content);
  const verdict = String(parsed?.verdict || '').toUpperCase() === 'REWORK' ? 'REWORK' : 'PASS';
  const findings = Array.isArray(parsed?.findings)
    ? parsed.findings.map((f) => {
        const s = String(f?.severity || 'low').toLowerCase();
        const sev = ['critical', 'high', 'medium', 'low'].includes(s) ? s : 'low';
        return {
          severity: sev,
          file: String(f?.file || '').trim(),
          cwe: String(f?.cwe || '').trim(),
          message: String(f?.message || '').trim(),
          remediation: String(f?.remediation || '').trim(),
        };
      }).filter((f) => f.message)
    : [];
  const summary = String(parsed?.summary || '').trim() || (verdict === 'PASS' ? '未发现实证安全漏洞' : '发现安全风险');

  return {
    skipped: false,
    verdict,
    summary,
    findings,
    model: resp.model,
    provider: provider.name,
    effort: extEffort,
    triggerRework: shouldTriggerAuditRework({ verdict, findings }, secCfg.minSeverity || 'high'),
  };
}
