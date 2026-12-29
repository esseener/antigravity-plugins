import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import {
  buildSanitizedEnv,
  GIT_SAFE_ARGS,
  isLocalBaseUrl,
  resolveProviderApiKey,
  sanitizeUpstreamError,
  scrubSecrets,
} from './config.mjs';
import { callChatCompletion, callChatCompletionWithTools } from './external_llm.mjs';

const DEFAULT_MAX_STEPS = {
  scout: 10,
  architect: 10,
  sonic: 8,
  task: 16,
};

export const MAX_TOOL_CALLS_PER_STEP = 8;
export const MAX_TOTAL_TOOL_CALLS = 32;
export const TOTAL_AGENT_TIMEOUT_MS = 120_000;
export const MAX_MESSAGES_CHARS = 160_000;

const MAX_READ_LINES = 300;
const MAX_READ_BYTES = 24 * 1024;
const MAX_PRE_READ_FILE_BYTES = 2 * 1024 * 1024;
const MAX_PRE_EDIT_FILE_BYTES = 1024 * 1024;
const MAX_LIST_DEPTH = 3;
const MAX_LIST_ITEMS = 200;
const MAX_SEARCH_MATCHES = 60;
const MAX_SEARCH_FILE_BYTES = 1024 * 1024;
const MAX_TOOL_OUTPUT_BYTES = 16 * 1024;
const MAX_WRITE_BYTES = 512 * 1024;
const COMMAND_TIMEOUT_MS = 30_000;
const COMMAND_BUFFER_BYTES = 256 * 1024;
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'target']);

function isInsideRealRoot(realRoot, candidate) {
  const rel = path.relative(realRoot, candidate);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`));
}

export function isSameOrInsidePath(baseReal, targetReal) {
  if (process.platform === 'win32') {
    const rel = path.relative(baseReal.toLowerCase(), targetReal.toLowerCase());
    return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`));
  }
  return isInsideRealRoot(baseReal, targetReal);
}

function isSamePath(a, b) {
  return process.platform === 'win32'
    ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
    : path.resolve(a) === path.resolve(b);
}

function isGitInternalRelPath(relPath) {
  const parts = String(relPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.length > 0 && parts[0].toLowerCase() === '.git';
}

function isSensitiveFileRelPath(relPath) {
  const base = path.basename(String(relPath || '')).toLowerCase();
  return (
    base === '.env' ||
    base.startsWith('.env.') ||
    base.endsWith('.pem') ||
    base.endsWith('.key') ||
    base.startsWith('id_rsa') ||
    base.startsWith('id_ed25519')
  );
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val) && Object.getPrototypeOf(val) === Object.prototype;
}

function truncateUtf8(text, maxBytes) {
  const s = String(text ?? '');
  if (Buffer.byteLength(s, 'utf8') <= maxBytes) return s;
  let end = Math.min(s.length, maxBytes);
  while (end > 0 && Buffer.byteLength(s.slice(0, end), 'utf8') > maxBytes) {
    end -= Math.max(1, Math.floor((Buffer.byteLength(s.slice(0, end), 'utf8') - maxBytes) / 3));
  }
  return `${s.slice(0, end)}\n...[内容已按 ${maxBytes} 字节上限截断]`;
}

export function assertSafeWorkspaceCwd(cwd, dataDir = '') {
  if (!cwd || typeof cwd !== 'string' || !cwd.trim()) {
    throw new Error('缺少有效的工作区绝对路径 cwd');
  }
  const rawCwd = cwd.trim();
  if (!path.isAbsolute(rawCwd)) {
    throw new Error(`工作区 cwd 必须是绝对路径：${rawCwd}`);
  }
  let st;
  try {
    st = fs.statSync(rawCwd);
  } catch {
    throw new Error(`工作区目录不存在：${rawCwd}`);
  }
  if (!st.isDirectory()) {
    throw new Error(`工作区路径不是目录：${rawCwd}`);
  }
  const realCwd = fs.realpathSync(rawCwd);

  if (isSamePath(realCwd, path.parse(realCwd).root)) {
    throw new Error(`安全策略拒绝将文件系统根目录作为工作区：${realCwd}`);
  }

  let realHome = '';
  try {
    realHome = fs.realpathSync(os.homedir());
  } catch {
    realHome = path.resolve(os.homedir());
  }
  if (isSamePath(realCwd, realHome)) {
    throw new Error(`安全策略拒绝将用户主目录直接作为工作区：${realCwd}`);
  }

  const blockedSystemDirs = process.platform === 'win32'
    ? [
        process.env.SystemRoot || 'C:\\Windows',
        process.env.ProgramFiles || 'C:\\Program Files',
        process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
        process.env.ProgramData || 'C:\\ProgramData',
      ]
    : ['/etc', '/usr', '/System', '/bin', '/sbin', '/lib', '/proc', '/sys', '/dev'];

  for (const sysDir of blockedSystemDirs) {
    if (!sysDir) continue;
    let realSys = path.resolve(sysDir);
    try {
      realSys = fs.realpathSync(sysDir);
    } catch {
      // keep resolved path if missing
    }
    if (isSameOrInsidePath(realSys, realCwd)) {
      throw new Error(`安全策略拒绝将系统目录作为工作区：${realCwd}`);
    }
  }

  const sensitiveDirs = [
    dataDir ? path.resolve(dataDir) : '',
    path.join(realHome, '.gemini'),
    path.join(realHome, '.ssh'),
    path.join(realHome, '.aws'),
    path.join(realHome, '.kube'),
    path.join(realHome, '.gnupg'),
  ].filter(Boolean);

  for (const sensDir of sensitiveDirs) {
    let realSens = path.resolve(sensDir);
    try {
      realSens = fs.realpathSync(sensDir);
    } catch {
      // directory might not exist yet; still check resolved path
    }
    if (isSameOrInsidePath(realSens, realCwd)) {
      throw new Error(`安全策略拒绝将敏感配置/密钥目录作为工作区：${realCwd}`);
    }
  }

  return realCwd;
}

export function resolveSafePath(rootDir, relPath = '.') {
  if (!rootDir || typeof rootDir !== 'string') {
    throw new Error('缺少有效的工作区根目录 cwd');
  }
  let rootStat;
  try {
    rootStat = fs.statSync(rootDir);
  } catch {
    throw new Error(`工作区目录不存在：${rootDir}`);
  }
  if (!rootStat.isDirectory()) {
    throw new Error(`工作区路径不是目录：${rootDir}`);
  }
  const realRoot = fs.realpathSync(rootDir);

  const rawRel = relPath === undefined || relPath === null || String(relPath).trim() === ''
    ? '.'
    : String(relPath).trim();
  if (rawRel.includes('\0')) {
    throw new Error('路径包含非法空字符');
  }

  const candidate = path.isAbsolute(rawRel)
    ? path.resolve(rawRel)
    : path.resolve(realRoot, rawRel);

  if (!isInsideRealRoot(realRoot, candidate)) {
    throw new Error(`路径越界拒绝访问：${rawRel}`);
  }

  let lstatOk = false;
  try {
    fs.lstatSync(candidate);
    lstatOk = true;
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      throw new Error(`无法检查路径状态：${rawRel}`);
    }
  }

  if (lstatOk) {
    let realTarget;
    try {
      realTarget = fs.realpathSync(candidate);
    } catch {
      throw new Error(`符号链接目标无效，拒绝访问：${rawRel}`);
    }
    if (!isInsideRealRoot(realRoot, realTarget)) {
      throw new Error(`检测到符号链接逃逸，拒绝访问：${rawRel}`);
    }
    const rel = path.relative(realRoot, realTarget).replace(/\\/g, '/') || '.';
    return { realRoot, target: realTarget, relPath: rel };
  }

  let cursor = path.dirname(candidate);
  while (true) {
    try {
      fs.lstatSync(cursor);
      const realAncestor = fs.realpathSync(cursor);
      if (!isInsideRealRoot(realRoot, realAncestor)) {
        throw new Error(`检测到父目录符号链接逃逸，拒绝访问：${rawRel}`);
      }
      const tail = path.relative(cursor, candidate);
      const target = path.join(realAncestor, tail);
      if (!isInsideRealRoot(realRoot, target)) {
        throw new Error(`路径越界拒绝访问：${rawRel}`);
      }
      const rel = path.relative(realRoot, target).replace(/\\/g, '/') || '.';
      return { realRoot, target, relPath: rel };
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        throw new Error(`路径越界拒绝访问：${rawRel}`);
      }
      cursor = parent;
    }
  }
}

function writeFileAtomicSafe(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${targetPath}.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  try {
    fs.renameSync(tmp, targetPath);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

const TOOL_SCHEMAS = {
  read_file: {
    type: 'function',
    function: {
      name: 'read_file',
      description: '只读读取工作区内文本文件内容（最多 300 行 / 24 KiB，拒绝敏感密钥与 .git 内部文件）。',
      parameters: {
        type: 'object',
        required: ['path'],
        properties: {
          path: { type: 'string', description: '相对工作区路径' },
          startLine: { type: 'integer', description: '起始行号（1-based，可选）' },
          endLine: { type: 'integer', description: '结束行号（1-based，含，可选）' },
        },
      },
    },
  },
  list_dir: {
    type: 'function',
    function: {
      name: 'list_dir',
      description: '列出工作区内目录树（最多深度 3、200 项，自动跳过 .git/node_modules/dist/target）。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '相对工作区目录路径，默认 .' },
        },
      },
    },
  },
  search_text: {
    type: 'function',
    function: {
      name: 'search_text',
      description: '在工作区内递归搜索文本关键字（最多返回 60 条匹配，自动跳过敏感文件）。',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string', description: '要搜索的文本（大小写不敏感子串）' },
          path: { type: 'string', description: '限定搜索的子目录或文件，默认 .' },
          maxMatches: { type: 'integer', description: '最大返回条数（1-60）' },
        },
      },
    },
  },
  git_status_diff: {
    type: 'function',
    function: {
      name: 'git_status_diff',
      description: '查看当前工作区 git status 与 git diff（脱敏截断）。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '可选，限定相对路径' },
        },
      },
    },
  },
  edit_file: {
    type: 'function',
    function: {
      name: 'edit_file',
      description: '在工作区文件内做精确文本替换（target 必须唯一匹配）。',
      parameters: {
        type: 'object',
        required: ['path', 'target', 'replacement'],
        properties: {
          path: { type: 'string', description: '相对工作区路径' },
          target: { type: 'string', description: '待替换的精确原文' },
          replacement: { type: 'string', description: '替换后的文本' },
        },
      },
    },
  },
  write_file: {
    type: 'function',
    function: {
      name: 'write_file',
      description: '在工作区内创建或覆写文本文件（上限 512 KiB）。',
      parameters: {
        type: 'object',
        required: ['path', 'content'],
        properties: {
          path: { type: 'string', description: '相对工作区路径' },
          content: { type: 'string', description: '完整文件内容' },
        },
      },
    },
  },
  run_command: {
    type: 'function',
    function: {
      name: 'run_command',
      description: '在工作区根目录执行构建/测试/检查命令（仅限 task 角色，超时 30s，白名单环境变量）。',
      parameters: {
        type: 'object',
        required: ['command'],
        properties: {
          command: { type: 'string', description: '要执行的命令' },
        },
      },
    },
  },
};

export function getToolsForRole(role) {
  let names;
  if (role === 'task') {
    names = ['read_file', 'list_dir', 'search_text', 'git_status_diff', 'edit_file', 'write_file', 'run_command'];
  } else if (role === 'sonic') {
    names = ['read_file', 'list_dir', 'search_text', 'git_status_diff', 'edit_file', 'write_file'];
  } else {
    names = ['read_file', 'list_dir', 'search_text', 'git_status_diff'];
  }
  return names.map((n) => TOOL_SCHEMAS[n]);
}

function runCommandAsync(command, cwd) {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      env: buildSanitizedEnv(),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let totalBytes = 0;
    let truncated = false;
    let timedOut = false;
    let settled = false;

    const appendChunk = (target, chunk) => {
      if (totalBytes >= COMMAND_BUFFER_BYTES) {
        truncated = true;
        return target;
      }
      const str = chunk.toString('utf8');
      const len = Buffer.byteLength(str, 'utf8');
      totalBytes += len;
      if (totalBytes > COMMAND_BUFFER_BYTES) {
        truncated = true;
      }
      return target + str;
    };

    child.stdout?.on('data', (chunk) => {
      stdout = appendChunk(stdout, chunk);
    });
    child.stderr?.on('data', (chunk) => {
      stderr = appendChunk(stderr, chunk);
    });

    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32' && child.pid) {
        execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
      } else {
        try {
          child.kill('SIGTERM');
          setTimeout(() => {
            try { child.kill('SIGKILL'); } catch { /* ignore */ }
          }, 1500).unref();
        } catch {
          // ignore
        }
      }
    }, COMMAND_TIMEOUT_MS);

    const finish = (code, signal, err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const parts = [
        `exitCode=${code ?? 'null'}${signal ? ` signal=${signal}` : ''}${timedOut ? ' timedOut=true' : ''}`,
        err ? `error=${err.message}` : '',
        stdout ? `STDOUT:\n${stdout}` : '',
        stderr ? `STDERR:\n${stderr}` : '',
        truncated ? '...[命令输出缓冲已达上限截断]' : '',
      ].filter(Boolean);
      resolve(parts.join('\n'));
    };

    child.on('error', (err) => finish(null, null, err));
    child.on('close', (code, signal) => finish(code, signal, null));
  });
}

function createToolHandlers(realRoot, role, changedFiles, scrubFn) {
  const readOnly = {
    read_file(args) {
      if (typeof args?.path !== 'string' || !args.path.trim()) {
        throw new Error('read_file 缺少有效 path 参数');
      }
      const safe = resolveSafePath(realRoot, args.path);
      if (isGitInternalRelPath(safe.relPath)) {
        throw new Error(`安全策略拒绝读取 .git 内部文件：${safe.relPath}`);
      }
      if (isSensitiveFileRelPath(safe.relPath)) {
        throw new Error(`安全策略拒绝读取敏感密钥文件：${safe.relPath}`);
      }
      const st = fs.statSync(safe.target);
      if (!st.isFile()) {
        throw new Error(`不是文件：${safe.relPath}`);
      }
      if (st.size > MAX_PRE_READ_FILE_BYTES) {
        throw new Error(`文件过大（${st.size} 字节，超过 ${MAX_PRE_READ_FILE_BYTES} 字节上限）`);
      }
      const rawBuf = fs.readFileSync(safe.target);
      if (rawBuf.includes(0)) {
        throw new Error(`不支持读取二进制文件：${safe.relPath}`);
      }
      const lines = rawBuf.toString('utf8').split(/\r?\n/);
      const start = Math.max(1, Number.isFinite(Number(args?.startLine)) ? Math.floor(Number(args.startLine)) : 1);
      const requestedEnd = Number.isFinite(Number(args?.endLine))
        ? Math.floor(Number(args.endLine))
        : start + MAX_READ_LINES - 1;
      const end = Math.min(lines.length, Math.max(start, Math.min(requestedEnd, start + MAX_READ_LINES - 1)));
      const sliced = lines.slice(start - 1, end).map((ln, idx) => `${start + idx}: ${ln}`).join('\n');
      const header = `FILE ${safe.relPath} (lines ${start}-${end} of ${lines.length}):\n`;
      return truncateUtf8(scrubFn(header + sliced), MAX_READ_BYTES);
    },

    list_dir(args) {
      const safe = resolveSafePath(realRoot, args?.path || '.');
      if (isGitInternalRelPath(safe.relPath)) {
        throw new Error(`安全策略拒绝列出 .git 内部目录：${safe.relPath}`);
      }
      const st = fs.statSync(safe.target);
      if (!st.isDirectory()) {
        throw new Error(`不是目录：${safe.relPath}`);
      }
      const entries = [];
      const walk = (dir, depth) => {
        if (entries.length >= MAX_LIST_ITEMS || depth > MAX_LIST_DEPTH) return;
        const items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
        for (const item of items) {
          if (entries.length >= MAX_LIST_ITEMS) break;
          if (item.isDirectory() && SKIP_DIRS.has(item.name)) continue;
          const full = path.join(dir, item.name);
          if (item.isSymbolicLink()) {
            try {
              const real = fs.realpathSync(full);
              if (!isInsideRealRoot(realRoot, real)) continue;
            } catch {
              continue;
            }
          }
          const rel = path.relative(realRoot, full).replace(/\\/g, '/');
          entries.push(`${item.isDirectory() ? 'D' : 'F'} ${rel}`);
          if (item.isDirectory() && depth < MAX_LIST_DEPTH) {
            walk(full, depth + 1);
          }
        }
      };
      walk(safe.target, 1);
      if (entries.length === 0) return '(空目录)';
      const suffix = entries.length >= MAX_LIST_ITEMS ? `\n...[已达到 ${MAX_LIST_ITEMS} 项上限]` : '';
      return entries.join('\n') + suffix;
    },

    search_text(args) {
      const query = String(args?.query ?? '');
      if (!query) throw new Error('缺少 query 参数');
      const lowerQuery = query.toLowerCase();
      const safe = resolveSafePath(realRoot, args?.path || '.');
      if (isGitInternalRelPath(safe.relPath)) {
        throw new Error(`安全策略拒绝搜索 .git 内部目录：${safe.relPath}`);
      }
      const maxMatches = Math.min(MAX_SEARCH_MATCHES, Math.max(1, Number(args?.maxMatches) || MAX_SEARCH_MATCHES));
      const matches = [];

      const searchFile = (filePath) => {
        if (matches.length >= maxMatches) return;
        const rel = path.relative(realRoot, filePath).replace(/\\/g, '/');
        if (isGitInternalRelPath(rel) || isSensitiveFileRelPath(rel)) return;
        let st;
        try {
          st = fs.statSync(filePath);
        } catch {
          return;
        }
        if (!st.isFile() || st.size > MAX_SEARCH_FILE_BYTES) return;
        let buf;
        try {
          buf = fs.readFileSync(filePath);
        } catch {
          return;
        }
        if (buf.includes(0)) return;
        const lines = buf.toString('utf8').split(/\r?\n/);
        for (let i = 0; i < lines.length; i += 1) {
          if (lines[i].toLowerCase().includes(lowerQuery)) {
            matches.push(`${rel}:${i + 1}: ${lines[i].slice(0, 240)}`);
            if (matches.length >= maxMatches) break;
          }
        }
      };

      const walk = (dir) => {
        if (matches.length >= maxMatches) return;
        let items;
        try {
          items = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const item of items) {
          if (matches.length >= maxMatches) break;
          if (item.isDirectory() && SKIP_DIRS.has(item.name)) continue;
          const full = path.join(dir, item.name);
          if (item.isSymbolicLink()) {
            try {
              const real = fs.realpathSync(full);
              if (!isInsideRealRoot(realRoot, real)) continue;
            } catch {
              continue;
            }
          }
          if (item.isDirectory()) walk(full);
          else if (item.isFile()) searchFile(full);
        }
      };

      const st = fs.statSync(safe.target);
      if (st.isFile()) {
        if (isSensitiveFileRelPath(safe.relPath)) {
          throw new Error(`安全策略拒绝搜索敏感密钥文件：${safe.relPath}`);
        }
        searchFile(safe.target);
      } else if (st.isDirectory()) {
        walk(safe.target);
      }

      if (matches.length === 0) return '未找到匹配项';
      return truncateUtf8(scrubFn(matches.join('\n')), MAX_TOOL_OUTPUT_BYTES);
    },

    git_status_diff(args) {
      let scopedArgs = ['--', '.'];
      if (typeof args?.path === 'string' && args.path.trim()) {
        const safe = resolveSafePath(realRoot, args.path);
        scopedArgs = ['--', safe.relPath];
      }
      const runGit = (gitArgs) => execFileSync('git', [...GIT_SAFE_ARGS, ...gitArgs], {
        cwd: realRoot,
        encoding: 'utf8',
        timeout: 8000,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
        env: buildSanitizedEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      try {
        const inside = runGit(['rev-parse', '--is-inside-work-tree']).trim();
        if (inside !== 'true') return '当前目录不是 Git 仓库';
        const status = runGit(['status', '--short', ...scopedArgs]).trim();
        const diff = runGit(['diff', '--no-ext-diff', '--no-textconv', '--no-color', ...scopedArgs]).trim();
        const combined = [
          `STATUS:\n${status || '(clean)'}`,
          diff ? `DIFF:\n${diff}` : '',
        ].filter(Boolean).join('\n\n');
        return truncateUtf8(scrubFn(combined), MAX_TOOL_OUTPUT_BYTES);
      } catch (err) {
        return `Git 检查失败：${scrubFn(err?.message || String(err)).slice(0, 300)}`;
      }
    },
  };

  if (role !== 'sonic' && role !== 'task') {
    return readOnly;
  }

  const writers = {
    ...readOnly,
    edit_file(args) {
      if (typeof args?.path !== 'string' || !args.path.trim()) {
        throw new Error('edit_file 缺少有效 path 参数');
      }
      const safe = resolveSafePath(realRoot, args.path);
      if (safe.relPath === '.') {
        throw new Error('不允许对工作区根目录执行 edit_file');
      }
      if (isGitInternalRelPath(safe.relPath)) {
        throw new Error(`安全策略拒绝修改 .git 内部文件：${safe.relPath}`);
      }
      const st = fs.statSync(safe.target);
      if (!st.isFile()) {
        throw new Error(`不是文件：${safe.relPath}`);
      }
      if (st.size > MAX_PRE_EDIT_FILE_BYTES) {
        throw new Error(`文件过大（${st.size} 字节，超过 ${MAX_PRE_EDIT_FILE_BYTES} 字节上限）`);
      }
      const target = String(args?.target ?? '');
      const replacement = String(args?.replacement ?? '');
      if (!target) throw new Error('target 不能为空');
      const raw = fs.readFileSync(safe.target, 'utf8');
      const idx = raw.indexOf(target);
      if (idx === -1) {
        throw new Error(`未在 ${safe.relPath} 中找到精确匹配的 target 文本`);
      }
      if (raw.indexOf(target, idx + target.length) !== -1) {
        throw new Error(`${safe.relPath} 中存在多处相同的 target 文本，请提供更多上下文以唯一匹配`);
      }
      const next = raw.slice(0, idx) + replacement + raw.slice(idx + target.length);
      if (Buffer.byteLength(next, 'utf8') > MAX_WRITE_BYTES) {
        throw new Error(`写入结果超过上限 (${MAX_WRITE_BYTES} 字节)`);
      }
      writeFileAtomicSafe(safe.target, next);
      changedFiles.add(safe.relPath);
      return `已成功修改 ${safe.relPath}`;
    },

    write_file(args) {
      if (typeof args?.path !== 'string' || !args.path.trim()) {
        throw new Error('write_file 必须提供非空 path 参数');
      }
      const safe = resolveSafePath(realRoot, args.path);
      if (safe.relPath === '.') {
        throw new Error('不允许对工作区根目录执行 write_file');
      }
      if (isGitInternalRelPath(safe.relPath)) {
        throw new Error(`安全策略拒绝写入 .git 内部文件：${safe.relPath}`);
      }
      try {
        const existingStat = fs.lstatSync(safe.target);
        if (existingStat.isDirectory()) {
          throw new Error(`目标路径是已存在目录，拒绝覆写：${safe.relPath}`);
        }
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err;
      }
      const content = String(args?.content ?? '');
      if (Buffer.byteLength(content, 'utf8') > MAX_WRITE_BYTES) {
        throw new Error(`写入内容超过上限 (${MAX_WRITE_BYTES} 字节)`);
      }
      writeFileAtomicSafe(safe.target, content);
      changedFiles.add(safe.relPath);
      return `已成功写入 ${safe.relPath} (${Buffer.byteLength(content, 'utf8')} 字节)`;
    },
  };

  if (role === 'task') {
    writers.run_command = async (args) => {
      const command = String(args?.command ?? '').trim();
      if (!command) throw new Error('command 不能为空');
      const rawOut = await runCommandAsync(command, realRoot);
      return truncateUtf8(scrubFn(rawOut), MAX_TOOL_OUTPUT_BYTES);
    };
  }

  return writers;
}

function buildRoleSystemPrompt(role) {
  const roleLabel = {
    scout: '只读代码侦察兵 (scout)',
    architect: '只读架构顾问 (architect)',
    sonic: '极速修改员 (sonic)',
    task: '主力执行员 (task)',
  }[role] || role;

  const capNote = role === 'task'
    ? '你可以使用工作区内的读写与命令工具完成任务；改完后请用 run_command 或只读工具验证结果。'
    : role === 'sonic'
      ? '你可以读取与精确修改工作区文件以完成局部机械改动（无命令执行权限）。'
      : '你是严格只读角色，仅可使用只读工具调研工作区并给出基于证据的简洁中文总结。';

  return [
    `你是 Orzic Router 委派的外部代理角色：${roleLabel}。`,
    capNote,
    '所有路径均严格限制在当前工作区内，不要尝试访问工作区外部路径、.git 内部文件或敏感密钥文件。',
    '完成任务后请直接停止调用工具，并用简明准确的简体中文汇报关键发现、修改文件与验证结果。',
  ].join('\n');
}

function totalMessagesChars(messages) {
  let total = 0;
  for (const m of messages) {
    if (!m) continue;
    if (typeof m.content === 'string') total += m.content.length;
    if (typeof m.reasoning_content === 'string') total += m.reasoning_content.length;
    if (Array.isArray(m.tool_calls)) total += JSON.stringify(m.tool_calls).length;
  }
  return total;
}

export async function runExternalRoleAgent({
  role,
  prompt,
  cwd,
  context = '',
  provider,
  model = '',
  reasoningEffort = '',
  maxSteps,
  dataDir = '',
  secretKeys = [],
  totalTimeoutMs = TOTAL_AGENT_TIMEOUT_MS,
} = {}) {
  const cleanRole = String(role || '').trim();
  if (!['scout', 'sonic', 'task', 'architect'].includes(cleanRole)) {
    throw new Error(`runExternalRoleAgent 不支持的角色：${cleanRole}`);
  }
  if (!provider || !provider.baseUrl) {
    throw new Error('未找到有效的外部服务商配置');
  }
  const apiKey = resolveProviderApiKey(provider);
  if (!apiKey && !isLocalBaseUrl(provider.baseUrl)) {
    throw new Error(
      provider.apiKeyEnv
        ? `未配置 ${provider.name} API Key（可设置环境变量 ${provider.apiKeyEnv}）`
        : `未配置 ${provider.name} API Key`,
    );
  }

  const allSecrets = [
    ...(Array.isArray(secretKeys) ? secretKeys : []),
    apiKey,
    provider.apiKey || '',
  ].filter((s) => typeof s === 'string' && s.trim().length >= 4);
  const scrubFn = (text) => scrubSecrets(text, allSecrets);

  const realRoot = assertSafeWorkspaceCwd(cwd, dataDir);
  const selectedModel = String(model || provider.defaultModel || provider.cachedModels?.[0] || '').trim();
  if (!selectedModel) {
    throw new Error(`服务商 ${provider.name} 未指定模型 ID`);
  }

  const defaultLimit = DEFAULT_MAX_STEPS[cleanRole] || 10;
  const stepLimit = maxSteps !== undefined && Number.isFinite(Number(maxSteps))
    ? Math.min(24, Math.max(1, Math.round(Number(maxSteps))))
    : defaultLimit;

  const tools = getToolsForRole(cleanRole);
  const changedFiles = new Set();
  const handlers = createToolHandlers(realRoot, cleanRole, changedFiles, scrubFn);

  const userContent = [
    `工作区根目录：${realRoot}`,
    `任务指令：\n${String(prompt ?? '').trim()}`,
    context ? `附加上下文：\n${String(context).trim()}` : '',
  ].filter(Boolean).join('\n\n');

  const messages = [
    { role: 'system', content: buildRoleSystemPrompt(cleanRole) },
    { role: 'user', content: userContent },
  ];

  const budgetDeadline = Date.now() + Math.max(2000, Number(totalTimeoutMs) || TOTAL_AGENT_TIMEOUT_MS);
  let steps = 0;
  let toolCallsExecuted = 0;
  let toolCallsAttempted = 0;
  let lastModel = selectedModel;
  let lastContent = '';
  let stepLimitReached = false;

  try {
    while (steps < stepLimit) {
      const remainingBudget = budgetDeadline - Date.now();
      if (remainingBudget <= 500 || totalMessagesChars(messages) > MAX_MESSAGES_CHARS) {
        stepLimitReached = true;
        break;
      }
      steps += 1;
      const resp = await callChatCompletionWithTools(provider, {
        apiKey,
        model: selectedModel,
        messages,
        tools,
        reasoningEffort,
        timeoutMs: Math.min(30000, remainingBudget),
        maxTokens: 2048,
      });
      lastModel = resp.model || lastModel;
      lastContent = resp.content || lastContent;
      messages.push(resp.message);

      if (!resp.toolCalls || resp.toolCalls.length === 0) {
        return {
          ok: true,
          role: cleanRole,
          providerId: provider.id,
          providerName: provider.name,
          model: lastModel,
          steps,
          toolCallsExecuted,
          changedFiles: [...changedFiles],
          summary: scrubFn(resp.content || '已完成外部代理执行。'),
          toolFallback: false,
          stepLimitReached: false,
        };
      }

      for (let idx = 0; idx < resp.toolCalls.length; idx += 1) {
        const tc = resp.toolCalls[idx];
        const callId = typeof tc?.id === 'string' && tc.id.trim() ? tc.id.trim() : `call_${steps}_${idx}`;
        const fnName = String(tc?.function?.name || '').trim();

        if (idx >= MAX_TOOL_CALLS_PER_STEP) {
          messages.push({
            role: 'tool',
            tool_call_id: callId,
            content: JSON.stringify({
              ok: false,
              error: `单步 tool_calls 数量超过上限 (${MAX_TOOL_CALLS_PER_STEP})，未执行此调用`,
            }),
          });
          continue;
        }

        if (toolCallsAttempted >= MAX_TOTAL_TOOL_CALLS) {
          stepLimitReached = true;
          messages.push({
            role: 'tool',
            tool_call_id: callId,
            content: JSON.stringify({
              ok: false,
              error: `总工具调用次数已达上限 (${MAX_TOTAL_TOOL_CALLS})，停止执行`,
            }),
          });
          continue;
        }

        toolCallsAttempted += 1;
        const rawArgs = tc?.function?.arguments;
        let parsedArgs = null;
        let argParseError = '';
        if (rawArgs === undefined || rawArgs === null || rawArgs === '') {
          parsedArgs = {};
        } else if (typeof rawArgs === 'string') {
          try {
            const parsed = JSON.parse(rawArgs);
            if (!isPlainObject(parsed)) {
              argParseError = '工具参数必须是 JSON 对象（non-null plain object）';
            } else {
              parsedArgs = parsed;
            }
          } catch {
            argParseError = '工具参数 JSON 解析失败（可能因输出被截断），请重新生成合法 JSON 对象';
          }
        } else if (isPlainObject(rawArgs)) {
          parsedArgs = rawArgs;
        } else {
          argParseError = '工具参数格式无效，必须是对象';
        }

        let toolOut;
        if (argParseError) {
          toolOut = JSON.stringify({ ok: false, error: argParseError });
        } else {
          const handler = Object.prototype.hasOwnProperty.call(handlers, fnName) ? handlers[fnName] : null;
          if (!handler) {
            toolOut = `工具错误：当前角色 ${cleanRole} 无权调用或未知工具 "${fnName}"`;
          } else {
            try {
              toolOut = String((await handler(parsedArgs)) ?? '');
              toolCallsExecuted += 1;
            } catch (toolErr) {
              toolOut = `工具执行失败：${scrubFn(toolErr?.message || String(toolErr))}`;
            }
          }
        }

        messages.push({
          role: 'tool',
          tool_call_id: callId,
          content: truncateUtf8(scrubFn(toolOut), MAX_TOOL_OUTPUT_BYTES),
        });
      }

      if (stepLimitReached) break;
    }

    stepLimitReached = true;
    const rawSummary = lastContent
      ? scrubFn(lastContent)
      : `已达到步数/预算上限（steps=${steps}/${stepLimit}, toolCalls=${toolCallsExecuted}），请检查已执行工具与修改文件。`;
    return {
      ok: true,
      role: cleanRole,
      providerId: provider.id,
      providerName: provider.name,
      model: lastModel,
      steps,
      toolCallsExecuted,
      changedFiles: [...changedFiles],
      summary: `[已达到最大步数/预算上限，任务可能未完全结束]\n${rawSummary}`,
      toolFallback: false,
      stepLimitReached: true,
    };
  } catch (err) {
    if (err?.toolsUnsupported) {
      if (cleanRole === 'scout' || cleanRole === 'architect') {
        try {
          const listing = handlers.list_dir({ path: '.' });
          const fallbackResp = await callChatCompletion({
            provider,
            apiKey,
            model: selectedModel,
            effort: reasoningEffort || 'off',
            timeoutMs: 25000,
            jsonMode: false,
            maxTokens: 1500,
            messages: [
              { role: 'system', content: `${buildRoleSystemPrompt(cleanRole)}\n（注：当前模型不支持 Tool Calling，已降级为单轮纯文本分析。）` },
              { role: 'user', content: `${userContent}\n\n工作区顶层目录参考：\n${truncateUtf8(listing, 6000)}` },
            ],
          });
          return {
            ok: true,
            role: cleanRole,
            providerId: provider.id,
            providerName: provider.name,
            model: fallbackResp.model || lastModel,
            steps,
            toolCallsExecuted,
            changedFiles: [],
            summary: scrubFn(`[已降级纯文本分析：模型不支持 Tool Calling]\n${fallbackResp.content}`),
            toolFallback: true,
            stepLimitReached: false,
          };
        } catch (fallbackErr) {
          throw new Error(sanitizeUpstreamError(fallbackErr?.message || String(fallbackErr), apiKey));
        }
      }

      return {
        ok: false,
        role: cleanRole,
        providerId: provider.id,
        providerName: provider.name,
        model: lastModel,
        steps,
        toolCallsExecuted,
        changedFiles: [],
        summary: `当前外部模型（${provider.name}/${selectedModel}）不支持 Tool Calling（工具调用），无法执行 ${cleanRole} 的文件修改或命令。建议更换支持 Tool Calling 的模型，或在 Orzic Router 面板将该角色切回 Antigravity 原生。`,
        toolFallback: true,
        stepLimitReached: false,
      };
    }

    throw new Error(sanitizeUpstreamError(err?.message || String(err), apiKey));
  }
}
