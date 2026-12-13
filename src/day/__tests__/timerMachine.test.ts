import { addDayItem, changeRoutineForDay, editDayItem, editRoutine, removeDayItem, removeRoutine, toggleCompletion } from '../dayMutations';
import type { Timer } from '../model';
import { starterData } from '../sample';
import { buildTimeline } from '../timeline';
import { changeTimerMode, needsTimerSwitchConfirmation, pauseTimer, reconcileTimer, resumeTimer, selectTimerLength, startTimer, stopTimer, timerMs } from '../timer';

const target = { day: '2026-12-07', rowId: 'routine/curtains' };
const other = { ...target, rowId: 'day-item/book' };
const base = { ...target, mode: 'countdown', minutes: 10 } as const;
const start = 1_000;
const end = start + 600_000;
const hour = 3_600_000;
const running = startTimer(target.day, target.rowId, 10, 'countdown', start);
const stopwatch = startTimer(target.day, target.rowId, 10, 'stopwatch', start);
const paused = pauseTimer(running, start + 100)!;
const finished = reconcileTimer(running, end)!;
const idle = stopTimer(finished, 'dismiss', end + 1)!;

test('スタート・一時停止・再開は時刻と予約識別子を更新する', () => {
  expect(running).toStrictEqual({
    ...base, updatedAt: start, status: 'running', endsAt: end, notificationId: 'timer-routine/curtains-601000',
  });
  expect(paused).toStrictEqual({ ...base, updatedAt: start + 100, status: 'paused', remainingMs: 599_900 });
  expect(resumeTimer(paused, start + 500)).toStrictEqual({
    ...base, status: 'running', updatedAt: start + 500, endsAt: end + 400, notificationId: 'timer-routine/curtains-601400',
  });
  expect(stopwatch).toStrictEqual({ ...base, mode: 'stopwatch', status: 'running', updatedAt: start });
  expect(pauseTimer(stopwatch, start + 100)).toBe(stopwatch);
  expect(resumeTimer(stopwatch, start + 100)).toBe(stopwatch);
});

test.each([-1, 0, 1])('段1：終了時刻との差が %i ms のときの状態を2回照合する', delta => {
  const now = end + delta;
  const next = reconcileTimer(running, now);
  if (delta < 0) expect(next).toBe(running);
  else expect(next).toStrictEqual({ ...base, status: 'finished', updatedAt: now });
  expect(reconcileTimer(next, now)).toBe(next);
});

test.each([paused, stopwatch])('段2：$mode の $status は12時間ちょうどで残り、1ms超過で待機になる', timer => {
  const limit = timer.updatedAt + 12 * hour;
  expect(reconcileTimer(timer, limit)).toBe(timer);
  const next = reconcileTimer(timer, limit + 1);
  expect(next).toStrictEqual({ ...base, mode: timer.mode, status: 'idle', updatedAt: limit + 1 });
  expect(reconcileTimer(next, limit + 1)).toBe(next);
});

test('13時間後の初回照合でも終了を表示し、終了・従来の対象なし待機は片付けない', () => {
  const firstOpen = end + 13 * hour;
  expect(reconcileTimer(running, firstOpen)).toStrictEqual({ ...base, status: 'finished', updatedAt: firstOpen });
  expect(reconcileTimer(finished, firstOpen)).toBe(finished);
  expect(reconcileTimer(null, firstOpen)).toBeNull();
});

test.each([running, paused, finished, stopwatch])('やり直しは $mode の $status を対象つきの待機に戻す', timer => {
  const reset = stopTimer(timer, 'reset', end + 1);
  expect(reset).toStrictEqual({ ...base, mode: timer.mode, status: 'idle', updatedAt: end + 1 });
  expect(timerMs(reset, end + 100, timer.minutes)).toBe(timer.mode === 'stopwatch' ? 0 : timer.minutes * 60_000);
});

test('対象行の種類の切り替えは動作中・一時停止・終了で保存し、待機では保存しない', () => {
  const now = end + 2;
  for (const timer of [running, paused, finished]) {
    expect(changeTimerMode(timer, target, 'stopwatch', now)).toStrictEqual({ ...base, status: 'idle', mode: 'stopwatch', updatedAt: now });
  }
  expect(changeTimerMode(idle, target, 'stopwatch', now)).toBe(idle);
});

test('対象行の動作中・一時停止は長さを変更できない', () => {
  for (const timer of [running, paused]) expect(selectTimerLength(timer, target, 15, end)).toBe(timer);
});

test('終了した対象行で長さを選ぶと選んだ長さの待機になり、知らせが消える', () => {
  expect(selectTimerLength(finished, target, 20, end + 1)).toStrictEqual({ ...base, minutes: 20, status: 'idle', updatedAt: end + 1 });
});

test('待機の対象行で長さを選ぶと種類と対象を保って長さを保存する', () => {
  const saved = { ...idle, status: 'idle', mode: 'stopwatch' } as const;
  expect(selectTimerLength(saved, target, 30, end + 2)).toStrictEqual({ ...saved, minutes: 30, updatedAt: end + 2 });
});

test('対象でない行や別の日で種類・長さを選んでも保存を変えない', () => {
  for (const timer of [null, running, paused, finished, idle]) {
    for (const row of [other, { ...target, day: '2026-12-08' }]) {
      expect(changeTimerMode(timer, row, 'stopwatch', end)).toBe(timer);
      expect(selectTimerLength(timer, row, 15, end)).toBe(timer);
    }
  }
});

test('別項目のスタートは動作中・一時停止だけ確認し、新しい対象と期限を保存する', () => {
  for (const timer of [running, paused, stopwatch]) {
    expect(needsTimerSwitchConfirmation(timer, target)).toBe(false);
    expect(needsTimerSwitchConfirmation(timer, other)).toBe(true);
    expect(needsTimerSwitchConfirmation(timer, { ...target, day: '2026-12-08' })).toBe(true);
  }
  for (const timer of [null, finished, idle]) expect(needsTimerSwitchConfirmation(timer, other)).toBe(false);
  expect(startTimer(other.day, other.rowId, 15, 'countdown', 4000)).toStrictEqual({
    ...other, minutes: 15, mode: 'countdown', status: 'running', updatedAt: 4000, endsAt: 904000,
    notificationId: 'timer-day-item/book-904000',
  });
});

test('知らせを閉じると終了だけが待機になり、全消去ではタイマーの保存も消える', () => {
  expect(idle).toStrictEqual({ ...base, status: 'idle', updatedAt: end + 1 });
  expect(stopTimer(running, 'dismiss', end)).toBe(running);
  expect(stopTimer(finished, 'clear-data', end)).toBeNull();
});

test.each([running, paused, finished])('対象の完了・休み・削除・タイマーなし・繰り返し変更は $status を同時に待機にする', timer => {
  const day = target.day;
  const now = end + 2;
  const fields = { title: '支度', time: { mode: 'band', band: '朝' }, kind: 'routine' } as const;
  const data = addDayItem({ ...starterData(day), timer }, day, 'book', { ...fields, timer: 10 });
  const rows = buildTimeline(day, data, []).rows;
  const routine = rows.find(row => row.id === target.rowId);
  const item = rows.find(row => row.id === other.rowId);
  if (routine?.kind !== 'routine' || item?.kind !== 'dayItem') throw new Error('タイマーの試験対象がありません');
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  try {
    const expected = { ...base, status: 'idle', updatedAt: now };
    const complete = toggleCompletion(data, day, routine, now);
    expect(complete.timer).toStrictEqual(expected);
    expect(Object.values(complete.records)).toContainEqual(expect.objectContaining({ routineId: routine.routineId, completedAt: now }));
    expect(changeRoutineForDay(data, day, routine, {}, true).timer).toStrictEqual(expected);
    expect(editRoutine(data, '2026-12-08', routine.routineId, fields).timer).toStrictEqual(expected);
    expect(removeRoutine(data, '2026-12-08', routine.routineId).timer).toStrictEqual(expected);
    expect(changeRoutineForDay(data, day, routine, { note: '試験' }).timer).toBe(timer);
    expect(removeDayItem(data, day, 'book').timer).toBe(timer);
    const itemTimer: Timer = { ...timer, ...other };
    const itemData = { ...data, timer: itemTimer };
    const itemIdle = { ...expected, ...other };
    expect(toggleCompletion(itemData, day, item, now).timer).toStrictEqual(itemIdle);
    expect(removeDayItem(itemData, day, 'book').timer).toStrictEqual(itemIdle);
    expect(editDayItem(itemData, day, 'book', fields).timer).toStrictEqual(itemIdle);
    expect(editDayItem(itemData, day, 'book', { ...fields, timer: 10 }).timer).toBe(itemTimer);
  } finally {
    clock.mockRestore();
  }
});
