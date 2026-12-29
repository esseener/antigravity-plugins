import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PLUGIN_ROOT = path.join(REPO_ROOT, 'plugins', 'antigravity-housekeeper');
const SCRIPTS_DIR = path.join(PLUGIN_ROOT, 'scripts');
const MCP_SERVER_PATH = path.join(SCRIPTS_DIR, 'mcp_server.mjs');
const HOOK_RUNNER_PATH = path.join(SCRIPTS_DIR, 'hook_runner.mjs');
const TRIM_PS1_PATH = path.join(SCRIPTS_DIR, 'antigravity-memory-trim.ps1');
const PANEL_HTML_PATH = path.join(SCRIPTS_DIR, 'ui', 'panel.html');

const core = await import(pathToFileURL(path.join(SCRIPTS_DIR, 'lib', 'core.mjs')).href);

function runNode(scriptPath, args = [], { env = {}, stdin = null, timeoutMs = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: PLUGIN_ROOT,
      env: { ...process.env, ...env },
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Timeout running ${path.basename(scriptPath)}`));
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });

    if (stdin !== null) {
      child.stdin.write(stdin);
    }
    child.stdin.end();
  });
}

function createMcpClient(dataDir) {
  const child = spawn(process.execPath, [MCP_SERVER_PATH, '--data-dir', dataDir], {
    cwd: PLUGIN_ROOT,
    windowsHide: true,
  });
  let buffer = '';
  const pending = new Map();

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const msg = JSON.parse(trimmed);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
      }
    }
  });

  let nextId = 1;
  function request(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP timeout for ${method}`));
      }, 20_000);
      pending.set(id, {
        resolve: (res) => { clearTimeout(timer); resolve(res); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  async function close() {
    child.stdin.end();
    await new Promise((resolve) => {
      child.once('close', resolve);
      setTimeout(() => {
        try { child.kill(); } catch {}
        resolve();
      }, 1500);
    });
  }

  return { request, close };
}

test('core config sanitization enforces defaults, bounds, control-char stripping, max 64 items & length <= 64', () => {
  const def = core.normalizeConfig({});
  assert.deepEqual(def.protectedProcesses, ['WeChat', 'Weixin', 'WeChatAppEx', 'DingTalk', 'Feishu', 'Lark']);
  assert.deepEqual(def.protectedKeywords, []);
  assert.equal(def.thresholdMB, 2560);

  // Explicit empty array stays empty
  const emptied = core.normalizeConfig({ protectedProcesses: [], protectedKeywords: [] });
  assert.deepEqual(emptied.protectedProcesses, []);
  assert.deepEqual(emptied.protectedKeywords, []);

  // Sanitize oversized & dirty lists
  const many = Array.from({ length: 90 }, (_, i) => `  \u0000proc-${i}-${'x'.repeat(80)}\u001f  `);
  many.push('PROC-0-' + 'x'.repeat(80)); // case-insensitive duplicate
  const sanitized = core.sanitizeRuleList(many);
  assert.equal(sanitized.length, 64);
  assert.ok(sanitized.every((item) => item.length <= 64 && !/[\u0000-\u001F\u007F]/.test(item)));

  // Clamp numeric thresholds
  const clamped = core.normalizeConfig({
    thresholdMB: 100,
    idleThresholdPercent: 5,
    backgroundThresholdPercent: 99,
  });
  assert.equal(clamped.thresholdMB, 1024);
  assert.equal(clamped.idleThresholdPercent, 15);
  assert.equal(clamped.backgroundThresholdPercent, 90);

  // Loopback port bounds 1..65535
  assert.equal(core.isValidLoopbackAddr('127.0.0.1:43210'), true);
  assert.equal(core.isValidLoopbackAddr('localhost:1'), true);
  assert.equal(core.isValidLoopbackAddr('[::1]:65535'), true);
  assert.equal(core.isValidLoopbackAddr('127.0.0.1:0'), false);
  assert.equal(core.isValidLoopbackAddr('127.0.0.1:65536'), false);
  assert.equal(core.isValidLoopbackAddr('192.0.2.10:8080'), false);
});

test('MCP server enforces <=64 char tool names, strict UI CSP, and persists sanitized protected rules', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-mcp-test-'));
  const client = createMcpClient(tmpDir);
  try {
    const init = await client.request('initialize', { protocolVersion: '2025-03-26' });
    assert.equal(init.serverInfo.name, 'antigravity-housekeeper');
    assert.equal(init.serverInfo.version, '2.1.0');

    const { tools } = await client.request('tools/list');
    assert.equal(tools.length, 6);
    for (const tool of tools) {
      assert.ok(tool.name.length <= 62, `Tool name too long: ${tool.name}`);
      const fullQualified = `mcp_antigravity-housekeeper_hk_${tool.name}`;
      assert.ok(fullQualified.length <= 62, `Qualified tool name > 62: ${fullQualified}`);
    }

    const resList = await client.request('resources/list');
    assert.equal(resList.resources[0].uri, 'ui://antigravity-housekeeper/panel.html');

    const resRead = await client.request('resources/read', { uri: 'ui://antigravity-housekeeper/panel.html' });
    const html = resRead.contents[0].text;
    assert.ok(html.includes("default-src 'none'"));

    const saved = await client.request('tools/call', {
      name: 'hk_save_config',
      arguments: {
        config: {
          autoTrimEnabled: false,
          thresholdMB: 2048,
          protectedProcesses: ['MyBot', 'mybot', '  CustomAgent\u0007 ', ''],
          protectedKeywords: ['safe-worker', 'a+b[c](d)*'],
        },
      },
    });
    assert.deepEqual(saved.structuredContent.config.protectedProcesses, ['MyBot', 'CustomAgent']);
    assert.deepEqual(saved.structuredContent.config.protectedKeywords, ['safe-worker', 'a+b[c](d)*']);
    assert.equal(saved.structuredContent.config.thresholdMB, 2048);

    const status = await client.request('tools/call', { name: 'housekeeper_status', arguments: {} });
    assert.ok(status.content[0].text.includes('业务进程安全隔离'));
  } finally {
    await client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('hook_runner handles PreInvocation context-percent nudge, Stop safety guards, and archive loopback validation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-test-'));
  try {
    const fakeBrainRoot = path.join(tmpDir, '.gemini', 'antigravity', 'brain');
    const logsDir = path.join(fakeBrainRoot, 'conv-1', '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const transcript = path.join(logsDir, 'transcript.jsonl');

    const runPre = (payload) => runNode(HOOK_RUNNER_PATH, ['pre-invocation'], {
      env: { PLUGIN_DATA: tmpDir, USERPROFILE: tmpDir, HOME: tmpDir },
      stdin: JSON.stringify(payload),
    });

    // Below 80% -> {} and does not write nudge-state.json
    fs.writeFileSync(
      transcript,
      `${JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'claude-sonnet-5-5-high', input_tokens: 70283, cache_read_tokens: 300000 })}\n`,
      'utf8',
    );
    const rLow = await runPre({ invocationNum: 0, conversationId: 'conv-1', transcriptPath: transcript });
    assert.equal(rLow.code, 0);
    assert.deepEqual(JSON.parse(rLow.stdout.trim()), {});
    assert.equal(fs.existsSync(path.join(tmpDir, 'nudge-state.json')), false);

    // >= 80% -> injectSteps /compact nudge once
    fs.appendFileSync(
      transcript,
      `${JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'claude-sonnet-5-5-high', input_tokens: 35336, cache_read_tokens: 400000 })}\n`,
      'utf8',
    );
    const rHigh = await runPre({ invocationNum: 0, conversationId: 'conv-1', transcriptPath: transcript });
    assert.equal(rHigh.code, 0);
    const parsedHigh = JSON.parse(rHigh.stdout.trim());
    assert.ok(Array.isArray(parsedHigh.injectSteps));
    assert.ok(parsedHigh.injectSteps[0].systemMessage.metadata.user_markdown.includes('/compact'));
    assert.ok(parsedHigh.injectSteps[0].systemMessage.metadata.user_markdown.includes('85%'));

    // Stop with fullyIdle=false -> {}
    const rStop = await runNode(HOOK_RUNNER_PATH, ['stop'], {
      env: { PLUGIN_DATA: tmpDir },
      stdin: JSON.stringify({ fullyIdle: false }),
    });
    assert.equal(rStop.code, 0);
    assert.deepEqual(JSON.parse(rStop.stdout.trim()), {});

    // Dry-run archive rejects invalid loopback port
    const rBadPort = await runNode(HOOK_RUNNER_PATH, ['--dry-run-archive'], {
      env: {
        PLUGIN_DATA: tmpDir,
        ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:70000',
        ANTIGRAVITY_CSRF_TOKEN: 'dummy-token',
      },
    });
    assert.equal(rBadPort.code, 0);
    assert.equal(JSON.parse(rBadPort.stdout.trim()).reason, 'missing_or_invalid_ls_env');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('clampInt strictly parses finite numbers/strings and rejects null/empty/boolean/array', () => {
  assert.equal(core.clampInt(null, 80, 50, 95), 80);
  assert.equal(core.clampInt(undefined, 80, 50, 95), 80);
  assert.equal(core.clampInt('', 80, 50, 95), 80);
  assert.equal(core.clampInt('   ', 80, 50, 95), 80);
  assert.equal(core.clampInt(false, 80, 50, 95), 80);
  assert.equal(core.clampInt(true, 80, 50, 95), 80);
  assert.equal(core.clampInt([], 80, 50, 95), 80);
  assert.equal(core.clampInt([85], 80, 50, 95), 80);
  assert.equal(core.clampInt('abc', 80, 50, 95), 80);
  assert.equal(core.clampInt(Number.NaN, 80, 50, 95), 80);
  assert.equal(core.clampInt(Infinity, 80, 50, 95), 80);
  assert.equal(core.clampInt('85', 80, 50, 95), 85);
  assert.equal(core.clampInt(' 85.4 ', 80, 50, 95), 85);
  assert.equal(core.clampInt(30, 80, 50, 95), 50);
  assert.equal(core.clampInt(99, 80, 50, 95), 95);
});

test('DEFAULT_CONFIG and normalizeConfig support compactNudgePercent and preserve legacy fields', () => {
  assert.equal(core.DEFAULT_CONFIG.compactNudgePercent, 80);
  const cfgDefault = core.normalizeConfig({});
  assert.equal(cfgDefault.compactNudgePercent, 80);
  assert.equal(cfgDefault.compactNudgeSteps, 80);
  assert.equal(cfgDefault.compactNudgeMB, 3);
  assert.equal(core.normalizeConfig({ compactNudgePercent: '' }).compactNudgePercent, 80);
  assert.equal(core.normalizeConfig({ compactNudgePercent: null }).compactNudgePercent, 80);
  assert.equal(core.normalizeConfig({ compactNudgePercent: 85, compactNudgeSteps: 120, compactNudgeMB: 5 }).compactNudgePercent, 85);
  assert.equal(core.normalizeConfig({ compactNudgeSteps: 120, compactNudgeMB: 5 }).compactNudgeSteps, 120);
  assert.equal(core.normalizeConfig({ compactNudgeSteps: 120, compactNudgeMB: 5 }).compactNudgeMB, 5);
});

test('resolveModelContextWindow handles claude-sonnet-5-5-high, 200k, 1m, Gemini 4, and unknown models', () => {
  assert.equal(core.resolveModelContextWindow('claude-sonnet-5-5-high'), 512000);
  assert.equal(core.resolveModelContextWindow('claude-opus-4-6-thinking'), 512000);
  assert.equal(core.resolveModelContextWindow('claude-sonnet-4-6-200k'), 200000);
  assert.equal(core.resolveModelContextWindow('my-model_200k_fast'), 200000);
  assert.equal(core.resolveModelContextWindow('claude-sonnet-4-6-1m'), 1000000);
  assert.equal(core.resolveModelContextWindow('gemini-pro-1m'), 1000000);
  assert.equal(core.resolveModelContextWindow('gemini-4-neon'), 512000);
  assert.equal(core.resolveModelContextWindow('gemini-4-carbon'), 512000);
  assert.equal(core.resolveModelContextWindow('orchestrator'), 512000);
  assert.equal(core.resolveModelContextWindow(''), 512000);
  assert.equal(core.resolveModelContextWindow('model-1mb'), 512000);
});

test('evaluateCompactNudge: zero-write when unchanged, single-shot nudge, threshold raise 80->90 re-nudges once, /compact resets', () => {
  const cfg80 = core.normalizeConfig({ compactNudgeEnabled: true, compactNudgePercent: 80 });
  const cfg90 = core.normalizeConfig({ compactNudgeEnabled: true, compactNudgePercent: 90 });
  const t0 = 1_700_000_000_000;

  const d72 = core.evaluateCompactNudge({
    cfg: cfg80,
    usage: { usedTokens: 370283, maxTokens: 512000, percent: 72 },
    prevState: null,
    now: t0,
  });
  assert.equal(d72.shouldNudge, false);
  assert.equal(d72.nextState, null);

  const d80 = core.evaluateCompactNudge({
    cfg: cfg80,
    usage: { usedTokens: 409600, maxTokens: 512000, percent: 80 },
    prevState: null,
    now: t0 + 1000,
  });
  assert.equal(d80.shouldNudge, true);
  assert.equal(d80.nextState.reminded, true);
  assert.equal(d80.nextState.remindedThreshold, 80);

  const d85 = core.evaluateCompactNudge({
    cfg: cfg80,
    usage: { usedTokens: 435336, maxTokens: 512000, percent: 85 },
    prevState: d80.nextState,
    now: t0 + 2000,
  });
  assert.equal(d85.shouldNudge, false);
  assert.equal(d85.nextState, null);

  const d88Later = core.evaluateCompactNudge({
    cfg: cfg80,
    usage: { usedTokens: 450457, maxTokens: 512000, percent: 88 },
    prevState: d80.nextState,
    now: t0 + 3 * 3600_000,
  });
  assert.equal(d88Later.shouldNudge, false);
  assert.equal(d88Later.nextState, null);

  // User raises threshold 80 -> 90: at 88% still silent & nextState === null
  const d88At90 = core.evaluateCompactNudge({
    cfg: cfg90,
    usage: { usedTokens: 450457, maxTokens: 512000, percent: 88 },
    prevState: d80.nextState,
    now: t0 + 3 * 3600_000 + 1000,
  });
  assert.equal(d88At90.shouldNudge, false);
  assert.equal(d88At90.nextState, null);

  // Reaches 90% under raised threshold -> re-nudges once
  const d90 = core.evaluateCompactNudge({
    cfg: cfg90,
    usage: { usedTokens: 460800, maxTokens: 512000, percent: 90 },
    prevState: d80.nextState,
    now: t0 + 3 * 3600_000 + 2000,
  });
  assert.equal(d90.shouldNudge, true);
  assert.equal(d90.nextState.remindedThreshold, 90);
  assert.equal(d90.nextState.remindedPercent, 90);

  // 93% under 90% threshold -> silent & nextState === null
  const d93 = core.evaluateCompactNudge({
    cfg: cfg90,
    usage: { usedTokens: 476160, maxTokens: 512000, percent: 93 },
    prevState: d90.nextState,
    now: t0 + 3 * 3600_000 + 3000,
  });
  assert.equal(d93.shouldNudge, false);
  assert.equal(d93.nextState, null);

  // Drop to 70% (> 65% under cfg80) -> keeps latch, nextState === null
  const d70 = core.evaluateCompactNudge({
    cfg: cfg80,
    usage: { usedTokens: 358400, maxTokens: 512000, percent: 70 },
    prevState: d80.nextState,
    now: t0 + 4 * 3600_000,
  });
  assert.equal(d70.shouldNudge, false);
  assert.equal(d70.nextState, null);

  // /compact -> 7% (<= 65%) -> resets latch
  const d7 = core.evaluateCompactNudge({
    cfg: cfg80,
    usage: { usedTokens: 35958, maxTokens: 512000, percent: 7 },
    prevState: d80.nextState,
    now: t0 + 4 * 3600_000 + 1000,
  });
  assert.equal(d7.shouldNudge, false);
  assert.equal(d7.nextState.reminded, false);

  // Disabled -> never nudges, nextState === null
  const dOff = core.evaluateCompactNudge({
    cfg: core.normalizeConfig({ compactNudgeEnabled: false, compactNudgePercent: 80 }),
    usage: { usedTokens: 450457, maxTokens: 512000, percent: 88 },
    prevState: null,
    now: t0,
  });
  assert.equal(dOff.shouldNudge, false);
  assert.equal(dOff.nextState, null);
});

test('readLatestContextUsage enforces allowedRoots, basename, symlinks, NT/UNC/ADS blocking, token bounds, and chunked tail read', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-test-'));
  try {
    const allowedBrain = path.join(tmpRoot, 'allowed-brain');
    const convDir = path.join(allowedBrain, 'conv-abc', '.system_generated', 'logs');
    fs.mkdirSync(convDir, { recursive: true });
    const transcriptFile = path.join(convDir, 'transcript.jsonl');

    const junkLine = `${JSON.stringify({ type: 'TOOL_RESULT', payload: 'x'.repeat(1000) })}\n`;
    const validLine = `${JSON.stringify({
      type: 'PLANNER_RESPONSE',
      model: 'claude-sonnet-5-5-high',
      input_tokens: 35336,
      cache_read_tokens: 400000,
      output_tokens: 420,
    })}\n`;
    const badTokenLine = `${JSON.stringify({
      type: 'PLANNER_RESPONSE',
      model: 'gemini-4-neon',
      input_tokens: -5,
      cache_read_tokens: 400000,
    })}\n`;
    const hugeTokenLine = `${JSON.stringify({
      type: 'PLANNER_RESPONSE',
      model: 'gemini-4-neon',
      input_tokens: 100_000_001,
      cache_read_tokens: 0,
    })}\n`;

    // 1. Tail > 300KB with invalid trailing PLANNER_RESPONSE records skipped in favor of valid one
    fs.writeFileSync(
      transcriptFile,
      junkLine.repeat(350) + validLine + badTokenLine + hugeTokenLine,
      'utf8',
    );
    const usage1 = core.readLatestContextUsage(transcriptFile, '', { allowedRoots: [allowedBrain] });
    assert.deepEqual(usage1, {
      usedTokens: 435336,
      maxTokens: 512000,
      percent: 85,
      model: 'claude-sonnet-5-5-high',
    });

    // 2. PLANNER_RESPONSE placed between 262KB and 1MB from EOF (256KB + 768KB tail read)
    const boundaryLine = `${JSON.stringify({
      type: 'PLANNER_RESPONSE',
      model: 'gemini-4-neon',
      input_tokens: 100000,
      cache_read_tokens: 310000,
    })}\n`;
    const tailPadding = junkLine.repeat(260);
    fs.writeFileSync(transcriptFile, junkLine.repeat(100) + boundaryLine + tailPadding, 'utf8');
    const usage2 = core.readLatestContextUsage(transcriptFile, '', { allowedRoots: [allowedBrain] });
    assert.equal(usage2?.usedTokens, 410000);
    assert.equal(usage2?.percent, 80);

    // 3. Reject non-transcript.jsonl filename
    const wrongName = path.join(convDir, 'other.jsonl');
    fs.copyFileSync(transcriptFile, wrongName);
    assert.equal(core.readLatestContextUsage(wrongName, '', { allowedRoots: [allowedBrain] }), null);

    // 4. Reject outside allowedRoots
    const outsideDir = path.join(tmpRoot, 'outside-brain');
    fs.mkdirSync(outsideDir, { recursive: true });
    const outsideFile = path.join(outsideDir, 'transcript.jsonl');
    fs.copyFileSync(transcriptFile, outsideFile);
    assert.equal(core.readLatestContextUsage(outsideFile, '', { allowedRoots: [allowedBrain] }), null);

    // 5. Reject unsafe path patterns: mixed-slash UNC, NT prefixes, drive-relative, ADS, null-byte
    assert.equal(core.readLatestContextUsage('\\/server/share/transcript.jsonl', '', { allowedRoots: [allowedBrain] }), null);
    assert.equal(core.readLatestContextUsage('/\\server/share/transcript.jsonl', '', { allowedRoots: [allowedBrain] }), null);
    assert.equal(core.readLatestContextUsage('\\\\server\\share\\transcript.jsonl', '', { allowedRoots: [allowedBrain] }), null);
    assert.equal(core.readLatestContextUsage('\\??\\C:\\temp\\transcript.jsonl', '', { allowedRoots: [allowedBrain] }), null);
    assert.equal(core.readLatestContextUsage('\\Device\\HarddiskVolume1\\transcript.jsonl', '', { allowedRoots: [allowedBrain] }), null);
    assert.equal(core.readLatestContextUsage('C:transcript.jsonl', '', { allowedRoots: [allowedBrain] }), null);
    assert.equal(core.readLatestContextUsage(`${transcriptFile}:ads`, '', { allowedRoots: [allowedBrain] }), null);
    assert.equal(core.readLatestContextUsage('transcript.jsonl:ads', '', { allowedRoots: [allowedBrain] }), null);
    assert.equal(core.readLatestContextUsage(`${transcriptFile}\0`, '', { allowedRoots: [allowedBrain] }), null);

    // 6. Reject parent directory symlink/junction and direct file symlink (if OS grants symlink privilege)
    const symlinkParent = path.join(allowedBrain, 'symlink-conv');
    const symlinkTarget = path.join(outsideDir, 'real-conv');
    fs.mkdirSync(symlinkTarget, { recursive: true });
    fs.copyFileSync(transcriptFile, path.join(symlinkTarget, 'transcript.jsonl'));
    try {
      fs.symlinkSync(symlinkTarget, symlinkParent, process.platform === 'win32' ? 'junction' : 'dir');
      assert.equal(
        core.readLatestContextUsage(path.join(symlinkParent, 'transcript.jsonl'), '', { allowedRoots: [allowedBrain] }),
        null,
      );
    } catch {
      // OS denied directory symlink privilege
    }

    const fileSymlinkDir = path.join(convDir, 'transcript-link');
    fs.mkdirSync(fileSymlinkDir, { recursive: true });
    const linkTranscript = path.join(fileSymlinkDir, 'transcript.jsonl');
    try {
      fs.symlinkSync(transcriptFile, linkTranscript, 'file');
      assert.equal(core.readLatestContextUsage(linkTranscript, '', { allowedRoots: [allowedBrain] }), null);
    } catch {
      // OS denied file symlink privilege
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('readJsonSafe rejects symlinks and oversized files', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-test-'));
  try {
    const jsonFile = path.join(tmpRoot, 'small.json');
    fs.writeFileSync(jsonFile, '{"ok":true}', 'utf8');
    assert.deepEqual(core.readJsonSafe(jsonFile, null), { ok: true });
    assert.equal(core.readJsonSafe(jsonFile, 'fallback', 4), 'fallback');

    const jsonLink = path.join(tmpRoot, 'small-link.json');
    try {
      fs.symlinkSync(jsonFile, jsonLink, 'file');
      assert.equal(core.readJsonSafe(jsonLink, 'fallback'), 'fallback');
    } catch {
      // OS denied file symlink privilege
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('End-to-end hook_runner.mjs pre-invocation: strict invocationNum, >256KB stdin, __proto__ convId, zero-write & threshold raise', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-test-'));
  try {
    const isolatedData = path.join(tmpRoot, 'e2e-plugin-data');
    fs.mkdirSync(isolatedData, { recursive: true });

    const runHookRaw = (rawStdin) => {
      const out = execFileSync(process.execPath, [HOOK_RUNNER_PATH, 'pre-invocation'], {
        input: rawStdin,
        encoding: 'utf8',
        env: { ...process.env, PLUGIN_DATA: isolatedData, USERPROFILE: tmpRoot, HOME: tmpRoot },
      });
      return JSON.parse(out.trim());
    };

    assert.deepEqual(runHookRaw(JSON.stringify({ invocationNum: null, conversationId: 'c1' })), {});
    assert.deepEqual(runHookRaw(JSON.stringify({ invocationNum: '', conversationId: 'c1' })), {});
    assert.deepEqual(runHookRaw(JSON.stringify({ invocationNum: '0', conversationId: 'c1' })), {});
    assert.deepEqual(runHookRaw(JSON.stringify({ invocationNum: 1, conversationId: 'c1' })), {});
    const hugeStdin = JSON.stringify({ invocationNum: 0, pad: 'a'.repeat(270 * 1024) });
    assert.deepEqual(runHookRaw(hugeStdin), {});

    const fakeBrainRoot = path.join(tmpRoot, '.gemini', 'antigravity', 'brain');
    const tempLogsDir = path.join(fakeBrainRoot, 'conv-e2e-1', '.system_generated', 'logs');
    fs.mkdirSync(tempLogsDir, { recursive: true });
    const transcript = path.join(tempLogsDir, 'transcript.jsonl');
    const statePath = path.join(isolatedData, 'nudge-state.json');

    // 72% -> {} and nudge-state.json is not created
    fs.writeFileSync(
      transcript,
      `${JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'claude-sonnet-5-5-high', input_tokens: 70283, cache_read_tokens: 300000 })}\n`,
      'utf8',
    );
    assert.deepEqual(
      runHookRaw(JSON.stringify({ invocationNum: 0, conversationId: '__proto__', transcriptPath: transcript })),
      {},
    );
    assert.equal(fs.existsSync(statePath), false);

    // 85% with conversationId: "__proto__" -> triggers nudge safely
    fs.appendFileSync(
      transcript,
      `${JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'claude-sonnet-5-5-high', input_tokens: 35336, cache_read_tokens: 400000 })}\n`,
      'utf8',
    );
    const r85 = runHookRaw(JSON.stringify({ invocationNum: 0, conversationId: '__proto__', transcriptPath: transcript }));
    assert.equal(r85.injectSteps.length, 1);
    assert.ok(r85.injectSteps[0].systemMessage.metadata.user_markdown.includes('85%'));
    assert.ok(fs.existsSync(statePath));
    const statAfterFirst = fs.statSync(statePath);

    // 88% -> {} and nudge-state.json is not touched (mtimeMs unchanged)
    fs.appendFileSync(
      transcript,
      `${JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'claude-sonnet-5-5-high', input_tokens: 50457, cache_read_tokens: 400000 })}\n`,
      'utf8',
    );
    const r88 = runHookRaw(JSON.stringify({ invocationNum: 0, conversationId: '__proto__', transcriptPath: transcript }));
    assert.deepEqual(r88, {});
    const statAfterSecond = fs.statSync(statePath);
    assert.equal(statAfterSecond.mtimeMs, statAfterFirst.mtimeMs);
    assert.equal(fs.existsSync(path.join(isolatedData, 'nudge.lock')), true);

    // Raise threshold 80 -> 90 -> at 90% triggers 1 re-nudge
    fs.writeFileSync(
      path.join(isolatedData, 'config.json'),
      JSON.stringify({ compactNudgeEnabled: true, compactNudgePercent: 90 }),
      'utf8',
    );
    fs.appendFileSync(
      transcript,
      `${JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'claude-sonnet-5-5-high', input_tokens: 60800, cache_read_tokens: 400000 })}\n`,
      'utf8',
    );
    const r90 = runHookRaw(JSON.stringify({ invocationNum: 0, conversationId: '__proto__', transcriptPath: transcript }));
    assert.equal(r90.injectSteps.length, 1);
    assert.ok(r90.injectSteps[0].systemMessage.metadata.user_markdown.includes('90%'));

    // Invalid convId falls back to 'default'
    const rInvalidConv = runHookRaw(JSON.stringify({ invocationNum: 0, conversationId: '../../bad/id', transcriptPath: transcript }));
    assert.equal(rInvalidConv.injectSteps.length, 1);
    const savedMap = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    assert.ok(Object.hasOwn(savedMap, 'default'));
    assert.equal(Object.hasOwn(savedMap, '../../bad/id'), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('panel.html inline <script> passes vm.Script syntax check and uses compactNudgePercent', () => {
  const html = fs.readFileSync(PANEL_HTML_PATH, 'utf8');
  assert.ok(!html.includes('compactNudgeSteps'), 'panel.html should not reference compactNudgeSteps');
  assert.ok(!html.includes('inp-nudge-steps'), 'panel.html should not reference inp-nudge-steps');
  assert.ok(html.includes('compactNudgePercent'), 'panel.html should use compactNudgePercent');
  assert.ok(html.includes('inp-nudge-pct'), 'panel.html should use inp-nudge-pct');

  const scriptMatches = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptMatches.length > 0, 'Expected at least one <script> tag in panel.html');
  for (let i = 0; i < scriptMatches.length; i += 1) {
    new vm.Script(scriptMatches[i][1], { filename: `panel.html:script[${i}]` });
  }
});

test('runNodeDiskClean cleans expired scratch files and strictly skips symlinks', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-disk-test-'));
  try {
    const brainRoot = path.join(tmpDir, 'brain');
    const cacheRoot = path.join(tmpDir, 'cache');
    const oldConv = path.join(brainRoot, 'conv-old');
    const oldScratch = path.join(oldConv, 'scratch');
    const outsideTarget = path.join(tmpDir, 'outside-secret');
    fs.mkdirSync(oldScratch, { recursive: true });
    fs.mkdirSync(cacheRoot, { recursive: true });
    fs.mkdirSync(outsideTarget, { recursive: true });

    const oldFile = path.join(oldScratch, 'temp.bin');
    fs.writeFileSync(oldFile, 'x'.repeat(2048));
    const outsideFile = path.join(outsideTarget, 'keep.txt');
    fs.writeFileSync(outsideFile, 'do-not-delete');

    // Create symlink inside scratch if OS allows; skip symlink assertion only if OS denies symlink privilege
    let symlinkCreated = false;
    try {
      fs.symlinkSync(outsideFile, path.join(oldScratch, 'link.txt'));
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }

    const oldTime = new Date(Date.now() - 30 * 86_400_000);
    fs.utimesSync(oldFile, oldTime, oldTime);

    const dry = core.runNodeDiskClean({ retentionDays: 14, dryRun: true, brainRoot, cacheRoot });
    assert.equal(dry.action, 'DRYRUN');
    assert.equal(dry.eligibleConv, 1);
    assert.equal(dry.files, 1);
    assert.equal(fs.existsSync(oldFile), true);

    const real = core.runNodeDiskClean({ retentionDays: 14, dryRun: false, brainRoot, cacheRoot });
    assert.equal(real.action, 'CLEAN');
    assert.equal(real.files, 1);
    assert.equal(fs.existsSync(oldFile), false);
    assert.equal(fs.existsSync(outsideFile), true);
    if (symlinkCreated) {
      assert.ok(real.reparseSkipped >= 1);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('security baselines: OpenProcess(0x0500), no DeleteConversation, redirect=error, no hardcoded private strings', () => {
  const ps1 = fs.readFileSync(TRIM_PS1_PATH, 'utf8');
  const mcp = fs.readFileSync(MCP_SERVER_PATH, 'utf8');
  const hook = fs.readFileSync(HOOK_RUNNER_PATH, 'utf8');
  const panel = fs.readFileSync(PANEL_HTML_PATH, 'utf8');

  // Cannot terminate processes: only 0x0400 | 0x0100
  assert.ok(ps1.includes('PROCESS_QUERY_INFORMATION = 0x0400'));
  assert.ok(ps1.includes('PROCESS_SET_QUOTA = 0x0100'));
  assert.ok(!ps1.includes('PROCESS_TERMINATE'));
  assert.ok(!ps1.includes('0x0001'));

  // System critical hard exemptions present
  for (const sysProc of ['csrss', 'lsass', 'smss', 'wininit', 'services', 'dwm', 'explorer', 'svchost']) {
    assert.ok(ps1.includes(`'${sysProc}'`), `Missing critical exemption ${sysProc}`);
  }

  // Literal IndexOf matching (no regex -imatch in Test-IsProtectedProcess)
  assert.ok(ps1.includes('OrdinalIgnoreCase) -ge 0'));
  assert.ok(!ps1.includes('-imatch'));

  // No DeleteConversation anywhere
  assert.ok(!hook.includes('DeleteConversation'));
  assert.ok(!mcp.includes('DeleteConversation'));

  // redirect: 'error' on fetch
  assert.ok(hook.includes("redirect: 'error'"));

  // No private identifiers in plugin files (decoded via base64 so repo stays clean)
  const combined = `${ps1}\n${mcp}\n${hook}\n${panel}`;
  const forbiddenEncoded = ['dGVsYQ==', 'V2VDaGF0LUFudGlncmF2aXR5', 'd2VjaGF0LWJyaWRnZQ==', 'YnJpZGdlLm1haW4=', 'MTkyLjE2OC4='];
  for (const b64 of forbiddenEncoded) {
    const forbidden = Buffer.from(b64, 'base64').toString('utf8');
    assert.ok(!combined.toLowerCase().includes(forbidden.toLowerCase()), `Forbidden pattern found: ${b64}`);
  }
});

if (process.platform === 'win32') {
  test('Windows PS1 isolates custom ProtectedProcesses and literal ProtectedKeywords (anti-ReDoS)', async () => {
    const marker = 'hk-literal-a+b[c](d)*-safe';
    const dummy = spawn(process.execPath, ['-e', `setTimeout(() => {}, 30000); // ${marker}`], {
      windowsHide: true,
    });
    try {
      await new Promise((r) => setTimeout(r, 300));
      const cfg = core.normalizeConfig({
        protectedProcesses: ['node'],
        protectedKeywords: [marker],
      });
      const args = core.buildTrimScriptArgs({ cfg, inspectOnly: true });
      assert.ok(!args.includes('-ProtectedProcesses'));
      assert.ok(!args.includes('-ProtectedKeywords'));

      const out = await core.runPsScript(TRIM_PS1_PATH, args, {
        timeoutMs: 20_000,
        extraEnv: core.buildTrimScriptEnv(cfg),
      });

      assert.equal(out.action, 'INSPECT');
      assert.equal(out.protectedSafe, true);
      assert.ok(out.protectedCount >= 1, `Expected protectedCount >= 1, got ${out.protectedCount}`);
      const legacyKeys = ['dGVsYVNhZmU=', 'dGVsYVBpZA==', 'd2VjaGF0U2FmZQ==', 'd2VjaGF0Q291bnQ='];
      for (const b64 of legacyKeys) {
        const legacyKey = Buffer.from(b64, 'base64').toString('utf8');
        assert.equal(legacyKey in out, false);
      }
    } finally {
      try { dummy.kill(); } catch {}
    }
  });

  test('Windows PS1 env JSON rules safely handle -Force, -DryRun, -ThresholdMB, and commas without CLI switch confusion', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-env-rules-'));
    const logPath = path.join(tmpDir, 'hk.log');
    const dummy = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000); // -Force rule,with,comma'], {
      windowsHide: true,
    });
    try {
      await new Promise((r) => setTimeout(r, 300));
      const cfg = core.normalizeConfig({
        thresholdMB: 32768,
        protectedProcesses: ['-ThresholdMB', 'node'],
        protectedKeywords: ['-Force', '-DryRun', '-ThresholdMB', 'rule,with,comma'],
      });
      const args = core.buildTrimScriptArgs({ cfg, force: false, logPath });
      assert.ok(!args.includes('-ProtectedProcesses'));
      assert.ok(!args.includes('-ProtectedKeywords'));

      const savedCsrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
      const savedLs = process.env.ANTIGRAVITY_LS_ADDRESS;
      process.env.ANTIGRAVITY_CSRF_TOKEN = 'leak-test';
      process.env.ANTIGRAVITY_LS_ADDRESS = '127.0.0.1:9999';
      try {
        const sanitizedEnv = core.buildSanitizedPsEnv(core.buildTrimScriptEnv(cfg));
        assert.equal('ANTIGRAVITY_CSRF_TOKEN' in sanitizedEnv, false);
        assert.equal('ANTIGRAVITY_LS_ADDRESS' in sanitizedEnv, false);
      } finally {
        if (savedCsrf === undefined) delete process.env.ANTIGRAVITY_CSRF_TOKEN;
        else process.env.ANTIGRAVITY_CSRF_TOKEN = savedCsrf;
        if (savedLs === undefined) delete process.env.ANTIGRAVITY_LS_ADDRESS;
        else process.env.ANTIGRAVITY_LS_ADDRESS = savedLs;
      }

      // With thresholdMB=32768 and force=false, action MUST be SKIP (not TRIM from -Force and not DRYRUN from -DryRun)
      const out = await core.runPsScript(TRIM_PS1_PATH, args, {
        timeoutMs: 20_000,
        extraEnv: core.buildTrimScriptEnv(cfg),
      });
      assert.equal(out.action, 'SKIP');
      assert.equal(out.protectedSafe, true);
      assert.ok(out.protectedCount >= 1);
    } finally {
      try { dummy.kill(); } catch {}
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('install-windows.ps1 Remove-PathSafely unlinks junctions without deleting external targets', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-junction-test-'));
    const installerPath = path.join(REPO_ROOT, 'install-windows.ps1');
    const installerSrc = fs.readFileSync(installerPath, 'utf8');
    try {
      const targetOutside = path.join(tmpDir, 'outside-target');
      const outsideFile = path.join(targetOutside, 'precious.txt');
      const stageContainer = path.join(tmpDir, 'stage-container');
      const junctionPath = path.join(stageContainer, 'linked-dir');
      fs.mkdirSync(targetOutside, { recursive: true });
      fs.mkdirSync(stageContainer, { recursive: true });
      fs.writeFileSync(outsideFile, 'must-survive', 'utf8');
      fs.symlinkSync(targetOutside, junctionPath, 'junction');

      // Extract Test-IsSubPath and Remove-PathSafely definitions up to Install-PluginSafely
      const startIdx = installerSrc.indexOf('function Test-IsSubPath');
      const endIdx = installerSrc.indexOf('function Install-PluginSafely');
      assert.ok(startIdx >= 0 && endIdx > startIdx);
      const helpersCode = installerSrc.slice(startIdx, endIdx);
      const testScript = `${helpersCode}\nRemove-PathSafely -PathToRemove '${stageContainer.replaceAll("'", "''")}'\n`;

      const psExe = core.resolvePowerShellExe();
      await new Promise((resolve, reject) => {
        execFile(
          psExe,
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', testScript],
          { windowsHide: true, timeout: 15_000 },
          (err, stdout, stderr) => {
            if (err) reject(new Error(stderr || stdout || err.message));
            else resolve(stdout);
          },
        );
      });

      assert.equal(fs.existsSync(stageContainer), false);
      assert.equal(fs.existsSync(outsideFile), true);
      assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'must-survive');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
}
