import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

type DraftConfig = {
  autoTrimEnabled: boolean;
  thresholdMB: number;
  trimIntervalMinutes: number;
  idleDeepTrimEnabled: boolean;
  idleMinutes: number;
  idleThresholdPercent: number;
  backgroundThresholdPercent: number;
  stopAutoTrimEnabled: boolean;
  autoArchiveEnabled: boolean;
  archiveInactiveDays: number;
  compactNudgeEnabled: boolean;
  compactNudgePercent: number;
  autoDiskCleanEnabled: boolean;
  retentionDays: number;
  diskCleanIntervalDays: number;
  protectedProcessesText: string;
  protectedKeywordsText: string;
};

type UiState = {
  loaded: boolean;
  busy: string;
  dirty: boolean;
  toast: { text: string; ok: boolean } | null;
  data: any;
  draft: DraftConfig | null;
};

const app = new App({ name: 'antigravity-housekeeper', version: '2.1.0' });

const state: UiState = {
  loaded: false,
  busy: '',
  dirty: false,
  toast: null,
  data: null,
  draft: null,
};

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let polling = false;

function esc(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fmtMB(value: unknown): string {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(n >= 100 ? 1 : 2).replace(/\.0$/, '') : '--';
}

function fmtDateTime(iso: unknown): string {
  if (!iso || typeof iso !== 'string') return '尚未执行';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '尚未执行';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function fmtTime(iso: unknown): string {
  if (!iso || typeof iso !== 'string') return '已暂停';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '已暂停';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function calcIdleTarget(thresholdMB: number, idlePct: number): number {
  const t = Number(thresholdMB) || 2560;
  const p = Number(idlePct) || 30;
  return Math.max(512, Math.round((t * p) / 100));
}

function calcBgTarget(thresholdMB: number, bgPct: number): number {
  const t = Number(thresholdMB) || 2560;
  const p = Number(bgPct) || 50;
  return Math.max(512, Math.round((t * p) / 100));
}

function parseRuleInput(rawText: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of String(rawText || '').split(',')) {
    const cleaned = part.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 64).trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= 64) break;
  }
  return out;
}

function formatRuleList(list: unknown): string {
  if (!Array.isArray(list)) return '';
  return list
    .map((x) => String(x ?? '').trim())
    .filter(Boolean)
    .join(', ');
}

function showToast(text: string, ok = true): void {
  state.toast = { text, ok };
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toast = null;
    updateToastDom();
  }, 4500);
  updateToastDom();
}

function updateToastDom(): void {
  const box = document.getElementById('toast-box');
  if (!box) return;
  if (!state.toast) {
    box.className = 'toast hidden';
    box.textContent = '';
    return;
  }
  box.className = `toast ${state.toast.ok ? 'ok' : 'err'}`;
  box.textContent = state.toast.text;
}

function syncData(payload: any, preserveDirty = true): void {
  if (!payload || typeof payload !== 'object') return;
  state.data = payload;
  state.loaded = true;
  if (preserveDirty && state.dirty && state.draft) return;

  const cfg = payload.config || {};
  state.draft = {
    autoTrimEnabled: Boolean(cfg.autoTrimEnabled ?? true),
    thresholdMB: Number(cfg.thresholdMB ?? 2560),
    trimIntervalMinutes: Number(cfg.trimIntervalMinutes ?? 30),
    idleDeepTrimEnabled: Boolean(cfg.idleDeepTrimEnabled ?? true),
    idleMinutes: Number(cfg.idleMinutes ?? 5),
    idleThresholdPercent: Number(cfg.idleThresholdPercent ?? 30),
    backgroundThresholdPercent: Number(cfg.backgroundThresholdPercent ?? 50),
    stopAutoTrimEnabled: Boolean(cfg.stopAutoTrimEnabled ?? true),
    autoArchiveEnabled: Boolean(cfg.autoArchiveEnabled ?? true),
    archiveInactiveDays: Number(cfg.archiveInactiveDays ?? 14),
    compactNudgeEnabled: Boolean(cfg.compactNudgeEnabled ?? true),
    compactNudgePercent: Number(cfg.compactNudgePercent ?? 80),
    autoDiskCleanEnabled: Boolean(cfg.autoDiskCleanEnabled ?? true),
    retentionDays: Number(cfg.retentionDays ?? 14),
    diskCleanIntervalDays: Number(cfg.diskCleanIntervalDays ?? 7),
    protectedProcessesText: formatRuleList(cfg.protectedProcesses),
    protectedKeywordsText: formatRuleList(cfg.protectedKeywords),
  };
  state.dirty = false;
}

function badgeForKind(kind: string): { cls: string; label: string } {
  switch (kind) {
    case 'idle_trim':
      return { cls: 'badge-idle', label: '空闲深压' };
    case 'bg_trim':
      return { cls: 'badge-bg', label: '后台防空烧' };
    case 'stop_trim':
      return { cls: 'badge-stop', label: '收尾秒清' };
    case 'auto_archive':
      return { cls: 'badge-archive', label: '自动归档' };
    case 'auto_trim':
      return { cls: 'badge-auto', label: '自动瘦身' };
    case 'manual_trim':
      return { cls: 'badge-manual', label: '手动瘦身' };
    case 'skip_trim':
      return { cls: 'badge-skip', label: '低于阈值跳过' };
    case 'disk_clean':
      return { cls: 'badge-disk', label: '磁盘保洁' };
    case 'disk_dryrun':
      return { cls: 'badge-skip', label: '清理演练' };
    default:
      return { cls: 'badge-err', label: '异常' };
  }
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;

  if (!state.loaded || !state.data || !state.draft) {
    root.innerHTML = '<div class="loading-box">正在连接 Antigravity 自动保洁 2.1…</div>';
    return;
  }

  const { config: cfg, memory: mem, disk, scheduler, history } = state.data;
  const platformUnsupported = Boolean(mem?.platformUnsupported);
  const memMB = Number(mem?.afterMB ?? mem?.beforeMB ?? 0);
  const thresholdMB = Number(cfg?.thresholdMB ?? 2560);
  const idlePct = Number(cfg?.idleThresholdPercent ?? 30);
  const bgPct = Number(cfg?.backgroundThresholdPercent ?? 50);
  const idleTarget = calcIdleTarget(thresholdMB, idlePct);
  const bgTarget = calcBgTarget(thresholdMB, bgPct);
  const draftIdleTarget = calcIdleTarget(state.draft.thresholdMB, state.draft.idleThresholdPercent);

  const sysPct = Number(mem?.systemMemUsedPct ?? 0);
  const sysHigh = !platformUnsupported && sysPct >= 82;
  const ratio = thresholdMB > 0 ? Math.min(100, Math.round((memMB / thresholdMB) * 100)) : 0;
  const overThreshold = !platformUnsupported && memMB >= thresholdMB;
  const topProcesses = Array.isArray(mem?.topProcesses) ? mem.topProcesses : [];

  const brainMB = disk?.brainTotalMB;
  const cacheMB = disk?.cacheTotalMB;
  const totalDiskMB = brainMB != null && cacheMB != null ? Number(brainMB) + Number(cacheMB) : null;

  const protectedSafe = mem?.protectedSafe !== false;
  const protectedCount = Number(mem?.protectedCount ?? 0);
  const guardActive = Boolean(scheduler?.active);

  const modePill = platformUnsupported
    ? '非 Windows · 磁盘与归档守护中'
    : cfg?.idleDeepTrimEnabled
      ? `活跃 ${thresholdMB} · 后台 ${bgTarget} · 空闲 ${idleTarget} MB`
      : `常规阈值 ${thresholdMB} MB`;

  const sysPill = platformUnsupported
    ? `当前平台 ${String(state.data.platform || 'non-win32')}`
    : sysHigh
      ? `系统紧绷 ${sysPct}% · 已自动减负`
      : `系统内存 ${sysPct}% 宽裕`;

  const nextPill = scheduler?.nextTrimCheckAt
    ? `下次巡检 ${fmtTime(scheduler.nextTrimCheckAt)}`
    : scheduler?.nextDiskCheckAt
      ? `下次磁盘巡检 ${fmtTime(scheduler.nextDiskCheckAt)}`
      : '自动巡检已关闭';

  const busy = Boolean(state.busy);

  const historyHtml = Array.isArray(history) && history.length > 0
    ? history.slice(0, 30).map((item: any) => {
        const badge = badgeForKind(item.kind);
        return `
          <div class="log-row">
            <span class="badge ${badge.cls}">${esc(badge.label)}</span>
            <span class="log-msg" title="${esc(item.message || '')}">${esc(item.message || '')}</span>
            <span class="log-time">${esc(fmtDateTime(item.at))}</span>
          </div>
        `;
      }).join('')
    : '<div class="empty-logs">暂无保洁记录。插件将在后台按设定周期自动巡检，您也可点击右上角按钮立即执行。</div>';

  const chipsHtml = platformUnsupported
    ? '<span class="proc-chip">Windows 专属内存修剪已自动跳过</span>'
    : topProcesses.length > 0
      ? topProcesses.slice(0, 4).map((p: any) => `<span class="proc-chip">${esc(p.name)} ×${esc(p.count)} · ${esc(fmtMB(p.memoryMB))} MB</span>`).join('')
      : '<span class="proc-chip">暂无白名单进程</span>';

  const configuredRuleCount = parseRuleInput(state.draft.protectedProcessesText).length
    + parseRuleInput(state.draft.protectedKeywordsText).length;

  root.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <div class="brand-wrap">
          <div class="brand-icon" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 128 128" fill="none">
              <path d="M64 14L106 29V61C106 87.5 87.8 106.4 64 114C40.2 106.4 22 87.5 22 61V29L64 14Z" stroke="currentColor" stroke-width="8" stroke-linejoin="round"/>
              <path d="M46 76C49 58 61 45 81 39C77 56 68 68 51 73" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
          <div>
            <div class="title-row">
              <h1>Antigravity 自动保洁 2.1</h1>
              <span class="guard-pill ${guardActive ? 'on' : 'off'}">
                <span class="dot"></span>
                ${guardActive ? '自动守护中' : '守护已暂停'}
              </span>
              <span class="next-pill">${esc(modePill)}</span>
              <span class="next-pill ${sysHigh ? 'sys-warn' : ''}">${esc(sysPill)}</span>
              <span class="next-pill">${esc(nextPill)}</span>
            </div>
            <div class="subtitle">三态智能感知（活跃护航 / 后台防空烧 / 空闲深压）· 系统压力自适应 · 业务进程隔离</div>
          </div>
        </div>
        <div class="actions">
          <button type="button" class="btn" id="btn-refresh" ${busy ? 'disabled' : ''}>
            ${state.busy === 'refresh' ? '刷新中…' : '刷新'}
          </button>
          <button type="button" class="btn btn-accent" id="btn-trim" ${busy ? 'disabled' : ''}>
            ${state.busy === 'trim' ? '瘦身中…' : '立即瘦身'}
          </button>
          <button type="button" class="btn" id="btn-clean" ${busy ? 'disabled' : ''}>
            ${state.busy === 'clean' ? '清理中…' : '清理缓存'}
          </button>
        </div>
      </header>

      <div id="toast-box" class="toast ${state.toast ? (state.toast.ok ? 'ok' : 'err') : 'hidden'}">
        ${state.toast ? esc(state.toast.text) : ''}
      </div>

      <section class="metrics-grid">
        <div class="metric-card">
          <div class="metric-head">
            <span class="metric-label">当前内存占用</span>
            <span class="metric-meta">${platformUnsupported ? '非 Windows' : `${esc(mem?.count ?? 0)} 个进程`}</span>
          </div>
          ${platformUnsupported
            ? '<div class="metric-value muted-sm">Windows 专属</div><div class="progress-track"><div class="progress-fill" style="width: 0%"></div></div><div class="metric-foot">当前平台自动跳过内存修剪，其余 3 项正常运行</div>'
            : `
              <div class="metric-value ${overThreshold ? 'warn' : ''}">${esc(fmtMB(memMB))} <span class="unit">MB</span></div>
              <div class="progress-track" title="常规阈值 ${esc(thresholdMB)} MB">
                <div class="progress-fill ${overThreshold ? 'warn' : ''}" style="width: ${ratio}%"></div>
              </div>
              <div class="metric-foot">
                ${cfg?.idleDeepTrimEnabled ? `活跃 ${esc(thresholdMB)} · 后台 ${esc(bgTarget)} · 空闲 ${esc(idleTarget)} MB` : `触发阈值 ${esc(thresholdMB)} MB（已达 ${ratio}%）`}
              </div>
            `}
        </div>

        <div class="metric-card">
          <div class="metric-head">
            <span class="metric-label">累计已释放内存</span>
            <span class="metric-meta">已归档 ${esc(cfg?.totalArchivedCount ?? 0)} 个旧对话</span>
          </div>
          <div class="metric-value accent">${esc(fmtMB(cfg?.totalReclaimedMB ?? 0))} <span class="unit">MB</span></div>
          <div class="metric-foot">上次修剪：${esc(fmtDateTime(cfg?.lastTrimAt))}</div>
        </div>

        <div class="metric-card">
          <div class="metric-head">
            <span class="metric-label">磁盘占用</span>
            <span class="metric-meta">已释 ${esc(fmtMB(cfg?.totalFreedDiskMB ?? 0))} MB</span>
          </div>
          <div class="metric-value">${totalDiskMB !== null ? esc(fmtMB(totalDiskMB)) : '--'} <span class="unit">MB</span></div>
          <div class="metric-foot">
            ${brainMB != null ? `脑区 ${esc(fmtMB(brainMB))} MB · 缓存 ${esc(fmtMB(cacheMB))} MB` : '正在后台统计目录大小…'}
          </div>
        </div>

        <div class="metric-card">
          <div class="metric-head">
            <span class="metric-label">业务进程安全隔离</span>
            <span class="metric-meta">保护 ${esc(protectedCount)} 个活跃进程</span>
          </div>
          <div class="metric-value ${protectedSafe ? 'ok' : 'danger'}">
            ${protectedSafe ? '保护规则已生效 · 严格绕开' : '检测到异常'}
          </div>
          <div class="metric-foot">硬隔离 ${esc(configuredRuleCount)} 条规则 · 路径二次校验</div>
        </div>
      </section>

      <section class="panel-card">
        <div class="section-head">
          <div>
            <h2>白名单进程分布</h2>
            <p class="section-sub">仅对 Antigravity / language_server / agy / magpie 及所属 WebView2 子进程执行修剪</p>
          </div>
          <div class="proc-chips">${chipsHtml}</div>
        </div>
      </section>

      <section class="panel-card">
        <div class="section-head">
          <div>
            <h2>自动保洁开关与参数设置</h2>
            <p class="section-sub">保存后立即重置后台定时器并按新阈值巡检一次</p>
          </div>
          <button type="button" class="btn btn-primary" id="btn-save" ${busy ? 'disabled' : ''}>
            ${state.busy === 'save' ? '保存中…' : (state.dirty ? '保存并立即生效 *' : '保存并立即生效')}
          </button>
        </div>

        <div class="switches-row">
          <label class="switch-item">
            <input type="checkbox" id="chk-auto-trim" ${state.draft.autoTrimEnabled ? 'checked' : ''} />
            <span class="switch-track"><span class="switch-thumb"></span></span>
            <span>自动内存瘦身</span>
          </label>
          <label class="switch-item">
            <input type="checkbox" id="chk-idle-deep" ${state.draft.idleDeepTrimEnabled ? 'checked' : ''} />
            <span class="switch-track"><span class="switch-thumb"></span></span>
            <span>空闲深度压榨</span>
          </label>
          <label class="switch-item">
            <input type="checkbox" id="chk-stop-trim" ${state.draft.stopAutoTrimEnabled ? 'checked' : ''} />
            <span class="switch-track"><span class="switch-thumb"></span></span>
            <span>任务收尾秒清</span>
          </label>
          <label class="switch-item">
            <input type="checkbox" id="chk-auto-archive" ${state.draft.autoArchiveEnabled ? 'checked' : ''} />
            <span class="switch-track"><span class="switch-thumb"></span></span>
            <span>旧对话自动归档</span>
          </label>
          <label class="switch-item">
            <input type="checkbox" id="chk-compact-nudge" ${state.draft.compactNudgeEnabled ? 'checked' : ''} />
            <span class="switch-track"><span class="switch-thumb"></span></span>
            <span>上下文满阈值提醒</span>
          </label>
          <label class="switch-item">
            <input type="checkbox" id="chk-auto-disk" ${state.draft.autoDiskCleanEnabled ? 'checked' : ''} />
            <span class="switch-track"><span class="switch-thumb"></span></span>
            <span>自动清理过期缓存</span>
          </label>
        </div>

        <div class="fields-grid">
          <label class="field">
            <span>常规阈值 (MB)</span>
            <input type="number" id="inp-threshold" min="1024" max="32768" step="64" value="${esc(state.draft.thresholdMB)}" />
            <small>硬保底 1024–32768 MB（防热页抖动）</small>
          </label>
          <label class="field">
            <span>空闲判定 (分钟)</span>
            <input type="number" id="inp-idle-min" min="1" max="60" step="1" value="${esc(state.draft.idleMinutes)}" />
            <small>离开无操作 1 – 60 分钟</small>
          </label>
          <label class="field">
            <span>空闲降档 (%)</span>
            <input type="number" id="inp-idle-pct" min="15" max="95" step="5" value="${esc(state.draft.idleThresholdPercent)}" />
            <small id="idle-calc-hint">≈ ${esc(draftIdleTarget)} MB（硬保底 ≥ 512 MB · 二轮仅扫 &gt;200MB）</small>
          </label>
          <label class="field">
            <span>检查间隔 (分钟)</span>
            <input type="number" id="inp-trim-interval" min="5" max="1440" step="5" value="${esc(state.draft.trimIntervalMinutes)}" />
            <small>冷却间隔 5 – 1440 分钟</small>
          </label>
          <label class="field">
            <span>归档闲置天数</span>
            <input type="number" id="inp-archive-days" min="1" max="365" step="1" value="${esc(state.draft.archiveInactiveDays)}" />
            <small>跳过置顶/星标 1 – 365 天</small>
          </label>
          <label class="field">
            <span>日志保留天数</span>
            <input type="number" id="inp-retention" min="1" max="3650" step="1" value="${esc(state.draft.retentionDays)}" />
            <small>过期临时垃圾 1 – 3650 天</small>
          </label>
          <label class="field">
            <span>磁盘清理周期 (天)</span>
            <input type="number" id="inp-disk-interval" min="1" max="90" step="1" value="${esc(state.draft.diskCleanIntervalDays)}" />
            <small>周期巡检 1 – 90 天</small>
          </label>
          <label class="field">
            <span>上下文提醒阈值 (%)</span>
            <input type="number" id="inp-nudge-pct" min="50" max="95" step="5" value="${esc(state.draft.compactNudgePercent)}" />
            <small>达 50% – 95% 时单次提醒 /compact（不刷屏）</small>
          </label>

          <label class="field span-2">
            <span>豁免保护进程名（逗号分隔）</span>
            <input type="text" id="inp-protected-procs" placeholder="WeChat, Weixin, MyBot" value="${esc(state.draft.protectedProcessesText)}" />
            <small>如 WeChat, Weixin, MyBot（最多 64 项，单条 ≤ 64 字符，精确匹配进程名）</small>
          </label>
          <label class="field span-2">
            <span>豁免保护路径/命令行关键词（逗号分隔）</span>
            <input type="text" id="inp-protected-keywords" placeholder="my-automation, bridge" value="${esc(state.draft.protectedKeywordsText)}" />
            <small>如 my-automation, bridge（忽略大小写纯字面量匹配路径或命令行，无正则防注入）</small>
          </label>
        </div>
      </section>

      <section class="panel-card">
        <div class="section-head">
          <div>
            <h2>最近保洁日志（${Array.isArray(history) ? Math.min(history.length, 30) : 0}）</h2>
            <p class="section-sub">自动巡检与手动触发记录 · 上次磁盘保洁：${esc(fmtDateTime(cfg?.lastDiskCleanAt))}</p>
          </div>
          <button type="button" class="btn btn-sm" id="btn-dryrun" ${busy ? 'disabled' : ''}>
            ${state.busy === 'dryrun' ? '演练中…' : '清理演练 (DryRun)'}
          </button>
        </div>
        <div class="log-list">${historyHtml}</div>
      </section>
    </div>
  `;

  bindEvents();
}

function updateIdleHint(): void {
  const hint = document.getElementById('idle-calc-hint');
  if (!hint || !state.draft) return;
  const target = calcIdleTarget(state.draft.thresholdMB, state.draft.idleThresholdPercent);
  hint.textContent = `≈ ${target} MB（硬保底 ≥ 512 MB · 二轮仅扫 >200MB）`;
}

function updateSaveBtnText(): void {
  const btn = document.getElementById('btn-save');
  if (btn && state.busy !== 'save') {
    btn.textContent = state.dirty ? '保存并立即生效 *' : '保存并立即生效';
  }
}

function bindEvents(): void {
  document.getElementById('btn-refresh')?.addEventListener('click', () => { void refreshState(true); });
  document.getElementById('btn-trim')?.addEventListener('click', () => { void runTrim(); });
  document.getElementById('btn-clean')?.addEventListener('click', () => { void runClean(false); });
  document.getElementById('btn-dryrun')?.addEventListener('click', () => { void runClean(true); });
  document.getElementById('btn-save')?.addEventListener('click', () => { void saveSettings(); });

  const bindCheck = (id: string, key: keyof DraftConfig) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (!el) return;
    el.addEventListener('change', () => {
      if (!state.draft) return;
      (state.draft[key] as boolean) = el.checked;
      state.dirty = true;
      updateSaveBtnText();
    });
  };

  const bindNumber = (id: string, key: keyof DraftConfig, onEdit?: () => void) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (!el) return;
    el.addEventListener('input', () => {
      if (!state.draft) return;
      const raw = String(el.value).trim();
      if (!raw) return;
      const val = Number(raw);
      if (Number.isFinite(val)) {
        (state.draft[key] as number) = val;
        state.dirty = true;
        updateSaveBtnText();
        onEdit?.();
      }
    });
  };

  const bindText = (id: string, key: keyof DraftConfig) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (!el) return;
    el.addEventListener('input', () => {
      if (!state.draft) return;
      (state.draft[key] as string) = el.value;
      state.dirty = true;
      updateSaveBtnText();
    });
  };

  bindCheck('chk-auto-trim', 'autoTrimEnabled');
  bindCheck('chk-idle-deep', 'idleDeepTrimEnabled');
  bindCheck('chk-stop-trim', 'stopAutoTrimEnabled');
  bindCheck('chk-auto-archive', 'autoArchiveEnabled');
  bindCheck('chk-compact-nudge', 'compactNudgeEnabled');
  bindCheck('chk-auto-disk', 'autoDiskCleanEnabled');

  bindNumber('inp-threshold', 'thresholdMB', updateIdleHint);
  bindNumber('inp-idle-min', 'idleMinutes');
  bindNumber('inp-idle-pct', 'idleThresholdPercent', updateIdleHint);
  bindNumber('inp-trim-interval', 'trimIntervalMinutes');
  bindNumber('inp-archive-days', 'archiveInactiveDays');
  bindNumber('inp-retention', 'retentionDays');
  bindNumber('inp-disk-interval', 'diskCleanIntervalDays');
  bindNumber('inp-nudge-pct', 'compactNudgePercent');

  bindText('inp-protected-procs', 'protectedProcessesText');
  bindText('inp-protected-keywords', 'protectedKeywordsText');
}

async function callTool(name: string, args: Record<string, unknown> = {}): Promise<any> {
  const res = await app.callServerTool({ name, arguments: args });
  if (res?.isError) {
    const msg = res.content?.map((c: any) => c.text).join(' ') || '执行失败';
    throw new Error(msg);
  }
  return res;
}

async function refreshState(refreshDisk = false): Promise<void> {
  if (state.busy) return;
  state.busy = 'refresh';
  render();
  try {
    const res = await callTool('hk_get_state', { refreshDisk });
    syncData(res.structuredContent, true);
    if (refreshDisk) {
      showToast('已刷新实时内存与磁盘状态', true);
    }
  } catch (err: any) {
    showToast(`刷新失败：${err?.message || err}`, false);
  } finally {
    state.busy = '';
    render();
  }
}

async function saveSettings(): Promise<void> {
  if (state.busy || !state.draft) return;
  state.busy = 'save';
  render();
  try {
    const payload = {
      autoTrimEnabled: state.draft.autoTrimEnabled,
      thresholdMB: state.draft.thresholdMB,
      trimIntervalMinutes: state.draft.trimIntervalMinutes,
      idleDeepTrimEnabled: state.draft.idleDeepTrimEnabled,
      idleMinutes: state.draft.idleMinutes,
      idleThresholdPercent: state.draft.idleThresholdPercent,
      backgroundThresholdPercent: state.draft.backgroundThresholdPercent,
      stopAutoTrimEnabled: state.draft.stopAutoTrimEnabled,
      autoArchiveEnabled: state.draft.autoArchiveEnabled,
      archiveInactiveDays: state.draft.archiveInactiveDays,
      compactNudgeEnabled: state.draft.compactNudgeEnabled,
      compactNudgePercent: Math.min(
        95,
        Math.max(50, Math.round(Number.isFinite(state.draft.compactNudgePercent) ? state.draft.compactNudgePercent : 80)),
      ),
      autoDiskCleanEnabled: state.draft.autoDiskCleanEnabled,
      retentionDays: state.draft.retentionDays,
      diskCleanIntervalDays: state.draft.diskCleanIntervalDays,
      protectedProcesses: parseRuleInput(state.draft.protectedProcessesText),
      protectedKeywords: parseRuleInput(state.draft.protectedKeywordsText),
    };
    const res = await callTool('hk_save_config', { config: payload });
    state.dirty = false;
    syncData(res.structuredContent, false);
    const msg = res.structuredContent?.actionMessage || res.content?.[0]?.text || '配置已保存并立即生效';
    showToast(msg, true);
  } catch (err: any) {
    showToast(`保存失败：${err?.message || err}`, false);
  } finally {
    state.busy = '';
    render();
  }
}

async function runTrim(): Promise<void> {
  if (state.busy) return;
  state.busy = 'trim';
  render();
  try {
    const res = await callTool('hk_run_trim', {});
    syncData(res.structuredContent, true);
    const msg = res.structuredContent?.actionMessage || res.content?.[0]?.text || '瘦身完成';
    showToast(msg, true);
  } catch (err: any) {
    showToast(`瘦身失败：${err?.message || err}`, false);
  } finally {
    state.busy = '';
    render();
  }
}

async function runClean(dryRun = false): Promise<void> {
  if (state.busy) return;
  state.busy = dryRun ? 'dryrun' : 'clean';
  render();
  try {
    const res = await callTool('hk_run_clean', { dryRun });
    syncData(res.structuredContent, true);
    const msg = res.structuredContent?.actionMessage || res.content?.[0]?.text || '清理完成';
    showToast(msg, true);
  } catch (err: any) {
    showToast(`清理失败：${err?.message || err}`, false);
  } finally {
    state.busy = '';
    render();
  }
}

function applyTheme(ctx: any): void {
  if (!ctx) return;
  if (ctx.theme) {
    const t = ctx.theme === 'light' ? 'light' : 'dark';
    applyDocumentTheme(t);
    document.documentElement.dataset.theme = t;
    document.documentElement.style.colorScheme = t;
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

app.ontoolresult = (result: any) => {
  if (result?.structuredContent?.config) {
    syncData(result.structuredContent, true);
    render();
  }
};

app.onhostcontextchanged = (ctx: any) => {
  applyTheme(ctx);
};

async function pollTick(): Promise<void> {
  if (polling || document.hidden || state.busy || !state.loaded) return;
  if (document.activeElement?.tagName === 'INPUT') return;
  polling = true;
  try {
    const res = await callTool('hk_get_state', { refreshDisk: false });
    if (state.busy || document.activeElement?.tagName === 'INPUT') return;
    syncData(res.structuredContent, true);
    render();
  } catch {
    // ignore transient background refresh failure
  } finally {
    polling = false;
  }
}

function startPolling(): void {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    void pollTick();
  }, 60_000);
}

async function boot(): Promise<void> {
  render();
  try {
    await app.connect();
    applyTheme(app.getHostContext());
    const res = await callTool('hk_get_state', { refreshDisk: false });
    syncData(res.structuredContent, false);
    render();
    startPolling();
  } catch (err: any) {
    if (state.loaded) {
      showToast(`实时刷新失败：${err?.message || err}`, false);
      render();
      return;
    }
    const root = document.getElementById('app');
    if (root) {
      root.innerHTML = `<div class="loading-box err">连接保洁服务失败：${esc(err?.message || err)}</div>`;
    }
  }
}

void boot();
