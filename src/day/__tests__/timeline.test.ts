import { localDate, offsetDay } from '../dates';
import { addBagItem, addDayItem, moveBagItem, removeBagItem, setBagLeadMinutes, setBagSkipped } from '../dayMutations';
import { type CalendarEvent, type DayData, recordKey } from '../model';
import { sampleEvents, starterData } from '../sample';
import { startTimer } from '../timer';
import { bagCount, buildTimeline, dayHasItems, dayItemRowId, exact, getTimerName, routineRecord } from '../timeline';

const day = '2026-12-04';

test('12月7日に足した項目はその日の同時刻の繰り返しの後に登録順で並ぶ', () => {
  const target = '2026-12-07';
  const fields = { kind: 'routine', time: { mode: 'exact', minute: 425 } } as const;
  const first = addDayItem(starterData(day), target, 'item-1', { ...fields, title: '試しの項目1', timer: 15 });
  const data = addDayItem(first, target, 'item-2', { ...fields, title: '試しの項目2' });
  const sameTime = buildTimeline(target, data, []).rows.filter(row => row.time.mode === 'exact' && row.time.minute === 425);
  expect(sameTime.map(row => row.title)).toEqual(['カーテンを開ける', '試しの項目1', '試しの項目2']);
  expect(sameTime[1]).toMatchObject({ kind: 'dayItem', timer: 15 });
  expect(sameTime[1]).not.toHaveProperty('change');
  for (const adjacent of ['2026-12-06', '2026-12-08']) {
    expect(buildTimeline(adjacent, data, []).rows.some(row => row.kind === 'dayItem')).toBe(false);
    expect(dayHasItems(adjacent, data, [])).toBe(false);
  }
  expect(dayHasItems(target, data, [])).toBe(true);
});

test('タイマー名は番号と日付が一致するその日だけの項目の題名を使う', () => {
  const data = addDayItem(starterData(day), day, 'item-1', {
    title: '試しの項目', kind: 'routine', time: exact(425), timer: 10,
  });
  const timer = startTimer(day, dayItemRowId('item-1'), 10, 'countdown', 10);
  expect(getTimerName({ ...data, timer })).toBe('試しの項目');
  expect(getTimerName({ ...data, timer: { ...timer, day: offsetDay(day, 1) } })).toBe('タイマー');
  expect(getTimerName({ ...data, timer: { ...timer, rowId: dayItemRowId('missing') } })).toBe('タイマー');
});

test('繰り返しのタイマー名は対象日の変更、当時の題名の順に読み、未知の行種別は共通名にする', () => {
  const data = starterData(day);
  const timer = startTimer(day, 'routine/curtains', 10, 'countdown', 10);
  const row = buildTimeline(day, data, []).rows.find(row => row.id === timer.rowId);
  if (row?.kind !== 'routine') throw new Error('Expected a routine');
  const record = { ...routineRecord(data, day, row), change: { title: '試しの題名に変更' } };
  const records = { [recordKey(day, row.routineId)]: record };
  const version = data.versions.find(item => item.routineId === row.routineId)!;
  const versions = [...data.versions, { ...version, startsOn: offsetDay(day, 1), title: '翌日の試しの題名' }];
  expect(getTimerName({ ...data, versions, timer })).toBe(row.title);
  expect(getTimerName({ ...data, versions, records, timer })).toBe(record.change.title);
  expect(getTimerName({ ...data, records, timer: { ...timer, rowId: 'unknown/curtains' } })).toBe('タイマー');
});

test('休みにしただけの繰り返しがあっても帯に点を付けない', () => {
  const target = offsetDay(day, 2);
  const data = starterData(day);
  const row = buildTimeline(target, data, []).rows.find(row => row.kind === 'routine')!;
  const record = { ...routineRecord(data, target, row), skipped: true };
  data.records[recordKey(target, row.routineId)] = record;
  expect(dayHasItems(target, data, [])).toBe(false);
});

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

test.each([0, 10, 30] as const)('未操作の日は本人の最初の予定の%d分前に持ち物の確認を1件出す', minutes => {
  const data = setBagLeadMinutes(starterData(day), minutes);
  const events = sampleEvents(day, day);
  const rows = buildTimeline(day, data, events).rows.filter(row => row.kind === 'bag');
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ time: exact(570 - minutes), basis: 570, items: data.bagItems });
  expect(buildTimeline(day, data, events.filter(event => event.personId !== 'self')).rows.some(row => row.kind === 'bag')).toBe(false);
});

test('持ち物の確認が前日にかかるときは当日の0時に出す', () => {
  const event = { ...sampleEvents(day, day)[0], start: stamp(day, 0, 5), end: stamp(day, 1) };
  const data = setBagLeadMinutes(starterData(day), 30);
  expect(buildTimeline(day, data, [event]).rows.find(row => row.kind === 'bag')?.time).toEqual(exact(0));
});

test('チェックを始めた日は設定で分数・品物・順番を変えても時刻・品物・件数を保つ', () => {
  const data = starterData(day);
  const events = sampleEvents(day, day);
  const bag = buildTimeline(day, data, events).rows.find(row => row.kind === 'bag')!;
  const checked = [bag.items[0].id];
  const started = { ...data, bags: { [day]: { ...bag.record, items: bag.items, checked } } };
  const removed = removeBagItem(started, checked[0]);
  const added = addBagItem(removed, 'wallet', '財布');
  const changed = setBagLeadMinutes(moveBagItem(added, 'wallet', -1), 30);
  const saved = buildTimeline(day, changed, events).rows.find(row => row.kind === 'bag')!;
  expect(saved.time).toEqual(exact(560));
  expect(saved.items).toEqual(data.bagItems);
  expect(bagCount(saved.items, saved.record.checked)).toBe(1);
  const tomorrow = offsetDay(day, 1);
  const next = buildTimeline(tomorrow, changed, sampleEvents(tomorrow, day)).rows.find(row => row.kind === 'bag')!;
  expect(next).toMatchObject({ time: exact(630), items: changed.bagItems, record: { checked: [] } });
});

test('品物を全部消すと未操作の日は行が消え、出さないにした日は休みにした項目から戻せる', () => {
  const data = starterData(day);
  const events = sampleEvents(day, day);
  const bag = buildTimeline(day, data, events).rows.find(row => row.kind === 'bag')!;
  const hidden = setBagSkipped(data, day, bag, true);
  const empty = data.bagItems.reduce((previous, item) => removeBagItem(previous, item.id), hidden);
  const tomorrow = offsetDay(day, 1);
  const untouched = buildTimeline(tomorrow, empty, sampleEvents(tomorrow, day));
  expect([...untouched.rows, ...untouched.skipped].some(row => row.kind === 'bag')).toBe(false);
  const timeline = buildTimeline(day, empty, events);
  expect(timeline.rows.some(row => row.kind === 'bag')).toBe(false);
  const skipped = timeline.skipped.find(row => row.kind === 'bag')!;
  expect(skipped.items).toEqual([]);
  const restored = setBagSkipped(empty, day, skipped, false);
  expect(restored.bags[day]).toEqual({ ...bag.record, skipped: false });
  const after = buildTimeline(day, restored, events);
  expect([...after.rows, ...after.skipped].some(row => row.kind === 'bag')).toBe(false);
});

test('始めた時点の品物が0件なら、設定に品物があっても行を出さない', () => {
  const data = starterData(day);
  const events = sampleEvents(day, day);
  const bag = buildTimeline(day, data, events).rows.find(row => row.kind === 'bag')!;
  const saved = { ...data, bags: { [day]: { ...bag.record, items: [] } } };
  expect(buildTimeline(day, saved, events).rows.some(row => row.kind === 'bag')).toBe(false);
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
