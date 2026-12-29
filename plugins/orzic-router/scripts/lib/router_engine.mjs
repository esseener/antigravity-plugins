import os from 'node:os';
import path from 'node:path';
import {
  appendLog,
  BLOCKED_EXCLUDED_FOLDER_NAMES,
  collectSecretKeys,
  getProviderById,
  loadSessions,
  normalizeExclusionPath,
  saveSessions,
  scrubSecrets,
  validateExcludedProjectRule,
} from './config.mjs';
import {
  BUILTIN_AGY_MODELS,
  getAntigravityCatalog,
  resolveReviewSubagentModelString,
  resolveSubagentModelString,
} from './catalog.mjs';

const BUILTIN_DIRECT_PATTERNS = [
  /^\/direct(?:\s|$)/i,
  /(?:主管直接改|直接自己改|不用编排|跳过编排|别派子代理|不要派子代理|不要委派)/,
];

const PURE_CHAT_RE = /^(?:请\s*)?(?:好的?|可以|行|谢谢|多谢|明白了?|懂了?|收到|继续|你好|hi|hello|ok|yes|continue)[\s。.!！~～]*$/i;

export function isDirectOverride(prompt, orchestrationCfg = {}) {
  const raw = String(prompt ?? '').trim();
  const stripped = raw.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ').trim();
  if (!stripped) return false;
  if (BUILTIN_DIRECT_PATTERNS.some((re) => re.test(stripped))) {
    return true;
  }
  const phrases = Array.isArray(orchestrationCfg.directPhrases) ? orchestrationCfg.directPhrases : [];
  const lower = stripped.toLowerCase();
  for (const p of phrases) {
    const clean = String(p ?? '').trim();
    if (clean && lower.includes(clean.toLowerCase())) {
      return true;
    }
  }
  return false;
}

export function isPureSimpleChat(prompt) {
  const stripped = String(prompt ?? '').trim();
  return !stripped || PURE_CHAT_RE.test(stripped);
}

export { normalizeExclusionPath };

function isDriveRootNorm(normPath) {
  return !normPath || /^[a-z]:\/?$/i.test(normPath) || normPath === '/';
}

export function isProjectExcluded({ cwd = '', workspacePaths = [], orchestration = {} } = {}) {
  const rules = Array.isArray(orchestration?.excludedProjects) ? orchestration.excludedProjects : [];
  if (rules.length === 0) {
    return { excluded: false, matchedRule: '' };
  }

  const homeNorm = normalizeExclusionPath(os.homedir());
  const rawWorkspaces = Array.isArray(workspacePaths) ? workspacePaths : [];
  const normWorkspaces = rawWorkspaces
    .map((w) => normalizeExclusionPath(w))
    .filter((n) => !isDriveRootNorm(n));
  const normCwd = normalizeExclusionPath(cwd);

  const pathCandidates = [];
  if (!isDriveRootNorm(normCwd)) pathCandidates.push(normCwd);
  for (const w of normWorkspaces) {
    if (!pathCandidates.includes(w)) pathCandidates.push(w);
  }

  const rootPathsForName = normWorkspaces.length > 0
    ? normWorkspaces
    : (!isDriveRootNorm(normCwd) ? [normCwd] : []);

  const folderNames = [];
  for (const rp of rootPathsForName) {
    if (homeNorm && rp === homeNorm) continue;
    const base = path.posix.basename(rp);
    if (!base || /^\.+$/.test(base) || BLOCKED_EXCLUDED_FOLDER_NAMES.has(base)) continue;
    folderNames.push(base);
  }

  if (pathCandidates.length === 0 && folderNames.length === 0) {
    return { excluded: false, matchedRule: '' };
  }

  for (const rawRule of rules) {
    const validated = validateExcludedProjectRule(rawRule);
    if (!validated.ok) continue;

    if (validated.isPath) {
      for (const cand of pathCandidates) {
        if (cand === validated.normalized || cand.startsWith(`${validated.normalized}/`)) {
          return { excluded: true, matchedRule: validated.value };
        }
      }
    } else {
      for (const folder of folderNames) {
        if (folder === validated.normalized || folder.includes(validated.normalized)) {
          return { excluded: true, matchedRule: validated.value };
        }
      }
    }
  }

  return { excluded: false, matchedRule: '' };
}

export function isSwarmWorkerPrompt(text, session = null) {
  const stripped = String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .trim();
  if (!stripped) return false;
  if (/^\[swarm[^\]]*\]/i.test(stripped)) return true;
  if (/^(?:swarm\s*(?:board|coordinator|worker|留言板|任务|协同)|from\s+swarm)\s*[:：\-\]]/i.test(stripped)) return true;
  if (session?.nativeMode === 'swarm' && /^@[a-z0-9][a-z0-9_-]{1,23}(?:\s|:|$)/.test(stripped)) {
    return true;
  }
  return false;
}

export function detectNativeMode({ prompt = '', modelName = '', session = null, config = null } = {}) {
  if (config?.orchestration?.nativeModeCoop === false) {
    return 'normal';
  }
  if (/(?:^|\/)orchestrator(?:\s*\([^)]+\)|[-_][a-z0-9]+)?$/i.test(String(modelName ?? '').trim())) {
    return 'orchestrator';
  }
  const trimmed = String(prompt ?? '').trim();
  if (/^\/swarm(?:\s|$)/i.test(trimmed) || isSwarmWorkerPrompt(trimmed, session)) {
    return 'swarm';
  }
  if (/^\/goal(?:\s|$)/i.test(trimmed)) {
    return 'goal';
  }
  if (/^\/(?:normal|orzic-normal)(?:\s|$)/i.test(trimmed)) {
    return 'normal';
  }
  const saved = session?.nativeMode;
  return saved === 'swarm' || saved === 'goal' ? saved : 'normal';
}

function describeRole(roleKey, config, catalogModels = BUILTIN_AGY_MODELS) {
  const roleCfg = config?.roles?.[roleKey];
  if (!roleCfg || roleCfg.enabled === false || roleCfg.backend === 'off') {
    return { label: '关闭', mode: 'off', bannerTag: '' };
  }
  if (roleCfg.backend === 'external') {
    const prov = getProviderById(config, roleCfg.providerId);
    const provName = prov?.name || roleCfg.providerId || 'external';
    const model = roleCfg.model || prov?.defaultModel || prov?.cachedModels?.[0] || 'external';
    const eff = roleCfg.reasoningEffort || (roleCfg.effort && roleCfg.effort !== 'off' ? roleCfg.effort : '');
    const effSuffix = eff ? `:${eff}` : '';
    return {
      label: `${provName}/${model}${effSuffix}`,
      mode: 'external',
      bannerTag: `\`外部:${provName}/${model}\``,
    };
  }
  const isGate = roleKey === 'reviewer' || roleKey === 'security';
  const model = isGate
    ? resolveReviewSubagentModelString(roleCfg, catalogModels)
    : resolveSubagentModelString(roleCfg, catalogModels);
  return {
    label: model,
    mode: 'subagent',
    bannerTag: `\`${model}\``,
  };
}

export function buildStatusBanner(
  config,
  activeModel = '',
  {
    directOverride = false,
    simpleChat = false,
    strict = Boolean(config?.orchestration?.strictSupervisor),
    catalogModels = BUILTIN_AGY_MODELS,
    nativeMode = 'normal',
  } = {},
) {
  const mainLabel = activeModel && activeModel !== 'auto' ? activeModel : '当前主模型';
  if (nativeMode === 'orchestrator') {
    return '🛡️ **Orzic 自动退让**（当前主模型为官方 Orchestrator，已暂停双层编排防套娃；外部验收/审计 MCP 工具仍可按需使用）';
  }
  if (nativeMode === 'swarm') {
    return '🐝 **Orzic × Swarm 协同态**（已放行分身 · 自动注入省额模型建议 · 侦察/终验可走外部 0 额度）';
  }
  if (nativeMode === 'goal') {
    return '🎯 **Orzic × Goal 长跑省额态**（主管轻决策 · 高频读写测试卸载至外部/廉价角色 · 分阶段验收）';
  }
  if (directOverride) {
    return `⚡ **Orzic 直改模式**（主管：\`${mainLabel}\` · 本轮放行直接编辑）`;
  }
  if (simpleChat) {
    return `🎛️ **Orzic 主管编排态**（主管：\`${mainLabel}\` · 待命）`;
  }
  const scout = describeRole('scout', config, catalogModels);
  const sonic = describeRole('sonic', config, catalogModels);
  const task = describeRole('task', config, catalogModels);
  const reviewer = describeRole('reviewer', config, catalogModels);
  const security = describeRole('security', config, catalogModels);

  const bannerParts = [];
  if (scout.mode !== 'off') bannerParts.push(`侦察 ${scout.bannerTag}`);
  if (sonic.mode !== 'off') bannerParts.push(`机械 ${sonic.bannerTag}`);
  if (task.mode !== 'off') bannerParts.push(`执行 ${task.bannerTag}`);
  if (reviewer.mode !== 'off') bannerParts.push(`验收 ${reviewer.bannerTag}`);
  if (security.mode !== 'off') bannerParts.push(`审计 ${security.bannerTag}`);

  const meta = strict ? ' · 严禁直改源码' : '';
  return bannerParts.length > 0
    ? `🎛️ **Orzic 主管编排态** · 主管 \`${mainLabel}\`${meta}\n> ${bannerParts.join(' ｜ ')}`
    : `🎛️ **Orzic 主管编排态** · 主管 \`${mainLabel}\`${meta}`;
}

export function buildOrchestrationDirective(
  config,
  {
    cwd = '',
    conversationId = 'default',
    modelName = '',
    directOverride = false,
    strict = Boolean(config?.orchestration?.strictSupervisor) && !directOverride,
    catalogModels = BUILTIN_AGY_MODELS,
    nativeMode = 'normal',
  } = {},
) {
  const orch = config?.orchestration || {};
  const mainLabel = modelName && modelName !== 'auto' ? modelName : '当前主模型';
  const safeCwd = cwd || '<当前工作区路径>';

  if (nativeMode === 'orchestrator') {
    return [
      `[ORZIC_ORCHESTRATE mode="orchestrator_yield" supervisor="${mainLabel}" strict_supervisor=false]`,
      '当前主模型为官方 Orchestrator，Orzic 已自动退让，不干预官方编排、不拦截文件编辑、不打断运行。',
      '如需省额终验或安全审计，可按需调用外部 0 额度 MCP 工具：',
      `- 独立代码验收：call_mcp_tool(ServerName="orzic-router_router", ToolName="orzic_delegate_review", Arguments={ cwd: "${safeCwd}", requestSummary: "...", conversationId: "${conversationId}" })`,
      `- 独立安全审计：call_mcp_tool(ServerName="orzic-router_router", ToolName="orzic_delegate_audit", Arguments={ cwd: "${safeCwd}", requestSummary: "...", scopeHint: "...", conversationId: "${conversationId}" })`,
    ].join('\n');
  }

  const scout = describeRole('scout', config, catalogModels);
  const sonic = describeRole('sonic', config, catalogModels);
  const task = describeRole('task', config, catalogModels);
  const architect = describeRole('architect', config, catalogModels);
  const reviewer = describeRole('reviewer', config, catalogModels);
  const security = describeRole('security', config, catalogModels);

  const appendSharedUpgrades = (lines) => {
    if (orch.conciseVisualMode !== false) {
      lines.push(
        '视觉验收与简洁汇报协议：',
        '- 面对偏审美、手感或较模糊的需求，开工前先用 2–3 句大白话与用户对齐画面/交互预期。',
        '- 涉及可预览的网页 / Web UI / 前端界面改动时，验收前优先让 browser 子代理打开页面截屏自检（排查排版、对比度、弹窗/下拉与控制台报错），先过 AI 视觉自检再交给用户。',
        '- 最终回复面向不懂代码的视觉验收用户，保持简洁直白，用三段人话汇报：① 改成了什么体验/效果 ② 你现在点哪 2–3 下即可验收 ③ 后台顺手拦掉了哪些隐藏风险（可偶尔附 1 句轻松小科普），不刷长篇技术黑话与文件哈希（除非用户追问）。',
      );
    }
    if (orch.gitCheckpoints !== false) {
      lines.push(
        `- 轻量回退点（0 运存）：在 Git 仓库做大改或视觉重构前，可先调用 call_mcp_tool(ServerName="orzic-router_router", ToolName="orzic_checkpoint", Arguments={ action: "create", cwd: "${safeCwd}", label: "..." })；用户说“退回上一版/恢复刚才的样子”时调用 orzic_checkpoint(action="list"|"restore")。`,
      );
    }
    if (orch.liveHud !== false) {
      lines.push(
        `- 实时编排舱（HUD · 阶段接力重生）：在真正开始执行编排干活时，以及每次切换至新主要阶段（侦察调研 → 编排执行 → 代码验收 → 安全审计 / 返工修复）且前序输出已将旧 HUD 顶高时，与该阶段的工作工具（orzic_delegate_role / invoke_subagent）并行调用 call_mcp_tool(ServerName="orzic-router_router", ToolName="orzic_orchestration_hud", Arguments={ conversationId: "${conversationId}", phase: "<当前阶段>", activeRole: "<当前角色>", taskTitle: "<简短任务名>" })；旧 HUD 会自动瞬间静默折叠成接力条并停止轮询，最新 HUD 贴在输入框上方并在完成后 2 秒自动收起。纯问答、闲聊或纯澄清需求（调用 ask_question）时严禁弹出（不弹出 HUD）。`,
      );
    }
  };

  if (nativeMode === 'swarm') {
    const taskNativeModel = resolveSubagentModelString(config?.roles?.task, catalogModels);
    const sonicNativeModel = resolveSubagentModelString(config?.roles?.sonic, catalogModels);
    const scoutNativeModel = resolveSubagentModelString(config?.roles?.scout, catalogModels);
    const swarmLines = [
      `[ORZIC_ORCHESTRATE mode="swarm" supervisor="${mainLabel}" strict_supervisor=false]`,
      '当前处于官方 `/swarm` 协同态：',
      '- 请严格遵守原生 `/swarm` 的 `swarm(action="add")` 与 `workspace="share"` 协同机制，不要改用 `invoke_subagent` 抢活；Orzic 已放行分身写入与协调者等待。',
      `- 省额原生模型建议：通过 \`swarm(action="add")\` 派发并行写手时，请显式指定廉价原生模型（主力写手用 \`${taskNativeModel}\`，小改用 \`${sonicNativeModel}\`，只读调研用 \`${scoutNativeModel}\`），避免默认继承昂贵的 Neon 模型。`,
      `- 外部 0 额度协同建议：调研阶段可调用 MCP \`orzic_delegate_role(role="scout", cwd="${safeCwd}", prompt="...", conversationId="${conversationId}")\`${scout.mode === 'external' ? `（当前已配外部：${scout.label}）` : '（若已配外部服务商可走 0 额度）'}；合入主干后终验可用 \`orzic_delegate_review\` / \`orzic_delegate_audit\`${reviewer.mode === 'external' || security.mode === 'external' ? '（当前已配外部 0 额度）' : '（若已配外部服务商可走 0 额度）'}。`,
    ];
    appendSharedUpgrades(swarmLines);
    return swarmLines.join('\n');
  }

  const rosterLines = [];
  const addWorkerLine = (roleKey, desc, cnRoleName, info) => {
    if (info.mode === 'off') return;
    if (info.mode === 'external') {
      rosterLines.push(
        `- ${roleKey}（${desc}，外部 ${info.label}，0 Antigravity 额度）：调用 MCP 工具 call_mcp_tool(ServerName="orzic-router_router", ToolName="orzic_delegate_role", Arguments={ role: "${roleKey}", cwd: "${safeCwd}", prompt: "...", conversationId: "${conversationId}" })`,
      );
    } else {
      rosterLines.push(
        `- ${roleKey}（${desc}）：invoke_subagent(TypeName="orzic-${roleKey}", Role="${cnRoleName}", Model="${info.label}", Prompt="[ORZIC_ROLE:${roleKey}] ...")`,
      );
    }
  };

  addWorkerLine('scout', '侦察调研，只读', '代码侦察兵', scout);
  addWorkerLine('sonic', '极速机械修改', '极速修改员', sonic);
  addWorkerLine('task', '主力多文件开发/验证', '主力执行员', task);
  addWorkerLine('architect', '深度架构顾问，只读', '架构顾问', architect);

  if (reviewer.mode === 'subagent') {
    rosterLines.push(`- reviewer（独立代码验收，只读）：invoke_subagent(TypeName="orzic-reviewer", Role="代码验收员", Model="${reviewer.label}", Prompt="[ORZIC_ROLE:reviewer] ...")`);
  } else if (reviewer.mode === 'external') {
    rosterLines.push(`- reviewer（独立代码验收，外部 ${reviewer.label}，0 Antigravity 额度）：调用 MCP 工具 orzic_delegate_review(cwd, requestSummary, conversationId="${conversationId}")（或 orzic_delegate_role(role="reviewer", cwd="${safeCwd}", prompt="...", conversationId="${conversationId}")）`);
  }
  if (security.mode === 'subagent') {
    const pol = config.roles.security?.policy === 'always' ? '每次改动必审' : '涉及权限/认证/密钥/迁移/外部输入时必审';
    rosterLines.push(`- security（独立安全审计，只读，${pol}）：invoke_subagent(TypeName="orzic-security", Role="安全审计员", Model="${security.label}", Prompt="[ORZIC_ROLE:security] ...")`);
  } else if (security.mode === 'external') {
    const pol = config.roles.security?.policy === 'always' ? '每次改动必审' : '涉及权限/认证/密钥/迁移/外部输入时必审';
    rosterLines.push(`- security（独立安全审计，外部 ${security.label}，${pol}，0 额度）：调用 MCP 工具 orzic_delegate_audit(cwd, requestSummary, scopeHint, conversationId="${conversationId}")（或 orzic_delegate_role(role="security", cwd="${safeCwd}", prompt="...", conversationId="${conversationId}")）`);
  }

  const headerLine = nativeMode === 'goal'
    ? `[ORZIC_ORCHESTRATE mode="goal" supervisor="${mainLabel}" strict_supervisor=${strict} direct_override=${directOverride} auto_review=${Boolean(orch.autoReviewOnStop)}]`
    : `[ORZIC_ORCHESTRATE] supervisor="${mainLabel}" strict_supervisor=${strict} direct_override=${directOverride} auto_review=${Boolean(orch.autoReviewOnStop)}`;

  const directiveLines = [
    headerLine,
    nativeMode === 'goal'
      ? '你是当前 `/goal` 长跑任务的主管（Supervisor）。请保持主上下文轻薄，高频检索、修改与跑测尽量卸载至外部或廉价角色，每个阶段新改动均可独立触发验收：'
      : '你是当前对话的主管（Supervisor）。由你亲自理解意图、拆解任务、澄清关键歧义、调度下属角色并做最终把关：',
    '- 纯问答/讨论直接回答，无需启动子代理。',
    '- 需要调研/改代码/验证时：立刻调用 update_steps 展示编排阶段（理解拆解 → 侦察调研 → 编排执行 → 代码验收 → 安全审计 → 汇报交付），并按下方角色清单委派，保持主会话上下文干净。',
    strict
      ? '- 严格门禁已开启：主管禁止直接对业务源码调用 write_file / edit_file（artifact 与 PLAN.md 允许）；请把修改派给 sonic 或 task（按下方对应渠道调用）。'
      : directOverride
        ? '- 本轮为直改模式：放行主管直接编辑文件。'
        : '- 严格门禁已关闭：主管可自行决定直接编辑或委派给子代理。',
    '- 派发 Antigravity 子代理（创建子会话）时，Role 参数（子会话小标题）必须使用简短的简体中文（可用下方默认中文角色名，或结合具体任务起 4–8 字中文标题），严禁使用英文。',
    '可用下属角色清单（供应商、模型与思考强度均由用户显式配置，调用时务必按对应渠道原样透传）：',
    ...rosterLines,
  ];
  appendSharedUpgrades(directiveLines);

  return directiveLines.join('\n');
}

export function buildOrchestrationTurn({
  prompt,
  cwd = '',
  workspacePaths = [],
  conversationId = 'default',
  modelName = '',
  nativeMode: explicitNativeMode = '',
  config,
  dataDir,
  dryRun = false,
}) {
  const orch = config.orchestration || {};
  const mainLabel = modelName && modelName !== 'auto' ? modelName : '当前主模型';
  const exclusion = isProjectExcluded({ cwd, workspacePaths, orchestration: orch });
  if (exclusion.excluded) {
    return {
      excluded: true,
      matchedRule: exclusion.matchedRule,
      nativeMode: 'normal',
      directOverride: false,
      simpleChat: true,
      strict: false,
      supervisor: mainLabel,
      roles: {},
      userBannerMarkdown: '',
      systemDirective: '',
    };
  }
  const catalog = getAntigravityCatalog(dataDir, { forceRefresh: false, allowShell: false });
  const sessions = dataDir ? loadSessions(dataDir) : {};
  const prev = sessions[conversationId] || {};
  const nativeMode = explicitNativeMode && ['normal', 'goal', 'swarm', 'orchestrator'].includes(explicitNativeMode)
    ? (orch.nativeModeCoop === false ? 'normal' : explicitNativeMode)
    : detectNativeMode({ prompt, modelName, session: prev, config });
  const directOverride = isDirectOverride(prompt, orch);
  const simpleChat = isPureSimpleChat(prompt);
  const strict = nativeMode === 'orchestrator' || nativeMode === 'swarm'
    ? false
    : Boolean(orch.strictSupervisor) && !directOverride;

  const scout = describeRole('scout', config, catalog.models);
  const sonic = describeRole('sonic', config, catalog.models);
  const task = describeRole('task', config, catalog.models);
  const architect = describeRole('architect', config, catalog.models);
  const reviewer = describeRole('reviewer', config, catalog.models);
  const security = describeRole('security', config, catalog.models);

  const userBannerMarkdown = buildStatusBanner(config, mainLabel, {
    directOverride,
    simpleChat,
    strict,
    catalogModels: catalog.models,
    nativeMode,
  });

  const systemDirective = buildOrchestrationDirective(config, {
    cwd,
    conversationId,
    modelName: mainLabel,
    directOverride,
    strict,
    catalogModels: catalog.models,
    nativeMode,
  });

  const result = {
    nativeMode,
    directOverride,
    simpleChat,
    strict,
    supervisor: mainLabel,
    roles: {
      scout: scout.label,
      sonic: sonic.label,
      task: task.label,
      architect: architect.label,
      reviewer: reviewer.label,
      security: security.label,
    },
    userBannerMarkdown,
    systemDirective,
  };

  if (!dryRun) {
    let nextSessionMode = prev.nativeMode || 'normal';
    const trimmedPrompt = String(prompt ?? '').trim();
    if (orch.nativeModeCoop === false) {
      nextSessionMode = 'normal';
    } else if (/^\/swarm(?:\s|$)/i.test(trimmedPrompt) || isSwarmWorkerPrompt(trimmedPrompt, prev)) {
      nextSessionMode = 'swarm';
    } else if (/^\/goal(?:\s|$)/i.test(trimmedPrompt)) {
      nextSessionMode = 'goal';
    } else if (/^\/(?:normal|orzic-normal)(?:\s|$)/i.test(trimmedPrompt)) {
      nextSessionMode = 'normal';
    }
    const secretKeys = collectSecretKeys(config);
    const scrubbedPrompt = scrubSecrets(String(prompt ?? ''), secretKeys);
    sessions[conversationId] = {
      ...prev,
      nativeMode: nextSessionMode,
      directOverride,
      lastPrompt: scrubbedPrompt.slice(0, 400),
      reworkRounds: 0,
      updatedAt: Date.now(),
      cwd,
    };
    saveSessions(dataDir, sessions);
    appendLog(dataDir, {
      kind: 'orchestrate',
      conversationId,
      supervisor: mainLabel,
      nativeMode,
      strict,
      directOverride,
      reviewer: `${reviewer.mode}:${reviewer.label}`,
      security: `${security.mode}:${security.label}`,
      promptPreview: scrubbedPrompt.slice(0, 80),
    });
  }

  return result;
}
