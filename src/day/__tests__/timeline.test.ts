import { localDate, offsetDay } from '../dates';
import { type CalendarEvent, type DayData, recordKey } from '../model';
import { sampleEvents, starterData } from '../sample';
import { bagCount, buildTimeline, dayHasItems, exact, routineRecord } from '../timeline';

const day = '2026-12-04';

function stamp(date: string, hour: number, minute = 0) {
  const time = localDate(date);
  time.setHours(hour, minute);
  return time.getTime();
}

test('時刻順、同じ時刻の優先順、時間帯だけの行の順で組み立てる', () => {
  const data = starterData(day);
  const events: CalendarEvent[] = [...sampleEvents(day, day), {
    id: 'same-time', personId: 'mugi', start: stamp(day, 7, 30), end: stamp(day, 8),
    title: '同じ時刻の予定', allDay: false,
  }];
  const { rows } = buildTimeline(day, data, events);
  expect(rows.map(row => row.title)).toEqual([
    'カーテンを開ける', '同じ時刻の予定', '朝食', '出かける支度', '持ち物の確認',
    '図書館で本を返す', '陶芸教室', '昼食', '青空市へ行く', '調理スタート', '夕食',
    'ハーブに水をやる', 'タオルをたたむ',
  ]);
  expect(rows.find(row => row.kind === 'meal')?.time).toEqual({ mode: 'approx', minute: 450 });
  expect(rows.find(row => row.kind === 'prep')).toMatchObject({ time: exact(1085), showRecipe: true });
});

test('終日と日付をまたぐ予定を予定カードと時系列に振り分ける', () => {
  const yesterday = offsetDay(day, -1);
  const next = offsetDay(day, 1);
  const range = (id: string, start: number, end: number, allDay = false): CalendarEvent =>
    ({ id, personId: 'self', start, end, title: id, allDay });
  const events = [
    range('continued', stamp(yesterday, 23), stamp(day, 1)),
    range('ends-at-midnight', stamp(yesterday, 19), stamp(day, 0)),
    range('all-day', stamp(day, 0), stamp(next, 0), true),
    range('starts-today', stamp(day, 22), stamp(next, 1)),
  ];
  const timeline = buildTimeline(day, starterData(day), events);
  expect(timeline.cards.map(event => event.id)).toEqual(['all-day', 'continued', 'starts-today']);
  expect(timeline.candidates.map(event => event.id)).toEqual(['starts-today']);
  expect(timeline.rows.filter(row => row.kind === 'event').map(row => row.title)).toEqual(['starts-today']);
});

test('題名と時刻とメモの変更はその日だけに反映し、日の点を付ける', () => {
  const data = starterData(day);
  const next = offsetDay(day, 2);
  const row = buildTimeline(next, data, []).rows.find(row => row.id === 'routine/curtains');
  if (row?.kind !== 'routine') throw new Error('Expected a routine');
  const key = recordKey(next, row.routineId);
  data.records[key] = { ...routineRecord(data, next, row), completedAt: 100 };
  expect(dayHasItems(next, data, [])).toBe(false);
  data.records[key].change = { title: 'ブラインドを上げる', time: exact(415), note: '窓も開ける' };
  expect(dayHasItems(next, data, [])).toBe(true);
  expect(buildTimeline(next, data, []).rows[0]).toMatchObject({ title: 'ブラインドを上げる', time: exact(415), completedAt: 100 });
  expect(buildTimeline(offsetDay(next, 1), data, []).rows[0].title).toBe('カーテンを開ける');
});

test('予定が動くと相対時刻も動き、操作後は予定が消えても固定時刻が残る', () => {
  const data = starterData(day);
  const early: CalendarEvent = {
    id: 'early', personId: 'self', title: '早朝の予定', start: stamp(day, 0, 15), end: stamp(day, 1), allDay: false,
  };
  const row = buildTimeline(day, data, [early]).rows.find(row => row.id === 'routine/getting-ready');
  if (row?.kind !== 'routine') throw new Error('Expected a routine');
  expect(row.time).toEqual(exact(0));
  expect(buildTimeline(day, data, []).rows.some(row => row.id === 'routine/getting-ready')).toBe(false);
  const newData: DayData = {
    ...data,
    routines: data.routines.map(item => item.id === row.routineId ? { ...item, endsOn: offsetDay(day, -1) } : item),
    records: { [recordKey(day, row.routineId)]: { ...routineRecord(data, day, row) } },
  };
  expect(buildTimeline(day, newData, []).rows.find(row => row.id === 'routine/getting-ready'))
    .toMatchObject({ time: exact(0), basis: 15 });
});

test('持ち物の件数は品物の写しを使い、基準の予定が消えても表示を保つ', () => {
  const data = starterData(day);
  const row = buildTimeline(day, data, sampleEvents(day, day)).rows.find(row => row.kind === 'bag');
  if (row?.kind !== 'bag') throw new Error('Expected a bag');
  expect(row.items).toHaveLength(5);
  expect(bagCount(row.items, [])).toBe(0);
  const checked = [row.items[0].id, row.items[0].id, 'removed'];
  data.bags[day] = { ...row.record, items: row.items, checked };
  data.bagItems = [];
  const saved = buildTimeline(day, data, []).rows.find(row => row.kind === 'bag');
  expect(saved).toMatchObject({ missing: true, time: row.time, items: row.items });
  expect(bagCount(row.items, checked)).toBe(1);
});
