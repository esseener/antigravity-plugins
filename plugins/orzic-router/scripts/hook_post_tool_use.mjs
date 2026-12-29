import { loadConfig, resolveDataDir } from './lib/config.mjs';
import {
  clearPendingSubagents,
  inspectParentTranscript,
  readLiveRun,
  registerPendingSubagent,
  updateLiveRole,
} from './lib/live_run.mjs';
import { isProjectExcluded } from './lib/router_engine.mjs';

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

function detectToolError(event) {
  const rawErr = event?.error;
  const hasError = Boolean(
    rawErr !== undefined &&
    rawErr !== null &&
    rawErr !== false &&
    (typeof rawErr !== 'string' || rawErr.trim() !== '') &&
    (typeof rawErr !== 'object' || Object.keys(rawErr).length > 0),
  );
  const errText = !hasError
    ? ''
    : typeof rawErr === 'string'
      ? rawErr
      : (rawErr?.message ? String(rawErr.message) : '子代理调用异常');
  return { hasError, errText };
}

function extractSubagentIdFromEventOrTranscript(event, dataDir, conversationId, config, parentTranscriptPath) {
  const convIdLower = String(conversationId ?? '').trim().toLowerCase();
  const directCandidates = [event?.toolResult, event?.result, event?.output];
  for (const cand of directCandidates) {
    const text = typeof cand === 'string' ? cand : (cand ? JSON.stringify(cand) : '');
    const convRe = /"conversationId"\s*:\s*"([0-9a-fA-F-]{8,64})"/g;
    let m;
    while ((m = convRe.exec(text)) !== null) {
      if (convIdLower && m[1].toLowerCase() === convIdLower) continue;
      return m[1];
    }
  }
  const parentInfo = inspectParentTranscript(parentTranscriptPath, { parentConversationId: conversationId });
  if (parentInfo.spawnedSubagents.length === 0) return '';
  const currentRun = readLiveRun({ dataDir, conversationId, config });
  const knownIds = new Set([
    ...Object.keys(currentRun.subagentRoles || {}),
    ...(currentRun.pendingSubagents || []).map((p) => p.subagentId).filter(Boolean),
  ]);
  for (const s of parentInfo.spawnedSubagents) {
    const candId = s.subagentId;
    if (convIdLower && candId.toLowerCase() === convIdLower) continue;
    if (!knownIds.has(candId)) return candId;
  }
  return '';
}

async function main() {
  const raw = await readStdin();
  if (!raw.trim()) {
    process.stdout.write('{}');
    return;
  }
  const event = JSON.parse(raw);

  const dataDir = resolveDataDir();
  const config = loadConfig(dataDir);
  const exclusion = isProjectExcluded({
    cwd: String(event?.cwd ?? ''),
    workspacePaths: Array.isArray(event?.workspacePaths) ? event.workspacePaths : [],
    orchestration: config?.orchestration,
  });
  if (exclusion.excluded) {
    process.stdout.write('{}');
    return;
  }

  const conversationId = String(event?.conversationId || 'default');
  const parentTranscriptPath = String(event?.transcriptPath ?? '');
  const toolName = String(event?.toolCall?.name ?? '').toLowerCase();
  const { hasError, errText } = detectToolError(event);

  if (toolName === 'invoke_subagent') {
    const typeName = String(event?.toolCall?.args?.TypeName ?? '').trim().toLowerCase();
    const match = typeName.match(/^orzic-(scout|sonic|task|reviewer|security|architect)$/);
    const role = match ? match[1] : 'supervisor';
    const roleLabel = String(event?.toolCall?.args?.Role || (match ? match[1] : typeName) || '子代理').trim();
    const toolCallId = String(event?.toolCall?.id ?? '');

    if (hasError) {
      clearPendingSubagents({
        dataDir,
        conversationId,
        config,
        toolCallIds: toolCallId ? [toolCallId] : [],
        reason: errText,
      });
      if (role !== 'supervisor') {
        updateLiveRole({
          dataDir,
          conversationId,
          config,
          role,
          state: 'error',
          detail: errText,
        });
      }
    } else {
      const subagentId = extractSubagentIdFromEventOrTranscript(
        event,
        dataDir,
        conversationId,
        config,
        parentTranscriptPath,
      );
      registerPendingSubagent({
        dataDir,
        conversationId,
        config,
        role,
        roleLabel,
        toolCallId,
        subagentId,
        parentTranscriptPath,
      });
    }
    process.stdout.write('{}');
    return;
  }

  if (toolName === 'send_message') {
    if (hasError) {
      const recipient = String(event?.toolCall?.args?.Recipient ?? event?.toolCall?.args?.recipient ?? '').trim();
      if (recipient) {
        clearPendingSubagents({
          dataDir,
          conversationId,
          config,
          subagentIds: [recipient],
          reason: errText || '消息发送失败',
        });
      }
    }
    process.stdout.write('{}');
    return;
  }

  if (toolName === 'manage_subagents') {
    const args = event?.toolCall?.args || {};
    const action = String(args.Action ?? args.action ?? '').trim().toLowerCase();
    if (!hasError && (action === 'kill' || action === 'kill_all')) {
      const targetId = String(
        args.SubagentId ?? args.subagentId ?? args.ConversationId ?? args.conversationId ?? '',
      ).trim();
      clearPendingSubagents({
        dataDir,
        conversationId,
        config,
        subagentIds: targetId ? [targetId] : [],
        killAll: action === 'kill_all',
        reason: '已中止',
      });
    }
    process.stdout.write('{}');
    return;
  }

  process.stdout.write('{}');
}

main().catch(() => {
  process.stdout.write('{}');
});
