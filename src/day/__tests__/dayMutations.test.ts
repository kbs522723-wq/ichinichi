import { act, createElement, type ReactNode, useState } from 'react';
import {
  addPerson, addRoutine, editPerson, editRoutine, hasSampleItems, insertSamples, latestRoutineVersion,
  moveRoutine, removePerson, removeRoutine, removeSamples,
} from '../dayMutations';
import { dateLabel, localDate, offsetDay, weekdays } from '../dates';
import { type DayData, type RoutineVersion, type Timer, recordKey } from '../model';
import { sampleEvents, starterData } from '../sample';
import { startTimer } from '../timer';
import { buildTimeline, routineRecord } from '../timeline';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual('react') as typeof import('react');
  return {
    __esModule: true,
    default: { View: require('react-native').View },
    useSharedValue: (value: number) => useRef({ value }).current,
    useAnimatedStyle: (read: () => object) => read(),
    cancelAnimation: jest.fn(),
  };
});
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));
jest.mock('../calendarSource', () => ({ readEvents: jest.fn() }));
jest.mock('../glass', () => jest.requireActual('../glass.web'));
jest.mock('../motion', () => ({ ...jest.requireActual('../motion'), useLessMotion: () => true }));
jest.mock('../notifications', () => ({ askForTimerNotifications: jest.fn() }));
jest.mock('../useDayData', () => ({ useDayData: jest.fn() }));

const today = '2026-12-07';
const yesterday = offsetDay(today, -1);
const tomorrow = offsetDay(today, 1);
const morning: RoutineVersion['time'] = { mode: 'exact', minute: 425 };
const fields = { title: 'カーテンを開ける', kind: 'routine', time: morning } as const;

function routinesOn(data: DayData, day: string) {
  return buildTimeline(day, data, []).rows.filter(row => row.kind === 'routine');
}

function complete(data: DayData, day: string, id: string): DayData {
  const row = routinesOn(data, day).find(item => item.routineId === id);
  if (!row) throw new Error(`No routine ${id} on ${day}`);
  const record = { ...routineRecord(data, day, row), completedAt: localDate(day).getTime() };
  return { ...data, records: { ...data.records, [recordKey(day, id)]: record } };
}

test('本人を付け替え、本人の印を外す操作では本人がいなくならない', () => {
  const starting = starterData(today);
  const changed = editPerson(starting, 'mugi', { name: 'むぎ', color: '#376582', self: true });
  expect(changed.people.filter(person => person.self).map(person => person.id)).toEqual(['mugi']);
  const renamed = editPerson(changed, 'mugi', { name: '麦', color: '#285b45', self: false });
  expect(renamed.people.filter(person => person.self)).toMatchObject([{ id: 'mugi', name: '麦', color: '#285b45' }]);
  expect(starting.people.find(person => person.self)?.id).toBe('self');
  const added = addPerson(renamed, { name: 'はる', color: '#984859', self: true });
  expect(added.people.filter(person => person.self)).toMatchObject([{ name: 'はる' }]);
});

test('本人とカレンダーに割り当てた家族は消せない', () => {
  const data = starterData(today);
  expect(removePerson(data, 'self')).toBe(data);
  const assigned = { ...data, assignments: [{ calendarId: 'cal', name: '学校', personId: 'mugi' }] };
  expect(removePerson(assigned, 'mugi')).toBe(assigned);
  expect(removePerson(data, 'mugi').people.map(person => person.id)).toEqual(['self']);
});

test('繰り返しを登録すると今日開始の内容を持つ', () => {
  const initial = starterData(today);
  const data = addRoutine(initial, today, { ...fields, title: '窓を開ける', duration: 2, timer: 10 });
  const routine = data.routines.at(-1)!;
  expect(routine).toMatchObject({ sample: false });
  expect(latestRoutineVersion(data, routine.id)).toMatchObject({ startsOn: today, title: '窓を開ける', duration: 2, timer: 10 });
  expect(routinesOn(data, yesterday)).toHaveLength(0);
  expect(routinesOn(data, today).map(row => row.title)).toContain('窓を開ける');
});

test('同じ日に2回変更すると明日の内容が2回目の値で1行だけ残る', () => {
  const initial = starterData(today);
  const first = editRoutine(initial, today, 'curtains', { ...fields, title: '窓を開ける' });
  const second = editRoutine(first, today, 'curtains', { ...fields, title: '窓を少し開ける' });
  const tomorrowVersions = second.versions.filter(item => item.routineId === 'curtains' && item.startsOn === tomorrow);
  expect(tomorrowVersions).toHaveLength(1);
  expect(tomorrowVersions[0].title).toBe('窓を少し開ける');
  expect(latestRoutineVersion(second, 'curtains')).toEqual(tomorrowVersions[0]);
  expect(first.versions.at(-1)?.title).toBe('窓を開ける');
});

test('曜日を変更しても今日の完了と内容が残り、明日から新しい曜日で並ぶ', () => {
  const initial = complete(starterData(today), today, 'curtains');
  const changed = editRoutine(initial, today, 'curtains', {
    ...fields, title: '窓を開ける', weekdays: [localDate(tomorrow).getDay()], time: { mode: 'band', band: '朝' },
  });
  expect(routinesOn(changed, today).find(row => row.routineId === 'curtains')).toMatchObject({
    title: fields.title, time: fields.time, completedAt: localDate(today).getTime(),
  });
  expect(routinesOn(changed, tomorrow).find(row => row.routineId === 'curtains')).toMatchObject({
    title: '窓を開ける', time: { mode: 'band', band: '朝' }, completedAt: undefined,
  });
  expect(routinesOn(changed, offsetDay(tomorrow, 1)).map(row => row.routineId)).not.toContain('curtains');
  expect(routinesOn(changed, offsetDay(tomorrow, 7)).map(row => row.routineId)).toContain('curtains');
});

test('削除は昨日を終了日にし、記録のある過去と今日の行を残す', () => {
  const initial = complete(complete(starterData(yesterday), yesterday, 'curtains'), today, 'water');
  const changed = removeRoutine(removeRoutine(initial, today, 'curtains'), today, 'water');
  expect(changed.routines.find(row => row.id === 'curtains')?.endsOn).toBe(yesterday);
  expect(routinesOn(changed, yesterday).find(row => row.routineId === 'curtains')?.completedAt).toBe(localDate(yesterday).getTime());
  expect(routinesOn(changed, today).map(row => row.routineId)).not.toContain('curtains');
  expect(routinesOn(changed, today).find(row => row.routineId === 'water')?.completedAt).toBe(localDate(today).getTime());
  expect(routinesOn(changed, tomorrow).map(row => row.routineId)).not.toContain('water');
  expect(removeRoutine(changed, tomorrow, 'curtains')).toBe(changed);
});

test('同じ時間帯の繰り返しを並べ替えると過去、今日、明日の順序が変わる', () => {
  const initial = starterData(yesterday);
  const reordered = moveRoutine(initial, 'laundry', -1);
  for (const day of [yesterday, today, tomorrow]) {
    expect(routinesOn(reordered, day).map(row => row.routineId).slice(-2)).toEqual(['laundry', 'water']);
  }
  expect(moveRoutine(reordered, 'curtains', -1)).toBe(reordered);
  expect(routinesOn(moveRoutine(reordered, 'laundry', 1), yesterday).map(row => row.routineId).slice(-2))
    .toEqual(['water', 'laundry']);
});

const running = startTimer(yesterday, 'routine/curtains', 10, 'countdown', 10);
const timers: Timer[] = [
  running,
  { day: today, rowId: running.rowId, minutes: 10, mode: 'countdown', updatedAt: 10, status: 'paused', remainingMs: 1000 },
  { day: today, rowId: running.rowId, minutes: 10, mode: 'countdown', updatedAt: 10, status: 'finished' },
];
test.each(timers)('タイマーが $status のとき、変更・削除は対象のタイマーだけ待機に戻す', timer => {
  const initial = { ...starterData(yesterday), timer };
  expect(editRoutine(initial, today, 'curtains', fields).timer).toBeNull();
  expect(removeRoutine(initial, today, 'curtains').timer).toBeNull();
  expect(editRoutine(initial, today, 'water', fields).timer).toBe(timer);
  expect(removeRoutine(initial, today, 'water').timer).toBe(timer);
  expect(removeSamples(initial, today).timer).toBeNull();
});

test('見本の再登録は重複せず、削除しても記録のある繰り返しと持ち物の写しが残る', () => {
  const initial = starterData(yesterday);
  const noSamples = removeSamples(initial, yesterday);
  const added = insertSamples(noSamples, yesterday);
  expect(insertSamples(added, yesterday)).toBe(added);
  const sample = added.routines.find(item => item.sample && item.endsOn === undefined)!;
  const own = addRoutine(added, yesterday, { ...fields, title: '窓を開ける' });
  const personalItem = { id: 'wallet', title: '財布', order: 5, sample: false };
  const withPersonalItem = { ...own, bagItems: [...own.bagItems, personalItem] };
  const done = complete(withPersonalItem, today, sample.id);
  const events = sampleEvents(today, today);
  const bag = buildTimeline(today, done, events).rows.find(row => row.kind === 'bag')!;
  const record = { ...bag.record, items: bag.items, checked: [bag.items[0].id] };
  const saved = { ...done, bags: { [today]: record } };
  const oneEnded = added.routines.find(item => item.sample && item.endsOn === undefined && item.id !== sample.id)!;
  const beforeRemoval = removeRoutine(saved, yesterday, oneEnded.id);
  const removed = removeSamples(beforeRemoval, today);
  expect(removed.routines.find(item => item.id === oneEnded.id)?.endsOn).toBe(offsetDay(yesterday, -1));
  expect(removed.bagItems).toEqual([personalItem]);
  expect(hasSampleItems(removed)).toBe(false);
  expect(routinesOn(removed, today).find(item => item.routineId === sample.id)?.completedAt).toBe(localDate(today).getTime());
  expect(buildTimeline(today, removed, events).rows.find(row => row.kind === 'bag')).toMatchObject({ record, items: bag.items });
  const reinserted = insertSamples(removed, today);
  const routineIds = reinserted.routines.map(item => item.id);
  expect(new Set(routineIds).size).toBe(routineIds.length);
  expect(reinserted.bagItems.filter(item => item.sample).map(item => item.id)
    .some(id => initial.bagItems.some(item => item.id === id) || bag.items.some(item => item.id === id))).toBe(false);
  expect(routinesOn(reinserted, today).filter(item => item.completedAt !== undefined).map(item => item.routineId)).toEqual([sample.id]);
});

test('繰り返しと持ち物の片方だけでも見本が残っていれば再登録できない', () => {
  const initial = starterData(today);
  const onlyBagItems = { ...initial, routines: [], versions: [] };
  const onlyRoutines = { ...initial, bagItems: [] };
  expect(insertSamples(onlyBagItems, today)).toBe(onlyBagItems);
  expect(insertSamples(onlyRoutines, today)).toBe(onlyRoutines);
});

test('過去の日の時系列を表示していても書き込みは実際の今日を起点にする', () => {
  const selected = offsetDay(today, -3);
  const initial = starterData(selected);
  const displayed = routinesOn(initial, selected);
  const added = addRoutine(initial, today, { ...fields, title: '新しい項目' });
  const changed = editRoutine(added, today, displayed[0].routineId, { ...fields, title: '新しい題名' });
  const removed = removeRoutine(changed, today, 'water');
  expect(routinesOn(removed, selected)).toEqual(displayed);
  expect(added.versions.at(-1)?.startsOn).toBe(today);
  expect(latestRoutineVersion(removed, displayed[0].routineId)?.startsOn).toBe(tomorrow);
  expect(removed.routines.find(item => item.id === 'water')?.endsOn).toBe(yesterday);
});

test('見本の内容は入れた日から適用する', () => {
  const empty = { ...starterData(yesterday), routines: [], versions: [], bagItems: [] };
  const added = insertSamples(empty, today);
  expect(added.versions.length).toBeGreaterThan(0);
  expect(new Set(added.versions.map(version => version.startsOn))).toEqual(new Set([today]));
  expect(routinesOn(added, yesterday)).toHaveLength(0);
});

test('同じ日に見本を入れ直しても繰り返しと持ち物の番号を再利用しない', () => {
  const empty = removeSamples(starterData(today), today);
  const first = insertSamples(empty, today);
  const second = insertSamples(removeSamples(first, today), today);
  const earlierRoutineIds = new Set(first.routines.map(item => item.id));
  const earlierBagIds = new Set(first.bagItems.map(item => item.id));
  const activeRoutines = second.routines.filter(item => item.endsOn === undefined);
  expect(activeRoutines.length).toBeGreaterThan(0);
  expect(second.bagItems.length).toBeGreaterThan(0);
  expect(activeRoutines.filter(item => earlierRoutineIds.has(item.id))).toEqual([]);
  expect(second.bagItems.filter(item => earlierBagIds.has(item.id))).toEqual([]);
});

test('見本を一括で消しても自分で登録した繰り返しのタイマーは残る', () => {
  const initial = addRoutine(starterData(today), today, { ...fields, title: '窓を開ける', timer: 10 });
  const personalId = initial.routines.at(-1)!.id;
  const timer = startTimer(today, `routine/${personalId}`, 10, 'countdown', 10);
  const removed = removeSamples({ ...initial, timer }, today);
  expect(hasSampleItems(removed)).toBe(false);
  expect(removed.timer).toBe(timer);
  expect(routinesOn(removed, today).map(row => row.routineId)).toEqual([personalId]);
});

test('並べ替えでは途中の終了済みの繰り返しを飛ばして画面上の隣と入れ替える', () => {
  const initial = starterData(yesterday);
  const ended = { id: 'ended', order: 3, endsOn: yesterday, sample: false };
  const data = {
    ...initial,
    routines: [
      ...initial.routines.map(item => item.id === 'laundry' ? { ...item, order: 4 } : item),
      ended,
    ],
    versions: [...initial.versions, {
      ...fields, routineId: ended.id, startsOn: yesterday, time: { mode: 'band', band: '夜' } as const,
    }],
  };
  const eveningIds = (value: DayData, day: string) => routinesOn(value, day)
    .filter(row => row.time.mode === 'band' && row.time.band === '夜').map(row => row.routineId);
  expect(eveningIds(data, yesterday)).toEqual(['water', ended.id, 'laundry']);
  expect(eveningIds(data, today)).toEqual(['water', 'laundry']);
  const moved = moveRoutine(data, 'laundry', -1);
  expect(eveningIds(moved, today)).toEqual(['laundry', 'water']);
  expect(eveningIds(moved, yesterday)).toEqual(['laundry', ended.id, 'water']);
});

test('過去の日を選んで設定から曜日を保存すると実際の明日から変わる', async () => {
  const { JSDOM } = require('jsdom') as { JSDOM: new () => { window: Window & typeof globalThis } };
  const { window } = new JSDOM();
  const fixedDate = localDate(today).getTime();
  const clock = new Proxy(Date, {
    construct: (target, args) => Reflect.construct(target, args.length ? args : [fixedDate]),
  });
  const globals = {
    window, document: window.document, Node: window.Node, ShadowRoot: window.ShadowRoot,
    Date: clock, IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originalGlobals = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  try {
    await checkSettingsFromPastDay();
  } finally {
    window.close();
    for (const [key, descriptor] of originalGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}, 15_000);

async function checkSettingsFromPastDay() {
  const { default: DayScreen } = require('../DayScreen') as typeof import('../DayScreen');
  const { createRoot } = require('react-dom/client') as {
    createRoot: (container: HTMLElement) => { render: (node: ReactNode) => void; unmount: () => void };
  };
  const { useDayData } = jest.requireMock('../useDayData') as { useDayData: jest.Mock };
  const initial = complete(starterData(yesterday), today, 'curtains');
  let saved = initial;
  useDayData.mockImplementation((_today: string, selected: string) => {
    const [data, setData] = useState(initial);
    return {
      data, ready: true, schedule: { [selected]: [] }, calendars: { status: 'sample', calendars: [] },
      now: Date.now(), setError: jest.fn(),
      update: async (change: (previous: DayData) => DayData) => {
        saved = change(saved);
        setData(saved);
        return true;
      },
    };
  });

  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const press = async (label: string, inSheet = false) => {
    const scope = inSheet ? document.querySelector('[data-testid="sheet-panel"]') : container;
    const control = scope?.querySelector<HTMLElement>(`[role="button"][aria-label="${label}"]`);
    expect(control).toBeTruthy();
    await act(async () => { control!.click(); });
  };
  try {
    await act(async () => root.render(createElement(DayScreen)));
    await press('前の7日');
    await press(dateLabel(yesterday));
    expect(container.querySelector('[data-testid="selected-day"]')?.textContent).toBe(dateLabel(yesterday));
    await press('設定');
    await press('繰り返しの項目', true);
    await press(fields.title, true);
    await press(weekdays[localDate(today).getDay()], true);
    await press('保存', true);

    const version = latestRoutineVersion(saved, 'curtains');
    expect(version?.startsOn).toBe(tomorrow);
    expect(version?.weekdays).toEqual(weekdays.map((_, day) => day).filter(day => day !== localDate(today).getDay()));
    expect(routinesOn(saved, today).find(row => row.routineId === 'curtains')?.completedAt).toBe(localDate(today).getTime());
  } finally {
    await act(async () => root.unmount());
    container.remove();
    useDayData.mockReset();
  }
}
