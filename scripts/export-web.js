// Web 版を GitHub Pages の /ichinichi/ 向けに書き出す（baseUrl は app.config.js を参照）。
//
//   npm run export:web                       必ず書き出す
//   node scripts/export-web.js --if-changed  入力も dist/ も前回の書き出しのままなら省く（npm run e2e が使う）
//
// CI（環境変数 CI があるとき）は --if-changed を付けても必ず書き出す。
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const modules = path.join(root, 'node_modules');
const stampFile = path.join(root, '.expo', 'export-web-stamp.json');
const onCi = Boolean(process.env.CI);

// 入力から外すのは、プロジェクトの直下にあるこれらだけ。ほかは、書き出しに効くか分からないものも全部入力とみなす。
// 入力に数え漏れがあると、古い画面のまま試験に合格してしまう。
const notInput = new Set([
  // 道具が作るもの。node_modules は下で、npm が実際に入れた版の一覧を見る（中を手で直したときは npm run export:web）。
  '.git', '.expo', '.claude', 'node_modules', 'dist', 'web-build', 'ios', 'android',
  'test-results', 'playwright-report', 'expo-env.d.ts', 'debug.log',
  // 書き出したものを試す側。
  'e2e', 'playwright.config.ts',
]);
// Expo・Metro・Babel と、画面を先に描く Node が読む環境変数。
const inputEnv = /EXPO|ICHINICHI|METRO|BABEL|REACT|WORKLETS|BROWSERSLIST|^NODE|^TZ$|^LANG|^LC_/i;

const sha256 = data => createHash('sha256').update(data).digest('hex');

function listFiles(dir, skip = new Set()) {
  return fs.readdirSync(dir).filter(name => !skip.has(name)).sort().flatMap(name => {
    const file = path.join(dir, name);
    return fs.statSync(file).isDirectory() ? listFiles(file) : [file];
  });
}

const hashFiles = files => files.map(file => [path.relative(root, file), sha256(fs.readFileSync(file))]);

const inputHash = () => sha256(JSON.stringify([
  hashFiles(listFiles(root, notInput)),
  fs.realpathSync(modules),
  hashFiles([path.join(modules, '.package-lock.json')]),
  Object.entries(process.env).filter(([name]) => inputEnv.test(name)).sort(),
  process.version,
  // 画面を先に描いて HTML にするので、描いた日も入力になる。
  new Date().toDateString(),
]));
const distHash = () => sha256(JSON.stringify(hashFiles(listFiles(dist))));

// 記録や dist/ が無い、依存が入っていないなどで確かめられないときは null。null は「前回のまま」とみなさない。
function attempt(read) {
  try {
    return read();
  } catch {
    return null;
  }
}

function isUpToDate() {
  const stamp = JSON.parse(fs.readFileSync(stampFile, 'utf8'));
  return stamp.input === inputHash() && stamp.dist === distHash();
}

if (process.argv.includes('--if-changed') && !onCi && attempt(isUpToDate)) {
  console.log('Web の書き出しを省く（入力も dist/ も前回のまま）。必ず書き出すときは npm run export:web');
  process.exit(0);
}

const input = onCi ? null : attempt(inputHash);
const result = spawnSync('npx', ['expo', 'export', '--platform', 'web'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, ICHINICHI_WEB_BASE_URL: '/ichinichi' },
});
// 書き出しの途中で入力が変わったら、dist/ がどちらの中身か分からないので記録しない。
if (input && result.status === 0 && input === attempt(inputHash)) {
  fs.mkdirSync(path.dirname(stampFile), { recursive: true });
  fs.writeFileSync(stampFile, JSON.stringify({ input, dist: distHash() }));
}
process.exit(result.status ?? 1);
