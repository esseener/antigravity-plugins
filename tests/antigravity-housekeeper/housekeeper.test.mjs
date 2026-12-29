import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

test('hook_runner handles PreInvocation nudge, Stop safety guards, and archive loopback validation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-hook-test-'));
  try {
    // PreInvocation below threshold -> {}
    const rLow = await runNode(HOOK_RUNNER_PATH, ['pre-invocation'], {
      env: { PLUGIN_DATA: tmpDir },
      stdin: JSON.stringify({ invocationNum: 0, initialNumSteps: 10, conversationId: 'conv-1' }),
    });
    assert.equal(rLow.code, 0);
    assert.deepEqual(JSON.parse(rLow.stdout.trim()), {});

    // PreInvocation >= 80 steps -> injectSteps /compact nudge
    const rHigh = await runNode(HOOK_RUNNER_PATH, ['pre-invocation'], {
      env: { PLUGIN_DATA: tmpDir },
      stdin: JSON.stringify({ invocationNum: 0, initialNumSteps: 95, conversationId: 'conv-1' }),
    });
    assert.equal(rHigh.code, 0);
    const parsedHigh = JSON.parse(rHigh.stdout.trim());
    assert.ok(Array.isArray(parsedHigh.injectSteps));
    assert.ok(parsedHigh.injectSteps[0].systemMessage.metadata.user_markdown.includes('/compact'));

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
