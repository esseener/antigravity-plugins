/**
 * [INPUT]: depends on node:test, node:assert/strict, node:fs, node:os, node:path, and config_store.mjs
 * [OUTPUT]: verifies v3 persistence, per-image dim, uniformDim, XY positions, library dedupe, and iqpi read-only import
 * [POS]: unit test suite in tests/
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createConfigStore,
  detectImageMimeFromMagic,
  isSafeLocalPath,
  MAX_FILE_BYTES,
  MAX_FOLDERS,
} from '../../plugins/agy-iqpi-wallpaper/sidecars/wallpaper_studio/config_store.mjs';

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082',
  'hex'
);

const TINY_WEBP = Buffer.concat([
  Buffer.from('RIFF', 'latin1'),
  Buffer.from([0x1a, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'latin1'),
  Buffer.from('VP8 ', 'latin1'),
  Buffer.from([0x0e, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
]);

test('config_store auto-imports iqpi wallpaper.json read-only and supports per-image dim + XY positions', () => {
  const root = mkdtempSync(join(tmpdir(), 'iqpi-wp-test-'));
  try {
    const wpDir = join(root, 'wallpapers');
    mkdirSync(wpDir, { recursive: true });
    const imgA = join(wpDir, 'a.png');
    const imgB = join(wpDir, 'b.png');
    writeFileSync(imgA, TINY_PNG);
    writeFileSync(imgB, TINY_PNG);

    const iqpiPath = join(root, 'iqpi-wallpaper.json');
    const iqpiOrig = JSON.stringify({
      version: 3,
      mode: 'wallpaper',
      folders: [wpDir],
      directFiles: [imgA],
      selected: imgA,
      dim: 70,
      uniformDim: false,
      dims: {
        [imgA]: { percent: 45, enabled: true },
        [imgB]: { percent: 85, enabled: true },
      },
      glass: { transparency: 80, blur: 15 },
      fit: 'cover',
      rotation: { enabled: true, minutes: 30 },
      accentMode: 'wallpaper',
    }, null, 2);
    writeFileSync(iqpiPath, iqpiOrig, 'utf8');

    const cfgPath = join(root, 'plugin-cfg', 'wallpaper.json');
    const store = createConfigStore({ configPath: cfgPath, iqpiConfigPath: iqpiPath, autoImportIqpi: true });

    const snap1 = store.getSnapshot();
    assert.equal(snap1.importedFromIqpi, true);
    assert.equal(snap1.config.mode, 'wallpaper');
    assert.equal(snap1.library.length, 2); // deduplicated imgA
    assert.equal(snap1.effectiveDim, 45);
    assert.equal(snap1.config.glass.transparency, 80);
    assert.equal(snap1.config.glass.blur, 15);

    // Update XY position for imgA and verify per-image persistence.
    store.updateConfig({ position: { x: 25, y: 80 } });
    assert.deepEqual(store.resolveEffectivePosition(imgA), { x: 25, y: 80 });

    // Step to imgB -> effectiveDim switches to 85, position falls back to current global or stays consistent.
    const stepped = store.stepSelection(1);
    assert.equal(stepped.changed, true);
    assert.equal(stepped.snapshot.effectiveDim, 85);

    // Enable uniformDim -> overrides per-image dim with global dim 70.
    const uniformSnap = store.updateConfig({ uniformDim: true });
    assert.equal(uniformSnap.effectiveDim, 70);

    // Verify iqpi source file was never modified.
    assert.equal(readFileSync(iqpiPath, 'utf8'), iqpiOrig);

    // Reload from disk and verify persistence, while legacy extra fields in source json do not throw.
    const store2 = createConfigStore({ configPath: cfgPath, iqpiConfigPath: iqpiPath, autoImportIqpi: false });
    const reloaded = store2.getSnapshot();
    assert.equal(reloaded.config.uniformDim, true);
    assert.equal(reloaded.config.accentMode, undefined);
    assert.deepEqual(store2.resolveEffectivePosition(imgA), { x: 25, y: 80 });
    assert.ok(store2.readWallpaperBuffer(imgA)?.dataUrl.startsWith('data:image/png;base64,'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('magic-byte sniffing serves mismatched extensions by real MIME and rejects corrupt files', () => {
  const root = mkdtempSync(join(tmpdir(), 'iqpi-wp-magic-'));
  try {
    const wpDir = join(root, 'wallpapers');
    mkdirSync(wpDir, { recursive: true });
    const pngNamedJpg = join(wpDir, 'renamed-png.jpg');
    const webpNamedJpg = join(wpDir, 'renamed-webp.jpg');
    const corruptJpg = join(wpDir, 'corrupt.jpg');

    writeFileSync(pngNamedJpg, TINY_PNG);
    writeFileSync(webpNamedJpg, TINY_WEBP);
    writeFileSync(corruptJpg, Buffer.from('not-an-image-payload-at-all', 'utf8'));

    assert.equal(detectImageMimeFromMagic(TINY_PNG), 'image/png');
    assert.equal(detectImageMimeFromMagic(TINY_WEBP), 'image/webp');
    assert.equal(detectImageMimeFromMagic(Buffer.from('bad')), null);

    const cfgPath = join(root, 'cfg', 'wallpaper.json');
    const store = createConfigStore({ configPath: cfgPath, iqpiConfigPath: '', autoImportIqpi: false });
    store.addFolders([wpDir]);

    const pngBuf = store.readWallpaperBuffer(pngNamedJpg);
    assert.ok(pngBuf);
    assert.equal(pngBuf.mime, 'image/png');
    assert.ok(pngBuf.dataUrl.startsWith('data:image/png;base64,'));

    const webpBuf = store.readWallpaperBuffer(webpNamedJpg);
    assert.ok(webpBuf);
    assert.equal(webpBuf.mime, 'image/webp');
    assert.ok(webpBuf.dataUrl.startsWith('data:image/webp;base64,'));

    assert.equal(store.readWallpaperBuffer(corruptJpg), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('saveUploadedImages sanitizes traversal names, rejects non-images, and switches fresh mode to wallpaper', () => {
  const root = mkdtempSync(join(tmpdir(), 'iqpi-wp-upload-'));
  try {
    const cfgPath = join(root, 'cfg', 'wallpaper.json');
    const store = createConfigStore({ configPath: cfgPath, iqpiConfigPath: '', autoImportIqpi: false });
    assert.equal(store.getSnapshot().config.mode, 'normal');

    const res = store.saveUploadedImages([
      { name: '../../evil.png', dataBase64: TINY_PNG.toString('base64') },
      { name: 'bad.jpg', dataBase64: Buffer.from('corrupt-bytes').toString('base64') },
    ]);

    assert.equal(res.uploadedCount, 1);
    assert.equal(res.skippedCount, 1);
    assert.equal(res.snapshot.config.mode, 'wallpaper');
    assert.equal(res.snapshot.library.length, 1);

    const savedPath = res.uploadedPaths[0];
    assert.ok(savedPath.startsWith(join(root, 'cfg', 'uploads')));
    assert.ok(savedPath.endsWith('.png'));
    assert.equal(res.snapshot.config.selected, savedPath);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('addFolders on fresh store auto-switches mode to wallpaper and selects first image', () => {
  const root = mkdtempSync(join(tmpdir(), 'iqpi-wp-fresh-folder-'));
  try {
    const wpDir = join(root, 'pics');
    mkdirSync(wpDir, { recursive: true });
    const img1 = join(wpDir, '01.png');
    const img2 = join(wpDir, '02.webp');
    writeFileSync(img1, TINY_PNG);
    writeFileSync(img2, TINY_WEBP);

    const cfgPath = join(root, 'cfg', 'wallpaper.json');
    const store = createConfigStore({ configPath: cfgPath, iqpiConfigPath: '', autoImportIqpi: false });
    assert.equal(store.getSnapshot().config.mode, 'normal');
    assert.equal(store.getSnapshot().config.selected, null);

    const snap = store.addFolders([wpDir]);
    assert.equal(snap.addedCount, 1);
    assert.equal(snap.config.mode, 'wallpaper');
    assert.equal(snap.config.selected, img1);
    assert.equal(snap.library.length, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('isSafeLocalPath rejects UNC, device, relative, and null-byte paths in folders, directFiles, and selected', () => {
  const root = mkdtempSync(join(tmpdir(), 'iqpi-wp-safepath-'));
  try {
    const wpDir = join(root, 'pics');
    mkdirSync(wpDir, { recursive: true });
    const img1 = join(wpDir, '01.png');
    writeFileSync(img1, TINY_PNG);

    assert.equal(isSafeLocalPath(wpDir), true);
    assert.equal(isSafeLocalPath('\\\\server\\share\\pics'), false);
    assert.equal(isSafeLocalPath('//server/share/pics'), false);
    assert.equal(isSafeLocalPath('\\\\?\\C:\\pics'), false);
    assert.equal(isSafeLocalPath('\\\\.\\C:\\pics'), false);
    assert.equal(isSafeLocalPath('//?/C:/pics'), false);
    assert.equal(isSafeLocalPath('//./C:/pics'), false);
    assert.equal(isSafeLocalPath('relative/pics'), false);
    assert.equal(isSafeLocalPath(`${wpDir}\0evil`), false);

    const cfgPath = join(root, 'cfg', 'wallpaper.json');
    const store = createConfigStore({ configPath: cfgPath, iqpiConfigPath: '', autoImportIqpi: false });

    const badFolderSnap = store.addFolders([
      '\\\\server\\share\\pics',
      '//server/share/pics',
      '\\\\?\\C:\\pics',
      '\\\\.\\C:\\pics',
      'relative/pics',
      `${wpDir}\0evil`,
    ]);
    assert.equal(badFolderSnap.addedCount, 0);
    assert.deepEqual(badFolderSnap.config.folders, []);

    const badFileSnap = store.addDirectFiles([
      '\\\\server\\share\\a.png',
      'relative/a.png',
      '\\\\?\\C:\\a.png',
    ]);
    assert.deepEqual(badFileSnap.config.directFiles, []);
    assert.equal(badFileSnap.config.selected, null);

    // Valid selection stays intact when patch.selected is unsafe
    store.addDirectFiles([img1]);
    assert.equal(store.getSnapshot().config.selected, img1);
    const patchedUnsafe = store.updateConfig({ selected: '\\\\server\\share\\evil.png' });
    assert.equal(patchedUnsafe.config.selected, img1);
    const patchedRelative = store.updateConfig({ selected: 'relative/evil.png' });
    assert.equal(patchedRelative.config.selected, img1);

    // Duplicate & MAX_FOLDERS cap return accurate addedCount
    const dupRes = store.addFolders([wpDir]);
    assert.equal(dupRes.addedCount, 1);
    assert.equal(store.addFolders([wpDir]).addedCount, 0);

    for (let i = 0; i < MAX_FOLDERS; i += 1) {
      const d = join(root, `extra-${i}`);
      mkdirSync(d, { recursive: true });
      store.addFolders([d]);
    }
    const overflowDir = join(root, 'overflow');
    mkdirSync(overflowDir, { recursive: true });
    const overflowRes = store.addFolders([overflowDir]);
    assert.equal(overflowRes.addedCount, 0);
    assert.equal(overflowRes.config.folders.length, MAX_FOLDERS);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('saveUploadedImages trims data URLs, supports empty/charset MIME prefixes, and rejects oversized or invalid base64 before decode', () => {
  const root = mkdtempSync(join(tmpdir(), 'iqpi-wp-b64-'));
  try {
    const cfgPath = join(root, 'cfg', 'wallpaper.json');
    const store = createConfigStore({ configPath: cfgPath, iqpiConfigPath: '', autoImportIqpi: false });

    const b64 = TINY_PNG.toString('base64');
    const oversizedB64 = 'A'.repeat(Math.ceil(MAX_FILE_BYTES * 4 / 3) + 256);

    const res = store.saveUploadedImages([
      { name: 'empty-mime.png', dataBase64: `  data:;base64,${b64}  ` },
      { name: 'charset-mime.png', dataBase64: `\n data:image/png;charset=utf-8;base64, ${b64} \t` },
      { name: 'oversized.png', dataBase64: oversizedB64 },
      { name: 'invalid-chars.png', dataBase64: 'not@valid!base64===' },
    ]);

    assert.equal(res.uploadedCount, 2);
    assert.equal(res.skippedCount, 2);
    assert.equal(res.snapshot.library.length, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
