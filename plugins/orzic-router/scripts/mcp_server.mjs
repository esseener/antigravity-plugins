import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  appendLog,
  collectSecretKeys,
  getProviderById,
  isAllowedApiKeyEnv,
  isLocalBaseUrl,
  loadConfig,
  parseDataDirFromArgv,
  partitionExcludedProjects,
  readRecentLogs,
  resolveDataDir,
  resolveProviderApiKey,
  sanitizeConfigForModel,
  sanitizeConfigForUi,
  sanitizeUpstreamError,
  saveConfig,
  scrubSecrets,
  validateExternalBaseUrl,
} from './lib/config.mjs';
import {
  fetchExternalModels,
  getAntigravityCatalog,
  resolveReviewSubagentModelString,
  resolveSubagentModelString,
} from './lib/catalog.mjs';
import { callChatCompletion } from './lib/external_llm.mjs';
import { assertSafeWorkspaceCwd, runExternalRoleAgent } from './lib/external_agent.mjs';
import { buildOrchestrationTurn } from './lib/router_engine.mjs';
import {
  auditWithExternal,
  collectGitChanges,
  markDiffReviewed,
  reviewWithExternal,
} from './lib/review_engine.mjs';
import {
  createCheckpoint,
  listCheckpoints,
  MAX_CHECKPOINTS,
  pruneCheckpoints,
  restoreCheckpoint,
} from './lib/checkpoint.mjs';
import {
  readLiveRun,
  readLiveRunWithMeta,
  syncLiveRunFromTranscriptsWithMeta,
  updateLiveRole,
} from './lib/live_run.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_HTML_PATH = path.join(__dirname, 'ui', 'settings.html');
const HUD_HTML_PATH = path.join(__dirname, 'ui', 'hud.html');
const APP_URI = 'ui://orzic-router/settings.html';
const HUD_URI = 'ui://orzic-router/hud.html';
const DATA_DIR = resolveDataDir(parseDataDirFromArgv());

const PROTOCOL_VERSION = '2025-03-26';
const ROLE_NAMES = ['scout', 'sonic', 'task', 'architect', 'reviewer', 'security'];
const UI_SESSION_TOKEN = crypto.randomBytes(16).toString('hex');
const REVEAL_RATE_LIMIT_WINDOW_MS = 60_000;
const REVEAL_RATE_LIMIT_MAX = 15;
const revealTimestamps = [];
const REFRESH_CONCURRENCY = 5;

function tryValidateBaseUrl(rawUrl) {
  try {
    return { ok: true, value: validateExternalBaseUrl(rawUrl) };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const count = Math.min(limit, items.length);
  const workers = Array.from({ length: count }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

const TOOLS = [
  {
    name: 'orzic_orchestration_hud',
    title: 'Orzic Orchestration HUD',
    description: '在对话内渲染实时液态玻璃编排状态舱（展示六角色实时状态、外部 0 额度与耗时进度）。参数全部可选。',
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: { type: 'string', maxLength: 200, description: '当前对话 ID（可选，默认 default）。' },
        phase: { type: 'string', maxLength: 200, description: '当前编排阶段短标签（可选）。' },
        activeRole: { type: 'string', enum: ['supervisor', ...ROLE_NAMES], description: '当前活跃角色（可选：supervisor/scout/sonic/task/reviewer/security/architect）。' },
        taskTitle: { type: 'string', maxLength: 200, description: '简短任务标题（可选）。' },
      },
    },
    _meta: {
      ui: { resourceUri: HUD_URI },
      'com.google.antigravity/ui': { scrollable: false },
    },
  },
  {
    name: 'orzic_router_open_panel',
    title: 'Orzic Router',
    description: '打开 Orzic Router 主管编排配置面板，可配置六角色模型与思考强度、严格门禁、外部服务商与查看编排日志。',
    inputSchema: { type: 'object', properties: {} },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Orzic Router' },
          { type: 'global', title: 'Orzic Router' },
        ],
      },
    },
  },
  {
    name: 'orzic_router_status',
    title: 'Orzic Router Status',
    description: '查看当前主管编排态开关、严格门禁状态、六角色模型与思考强度配置、外部服务商 Key 状态与最近日志。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'orzic_router_list_models',
    title: 'List Available Models',
    description: '列出 Antigravity 可选模型及支持的思考强度档位（以及已缓存的外部模型列表）。',
    inputSchema: {
      type: 'object',
      properties: {
        forceRefresh: { type: 'boolean', description: '是否强制重新运行 `agy models` 刷新目录。' },
      },
    },
  },
  {
    name: 'orzic_router_set_role',
    title: 'Set Role Model & Effort',
    description: '修改单个角色（scout/sonic/task/architect/reviewer/security）的启用状态、供应商后端、模型与思考强度。',
    inputSchema: {
      type: 'object',
      required: ['role'],
      properties: {
        role: { type: 'string', enum: ROLE_NAMES },
        enabled: { type: 'boolean' },
        backend: { type: 'string', enum: ['subagent', 'external', 'off'], description: 'subagent（Antigravity 原生）| external（外部服务商）| off（仅 reviewer/security）' },
        policy: { type: 'string', enum: ['on_risk', 'always'], description: 'security 触发策略' },
        providerId: { type: 'string' },
        model: { type: 'string' },
        reasoningEffort: { type: 'string', enum: ['', 'low', 'medium', 'high', 'xhigh'], description: '外部模型推理强度' },
        modelFamily: { type: 'string' },
        effort: { type: 'string', description: 'Antigravity 用 Low/Medium/High/XHigh；外部兼容用 off/low/medium/high/xhigh。' },
        agyEffort: { type: 'string' },
        customModelLabel: { type: 'string' },
        timeoutMs: { type: 'number' },
        maxReworkRounds: { type: 'number' },
        minSeverity: { type: 'string', description: 'reviewer: P0|P1；security: critical|high' },
      },
    },
  },
  {
    name: 'orzic_router_set_switches',
    title: 'Toggle Orchestration Switches',
    description: '切换主管编排态开关：enabled、strictSupervisor、showBanner、liveHud、autoReviewOnStop、nativeModeCoop、conciseVisualMode、gitCheckpoints、excludedProjects、reviewerBackend、securityBackend、securityPolicy、maxReworkRounds。',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        strictSupervisor: { type: 'boolean' },
        showBanner: { type: 'boolean' },
        liveHud: { type: 'boolean' },
        autoReviewOnStop: { type: 'boolean' },
        nativeModeCoop: { type: 'boolean' },
        conciseVisualMode: { type: 'boolean' },
        gitCheckpoints: { type: 'boolean' },
        excludedProjects: {
          type: 'array',
          items: { type: 'string' },
          description: '免编排项目名单（文件夹名或完整路径，如 ["微信"]）',
        },
        reviewerBackend: { type: 'string', enum: ['subagent', 'external', 'off'] },
        securityBackend: { type: 'string', enum: ['subagent', 'external', 'off'] },
        securityPolicy: { type: 'string', enum: ['on_risk', 'always'] },
        maxReworkRounds: { type: 'number' },
      },
    },
  },
  {
    name: 'orzic_checkpoint',
    title: 'Git Checkpoint (Zero-Copy)',
    description: '在 Git 仓库创建、列出、安全恢复或清理轻量零拷贝回退点（基于 refs/orzic-checkpoints/*，不复制文件夹、不污染 git stash list、不改写 HEAD）。',
    inputSchema: {
      type: 'object',
      required: ['action', 'cwd'],
      properties: {
        action: { type: 'string', enum: ['create', 'list', 'restore', 'prune'], description: '操作类型：create | list | restore | prune' },
        cwd: { type: 'string', description: 'Git 工作区绝对路径（必填，拒绝系统/敏感目录）。' },
        label: { type: 'string', description: 'create 时的简短标签（单行 ≤ 80 字符）。' },
        checkpointId: { type: 'string', description: 'restore 时的目标存档点 ID。' },
        keep: { type: 'number', description: `prune 时保留的最近数量（0 到 ${MAX_CHECKPOINTS} 之间的整数，必填）。` },
        confirmClearAll: { type: 'boolean', description: 'prune 且 keep=0 清空全部回退点时必须设为 true。' },
      },
    },
  },
  {
    name: 'orzic_delegate_review',
    title: 'Delegate Code Review (External)',
    description: '使用配置的外部便宜模型对工作区 git diff 做独立只读代码验收（0 Antigravity 额度），并标记该 diff 已验收以免 Stop Hook 重复审查。',
    inputSchema: {
      type: 'object',
      required: ['cwd', 'requestSummary'],
      properties: {
        cwd: { type: 'string', description: 'Git 工作区绝对路径。' },
        requestSummary: { type: 'string', description: '原始需求摘要。' },
        conversationId: { type: 'string', description: '可选，用于给该会话标记 diff 已验收。' },
      },
    },
  },
  {
    name: 'orzic_delegate_audit',
    title: 'Delegate Security Audit (External)',
    description: '使用配置的外部便宜模型对工作区 git diff 做独立只读安全审计（0 Antigravity 额度）。',
    inputSchema: {
      type: 'object',
      required: ['cwd', 'requestSummary'],
      properties: {
        cwd: { type: 'string', description: 'Git 工作区绝对路径。' },
        requestSummary: { type: 'string', description: '原始需求摘要。' },
        scopeHint: { type: 'string', description: '可选，重点审计模块或风险点。' },
        conversationId: { type: 'string' },
      },
    },
  },
  {
    name: 'orzic_delegate_role',
    title: 'Delegate Role Execution (External)',
    description: '使用配置的外部服务商模型执行指定角色（scout/sonic/task/architect 多步工具代理，或 reviewer/security 验收/审计，0 Antigravity 额度）。',
    inputSchema: {
      type: 'object',
      required: ['role', 'prompt', 'cwd'],
      properties: {
        role: { type: 'string', enum: ROLE_NAMES },
        prompt: { type: 'string', description: '要执行的任务或评审说明。' },
        cwd: { type: 'string', description: '工作区绝对路径（必填，严禁系统/敏感目录）。' },
        context: { type: 'string', description: '可选附加上下文或重点审计范围。' },
        providerId: { type: 'string', description: '可选覆盖服务商 ID。' },
        model: { type: 'string', description: '可选覆盖外部模型 ID。' },
        maxSteps: { type: 'number', description: '可选多步工具代理最大步数（1-24）。' },
        conversationId: { type: 'string', description: '可选，用于给 reviewer/security 标记 diff 已验收，避免 Stop Hook 重复审查。' },
      },
    },
  },
  {
    name: 'orzic_delegate_external',
    title: 'Delegate General Task (External)',
    description: '将纯文本摘要、草拟、翻译或轻量分析外包给用户配置的外部便宜模型（0 Antigravity 额度）。',
    inputSchema: {
      type: 'object',
      required: ['task'],
      properties: {
        task: { type: 'string', description: '要外包完成的任务说明。' },
        context: { type: 'string', description: '可选参考上下文。' },
        providerId: { type: 'string' },
        model: { type: 'string' },
        effort: { type: 'string', enum: ['off', 'low', 'medium', 'high'] },
      },
    },
  },
  // ── App-only tools (hidden from model, callable by SEP-1865 UI) ──
  {
    name: 'orzic_app_get_state',
    title: 'Get App State',
    description: 'App-only: get sanitized config, model catalog, and recent logs.',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'orzic_app_save_config',
    title: 'Save App Config',
    description: 'App-only: save full config while preserving masked secrets.',
    inputSchema: { type: 'object', properties: { config: { type: 'object' } } },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'orzic_app_refresh_catalog',
    title: 'Refresh Model Catalog',
    description: 'App-only: force-refresh `agy models` cache and sync external provider /models.',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'orzic_app_reveal_provider_key',
    title: 'Reveal Provider API Key',
    description: 'App-only: read stored API key for a single provider for UI reveal.',
    inputSchema: {
      type: 'object',
      required: ['providerId', 'uiToken'],
      properties: {
        providerId: { type: 'string' },
        uiToken: { type: 'string' },
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'orzic_app_test_provider',
    title: 'Test External Provider',
    description: 'App-only: test connectivity to an OpenAI-compatible provider and fetch /models.',
    inputSchema: {
      type: 'object',
      required: ['providerId'],
      properties: {
        providerId: { type: 'string' },
        override: { type: 'object' },
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'orzic_app_preview_orchestration',
    title: 'Preview Orchestration',
    description: 'App-only: dry-run the orchestration banner and directive for a sample input.',
    inputSchema: {
      type: 'object',
      required: ['prompt'],
      properties: {
        prompt: { type: 'string' },
        nativeMode: { type: 'string', enum: ['normal', 'goal', 'swarm', 'orchestrator'] },
        cwd: { type: 'string' },
        workspacePath: { type: 'string' },
        workspacePaths: { type: 'array', items: { type: 'string' } },
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'orzic_app_get_live_run',
    title: 'Get Live Orchestration Run',
    description: 'App-only: poll sanitized 6-role live orchestration snapshot for the inline HUD.',
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: { type: 'string' },
      },
    },
    _meta: { ui: { visibility: ['app'] } },
  },
];

function buildUiState(forceRefresh = false) {
  const config = loadConfig(DATA_DIR);
  const catalog = getAntigravityCatalog(DATA_DIR, { forceRefresh });
  const logs = readRecentLogs(DATA_DIR, 25);
  return {
    dataDir: DATA_DIR,
    config: sanitizeConfigForUi(config),
    catalog,
    logs,
  };
}

function describeRoleSummary(roleKey, roleCfg, cfg, catalog) {
  const isGate = roleKey === 'reviewer' || roleKey === 'security';
  if (!roleCfg || roleCfg.enabled === false || roleCfg.backend === 'off') {
    return '关闭';
  }
  if (roleCfg.backend === 'external') {
    const prov = getProviderById(cfg, roleCfg.providerId);
    const provLabel = prov?.name || roleCfg.providerId || 'external';
    const model = roleCfg.model || prov?.defaultModel || prov?.cachedModels?.[0] || '?';
    const eff = roleCfg.reasoningEffort || (roleCfg.effort && roleCfg.effort !== 'off' ? roleCfg.effort : '');
    return `外部 ${provLabel} / ${model}${eff ? ` (${eff})` : ''}`;
  }
  const agyModel = isGate
    ? resolveReviewSubagentModelString(roleCfg, catalog.models)
    : resolveSubagentModelString(roleCfg, catalog.models);
  return `Antigravity ${agyModel}`;
}

function buildModelSummaryText(cfg, catalog) {
  const o = cfg.orchestration;
  const rev = cfg.roles.reviewer;
  const sec = cfg.roles.security;
  const lines = [
    `Orzic Router v2.0 · 编排态：${o.enabled ? '已启用' : '已关闭'} · 严格门禁：${o.strictSupervisor ? '开启（禁主管直改源码）' : '关闭'} · 对话内液态 HUD：${o.liveHud !== false ? '开' : '关'} · 兜底文字条：${o.showBanner ? '显示' : '隐藏'} · Stop 兜底验收：${o.autoReviewOnStop ? '开' : '关'}`,
    `协同与体验开关：原生模式协同=${o.nativeModeCoop !== false ? '开' : '关'} · 视觉验收简洁汇报=${o.conciseVisualMode !== false ? '开' : '关'} · 轻量 Git 回退点=${o.gitCheckpoints !== false ? '开' : '关'}`,
    `免编排项目：${Array.isArray(o.excludedProjects) && o.excludedProjects.length > 0 ? o.excludedProjects.join('、') : '无'}`,
    '',
    '六角色配置：',
    `- scout（侦察调研）：${describeRoleSummary('scout', cfg.roles.scout, cfg, catalog)}`,
    `- sonic（极速机械手）：${describeRoleSummary('sonic', cfg.roles.sonic, cfg, catalog)}`,
    `- task（主力执行员）：${describeRoleSummary('task', cfg.roles.task, cfg, catalog)}`,
    `- architect（深度顾问）：${describeRoleSummary('architect', cfg.roles.architect, cfg, catalog)}`,
    `- reviewer（独立验收）：${describeRoleSummary('reviewer', rev, cfg, catalog)} · max=${rev.maxReworkRounds}轮 · ${rev.minSeverity}`,
    `- security（安全审计）：${describeRoleSummary('security', sec, cfg, catalog)} · 策略=${sec.policy} · ${sec.minSeverity}`,
    '',
    '外部服务商：',
    ...cfg.providers.map((p) => {
      const count = new Set([p.defaultModel, ...(p.cachedModels || [])].filter(Boolean)).size;
      return `- ${p.id} (${p.name})：${p.baseUrl} · ${count} 个模型 · Key=${p.keyConfigured ? '已就绪' : '未配置'}`;
    }),
  ];
  return lines.join('\n');
}

function okResult(text, structuredContent = undefined) {
  const res = { content: [{ type: 'text', text }] };
  if (structuredContent !== undefined) res.structuredContent = structuredContent;
  return res;
}

function errResult(message) {
  return { isError: true, content: [{ type: 'text', text: String(message) }] };
}

async function handleToolCall(name, args = {}) {
  switch (name) {
    case 'orzic_orchestration_hud': {
      const cfg = loadConfig(DATA_DIR);
      const conversationId = String(args?.conversationId || 'default').trim().slice(0, 200) || 'default';
      const phase = typeof args?.phase === 'string' ? args.phase.trim().slice(0, 200) : '';
      const rawActiveRole = typeof args?.activeRole === 'string' ? args.activeRole.trim() : '';
      const activeRole = rawActiveRole === 'supervisor' || ROLE_NAMES.includes(rawActiveRole) ? rawActiveRole : '';
      const taskTitle = typeof args?.taskTitle === 'string' ? args.taskTitle.trim().slice(0, 200) : '';

      const existingRun = readLiveRun({ dataDir: DATA_DIR, conversationId, config: cfg });
      const preserveDone = existingRun.status === 'done' && !activeRole;
      const liveRun = updateLiveRole({
        dataDir: DATA_DIR,
        conversationId,
        config: cfg,
        role: activeRole || 'supervisor',
        state: preserveDone ? 'done' : 'running',
        phaseLabel: phase || undefined,
        taskTitle: taskTitle || undefined,
        detail: phase || taskTitle || (preserveDone ? '' : '展开实时编排舱'),
        bumpHudSeq: true,
      });

      const roleList = Object.values(liveRun.roles || {});
      const extCount = roleList.filter((r) => r.enabled && r.zeroQuota).length;
      const doneCount = roleList.filter((r) => r.status === 'done').length;
      const activeText = liveRun.activeRole ? `当前活跃：${liveRun.activeRole}` : `状态：${liveRun.status}`;
      const summary = `实时编排舱已就绪（${activeText} · 已完成 ${doneCount}/6 · 外部 0 额度 ${extCount} 角色）。`;
      return okResult(summary, { liveRun, hudSeq: liveRun.hudSeq });
    }
    case 'orzic_router_open_panel': {
      const cfg = sanitizeConfigForModel(loadConfig(DATA_DIR));
      const catalog = getAntigravityCatalog(DATA_DIR, { forceRefresh: false });
      return okResult(
        `已打开 Orzic Router 主管编排配置面板。\n${buildModelSummaryText(cfg, catalog)}`,
        { config: cfg, catalog },
      );
    }
    case 'orzic_router_status': {
      const cfg = loadConfig(DATA_DIR);
      const catalog = getAntigravityCatalog(DATA_DIR, { forceRefresh: false });
      const logs = readRecentLogs(DATA_DIR, 10);
      const safe = sanitizeConfigForModel(cfg);
      return okResult(buildModelSummaryText(safe, catalog), { config: safe, catalog, logs });
    }
    case 'orzic_router_list_models': {
      const catalog = getAntigravityCatalog(DATA_DIR, { forceRefresh: args?.forceRefresh === true });
      const cfg = loadConfig(DATA_DIR);
      const lines = [
        `Antigravity 模型目录（来源：${catalog.source}）：`,
        ...catalog.models.map((m) =>
          `- ${m.family}${m.efforts.length ? ` [${m.efforts.join(' / ')}]` : ''}${m.subagentSupported ? '' : '（仅主对话，暂不支持子代理）'}`,
        ),
        '',
        '外部服务商与模型列表：',
        ...cfg.providers.map((p) => {
          const allModels = [...new Set([p.defaultModel, ...(p.cachedModels || [])].filter(Boolean))];
          return `- ${p.name} (${p.id}) [${allModels.length} 个模型]：${allModels.join(', ') || '(未拉取)'}`;
        }),
      ];
      return okResult(lines.join('\n'), {
        antigravity: catalog,
        providers: sanitizeConfigForModel(cfg).providers,
      });
    }
    case 'orzic_router_set_role': {
      const role = String(args?.role || '').trim();
      if (!ROLE_NAMES.includes(role)) {
        return errResult(`未知角色 "${role}"，可选：${ROLE_NAMES.join(', ')}`);
      }
      const cfg = loadConfig(DATA_DIR);
      const patch = {};
      for (const key of [
        'enabled',
        'backend',
        'policy',
        'providerId',
        'model',
        'reasoningEffort',
        'modelFamily',
        'effort',
        'agyEffort',
        'customModelLabel',
        'timeoutMs',
        'maxReworkRounds',
        'minSeverity',
      ]) {
        if (args[key] !== undefined) patch[key] = args[key];
      }
      const mergedRole = { ...cfg.roles[role], ...patch };
      if (role === 'reviewer' || role === 'security') {
        if ((args.backend === 'subagent' || args.backend === 'external') && args.enabled === undefined) {
          mergedRole.enabled = true;
        } else if (args.backend === 'off' && args.enabled === undefined) {
          mergedRole.enabled = false;
        } else if (args.enabled === true && args.backend === undefined && cfg.roles[role]?.backend === 'off') {
          mergedRole.backend = 'subagent';
        }
      }
      if (args.effort !== undefined) {
        const rawEff = String(args.effort).trim();
        const isAgyEff = ['Low', 'Medium', 'High', 'XHigh'].includes(rawEff);
        if (role === 'reviewer' || role === 'security') {
          if (isAgyEff && args.agyEffort === undefined) {
            mergedRole.agyEffort = rawEff;
          } else if (!isAgyEff && args.reasoningEffort === undefined) {
            const lower = rawEff.toLowerCase();
            mergedRole.reasoningEffort = lower === 'off' ? '' : (['low', 'medium', 'high', 'xhigh'].includes(lower) ? lower : '');
          }
        } else if (!isAgyEff && args.reasoningEffort === undefined) {
          const lower = rawEff.toLowerCase();
          mergedRole.reasoningEffort = lower === 'off' ? '' : (['low', 'medium', 'high', 'xhigh'].includes(lower) ? lower : '');
        }
      }
      if (mergedRole.backend === 'external' && args.model === undefined) {
        const prov = getProviderById(cfg, mergedRole.providerId) || cfg.providers[0];
        if (prov) {
          mergedRole.providerId = prov.id;
          const known = new Set([prov.defaultModel, ...(prov.cachedModels || [])].filter(Boolean));
          if (!mergedRole.model || !known.has(mergedRole.model)) {
            mergedRole.model = prov.defaultModel || prov.cachedModels?.[0] || '';
          }
        }
      }
      const next = saveConfig(DATA_DIR, {
        ...cfg,
        roles: { ...cfg.roles, [role]: mergedRole },
      }, { preserveMaskedKeys: true });
      const catalog = getAntigravityCatalog(DATA_DIR, { forceRefresh: false });
      const safe = sanitizeConfigForModel(next);
      return okResult(`已更新角色 ${role}。\n${buildModelSummaryText(safe, catalog)}`, { config: safe });
    }
    case 'orzic_router_set_switches': {
      const cfg = loadConfig(DATA_DIR);
      const orchPatch = {};
      for (const k of [
        'enabled',
        'strictSupervisor',
        'showBanner',
        'liveHud',
        'autoReviewOnStop',
        'nativeModeCoop',
        'conciseVisualMode',
        'gitCheckpoints',
      ]) {
        if (typeof args?.[k] === 'boolean') orchPatch[k] = args[k];
      }
      let rejectedExclusions = [];
      if (Array.isArray(args?.excludedProjects)) {
        const { valid, rejected } = partitionExcludedProjects(args.excludedProjects);
        if (args.excludedProjects.length > 0 && valid.length === 0) {
          const details = rejected.map((r) => `${r.value || '(空)'}: ${r.reason}`).join('；');
          return errResult(`免编排项目名单校验失败，所有条目均被拒绝：${details}`);
        }
        orchPatch.excludedProjects = valid;
        rejectedExclusions = rejected;
      }
      const revPatch = {};
      if (args?.reviewerBackend !== undefined) {
        revPatch.backend = args.reviewerBackend;
        revPatch.enabled = args.reviewerBackend !== 'off';
      }
      if (args?.maxReworkRounds !== undefined) revPatch.maxReworkRounds = args.maxReworkRounds;
      const secPatch = {};
      if (args?.securityBackend !== undefined) {
        secPatch.backend = args.securityBackend;
        secPatch.enabled = args.securityBackend !== 'off';
      }
      if (args?.securityPolicy !== undefined) secPatch.policy = args.securityPolicy;
      const next = saveConfig(DATA_DIR, {
        ...cfg,
        orchestration: { ...cfg.orchestration, ...orchPatch },
        roles: {
          ...cfg.roles,
          reviewer: { ...cfg.roles.reviewer, ...revPatch },
          security: { ...cfg.roles.security, ...secPatch },
        },
      }, { preserveMaskedKeys: true });
      const catalog = getAntigravityCatalog(DATA_DIR, { forceRefresh: false });
      const safe = sanitizeConfigForModel(next);
      const warnText = rejectedExclusions.length > 0
        ? `\n⚠️ 以下过宽或无效的免编排条目已忽略：${rejectedExclusions.map((r) => `${r.value || '(空)'}（${r.reason}）`).join('、')}`
        : '';
      return okResult(`已更新编排开关。${warnText}\n${buildModelSummaryText(safe, catalog)}`, {
        config: safe,
        ...(rejectedExclusions.length > 0 ? { rejectedExcludedProjects: rejectedExclusions } : {}),
      });
    }
    case 'orzic_delegate_review': {
      const cwd = String(args?.cwd || '').trim();
      const requestSummary = String(args?.requestSummary || '').trim();
      const conversationId = String(args?.conversationId || '').trim();
      const liveConvId = conversationId || 'default';
      const cfg = loadConfig(DATA_DIR);
      const changes = collectGitChanges(cwd);
      if (!changes.isGit) return errResult(`目录不是 Git 仓库：${cwd}`);
      if (!changes.hasChanges) return okResult('工作区无未提交改动，无需验收。', { skipped: true, verdict: 'PASS', findings: [] });
      const revProv = getProviderById(cfg, cfg.roles?.reviewer?.providerId);
      const t0 = Date.now();
      updateLiveRole({
        dataDir: DATA_DIR,
        conversationId: liveConvId,
        config: cfg,
        role: 'reviewer',
        state: 'running',
        providerName: revProv?.name || cfg.roles?.reviewer?.providerId || 'external',
        model: cfg.roles?.reviewer?.model || revProv?.defaultModel || '',
        zeroQuota: true,
        detail: '外部模型独立验收中',
        phaseLabel: '独立代码验收中',
      });
      const res = await reviewWithExternal({ prompt: requestSummary, changes, config: cfg });
      const dur = Math.max(0, Date.now() - t0);
      if (res.skipped) {
        updateLiveRole({
          dataDir: DATA_DIR,
          conversationId: liveConvId,
          config: cfg,
          role: 'reviewer',
          state: 'error',
          durationMs: dur,
          zeroQuota: true,
          detail: res.reason,
        });
        return errResult(`外部验收未执行：${res.reason}`);
      }
      updateLiveRole({
        dataDir: DATA_DIR,
        conversationId: liveConvId,
        config: cfg,
        role: 'reviewer',
        state: res.triggerRework ? 'rework' : 'done',
        durationMs: dur,
        model: res.model,
        providerName: res.provider,
        zeroQuota: true,
        detail: res.summary,
      });
      if (conversationId) markDiffReviewed(DATA_DIR, conversationId, changes.diffHash, 'review', changes.headSha);
      appendLog(DATA_DIR, {
        kind: 'review',
        conversationId: conversationId || 'mcp',
        backend: 'external-mcp',
        model: res.model,
        effort: res.effort,
        verdict: res.verdict,
        summary: res.summary,
        findingsCount: res.findings.length,
        diffHash: changes.diffHash.slice(0, 10),
      });
      const lines = [
        `验收结论：${res.verdict}（${res.provider}/${res.model}）— ${res.summary}`,
        ...(res.findings.length
          ? res.findings.map((f) => `- [${f.severity}] ${f.file ? `${f.file}: ` : ''}${f.message}`)
          : ['- 未发现问题']),
      ];
      return okResult(lines.join('\n'), { ...res, diffHash: changes.diffHash });
    }
    case 'orzic_delegate_audit': {
      const cwd = String(args?.cwd || '').trim();
      const requestSummary = String(args?.requestSummary || '').trim();
      const scopeHint = String(args?.scopeHint || '').trim();
      const conversationId = String(args?.conversationId || '').trim();
      const liveConvId = conversationId || 'default';
      const cfg = loadConfig(DATA_DIR);
      const changes = collectGitChanges(cwd);
      if (!changes.isGit) return errResult(`目录不是 Git 仓库：${cwd}`);
      if (!changes.hasChanges) return okResult('工作区无未提交改动，无需安全审计。', { skipped: true, verdict: 'PASS', findings: [] });
      const secProv = getProviderById(cfg, cfg.roles?.security?.providerId);
      const t0 = Date.now();
      updateLiveRole({
        dataDir: DATA_DIR,
        conversationId: liveConvId,
        config: cfg,
        role: 'security',
        state: 'running',
        providerName: secProv?.name || cfg.roles?.security?.providerId || 'external',
        model: cfg.roles?.security?.model || secProv?.defaultModel || '',
        zeroQuota: true,
        detail: '外部模型独立安全审计中',
        phaseLabel: '独立安全审计中',
      });
      const res = await auditWithExternal({ prompt: requestSummary, changes, config: cfg, scopeHint });
      const dur = Math.max(0, Date.now() - t0);
      if (res.skipped) {
        updateLiveRole({
          dataDir: DATA_DIR,
          conversationId: liveConvId,
          config: cfg,
          role: 'security',
          state: 'error',
          durationMs: dur,
          zeroQuota: true,
          detail: res.reason,
        });
        return errResult(`外部安全审计未执行：${res.reason}`);
      }
      updateLiveRole({
        dataDir: DATA_DIR,
        conversationId: liveConvId,
        config: cfg,
        role: 'security',
        state: res.triggerRework ? 'rework' : 'done',
        durationMs: dur,
        model: res.model,
        providerName: res.provider,
        zeroQuota: true,
        detail: res.summary,
      });
      if (conversationId) markDiffReviewed(DATA_DIR, conversationId, changes.diffHash, 'audit');
      appendLog(DATA_DIR, {
        kind: 'audit',
        conversationId: conversationId || 'mcp',
        backend: 'external-mcp',
        model: res.model,
        effort: res.effort,
        verdict: res.verdict,
        summary: res.summary,
        findingsCount: res.findings.length,
        diffHash: changes.diffHash.slice(0, 10),
      });
      const lines = [
        `安全审计结论：${res.verdict}（${res.provider}/${res.model}）— ${res.summary}`,
        ...(res.findings.length
          ? res.findings.map((f) => `- [${f.severity}] ${f.file ? `${f.file}: ` : ''}${f.cwe ? `(${f.cwe}) ` : ''}${f.message}${f.remediation ? `｜建议：${f.remediation}` : ''}`)
          : ['- 未发现实证安全风险']),
      ];
      return okResult(lines.join('\n'), { ...res, diffHash: changes.diffHash });
    }
    case 'orzic_delegate_role': {
      const role = String(args?.role || '').trim();
      if (!ROLE_NAMES.includes(role)) {
        return errResult(`未知角色 "${role}"，可选：${ROLE_NAMES.join(', ')}`);
      }
      const prompt = String(args?.prompt || '').trim();
      if (!prompt) return errResult('缺少 prompt 参数');
      let safeCwd;
      try {
        safeCwd = assertSafeWorkspaceCwd(args?.cwd, DATA_DIR);
      } catch (cwdErr) {
        return errResult(cwdErr?.message || String(cwdErr));
      }
      const context = String(args?.context || '').trim();
      const conversationId = String(args?.conversationId || '').trim();
      const liveConvId = conversationId || 'default';
      const cfg = loadConfig(DATA_DIR);
      const roleCfg = cfg.roles[role];
      const hasExplicitProvider = Boolean(args?.providerId && String(args.providerId).trim());
      if ((role === 'reviewer' || role === 'security') && (roleCfg?.enabled === false || roleCfg?.backend === 'off') && !hasExplicitProvider) {
        return errResult(`角色 ${role} 当前已关闭，请先在 Orzic Router 启用或显式指定 providerId`);
      }
      const providerId = String(args?.providerId || roleCfg?.providerId || '').trim();
      const provider = getProviderById(cfg, providerId);
      if (!provider || !provider.baseUrl) {
        return errResult(`未找到外部服务商：${providerId || '(空)'}`);
      }
      const selectedModel = String(
        args?.model || roleCfg?.model || provider.defaultModel || provider.cachedModels?.[0] || '',
      ).trim();

      if (role === 'reviewer') {
        const changes = collectGitChanges(safeCwd);
        if (!changes.isGit) return errResult(`目录不是 Git 仓库：${safeCwd}`);
        if (!changes.hasChanges) return okResult('工作区无未提交改动，无需验收。', { skipped: true, verdict: 'PASS', findings: [] });
        const effCfg = {
          ...cfg,
          roles: {
            ...cfg.roles,
            reviewer: { ...roleCfg, enabled: true, backend: 'external', providerId: provider.id, model: selectedModel },
          },
        };
        const t0 = Date.now();
        updateLiveRole({
          dataDir: DATA_DIR,
          conversationId: liveConvId,
          config: cfg,
          role: 'reviewer',
          state: 'running',
          providerName: provider.name,
          model: selectedModel,
          zeroQuota: true,
          detail: `外部 ${provider.name}/${selectedModel} 验收中`,
        });
        const res = await reviewWithExternal({ prompt, changes, config: effCfg });
        const dur = Math.max(0, Date.now() - t0);
        if (res.skipped) {
          updateLiveRole({
            dataDir: DATA_DIR,
            conversationId: liveConvId,
            config: cfg,
            role: 'reviewer',
            state: 'error',
            durationMs: dur,
            zeroQuota: true,
            detail: res.reason,
          });
          return errResult(`外部验收未执行：${res.reason}`);
        }
        updateLiveRole({
          dataDir: DATA_DIR,
          conversationId: liveConvId,
          config: cfg,
          role: 'reviewer',
          state: res.triggerRework ? 'rework' : 'done',
          durationMs: dur,
          model: res.model,
          providerName: res.provider,
          zeroQuota: true,
          detail: res.summary,
        });
        if (conversationId) markDiffReviewed(DATA_DIR, conversationId, changes.diffHash, 'review', changes.headSha);
        appendLog(DATA_DIR, {
          kind: 'review',
          conversationId: conversationId || 'mcp-role',
          backend: 'external-mcp',
          model: res.model,
          effort: res.effort,
          verdict: res.verdict,
          summary: res.summary,
          findingsCount: res.findings.length,
          diffHash: changes.diffHash.slice(0, 10),
        });
        const lines = [
          `验收结论：${res.verdict}（${res.provider}/${res.model}）— ${res.summary}`,
          ...(res.findings.length
            ? res.findings.map((f) => `- [${f.severity}] ${f.file ? `${f.file}: ` : ''}${f.message}`)
            : ['- 未发现问题']),
        ];
        return okResult(lines.join('\n'), { ...res, diffHash: changes.diffHash });
      }

      if (role === 'security') {
        const changes = collectGitChanges(safeCwd);
        if (!changes.isGit) return errResult(`目录不是 Git 仓库：${safeCwd}`);
        if (!changes.hasChanges) return okResult('工作区无未提交改动，无需安全审计。', { skipped: true, verdict: 'PASS', findings: [] });
        const effCfg = {
          ...cfg,
          roles: {
            ...cfg.roles,
            security: { ...roleCfg, enabled: true, backend: 'external', providerId: provider.id, model: selectedModel },
          },
        };
        const t0 = Date.now();
        updateLiveRole({
          dataDir: DATA_DIR,
          conversationId: liveConvId,
          config: cfg,
          role: 'security',
          state: 'running',
          providerName: provider.name,
          model: selectedModel,
          zeroQuota: true,
          detail: `外部 ${provider.name}/${selectedModel} 审计中`,
        });
        const res = await auditWithExternal({ prompt, changes, config: effCfg, scopeHint: context });
        const dur = Math.max(0, Date.now() - t0);
        if (res.skipped) {
          updateLiveRole({
            dataDir: DATA_DIR,
            conversationId: liveConvId,
            config: cfg,
            role: 'security',
            state: 'error',
            durationMs: dur,
            zeroQuota: true,
            detail: res.reason,
          });
          return errResult(`外部安全审计未执行：${res.reason}`);
        }
        updateLiveRole({
          dataDir: DATA_DIR,
          conversationId: liveConvId,
          config: cfg,
          role: 'security',
          state: res.triggerRework ? 'rework' : 'done',
          durationMs: dur,
          model: res.model,
          providerName: res.provider,
          zeroQuota: true,
          detail: res.summary,
        });
        if (conversationId) markDiffReviewed(DATA_DIR, conversationId, changes.diffHash, 'audit');
        appendLog(DATA_DIR, {
          kind: 'audit',
          conversationId: conversationId || 'mcp-role',
          backend: 'external-mcp',
          model: res.model,
          effort: res.effort,
          verdict: res.verdict,
          summary: res.summary,
          findingsCount: res.findings.length,
          diffHash: changes.diffHash.slice(0, 10),
        });
        const lines = [
          `安全审计结论：${res.verdict}（${res.provider}/${res.model}）— ${res.summary}`,
          ...(res.findings.length
            ? res.findings.map((f) => `- [${f.severity}] ${f.file ? `${f.file}: ` : ''}${f.cwe ? `(${f.cwe}) ` : ''}${f.message}${f.remediation ? `｜建议：${f.remediation}` : ''}`)
            : ['- 未发现实证安全风险']),
        ];
        return okResult(lines.join('\n'), { ...res, diffHash: changes.diffHash });
      }

      const allConfiguredKeys = (cfg.providers || [])
        .map((p) => resolveProviderApiKey(p))
        .filter(Boolean);

      const t0 = Date.now();
      updateLiveRole({
        dataDir: DATA_DIR,
        conversationId: liveConvId,
        config: cfg,
        role,
        state: 'running',
        providerName: provider.name,
        model: selectedModel,
        zeroQuota: true,
        detail: `外部 ${provider.name}/${selectedModel} 执行中`,
      });

      const res = await runExternalRoleAgent({
        role,
        prompt,
        cwd: safeCwd,
        context,
        provider,
        model: selectedModel,
        reasoningEffort: roleCfg?.reasoningEffort || '',
        maxSteps: args?.maxSteps,
        dataDir: DATA_DIR,
        secretKeys: allConfiguredKeys,
      });
      const dur = Math.max(0, Date.now() - t0);
      const safeSummary = scrubSecrets(String(res.summary || ''), allConfiguredKeys).slice(0, 140);
      updateLiveRole({
        dataDir: DATA_DIR,
        conversationId: liveConvId,
        config: cfg,
        role,
        state: res.ok ? 'done' : 'error',
        durationMs: dur,
        providerName: res.providerName || provider.name,
        model: res.model || selectedModel,
        zeroQuota: true,
        detail: safeSummary || (res.ok ? `完成 (${res.steps}步)` : '执行失败'),
      });
      appendLog(DATA_DIR, {
        kind: 'external_role',
        role,
        providerId: res.providerId,
        providerName: res.providerName,
        model: res.model,
        steps: res.steps,
        toolCallsExecuted: res.toolCallsExecuted,
        changedFiles: res.changedFiles,
        ok: res.ok,
        summary: safeSummary,
      });
      if (!res.ok) {
        return errResult(res.summary);
      }
      const header = `[外部 ${role}] ${res.providerName}/${res.model} · steps=${res.steps} · tools=${res.toolCallsExecuted}${res.changedFiles.length ? ` · 修改=${res.changedFiles.join(', ')}` : ''}`;
      return okResult(`${header}\n\n${res.summary}`, res);
    }
    case 'orzic_delegate_external': {
      const task = String(args?.task || '').trim();
      const context = String(args?.context || '').trim();
      if (!task) return errResult('缺少 task 参数');
      const cfg = loadConfig(DATA_DIR);
      const provId = String(args?.providerId || cfg.roles.reviewer.providerId || 'deepseek').trim();
      const provider = getProviderById(cfg, provId);
      if (!provider || !provider.baseUrl) return errResult(`未找到服务商：${provId}`);
      const apiKey = resolveProviderApiKey(provider);
      if (!apiKey && !isLocalBaseUrl(provider.baseUrl)) {
        return errResult(`未配置 ${provider.name} API Key（可设置环境变量 ${provider.apiKeyEnv || 'API Key'}）`);
      }
      const model = String(args?.model || provider.defaultModel || '').trim();
      const effort = String(args?.effort || 'off').trim();
      const resp = await callChatCompletion({
        provider,
        apiKey,
        model,
        effort,
        timeoutMs: 25000,
        jsonMode: false,
        maxTokens: 1200,
        messages: [
          { role: 'system', content: '你是主管委派的外部辅助助手。用简洁、准确的简体中文完成任务，不要编造未提供的事实。' },
          { role: 'user', content: context ? `任务：${task}\n\n上下文：\n${context}` : task },
        ],
      });
      const secretKeys = collectSecretKeys(cfg);
      appendLog(DATA_DIR, {
        kind: 'external',
        conversationId: 'mcp',
        model: resp.model,
        effort,
        summary: scrubSecrets(task, secretKeys).slice(0, 80),
      });
      return okResult(resp.content, { model: resp.model, provider: provider.name, usage: resp.usage });
    }
    case 'orzic_checkpoint': {
      const cfg = loadConfig(DATA_DIR);
      if (cfg.orchestration?.gitCheckpoints === false) {
        return errResult('轻量 Git 回退点（gitCheckpoints）当前已关闭，请在 Orzic Router 面板开启后再使用。');
      }
      const action = String(args?.action || '').trim();
      const cwd = String(args?.cwd || '').trim();
      if (!['create', 'list', 'restore', 'prune'].includes(action)) {
        return errResult(`未知 checkpoint action："${action}"，可选：create | list | restore | prune`);
      }
      if (!cwd) return errResult('缺少工作区绝对路径 cwd');
      try {
        if (action === 'create') {
          const res = createCheckpoint({ cwd, dataDir: DATA_DIR, label: args?.label || '' });
          if (res.skipped) return okResult(res.reason, res);
          appendLog(DATA_DIR, {
            kind: 'checkpoint',
            action: 'create',
            id: res.id,
            label: res.label,
            shortSha: res.sha,
            checkpointKind: res.kind,
          });
          return okResult(
            `已创建轻量回退点 ${res.id}（${res.kind} @ ${res.sha}，共 ${res.total} 个）：${res.label}`,
            res,
          );
        }
        if (action === 'list') {
          const res = listCheckpoints({ cwd, dataDir: DATA_DIR });
          if (res.skipped) return okResult(res.reason, res);
          const text = res.checkpoints.length === 0
            ? '当前仓库暂无 Orzic 回退点。'
            : res.checkpoints
                .map((c, i) => `${i + 1}. ${c.id} [${c.kind} @ ${c.shortSha}] ${c.label} (${c.createdAt})`)
                .join('\n');
          return okResult(text, res);
        }
        if (action === 'restore') {
          const res = restoreCheckpoint({ cwd, dataDir: DATA_DIR, checkpointId: args?.checkpointId });
          if (res.skipped) return okResult(res.reason, res);
          appendLog(DATA_DIR, {
            kind: 'checkpoint',
            action: 'restore',
            id: res.restoredId,
            safetyCheckpointId: res.safetyCheckpointId,
            shortSha: res.shortSha,
          });
          return okResult(
            `已安全恢复到回退点 ${res.restoredId}（@${res.shortSha}，范围：${res.scope}），并自动保留恢复前保护点 ${res.safetyCheckpointId}（${res.note}）。`,
            res,
          );
        }
        if (
          typeof args?.keep !== 'number' ||
          !Number.isInteger(args.keep) ||
          args.keep < 0 ||
          args.keep > MAX_CHECKPOINTS
        ) {
          return errResult(`参数 keep 必须是 0 到 ${MAX_CHECKPOINTS} 之间的整数`);
        }
        if (args.keep === 0 && args?.confirmClearAll !== true) {
          return errResult('清空全部回退点（keep=0）需要显式传入 confirmClearAll: true');
        }
        const keep = args.keep;
        const res = pruneCheckpoints({ cwd, dataDir: DATA_DIR, keep });
        if (res.skipped) return okResult(res.reason, res);
        appendLog(DATA_DIR, {
          kind: 'checkpoint',
          action: 'prune',
          id: `keep=${keep}`,
          removed: res.removed,
          remaining: res.remaining,
        });
        return okResult(`已清理 ${res.removed} 个旧回退点，剩余 ${res.remaining} 个。`, res);
      } catch (err) {
        return errResult(sanitizeUpstreamError(err?.message || String(err)));
      }
    }
    case 'orzic_app_get_state': {
      return okResult('ok', buildUiState(false));
    }
    case 'orzic_app_save_config': {
      const incoming = args?.config;
      if (!incoming || typeof incoming !== 'object') return errResult('缺少 config 对象');
      saveConfig(DATA_DIR, incoming, { preserveMaskedKeys: true });
      return okResult('saved', buildUiState(false));
    }
    case 'orzic_app_refresh_catalog': {
      const snapshot = loadConfig(DATA_DIR);
      const targets = (snapshot.providers || []).filter((p) => Boolean(String(p.baseUrl || '').trim()));

      const rawResults = await mapWithConcurrency(targets, REFRESH_CONCURRENCY, async (p) => {
        const checked = tryValidateBaseUrl(p.baseUrl);
        if (!checked.ok) {
          return {
            id: p.id,
            name: p.name,
            ok: false,
            count: 0,
            error: sanitizeUpstreamError(checked.error),
            normalizedUrl: '',
          };
        }
        const apiKey = resolveProviderApiKey(p);
        try {
          const models = await fetchExternalModels(p, apiKey, 6000);
          return {
            id: p.id,
            name: p.name,
            ok: true,
            count: models.length,
            models,
            normalizedUrl: checked.value.url,
          };
        } catch (err) {
          return {
            id: p.id,
            name: p.name,
            ok: false,
            count: 0,
            error: sanitizeUpstreamError(err?.message || String(err), apiKey),
            normalizedUrl: checked.value.url,
          };
        }
      });

      const resultById = new Map(rawResults.map((r) => [r.id, r]));
      const latest = loadConfig(DATA_DIR);
      let anyUpdated = false;
      const updatedProviders = (latest.providers || []).map((p) => {
        const { apiKey: _omitApiKey, ...safeProv } = p;
        const r = resultById.get(p.id);
        if (!r || !r.ok || !Array.isArray(r.models) || r.models.length === 0) {
          return safeProv;
        }
        const currentCheck = tryValidateBaseUrl(p.baseUrl);
        if (!currentCheck.ok || currentCheck.value.url !== r.normalizedUrl) {
          return safeProv;
        }
        anyUpdated = true;
        return { ...safeProv, cachedModels: r.models };
      });
      if (anyUpdated) {
        saveConfig(DATA_DIR, { ...latest, providers: updatedProviders }, { preserveMaskedKeys: true });
      }

      const externalRefresh = rawResults.map(({ id, name, ok, count, error }) =>
        ok ? { id, name, ok, count } : { id, name, ok, count, error },
      );
      const uiState = buildUiState(true);
      return okResult('refreshed', { ...uiState, externalRefresh });
    }
    case 'orzic_app_reveal_provider_key': {
      const uiToken = String(args?.uiToken || '');
      const tokBuf = Buffer.from(uiToken, 'utf8');
      const expBuf = Buffer.from(UI_SESSION_TOKEN, 'utf8');
      if (!uiToken || tokBuf.length !== expBuf.length || !crypto.timingSafeEqual(tokBuf, expBuf)) {
        return errResult('拒绝访问：UI 会话令牌无效');
      }
      const now = Date.now();
      while (revealTimestamps.length > 0 && now - revealTimestamps[0] > REVEAL_RATE_LIMIT_WINDOW_MS) {
        revealTimestamps.shift();
      }
      if (revealTimestamps.length >= REVEAL_RATE_LIMIT_MAX) {
        return errResult('查看密钥过于频繁，请稍后再试');
      }
      revealTimestamps.push(now);

      const providerId = String(args?.providerId || '').trim();
      if (!providerId) return errResult('缺少 providerId');
      const cfg = loadConfig(DATA_DIR);
      const provider = getProviderById(cfg, providerId);
      if (!provider) return errResult(`未找到服务商：${providerId}`);
      const trimmedKey = typeof provider.apiKey === 'string' ? provider.apiKey.trim() : '';
      const hasApiKey = Boolean(trimmedKey);
      const apiKey = hasApiKey ? trimmedKey : '';
      appendLog(DATA_DIR, { kind: 'reveal_key', providerId });
      return okResult('ok', { ok: true, providerId, hasApiKey, apiKey });
    }
    case 'orzic_app_test_provider': {
      const providerId = String(args?.providerId || '').trim();
      const cfg = loadConfig(DATA_DIR);
      const existing = getProviderById(cfg, providerId);
      const override = args?.override && typeof args.override === 'object' ? args.override : {};

      const candidateBaseUrl = String(override.baseUrl ?? existing?.baseUrl ?? '').trim();
      const testedUrl = validateExternalBaseUrl(candidateBaseUrl);
      const existingChecked = existing?.baseUrl ? tryValidateBaseUrl(existing.baseUrl) : { ok: false };
      const sameOrigin = Boolean(existingChecked.ok && existingChecked.value.origin === testedUrl.origin);

      const rawOverrideKey = typeof override.apiKey === 'string' ? override.apiKey.trim() : '';
      const hasExplicitOverrideKey = Boolean(
        rawOverrideKey && !rawOverrideKey.includes('••') && !rawOverrideKey.includes('...'),
      );

      const rawOverrideEnv = typeof override.apiKeyEnv === 'string' ? override.apiKeyEnv.trim() : '';
      const effectiveEnv = sameOrigin
        ? (hasExplicitOverrideKey
            ? ''
            : (override.apiKeyEnv !== undefined
                ? (isAllowedApiKeyEnv(rawOverrideEnv) ? rawOverrideEnv : '')
                : (existing?.apiKeyEnv || '')))
        : '';

      const effectiveKey = hasExplicitOverrideKey
        ? rawOverrideKey
        : sameOrigin
          ? (existing?.apiKey || '')
          : '';

      const provider = {
        id: providerId || override.id || 'custom',
        name: override.name || existing?.name || providerId,
        baseUrl: testedUrl.url,
        apiKeyEnv: effectiveEnv,
        apiKey: effectiveKey,
      };
      const apiKey = resolveProviderApiKey(provider);
      let models;
      try {
        models = await fetchExternalModels(provider, apiKey, 8000);
      } catch (err) {
        return errResult(sanitizeUpstreamError(err?.message || String(err), apiKey));
      }

      if (existing && models.length > 0) {
        const latest = loadConfig(DATA_DIR);
        const latestExisting = getProviderById(latest, providerId);
        const latestChecked = latestExisting?.baseUrl ? tryValidateBaseUrl(latestExisting.baseUrl) : { ok: false };
        if (latestExisting && latestChecked.ok && latestChecked.value.url === testedUrl.url) {
          const updatedProviders = latest.providers.map((p) => {
            const { apiKey: _omitApiKey, ...safeProv } = p;
            return p.id === providerId ? { ...safeProv, cachedModels: models } : safeProv;
          });
          saveConfig(DATA_DIR, { ...latest, providers: updatedProviders }, { preserveMaskedKeys: true });
        }
      }
      return okResult(`连通成功，拉取到 ${models.length} 个模型`, { ok: true, providerId, models, count: models.length });
    }
    case 'orzic_app_preview_orchestration': {
      const prompt = String(args?.prompt || '').trim();
      if (!prompt) return errResult('请输入要预览的对话句子');
      const cfg = loadConfig(DATA_DIR);
      const nativeMode = typeof args?.nativeMode === 'string' ? args.nativeMode.trim() : '';
      const cwd = String(args?.cwd || '').trim();
      const singleWp = String(args?.workspacePath || '').trim();
      const workspacePaths = Array.isArray(args?.workspacePaths)
        ? args.workspacePaths.map((s) => String(s || '').trim()).filter(Boolean)
        : [];
      if (singleWp && !workspacePaths.includes(singleWp)) {
        workspacePaths.push(singleWp);
      }
      const effectiveCwd = cwd || singleWp || workspacePaths[0] || '';
      const isOrchPreview = cfg.orchestration?.nativeModeCoop !== false && nativeMode === 'orchestrator';
      const result = buildOrchestrationTurn({
        prompt,
        cwd: effectiveCwd,
        workspacePaths,
        conversationId: 'preview',
        modelName: isOrchPreview ? 'Orchestrator (Neon)' : 'Gemini Neon (High)',
        nativeMode,
        config: cfg,
        dataDir: DATA_DIR,
        dryRun: true,
      });
      return okResult(result.userBannerMarkdown, result);
    }
    case 'orzic_app_get_live_run': {
      const conversationId = String(args?.conversationId || 'default').trim() || 'default';
      const cfg = loadConfig(DATA_DIR);
      const { liveRun, notFound, readError } = readLiveRunWithMeta({ dataDir: DATA_DIR, conversationId, config: cfg });
      if (!notFound && !readError && Array.isArray(liveRun.pendingSubagents) && liveRun.pendingSubagents.length > 0) {
        const synced = syncLiveRunFromTranscriptsWithMeta({ dataDir: DATA_DIR, conversationId, config: cfg });
        return okResult('ok', {
          liveRun: synced.liveRun,
          notFound: Boolean(synced.notFound),
          readError: Boolean(synced.readError || synced.syncError),
        });
      }
      return okResult('ok', { liveRun, notFound, readError });
    }
    default:
      return errResult(`未知工具：${name}`);
  }
}

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}
function reply(id, result) {
  send({ jsonrpc: '2.0', id, result });
}
function replyError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;
  if (id === undefined || id === null) return;
  try {
    switch (method) {
      case 'initialize': {
        const clientVersion = typeof params?.protocolVersion === 'string' ? params.protocolVersion : PROTOCOL_VERSION;
        reply(id, {
          protocolVersion: clientVersion,
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: 'orzic-router', version: '2.0.0' },
        });
        return;
      }
      case 'ping':
        reply(id, {});
        return;
      case 'tools/list':
        reply(id, { tools: TOOLS });
        return;
      case 'tools/call': {
        const result = await handleToolCall(
          params?.name,
          params?.arguments && typeof params.arguments === 'object' ? params.arguments : {},
        );
        reply(id, result);
        return;
      }
      case 'resources/list':
        reply(id, {
          resources: [
            {
              uri: APP_URI,
              name: 'Orzic Router Settings',
              description: 'Visual configuration panel for Supervisor Orchestration mode and all 6 role models/efforts.',
              mimeType: 'text/html;profile=mcp-app',
              _meta: { ui: { prefersBorder: false } },
            },
            {
              uri: HUD_URI,
              name: 'Orzic Orchestration HUD',
              description: 'Inline liquid-glass live orchestration status HUD.',
              mimeType: 'text/html;profile=mcp-app',
              _meta: { ui: { prefersBorder: false } },
            },
          ],
        });
        return;
      case 'resources/read': {
        if (params?.uri === HUD_URI) {
          const hudHtml = fs.readFileSync(HUD_HTML_PATH, 'utf8');
          reply(id, {
            contents: [{
              uri: HUD_URI,
              mimeType: 'text/html;profile=mcp-app',
              text: hudHtml,
              _meta: { ui: { prefersBorder: false } },
            }],
          });
          return;
        }
        if (params?.uri !== APP_URI) {
          replyError(id, -32002, `Resource not found: ${params?.uri}`);
          return;
        }
        const rawHtml = fs.readFileSync(UI_HTML_PATH, 'utf8');
        const tokenMeta = `  <meta name="orzic-ui-token" content="${UI_SESSION_TOKEN}" />\n</head>`;
        const html = rawHtml.includes('</head>') ? rawHtml.replace('</head>', tokenMeta) : rawHtml;
        reply(id, {
          contents: [{
            uri: APP_URI,
            mimeType: 'text/html;profile=mcp-app',
            text: html,
            _meta: { ui: { prefersBorder: false } },
          }],
        });
        return;
      }
      default:
        replyError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    const safeMsg = sanitizeUpstreamError(err?.message || String(err));
    if (method === 'tools/call') reply(id, errResult(safeMsg));
    else replyError(id, -32603, safeMsg);
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try { parsed = JSON.parse(trimmed); } catch { return; }
  void handleMessage(parsed);
});
process.stdin.on('end', () => process.exit(0));
