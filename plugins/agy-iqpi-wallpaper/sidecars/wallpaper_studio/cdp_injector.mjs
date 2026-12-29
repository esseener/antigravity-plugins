/**
 * [INPUT]: depends on node:path, node:os, loopbackFetch from ./loopback_fetch.mjs, buildInjectedScript from ./page_runtime.mjs
 * [OUTPUT]: exports startCdpInjector for DevToolsActivePort discovery, origin verification, and incremental wallpaper state pushing
 * [POS]: host-to-browser bridge within wallpaper_studio, mirroring Antigravity 2.41 daemon hub origin checks
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { loopbackFetch } from './loopback_fetch.mjs';
import { buildInjectedScript } from './page_runtime.mjs';

const INSTANCE_TS = Date.now();
const PRODUCT_ROOT = join(homedir(), '.gemini', 'antigravity');
const PORT_FILE = process.platform === 'darwin'
  ? join(homedir(), 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort')
  : process.platform === 'win32'
    ? join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Antigravity', 'DevToolsActivePort')
    : join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Antigravity', 'DevToolsActivePort');

const isValidPort = (port) => Number.isInteger(port) && port >= 1 && port <= 65535;

function readDaemonHub(productRoot, httpPort) {
  const daemonDir = join(productRoot, 'daemon');
  const parseValid = (file) => {
    try {
      const hub = JSON.parse(readFileSync(join(daemonDir, file), 'utf8'));
      if (hub?.httpPort === httpPort && isValidPort(hub.httpPort)) return hub;
    } catch {}
    return null;
  };
  const direct = parseValid(`hub_${httpPort}.json`);
  if (direct) return direct;
  try {
    const files = readdirSync(daemonDir).filter((n) => /^ls_[0-9a-f]+\.json$/i.test(n)).sort();
    for (const file of files) {
      const hub = parseValid(file);
      if (hub) return hub;
    }
  } catch {}
  return null;
}

function createComposerOriginResolver(productRoot = PRODUCT_ROOT, env = process.env) {
  let session = null;
  return async function resolveAllowedOrigins() {
    const address = env.ANTIGRAVITY_LS_ADDRESS;
    const token = env.ANTIGRAVITY_CSRF_TOKEN;
    const match = /^(127\.0\.0\.1|localhost):([1-9]\d{0,4})$/.exec(address || '');
    if (!match || +match[2] > 65535 || !token) return null;
    const httpPort = +match[2];
    const hub = readDaemonHub(productRoot, httpPort);
    if (!hub) return null;
    const origins = [new URL(`http://127.0.0.1:${hub.httpPort}`).origin];
    if (isValidPort(hub.httpsPort)) origins.push(new URL(`https://127.0.0.1:${hub.httpsPort}`).origin);
    const originKey = origins.join('|');
    if (!session || session.address !== address || session.token !== token || session.originKey !== originKey || session.pid !== hub.pid) {
      session = { address, token, originKey, origins: new Set(origins), pid: hub.pid, verified: false, retryAt: 0, delay: 4000 };
    }
    if (session.verified) return session.origins;
    if (Date.now() < session.retryAt) return null;
    try {
      const res = await loopbackFetch(`http://${match[1]}:${match[2]}/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-codeium-csrf-token': token },
        body: '{}',
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
      });
      await res.body?.cancel();
      if (res.ok) {
        session.verified = true;
        return session.origins;
      }
    } catch {}
    session.retryAt = Date.now() + session.delay;
    session.delay = Math.min(60_000, session.delay * 2);
    return null;
  };
}

function readCdpPorts(portFile) {
  const files = [portFile];
  try {
    const dir = `${portFile}.d`;
    for (const name of readdirSync(dir).sort()) {
      if (/^[1-9]\d{0,4}\.\d+$/.test(name)) files.push(join(dir, name));
    }
  } catch {}
  const ports = new Set();
  let foundFile = false;
  for (const file of files) {
    try {
      const port = readFileSync(file, 'utf8').split(/\r?\n/)[0].trim();
      foundFile = true;
      if (/^\d{1,5}$/.test(port) && +port >= 1 && +port <= 65535) ports.add(String(+port));
    } catch {}
  }
  return { ports: [...ports], foundFile };
}

/** Start background CDP injector pushing wallpaper & translucency state to main Antigravity pages. */
export function startCdpInjector({ store, onStateChanged, portFile = PORT_FILE, productRoot = PRODUCT_ROOT } = {}) {
  const runtimeScript = buildInjectedScript(INSTANCE_TS);
  const resolveOrigins = createComposerOriginResolver(productRoot, process.env);
  const sockets = new Map();

  let cdpState = 'unknown';
  let lastError = '';
  let stopped = false;
  let busy = false;
  let lastListAt = 0;
  let cachedPages = [];

  const retire = (entry, id) => {
    if (entry.closed) return;
    entry.closed = true;
    for (const cb of entry.pending.values()) cb(undefined);
    entry.pending.clear();
    try { entry.ws.close(); } catch {}
    if (sockets.get(id) === entry) sockets.delete(id);
  };

  const command = (entry, method, params) => new Promise((resolve) => {
    if (entry.ws.readyState !== 1) return resolve(undefined);
    const id = entry.nextId++;
    const timer = setTimeout(() => {
      entry.pending.delete(id);
      resolve(undefined);
    }, 4000);
    entry.pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg?.result);
    });
    try {
      entry.ws.send(JSON.stringify({ id, method, params }));
    } catch {
      clearTimeout(timer);
      entry.pending.delete(id);
      resolve(undefined);
    }
  });

  const evaluate = async (entry, context, expression) => {
    if (!context || context !== entry.context) return undefined;
    return (await command(entry, 'Runtime.evaluate', { uniqueContextId: context, expression, returnByValue: true }))?.result?.value;
  };

  const connect = async (target) => {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    const entry = {
      ws,
      debuggerUrl: target.webSocketDebuggerUrl,
      origin: new URL(target.url).origin,
      pending: new Map(),
      nextId: 1,
      frameId: null,
      context: null,
      lastSig: '',
      sentImageKey: '',
      closed: false,
    };
    await new Promise((resolve, reject) => {
      const fail = (msg) => { clearTimeout(timer); retire(entry, target.id); reject(new Error(msg)); };
      const timer = setTimeout(() => fail('ws timeout'), 3000);
      ws.onopen = () => { clearTimeout(timer); resolve(); };
      ws.onerror = () => fail('ws error');
    });
    if (stopped) { retire(entry, target.id); throw new Error('stopped'); }
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.method === 'Runtime.executionContextCreated') {
          const ctx = msg.params.context;
          if (ctx.auxData?.isDefault && ctx.auxData.frameId === entry.frameId) {
            entry.context = ctx.origin === entry.origin ? ctx.uniqueId : null;
            entry.lastSig = '';
            entry.sentImageKey = '';
          }
        } else if (msg.method === 'Runtime.executionContextsCleared' || (msg.method === 'Runtime.executionContextDestroyed' && msg.params.executionContextUniqueId === entry.context)) {
          entry.context = null;
        }
        const cb = entry.pending.get(msg.id);
        if (cb) { entry.pending.delete(msg.id); cb(msg); }
      } catch {}
    };
    ws.onerror = ws.onclose = () => retire(entry, target.id);
    sockets.set(target.id, entry);
    const tree = await command(entry, 'Page.getFrameTree', {});
    entry.frameId = tree?.frameTree?.frame?.id || null;
    if (!entry.frameId || !(await command(entry, 'Runtime.enable', {}))) {
      retire(entry, target.id);
      throw new Error('failed to enable Runtime on page');
    }
    return entry;
  };

  async function discoverPages() {
    if (lastListAt && Date.now() - lastListAt < 4000) return cachedPages;
    const { ports, foundFile } = readCdpPorts(portFile);
    if (!ports.length) {
      cdpState = foundFile ? 'unreachable' : 'missing';
      lastError = foundFile ? '未找到有效调试端口' : '未开启调试端口 (--remote-debugging-port=0)';
      return [];
    }
    try {
      const results = await Promise.allSettled(ports.map(async (port) => {
        const res = await loopbackFetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000), redirect: 'error' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const targets = await res.json();
        return { targets: Array.isArray(targets) ? targets : [], wsOrigin: new URL(`ws://127.0.0.1:${port}`).origin };
      }));
      const okList = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
      if (!okList.length) throw results[0]?.reason || new Error('CDP unreachable');
      const allowed = await resolveOrigins();
      if (!allowed) {
        cdpState = 'unverified';
        lastError = '正在等待 Antigravity 主窗口会话校验';
        return [];
      }
      cachedPages = [];
      for (const { targets, wsOrigin } of okList) {
        const matched = targets.filter((t) => {
          if (t?.type !== 'page' || !t.id || !URL.canParse(t.url) || !allowed.has(new URL(t.url).origin) || !URL.canParse(t.webSocketDebuggerUrl)) return false;
          const ws = new URL(t.webSocketDebuggerUrl);
          return ws.origin === wsOrigin && ws.pathname === `/devtools/page/${t.id}`;
        });
        if (matched.length) {
          cachedPages = matched;
          break;
        }
      }
      lastListAt = Date.now();
      cdpState = cachedPages.length ? 'ok' : 'waiting_page';
      lastError = cachedPages.length ? '' : '未发现主对话窗口';
      const activeIds = new Set(cachedPages.map((t) => t.id));
      for (const [id, entry] of sockets) {
        if (!activeIds.has(id)) retire(entry, id);
      }
      return cachedPages;
    } catch (err) {
      cdpState = 'unreachable';
      lastError = err?.message || 'CDP 连接失败';
      return [];
    }
  }

  function handleActions(actions) {
    if (!Array.isArray(actions) || actions.length === 0) return false;
    let changed = false;
    for (const act of actions) {
      if (act?.type === 'cycle_mode') {
        const cur = store.getSnapshot().config.mode;
        const next = cur === 'wallpaper' ? 'normal' : (cur === 'normal' ? 'solid_black' : 'wallpaper');
        store.updateConfig({ mode: next });
        changed = true;
      } else if (act?.type === 'step_wallpaper') {
        const res = store.stepSelection(act.delta || 1);
        if (res.changed) changed = true;
      }
    }
    return changed;
  }

  async function tick() {
    if (stopped || busy) return;
    busy = true;
    try {
      const targets = await discoverPages();
      if (!targets.length) return;

      const snap = store.getSnapshot();
      const cfg = snap.config;
      const wpPayload = cfg.mode === 'wallpaper' && cfg.selected ? store.readWallpaperBuffer(cfg.selected) : null;
      const baseSig = JSON.stringify({
        mode: cfg.mode,
        effectiveDim: snap.effectiveDim,
        glass: cfg.glass,
        fit: cfg.fit,
        effectivePosition: snap.effectivePosition,
        zoom: cfg.zoom,
        imageKey: wpPayload?.key || '',
      });

      let anyActionChanged = false;
      for (const target of targets) {
        let entry = sockets.get(target.id);
        if (!entry) {
          try { entry = await connect(target); } catch { continue; }
        }
        const ctx = entry.context;
        if (!ctx) continue;

        const hasRt = await evaluate(entry, ctx, `Boolean(globalThis.__iqpiWallpaperRuntime?.instanceTs === ${INSTANCE_TS})`);
        if (!hasRt) {
          await evaluate(entry, ctx, runtimeScript);
          entry.lastSig = '';
          entry.sentImageKey = '';
        }

        if (entry.lastSig !== baseSig) {
          const payload = {
            mode: cfg.mode,
            effectiveDim: snap.effectiveDim,
            glass: cfg.glass,
            fit: cfg.fit,
            effectivePosition: snap.effectivePosition,
            zoom: cfg.zoom,
            hasImage: Boolean(wpPayload),
            imageKey: wpPayload?.key || '',
          };
          if (wpPayload && entry.sentImageKey !== wpPayload.key) {
            payload.imageDataUrl = wpPayload.dataUrl;
            entry.sentImageKey = wpPayload.key;
          }
          const res = await evaluate(entry, ctx, `globalThis.__iqpiWallpaperRuntime?.applyState(${JSON.stringify(payload)})`);
          entry.lastSig = baseSig;
          if (handleActions(res?.actions)) anyActionChanged = true;
        } else {
          const res = await evaluate(entry, ctx, 'globalThis.__iqpiWallpaperRuntime?.pollStatus()');
          if (handleActions(res?.actions)) anyActionChanged = true;
        }
      }

      if (anyActionChanged) {
        if (typeof onStateChanged === 'function') onStateChanged();
        setTimeout(() => void tick(), 20);
      }
    } finally {
      busy = false;
    }
  }

  const timer = setInterval(() => void tick(), 1000);
  void tick();

  return {
    getStatus() {
      return {
        cdpState,
        attachedCount: [...sockets.values()].filter((s) => !s.closed && s.context).length,
        lastError,
      };
    },
    triggerPush() {
      void tick();
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      for (const [id, entry] of sockets) retire(entry, id);
    },
  };
}
