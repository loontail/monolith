// Builds dist/ for the main webview: HTML copied, each entry bundled by esbuild (no
// minification, so the bundle stays readable). view/ is served from disk at run time.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
for (const f of readdirSync('web')) {
  if (f.endsWith('.html') || f.endsWith('.css')) cpSync(`web/${f}`, `dist/${f}`);
}
await build({
  entryPoints: ['web/main.js', 'web/other.js', 'web/cm.js'],
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  target: 'chrome120',
  minify: false,
  sourcemap: false,
  logLevel: 'warning',
});
console.log('built dist/');
