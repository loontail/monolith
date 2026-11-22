// Copies the page and the pinned xterm.js files into dist/ (no bundler for the spike).
import { cpSync, mkdirSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/vendor', { recursive: true });
cpSync('web', 'dist', { recursive: true });
cpSync('node_modules/@xterm/xterm/lib/xterm.mjs', 'dist/vendor/xterm.mjs');
cpSync('node_modules/@xterm/xterm/css/xterm.css', 'dist/vendor/xterm.css');
cpSync('node_modules/@xterm/addon-webgl/lib/addon-webgl.mjs', 'dist/vendor/addon-webgl.mjs');
console.log('vendored into dist/');
