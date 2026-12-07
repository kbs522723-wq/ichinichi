// 実機確認用に、確認用の画面から始まる開発用サーバーを起動する。
// 追加の引数（--tunnel など）はそのまま expo start へ渡す。
const { spawn } = require('node:child_process');

const child = spawn('npx', ['expo', 'start', '--dev-client', '--clear', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, EXPO_PUBLIC_OPEN_PROBE: '1' },
});
child.on('exit', (code) => process.exit(code ?? 0));
