import { expect, test } from '@playwright/test';

const pages = [
  {
    path: 'privacy/', title: 'プライバシーポリシー',
    headings: [
      'アプリが集める情報', 'データの保存先', 'カレンダーを読み取る目的', 'タイマーの通知',
      'iCloudのバックアップ', 'データの消し方', '第三者への提供', 'お問い合わせで受け取る情報',
      '子どもの利用', 'ポリシーの改定', '問い合わせ先', '制定日',
    ],
  },
  {
    path: 'support/', title: 'サポート',
    headings: [
      'よくある質問', '予定が出ないときは？', 'Google カレンダーの予定を表示するには？',
      'タイマーの通知が鳴らないときは？', '「持ち物の確認」が出ないときは？', 'アプリのデータを消すには？', '問い合わせ先',
    ],
  },
];

for (const { path, title, headings } of pages) {
  test(`/ichinichi/${path} はスマートフォン幅で各見出しを表示し、別のオリジンに要求しない`, async ({ page, context, baseURL }) => {
    const url = new URL(path, baseURL);
    const external: string[] = [];
    await context.route(requestUrl => requestUrl.origin !== url.origin, async route => {
      external.push(route.request().url());
      await route.abort();
    });
    await page.setViewportSize({ width: 320, height: 640 });
    const response = await page.goto(url.href);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(url.href);
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
    for (const name of headings) {
      await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    }
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    expect(external).toEqual([]);
  });
}

test('末尾のリンクから同じオリジンのサポートとプライバシーポリシーを往復できる', async ({ page, baseURL }) => {
  await page.goto('privacy/');
  for (const { path, title } of [pages[1], pages[0]]) {
    const link = page.getByRole('link', { name: title, exact: true });
    await expect(link).toHaveAttribute('href', '../' + path);
    await link.click();
    await expect(page).toHaveURL(new URL(path, baseURL).href);
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
  }
});
