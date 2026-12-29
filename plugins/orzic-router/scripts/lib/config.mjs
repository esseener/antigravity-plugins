import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const CONFIG_VERSION = 2;
export const MAX_LOG_ENTRIES = 200;
export const MAX_CACHED_MODELS = 500;
export const MAX_MODEL_ID_LEN = 160;
export const ALLOWED_API_KEY_ENV_RE = /^(?:[A-Z][A-Z0-9_]*_API_KEY|ORZIC_[A-Z0-9_]+)$/;

export function isAllowedApiKeyEnv(envName) {
  return typeof envName === 'string' && ALLOWED_API_KEY_ENV_RE.test(envName.trim());
}

export const DEFAULT_PROVIDERS = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    apiKey: '',
    defaultModel: 'deepseek-chat',
    cachedModels: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKeyEnv: 'OPENROUTER_API_KEY',
    apiKey: '',
    defaultModel: 'deepseek/deepseek-chat',
    cachedModels: [],
  },
  {
    id: 'ollama',
    name: 'Ollama (Local)',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKeyEnv: '',
    apiKey: '',
    defaultModel: 'qwen2.5-coder:14b',
    cachedModels: [],
  },
];

export const MAX_EXCLUDED_PROJECTS = 50;
export const MAX_EXCLUDED_PROJECT_LEN = 200;

export const DEFAULT_CONFIG = {
  version: CONFIG_VERSION,
  updatedAt: null,
  orchestration: {
    enabled: true,
    strictSupervisor: true,
    showBanner: true,
    liveHud: true,
    autoReviewOnStop: true,
    nativeModeCoop: true,
    conciseVisualMode: true,
    gitCheckpoints: true,
    directPhrases: [],
    excludedProjects: [],
  },
  providers: DEFAULT_PROVIDERS,
  roles: {
    scout: {
      enabled: true,
      backend: 'subagent',
      providerId: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: '',
      modelFamily: 'Gemini Hydrogen',
      effort: 'Medium',
      customModelLabel: '',
    },
    sonic: {
      enabled: true,
      backend: 'subagent',
      providerId: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: '',
      modelFamily: 'Gemini Hydrogen',
      effort: 'Low',
      customModelLabel: '',
    },
    task: {
      enabled: true,
      backend: 'subagent',
      providerId: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: '',
      modelFamily: 'Gemini Helium',
      effort: 'Medium',
      customModelLabel: '',
    },
    architect: {
      enabled: true,
      backend: 'subagent',
      providerId: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: '',
      modelFamily: 'Gemini Neon',
      effort: 'XHigh',
      customModelLabel: '',
    },
    reviewer: {
      enabled: true,
      backend: 'subagent',
      providerId: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: '',
      effort: 'off',
      modelFamily: 'Gemini Carbon',
      agyEffort: 'Medium',
      customModelLabel: '',
      timeoutMs: 25000,
      maxReworkRounds: 2,
      minSeverity: 'P1',
    },
    security: {
      enabled: true,
      backend: 'subagent',
      policy: 'on_risk',
      providerId: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: '',
      effort: 'off',
      modelFamily: 'Gemini Carbon',
      agyEffort: 'High',
      customModelLabel: '',
      timeoutMs: 25000,
      minSeverity: 'high',
    },
  },
};

export function resolveDataDir(cliDataDir = '') {
  if (cliDataDir && cliDataDir.trim()) return path.resolve(cliDataDir.trim());
  if (process.env.ORZIC_ROUTER_DATA_DIR && process.env.ORZIC_ROUTER_DATA_DIR.trim()) {
    return path.resolve(process.env.ORZIC_ROUTER_DATA_DIR.trim());
  }
  if (process.env.PLUGIN_DATA && process.env.PLUGIN_DATA.trim()) {
    return path.resolve(process.env.PLUGIN_DATA.trim());
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'orzic-router');
}

export function parseDataDirFromArgv(argv = process.argv.slice(2)) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--data-dir' && i + 1 < argv.length) {
      return argv[i + 1];
    }
    if (arg.startsWith('--data-dir=')) {
      return arg.slice('--data-dir='.length);
    }
  }
  return '';
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
}

const RENAME_RETRY_DELAYS_MS = [10, 20, 40, 60, 80, 100];
const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

export function sleepSync(delayMs) {
  if (!Number.isFinite(delayMs) || delayMs <= 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.round(delayMs));
}

function renameWithRetrySync(tmpPath, targetPath) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(tmpPath, targetPath);
      return;
    } catch (err) {
      if (RETRYABLE_RENAME_CODES.has(err?.code) && attempt < RENAME_RETRY_DELAYS_MS.length) {
        sleepSync(RENAME_RETRY_DELAYS_MS[attempt]);
        continue;
      }
      throw err;
    }
  }
}

export function writeJsonAtomic(filePath, value) {
  const dir = path.dirname(filePath);
  ensureDir(dir);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  try {
    renameWithRetrySync(tmp, filePath);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

export function configPath(dataDir) {
  return path.join(dataDir, 'config.json');
}

export function sessionsPath(dataDir) {
  return path.join(dataDir, 'sessions.json');
}

export function historyPath(dataDir) {
  return path.join(dataDir, 'history.jsonl');
}

export function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeStringArray(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const item of value) {
    const s = String(item ?? '').trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

export const BLOCKED_EXCLUDED_FOLDER_NAMES = new Set([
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

function safeRealpathIfExists(p) {
  try {
    if (fs.existsSync(p)) {
      return fs.realpathSync(p);
    }
  } catch {
    // ignore fs errors
  }
  return p;
}

export function normalizeExclusionPath(raw) {
  let s = String(raw ?? '').replace(/[\u0000-\u001f\u007f]+/g, '').trim();
  if (!s) return '';
  if (/^(?:\\\\|\/\/)/.test(s)) {
    return '';
  }
  if (/^file:\/\/localhost\//i.test(s)) {
    s = s.slice('file://localhost'.length);
  } else if (/^file:\/\//i.test(s)) {
    s = s.slice('file://'.length);
  }
  if (s.includes('%')) {
    try {
      s = decodeURIComponent(s);
    } catch {
      // keep raw on malformed percent-encoding
    }
  }
  if (/^(?:\\\\|\/\/)/.test(s)) {
    return '';
  }
  if (/^\/[a-zA-Z]:(?:[\\/]|$)/.test(s)) {
    s = s.slice(1);
  }
  if (/^[a-zA-Z]:$/.test(s)) {
    return `${s.toLowerCase()}/`;
  }
  let normalized;
  if (/^[a-zA-Z]:[\\/]/.test(s)) {
    normalized = path.win32.resolve(s);
  } else if (s.startsWith('/')) {
    normalized = path.posix.normalize(s);
  } else if (s.includes('/') || s.includes('\\')) {
    normalized = path.resolve(s);
  } else {
    return s.toLowerCase();
  }
  if (/^(?:\\\\|\/\/)/.test(normalized)) {
    return '';
  }
  normalized = safeRealpathIfExists(normalized);
  const slashed = normalized.replace(/\\/g, '/').toLowerCase();
  if (/^[a-z]:\/+$/.test(slashed)) return `${slashed.slice(0, 2)}/`;
  if (/^\/+$/.test(slashed)) return '/';
  return slashed.replace(/\/+$/, '');
}

function getNormalizedHomeDirs() {
  const home = os.homedir();
  const out = new Set();
  for (const cand of [home, safeRealpathIfExists(home)]) {
    const norm = normalizeExclusionPath(cand);
    if (norm) out.add(norm);
  }
  return out;
}

export function validateExcludedProjectRule(raw) {
  if (typeof raw !== 'string') {
    return { ok: false, value: '', isPath: false, normalized: '', reason: '条目必须是字符串' };
  }
  const s = raw
    .replace(/[\u0000-\u001f\u007f]+/g, '')
    .trim()
    .slice(0, MAX_EXCLUDED_PROJECT_LEN);
  if (!s) {
    return { ok: false, value: '', isPath: false, normalized: '', reason: '空规则' };
  }
  if (/^(?:\\\\|\/\/)/.test(s)) {
    return { ok: false, value: s, isPath: true, normalized: '', reason: `不支持 UNC 或设备路径（${s}）` };
  }
  if (/^\.+$/.test(s)) {
    return { ok: false, value: s, isPath: false, normalized: '', reason: `不能使用纯点号规则（${s}）` };
  }
  if (/^[a-z]:[\\/]*$/i.test(s) || /^\/+$/.test(s) || /^\\+$/.test(s)) {
    return { ok: false, value: s, isPath: true, normalized: '', reason: `不能排除磁盘或根目录（${s}）` };
  }

  const looksLikePath = s.includes('/') || s.includes('\\') || s.includes(':') || /^file:\/\//i.test(s);
  if (looksLikePath) {
    const normPath = normalizeExclusionPath(s);
    if (!normPath || /^[a-z]:\/?$/i.test(normPath) || normPath === '/') {
      return { ok: false, value: s, isPath: true, normalized: '', reason: `不能排除磁盘或根目录（${s}）` };
    }
    const homeDirs = getNormalizedHomeDirs();
    if (homeDirs.has(normPath)) {
      return { ok: false, value: s, isPath: true, normalized: '', reason: `不能排除用户主目录（${s}）` };
    }
    const base = path.posix.basename(normPath);
    if (!base || /^\.+$/.test(base) || BLOCKED_EXCLUDED_FOLDER_NAMES.has(base)) {
      return { ok: false, value: s, isPath: true, normalized: '', reason: `路径末级目录名过于宽泛（${s}）` };
    }
    return { ok: true, value: s, isPath: true, normalized: normPath, reason: '' };
  }

  const lower = s.toLowerCase();
  if (BLOCKED_EXCLUDED_FOLDER_NAMES.has(lower)) {
    return { ok: false, value: s, isPath: false, normalized: '', reason: `关键字过于宽泛（${s}）` };
  }
  const isAsciiOnly = /^[\x00-\x7f]+$/.test(s);
  if (isAsciiOnly && s.length < 3) {
    return { ok: false, value: s, isPath: false, normalized: '', reason: `英文/ASCII 关键字至少需要 3 个字符（${s}）` };
  }
  if (!isAsciiOnly && s.length < 2) {
    return { ok: false, value: s, isPath: false, normalized: '', reason: `关键字至少需要 2 个字符（${s}）` };
  }
  return { ok: true, value: s, isPath: false, normalized: lower, reason: '' };
}

export function partitionExcludedProjects(value) {
  if (!Array.isArray(value)) return { valid: [], rejected: [] };
  const seenLower = new Set();
  const valid = [];
  const rejected = [];
  for (const item of value) {
    const res = validateExcludedProjectRule(item);
    if (!res.ok) {
      if (typeof item === 'string' ? item.trim() : item !== undefined && item !== null) {
        rejected.push({ value: String(item).trim().slice(0, 80), reason: res.reason });
      }
      continue;
    }
    const dedupKey = res.isPath ? res.normalized : res.value.toLowerCase();
    if (seenLower.has(dedupKey)) continue;
    seenLower.add(dedupKey);
    if (valid.length >= MAX_EXCLUDED_PROJECTS) {
      rejected.push({ value: res.value, reason: `超过上限（最多 ${MAX_EXCLUDED_PROJECTS} 项）` });
      continue;
    }
    valid.push(res.value);
  }
  return { valid, rejected };
}

function normalizeExcludedProjects(value) {
  return partitionExcludedProjects(value).valid;
}

function clampInt(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function enumOr(val, allowed, fallback) {
  const s = String(val ?? '').trim();
  return allowed.includes(s) ? s : fallback;
}

export function normalizeModelIds(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const item of value) {
    const cleaned = String(item ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_MODEL_ID_LEN);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= MAX_CACHED_MODELS) break;
  }
  return out;
}

function normalizeProvider(raw, existing) {
  const id = String(raw?.id ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!id) return null;
  const clearApiKey = raw?.clearApiKey === true;
  let apiKey = existing?.apiKey ?? '';
  if (clearApiKey) {
    apiKey = '';
  } else if (typeof raw?.apiKey === 'string') {
    const trimmed = raw.apiKey.trim();
    if (trimmed && !trimmed.includes('••') && !trimmed.includes('...')) {
      apiKey = trimmed;
    }
  }
  const rawEnv = String(raw?.apiKeyEnv ?? existing?.apiKeyEnv ?? '').trim();
  const apiKeyEnv = isAllowedApiKeyEnv(rawEnv) ? rawEnv : '';
  return {
    id,
    name: String(raw?.name ?? existing?.name ?? id).trim() || id,
    baseUrl: String(raw?.baseUrl ?? existing?.baseUrl ?? '').trim().replace(/\/+$/, ''),
    apiKeyEnv,
    apiKey,
    defaultModel: String(raw?.defaultModel ?? existing?.defaultModel ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_MODEL_ID_LEN),
    cachedModels: normalizeModelIds(raw?.cachedModels ?? existing?.cachedModels ?? []),
  };
}

function migrateV1ToV2Shape(raw) {
  if (!raw || typeof raw !== 'object') return {};
  if (Number(raw.version) >= 2 && raw.orchestration) return raw;

  const oldRouting = raw.routing && typeof raw.routing === 'object' ? raw.routing : {};
  const oldRoles = raw.roles && typeof raw.roles === 'object' ? raw.roles : {};
  const oldReview = oldRoles.review && typeof oldRoles.review === 'object' ? oldRoles.review : {};
  const oldComplex = oldRoles.complex && typeof oldRoles.complex === 'object' ? oldRoles.complex : {};
  const oldExecute = oldRoles.execute && typeof oldRoles.execute === 'object' ? oldRoles.execute : {};

  return {
    version: CONFIG_VERSION,
    updatedAt: raw.updatedAt ?? null,
    orchestration: {
      enabled: typeof oldRouting.enabled === 'boolean' ? oldRouting.enabled : true,
      strictSupervisor: true,
      showBanner: typeof oldRouting.showBanner === 'boolean' ? oldRouting.showBanner : true,
      liveHud: typeof oldRouting.liveHud === 'boolean' ? oldRouting.liveHud : true,
      autoReviewOnStop: oldReview.backend !== 'off',
      nativeModeCoop: true,
      conciseVisualMode: true,
      gitCheckpoints: true,
      directPhrases: normalizeStringArray(oldRouting.customFastPhrases ?? []),
      excludedProjects: [],
    },
    providers: raw.providers,
    roles: {
      scout: {
        ...DEFAULT_CONFIG.roles.scout,
      },
      sonic: {
        ...DEFAULT_CONFIG.roles.sonic,
      },
      task: {
        enabled: true,
        modelFamily: oldExecute.modelFamily || DEFAULT_CONFIG.roles.task.modelFamily,
        effort: oldExecute.effort || DEFAULT_CONFIG.roles.task.effort,
        customModelLabel: oldExecute.customModelLabel || '',
      },
      architect: {
        enabled: true,
        modelFamily: oldComplex.modelFamily || DEFAULT_CONFIG.roles.architect.modelFamily,
        effort: oldComplex.effort || DEFAULT_CONFIG.roles.architect.effort,
        customModelLabel: oldComplex.customModelLabel || '',
      },
      reviewer: {
        ...DEFAULT_CONFIG.roles.reviewer,
        ...(oldReview.backend ? { backend: oldReview.backend } : {}),
        ...(oldReview.providerId ? { providerId: oldReview.providerId } : {}),
        ...(oldReview.model ? { model: oldReview.model } : {}),
        ...(oldReview.effort ? { effort: oldReview.effort } : {}),
        ...(oldReview.modelFamily ? { modelFamily: oldReview.modelFamily } : {}),
        ...(oldReview.agyEffort ? { agyEffort: oldReview.agyEffort } : {}),
        ...(oldReview.customModelLabel !== undefined ? { customModelLabel: oldReview.customModelLabel } : {}),
        ...(oldReview.timeoutMs !== undefined ? { timeoutMs: oldReview.timeoutMs } : {}),
        ...(oldReview.maxReworkRounds !== undefined ? { maxReworkRounds: oldReview.maxReworkRounds } : {}),
        ...(oldReview.minSeverity ? { minSeverity: oldReview.minSeverity } : {}),
      },
      security: {
        ...DEFAULT_CONFIG.roles.security,
        ...(oldReview.providerId ? { providerId: oldReview.providerId } : {}),
        ...(oldReview.model ? { model: oldReview.model } : {}),
      },
    },
  };
}

export function normalizeConfig(rawInput, existing = null) {
  const base = cloneJson(DEFAULT_CONFIG);
  const prev = existing && typeof existing === 'object' ? existing : base;
  const src = migrateV1ToV2Shape(rawInput);

  const os_ = src.orchestration && typeof src.orchestration === 'object' ? src.orchestration : {};
  const op = prev.orchestration && typeof prev.orchestration === 'object' ? prev.orchestration : base.orchestration;
  const orchestration = {
    enabled: typeof os_.enabled === 'boolean' ? os_.enabled : Boolean(op.enabled ?? true),
    strictSupervisor: typeof os_.strictSupervisor === 'boolean' ? os_.strictSupervisor : Boolean(op.strictSupervisor ?? true),
    showBanner: typeof os_.showBanner === 'boolean' ? os_.showBanner : Boolean(op.showBanner ?? true),
    liveHud: typeof os_.liveHud === 'boolean' ? os_.liveHud : Boolean(op.liveHud ?? true),
    autoReviewOnStop: typeof os_.autoReviewOnStop === 'boolean' ? os_.autoReviewOnStop : Boolean(op.autoReviewOnStop ?? true),
    nativeModeCoop: typeof os_.nativeModeCoop === 'boolean' ? os_.nativeModeCoop : Boolean(op.nativeModeCoop ?? true),
    conciseVisualMode: typeof os_.conciseVisualMode === 'boolean' ? os_.conciseVisualMode : Boolean(op.conciseVisualMode ?? true),
    gitCheckpoints: typeof os_.gitCheckpoints === 'boolean' ? os_.gitCheckpoints : Boolean(op.gitCheckpoints ?? true),
    directPhrases: os_.directPhrases !== undefined
      ? normalizeStringArray(os_.directPhrases)
      : normalizeStringArray(op.directPhrases),
    excludedProjects: os_.excludedProjects !== undefined
      ? normalizeExcludedProjects(os_.excludedProjects)
      : normalizeExcludedProjects(op.excludedProjects),
  };

  const prevProviderMap = new Map(
    (Array.isArray(prev.providers) ? prev.providers : base.providers)
      .filter((p) => p && p.id)
      .map((p) => [String(p.id), p]),
  );

  let providers;
  if (Array.isArray(src.providers)) {
    providers = [];
    const seen = new Set();
    for (const item of src.providers) {
      const normalized = normalizeProvider(item, prevProviderMap.get(String(item?.id ?? '')));
      if (!normalized || seen.has(normalized.id)) continue;
      seen.add(normalized.id);
      providers.push(normalized);
    }
    if (providers.length === 0) {
      providers = cloneJson(DEFAULT_PROVIDERS);
    }
  } else {
    providers = (Array.isArray(prev.providers) && prev.providers.length > 0 ? prev.providers : base.providers)
      .map((item) => normalizeProvider(item, item))
      .filter(Boolean);
  }

  const rs = src.roles && typeof src.roles === 'object' ? src.roles : {};
  const rp = prev.roles && typeof prev.roles === 'object' ? prev.roles : base.roles;

  const normalizeReasoningEffort = (val) => {
    const lower = String(val ?? '').trim().toLowerCase();
    return ['low', 'medium', 'high', 'xhigh'].includes(lower) ? lower : '';
  };

  const mergeSimpleRole = (name) => {
    const d = base.roles[name];
    const p = rp[name] && typeof rp[name] === 'object' ? rp[name] : d;
    const s = rs[name] && typeof rs[name] === 'object' ? rs[name] : {};
    return {
      enabled: typeof s.enabled === 'boolean' ? s.enabled : Boolean(p.enabled ?? d.enabled),
      backend: enumOr(s.backend ?? p.backend, ['subagent', 'external'], d.backend),
      providerId: String(s.providerId ?? p.providerId ?? d.providerId).trim(),
      model: String(s.model ?? p.model ?? d.model).trim(),
      reasoningEffort: normalizeReasoningEffort(s.reasoningEffort ?? p.reasoningEffort ?? d.reasoningEffort),
      modelFamily: String(s.modelFamily ?? p.modelFamily ?? d.modelFamily).trim() || d.modelFamily,
      effort: String(s.effort ?? p.effort ?? d.effort).trim(),
      customModelLabel: String(s.customModelLabel ?? p.customModelLabel ?? '').trim(),
    };
  };

  const mergeGateRole = (name, isSecurity) => {
    const d = base.roles[name];
    const p = rp[name] && typeof rp[name] === 'object' ? rp[name] : d;
    const s = rs[name] && typeof rs[name] === 'object' ? rs[name] : {};
    const backendInput = enumOr(s.backend ?? p.backend, ['subagent', 'external', 'off'], d.backend);
    let enabled;
    if (typeof s.enabled === 'boolean') {
      enabled = s.enabled;
    } else if (s.backend === 'off') {
      enabled = false;
    } else if (s.backend === 'subagent' || s.backend === 'external') {
      enabled = true;
    } else {
      enabled = p.enabled !== undefined ? Boolean(p.enabled) : backendInput !== 'off';
    }
    let backend = backendInput;
    if (s.backend === 'off' && s.enabled !== true) {
      enabled = false;
    } else if (enabled && backend === 'off') {
      backend = 'subagent';
    }
    if (!enabled && s.backend === 'off') {
      backend = 'off';
    }

    const rawSEff = s.effort !== undefined ? String(s.effort).trim() : '';
    const agyEffortValues = ['Low', 'Medium', 'High', 'XHigh'];
    const sEffIsAgy = agyEffortValues.includes(rawSEff);

    let reasoningEffort;
    if (s.reasoningEffort !== undefined) {
      reasoningEffort = normalizeReasoningEffort(s.reasoningEffort);
    } else if (s.effort !== undefined && !sEffIsAgy) {
      reasoningEffort = normalizeReasoningEffort(rawSEff);
    } else {
      reasoningEffort = normalizeReasoningEffort(p.reasoningEffort ?? (p.effort && p.effort !== 'off' ? p.effort : ''));
    }

    const effort = reasoningEffort || 'off';
    const agyEffort = String(
      s.agyEffort ?? (sEffIsAgy ? rawSEff : undefined) ?? p.agyEffort ?? d.agyEffort,
    ).trim();

    const baseRole = {
      enabled,
      backend,
      providerId: String(s.providerId ?? p.providerId ?? d.providerId).trim(),
      model: String(s.model ?? p.model ?? d.model).trim(),
      reasoningEffort,
      effort,
      modelFamily: String(s.modelFamily ?? p.modelFamily ?? d.modelFamily).trim() || d.modelFamily,
      agyEffort,
      customModelLabel: String(s.customModelLabel ?? p.customModelLabel ?? '').trim(),
      timeoutMs: clampInt(s.timeoutMs ?? p.timeoutMs, d.timeoutMs, 3000, 32000),
    };

    if (isSecurity) {
      return {
        ...baseRole,
        policy: enumOr(s.policy ?? s.trigger ?? p.policy, ['on_risk', 'always'], d.policy),
        minSeverity: enumOr(s.minSeverity ?? s.failOnSeverity ?? p.minSeverity, ['critical', 'high'], d.minSeverity),
      };
    }
    return {
      ...baseRole,
      maxReworkRounds: clampInt(s.maxReworkRounds ?? p.maxReworkRounds, d.maxReworkRounds, 0, 3),
      minSeverity: enumOr(s.minSeverity ?? s.failOnSeverity ?? p.minSeverity, ['P0', 'P1'], d.minSeverity),
    };
  };

  const roles = {
    scout: mergeSimpleRole('scout'),
    sonic: mergeSimpleRole('sonic'),
    task: mergeSimpleRole('task'),
    architect: mergeSimpleRole('architect'),
    reviewer: mergeGateRole('reviewer', false),
    security: mergeGateRole('security', true),
  };

  const staleDefaultModels = new Set([
    'deepseek-chat',
    'deepseek-reasoner',
    'deepseek/deepseek-chat',
    'qwen2.5-coder:14b',
  ]);
  const healRoleProvider = (role) => {
    if (!providers.length) {
      if (role.backend === 'external') {
        role.backend = 'subagent';
      }
      return;
    }
    const valid = providers.some((p) => p.id === role.providerId);
    if (valid) return;
    const target = providers[0];
    role.providerId = target.id;
    const fallbackModel = target.defaultModel || (Array.isArray(target.cachedModels) ? target.cachedModels[0] : '') || '';
    if (
      fallbackModel &&
      (!role.model || (target.id !== 'deepseek' && staleDefaultModels.has(role.model)))
    ) {
      role.model = fallbackModel;
    }
  };
  for (const roleKey of ['scout', 'sonic', 'task', 'architect', 'reviewer', 'security']) {
    healRoleProvider(roles[roleKey]);
  }

  return {
    version: CONFIG_VERSION,
    updatedAt: src.updatedAt ?? prev.updatedAt ?? null,
    orchestration,
    providers,
    roles,
  };
}

export function loadConfig(dataDir) {
  const file = configPath(dataDir);
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return normalizeConfig(raw, null);
  } catch {
    return cloneJson(DEFAULT_CONFIG);
  }
}

export function saveConfig(dataDir, nextConfig, { preserveMaskedKeys = true } = {}) {
  const existing = preserveMaskedKeys ? loadConfig(dataDir) : null;
  const normalized = normalizeConfig(nextConfig, existing);
  normalized.updatedAt = new Date().toISOString();
  writeJsonAtomic(configPath(dataDir), normalized);
  return normalized;
}

export function maskSecret(secret) {
  const s = String(secret ?? '');
  const len = s.length;
  if (len === 0) return '';
  if (len <= 2) return '•'.repeat(len);
  if (len <= 6) return `${s.slice(0, 1)}${'•'.repeat(Math.max(2, len - 2))}${s.slice(-1)}`;
  if (len <= 10) return `${s.slice(0, 2)}••••${s.slice(-2)}`;
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

export function validateExternalBaseUrl(baseUrl) {
  const raw = String(baseUrl ?? '').trim();
  if (!raw) {
    throw new Error('服务商 Base URL 为空');
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('服务商 Base URL 格式无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`不支持的协议：${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Base URL 不允许包含用户名或密码');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('Base URL 不允许包含查询参数或片段');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!host) {
    throw new Error('Base URL 缺少主机名');
  }
  const isBlockedMetadataOrLinkLocal =
    host === '0.0.0.0' ||
    host === '100.100.100.200' ||
    host === 'fd00:ec2::254' ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host === 'metadata.azure.internal' ||
    host === 'instance-data' ||
    /^169\.254\./.test(host) ||
    /^::ffff:169\.254\./i.test(host) ||
    /^::ffff:a9fe:/i.test(host) ||
    /^::a9fe:/i.test(host) ||
    /^64:ff9b::a9fe:/i.test(host) ||
    /^fe[89ab][0-9a-f]?:/i.test(host);
  if (isBlockedMetadataOrLinkLocal) {
    throw new Error(`安全策略拒绝访问链路本地或元数据地址：${host}`);
  }
  const pathname = parsed.pathname.replace(/\/+$/, '');
  return {
    url: `${parsed.origin}${pathname}`,
    origin: parsed.origin,
    pathname,
    hostname: host,
  };
}

export const GIT_SAFE_ARGS = [
  '-c',
  'core.fsmonitor=false',
  '-c',
  `core.hooksPath=${process.platform === 'win32' ? 'NUL' : '/dev/null'}`,
  '--no-pager',
];

const SAFE_ENV_ALLOWLIST_UPPER = new Set([
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'COMSPEC',
  'WINDIR',
  'TEMP',
  'TMP',
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'PROGRAMW6432',
  'PROGRAMDATA',
  'OS',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'NODE_ENV',
  'TERM',
  'COLORTERM',
  'LANG',
  'LC_ALL',
  'CARGO_HOME',
  'RUSTUP_HOME',
  'GOPATH',
  'GOROOT',
  'JAVA_HOME',
  'VIRTUAL_ENV',
  'CONDA_PREFIX',
]);

export function buildSanitizedEnv(sourceEnv = process.env) {
  const clean = {};
  for (const [key, val] of Object.entries(sourceEnv || {})) {
    if (val === undefined) continue;
    if (SAFE_ENV_ALLOWLIST_UPPER.has(key.toUpperCase())) {
      clean[key] = val;
    }
  }
  return clean;
}

export function redactSensitiveText(text) {
  let out = String(text ?? '');
  out = out.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[PRIVATE_KEY_REDACTED]');
  const truncatedKeyIdx = out.search(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/);
  if (truncatedKeyIdx !== -1) {
    out = `${out.slice(0, truncatedKeyIdx)}[PRIVATE_KEY_REDACTED]`;
  }
  out = out.replace(/\b(https?:\/\/)([^/\s:@?#]+):([^/\s@?#]+)@/gi, '$1[CREDENTIALS_REDACTED]@');
  out = out.replace(/\bBearer\s+\S+/gi, 'Bearer [TOKEN_REDACTED]');
  out = out.replace(/^.*(?:authorization|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|secret|cookie|private[_ -]?key)\s*[:=].*$/gim, '[SENSITIVE_LINE_REDACTED]');
  out = out.replace(
    /(["']?(?:api[_-]?key|apikey|x-api-key|access[_-]?token|refresh[_-]?token|client[_-]?secret|auth[_-]?token|secret[_-]?key|password|authorization)["']?\s*[:=]\s*["']?)([^\s"',;}\]]{4,})/gi,
    '$1[REDACTED]',
  );
  out = out.replace(/\b(?:sk-[A-Za-z0-9_-]{6,}|gh[pousr]_[A-Za-z0-9_]{10,}|github_pat_[A-Za-z0-9_]{10,}|AIza[0-9A-Za-z_-]{16,})\b/g, '[TOKEN_REDACTED]');
  return out;
}

export function scrubSecrets(text, secretList = []) {
  let out = String(text ?? '');
  const list = Array.isArray(secretList) ? secretList : [secretList];
  for (const rawSecret of list) {
    const key = String(rawSecret ?? '').trim();
    if (key.length < 4) continue;
    const variants = new Set([key, encodeURIComponent(key)]);
    const b64 = Buffer.from(key, 'utf8').toString('base64');
    if (b64.length >= 6) {
      variants.add(b64);
    }
    for (const variant of variants) {
      if (variant) {
        out = out.split(variant).join('[REDACTED]');
      }
    }
  }
  return redactSensitiveText(out);
}

export function sanitizeUpstreamError(rawText, apiKey = '') {
  let out = scrubSecrets(rawText, apiKey ? [apiKey] : []);
  out = out.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return out.slice(0, 180);
}

export async function readResponseTextLimited(resp, maxBytes = 1024 * 1024, { truncateOnLimit = false } = {}) {
  if (!resp) return '';
  if (resp.body && typeof resp.body.getReader === 'function') {
    const reader = resp.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        const remaining = maxBytes - total;
        if (value.byteLength > remaining) {
          if (remaining > 0) {
            chunks.push(value.subarray(0, remaining));
            total += remaining;
          }
          await reader.cancel().catch(() => {});
          if (truncateOnLimit) break;
          throw new Error(`响应体超过上限 (${maxBytes} 字节)`);
        }
        chunks.push(value);
        total += value.byteLength;
      }
    } finally {
      reader.releaseLock();
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(merged);
  }
  const text = await resp.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    if (truncateOnLimit) return text.slice(0, maxBytes);
    throw new Error(`响应体超过上限 (${maxBytes} 字节)`);
  }
  return text;
}

export function collectSecretKeys(config) {
  if (!config || !Array.isArray(config.providers)) return [];
  const keys = [];
  for (const p of config.providers) {
    const k = resolveProviderApiKey(p);
    if (k) keys.push(k);
  }
  return keys;
}

export function resolveProviderApiKey(provider) {
  if (!provider) return '';
  if (typeof provider.apiKey === 'string' && provider.apiKey.trim()) {
    return provider.apiKey.trim();
  }
  const envName = typeof provider.apiKeyEnv === 'string' ? provider.apiKeyEnv.trim() : '';
  if (isAllowedApiKeyEnv(envName) && process.env[envName] && process.env[envName].trim()) {
    return process.env[envName].trim();
  }
  return '';
}

export function isLocalBaseUrl(baseUrl) {
  const raw = String(baseUrl ?? '').trim();
  if (!raw) return false;
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch {
    return false;
  }
}

export function getProviderById(config, providerId) {
  if (!config || !Array.isArray(config.providers)) return null;
  return config.providers.find((p) => p.id === providerId) || null;
}

export function sanitizeConfigForUi(cfg) {
  const safe = cloneJson(cfg);
  safe.providers = (cfg.providers || []).map((p) => {
    const stored = Boolean(p.apiKey && p.apiKey.trim());
    const envName = p.apiKeyEnv || '';
    const fromEnv = Boolean(isAllowedApiKeyEnv(envName) && process.env[envName] && process.env[envName].trim());
    return {
      id: p.id,
      name: p.name,
      baseUrl: p.baseUrl,
      apiKeyEnv: p.apiKeyEnv,
      defaultModel: p.defaultModel,
      cachedModels: Array.isArray(p.cachedModels) ? p.cachedModels : [],
      hasApiKey: stored,
      hasEnvKey: fromEnv,
      keyConfigured: stored || fromEnv || isLocalBaseUrl(p.baseUrl),
      keySource: stored ? 'stored' : fromEnv ? 'env' : isLocalBaseUrl(p.baseUrl) ? 'local' : 'none',
      apiKeyMasked: stored ? maskSecret(p.apiKey) : '',
      apiKeyLength: (p.apiKey || '').length,
    };
  });
  return safe;
}

export function sanitizeConfigForModel(cfg) {
  const safe = cloneJson(cfg);
  safe.providers = (cfg.providers || []).map((p) => {
    const stored = Boolean(p.apiKey && p.apiKey.trim());
    const envName = p.apiKeyEnv || '';
    const fromEnv = Boolean(isAllowedApiKeyEnv(envName) && process.env[envName] && process.env[envName].trim());
    return {
      id: p.id,
      name: p.name,
      baseUrl: p.baseUrl,
      apiKeyEnv: p.apiKeyEnv,
      defaultModel: p.defaultModel,
      cachedModels: Array.isArray(p.cachedModels) ? p.cachedModels : [],
      keyConfigured: stored || fromEnv || isLocalBaseUrl(p.baseUrl),
    };
  });
  return safe;
}

export function loadSessions(dataDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(sessionsPath(dataDir), 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

export function saveSessions(dataDir, sessions) {
  const entries = Object.entries(sessions || {});
  if (entries.length > 100) {
    entries.sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
    sessions = Object.fromEntries(entries.slice(0, 100));
  }
  writeJsonAtomic(sessionsPath(dataDir), sessions);
}

export function appendLog(dataDir, entry) {
  try {
    const file = historyPath(dataDir);
    ensureDir(path.dirname(file));
    const line = `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`;
    fs.appendFileSync(file, line, { encoding: 'utf8', mode: 0o600 });
    const raw = fs.readFileSync(file, 'utf8');
    const lines = raw.split(/\r?\n/).filter(Boolean);
    if (lines.length > MAX_LOG_ENTRIES) {
      const trimmed = `${lines.slice(-MAX_LOG_ENTRIES).join('\n')}\n`;
      const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
      fs.writeFileSync(tmp, trimmed, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      try {
        renameWithRetrySync(tmp, file);
      } catch (err) {
        try {
          fs.unlinkSync(tmp);
        } catch {
          // ignore cleanup error
        }
        throw err;
      }
    }
  } catch {
    // Logging must never break hooks or MCP calls
  }
}

export function readRecentLogs(dataDir, limit = 30) {
  try {
    const raw = fs.readFileSync(historyPath(dataDir), 'utf8');
    const lines = raw.split(/\r?\n/).filter(Boolean);
    return lines
      .slice(-Math.max(1, limit))
      .reverse()
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}
