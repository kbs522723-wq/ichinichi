import { pauseTimer, reconcileTimer, resumeTimer, startTimer, timerMs, timerText } from '../timer';

const day = '2026-12-04';
const now = 10_000_000;

test('カウントダウンの残り時間は終了時刻から出し、0未満にならない', () => {
  const timer = startTimer(day, 'routine/ready', 10, 'countdown', now);
  expect(timerText(timerMs(timer, now, 10), false)).toBe('10:00');
  expect(timerText(timerMs(timer, now + 9_501, 10), false)).toBe('09:51');
  expect(timerText(timerMs(timer, now + 600_010, 10), false)).toBe('00:00');
});

test('一時停止中の残り時間を保ち、再開の時刻から期限を作り直す', () => {
  const timer = startTimer(day, 'routine/ready', 15, 'countdown', now);
  const paused = pauseTimer(timer, now + 90_000);
  expect(paused).toMatchObject({ status: 'paused', remainingMs: 810_000 });
  expect(timerMs(paused, now + 920_000, 15)).toBe(810_000);
  expect(resumeTimer(paused, now + 920_000)).toMatchObject({ status: 'running', endsAt: now + 1_730_000 });
});

test('期限を過ぎたタイマーは終了を残し、古いストップウォッチは待機に戻る', () => {
  const later = now + 48 * 60 * 60_000;
  const timer = startTimer(day, 'routine/ready', 15, 'countdown', now);
  const finished = reconcileTimer(timer, later);
  expect(finished).toMatchObject({ status: 'finished' });
  expect(reconcileTimer(finished, later + 1000)).toBe(finished);
  expect(reconcileTimer(startTimer(day, 'routine/ready', 15, 'stopwatch', now), later)).toEqual({
    day, rowId: 'routine/ready', minutes: 15, mode: 'stopwatch', status: 'idle', updatedAt: later,
  });
});
