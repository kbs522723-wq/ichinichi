import { expect, test, type Locator, type Page } from '@playwright/test';
import { demoData } from '../src/day/sample';

const clock = new Date('2026-12-04T08:00:00+09:00');
const date = (page: Page, day: number) => page.getByTestId(`date-2026-12-0${day}`);
const timeline = (page: Page) => page.getByTestId('timeline');
const routine = (page: Page) => page.getByTestId('row-routine/curtains');
const timer = (page: Page) => page.getByTestId('row-routine/getting-ready');
const bag = (page: Page) => page.getByTestId('row-bag');

async function prepareReturningUser(page: Page) {
  const data = demoData('2026-12-04');
  data.settings.onboardingComplete = true;
  await page.addInitScript(saved => {
    if (localStorage.getItem('ichinichi/v1') === null) localStorage.setItem('ichinichi/v1', saved);
  }, JSON.stringify(data));
}

async function open(page: Page) {
  await prepareReturningUser(page);
  await page.clock.setFixedTime(clock);
  await page.goto('./', { waitUntil: 'domcontentloaded' });
}

async function ready(page: Page) {
  await expect(page.getByTestId('day-screen')).toBeVisible();
}

async function selectTomorrow(page: Page) {
  await date(page, 5).click();
  await expect(page.getByTestId('selected-day')).toHaveText('12月5日（土）');
  await expect(timeline(page).getByText('パン屋で受け取る')).toBeVisible();
  await expect(timeline(page).getByText('図書館で本を返す')).toHaveCount(0);
}

async function completeRoutine(page: Page) {
  const check = routine(page).getByRole('checkbox', { name: 'カーテンを開けるの完了' });
  await check.click();
  await expect(check).toBeChecked();
  await expect(routine(page).getByTestId('row-title')).toHaveCSS('text-decoration-line', 'line-through');
}

async function editRoutine(page: Page) {
  await routine(page).getByRole('button', { name: 'カーテンを開けるを編集' }).click();
  await page.getByRole('textbox', { name: '題名' }).fill('ブラインドを上げる');
  await page.getByRole('button', { name: '目安', exact: true }).click();
  await page.getByRole('textbox', { name: '時刻（HH:MM）' }).fill('06:40');
  await page.getByRole('textbox', { name: 'メモ' }).fill('窓も開ける');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(routine(page).getByText('ブラインドを上げる')).toBeVisible();
  await expect(routine(page).getByRole('button', { name: 'ブラインドを上げるを編集' })).toBeFocused();
  await expect(routine(page).getByText('窓も開ける')).toBeVisible();
  await expect(routine(page).getByText('06:40')).toBeVisible();
  await expect(routine(page).getByText('ごろ')).toBeVisible();
  await expect(routine(page).getByText('日だけ変更')).toBeVisible();
  await selectTomorrow(page);
  await expect(routine(page).getByText('カーテンを開ける')).toBeVisible();
  await expect(routine(page).getByText('日だけ変更')).toHaveCount(0);
  await date(page, 4).click();
  await expect(routine(page).getByText('ブラインドを上げる')).toBeVisible();
}

async function startCountdown(page: Page) {
  await timer(page).getByRole('button', { name: '出かける支度のタイマー、10分', exact: true }).click();
  await expect(timer(page).getByTestId('timer-readout')).toHaveText('10:00');
  await timer(page).getByRole('button', { name: '出かける支度のタイマーをスタート', exact: true }).click();
  await expect(timer(page).getByRole('button', { name: '出かける支度のタイマーを一時停止', exact: true })).toBeVisible();
  await page.clock.setFixedTime(new Date(clock.getTime() + 30_000));
  await expect(timer(page).getByTestId('timer-readout')).toHaveText('09:30');
}

async function checkBag(page: Page) {
  await expect(bag(page).getByTestId('bag-count')).toHaveText('0/5');
  await bag(page).getByRole('checkbox', { name: '鍵', exact: true }).click();
  await expect(bag(page).getByRole('checkbox', { name: '鍵', exact: true })).toBeChecked();
  await expect(bag(page).getByTestId('bag-count')).toHaveText('1/5');
}

async function openBagSettings(page: Page) {
  await page.getByRole('button', { name: '設定', exact: true }).click();
  const panel = page.getByTestId('sheet-panel');
  await panel.getByRole('button', { name: '持ち物', exact: true }).click();
  await expect(panel.getByRole('heading', { name: '持ち物の確認を何分前に出すか' })).toBeVisible();
  return panel;
}

async function openClearSettings(page: Page) {
  await page.getByRole('button', { name: '設定', exact: true }).click();
  const panel = page.getByTestId('sheet-panel');
  await panel.getByRole('button', { name: 'データの消去', exact: true }).click();
  await expect(panel.getByRole('heading', { name: 'データの消去' })).toBeVisible();
  return panel;
}

async function openRecipe(page: Page) {
  await page.getByRole('button', { name: '夕食のレシピを見る', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'レシピ', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '材料', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '作り方', exact: true })).toBeVisible();
}

async function closeRecipe(page: Page) {
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'レシピ', exact: true })).toHaveCount(0);
}

async function openDeleteConfirmation(panel: Locator, name: string, cancelName: string) {
  const remove = panel.getByRole('button', { name, exact: true });
  await remove.scrollIntoViewIfNeeded();
  const before = (await remove.boundingBox())!;
  await remove.click();
  await expect(panel.getByRole('button', { name: cancelName, exact: true })).toBeFocused();
  const after = (await remove.boundingBox())!;
  expect(after.x >= before.x + before.width || before.x >= after.x + after.width ||
    after.y >= before.y + before.height || before.y >= after.y + after.height).toBe(true);
  return remove;
}

test('a. スケルトンが表示されてから本画面に切り替わる', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('day-skeleton')).toBeVisible();
  await expect(page.getByTestId('day-screen')).toHaveCount(0);
  await ready(page);
  await expect(page.getByTestId('day-skeleton')).toHaveCount(0);
});

test('b. 日付の切り替えで時系列と予定カードが変わる', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('person-card')).toHaveCount(2);
  await selectTomorrow(page);
  await expect(page.getByTestId('person-card')).toHaveCount(1);
});

test('日付を続けて選んでも予定カード・時系列・帯の点が同じ日の予定を示す', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await ready(page);
  const cards = page.getByTestId('person-card');
  const eventTitles = timeline(page).getByTestId(/^row-event\//).getByTestId('row-title');
  // 日付の数字のすぐ後にある点は、項目の無い日に opacity が 0 になる。
  const dot = (day: number) => date(page, day).getByText(String(day), { exact: true }).locator('xpath=following-sibling::*[1]');

  await date(page, 7).click();
  await date(page, 6).click();
  await date(page, 7).click();
  await expect(page.getByTestId('selected-day')).toHaveText('12月7日（月）');
  await expect(cards).toHaveCount(1);
  await expect(cards.getByText('駅で待ち合わせ', { exact: true })).toBeVisible();
  await expect(cards.getByText('1件', { exact: true })).toBeVisible();
  await expect(eventTitles).toHaveText(['駅で待ち合わせ']);
  await expect(dot(7)).toHaveCSS('opacity', '1');
  await expect(dot(6)).toHaveCSS('opacity', '0');

  await date(page, 6).click();
  await expect(page.getByTestId('selected-day')).toHaveText('12月6日（日）');
  await expect(cards).toHaveCount(0);
  await expect(eventTitles).toHaveCount(0);
  await expect(dot(6)).toHaveCSS('opacity', '0');
  await expect(dot(7)).toHaveCSS('opacity', '1');
});

test('c. 完了の取り消し線とチェックの塗りが再読み込み後も残る', async ({ page }) => {
  await open(page);
  await completeRoutine(page);
  await page.reload();
  const check = routine(page).getByRole('checkbox', { name: 'カーテンを開けるの完了' });
  await expect(check).toBeChecked();
  await expect(routine(page).getByTestId('row-title')).toHaveCSS('text-decoration-line', 'line-through');
  await expect(check.getByTestId('check-fill')).toHaveCSS('background-color', 'rgb(36, 86, 65)');
  await check.click();
  await expect(check).not.toBeChecked();
  await expect(check.getByTestId('check-fill')).toHaveCount(0);
});

test('d. 繰り返しの編集がその日だけに反映される', async ({ page }) => {
  await open(page);
  await editRoutine(page);
  await page.reload();
  await expect(routine(page).getByText('ブラインドを上げる')).toBeVisible();
});

test('e. 10分を選んで開始するとタイマーが減る', async ({ page }) => {
  await open(page);
  await startCountdown(page);
  await timer(page).getByRole('button', { name: '出かける支度のタイマーを一時停止', exact: true }).click();
  await expect(timer(page).getByRole('button', { name: '出かける支度のタイマーを再開', exact: true })).toBeVisible();
  await page.clock.setFixedTime(new Date(clock.getTime() + 90_000));
  await expect(timer(page).getByTestId('timer-readout')).toHaveText('09:30');
  await timer(page).getByRole('button', { name: '出かける支度のタイマーを再開', exact: true }).click();
  await expect(timer(page).getByRole('button', { name: '出かける支度のタイマーを一時停止', exact: true })).toBeVisible();
});

async function addTimerRow(page: Page) {
  await page.getByRole('button', { name: '項目を足す', exact: true }).click();
  const sheet = page.getByTestId('sheet-panel');
  await sheet.getByRole('textbox', { name: '題名' }).fill('読書');
  await sheet.getByRole('button', { name: '15分', exact: true }).click();
  await sheet.getByRole('button', { name: '保存', exact: true }).click();
  const row = timeline(page).getByTestId(/^row-day-item\//).filter({ hasText: '読書' });
  await expect(row.getByTestId('timer-readout')).toHaveText('15:00');
  return row;
}

test('一時停止中に別の行でスタートし、断ると保存が変わらず、了承すると新しい行が動く', async ({ page }) => {
  await open(page);
  const other = await addTimerRow(page);
  const first = timer(page);
  const length = first.getByRole('button', { name: '出かける支度のタイマー、20分', exact: true });
  await startCountdown(page);
  await expect(length).toBeDisabled();
  await first.getByRole('button', { name: '出かける支度のタイマーを一時停止', exact: true }).click();
  await expect(first.getByRole('button', { name: '出かける支度のタイマーを再開', exact: true })).toBeVisible();
  await expect(length).toBeDisabled();

  const saved = () => page.evaluate(() => localStorage.getItem('ichinichi/v1'));
  const before = await saved();
  expect(before).not.toBeNull();
  await other.getByRole('button', { name: '読書のタイマー、20分', exact: true }).click();
  const start = other.getByRole('button', { name: '読書のタイマーをスタート', exact: true });
  const sheet = page.getByTestId('sheet-panel');
  await start.click();
  await sheet.getByRole('button', { name: '閉じる' }).click();
  await expect(start).toBeFocused();
  await expect(first.getByTestId('timer-readout')).toHaveText('09:30');
  await expect(first.getByRole('button', { name: '出かける支度のタイマーを再開', exact: true })).toBeVisible();
  await expect(other.getByTestId('timer-readout')).toHaveText('20:00');
  expect(await saved()).toBe(before);

  await start.click();
  await sheet.getByRole('button', { name: '切り替えてスタート' }).click();
  await expect(other.getByRole('button', { name: '読書のタイマーを一時停止', exact: true })).toBeVisible();
  await expect(first.getByRole('button', { name: '出かける支度のタイマーをスタート', exact: true })).toBeVisible();
  await page.clock.setFixedTime(new Date(clock.getTime() + 31_000));
  await expect(other.getByTestId('timer-readout')).toHaveText('19:59');
});

test('終了の知らせは別の日や別の行の選択でも残り、対象の行で選んだ長さは再読み込み後も残る', async ({ page }) => {
  await open(page);
  const other = await addTimerRow(page);
  const row = timer(page);
  const notice = page.getByRole('alert').filter({ hasText: '出かける支度のタイマーが終了しました' });
  await startCountdown(page);
  await page.clock.setFixedTime(new Date(clock.getTime() + 600_000));
  await expect(row.getByText('終了', { exact: true })).toBeVisible();
  await expect(notice).toBeVisible();
  await other.getByRole('button', { name: '読書のタイマー、30分', exact: true }).click();
  await other.getByRole('button', { name: '読書のタイマー、ストップウォッチ', exact: true }).click();
  await expect(notice).toBeVisible();
  await date(page, 5).click();
  await expect(page.getByTestId('selected-day')).toHaveText('12月5日（土）');
  await expect(notice).toBeVisible();
  await date(page, 4).click();
  await expect(row.getByText('終了', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: '出かける支度のタイマー、20分', exact: true }).click();
  await expect(notice).toHaveCount(0);
  await expect(row.getByText('終了', { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(row.getByRole('button', { name: '出かける支度のタイマー、20分', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(row.getByTestId('timer-readout')).toHaveText('20:00');
  await expect(row.getByRole('button', { name: '出かける支度のタイマーをスタート', exact: true })).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test('対象行の種類は動作中に切り替えると保存し、待機中はスタートまで画面だけで切り替える', async ({ page }) => {
  await open(page);
  await startCountdown(page);
  const row = timer(page);
  const stopwatch = row.getByRole('button', { name: '出かける支度のタイマー、ストップウォッチ', exact: true });
  const countdown = row.getByRole('button', { name: '出かける支度のタイマー、カウントダウン', exact: true });
  await stopwatch.click();
  await expect(row.getByRole('button', { name: '出かける支度のタイマーをスタート', exact: true })).toBeVisible();
  await page.reload();
  await expect(stopwatch).toHaveAttribute('aria-pressed', 'true');
  await expect(row.getByTestId('timer-readout')).toHaveText('00:00');
  await countdown.click();
  await expect(row.getByTestId('timer-readout')).toHaveText('10:00');
  await row.getByRole('button', { name: '出かける支度のタイマー、30分', exact: true }).click();
  await expect(row.getByTestId('timer-readout')).toHaveText('30:00');
  await page.reload();
  await expect(stopwatch).toHaveAttribute('aria-pressed', 'true');
  await countdown.click();
  await expect(row.getByRole('button', { name: '出かける支度のタイマー、30分', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await row.getByRole('button', { name: '出かける支度のタイマーをスタート', exact: true }).click();
  await expect(row.getByRole('button', { name: '出かける支度のタイマーを一時停止', exact: true })).toBeVisible();
  await page.reload();
  await expect(countdown).toHaveAttribute('aria-pressed', 'true');
  await expect(row.getByRole('button', { name: '出かける支度のタイマーを一時停止', exact: true })).toBeVisible();
  await page.clock.setFixedTime(new Date(clock.getTime() + 30_000 + 15 * 60_000));
  await expect(row.getByTestId('timer-readout')).toHaveText('15:00');
  await row.getByRole('button', { name: '出かける支度のタイマーをやり直し', exact: true }).click();
  await expect(row.getByTestId('timer-readout')).toHaveText('30:00');
  await expect(row.getByRole('button', { name: '出かける支度のタイマーをスタート', exact: true })).toBeVisible();
});

test('残り表示は1秒ごとに保存した終了時刻から計算する', async ({ page }) => {
  await prepareReturningUser(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: clock });
  // 読み込み中のタイマーと pauseAt が競合しないよう、空のページで時計を止める。
  await page.clock.pauseAt(new Date(clock.getTime() + 60_000));
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  await expect.poll(async () => {
    await page.clock.fastForward(1000);
    return page.getByTestId('day-screen').isVisible();
  }).toBe(true);

  const row = timer(page);
  const readout = row.getByTestId('timer-readout');
  await row.getByRole('button', { name: '出かける支度のタイマー、10分', exact: true }).click();
  const start = await page.evaluate(() => Date.now());
  await row.getByRole('button', { name: '出かける支度のタイマーをスタート', exact: true }).click();
  await expect(row.getByRole('button', { name: '出かける支度のタイマーを一時停止', exact: true })).toBeVisible();
  await expect(readout).toHaveText('10:00');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ichinichi/v1')!)?.timer?.endsAt))
    .toBe(start + 10 * 60_000);

  // 実時刻だけを2分進め、次の表示更新がいつ起きるかを確かめる。
  await page.clock.setSystemTime(new Date(start + 120_000));
  await page.clock.runFor(999);
  expect(await readout.textContent()).toBe('10:00');
  await page.clock.runFor(1);
  await expect(readout).toHaveText('07:59');
  await page.clock.runFor(1000);
  await expect(readout).toHaveText('07:58');
});

test('f. 持ち物を1つチェックすると0/5から1/5になる', async ({ page }) => {
  await open(page);
  await checkBag(page);
  const key = bag(page).getByRole('checkbox', { name: '鍵', exact: true });
  await expect(key.getByText('鍵')).toHaveCSS('text-decoration-line', 'line-through');
  await expect(key.getByTestId('check-fill')).toHaveCSS('background-color', 'rgb(36, 86, 65)');
});

test('設定で足した品物を上へ動かすと、時系列にも同じ順で並ぶ', async ({ page }) => {
  await open(page);
  const panel = await openBagSettings(page);
  const rows = panel.getByTestId('bag-settings-item');
  const add = panel.getByRole('button', { name: '足す', exact: true });
  const name = panel.getByRole('textbox', { name: '品物の名前' });
  await expect(add).toBeDisabled();
  await name.fill('　 ');
  await expect(add).toBeDisabled();
  await name.fill(' 財布 ');
  await add.click();
  await expect(rows.last().getByText('財布', { exact: true })).toBeVisible();
  await expect(name).toHaveValue('');
  await expect(panel.getByRole('button', { name: '鍵を上へ', exact: true })).toBeDisabled();
  await expect(panel.getByRole('button', { name: '財布を下へ', exact: true })).toBeDisabled();
  await expect(panel.getByRole('button', { name: '財布を上へ', exact: true })).toHaveText('上へ');
  await panel.getByRole('button', { name: '財布を上へ', exact: true }).click();
  await expect(rows.nth(4).getByText('財布', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: '閉じる' }).click();
  await page.reload();
  await expect(bag(page).getByRole('checkbox')).toHaveText(['鍵', '定期券', '折りたたみ傘', 'ハンカチ', '財布', 'イヤホン']);
});

test('何分前を20分に変えると、未操作の日は9時30分の予定の前に9時10分で出る', async ({ page }) => {
  await open(page);
  await expect(bag(page).getByText('09:20', { exact: true })).toBeVisible();
  const panel = await openBagSettings(page);
  await expect(panel.getByRole('button', { name: /^\d+分$/ })).toHaveText([
    '0分', '5分', '10分', '15分', '20分', '30分', '45分', '60分',
  ]);
  await panel.getByRole('button', { name: '20分', exact: true }).click();
  await panel.getByRole('button', { name: '閉じる' }).click();
  await expect(bag(page).getByText('09:10', { exact: true })).toBeVisible();
  await expect(bag(page).getByText('09:30の予定の前に')).toBeVisible();
});

test('1つチェックした日は、設定でその品物を消しても1/5と元の時刻が残る', async ({ page }) => {
  await open(page);
  await checkBag(page);
  const panel = await openBagSettings(page);
  const key = panel.getByTestId('bag-settings-item').filter({ hasText: '鍵' });
  await panel.getByRole('button', { name: '鍵を消す', exact: true }).click();
  await expect(panel.getByText('鍵を消しますか？')).toBeVisible();
  await panel.getByRole('button', { name: '鍵を消す', exact: true }).click();
  await expect(key).toHaveCount(0);
  await panel.getByRole('button', { name: '30分', exact: true }).click();
  await panel.getByRole('button', { name: '閉じる' }).click();
  await page.reload();
  await expect(bag(page).getByTestId('bag-count')).toHaveText('1/5');
  await expect(bag(page).getByRole('checkbox', { name: '鍵', exact: true })).toBeChecked();
  await expect(bag(page).getByText('09:20', { exact: true })).toBeVisible();
  await selectTomorrow(page);
  await expect(bag(page).getByTestId('bag-count')).toHaveText('0/4');
  await expect(bag(page).getByText('10:30', { exact: true })).toBeVisible();
});

test('g. レシピのシートを閉じると開いた食事のボタンに焦点が戻る', async ({ page }) => {
  await open(page);
  await openRecipe(page);
  await closeRecipe(page);
  await expect(page.getByRole('button', { name: '夕食のレシピを見る', exact: true })).toBeFocused();
});

test('使わない朝食の枠は、登録済みの日だけ残る', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '設定', exact: true }).click();
  const panel = page.getByTestId('sheet-panel');
  await panel.getByRole('button', { name: '食事の枠' }).click();
  await panel.getByRole('button', { name: /^朝食の枠/ }).click();
  await panel.getByRole('button', { name: '使わない' }).click();
  await panel.getByRole('button', { name: '目安' }).click();
  await panel.getByRole('textbox', { name: '時刻（HH:MM）' }).fill('08:10');
  await panel.getByRole('button', { name: '保存' }).click();
  await expect(panel.getByRole('button', { name: /^朝食の枠、使わない.*08:10ごろ/ })).toBeVisible();
  await panel.getByRole('button', { name: '閉じる' }).click();
  const breakfast = page.getByTestId('row-meal/朝食');
  await expect(breakfast.getByText('りんごのオートミール')).toBeVisible();
  await date(page, 6).click();
  await expect(breakfast).toHaveCount(0);
  await page.reload();
  await expect(breakfast.getByText('りんごのオートミール')).toBeVisible();
  await expect(breakfast.getByText('07:30')).toBeVisible();
  await date(page, 6).click();
  await expect(breakfast).toHaveCount(0);
  await page.getByRole('button', { name: '設定', exact: true }).click();
  await panel.getByRole('button', { name: '食事の枠' }).click();
  await panel.getByRole('button', { name: /^朝食の枠/ }).click();
  await panel.getByRole('button', { name: '使う', exact: true }).click();
  await panel.getByRole('button', { name: '保存' }).click();
  await expect(panel.getByRole('button', { name: /^朝食の枠、使う.*08:10ごろ/ })).toBeVisible();
  await panel.getByRole('button', { name: '閉じる' }).click();
  await expect(breakfast.getByText('08:10')).toBeVisible();
  await expect(breakfast.getByText('ごろ')).toBeVisible();
});

test('空の夕食に調理時間なしのレシピを登録し、材料と作り方を読んで元の位置に戻る', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWithoutItems(page);
  await date(page, 6).click();
  const dinner = page.getByTestId('row-meal/夕食');
  await dinner.getByRole('button', { name: '夕食を編集' }).click();
  const panel = page.getByTestId('sheet-panel');
  const save = panel.getByRole('button', { name: '保存' });
  await panel.getByRole('textbox', { name: '料理名（1行に1品）' }).fill('野菜のおかゆ');
  const ingredients = panel.getByRole('textbox', { name: '材料（品名：分量）' });
  await ingredients.fill('米：1合');
  await save.click();
  await expect(panel.getByRole('alert')).toHaveText('材料と作り方を1行以上入れてください');
  await expect(ingredients).toHaveValue('米：1合');
  await panel.getByRole('textbox', { name: '作り方（1行に1手順）' }).fill('鍋で炊く。');
  await save.click();
  const recipe = dinner.getByRole('button', { name: '夕食のレシピを見る', exact: true });
  await expect(dinner.getByText('野菜のおかゆ')).toBeVisible();
  await recipe.scrollIntoViewIfNeeded();
  const scrollTop = () => page.getByTestId('day-scroll').evaluate(element => element.scrollTop);
  const before = await scrollTop();
  expect(before).toBeGreaterThan(0);
  await recipe.click();
  await expect(panel.getByRole('heading', { name: '野菜のおかゆ' })).toBeVisible();
  await expect(panel.getByText('米', { exact: true })).toBeVisible();
  await expect(panel.getByText('鍋で炊く。')).toBeVisible();
  await expect(panel.getByText(/調理時間|約0分/)).toHaveCount(0);
  await closeRecipe(page);
  await expect(recipe).toBeInViewport();
  await expect.poll(scrollTop).toBe(before);
});

test('390×844で献立の削除位置を分け、取消は献立を保ち、確定は再読み込み後も既定時刻に戻す', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWithoutItems(page);
  const dinner = page.getByTestId('row-meal/夕食');
  const edit = dinner.getByRole('button', { name: '夕食を編集' });
  const panel = page.getByTestId('sheet-panel');
  const removeName = '夕食の献立を消す';
  const cancelName = '夕食の献立を消すのをやめる';
  await edit.click();
  await panel.getByRole('textbox', { name: '料理名（1行に1品）' }).fill('肉じゃが');
  await panel.getByRole('textbox', { name: '時刻（HH:MM）' }).fill('20:15');
  await panel.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dinner.getByText('20:15')).toBeVisible();
  await edit.click();
  const remove = await openDeleteConfirmation(panel, removeName, cancelName);
  await panel.getByRole('button', { name: cancelName }).click();
  await expect(remove).toBeFocused();
  await panel.getByRole('button', { name: '閉じる' }).click();
  await expect(dinner.getByText('肉じゃが')).toBeVisible();
  await edit.click();
  await openDeleteConfirmation(panel, removeName, cancelName);
  await remove.click();
  await expect(dinner.getByText('肉じゃが')).toHaveCount(0);
  await expect(dinner.getByText('18:30')).toBeVisible();
  await page.reload();
  await expect(dinner.getByText('18:30')).toBeVisible();
  await expect(dinner.getByText('肉じゃが')).toHaveCount(0);
  await edit.click();
  await expect(remove).toHaveCount(0);
});

test('390×844で見本の一括削除と確認の消すが重ならない', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await page.getByRole('button', { name: '設定', exact: true }).click();
  const panel = page.getByTestId('sheet-panel');
  await panel.getByRole('button', { name: '見本', exact: true }).click();
  const confirm = await openDeleteConfirmation(panel, '見本を一括で消す', '見本を消すのをやめる');
  await confirm.click();
  await expect(panel.getByRole('button', { name: '見本を入れる' })).toBeVisible();
});

test('別の日の夕食を昼食に写し、保存後に料理名と材料を変えても元の夕食は保たれる', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await date(page, 6).click();
  const lunch = page.getByTestId('row-meal/昼食');
  const edit = lunch.getByRole('button', { name: '昼食を編集' });
  const panel = page.getByTestId('sheet-panel');
  const copy = panel.getByRole('button', { name: 'ほかの日の献立から写す' });
  const original = panel.getByRole('button', { name: /12月4日（金）.*夕食.*さばのレモン焼き/ });
  const dishes = panel.getByRole('textbox', { name: '料理名（1行に1品）' });
  const time = panel.getByRole('textbox', { name: '時刻（HH:MM）' });
  const note = panel.getByRole('textbox', { name: 'メモ', exact: true });
  const ingredients = panel.getByRole('textbox', { name: '材料（品名：分量）' });
  const save = panel.getByRole('button', { name: '保存' });
  await edit.click();
  await copy.click();
  await expect(original.getByText('12月4日（金）　夕食', { exact: true })).toBeVisible();
  const bounds = (await original.boundingBox())!;
  expect(bounds.width).toBeGreaterThanOrEqual(44);
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  await original.click();
  await panel.getByRole('button', { name: '閉じる' }).click();
  await edit.click();
  await expect(dishes).toHaveValue('');
  await time.fill('13:10');
  await note.fill('昼のお弁当');
  await copy.click();
  await original.click();
  await expect(time).toHaveValue('13:10');
  await expect(note).toHaveValue('昼のお弁当');
  await expect(dishes).toHaveValue('さばのレモン焼き\n焼きじゃがいも');
  await save.click();
  await expect(lunch.getByText('さばのレモン焼き＋焼きじゃがいも')).toBeVisible();
  const prepDone = page.getByTestId('row-prep/昼食').getByRole('checkbox', { name: '昼食の調理スタートの完了', exact: true });
  await prepDone.click();
  await expect(prepDone).toBeChecked();
  await edit.click();
  await dishes.fill('昼の焼き魚');
  await ingredients.fill('魚：1切れ');
  await save.click();
  await expect(lunch.getByText('昼の焼き魚')).toBeVisible();
  await page.reload();
  const dinner = page.getByTestId('row-meal/夕食');
  await expect(dinner.getByText('さばのレモン焼き＋焼きじゃがいも')).toBeVisible();
  await dinner.getByRole('button', { name: '夕食を編集' }).click();
  await expect(ingredients).toHaveValue(/^さば：2切れ/);
  await panel.getByRole('button', { name: '閉じる' }).click();
  await date(page, 6).click();
  await expect(lunch.getByText('昼の焼き魚')).toBeVisible();
  await expect(prepDone).toBeChecked();
  await edit.click();
  await expect(ingredients).toHaveValue('魚：1切れ');
  await copy.click();
  await original.click();
  await save.click();
  await expect(lunch.getByText('さばのレモン焼き＋焼きじゃがいも')).toBeVisible();
  await expect(prepDone).not.toBeChecked();
});

test('レシピのシートは下にドラッグして閉じられる', async ({ page }) => {
  await open(page);
  await openRecipe(page);
  const panel = page.getByTestId('sheet-panel');
  const grab = page.getByTestId('sheet-grab');
  const offset = () => panel.evaluate(element => new DOMMatrixReadOnly(getComputedStyle(element).transform).m42);
  await expect.poll(offset).toBe(0);
  const handle = (await grab.boundingBox())!;
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 130, { steps: 12 });
  await expect.poll(offset).toBeGreaterThan(84);
  await page.mouse.up();
  await expect(page.getByRole('heading', { name: 'レシピ', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '夕食のレシピを見る', exact: true })).toBeFocused();
});

test('h. 動きを減らす設定でも一連の操作ができる', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await expect(page.getByTestId('day-skeleton')).toBeVisible();
  await ready(page);
  await selectTomorrow(page);
  await date(page, 4).click();
  await completeRoutine(page);
  await page.reload();
  await expect(routine(page).getByRole('checkbox')).toBeChecked();
  await editRoutine(page);
  await startCountdown(page);
  await checkBag(page);
  await openRecipe(page);
  await closeRecipe(page);
});

const allowedText = new Set([
  '家族', '繰り返しの項目', '食事の枠', '見本', 'カレンダーの割り当て',
  'プライバシーポリシー', 'サポート', 'ページを開けませんでした',
  'データの消去', 'すべてのデータを消す', 'すべてのデータを消しますか？', 'やめる',
  'このiPhoneに保存した家族、カレンダーの割り当て、繰り返しの項目、その日だけの項目、持ち物、献立、記録、タイマー、設定を消します。予約した通知も取り消します。',
  '標準のカレンダーの予定は残ります。消す前の内容がiCloudのバックアップに残ることがあります。', '消したデータは戻せません。',
  'データを消せませんでした', '通知を取り消せませんでした',
  '読み込み中です。少し待ってからもう一度押してください',
  '予定、繰り返しの項目、献立、持ち物を時系列で確認できます。タイマーもその場で使えます。',
  'カレンダーの予定', '予定を表示するために、iPhoneのカレンダーを読みます。読むだけで、予定を足す・変える・消すことはありません。iPhoneの確認画面には「フルアクセス」と出ます。',
  '繰り返しと持ち物の見本', '初めて入れた端末には、繰り返しの項目と持ち物の見本が入っています。設定の「見本を一括で消す」で消せます。',
  '次へ', '始める', 'Web版では見本の予定を表示します', 'カレンダーの読み取りが許可されています',
  'カレンダーの読み取りが許可されていません', 'カレンダーを読む', 'カレンダーを再読み込み', 'カレンダーを読み込めませんでした',
  '変更を保存できませんでした',
  '1日の流れ', '設定', '今日', '日', '月', '火', '水', '木', '金', '土', '‹', '›', '予定', '時系列', '自分', 'むぎ',
  '予定なし', '1件', '2件', '図書館で本を返す', '青空市へ行く', '陶芸教室', 'パン屋で受け取る',
  'カーテンを開ける', '出かける支度', 'ハーブに水をやる', 'タオルをたたむ', '項目を足す', '朝', '昼', '夜',
  'ごろ', '約5分', 'タイマーつき', '外出の前に', '日だけ変更', '朝食', '昼食', '夕食',
  'りんごのオートミール', 'きのこのおにぎり', 'さばのレモン焼き＋焼きじゃがいも', '豆腐のそぼろ丼',
  '調理スタート', '持ち物の確認', '絶対に持っていくもの', '0/5', '1/5', '鍵', '定期券', '折りたたみ傘', 'ハンカチ', 'イヤホン',
  '持ち物', '上へ', '下へ', '消す', '品物の名前', '足す', '持ち物の確認を何分前に出すか', '0分', '5分', '45分', '60分', '戻る',
  'カウントダウン', 'ストップウォッチ', '10分', '15分', '20分', '30分', 'スタート', '一時停止', '再開', 'やり直し',
  'レシピを見る', 'レシピ', '閉じる', '調理時間 約25分', '材料', '作り方', 'さば', 'じゃがいも', 'レモン', 'オリーブ油',
  '2切れ', '2個', '1/2個', '大さじ1', 'じゃがいもを薄く切り、油を引いたフライパンで両面を焼く。',
  'さばを皮目から焼き、裏返して中まで火を通す。', '皿に盛り、レモンを添える。',
  'さばのレモン焼き', '焼きじゃがいも', 'さば：2切れ', 'じゃがいも：2個', 'レモン：1/2個', 'オリーブ油：大さじ1',
  'この日だけ編集', '題名', '時刻の指定', '時刻', '目安', '時間帯', '時刻（HH:MM）', 'メモ', '保存', 'この日だけ休む',
  'ほかの日の献立から写す', '料理名（1行に1品）', '調理時間（分）', '材料（品名：分量）', '作り方（1行に1手順）', '注意書き', '出典',
  '外出の予定', '14:30 青空市へ行く', '09:30 図書館で本を返す', 'この日は表示しない',
]);
const allowedFormats = [
  /^(?:[1-9]|[12]\d|3[01])$/,
  /^\d{1,2}月\d{1,2}日（[日月火水木金土]）(?:　(?:朝食|昼食|夕食))?$/,
  /^–?\d{2}:[0-5]\d(?:の予定の前に)?$/,
];

async function verifyCopy(page: Page) {
  const visible = await page.locator('body').evaluate(body => {
    const isVisible = (element: HTMLElement) => element.getClientRects().length > 0
      && getComputedStyle(element).visibility === 'visible';
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const values = new Map<HTMLElement, string>();
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (parent && isVisible(parent) && !parent.closest('script,style,noscript,textarea')) {
        values.set(parent, (values.get(parent) ?? '') + node.textContent);
      }
    }
    const fields = [...body.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input,textarea')]
      .filter(isVisible).flatMap(field => [field.placeholder, ...field.value.split('\n')]);
    return [...values.values(), ...fields].map(value => value.trim()).filter(Boolean);
  });
  expect(visible.length).toBeGreaterThan(10);
  expect(visible.filter(value => !allowedText.has(value) && !allowedFormats.some(pattern => pattern.test(value)))).toEqual([]);
}

test('i. 表示文言は機能ラベルと見本データの許可一覧に収まる', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await ready(page);
  await verifyCopy(page);
  await page.getByRole('button', { name: '設定', exact: true }).click();
  const panel = page.getByTestId('sheet-panel');
  await expect(panel.getByRole('button', { name: 'サポート', exact: true })).toBeVisible();
  await verifyCopy(page);
  await panel.getByRole('button', { name: '持ち物', exact: true }).click();
  await expect(panel.getByRole('heading', { name: '持ち物の確認を何分前に出すか' })).toBeVisible();
  await verifyCopy(page);
  await panel.getByRole('button', { name: '閉じる' }).click();
  await openClearSettings(page);
  await verifyCopy(page);
  await panel.getByRole('button', { name: 'すべてのデータを消す' }).click();
  await verifyCopy(page);
  await panel.getByRole('button', { name: '閉じる' }).click();
  await openRecipe(page);
  await verifyCopy(page);
  await closeRecipe(page);
  await routine(page).getByRole('button', { name: 'カーテンを開けるを編集' }).click();
  await expect(page.getByRole('textbox', { name: '題名' })).toBeVisible();
  await verifyCopy(page);
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await bag(page).getByRole('button', { name: '持ち物の確認を編集' }).click();
  await verifyCopy(page);
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.getByRole('button', { name: '夕食を編集' }).click();
  await verifyCopy(page);
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await selectTomorrow(page);
  await verifyCopy(page);
});

test('データの消去をやめると保存は変わらず、消すと再読み込み後も繰り返し・持ち物・献立と初回案内が戻らない', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await ready(page);
  const dish = timeline(page).getByText('さばのレモン焼き＋焼きじゃがいも', { exact: true });
  const saved = () => page.evaluate(() => localStorage.getItem('ichinichi/v1'));
  const before = await saved();
  expect(before).toBeTruthy();
  const panel = await openClearSettings(page);
  const start = panel.getByRole('button', { name: 'すべてのデータを消す', exact: true });
  const confirm = panel.getByRole('button', { name: '消す', exact: true });
  await expect(confirm).toHaveCount(0);
  await expect(panel.getByText(/標準のカレンダーの予定は残ります。.*iCloud/)).toBeVisible();
  await expect(panel.getByText('消したデータは戻せません。')).toBeVisible();
  await start.click();
  await expect(panel).toHaveCount(1);
  await verifyNoOverflow(page);
  await panel.getByRole('button', { name: 'やめる' }).click();
  await expect(confirm).toHaveCount(0);
  expect(await saved()).toBe(before);
  await panel.getByRole('button', { name: '閉じる' }).click();
  await expect(routine(page)).toBeVisible();
  await expect(bag(page)).toBeVisible();
  await expect(dish).toBeVisible();

  await openClearSettings(page);
  await start.click();
  await confirm.click();
  async function expectCleared() {
    await ready(page);
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId('onboarding-sheet')).toHaveCount(0);
    await expect(timeline(page).getByTestId(/^row-routine\//)).toHaveCount(0);
    await expect(bag(page)).toHaveCount(0);
    await expect(dish).toHaveCount(0);
    await expect(page.getByTestId('row-prep/夕食')).toHaveCount(0);
    await expect(timeline(page).getByText('図書館で本を返す')).toBeVisible();
  }
  await expectCleared();
  await page.reload();
  await expectCleared();
  const after = JSON.parse((await saved())!);
  expect(after.meals).toEqual({});
  expect(after.settings.onboardingComplete).toBe(true);
  await page.getByRole('button', { name: '設定', exact: true }).click();
  await panel.getByRole('button', { name: '見本', exact: true }).click();
  await panel.getByRole('button', { name: '見本を入れる', exact: true }).click();
  await panel.getByRole('button', { name: '閉じる' }).click();
  await expect(timeline(page).getByText('カーテンを開ける', { exact: true })).toBeVisible();
  await expect(bag(page)).toBeVisible();
  await expect(dish).toHaveCount(0);
});

test('保存のない初回は3画面を前後して始められ、再読み込み後は案内が出ない', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(clock);
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  const panel = page.getByTestId('onboarding-sheet');
  const heading = panel.getByRole('heading');
  const next = panel.getByRole('button', { name: '次へ', exact: true });
  const back = panel.getByRole('button', { name: '戻る', exact: true });
  await expect(heading).toHaveText('1日の流れ');
  await ready(page);
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('ichinichi/v1')!));
  const before = await saved();
  expect(before.settings.onboardingComplete).toBe(false);
  expect(before.people).toHaveLength(2);
  expect(before.meals['2026-12-04/夕食'].recipe.steps.length).toBeGreaterThan(0);
  await verifyCopy(page);
  await next.click();
  await expect(heading).toHaveText('カレンダーの予定');
  await expect(panel.getByText('Web版では見本の予定を表示します')).toBeVisible();
  await verifyCopy(page);
  await back.click();
  await expect(heading).toHaveText('1日の流れ');
  await next.click();
  await next.click();
  await expect(heading).toHaveText('繰り返しと持ち物の見本');
  await verifyCopy(page);
  await back.click();
  await expect(heading).toHaveText('カレンダーの予定');
  await next.click();
  await expect(panel.getByRole('button')).toHaveCount(2);
  await panel.getByRole('button', { name: '始める', exact: true }).click();
  await expect(panel).toHaveCount(0);
  expect(await saved()).toEqual({ ...before, settings: { ...before.settings, onboardingComplete: true } });
  await page.reload();
  await ready(page);
  await expect(panel).toHaveCount(0);
  await expect(routine(page).getByRole('checkbox')).toBeVisible();
});

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`j. ${viewport.width}×${viewport.height}で列やシートがはみ出さない`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    await ready(page);
    const card = await page.getByTestId('person-card').first().boundingBox();
    const rows = await timeline(page).boundingBox();
    expect(card).not.toBeNull();
    expect(rows).not.toBeNull();
    if (viewport.width === 390) expect(rows!.y).toBeGreaterThan(card!.y + card!.height);
    else expect(rows!.x).toBeGreaterThan(card!.x + card!.width);
    await verifyNoOverflow(page);
    await openRecipe(page);
    await verifyNoOverflow(page);
  });
}

test('390px幅でタイマーの切り替えが1行に収まる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const countdown = timer(page).getByRole('button', { name: '出かける支度のタイマー、カウントダウン', exact: true });
  const stopwatch = timer(page).getByRole('button', { name: '出かける支度のタイマー、ストップウォッチ', exact: true });
  await expect(countdown).toBeVisible();
  await expect(stopwatch).toBeVisible();
  const first = (await countdown.boundingBox())!;
  const second = (await stopwatch.boundingBox())!;
  expect(first.y).toBeCloseTo(second.y, 0);
  expect(first.x + first.width).toBeLessThanOrEqual(second.x);
  await stopwatch.click();
  await expect(stopwatch).toHaveAttribute('aria-pressed', 'true');
  await expect(timer(page).getByTestId('timer-readout')).toHaveText('00:00');
});

test('今日ボタンは今日の表示中だけ無効になる', async ({ page }) => {
  await open(page);
  const today = page.getByRole('button', { name: '今日', exact: true });
  await expect(today).toBeDisabled();
  const disabled = (await today.boundingBox())!;
  await selectTomorrow(page);
  await expect(today).toBeEnabled();
  const enabled = (await today.boundingBox())!;
  expect(enabled).toEqual(disabled);
  await today.click();
  await expect(page.getByTestId('selected-day')).toHaveText('12月4日（金）');
  await expect(today).toBeDisabled();
});

async function openWithoutItems(page: Page) {
  await open(page);
  await ready(page);
  await page.evaluate(() => {
    const key = 'ichinichi/v1';
    const data = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({ ...data, routines: [], versions: [], bagItems: [], meals: {} }));
  });
  await page.reload();
}

for (const viewport of [{ width: 390, height: 844 }, { width: 375, height: 667 }]) {
  test(`${viewport.width}×${viewport.height}で「項目を足す」は時系列見出しの右端に1つあり、縦横44以上に収まる`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openWithoutItems(page);
    const heading = page.getByRole('heading', { name: '時系列', exact: true });
    const add = page.getByRole('button', { name: '項目を足す', exact: true });
    await expect(add).toHaveCount(1);
    const title = (await heading.boundingBox())!;
    const button = (await add.boundingBox())!;
    const tracks = (await timeline(page).boundingBox())!;
    expect(button.x).toBeGreaterThan(title.x + title.width);
    expect(button.y + button.height / 2).toBeCloseTo(title.y + title.height / 2, 0);
    expect(button.x + button.width).toBeCloseTo(tracks.x + tracks.width, 0);
    expect(button.width).toBeGreaterThanOrEqual(44);
    expect(button.height).toBeGreaterThanOrEqual(44);
    expect(button.y + button.height).toBeLessThanOrEqual(tracks.y);
    const footer = page.getByTestId('timeline-setup-actions');
    await expect(footer.getByRole('button')).toHaveText(['繰り返しの項目を登録する', '見本を入れる']);
    expect((await footer.boundingBox())!.y).toBeGreaterThanOrEqual(tracks.y + tracks.height);
    await verifyNoOverflow(page);
    await footer.getByRole('button', { name: '見本を入れる' }).click();
    await expect(footer).toHaveCount(0);
  });
}

test('ほかの日の項目を下書きに写し、保存した日だけに未完了の項目が増える', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  const add = page.getByRole('button', { name: '項目を足す', exact: true });
  const panel = page.getByTestId('sheet-panel');
  const button = (name: string) => panel.getByRole('button', { name, exact: true });
  const field = (name: string) => panel.getByRole('textbox', { name, exact: true });
  const copy = button('ほかの日の項目から写す');
  const row = timeline(page).getByTestId(/^row-day-item\//);
  await add.click();
  await field('題名').fill('本棚の整理');
  await copy.click();
  await expect(panel.getByText('写せる項目がありません')).toBeVisible();
  await button('項目の入力に戻る').click();
  await expect(field('題名')).toHaveValue('本棚の整理');
  await button('家事').click();
  await button('目安').click();
  await field('時刻（HH:MM）').fill('15:10');
  await field('所要時間の目安（分）').fill('25');
  await button('20分').click();
  await field('メモ').fill('借りた本を分ける');
  await button('保存').click();
  await row.getByRole('checkbox').click();
  await expect(row.getByRole('checkbox')).toBeChecked();

  await selectTomorrow(page);
  const candidate = panel.getByRole('button', { name: /12月4日（金）.*15:10ごろ.*本棚の整理を写す/ });
  await add.click();
  await copy.click();
  await expect(candidate.getByText(/12月4日（金）.*15:10ごろ/)).toBeVisible();
  await candidate.click();
  await button('閉じる').click();
  await expect(add).toBeFocused();
  await expect(row).toHaveCount(0);
  await add.click();
  await expect(field('題名')).toHaveValue('');
  await copy.click();
  await candidate.click();
  await expect(field('題名')).toHaveValue('本棚の整理');
  for (const name of ['家事', '目安', '20分']) await expect(button(name)).toHaveAttribute('aria-pressed', 'true');
  await expect(field('時刻（HH:MM）')).toHaveValue('15:10');
  await expect(field('所要時間の目安（分）')).toHaveValue('25');
  await expect(field('メモ')).toHaveValue('借りた本を分ける');
  await field('メモ').fill('下の段を片付ける');
  await button('保存').click();
  await expect(add).toBeFocused();
  await expect(row.getByText('下の段を片付ける')).toBeVisible();
  await expect(row.getByRole('checkbox')).not.toBeChecked();

  await page.reload();
  await expect(row.getByRole('checkbox')).toBeChecked();
  await row.getByRole('button', { name: '本棚の整理を編集' }).click();
  await expect(copy).toHaveCount(0);
  await expect(field('メモ')).toHaveValue('借りた本を分ける');
  await button('閉じる').click();
  await selectTomorrow(page);
  await expect(row.getByTestId('row-title')).toHaveText('本棚の整理');
  await expect(row.getByText('下の段を片付ける')).toBeVisible();
});

test('食事だけの日でも登録の入口を開き、その日だけの項目を追加・編集・完了・削除できる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWithoutItems(page);
  await date(page, 6).click();
  await expect(page.getByTestId('selected-day')).toHaveText('12月6日（日）');
  await expect(timeline(page).getByTestId('row-title')).toHaveText(['朝食', '昼食', '夕食']);

  const add = page.getByRole('button', { name: '項目を足す', exact: true });
  const registerRoutine = page.getByRole('button', { name: '繰り返しの項目を登録する', exact: true });
  const samples = page.getByRole('button', { name: '見本を入れる', exact: true });
  await expect(samples).toBeVisible();
  await registerRoutine.click();
  const panel = page.getByTestId('sheet-panel');
  await expect(panel.getByRole('heading', { name: '繰り返しの項目', exact: true })).toBeVisible();
  await panel.getByRole('button', { name: '閉じる', exact: true }).click();
  await add.click();
  await expect(panel.getByRole('heading', { name: '項目を足す' })).toBeVisible();
  await verifyNoOverflow(page);
  await expect(panel.getByRole('button', { name: '予定の前', exact: true })).toHaveCount(0);
  await panel.getByRole('textbox', { name: '題名' }).fill('試しの項目');
  await panel.getByRole('textbox', { name: '時刻（HH:MM）' }).fill('13:05');
  await panel.getByRole('button', { name: '保存', exact: true }).click();

  const row = timeline(page).getByTestId(/^row-day-item\//);
  await expect(row.getByTestId('row-title')).toHaveText('試しの項目');
  await expect(row.getByText('13:05', { exact: true })).toBeVisible();
  await date(page, 5).click();
  await expect(row).toHaveCount(0);
  await date(page, 7).click();
  await expect(row).toHaveCount(0);
  await date(page, 6).click();

  const pencil = row.getByRole('button', { name: '試しの項目を編集' });
  await expect(pencil).toBeVisible();
  const bounds = (await pencil.boundingBox())!;
  expect(bounds.width).toBeGreaterThanOrEqual(44);
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  await pencil.click();
  await expect(panel.getByRole('heading', { name: '項目の編集' })).toBeVisible();
  await panel.getByRole('textbox', { name: '題名' }).fill('試しの項目を変更');
  await panel.getByRole('button', { name: '家事', exact: true }).click();
  await panel.getByRole('button', { name: '時間帯', exact: true }).click();
  await panel.getByRole('button', { name: '夜', exact: true }).click();
  await panel.getByRole('textbox', { name: '所要時間の目安（分）' }).fill('8');
  await panel.getByRole('button', { name: '20分', exact: true }).click();
  await panel.getByRole('textbox', { name: 'メモ' }).fill('試しのメモ');
  await panel.getByRole('button', { name: '保存', exact: true }).click();
  await expect(row.getByText('夜', { exact: true })).toBeVisible();
  await expect(row.getByText('約8分', { exact: true })).toBeVisible();
  await expect(row.getByText('試しのメモ', { exact: true })).toBeVisible();
  await expect(row.getByText('タイマーつき', { exact: true })).toBeVisible();
  await expect(row.getByText('日だけ変更', { exact: true })).toHaveCount(0);
  await expect(row.getByTestId('timer-readout')).toHaveText('20:00');
  await row.getByRole('button', { name: '試しの項目を変更のタイマーをスタート', exact: true }).click();
  await expect(row.getByRole('button', { name: '試しの項目を変更のタイマーを一時停止', exact: true })).toBeVisible();
  await page.clock.setFixedTime(new Date(clock.getTime() + 20 * 60_000 + 1000));
  const announcement = page.getByRole('alert').filter({ hasText: '試しの項目を変更のタイマーが終了しました' });
  await expect(announcement).toBeVisible();
  const completion = row.getByRole('checkbox', { name: '試しの項目を変更の完了' });
  await completion.click();
  await expect(completion).toBeChecked();
  await expect(announcement).toHaveCount(0);
  await page.reload();
  await date(page, 6).click();
  await expect(completion).toBeChecked();
  await completion.click();
  await expect(completion).not.toBeChecked();
  await expect(row.getByRole('button', { name: '試しの項目を変更のタイマーをスタート', exact: true })).toBeVisible();
  await row.getByRole('button', { name: '試しの項目を変更を編集' }).click();
  const confirmDelete = await openDeleteConfirmation(panel, '試しの項目を変更を消す', '試しの項目を変更を消すのをやめる');
  await confirmDelete.click();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('button', { name: '設定', exact: true })).toBeFocused();
  await expect(add).toBeVisible();
  await samples.click();
  await expect(timeline(page).getByText('カーテンを開ける', { exact: true })).toBeVisible();
  await expect(registerRoutine).toHaveCount(0);
  await expect(samples).toHaveCount(0);
});

async function verifyNoOverflow(page: Page) {
  const outside = await page.locator('body').evaluate(body => {
    const width = document.documentElement.clientWidth;
    const elements = [...body.querySelectorAll('*')];
    return elements.flatMap(element => {
      const rect = element.getBoundingClientRect();
      if (!rect.width || getComputedStyle(element).visibility === 'hidden') return [];
      if (rect.left < -1 || rect.right > width + 1 || element.scrollWidth > element.clientWidth + 2 && element.clientWidth > 0) {
        return [element.getAttribute('data-testid') ?? element.getAttribute('aria-label') ?? element.tagName];
      }
      return [];
    });
  });
  expect(outside).toEqual([]);
}

async function verifyTapTargets(scope: Locator) {
  const targets = scope.getByRole('button').or(scope.getByRole('checkbox'));
  expect(await targets.count()).toBeGreaterThan(0);
  const undersized = await targets.evaluateAll(elements => elements.flatMap(element => {
    const { width, height } = element.getBoundingClientRect();
    return width < 44 || height < 44 ? [{ name: element.getAttribute('aria-label'), width, height }] : [];
  }));
  expect(undersized).toEqual([]);
}

test('390×844で全ボタン・チェック・シートのつまみが縦横44以上で、横にはみ出さない', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await ready(page);
  const screen = page.getByTestId('day-screen');
  await verifyTapTargets(screen);
  await verifyNoOverflow(page);
  await screen.getByRole('button', { name: '次の7日' }).click();
  await expect(date(page, 4)).toHaveCount(0);
  await screen.getByRole('button', { name: '前の7日' }).click();
  await expect(date(page, 4)).toHaveAttribute('aria-pressed', 'true');
  await screen.getByRole('button', { name: '項目を足す', exact: true }).click();
  const editor = page.getByTestId('sheet-panel');
  await verifyTapTargets(editor);
  await verifyNoOverflow(page);
  await editor.getByRole('button', { name: '閉じる' }).click();
  await screen.getByRole('button', { name: '設定', exact: true }).click();
  const panel = page.getByTestId('sheet-panel');
  await expect(panel.getByRole('button', { name: 'プライバシーポリシー', exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'サポート', exact: true })).toBeVisible();
  await verifyTapTargets(panel);
  await panel.getByRole('button', { name: '持ち物', exact: true }).click();
  await expect(panel.getByRole('heading', { name: '持ち物の確認を何分前に出すか' })).toBeVisible();
  await verifyTapTargets(panel);
  await verifyNoOverflow(page);
  const grab = (await panel.getByTestId('sheet-grab').boundingBox())!;
  expect(grab.width).toBeGreaterThanOrEqual(44);
  expect(grab.height).toBeGreaterThanOrEqual(44);
  await panel.getByRole('button', { name: '閉じる' }).click();
  await expect(screen.getByRole('button', { name: '設定', exact: true })).toBeFocused();
});

test('休みにした2行を題名で聞き分けて一方だけ戻せる', async ({ page }) => {
  await open(page);
  const panel = page.getByTestId('sheet-panel');
  for (const title of ['カーテンを開ける', '出かける支度']) {
    await page.getByRole('button', { name: title + 'を編集', exact: true }).click();
    await panel.getByRole('button', { name: 'この日だけ休む' }).click();
    await expect(page.getByRole('button', { name: title + 'を戻す' })).toBeVisible();
  }
  await page.getByRole('button', { name: 'カーテンを開けるを戻す' }).click();
  await expect(routine(page).getByRole('checkbox')).toBeVisible();
  await expect(page.getByRole('button', { name: '出かける支度を戻す' })).toBeVisible();
});

for (const viewport of [{ width: 375, height: 667 }, { width: 390, height: 844 }]) {
  test(`${viewport.width}×${viewport.height}で長い日付と「前の7日・今日・次の7日」が1行に収まり、4要素が44以上になる`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    await ready(page);
    const previous = page.getByRole('button', { name: '前の7日' });
    const today = page.getByRole('button', { name: '今日', exact: true });
    const next = page.getByRole('button', { name: '次の7日' });
    for (let week = 0; week < 3; week++) await next.click();
    const label = '12月28日（月）';
    await page.getByRole('button', { name: label, exact: true }).click();
    const heading = page.getByRole('heading', { name: label, exact: true });
    await expect(today).toBeEnabled();
    const boxes = await Promise.all([heading, previous, today, next].map(async element => (await element.boundingBox())!));
    for (const box of boxes) {
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    const centers = boxes.map(box => box.y + box.height / 2);
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(4);
    const [title, back, current, forward] = boxes;
    expect(title.x + title.width).toBeLessThanOrEqual(back.x);
    expect(current.x - (back.x + back.width)).toBeCloseTo(4, 0);
    expect(forward.x - (current.x + current.width)).toBeCloseTo(4, 0);
    const textFits = await heading.evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getClientRects().length === 1 && range.getBoundingClientRect().right <= element.getBoundingClientRect().right + 1;
    });
    expect(textFits).toBe(true);
    await verifyNoOverflow(page);
  });
}

test('幅444では日付送りが帯の両端にあり、見出しと今日が次の段に並ぶ', async ({ page }) => {
  await page.setViewportSize({ width: 444, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await ready(page);
  const strip = (await page.getByTestId('date-strip').boundingBox())!;
  const previous = (await page.getByRole('button', { name: '前の7日' }).boundingBox())!;
  const next = (await page.getByRole('button', { name: '次の7日' }).boundingBox())!;
  const heading = (await page.getByTestId('selected-day').boundingBox())!;
  const today = (await page.getByRole('button', { name: '今日', exact: true }).boundingBox())!;
  expect(previous.x + previous.width).toBeLessThanOrEqual(strip.x);
  expect(strip.x + strip.width).toBeLessThanOrEqual(next.x);
  for (const arrow of [previous, next]) expect(arrow.y + arrow.height).toBeLessThanOrEqual(strip.y + strip.height);
  expect(heading.y).toBeGreaterThan(strip.y + strip.height);
  expect(heading.y + heading.height / 2).toBeCloseTo(today.y + today.height / 2, 0);
});

test.describe('読み込み前の骨組み', () => {
  test.use({ javaScriptEnabled: false });
  test('時系列見出しの右に追加ボタンの骨組みが並ぶ', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('./');
    const bones = page.getByTestId('skeleton-timeline-heading').locator(':scope > *');
    await expect(bones).toHaveCount(2);
    const title = (await bones.first().boundingBox())!;
    const button = (await bones.last().boundingBox())!;
    expect(button.height).toBeGreaterThanOrEqual(44);
    expect(button.x).toBeGreaterThan(title.x + title.width);
    expect(button.y + button.height / 2).toBeCloseTo(title.y + title.height / 2, 0);
  });

  test('日付送りが狭い幅では今日の両側、幅444では日付の帯に出る', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('./');
    const skeleton = page.getByTestId('day-skeleton');
    const inStrip = skeleton.getByTestId('skeleton-strip-arrow').filter({ visible: true });
    const inHeading = skeleton.getByTestId('skeleton-heading-arrow').filter({ visible: true });
    await expect(inStrip).toHaveCount(0);
    await expect(inHeading).toHaveCount(2);
    const controls = inHeading.first().locator('..').locator(':scope > *');
    await expect(controls).toHaveCount(3);
    const rects = await controls.evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()));
    expect(rects.map(box => box.width)).toEqual([44, 50, 44]);
    expect(rects[1].x - rects[0].right).toBe(4);
    expect(rects[2].x - rects[1].right).toBe(4);
    await page.setViewportSize({ width: 444, height: 844 });
    await expect(inStrip).toHaveCount(2);
    await expect(inHeading).toHaveCount(0);
  });
});
