import { beginCalendarRead, emptyCalendarCache, finishCalendarRead, missingWeekDays, type CalendarCache } from '../calendarCache';
import { localDate, offsetDay } from '../dates';
import { sampleEvents } from '../sample';

const today = '2026-12-04';
const tomorrow = offsetDay(today, 1);
const [library, market] = sampleEvents(today, today);
const [bread] = sampleEvents(tomorrow, today);
const events = (cache: CalendarCache, day = today) => cache.schedule[day];
const week = (offset: number) => Array.from({ length: 7 }, (_, i) => offsetDay(today, offset + i));

test('世代をまたぐと同じ番号でも、選択日と週の全日付で古い結果を捨てる', () => {
  const oldWeek = beginCalendarRead(emptyCalendarCache(1), 'week', [today, tomorrow]);
  const oldDay = beginCalendarRead(oldWeek.cache, 'selected', [today]);
  const newWeek = beginCalendarRead(emptyCalendarCache(2), 'week', [today, tomorrow]);
  const newDay = beginCalendarRead(newWeek.cache, 'selected', [today]);
  expect(finishCalendarRead(newDay.cache, oldWeek.request, [library, bread])).toBe(newDay.cache);
  expect(finishCalendarRead(newDay.cache, oldDay.request, [market])).toBe(newDay.cache);
});

test('重なる週を読んだときは日付ごとに最新の番号を使う', () => {
  const older = beginCalendarRead(emptyCalendarCache(1), 'week', [today, tomorrow]);
  const newer = beginCalendarRead(older.cache, 'week', [today]);
  const fresh = finishCalendarRead(newer.cache, newer.request, [market]);
  const result = finishCalendarRead(fresh, older.request, [library, bread]);
  expect(events(result)).toEqual([market]);
  expect(events(result, tomorrow)).toEqual([bread]);
});

test.each([true, false])('週と選択日の開始順・到着順によらず選択日を優先する（週から開始 %s）', weekFirst => {
  const first = beginCalendarRead(emptyCalendarCache(1), weekFirst ? 'week' : 'selected', [today]);
  const second = beginCalendarRead(first.cache, weekFirst ? 'selected' : 'week', [today]);
  const weekRead = weekFirst ? first.request : second.request;
  const dayRead = weekFirst ? second.request : first.request;

  const provisional = finishCalendarRead(second.cache, weekRead, [library]);
  expect(events(provisional)).toEqual([library]);
  expect(events(finishCalendarRead(provisional, dayRead, [market]))).toEqual([market]);

  const confirmed = finishCalendarRead(second.cache, dayRead, [market]);
  expect(events(finishCalendarRead(confirmed, weekRead, [library]))).toEqual([market]);
});

test('週の結果は選択日の確定結果が無い日だけに仮で入る', () => {
  const selected = beginCalendarRead(emptyCalendarCache(1), 'selected', [today]);
  const confirmed = finishCalendarRead(selected.cache, selected.request, [market]);
  const loading = beginCalendarRead(confirmed, 'week', [today, tomorrow]);
  const result = finishCalendarRead(loading.cache, loading.request, [library, bread]);
  expect(events(result)).toEqual([market]);
  expect(events(result, tomorrow)).toEqual([bread]);
  expect(result.reads[today]?.resultSource).toBe('selected');
  expect(result.reads[tomorrow]?.resultSource).toBe('week');
});

test('選択日の成功0件で仮の予定を空にし、週の結果が後から届いても空を保つ', () => {
  const initial = beginCalendarRead(emptyCalendarCache(1), 'week', [today]);
  const provisional = finishCalendarRead(initial.cache, initial.request, [library]);
  const selected = beginCalendarRead(provisional, 'selected', [today]);
  const empty = finishCalendarRead(selected.cache, selected.request, []);
  expect(events(empty)).toEqual([]);
  const later = beginCalendarRead(empty, 'week', [today]);
  expect(events(finishCalendarRead(later.cache, later.request, [market]))).toEqual([]);
});

test('選択日の失敗は同じ世代の仮の結果を残し、古い選択日の成功も退ける', () => {
  const initial = beginCalendarRead(emptyCalendarCache(1), 'week', [today]);
  const provisional = finishCalendarRead(initial.cache, initial.request, [library]);
  const older = beginCalendarRead(provisional, 'selected', [today]);
  const latest = beginCalendarRead(older.cache, 'selected', [today]);
  const failed = finishCalendarRead(latest.cache, latest.request, null);
  expect(events(failed)).toEqual([library]);
  expect(failed.reads[today]?.resultSource).toBe('week');
  expect(finishCalendarRead(failed, older.request, [market])).toBe(failed);
});

test('今日→明日→今日を逆順に受け取っても最後に選んだ今日の予定が残る', () => {
  const first = beginCalendarRead(emptyCalendarCache(1), 'selected', [today]);
  const middle = beginCalendarRead(first.cache, 'selected', [tomorrow]);
  const last = beginCalendarRead(middle.cache, 'selected', [today]);
  const latest = finishCalendarRead(last.cache, last.request, [market]);
  const otherDay = finishCalendarRead(latest, middle.request, [bread]);
  const result = finishCalendarRead(otherDay, first.request, [library]);
  expect(events(result)).toEqual([market]);
  expect(events(result, tomorrow)).toEqual([bread]);
});

test('日をまたぐ予定だけ両日に入り、午前0時に終わる予定は翌日に入らない', () => {
  const midnight = localDate(tomorrow).getTime();
  const spanning = { ...market, end: midnight + 60_000 };
  const untilMidnight = { ...library, end: midnight };
  const dayAfter = offsetDay(today, 2);
  const initial = beginCalendarRead(emptyCalendarCache(1), 'week', [today, tomorrow, dayAfter]);
  const result = finishCalendarRead(initial.cache, initial.request, [bread, spanning, untilMidnight]);
  expect(events(result)).toEqual([untilMidnight, spanning]);
  expect(events(result, tomorrow)).toEqual([spanning, bread]);
  expect(events(result, dayAfter)).toEqual([]);
});

test('初回は前後2週を含め、その後は読み込み中・取得済みの日を除いた表示週だけを求める', () => {
  const cache = emptyCalendarCache(1);
  const days = missingWeekDays(cache, week(0));
  expect(days).toEqual([-14, -7, 0, 7, 14].flatMap(week));
  const loading = beginCalendarRead(cache, 'week', days);
  expect(missingWeekDays(loading.cache, week(-14))).toEqual([]);
  const loaded = finishCalendarRead(loading.cache, loading.request, []);
  expect(missingWeekDays(loaded, week(14))).toEqual([]);
  expect(missingWeekDays(loaded, week(21))).toEqual(week(21));

  const next = beginCalendarRead(loaded, 'week', week(21));
  expect(missingWeekDays(next.cache, week(21))).toEqual([]);
  const failed = finishCalendarRead(next.cache, next.request, null);
  expect(missingWeekDays(failed, week(21))).toEqual(week(21));
  const retried = beginCalendarRead(failed, 'week', week(21));
  const complete = finishCalendarRead(retried.cache, retried.request, []);
  expect(missingWeekDays(complete, week(21))).toEqual([]);
  expect(missingWeekDays(complete, week(0))).toEqual([]);
});
