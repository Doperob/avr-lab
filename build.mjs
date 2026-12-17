// Bundles the web UI with esbuild into web/dist
import { build } from 'esbuild';
import fs from 'node:fs';
fs.mkdirSync('web/dist', { recursive: true });
await build({ entryPoints: ['web/src/main.js'], bundle: true, outfile: 'web/dist/app.js', format: 'esm', minify: false, sourcemap: true, target: 'es2022', logLevel: 'info', loader: { '.json': 'json' }, external: [] });
fs.copyFileSync('web/index.html', 'web/dist/index.html');
fs.copyFileSync('web/style.css', 'web/dist/style.css');
if (!fs.existsSync('web/dist/app.css')) fs.writeFileSync('web/dist/app.css', '');   // esbuild emits app.css (xterm styles) next to app.js
