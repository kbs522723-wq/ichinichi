import { act, createElement, type ReactNode, useMemo, useState } from 'react';
import { listCalendars, readEvents, type CalendarList, type ReadCalendarEvent } from '../calendarSource';
import {
  addBagItem, moveBagItem, removeBagItem, setBagLeadMinutes,
  addDayItem, addPerson, addRoutine, assignCalendar, changeBagEvent, changeRoutineForDay, editDayItem, editPerson, editRoutine,
  dayItemCopyCandidates, makeDayItemDraft, hasSampleItems, insertSamples, latestRoutineVersion, moveRoutine, newDayItemId, removeDayItem, removePerson, removeRoutine,
  removeSamples, setBagSkipped, timelineEntryOptions, toggleCompletion, unassignCalendar,
  type DayItemFields,
} from '../dayMutations';
import { dateLabel, localDate, offsetDay, weekdays } from '../dates';
import { type DayData, type DayItem, type RoutineVersion, type Timer, recordKey } from '../model';
import { askForTimerNotifications, cancelAllReservations, dismissDelivered, timerNotifications } from '../notifications';
import { clearedData, demoData, sampleEvents, starterData } from '../sample';
import { clearData, compactAfterClear, loadData, saveData } from '../storage';
import { pauseTimer, startTimer } from '../timer';
import { buildTimeline, dayItemRowId, getTimerName, routineRecord } from '../timeline';

jest.mock('react-native', () => {
  const native = jest.requireActual('react-native-web');
  return {
    ...native, Linking: { openSettings: jest.fn() },
    Modal: jest.fn(props => jest.requireActual('react').createElement(native.Modal, props)),
  };
});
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
jest.mock('../calendarSource', () => ({ listCalendars: jest.fn(), readEvents: jest.fn() }));
jest.mock('../glass', () => jest.requireActual('../glass.web'));
jest.mock('../motion', () => ({ ...jest.requireActual('../motion'), useLessMotion: () => true }));
jest.mock('../notifications', () => ({
  askForTimerNotifications: jest.fn(), installNotificationHandler: jest.fn(),
  cancelAllReservations: jest.fn(), dismissDelivered: jest.fn(),
  timerNotifications: { identifiers: jest.fn(async () => []), cancel: jest.fn(), allowed: jest.fn(), schedule: jest.fn() },
}));
jest.mock('../storage', () => ({ loadData: jest.fn(), saveData: jest.fn(), clearData: jest.fn(), compactAfterClear: jest.fn() }));
jest.mock('../TimePicker', () => jest.requireActual('../TimePicker.tsx'));
jest.mock('../useDayData', () => ({ useDayData: jest.fn() }));

const today = '2026-12-07';
const yesterday = offsetDay(today, -1);
const tomorrow = offsetDay(today, 1);
const morning: RoutineVersion['time'] = { mode: 'exact', minute: 425 };
const fields = { title: 'カーテンを開ける', kind: 'routine', time: morning } as const;

const calendar = { id: 'cal/1', name: '外出' };
function outing(day: string, hour: number, id = 'outing'): ReadCalendarEvent {
  const start = localDate(day);
  start.setHours(hour);
  return { id: `${calendar.id}/${id}`, title: '外出', calendarId: calendar.id, personId: 'self',
    start: start.getTime(), end: start.getTime() + 3_600_000, allDay: false };
}

test('基準の予定が消えてから保存してもシートを開いた日・行の時刻・基準の時刻を写す', () => {
  const data = demoData(today);
  const opened = buildTimeline(tomorrow, data, [outing(tomorrow, 12)]).rows.find(row => row.kind === 'routine' && row.basis !== undefined);
  if (opened?.kind !== 'routine') throw new Error('Expected a relative routine');
  expect(opened.basis).toBe(720);
  expect(routinesOn(data, tomorrow).some(row => row.id === opened.id)).toBe(false);
  const saved = changeRoutineForDay(data, tomorrow, opened, { note: '出発前に' });
  const key = recordKey(tomorrow, opened.routineId);
  expect(saved.records[key]).toMatchObject({ day: tomorrow, fixedTime: opened.time, fixedBasis: 720, change: { note: '出発前に' } });
  expect(saved.records[recordKey(today, opened.routineId)]).toBeUndefined();
  expect(routinesOn(saved, tomorrow).find(row => row.id === opened.id)).toMatchObject({ time: opened.time, basis: 720 });
  const latest = toggleCompletion(saved, tomorrow, opened, 100);
  const skipped = changeRoutineForDay(latest, tomorrow, opened, {}, true);
  const restored = changeRoutineForDay(skipped, tomorrow, opened, {}, false);
  expect(restored.records[key]).toEqual({ ...saved.records[key], completedAt: 100, skipped: false });
});

function expectedIdleTimer({ day, rowId, mode, minutes }: Timer, updatedAt?: number) {
  return { day, rowId, mode, minutes, status: 'idle', updatedAt: updatedAt ?? expect.any(Number) };
}

test('この日だけ休むと同じ日かつ同じ行のタイマーだけが待機に戻る', () => {
  const data = demoData(today);
  const row = routinesOn(data, today)[0];
  for (const [day, rowId] of [[today, row.id], [tomorrow, row.id], [today, 'routine/other']]) {
    const timer = startTimer(day, rowId, 10, 'countdown', 0);
    const previous = { ...data, timer };
    expect(changeRoutineForDay(previous, today, row, { note: '支度' }).timer).toBe(timer);
    const afterSkip = changeRoutineForDay(previous, today, row, {}, true).timer;
    if (day === today && rowId === row.id) {
      expect(afterSkip).toStrictEqual(expectedIdleTimer(timer));
    } else {
      expect(afterSkip).toBe(timer);
    }
  }
});

test('品物は名前の前後の空白を除いて末尾に足し、指定した番号で消す', () => {
  const data = demoData(today);
  const added = addBagItem(data, 'wallet', '　財布 ');
  const wallet = { id: 'wallet', title: '財布', order: 5, sample: false };
  expect(added.bagItems).toEqual([...data.bagItems, wallet]);
  expect(addBagItem(added, 'wallet', '財布')).toBe(added);
  expect(removeBagItem(added, 'wallet').bagItems).toEqual(data.bagItems);
});

test('品物は表示順で上へ・下へ動かし、端の移動と空の名前では変更しない', () => {
  const a = { id: 'a', title: '鍵', order: 2, sample: true };
  const b = { id: 'b', title: '財布', order: 7, sample: false };
  const data = { ...demoData(today), bagItems: [b, a] };
  expect(addBagItem(data, 'c', '　 ')).toBe(data);
  expect(moveBagItem(data, 'a', -1)).toBe(data);
  expect(moveBagItem(data, 'b', 1)).toBe(data);
  const up = moveBagItem(data, 'b', -1);
  expect(up.bagItems).toEqual([{ ...b, order: 0 }, { ...a, order: 1 }]);
  expect(moveBagItem(up, 'b', 1).bagItems).toEqual([{ ...a, order: 0 }, { ...b, order: 1 }]);
  expect(data.bagItems.map(item => item.order)).toEqual([7, 2]);
});

test('持ち物の非表示と復元はシートを開いた日の記録だけを変え、最新のチェックも保つ', () => {
  const data = demoData(today);
  const row = buildTimeline(tomorrow, data, [outing(tomorrow, 14)]).rows.find(row => row.kind === 'bag')!;
  const hidden = setBagSkipped(data, tomorrow, row, true);
  expect(hidden.bags[tomorrow]).toEqual({ ...row.record, skipped: true });
  const latest = { ...hidden.bags[tomorrow], items: row.items, checked: [row.items[0].id], completedAt: 100 };
  const restored = setBagSkipped({ ...hidden, bags: { ...hidden.bags, [tomorrow]: latest } }, tomorrow, row, false);
  expect(restored.bags[tomorrow]).toEqual({ ...latest, skipped: false });
  expect(restored.bags[today]).toBe(data.bags[today]);
});

test('付け替えはそのときの設定で時刻を写し、品物の写し・チェック・完了を外す', () => {
  const data = demoData(today);
  const events = sampleEvents(today, today);
  const bag = buildTimeline(today, data, events).rows.find(row => row.kind === 'bag')!;
  const record = { ...bag.record, items: bag.items, checked: bag.items.map(item => item.id), completedAt: 100 };
  const before = setBagLeadMinutes({ ...data, bags: { [today]: record } }, 30);
  const market = events.find(event => event.title === '青空市へ行く')!;
  const changed = changeBagEvent(before, today, market.id, events);
  expect(changed.bags[today]).toEqual({
    day: today, event: { id: market.id, title: market.title, minute: 870 },
    fixedTime: { mode: 'exact', minute: 840 }, checked: [],
  });
  expect(buildTimeline(today, setBagLeadMinutes(changed, 0), events).rows.find(row => row.kind === 'bag'))
    .toMatchObject({ time: { mode: 'exact', minute: 840 }, items: data.bagItems });
});

test('持ち物の付け替えは再読した開始時刻を使い、保存時に本人の予定から外れていたら書かない', () => {
  const data = assignCalendar(demoData(today), calendar, 'self');
  const displayed = outing(tomorrow, 12);
  const moved = outing(tomorrow, 13);
  const earlier = changeBagEvent(data, tomorrow, displayed.id, [displayed]);
  const saved = changeBagEvent(earlier, tomorrow, displayed.id, [moved]);
  expect(saved.bags[tomorrow]).toMatchObject({ event: { id: displayed.id, minute: 780 }, fixedTime: { minute: 770 } });
  expect(saved.bags[today]).toBe(data.bags[today]);
  const ownerChanged = editPerson(saved, 'mugi', { name: 'むぎ', color: '#376582', self: true });
  for (const latest of [ownerChanged, assignCalendar(saved, calendar, 'mugi'), unassignCalendar(saved, calendar.id)]) {
    expect(changeBagEvent(latest, tomorrow, displayed.id, [moved])).toBe(latest);
  }
  for (const events of [[], [{ ...moved, allDay: true }], [outing(today, 12)]]) {
    expect(changeBagEvent(saved, tomorrow, displayed.id, events)).toBe(saved);
  }
  const sample = { ...moved, calendarId: undefined };
  expect(changeBagEvent(data, tomorrow, sample.id, [sample]).bags[tomorrow]).toEqual(saved.bags[tomorrow]);
  expect(changeBagEvent(ownerChanged, tomorrow, sample.id, [sample])).toBe(ownerChanged);
});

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
  const starting = demoData(today);
  const changed = editPerson(starting, 'mugi', { name: 'むぎ', color: '#376582', self: true });
  expect(changed.people.filter(person => person.self).map(person => person.id)).toEqual(['mugi']);
  const renamed = editPerson(changed, 'mugi', { name: '麦', color: '#285b45', self: false });
  expect(renamed.people.filter(person => person.self)).toMatchObject([{ id: 'mugi', name: '麦', color: '#285b45' }]);
  expect(starting.people.find(person => person.self)?.id).toBe('self');
  const added = addPerson(renamed, { name: 'はる', color: '#984859', self: true });
  expect(added.people.filter(person => person.self)).toMatchObject([{ name: 'はる' }]);
});

const itemFields = { title: '試しの項目', kind: 'routine', time: { mode: 'exact', minute: 425 }, timer: 10 } as const;

test('写す先の日と空の題名を除き、新しい日から同じ日は時刻順に候補を並べる', () => {
  const base: DayItem = { ...itemFields, day: yesterday, order: 0, id: 'early' };
  const dayItems: DayData['dayItems'] = {
    older: { ...base, day: offsetDay(yesterday, -1), title: '買い物', id: 'older' },
    noon: { ...base, time: { mode: 'approx', minute: 720 }, title: '食事', id: 'noon' },
    here: { ...base, day: today, title: '今日だけ', id: 'here' },
    blank: { ...base, title: '　 ', id: 'blank' },
    band: { ...base, time: { mode: 'band', band: '朝' }, title: '散歩', id: 'band' },
    early: base,
    future: { ...base, day: tomorrow, title: '通院', id: 'future' },
  };
  expect(dayItemCopyCandidates(dayItems, today).map(item => item.id)).toEqual(['future', 'early', 'band', 'noon', 'older']);
  expect(dayItemCopyCandidates({ here: dayItems.here, blank: dayItems.blank }, today)).toEqual([]);
});

test('前後の空白を除いた題名と種類が同じなら最新の1件を残す', () => {
  const latest: DayItem = { ...itemFields, day: today, id: 'latest', order: 1, title: '　読書 ' };
  const dayItems: DayData['dayItems'] = {
    latest,
    early: { ...latest, id: 'early', title: '読書', time: { mode: 'exact', minute: 400 } },
    otherKind: { ...latest, id: 'otherKind', title: '読書', kind: 'chore', order: 2 },
    old: { ...latest, id: 'old', title: '読書', day: yesterday },
    sameTime: { ...latest, id: 'sameTime', title: '読書', order: 0 },
  };
  expect(dayItemCopyCandidates(dayItems, tomorrow).map(item => item.id)).toEqual(['latest', 'otherKind']);
});

test('重複を除いた候補を表示順に30件まで返す', () => {
  const dayItems: DayData['dayItems'] = {};
  for (let i = 32; i >= 0; i--) {
    const id = String(i);
    dayItems[id] = { ...itemFields, day: yesterday, id, title: `用事${i}`, order: i };
  }
  dayItems.duplicate = { ...dayItems['0'], id: 'duplicate', day: offsetDay(yesterday, -1) };
  expect(dayItemCopyCandidates(dayItems, today).map(item => item.id)).toEqual(Array.from({ length: 30 }, (_, i) => String(i)));
});

test('写した下書きには入力6項目だけが入り、元の日付・id・並び順・完了は入らない', () => {
  const editable = { ...itemFields, duration: 25, note: '返す本を選ぶ' };
  const source = { ...editable, id: 'book', day: yesterday, order: 7, completedAt: 42 };
  const draft = makeDayItemDraft(source);
  expect(draft).toStrictEqual(editable);
  expect(draft.time).not.toBe(source.time);
});

test('対象の題名・時刻・メモをその日だけ変えても終了が残る', () => {
  const data = addDayItem(demoData(today), today, 'book', itemFields);
  const row = routinesOn(data, today)[0];
  const change = { title: '夕方の支度', time: { mode: 'band', band: '夜' }, note: '本を用意する' } as const;
  const finished = { day: today, rowId: row.id, minutes: 10, mode: 'countdown', status: 'finished', updatedAt: 100 } as const;
  const routine = changeRoutineForDay({ ...data, timer: finished }, today, row, change);
  expect(routine.records[recordKey(today, row.routineId)].change).toEqual(change);
  expect(routine.timer).toBe(finished);

  const itemTimer = { ...finished, rowId: dayItemRowId('book') };
  const item = editDayItem({ ...data, timer: itemTimer }, today, 'book', { ...itemFields, ...change });
  expect(item.dayItems.book).toMatchObject(change);
  expect(item.timer).toBe(itemTimer);
});

test('選んだ日の末尾にだけ追加し、他の日に登録した項目とも番号が重ならない', () => {
  const data = [yesterday, today, tomorrow, today].reduce((previous, day, index) =>
    addDayItem(previous, day, `test-item-${index}`, itemFields), demoData(today));
  const items = Object.values(data.dayItems);
  expect(items.map(item => [item.day, item.order])).toEqual([[yesterday, 0], [today, 0], [tomorrow, 0], [today, 1]]);
  expect(new Set(items.map(item => item.id)).size).toBe(4);
});

test('同じ時刻に追加・削除・別の日へ追加しても番号の再利用で古い書き込みが当たらない', () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(localDate(today).getTime());
  try {
    const firstId = newDayItemId();
    const first = addDayItem(demoData(today), today, firstId, itemFields);
    const empty = removeDayItem(first, today, firstId);
    const secondId = newDayItemId();
    const second = addDayItem(empty, tomorrow, secondId, itemFields);
    expect(secondId).not.toBe(firstId);
    expect(Object.keys(second.dayItems)).toEqual([secondId]);
    expect(editDayItem(second, today, firstId, { ...itemFields, title: '古い編集' })).toBe(second);
    expect(removeDayItem(second, today, firstId)).toBe(second);
  } finally {
    now.mockRestore();
  }
});

test('日付の異なる編集と削除は当該番号の項目にもタイマーにも触れない', () => {
  const id = 'item-1';
  const added = addDayItem(demoData(today), today, id, itemFields);
  const data = { ...added, timer: startTimer(today, dayItemRowId(id), 10, 'countdown', 10) };
  expect(editDayItem(data, tomorrow, id, { ...itemFields, timer: undefined })).toBe(data);
  expect(removeDayItem(data, tomorrow, id)).toBe(data);
});

test('編集・完了・削除では指定した項目だけを書き換える', () => {
  const initial = complete(demoData(today), today, 'curtains');
  const data = addDayItem(addDayItem(initial, tomorrow, 'item-1', itemFields), today, 'item-2', itemFields);
  const [other, item] = Object.values(data.dayItems);
  const row = buildTimeline(today, data, []).rows.find(row => row.kind === 'dayItem')!;
  expect(row.kind).toBe('dayItem');
  if (row.kind !== 'dayItem') throw new Error('Expected a day item');
  const fields: DayItemFields = {
    title: '試しの項目を変更', kind: 'chore', time: { mode: 'approx', minute: 655 },
    duration: 8, timer: 20, note: '試しのメモ',
  };
  const completed = toggleCompletion(data, today, row, 100);
  expect(completed.dayItems[item.id]).toEqual({ ...item, completedAt: 100 });
  const edited = editDayItem(completed, today, item.id, fields);
  expect(edited.dayItems[item.id]).toEqual({ ...item, ...fields, completedAt: 100 });
  const cleared = toggleCompletion(edited, today, row, 200);
  expect(cleared.dayItems[item.id]).toEqual({ ...item, ...fields });
  const removed = removeDayItem(cleared, today, item.id);
  expect(removed.dayItems).toEqual({ [other.id]: other });
  for (const result of [completed, edited, cleared, removed]) {
    expect(result.dayItems[other.id]).toBe(other);
    expect(result.routines).toBe(initial.routines);
    expect(result.versions).toBe(initial.versions);
    expect(result.records).toBe(initial.records);
  }
  expect(toggleCompletion(removed, today, row, 300)).toBe(removed);
});

test('削除・完了・タイマーなしへの編集は対象のタイマーを同じ書き込みで待機にする', () => {
  const data = addDayItem(addDayItem(demoData(today), today, 'item-1', itemFields), tomorrow, 'item-2', itemFields);
  const [item, other] = Object.values(data.dayItems);
  const row = buildTimeline(today, data, []).rows.find(row => row.kind === 'dayItem')!;
  if (row.kind !== 'dayItem') throw new Error('Expected a day item');
  const timer = startTimer(today, dayItemRowId(item.id), 10, 'countdown', 10);
  const inProgress = { ...data, timer };
  expect(removeDayItem(inProgress, today, item.id).timer).toStrictEqual(expectedIdleTimer(timer));
  expect(toggleCompletion(inProgress, today, row, 100).timer).toStrictEqual(expectedIdleTimer(timer, 100));
  const edited = editDayItem(inProgress, today, item.id, {
    title: item.title, kind: item.kind, time: { mode: 'band', band: '昼' },
  });
  expect(edited.timer).toStrictEqual(expectedIdleTimer(timer));
  expect(edited.dayItems[item.id].timer).toBeUndefined();
  expect(editDayItem(inProgress, today, item.id, { ...itemFields, note: '試しのメモ' }).timer).toBe(timer);
  const anotherTimer = startTimer(tomorrow, dayItemRowId(other.id), 10, 'countdown', 10);
  const otherInProgress = { ...data, timer: anotherTimer };
  expect(removeDayItem(otherInProgress, today, item.id).timer).toBe(anotherTimer);
  expect(toggleCompletion(otherInProgress, today, row, 100).timer).toBe(anotherTimer);
  expect(editDayItem(otherInProgress, today, item.id, { ...itemFields, timer: undefined }).timer).toBe(anotherTimer);
});

test('同じ表示行から続けて2回押しても保存時の値から反転し、元の完了状態に戻る', () => {
  const data = addDayItem(demoData(today), today, 'item-1', itemFields);
  const rows = buildTimeline(today, data, []).rows.filter(row => row.kind === 'routine' || row.kind === 'prep' || row.kind === 'dayItem');
  expect(new Set(rows.map(row => row.kind))).toEqual(new Set(['routine', 'prep', 'dayItem']));
  for (const row of rows) {
    const completion = (value: DayData) => buildTimeline(today, value, []).rows.find(item => item.id === row.id);
    const queued = [100, 200].map(at => (previous: DayData) => toggleCompletion(previous, today, row, at));
    const once = queued[0](data);
    const twice = queued[1](once);
    expect(completion(once)).toMatchObject({ completedAt: 100 });
    expect(completion(twice)).toMatchObject({ completedAt: undefined });
  }
});

test('時系列の追加入口は終了していない繰り返しと残っている見本で出し分ける', () => {
  const active = demoData(today);
  const ended = { ...active, routines: active.routines.map(item => ({ ...item, endsOn: yesterday })) };
  expect(timelineEntryOptions(active)).toEqual({ showRoutineRegistration: false, showSamples: false });
  expect(timelineEntryOptions(ended)).toEqual({ showRoutineRegistration: true, showSamples: false });
  expect(timelineEntryOptions({ ...ended, bagItems: [] })).toEqual({ showRoutineRegistration: true, showSamples: true });
});

test('本人とカレンダーに割り当てた家族は消せない', () => {
  const data = demoData(today);
  expect(removePerson(data, 'self')).toBe(data);
  const assigned = { ...data, assignments: [{ calendarId: 'cal', name: '学校', personId: 'mugi' }] };
  expect(removePerson(assigned, 'mugi')).toBe(assigned);
  expect(removePerson(data, 'mugi').people.map(person => person.id)).toEqual(['self']);
});

test('繰り返しを登録すると今日開始の内容を持つ', () => {
  const initial = demoData(today);
  const data = addRoutine(initial, today, { ...fields, title: '窓を開ける', duration: 2, timer: 10 });
  const routine = data.routines.at(-1)!;
  expect(routine).toMatchObject({ sample: false });
  expect(latestRoutineVersion(data, routine.id)).toMatchObject({ startsOn: today, title: '窓を開ける', duration: 2, timer: 10 });
  expect(routinesOn(data, yesterday)).toHaveLength(0);
  expect(routinesOn(data, today).map(row => row.title)).toContain('窓を開ける');
});

test('同じ日に2回変更すると明日の内容が2回目の値で1行だけ残る', () => {
  const initial = demoData(today);
  const first = editRoutine(initial, today, 'curtains', { ...fields, title: '窓を開ける' });
  const second = editRoutine(first, today, 'curtains', { ...fields, title: '窓を少し開ける' });
  const tomorrowVersions = second.versions.filter(item => item.routineId === 'curtains' && item.startsOn === tomorrow);
  expect(tomorrowVersions).toHaveLength(1);
  expect(tomorrowVersions[0].title).toBe('窓を少し開ける');
  expect(latestRoutineVersion(second, 'curtains')).toEqual(tomorrowVersions[0]);
  expect(first.versions.at(-1)?.title).toBe('窓を開ける');
});

test('曜日を変更しても今日の完了と内容が残り、明日から新しい曜日で並ぶ', () => {
  const initial = complete(demoData(today), today, 'curtains');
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
  const initial = complete(complete(demoData(yesterday), yesterday, 'curtains'), today, 'water');
  const changed = removeRoutine(removeRoutine(initial, today, 'curtains'), today, 'water');
  expect(changed.routines.find(row => row.id === 'curtains')?.endsOn).toBe(yesterday);
  expect(routinesOn(changed, yesterday).find(row => row.routineId === 'curtains')?.completedAt).toBe(localDate(yesterday).getTime());
  expect(routinesOn(changed, today).map(row => row.routineId)).not.toContain('curtains');
  expect(routinesOn(changed, today).find(row => row.routineId === 'water')?.completedAt).toBe(localDate(today).getTime());
  expect(routinesOn(changed, tomorrow).map(row => row.routineId)).not.toContain('water');
  expect(removeRoutine(changed, tomorrow, 'curtains')).toBe(changed);
});

test('同じ時間帯の繰り返しを並べ替えると過去、今日、明日の順序が変わる', () => {
  const initial = demoData(yesterday);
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
  const initial = { ...demoData(yesterday), timer };
  expect(editRoutine(initial, today, 'curtains', fields).timer).toStrictEqual(expectedIdleTimer(timer));
  expect(removeRoutine(initial, today, 'curtains').timer).toStrictEqual(expectedIdleTimer(timer));
  expect(editRoutine(initial, today, 'water', fields).timer).toBe(timer);
  expect(removeRoutine(initial, today, 'water').timer).toBe(timer);
  expect(removeSamples(initial, today).timer).toStrictEqual(expectedIdleTimer(timer));
});

test('見本の再登録は重複せず、削除しても記録のある繰り返しと持ち物の写しが残る', () => {
  const initial = demoData(yesterday);
  const noSamples = removeSamples(initial, yesterday);
  const added = insertSamples(noSamples, yesterday);
  expect(insertSamples(added, yesterday)).toBe(added);
  const sample = added.routines.find(item => item.sample && item.endsOn === undefined)!;
  const own = addRoutine(added, yesterday, { ...fields, title: '窓を開ける' });
  const personalItem = { id: 'wallet', title: '財布', order: 5, sample: false };
  const withPersonalItem = addBagItem(own, personalItem.id, personalItem.title);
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
  const initial = demoData(today);
  const onlyBagItems = { ...initial, routines: [], versions: [] };
  const onlyRoutines = { ...initial, bagItems: [] };
  expect(insertSamples(onlyBagItems, today)).toBe(onlyBagItems);
  expect(insertSamples(onlyRoutines, today)).toBe(onlyRoutines);
});

test('過去の日の時系列を表示していても書き込みは実際の今日を起点にする', () => {
  const selected = offsetDay(today, -3);
  const initial = demoData(selected);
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
  const empty = { ...demoData(yesterday), routines: [], versions: [], bagItems: [] };
  const added = insertSamples(empty, today);
  expect(added.versions.length).toBeGreaterThan(0);
  expect(new Set(added.versions.map(version => version.startsOn))).toEqual(new Set([today]));
  expect(routinesOn(added, yesterday)).toHaveLength(0);
});

test('同じ日に見本を入れ直しても繰り返しと持ち物の番号を再利用しない', () => {
  const empty = removeSamples(demoData(today), today);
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
  const initial = addRoutine(demoData(today), today, { ...fields, title: '窓を開ける', timer: 10 });
  const personalId = initial.routines.at(-1)!.id;
  const timer = startTimer(today, `routine/${personalId}`, 10, 'countdown', 10);
  const removed = removeSamples({ ...initial, timer }, today);
  expect(hasSampleItems(removed)).toBe(false);
  expect(removed.timer).toBe(timer);
  expect(routinesOn(removed, today).map(row => row.routineId)).toEqual([personalId]);
});

test('並べ替えでは途中の終了済みの繰り返しを飛ばして画面上の隣と入れ替える', () => {
  const initial = demoData(yesterday);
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

const firstTitle = '試しの項目1';
const secondTitle = '試しの項目2';

function existingData(day: string): DayData {
  const data = demoData(day);
  return { ...data, settings: { ...data.settings, onboardingComplete: true } };
}

function twoDayItems() {
  const data = addDayItem(existingData(today), today, 'item-1', { ...itemFields, title: firstTitle });
  return addDayItem(data, today, 'item-2', { ...itemFields, title: secondTitle });
}

function itemRow(container: HTMLElement, id: string) {
  const row = container.querySelector<HTMLElement>(`[data-testid="row-${dayItemRowId(id)}"]`);
  if (!row) throw new Error(`項目が見つかりません: ${id}`);
  return row;
}

function button(scope: Element, label: string) {
  const control = scope.querySelector<HTMLElement>(`[role="button"][aria-label="${label}"]`);
  if (!control) throw new Error(`ボタンが見つかりません: ${label}`);
  return control;
}

async function pressIn(scope: Element, label: string) {
  await act(async () => { button(scope, label).click(); });
}

function delayedSave() {
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  return { beforeSave: () => waiting, finish: () => act(async () => { finish(); }) };
}

describe('日画面のシート', () => {
  let harness: ReturnType<typeof createDayScreenHarness>;
  beforeAll(() => { harness = createDayScreenHarness(); }, 60_000);
  afterAll(() => harness?.dispose());

  function prepareClear(currentDay: () => string = () => today) {
    const actual = jest.requireActual<typeof import('../useDayData')>('../useDayData').useDayData;
    const hook = jest.mocked(jest.requireMock<typeof import('../useDayData')>('../useDayData').useDayData);
    hook.mockImplementation((_today, selected, days) => actual(currentDay(), selected, days));
    jest.mocked(loadData).mockResolvedValue(twoDayItems());
    jest.mocked(clearData).mockReset().mockResolvedValue(clearedData());
    jest.mocked(saveData).mockReset().mockResolvedValue(undefined);
    jest.mocked(listCalendars).mockResolvedValue({ status: 'sample', calendars: [] });
    jest.mocked(readEvents).mockResolvedValue([]);
    jest.mocked(cancelAllReservations).mockReset().mockResolvedValue(undefined);
    jest.mocked(dismissDelivered).mockReset().mockResolvedValue(undefined);
    jest.mocked(compactAfterClear).mockReset().mockResolvedValue(undefined);
    jest.mocked(timerNotifications.identifiers).mockReset().mockResolvedValue([]);
    jest.mocked(timerNotifications.cancel).mockReset().mockResolvedValue(undefined);
    jest.mocked(timerNotifications.allowed).mockReset().mockResolvedValue(false);
    jest.mocked(timerNotifications.schedule).mockReset().mockResolvedValue(undefined);
    return () => hook.mock.results[hook.mock.results.length - 1].value as ReturnType<typeof actual>;
  }

  test('読み込み中は消去を受け付けず、消去の順番待ちから通知完了まで update は保存に届かない', async () => {
    const state = prepareClear();
    const loading = delayedSave();
    jest.mocked(loadData).mockImplementationOnce(async () => { await loading.beforeSave(); return twoDayItems(); });
    const writing = delayedSave();
    jest.mocked(saveData).mockImplementationOnce(writing.beforeSave);
    const notifying = delayedSave();
    jest.mocked(dismissDelivered).mockImplementationOnce(notifying.beforeSave);
    jest.mocked(listCalendars).mockRejectedValueOnce(new Error('Injected calendar failure'));
    await harness.render(async () => {
      expect(await state().clearAll()).toBe('reading');
      expect(clearData).not.toHaveBeenCalled();
      await loading.finish();
      expect(state().error).toBe('カレンダーを読み込めませんでした');
      await act(() => state().setError('変更を保存できませんでした'));
      let clearing!: ReturnType<ReturnType<typeof state>['clearAll']>;
      const unwanted = jest.fn((data: DayData) => data);
      await act(async () => {
        void state().update(data => ({ ...data, people: [] }), true);
        clearing = state().clearAll();
        expect(await state().update(unwanted, true)).toBe(false);
      });
      expect(clearData).not.toHaveBeenCalled();
      expect(cancelAllReservations).not.toHaveBeenCalled();
      await writing.finish();
      expect(clearData).toHaveBeenCalledTimes(1);
      expect(cancelAllReservations).toHaveBeenCalledTimes(1);
      expect(state().data).toStrictEqual(clearedData());
      expect(state().error).toBe('');
      expect(await state().clearAll()).toBe('failed');
      expect(await state().update(unwanted, true)).toBe(false);
      await notifying.finish();
      expect(await clearing).toBe('cleared');
      expect(unwanted).not.toHaveBeenCalled();
      expect(saveData).toHaveBeenCalledTimes(1);
      await act(async () => {
        expect(await state().update(data => {
          expect(data).toStrictEqual(clearedData());
          return data;
        })).toBe(true);
      });
    });
  });

  test.each([
    { cancelled: false, dismissed: true, cancelFails: false, error: '' },
    { cancelled: false, dismissed: true, cancelFails: true, error: '通知を取り消せませんでした' },
    { cancelled: false, dismissed: true, cancelFails: false, otherId: 'probe-example', error: '' },
    { cancelled: true, dismissed: false, cancelFails: false, error: '通知を取り消せませんでした' },
  ])('通知の全消去後に失敗があれば個別に照合し、残る失敗だけを知らせる %j', async outcome => {
    const state = prepareClear();
    await harness.render(async () => {
      const ids = new Set(outcome.cancelled ? [] : ['timer-example', 'ichinichi-timer-example']);
      if (outcome.otherId) ids.add(outcome.otherId);
      if (!outcome.cancelled) jest.mocked(cancelAllReservations).mockRejectedValue(new Error('bulk cancel failed'));
      if (!outcome.dismissed) jest.mocked(dismissDelivered).mockRejectedValue(new Error('dismiss failed'));
      jest.mocked(timerNotifications.identifiers).mockClear().mockImplementation(async () => [...ids]);
      jest.mocked(timerNotifications.cancel).mockImplementation(async id => {
        if (id === 'timer-example' && outcome.cancelFails) throw new Error('cancel failed');
        ids.delete(id);
      });
      await act(async () => { await state().clearAll(); });
      expect(jest.mocked(timerNotifications.cancel).mock.calls.flat()).toEqual(
        outcome.cancelled ? [] : ['timer-example', 'ichinichi-timer-example',
          ...(outcome.cancelFails ? ['timer-example'] : []), ...(outcome.otherId ? [outcome.otherId] : [])],
      );
      expect([...ids]).toEqual(outcome.cancelFails ? ['timer-example'] : []);
      expect(state().error).toBe(outcome.error);
      expect(state().data).toStrictEqual(clearedData());
    });
  });

  test('全消去は保存、全予約、照合、残った全識別子、配信済み通知、ファイル整理の順で行う', async () => {
    const state = prepareClear();
    await harness.render(async () => {
      const calls: string[] = [];
      const ids = new Set(['timer-old', 'ichinichi-timer-old', 'other']);
      jest.mocked(clearData).mockImplementation(async () => { calls.push('commit'); return clearedData(); });
      jest.mocked(cancelAllReservations).mockImplementation(async () => { calls.push('all'); throw new Error('bulk failed'); });
      jest.mocked(timerNotifications.identifiers).mockImplementation(async () => [...ids]);
      jest.mocked(timerNotifications.cancel).mockImplementation(async id => {
        calls.push(id);
        if (id === 'timer-old' && calls.filter(call => call === id).length === 1) throw new Error('retry');
        ids.delete(id);
      });
      jest.mocked(dismissDelivered).mockImplementation(async () => { calls.push('dismiss'); });
      jest.mocked(compactAfterClear).mockImplementation(async () => { calls.push('compact'); });
      await act(async () => { await state().clearAll(); });
      expect(calls).toEqual(['commit', 'all', 'timer-old', 'ichinichi-timer-old', 'timer-old', 'other', 'dismiss', 'compact']);
      expect([...ids]).toEqual([]);
      expect(state().error).toBe('');
    });
  });

  test.each([
    [true, false, '通知を取り消せませんでした'],
    [false, true, '通知を予約できませんでした'],
    [true, true, '通知を予約できませんでした'],
  ] as const)('照合のエラー文言を取り消しと予約で分け、両方なら予約を優先する（%s, %s）', async (cancelFails, scheduleFails, message) => {
    const state = prepareClear();
    await harness.render(async () => {
      jest.mocked(timerNotifications.allowed).mockResolvedValue(true);
      jest.mocked(timerNotifications.identifiers).mockResolvedValue(['timer-old']);
      if (cancelFails) jest.mocked(timerNotifications.cancel).mockRejectedValue(new Error('cancel failed'));
      if (scheduleFails) jest.mocked(timerNotifications.schedule).mockRejectedValue(new Error('schedule failed'));
      await act(async () => {
        await state().update(data => ({ ...data, timer: startTimer(today, dayItemRowId('item-1'), 10, 'countdown', Date.now()) }));
      });
      expect(state().error).toBe(message);
    });
  });

  test('日付変更だけでは保存を読み直さず、明示的な再読み込み中は消去を止めて元の保存と通知を保つ', async () => {
    let date = today;
    const state = prepareClear(() => date);
    const initial = clearedData();
    initial.dayItems = twoDayItems().dayItems;
    jest.mocked(loadData).mockResolvedValueOnce(initial);
    await harness.render(async (container, rerender) => {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 670)); });
      const panel = () => document.querySelector<HTMLElement>('[data-testid="sheet-panel"]')!;
      await pressIn(container, '設定');
      await pressIn(panel(), 'データの消去');
      await pressIn(panel(), 'すべてのデータを消す');
      const saved = state().data!;
      expect(saved.dayItems['item-1']).toBeDefined();
      const loading = delayedSave();
      jest.mocked(loadData).mockImplementationOnce(async () => { await loading.beforeSave(); return saved; });
      jest.mocked(timerNotifications.identifiers).mockClear();
      const loadsBeforeDateChange = jest.mocked(loadData).mock.calls.length;
      date = tomorrow;
      await rerender();
      expect(loadData).toHaveBeenCalledTimes(loadsBeforeDateChange);
      await act(async () => state().retry());
      expect(loadData).toHaveBeenLastCalledWith(tomorrow);
      try {
        await pressIn(panel(), '消す');
        expect(panel().querySelector('[role="alert"]')?.textContent).toBe('読み込み中です。少し待ってからもう一度押してください');
        expect(state().data).toBe(saved);
        expect(timerNotifications.identifiers).not.toHaveBeenCalled();
      } finally {
        await loading.finish();
      }
      expect(clearData).not.toHaveBeenCalled();
      expect(cancelAllReservations).not.toHaveBeenCalled();
      expect(dismissDelivered).not.toHaveBeenCalled();
      expect(compactAfterClear).not.toHaveBeenCalled();
      await pressIn(panel(), '消す');
      expect(panel()).toBeNull();
    });
  });

  test.each(['閉じるボタン', '背景', 'ドラッグ', 'onRequestClose'])('消去中は%sで閉じられず、保存失敗後は同じシートを閉じられる', async route => {
    prepareClear();
    const native = jest.requireMock<typeof import('react-native')>('react-native');
    const modal = native.Modal as unknown as jest.Mock<unknown, [{ onRequestClose: () => void }]>;
    const responder = jest.spyOn(native.PanResponder, 'create');
    const writing = delayedSave();
    jest.mocked(clearData).mockImplementationOnce(async () => { await writing.beforeSave(); throw new Error('save failed'); });
    try {
      await harness.render(async container => {
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 670)); });
        const panel = () => document.querySelector<HTMLElement>('[data-testid="sheet-panel"]');
        await pressIn(container, '設定');
        await pressIn(panel()!, 'データの消去');
        await pressIn(panel()!, 'すべてのデータを消す');
        const original = panel()!;
        const drag = () => responder.mock.calls.map(([config]) => config).filter(config => config.onPanResponderGrant).at(-1)!;
        const event = {} as import('react-native').GestureResponderEvent;
        const gesture = { dy: 120, vy: 1 } as import('react-native').PanResponderGestureState;
        const attempt = async (locked: boolean) => {
          await act(async () => {
            if (route === '閉じるボタン') {
              const close = button(original, '閉じる');
              expect(close.getAttribute('aria-disabled') === 'true').toBe(locked);
              close.click();
            } else if (route === '背景') {
              (original.previousElementSibling as HTMLElement).click();
            } else if (route === 'ドラッグ') {
              expect(drag().onStartShouldSetPanResponder!(event, gesture)).toBe(!locked);
              drag().onPanResponderRelease!(event, gesture);
            } else {
              modal.mock.calls.at(-1)![0].onRequestClose();
            }
          });
        };
        await pressIn(original, '消す');
        await attempt(true);
        expect(panel()).toBe(original);
        await writing.finish();
        expect(panel()).toBe(original);
        expect(original.querySelector('[role="alert"]')?.textContent).toBe('データを消せませんでした');
        await attempt(false);
        expect(panel()).toBeNull();
      });
    } finally {
      responder.mockRestore();
    }
  });

  test('消去中は戻る・やめる・閉じる・再実行を受け付けず、保存失敗時は通知と保存を保ち同じ節で再試行できる', async () => {
    const state = prepareClear();
    const writing = delayedSave();
    jest.mocked(clearData).mockImplementationOnce(async () => {
      await writing.beforeSave();
      throw new Error('Injected storage failure');
    });
    await harness.render(async container => {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 670)); });
      const panel = () => document.querySelector<HTMLElement>('[data-testid="sheet-panel"]')!;
      await pressIn(container, '設定');
      await pressIn(panel(), 'データの消去');
      await pressIn(panel(), 'すべてのデータを消す');
      const initial = state().data;
      jest.mocked(timerNotifications.identifiers).mockClear();
      await pressIn(panel(), '消す');
      for (const label of ['戻る', 'やめる', '消す', '閉じる']) await pressIn(panel(), label);
      expect(panel().textContent).toContain('すべてのデータを消しますか？');
      expect(clearData).toHaveBeenCalledTimes(1);
      await writing.finish();
      expect(panel().querySelector('[role="alert"]')?.textContent).toBe('データを消せませんでした');
      expect(state().data).toBe(initial);
      expect(cancelAllReservations).not.toHaveBeenCalled();
      expect(dismissDelivered).not.toHaveBeenCalled();
      expect(compactAfterClear).not.toHaveBeenCalled();
      expect(timerNotifications.identifiers).not.toHaveBeenCalled();
      expect(timerNotifications.cancel).not.toHaveBeenCalled();
      jest.mocked(dismissDelivered).mockRejectedValue(new Error('dismiss failed'));
      await pressIn(panel(), '消す');
      expect(panel()).toBeNull();
      expect(container.querySelector('[role="alert"]')?.textContent).toBe('通知を取り消せませんでした');
      expect(state().data).toStrictEqual(clearedData());
    });
  });

  test('カレンダーの許可は説明を読んで押したときだけ求め、拒否しても始められ、通知はタイマー開始時に求める', async () => {
    const initial = starterData(today);
    jest.mocked(loadData).mockResolvedValue(initial);
    jest.mocked(listCalendars).mockImplementation(async request => ({
      status: request ? 'denied' : 'undetermined', calendars: [],
    }));
    jest.mocked(askForTimerNotifications).mockClear();
    const { useDayData } = jest.requireMock('../useDayData');
    useDayData.mockImplementation(jest.requireActual('../useDayData').useDayData);
    await harness.render(async container => {
      const panel = document.querySelector('[data-testid="onboarding-sheet"]')!;
      expect(panel.textContent).toContain('時系列で確認できます');
      expect(panel.querySelector('[aria-label="カレンダーを読む"]')).toBeNull();
      expect(listCalendars).toHaveBeenCalledWith(false);
      await pressIn(panel, '次へ');
      expect(panel.textContent).toContain('予定を表示するために、iPhoneのカレンダーを読みます。読むだけ');
      expect(panel.textContent).toContain('予定を足す・変える・消すことはありません');
      expect(listCalendars).not.toHaveBeenCalledWith(true);
      await pressIn(panel, 'カレンダーを読む');
      expect(jest.mocked(listCalendars).mock.calls.filter(([request]) => request)).toHaveLength(1);
      expect(panel.textContent).toContain('カレンダーの読み取りが許可されていません');
      await pressIn(panel, '次へ');
      await pressIn(panel, '始める');
      expect(document.querySelector('[data-testid="onboarding-sheet"]')).toBeNull();
      expect(saveData).toHaveBeenCalledWith(today, initial, {
        ...initial, settings: { ...initial.settings, onboardingComplete: true },
      });
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 650)); });
      expect(button(container, 'iPhoneの設定を開く')).toBeTruthy();
      expect(askForTimerNotifications).not.toHaveBeenCalled();
      await pressIn(container.querySelector('[data-testid="row-routine/laundry"]')!, 'タオルをたたむのタイマーをスタート');
      expect(askForTimerNotifications).toHaveBeenCalledTimes(1);
    });
  }, 15_000);

  test('対象の行で保存した30分を別の行のスタート後も表示する', async () => {
    await harness.run(twoDayItems(), async ({ container, getSaved }) => {
      const first = itemRow(container, 'item-1');
      await pressIn(first, `${firstTitle}のタイマー、20分`);
      await pressIn(first, `${firstTitle}のタイマーをスタート`);
      await pressIn(first, `${firstTitle}のタイマーをやり直し`);
      await pressIn(first, `${firstTitle}のタイマー、30分`);
      expect(getSaved().timer).toMatchObject({ minutes: 30, status: 'idle' });
      await pressIn(itemRow(container, 'item-2'), `${secondTitle}のタイマーをスタート`);
      expect(getSaved().timer?.rowId).toBe(dayItemRowId('item-2'));
      expect(first.querySelector('[data-testid="timer-readout"]')?.textContent).toBe('30:00');
    });
  });

  test('動作中に選んだストップウォッチを別の行のスタート後も表示する', async () => {
    await harness.run(twoDayItems(), async ({ container, getSaved }) => {
      const first = itemRow(container, 'item-1');
      await pressIn(first, `${firstTitle}のタイマーをスタート`);
      await pressIn(first, `${firstTitle}のタイマー、ストップウォッチ`);
      expect(getSaved().timer).toMatchObject({ mode: 'stopwatch', status: 'idle' });
      await pressIn(itemRow(container, 'item-2'), `${secondTitle}のタイマーをスタート`);
      expect(getSaved().timer?.rowId).toBe(dayItemRowId('item-2'));
      expect(button(first, `${firstTitle}のタイマー、ストップウォッチ`).getAttribute('aria-pressed')).toBe('true');
    });
  });

  test('読み込んだ待機の種類と長さを別の行のスタート後も表示する', async () => {
    const timer = { day: today, rowId: dayItemRowId('item-1'), mode: 'stopwatch', minutes: 30, status: 'idle', updatedAt: 1 } as const;
    await harness.run({ ...twoDayItems(), timer }, async ({ container }) => {
      const first = itemRow(container, 'item-1');
      await pressIn(itemRow(container, 'item-2'), `${secondTitle}のタイマーをスタート`);
      expect(button(first, `${firstTitle}のタイマー、ストップウォッチ`).getAttribute('aria-pressed')).toBe('true');
      await pressIn(first, `${firstTitle}のタイマー、カウントダウン`);
      expect(button(first, `${firstTitle}のタイマー、30分`).getAttribute('aria-pressed')).toBe('true');
    });
  });

  test('スタートの保存前に選んだストップウォッチを動作中の切り替えとして保存する', async () => {
    const save = delayedSave();
    await harness.run(twoDayItems(), async ({ container, getSaved }) => {
      const first = itemRow(container, 'item-1');
      await pressIn(first, `${firstTitle}のタイマーをスタート`);
      expect(button(first, `${firstTitle}のタイマーを一時停止`)).toBeTruthy();
      await pressIn(first, `${firstTitle}のタイマー、ストップウォッチ`);
      expect(getSaved().timer).toBeNull();
      expect(button(first, `${firstTitle}のタイマーをスタート`)).toBeTruthy();
      await save.finish();
      expect(getSaved().timer).toMatchObject({ mode: 'stopwatch', status: 'idle' });
      expect(button(first, `${firstTitle}のタイマー、ストップウォッチ`).getAttribute('aria-pressed')).toBe('true');
    }, save);
  });

  test('対象の行で20分を選び保存前にスタートすると20分で始まる', async () => {
    const timer = { day: today, rowId: dayItemRowId('item-1'), mode: 'countdown', minutes: 10, status: 'idle', updatedAt: 1 } as const;
    const save = delayedSave();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      await harness.run({ ...twoDayItems(), timer }, async ({ container, getSaved }) => {
        const first = itemRow(container, 'item-1');
        await pressIn(first, `${firstTitle}のタイマー、20分`);
        expect(first.querySelector('[data-testid="timer-readout"]')?.textContent).toBe('20:00');
        await pressIn(first, `${firstTitle}のタイマーをスタート`);
        expect(getSaved().timer).toBe(timer);
        clock.mockReturnValue(5000);
        await save.finish();
        expect(getSaved().timer).toEqual(startTimer(today, timer.rowId, 20, 'countdown', 5000));
      }, save);
    } finally {
      clock.mockRestore();
    }
  });

  test.each(['やり直し', '閉じる'])('「%s」の保存前に選んだ種類は待機の行の画面に残る', async label => {
    const timer = { day: today, rowId: dayItemRowId('item-1'), mode: 'countdown', minutes: 30, status: 'finished', updatedAt: 1 } as const;
    const save = delayedSave();
    await harness.run({ ...twoDayItems(), timer }, async ({ container, press, getSaved }) => {
      const first = itemRow(container, 'item-1');
      await press(label === '閉じる' ? `${firstTitle}の終了通知を閉じる` : `${firstTitle}のタイマーをやり直し`);
      await pressIn(first, `${firstTitle}のタイマー、ストップウォッチ`);
      expect(getSaved().timer).toBe(timer);
      expect(button(first, `${firstTitle}のタイマー、ストップウォッチ`).getAttribute('aria-pressed')).toBe('true');
      await save.finish();
      expect(getSaved().timer).toMatchObject({ status: 'idle', mode: 'countdown', minutes: 30 });
      expect(button(first, `${firstTitle}のタイマー、ストップウォッチ`).getAttribute('aria-pressed')).toBe('true');
    }, save);
  });

  test('最初のスタートの保存前にやり直して再度スタートできる', async () => {
    const save = delayedSave();
    await harness.run(twoDayItems(), async ({ container, getSaved }) => {
      const first = itemRow(container, 'item-1');
      await pressIn(first, `${firstTitle}のタイマーをスタート`);
      await pressIn(first, `${firstTitle}のタイマーをやり直し`);
      await pressIn(first, `${firstTitle}のタイマー、20分`);
      await pressIn(first, `${firstTitle}のタイマーをスタート`);
      await save.finish();
      expect(getSaved().timer).toMatchObject({ status: 'running', minutes: 20 });
    }, save);
  });

  test.each(['一時停止', '再開'])('「%s」を保存前に2回押しても、2回目は状態も期限も変えない', async label => {
    const start = 1000;
    const running = startTimer(today, dayItemRowId('book'), 10, 'countdown', start);
    const timer = label === '一時停止' ? running : pauseTimer(running, start + 100);
    const data = addDayItem({ ...existingData(today), timer }, today, 'book', itemFields);
    const waiting: (() => void)[] = [];
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start + 200);
    try {
      await harness.run(data, async ({ container, getSaved }) => {
        const control = button(itemRow(container, 'book'), `${itemFields.title}のタイマーを${label}`);
        await act(async () => { control.click(); control.click(); });
        expect(waiting).toHaveLength(1);
        clock.mockReturnValue(start + 500);
        await act(async () => waiting[0]());
        expect(waiting).toHaveLength(2);
        const first = getSaved();
        expect(first.timer).toMatchObject(label === '一時停止'
          ? { status: 'paused', remainingMs: 599_500, updatedAt: start + 500 }
          : { status: 'running', endsAt: start + 600_400, updatedAt: start + 500 });
        clock.mockReturnValue(start + 800);
        await act(async () => waiting[1]());
        expect(getSaved()).toBe(first);
      }, { beforeSave: () => new Promise<void>(resolve => waiting.push(resolve)) });
    } finally {
      clock.mockRestore();
    }
  });

  test('一時停止の書き込みを待つ間に期限に達したら終了を保存する', async () => {
    const deadline = 601_000;
    const timer = startTimer(today, dayItemRowId('book'), 10, 'countdown', deadline - 600_000);
    const data = addDayItem({ ...existingData(today), timer }, today, 'book', itemFields);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(deadline - 1);
    try {
      await harness.run(data, async ({ press, getSaved }) => {
        await press(`${itemFields.title}のタイマーを一時停止`);
        expect(getSaved().timer).toMatchObject({ status: 'finished', updatedAt: deadline });
      }, { beforeSave: async () => { clock.mockReturnValue(deadline); } });
    } finally {
      clock.mockRestore();
    }
  });

  test('終了したタイマーをやり直すと知らせが消え、残りと横棒が最初の長さに戻る', async () => {
    const timer = { day: today, rowId: dayItemRowId('book'), minutes: 30, mode: 'countdown', status: 'finished', updatedAt: 100 } as const;
    const data = addDayItem({ ...existingData(today), routines: [], timer }, today, 'book', itemFields);
    const progress = jest.spyOn(jest.requireMock<typeof import('../motion')>('../motion'), 'Progress');
    try {
      await harness.run(data, async ({ press, container, getSaved }) => {
        const readout = () => container.querySelector('[data-testid="timer-readout"]')?.textContent;
        expect(readout()).toBe('00:00');
        expect(progress.mock.lastCall?.[0].fraction).toBe(0);
        await press(`${itemFields.title}のタイマーをやり直し`);
        expect(getSaved().timer).toMatchObject({ status: 'idle', minutes: 30 });
        expect(container.textContent).not.toContain('のタイマーが終了しました');
        expect(readout()).toBe('30:00');
        expect(progress.mock.lastCall?.[0].fraction).toBe(1);
      });
    } finally {
      progress.mockRestore();
    }
  });

  test.each(['閉じる', 'スタート'])('別の日の終了の知らせは「%s」で消え、書き込み時の時刻が残る', async label => {
    const timer = { day: yesterday, rowId: 'routine/curtains', minutes: 10, mode: 'countdown', status: 'finished', updatedAt: 100 } as const;
    const data = addDayItem({ ...existingData(today), routines: [], timer }, today, 'book', itemFields);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(200);
    try {
      await harness.run(data, async ({ press, container, getSaved }) => {
        expect(container.textContent).toContain('のタイマーが終了しました');
        await press(label === '閉じる' ? 'タイマーの終了通知を閉じる' : `${itemFields.title}のタイマーをスタート`);
        expect(container.textContent).not.toContain('のタイマーが終了しました');
        expect(getSaved().timer).toEqual(label === '閉じる'
          ? { ...timer, status: 'idle', updatedAt: 300 }
          : startTimer(today, dayItemRowId('book'), 10, 'countdown', 300));
      }, { beforeSave: async () => { clock.mockReturnValue(300); } });
    } finally {
      clock.mockRestore();
    }
  });

  test('未決定時は許可を求め、拒否後は予定欄と割り当て欄からiPhoneの設定を開ける', async () => {
    const { Linking } = jest.requireMock('react-native') as { Linking: { openSettings: jest.Mock } };
    const denied: CalendarList = { status: 'denied', calendars: [] };
    const refresh = jest.fn().mockResolvedValue(denied);
    Linking.openSettings.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(undefined);
    await harness.run(existingData(today), async ({ press, container }) => {
      expect(container.querySelector('[aria-label="iPhoneの設定を開く"]')).toBeNull();
      await press('設定');
      await press('カレンダーの割り当て', true);
      expect(document.querySelector('[data-testid="sheet-panel"] [aria-label="カレンダーを読む"]')).toBeTruthy();
      await press('閉じる', true);
      await press('カレンダーを読む');
      expect(refresh).toHaveBeenCalledWith(true);
      expect(container.querySelector('[aria-label="カレンダーを読む"]')).toBeNull();
      await press('iPhoneの設定を開く');
      expect(container.textContent).toContain('iPhoneの設定を開けませんでした');
      await press('設定');
      await press('カレンダーの割り当て', true);
      await press('iPhoneの設定を開く', true);
      expect(Linking.openSettings).toHaveBeenCalledTimes(2);
    }, { calendars: { status: 'undetermined', calendars: [] }, refresh });
  }, 15_000);

  test('予定カードを残して不明な割り当てを案内し、設定で明示的に修復・解除できる', async () => {
    const initial = assignCalendar(assignCalendar(existingData(today), calendar, 'self'), { id: 'old', name: '学校' }, 'mugi');
    const available = { id: 'new', name: '学校' };
    await harness.run(initial, async ({ press, container, getSaved }) => {
      expect(container.querySelector('[data-testid="person-card"]')?.textContent).toContain('外出');
      await press('設定で確かめる');
      const panel = () => document.querySelector('[data-testid="sheet-panel"]')?.textContent;
      expect(panel()).toContain('見つからないカレンダー');
      expect(panel()).toContain(`学校（${initial.people.find(p => p.id === 'mugi')!.name}）`);
      expect(panel()).toContain('Googleの同期設定のページで選ぶ');
      expect(getSaved()).toBe(initial);
      await press('学校を「学校」に割り当て直す', true);
      expect(panel()).not.toContain('見つからないカレンダー');
      expect(getSaved().assignments).toContainEqual({ calendarId: available.id, name: '学校', personId: 'mugi' });
    }, { calendars: { status: 'allowed', calendars: [calendar, available] }, events: [outing(today, 12)] });

    await harness.run(assignCalendar(existingData(today), calendar, 'self'), async ({ press, container, getSaved }) => {
      await press('設定で確かめる');
      await press('外出の割り当てを外す', true);
      expect(getSaved().assignments).toEqual([]);
      await press('閉じる', true);
      await press('カレンダーを割り当てる');
      expect(document.querySelector('[data-testid="sheet-panel"]')?.textContent).toContain('カレンダーの割り当て');
      expect(container.textContent).not.toContain('設定で確かめる');
    }, { calendars: { status: 'allowed', calendars: [] } });
  }, 15_000);

  test('持ち物の予定を再読してから割り当てが外れても保存せず、シート内で選び直せる', async () => {
    const initial = assignCalendar(existingData(today), calendar, 'self');
    const events = [outing(today, 9), outing(today, 12, 'second')];
    jest.mocked(readEvents).mockResolvedValueOnce(events);
    await harness.run(initial, async ({ press, getSaved }) => {
      await press('持ち物の確認を編集');
      await press('12:00 外出', true);
      expect(readEvents).toHaveBeenCalledWith([today], initial.assignments, today);
      expect(getSaved().bags).toBe(initial.bags);
      expect(document.querySelector('[data-testid="sheet-panel"] [role="alert"]')?.textContent).toBe('予定が見つかりません');
    }, { calendars: { status: 'allowed', calendars: [calendar] }, events,
      beforeSave: async previous => unassignCalendar(previous, calendar.id) });
  }, 15_000);

  test('明日の編集シートを開いてから予定が消え、保存待ちの間に今日に戻っても、明日の元の時刻で記録する', async () => {
    const initial = existingData(today);
    const events = [outing(tomorrow, 12)];
    const opened = buildTimeline(tomorrow, initial, events).rows.find(row => row.kind === 'routine' && row.basis === 720);
    if (opened?.kind !== 'routine') throw new Error('Expected a relative routine');
    let finishSaving!: () => void;
    const inFlight = new Promise<void>(resolve => { finishSaving = resolve; });
    await harness.run(initial, async ({ press, replaceEvents, getSaved }) => {
      await press(dateLabel(tomorrow));
      await press(`${opened.title}を編集`);
      await replaceEvents([]);
      await press('この日だけ休む', true);
      await press('閉じる', true);
      await press('今日');
      await act(async () => { finishSaving(); });
      const saved = getSaved();
      expect(saved.records[recordKey(tomorrow, opened.routineId)]).toMatchObject({ day: tomorrow,
        fixedTime: opened.time, fixedBasis: 720, skipped: true });
      expect(saved.records[recordKey(today, opened.routineId)]).toBe(initial.records[recordKey(today, opened.routineId)]);
    }, { events, beforeSave: () => inFlight });
  }, 15_000);

  test('過去の日を選んで設定から曜日を保存すると実際の明日から変わる', async () => {
    const initial = complete(existingData(yesterday), today, 'curtains');
    await harness.run(initial, async ({ container, press, getSaved }) => {
      await press('前の7日');
      await press(dateLabel(yesterday));
      expect(container.querySelector('[data-testid="selected-day"]')?.textContent).toBe(dateLabel(yesterday));
      await press('設定');
      await press('繰り返しの項目', true);
      await press(fields.title, true);
      await press(weekdays[localDate(today).getDay()], true);
      await press('保存', true);

      const saved = getSaved();
      const version = latestRoutineVersion(saved, 'curtains');
      expect(version?.startsOn).toBe(tomorrow);
      expect(version?.weekdays).toEqual(weekdays.map((_, day) => day).filter(day => day !== localDate(today).getDay()));
      expect(routinesOn(saved, today).find(row => row.routineId === 'curtains')?.completedAt).toBe(localDate(today).getTime());
    });
  }, 15_000);

  test('シートを開いたまま別の項目や新規へ移ると入力欄が切り替わる', async () => {
    await harness.run(twoDayItems(), async ({ press }) => {
      const title = () => document.querySelector<HTMLInputElement>('[data-testid="sheet-panel"] input[aria-label="題名"]')?.value;
      await press(`${firstTitle}を編集`);
      expect(title()).toBe(firstTitle);
      await press(`${secondTitle}を編集`);
      expect(title()).toBe(secondTitle);
      await press('項目を足す');
      expect(title()).toBe('');
    });
  }, 15_000);

  test('削除を待つ間に別のシートを開いても先の完了で閉じない', async () => {
    let finishSaving!: () => void;
    const inFlight = new Promise<void>(resolve => { finishSaving = resolve; });
    await harness.run(twoDayItems(), async ({ press, getSaved }) => {
      await press(`${firstTitle}を編集`);
      await press(`${firstTitle}を消す`, true);
      await press(`${firstTitle}を消す`, true);
      expect(getSaved().dayItems['item-1']).toBeDefined();
      await press('閉じる', true);
      await press(`${secondTitle}を編集`);
      await act(async () => { finishSaving(); });

      expect(getSaved().dayItems['item-1']).toBeUndefined();
      expect(getSaved().dayItems['item-2'].title).toBe(secondTitle);
      const title = document.querySelector<HTMLInputElement>('[data-testid="sheet-panel"] input[aria-label="題名"]');
      expect(title?.value).toBe(secondTitle);
    }, { beforeSave: () => inFlight });
  }, 15_000);
});

function createDayScreenHarness() {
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
  function dispose() {
    window.close();
    for (const [key, descriptor] of originalGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }

  try {
    const { default: DayScreen } = require('../DayScreen') as typeof import('../DayScreen');
    const { createRoot } = require('react-dom/client') as {
      createRoot: (container: HTMLElement) => { render: (node: ReactNode) => void; unmount: () => void };
    };
    const { useDayData } = jest.requireMock('../useDayData') as { useDayData: jest.Mock };

    async function run(initial: DayData, check: (controls: {
      container: HTMLElement; press: (label: string, inSheet?: boolean) => Promise<void>; getSaved: () => DayData;
      replaceEvents: (events: ReadCalendarEvent[]) => Promise<void>;
    }) => Promise<void>, options: {
      calendars?: CalendarList; events?: ReadCalendarEvent[]; refresh?: (request: boolean) => Promise<CalendarList>;
      beforeSave?: (previous: DayData) => Promise<DayData | void>;
    } = {}) {
      let saved = initial;
      let saving = Promise.resolve();
      type Change = (previous: DayData) => DayData;
      let setEvents!: (events: ReadCalendarEvent[]) => void;
      useDayData.mockImplementation((_today: string, selected: string) => {
        const [data, setData] = useState(initial);
        const [pending, setPending] = useState<Change[]>([]);
        const displayed = useMemo(() => pending.reduce((value, change) => change(value), data), [data, pending]);
        const [events, setSchedule] = useState(options.events ?? []);
        setEvents = setSchedule;
        const [calendars, setCalendars] = useState<CalendarList>(options.calendars ?? { status: 'sample', calendars: [] });
        return {
          data: displayed, ready: true, schedule: { [selected]: events }, calendars,
          refreshCalendars: async (request: boolean) => {
            const result = await options.refresh?.(request) ?? calendars;
            setCalendars(result);
            return result;
          },
          now: Date.now(), timerName: getTimerName(displayed), error: '', setError: jest.fn(),
          update: async (change: Change, optimistic = false) => {
            if (optimistic) setPending(previous => [...previous, change]);
            saving = saving.then(async () => {
              const latest = await options.beforeSave?.(saved);
              saved = change(latest ?? saved);
              setData(saved);
              if (optimistic) setPending(previous => previous.filter(item => item !== change));
            });
            await saving;
            return true;
          },
        };
      });

      await render(async container => {
        const press = async (label: string, inSheet = false) => {
          const scope = inSheet ? window.document.querySelector('[data-testid="sheet-panel"]') : container;
          if (!scope) throw new Error('シートが見つかりません');
          await pressIn(scope, label);
        };
        await check({ container, press, getSaved: () => saved, replaceEvents: async events => { await act(() => setEvents(events)); } });
      });
    }

    async function render(check: (container: HTMLElement, rerender: () => Promise<void>) => Promise<void>) {
      const container = window.document.body.appendChild(window.document.createElement('div'));
      const root = createRoot(container);
      try {
        await act(async () => root.render(createElement(DayScreen)));
        await check(container, async () => { await act(async () => root.render(createElement(DayScreen))); });
      } finally {
        await act(async () => root.unmount());
        container.remove();
        useDayData.mockReset();
      }
    }

    return { dispose, run, render };
  } catch (error) {
    dispose();
    throw error;
  }
}
