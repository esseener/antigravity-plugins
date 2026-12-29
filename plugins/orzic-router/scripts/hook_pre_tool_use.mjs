import path from 'node:path';
import { loadConfig, loadSessions, resolveDataDir } from './lib/config.mjs';
import { getAntigravityCatalog, resolveSubagentModelString } from './lib/catalog.mjs';
import {
  reattachPendingSubagent,
  registerPendingSubagent,
} from './lib/live_run.mjs';
import {
  detectNativeMode,
  isDirectOverride,
  isProjectExcluded,
  normalizeExclusionPath,
} from './lib/router_engine.mjs';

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

function normPath(p) {
  if (!p) return '';
  const resolved = path.resolve(String(p));
  if (process.platform === 'win32') {
    return resolved.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  }
  return resolved.replace(/\/+$/, '');
}

function isUnderDir(filePath, dirPath) {
  const f = normPath(filePath);
  const d = normPath(dirPath);
  if (!f || !d) return false;
  return f === d || f.startsWith(`${d}/`);
}

function findContainingWorkspaceRoot(targetPath, workspacePaths) {
  const normTarget = normalizeExclusionPath(targetPath);
  if (!normTarget) return '';
  let bestRoot = '';
  let bestLen = -1;
  for (const root of workspacePaths) {
    const normRoot = normalizeExclusionPath(root);
    if (!normRoot || /^[a-z]:\/?$/i.test(normRoot) || normRoot === '/') continue;
    if (normTarget === normRoot || normTarget.startsWith(`${normRoot}/`)) {
      if (normRoot.length > bestLen) {
        bestLen = normRoot.length;
        bestRoot = String(root);
      }
    }
  }
  return bestRoot;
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
  const toolName = String(event?.toolCall?.name ?? '').toLowerCase();
  const rawWorkspacePaths = Array.isArray(event?.workspacePaths) ? event.workspacePaths : [];
  const rawTargetPath = String(event?.toolCall?.args?.Path ?? '').trim();

  let exclusionArgs = {
    cwd: String(event?.cwd ?? ''),
    workspacePaths: rawWorkspacePaths,
    orchestration: config?.orchestration,
  };
  if ((toolName === 'write_file' || toolName === 'edit_file') && rawTargetPath && rawWorkspacePaths.length > 0) {
    const matchedRoot = findContainingWorkspaceRoot(rawTargetPath, rawWorkspacePaths);
    if (matchedRoot) {
      exclusionArgs = { cwd: matchedRoot, workspacePaths: [matchedRoot], orchestration: config?.orchestration };
    } else {
      exclusionArgs = { cwd: path.dirname(path.resolve(rawTargetPath)), workspacePaths: [], orchestration: config?.orchestration };
    }
  }

  const exclusion = isProjectExcluded(exclusionArgs);
  if (exclusion.excluded) {
    process.stdout.write('{}');
    return;
  }

  const conversationId = String(event?.conversationId || 'default');
  const parentTranscriptPath = String(event?.transcriptPath ?? '');

  if (toolName === 'invoke_subagent') {
    try {
      const typeName = String(event?.toolCall?.args?.TypeName ?? '').trim().toLowerCase();
      const match = typeName.match(/^orzic-(scout|sonic|task|reviewer|security|architect)$/);
      const role = match ? match[1] : 'supervisor';
      const defaultLabel = match ? match[1] : (typeName || '子代理');
      const roleLabel = String(event?.toolCall?.args?.Role || defaultLabel).trim();
      registerPendingSubagent({
        dataDir,
        conversationId,
        config,
        role,
        roleLabel,
        toolCallId: String(event?.toolCall?.id ?? ''),
        parentTranscriptPath,
      });
    } catch {
      // Never block invoke_subagent
    }
    process.stdout.write('{}');
    return;
  }

  if (toolName === 'send_message') {
    try {
      const recipient = String(event?.toolCall?.args?.Recipient ?? event?.toolCall?.args?.recipient ?? '').trim();
      if (recipient) {
        reattachPendingSubagent({
          dataDir,
          conversationId,
          config,
          subagentId: recipient,
          detail: '继续协同执行',
          parentTranscriptPath,
        });
      }
    } catch {
      // Never block send_message
    }
    process.stdout.write('{}');
    return;
  }

  if (toolName !== 'write_file' && toolName !== 'edit_file') {
    process.stdout.write('{}');
    return;
  }

  const lastUserInput = String(event?.lastUserInput ?? '').trim();
  if (lastUserInput.startsWith('[ORZIC_ROLE:')) {
    process.stdout.write('{}');
    return;
  }

  if (!config?.orchestration?.enabled || !config?.orchestration?.strictSupervisor) {
    process.stdout.write('{}');
    return;
  }

  const sessions = loadSessions(dataDir);
  const sess = sessions[conversationId];
  const modelName = String(event?.modelName ?? '');
  const nativeMode = detectNativeMode({ prompt: lastUserInput, modelName, session: sess, config });
  if (
    config.orchestration.nativeModeCoop !== false &&
    (nativeMode === 'orchestrator' || nativeMode === 'swarm')
  ) {
    process.stdout.write('{}');
    return;
  }
  if (sess?.directOverride === true || isDirectOverride(lastUserInput, config.orchestration)) {
    process.stdout.write('{}');
    return;
  }

  const targetPath = String(event?.toolCall?.args?.Path ?? '');
  if (targetPath) {
    if (event?.artifactDirectoryPath && isUnderDir(targetPath, event.artifactDirectoryPath)) {
      process.stdout.write('{}');
      return;
    }
    const base = path.basename(targetPath).toLowerCase();
    if (base === 'plan.md') {
      process.stdout.write('{}');
      return;
    }
  }

  const catalog = getAntigravityCatalog(dataDir, { forceRefresh: false, allowShell: false });
  const sonicCfg = config.roles.sonic;
  const taskCfg = config.roles.task;
  const sonicLine = sonicCfg?.backend === 'external'
    ? `- 局部机械修改 → call_mcp_tool(ServerName="orzic-router_router", ToolName="orzic_delegate_role", Arguments={ role: "sonic", cwd: "...", prompt: "...", conversationId: "${conversationId}" })`
    : `- 局部机械修改 → invoke_subagent(TypeName="orzic-sonic", Role="极速修改员", Model="${resolveSubagentModelString(sonicCfg, catalog.models)}", Prompt="[ORZIC_ROLE:sonic] ...")`;
  const taskLine = taskCfg?.backend === 'external'
    ? `- 多文件/常规开发 → call_mcp_tool(ServerName="orzic-router_router", ToolName="orzic_delegate_role", Arguments={ role: "task", cwd: "...", prompt: "...", conversationId: "${conversationId}" })`
    : `- 多文件/常规开发 → invoke_subagent(TypeName="orzic-task", Role="主力执行员", Model="${resolveSubagentModelString(taskCfg, catalog.models)}", Prompt="[ORZIC_ROLE:task] ...")`;

  const reason = [
    `[Orzic 严格主管门禁] 当前主会话处于主管编排态，不允许主管直接 ${toolName} 业务源码（${targetPath || '目标文件'}）。`,
    `请改为派发下属执行：`,
    sonicLine,
    taskLine,
    `（如用户确需本轮直改，可说 /direct 或「主管直接改」，或在 Orzic Router 面板关闭「严格门禁」。）`,
  ].join('\n');

  process.stdout.write(JSON.stringify({ decision: 'deny', reason }));
}

main().catch(() => {
  process.stdout.write('{}');
});
