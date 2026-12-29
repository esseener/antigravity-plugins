import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..', '..', 'plugins', 'orzic-router', 'scripts', 'ui');
const CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; img-src data:;";

async function buildSingleHtml({ entryTs, cssFile, outFile, title, bodyClass = '', initialMarkup }) {
  const result = await esbuild.build({
    entryPoints: [path.join(__dirname, 'src', entryTs)],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    minify: true,
    write: false,
  });

  const js = result.outputFiles[0].text;
  const css = fs.readFileSync(path.join(__dirname, 'src', cssFile), 'utf8');
  const bodyAttr = bodyClass ? ` class="${bodyClass}"` : '';

  const html = `<!doctype html>
<html lang="zh-CN" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light dark" />
  <meta http-equiv="Content-Security-Policy" content="${CSP}" />
  <title>${title}</title>
  <style>${css}</style>
</head>
<body${bodyAttr}>
  ${initialMarkup}
  <script>${js}</script>
</body>
</html>
`;

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, html, 'utf8');
  console.log(`Built ${outFile} (${Buffer.byteLength(html, 'utf8')} bytes)`);
}

await buildSingleHtml({
  entryTs: 'app.ts',
  cssFile: 'styles.css',
  outFile: path.join(OUT_DIR, 'settings.html'),
  title: 'Orzic Router 配置',
  initialMarkup: '<div id="app" class="app"><div class="empty">正在连接 Orzic Router…</div></div>',
});

await buildSingleHtml({
  entryTs: 'hud.ts',
  cssFile: 'hud.css',
  outFile: path.join(OUT_DIR, 'hud.html'),
  title: 'Orzic · 实时编排舱',
  bodyClass: 'hud-body',
  initialMarkup: '<div id="hud-root" class="hud-root"><div class="hud-boot">正在同步编排舱…</div></div>',
});
