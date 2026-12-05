// Web 版を GitHub Pages の /ichinichi/ 向けに書き出す（baseUrl は app.config.js を参照）。
const { spawnSync } = require('node:child_process');

const result = spawnSync('npx', ['expo', 'export', '--platform', 'web'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, ICHINICHI_WEB_BASE_URL: '/ichinichi' },
});
process.exit(result.status ?? 1);
