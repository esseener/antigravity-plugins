import { collectSecretKeys, loadConfig, loadSessions, resolveDataDir, scrubSecrets } from './lib/config.mjs';
import {
  inspectParentTranscript,
  readLiveRunWithMeta,
  startLiveRun,
  syncLiveRunFromTranscripts,
} from './lib/live_run.mjs';
import { buildOrchestrationTurn, isProjectExcluded } from './lib/router_engine.mjs';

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
  if (!s) return true;
  if (s.startsWith('[ORZIC_ROLE:')) return true;
  if (s.startsWith('[Orzic 验收')) return true;
  if (s.startsWith('[Orzic 自动验收打回')) return true;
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

  // Inject orchestration context once per user turn, not on every tool-loop call.
  if (Number(event?.invocationNum) !== 0) {
    process.stdout.write('{}');
    return;
  }

  const prompt = String(event?.lastUserInput ?? '');
  if (shouldSkipPrompt(prompt)) {
    process.stdout.write('{}');
    return;
  }

  const dataDir = resolveDataDir();
  const config = loadConfig(dataDir);
  if (!config?.orchestration?.enabled) {
    process.stdout.write('{}');
    return;
  }

  const exclusion = isProjectExcluded({
    cwd: String(event?.cwd ?? ''),
    workspacePaths: Array.isArray(event?.workspacePaths) ? event.workspacePaths : [],
    orchestration: config.orchestration,
  });
  if (exclusion.excluded) {
    process.stdout.write('{}');
    return;
  }

  const conversationId = String(event?.conversationId || 'default');
  const parentTranscriptPath = String(event?.transcriptPath ?? '');
  const parentInfo = inspectParentTranscript(parentTranscriptPath, { parentConversationId: conversationId });
  const existingMeta = readLiveRunWithMeta({ dataDir, conversationId, config });
  const existingRun = existingMeta.liveRun;

  const sessions = loadSessions(dataDir);
  const lastSavedPrompt = String(sessions[conversationId]?.lastPrompt ?? '');
  const secretKeys = collectSecretKeys(config);
  const scrubbedPrompt400 = scrubSecrets(prompt, secretKeys).slice(0, 400);
  const promptChanged = Boolean(scrubbedPrompt400 && lastSavedPrompt && scrubbedPrompt400 !== lastSavedPrompt);

  const transcriptUnavailable = !parentTranscriptPath || !parentInfo.exists;
  const isSubagentWakeup = !promptChanged && (
    parentInfo.latestMeaningfulSource === 'SYSTEM' ||
    (existingRun.lastUserStepIndex >= 0 && parentInfo.latestUserStepIndex === existingRun.lastUserStepIndex) ||
    (transcriptUnavailable &&
      Array.isArray(existingRun.pendingSubagents) &&
      existingRun.pendingSubagents.length > 0 &&
      Boolean(lastSavedPrompt) &&
      scrubbedPrompt400 === lastSavedPrompt)
  );

  const result = buildOrchestrationTurn({
    prompt,
    cwd: String(event?.cwd ?? ''),
    workspacePaths: Array.isArray(event?.workspacePaths) ? event.workspacePaths : [],
    conversationId,
    modelName: String(event?.modelName ?? ''),
    config,
    dataDir,
    dryRun: isSubagentWakeup,
  });

  if (isSubagentWakeup) {
    syncLiveRunFromTranscripts({
      dataDir,
      conversationId,
      config,
      parentTranscriptPath,
    });
  } else if (!result.simpleChat) {
    startLiveRun({
      dataDir,
      conversationId,
      config,
      mode: result.directOverride ? 'direct' : result.nativeMode,
      supervisor: result.supervisor,
      phaseLabel: result.directOverride
        ? '直改模式放行'
        : (result.nativeMode === 'orchestrator' ? '官方编排退让' : '主管拆解与派工'),
      taskTitle: prompt.slice(0, 4096),
      parentTranscriptPath,
      lastUserStepIndex: parentInfo.latestUserStepIndex,
    });
  }

  const injectSteps = [];
  if (config.orchestration.liveHud === false && config.orchestration.showBanner !== false && result.userBannerMarkdown) {
    injectSteps.push({
      systemMessage: {
        systemMessage: '',
        metadata: {
          user_markdown: result.userBannerMarkdown,
        },
      },
    });
  }
  if (result.systemDirective) {
    injectSteps.push({
      systemMessage: {
        systemMessage: result.systemDirective,
      },
    });
  }

  process.stdout.write(JSON.stringify({ injectSteps }));
}

main().catch(() => {
  process.stdout.write('{}');
});
