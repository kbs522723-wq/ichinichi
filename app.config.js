// Web 版は GitHub Pages の /ichinichi/ に置くので、Web の書き出しのときだけ baseUrl を付ける。
// iPhone 版に付けると画像などの置き場所が ichinichi.app/ichinichi/assets になり、
// アプリ本体の実行ファイル ichinichi.app/ichinichi とぶつかって組み立てが止まる（2026-12-06 の CI）。
// Web の書き出しは scripts/export-web.js から行う。
module.exports = ({ config }) => {
  const baseUrl = process.env.ICHINICHI_WEB_BASE_URL;
  if (!baseUrl) return config;
  return { ...config, experiments: { ...config.experiments, baseUrl } };
};
