/**
 * [INPUT]: depends on node:fs, node:path, node:os, node:crypto
 * [OUTPUT]: exports createConfigStore, constants, and path helpers for wallpaper library and v3 persistence
 * [POS]: config and image library core of wallpaper_studio; ignores legacy decorative keys cleanly and supports optional read-only iqpi import via env
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';

export const CONFIG_VERSION = 3;
export const MAX_FOLDERS = 8;
export const MAX_IMAGES = 2000;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_UPLOAD_FILES = 10;
export const DEFAULT_DIM = 70;
export const DEFAULT_ROTATION_MINUTES = 30;
export const DEFAULT_IQPI_CONFIG_PATH = process.env.IQPI_WALLPAPER_CONFIG || '';
export const DEFAULT_CONFIG_PATH = join(homedir(), '.gemini', 'config', 'agy-iqpi-wallpaper', 'wallpaper.json');

const SUPPORTED_EXT_MIME = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
});

const MIME_DEFAULT_EXT = Object.freeze({
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
});

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normKey(filePath) {
  const resolved = resolve(String(filePath || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Validate that a path is a safe local absolute path (rejects null bytes, relative paths, and Windows UNC/device paths). */
export function isSafeLocalPath(rawPath) {
  if (typeof rawPath !== 'string' || rawPath.includes('\0')) return false;
  const cleaned = rawPath.trim();
  if (!cleaned) return false;
  if (/^(?:\\\\|\/\/)/.test(cleaned) || /^(?:\\\\[?.]\\\\|\/\/[?.]\/)/.test(cleaned)) return false;
  return isAbsolute(cleaned);
}

function writeFileAtomic(destPath, data, encoding) {
  mkdirSync(dirname(destPath), { recursive: true });
  const rand = Math.random().toString(36).slice(2, 6);
  const tmp = `${destPath}.${process.pid}.${Date.now()}.${rand}.tmp`;
  writeFileSync(tmp, data, encoding);
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      renameSync(tmp, destPath);
      return;
    } catch (err) {
      lastErr = err;
      if (!err || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code) || attempt === 4) {
        break;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (attempt + 1));
    }
  }
  try { unlinkSync(tmp); } catch {}
  throw lastErr;
}

function defaultConfig() {
  return {
    version: CONFIG_VERSION,
    mode: 'normal',
    folders: [],
    directFiles: [],
    selected: null,
    dim: DEFAULT_DIM,
    uniformDim: false,
    dims: {},
    glass: { transparency: 50, blur: 50 },
    fit: 'cover',
    position: { x: 50, y: 50 },
    positions: {},
    zoom: 100,
    rotation: { enabled: false, minutes: DEFAULT_ROTATION_MINUTES },
  };
}

function normalizeMode(raw) {
  return raw === 'wallpaper' || raw === 'solid_black' || raw === 'normal' ? raw : 'normal';
}

function normalizeFit(raw) {
  return raw === 'contain' || raw === 'stretch' || raw === 'cover' ? raw : 'cover';
}

function normalizePathList(list, limit) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    if (!isSafeLocalPath(raw)) continue;
    const resolved = resolve(raw.trim());
    const key = normKey(resolved);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(resolved);
    if (out.length >= limit) break;
  }
  return out;
}

function normalizeDimsMap(rawDims) {
  const out = {};
  if (!rawDims || typeof rawDims !== 'object' || Array.isArray(rawDims)) return out;
  for (const [k, v] of Object.entries(rawDims)) {
    if (typeof k !== 'string' || !k.trim() || !v || typeof v !== 'object') continue;
    out[resolve(k.trim())] = {
      percent: clampInt(v.percent, 0, 100, DEFAULT_DIM),
      enabled: v.enabled === true,
    };
  }
  return out;
}

function normalizePositionsMap(rawPositions) {
  const out = {};
  if (!rawPositions || typeof rawPositions !== 'object' || Array.isArray(rawPositions)) return out;
  for (const [k, v] of Object.entries(rawPositions)) {
    if (typeof k !== 'string' || !k.trim() || !v || typeof v !== 'object') continue;
    out[resolve(k.trim())] = {
      x: clampInt(v.x, 0, 100, 50),
      y: clampInt(v.y, 0, 100, 50),
    };
  }
  return out;
}

export function parseConfigObject(raw) {
  const base = defaultConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const g = raw.glass && typeof raw.glass === 'object' ? raw.glass : {};
  const p = raw.position && typeof raw.position === 'object' ? raw.position : {};
  const r = raw.rotation && typeof raw.rotation === 'object' ? raw.rotation : {};
  return {
    version: CONFIG_VERSION,
    mode: normalizeMode(raw.mode),
    folders: normalizePathList(raw.folders, MAX_FOLDERS),
    directFiles: normalizePathList(raw.directFiles, MAX_IMAGES),
    selected: typeof raw.selected === 'string' && isSafeLocalPath(raw.selected) ? resolve(raw.selected.trim()) : null,
    dim: clampInt(raw.dim, 0, 100, DEFAULT_DIM),
    uniformDim: raw.uniformDim === true,
    dims: normalizeDimsMap(raw.dims),
    glass: {
      transparency: clampInt(g.transparency, 0, 100, 50),
      blur: clampInt(g.blur, 0, 100, 50),
    },
    fit: normalizeFit(raw.fit),
    position: {
      x: clampInt(p.x, 0, 100, 50),
      y: clampInt(p.y, 0, 100, 50),
    },
    positions: normalizePositionsMap(raw.positions),
    zoom: clampInt(raw.zoom, 100, 200, 100),
    rotation: {
      enabled: r.enabled === true,
      minutes: clampInt(r.minutes, 1, 1440, DEFAULT_ROTATION_MINUTES),
    },
  };
}

function isSupportedImageFile(filePath) {
  const ext = extname(String(filePath || '')).toLowerCase();
  return Object.hasOwn(SUPPORTED_EXT_MIME, ext);
}

export function detectImageMimeFromMagic(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 3) return null;
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (buf.length >= 6) {
    const gifHdr = buf.toString('latin1', 0, 6);
    if (gifHdr === 'GIF87a' || gifHdr === 'GIF89a') return 'image/gif';
  }
  if (buf.length >= 26 && buf[0] === 0x42 && buf[1] === 0x4d) {
    return 'image/bmp';
  }
  return null;
}

function sanitizeUploadBaseName(rawName) {
  const base = basename(String(rawName || 'wallpaper'));
  const ext = extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  const safe = stem
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return safe || 'wallpaper';
}

function makeItemId(filePath) {
  return createHash('sha256').update(normKey(filePath)).digest('hex').slice(0, 16);
}

/** Create persistent wallpaper config & library store. */
export function createConfigStore({
  configPath = DEFAULT_CONFIG_PATH,
  iqpiConfigPath = DEFAULT_IQPI_CONFIG_PATH,
  autoImportIqpi = true,
} = {}) {
  let config = defaultConfig();
  let libraryItems = [];
  let libraryById = new Map();
  let lastImportedFromIqpi = false;
  const payloadCache = new Map();

  function saveNow() {
    writeFileAtomic(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
  }

  function mergeFromIqpiObject(iqpiRaw) {
    const imported = parseConfigObject(iqpiRaw);
    config = {
      ...config,
      mode: imported.mode,
      folders: imported.folders,
      directFiles: imported.directFiles,
      selected: imported.selected,
      dim: imported.dim,
      uniformDim: imported.uniformDim,
      dims: imported.dims,
      glass: imported.glass,
      fit: imported.fit,
      rotation: imported.rotation,
    };
  }

  function loadInitial() {
    if (existsSync(configPath)) {
      try {
        config = parseConfigObject(JSON.parse(readFileSync(configPath, 'utf8')));
      } catch {
        config = defaultConfig();
      }
      return;
    }
    if (autoImportIqpi && iqpiConfigPath && existsSync(iqpiConfigPath)) {
      try {
        const iqpiRaw = JSON.parse(readFileSync(iqpiConfigPath, 'utf8'));
        mergeFromIqpiObject(iqpiRaw);
        lastImportedFromIqpi = true;
        saveNow();
        return;
      } catch {}
    }
    config = defaultConfig();
  }

  function findDimKey(filePath) {
    if (!filePath) return null;
    const target = normKey(filePath);
    for (const k of Object.keys(config.dims)) {
      if (normKey(k) === target) return k;
    }
    return null;
  }

  function findPositionKey(filePath) {
    if (!filePath) return null;
    const target = normKey(filePath);
    for (const k of Object.keys(config.positions)) {
      if (normKey(k) === target) return k;
    }
    return null;
  }

  function scanLibrary() {
    const seen = new Set();
    const items = [];
    const folderCounts = new Map();

    const addFile = (rawPath, sourceKind) => {
      if (items.length >= MAX_IMAGES) return false;
      const full = resolve(rawPath);
      const key = normKey(full);
      if (seen.has(key) || !isSupportedImageFile(full)) return false;
      let st;
      try {
        st = statSync(full);
      } catch {
        return false;
      }
      if (!st.isFile() || st.size <= 0 || st.size > MAX_FILE_BYTES) return false;
      seen.add(key);
      items.push({
        id: makeItemId(full),
        path: full,
        name: basename(full),
        size: st.size,
        mtimeMs: Math.round(st.mtimeMs),
        sourceKind,
      });
      return true;
    };

    for (const folder of config.folders) {
      let count = 0;
      let entries = [];
      try {
        entries = readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      } catch {
        entries = [];
      }
      for (const ent of entries) {
        if (!ent.isFile()) continue;
        if (addFile(join(folder, ent.name), 'folder')) count += 1;
        if (items.length >= MAX_IMAGES) break;
      }
      folderCounts.set(folder, count);
    }

    for (const file of config.directFiles) {
      addFile(file, 'file');
      if (items.length >= MAX_IMAGES) break;
    }

    // Preserve selected path when source folder is temporarily offline and library is empty.
    if (items.length === 0 && config.selected) {
      addFile(config.selected, 'selected');
    }

    libraryItems = items;
    libraryById = new Map(items.map((item) => [item.id, item]));

    if (items.length > 0 && (!config.selected || !items.some((item) => normKey(item.path) === normKey(config.selected)))) {
      config.selected = items[0].path;
      saveNow();
    }

    return { items, folderCounts };
  }

  function resolveEffectiveDim(filePath = config.selected) {
    if (config.uniformDim) return config.dim;
    const key = findDimKey(filePath);
    if (key && config.dims[key]?.enabled) return config.dims[key].percent;
    return config.dim;
  }

  function resolveSelectedDimMeta(filePath = config.selected) {
    const key = findDimKey(filePath);
    const entry = key ? config.dims[key] : null;
    return {
      enabled: Boolean(entry && entry.enabled),
      percent: entry ? entry.percent : config.dim,
    };
  }

  function resolveEffectivePosition(filePath = config.selected) {
    const key = findPositionKey(filePath);
    if (key && config.positions[key]) return { ...config.positions[key] };
    return { ...config.position };
  }

  function getSnapshot() {
    const selectedItem = config.selected
      ? libraryItems.find((item) => normKey(item.path) === normKey(config.selected)) || null
      : null;
    return {
      config: structuredClone(config),
      selectedId: selectedItem?.id || (config.selected ? makeItemId(config.selected) : null),
      effectiveDim: resolveEffectiveDim(config.selected),
      selectedDim: resolveSelectedDimMeta(config.selected),
      effectivePosition: resolveEffectivePosition(config.selected),
      library: libraryItems.map((item) => {
        const dk = findDimKey(item.path);
        const pk = findPositionKey(item.path);
        const dEntry = dk ? config.dims[dk] : null;
        return {
          ...item,
          dimEnabled: Boolean(dEntry && dEntry.enabled),
          dimPercent: dEntry ? dEntry.percent : config.dim,
          position: pk ? config.positions[pk] : null,
        };
      }),
      importedFromIqpi: lastImportedFromIqpi,
      iqpiAvailable: Boolean(iqpiConfigPath && existsSync(iqpiConfigPath)),
    };
  }

  function updateConfig(patch = {}) {
    if (!patch || typeof patch !== 'object') return getSnapshot();
    const next = { ...config };
    if (patch.mode !== undefined) next.mode = normalizeMode(patch.mode);
    if (patch.fit !== undefined) next.fit = normalizeFit(patch.fit);
    if (patch.dim !== undefined) next.dim = clampInt(patch.dim, 0, 100, next.dim);
    if (patch.uniformDim !== undefined) next.uniformDim = Boolean(patch.uniformDim);
    if (patch.zoom !== undefined) next.zoom = clampInt(patch.zoom, 100, 200, next.zoom);
    if (patch.glass && typeof patch.glass === 'object') {
      next.glass = {
        transparency: patch.glass.transparency !== undefined ? clampInt(patch.glass.transparency, 0, 100, next.glass.transparency) : next.glass.transparency,
        blur: patch.glass.blur !== undefined ? clampInt(patch.glass.blur, 0, 100, next.glass.blur) : next.glass.blur,
      };
    }
    if (patch.rotation && typeof patch.rotation === 'object') {
      next.rotation = {
        enabled: patch.rotation.enabled !== undefined ? Boolean(patch.rotation.enabled) : next.rotation.enabled,
        minutes: patch.rotation.minutes !== undefined ? clampInt(patch.rotation.minutes, 1, 1440, next.rotation.minutes) : next.rotation.minutes,
      };
    }
    if (patch.selectedId !== undefined) {
      const hit = libraryById.get(String(patch.selectedId));
      if (hit) next.selected = hit.path;
    } else if (patch.selected !== undefined) {
      if (patch.selected === null || patch.selected === '') {
        next.selected = null;
      } else if (typeof patch.selected === 'string' && isSafeLocalPath(patch.selected)) {
        next.selected = resolve(patch.selected.trim());
      }
    }
    if (patch.position && typeof patch.position === 'object') {
      const pos = {
        x: clampInt(patch.position.x, 0, 100, next.position.x),
        y: clampInt(patch.position.y, 0, 100, next.position.y),
      };
      next.position = pos;
      if (next.selected && patch.savePositionForSelected !== false) {
        const pk = findPositionKey(next.selected) || resolve(next.selected);
        next.positions = { ...next.positions, [pk]: pos };
      }
    }
    if (patch.selectedDim && typeof patch.selectedDim === 'object' && next.selected) {
      const dk = findDimKey(next.selected) || resolve(next.selected);
      const prev = next.dims[dk] || { percent: next.dim, enabled: false };
      next.dims = {
        ...next.dims,
        [dk]: {
          percent: patch.selectedDim.percent !== undefined ? clampInt(patch.selectedDim.percent, 0, 100, prev.percent) : prev.percent,
          enabled: patch.selectedDim.enabled !== undefined ? Boolean(patch.selectedDim.enabled) : prev.enabled,
        },
      };
    }
    config = next;
    saveNow();
    return getSnapshot();
  }

  function addFolders(folders = []) {
    const prevEmpty = libraryItems.length === 0;
    const prevSelected = config.selected;
    const prevKeys = new Set(config.folders.map(normKey));
    const incoming = normalizePathList(folders, MAX_FOLDERS);
    const merged = normalizePathList([...config.folders, ...incoming], MAX_FOLDERS);
    const addedFolders = merged.filter((f) => !prevKeys.has(normKey(f)));
    const addedCount = addedFolders.length;
    if (addedCount === 0) {
      return { ...getSnapshot(), addedCount: 0 };
    }
    config = { ...config, folders: merged };
    saveNow();
    const { items } = scanLibrary();
    if (items.length > 0) {
      const addedSet = new Set(addedFolders.map(normKey));
      const firstFromNewFolder = items.find((item) =>
        item.sourceKind === 'folder' && addedSet.has(normKey(dirname(item.path)))
      );
      if (firstFromNewFolder && (!prevSelected || prevEmpty)) {
        config = {
          ...config,
          selected: firstFromNewFolder.path,
          mode: config.mode === 'normal' ? 'wallpaper' : config.mode,
        };
        saveNow();
      } else if (firstFromNewFolder && config.mode === 'normal') {
        config = { ...config, mode: 'wallpaper' };
        saveNow();
      }
    }
    return { ...getSnapshot(), addedCount };
  }

  function removeFolder(folderPath) {
    const target = normKey(folderPath);
    config = {
      ...config,
      folders: config.folders.filter((f) => normKey(f) !== target),
    };
    saveNow();
    scanLibrary();
    return getSnapshot();
  }

  function addDirectFiles(files = []) {
    const incoming = normalizePathList(files, MAX_IMAGES).filter(isSupportedImageFile);
    const merged = normalizePathList([...config.directFiles, ...incoming], MAX_IMAGES);
    config = { ...config, directFiles: merged };
    if (incoming.length > 0) {
      config.selected = incoming[0];
      if (config.mode === 'normal') config.mode = 'wallpaper';
    }
    saveNow();
    scanLibrary();
    return getSnapshot();
  }

  function saveUploadedImages(files = []) {
    if (!Array.isArray(files) || files.length === 0) {
      return { snapshot: getSnapshot(), uploadedCount: 0, skippedCount: 0, uploadedPaths: [] };
    }
    const uploadsDir = join(dirname(configPath), 'uploads');
    const uploadsPrefix = resolve(uploadsDir) + sep;
    const batch = files.slice(0, MAX_UPLOAD_FILES);
    let skippedCount = Math.max(0, files.length - batch.length);
    const uploadedPaths = [];
    const maxBase64Len = Math.ceil(MAX_FILE_BYTES * 4 / 3) + 128;

    for (const entry of batch) {
      if (!entry || typeof entry.dataBase64 !== 'string') {
        skippedCount += 1;
        continue;
      }
      const trimmed = entry.dataBase64.trim();
      const rawB64 = trimmed.replace(/^data:[^,]*;base64,/i, '').trim();
      if (
        !rawB64 ||
        rawB64.length > maxBase64Len ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(rawB64) ||
        rawB64.length % 4 === 1
      ) {
        skippedCount += 1;
        continue;
      }
      const buf = Buffer.from(rawB64, 'base64');
      if (buf.length === 0 || buf.length > MAX_FILE_BYTES) {
        skippedCount += 1;
        continue;
      }
      const mime = detectImageMimeFromMagic(buf);
      if (!mime) {
        skippedCount += 1;
        continue;
      }
      const ext = MIME_DEFAULT_EXT[mime];
      const safeBase = sanitizeUploadBaseName(entry.name);
      const hash8 = createHash('sha256').update(buf).digest('hex').slice(0, 8);
      const destPath = resolve(uploadsDir, `${safeBase}-${hash8}${ext}`);
      if (!destPath.startsWith(uploadsPrefix)) {
        skippedCount += 1;
        continue;
      }
      writeFileAtomic(destPath, buf);
      uploadedPaths.push(destPath);
    }

    if (uploadedPaths.length > 0) {
      const merged = normalizePathList([...config.directFiles, ...uploadedPaths], MAX_IMAGES);
      config = {
        ...config,
        directFiles: merged,
        selected: uploadedPaths[0],
        mode: config.mode === 'normal' ? 'wallpaper' : config.mode,
      };
      saveNow();
      scanLibrary();
    }

    return {
      snapshot: getSnapshot(),
      uploadedCount: uploadedPaths.length,
      skippedCount,
      uploadedPaths,
    };
  }

  function removeDirectFile(filePath) {
    const target = normKey(filePath);
    config = {
      ...config,
      directFiles: config.directFiles.filter((f) => normKey(f) !== target),
    };
    saveNow();
    scanLibrary();
    return getSnapshot();
  }

  function stepSelection(delta = 1) {
    if (libraryItems.length === 0) return { changed: false, snapshot: getSnapshot() };
    const idx = config.selected
      ? libraryItems.findIndex((item) => normKey(item.path) === normKey(config.selected))
      : -1;
    const step = delta >= 0 ? 1 : -1;
    const nextIdx = idx < 0
      ? 0
      : (idx + step + libraryItems.length) % libraryItems.length;
    const chosen = libraryItems[nextIdx];
    const changed = !config.selected || normKey(chosen.path) !== normKey(config.selected);
    config = { ...config, selected: chosen.path };
    if (changed) saveNow();
    return { changed, snapshot: getSnapshot() };
  }

  function importFromIqpi(customPath = iqpiConfigPath) {
    if (!customPath || !existsSync(customPath)) {
      return { ok: false, error: '未找到可导入的 iqpi wallpaper.json（可设置 IQPI_WALLPAPER_CONFIG 环境变量）' };
    }
    try {
      const iqpiRaw = JSON.parse(readFileSync(customPath, 'utf8'));
      mergeFromIqpiObject(iqpiRaw);
      lastImportedFromIqpi = true;
      saveNow();
      scanLibrary();
      return { ok: true, snapshot: getSnapshot() };
    } catch {
      return { ok: false, error: '读取 iqpi 配置失败，请确认配置文件格式有效' };
    }
  }

  function getImageRecordById(id) {
    return libraryById.get(String(id || '')) || null;
  }

  function readWallpaperBuffer(filePath = config.selected) {
    if (!filePath) return null;
    const resolved = resolve(filePath);
    if (!isSupportedImageFile(resolved)) return null;
    let st;
    try {
      st = statSync(resolved);
    } catch {
      return null;
    }
    if (!st.isFile() || st.size <= 0 || st.size > MAX_FILE_BYTES) return null;
    const cacheKey = normKey(resolved);
    const key = `${cacheKey}:${st.size}:${Math.round(st.mtimeMs)}`;
    const hit = payloadCache.get(cacheKey);
    if (hit && hit.key === key) return hit;
    try {
      const buf = readFileSync(resolved);
      const mime = detectImageMimeFromMagic(buf);
      if (!mime) return null;
      const entry = {
        key,
        mime,
        buffer: buf,
        dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
        filePath: resolved,
        name: basename(resolved),
      };
      if (payloadCache.size > 4) payloadCache.clear();
      payloadCache.set(cacheKey, entry);
      return entry;
    } catch {
      return null;
    }
  }

  loadInitial();
  scanLibrary();

  return {
    configPath,
    scanLibrary,
    getSnapshot,
    updateConfig,
    addFolders,
    removeFolder,
    addDirectFiles,
    saveUploadedImages,
    removeDirectFile,
    stepSelection,
    importFromIqpi,
    resolveEffectiveDim,
    resolveEffectivePosition,
    getImageRecordById,
    readWallpaperBuffer,
  };
}
