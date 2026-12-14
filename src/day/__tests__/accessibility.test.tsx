import { act } from 'react';
import { AccessibilityInfo, Text } from 'react-native';
import { createRoot, type Root } from 'test-renderer';
import DayScreen from '../DayScreen';
import type { CalendarList } from '../calendarSource';
import { dayKey } from '../dates';
import { recordKey } from '../model';
import { Button, Tap } from '../motion';
import { demoData, sampleEvents } from '../sample';
import { SettingsSheet } from '../SettingsSheet';
import { useDayData } from '../useDayData';

jest.mock('../useDayData', () => ({ useDayData: jest.fn() }));
jest.mock('../notifications', () => ({}));
jest.mock('../calendarSource', () => ({}));
jest.mock('../glass', () => ({ Glass: require('react-native').View, GlassScrim: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true, default: { View: require('react-native').View },
  useSharedValue: (value: number) => require('react').useRef({ value }).current,
  useAnimatedStyle: (style: () => object) => style(), cancelAnimation: jest.fn(),
}));

let root: Root;
const day = dayKey(new Date());
const update = jest.fn();
const refreshCalendars = jest.fn();
const clearAll = jest.fn();

beforeEach(() => {
  root = createRoot();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
});

function control(name: string, role = 'button') {
  const matches = root.container.queryAll(node =>
    node.props.accessibilityRole === role && node.props.accessibilityLabel === name);
  expect(matches).toHaveLength(1);
  return matches[0];
}

async function dayScreen(data = demoData(day)) {
  data.settings.onboardingComplete = true;
  jest.mocked(useDayData).mockReturnValue({
    data, ready: true, schedule: { [day]: sampleEvents(day, day) }, calendars: { status: 'sample', calendars: [] },
    refreshCalendars, update, clearAll, now: Date.now(), timerName: '', error: '', loadError: null, setError: jest.fn(), retry: jest.fn(),
  });
  await act(async () => root.render(<DayScreen />));
}

async function settings(section: 'bagItems' | 'routines' | 'calendars', data = demoData(day), calendars: CalendarList | null = null) {
  await act(async () => root.render(<SettingsSheet visible onDismiss={jest.fn()} close={jest.fn()} reduce
    initialSection={section} data={data} calendars={calendars} update={update} refreshCalendars={refreshCalendars} clearAll={clearAll} />));
}

test('設定の持ち物は品物ごとに上へ・下へ・消すを聞き分けられ、先頭の上へは無効', async () => {
  const data = demoData(day);
  await settings('bagItems', data);
  for (const item of data.bagItems) {
    for (const action of ['上へ', '下へ', '消す']) control(`${item.title}を${action}`);
  }
  expect(control('鍵を上へ').props.accessibilityState.disabled).toBe(true);
  expect(control('定期券を上へ').props.accessibilityState.disabled).toBe(false);
});

test('同名の品物を登録しても、設定の消すにはそれぞれの表示順が付く', async () => {
  const data = demoData(day);
  data.bagItems[1].title = '鍵';
  await settings('bagItems', data);
  control('鍵（一覧の1番目）を消す');
  control('鍵（一覧の2番目）を消す');
});

test('繰り返しの上へ・下へを題名で聞き分けられる', async () => {
  const data = demoData(day);
  await settings('routines', data);
  for (const version of data.versions) {
    control(`${version.title}を上へ`);
    control(`${version.title}を下へ`);
  }
});

test('家族への割り当て操作をカレンダー名で聞き分けられる', async () => {
  await settings('calendars', demoData(day), {
    status: 'allowed', calendars: [{ id: 'a', name: '学校' }, { id: 'b', name: '部活' }],
  });
  for (const name of ['学校', '部活']) {
    control(name + 'を未割り当てにする');
    control(name + 'をむぎに割り当てる');
  }
});

test('2行のタイマーのスタートを題名で聞き分けられ、選択中の種類が伝わる', async () => {
  await dayScreen();
  for (const title of ['出かける支度', 'タオルをたたむ']) {
    control(`${title}のタイマーをスタート`);
    expect(control(`${title}のタイマー、カウントダウン`).props.accessibilityState.selected).toBe(true);
    expect(control(`${title}のタイマー、ストップウォッチ`).props.accessibilityState.selected).toBe(false);
  }
});

test('持ち物のチェックと完了の丸に、未・済みのcheckedが付く', async () => {
  const data = demoData(day);
  await dayScreen(data);
  const labels = ['鍵', 'カーテンを開けるの完了'];
  for (const label of labels) expect(control(label, 'checkbox').props.accessibilityState.checked).toBe(false);
  data.records[recordKey(day, 'curtains')] = {
    day, routineId: 'curtains', fixedTime: { mode: 'exact', minute: 425 }, change: {}, completedAt: 1,
  };
  data.bags[day] = {
    day, event: { id: day + '/library', title: '図書館で本を返す', minute: 570 }, fixedTime: { mode: 'exact', minute: 560 },
    checked: [data.bagItems[0].id],
  };
  await dayScreen({ ...data });
  for (const label of labels) expect(control(label, 'checkbox').props.accessibilityState.checked).toBe(true);
});

test('Button・Tapは表示を保って読み上げ名を変えられ、省略時はlabelを読む', async () => {
  const press = jest.fn();
  await act(async () => root.render(<>
    <Button reduce label="上へ" accessibilityLabel="鍵を上へ" onPress={press} />
    <Button reduce label="閉じる" onPress={press} />
    <Tap reduce label="下へ" accessibilityLabel="傘を下へ" onPress={press}><Text>下へ</Text></Tap>
    <Tap reduce label="次の7日" onPress={press}><Text>›</Text></Tap>
  </>));
  for (const [name, visible] of [['鍵を上へ', '上へ'], ['閉じる', '閉じる'], ['傘を下へ', '下へ'], ['次の7日', '›']]) {
    expect(control(name).queryAll(node => node.children.includes(visible))).toHaveLength(1);
  }
});
