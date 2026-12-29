import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

type ProviderUi = {
  id: string;
  name: string;
  baseUrl: string;
  apiKeyEnv: string;
  defaultModel: string;
  cachedModels: string[];
  hasApiKey?: boolean;
  hasEnvKey?: boolean;
  keyConfigured?: boolean;
  keySource?: string;
  apiKeyMasked?: string;
  apiKeyLength?: number;
  apiKey?: string;
  clearApiKey?: boolean;
};

type AgyModelInfo = {
  family: string;
  efforts: string[];
  subagentSupported?: boolean;
};

type RoleKey = 'scout' | 'sonic' | 'task' | 'architect' | 'reviewer' | 'security';

type RoleCfg = {
  enabled: boolean;
  backend: 'subagent' | 'external' | 'off';
  providerId: string;
  model: string;
  reasoningEffort: '' | 'low' | 'medium' | 'high' | 'xhigh';
  modelFamily: string;
  effort: string;
  agyEffort?: string;
  customModelLabel: string;
  timeoutMs?: number;
  maxReworkRounds?: number;
  minSeverity?: string;
  policy?: 'on_risk' | 'always';
};

type RouterConfig = {
  version: number;
  updatedAt: string | null;
  orchestration: {
    enabled: boolean;
    strictSupervisor: boolean;
    showBanner: boolean;
    liveHud: boolean;
    autoReviewOnStop: boolean;
    nativeModeCoop: boolean;
    conciseVisualMode: boolean;
    gitCheckpoints: boolean;
    directPhrases: string[];
    excludedProjects: string[];
  };
  providers: ProviderUi[];
  roles: Record<RoleKey, RoleCfg>;
};

type LogEntry = {
  at?: string;
  kind?: string;
  supervisor?: string;
  strict?: boolean;
  directOverride?: boolean;
  reviewer?: string;
  security?: string;
  promptPreview?: string;
  verdict?: string;
  summary?: string;
  backend?: string;
  model?: string;
  role?: string;
  providerId?: string;
  providerName?: string;
  steps?: number;
  ok?: boolean;
  action?: string;
  id?: string;
  label?: string;
  shortSha?: string;
  safetyCheckpointId?: string;
  removed?: number;
  remaining?: number;
};

const REASONING_EFFORTS = [
  { value: '', label: '默认不传' },
  { value: 'low', label: '低 (low)' },
  { value: 'medium', label: '中 (medium)' },
  { value: 'high', label: '高 (high)' },
  { value: 'xhigh', label: '极高 (xhigh)' },
];

const ALL_ROLE_KEYS: RoleKey[] = ['scout', 'sonic', 'task', 'architect', 'reviewer', 'security'];

const state: {
  tab: 'roles' | 'providers' | 'sim' | 'logs';
  loaded: boolean;
  dirty: boolean;
  saving: boolean;
  refreshing: boolean;
  savedLabel: string;
  dataDir: string;
  draft: RouterConfig | null;
  models: AgyModelInfo[];
  catalogSource: string;
  logs: LogEntry[];
  simPrompt: string;
  simMode: 'normal' | 'goal' | 'swarm' | 'orchestrator';
  simCwd: string;
  simBusy: boolean;
  simResult: any;
  testingProvider: string;
  revealingProvider: Record<string, boolean>;
  revealedKeys: Record<string, string>;
  showUnsavedKeys: Record<string, boolean>;
  revealEpoch: number;
  expandedModels: Record<string, boolean>;
  providerNotice: Record<string, { ok: boolean; msg: string }>;
  toast: { ok: boolean; msg: string } | null;
} = {
  tab: 'roles',
  loaded: false,
  dirty: false,
  saving: false,
  refreshing: false,
  savedLabel: '未加载',
  dataDir: '',
  draft: null,
  models: [],
  catalogSource: 'builtin',
  logs: [],
  simPrompt: '帮我把登录鉴权改造成支持刷新令牌并做好安全审计',
  simMode: 'normal',
  simCwd: '',
  simBusy: false,
  simResult: null,
  testingProvider: '',
  revealingProvider: {},
  revealedKeys: {},
  showUnsavedKeys: {},
  revealEpoch: 0,
  expandedModels: {},
  providerNotice: {},
  toast: null,
};

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let revealHideTimer: ReturnType<typeof setTimeout> | null = null;
const root = document.getElementById('app')!;
const app = new App({ name: 'Orzic Router', version: '2.0.0' }, {});

const STALE_DEFAULT_MODELS = new Set([
  'deepseek-chat',
  'deepseek-reasoner',
  'deepseek/deepseek-chat',
  'qwen2.5-coder:14b',
]);

const MAX_EXCLUDED_PROJECTS = 50;
const MAX_EXCLUDED_PROJECT_LEN = 200;
const BLOCKED_EXCLUDED_FOLDER_NAMES = new Set([
  'users',
  'home',
  'administrator',
  'admin',
  'desktop',
  'documents',
  'downloads',
  'windows',
  'system32',
  'program files',
  'program files (x86)',
  'appdata',
  'temp',
  'tmp',
  '.gemini',
  'antigravity',
  'brain',
  'scratch',
  'src',
  'lib',
  'app',
  'dist',
  'build',
  'node_modules',
]);

function validateExcludedProjectInput(raw: string): { ok: boolean; value: string; reason: string } {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]+/g, '').trim();
  if (!cleaned) return { ok: false, value: '', reason: '请输入项目名或完整路径' };
  if (cleaned.length > MAX_EXCLUDED_PROJECT_LEN) {
    return { ok: false, value: '', reason: `单条规则不能超过 ${MAX_EXCLUDED_PROJECT_LEN} 个字符` };
  }
  if (/^\.+$/.test(cleaned)) {
    return { ok: false, value: '', reason: '不能使用纯点号（. / ..）作为免编排规则' };
  }
  if (/^[a-z]:[\\/]*$/i.test(cleaned) || /^\/+$/.test(cleaned) || /^\\+$/.test(cleaned)) {
    return { ok: false, value: '', reason: '不能排除整个磁盘或根目录' };
  }
  const looksLikePath = cleaned.includes('/') || cleaned.includes('\\') || cleaned.includes(':') || /^file:\/\//i.test(cleaned);
  if (looksLikePath) {
    let norm = cleaned;
    if (/^file:\/\/localhost\//i.test(norm)) norm = norm.slice('file://localhost'.length);
    else if (/^file:\/\//i.test(norm)) norm = norm.slice('file://'.length);
    try { norm = decodeURIComponent(norm); } catch { /* ignore */ }
    if (/^\/[a-zA-Z]:(?:[\\/]|$)/.test(norm)) norm = norm.slice(1);
    norm = norm.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    if (!norm || /^[a-z]:\/?$/i.test(norm) || norm === '/') {
      return { ok: false, value: '', reason: '不能排除整个磁盘或根目录' };
    }
    const base = norm.split('/').filter(Boolean).pop() || '';
    if (!base || /^\.+$/.test(base) || BLOCKED_EXCLUDED_FOLDER_NAMES.has(base)) {
      return { ok: false, value: '', reason: `路径末级目录「${base || norm}」过于宽泛，请填写具体项目目录` };
    }
    return { ok: true, value: cleaned, reason: '' };
  }
  const lower = cleaned.toLowerCase();
  if (BLOCKED_EXCLUDED_FOLDER_NAMES.has(lower)) {
    return { ok: false, value: '', reason: `「${cleaned}」为通用系统/源码目录名，请使用更具体的项目名` };
  }
  const isAsciiOnly = /^[\x00-\x7f]+$/.test(cleaned);
  if (isAsciiOnly && cleaned.length < 3) {
    return { ok: false, value: '', reason: '英文/ASCII 关键字至少需要 3 个字符' };
  }
  if (!isAsciiOnly && cleaned.length < 2) {
    return { ok: false, value: '', reason: '关键字至少需要 2 个字符' };
  }
  return { ok: true, value: cleaned, reason: '' };
}

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg: string, ok = true): void {
  state.toast = { ok, msg };
  renderToast();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toast = null;
    renderToast();
  }, 3200);
}

function renderToast(): void {
  const existing = document.getElementById('orzic-toast');
  if (existing) existing.remove();
  if (!state.toast) return;
  const el = document.createElement('div');
  el.id = 'orzic-toast';
  el.className = `toast ${state.toast.ok ? 'ok' : 'err'}`;
  el.textContent = state.toast.msg;
  document.body.appendChild(el);
}

function formatTime(iso?: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch {
    return iso;
  }
}

function getUiToken(): string {
  return document.querySelector('meta[name="orzic-ui-token"]')?.getAttribute('content') || '';
}

function isLocalUrl(rawUrl: string): boolean {
  const raw = String(rawUrl || '').trim();
  if (!raw) return false;
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch {
    return false;
  }
}

function clearRevealedKeys(): void {
  state.revealEpoch += 1;
  state.revealedKeys = {};
  state.showUnsavedKeys = {};
  if (revealHideTimer) {
    clearTimeout(revealHideTimer);
    revealHideTimer = null;
  }
}

function scheduleRevealAutoHide(): void {
  if (revealHideTimer) clearTimeout(revealHideTimer);
  revealHideTimer = setTimeout(() => {
    revealHideTimer = null;
    if (Object.keys(state.revealedKeys).length > 0 || Object.keys(state.showUnsavedKeys).length > 0) {
      clearRevealedKeys();
      render();
    }
  }, 20000);
}

function syncSelectInPlace(
  sel: HTMLSelectElement | null,
  typedModel: string,
  emptyLabel: string,
): void {
  if (!sel) return;
  sel.querySelectorAll('option[data-custom-opt="1"]').forEach((opt) => opt.remove());
  const clean = typedModel.trim();
  if (!clean) {
    const emptyOpt = Array.from(sel.options).find((o) => o.value === '');
    if (emptyOpt) {
      emptyOpt.selected = true;
    } else {
      const opt = document.createElement('option');
      opt.value = '';
      opt.dataset.customOpt = '1';
      opt.textContent = emptyLabel;
      sel.prepend(opt);
      opt.selected = true;
    }
    return;
  }
  const match = Array.from(sel.options).find((o) => o.value === clean);
  if (match) {
    match.selected = true;
    return;
  }
  const opt = document.createElement('option');
  opt.value = '';
  opt.dataset.customOpt = '1';
  opt.textContent = `自定义：${clean}`;
  sel.prepend(opt);
  opt.selected = true;
}

function healRoleDraft(roleKey: RoleKey): void {
  if (!state.draft) return;
  const providers = state.draft.providers || [];
  const cfg = state.draft.roles[roleKey];
  if (!cfg) return;
  if (providers.length === 0) {
    if (cfg.backend === 'external') cfg.backend = 'subagent';
    return;
  }
  const exists = providers.some((p) => p.id === cfg.providerId);
  if (!exists) {
    const target = providers[0];
    cfg.providerId = target.id;
    const fallbackModel = target.defaultModel || target.cachedModels?.[0] || '';
    if (
      fallbackModel &&
      (!cfg.model || (target.id !== 'deepseek' && STALE_DEFAULT_MODELS.has(cfg.model)))
    ) {
      cfg.model = fallbackModel;
    }
  }
}

function healAllRolesDraft(): void {
  for (const rk of ALL_ROLE_KEYS) {
    healRoleDraft(rk);
  }
}

function applyPayload(payload: any, keepDirtyDraft = false): void {
  if (!payload || typeof payload !== 'object' || !payload.config) return;
  state.loaded = true;
  state.dataDir = payload.dataDir || state.dataDir;
  if (payload.catalog && Array.isArray(payload.catalog.models)) {
    state.models = payload.catalog.models;
    state.catalogSource = payload.catalog.source || 'builtin';
  }
  if (Array.isArray(payload.logs)) state.logs = payload.logs;
  if (!keepDirtyDraft || !state.dirty || !state.draft) {
    state.draft = JSON.parse(JSON.stringify(payload.config));
    state.dirty = false;
    state.savedLabel = payload.config.updatedAt
      ? `已同步 · ${formatTime(payload.config.updatedAt)}`
      : '默认配置（尚未保存）';
  } else if (Array.isArray(payload.config.providers)) {
    const incomingMap = new Map<string, ProviderUi>(
      payload.config.providers.map((p: ProviderUi) => [p.id, p]),
    );
    state.draft.providers = state.draft.providers.map((dp) => {
      const inc = incomingMap.get(dp.id);
      if (!inc) return dp;
      const nextCached = Array.isArray(inc.cachedModels) ? [...inc.cachedModels] : dp.cachedModels;
      if (dp.clearApiKey === true) {
        const hasEnv = Boolean(inc.hasEnvKey);
        const local = isLocalUrl(dp.baseUrl);
        return {
          ...dp,
          cachedModels: nextCached,
          hasApiKey: false,
          hasEnvKey: hasEnv,
          apiKeyMasked: '',
          apiKeyLength: 0,
          keySource: hasEnv ? 'env' : local ? 'local' : 'none',
          keyConfigured: Boolean(hasEnv || local),
        };
      }
      return {
        ...dp,
        cachedModels: nextCached,
        hasApiKey: inc.hasApiKey,
        hasEnvKey: inc.hasEnvKey,
        keyConfigured: inc.keyConfigured,
        keySource: inc.keySource,
        apiKeyMasked: inc.apiKeyMasked,
        apiKeyLength: inc.apiKeyLength,
      };
    });
  }
  healAllRolesDraft();
  render();
}

function markDirty(): void {
  state.dirty = true;
  state.savedLabel = '有未保存改动';
  const el = document.getElementById('save-meta');
  if (el) {
    el.textContent = state.savedLabel;
    el.className = 'save-meta dirty';
  }
  const btn = document.getElementById('btn-save') as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = state.saving;
    btn.textContent = state.saving ? '保存中…' : '保存配置 *';
  }
}

function subagentModels(): AgyModelInfo[] {
  return state.models.filter((m) => m.subagentSupported !== false);
}

function effortsForFamily(family: string): string[] {
  return state.models.find((m) => m.family === family)?.efforts ?? [];
}

function previewSubagentModel(family: string, effort: string, custom: string): string {
  if (custom.trim()) return custom.trim();
  const effs = effortsForFamily(family);
  if (effs.length === 0) return family;
  const eff = effort && effs.includes(effort) ? effort : (effs.includes('Medium') ? 'Medium' : effs[0]);
  return `${family} (${eff})`;
}

function getProviderModelOptions(prov?: ProviderUi | null): string[] {
  if (!prov) return [];
  return [...new Set([prov.defaultModel, ...(prov.cachedModels || [])].map((s) => String(s || '').trim()).filter(Boolean))];
}

function formatExternalToolName(roleKey: RoleKey): string {
  if (roleKey === 'reviewer') return 'orzic_delegate_review';
  if (roleKey === 'security') return 'orzic_delegate_audit';
  return 'orzic_delegate_role';
}

function formatRolePreview(roleKey: RoleKey, cfg: RoleCfg, agentName: string): string {
  const isEnabled = cfg.enabled !== false && cfg.backend !== 'off';
  if (!isEnabled) return '已禁用（主管不会派发此角色）';
  if (cfg.backend === 'external') {
    const prov = state.draft?.providers.find((p) => p.id === cfg.providerId);
    const provName = prov?.name || cfg.providerId || 'external';
    const modelName = cfg.model || prov?.defaultModel || prov?.cachedModels?.[0] || '?';
    return `外部代理 (0 额度) · ${formatExternalToolName(roleKey)} · ${provName} / ${modelName}`;
  }
  const isGate = roleKey === 'reviewer' || roleKey === 'security';
  const agyEff = isGate ? (cfg.agyEffort || 'Medium') : cfg.effort;
  return `${agentName} · Model="${previewSubagentModel(cfg.modelFamily, agyEff, cfg.customModelLabel)}"`;
}

function providerSelectOptionsHtml(cfg: RoleCfg): string {
  const agyCount = subagentModels().length;
  const isExternal = cfg.backend === 'external';
  const agyOpt = `<option value="antigravity" ${!isExternal ? 'selected' : ''}>Antigravity 原生（${agyCount} 个模型）</option>`;
  const extOpts = (state.draft?.providers ?? []).map((p) => {
    const modelCount = getProviderModelOptions(p).length;
    const countText = modelCount > 0 ? `${modelCount} 个模型` : '0 个模型 · 待拉取';
    const keyHint = !p.keyConfigured && !isLocalUrl(p.baseUrl) ? ' · 未配 Key' : '';
    const selected = isExternal && cfg.providerId === p.id ? 'selected' : '';
    return `<option value="${esc(p.id)}" ${selected}>${esc(p.name)}（${countText}${keyHint}）</option>`;
  }).join('');
  return `${agyOpt}${extOpts}`;
}

function eyeIconSvg(visible: boolean): string {
  return visible
    ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20C5 20 1 12 1 12a21.77 21.77 0 0 1 5.06-5.94"/><path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 11 8 11 8a21.8 21.8 0 0 1-3.17 4.49"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
    : '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
}

function renderRoleCard(
  roleKey: RoleKey,
  title: string,
  agentName: string,
  desc: string,
): string {
  healRoleDraft(roleKey);
  const cfg = state.draft!.roles[roleKey];
  const isGate = roleKey === 'reviewer' || roleKey === 'security';
  const isEnabled = cfg.enabled !== false && cfg.backend !== 'off';
  const isExternal = cfg.backend === 'external';
  const disabledAttr = isEnabled ? '' : 'disabled';

  const prov = state.draft!.providers.find((p) => p.id === cfg.providerId) || state.draft!.providers[0];
  const extModels = getProviderModelOptions(prov);
  const hasExactExtModel = Boolean(cfg.model && extModels.includes(cfg.model));
  const currentReasoning = cfg.reasoningEffort || (cfg.effort && ['low', 'medium', 'high', 'xhigh'].includes(cfg.effort) ? cfg.effort : '');

  const models = subagentModels();
  const effs = effortsForFamily(cfg.modelFamily);
  const agyEffField = isGate ? 'agyEffort' : 'effort';
  const agyEffValue = isGate ? (cfg.agyEffort || 'Medium') : cfg.effort;

  const badgeClass = !isEnabled
    ? 'off'
    : isExternal
      ? (prov?.keyConfigured || isLocalUrl(prov?.baseUrl || '') ? 'ext-active' : 'warn')
      : 'subagent';
  const badgeText = !isEnabled
    ? '已关闭'
    : isExternal
      ? `外部 · ${esc(prov?.name || cfg.providerId)}`
      : 'Antigravity';

  const modelAndEffortFields = isExternal
    ? `
      <div class="field">
        <label>模型</label>
        <select data-role="${roleKey}" data-field="extModelSelect" ${disabledAttr}>
          ${extModels.length === 0
            ? '<option value="" data-custom-opt="1" selected>（未拉取模型，请刷新或手动输入）</option>'
            : `
              ${!cfg.model ? '<option value="" data-custom-opt="1" selected>-- 请选择模型 --</option>' : ''}
              ${cfg.model && !hasExactExtModel ? `<option value="" data-custom-opt="1" selected>自定义：${esc(cfg.model)}</option>` : ''}
              ${extModels.map((m) => `<option value="${esc(m)}" ${m === cfg.model ? 'selected' : ''}>${esc(m)}</option>`).join('')}
            `}
        </select>
      </div>
      <div class="field">
        <label>推理强度</label>
        <select data-role="${roleKey}" data-field="reasoningEffort" ${disabledAttr}>
          ${REASONING_EFFORTS.map((e) => `<option value="${e.value}" ${currentReasoning === e.value ? 'selected' : ''}>${e.label}</option>`).join('')}
        </select>
      </div>
      <div class="field full">
        <label>手动模型覆写（可选，优先于下拉）</label>
        <input type="text" data-role="${roleKey}" data-field="model" value="${esc(cfg.model)}" placeholder="${esc(prov?.defaultModel || '如 gpt-4o / deepseek-chat')}" ${disabledAttr} />
      </div>
    `
    : `
      <div class="field">
        <label>模型</label>
        <select data-role="${roleKey}" data-field="modelFamily" ${disabledAttr}>
          ${models.map((m) => `<option value="${esc(m.family)}" ${m.family === cfg.modelFamily ? 'selected' : ''}>${esc(m.family)}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label>思考强度</label>
        <select data-role="${roleKey}" data-field="${agyEffField}" ${!isEnabled || effs.length === 0 ? 'disabled' : ''}>
          ${effs.length > 0 ? effs.map((e) => `<option value="${esc(e)}" ${e === agyEffValue ? 'selected' : ''}>${esc(e)}</option>`).join('') : '<option value="">固定/无档位</option>'}
        </select>
      </div>
      <div class="field full">
        <label>自定义覆盖（可选，优先于下拉）</label>
        <input type="text" data-role="${roleKey}" data-field="customModelLabel" value="${esc(cfg.customModelLabel)}" placeholder="如 Gemini Hydrogen (XHigh)" ${disabledAttr} />
      </div>
    `;

  const gateExtraFields = roleKey === 'reviewer'
    ? `
      <div class="field">
        <label>最大自动返工轮次</label>
        <input type="number" min="0" max="3" step="1" data-role="reviewer" data-field="maxReworkRounds" value="${esc(cfg.maxReworkRounds ?? 2)}" ${disabledAttr} />
      </div>
      <div class="field">
        <label>打回最低严重度</label>
        <select data-role="reviewer" data-field="minSeverity" ${disabledAttr}>
          <option value="P1" ${cfg.minSeverity === 'P1' ? 'selected' : ''}>P1 及以上（P0/P1）</option>
          <option value="P0" ${cfg.minSeverity === 'P0' ? 'selected' : ''}>仅 P0 阻断</option>
        </select>
      </div>
    `
    : roleKey === 'security'
      ? `
      <div class="field">
        <label>审计触发策略</label>
        <select data-role="security" data-field="policy" ${disabledAttr}>
          <option value="on_risk" ${cfg.policy === 'on_risk' ? 'selected' : ''}>按风险触发（认证/权限/密钥/迁移）</option>
          <option value="always" ${cfg.policy === 'always' ? 'selected' : ''}>每次代码改动必审</option>
        </select>
      </div>
      <div class="field">
        <label>打回最低级别</label>
        <select data-role="security" data-field="minSeverity" ${disabledAttr}>
          <option value="high" ${cfg.minSeverity === 'high' ? 'selected' : ''}>High 及以上（critical/high）</option>
          <option value="critical" ${cfg.minSeverity === 'critical' ? 'selected' : ''}>仅 Critical</option>
        </select>
      </div>
    `
      : '';

  const preview = formatRolePreview(roleKey, cfg, agentName);

  const extZeroCls = isEnabled && isExternal ? ' ext-zero-quota' : '';

  return `
    <div class="card glass-surface${extZeroCls}">
      <div class="card-head">
        <div>
          <div class="role-name">${esc(title)}</div>
          <div class="role-sub">${esc(desc)}</div>
        </div>
        <label class="toggle-switch compact" style="font-size:11px;">
          <input type="checkbox" data-role="${roleKey}" data-field="enabled" ${isEnabled ? 'checked' : ''} />
          <span class="switch-track"><span class="switch-thumb"></span></span>
          <span class="badge ${badgeClass}">${badgeText}</span>
        </label>
      </div>
      <div class="field-grid">
        <div class="field full">
          <label>供应商</label>
          <select data-role="${roleKey}" data-field="providerSelect" ${disabledAttr}>
            ${providerSelectOptionsHtml(cfg)}
          </select>
        </div>
        ${modelAndEffortFields}
        ${gateExtraFields}
      </div>
      <div class="resolved-preview" data-preview-role="${roleKey}" data-agent-name="${esc(agentName)}" title="${esc(preview)}">${esc(preview)}</div>
    </div>
  `;
}

function renderRolesTab(): string {
  const readyProviders = (state.draft?.providers ?? [])
    .filter((p) => p.keyConfigured || (p.cachedModels?.length || 0) > 0)
    .map((p) => `${p.name}（${getProviderModelOptions(p).length} 个模型）`);
  const extHint = readyProviders.length > 0
    ? `当前可用外部服务商：${esc(readyProviders.join('、'))}`
    : '可在「外部服务商」页签添加外部 OpenAI 兼容服务商并拉取模型';

  return `
    <div class="panel">
      <div class="note-box glass-surface">
        <strong>用法：</strong>主对话右下角选任意模型当<strong>主管</strong>，发消息即进入编排态。全部 6 个角色均可在「供应商」下拉中直接切换 <code>Antigravity 原生</code> 或任意外部服务商（0 Antigravity 额度）。${extHint}。目录来源：<code>${esc(state.catalogSource)}</code>。
      </div>
      <div class="role-grid">
        ${renderRoleCard('scout', '侦察调研 scout', 'orzic-scout', '快速只读检索仓库，带回压缩摘要保主管上下文干净')}
        ${renderRoleCard('sonic', '极速机械手 sonic', 'orzic-sonic', '局部小改、重命名、配置微调，低推理极速完成')}
        ${renderRoleCard('task', '主力执行员 task', 'orzic-task', '多文件开发、重构、构建与验证测试')}
        ${renderRoleCard('reviewer', '独立代码验收 reviewer', 'orzic-reviewer', '检查 git diff 与跨边界逻辑，P0/P1 打回返工')}
        ${renderRoleCard('security', '独立安全审计 security', 'orzic-security', '审计权限/认证/密钥/注入/数据丢失风险')}
        ${renderRoleCard('architect', '深度架构顾问 architect', 'orzic-architect', '高难度设计取舍、疑难根因排查与第二意见')}
      </div>
    </div>
  `;
}

function renderProvidersTab(): string {
  const providers = state.draft!.providers;
  const rows = providers.map((p, idx) => {
    const notice = state.providerNotice[p.id];
    const cached = Array.isArray(p.cachedModels) ? p.cachedModels : [];
    const expanded = Boolean(state.expandedModels[p.id]);
    const visibleModels = expanded ? cached : cached.slice(0, 24);
    const hasUnsavedKey = Boolean(p.apiKey && p.apiKey.length > 0);
    const revealedVal = !hasUnsavedKey ? state.revealedKeys[p.id] : undefined;
    const isKeyVisible = hasUnsavedKey ? Boolean(state.showUnsavedKeys[p.id]) : revealedVal !== undefined;
    const keyInputValue = hasUnsavedKey ? (p.apiKey || '') : (revealedVal ?? '');
    const keyInputType = isKeyVisible ? 'text' : 'password';

    const keyBadge = p.hasApiKey
      ? `<span class="badge main">✓ 已保存（${esc(p.apiKeyMasked || '••••')} · ${p.apiKeyLength ?? 0} 位）</span>`
      : p.keySource === 'env'
        ? `<span class="badge external">环境变量 ${esc(p.apiKeyEnv)}</span>`
        : p.keySource === 'local'
          ? `<span class="badge main">本地地址免 Key</span>`
          : `<span class="badge warn">未配置 Key</span>`;

    const modelOpts = getProviderModelOptions(p);
    const hasExactDefault = Boolean(p.defaultModel && modelOpts.includes(p.defaultModel));

    return `
      <div class="card glass-surface" data-provider-card="${idx}">
        <div class="provider-row-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong>${esc(p.name)}</strong>
            <span class="badge">${esc(p.id)}</span>
            ${keyBadge}
          </div>
          <div class="inline-actions">
            <button data-action="test-provider" data-idx="${idx}" ${state.testingProvider === p.id ? 'disabled' : ''}>
              ${state.testingProvider === p.id ? '测试中…' : '测试连通并拉取模型'}
            </button>
            ${providers.length > 1 ? `<button class="danger" data-action="remove-provider" data-idx="${idx}">删除</button>` : ''}
          </div>
        </div>
        <div class="field-grid">
          <div class="field">
            <label>显示名称</label>
            <input type="text" data-pidx="${idx}" data-pfield="name" value="${esc(p.name)}" />
          </div>
          <div class="field">
            <label>默认模型 ID</label>
            <div class="model-select-stack">
              ${cached.length > 0 ? `
                <select data-pidx="${idx}" data-pfield="defaultModelSelect" data-provider-field="defaultModelSelect">
                  ${!p.defaultModel ? '<option value="" data-custom-opt="1" selected>-- 从已拉取模型选择 --</option>' : ''}
                  ${p.defaultModel && !hasExactDefault ? `<option value="" data-custom-opt="1" selected>自定义：${esc(p.defaultModel)}</option>` : ''}
                  ${modelOpts.map((m) => `<option value="${esc(m)}" ${m === p.defaultModel ? 'selected' : ''}>${esc(m)}</option>`).join('')}
                </select>
              ` : ''}
              <input type="text" data-pidx="${idx}" data-pfield="defaultModel" value="${esc(p.defaultModel)}" placeholder="${cached.length > 0 ? '或在此手动覆写模型 ID' : '如 deepseek-chat'}" />
            </div>
          </div>
          <div class="field full">
            <label>OpenAI 兼容 Base URL</label>
            <input type="text" data-pidx="${idx}" data-pfield="baseUrl" value="${esc(p.baseUrl)}" placeholder="https://api.deepseek.com/v1" />
          </div>
          <div class="field">
            <label>API Key 环境变量名（可选）</label>
            <input type="text" data-pidx="${idx}" data-pfield="apiKeyEnv" value="${esc(p.apiKeyEnv)}" placeholder="DEEPSEEK_API_KEY" />
          </div>
          <div class="field">
            <div class="label-row">
              <label>直接填写私有 Key（脱敏存储）</label>
              ${p.hasApiKey
                ? `<span class="badge main">✓ 已保存（${esc(p.apiKeyMasked || '••••')} · ${p.apiKeyLength ?? 0} 位）</span>`
                : p.keySource === 'env'
                  ? `<span class="badge external">环境变量 ${esc(p.apiKeyEnv)}</span>`
                  : ''}
            </div>
            <div class="key-input-row">
              <input type="${keyInputType}" data-pidx="${idx}" data-pfield="apiKey" value="${esc(keyInputValue)}" placeholder="${p.hasApiKey ? `已保存 ${esc(p.apiKeyMasked || '')}，留空保持不变` : 'sk-...'}" autocomplete="new-password" spellcheck="false" autocorrect="off" autocapitalize="off" />
              <button type="button" class="ghost btn-compact" data-action="toggle-key" data-idx="${idx}" ${state.revealingProvider[p.id] ? 'disabled' : ''}>
                ${eyeIconSvg(isKeyVisible)}
                <span>${state.revealingProvider[p.id] ? '读取中…' : isKeyVisible ? '隐藏' : '显示'}</span>
              </button>
              ${p.hasApiKey ? `<button type="button" class="ghost btn-compact" data-action="clear-key" data-idx="${idx}">清除</button>` : ''}
            </div>
          </div>
        </div>
        <div class="provider-models-box">
          <div class="provider-models-head">
            <span>已缓存模型（共 ${cached.length} 个${cached.length > 0 ? ' · 点击芯片设为默认模型' : ''}）</span>
            ${cached.length > 24 ? `<button type="button" class="ghost btn-compact" data-action="toggle-expand-models" data-idx="${idx}">${expanded ? '收起' : `展开全部 ${cached.length} 个`}</button>` : ''}
          </div>
          ${cached.length > 0
            ? `<div class="model-chips">${visibleModels.map((m) => `<button type="button" class="model-chip ${m === p.defaultModel ? 'active' : ''}" data-action="pick-provider-model" data-idx="${idx}" data-model="${esc(m)}">${esc(m)}</button>`).join('')}</div>`
            : `<div class="provider-status">暂无缓存模型，请点击上方「测试连通并拉取模型」或顶部「刷新模型目录」。</div>`}
        </div>
        ${notice ? `<div class="badge ${notice.ok ? 'main' : 'err'}" style="align-self:flex-start;">${esc(notice.msg)}</div>` : ''}
      </div>
    `;
  }).join('');

  return `
    <div class="panel">
      <div class="section-head">
        <div>
          <div class="section-title">外部 OpenAI 兼容服务商</div>
          <div class="section-desc">Key 仅存本机 <code>${esc(state.dataDir)}</code>，不会暴露给模型。</div>
        </div>
        <button id="btn-add-provider">+ 新增服务商</button>
      </div>
      <div class="provider-list">${rows}</div>
    </div>
  `;
}

function renderSimTab(): string {
  const o = state.draft!.orchestration;
  const sim = state.simResult;
  const excludedList = Array.isArray(o.excludedProjects) ? o.excludedProjects : [];
  const excludedChipsHtml = excludedList.length > 0
    ? excludedList.map((proj, idx) => `
        <span class="excluded-chip">
          <span>${esc(proj)}</span>
          <button type="button" class="chip-remove" data-action="remove-excluded" data-idx="${idx}" title="移除 ${esc(proj)}" aria-label="移除 ${esc(proj)}">×</button>
        </span>
      `).join('')
    : '<span class="section-desc">当前暂无免编排项目</span>';

  const simBannerText = sim
    ? (sim.excluded
        ? `已命中免编排项目「${sim.matchedRule || ''}」，本轮将完全跳过主管编排（不拦截写入、不弹出 HUD）。`
        : (sim.userBannerMarkdown || ''))
    : '';

  return `
    <div class="panel">
      <div class="card glass-surface">
        <div class="section-title">编排态预览</div>
        <div class="section-desc">看看发送消息后，输入框下方会注入怎样的编排条与主管派工清单。</div>
        <div class="sim-box">
          <select id="sim-mode">
            <option value="normal" ${state.simMode === 'normal' ? 'selected' : ''}>日常主管编排</option>
            <option value="goal" ${state.simMode === 'goal' ? 'selected' : ''}>/goal 长跑省额</option>
            <option value="swarm" ${state.simMode === 'swarm' ? 'selected' : ''}>/swarm 蜂群协同</option>
            <option value="orchestrator" ${state.simMode === 'orchestrator' ? 'selected' : ''}>官方 Orchestrator 退让</option>
          </select>
          <input type="text" id="sim-input" value="${esc(state.simPrompt)}" placeholder="输入任意一句话（如 /direct 改个文案）" />
          <input type="text" id="sim-cwd" value="${esc(state.simCwd)}" placeholder="测试项目路径（可选，如 D:\\微信问答）" />
          <button class="primary" id="btn-sim" ${state.simBusy ? 'disabled' : ''}>${state.simBusy ? '预览中…' : '预览编排态'}</button>
        </div>
        ${sim ? `
          <div class="sim-result">
            <div class="sim-banner">${esc(simBannerText)}</div>
            ${sim.excluded ? '' : `<pre class="sim-pre">${esc(sim.systemDirective || '')}</pre>`}
          </div>
        ` : ''}
      </div>

      <div class="card glass-surface">
        <div class="section-head">
          <div>
            <div class="section-title">免编排项目（纯问答/聊天项目排除）</div>
            <div class="section-desc">命中名单的项目会自动完全跳过主管编排、门禁拦截与弹窗，按 Antigravity 原生对话运行（记得点右上角「保存配置」生效）。</div>
          </div>
        </div>
        <div class="excluded-chips" id="excluded-projects-chips">${excludedChipsHtml}</div>
        <div class="excluded-add-row">
          <input type="text" id="excluded-project-input" placeholder="输入项目名或路径，例如：微信、D:\\日常问答" />
          <button type="button" id="btn-add-excluded">+ 添加</button>
        </div>
      </div>

      <div class="card glass-surface">
        <div class="section-title">自定义「主管直改」放行词（每行一个）</div>
        <div class="section-desc">内置已支持 <code>/direct</code>、<code>主管直接改</code>、<code>别派子代理</code>。命中时本轮关闭严格门禁。</div>
        <div class="field">
          <textarea id="direct-phrases" placeholder="如：你自己改&#10;快速直改">${esc((o.directPhrases || []).join('\n'))}</textarea>
        </div>
      </div>
    </div>
  `;
}

function renderLogsTab(): string {
  const items = state.logs;
  const html = items.length === 0
    ? '<div class="empty">暂无编排或验收日志。在对话中发一条消息即可记录。</div>'
    : items.map((item) => {
        const isOrch = item.kind === 'orchestrate';
        const isReview = item.kind === 'review' || item.kind === 'audit';
        const isReveal = item.kind === 'reveal_key';
        const isExtRole = item.kind === 'external_role';
        const isCheckpoint = item.kind === 'checkpoint';
        const badgeCls = isOrch
          ? (item.directOverride ? 'warn' : 'subagent')
          : isReview
            ? (item.verdict === 'PASS' ? 'main' : item.verdict === 'REWORK' ? 'err' : 'warn')
            : isReveal
              ? 'warn'
              : isExtRole
                ? (item.ok === false ? 'err' : 'ext-active')
                : isCheckpoint
                  ? (item.action === 'prune' ? 'warn' : 'main')
                  : 'external';
        const label = isOrch
          ? (item.directOverride ? '直改放行' : '进入编排')
          : item.kind === 'audit'
            ? `安全审计 ${item.verdict || ''}`
            : item.kind === 'review'
              ? `代码验收 ${item.verdict || ''}`
              : isReveal
                ? '查看 Key'
                : isExtRole
                  ? `外部 ${item.role || ''}`
                  : isCheckpoint
                    ? (item.action === 'restore' ? '回退点恢复' : item.action === 'prune' ? '清理回退点' : '创建回退点')
                    : '外部协助';
        const metaText = isOrch
          ? `主管 ${item.supervisor || ''}`
          : isReveal
            ? `服务商 ${item.providerId || ''}`
            : isExtRole
              ? `${item.providerName || item.providerId || ''}/${item.model || ''} · ${item.steps ?? 0}步`
              : isCheckpoint
                ? `${item.id || ''}${item.shortSha ? ` · ${item.shortSha}` : ''}`
                : `${item.backend || ''}${item.model ? `/${item.model}` : ''}`;
        const bodyText = isOrch
          ? `验收=${item.reviewer || ''} · 审计=${item.security || ''}${item.promptPreview ? ` · “${item.promptPreview}”` : ''}`
          : isReveal
            ? `已临时查看服务商 ${item.providerId || ''} 的 API Key`
            : isCheckpoint
              ? (item.action === 'restore'
                  ? `已恢复 ${item.id || ''}（恢复前保护点：${item.safetyCheckpointId || '-'}）`
                  : item.action === 'prune'
                    ? `已清理 ${item.removed ?? 0} 个，剩余 ${item.remaining ?? 0} 个`
                    : (item.label || '轻量 Git 回退点'))
              : item.summary || '';
        return `
          <div class="log-item glass-surface">
            <div class="log-head">
              <span class="badge ${badgeCls}">${esc(label)}</span>
              <span>${esc(metaText)}</span>
              <span class="log-time">${esc(formatTime(item.at))}</span>
            </div>
            <div class="log-body">${esc(bodyText)}</div>
          </div>
        `;
      }).join('');

  return `
    <div class="panel">
      <div class="section-head">
        <div>
          <div class="section-title">最近编排与验收日志（${items.length}）</div>
          <div class="section-desc">只保存状态摘要与输入预览，不存储代码或密钥。</div>
        </div>
        <button id="btn-refresh-logs">刷新日志</button>
      </div>
      <div class="log-list">${html}</div>
    </div>
  `;
}

function renderTabContent(): string {
  return state.tab === 'roles'
    ? renderRolesTab()
    : state.tab === 'providers'
      ? renderProvidersTab()
      : state.tab === 'sim'
        ? renderSimTab()
        : renderLogsTab();
}

function positionTabPill(animate: boolean): void {
  const pill = document.getElementById('tab-pill') as HTMLElement | null;
  const activeBtn = document.querySelector<HTMLButtonElement>(`.tab-btn[data-tab="${state.tab}"]`);
  if (!pill || !activeBtn) return;
  const x = activeBtn.offsetLeft;
  const y = activeBtn.offsetTop;
  const w = activeBtn.offsetWidth;
  if (w <= 0) return;
  if (!animate) {
    pill.style.transition = 'none';
  } else {
    pill.style.transition = '';
  }
  pill.style.setProperty('--tab-x', `${x}px`);
  pill.style.setProperty('--tab-y', `${y}px`);
  pill.style.setProperty('--tab-sx', `${w / 100}`);
  if (!animate) {
    void pill.offsetWidth;
    pill.style.transition = '';
  }
}

function switchTab(nextTab: typeof state.tab): void {
  clearRevealedKeys();
  state.tab = nextTab;
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === nextTab);
  });
  positionTabPill(true);
  const bodyEl = document.getElementById('tab-body');
  if (!bodyEl) {
    render();
    return;
  }
  bodyEl.classList.remove('panel-enter');
  bodyEl.innerHTML = renderTabContent();
  void bodyEl.offsetWidth;
  bodyEl.classList.add('panel-enter');
  bindTabBodyEvents();
  bindGlassGlare();
}

function render(): void {
  if (!state.loaded || !state.draft) {
    root.innerHTML = `<div class="empty">正在连接 Orzic Router…</div>`;
    return;
  }
  const o = state.draft.orchestration;
  const tabBody = renderTabContent();

  const toggleSwitch = (id: string, checked: boolean, label: string) => `
    <label class="toggle-switch">
      <input type="checkbox" id="${id}" ${checked ? 'checked' : ''} />
      <span class="switch-track"><span class="switch-thumb"></span></span>
      <span>${label}</span>
    </label>
  `;

  root.innerHTML = `
    <div class="topbar glass-surface">
      <div class="brand">
        <div class="brand-mark">
          <svg width="20" height="20" viewBox="0 0 128 128" fill="none">
            <path d="M28 64H56M56 64L80 34H98M56 64H98M56 64L80 94H98" stroke="currentColor" stroke-opacity="0.72" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="24" cy="64" r="10" fill="currentColor"/>
            <circle cx="100" cy="34" r="9" fill="currentColor" fill-opacity="0.88"/>
            <circle cx="100" cy="64" r="9" fill="currentColor" fill-opacity="0.64"/>
            <circle cx="100" cy="94" r="9" fill="currentColor" fill-opacity="0.42"/>
          </svg>
        </div>
        <div>
          <div class="brand-title">Orzic Router · 主管编排态</div>
          <div class="brand-sub">当前主模型即主管（如 Gemini Neon）· 输入即进编排 · 六角色独立调配</div>
        </div>
      </div>
      <div class="topbar-actions">
        <span id="save-meta" class="save-meta ${state.dirty ? 'dirty' : 'saved'}">${esc(state.savedLabel)}</span>
        <button id="btn-refresh-catalog" ${state.refreshing ? 'disabled' : ''}>${state.refreshing ? '刷新中…' : '刷新模型目录'}</button>
        <button id="btn-save" class="primary" ${state.saving ? 'disabled' : ''}>${state.saving ? '保存中…' : state.dirty ? '保存配置 *' : '保存配置'}</button>
      </div>
    </div>

    <div class="switch-strip glass-surface">
      ${toggleSwitch('chk-enabled', o.enabled, '启用主管编排态')}
      ${toggleSwitch('chk-strict', o.strictSupervisor, '严格门禁（禁主管直改源码）')}
      ${toggleSwitch('chk-live-hud', o.liveHud !== false, '对话内液态玻璃 HUD')}
      ${toggleSwitch('chk-banner', o.showBanner, '显示编排状态条')}
      ${toggleSwitch('chk-autoreview', o.autoReviewOnStop, 'Stop 验收兜底')}
      ${toggleSwitch('chk-native-coop', o.nativeModeCoop !== false, '原生模式协同（/goal · /swarm · 退让 Orchestrator）')}
      ${toggleSwitch('chk-concise-visual', o.conciseVisualMode !== false, '视觉验收简洁汇报')}
      ${toggleSwitch('chk-git-checkpoints', o.gitCheckpoints !== false, '轻量 Git 回退点（0 运存）')}
    </div>

    <div class="tabs" id="tabs-bar">
      <span class="tab-pill" id="tab-pill" aria-hidden="true"></span>
      <button class="tab-btn ${state.tab === 'roles' ? 'active' : ''}" data-tab="roles">六角色与思考强度</button>
      <button class="tab-btn ${state.tab === 'providers' ? 'active' : ''}" data-tab="providers">外部服务商</button>
      <button class="tab-btn ${state.tab === 'sim' ? 'active' : ''}" data-tab="sim">编排预览与放行词${Array.isArray(o.excludedProjects) && o.excludedProjects.length > 0 ? `<span class="tab-count-pill" title="已配置 ${o.excludedProjects.length} 个免编排项目">${o.excludedProjects.length}</span>` : ''}</button>
      <button class="tab-btn ${state.tab === 'logs' ? 'active' : ''}" data-tab="logs">编排日志</button>
    </div>

    <div id="tab-body" class="tab-body">${tabBody}</div>
  `;

  bindShellEvents();
  bindTabBodyEvents();
  bindGlassGlare();
  positionTabPill(false);
  renderToast();
}

function bindGlassGlare(): void {
  const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!canHover || reducedMotion) return;

  document.querySelectorAll<HTMLElement>('.glass-surface').forEach((el) => {
    if (el.dataset.glareBound === '1') return;
    el.dataset.glareBound = '1';
    let raf = 0;
    el.onpointermove = (ev: PointerEvent) => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const rect = el.getBoundingClientRect();
        el.style.setProperty('--mx', `${Math.round(ev.clientX - rect.left)}px`);
        el.style.setProperty('--my', `${Math.round(ev.clientY - rect.top)}px`);
        el.style.setProperty('--glare-op', '1');
      });
    };
    el.onpointerleave = () => {
      el.style.setProperty('--glare-op', '0');
    };
  });
}

function bindShellEvents(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
    btn.onclick = () => {
      const next = btn.dataset.tab as typeof state.tab;
      if (next !== state.tab) {
        switchTab(next);
      }
    };
  });

  const bindChk = (id: string, key: keyof RouterConfig['orchestration']) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (el) el.onchange = () => { (state.draft!.orchestration as any)[key] = el.checked; markDirty(); };
  };
  bindChk('chk-enabled', 'enabled');
  bindChk('chk-strict', 'strictSupervisor');
  bindChk('chk-live-hud', 'liveHud');
  bindChk('chk-banner', 'showBanner');
  bindChk('chk-autoreview', 'autoReviewOnStop');
  bindChk('chk-native-coop', 'nativeModeCoop');
  bindChk('chk-concise-visual', 'conciseVisualMode');
  bindChk('chk-git-checkpoints', 'gitCheckpoints');

  const btnSave = document.getElementById('btn-save');
  if (btnSave) btnSave.onclick = () => void saveAll();
  const btnRefreshCat = document.getElementById('btn-refresh-catalog');
  if (btnRefreshCat) btnRefreshCat.onclick = () => void refreshCatalog();
}

function bindTabBodyEvents(): void {
  const btnRefreshLogs = document.getElementById('btn-refresh-logs');
  if (btnRefreshLogs) btnRefreshLogs.onclick = () => void reloadState(true);

  const btnAddProv = document.getElementById('btn-add-provider');
  if (btnAddProv) {
    btnAddProv.onclick = () => {
      const uid = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().slice(0, 8)
        : Date.now().toString(36).slice(-4);
      state.draft!.providers.push({
        id: `custom-${uid}`,
        name: '自定义服务商',
        baseUrl: 'https://api.example.com/v1',
        apiKeyEnv: '',
        apiKey: '',
        defaultModel: '',
        cachedModels: [],
      });
      markDirty();
      render();
    };
  }

  document.querySelectorAll<HTMLElement>('[data-role][data-field]').forEach((el) => {
    const handler = (rerender: boolean) => {
      const role = el.dataset.role as RoleKey;
      const field = el.dataset.field!;
      const target = state.draft!.roles[role] as Record<string, any>;
      if (el instanceof HTMLInputElement && el.type === 'checkbox') {
        target[field] = el.checked;
        if (field === 'enabled' && el.checked && target.backend === 'off') {
          target.backend = 'subagent';
        }
      } else {
        const val = (el as HTMLInputElement | HTMLSelectElement).value;
        if (field === 'providerSelect') {
          if (val === 'antigravity') {
            target.backend = 'subagent';
          } else {
            target.backend = 'external';
            target.providerId = val;
            const prov = state.draft!.providers.find((p) => p.id === val);
            if (prov) {
              const known = new Set(getProviderModelOptions(prov));
              if (!target.model || !known.has(target.model)) {
                target.model = prov.defaultModel || prov.cachedModels?.[0] || '';
              }
            }
          }
        } else if (field === 'extModelSelect') {
          if (val) target.model = val;
        } else if (field === 'reasoningEffort') {
          target.reasoningEffort = val;
          if (role === 'reviewer' || role === 'security') {
            target.effort = val || 'off';
          }
        } else {
          target[field] = field === 'timeoutMs' || field === 'maxReworkRounds' ? Number(val) : val;
        }
        if (field === 'modelFamily') {
          const effs = effortsForFamily(val);
          const effKey = role === 'reviewer' || role === 'security' ? 'agyEffort' : 'effort';
          if (effs.length === 0) target[effKey] = '';
          else if (!effs.includes(target[effKey])) target[effKey] = effs.includes('Medium') ? 'Medium' : effs[0];
        }
        if (field === 'model' || field === 'customModelLabel') {
          const previewEl = document.querySelector<HTMLElement>(`[data-preview-role="${role}"]`);
          if (previewEl) {
            const agentName = previewEl.dataset.agentName || `orzic-${role}`;
            const text = formatRolePreview(role, target as RoleCfg, agentName);
            previewEl.textContent = text;
            previewEl.title = text;
          }
          if (field === 'model') {
            const extSel = document.querySelector<HTMLSelectElement>(`select[data-role="${role}"][data-field="extModelSelect"]`);
            syncSelectInPlace(extSel, String(target.model || ''), '-- 请选择模型 --');
          }
        }
      }
      markDirty();
      if (rerender) render();
    };
    if (el.tagName === 'SELECT' || (el instanceof HTMLInputElement && el.type === 'checkbox')) {
      el.onchange = () => handler(true);
    } else {
      el.oninput = () => handler(false);
    }
  });

  document.querySelectorAll<HTMLSelectElement>('select[data-pidx][data-pfield="defaultModelSelect"]').forEach((sel) => {
    sel.onchange = () => {
      const idx = Number(sel.dataset.pidx);
      const prov = state.draft!.providers[idx];
      if (!prov || !sel.value) return;
      prov.defaultModel = sel.value;
      markDirty();
      render();
    };
  });

  document.querySelectorAll<HTMLInputElement>('input[data-pidx][data-pfield]').forEach((el) => {
    el.oninput = () => {
      const idx = Number(el.dataset.pidx);
      const field = el.dataset.pfield!;
      const prov = state.draft!.providers[idx] as Record<string, any>;
      prov[field] = el.value;
      if (field === 'apiKey') {
        state.revealEpoch += 1;
        delete state.revealedKeys[prov.id];
        state.showUnsavedKeys[prov.id] = el.type === 'text';
        if (el.value.trim()) prov.clearApiKey = false;
      }
      if (field === 'defaultModel') {
        const card = el.closest<HTMLElement>('[data-provider-card]');
        if (card) {
          const sel = card.querySelector<HTMLSelectElement>('select[data-provider-field="defaultModelSelect"]');
          syncSelectInPlace(sel, el.value, '-- 从已拉取模型选择 --');
          card.querySelectorAll<HTMLButtonElement>('.model-chip').forEach((chip) => {
            chip.classList.toggle('active', chip.dataset.model === el.value);
          });
        }
      }
      markDirty();
    };
  });

  document.querySelectorAll<HTMLButtonElement>('[data-action="toggle-key"]').forEach((btn) => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.idx);
      const prov = state.draft!.providers[idx];
      if (!prov) return;
      const hasUnsaved = Boolean(prov.apiKey && prov.apiKey.length > 0);
      if (hasUnsaved) {
        const nextShow = !state.showUnsavedKeys[prov.id];
        state.showUnsavedKeys[prov.id] = nextShow;
        if (nextShow) scheduleRevealAutoHide();
        render();
        return;
      }
      if (state.revealedKeys[prov.id] !== undefined) {
        state.revealEpoch += 1;
        delete state.revealedKeys[prov.id];
        delete state.showUnsavedKeys[prov.id];
        render();
        return;
      }
      if (prov.hasApiKey) {
        void revealProviderKey(prov.id);
        return;
      }
      const nextShow = !state.showUnsavedKeys[prov.id];
      state.showUnsavedKeys[prov.id] = nextShow;
      if (nextShow) scheduleRevealAutoHide();
      render();
    };
  });

  document.querySelectorAll<HTMLButtonElement>('[data-action="clear-key"]').forEach((btn) => {
    btn.onclick = () => {
      const prov = state.draft!.providers[Number(btn.dataset.idx)];
      state.revealEpoch += 1;
      delete state.revealedKeys[prov.id];
      delete state.showUnsavedKeys[prov.id];
      prov.apiKey = '';
      prov.clearApiKey = true;
      prov.hasApiKey = false;
      prov.apiKeyMasked = '';
      prov.apiKeyLength = 0;
      prov.keySource = prov.hasEnvKey ? 'env' : 'none';
      markDirty();
      render();
      showToast('已标记清除该 Key，点击「保存配置」生效');
    };
  });

  document.querySelectorAll<HTMLButtonElement>('[data-action="remove-provider"]').forEach((btn) => {
    btn.onclick = () => {
      state.revealEpoch += 1;
      const removed = state.draft!.providers.splice(Number(btn.dataset.idx), 1)[0];
      if (removed) {
        delete state.revealedKeys[removed.id];
        delete state.showUnsavedKeys[removed.id];
      }
      healAllRolesDraft();
      markDirty();
      render();
    };
  });

  document.querySelectorAll<HTMLButtonElement>('[data-action="pick-provider-model"]').forEach((btn) => {
    btn.onclick = () => {
      const prov = state.draft!.providers[Number(btn.dataset.idx)];
      const model = btn.dataset.model || '';
      if (!prov || !model) return;
      prov.defaultModel = model;
      markDirty();
      render();
    };
  });

  document.querySelectorAll<HTMLButtonElement>('[data-action="toggle-expand-models"]').forEach((btn) => {
    btn.onclick = () => {
      const prov = state.draft!.providers[Number(btn.dataset.idx)];
      if (!prov) return;
      state.expandedModels[prov.id] = !state.expandedModels[prov.id];
      render();
    };
  });

  document.querySelectorAll<HTMLButtonElement>('[data-action="test-provider"]').forEach((btn) => {
    btn.onclick = () => void testProvider(Number(btn.dataset.idx));
  });

  const directPhrases = document.getElementById('direct-phrases') as HTMLTextAreaElement | null;
  if (directPhrases) {
    directPhrases.oninput = () => {
      state.draft!.orchestration.directPhrases = directPhrases.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      markDirty();
    };
  }

  const simMode = document.getElementById('sim-mode') as HTMLSelectElement | null;
  if (simMode) {
    simMode.onchange = () => {
      state.simMode = simMode.value as typeof state.simMode;
    };
  }

  const simInput = document.getElementById('sim-input') as HTMLInputElement | null;
  if (simInput) {
    simInput.oninput = () => { state.simPrompt = simInput.value; };
    simInput.onkeydown = (e) => { if (e.key === 'Enter') void previewOrch(); };
  }
  const simCwd = document.getElementById('sim-cwd') as HTMLInputElement | null;
  if (simCwd) {
    simCwd.oninput = () => { state.simCwd = simCwd.value; };
    simCwd.onkeydown = (e) => { if (e.key === 'Enter') void previewOrch(); };
  }
  const btnSim = document.getElementById('btn-sim');
  if (btnSim) btnSim.onclick = () => void previewOrch();

  const excludedInput = document.getElementById('excluded-project-input') as HTMLInputElement | null;
  const addExcludedProject = () => {
    if (!excludedInput || !state.draft) return;
    const list = Array.isArray(state.draft.orchestration.excludedProjects)
      ? [...state.draft.orchestration.excludedProjects]
      : [];
    if (list.length >= MAX_EXCLUDED_PROJECTS) {
      showToast(`免编排项目最多只能添加 ${MAX_EXCLUDED_PROJECTS} 项`, false);
      return;
    }
    const check = validateExcludedProjectInput(excludedInput.value);
    if (!check.ok) {
      showToast(check.reason, false);
      return;
    }
    const exists = list.some((item) => item.toLowerCase() === check.value.toLowerCase());
    if (exists) {
      showToast('该免编排规则已存在', false);
      excludedInput.value = '';
      return;
    }
    list.push(check.value);
    state.draft.orchestration.excludedProjects = list;
    markDirty();
    excludedInput.value = '';
    render();
  };
  if (excludedInput) {
    excludedInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addExcludedProject();
      }
    };
  }
  const btnAddExcluded = document.getElementById('btn-add-excluded');
  if (btnAddExcluded) {
    btnAddExcluded.onclick = () => addExcludedProject();
  }
  document.querySelectorAll<HTMLButtonElement>('[data-action="remove-excluded"]').forEach((btn) => {
    btn.onclick = () => {
      if (!state.draft) return;
      const idx = Number(btn.dataset.idx);
      const list = Array.isArray(state.draft.orchestration.excludedProjects)
        ? [...state.draft.orchestration.excludedProjects]
        : [];
      if (Number.isInteger(idx) && idx >= 0 && idx < list.length) {
        list.splice(idx, 1);
        state.draft.orchestration.excludedProjects = list;
        markDirty();
        render();
      }
    };
  });
}

async function reloadState(keepDirtyDraft = false): Promise<void> {
  clearRevealedKeys();
  try {
    const res = await app.callServerTool({ name: 'orzic_app_get_state', arguments: {} });
    applyPayload(res.structuredContent, keepDirtyDraft);
  } catch (err: any) {
    showToast(`读取状态失败：${err?.message || err}`, false);
  }
}

async function revealProviderKey(providerId: string): Promise<void> {
  const epoch = state.revealEpoch;
  state.revealingProvider[providerId] = true;
  render();
  try {
    const res = await app.callServerTool({
      name: 'orzic_app_reveal_provider_key',
      arguments: { providerId, uiToken: getUiToken() },
    });
    if (res.isError) throw new Error(res.content?.map((c: any) => c.text).join(' ') || '读取失败');
    const sc = res.structuredContent as { apiKey?: string; hasApiKey?: boolean };
    const prov = state.draft?.providers.find((p) => p.id === providerId);
    const stillSafe =
      epoch === state.revealEpoch &&
      state.tab === 'providers' &&
      Boolean(prov) &&
      !prov?.apiKey &&
      !prov?.clearApiKey;
    if (!stillSafe) return;
    if (sc?.hasApiKey && typeof sc.apiKey === 'string' && sc.apiKey) {
      state.revealedKeys[providerId] = sc.apiKey;
      scheduleRevealAutoHide();
    } else {
      showToast('该服务商尚未保存私有 Key', false);
    }
  } catch (err: any) {
    showToast(`查看 Key 失败：${err?.message || err}`, false);
  } finally {
    delete state.revealingProvider[providerId];
    render();
  }
}

async function saveAll(): Promise<void> {
  if (!state.draft || state.saving) return;
  clearRevealedKeys();
  state.saving = true;
  render();
  try {
    const res = await app.callServerTool({ name: 'orzic_app_save_config', arguments: { config: state.draft } });
    if (res.isError) throw new Error(res.content?.map((c: any) => c.text).join(' ') || '保存失败');
    state.dirty = false;
    applyPayload(res.structuredContent, false);
    showToast('配置已保存，下一轮对话立即生效', true);
  } catch (err: any) {
    showToast(`保存失败：${err?.message || err}`, false);
  } finally {
    state.saving = false;
    render();
  }
}

async function refreshCatalog(): Promise<void> {
  clearRevealedKeys();
  state.refreshing = true;
  render();
  try {
    const res = await app.callServerTool({ name: 'orzic_app_refresh_catalog', arguments: {} });
    if (res.isError) throw new Error(res.content?.map((c: any) => c.text).join(' ') || '刷新失败');
    applyPayload(res.structuredContent, true);
    const sc = res.structuredContent as {
      externalRefresh?: Array<{ id: string; name: string; ok: boolean; count: number; error?: string }>;
    };
    const extList = Array.isArray(sc?.externalRefresh) ? sc.externalRefresh : [];
    for (const item of extList) {
      if (item.ok) {
        state.providerNotice[item.id] = item.count === 0
          ? { ok: true, msg: '接口返回空列表，已保留原缓存模型' }
          : { ok: true, msg: `已同步 ${item.count} 个模型` };
      } else {
        state.providerNotice[item.id] = { ok: false, msg: `刷新失败：${item.error || '未知错误'}` };
      }
    }
    const okCount = extList.filter((x) => x.ok).length;
    const totalModels = extList.reduce((sum, x) => sum + (x.ok ? Number(x.count || 0) : 0), 0);
    showToast(
      `已刷新目录：Antigravity ${state.models.length} 个模型 · 外部服务商 ${okCount}/${extList.length} 个成功（共 ${totalModels} 个模型）`,
      true,
    );
  } catch (err: any) {
    showToast(`刷新失败：${err?.message || err}`, false);
  } finally {
    state.refreshing = false;
    render();
  }
}

async function testProvider(idx: number): Promise<void> {
  const prov = state.draft?.providers[idx];
  if (!prov) return;
  clearRevealedKeys();
  state.testingProvider = prov.id;
  render();
  try {
    const res = await app.callServerTool({
      name: 'orzic_app_test_provider',
      arguments: {
        providerId: prov.id,
        override: { name: prov.name, baseUrl: prov.baseUrl, apiKeyEnv: prov.apiKeyEnv, apiKey: prov.apiKey || '' },
      },
    });
    if (res.isError) throw new Error(res.content?.map((c: any) => c.text).join(' ') || '连接失败');
    const sc = res.structuredContent as { models?: string[] };
    const list = Array.isArray(sc?.models) ? sc.models : [];
    prov.cachedModels = list;
    state.providerNotice[prov.id] = { ok: true, msg: `连通成功，拉取 ${list.length} 个模型` };
    showToast(`${prov.name} 连通成功（${list.length} 个模型）`, true);
  } catch (err: any) {
    state.providerNotice[prov.id] = { ok: false, msg: `失败：${String(err?.message || err)}` };
    showToast(`${prov.name} 测试失败`, false);
  } finally {
    state.testingProvider = '';
    render();
  }
}

async function previewOrch(): Promise<void> {
  const prompt = state.simPrompt.trim();
  if (!prompt) { showToast('请先输入预览句子', false); return; }
  if (state.dirty) await saveAll();
  state.simBusy = true;
  render();
  try {
    const res = await app.callServerTool({
      name: 'orzic_app_preview_orchestration',
      arguments: {
        prompt,
        nativeMode: state.simMode,
        ...(state.simCwd.trim() ? { cwd: state.simCwd.trim() } : {}),
      },
    });
    if (res.isError) throw new Error(res.content?.map((c: any) => c.text).join(' ') || '预览失败');
    state.simResult = res.structuredContent;
  } catch (err: any) {
    showToast(`预览失败：${err?.message || err}`, false);
  } finally {
    state.simBusy = false;
    render();
  }
}

function syncTheme(theme?: string): void {
  const resolved = theme === 'light' ? 'light' : 'dark';
  applyDocumentTheme(resolved);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
}

app.ontoolinput = () => {};
app.ontoolresult = (result: any) => {
  if (result?.structuredContent?.config) applyPayload(result.structuredContent, true);
};
app.onhostcontextchanged = (ctx: any) => {
  if (ctx?.theme) syncTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function boot(): Promise<void> {
  try {
    await app.connect();
    const ctx = app.getHostContext();
    syncTheme(ctx?.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    await reloadState(false);
  } catch (err: any) {
    root.innerHTML = `<div class="empty">连接宿主失败：${esc(err?.message || err)}</div>`;
  }
}

function hasVisibleSecretState(): boolean {
  return Object.keys(state.revealedKeys).length > 0 || Object.keys(state.showUnsavedKeys).length > 0;
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && (hasVisibleSecretState() || Object.keys(state.revealingProvider).length > 0)) {
    clearRevealedKeys();
    render();
  }
});
window.addEventListener('blur', () => {
  if (hasVisibleSecretState() || Object.keys(state.revealingProvider).length > 0) {
    clearRevealedKeys();
    render();
  }
});
window.addEventListener('pagehide', () => clearRevealedKeys());
window.addEventListener('beforeunload', () => clearRevealedKeys());

window.addEventListener('resize', () => positionTabPill(false));

void boot();
