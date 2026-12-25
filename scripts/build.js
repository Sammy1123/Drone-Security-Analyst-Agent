// No bundler: the browser loads the same ES modules the tests run.
import { cpSync, rmSync, mkdirSync } from 'node:fs';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/vendor', { recursive: true });
cpSync('public', 'dist', { recursive: true });
cpSync('src', 'dist/src', { recursive: true });
for (const f of ['sql-wasm.js', 'sql-wasm.wasm']) cpSync(`node_modules/sql.js/dist/${f}`, `dist/vendor/${f}`);
cpSync('eval/results.json', 'dist/results.json');
console.log('Built dist/');
