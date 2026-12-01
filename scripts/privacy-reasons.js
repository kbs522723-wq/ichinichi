// node_modules にある PrivacyInfo.xcprivacy を全部読み、
// 「理由が要る API」の区分と理由コードをまとめて表示する。
// 部品を足した・上げたときに再実行し、app.json の ios.privacyManifests と見比べる。
const fs = require('fs');
const path = require('path');

function walk(dir, out, depth) {
  if (depth > 8) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === '.bin' || e.name === 'android' || e.name === '__tests__') continue;
      walk(p, out, depth + 1);
    } else if (e.name === 'PrivacyInfo.xcprivacy') out.push(p);
  }
}

const files = [];
walk(path.join(__dirname, '..', 'node_modules'), files, 0);
const merged = {};
const other = [];
for (const f of files) {
  const xml = fs.readFileSync(f, 'utf8');
  const re = /<key>NSPrivacyAccessedAPIType<\/key>\s*<string>([^<]+)<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>([\s\S]*?)<\/array>/g;
  const re2 = /<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>([\s\S]*?)<\/array>\s*<key>NSPrivacyAccessedAPIType<\/key>\s*<string>([^<]+)<\/string>/g;
  let m;
  const add = (type, arr) => {
    merged[type] = merged[type] || new Set();
    for (const r of arr.matchAll(/<string>([^<]+)<\/string>/g)) merged[type].add(r[1]);
  };
  while ((m = re.exec(xml))) add(m[1], m[2]);
  while ((m = re2.exec(xml))) add(m[2], m[1]);
  const tracking = /<key>NSPrivacyTracking<\/key>\s*<true\/>/.test(xml);
  const collected = /<key>NSPrivacyCollectedDataTypes<\/key>\s*<array>\s*<dict>/.test(xml);
  if (tracking || collected) other.push({ file: f, tracking, collected });
}
const result = Object.keys(merged).sort().map((k) => ({
  NSPrivacyAccessedAPIType: k,
  NSPrivacyAccessedAPITypeReasons: [...merged[k]].sort(),
}));
console.log(JSON.stringify({ files: files.length, tracksOrCollects: other, NSPrivacyAccessedAPITypes: result }, null, 2));
