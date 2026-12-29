import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  normalizeModelIds,
  readResponseTextLimited,
  sanitizeUpstreamError,
  validateExternalBaseUrl,
  writeJsonAtomic,
} from './config.mjs';

const CACHE_TTL_MS = 10 * 60 * 1000;
const EFFORT_ORDER = ['Low', 'Medium', 'High', 'XHigh', 'Max'];

export const BUILTIN_AGY_MODELS = [
  {
    family: 'Gemini Neon',
    efforts: ['Low', 'Medium', 'High', 'XHigh'],
    subagentSupported: true,
    note: '旗舰推理与复杂架构规划',
  },
  {
    family: 'Gemini Carbon',
    efforts: ['Low', 'Medium', 'High'],
    subagentSupported: true,
    note: '均衡规划与代码审查',
  },
  {
    family: 'Gemini Helium',
    efforts: ['Low', 'Medium', 'High', 'XHigh'],
    subagentSupported: true,
    note: '高速省额，适合主力对话与执行',
  },
  {
    family: 'Gemini Hydrogen',
    efforts: ['Low', 'Medium', 'High', 'XHigh'],
    subagentSupported: true,
    note: '极轻量执行与快速任务',
  },
  {
    family: 'Orchestrator (Neon)',
    efforts: [],
    subagentSupported: true,
    note: '内置 Orchestrator 预设',
  },
  {
    family: 'Orchestrator (Carbon)',
    efforts: [],
    subagentSupported: true,
    note: '内置 Orchestrator 预设',
  },
  {
    family: 'pro',
    efforts: [],
    subagentSupported: true,
    note: 'Antigravity 别名（Pro 档）',
  },
  {
    family: 'flash',
    efforts: [],
    subagentSupported: true,
    note: 'Antigravity 别名（Flash 档）',
  },
  {
    family: 'flash_lite',
    efforts: [],
    subagentSupported: true,
    note: 'Antigravity 别名（最轻档）',
  },
  {
    family: 'inherit',
    efforts: [],
    subagentSupported: true,
    note: '继承当前主对话模型',
  },
];

function cacheFilePath(dataDir) {
  return path.join(dataDir, 'agy-models-cache.json');
}

function sortEfforts(efforts) {
  return [...new Set(efforts)].sort((a, b) => {
    const ia = EFFORT_ORDER.indexOf(a);
    const ib = EFFORT_ORDER.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}

function isSubagentSupportedFamily(family) {
  if (/claude/i.test(family)) return false;
  return true;
}

export function parseAgyModelsOutput(output) {
  const map = new Map();
  const lines = String(output ?? '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^fetching/i.test(line) || line.startsWith('Available')) continue;
    const match = line.match(/^([a-z0-9._-]+)\s+(.+)$/i);
    if (!match) continue;
    const slug = match[1].trim();
    const label = match[2].trim();
    const effortMatch = label.match(/^(.+?)\s*\((Low|Medium|High|XHigh|Max|Extra)\)$/i);
    let family = label;
    let effort = '';
    if (effortMatch) {
      family = effortMatch[1].trim();
      const rawEff = effortMatch[2].toLowerCase();
      if (rawEff === 'xhigh' || rawEff === 'extra') effort = 'XHigh';
      else effort = rawEff.charAt(0).toUpperCase() + rawEff.slice(1);
    }
    if (!map.has(family)) {
      const supported = isSubagentSupportedFamily(family);
      map.set(family, {
        family,
        efforts: [],
        slugs: {},
        subagentSupported: supported,
        note: supported ? '' : '当前 Antigravity invoke_subagent 不支持 Claude 作为子代理模型',
      });
    }
    const entry = map.get(family);
    if (effort) {
      entry.efforts.push(effort);
      entry.slugs[effort] = slug;
    } else {
      entry.slugs.default = slug;
    }
  }
  return [...map.values()].map((entry) => ({
    ...entry,
    efforts: sortEfforts(entry.efforts),
  }));
}

function mergeCatalog(discovered) {
  const map = new Map();
  for (const item of BUILTIN_AGY_MODELS) {
    map.set(item.family, {
      family: item.family,
      efforts: [...item.efforts],
      slugs: {},
      subagentSupported: item.subagentSupported,
      note: item.note,
    });
  }
  for (const item of discovered) {
    const prev = map.get(item.family);
    if (prev) {
      prev.efforts = sortEfforts([...prev.efforts, ...item.efforts]);
      prev.slugs = { ...prev.slugs, ...item.slugs };
      prev.subagentSupported = item.subagentSupported;
      if (item.note) prev.note = item.note;
    } else {
      map.set(item.family, item);
    }
  }
  return [...map.values()];
}

export function getAntigravityCatalog(dataDir, { forceRefresh = false, allowShell = true } = {}) {
  const file = cacheFilePath(dataDir);
  if (!forceRefresh) {
    try {
      const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (
        cached &&
        Array.isArray(cached.models) &&
        typeof cached.fetchedAt === 'number' &&
        Date.now() - cached.fetchedAt < CACHE_TTL_MS
      ) {
        return {
          models: cached.models,
          source: cached.source || 'cache',
          fetchedAt: new Date(cached.fetchedAt).toISOString(),
        };
      }
    } catch {
      // miss cache
    }
  }

  if (!forceRefresh && !allowShell) {
    return {
      models: mergeCatalog([]),
      source: 'builtin',
      fetchedAt: null,
    };
  }

  let discovered = [];
  let source = 'builtin';
  try {
    const out = execFileSync('agy', ['models'], {
      encoding: 'utf8',
      timeout: 8000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    discovered = parseAgyModelsOutput(out);
    if (discovered.length > 0) source = 'agy';
  } catch {
    source = 'builtin';
  }

  const models = mergeCatalog(discovered);
  const now = Date.now();
  try {
    writeJsonAtomic(file, { fetchedAt: now, source, models });
  } catch {
    // ignore cache write failure
  }
  return {
    models,
    source,
    fetchedAt: new Date(now).toISOString(),
  };
}

export function resolveSubagentModelString(roleCfg, catalogModels = BUILTIN_AGY_MODELS) {
  if (!roleCfg || typeof roleCfg !== 'object') return 'Gemini Helium (Medium)';
  if (typeof roleCfg.customModelLabel === 'string' && roleCfg.customModelLabel.trim()) {
    return roleCfg.customModelLabel.trim();
  }
  const family = String(roleCfg.modelFamily || 'Gemini Helium').trim();
  const effort = String(roleCfg.effort ?? roleCfg.agyEffort ?? '').trim();
  const meta = catalogModels.find((m) => m.family === family);
  if (meta && Array.isArray(meta.efforts) && meta.efforts.length === 0) {
    return family;
  }
  if (!effort || effort.toLowerCase() === 'default' || effort.toLowerCase() === 'off') {
    if (meta && meta.efforts && meta.efforts.length > 0) {
      return `${family} (${meta.efforts.includes('Medium') ? 'Medium' : meta.efforts[0]})`;
    }
    return family;
  }
  const normalizedEffort = effort.toLowerCase() === 'xhigh'
    ? 'XHigh'
    : effort.charAt(0).toUpperCase() + effort.slice(1).toLowerCase();
  if (meta && Array.isArray(meta.efforts) && meta.efforts.length > 0 && !meta.efforts.includes(normalizedEffort)) {
    const fallback = meta.efforts.includes('High') ? 'High' : meta.efforts[meta.efforts.length - 1];
    return `${family} (${fallback})`;
  }
  return `${family} (${normalizedEffort})`;
}

export function resolveReviewSubagentModelString(reviewCfg, catalogModels = BUILTIN_AGY_MODELS) {
  return resolveSubagentModelString(
    {
      modelFamily: reviewCfg?.modelFamily || 'Gemini Carbon',
      effort: reviewCfg?.agyEffort || 'Medium',
      customModelLabel: reviewCfg?.customModelLabel || '',
    },
    catalogModels,
  );
}

export async function fetchExternalModels(provider, apiKey, timeoutMs = 6000) {
  const { url: normalizedBase } = validateExternalBaseUrl(provider?.baseUrl);
  const headers = { Accept: 'application/json' };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const url = normalizedBase.endsWith('/models') ? normalizedBase : `${normalizedBase}/models`;
  const resp = await fetch(url, {
    method: 'GET',
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (resp.status >= 300 && resp.status < 400) {
    throw new Error('安全策略拒绝外部接口重定向');
  }
  if (!resp.ok) {
    const rawErr = await readResponseTextLimited(resp, 8 * 1024, { truncateOnLimit: true }).catch(() => '');
    const safeErr = sanitizeUpstreamError(rawErr, apiKey);
    throw new Error(`HTTP ${resp.status}${safeErr ? `: ${safeErr}` : ''}`);
  }
  const bodyText = await readResponseTextLimited(resp, 2 * 1024 * 1024);
  const json = JSON.parse(bodyText);
  const list = Array.isArray(json?.data)
    ? json.data
    : Array.isArray(json?.models)
      ? json.models
      : [];
  const rawIds = list.map((item) => (typeof item === 'string' ? item : item?.id || item?.name || ''));
  return normalizeModelIds(rawIds).sort((a, b) => a.localeCompare(b));
}
