import { act } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import { createRoot, type Root } from 'test-renderer';
import DayScreen from '../DayScreen';
import { listCalendars, readEvents } from '../calendarSource';
import { dateLabel, localDate, offsetDay } from '../dates';
import { hasSampleItems } from '../dayMutations';
import { mealKey, type DayData } from '../model';
import { demoData, sampleEvents } from '../sample';
import { loadData, saveData } from '../storage';

jest.mock('../storage', () => ({ loadData: jest.fn(), saveData: jest.fn() }));
jest.mock('../notifications', () => ({
  installNotificationHandler: jest.fn(), timerNotifications: { identifiers: async () => [] },
}));
jest.mock('../calendarSource', () => ({ listCalendars: jest.fn(), readEvents: jest.fn() }));
jest.mock('../glass', () => ({ Glass: require('react-native').View, GlassScrim: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true, default: { View: require('react-native').View },
  useSharedValue: (value: number) => require('react').useRef({ value }).current,
  useAnimatedStyle: (style: () => object) => style(), cancelAnimation: jest.fn(),
}));

const day = '2026-12-04';
const tomorrow = offsetDay(day, 1);
const dinner = mealKey(day, '夕食');
let root: Root;
let saved: DayData;
let unmounted: boolean;

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 4, 23, 59, 30) });
  jest.clearAllMocks();
  root = createRoot();
  unmounted = false;
  saved = demoData(day);
  saved.routines = saved.routines.filter(row => row.id === 'curtains');
  saved.versions = saved.versions.filter(row => row.routineId === 'curtains');
  saved.bagItems = saved.bagItems.slice(0, 2);
  saved.settings.onboardingComplete = true;
  saved.dayItems.task = { id: 'task', day, order: 0, kind: 'chore', title: '買い物', time: { mode: 'band', band: '夜' } };
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.mocked(listCalendars).mockResolvedValue({ status: 'sample', calendars: [] });
  jest.mocked(readEvents).mockImplementation(async dates => dates.flatMap(date => sampleEvents(date, day)));
  jest.mocked(loadData).mockImplementation(async () => saved);
  jest.mocked(saveData).mockImplementation(async (_today, _previous, next) => { saved = next; });
});

afterEach(async () => {
  if (!unmounted) await act(async () => root.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function advance(ms: number) {
  await act(async () => { jest.advanceTimersByTime(ms); });
}

async function renderDay() {
  await act(async () => root.render(<DayScreen />));
  await advance(650);
}

function buttons(name: string) {
  return root.container.queryAll(node => node.props.accessibilityRole === 'button' && node.props.accessibilityLabel === name);
}

function button(name: string) {
  const matches = buttons(name);
  expect(matches.map(node => node.props.accessibilityLabel)).toEqual([name]);
  return matches[0];
}

async function press(name: string) {
  await act(async () => button(name).props.onClick({}));
}

async function activate() {
  await act(async () => {
    for (const [event, notify] of jest.mocked(AppState.addEventListener).mock.calls) {
      if (event === 'change') notify('active');
    }
  });
}

function expectHeading(date: string) {
  expect(root.container.queryAll(node => node.props.testID === 'selected-day')[0]?.children).toContain(dateLabel(date));
}

function expectSelected(date: string) {
  expectHeading(date);
  expect(button(dateLabel(date)).props.accessibilityState.selected).toBe(true);
}

test('23時59分から0時を過ぎると選択・見出し・今日の印とボタンが翌日を指す', async () => {
  await renderDay();
  expectSelected(day);
  await advance(30_000);
  expectSelected(tomorrow);
  expect(button(dateLabel(tomorrow)).queryAll(node => node.children.includes('今日'))).toHaveLength(1);
  expect(button('今日').props.accessibilityState.disabled).toBe(true);
  await press(dateLabel(offsetDay(day, 2)));
  await press('今日');
  expectSelected(tomorrow);
});

test('翌朝7時の active は昨日の選択を今日に進めて週を0に戻す', async () => {
  await renderDay();
  await press('次の7日');
  expect(buttons(dateLabel(day))).toHaveLength(0);
  jest.setSystemTime(new Date(2026, 11, 5, 7));
  await activate();
  expectSelected(tomorrow);
});

test.each([
  { page: '次の7日', offset: 7 },
  { page: '前の7日', offset: -7 },
])('「$page」の左端を選ぶと、0時を過ぎても帯に選択の印が残る', async ({ page, offset }) => {
  await renderDay();
  await press(page);
  const selected = offsetDay(day, offset);
  await press(dateLabel(selected));
  expectSelected(selected);
  await advance(30_000);
  expectSelected(selected);
});

test('2回目の0時にも今日の印と選択が翌日に進む', async () => {
  await renderDay();
  await advance(30_000);
  expectSelected(tomorrow);
  await advance(24 * 60 * 60 * 1000);
  const secondDay = offsetDay(day, 2);
  expectSelected(secondDay);
  expect(button(dateLabel(secondDay)).queryAll(node => node.children.includes('今日'))).toHaveLength(1);
});

test('時計を戻して待ちが早く発火しても、実際の0時まで待って翌日に進む', async () => {
  await renderDay();
  const remaining = localDate(tomorrow).getTime() - Date.now();
  jest.setSystemTime(Date.now() - 10_000);
  await advance(remaining);
  expectSelected(day);
  await advance(9_999);
  expectSelected(day);
  await advance(1);
  expectSelected(tomorrow);
});

test('範囲内の別日の選択と週は0時でも翌朝の active でも動かない', async () => {
  await renderDay();
  await press('次の7日');
  const selected = offsetDay(day, 10);
  await press(dateLabel(selected));
  await advance(30_000);
  expectSelected(selected);
  jest.setSystemTime(new Date(2026, 11, 6, 7));
  await activate();
  expectSelected(selected);
  button(dateLabel(offsetDay(day, 9)));
});

test('同じ日の active では選択と表示中の週を保つ', async () => {
  await renderDay();
  await press(dateLabel(tomorrow));
  await press('次の7日');
  await activate();
  expectHeading(tomorrow);
  button(dateLabel(offsetDay(day, 7)));
  expect(buttons(dateLabel(tomorrow))).toHaveLength(0);
});

test('時計変更で選択が範囲から外れたら新しい今日と週0に戻る', async () => {
  await renderDay();
  await press('次の7日');
  await press(dateLabel(offsetDay(day, 8)));
  jest.setSystemTime(new Date(2029, 1, 1, 7));
  await activate();
  expectSelected('2029-02-01');
});

test('画面を外すと次の0時の待ちを解除する', async () => {
  const timers = jest.spyOn(global, 'setTimeout');
  const clear = jest.spyOn(global, 'clearTimeout');
  await renderDay();
  const midnight = timers.mock.calls.findIndex(([, delay]) => delay === 30_000);
  expect(midnight).toBeGreaterThanOrEqual(0);
  const handle = timers.mock.results[midnight].value;
  expect(clear).not.toHaveBeenCalledWith(handle);
  await act(async () => root.unmount());
  unmounted = true;
  expect(clear).toHaveBeenCalledWith(handle);
});

test('0時に loadData を呼び直さず、開いていた献立を元の日に保存できる', async () => {
  await renderDay();
  await press('夕食を編集');
  const dishes = root.container.queryAll(node => node.props.accessibilityLabel === '料理名（1行に1品）')[0];
  await act(async () => dishes.props.onChangeText('焼き魚'));
  await advance(30_000);
  expectHeading(tomorrow);
  await press('保存');
  expect(loadData).toHaveBeenCalledTimes(1);
  expect(saveData).toHaveBeenCalledTimes(1);
  expect(saved.meals[dinner].dishes).toEqual(['焼き魚']);
  expect(saved.meals[mealKey(tomorrow, '夕食')].dishes).toEqual(['豆腐のそぼろ丼']);
});

test('持ち物の確認を開いて0時をまたいでも予定候補はシートの日のまま', async () => {
  await renderDay();
  await press('持ち物の確認を編集');
  await advance(30_000);
  expectHeading(tomorrow);
  button('09:30 図書館で本を返す');
  button('14:30 青空市へ行く');
  expect(buttons('11:00 パン屋で受け取る')).toHaveLength(0);
});

const deletions = [
  { target: 'その日だけの項目', path: ['買い物を編集'], subject: '買い物', blocked: ['保存'],
    exists: (data: DayData) => !!data.dayItems.task },
  { target: '家族', path: ['設定', '家族', 'むぎ'], subject: 'むぎ', blocked: ['保存'],
    exists: (data: DayData) => data.people.some(person => person.id === 'mugi') },
  { target: '繰り返しの項目', path: ['設定', '繰り返しの項目', 'カーテンを開ける'], subject: 'カーテンを開ける', blocked: ['保存'],
    exists: (data: DayData) => data.routines.some(row => row.id === 'curtains' && !row.endsOn) },
  { target: '見本', path: ['設定', '見本'], subject: '見本', deleteName: '見本を一括で消す',
    question: '見本の繰り返しの項目と持ち物を消しますか？', blocked: [], exists: hasSampleItems },
  { target: '持ち物の品物', path: ['設定', '持ち物'], subject: '鍵', blocked: ['30分'],
    exists: (data: DayData) => data.bagItems.some(item => item.title === '鍵') },
  { target: '献立', path: ['夕食を編集'], subject: '夕食の献立', blocked: ['保存', 'ほかの日の献立から写す'],
    exists: (data: DayData) => !!data.meals[dinner] },
];

test.each(deletions)('$target は確認・取消で書き込まず、確定したときだけ消える', async scenario => {
  await renderDay();
  for (const action of scenario.path) await press(action);
  const remove = scenario.deleteName ?? scenario.subject + 'を消す';
  await press(remove);
  expect(root.container.queryAll(node => node.children.includes(scenario.question ?? scenario.subject + 'を消しますか？'))).toHaveLength(1);
  for (const action of scenario.blocked) {
    expect(button(action).props.accessibilityState.disabled).toBe(true);
    await press(action);
  }
  expect(scenario.exists(saved)).toBe(true);
  expect(saveData).not.toHaveBeenCalled();
  await press(scenario.subject + 'を消すのをやめる');
  expect(scenario.exists(saved)).toBe(true);
  expect(saveData).not.toHaveBeenCalled();
  await press(remove);
  await press(remove);
  expect(saveData).toHaveBeenCalledTimes(1);
  expect(scenario.exists(saved)).toBe(false);
});

test('同名の持ち物は確認と取消にも表示順が付き、別の行の確認を保つ', async () => {
  saved.bagItems[1].title = '鍵';
  await renderDay();
  await press('設定');
  await press('持ち物');
  for (const ordinal of [1, 2]) {
    const name = `鍵（一覧の${ordinal}番目）を消す`;
    await press(name);
    button(name);
    button(name + 'のをやめる');
  }
  await press('鍵（一覧の1番目）を消すのをやめる');
  button('鍵（一覧の2番目）を消すのをやめる');
  expect(button('30分').props.accessibilityState.disabled).toBe(true);
  await press('鍵（一覧の2番目）を消す');
  expect(saved.bagItems.map(item => item.id)).not.toContain('sample-1');
  expect(saved.bagItems[0].id).toBe('sample-0');
  expect(button('30分').props.accessibilityState.disabled).toBe(false);
});

test.each([
  { target: 'その日だけの項目', path: ['買い物を編集'], remove: '買い物を消す' },
  { target: '同名の持ち物', path: ['設定', '持ち物'], remove: '鍵（一覧の2番目）を消す' },
])('$target の削除確認は次の描画でやめるに焦点を送り、取消で元に戻し、保存失敗時は動かさない', async ({ path, remove }) => {
  saved.bagItems[1].title = '鍵';
  await renderDay();
  for (const action of path) await press(action);
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent');
  const cancel = remove + 'のをやめる';

  for (const [action, destination] of [[remove, cancel], [cancel, remove], [remove, cancel]]) {
    await press(action);
    expect(focus).not.toHaveBeenCalled();
    await advance(16);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledWith(expect.objectContaining({
      props: expect.objectContaining({ accessibilityRole: 'button', accessibilityLabel: destination }),
    }), 'focus');
    focus.mockClear();
  }

  jest.mocked(saveData).mockRejectedValueOnce(new Error('write failed'));
  await press(remove);
  await advance(16);
  expect(saveData).toHaveBeenCalledTimes(1);
  const panel = root.container.queryAll(node => node.props.testID === 'sheet-panel')[0];
  expect(panel.queryAll(node => node.children.includes('変更を保存できませんでした'))).toHaveLength(1);
  button(cancel);
  expect(focus).not.toHaveBeenCalled();
});

test('描画前に確認を取り消すか画面を外すと、予約した焦点移動を取り消す', async () => {
  await renderDay();
  await press('買い物を編集');
  const request = jest.spyOn(global, 'requestAnimationFrame');
  const cancel = jest.spyOn(global, 'cancelAnimationFrame');
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent');
  await press('買い物を消す');
  const opening = request.mock.results[0].value;
  await press('買い物を消すのをやめる');
  expect(cancel).toHaveBeenCalledWith(opening);
  const closing = request.mock.results[1].value;
  await act(async () => root.unmount());
  unmounted = true;
  expect(cancel).toHaveBeenCalledWith(closing);
  await advance(16);
  expect(focus).not.toHaveBeenCalled();
});

test('未登録の食事の枠には消すボタンが出ない', async () => {
  saved.meals = {};
  await renderDay();
  await press('夕食を編集');
  button('保存');
  expect(buttons('夕食の献立を消す')).toHaveLength(0);
});

test.each(['保存', '消す'])('献立の保存と確定を再描画前に押しても先の「%s」だけが書き込む', async first => {
  await renderDay();
  await press('夕食を編集');
  // 再描画前の有効なハンドラーを保持し、disabled に依存せず共有の錠を確かめる。
  const handler = (name: string) => button(name).props.onStartShouldSetResponder.testOnly_pressabilityConfig().onPress;
  const save = handler('保存');
  await press('夕食の献立を消す');
  const remove = handler('夕食の献立を消す');
  await act(async () => {
    for (const action of first === '保存' ? [save, remove] : [remove, save]) action();
  });
  expect(saveData).toHaveBeenCalledTimes(1);
  expect(!!saved.meals[dinner]).toBe(first === '保存');
});

test('献立を消している間はほかの操作を止め、書き込み失敗ならシートで再試行できる', async () => {
  let reject!: (error: Error) => void;
  jest.mocked(saveData).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  await renderDay();
  await press('夕食を編集');
  await press('夕食の献立を消す');
  await press('夕食の献立を消す');
  for (const name of ['夕食の献立を消す', 'ほかの日の献立から写す', '保存']) {
    expect(button(name).props.accessibilityState.disabled).toBe(true);
  }
  await act(async () => reject(new Error('write failed')));
  const panel = root.container.queryAll(node => node.props.testID === 'sheet-panel')[0];
  expect(panel.queryAll(node => node.children.includes('変更を保存できませんでした'))).toHaveLength(1);
  expect(saved.meals[dinner]).toBeDefined();
  await press('夕食の献立を消す');
  expect(saved.meals[dinner]).toBeUndefined();
});
