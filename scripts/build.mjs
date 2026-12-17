import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
rmSync('docs', { recursive: true, force: true }); mkdirSync('docs');
await build({ entryPoints: ['src/app.js'], outdir: 'docs', bundle: true, splitting: true, format: 'esm', target: 'es2022', minify: true, loader: { '.json': 'json' } });
for (const f of ['app.css', 'icon.svg']) copyFileSync(`src/${f}`, `docs/${f}`);
// GitHub Pages caches for 10 minutes. The hash keeps new HTML from running with an old script.
const hash = (f) => createHash('sha256').update(readFileSync(`docs/${f}`)).digest('hex').slice(0, 8);
writeFileSync('docs/index.html', readFileSync('src/index.html', 'utf8').replace(/"(app\.(?:js|css))"/g, (_, f) => `"${f}?v=${hash(f)}"`));
const fonts = 'node_modules/@fontsource/atkinson-hyperlegible-';
for (const w of [400, 700]) copyFileSync(`${fonts}next/files/atkinson-hyperlegible-next-latin-${w}-normal.woff2`, `docs/next-${w}.woff2`);
copyFileSync(`${fonts}mono/files/atkinson-hyperlegible-mono-latin-400-normal.woff2`, 'docs/mono-400.woff2');
writeFileSync('docs/.nojekyll', '');
