import fs from 'node:fs';
import {
  appendLog,
  loadConfig,
  loadSessions,
  resolveDataDir,
  saveSessions,
} from './lib/config.mjs';
import {
  getAntigravityCatalog,
  resolveReviewSubagentModelString,
  resolveSubagentModelString,
} from './lib/catalog.mjs';
import {
  finishLiveRun,
  liveRunFilePath,
  syncLiveRunFromTranscriptsWithMeta,
  updateLiveRole,
} from './lib/live_run.mjs';
import { collectGitChanges, reviewWithExternal } from './lib/review_engine.mjs';
import { detectNativeMode, isProjectExcluded } from './lib/router_engine.mjs';

function readStdin() {
  return new Promise((resolve) => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      raw += chunk;
    });
    process.stdin.on('end', () => resolve(raw));
    process.stdin.on('error', () => resolve(raw));
  });
}

function shouldSkipPrompt(text) {
  const s = String(text ?? '').trim();
  if (s.startsWith('[ORZIC_ROLE:')) return true;
  if (/^\/orzic-router(?:\s|$)/i.test(s)) return true;
  return false;
}

async function main() {
  const raw = await readStdin();
  if (!raw.trim()) {
    process.stdout.write('{}');
    return;
  }
  const event = JSON.parse(raw);

  if (event?.terminationReason && event.terminationReason !== 'NO_TOOL_CALL') {
    process.stdout.write('{}');
    return;
  }
  if (shouldSkipPrompt(event?.lastUserInput)) {
    process.stdout.write('{}');
    return;
  }

  const cwd = String(event?.cwd ?? '').trim();
  const dataDir = resolveDataDir();
  const config = loadConfig(dataDir);
  const exclusion = isProjectExcluded({
    cwd,
    workspacePaths: Array.isArray(event?.workspacePaths) ? event.workspacePaths : [],
    orchestration: config?.orchestration,
  });
  if (exclusion.excluded) {
    process.stdout.write('{}');
    return;
  }

  const conversationId = String(event?.conversationId || 'default');
  if (fs.existsSync(liveRunFilePath(dataDir, conversationId))) {
    try {
      const syncRes = syncLiveRunFromTranscriptsWithMeta({
        dataDir,
        conversationId,
        config,
        parentTranscriptPath: String(event?.transcriptPath ?? ''),
      });
      const syncedRun = syncRes.liveRun;
      if (
        (syncRes.syncError && syncedRun?.pendingSubagents?.length > 0) ||
        (syncedRun && Array.isArray(syncedRun.pendingSubagents) && syncedRun.pendingSubagents.length > 0)
      ) {
        process.stdout.write('{}');
        return;
      }
    } catch {
      // ignore transcript sync errors
    }
  }

  const finishIfLive = (detail = '本轮编排完成') => {
    try {
      if (fs.existsSync(liveRunFilePath(dataDir, conversationId))) {
        finishLiveRun({ dataDir, conversationId, config, status: 'done', detail });
      }
    } catch {
      // ignore live_run failure
    }
  };

  if (!cwd) {
    finishIfLive('本轮对话完成');
    process.stdout.write('{}');
    return;
  }

  if (!config?.orchestration?.enabled || !config?.orchestration?.autoReviewOnStop) {
    finishIfLive('本轮编排完成');
    process.stdout.write('{}');
    return;
  }
  const revCfg = config?.roles?.reviewer;
  if (!revCfg || revCfg.enabled === false || revCfg.backend === 'off') {
    finishIfLive('本轮编排完成');
    process.stdout.write('{}');
    return;
  }

  const sessions = loadSessions(dataDir);
  const sess = sessions[conversationId] || {};

  const nativeMode = detectNativeMode({
    prompt: event?.lastUserInput,
    modelName: event?.modelName,
    session: sess,
    config,
  });
  if (
    config.orchestration.nativeModeCoop !== false &&
    (nativeMode === 'orchestrator' || nativeMode === 'swarm')
  ) {
    finishIfLive(nativeMode === 'swarm' ? 'Swarm 协同完成' : '官方编排完成');
    process.stdout.write('{}');
    return;
  }

  const changes = collectGitChanges(cwd);
  if (!changes.isGit || !changes.hasChanges) {
    finishIfLive('本轮编排完成');
    process.stdout.write('{}');
    return;
  }

  if (revCfg.backend === 'subagent' && event?.continuationActive) {
    if (sess.lastReviewVerdict === 'DISPATCHED' || !sess.lastReviewVerdict) {
      sess.lastReviewVerdict = 'PASS';
      sess.reworkRounds = 0;
    }
    sess.lastReviewedDiffHash = changes.diffHash;
    sess.lastReviewedHead = changes.headSha;
    sess.updatedAt = Date.now();
    sessions[conversationId] = sess;
    saveSessions(dataDir, sessions);
    updateLiveRole({
      dataDir,
      conversationId,
      config,
      role: 'reviewer',
      state: 'done',
      detail: '子代理验收完成',
    });
    finishLiveRun({
      dataDir,
      conversationId,
      config,
      status: 'done',
      detail: '验收通过，编排完成',
    });
    process.stdout.write('{}');
    return;
  }

  const headAdvanced =
    config.orchestration.nativeModeCoop !== false &&
    nativeMode === 'goal' &&
    Boolean(changes.headSha) &&
    Boolean(sess.lastReviewedHead) &&
    changes.headSha !== sess.lastReviewedHead;

  if (sess.lastReviewedDiffHash === changes.diffHash && !headAdvanced) {
    finishIfLive('已验收，编排完成');
    process.stdout.write('{}');
    return;
  }

  if (config.orchestration.nativeModeCoop !== false && nativeMode === 'goal') {
    const passedThenNewDiff =
      sess.lastReviewVerdict === 'PASS' &&
      Boolean(sess.lastReviewedDiffHash) &&
      sess.lastReviewedDiffHash !== changes.diffHash;
    if (passedThenNewDiff || headAdvanced) {
      sess.reworkRounds = 0;
    }
  }

  const maxRounds = Math.max(0, Number(revCfg.maxReworkRounds ?? 2));
  const currentRounds = Number(sess.reworkRounds ?? 0);
  if (maxRounds === 0 || currentRounds >= maxRounds) {
    if (currentRounds >= maxRounds) {
      appendLog(dataDir, {
        kind: 'review',
        conversationId,
        backend: revCfg.backend,
        verdict: 'CAP_REACHED',
        summary: `已达最大自动返工上限（${maxRounds}轮），放行结束`,
        diffHash: changes.diffHash.slice(0, 10),
      });
    }
    sess.lastReviewedDiffHash = changes.diffHash;
    sess.lastReviewedHead = changes.headSha;
    sess.lastReviewVerdict = 'CAP_REACHED';
    sess.updatedAt = Date.now();
    sessions[conversationId] = sess;
    saveSessions(dataDir, sessions);
    finishIfLive(`达最大返工上限（${maxRounds}轮），放行结束`);
    process.stdout.write('{}');
    return;
  }

  const prompt = String(event?.lastUserInput || sess.lastPrompt || '');
  const catalog = getAntigravityCatalog(dataDir, { forceRefresh: false, allowShell: false });
  const taskModel = resolveSubagentModelString(config.roles.task, catalog.models);

  if (revCfg.backend === 'external') {
    const revT0 = Date.now();
    updateLiveRole({
      dataDir,
      conversationId,
      config,
      role: 'reviewer',
      state: 'running',
      detail: '外部模型独立验收中',
      zeroQuota: true,
    });
    const res = await reviewWithExternal({ prompt, changes, config });
    const revDur = Math.max(0, Date.now() - revT0);
    if (res.skipped) {
      appendLog(dataDir, {
        kind: 'review',
        conversationId,
        backend: 'external',
        verdict: 'SKIPPED',
        summary: res.reason,
        diffHash: changes.diffHash.slice(0, 10),
      });
      sess.lastReviewedDiffHash = changes.diffHash;
      sess.lastReviewedHead = changes.headSha;
      sess.lastReviewVerdict = 'SKIPPED';
      sess.updatedAt = Date.now();
      sessions[conversationId] = sess;
      saveSessions(dataDir, sessions);
      finishIfLive('外部验收跳过，编排完成');
      process.stdout.write('{}');
      return;
    }

    appendLog(dataDir, {
      kind: 'review',
      conversationId,
      backend: 'external',
      model: res.model,
      effort: res.effort,
      verdict: res.verdict,
      summary: res.summary,
      findingsCount: res.findings.length,
      diffHash: changes.diffHash.slice(0, 10),
    });

    if (res.triggerRework) {
      const nextRound = currentRounds + 1;
      sess.reworkRounds = nextRound;
      sess.lastReviewedDiffHash = '';
      sess.lastReviewedHead = changes.headSha;
      sess.lastReviewVerdict = 'REWORK';
      sess.updatedAt = Date.now();
      sessions[conversationId] = sess;
      saveSessions(dataDir, sessions);

      updateLiveRole({
        dataDir,
        conversationId,
        config,
        role: 'reviewer',
        state: 'rework',
        durationMs: revDur,
        model: res.model,
        providerName: res.provider,
        zeroQuota: true,
        detail: res.summary,
      });
      finishLiveRun({
        dataDir,
        conversationId,
        config,
        status: 'rework',
        detail: `验收打回（第 ${nextRound}/${maxRounds} 轮）`,
      });

      const findingLines = res.findings.map((f) =>
        `- [${f.severity}] ${f.file ? `${f.file}: ` : ''}${f.message}`,
      );
      const taskFixHint = config.roles.task?.backend === 'external'
        ? `请主管评估以上证据后，调用 MCP orzic_delegate_role(role="task", cwd="${cwd}", prompt="...", conversationId="${conversationId}") 定点修复并重新验证。`
        : `请主管评估以上证据后，派发 invoke_subagent(TypeName="orzic-task", Role="主力执行员", Model="${taskModel}", Prompt="[ORZIC_ROLE:task] ...") 定点修复并重新验证。`;
      const reason = [
        `[Orzic 验收打回 · 第 ${nextRound}/${maxRounds} 轮]（${res.provider}/${res.model}）：${res.summary}`,
        ...findingLines,
        taskFixHint,
      ].join('\n');
      process.stdout.write(JSON.stringify({ decision: 'continue', reason }));
      return;
    }

    sess.lastReviewedDiffHash = changes.diffHash;
    sess.lastReviewedHead = changes.headSha;
    sess.lastReviewVerdict = 'PASS';
    sess.reworkRounds = 0;
    sess.updatedAt = Date.now();
    sessions[conversationId] = sess;
    saveSessions(dataDir, sessions);
    updateLiveRole({
      dataDir,
      conversationId,
      config,
      role: 'reviewer',
      state: 'done',
      durationMs: revDur,
      model: res.model,
      providerName: res.provider,
      zeroQuota: true,
      detail: res.summary || '验收通过',
    });
    finishLiveRun({
      dataDir,
      conversationId,
      config,
      status: 'done',
      detail: res.summary || '验收通过',
    });
    process.stdout.write('{}');
    return;
  }

  if (revCfg.backend === 'subagent') {
    const revModel = resolveReviewSubagentModelString(revCfg, catalog.models);
    const secCfg = config.roles.security;
    const secActive = secCfg && secCfg.enabled !== false && secCfg.backend !== 'off';
    const secHint = secActive && secCfg.backend === 'subagent'
      ? `（如本次改动涉及权限/认证/密钥/迁移/外部输入${secCfg.policy === 'always' ? '——当前已设为必审' : ''}，请同时派 orzic-security，Model="${resolveReviewSubagentModelString(secCfg, catalog.models)}"）`
      : secActive && secCfg.backend === 'external'
        ? '（如涉及安全风险，请同时调用 MCP orzic_delegate_audit）'
        : '';

    const nextRound = currentRounds + 1;
    sess.lastReviewedDiffHash = changes.diffHash;
    sess.lastReviewedHead = changes.headSha;
    sess.lastReviewVerdict = 'DISPATCHED';
    sess.reworkRounds = nextRound;
    sess.updatedAt = Date.now();
    sessions[conversationId] = sess;
    saveSessions(dataDir, sessions);

    updateLiveRole({
      dataDir,
      conversationId,
      config,
      role: 'reviewer',
      state: 'running',
      model: revModel,
      providerName: 'AGY',
      zeroQuota: false,
      detail: `派发 ${revModel} 独立验收`,
      phaseLabel: '独立代码验收中',
    });

    appendLog(dataDir, {
      kind: 'review',
      conversationId,
      backend: 'subagent',
      model: revModel,
      verdict: 'DISPATCHED',
      summary: `派发 orzic-reviewer (${revModel}) 独立只读验收`,
      diffHash: changes.diffHash.slice(0, 10),
    });

    const reason = `[Orzic 验收门禁] 检测到未验收的工作区改动（diff ${changes.diffHash.slice(0, 8)}）。请主管派发 invoke_subagent(TypeName="orzic-reviewer", Role="代码验收员", Model="${revModel}", Prompt="[ORZIC_ROLE:reviewer] 请只读验收当前工作区 git diff 与跨边界逻辑，并给出 PASS/REWORK。原始需求：${prompt.slice(0, 400)}")${secHint}；若有 P0/P1 阻断问题请派 orzic-task 修复后再收尾。`;
    process.stdout.write(JSON.stringify({ decision: 'continue', reason }));
    return;
  }

  finishIfLive('本轮编排完成');
  process.stdout.write('{}');
}

main().catch(() => {
  process.stdout.write('{}');
});
