import * as Notifications from 'expo-notifications';
import type { DayData, Timer } from '../model';
import { askForTimerNotifications, timerNotifications } from '../notifications';
import { starterData } from '../sample';
import { pauseOrResume, reconcileTimer, startTimer, stopTimer, type TimerReservation } from '../timer';
import { createDayQueue, type TimerSyncIO } from '../timerSync';

jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(), requestPermissionsAsync: jest.fn(),
  IosAuthorizationStatus: { NOT_DETERMINED: 0, DENIED: 1, PROVISIONAL: 3 },
}));

const day = '2026-12-07';
const rowId = 'day-item/book';
const start = 1_000;
const endsAt = 601_000;
const correctId = 'timer-day-item/book-601000';
const oldId = 'ichinichi-timer-1000';
const probeId = 'probe-fixed';
const active = startTimer(day, rowId, 10, 'countdown', start);

function setup(timer: Timer | null, ids: string[] = [], allowed = true) {
  let data: DayData = { ...starterData(day), timer, dayItems: { book: {
    id: 'book', day, title: '読書', kind: 'routine', order: 0, time: { mode: 'band', band: '朝' },
  } } };
  const pending = new Set(ids);
  const notifications = {
    allowed: jest.fn(async () => allowed),
    identifiers: jest.fn(async () => [...pending]),
    cancel: jest.fn(async (id: string) => { pending.delete(id); }),
    schedule: jest.fn(async (reservation: TimerReservation, _title: string) => { pending.add(reservation.notificationId); }),
  };
  const io = {
    now: jest.fn(() => start),
    read: () => data,
    write: jest.fn(async (previous: DayData, next: DayData) => {
      expect(data).toBe(previous);
      data = next;
    }),
    notifications, onError: jest.fn(),
  } satisfies TimerSyncIO;
  return { io, pending, notifications, queue: createDayQueue() };
}

test('段3：旧予約と余分な予約はすべて取り消し、確認用を残して正しい1件を入れる', async () => {
  const { io, pending, notifications, queue } = setup(active, [oldId, correctId, 'timer-extra', probeId]);
  await queue.reconcile(io);
  expect(notifications.cancel.mock.calls.flat()).toEqual([oldId, correctId, 'timer-extra']);
  expect(notifications.schedule.mock.calls).toEqual([[{ notificationId: correctId, endsAt }, '読書']]);
  expect([...pending]).toEqual([probeId, correctId]);

  await queue.reconcile(io);
  expect(notifications.cancel).toHaveBeenCalledTimes(3);
  expect(notifications.schedule).toHaveBeenCalledTimes(1);
  expect(io.write).not.toHaveBeenCalled();
  expect(io.now).toHaveBeenCalledTimes(3); // 最初の照合と予約直前、2回目の照合
});

test.each([
  ['許可なし', active, false],
  ['一時停止', pauseOrResume(active, start + 10), true],
  ['ストップウォッチ', startTimer(day, rowId, 10, 'stopwatch', start), true],
  ['終了', reconcileTimer(active, endsAt), true],
  ['待機', stopTimer(active, 'reset', start), true],
  ['全消去後', null, true],
] as const)('%s は端末にタイマーの予約を残さない', async (_name, timer, allowed) => {
  const { io, pending, notifications, queue } = setup(timer, [oldId, correctId, probeId], allowed);
  await queue.reconcile(io);
  expect([...pending]).toEqual([probeId]);
  expect(notifications.schedule).not.toHaveBeenCalled();
  expect(io.read().timer).toBe(timer);
  expect(io.now).toHaveBeenCalledTimes(1);
});

test('待機中は許可を確認せず、新旧のタイマー予約を取り消して確認用の予約を残す', async () => {
  const { io, pending, notifications, queue } = setup(stopTimer(active, 'reset', start), [oldId, correctId, probeId]);
  notifications.allowed.mockRejectedValue(new Error('許可の読み取り失敗'));
  await queue.reconcile(io);
  expect([...pending]).toEqual([probeId]);
  expect(notifications.allowed).not.toHaveBeenCalled();
  expect(notifications.schedule).not.toHaveBeenCalled();
  expect(io.onError).not.toHaveBeenCalled();
});

test('最初の取り消しに失敗しても残りを取り消し、正しい1件を予約してからエラーを1回知らせる', async () => {
  const { io, pending, notifications, queue } = setup(active, [oldId, 'timer-extra', probeId]);
  notifications.cancel.mockRejectedValueOnce(new Error('取り消し失敗'));
  await queue.reconcile(io);
  expect(notifications.cancel.mock.calls).toEqual([[oldId], ['timer-extra']]);
  expect(notifications.schedule.mock.calls).toEqual([[{ notificationId: correctId, endsAt }, '読書']]);
  expect([...pending]).toEqual([oldId, probeId, correctId]);
  expect(io.onError.mock.calls).toEqual([['notification']]);
  expect(io.onError.mock.invocationCallOrder[0]).toBeGreaterThan(notifications.schedule.mock.invocationCallOrder[0]);
});

test('動作中のカウントダウンで許可確認に失敗したら予約を保ち、エラーを1回知らせる', async () => {
  const { io, pending, notifications, queue } = setup(active, [correctId, oldId, probeId]);
  notifications.allowed.mockRejectedValueOnce(new Error('許可の読み取り失敗'));
  await queue.reconcile(io);
  expect(notifications.allowed).toHaveBeenCalledTimes(1);
  expect(notifications.identifiers).not.toHaveBeenCalled();
  expect(notifications.cancel).not.toHaveBeenCalled();
  expect(notifications.schedule).not.toHaveBeenCalled();
  expect([...pending]).toEqual([correctId, oldId, probeId]);
  expect(io.onError.mock.calls).toEqual([['notification']]);
});

test.each(['操作', '照合'])('%s の保存に失敗したら許可確認を含め通知に触れない', async phase => {
  const { io, pending, queue, notifications } = setup(active, [correctId]);
  io.write.mockRejectedValueOnce(new Error('保存失敗'));
  if (phase === '操作') {
    expect(await queue.update(io, data => ({ ...data, timer: pauseOrResume(data.timer, start + 10) }))).toBe(false);
  } else {
    io.now.mockReturnValue(endsAt);
    await queue.reconcile(io);
  }
  expect(io.onError).toHaveBeenCalledWith('save');
  expect(io.read().timer).toBe(active);
  for (const call of Object.values(notifications)) expect(call).not.toHaveBeenCalled();
  expect([...pending]).toEqual([correctId]);
});

test.each([0, 1])('予約直前に期限との差が %i ms なら入れずに再照合を並べて終了にする', async delta => {
  const { io, pending, queue, notifications } = setup(active, [oldId]);
  let now = endsAt - 1;
  io.now.mockImplementation(() => now);
  notifications.cancel.mockImplementation(async id => {
    pending.delete(id);
    now = endsAt + delta;
  });
  const first = queue.reconcile(io);
  // 再照合より先に並んでいる仕事には、まだ動作中の保存値が見える。
  const between = queue.enqueue(async () => io.read().timer);
  await first;
  expect(await between).toBe(active);
  await queue.enqueue(async () => {
    expect(io.read().timer).toStrictEqual({ day, rowId, minutes: 10, mode: 'countdown', status: 'finished', updatedAt: now });
  });
  expect(notifications.schedule).not.toHaveBeenCalled();
  expect(notifications.identifiers).toHaveBeenCalledTimes(2);
  expect(io.now).toHaveBeenCalledTimes(3);
  expect([...pending]).toEqual([]);
});

test('保存直後に通知が中断されても、次の起動で保存から予約を復元する', async () => {
  const { io, pending, queue, notifications } = setup(null);
  notifications.allowed.mockRejectedValueOnce(new Error('通知処理の中断'));
  expect(await queue.update(io, data => ({ ...data, timer: active }))).toBe(true);
  expect(io.read().timer).toBe(active);
  expect(io.onError).toHaveBeenCalledWith('notification');
  expect([...pending]).toEqual([]);

  await createDayQueue().reconcile(io);
  expect([...pending]).toEqual([correctId]);
  expect(io.write).toHaveBeenCalledTimes(1);
});

test('保存の旧識別子を同じ期限で書き直してから、新しい予約にそろえる', async () => {
  if (active.status !== 'running' || active.mode !== 'countdown') throw new Error('カウントダウンが必要です');
  const { io, pending, queue, notifications } = setup({ ...active, notificationId: oldId }, [oldId, probeId]);
  notifications.identifiers.mockImplementation(async () => {
    expect(io.read().timer).toStrictEqual(active);
    return [...pending];
  });
  await queue.reconcile(io);
  expect(io.onError).not.toHaveBeenCalled();
  expect(io.write).toHaveBeenCalledTimes(1);
  expect([...pending]).toEqual([probeId, correctId]);
});

test('操作・復帰・次の操作は1本の順番待ちで最新の保存を読む', async () => {
  const { io, pending, queue, notifications } = setup(null);
  let finishListing!: (ids: string[]) => void;
  const listing = new Promise<string[]>(resolve => { finishListing = resolve; });
  let firstListing!: () => void;
  const startedListing = new Promise<void>(resolve => { firstListing = resolve; });
  notifications.identifiers.mockImplementationOnce(() => { firstListing(); return listing; });
  const first = queue.update(io, data => ({ ...data, timer: active }));
  const resume = queue.reconcile(io);
  const pause = queue.update(io, data => ({ ...data, timer: pauseOrResume(data.timer, start + 10) }));
  await startedListing;
  expect(io.write).toHaveBeenCalledTimes(1);
  expect(notifications.allowed).toHaveBeenCalledTimes(1);
  finishListing([]);
  await Promise.all([first, resume, pause]);
  expect(io.read().timer).toStrictEqual(pauseOrResume(active, start + 10));
  expect(notifications.schedule).toHaveBeenCalledTimes(1);
  expect(notifications.cancel.mock.calls).toEqual([[correctId]]);
  expect([...pending]).toEqual([]);
});

test('仮の許可は予約でき、拒否されてもスタートの保存は動作中になる', async () => {
  const permissions = jest.mocked(Notifications.getPermissionsAsync);
  const request = jest.mocked(Notifications.requestPermissionsAsync);
  const permission = (status: Notifications.IosAuthorizationStatus, canAskAgain = false) =>
    ({ granted: false, ios: { status }, canAskAgain } as Notifications.NotificationPermissionsStatus);
  permissions.mockResolvedValue(permission(Notifications.IosAuthorizationStatus.PROVISIONAL));
  await askForTimerNotifications();
  expect(request).not.toHaveBeenCalled();
  expect(await timerNotifications.allowed()).toBe(true);

  permissions.mockResolvedValueOnce(permission(Notifications.IosAuthorizationStatus.NOT_DETERMINED, true))
    .mockResolvedValue(permission(Notifications.IosAuthorizationStatus.DENIED));
  request.mockResolvedValueOnce(permission(Notifications.IosAuthorizationStatus.DENIED));
  await askForTimerNotifications();
  expect(request).toHaveBeenCalledTimes(1);
  const { io, pending, queue } = setup(null);
  io.notifications.allowed.mockImplementation(timerNotifications.allowed);
  await queue.update(io, data => ({ ...data, timer: active }));
  expect(io.read().timer).toBe(active);
  expect([...pending]).toEqual([]);
});
