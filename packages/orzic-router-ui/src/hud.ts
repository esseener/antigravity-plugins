import {
  App,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

type RoleKey = 'scout' | 'sonic' | 'task' | 'reviewer' | 'security' | 'architect';
type RoleStatus = 'off' | 'idle' | 'running' | 'done' | 'rework' | 'error';

type LiveRoleState = {
  enabled: boolean;
  backend: 'subagent' | 'external' | 'off';
  providerName: string;
  model: string;
  effort: string;
  zeroQuota: boolean;
  status: RoleStatus;
  startedAt: number;
  finishedAt: number;
  durationMs: number;
  runs: number;
  note: string;
};

type LiveRunSnapshot = {
  version: number;
  conversationId: string;
  hudSeq?: number;
  status: 'idle' | 'running' | 'done' | 'rework';
  mode: string;
  supervisor: string;
  taskTitle: string;
  phaseLabel: string;
  activeRole: string;
  startedAt: number;
  updatedAt: number;
  finishedAt: number;
  roles: Record<RoleKey, LiveRoleState>;
  events: Array<{ ts: number; role: string; state: string; detail: string }>;
};

const ROLE_META: Array<{ key: RoleKey; short: string; full: string }> = [
  { key: 'scout', short: '侦察', full: '侦察调研 scout' },
  { key: 'sonic', short: '机械', full: '极速机械手 sonic' },
  { key: 'task', short: '执行', full: '主力执行员 task' },
  { key: 'reviewer', short: '验收', full: '代码验收 reviewer' },
  { key: 'security', short: '审计', full: '安全审计 security' },
  { key: 'architect', short: '顾问', full: '架构顾问 architect' },
];

const MODE_LABELS: Record<string, { label: string; cls: string }> = {
  normal: { label: '主管编排', cls: 'mode-normal' },
  goal: { label: 'Goal', cls: 'mode-goal' },
  swarm: { label: 'Swarm', cls: 'mode-swarm' },
  orchestrator: { label: '退让态', cls: 'mode-orchestrator' },
  direct: { label: '直改', cls: 'mode-direct' },
};

const BASE_POLL_MS = 650;
const MAX_POLL_MS = 10_000;
const AUTO_COLLAPSE_DELAY_MS = 2000;
const COLLAPSE_ANIM_MS = 220;
const RESUME_COLLAPSE_DELAY_MS = 260;
const ARCHIVED_STALE_MS = 15_000;

const root = document.getElementById('hud-root')!;
const app = new App({ name: 'Orzic Orchestration HUD', version: '2.0.0' }, {});
const isEmbedded = (() => {
  try {
    return window.parent !== window;
  } catch {
    return true;
  }
})();

let currentRun: LiveRunSnapshot | null = null;
let prevRunStatus: LiveRunSnapshot['status'] | null = null;
let prevRunStartedAt = 0;
let myHudSeq = 0;
let myRunStartedAt = 0;
let authoritativeInitialized = false;
let toolInputConvId = '';
let consecutiveIdleNotFound = 0;
let isSuperseded = false;
let isArchivedStopped = false;
let supersededSnapshot: LiveRunSnapshot | null = null;
let supersededPhaseLabel = '';
let selectedRole: RoleKey | null = null;
let hasAnimatedEnter = false;
let isCollapsed = false;
let isCollapsing = false;
let forceCollapsing = false;
let expandFromCollapsedAnim = false;
let isPointerInside = false;
let pendingAutoCollapse = false;
let userExpandedInDone = false;
let userCollapsedManual = false;
let isPolling = false;
let pollDelayMs = BASE_POLL_MS;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let stopwatchTimer: ReturnType<typeof setInterval> | null = null;
let autoCollapseTimer: ReturnType<typeof setTimeout> | null = null;
let collapseAnimTimer: ReturnType<typeof setTimeout> | null = null;
let relayDemoTimer: ReturnType<typeof setTimeout> | null = null;
let glareRaf = 0;
let disposed = false;
let demoFallbackActive = false;

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getRoleState(run: LiveRunSnapshot | null | undefined, key: RoleKey): LiveRoleState | undefined {
  if (!run?.roles || typeof run.roles !== 'object') return undefined;
  return Object.hasOwn(run.roles, key) ? run.roles[key] : undefined;
}

function syncTheme(theme?: string): void {
  const resolved = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = resolved;
  // Keep dual color-scheme so Chromium never paints an opaque single-scheme backdrop over host wallpaper.
  document.documentElement.style.colorScheme = 'dark light';
}

function shortModelName(model: string): string {
  const clean = String(model || '').trim();
  if (!clean) return '';
  const parts = clean.split('/').map((s) => s.trim()).filter(Boolean);
  const tail = parts.length > 0 ? parts[parts.length - 1] : clean;
  return tail
    .replace(/^Gemini\s+/i, '')
    .replace(/\s*\((?:Low|Medium|High|XHigh|Off)\)\s*$/i, '')
    .trim() || tail;
}

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0.0s';
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.floor((ms % 60_000) / 1000);
  return `${mins}m${String(secs).padStart(2, '0')}s`;
}

function formatStopwatch(run: LiveRunSnapshot): string {
  if (!run.startedAt || run.status === 'idle') return '00:00.0';
  const endTs = run.status === 'running' ? Date.now() : (run.finishedAt || run.updatedAt || run.startedAt);
  const elapsed = Math.max(0, endTs - run.startedAt);
  const totalTenths = Math.floor(elapsed / 100);
  const tenths = totalTenths % 10;
  const totalSecs = Math.floor(totalTenths / 10);
  const secs = totalSecs % 60;
  const mins = Math.floor(totalSecs / 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function computeProgress(run: LiveRunSnapshot): number {
  const roles = ROLE_META.map((m) => getRoleState(run, m.key)).filter((r): r is LiveRoleState => Boolean(r && r.enabled));
  if (roles.length === 0) return 0.1;
  if (run.status === 'done') return 1;
  let score = 0;
  for (const r of roles) {
    if (r.status === 'done') score += 1;
    else if (r.status === 'rework' || r.status === 'error') score += 0.85;
    else if (r.status === 'running') score += 0.45;
  }
  const ratio = score / roles.length;
  return Math.max(run.status === 'running' ? 0.12 : 0.06, Math.min(1, ratio));
}

function roleMetricText(r: LiveRoleState): string {
  switch (r.status) {
    case 'off':
      return '已关';
    case 'running':
      return '运行中';
    case 'done':
      return r.durationMs > 0 ? `✓ ${formatDurationMs(r.durationMs)}` : '✓ 完成';
    case 'rework':
      return r.durationMs > 0 ? `↺ ${formatDurationMs(r.durationMs)}` : '↺ 返工';
    case 'error':
      return '✕ 异常';
    default:
      return '待命';
  }
}

function buildDemoRun(demoMode: string): LiveRunSnapshot {
  const now = Date.now();
  const isSupersededDemo = demoMode === 'superseded';
  const isRelayDemo = demoMode === 'relay';
  const baseRoles: Record<RoleKey, LiveRoleState> = {
    scout: {
      enabled: true,
      backend: 'external',
      providerName: 'DeepSeek',
      model: 'deepseek-chat',
      effort: 'low',
      zeroQuota: true,
      status: isRelayDemo ? 'running' : 'done',
      startedAt: isRelayDemo ? now - 1400 : isSupersededDemo ? now - 4200 : now - 8600,
      finishedAt: isRelayDemo ? 0 : isSupersededDemo ? now - 2500 : now - 6900,
      durationMs: isRelayDemo ? 0 : 1700,
      runs: 1,
      note: '已扫描 auth 与 session 边界',
    },
    sonic: {
      enabled: true,
      backend: 'subagent',
      providerName: 'AGY',
      model: 'Gemini Hydrogen (Low)',
      effort: 'Low',
      zeroQuota: false,
      status: 'idle',
      startedAt: 0,
      finishedAt: 0,
      durationMs: 0,
      runs: 0,
      note: '',
    },
    task: {
      enabled: true,
      backend: 'external',
      providerName: 'DeepSeek',
      model: 'deepseek-reasoner',
      effort: 'xhigh',
      zeroQuota: true,
      status: isSupersededDemo || isRelayDemo ? 'idle' : (demoMode === 'running' ? 'running' : 'done'),
      startedAt: isSupersededDemo || isRelayDemo ? 0 : now - 6400,
      finishedAt: isSupersededDemo || isRelayDemo ? 0 : (demoMode === 'running' ? 0 : now - 1800),
      durationMs: isSupersededDemo || isRelayDemo ? 0 : (demoMode === 'running' ? 0 : 4600),
      runs: isSupersededDemo || isRelayDemo ? 0 : 1,
      note: isSupersededDemo || isRelayDemo
        ? ''
        : (demoMode === 'running' ? '正在更新液态玻璃 HUD 与单测' : '已完成多文件改造与构建校验'),
    },
    reviewer: {
      enabled: true,
      backend: 'external',
      providerName: 'DeepSeek',
      model: 'deepseek-reasoner',
      effort: 'medium',
      zeroQuota: true,
      status: demoMode === 'rework' ? 'rework' : demoMode === 'done' ? 'done' : 'idle',
      startedAt: demoMode === 'rework' || demoMode === 'done' ? now - 1700 : 0,
      finishedAt: demoMode === 'rework' || demoMode === 'done' ? now - 400 : 0,
      durationMs: demoMode === 'rework' || demoMode === 'done' ? 1300 : 0,
      runs: demoMode === 'rework' || demoMode === 'done' ? 1 : 0,
      note: demoMode === 'rework' ? 'P1: 补充超时自动降级边界测试' : demoMode === 'done' ? 'PASS · 跨边界逻辑清晰' : '',
    },
    security: {
      enabled: true,
      backend: 'subagent',
      providerName: 'AGY',
      model: 'Gemini Carbon (High)',
      effort: 'High',
      zeroQuota: false,
      status: demoMode === 'done' ? 'done' : 'idle',
      startedAt: demoMode === 'done' ? now - 1200 : 0,
      finishedAt: demoMode === 'done' ? now - 200 : 0,
      durationMs: demoMode === 'done' ? 1000 : 0,
      runs: demoMode === 'done' ? 1 : 0,
      note: demoMode === 'done' ? '已验证严格 CSP 与密钥脱敏' : '',
    },
    architect: {
      enabled: true,
      backend: 'subagent',
      providerName: 'AGY',
      model: 'Gemini Neon (XHigh)',
      effort: 'XHigh',
      zeroQuota: false,
      status: 'idle',
      startedAt: 0,
      finishedAt: 0,
      durationMs: 0,
      runs: 0,
      note: '',
    },
  };

  if (demoMode === 'idle') {
    for (const key of Object.keys(baseRoles) as RoleKey[]) {
      baseRoles[key].status = 'idle';
      baseRoles[key].startedAt = 0;
      baseRoles[key].finishedAt = 0;
      baseRoles[key].durationMs = 0;
      baseRoles[key].runs = 0;
      baseRoles[key].note = '';
    }
  }

  return {
    version: 1,
    conversationId: 'demo-preview',
    hudSeq: 1,
    status: demoMode === 'done' || isSupersededDemo
      ? 'done'
      : demoMode === 'rework'
        ? 'rework'
        : demoMode === 'idle'
          ? 'idle'
          : 'running',
    mode: 'normal',
    supervisor: 'Gemini Neon (XHigh)',
    taskTitle: '实时编排舱视觉自检',
    phaseLabel: demoMode === 'done'
      ? '本轮编排完成'
      : demoMode === 'rework'
        ? '等待定点修复'
        : demoMode === 'idle'
          ? '待命中'
          : (isSupersededDemo || isRelayDemo)
            ? '侦察调研'
            : '编排执行中',
    activeRole: isRelayDemo ? 'scout' : demoMode === 'running' ? 'task' : demoMode === 'rework' ? 'reviewer' : '',
    startedAt: demoMode === 'idle' ? 0 : (isRelayDemo ? now - 1400 : isSupersededDemo ? now - 4200 : now - 9200),
    updatedAt: now,
    finishedAt: demoMode === 'done' || demoMode === 'rework' || isSupersededDemo ? now : 0,
    roles: baseRoles,
    events: [],
  };
}

function clearAutoCollapseTimer(): void {
  if (autoCollapseTimer) {
    clearTimeout(autoCollapseTimer);
    autoCollapseTimer = null;
  }
  if (collapseAnimTimer) {
    clearTimeout(collapseAnimTimer);
    collapseAnimTimer = null;
  }
  isCollapsing = false;
  forceCollapsing = false;
  document.getElementById('hud-shell')?.classList.remove('collapsing');
}

function stopPollingTimers(): void {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (stopwatchTimer) {
    clearInterval(stopwatchTimer);
    stopwatchTimer = null;
  }
}

function stopTimers(): void {
  stopPollingTimers();
  clearAutoCollapseTimer();
}

function freezeSnapshot(source: LiveRunSnapshot, handoffAt = Date.now()): LiveRunSnapshot {
  const roles = {} as Record<RoleKey, LiveRoleState>;
  for (const meta of ROLE_META) {
    const r = getRoleState(source, meta.key);
    if (r) {
      const cloned: LiveRoleState = { ...r };
      if (cloned.status === 'running') {
        cloned.status = 'done';
        cloned.finishedAt = handoffAt;
        cloned.durationMs = cloned.startedAt > 0 ? Math.max(0, handoffAt - cloned.startedAt) : cloned.durationMs;
      }
      roles[meta.key] = cloned;
    }
  }
  return {
    ...source,
    status: source.status === 'running' ? 'done' : source.status,
    activeRole: source.status === 'running' ? '' : source.activeRole,
    finishedAt: source.finishedAt || handoffAt,
    updatedAt: handoffAt,
    roles,
  };
}

function capturePhaseLabel(run: LiveRunSnapshot): void {
  const label = String(run.phaseLabel || '').trim();
  if (label && label !== '待命中' && label !== '全部就绪' && label !== '本轮编排完成') {
    supersededPhaseLabel = label;
    return;
  }
  if (!supersededPhaseLabel && run.activeRole) {
    const activeMeta = ROLE_META.find((m) => m.key === run.activeRole);
    if (activeMeta) supersededPhaseLabel = activeMeta.short;
  }
}

function collapseWithMotion(options: { force?: boolean } = {}): void {
  const force = Boolean(options.force);
  if (disposed || isCollapsed) return;
  if (isCollapsing) {
    if (force) forceCollapsing = true;
    return;
  }
  if (autoCollapseTimer) {
    clearTimeout(autoCollapseTimer);
    autoCollapseTimer = null;
  }
  pendingAutoCollapse = false;
  if (force) {
    selectedRole = null;
    userExpandedInDone = false;
  }

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const shell = document.getElementById('hud-shell');
  if (reducedMotion || !shell) {
    isCollapsed = true;
    forceCollapsing = false;
    render();
    return;
  }

  isCollapsing = true;
  forceCollapsing = force;
  shell.classList.remove('entering', 'hud-expanding');
  shell.classList.add('collapsing');
  collapseAnimTimer = setTimeout(() => {
    collapseAnimTimer = null;
    if (disposed || !isCollapsing) return;
    if (
      !forceCollapsing &&
      !isSuperseded &&
      !isArchivedStopped &&
      (userExpandedInDone || (!userCollapsedManual && (selectedRole !== null || isPointerInside || currentRun?.status !== 'done')))
    ) {
      const shouldDefer =
        !userExpandedInDone &&
        !userCollapsedManual &&
        currentRun?.status === 'done' &&
        (selectedRole !== null || isPointerInside);
      isCollapsing = false;
      forceCollapsing = false;
      document.getElementById('hud-shell')?.classList.remove('collapsing');
      if (shouldDefer) {
        pendingAutoCollapse = true;
      }
      return;
    }
    isCollapsing = false;
    forceCollapsing = false;
    isCollapsed = true;
    render();
  }, COLLAPSE_ANIM_MS);
}

function triggerSuperseded(handoffAt = Date.now()): void {
  if (isSuperseded) return;
  isSuperseded = true;
  stopPollingTimers();
  if (autoCollapseTimer) {
    clearTimeout(autoCollapseTimer);
    autoCollapseTimer = null;
  }
  if (relayDemoTimer) {
    clearTimeout(relayDemoTimer);
    relayDemoTimer = null;
  }
  if (currentRun) {
    supersededSnapshot = freezeSnapshot(currentRun, handoffAt);
    currentRun = supersededSnapshot;
  }
  selectedRole = null;
  pendingAutoCollapse = false;
  userExpandedInDone = false;
  if (isCollapsed) {
    render();
  } else {
    collapseWithMotion({ force: true });
  }
}

function scheduleAutoCollapse(delayMs = AUTO_COLLAPSE_DELAY_MS): void {
  if (disposed || isSuperseded || isArchivedStopped) return;
  clearAutoCollapseTimer();
  if (!currentRun || currentRun.status !== 'done' || isCollapsed || userExpandedInDone || userCollapsedManual) {
    return;
  }
  autoCollapseTimer = setTimeout(() => {
    autoCollapseTimer = null;
    if (disposed || isSuperseded || isArchivedStopped || !currentRun || currentRun.status !== 'done' || isCollapsed || userExpandedInDone || userCollapsedManual) {
      return;
    }
    if (isPointerInside || selectedRole !== null) {
      pendingAutoCollapse = true;
      return;
    }
    collapseWithMotion();
  }, delayMs);
}

function maybeResumeAutoCollapse(): void {
  if (disposed || isSuperseded || isArchivedStopped || !pendingAutoCollapse) return;
  if (!currentRun || currentRun.status !== 'done' || isCollapsed || userExpandedInDone || userCollapsedManual) {
    pendingAutoCollapse = false;
    return;
  }
  if (isPointerInside || selectedRole !== null) return;
  pendingAutoCollapse = false;
  scheduleAutoCollapse(RESUME_COLLAPSE_DELAY_MS);
}

type ApplyLiveRunOptions = {
  isInitial?: boolean;
  explicitHudSeq?: number;
  simulateSuperseded?: boolean;
  lockAnchor?: boolean;
  notFound?: boolean;
  readError?: boolean;
};

function applyLiveRun(next: LiveRunSnapshot, options: ApplyLiveRunOptions = {}): boolean {
  if (isSuperseded || isArchivedStopped || options.readError === true) return false;
  const isInitial = options.isInitial ?? (prevRunStatus === null);
  const lockAnchor = options.lockAnchor !== false;

  const incomingSeq = Number(options.explicitHudSeq ?? next.hudSeq ?? 0);
  if (lockAnchor && myHudSeq === 0 && Number.isFinite(incomingSeq) && incomingSeq > 0) {
    myHudSeq = Math.floor(incomingSeq);
  }
  const incomingStartedAt = Number(next.startedAt || 0);
  if (lockAnchor && myRunStartedAt === 0 && Number.isFinite(incomingStartedAt) && incomingStartedAt > 0) {
    myRunStartedAt = incomingStartedAt;
  }

  if (options.simulateSuperseded) {
    capturePhaseLabel(next);
    const frozen = freezeSnapshot(next, Date.now());
    currentRun = frozen;
    supersededSnapshot = frozen;
    prevRunStatus = frozen.status;
    prevRunStartedAt = Number(frozen.startedAt || 0);
    isSuperseded = true;
    isCollapsed = true;
    hasAnimatedEnter = true;
    stopTimers();
    return true;
  }

  if (!isInitial) {
    const nextSeq = Number(next.hudSeq || 0);
    const seqSuperseded = myHudSeq > 0 && Number.isFinite(nextSeq) && nextSeq > myHudSeq;
    const nextStartedAt = Number(next.startedAt || 0);
    const turnSuperseded = myRunStartedAt > 0 && Number.isFinite(nextStartedAt) && nextStartedAt > myRunStartedAt;

    if (seqSuperseded || turnSuperseded) {
      triggerSuperseded(Date.now());
      return false;
    }

    const isIdleOrMissing = options.notFound === true || next.status === 'idle';
    if (isIdleOrMissing) {
      if (myRunStartedAt > 0 && Date.now() - myRunStartedAt > ARCHIVED_STALE_MS) {
        consecutiveIdleNotFound += 1;
        if (consecutiveIdleNotFound >= 2) {
          isArchivedStopped = true;
          stopPollingTimers();
          if (autoCollapseTimer) {
            clearTimeout(autoCollapseTimer);
            autoCollapseTimer = null;
          }
          if (currentRun) {
            currentRun = freezeSnapshot(currentRun, Date.now());
          }
          prevRunStatus = currentRun?.status || 'done';
          if (!isCollapsed) {
            collapseWithMotion({ force: true });
            return false;
          }
          return true;
        }
        return false;
      }
    } else {
      consecutiveIdleNotFound = 0;
    }
  } else if (options.notFound !== true && next.status !== 'idle') {
    consecutiveIdleNotFound = 0;
  }

  capturePhaseLabel(next);
  const wasStatus = prevRunStatus;
  const wasStartedAt = prevRunStartedAt;
  currentRun = next;
  prevRunStatus = next.status;
  prevRunStartedAt = Number(next.startedAt || 0);

  if (wasStatus === null) {
    if (next.status === 'done') {
      isCollapsed = true;
      pendingAutoCollapse = false;
      clearAutoCollapseTimer();
    } else {
      isCollapsed = false;
    }
    return !isCollapsing;
  }

  const isNewRun = Boolean(next.startedAt && wasStartedAt && next.startedAt !== wasStartedAt);
  if (next.status === 'running' || next.status === 'rework') {
    if (wasStatus === 'done' || wasStatus === 'idle' || isNewRun) {
      clearAutoCollapseTimer();
      pendingAutoCollapse = false;
      userExpandedInDone = false;
      userCollapsedManual = false;
      if (isCollapsed) {
        expandFromCollapsedAnim = true;
      }
      isCollapsed = false;
    }
    return !isCollapsing;
  }

  if (next.status === 'done') {
    if (wasStatus === 'running' || wasStatus === 'rework' || isNewRun) {
      clearAutoCollapseTimer();
      userExpandedInDone = false;
      if (!isCollapsed && !userCollapsedManual) {
        scheduleAutoCollapse(AUTO_COLLAPSE_DELAY_MS);
      }
    }
    return !isCollapsing;
  }

  clearAutoCollapseTimer();
  pendingAutoCollapse = false;
  return !isCollapsing;
}

const onRootPointerEnter = (): void => {
  isPointerInside = true;
};

const onRootPointerLeave = (): void => {
  isPointerInside = false;
  maybeResumeAutoCollapse();
};

const onVisibilityChange = (): void => {
  if (document.hidden) {
    if (isCollapsing && (isSuperseded || isArchivedStopped || forceCollapsing)) {
      if (collapseAnimTimer) {
        clearTimeout(collapseAnimTimer);
        collapseAnimTimer = null;
      }
      isCollapsing = false;
      forceCollapsing = false;
      isCollapsed = true;
      render();
    }
    stopTimers();
    return;
  }
  syncTimers();
  if (
    !isSuperseded &&
    !isArchivedStopped &&
    currentRun?.status === 'done' &&
    !isCollapsed &&
    !userExpandedInDone &&
    !userCollapsedManual &&
    !isPointerInside &&
    selectedRole === null
  ) {
    scheduleAutoCollapse(AUTO_COLLAPSE_DELAY_MS);
  }
};

function teardown(): void {
  if (disposed) return;
  disposed = true;
  stopTimers();
  if (relayDemoTimer) {
    clearTimeout(relayDemoTimer);
    relayDemoTimer = null;
  }
  root.removeEventListener('pointerenter', onRootPointerEnter);
  root.removeEventListener('pointerleave', onRootPointerLeave);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  if (glareRaf) {
    cancelAnimationFrame(glareRaf);
    glareRaf = 0;
  }
}

function syncTimers(): void {
  if (disposed) return;
  if (isSuperseded || isArchivedStopped) {
    stopPollingTimers();
    if (autoCollapseTimer) {
      clearTimeout(autoCollapseTimer);
      autoCollapseTimer = null;
    }
    return;
  }
  const active = Boolean(currentRun && currentRun.status === 'running' && !document.hidden);
  if (!active) {
    if (document.hidden) {
      stopTimers();
    } else {
      stopPollingTimers();
    }
    return;
  }

  if (!stopwatchTimer) {
    stopwatchTimer = setInterval(() => {
      if (disposed || isSuperseded || isArchivedStopped) return;
      const timerEl = document.getElementById('hud-timer');
      if (timerEl && currentRun) {
        timerEl.textContent = formatStopwatch(currentRun);
      }
    }, 200);
  }

  if (isEmbedded && !demoFallbackActive && !pollTimer) {
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void pollLiveRun();
    }, pollDelayMs);
  }
}

function canApplyLiveUpdate(next: unknown): next is LiveRunSnapshot {
  if (disposed || isSuperseded || isArchivedStopped || !next || typeof next !== 'object') return false;
  const candidate = next as LiveRunSnapshot;
  if (!currentRun) return true;
  if (candidate.conversationId && currentRun.conversationId && candidate.conversationId !== currentRun.conversationId) {
    return false;
  }
  if (myHudSeq > 0 && Number(candidate.hudSeq || 0) > myHudSeq) {
    return true;
  }
  if (myRunStartedAt > 0 && Number(candidate.startedAt || 0) > myRunStartedAt) {
    return true;
  }
  return Number(candidate.updatedAt || 0) >= Number(currentRun.updatedAt || 0);
}

async function pollLiveRun(): Promise<void> {
  if (disposed || isSuperseded || isArchivedStopped || !isEmbedded || demoFallbackActive || isPolling || document.hidden) return;
  if (!currentRun || currentRun.status !== 'running') return;
  isPolling = true;
  try {
    const res = await app.callServerTool({
      name: 'orzic_app_get_live_run',
      arguments: { conversationId: currentRun.conversationId || 'default' },
    });
    const sc = res?.structuredContent as any;
    if (sc?.readError === true) {
      pollDelayMs = BASE_POLL_MS;
      return;
    }
    const next = sc?.liveRun;
    const notFound = sc?.notFound === true;
    if (canApplyLiveUpdate(next)) {
      const shouldRender = applyLiveRun(next, { isInitial: false, notFound, readError: false });
      pollDelayMs = BASE_POLL_MS;
      if (shouldRender && !isCollapsing) {
        render();
      }
    } else {
      pollDelayMs = BASE_POLL_MS;
    }
  } catch {
    pollDelayMs = Math.min(MAX_POLL_MS, pollDelayMs * 2);
  } finally {
    isPolling = false;
    syncTimers();
  }
}

async function manualRefresh(): Promise<void> {
  if (disposed || isSuperseded || isArchivedStopped || forceCollapsing) return;
  if (!isEmbedded || demoFallbackActive) {
    if (!isCollapsing) render();
    return;
  }
  if (isPolling) return;
  isPolling = true;
  try {
    const res = await app.callServerTool({
      name: 'orzic_app_get_live_run',
      arguments: { conversationId: currentRun?.conversationId || 'default' },
    });
    const sc = res?.structuredContent as any;
    if (sc?.readError === true) {
      pollDelayMs = BASE_POLL_MS;
      return;
    }
    const next = sc?.liveRun;
    const notFound = sc?.notFound === true;
    if (canApplyLiveUpdate(next)) {
      const shouldRender = applyLiveRun(next, { isInitial: false, notFound, readError: false });
      pollDelayMs = BASE_POLL_MS;
      if (shouldRender && !isCollapsing) {
        render();
      }
    }
  } catch {
    pollDelayMs = Math.min(MAX_POLL_MS, pollDelayMs * 2);
  } finally {
    isPolling = false;
    syncTimers();
  }
}

function toggleCollapsedState(): void {
  if (disposed || !currentRun || forceCollapsing) return;
  if (isCollapsed) {
    clearAutoCollapseTimer();
    pendingAutoCollapse = false;
    userCollapsedManual = false;
    if (!isSuperseded && !isArchivedStopped && currentRun.status === 'done') {
      userExpandedInDone = true;
    }
    isCollapsed = false;
    expandFromCollapsedAnim = true;
    render();
  } else if (isSuperseded || isArchivedStopped) {
    collapseWithMotion({ force: true });
  } else {
    userCollapsedManual = true;
    userExpandedInDone = false;
    pendingAutoCollapse = false;
    clearAutoCollapseTimer();
    collapseWithMotion();
  }
}

function buildRanRolesSummary(run: LiveRunSnapshot): string {
  const ranRoles = ROLE_META
    .map((meta) => ({ meta, role: getRoleState(run, meta.key) }))
    .filter((item): item is { meta: { key: RoleKey; short: string; full: string }; role: LiveRoleState } => {
      const r = item.role;
      return Boolean(r && r.enabled && (r.runs > 0 || r.status === 'done' || r.status === 'running' || r.status === 'rework' || r.status === 'error'));
    });

  if (ranRoles.length === 0) return '';
  let annotatedExt = false;
  return ranRoles.map(({ meta, role }) => {
    const extLabel = shortModelName(role.model) || role.providerName;
    if (role.zeroQuota && extLabel && (!annotatedExt || ranRoles.length <= 2)) {
      annotatedExt = true;
      return `${meta.short}(${extLabel})`;
    }
    return meta.short;
  }).join(' → ');
}

function buildCollapsedSummary(run: LiveRunSnapshot): string {
  const ranSummary = buildRanRolesSummary(run);
  if (ranSummary) return ranSummary;

  const extRolesCount = ROLE_META.filter((m) => {
    const r = getRoleState(run, m.key);
    return Boolean(r && r.enabled && r.zeroQuota);
  }).length;
  if (extRolesCount > 0) {
    return `外部 0额 · ${extRolesCount} 角色`;
  }
  return run.phaseLabel || run.taskTitle || (run.status === 'done' ? '本轮编排完成' : '待命中');
}

function buildSupersededSummary(run: LiveRunSnapshot): string {
  const ranSummary = buildRanRolesSummary(run);
  if (supersededPhaseLabel && supersededPhaseLabel !== '待命中' && supersededPhaseLabel !== '主管拆解与派工') {
    return supersededPhaseLabel;
  }
  return ranSummary || supersededPhaseLabel || buildCollapsedSummary(run);
}

function bindShellInteractions(): void {
  const shell = document.getElementById('hud-shell');
  if (shell) {
    const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (canHover && !reducedMotion) {
      shell.onpointermove = (ev: PointerEvent) => {
        if (disposed || glareRaf) return;
        glareRaf = requestAnimationFrame(() => {
          glareRaf = 0;
          if (disposed) return;
          const rect = shell.getBoundingClientRect();
          const x = Math.round(ev.clientX - rect.left);
          const y = Math.round(ev.clientY - rect.top);
          shell.style.setProperty('--mx', `${x}px`);
          shell.style.setProperty('--my', `${y}px`);
          shell.style.setProperty('--glow-op', '1');
        });
      };
      shell.onpointerleave = () => {
        shell.style.setProperty('--glow-op', '0');
      };
    }
  }

  if (isCollapsed && shell) {
    shell.onclick = () => toggleCollapsedState();
    return;
  }

  const refreshBtn = document.getElementById('hud-refresh');
  if (refreshBtn) {
    refreshBtn.onclick = () => void manualRefresh();
  }

  const toggleBtn = document.getElementById('hud-toggle');
  if (toggleBtn) {
    toggleBtn.onclick = () => toggleCollapsedState();
  }

  document.querySelectorAll<HTMLButtonElement>('[data-hud-role]').forEach((btn) => {
    btn.onclick = () => {
      if (isSuperseded || isArchivedStopped || forceCollapsing) return;
      const rk = btn.dataset.hudRole as RoleKey;
      const hadAutoCollapseActive = isCollapsing || Boolean(autoCollapseTimer);
      selectedRole = selectedRole === rk ? null : rk;
      if (selectedRole !== null && hadAutoCollapseActive && !userCollapsedManual) {
        clearAutoCollapseTimer();
        pendingAutoCollapse = true;
      }
      render();
      if (selectedRole === null) {
        maybeResumeAutoCollapse();
      }
    };
  });
}

function render(): void {
  if (disposed) return;
  if (!currentRun) {
    root.innerHTML = `<div class="hud-boot">正在同步 Orzic 实时编排舱…</div>`;
    return;
  }

  const run = isSuperseded && supersededSnapshot ? supersededSnapshot : currentRun;
  if (isCollapsed) {
    hasAnimatedEnter = true;
    expandFromCollapsedAnim = false;
    if (isSuperseded) {
      const summary = buildSupersededSummary(run);
      root.innerHTML = `
        <button
          type="button"
          id="hud-shell"
          class="hud-pill-collapsed superseded"
          data-run-status="superseded"
          title="已接力至下方最新编排舱 · 点击回看阶段快照"
          aria-label="已接力至下方，点击回看阶段快照"
        >
          <div class="hud-glare" aria-hidden="true"></div>
          <span class="collapsed-left">
            <span class="superseded-glyph" aria-hidden="true">↳</span>
            <span class="superseded-label">已接力至下方</span>
            <span class="hud-sep" aria-hidden="true">·</span>
            <span class="collapsed-summary">${esc(summary)}</span>
          </span>
          <span class="collapsed-right">
            <span id="hud-timer" class="hud-timer">${esc(formatStopwatch(run))}</span>
            <span class="collapsed-expand-hint">回看</span>
          </span>
        </button>
      `;
      bindShellInteractions();
      return;
    }

    const summary = buildCollapsedSummary(run);
    const glyphHtml = run.status === 'done'
      ? '<span class="collapsed-check" aria-hidden="true">✓</span>'
      : run.status === 'rework'
        ? '<span class="collapsed-check" aria-hidden="true">↺</span>'
        : `<span class="core-orb" data-state="${esc(run.status)}" aria-hidden="true"><span class="core-dot"></span></span>`;
    const brandText = run.status === 'done' ? '编排完成' : 'Orzic';
    root.innerHTML = `
      <button
        type="button"
        id="hud-shell"
        class="hud-pill-collapsed"
        data-run-status="${esc(run.status)}"
        title="点击展开实时编排舱"
        aria-label="展开实时编排舱"
      >
        <div class="hud-glare" aria-hidden="true"></div>
        <span class="collapsed-left">
          ${glyphHtml}
          <span class="hud-brand">${esc(brandText)}</span>
          <span class="hud-sep" aria-hidden="true">·</span>
          <span class="collapsed-summary">${esc(summary)}</span>
        </span>
        <span class="collapsed-right">
          <span id="hud-timer" class="hud-timer">${esc(formatStopwatch(run))}</span>
          <span class="collapsed-expand-hint">展开 ⌄</span>
        </span>
      </button>
    `;
    bindShellInteractions();
    return;
  }

  const showModePill = Boolean(run.mode && run.mode !== 'normal' && Object.hasOwn(MODE_LABELS, run.mode));
  const modeInfo = Object.hasOwn(MODE_LABELS, run.mode) ? MODE_LABELS[run.mode] : MODE_LABELS.normal;
  const modePillHtml = isSuperseded
    ? '<span class="mode-pill">已接力快照</span>'
    : showModePill
      ? `<span class="mode-pill ${esc(modeInfo.cls)}">${esc(modeInfo.label)}</span>`
      : '';
  const rawPhase = String(run.phaseLabel || '').trim();
  const runningRoleMeta = ROLE_META.find((m) => getRoleState(run, m.key)?.status === 'running');
  const runningRoleState = runningRoleMeta ? getRoleState(run, runningRoleMeta.key) : undefined;
  const phaseFull = (rawPhase && rawPhase !== '主管拆解与派工' && rawPhase !== '待命中')
    ? rawPhase
    : (run.status === 'running' && runningRoleMeta && runningRoleState?.note)
      ? `${runningRoleMeta.short} · ${runningRoleState.note}`
      : (rawPhase || run.taskTitle || (run.status === 'done' ? '本轮编排完成' : '待命中'));
  const phaseShort = phaseFull.length > 36 ? `${phaseFull.slice(0, 35)}…` : phaseFull;
  const extRolesCount = ROLE_META.filter((m) => {
    const r = getRoleState(run, m.key);
    return r && r.enabled && r.zeroQuota;
  }).length;
  const progress = computeProgress(run);
  const enteringCls = !hasAnimatedEnter
    ? ' entering'
    : expandFromCollapsedAnim
      ? ' hud-expanding'
      : '';
  hasAnimatedEnter = true;
  expandFromCollapsedAnim = false;

  const pillsHtml = ROLE_META.map((meta, idx) => {
    const r: LiveRoleState = getRoleState(run, meta.key) || {
      enabled: false,
      backend: 'off',
      providerName: '',
      model: '',
      effort: '',
      zeroQuota: false,
      status: 'off',
      startedAt: 0,
      finishedAt: 0,
      durationMs: 0,
      runs: 0,
      note: '',
    };
    const st: RoleStatus = r.enabled ? r.status : 'off';
    const statusIndicatorHtml = st === 'done'
      ? '<span class="status-check" aria-hidden="true">✓</span>'
      : st === 'rework'
        ? '<span class="status-glyph" aria-hidden="true">↺</span>'
        : st === 'error'
          ? '<span class="status-glyph err" aria-hidden="true">✕</span>'
          : '<span class="status-dot" aria-hidden="true"></span>';
    const rightLabel = !r.enabled
      ? '已关'
      : (shortModelName(r.model) || (r.zeroQuota ? (r.providerName || '外部') : '--'));
    const rightCls = r.enabled && r.zeroQuota ? ' ext' : '';
    const isSel = selectedRole === meta.key ? ' selected' : '';
    return `
      <button
        type="button"
        class="role-pill${isSel}"
        data-hud-role="${esc(meta.key)}"
        data-status="${esc(st)}"
        style="--stagger:${idx};"
        title="${esc(`${meta.full} · ${r.zeroQuota ? `${r.providerName || '外部'}(0额) / ` : ''}${r.model || '未指定'} · ${roleMetricText(r)}`)}"
      >
        <span class="pill-left">
          ${statusIndicatorHtml}
          <span class="pill-name">${esc(meta.short)}</span>
        </span>
        <span class="pill-right${rightCls}">${esc(rightLabel)}</span>
      </button>
    `;
  }).join('');

  let detailHtml = '';
  const selectedRoleState = selectedRole ? getRoleState(run, selectedRole) : undefined;
  if (selectedRole && selectedRoleState) {
    const meta = ROLE_META.find((m) => m.key === selectedRole)!;
    const r = selectedRoleState;
    const effPart = r.effort ? ` · ${r.effort}` : '';
    const provPart = r.enabled ? `${r.providerName || (r.zeroQuota ? '外部' : 'AGY')}${r.zeroQuota ? ' (0额度)' : ''}` : '已关闭';
    const specText = r.enabled ? `${provPart} · ${r.model || '默认'}${effPart}` : '角色未启用';
    const durPart = r.durationMs > 0 ? formatDurationMs(r.durationMs) : roleMetricText(r);
    const noteText = r.note || (r.runs > 0 ? '已完成本轮派工' : '等待主管调度');
    detailHtml = `
      <div class="detail-strip">
        <div class="detail-main">
          <span class="detail-role">${esc(meta.full)}</span>
          <span class="detail-spec">${esc(specText)}</span>
          <span class="detail-note">· ${esc(noteText)}</span>
        </div>
        <span class="detail-meta">运行 ${esc(r.runs)} 次 · ${esc(durPart)}</span>
      </div>
    `;
  }

  const quotaBadgeHtml = extRolesCount > 0
    ? `<span class="quota-badge">外部 0额 · ${esc(extRolesCount)}</span>`
    : `<span class="quota-badge native-only">原生 · 6</span>`;

  const refreshBtnHtml = (isSuperseded || isArchivedStopped)
    ? ''
    : '<button type="button" id="hud-refresh" class="hud-refresh-btn" title="刷新实时状态" aria-label="刷新实时状态">↻</button>';

  root.innerHTML = `
    <section id="hud-shell" class="hud-shell${enteringCls}" data-run-status="${esc(run.status)}">
      <div class="hud-glare" aria-hidden="true"></div>
      <header class="hud-head">
        <div class="hud-head-left">
          <span class="core-orb" data-state="${esc(run.status)}" aria-hidden="true">
            <span class="core-dot"></span>
          </span>
          <span class="hud-brand">Orzic</span>
          <span class="hud-sep" aria-hidden="true">·</span>
          <span class="hud-phase" title="${esc(phaseFull)}">${esc(phaseShort)}</span>
          ${modePillHtml}
        </div>
        <div class="hud-head-right">
          <span id="hud-timer" class="hud-timer">${esc(formatStopwatch(run))}</span>
          ${quotaBadgeHtml}
          ${refreshBtnHtml}
          <button type="button" id="hud-toggle" class="hud-toggle-btn" title="收起编排舱" aria-label="收起编排舱">收起 ⌃</button>
        </div>
      </header>
      <div class="hud-collapsible">
        <div class="energy-track" data-state="${esc(run.status)}" style="--progress:${progress};" aria-hidden="true">
          <div class="energy-fill"></div>
          <div class="energy-beam"></div>
        </div>
        <div class="role-matrix">${pillsHtml}</div>
        ${detailHtml}
      </div>
    </section>
  `;

  bindShellInteractions();
}

app.ontoolinput = (params: any) => {
  if (disposed) return;
  const args = params?.arguments;
  const conv = typeof args?.conversationId === 'string' ? args.conversationId.trim() : '';
  if (conv) {
    toolInputConvId = conv;
  }
};
app.ontoolresult = (result: any) => {
  if (disposed) return;
  const next = result?.structuredContent?.liveRun;
  if (next && typeof next === 'object') {
    demoFallbackActive = false;
    const explicitHudSeq = Number(result?.structuredContent?.hudSeq ?? next.hudSeq ?? 0);
    let shouldRender: boolean;
    if (!authoritativeInitialized) {
      authoritativeInitialized = true;
      clearAutoCollapseTimer();
      myHudSeq = 0;
      myRunStartedAt = 0;
      prevRunStatus = null;
      prevRunStartedAt = 0;
      isSuperseded = false;
      isArchivedStopped = false;
      supersededSnapshot = null;
      supersededPhaseLabel = '';
      consecutiveIdleNotFound = 0;
      shouldRender = applyLiveRun(next as LiveRunSnapshot, {
        isInitial: true,
        explicitHudSeq,
        lockAnchor: true,
      });
    } else {
      shouldRender = applyLiveRun(next as LiveRunSnapshot, {
        isInitial: false,
        explicitHudSeq,
        lockAnchor: true,
      });
    }
    pollDelayMs = BASE_POLL_MS;
    if (shouldRender && !isCollapsing) {
      render();
    }
    syncTimers();
  }
};
app.onhostcontextchanged = (ctx: any) => {
  if (disposed) return;
  if (ctx?.theme) syncTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};
app.onteardown = async () => {
  teardown();
  return {};
};

root.addEventListener('pointerenter', onRootPointerEnter);
root.addEventListener('pointerleave', onRootPointerLeave);
document.addEventListener('visibilitychange', onVisibilityChange);
window.addEventListener('pagehide', teardown);
window.addEventListener('beforeunload', teardown);

function startDemoMode(demoMode: string): void {
  const shouldRender = applyLiveRun(buildDemoRun(demoMode), {
    isInitial: true,
    simulateSuperseded: demoMode === 'superseded',
  });
  if (shouldRender && !isCollapsing) {
    render();
  }
  syncTimers();
  if (demoMode === 'relay' && !relayDemoTimer) {
    relayDemoTimer = setTimeout(() => {
      relayDemoTimer = null;
      if (disposed || !currentRun || isSuperseded) return;
      const relayRender = applyLiveRun({
        ...currentRun,
        hudSeq: 2,
        updatedAt: Date.now(),
      }, { isInitial: false });
      if (relayRender && !isCollapsing) {
        render();
      }
      syncTimers();
    }, 2200);
  }
}

async function boot(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const demoParam = params.get('demo');
  const themeParam = params.get('theme');

  if (!isEmbedded) {
    syncTheme(themeParam || 'dark');
    startDemoMode(demoParam || 'running');
    return;
  }

  try {
    if (demoParam) {
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      await Promise.race([
        app.connect().finally(() => {
          if (timeoutId) clearTimeout(timeoutId);
        }),
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('demo host timeout')), 1000);
        }),
      ]);
    } else {
      await app.connect();
    }
    if (disposed) return;
    const ctx = app.getHostContext();
    syncTheme(ctx?.theme || themeParam || 'dark');
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    if (!authoritativeInitialized && !currentRun) {
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
    }
    if (disposed) return;
    if (!authoritativeInitialized && !currentRun) {
      const targetConvId = toolInputConvId || 'default';
      const isPreviewOnly = !toolInputConvId;
      const res = await app.callServerTool({
        name: 'orzic_app_get_live_run',
        arguments: { conversationId: targetConvId },
      });
      if (disposed || authoritativeInitialized || currentRun) return;
      const sc = res?.structuredContent as any;
      const next = sc?.liveRun;
      if (sc?.readError !== true && next && typeof next === 'object') {
        applyLiveRun(next as LiveRunSnapshot, {
          isInitial: true,
          lockAnchor: !isPreviewOnly,
          notFound: sc?.notFound === true,
        });
      }
    }
    if (disposed || authoritativeInitialized) return;
    if (!isCollapsing) {
      render();
    }
    syncTimers();
  } catch (err: any) {
    if (disposed) return;
    if (demoParam) {
      demoFallbackActive = true;
      syncTheme(themeParam || 'dark');
      startDemoMode(demoParam);
      return;
    }
    root.innerHTML = `<div class="hud-boot">实时编排舱连接中：${esc(err?.message || err)}</div>`;
  }
}

void boot();
