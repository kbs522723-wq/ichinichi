# 1日の流れ

家族の予定、繰り返しの項目、献立、家事、外出前の持ち物を日付ごとに表示します。
Web 版では架空の予定と献立を使って操作を試せます: https://kbs522723-wq.github.io/ichinichi/

## 技術と選定理由

| 技術 | 選定理由 |
| --- | --- |
| Expo SDK 58、Expo Router、React Native Web | iPhone と Web で画面と日付・時系列のロジックを共有します。Expo Router の静的出力を GitHub Pages に配置できます。 |
| Expo Glass Effect と CSS の `backdrop-filter` | iOS 26 以降ではネイティブの Liquid Glass を使い、Web では半透明面の背後にぼかしをかけます。従来の iOS では半透明の面を使います。 |
| React Native Reanimated | 行の入場、日付切り替え、押下、チェック、シートの開閉、タイマー表示を動かします。OS またはブラウザで動きを減らす設定に従います。 |
| Expo Calendar | iPhone のカレンダーを読み取り、割り当てた人の予定を表示します。予定への書き込みは行いません。 |
| Expo SQLite と `localStorage` | iPhone では SQLite に操作を保存します。Web は同じ保存インターフェースを使い、配信先の HTTP ヘッダーに依存せずブラウザ内に保存します。 |
| Expo Notifications | iPhone ではタイマーの終了を端末のローカル通知で知らせます。Web では残り時間と終了を画面に表示します。 |
| Jest と Playwright | Jest で日付ごとの変更や残り時間を確認し、Playwright の Chromium で静的出力を配信して操作を確認します。 |

## 起動

Node.js 22 を使います。

```bash
npm ci
npx playwright install chromium
```

iPhone の開発ビルドは `npm run start` で接続します。
`/` が日画面、`/probe` が既存のネイティブ確認画面です。
日画面の「カレンダー」から、読み取りを許可したカレンダーを人に割り当てます。

Web を単独で確認するときは、静的ファイルを書き出してからサーバーを起動します。

```bash
npm run export:web
node e2e/serve.cjs
```

ブラウザで `http://127.0.0.1:4173/ichinichi/` を開きます。
`/ichinichi/` の前置きは書き出しのときだけ付けます（`app.config.js`）。iPhone 版に付けると組み立てが止まります。

## 試験と公開

```bash
npm run typecheck
npm test
npm run e2e
npx expo-doctor
```

`npm run e2e` は Web を `dist/` に書き出して、Chromium の試験を実行します。
手元では、書き出しの入力も `dist/` も前回のままなら書き出しを省きます（CI では毎回書き出します）。必ず書き出すときは、先に `npm run export:web` を実行します。
GitHub のリポジトリ設定で Pages の公開元を **GitHub Actions** にすると、`main` への push 時に検査を通過した静的ファイルが `/ichinichi/` に配置されます。
